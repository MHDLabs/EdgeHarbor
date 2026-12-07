# Ponytail Review — EdgeHarbor Phases 1–7

Target: the whole working tree on `main`, from Phase 1 start (commit
`60bb357`, coordinator-verified) through the Phase 6–7 hardening HEAD.
The build directory has no `.git`, so the range is named from
coordinator-verified SHAs and the review read the files, not a diff.
Reviewer read every file in `src/`, `server.js`, `migrations/`, all
`docs/*.md`, `README.md`, `README-fa.md`, `NOTICE.md`, and all tests.
Method: Ponytail Full (upstream commit `ebd8654`, accessed 7 Dec 2026).
This report is in very simple English, as Ponytail requires.

What this change does: EdgeHarbor is a Node.js control plane plus a
supervised official Xray-core data plane. One admin manages subscribers
through Persian RTL pages. Subscribers get VLESS profiles over WS and
XHTTP. The app assumes one Free instance, about 50 subscribers, one
admin, a 10 second stats poll, and 512 MB of memory.

## Must fix

All Must findings below were found in this pass, fixed in this pass, and
re-checked. Zero Must findings are open.

### 1. Backup tamper test can pass a broken restore

What: `test/backup.test.js` replaced one base64 character with the fixed
letter `A`.
Problem: When the original character was already `A` (about 1 in 64
backups, measured 4 in 200), the "tampered" file was the valid original
file. Restore then rightly returned 303. The test failed only sometimes.
Fix: Flip one byte in the decoded ciphertext in `test/backup.test.js:96`
and assert the tampered string differs from the backup. The 200 assertion
was not weakened. Production code was correct.
If we skip it: The test stays flaky. Real tamper rejection stays proven
by the wrong-key case, but the team learns to ignore red runs.

### 2. One-time token page has a copy script but no copy buttons

What: `src/app.js`, function `oneTimeTokenPage`, showed the token and
links as plain text, with the copy script attached.
Problem: The script binds to `[data-copy]` buttons. No such button
existed, so nothing could be copied. The default page CSP also blocked
inline scripts, so the script could not run at all.
Fix: Copy buttons were added for the token, the Base64 link, and the
portal link, and the page is now served with the portal CSP variant
(`src/app.js`, create and rotate-token handlers). A test asserts the CSP
header and the buttons.
If we skip it: The admin must copy long secrets by hand. Hand copying a
256-bit token invites errors.

### 3. Dashboard counts stopped at 500 subscribers

What: `src/app.js`, `handleAdminDashboard`, counted states from a fetch
with `LIMIT 500`.
Problem: With more than 500 subscribers, the dashboard counts would
silently freeze at the fetched rows. Totals would be wrong with no error.
Fix: `subscriberStateCounts` in `src/subscribers.js` counts states in one
SQL query with the same precedence as `stateFor`. The dashboard also
shows the enabled-endpoint count that the interface spec requires.
If we skip it: Wrong totals on a busy deployment, found only by luck.

## Should fix

### 4. Restore cap was smaller than export size

What: Restore uploads were capped at 1 MiB. Exports had no cap.
Problem: A valid backup larger than 1 MiB could be exported but never
restored. The cap made large backups useless.
Fix: The cap is now 8 MiB in `src/app.js` (`RESTORE_LIMIT_BYTES`), with
a marked shortcut. A backup over 1 MiB now restores through HTTP (test
in `test/backup.test.js`).
If we skip it: Large deployments lose their restore path. Accepted
residual: the cap is fixed, not streaming. Upgrade if backups approach
8 MiB.

### 5. Logger printed free-form error text without scrubbing

What: `src/logger.js` redacted only credential-named fields.
Problem: An error message under the generic `error` key could carry a
UUID or an encrypted string into the logs.
Fix: `scrubSecrets` in `src/logger.js` removes UUID-shaped and `eh1:` /
`ehbk1:` strings from all string values. Callers must still never pass
secrets to the logger. Test in `test/hardening.test.js`.
If we skip it: One careless error path can leak a secret into log
retention the team does not control.

### 6. Rate-limit insert race could return 500

What: `src/rate-limit.js`, `recordFailure`, read a row, then inserted.
Problem: Two first failures at the same time could both insert. The
loser got a constraint error and the request got a 500.
Fix: On insert failure, re-read the row and apply the update branch.
Tested with a stub database in `test/hardening.test.js`.
If we skip it: Rare 500s on login under parallel guesses. Accepted
residual: a lost count is still possible in the read-modify-write
window. With one admin and one instance, the impact is one under-counted
attempt.

### 7. Events page built SQL with a number in the string

