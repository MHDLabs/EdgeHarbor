# Security Review — Phases 6–7 Hardening

Dated 8 Dec 2026. Scope: the whole repository as it stands on `main`
(Phases 1–5 implementation + Phase 6 hardening fixes). Method: code audit
of every route and every state-changing operation, test evidence, and
dependency/license checks. This is a **code and configuration review only:
no live test, no penetration test, no Enzonic deployment, and no real
client was involved**. Findings are numbered; every finding is dispositioned
(fixed / accepted with reason / disputed). The canonical Ponytail review and
audit (English) live in docs/PONYTAIL-REVIEW.md and docs/PONYTAIL-AUDIT.md;
this document is the security-focused record.

## Route inventory (all routes, verified from src/app.js)

| Method | Path | Auth | CSRF | Rate limit | Validation |
|---|---|---|---|---|---|
| GET | `/healthz` | none | n/a | none | none needed (static `ok`) |
| GET | `/readyz` | none | n/a | none | DB ping; 503 when down |
| GET/POST | `/setup` | none (first admin only; 404 after) | pre-auth HMAC token | per-IP, persistent | setup token (constant-time), password ≥12 + confirm |
| GET/POST | `/login` | none | pre-auth HMAC token | per-IP + per-identity, persistent | scrypt verify, dummy-hash anti-enumeration, verify-busy 503 |
| POST | `/logout` | session | session CSRF | none (session already required) | session revocation |
| GET/POST | `/setup-recovery` | none (404 unless recovery token set + admin exists) | pre-auth HMAC token | per-IP, persistent | recovery token (constant-time), password ≥12 + confirm, revokes all sessions |
| GET | `/sub/:token`, `/sub/:token/links\|clash\|singbox` | bearer token (path only) | n/a (read-only GET) | per-IP, persistent (5 failures → lockout) | token format regex, hash lookup + constant-time confirm, state re-derived per request |
| GET | `/portal/:token` | bearer token (path only) | n/a (read-only GET) | per-IP, persistent (same mechanism) | same as subscription; QR is one URI per code |
| GET | `/admin`, `/admin/subscribers`, `/admin/subscribers/new`, `/admin/subscribers/:id`, `/admin/subscribers/:id/edit`, `/admin/endpoints`, `/admin/endpoints/new`, `/admin/endpoints/:id/edit`, `/admin/status`, `/admin/events`, `/admin/backup`, `/admin/password` | session | n/a (GET) | none (session required) | ids numeric + ≥1; pagination clamped; filters allowlisted |
| POST | `/admin/subscribers`, `/admin/subscribers/:id/edit`, `/admin/subscribers/:id/{disable,enable,rotate-uuid,rotate-token,reset-usage,archive,restore}` | session | session CSRF + explicit confirm checkbox | none | name/notes/quota/expiry validation; all writes in transactions with audit rows |
| POST | `/admin/endpoints`, `/admin/endpoints/:id/edit`, `/admin/endpoints/:id/toggle`, `/admin/endpoints/:id/delete` | session | session CSRF (+ confirm for delete) | none | hostname/IP/public-address validation, port fixed 443, duplicate rejection |
| POST | `/admin/status/restart` | session | session CSRF + confirm | none | rebuild only; no raw config/shell |
| POST | `/admin/backup/export` | session | session CSRF + confirm | none | encrypted export; audit row |
| POST | `/admin/backup/restore` | session | session CSRF + confirm | none | multipart, 8 MiB cap, decrypt+validate before any write, one-transaction replace, admin rows never restored |
| POST | `/admin/password` | session | session CSRF | none | current password verified, new ≥12 + confirm, revokes all sessions |
| UPGRADE | `/ws` | none (data plane) | n/a | none | path + transport-enabled + data-plane-available gates; bytes proxied verbatim, never parsed |
| ANY | `/xhttp`, `/xhttp/*` | none (data plane) | n/a | none | transport-enabled + available gates; streaming proxy, 30 s upstream-header timeout, client abort destroys upstream |

