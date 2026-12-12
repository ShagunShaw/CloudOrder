<div align="center">

# ☁️ CloudOrder

### Event-Driven Microservices Order & Invoice Processing Platform

[![Node.js](https://img.shields.io/badge/Node.js-20_ESM-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5.x-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![Prisma](https://img.shields.io/badge/Prisma-v7_SQL_Server-2D3748?logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Azure Functions](https://img.shields.io/badge/Azure_Functions-v4_Node-0062AD?logo=azurefunctions&logoColor=white)](https://learn.microsoft.com/azure/azure-functions/)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose_Emulators-2496ED?logo=docker&logoColor=white)](./group-b-infra/compose.yml)

*A cloud-native, Azure-oriented distributed system implementing **Zero-Trust JWT & APIM Edge Security**, **Optimistic Concurrency Stock Reservation**, the **Transactional Outbox Pattern**, **Self-Healing Reconciliation**, and **Asynchronous PDF Invoice Choreography**.*

[Architecture](#-system-architecture) • [Workflow & States](#-end-to-end-workflow--state-machines) • [Databases](#-databases--storage-design) • [Security](#-security-gateway--secrets) • [Resilience](#-resilience--failure-recovery) • [Quick Start](#-quick-start-guide) • [API Playground](#-interactive-api-walkthrough) • [Tests & Demos](#-testing--failure-demonstrations)

</div>

---

> **Looking for deep technical reference?** See [docs/CloudOrder-Documentation.md](./docs/CloudOrder-Documentation.md) for the full design specification and [notes.txt](./notes.txt) for evaluator demo runbook notes.

---

## 🧭 System Architecture

CloudOrder splits **synchronous order confirmation** from **asynchronous invoice generation**. Public traffic enters through an **Nginx Application Gateway** (rate limiting + load balancing) and **Floci API Management** (subscription key enforcement), while services authenticate using **Microsoft Entra ID** RS256 JWTs and fetch all secrets from **Azure Key Vault** at startup.

```mermaid
flowchart LR
    Client(["Client / Swagger UI"]) -->|"HTTP :8088<br/>Bearer JWT + APIM Key"| GW["Nginx Public Edge :80<br/>Rate Limit 20 req/s, burst 40"]
    GW -->|"/api/* rewrite"| APIM["Floci APIM :4577<br/>Subscription Key Gate"]
    APIM -->|"backend"| LB["Nginx Internal Balancer :9000<br/>Passive Failover"]
    LB -->|"X-Instance: order-1"| O1["Order Service #1 :8080<br/>API + Outbox Relay + Reconciler"]
    LB -->|"X-Instance: order-2"| O2["Order Service #2 :8083<br/>API Only (RUN_WORKERS=false)"]

    O1 & O2 -->|"HTTP + Service JWT<br/>Retry + Circuit Breaker"| INV["Inventory Service :8082<br/>Container App"]
    O1 & O2 <-->|"Prisma v7 Tx"| SQL[("Azure SQL :1433<br/>Order, OutboxMessage, ProcessedEvent")]
    INV <-->|"ETag IfMatch<br/>Optimistic Concurrency"| COS[("Cosmos DB :8081<br/>inventorydb / inventory")]

    O1 -->|"Outbox Relay (2s)"| SB[["Service Bus :5672<br/>Queue: confirmed-orders"]]
    SB -->|"Queue Trigger"| FN["Invoice Service<br/>Azure Function v4"]
    FN -->|"Upload PDF"| BLOB[("Azurite Blob :10000<br/>invoices/invoice-id.pdf")]
    FN -->|"Publish InvoiceGenerated"| EG{{"Event Grid (Floci)"}}
    EG -->|"Webhook POST /events/invoice"| O1
    O1 & O2 -->|"Download PDF Stream"| BLOB

    O1 & O2 & INV & FN -.->|"Startup Secrets"| KV["Key Vault (Floci)"]
    O1 & O2 & INV -.->|"JWKS + OAuth2 Token"| ENTRA["Entra ID (Floci)"]
```

<details>
<summary><b>🧩 Click to expand: Microservices & Infrastructure Components</b></summary>

### Application Services (`group-a-apps/`)

| Service | Port | Hosting Model | Owns | Entry Point |
| :--- | :---: | :--- | :--- | :--- |
| **Order Service** | `8080`, `8083` | App Service (x2 behind Nginx) | Orders, Outbox, Processed Events (Azure SQL) | [server.js](./group-a-apps/order/src/server.js) |
| **Inventory Service** | `8082` | Container Apps (Dockerized in Group B) | Products & Reservations (Cosmos DB) | [server.js](./group-a-apps/inventory/src/server.js) |
| **Invoice Service** | Functions Host | Azure Functions v4 (Node.js 20) | Invoice PDF Generation & Blob Upload | [generateInvoice.js](./group-a-apps/invoice/src/functions/generateInvoice.js) |

### Emulated Azure Infrastructure (`group-b-infra/compose.yml`)

| Azure Service | Local Container / Emulator | Ports | Persistence |
| :--- | :--- | :---: | :--- |
| **Azure SQL Database** | `mcr.microsoft.com/mssql/azure-sql-db-server:latest` | `127.0.0.1:1433` | `sql-data` volume |
| **Azure Cosmos DB (NoSQL)** | `mcr.microsoft.com/cosmosdb/linux/azure-cosmos-emulator:vnext-preview` | `127.0.0.1:8081` (Explorer `:1234`) | Container state |
| **Azure Service Bus** | `servicebus-emulator:latest` + `sb-sql` (`mssql/server:2022-latest`) | `127.0.0.1:5672` | Config: [Config.json](./group-b-infra/servicebus/Config.json) |
| **Azure Blob / Queue / Table** | `mcr.microsoft.com/azure-storage/azurite:latest` | `127.0.0.1:10000-10002` | `azurite-data` volume |
| **Key Vault, Entra ID, Event Grid, APIM** | `floci/floci-az:latest` (hybrid storage mode) | `127.0.0.1:4577` | `floci-data` volume |
| **Application Gateway & Balancer** | `nginx:1.27-alpine` | `8088` (public), `9000` (internal) | Config: [nginx.conf](./group-b-infra/nginx/nginx.conf) |

</details>

---

## 🔄 End-to-End Workflow & State Machines

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant GW as Nginx + APIM
    participant O as Order Service
    participant SQL as Azure SQL
    participant INV as Inventory Service
    participant COS as Cosmos DB
    participant RL as Outbox Relay (2s)
    participant SB as Service Bus
    participant FN as Invoice Function
    participant BL as Blob Storage
    participant EG as Event Grid

    C->>GW: POST /api/orders {productId, quantity} + JWT + APIM Key
    GW->>O: Forward to order-1 (:8080) or order-2 (:8083)
    O->>SQL: Insert Order (status: Pending, invoiceStatus: NotRequested)
    O->>INV: POST /inventory/reserve (with Entra service JWT)
    INV->>COS: Read product, conditional replace (IfMatch ETag)
    COS-->>INV: 200 OK (or 412 retry up to 15x)
    INV-->>O: Reservation + authoritative unitPrice
    O->>SQL: Single Tx: Order -> Confirmed + insert OutboxMessage
    O-->>C: 201 Created {status: Confirmed, invoiceStatus: Pending}

    loop Every 2s (order-1 only)
        RL->>SQL: Query OutboxMessage where publishedAt IS NULL
        RL->>SB: Send OrderConfirmed (messageId: order-confirmed-{id})
        RL->>SQL: Set publishedAt = now()
    end

    SB->>FN: Trigger GenerateInvoice
    FN->>BL: Upload invoice-{orderId}.pdf (pdfkit)
    FN->>EG: Publish InvoiceGenerated (id: invoice-generated-{id})
    EG->>O: Webhook POST /events/invoice
    O->>SQL: Single Tx: insert ProcessedEvent + Order invoiceStatus -> Ready

    C->>GW: GET /api/orders/{id}/invoice
    GW->>O: Proxy request
    O->>BL: Stream invoice-{orderId}.pdf
    O-->>C: 200 OK (application/pdf)
```

<details>
<summary><b>🔀 Click to expand: Order & Invoice State Transitions</b></summary>

```mermaid
stateDiagram-v2
    [*] --> Pending: POST /orders (SQL insert)
    Pending --> Confirmed: Stock reserved (SQL Tx + OutboxMessage)
    Pending --> Rejected: INSUFFICIENT_STOCK or PRODUCT_NOT_FOUND
    Pending --> Pending: Inventory 503/Circuit Open (PendingReconciler retries after 15s)

    state Confirmed {
        [*] --> InvoicePending: invoiceStatus = Pending
        InvoicePending --> InvoiceReady: Event Grid InvoiceGenerated webhook
    }
```

**Core Business Invariants:**
1. An order is **never** confirmed without an atomic Inventory reservation.
2. `unitPrice` and `totalAmount` are always computed from Inventory's product catalog — never trusted from the client.
3. Repeating a request or webhook cannot reserve stock twice or corrupt invoice status.
4. Invoices are generated **only** for `Confirmed` orders.

</details>

---

## 🗄️ Databases & Storage Design

CloudOrder strictly enforces the **Database-per-Service** pattern — no service reads or writes another service's store.

<details>
<summary><b>📊 Click to expand: Schemas, Partition Keys & Seeded Data</b></summary>

### 1. Azure SQL (`cloudorder` database — owned by Order Service)

Defined in [schema.prisma](./group-a-apps/order/prisma/schema.prisma) and migrated via [0_init/migration.sql](./group-a-apps/order/prisma/migrations/0_init/migration.sql):

```mermaid
erDiagram
    Order {
        int id PK "IDENTITY(1,1)"
        string productId
        int quantity
        decimal unitPrice "DECIMAL(12,2), nullable"
        decimal totalAmount "DECIMAL(12,2), nullable"
        string status "Pending | Confirmed | Rejected | Cancelled"
        string invoiceStatus "NotRequested | Pending | Ready | Failed"
        string rejectReason "nullable"
        datetime2 createdAt
        datetime2 updatedAt
    }

    OutboxMessage {
        int id PK "IDENTITY(1,1)"
        int orderId
        string type "OrderConfirmed"
        string payload "NVARCHAR(MAX) JSON"
        datetime2 createdAt
        datetime2 publishedAt "nullable"
    }

    ProcessedEvent {
        string eventId PK "Idempotency key"
        datetime2 processedAt
    }

    Order ||--o{ OutboxMessage : "written in same SQL Tx"
    Order ||--o{ ProcessedEvent : "deduplicates InvoiceGenerated"
```

### 2. Azure Cosmos DB for NoSQL (`inventorydb` / `inventory` — owned by Inventory Service)

- **Partition Key:** `/productId` (both product and reservation documents co-locate in the same logical partition).
- **Concurrency Control:** Product stock decrements use `IfMatch` on `_etag` with up to `15` retries and randomized backoff (`Math.random() * 40 * (attempt + 1)` ms).
- **Seeded Products** ([cosmos.js](./group-a-apps/inventory/src/db/cosmos.js)):

| `id` / `productId` | Name | Unit Price (INR) | Initial Stock (`available`) |
| :--- | :--- | :---: | :---: |
| `laptop-101` | Laptop | ₹50,000 | `50` |
| `phone-201` | Phone | ₹20,000 | `100` |
| `mouse-301` | Mouse | ₹800 | `200` |

- **Reservation Document Shape:** `id: "res-<orderId>"`, `type: "reservation"`, `status: "Pending" | "Reserved" | "Rejected" | "Released"`, `unitPrice`, `currency`.

### 3. Azure Blob Storage (`invoices` container — Azurite)

- **Written by:** Invoice Azure Function ([blob.js](./group-a-apps/invoice/src/blob.js)) using `pdfkit` ([pdf.js](./group-a-apps/invoice/src/pdf.js)).
- **Read by:** Order Service ([blobClients.js](./group-a-apps/order/src/clients/blobClients.js)) when `invoiceStatus === 'Ready'`.
- **Blob Path:** `invoices/invoice-<orderId>.pdf` (`Content-Type: application/pdf`). Deterministic naming makes PDF uploads naturally idempotent on retry.

</details>

---

## 🔐 Security, Gateway & Secrets

<details>
<summary><b>🛡️ Click to expand: Entra ID RBAC, APIM, Nginx & Key Vault Architecture</b></summary>

### 1. Secrets Management (Azure Key Vault via Floci)
- Application code never reads raw database passwords or API keys from `.env` files.
- At startup, each service fetches and caches secrets via `@azure/keyvault-secrets` (`KEYVAULT_LOCAL=true` routes to Floci; in real Azure, `DefaultAzureCredential` uses Managed Identity with zero code changes).
- Seeded by [seed-keyvault.mjs](./scripts/seed-keyvault.mjs) from `scripts/secrets.seed.json` ([template](./scripts/secrets.seed.example.json)):
  - `order-database-url`
  - `servicebus-connection-string`
  - `blob-connection-string`
  - `cosmos-key`
  - `eventgrid-topic-key`
  - `order-service-client-secret`

### 2. Identity & Role-Based Access Control (Entra ID + `jose`)
Both Order and Inventory verify RS256 JWTs against Floci's JWKS endpoint, issuer, and `api://cloudorder` audience ([auth.js](./group-a-apps/order/src/auth.js)). Seeded client identities ([entra-seed.example.json](./group-b-infra/floci/entra-seed.example.json)):

| App Name | `client_id` | `client_secret` (dev) | Mapped Roles |
| :--- | :--- | :--- | :--- |
| `customer-app` | `aaaaaaaa-1111-1111-1111-111111111111` | `customer-dev-secret` | `customer` |
| `admin-app` | `aaaaaaaa-2222-2222-2222-222222222222` | `admin-dev-secret` | `admin`, `customer` |
| `order-service` | `aaaaaaaa-3333-3333-3333-333333333333` | `order-service-dev-secret` (in KV) | `service` |

**Endpoint Authorization Matrix:**

| Route | Allowed Roles | Notes |
| :--- | :--- | :--- |
| `POST /orders`, `GET /orders/:id`, `GET /orders/:id/invoice` | `customer`, `admin` | Public via APIM + Nginx |
| `GET /products` | `customer`, `admin`, `service` | Inventory service |
| `POST /inventory/reserve`, `POST /inventory/release` | `service`, `admin` | Machine-to-machine (`tokenClient.js`) |
| `/health`, `/docs`, `POST /events/invoice` | Open (internal) | `/events/invoice` excluded from APIM OpenAPI import |

### 3. Edge Gateway & Load Balancing (Nginx + Floci APIM)
- **Public Edge (`:8088`):** Nginx applies `limit_req_zone` (`20r/s`, `burst=40 nodelay`, returning HTTP `429`) and rewrites `/api/*` → Floci APIM `/devstoreaccount1-apim/cloudorder-apim/shop/$1`.
- **APIM (`setup-apim.mjs`):** Imports Order's OpenAPI spec (excluding `/events/invoice`) and enforces `Ocp-Apim-Subscription-Key`.
- **Internal Balancer (`:9000`):** Round-robins across `order-1` (`:8080`) and `order-2` (`:8083`) with `max_fails=2 fail_timeout=10s` passive failover and `X-Instance` response headers.

</details>

---

## 🛠️ Resilience & Failure Recovery

| Failure Scenario | Built-In Mechanism | Observed Behavior | Source |
| :--- | :--- | :--- | :--- |
| **Insufficient stock / unknown product** | Immediate business rejection (`409` / `404`, excluding `CONTENTION`) | Order marked `Rejected`, stock untouched, never retried | [inventoryClient.js](./group-a-apps/order/src/clients/inventoryClient.js) |
| **Concurrent orders for same SKU** | Cosmos DB `_etag` `IfMatch` optimistic concurrency (up to 15 retries) | Zero overselling; `stock_drop === confirmed_orders` | [inventoryService.js](./group-a-apps/inventory/src/services/inventoryService.js) |
| **Inventory slow or unreachable** | `3s` timeout, `3` retries w/ exponential backoff + jitter, Circuit Breaker (`5` failures → open `10s`) | Returns `503`, order stays `Pending` (never falsely rejected) | [inventoryClient.js](./group-a-apps/order/src/clients/inventoryClient.js) |
| **Stuck `Pending` orders** | `PendingReconciler` polls every `10s` for `Pending` orders older than `15s` | Automatically reserves & confirms once Inventory recovers | [pendingReconciler.js](./group-a-apps/order/src/workers/pendingReconciler.js) |
| **Service Bus offline** | Transactional Outbox (`Order` + `OutboxMessage` in 1 SQL Tx); `OutboxRelay` polls every `2s` | Order still confirms (`201`); queue message sent upon recovery | [outboxRelay.js](./group-a-apps/order/src/workers/outboxRelay.js) |
| **Invoice function crash / poison msg** | Service Bus peek-lock retry (`MaxDeliveryCount: 5`, `LockDuration: PT1M`) | Retried 5x, then routed to Dead-Letter Queue (`dlq`) | [Config.json](./group-b-infra/servicebus/Config.json) |
| **Duplicate queue or Event Grid delivery** | Deterministic `res-{id}`, `order-confirmed-{id}`, `invoice-{id}.pdf`, `ProcessedEvent` PK (`P2002`) | Safe idempotency at every hop | [events.js](./group-a-apps/order/src/routes/events.js) |

---

## 📂 Repository Layout

<details>
<summary><b>📁 Click to expand: Complete Project Directory Tree</b></summary>

```text
CloudOrder/
├── docs/
│   └── CloudOrder-Documentation.md      # Full technical & Azure migration docs
├── group-a-apps/                        # Application workloads (microservices)
│   ├── inventory/                       # Inventory Service (Express + Cosmos DB + Swagger)
│   │   ├── src/
│   │   │   ├── db/cosmos.js             # Cosmos init & product seeding
│   │   │   ├── routes/inventory.js      # /products, /inventory/reserve, /release
│   │   │   ├── services/inventoryService.js # ETag optimistic concurrency logic
│   │   │   ├── auth.js, config.js, openapi.js, secrets.js, server.js
│   │   └── dockerfile
│   ├── invoice/                         # Invoice Service (Azure Functions v4 Node)
│   │   ├── src/functions/generateInvoice.js # Service Bus trigger
│   │   ├── src/blob.js, eventgrid.js, pdf.js, secrets.js
│   │   ├── host.json, local.settings.example.json
│   │   └── dockerfile
│   └── order/                           # Order Service (Express + Prisma v7 + Workers)
│       ├── prisma/
│       │   ├── schema.prisma            # Order, OutboxMessage, ProcessedEvent
│       │   └── migrations/0_init/       # SQL Server DDL migration
│       ├── scripts/migrate.mjs          # Key Vault-backed Prisma migrate runner
│       ├── src/
│       │   ├── clients/                 # inventoryClient (circuit breaker), tokenClient, blobClients
│       │   ├── db/prisma.js             # PrismaMssql adapter client
│       │   ├── messaging/serviceBus.js  # Service Bus sender lifecycle
│       │   ├── routes/                  # orders.js, events.js
│       │   ├── services/orderService.js # Order lifecycle & reconciliation
│       │   ├── workers/                 # outboxRelay.js, pendingReconciler.js
│       │   └── auth.js, config.js, openapi.js, secrets.js, server.js
│       ├── sb-tools.mjs                 # CLI to inject poison msg, replay, inspect DLQ
│       └── dockerfile
├── group-b-infra/                       # Infrastructure emulators + Inventory container
│   ├── floci/entra-seed.example.json    # Seeded Entra ID client apps
│   ├── nginx/nginx.conf                 # Edge rate limiter (:8088) + internal LB (:9000)
│   ├── servicebus/Config.json           # confirmed-orders queue & DLQ settings
│   └── compose.yml                      # 8-container local Azure stack
├── scripts/                             # Automation & provisioning scripts
│   ├── start-all.ps1                    # One-command Windows startup orchestrator
│   ├── seed-keyvault.mjs                # Seeds Floci Key Vault from secrets.seed.json
│   ├── setup-eventgrid.mjs              # Provisions Event Grid topic & webhook
│   ├── setup-apim.mjs                   # Imports OpenAPI & creates APIM subscription
│   ├── peek-queue.mjs                   # Peeks messages in confirmed-orders
│   └── secrets.seed.example.json        # Secret template for Key Vault
├── tests/
│   └── workflow.test.mjs                # 8 end-to-end integration tests
├── notes.txt                            # Step-by-step evaluator demo checklist
└── package.json                         # Root npm scripts
```

</details>

---

## 🚀 Quick Start Guide

### Prerequisites
- **Docker Desktop / Docker Engine** (6–8 GB RAM recommended for SQL + Cosmos + Service Bus emulators)
- **Node.js v20+**
- **Azure Functions Core Tools v4** (`func` CLI for running the Invoice service locally)

### Pre-Demo Checklist
- [ ] Copy `scripts/secrets.seed.example.json` → `scripts/secrets.seed.json`
- [ ] Copy `group-b-infra/floci/entra-seed.example.json` → `group-b-infra/floci/entra-seed.json`
- [ ] Copy `group-a-apps/order/.env.example` → `group-a-apps/order/.env`
- [ ] Copy `group-a-apps/invoice/local.settings.example.json` → `group-a-apps/invoice/local.settings.json`
- [ ] Ensure root `.env` and `group-b-infra/.env` contain `MSSQL_SA_PASSWORD` and `EVENTGRID_KEY`

### ⚡ Option A: Automated Windows Launch (`scripts/start-all.ps1`)

```powershell
# 1. Start Docker infra + Inventory, seed Key Vault, migrate SQL, and launch Order x2 + Invoice
.\scripts\start-all.ps1

# 2. Wait ~40s until all 3 service windows are listening, then run one-time Event Grid & APIM setup:
node scripts\setup-eventgrid.mjs
node scripts\setup-apim.mjs
```
> **Note:** Copy the `SUBSCRIPTION KEY` printed by `setup-apim.mjs` for gateway requests (`Ocp-Apim-Subscription-Key`). If `setup-eventgrid.mjs` prints a different topic key than `scripts/secrets.seed.json`, update `eventgrid-topic-key`, re-run `node scripts\seed-keyvault.mjs`, and restart the Invoice window.

<details>
<summary><b>🪟 Option B: Manual Step-by-Step Windows Startup (4 Terminals)</b></summary>

1. **Terminal 1 — Infrastructure & Inventory container:**
   ```powershell
   cd group-b-infra
   docker compose up -d --build
   # Wait 2-3 minutes until all containers are Up:
   docker compose ps
   ```
2. **Terminal 1 — Seed Key Vault & migrate Azure SQL:**
   ```powershell
   cd ..
   node scripts\seed-keyvault.mjs
   cd group-a-apps\order
   node scripts\migrate.mjs
   ```
3. **Terminal 2 — Order Service Instance 1 (with Outbox Relay & Pending Reconciler):**
   ```powershell
   cd group-a-apps\order
   $env:INSTANCE_ID="order-1"
   npm start
   ```
4. **Terminal 3 — Order Service Instance 2 (API only, for Nginx load balancing):**
   ```powershell
   cd group-a-apps\order
   $env:PORT="8083"
   $env:INSTANCE_ID="order-2"
   $env:RUN_WORKERS="false"
   npm start
   ```
5. **Terminal 4 — Invoice Azure Function:**
   ```powershell
   cd group-a-apps\invoice
   npm start
   ```
6. **Terminal 1 — Provision Event Grid & APIM:**
   ```powershell
   node scripts\setup-eventgrid.mjs
   node scripts\setup-apim.mjs
   ```

</details>

---

## 📡 Interactive API Walkthrough

### 🌐 Interactive Swagger UI
- **Order Service Swagger:** [http://localhost:8080/docs](http://localhost:8080/docs)
- **Inventory Service Swagger:** [http://localhost:8082/docs](http://localhost:8082/docs)
- *Tip:* Click **Authorize** in Swagger UI and paste the `access_token` obtained below.

### 1️⃣ Obtain an Entra ID Bearer Token (PowerShell)
```powershell
$t = (curl.exe -s http://localhost:4577/00000000-0000-0000-0000-000000000002/oauth2/v2.0/token `
  -d grant_type=client_credentials `
  -d client_id=aaaaaaaa-1111-1111-1111-111111111111 `
  -d client_secret=customer-dev-secret `
  -d "scope=api://cloudorder/.default" | ConvertFrom-Json).access_token
```

### 2️⃣ Browse Products & Place an Order via the Public Gateway (`:8088`)
```powershell
$k = "PASTE_APIM_SUBSCRIPTION_KEY"

# Check seeded inventory directly
curl.exe http://localhost:8082/products -H "Authorization: Bearer $t"

# Place an order through Nginx -> APIM -> Nginx LB -> Order Instance 1/2
curl.exe -i -X POST http://localhost:8088/api/orders `
  -H "Content-Type: application/json" `
  -H "Authorization: Bearer $t" `
  -H "Ocp-Apim-Subscription-Key: $k" `
  -d "{\"productId\":\"mouse-301\",\"quantity\":2}"
```

### 3️⃣ Verify Load Balancing, Invoice Readiness & Download PDF
```powershell
# Poll order status a few times (observe X-Instance alternating between order-1 and order-2)
curl.exe -i http://localhost:8088/api/orders/1 `
  -H "Authorization: Bearer $t" `
  -H "Ocp-Apim-Subscription-Key: $k"

# Once invoiceStatus is "Ready", download the generated PDF
curl.exe http://localhost:8088/api/orders/1/invoice `
  -H "Authorization: Bearer $t" `
  -H "Ocp-Apim-Subscription-Key: $k" `
  --output invoice-1.pdf
```

---

## 🧪 Testing & Failure Demonstrations

### Automated Integration Suite (`tests/workflow.test.mjs`)

Run the full test suite against the live stack:
```powershell
npm test
# or: node --test tests/
```

| Test Case | Verified Behavior |
| :--- | :--- |
| ✅ **Happy Path** | Order `Confirmed`, authoritative `totalAmount` calculated, stock reduced, invoice reaches `Ready`, valid PDF downloaded |
| 🚫 **Insufficient Stock** | Returns `Rejected` (`INSUFFICIENT_STOCK`), stock unchanged, `invoiceStatus: NotRequested` |
| ❓ **Unknown Product** | Returns `Rejected` (`PRODUCT_NOT_FOUND`) |
| ⚠️ **Input Validation** | `quantity: 0` rejected with HTTP `400` |
| 🔁 **Reserve & Release Idempotency** | Repeated `/inventory/reserve` and `/inventory/release` calls with same `orderId` mutate stock only once |
| ⚡ **Concurrent Orders (10x parallel)** | ETag optimistic concurrency prevents overselling (`stock_drop === confirmed_count`) |
| 📩 **Duplicate Event Grid Webhook** | Re-delivering the same `event.id` returns `200` and preserves `Ready` state |
| 🔐 **Zero-Trust Auth** | Missing token returns `401`; customer role calling `/inventory/reserve` returns `403` |

<details>
<summary><b>💥 Click to expand: Live Failure & Recovery Playbook (For Evaluators)</b></summary>

1. **Cosmos DB Outage → `Pending` + Self-Healing Reconciler:**
   ```powershell
   cd group-b-infra
   docker compose stop cosmos
   # Place an order -> returns 503, Order saved in SQL as Pending
   docker compose start cosmos
   # Wait ~15-25s -> PendingReconciler automatically reserves stock, confirms order, and triggers invoice!
   ```
2. **Service Bus Outage → Transactional Outbox Recovery:**
   ```powershell
   docker compose stop servicebus
   # Place an order -> returns 201 Confirmed immediately! OutboxMessage row waits with publishedAt = NULL
   docker compose start servicebus
   # Within 2s -> OutboxRelay delivers message, Invoice Function generates PDF, status becomes Ready
   ```
3. **Poison Message & Dead-Letter Queue (DLQ) Inspection / Replay:**
   ```powershell
   cd group-a-apps\order
   node sb-tools.mjs poison                 # Inject malformed OrderConfirmed message
   node sb-tools.mjs dlq                    # Inspect dead-lettered message after 5 failed retries
   node sb-tools.mjs replay 1 1600          # Replay a valid OrderConfirmed event manually
   ```

</details>

---

## ☁️ Production Azure Mapping & Known Scope

<details>
<summary><b>🗺️ Click to expand: Local Emulators → Real Azure Mapping & Known Limitations</b></summary>

| Local Component | Production Azure Target | Migration Notes |
| :--- | :--- | :--- |
| Floci Key Vault | **Azure Key Vault** | Remove `KEYVAULT_LOCAL=true`; code uses `DefaultAzureCredential` (Managed Identity) |
| Floci Entra + `ROLE_MAP` | **Microsoft Entra ID** | Middleware already reads standard `roles` JWT claim when issued by real Entra |
| Azure SQL Container | **Azure SQL Database** | Update `order-database-url` secret in Key Vault |
| Cosmos vNext Emulator | **Azure Cosmos DB (NoSQL)** | Update `COSMOS_ENDPOINT` and `cosmos-key` secret |
| Service Bus Emulator | **Azure Service Bus** | Reference connection string via Key Vault in Function App settings |
| Azurite | **Azure Storage Account** | Reference storage connection string via Key Vault |
| Floci Event Grid | **Azure Event Grid** | Custom topic + authenticated/validated webhook endpoint |
| Floci APIM + Nginx | **Azure APIM + Application Gateway** | Move rate-limiting & `validate-jwt` policies into APIM; private VNet + NSGs |
| Node Services / Func | **App Service / Container Apps / Functions** | Dockerfiles already exist for all three in `group-a-apps/*` |

**Known Demo Limitations (Documented in [CloudOrder-Documentation.md](./docs/CloudOrder-Documentation.md)):**
- Inventory `reserve()` performs two Cosmos writes (deduct stock, then mark reservation `Reserved`); a Cosmos transactional batch on `/productId` would make it one atomic operation.
- Order cancellation is not exposed yet (though Inventory already implements `/inventory/release`).
- Multi-instance outbox publishing uses `RUN_WORKERS=false` on `order-2` rather than distributed row-locking/leader election.
- `POST /events/invoice` is internal and unauthenticated locally (no Entra token from Event Grid).

</details>
