import assert from 'node:assert/strict';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import test from 'node:test';
import { openClassroomDb } from './db.mjs';
import { createClassroomHandler } from './index.mjs';

async function invokeHandler(handler, method, url, options = {}) {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = url;
  req.headers = {};
  if (options.cookie) {
    req.headers.cookie = options.cookie;
  }

  const chunks = [];
  let statusCode = 200;
  const headers = {};

  const res = {
    writeHead(status, hdrs) {
      statusCode = status;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          headers[k.toLowerCase()] = v;
        }
      }
      return this;
    },
    end(chunk) {
      if (chunk) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
    },
  };

  const done = handler(req, res);
  if (options.body !== undefined) {
    req.push(JSON.stringify(options.body));
  }
  req.push(null);
  await done;

  const text = Buffer.concat(chunks).toString('utf8');
  return {
    status: statusCode,
    headers,
    json: text ? JSON.parse(text) : null,
  };
}

function extractCookiePair(headers) {
  const raw = Array.isArray(headers['set-cookie'])
    ? headers['set-cookie'][0]
    : headers['set-cookie'];
  return String(raw || '').split(';')[0];
}

test('Classroom SQLite server API supports admin language/stroke creation, student login, and progress sync', async () => {
  const db = openClassroomDb(':memory:');
  const handler = createClassroomHandler(db);

  const health = await invokeHandler(handler, 'GET', '/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.json, { ok: true, mode: 'classroom' });

  const adminLogin = await invokeHandler(handler, 'POST', '/api/auth/login', {
    body: { username: 'admin', password: process.env.CLASSROOM_ADMIN_PASSWORD || 'admin123' },
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.json.user.role, 'admin');
  assert.equal(adminLogin.json.token, undefined);
  const adminCookie = extractCookiePair(adminLogin.headers);
  assert.ok(adminCookie.startsWith('l2w_session='));

  const createLang = await invokeHandler(handler, 'POST', '/api/admin/languages', {
    cookie: adminCookie,
    body: {
      name: 'Greek',
      scripts: [{ id: 'alphabet', label: 'Alphabet' }],
      enabled: true,
    },
  });
  assert.equal(createLang.status, 201);
  assert.equal(createLang.json.language.id, 'greek');

  const createChar = await invokeHandler(handler, 'POST', '/api/admin/languages/greek/characters', {
    cookie: adminCookie,
    body: {
      scriptId: 'alphabet',
      char: 'α',
      romaji: 'alpha',
      strokes: ['M75,30 Q30,25 25,55 Q25,80 55,75 L80,30'],
      numberPositions: [{ x: 72, y: 24, num: 1 }],
    },
  });
  assert.equal(createChar.status, 201);
  assert.equal(createChar.json.character.char, 'α');

  const createStudent = await invokeHandler(handler, 'POST', '/api/admin/students', {
    cookie: adminCookie,
    body: {
      username: 'aarav',
      displayName: 'Aarav',
      email: 'aarav@example.com',
      pin: '1234',
      assignedLanguages: ['greek'],
    },
  });
  assert.equal(createStudent.status, 201);
  assert.equal(createStudent.json.student.email, 'aarav@example.com');
  assert.equal(createStudent.json.student.password, '1234');

  const studentLogin = await invokeHandler(handler, 'POST', '/api/auth/login', {
    body: { username: 'aarav', password: '1234' },
  });
  assert.equal(studentLogin.status, 200);
  assert.equal(studentLogin.json.user.role, 'student');
  assert.equal(studentLogin.json.token, undefined);
  const studentCookie = extractCookiePair(studentLogin.headers);
  assert.ok(studentCookie.startsWith('l2w_session='));

  const forbidden = await invokeHandler(handler, 'GET', '/api/admin/students', {
    cookie: studentCookie,
  });
  assert.equal(forbidden.status, 403);

  const studentLangs = await invokeHandler(handler, 'GET', '/api/classroom/languages', {
    cookie: studentCookie,
  });
  assert.equal(studentLangs.status, 200);
  assert.equal(studentLangs.json.languages.length, 1);
  assert.equal(studentLangs.json.languages[0].id, 'greek');
  assert.equal(studentLangs.json.languages[0].characters[0].char, 'α');

  const saveProg = await invokeHandler(handler, 'PUT', '/api/progress', {
    cookie: studentCookie,
    body: {
      progress: {
        version: 2,
        updatedAt: 1000,
        practicedChars: ['α'],
        characters: {
          α: { practicedCount: 2, matchedCount: 1, firstPracticedAt: 900, lastPracticedAt: 1000 },
        },
        resume: {
          language: 'greek',
          script: 'alphabet',
          hindiScript: 'hindi-vowels',
          selectedChar: 'α',
        },
        preferences: {},
      },
    },
  });
  assert.equal(saveProg.status, 200);

  const studentsList = await invokeHandler(handler, 'GET', '/api/admin/students', {
    cookie: adminCookie,
  });
  assert.equal(studentsList.status, 200);
  assert.equal(studentsList.json.students[0].email, 'aarav@example.com');
  assert.equal(studentsList.json.students[0].password, '1234');
  assert.deepEqual(studentsList.json.students[0].progress.practicedChars, ['α']);

  // Built-in character override upsert (zero duplicate rows in characters table)
  const override1 = await invokeHandler(handler, 'POST', '/api/admin/languages/japanese/characters', {
    cookie: adminCookie,
    body: {
      scriptId: 'hiragana',
      char: 'あ',
      romaji: 'a-custom',
      strokes: ['M10,20 L90,20'],
      numberPositions: [{ x: 10, y: 15, num: 1 }],
    },
  });
  assert.equal(override1.status, 201);

  const override2 = await invokeHandler(handler, 'POST', '/api/admin/languages/japanese/characters', {
    cookie: adminCookie,
    body: {
      scriptId: 'hiragana',
      char: 'あ',
      romaji: 'a-updated',
      strokes: ['M10,30 L90,30'],
      numberPositions: [{ x: 10, y: 25, num: 1 }],
    },
  });
  assert.equal(override2.status, 200);
  assert.equal(override2.json.character.id, override1.json.character.id);

  const jpChars = await invokeHandler(handler, 'GET', '/api/admin/languages/japanese/characters', {
    cookie: adminCookie,
  });
  assert.equal(jpChars.status, 200);
  assert.equal(jpChars.json.characters.length, 1);
  assert.equal(jpChars.json.characters[0].romaji, 'a-updated');

  // Cannot disable the last remaining enabled language
  const disableGreek = await invokeHandler(handler, 'PATCH', '/api/admin/languages/greek', {
    cookie: adminCookie,
    body: { enabled: false },
  });
  assert.equal(disableGreek.status, 200);

  const disableLast = await invokeHandler(handler, 'PATCH', '/api/admin/languages/japanese', {
    cookie: adminCookie,
    body: { enabled: false },
  });
  assert.equal(disableLast.status, 400);

  // Monotonic progress enforcement: student cannot lower/wipe counts or claim matched > practiced
  assert.ok(studentLogin.json.storageKey);
  const tamperProg = await invokeHandler(handler, 'PUT', '/api/progress', {
    cookie: studentCookie,
    body: {
      progress: {
        version: 2,
        updatedAt: 2000,
        practicedChars: [],
        characters: {
          α: { practicedCount: 0, matchedCount: 99, firstPracticedAt: 900, lastPracticedAt: 2000 },
        },
      },
    },
  });
  assert.equal(tamperProg.status, 200);

  const afterTamper = await invokeHandler(handler, 'GET', '/api/progress', {
    cookie: studentCookie,
  });
  assert.equal(afterTamper.json.progress.characters['α'].practicedCount, 2);
  assert.equal(afterTamper.json.progress.characters['α'].matchedCount, 2);

  // Teachers cannot reset student progress via PATCH
  const attemptReset = await invokeHandler(
    handler,
    'PATCH',
    `/api/admin/students/${createStudent.json.student.id}`,
    {
      cookie: adminCookie,
      body: { resetProgress: true },
    }
  );
  assert.equal(attemptReset.status, 200);
  assert.equal(attemptReset.json.student.progress.characters['α'].practicedCount, 2);

  // Bulk delete students (admin only)
  const s2 = await invokeHandler(handler, 'POST', '/api/admin/students', {
    cookie: adminCookie,
    body: { username: 'yuki', displayName: 'Yuki', pin: '5678' },
  });
  assert.equal(s2.status, 201);

  const bulkForbidden = await invokeHandler(handler, 'POST', '/api/admin/students/bulk-delete', {
    cookie: studentCookie,
    body: { ids: [s2.json.student.id] },
  });
  assert.equal(bulkForbidden.status, 403);

  const bulkDel = await invokeHandler(handler, 'POST', '/api/admin/students/bulk-delete', {
    cookie: adminCookie,
    body: { ids: [createStudent.json.student.id, s2.json.student.id] },
  });
  assert.equal(bulkDel.status, 200);
  assert.equal(bulkDel.json.deletedCount, 2);

  const afterBulk = await invokeHandler(handler, 'GET', '/api/admin/students', {
    cookie: adminCookie,
  });
  assert.equal(afterBulk.json.students.length, 0);

  // Logout invalidates session token
  const logoutRes = await invokeHandler(handler, 'POST', '/api/auth/logout', {
    cookie: adminCookie,
  });
  assert.equal(logoutRes.status, 200);
  const meAfterLogout = await invokeHandler(handler, 'GET', '/api/auth/me', {
    cookie: adminCookie,
  });
  assert.equal(meAfterLogout.status, 401);

  // Rate limiting blocks after 10 failed login attempts
  for (let i = 0; i < 10; i++) {
    const fail = await invokeHandler(handler, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: 'wrong-password' },
    });
    assert.equal(fail.status, 401);
  }
  const rateLimited = await invokeHandler(handler, 'POST', '/api/auth/login', {
    body: { username: 'admin', password: 'wrong-password' },
  });
  assert.equal(rateLimited.status, 429);

  db.close();
});

