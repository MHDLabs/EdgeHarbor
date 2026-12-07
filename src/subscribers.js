'use strict';
// Subscriber lifecycle. One transaction per change, with the audit row in
// the SAME transaction: an audit failure rolls the change back. UUIDs are
// encrypted at rest (Phase 1 AES-256-GCM helper, single eh1 string);
// subscription tokens are 256-bit random and only their SHA-256 hash is
// stored. Public rows never carry the encrypted UUID or the token hash.
// The plaintext token is returned exactly once, by create/rotate-token.
const crypto = require('node:crypto');
const { encryptToString, decryptFromString } = require('./crypto-helpers');
const { randomToken, hashToken } = require('./auth');
const { insertAudit } = require('./audit');

const STATS_DOMAIN = 'edgeharbor.invalid';
const MAX_NAME_LENGTH = 100;
const MAX_NOTES_LENGTH = 1000;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.code = 'VALIDATION';
  }
}
class NotFoundError extends Error {
  constructor(message = 'subscriber not found') {
    super(message);
    this.code = 'NOT_FOUND';
  }
}

function statsIdFor(id) {
  return `u-${id}@${STATS_DOMAIN}`;
}

function hasControlChars(value, allowNewlineTab = false) {
  // eslint-disable-next-line no-control-regex
  return allowNewlineTab ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) : /[\u0000-\u001f\u007f]/.test(value);
}

function validateName(name) {
  if (typeof name !== 'string') throw new ValidationError('name is required');
  const value = name.trim();
  if (value.length < 1 || value.length > MAX_NAME_LENGTH) throw new ValidationError('name must be 1-100 characters');
  if (hasControlChars(value)) throw new ValidationError('name contains control characters');
  return value;
}

function validateNotes(notes) {
  if (notes === undefined || notes === null) return '';
  if (typeof notes !== 'string') throw new ValidationError('notes must be text');
  const value = notes.trim();
  if (value.length > MAX_NOTES_LENGTH) throw new ValidationError('notes must be at most 1000 characters');
  if (hasControlChars(value, true)) throw new ValidationError('notes contain control characters');
  return value;
}

function validateQuota(quotaBytes) {
  if (quotaBytes === undefined || quotaBytes === null) return null;
  if (!Number.isSafeInteger(quotaBytes) || quotaBytes < 0) throw new ValidationError('quota must be a non-negative integer or empty');
  return quotaBytes;
}

function validateExpiresAt(expiresAt) {
  if (expiresAt === undefined || expiresAt === null) return null;
  if (!Number.isSafeInteger(expiresAt) || expiresAt < 0) throw new ValidationError('expiry must be a timestamp or empty');
  return expiresAt;
}

function validateEnabled(enabled) {
  if (typeof enabled !== 'boolean') throw new ValidationError('enabled must be a boolean');
  return enabled;
}

// Effective state, precedence EXACTLY: archived > operator-disabled >
// expired > quota-exceeded > active. Expiry is reached when now >=
// expires_at; quota is reached when used >= quota (so quota 0 blocks
// even with zero usage, and NULL quota never blocks).
function stateFor(sub, usage, nowMs = Date.now()) {
  if (sub.archivedAt !== null && sub.archivedAt !== undefined) return 'archived';
  if (!sub.enabled) return 'disabled';
  if (sub.expiresAt !== null && sub.expiresAt !== undefined && nowMs >= sub.expiresAt) return 'expired';
  if (sub.quotaBytes !== null && sub.quotaBytes !== undefined) {
    const used = (usage?.uploadTotal ?? 0) + (usage?.downloadTotal ?? 0);
    if (used >= sub.quotaBytes) return 'quota-exceeded';
  }
  return 'active';
}

const STATE_LABELS_FA = {
  active: 'فعال',
  disabled: 'غیرفعال',
  expired: 'منقضی‌شده',
  'quota-exceeded': 'سهمیه تمام‌شده',
  archived: 'بایگانی‌شده',
};

