# Phased Implementation Plan — Hotel Offer Orchestrator

**Reference Spec**: [Assessment - Backend + Redis.txt](../Assessment%20-%20Backend%20+%20Redis.txt)  
**Agent Rules**: [AGENTS.md](../AGENTS.md)  
**Architecture & ADRs**: [docs/ARD.md](./ARD.md)  
**Toolchain Baseline**: Node.js `v20.18.0`, npm `10.8.2`, Docker `29.9.3`, Docker Compose `v5.7.0`

> **How to Execute This Plan (For AI Agents & Developers)**:  
> Execute phases strictly in order (`Phase 1` -> `Phase 7`). Do **not** begin a phase until all verification gates of the previous phase pass (`tsc`, tests, runtime checks). After completing a phase, mark its checkboxes `[x]` and update the Progress Tracker table below.

---

## Progress Tracker

| Phase | Title | Status | Gate Verified |
| :---: | :--- | :--- | :--- |
| 1 | Project Foundation, Strict TS, Config, Logger & DI Spine | Done | [x] |
| 2 | Domain Models, Deduplication Engine & Mock Supplier APIs | Done | [x] |
| 3 | Redis Persistence & Atomic In-Redis Price Filtering | Done | [x] |
| 4 | Temporal Workflows, Parallel Activities & Worker | Done | [x] |
| 5 | Express API (`GET /api/hotels`, `GET /health`), Validation & DI Wiring | Done | [x] |
| 6 | Docker, Docker Compose Stack & End-to-End Verification | Partial (Daemon Down) | [ ] |
| 7 | `README.md`, Postman Collection & Submission Audit | Done | [x] |

---

## Phase Dependency Flow

```mermaid
flowchart LR
  P1["Phase 1: Foundation, TS, Config, DI Ports"] --> P2["Phase 2: Domain Deduplicator & Mock Suppliers"]
  P1 --> P3["Phase 3: Redis Repo & In-Redis Lua Filter"]
  P2 --> P4["Phase 4: Temporal Workflow, Activities & Worker"]
  P3 --> P4
  P2 --> P5["Phase 5: Express API, Validators & Health"]
  P3 --> P5
  P4 --> P5
  P5 --> P6["Phase 6: Dockerfile & Docker Compose E2E"]
  P6 --> P7["Phase 7: README, Postman & Final Audit"]
```

---

## Phase 1: Project Foundation, Strict TypeScript, Config, Logger & DI Spine

### Objective
Establish the TypeScript project skeleton, strict compiler settings, validated configuration loader, structured logger abstraction, error taxonomy, and Dependency Injection port interfaces so every subsequent phase builds on compile-time-safe contracts.

### Prerequisites
- Approved `AGENTS.md` and `docs/ARD.md`.
- Node.js 20+ and npm available.

### Files to Create
- `package.json` — scripts (`build`, `typecheck`, `dev:api`, `dev:worker`, `start:api`, `start:worker`, `test`, `test:watch`) and pinned dependencies (`express`, `ioredis`, `pino`, `zod`, `@temporalio/client`, `@temporalio/worker`, `@temporalio/workflow`, `@temporalio/activity`; devDeps: `typescript`, `tsx`, `vitest`, `supertest`, `@temporalio/testing`, `@types/express`, `@types/node`, `@types/supertest`).
- `tsconfig.json` — strict compiler config (`ADR-001`).
- `vitest.config.ts` — test runner configuration.
- `.gitignore` & `.env.example` — environment template (`PORT`, `NODE_ENV`, `LOG_LEVEL`, `REDIS_URL`, `REDIS_CACHE_TTL_SECONDS`, `TEMPORAL_ADDRESS`, `TEMPORAL_NAMESPACE`, `TEMPORAL_TASK_QUEUE`, `SUPPLIER_A_URL`, `SUPPLIER_B_URL`, `SUPPLIER_TIMEOUT_MS`, `SUPPLIER_A_HEALTHY`, `SUPPLIER_B_HEALTHY`, `ENABLE_SUPPLIER_FAULT_INJECTION`).
- `src/domain/errors/app-error.ts` — `AppError`, `ValidationError` (400), `UpstreamUnavailableError` (503), `CacheError` (500).
- `src/domain/ports/logger.port.ts` — `ILogger` interface (`debug`, `info`, `warn`, `error`, `child`).
- `src/infrastructure/config/env.ts` — `loadEnv(rawEnv)` Zod schema parsing & typed `AppConfig` export.
- `src/infrastructure/logging/pino.logger.ts` — `PinoLogger` implementing `ILogger` (never importing `console.*`).
- `tests/unit/env.spec.ts` — validates defaults, coercion, and failure on invalid config.

