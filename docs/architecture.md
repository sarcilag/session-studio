# Architecture

## 1. Context

The demo answers one product question: **can a merchant launch and manage a discount campaign without an operations ticket, without breaking business rules?**

It is split into small deployables so each concern has a clear owner:

```text
web (Next.js, 3000)  ──/backend/* rewrite──▶  bff (Express, 4002)
                                                │        │
                              X-Merchant-Id ────┘        └──── catalog (Express, 4003)
                              X-Request-Id                     merchants + category metadata
                              X-Actor
                                                ▼
                                           api (Express, 4001) ──▶ PostgreSQL (PGlite, embedded)
                                           rules · lifecycle · events · idempotency
```

| Layer         | Owns                                                                                                     | Never does                                     |
| ------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `web`         | Rendering, form UX, URL-synced filters, optimistic UI states, toasts/dialogs                             | Business rules, direct calls to the domain API |
| `bff`         | UI-shaped aggregation, catalog composition, feature flag enforcement, catalog fallback, error forwarding | State transitions, overlap checks, persistence |
| `api`         | Validation, lifecycle rules, overlap prevention, audit trail, idempotency, reconciliation, SQL           | UI shaping, catalog labels, feature flags      |
| `catalog-sim` | Synthetic merchant/category master data                                                                  | Anything transactional                         |

## 2. Request flows

### 2.1 Dashboard read (`GET /api/v1/dashboard`)

1. Web calls the BFF through the Next.js rewrite (`/backend/api/v1/dashboard`) with `X-Demo-Merchant: lumen`.
2. BFF fans out **in parallel**: catalog merchant + domain API summary + active campaigns + scheduled campaigns.
3. Domain API reconciles time-based transitions first (`scheduled → active`, `active/scheduled → ended`) inside a transaction, then returns the data.
4. BFF sorts live by soonest end and upcoming by soonest start, enriches each campaign with `categoryInfo`, and returns a single payload with `features` and `meta`.
5. If the catalog call fails (timeout 1.5s or error), the BFF serves shared fallback category metadata and sets `meta.degraded: ["catalog"]`; the UI shows a non-blocking notice.

### 2.2 Create with intent (`POST /api/v1/campaigns`)

```text
web ──(Idempotency-Key, body + intent)──▶ bff ──▶ api
                                                  │ BEGIN
                                                  ├─ idempotency lookup (replay or 409 conflict)
                                                  ├─ reconcile time-based transitions
                                                  ├─ INSERT campaign (status = draft) + 'created' event
                                                  ├─ if intent != draft: planTransition + overlap check
                                                  │     ├─ CONFLICT → ROLLBACK, 409 problem (nothing persisted)
                                                  │     └─ OK → UPDATE status + lifecycle event
                                                  ├─ store idempotent response (when key present)
                                                  └─ COMMIT → 201 + Location
```

- The same transaction guarantees a failed **schedule** or **publish** intent never leaves an orphan draft behind.
- If the browser retries the same payload (same key), the API replays the stored response with `Idempotency-Replayed: true`; a different payload with the same key is rejected with `409 idempotency-conflict`.

### 2.3 Lifecycle action (`POST /api/v1/campaigns/:id/actions`)

1. BFF validates the action name with the shared Zod schema.
2. If `action = schedule` and `FEATURE_SCHEDULING=false`, the BFF returns `403 feature-disabled` **without calling the domain API**.
3. Otherwise the request is forwarded. The domain API reconciles, loads the campaign (404 if missing or owned by another merchant), plans the transition, checks overlaps for `schedule`/`publish`, updates the row with an optimistic `WHERE status = expected` guard, and appends the audit event.

### 2.4 Storefront (`GET /api/v1/storefront`)

Returns only `active` campaigns (reconciled first), sorted by soonest end, plus merchant and category metadata. Nothing is stored separately for the storefront: it is the same domain data shaped for shoppers.

## 3. Campaign lifecycle