test('Admin-only git update endpoints restrict students and report/apply main updates', async () => {
  const db = openClassroomDb(':memory:');
  const calls = [];
  const handler = createClassroomHandler(db, {
    runCommand: async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'rev-parse' && args[2] === 'HEAD') return { stdout: 'abc1234', stderr: '' };
      if (args[0] === 'rev-parse' && args[2] === 'origin/main') return { stdout: 'def5678', stderr: '' };
      if (args[0] === 'rev-list') return { stdout: '2', stderr: '' };
      if (args[0] === 'log') return { stdout: 'feat: word practice\nfix(admin): faster reports', stderr: '' };
      if (args[0] === 'config') return { stdout: 'https://github.com/aayushkumaraks/Learn2Write.git', stderr: '' };
      return { stdout: 'ok', stderr: '' };
    },
  });

  const adminLogin = await invokeHandler(handler, 'POST', '/api/auth/login', {
    body: { username: 'admin', password: process.env.CLASSROOM_ADMIN_PASSWORD || 'admin123' },
  });
  const adminCookie = extractCookiePair(adminLogin.headers);

  await invokeHandler(handler, 'POST', '/api/admin/students', {
    cookie: adminCookie,
    body: { username: 'stu', displayName: 'Stu', pin: '1234' },
  });
  const stuLogin = await invokeHandler(handler, 'POST', '/api/auth/login', {
    body: { username: 'stu', password: '1234' },
  });
  const stuCookie = extractCookiePair(stuLogin.headers);

  // Student blocked
  const stuCheck = await invokeHandler(handler, 'GET', '/api/admin/update/status', {
    cookie: stuCookie,
  });
  assert.equal(stuCheck.status, 403);
  const stuApply = await invokeHandler(handler, 'POST', '/api/admin/update/apply', {
    cookie: stuCookie,
  });
  assert.equal(stuApply.status, 403);

  // Admin checks & applies update
  const adminCheck = await invokeHandler(handler, 'GET', '/api/admin/update/status', {
    cookie: adminCookie,
  });
  assert.equal(adminCheck.status, 200);
  assert.equal(adminCheck.json.updateAvailable, true);
  assert.equal(adminCheck.json.behindCount, 2);
  assert.deepEqual(adminCheck.json.highlights, ['Word practice', 'Faster reports']);
  assert.equal(
    adminCheck.json.devLogsUrl,
    'https://github.com/aayushkumaraks/Learn2Write/compare/abc1234...def5678'
  );

  const adminApply = await invokeHandler(handler, 'POST', '/api/admin/update/apply', {
    cookie: adminCookie,
  });
  assert.equal(adminApply.status, 200);
  assert.equal(adminApply.json.ok, true);
  assert.ok(calls.some((c) => c[0] === 'git' && c[1] === 'pull' && c[4] === 'main'));
  assert.ok(calls.some((c) => c[0] === 'npm' && c[2] === 'build'));

  db.close();
});
