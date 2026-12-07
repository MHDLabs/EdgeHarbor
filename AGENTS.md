# Repository Agent Contract

Ponytail by Dietrich Gebert is mandatory for every coding task.
Canonical project: https://github.com/DietrichGebert/ponytail
Canonical compact rules: https://github.com/DietrichGebert/ponytail/blob/main/AGENTS.md
Full skill: https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail/SKILL.md
Review: https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-review/SKILL.md
Audit: https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-audit/SKILL.md
Reviewed upstream package version on 2026-12-07: 5.3.3.

Default mode is Full. Lite or Ultra require an explicit user request. If the coding host supports skills, install and use the official Ponytail skill. Do not silently substitute another methodology.

## Before editing
1. Read the task and affected code.
2. Trace callers, data flows, tests, fixtures, configuration, exports, and user-visible behavior.
3. Identify data-loss, exposure, compatibility, and persistence risks.
4. Define the smallest complete scope before writing code.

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
Read docs/REFERENCES.md for Xray, clients, Cloudflare, hosting, or source questions.

These files define the product. Do not add features merely because an upstream panel or dependency has them.

## Non-negotiable invariants
- Official Xray-core is the only proxy data plane.
- Node.js is the control plane and HTTP ingress. It must not implement VLESS, XHTTP, or raw TCP tunnelling.
- v1 is single-node, single-instance, single-admin, SQLite-backed.
- Node.js 26.x is the primary runtime target; Node.js 24.x is the minimum compatibility line. Use the pinned better-sqlite3 13.2.0 dependency.
- The v1 interface is Persian (fa-IR) and RTL. The initial sizing assumption is 50 subscribers and 10 concurrent sessions, not an enforced cap.
- Protocol: VLESS only. Transports: XHTTP and WebSocket only. UDP: DNS port 53 only.
- Public client traffic requires TLS at trusted ingress.
- Xray gRPC API and data listeners bind to loopback only.
- Each subscriber has an independent UUID and separate random subscription token.
- PUBLIC_BASE_URL is the canonical public origin. Never derive it from request Host headers.
- Production data must be on durable storage.
- Cloudflare Worker is a fixed reviewed forwarder, not another proxy core.
- Never generate synthetic traffic to evade host idle, quota, suspension, or acceptable-use rules.

## Prohibited unless the product spec is changed first
- VMess, Trojan, Shadowsocks, SOCKS, WireGuard, REALITY, Vision, gRPC transport, arbitrary UDP.
- Multi-node, cluster, load balancing, multi-tenant SaaS, multiple admins, roles, user registration, public admin APIs.
- Payments, billing, sales features, Telegram bots, chat automation.
- IP scanners, latency scans, endpoint discovery, arbitrary remote catalog polling.
- Device/concurrent connection limits without a proven enforcement mechanism.
- Automatic quota resets.
- Arbitrary shell execution, arbitrary Worker source upload, raw Xray JSON editor, plugin marketplace.
- Analytics, telemetry, Google fonts, remote UI frameworks, unnecessary CDNs.
- Unrequested dependencies, architecture layers, abstractions, settings, or future-proofing.

## Required work sequence
1. Map the task to a roadmap phase and acceptance criteria.
2. Read affected code and trace callers.
3. Write down the smallest complete scope.
4. Update product documents first when behavior is not specified.
5. Implement only accepted scope.
6. Add focused tests for risky logic.
7. Run relevant checks and report exact results.
8. Perform Ponytail review, including affected code outside the diff.
9. Report files changed, checks run, what was skipped, and remaining risks.

If a task conflicts with this contract, stop and explain the conflict. Do not silently invent policy.

## Git workflow
- Work on main unless the user asks for another branch.
- Do not force-push, rewrite history, or rename the repository without explicit permission.
- Keep specification changes separate from implementation changes.
- Preserve GPL-3.0-only terms for EdgeHarbor-authored contributions and separate original license/attribution obligations for inherited CFnew material. See NOTICE.md and LICENSES/CFNEW-SOURCE-LICENSE.txt.

## Definition of done
A process starting, a generated config parsing, or /healthz returning 200 is not enough. Proxy features require real handshakes and bidirectional traffic. Quota requires verified accounting and blocking behavior. Persistence requires restart/redeploy tests. Worker deployment requires real deploy, update, disable, and deletion tests.

End every work report with what was not checked and any risk that remains.