# API reference

Two HTTP surfaces share the same contracts (`packages/shared`):

- **BFF (UI-facing):** `http://localhost:4002`, called by the web app through the Next.js `/backend/*` rewrite.
- **Domain API:** `http://localhost:4001`, the internal service that owns sessions, rules, and persistence.

All timestamps are ISO 8601 UTC. All bodies are JSON. Errors are RFC 9457 Problem Details (`application/problem+json`).

## Conventions & headers

| Header             | Sent by                | Purpose                                                                                                |
| ------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------ |
| `X-Demo-Workspace` | Web → BFF              | Demo workspace selector (`northstar` or `harbor`). Optional on `/workspace` (defaults to `northstar`). |
| `X-Workspace-Id`   | BFF → Domain API       | Tenant scope for every query and write. Required by the Domain API.                                    |
| `X-Actor`          | BFF → Domain API       | Operator name recorded in audit events (`Maya Chen`, `Diego Ríos`, …).                                 |
| `X-Request-Id`     | All hops               | Request correlation. Echoed in the response and in problem documents. Header echoed in responses.      |
| `Idempotency-Key`  | Web → BFF → Domain API | Safe retries for `POST /api/v1/sessions` (8–128 chars, scoped per workspace).                          |

## Problem types

Problem `type` values are stable URIs that resolve to the anchors below (document base: this file on GitHub `main`).

### validation-error

`422`: one or more fields are invalid. `errors[]` lists `{ path, message, code? }` for **every** problem found (field and cross-field rules).

Example: capacity `600`, title `"x"`, unknown track, and an end date before the start date are reported together.

### bad-request

`400` (or `413` for oversized bodies): malformed JSON, missing/unknown workspace header, invalid `Idempotency-Key`, or an invalid pagination cursor.

### not-found

`404`: the session, workspace, or route does not exist. Sessions owned by another workspace also return `404`, so existence is not disclosed.

### state-conflict

`409`: the action is not legal for the current status or time window, or the target is locked. Examples: scheduling a non-draft, publishing a future window, editing a scheduled/live session, acting on a terminal session, optimistic concurrency mismatch.

### overlap-conflict

`409`: scheduling or publishing would overlap a `scheduled` or `active` session in the same workspace and track. Windows are half-open `[start, end)`, so touching boundaries are allowed. The detail names the conflicting session and its dates.

### idempotency-conflict

`409`: the same `Idempotency-Key` was reused with a different request body. Retry with the original body or a new key.

### feature-disabled

`403`: the action is behind a feature flag that is off for this workspace. Currently `schedule` when `FEATURE_SCHEDULING=false` (dark launch). Drafts and immediate publishing remain available.

### upstream-unavailable

`502`: a downstream service (Domain API or catalog) timed out, refused the connection, or returned an invalid payload. Catalog failures on read endpoints do **not** return 502: the BFF serves shared fallback metadata and sets `meta.degraded: ["catalog"]`.

### internal-error

`500`: unexpected server error. No stack traces or SQL details are leaked; correlate with `requestId` in structured logs.

### network-error

Client-side only (`lib/api.ts`): the browser could not reach the BFF (services not running, offline). `status` is `0`.

## BFF endpoints

### `GET /api/v1/workspaces`

Returns the demo workspaces for the workspace switcher. Falls back to shared reference data when the catalog is down.

```json
{
  "workspaces": [
    {
      "id": "northstar",
      "name": "Northstar Academy",
      "tagline": "Hands-on workshops for data and product teams",
      "initials": "NA",
      "accent": "#818cf8",
      "operator": { "name": "Maya Chen", "role": "Program Operations" }
    }
  ]
}
```

### `GET /api/v1/workspace`

Headers: `X-Demo-Workspace` (optional, default `northstar`).

```json
{
  "workspace": {
    "id": "northstar",
    "name": "Northstar Academy",
    "tagline": "Hands-on workshops for data and product teams",
    "initials": "NA",
    "accent": "#818cf8",
    "operator": { "name": "Maya Chen", "role": "Program Operations" }
  },
  "tracks": [
    {
      "id": "data",
      "label": "Data & AI",
      "description": "Analytics, SQL and applied machine learning",
      "accent": "#818cf8"
    }
  ],
  "features": { "scheduling": true },
  "meta": { "generatedAt": "2027-03-10T12:00:00.000Z", "degraded": [] }
}
```

### `GET /api/v1/dashboard`

Headers: `X-Demo-Workspace` (required).

One aggregated call for the overview: `workspace`, `tracks`, `features`, `summary` (`{ total, byStatus }`), `live` (active sessions sorted by soonest end, up to 4), `upcoming` (scheduled sessions sorted by soonest start, up to 4), and `meta`. Each session is a `SessionView`: all session fields plus `trackInfo`.

### `GET /api/v1/sessions`

Query: `status` (`draft|scheduled|active|ended|cancelled`), `track` (`data|product|design|leadership`), `q` (≤ 80 chars, case-insensitive on title/description), `cursor`, `limit` (1–50, default 8).

```json
{ "items": [SessionView], "nextCursor": "MTc4…|d665…", "meta": { "generatedAt": "…", "degraded": [] } }
```

