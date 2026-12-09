import { prisma } from '../db/prisma.js';
import { AppError } from '../errors.js';
import { reserveStock } from '../clients/inventoryClient.js';

export async function createOrder({ productId, quantity }) {
  let order;
  try {
    order = await prisma.order.create({
      data: { productId, quantity, status: 'Pending', invoiceStatus: 'NotRequested' },
    });

    const result = await reserveStock({ orderId: order.id, productId, quantity });

    if (!result.ok) {
      return await prisma.order.update({
        where: { id: order.id },
        data: { status: 'Rejected', rejectReason: result.reason },
      });
    }

    const unitPrice = Number(result.reservation.unitPrice);
    const totalAmount = unitPrice * quantity;

    const [confirmed] = await prisma.$transaction([
      prisma.order.update({
        where: { id: order.id },
        data: { status: 'Confirmed', unitPrice, totalAmount, invoiceStatus: 'Pending' },
      }),
      prisma.outboxMessage.create({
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
      }),
    ]);
    return confirmed;
  } catch (err) {
    if (err instanceof AppError) {
      if (err.code === 'INVENTORY_UNAVAILABLE' && order) {
        throw new AppError(503, err.code, `${err.message}. Order ${order.id} left Pending`);
      }
      throw err;
    }
    console.error(err);
    throw new AppError(500, 'ORDER_CREATE_FAILED', 'Could not create order');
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
