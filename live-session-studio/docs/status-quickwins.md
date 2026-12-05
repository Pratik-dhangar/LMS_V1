# Quick-wins requirement ledger

Final verified status on 2026-12-05. Each Done row has current source evidence and named passing automated tests. The baseline audit was committed before implementation in c02c19a; Tier 1 was committed in 78bb560. Git history preserves the original Partial, Missing and Untested findings.

| ID | Status | Source evidence | Passing automated test(s) |
|---|---|---|---|
| P1 | Done | `apps/server/app/v2/ws.py:510` | `test_cursor_limit_silently_drops_after_40_and_laser_checks_draw` (`apps/server/tests/test_v2_quickwins.py:17`); `test_every_allowed_topic_relays_to_peer` (`apps/server/tests/test_v2_ephemeral.py:69`) |
| P2 | Done | `apps/server/app/v2/ws.py:462` | `test_force_view_is_host_only_and_transient_flags_are_not_snapshotted` (`apps/server/tests/test_v2_quickwins.py:52`) |
| P3 | Done | `apps/server/app/v2/models.py:108` | `test_native_shapes_and_highlighter_survive_delete_restore_and_eviction` (`apps/server/tests/test_v2_quickwins.py:73`) |
| P4 | Done | `packages/protocol/src/validators.ts:84` | `test_native_shapes_and_highlighter_survive_delete_restore_and_eviction` (`apps/server/tests/test_v2_quickwins.py:73`) |
| P5 | Done | `apps/server/tests/test_v2_quickwins.py:17` | `test_cursor_limit_silently_drops_after_40_and_laser_checks_draw` (`apps/server/tests/test_v2_quickwins.py:17`); `test_force_view_is_host_only_and_transient_flags_are_not_snapshotted` (`apps/server/tests/test_v2_quickwins.py:52`); `test_native_shapes_and_highlighter_survive_delete_restore_and_eviction` (`apps/server/tests/test_v2_quickwins.py:73`) |
| L1 | Done | `apps/web/src/features/board/CursorLayer.tsx:14` | `cursor coordinates survive zoom, laser expires, permissions and rate are enforced` (`apps/web/e2e/cursors.spec.ts:4`) |
| L2 | Done | `apps/web/src/features/board/CursorLayer.tsx:9` | `cursor coordinates survive zoom, laser expires, permissions and rate are enforced` (`apps/web/e2e/cursors.spec.ts:4`) |
| L3 | Done | `apps/web/src/features/session/TeachingTools.tsx:28` | `cursor coordinates survive zoom, laser expires, permissions and rate are enforced` (`apps/web/e2e/cursors.spec.ts:4`) |
| L4 | Done | `apps/web/src/features/board/CursorLayer.tsx:106` | `cursor coordinates survive zoom, laser expires, permissions and rate are enforced` (`apps/web/e2e/cursors.spec.ts:4`) |
| L5 | Done | `apps/web/e2e/cursors.spec.ts:4` | `cursor coordinates survive zoom, laser expires, permissions and rate are enforced` (`apps/web/e2e/cursors.spec.ts:4`) |
| V1 | Done | `apps/web/src/features/session/TrainerBoardControls.tsx:114` | `zoom presets and keys converge, force free mode and exactly match a different learner viewport` (`apps/web/e2e/quickwins-tier2.spec.ts:182`) |
| V2 | Done | `apps/web/src/features/board/viewSync.ts:269` | `forces a free learner view with a 300ms transition and reduces motion immediately` (`apps/web/src/features/board/viewAnimation.test.ts:38`); `zoom presets and keys converge, force free mode and exactly match a different learner viewport` (`apps/web/e2e/quickwins-tier2.spec.ts:182`) |
| V3 | Done | `apps/web/src/features/board/viewSync.ts:187` | `uses easing, supports cancellation, and sends only the final smooth view` (`apps/web/src/features/board/viewAnimation.test.ts:19`) |
| V4 | Done | `apps/web/src/features/session/TrainerBoardControls.tsx:30` | `zoom presets and keys converge, force free mode and exactly match a different learner viewport` (`apps/web/e2e/quickwins-tier2.spec.ts:182`); `registry shortcuts respect typing, role and draw permission, and help traps focus` (`apps/web/e2e/shortcuts.spec.ts:4`) |
| V5 | Done | `apps/web/src/features/board/BoardViewport.tsx:34` | `zoom presets and keys converge, force free mode and exactly match a different learner viewport` (`apps/web/e2e/quickwins-tier2.spec.ts:182`); `uses easing, supports cancellation, and sends only the final smooth view` (`apps/web/src/features/board/viewAnimation.test.ts:19`) |
| S1 | Done | `apps/web/src/features/board/shortcuts.ts:6` | `has unique key combinations for each role and a hint for every action` (`apps/web/src/features/board/shortcuts.test.ts:5`); `registry shortcuts respect typing, role and draw permission, and help traps focus` (`apps/web/e2e/shortcuts.spec.ts:4`) |
| S2 | Done | `apps/web/src/features/session/TrainerBoardControls.tsx:35` | `registry shortcuts respect typing, role and draw permission, and help traps focus` (`apps/web/e2e/shortcuts.spec.ts:4`) |
| S3 | Done | `apps/web/src/features/session/TrainerDock.tsx:92` | `has unique key combinations for each role and a hint for every action` (`apps/web/src/features/board/shortcuts.test.ts:5`); `registry shortcuts respect typing, role and draw permission, and help traps focus` (`apps/web/e2e/shortcuts.spec.ts:4`) |
| S4 | Done | `apps/web/src/features/session/TeachingTools.tsx:36` | `registry shortcuts respect typing, role and draw permission, and help traps focus` (`apps/web/e2e/shortcuts.spec.ts:4`) |
| S5 | Done | `apps/web/src/features/board/shortcuts.ts:33` | `resolves modifier variants, role restrictions, and blocks every typing surface` (`apps/web/src/features/board/shortcuts.test.ts:12`); `registry shortcuts respect typing, role and draw permission, and help traps focus` (`apps/web/e2e/shortcuts.spec.ts:4`) |
| D1 | Done | `apps/web/src/features/board/StrokeCanvas.tsx:17` | `renders highlighter with 0.35 alpha and flat caps, then restores opaque pen ink` (`apps/web/src/features/board/StrokeCanvas.test.ts:5`); `highlighter is shared and erasable; paused pen snaps a clean ellipse and Shift constrains a line` (`apps/web/e2e/quickwins-tier2.spec.ts:95`) |
| D2 | Done | `apps/web/src/features/board/shapeRecognizer.ts:18` | `cleans a noisy circle into an exact ellipse` (`apps/web/src/features/board/shapeRecognizer.test.ts:4`); `waits 450ms, morphs over 120ms, and commits clean points even if released during the morph` (`apps/web/src/features/board/usePointerRouter.test.tsx:30`); `highlighter is shared and erasable; paused pen snaps a clean ellipse and Shift constrains a line` (`apps/web/e2e/quickwins-tier2.spec.ts:95`); `recognizes noisy rectangles and triangles` (`apps/web/src/features/board/shapeRecognizer.test.ts:14`); `rejects spirals and tiny taps` (`apps/web/src/features/board/shapeRecognizer.test.ts:28`) |
| D3 | Done | `apps/web/src/features/board/usePointerRouter.ts:698` | `straightens a wobbly line and snaps Shift lines to 15 degrees` (`apps/web/src/features/board/shapeRecognizer.test.ts:23`); `highlighter is shared and erasable; paused pen snaps a clean ellipse and Shift constrains a line` (`apps/web/e2e/quickwins-tier2.spec.ts:95`) |
| D4 | Done | `apps/web/src/features/board/TeachingPointer.tsx:12` | `native shapes edit, resize, style, move, endpoint, delete and undo identically on both boards` (`apps/web/e2e/quickwins-tier2.spec.ts:35`) |
| D5 | Done | `apps/web/src/features/board/ShapeCard.tsx:48` | `native shapes edit, resize, style, move, endpoint, delete and undo identically on both boards` (`apps/web/e2e/quickwins-tier2.spec.ts:35`) |
| D6 | Done | `apps/web/src/features/board/ShapeCard.tsx:21` | `native shapes edit, resize, style, move, endpoint, delete and undo identically on both boards` (`apps/web/e2e/quickwins-tier2.spec.ts:35`) |
| D7 | Done | `apps/web/e2e/quickwins-tier2.spec.ts:35` | `native shapes edit, resize, style, move, endpoint, delete and undo identically on both boards` (`apps/web/e2e/quickwins-tier2.spec.ts:35`); `highlighter is shared and erasable; paused pen snaps a clean ellipse and Shift constrains a line` (`apps/web/e2e/quickwins-tier2.spec.ts:95`) |
| Q1 | Done | `apps/web/src/features/session/LearnerSignals.tsx:13` | `signals arrive within one second, remain pending until ACK, respect cooldown and show all moods` (`apps/web/e2e/quickwins-tier2.spec.ts:144`) |
| Q2 | Done | `apps/web/src/features/session/LearnerSignals.tsx:57` | `retains only the last 20 signals, acknowledges by kind, and honours the chime mute setting` (`apps/web/src/features/session/LearnerSignals.test.tsx:40`); `signals arrive within one second, remain pending until ACK, respect cooldown and show all moods` (`apps/web/e2e/quickwins-tier2.spec.ts:144`) |
| Q3 | Done | `apps/web/e2e/quickwins-tier2.spec.ts:168` | `signals arrive within one second, remain pending until ACK, respect cooldown and show all moods` (`apps/web/e2e/quickwins-tier2.spec.ts:144`); `waiting learner cannot send a classroom signal` (`apps/web/e2e/quickwins-tier2.spec.ts:168`) |

