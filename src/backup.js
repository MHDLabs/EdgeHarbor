'use strict';
// Encrypted backup export/restore of durable records (D-44). The backup
// is a JSON document of the subscriber/endpoint/usage/audit/accounting
// tables, encrypted with AES-256-GCM under a purpose-derived key from
// APP_ENCRYPTION_KEY (the root key is never embedded in the backup).
// The file envelope is `ehbk1:<nonce>:<tag>:<data>` (base64 parts).
// UUIDs stay in their encrypted eh1 form and tokens stay as hashes, so
// the backup contains no plaintext secret. Restore validates format,
// shape, and UUID decryptability BEFORE touching the active database,
// then replaces subscriber/endpoint/usage/audit data in ONE transaction;
// administrator, session, rate-limit, and xray_state rows are NEVER
// restored or overwritten. A failed restore leaves the DB unchanged.
const crypto = require('node:crypto');
const { deriveKey } = require('./config');
const { decryptFromString } = require('./crypto-helpers');
const { insertAudit } = require('./audit');

const BACKUP_FORMAT = 'edgeharbor-backup';
const BACKUP_VERSION = 1;
const NONCE_BYTES = 12;
const STATS_ID_RE = /^u-\d+@edgeharbor\.invalid$/;
const HASH_RE = /^[0-9a-f]{64}$/;

function backupKey(encryptionKey) {
  return deriveKey(encryptionKey, 'backup-v1');
}

function encryptBackup(encryptionKey, plaintext) {
  const key = backupKey(encryptionKey);
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['ehbk1', nonce.toString('base64'), tag.toString('base64'), data.toString('base64')].join(':');
}

