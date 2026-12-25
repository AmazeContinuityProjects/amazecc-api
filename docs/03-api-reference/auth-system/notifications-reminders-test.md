---
title: "Test"
description: "Auth & System - POST /api/notifications/reminders/test. Pushes one encrypted message to this browser now. Nothing is stored."
---

{/* generated: aapi2 */}

import { EndpointTry } from "/snippets/endpoint-try.jsx";


# `POST /api/notifications/reminders/test`

> **In one line:** Pushes one encrypted message to this browser now. Nothing is stored.

## Auth

**None.** Public - no credentials required. Still rate-limited where noted.


## Request

**Method:** POST  
**Path:** `/api/notifications/reminders/test`

| Field | Required | Type notes |
|---|---|---|
| `endpoint` | required | see code |
| `p256dh` | required | see code |
| `auth` | required | see code |
| `c` | required | see code |

## Response

```json
{
  "success": true
}
```

> Full shape: `{success} / {error}`

Field-by-field breakdown with types: [Response shapes ->](../../05-reference/response-shapes/auth-system.md)

**Rate limit:** 5/min per browser, 60/min per IP

## Try it live

<EndpointTry path="/api/notifications/reminders/test" method="post" auth="none" />

## curl

```bash
curl -X POST "https://api.amazecc.com/api/notifications/reminders/test" \
  -H "Content-Type: application/json" \
  -d '{
           "endpoint": "...",
           "p256dh": "...",
           "auth": "...",
           "c": "..."
         }'
```
