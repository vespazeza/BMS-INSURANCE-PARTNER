# Persistence Backend (Docker) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the 5 existing `.dc.html` prototype pages a real Express + PostgreSQL backend, running via `docker compose up`, so registrations, video uploads, downloads and admin views persist for real.

**Architecture:** Single Node/Express app (`server/`) serves the existing static `.dc.html` files/`_runtime/` AND a REST API under `/api/*`, backed by Postgres. Uploaded video files land on a Docker volume (`server/uploads/`), served back by the same app. Each `.dc.html` page's inline `<script type="text/x-dc">` class is edited to call the API via `fetch` instead of mutating local-only mock state; visual markup/CSS is untouched.

**Tech Stack:** Node.js 20, Express, `pg` (node-postgres), `multer` (file upload), PostgreSQL 16, Docker + Docker Compose.

**Spec:** [docs/superpowers/specs/2026-12-24-persistence-design.md](../specs/2026-12-24-persistence-design.md)

## Global Constraints

- Must run end-to-end with a single `docker compose up` (per spec Approach).
- No auth/login for admin pages this round (spec Non-goals).
- No public hosting/HTTPS this round — local/LAN only (spec Non-goals).
- CSV export button stays a mock message (spec Non-goals).
- Do not change the visual layout/CSS of any `.dc.html` file — only the `<script data-dc-script>` logic.
- Email validation: `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` (from Main.dc.html / Videos.dc.html, must match existing behavior).
- Phone validation: `/^\d{9,10}$/` after stripping spaces/dashes (from Main.dc.html).
- registrants.email is unique (spec Data model).

## Review Focus

