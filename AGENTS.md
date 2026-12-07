# Repository Agent Contract

Ponytail by Dietrich Gebert is mandatory for every coding task.
Canonical project: https://github.com/DietrichGebert/ponytail
Canonical compact rules: https://github.com/DietrichGebert/ponytail/blob/main/AGENTS.md
Full skill: https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail/SKILL.md
Review: https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-review/SKILL.md
Audit: https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-audit/SKILL.md
Reviewed upstream package version on 2026-12-07: 5.3.3.

Default mode is Full. Lite or Ultra require an explicit user request. If the coding host supports skills, install and use the official Ponytail skill. Do not silently substitute another methodology.

## Product mission — read first

EdgeHarbor is the independent MHDLabs evolution of the original CFnew Node.js fork. The primary product goal is a more capable, reliable, and professionally maintained version of that project, with **Enzonic Deploy Free (Hobby) as the first and required deployment target**.

This is not a generic VPS installer, a Linux server control panel, or a 3x-ui replacement designed around root access and complete server ownership. Do not redesign the product into one. Keep the existing fork's identity and useful behavior as the starting point; any removal or replacement of inherited behavior must be explicit in the product specification.

Primary deployment console: https://deploy.enzonic.com/new

## Before editing

1. Read the task and affected code.
2. Trace callers, data flows, tests, fixtures, configuration, exports, and user-visible behavior.
3. Identify data-loss, exposure, compatibility, persistence, host-policy, and resource risks.
4. Define the smallest complete scope before writing code.
5. The project owner has prohibited code writing without explicit permission. A request to review, plan, document, approve architecture, or prepare a prompt is not permission to write or modify application code. Documentation-only changes are allowed when requested.

> Dated note (7 Dec 2026): the owner authorized the EdgeHarbor mission on MHDLabs/EdgeHarbor `main` (Persian confirmation 21:04 Tehran 7 Dec 2026, naming the EdgeHarbor workspace and the execution-risk warning), and the mission coordinator confirmed that authorization supersedes this item 5 FOR THIS MISSION ONLY (recorded in docs/DECISIONS.md D-30). The prohibition above is NOT removed and still applies to all other work. The mission authorization does not cover deploying to Enzonic, live Enzonic tests, Cloudflare work, synthetic traffic, or quota/AUP evasion.

## Smallest complete change

- First ask whether the feature needs to exist.
- Reuse the repository's existing patterns and helpers.
- Prefer platform and standard-library capabilities.
- Reuse installed dependencies; do not add one for a few lines.
- Avoid speculative abstractions, wrappers, flags, config, boilerplate, and future-proofing.
- Finish every affected caller, test, fixture, and configuration update.
- Fix bugs at the shared root cause, after checking every caller.
- Preserve validation and error handling when moving or merging code.
- Prefer the correct edge-case behavior when solutions are similarly small.
- Every non-trivial branch, loop, parser, security path, data write, and new script needs one meaningful test or assert-based check.
- Mark a deliberate shortcut with: shortcut: <limit>, <when to upgrade>.

Never cut trust-boundary validation, data-loss protection, security, accessibility, or an explicit user requirement. Ponytail means smallest complete correct change, not minimum lines at any cost.

## Product contract

Read these files before implementation:
- docs/DECISIONS.md
- docs/PROJECT-SPEC.md
- docs/ARCHITECTURE.md
- docs/INTERFACE-SPEC.md
- docs/DATA-MODEL.md
- docs/SECURITY.md
- docs/ROADMAP.md
- docs/ACCEPTANCE.md

Read docs/REFERENCES.md for Enzonic, Xray, clients, Cloudflare, hosting, or source questions.

These files define the product. Do not add features merely because an upstream panel or dependency has them.

## Enzonic Deploy is the primary runtime contract

The target is Enzonic Deploy Free (Hobby), in Server Mode. The separate Enzonic Node.js Hosting product, Enzonic game hosting, and Enzonic VPS products are not substitutes for this target.

Verified from current public Deploy documentation:
- Server Mode exists for applications listening on a port, including WebSocket servers.
- Free Server Mode: one instance and 512 MB memory.
- HTTPS, environment variables, build/runtime logs, previews, and rollback are included.
- The current published Free limit includes 150 GB monthly bandwidth and 3,000 build minutes per month.
- Free Server Mode sleeps after 15 minutes without requests. The project owner has explicitly deferred this issue. Do not implement keep-alive tricks, synthetic requests, or any mechanism to evade the host's sleep/usage rules.

Do not assume:
- Root or sudo access, Linux package installation, systemd, Docker, a VPS, or multiple public listeners.
- Direct public TCP/UDP inbound ports or binding the app to public port 443.
- Persistent local disk across deployments.
- Permission to run arbitrary executables, use Node child_process, or supervise a second process.
- Unrestricted outbound TCP or UDP sockets.
- That an HTTP streaming request or a particular HTTP/2/ALPN mode passes through the ingress unchanged.
- That Node 24.x or 26.x is available. Confirm the actual runtime from a real Deploy build/runtime result before pinning it.