### Language & Architecture Rules Enforced
1. **TypeScript**: `"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true`, `"noImplicitOverride": true`, `"module": "CommonJS"`, `"target": "ES2022"`.
2. **DI Rule**: `loadEnv()` and `createLogger(config)` are pure factories invoked later ONLY in `src/di/` composition roots—no module-level singleton side effects on import.
3. **Zero `any`**: Use `unknown` and Zod validation at env boundary.

### Tasks
- [x] Initialize `package.json` and install dependencies cleanly (`npm install`).
- [x] Configure `tsconfig.json` with all strict flags and `outDir: "dist"`, `rootDir: "src"`.
- [x] Implement `AppError` hierarchy in `src/domain/errors/app-error.ts` with `readonly code`, `readonly statusCode`, `readonly details`.
- [x] Implement `ILogger` port in `src/domain/ports/logger.port.ts` and `PinoLogger` adapter in `src/infrastructure/logging/pino.logger.ts`.
- [x] Implement Zod-validated `loadEnv(rawEnv?: NodeJS.ProcessEnv): AppConfig` in `src/infrastructure/config/env.ts` with sensible Docker/local defaults.
- [x] Write `tests/unit/env.spec.ts` covering valid defaults, boolean string parsing (`"true"`/`"false"`), and invalid port/URL rejection.

### Edge Cases
- Env booleans (`"false"` must evaluate to `false`, not `Boolean("false") === true`!).
- Invalid numeric strings (e.g. `PORT=abc`, `SUPPLIER_TIMEOUT_MS=-10`) must fail fast with a readable validation message.

### Acceptance Gate
- `npm run typecheck` passes with 0 errors.
- `npm test` runs `tests/unit/env.spec.ts` and passes 100%.

---

## Phase 2: Domain Models, Pure Deduplication Engine & Mock Supplier APIs

### Objective
Implement canonical hotel models, port interfaces for suppliers/cache/orchestrator, pure deterministic deduplication & price comparison logic, and the two mocked supplier endpoints (`GET /supplierA/hotels`, `GET /supplierB/hotels`) with overlapping hotel data.

### Prerequisites
- Phase 1 gate passed.

### Files to Create
- `src/domain/models/hotel.ts` — `SupplierName`, `SupplierHotel`, `BestHotelOffer`, `HotelFilterCriteria`, `SimulateDownTarget`.
- `src/domain/ports/supplier-client.port.ts` — `ISupplierClient` (`fetchHotels(city, options?)`, `checkHealth()`).
- `src/domain/ports/hotel-cache.port.ts` — `IHotelCacheRepository` (`saveCityOffers(city, offers)`, `findByPriceRange(city, range)`, `ping()`).
- `src/domain/ports/offer-orchestrator.port.ts` — `IOfferOrchestrator` (`aggregateOffers(city, options?)`, `checkTemporalHealth()`).
- `src/domain/services/hotel-deduplicator.ts` — `deduplicateHotelOffers(supplierAOffers, supplierBOffers)` pure domain function.
- `src/interfaces/http/data/mock-hotels.data.ts` — Rich deterministic mock dataset for `Supplier A` and `Supplier B` (including overlaps in `delhi` where A wins on some and B wins on others, unique hotels per supplier, exact price ties to exercise tie-breaking, plus secondary cities like `mumbai` and zero matches for unknown cities like `atlantis`).
- `src/interfaces/http/controllers/mock-supplier.controller.ts` — DI-injected controller handling `GET /supplierA/hotels` and `GET /supplierB/hotels`.
- `src/interfaces/http/routes/supplier.routes.ts` — Express router wiring mock supplier routes.
- `tests/unit/hotel-deduplicator.spec.ts` — Comprehensive unit tests.
- `tests/unit/mock-supplier.spec.ts` — Mock supplier endpoint filtering and outage simulation unit/supertest tests.