```text
                 schedule (start > now, no overlap)
        ┌──────────────────────────────────────────────┐
        │                                              ▼
   ┌─────────┐   publish (start ≤ now < end)       ┌───────────┐   start reached   ┌────────┐   end reached   ┌────────┐
   │  draft  │ ───────────────────────────────────▶ │ scheduled │ ────────────────▶ │ active │ ──────────────▶ │ ended  │
   └─────────┘                                      └───────────┘   (system)        └────────┘    (system/end)   └────────┘
        │  │                                              │                               │
        │  └──────────── cancel ────────────┐             ├──────── unschedule ──▶ draft │
        │                                   ▼             │                               │
        │                              ┌───────────┐      └──────────── cancel ────────┐   │
        └──────────── cancel ─────────▶│ cancelled │◀─────────────────────────────────┘   │
                                       └───────────┘                                      │
   draft / scheduled / active ── reconcile: window end reached (system) ──▶ ended ◀───────┘
```

| Action              | Allowed from          | Guard                                                                                     |
| ------------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| `schedule`          | `draft`               | `startsAt > now`, window not ended, no overlap with `scheduled`/`active` in same category |
| `publish`           | `draft`               | `startsAt <= now < endsAt`, no overlap with `scheduled`/`active` in same category         |
| `unschedule`        | `scheduled`           | — → `draft`                                                                               |
| `end`               | `active`              | stamps `endedAt = now`                                                                    |
| `cancel`            | `draft`, `scheduled`  | terminal                                                                                  |
| `PATCH` (edit)      | `draft`               | full replacement of editable fields; non-drafts get `409 state-conflict`                  |
| `system: activated` | `scheduled`           | `startsAt <= now < endsAt`                                                                |
| `system: ended`     | `scheduled`, `active` | `endsAt <= now` (`endedAt = endsAt`)                                                      |

**Overlap rule:** two campaigns in the same merchant and category cannot be `scheduled` or `active` over intersecting windows, using half-open intervals `[start, end)`. Touching windows (new start == existing end) are allowed. Drafts are exempt until they are scheduled or published.

**Discount rules (shared Zod contract):** percentage must be a whole number `1..90`; fixed amount is stored in integer cents and must be `100..5,000,000` ($1.00 – $50,000.00); window must end after it starts and last at most 120 days; title 3–80 chars; notes ≤ 280 chars.

## 4. Data model

```sql
campaigns (
  id uuid pk default gen_random_uuid(),
  merchant_id text not null,
  title text not null,
  description text,
  category text not null,            -- electronics | home | fashion | beauty
  discount_type text not null,       -- percentage | fixed
  discount_value integer not null,   -- percentage points or cents
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz,
  CHECK (status IN ('draft','scheduled','active','ended','cancelled')),
  CHECK (discount_type IN ('percentage','fixed')),
  CHECK (ends_at > starts_at),
  CHECK (discount_value > 0)
)

campaign_events (             -- append-only audit trail, ordered by seq
  seq bigserial pk,
  id uuid not null default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  type text not null,         -- created | updated | scheduled | published | unscheduled | activated | ended | cancelled
  from_status text, to_status text,
  actor text not null,        -- operator name from the BFF or 'system'
  note text,
  created_at timestamptz not null
)

idempotency_keys (
  merchant_id text not null,
  key text not null,
  request_hash text not null, -- sha256 of the canonicalised JSON body
  response_json jsonb not null,
  created_at timestamptz not null,
  primary key (merchant_id, key)
)
```

Indexes: `(merchant_id, created_at desc, id desc)` for cursor pagination, `(merchant_id, status)` for filters, `(merchant_id, category, status, starts_at, ends_at)` for overlap lookups, `(campaign_id, seq)` for the audit trail.

Migrations are idempotent DDL executed at API start. Times are stored in UTC (`timestamptz`) and serialised as ISO 8601 UTC; the UI converts to the browser timezone only for display and datetime inputs.

## 5. Error model

All errors are RFC 9457 `application/problem+json` documents:

```json
{
  "type": "https://github.com/sarcilag/merchant-campaign-portal/blob/main/docs/api.md#overlap-conflict",
  "title": "Campaign overlaps another campaign",
  "status": 409,
  "detail": "\"Spring Sale\" overlaps with \"Winter Audio Drop\" in the same category (2027-03-01 to 2027-03-12). ...",
  "instance": "/api/v1/campaigns",
  "requestId": "8ea5fab4-...",
  "errors": [{ "path": "discountValue", "message": "Percentage must be between 1 and 90" }]
}
```

