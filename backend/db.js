const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'geohex.db');
const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS auth_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    role TEXT NOT NULL DEFAULT 'Municipal Engineer',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS review_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    feature_id TEXT NOT NULL,
    feature_type TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('Accept', 'Reject')),
    ward_id TEXT,
    geometry_json TEXT,
    notes TEXT DEFAULT '',
    reviewer TEXT NOT NULL DEFAULT 'Municipal Engineer',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pipeline_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    step TEXT NOT NULL,
    status TEXT NOT NULL,
    message TEXT,
    created_at TEXT NOT NULL
  );
`);

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

// Seed default offline demo password ('geohex2026') if not initialized
const existingAuth = db.prepare('SELECT id FROM auth_config WHERE id = 1').get();
if (!existingAuth) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPassword('geohex2026', salt);
  db.prepare(
    'INSERT INTO auth_config (id, password_salt, password_hash, updated_at) VALUES (1, ?, ?, ?)'
  ).run(salt, hash, new Date().toISOString());
}

function verifyPassword(password) {
  const row = db.prepare('SELECT password_salt, password_hash FROM auth_config WHERE id = 1').get();
  if (!row) return false;
  const candidate = hashPassword(password, row.password_salt);
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(row.password_hash, 'hex'));
}

function createSession() {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, role, created_at) VALUES (?, ?, ?)').run(
    token,
    'Municipal Engineer',
    new Date().toISOString()
  );
  return token;
}

function getSession(token) {
  if (!token) return null;
  return db.prepare('SELECT token, role, created_at FROM sessions WHERE token = ?').get(token) || null;
}

function deleteSession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

module.exports = {
  db,
  DB_PATH,
  verifyPassword,
  createSession,
  getSession,
  deleteSession,
};