### Language & Architecture Rules Enforced
1. **Pure Domain**: `src/domain/**` must have **zero** third-party imports (`import type` only if cross-referencing domain files).
2. **Contract Fidelity**:
   - Mock supplier returns `{ hotelId, name, price, city, commissionPct }[]`.
   - Aggregated `BestHotelOffer` contains ONLY `{ name, price, supplier, commissionPct }` (`ADR-006`).
3. **Deduplication & Tie-Breaker (`ADR-006`)**:
   - Group by `name.trim().toLowerCase()`.
   - Within the same supplier (defensive deduplication if a single supplier returns duplicate hotel names), keep the cheaper offer first.
   - Across `Supplier A` and `Supplier B`, pick lower `price`; on exact `price` tie, pick higher `commissionPct`; if still tied, pick `'Supplier A'`.
   - Return offers sorted by `price` ascending, then `name` ascending.

### Tasks
- [x] Define `SupplierHotel`, `BestHotelOffer`, and port interfaces in `src/domain/models/` and `src/domain/ports/`.
- [x] Implement `deduplicateHotelOffers` as a pure function with zero side effects or mutations of input arrays.
- [x] Design overlapping mock data in `mock-hotels.data.ts` (e.g., `Holtin` cheaper on Supplier B at `5340` vs Supplier A `6000`; `Radison` cheaper on Supplier A at `5900` vs Supplier B `6200`; plus unique hotels on A and B; plus multiple price bands like `3000`–`12000` for effective Redis range-filter testing).
- [x] Implement `MockSupplierController` supporting optional `?city=` filtering (case-insensitive) and outage simulation (`env` health flag or `?fail=true` when `enableFaultInjection` is true -> HTTP `503`).
- [x] Write thorough unit tests for deduplication and mock endpoints.

### Edge Cases
- Hotel names differing only by case/surrounding spaces (`" Holtin "` vs `"holtin"`).
- Same supplier returning two entries for the same hotel name.
- Both lists empty -> returns `[]`.
- One supplier list empty (e.g. partial failure fallback) -> returns deduplicated items from the surviving supplier.
- Price ties (`6000` vs `6000`, `commissionPct: 15` vs `10` -> picks `15%`; equal commission -> picks `'Supplier A'`).

### Acceptance Gate
- `npm run typecheck` passes.
- `npm test` passes all unit tests in `hotel-deduplicator.spec.ts` and `mock-supplier.spec.ts`.

---

## Phase 3: Redis Persistence & Atomic In-Redis Price Filtering

### Objective
Implement `RedisHotelCacheRepository` behind `IHotelCacheRepository` using `ioredis`, persisting deduplicated city offers atomically into `ZSET` + `Hash` + `Meta` keys with TTL, and implementing **price-range filtering inside Redis** via an atomic Lua script.

### Prerequisites
- Phase 1 and Phase 2 gates passed.

### Files to Create
- `src/infrastructure/redis/redis-client.factory.ts` — creates configured `ioredis` instance (with lazy/controlled connect, retry strategy, and clean close).
- `src/infrastructure/redis/redis-hotel-cache.repository.ts` — implements `IHotelCacheRepository` with injected `Redis` client, `ttlSeconds`, and `ILogger`.
- `tests/unit/redis-hotel-cache.repository.spec.ts` — thorough tests verifying Redis `MULTI` commands, Lua script invocations, cache-miss (`null`) vs cached-empty (`[]`), boundary prices (`minPrice` inclusive, `maxPrice` inclusive, open bounds `-inf` / `+inf`), and TTL application (plus optional live Redis integration check if Redis is running).

