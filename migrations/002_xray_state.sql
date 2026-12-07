-- 002: Phase 2 last-known-good Xray config (libSQL/SQLite dialect).
-- The database is authoritative for the last config that passed
-- `xray run -test` and started; the temp config file on disk is only a
-- cache. Exactly one row (id = 1). Stats polling/accumulation tables
-- belong to Phase 3 and are deliberately NOT created here.
CREATE TABLE IF NOT EXISTS xray_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  config_json TEXT NOT NULL,
  xray_version TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
