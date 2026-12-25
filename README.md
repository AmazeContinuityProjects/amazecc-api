# AmazeCC API

<p align="center">
  <img src="https://img.shields.io/badge/API-AmazeCC-6C5CE7?style=for-the-badge" alt="AmazeCC API">
</p>

<p align="center">
  <strong>Backend API for AmazeCC — powering the student ecosystem</strong>
</p>

<p align="center">
  <a href="https://amazecc-api.vercel.app"><strong>API Home</strong></a> ·
  <a href="https://github.com/AmazeContinuityProjects/amazecc-api"><strong>Repository</strong></a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/last-commit/AmazeContinuityProjects/amazecc-api/main?style=flat-square&label=Last%20Commit" alt="Last Commit">
  <img src="https://img.shields.io/github/repo-size/AmazeContinuityProjects/amazecc-api?style=flat-square&label=Repo%20Size&color=blueviolet" alt="Repo Size">
  <br>
  <img src="https://img.shields.io/badge/Next.js-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL">
  <img src="https://img.shields.io/badge/Vercel-000000?style=flat-square&logo=vercel&logoColor=white" alt="Vercel">
</p>

---

## Overview

RESTful API powering the AmazeCC student ecosystem — 215+ routes across 50+ categories for attendance, grades, timetable, hostel, library, transport, events, academics, research, and more.

Scrapes real-time data from VIT's **VTOP**, **LMS**, **Koha**, and **EventHub** portals via Cheerio/Axios, supplemented by PostgreSQL-backed storage for synced data.

---

## Tech Stack

| Category | Technologies |
|----------|-------------|
| **Runtime** | Next.js 16 (App Router, API Routes) |
| **Language** | TypeScript (strict) |
| **Database** | PostgreSQL via `pg` (Supabase) |
| **Scraping** | Cheerio, Axios |
| **Auth** | HMAC-SHA256 tokens (admin + club) |
| **Storage** | AWS S3 SDK (Backblaze B2 compatible) |
| **Push** | web-push (VAPID) |
| **UI Docs** | Swagger (swagger-jsdoc + swagger-ui-react) |
| **Styling** | Tailwind CSS v4, @amazecontinuityprojects/amazeui |
| **Deploy** | Vercel |

---

## Getting Started

```bash
git clone https://github.com/AmazeContinuityProjects/amazecc-api.git
cd amazecc-api
npm install
# Copy .env.example or configure required env vars (see .env)
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to see the API docs.

### Private sign-in relay

`VIT_RELAY=1` turns on `/api/relay/<site>:443`, a WebSocket relay that lets the
website sign in to VTOP, Event Hub and Moodle without this server being able to
read the password. It is off by default, reaches only those three sites, accepts
only TLS and logs nothing. `VIT_RELAY_MAX` (default 100) caps open connections.
See `src/hono/vitRelay.ts`.

### Amaze ID (Better Auth)

Admin and social identity are resolved at `auth.amazecc.com`, the same Better
Auth instance Hono uses. Set:

- `BETTER_AUTH_SECRET` — **the same secret as the Hono worker**; used to verify
  the signed `better-auth.session_token` locally before calling the auth origin.
- `AUTH_BASE_URL` — optional, defaults to `https://auth.amazecc.com`.

- `API_PUBLIC_ORIGINS` — optional, comma-separated public addresses of this API.
  Defaults to `https://api.amazecc.com,https://backup.amazecc.com`. App sign-ins
  are refused on any other address.

The app sends `Authorization: DPoP <access token>` with a `DPoP` proof header,
which `POST /api/auth/token/verify` on the auth origin checks. Other clients send
`Authorization: Bearer <session token>` or the session cookie.
VTOP-scrape flows still use VTOP's own `_csrf` token from the live session; Amaze
ID flows are cookie/Bearer based and need no CSRF token of their own.

> **Note:** This project uses Next.js 16 (App Router) with breaking changes from earlier versions. See `AGENTS.md` for details if contributing via AI agents.

---

## API Endpoints — Selected Categories

