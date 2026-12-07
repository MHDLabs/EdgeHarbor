# Interface and Interaction Specification

Status: product UI contract for v1. Last reviewed 2026-12-07.

The interface is an operator tool, not a marketing site. Keep it small, responsive, accessible, and self-hosted. Version 1 is Persian (fa-IR) with RTL layout. This document defines page purpose and control behavior before implementation.

## 1. Global UI rules

- Separate administrator UI from subscriber portal.
- Administrator pages require an authenticated admin session.
- Subscriber portal requires the independent subscriber bearer token and is read-only.
- No signup, public user directory, billing, payment, sales, chat, bot, or marketing pages.
- No third-party analytics, telemetry, Google fonts, remote icons, remote CSS/JS, or CDN dependency.
- Use semantic HTML, keyboard navigation, visible focus, labels, accessible status text, sufficient contrast, and responsive layouts.
- Destructive or credential-changing actions require a clear confirmation that names the effect.
- Never put a UUID, password, subscription token, Cloudflare token, or session token in visible logs.
- Do not display fake charts, fabricated online counts, speculative device data, or traffic destinations.
- Use clear empty, loading, error, and stale-data states. Do not silently show zero when a query failed.

## 2. Administrator pages

### 2.1 Setup page — /setup

Purpose: create the first and only administrator.

Fields:
- Setup token: required, supplied from the deployment environment.
- Admin password: required, entered by the operator.
- Confirm password: must match.

Actions:
- Create administrator: validates input, creates admin. The setup route
  becomes unavailable (404) once an administrator exists; the owner must
  still remove `SETUP_TOKEN` from the deployment environment afterwards,
  because the application cannot invalidate the environment variable
  itself.
- No reset, invite, or second-admin action.

The page is not available after the first administrator exists. It must not reveal whether a guessed setup token is close to valid.

### 2.2 Login page

Fields:
- Password only.

Actions:
- Sign in: verifies password and creates a secure session.
- No username recovery or email reset route because v1 has one local admin.
- Rate-limit failed attempts and avoid account-state leakage.
- The authenticated administrator can change their password using the current password; a successful change revokes every active session.
- Emergency recovery uses NO local command and NO public unauthenticated reset: the owner sets a new `RECOVERY_TOKEN` in the deployment environment variables and redeploys/restarts, then uses the `POST /setup-recovery` endpoint (protected by that token, rate-limited, and CSRF-protected) to set a new password; a successful recovery revokes every active session. The owner then removes `RECOVERY_TOKEN` from the environment and redeploys. There is no `npm run admin:reset-password` script and no SSH/local-CLI recovery path on Enzonic Deploy.

### 2.3 Dashboard

Purpose: show current operational state at a glance.

Read-only cards:
- Total subscribers.
- Active subscribers.
- Disabled subscribers.
- Expired subscribers.
- Quota-exceeded subscribers.
- Archived subscribers.
- Cumulative uploaded and downloaded traffic.
- Xray process state and installed version.
- Enabled public endpoint count.
- Accounting status: healthy or degraded.
- Recent security-relevant admin events.

Rules:
- Show when the last statistics poll succeeded.
- Clearly label stale or unavailable data.
- No “online users”, device count, connection count, destination sites, or speed claims unless a verified source is later specified.
- No decorative analytics or arbitrary time-range builder in v1.

### 2.4 Subscribers list

Purpose: find and manage subscriber records.

Columns:
- Display name.
- Effective state.
- Upload used.
- Download used.
- Quota or Unlimited.
- Expiry or No expiry.
- Created date.

Controls:
- Search by display name only.
- State filter: All, Active, Disabled, Expired, Quota exceeded, Archived.
- Create subscriber.
- Open detail.

Do not expose UUIDs or subscription tokens in the table. The list is
paginated (20 per page) with the state filter above; dashboard totals are
computed exactly in SQL and are not subject to the page size.

### 2.5 Create/edit subscriber form

Fields:
- Name: required, trimmed, length-limited.
- Quota: optional byte amount with readable unit conversion; empty means unlimited; zero means block new connections.
- Expiry: optional date/time interpreted and stored as UTC; empty means no expiry.
- Enabled: checked by default for new user; operator can disable.

Generated, not editable:
- UUID.
- Subscription token.

Actions:
- Save: validate, persist, synchronize with Xray, audit result.
- Cancel: discard unsaved form.
- Never accept raw UUID, arbitrary Xray email, flow, inbound, or config JSON in the normal create form.

### 2.6 Subscriber detail

Show:
- Name and effective state.
- Upload, download, total used.
- Quota and remaining amount, or Unlimited.
- Expiry or No expiry.
- Created and last-updated timestamps.
- Subscription link state; reveal/copy tokenized URLs only on an explicit protected action.

Subscription and portal URLs are shown exactly once: on the
create-subscriber and rotate-token responses. The detail page shows no
token or URL and explains that a new token must be issued by rotation;
the token itself is never stored and cannot be recovered afterwards.