No JSON mutation API exists besides the form-compatible setup/login/logout/
recovery endpoints, which all require the pre-auth or session CSRF token in
the body/header. No state change happens on GET anywhere. Unknown routes
are 404; wrong methods are 405 with an `Allow` header.

## Checks performed

1. **Input/trust-boundary validation.** Every admin, subscriber, endpoint,
   backup, portal, and subscription input was traced. Pagination is clamped
   (`parsePageParam`, min 1); multipart parsing rejects missing boundaries
   and multiple files; token formats are regex-checked before hashing;
   endpoint hosts reject schemes/paths/credentials/private addresses;
   subscriber names/notes reject control characters and enforce lengths;
   quota/expiry parsing rejects non-finite and out-of-range values.
   Parameterized queries everywhere; the only interpolated SQL fragment is
   a numeric `OFFSET` computed from a validated integer (events page).
2. **Auth security.** Sessions: fresh 256-bit random token on login (no
   fixation — a pre-set cookie is overwritten), only SHA-256 hashes stored,
   `__Host-` prefix + Secure + HttpOnly + SameSite=Strict in production,
   30-minute idle / 12-hour absolute expiry, idle extension only after
   auth (+ CSRF for POSTs) passes, revocation on logout/password change/
   recovery. CSRF: pre-auth HMAC tokens (purpose-bound, 15-minute TTL) for
   setup/login/recovery; per-session derived HMAC tokens for admin POSTs.
   Pre-auth tokens are fetchable from the public login page, which is
   acceptable here because the submitted secret (password/setup/recovery
   token) is the real protection and an attacker who knows it needs no
   CSRF; session-bound tokens are not fetchable cross-origin. Rate limits
   cover login (IP + identity), setup, recovery, and both token endpoints.
3. **Secret handling.** Grep of the tree: no `console.log` of sensitive
   values; the structured logger redacts credential-named fields and (Phase 6)
   scrubs UUID/`eh1:`/`ehbk1:` patterns from free-form values; error
   responses are generic (`internal error`, `bad request`) with no paths or
   stack traces; no secret appears in a redirect URL (only fixed notice
   keys); audit summaries reference numeric ids only (test-scanned);
   backups contain encrypted UUIDs and token hashes only; generated Xray
   configs are never served over HTTP and their test output is redacted.
4. **DB failure behavior.** `/readyz` returns 503 when the DB ping fails
   (tested with a closed DB); admin pages fail with a generic 500, never
   fake data (tested); multi-write operations run in one transaction with
   the audit row in the same transaction (subscriber/endpoint lifecycle,
   password change, backup restore); migration batches are atomic and
   re-runnable (tested, including a failing-migration atomicity test).
   Foreign keys are enforced on the local libSQL/SQLite engine
   (`PRAGMA foreign_keys = 1`, verified empirically; orphan-usage and
   parent-delete violations fail — tested). Remote sqld FK behavior is
   unverified (residual R-6).
5. **Migration safety.** Append-only numbered files 001–003, never edited
   after application; version row joins the same batch; re-runs are no-ops;
   `INSERT OR IGNORE` seed row in 003 is idempotent. No migration 004 was
   needed in Phase 6.
6. **Memory/request/stream limits.** Control-plane bodies capped at 64 KiB;
   restore uploads capped at 8 MiB (raised from 1 MiB in Phase 6: exports
   had no cap, so a >1 MiB export could never be restored); `/ws` and
   `/xhttp` stream without whole-body buffering (proven locally, including
   a 40-second dribble that survives the 30-second request timeout);
   admin lists paginate (20/page subscribers, 50/page events); the
   dashboard counts in SQL instead of fetching capped rows (Phase 6 fix);
   the poller does one stats query per tick and one transaction per tick;
   Xray stdio is capped at 8 KiB; Xray restarts are bounded (3 attempts).
   The audit table has no pruning policy (finding S-6, accepted).