- `type` is a stable identifier; `detail` is human-readable and safe to show.
- Validation failures (`422`) include every problem in one response: regular field errors plus cross-field issues (discount bounds by type, date ordering, 120-day limit).
- BFF forwards upstream problems unchanged (except `instance`/`requestId` which describe the BFF request). Network failures to the domain API become `502 upstream-unavailable`; the browser maps unreachable BFF to a friendly network problem.
- Unhandled errors return a generic `500 internal-error` — no stack traces or SQL leak to clients; details go to structured logs keyed by `requestId`.

## 6. Observability

- Every request gets an `X-Request-Id` (reused from the incoming header when present) that is propagated web → BFF → domain API and echoed in responses and problem documents.
- API, BFF and catalog log one structured line per completed request (`requestId`, `method`, `path`, `status`, `durationMs`) via pino.
- pino logs are JSON in every environment (easy to ship to any log platform).

## 7. Frontend architecture

- **App Router** with client-rendered views that fetch the BFF through `/backend/*`. Pages: Overview (`/`), Campaigns (`/campaigns`), Builder (`/campaigns/new`), Detail (`/campaigns/[id]`), Edit draft (`/campaigns/[id]/edit`), Storefront (`/storefront`).
- **Providers:** `AppProvider` (merchants, current session, feature flags, demo merchant persisted in `localStorage`) and `ToastProvider` (accessible `aria-live` notifications).
- **State:** local component state plus small pure helpers (`lib/format.ts`, `lib/timeline.ts`, `lib/api.ts`). No global data-cache library — every mutation refreshes the affected detail page after success, and AbortController cancels stale requests on filter changes.
- **Validation:** the builder runs the exact shared Zod schema, maps issues to fields, blocks progression per step, and maps server `422 errors[]` back to the right step if the server rejects something.
- **Design system:** Tailwind v4 `@theme` tokens (background, surface tones, ink/muted/faint text, indigo accent, teal secondary, semantic status colors), custom `.field` / `.glass-card` / `.hero-glow` primitives, Geist Sans + Geist Mono (mono for numerics, IDs and timestamps). Motion is CSS-only, subtle and disabled under `prefers-reduced-motion`.

## 8. Production evolution

This is a deliberate demo, not a production system. The shortest path to production:

1. Replace the demo merchant header with real authentication (OIDC / session cookie) enforced in the BFF; derive the merchant from the session, never from a client header.
2. Swap the embedded PGlite database for a managed PostgreSQL cluster behind the same repository interface; move DDL into versioned migrations.
3. Move time-based reconciliation into an idempotent scheduled worker with row-level locking (`SELECT ... FOR UPDATE SKIP LOCKED`) so status changes happen even when nobody reads the dashboard.
4. Add real authorization (merchant roles: viewer/editor) and an audit log actor derived from the authenticated user.
5. Add observability exporters (OpenTelemetry traces/metrics), rate limiting at the edge and automated backups.

## 9. Production deployment host (single process)

`npm run build` produces two artifacts: a static Next.js export (`apps/web/out`, with `trailingSlash: true`) and an esbuild-bundled backend host (`apps/backend-host/dist/server.mjs`). In production (`node scripts/start-prod.mjs`, used by `render.yaml`):

- **One Node process** serves the static UI on the public `PORT` (`0.0.0.0`) and mounts the BFF Express app at `/backend`, so the browser keeps calling same-origin `/backend/api/v1/*`.
- The catalog (4003) and domain API (4001) still run as separate Express apps on **loopback** inside the same process, and the BFF calls them over HTTP exactly as in development.
- Embedded PostgreSQL (PGlite) lives on local disk; ephemeral-disk hosts reset to seeded demo data on each restart (expected).
- Dynamic screens use query parameters (`/campaigns/detail/?id=<uuid>`, `/campaigns/edit/?id=<uuid>`) so the UI can be fully static-exported.

**Memory note (learned the hard way):** the single process settles around 350–600 MB RSS and spikes while PGlite initializes. A Render free instance (512 MB) was OOM-killed during startup (`used over 512Mi`), even after collapsing from four Node processes to one. Running this on Render therefore requires at least the Starter plan (2 GB); Railway or any host with ≥ 1 GB RAM also works. The clean long-term fix is to point the repository at a managed PostgreSQL instance instead of embedded PGlite (out of scope for the free demo).
