# Registration Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the registration page's fake, in-browser-memory-only submit with a real Express + SQLite backend that actually saves registrations, validates them server-side, and handles duplicate emails gracefully.

**Architecture:** A small Express app with one real server-rendered page (`views/main.ejs`, ported from `Main.dc.html`) backed by a SQLite database (`better-sqlite3`). Registration logic is split into three pure/sync layers — `validate.js` (rules), `db.js` (storage), `registerHandler.js` (orchestration) — each independently unit-testable, with the Express route as a thin adapter tested with `supertest`. The other four prototype pages (`Videos.dc.html`, `AdminVideos.dc.html`, `AdminPeople.dc.html`, `AdminSummary.dc.html`) are left as static files for now; only the registration flow becomes real in this plan.

**Tech Stack:** Node.js, Express, `better-sqlite3`, `ejs`. Test runner: Node's built-in `node:test` + `node:assert`, plus `supertest` (dev dependency) for the one HTTP-layer test file.

**Spec:** [docs/superpowers/specs/2026-12-23-bms-registration-system-design.md](../specs/2026-12-23-bms-registration-system-design.md) — this plan implements only the "Registration flow" piece of that design (data model's `registrations` table, and the Main-page behavior). Confirmation email, video gating, admin login/pages, and the settings page are separate, later plans.

## Global Constraints

- Self-hosted via `node`; no Docker; no build step beyond `npm install` (Spec: Constraints).
- Keep the existing visual design, layout, colors, and Thai copy from the prototype — this is a reimplementation behind the same look, not a redesign (Spec: Goals).
- Server-side validation must re-check every rule regardless of what the client sent (Spec: Design — Registration flow).
- A duplicate email must not create a second row; show a friendly message pointing to the video page instead of an error (Spec: Design — Registration flow).
- A registration must never silently fail or be lost (Spec: Anti-goals).
- This system is scoped to a single event (Spec: Non-goals) — the registration-number scheme assumes one ongoing event, not per-event resets.

## Review Focus

- **Duplicate email, submitted twice (even back-to-back).** A reasonable person expects the second submission to recognize them, not crash or create a second row. Pinned in Task 3 (`handleRegistration` duplicate path + the UNIQUE-constraint catch) and exercised again at the HTTP layer in Task 5.
- **Whitespace-only fields** (e.g., a name field containing only spaces). A reasonable person expects that to be treated the same as empty, matching the original client rule (`!!s.name.trim()`). Pinned in Task 2.
- **Email with different case or stray whitespace** (`Jane@Example.com `) registering twice. A reasonable person expects this to be recognized as the same registrant, since the video-download page (a later plan) will look registrants up by email. Pinned in Task 1 (normalize before storing/looking up) and Task 3.
- **Phone numbers formatted with spaces or dashes** (`081-234-5678`), matching what the original client-side regex already accepted. A reasonable person who typed their number the way they normally would expects it to be accepted, not rejected for formatting. Pinned in Task 2.
- **A validation failure must not blank the form.** A reasonable person who mistypes one field expects the other fields they already filled in to still be there, not to have to retype everything. Pinned in Task 5.

---

## File Structure

- Create: `package.json` — dependencies and `start`/`test` scripts.
- Create: `.gitignore` — ignores `node_modules/`, `data/*.db`.
- Create: `src/db.js` — SQLite schema + `registrations` CRUD.
- Create: `src/validate.js` — field validation rules.
- Create: `src/registerHandler.js` — orchestrates validate + db, owns duplicate/race handling.
- Create: `src/app.js` — builds the configured Express app (exports `createApp(db)`).
- Create: `views/main.ejs` — the registration page, ported from `Main.dc.html`.
- Create: `server.js` — entrypoint: opens the real DB file, creates the app, listens.
- Test: `test/db.test.js`, `test/validate.test.js`, `test/registerHandler.test.js`, `test/app.test.js`.

---

### Task 1: Database layer

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `src/db.js`
- Test: `test/db.test.js`

**Interfaces:**
- Produces: `openDb(filePath: string) -> Database` — `better-sqlite3` instance; creates the `registrations` table if missing. Pass `':memory:'` in tests.
- Produces: `createRegistration(db: Database, input: {name, company, role, email, phone}) -> Registration` where `Registration = {id, registration_no, name, company, role, email, phone, consent_at, registered_at}`. Normalizes `email` to `trim().toLowerCase()` before storing. `registration_no` is `` `BMS-${year}-${seq}` `` where `year` is the current calendar year and `seq` is the count of existing rows plus 1, zero-padded to 4 digits (e.g. `BMS-2026-0001`). `consent_at` and `registered_at` are both `new Date().toISOString()` captured at insert time. Throws the underlying `better-sqlite3` error (code `SQLITE_CONSTRAINT_UNIQUE`) if `email` already exists — callers (Task 3) catch this.
- Produces: `findRegistrationByEmail(db: Database, email: string) -> Registration | undefined` — normalizes `email` the same way (`trim().toLowerCase()`) before querying.

- [ ] **Step 1: Initialize the project and git**

```bash
npm init -y
npm install express better-sqlite3 ejs
npm install --save-dev supertest
git init
```
Set `package.json`'s `scripts` to `{"start": "node server.js", "test": "node --test"}`. Create `.gitignore` with `node_modules/` and `data/*.db`.

- [ ] **Step 2: Write the failing tests**

```js
// test/db.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb, createRegistration, findRegistrationByEmail } = require('../src/db');

test('createRegistration stores a row and returns it with a registration_no', () => {
  const db = openDb(':memory:');
  const reg = createRegistration(db, { name: 'สมชาย ใจดี', company: 'BMS', role: 'ผู้จัดการ', email: 'Jane@Example.com', phone: '0812345678' });
  assert.equal(reg.registration_no, 'BMS-' + new Date().getFullYear() + '-0001');
  assert.equal(reg.email, 'jane@example.com');
});

test('findRegistrationByEmail normalizes case and whitespace', () => {
  const db = openDb(':memory:');
  createRegistration(db, { name: 'A', company: 'B', role: 'C', email: 'jane@example.com', phone: '0812345678' });
  const found = findRegistrationByEmail(db, '  Jane@Example.com  ');
  assert.ok(found);
  assert.equal(found.email, 'jane@example.com');
});

test('findRegistrationByEmail returns undefined when no match', () => {
  const db = openDb(':memory:');
  assert.equal(findRegistrationByEmail(db, 'nobody@example.com'), undefined);
});

test('createRegistration throws on duplicate email', () => {
  const db = openDb(':memory:');
  createRegistration(db, { name: 'A', company: 'B', role: 'C', email: 'dup@example.com', phone: '0812345678' });
  assert.throws(() => createRegistration(db, { name: 'A2', company: 'B2', role: 'C2', email: 'dup@example.com', phone: '0812345678' }));
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `node --test test/db.test.js`
Expected: FAIL (`src/db.js` does not exist yet)

- [ ] **Step 4: Implement `src/db.js`**

Export `openDb`, `createRegistration`, `findRegistrationByEmail` per the Interfaces block above. Use `CREATE TABLE IF NOT EXISTS registrations (id INTEGER PRIMARY KEY AUTOINCREMENT, registration_no TEXT NOT NULL UNIQUE, name TEXT NOT NULL, company TEXT NOT NULL, role TEXT NOT NULL, email TEXT NOT NULL UNIQUE, phone TEXT NOT NULL, consent_at TEXT NOT NULL, registered_at TEXT NOT NULL)`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `node --test test/db.test.js`
Expected: PASS (4 tests)

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json .gitignore src/db.js test/db.test.js
git commit -m "feat: add SQLite registrations storage layer"
```

---

### Task 2: Validation

**Files:**
- Create: `src/validate.js`
- Test: `test/validate.test.js`

**Interfaces:**
- Produces: `validateRegistration(input: {name, company, role, email, phone, consent}) -> {valid: boolean, errors: {name, company, role, email, phone, consent}, normalized: {name, company, role, email, phone}}`. Each `errors.<field>` is `true` when that field is invalid, otherwise `false`. `normalized` holds trimmed `name`/`company`/`role`/`email` and the original `phone` string (trimmed) — used for storage; the HTTP layer (Task 5) uses the raw submitted values, not `normalized`, when re-displaying a form with errors.
- Rules (exactly mirroring the prototype's existing client-side checks in `Main.dc.html`):
  - `name`, `company`, `role`: invalid if `value.trim()` is empty.
  - `email`: invalid unless it matches `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` after `trim()`.
  - `phone`: invalid unless it matches `/^\d{9,10}$/` after stripping spaces and dashes (`replace(/[\s-]/g, '')`).
  - `consent`: invalid unless `consent === true`.

- [ ] **Step 1: Write the failing tests**

```js
// test/validate.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateRegistration } = require('../src/validate');

const valid = { name: 'สมชาย', company: 'BMS', role: 'ผู้จัดการ', email: 'a@b.com', phone: '081-234-5678', consent: true };

test('accepts a fully valid submission, including a dashed phone number', () => {
  const result = validateRegistration(valid);
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, { name: false, company: false, role: false, email: false, phone: false, consent: false });
});

test('treats a whitespace-only name as invalid', () => {
  const result = validateRegistration({ ...valid, name: '   ' });
  assert.equal(result.valid, false);
  assert.equal(result.errors.name, true);
});

test('rejects a malformed email', () => {
  const result = validateRegistration({ ...valid, email: 'not-an-email' });
  assert.equal(result.errors.email, true);
});

test('rejects a phone number with the wrong digit count', () => {
  const result = validateRegistration({ ...valid, phone: '12345' });
  assert.equal(result.errors.phone, true);
});

test('rejects missing consent', () => {
  const result = validateRegistration({ ...valid, consent: false });
  assert.equal(result.errors.consent, true);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/validate.test.js`
Expected: FAIL (`src/validate.js` does not exist yet)

- [ ] **Step 3: Implement `src/validate.js`**

Per the Interfaces block above.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/validate.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add src/validate.js test/validate.test.js
git commit -m "feat: add server-side registration validation"
```

---

### Task 3: Registration handler

**Files:**
- Create: `src/registerHandler.js`
- Test: `test/registerHandler.test.js`

**Interfaces:**
- Consumes: `validateRegistration` (Task 2), `createRegistration`/`findRegistrationByEmail` (Task 1).
- Produces: `handleRegistration(db: Database, input: {name, company, role, email, phone, consent}) -> Result`, where `Result` is one of:
  - `{status: 'invalid', errors}` — `errors` is the `errors` object from `validateRegistration`.
  - `{status: 'duplicate', registration}` — `registration` is the existing row.
  - `{status: 'created', registration}` — `registration` is the newly inserted row.

- [ ] **Step 1: Write the failing tests**

```js
// test/registerHandler.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { handleRegistration } = require('../src/registerHandler');

const valid = { name: 'สมชาย', company: 'BMS', role: 'ผู้จัดการ', email: 'a@b.com', phone: '0812345678', consent: true };

test('creates a registration on first submission', () => {
  const db = openDb(':memory:');
  const result = handleRegistration(db, valid);
  assert.equal(result.status, 'created');
  assert.ok(result.registration.registration_no);
});

test('returns invalid with field errors on bad input, without touching the database', () => {
  const db = openDb(':memory:');
  const result = handleRegistration(db, { ...valid, email: 'bad' });
  assert.equal(result.status, 'invalid');
  assert.equal(result.errors.email, true);
});

test('returns duplicate on a second submission with the same email, without creating a second row', () => {
  const db = openDb(':memory:');
  handleRegistration(db, valid);
  const second = handleRegistration(db, { ...valid, name: 'คนละชื่อ' });
  assert.equal(second.status, 'duplicate');
  const count = db.prepare('SELECT COUNT(*) AS n FROM registrations').get().n;
  assert.equal(count, 1);
});

test('returns duplicate (not a crash) when the same email is submitted with different case/whitespace', () => {
  const db = openDb(':memory:');
  handleRegistration(db, valid);
  const second = handleRegistration(db, { ...valid, email: '  A@B.COM  ' });
  assert.equal(second.status, 'duplicate');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/registerHandler.test.js`
Expected: FAIL (`src/registerHandler.js` does not exist yet)

- [ ] **Step 3: Implement `src/registerHandler.js`**

Validate first; on invalid, return immediately without querying the database. On valid input, check `findRegistrationByEmail` first (the common case) and return `duplicate` if found. Otherwise call `createRegistration` inside a `try/catch`: on success return `created`; on a thrown unique-constraint error, re-run `findRegistrationByEmail` and return `duplicate` with that row (this is the safety net for the concurrent-double-submit case called out in Review Focus — see Task 1's `createRegistration` for why it throws).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/registerHandler.test.js`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add src/registerHandler.js test/registerHandler.test.js
git commit -m "feat: add registration handler with duplicate-email handling"
```

---

### Task 4: Registration page view

**Files:**
- Create: `views/main.ejs`

**Interfaces:**
- Consumes: a view-model object `{state, errors, values, registrationNo, email}` where:
  - `state` is `'form'`, `'success'`, or `'duplicate'`.
  - `errors` (only meaningful when `state === 'form'`) is the `errors` object shape from Task 2, or `null` before first submission.
  - `values` is `{name, company, role, email, phone, consent}` — the raw submitted values, used to repopulate the form on a validation error (empty strings/`false` on first load).
  - `registrationNo`, `email` are used in the `'success'`/`'duplicate'` states.

- [ ] **Step 1: Port `Main.dc.html`'s markup into `views/main.ejs`**

Copy the existing layout, inline styles, and SVG decorations from `Main.dc.html` as-is. Replace the Canvas template syntax with EJS:
- The form inputs' `value="{{x}}"` becomes `value="<%= values.x %>"`; each `<sc-if value="{{errX}}">` error message becomes `<% if (errors && errors.x) { %>...<% } %>`.
- Wrap the form in `<% if (state === 'form') { %>...<% } %>`.
- Add a `<% if (state === 'success') { %>...<% } else if (state === 'duplicate') { %>...<% } %>` block reusing the original "done" screen's layout (checkmark icon, heading, paragraph, the two buttons) with this copy:
  - `success`: heading "ลงทะเบียนเรียบร้อยแล้ว", paragraph "กรุณาใช้อีเมล <strong><%= email %></strong> เพื่อดาวน์โหลดวิดีโอ ลิงก์เข้าประชุมออนไลน์จะส่งไปที่อีเมลนี้" (same as the prototype).
  - `duplicate`: heading "คุณลงทะเบียนไว้แล้ว", paragraph "อีเมล <strong><%= email %></strong> ลงทะเบียนไว้แล้วก่อนหน้านี้ ใช้อีเมลนี้เพื่อดาวน์โหลดวิดีโอได้เลย".
  - Both states keep the two buttons: "ดาวน์โหลดวิดีโอ" linking to `Videos.dc.html`, and "ลงทะเบียนให้ผู้อื่น" as `<a href="/">` (a fresh GET of the empty form — there's no client-side state to reset to since this is now server-rendered).
- The `<form>` gets `method="POST" action="/register"` in place of the original `onSubmit="{{submit}}"`.
- Add one small inline `<script>` (vanilla JS, no build step) that mirrors the prototype's live badge preview: on `input` for the name/company fields, set the badge's name/company `<span>` text to the typed value, falling back to the original placeholder text ("ชื่อของคุณ" / "บริษัท / หน่วยงาน") when empty. This preserves the one piece of client-side interactivity the original page had, since the rest of the page no longer runs through the Canvas/React runtime.

---

### Task 5: Routes and server

**Files:**
- Create: `src/app.js`
- Create: `server.js`
- Test: `test/app.test.js`

**Interfaces:**
- Consumes: `handleRegistration` (Task 3), `views/main.ejs` (Task 4).
- Produces: `createApp(db: Database) -> Express.Application` — configures `view engine` = `ejs`, `views` = `views/`, `express.urlencoded({extended: false})` for form bodies, serves the project root as static files (so `Videos.dc.html`, `AdminVideos.dc.html`, `AdminPeople.dc.html`, `AdminSummary.dc.html`, `canvas.json`, and `_runtime/` keep working unchanged), and defines:
  - `GET /` → renders `main.ejs` with `{state: 'form', errors: null, values: {name:'', company:'', role:'', email:'', phone:'', consent:false}}`.
  - `POST /register` → reads `req.body` (`consent` arrives as `'on'`/`undefined` from an HTML checkbox; convert to boolean), calls `handleRegistration(db, {...req.body, consent: Boolean(req.body.consent)})`, and renders `main.ejs` with:
    - `invalid` → `{state: 'form', errors: result.errors, values: req.body}` (raw submitted values, so the user doesn't lose what they typed — Review Focus item).
    - `duplicate` → `{state: 'duplicate', registrationNo: result.registration.registration_no, email: result.registration.email}`.
    - `created` → `{state: 'success', registrationNo: result.registration.registration_no, email: result.registration.email}`.

- [ ] **Step 1: Write the failing tests**

```js
// test/app.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

function freshApp() { return createApp(openDb(':memory:')); }

test('GET / shows the registration form', async () => {
  const res = await request(freshApp()).get('/');
  assert.equal(res.status, 200);
  assert.match(res.text, /ลงทะเบียนเข้าร่วมประชุม|ข้อมูลผู้สมัคร/);
});

test('POST /register with valid data saves a registration and shows success', async () => {
  const app = freshApp();
  const res = await request(app)
    .post('/register')
    .type('form')
    .send({ name: 'สมชาย', company: 'BMS', role: 'ผู้จัดการ', email: 'a@b.com', phone: '0812345678', consent: 'on' });
  assert.equal(res.status, 200);
  assert.match(res.text, /ลงทะเบียนเรียบร้อยแล้ว/);
  assert.match(res.text, /BMS-\d{4}-0001/);
});

test('POST /register with a missing field re-shows the form with an error and keeps the other values', async () => {
  const app = freshApp();
  const res = await request(app)
    .post('/register')
    .type('form')
    .send({ name: '', company: 'BMS', role: 'ผู้จัดการ', email: 'a@b.com', phone: '0812345678', consent: 'on' });
  assert.equal(res.status, 200);
  assert.match(res.text, /กรุณากรอกชื่อ/);
  assert.match(res.text, /value="BMS"/);
});

test('POST /register twice with the same email shows the duplicate message, not a second success', async () => {
  const app = freshApp();
  const payload = { name: 'สมชาย', company: 'BMS', role: 'ผู้จัดการ', email: 'dup@b.com', phone: '0812345678', consent: 'on' };
  await request(app).post('/register').type('form').send(payload);
  const res = await request(app).post('/register').type('form').send(payload);
  assert.match(res.text, /คุณลงทะเบียนไว้แล้ว/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/app.test.js`
Expected: FAIL (`src/app.js` does not exist yet)

- [ ] **Step 3: Implement `src/app.js` and `server.js`**

`src/app.js` per the Interfaces block above. `server.js`: `const { openDb } = require('./src/db'); const { createApp } = require('./src/app'); const db = openDb(require('path').join(__dirname, 'data', 'app.db')); createApp(db).listen(process.env.PORT || 8008, () => console.log('listening'));` — create the `data/` directory if it doesn't exist before opening the db file.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/app.test.js`
Expected: PASS (4 tests)

- [ ] **Step 5: Manual verification**

Run `npm start`, open `http://localhost:8008/`, submit the form with real values, confirm the success screen shows a registration number, then open `data/app.db` (e.g. with the `sqlite3` CLI or a SQLite browser) and confirm the row is really there. Submit the same email again and confirm the duplicate message appears instead of a second row.

- [ ] **Step 6: Commit**

```bash
git add src/app.js server.js test/app.test.js views/main.ejs
git commit -m "feat: serve a real registration page backed by SQLite"
```

---

## Known limitation after this plan

`Videos.dc.html`, `AdminVideos.dc.html`, `AdminPeople.dc.html`, and `AdminSummary.dc.html` still link to `Main.dc.html` in their nav bars — that link will keep showing the old, non-persisting prototype page, not the new real one at `/`. Those pages aren't touched by this plan; a later plan (video download + admin) should update those links to `/` when it converts them.
