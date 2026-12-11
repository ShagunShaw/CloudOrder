import 'dotenv/config';
import { getSecret } from './secrets.js';

const cosmosKey = await getSecret('cosmos-key');

export const config = {
  port: Number(process.env.PORT) || 8082,
  cosmos: {
    endpoint: process.env.COSMOS_ENDPOINT,
    key: cosmosKey,
    database: process.env.COSMOS_DB || 'inventorydb',
    container: process.env.COSMOS_CONTAINER || 'inventory',
  },
};