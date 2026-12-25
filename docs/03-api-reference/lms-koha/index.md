---
title: "LMS & Koha"
description: "Every LMS & Koha endpoint: method, path, auth and rate limits."
---

{/* generated: aapi2 */}

# LMS & Koha

> **In one line:** Moodle (LMS) and Vitol scrapes with your own Moodle credentials, and VIT's Koha library: account, search and book details.

| Method | Path | Auth | Rate limit |
|---|---|---|---|
| post | `/api/lms-data` | Moodle/Vitol LMS (body) | - |
| post | `/api/vitol-data` | Moodle/Vitol LMS (body) | - |
| post | `/api/koha/search` | None | 240/min/IP |
| get | `/api/koha/detail` | None | 240/min/IP |
| post | `/api/koha/patron` | None | 60/min/IP |
