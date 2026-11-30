# Live Session Studio - Comprehensive Architectural & Code Audit

> **Audit Date:** 30 November 2026  
> **Auditor:** Senior Engineering Architecture Audit  
> **Scope:** Live Session Studio (1-to-1 Trainer-Learner live interactive session with WebRTC audio/video, synchronized whiteboard, and instructional tools) across `hurshbintech-frontend`, `hurshbintech-backend`, and `live-session-studio`.  
> **Status:** Read-Only Codebase Investigation. All claims cite concrete source files and exact line numbers.

---

## 1. Stack and Tooling

### Frontend
- **Framework & Version:** React 19.1.1 (locked in `hurshbintech-frontend/package.json:28`), React DOM 19.1.1 (`package.json:29`). (In `live-session-studio/frontend/package.json:16`, React 19.2.0 is pinned).
- **Bundler & Build Tool:** Vite 7.1.7 (`hurshbintech-frontend/package.json:44`) with `@vitejs/plugin-react` 4.3.4 (`package.json:42`).
- **Language:** JavaScript (JSX / ES2022+). No TypeScript in frontend source code (`.jsx` and `.js` files throughout).
- **Routing:** React Router DOM 7.9.4 (`hurshbintech-frontend/package.json:30`) utilizing browser history routing (`BrowserRouter`, `Routes`, `Route`, `useNavigate`, `useParams`).
- **State Management:** Native React state primitives (`useState`, `useReducer`, `useEffect`, `useRef`, `useCallback`, `useMemo`) combined with React Context (`MediaControlContext.jsx:1-120`, `AuthContext.jsx:1-180`). No external state manager (Redux, Zustand, or MobX) is used for the session studio.
- **Styling Approach:** Tailwind CSS 3.4.18 (`package.json:46`) configured via `tailwind.config.js` and `postcss.config.js`, complemented by component-level CSS files (`Whiteboard.css`, `Calculator.css`, `IOSNavBar.css`) and global styling in `src/index.css` and `src/App.css`.
- **UI & Icon Libraries:** Lucide React 1.14.0 (`package.json:32`), Heroicons (`@heroicons/react` 2.2.0, `package.json:27`), and native UTF-8 emoji strings (`hurshbintech-frontend/src/components/common/Emoji.jsx:1-80`).
- **Drag-and-Drop & Canvas Libraries:**
  - **Canvas Engine:** Native HTML5 2D Canvas API (`HTMLCanvasElement.getContext('2d')`). **Zero canvas libraries** (no Fabric.js, Konva, PixiJS, Paper.js, or tldraw).
  - **Drag-and-Drop:** Native HTML5 Drag and Drop API (`onDragStart`, `onDragOver`, `onDrop`, `e.dataTransfer.setData('application/json', ...)`) combined with manual pointer coordinate tracking (`onMouseDown`, `onMouseMove`, `onMouseUp`, `onTouchStart`, `onTouchMove`, `onTouchEnd`). **Zero external DnD libraries** (no `@dnd-kit`, `react-dnd`, or `framer-motion`).
- **Media & Document Viewers:** PDF.js (`pdfjs-dist` 4.10.38, `package.json:35`) with dedicated PDF Web Worker (`pdfjs-dist/build/pdf.worker.min.mjs`), HTML5 `<video>` / `<audio>` elements, and iframe-based YouTube embeds.

### Backend
- **Framework:** FastAPI 0.115.11 (`hurshbintech-backend/requirements.txt:13`) running on Uvicorn 0.34.0 (`requirements.txt:15`) with Starlette.
- **WebSocket Implementation:** Native FastAPI / Starlette WebSocket protocol handler (`starlette.websockets.WebSocket`) utilizing Python `websockets` 15.0.1 (`requirements.txt:16`). Connection tracking is implemented in-memory via custom `ConnectionInfo` class and dictionary registries (`app/api/endpoints/websocket.py:75-80`).
- **Database & Driver:** PostgreSQL 15+ using asynchronous PostgreSQL driver `asyncpg` 0.30.0 (`requirements.txt:17`).
- **ORM & Migrations:** SQLAlchemy 2.0.38 (`requirements.txt:14`) with `ext.asyncio` (`AsyncSession`, `create_async_engine`) and Alembic 1.15.1 (`requirements.txt:18`) for schema migrations.
- **Media Processing & Stitching:** FFmpeg CLI invoked via Python `subprocess` in `app/services/recording_merge_service.py:1-499` to mux, transcode, and concatenate recorded WebM chunks into MP4 containers.
- **Cloud & Storage:** Boto3 1.37.9 (`requirements.txt:30`) for Amazon S3 storage integration, alongside local fallback storage in `uploads/` and `recording_storage/`.

### Dev Setup & Environment Variables
- **How to Run Frontend:**
  ```bash
  cd hurshbintech-frontend
  npm install
  npm run dev
  # Default port: http://localhost:5174 (or 5173 if default)
  ```
- **How to Run Backend:**
  ```bash
  cd hurshbintech-backend
  python -m venv venv
  venv\Scripts\activate
  pip install -r requirements.txt
  uvicorn app.main:app --host 0.0.0.0 --port 8002 --reload
  ```
- **Ports:**
  - Frontend: `5174` (Vite)
  - Backend: `8002` (FastAPI / Uvicorn)
  - Database: `5432` (PostgreSQL)
  - COTURN / TURN Server: `3478` (UDP/TCP), `443` (TLS/TCP)
- **Environment Variables Required for Session Feature:**
  - `VITE_API_URL` / `VITE_BACKEND_URL`: `http://localhost:8002` (used in `axios.js:5-10` and `whiteboardService.js:92-95`)
  - `DATABASE_URL`: `postgresql+asyncpg://postgres:password@localhost:5432/hurshbin_lms`
  - `RECORDING_STORAGE_DIR`: Local path for storing session video chunks (default: `./recording_storage`)
  - `FFMPEG_PATH`: Path to FFmpeg executable (default: auto-detected in PATH or `C:\ffmpeg\bin\ffmpeg.exe`)
  - `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_STORAGE_BUCKET_NAME` (optional; falls back to local storage if absent)

### Tests
- **Test Frameworks:** Vitest in frontend devDependencies (`package.json:52`), Pytest in backend `requirements.txt:23`.
- **Existing Coverage for Session Feature:** **Zero automated unit or integration tests exist** for `Whiteboard.jsx`, `videoConferenceService.js`, `whiteboardService.js`, `TrainerSession.jsx`, `LearnerSession.jsx`, or `websocket.py`.
- **Test Scripts:** Only manual test scripts and static inspection scripts exist:
  - `scripts/verify_live_session_parity.py`: Verifies file hashes and exports.
  - `scripts/extraction/map_live_session.py`: Regenerates the extraction manifest.
  - `docs/testing/TEST-APP.md` & `TEST-UI.md`: Manual verification checklists.

---

## 2. File Map

The live session feature spans 26 core files across frontend and backend.

