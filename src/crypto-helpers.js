'use strict';
// AES-256-GCM helpers. Used in Phase 3 for subscriber UUIDs; Phase 1 ships
// and tests them. Key is the validated 32-byte APP_ENCRYPTION_KEY buffer.
const crypto = require('node:crypto');

const NONCE_BYTES = 12;
const VERSION = 'eh1';

function encryptToString(key, plaintext) {
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, nonce.toString('base64'), tag.toString('base64'), data.toString('base64')].join(':');
}

function decryptFromString(key, value) {
  if (typeof value !== 'string') throw new Error('invalid ciphertext');
  const parts = value.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('invalid ciphertext');
  const nonce = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');
  if (nonce.length !== NONCE_BYTES || tag.length !== 16) throw new Error('invalid ciphertext');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  // Any tampering or wrong key throws here; callers map it to a generic error.
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

module.exports = { encryptToString, decryptFromString, NONCE_BYTES };
