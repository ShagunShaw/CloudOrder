# CloudOrder: Technical Documentation

A small order-processing platform built as three independently deployable microservices on locally emulated Azure services.

- **Language and runtime:** Node.js 20 (ES modules). The blueprint suggests .NET; the architecture, contracts and Azure SDKs are the same.
- **Run mode for the demo:** Windows machine, Docker Desktop for infrastructure and the Inventory service, Order and Invoice run from their source folders. All three services have Dockerfiles.

---

## 1. What the system does

A customer places an order for a product and quantity.

1. The order is recorded as **Pending**.
2. Stock is reserved atomically in the Inventory service.
3. If stock was reserved, the order becomes **Confirmed**; otherwise **Rejected**.
4. Invoice generation happens in the background. The customer never waits for it.
5. When the invoice PDF exists, the order's invoice status becomes **Ready** and the PDF can be downloaded.

Order status and invoice status are tracked separately:

| Order status | Meaning |
|---|---|
| Pending | Recorded, outcome of the stock reservation not yet known |
| Confirmed | Stock reserved |
| Rejected | Insufficient stock or unknown product |

| Invoice status | Meaning |
|---|---|
| NotRequested | No invoice (order not confirmed) |
| Pending | Confirmed, invoice not yet generated |
| Ready | PDF stored and the order system notified |

Business rules enforced: an order is never confirmed without a successful reservation; the price comes from the Inventory product data, never from the client; repeating a request cannot reserve stock twice; an invoice is created only for a confirmed order.

---

## 2. Architecture

```mermaid
flowchart LR
    C[Client / Swagger] -->|HTTP :8088| NG[Nginx<br/>Application Gateway role]
    NG -->|/api/*| APIM[Floci APIM<br/>subscription key]
    APIM -->|backend| LB[Nginx internal balancer :9000]
    LB --> O1[Order Service<br/>instance 1 :8080]
    LB --> O2[Order Service<br/>instance 2 :8083]
    O1 & O2 -->|HTTP + service token| INV[Inventory Service<br/>container :8082]
    O1 & O2 --> SQL[(Azure SQL<br/>orders, outbox, processed events)]
    INV --> COS[(Cosmos DB<br/>products, reservations)]
    O1 -->|outbox relay| SB{{Service Bus queue<br/>confirmed-orders}}
    SB -->|trigger| FN[Invoice Service<br/>Azure Function]
    FN --> BLOB[(Blob Storage<br/>invoice PDFs)]
    FN -->|InvoiceGenerated| EG{{Event Grid topic}}
    EG -->|webhook| O1
    O1 & O2 & INV & FN -.->|secrets| KV[Key Vault]
    O1 & O2 & INV -.->|validate JWT| ENTRA[Entra ID]
```

### Services and what each owns

| Service | Azure hosting model it represents | Owns | Interface |
|---|---|---|---|
| **Order** (Express, Prisma) | App Service | Orders, outbox, processed events (Azure SQL) | `POST /orders`, `GET /orders/{id}`, `GET /orders/{id}/invoice`, `POST /events/invoice` |
| **Inventory** (Express, Cosmos SDK) | Container Apps | Products, reservations (Cosmos DB) | `GET /products`, `POST /inventory/reserve`, `POST /inventory/release` |
| **Invoice** (Azure Functions, Node) | Azure Functions | Invoice PDFs (Blob Storage) | Service Bus queue trigger `GenerateInvoice` |

Each service owns its data. No service writes into another service's store; they communicate only through HTTP contracts, the queue, and events.

### Data stores: which one, and why

| Store | Used by | Holds | Why |
|---|---|---|---|
| **Azure SQL** | Order | Orders, outbox messages, processed event IDs | Relational data that needs real transactions: the order status change and the outbox row are committed together |
| **Cosmos DB (NoSQL)** | Inventory | Product documents, reservation documents | Key-based document reads and writes with ETag optimistic concurrency for safe stock updates |
| **Blob Storage** | Invoice | `invoice-<orderId>.pdf` | Files belong in object storage |

### Messaging: which one, and why

| Mechanism | Used for | Kind |
|---|---|---|
| **Service Bus queue** `confirmed-orders` | Telling the Invoice service to generate an invoice | A command (work to be done), consumed once |
| **Event Grid** custom topic with webhook subscription | Telling the Order service the invoice is ready | An event (something happened) |

---

## 3. End-to-end workflow