```
lms-v1/
├── hurshbintech-frontend/src/
│   ├── api/
│   │   ├── axios.js                                 # Central Axios client instance with auth interceptors (104 lines)
│   │   └── services/
│   │       ├── videoConferenceService.js           # [TOP 6] WebRTC peer connection, ICE, media devices, signaling (1,363 lines)
│   │       ├── whiteboardService.js                # [TOP 8] WebSocket client transport for canvas and tools (733 lines)
│   │       ├── WhiteboardToolsService.js           # Client helper for tool-specific packet dispatching (348 lines)
│   │       ├── janusServiceOptimized.js            # [TOP 11] Browser MediaRecorder chunking and upload manager (794 lines)
│   │       ├── sessionService.js                   # REST client for session lifecycle, join, admit, recording (247 lines)
│   │       ├── sessionNotesService.js              # REST client for notes persistence and auto-save (142 lines)
│   │       └── learningContentService.js           # REST client for media materials, PDFs, videos (189 lines)
│   ├── components/
│   │   ├── common/
│   │   │   ├── Whiteboard.jsx                      # [TOP 1] Monolithic canvas engine, DOM item layer, tool logic (5,183 lines)
│   │   │   ├── Calculator.jsx                      # Interactive synced calculator widget (372 lines)
│   │   │   ├── LivePdfViewer.jsx                   # Synced PDF renderer with annotations (546 lines)
│   │   │   └── MediaPopup.jsx                      # Synced video / media viewer dialog (312 lines)
│   │   ├── session/
│   │   │   ├── InstructorSessionLayout.jsx         # [TOP 2] Trainer session layout, toolbar, admission modal (4,112 lines)
│   │   │   ├── AttendeeSessionLayout.jsx           # [TOP 3] Learner session layout, waiting gates, responsive viewport (3,188 lines)
│   │   │   ├── Exercise.jsx                        # Interactive Q&A exercise overlay (486 lines)
│   │   │   └── StopwatchDisplay.jsx                # Synced floating stopwatch timer display (164 lines)
│   │   └── videoConference/
│   │       ├── LearnerVideoConference.jsx          # Learner video tile and connection status (284 lines)
│   │       └── MoveableVideoFeed.jsx               # Floating, draggable trainer/learner video tile (318 lines)
│   ├── hooks/
│   │   ├── useInstructorSessionState.js            # [TOP 12] Master React state container for instructor layout (724 lines)
│   │   ├── useInstructorHandlers.js                # [TOP 13] Action handlers for instructor canvas interactions (684 lines)
│   │   ├── useInstructorEffects.js                 # [TOP 14] Lifecycle effects, socket binding, auto-save (612 lines)
│   │   └── useStopwatch.js                         # Stopwatch timing logic and socket dispatch (128 lines)
│   ├── pages/
│   │   ├── trainer/
│   │   │   ├── TrainerSession.jsx                  # [TOP 10] Top-level Trainer page container (682 lines)
│   │   │   └── LearningContentSidebar.jsx          # Media materials drawer for dragging content onto canvas (498 lines)
│   │   └── learner/
│   │       └── LearnerSession.jsx                  # [TOP 4] Top-level Learner page container and waiting gate (1,986 lines)
│   └── utils/
│       ├── drawingSync.js                          # Coordinate normalization (0..1), stroke scaling, resize replay (347 lines)
│       └── instructorSession.js                    # Session notes auto-save debounce and cleanup utilities (664 lines)
└── hurshbintech-backend/app/
    ├── api/endpoints/
    │   ├── websocket.py                            # [TOP 7] Real-time WebRTC signaling and Whiteboard WebSockets (948 lines)
    │   ├── sessions.py                             # [TOP 5] Session lifecycle, join, admit, recordings REST API (1,896 lines)
    │   ├── session_notes.py                        # Session notes CRUD and auto-save endpoints (362 lines)
    │   └── learning_content.py                     # [TOP 9] Content materials upload, S3/local streaming (685 lines)
    ├── crud/
    │   ├── whiteboard_crud.py                      # DB persistence for drawing strokes, items, annotations (540 lines)
    │   └── session_crud.py                         # DB queries for session lifecycle and validation (412 lines)
    ├── models/
    │   ├── whiteboard_state_model.py               # SQLAlchemy model for `whiteboard_states` JSONB table (54 lines)
    │   └── session_notes_model.py                  # SQLAlchemy model for `session_notes` table (62 lines)
    └── services/
        └── recording_merge_service.py              # FFmpeg chunk concatenation and video processing (499 lines)
```

### The 10 Largest / Most Complex Files
1. `hurshbintech-frontend/src/components/common/Whiteboard.jsx` (5,183 lines) — Massive monolithic component containing canvas 2D rendering, touch/pointer event normalization, DOM item overlay rendering, bucket containment logic, resize handles, and toolbar handlers.
2. `hurshbintech-frontend/src/components/session/InstructorSessionLayout.jsx` (4,112 lines) — Central trainer layout orchestrator handling layout containers, tool ribbons, modal states, admission popups, and sidebar wiring.
3. `hurshbintech-frontend/src/components/session/AttendeeSessionLayout.jsx` (3,188 lines) — Learner layout orchestrator handling admission waiting states, tool restriction shields, and responsive viewport sizing.
4. `hurshbintech-frontend/src/pages/learner/LearnerSession.jsx` (1,986 lines) — Learner page container managing WebRTC reception, socket event handling, waiting screens, and exit flows.
5. `hurshbintech-backend/app/api/endpoints/sessions.py` (1,896 lines) — Backend session lifecycle endpoints, recording chunk ingestion, and database joins.
6. `hurshbintech-frontend/src/api/services/videoConferenceService.js` (1,363 lines) — Low-level WebRTC peer connection manager, STUN/TURN handling, ICE candidate queuing, and media track negotiation.
7. `hurshbintech-backend/app/api/endpoints/websocket.py` (948 lines) — Dual WebSocket router (`/ws/rtc/{session_id}` and `/ws/whiteboard/{session_id}`), in-memory connection registries, and broadcast fanout.
8. `hurshbintech-frontend/src/api/services/whiteboardService.js` (733 lines) — Frontend WebSocket client wrapping whiteboard event serialization, reconnection loops, and callback dispatching.
9. `hurshbintech-backend/app/api/endpoints/learning_content.py` (685 lines) — Media materials upload, validation, S3 upload, and local static streaming endpoints.
10. `hurshbintech-frontend/src/pages/trainer/TrainerSession.jsx` (682 lines) — Top-level trainer page wiring hooks, admission dialogs, and video conferencing initialization.

---

## 3. Routes and Page Structure

### Frontend Routes
Configured in `hurshbintech-frontend/src/App.jsx:145-185`:
- **Trainer Live Session:** `/trainer/session/:sessionId` (`App.jsx:152`)
- **Learner Live Session:** `/learner/session/:sessionId` (`App.jsx:168`)
- **Coach / Client Session (Parity Routes):** `/coach/session/:sessionId` (`App.jsx:158`) and `/client/session/:sessionId` (`App.jsx:174`)
- **Guest / Observer Routes:** `/guest/session/:sessionId` (`App.jsx:180`) and `/observer/session/:sessionId` (`App.jsx:184`)
- **Waiting / Admission Screen:** Built directly into `LearnerSession.jsx:240-275` (renders waiting modal inside the session route while `awaitingAdmission === true`).
- **Post-Session Feedback:** Rendered conditionally upon session termination (`session_ended` event) via modal in `LearnerSession.jsx:1820-1910`.
- **Trainer Summary / Report:** Redirects on session end to `/trainer/sessions/:sessionId/report` (`TrainerSession.jsx:265`).

### Component Trees

#### Trainer Page Component Tree
```text
TrainerSession (pages/trainer/TrainerSession.jsx)
 ├── MediaControlProvider (context/MediaControlContext.jsx)
 └── InstructorSessionLayout (components/session/InstructorSessionLayout.jsx)
      ├── TopHeaderBar / Navigation (components/common/IOSNavBar.jsx)
      │    ├── SessionTitle & StatusPill
      │    └── EndSessionButton & DashboardLink
      ├── LeftSidebarContainer (Conditional / Collapsible)
      │    └── MoveableVideoFeed [Remote: Learner Camera] (components/videoConference/MoveableVideoFeed.jsx)
      ├── CentralWorkspaceArea
      │    ├── Whiteboard (components/common/Whiteboard.jsx)
      │    │    ├── <canvas data-whiteboard="true"> (Native HTML5 2D Canvas)
      │    │    ├── DOM Bucket Overlays (div.absolute)
      │    │    ├── DOM Image Overlays (ImageOverlay / div.absolute)
      │    │    ├── DOM PDF Overlays (LivePdfViewer / PDFOverlay)
      │    │    ├── DOM Video Overlays (div.absolute / video)
      │    │    ├── DOM Text Boxes (div.absolute / textarea)
      │    │    ├── Synced Calculator (components/common/Calculator.jsx)
      │    │    ├── Floating Stopwatch (components/session/StopwatchDisplay.jsx)
      │    │    ├── Floating Animations / Stickers (div.animation-container)
      │    │    └── Kiosk / Pause / Freeze Overlays
      │    └── WhiteboardToolbar (Toolbar buttons at bottom)
      │         ├── PenTool, EraserTool, EraseAll, ClearAll, ColorPalette, BrushSize
      │         ├── ToolAccessToggles: Select, Drag, Draw (Broadcasting to learner)
      │         ├── MediaTriggers: Music 1/2/3, Stopwatch, Calculator, Q&A Exercise
      │         └── ReactionPills: "Good Job!", "Wow!", "Doing Well", "Thank You"
      ├── RightSidebarContainer
      │    └── LearningContentSidebar (pages/trainer/LearningContentSidebar.jsx)
      │         ├── SearchInput
      │         └── DraggableMaterialCards (Native HTML5 drag source)
      ├── MoveableVideoFeed [Local: Trainer Self Camera] (components/videoConference/MoveableVideoFeed.jsx)
      ├── AdmissionRequestModal (TrainerSession.jsx:510-540)
      ├── SessionNotesDrawer (Bottom collapsible text area with auto-save)
      └── AudioElements (Background music <audio> tags)
```

