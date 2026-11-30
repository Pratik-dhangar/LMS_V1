# Live Session Studio - Protocol v1 Specification

## 1. Overview
Protocol v1 defines the single source of truth for real-time WebSocket communication in the **Live Session Studio**.
The session connects strictly one **Trainer** and one **Learner** (1-to-1) sharing WebRTC audio/video and a synchronized infinite canvas (world coordinates plane).

Schemas are formally specified in `packages/protocol/schema/protocol.json`.
Generated TypeScript types reside in `packages/protocol/src/generated/types.ts`.
Generated Python Pydantic v2 models reside in `apps/server/app/protocol/generated.py`.

---

## 2. World Coordinate System
- **Unbounded Plane:** All coordinates (`x`, `y`, `w`, `h`, `cx`, `cy`) are floating-point numbers in world canvas units.
- **No 0..1 Normalization:** Viewports and objects are defined in unbounded world units.
- **Peer View Alignment:** The Learner's viewport is transformed by centering on `(cx, cy)` and scaling to fit the visible world rectangle `(w, h)`.

---

## 3. Message Envelope
Every message sent or received across the WebSocket connection wraps its payload in a common envelope:

```json
{
  "v": 1,
  "type": "string",
  "id": "optional-uuid-string",
  "seq": 101,
  "ts": 1732958400000,
  "from": "trainer",
  "payload": {}
}
```

- `v`: Always integer `1`. Messages with unsupported versions are rejected.
- `type`: Discriminated message identifier (e.g. `stroke_begin`, `object_add`, `snapshot`).
- `id`: Optional message or client correlation ID.
- `seq`: Monotonically increasing sequence number per sender.
- `ts`: Unix timestamp in milliseconds (`Date.now()`).
- `from`: Originating role: `"trainer"` or `"learner"`.
- `payload`: Type-specific payload object validated against its schema.

---

## 4. Message Types & Payloads

### 4.1 Client to Server (Relayed to Peer)

| Message Type | Direction | Stored | Description | Payload Shape |
|---|---|---|---|---|
| `stroke_begin` | Client $\to$ Server $\to$ Peer | No (Live only) | Start of a real-time freehand stroke | `{ id: string, color: string, width: number, tool: "pen" }` |
| `stroke_points` | Client $\to$ Server $\to$ Peer | No (Live only) | Intermediate batched stream of vertices (~50ms) | `{ id: string, pts: number[] }` (flat `[x0, y0, x1, y1, ...]`) |
| `stroke_commit` | Client $\to$ Server $\to$ Peer | Yes | Finished stroke; server stores and simplifies points | `{ id: string, pts: number[], color: string, width: number }` |
| `object_add` | Client $\to$ Server $\to$ Peer | Yes | Adds a new canvas object | `{ obj: BoardObject }` |
| `object_update` | Client $\to$ Server $\to$ Peer | Yes | Updates object properties with concurrency check | `{ id: string, rev: number, patch: Record<string, unknown> }` |
| `object_delete` | Client $\to$ Server $\to$ Peer | Yes | Deletes an object from the canvas | `{ id: string }` |
| `view_update` | Client $\to$ Server $\to$ Peer | Ephemeral (Last kept) | Synchronizes the author's visible world rectangle | `{ cx: number, cy: number, w: number, h: number }` |
| `tool_access` | Trainer $\to$ Server $\to$ Learner | Yes (Trainer only) | Permissions granted by Trainer to Learner | `{ select: boolean, drag: boolean, draw: boolean, view: boolean }` |
| `ephemeral` | Client $\to$ Server $\to$ Peer | No (Relay only) | Interactive widgets (stopwatch, music, Q&A, calculator, stickers, wait, freeze) and ephemeral topics | `{ topic: string, data: Record<string, unknown> }` |

#### Ephemeral Topics
The `ephemeral` message (`{ topic: string, data: Record<string, unknown> }`) relays transient interactive events between peers without permanent database storage:
- `view_info`: Synchronizes viewport position and dimension awareness with data `{ cx: number, cy: number, w: number, h: number }`.
- `stopwatch`: Synchronizes stopwatch controls `{ action: "start" | "pause" | "reset", duration?: number }`.
- `music`: Synchronizes audio cues and background music `{ track: string, action: "play" | "stop" }`.
- `qa`: Relays interactive Q&A prompts and responses.
- `calculator`: Toggles shared calculator tool state.
- `stickers` / `reactions`: Relays transient celebratory stickers, balloons, and floating stars.
- `wait` / `freeze`: Trainer-initiated screen lock or wait state.

### 4.2 Server to Client

| Message Type | Direction | Description | Payload Shape |
|---|---|---|---|
| `snapshot` | Server $\to$ Client | Full board state delivered upon room join / reconnect | `{ objects: BoardObject[], strokes: Stroke[], view: ViewRect, toolAccess: ToolAccess, rev: number }` |
| `ack` | Server $\to$ Client | Acknowledges receipt and persistence of a mutation | `{ id: string, rev: number }` |
| `error` | Server $\to$ Client | Error notifications (e.g. stale revision, unauthorized tool use) | `{ code: string, message: string }` |
| `peer` | Server $\to$ Client | Peer connection and attendance status notifications | `{ role: "trainer" \| "learner", state: "connected" \| "disconnected" \| "waiting" \| "admitted" }` |

---

## 5. Board Object Model

All canvas objects inherit common spatial fields:
- `id`: Unique string ID.
- `kind`: Discriminator (`image`, `pdf`, `video`, `youtube`, `text`, `bucket`).
- `x`, `y`: World coordinates of top-left corner.
- `w`, `h`: Dimensions in world units.
- `z`: Stacking layer index.
- `rev`: Monotonically increasing revision integer (incremented by server on updates).
- `bucketId`: Optional ID of parent bucket object if grouped.

### Specific Objects
- **`ImageObj`** (`kind: "image"`): adds `src: string`, `title?: string`.
- **`PdfObj`** (`kind: "pdf"`): adds `src: string`, `currentPage: number`, `totalPages: number`.
- **`VideoObj`** (`kind: "video"`): adds `src: string`, `playing: boolean`, `currentTime: number`.
- **`YoutubeObj`** (`kind: "youtube"`): adds `youtubeId: string`, `playing: boolean`, `currentTime: number`.
- **`TextObj`** (`kind: "text"`): adds `text: string`, `fontSize: number`, `color: string`.
- **`BucketObj`** (`kind: "bucket"`): adds `label: string`, `color: string`.

### Stroke Model
- `id`: Stroke string identifier.
- `pts`: Flat array of coordinates `[x0, y0, x1, y1, ...]`.
- `color`: Hex / CSS color string.
- `width`: Line thickness in world units.
- `author`: Originator (`"trainer"` or `"learner"`).

---

## 6. Concurrency & Revision Control
- Every stored object and snapshot carries an integer `rev`.
- On `object_update`, the client provides the expected `rev`.
- If the server has a higher revision (`server.rev != client.rev`), the update is rejected with an `error` message (`code: "ERR_STALE_REVISION"`).
- On valid update, the server increments `rev = server.rev + 1`, stores the patch, relays the update with the new revision to the peer, and sends an `ack` to the author.

---

## 7. Generating Types and Models
Run the unified generator from the root:
```bash
npm run gen:protocol
```
This updates:
1. TypeScript interfaces: `packages/protocol/src/generated/types.ts`
2. Python Pydantic v2 models: `apps/server/app/protocol/generated.py`
