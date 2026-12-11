import { prisma } from '../db/prisma.js';
import { AppError } from '../errors.js';
import { reserveStock } from '../clients/inventoryClient.js';

const PENDING_GRACE_MS = 15000;
const UNAVAILABLE = ['INVENTORY_UNAVAILABLE', 'CIRCUIT_OPEN'];

async function reject(id, reason) {
  await prisma.order.updateMany({
    where: { id, status: 'Pending' },
    data: { status: 'Rejected', rejectReason: reason },
  });
  return prisma.order.findUnique({ where: { id } });
}

async function confirm(order, reservation) {
  const unitPrice = Number(reservation.unitPrice);
  const totalAmount = unitPrice * order.quantity;

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.order.updateMany({
      where: { id: order.id, status: 'Pending' },
      data: { status: 'Confirmed', unitPrice, totalAmount, invoiceStatus: 'Pending' },
    });
    if (count === 1) {
      await tx.outboxMessage.create({
        data: {
          orderId: order.id,
          type: 'OrderConfirmed',
          payload: JSON.stringify({
            type: 'OrderConfirmed',
            orderId: String(order.id),
            totalAmount,
            currency: 'INR',
          }),
        },
      });
    }
    return tx.order.findUnique({ where: { id: order.id } });
  });
}

async function resolve(order) {
  const result = await reserveStock({
    orderId: order.id,
    productId: order.productId,
    quantity: order.quantity,
  });
  if (!result.ok) return reject(order.id, result.reason);
  return confirm(order, result.reservation);
}

export async function createOrder({ productId, quantity }) {
  let order;
  try {
    order = await prisma.order.create({
      data: { productId, quantity, status: 'Pending', invoiceStatus: 'NotRequested' },
    });
    return await resolve(order);
  } catch (err) {
    if (err instanceof AppError) {
      if (UNAVAILABLE.includes(err.code) && order) {
        throw new AppError(503, err.code, `${err.message}. Order ${order.id} is Pending and will be retried automatically`);
      }
      throw err;
    }
    console.error(err);
    throw new AppError(500, 'ORDER_CREATE_FAILED', 'Could not create order');
  }
}

export async function reconcilePending() {
  const cutoff = new Date(Date.now() - PENDING_GRACE_MS);
  const stuck = await prisma.order.findMany({
    where: { status: 'Pending', createdAt: { lt: cutoff } },
    orderBy: { id: 'asc' },
    take: 10,
  });
  for (const order of stuck) {
    try {
      await resolve(order);
      console.log(`reconciled order ${order.id}`);
    } catch (err) {
      console.error(`reconcile order ${order.id} failed: ${err.message}`);
      break; // dependency still down, stop hammering it
    }
  }
}

export async function getOrder(id) {
  try {
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${id} not found`);
    return order;
  } catch (err) {
    if (err instanceof AppError) throw err;
    console.error(err);
    throw new AppError(500, 'ORDER_READ_FAILED', 'Could not read order');
  }
}