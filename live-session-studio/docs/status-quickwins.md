# Quick-wins requirement ledger

Baseline audit before implementation on 2026-12-04. Statuses refer to the supplied requirement IDs. Partial means code or tests cover a subset. Untested means code exists without a test for the full requirement. None means no covering test exists.

| ID | Status | Evidence and test | Remaining work |
|---|---|---|---|
| P1 | Partial | `apps/server/app/v2/ws.py:489`; test `test_every_allowed_topic_relays_to_peer` | Uses visible/laser and learner_signal contracts, lacks signal_ack and cursor-specific rate limit. |
| P2 | Missing | `packages/protocol/src/validators.ts:154`; test `None` | No force/smooth flags. |
| P3 | Missing | `packages/protocol/src/validators.ts:22`; test `None` | Highlighter saved as a pen with translucent color, no DB tool column. |
| P4 | Missing | `packages/protocol/src/validators.ts:81`; test `None` | Shapes and arrows stored as image objects. |
| P5 | Partial | `apps/server/tests/test_v2_ephemeral.py:69`; test `test_every_allowed_topic_relays_to_peer` | Current topics tested, requested contracts and persistence absent. |
| L1 | Partial | `apps/web/src/features/board/TeachingPointer.tsx:39`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Trail lasts 650ms, final hide only on pointer leave. |
| L2 | Partial | `apps/web/src/features/board/TeachingPointer.tsx:139`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Name tags exist, no interpolation or host toggle, touch sends cursors. |
| L3 | Missing | `apps/web/src/features/session/TeachingTools.tsx:53`; test `None` | Learner laser ignores draw permission. |
| L4 | Untested | `apps/web/src/features/board/TeachingPointer.tsx:139`; test `None` | World-to-screen mapping exists, no coordinate assertion. |
| L5 | Missing | `apps/web/e2e/teaching-tools.spec.ts:4`; test `None` | Existing test checks names, no coordinate/rate/expiry measurement. |
| V1 | Partial | `apps/web/src/features/session/TrainerBoardControls.tsx:112`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Fit/100/selection exist as buttons, presets and match absent. |
| V2 | Partial | `apps/web/src/features/board/viewSync.ts:193`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Old bring_view topic applies instantly without toast. |
| V3 | Missing | `apps/web/src/features/board/viewSync.ts:146`; test `None` | Camera moves instantly. |
| V4 | Missing | `apps/web/src/features/session/TrainerBoardControls.tsx:27`; test `None` | No view keyboard bindings. |
| V5 | Missing | `apps/web/src/features/board/viewSync.test.ts:29`; test `None` | Lamport convergence tested, requested animation/match assertions absent. |
| S1 | Missing | `apps/web/src/features/session/TrainerBoardControls.tsx:27`; test `None` | Definitions are split between key handler and TeachingTools. |
| S2 | Partial | `apps/web/src/features/session/TrainerBoardControls.tsx:27`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Some trainer keys exist. Learner, triangle, line and text mappings incomplete. |
| S3 | Untested | `apps/web/src/features/session/TrainerDock.tsx:83`; test `None` | Native title hints exist for current trainer tools. No exhaustive tooltip test. |
| S4 | Partial | `apps/web/src/features/session/TeachingTools.tsx:65`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Accessible dialog exists in dock, not grouped or top bar. |
| S5 | Untested | `apps/web/src/features/session/TrainerBoardControls.tsx:31`; test `None` | Typing guard exists, no test. |
| D1 | Partial | `apps/web/src/features/board/usePointerRouter.ts:344`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Yellow 0.28, round caps, fixed width, learner highlighter UI absent. |
| D2 | Missing | `apps/web/src/features/board/usePointerRouter.ts:185`; test `None` | No shapeRecognizer or pause/morph behavior. |
| D3 | Missing | `apps/web/src/features/board/usePointerRouter.ts:344`; test `None` | Shift constrains shape objects only, not freehand. |
| D4 | Partial | `apps/web/src/features/board/TeachingPointer.tsx:13`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Rectangle, ellipse, arrow exist, no triangle, line or fill. |
| D5 | Partial | `apps/web/src/features/board/TeachingPointer.tsx:113`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Image objects support ordinary actions. No native shape recolour or arrow endpoint handles. |
| D6 | Missing | `apps/web/src/features/board/ObjectLayer.tsx:282`; test `None` | Shape images have no editable label. |
| D7 | Partial | `apps/web/e2e/teaching-tools.spec.ts:4`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Checks three images and highlighter color, not the required native edit flows. |
| Q1 | Partial | `apps/web/src/features/session/TeachingTools.tsx:55`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Four buttons, two moods, no cooldown or pending ACK. |
| Q2 | Partial | `apps/web/src/features/session/TeachingTools.tsx:31`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Toast only. No ACK, history, chime or mute. |
| Q3 | Partial | `apps/web/e2e/teaching-tools.spec.ts:4`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view; test_waiting_learner_may_only_send_pong` | Delivery and waiting admission gate tested, no ACK flow. |

## Baseline verification

The unchanged baseline passed on 2026-12-04. Protocol Vitest 19, web Vitest 48, pytest 72, full server-backed Playwright 30. TypeScript, Ruff on app/v2, mypy on app/v2 and whitespace checks passed. These counts verify the previous behavior. They do not satisfy requirements absent from those tests. Logs are .quickwins-baseline-unit.log and .quickwins-baseline-browser.log.
