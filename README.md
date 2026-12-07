# EdgeHarbor

**Status: Phases 3–5 implemented and locally tested (7 Dec 2026), hardening + final validation completed locally (8 Dec 2026): route/state-change audit, flaky-test root-cause fix, dependency/license review, Ponytail review + audit, and an owner-led Enzonic deploy checklist. Nothing has been verified on Enzonic Deploy or with real clients; there is no production proxy claim and no CI run.**

EdgeHarbor is the independent MHDLabs evolution of the original CFnew Node.js project. Its primary goal is to turn that fork into a more capable, reliable, and professionally maintained VLESS gateway and subscription application, with **Enzonic Deploy Free (Hobby) as the first and required deployment target**.

Phase 1 (7 Dec 2026) replaced the inherited custom Node proxy with a Node.js control plane only: platform-aware startup and config validation, remote libSQL persistence with migrations, scrypt password hashing, sessions/CSRF/persistent rate limits, first-run setup and env-var recovery, AES-256-GCM helpers, and `/healthz`/`/readyz`. Phase 2 (7 Dec 2026) added the official Xray-core data plane as LOCAL PROOF ONLY: pinned binary acquisition with `.dgst` SHA-256 verification (v26.11.9, `Xray-linux-64.zip`), validated config generation (loopback-only VLESS inbounds, WS + XHTTP `packet-up`, loopback StatsService API), a supervised lifecycle with config-test-before-activation, DB-persisted last-known-good config, bounded restarts and rollback, Node ingress proxying for `/ws` and `/xhttp` with streaming/backpressure, and per-user stats via `xray api statsquery`. Real traffic was proven locally with the official Xray client binary against a local HTTP target through the Node ingress on both transports. Phases 3–5 (7 Dec 2026) added, locally tested only: subscriber lifecycle with encrypted UUIDs, hashed subscription tokens, exact state precedence, and audit-in-transaction (migration 003); 10-second sampled traffic accounting with delta accumulation, counter-reset handling, and failure-never-resets semantics plus a config-rebuild policy (startup + lifecycle + state-flip, full active set only); token-protected subscription outputs (VLESS URIs, Base64, Mihomo YAML, sing-box WebSocket-only JSON) and a read-only Persian RTL portal with per-URI QR codes; and a server-rendered Persian RTL admin UI (dashboard, subscribers, endpoints, status, audit events, encrypted backup export/restore, password change) with session + CSRF protection on every state-changing POST. The startup rebuild applies the active set when at least one subscriber is active (D-41); with no active subscriber Xray stays stopped. No `dns` object is emitted, and tunnel-level client-abort timing, real Mihomo/sing-box/v2ray client imports, real TLS ingress, and all Enzonic host gates remain unverified; see docs/ARCHITECTURE.md §5.1/§14, docs/DECISIONS.md §7.4–§7.5, and docs/COMPATIBILITY.md. The Cloudflare Worker connector is DEFERRED and is not v1 work. No Enzonic host behavior — port variable, Node version, binary execution, egress, streaming/ALPN, persistence, or policy scope — has been verified; every host gate in docs/DECISIONS.md remains open. Do not describe this repository as a working proxy.

This is not a generic VPS installer or a 3x-ui-style panel intended to assume a complete Linux server. The application must fit the managed web-app runtime, networking, storage, and resource limits of Enzonic Deploy. Existing CFnew behavior and source are the starting point for the product; changes must be deliberate improvements, not an unrelated replacement product.

فارسی: [README-fa.md](README-fa.md)

## Primary platform: Enzonic Deploy

Target console: <https://deploy.enzonic.com/new>

The initial deployment target is **Enzonic Deploy Free, using Server Mode**, not Enzonic's separate Node.js Hosting product, a game server, or an Enzonic VPS.

The current public Deploy documentation describes the following relevant Free-plan characteristics:

- One Server Mode instance with a 512 MB memory allowance.
- Server Mode for applications that listen on a port, including WebSocket servers.
- HTTPS and free Enzonic subdomains, environment variables, build/runtime logs, previews, and rollback.
- 150 GB monthly bandwidth and 3,000 build minutes per month.
- One concurrent build and 30 retained deployments per project.
- The Free Server Mode idle-sleep behavior is documented, but its 15-minute sleep/wake issue is explicitly deferred by the project owner. Do not add synthetic traffic, keep-alive tricks, or policy workarounds.

These limits are a deployment design envelope, not a performance guarantee. Recheck Enzonic's live plan before release.

## Enzonic compatibility rules

- The application must run as one web application in Enzonic Deploy Server Mode and use the listener port assigned by the platform. Never assume root access, systemd, Docker, a VPS, or permission to bind public port 443 directly.
- Public HTTPS/TLS is provided through the platform's ingress. The application must be designed for that ingress; WebSocket upgrade support is documented.
- Enzonic Deploy does not document a persistent local-volume contract. Do not treat the deployment filesystem as durable application storage.
- Enzonic Databases is a separate managed product. Its free plan documents TLS endpoints and engines including libSQL over HTTPS and PostgreSQL. A remote persistent database must be evaluated before selecting the application's storage driver.
- Enzonic's public Deploy documentation does not confirm arbitrary executable-binary execution, Node child-process permissions, raw outbound TCP/UDP behavior, or transparent HTTP streaming/ALPN for XHTTP. These are explicit compatibility gates, not assumptions.
- Official Xray-core remains the selected data-plane direction in the existing plan only if Enzonic can run the pinned executable and its child process safely within the Server Mode environment. If this cannot be verified, stop and request a product-owner decision. Do not silently replace Xray with a custom VLESS implementation in Node.js.
- The platform's exact Node.js runtime version must be confirmed from its current build/runtime output. The existing Node 24+/26 assumptions are not proof that those versions are available in Deploy.

