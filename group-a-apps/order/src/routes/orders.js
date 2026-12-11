import { Router } from 'express';
import { z } from 'zod';
import { createOrder, getOrder } from '../services/orderService.js';
import { downloadInvoice } from '../clients/blobClients.js';
import { AppError } from '../errors.js';

const router = Router();

const createSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(100),
});

router.post('/', async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    }
    const order = await createOrder(parsed.data);
    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw new AppError(400, 'INVALID_ID', 'Order id must be an integer');
    res.json(await getOrder(id));
  } catch (err) {
    next(err);
  }
});

router.get('/:id/invoice', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw new AppError(400, 'INVALID_ID', 'Order id must be an integer');
    const order = await getOrder(id);
    if (order.invoiceStatus !== 'Ready') {
      throw new AppError(409, 'INVOICE_NOT_READY', `Invoice status is ${order.invoiceStatus}`);
    }
    const stream = await downloadInvoice(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="invoice-${id}.pdf"`);
    stream.pipe(res);
  } catch (err) {
    next(err);
  }
});

export default router;