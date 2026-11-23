# Simulator notes (observed 23 Nov 2026)

Toolchain: evenhub-cli 0.2.0, evenhub-simulator 0.9.5, SDK
`@evenrealities/even_hub_sdk` 0.0.14 (template pinned 0.0.10; upgraded to the
version the simulator docs track). Node v22.23.4, Vite 5.4.21.

## The simulator needs a display

`evenhub-simulator` is a GUI app (GTK/LVGL). On a headless server it panics
with "Failed to initialize GTK" unless run under Xvfb, e.g.
`xvfb-run -a evenhub-simulator http://localhost:5173 --automation-port 9898`.
`xvfb-run -a` picks the next free display (was :100, then :101); find it with
`ps` and use that display plus its `/tmp/xvfb-run.*/Xauthority` for xdotool.

## Input events in simulator 0.9.5 do NOT match the docs' enum

Observed, three times each, SDK 0.0.10 and 0.0.14:

| Simulator input | Event received by the app |
|---|---|
| Window "Click" button | `textEvent`, container 1, `eventType` 1 |
| Window "Double Click" button | `textEvent`, container 1, `eventType` 2 |
| Window "Up" button | `textEvent`, container 1, `eventType` 1 |
| HTTP `POST /api/input {"action":"click"}` | `sysEvent` only, `eventSource` 1 (right temple), no `eventType` |
| Mouse click on the glasses canvas | nothing |

Per the SDK enum, 1 is `SCROLL_TOP_EVENT` and 2 is `SCROLL_BOTTOM_EVENT`,
so the docs' canonical handler (`CLICK_EVENT` / `undefined` -> tap,
`DOUBLE_CLICK_EVENT` -> exit) never fires in this simulator version. The
Day 1 app therefore also treats `eventType` 1 as a tap, clearly commented.
This MUST be re-verified on real G2 hardware: a tap there should arrive as
`CLICK_EVENT` (0), and a real scroll-up must not count as a tap. The
double-tap exit path (`DOUBLE_CLICK_EVENT`, 3) is kept canonical and is
unproven in the simulator; verify it on hardware too.

## Headless automation that does work

`--automation-port 9898` exposes `GET /api/ping` (returns `pong`),
`GET /api/screenshot/glasses` (576x288 RGBA PNG; lit pixels are
`alpha > 0`, the raw PNG looks solid green if viewed as RGB),
`GET /api/console` (webview console + bridge events), and
`POST /api/input`. Allow ~4 s after launch before sending input.
