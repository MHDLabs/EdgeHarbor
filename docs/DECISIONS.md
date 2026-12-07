# Decision Register and Implementation Risks

Status: Enzonic-first product direction approved; host compatibility evidence is still incomplete. Last reviewed 2026-12-07.

This register distinguishes product decisions from provider capabilities. An Enzonic feature is not considered supported just because it exists on a VPS, in another Enzonic product, or in a local development environment.

## 1. Product and platform decisions

| ID | Decision | Status | Notes |
|---|---|---|---|
| D-01 | Primary target is Enzonic Deploy Free (Hobby), Server Mode | Locked | This is the required first deployment target, not a generic VPS. |
| D-02 | Product is an advanced evolution of the MHDLabs CFnew fork | Locked | Preserve useful inherited behavior; removals require an explicit product reason. |
| D-03 | One Deploy project, one Server Mode instance, one Node application listener | Locked | No cluster, extra public listeners, or VPS process manager. |
| D-04 | One local administrator, multiple subscribers | Locked | No roles, teams, signup, or multi-tenancy. |
| D-05 | Node.js application/control plane; official Xray-core planned as sole proxy data plane | Selected, host-gated | Xray executable and child-process execution must be proven on Enzonic before implementation. |
| D-06 | VLESS only | Locked | Avoid protocol sprawl. |
| D-07 | WebSocket first; XHTTP desired | Partly validated | WebSocket server mode is documented. XHTTP streaming/ALPN through ingress is not. |
| D-08 | DNS UDP on port 53 only | Desired, host-gated | Outbound UDP is not documented; no other UDP is in scope. |
| D-09 | TLS required at trusted public ingress | Locked | Enzonic provides HTTPS for deployed apps; app does not bind public 443 itself. |
| D-10 | Durable remote database | Locked requirement; engine open | Do not assume Deploy local storage persists across deployment. Evaluate Enzonic libSQL or PostgreSQL. |
| D-11 | Vanilla HTML/CSS/JavaScript served by Node; same-origin JSON API | Locked | No frontend framework, bundler, or remote UI dependency in v1. |
| D-12 | Separate subscriber UUID and subscription token | Locked | Connection credential and portal credential are different secrets. |
| D-13 | Token-protected read-only subscriber portal | Locked | No subscriber account management surface. |
| D-14 | Sampled traffic accounting every 10 seconds | Conditional | Requires Xray stats API and stable database updates on the selected host. |
| D-15 | Lifetime usage; manual reset only | Locked | No recurring quota scheduler. |
| D-16 | Manual endpoint management | Locked | No scanner, discovery, or external catalog crawler. |
| D-17 | Optional fixed Cloudflare Worker forwarder in later phase | Optional | Worker is not a proxy core or control plane and must not evade host policy. |
| D-18 | No payments, Telegram automation, multi-server, extra protocols, or unverified device limits | Locked non-goals | Protects first-release scope. |
| D-19 | Persian (fa-IR), RTL interface for v1 | Locked | Matches the initial operator and subscriber experience. |
| D-20 | Node runtime version | Open | Confirm exact Node version used by Enzonic Deploy; do not assume Node 24 or 26. |
| D-21 | Initial planning load of 50 subscribers and 10 concurrent sessions | Sizing assumption only | Must be benchmarked within 512 MB; not a hard limit or capacity claim. |
| D-22 | Admin password change revokes all sessions; emergency reset is local-only | Needs adaptation | Local CLI recovery may not exist on Deploy; do not assume shell/CLI access. Revisit recovery design for platform environment. |
| D-23 | Encrypted manual backup/restore | Locked goal; mechanism open | Must work with the selected remote DB and available Deploy interface. |
| D-24 | Enzonic Free idle sleep after 15 minutes | Explicitly deferred | Do not add keep-alive tricks or synthetic traffic. Revisit later. |

## 2. Database decision

The prior local SQLite / better-sqlite3 plan is not a valid persistence assumption for Enzonic Deploy because public Deploy documentation does not document a durable local volume.

Current Enzonic Databases documentation lists managed libSQL over HTTPS and PostgreSQL with TLS endpoints. The preferred option to evaluate first is libSQL because it is the closest managed fit to the existing SQLite logical model. PostgreSQL remains the alternative if the remote libSQL client or transaction model is unsuitable.

No engine or client has been finally selected. better-sqlite3 is a local SQLite driver and must not be treated as a remote libSQL driver. Select the DB engine and exact client before implementing persistent data access.

