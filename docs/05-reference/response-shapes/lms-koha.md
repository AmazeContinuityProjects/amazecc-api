---
title: "Response shapes: LMS & Koha"
description: "Every response body the Moodle scrapes and the Koha OPAC proxies return, field by field."
---

# Response shapes: LMS & Koha

> **In one line:** Moodle assignment scrapes (raw arrays) and the library's OPAC as JSON (wrapped, minus one type-shape trap in availability).

## POST /api/lms-data

**Envelope:** **raw** - a **bare array**, no envelope · 200 / 400 / 500 · reference: [lms-data](../../03-api-reference/lms-koha/lms-data.md)

Success: `Assingment[]` (yes, the code's typo) - one entry per assignment event across the **current month's** calendar:

| Field | Type | Meaning |
|---|---|---|
| `name` | string | `${courseCode}/${courseName}/${assignmentName}` breadcrumb |
| `due` | string | "Due:" parent text minus the prefix |
| `done` | boolean | `btn-success` completion button present |
| `day` | number | calendar day |
| `month` | number | from `a[data-day]` |
| `year` | number | from `a[data-day]` |
| `url` | string | event link |
| `teachers` | string[] | course block proctor(s) - **pushed in, not declared in `Assingment`**; also may be `[]` or absent per element (parse-failed elements are dropped entirely) |

Errors: **no `success` field** - 400 `{ error: "Username and password are required." }` · 500 `{ error: "Internal server error" }`. Credentials are in the body, never stored.
**Typed?** Local unexported `Assingment` interface in the route file - dead-simple, no shareable types.

## POST /api/vitol-data

**Envelope:** **raw** - bare array · 200 / 400 / 500 · reference: [vitol-data](../../03-api-reference/lms-koha/vitol-data.md)

Success: `Assingment[]` - same as lms-data but **current + next month** calendars (deduped by `url`); keys differ: **`opens`** (activity-dates string containing "Opens:"/"Opened:"), `done` ("Finished" quiz attempt marker), and **no `teachers` field**. Body must include `vitolSite` (selects the Moodle instance).
**Typed?** Local unexported `Assingment`.

## POST /api/koha/search

**Envelope:** success-wrapped · 200 / 400 / 401 / 429 / 502 · reference: [koha/search](../../03-api-reference/lms-koha/koha-search.md)

Body `{card, password, q, idx?, offset?, count?}`. `idx` is `kw`, `ti`, `au`, `su` or `nb` (anything else is `kw`); `count` defaults to 20, at most 50. Empty `q` gives no books without signing in.
`{ success: true, books, total }` where `books[]` are:

| Field | Type | Meaning |
|---|---|---|
| `biblionumber` | string | the book's number; `""` if unreadable |
| `title` | string | |
| `author`, `publisher` | string | read from the result's description; `""` if absent |
| `isbn` | string | |
| `coverUrl` | string | https only; `""` if absent |

## GET /api/koha/detail

**Envelope:** success-wrapped (public) · 200 / 400 / 404 / 502 · reference: [koha/detail](../../03-api-reference/lms-koha/koha-detail.md)

`?biblionumber=` (digits): `{ success: true, book }`:

| Field | Type | Meaning |
|---|---|---|
| `biblionumber` | string | echoed |
| `title`, `author`, `publisher`, `edition`, `description`, `isbn`, `subjects[]`, `ddc`, `summary` | mixed | from the MARC record |
| `holdings[]` | object[] | `{itemId, barcode, currentLibrary, homeLibrary, shelvingLocation, callNumber, status}`; status is "Not for loan", "Damaged", "Lost", "Checked out" or "Available" |

## POST /api/koha/patron

**Envelope:** success-wrapped · 200 / 400 / 401 / 429 / 502 · reference: [koha/patron](../../03-api-reference/lms-koha/koha-patron.md)

Body `{card, password}`: `{ success: true, info: {name, cardnumber}, loans, pages }`. `loans` is the books out now, soonest due first: `{ title, author, due ("YYYY-MM-DD" or ""), dueText }`. `pages` has `summary`, `charges`, `checkouts` and `history`, each `{ title, tables: {caption, headers[], rows: string[][]}[], alerts[] }`.