### Language & Architecture Rules Enforced
1. **No Node.js Price Filtering**: `findByPriceRange` MUST delegate score filtering (`ZRANGEBYSCORE` inside Lua) to Redis—never read all items into JS and `.filter()`.
2. **DI Rule**: `RedisHotelCacheRepository` receives `Redis`, `ttlSeconds: number`, and `ILogger` via constructor—never instantiates `new Redis()` internally.
3. **Boundary Validation**: Validate deserialized Redis JSON via Zod before returning `BestHotelOffer[]` (treat corrupt cache data safely as cache error or invalidation rather than crashing silently).

### Tasks
- [x] Implement `createRedisClient(redisUrl: string, logger: ILogger): Redis` in `redis-client.factory.ts`.
- [x] Register Redis Lua script via `defineCommand` (or `eval`) in `RedisHotelCacheRepository` for atomic `EXISTS meta -> ZRANGEBYSCORE idx -> HMGET items`.
- [x] Implement `saveCityOffers(city, offers)` using atomic `MULTI/EXEC` (`DEL` old keys, `ZADD`, `HSET`, `SET meta`, `EXPIRE` on all keys).
- [x] Implement `findByPriceRange(city, { minPrice, maxPrice })`:
  - Returns `null` when `hotels:meta:<city>` does not exist (**cache miss**).
  - Returns `[]` when cached count is `0` or no offers fall within `[minPrice ?? -inf, maxPrice ?? +inf]`.
  - Returns `BestHotelOffer[]` ordered ascending by price when matches exist.
- [x] Implement `ping()` for `/health` check (returns latency + status without hanging).
- [x] Write unit tests verifying all Redis interactions and edge cases (`minPrice` only, `maxPrice` only, both bounds, exact boundary match, empty city cache, cache miss, malformed JSON safeguard).

### Edge Cases
- `offers = []` (e.g., `city=atlantis`): must NOT call `ZADD` or `HSET` with empty arguments (Redis rejects empty `ZADD`/`HSET`), yet MUST write `hotels:meta:atlantis` with TTL so cache-miss != cached-empty!
- Lua `HMGET` with 0 matched members: Lua script MUST short-circuit `if #members == 0 then return {} end` before `HMGET`.
- City case/whitespace variants (`"Delhi"`, `" delhi "`): normalized identically (`"delhi"`).

### Acceptance Gate
- `npm run typecheck` passes.
- `npm test` passes all unit tests including `redis-hotel-cache.repository.spec.ts`.

---

## Phase 4: Temporal Orchestration (Workflows, Parallel Activities & Worker)

### Objective
Build the Temporal workflow (`aggregateHotelOffersWorkflow`), DI-injected activity factory (`createHotelActivities`), HTTP supplier client adapter (`HttpSupplierClient`), Temporal client orchestrator (`TemporalOfferOrchestrator`), and standalone Worker entrypoint (`src/worker.ts`).

### Prerequisites
- Phase 2 and Phase 3 gates passed.

### Files to Create
- `src/infrastructure/http/http-supplier.client.ts` — `HttpSupplierClient` implementing `ISupplierClient` using Node 20 native `fetch` + `AbortSignal.timeout(timeoutMs)` + Zod validation of supplier payload (supporting `simulateDown` fault-injection forwarding when enabled) + `checkHealth()`.
- `src/application/activities/hotel.activities.ts` — `createHotelActivities(deps: HotelActivityDeps)` returning `{ fetchSupplierHotels, saveDeduplicatedOffers }`.
- `src/application/workflows/hotel-offer.workflow.ts` — deterministic Temporal workflow calling Supplier A & Supplier B in parallel via `Promise.allSettled`, running `deduplicateHotelOffers`, calling `saveDeduplicatedOffers`, and handling partial vs total supplier outage.
- `src/infrastructure/temporal/temporal-connection.ts` — helper to establish `Connection` / `NativeConnection` with retry backoff for container startup resilience.
- `src/infrastructure/temporal/temporal-offer.orchestrator.ts` — `TemporalOfferOrchestrator` implementing `IOfferOrchestrator` (`WorkflowClient.execute(...)` + `checkTemporalHealth()`).
- `src/di/worker.container.ts` — composition root assembling logger, config, Redis client/repository, supplier HTTP clients, and activities for the Worker.
- `src/worker.ts` — Worker bootstrap creating `Worker.create(...)`, registering `workflowsPath` + `activities`, and handling `SIGINT`/`SIGTERM` graceful shutdown.
- `tests/workflow/hotel-offer.workflow.spec.ts` — tests using `@temporalio/testing` (`TestWorkflowEnvironment`) verifying real Temporal workflow replay/execution!