## 3. Host compatibility gates

### R-01 — Xray executable and process model

Enzonic Deploy documents Node/Express servers and Server Mode, but its public documentation does not confirm arbitrary executable binaries, Node child_process permissions, or a supported multi-process supervision model. Verify the pinned official Xray binary can be included, executed, supervised, and shut down within one Server Mode instance. If not, stop and ask the project owner. Do not silently implement VLESS in Node or change the hosting target.

### R-02 — Memory budget

The Free Server Mode allowance is 512 MB for the instance. Node, Xray (if approved), database clients, in-memory requests, and concurrent streams share this budget. Do not retain the old 50-subscriber / 10-session figure as a capacity promise. Benchmark before making any sizing claim.

### R-03 — Outbound TCP and UDP

The app needs the network behavior required by its approved data plane. Deploy documents public web ingress and server mode; unrestricted outbound raw TCP and UDP sockets are not specified. Verify destination TCP and UDP DNS separately. Do not infer egress capability from the separate Enzonic VPS or Node.js Hosting products.

### R-04 — WebSocket and XHTTP ingress

Enzonic explicitly lists WebSocket servers as a Server Mode use case. Test WebSocket upgrade and real bidirectional traffic. XHTTP needs HTTP streaming, cancellation, backpressure, and potentially specific ALPN behavior; these are not guaranteed by the public Deploy docs. If the ingress buffers or changes semantics, stop and present evidence before changing the transport design.

### R-05 — Persistent storage

Deploy provides immutable deployments and rollback but does not publish a persistent application-volume contract. Use a managed remote database. Evaluate Enzonic libSQL over HTTPS or PostgreSQL. Recheck free database limits, TLS requirements, connection pool behavior, one-day backup retention, and five-minute idle scale-to-zero behavior.

### R-06 — Node runtime and native dependencies

Enzonic's public Deploy pages do not publish a definitive Node runtime support matrix for this app. A sample deployment shows Node 22 functions, which does not prove what Server Mode uses. Confirm the exact runtime. The current package engine requirement (>=24) and better-sqlite3 native dependency may need a separately authorized metadata/dependency change; do not assume they work.

### R-07 — Host policy

The current public Enzonic Terms page includes a statement that proxy/VPN/tunnel software such as Xray or V2Ray is allowed on Enzonic servers when not used maliciously. However, the page describes Enzonic game-server hosting and does not clearly establish whether the same statement specifically governs Enzonic Deploy. Confirm that the Deploy service permits this application before production release. Never use it for attacks, port scanning, spam, DDoS, hiding abuse, or evading restrictions.

### R-08 — Sleep behavior

Free Server Mode sleeps after 15 minutes without requests. This issue is explicitly deferred by the project owner. Do not add synthetic traffic, bots, artificial keep-alives, or other workarounds. The separate Enzonic Databases free tier also scales to zero after five minutes without connections; its impact is deferred for later evaluation.

### R-09 — Host region and service limits

Current Enzonic public docs say Deploy and Databases are running in the United States, with Europe and Asia listed as coming soon. This may change. Record the actual deployment region and current quota at acceptance time.

## 4. Client compatibility decisions

- sing-box output contains WebSocket only. Its current documented V2Ray transport list does not include XHTTP.
- Mihomo XHTTP output remains conditional on actual Enzonic streaming support and exact client-version testing.
- v2rayN compatibility is determined by the selected core, not the application name alone.
- No client is declared supported until the generated profile imports and carries real traffic with a recorded version.

## 5. Evidence and validation

- Documentation establishes only what the provider explicitly publishes.
- A local test does not prove Enzonic process, network, streaming, or persistence behavior.
- Provider capabilities that are undocumented remain unverified until a user-authorized host test or written provider confirmation proves them.
- Do not claim real-host, real-client, persistence-after-redeploy, or end-to-end compatibility from documentation alone.
- The project owner performs final real-world acceptance and records exact environment/software versions, results, limitations, and failures.

## 6. Change control

To add a feature or change a locked decision:
1. Describe the user need and concrete case.
2. Identify security, performance, compatibility, privacy, host-policy, and maintenance costs.
3. Update this register and the affected product documents.
4. Define acceptance tests.
5. Obtain explicit product-owner approval before implementation.

Ponytail Full remains mandatory throughout. A scope change is not an excuse for speculative layers or dependencies.
