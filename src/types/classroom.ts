import type { StrokeNumberPos } from './kana';
import type { PersistedProgressData } from '../utils/progressStorage';

export type ClassroomRole = 'admin' | 'student';

export interface ClassroomUser {
  id: string;
  username: string;
  displayName: string;
  email?: string | null;
  role: ClassroomRole;
  assignedLanguages: string[] | null;
  createdAt: number;
  lastActiveAt: number;
}

export interface ClassroomScriptDef {
  id: string;
  label: string;
}

export interface ClassroomCharacter {
  id: string;
  languageId: string;
  scriptId: string;
  char: string;
  romaji: string;
  row: string;
  col: number;
  sortOrder: number;
  strokes: string[];
  numberPositions: StrokeNumberPos[];
  createdAt: number;
  updatedAt: number;
}

export interface ClassroomLanguage {
  id: string;
  name: string;
  isBuiltin: boolean;
  enabled: boolean;
  scripts: ClassroomScriptDef[];
  sortOrder: number;
  characterCount: number;
  characters?: ClassroomCharacter[];
  createdAt: number;
  updatedAt: number;
}

export interface ClassroomStudentRecord extends ClassroomUser {
  password?: string | null;
  progress: PersistedProgressData | null;
  progressUpdatedAt?: number;
}
