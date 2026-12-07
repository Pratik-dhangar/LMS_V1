# Status Fixes

## Fix 1: Inline Text Tool & Devanagari Support
- **Root Cause:**
  1. `TeachingPointer.tsx` and `TrainerBoardControls.tsx` created a hardcoded `'Text'` box immediately on `pointerdown` / `T` shortcut and switched to `'select'`, instead of opening an inline editor on click or drag-to-wrap.
  2. `usePointerRouter.ts` called `setPointerCapture` on `pointerdown` even for `.board-text` elements, retargeting pointer events to the board root and preventing `dblclick` from reaching `TextCard`.
  3. `ObjectLayer.tsx` wrapped its children in `pointerEvents: 'auto'` unconditionally, and `TextObj` lacked `bold` and `align` fields, Devanagari font fallback, IME composition handling, and a right-edge width resize handle.
- **Fix:**
  - Added `bold` and `align` (and `maxLength: 5000` on `text`) to `TextObj` in `packages/protocol` and validated `text` updates in `apps/server/app/v2/ws.py`.
  - Updated `TeachingPointer.tsx` for click (auto-width) and drag (fixed-width wrapping) inline text creation with `"Type here"` placeholder, discarding empty drafts on blur/`Escape`.
  - Updated `ObjectLayer.tsx` with synchronous textarea focus, CSS grid auto-sizing (`line-height: 1.35`), lazy-loaded `@fontsource/noto-sans-devanagari` on Devanagari input, IME composition guards, 300ms throttled sync, single undo entry on commit, and right-edge width resize handle.
  - Added `Text` tool button and `.session-text-toolbar` (S/M/L/XL, Bold, Align) in `TrainerDock.tsx`.

## Fix 2: PDF Viewer Geometry, Transparent Chrome, Anchored Pen/Eraser & Learner Parity
- **Root Cause:**
  1. `ObjectLayer.tsx` rendered `pdf` objects inside `.board-rich-object` with an opaque background, border, and `.board-rich-title` header bar, causing the PDF `<canvas>` to be inset from `[data-object-id]` and `PdfTile` not to sync `h` on page load/turn (portrait vs landscape/rotated).
  2. `StrokeCanvas.tsx` sits below `ObjectLayer.tsx` in the DOM, and `Stroke` had no `anchor` (`{ objectId, page }`), so strokes drawn over a PDF rendered underneath it and persisted across page turns.
- **Fix:**
  - Added optional `StrokeAnchor` (`{ objectId, page }`) to `Stroke`, `StrokeBeginPayload`, and `StrokeCommitPayload` in `packages/protocol` and preserved it in `apps/server/app/v2/state.py`.
  - Rendered `PdfObj` in `ObjectLayer.tsx` without `.board-rich-object` card/border/header so `canvas.board-pdf-page` fills 100% of `[data-object-id]` with transparent chrome above/below the page, syncing `h` from `page.getViewport({ scale: 1 })` on load and page turn.
  - Added an annotation `<canvas className="board-pdf-annot">` in `BoardMedia.tsx` above the PDF page and normalized `[0..1]` anchored pen/highlighter/eraser routing in `usePointerRouter.ts`.

## Fix 3: Trainer Pointer Sharing Toggle
- **Root Cause:**
  - `CursorLayer.tsx` always broadcast presence cursor updates whenever the pointer moved over the board, with no trainer toggle to suppress presence cursor sharing while keeping laser pointer active.
- **Fix:**
  - Added `sharePointer` (persisted per role in `localStorage` as `lss_share_pointer_${role}`) and persisted `showPeerCursor` in `boardStore.ts`.
  - Gated non-laser presence `announce` calls in `CursorLayer.tsx` on `sharePointer` and added the `Pointers` popover control with `"Share my pointer with the learner"` and `"Show learner's pointer"` switches in `TeachingTools.tsx` and `TrainerWorkspace.tsx`.

## Fix 4: Platform-Specific Keyboard Shortcut Labels
- **Root Cause:**
  - `TeachingTools.tsx` rendered literal `'Ctrl/?'` via `.replaceAll('mod', 'Ctrl/?')` instead of platform-appropriate modifier symbols/names.
- **Fix:**
  - Added `formatKeys(shortcut, platform)` in `shortcuts.ts` (Mac symbols vs Windows/Linux labels) and rendered `<kbd>` keycaps in `TeachingTools.tsx`.
