import 'dotenv/config';

export const config = {
  port: Number(process.env.PORT) || 8080,
  databaseUrl: process.env.DATABASE_URL,
  inventoryUrl: process.env.INVENTORY_URL,
  inventoryTimeoutMs: Number(process.env.INVENTORY_TIMEOUT_MS) || 3000,
};