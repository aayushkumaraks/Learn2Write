import type {
  ClassroomCharacter,
  ClassroomLanguage,
  ClassroomScriptDef,
  ClassroomStudentRecord,
  ClassroomUser,
} from '../types/classroom';
import type { StrokeNumberPos } from '../types/kana';
import {
  clearClassroomCryptoKey,
  decryptClassroomData,
  encryptClassroomData,
  setClassroomCryptoKey,
} from './classroomCrypto';
import type { PersistedProgressData } from './progressStorage';

const PENDING_SYNC_KEY = 'learn2write.classroom.pendingSync.v1';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new ApiError('Server did not return JSON', res.status || 503);
  }

  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status);
  }
  return data;
}

export async function checkClassroomServerAvailable(): Promise<boolean> {
  if (typeof fetch !== 'function') return false;
  try {
    const res = await fetch('/api/health', { credentials: 'include' });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) return false;
    const data = (await res.json()) as { ok?: boolean; mode?: string };
    return Boolean(data?.ok && data?.mode === 'classroom');
  } catch {
    return false;
  }
}

export async function classroomLogin(
  username: string,
  password: string
): Promise<{ user: ClassroomUser }> {
  const data = await apiRequest<{ user: ClassroomUser; storageKey?: string }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }
  );
  await setClassroomCryptoKey(data.storageKey);
  return { user: data.user };
}

export async function classroomLogout(): Promise<void> {
  clearClassroomCryptoKey();
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch {
    // Ignore logout errors when offline
  }
}

