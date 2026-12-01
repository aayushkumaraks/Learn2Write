import { describe, expect, it } from 'vitest';
import {
  clearClassroomCryptoKey,
  decryptClassroomData,
  encryptClassroomData,
  setClassroomCryptoKey,
} from '../utils/classroomCrypto';
import { getBuiltinCharacters, mergeCharactersWithOverrides } from '../utils/languageCharacters';
import { drawnStrokesToCharacterData } from '../utils/strokeToSvg';
import { validateDrawnCharacter } from '../utils/strokeValidator';
import type { DrawnStroke, KanaCharacter } from '../types/kana';

describe('strokeToSvg conversion & validation roundtrip', () => {
  it('converts DrawnStroke[] into 109x109 SVG paths that validate against the same stroke', () => {
    const stroke: DrawnStroke = {
      pencil: 'brush',
      size: 'medium',
      color: '#1b2430',
      points: [
        { x: 0.2, y: 0.5, t: 0, pressure: 0.5 },
        { x: 0.5, y: 0.48, t: 20, pressure: 0.5 },
        { x: 0.8, y: 0.5, t: 40, pressure: 0.5 },
      ],
    };

    const { strokes, numberPositions } = drawnStrokesToCharacterData([stroke]);
    expect(strokes).toHaveLength(1);
    expect(strokes[0]).toMatch(/^M/);
    expect(numberPositions).toEqual([expect.objectContaining({ num: 1 })]);

    const char: KanaCharacter = {
      char: '一',
      romaji: 'ichi',
      row: 'r0',
      col: 0,
      script: 'custom',
      unicode: '4e00',
      strokes,
      numberPositions,
    };

    const result = validateDrawnCharacter([stroke], char, 'medium');
    expect(result.status).toBe('matched');
    expect(result.isMatch).toBe(true);
  });

  it('merges built-in characters with SQLite overrides without duplication', () => {
    const hiragana = getBuiltinCharacters('japanese', 'hiragana');
    const merged = mergeCharactersWithOverrides(hiragana, [
      {
        id: 'ov-1',
        languageId: 'japanese',
        scriptId: 'hiragana',
        char: 'あ',
        romaji: 'a-edited',
        row: 'r0',
        col: 0,
        sortOrder: 0,
        strokes: ['M10,20 L90,20'],
        numberPositions: [{ x: 10, y: 15, num: 1 }],
        createdAt: 1,
        updatedAt: 2,
      },
    ]);

    expect(merged).toHaveLength(hiragana.length);
    const first = merged.find((m) => m.character.char === 'あ');
    expect(first?.isOverride).toBe(true);
    expect(first?.overrideId).toBe('ov-1');
    expect(first?.character.romaji).toBe('a-edited');
    expect(first?.character.strokes).toEqual(['M10,20 L90,20']);
  });

  it('encrypts and decrypts classroom cache with AES-GCM and rejects tampered ciphertext', async () => {
    const rawKey = new Uint8Array(32).fill(7);
    const b64Key = btoa(String.fromCharCode(...rawKey));
    await setClassroomCryptoKey(b64Key);

    const payload = { practicedChars: ['あ'], characters: { あ: { practicedCount: 2, matchedCount: 2 } } };
    const encrypted = await encryptClassroomData(payload);
    expect(encrypted).toMatch(/^v1:/);
    expect(encrypted).not.toContain('practicedChars');

    const decrypted = await decryptClassroomData<typeof payload>(encrypted!);
    expect(decrypted).toEqual(payload);

    // Tampered ciphertext must fail decryption
    const tampered = `${encrypted!.slice(0, -4)}AAAA`;
    expect(await decryptClassroomData(tampered)).toBeNull();

    clearClassroomCryptoKey();
  });
});