The application must use the port assigned by the platform and terminate public TLS at the platform ingress. Confirm the exact runtime port variable and bind behavior from current Enzonic documentation/build output; do not guess.

## Non-negotiable technical gates

- One Enzonic Deploy Server Mode instance and one public application listener for v1.
- WebSocket is the first transport to validate through public HTTPS ingress.
- XHTTP remains conditional on verified streaming, cancellation, backpressure, and ALPN behavior.
- Official Xray-core remains the planned sole proxy data plane only if Enzonic permits its pinned executable and child process, required files, and resource use. If this cannot be verified, stop and request an explicit product-owner decision. Never silently implement custom VLESS/XHTTP/TCP proxy logic in Node as a workaround.
- No public data-plane listener separate from the Enzonic web ingress unless the provider explicitly documents and the owner approves it.
- Do not assume raw outbound TCP or UDP works. Test required destination TCP and DNS UDP behavior on the actual target before treating them as supported.
- Do not use the deployment filesystem as the authoritative database. Enzonic Deploy does not currently document a persistent local-volume contract. Evaluate Enzonic Databases (libSQL over HTTPS or PostgreSQL) or another explicitly approved durable store.
- Do not assume better-sqlite3 can connect to a remote libSQL service. The current database driver choice must be reconciled with the selected managed database before implementation.
- No high-availability, multi-instance, cluster, or load-balancing claims on the Free target.
- Keep secrets in Enzonic environment variables. Never commit secrets or expose them in logs.
- The host's acceptable-use rules and whether their proxy/VPN allowance applies specifically to Enzonic Deploy must be checked before release.
- Never generate synthetic traffic to evade host idle, quota, suspension, or acceptable-use rules.

## Existing product invariants

- One administrator, multiple subscribers; no roles, teams, signup, or multi-tenancy in v1.
- VLESS only.
- Node.js is the application/control plane. It must not become an unreviewed custom proxy data plane.
- TLS is required at trusted public ingress.
- Each subscriber has an independent UUID and separate random subscription token.
- PUBLIC_BASE_URL is the canonical public origin. Never derive it from request Host headers.
- Quota sampling, expiry precedence, manual reset, and the known quota overshoot caveat are defined in docs/PROJECT-SPEC.md.
- The v1 interface is Persian (fa-IR) and RTL.
- Cloudflare Worker is optional future scope and is not another proxy core.

## Prohibited unless the product spec is changed first

- VMess, Trojan, Shadowsocks, SOCKS, WireGuard, REALITY, Vision, gRPC transport, arbitrary UDP.
- Multi-node, cluster, load balancing, multi-tenant SaaS, multiple admins, roles, user registration, public admin APIs.
- Payments, billing, sales features, Telegram bots, chat automation.
- IP scanners, latency scans, endpoint discovery, arbitrary remote catalog polling.
- Device/concurrent connection limits without a proven enforcement mechanism.
- Automatic quota resets.
- Arbitrary shell execution from user input, arbitrary Worker source upload, raw Xray JSON editor, plugin marketplace.
- Analytics, telemetry, Google fonts, remote UI frameworks, unnecessary CDNs.
- Unrequested dependencies, architecture layers, abstractions, settings, or future-proofing.
- Any strategy to disguise proxy software, evade acceptable-use checks, or bypass host resource/sleep rules.

## Required work sequence

1. Map the task to a roadmap phase and acceptance criteria.
2. Read affected code and trace callers.
3. Confirm whether the work requires application-code changes. If permission is absent, do not write code.
4. Write down the smallest complete scope.
5. Update product documents first when behavior is not specified.
6. Implement only explicitly authorized scope.
7. Add focused tests for risky logic.
8. Run relevant checks and report exact results.
9. Perform Ponytail review, including affected code outside the diff.
10. Report files changed, checks run, what was skipped, and remaining risks.

If a task conflicts with this contract, stop and explain the conflict. Do not silently invent policy.

## Git workflow

- Work on main unless the user asks for another branch.
- Do not force-push, rewrite history, or rename the repository without explicit permission.
- Keep specification changes separate from implementation changes.
- Preserve GPL-3.0-only terms for EdgeHarbor-authored contributions and separate original license/attribution obligations for inherited CFnew material. See NOTICE.md and LICENSES/CFNEW-SOURCE-LICENSE.txt.

## Definition of done

A process starting, a generated config parsing, or /healthz returning 200 is not enough. Proxy features require real handshakes and bidirectional traffic through the actual Enzonic public ingress. Data persistence requires restart/redeploy tests against the selected managed database. Xray is not supported until its executable and process model pass on Enzonic. Worker deployment requires real deploy, update, disable, and deletion tests.

End every work report with what was not checked and any risk that remains.