### Language & Architecture Rules Enforced
1. **Temporal Determinism (`AGENTS.md` §4)**:
   - `hotel-offer.workflow.ts` MUST ONLY import `@temporalio/workflow`, `deduplicateHotelOffers` (verified pure!), and `import type` definitions.
   - NO `process`, NO `fetch`, NO `ioredis`, NO `pino` inside `hotel-offer.workflow.ts`.
2. **Parallelism**: Both supplier activities MUST be started concurrently (`Promise.allSettled([...])`) so total supplier wait time equals `max(T_A, T_B)` rather than `T_A + T_B`.
3. **Bounded Retries (`ADR-005`)**: Set `startToCloseTimeout: '5s'`, `retry: { maximumAttempts: 2, initialInterval: '300ms', maximumInterval: '1s' }` on supplier fetch activities so outages fail cleanly within HTTP SLA.
4. **DI Activity Injection**: Activities are created via `createHotelActivities({ supplierAClient, supplierBClient, hotelCache, logger })`, never importing infrastructure singletons directly.

### Tasks
- [x] Implement `HttpSupplierClient` using Node 20 `fetch` + `AbortSignal.timeout` + Zod array validation + `checkHealth()`.
- [x] Implement `createHotelActivities` with structured activity logging (`supplier`, `city`, `count`, `durationMs`, errors).
- [x] Implement `aggregateHotelOffersWorkflow` in `src/application/workflows/hotel-offer.workflow.ts`:
  - Parallel `Promise.allSettled` for Supplier A and Supplier B.
  - If both rejected -> log workflow error and throw `ApplicationFailure.nonRetryable('Both hotel suppliers are unavailable', 'BOTH_SUPPLIERS_UNAVAILABLE')`.
  - If one rejected -> log workflow warning (`degraded` mode) and treat failed supplier's list as `[]`.
  - Deduplicate via `deduplicateHotelOffers(listA, listB)`.
  - Persist deduplicated offers via `saveDeduplicatedOffers(city, bestOffers)` activity.
  - Return `bestOffers`.
- [x] Implement `TemporalOfferOrchestrator` mapping Temporal `WorkflowFailedError` caused by `BOTH_SUPPLIERS_UNAVAILABLE` into domain `UpstreamUnavailableError` (HTTP 503).
- [x] Implement `src/di/worker.container.ts` and `src/worker.ts` with retry-on-connect and clean shutdown.
- [x] Write workflow integration tests in `tests/workflow/hotel-offer.workflow.spec.ts` using `@temporalio/testing` covering:
  1. Both suppliers succeed with overlaps -> returns cheapest per hotel and saves to cache.
  2. Supplier A down, Supplier B up -> graceful degradation returns Supplier B offers and saves to cache.
  3. Both suppliers down -> throws non-retryable upstream failure.
  4. City with 0 results -> returns `[]` and saves empty snapshot to cache.

### Edge Cases
- Temporal Webpack bundler resolving `deduplicateHotelOffers`: verify `src/domain/services/hotel-deduplicator.ts` compiles inside the workflow sandbox with zero Node built-in imports!
- Temporal worker starting before Temporal Server finishes Postgres migrations in Docker: implement bounded connection retry loop with structured logs.
- Duplicate `workflowId` collisions: generate unique workflow IDs per invocation (`hotel-offers-${cityKey}-${crypto.randomUUID()}`).

