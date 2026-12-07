# Technical References and Source Notes

Research snapshot: 2026-12-07. Recheck live documentation when each roadmap phase begins; upstream behavior can change.

## 1. Ponytail workflow

- https://github.com/DietrichGebert/ponytail
- https://github.com/DietrichGebert/ponytail/blob/main/AGENTS.md
- https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail/SKILL.md
- https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-review/SKILL.md
- https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail-audit/SKILL.md

Reviewed upstream package version was 5.3.3. Read the current canonical rules when starting work; do not treat a copied summary as a substitute for the official skill.

## 2. Xray-core

- https://xtls.github.io/en/config/
- https://xtls.github.io/en/config/inbounds/vless.html
- https://xtls.github.io/en/config/transports/index.html
- https://xtls.github.io/en/config/transports/xhttp.html
- https://xtls.github.io/en/config/transports/websocket.html
- https://xtls.github.io/en/config/api.html
- https://xtls.github.io/en/config/stats.html
- https://xtls.github.io/en/config/policy.html

Current docs state that VLESS uses UUID credentials; Xray documents XHTTP and WebSocket; its API is gRPC and provides HandlerService for user management and StatsService for counters. User upload/download counters use a configured internal user email identifier, so generate an opaque ID and never use a real email address. Stats also require the relevant stats and policy configuration.

Implementation must use official configuration and API behavior. Do not reimplement Xray protocol behavior in Node.

## 3. Client compatibility

- https://sing-box.sagernet.org/configuration/shared/v2ray-transport/
- https://wiki.metacubex.one/en/config/proxies/vless/
- https://wiki.metacubex.one/en/config/proxies/transport/
- https://github.com/2dust/v2rayN

At the review date, sing-box's documented V2Ray transports list HTTP, WebSocket, QUIC, gRPC, and HTTPUpgrade, but not XHTTP. Mihomo documents XHTTP for VLESS and describes ALPN/mode behavior. v2rayN can use different cores, so record the actual core selected. Client support is not approved by a marketing claim; it requires exact-version import and real traffic tests.

## 4. Cloudflare Workers

- https://developers.cloudflare.com/workers/runtime-apis/
- https://developers.cloudflare.com/workers/runtime-apis/websockets/
- https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/
- https://developers.cloudflare.com/api/resources/workers/subresources/scripts/
- https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/secrets/
- https://developers.cloudflare.com/workers/configuration/secrets/

Workers document WebSocket handling and outbound TCP through cloudflare:sockets with runtime restrictions. Workers Scripts API supports script operations and secrets have a separate documented API. The planned integration remains a fixed HTTP/WebSocket forwarder; do not assume a Worker is an Xray runtime or that it can transparently proxy every raw TCP behavior.

## 5. Hosting

- https://enzonic.com/nodejs
- https://www.enzonic.com/cloud/deploy
- https://enzonic.com/terms

Enzonic Node.js Hosting and Enzonic Deploy are separate products. Their storage, runtime, idle behavior, and terms must not be conflated. The Deploy documentation describes free server-mode idle sleep. Do not bypass an idle or usage rule with synthetic traffic. Verify current product-specific terms and persistent storage before selecting the deployment target.

## 6. Node.js and SQLite

- https://nodejs.org/api/sqlite.html

The Node documentation reviewed for this plan labels its built-in SQLite API as Release Candidate. For v1, use a maintained SQLite driver supported by the minimum Node LTS instead of making a release-candidate API a production requirement. Recheck status before implementation.

## 7. Node.js runtime and SQLite driver

- https://github.com/nodejs/Release
- https://nodejs.org/en/about/previous-releases
- https://github.com/WiseLibs/better-sqlite3
- https://www.npmjs.com/package/better-sqlite3

The release schedule checked on 2026-12-07 lists Node.js 26.x as Active LTS and Node.js 24.x as Maintenance LTS. better-sqlite3 13.2.0 declares Node.js >=22 and depends on node-addon-api. EdgeHarbor uses Node 26 as the primary target, Node 24 as the minimum compatibility line, and pins better-sqlite3 13.2.0 in the lockfile. Recheck release and package status when updating the runtime.

## 8. Inherited source and licenses

- https://github.com/byJoey/cfnew-node
- https://github.com/byJoey/cfnew-panel
- https://github.com/MHDLabs/EdgeHarbor/blob/main/LICENSES/CFNEW-SOURCE-LICENSE.txt

The inherited CFnew source license is preserved separately at LICENSES/CFNEW-SOURCE-LICENSE.txt. EdgeHarbor-authored contributions use GPL-3.0-only; the root LICENSE does not relicense inherited material. AI rewrite, refactor, language conversion, or renaming does not remove obligations attached to inherited source. See NOTICE.md.

## 9. UI reference boundary

- https://github.com/Itskillmaster/WhitePanel-UI

Use only general visual and usability inspiration. Its repository license prohibits modifications and derivative works. Do not copy its HTML, CSS, JS, assets, fonts, or branded elements; build an independent interface.

## 10. Research limitations

Hosting plans, client compatibility, API scopes, Xray settings, and runtime support can change. This file records sources checked on 2026-12-07. The project owner must validate the exact selected host and pinned software versions during final Phase 7 acceptance. Documentation is not a substitute for bidirectional traffic tests.
