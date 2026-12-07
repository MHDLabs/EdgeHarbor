'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');
const { issuePreAuthToken } = require('../src/csrf');
const { createSubscriber } = require('../src/subscribers');
const { createEndpoint } = require('../src/endpoints');
const { encryptBackup } = require('../src/backup');
const { encryptToString } = require('../src/crypto-helpers');

const PASSWORD = 'correct horse battery staple';

async function adminSession(app) {
  const setupCsrf = issuePreAuthToken(app.config.encryptionKey, 'setup');
  await app.request('/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csrf_token: setupCsrf, setupToken: 'test-setup-token-123456', password: PASSWORD, confirmPassword: PASSWORD }),
  });
  const loginCsrf = issuePreAuthToken(app.config.encryptionKey, 'login');
  const login = await app.request('/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csrf_token: loginCsrf, password: PASSWORD }),
  });
  assert.equal(login.status, 200, login.text);
  return JSON.parse(login.text).csrfToken;
}

function multipartBody(boundary, fields, fileText) {
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
  }
  parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="backupFile"; filename="backup.ehbk"\r\nContent-Type: application/octet-stream\r\n\r\n${fileText}\r\n--${boundary}--\r\n`);
  return parts.join('');
}

async function exportBackup(app, csrfToken) {
  const res = await app.request('/admin/backup/export', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf_token: csrfToken, confirm: 'yes' }).toString(),
  });
  assert.equal(res.status, 200, res.text);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="edgeharbor-backup-.*\.ehbk"/);
  assert.match(res.text, /^ehbk1:/);
  return res.text;
}

async function restoreBackup(app, csrfToken, fileText) {
  const boundary = '----edgeharbor-test-boundary';
  return app.request('/admin/backup/restore', {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    body: multipartBody(boundary, { csrf_token: csrfToken, confirm: 'yes' }, fileText),
  });
}

test('backup roundtrip: export, mutate, restore; admin credentials are never restored', async () => {
  const app = await startTestApp();
  try {
    const csrfToken = await adminSession(app);
    const { subscriber } = await createSubscriber(app.db, app.config.encryptionKey, { name: 'Ali' });
    await createEndpoint(app.db, { name: 'EU', host: 'eu.example.com' });
    const backup = await exportBackup(app, csrfToken);

    // Mutate: a second subscriber and an endpoint change.
    await createSubscriber(app.db, app.config.encryptionKey, { name: 'Bob' });
    const restore = await restoreBackup(app, csrfToken, backup);
    assert.equal(restore.status, 303, restore.text);
    assert.match(restore.headers.get('location'), /notice=backup-restored/);
    const names = await app.db.execute('SELECT name FROM subscribers ORDER BY id');
    assert.deepEqual(names.rows.map((r) => r.name), ['Ali']);
    assert.equal((await app.db.execute('SELECT COUNT(*) AS c FROM endpoints')).rows[0].c, 1);
    const audits = await app.db.execute("SELECT COUNT(*) AS c FROM audit_events WHERE action = 'backup.restored'");
    assert.equal(Number(audits.rows[0].c), 1);
    // The subscriber record survived with its id/stats-id intact.
    const kept = await app.db.execute('SELECT stats_id FROM subscribers WHERE id = ?', [subscriber.id]);
    assert.equal(kept.rows[0].stats_id, subscriber.statsId);
    // Admin login still works with the original password (never restored).
    const loginCsrf = issuePreAuthToken(app.config.encryptionKey, 'login');
    const login = await app.request('/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ csrf_token: loginCsrf, password: PASSWORD }),
    });
    assert.equal(login.status, 200);
  } finally { await app.close(); }
});

test('backup restore rejects tampered files and wrong-key backups without changing the DB', async () => {
  const app = await startTestApp();
  try {
    const csrfToken = await adminSession(app);
    await createSubscriber(app.db, app.config.encryptionKey, { name: 'Ali' });
    const backup = await exportBackup(app, csrfToken);

    // Tamper: flip one byte inside the decoded ciphertext part. Replacing a
    // base64 character with a fixed letter is NOT a guaranteed tamper: when
    // the original character already equals the replacement, the "tampered"
    // file is the original valid backup and restore correctly succeeds
    // (that probabilistic no-op flaked this test: ~1 in 64 backups have
    // 'A' at the replaced position). Flipping a decoded byte always
    // changes the ciphertext, so GCM authentication must fail.
    const parts = backup.split(':');
    const cipherBytes = Buffer.from(parts[3], 'base64');
    cipherBytes[10] ^= 0xff;
    const tampered = [parts[0], parts[1], parts[2], cipherBytes.toString('base64')].join(':');
    assert.notEqual(tampered, backup);
    const r1 = await restoreBackup(app, csrfToken, tampered);
    assert.equal(r1.status, 200, 'tampered restore re-renders the backup page with an error');
    assert.match(r1.text, /معتبر نیست/);
    assert.equal(Number((await app.db.execute('SELECT COUNT(*) AS c FROM subscribers')).rows[0].c), 1);

    // Wrong key: a backup exported by another app (different key).
    const other = await startTestApp();
    try {
      const otherCsrf = await adminSession(other);
      const otherBackup = await exportBackup(other, otherCsrf);
      const r2 = await restoreBackup(app, csrfToken, otherBackup);
      assert.equal(r2.status, 200);
      assert.match(r2.text, /معتبر نیست/);
      assert.equal(Number((await app.db.execute('SELECT COUNT(*) AS c FROM subscribers')).rows[0].c), 1);
    } finally { await other.close(); }

    // Restore without confirmation or without CSRF is refused.
    const boundary = '----edgeharbor-test-boundary2';
    const noConfirm = await app.request('/admin/backup/restore', {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: multipartBody(boundary, { csrf_token: csrfToken }, backup),
    });
    assert.equal(noConfirm.status, 200);
    assert.match(noConfirm.text, /الزامی/);
  } finally { await app.close(); }
});

test('backup export requires session + CSRF + confirmation', async () => {  const app = await startTestApp();
  try {
    assert.equal((await app.request('/admin/backup/export', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'confirm=yes',
    })).status, 401);
    const csrfToken = await adminSession(app);
    const noCsrf = await app.request('/admin/backup/export', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'confirm=yes',
    });
    assert.equal(noCsrf.status, 403);
    const noConfirm = await app.request('/admin/backup/export', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf_token: csrfToken }).toString(),
    });
    assert.equal(noConfirm.status, 400);
  } finally { await app.close(); }
});

test('large backup (over the old 1 MiB restore cap) restores through the HTTP upload', async () => {
  const app = await startTestApp();
  try {
    const csrfToken = await adminSession(app);
    // A backup whose plaintext exceeds 1 MiB: 1200 subscribers with long
    // notes. Under the old 1 MiB restore cap this valid export could never
    // be restored (export had no cap, restore rejected it with 413).
    const subscribers = [];
    for (let i = 1; i <= 1200; i += 1) {
      subscribers.push({
        id: i,
        name: `Sub ${i}`,
        notes: 'n'.repeat(900),
        uuid_encrypted: encryptToString(app.config.encryptionKey, '11111111-2222-3333-4444-555555555555'),
        stats_id: `u-${i}@edgeharbor.invalid`,
        subscription_token_hash: String(i).padStart(64, '0'),
        quota_bytes: null,
        expires_at: null,
        enabled: 1,
        archived_at: null,
        created_at: 1,
        updated_at: 1,
      });
    }
    const doc = {
      format: 'edgeharbor-backup',
      version: 1,
      createdAt: Date.now(),
      data: { subscribers, subscriber_usage: [], endpoints: [], audit_events: [], accounting_state: [] },
    };
    const fileText = encryptBackup(app.config.encryptionKey, JSON.stringify(doc));
    assert.ok(Buffer.byteLength(fileText, 'utf8') > 1024 * 1024, `backup is ${Buffer.byteLength(fileText, 'utf8')} bytes`);
    const res = await restoreBackup(app, csrfToken, fileText);
    assert.equal(res.status, 303, res.text.slice(0, 200));
    assert.equal(Number((await app.db.execute('SELECT COUNT(*) AS c FROM subscribers')).rows[0].c), 1200);
  } finally { await app.close(); }
});
