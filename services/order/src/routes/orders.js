import { Router } from 'express';
import { z } from 'zod';
import { createOrder, getOrder } from '../services/orderService.js';
import { AppError } from '../errors.js';

const router = Router();

const createSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(100),
});

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

router.post('/', wrap(async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  const order = await createOrder(parsed.data);
  res.status(201).json(order);
}));

router.get('/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'INVALID_ID', 'Order id must be an integer');
  res.json(await getOrder(id));
}));

export default router;

implement try-catch here also