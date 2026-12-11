import { Router } from 'express';
import { z } from 'zod';
import { listProducts, reserve, release } from '../services/inventoryService.js';
import { requireRole } from '../auth.js';
import { AppError } from '../errors.js';

const router = Router();

const reserveSchema = z.object({
  orderId: z.coerce.string().min(1),
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(100),
});
const releaseSchema = z.object({ orderId: z.coerce.string().min(1) });

function parse(schema, body) {
  const r = schema.safeParse(body);
  if (!r.success) {
    throw new AppError(400, 'VALIDATION_ERROR', r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  return r.data;
}

router.get('/products', requireRole('customer', 'admin', 'service'), async (req, res, next) => {
  try {
    res.json(await listProducts());
  } catch (err) {
    next(err);
  }
});

router.post('/inventory/reserve', requireRole('service', 'admin'), async (req, res, next) => {
  try {
    res.json(await reserve(parse(reserveSchema, req.body)));
  } catch (err) {
    next(err);
  }
});

router.post('/inventory/release', requireRole('service', 'admin'), async (req, res, next) => {
  try {
    res.json(await release(parse(releaseSchema, req.body)));
  } catch (err) {
    next(err);
  }
});

export default router;