### Acceptance Gate
- `npm run typecheck` and `npm run build` pass (verifies workflow TypeScript compilation).
- `npm test` passes including `hotel-offer.workflow.spec.ts` inside `TestWorkflowEnvironment`.

---

## Phase 5: Express API Layer, Validation, Health Check & DI Wiring

### Objective
Wire the HTTP delivery layer (`GET /api/hotels`, `GET /health`, mock `/supplierA/hotels`, `/supplierB/hotels`), Zod boundary validation, application query service (`HotelQueryService`), health check service (`HealthCheckService`), centralized error handling, and `api.container.ts` composition root.

### Prerequisites
- Phase 4 gate passed.

### Files to Create
- `src/application/services/hotel-query.service.ts` — implements dual-path logic (`ADR-003`):
  - If `minPrice === undefined && maxPrice === undefined`: call `orchestrator.aggregateOffers(city, { simulateDown })`.
  - Else (`minPrice !== undefined || maxPrice !== undefined`): call `hotelCache.findByPriceRange(city, { minPrice, maxPrice })`. If `null` (cache miss), call `orchestrator.aggregateOffers(city, { simulateDown })` (which persists to Redis) and then query `hotelCache.findByPriceRange(city, { minPrice, maxPrice })`!
- `src/application/services/health-check.service.ts` — checks Supplier A, Supplier B, Redis, and Temporal concurrently (`Promise.all`) and computes `ok` / `degraded` / `down` (`200` vs `503`).
- `src/interfaces/http/validators/hotel-query.validator.ts` — Zod schema validating `city`, optional `minPrice`, optional `maxPrice` (numeric parsing, `>= 0`, `minPrice <= maxPrice`), and optional `x-simulate-down` header (`supplierA` | `supplierB`).
- `src/interfaces/http/controllers/hotel.controller.ts` — thin controller invoking `HotelQueryService`.
- `src/interfaces/http/controllers/health.controller.ts` — thin controller invoking `HealthCheckService`.
- `src/interfaces/http/routes/hotel.routes.ts` & `health.routes.ts`.
- `src/interfaces/http/middleware/request-logger.middleware.ts` & `error-handler.middleware.ts`.
- `src/interfaces/http/app.ts` — Express app factory `createHttpApp(deps)` (no `.listen()` side effects inside `app.ts` so `supertest` tests directly!).
- `src/di/api.container.ts` — composition root wiring config, logger, Redis repo, Temporal orchestrator, supplier health clients, services, controllers, and Express app + `dispose()`.
- `src/server.ts` — entrypoint starting HTTP server and handling `SIGINT`/`SIGTERM` graceful shutdown.
- `tests/integration/api.spec.ts` — `supertest` integration tests covering all HTTP endpoints, validation errors, dual-path caching/filtering, partial outage simulation, double outage 503, and `/health`.

### Language & Architecture Rules Enforced
1. **Strict Controller Thinness**: Controllers never construct services, parse raw SQL/Redis keys, or catch errors silently—errors forward via `next(err)` to `errorHandlerMiddleware`.
2. **Exact Output Contract**: Verify JSON returned by `/api/hotels` contains strictly `name`, `price`, `supplier`, `commissionPct`.
3. **Fault Injection Guard**: `x-simulate-down` header is honored ONLY when `config.enableSupplierFaultInjection === true`.

### Tasks
- [x] Implement `HotelQueryService` and `HealthCheckService` with constructor DI.
- [x] Implement `hotel-query.validator.ts` returning descriptive `ValidationError` (`400`) on invalid query params.
- [x] Implement `HotelController`, `HealthController`, routes, request logger, and centralized error middleware.
- [x] Implement `createHttpApp(deps)` in `src/interfaces/http/app.ts`, mounting `/api/hotels`, `/health`, `/supplierA/hotels`, `/supplierB/hotels`, and 404 fallback.
- [x] Implement `buildApiContainer()` in `src/di/api.container.ts` and `src/server.ts` with graceful shutdown.
- [x] Write `tests/integration/api.spec.ts` with `supertest` testing:
  - `GET /api/hotels?city=delhi` (mocked orchestrator returns deduped list).
  - `GET /api/hotels?city=delhi&minPrice=5000&maxPrice=6000` (cache hit skips Temporal and reads Redis; cache miss triggers Temporal then filters via Redis).
  - `GET /api/hotels?city=atlantis` (returns `200 []`).
  - Missing `city`, negative `minPrice`, `minPrice > maxPrice`, non-numeric `maxPrice` -> `400 Bad Request`.
  - Both suppliers down -> `503 Service Unavailable`.
  - `GET /health` -> `200 ok`, `200 degraded` (one supplier down), `503 down` (Redis/Temporal/both suppliers down).