Actions:
- Edit: change name/quota/expiry/manual enabled flag.
- Disable / Enable: change operator-controlled flag. Show the effective state after applying expiry/quota precedence.
- Rotate UUID: generate a new UUID, replace Xray credential, invalidate old connections; require confirmation.
- Rotate subscription token: issue new token, invalidate old portal and subscription URL immediately; show the new URL once.
- Reset usage: set usage counters to zero and create audit record; require explicit confirmation.
- Archive: disable access and preserve accounting history; require confirmation.
- No hard-delete button in v1 because deletion destroys accounting/audit context.

### 2.7 Endpoints

Purpose: maintain public addresses clients may use to reach the same origin.

List columns:
- Label.
- Address.
- TLS server name.
- Port.
- Enabled state.

Form fields:
- Label.
- Hostname or IP.
- Port, fixed to 443 in v1.
- TLS server name.
- Host header.
- Enabled.

Actions:
- Add, edit, enable/disable, remove.
- Remove requires confirmation because subscriptions generated afterwards will no longer contain that endpoint.
- No test/ping/scan/auto-discovery action.
- Primary PUBLIC_BASE_URL is deployment configuration and is not editable in this page.

### 2.8 Core status

Purpose: report Xray process state and the last useful operational error.

Read-only information:
- Xray version.
- Process state.
- Last successful readiness check.
- Last config validation time.
- Last error, with secrets and internal details redacted.

Actions:
- Restart Xray only if safely implemented and protected by admin session + CSRF.
- No arbitrary command, shell, raw config, or update-to-latest button.
- Version upgrade is an explicit release operation, not a runtime UI control.

### 2.9 Events and logs

Purpose: diagnose the service without collecting subscriber browsing data.

Show:
- Timestamp.
- Event type.
- Outcome.
- Safe, redacted summary.

Filter by event category only if needed by actual volume. No request-body viewer, destination history, raw credential fields, or unrestricted log download in v1.

Implemented filters: event category (allowlisted action list), subscriber
id, and pagination (50 per page).

### 2.10 Backup and restore

Actions:
- Create backup: produces an encrypted export of the durable records held in the selected remote database, plus a version manifest, for download. (Not an "encrypted SQLite backup": production data does not live in a local SQLite file.) The implemented format is defined in docs/DECISIONS.md D-44: an `ehbk1` AES-256-GCM envelope under a purpose-derived key from `APP_ENCRYPTION_KEY`, containing `{format: "edgeharbor-backup", version: 1, data: {subscribers, subscriber_usage, endpoints, audit_events, accounting_state}}`. No passphrase is used.
- Restore backup: accepts an encrypted backup upload, requires explicit confirmation, validates the backup and encryption key, and follows the documented safe restore sequence against the remote database. Restore replaces subscriber/endpoint/usage/audit data in one transaction after validation; administrator credentials are never restored. The admin should download a fresh backup before restoring.
- Backup encryption uses a purpose-derived key from `APP_ENCRYPTION_KEY`; the key is not stored inside the backup.
- No remote/cloud storage target in v1.
- Never overwrite the active DB before validating the backup and encryption key.

### 2.11 Cloudflare connector — Phase 6 only

Fields:
- Account identifier.
- API token, accepted once and stored encrypted.
- Worker name.
- Origin URL/secret as required by the fixed script.

Actions:
- Connect/validate token.
- Deploy/update fixed Worker script.
- View deployment status.
- Disable or delete the managed Worker.
- Disconnect/revoke credentials.

No arbitrary script editor, DNS editor, zone editor, route discovery, or management of unrelated Workers.

## 3. Subscriber portal

Purpose: let a subscriber inspect their own service without an account or app password.

Read-only content:
- Subscriber display name.
- Effective service state.
- Upload/download/total used.
- Remaining quota or Unlimited.
- Expiry or No expiry.
- QR code per VLESS URI (one code per single `vless://` URI; the subscription URL itself is shown as copyable text, not as a QR code — see docs/DECISIONS.md D-45/D-46).
- Supported profile outputs with copy buttons.

Subscription route shapes (implemented, D-46): `GET /sub/:token` returns the Base64 subscription; `/sub/:token/links`, `/sub/:token/clash`, and `/sub/:token/singbox` return the plain URIs, Mihomo YAML, and sing-box JSON respectively. Tokens appear in the path only, never in a query string. No `profile-update-interval` header is emitted.

The portal has no form that changes account, quota, expiry, UUID, server, endpoints, or settings. The bearer token grants read-only access to that subscriber alone.

## 4. Global interaction rules

- A successful save means the DB and required Xray operation have both succeeded or are explicitly marked as pending/degraded. Never show green success before the system confirms.
- Errors must preserve user input where safe and explain the next action without exposing secrets.
- Tokenized URLs are displayed only when required and must be treated as credentials.
- Reset, rotate, archive, remove endpoint, and restore require explicit confirmation.
- All forms validate on the server; browser validation is only a usability aid.
- Every state-changing admin action is authenticated, CSRF-protected, and audited.
- No UI option may exist without a matching documented feature and acceptance test.
