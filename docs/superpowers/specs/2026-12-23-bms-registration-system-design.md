# ระบบลงทะเบียนประชุม BMS Insurance Partner — Design

## Intent and why

The project currently contains a 5-page static UI prototype (`.dc.html` files
exported from Claude Canvas, rendering React through a custom runtime in
`_runtime/`). Every page is visual only: forms don't persist data, the
video-download gate accepts any email, the admin video upload is a fake
progress bar, the applicant list is hardcoded sample data, and the summary
dashboard shows fixed sample numbers. None of the `[...]` placeholders
(event name, date, contact info) have real values.

The goal of this project is to turn that prototype into a real, working
registration system for a single BMS Insurance Partner meeting: people
register with their info, an admin uploads the meeting's videos, registrants
who gave a matching email can download them, and the admin can see a real
list of who registered and a real summary dashboard — all backed by an
actual database, a real email send, and real file storage.

## Goals

- Real registration: data is saved, validated server-side, and persists.
- Real confirmation email sent to the registrant (with the meeting's online
  link) on successful registration, via Brevo's free transactional email
  tier (300 emails/day free).
- Real video gating: the download page checks the entered email against
  actual registrations before granting access, and remembers that access for
  the browser session.
- Real admin video management: actual file upload to local disk, draft vs.
  published status persisted, admin must log in to reach any admin page.
  Registrants only ever see published videos.
- Real applicant list: live search over actual registrants, and a CSV
  export that actually downloads a file Excel can open correctly (Thai text
  intact).
- Real summary dashboard: totals, daily registration counts, per-video
  download counts, and "latest registrations" all computed from the
  database — no hardcoded sample numbers.
- Keep the existing visual design, layout, colors, and Thai copy from the
  prototype — this is a reimplementation of the same pages with real data
  and real behavior behind them, not a redesign.
- Runs entirely on the user's own machine/server — no cloud hosting, no
  managed database, nothing that costs money beyond the free email tier.

## Non-goals

- Supporting multiple meetings/events over time (this system is scoped to
  one meeting; see **Constraints**).
- Multiple admin accounts, roles, or permissions — one admin login.
- Payment processing.
- Video transcoding, streaming optimization, or a CDN — videos are served
  as plain file downloads from local disk.
- Moving to cloud hosting, managed storage, or a managed database — can be
  a later, separate project if ever needed.
- Mass/marketing email — only the one transactional confirmation email per
  registration.

## Anti-goals

- Video files must never be reachable by guessing a static URL. Access has
  to go through the email-verification step every time, not just be
  "security by obscurity" via an unlisted path.
- The registration form silently failing or losing a submission — any
  failure (duplicate email, server error, email send failure) must show the
  registrant a clear message, and registration must still be saved even if
  the confirmation email fails to send.
- Breaking the existing look of the five pages. The HTML structure will
  change (server-rendered instead of the Canvas runtime), but a user
  switching from the old mockup to the new pages should not notice a visual
  difference.

## Constraints

- Self-hosted: runs via `node` on the user's own Windows machine/server.
  No Docker requirement, no build step beyond `npm install`.
- No existing email account/service — uses Brevo's free plan (300
  emails/day, verified sender required).
- Videos stored on local disk, not cloud storage.
- Single admin login (one account, env-seeded).
- Single event/meeting; event details (name, date, format, registration
  deadline, contact phone/email, online meeting link) are edited by the
  admin through a settings page rather than hardcoded, since the prototype
  shipped with those as unfilled placeholders and admins will need to set
  and update them without touching code.
- Exposed to the public internet, not just a LAN — outside registrants need
  to reach it before the meeting. This means the server needs a reverse
  proxy (Caddy) in front of it for HTTPS and a domain name (or dynamic DNS)
  pointed at the host, plus router port-forwarding if it's behind home/
  office NAT. Express sessions use `secure` cookies once HTTPS is in place.

## Approaches considered

Given the constraints above (self-hosted, no build pipeline wanted, no
cloud budget), there was really one sensible shape, with the main open
choice being the email provider:

1. **Node.js + Express + SQLite + server-rendered views (EJS), chosen.**
   Keeps the project close to the original prototype's plain-HTML-with-
   inline-styles aesthetic — no bundler, no separate frontend build, easy
   to `npm install && npm start` on a plain Windows machine. SQLite needs
   no separate database server. Good fit for the scale here (one meeting,
   low hundreds of registrants).
2. **Next.js (React) full-stack app.** Would mirror the prototype's React
   origins more closely, but adds a build step, routing conventions, and
   deployment concerns that buy nothing for a handful of server-rendered
   pages and a couple of forms. Rejected as unnecessary complexity for this
   scope.
