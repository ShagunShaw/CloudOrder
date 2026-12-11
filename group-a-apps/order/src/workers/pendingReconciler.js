import pino from 'pino';
import { reconcilePending } from '../services/orderService.js';

const log = pino();
let timer = null;
let running = false;

async function tick() {
  if (running) return;
  running = true;
  try {
    await reconcilePending();
  } catch (err) {
    log.error({ err }, 'reconcile tick failed');
  } finally {
    running = false;
  }
}

export function startPendingReconciler() {
  timer = setInterval(tick, 10000);
  log.info('pending reconciler started');
}

export function stopPendingReconciler() {
  if (timer) clearInterval(timer);
}