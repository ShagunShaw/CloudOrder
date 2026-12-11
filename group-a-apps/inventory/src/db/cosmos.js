import { CosmosClient } from '@azure/cosmos';
import { config } from '../config.js';
import { log } from '../logger.js';

const client = new CosmosClient({
  endpoint: config.cosmos.endpoint,
  key: config.cosmos.key,
  connectionPolicy: { enableEndpointDiscovery: false },
});

let container = null;

export function getContainer() {
  if (!container) throw new Error('Cosmos not initialised');
  return container;
}

const SEED = [
  { id: 'laptop-101', name: 'Laptop', price: 50000, available: 50 },
  { id: 'phone-201', name: 'Phone', price: 20000, available: 100 },
  { id: 'mouse-301', name: 'Mouse', price: 800, available: 200 },
];

export async function initCosmos() {
  try {
    const { database } = await client.databases.createIfNotExists({ id: config.cosmos.database });
    const { container: c } = await database.containers.createIfNotExists({
      id: config.cosmos.container,
      partitionKey: { paths: ['/productId'] },
    });
    container = c;

    for (const p of SEED) {
      try {
        await container.items.create({
          id: p.id,
          productId: p.id,
          type: 'product',
          name: p.name,
          price: p.price,
          currency: 'INR',
          available: p.available,
          reserved: 0,
        });
        log.info(`seeded ${p.id}`);
      } catch (err) {
        if (err.code !== 409) throw err;
      }
    }
  } catch (err) {
    log.error(err);
    throw err;
  }
}