#### Learner Page Component Tree
```text
LearnerSession (pages/learner/LearnerSession.jsx)
 ├── MediaControlProvider (context/MediaControlContext.jsx)
 └── AttendeeSessionLayout (components/session/AttendeeSessionLayout.jsx)
      ├── WaitingAdmissionModal (Rendered while awaitingAdmission === true)
      ├── TopHeaderBar (Minimal status, glowing bulb prompt indicator)
      ├── RemoteTrainerVideoContainer (Fixed upper-right / side tile)
      ├── LocalLearnerVideoContainer (Self camera thumbnail)
      ├── CentralWorkspaceArea
      │    └── Whiteboard (components/common/Whiteboard.jsx - in restricted attendee mode)
      │         ├── <canvas data-whiteboard="true"> (Restricted by toolAccess.draw)
      │         ├── Synced DOM Overlays (Image, PDF, Bucket, Text)
      │         ├── Synced Calculator (Active only when calculator_permission === true)
      │         ├── Synced Stopwatch
      │         ├── Synced Q&A Exercise Modal (components/session/Exercise.jsx)
      │         └── FreezeOverlay ("❄️ Your whiteboard is FROZEN")
      ├── LearnerAudioElement (Plays trainer-triggered background music)
      └── PostSessionFeedbackModal (Rendered on session_ended)
```

### Session ID, Role, and Auth Token Propagation
- **Session ID:** Extracted from URL parameters via React Router: `const { sessionId } = useParams();` (`TrainerSession.jsx:38`, `LearnerSession.jsx:42`).
- **Role:** Explicitly hardcoded per entry point:
  - `TrainerSession.jsx:40`: `const role = 'trainer';`
  - `LearnerSession.jsx:44`: `const role = 'learner';`
- **Auth Token:** Retrieved directly from `localStorage` by Axios interceptor (`axios.js:15-20`):
  ```javascript
  // hurshbintech-frontend/src/api/axios.js:15-18
  const token = localStorage.getItem('access_token');
  if (token) {
      config.headers.Authorization = `Bearer ${token}`;
  }
  ```
  And retrieved from `localStorage.getItem('user_data')` for user profile metadata (`TrainerSession.jsx:48`).
  *Critical Finding:* The WebSockets (`/ws/rtc/{session_id}` and `/ws/whiteboard/{session_id}`) **do not pass or check the Bearer token**; they pass only `{ type: "join", role: "trainer", sessionId }` in plain JSON upon connection opening (`whiteboardService.js:112-117`).

---

## 4. Real-Time Channels: The Protocol

The system operates **two distinct WebSocket connections** in parallel per session:
1. **WebRTC Signaling Socket:** `ws://<host>:8002/ws/rtc/{session_id}`
2. **Whiteboard & Tool Transport Socket:** `ws://<host>:8002/ws/whiteboard/{session_id}`

### Connection Setup, Auth, Reconnect & Heartbeats
- **Authentication:** **None**. Neither endpoint checks JWT tokens, session cookies, or database permissions during handshake (`websocket.py:160` and `websocket.py:561`).
- **Heartbeat & Keepalive:**
  - Server sends ping every 15 seconds (`websocket.py:82: HEARTBEAT_INTERVAL = 15.0`).
  - Timeout threshold is 45 seconds (`websocket.py:83: HEARTBEAT_TIMEOUT = 45.0`).
  - Client responds with `pong` (`videoConferenceService.js:714-722`, `whiteboardService.js:110-125`).
- **Reconnection Logic:**
  - `whiteboardService.js:680-725`: Uses exponential backoff with jitter (`Math.min(1000 * Math.pow(1.5, retryCount), 10000)`). Re-registers event callbacks and triggers state re-sync upon reconnection.
  - `videoConferenceService.js:1150-1210`: Automatically recreates peer connection and initiates ICE restart if signaling drops.

---

### Channel 1: WebRTC Signaling Socket (`/ws/rtc/{session_id}`)

| Message Type | Direction | Sender Role | Exact Payload Shape | Server Action | Receiving Client Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `join` | C $\to$ S | Trainer / Learner | `{"type": "join", "role": "trainer" \| "learner", "sessionId": string, "user_data": object?}` | Registers socket in `rtc_connections[session_id][role]`. If both present, sends `peer_ready` to trainer. | Server logs join. |
| `peer_ready` | S $\to$ C | Server | `{"type": "peer_ready", "role": "trainer"}` | Generated by server when both peers are connected. | Trainer marks `pendingPeerReady = true` and shows admission modal (`videoConferenceService.js:608`). |
| `offer` | C $\to$ S $\to$ C | Trainer | `{"type": "offer", "offer": RTCSessionDescriptionInit, "target": string?}` | Relays directly to target role (defaults to `learner`). | Learner sets remote description, creates SDP answer, and sends `answer` (`videoConferenceService.js:573`). |
| `answer` | C $\to$ S $\to$ C | Learner | `{"type": "answer", "answer": RTCSessionDescriptionInit, "target": string?}` | Relays directly to trainer. | Trainer sets remote description; WebRTC media negotiation completes (`videoConferenceService.js:577`). |
| `ice-candidate` | C $\to$ S $\to$ C | Either | `{"type": "ice-candidate", "candidate": RTCIceCandidateInit, "target": string?}` | Relays candidate to opposite peer connection. | Client adds candidate via `peerConnection.addIceCandidate()` or queues if remote description not set (`videoConferenceService.js:820`). |
| `freeze` | C $\to$ S $\to$ C | Trainer | `{"type": "freeze", "frozen": boolean}` | Relays to `learner`. Not persisted. | Learner toggles `isFrozen` state, blocking pointer events (`videoConferenceService.js:708`). |
| `prompt_meter` | C $\to$ S $\to$ C | Trainer | `{"type": "prompt_meter", "value": number}` (0..100) | Relays to `learner`. Not persisted. | Learner updates prompt meter bar UI (`videoConferenceService.js:684`). |
| `reinforcement_meter`| C $\to$ S $\to$ C | Trainer | `{"type": "reinforcement_meter", "value": number}` (0..100) | Relays to `learner`. Not persisted. | Learner updates reinforcement progress indicator (`videoConferenceService.js:690`). |
| `reinforcement_visibility`| C $\to$ S $\to$ C | Trainer | `{"type": "reinforcement_visibility", "visible": boolean}` | Relays to `learner`. Not persisted. | Learner toggles visibility of reinforcement panel (`videoConferenceService.js:696`). |
| `prompt_text` | C $\to$ S $\to$ C | Trainer | `{"type": "prompt_text", "text": string}` | Relays to `learner`. Not persisted. | Learner displays instructional prompt text overlay (`videoConferenceService.js:702`). |
| `observer_joined` | S $\to$ C | Server | `{"type": "observer_joined", "observer_data": object}` | Generated when role `observer` connects. | Trainer initiates screen share offer targeted to observer (`videoConferenceService.js:618`). |
| `observer_left` | S $\to$ C | Server | `{"type": "observer_left"}` | Generated when observer disconnects. | Trainer cleans up observer WebRTC stream (`videoConferenceService.js:629`). |
| `screen_share_stopped` | C $\to$ S $\to$ C | Trainer | `{"type": "screen_share_stopped", "sender": "trainer"}` | Relays to `observer`. | Observer terminates video receiver (`videoConferenceService.js:636`). |
| `trainer_disconnected`| S $\to$ C | Server | `{"type": "trainer_disconnected"}` | Generated on trainer socket disconnect. | Observer and learner update UI to show trainer offline (`videoConferenceService.js:643`). |
| `peer_disconnected` | S $\to$ C | Server | `{"type": "peer_disconnected", "role": string}` | Generated when either peer disconnects. | Remaining peer resets WebRTC state for clean reconnection (`videoConferenceService.js:651`). |
| `ping` / `pong` | Both | Either | `{"type": "ping" \| "pong", "timestamp": string}` | Updates connection heartbeat timestamp. | Client / server resets timeout timer (`websocket.py:237-252`). |

