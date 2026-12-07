'use strict';
// Numbered migrations under migrations/. Each migration file is applied in
// ONE batch (atomic where the engine supports it) together with its
// schema_migrations row, so a failed migration leaves no partial schema and
// no recorded version. Re-runs are no-ops. Startup applies pending
// migrations and fails closed on error.
const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

function splitStatements(sqlText) {
  return sqlText
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.endsWith(';') ? s : s));
}

function loadMigrations(dir = MIGRATIONS_DIR) {
  const files = fs.readdirSync(dir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  const seen = new Set();
  return files.map((file) => {
    const version = Number(file.split('_')[0]);
    if (seen.has(version)) throw new Error(`duplicate migration version: ${version}`);
    seen.add(version);
    return { version, file, sql: fs.readFileSync(path.join(dir, file), 'utf8') };
  });
}

async function ensureMigrationsTable(db) {
  await db.batch([
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)',
  ]);
}

async function applyMigrations(db, dir = MIGRATIONS_DIR) {
  await ensureMigrationsTable(db);
  const applied = await db.execute('SELECT version FROM schema_migrations ORDER BY version ASC');
  const appliedSet = new Set(applied.rows.map((r) => Number(r.version)));
  const migrations = loadMigrations(dir);
  const appliedNow = [];
  for (const m of migrations) {
    if (appliedSet.has(m.version)) continue;
    const statements = splitStatements(m.sql);
    // The version row joins the same batch: success records itself, failure
    // records nothing and leaves the schema untouched.
    statements.push({
      sql: 'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
      args: [m.version, Date.now()],
    });
    await db.batch(statements);
    appliedNow.push(m.version);
  }
  return appliedNow;
}

module.exports = { applyMigrations, loadMigrations, splitStatements, MIGRATIONS_DIR };