> See the interactive docs at `/docs` for the full list.

| Category | Key Endpoints |
|----------|--------------|
| **Auth** | `/api/login`, `/api/status`, `/api/test-login` |
| **Academic** | `/api/attendance`, `/api/marks`, `/api/grades`, `/api/all-grades`, `/api/timetable`, `/api/schedule`, `/api/curriculum`, `/api/course-page` |
| **Registration** | `/api/course-option-change`, `/api/course-withdraw`, `/api/coursework-reg`, `/api/sem-request`, `/api/registration-schedule`, `/api/additional-learning` |
| **Exams** | `/api/compre-exam`, `/api/compre-info`, `/api/arrear-details`, `/api/arrear-grade`, `/api/arrear-schedule`, `/api/makeup-exam`, `/api/makeup-schedule`, `/api/reexam`, `/api/ept-schedule`, `/api/paper-see-rev`, `/api/special-arrear` |
| **Hostel & Mess** | `/api/hostel`, `/api/hostel-leave`, `/api/hostel-attendance`, `/api/hostel-counselling`, `/api/late-hour`, `/api/dayboarder` |
| **Transport** | `/api/buses` (routes, stops, placements & rules from our DB), `/api/transport` (VTOP registration + live tracking link) |
| **Profile** | `/api/student`, `/api/profile-images`, `/api/credentials`, `/api/change-password`, `/api/update-loginid`, `/api/apaarid` |
| **Payments** | `/api/payments`, `/api/payment-receipts`, `/api/wallet`, `/api/online-transfer` |
| **Library** | `/api/koha/search`, `/api/koha/login`, `/api/koha/patron`, `/api/library-due`, `/api/book-recommendation` |
| **Events** | `/api/events`, `/api/events/profile`, `/api/events/register`, `/api/events/preview`, `/api/clubs`, `/api/club-enrollment`, `/api/club-admin` |
| **LMS** | `/api/lms-data`, `/api/lms-data/assignments`, `/api/vitol-data` |
| **Research** | `/api/faculty-info`, `/api/meeting-info` |
| **Projects** | `/api/project`, `/api/project-course`, `/api/capstone`, `/api/internship` |
| **CabShare** | `/api/cabshare/auth`, `/api/cabshare/trips`, `/api/cabshare/match`, `/api/cabshare/hubs`, `/api/cabshare/ratings`, `/api/cabshare/notifications`, `/api/cabshare/waitlist` |
| **Circulars** | `/api/circulars`, `/api/university-day` |
| **Admin** | `/api/admin/auth`, `/api/admin/users`, `/api/admin/stats`, `/api/admin/storage`, `/api/admin/clubs`, `/api/admin/ocr`, `/api/admin/push`, `/api/admin/migrate`, `/api/admin/buses`, `/api/admin/fresher-resources`, `/api/admin/cabshare`, `/api/admin/settings/global`, `/api/admin/faculty-directories` |
| **QBank** | `/api/qbank`, `/api/qcm`, `/api/qcm-view`, `/api/qbank/admin/questions`, `/api/qbank/admin/publish`, `/api/qbank/admin/ocr`, `/api/qbank/upload` |
| **Student Services** | `/api/biometric`, `/api/student-withdraw`, `/api/programme-migration`, `/api/bonafide`, `/api/certificate` |
| **Feedback** | `/api/feedback-status`, `/api/slo-feedback`, `/api/outcome-set`, `/api/regulation` |
| **MOOCs / SWF** | `/api/eca-upload`, `/api/extra-curricular` |
| **Other** | `/api/acknowledgement`, `/api/contact`, `/api/notifications`, `/api/health`, `/api/stats`, `/api/wishlist`, `/api/docs` |
| **Batching** | `/api/bulk` — runs several VTOP proxy modules (bank-info, credentials, payments, wallet, ept-schedule, …) in one invocation. See `src/docs/unused-api-endpoints.md`. |

---

## Contributing

Contributions are welcome! Feel free to fork the repo and submit a pull request.

---

## License

This project is for educational purposes. No official license.
