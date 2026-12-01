import type { ClassroomCharacter, ClassroomLanguage } from '../types/classroom';
import type { StrokeNumberPos } from '../types/kana';

export interface ShareStrokeMetadata {
  authorName: string;
  strokeName: string;
  institution: string;
  customMessage: string;
}

export interface SharedStrokeCharacter {
  scriptId: string;
  char: string;
  romaji: string;
  row: string;
  col: number;
  sortOrder: number;
  strokes: string[];
  numberPositions: StrokeNumberPos[];
}

export interface SharedStrokeDataExport {
  format: 'learn2write-stroke-data';
  version: 1;
  exportedAt: string;
  metadata: ShareStrokeMetadata;
  language: {
    id: string;
    name: string;
    isBuiltin: boolean;
  };
  characterCount: number;
  characters: SharedStrokeCharacter[];
}

export function buildSharedStrokeDataPayload({
  language,
  characters,
  metadata,
}: {
  language: Pick<ClassroomLanguage, 'id' | 'name' | 'isBuiltin'>;
  characters: ClassroomCharacter[];
  metadata: ShareStrokeMetadata;
}): SharedStrokeDataExport {
  return {
    format: 'learn2write-stroke-data',
    version: 1,
    exportedAt: new Date().toISOString(),
    metadata: {
      authorName: metadata.authorName.trim(),
      strokeName: metadata.strokeName.trim(),
      institution: metadata.institution.trim(),
      customMessage: metadata.customMessage.trim(),
    },
    language: {
      id: language.id,
      name: language.name,
      isBuiltin: language.isBuiltin,
    },
    characterCount: characters.length,
    characters: characters.map((c) => ({
      scriptId: c.scriptId,
      char: c.char,
      romaji: c.romaji,
      row: c.row,
      col: c.col,
      sortOrder: c.sortOrder,
      strokes: c.strokes,
      numberPositions: c.numberPositions,
    })),
  };
}

export function buildShareStrokeFilename(strokeName: string, date?: string): string {
  const slug = strokeName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const stamp = date ?? new Date().toISOString().slice(0, 10);
  return `learn2write-${slug || 'stroke-data'}-${stamp}.json`;
}

export function downloadSharedStrokeDataJson(
  payload: SharedStrokeDataExport,
  filename?: string
): string {
  if (!payload.characters || payload.characters.length === 0) {
    throw new Error('No stroke data selected to export.');
  }
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Browser file download is unavailable in this environment.');
  }

  const resolvedFilename =
    filename ?? buildShareStrokeFilename(payload.metadata.strokeName);
  let url: string | null = null;
  try {
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = resolvedFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return resolvedFilename;
  } catch (err) {
    throw new Error(
      err instanceof Error
        ? `Failed to download stroke data: ${err.message}`
        : 'Failed to download stroke data file.'
    );
  } finally {
    if (url) {
      URL.revokeObjectURL(url);
    }
  }
}

export function parseSharedStrokeDataFile(fileText: string): SharedStrokeDataExport {
  if (!fileText || !fileText.trim()) {
    throw new Error('The selected file is empty.');
  }

  let raw: unknown;
  try {
    raw = JSON.parse(fileText);
  } catch {
    throw new Error('Invalid JSON file. Please select a valid Learn2Write stroke data file.');
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid stroke data file structure.');
  }

  const data = raw as Record<string, unknown>;
  if (data.format !== 'learn2write-stroke-data' || data.version !== 1) {
    throw new Error('Unsupported file format. Please select a Learn2Write exported JSON file.');
  }

  const lang = data.language as Record<string, unknown> | undefined;
  if (!lang || typeof lang !== 'object' || typeof lang.name !== 'string' || !lang.name.trim()) {
    throw new Error('Stroke data file is missing a valid language definition.');
  }

  if (!Array.isArray(data.characters) || data.characters.length === 0) {
    throw new Error('Stroke data file contains no characters to import.');
  }

  const validatedChars: SharedStrokeCharacter[] = data.characters.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Invalid character entry at index ${idx}.`);
    }
    const ch = item as Record<string, unknown>;
    const glyph = typeof ch.char === 'string' ? ch.char.trim() : '';
    if (!glyph) {
      throw new Error(`Character entry at index ${idx} is missing a glyph.`);
    }
    if (!Array.isArray(ch.strokes) || ch.strokes.length === 0) {
      throw new Error(`Character "${glyph}" has no stroke paths.`);
    }
    const strokes = ch.strokes
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .map((s) => s.trim());
    if (strokes.length === 0) {
      throw new Error(`Character "${glyph}" has no valid stroke paths.`);
    }
    const numberPositions: StrokeNumberPos[] = Array.isArray(ch.numberPositions)
      ? ch.numberPositions.map((np, sIdx) => {
          const obj = (np && typeof np === 'object' ? np : {}) as Record<string, unknown>;
          return {
            x: typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : 12,
            y: typeof obj.y === 'number' && Number.isFinite(obj.y) ? obj.y : 16 + sIdx * 10,
            num: typeof obj.num === 'number' && Number.isFinite(obj.num) ? obj.num : sIdx + 1,
          };
        })
      : strokes.map((_, sIdx) => ({ x: 12, y: 16 + sIdx * 10, num: sIdx + 1 }));

    return {
      scriptId: typeof ch.scriptId === 'string' && ch.scriptId.trim() ? ch.scriptId.trim() : 'default',
      char: glyph,
      romaji: typeof ch.romaji === 'string' ? ch.romaji : '',
      row: typeof ch.row === 'string' ? ch.row : `r${Math.floor(idx / 5)}`,
      col: typeof ch.col === 'number' ? ch.col : idx % 5,
      sortOrder: typeof ch.sortOrder === 'number' ? ch.sortOrder : idx,
      strokes,
      numberPositions,
    };
  });

  const meta = (data.metadata && typeof data.metadata === 'object'
    ? data.metadata
    : {}) as Record<string, unknown>;

  return {
    format: 'learn2write-stroke-data',
    version: 1,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : new Date().toISOString(),
    metadata: {
      authorName: typeof meta.authorName === 'string' ? meta.authorName : '',
      strokeName: typeof meta.strokeName === 'string' ? meta.strokeName : '',
      institution: typeof meta.institution === 'string' ? meta.institution : '',
      customMessage: typeof meta.customMessage === 'string' ? meta.customMessage : '',
    },
    language: {
      id: typeof lang.id === 'string' && lang.id.trim() ? lang.id.trim() : lang.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name: lang.name.trim(),
      isBuiltin: Boolean(lang.isBuiltin),
    },
    characterCount: validatedChars.length,
    characters: validatedChars,
  };
}