```mermaid
sequenceDiagram
    autonumber
    participant Cl as Client
    participant Or as Order Service
    participant SQL as Azure SQL
    participant Inv as Inventory Service
    participant Cos as Cosmos DB
    participant Rl as Outbox relay (in Order)
    participant SB as Service Bus
    participant Fn as Invoice Function
    participant Bl as Blob Storage
    participant EG as Event Grid

    Cl->>Or: POST /orders {productId, quantity} + JWT
    Or->>SQL: insert order (Pending)
    Or->>Inv: POST /inventory/reserve (service token)
    Inv->>Cos: read product, replace with new stock IF ETag unchanged
    Cos-->>Inv: ok (or 412, retry)
    Inv-->>Or: reservation + unit price
    Or->>SQL: ONE transaction: order Confirmed + total + outbox row
    Or-->>Cl: 201 Confirmed, invoiceStatus Pending
    loop every 2 s
        Rl->>SQL: unpublished outbox rows
        Rl->>SB: send OrderConfirmed
        Rl->>SQL: mark published
    end
    SB->>Fn: trigger (OrderConfirmed)
    Fn->>Bl: upload invoice-orderId.pdf
    Fn->>EG: publish InvoiceGenerated
    EG->>Or: webhook POST /events/invoice
    Or->>SQL: insert processed event + set invoiceStatus Ready (one transaction)
    Cl->>Or: GET /orders/{id}/invoice
    Or->>Bl: download PDF
    Or-->>Cl: PDF
```

If stock is insufficient the order becomes **Rejected** at step 6 and nothing is queued. If Inventory is unreachable the order stays **Pending** and is retried (section 5).

---

## 4. How each requirement is implemented

### 4.1 Atomic, idempotent stock reservation (Inventory)

- Products and reservations share the Cosmos partition key `/productId`.
- To reserve: read the product, check availability, replace it with the new numbers **only if its ETag is unchanged**. If another request changed it first, Cosmos returns `412`; the service re-reads and retries with randomised backoff (up to 15 attempts).
- The reservation document ID is `res-<orderId>`. Repeating the same reserve call returns the same reservation instead of reserving again.
- Release is idempotent in the same way and returns stock to the product.

### 4.2 Transactional outbox (Order)

The Order service must update its own database *and* notify the broker. Doing both directly can leave them inconsistent. Instead:

1. The order update and a row in the `OutboxMessage` table are written in **one SQL transaction**.
2. A background relay (a hosted worker inside the Order service, not a fourth service) reads unpublished rows, sends them to Service Bus, and sets `publishedAt` only after a successful send.

Result: if the broker is down the order is still confirmed and the message is sent when the broker returns. Delivery is **at least once**, so consumers are idempotent.

### 4.3 Idempotency at every hop

| Step | Mechanism |
|---|---|
| Reserve stock | Reservation ID = `res-<orderId>` |
| Queue message | Deterministic message ID `order-confirmed-<orderId>` |
| Invoice file | Deterministic blob name; a retry overwrites the same file |
| Completion event | Deterministic event ID; stored in `ProcessedEvent` in the same transaction as the status update, so a duplicate delivery is ignored |
| Order state changes | `updateMany ... where status = 'Pending'` so confirm and reject cannot race |

### 4.4 Invoice generation (Function)

A Service Bus queue trigger fires per message. The function validates the message, builds a PDF, uploads it to Blob Storage, then publishes `InvoiceGenerated` to Event Grid. If any step throws, the message returns to the queue and is retried. After 5 failed deliveries (`MaxDeliveryCount`) it moves to the **dead-letter queue**.

### 4.5 Secrets: Key Vault