Cursors are opaque base64url tokens over `(created_at, id)` ordered newest first. Send `nextCursor` back as `cursor`; an invalid cursor returns `400 bad-request`.

### `GET /api/v1/sessions/:id`

Returns `{ session: SessionView, events: SessionEvent[], meta }`. Events are ordered oldest → newest. The BFF intentionally returns `404` for the literal id `summary`; aggregated metrics live in `/dashboard`.

### `POST /api/v1/sessions`

Headers: `X-Demo-Workspace`, optional `Idempotency-Key`.

```bash
curl -X POST http://localhost:4002/api/v1/sessions \
  -H "Content-Type: application/json" \
  -H "X-Demo-Workspace: northstar" \
  -H "Idempotency-Key: session-9f2c1d7e-2d1a-4d0e-9a4e-5b4e3c2a1f00" \
  -d '{
    "title": "Product Discovery Sprint",
    "description": "Two-week discovery sprint for product teams",
    "track": "product",
    "capacity": 30,
    "startsAt": "2027-04-01T14:00:00.000Z",
    "endsAt": "2027-04-15T04:59:00.000Z",
    "intent": "schedule"
  }'
```

- `intent` is `draft` (default), `schedule`, or `publish`. Non-draft intents are validated and applied **inside the same transaction** as the insert; a conflict returns `409` and nothing is created.
- Success: `201`, `Location: /api/v1/sessions/:id`, body `{ "session": SessionView }`.
- Replay with the same key + body: `201` with `Idempotency-Replayed: true` and the original body.
- Same key + different body: `409 idempotency-conflict`.

### `PATCH /api/v1/sessions/:id`

Full replacement of the editable fields (`title`, `description`, `track`, `capacity`, `startsAt`, `endsAt`). Drafts only; scheduled, live, and terminal sessions return `409 state-conflict`. Records an `updated` audit event listing changed fields.

### `POST /api/v1/sessions/:id/actions`

Body: `{ "action": "schedule" | "publish" | "unschedule" | "end" | "cancel" }`. Returns `{ session: SessionView }`.

```bash
# publish a draft whose window contains now
curl -X POST http://localhost:4002/api/v1/sessions/<id>/actions \
  -H "Content-Type: application/json" -H "X-Demo-Workspace: northstar" \
  -d '{"action":"publish"}'
```

- `403 feature-disabled` when scheduling is disabled by the flag.
- `409 state-conflict` when the action is illegal for the current status or window.
- `409 overlap-conflict` when scheduling or publishing would overlap.

### `GET /api/v1/schedule`

Returns live sessions only: `{ workspace, tracks, sessions: SessionView[], meta }`, sorted by soonest end.

## Domain API endpoints

Same paths under `http://localhost:4001`, always requiring `X-Workspace-Id` (unknown or missing → `400 bad-request`). Additional endpoint:

- `GET /api/v1/sessions/summary` → `{ "total": 5, "byStatus": { "draft": 1, "scheduled": 1, "active": 1, "ended": 1, "cancelled": 1 } }`

The domain API returns raw `Session` objects (no `trackInfo`), `Location` headers, `Idempotency-Replayed`, and the same problem documents. Audit events live in `GET /api/v1/sessions/:id` (`{ session, events }`).

## Status codes

| Code  | Used for                                                                          |
| ----- | --------------------------------------------------------------------------------- |
| `200` | Reads and successful actions/edits                                                |
| `201` | Session created (also on idempotent replay)                                       |
| `400` | Malformed JSON, missing/unknown workspace header, bad cursor, bad idempotency key |
| `403` | Feature disabled (scheduling dark launch)                                         |
| `404` | Unknown route, unknown session, session owned by another workspace                |
| `409` | State conflict, overlap conflict, idempotency conflict                            |
| `413` | Request body larger than 32 KB                                                    |
| `422` | Validation errors (`errors[]`)                                                    |
| `500` | Unexpected server error (`internal-error`)                                        |
| `502` | Downstream service unavailable or invalid payload                                 |

## Error examples

**Overlap conflict (`409`)**

```json
{
  "type": "https://github.com/sarcilag/session-studio/blob/main/docs/api.md#overlap-conflict",
  "title": "Session overlaps another session",
  "status": 409,
  "detail": "\"Product Discovery Sprint\" overlaps with \"Roadmap Lab\" in the same track (2026-12-30 to 2027-01-13). Two scheduled or live sessions cannot target the same track on overlapping dates.",
  "instance": "/api/v1/sessions",
  "requestId": "3479ff10-17dc-46b8-a10e-05a8548f7fce"
}
```

**Validation failure (`422`)**

```json
{
  "type": "https://github.com/sarcilag/session-studio/blob/main/docs/api.md#validation-error",
  "title": "Validation failed",
  "status": 422,
  "detail": "One or more fields are invalid.",
  "errors": [
    { "path": "capacity", "message": "Capacity must be between 1 and 500 seats", "code": "custom" },
    { "path": "endsAt", "message": "End date must be after the start date", "code": "custom" }
  ],
  "instance": "/api/v1/sessions",
  "requestId": "…"
}
```
