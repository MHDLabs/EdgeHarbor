'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  hashPassword, verifyPassword, parsePasswordHash, randomToken, hashToken,
  secretsEqual, getActiveVerifications,
} = require('../src/auth');

test('hash/verify round-trips; wrong password and tampered hash fail', async () => {
  const hash = await hashPassword('correct horse battery staple');
  assert.match(hash, /^\$scrypt\$N=131072,r=8,p=1\$/);
  assert.equal(await verifyPassword('correct horse battery staple', hash), true);
  assert.equal(await verifyPassword('wrong password', hash), false);
  assert.equal(await verifyPassword('correct horse battery staple', hash.replace(/.$/, 'A')), false);
  assert.equal(await verifyPassword('anything', 'not-a-hash'), false);
  assert.equal(await verifyPassword('anything', null), false);
  const parsed = parsePasswordHash(hash);
  assert.equal(parsed.n, 131072);
  assert.equal(parsed.salt.length, 16);
  assert.equal(parsed.hash.length, 32);
});

test('salts are unique: same password hashes differently', async () => {
  const a = await hashPassword('same-password-1234');
  const b = await hashPassword('same-password-1234');
  assert.notEqual(a, b);
  assert.equal(await verifyPassword('same-password-1234', a), true);
  assert.equal(await verifyPassword('same-password-1234', b), true);
});

test('concurrent verifications never exceed the cap of 2', async () => {
  const hash = await hashPassword('concurrency-password');
  let maxActive = 0;
  const sampler = setInterval(() => { maxActive = Math.max(maxActive, getActiveVerifications()); }, 2);
  try {
    const results = await Promise.all(Array.from({ length: 6 }, () => verifyPassword('concurrency-password', hash)));
    assert.deepEqual(results, [true, true, true, true, true, true]);
  } finally {
    clearInterval(sampler);
  }
  assert.ok(maxActive <= 2, `max active verifications was ${maxActive}`);
  assert.equal(getActiveVerifications(), 0);
});

test('token helpers: random tokens are unique, hashes deterministic, secretsEqual is constant-shape', () => {
  assert.notEqual(randomToken(), randomToken());
  assert.equal(hashToken('abc'), hashToken('abc'));
  assert.notEqual(hashToken('abc'), hashToken('abd'));
  assert.equal(secretsEqual('same-token', 'same-token'), true);
  assert.equal(secretsEqual('same-token', 'other-token'), false);
  assert.equal(secretsEqual('short', 'much-longer-token'), false);
  assert.equal(secretsEqual(null, 'x'), false);
});
