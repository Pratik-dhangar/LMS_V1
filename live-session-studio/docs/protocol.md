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
- **Board IDs:** Browsers create UUIDv4 identifiers for new board objects and strokes. Persistence scopes each identifier to its room. Existing string IDs remain valid.

### WebRTC ICE configuration

Request `GET /api/v2/ice-servers` with `Authorization: Bearer <room token>` before creating a peer connection. The response is `{ "iceServers": [...] }` in the browser's `RTCIceServer` format. Configured TURN credentials are short-lived and issued by the server.

### Join by code

`POST /api/v2/rooms/join` accepts `{ "joinCode": "...", "displayName": "..." }` and returns `{ "roomId": "...", "learnerToken": "...", "state": "waiting" }` for a new learner. The server applies the same admission checks as `POST /api/v2/rooms/{roomId}/join`, which is used when an invite link identifies the room.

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
| `stroke_edit` | Trainer $\to$ Server $\to$ Both | Yes | Replaces ink atomically. The server copies each source stroke's style and author and sends the resulting strokes to both participants. | Request `{ removeIds: string[], restoreIds?: string[], fragments?: { sourceId: string, id: string, pts: number[] }[] }`. Broadcast `{ removeIds: string[], strokes: Stroke[] }`. |
| `object_add` | Client $\to$ Server $\to$ Peer | Yes | Adds a new canvas object | `{ obj: BoardObject }` |
| `object_update` | Client $\to$ Server $\to$ Peer | Yes | Updates object properties with concurrency check | `{ id: string, rev: number, patch: Record<string, unknown> }` |
| `object_delete` | Trainer $\to$ Server $\to$ Peer or both | Yes (Trainer only) | A single bucket ID removes it and all current contents in one operation. Both browsers receive the full list with the bucket ID first. Other deletes accept one or up to 2000 requested IDs. | `{ id: string } \| { ids: string[] }` |
| `restore` | Trainer $\to$ Server $\to$ Peer or both | Yes (Trainer only) | Un-deletes strokes or objects by ID and bumps rev. `includeObjects` requests canonical restored objects for both browsers, including learners who connected after deletion. | Request `{ ids: string[], includeObjects?: boolean }`. Broadcast `{ ids: string[], objects?: BoardObject[] }`. |
| `clear` | Trainer $\to$ Server $\to$ Peer | Yes (Trainer only) | Soft-deletes strokes, objects, or all items | `{ scope: "strokes" \| "objects" \| "all" }` |
| `view_update` | Client $\to$ Server $\to$ Peer | Ephemeral (Last kept) | Synchronizes the author's visible world rectangle with Lamport view clock | `{ cx: number, cy: number, w: number, h: number, vc?: number }` |
| `tool_access` | Trainer $\to$ Server $\to$ Learner | Yes (Trainer only) | Permissions granted by Trainer to Learner | `{ select: boolean, drag: boolean, draw: boolean, view: boolean }` |
| `ephemeral` | Client $\to$ Server $\to$ Peer | No (Relay only) | Interactive widgets (stopwatch, music, Q&A, calculator, stickers, wait, freeze) and ephemeral topics | `{ topic: string, data: Record<string, unknown> }` |

#### Ephemeral Topics
The `ephemeral` message (`{ topic: string, data: Record<string, unknown> }`) relays transient interactive events between peers without permanent database storage. Unknown topics are rejected with `ERR_FORBIDDEN`. Waiting (not yet admitted) learners may only send `pong`.