export async function getClassroomMe(): Promise<ClassroomUser | null> {
  try {
    const data = await apiRequest<{ user: ClassroomUser; storageKey?: string }>('/api/auth/me');
    await setClassroomCryptoKey(data.storageKey);
    return data.user;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

export async function fetchClassroomLanguages(): Promise<ClassroomLanguage[]> {
  const data = await apiRequest<{ languages: ClassroomLanguage[] }>('/api/classroom/languages');
  return data.languages;
}

export async function fetchServerProgress(): Promise<PersistedProgressData | null> {
  const data = await apiRequest<{ progress: PersistedProgressData | null }>('/api/progress');
  return data.progress;
}

export async function queueProgressSync(
  userId: string,
  progress: PersistedProgressData
): Promise<void> {
  if (typeof localStorage === 'undefined') return;
  const encrypted = await encryptClassroomData({ userId, progress });
  if (!encrypted) return;
  try {
    localStorage.setItem(PENDING_SYNC_KEY, encrypted);
  } catch {
    // Ignore storage quota errors
  }
}

export function clearPendingProgressSync(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(PENDING_SYNC_KEY);
  } catch {
    // Ignore
  }
}

export async function syncProgressToServer(
  userId: string,
  progress: PersistedProgressData
): Promise<boolean> {
  try {
    await apiRequest('/api/progress', {
      method: 'PUT',
      body: JSON.stringify({ progress }),
    });
    clearPendingProgressSync();
    return true;
  } catch {
    await queueProgressSync(userId, progress);
    return false;
  }
}

export async function flushPendingProgressSync(currentUserId: string): Promise<boolean> {
  if (typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(PENDING_SYNC_KEY);
    if (!raw) return false;
    const parsed = await decryptClassroomData<{ userId?: string; progress?: PersistedProgressData }>(
      raw
    );
    if (!parsed || parsed.userId !== currentUserId || !parsed.progress) return false;
    return await syncProgressToServer(currentUserId, parsed.progress);
  } catch {
    return false;
  }
}

// --- Admin API ---

export async function adminListStudents(): Promise<ClassroomStudentRecord[]> {
  const data = await apiRequest<{ students: ClassroomStudentRecord[] }>('/api/admin/students');
  return data.students;
}

export async function adminCreateStudent(input: {
  username: string;
  displayName: string;
  email?: string | null;
  pin: string;
  assignedLanguages?: string[] | null;
}): Promise<ClassroomStudentRecord> {
  const data = await apiRequest<{ student: ClassroomStudentRecord }>('/api/admin/students', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.student;
}

export async function adminUpdateStudent(
  id: string,
  input: {
    displayName?: string;
    email?: string | null;
    pin?: string;
    assignedLanguages?: string[] | null;
  }
): Promise<ClassroomStudentRecord> {
  const data = await apiRequest<{ student: ClassroomStudentRecord }>(
    `/api/admin/students/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
  return data.student;
}

export async function adminDeleteStudent(id: string): Promise<void> {
  await apiRequest(`/api/admin/students/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function adminBulkDeleteStudents(ids: string[]): Promise<number> {
  const data = await apiRequest<{ deletedCount: number }>('/api/admin/students/bulk-delete', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
  return data.deletedCount;
}

export async function adminListLanguages(): Promise<ClassroomLanguage[]> {
  const data = await apiRequest<{ languages: ClassroomLanguage[] }>('/api/admin/languages');
  return data.languages;
}

export async function adminCreateLanguage(input: {
  name: string;
  scripts?: ClassroomScriptDef[];
  enabled?: boolean;
}): Promise<ClassroomLanguage> {
  const data = await apiRequest<{ language: ClassroomLanguage }>('/api/admin/languages', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.language;
}

export async function adminUpdateLanguage(
  id: string,
  input: {
    name?: string;
    enabled?: boolean;
    scripts?: ClassroomScriptDef[];
  }
): Promise<ClassroomLanguage> {
  const data = await apiRequest<{ language: ClassroomLanguage }>(
    `/api/admin/languages/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
  return data.language;
}

export async function adminDeleteLanguage(id: string): Promise<void> {
  await apiRequest(`/api/admin/languages/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function adminListCharacters(languageId: string): Promise<ClassroomCharacter[]> {
  const data = await apiRequest<{ characters: ClassroomCharacter[] }>(
    `/api/admin/languages/${encodeURIComponent(languageId)}/characters`
  );
  return data.characters;
}

export async function adminCreateCharacter(
  languageId: string,
  input: {
    scriptId: string;
    char: string;
    romaji: string;
    strokes: string[];
    numberPositions: StrokeNumberPos[];
  }
): Promise<ClassroomCharacter> {
  const data = await apiRequest<{ character: ClassroomCharacter }>(
    `/api/admin/languages/${encodeURIComponent(languageId)}/characters`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
  return data.character;
}

export async function adminUpdateCharacter(
  charId: string,
  input: {
    scriptId?: string;
    char?: string;
    romaji?: string;
    strokes?: string[];
    numberPositions?: StrokeNumberPos[];
  }
): Promise<ClassroomCharacter> {
  const data = await apiRequest<{ character: ClassroomCharacter }>(
    `/api/admin/characters/${encodeURIComponent(charId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
  return data.character;
}

export async function adminDeleteCharacter(charId: string): Promise<void> {
  await apiRequest(`/api/admin/characters/${encodeURIComponent(charId)}`, { method: 'DELETE' });
}

export interface AppUpdateStatus {
  supported: boolean;
  currentBranch?: string;
  currentCommit?: string;
  remoteCommit?: string;
  behindCount: number;
  updateAvailable: boolean;
  commits: string[];
  error?: string;
}

export interface AppUpdateApplyResult {
  ok: boolean;
  currentCommit: string;
  pullOutput: string;
  buildOutput: string;
  restartRecommended: boolean;
}

export async function adminGetUpdateStatus(): Promise<AppUpdateStatus> {
  return apiRequest<AppUpdateStatus>('/api/admin/update/status');
}

export async function adminApplyUpdate(): Promise<AppUpdateApplyResult> {
  return apiRequest<AppUpdateApplyResult>('/api/admin/update/apply', {
    method: 'POST',
  });
}
