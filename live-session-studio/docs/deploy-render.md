# Deploy Live Session Studio on Render

This guide uses the existing `Pratik-dhangar/LMS_V1` repository and its
`live-session-studio` subdirectory. Nothing in the parent LMS needs deploying.
Prepared on 8 December 2026. Account provisioning and live acceptance remain your steps.

## 1. Hosting arrangement and limits

| Component | Where | Purpose |
| --- | --- | --- |
| Frontend + FastAPI + WebSocket | One free Render Docker web service | One HTTPS domain, same-origin API and WSS |
| Database | Free Render Postgres in the same region | Rooms, board data, notes and file metadata |
| STUN | `stun:stun.l.google.com:19302` | Discover network addresses; already configured |
| TURN | Separate Linux VM with public IPv4, or compatible managed TURN | Relay WebRTC when direct connections fail |

Render exposes one public HTTP port per web service, so coturn's public relay
ports cannot be hosted there. Browsers contact TURN directly; the Render API
only issues expiring credentials. STUN alone can work on some networks, but
TURN is needed for dependable calls across mobile networks and restrictive NATs.

Free Render is suitable for a trial with disposable files:

- Web services sleep after 15 minutes without inbound HTTP/WebSocket traffic;
  waking can take about a minute. They can also restart unexpectedly.
- Local files disappear on restart, redeploy or spin-down. The database does
  **not** contain uploaded PDF/image/video bytes. File metadata can remain while
  the corresponding file is gone. Do not use this default for valuable uploads.
- Free Postgres has 1 GB storage, expires after **30 days**, and has no backups.
  Upgrade or export before expiry. It is not a permanent free database.
- The app supports **one worker and one instance**. Deploy only outside live
  sessions: old and new processes may briefly overlap during replacement, and
  room state/tickets are in memory. Live peers must reconnect after restarts.
- Current v2 trainer room creation is public. `ENABLE_DEV_AUTH=false` disables
  the debugging token endpoint; it does not add trainer login or registration.
  Share this trial only with trusted testers. Authenticated trainer accounts and
  abuse protection are separate product work before broad public use.
- TURN VM/bandwidth/domain costs are separate from Render. No new provider
  account, domain or working relay has been provisioned by these repo changes.

