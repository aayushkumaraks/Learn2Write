/**
 * Web Crypto AES-GCM encryption for Classroom Mode local cache and pending sync queue.
 * The 256-bit key is derived per authenticated server session and kept strictly in memory.
 */

const CLASSROOM_CACHE_PREFIX = 'learn2write.classroom.cache.v1.';

let activeKey: CryptoKey | null = null;

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function setClassroomCryptoKey(base64Key: string | null | undefined): Promise<void> {
  if (!base64Key || typeof crypto === 'undefined' || !crypto.subtle) {
    activeKey = null;
    return;
  }
  try {
    const raw = base64ToBytes(base64Key);
    activeKey = await crypto.subtle.importKey(
      'raw',
      raw.buffer as ArrayBuffer,
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt']
    );
  } catch {
    activeKey = null;
  }
}

export function clearClassroomCryptoKey(): void {
  activeKey = null;
}

export function hasClassroomCryptoKey(): boolean {
  return activeKey !== null;
}

export async function encryptClassroomData(payload: unknown): Promise<string | null> {
  if (!activeKey || typeof crypto === 'undefined' || !crypto.subtle) {
    return null;
  }
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      activeKey,
      encoded.buffer as ArrayBuffer
    );
    return `v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuf))}`;
  } catch {
    return null;
  }
}

export async function decryptClassroomData<T>(cipherText: string): Promise<T | null> {
  if (!activeKey || typeof crypto === 'undefined' || !crypto.subtle) {
    return null;
  }
  if (!cipherText.startsWith('v1:')) return null;
  const parts = cipherText.split(':');
  if (parts.length !== 3) return null;
  try {
    const iv = base64ToBytes(parts[1]);
    const data = base64ToBytes(parts[2]);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      activeKey,
      data.buffer as ArrayBuffer
    );
    return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
  } catch {
    // Decryption fails if data was tampered with or key changed
    return null;
  }
}

export async function saveEncryptedClassroomCache(
  userId: string,
  payload: unknown
): Promise<void> {
  if (typeof localStorage === 'undefined') return;
  const encrypted = await encryptClassroomData(payload);
  if (!encrypted) return;
  try {
    localStorage.setItem(`${CLASSROOM_CACHE_PREFIX}${userId}`, encrypted);
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadEncryptedClassroomCache<T>(userId: string): Promise<T | null> {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${CLASSROOM_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    return await decryptClassroomData<T>(raw);
  } catch {
    return null;
  }
}

export function clearEncryptedClassroomCache(userId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${CLASSROOM_CACHE_PREFIX}${userId}`);
  } catch {
    // Ignore
  }
}
