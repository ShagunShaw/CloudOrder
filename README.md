<div align="center">

# ☁️ CloudOrder
### Event-Driven Microservices Order & Invoice Processing Platform

![Node.js](https://shields.io)
![Prisma](https://shields.io)
![Azure Functions](https://shields.io)
![Docker](https://shields.io)
![SQL Server](https://shields.io)
![Cosmos DB](https://shields.io)

*A cloud-native, Azure-oriented distributed system implementing the **Transactional Outbox Pattern**, **Atomic Inventory Reservation**, and **Asynchronous PDF Invoice Choreography**.*

</div>

---

## 🧭 System Architecture

CloudOrder separates synchronous checkout speed from heavy background PDF generation. When a customer places an order, stock is reserved atomically, the order is confirmed immediately, and an asynchronous event pipeline generates the invoice in the background.

```mermaid
flowchart LR
    Client([🧑 Client / REST]) -->|1. POST /orders| Order[📦 Order Service<br/>Node.js + Prisma]
    Order -->|2. HTTP Reserve| Inventory[🏭 Inventory Service<br/>Node.js + Express]
    Inventory <-->|Atomic Update| Cosmos[(🪐 Cosmos DB<br/>Products & Stock)]
    Order -->|3. Atomic Tx:<br/>Order + Outbox| SQL[(🗄️ Azure SQL<br/>Orders & Outbox)]
    SQL -.->|4. Outbox Relay| SB[[📨 Service Bus<br/>confirmed-orders]]
    SB ==>|5. Queue Trigger| Invoice[⚡ Invoice Service<br/>Azure Functions v4]
    Invoice -->|6. Upload PDF| Blob[(🗂️ Blob Storage<br/>Azurite)]
    Invoice -.->|7. InvoiceGenerated| EG{{🔔 Event Grid<br/>Floci AZ}}
    EG ==>|8. Webhook Callback| Order

    style Order fill:#1e3a8a,stroke:#3b82f6,color:#fff
    style Inventory fill:#065f46,stroke:#10b981,color:#fff
    style Invoice fill:#581c87,stroke:#a855f7,color:#fff
    style SQL fill:#7f1d1d,stroke:#ef4444,color:#fff
    style Cosmos fill:#0c4a6e,stroke:#0ea5e9,color:#fff
    style SB fill:#78350f,stroke:#f59e0b,color:#fff
    style Blob fill:#1f2937,stroke:#9ca3af,color:#fff
    style EG fill:#312e81,stroke:#6366f1,color:#fff
```

---

## 🧩 Microservices & Owned Boundaries

Each service owns its own data store and communicates strictly over well-defined HTTP contracts or asynchronous messages:

| Service | Port | Core Responsibilities | Tech Stack & Storage |
| :--- | :---: | :--- | :--- |
| 📦 **Order Service**<br>`services/order` | `8080` | • Validates requests & calculates trusted totals<br>• Reserves stock synchronously via HTTP<br>• Commits Order + Outbox in a single SQL transaction<br>• Runs background Outbox Relay & handles Event Grid webhooks | **Node.js**, **Prisma v7**, **SQL Server**, `@azure/service-bus`, `@azure/storage-blob` |
| 🏭 **Inventory Service**<br>`services/inventory` | `8082` | • Serves seeded product catalog (`GET /products`)<br>• Executes atomic, idempotent stock reservations<br>• Prevents overselling under concurrent load | **Node.js**, **Express**, **Azure Cosmos DB** (Linux vNext Emulator) |
| ⚡ **Invoice Service**<br>`services/invoice` | `7071` | • Listens to `confirmed-orders` Service Bus queue<br>• Generates deterministic PDF invoices per order<br>• Uploads PDFs to Blob Storage & emits `InvoiceGenerated` | **Azure Functions Core Tools v4**, **Azurite**, **Floci AZ** (Event Grid) |

---

## ✨ Key Engineering Highlights

- 🛡️ **Zero Lost Messages (Transactional Outbox):** Order state transitions and outbox events are persisted in one atomic SQL transaction. Even if Service Bus goes offline temporarily, the background relay automatically recovers and delivers pending events once connectivity returns.
- 🔒 **Concurrency-Safe Inventory:** Reservations are keyed by `orderId`, guaranteeing idempotency on retries and preventing negative stock when multiple customers order simultaneously.
- 🔁 **Idempotent Event Choreography:** Event Grid webhook callbacks (`POST /events/invoice`) deduplicate incoming event IDs so duplicate deliveries never corrupt order state.
- 🌐 **Isolated Docker Networks:** Separates public-facing service communication (`app` network) from internal database, broker, and storage emulators (`backend` internal network).

---

## 📂 Repository Layout

```text
CloudOrder/
├── 📁 services/
│   ├── 📦 order/           # Order API, Prisma SQL schema, outbox relay worker
│   ├── 🏭 inventory/       # Product catalog & atomic stock reservation API
│   └── ⚡ invoice/         # Service Bus-triggered Azure Function (PDF + Blob + Event Grid)
├── 📁 infra/
│   └── 📨 servicebus/      # Service Bus Emulator queue definitions (Config.json)
├── 📁 tests/
│   └── 🧪 workflow.test.mjs # End-to-end & failure-scenario test suite
├── 📜 setup-eventgrid.mjs  # Provisions Floci Event Grid topic & webhook subscription
├── 🐳 docker-compose.yml   # Full multi-container application & emulator stack
└── 🔐 .env.example         # Environment variable template
```

---

## 🚀 Getting Started

### 📋 Prerequisites
- **Docker Engine & Docker Compose** (6–8 GB RAM recommended for emulators)
- **Node.js v22.18+ or v24+**

### ⚡ Option A: Local Hybrid Mode (Recommended for Development)
Run the 6 Azure infrastructure emulators in Docker while running the 3 microservices locally for fast restarts and low RAM usage:

```bash
# 1. Start infrastructure containers (SQL, Cosmos DB, Service Bus, Azurite, Floci)
docker compose up -d sql cosmos sb-sql servicebus azurite floci

# 2. Initialize the SQL Server database schema
cd services/order
npx prisma generate
npx prisma db push
cd ../..

# 3. Install dependencies & start Order, Inventory, and Invoice services concurrently
npm install
npm run dev
```

In a **second terminal**, provision the Event Grid topic and copy the printed `TOPIC KEY` into `services/invoice/local.settings.json` (`EVENTGRID_KEY`) and your root `.env`:

```bash
node setup-eventgrid.mjs
```

<details>
<summary>🐳 <b>Option B: Full Containerized Deployment (Ubuntu Linux VM)</b></summary>
<br>

To deploy all 9 containers (3 microservices + 6 infrastructure dependencies) on an Ubuntu VM:

1. Create a root `.env` file from `.env.example` with a strong `MSSQL_SA_PASSWORD` and `EVENTGRID_KEY`.
2. Build and launch the entire stack:
   ```bash
   docker compose up -d --build
   ```
3. Register the internal Docker DNS webhook URL for Event Grid:
   ```bash
   WEBHOOK_URL=http://order:8080/events/invoice node setup-eventgrid.mjs
   ```
</details>

---

## 📡 Quick API Walkthrough

### 1️⃣ Browse Available Products
```bash
curl http://localhost:8082/products
```

### 2️⃣ Place a New Order
```bash
curl -X POST http://localhost:8080/orders \
  -H "Content-Type: application/json" \
  -d '{"productId":"laptop-101","quantity":2}'
```

### 3️⃣ Check Order & Invoice Status
```bash
curl http://localhost:8080/orders/1
```

### 4️⃣ Download Generated Invoice PDF
```bash
curl http://localhost:8080/orders/1/invoice --output invoice-1.pdf
```

---

## 🧪 Automated Integration Tests

With the services and emulators running, execute the full end-to-end verification suite:

```bash
npm run test
```

| Test Case | What It Verifies | Status |
| :--- | :--- | :---: |
| ✅ **Happy Path** | Order confirms, stock decrements, PDF uploads, webhook updates status to `Ready` | Passing |
| 🚫 **Insufficient Stock** | Oversized quantity is rejected; inventory remains untouched; no invoice created | Passing |
| ❓ **Unknown Product** | Non-existent `productId` is cleanly rejected | Passing |
| ⚠️ **Input Validation** | Invalid payloads return `400 Bad Request` | Passing |
| 🔁 **Idempotency** | Repeated reserve/release calls and duplicate Event Grid webhooks are harmless | Passing |
| ⚡ **Concurrency** | Competing simultaneous orders never oversell available stock | Passing |

---

<div align="center">
  <sub>Built with ❤️ for resilient cloud-native order processing.</sub>
</div>
