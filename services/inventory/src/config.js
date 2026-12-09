import 'dotenv/config';

export const config = {
  port: Number(process.env.PORT) || 8082,
  cosmos: {
    endpoint: process.env.COSMOS_ENDPOINT,
    key: process.env.COSMOS_KEY,
    database: process.env.COSMOS_DB || 'inventorydb',
    container: process.env.COSMOS_CONTAINER || 'inventory',
  },
};