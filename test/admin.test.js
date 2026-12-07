'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');
const { issuePreAuthToken } = require('../src/csrf');
const { decryptSubscriberUuid } = require('../src/subscribers');

const PASSWORD = 'correct horse battery staple';

async function adminSession(app) {
  const setupCsrf = issuePreAuthToken(app.config.encryptionKey, 'setup');
  const setup = await app.request('/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csrf_token: setupCsrf, setupToken: 'test-setup-token-123456', password: PASSWORD, confirmPassword: PASSWORD }),
  });
  assert.equal(setup.status, 200, setup.text);
  const loginCsrf = issuePreAuthToken(app.config.encryptionKey, 'login');
  const login = await app.request('/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csrf_token: loginCsrf, password: PASSWORD }),
  });
  assert.equal(login.status, 200, login.text);
  return JSON.parse(login.text).csrfToken;
}

function formPost(app, pathname, csrfToken, fields) {
  return app.request(pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf_token: csrfToken, ...fields }).toString(),
  });
}

async function createViaForm(app, csrfToken, fields = {}) {
  const res = await formPost(app, '/admin/subscribers', csrfToken, {
    name: 'Ali', notes: '', quotaValue: '', quotaUnit: 'GB', expiry: '', enabled: 'yes', ...fields,
  });
  assert.equal(res.status, 200, res.text);
  const m = /توکن اشتراک: <code>([^<]+)<\/code>/.exec(res.text);
  assert.ok(m, 'one-time token page must show the token');
  return m[1];
}

test('admin auth: unauthenticated dashboard redirects; POSTs without a session are 401; bad CSRF is 403', async () => {
  const app = await startTestApp();
  try {
    assert.equal((await app.request('/admin')).status, 303);
    assert.equal((await app.request('/admin/subscribers', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'x=1',
    })).status, 401);
    const csrfToken = await adminSession(app);
    const bad = await formPost(app, '/admin/subscribers', 'wrong-csrf-token', { name: 'X' });
    assert.equal(bad.status, 403);
    assert.equal((await app.request('/admin')).status, 200);
  } finally { await app.close(); }
});