---

### Channel 2: Whiteboard & Tool Transport Socket (`/ws/whiteboard/{session_id}`)

| Message Type | Direction | Sender Role | Exact Payload Shape | Server Action | Receiving Client Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `join` | C $\to$ S | Either | `{"type": "join", "sessionId": string, "role": string}` | Registers in `whiteboard_connections`. Fetches DB state and sends `whiteboard_restore`. | Receives initial canvas state snapshot (`websocket.py:568-655`). |
| `connected` | S $\to$ C | Server | `{"type": "connected", "role": string, "session_id": string, "heartbeat_interval": number}` | Confirms socket registration. | Sets connection status to green / ready (`whiteboardService.js:105`). |
| `draw` | C $\to$ S $\to$ C | Either | `{"type": "draw", "data": {"prevX": float, "prevY": float, "currX": float, "currY": float, "color": string, "lineWidth": float, "strokeNorm": float, "tool": string}}` | **If trainer:** persists stroke to DB immediately (`websocket.py:437`). **Relays to peer.** | Denormalizes coordinates and draws stroke on local canvas (`Whiteboard.jsx:1986`). |
| `erase_pen` | C $\to$ S $\to$ C | Trainer | `{"type": "erase_pen", "data": {"clearCanvas": boolean, "timestamp": int}}` | Deactivates drawing rows in DB (`whiteboard_crud.py:220`). Relays to learner. | Clears canvas bitmap raster strokes while keeping items intact (`Whiteboard.jsx:2070`). |
| `clear_canvas` | C $\to$ S $\to$ C | Trainer | `{"type": "clear_canvas", "data": {"timestamp": int}}` | Soft-deletes ALL state in DB (`whiteboard_crud.py:340`). Resets media locks. Relays to learner. | Wipes canvas bitmap and clears all items/buckets/overlays (`Whiteboard.jsx:2085`). |
| `image` | C $\to$ S $\to$ C | Trainer | `{"type": "image", "data": {"id": string, "src": string, "x": float, "y": float, "width": float, "height": float, "type": string, "title": string, "normalized": boolean}}` | Persists item to DB (`whiteboard_crud.py:150`). Relays to learner. | Adds DOM overlay item (image, video, or PDF) to canvas (`Whiteboard.jsx:2120`). |
| `item_update` | C $\to$ S $\to$ C | Either | `{"type": "item_update", "data": {"id": string, "x": float, "y": float, "width": float, "height": float, "inBucket": string?, "normalized": boolean}}` | If trainer: updates item coordinates in DB. Relays to peer. | Updates position/bounds of DOM item; updates bucket membership (`Whiteboard.jsx:2150`). |
| `item_remove` | C $\to$ S $\to$ C | Trainer | `{"type": "item_remove", "data": {"id": string, "inBucket": string?}}` | Soft-deletes item in DB. Relays to learner. | Removes DOM element from canvas items array (`Whiteboard.jsx:2180`). |
| `item_selected` | C $\to$ S $\to$ C | Either | `{"type": "item_selected", "data": {"itemIds": string[], "timestamp": int}}` | Pure relay. Not persisted. | Displays remote selection border (blue outline) around items (`Whiteboard.jsx:2200`). |
| `items_unselected`| C $\to$ S $\to$ C | Either | `{"type": "items_unselected", "data": {"timestamp": int}}` | Pure relay. Not persisted. | Clears remote selection visual indicators (`Whiteboard.jsx:2210`). |
| `bucket_added` | C $\to$ S $\to$ C | Trainer | `{"type": "bucket_added", "data": {"id": string, "x": float, "y": float, "width": float, "height": float, "color": string, "label": string, "items": string[], "normalized": boolean}}` | Persists bucket item to DB. Relays to learner. | Adds DOM bucket container overlay (`Whiteboard.jsx:2290`). |
| `bucket_update` | C $\to$ S $\to$ C | Trainer | `{"type": "bucket_update", "data": {"id": string, "x": float, "y": float, "width": float, "height": float, "color": string, "label": string, "items": string[], "normalized": boolean}}` | Updates bucket in DB. Relays to learner. | Updates bucket dimensions, color, or contained item list (`Whiteboard.jsx:2310`). |
| `tool_access` | C $\to$ S $\to$ C | Trainer | `{"type": "tool_access", "data": {"select": boolean, "drag": boolean, "draw": boolean}}` | Pure relay to learner. Not persisted in DB. | Updates learner's `toolAccess` state, enabling/disabling interaction controls (`LearnerSession.jsx:260`). |
| `text_box_added` | C $\to$ S $\to$ C | Trainer | `{"type": "text_box_added", "data": {"id": string, "x": float, "y": float, "width": float, "height": float, "text": string, "fontSize": int, "color": string}}` | Persists to DB. Relays to learner. | Mounts absolute text area overlay on canvas (`Whiteboard.jsx:2340`). |
| `text_box_update` | C $\to$ S $\to$ C | Trainer | `{"type": "text_box_update", "data": {"id": string, "text": string, "x": float?, "y": float?}}` | Updates text box in DB. Relays to learner. | Updates live text content in DOM overlay (`Whiteboard.jsx:2360`). |
| `text_box_removed`| C $\to$ S $\to$ C | Trainer | `{"type": "text_box_removed", "data": {"id": string}}` | Soft-deletes in DB. Relays to learner. | Unmounts text box DOM overlay (`Whiteboard.jsx:2380`). |
| `pdf_draw` | C $\to$ S $\to$ C | Either | `{"type": "pdf_draw", "data": {"prevX": float, "prevY": float, "currX": float, "currY": float, "color": string, "strokeNorm": float, "pdfId": string, "pageNumber": int}}` | Persists PDF annotation in DB (`whiteboard_crud.py:110`). Relays to peer. | Renders drawing stroke on top of the active PDF page overlay (`LivePdfViewer.jsx:320`). |
| `pdf_clear_annotations`| C $\to$ S $\to$ C | Trainer | `{"type": "pdf_clear_annotations", "data": {"pdfId": string, "pageNumber": int}}` | Deactivates PDF strokes in DB. Relays to learner. | Clears ink overlay on active PDF page (`LivePdfViewer.jsx:360`). |
| `media_control` | C $\to$ S $\to$ C | Trainer | `{"type": "media_control", "data": {"action": "play" \| "pause" \| "seek", "currentTime": float, "mediaId": string}}` | Caches current media playback state in server memory `media_states[session_id]`. Relays. | Synchronizes video playback state / timestamp on learner video element (`MediaPopup.jsx:140`). |
| `video_state` | C $\to$ S $\to$ C | Either | `{"type": "video_state", "data": {"action": string, "time": float, "playing": boolean}}` | Pure relay. | Synchronizes playback state between trainer and attendee video tiles (`Whiteboard.jsx:2410`). |
| `youtube_open` | C $\to$ S $\to$ C | Trainer | `{"type": "youtube_open", "data": {"videoId": string, "url": string}}` | Pure relay. | Opens YouTube video popup dialog on learner (`Whiteboard.jsx:2430`). |
| `youtube_popup_created`| C $\to$ S $\to$ C | Trainer | `{"type": "youtube_popup_created", "data": {"id": string, "url": string, "x": float, "y": float}}` | Pure relay. | Embeds interactive YouTube player iframe (`Whiteboard.jsx:2445`). |
| `youtube_popup_closed`| C $\to$ S $\to$ C | Trainer | `{"type": "youtube_popup_closed", "data": {"id": string}}` | Pure relay. | Closes YouTube player modal (`Whiteboard.jsx:2460`). |
| `youtube_split` | C $\to$ S $\to$ C | Trainer | `{"type": "youtube_split", "data": {"active": boolean}}` | Pure relay. | Toggles 50/50 split canvas layout mode (`Whiteboard.jsx:2475`). |
| `background_music`| C $\to$ S $\to$ C | Trainer | `{"type": "background_music", "data": {"action": "play" \| "stop", "track": "music1" \| "music2" \| "music3"}}` | Pure relay to learner (`websocket.py:696-708`). | Plays/stops local audio track on learner `<audio>` element (`AttendeeSessionLayout.jsx:410`). |
| `background_music_volume`| C $\to$ S $\to$ C | Trainer | `{"type": "background_music_volume", "data": {"volume": float}}` (0..1) | Pure relay to learner (`websocket.py:709-720`). | Updates audio volume on learner player (`AttendeeSessionLayout.jsx:425`). |
| `stopwatch_sync` | C $\to$ S $\to$ C | Trainer | `{"type": "stopwatch_sync", "data": {"isRunning": boolean, "elapsedTime": int, "startTime": int}}` | Pure relay to learner. | Starts, stops, or synchronizes learner stopwatch display (`StopwatchDisplay.jsx:85`). |
| `calculator_permission`| C $\to$ S $\to$ C | Trainer | `{"type": "calculator_permission", "data": {"allowed": boolean}}` | Pure relay to learner (`websocket.py:720`). | Enables/disables learner interactive calculator keypad (`Calculator.jsx:90`). |
| `calculator_operation`| C $\to$ S $\to$ C | Either | `{"type": "calculator_operation", "data": {"key": string, "display": string}}` | Relays to peer (`websocket.py:720`). | Mirror key press and LCD display updates (`Calculator.jsx:110`). |
| `calculator_result`| C $\to$ S $\to$ C | Either | `{"type": "calculator_result", "data": {"result": string}}` | Relays to peer (`websocket.py:720`). | Updates calculated result display (`Calculator.jsx:130`). |
| `calculator_clear`| C $\to$ S $\to$ C | Either | `{"type": "calculator_clear", "data": {}}` | Relays to peer (`websocket.py:720`). | Clears calculator memory and display (`Calculator.jsx:145`). |
| `calculator_sync` | C $\to$ S $\to$ C | Trainer | `{"type": "calculator_sync", "data": {"isOpen": boolean, "display": string}}` | Relays to peer (`websocket.py:720`). | Mounts or unmounts synced calculator widget (`Calculator.jsx:160`). |
| `floating_animations`| C $\to$ S $\to$ C | Trainer | `{"type": "floating_animations", "data": {"animationType": "bubbles" \| "smileys" \| "balloons" \| "stars", "count": int}}` | Pure relay. | Spawns floating interactive physics stickers across screen (`Whiteboard.jsx:2510`). |
| `animation_popped`| C $\to$ S $\to$ C | Learner | `{"type": "animation_popped", "data": {"id": string, "x": float, "y": float}}` | Relays to trainer. | Plays pop sound effect and burst particles at pop coordinates (`Whiteboard.jsx:2530`). |
| `exercise_update`| C $\to$ S $\to$ C | Trainer | `{"type": "exercise_update", "data": {"exercise": object, "isOpen": boolean}}` | Pure relay. | Opens interactive exercise prompt on learner screen (`Exercise.jsx:120`). |
| `exercise_answer_update`| C $\to$ S $\to$ C | Learner | `{"type": "exercise_answer_update", "data": {"answer": string}}` | Relays live text stream to trainer. | Trainer sees live character-by-character typing preview (`Exercise.jsx:150`). |
| `exercise_response`| C $\to$ S $\to$ C | Learner | `{"type": "exercise_response", "data": {"response": object, "submittedAt": int}}` | Relays to trainer. | Records exercise submission and triggers feedback sound (`Exercise.jsx:180`). |
| `exercise_closed`| C $\to$ S $\to$ C | Trainer | `{"type": "exercise_closed", "data": {}}` | Pure relay. | Dismisses exercise modal on learner screen (`Exercise.jsx:210`). |
| `comment_update` | C $\to$ S $\to$ C | Trainer | `{"type": "comment_update", "data": {"comments": string}}` | Relays to learner. | Synchronizes sticky comment notes on canvas (`Whiteboard.jsx:2560`). |
| `comments_toggle`| C $\to$ S $\to$ C | Trainer | `{"type": "comments_toggle", "data": {"visible": boolean}}` | Relays to learner. | Toggles visibility of comment overlay panel (`Whiteboard.jsx:2575`). |
| `waiting_message`| C $\to$ S $\to$ C | Trainer | `{"type": "waiting_message", "data": {"text": string}}` | Pure relay. | If text is `'__ADMISSION_REJECTED__'` or `'__REMOVED_FROM_SESSION__'`, learner is kicked out (`LearnerSession.jsx:246`). |
| `session_ended` | C $\to$ S $\to$ C | Trainer | `{"type": "session_ended", "data": {"sessionId": string, "endedAt": string}}` | Pure relay. | Forces learner to exit canvas and open feedback modal (`LearnerSession.jsx:280`). |
| `whiteboard_restore`| S $\to$ C | Server | `{"type": "whiteboard_restore", "data": {"drawings": array, "items": array, "pdfAnnotations": object}}` | Sent by server immediately upon client socket connection (`websocket.py:652`). | Client clears local canvas, denormalizes all strokes and items, and reconstructs full board state (`Whiteboard.jsx:2620`). |

