# Security Policy and Threat Model

Status: required v1 baseline for Enzonic Deploy. Last reviewed 2026-12-07.

Security is a product requirement. Do not trade it away to reduce code size or simplify setup.

## Assets

Administrator password/sessions; subscriber UUIDs and subscription tokens; database credentials; Cloudflare API tokens; durable subscriber/admin records and backups; generated proxy config; local data-plane API if Xray is approved; subscriber usage/expiry records; gateway availability and integrity.

## Trust boundaries

Treat all public requests, paths, bodies, headers, cookies, upgrade requests, bearer URLs, browser requests, endpoint form values, data-plane/API responses, Cloudflare responses, hosting platform behavior, managed database responses, and downloaded release artifacts as untrusted.

The Enzonic public ingress is a trusted TLS termination boundary only to the extent documented and verified. Do not trust forwarded headers or infer client identity from them without an explicit trusted-ingress configuration.

## Hosting and process boundary

- Target Enzonic Deploy Free Server Mode only unless the project owner approves a target change.
- Do not assume root, systemd, Docker, arbitrary package installation, multiple public listeners, or persistent local storage.
- Keep public access behind the Enzonic HTTPS ingress and use only the platform-assigned listener port.
- Store secrets in Enzonic environment variables; never commit them or print them in logs.
- Do not assume child_process or arbitrary binary execution. Xray must pass the host compatibility gate before use.
- Do not attempt to evade host sleep/resource/acceptable-use limits with synthetic traffic or disguised processes.
- The host's proxy/VPN permission must be confirmed specifically for Enzonic Deploy if its public terms do not clearly establish applicability.

## Administrator authentication

- No default password.
- First setup only when no admin exists; require one-time SETUP_TOKEN. The setup route becomes unavailable once an admin exists; the owner must remove SETUP_TOKEN from the deployment environment afterwards (the application cannot invalidate the environment variable itself).
- Password hashes use scrypt or another maintained password KDF with a unique random salt and suitable work factor.
- Never plain SHA-256, fixed salt, plaintext, or reversible password encryption.
- Session tokens are cryptographically random; store only hashes.
- Cookies: HttpOnly, Secure behind HTTPS, SameSite=Strict.
- State-changing requests require CSRF protection.
- Rate-limit sign-in and setup attempts.
- No unauthenticated password reset route.
- Authenticated password change requires the current password and revokes all sessions after a successful update.
- Emergency password recovery must use a mechanism actually available and approved for Enzonic Deploy; do not assume SSH or local CLI access.
- Passwords are at least 12 characters; accept passphrases without arbitrary composition rules.

## Subscriber secrets

- UUIDs generated using cryptographic randomness and encrypted at rest using AES-256-GCM (single `eh1:nonce:tag:data` string from the Phase 1 helper; the plaintext UUID is decrypted only in memory to build Xray configs and subscription profiles).
- Subscription token is independent of UUID, at least 256 bits entropy, and only its SHA-256 hash is stored. The plaintext token is shown exactly once (creation/rotation response) and is never stored, logged, or recoverable afterwards; rotation replaces the hash in the same transaction as its audit event and invalidates old links immediately.
- Subscriber state is derived on every request (archived > disabled > expired > quota-exceeded > active) from the DB row plus current accumulated usage; subscription/portal responses never cache credential decisions.
- Session CSRF tokens for the admin UI are derived per session (HMAC over the stored session token hash, purpose `csrf-session`, keyed from `APP_ENCRYPTION_KEY`); verification compares the stored SHA-256 hash. The derived token is recomputable on authenticated GETs without storing plaintext or writing to the DB, and dies with the session.
- Portal/subscription URLs are bearer secrets.
- Use no-store and strict referrer policy.
- Never log tokens, UUIDs, passwords, cookies, full credential URLs, database credentials, or provider tokens. Audit summaries reference subscribers by numeric id only and contain no secrets.
- Token rotation immediately invalidates old links.
- Never expose the data-plane user list or UUIDs in public APIs. The admin list/detail pages never render UUIDs or tokens; the audit page is redacted by construction.

## Encryption key

APP_ENCRYPTION_KEY is a 32-byte base64 key supplied through Enzonic environment variables and stored separately from the managed database. Never commit, print, expose, or include it in diagnostics. If encrypted records exist and the key is missing/invalid, fail closed; never silently create a replacement. Key rotation requires a documented transactional decrypt/re-encrypt migration. Backups remain sensitive. A backup encryption key is derived using a purpose-specific key derivation mechanism; the root key is never embedded in a backup. A missing or mismatched key fails restore before active data is changed.