3. **Python/Flask equivalent.** Equally valid technically, but Node fits
   better here only because the existing front-end markup is plain
   HTML/CSS that ports directly into EJS with minimal translation, and
   `npm` is already the ecosystem the prototype's tooling came from.

For email, Brevo's free transactional tier was chosen over Gmail SMTP:
Gmail works with zero signup but throttles/flags outgoing mail at even
moderate volume and risks landing in spam; Brevo requires a one-time free
signup and sender verification but sends reliably at the volume this
event needs.

## Design (decided)

**Data model (SQLite)**
- `registrations`: id, registration_no (e.g. `BMS-2026-0001`), name,
  company, role, email (unique), phone, consent_at, registered_at.
- `videos`: id, title, filename (path under `/uploads`), size_bytes,
  status (`draft`/`published`), uploaded_at.
- `downloads`: registration_id, video_id, downloaded_at — one row per
  actual download, used for per-video counts and the "downloaded /
  not yet" status per registrant.
- `admin_users`: id, username, password_hash (bcrypt).
- `event_settings`: single row — event_name, event_datetime_text, format,
  registration_deadline_text, contact_phone, contact_email,
  meeting_link, logo_path.

**Registration flow (`Main` page)**
- Server-side validation mirrors the existing client-side rules (name,
  company, role required; email format; phone 9–10 digits; consent
  required), re-checked on the server regardless of what the client sent.
- Duplicate email: if already registered, don't create a second row —
  show a friendly "อีเมลนี้ลงทะเบียนแล้ว" message and point to the video
  page, rather than erroring.
- On success: insert the row, generate the registration number, send the
  confirmation email (event name, date, the meeting link from
  `event_settings`, and a reminder to use the same email on the video
  page) via Brevo. If the email send fails, the registration is still
  saved — the done-page still shows success, and the failure is logged
  server-side for the admin to notice, not shown as an error to the
  registrant.

**Video download flow (`Videos` page)**
- Entering an email checks it against `registrations`. On match, the
  server marks the session (server-side session, not just a client flag)
  as verified for that registration id.
- Only videos with status `published` are listed for a verified session.
- Each download is served through an authenticated route (not a static
  file URL) that checks the session, streams the file with
  `Content-Disposition: attachment`, and records a row in `downloads`.

**Admin (`AdminVideos`, `AdminPeople`, `AdminSummary`, plus a small new
Settings page)**
- All `/admin/*` routes require a logged-in session; unauthenticated
  requests redirect to an admin login page (new, not in the original
  mockup, since the prototype had no login at all).
- The one admin account is seeded on first run from `ADMIN_USERNAME` /
  `ADMIN_PASSWORD` environment variables if `admin_users` is empty.
- **AdminVideos**: real upload via `multer` to local `/uploads`, with a
  server-side video-mimetype check and a configurable max size. Publish /
  draft toggle updates the real `status` column. The table lists real
  uploaded videos with real sizes.
- **AdminPeople**: live search (SQL `LIKE` over name/company) against real
  rows. "ส่งออก Excel" streams a real CSV (UTF-8 with BOM so Thai text
  opens correctly in Excel) of all registrants. The "video" column reflects
  real download records (joined from `downloads`).
- **AdminSummary**: total registrations, downloaded vs. not-yet-downloaded
  counts, a real daily-registrations chart for the last 7/14 days (grouped
  from `registered_at`), real per-video download counts, and a real
  "latest registrations" list — all computed from the database on each
  page load.
- **Settings (new, small)**: lets the admin set event name, date/time text,
  format, registration deadline, contact phone/email, the online meeting
  link, and optionally a logo image. These values are what the other pages
  (and the confirmation email) pull in place of the prototype's `[...]`
  placeholders.

**What's left to the builder**
- Exact EJS template structure / file layout under `views/`, as long as
  the rendered HTML visually matches the existing `.dc.html` pages.
- Exact wording of server-side validation error messages (reuse the
  prototype's existing Thai copy where it already fits).
- Specific max upload size default for videos (pick something reasonable,
  e.g. 2 GB, and make it configurable).
- Session store choice for Express sessions (in-memory is fine at this
  scale; note if something more durable would be trivially better).
- Whether to `git init` the project directory (currently not a git repo)
  as part of setup — recommended, but mechanical.
- Reverse proxy / HTTPS setup details (e.g. exact Caddy config, domain or
  dynamic-DNS provider) — mechanical once the user has a domain/DNS in
  hand; flag clearly in the plan as a manual step the user does outside
  the code (pointing DNS, forwarding a port).
- `registration_deadline_text` is display-only (no server-side enforcement
  of a cutoff) — consistent with it being named as text like the other
  event-settings fields, not a date the server parses and acts on.
- `registered_at` and all dashboard date grouping use Asia/Bangkok local
  time for display and bucketing (store as UTC internally, convert for
  the chart/labels), since the event and its admin are in Thailand.
