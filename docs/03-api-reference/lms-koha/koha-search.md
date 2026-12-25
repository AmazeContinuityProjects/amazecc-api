---
title: "Search"
description: "LMS & Koha - POST /api/koha/search. Library catalogue search. VIT shows its catalogue only to signed-in students, so it needs the library card and password; they are used for t"
---

{/* generated: aapi2 */}

import { EndpointTry } from "/snippets/endpoint-try.jsx";


# `POST /api/koha/search`

> **In one line:** Library catalogue search. VIT shows its catalogue only to signed-in students, so it needs the library card and password; they are used for this request and never stored. idx is kw, ti, au, su or nb.

## Auth

**None.** Public - no credentials required. Still rate-limited where noted.


## Request

**Method:** POST  
**Path:** `/api/koha/search`

| Field | Required | Type notes |
|---|---|---|
| `card` | required | see code |
| `password` | required | see code |
| `q` | required | see code |
| `idx` | optional | see code |
| `offset` | optional | see code |
| `count` | optional | see code |

## Response

```json
{
  "success": true,
  "books": "...",
  "total": 1
}
```

> Full shape: `{success,books,total}`

Field-by-field breakdown with types: [Response shapes ->](../../05-reference/response-shapes/lms-koha.md)

**Rate limit:** 240/min/IP

## Try it live

<EndpointTry path="/api/koha/search" method="post" auth="none" />

## curl

```bash
curl -X POST "https://api.amazecc.com/api/koha/search" \
  -H "Content-Type: application/json" \
  -d '{
           "card": "...",
           "password": "<your password>",
           "q": "...",
           "idx": "...",
           "offset": "...",
           "count": 10
         }'
```
