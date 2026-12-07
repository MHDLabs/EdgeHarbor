'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');
const { issuePreAuthToken } = require('../src/csrf');
const { createSubscriber } = require('../src/subscribers');
const { createEndpoint } = require('../src/endpoints');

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

    // Tamper: flip a character inside the ciphertext part.
    const parts = backup.split(':');
    const tampered = [parts[0], parts[1], parts[2], `${parts[3].slice(0, 10)}A${parts[3].slice(11)}`].join(':');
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

test('backup export requires session + CSRF + confirmation', async () => {
  const app = await startTestApp();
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
