import express from 'express';
import pino from 'pino';
import { config } from './config.js';
import { prisma } from './db/prisma.js';
import ordersRouter from './routes/orders.js';
import { startOutboxRelay, stopOutboxRelay } from './workers/outboxRelay.js';
import { closeServiceBus } from './messaging/serviceBus.js';
import { startPendingReconciler, stopPendingReconciler } from './workers/pendingReconciler.js';
import { requireRole } from './auth.js';
import eventsRouter from './routes/events.js';
import swaggerUi from 'swagger-ui-express';
import { spec } from './openapi.js';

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

app.use((req, res, next) => {
  res.setHeader('X-Instance', process.env.INSTANCE_ID || 'order-1');
  next();
});

app.use('/orders', requireRole('customer', 'admin'), ordersRouter);
app.use('/events', eventsRouter);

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

const server = app.listen(config.port, () => log.info(`order-service listening on ${config.port}`));
if (process.env.RUN_WORKERS !== 'false') {
  startOutboxRelay();
  startPendingReconciler();
}

async function shutdown() {
  try {
    stopOutboxRelay();
    stopPendingReconciler();
    await closeServiceBus();
    await prisma.$disconnect();
    server.close(() => process.exit(0));
  } catch (err) {
    log.error(err);
    process.exit(1);
  }
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);