Provider references: [Render free limits](https://render.com/docs/free),
[public ports](https://render.com/docs/web-services#port-binding),
[Blueprint fields](https://render.com/docs/blueprint-spec),
[coturn Docker instructions](https://github.com/coturn/coturn/tree/master/docker/coturn).

## 2. Put these changes on GitHub

From PowerShell in the repository root:

```powershell
Set-Location "D:\pratik'\lms-v1"
git status --short
git add live-session-studio
git diff --cached --stat
git diff --cached --check
git commit -m "Prepare Live Session Studio Render deployment"
git push origin main
```

Review the staged files before committing, especially if you have made additional
changes since this guide was prepared. Keep `.env`, uploads and the generated
`deploy/turn/turnserver.conf` out of Git. If you use another branch, push and
select that branch instead of `main` in the steps below.

## 3. Prepare TURN on a dedicated Ubuntu VM

Skip to section 4 only if you already have a TURN service supporting **TURN REST
HMAC-SHA1 shared-secret credentials**, and obtain its URLs and shared secret.
Fixed username/password credentials and provider API keys are not interchangeable
with `TURN_SECRET`. This app currently uses the shared-secret scheme.

For the included self-hosted setup, get a dedicated Ubuntu 24.04 VM with public
IPv4 and a domain you control. Prefer the same geography as your users. Do not
put another HTTPS server on this VM's port 443.

1. Create a DNS **A** record `turn.YOUR_DOMAIN` pointing to the VM public IPv4.
   Use DNS-only mode if using Cloudflare. Do not publish an AAAA record for this
   IPv4-only configuration.
2. In the VM provider firewall/security group, allow inbound:

   | Port | Protocol | Source |
   | --- | --- | --- |
   | 22 | TCP | Your administrator IP |
   | 80 | TCP | Internet; Let's Encrypt validation/renewal |
   | 443 | TCP | Internet; TURN over TLS |
   | 3478 | UDP and TCP | Internet; STUN/TURN |
   | 49160–49260 | UDP | Internet; relayed media |

   Allow outbound UDP media to Internet peers and DNS/HTTPS for setup. TURN uses
   these UDP relay ports even when the client connects using TCP or TLS.
3. SSH to the VM and install dependencies. These commands use Ubuntu's Docker
   packages; use a VM image with Docker Compose v2 if yours lacks the plugin.

   ```bash
   sudo apt-get update
   sudo apt-get install -y docker.io docker-compose-v2 certbot git python3
   sudo systemctl enable --now docker
   ```

4. Clone the repository (authenticate privately if it is private), then enter:

   ```bash
   git clone https://github.com/Pratik-dhangar/LMS_V1.git
   cd LMS_V1/live-session-studio/deploy/turn
   ```

5. Obtain a certificate, replacing the hostname and email:

   ```bash
   sudo certbot certonly --standalone --preferred-challenges http \
     -d turn.YOUR_DOMAIN --agree-tos -m YOUR_EMAIL --no-eff-email
   ```

6. Generate the private relay configuration:

   ```bash
   python3 configure.py
   ```

   Enter the DNS hostname, VM public IPv4 and VM interface IPv4. Use `ip -4 addr`
   to find the interface address. On NAT-based clouds the interface address is
   usually private; the generator writes `external-ip=PUBLIC/PRIVATE`. If the
   interface owns the public address, enter that address for both prompts.
   Enter an independently generated secret of at least 32 characters or press
   Enter to generate one. The generator writes a private `turnserver.conf` and
   prints only the URLs. Read `static-auth-secret` privately from that file to
   copy into Render; never send the file or secret to chat or commit it.

7. If UFW is active, permit the same ports. Keep SSH allowed before enabling
   UFW; mirror these rules in the cloud firewall as well:

   ```bash
   sudo ufw allow OpenSSH
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw allow 3478/tcp
   sudo ufw allow 3478/udp
   sudo ufw allow 49160:49260/udp
   sudo docker compose config --quiet
   sudo docker compose up -d
   sudo docker compose logs --tail=50
   ```

   Resolve any certificate, bind, or external-IP errors before using the relay.
   The image is pinned to `coturn/coturn:4.19.2-r0`; review upstream releases
   when maintaining the VM. Port range and quotas target a small trial.

8. Arrange certificate reload after renewal. Run this once from `deploy/turn`:

   ```bash
   TURN_COMPOSE_PATH="$(pwd)/compose.yaml"
   printf '#!/bin/sh\n/usr/bin/docker compose -f "%s" restart coturn\n' \
     "$TURN_COMPOSE_PATH" | sudo tee /etc/letsencrypt/renewal-hooks/deploy/restart-coturn >/dev/null
   sudo chmod 755 /etc/letsencrypt/renewal-hooks/deploy/restart-coturn
   sudo systemctl enable --now certbot.timer
   sudo certbot renew --dry-run
   ```

   Keep TCP 80 reachable for renewal. To test the restart hook itself, run
   `sudo /etc/letsencrypt/renewal-hooks/deploy/restart-coturn` outside live calls.
   A renewal restart interrupts any relayed calls currently using this VM.

Use these Render values, substituting the real hostname:

```dotenv
TURN_URLS=turn:turn.YOUR_DOMAIN:3478?transport=udp,turn:turn.YOUR_DOMAIN:3478?transport=tcp,turns:turn.YOUR_DOMAIN:443?transport=tcp
TURN_SECRET=<the exact static-auth-secret from turnserver.conf>
TURN_TTL_SECONDS=43200
```

The 12-hour lifetime covers the current 8-hour trainer/4-hour learner token
lifetimes; the frontend currently fetches ICE credentials when constructing the
peer connection, without periodic TURN credential refresh. Never put this shared
secret into `VITE_*` variables. Only expiring username/password pairs go to peers.

## 4. Deploy using the Render Blueprint (recommended)

1. Sign in at [Render Dashboard](https://dashboard.render.com/).
2. Click **New → Blueprint**, connect GitHub and select **LMS_V1**.
3. Select the branch containing the deployment changes (currently `main`).
4. Set **Blueprint Path** to `live-session-studio/render.yaml`.
5. Supply the two prompted secrets/config values: `TURN_URLS` and `TURN_SECRET`
   from section 3. Both must be set for reliable cross-network media.
6. Review the resources: **one free web service** and **one free Postgres**,
   both **Singapore**. If you already have a free database in the workspace,
   Render's one-free-database limit prevents a second one: use the manual setup
   below with an appropriate existing dedicated database, or another workspace.
7. Create/apply the Blueprint. Render links the internal database URL, generates
   two independent secrets and builds the Docker image. The web process runs
   all Alembic migrations before starting Uvicorn. No shell command is needed.
8. Wait for **Live**. Logs should show migrations through `0008_v2_stroke_tool`,
   then Uvicorn listening on `0.0.0.0:10000`. `/readyz` must return 200.
9. Open the **actual HTTPS URL shown by Render**. Service names are not globally
   unique; do not assume the URL is exactly `live-session-studio.onrender.com`.

The Blueprint deliberately disables automatic code deploys. After later pushes,
use **Manual Deploy → Deploy latest commit** outside live sessions. Blueprint
configuration sync is separate from automatic code deploys.

If you extract this folder into a **new standalone Git repository**, change
`rootDir: live-session-studio` to `rootDir: .` in `render.yaml`, and choose
`render.yaml` as Blueprint Path. No other path changes are needed.

## 5. Environment variables

The Blueprint handles every row except the two TURN inputs. For manual service
creation, start from `deploy/render.env.example` and replace all placeholders.

| Variable | Exact value / source |
| --- | --- |
| `APP_ENV` | `production` |
| `DATABASE_URL` | Database's **Internal Database URL**, auto-linked by Blueprint |
| `JWT_SECRET` | Blueprint-generated; otherwise independently generate 64 hex characters |
| `FILE_SIGNING_SECRET` | A second independent generated secret; retain across deployments |
| `ENABLE_DEV_AUTH` | `false` |
| `ENABLE_LEGACY_WS` | `false` |
| `BACKEND_CORS_ORIGINS` | `[]` for this same-origin deployment |
| `ICE_SERVERS_JSON` | `[{"urls":["stun:stun.l.google.com:19302"]}]` |
| `TURN_URLS` | All three URLs from section 3, comma-separated |
| `TURN_SECRET` | Exact coturn shared secret, at least 32 characters |
| `TURN_TTL_SECONDS` | `43200` |
| `ASSET_STORAGE` | `local` for disposable trial files |
| `ASSET_DIR` | `/tmp/studio-assets` |
| `UPLOADS_DIR` | `/tmp/uploads` |
| `RECORDINGS_DIR` | `/tmp/uploads/recordings` |
| `FFMPEG_PATH` | `ffmpeg` (installed inside image) |

`PORT` is supplied by Render. `WEB_DIST_DIR=/app/web-dist` is set by the image.
No `VITE_*`, `SECRET_KEY`, `STUN_SERVERS`, `TURN_USERNAME`, `TURN_CREDENTIAL`,
`VITE_WS_URL` or test database variables are needed. The standalone root
`.env.example` contains older local-development options; it is not the cloud
environment contract. Never copy your local server `.env` into Render.

To generate manual secrets locally, run twice and store each output privately:

```powershell
live-session-studio\apps\server\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))"
```

Rotating JWT secrets invalidates existing room tokens. Keep existing secrets
unless deliberately rotating them. If adding a separate frontend origin later,
set `BACKEND_CORS_ORIGINS` to a JSON array of exact HTTPS origins and rebuild with
the correct `VITE_API_URL`; the current image is intentionally same-origin.

### Manual dashboard alternative

Create a **Postgres** database first (Free, Singapore), using a fresh dedicated
database and user. Then create **Web Service** from `LMS_V1` with:

| Setting | Value |
| --- | --- |
| Branch | `main` or your deployment branch |
| Root Directory | `live-session-studio` |
| Language/runtime | Docker |
| Dockerfile Path | `./Dockerfile` |
| Docker build context | `.` relative to Root Directory |
| Docker command | Leave empty; use image default |
| Instance | Free |
| Region | Singapore, matching database |
| Health Check Path | `/readyz` |
| Auto Deploy | Off |

Set all environment rows above. Copy the **internal** database URL as-is; the
app converts `postgresql://` to its async driver. Restrict database external
access if you don't need it. Keep one instance and one worker.

## 6. Verify the live deployment end to end

Use the actual Render hostname in these PowerShell commands:

```powershell
$studioUrl = 'https://YOUR-ACTUAL-SERVICE.onrender.com'
Invoke-RestMethod "$studioUrl/healthz"
Invoke-RestMethod "$studioUrl/readyz"
```

Expect `status=ok` and `status=ready,database=ok`. Then:

1. Open `/` as trainer. Create a room and copy the invitation link.
2. Open the invitation on a second device/browser, preferably mobile data while
   the trainer uses Wi-Fi. Enter the learner name, request to join and admit
   the learner as trainer. Confirm bidirectional audio/video.
3. Draw, erase, undo and upload a small PDF/image. Confirm peer synchronization.
4. Refresh the learner's `/session/...` page and rejoin. This also verifies SPA
   hosting and token continuity. Confirm the room board reloads.
5. In browser DevTools confirm the `/ws/v2/...` request upgrades to WSS (101),
   and there are no localhost API URLs or insecure-content errors.
6. Verify authenticated ICE configuration without printing tokens:

   ```powershell
   $room = Invoke-RestMethod -Method Post "$studioUrl/api/v2/rooms" -ContentType 'application/json' -Body '{}'
   $ice = Invoke-RestMethod "$studioUrl/api/v2/ice-servers" -Headers @{Authorization="Bearer $($room.trainerToken)"}
   $ice.iceServers | Select-Object urls
   Remove-Variable room,ice
   ```

   This creates a disposable room. Expect STUN plus three TURN URLs. An
   unauthenticated request should return 401. URLs/credentials being returned
   proves configuration only; it does not prove relay traffic succeeds.
7. Prove relay connectivity: use browser WebRTC diagnostics (`chrome://webrtc-internals`)
   and inspect the selected candidate pair during an actual two-device call.
   A candidate type `relay` proves TURN is carrying traffic. If the connection
   is direct, it has not exercised TURN. For an independent allocation check,
   locally use a trusted Trickle ICE test with a freshly issued expiring TURN
   username/password, policy **relay**, and test each URL separately. Expect a
   relay candidate for UDP 3478, TCP 3478 and TLS 443. Do not paste the shared
   secret into any ICE test. A full forced-relay two-peer call remains the
   strongest media test; candidate gathering alone is weaker evidence.
8. End the session. Do not redeploy during an active class. Later verify that a
   redeploy preserves database board state; local file persistence is explicitly
   unsupported by the free configuration.

## 7. Durable files and ongoing use

For lasting v2 PDF/image/video assets while retaining a free web service, the
app already supports private S3-compatible storage. Create a bucket and a
restricted service credential, then add:

```dotenv
ASSET_STORAGE=s3
ASSET_S3_BUCKET=YOUR_PRIVATE_BUCKET
ASSET_S3_REGION=YOUR_BUCKET_REGION
ASSET_S3_ENDPOINT=https://YOUR_S3_COMPATIBLE_ENDPOINT
AWS_ACCESS_KEY_ID=YOUR_RESTRICTED_ACCESS_KEY
AWS_SECRET_ACCESS_KEY=YOUR_SECRET_KEY
```

For AWS S3, omit `ASSET_S3_ENDPOINT`; use the actual AWS region. For another
provider, use its documented region and endpoint. Grant only object read/write/
delete and multipart-upload operations needed for that bucket. Do not make
the bucket public: the API streams authorized byte ranges. Browser bucket CORS
is unnecessary because uploads/downloads pass through FastAPI.

This protects **v2 studio assets only**. Legacy materials, chat attachments and
recording files still use local paths. For those, use a paid Render web service
with a persistent disk (e.g. mount `/var/data`, set `UPLOADS_DIR=/var/data/uploads`,
`RECORDINGS_DIR=/var/data/uploads/recordings`, `ASSET_DIR=/var/data/studio-assets`),
or implement object storage for those paths separately. FFmpeg merging large
recordings can exceed the free service's CPU/RAM; the image installing FFmpeg
does not prove large-recording capacity.

Upgrade/export the database before day 30. Use a database backup process for
valuable data, monitor TURN bandwidth, certificate renewal and instance health.
Scaling beyond one process requires shared room state and cross-instance message
routing; changing the Render plan alone does not implement that architecture.

## 8. Troubleshooting

| Symptom | Check |
| --- | --- |
| Blueprint file not found | GitHub branch contains changes; Blueprint Path includes `live-session-studio/` |
| Dockerfile/package file missing | Existing repo Root Directory is `live-session-studio`; context is `.` |
| Startup fails before port opens | Migration error, database internal URL/region, strong JWT/TURN secret |
| `/readyz` is 503 | Postgres connectivity or free-database expiry |
| `/join` or refresh returns 404 | Image has built `/app/web-dist`; use the supplied Docker default command |
| Camera permission unavailable | Actual HTTPS URL, browser permissions and supported device |
| Board works but video does not | Test TURN allocation, public/private IP mapping, firewall UDP relay range |
| TLS TURN fails | DNS-only A record, valid matching cert, port 443 listener and renewal hook |
| Files missing after waking | Free local storage was discarded; use S3 for v2 or paid disk |
| Existing room token rejected | JWT secret changed/expired token; start a fresh session |

## 9. Verification performed locally

Passed on 8 December 2026:

- `npm run build --workspace=@live-session-studio/web` (TypeScript and Vite).
- `pytest apps/server/tests/test_web_hosting.py apps/server/tests/test_healthz.py`:
  3 passing tests. Hosting coverage preserves API and missing-asset 404 behavior.
- Ruff on the new hosting module, hosting test and TURN config generator.
- `npm run test:turn`: no hard-coded TURN credentials in Studio source.
- Blueprint YAML structure parse and `docker compose -f deploy/turn/compose.yaml config --quiet`.
- `docker build -t live-session-studio:render-check .`: complete Linux image build.
- Fresh isolated PostgreSQL 16 + production-mode image startup: all migrations
  through `0008_v2_stroke_tool`, database readiness, built root/join/session pages,
  API 404s, ICE authentication and disabled debug token endpoint.
- Existing `scripts/smoke_ws.py --base-url http://127.0.0.1:18092`: create, join,
  admit, ticket-based WebSockets, trainer/learner drawing and reconnect restoring
  both strokes.
- Container restart: migrations reran safely, readiness returned 200 and both
  strokes remained in PostgreSQL. Disposable test containers/volume/network were
  removed afterward.

This is deployment-focused verification, not a rerun of the complete product
test suite. Render deployment, real relay allocations, VM certificate renewal
and two-device media must be verified against the resources you provision.