function decryptBackup(encryptionKey, text) {
  if (typeof text !== 'string') throw new Error('invalid backup');
  const parts = text.trim().split(':');
  if (parts.length !== 4 || parts[0] !== 'ehbk1') throw new Error('invalid backup format');
  const nonce = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');
  if (nonce.length !== NONCE_BYTES || tag.length !== 16) throw new Error('invalid backup format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', backupKey(encryptionKey), nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

// Full export: caller supplies the encryption key (never stored in the file).
async function createBackupFile(db, encryptionKey) {
  const subscribers = await db.execute('SELECT * FROM subscribers ORDER BY id ASC');
  const usage = await db.execute('SELECT * FROM subscriber_usage ORDER BY subscriber_id ASC');
  const endpoints = await db.execute('SELECT * FROM endpoints ORDER BY id ASC');
  const audit = await db.execute('SELECT * FROM audit_events ORDER BY id ASC');
  const accounting = await db.execute('SELECT * FROM accounting_state ORDER BY id ASC');
  const doc = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: Date.now(),
    data: {
      subscribers: subscribers.rows,
      subscriber_usage: usage.rows,
      endpoints: endpoints.rows,
      audit_events: audit.rows,
      accounting_state: accounting.rows,
    },
  };
  return encryptBackup(encryptionKey, JSON.stringify(doc));
}

function isInt(value) {
  return Number.isInteger(value) || (typeof value === 'bigint');
}

function toNum(value) {
  return typeof value === 'bigint' ? Number(value) : value;
}

function validateBackupDoc(doc, encryptionKey) {
  if (!doc || typeof doc !== 'object' || doc.format !== BACKUP_FORMAT || doc.version !== BACKUP_VERSION) {
    throw new Error('invalid backup format');
  }
  const data = doc.data;
  if (!data || typeof data !== 'object') throw new Error('invalid backup format');
  for (const key of ['subscribers', 'subscriber_usage', 'endpoints', 'audit_events', 'accounting_state']) {
    if (!Array.isArray(data[key])) throw new Error('invalid backup format');
  }
  const subscriberIds = new Set();
  for (const s of data.subscribers) {
    const keys = Object.keys(s);
    for (const forbidden of ['token', 'uuid', 'plaintext']) {
      if (keys.includes(forbidden)) throw new Error('backup contains a plaintext secret field');
    }
    if (!isInt(s.id) || typeof s.name !== 'string' || s.name.length < 1 || s.name.length > 100) throw new Error('invalid backup subscriber');
    if (typeof s.uuid_encrypted !== 'string' || !s.uuid_encrypted.startsWith('eh1:')) throw new Error('invalid backup subscriber');
    if (typeof s.stats_id !== 'string' || !STATS_ID_RE.test(s.stats_id)) throw new Error('invalid backup subscriber');
    if (typeof s.subscription_token_hash !== 'string' || !HASH_RE.test(s.subscription_token_hash)) throw new Error('invalid backup subscriber');
    if (s.quota_bytes !== null && (!isInt(s.quota_bytes) || toNum(s.quota_bytes) < 0)) throw new Error('invalid backup subscriber');
    // UUIDs must decrypt under the current key, or the restore would
    // produce unusable records: fail before any data changes.
    decryptFromString(encryptionKey, s.uuid_encrypted);
    subscriberIds.add(toNum(s.id));
  }
  if (new Set(data.subscribers.map((s) => s.stats_id)).size !== data.subscribers.length) throw new Error('duplicate stats_id in backup');
  if (new Set(data.subscribers.map((s) => s.subscription_token_hash)).size !== data.subscribers.length) throw new Error('duplicate token hash in backup');
  for (const u of data.subscriber_usage) {
    if (!subscriberIds.has(toNum(u.subscriber_id))) throw new Error('usage row without a subscriber in backup');
    for (const f of ['upload_total_bytes', 'download_total_bytes']) {
      if (!isInt(u[f]) || toNum(u[f]) < 0) throw new Error('invalid backup usage');
    }
  }
  for (const e of data.endpoints) {
    if (typeof e.name !== 'string' || typeof e.host !== 'string' || !isInt(e.port) || toNum(e.port) !== 443) throw new Error('invalid backup endpoint');
  }
  for (const a of data.audit_events) {
    if (typeof a.action !== 'string' || typeof a.summary !== 'string' || a.summary.length > 500) throw new Error('invalid backup audit event');
  }
  return data;
}

// Decrypt + validate. Throws on tampering, wrong key, or bad shape, and
// never touches the database.
function parseBackup(text, encryptionKey) {
  let plaintext;
  try {
    plaintext = decryptBackup(encryptionKey, text);
  } catch {
    throw new Error('backup decryption failed: wrong key or tampered file');
  }
  let doc;
  try {
    doc = JSON.parse(plaintext);
  } catch {
    throw new Error('invalid backup format');
  }
  return validateBackupDoc(doc, encryptionKey);
}

async function restoreBackup(db, data, actor = 'admin') {
  const counts = await db.transaction(async (tx) => {
    await tx.execute('DELETE FROM subscriber_usage');
    await tx.execute('DELETE FROM subscribers');
    await tx.execute('DELETE FROM endpoints');
    await tx.execute('DELETE FROM audit_events');
    await tx.execute('DELETE FROM accounting_state');
    for (const s of data.subscribers) {
      await tx.execute(
        'INSERT INTO subscribers (id, name, notes, uuid_encrypted, stats_id, subscription_token_hash, quota_bytes, expires_at, enabled, archived_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [toNum(s.id), s.name, s.notes ?? '', s.uuid_encrypted, s.stats_id, s.subscription_token_hash,
          s.quota_bytes === null ? null : toNum(s.quota_bytes), s.expires_at === null ? null : toNum(s.expires_at),
          toNum(s.enabled), s.archived_at === null ? null : toNum(s.archived_at), toNum(s.created_at), toNum(s.updated_at)],
      );
    }
    for (const u of data.subscriber_usage) {
      await tx.execute(
        'INSERT INTO subscriber_usage (subscriber_id, upload_total_bytes, download_total_bytes, xray_upload_last, xray_download_last, last_sample_at, accounting_state) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [toNum(u.subscriber_id), toNum(u.upload_total_bytes), toNum(u.download_total_bytes),
          u.xray_upload_last === null ? null : toNum(u.xray_upload_last),
          u.xray_download_last === null ? null : toNum(u.xray_download_last),
          u.last_sample_at === null ? null : toNum(u.last_sample_at), u.accounting_state],
      );
    }
    for (const e of data.endpoints) {
      await tx.execute(
        'INSERT INTO endpoints (id, name, host, port, tls, sni, host_header, enabled, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [toNum(e.id), e.name, e.host, toNum(e.port), toNum(e.tls), e.sni ?? null, e.host_header ?? null,
          toNum(e.enabled), toNum(e.sort_order), toNum(e.created_at), toNum(e.updated_at)],
      );
    }
    for (const a of data.audit_events) {
      await tx.execute(
        'INSERT INTO audit_events (id, actor, action, target_type, target_id, outcome, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [toNum(a.id), a.actor, a.action, a.target_type, a.target_id === null ? null : toNum(a.target_id),
          a.outcome, a.summary, toNum(a.created_at)],
      );
    }
    for (const a of data.accounting_state) {
      await tx.execute(
        'INSERT INTO accounting_state (id, consecutive_failures, last_error, last_success_at, last_attempt_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [toNum(a.id), toNum(a.consecutive_failures), a.last_error ?? null,
          a.last_success_at === null ? null : toNum(a.last_success_at),
          a.last_attempt_at === null ? null : toNum(a.last_attempt_at), toNum(a.updated_at)],
      );
    }
    await insertAudit(tx, {
      actor, action: 'backup.restored', targetType: 'backup', targetId: null,
      summary: `پشتیبان بازیابی شد (${data.subscribers.length} مشترک، ${data.endpoints.length} نقطهٔ پایانی).`,
    });
    return { subscribers: data.subscribers.length, endpoints: data.endpoints.length };
  });
  return counts;
}

module.exports = {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  createBackupFile,
  parseBackup,
  restoreBackup,
  decryptBackup,
  encryptBackup,
};
