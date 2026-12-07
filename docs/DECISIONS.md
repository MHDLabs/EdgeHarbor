# Decision Register and Pre-Code Gates

Status: product decisions frozen for the planning baseline; technical gates remain open where evidence is required. Last reviewed 2026-12-07.

This register separates decisions already made from facts that must be tested before implementation. An agent must not turn an open gate into an assumption.

## 1. Locked product decisions

| ID | Decision | Status | Reason |
|---|---|---|---|
| D-01 | Single-node, single-instance service | Locked | Keeps operations and persistence small |
| D-02 | One local administrator, multiple subscribers | Locked | No roles, teams, signup, or multi-tenancy |
| D-03 | Node.js control plane; official Xray-core data plane | Locked | Do not implement proxy protocols in application code |
| D-04 | VLESS only | Locked | Avoid protocol sprawl |
| D-05 | XHTTP and WebSocket only | Locked, ingress-gated | Both are Xray transports; full-path proof required |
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
| D-17 | Existing repo name retained; product brand undecided | Locked | No unauthorized rename |

## 2. Compatibility decisions

- sing-box output contains WebSocket only. Its current documented V2Ray transport list does not include XHTTP.
- Mihomo output may contain WebSocket and XHTTP after exact-version validation.
- v2rayN compatibility is determined by the selected core, not the application name alone.
- No client is declared supported until the generated profile imports and carries real traffic with a recorded version.

These statements are based on upstream documentation checked on 2026-12-07. Recheck when Phase 0/4 begins.

## 3. Pre-code technical gates

These items are intentionally unresolved until measured. No product implementation should start before Phase 0 closes them.

### G-01 — Hosting target
Primary candidate: Enzonic Node.js Hosting, not Enzonic Deploy Free Server Mode.
The current Node.js Hosting page advertises an always-on service and Node.js 22. The Deploy Free Server Mode page describes sleeping after 15 minutes without requests. These are separate products.

Before selecting the host, prove:
- official Xray binary can execute in the service environment;
- the service can keep Node and Xray running within its policy;
- its storage is truly durable across restart and redeploy;
- WebSocket upgrades and XHTTP streaming survive its ingress;
- its current product terms permit the intended use.

If any requirement fails, select a different compliant host. Do not add synthetic traffic to prevent sleep.

### G-02 — XHTTP ingress and ALPN
Prove real bidirectional traffic through the exact public ingress, Node streaming proxy, and Xray XHTTP inbound. Record XHTTP mode, ALPN, and client version. If the host buffers or breaks the stream, revise the design before application code.

### G-03 — Xray release
Select an exact official release only after G-01/G-02. Record the version, supported host architectures, release source, SHA-256, config-test result, and API method behavior. Never use floating latest.

### G-04 — SQLite driver
Select the smallest maintained driver that supports the chosen Node 22 runtime and target host. Verify native-binary availability or compilation requirements on the actual host. Do not depend on a release-candidate built-in SQLite API.

### G-05 — Load envelope
Before tuning buffers, limits, and memory, define the expected concurrent sessions and approximate subscriber count. Do not invent capacity claims from a successful localhost test. Benchmark the real host and publish the tested ceiling.

### G-06 — Cloudflare Worker
Before Phase 6, prove required API scopes, script deployment, WebSocket/XHTTP forwarding, origin reachability, and path deny rules in a test account. Worker remains optional if any constraint cannot be met safely.

## 4. Rules for closing a gate

A gate is closed only when:
1. The test environment and exact software versions are recorded.
2. The relevant acceptance test passes.
3. Evidence and limits are documented.
4. If the result changes product behavior, PROJECT-SPEC.md and ARCHITECTURE.md are updated before implementation.

A failed gate is not permission to invent a workaround. It triggers a documented architecture decision and, when needed, a user decision.

## 5. Change control

To add a feature or change a locked decision:
1. Describe the user need and concrete case.
2. Identify security, performance, compatibility, privacy, and maintenance costs.
3. Update this register and the affected product documents.
4. Define acceptance tests.
5. Only then implement the approved change.

Ponytail Full remains mandatory throughout. A scope change is not an excuse for speculative layers or dependencies.
