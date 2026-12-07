# Technical References and Source Notes

Research snapshot: 2026-12-07. Recheck live documentation when each roadmap phase begins; provider plans, terms, client support, and runtime behavior can change.

## 0. Research conducted 7 Dec 2026 — documented vs UNKNOWN, no live test

On 7 Dec 2026, public-web research syntheses were gathered on (a) Enzonic Deploy/Databases/Terms, (b) Xray-core releases/config/stats and client compatibility (Mihomo, sing-box, VLESS URIs, base64 subscriptions), and (c) the Ponytail workflow. No live Enzonic test, login, deployment, or account access occurred at any point; nothing in this file proves live host behavior.

Enzonic classification summary (1 = documented, 3 = UNKNOWN; no Deploy capability was found documented-and-unsupported):

- Documented: Server Mode exists (WebSocket servers named as an example); Free/Hobby Server Mode is 1 instance / 512 MB / sleeps after 15 idle minutes; auto-HTTPS + free/custom domains; managed Databases incl. libSQL 0.24 over HTTPS:443 and PostgreSQL 17:5432; Free 150 GB / 3,000 build minutes; general Terms §4 contains a conditional allowance for proxy/VPN/tunnel software naming Xray.
- UNKNOWN (never convert to supported): the listener-port variable and bind requirements; the Node.js runtime version and engines handling; binary execution and `child_process` supervision; outbound TCP egress; UDP DNS; HTTP streaming/backpressure; HTTP/2 + ALPN through ingress; filesystem writability/persistence; how the 512 MB allowance is accounted and what happens when exceeded; whether the Terms §4 allowance applies specifically to Deploy (the page describes game-server hosting and never names Deploy); sleep/wake latency and in-flight-connection behavior; how Deploy receives managed-DB connection details and whether libSQL-over-HTTPS works from Server Mode; build/start determinism for a plain Node app.

Xray pin (VERIFIED 7 Dec 2026, local re-check — see docs/DECISIONS.md §7.4): v26.11.9, tag page `https://github.com/XTLS/Xray-core/releases/tag/v26.11.9` showing **Latest**, released 9 Nov 2026 05:31, commit `676eaf6`. Asset `Xray-linux-64.zip` (16,754,078 bytes, downloaded 7 Dec 2026 18:10 UTC to a /tmp scratch dir only) matched the `.dgst` from the same tag byte-for-byte: SHA2-256 `b651f7e1d9966ee2c1b1ee1bf8b52c72771824d3065dce96bbc8bcc19ed95f82`. The `.dgst` lists four hash lines (`MD5=`, `SHA1=`, `SHA2-256=`, `SHA2-512=`) with no filename. The previously quoted hash is therefore verified from the fetched `.dgst`; it is hard-coded in `src/xray-binary.js` only with its source/tag/date labels, and `ensureBinary` re-verifies every download against the live `.dgst` and cross-checks the pin. A fork release `v26.11.10-1249` seen in search results is NOT upstream and must not be pinned. The linux-arm64 asset name was not visible in the crawled tag page and was not guessed; only linux-64/x64 is supported. `xray version` of the extracted binary: `Xray 26.11.9 (Xray, Penetrates Everything.) 676eaf6 (go1.27.3 linux/amd64)`, exit 0. Empirically determined against the pinned binary (Phase 2, 7 Dec 2026): BOTH `streamSettings.method` (`websocket`/`xhttp`) and legacy `network` (`ws`/`xhttp`) are accepted and carry real traffic; generated configs emit `method` naming only. `xray run -test` exits 0 + `Configuration OK.` on valid configs, exit 23 on invalid (e.g. unknown protocol); it hangs with no `-config`, so `-config` is always passed explicitly. Stats are read via `xray api statsquery --server=127.0.0.1:<apiPort> -pattern "user>>>"` (see §5). Mihomo >= 1.19.22 supports XHTTP; official sing-box does NOT support XHTTP (through 1.14.x) — never emit XHTTP for stock sing-box clients.

Ponytail: upstream commit `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` (main, accessed 7 Dec 2026); reviewed upstream package version 5.3.3 (per AGENTS.md). Full mode is the default. Canonical English review/audit reports + Persian summary; `shortcut: <limit>, <when to upgrade>` markers require BOTH parts; never cut trust-boundary validation, security, or accessibility.

Database/KDF evidence from the Phase 1 evaluation (7 Dec 2026, Node 24.22.1, scratch directory outside the tree) is recorded in docs/DECISIONS.md §7.1.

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

Phase 2 local empirical findings (7 Dec 2026, pinned binary v26.11.9, loopback probes only — no Enzonic, no public traffic):

- `streamSettings.method` and legacy `network` both work for WS and XHTTP in all cross-combinations; generated configs use `method` only, never both keys. WS emits a deprecation warning urging migration to XHTTP.
- XHTTP `xhttpSettings:{path:"/xhttp", mode:"packet-up"}` proven end-to-end; `auto`/`stream-up`/`stream-one` not tested — `packet-up` is the only permitted mode.
- Stats: `xray api statsquery --server=127.0.0.1:<port> -pattern "user>>>"` prints `{"stat":[{"name":"user>>>EMAIL>>>traffic>>>uplink","value":N}, …]}`; counters are absent before traffic and after restart (restart-reset is real). Dead API exits 1; unknown counter exits 1 `NotFound`. `-dump` preserves `method`/`network` verbatim and cannot decide effectiveness.
- VLESS outbound clients require `"encryption":"none"` per user or the client fails to start.
- Freedom with empty settings blocks private/reserved targets for VLESS traffic (verified in the official freedom docs); production configs keep empty freedom settings. Local E2E uses a test-only loopback allow flag that is never set from env or `server.js`.
- A second Xray instance on occupied loopback ports prints `Xray started` and does not fail synchronously — the manager pre-checks port freedom AND verifies API readiness after spawn.
- SIGTERM: child exits code 0 within 2–3 ms.
- No `dns` object is emitted: `dns.servers:["8.8.8.8"]` and `["localhost"]` both pass `-test`, but no DNS query through the tunnel was proven; DNS/UDP-53 stays unclaimed.
- Client-abort timing through the tunnel is Xray-governed: destroying the client-side HTTP request did not close the destination connection within 30 s on either transport in probing; Node-side abort handling (destroy upstream on client close) is proven against stub upstreams only. See docs/DECISIONS.md D-39.

## 6. Client compatibility

- https://sing-box.sagernet.org/configuration/shared/v2ray-transport/
- https://wiki.metacubex.one/en/config/proxies/vless/
- https://wiki.metacubex.one/en/config/proxies/transport/
- https://github.com/2dust/v2rayN

At the review date, sing-box's documented V2Ray transports list HTTP, WebSocket, QUIC, gRPC, and HTTPUpgrade, but not XHTTP. Mihomo documents XHTTP for VLESS and describes ALPN/mode behavior. v2rayN can use different cores, so record the actual core selected. Client support also depends on Enzonic ingress compatibility and requires real end-to-end traffic tests. The maintained matrix is docs/COMPATIBILITY.md.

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
- https://www.npmjs.com/package/@libsql/client (`@libsql/client` 0.18.0 selected in Phase 1 for remote libSQL; see docs/DECISIONS.md §7.1 for evaluation evidence)
- https://www.postgresql.org/docs/ (PostgreSQL evaluated as the alternative in Phase 1; rejected for now because no local server was available to test transactions/CI — see D-25)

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
