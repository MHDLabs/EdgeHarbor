# Decision Register and Implementation Risks

Status: product decisions frozen for the planning baseline. Implementation risks are tracked in relevant phases; real-world acceptance is owner-led in Phase 7. Last reviewed 2026-12-07.

This register separates locked product decisions from technical risks that still need evidence. The standalone pre-implementation Phase 0 is intentionally removed: implementation may proceed, while deployment-specific evidence is collected during implementation and final owner-led acceptance. An agent must not turn an unverified assumption into a fact.

## 1. Locked product decisions

| ID | Decision | Status | Reason |
|---|---|---|---|
| D-01 | Single-node, single-instance service | Locked | Keeps operations and persistence small |
| D-02 | One local administrator, multiple subscribers | Locked | No roles, teams, signup, or multi-tenancy |
| D-03 | Node.js control plane; official Xray-core data plane | Locked | Do not implement proxy protocols in application code |
| D-04 | VLESS only | Locked | Avoid protocol sprawl |
| D-05 | XHTTP and WebSocket only | Locked; end-to-end validation in Phase 7 | Both are Xray transports; ingress behavior must be validated on the selected host |
| D-06 | UDP DNS port 53 only | Locked | Other UDP is rejected |
| D-07 | TLS required at trusted public ingress | Locked | No public plaintext client transport |
| D-08 | Persistent SQLite, one writer | Locked | Fits a single-instance host |
| D-09 | Vanilla HTML/CSS/JavaScript served by Node; same-origin JSON API | Locked | No frontend framework, bundler, or remote UI dependency in v1 |
| D-10 | Separate subscriber UUID and subscription token | Locked | Connection credential and portal credential are different secrets |
| D-11 | Token-protected read-only subscriber portal | Locked | No subscriber account management surface |
| D-12 | Sampled traffic accounting every 10 seconds | Locked with stated accuracy limit | No claim of exact hard quota |
| D-13 | Lifetime usage; manual reset only | Locked | No recurring quota scheduler |
| D-14 | Manual endpoint management | Locked | No scanner, discovery, or external catalog crawler |
| D-15 | Optional fixed Cloudflare Worker forwarder in Phase 6 | Locked as optional scope | Worker is not a proxy core or control plane |
| D-16 | No payments, Telegram automation, multi-server, extra protocols, or unverified device limits | Locked non-goals | Protects first-release scope |
| D-17 | Product and repository name: EdgeHarbor | Locked | Repository renamed to MHDLabs/EdgeHarbor |
| D-18 | Node.js 26.x primary; Node.js 24.x minimum compatibility | Locked | Current maintained LTS baseline |
| D-19 | Linux reference environment with durable storage and streaming HTTPS ingress | Locked as baseline; provider-specific support remains unverified | Keep application host-neutral without pretending every host is compatible |
| D-20 | Planning load: 50 subscribers and 10 concurrent sessions | Locked as a sizing assumption, not a hard limit | Provides a concrete initial test envelope without promising capacity |
| D-21 | Persian (fa-IR), RTL interface for v1 | Locked | Matches the initial operator and subscriber experience |
| D-22 | Optional one-time import of the legacy UUID as the first subscriber | Locked | Preserves a migration path without importing unverifiable old usage |
| D-23 | Admin password change revokes all sessions; emergency reset is local-only | Locked | No public password-recovery attack surface |
| D-24 | Manual encrypted backup download/upload; no cloud destination | Locked | Keeps backup handling operator-controlled |
| D-25 | better-sqlite3 13.2.0 as the SQLite driver | Locked for Phase 1 | Maintained driver with transaction support and Node 24/26 compatibility |

## 2. Compatibility decisions

- sing-box output contains WebSocket only. Its current documented V2Ray transport list does not include XHTTP.
- Mihomo output may contain WebSocket and XHTTP after exact-version validation.
- v2rayN compatibility is determined by the selected core, not the application name alone.
- No client is declared supported until the generated profile imports and carries real traffic with a recorded version.

These statements are based on upstream documentation checked on 2026-12-07. Recheck during Phase 4 and confirm with exact client versions during Phase 7.

## 3. Implementation risks and evidence

These risks do not create a separate pre-coding phase. Resolve implementation-specific choices in the phase where they are needed, and record deployment/client evidence during Phase 7.

### R-01 — Hosting target
Enzonic Node.js Hosting and Enzonic Deploy are separate products. Do not assume their storage, runtime, idle behavior, or terms are interchangeable. Before production use, the project owner must verify that the selected host permits the service, can execute the pinned Xray binary, provides durable storage, and supports the required ingress. Do not add synthetic traffic to prevent sleep.

### R-02 — XHTTP ingress and ALPN
The implementation must use a streaming HTTP path separate from WebSocket upgrades. The project owner validates real bidirectional traffic through the selected public ingress, Node streaming proxy, and Xray XHTTP inbound in Phase 7. Record XHTTP mode, ALPN, host, and client version. If ingress buffers or breaks the stream, revise the design; do not implement a custom XHTTP protocol.

### R-03 — Xray release
Select and pin an exact official release during Phase 2. Record version, supported host architectures, release source, SHA-256, config-test result, and API method behavior. Never use floating latest.

### R-04 — SQLite driver
Select the smallest maintained driver during Phase 1 that supports the chosen Node LTS and target host. Verify native-binary availability or compilation requirements. Do not depend on a release-candidate built-in SQLite API.

### R-05 — Load envelope
The initial planning target is 50 subscriber records and 10 concurrent sessions. This is not a hard product cap or a performance claim. Benchmark the selected deployment and publish only the measured ceiling during final validation.

### R-06 — Cloudflare Worker
Before implementing Phase 6, verify required API scopes, script deployment, WebSocket/XHTTP forwarding, origin reachability, and path-deny rules in a test account. Worker remains optional if any constraint cannot be met safely.

## 4. Evidence and validation

- Unit and integration tests belong to the implementation phase that introduces the behavior.
- Do not claim real-host, real-client, persistence-after-redeploy, or end-to-end compatibility from local tests or documentation alone.
- The project owner performs final real-world acceptance in Phase 7 and records exact environment/software versions, results, limitations, and failures.
- A failed final test is not permission to invent a workaround. It triggers a documented architecture decision and, when needed, a user decision.

## 5. Change control

To add a feature or change a locked decision:
1. Describe the user need and concrete case.
2. Identify security, performance, compatibility, privacy, and maintenance costs.
3. Update this register and the affected product documents.
4. Define acceptance tests.
5. Only then implement the approved change.

Ponytail Full remains mandatory throughout. A scope change is not an excuse for speculative layers or dependencies.
