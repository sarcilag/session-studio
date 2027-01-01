# Merchant Campaign Portal — Campaign Studio

[![CI](https://github.com/sarcilag/merchant-campaign-portal/actions/workflows/ci.yml/badge.svg)](https://github.com/sarcilag/merchant-campaign-portal/actions/workflows/ci.yml)

**Self-service discount campaign portal for merchants.** Create a campaign, pick the offer and the window, publish it now or schedule it, and preview exactly what shoppers see — with business rules, a full audit trail and an API that behaves like a production service.

Built as an **independent, runnable full-stack demo** with Next.js, TypeScript, a Node.js **BFF + domain API**, and real PostgreSQL (embedded PGlite — no Docker required).

> **Independent demo.** Merchants, campaigns, operators and every record are synthetic. Built from scratch; not affiliated with, derived from, or containing code, data or UI from any employer.

![Campaign Studio overview](docs/screenshots/overview.png)

## The problem

Merchants usually depend on an operations ticket to launch a discount: someone on the internal team has to configure it, check the dates and hope nothing overlaps. That slows down campaigns and creates avoidable errors.

This demo explores the self-service version of that workflow:

- **Merchants own their campaigns** — create, edit drafts, publish now, schedule, unschedule, end or cancel, all with clear rules.
- **Business rules are enforced server-side** — state machine, date windows, discount bounds, overlap prevention, optimistic status updates.
- **Shoppers only see what is live** — a storefront preview fed by the same domain API.
- **Operators can trust the result** — every status change lands in an immutable audit trail.

## Screenshots

| Create a campaign (3-step wizard + live shopper preview) | Campaign detail with contextual actions & audit trail    |
| -------------------------------------------------------- | -------------------------------------------------------- |
| ![Campaign wizard](docs/screenshots/campaign-wizard.png) | ![Campaign detail](docs/screenshots/campaign-detail.png) |

| Campaign manager (tabs, search, filters, cursor pagination) | Shopper storefront preview                     |
| ----------------------------------------------------------- | ---------------------------------------------- |
| ![Campaigns](docs/screenshots/campaigns.png)                | ![Storefront](docs/screenshots/storefront.png) |

## What you can do

- **Overview dashboard** — greeting, KPIs (live, scheduled, drafts, total), "Next up" hero card, live and upcoming lists, and a 14-day timeline that projects live + scheduled campaigns.
- **Campaign manager** — filter by status tabs, category and debounced full-text search; URL-synced filters; opaque cursor pagination ("Load more").
- **Three-step builder** — Basics → Offer → Schedule & review, progressive disclosure, inline validation, presets, and a live **shopper preview** sidebar. Drafts can be edited; scheduled/live campaigns are locked with an explanation.
- **Atomic create-with-intent** — "Save draft", "Schedule campaign" or "Publish now" are a single POST: either the whole intent succeeds or nothing is created (e.g., an overlapping schedule rolls back cleanly).
- **Lifecycle actions** — `schedule`, `publish`, `unschedule`, `end`, `cancel`; time-based reconciliation automatically activates due campaigns and ends expired ones.
- **Idempotent writes** — `Idempotency-Key` on `POST /campaigns`; safe retries replay the original response instead of duplicating campaigns.
- **Demo multi-tenancy** — switch between two synthetic merchants; cross-tenant reads and writes return `404` (existence is not leaked) and every query is scoped in SQL.
- **Graceful degradation** — the BFF aggregates the domain API with a simulated downstream catalog service; if the catalog is slow or down, the UI keeps working with shared fallback metadata and flags `meta.degraded: ["catalog"]`.
- **Dark-launch feature flag** — `FEATURE_SCHEDULING=false` hides/disables scheduling (UI adapts, BFF returns `403 feature-disabled`) while drafts and "Publish now" keep working.
- **Operational polish** — RFC 9457 `application/problem+json` errors everywhere, `X-Request-Id` propagation across web → BFF → API, structured pino logs, `helmet` security headers, request size limits, accessible dialogs/toasts/focus states, reduced-motion support.

## Architecture

```text
Browser
  │  same-origin /backend/* (Next.js rewrite proxy — no CORS, no tokens in the browser bundle)
  ▼
┌────────────────────────────┐        ┌───────────────────────────────┐
│  web  Next.js 16 (3000)    │        │  bff  Express 5 (4002)        │
│  React 19 · Tailwind v4    │───────▶│  aggregates, shapes UI data,  │
│  App Router, client pages  │        │  feature flags, resilience    │
└────────────────────────────┘        └───────────────┬───────────────┘
                                                      │ X-Merchant-Id · X-Actor · X-Request-Id · Idempotency-Key
                                                      ▼
                                      ┌───────────────────────────────┐        ┌─────────────────────────┐
                                      │  api  Express 5 (4001)        │        │  catalog (4003)         │
                                      │  domain rules, lifecycle,     │        │  simulated downstream   │
                                      │  audit trail, idempotency     │        │  merchant/category data │
                                      └───────────────┬───────────────┘        └────────────▲────────────┘
                                                      ▼                                     │ (BFF calls it; falls back
                                      ┌───────────────────────────────┐                     │  to shared data if down)
                                      │  PostgreSQL (PGlite, embedded)│─────────────────────┘
                                      │  campaigns · campaign_events  │
                                      │  idempotency_keys             │
                                      └───────────────────────────────┘
```

| Workspace           | Role                                     | Port                                      | Notes                                                                                                                           |
| ------------------- | ---------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`          | Next.js App Router UI                    | 3000                                      | Proxies `/backend/*` to the BFF via `BFF_URL` rewrite                                                                           |
| `apps/bff`          | Backend-for-Frontend                     | 4002                                      | Composition, feature flag, catalog fallback, error forwarding                                                                   |
| `apps/api`          | Domain API + PostgreSQL                  | 4001                                      | Rules, state machine, events, idempotency, reconciliation                                                                       |
| `apps/catalog-sim`  | Simulated legacy catalog                 | 4003                                      | Merchants + category metadata (separate deployable)                                                                             |
| `apps/backend-host` | Backend host + static web (dev & deploy) | public `PORT` (prod) · loopback 4001-4003 | Runs catalog + API + BFF in one Node process; in production also serves the static Next export and mounts the BFF at `/backend` |
| `packages/shared`   | Contracts                                | —                                         | Zod schemas, types, demo reference data, problem types                                                                          |

More detail: [`docs/architecture.md`](docs/architecture.md) · API reference: [`docs/api.md`](docs/api.md) · Trade-offs and prior art: [`docs/decisions.md`](docs/decisions.md).

## Tech stack

- **Frontend:** Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS v4, Geist fonts, lucide-react
- **Backend:** Node.js 22+, Express 5, TypeScript, Zod 4 (shared contracts), pino, helmet
- **Data:** PostgreSQL via [`@electric-sql/pglite`](https://github.com/electric-sql/pglite) — a real Postgres engine embedded in-process, with plain SQL migrations and hand-written queries (no ORM)
- **Testing:** Vitest (API domain + HTTP integration with real PGlite), Supertest, Testing Library + jsdom
- **Tooling:** npm workspaces, tsx, ESLint 9 (flat config), Prettier, GitHub Actions

## Quick start

Requirements: **Node.js 22+** and npm. No Docker, no database server, no API keys.

```bash
npm install
npm run dev
```

Open **http://localhost:3000**. That single command starts two processes: the **backend host** (catalog `4003`, domain API `4001` and BFF `4002` as three Express apps inside one Node process on loopback) and the **web app** (`3000`). The API creates its embedded PostgreSQL database in `.data/pg` and seeds two synthetic merchants with realistic campaigns and audit history relative to "now". The same services can still be run individually with `dev:catalog`, `dev:api`, `dev:bff` and `dev:web`.

```bash
# Optional: customise ports, URLs, feature flag or log level
cp .env.example .env
```

| Variable                                 | Default                           | Purpose                                                     |
| ---------------------------------------- | --------------------------------- | ----------------------------------------------------------- |
| `CATALOG_PORT` / `API_PORT` / `BFF_PORT` | `4003` / `4001` / `4002`          | Service ports                                               |
| `API_BASE_URL` / `CATALOG_BASE_URL`      | `http://localhost:4001` / `:4003` | Internal service URLs used by the BFF                       |
| `BFF_URL`                                | `http://127.0.0.1:4002`           | Target of the Next.js `/backend/*` rewrite                  |
| `PGLITE_DATA_DIR`                        | `../../.data/pg`                  | Embedded PostgreSQL data directory (relative to `apps/api`) |
| `FEATURE_SCHEDULING`                     | `true`                            | Set to `false` to simulate the scheduling dark launch       |
| `LOG_LEVEL`                              | `info`                            | pino log level                                              |

**Reset demo data:** stop the dev processes, delete `.data/pg`, and start again.

**Useful scripts (run from the repo root):**

```bash
npm run dev            # start everything
npm test               # API (45) + BFF (17) + web (30) tests
npm run typecheck      # tsc --noEmit in all five workspaces
npm run lint           # ESLint 9 flat config
npm run format:check   # Prettier check
npm run build          # typecheck + production Next.js build
```

## Deploy (ONE Node process — needs ≥ 1 GB RAM)

The repo ships a production entry point, `scripts/start-prod.mjs`, that serves **everything from a single Node process**:

- `apps/web` is built as a **static Next.js export** (`output: 'export'`, `apps/web/out`).
- `apps/backend-host` (bundled to `dist/server.mjs` with esbuild by `scripts/build-backend.mjs`) serves that static UI on the public `PORT` (`0.0.0.0`), mounts the BFF at `/backend` on the same port, and runs catalog + domain API on loopback ports — all inside one process with embedded PostgreSQL (PGlite) on local disk.

**Memory reality check:** the single process settles around **~350–600 MB RSS** (PGlite's WASM Postgres dominates) and can spike higher during first-time database init. A **Render free instance (512 MB) runs out of memory** while starting the database — verified in practice. Use a host/plan with **≥ 1 GB RAM** (for example Render Starter or Railway). On hosts with ephemeral disks every restart resets the demo to its seeded state (expected for a demo).

- **Render:** [`render.yaml`](render.yaml) defines a Node web service with build `npm ci && npm run build`, start `node scripts/start-prod.mjs`, health check `/` and Node 22. Create it from the Blueprint and upgrade the instance to at least Starter (2 GB) — the free 512 MB plan is not enough.
- **Railway or any Node host with ≥ 1 GB:** build `npm run build`, start `npm run start:prod` (or `node scripts/start-prod.mjs`), Node 22+, no extra services, databases or environment variables required.
- Rehearse the production topology locally:

```bash
npm run build
PORT=3100 npm run start:prod   # PowerShell: $env:PORT=3100; npm run start:prod
# http://localhost:3100 and http://localhost:3100/backend/api/v1/session
```

## Testing

**92 tests across three layers — `npm test`:**

| Layer      | Count | What it proves                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api` | 45    | Pure lifecycle rules (transitions, overlap intervals, editability) · Zod contract edge cases · HTTP integration through Supertest on a **real in-memory PostgreSQL**: validation 422s with all fields at once, 400/404/409 problems, cursor pagination, tenant isolation, idempotency replay/conflict, atomic create-with-intent rollback, reconciliation as time advances |
| `apps/bff` | 17    | Aggregation in one dashboard call, catalog metadata composition, **catalog outage fallback + `meta.degraded`**, upstream 502 mapping, idempotency propagation, 409/422 forwarding, `404` for `/campaigns/summary`, scheduling dark-launch 403                                                                                                                              |
| `apps/web` | 30    | Shared formatting utilities, timeline projection math, API client problem parsing, badges, and the **3-step wizard rendered with Testing Library** (validation, category/preset selection, fixed-amount → cents conversion, draft/schedule payloads, dark-launch behaviour, server conflict banner)                                                                        |

The BFF tests boot the real domain API against an in-memory PGlite database and a catalog stub over local HTTP — no mocked business logic.

## API at a glance

| Method  | BFF endpoint (UI-facing)        | Purpose                                                          |
| ------- | ------------------------------- | ---------------------------------------------------------------- |
| `GET`   | `/api/v1/merchants`             | Demo merchants for the workspace switcher                        |
| `GET`   | `/api/v1/session`               | Merchant, eligible categories, feature flags                     |
| `GET`   | `/api/v1/dashboard`             | One aggregated call: summary, live, upcoming, merchant, features |
| `GET`   | `/api/v1/campaigns`             | List with `status`, `category`, `q`, `cursor`, `limit`           |
| `GET`   | `/api/v1/campaigns/:id`         | Campaign detail + ordered audit trail                            |
| `POST`  | `/api/v1/campaigns`             | Create draft, or atomically create + schedule/publish (`intent`) |
| `PATCH` | `/api/v1/campaigns/:id`         | Edit a draft (locked for non-drafts)                             |
| `POST`  | `/api/v1/campaigns/:id/actions` | `schedule`, `publish`, `unschedule`, `end`, `cancel`             |
| `GET`   | `/api/v1/storefront`            | Live campaigns for the shopper preview                           |

Domain API runs the same surface under `/api/v1/campaigns*` with `X-Merchant-Id` required. Errors use **RFC 9457 Problem Details** (`application/problem+json`) with stable `type` URIs, `detail`, `instance`, `requestId`, and an `errors[]` array for validation failures. Full reference and curl examples: [`docs/api.md`](docs/api.md).

## Project structure

```text
.
├── apps/
│   ├── web/               # Next.js UI (App Router, Tailwind v4)
│   │   └── src/{app,components,lib,providers,test}
│   ├── backend-host/      # Runs catalog + domain API + BFF in one Node process (dev & deploy)
│   ├── bff/               # Express BFF: aggregation, flags, fallbacks
│   ├── api/               # Express domain API: rules, SQL repo, seed
│   └── catalog-sim/       # Simulated downstream catalog service
├── packages/
│   └── shared/            # Zod contracts, types, demo reference data, problem URIs
├── docs/
│   ├── architecture.md    # Components, data flow, lifecycle, database
│   ├── api.md             # Endpoint reference, problem types, examples
│   ├── decisions.md       # Trade-offs, what I'd do next, prior art
│   └── screenshots/       # Real screenshots of the running app
├── .github/workflows/ci.yml
├── .env.example
├── LICENSE
└── package.json           # npm workspaces + root scripts
```

## Design & engineering decisions (short version)

- **Why a BFF?** The UI needs one dashboard call, catalog labels, feature flags and a stable public contract. Keeping aggregation/shaping in the BFF lets the domain API stay focused on rules and data. The BFF contains no business rules — it cannot decide whether a campaign may be scheduled.
- **Why a single Node process in production?** `npm run build` produces a static Next.js export plus one esbuild-bundled backend host (`apps/backend-host`). In production that host serves the static UI on the public `PORT`, mounts the BFF at `/backend`, and keeps catalog + domain API on loopback — the same three Express apps with the same HTTP contracts, but one less runtime process. Note that embedded PostgreSQL (PGlite) still needs ~400–600 MB RSS, so a host with at least 1 GB RAM is required (a 512 MB Render free instance runs out of memory on boot). For a zero-memory-footprint deploy, swapping PGlite for a managed PostgreSQL behind the same repository interface is the planned next step.
- **Why PostgreSQL via PGlite?** Real Postgres semantics (constraints, `timestamptz`, `jsonb`, transactions, `ILIKE`, `uuid`) with zero setup. The repository is plain SQL behind a small `Queryable` interface, so swapping to a networked Postgres pool is an adapter change, not a rewrite.
- **Why atomic create-with-intent?** Without it, "create then schedule" can leave an orphan draft when the schedule conflicts. One transaction makes the user's intent all-or-nothing.
- **Why reconcile time on read?** A demo should not need a cron worker. Status transitions driven by time are applied lazily in the same transaction as reads/writes, with system events recorded in the audit trail. For production, an idempotent scheduled worker would move this out of the request path.
- **Why Zod in a shared package?** One source of truth for field rules, request bodies and response shapes used by the API, the BFF and the web forms. The API additionally merges cross-field issues with field errors so a `422` reports every problem at once.
- **Why these UI choices?** One primary action per screen, progressive disclosure in the wizard, defaults that already make sense (15% for 14 days starting tomorrow), empty/loading/error states everywhere, and a live shopper preview so merchants see the outcome before committing.

Full list, limitations and next steps: [`docs/decisions.md`](docs/decisions.md).

## Security notes & limitations (on purpose, this is a demo)

- **No real authentication.** A demo merchant switcher sends `X-Demo-Merchant`; the BFF translates it to the internal `X-Merchant-Id`. The API scopes every query by merchant and returns `404` for other merchants' campaigns (no existence leak). Replacing this with real auth (OIDC/session) is explicitly out of scope — the seam is isolated in the BFF.
- **Embedded single-process database.** PGlite is ideal for a zero-setup demo; production would use a managed PostgreSQL with migrations (`synchronize` does not exist here; tables are created with `CREATE TABLE IF NOT EXISTS`).
- **Rate limiting, email and payments** are out of scope.
- **No real shoppers or offers.** No checkout, redemption or discount calculation at payment time; the storefront is a preview of live campaigns.

## License

[MIT](./LICENSE) © Santiago Arcila Guzmán

---

**Santiago Arcila Guzmán** · Senior Frontend & Full-Stack Engineer · [LinkedIn](https://linkedin.com/in/santiago-arcilag-dev) · [GitHub](https://github.com/sarcilag)
