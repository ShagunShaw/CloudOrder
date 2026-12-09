import { config } from '../config.js';
import { AppError } from '../errors.js';

export async function reserveStock({ orderId, productId, quantity }) {
  try {
    const res = await fetch(`${config.inventoryUrl}/inventory/reserve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: String(orderId), productId, quantity }),
      signal: AbortSignal.timeout(config.inventoryTimeoutMs),
    });
    const body = await res.json().catch(() => ({}));

    if (res.ok) return { ok: true, reservation: body };
    if (res.status === 409 || res.status === 404) {
      return { ok: false, reason: body?.error?.code || 'REJECTED' };
    }
    throw new AppError(503, 'INVENTORY_UNAVAILABLE', 'Inventory service failed');
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(503, 'INVENTORY_UNAVAILABLE', 'Inventory service unreachable');
  }
}