| Topic | Allowed Roles | Data Shape | Snapshot-Cached | Notes |
|---|---|---|---|---|
| `cursor` | `trainer`, `learner` | `{ x?: number, y?: number, visible: boolean, laser?: boolean }` | No | World coordinates, throttled to 20 messages per second by each browser. Server stamps displayName. Cursors expire locally. |
| `bring_view` | `trainer` | `{ cx: number, cy: number, w: number, h: number }` | No | Forces the learner to the supplied trainer view, including during free view. |
| `learner_signal` | `learner` | `{ signal: "done" \| "help" \| "happy" \| "unsure" }` | No | Server stamps displayName. Host receives a transient notice. |
| `prompt` | `trainer` | `{ text: string }` | No | |
| `qa_open` | `trainer` | `{ question: string, id: string }` | Yes | Cleared on `qa_close` |
| `qa_close` | `trainer` | `{ id: string }` | No | Clears cached `qa_open` |
| `freeze` | `trainer` | `{ frozen: boolean }` | Yes | |
| `wait` | `trainer` | `{ on: boolean }` | Yes | |
| `stopwatch` | `trainer` | `{ open?: boolean, isRunning: boolean, elapsedMs: number, startedAt: number \| null }` | Yes | |
| `music` | `trainer` | `{ action: "play" \| "stop" \| "volume", track?: string, volume?: number }` | Yes | |
| `calculator` | `trainer` | `{ isOpen: boolean, display: string, allowed: boolean }` | Yes | Gates learner `calc_op` |
| `sticker` | `trainer` | `{ type: "bubbles" \| "smileys" \| "balloons" \| "stars", count: number, waveId: string }` | No | Both clients derive the sticker IDs from the wave ID and index |
| `reaction` | `trainer` | `{ type: string }` | No | |
| `prompt_meter` | `trainer` | `{ value: number }` (0..100) | Yes | |
| `reinforcement` | `trainer` | `{ value: number, visible: boolean, color?: string }` (0..100) | Yes | |
| `media_state` | `trainer` | `{ id: string, playing: boolean, currentTime: number }` | Yes | Snapshot keys are `media_state:<object ID>` |
| `media_state_peer` | `trainer`, `learner` | `{ mic: boolean, camera: boolean }` | No | Both peers publish on connection and after toggling a track |
| `qa_answer` | `learner` | `{ id: string, text: string }` | No | |
| `qa_submit` | `learner` | `{ id: string }` | No | |
| `sticker_pop` | `trainer`, `learner` | `{ id: string }` | No | Removes the sticker on the peer's board |
| `calc_op` | `learner` | `{ key: string, display: string }` | No | Rejected (`ERR_FORBIDDEN`) unless `calculator.allowed` is `true` |
| `view_info` | `trainer`, `learner` | `{ cx: number, cy: number, w: number, h: number }` | No | |
| `rtc_offer` | Trainer offers | `{ connectionId: string, sdp: string }` | No | Relay, max 16 KB, admitted only |
| `rtc_answer` | Learner answers | `{ connectionId: string, sdp: string }` | No | Relay, max 16 KB, admitted only |
| `rtc_ice` | `trainer`, `learner` | `{ connectionId: string, candidate: RTCIceCandidateInit }` | No | Relay, max 16 KB, admitted only |
| `rtc_hangup` | `trainer`, `learner` | `{ connectionId?: string, recover?: "restart" \| "recreate" }` | No | A learner can request recovery while the trainer remains the offerer |
| `ping` | `trainer`, `learner` | `{}` | No | Heartbeat |
| `pong` | `trainer`, `learner` | `{}` | No | Heartbeat (allowed for waiting learners) |

### 4.2 Server to Client

| Message Type | Direction | Description | Payload Shape |
|---|---|---|---|
| `snapshot` | Server $\to$ Client | Full board state delivered upon room join / reconnect (and after admission) | `{ objects: BoardObject[], strokes: Stroke[], view: ViewRect, toolAccess: ToolAccess, rev: number, ephemeral: Record<string, Record<string, unknown>> }` |
| `ack` | Server $\to$ Client | Acknowledges receipt and persistence of a mutation | `{ id: string, rev: number }` |
| `error` | Server $\to$ Client | Error notifications (`ERR_STALE_REVISION`, `ERR_FORBIDDEN`, `ERR_RATE_LIMITED`, `ERR_INVALID_MESSAGE`, `ERR_NOT_ADMITTED`) | `{ code: ErrorCode, message: string, data?: Record<string, unknown> }` |
| `peer` | Server $\to$ Client | Peer connection and attendance status notifications. A learner disconnect can include their display name. `left` marks a deliberate departure. | `{ role: "trainer" \| "learner", state: "connected" \| "disconnected" \| "waiting" \| "admitted", displayName?: string, left?: boolean }` |

### 4.3 WebSocket Close Codes
- `4401`: Unauthorized (missing, invalid, expired, or wrong-room ticket/token, or rejected learner).
- `4403`: Rejected by trainer during admission, or slot occupied by a different participant `sub`.
- `4408`: Heartbeat timeout (no `pong` received after `ping`).
- `4409`: Connection replaced by a newer socket for the same participant `sub`.
- `4410`: Room has ended (read-only).
- `4413`: Outbound send queue overflow on a stored message (client should reconnect and re-sync from `snapshot`).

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
- On `object_update`, the client provides the base `rev`.
- The server accepts the update when `client.rev == current.rev`, **OR** when the last write to that object came from the same sender and every patch key is a position/containment field in `{"x", "y", "w", "h", "bucketId"}` (allowing smooth high-frequency dragging without waiting for `ack`s; note that learners are still restricted to `{"x", "y", "bucketId"}` when `toolAccess.drag` is enabled).
- Otherwise (stale `rev` on a non-position patch, or an interleaved write from the peer), the server rejects the update with `error` (`code: "ERR_STALE_REVISION"`, `data: { obj: currentObj }`).
- On a valid update, the server increments `rev = current.rev + 1`, records the sender as the object's last writer, relays the update with the new revision to the peer, and sends an `ack` `{ id, rev }` to the author.

---

## 7. Generating Types and Models
Run the unified generator from the root:
```bash
npm run gen:protocol
```
This updates:
1. TypeScript interfaces: `packages/protocol/src/generated/types.ts`
2. Python Pydantic v2 models: `apps/server/app/protocol/generated.py`