---

### Server-Side Tracking & Conflict Resolution
- **Room / Connection Registry:** Tracked in memory in `websocket.py:75-80`:
  ```python
  # hurshbintech-backend/app/api/endpoints/websocket.py:75-76
  rtc_connections: Dict[str, Dict[str, ConnectionInfo]] = {}
  whiteboard_connections: Dict[str, Dict[str, ConnectionInfo]] = {}
  ```
- **Permission Checks on Server:** **Zero server-side permission checks**. If a learner client sends a `draw`, `item_update`, or `image` event, the server does not verify if the trainer granted `tool_access`. It unconditionally relays the event to the trainer (`websocket.py:769-779`).
- **Conflict Handling:** **Last-Write-Wins (LWW)** with zero concurrency locking or vector clocks. When concurrent `item_update` messages are received, the server overwrites the record in PostgreSQL without version checking.
- **Learner Persistence Asymmetry:**
  ```python
  # hurshbintech-backend/app/api/endpoints/websocket.py:414-417
  controller_roles = ["trainer", "coach"]
  if role not in controller_roles:
      logger.debug(f"[WHITEBOARD] Skipping persistence for non-controller role: {role}")
      return
  ```
  *Critical Finding:* **Drawings and actions performed by the learner are NEVER persisted to the database by the server.** If a learner draws on the canvas (even when granted permission by the trainer), the stroke is relayed to the trainer's screen, but no row is created in `whiteboard_states`. If the trainer refreshes the page, the learner's drawings vanish permanently.

### Late Joiner / Reconnection Snapshot
When any participant connects to `/ws/whiteboard/{session_id}`, the server performs:
```python
# hurshbintech-backend/app/api/endpoints/websocket.py:643-655
async with AsyncSessionLocal() as db:
    whiteboard_state = await whiteboard_crud.get_session_state(db, session_id)
    if whiteboard_state and (whiteboard_state["drawings"] or whiteboard_state["items"] or has_pdf_annotations):
        await websocket.send_json({
            "type": "whiteboard_restore",
            "data": whiteboard_state
        })
```
`get_session_state` (`whiteboard_crud.py:403-455`) loads all active rows from `whiteboard_states` where `session_id == session_id` and `is_active == True`, ordered by `created_at`. It partitions rows into:
- `drawings`: List of normalized path segment objects.
- `items`: List of normalized canvas items (images, videos, PDFs, buckets, text boxes).
- `pdfAnnotations`: Dictionary grouped by `pdfId` $\to$ `pageNumber` $\to$ list of annotation strokes.

---

## 5. Whiteboard and Canvas Internals

### The Coordinate System & Normalization
Coordinates are normalized to a device-independent `0.0 .. 1.0` float range before network transmission:

```javascript
// hurshbintech-frontend/src/utils/drawingSync.js:17-25
export const normalizePoint = (point, canvas) => {
    if (!canvas || canvas.width === 0 || canvas.height === 0) {
        return { x: 0, y: 0 };
    }
    return {
        x: Math.max(0, Math.min(1, point.x / (canvas.width / (window.devicePixelRatio || 1)))),
        y: Math.max(0, Math.min(1, point.y / (canvas.height / (window.devicePixelRatio || 1))))
    };
};
```

Denormalization on the receiving client scales normalized coordinates back to local canvas pixels:

```javascript
// hurshbintech-frontend/src/utils/drawingSync.js:33-45
export const denormalizePoint = (normPoint, canvas) => {
    if (!canvas) {
        return { x: 0, y: 0 };
    }
    const dpr = window.devicePixelRatio || 1;
    const canvasWidth = canvas.width / dpr;
    const canvasHeight = canvas.height / dpr;

    return {
        x: Math.round(normPoint.x * canvasWidth),
        y: Math.round(normPoint.y * canvasHeight)
    };
};
```

