# API reference

Two HTTP surfaces share the same contracts (`packages/shared`):

- **BFF (UI-facing):** `http://localhost:4002` — called by the web app through the Next.js `/backend/*` rewrite.
- **Domain API:** `http://localhost:4001` — internal service that owns campaigns, rules and persistence.

All timestamps are ISO 8601 UTC. All bodies are JSON. Errors are RFC 9457 Problem Details (`application/problem+json`).

## Conventions & headers

| Header            | Sent by                | Purpose                                                                                           |
| ----------------- | ---------------------- | ------------------------------------------------------------------------------------------------- |
| `X-Demo-Merchant` | Web → BFF              | Demo workspace selector (`lumen` or `atelier`). Optional on `/session` (defaults to `lumen`).     |
| `X-Merchant-Id`   | BFF → Domain API       | Tenant scope for every query and write. Required by the Domain API.                               |
| `X-Actor`         | BFF → Domain API       | Operator name recorded in audit events (`Maya Chen`, `Diego Ríos`, …).                            |
| `X-Request-Id`    | All hops               | Request correlation. Echoed in the response and in problem documents. Header echoed in responses. |
| `Idempotency-Key` | Web → BFF → Domain API | Safe retries for `POST /api/v1/campaigns` (8–128 chars, scoped per merchant).                     |

## Problem types

Problem `type` values are stable URIs that resolve to the anchors below (document base: this file on GitHub `main`).

### validation-error

`422` — one or more fields are invalid. `errors[]` lists `{ path, message, code? }` for **every** problem found (field + cross-field rules).

Example: percentage `120`, title `"x"`, unknown category and an end date before the start date are reported together.

### bad-request

`400` (or `413` for oversized bodies) — malformed JSON, missing/unknown merchant header, invalid `Idempotency-Key`, or an invalid pagination cursor.

### not-found

`404` — campaign, merchant or route does not exist. Campaigns owned by another merchant also return `404` (existence is not disclosed).

### state-conflict

`409` — the action is not legal for the current status or time window, or the target is locked. Examples: scheduling a non-draft, publishing a future window, editing a scheduled/live campaign, acting on a terminal campaign, optimistic concurrency mismatch.

### overlap-conflict

`409` — scheduling or publishing would overlap a `scheduled` or `active` campaign in the same merchant and category. Windows are half-open `[start, end)`: touching boundaries are allowed. The detail names the conflicting campaign and its dates.

### idempotency-conflict

`409` — the same `Idempotency-Key` was reused with a different request body. Retry with the original body or a new key.

### feature-disabled

`403` — the action is behind a feature flag that is off for this workspace. Currently `schedule` when `FEATURE_SCHEDULING=false` (dark launch). Drafts and immediate publishing remain available.

### upstream-unavailable

`502` — a downstream service (Domain API or catalog) timed out, refused the connection or returned an invalid payload. Catalog failures on read endpoints do **not** return 502: the BFF serves shared fallback metadata and sets `meta.degraded: ["catalog"]`.

### internal-error

`500` — unexpected server error. No stack traces or SQL details are leaked; correlate with `requestId` in structured logs.

### network-error

Client-side only (`lib/api.ts`): the browser could not reach the BFF (services not running, offline). `status` is `0`.

## BFF endpoints

### `GET /api/v1/merchants`

Returns the demo merchants for the workspace switcher. Falls back to shared reference data when the catalog is down.

```json
{
  "merchants": [
    {
      "id": "lumen",
      "name": "Lumen Home & Tech",
      "tagline": "…",
      "initials": "LH",
      "accent": "#818cf8"
    }
  ]
}
```

### `GET /api/v1/session`

Headers: `X-Demo-Merchant` (optional, default `lumen`).

```json
{
  "merchant": {
    "id": "lumen",
    "name": "Lumen Home & Tech",
    "tagline": "…",
    "initials": "LH",
    "accent": "#818cf8",
    "operator": { "name": "Maya Chen", "role": "Store Operations" }
  },
  "categories": [
    {
      "id": "electronics",
      "label": "Electronics",
      "description": "Audio, wearables and smart devices",
      "accent": "#818cf8"
    }
  ],
  "features": { "scheduling": true },
  "meta": { "generatedAt": "2027-03-10T12:00:00.000Z", "degraded": [] }
}
```

### `GET /api/v1/dashboard`

Headers: `X-Demo-Merchant` (required).

One aggregated call for the overview: `merchant`, `categories`, `features`, `summary` (`{ total, byStatus }`), `live` (active campaigns sorted by soonest end, up to 4), `upcoming` (scheduled campaigns sorted by soonest start, up to 4) and `meta`. Each campaign is a `CampaignView`: all campaign fields plus `categoryInfo`.

### `GET /api/v1/campaigns`

Query: `status` (`draft|scheduled|active|ended|cancelled`), `category` (`electronics|home|fashion|beauty`), `q` (≤ 80 chars, case-insensitive on title/notes), `cursor`, `limit` (1–50, default 8).

```json
{ "items": [CampaignView], "nextCursor": "MTc4…|d665…", "meta": { "generatedAt": "…", "degraded": [] } }
```

