---
title: "Promote"
description: "Clubs & Events - POST /api/club-admin/feed/promote. Likes or unlikes a club post for the signed-in student."
---

{/* generated: aapi2 */}

import { EndpointTry } from "/snippets/endpoint-try.jsx";


# `POST /api/club-admin/feed/promote`

> **In one line:** Likes or unlikes a club post for the signed-in student.

## Auth

**Amaze ID or VTOP session.** Send the Amaze ID header, or `cookies` + `csrf` + `authorizedID` in the JSON body. The like belongs to the register number that sign-in proves, never to one typed in the body.


## Request

**Method:** POST  
**Path:** `/api/club-admin/feed/promote`

| Field | Required | Type notes |
|---|---|---|
| `post_id` | required | see code |
| `cookies`, `csrf`, `authorizedID` | without an Amaze ID | from `POST /api/login` |

## Response

```json
{
  "success": true,
  "promoted": "..."
}
```

> Full shape: `{success,promoted} toggle`

Field-by-field breakdown with types: [Response shapes ->](../../05-reference/response-shapes/clubs-events.md)

**Rate limit:** 30/min/IP

## Try it live

<EndpointTry path="/api/club-admin/feed/promote" method="post" auth="vtop" />

## curl

```bash
curl -X POST "https://api.amazecc.com/api/club-admin/feed/promote" \
  -H "Content-Type: application/json" \
  -d '{
           "post_id": "...",
           "cookies": "...",
           "csrf": "...",
           "authorizedID": "..."
         }'
```