Database credentials are secrets, not configuration defaults. Use TLS to Enzonic Databases and the exact connection method provided for the selected engine. Never include a connection URL in logs or diagnostics.

## Backups

Backup files are AES-256-GCM encrypted exports of the durable records (subscribers, usage, endpoints, audit events, poll health) under a purpose-derived key from `APP_ENCRYPTION_KEY` (purpose `backup-v1`); the root key is never embedded in a backup (see docs/DECISIONS.md D-44 for the `ehbk1` envelope). UUIDs remain in encrypted form and tokens remain as hashes inside the backup. Restore decrypts and validates format, shape, and UUID decryptability before changing any active data, then replaces the five record tables in one transaction; administrator, session, rate-limit, and `xray_state` rows are never restored. A tampered file or a key mismatch fails restore with the database unchanged. No backup passphrase is used: the spec requires only the purpose-derived key. Backups remain sensitive — treat a backup file like the database itself.

## Data-plane and process isolation

- Xray is used only if Enzonic permits its pinned executable and child process lifecycle.
- Xray listeners and gRPC API bind to loopback only.
- Never publish the API port or let the browser call it.
- Official pinned Xray release only; verify SHA-256 before execution.
- Child processes use fixed executable paths and argument arrays. No shell command assembled from user input.
- Restrict permissions on runtime files where the host permits it.
- Keep last known-good config if candidate validation fails.
- No raw Xray JSON or arbitrary Xray command interface.
- If the required process isolation cannot be guaranteed in Enzonic Deploy, stop and request a product-owner decision.

## HTTP and browser security

- PUBLIC_BASE_URL is the canonical public origin.
- Never derive subscription URLs from Host, Forwarded, X-Forwarded-Host, or other request-controlled headers.
- Trust proxy headers only from an explicitly trusted ingress; this does not change canonical origin.
- Use parameterized database queries.
- Validate types, sizes, ranges, UUIDs, timestamps, hostnames, ports, and request paths at trust boundaries.
- Escape user-controlled labels when rendered as HTML.
- Set restrictive Content-Security-Policy, X-Content-Type-Options, Referrer-Policy, and frame restrictions.
- No wildcard CORS, secrets in query strings, stack traces or internal paths in public errors.
- Unknown routes return 404.

## Endpoint validation and SSRF

Endpoint records are published into client profiles; they are not arbitrary URLs fetched by the server.
- Accept hostname/IP only: no URL scheme, path, query, fragment, credentials, or whitespace.
- Public port and hostname must match the verified Enzonic ingress configuration. In v1 the port is fixed to 443.
- Require TLS server name; do not disable certificate validation. `sni` defaults to the hostname when TLS is on (explicitly required when the host is an IP); `host_header` defaults to the host.
- Localhost, `.local`/`.localhost` names, and loopback/private/link-local/unspecified addresses are rejected: a published endpoint must be a public ingress address.
- Do not probe a user-provided endpoint.
- Do not fetch arbitrary catalog URLs.
- Endpoint fields cannot alter internal listener or API bind addresses.
- Duplicate names and duplicate (host, port) pairs are rejected.

## Cloudflare connector

- Request least-privilege permission for one Worker script and its secrets.
- Encrypt token at rest, mask after save, never reveal it again.
- Fixed reviewed Worker source only; no arbitrary script upload.
- Worker forwards only approved proxy paths and denies admin/setup/API/portal/subscription paths.
- No DNS, zone, firewall, or unrelated Worker changes.
- Never use it to bypass provider idle, quota, suspension, or acceptable-use rules.

## Privacy and logs

No analytics, telemetry, tracking pixels, remote fonts, or browsing-history collection. Log only operational/security events with secrets redacted. Enzonic's current Free Deploy documentation lists limited log retention; do not rely on platform logs as the sole audit trail. Audit create/disable/rotate/reset/endpoint/provider/backup operations in the durable database without storing secret values.

## Availability and abuse limits

One Server Mode instance; no high-availability claim. The 512 MB memory allowance is shared by the app and any approved data-plane process. Bound request, early-data, stream, and DNS packet sizes. Avoid unbounded buffers. Close malformed/abusive streams. Xray restart behavior is bounded only if child-process support is approved. Public health endpoint reveals no internal diagnostics and does not prove proxy functionality.

## Release blockers

Stop release for public data-plane API; default/plaintext admin credentials; unencrypted UUID/provider/database token; plaintext subscription token; Host-header-controlled public origin; unbounded buffers; shell injection; missing trust-boundary validation; unverified binary; unsupported child-process assumptions; data stored only on ephemeral local disk; stats failure resetting usage/unblocking users; Worker forwarding admin/API/portal; missing Enzonic Deploy policy confirmation where applicable; or any host-limit evasion.
