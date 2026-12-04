# Quick-wins requirement ledger

Baseline audit before implementation on 2026-12-04. Statuses refer to the supplied requirement IDs. Partial means code or tests cover a subset. Untested means code exists without a test for the full requirement. None means no covering test exists.

| ID | Status | Evidence and test | Remaining work |
|---|---|---|---|
| P1 | Done | `apps/server/app/v2/ws.py:510`; test `test_every_allowed_topic_relays_to_peer; test_cursor_limit_silently_drops_after_40_and_laser_checks_draw` | Verified in Tier 1. |
| P2 | Done | `apps/server/app/v2/ws.py:464`; test `test_force_view_is_host_only_and_transient_flags_are_not_snapshotted` | Verified in Tier 1. |
| P3 | Done | `apps/server/app/v2/models.py:108`; test `test_native_shapes_and_highlighter_survive_delete_restore_and_eviction` | Verified in Tier 1. |
| P4 | Done | `packages/protocol/src/validators.ts:84`; test `test_native_shapes_and_highlighter_survive_delete_restore_and_eviction` | Verified in Tier 1. |
| P5 | Done | `apps/server/tests/test_v2_quickwins.py:17`; test `test_cursor_limit_silently_drops_after_40_and_laser_checks_draw; test_force_view_is_host_only_and_transient_flags_are_not_snapshotted; test_native_shapes_and_highlighter_survive_delete_restore_and_eviction` | Verified in Tier 1. |
| L1 | Done | `apps/web/src/features/board/CursorLayer.tsx:14`; test `cursor coordinates survive zoom, laser expires, permissions and rate are enforced` | Verified in Tier 1. |
| L2 | Done | `apps/web/src/features/board/CursorLayer.tsx:9`; test `interpolates presence toward its receiver-camera target and clamps idle frames; cursor coordinates survive zoom, laser expires, permissions and rate are enforced` | Verified in Tier 1. |
| L3 | Done | `apps/web/src/features/session/TeachingTools.tsx:45`; test `cursor coordinates survive zoom, laser expires, permissions and rate are enforced` | Verified in Tier 1. |
| L4 | Done | `apps/web/src/features/board/CursorLayer.tsx:77`; test `cursor coordinates survive zoom, laser expires, permissions and rate are enforced` | Verified in Tier 1. |
| L5 | Done | `apps/web/e2e/cursors.spec.ts:4`; test `cursor coordinates survive zoom, laser expires, permissions and rate are enforced` | Verified in Tier 1. |
| V1 | Partial | `apps/web/src/features/session/TrainerBoardControls.tsx:112`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Fit/100/selection exist as buttons, presets and match absent. |
| V2 | Partial | `apps/web/src/features/board/viewSync.ts:193`; test `shares teaching gestures, shapes, highlighter, signals and a forced trainer view` | Old bring_view topic applies instantly without toast. |
| V3 | Done | `apps/web/src/features/board/viewSync.ts:187`; test `uses easing, supports cancellation, and sends only the final smooth view; forces a free learner view with a 300ms transition and reduces motion immediately` | Verified in Tier 1. |
| V4 | Missing | `apps/web/src/features/session/TrainerBoardControls.tsx:27`; test `None` | No view keyboard bindings. |
| V5 | Missing | `apps/web/src/features/board/viewSync.test.ts:29`; test `None` | Lamport convergence tested, requested animation/match assertions absent. |
| S1 | Done | `apps/web/src/features/board/shortcuts.ts:6`; test `has unique key combinations for each role and a hint for every action` | Verified in Tier 1. |
| S2 | Done | `apps/web/src/features/session/TrainerBoardControls.tsx:35`; test `registry shortcuts respect typing, role and draw permission, and help traps focus; resolves modifier variants, role restrictions, and blocks every typing surface` | Verified in Tier 1. |
| S3 | Done | `apps/web/src/features/session/TrainerDock.tsx:88`; test `has unique key combinations for each role and a hint for every action` | Verified in Tier 1. |
| S4 | Done | `apps/web/src/features/session/TeachingTools.tsx:61`; test `registry shortcuts respect typing, role and draw permission, and help traps focus` | Verified in Tier 1. |
| S5 | Done | `apps/web/src/features/board/shortcuts.ts:33`; test `resolves modifier variants, role restrictions, and blocks every typing surface; registry shortcuts respect typing, role and draw permission, and help traps focus` | Verified in Tier 1. |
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

## Tier 1 verification

2026-12-04. Protocol Vitest 19, web Vitest 53, pytest 75, full server-backed Playwright 32. Typecheck, Ruff on app/v2, mypy on app/v2 and whitespace checks passed. Migration 0008 was downgraded to 0007 and upgraded back on lss_test. Logs are .quickwins-tier1-unit.log and .quickwins-tier1-browser.log.

The remaining rows retain Partial, Missing or Untested status until Tier 2 verification.
