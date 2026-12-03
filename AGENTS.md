# AGENTS.md — Engineering Rules & Best Practices

Project instructions for AI coding agents and contributors working on **Hotel Offer Orchestrator**.
Stack: **Node.js 20 (TypeScript, strict)**, **Express**, **Temporal.io**, **Redis (`ioredis`)**, **Docker & Docker Compose**, **Vitest + Supertest**.

> **Living Documentation Rule**: Before modifying architecture, data contracts, Redis key schemas, or Temporal workflows, read [docs/ARD.md](docs/ARD.md) and [docs/PHASES.md](docs/PHASES.md). Update `docs/ARD.md` whenever an architectural decision changes, and update `docs/PHASES.md` checkboxes as phases complete.

---

## 1. Core Engineering Philosophy

- **Solve the requirement cleanly with minimal code**: No speculative abstractions, unused config knobs, or boilerplate wrappers.
- **Strict one-way layering**:
  - `src/domain/` — Pure entities, value objects, comparison/deduplication logic, and port interfaces. Zero external runtime imports.
  - `src/application/` — Use-cases / orchestrators, Temporal workflows, and Temporal activity factories. Depends only on `domain/` (and `@temporalio/workflow` inside workflow files).
  - `src/infrastructure/` — Concrete adapters: HTTP supplier clients, Redis repository, Temporal client/worker setup, logger, config loader. Implements `domain`/`application` ports.
  - `src/interfaces/http/` — Express app, routes, Zod request validators, controllers, error middleware, mock supplier endpoints, health endpoint.
  - `src/di/` — Composition roots (`apiContainer.ts`, `workerContainer.ts`) that wire concrete adapters into use-cases and entrypoints.
- **Verify before claiming done**: Run `npm run typecheck`, unit/integration tests, and applicable Docker/API checks after edits.

---

## 2. TypeScript Rules

### DO
- Enable and preserve strict compiler flags in `tsconfig.json`:
  - `"strict": true`
  - `"noUncheckedIndexedAccess": true`
  - `"noImplicitOverride": true`
  - `"noFallthroughCasesInSwitch": true`
  - `"forceConsistentCasingInFileNames": true`
  - `"exactOptionalPropertyTypes": true`
- Use `import type` for all type-only imports (mandatory for clean separation between Temporal workflows and Node-only dependencies).
- Declare explicit return types on all exported functions, service methods, and repository methods.
- Parse untrusted inputs (`process.env`, HTTP query/body, external HTTP supplier JSON, Redis JSON payloads) at boundaries using **Zod** schemas before entering domain logic.
- Model finite states with union types / discriminated unions (e.g., `type SupplierName = 'Supplier A' | 'Supplier B'`).

### DON'T
- Never use `any` or `@ts-ignore` / `@ts-expect-error` to silence compiler errors. Use `unknown` + narrowing/Zod validation.
- Never use non-null assertions (`!`) on indexed lookups, map gets, or environment variables.
- Never mix runtime side effects (DB connections, `app.listen`, env validation) at module top-level import time—keep entrypoints (`server.ts`, `worker.ts`) explicit.

---

## 3. Dependency Injection (DI) Rules

