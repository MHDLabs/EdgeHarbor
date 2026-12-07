# Technical References and Source Notes

Research snapshot: 2026-12-07. Recheck live documentation when each roadmap phase begins; provider plans, terms, client support, and runtime behavior can change.

## 1. Enzonic Deploy — primary target

- Deploy console: https://deploy.enzonic.com/new
- Official Deploy overview and features: https://deploy.enzonic.com/
- Enzonic Cloud Deploy guide: https://enzonic.com/cloud/deploy
- Enzonic Cloud overview: https://enzonic.com/cloud

Findings from the current public Deploy documentation:
- Deploy builds immutable deployments from GitHub and supports previews, promotion, and rollback.
- An app that listens on a port uses Server Mode; the docs explicitly name a WebSocket server as an example.
- The current Free/Hobby Server Mode allowance is one instance with 512 MB memory.
- The published Free plan currently lists 150 GB monthly bandwidth and 3,000 build minutes per month.
- HTTPS, environment variables, runtime/build logs, previews, and rollback are included.
- The public page states that Free Server Mode sleeps after 15 minutes without requests. This issue is explicitly deferred by the project owner. No artificial activity or keep-alive workaround is permitted.
- Public pages state the United States is the live region and Europe/Asia are coming soon; confirm the actual region in the console.
- Deploy is separate from Enzonic Node.js Hosting, game hosting, and VPS. Do not transfer product capabilities between them.

The public Deploy docs do not currently provide sufficient confirmation for:
- Arbitrary executable binary execution or Node child_process supervision.
- Durable local volumes across deployments.
- Unrestricted outbound raw TCP or UDP sockets.
- Direct public raw TCP/UDP ingress.
- Transparent HTTP streaming, XHTTP semantics, HTTP/2, or ALPN pass-through.
- The exact Node.js runtime version available to this project's Server Mode.

Mark these features unverified until provider documentation, written provider confirmation, or owner-authorized real-host tests establish them.

## 2. Enzonic Databases — persistent storage candidate

- Official overview: https://enzonic.com/cloud/databases
- Database console: https://databases.enzonic.com/

Current public free-plan documentation lists:
- Ten free databases, 3 GB per database and 10 GB total storage.
- Up to 0.25 vCPU / 512 MB database compute.
- TLS hostnames reachable from applications.
- libSQL over HTTPS, PostgreSQL 17, MySQL, MariaDB and other listed engines.
- Daily backups retained for one day.
- Free databases stop compute after five minutes without connections while retaining their data.

The database sleep behavior is distinct from Deploy Server Mode sleep and is deferred for later evaluation. The preferred first candidate is libSQL over HTTPS because the previous data model was SQLite-shaped; PostgreSQL remains an alternative. No driver is selected by this reference alone. better-sqlite3 is local SQLite and must not be treated as a remote libSQL driver.

## 3. Enzonic policy and terms

- Public Enzonic Terms page: https://enzonic.com/legal/terms
- Enzonic VPS AUP (VPS-only policy; do not apply it to Deploy): https://enzonic.com/legal/vps-aup

The public Terms page currently contains language stating that proxy, VPN, and tunnel software including Xray/V2Ray may be used on Enzonic servers when not used for malicious activity such as attacks, scanning, spam, DDoS, or hiding abuse. However, the page describes Enzonic game-server hosting and does not clearly establish whether that clause applies specifically to Enzonic Deploy. Confirm the service-specific policy with Enzonic before production release. Do not infer permission from the separate VPS AUP or Enzonic Node.js Hosting product.

## 4. Ponytail workflow

- https://github.com/DietrichGebert/ponytail
- https://github.com/DietrichGebert/ponytail/blob/main/AGENTS.md
- https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail/SKILL.md
- https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-review/SKILL.md
- https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-audit/SKILL.md

Reviewed upstream package version was 5.3.3. Read the current canonical rules when starting work; do not treat a copied summary as a substitute for the official skill.