7. **Process failure.** Xray crash/restart bounds, SIGTERM/SIGKILL
   escalation, epoch guards, and no-orphan shutdown were re-verified by the
   existing lifecycle/crash tests and by `pgrep` checks after every suite
   run in Phase 6 (no orphans). Server shutdown exits 0 on SIGTERM in the
   smoke test (Phase 6 evidence, §Evidence).
8. **Secure headers.** `X-Content-Type-Options: nosniff`,
   `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, restrictive CSP,
   and `Cache-Control: no-store` are set on every `send()` response
   including errors and redirects (tested on health/404/redirect/405).
   HSTS is set only when `PUBLIC_BASE_URL` is https. The portal and the
   one-time token page use a CSP variant that permits their inline copy
   script; all other pages block scripts via `default-src 'none'`.
9. **Backup integrity.** Tamper, wrong-key, wrong-format, and oversized
   backups are rejected before any write (tested, including a >1 MiB
   backup through the HTTP upload); restore is one transaction; admin
   credentials/sessions/rate limits/`xray_state` are never restored
   (tested). Restore validation relies on DB CHECK constraints as a
   backstop for fields the backup validator does not re-check (see S-5).
10. **Accessibility + responsive review.** Every page is `lang="fa"
    dir="rtl"` with a viewport meta tag; labels use `for`/`id`; errors use
    `role="alert"`, notices `role="status"`; tables have headers and
    horizontal scroll wrappers; `:focus-visible` outlines exist; no
    external assets. Phase 6 fixed two concrete issues: checkboxes were
    stretched to full width by the shared `input{width:100%}` rule, and
    the one-time token page shipped a copy script with no copy buttons
    (and a CSP that blocked the script). No keyboard trap or color-only
    meaning was found. A screen-reader pass was not performed (residual).
11. **Dependency/license review.** See docs/DEPENDENCIES.md and NOTICE.md.
    `npm audit` could not run (registry policy block); versions were
    recorded and `ws` 8.23.1 postdates the known 8.17.x fixes. A fresh
    audit is owed before release (finding S-7, open).

## Findings fixed in Phase 6

- **S-1 (Must). Flaky backup tamper test.** Root cause: the test replaced
  one base64 character with the fixed letter `A`; when the original
  character was already `A` (~1 in 64 backups, measured 4/200), the
  "tampered" file was the original valid backup and restore correctly
  returned 303. The coordinator's first-run failure (expected 200, got
  303) matches this mechanism exactly; five full-suite runs and five
  isolated backup runs after the fix are green. Fix: flip a byte in the
  decoded ciphertext and assert the tampered string differs. The
  assertion itself was not weakened. Production code was correct.
- **S-2 (Must). One-time token page: dead copy UI.** The page included
  the copy script but no `data-copy` buttons, and the default CSP blocked
  inline scripts. Fix: copy buttons for token/Base64 link/portal link +
  the portal CSP variant on that response. Regression test asserts the
  CSP header and the buttons.
- **S-3 (Should). Dashboard counts capped at 500 rows.** The dashboard
  counted states from a `LIMIT 500` fetch, so counts would silently stop
  at 500 subscribers. Fix: exact SQL `subscriberStateCounts` with the
  same precedence as `stateFor`, plus the enabled-endpoint count required
  by INTERFACE-SPEC §2.3. The subscriber list's in-memory state filter
  remains a marked shortcut (~50 planned load).
- **S-4 (Should). Restore cap smaller than export size.** The 1 MiB
  restore cap vs an uncapped export meant large-but-valid backups could
  never be restored. Fix: 8 MiB cap with a marked shortcut; a >1 MiB
  backup now restores through HTTP (tested).
- **S-5 (Should). Logger free-form values unscrubbed.** Error messages
  were logged verbatim under the generic `error` key. Fix: UUID and
  `eh1:`/`ehbk1:` scrubbing for all string values (defense in depth;
  callers must still never pass secrets). Backup validation gaps for
  non-secret fields (e.g. `accounting_state` values) are covered by DB
  CHECK constraints inside the restore transaction, which fails closed —
  accepted, no code change.
- **S-6 (Accepted). No audit-table pruning.** `audit_events` grows
  without bound, so very long-lived deployments will see slower event
  pages (still capped at 50/page) and larger backups. Accepted: pruning
  is destructive and needs a product decision; the planned load (~50
  subscribers, one admin) keeps it small. Revisit if backup sizes
  approach the 8 MiB restore cap.
- **S-7 (Open). `npm audit` never ran.** Blocked by sandbox registry
  policy, not by code. The owner or CI must run it before release; see
  docs/DEPENDENCIES.md. Not claimed as clean.
- **S-8 (Should). Rate-limit insert race.** Concurrent first failures
  could both reach the INSERT and surface a constraint error as a 500.
  Fix: catch, re-read, and apply the update branch (tested with a stub
  DB). Residual: the read-modify-write window still allows a lost count
  under heavy concurrency; with one admin and one instance the impact is
  one under-counted attempt, accepted.
- **S-9 (Should). Stale `shortcut:` marker in `src/xray-stats.js`.**
  The marker described a pre-Phase-3 state (upgrade already happened).
  Fix: rewritten with the current limit (one subprocess per call, no
  caching) and trigger.

## Residual risks (not fixed; owner/host decisions)

- **R-1. Ingress-IP rate limiting.** Rate limits key on the peer socket
  address. Behind the Enzonic ingress that address may be the ingress
  itself, making the limit effectively global (one attacker's guesses
  could lock out legitimate users, or one shared IP could exhaust the
  budget). Trusting `X-Forwarded-For` would be worse (spoofable) and is
  correctly refused. The owner must observe the real peer address on
  Deploy and decide whether a trusted-ingress configuration is warranted.
- **R-2. Remote DB semantics unverified.** FK enforcement, batch
  atomicity, interactive-transaction behavior, and idle scale-to-zero
  wake latency on the managed libSQL service are unverified; only the
  local file engine was tested. The 512 MB accounting, binary execution,
  and all HOST-01..15 gates remain open (docs/ACCEPTANCE.md).
- **R-3. 403-vs-404 state oracle.** Inactive subscribers get 403 and
  unknown tokens 404. Distinguishing them requires guessing a 256-bit
  token, so this is accepted as negligible; the portal legitimately
  shows state to the token holder.
- **R-4. Long-lived tunnel timeouts beyond 40 s.** A 40-second dribble
  was proven locally; multi-minute idle tunnels through the real ingress
  (including sleep/wake) are unverified and deferred by the owner.
- **R-5. No screen-reader or real-device accessibility pass.** Labels,
  roles, focus, and small-viewport layout were reviewed in code and HTML
  only.
- **R-6. Single-instance assumptions.** The scrypt semaphore, rate-limit
  rows, and poller state assume the documented one-instance Free target.
  Running more than one instance would weaken the semaphore and the
  poller's single-writer assumptions; the markers say so.

## Evidence (Phase 6, local only)

- Full suite with the re-established Xray fixture (v26.11.9, SHA-256
  verified byte-for-byte against the release `.dgst`): 5 consecutive
  runs, 119/119 pass, 0 fail, 0 skipped, no orphan `xray` processes,
  before the Phase 6 fixes; after the fixes the suite is 128 tests,
  128 pass, 0 fail, 0 skipped (closing run 8 Dec 2026, plus repeated
  backup-isolation runs — see the Phase 6–7 handoff report).
- `npm ci` clean; `node --check` on entry points; startup smoke with a
  temp file DB (`/healthz`, `/readyz`, SIGTERM exit 0); local RSS
  measured under a small proxied load and recorded in
  docs/DEPLOY-ENZONIC.md as LOCAL ONLY.
- No live Enzonic test, deployment, login, or resource modification
  occurred at any point. No secrets, UUIDs, tokens, or passwords appear
  in git history, logs, or this review.