We use **Pure TypeScript Constructor & Factory Dependency Injection** with explicit composition roots (see [docs/ARD.md](docs/ARD.md#adr-002-pure-typescript-constructor--factory-dependency-injection)).

### DO
- Define small, focused **Port Interfaces** (e.g., `ISupplierClient`, `IHotelCacheRepository`, `IHotelOfferOrchestrator`, `ILogger`) using `readonly` properties and clear contracts.
- Inject dependencies into classes via `constructor(private readonly deps: ...)` or individual `private readonly` parameters.
- Inject dependencies into Temporal Activities via **factory functions** (e.g., `export function createHotelActivities(deps: HotelActivityDeps) { ... }`).
- Wire the entire dependency graph exclusively inside `src/di/` (`buildApiContainer()`, `buildWorkerContainer()`).
- Provide clean `dispose()` / `shutdown()` hooks in containers to close Redis sockets, Temporal connections, and HTTP servers gracefully.

### DON'T
- Never instantiate `new Redis(...)`, `new Axios`/`fetch` wrappers, `Connection.connect(...)`, or `pino()` inside business logic, controllers, or activities.
- Never use the **Service Locator** anti-pattern (never import `src/di/*Container` from services, controllers, or activities).
- Never introduce `reflect-metadata`, `tsyringe`, or `inversify` decorator IoC—it couples code to reflection metadata, weakens compile-time wiring guarantees, and risks breaking Temporal's Webpack workflow bundler.
- Never hide dependencies in module-level singletons.

---

## 4. Temporal.io Rules (Critical)

Temporal workflows are replayed deterministically from event history. Violating determinism causes `NonDeterminismError` in production.

### DO
- Isolate **Workflows** (`src/application/workflows/*.workflow.ts`) from **Activities** (`src/application/activities/*.activities.ts`).
- Inside workflow files, import ONLY `@temporalio/workflow` and `import type` declarations.
- Call Supplier A and Supplier B **in parallel** using `Promise.allSettled([activities.fetchSupplierHotels(...), activities.fetchSupplierHotels(...)])` (or parallel typed activity proxies).
- Configure explicit `startToCloseTimeout` and bounded `retry` policies (`maximumAttempts`, `initialInterval`, `backoffCoefficient`) on `proxyActivities`.
- Keep all workflow/activity payloads and return values plain JSON-serializable objects (no `class` instances with prototype methods, `Map`, `Set`, `Date`, or functions).
- Use Temporal's deterministic workflow logger (`import { log } from '@temporalio/workflow'`) inside workflows and injected `ILogger` inside activities.
- Pass deterministic `workflowId` values (e.g., `hotel-search-${normalizedCity}-${uuid}`) and handle worker graceful shutdown (`worker.shutdown()`).

### DON'T
- **NEVER** import `ioredis`, `axios`, `express`, `pino`, `fs`, `http`, `process`, or `src/infrastructure/*` inside `*.workflow.ts`.
- **NEVER** read `process.env`, call `Math.random()`, or rely on non-deterministic external clocks inside a workflow.
- **NEVER** make HTTP requests or Redis calls directly inside a workflow—always delegate to an Activity.
- **NEVER** silently swallow a double-supplier outage: if one supplier fails, degrade gracefully using the surviving supplier and log a warning; if **both** suppliers fail, fail with an explicit upstream error.

---

## 5. Redis Rules

The assignment explicitly requires saving the deduplicated list in Redis and **implementing price filtering inside Redis**.

### DO
- Normalize city keys before constructing Redis keys: `const cityKey = city.trim().toLowerCase()`.
- Use a structured key namespace with TTL:
  - `hotels:idx:<city>` — Redis **Sorted Set (`ZSET`)** where `score = offer.price` and `member = canonicalHotelKey` (lowercase trimmed hotel name).
  - `hotels:items:<city>` — Redis **Hash (`HSET`)** where `field = canonicalHotelKey` and `value = JSON.stringify(BestHotelOffer)`.
  - `hotels:meta:<city>` — Metadata string/JSON (`updatedAt`, `count`) to distinguish a **cache miss** from a **cached empty result (`[]`)**.
- Execute price-range filtering **inside Redis** via `ZRANGEBYSCORE` + `HMGET` inside a single atomic Redis Lua script (`EVAL` / `defineCommand`), supporting optional `minPrice` (`-inf` default) and `maxPrice` (`+inf` default).
- Update a city's cached snapshot atomically (Redis `MULTI/EXEC` or atomic Lua swap) with an explicit TTL so partial updates are never visible.
- Validate parsed Redis payloads defensively and close Redis clients cleanly on shutdown.

### DON'T
- **NEVER** `GET` or `HGETALL` all hotels for a city into Node.js and call `.filter(h => h.price >= min && h.price <= max)` in JavaScript—that violates the core Redis requirement.
- **NEVER** store raw serialized JSON directly as `ZSET` members without key separation—price/commission updates would risk duplicate members unless keys are wiped on every write.
- **NEVER** hardcode Redis connection URLs (`localhost:6379`) inside repository classes; inject the Redis client / config.
- **NEVER** leave Redis keys without a TTL.

---

## 6. Express, Validation & API Contract Rules

### DO
- Keep routes/controllers thin: validate input -> invoke orchestrator/cache service -> return JSON with proper HTTP status code.
- Validate query parameters with Zod:
  - `city`: required, non-empty string after trimming.
  - `minPrice`: optional finite number `>= 0`.
  - `maxPrice`: optional finite number `>= 0`.
  - Reject `minPrice > maxPrice` with `400 Bad Request`.
- Enforce the exact response contract for `GET /api/hotels`:
  ```json
  [
    {
      "name": "Holtin",
      "price": 5340,
      "supplier": "Supplier B",
      "commissionPct": 20
    }
  ]
  ```
- Implement `GET /supplierA/hotels` and `GET /supplierB/hotels` returning `{ hotelId, name, price, city, commissionPct }[]`, filtering by `?city=` (case-insensitive) when provided, and supporting an explicit, safe outage simulation mechanism for testing.
- Implement `GET /health` with bounded per-check timeouts reporting the status of Supplier A, Supplier B, Redis, and Temporal.
- Use a single centralized Express error-handling middleware translating typed `AppError` subclasses (`ValidationError` -> 400, `UpstreamUnavailableError` -> 502/503, unexpected -> 500) without leaking stack traces in production.

### DON'T
- **NEVER** expose internal `hotelId` or `city` fields in `GET /api/hotels` responses unless the contract explicitly changes.
- **NEVER** swallow validation or upstream errors silently with `200 OK []` when both suppliers are down (`[]` is only valid when healthy suppliers return zero matches).
- **NEVER** mount business deduplication logic inside Express route handlers.

---

## 7. Logging, Security & DevOps Rules

### DO
- Use structured JSON logging (`pino`) via an injected `ILogger` interface, including contextual fields (`city`, `workflowId`, `supplier`, `durationMs`).
- Use a multi-stage `Dockerfile` running as a non-root user (`node`) with `NODE_ENV=production` and `npm ci --omit=dev` in the final stage.
- Include `.dockerignore` excluding `node_modules`, `dist`, `.git`, `.env`, and coverage artifacts.
- Pin service healthchecks and `depends_on: condition: service_healthy` in `docker-compose.yml` so `api` and `worker` start predictably alongside `redis`, `postgres`, and `temporal`.

### DON'T
- Never use `console.log` / `console.error` in runtime application modules (startup crash fallback before logger exists is the sole exception).
- Never commit `.env`, API keys, or local temp artifacts.
- Never bake environment-specific URLs (`http://localhost:3000` for Docker inter-container traffic) as unconfigurable constants—use `SUPPLIER_A_URL` / `SUPPLIER_B_URL` env config.

---

## 8. Testing & Verification Standards

### DO
- Write unit tests for:
  - Pure deduplication & tie-breaking logic (overlapping names, single-supplier items, exact price ties, empty inputs, case/whitespace normalization).
  - Query and environment Zod validation.
  - Redis repository price-range Lua/command behavior (mocked/integration).
  - Temporal workflow execution using `@temporalio/testing` (`TestWorkflowEnvironment`) covering parallel supplier calls, single-supplier outage fallback, and both-suppliers-down failure.
  - HTTP API endpoints (`GET /api/hotels`, `GET /api/hotels?...&minPrice=...&maxPrice=...`, `GET /supplierA/hotels`, `GET /supplierB/hotels`, `GET /health`) using `supertest` with mocked/injected ports.
- Follow the Arrange-Act-Assert pattern and test edge cases, not just happy paths.

### DON'T
- Never skip failing tests or relax assertions to make CI pass.
- Never share mutable test state across test files without resetting mocks/keys in `beforeEach`/`afterEach`.
