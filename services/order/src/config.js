import 'dotenv/config';

export const config = {
  port: Number(process.env.PORT) || 8080,
  databaseUrl: process.env.DATABASE_URL,
  inventoryUrl: process.env.INVENTORY_URL,
  inventoryTimeoutMs: Number(process.env.INVENTORY_TIMEOUT_MS) || 3000,
  serviceBus: {
    connectionString: process.env.SERVICEBUS_CONNECTION_STRING,
    queue: process.env.SERVICEBUS_QUEUE || 'confirmed-orders',
  },
  relayIntervalMs: Number(process.env.RELAY_INTERVAL_MS) || 2000,
    blob: {
    connectionString: process.env.BLOB_CONNECTION_STRING,
    container: process.env.INVOICE_CONTAINER || 'invoices',
  },
};