import express from 'express';
import pino from 'pino';
import { config } from './config.js';
import { prisma } from './db/prisma.js';
import ordersRouter from './routes/orders.js';

const log = pino();
const app = express();
app.use(express.json());

app.get('/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'db_unavailable' });
  }
});

app.use('/orders', ordersRouter);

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

app.listen(config.port, () => log.info(`order-service listening on ${config.port}`));