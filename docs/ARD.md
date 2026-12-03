# Architecture Reference & Decision Records (ARD / ADR)

**Project**: Hotel Offer Orchestrator  
**Status**: Approved Architecture Baseline (Pre-Implementation)  
**Last Updated**: 2026-12-02  
**Audience**: AI Coding Agents, Backend Reviewers, DevOps Engineers

> This document serves as the persistent architectural memory for **Hotel Offer Orchestrator**. All AI agents working across phases must read this alongside [AGENTS.md](../AGENTS.md) and [docs/PHASES.md](./PHASES.md). Whenever an architectural contract, Redis schema, DI pattern, or Temporal topology changes, record a new ADR entry below rather than overwriting history.

---

## 1. System Overview & Architectural Goals

**Hotel Offer Orchestrator** aggregates hotel listings for a requested city from two mocked supplier APIs (`Supplier A` and `Supplier B`), deduplicates overlapping hotels by selecting the best offer (cheapest price), persists the deduplicated result in Redis, and supports price-range filtering directly inside Redis.

### Architectural Goals
1. **Strict Separation of Concerns**: Pure domain rules separated from Temporal workflows, HTTP/Redis I/O adapters, and Express routing.
2. **Compile-Time Safe Dependency Injection (DI)**: Explicit constructor/factory injection via TypeScript interfaces and composition roots (`apiContainer.ts`, `workerContainer.ts`)—no decorator/reflection magic, no Service Locators.
3. **Deterministic Temporal Orchestration**: Parallel supplier invocation (`Promise.allSettled`), bounded retries, and graceful partial degradation when a single supplier fails.
4. **True In-Redis Price Filtering**: Redis performs numeric range queries natively via `ZRANGEBYSCORE` + atomic `HMGET` Lua script rather than pulling full lists into Node.js.
5. **Production-Ready Container Topology**: Single multi-stage non-root `Dockerfile` serving both `api` and `worker` services alongside `redis`, `postgres`, and `temporal` via `docker-compose.yml`.

---

## 2. System & Sequence Diagrams

### 2.1 Component & Dependency Flow

```mermaid
flowchart TB
  Client["Client / Postman"] -->|"HTTP GET /api/hotels, /health"| Express["Express API Server (api)"]
  Express -->|"Unfiltered or Redis Cache Miss"| TemporalClient["Temporal Workflow Client"]
  Express -->|"Filtered & Cache Hit"| RedisRepo["RedisHotelCacheRepository"]
  TemporalClient -->|"Start & Await Workflow"| TemporalServer["Temporal Server + Postgres"]
  TemporalServer -->|"Task Queue: hotel-offers"| Worker["Temporal Worker (worker)"]
  Worker -->|"Parallel Activity 1"| SupA["HTTP GET /supplierA/hotels"]
  Worker -->|"Parallel Activity 2"| SupB["HTTP GET /supplierB/hotels"]
  Worker -->|"Activity 3: Atomic Snapshot"| Redis[("Redis (ZSET + Hash + Meta)")]
  RedisRepo -->|"Atomic Lua: ZRANGEBYSCORE + HMGET"| Redis
  Express -.->|"Mock Endpoints"| SupA
  Express -.->|"Mock Endpoints"| SupB
```

### 2.2 Request Flows (`GET /api/hotels`)

