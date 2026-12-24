---
title: "Response shapes: Transport & Buses"
description: "Every response body the bus directory and VTOP transport registration return, field by field."
---

# Response shapes: Transport & Buses

> **In one line:** two routes - a public bus directory that's hard to break, and a VTOP transport-registration scrape.

## POST /api/transport

**Envelope:** success-wrapped · 200 / 400 / 401 / 500 / 502 · reference: [transport](../../03-api-reference/transport-buses/transport.md)

Success:
| Field | Type | Meaning |
|---|---|---|
| `success` | boolean | `true` |
| `hasRegistration` | boolean | `true` iff a bus route was found AND payment status parsed |
| `registerNumber` | string? | only when the page has the label |
| `name`, `programme`, `branch` | string? | spread-in from the VTOP page's student row |
| `routeSelected` | string? | "Route Selected" cell |
| `fpReference` | string? | "FP Reference Number" |
| `paymentStatus` | string? | "Payment Status" |
| `busRouteId` | string | hidden `#busRouteId` input - `""` if absent |
| `busUrl` | string | live GPS share link from `/vtop/transport/trackMyBus` (vamosys.com); `""` on any failure - never fatal |
| `qrCode` | string | `data:image/...;base64,…` from `#qrAttendance img` - `""` if none |
| `pageCsrf` | string | `_csrf` from the transport page (falls back to request csrf) |

Failure: `{ success: false, error, code }`, with no `hasRegistration` · 401 `vtop_session_expired` · 502 `vtop_unavailable` (no answer) or `vtop_page_unavailable` (VTOP sent another page) · 500 `server_error` · 400 `{ error: "Missing csrf or authorizedID" }` (**no success field**).
**Typed?** No - `src/types/transport.ts` types the buses feature, not this response.

<Warning>Only a 200 says anything about the student's bus. Keep the saved registration on any other status.</Warning>

## GET /api/buses

**Envelope:** success-wrapped (public, no auth) · **always 200** · reference: [buses](../../03-api-reference/transport-buses/buses.md)

Success: `{ success: true, buses, rules }` - plus `{ error: "Internal server error" }` on the outer catch **with `success:true` still set** (the two keys coexist).

`buses[]` - shape varies by source, all three DB paths normalized-ish:
| Path | Row shape |
|---|---|
| `buses_v2` (preferred) | `{id (route_number, string), type, route (route_name), driverName, driverPhone, whatsappGroup, busLocation, supervisorName, supervisorPhone, driverInchargeName, driverInchargePhone, stops: JSONB[], placements: JSONB[], boardingPoints: string[] (stop names)}` |
| `bus_stops` fallback | same minus placements/supervisor fields; `stops: []` |
| legacy `buses` | `{id, type, route, boardingPoints, driverPhone, driverName, whatsappGroup, busLocation, stops: []}` |
| JSON-file fallback | raw bundled default JSON; `rules: []` |

`rules[]` - raw `transport_rules` rows ordered by `rule_number`; `[]` when the table is missing/broken.
**Typed?** Client-side mirror types only (`BusRoute`, `BusStop`, `BusPlacement`, `TransportRule` in `src/types/transport.ts`) - rows come back verbatim.
