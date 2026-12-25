---
title: "LMS and Koha auth"
description: "Moodle (LMS/Vitol) login credentials passed per-request, and the Koha library login."
---

# LMS and Koha auth

> **In one line:** LMS calls take your Moodle username/password per request and never store them; Koha is fully public — your card/password buys a patron scrape, nothing else.

## Moodle LMS — `/api/lms-data` and `/api/vitol-data`

These scrape the Moodle instances behind **lms.vit.ac.in** (LMS) and **online.vit.ac.in** (Vitol). They want:

```json
{ "username": "21BCE0000", "pass": "your-password" }
```

What happens server-side:

1. POST to `<moodle>/login/index.php` with your creds.
2. Scrape the `sesskey` from the dashboard HTML.
3. Fire authenticated AJAX calls to pull courses, assignments, and notifications.

The credentials are **never stored** — request-scoped, discarded when the response goes out. They are also never re-sent from the frontend afterwards; the frontend holds them in memory only for the duration of the sync.

Vitol additionally accepts a `vitolSite` for campuses with multiple Vitol instances (rare; defaults handle VIT Chennai).

## Koha library — `/api/koha/*`

VIT's library site (`webopaccc.vit.ac.in`) shows its catalogue only to signed-in students, so both of these take the library card number and password in the JSON body:

```json
{ "card": "<card>", "password": "<password>" }
```

- `/api/koha/search` signs in and searches the catalogue.
- `/api/koha/patron` signs in and reads the account: summary, charges, checkout history and search history.

The password is used for that request and never stored or logged. The API keeps the library's session cookie in memory for ten minutes, so a search does not sign in each time. A wrong login is a 401, and 20 wrong logins in ten minutes block that address for a while.

`/api/koha/detail` (one book and its copies) is public and needs no login.

## Where to next

- **[LMS & Koha reference](../03-api-reference/lms-koha/index.md)** — every route, tried live.
- **[Sessions and cookies](./sessions-and-cookies.md)** — compare with the VTOP model.