```mermaid
sequenceDiagram
  autonumber
  actor Client
  participant API as Express Controller
  participant Cache as RedisHotelCacheRepository
  participant Orchestrator as TemporalOrchestrator
  participant Worker as Temporal Worker
  participant SupA as Supplier A (/supplierA/hotels)
  participant SupB as Supplier B (/supplierB/hotels)

  alt Unfiltered Request: GET /api/hotels?city=delhi
    Client->>API: GET /api/hotels?city=delhi
    API->>Orchestrator: aggregateOffers("delhi", options)
    Orchestrator->>Worker: Start aggregateHotelOffersWorkflow
    par Parallel Supplier Calls
      Worker->>SupA: Activity fetchSupplierHotels("Supplier A", "delhi")
      Worker->>SupB: Activity fetchSupplierHotels("Supplier B", "delhi")
    end
    Worker->>Worker: Pure deduplicateOffers(listA, listB)
    Worker->>Cache: Activity saveOffers("delhi", bestOffers)
    Worker-->>Orchestrator: Return bestOffers[]
    Orchestrator-->>API: bestOffers[]
    API-->>Client: 200 OK JSON [{ name, price, supplier, commissionPct }]
  else Filtered Request: GET /api/hotels?city=delhi&minPrice=5000&maxPrice=6000
    Client->>API: GET /api/hotels?city=delhi&minPrice=5000&maxPrice=6000
    API->>Cache: findByPriceRange("delhi", 5000, 6000)
    alt Cache Miss (city meta absent)
      Cache-->>API: null (cache miss)
      API->>Orchestrator: aggregateOffers("delhi")
      Orchestrator->>Worker: Run workflow & saveOffers to Redis
      Worker-->>Orchestrator: bestOffers[]
      API->>Cache: findByPriceRange("delhi", 5000, 6000)
    end
    Cache-->>API: Filtered BestHotelOffer[] via ZRANGEBYSCORE + HMGET
    API-->>Client: 200 OK JSON (filtered & sorted by price)
  end
```

---

## 3. Target Directory Structure & Dependency Rules

```text
E:\Hotel Offer Orchestrator\
├── AGENTS.md                        # Always-on rules for AI coding agents
├── docs/
│   ├── ARD.md                       # This file: architecture reference & ADRs
│   └── PHASES.md                    # Detailed phased execution plan & progress log
├── postman/
│   └── hotel-offer-orchestrator.postman_collection.json
├── src/
│   ├── domain/                      # Pure types, errors, deduplication rules, ports
│   │   ├── errors/
│   │   │   └── app-error.ts
│   │   ├── models/
│   │   │   └── hotel.ts
│   │   ├── ports/
│   │   │   ├── hotel-cache.port.ts
│   │   │   ├── logger.port.ts
│   │   │   ├── offer-orchestrator.port.ts
│   │   │   └── supplier-client.port.ts
│   │   └── services/
│   │       └── hotel-deduplicator.ts
│   ├── application/                 # Use cases, Temporal workflows & activity factories
│   │   ├── activities/
│   │   │   └── hotel.activities.ts
│   │   ├── services/
│   │   │   ├── health-check.service.ts
│   │   │   └── hotel-query.service.ts
│   │   └── workflows/
│   │       └── hotel-offer.workflow.ts
│   ├── infrastructure/              # External I/O implementations of domain ports
│   │   ├── config/
│   │   │   └── env.ts
│   │   ├── http/
│   │   │   └── http-supplier.client.ts
│   │   ├── logging/
│   │   │   └── pino.logger.ts
│   │   ├── redis/
│   │   │   ├── redis-client.factory.ts
│   │   │   └── redis-hotel-cache.repository.ts
│   │   └── temporal/
│   │       ├── temporal-connection.ts
│   │       └── temporal-offer.orchestrator.ts
│   ├── interfaces/                  # Delivery layer (Express HTTP)
│   │   └── http/
│   │       ├── app.ts
│   │       ├── controllers/
│   │       │   ├── health.controller.ts
│   │       │   ├── hotel.controller.ts
│   │       │   └── mock-supplier.controller.ts
│   │       ├── data/
│   │       │   └── mock-hotels.data.ts
│   │       ├── middleware/
│   │       │   ├── error-handler.middleware.ts
│   │       │   └── request-logger.middleware.ts
│   │       ├── routes/
│   │       │   ├── health.routes.ts
│   │       │   ├── hotel.routes.ts
│   │       │   └── supplier.routes.ts
│   │       └── validators/
│   │           └── hotel-query.validator.ts
│   ├── di/                          # Composition roots (only place concrete adapters meet)
│   │   ├── api.container.ts
│   │   └── worker.container.ts
│   ├── server.ts                    # Express HTTP entrypoint
│   └── worker.ts                    # Temporal Worker entrypoint
├── tests/
│   ├── unit/
│   ├── integration/
│   └── workflow/
├── .dockerignore
├── .env.example
├── docker-compose.yml
├── Dockerfile
├── package.json
├── README.md
├── tsconfig.json
└── vitest.config.ts
```

