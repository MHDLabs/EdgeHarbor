# CFNew Node

**Status: specification-first planning. Not production-ready.**

CFNew Node is being redesigned as a self-hosted, single-node VLESS gateway and subscription manager. Node.js owns the control plane and web interface. Official Xray-core owns proxy traffic. The first supported transports are VLESS over XHTTP and VLESS over WebSocket, with TLS supplied by trusted deployment ingress.

The current repository is a small legacy VLESS-over-WebSocket prototype. Its custom Node.js VLESS data plane is not the target architecture. No implementation phase should begin until the Phase 0 technical gates pass.

فارسی: [README-fa.md](README-fa.md)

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
| [Decision register](docs/DECISIONS.md) | Locked product choices and pre-code technical gates |
| [Product specification](docs/PROJECT-SPEC.md) | Product scope, options, settings, and non-goals |
| [Architecture](docs/ARCHITECTURE.md) | Runtime design, data flow, storage, Xray, and deployment |
| [Interface specification](docs/INTERFACE-SPEC.md) | Pages, forms, buttons, and their exact behavior |
| [Data model](docs/DATA-MODEL.md) | Logical records, relationships, and transaction boundaries |
| [Security policy](docs/SECURITY.md) | Threat model and security requirements |
| [Roadmap](docs/ROADMAP.md) | Phases, gates, and completion conditions |
| [Acceptance criteria](docs/ACCEPTANCE.md) | Tests required before a feature or release |
| [References](docs/REFERENCES.md) | Upstream technical documentation and license notes |
| [Source attribution](NOTICE.md) | Inherited code and third-party notices |

## Delivery plan

1. **Phase 0 — prove the architecture:** validate Xray installation, both transports behind Node ingress, user statistics, persistence, and host constraints.
2. **Phase 1 — foundation:** process lifecycle, SQLite schema and migrations, first-run setup, administrator authentication, security tests.
3. **Phase 2 — Xray integration:** pinned official Xray binary, generated configuration, loopback API, process supervision, real traffic.
4. **Phase 3 — subscriber lifecycle:** users, credentials, expiry, traffic accounting, quota, disable and revoke.
5. **Phase 4 — subscriptions and portal:** client profiles, token-protected subscriptions, subscriber portal.
6. **Phase 5 — administration UI:** dashboard, user management, endpoints, core status, logs, backup/restore.
7. **Phase 6 — Cloudflare Worker connector:** deploy and manage a fixed, reviewed edge forwarder.
8. **Phase 7 — release hardening:** restore tests, security review, client matrix, operational docs, release checklist.

A phase is not complete because an endpoint returns HTTP 200 or a configuration file can be generated. Its acceptance criteria must pass.

## Product identity

The repository name remains MHDLabs/cfnew-node. The final product brand has not been approved and must not be changed by an agent. The working description is **MHDLabs self-hosted VLESS gateway**.

## License and source

This fork contains inherited CFnew code and data. Keep the existing LICENSE and attribution requirements. See [NOTICE.md](NOTICE.md). Automated rewriting does not erase inherited-source obligations.

## Current limitations

- The current server.js implements a custom VLESS-over-WebSocket path and is not the approved future data plane.
- There is no database, admin login, subscriber lifecycle, quota accounting, admin UI, subscriber portal, Xray process manager, or automated test suite.
- Preferred-address logic is legacy behavior, not automatically part of the future product contract.
- XHTTP ingress must pass the Phase 0 proof before full implementation.
