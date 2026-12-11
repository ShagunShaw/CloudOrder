import pino from 'pino';
import { prisma } from '../db/prisma.js';
import { config } from '../config.js';
import { getSender, resetSender } from '../messaging/serviceBus.js';

const log = pino();
const BATCH_SIZE = 10;

let timer = null;
let running = false;
let stopped = false;

async function publishBatch() {
  const rows = await prisma.outboxMessage.findMany({
    where: { publishedAt: null },
    orderBy: { id: 'asc' },
    take: BATCH_SIZE,
  });

  for (const row of rows) {
    try {
      await getSender().sendMessages({
        messageId: `order-confirmed-${row.orderId}`,
        contentType: 'application/json',
        subject: row.type,
        body: JSON.parse(row.payload),
        applicationProperties: { orderId: String(row.orderId) },
      });
      await prisma.outboxMessage.update({
        where: { id: row.id },
        data: { publishedAt: new Date() },
      });
      log.info({ orderId: row.orderId }, 'outbox message published');
    } catch (err) {
      log.error({ err, orderId: row.orderId }, 'publish failed, will retry');
      await resetSender();
      break;
    }
  }
}

async function tick() {
  if (running || stopped) return;
  running = true;
  try {
    await publishBatch();
  } catch (err) {
    log.error({ err }, 'outbox relay tick failed');
  } finally {
    running = false;
  }
}

export function startOutboxRelay() {
  log.info('outbox relay started');
  timer = setInterval(tick, config.relayIntervalMs);
}

export function stopOutboxRelay() {
  stopped = true;
  if (timer) clearInterval(timer);
}