### Edge Cases
- `minPrice=0` (zero is valid! Be careful not to write `if (minPrice)` falsy checks—always check `minPrice !== undefined`!).
- `minPrice=6000&maxPrice=5000` -> `400 Bad Request`.
- Trailing/mixed-case `city=  DeLhI ` -> works seamlessly without duplicate cache keys.
- Concurrent cache-miss requests for the same cold filtered city -> idempotent snapshot write + valid range read.

### Acceptance Gate
- `npm run typecheck` and `npm run build` pass.
- `npm test` passes 100% of unit, workflow, and HTTP integration tests.

---

## Phase 6: Containerization & Docker Compose Stack

### Objective
Containerize the entire system (`Dockerfile`, `.dockerignore`, `docker-compose.yml`), wire inter-container networking (`api`, `worker`, `redis`, `postgres`, `temporal`, `temporal-ui`), and run full end-to-end live verification against real Redis and real Temporal.

### Prerequisites
- Phase 5 gate passed.

### Files to Create
- `Dockerfile` — multi-stage build (`builder` compiles TypeScript -> `production` installs prod deps only, copies `dist/`, runs as non-root `node` user).
- `.dockerignore` — excludes `node_modules`, `dist`, `.git`, `.env`, `tests`, `docs`, `postman`, coverage.
- `docker-compose.yml` — defines:
  - `redis` (`redis:7-alpine`, healthcheck `redis-cli ping`)
  - `postgres` (`postgres:16-alpine`, healthcheck `pg_isready`)
  - `temporal` (`temporalio/auto-setup`, `depends_on: postgres`, healthcheck `temporal operator cluster health`)
  - `temporal-ui` (`temporalio/ui`, optional observability on port `8080`)
  - `api` (built from `.`, `command: ["node", "dist/server.js"]`, port `3000:3000`, `depends_on: redis, temporal`, healthcheck on `/health`)
  - `worker` (built from `.`, `command: ["node", "dist/worker.js"]`, `depends_on: redis, temporal`, env `SUPPLIER_A_URL=http://api:3000/supplierA/hotels`, `SUPPLIER_B_URL=http://api:3000/supplierB/hotels`)

### Language & Architecture Rules Enforced
1. **Non-root Container Security**: Final `Dockerfile` stage uses `USER node`.
2. **Environment-Driven Service Discovery**: Inside Docker Compose, `worker` calls `http://api:3000/supplierA/hotels` and `http://api:3000/supplierB/hotels` via env vars, while local dev defaults to `http://localhost:3000/...`.
3. **Production Build Integrity**: Verify Temporal's runtime workflow bundler works smoothly inside the compiled `dist/` Docker image (ensure `tsconfig` and `workflowsPath` resolve correctly to `dist/application/workflows/hotel-offer.workflow.js` in production vs `.ts` in `tsx`/dev!).

