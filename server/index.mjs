import { execFile as execFileCb } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  createSessionToken,
  decryptAdminCredential,
  deriveClientStorageKey,
  encryptAdminCredential,
  hashPassword,
  normalizeDisplayName,
  normalizeUsername,
  slugify,
  verifyPassword,
} from './auth.mjs';
import { openClassroomDb } from './db.mjs';
import {
  CHARACTER_QUERIES,
  LANGUAGE_QUERIES,
  PROGRESS_QUERIES,
  SESSION_QUERIES,
  USER_QUERIES,
} from './queries.mjs';

const SESSION_COOKIE = 'l2w_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  const result = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function readJsonBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectBody(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolveBody({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolveBody(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        rejectBody(new Error('INVALID_JSON'));
      }
    });
    req.on('error', rejectBody);
  });
}

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function toSafeInt(val, fallback = 0) {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.floor(val) : fallback;
}

function mergeCharacterEntriesMonotonic(existingChars, incomingChars) {
  const result = {};
  const keys = new Set([
    ...Object.keys(existingChars || {}),
    ...Object.keys(incomingChars || {}),
  ]);
  for (const ch of keys) {
    if (!ch) continue;
    const prev = existingChars?.[ch];
    const next = incomingChars?.[ch];
    const practicedCount = Math.max(
      toSafeInt(prev?.practicedCount, 0),
      toSafeInt(next?.practicedCount, 0)
    );
    const matchedCount = Math.min(
      practicedCount,
      Math.max(toSafeInt(prev?.matchedCount, 0), toSafeInt(next?.matchedCount, 0))
    );
    if (practicedCount === 0 && matchedCount === 0) continue;
    result[ch] = {
      practicedCount: Math.max(1, practicedCount),
      matchedCount,
      firstPracticedAt:
        toSafeInt(prev?.firstPracticedAt, 0) || toSafeInt(next?.firstPracticedAt, 0),
      lastPracticedAt: Math.max(
        toSafeInt(prev?.lastPracticedAt, 0),
        toSafeInt(next?.lastPracticedAt, 0)
      ),
    };
  }
  return result;
}

/**
 * Ensures student progress saved to SQLite is monotonic (never decreases or wipes counts)
 * and clamps matchedCount <= practicedCount.
 */
function mergeProgressMonotonic(existing, incoming) {
  if (!existing || typeof existing !== 'object') {
    const mergedChars = mergeCharacterEntriesMonotonic({}, incoming?.characters);
    return {
      ...incoming,
      characters: mergedChars,
      practicedChars: Array.from(
        new Set([
          ...(Array.isArray(incoming?.practicedChars) ? incoming.practicedChars : []),
          ...Object.keys(mergedChars),
        ])
      ),
    };
  }
  const mergedChars = mergeCharacterEntriesMonotonic(existing.characters, incoming?.characters);
  const practicedSet = new Set([
    ...(Array.isArray(existing.practicedChars) ? existing.practicedChars : []),
    ...(Array.isArray(incoming?.practicedChars) ? incoming.practicedChars : []),
    ...Object.keys(mergedChars),
  ]);
  return {
    ...existing,
    ...incoming,
    updatedAt: Math.max(toSafeInt(existing.updatedAt, 0), toSafeInt(incoming?.updatedAt, 0)),
    practicedChars: Array.from(practicedSet),
    characters: mergedChars,
  };
}

function toPublicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email || null,
    role: row.role,
    assignedLanguages: row.assigned_languages
      ? safeJsonParse(row.assigned_languages, null)
      : null,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
  };
}

function toAdminStudentDto(row) {
  return {
    ...toPublicUser(row),
    password: row.admin_encrypted_password
      ? decryptAdminCredential(row.admin_encrypted_password)
      : null,
  };
}

