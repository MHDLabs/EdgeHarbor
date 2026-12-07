'use strict';
// Phase 6 hardening regression tests: header/CSP coverage, secret
// redaction, token rate limits, DB-down honesty, exact dashboard counts,
// and the rate-limit insert race. No live host is involved.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');
const { issuePreAuthToken } = require('../src/csrf');
const { scrubSecrets, redact } = require('../src/logger');
const { recordFailure, checkRateLimit } = require('../src/rate-limit');
const {
  createSubscriber, setSubscriberEnabled, setSubscriberArchived, subscriberStateCounts,
} = require('../src/subscribers');
const { createEndpoint } = require('../src/endpoints');

const PASSWORD = 'correct horse battery staple';
const UUID_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;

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

test('logger scrubs UUID and encrypted-string secrets from free-form values', () => {
  const uuid = '11111111-2222-3333-4444-555555555555';
  const scrubbed = scrubSecrets(`failed for ${uuid} eh1:QUJD:RkY=:R0g=`);
  assert.doesNotMatch(scrubbed, UUID_RE);
  assert.doesNotMatch(scrubbed, /eh1:/);
  assert.match(scrubbed, /\[redacted\]/);
  const fields = redact({ error: `boom ${uuid}`, token: 'should-not-appear' });
  assert.doesNotMatch(fields.error, UUID_RE);
  assert.equal(fields.token, '[redacted]');
});

