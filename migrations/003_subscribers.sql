-- 003: Phase 3 subscriber lifecycle, traffic accounting, endpoints, audit.
-- libSQL/SQLite dialect. Timestamps are INTEGER epoch milliseconds.
-- Adaptations from docs/DATA-MODEL.md (recorded in docs/DATA-MODEL.md):
-- uuid_encrypted is ONE eh1:nonce:tag:data string from the Phase 1
-- AES-256-GCM helper, not three separate nonce/tag columns; subscribers
-- gains notes; endpoints gains sort_order and sni/host_header defaults are
-- resolved in code; subscriber_usage last counters are nullable so a manual
-- reset can mark "re-baseline on next sample" (NULL) instead of lying
-- about the last observed counter; accounting_state is the single-row
-- global poll health record.
CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  uuid_encrypted TEXT NOT NULL,
  stats_id TEXT NOT NULL UNIQUE,
  subscription_token_hash TEXT NOT NULL UNIQUE,
  quota_bytes INTEGER,
  expires_at INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1,
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (quota_bytes IS NULL OR quota_bytes >= 0),
  CHECK (length(name) >= 1 AND length(name) <= 100),
  CHECK (length(notes) <= 1000),
  CHECK (enabled IN (0, 1))
);
CREATE TABLE IF NOT EXISTS subscriber_usage (
  subscriber_id INTEGER PRIMARY KEY REFERENCES subscribers (id),
  upload_total_bytes INTEGER NOT NULL DEFAULT 0,
  download_total_bytes INTEGER NOT NULL DEFAULT 0,
  xray_upload_last INTEGER,
  xray_download_last INTEGER,
  last_sample_at INTEGER,
  accounting_state TEXT NOT NULL DEFAULT 'healthy',
  CHECK (upload_total_bytes >= 0),
  CHECK (download_total_bytes >= 0),
  CHECK (xray_upload_last IS NULL OR xray_upload_last >= 0),
  CHECK (xray_download_last IS NULL OR xray_download_last >= 0),
  CHECK (accounting_state IN ('healthy', 'degraded'))
);
CREATE TABLE IF NOT EXISTS endpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 443,
  tls INTEGER NOT NULL DEFAULT 1,
  sni TEXT,
  host_header TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (port = 443),
  CHECK (tls IN (0, 1)),
  CHECK (enabled IN (0, 1)),
  CHECK (length(name) >= 1 AND length(name) <= 60)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_endpoints_host_port ON endpoints (host, port);
CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id INTEGER,
  outcome TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (actor IN ('admin', 'system')),
  CHECK (outcome IN ('success', 'failure')),
  CHECK (length(summary) <= 500)
);
CREATE TABLE IF NOT EXISTS accounting_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_success_at INTEGER,
  last_attempt_at INTEGER,
  updated_at INTEGER NOT NULL,
  CHECK (consecutive_failures >= 0)
);
INSERT OR IGNORE INTO accounting_state (id, consecutive_failures, last_error, last_success_at, last_attempt_at, updated_at) VALUES (1, 0, NULL, NULL, NULL, 0);
