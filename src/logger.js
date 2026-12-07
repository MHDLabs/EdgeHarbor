'use strict';
// Secret-redacting structured logger. Values are never printed raw when the
// field name looks credential-like; bodies and headers are never logged.
// String values are also scrubbed for UUID-shaped, eh1:, and ehbk1: secrets
// in case an error message ever carries one (defense in depth: callers must
// still never pass secrets to the logger).
const REDACTED = '[redacted]';
const SENSITIVE = /(token|password|secret|passwd|pwd|auth|cookie|key|uuid|bearer|session|csrf)/i;
const UUID_TEXT_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const ENCRYPTED_TEXT_RE = /\b(?:eh1|ehbk1):[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+/g;

function scrubSecrets(value) {
  if (typeof value !== 'string') return value;
  return value.replace(UUID_TEXT_RE, REDACTED).replace(ENCRYPTED_TEXT_RE, REDACTED);
}

function redactValue(key, value) {
  if (SENSITIVE.test(key)) return REDACTED;
  if (typeof value === 'string' && /(^|[^a-z])__Host-/i.test(value)) return REDACTED;
  return scrubSecrets(value);
}

function redact(fields) {
  if (!fields || typeof fields !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(fields)) out[k] = redactValue(k, v);
  return out;
}

function log(level, msg, fields) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...redact(fields) });
  if (level === 'error') process.stderr.write(line + '\n');
  else process.stdout.write(line + '\n');
}

module.exports = { log, redact, REDACTED, scrubSecrets };
