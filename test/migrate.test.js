'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDatabase } = require('../src/db');
const { applyMigrations, loadMigrations } = require('../src/migrate');

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-mig-'));
  const file = path.join(dir, 't.db');
  return { dir, db: createDatabase({ databaseUrl: `file:${file}` }) };
}

test('fresh DB migrates, re-run is a no-op', async () => {
  const { dir, db } = tempDb();
  try {
    const first = await applyMigrations(db);
    assert.deepEqual(first, [1, 2, 3]);
    const tables = await db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
    const names = tables.rows.map((r) => r.name);
    for (const t of ['administrator', 'admin_sessions', 'auth_rate_limits', 'schema_migrations', 'xray_state', 'subscribers', 'subscriber_usage', 'endpoints', 'audit_events', 'accounting_state']) {
      assert.ok(names.includes(t), `missing table ${t}`);
    }
    const second = await applyMigrations(db);
    assert.deepEqual(second, []);
    const versions = await db.execute('SELECT version FROM schema_migrations');
    assert.deepEqual(versions.rows.map((r) => r.version), [1, 2, 3]);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a failing migration leaves schema and version table unchanged (atomicity)', async () => {
  const { dir, db } = tempDb();
  const migDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-migfiles-'));
  try {
    fs.copyFileSync(path.join(__dirname, '..', 'migrations', '001_initial.sql'), path.join(migDir, '001_initial.sql'));
    fs.writeFileSync(path.join(migDir, '002_probe.sql'),
      'CREATE TABLE atomic_probe (id INTEGER PRIMARY KEY);\nINSERT INTO atomic_probe (id, missing_column) VALUES (1, 2);\n');
    await assert.rejects(() => applyMigrations(db, migDir));
    const tables = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='atomic_probe'");
    assert.equal(tables.rows.length, 0, 'atomic_probe must not exist after failed batch');
    const versions = await db.execute('SELECT version FROM schema_migrations ORDER BY version');
    assert.deepEqual(versions.rows.map((r) => r.version), [1]);
    // A corrected 002 applies cleanly afterwards.
    fs.writeFileSync(path.join(migDir, '002_probe.sql'), 'CREATE TABLE atomic_probe (id INTEGER PRIMARY KEY);\n');
    const applied = await applyMigrations(db, migDir);
    assert.deepEqual(applied, [2]);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(migDir, { recursive: true, force: true });
  }
});

test('foreign keys are enforced: orphan usage rows and parent deletes fail', async () => {
  const { dir, db } = tempDb();
  try {
    await applyMigrations(db);
    const pragma = await db.execute('PRAGMA foreign_keys');
    assert.equal(Number(pragma.rows[0].foreign_keys), 1);
    await assert.rejects(
      () => db.execute('INSERT INTO subscriber_usage (subscriber_id, upload_total_bytes) VALUES (99999, 0)'),
      /FOREIGN KEY/,
    );
    await db.execute(
      "INSERT INTO subscribers (id, name, notes, uuid_encrypted, stats_id, subscription_token_hash, quota_bytes, expires_at, enabled, archived_at, created_at, updated_at) VALUES (1, 'Ali', '', 'eh1:AAAA:BBBB:CCCC', 'u-1@edgeharbor.invalid', ?, NULL, NULL, 1, NULL, 1, 1)",
      ['0'.repeat(64)],
    );
    await db.execute('INSERT INTO subscriber_usage (subscriber_id, upload_total_bytes) VALUES (1, 0)');
    await assert.rejects(
      () => db.execute('DELETE FROM subscribers WHERE id = 1'),
      /FOREIGN KEY/,
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('duplicate migration versions are rejected before applying', async () => {
  const migDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-migdup-'));
  try {
    fs.writeFileSync(path.join(migDir, '001_a.sql'), 'CREATE TABLE a (id INTEGER);\n');
    fs.writeFileSync(path.join(migDir, '001_b.sql'), 'CREATE TABLE b (id INTEGER);\n');
    assert.throws(() => loadMigrations(migDir), /duplicate migration version/);
  } finally {
    fs.rmSync(migDir, { recursive: true, force: true });
  }
});
