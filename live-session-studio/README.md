# Live Session Studio

A self-contained, standalone virtual classroom and live conference platform extracted from the LMS application. Built with **React 19 / Vite**, **FastAPI**, and **PostgreSQL**.

For cloud hosting, follow [the end-to-end Render deployment guide](docs/deploy-render.md).
The included `render.yaml` deploys one Docker web service and a free PostgreSQL database;
`deploy/turn/` prepares a separate coturn relay VM for cross-network calls.

- **Frontend URL**: `http://localhost:5174`
- **Backend URL**: `http://localhost:8002` (API: `http://localhost:8002/api`)
- **WebSocket URL**: `ws://localhost:8002`
- **Database**: `live_session_studio` on port 5432 (User: `lss_user`)

## Start a Studio session locally

With the local PostgreSQL database and server virtual environment set up, run these commands from the `live-session-studio` directory in PowerShell:

```powershell
Push-Location apps/server
.\.venv\Scripts\python.exe migrate.py
Pop-Location
npm run dev
```

Open [Studio](http://127.0.0.1:5174), create a room, and enter as the trainer. In a separate browser profile or private window, open the copied invite link or enter the code at [Join room](http://127.0.0.1:5174/join). Admit the learner, then open **Content** and upload an image. Click its thumbnail to place it in the centre of the current board view, or drag it onto the board.

---

## Key Features

1. **Passwordless Demo Authentication**:
   - Role-based login (Trainer / Learner) with named demo profiles.
   - Tab-isolated JWT storage using `sessionStorage` (`lss_access_token` and `lss_user`).
   - Multiple browser tabs can run simultaneously as Trainer, Learner One, and Learner Two without cross-tab session pollution.

2. **Targeted Room Pairing & Polling**:
   - Trainer selects a learner and creates an active paired room (`POST /api/rooms`).
   - Learner dashboard polls for incoming invitations on a 3-second interval (`GET /api/invitations/mine`).
   - Invitations are targeted exclusively to the selected learner; unselected learners see an empty list and cannot access or guess the room.
   - Idempotent: re-starting with the same learner returns the existing room.
   - Conflict-safe: starting with a second learner while a session is active returns HTTP 409.

3. **Admission Lifecycle & WebRTC Live Core**:
   - Learner clicks "Join" to request admission (`join_requested`).
   - Trainer receives an admission prompt and can **Admit**, **Reject**, or **Remove** the learner.
   - WebRTC offer/answer/ICE signaling and whiteboard state restoration wait until trainer admission is granted.
   - Full rejoin support if learner refreshes or disconnects.

4. **Synchronized Whiteboard & Classroom Tools**:
   - Multi-color pens, variable pen sizes (1–99), and eraser.
   - "Erase All" clears pen strokes while preserving items and background content; "Clear All" resets the full board.
   - Movable items, text boxes, and buckets with percentage-based coordinate normalization (1000x1000 grid).
   - Material upload and library (PDF documents, images, video, audio).
   - PDF viewer (`pdfjs-dist@4.10.38`) with page sync and per-page annotations.
   - Video and audio synchronization (play, pause, seek, open, close).
   - Embedded YouTube player popup.
   - Interactive exercises with real-time question/answer sync.
   - Synchronized stopwatch and calculator with trainer-controlled permission.
   - Background music player and synthesized sound feedback.
   - Floating reactions (bubbles, smileys, balloons, stars) and celebration confetti.
   - Direct room-scoped text and file chat messaging.

5. **Cleaned Layout**:
   - The entire legacy Learning Program panel has been removed from desktop and mobile views.
   - Remote video feed is cleanly retained in the left sidebar layout container with a 4:3 aspect ratio.

6. **Session Notes, Recording & Feedback**:
   - Auto-saved session notes (2s debounce) persisted directly to PostgreSQL.
   - In-browser chunked WebM video recording upload and FFmpeg concat demuxer merge into a ready video file.
   - 1–5 star learner feedback rating.

---

## Native Windows Quickstart

To run the entire standalone application on Windows:

1. Double-click or run:
   ```cmd
   setup-local.bat
   ```
   This script will:
   - Ensure the PostgreSQL database server is running.
   - Verify/create the `lss_user` user and `live_session_studio` database.
   - Activate the Python virtual environment and run database migrations (`alembic upgrade head`).
   - Install frontend npm dependencies if needed.
   - Launch the FastAPI backend on `http://localhost:8002` and the Vite dev server on `http://localhost:5174`.

2. Open two separate browser tabs or windows:
   - **Tab 1**: Navigate to `http://localhost:5174/login`, select **Trainer**, choose **Trainer Demo**, and log in.
   - **Tab 2**: Navigate to `http://localhost:5174/login`, select **Learner**, choose **Learner One**, and log in.

3. In Tab 1 (Trainer), select **Learner One** and click **Start Live Session**.
4. In Tab 2 (Learner), see the invitation card appear and click **Join Session**.
5. In Tab 1 (Trainer), accept the admission modal to bring the learner into the live classroom!

---

## Running Verification Tests

An automated verification test suite covers all acceptance criteria:

```powershell
.\live-session-studio\backend\.venv\Scripts\python.exe scripts\verify_live_session_parity.py
```

All 16 automated integration tests run against the live backend and verify:
- Backend health
- Passwordless demo authentication
- Trainer learner selection
- Paired room creation & idempotency
- Conflict gate (HTTP 409)
- Targeted invitation polling & isolation
- Cross-room 403 barriers
- Admission / reject / remove / rejoin lifecycle
- WebSocket token authentication & message relay
- Materials upload and file serving
- Session notes persistence
- 5-star feedback submission
- Direct chat messaging
- Recording chunk upload & FFmpeg finalization
- Room end & clean teardown

---

## Project Structure

```
live-session-studio/
├── backend/
│   ├── alembic/                  # Database migrations
│   ├── app/
│   │   ├── api/endpoints/        # demo, rooms, materials, uploads, notes, recordings, chat, websocket
│   │   ├── core/                 # config, deps
│   │   ├── crud/                 # whiteboard_crud
│   │   ├── db/                   # async session setup
│   │   ├── models/               # SQLAlchemy models
│   │   ├── services/             # recording_merge_service
│   │   └── utils/                # url_helpers
│   ├── main.py                   # FastAPI app entry point
│   └── requirements.txt          # Pinned backend dependencies
├── frontend/
│   ├── src/
│   │   ├── api/                  # axios, sessionService, whiteboardService, videoConferenceService, chatApi
│   │   ├── components/           # Whiteboard, Calculator, Stopwatch, MediaPopup, YouTubePopup, etc.
│   │   ├── context/              # AuthContext, ChatContext, MediaControlContext
│   │   ├── hooks/                # useInstructorSessionState, useInstructorEffects, useInstructorHandlers
│   │   ├── pages/                # LoginPage, TrainerDashboard, LearnerDashboard, TrainerSession, LearnerSession
│   │   ├── styles/               # session.css, index.css, Tailwind styles
│   │   └── utils/                # urlHelper, drawingSync, feedbackSounds, sessionActivityTracker
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── docs/
│   ├── EXECUTION_STATUS.md       # Phase-by-phase status
│   └── PARITY_RESULTS.md         # 25-row evidence matrix
├── setup-local.bat               # Single-command Windows startup
└── README.md
```

---

## v2 Backend Architecture & Auth Flow

The v2 backend (`apps/server/app/v2/`) implements Protocol v1 over `/api/v2` and `/ws/v2`:

### Auth & Admission Flow (Phase 2c)
1. **Create Room (Trainer):** `POST /api/v2/rooms` returns `{ roomId, trainerToken, learnerJoinCode }` (8-char unambiguous join code, expires on room end or after 24h).
2. **Join / Rejoin (Learner):**
   - `POST /api/v2/rooms/{roomId}/join` (rate-limited: 5 attempts/min per IP & room) with `{ joinCode, displayName }` creates a stable `sub` UUID and returns `{ learnerToken (4h exp), state: "waiting" }`. Returns `409` after the learner is admitted.
   - `POST /api/v2/rooms/{roomId}/rejoin` exchanges a valid unexpired `learnerToken` for a fresh one with the same `sub`.
3. **WebSocket Ticket:** `POST /api/v2/rooms/{roomId}/ws-ticket` (room JWT in `Authorization: Bearer`) returns a single-use 30-second `{ ticket, expiresIn }`.
4. **Connect WebSocket:** Both peers connect to `WS /ws/v2/{roomId}?ticket=<ticket>` (`?token=` is accepted only when `ENABLE_DEV_AUTH=true`). Role, `roomId`, and `sub` are derived strictly from the ticket/JWT (`4401` on invalid/expired/wrong-room; `4409` replaces same `sub`; `4403` refuses different `sub` on an occupied slot).
5. **Waiting Gate & Admission:** While `waiting`, the learner receives only `peer` updates; mutations return `ERR_NOT_ADMITTED`. Trainer calls `POST /api/v2/rooms/{roomId}/admit`, `/reject`, or `/end` with `Authorization: Bearer <trainerToken>`. On `end`, the write-behind buffer flushes, sockets close with `4410`, the room is evicted from memory, and becomes read-only.
6. **ICE Servers:** `GET /api/v2/ice-servers` (token required) issues ephemeral HMAC-SHA1 TURN REST credentials (`<expiry>:<roomId>`, 3600s TTL), or STUN-only servers if `TURN_URLS`/`TURN_SECRET` are unset.
7. **Observability & Readiness:**
   - Every v2 log line includes `[roomId=<id> role=<role>]`. `RedactSecretsFilter` redacts `token=` and `ticket=` values from application and Uvicorn access logs.
   - `GET /readyz` verifies PostgreSQL connectivity (`SELECT 1`), returning `200` when ready or `503` if unavailable.

### v2 Environment Variables
| Variable | Default | Description |
|---|---|---|
| `APP_ENV` | `development` | Set to `production` to enforce strict `JWT_SECRET` and `TURN_SECRET` (>= 32 chars, no defaults). |
| `JWT_SECRET` | Auto-generated (dev) | HS256 signing secret for v2 room JWTs (`SECRET_KEY` is a deprecated alias). |
| `TURN_URLS` | `""` | Comma-separated or JSON array of TURN server URLs. |
| `TURN_SECRET` | `""` | Shared secret for TURN REST HMAC-SHA1 credentials (required in production if `TURN_URLS` is set). |
| `TURN_TTL_SECONDS` | `3600` | Ephemeral TURN credential TTL in seconds. |
| `ENABLE_LEGACY_WS` | `false` | Mount legacy `/ws/rtc` and `/ws/whiteboard` endpoints when `true`. |
| `ENABLE_DEV_AUTH` | `false` | Enable `POST /api/v2/auth/token` and `?token=` WS auth when `true`. |
| `WS_HEARTBEAT_INTERVAL` | `20.0` | Idle seconds before server sends an `ephemeral` `ping`. |
| `WS_HEARTBEAT_TIMEOUT` | `10.0` | Seconds to wait for `pong` before dropping socket (`4408`). |
| `WRITE_BEHIND_FLUSH_INTERVAL` | `1.0` | Background DB flush cadence in seconds (exponential backoff 1s..30s on failure). |
| `ROOM_IDLE_EVICT_SECONDS` | `600.0` | Seconds of zero-socket idle time after flush before evicting room from memory. |

### Scaling Limitation (Single Instance Only)
> **Note:** `app/v2` holds authoritative room state, connection registries, and the write-behind flush buffer in process memory. It is **single-instance only** today; multi-worker / multi-node deployment will require Redis Pub/Sub + shared state in a future phase.

### Running the v2 Smoke Test
```powershell
# In-process (no running server required)
apps\server\.venv\Scripts\python.exe scripts\smoke_ws.py --in-process

# Against a running server on port 8002
apps\server\.venv\Scripts\python.exe scripts\smoke_ws.py --base-url http://127.0.0.1:8002
```

### Local Docker Postgres & Test Database
Start PostgreSQL via Docker Compose from `live-session-studio/`:
```bash
docker compose up -d postgres
```
Expected `DATABASE_URL` (in `apps/server/.env`):
```env
DATABASE_URL=postgresql+asyncpg://lss_user:lss_local_pass@127.0.0.1:5432/live_session_studio
```
Server tests (`pytest`) use a separate test database `lss_test`:
```env
TEST_DATABASE_URL=postgresql+asyncpg://lss_user:lss_local_pass@127.0.0.1:5432/lss_test
```
Create `lss_test` once if needed:
```bash
docker exec lss-postgres psql -U lss_user -d live_session_studio -c "CREATE DATABASE lss_test;"
```