No secrets are kept in `.env` files. Database URL, Cosmos key, Service Bus and Blob connection strings, the Event Grid key and the service client secret are stored as Key Vault secrets (Floci's Key Vault emulator). Each service reads what it needs at startup through the official `@azure/keyvault-secrets` SDK and caches it. Only `KEYVAULT_URL` is configuration.

To move to Azure: change `KEYVAULT_URL` and remove `KEYVAULT_LOCAL`; the code then uses `DefaultAzureCredential` (Managed Identity). No other code changes.

### 4.6 Access control layer

| Layer | Implementation | Role |
|---|---|---|
| **Entra ID** | Floci Entra emulator issues RS256-signed JWTs. Order and Inventory validate signature (via JWKS), issuer, audience and expiry using `jose`. | Identity |
| **Roles** | Client ID maps to roles: `customer`, `admin`, `service`. The middleware prefers a `roles` claim when present (real Entra app roles). | Authorization |
| **Service-to-service** | Order calls Inventory as its own client (`order-service`) with the `service` role. Its client secret lives in Key Vault. | Machine identity |
| **API Management** | Floci APIM. The Order API is imported from our OpenAPI spec and published in a product that requires a subscription key. | Public API front door |
| **Application Gateway** | Nginx. Routes public traffic to APIM, rate-limits (20 req/s per client, burst 40, HTTP 429), and load-balances two Order instances with passive failover. | Edge, balancing, throttling |

Route permissions:

| Route | Roles |
|---|---|
| `POST/GET /orders...` | customer, admin |
| `GET /products` | customer, admin, service |
| `POST /inventory/reserve`, `/release` | service, admin |
| `/health`, `/docs`, `/events/invoice` | open (the webhook is internal: called only by Event Grid, which does not send an Entra token) |

### 4.7 Swagger

Each of Order and Inventory serves an OpenAPI 3 spec through Swagger UI at `/docs` (Order `http://localhost:8080/docs`, Inventory `http://localhost:8082/docs`). Use the **Authorize** button with a bearer token to call protected routes.

---

## 5. Reliability and failure handling

| Failure | Behaviour |
|---|---|
| Insufficient stock or unknown product | Business answer, not retried. Order Rejected, stock unchanged, no invoice. |
| Inventory slow or down | 3 s timeout, 3 attempts with exponential backoff and jitter. Then a circuit breaker: after 5 exhausted calls it fails fast for 10 s. The order stays **Pending**, never falsely confirmed or rejected. |
| Pending orders | A reconciler runs every 10 s and retries orders older than 15 s. Safe because reserve is idempotent and updates are guarded by status. |
| Service Bus down | Order is still Confirmed. The outbox row waits and is published after recovery. |
| Invoice function fails | Message is redelivered; after 5 attempts it is dead-lettered. |
| Duplicate message or event | Same blob overwritten; duplicate event ignored by the `ProcessedEvent` primary key. |
| Concurrent orders for the same stock | ETag conflicts retried; stock decrease always equals confirmed quantity (tested). |

---

## 6. Infrastructure

### 6.1 Azure services emulated

| Azure service | Local implementation |
|---|---|
| Azure SQL Database | Microsoft Azure SQL Database container (public preview) |
| Cosmos DB for NoSQL | Microsoft Linux vNext emulator |
| Service Bus | Microsoft Service Bus emulator (with its own SQL Server container, a requirement of the emulator) |
| Blob / Functions host storage | Azurite |
| Event Grid, Key Vault, Entra ID, API Management | Floci AZ (one container, four emulated APIs) |
| Application Gateway / load balancer | Nginx |

### 6.2 Two groups of containers

- **Group A: application workloads** (`group-a-apps/`): business logic only. Each service folder holds its code and its Dockerfile (`order`, `inventory`, `invoice`).
- **Group B: infrastructure workloads** (`group-b-infra/compose.yml`): all emulators and Nginx, plus the Inventory service as a container exposed on port 8082 (the Container Apps model).

Order and Invoice run from their source folders in this demo because of the machine's memory limits. Their Dockerfiles are in Group A.

Networks: `app-network` (edge side, Nginx and Inventory) and `backend-network` (data and emulators). Databases and emulators publish their ports on `127.0.0.1` only. Named volumes persist database and emulator state.

### 6.3 Ports

| Component | Port |
|---|---|
| Nginx (public edge) | 8088 (internal balancer 9000) |
| Order instances | 8080, 8083 |
| Inventory | 8082 |
| Floci (Key Vault, Entra, Event Grid, APIM) | 4577 |
| Azure SQL | 1433 |
| Cosmos emulator | 8081 (Data Explorer 1234) |
| Service Bus (AMQP) | 5672 |
| Azurite | 10000 to 10002 |

### 6.4 Networking mapping (design, not demonstrated on this machine)

| Azure concept | Local mapping |
|---|---|
| VNet and subnets | Docker networks `app-network` and `backend-network` |
| NSG | Ports bound to `127.0.0.1`; on a Linux host, UFW default-deny plus a DOCKER-USER rule for Inventory |
| VPN Gateway | WireGuard on a Linux host for private admin access |

A Linux VM with UFW and WireGuard was prepared but not used for the demo, because Azure Functions Core Tools could not be installed there and the machine was under heavy load.

---

## 7. Testing

Integration tests (`tests/workflow.test.mjs`, Node's built-in test runner) run against the live stack and obtain real tokens from the Entra emulator.

| Test | What it proves |
|---|---|
| Happy path | Order Confirmed, correct total, stock reduced, invoice becomes Ready, PDF downloadable |
| Insufficient stock | Rejected, stock unchanged, no invoice |
| Unknown product | Rejected with `PRODUCT_NOT_FOUND` |
| Invalid input | HTTP 400 |
| Reserve and release idempotency | Repeating either call does not change stock again |
| Concurrent orders (10 at once) | No overselling: stock decrease equals the number confirmed |
| Duplicate Event Grid delivery | Second delivery harmless, invoice stays Ready |
| Auth | No token gives 401; a customer token on Inventory reserve gives 403 |

Manual failure demonstrations: stop Cosmos (order stays Pending, recovers after restart); stop Service Bus (order Confirmed, outbox publishes later); send a poison message with `sb-tools.mjs poison` and inspect the dead-letter queue with `sb-tools.mjs dlq`; replay a message with `sb-tools.mjs replay`.

Run: `node --test tests/`

---

## 8. Running the system

From the repository root, in separate PowerShell windows:

1. **Infrastructure and Inventory:** `cd group-b-infra; docker compose up -d --build`
2. **Secrets and database:** `node scripts\seed-keyvault.mjs`, then in `group-a-apps\order`: `node scripts\migrate.mjs`
3. **Order instance 1:** in `group-a-apps\order` set `INSTANCE_ID=order-1` and `npm start`
4. **Order instance 2:** `PORT=8083`, `INSTANCE_ID=order-2`, `RUN_WORKERS=false`, `npm start`
5. **Invoice:** in `group-a-apps\invoice`: `npm start`
6. **One-time:** `node scripts\setup-eventgrid.mjs` and `node scripts\setup-apim.mjs`

Instance 2 runs without the background workers so that only one outbox relay publishes.

---

## 9. Design decisions

- **Database per service:** independent evolution and the right store for each job.
- **Synchronous reserve, asynchronous invoice:** the customer needs the stock answer now but not the PDF.
- **Outbox instead of publishing in the request:** removes the inconsistency window between database and broker.
- **Service Bus for commands, Event Grid for events:** one carries work to be done, the other announces facts.
- **Optimistic concurrency for stock:** avoids locks and scales; contention is handled by retry.
- **Retry only transient failures:** a business rejection is final and is never retried.

## 10. Known limitations

- **Reservation is two writes** (deduct stock, then mark the reservation Reserved). A crash between them could let a retry deduct twice. A Cosmos transactional batch over the product and reservation documents (same partition key) would make it one atomic step. It was not verified on the emulator.
- **No order cancellation endpoint.** Inventory supports `release`; Order does not call it yet.
- **Outbox relay with several instances:** only one instance runs the workers here. In production use row claiming or leader election.
- **Event Grid webhook is unauthenticated** (internal only; Event Grid sends no Entra token). In Azure, use the Event Grid validation handshake plus network restriction or a secret-bearing endpoint.
- **Roles come from a client-to-role map**, because the emulator does not issue app roles. Real Entra issues them in the `roles` claim, which the middleware already honours.
- **Function host settings** (`ServiceBusConnection`, `AzureWebJobsStorage`) stay in the Function app settings, since the host needs them before any code runs. In Azure they become Key Vault references. They hold only the emulators' public development strings.
- **Emulators are not Azure.** No real IAM, managed identity, private endpoints, WAF, autoscale, or regional behaviour. Floci's APIM does not implement rate limiting or JWT validation policies, so those are done in Nginx and in the services.
- **Node.js instead of .NET.**
- **No frontend**, as specified.

## 11. Moving to real Azure

| Local | Azure |
|---|---|
| Key Vault emulator URL | Real Key Vault URL, Managed Identity |
| Entra emulator and role map | Entra ID app registrations with app roles |
| Azure SQL container | Azure SQL Database |
| Cosmos emulator | Cosmos DB account |
| Service Bus emulator | Service Bus namespace |
| Azurite | Storage account |
| Floci Event Grid | Event Grid custom topic |
| Floci APIM | API Management, plus a `validate-jwt` policy |
| Nginx | Application Gateway |
| Docker networks and firewall | VNet, NSG, private endpoints |
| Order (Node) / Inventory (container) / Invoice (Functions) | App Service / Container Apps / Azure Functions |