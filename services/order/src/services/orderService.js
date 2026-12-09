import { prisma } from '../db/prisma.js';
import { AppError } from '../errors.js';

export async function createOrder({ productId, quantity }) {
  return prisma.order.create({
    data: { productId, quantity, status: 'Pending', invoiceStatus: 'NotRequested' },
  });
}

export async function getOrder(id) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', `Order ${id} not found`);
  return order;
}

implement try-catch here