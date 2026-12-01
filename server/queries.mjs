/**
 * Centralized, labelled SQL queries for the Learn2Write Classroom SQLite database.
 */

export const PRAGMA_SQL = {
  ENABLE_WAL: 'PRAGMA journal_mode = WAL;',
  ENABLE_FOREIGN_KEYS: 'PRAGMA foreign_keys = ON;',
};

export const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'student')),
    password_hash TEXT NOT NULL,
    admin_encrypted_password TEXT NULL,
    assigned_languages TEXT NULL,
    created_at INTEGER NOT NULL,
    last_active_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS languages (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    scripts_json TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY,
    language_id TEXT NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
    script_id TEXT NOT NULL,
    char TEXT NOT NULL,
    romaji TEXT NOT NULL,
    row_key TEXT NOT NULL DEFAULT '',
    col_index INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    strokes_json TEXT NOT NULL,
    number_positions_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS student_progress (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    progress_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`;

export const USER_QUERIES = {
  FIND_FIRST_ADMIN: "SELECT id FROM users WHERE role = 'admin' LIMIT 1",
  FIND_BY_ID: 'SELECT * FROM users WHERE id = ?',
  FIND_BY_USERNAME: 'SELECT * FROM users WHERE username = ?',
  FIND_ID_BY_USERNAME: 'SELECT id FROM users WHERE username = ?',
  FIND_STUDENT_BY_ID: "SELECT * FROM users WHERE id = ? AND role = 'student'",
  LIST_STUDENTS_WITH_PROGRESS: `
    SELECT u.*, sp.progress_json, sp.updated_at AS progress_updated_at
    FROM users u
    LEFT JOIN student_progress sp ON sp.user_id = u.id
    WHERE u.role = 'student'
    ORDER BY u.display_name COLLATE NOCASE ASC
  `,
  INSERT_USER: `
    INSERT INTO users (id, username, display_name, email, role, password_hash, admin_encrypted_password, assigned_languages, created_at, last_active_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  UPDATE_LAST_ACTIVE: 'UPDATE users SET last_active_at = ? WHERE id = ?',
  UPDATE_STUDENT: `
    UPDATE users
    SET display_name = ?, email = ?, password_hash = ?, admin_encrypted_password = ?, assigned_languages = ?
    WHERE id = ?
  `,
  DELETE_STUDENT_BY_ID: "DELETE FROM users WHERE id = ? AND role = 'student'",
};

export const SESSION_QUERIES = {
  FIND_ACTIVE_USER_BY_TOKEN: `
    SELECT u.* FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ?
  `,
  INSERT_SESSION: `
    INSERT INTO sessions (token, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `,
  DELETE_BY_TOKEN: 'DELETE FROM sessions WHERE token = ?',
  DELETE_EXPIRED: 'DELETE FROM sessions WHERE expires_at <= ?',
};

export const LANGUAGE_QUERIES = {
  LIST_ALL_ORDERED: 'SELECT * FROM languages ORDER BY sort_order ASC, created_at ASC',
  FIND_BY_ID: 'SELECT * FROM languages WHERE id = ?',
  FIND_ID_BY_ID: 'SELECT id FROM languages WHERE id = ?',
  COUNT_OTHER_ENABLED: 'SELECT COUNT(*) AS cnt FROM languages WHERE enabled = 1 AND id != ?',
  MAX_SORT_ORDER: 'SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM languages',
  INSERT_OR_IGNORE_BUILTIN: `
    INSERT OR IGNORE INTO languages (id, name, is_builtin, enabled, scripts_json, sort_order, created_at, updated_at)
    VALUES (?, ?, 1, ?, ?, ?, ?, ?)
  `,
  INSERT_CUSTOM: `
    INSERT INTO languages (id, name, is_builtin, enabled, scripts_json, sort_order, created_at, updated_at)
    VALUES (?, ?, 0, ?, ?, ?, ?, ?)
  `,
  UPDATE_BY_ID: `
    UPDATE languages
    SET name = ?, enabled = ?, scripts_json = ?, updated_at = ?
    WHERE id = ?
  `,
  DELETE_BY_ID: 'DELETE FROM languages WHERE id = ?',
};

export const CHARACTER_QUERIES = {
  LIST_ALL_ORDERED: 'SELECT * FROM characters ORDER BY sort_order ASC, created_at ASC',
  LIST_BY_LANGUAGE_ORDERED: `
    SELECT * FROM characters
    WHERE language_id = ?
    ORDER BY sort_order ASC, created_at ASC
  `,
  FIND_BY_ID: 'SELECT * FROM characters WHERE id = ?',
  FIND_BY_LANG_SCRIPT_CHAR: `
    SELECT * FROM characters
    WHERE language_id = ? AND script_id = ? AND char = ?
    LIMIT 1
  `,
  COUNT_GROUPED_BY_LANGUAGE: 'SELECT language_id, COUNT(*) AS cnt FROM characters GROUP BY language_id',
  COUNT_BY_LANGUAGE: 'SELECT COUNT(*) AS cnt FROM characters WHERE language_id = ?',
  MAX_SORT_ORDER_FOR_SCRIPT: `
    SELECT COALESCE(MAX(sort_order), -1) AS max_sort
    FROM characters
    WHERE language_id = ? AND script_id = ?
  `,
  INSERT: `
    INSERT INTO characters (id, language_id, script_id, char, romaji, row_key, col_index, sort_order, strokes_json, number_positions_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  UPDATE_BY_ID: `
    UPDATE characters
    SET char = ?, romaji = ?, script_id = ?, strokes_json = ?, number_positions_json = ?, updated_at = ?
    WHERE id = ?
  `,
  DELETE_BY_ID: 'DELETE FROM characters WHERE id = ?',
};

export const PROGRESS_QUERIES = {
  FIND_BY_USER_ID: 'SELECT progress_json, updated_at FROM student_progress WHERE user_id = ?',
  FIND_JSON_BY_USER_ID: 'SELECT progress_json FROM student_progress WHERE user_id = ?',
  UPSERT_FOR_USER: `
    INSERT INTO student_progress (user_id, progress_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      progress_json = excluded.progress_json,
      updated_at = excluded.updated_at
  `,
  DELETE_BY_USER_ID: 'DELETE FROM student_progress WHERE user_id = ?',
};
