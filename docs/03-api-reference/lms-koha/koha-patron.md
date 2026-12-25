---
title: "Patron"
description: "LMS & Koha - POST /api/koha/patron. Library account: summary, charges, checkout history and search history. The password is used for this request and never stored. 401 on a wro"
---

{/* generated: aapi2 */}

import { EndpointTry } from "/snippets/endpoint-try.jsx";


# `POST /api/koha/patron`

> **In one line:** Library account: summary, charges, checkout history and search history. The password is used for this request and never stored. 401 on a wrong login; 20 wrong logins in 10 minutes block the address for a while.

## Auth

**None.** Public - no credentials required. Still rate-limited where noted.


## Request

**Method:** POST  
**Path:** `/api/koha/patron`

| Field | Required | Type notes |
|---|---|---|
| `card` | required | see code |
| `password` | required | see code |

## Response

```json
{
  "success": true,
  "info": "...",
  "loans": "...",
  "pages": "..."
}
```

> Full shape: `{success,info,loans,pages}`

Field-by-field breakdown with types: [Response shapes ->](../../05-reference/response-shapes/lms-koha.md)

**Rate limit:** 60/min/IP

## Try it live

<EndpointTry path="/api/koha/patron" method="post" auth="none" />

## curl

```bash
curl -X POST "https://api.amazecc.com/api/koha/patron" \
  -H "Content-Type: application/json" \
  -d '{
           "card": "...",
           "password": "<your password>"
         }'
```
