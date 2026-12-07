# Toolbar & Tool Hierarchy Design

## Layout Principles
1. **Left Vertical Rail:** Holds tools (what you draw or insert with), icon-only.
   - Trainer: `44px` buttons with optional small shortcut hint beneath each icon (hideable via setting); roving `tabindex` (ArrowUp/ArrowDown); scrolls or splits into two columns below `600px` viewport height.
   - Learner: `36px` buttons in phone landscape (`Select` when allowed, `Hand`, `Pen`, `Highlighter`, `Laser` when draw is allowed).
2. **Contextual Options Bar:** Bottom-centre (`8px` above safe area, `48px` height, `150ms` slide/fade, instant under `prefers-reduced-motion`). Shows only the options of the active tool or selected object(s); hidden when none apply (`hand` tool, or `select` with nothing selected).
   - Learner in phone landscape (`height < 520px`): horizontal flyout (`bottom: 58px; left: 108px`) clear of the 2-column rail so the canvas retains `>= 96%` of viewport height; on larger learner viewports (`height >= 520px`), sits at `bottom: 64px` above `.learner-controls`.
3. **Top Bar:** Session name, single merged status pill (live dot, session clock, connection state), and grouped icon-only classroom/media/utility functions separated by dividers (`Media`, `Classroom`, `System`). Collapses lower-priority items (`theme`, `shortcuts`, `pointers`) into a `⋯` menu below `900px` width.
4. **Board Corners:**
   - Top-right: `Content`, `Prompt` icon-only buttons opening panels beneath (`Notes` omitted to preserve `e2e/room-entry.spec.ts` assertion).
   - Bottom-left: `Undo` / `Redo` icon-only pill.
   - Bottom-right: Zoom controls (`Zoom out`, `Percentage menu`, `Zoom in`, `Fit all`, `Zoom to selection`); menu includes presets, `Zoom to selection`, `Match learner's view`, and `Bring learner here`.
5. **Single Responsibility:** Every control appears in exactly one place; no control mixes concerns.

## Contextual Options Matrix

| Tool / Selection | Controls in Options Bar | Overflow (`⋯`) |
|---|---|---|
| `select` (none selected) | *(hidden)* | — |
| `select` (shape) | Stroke colour, Fill, Width dots | — |
| `select` (arrow / line) | Colour, Width dots, Head style (`end`, `both`, `none`) | — |
| `select` (text) | Colour, Size (`S`, `M`, `L`, `XL`), Bold, Align | — |
| `select` (image / video / PDF) | Bring to front, Send to back, Delete *(PDF page controls stay on page)* | — |
| `select` (bucket) | 6 colour presets, Rename (focuses label), Delete | — |
| `select` (multiple) | Common options only | — |
| `hand` | *(hidden)* | — |
| `pen` | Colour (6 ink), Size dots (`S`, `M`, `L`, `XL`) | Width slider, Snap shapes toggle |
| `highlighter` | Highlighter colour (4), Size dots | Width slider |
| `eraser` | Size dots | Width slider, Clear strokes (confirm), Clear everything (confirm) |
| `shape` (flyout) | Shape type segmented (`rectangle`, `ellipse`, `triangle`), Stroke colour, Fill, Width dots | — |
| `arrow` (flyout) | Type segmented (`arrow`, `line`), Colour, Width dots, Head style | — |
| `text` | Colour, Size (`S`, `M`, `L`, `XL`), Bold, Align | — |
| `laser` | Colour (`red`, `blue`, `green`) | — |

## Old-to-New Control Mapping

| Old Location (Bottom Dock / Header) | New Location |
|---|---|
| Pen, Eraser, Hand, Select | Left Rail |
| Text | Left Rail (between Arrow/Line and Laser) |
| Shapes popover (Laser, Highlighter, Shapes, Arrow, Line) | Left Rail (`Highlighter`, `Shapes` flyout, `Arrow/Line` flyout, `Laser`) |
| Insert (Upload, YouTube, Bucket) | Left Rail top `+` (`Insert`) menu |
| Colour & size popover | Contextual Options Bar |
| Undo / Redo | Bottom-left pill |
| Clear popover (Erase strokes, Clear all) | Eraser Options Bar overflow (`⋯`) |
| Mic, Camera, Media settings | Top Bar (`Media` group) |
| Learner can, Engage, Activities | Top Bar (`Classroom` group) |
| Freeze, Wait, Bring learner here, Signals, Pointers | Top Bar (`Classroom` group) |
| Shortcuts, Theme, End session | Top Bar (`System` group; collapses to `⋯` below `900px`) |
| Content, Prompt | Top-right of board |
| Zoom controls | Bottom-right pill |

## Verification Screenshots (`docs/design/after/`)
- `trainer-pen-light.png`
- `learner-pen-light.png`
- `trainer-shape-selected-light.png`
- `trainer-eraser-overflow-light.png`
- `trainer-hand-light.png`
- `trainer-text-dark.png`