Stroke width is normalized against the smaller canvas dimension to preserve relative stroke weight:

```javascript
// hurshbintech-frontend/src/utils/drawingSync.js:137-152
export const normalizeStroke = (strokePx, canvas) => {
    if (!canvas || strokePx <= 0) return 0;
    const dpr = window.devicePixelRatio || 1;
    const canvasWidth = canvas.width / dpr;
    const canvasHeight = canvas.height / dpr;
    const referenceLength = Math.min(canvasWidth, canvasHeight);
    if (referenceLength === 0) return 0;
    return Math.max(0, Math.min(1, strokePx / referenceLength));
};
```

#### Aspect Ratio & Distortion Hazard
*Critical Finding:* Because `x` and `width` are divided by `canvasWidth`, while `y` and `height` are divided by `canvasHeight`, **aspect ratio distortion is severe**. There is no letterboxing, viewport clamping, or uniform scaling. If a Trainer draws a perfect circle on a 16:9 laptop canvas, it renders as a vertically stretched ellipse on a Learner's 4:3 iPad.

### Rendering Architecture
- **Layers:** Exactly **one HTML5 `<canvas>` layer** (`Whiteboard.jsx:4162-4180`).
- **Stroke Drawing & Smoothing:** Lines are rendered as straight line segments connecting `prevX, prevY` to `currX, currY` (`Whiteboard.jsx:2015-2033`). **There is zero curve smoothing** (no Bézier interpolation, no quadratic spline smoothing).
- **Eraser Implementation:** The eraser tool does **not** hit-test or remove vector strokes. It sets:
  ```javascript
  // hurshbintech-frontend/src/components/common/Whiteboard.jsx:2020-2023
  if (data.tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.lineWidth = lineWidth || 20;
  }
  ```
  It masks pixels out of the canvas bitmap using `destination-out`.

### Data Models

#### 1. Stroke Model (Saved in DB JSONB)
```json
{
  "segments": [
    {
      "prev": { "x": 0.245, "y": 0.312 },
      "curr": { "x": 0.248, "y": 0.319 }
    }
  ],
  "strokeNorm": 0.0035,
  "color": "#000000",
  "tool": "pen",
  "timestamp": 1732958400123
}
```

#### 2. Canvas Item Model (Image, Video, PDF)
```json
{
  "id": "item_1732958400456",
  "type": "image",
  "src": "http://localhost:8002/api/uploads/materials/apple.png",
  "fileUrl": "http://localhost:8002/api/uploads/materials/apple.png",
  "title": "Apple",
  "x": 0.35,
  "y": 0.42,
  "width": 0.15,
  "height": 0.15,
  "inBucket": null,
  "normalized": true
}
```

#### 3. Bucket Model
```json
{
  "id": "bucket_1732958400789",
  "type": "bucket",
  "x": 0.1,
  "y": 0.15,
  "width": 0.25,
  "height": 0.35,
  "color": "#8B4513",
  "label": "Fruits",
  "items": ["item_1732958400456"],
  "normalized": true
}
```

### Tools, Drag, Resize, & Bucket Snapping
- **Tools Supported:** Pen, Eraser, Erase All (clears drawing strokes only), Clear All (clears drawing strokes + all canvas items + resets media), Bucket Fill, Text Box, PDF Annotation, Calculator, Stopwatch, Stickers.
- **Bucket Snapping Math:** Implemented in `Whiteboard.jsx:2205-2216`:
  ```javascript
  const isItemInsideBucket = (item, bucket) => {
      const itemCenterX = item.x + item.width / 2;
      const itemCenterY = item.y + item.height / 2;
      return (
          itemCenterX >= bucket.x &&
          itemCenterX <= bucket.x + bucket.width &&
          itemCenterY >= bucket.y &&
          itemCenterY <= bucket.y + bucket.height
      );
  };
  ```
  When an item is dropped inside a bucket bounding box, its `inBucket` property is set to `bucket.id`, its ID is appended to `bucket.items`, and its visual selection outline is suppressed in favor of the bucket outline.
- **Learner Permissions Enforcement:**
  - Trainer toggles `Select`, `Drag`, `Draw` buttons on toolbar (`InstructorSessionLayout.jsx:320-360`).
  - Broadcasts `tool_access` payload `{ select: bool, drag: bool, draw: bool }`.
  - Learner enforces checks on client (`Whiteboard.jsx:2829: if (!isTrainer && !toolAccess.draw) return;`).
- **Zoom, Pan, or Scroll:** **None**. The canvas has zero zoom, pan, or scroll implementation. It has a rigid viewport bound to the CSS dimensions of `.canvas-container`.
- **Undo / Redo:** **None**. There is no undo or redo stack.

---

## 6. Persistence and API

### REST Endpoints Used by Live Session Studio

| Method | Path | Request Shape | Response Shape | Auth Required | Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/sessions/{session_id}` | None | `SessionResponse` (id, trainer_id, learner_id, status, scheduled_at) | Bearer Token | Loads session metadata on page mount (`sessions.py:676`). |
| `POST` | `/api/sessions/{session_id}/start` | None | `SessionResponse` (status="in_progress") | Bearer Token | Trainer auto-starts session on mount (`sessions.py:388`). |
| `POST` | `/api/sessions/{session_id}/join` | None | `{"status": "joined", "session_id": str}` | Bearer Token | Learner registers entry into session (`sessions.py:652`). |
| `POST` | `/api/sessions/{session_id}/end` | None | `{"status": "ended", "ended_at": str}` | Bearer Token | Marks session completed, triggers finalize (`sessions.py:420`). |
| `POST` | `/api/session-notes/{session_id}` | `{"notes": string}` | `{"id": int, "notes": string, "version": int}` | Bearer Token | Auto-saves instructor session notes (`session_notes.py:35`). |
| `GET` | `/api/session-notes/{session_id}` | None | `{"id": int, "notes": string, "version": int}` | Bearer Token | Loads notes on instructor mount (`session_notes.py:105`). |
| `POST` | `/api/sessions/recordings/upload-chunk`| `Multipart: {file, chunk_number, session_id, recording_id}` | `{"status": "chunk_received", "chunk_number": int}` | Bearer Token | Ingests 5s WebM chunk from MediaRecorder (`sessions.py:1006`). |
| `POST` | `/api/sessions/recordings/finalize` | `{"recording_id": str, "session_id": str, "total_chunks": int}` | `{"status": "processing", "recording_id": str}` | Bearer Token | Triggers background FFmpeg chunk merge (`sessions.py:1202`). |
| `GET` | `/api/sessions/recordings/{id}/status`| None | `{"status": "completed" \| "failed", "url": str}` | Bearer Token | Polls recording merge status (`sessions.py:1435`). |
| `GET` | `/api/learning-content/trainer` | Query: `?page=1&limit=50` | `List[LearningContentResponse]` | Bearer Token | Loads media sidebar materials (`learning_content.py:544`). |
| `GET` | `/api/learning-content/files/{filename}`| None | Binary File Stream (`FileResponse`) | None / Public | Streams image/video/PDF content to canvas (`learning_content.py:252`). |
| `POST` | `/api/sessions/{session_id}/feedback` | `{"rating": int, "feedback": str}` | `SessionFeedbackResponse` | Bearer Token | Submits learner rating on session exit (`sessions.py:527`). |

---

### Database Tables & Schema

#### 1. `whiteboard_states`
Defined in `app/models/whiteboard_state_model.py:14-54`:

```python
class WhiteboardState(Base):
    __tablename__ = "whiteboard_states"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(String(100), nullable=False, index=True) # No Foreign Key constraint!
    state_type = Column(String(20), nullable=False)              # 'drawing', 'item', 'pdf_annotation'
    item_id = Column(String(100), nullable=False, index=True)   # Unique stroke or item ID
    data = Column(JSONB, nullable=False)                        # JSONB state payload
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    is_active = Column(Boolean, default=True, nullable=False, index=True)

    __table_args__ = (
        Index('ix_whiteboard_session_active', 'session_id', 'is_active'),
        Index('ix_whiteboard_session_type', 'session_id', 'state_type', 'is_active'),
    )
