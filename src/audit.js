'use strict';
// Append-only audit events. Summaries are written by callers and must
// never contain secrets (no UUIDs, tokens, passwords, or raw emails):
// callers reference subscribers by numeric id only. The insert runs on
// the caller's executor (db or transaction) so the audit row shares the
// change's transaction: an audit failure rolls the change back.
const ACTORS = new Set(['admin', 'system']);

const AUDIT_ACTIONS = [
  'subscriber.created',
  'subscriber.updated',
  'subscriber.disabled',
  'subscriber.enabled',
  'subscriber.uuid_rotated',
  'subscriber.token_rotated',
  'subscriber.usage_reset',
  'subscriber.archived',
  'subscriber.restored',
  'endpoint.created',
  'endpoint.updated',
  'endpoint.deleted',
  'endpoint.enabled',
  'endpoint.disabled',
  'xray.config_applied',
  'xray.config_apply_failed',
  'stats.restart_detected',
  'backup.created',
  'backup.restored',
  'admin.password_changed',
];

async function insertAudit(exec, {
  actor, action, targetType, targetId = null, outcome = 'success', summary,
} = {}) {
  if (!ACTORS.has(actor)) throw new Error('invalid audit actor');
  if (typeof action !== 'string' || !action) throw new Error('invalid audit action');
  if (typeof targetType !== 'string' || !targetType) throw new Error('invalid audit target');
  if (outcome !== 'success' && outcome !== 'failure') throw new Error('invalid audit outcome');
  const text = String(summary || '').slice(0, 500);
  await exec.execute(
    'INSERT INTO audit_events (actor, action, target_type, target_id, outcome, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [actor, action, targetType, targetId, outcome, text, Date.now()],
  );
}

module.exports = { insertAudit, AUDIT_ACTIONS };
