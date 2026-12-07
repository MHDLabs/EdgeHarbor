'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const fs = require('node:fs');
const { startTestApp } = require('./helpers');
const { issuePreAuthToken } = require('../src/csrf');
const { getXrayStatus } = require('../src/xray-status');
const { redact } = require('../src/logger');

const PASSWORD = 'correct horse battery staple';

async function setupAdmin(app, token = 'test-setup-token-123456') {
  const csrf = issuePreAuthToken(app.config.encryptionKey, 'setup');
  const res = await app.request('/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csrf_token: csrf, setupToken: token, password: PASSWORD, confirmPassword: PASSWORD }),
  });
  assert.equal(res.status, 200, res.text);
  return res;
}

async function login(app, password = PASSWORD) {
  const csrf = issuePreAuthToken(app.config.encryptionKey, 'login');
  const res = await app.request('/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csrf_token: csrf, password }),
  });
  assert.equal(res.status, 200, res.text);
  return JSON.parse(res.text);
}

test('healthz is liveness only: 200 even when the DB is closed; readyz goes 503', async () => {
  const app = await startTestApp();
  try {
    assert.equal((await app.request('/healthz')).status, 200);
    assert.equal((await app.request('/healthz')).text, 'ok');
    assert.deepEqual(JSON.parse((await app.request('/readyz')).text), { status: 'ready' });
    app.db.close();
    assert.equal((await app.request('/healthz')).status, 200);
    const rz = await app.request('/readyz');
    assert.equal(rz.status, 503);
    assert.deepEqual(JSON.parse(rz.text), { status: 'not-ready' });
  } finally { await app.close(); }
});

test('unknown routes 404, /ws and /xhttp 404, wrong method 405, no server header leak', async () => {
  const app = await startTestApp();
  try {
    for (const p of ['/', '/nope', '/ws', '/xhttp', '/setup/', '/sub/abc']) {
      const r = await app.request(p);
      assert.equal(r.status, 404, p);
      assert.equal(r.headers.get('server'), null);
    }
    // /admin without a session redirects to /login instead of 404.
    const admin = await app.request('/admin');
    assert.equal(admin.status, 303);
    assert.equal(admin.headers.get('location'), '/login');
    const m = await app.request('/logout');
    assert.equal(m.status, 405);
    assert.match(m.headers.get('allow'), /POST/);
  } finally { await app.close(); }
});

test('secure headers present on every response; HSTS only on https', async () => {
  const app = await startTestApp();
  try {
    const r = await app.request('/healthz');
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('strict-transport-security'), null);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  } finally { await app.close(); }

  // HSTS follows the PUBLIC_BASE_URL scheme. A production app cannot run
  // locally (production config rejects file: DATABASE_URL and no remote
  // libSQL server exists here), so the https case runs in development mode
  // with an https base URL; live production HSTS is not verified.
  const prod = await startTestApp({ PUBLIC_BASE_URL: 'https://example.com' });
  try {
    const r = await prod.request('/healthz');
    assert.match(r.headers.get('strict-transport-security'), /max-age=31536000/);
  } finally { await prod.close(); }
});

test('setup: valid token creates the only admin; second setup is 404; wrong token is generic 401', async () => {
  const app = await startTestApp();
  try {
    const form = await app.request('/setup');
    assert.equal(form.status, 200);
    assert.match(form.text, /csrf_token/);
    assert.match(form.text, /dir="rtl"/);

    const bad = await app.request('/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        csrf_token: issuePreAuthToken(app.config.encryptionKey, 'setup'),
        setupToken: 'wrong-token-12345678', password: PASSWORD, confirmPassword: PASSWORD,
      }),
    });
    assert.equal(bad.status, 401);
    assert.equal((await app.request('/login')).status, 404, 'no admin must exist after wrong token');

    await setupAdmin(app);
    assert.equal((await app.request('/setup')).status, 404);
    const again = await app.request('/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        csrf_token: issuePreAuthToken(app.config.encryptionKey, 'setup'),
        setupToken: 'test-setup-token-123456', password: PASSWORD, confirmPassword: PASSWORD,
      }),
    });
    assert.equal(again.status, 404);
  } finally { await app.close(); }
});