```

- **Persistence Frequency & Debounce:**
  - **Drawing Strokes:** **Zero debounce**. Every single draw packet invokes `save_drawing_stroke()`, which performs `db.add()`, `await db.commit()`, and `await db.refresh()` synchronously (`whiteboard_crud.py:90-92`).
  - **Item Drag Updates:** Throttled on the frontend to 50ms intervals (`Whiteboard.jsx:2810: if (now - lastNetworkUpdateRef.current > 50)`).
  - **Session Notes:** Debounced on frontend to 2000ms (2 seconds) via `setTimeout` in `utils/instructorSession.js:595`.

#### 2. `session_notes`
Defined in `app/models/session_notes_model.py:14-55`:
- `id`: Integer, primary key
- `session_id`: ForeignKey("training_sessions.id", ondelete="CASCADE")
- `trainer_id`: ForeignKey("users.id")
- `notes`: Text (auto-saved text area content)
- `version`: Integer, default=1
- `is_finalized`: String(10), default="false"
- `created_at` / `updated_at`: DateTime

### Media Storage & Delivery
- Uploaded materials are stored locally in `uploads/learning_content/` or uploaded to AWS S3 (`s3://<bucket>/learning_content/`).
- Served via `GET /api/learning-content/files/{filename}` using FastAPI's `FileResponse` with `Accept-Ranges: bytes` enabled for video seeking.

---

## 7. Other Session Features

1. **Admission Flow:**
   - Learner connects $\to$ WebSocket triggers `peer_ready` to Trainer $\to$ `videoConferenceService.js:608` flags `pendingPeerReady = true` $\to$ Modal displays "Learner One wants to join" (`TrainerSession.jsx:510`).
   - Clicking **Admit** calls `state.videoService.admitParticipant()`, triggering WebRTC SDP offer creation.
   - Clicking **Reject** sends whiteboard message `{ type: "waiting_message", data: { text: "__ADMISSION_REJECTED__" } }`. Learner catches this in `LearnerSession.jsx:246` and kicks learner to dashboard.
2. **Freeze & Wait Overlay:**
   - Trainer clicks Freeze $\to$ sends RTC message `{ type: "freeze", frozen: true }`. Learner renders full-screen backdrop `div.freeze-overlay` ("❄️ Your whiteboard is FROZEN") and sets `pointer-events: none`.
3. **Prompter, Q&A Exercise, Glowing Bulb & Meters:**
   - Prompt level (0..100) and Reinforcement (0..100) meters are sent over RTC signaling socket (`prompt_meter`, `reinforcement_meter`).
   - Q&A Exercise (`components/session/Exercise.jsx`) streams the learner's answers character-by-character to the trainer via `exercise_answer_update`.
   - Glowing bulb in learner header lights up when trainer adjusts instructional prompt meters.
4. **Stickers, Reactions, Background Music, Stopwatch, & Calculator:**
   - **Stickers / Floating Animations:** Trainer clicks "Bubbles", "Smileys", "Balloons", or "Stars" $\to$ sends `floating_animations`. Particles float across learner screen; clicking pops them and sends `animation_popped` to play burst sounds.
   - **Background Music:** Trainer selects Music 1, 2, or 3 $\to$ sends `background_music`. Learner plays local runtime assets from `/public/music/track1.mp3`.
   - **Stopwatch:** `useStopwatch.js` dispatches `stopwatch_sync` on start/pause/reset.
   - **Calculator:** `Calculator.jsx` syncs numeric LCD display and button clicks over `calculator_operation`.
5. **Session Notes Auto-Save:**
   - Implemented in `utils/instructorSession.js:583-605`. Listens to `onChange` in notes textarea, debounces 2000ms, and calls `POST /api/session-notes/{session_id}`.
6. **Session Recording:**
   - Implemented in `janusServiceOptimized.js:1-794` (pure browser `MediaRecorder`, despite the Janus name).
   - Captures screen stream via `getDisplayMedia()`, mixes local and remote audio using Web Audio `AudioContext.createMediaStreamDestination()`.
   - Slices video into 5000ms (5s) WebM chunks and uploads to `POST /api/sessions/recordings/upload-chunk`.
   - On stop, calls `POST /api/sessions/recordings/finalize`. Backend `recording_merge_service.py` merges chunks using FFmpeg.
7. **Observer Support:**
   - Observers (e.g. Head Trainer) join `/ws/rtc/{session_id}` with `role: "observer"`.
   - Trainer receives `observer_joined`, automatically captures screen via `getDisplayMedia()`, mutes trainer mic track for observer, and creates a targeted WebRTC offer with `target="observer"`.

---

## 8. WebRTC Details

### Signaling Flow
1. **Initiator:** Trainer is the exclusive WebRTC offer initiator.
2. **Trigger:** Learner joins $\to$ server detects both roles present $\to$ sends `peer_ready` to Trainer $\to$ Trainer clicks Admit $\to$ calls `createOffer()`.
3. **Exchange:**
   - Trainer: `peerConnection.createOffer()` $\to$ `setLocalDescription()` $\to$ sends `offer` via `/ws/rtc`.
   - Learner: receives `offer` $\to$ `setRemoteDescription()` $\to$ `createAnswer()` $\to$ `setLocalDescription()` $\to$ sends `answer`.
   - Trainer: receives `answer` $\to$ `setRemoteDescription()`.
4. **ICE Candidate Handling:**
   - ICE candidates emitted via `onicecandidate` are sent over `/ws/rtc`.
   - If candidate arrives before `remoteDescription` is set, `videoConferenceService.js:825-835` pushes it into `pendingIceCandidates` queue and drains it after `setRemoteDescription`.

### STUN / TURN Configuration
Hardcoded in `hurshbintech-frontend/src/api/services/videoConferenceService.js:14-32`:

```javascript
const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    {
        urls: 'turn:103.192.199.59:3478',
        username: 'hurshbin',
        credential: 'SecureTurnPass2024!',
    },
    {
        urls: 'turn:103.192.199.59:3478?transport=tcp',
        username: 'hurshbin',
        credential: 'SecureTurnPass2024!',
    },
    {
        urls: 'turns:103.192.199.59:443?transport=tcp',
        username: 'hurshbin',
        credential: 'SecureTurnPass2024!',
    },
];
```

*Critical Security Risk:* **Production TURN IP and cleartext credentials (`SecureTurnPass2024!`) are hardcoded in client source code.**

### Camera and Mic Controls
- Tracks are acquired via `navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: true })`.
- Muting camera/mic does not tear down the connection; it toggles `track.enabled = false` directly on `MediaStreamTrack` (`videoConferenceService.js:310-340`).

---

## 9. State Management

### Main State Stores & Hooks

| Component / Hook | State Held | Written By | Read By |
| :--- | :--- | :--- | :--- |
| `useInstructorSessionState.js` | Tool mode, brush color, stroke size, bucket color, `canvasItems`, `buckets`, `selectedItems`, `remoteSelectedItemIds`, `toolAccess`, popup states | Trainer UI clicks, incoming socket events | `InstructorSessionLayout`, `Whiteboard`, tool ribbons |
| `Whiteboard.jsx` | `isDrawing`, `isDraggingItem`, `isResizingItem`, `dragOverBucketId`, local coordinate refs (`prevPosRef`) | Pointer event listeners (`mousedown`, `mousemove`) | Canvas 2D render context, item overlay elements |
| `LearnerSession.jsx` | `toolAccess` (`select`, `drag`, `draw`), `isFrozen`, `awaitingAdmission`, `admissionDenied`, `remoteStream` | WebRTC events, `tool_access` socket messages | `AttendeeSessionLayout`, `Whiteboard` |
| `MediaControlContext.jsx` | Active media item, play/pause state, current playback time, volume | Media popup player, `media_control` socket events | Video overlays, synced media players |

### Duplicated State & Race Conditions
1. **Duplicate Item Position State:** Item coordinates exist simultaneously in:
   - React state (`canvasItems` in `Whiteboard.jsx`)
   - Direct DOM inline styles (`style={{ left: ..., top: ... }}`)
   - PostgreSQL `whiteboard_states` table
   During fast dragging, local state and remote socket updates collide, causing visible rubber-banding.