test('rate-limit insert race: a constraint error on first insert falls back to the update branch', async () => {
  let inserted = false;
  let insertAttempts = 0;
  const stub = {
    async execute(sql, args) {
      if (sql.startsWith('SELECT')) {
        return inserted
          ? { rows: [{ scope: 'login', key_hash: 'k', window_started_at: 1000, attempts: 1, blocked_until: null, lockouts: 0 }] }
          : { rows: [] };
      }
      if (sql.startsWith('INSERT')) {
        insertAttempts += 1;
        if (insertAttempts === 1) {
          // Simulate the race winner: this insert loses the constraint
          // race, but the winner's row is visible on the re-read.
          inserted = true;
          throw new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed');
        }
        inserted = true;
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const first = await recordFailure(stub, 'login', 'k', 2000);
  assert.equal(first.blocked, false);
  const second = await recordFailure(stub, 'login', 'k', 3000);
  assert.equal(second.blocked, false);
  const check = await checkRateLimit(stub, 'login', 'k', 3000);
  assert.equal(check.allowed, true);
});

test('dashboard state counts are exact SQL counts, not a capped row fetch', async () => {
  const app = await startTestApp();
  try {
    const { subscriber } = await createSubscriber(app.db, app.config.encryptionKey, { name: 'Active' });
    void subscriber;
    const b = await createSubscriber(app.db, app.config.encryptionKey, { name: 'Disabled' });
    await setSubscriberEnabled(app.db, b.subscriber.id, false);
    await createSubscriber(app.db, app.config.encryptionKey, { name: 'Expired', expiresAt: Date.now() - 1000 });
    await createSubscriber(app.db, app.config.encryptionKey, { name: 'Quota', quotaBytes: 0 });
    const e = await createSubscriber(app.db, app.config.encryptionKey, { name: 'Archived' });
    await setSubscriberArchived(app.db, e.subscriber.id, true);
    const counts = await subscriberStateCounts(app.db);
    assert.deepEqual(counts, {
      total: 5, archived: 1, disabled: 1, expired: 1, quotaExceeded: 1, active: 1,
    });
    const csrfToken = await adminSession(app);
    const dash = await app.request('/admin');
    assert.equal(dash.status, 200, dash.text);
    assert.match(dash.text, /کل: 5/);
    assert.match(dash.text, /نقاط پایانی فعال: 0/);
    await createEndpoint(app.db, { name: 'EU', host: 'eu.example.com' });
    const dash2 = await app.request('/admin');
    assert.match(dash2.text, /نقاط پایانی فعال: 1/);
  } finally { await app.close(); }
});

test('secure headers on health, 404, redirect, and method errors; one-time page allows its copy script', async () => {
  const app = await startTestApp();
  try {
    const health = await app.request('/healthz');
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.match(health.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(health.headers.get('cache-control'), 'no-store');
    const missing = await app.request('/no-such-route');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('x-content-type-options'), 'nosniff');
    const redir = await app.request('/admin');
    assert.equal(redir.status, 303);
    assert.equal(redir.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(redir.headers.get('location'), '/login');
    const badMethod = await app.request('/sub/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', { method: 'POST' });
    assert.equal(badMethod.status, 405);
    assert.equal(badMethod.headers.get('allow'), 'GET');

    // One-time token page: CSP must permit the inline copy script, or the
    // copy button is dead (Phase 6 fix).
    const csrfToken = await adminSession(app);
    const created = await app.request('/admin/subscribers', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf_token: csrfToken, name: 'Ali', notes: '', quotaValue: '', quotaUnit: 'GB', expiry: '', enabled: 'yes' }).toString(),
    });
    assert.equal(created.status, 200, created.text);
    assert.match(created.headers.get('content-security-policy'), /script-src 'unsafe-inline'/);
    assert.match(created.text, /data-copy=/);
    // Shared CSS keeps checkboxes at natural width.
    const dash = await app.request('/admin');
    assert.match(dash.text, /input\[type="checkbox"\]\{width:auto/);
  } finally { await app.close(); }
});

test('subscription and portal brute-force guesses are rate-limited per IP', async () => {
  const app = await startTestApp();
  try {
    const bad = 'A'.repeat(43);
    const subStatuses = [];
    for (let i = 0; i < 6; i += 1) {
      subStatuses.push((await app.request(`/sub/${bad}`)).status);
    }
    assert.deepEqual(subStatuses, [404, 404, 404, 404, 404, 429]);
    const portalStatuses = [];
    for (let i = 0; i < 6; i += 1) {
      portalStatuses.push((await app.request(`/portal/${bad}`)).status);
    }
    assert.deepEqual(portalStatuses, [404, 404, 404, 404, 404, 429]);
  } finally { await app.close(); }
});

test('DB down: /readyz is 503 and admin pages fail honestly instead of showing fake data', async () => {
  const app = await startTestApp();
  try {
    const ok = await app.request('/readyz');
    assert.equal(ok.status, 200);
    await adminSession(app);
    app.db.close();
    const down = await app.request('/readyz');
    assert.equal(down.status, 503);
    assert.deepEqual(JSON.parse(down.text), { status: 'not-ready' });
    // Authenticated admin request with the DB down must fail honestly
    // (500), not redirect as if unauthenticated and not show fake data.
    const admin = await app.request('/admin');
    assert.equal(admin.status, 500);
    assert.doesNotMatch(admin.text, /داشبورد/);
    const health = await app.request('/healthz');
    assert.equal(health.status, 200);
    assert.equal(health.text, 'ok');
  } finally { await app.close(); }
});

test('audit rows and admin HTML never carry UUIDs or encrypted backup strings', async () => {
  const app = await startTestApp();
  try {
    await adminSession(app);
    const { subscriber } = await createSubscriber(app.db, app.config.encryptionKey, { name: 'Ali' });
    await setSubscriberEnabled(app.db, subscriber.id, false);
    await createEndpoint(app.db, { name: 'EU', host: 'eu.example.com' });
    const audits = await app.db.execute('SELECT summary FROM audit_events');
    assert.ok(audits.rows.length > 0);
    for (const row of audits.rows) {
      assert.doesNotMatch(row.summary, UUID_RE);
      assert.doesNotMatch(row.summary, /eh1:|ehbk1:/);
    }
    for (const path of ['/admin', '/admin/events', `/admin/subscribers/${subscriber.id}`, '/admin/status']) {
      const res = await app.request(path);
      assert.equal(res.status, 200, path);
      assert.doesNotMatch(res.text, UUID_RE, path);
      assert.doesNotMatch(res.text, /ehbk1:/, path);
    }
  } finally { await app.close(); }
});
