'use strict';
// Admin-managed manual endpoints ONLY. No probing, fetching, scanning, or
// remote catalog: records are published verbatim into client profiles.
// Host validation (SECURITY.md SSRF rules): hostname/IP only, no scheme,
// path, query, fragment, credentials, or whitespace; localhost and
// private/loopback/link-local addresses are rejected because a published
// endpoint must be a public ingress address. Port is 443 in v1
// (INTERFACE-SPEC §2.7); sni defaults to the hostname when TLS is on,
// host_header defaults to the host.
const net = require('node:net');
const { insertAudit } = require('./audit');
const { ValidationError, NotFoundError } = require('./subscribers');

const MAX_NAME_LENGTH = 60;
const HOSTNAME_RE = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

function isPrivateIPv4(ip) {
  const [a, b] = ip.split('.').map(Number);
  return a === 10
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || a === 127
    || (a === 169 && b === 254)
    || a === 0
    || (a === 100 && b >= 64 && b <= 127);
}

function isPrivateIP(ip) {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateIPv4(ip);
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('::ffff:')) return isPrivateIPv4(lower.slice('::ffff:'.length));
    return false;
  }
  return false;
}

function validateHost(host) {
  if (typeof host !== 'string') throw new ValidationError('host is required');
  const value = host.trim();
  if (!value || value.length > 253) throw new ValidationError('host is invalid');
  if (/[\s/?#@[\]\\:;,]/.test(value) && net.isIP(value) === 0) {
    // A colon is legal only inside a bare IPv6 literal, handled below.
    throw new ValidationError('host must be a hostname or IP without scheme, path, or credentials');
  }
  if (net.isIP(value)) {
    if (isPrivateIP(value)) throw new ValidationError('host must be a public address, not localhost or a private address');
    return value;
  }
  if (value.includes(':')) throw new ValidationError('host must be a hostname or IP without a port');
  const lower = value.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local')) {
    throw new ValidationError('host must be a public hostname, not localhost');
  }
  if (!HOSTNAME_RE.test(value)) throw new ValidationError('host is not a valid hostname');
  return lower;
}

function validateSni(sni, host) {
  if (sni === undefined || sni === null || sni === '') {
    if (net.isIP(host)) throw new ValidationError('sni is required when the endpoint host is an IP address');
    return host;
  }
  if (typeof sni !== 'string') throw new ValidationError('sni is invalid');
  const value = sni.trim().toLowerCase();
  if (net.isIP(value)) throw new ValidationError('sni must be a hostname, not an IP address');
  if (!HOSTNAME_RE.test(value)) throw new ValidationError('sni is not a valid hostname');
  return value;
}

function validateHostHeader(hostHeader, host) {
  if (hostHeader === undefined || hostHeader === null || hostHeader === '') return host;
  if (typeof hostHeader !== 'string') throw new ValidationError('host header is invalid');
  const value = hostHeader.trim();
  if (net.isIP(value)) {
    if (isPrivateIP(value)) throw new ValidationError('host header must be public');
    return value;
  }
  const lower = value.toLowerCase();
  if (!HOSTNAME_RE.test(value)) throw new ValidationError('host header is not a valid hostname');
  return lower;
}

function validateEndpointInput(input) {
  if (typeof input.name !== 'string') throw new ValidationError('name is required');
  const name = input.name.trim();
  if (name.length < 1 || name.length > MAX_NAME_LENGTH) throw new ValidationError('name must be 1-60 characters');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new ValidationError('name contains control characters');
  const host = validateHost(input.host);
  if (input.port !== undefined && input.port !== null && input.port !== 443) {
    throw new ValidationError('port must be 443');
  }
  const tls = input.tls === undefined ? true : input.tls;
  if (typeof tls !== 'boolean') throw new ValidationError('tls must be a boolean');
  const sni = tls ? validateSni(input.sni, host) : null;
  const hostHeader = validateHostHeader(input.hostHeader, host);
  const enabled = input.enabled === undefined ? true : input.enabled;
  if (typeof enabled !== 'boolean') throw new ValidationError('enabled must be a boolean');
  return {
    name, host, port: 443, tls, sni, hostHeader, enabled,
  };
}

