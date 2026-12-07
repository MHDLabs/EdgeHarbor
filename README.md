# EdgeHarbor

**Status: implementation in progress. Not production-ready.**

EdgeHarbor is a self-hosted, single-node VLESS gateway and subscription manager. Node.js owns the control plane and web interface. Official Xray-core owns proxy traffic. The first supported transports are VLESS over XHTTP and VLESS over WebSocket, with TLS supplied by trusted deployment ingress.

The inherited CFnew prototype is archived under `legacy/` and is not the active application. The new EdgeHarbor entry point is being implemented around the approved Node.js control plane and official Xray data plane. Real deployment and client traffic validation are reserved for the final user-led acceptance stage.

فارسی: [README-fa.md](README-fa.md)

## Runtime and initial sizing

- Linux is the reference deployment environment.
- Node.js 26.x is the primary runtime; Node.js 24.x is the minimum compatibility line.
- SQLite uses better-sqlite3 13.2.0.
- Initial planning envelope: 50 subscribers and 10 concurrent sessions. This is not a hard limit or a capacity claim.
- The admin and subscriber interfaces are Persian (fa-IR) and RTL.

## Product boundaries

- One deployment, one host, one administrator, multiple subscribers.
- VLESS only. XHTTP and WebSocket only. UDP DNS on port 53 only; other UDP is out of scope.
- Xray-core is the only proxy data plane. Node.js does not implement VLESS, XHTTP, or TCP tunnelling.
- SQLite on persistent storage.
- Mihomo can receive XHTTP and WebSocket profiles. sing-box receives WebSocket profiles only; its documented V2Ray transports do not currently list XHTTP.
- Cloudflare Worker is a later optional HTTP/WebSocket forwarder. It is not an Xray server and does not replace the origin.

## Read the specification before changing code

| Document | Authority |
|---|---|
| [Agent rules](AGENTS.md) | Mandatory Ponytail workflow and repository constraints |
| [Decision register](docs/DECISIONS.md) | Locked product choices and implementation risks |
| [Product specification](docs/PROJECT-SPEC.md) | Product scope, options, settings, and non-goals |
| [Architecture](docs/ARCHITECTURE.md) | Runtime design, data flow, storage, Xray, and deployment |
| [Interface specification](docs/INTERFACE-SPEC.md) | Pages, forms, buttons, and their exact behavior |
| [Data model](docs/DATA-MODEL.md) | Logical records, relationships, and transaction boundaries |
| [Security policy](docs/SECURITY.md) | Threat model and security requirements |
| [Roadmap](docs/ROADMAP.md) | Implementation phases and completion conditions |
| [Acceptance criteria](docs/ACCEPTANCE.md) | Tests required before a feature or release |
| [References](docs/REFERENCES.md) | Upstream technical documentation and license notes |
| [Source attribution](NOTICE.md) | Inherited code and third-party notices |

## Delivery plan

1. **Phase 1 — foundation:** process lifecycle, SQLite schema and migrations, first-run setup, administrator authentication, security tests.
2. **Phase 2 — Xray integration:** pinned official Xray binary, generated configuration, loopback API, process supervision, transport ingress implementation.
3. **Phase 3 — subscriber lifecycle:** users, credentials, expiry, traffic accounting, quota, disable and revoke.
4. **Phase 4 — subscriptions and portal:** client profiles, token-protected subscriptions, subscriber portal.
5. **Phase 5 — administration UI:** dashboard, user management, endpoints, core status, logs, backup/restore.
6. **Phase 6 — Cloudflare Worker connector:** deploy and manage a fixed, reviewed edge forwarder.
7. **Phase 7 — user-led end-to-end validation and release hardening:** real deployment, client traffic, persistence, recovery, security and compatibility acceptance.

A phase is not complete because an endpoint returns HTTP 200 or a configuration file can be generated. Its acceptance criteria must pass. Real-world deployment and client traffic tests are performed by the project owner at the end, using [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md).

## Product identity

The product and repository are named **EdgeHarbor**. Repository: [MHDLabs/EdgeHarbor](https://github.com/MHDLabs/EdgeHarbor).

Tagline: **A self-hosted gateway, under your control.**

## License and source

EdgeHarbor's original project contributions are licensed under **GNU GPL v3.0 only**. The initial fork also contains inherited CFnew code and data that retain their original source-license terms. The GPL notice does not relicense third-party or inherited material. Read [NOTICE.md](NOTICE.md) and [LICENSES/CFNEW-SOURCE-LICENSE.txt](LICENSES/CFNEW-SOURCE-LICENSE.txt) before redistribution or creating derivative works.

## Current limitations

- The current server.js implements an inherited custom VLESS-over-WebSocket path and is not the approved future data plane.
- There is no database, admin login, subscriber lifecycle, quota accounting, admin UI, subscriber portal, Xray process manager, or automated test suite.
- Preferred-address logic is legacy behavior, not automatically part of the future product contract.
- XHTTP streaming, host compatibility, persistence and actual client interoperability remain unverified until final user-led acceptance.