### Allowed Import Matrix

| Layer | May Import From | Must NEVER Import |
| :--- | :--- | :--- |
| `domain/` | Nothing (stdlib types only) | `application/`, `infrastructure/`, `interfaces/`, `di/`, npm I/O packages |
| `application/workflows/` | `domain/models`, `domain/services` (pure), `@temporalio/workflow` | `infrastructure/`, `interfaces/`, `di/`, `ioredis`, `fs`, `http`, `process` |
| `application/activities/` & `services/` | `domain/` | `infrastructure/`, `interfaces/`, `di/` |
| `infrastructure/` | `domain/`, `application/` ports, external SDKs (`ioredis`, `@temporalio/*`, `pino`, `zod`) | `interfaces/`, `di/` |
| `interfaces/http/` | `domain/`, `application/services/`, Express, `zod` | `di/`, direct DB/Redis/Temporal instantiations |
| `di/` | All layers (composition root only) | Nothing imports `di/` except `server.ts`, `worker.ts`, and DI wiring tests |

---

## 4. Canonical Data Contracts

### 4.1 Mock Supplier Response (`GET /supplierA/hotels`, `GET /supplierB/hotels`)
```ts
export interface SupplierHotel {
  readonly hotelId: string;
  readonly name: string;
  readonly price: number;
  readonly city: string;
  readonly commissionPct: number;
}
```
- Optional query filter `?city=<city>`: filters case-insensitively (`hotel.city.trim().toLowerCase() === city.trim().toLowerCase()`). If omitted, returns all static offers for that supplier.

### 4.2 Public Aggregated Offer (`GET /api/hotels`)
```ts
export type SupplierName = 'Supplier A' | 'Supplier B';

export interface BestHotelOffer {
  readonly name: string;
  readonly price: number;
  readonly supplier: SupplierName;
  readonly commissionPct: number;
}
```
- Strictly returns JSON array `BestHotelOffer[]` (no `hotelId`, no `city`, no wrapper envelope) to match the specification verbatim.
- Sorted ascending by `price` (and deterministically by `name` on equal price).

### 4.3 Health Endpoint (`GET /health`)
```ts
export interface DependencyHealth {
  readonly status: 'up' | 'down';
  readonly latencyMs: number;
  readonly detail?: string;
}

export interface HealthReport {
  readonly status: 'ok' | 'degraded' | 'down';
  readonly timestamp: string;
  readonly dependencies: {
    readonly supplierA: DependencyHealth;
    readonly supplierB: DependencyHealth;
    readonly redis: DependencyHealth;
    readonly temporal: DependencyHealth;
  };
}
```
- Status rules:
  - `ok` (`200`): Redis, Temporal, and both suppliers are `up`.
  - `degraded` (`200`): Redis & Temporal are `up`, and exactly one supplier is `up` (service can still serve offers via partial degradation).
  - `down` (`503`): Redis is `down`, Temporal is `down`, or **both** suppliers are `down`.

### 4.4 Error Envelope (4xx / 5xx on API routes)
```ts
export interface ApiErrorResponse {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
}
```

---

## 5. Redis Data Model & In-Redis Filtering Mechanics

### Keys per Normalized City (`cityKey = city.trim().toLowerCase()`)
1. **`hotels:idx:<cityKey>`** (`ZSET`):
   - `score`: `offer.price` (numeric)
   - `member`: `canonicalHotelKey = offer.name.trim().toLowerCase()`
2. **`hotels:items:<cityKey>`** (`HASH`):
   - `field`: `canonicalHotelKey`
   - `value`: `JSON.stringify(BestHotelOffer)`