test('setup rejects bad CSRF, short password, and mismatched confirmation', async () => {
  const app = await startTestApp();
  try {
    const noCsrf = await app.request('/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ setupToken: 'test-setup-token-123456', password: PASSWORD, confirmPassword: PASSWORD }),
    });
    assert.equal(noCsrf.status, 403);
    const short = await app.request('/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        csrf_token: issuePreAuthToken(app.config.encryptionKey, 'setup'),
        setupToken: 'test-setup-token-123456', password: 'short', confirmPassword: 'short',
      }),
    });
    assert.equal(short.status, 400);
    const mismatch = await app.request('/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        csrf_token: issuePreAuthToken(app.config.encryptionKey, 'setup'),
        setupToken: 'test-setup-token-123456', password: PASSWORD, confirmPassword: 'different password 1',
      }),
    });
    assert.equal(mismatch.status, 400);
    assert.equal((await app.request('/login')).status, 404);
  } finally { await app.close(); }
});

test('rate limit: 5 wrong setup tokens lock out; lockout survives a restart (same DB)', async () => {
  const app = await startTestApp();
  try {
    for (let i = 0; i < 5; i++) {
      const r = await app.request('/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          csrf_token: issuePreAuthToken(app.config.encryptionKey, 'setup'),
          setupToken: 'wrong-token-12345678', password: PASSWORD, confirmPassword: PASSWORD,
        }),
      });
      assert.equal(r.status, 401, `attempt ${i + 1}`);
    }
    const locked = await app.request('/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        csrf_token: issuePreAuthToken(app.config.encryptionKey, 'setup'),
        setupToken: 'wrong-token-12345678', password: PASSWORD, confirmPassword: PASSWORD,
      }),
    });
    assert.equal(locked.status, 429);
    const dbFile = app.dbFile;
    const key = app.config.encryptionKey;
    const dir = app.dir;
    await app.close(true);
    // "Restart": new process-equivalent app on the SAME database file.
    const app2 = await startTestApp({ DATABASE_URL: `file:${dbFile}`, APP_ENCRYPTION_KEY: key.toString('base64') });
    try {
      const still = await app2.request('/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          csrf_token: issuePreAuthToken(app2.config.encryptionKey, 'setup'),
          setupToken: 'wrong-token-12345678', password: PASSWORD, confirmPassword: PASSWORD,
        }),
      });
      assert.equal(still.status, 429);
    } finally {
      await app2.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } finally { await app.close(true).catch(() => {}); }
});

test('login/logout: valid login sets a safe cookie, logout requires CSRF and revokes', async () => {
  const app = await startTestApp();
  try {
    await setupAdmin(app);
    const bad = await app.request('/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ csrf_token: issuePreAuthToken(app.config.encryptionKey, 'login'), password: 'wrong password here' }),
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.text, JSON.stringify({ ok: false, error: 'login failed' }));

    const loginRes = await app.request('/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ csrf_token: issuePreAuthToken(app.config.encryptionKey, 'login'), password: PASSWORD }),
    });
    assert.equal(loginRes.status, 200, loginRes.text);
    const csrfToken = JSON.parse(loginRes.text).csrfToken;
    assert.ok(csrfToken);
    assert.match(app.cookieJar, /^edgeharbor-session=/);
    assert.match(loginRes.setCookie, /HttpOnly/);
    assert.match(loginRes.setCookie, /SameSite=Strict/);
    assert.doesNotMatch(loginRes.setCookie, /Secure/);

    // Logout without CSRF fails and keeps the session usable.
    const noCsrf = await app.request('/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(noCsrf.status, 401);
    // Logout with the session CSRF token succeeds and clears the cookie.
    const out = await app.request('/logout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
      body: '{}',
    });
    assert.equal(out.status, 200);
    assert.match(out.setCookie, /Max-Age=0/);
    // The revoked session cannot log out again.
    const again = await app.request('/logout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
      body: '{}',
    });
    assert.equal(again.status, 401);
  } finally { await app.close(); }
});

test('production session cookie uses __Host- prefix and Secure; dev cookie does not', () => {
  // Unit-level: a production app cannot run locally because production
  // config rejects file: DATABASE_URL and no remote libSQL server exists
  // here. The flag logic itself is tested directly; the live production
  // cookie is NOT verified and is recorded as not-checked.
  const { sessionCookieName, sessionCookieHeader } = require('../src/app');
  const prod = sessionCookieHeader({ isProduction: true }, 'tok', 43200);
  assert.match(prod, /^__Host-edgeharbor-session=tok/);
  assert.match(prod, /Secure/);
  assert.match(prod, /HttpOnly/);
  assert.match(prod, /SameSite=Strict/);
  assert.equal(sessionCookieName({ isProduction: true }), '__Host-edgeharbor-session');
  const dev = sessionCookieHeader({ isProduction: false }, 'tok', 43200);
  assert.match(dev, /^edgeharbor-session=tok/);
  assert.doesNotMatch(dev, /Secure/);
  assert.doesNotMatch(dev, /__Host-/);
});

