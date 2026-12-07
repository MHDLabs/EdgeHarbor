'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');
const { issuePreAuthToken } = require('../src/csrf');
const { createSubscriber, updateSubscriber, setSubscriberEnabled, setSubscriberArchived, rotateSubscriberToken, decryptSubscriberUuid } = require('../src/subscribers');
const { createEndpoint } = require('../src/endpoints');

const PASSWORD = 'correct horse battery staple';

async function setupAdmin(app) {
  const csrf = issuePreAuthToken(app.config.encryptionKey, 'setup');
  const res = await app.request('/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csrf_token: csrf, setupToken: 'test-setup-token-123456', password: PASSWORD, confirmPassword: PASSWORD }),
  });
  assert.equal(res.status, 200, res.text);
}

async function loginJson(app) {
  const csrf = issuePreAuthToken(app.config.encryptionKey, 'login');
  const res = await app.request('/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csrf_token: csrf, password: PASSWORD }),
  });
  assert.equal(res.status, 200, res.text);
  return JSON.parse(res.text).csrfToken;
}

test('subscription outputs: base64/links/clash/sing-box shapes, no-store, no dummy node', async () => {
  const app = await startTestApp();
  try {
    await setupAdmin(app);
    const { subscriber, token } = await createSubscriber(app.db, app.config.encryptionKey, { name: 'Ali' });
    await createEndpoint(app.db, { name: 'EU', host: 'eu.example.com' });

    const base = await app.request(`/sub/${token}`);
    assert.equal(base.status, 200, base.text);
    assert.equal(base.headers.get('cache-control'), 'no-store');
    const decoded = Buffer.from(base.text, 'base64').toString('utf8');
    assert.match(decoded, /^vless:\/\//);
    assert.equal(decoded.split('\n').length, 4, '2 endpoints x 2 transports');
    assert.doesNotMatch(decoded, /127\.0\.0\.1:80/, 'never emit the old dummy localhost node');
    assert.match(decoded, /127\.0\.0\.1:3000/, 'dev primary endpoint comes from PUBLIC_BASE_URL');

    const links = await app.request(`/sub/${token}/links`);
    assert.equal(links.status, 200);
    const uris = links.text.split('\n');
    assert.equal(uris.length, 4);
    for (const u of uris) {
      assert.match(u, /^vless:\/\/[0-9a-f-]{36}@/);
      assert.doesNotMatch(u, /flow=/);
    }
    assert.ok(uris.some((u) => u.includes('eu.example.com')));
    assert.ok(uris.some((u) => u.includes('type=ws')));
    assert.ok(uris.some((u) => u.includes('type=xhttp') && u.includes('mode=packet-up')));

    const clash = await app.request(`/sub/${token}/clash`);
    assert.equal(clash.status, 200);
    assert.match(clash.text, /network: ws/);
    assert.match(clash.text, /network: xhttp/);
    assert.match(clash.headers.get('content-type'), /yaml/);

    const singbox = await app.request(`/sub/${token}/singbox`);
    assert.equal(singbox.status, 200);
    const parsed = JSON.parse(singbox.text);
    assert.equal(parsed.outbounds.length, 2, 'sing-box gets WS entries only');
    assert.doesNotMatch(singbox.text, /xhttp/);

    assert.equal((await app.request(`/sub/${token}/unknown`)).status, 404);
    assert.equal((await app.request(`/sub/${token}`, { method: 'POST' })).status, 405);
    assert.equal((await app.request('/sub/not-a-real-token-1234567890abcdef')).status, 404);
    const bad = await app.request('/sub/not-a-real-token-1234567890abcdef');
    assert.equal(bad.text, 'not found', 'invalid token returns a generic not-found');
  } finally { await app.close(); }
});

test('subscription: inactive subscribers get an explicit error, never links; rotation invalidates old tokens', async () => {
  const app = await startTestApp();
  try {
    await setupAdmin(app);
    const { subscriber, token } = await createSubscriber(app.db, app.config.encryptionKey, { name: 'Ali' });
    assert.equal((await app.request(`/sub/${token}`)).status, 200);

    await setSubscriberEnabled(app.db, subscriber.id, false);
    const disabled = await app.request(`/sub/${token}`);
    assert.equal(disabled.status, 403);
    assert.doesNotMatch(disabled.text, /vless:\/\//);

    await setSubscriberEnabled(app.db, subscriber.id, true);
    await updateSubscriber(app.db, subscriber.id, { quotaBytes: 0 });
    assert.equal((await app.request(`/sub/${token}`)).status, 403, 'quota 0 blocks');

    await updateSubscriber(app.db, subscriber.id, { quotaBytes: null, expiresAt: Date.now() - 1000 });
    assert.equal((await app.request(`/sub/${token}`)).status, 403, 'expired blocks');

    await updateSubscriber(app.db, subscriber.id, { expiresAt: null });
    await setSubscriberArchived(app.db, subscriber.id, true);
    assert.equal((await app.request(`/sub/${token}`)).status, 403, 'archived blocks');
    await setSubscriberArchived(app.db, subscriber.id, false);

    const rotated = await rotateSubscriberToken(app.db, subscriber.id);
    assert.equal((await app.request(`/sub/${token}`)).status, 404);
    assert.equal((await app.request(`/sub/${rotated.token}`)).status, 200);
  } finally { await app.close(); }
});

test('portal: read-only, Persian state/usage/caveat, QR per URI, POST is 405', async () => {
  const app = await startTestApp();
  try {
    await setupAdmin(app);
    const { subscriber, token } = await createSubscriber(app.db, app.config.encryptionKey, {
      name: 'Ali', quotaBytes: 10 * 1024 * 1024,
    });
    const uuid = await decryptSubscriberUuid(app.db, app.config.encryptionKey, subscriber.id);
    const portal = await app.request(`/portal/${token}`);
    assert.equal(portal.status, 200, portal.text);
    assert.match(portal.text, /dir="rtl"/);
    assert.match(portal.text, /فعال/);
    assert.match(portal.text, /بدون انقضا/);
    assert.match(portal.text, /آمار تقریبی است، با نمونه‌برداری ۱۰ ثانیه‌ای/);
    assert.match(portal.text, /<svg/);
    assert.match(portal.text, /data-copy/);
    assert.match(portal.text, new RegExp(uuid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'portal shows the subscriber’s own links');
    assert.equal(portal.headers.get('cache-control'), 'no-store');

    assert.equal((await app.request(`/portal/${token}`, { method: 'POST' })).status, 405);
    assert.equal((await app.request('/portal/not-a-real-token-1234567890abcdef')).status, 404);

    await setSubscriberEnabled(app.db, subscriber.id, false);
    const inactive = await app.request(`/portal/${token}`);
    assert.equal(inactive.status, 200);
    assert.match(inactive.text, /غیرفعال/);
    assert.doesNotMatch(inactive.text, /vless:\/\//, 'inactive portal shows no links');
    assert.doesNotMatch(inactive.text, /<svg/, 'inactive portal shows no QR codes');
  } finally { await app.close(); }
});
