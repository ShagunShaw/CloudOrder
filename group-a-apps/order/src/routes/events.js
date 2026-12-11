import { Router } from 'express';
import { prisma } from '../db/prisma.js';
import { AppError } from '../errors.js';

const router = Router();

router.post('/invoice', async (req, res, next) => {
  try {
    const events = Array.isArray(req.body) ? req.body : [req.body];

    for (const ev of events) {
      if (ev.eventType === 'Microsoft.EventGrid.SubscriptionValidationEvent') {
        return res.json({ validationResponse: ev.data.validationCode });
      }
    }

    for (const ev of events) {
      if (ev.eventType !== 'InvoiceGenerated') continue;
      const orderId = Number(ev.data?.orderId);
      if (!ev.id || !Number.isInteger(orderId)) {
        throw new AppError(400, 'BAD_EVENT', 'Event needs id and data.orderId');
      }
      try {
        await prisma.$transaction([
          prisma.processedEvent.create({ data: { eventId: String(ev.id) } }),
          prisma.order.update({ where: { id: orderId }, data: { invoiceStatus: 'Ready' } }),
        ]);
      } catch (err) {
        if (err.code === 'P2002') continue; // duplicate delivery, already applied
        throw err;
      }
    }
    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;