function publicRow(row) {
  return {
    id: Number(row.id),
    name: row.name,
    host: row.host,
    port: Number(row.port),
    tls: Number(row.tls) === 1,
    sni: row.sni,
    hostHeader: row.host_header,
    enabled: Number(row.enabled) === 1,
    sortOrder: Number(row.sort_order),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

async function listEndpoints(db) {
  const r = await db.execute('SELECT * FROM endpoints ORDER BY sort_order ASC, id ASC');
  return r.rows.map(publicRow);
}

async function getEndpointById(db, id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid endpoint id');
  const r = await db.execute('SELECT * FROM endpoints WHERE id = ?', [id]);
  return r.rows[0] ? publicRow(r.rows[0]) : null;
}

async function checkDuplicates(tx, { name, host, port }, excludeId = null) {
  const byName = await tx.execute('SELECT id FROM endpoints WHERE name = ? COLLATE NOCASE AND id != ?', [name, excludeId || -1]);
  if (byName.rows.length) throw new ValidationError('an endpoint with this name already exists');
  const byHost = await tx.execute('SELECT id FROM endpoints WHERE host = ? AND port = ? AND id != ?', [host, port, excludeId || -1]);
  if (byHost.rows.length) throw new ValidationError('an endpoint with this host and port already exists');
}

async function createEndpoint(db, input, actor = 'admin') {
  const v = validateEndpointInput(input);
  const now = Date.now();
  const created = await db.transaction(async (tx) => {
    await checkDuplicates(tx, v);
    const maxRow = await tx.execute('SELECT COALESCE(MAX(sort_order), -1) AS m FROM endpoints');
    const sortOrder = Number(maxRow.rows[0].m) + 1;
    const inserted = await tx.execute(
      'INSERT INTO endpoints (name, host, port, tls, sni, host_header, enabled, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [v.name, v.host, v.port, v.tls ? 1 : 0, v.sni, v.hostHeader, v.enabled ? 1 : 0, sortOrder, now, now],
    );
    const id = Number(inserted.lastInsertRowid);
    await insertAudit(tx, {
      actor, action: 'endpoint.created', targetType: 'endpoint', targetId: id, summary: `نقطهٔ پایانی #${id} (${v.name}) ایجاد شد.`,
    });
    const row = await tx.execute('SELECT * FROM endpoints WHERE id = ?', [id]);
    return row.rows[0];
  });
  return publicRow(created);
}

async function updateEndpoint(db, id, input, actor = 'admin') {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid endpoint id');
  const v = validateEndpointInput(input);
  const updated = await db.transaction(async (tx) => {
    const existing = await tx.execute('SELECT * FROM endpoints WHERE id = ?', [id]);
    if (!existing.rows[0]) throw new NotFoundError('endpoint not found');
    await checkDuplicates(tx, v, id);
    await tx.execute(
      'UPDATE endpoints SET name = ?, host = ?, port = ?, tls = ?, sni = ?, host_header = ?, enabled = ?, updated_at = ? WHERE id = ?',
      [v.name, v.host, v.port, v.tls ? 1 : 0, v.sni, v.hostHeader, v.enabled ? 1 : 0, Date.now(), id],
    );
    await insertAudit(tx, {
      actor, action: 'endpoint.updated', targetType: 'endpoint', targetId: id, summary: `نقطهٔ پایانی #${id} (${v.name}) به‌روزرسانی شد.`,
    });
    const row = await tx.execute('SELECT * FROM endpoints WHERE id = ?', [id]);
    return row.rows[0];
  });
  return publicRow(updated);
}

async function setEndpointEnabled(db, id, enabled, actor = 'admin') {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid endpoint id');
  if (typeof enabled !== 'boolean') throw new ValidationError('enabled must be a boolean');
  const updated = await db.transaction(async (tx) => {
    const existing = await tx.execute('SELECT * FROM endpoints WHERE id = ?', [id]);
    if (!existing.rows[0]) throw new NotFoundError('endpoint not found');
    await tx.execute('UPDATE endpoints SET enabled = ?, updated_at = ? WHERE id = ?', [enabled ? 1 : 0, Date.now(), id]);
    await insertAudit(tx, {
      actor, action: enabled ? 'endpoint.enabled' : 'endpoint.disabled', targetType: 'endpoint', targetId: id,
      summary: enabled ? `نقطهٔ پایانی #${id} فعال شد.` : `نقطهٔ پایانی #${id} غیرفعال شد.`,
    });
    const row = await tx.execute('SELECT * FROM endpoints WHERE id = ?', [id]);
    return row.rows[0];
  });
  return publicRow(updated);
}

async function deleteEndpoint(db, id, actor = 'admin') {
  if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('invalid endpoint id');
  await db.transaction(async (tx) => {
    const existing = await tx.execute('SELECT * FROM endpoints WHERE id = ?', [id]);
    if (!existing.rows[0]) throw new NotFoundError('endpoint not found');
    await tx.execute('DELETE FROM endpoints WHERE id = ?', [id]);
    await insertAudit(tx, {
      actor, action: 'endpoint.deleted', targetType: 'endpoint', targetId: id,
      summary: `نقطهٔ پایانی #${id} حذف شد؛ اشتراک‌های بعدی آن را ندارند.`,
    });
  });
}

module.exports = {
  validateEndpointInput,
  validateHost,
  listEndpoints,
  getEndpointById,
  createEndpoint,
  updateEndpoint,
  setEndpointEnabled,
  deleteEndpoint,
};