Cursors are opaque base64url tokens over `(created_at, id)` ordered newest first. Send `nextCursor` back as `cursor`; an invalid cursor returns `400 bad-request`.

### `GET /api/v1/campaigns/:id`

Returns `{ campaign: CampaignView, events: CampaignEvent[], meta }`. Events are ordered oldest → newest. (The BFF intentionally returns `404` for the literal id `summary`; aggregated metrics live in `/dashboard`.)

### `POST /api/v1/campaigns`

Headers: `X-Demo-Merchant`, optional `Idempotency-Key`.

```bash
curl -X POST http://localhost:4002/api/v1/campaigns \
  -H "Content-Type: application/json" \
  -H "X-Demo-Merchant: lumen" \
  -H "Idempotency-Key: campaign-9f2c1d7e-2d1a-4d0e-9a4e-5b4e3c2a1f00" \
  -d '{
    "title": "Spring Audio Sale",
    "description": "20% off audio for the new season",
    "category": "electronics",
    "discountType": "percentage",
    "discountValue": 20,
    "startsAt": "2027-04-01T14:00:00.000Z",
    "endsAt": "2027-04-15T04:59:00.000Z",
    "intent": "schedule"
  }'
```

- `intent` is `draft` (default), `schedule` or `publish`. Non-draft intents are validated and applied **inside the same transaction** as the insert; a conflict returns `409` and nothing is created.
- Success: `201`, `Location: /api/v1/campaigns/:id`, body `{ "campaign": CampaignView }`.
- Replay with the same key + body: `201` with `Idempotency-Replayed: true` and the original body.
- Same key + different body: `409 idempotency-conflict`.

### `PATCH /api/v1/campaigns/:id`

Full replacement of the editable fields (`title`, `description`, `category`, `discountType`, `discountValue`, `startsAt`, `endsAt`). Drafts only — scheduled, live and terminal campaigns return `409 state-conflict`. Records an `updated` audit event listing changed fields.

### `POST /api/v1/campaigns/:id/actions`

Body: `{ "action": "schedule" | "publish" | "unschedule" | "end" | "cancel" }`. Returns `{ campaign: CampaignView }`.

```bash
# publish a draft whose window contains now
curl -X POST http://localhost:4002/api/v1/campaigns/<id>/actions \
  -H "Content-Type: application/json" -H "X-Demo-Merchant: lumen" \
  -d '{"action":"publish"}'
```

- `403 feature-disabled` when scheduling is disabled by the flag.
- `409 state-conflict` when the action is illegal for the current status/window.
- `409 overlap-conflict` when scheduling/publishing would overlap.

### `GET /api/v1/storefront`

Returns live campaigns only: `{ merchant, categories, campaigns: CampaignView[], meta }`, sorted by soonest end.

## Domain API endpoints

Same paths under `http://localhost:4001`, always requiring `X-Merchant-Id` (unknown or missing → `400 bad-request`). Additional endpoint:

- `GET /api/v1/campaigns/summary` → `{ "total": 5, "byStatus": { "draft": 1, "scheduled": 1, "active": 1, "ended": 1, "cancelled": 1 } }`

The domain API returns raw `Campaign` objects (no `categoryInfo`), `Location` headers, `Idempotency-Replayed`, and the same problem documents. Audit events live in `GET /api/v1/campaigns/:id` (`{ campaign, events }`).

## Status codes

| Code  | Used for                                                                         |
| ----- | -------------------------------------------------------------------------------- |
| `200` | Reads and successful actions/edits                                               |
| `201` | Campaign created (also on idempotent replay)                                     |
| `400` | Malformed JSON, missing/unknown merchant header, bad cursor, bad idempotency key |
| `403` | Feature disabled (scheduling dark launch)                                        |
| `404` | Unknown route, unknown campaign, campaign owned by another merchant              |
| `409` | State conflict, overlap conflict, idempotency conflict                           |
| `413` | Request body larger than 32 KB                                                   |
| `422` | Validation errors (`errors[]`)                                                   |
| `500` | Unexpected server error (`internal-error`)                                       |
| `502` | Downstream service unavailable or invalid payload                                |

## Error examples

**Overlap conflict (`409`)**

```json
{
  "type": "https://github.com/sarcilag/merchant-campaign-portal/blob/main/docs/api.md#overlap-conflict",
  "title": "Campaign overlaps another campaign",
  "status": 409,
  "detail": "\"Spring Audio Sale\" overlaps with \"Winter Audio Drop\" in the same category (2026-12-30 to 2027-01-13). Two scheduled or live campaigns cannot target the same category on overlapping dates.",
  "instance": "/api/v1/campaigns",
  "requestId": "3479ff10-17dc-46b8-a10e-05a8548f7fce"
}
```

**Validation failure (`422`)**

```json
{
  "type": "https://github.com/sarcilag/merchant-campaign-portal/blob/main/docs/api.md#validation-error",
  "title": "Validation failed",
  "status": 422,
  "detail": "One or more fields are invalid.",
  "errors": [
    { "path": "discountValue", "message": "Percentage must be between 1 and 90", "code": "custom" },
    { "path": "endsAt", "message": "End date must be after the start date", "code": "custom" }
  ],
  "instance": "/api/v1/campaigns",
  "requestId": "…"
}
```