## 5. Xray-core

- https://xtls.github.io/en/config/
- https://xtls.github.io/en/config/inbounds/vless.html
- https://xtls.github.io/en/config/transports/index.html
- https://xtls.github.io/en/config/transports/xhttp.html
- https://xtls.github.io/en/config/transports/websocket.html
- https://xtls.github.io/en/config/api.html
- https://xtls.github.io/en/config/stats.html
- https://xtls.github.io/en/config/policy.html

Xray remains the selected sole data-plane direction in the current planning baseline, not a proven Enzonic runtime capability. Xray docs describe VLESS UUID credentials, XHTTP, WebSocket, gRPC API, HandlerService, and StatsService. First verify that Enzonic Deploy permits the pinned executable and child-process lifecycle before implementing integration.

## 6. Client compatibility

- https://sing-box.sagernet.org/configuration/shared/v2ray-transport/
- https://wiki.metacubex.one/en/config/proxies/vless/
- https://wiki.metacubex.one/en/config/proxies/transport/
- https://github.com/2dust/v2rayN

At the review date, sing-box's documented V2Ray transports list HTTP, WebSocket, QUIC, gRPC, and HTTPUpgrade, but not XHTTP. Mihomo documents XHTTP for VLESS and describes ALPN/mode behavior. v2rayN can use different cores, so record the actual core selected. Client support also depends on Enzonic ingress compatibility and requires real end-to-end traffic tests.

## 7. Cloudflare Workers

- https://developers.cloudflare.com/workers/runtime-apis/
- https://developers.cloudflare.com/workers/runtime-apis/websockets/
- https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/
- https://developers.cloudflare.com/api/resources/workers/subresources/scripts/
- https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/secrets/
- https://developers.cloudflare.com/workers/configuration/secrets/

Workers document WebSocket handling and outbound TCP through cloudflare:sockets with runtime restrictions. The planned integration remains a fixed, optional HTTP/WebSocket forwarder; do not assume a Worker is an Xray runtime or that it can transparently proxy every raw TCP behavior. Never use it to bypass Enzonic restrictions.

## 8. Node.js runtime and database drivers

- https://nodejs.org/en/about/previous-releases
- https://github.com/nodejs/Release
- https://github.com/WiseLibs/better-sqlite3
- https://www.npmjs.com/package/better-sqlite3
- https://github.com/tursodatabase/libsql-client-ts
- https://www.postgresql.org/docs/

The previous plan selected Node 26.x / Node 24.x and better-sqlite3 13.2.0. Those are not confirmed as compatible with Enzonic Deploy Server Mode. Confirm the actual host runtime and remote database driver before implementation. better-sqlite3 is a local SQLite driver; it is not itself a client for Enzonic's hosted libSQL-over-HTTPS service.

## 9. Inherited source and licenses

- https://github.com/byJoey/cfnew-node
- https://github.com/byJoey/cfnew-panel
- https://github.com/MHDLabs/EdgeHarbor/blob/main/LICENSES/CFNEW-SOURCE-LICENSE.txt

The inherited CFnew source license is preserved separately at LICENSES/CFNEW-SOURCE-LICENSE.txt. EdgeHarbor-authored contributions use GPL-3.0-only; the root LICENSE does not relicense inherited material. AI rewrite, refactor, language conversion, or renaming does not remove obligations attached to inherited source. See NOTICE.md.

## 10. UI reference boundary

- https://github.com/Itskillmaster/WhitePanel-UI

Use only general visual and usability inspiration. Its repository license prohibits modifications and derivative works. Do not copy its HTML, CSS, JS, assets, fonts, or branded elements; build an independent interface.

## 11. Research limitations

Hosting plans, terms, Node runtime versions, process permissions, network egress, database behavior, client compatibility, API scopes, and Xray settings can change. This file records sources checked on 2026-12-07. An undocumented provider capability remains unknown, not implicitly supported. The project owner must verify the exact selected host and pinned software versions before release.
