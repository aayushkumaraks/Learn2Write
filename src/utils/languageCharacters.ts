import {
  getHindiList,
  HINDI_COMBINATIONS_LIST,
  HINDI_CONSONANTS_LIST,
  HINDI_VOWELS_LIST,
} from '../data/hindi';
import { getKanaList, HIRAGANA_LIST, KANJI_LIST, KATAKANA_LIST } from '../data/kana';
import { THAI_CONSONANTS_LIST } from '../data/thai';
import type { ClassroomCharacter } from '../types/classroom';
import type { HindiScript, KanaCharacter, KanaScript } from '../types/kana';

export interface MergedCharacterItem {
  character: KanaCharacter;
  overrideId: string | null;
  isOverride: boolean;
}

export function getBuiltinCharacters(
  languageId: string,
  scriptId?: string
): KanaCharacter[] {
  if (languageId === 'japanese') {
    if (scriptId) return getKanaList(scriptId as KanaScript);
    return [...HIRAGANA_LIST, ...KATAKANA_LIST, ...KANJI_LIST];
  }
  if (languageId === 'thai') {
    return THAI_CONSONANTS_LIST;
  }
  if (languageId === 'hindi') {
    if (scriptId) return getHindiList(scriptId as HindiScript);
    return [...HINDI_VOWELS_LIST, ...HINDI_CONSONANTS_LIST, ...HINDI_COMBINATIONS_LIST];
  }
  return [];
}

function toKanaCharacter(c: ClassroomCharacter, idx: number): KanaCharacter {
  return {
    char: c.char,
    romaji: c.romaji,
    row: c.row || `r${Math.floor(idx / 5)}`,
    col: c.col ?? idx % 5,
    script: c.scriptId,
    unicode: c.char.codePointAt(0)?.toString(16).padStart(4, '0') ?? String(idx),
    strokes: c.strokes,
    numberPositions: c.numberPositions,
  };
}

/**
 * Merges built-in characters with SQLite character overrides (zero redundancy:
 * only edited built-in characters or custom characters live in SQLite).
 */
export function mergeCharactersWithOverrides(
  builtinList: KanaCharacter[],
  overrides: ClassroomCharacter[],
  scriptFilter?: string
): MergedCharacterItem[] {
  const filteredOverrides = scriptFilter
    ? overrides.filter((o) => o.scriptId === scriptFilter)
    : overrides;

  const overrideMap = new Map<string, ClassroomCharacter>();
  for (const ov of filteredOverrides) {
    overrideMap.set(`${ov.scriptId}::${ov.char}`, ov);
  }

  const seenKeys = new Set<string>();
  const merged: MergedCharacterItem[] = builtinList.map((base) => {
    const key = `${base.script}::${base.char}`;
    seenKeys.add(key);
    const ov = overrideMap.get(key);
    if (!ov) {
      return { character: base, overrideId: null, isOverride: false };
    }
    return {
      character: {
        ...base,
        romaji: ov.romaji || base.romaji,
        strokes: ov.strokes,
        numberPositions: ov.numberPositions,
      },
      overrideId: ov.id,
      isOverride: true,
    };
  });

  // Append any custom characters not in the built-in list
  filteredOverrides.forEach((ov, idx) => {
    const key = `${ov.scriptId}::${ov.char}`;
    if (!seenKeys.has(key)) {
      merged.push({
        character: toKanaCharacter(ov, idx),
        overrideId: ov.id,
        isOverride: false,
      });
    }
  });

  return merged;
}