What: `src/app.js`, `handleAdminEvents`, put `OFFSET ${offset}` in the
SQL text.
Problem: The value was a validated integer, so no injection was
possible. But a reader cannot tell that at a glance, and a later edit
could break the invariant.
Fix: `OFFSET ?` with a bound parameter. Existing events tests still pass.
If we skip it: Nothing breaks today. The risk is a future edit.

### 8. Pre-auth CSRF tokens can be fetched by anyone

What: `src/csrf.js` pre-auth tokens are HMAC tokens with no client
binding. Anyone can GET `/login` and read a valid token.
Problem: An attacker can put a valid token in a cross-site form.
Fix: None. Disposition: accepted. The submitted secret (password, setup
token, recovery token) is the real protection. An attacker who knows
the secret needs no CSRF attack. Session-bound tokens are not fetchable
cross-origin, and SameSite=Strict cookies add a second layer.
If we skip it: Nothing changes. Login CSRF with an unknown password
cannot log anyone in.

### 9. Rate limits use the peer socket address

What: `src/app.js` rate-limit keys use `req.socket.remoteAddress`.
Problem: Behind the Enzonic ingress, that address may be the ingress
itself. The limit would then be global, not per client.
Fix: None. Disposition: accepted, owner decision. Trusting
`X-Forwarded-For` would be worse, because any client can fake it. The
owner must observe the real peer address on Deploy and decide if a
trusted-ingress setting is warranted. See `docs/SECURITY-REVIEW.md` R-1.
If we skip it: One attacker could lock out real users, or one shared
address could spend the whole budget.

### 10. Audit table grows without end

What: `audit_events` has no delete or prune rule.
Problem: Event pages stay capped at 50 rows, but backups grow with the
table forever.
Fix: None. Disposition: accepted. Pruning deletes history and needs a
product decision. At the planned load the table stays small. Revisit if
backups approach the 8 MiB restore cap.
If we skip it: Slow growth, found only after years of use.

### 11. `npm audit` never ran

What: The audit endpoint was blocked by sandbox policy (403).
Problem: No audit result exists. No one can claim the pinned versions
are clean.
Fix: None here. Disposition: open, owner/CI action. Run `npm audit` on
an unrestricted machine or in CI once the workflow file lands, and
record the result in `docs/DEPENDENCIES.md`.
If we skip it: A known bad version could ship unnoticed.

## Nice to have

### 12. Dead CSRF helper

What: `src/csrf.js` exported `issueSessionCsrfToken`. Nothing called it.
Derived tokens replaced it in Phase 5.
Fix: Deleted, with its unused import. The header comment now describes
the derived design.
If we skip it: Dead code misleads the next reader about which token
system is live.

### 13. Stale shortcut marker

What: `src/xray-stats.js` carried a shortcut whose upgrade condition
(Phase 3 sampling) had already happened.
Fix: Rewritten with the current limit (one subprocess per call, no
caching) and trigger.
If we skip it: A reader trusts a marker that describes the past.

### 14. Body reader drains oversized bodies

What: `src/app.js`, `readBodyWithLimit`, keeps reading after the limit
instead of destroying the socket.
Fix: None. Disposition: accepted. The 30 second request timeout bounds
the drain, and destroying the socket would change error handling for
little gain.
If we skip it: A slow client can hold a connection for up to 30 seconds.

### 15. Proxied XHTTP headers can override secure headers

What: `src/app.js`, `handleXhttp`, calls `setSecureHeaders`, then
`writeHead` with upstream headers.
Problem: An upstream header with the same name wins over the secure
header.
Fix: None. Disposition: accepted. Xray sets no CSP, framing, or cache
headers on proxied responses. The case is theoretical for this upstream.
If we skip it: Nothing changes with the current upstream.

### 16. Wrong reason text on refused upgrades

What: `src/app.js`, `refuseUpgrade`, answered 400 with the text
"Service Unavailable".
Fix: Reason text now matches the status code.
If we skip it: Cosmetic only. Clients read the code, not the text.

### 17. Checkboxes stretched full width

What: Shared CSS set `input{width:100%}`, which stretched checkboxes.
Fix: `input[type="checkbox"]{width:auto}` in `src/app.js` (`SHARED_CSS`).
If we skip it: Ugly forms. Labels wrap oddly on small screens.

Verdict: Ship.
Lean: -0 lines possible (7 lines of dead code removed in this pass).
Not checked: live Enzonic behavior (all HOST-01..15 gates); real
Mihomo/sing-box/Xray GUI clients; screen-reader use; tunnels idle for
more than 40 seconds; remote managed-database FK/batch/transaction
behavior; `npm audit` results; multi-instance deployment.
