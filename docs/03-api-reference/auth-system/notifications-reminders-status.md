---
title: "Status"
description: "Auth & System - GET /api/notifications/reminders/status. Whether reminders leave on time, with today's totals. 503 when stuck. For an uptime check."
---

{/* generated: aapi2 */}

import { EndpointTry } from "/snippets/endpoint-try.jsx";


# `GET /api/notifications/reminders/status`

> **In one line:** Whether reminders leave on time, with today's totals. 503 when stuck. For an uptime check.

## Auth

**None.** Public - no credentials required. Still rate-limited where noted.


## Request

**Method:** GET  
**Path:** `/api/notifications/reminders/status`

| Field | Required | Type notes |
|---|---|---|
| _none_ | - | - |

## Response

```json
{
  "ok": true,
  "waiting": "...",
  "sent": "...",
  "failed": "...",
  "late": "..."
}
```

> Full shape: `{ok,waiting,sent,failed,late}`

Field-by-field breakdown with types: [Response shapes ->](../../05-reference/response-shapes/auth-system.md)

## Try it live

<EndpointTry path="/api/notifications/reminders/status" method="get" auth="none" />

## curl

```bash
curl -X GET "https://api.amazecc.com/api/notifications/reminders/status" \
  -H "Content-Type: application/json"
```