## Verification

| Check | Tier 1 | Final Tier 2 |
|---|---|---|
| Protocol Vitest | 19 passed | 19 passed |
| Web Vitest | 53 passed | 68 passed |
| Server pytest | 75 passed | 76 passed |
| Full server-backed Playwright | 32 passed | 37 passed |
| TypeScript | Passed | Passed |
| Ruff app/v2 | Passed | Passed |
| mypy app/v2 | Passed | Passed, 11 files |
| Web build | Not required for Tier 1 | Passed |
| Whitespace | Passed | Passed |

Migration 0008 was downgraded to 0007 and upgraded back on the isolated lss_test database during Tier 1. Local development migrations are at head. Final logs: .quickwins-tier2-unit.log and .quickwins-tier2-browser.log. The build retains the existing large-chunk advisory; it completes successfully.

## Implementation details and limits

- Match learner view uses a centered viewport with the learner aspect ratio to match the exact world rectangle without distorting content. Forced follow preserves the requested center and fits the trainer rectangle on each screen; pixel camera scale can differ on differently sized screens. Equal-size viewport camera convergence and different-aspect Match rectangle tolerance below 0.5 world units both passed browser checks.
- Freehand commit points use the same width-based RDP simplification and rounding as the server. Clean 64-segment snapped ellipses retain all 130 coordinates. This was necessary to pass the strict shared-geometry test; no passing test was weakened or deleted.
- Local drag previews no longer enqueue unsent operations. History acknowledgement tracking follows an entry across undo and redo, with bounded references. These supporting fixes prevent restored object revision divergence and late-ACK redo failures.
- Snap morphs are shown on the author while drawing; the peer receives the clean committed points through the existing stroke protocol.
- All automated requirements passed. Physical-device stylus behavior, subjective sound volume and cross-network camera quality still need the manual checks below. No remote deployment was performed; the user requested local testing only.

## Manual test checklist

- Open http://127.0.0.1:5174; create a room, join from a separate browser profile and admit the named learner.
- Draw, highlight, erase and clear from the trainer; verify both boards. Hold a pen stroke still to snap; hold Shift for a straight line.
- Create every shape and line; edit a long label, resize/move/recolour/fill, move both arrow endpoints, delete, undo and redo. Rejoin and confirm the saved result.
- Exercise zoom presets and keys, free learner pan, Bring learner here, reduced motion and Match learner view with a mobile landscape learner.
- Send Done, Help and all four moods; hear the chime, mute it, acknowledge signals and inspect history. Confirm waiting learners cannot signal.
- On actual tablet/mobile devices, check stylus and touch interaction, vertical learner tools, horizontal colour drawer, video expansion and camera/microphone permissions.

Local web and API readiness endpoints returned 200 at completion: http://127.0.0.1:5174 and http://127.0.0.1:8002/readyz. Notes and feedback remain outside this work.