test('admin subscribers: create (token shown once), list/detail, edit, disable/enable, rotate, reset, archive', async () => {
  const app = await startTestApp();
  try {
    const csrfToken = await adminSession(app);
    const token = await createViaForm(app, csrfToken);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);

    const list = await app.request('/admin/subscribers');
    assert.equal(list.status, 200);
    assert.match(list.text, /Ali/);
    assert.doesNotMatch(list.text, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'list must not leak the token');
    const detailLink = /\/admin\/subscribers\/(\d+)/.exec(list.text);
    assert.ok(detailLink);
    const id = Number(detailLink[1]);
    const uuid = await decryptSubscriberUuid(app.db, app.config.encryptionKey, id);
    assert.doesNotMatch(list.text, new RegExp(uuid), 'list must not leak the UUID');

    const detail = await app.request(`/admin/subscribers/${id}`);
    assert.equal(detail.status, 200);
    assert.match(detail.text, /فعال/);
    assert.doesNotMatch(detail.text, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    // Edit with an invalid name: Persian validation error, value preserved.
    const badEdit = await formPost(app, `/admin/subscribers/${id}/edit`, csrfToken, {
      name: '', notes: '', quotaValue: '', quotaUnit: 'GB', expiry: '', enabled: 'yes',
    });
    assert.equal(badEdit.status, 400);
    assert.match(badEdit.text, /نام باید بین/);

    const edit = await formPost(app, `/admin/subscribers/${id}/edit`, csrfToken, {
      name: 'Ali 2', notes: 'note', quotaValue: '5', quotaUnit: 'GB', expiry: '', enabled: 'yes',
    });
    assert.equal(edit.status, 303);
    assert.match(await (await app.request(`/admin/subscribers/${id}`)).text, /Ali 2/);

    // Disable requires confirmation.
    const noConfirm = await formPost(app, `/admin/subscribers/${id}/disable`, csrfToken, {});
    assert.equal(noConfirm.status, 400);
    const disable = await formPost(app, `/admin/subscribers/${id}/disable`, csrfToken, { confirm: 'yes' });
    assert.equal(disable.status, 303);
    assert.match(disable.headers.get('location'), /notice=disabled/);
    assert.match((await app.request(`/admin/subscribers/${id}`)).text, /غیرفعال/);
    assert.equal((await app.request(`/sub/${token}`)).status, 403);

    const enable = await formPost(app, `/admin/subscribers/${id}/enable`, csrfToken, { confirm: 'yes' });
    assert.equal(enable.status, 303);
    assert.equal((await app.request(`/sub/${token}`)).status, 200);

    // Rotate token: one-time page, old token dead.
    const rotated = await formPost(app, `/admin/subscribers/${id}/rotate-token`, csrfToken, { confirm: 'yes' });
    assert.equal(rotated.status, 200);
    const m = /توکن اشتراک: <code>([^<]+)<\/code>/.exec(rotated.text);
    assert.ok(m);
    assert.notEqual(m[1], token);
    assert.equal((await app.request(`/sub/${token}`)).status, 404);
    assert.equal((await app.request(`/sub/${m[1]}`)).status, 200);

    // Rotate UUID + reset usage + archive/restore.
    const ru = await formPost(app, `/admin/subscribers/${id}/rotate-uuid`, csrfToken, { confirm: 'yes' });
    assert.equal(ru.status, 303);
    assert.notEqual(await decryptSubscriberUuid(app.db, app.config.encryptionKey, id), uuid);
    assert.equal((await formPost(app, `/admin/subscribers/${id}/reset-usage`, csrfToken, { confirm: 'yes' })).status, 303);
    assert.equal((await formPost(app, `/admin/subscribers/${id}/archive`, csrfToken, { confirm: 'yes' })).status, 303);
    assert.match((await app.request(`/admin/subscribers/${id}`)).text, /بایگانی‌شده/);
    assert.equal((await formPost(app, `/admin/subscribers/${id}/restore`, csrfToken, { confirm: 'yes' })).status, 303);

    // Dashboard numbers match the DB fixture.
    const dash = await app.request('/admin');
    assert.match(dash.text, /کل: 1/);
    assert.match(dash.text, /فعال: 1/);
    assert.doesNotMatch(dash.text, new RegExp(uuid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  } finally { await app.close(); }
});

test('admin endpoints: create/list/toggle/delete with validation; SSRF-ish inputs rejected in Persian', async () => {
  const app = await startTestApp();
  try {
    const csrfToken = await adminSession(app);
    const bad = await formPost(app, '/admin/endpoints', csrfToken, {
      name: 'Bad', host: 'https://user:pass@example.com/path', tls: 'yes', sni: '', hostHeader: '', enabled: 'yes',
    });
    assert.equal(bad.status, 400);
    assert.match(bad.text, /میزبان باید نام میزبان یا IP باشد/);
    const priv = await formPost(app, '/admin/endpoints', csrfToken, {
      name: 'Priv', host: '192.168.1.1', tls: 'yes', sni: '', hostHeader: '', enabled: 'yes',
    });
    assert.equal(priv.status, 400);
    assert.match(priv.text, /آدرس عمومی/);
    const ok = await formPost(app, '/admin/endpoints', csrfToken, {
      name: 'EU', host: 'eu.example.com', tls: 'yes', sni: '', hostHeader: '', enabled: 'yes',
    });
    assert.equal(ok.status, 303);
    const list = await app.request('/admin/endpoints');
    assert.match(list.text, /eu\.example\.com/);
    assert.match(list.text, /PUBLIC_BASE_URL/);
    const idMatch = /\/admin\/endpoints\/(\d+)\/edit/.exec(list.text);
    assert.ok(idMatch);
    const id = Number(idMatch[1]);
    const toggle = await formPost(app, `/admin/endpoints/${id}/toggle`, csrfToken, {});
    assert.equal(toggle.status, 303);
    assert.match((await app.request('/admin/endpoints')).text, /خیر/);
    const del = await formPost(app, `/admin/endpoints/${id}/delete`, csrfToken, { confirm: 'yes' });
    assert.equal(del.status, 303);
    assert.doesNotMatch((await app.request('/admin/endpoints')).text, /eu\.example\.com/);
  } finally { await app.close(); }
});

test('admin events page is redacted: no UUID, token, or password appears', async () => {
  const app = await startTestApp();
  try {
    const csrfToken = await adminSession(app);
    const token = await createViaForm(app, csrfToken);
    const detailLink = /\/admin\/subscribers\/(\d+)/.exec((await app.request('/admin/subscribers')).text);
    const id = Number(detailLink[1]);
    const uuid = await decryptSubscriberUuid(app.db, app.config.encryptionKey, id);
    const events = await app.request('/admin/events');
    assert.equal(events.status, 200);
    assert.match(events.text, /subscriber\.created/);
    assert.doesNotMatch(events.text, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.doesNotMatch(events.text, new RegExp(uuid));
    assert.doesNotMatch(events.text, /correct horse battery staple/);
    const filtered = await app.request('/admin/events?action=subscriber.created');
    assert.match(filtered.text, /subscriber\.created/);
  } finally { await app.close(); }
});

test('admin status page shows real state; restart requires confirmation; password change revokes sessions', async () => {
  const app = await startTestApp();
  try {
    const csrfToken = await adminSession(app);
    const status = await app.request('/admin/status');
    assert.equal(status.status, 200);
    assert.match(status.text, /Xray/);
    assert.match(status.text, /ترانسپورت/);
    const noConfirm = await formPost(app, '/admin/status/restart', csrfToken, {});
    assert.equal(noConfirm.status, 400);
    const restart = await formPost(app, '/admin/status/restart', csrfToken, { confirm: 'yes' });
    assert.equal(restart.status, 303);

    const pw = await formPost(app, '/admin/password', csrfToken, {
      currentPassword: PASSWORD, newPassword: 'brand new password 1', confirmPassword: 'brand new password 1',
    });
    assert.equal(pw.status, 303);
    assert.match(pw.headers.get('location'), /\/login/);
    // Old session is revoked.
    assert.equal((await app.request('/admin')).status, 303);
    // New password works.
    const loginCsrf = issuePreAuthToken(app.config.encryptionKey, 'login');
    const login = await app.request('/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ csrf_token: loginCsrf, password: 'brand new password 1' }),
    });
    assert.equal(login.status, 200);
  } finally { await app.close(); }
});

test('GETs never mutate: loading detail/list pages changes nothing', async () => {
  const app = await startTestApp();
  try {
    const csrfToken = await adminSession(app);
    await createViaForm(app, csrfToken);
    const before = await app.db.execute('SELECT COUNT(*) AS c FROM audit_events');
    await app.request('/admin');
    await app.request('/admin/subscribers');
    await app.request('/admin/events');
    await app.request('/admin/status');
    const after = await app.db.execute('SELECT COUNT(*) AS c FROM audit_events');
    assert.equal(Number(after.rows[0].c), Number(before.rows[0].c), 'GET pages must not write audit events');
  } finally { await app.close(); }
});