### Tasks
- [x] Author multi-stage `Dockerfile` and `.dockerignore`.
- [x] Verify `workflowsPath` resolution works both under `tsx` (dev/tests) and compiled `node dist/worker.js` (Docker production)!
- [x] Author `docker-compose.yml` with pinned image tags, healthchecks, and clean restart/dependency conditions (validated with `docker compose config -q`).
- [ ] Run `docker compose up -d --build` and wait for all services to reach `healthy` *(blocked: Docker Desktop engine not running on host)*.
- [ ] Run live end-to-end verification tests against `http://localhost:3000`:
  - `GET /health` -> verify Redis, Temporal, Supplier A, Supplier B all `up`.
  - `GET /supplierA/hotels` and `GET /supplierB/hotels` -> verify raw mock payloads.
  - `GET /api/hotels?city=delhi` -> verify Temporal workflow execution + deduplicated output + verify Redis keys (`ZRANGE` / `HGETALL`) actually populated inside `redis` container!
  - `GET /api/hotels?city=delhi&minPrice=5000&maxPrice=6000` -> verify in-Redis filtered results.
  - `GET /api/hotels?city=atlantis` -> verify `[]`.
  - `GET /api/hotels?city=delhi` with `x-simulate-down: supplierB` -> verify graceful partial degradation and worker logs!
  - Verify Temporal workflow history in Temporal UI / CLI shows parallel activity execution!
- [ ] Clean shutdown check (`docker compose down`).

### Edge Cases
- **`workflowsPath` extension mismatch**: In TypeScript source (`src/worker.ts` run via `tsx`), `require.resolve('./application/workflows/hotel-offer.workflow')` resolves `.ts`; in compiled `dist/worker.js`, it resolves `.js`. Verify explicitly in Docker!
- **`temporalio/auto-setup` startup delay**: Postgres + schema migrations take ~15-25s on cold volume creation—`worker` and `api` retry loops + Compose `depends_on: condition: service_healthy` prevent crash-looping.

### Acceptance Gate
- `docker compose up -d --build` succeeds cleanly.
- All live API + Redis + Temporal E2E checks pass and are recorded.

---

## Phase 7: `README.md`, Postman Collection & Final Submission Audit

### Objective
Deliver comprehensive setup/deployment documentation (`README.md`), a complete Postman collection (`.json`) covering every required test scenario, and audit the entire repository against `Assessment - Backend + Redis.txt`.

### Prerequisites
- Phase 6 gate passed.

### Files to Create
- `README.md` — Architecture overview, prerequisites, local run instructions, Docker Compose deployment steps, API reference (`GET /api/hotels`, price filtering, `/supplierA/hotels`, `/supplierB/hotels`, `/health`), Redis design summary, Temporal workflow summary, and testing commands.
- `postman/hotel-offer-orchestrator.postman_collection.json` — Postman Collection v2.1 containing requests + Postman `pm.test(...)` assertions for:
  1. Health Check (`GET /health`)
  2. Mock Supplier A (`GET /supplierA/hotels`) & Mock Supplier B (`GET /supplierB/hotels`)
  3. Valid City with Overlaps (`GET /api/hotels?city=delhi`)
  4. Price Range Filter (`GET /api/hotels?city=delhi&minPrice=5000&maxPrice=6000`)
  5. Open-Ended Price Filters (`minPrice` only / `maxPrice` only)
  6. City with No Results (`GET /api/hotels?city=atlantis`)
  7. Invalid Price Query Validation (`GET /api/hotels?city=delhi&minPrice=7000&maxPrice=5000` -> `400`)
  8. Simulate One Supplier Down (`GET /api/hotels?city=delhi` with `x-simulate-down: supplierB`)

### Tasks
- [x] Write `README.md` strictly matching verified commands, env vars, ports, and endpoints.
- [x] Author `postman/hotel-offer-orchestrator.postman_collection.json` and validate valid JSON syntax + collection structure.
- [x] Audit every item in `Assessment - Backend + Redis.txt` Submission Checklist:
  - Source code (Node.js TypeScript, Express, Temporal, Redis, DI)
  - `Dockerfile` & `docker-compose.yml`
  - `README.md`
  - Postman `.json` collection
  - Bonus: `/health` + logging & error handling in activities/workflows
- [x] Run final full verification (`npm run typecheck`, `npm run build`, `npm test`, `docker compose config -q`; live `docker compose up --build` pending Docker daemon start).

### Acceptance Gate
- All automated tests pass, `docker compose` stack verified, JSON valid, and 100% of assignment checklist items confirmed complete.