function stateReasonFa(state) {
  return {
    active: 'در دسترس است.',
    disabled: 'توسط مدیر غیرفعال شده است.',
    expired: 'تاریخ انقضا گذشته است.',
    'quota-exceeded': 'مصرف به سقف سهمیه رسیده است.',
    archived: 'بایگانی شده است؛ دسترسی و نمایش در اشتراک/پورتال ندارد.',
  }[state];
}

function publicRow(row) {
  return {
    id: Number(row.id),
    name: row.name,
    notes: row.notes,
    statsId: row.stats_id,
    quotaBytes: row.quota_bytes === null ? null : Number(row.quota_bytes),
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    enabled: Number(row.enabled) === 1,
    archivedAt: row.archived_at === null ? null : Number(row.archived_at),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function usageRow(row) {
  if (!row || row.subscriber_id === null || row.subscriber_id === undefined) {
    return {
      uploadTotal: 0, downloadTotal: 0, xrayUploadLast: null, xrayDownloadLast: null,
      lastSampleAt: null, accountingState: 'healthy',
    };
  }
  return {
    uploadTotal: Number(row.upload_total_bytes),
    downloadTotal: Number(row.download_total_bytes),
    xrayUploadLast: row.xray_upload_last === null ? null : Number(row.xray_upload_last),
    xrayDownloadLast: row.xray_download_last === null ? null : Number(row.xray_download_last),
    lastSampleAt: row.last_sample_at === null ? null : Number(row.last_sample_at),
    accountingState: row.accounting_state,
  };
}

function rowWithUsage(row) {
  const sub = publicRow(row);
  const usage = usageRow(row);
  return { ...sub, usage, state: stateFor(sub, usage) };
}

async function getRawRow(exec, id) {
  const r = await exec.execute('SELECT * FROM subscribers WHERE id = ?', [id]);
  return r.rows[0] || null;
}

async function createSubscriber(db, encryptionKey, input, actor = 'admin') {
  const name = validateName(input.name);
  const notes = validateNotes(input.notes);
  const quotaBytes = validateQuota(input.quotaBytes);
  const expiresAt = validateExpiresAt(input.expiresAt);
  const enabled = input.enabled === undefined ? true : validateEnabled(input.enabled);
  const uuid = crypto.randomUUID();
  const token = randomToken(32);
  const uuidEncrypted = encryptToString(encryptionKey, uuid);
  const tokenHash = hashToken(token);
  const now = Date.now();
  const created = await db.transaction(async (tx) => {
    const inserted = await tx.execute(
      'INSERT INTO subscribers (name, notes, uuid_encrypted, stats_id, subscription_token_hash, quota_bytes, expires_at, enabled, archived_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
      [name, notes, uuidEncrypted, '', tokenHash, quotaBytes, expiresAt, enabled ? 1 : 0, now, now],
    );
    const id = Number(inserted.lastInsertRowid);
    const statsId = statsIdFor(id);
    await tx.execute('UPDATE subscribers SET stats_id = ? WHERE id = ?', [statsId, id]);
    // Fresh rows start with last-seen counters at 0 (never sampled is
    // different from reset: reset sets them NULL for re-baselining).
    await tx.execute('INSERT INTO subscriber_usage (subscriber_id, xray_upload_last, xray_download_last) VALUES (?, 0, 0)', [id]);
    await insertAudit(tx, {
      actor, action: 'subscriber.created', targetType: 'subscriber', targetId: id, summary: `مشترک #${id} ایجاد شد.`,
    });
    const row = await getRawRow(tx, id);
    return row;
  });
  return { subscriber: publicRow(created), token };
}

async function getSubscriberById(db, id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid subscriber id');
  const r = await db.execute(
    'SELECT s.*, u.subscriber_id AS u_subscriber_id, u.upload_total_bytes, u.download_total_bytes, u.xray_upload_last, u.xray_download_last, u.last_sample_at, u.accounting_state FROM subscribers s LEFT JOIN subscriber_usage u ON u.subscriber_id = s.id WHERE s.id = ?',
    [id],
  );
  const row = r.rows[0];
  if (!row) return null;
  return rowWithUsage({
    ...row,
    subscriber_id: row.u_subscriber_id,
  });
}

// Exact state counts for the dashboard, computed in SQL with the same
// precedence as stateFor (archived > disabled > expired > quota-exceeded
// > active). The dashboard must not count from a capped row fetch: with
// more subscribers than the fetch limit the counts would silently stop
// at the cap. `nowMs` is injectable for tests.
async function subscriberStateCounts(db, nowMs = Date.now()) {
  const r = await db.execute(
    'SELECT '
    + "COUNT(*) AS total, "
    + "COALESCE(SUM(CASE WHEN s.archived_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS archived, "
    + "COALESCE(SUM(CASE WHEN s.archived_at IS NULL AND s.enabled = 0 THEN 1 ELSE 0 END), 0) AS disabled, "
    + "COALESCE(SUM(CASE WHEN s.archived_at IS NULL AND s.enabled = 1 AND s.expires_at IS NOT NULL AND s.expires_at <= ? THEN 1 ELSE 0 END), 0) AS expired, "
    + "COALESCE(SUM(CASE WHEN s.archived_at IS NULL AND s.enabled = 1 AND (s.expires_at IS NULL OR s.expires_at > ?) AND s.quota_bytes IS NOT NULL AND COALESCE(u.upload_total_bytes, 0) + COALESCE(u.download_total_bytes, 0) >= s.quota_bytes THEN 1 ELSE 0 END), 0) AS quota_exceeded "
    + 'FROM subscribers s LEFT JOIN subscriber_usage u ON u.subscriber_id = s.id',
    [nowMs, nowMs],
  );
  const row = r.rows[0];
  const total = Number(row.total);
  const archived = Number(row.archived);
  const disabled = Number(row.disabled);
  const expired = Number(row.expired);
  const quotaExceeded = Number(row.quota_exceeded);
  return {
    total, archived, disabled, expired, quotaExceeded,
    active: total - archived - disabled - expired - quotaExceeded,
  };
}

async function listSubscribers(db, { search = '', state = 'all', limit = 20, offset = 0 } = {}) {
  const q = typeof search === 'string' ? search.trim() : '';
  const pattern = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const r = await db.execute(
    'SELECT s.*, u.subscriber_id AS u_subscriber_id, u.upload_total_bytes, u.download_total_bytes, u.xray_upload_last, u.xray_download_last, u.last_sample_at, u.accounting_state FROM subscribers s LEFT JOIN subscriber_usage u ON u.subscriber_id = s.id WHERE s.name LIKE ? ESCAPE \'\\\' ORDER BY s.created_at DESC, s.id DESC LIMIT 500',
    [pattern],
  );
  // shortcut: state is derived in memory (limit: fine at the planned load
  // of ~50 subscribers; upgrade to a SQL-computed state when the list
  // grows past a few hundred rows).
  const all = r.rows.map((row) => rowWithUsage({ ...row, subscriber_id: row.u_subscriber_id }));
  const filtered = state === 'all' ? all : all.filter((s) => s.state === state);
  const total = filtered.length;
  const page = filtered.slice(offset, offset + limit);
  return { rows: page, total };
}

async function updateSubscriber(db, id, input, actor = 'admin') {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid subscriber id');
  const fields = [];
  const changed = [];
  let name; let notes; let quotaBytes; let expiresAt; let enabled;
  if (input.name !== undefined) { name = validateName(input.name); fields.push('name'); changed.push('نام'); }
  if (input.notes !== undefined) { notes = validateNotes(input.notes); fields.push('notes'); changed.push('یادداشت'); }
  if (input.quotaBytes !== undefined) { quotaBytes = validateQuota(input.quotaBytes); fields.push('quota'); changed.push('سهمیه'); }
  if (input.expiresAt !== undefined) { expiresAt = validateExpiresAt(input.expiresAt); fields.push('expiry'); changed.push('انقضا'); }
  if (input.enabled !== undefined) { enabled = validateEnabled(input.enabled); fields.push('enabled'); changed.push('وضعیت فعال/غیرفعال'); }
  if (fields.length === 0) throw new ValidationError('nothing to update');
  const updated = await db.transaction(async (tx) => {
    const existing = await getRawRow(tx, id);
    if (!existing) throw new NotFoundError();
    const sets = [];
    const args = [];
    if (name !== undefined) { sets.push('name = ?'); args.push(name); }
    if (notes !== undefined) { sets.push('notes = ?'); args.push(notes); }
    if (quotaBytes !== undefined) { sets.push('quota_bytes = ?'); args.push(quotaBytes); }
    if (expiresAt !== undefined) { sets.push('expires_at = ?'); args.push(expiresAt); }
    if (enabled !== undefined) { sets.push('enabled = ?'); args.push(enabled ? 1 : 0); }
    sets.push('updated_at = ?');
    args.push(Date.now(), id);
    await tx.execute(`UPDATE subscribers SET ${sets.join(', ')} WHERE id = ?`, args);
    await insertAudit(tx, {
      actor, action: 'subscriber.updated', targetType: 'subscriber', targetId: id,
      summary: `مشترک #${id} به‌روزرسانی شد (${changed.join('، ')}).`,
    });
    return getRawRow(tx, id);
  });
  return publicRow(updated);
}

async function setSubscriberEnabled(db, id, enabled, actor = 'admin') {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid subscriber id');
  validateEnabled(enabled);
  const updated = await db.transaction(async (tx) => {
    const existing = await getRawRow(tx, id);
    if (!existing) throw new NotFoundError();
    await tx.execute('UPDATE subscribers SET enabled = ?, updated_at = ? WHERE id = ?', [enabled ? 1 : 0, Date.now(), id]);
    await insertAudit(tx, {
      actor, action: enabled ? 'subscriber.enabled' : 'subscriber.disabled', targetType: 'subscriber', targetId: id,
      summary: enabled ? `مشترک #${id} فعال شد.` : `مشترک #${id} غیرفعال شد.`,
    });
    return getRawRow(tx, id);
  });
  return publicRow(updated);
}

async function rotateSubscriberUuid(db, encryptionKey, id, actor = 'admin') {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid subscriber id');
  const uuid = crypto.randomUUID();
  const uuidEncrypted = encryptToString(encryptionKey, uuid);
  const updated = await db.transaction(async (tx) => {
    const existing = await getRawRow(tx, id);
    if (!existing) throw new NotFoundError();
    await tx.execute('UPDATE subscribers SET uuid_encrypted = ?, updated_at = ? WHERE id = ?', [uuidEncrypted, Date.now(), id]);
    await insertAudit(tx, {
      actor, action: 'subscriber.uuid_rotated', targetType: 'subscriber', targetId: id,
      summary: `UUID مشترک #${id} چرخش خورد؛ اتصال‌های قبلی پس از بازسازی پیکربندی قطع می‌شوند.`,
    });
    return getRawRow(tx, id);
  });
  return publicRow(updated);
}

async function rotateSubscriberToken(db, id, actor = 'admin') {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid subscriber id');
  const token = randomToken(32);
  const tokenHash = hashToken(token);
  const updated = await db.transaction(async (tx) => {
    const existing = await getRawRow(tx, id);
    if (!existing) throw new NotFoundError();
    await tx.execute('UPDATE subscribers SET subscription_token_hash = ?, updated_at = ? WHERE id = ?', [tokenHash, Date.now(), id]);
    await insertAudit(tx, {
      actor, action: 'subscriber.token_rotated', targetType: 'subscriber', targetId: id,
      summary: `توکن اشتراک مشترک #${id} چرخش خورد؛ لینک‌های قبلی بلافاصله بی‌اعتبار شدند.`,
    });
    return getRawRow(tx, id);
  });
  return { subscriber: publicRow(updated), token };
}

async function resetSubscriberUsage(db, id, actor = 'admin') {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid subscriber id');
  await db.transaction(async (tx) => {
    const existing = await getRawRow(tx, id);
    if (!existing) throw new NotFoundError();
    // Last-seen counters go NULL (re-baseline on the next sample) so the
    // next poll does not count pre-reset Xray traffic as new usage.
    await tx.execute(
      'UPDATE subscriber_usage SET upload_total_bytes = 0, download_total_bytes = 0, xray_upload_last = NULL, xray_download_last = NULL, last_sample_at = NULL, accounting_state = ? WHERE subscriber_id = ?',
      ['healthy', id],
    );
    await insertAudit(tx, {
      actor, action: 'subscriber.usage_reset', targetType: 'subscriber', targetId: id,
      summary: `آمار مصرف مشترک #${id} صفر شد.`,
    });
  });
}

async function setSubscriberArchived(db, id, archived, actor = 'admin') {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid subscriber id');
  validateEnabled(archived);
  const updated = await db.transaction(async (tx) => {
    const existing = await getRawRow(tx, id);
    if (!existing) throw new NotFoundError();
    await tx.execute('UPDATE subscribers SET archived_at = ?, updated_at = ? WHERE id = ?', [archived ? Date.now() : null, Date.now(), id]);
    await insertAudit(tx, {
      actor, action: archived ? 'subscriber.archived' : 'subscriber.restored', targetType: 'subscriber', targetId: id,
      summary: archived ? `مشترک #${id} بایگانی شد؛ سابقهٔ مصرف حفظ شد.` : `مشترک #${id} از بایگانی برگشت.`,
    });
    return getRawRow(tx, id);
  });
  return publicRow(updated);
}

async function getSubscriberByToken(db, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return null;
  const tokenHash = hashToken(token);
  const r = await db.execute('SELECT * FROM subscribers WHERE subscription_token_hash = ?', [tokenHash]);
  const row = r.rows[0];
  if (!row) return null;
  // Constant-time confirmation of the stored hash (the lookup above is an
  // index key, not the verification itself).
  const a = Buffer.from(tokenHash, 'hex');
  const b = Buffer.from(row.subscription_token_hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const withUsage = await getSubscriberById(db, Number(row.id));
  return withUsage;
}

async function decryptSubscriberUuid(db, encryptionKey, id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid subscriber id');
  const r = await db.execute('SELECT uuid_encrypted FROM subscribers WHERE id = ?', [id]);
  const row = r.rows[0];
  if (!row) throw new NotFoundError();
  const uuid = decryptFromString(encryptionKey, row.uuid_encrypted);
  if (!UUID_RE.test(uuid)) throw new Error('stored uuid is invalid');
  return uuid;
}

// Active clients for the Xray config: state == active only, with the
// decrypted UUID and the stable synthetic stats-id. A decrypt failure
// fails the whole rebuild (fail closed) rather than silently dropping
// a subscriber from the data plane.
async function listActiveClients(db, encryptionKey, nowMs = Date.now()) {
  const r = await db.execute(
    'SELECT s.*, u.upload_total_bytes, u.download_total_bytes FROM subscribers s LEFT JOIN subscriber_usage u ON u.subscriber_id = s.id ORDER BY s.id ASC',
    [],
  );
  const clients = [];
  for (const row of r.rows) {
    const sub = publicRow(row);
    const usage = usageRow({ ...row, subscriber_id: row.id });
    if (stateFor(sub, usage, nowMs) !== 'active') continue;
    const uuid = decryptFromString(encryptionKey, row.uuid_encrypted);
    if (!UUID_RE.test(uuid)) throw new Error('stored uuid is invalid');
    clients.push({ id: uuid, email: sub.statsId });
  }
  return clients;
}

module.exports = {
  ValidationError,
  NotFoundError,
  statsIdFor,
  stateFor,
  STATE_LABELS_FA,
  stateReasonFa,
  createSubscriber,
  getSubscriberById,
  listSubscribers,
  subscriberStateCounts,
  updateSubscriber,
  setSubscriberEnabled,
  rotateSubscriberUuid,
  rotateSubscriberToken,
  resetSubscriberUsage,
  setSubscriberArchived,
  getSubscriberByToken,
  decryptSubscriberUuid,
  listActiveClients,
  usageRow,
  validateName,
  validateNotes,
  validateQuota,
  validateExpiresAt,
  STATS_DOMAIN,
};