2. **Mount Sizing Race Condition:** When a user rejoins, `whiteboard_restore` is dispatched immediately by the backend. If the browser has not finished layout calculation, `canvas.width` and `canvas.height` evaluate to `0`. `denormalizePoint` then maps all restored points to `(0, 0)`, wiping the drawing.
3. **Session Notes Auto-Save Collision:** If two tabs are open as Trainer, both execute debounced auto-save timers, overwriting each other's notes without version conflict checks.

---

## 10. Design and Styling

- **Design System Tokens:**
  - Header & Primary Accents: Deep Maroon / Burgundy (`#7a2222`, `#8B0000`, `#5c1818`).
  - Active States & Toggles: Emerald Green (`#22c55e`, `#16a34a`) and Royal Blue (`#3b82f6`).
  - Canvas Workspace: White (`#ffffff`) bordered by neutral gray (`#e5e7eb`).
  - Background Canvas Container: Dark Navy (`#0B132B`, `#111827`) in original LMS layout; pure white in recent trainer modifications.
- **Responsive Breakpoints:** Handled via Tailwind (`sm: 640px`, `md: 768px`, `lg: 1024px`, `xl: 1280px`).
- **Hardcoded Styles:** Extensive inline styles throughout `Whiteboard.jsx` and `InstructorSessionLayout.jsx`:
  - `resize-handle`: `zIndex: 21`, `width: 12px`, `height: 12px`, `background: #3b82f6`.
  - `bucket`: `border: 3px solid ${bucketColor}`, `borderRadius: '16px'`.
- **Reusable Components for Extraction:**
  - `Calculator.jsx` & `Calculator.css` (Self-contained calculator widget)
  - `StopwatchDisplay.jsx` & `useStopwatch.js` (Self-contained stopwatch timer)
  - `LivePdfViewer.jsx` (Self-contained PDF.js canvas renderer)
  - `MoveableVideoFeed.jsx` (Draggable picture-in-picture video container)

---

## 11. Dependencies on the Rest of the LMS

To extract Live Session Studio into a standalone React application, the following LMS dependencies must be detached or replaced with local room adapters:

1. **Authentication & Identity:**
   - Current: Reads `localStorage.getItem('access_token')` and `user_data` injected by the LMS login flow (`axios.js:15`).
   - Replacement: A simple role/profile picker or lightweight room token.
2. **LMS Session & Subscription Gates:**
   - Current: `sessions.py` verifies learner enrollment, active head-trainer relationships, and remaining subscription credit balance before allowing room entry (`sessions.py:655-670`).
   - Replacement: A standalone room lifecycle service (`/api/rooms`) keyed strictly by `room_id`, `trainer_id`, and `learner_id`.
3. **Learning Program & ILP Content:**
   - Current: `LearningContentSidebar.jsx` queries LMS learning goals and assigned ILP materials (`getAssignedLearningContent`).
   - Replacement: A standalone material upload endpoint (`/api/materials`) accepting direct image/PDF/video uploads.
4. **Global Messaging / Chat Widget:**
   - Current: Bottom-right floating chat widget (`ChatIconWidget.jsx`) imports the global LMS user directory and chat database.
   - Replacement: Remove or scope chat strictly to the two active session room participants.

---

## 12. Risks, Tech Debt and Gaps

### Priority 1: Critical Security Gaps
1. **Unauthenticated WebSockets:** `/ws/rtc/{session_id}` and `/ws/whiteboard/{session_id}` have **zero authentication checks**. Any external client can connect to any session ID, spoof `role: "trainer"`, send `clear_canvas`, or intercept WebRTC signaling.
2. **Hardcoded STUN/TURN Credentials:** `videoConferenceService.js:14-32` exposes a public TURN IP (`103.192.199.59`) and cleartext credentials (`SecureTurnPass2024!`) in client-side code.

### Priority 2: Architectural & Scalability Bottlenecks
3. **Synchronous Unthrottled DB Commits per Stroke:** Every single drawing segment sent over WebSocket executes `db.add()`, `await db.commit()`, and `await db.refresh()` (`websocket.py:437` $\to$ `whiteboard_crud.py:90-92`). Under continuous drawing (30-60 events/sec), PostgreSQL will suffer severe connection pool exhaustion and transaction lock contention.
4. **Learner Drawing Ephemerality (Data Loss):** The backend explicitly skips saving drawing strokes from non-controller roles (`websocket.py:415-417`). If a learner draws, their drawings exist only in volatile client memory and are lost upon page reload.
5. **Aspect Ratio Distortion:** Normalized coordinates (`x / width`, `y / height`) scale dimensions independently without locked aspect ratios or letterboxing. A circle drawn on a 16:9 screen distorts into an oval on a 4:3 screen.

### Priority 3: Technical Debt & Maintainability
6. **Monolithic Code Sprawl:** `Whiteboard.jsx` (5,183 lines) and `InstructorSessionLayout.jsx` (4,112 lines) combine canvas rendering, touch gestures, DOM overlay math, audio players, timers, and WebSockets in single files, creating high regression risk.
7. **No True Vector Eraser:** The eraser paints transparent masks with `destination-out` on the raster canvas rather than deleting vector strokes. Erased paths remain permanently in the database and replay memory.
8. **Zero Automated Tests:** No unit or integration tests exist for WebRTC signaling, WebSocket broadcasts, or canvas sync.

---

## 13. Questions for Architecture & Design Alignment

1. **Session Topology:** Will Live Session Studio remain strictly 1-to-1 (Trainer and Learner), or should the standalone architecture support 1-to-many classrooms or small group breakout sessions?
2. **Infinite Canvas Scene Graph:** When moving to an infinite canvas (pan and zoom), should we replace the native HTML5 canvas and HTML overlay architecture with a dedicated 2D scene graph engine (e.g. Konva, PixiJS, or tldraw)?
3. **Stroke Batching Strategy:** For infinite canvas persistence, can we batch strokes at `pointerup` (saving complete vector stroke paths) rather than writing every intermediate segment to the database?
4. **TURN Credential Rotation:** Should the standalone backend implement ephemeral TURN credentials via the TURN REST API (HMAC-SHA1 time-limited tokens) to eliminate hardcoded credentials?
5. **Standalone Content Management:** Should content materials uploaded in the standalone app be stored in local file storage or an S3-compatible object store (e.g. MinIO / Cloudflare R2)?

---

## Architecture Maturity Summary & Infinite Canvas Risks

The current Live Session Studio real-time implementation is a **functional prototype-grade system with serious production vulnerabilities**. While it successfully pairs WebRTC video with synchronized drawing, it achieves this through monolithic frontend components (`Whiteboard.jsx` at 5,183 lines), zero WebSocket authentication, hardcoded TURN credentials, and unthrottled synchronous database writes on every pointer move. 

When upgrading this architecture to an **infinite canvas with synchronized zoom and pan**, the 5 critical concerns are:
1. **Transformation Matrix & Coordinate Pipeline:** The current system relies on simple `0..1` normalized screen coordinates (`x / width`, `y / height`). An infinite canvas requires a shared World Coordinate Space with synchronized camera viewports (translation `panX, panY` and `zoom` scale factor), separating world coordinates from screen-space viewport coordinates.
2. **Hybrid Canvas vs. DOM Overlay Desynchronization:** Movable items (images, buckets, PDFs, text boxes) are currently rendered as HTML DOM elements overlaid on top of a single raster canvas. Syncing continuous pan and zoom across CSS transforms on hundreds of DOM nodes while keeping the raster canvas aligned creates major visual tearing and performance stutter; everything should be consolidated into a single unified scene graph.
3. **Stroke Ingestion & DB Throughput Bottleneck:** Writing individual line segments synchronously to PostgreSQL will instantly break under infinite canvas panning, where users generate continuous multi-stroke paths; persistence must transition to debounced, complete vector paths indexed by bounding box (R-tree or spatial chunking).
4. **Spatial Culling & Viewport Clipping:** The current system replays all historical strokes (`replayPaths`) on every resize. On an infinite canvas with hours of drawings, redrawing the entire scene graph on every frame will cause massive frame drops; the engine must implement spatial partitioning (viewport frustum culling) to render only objects inside the visible viewport.
5. **Independent vs. Locked Teacher Viewport:** In a pedagogical 1-to-1 session, architectural clarity is required on whether the Learner's pan/zoom is strictly slaved to the Trainer's camera viewport ("follow me" mode) or whether participants can pan independently with a "summon" button to bring the learner to the trainer's focus point.
