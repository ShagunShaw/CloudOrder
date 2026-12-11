import express from 'express';
import { config } from './config.js';
import { log } from './logger.js';
import { initCosmos, getContainer } from './db/cosmos.js';
import inventoryRouter from './routes/inventory.js';
import swaggerUi from 'swagger-ui-express';
import { spec } from './openapi.js';

const app = express();
app.use(express.json());

app.get('/health', async (req, res) => {
  try {
    await getContainer().read();
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'db_unavailable' });
  }
});

app.use('/', inventoryRouter);

app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));

app.use((req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

app.use((err, req, res, next) => {
  if (err.status) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message } });
  }
  log.error(err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' } });
});

async function start() {
  for (let i = 1; i <= 20; i++) {
    try {
      await initCosmos();
      break;
    } catch (err) {
      if (i === 20) {
        log.error('Cosmos never became ready, exiting');
        process.exit(1);
      }
      log.warn(`Cosmos not ready (attempt ${i}), retrying in 3s`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  app.listen(config.port, () => log.info(`inventory-service listening on ${config.port}`));
}

start();