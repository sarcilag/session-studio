# Session Studio: Self-Service Workshop Scheduling Portal

[![CI](https://github.com/sarcilag/session-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/sarcilag/session-studio/actions/workflows/ci.yml)

**Live demo:** https://session-studio.onrender.com. Deployed on Render's free plan; it sleeps after 15 minutes without traffic and wakes on the next visit (about a minute).

A self-service scheduling portal for training providers. Create a session, set its seat capacity and window, publish it now or schedule it for later, and preview what attendees will see. Business rules, an audit trail, and an API that behaves like a production service sit behind it.

Built as an independent, runnable full-stack demo with Next.js, TypeScript, a Node.js BFF and domain API, and real PostgreSQL (embedded PGlite, so no Docker is required).

> **Independent demo.** Workspaces, sessions, operators, and every record are synthetic. Built from scratch; not affiliated with, derived from, or containing code, data, or UI from any employer.

![Session Studio overview](docs/screenshots/overview.png)

## The problem

Training providers usually depend on an operations ticket to launch a workshop session. Someone on the internal team has to configure it, check the dates and capacity, and hope nothing overlaps. That slows down program teams and creates avoidable errors.

This demo explores the self-service version of that workflow:

- Workspaces own their sessions: create, edit drafts, publish now, schedule, unschedule, end, or cancel, all with clear rules.
- Business rules are enforced server-side: state machine, date windows, seat capacity bounds, overlap prevention, optimistic status updates.
- Attendees only see what is live, through a public schedule preview fed by the same domain API.
- Every status change lands in an immutable audit trail so operators can trust the result.

## Screenshots

| Create a session (3-step wizard + live attendee preview) | Session detail with contextual actions & audit trail   |
| -------------------------------------------------------- | ------------------------------------------------------ |
| ![Session wizard](docs/screenshots/session-wizard.png)   | ![Session detail](docs/screenshots/session-detail.png) |

| Session manager (tabs, search, filters, cursor pagination) | Public schedule preview                    |
| ---------------------------------------------------------- | ------------------------------------------ |
| ![Sessions](docs/screenshots/sessions.png)                 | ![Schedule](docs/screenshots/schedule.png) |

## What you can do

- **Overview dashboard.** Greeting, KPIs (live, scheduled, drafts, total), a "Next up" card, live and upcoming lists, and a 14-day timeline that projects live and scheduled sessions.
- **First-visit explainer.** A short About modal introduces the demo on the first visit. Any click or Esc closes it, and the About button in the top bar reopens it at any time.
- **Session manager.** Status tabs, track filter, and debounced full-text search. Filters sync to the URL, and pagination uses opaque cursors with a "Load more" button.
- **Three-step builder.** Basics → Capacity → Schedule & review, with progressive disclosure, inline validation, capacity presets, and a live attendee preview sidebar. Drafts can be edited; scheduled or live sessions are locked with an explanation.
- **Atomic create-with-intent.** "Save draft", "Schedule session", and "Publish now" send a single POST. Either the whole intent succeeds or nothing is created; an overlapping schedule, for example, rolls back cleanly.
- **Lifecycle actions.** `schedule`, `publish`, `unschedule`, `end`, and `cancel`. Time-based reconciliation activates due sessions and ends expired ones automatically.
- **Idempotent writes.** `Idempotency-Key` on `POST /sessions`; safe retries replay the original response instead of duplicating sessions.
- **Demo multi-tenancy.** Switch between two synthetic workspaces (Northstar Academy and Harbor Design Lab). Cross-tenant reads and writes return `404` without leaking existence, and every query is scoped in SQL.
- **Graceful degradation.** The BFF aggregates the domain API with a simulated downstream catalog service. If the catalog is slow or down, the UI keeps working with shared fallback metadata and sets `meta.degraded: ["catalog"]`.
- **Dark-launch feature flag.** `FEATURE_SCHEDULING=false` hides or disables scheduling in the UI and makes the BFF return `403 feature-disabled`. Drafts and "Publish now" keep working.
- **Operational details.** RFC 9457 `application/problem+json` errors everywhere, `X-Request-Id` propagation from web to BFF to API, structured pino logs, `helmet` security headers, and request size limits. Dialogs, toasts, and focus states are accessible, and reduced-motion preferences are respected.

## Architecture

```text
Browser
  │  same-origin /backend/* (Next.js rewrite proxy: no CORS, no tokens in the browser bundle)
  ▼
┌────────────────────────────┐        ┌───────────────────────────────┐
│  web  Next.js 16 (3000)    │        │  bff  Express 5 (4002)        │
│  React 19 · Tailwind v4    │───────▶│  aggregates, shapes UI data,  │
│  App Router, client pages  │        │  feature flags, resilience    │
└────────────────────────────┘        └───────────────┬───────────────┘
                                                      │ X-Workspace-Id · X-Actor · X-Request-Id · Idempotency-Key
                                                      ▼
                                      ┌───────────────────────────────┐        ┌─────────────────────────┐
                                      │  api  Express 5 (4001)        │        │  catalog (4003)         │
                                      │  domain rules, lifecycle,     │        │  simulated downstream   │
                                      │  audit trail, idempotency     │        │  workspace/track data   │
                                      └───────────────┬───────────────┘        └────────────▲────────────┘
                                                      ▼                                     │ (BFF calls it; falls back
                                      ┌───────────────────────────────┐                     │  to shared data if down)
                                      │  PostgreSQL (PGlite, embedded)│─────────────────────┘
                                      │  sessions · session_events    │
                                      │  idempotency_keys             │
                                      └───────────────────────────────┘
```

| Workspace           | Role                                     | Port                                      | Notes                                                                                                                           |
| ------------------- | ---------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`          | Next.js App Router UI                    | 3000                                      | Proxies `/backend/*` to the BFF via `BFF_URL` rewrite                                                                           |
| `apps/bff`          | Backend-for-Frontend                     | 4002                                      | Composition, feature flag, catalog fallback, error forwarding                                                                   |
| `apps/api`          | Domain API + PostgreSQL                  | 4001                                      | Rules, state machine, events, idempotency, reconciliation                                                                       |
| `apps/catalog-sim`  | Simulated legacy catalog                 | 4003                                      | Workspaces + track metadata (separate deployable)                                                                               |
| `apps/backend-host` | Backend host + static web (dev & deploy) | public `PORT` (prod) · loopback 4001-4003 | Runs catalog + API + BFF in one Node process; in production also serves the static Next export and mounts the BFF at `/backend` |
| `packages/shared`   | Contracts                                | —                                         | Zod schemas, types, demo reference data, problem types                                                                          |

More detail: [`docs/architecture.md`](docs/architecture.md) · API reference: [`docs/api.md`](docs/api.md) · Trade-offs and prior art: [`docs/decisions.md`](docs/decisions.md).

## Tech stack

- Frontend: Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS v4, Geist fonts, lucide-react
- Backend: Node.js 22+, Express 5, TypeScript, Zod 4 (shared contracts), pino, helmet
- Data: PostgreSQL via [`@electric-sql/pglite`](https://github.com/electric-sql/pglite), a real Postgres engine embedded in-process, with plain SQL migrations and hand-written queries (no ORM)
- Testing: Vitest (API domain and HTTP integration with real PGlite), Supertest, Testing Library + jsdom
- Tooling: npm workspaces, tsx, ESLint 9 (flat config), Prettier, GitHub Actions

## Quick start

Requirements: **Node.js 22+** and npm. No Docker, no database server, no API keys.

```bash
npm install
npm run dev
```

Open **http://localhost:3000**. That single command starts two processes: the **backend host** (catalog `4003`, domain API `4001` and BFF `4002` as three Express apps inside one Node process on loopback) and the **web app** (`3000`). The API creates its embedded PostgreSQL database in `.data/pg` and seeds two synthetic workspaces with realistic sessions and audit history relative to "now". The same services can still be run individually with `dev:catalog`, `dev:api`, `dev:bff` and `dev:web`.

```bash
# Optional: customise ports, URLs, feature flag or log level
cp .env.example .env
```

| Variable                                 | Default                           | Purpose                                                                                 |
| ---------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------- |
| `CATALOG_PORT` / `API_PORT` / `BFF_PORT` | `4003` / `4001` / `4002`          | Service ports                                                                           |
| `API_BASE_URL` / `CATALOG_BASE_URL`      | `http://localhost:4001` / `:4003` | Internal service URLs used by the BFF                                                   |
| `BFF_URL`                                | `http://127.0.0.1:4002`           | Target of the Next.js `/backend/*` rewrite                                              |
| `DATABASE_URL`                           | _(empty)_                         | Optional networked PostgreSQL (Render, Neon, ...); when set, embedded PGlite is skipped |
| `PGLITE_DATA_DIR`                        | `.data/pg`                        | Embedded PGlite data directory when `DATABASE_URL` is not set                           |
| `FEATURE_SCHEDULING`                     | `true`                            | Set to `false` to simulate the scheduling dark launch                                   |
| `LOG_LEVEL`                              | `info`                            | pino log level                                                                          |

**Reset demo data:** stop the dev processes, delete `.data/pg`, and start again.

**Useful scripts (run from the repo root):**

```bash
npm run dev            # start everything
npm test               # API (45) + BFF (17) + web (34) tests
npm run typecheck      # tsc --noEmit in all workspaces
npm run lint           # ESLint 9 flat config
npm run format:check   # Prettier check
npm run build          # typecheck + production Next.js build
```

## Deploy (ONE Node process)

The repo ships a production entry point, `scripts/start-prod.mjs`, that serves everything from a single Node process:

- `apps/web` is built as a static Next.js export (`output: 'export'`, `apps/web/out`).
- `apps/backend-host` (bundled to `dist/server.mjs` with esbuild by `scripts/build-backend.mjs`) serves that static UI on the public `PORT` (`0.0.0.0`), mounts the BFF at `/backend` on the same port, and runs catalog + domain API on loopback ports, all inside one process.

**Database at runtime:**

- **`DATABASE_URL` set (recommended for small free instances):** the API connects to that PostgreSQL server through `pg`. The process stays around **~80–150 MB RSS**, so a **Render free instance (512 MB)** works. `render.yaml` provisions a free web service plus a free Render Postgres and wires `DATABASE_URL` automatically. Render's free Postgres **expires 30 days after creation**; for a permanent demo, create a free Neon project and set `DATABASE_URL` on the service instead (any standard PostgreSQL works).
- **`DATABASE_URL` not set:** the API uses embedded **PGlite** on local disk. PGlite's WASM Postgres settles around **~350–600 MB RSS** and can spike higher during first-time database init. A **Render free instance (512 MB) runs out of memory** with PGlite (verified in practice); use this mode locally or on a host with **≥ 1 GB RAM** (Render Starter, Railway, etc.).

Free web instances sleep after idle traffic and take about a minute to wake. The database is seeded on first boot; ephemeral hosts reset to the seeded demo state on restart, which is expected for a demo.

- Render: [`render.yaml`](render.yaml) defines the free Node web service (build `npm ci && npm run build`, start `node scripts/start-prod.mjs`, health check `/`, Node 22) and the free Postgres database `session-studio-db`. Create the Blueprint; no manual environment variables are needed.
- Any Node host with ≥ 1 GB RAM: build `npm run build`, start `npm run start:prod` (or `node scripts/start-prod.mjs`), Node 22+; no extra services or environment variables required.
- Any Node host with `DATABASE_URL` set: same build and start commands, plus a reachable PostgreSQL connection string.

Rehearse the production topology locally:

```bash
npm run build
PORT=3100 npm run start:prod   # PowerShell: $env:PORT=3100; npm run start:prod
# http://localhost:3100 and http://localhost:3100/backend/api/v1/workspace
```

## Testing

`npm test` runs **96 tests across three layers:**

| Layer      | Count | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/api` | 45    | Pure lifecycle rules (transitions, overlap intervals, editability) · Zod contract edge cases · HTTP integration through Supertest on a **real in-memory PostgreSQL**: validation 422s with all fields at once, 400/404/409 problems, cursor pagination, tenant isolation, idempotency replay/conflict, atomic create-with-intent rollback, reconciliation as time advances · `node-postgres` adapter over the PG wire protocol |
| `apps/bff` | 17    | Aggregation in one dashboard call, catalog metadata composition, **catalog outage fallback + `meta.degraded`**, upstream 502 mapping, idempotency propagation, 409/422 forwarding, `404` for `/sessions/summary`, scheduling dark-launch 403                                                                                                                                                                                   |
| `apps/web` | 34    | Shared formatting utilities, timeline projection math, API client problem parsing, badges, the **3-step wizard** and the **first-visit About modal** rendered with Testing Library (validation, track/capacity selection, draft/schedule payloads, dark-launch behaviour, server conflict banner, click-anywhere dismiss + reopen)                                                                                             |

The BFF tests boot the real domain API against an in-memory PGlite database and a catalog stub over local HTTP, so no business logic is mocked.

## API at a glance

| Method  | BFF endpoint (UI-facing)       | Purpose                                                           |
| ------- | ------------------------------ | ----------------------------------------------------------------- |
| `GET`   | `/api/v1/workspaces`           | Demo workspaces for the workspace switcher                        |
| `GET`   | `/api/v1/workspace`            | Workspace, eligible tracks, feature flags                         |
| `GET`   | `/api/v1/dashboard`            | One aggregated call: summary, live, upcoming, workspace, features |
| `GET`   | `/api/v1/sessions`             | List with `status`, `track`, `q`, `cursor`, `limit`               |
| `GET`   | `/api/v1/sessions/:id`         | Session detail + ordered audit trail                              |
| `POST`  | `/api/v1/sessions`             | Create draft, or atomically create + schedule/publish (`intent`)  |
| `PATCH` | `/api/v1/sessions/:id`         | Edit a draft (locked for non-drafts)                              |
| `POST`  | `/api/v1/sessions/:id/actions` | `schedule`, `publish`, `unschedule`, `end`, `cancel`              |
| `GET`   | `/api/v1/schedule`             | Live sessions for the public schedule preview                     |

The domain API runs the same surface under `/api/v1/sessions*` with `X-Workspace-Id` required. Errors use RFC 9457 Problem Details (`application/problem+json`) with stable `type` URIs, `detail`, `instance`, `requestId`, and an `errors[]` array for validation failures. Full reference and curl examples: [`docs/api.md`](docs/api.md).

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

- **Why a BFF?** The UI needs one dashboard call, track labels, feature flags, and a stable public contract. Keeping aggregation and shaping in the BFF lets the domain API stay focused on rules and data. The BFF contains no business rules; it cannot decide whether a session may be scheduled.
- **Why a single Node process in production?** `npm run build` produces a static Next.js export plus one esbuild-bundled backend host (`apps/backend-host`). In production that host serves the static UI on the public `PORT`, mounts the BFF at `/backend`, and keeps catalog + domain API on loopback. They are the same three Express apps with the same HTTP contracts, in one runtime process instead of several. With `DATABASE_URL` pointing at networked PostgreSQL the process stays small enough for a 512 MB free instance; embedded PGlite mode still needs ~400–600 MB RSS and a host with at least 1 GB RAM.
- **Why PostgreSQL via PGlite?** Real Postgres semantics (constraints, `timestamptz`, `jsonb`, transactions, `ILIKE`, `uuid`) with zero setup. The repository is plain SQL behind a small `Database` interface: embedded PGlite locally and `node-postgres` (`pg`) when `DATABASE_URL` is set in production, with the same schema and queries on both.
- **Why atomic create-with-intent?** Without it, "create then schedule" can leave an orphan draft when the schedule conflicts. One transaction makes the user's intent all-or-nothing.
- **Why reconcile time on read?** A demo should not need a cron worker. Status transitions driven by time are applied lazily in the same transaction as reads and writes, with system events recorded in the audit trail. A production system would move this to an idempotent scheduled worker.
- **Why Zod in a shared package?** One source of truth for field rules, request bodies, and response shapes used by the API, the BFF, and the web forms. The API also merges cross-field issues with field errors so a `422` reports every problem at once.
- **Why these UI choices?** One primary action per screen, progressive disclosure in the wizard, defaults that already make sense (25 seats for 14 days starting tomorrow), empty/loading/error states everywhere, and a live attendee preview so program teams see the outcome before committing.

Full list, limitations, and next steps: [`docs/decisions.md`](docs/decisions.md).

## Security notes & limitations (on purpose, this is a demo)

- There is no real authentication. A demo workspace switcher sends `X-Demo-Workspace`; the BFF translates it to the internal `X-Workspace-Id`. The API scopes every query by workspace and returns `404` for other workspaces' sessions (no existence leak). Replacing this with real auth (OIDC/session) is explicitly out of scope; the seam is isolated in the BFF.
- The database can be embedded or networked. PGlite is ideal for a zero-setup local demo, and `DATABASE_URL` switches the same repository to networked PostgreSQL via `pg` for small free hosts. Schema creation is idempotent DDL (`CREATE TABLE IF NOT EXISTS`); versioned migrations would replace it in a real product.
- Rate limiting, email, and payments are out of scope.
- There are no real attendees or bookings. No checkout, seat reservation, or payment processing; the public schedule is a preview of live sessions.

## License

[MIT](./LICENSE) © Santiago Arcila Guzmán

---

**Santiago Arcila Guzmán** · Senior Frontend & Full-Stack Engineer · [LinkedIn](https://linkedin.com/in/santiago-arcilag-dev) · [GitHub](https://github.com/sarcilag)
