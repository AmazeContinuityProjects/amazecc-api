---
title: "Reminders"
description: "Auth & System - GET/POST /api/notifications/reminders. Encrypted reminders for one browser. The push auth secret must match the stored one. No student ID."
---

{/* generated: aapi2 */}

import { EndpointTry } from "/snippets/endpoint-try.jsx";


# `GET, POST /api/notifications/reminders`

> **In one line:** Encrypted reminders for one browser. The push auth secret must match the stored one. No student ID.

## Auth

**None.** Public - no credentials required. Still rate-limited where noted.


## Request

**Method:** GET, POST  
**Path:** `/api/notifications/reminders`

| Field | Required | Type notes |
|---|---|---|
| `endpoint` | required | see code |
| `p256dh` | required | see code |
| `auth` | required | see code |
| `reminders` | required | see code |

## Response

```json
{
  "publicKey": "..."
}
```

> Full shape: `{publicKey} / {success,stored} / {error}`

Field-by-field breakdown with types: [Response shapes ->](../../05-reference/response-shapes/auth-system.md)

**Rate limit:** 300/min per IP

## Try it live

<EndpointTry path="/api/notifications/reminders" method="get" auth="none" />

## curl

```bash
curl -X GET "https://api.amazecc.com/api/notifications/reminders" \
  -H "Content-Type: application/json" \
  -d '{
           "endpoint": "...",
           "p256dh": "...",
           "auth": "...",
           "reminders": "..."
         }'
```
