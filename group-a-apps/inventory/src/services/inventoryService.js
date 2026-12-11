import { getContainer } from '../db/cosmos.js';
import { AppError, toAppError } from '../errors.js';

const MAX_RETRIES = 15;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const resId = (orderId) => `res-${orderId}`;
const ifMatch = (etag) => ({ accessCondition: { type: 'IfMatch', condition: etag } });

export async function listProducts() {
  try {
    const { resources } = await getContainer()
      .items.query("SELECT c.id, c.name, c.price, c.currency, c.available FROM c WHERE c.type = 'product'")
      .fetchAll();
    return resources;
  } catch (err) {
    throw toAppError(err);
  }
}

export async function reserve({ orderId, productId, quantity }) {
  try {
    const c = getContainer();
    const id = resId(orderId);

    const { resource: existing } = await c.item(id, productId).read();
    if (existing?.status === 'Reserved') return existing;
    if (existing?.status === 'Released') throw new AppError(409, 'ALREADY_RELEASED', 'Reservation was released');
    if (existing?.status === 'Rejected') throw new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock');

    const { resource: first } = await c.item(productId, productId).read();
    if (!first) throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${productId} not found`);

    let reservation = existing;
    if (!reservation) {
      const { resource } = await c.items.create({
        id,
        productId,
        orderId: String(orderId),
        type: 'reservation',
        quantity,
        status: 'Pending',
      });
      reservation = resource;
    }

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const { resource: product } = await c.item(productId, productId).read();

      if (product.available < quantity) {
        await c.item(id, productId).replace({ ...reservation, status: 'Rejected' });
        throw new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock');
      }

      try {
        await c.item(productId, productId).replace(
          { ...product, available: product.available - quantity, reserved: product.reserved + quantity },
          ifMatch(product._etag)
        );
      } catch (err) {
        if (err.code === 412 && attempt < MAX_RETRIES) {
          await sleep(Math.random() * 40 * (attempt + 1));
          continue;
        }
        throw err;
      }

      const { resource: done } = await c.item(id, productId).replace({
        ...reservation,
        status: 'Reserved',
        unitPrice: product.price,
        currency: product.currency,
      });
      return done;
    }

    throw new AppError(409, 'CONTENTION', 'Too many concurrent updates, retry');
  } catch (err) {
    throw toAppError(err);
  }
}

export async function release({ orderId }) {
  try {
    const c = getContainer();
    const id = resId(orderId);

    const { resources } = await c.items
      .query({
        query: "SELECT * FROM c WHERE c.id = @id AND c.type = 'reservation'",
        parameters: [{ name: '@id', value: id }],
      })
      .fetchAll();
    const reservation = resources[0];
    if (!reservation) throw new AppError(404, 'RESERVATION_NOT_FOUND', `No reservation for order ${orderId}`);
    if (reservation.status === 'Released') return reservation;

    if (reservation.status === 'Reserved') {
      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        const { resource: product } = await c.item(reservation.productId, reservation.productId).read();
        try {
          await c.item(product.id, product.productId).replace(
            {
              ...product,
              available: product.available + reservation.quantity,
              reserved: product.reserved - reservation.quantity,
            },
            ifMatch(product._etag)
          );
          break;
        } catch (err) {
          if (err.code === 412 && attempt < MAX_RETRIES) {
            await sleep(Math.random() * 40 * (attempt + 1));
            continue;
          }
          throw err;
        }
      }
    }

    const { resource } = await c
      .item(reservation.id, reservation.productId)
      .replace({ ...reservation, status: 'Released' });
    return resource;
  } catch (err) {
    throw toAppError(err);
  }
}