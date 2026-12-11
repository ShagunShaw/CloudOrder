import 'dotenv/config';
import { getSecret } from './secrets.js';

const [databaseUrl, sbConn, blobConn, svcSecret] = await Promise.all([
  getSecret('order-database-url'),
  getSecret('servicebus-connection-string'),
  getSecret('blob-connection-string'),
  getSecret('order-service-client-secret'),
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
  entra: {
    tokenUrl: process.env.ENTRA_TOKEN_URL,
    audience: process.env.ENTRA_AUDIENCE,
    serviceClientId: process.env.ENTRA_SERVICE_CLIENT_ID,
    serviceClientSecret: svcSecret,
  },
  relayIntervalMs: Number(process.env.RELAY_INTERVAL_MS) || 2000,
  blob: {
    connectionString: blobConn,
    container: process.env.INVOICE_CONTAINER || 'invoices',
  },
};