## Product boundaries

- Preserve the identity and useful behavior of the original CFnew fork while improving reliability, security, maintainability, and deployment compatibility.
- One Enzonic Deploy project, one Server Mode instance, one application listener, one administrator, and multiple subscribers in v1.
- VLESS only. WebSocket is the primary transport to validate first. XHTTP remains a desired transport but requires proof that streaming survives Enzonic ingress. UDP DNS on port 53 remains subject to outbound UDP verification.
- Node.js owns the application, management UI, subscription generation, and HTTP ingress. Official Xray-core is the planned proxy data plane, subject to the Enzonic executable/process compatibility gate.
- Subscriber/admin features remain part of the application, but the product is not a general-purpose VPS management panel.
- Do not require durable local SQLite files. Evaluate Enzonic-managed libSQL or PostgreSQL for persistent records.
- Mihomo can be evaluated for WebSocket and XHTTP profiles; sing-box output remains WebSocket-only unless its upstream transport support changes. Exact client support requires real import and traffic tests.
- Cloudflare Worker remains optional future scope and must not be used to bypass Enzonic restrictions or sleep behavior.

## Read the specification before changing code

| Document | Authority |
|---|---|
| [Agent rules](AGENTS.md) | Mandatory workflow and Enzonic-first repository constraints |
| [Decision register](docs/DECISIONS.md) | Locked product choices, host gates, and unresolved evidence |
| [Product specification](docs/PROJECT-SPEC.md) | Product scope and deployment contract |
| [Architecture](docs/ARCHITECTURE.md) | Runtime, ingress, data plane, storage, and host boundaries |
| [Interface specification](docs/INTERFACE-SPEC.md) | Pages, forms, and exact interaction behavior |
| [Data model](docs/DATA-MODEL.md) | Logical records and transaction boundaries |
| [Security policy](docs/SECURITY.md) | Threat model and security requirements |
| [Roadmap](docs/ROADMAP.md) | Ordered work and exit criteria |
| [Acceptance criteria](docs/ACCEPTANCE.md) | Tests required before a feature or release |
| [Enzonic deploy checklist](docs/DEPLOY-ENZONIC.md) | Owner-led deployment steps, environment reference, and post-deploy checks (not executed) |
| [Security review](docs/SECURITY-REVIEW.md) | Phase 6–7 hardening review, 8 Dec 2026 (code review only, no live test) |
| [Dependencies](docs/DEPENDENCIES.md) | Pinned versions, licenses, and vulnerability-review status |
| [Ponytail review](docs/PONYTAIL-REVIEW.md) / [audit](docs/PONYTAIL-AUDIT.md) | Canonical English review + audit, 8 Dec 2026 |
| [References](docs/REFERENCES.md) | Enzonic and upstream technical sources |
| [Source attribution](NOTICE.md) | Inherited code and third-party notices |

## Current status and known gaps

Phase 1 foundation was implemented and locally tested on 7 Dec 2026: the inherited `server.js` custom proxy, `preferred.js` remote catalog polling, and the dummy node were removed, and a Node.js control plane (config validation, remote libSQL migrations, auth/sessions/CSRF/rate limits, setup/recovery, encryption helpers, `/healthz`/`/readyz`) took their place. Phase 2 (7 Dec 2026) added the official Xray-core data plane as local proof only: pinned binary acquisition with `.dgst` verification, validated loopback-only config generation, supervised lifecycle with last-known-good persistence, Node ingress proxying for `/ws` and `/xhttp`, and per-user stats — all proven locally with the official Xray client binary. Phases 3–5 (7 Dec 2026) added, locally tested only: subscriber lifecycle + sampled traffic accounting with rebuild policy, subscription outputs + read-only portal with QR codes, and the Persian RTL admin UI with encrypted backup/restore. The startup rebuild starts Xray only when at least one subscriber is active (D-41). Real Mihomo/sing-box/v2ray client imports, real TLS ingress, and all Enzonic host gates remain unverified, and the Cloudflare Worker connector is deferred.

The main unresolved host gates are executable Xray/child-process support, remote-database behavior from Deploy, outbound TCP/UDP, XHTTP streaming/ALPN, the precise Node runtime version, and Deploy policy scope. None has been verified on Enzonic; no live test, login, or deployment has occurred. Do not present any of them as verified, and do not describe this repository as a working proxy. The owner-led deployment checklist is [docs/DEPLOY-ENZONIC.md](docs/DEPLOY-ENZONIC.md); it has not been executed.

## Product identity and source

Product and repository: **EdgeHarbor** — [MHDLabs/EdgeHarbor](https://github.com/MHDLabs/EdgeHarbor).

EdgeHarbor is derived from the MHDLabs fork of [byJoey/cfnew-node](https://github.com/byJoey/cfnew-node). The inherited CFnew source and data retain their original license obligations. EdgeHarbor-authored contributions are licensed under GPL-3.0-only; the root license does not relicense inherited material. Read [NOTICE.md](NOTICE.md) and [LICENSES/CFNEW-SOURCE-LICENSE.txt](LICENSES/CFNEW-SOURCE-LICENSE.txt) before redistribution.
