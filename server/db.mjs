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
  migrateUsersColumns(db);

  seedInitialData(db);
  return db;
}

function migrateUsersColumns(db) {
  const cols = db.prepare('PRAGMA table_info(users)').all();
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('email')) {
    db.exec('ALTER TABLE users ADD COLUMN email TEXT NULL;');
  }
  if (!names.has('admin_encrypted_password')) {
    db.exec('ALTER TABLE users ADD COLUMN admin_encrypted_password TEXT NULL;');
  }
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
      null,
      'admin',
      hashPassword(adminPass),
      null,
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
