import 'dotenv/config';
import { getSecret } from './secrets.js';

const [databaseUrl, sbConn, blobConn] = await Promise.all([
  getSecret('order-database-url'),
  getSecret('servicebus-connection-string'),
  getSecret('blob-connection-string'),
]);

// Prisma reads DATABASE_URL from the environment
process.env.DATABASE_URL = databaseUrl;

export const config = {
  port: Number(process.env.PORT) || 8080,
  databaseUrl,
  inventoryUrl: process.env.INVENTORY_URL,
  inventoryTimeoutMs: Number(process.env.INVENTORY_TIMEOUT_MS) || 3000,
  serviceBus: {
    connectionString: sbConn,
    queue: process.env.SERVICEBUS_QUEUE || 'confirmed-orders',
  },
  relayIntervalMs: Number(process.env.RELAY_INTERVAL_MS) || 2000,
  blob: {
    connectionString: blobConn,
    container: process.env.INVOICE_CONTAINER || 'invoices',
  },
};