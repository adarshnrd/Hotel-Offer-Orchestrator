# Hotel Offer Orchestrator

A TypeScript / Node.js backend service that aggregates hotel offers from two supplier APIs in parallel using **Temporal.io**, deduplicates offers by hotel name keeping the cheapest price, persists deduplicated city snapshots in **Redis**, and performs price-range filtering directly inside Redis.

---

## Overview & How It Works

1. **Unfiltered Search (`GET /api/hotels?city=delhi`)**
   - Express validates query parameters via **Zod** and starts a Temporal workflow (`aggregateHotelOffersWorkflow`).
   - The Temporal Worker runs `fetchSupplierHotels` activities for **Supplier A** and **Supplier B** in parallel (`Promise.allSettled`) with bounded retries (`maximumAttempts: 2`) and graceful single-supplier degradation.
   - Pure domain logic deduplicates offers by normalized hotel name, keeping the lower price (ties broken by higher `commissionPct`, then `Supplier A`).
   - An activity saves the deduplicated list atomically in **Redis** (`ZSET` price index + `HASH` offer JSON + `meta` key with TTL).
2. **Price-Filtered Search (`GET /api/hotels?city=delhi&minPrice=5000&maxPrice=6000`)**
   - Executes an atomic **Redis Lua script** (`ZRANGEBYSCORE` + `HMGET`) so range filtering happens inside Redis without loading full lists into Node.js.
   - On a cold cache miss (`hotels:meta:<city>` absent), the service warms Redis via the Temporal workflow first and then applies the in-Redis price filter.
3. **Health & Observability (`GET /health`)**
   - Checks Supplier A, Supplier B, Redis, and Temporal concurrently, returning `200` (`ok` or `degraded` if one supplier is down) or `503` (`down` if Redis, Temporal, or both suppliers are down).

---

## Tech Stack & Architecture

- **Runtime**: Node.js 20 (TypeScript, strict mode)
- **HTTP API**: Express + Zod validation + Pino structured JSON logging
- **Orchestration**: Temporal.io (`@temporalio/client`, `@temporalio/worker`, `@temporalio/workflow`, `@temporalio/activity`)
- **Cache & Filtering**: Redis 7 (`ioredis` + `ZSET` / `HASH` + Lua script)
- **DI Pattern**: Pure TypeScript constructor & factory Dependency Injection behind domain port interfaces (`src/di/api.container.ts`, `src/di/worker.container.ts`)
- **Testing**: Vitest, Supertest, `@temporalio/testing`
- **Containers**: Multi-stage non-root `Dockerfile` + `docker-compose.yml` (`postgres`, `temporal`, `temporal-ui`, `redis`, `api`, `worker`)

### Project Structure

```text
src/
├── domain/          # Pure models, errors, port interfaces, deduplication engine
├── application/     # Use-case services, Temporal workflows & activity factories
├── infrastructure/  # Env config loader, Pino logger, HTTP supplier client, Redis & Temporal adapters
├── interfaces/http/ # Express app, controllers, Zod validators, middleware, mock supplier data
├── di/              # Composition roots (api.container.ts, worker.container.ts)
├── server.ts        # Express API entrypoint
└── worker.ts        # Temporal Worker entrypoint
tests/               # Unit, Temporal workflow, and Supertest HTTP integration tests
postman/             # Postman collection (.json) with automated assertions
docs/                # ARD/ADRs (docs/ARD.md) and phased plan (docs/PHASES.md)
```

---

## Prerequisites

- **Docker & Docker Compose** (recommended for running the full stack)
- **Node.js 20+** and **npm 10+** (for local development and running tests)

---

## Running with Docker Compose (Recommended)

`docker-compose.yml` comes pre-configured with all environment variables for container-to-container networking—no manual `.env` file is needed.

1. Start all services (`postgres`, `temporal`, `temporal-ui`, `redis`, `api`, `worker`):
   ```bash
   docker compose up -d --build
   ```
2. Wait until all containers report `healthy` (Temporal runs initial Postgres schema setup on first boot):
   ```bash
   docker compose ps
   ```
3. Verify the API and dependencies:
   ```bash
   curl http://localhost:3000/health
   ```
4. Inspect Temporal workflow executions in the UI at `http://localhost:8080`.
5. Stop the stack:
   ```bash
   docker compose down
   ```

---

## Running Locally (Development)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create a local `.env` file from [`.env.example`](./.env.example):
   - **Bash / macOS / Linux**:
     ```bash
     cp .env.example .env
     ```
   - **Windows PowerShell**:
     ```powershell
     Copy-Item .env.example .env
     ```
3. Start backing infrastructure (Redis + Postgres + Temporal):
   ```bash
   docker compose up -d redis postgres temporal
   ```
4. Start the API server and Temporal worker in two terminals:
   ```bash
   npm run dev:api
   npm run dev:worker
   ```
   *(For compiled production JS locally: `npm run build`, then `npm run start:api` and `npm run start:worker`.)*

---

## Environment Variables

