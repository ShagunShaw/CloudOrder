import { config } from '../config.js';
import { AppError } from '../errors.js';
import { getServiceToken } from './tokenClient.js';

const MAX_ATTEMPTS = 3;
const FAILURE_THRESHOLD = 5;
const OPEN_MS = 10000;

let failures = 0;
let openUntil = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function attempt({ orderId, productId, quantity }) {
  const token = await getServiceToken();
  const res = await fetch(`${config.inventoryUrl}/inventory/reserve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ orderId: String(orderId), productId, quantity }),
    signal: AbortSignal.timeout(config.inventoryTimeoutMs),
  });
  const body = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, reservation: body };

  const code = body?.error?.code;
  // Business answers: final, do not retry
  if ((res.status === 409 || res.status === 404) && code !== 'CONTENTION') {
    return { ok: false, reason: code || 'REJECTED' };
  }
  throw new Error(`transient failure: ${res.status} ${code || ''}`);
}

export async function reserveStock(payload) {
  if (Date.now() < openUntil) {
    throw new AppError(503, 'CIRCUIT_OPEN', 'Inventory circuit is open');
  }

  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    try {
      const result = await attempt(payload);
      failures = 0;
      return result;
    } catch (err) {
      if (i < MAX_ATTEMPTS) await sleep(200 * 2 ** (i - 1) + Math.random() * 100);
    }
  }

  failures++;
  if (failures >= FAILURE_THRESHOLD) openUntil = Date.now() + OPEN_MS;
  throw new AppError(503, 'INVENTORY_UNAVAILABLE', 'Inventory service unavailable');
}