'use strict';
// Secret-redacting structured logger. Values are never printed raw when the
// field name looks credential-like; bodies and headers are never logged.
const REDACTED = '[redacted]';
const SENSITIVE = /(token|password|secret|passwd|pwd|auth|cookie|key|uuid|bearer|session|csrf)/i;

function redactValue(key, value) {
  if (SENSITIVE.test(key)) return REDACTED;
  if (typeof value === 'string' && /(^|[^a-z])__Host-/i.test(value)) return REDACTED;
  return value;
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

module.exports = { log, redact, REDACTED };