3. **`hotels:meta:<cityKey>`** (`STRING`):
   - JSON metadata `{ "cachedAt": "<ISO>", "count": <number> }`.
   - Purpose: Distinguishes **cache miss** (`meta` does not exist -> run Temporal workflow) from **cached empty result** (`meta.count === 0` -> return `[]` immediately without re-running Temporal until TTL expires).

### Atomic Write (Save Deduplicated List)
Executed via Redis `MULTI/EXEC` pipeline inside `RedisHotelCacheRepository.saveCityOffers(city, offers)`:
1. `DEL hotels:idx:<cityKey> hotels:items:<cityKey> hotels:meta:<cityKey>`
2. If `offers.length > 0`:
   - `ZADD hotels:idx:<cityKey> <price1> <key1> <price2> <key2> ...`
   - `HSET hotels:items:<cityKey> <key1> <json1> <key2> <json2> ...`
   - `EXPIRE hotels:idx:<cityKey> <TTL_SECONDS>`
   - `EXPIRE hotels:items:<cityKey> <TTL_SECONDS>`
3. `SET hotels:meta:<cityKey> <metaJson> EX <TTL_SECONDS>`

### Atomic In-Redis Price Filtering (Lua Script)
Executed via `ioredis` custom command (`EVALSHA` / `defineCommand`):
```lua
-- KEYS[1] = hotels:meta:<cityKey>
-- KEYS[2] = hotels:idx:<cityKey>
-- KEYS[3] = hotels:items:<cityKey>
-- ARGV[1] = minScore (e.g. "5000" or "-inf")
-- ARGV[2] = maxScore (e.g. "6000" or "+inf")
if redis.call('EXISTS', KEYS[1]) == 0 then
  return nil -- Cache miss sentinel
end
local members = redis.call('ZRANGEBYSCORE', KEYS[2], ARGV[1], ARGV[2])
if #members == 0 then
  return {} -- Empty array (either 0 offers cached or none in range)
end
return redis.call('HMGET', KEYS[3], unpack(members))
```
- **Why Lua?** Performs existence check, numeric score range filtering, and payload lookup **100% atomically inside Redis in one network round-trip**, avoids `HMGET` empty-arg errors, requires zero `cjson` parsing inside Redis, and preserves ascending price order from `ZRANGEBYSCORE`.

---

## 6. Architecture Decision Records (ADRs)

