# Ponytail Audit — EdgeHarbor whole repository

Scope: the whole repository as it stands on `main` after Phases 1–7
(local work only). Auditor read every file in `src/`, `server.js`,
`migrations/`, all `docs/*.md`, `README.md`, `README-fa.md`, `NOTICE.md`,
`LICENSES/`, `package.json`, `package-lock.json`, `.github/workflows/`,
and all tests, and grepped the whole tree for callers of every export.
Method: Ponytail Full audit (upstream commit `ebd8654`, accessed
7 Dec 2026). Very simple English, as Ponytail requires. At most 20
findings: 15 are listed. No finding beyond these met the evidence gate.

What this repo does: EdgeHarbor is a Node.js control plane and a
supervised official Xray-core data plane for personal VLESS access. One
admin manages subscribers. Clients fetch profiles over WS and XHTTP.
Assumed load: one Free instance, about 50 subscribers, one admin, a 10
second stats poll, 512 MB of memory.

## Findings, most important first

### 1. No CI runs anywhere

What: `.github/workflows/ci.yml` exists only in the local tree. Pushing
workflow files through the GitHub connector returns 403.
Problem: No automated run proves `npm ci` + `npm test` + smoke on a
clean machine. Every green claim rests on one sandbox.
Fix: Publish the workflow file through the GitHub web UI (browser
fallback, owner instruction 00:15, 8 Dec 2026), then read the Actions
run. Disposition: open, browser-required item. Never claim CI green
until a run exists.
If we skip it: A machine-specific break ships silently.

### 2. `npm audit` never ran

What: The registry audit endpoint was blocked by sandbox policy.
Problem: See review finding 11. No audit result exists.
Fix: Run `npm audit` on an unrestricted machine or in CI, record the
result in `docs/DEPENDENCIES.md`. Disposition: open, owner/CI action.
If we skip it: A known bad pinned version could ship unnoticed.

### 3. One-instance assumptions sit in three places

What: The scrypt semaphore (`src/auth.js`), the rate-limit rows, and the
poller assume one process on one instance.
Problem: A second instance would weaken the login hash cap and could run
two pollers against one stats API.
Fix: None. Disposition: accepted. The Free target is one instance by
design, and each spot carries a `shortcut:` marker with its trigger.
If we skip it: Fine on the Free target. Dangerous only if the product
ever scales out without revisiting the markers.

### 4. Stats API has no auth, only a loopback bind

What: The Xray StatsService API listens on `127.0.0.1` with no password.
Any local process can query per-user counters.
Problem: On a shared host, another tenant on the same loopback could
read counters.
Fix: None. Disposition: accepted. Loopback-only binding is the control
in the design, and the host is one instance for one owner. Whether the
host shares loopback between tenants is unknown (host gate). Record the
answer at deploy time.
If we skip it: Counter leakage only if host isolation is weaker than
assumed.

### 5. Rate limits may be global behind the ingress

What: See review finding 9. Keys use the peer socket address.
Problem: One ingress address for all clients makes the limit global.
Fix: None. Disposition: accepted, owner decision at deploy time.
If we skip it: Lockouts can hit real users because of one attacker.

### 6. Audit history never shrinks

What: See review finding 10.
Problem: Backups grow with `audit_events` forever.
Fix: None. Disposition: accepted. Needs a product decision before any
deletion.
If we skip it: Slow growth, found only after years.

### 7. Two CSRF systems live side by side

What: Pre-auth HMAC tokens (`src/csrf.js`) and derived session tokens
serve different pages, plus two ways to pass the token (body field or
`x-csrf-token` header).
Problem: A new route can pick the wrong system. The header path also
accepts tokens on JSON posts that have no form.
Fix: None. Disposition: accepted. Both systems are tested, and the
boundary (no session yet vs session) is documented in the file header.
If we skip it: Confusion for the next author, not a live hole today.

### 8. Quota and expiry rules live in two places

What: `src/app.js` parses form strings into bytes/timestamps.
`src/subscribers.js` validates bytes/timestamps again.
Problem: The same rule in two places can drift. Today both reject the
same bad values with the same messages.
Fix: None. Disposition: accepted. The two layers take different input
shapes (form strings vs service values), and merging them would couple
the HTTP layer to the service layer.
If we skip it: Drift risk on the next rule change. Tests cover both
layers.

### 9. Backup validation leans on database CHECKs

What: `src/backup.js` checks shape, hashes, and UUID decryptability,
but not every field (for example `accounting_state` values).
Problem: A crafted backup with a bad value in an unchecked field could
reach the restore transaction.
Fix: None. Disposition: accepted. The restore runs in one transaction,
and the table CHECKs reject bad values, so the database stays unchanged.
The threat needs the encryption key, which only the admin holds.
If we skip it: Fail-closed behavior already covers it.

### 10. Pre-auth CSRF tokens are fetchable

What: See review finding 8.
Problem: An attacker can fetch a valid token from the public login page.
Fix: None. Disposition: accepted. The secret in the form is the real
protection.
If we skip it: No change. Login CSRF without the password cannot log
anyone in.

### 11. No pruning, caching, or retry policy is written down for the poller

What: `src/usage-poller.js` queries once per tick and records failures.
Problem: A reader cannot tell from one place what happens on repeated
stats failures, beyond the degraded flag.
Fix: None. Disposition: accepted. The behavior is tested (failure never
resets usage, never reactivates users) and the dashboard shows the
degraded state.
If we skip it: The next author must read tests to learn the policy.

### 12. Config module knows too many deployment facts

What: `src/config.js` parses ports, keys, transports, poll intervals,
and file paths in one file.
Problem: A change to one variable risks touching the shared error list.
Fix: None. Disposition: accepted. The file is small, fail-fast, and
fully tested. Splitting it would add files without removing risk.
If we skip it: Slightly harder review for the next variable.

### 13. Dashboard reads `package.json` on every request

What: `src/app.js`, `handleAdminDashboard`, calls `require` inside the
handler.
Problem: A reader may think this hits disk per request.
Fix: None. Disposition: accepted. Node caches `require` results, so the
cost is one lookup. Moving it to module scope would save nothing real.
If we skip it: Nothing. Cosmetic.

### 14. Two places describe a degraded sync

What: `syncBanner` (from the last rebuild) and `noticeBanner` (from the
redirect query) can both show sync failure text.
Problem: Two messages can appear for one failure.
Fix: None. Disposition: accepted. Both are honest, and the duplication
is visible, not silent.
If we skip it: A slightly noisy status page after a failed rebuild.

### 15. Dead code removed in this pass; none remains

What: `issueSessionCsrfToken` was dead (see review finding 12). The
auditor grepped every export in the tree. All other exports have a
caller in `src/`, `test/`, or `server.js`, including test-only seams
(`testRawConfig`, `splitStatements`, `getActiveVerifications`).
Problem: None now.
Fix: Done. The dead helper and its import were deleted.
If we skip it: Already fixed. No action left.

Verdict: Healthy for local use; ship only after the owner actions in findings 1 and 2.
Lean: -0 lines, -0 dependencies possible (7 lines of dead code removed in this pass; the two dependencies are both used).
Not checked: live Enzonic behavior (all HOST-01..15 gates); real
Mihomo/sing-box/Xray GUI clients; screen-reader use; tunnels idle for
more than 40 seconds; remote managed-database FK/batch/transaction
behavior; `npm audit` results; multi-instance deployment; the rendered
look of pages in a real browser (HTML and CSS were read, not rendered).
