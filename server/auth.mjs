import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const SCRYPT_KEYLEN = 64;
const SESSION_KEY_PEPPER = randomBytes(32).toString('hex');
let cachedCipherKey = null;

function getCredentialCipherKey() {
  if (cachedCipherKey) return cachedCipherKey;
  if (process.env.CLASSROOM_CREDENTIAL_SECRET) {
    cachedCipherKey = createHash('sha256')
      .update(process.env.CLASSROOM_CREDENTIAL_SECRET)
      .digest();
    return cachedCipherKey;
  }

  const secretPath = resolve(process.env.CLASSROOM_SECRET_PATH || './data/.classroom-secret');
  try {
    if (existsSync(secretPath)) {
      const hex = readFileSync(secretPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedCipherKey = Buffer.from(hex, 'hex');
        return cachedCipherKey;
      }
    }
    const generated = randomBytes(32);
    mkdirSync(dirname(secretPath), { recursive: true });
    writeFileSync(secretPath, generated.toString('hex'), { mode: 0o600 });
    cachedCipherKey = generated;
    return cachedCipherKey;
  } catch {
    cachedCipherKey = randomBytes(32);
    return cachedCipherKey;
  }
}

export function encryptAdminCredential(plainText) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getCredentialCipherKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptAdminCredential(stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return null;
  const parts = stored.split(':');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const decipher = createDecipheriv('aes-256-gcm', getCredentialCipherKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function deriveClientStorageKey(sessionToken, userId) {
  return createHmac('sha256', SESSION_KEY_PEPPER)
    .update(`${sessionToken}:${userId}`)
    .digest('base64');
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.includes(':')) {
    return false;
  }
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = scryptSync(password, salt, keyBuf.length);
    return keyBuf.length === derived.length && timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

export function createSessionToken() {
  return randomBytes(32).toString('hex');
}

export function normalizeUsername(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeDisplayName(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function slugify(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