test('HTML form login flow works end to end', async () => {
  const app = await startTestApp();
  try {
    await setupAdmin(app);
    const form = await app.request('/login');
    assert.equal(form.status, 200);
    const m = /name="csrf_token" value="([^"]+)"/.exec(form.text);
    assert.ok(m, 'login form carries a CSRF token');
    const res = await app.request('/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf_token: m[1], password: PASSWORD }).toString(),
    });
    assert.equal(res.status, 200);
    assert.match(res.text, /وارد شدید/);
    assert.match(res.setCookie, /HttpOnly/);
  } finally { await app.close(); }
});

test('recovery: env token resets the password and revokes all sessions; disabled without token', async () => {
  const app = await startTestApp({ RECOVERY_TOKEN: 'test-recovery-token-12' });
  try {
    await setupAdmin(app);
    const { csrfToken } = await login(app);
    const wrong = await app.request('/setup-recovery', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        csrf_token: issuePreAuthToken(app.config.encryptionKey, 'recovery'),
        recoveryToken: 'wrong-recovery-token', password: 'brand new password 1', confirmPassword: 'brand new password 1',
      }),
    });
    assert.equal(wrong.status, 401);
    const ok = await app.request('/setup-recovery', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        csrf_token: issuePreAuthToken(app.config.encryptionKey, 'recovery'),
        recoveryToken: 'test-recovery-token-12', password: 'brand new password 1', confirmPassword: 'brand new password 1',
      }),
    });
    assert.equal(ok.status, 200, ok.text);
    // Old session is revoked by recovery.
    const stale = await app.request('/logout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
      body: '{}',
    });
    assert.equal(stale.status, 401);
    // Old password fails, new password works.
    const oldLogin = await app.request('/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ csrf_token: issuePreAuthToken(app.config.encryptionKey, 'login'), password: PASSWORD }),
    });
    assert.equal(oldLogin.status, 401);
    await login(app, 'brand new password 1');
  } finally { await app.close(); }

  const noToken = await startTestApp();
  try {
    await setupAdmin(noToken);
    assert.equal((await noToken.request('/setup-recovery')).status, 404);
  } finally { await noToken.close(); }
});

test('oversized body is rejected with 413', async () => {
  const app = await startTestApp();
  try {
    const r = await app.request('/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(70 * 1024),
    });
    assert.equal(r.status, 413);
  } finally { await app.close(); }
});

test('WebSocket upgrade requests are refused with 404, never upgraded', async () => {
  const app = await startTestApp();
  try {
    const port = new URL(app.baseUrl).port;
    const statusLine = await new Promise((resolve, reject) => {
      const socket = net.connect(Number(port), '127.0.0.1', () => {
        socket.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
      });
      socket.once('data', (d) => { resolve(d.toString().split('\r\n')[0]); socket.destroy(); });
      socket.once('error', reject);
      setTimeout(() => reject(new Error('upgrade timeout')), 3000);
    });
    assert.match(statusLine, /404/);
  } finally { await app.close(); }
});

test('xray status module never reports running or healthy without a live manager', () => {
  const s = getXrayStatus();
  assert.equal(s.available, false);
  assert.notEqual(s.state, 'running');
  assert.match(s.reason, /Phase 2/);
  const withManager = getXrayStatus(() => ({
    available: true, state: 'running', reason: 'running', pid: 42,
    version: '26.11.9', transports: ['ws', 'xhttp'], restarts: 0, lastAppliedAt: 7,
  }));
  assert.equal(withManager.available, true);
  assert.equal(withManager.state, 'running');
  assert.equal(withManager.pid, 42);
});

test('logger redacts credential-like fields', () => {
  const out = redact({ password: 'secret', setupToken: 'abc', port: 3000, msg: 'hi' });
  assert.equal(out.password, '[redacted]');
  assert.equal(out.setupToken, '[redacted]');
  assert.equal(out.port, 3000);
  assert.equal(out.msg, 'hi');
});
