# Live Session Studio status

## WP0 — Audit and correctness

The checkout had a v1 protocol with generated TypeScript and Pydantic models, a FastAPI v2 room and WebSocket authority, Postgres write-behind persistence, and a React board shared by the real session and loopback harness. Room creation, join, admission, and end were implemented. The session chrome was scaffolding. The prototype shell, role layouts, browser media, synchronized widgets, asset library, and feedback still belong to WP1–WP8.

| Claim | Audit result and evidence |
| --- | --- |
| (a) Fresh WebSocket ticket per connection | Verified in `wsTransport.ts` and its reconnect unit test. |
| (b) Reconnect restores the snapshot and resends pending operations | Verified in `wsTransport.ts`, its replay unit test, and `contract-and-reconnect.spec.ts`. |
| (c) Close codes 4401, 4403, 4408, 4409, 4410, and 4413 | Verified in `wsTransport.test.ts`. |
| (d) FakeAuthority and real server snapshots agree | Verified by the normalized snapshot comparison in `contract-and-reconnect.spec.ts` against local FastAPI and Postgres. |
| (e) Both +5 s and −5 s clock offsets converge | Verified in `viewSync.test.ts`. |
| (f) Both real session roles use `ViewSyncController` over `WsTransport` | Verified. Added learner `view_info` on snapshot and viewport changes, and exercised the trainer receiving the update and the learner returning to the trainer’s view in the server-backed browser test. |
| (g) ICE configuration comes from one authenticated endpoint | Verified at `GET /api/v2/ice-servers`. The client wrapper uses a Bearer header and the endpoint rejects requests that lack one. |

Revision `0005_v2_room_scoped_board_ids` changed both board primary keys to `(room_id, id)`. Postgres upgrade and downgrade preserved seeded, soft-deleted pre-existing rows in both tables. A pytest regression verifies that distinct rooms can reuse object and stroke IDs and that deletion and restoration affect only the intended room. The existing flush retry test covers preserving pending operations after an injected failure. Browser-created board IDs now use UUIDv4.

The real-server run also exposed two integration issues. A stale ticket response after a close and reconnect could open an extra socket. The transport now checks that a response belongs to the current connection attempt. The redaction filter now keeps Uvicorn’s structured access-log arguments and redacts sensitive values in them.

Checks passed on local Postgres 15 with Chromium and FastAPI. Protocol Vitest passed 19 tests, web Vitest passed 35, pytest passed 64, and real-server Playwright passed 7. TypeScript typecheck and lint, Ruff for v2 and the server tests, and mypy for `app/v2` passed.

## WP1 — Design system and app shell

Added prototype-based light and dark tokens, system theme detection and persistent override, keyboard-accessible Radix primitives, and the shared toast. Rebuilt the entry routes, added copy link and join by code, and added the session recovery boundary and connection pill. Learner frame reports now account for the measured viewport during responsive layout changes.

Checks passed for protocol Vitest (19), web Vitest (38), pytest (66), and real-server Playwright (13). The browser suite includes four screenshot comparisons and an end-to-end create, copy, join, and admit flow. Typecheck, lint, Ruff, and mypy passed. The Chromium screenshots were verified on Windows. Cross-platform screenshot parity remains to be verified in CI.

## WP2 — Trainer workspace

Added the trainer top bar, session clock, floating dock and launcher panels, draggable video card, zoom and fit, learner frame toggle, keyboard shortcuts, and the prototype bucket styling. A real two-browser exercise adds Apple and Banana from the Content panel, renames a bucket, enables learner permissions, moves the objects, checks shared counts, and verifies erase, undo, redo, and late join. The server reports an absent peer as disconnected so the admit dialog opens only for a connected learner awaiting admission.

Checks passed for protocol Vitest (19), web Vitest (38), pytest (67), and real-server Playwright (17). Browser layout coverage includes 1440×900, 1024×768, 768×1024, and 1366×768. Typecheck, lint, Ruff, and mypy passed. Video tiles are placeholders until WP4. Learner-side widget display and answer handling, uploads, and notes persistence follow in WP5–WP7.

## WP3 — Learner workspace

Added the full-height landscape phone board, portrait rotate screen, trainer video card with a round minimized state, feature-detected fullscreen, and permission-aware drawing and navigation controls. Styled admission, leave, ended, removed, and replaced-tab states. A rejected learner now gets a terminal response when opening the room again.

Checks passed for protocol Vitest (19), web Vitest (38), pytest (67), and real-server Playwright (24). Chromium checked all six learner viewports, at least 96 percent board height on landscape phones, 36 px or larger controls, no horizontal scroll, access toggling, tab replacement, leave confirmation, and rejection. Typecheck, lint, Ruff, and mypy passed. One Windows asyncio connection-reset message appeared as a browser context closed. The server and suite continued successfully. Video, learner widgets, and ended-session feedback follow in WP4, WP5, and WP7.

## WP4 — WebRTC audio and video

Added real device capture, microphone and camera switching, mirrored trainer preview, remote video and track indicators, and query-gated diagnostics. The trainer offers after the learner is admitted and connected. Both peers fetch ICE configuration for each new connection and queue ICE until the remote description is ready. Socket reconnect rebuilds the media connection. Removed the legacy unauthenticated ICE alias.

Checks passed for protocol Vitest (19), web Vitest (45), pytest (67), and real-server Playwright (25). Chromium fake cameras produced remote frames on both sides, the mute indicator updated, and video resumed after an authenticated test fixture closed the learner socket. The active-source TURN scan, typecheck, lint, Ruff, and mypy passed. A real TURN relay and physical device testing remain open.

## WP5 — Shared widgets

Synchronized the learner message island, live and submitted answers, freeze and wait overlays, stopwatch, background music, calculator, stickers, praise, and meters. Room snapshots preserve widget state and cache each board video’s media state by object ID. The trainer computes calculator results. Learner key input is gated by the trainer’s permission.

Checks passed for protocol Vitest (19), web Vitest (48), pytest (67), and real-server Playwright (26). The browser exercised automatic prompt dismissal, pinning, question reopen and submission, shared controls, and snapshot restoration with both overlays active. The TURN scan, typecheck, lint, Ruff, and mypy passed.
