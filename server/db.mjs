import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, normalizeDisplayName, normalizeUsername } from './auth.mjs';
import {
  LANGUAGE_QUERIES,
  PRAGMA_SQL,
  SCHEMA_SQL,
  USER_QUERIES,
} from './queries.mjs';

export function openClassroomDb(dbPath) {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(PRAGMA_SQL.ENABLE_WAL);
  db.exec(PRAGMA_SQL.ENABLE_FOREIGN_KEYS);
  db.exec(SCHEMA_SQL);

  seedInitialData(db);
  return db;
}

function seedInitialData(db) {
  const now = Date.now();

  const adminExists = db.prepare(USER_QUERIES.FIND_FIRST_ADMIN).get();

  if (!adminExists) {
    const adminUser = normalizeUsername(process.env.CLASSROOM_ADMIN_USER || 'admin');
    const adminDisplay = normalizeDisplayName(process.env.CLASSROOM_ADMIN_NAME || 'Teacher Admin');
    const adminPass = process.env.CLASSROOM_ADMIN_PASSWORD || 'admin123';
    db.prepare(USER_QUERIES.INSERT_USER).run(
      'admin',
      adminUser,
      adminDisplay,
      'admin',
      hashPassword(adminPass),
      null,
      now,
      now
    );
  }

  const builtins = [
    {
      id: 'japanese',
      name: 'Japanese',
      enabled: 1,
      scripts: [
        { id: 'hiragana', label: 'Hiragana' },
        { id: 'katakana', label: 'Katakana' },
        { id: 'kanji', label: 'Kanji' },
      ],
      sortOrder: 0,
    },
    {
      id: 'thai',
      name: 'Thai',
      enabled: 0,
      scripts: [{ id: 'thai', label: 'Consonants' }],
      sortOrder: 1,
    },
    {
      id: 'hindi',
      name: 'Hindi',
      enabled: 0,
      scripts: [
        { id: 'hindi-vowels', label: 'Vowels' },
        { id: 'hindi-consonants', label: 'Consonants' },
        { id: 'hindi-combinations', label: 'Combinations' },
      ],
      sortOrder: 2,
    },
  ];

  const insertLang = db.prepare(LANGUAGE_QUERIES.INSERT_OR_IGNORE_BUILTIN);

  for (const lang of builtins) {
    insertLang.run(
      lang.id,
      lang.name,
      lang.enabled,
      JSON.stringify(lang.scripts),
      lang.sortOrder,
      now,
      now
    );
  }
}