All supported variables are documented in [`.env.example`](./.env.example). Both `server.ts` and `worker.ts` automatically load `.env` if present (without overriding shell-provided variables).

| Variable | Default (Local) | Docker Compose Value | Description |
| :--- | :--- | :--- | :--- |
| `PORT` | `3000` | `3000` | HTTP port for the Express API |
| `NODE_ENV` | `development` | `production` | Runtime mode (`development` / `production` / `test`) |
| `LOG_LEVEL` | `info` | `info` | Pino log level |
| `REDIS_URL` | `redis://localhost:6379` | `redis://redis:6379` | Redis connection URL |
| `REDIS_CACHE_TTL_SECONDS` | `300` | `300` | Cache TTL in seconds for city offer snapshots |
| `TEMPORAL_ADDRESS` | `localhost:7233` | `temporal:7233` | Temporal gRPC server address |
| `TEMPORAL_NAMESPACE` | `default` | `default` | Temporal namespace |
| `TEMPORAL_TASK_QUEUE` | `hotel-offers` | `hotel-offers` | Task queue shared by API client and Worker |
| `SUPPLIER_A_URL` | `http://localhost:3000/supplierA/hotels` | `http://api:3000/supplierA/hotels` | Supplier A endpoint URL |
| `SUPPLIER_B_URL` | `http://localhost:3000/supplierB/hotels` | `http://api:3000/supplierB/hotels` | Supplier B endpoint URL |
| `SUPPLIER_TIMEOUT_MS` | `2000` | `2000` | Per-request supplier HTTP timeout (ms) |
| `SUPPLIER_A_HEALTHY` | `true` | `"true"` | Set `"false"` to simulate Supplier A outage |
| `SUPPLIER_B_HEALTHY` | `true` | `"true"` | Set `"false"` to simulate Supplier B outage |
| `ENABLE_SUPPLIER_FAULT_INJECTION` | `true` | `"true"` | Enables `x-simulate-down` header and `?fail=true` outage testing |

---

## API Reference

### 1. Get Best Hotel Offers (Temporal Parallel Orchestration)
```http
GET /api/hotels?city=delhi
```
Example `200 OK` response:
```json
[
  { "name": "Budget Inn", "price": 3200, "supplier": "Supplier A", "commissionPct": 15 },
  { "name": "Metro Stay", "price": 4100, "supplier": "Supplier B", "commissionPct": 16 },
  { "name": "Holtin", "price": 5340, "supplier": "Supplier B", "commissionPct": 20 },
  { "name": "Radison", "price": 5900, "supplier": "Supplier A", "commissionPct": 13 },
  { "name": "Grand Palace", "price": 7500, "supplier": "Supplier A", "commissionPct": 12 },
  { "name": "Royal Orchid", "price": 9200, "supplier": "Supplier B", "commissionPct": 22 }
]
```

### 2. Price-Range Filtering (Inside Redis)
```http
GET /api/hotels?city=delhi&minPrice=5000&maxPrice=6000
```
- `minPrice` and `maxPrice` are both optional; invalid ranges (`minPrice > maxPrice`, negative, or non-numeric) return `400 Bad Request`.
- City with no offers (e.g., `?city=atlantis`) returns `200 OK []`.

### 3. Mock Supplier Endpoints
- `GET /supplierA/hotels` (optional `?city=delhi`, `?fail=true`)
- `GET /supplierB/hotels` (optional `?city=delhi`, `?fail=true`)

### 4. Simulating a Supplier Outage
Pass the `x-simulate-down` header (`supplierA` or `supplierB`) when `ENABLE_SUPPLIER_FAULT_INJECTION=true`:
```bash
curl -H "x-simulate-down: supplierB" "http://localhost:3000/api/hotels?city=delhi"
```
The Temporal workflow logs the Supplier B failure and degrades gracefully using Supplier A's offers. If both suppliers fail, `/api/hotels` returns `503 Service Unavailable`.

### 5. Health Check
```http
GET /health
```
Reports `{ status, timestamp, dependencies: { supplierA, supplierB, redis, temporal } }`.

---

## Testing

```bash
npm run typecheck
npm run build
npm test
```

## Postman Collection

Import [`postman/hotel-offer-orchestrator.postman_collection.json`](./postman/hotel-offer-orchestrator.postman_collection.json) into Postman (`baseUrl` defaults to `http://localhost:3000`). Includes requests and test assertions for:
- Health check (`GET /health`)
- Mock Supplier A & Supplier B (`GET /supplierA/hotels`, `GET /supplierB/hotels`)
- Valid city with overlapping hotels (`city=delhi`)
- In-Redis price range filter (`minPrice=5000&maxPrice=6000`) & open-ended filter (`minPrice=7000`)
- Empty city results (`city=atlantis`)
- Invalid price validation (`400 Bad Request`)
- Simulated single-supplier outage (`x-simulate-down: supplierB`)

Additional architecture history and agent guidelines: [docs/ARD.md](./docs/ARD.md), [docs/PHASES.md](./docs/PHASES.md), and [AGENTS.md](./AGENTS.md).
