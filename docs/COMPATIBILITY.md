# Client Compatibility Matrix

Status: generation evidence only, 7 Dec 2026. No client has imported a generated profile or carried traffic in any test in this repository. A row is **Supported** only after a real client of the exact version imports a generated profile and carries bidirectional traffic through the real ingress — that check is owner-led (docs/ACCEPTANCE.md E2E-11) and has not happened. Do not upgrade any row on the basis of generated output alone.

Evidence sources (research, 7 Dec 2026): see docs/REFERENCES.md §5–§6 and the Xray research synthesis (`research-xray.md` in the coordinator workspace): Xray transport docs, Mihomo/Clash proxy-transport and VLESS docs, and the official sing-box VLESS outbound + V2Ray transport docs.

## Matrix

| Client / core | Transport | Version requirement | Status | Evidence |
|---|---|---|---|---|
| Xray-core / v2rayN / v2rayNG / Streisand / Hiddify (Xray core) / NekoBox (Xray core) | WS + TLS | Pinned core v26.11.9 (local proof only, official Xray client binary) | Supported locally only | Real WS + XHTTP traffic proven locally with the official Xray client binary through the Node ingress (Phase 2). Not proven through Enzonic ingress or with GUI clients. |
| Xray-core and derivatives above | XHTTP (`packet-up`) | Pinned core v26.11.9 | Supported locally only | Same local proof as WS. `auto`/`stream-up`/`stream-one` untested and never emitted. |
| Mihomo / Clash.Meta (Verge Rev, FlClash, CMFA, Stash) | WS (`ws-opts`) | Any version with VLESS + `network: ws` | Unknown — generation only | Output shape follows the Mihomo docs; no import/traffic test. |
| Mihomo / Clash.Meta | XHTTP (`xhttp-opts`, `mode: packet-up`) | >= 1.19.22 | Unknown — generation only | XHTTP support added in Mihomo v1.19.22 (PR #2645/#2655, 2026-03-27). Older cores silently fall back to TCP for an unknown network — a silent-failure trap. No import/traffic test; verify the bundled core version, not the GUI version. |
| Official sing-box (SFA/SFI/SFM, stock NekoBox, stock Hiddify) | WS (`transport: ws`) | Any version with VLESS + V2Ray WS transport | Unknown — generation only | Output shape follows the official sing-box docs; no import/traffic test. |
| Official sing-box | XHTTP | — | **Unsupported** | The official V2Ray transport list (HTTP, WebSocket, QUIC, gRPC, HTTPUpgrade) contains no XHTTP through 1.14.x. Stock sing-box output therefore never contains XHTTP entries; an XHTTP-only server yields empty `outbounds` in the sing-box output rather than a faked profile. Forks (sing-box-lx `with_xhttp`, TodayCore) are not stock clients and are not targeted. |
| Generic Base64 subscription clients (v2rayNG/N, Shadowrocket, and similar) | WS / XHTTP (link-driven) | Depends on the embedded core | Unknown | Base64 body = standard base64, `\n` joins, one URI per line. Whether a given app honors XHTTP links depends on its embedded core; verify per app/version. |
| Surge / Loon / Quantumult X / Shadowrocket (native) | WS / XHTTP | — | Unknown | Do not claim. Verify per app/version; no EdgeHarbor output is generated for these formats in v1. |
| Original Clash / Clash Premium | VLESS (any) | — | Unsupported | Original Clash/Premium do not support VLESS. No output is generated for them. |

## Rules the generator follows

- sing-box output contains WebSocket entries only, and only when WS is an enabled transport. It never contains an `xhttp` transport.
- Mihomo XHTTP output is emitted whenever XHTTP is enabled; the >=1.19.22 requirement is stated here and in release notes, not enforced by the generator (it cannot know the client's version).
- VLESS URIs contain only verified fields (`encryption`, `security`, `sni`, `type`, `host`, `path`, `mode` for XHTTP). No `flow` on ws/xhttp, no REALITY/Vision/gRPC parameters.
- QR codes encode exactly one `vless://` URI each, never a subscription URL or a multi-link blob.
- TLS parameters in every output describe what the client sees at `PUBLIC_BASE_URL` (ingress-terminated TLS), never the loopback Xray inbounds.

## What would change a row to Supported

For each client × transport pair: the exact client/core version, the exact generated profile, a successful import, and bidirectional traffic through the real (Enzonic) public ingress, recorded with versions and results in docs/ACCEPTANCE.md. Until then the row stays Unknown (or Unsupported where the upstream docs establish it, as for sing-box + XHTTP).