### ADR-001: TypeScript Strict Mode & CommonJS Compilation Target
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: Node.js v20 supports both CommonJS and ESM, while Temporal's TypeScript SDK (`@temporalio/worker`) bundles workflows via Webpack at runtime.
- **Decision**: Use TypeScript `strict: true` (plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`) targeting `"ES2022"` with `"module": "CommonJS"` and `"moduleResolution": "node"`.
- **Alternatives Considered**: Pure ESM (`"module": "NodeNext"`), which introduces `.js` extension import friction with Temporal's Webpack workflow bundler and Vitest/Supertest CJS interop.
- **Consequences**: Seamless compatibility with `@temporalio/worker` workflow bundling, `express`, `ioredis`, and `vitest` with zero ESM loader flags.

### ADR-002: Pure TypeScript Constructor & Factory Dependency Injection
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: The project explicitly requires Dependency Injection (DI) and clean architectural boundaries without bloated boilerplate or runtime fragility.
- **Decision**: Use pure TypeScript interfaces (ports) + constructor injection for classes + factory function injection (`createHotelActivities(deps)`) for Temporal activities, wired in explicit composition roots (`src/di/api.container.ts`, `src/di/worker.container.ts`).
- **Alternatives Considered**: `tsyringe` or `inversify` decorator-based IoC containers requiring `reflect-metadata` and `experimentalDecorators`.
- **Consequences**: Missing dependencies fail at **compile time** (`tsc`) rather than runtime; zero reflection metadata leaks into Temporal workflow bundles; unit tests inject plain fake objects directly.

### ADR-003: Dual-Path Query & Cache-Aside Strategy
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: Endpoint 1 (`GET /api/hotels?city=delhi`) specifies Temporal orchestration (`Call Supplier A and Supplier B in parallel -> Deduplicate`), while Endpoint 2 (`GET /api/hotels?city=delhi&minPrice=<min>&maxPrice=<max>`) specifies saving the deduplicated list in Redis and filtering by price inside Redis.
- **Decision**:
  - When **no price filter** is supplied (`minPrice === undefined && maxPrice === undefined`), execute the Temporal workflow (which calls suppliers in parallel, deduplicates, and updates Redis) and return fresh deduplicated offers.
  - When **any price filter** (`minPrice` and/or `maxPrice`) is supplied, query Redis first via the in-Redis Lua range filter. On a Redis **cache miss**, invoke the Temporal workflow to populate Redis, then execute the Redis price-range filter and return matching items.
- **Alternatives Considered**: Always caching unfiltered requests too—rejected because repeated calls to `/api/hotels?city=delhi` during supplier-outage tests would return stale cached data instead of exercising Temporal orchestration.
- **Consequences**: Both assignment paths remain faithfully exercised: unfiltered requests always demonstrate Temporal parallel orchestration + Redis persistence; price-filtered requests always execute inside Redis (and auto-warm safely on cold start).

### ADR-004: Redis `ZSET` + `Hash` + Lua Script for In-Redis Filtering
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: Redis must store deduplicated offers and perform price-range filtering natively without filtering in Node.js memory.
- **Decision**: Index prices in `hotels:idx:<city>` (`ZSET`), store serialized offers in `hotels:items:<city>` (`HASH`), track snapshot presence in `hotels:meta:<city>` (`STRING` with TTL), and filter via an atomic `ZRANGEBYSCORE` + `HMGET` Lua script.
- **Alternatives Considered**:
  - Storing JSON directly as `ZSET` members (`ZADD` only): rejected because updating a hotel's price or commission would create duplicate members unless keys are always deleted first and complicates canonical-key updates.
  - RediSearch (`FT.SEARCH`): rejected because standard `redis:7-alpine` does not bundle Redis Stack modules by default.
- **Consequences**: Uses 100% standard Redis 7 commands; `O(log N + M)` price-range filtering inside Redis; atomic cache-miss vs cached-empty distinction.

### ADR-005: Temporal Parallel Execution & Partial Supplier Failure Handling
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: Both suppliers are called in parallel, and the specification includes simulating one supplier being down as well as selecting single-supplier offers.
- **Decision**: Execute `fetchSupplierHotels('Supplier A', ...)` and `fetchSupplierHotels('Supplier B', ...)` concurrently via `Promise.allSettled` inside `aggregateHotelOffersWorkflow`. Configure activity timeouts (`startToCloseTimeout: '5s'`) and bounded retries (`maximumAttempts: 2`, `initialInterval: '300ms'`) with short HTTP client timeouts (`2000ms`). If one supplier fails, log a workflow warning and return deduplicated offers from the surviving supplier; if **both** fail, throw an `ApplicationFailure` mapped to HTTP `503 Service Unavailable`.
- **Alternatives Considered**: `Promise.all` (fails the entire request if one supplier goes down) or Temporal's default unlimited retries (would hang API requests indefinitely during outage simulation).
- **Consequences**: Resilient partial degradation matching real aggregator semantics, while bounding worst-case latency during outage tests under ~3 seconds.

### ADR-006: Deterministic Deduplication & Tie-Breaking Rule
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: Overlapping hotel names across suppliers must pick the cheaper offer, and tie behavior must be deterministic across replays and tests.
- **Decision**: Normalize comparison keys via `name.trim().toLowerCase()`. Lower `price` always wins. On exact `price` equality, prefer the higher `commissionPct` (aggregator margin optimization); if both `price` and `commissionPct` are equal, prefer `'Supplier A'` deterministically. Final output is sorted by `price` ascending, then `name` ascending.
- **Alternatives Considered**: Arbitrary Map insertion order (breaks determinism if parallel responses arrive in varying order).
- **Consequences**: 100% deterministic output regardless of which supplier resolves first.

### ADR-007: Separate API & Worker Processes Sharing One Multi-Stage Dockerfile
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: The checklist requires a `Dockerfile` and Docker Compose stack with Temporal + Redis + Express.
- **Decision**: Author a single multi-stage non-root `Dockerfile` compiling all TypeScript into `dist/`. Run `node dist/server.js` for the `api` container and `node dist/worker.js` for the `worker` container in `docker-compose.yml`.
- **Alternatives Considered**: Embedding the Temporal Worker inside the Express server process (couples HTTP scaling/restarts to workflow worker lifecycle and prevents independent worker scaling).
- **Consequences**: Clean process isolation, single image build, fast Compose startup.

### ADR-008: Mock Supplier Hosting & Safe Outage Simulation
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: Mock endpoints (`GET /supplierA/hotels`, `GET /supplierB/hotels`) live inside the service and Postman includes an optional test to simulate one supplier being down.
- **Decision**: Mount mock routes in the Express app (`src/interfaces/http/routes/supplier.routes.ts`). Support outage simulation via:
  1. Environment flags (`SUPPLIER_A_HEALTHY=false` / `SUPPLIER_B_HEALTHY=false`) — affects both supplier endpoint and `/health`.
  2. Per-request simulation (guarded by `ENABLE_SUPPLIER_FAULT_INJECTION=true`): query param `?fail=true` on mock routes, OR header `x-simulate-down: supplierA | supplierB` on `GET /api/hotels` forwarded as workflow/activity metadata so the supplier HTTP endpoint genuinely returns `503`.
- **Alternatives Considered**: Creating stateful `POST /admin/mock/down` mutation endpoints (extra unrequested API surface and shared mutable state across concurrent requests).
- **Consequences**: Zero shared mutable state during Postman/automated testing; real HTTP `503` failure exercises Temporal retry & degradation paths end-to-end.

### ADR-009: Boundary Validation (`zod`), Logging (`pino`), and Error Taxonomy
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: Untrusted inputs arrive via env vars, HTTP query parameters, supplier HTTP responses, and Redis JSON payloads.
- **Decision**: Validate env config and HTTP queries with `zod`, emit structured JSON logs via `pino` wrapped behind `ILogger`, and centralize HTTP error mapping via typed `AppError` classes (`ValidationError` -> 400, `UpstreamUnavailableError` -> 503).
- **Alternatives Considered**: Manual `if/typeof` parsing and `console.log`.
- **Consequences**: Fail-fast startup on invalid config, clean `400` validation errors on bad price filters (`minPrice > maxPrice`, negative values, missing `city`), and trace-friendly JSON logs across API + Temporal worker.

### ADR-010: Temporal Docker Compose Topology (`temporalio/auto-setup` + `postgres:16-alpine`)
- **Status**: Accepted | **Date**: 2026-12-02
- **Context**: Docker Compose needs a reliable, self-bootstrapping Temporal cluster without manual schema setup steps.
- **Decision**: Use `postgres:16-alpine` + `temporalio/auto-setup` (`DB=postgres12` driver configuration in Temporal) with a `temporal operator cluster health` healthcheck, plus optional `temporalio/ui` on port `8080` for visual workflow inspection. `api` and `worker` connect with startup retry/backoff until Temporal is ready.
- **Alternatives Considered**: `temporal server start-dev` (faster boot, but non-standard single-binary dev CLI image and ephemeral state). *(Note: exact container image tags & healthcheck command syntax will be live-verified during Phase 6).*
- **Consequences**: Reproducible `docker compose up --build` experience with inspectable workflow histories.

---

## 7. Architecture History Log

| Date | Change / Milestone | Author | Reference |
| :--- | :--- | :--- | :--- |
| 2026-12-02 | Initial ARD & ADR-001 through ADR-010 established prior to Phase 1 | AI Agent | Initial baseline |