function toLanguageDto(row, charCount = 0) {
  return {
    id: row.id,
    name: row.name,
    isBuiltin: Boolean(row.is_builtin),
    enabled: Boolean(row.enabled),
    scripts: safeJsonParse(row.scripts_json, [{ id: 'default', label: 'Alphabet' }]),
    sortOrder: row.sort_order,
    characterCount: charCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toCharacterDto(row) {
  return {
    id: row.id,
    languageId: row.language_id,
    scriptId: row.script_id,
    char: row.char,
    romaji: row.romaji,
    row: row.row_key,
    col: row.col_index,
    sortOrder: row.sort_order,
    strokes: safeJsonParse(row.strokes_json, []),
    numberPositions: safeJsonParse(row.number_positions_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function extractToken(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE] || null;
}

function isHttpsRequest(req) {
  if (req.socket?.encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return proto === 'https';
}

function buildSessionCookie(token, maxAgeSeconds, req) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

function formatReleaseHighlight(subject) {
  const cleaned = String(subject ?? '')
    .trim()
    .replace(/^[a-z]+(?:\([^)]*\))?:\s*/i, '');
  if (!cleaned) return '';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function toWebRepoUrl(remoteUrl) {
  const raw = String(remoteUrl ?? '').trim();
  if (!raw) return null;
  const sshMatch = raw.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2]}`;
  }
  const httpsMatch = raw.match(/^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/);
  if (httpsMatch) {
    return `https://${httpsMatch[1]}/${httpsMatch[2]}`;
  }
  return null;
}

const execFile = promisify(execFileCb);

export function createClassroomHandler(db, options = {}) {
  const distDir = options.distDir ? resolve(options.distDir) : null;
  const repoDir = options.repoDir ? resolve(options.repoDir) : resolve('.');
  const runCmd =
    options.runCommand ||
    (async (cmd, args) => {
      const { stdout, stderr } = await execFile(cmd, args, {
        cwd: repoDir,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeout: 30_000,
      });
      return { stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() };
    });
  const loginFailures = new Map();

  function getLoginKey(req, username) {
    const ip = req.socket?.remoteAddress || 'local';
    return `${ip}:${username}`;
  }

  function checkLoginRateLimit(req, username) {
    const key = getLoginKey(req, username);
    const now = Date.now();
    const record = loginFailures.get(key);
    if (!record) return { blocked: false, retryAfterSec: 0 };
    const recent = record.filter((ts) => now - ts < LOGIN_WINDOW_MS);
    if (recent.length === 0) {
      loginFailures.delete(key);
      return { blocked: false, retryAfterSec: 0 };
    }
    loginFailures.set(key, recent);
    if (recent.length >= LOGIN_MAX_FAILURES) {
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - oldest)) / 1000));
      return { blocked: true, retryAfterSec };
    }
    return { blocked: false, retryAfterSec: 0 };
  }

  function recordLoginFailure(req, username) {
    const key = getLoginKey(req, username);
    const now = Date.now();
    const recent = (loginFailures.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
    recent.push(now);
    loginFailures.set(key, recent);
  }

  function clearLoginFailures(req, username) {
    loginFailures.delete(getLoginKey(req, username));
  }

  function getSessionUser(req) {
    const token = extractToken(req);
    if (!token) return null;
    const now = Date.now();
    const row = db
      .prepare(SESSION_QUERIES.FIND_ACTIVE_USER_BY_TOKEN)
      .get(token, now);
    if (!row) return null;
    db.prepare(USER_QUERIES.UPDATE_LAST_ACTIVE).run(now, row.id);
    return { user: row, token };
  }

  function requireAuth(req, res) {
    const session = getSessionUser(req);
    if (!session) {
      sendJson(res, 401, { error: 'Authentication required' });
      return null;
    }
    return session;
  }

  function requireAdmin(req, res) {
    const session = requireAuth(req, res);
    if (!session) return null;
    if (session.user.role !== 'admin') {
      sendJson(res, 403, { error: 'Admin access required' });
      return null;
    }
    return session;
  }

  function serveStatic(req, res, pathname) {
    if (!distDir || !existsSync(distDir)) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    const cleanPath = pathname === '/' ? '/index.html' : pathname;
    const candidate = resolve(distDir, `.${cleanPath}`);
    if (!candidate.startsWith(distDir)) {
      sendJson(res, 403, { error: 'Forbidden' });
      return;
    }

    let targetFile = candidate;
    if (!existsSync(targetFile) || statSync(targetFile).isDirectory()) {
      targetFile = join(distDir, 'index.html');
    }

    if (!existsSync(targetFile)) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    const ext = extname(targetFile);
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const content = readFileSync(targetFile);
    res.writeHead(200, { 'Content-Type': mime });
    res.end(content);
  }

  return async function handleRequest(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (!pathname.startsWith('/api/')) {
      serveStatic(req, res, pathname);
      return;
    }

    try {
      // GET /api/health
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, mode: 'classroom' });
        return;
      }

      // POST /api/auth/login
      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const username = normalizeUsername(body.username);
        const password = String(body.password ?? '');
        if (!username || !password) {
          sendJson(res, 400, { error: 'Username and password/PIN are required' });
          return;
        }

        const rateLimit = checkLoginRateLimit(req, username);
        if (rateLimit.blocked) {
          sendJson(
            res,
            429,
            { error: `Too many failed login attempts. Try again in ${rateLimit.retryAfterSec}s.` },
            { 'Retry-After': String(rateLimit.retryAfterSec) }
          );
          return;
        }

        const userRow = db
          .prepare(USER_QUERIES.FIND_BY_USERNAME)
          .get(username);
        if (!userRow || !verifyPassword(password, userRow.password_hash)) {
          recordLoginFailure(req, username);
          sendJson(res, 401, { error: 'Invalid username or password/PIN' });
          return;
        }

        clearLoginFailures(req, username);
        const now = Date.now();
        const token = createSessionToken();
        db.prepare(SESSION_QUERIES.DELETE_EXPIRED).run(now);
        db.prepare(SESSION_QUERIES.INSERT_SESSION).run(
          token,
          userRow.id,
          now + SESSION_TTL_MS,
          now
        );
        db.prepare(USER_QUERIES.UPDATE_LAST_ACTIVE).run(now, userRow.id);

        sendJson(
          res,
          200,
          {
            user: toPublicUser(userRow),
            storageKey: deriveClientStorageKey(token, userRow.id),
          },
          {
            'Set-Cookie': buildSessionCookie(token, Math.floor(SESSION_TTL_MS / 1000), req),
          }
        );
        return;
      }

      // POST /api/auth/logout
      if (method === 'POST' && pathname === '/api/auth/logout') {
        const token = extractToken(req);
        if (token) {
          db.prepare(SESSION_QUERIES.DELETE_BY_TOKEN).run(token);
        }
        sendJson(
          res,
          200,
          { ok: true },
          {
            'Set-Cookie': buildSessionCookie('', 0, req),
          }
        );
        return;
      }

      // GET /api/auth/me
      if (method === 'GET' && pathname === '/api/auth/me') {
        const session = requireAuth(req, res);
        if (!session) return;
        sendJson(res, 200, {
          user: toPublicUser(session.user),
          storageKey: deriveClientStorageKey(session.token, session.user.id),
        });
        return;
      }

      // GET /api/classroom/languages
      if (method === 'GET' && pathname === '/api/classroom/languages') {
        const session = requireAuth(req, res);
        if (!session) return;
        const user = toPublicUser(session.user);
        const langRows = db.prepare(LANGUAGE_QUERIES.LIST_ALL_ORDERED).all();

        const visibleLangs = langRows.filter((row) => {
          if (user.role === 'admin') return Boolean(row.enabled) || row.is_builtin === 0;
          if (!row.enabled) return false;
          if (Array.isArray(user.assignedLanguages)) {
            return user.assignedLanguages.includes(row.id);
          }
          return true;
        });

        const charRows = db.prepare(CHARACTER_QUERIES.LIST_ALL_ORDERED).all();
        const charsByLang = new Map();
        for (const c of charRows) {
          const list = charsByLang.get(c.language_id) || [];
          list.push(toCharacterDto(c));
          charsByLang.set(c.language_id, list);
        }

        const result = visibleLangs.map((row) => {
          const chars = charsByLang.get(row.id) || [];
          return {
            ...toLanguageDto(row, chars.length),
            characters: chars,
          };
        });

        sendJson(res, 200, { languages: result });
        return;
      }

      // GET /api/progress
      if (method === 'GET' && pathname === '/api/progress') {
        const session = requireAuth(req, res);
        if (!session) return;
        const row = db.prepare(PROGRESS_QUERIES.FIND_BY_USER_ID).get(session.user.id);
        sendJson(res, 200, {
          progress: row ? safeJsonParse(row.progress_json, null) : null,
          updatedAt: row ? row.updated_at : 0,
        });
        return;
      }

      // PUT /api/progress
      if (method === 'PUT' && pathname === '/api/progress') {
        const session = requireAuth(req, res);
        if (!session) return;
        const body = await readJsonBody(req);
        if (!body.progress || typeof body.progress !== 'object') {
          sendJson(res, 400, { error: 'Missing progress payload' });
          return;
        }
        const existingRow = db.prepare(PROGRESS_QUERIES.FIND_BY_USER_ID).get(session.user.id);
        const existingProg = existingRow ? safeJsonParse(existingRow.progress_json, null) : null;
        const safeProgress = mergeProgressMonotonic(existingProg, body.progress);
        const now = Date.now();
        const serialized = JSON.stringify(safeProgress);
        db.prepare(PROGRESS_QUERIES.UPSERT_FOR_USER).run(session.user.id, serialized, now);
        sendJson(res, 200, { ok: true, updatedAt: now });
        return;
      }

      // --- ADMIN ENDPOINTS ---

      // GET /api/admin/students
      if (method === 'GET' && pathname === '/api/admin/students') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const rows = db.prepare(USER_QUERIES.LIST_STUDENTS_WITH_PROGRESS).all();

        const students = rows.map((r) => ({
          ...toAdminStudentDto(r),
          progress: r.progress_json ? safeJsonParse(r.progress_json, null) : null,
          progressUpdatedAt: r.progress_updated_at || 0,
        }));
        sendJson(res, 200, { students });
        return;
      }

      // POST /api/admin/students
      if (method === 'POST' && pathname === '/api/admin/students') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const body = await readJsonBody(req);
        const displayName = normalizeDisplayName(body.displayName || body.username);
        const username = normalizeUsername(body.username || displayName);
        const email =
          typeof body.email === 'string' && body.email.trim().length > 0
            ? body.email.trim().toLowerCase()
            : null;
        const pin = String(body.pin ?? body.password ?? '').trim();
        if (!username || !displayName || !pin) {
          sendJson(res, 400, { error: 'Username, display name, and PIN/password are required' });
          return;
        }

        const existing = db.prepare(USER_QUERIES.FIND_ID_BY_USERNAME).get(username);
        if (existing) {
          sendJson(res, 409, { error: 'A user with that username already exists' });
          return;
        }

        const id = randomUUID();
        const now = Date.now();
        const assigned = Array.isArray(body.assignedLanguages)
          ? JSON.stringify(body.assignedLanguages.map(String))
          : null;

        db.prepare(USER_QUERIES.INSERT_USER).run(
          id,
          username,
          displayName,
          email,
          'student',
          hashPassword(pin),
          encryptAdminCredential(pin),
          assigned,
          now,
          now
        );

        const created = db.prepare(USER_QUERIES.FIND_BY_ID).get(id);
        sendJson(res, 201, { student: { ...toAdminStudentDto(created), progress: null } });
        return;
      }

      // PATCH /api/admin/students/:id
      const studentMatch = pathname.match(/^\/api\/admin\/students\/([^/]+)$/);
      if (studentMatch && method === 'PATCH') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const studentId = decodeURIComponent(studentMatch[1]);
        const existing = db.prepare(USER_QUERIES.FIND_STUDENT_BY_ID).get(studentId);
        if (!existing) {
          sendJson(res, 404, { error: 'Student not found' });
          return;
        }

        const body = await readJsonBody(req);
        const displayName =
          body.displayName !== undefined
            ? normalizeDisplayName(body.displayName)
            : existing.display_name;
        const email =
          body.email !== undefined
            ? typeof body.email === 'string' && body.email.trim().length > 0
              ? body.email.trim().toLowerCase()
              : null
            : existing.email;
        const newPin =
          body.pin || body.password ? String(body.pin ?? body.password).trim() : null;
        const passwordHash = newPin ? hashPassword(newPin) : existing.password_hash;
        const encryptedPw = newPin
          ? encryptAdminCredential(newPin)
          : existing.admin_encrypted_password;
        const assignedLanguages =
          body.assignedLanguages === null
            ? null
            : Array.isArray(body.assignedLanguages)
              ? JSON.stringify(body.assignedLanguages.map(String))
              : existing.assigned_languages;

        db.prepare(USER_QUERIES.UPDATE_STUDENT).run(
          displayName || existing.display_name,
          email,
          passwordHash,
          encryptedPw,
          assignedLanguages,
          studentId
        );

        const updated = db.prepare(USER_QUERIES.FIND_BY_ID).get(studentId);
        const progRow = db.prepare(PROGRESS_QUERIES.FIND_JSON_BY_USER_ID).get(studentId);
        sendJson(res, 200, {
          student: {
            ...toAdminStudentDto(updated),
            progress: progRow ? safeJsonParse(progRow.progress_json, null) : null,
          },
        });
        return;
      }

      // POST /api/admin/students/bulk-delete
      if (method === 'POST' && pathname === '/api/admin/students/bulk-delete') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.ids)
          ? body.ids.map(String).filter(Boolean)
          : [];
        if (ids.length === 0) {
          sendJson(res, 400, { error: 'Select at least one student to delete' });
          return;
        }
        const delStmt = db.prepare(USER_QUERIES.DELETE_STUDENT_BY_ID);
        let deletedCount = 0;
        for (const id of ids) {
          const info = delStmt.run(id);
          deletedCount += info.changes;
        }
        sendJson(res, 200, { ok: true, deletedCount });
        return;
      }

      // DELETE /api/admin/students/:id
      if (studentMatch && method === 'DELETE') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const studentId = decodeURIComponent(studentMatch[1]);
        const info = db.prepare(USER_QUERIES.DELETE_STUDENT_BY_ID).run(studentId);
        if (info.changes === 0) {
          sendJson(res, 404, { error: 'Student not found' });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // GET /api/admin/languages
      if (method === 'GET' && pathname === '/api/admin/languages') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const langs = db.prepare(LANGUAGE_QUERIES.LIST_ALL_ORDERED).all();
        const counts = db.prepare(CHARACTER_QUERIES.COUNT_GROUPED_BY_LANGUAGE).all();
        const countMap = new Map(counts.map((c) => [c.language_id, c.cnt]));
        sendJson(res, 200, {
          languages: langs.map((l) => toLanguageDto(l, countMap.get(l.id) || 0)),
        });
        return;
      }

      // POST /api/admin/languages
      if (method === 'POST' && pathname === '/api/admin/languages') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const body = await readJsonBody(req);
        const name = normalizeDisplayName(body.name);
        if (!name) {
          sendJson(res, 400, { error: 'Language name is required' });
          return;
        }

        const baseSlug = slugify(body.id || name) || `lang-${Date.now()}`;
        let id = baseSlug;
        let suffix = 2;
        while (db.prepare(LANGUAGE_QUERIES.FIND_ID_BY_ID).get(id)) {
          id = `${baseSlug}-${suffix++}`;
        }

        const rawScripts = Array.isArray(body.scripts) && body.scripts.length > 0
          ? body.scripts
          : [{ id: 'default', label: 'Alphabet' }];
        const scripts = rawScripts
          .map((s, idx) => ({
            id: slugify(s.id || s.label) || `script-${idx + 1}`,
            label: normalizeDisplayName(s.label || s.id) || `Script ${idx + 1}`,
          }))
          .filter((s) => s.id && s.label);

        const maxSort = db.prepare(LANGUAGE_QUERIES.MAX_SORT_ORDER).get();
        const now = Date.now();
        const enabled = body.enabled === false ? 0 : 1;

        db.prepare(LANGUAGE_QUERIES.INSERT_CUSTOM).run(
          id,
          name,
          enabled,
          JSON.stringify(scripts),
          (maxSort?.max_sort ?? 0) + 1,
          now,
          now
        );

        const created = db.prepare(LANGUAGE_QUERIES.FIND_BY_ID).get(id);
        sendJson(res, 201, { language: toLanguageDto(created, 0) });
        return;
      }

      // PATCH /api/admin/languages/:id
      const langMatch = pathname.match(/^\/api\/admin\/languages\/([^/]+)$/);
      if (langMatch && method === 'PATCH') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const langId = decodeURIComponent(langMatch[1]);
        const existing = db.prepare(LANGUAGE_QUERIES.FIND_BY_ID).get(langId);
        if (!existing) {
          sendJson(res, 404, { error: 'Language not found' });
          return;
        }

        const body = await readJsonBody(req);
        const name =
          body.name !== undefined && !existing.is_builtin
            ? normalizeDisplayName(body.name) || existing.name
            : existing.name;
        const enabled =
          typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled;

        if (existing.enabled === 1 && enabled === 0) {
          const otherEnabled = db.prepare(LANGUAGE_QUERIES.COUNT_OTHER_ENABLED).get(langId);
          if ((otherEnabled?.cnt ?? 0) === 0) {
            sendJson(res, 400, { error: 'At least one language must remain enabled' });
            return;
          }
        }
        const scriptsJson =
          Array.isArray(body.scripts) && body.scripts.length > 0 && !existing.is_builtin
            ? JSON.stringify(
                body.scripts.map((s, idx) => ({
                  id: slugify(s.id || s.label) || `script-${idx + 1}`,
                  label: normalizeDisplayName(s.label || s.id) || `Script ${idx + 1}`,
                }))
              )
            : existing.scripts_json;

        db.prepare(LANGUAGE_QUERIES.UPDATE_BY_ID).run(
          name,
          enabled,
          scriptsJson,
          Date.now(),
          langId
        );

        const updated = db.prepare(LANGUAGE_QUERIES.FIND_BY_ID).get(langId);
        const cnt = db.prepare(CHARACTER_QUERIES.COUNT_BY_LANGUAGE).get(langId);
        sendJson(res, 200, { language: toLanguageDto(updated, cnt?.cnt || 0) });
        return;
      }

      // DELETE /api/admin/languages/:id
      if (langMatch && method === 'DELETE') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const langId = decodeURIComponent(langMatch[1]);
        const existing = db.prepare(LANGUAGE_QUERIES.FIND_BY_ID).get(langId);
        if (!existing) {
          sendJson(res, 404, { error: 'Language not found' });
          return;
        }
        if (existing.is_builtin) {
          sendJson(res, 400, { error: 'Built-in languages cannot be deleted (disable instead)' });
          return;
        }
        if (existing.enabled === 1) {
          const otherEnabled = db.prepare(LANGUAGE_QUERIES.COUNT_OTHER_ENABLED).get(langId);
          if ((otherEnabled?.cnt ?? 0) === 0) {
            sendJson(res, 400, { error: 'At least one language must remain enabled' });
            return;
          }
        }
        db.prepare(LANGUAGE_QUERIES.DELETE_BY_ID).run(langId);
        sendJson(res, 200, { ok: true });
        return;
      }

      // GET /api/admin/languages/:id/characters
      const langCharsMatch = pathname.match(/^\/api\/admin\/languages\/([^/]+)\/characters$/);
      if (langCharsMatch && method === 'GET') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const langId = decodeURIComponent(langCharsMatch[1]);
        const rows = db.prepare(CHARACTER_QUERIES.LIST_BY_LANGUAGE_ORDERED).all(langId);
        sendJson(res, 200, { characters: rows.map(toCharacterDto) });
        return;
      }

      // POST /api/admin/languages/:id/characters
      if (langCharsMatch && method === 'POST') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const langId = decodeURIComponent(langCharsMatch[1]);
        const lang = db.prepare(LANGUAGE_QUERIES.FIND_BY_ID).get(langId);
        if (!lang) {
          sendJson(res, 404, { error: 'Language not found' });
          return;
        }

        const body = await readJsonBody(req);
        const charText = String(body.char ?? '').trim();
        const romaji = String(body.romaji ?? '').trim();
        const strokes = Array.isArray(body.strokes) ? body.strokes.map(String) : [];
        const numberPositions = Array.isArray(body.numberPositions)
          ? body.numberPositions
          : [];
        if (!charText) {
          sendJson(res, 400, { error: 'Character glyph is required' });
          return;
        }

        const scripts = safeJsonParse(lang.scripts_json, [{ id: 'default', label: 'Alphabet' }]);
        const scriptId = String(body.scriptId || scripts[0]?.id || 'default');
        const existingChar = db
          .prepare(CHARACTER_QUERIES.FIND_BY_LANG_SCRIPT_CHAR)
          .get(langId, scriptId, charText);

        if (existingChar) {
          db.prepare(CHARACTER_QUERIES.UPDATE_BY_ID).run(
            charText,
            romaji,
            scriptId,
            JSON.stringify(strokes),
            JSON.stringify(numberPositions),
            Date.now(),
            existingChar.id
          );
          const updated = db.prepare(CHARACTER_QUERIES.FIND_BY_ID).get(existingChar.id);
          sendJson(res, 200, { character: toCharacterDto(updated) });
          return;
        }

        const maxSort = db
          .prepare(CHARACTER_QUERIES.MAX_SORT_ORDER_FOR_SCRIPT)
          .get(langId, scriptId);
        const sortOrder = (maxSort?.max_sort ?? -1) + 1;
        const id = randomUUID();
        const now = Date.now();

        db.prepare(CHARACTER_QUERIES.INSERT).run(
          id,
          langId,
          scriptId,
          charText,
          romaji,
          `r${Math.floor(sortOrder / 5)}`,
          sortOrder % 5,
          sortOrder,
          JSON.stringify(strokes),
          JSON.stringify(numberPositions),
          now,
          now
        );

        const created = db.prepare(CHARACTER_QUERIES.FIND_BY_ID).get(id);
        sendJson(res, 201, { character: toCharacterDto(created) });
        return;
      }

      // PATCH /api/admin/characters/:charId
      const charMatch = pathname.match(/^\/api\/admin\/characters\/([^/]+)$/);
      if (charMatch && method === 'PATCH') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const charId = decodeURIComponent(charMatch[1]);
        const existing = db.prepare(CHARACTER_QUERIES.FIND_BY_ID).get(charId);
        if (!existing) {
          sendJson(res, 404, { error: 'Character not found' });
          return;
        }

        const body = await readJsonBody(req);
        const charText = body.char !== undefined ? String(body.char).trim() : existing.char;
        const romaji = body.romaji !== undefined ? String(body.romaji).trim() : existing.romaji;
        const scriptId =
          body.scriptId !== undefined ? String(body.scriptId).trim() : existing.script_id;
        const strokesJson = Array.isArray(body.strokes)
          ? JSON.stringify(body.strokes.map(String))
          : existing.strokes_json;
        const numberPositionsJson = Array.isArray(body.numberPositions)
          ? JSON.stringify(body.numberPositions)
          : existing.number_positions_json;

        db.prepare(CHARACTER_QUERIES.UPDATE_BY_ID).run(
          charText || existing.char,
          romaji,
          scriptId || existing.script_id,
          strokesJson,
          numberPositionsJson,
          Date.now(),
          charId
        );

        const updated = db.prepare(CHARACTER_QUERIES.FIND_BY_ID).get(charId);
        sendJson(res, 200, { character: toCharacterDto(updated) });
        return;
      }

      // DELETE /api/admin/characters/:charId
      if (charMatch && method === 'DELETE') {
        const session = requireAdmin(req, res);
        if (!session) return;
        const charId = decodeURIComponent(charMatch[1]);
        const info = db.prepare(CHARACTER_QUERIES.DELETE_BY_ID).run(charId);
        if (info.changes === 0) {
          sendJson(res, 404, { error: 'Character not found' });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // GET /api/admin/update/status
      if (method === 'GET' && pathname === '/api/admin/update/status') {
        const session = requireAdmin(req, res);
        if (!session) return;
        try {
          await runCmd('git', ['fetch', 'origin', 'main', '--quiet']);
          const [headRes, remoteRes, countRes, logRes, remoteUrlRes] = await Promise.all([
            runCmd('git', ['rev-parse', '--short', 'HEAD']),
            runCmd('git', ['rev-parse', '--short', 'origin/main']),
            runCmd('git', ['rev-list', '--count', 'HEAD..origin/main']),
            runCmd('git', ['log', '-n', '10', '--format=%s', 'HEAD..origin/main']),
            runCmd('git', ['config', '--get', 'remote.origin.url']).catch(() => ({ stdout: '' })),
          ]);
          const behindCount = Number.parseInt(countRes.stdout, 10) || 0;
          const highlights = logRes.stdout
            ? logRes.stdout
                .split('\n')
                .map(formatReleaseHighlight)
                .filter(Boolean)
            : [];
          const webRepoUrl = toWebRepoUrl(remoteUrlRes.stdout);
          const devLogsUrl = webRepoUrl
            ? behindCount > 0 && headRes.stdout && remoteRes.stdout
              ? `${webRepoUrl}/compare/${headRes.stdout}...${remoteRes.stdout}`
              : `${webRepoUrl}/commits/main`
            : null;
          sendJson(res, 200, {
            supported: true,
            behindCount,
            updateAvailable: behindCount > 0,
            highlights,
            devLogsUrl,
          });
        } catch {
          sendJson(res, 200, {
            supported: false,
            updateAvailable: false,
            behindCount: 0,
            highlights: [],
            devLogsUrl: null,
          });
        }
        return;
      }

      // POST /api/admin/update/apply
      if (method === 'POST' && pathname === '/api/admin/update/apply') {
        const session = requireAdmin(req, res);
        if (!session) return;
        try {
          await runCmd('git', ['fetch', 'origin', 'main', '--quiet']);
          await runCmd('git', ['pull', '--ff-only', 'origin', 'main']);
          await runCmd('npm', ['run', 'build']);
          sendJson(res, 200, {
            ok: true,
            restartRecommended: true,
          });
        } catch (err) {
          sendJson(res, 500, {
            error:
              err instanceof Error
                ? `Update failed: ${err.message}`
                : 'Failed to apply update',
          });
        }
        return;
      }

      sendJson(res, 404, { error: 'API route not found' });
    } catch (err) {
      if (err?.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { error: 'Request payload too large' });
        return;
      }
      if (err?.message === 'INVALID_JSON') {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }
      console.error('Classroom server error:', err);
      sendJson(res, 500, { error: 'Internal server error' });
    }
  };
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const envPath = resolve('.env');
  if (existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }
  const port = Number(process.env.PORT || 3001);
  const host = process.env.HOST || '0.0.0.0';
  const dbPath = resolve(process.env.CLASSROOM_DB_PATH || './data/classroom.sqlite');
  const distDir = resolve('./dist');

  const db = openClassroomDb(dbPath);
  const handler = createClassroomHandler(db, { distDir });
  const server = createServer(handler);

  server.listen(port, host, () => {
    console.log(`Learn2Write Classroom Server listening on http://${host}:${port}`);
    console.log(`SQLite database: ${dbPath}`);
    console.log(`Default admin: username="${process.env.CLASSROOM_ADMIN_USER || 'admin'}"`);
  });
}