- Duplicate registration: submitting the same email twice must not crash or silently duplicate — must return a clear "already registered" response, since `email` is UNIQUE and the frontend currently has no duplicate handling.
- Unlock with an email that never registered: `Videos.dc.html` must show the existing "กรอกอีเมลให้ถูกต้อง"/locked state rather than unlocking, since the current mock always unlocks on any well-formed email.
- Downloading/viewing a video that is a draft (`is_live = false`) must not be servable to a public `GET /api/videos/:id/file`, since `AdminVideos.dc.html` lets admins keep drafts unpublished.
- Uploading a non-video file to `POST /api/admin/videos`: server must reject it server-side (not just trust the frontend's `accept="video/*"` / `/^video\//.test(f.type)` client check), since a direct API call bypasses the browser input.
- Empty database on first run (`AdminSummary.dc.html` / `AdminPeople.dc.html`): summary counts and lists must render as zero/empty, not throw, since the current mock always assumes non-empty sample data (`got = 101` hardcoded).

---

## File Structure

- Create `server/package.json` — deps: express, pg, multer
- Create `server/db.js` — pg Pool + `init()` that runs `schema.sql` on startup
- Create `server/schema.sql` — `registrants`, `videos`, `video_events` tables (idempotent `CREATE TABLE IF NOT EXISTS`)
- Create `server/index.js` — Express app: static file serving from repo root, mounts routes, starts server, calls `db.init()`
- Create `server/routes/register.js` — `POST /api/register`
- Create `server/routes/videos.js` — `GET /api/videos`, `POST /api/unlock`, `GET /api/videos/:id/file`
- Create `server/routes/admin.js` — `GET/POST /api/admin/videos`, `PATCH/DELETE /api/admin/videos/:id`, `GET /api/admin/registrants`, `GET /api/admin/summary`
- Create `server/Dockerfile`
- Create `docker-compose.yml` (repo root)
- Create `.dockerignore`, append `server/uploads/` and `server/node_modules/` to `.gitignore`
- Modify `Main.dc.html` — script block: `submit` posts to `/api/register`
- Modify `Videos.dc.html` — script block: `unlock` calls `/api/unlock`, video list loads from `/api/videos`, `get*` hits `/api/videos/:id/file?email=`
- Modify `AdminVideos.dc.html` — script block: load/upload/toggle/delete via `/api/admin/videos*`
- Modify `AdminPeople.dc.html` — script block: load rows from `/api/admin/registrants?q=`
- Modify `AdminSummary.dc.html` — script block: load stats from `/api/admin/summary?days=`

---

## Task 1: Docker + Postgres + Express skeleton

**Files:**
- Create: `server/package.json`, `server/db.js`, `server/schema.sql`, `server/index.js`, `server/Dockerfile`
- Create: `docker-compose.yml`, `.dockerignore`
- Modify: `.gitignore`
- Test: manual curl (no unit test framework for this infra-only task)

**Interfaces:**
- Produces: `db.js` exports `pool` (pg Pool instance) and `async function init()` (runs `schema.sql`, idempotent) — later tasks `require('../db').pool`.
- Produces: `index.js` creates the Express `app`, serves static files from repo root (`express.static(path.join(__dirname, '..'))`), listens on `process.env.PORT || 3000`, and exposes `app.use('/api', ...)` mount points that later tasks attach routers to via `app.use('/api/register', require('./routes/register'))` etc. (Task 1 only wires a `GET /api/health` stub returning `{ ok: true }`.)
- Produces: Postgres reachable at service name `db` on port 5432 inside the compose network, database `bms`, user/password from `POSTGRES_USER`/`POSTGRES_PASSWORD` env vars in `docker-compose.yml`.

- [ ] **Step 1: Write `server/schema.sql`**

```sql
CREATE TABLE IF NOT EXISTS registrants (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  company TEXT NOT NULL,
  role TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  consent BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS videos (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  filename TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  is_live BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS video_events (
  id SERIAL PRIMARY KEY,
  registrant_email TEXT NOT NULL,
  video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  event TEXT NOT NULL CHECK (event IN ('view', 'download')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

- [ ] **Step 2: Write `server/db.js`**

`async function init()` reads `schema.sql` with `fs.readFileSync` and runs it via `pool.query`. `pool` is built from `process.env.DATABASE_URL` (compose will set this to `postgres://<user>:<pass>@db:5432/bms`).

- [ ] **Step 3: Write `server/package.json`**

Dependencies: `express`, `pg`, `multer`. `main: index.js`, `scripts.start: node index.js`.

- [ ] **Step 4: Write `server/index.js`**

```js
const express = require('express');
const path = require('path');
const db = require('./db');
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, '..')));
app.get('/api/health', (req, res) => res.json({ ok: true }));
const PORT = process.env.PORT || 3000;
db.init().then(() => app.listen(PORT, () => console.log('listening on', PORT)));
```

- [ ] **Step 5: Write `server/Dockerfile`**

Node 20-alpine base, `COPY server/package.json`, `npm install --production`, `COPY server/ .`, `CMD ["node", "index.js"]`. Working dir such that `express.static` reaching `..` resolves to the repo root — so Task's Dockerfile must `COPY . /app` (whole repo, not just `server/`) and set `WORKDIR /app/server`, run `npm install --prefix /app/server`.

- [ ] **Step 6: Write `docker-compose.yml`**

Two services: `db` (image `postgres:16-alpine`, env `POSTGRES_DB=bms`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, volume `pgdata:/var/lib/postgresql/data`), `app` (build context `.`, dockerfile `server/Dockerfile`, env `DATABASE_URL=postgres://<user>:<pass>@db:5432/bms`, `PORT=3000`, ports `3000:3000`, volume `./server/uploads:/app/server/uploads`, `depends_on: [db]`). Top-level `volumes: pgdata:`.

- [ ] **Step 7: Write `.dockerignore`** (node_modules, uploads, .git) and append `server/node_modules/` and `server/uploads/` to `.gitignore`.

- [ ] **Step 8: Verify — build and start**

Run: `docker compose up -d --build`
Expected: both containers start; `docker compose ps` shows `app` and `db` as `running`/`healthy`.

- [ ] **Step 9: Verify — health check**

Run: `curl -s http://localhost:3000/api/health`
Expected: `{"ok":true}`

- [ ] **Step 10: Verify — static file still serves**

Run: `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/Main.dc.html`
Expected: `200`

- [ ] **Step 11: Commit**

```bash
git add server docker-compose.yml .dockerignore .gitignore
git commit -m "Add Express+Postgres backend skeleton with Docker Compose"
```

---

## Task 2: Registration API + wire Main.dc.html

**Files:**
- Create: `server/routes/register.js`
- Modify: `server/index.js` (mount `app.use('/api/register', require('./routes/register'))`)
- Modify: `Main.dc.html` (script block only)

**Interfaces:**
- Consumes: `require('../db').pool` from Task 1.
- Produces: `POST /api/register` body `{ name, company, role, email, phone, consent }` → `201 { id, name, company, role, email, phone, consent }` on success; `409 { error: 'duplicate_email' }` if email already exists (catch Postgres unique-violation code `23505`); `400 { error: 'invalid' }` if any required field fails the Global Constraints regexes or `consent !== true`.

- [ ] **Step 1: Write `server/routes/register.js`**

Express router, `POST /` handler: validate with the exact regexes from Global Constraints, re-trimming each string field server-side; on pass, `INSERT INTO registrants (...) VALUES (...) RETURNING id, name, company, role, email, phone, consent`; on Postgres error `err.code === '23505'` respond 409; otherwise 400 on validation failure.

- [ ] **Step 2: Mount the router in `server/index.js`**

Add `app.use('/api/register', require('./routes/register'));` after `express.json()`.

- [ ] **Step 3: Verify — happy path**

Run: `curl -s -X POST http://localhost:3000/api/register -H 'Content-Type: application/json' -d '{"name":"ทดสอบ","company":"บจก.ทดสอบ","role":"ผจก.","email":"t1@example.com","phone":"0812345678","consent":true}'`
Expected: HTTP 201, JSON includes `"email":"t1@example.com"`.

- [ ] **Step 4: Verify — duplicate email (Review Focus item)**

Run the same curl command again.
Expected: HTTP 409, `{"error":"duplicate_email"}`.

- [ ] **Step 5: Verify — invalid payload**

Run: `curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3000/api/register -H 'Content-Type: application/json' -d '{"name":"","company":"x","role":"x","email":"bad","phone":"1","consent":false}'`
Expected: `400`.

- [ ] **Step 6: Wire `Main.dc.html`**

In the script block, replace `submit: (e) => { e.preventDefault(); this.setState({ tried: n < 6, done: n === 6 }); }` so that when `n === 6` it `fetch('/api/register', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ name: s.name.trim(), company: s.company.trim(), role: s.role.trim(), email: s.email.trim(), phone: s.phone.replace(/[\s-]/g,''), consent: s.consent }) })`; on `res.ok` → `this.setState({ done: true, tried: false })`; on `409` → set a new `this.state.serverError = 'อีเมลนี้ลงทะเบียนแล้ว'` and surface it near the email field (reuse the existing `errEmail`-style red text pattern); keep `tried: n < 6` behavior unchanged for client-side incomplete-field case.

- [ ] **Step 7: Verify in browser**

Open `http://localhost:3000/Main.dc.html`, fill the form with a new email, submit, confirm the "done" success state shows. Resubmit the page with the same email (reload, fill again) and confirm the duplicate-email message shows instead of a crash.

- [ ] **Step 8: Commit**

```bash
git add server/routes/register.js server/index.js Main.dc.html
git commit -m "Add registration API and wire Main.dc.html to it"
```

---

## Task 3: Admin videos API + wire AdminVideos.dc.html

**Files:**
- Create: `server/routes/admin.js` (videos portion only this task; registrants/summary added in Tasks 5–6 on the same file)
- Modify: `server/index.js` (mount `app.use('/api/admin', require('./routes/admin'))`)
- Modify: `AdminVideos.dc.html` (script block only)

**Interfaces:**
- Consumes: `require('../db').pool`.
- Produces: `GET /api/admin/videos` → `200 [{ id, title, filename, size_bytes, is_live, created_at }]` ordered `created_at DESC`.
- Produces: `POST /api/admin/videos` multipart form (`file`, `title`, `is_live` as `"true"`/`"false"`) → `201 { id, title, filename, size_bytes, is_live }`; `400 { error: 'not_video' }` if `multer` fileFilter rejects a non-`video/*` mimetype (Review Focus item); file saved under `server/uploads/` with a generated unique filename (e.g. `Date.now() + '-' + original.replace(/[^a-zA-Z0-9.\-_]/g,'_')`).
- Produces: `PATCH /api/admin/videos/:id` body `{ is_live }` → `200 { id, is_live }`.
- Produces: `DELETE /api/admin/videos/:id` → `204`, also deletes the file from `server/uploads/`.

- [ ] **Step 1: Write the videos section of `server/routes/admin.js`**

Set up `multer({ dest: path.join(__dirname, '..', 'uploads'), fileFilter: (req, file, cb) => cb(null, /^video\//.test(file.mimetype)) })`. Implement the four routes above; `POST` rejects with 400 before touching the DB when `req.file` is undefined (multer's fileFilter rejection leaves `req.file` unset, not an exception) — check that `req.file` exists and if not return `400 { error: 'not_video' }`.

- [ ] **Step 2: Mount in `server/index.js`**

Add `app.use('/api/admin', require('./routes/admin'));`.

- [ ] **Step 3: Verify — upload a real video file**

Run: `curl -s -X POST http://localhost:3000/api/admin/videos -F "file=@/path/to/small.mp4" -F "title=ทดสอบวิดีโอ" -F "is_live=true"`
Expected: HTTP 201 with `id` and `is_live:true`.

- [ ] **Step 4: Verify — reject non-video (Review Focus item)**

Run: `curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3000/api/admin/videos -F "file=@server/package.json" -F "title=x" -F "is_live=true"`
Expected: `400`.

- [ ] **Step 5: Verify — list, toggle, delete**

Run: `curl -s http://localhost:3000/api/admin/videos` → expect the uploaded row.
Run: `curl -s -X PATCH http://localhost:3000/api/admin/videos/<id> -H 'Content-Type: application/json' -d '{"is_live":false}'` → expect `is_live:false`.
Run: `curl -s -o /dev/null -w "%{http_code}" -X DELETE http://localhost:3000/api/admin/videos/<id>` → expect `204`.

- [ ] **Step 6: Wire `AdminVideos.dc.html`**

Replace the constructor's hardcoded `rows` with `this.state = { file: null, pct: 0, title: '', msg: '', rows: [] }` and load real rows in `componentDidMount` via `fetch('/api/admin/videos').then(r => r.json()).then(rows => this.setState({ rows }))`. Replace `take()`'s fake progress timer with: on file choice, immediately `this.setState({ pendingFile: f, title: f.name.replace(/\.[^.]+$/, '') })` (no upload yet — upload happens on publish/draft). Replace `save(live)` to build a `FormData` (`file`, `title`, `is_live: String(live)`) and `fetch('/api/admin/videos', { method: 'POST', body: formData })`; on success, prepend the returned row to `rows` and reset `file`/`title`/`msg`; on `400` show `msg: 'ไฟล์นี้ไม่ใช่วิดีโอ เลือกไฟล์ MP4, MOV หรือ WebM'`. Replace each row's `toggle` to `fetch('/api/admin/videos/' + r.id, { method: 'PATCH', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ is_live: !r.is_live }) })` then update local state from the response. Replace `remove` to `fetch('/api/admin/videos/' + r.id, { method: 'DELETE' })` then filter it out of `rows` on success. Keep the existing `size()` formatter for display from `size_bytes`.

- [ ] **Step 7: Verify in browser**

Open `http://localhost:3000/AdminVideos.dc.html`, drag/select a small real video file, set a title, click "เผยแพร่ให้ผู้สมัคร", confirm it appears in the table as "เผยแพร่แล้ว". Toggle it to ซ่อน and back, then delete it and confirm the row disappears.

- [ ] **Step 8: Commit**

```bash
git add server/routes/admin.js server/index.js AdminVideos.dc.html
git commit -m "Add admin videos API and wire AdminVideos.dc.html to it"
```

---

## Task 4: Public videos API + wire Videos.dc.html

**Files:**
- Create: `server/routes/videos.js`
- Modify: `server/index.js` (mount `app.use('/api/videos', require('./routes/videos'))`, and mount the standalone `/api/unlock` route from the same router file)
- Modify: `Videos.dc.html` (script block only)

**Interfaces:**
- Consumes: `require('../db').pool`.
- Produces: `GET /api/videos` → `200 [{ id, title, size_bytes }]` for rows where `is_live = true` only (Review Focus item — drafts never appear here), ordered `created_at ASC`.
- Produces: `POST /api/unlock` body `{ email }` → `200 { ok: true }` if a registrant with that (trimmed, case-insensitive) email exists, else `404 { ok: false }` (Review Focus item — unregistered email must not unlock).
- Produces: `GET /api/videos/:id/file?email=` → streams the file with `res.download()` if the video exists AND `is_live = true` AND the email belongs to a registrant; records a row in `video_events(registrant_email, video_id, event='download')`; `403` if the video is a draft or the email isn't a registrant.

- [ ] **Step 1: Write `server/routes/videos.js`**

Three routes as specified. The file-serving route resolves the stored `filename` under `path.join(__dirname, '..', 'uploads', filename)` and uses `res.download(fullPath, <original title> + extname(filename))`.

- [ ] **Step 2: Mount in `server/index.js`**

Add `app.use('/api/videos', require('./routes/videos'));` — router internally defines `router.post('/unlock', ...)` mounted at this same prefix so the effective path is `/api/videos/unlock`. (Adjust the spec's `/api/unlock` path to `/api/videos/unlock` for consistency with this single router; this is the implementer's call per spec's "Left to the builder.")

- [ ] **Step 3: Verify — list only live videos (Review Focus item)**

With one `is_live:true` and one `is_live:false` video from Task 3's testing (recreate if deleted):
Run: `curl -s http://localhost:3000/api/videos`
Expected: only the live one appears.

- [ ] **Step 4: Verify — unlock rejects unregistered email (Review Focus item)**

Run: `curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3000/api/videos/unlock -H 'Content-Type: application/json' -d '{"email":"nope@example.com"}'`
Expected: `404`.

- [ ] **Step 5: Verify — unlock accepts the registrant from Task 2**

Run: `curl -s -X POST http://localhost:3000/api/videos/unlock -H 'Content-Type: application/json' -d '{"email":"t1@example.com"}'`
Expected: `200 {"ok":true}`.

- [ ] **Step 6: Verify — download logs an event and draft is blocked (Review Focus item)**

Run: `curl -s -o /dev/null -w "%{http_code}" "http://localhost:3000/api/videos/<live_id>/file?email=t1@example.com"` → expect `200`.
Run: `curl -s -o /dev/null -w "%{http_code}" "http://localhost:3000/api/videos/<draft_id>/file?email=t1@example.com"` → expect `403`.

- [ ] **Step 7: Wire `Videos.dc.html`**

In the constructor, load videos in `componentDidMount` via `fetch('/api/videos').then(r=>r.json()).then(videos => this.setState({ videos }))` into `this.state.videos` (replace the fixed 3-slot template with `<sc-for list="{{videos}}">`-style rendering — since the current markup hardcodes 3 `<article>` blocks by position, keep up to 3 but source each from `state.videos[i]` instead of literal `[ชื่อวิดีโอที่ N]` text, hiding an `<article>` via the existing `<sc-if>` pattern when `state.videos[i]` is undefined). Replace `unlock` to `fetch('/api/videos/unlock', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email: s.email.trim()})})`; on `200` → `this.setState({ open: true, hint: '' })`; on `404` → `this.setState({ hint: 'อีเมลนี้ยังไม่ได้ลงทะเบียน' })`; on malformed email keep the existing client-side regex check first. Replace each `get(n)` to navigate the browser to `/api/videos/' + state.videos[n-1].id + '/file?email=' + encodeURIComponent(s.email)` (e.g. `window.location.href = ...`) instead of the fake `note` message, when `s.open` is true.

- [ ] **Step 8: Verify in browser**

Open `http://localhost:3000/Videos.dc.html`, try an email that never registered → see the new "ยังไม่ได้ลงทะเบียน" message. Enter the email used in Task 2 → unlocks, confirm clicking ดาวน์โหลด actually downloads the file uploaded in Task 3.

- [ ] **Step 9: Commit**

```bash
git add server/routes/videos.js server/index.js Videos.dc.html
git commit -m "Add public videos API and wire Videos.dc.html to it"
```

---

## Task 5: Admin registrants list API + wire AdminPeople.dc.html

**Files:**
- Modify: `server/routes/admin.js` (add registrants section)
- Modify: `AdminPeople.dc.html` (script block only)

**Interfaces:**
- Consumes: `require('../db').pool`.
- Produces: `GET /api/admin/registrants?q=` → `200 [{ name, company, email, downloaded: boolean }]`; `downloaded` is true if any `video_events` row with `event='download'` exists for that email; `q` (optional) case-insensitively filters by `name ILIKE '%q%' OR company ILIKE '%q%'` server-side (mirrors the existing client-side filter in `AdminPeople.dc.html:72`, moved server-side).

- [ ] **Step 1: Add the registrants route to `server/routes/admin.js`**

```sql
SELECT r.name, r.company, r.email,
  EXISTS (SELECT 1 FROM video_events v WHERE v.registrant_email = r.email AND v.event = 'download') AS downloaded
FROM registrants r
WHERE ($1::text IS NULL OR r.name ILIKE '%'||$1||'%' OR r.company ILIKE '%'||$1||'%')
ORDER BY r.created_at DESC
```

- [ ] **Step 2: Verify — empty DB case (Review Focus item)**

If no registrants exist yet in a fresh environment, run: `curl -s http://localhost:3000/api/admin/registrants`
Expected: `[]`, HTTP 200 (not an error).

- [ ] **Step 3: Verify — with data**

Run: `curl -s http://localhost:3000/api/admin/registrants` after Task 2/4's test registrant/download.
Expected: array includes that registrant with `"downloaded":true`.

- [ ] **Step 4: Verify — search**

Run: `curl -s "http://localhost:3000/api/admin/registrants?q=ทดสอบ"`
Expected: filtered to matching rows only.

- [ ] **Step 5: Wire `AdminPeople.dc.html`**

Remove the hardcoded `this.all` array. In constructor set `this.state = { q: '', msg: '', rows: [] }`; add `componentDidMount` and a `load()` method that `fetch('/api/admin/registrants?q=' + encodeURIComponent(this.state.q)).then(r=>r.json()).then(rows => this.setState({ rows, msg: 'แสดง ' + rows.length + ' รายการ' }))`; call `load()` on mount and from `setQ` (debounce not required for this timeline — call directly on change). Replace `renderVals`'s `rows`/`none` to derive from `this.state.rows` instead of the filtered `this.all`. Keep `exportCsv`'s existing mock message unchanged (Non-goal).

- [ ] **Step 6: Verify in browser**

Open `http://localhost:3000/AdminPeople.dc.html` with an empty-ish DB or the test data from earlier tasks; confirm the table shows the real registrant(s) and "โหลดแล้ว"/"ยังไม่โหลด" reflects actual download state; type part of the test name into search and confirm it filters.

- [ ] **Step 7: Commit**

```bash
git add server/routes/admin.js AdminPeople.dc.html
git commit -m "Add admin registrants API and wire AdminPeople.dc.html to it"
```

---

## Task 6: Admin summary API + wire AdminSummary.dc.html

**Files:**
- Modify: `server/routes/admin.js` (add summary section)
- Modify: `AdminSummary.dc.html` (script block only)

**Interfaces:**
- Consumes: `require('../db').pool`.
- Produces: `GET /api/admin/summary?days=7|14` (default 14) → `200 { total, downloaded, notDownloaded, daily: [{ date: 'YYYY-MM-DD', count }], videoDownloads: [{ title, count }], recent: [{ name, company, downloaded }] }`.
  - `total` = count of all `registrants`.
  - `downloaded` = count of distinct `registrant_email` in `video_events` where `event='download'`.
  - `daily` = one row per day for the last `days` days (including zero-count days), counting `registrants.created_at::date`.
  - `videoDownloads` = per-video count of `event='download'` rows, all videos (including zero), ordered by count DESC.
  - `recent` = latest 4 registrants by `created_at DESC` with their `downloaded` boolean (same EXISTS logic as Task 5).

- [ ] **Step 1: Add the summary route to `server/routes/admin.js`**

Four queries (total count, downloaded-distinct-email count, daily series via `generate_series(current_date - ($1::int - 1), current_date, '1 day')` LEFT JOINed to grouped registrant counts, per-video download counts via LEFT JOIN from `videos` to `video_events`), assembled into the single JSON shape above. Reject `days` values other than `7`/`14` by clamping to `14`.

- [ ] **Step 2: Verify — empty DB case (Review Focus item)**

On a fresh DB (or temporarily against a test schema), run: `curl -s "http://localhost:3000/api/admin/summary?days=7"`
Expected: `200`, `total:0`, `downloaded:0`, `daily` has 7 entries all `count:0`, not an error/500.

- [ ] **Step 3: Verify — with data**

Run: `curl -s "http://localhost:3000/api/admin/summary?days=14"` after prior tasks' test data.
Expected: `total` ≥ 1, `recent` includes the test registrant(s).

- [ ] **Step 4: Wire `AdminSummary.dc.html`**

Remove `this.daily` hardcoded array and the hardcoded `got = 101` / sample "ตัวเลขตัวอย่าง" badge. Set `this.state = { range: 14, sel: null, data: null }`; add `componentDidMount` + a `load()` that `fetch('/api/admin/summary?days=' + this.state.range).then(r=>r.json()).then(data => this.setState({ data }))`, called on mount and from `pick7`/`pick14`. In `renderVals`, guard on `!s.data` to render zeroed placeholders (so first paint before the fetch resolves doesn't crash), then derive `total`, `got`, `notGot`, the `days` bars (from `data.daily`), the video-downloads bars (from `data.videoDownloads`, computing each bar's width % against the max count client-side as the existing markup does), and the "ลงทะเบียนล่าสุด" rows (from `data.recent`) — same shapes `renderVals` already returns, just sourced from `state.data` instead of `this.daily`/literals. Remove the "ตัวเลขตัวอย่าง" badge `<span>` from the markup since figures are now real.

- [ ] **Step 5: Verify in browser**

Open `http://localhost:3000/AdminSummary.dc.html`, confirm the big total number, 7/14-day toggle, video download bars, and "ลงทะเบียนล่าสุด" list all reflect real data from the earlier tasks' test registrant/video/download, and that hovering a day bar still shows its tooltip readout.

- [ ] **Step 6: Commit**

```bash
git add server/routes/admin.js AdminSummary.dc.html
git commit -m "Add admin summary API and wire AdminSummary.dc.html to it"
```
