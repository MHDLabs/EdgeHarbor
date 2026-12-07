'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { encryptToString, decryptFromString } = require('../src/crypto-helpers');

const KEY = crypto.randomBytes(32);
const OTHER_KEY = crypto.randomBytes(32);

test('encryption round-trips', () => {
  const ct = encryptToString(KEY, 'hello-uuid-1234');
  assert.equal(decryptFromString(KEY, ct), 'hello-uuid-1234');
  assert.equal(decryptFromString(KEY, encryptToString(KEY, '')), '');
});

test('each encryption uses a fresh nonce (ciphertexts differ)', () => {
  assert.notEqual(encryptToString(KEY, 'same'), encryptToString(KEY, 'same'));
});

test('tampered ciphertext fails authentication', () => {
  const ct = encryptToString(KEY, 'secret-value');
  const parts = ct.split(':');
  const data = Buffer.from(parts[3], 'base64');
  data[0] ^= 1;
  parts[3] = data.toString('base64');
  assert.throws(() => decryptFromString(KEY, parts.join(':')));
});

test('wrong key fails decryption', () => {
  assert.throws(() => decryptFromString(OTHER_KEY, encryptToString(KEY, 'secret-value')));
});

test('malformed ciphertext strings are rejected', () => {
  assert.throws(() => decryptFromString(KEY, 'not-a-ciphertext'));
  assert.throws(() => decryptFromString(KEY, 'eh1:AA:BB'));
  assert.throws(() => decryptFromString(KEY, 42));
});
