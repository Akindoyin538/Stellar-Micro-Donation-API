# Architecture Overview

This document describes the current architecture of the platform. For the
entry-point overview see the [README](../../README.md); for setup steps see
[docs/quickstart.md](../quickstart.md).

## System Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│                            CLIENT LAYER                              │
│  Web app · Integrators · Admin console · SDK / CLI consumers         │
└───────────────┬──────────────────────────────┬───────────────────────┘
                │ REST (v1 / v2)               │ GraphQL · WebSocket · SSE
                ▼                              ▼
┌──────────────────────────────────────────────────────────────────────┐
│                         EXPRESS APP (src/app.js)                     │
│  - Security & CORS middleware, rate limiting, request logging        │
│  - Auth / API-key middleware, validation, error handling             │
│  - Route registration (45+ route modules)                            │
│  - GraphQL endpoint, WebSocket upgrade handler, SSE streams          │
└───────┬───────────────────┬───────────────────┬──────────────────────┘
        │                   │                   │
        ▼                   ▼                   ▼
┌───────────────┐  ┌────────────────┐  ┌──────────────────────────────┐
│  REST API v1  │  │  REST API v2   │  │  Realtime & GraphQL          │
│  /api/v1/*    │  │  /api/v2/*     │  │  /graphql · /ws · /events    │
│  - Donations  │  │  - Versioned   │  │  - Schema + resolvers        │
│  - Stats      │  │    resources   │  │  - WebSocket subscriptions   │
│  - Users      │  │  - Pagination  │  │  - SSE event streams         │
│  - Health     │  │  - Cursor API  │  │  - Event bus fan-out         │
└───────┬───────┘  └───────┬────────┘  └──────────────┬───────────────┘
        │                  │                          │
        └──────────────────┴────────────┬─────────────┘
                                        ▼
┌──────────────────────────────────────────────────────────────────────┐
│                            SERVICE LAYER                             │
│  Business logic, orchestration, aggregation, caching                 │
│                                                                      │
│  ┌────────────────────┐ ┌────────────────────┐ ┌──────────────────┐  │
│  │ StatsService       │ │ DonationService    │ │ FeatureFlag      │  │
│  │ daily/weekly/      │ │ create, verify,    │ │ Service          │  │
│  │ summary/donor/     │ │ settle, refund     │ │ - evaluate()     │  │
│  │ recipient stats    │ │                    │ │ - rollout rules  │  │
│  └────────────────────┘ └────────────────────┘ └──────────────────┘  │
│  ┌────────────────────┐ ┌────────────────────┐ ┌──────────────────┐  │
│  │ EventBus           │ │ AuthService        │ │ AdminService     │  │
│  │ pub/sub for WS/SSE │ │ keys, roles, JWT   │ │ moderation,      │  │
│  │                    │ │                    │ │ config, audit    │  │
│  └────────────────────┘ └────────────────────┘ └──────────────────┘  │
└───────────────┬──────────────────────────────┬───────────────────────┘
                │                              │
                ▼                              ▼
┌──────────────────────────────────┐ ┌────────────────────────────────┐
│           MODEL LAYER            │ │      SOROBAN CONTRACTS         │
│  Transaction · User · Campaign   │ │  (contracts/)                  │
│  FeatureFlag · AuditLog          │ │  - Donation registry           │
│  - create / getAll / getById     │ │  - Escrow & settlement         │
│  - range & cursor queries        │ │  - Fee / treasury logic        │
└───────────────┬──────────────────┘ │  - Invoked via Stellar SDK     │
                │                    └───────────────┬────────────────┘
                ▼                                    ▼
┌──────────────────────────────────┐ ┌────────────────────────────────┐
│           DATA LAYER             │ │        STELLAR NETWORK         │
│  Primary database + JSON seed    │ │  Horizon / RPC (testnet,       │
│  data for local & mock mode      │ │  mainnet) · mock Stellar mode  │
└──────────────────────────────────┘ └────────────────────────────────┘
```

## Component List

| Layer | Component | Responsibility |
| --- | --- | --- |
| Transport | Express app (`src/app.js`) | Middleware, route registration, error handling, WS/SSE wiring |
| API | REST v1 (`/api/v1/*`) | Stable, backwards-compatible endpoints |
| API | REST v2 (`/api/v2/*`) | Versioned resources, cursor pagination, new features |
| API | GraphQL (`/graphql`) | Schema + resolvers over the service layer |
| API | WebSockets (`/ws`) | Subscriptions to donation and stats events |
| API | SSE (`/events`) | Server-sent event streams for lightweight clients |
| API | Admin plane (`/api/admin/*`) | Moderation, feature flags, config, audit log (role-gated) |
| Service | `StatsService` | Daily, weekly, summary, donor and recipient aggregation |
| Service | `DonationService` | Donation lifecycle: create, verify, settle, refund |
| Service | `FeatureFlagService` | Flag evaluation, rollout rules, per-environment overrides |
| Service | `EventBus` | In-process pub/sub feeding WebSocket and SSE fan-out |
| Service | `AuthService` | API keys, JWT, roles and permissions |
| Service | `AdminService` | Admin operations and audit trail |
| Model | `Transaction`, `User`, `Campaign`, `FeatureFlag`, `AuditLog` | Data access and persistence |
| Contracts | Soroban contracts (`contracts/`) | On-chain donation registry, escrow/settlement, fees |
| External | Stellar (Horizon / RPC) | Network access; mock Stellar mode for local dev |

## API Surface Summary

| Surface | Base path | Notes |
| --- | --- | --- |
| REST v1 | `/api/v1` | Stable contract; see OpenAPI spec in `docs/api/` |
| REST v2 | `/api/v2` | Versioned resources, cursor pagination |
| GraphQL | `/graphql` | Introspectable schema; playground in non-production |
| WebSocket | `/ws` | Event subscriptions |
| SSE | `/events` | Event streams |
| Admin | `/api/admin` | Requires admin role; feature flags and moderation |
| Health | `/health`, `/health/ready` | Liveness and readiness probes |

The authoritative request/response schemas live in the OpenAPI documents
under `docs/api/` and the GraphQL schema in the source tree.

## Data Flow

### Creating a Donation
```
POST /api/v1/donations  (or /api/v2/donations)
    │
    ▼
Route handler (validation, auth, rate limit)
    │
    ▼
DonationService.create()
    │
    ├─ Persist via Transaction model
    ├─ Invoke Soroban contract (or mock Stellar mode)
    └─ Publish event on EventBus
    │
    ▼
WebSocket / SSE subscribers notified
    │
    ▼
201 Created
```

### Reading Stats
```
GET /api/v1/stats/daily?startDate=...&endDate=...
    │
    ▼
Route handler (validate query params, parse dates)
    │
    ▼
StatsService.getDailyStats()
    │
    ├─ Load transactions in range
    ├─ Group by calendar day
    └─ Aggregate totals
    │
    ▼
200 OK with JSON response
```

## Configuration Flow

```
.env / environment variables
    │
    ├─ STELLAR_NETWORK, STELLAR_SECRET, STELLAR_MOCK
    ├─ PORT, DATABASE_URL / DB_PATH
    ├─ JWT_SECRET, ADMIN_API_KEY
    └─ FEATURE_FLAG_* overrides
    │
    ▼
Config module (loads, validates, applies defaults)
    │
    ▼
Consumed by app bootstrap, services, models and contract clients
```

See the configuration reference in `docs/` for the full variable list.

## Error Handling Flow

```
Request
    │
    ▼
Middleware chain (auth, rate limit, validation)
    │
    ├─ Auth failure?      → 401 / 403
    ├─ Invalid input?     → 400 Bad Request
    ├─ Not found?         → 404 Not Found
    ├─ Rate limited?      → 429 Too Many Requests
    │
    ▼
Service / contract call
    │
    ├─ Domain error?      → mapped 4xx
    └─ Unexpected error?  → 500 (internals not exposed)
    │
    ▼
Consistent JSON error envelope
```

## Aggregation Algorithm

### Daily Aggregation
```
Input: transactions[], startDate, endDate

1. Filter transactions by date range
2. Bucket by date key (YYYY-MM-DD)
3. Accumulate volume and count per bucket
4. Sort chronologically
5. Return results
```

### Weekly Aggregation
```
Input: transactions[], startDate, endDate

1. Filter transactions by date range
2. Bucket by ISO 8601 week key
3. Accumulate volume and count per bucket
4. Sort by year, then week
5. Return results
```

## Performance Characteristics

- Aggregation is O(n) in the number of transactions in the requested range.
- Space is O(n) for results, O(d) for daily buckets and O(w) for weekly buckets.
- Realtime fan-out is handled by the `EventBus`; slow subscribers are dropped
  rather than back-pressuring the request path.
- Persistence is database-backed; JSON seed data is used only for local and
  mock Stellar mode.

## Extension Points

- **New REST endpoints**: add a route module and register it in `src/app.js`;
  keep v1 stable and add new behaviour under v2.
- **New GraphQL fields**: extend the schema and resolvers over existing services.
- **New realtime events**: publish on the `EventBus`; WebSocket and SSE
  transports pick them up automatically.
- **New aggregation types**: add a method to `StatsService` following the
  daily/weekly pattern.
- **New feature flags**: register in `FeatureFlagService` and gate behaviour
  through `evaluate()`.
- **New contract logic**: add to `contracts/` and expose through the contract
  client used by `DonationService`.

## Security Considerations

- Authentication via API keys and JWT; role-based access for the admin plane.
- Input validation and schema checks on all REST, GraphQL and realtime inputs.
- Rate limiting and request size limits at the middleware layer.
- CORS configured per environment.
- Error responses do not expose internals or stack traces.
- Secrets are supplied via environment variables and never committed.
- Soroban contract calls are signed with keys held outside the repository.

## Monitoring & Logging

- Structured request and error logging through middleware.
- Health and readiness endpoints for orchestrators.
- Audit log for admin-plane actions.
- Metrics and tracing hooks are available for deployment-specific wiring.
