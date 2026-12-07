# EdgeHarbor

**Status: planning and specification review. No implementation phase has started.**

EdgeHarbor is the independent MHDLabs evolution of the original CFnew Node.js project. Its primary goal is to turn that fork into a more capable, reliable, and professionally maintained VLESS gateway and subscription application, with **Enzonic Deploy Free (Hobby) as the first and required deployment target**.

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
| [References](docs/REFERENCES.md) | Enzonic and upstream technical sources |
| [Source attribution](NOTICE.md) | Inherited code and third-party notices |

## Current status and known gaps

No implementation phase has started. The existing root `server.js` is inherited CFnew code and is not proof that the planned Xray-based architecture runs on Enzonic Deploy. The current repository metadata and parts of the old planning baseline still contain VPS/Linux, local SQLite, and Node 24+ assumptions; those must be reconciled only after Enzonic compatibility has been established.

The main unresolved host gates are executable Xray/child-process support, persistent database selection, outbound TCP/UDP, XHTTP streaming/ALPN, and the precise Node runtime version. Do not present any of them as verified.

## Product identity and source

Product and repository: **EdgeHarbor** — [MHDLabs/EdgeHarbor](https://github.com/MHDLabs/EdgeHarbor).

EdgeHarbor is derived from the MHDLabs fork of [byJoey/cfnew-node](https://github.com/byJoey/cfnew-node). The inherited CFnew source and data retain their original license obligations. EdgeHarbor-authored contributions are licensed under GPL-3.0-only; the root license does not relicense inherited material. Read [NOTICE.md](NOTICE.md) and [LICENSES/CFNEW-SOURCE-LICENSE.txt](LICENSES/CFNEW-SOURCE-LICENSE.txt) before redistribution.
