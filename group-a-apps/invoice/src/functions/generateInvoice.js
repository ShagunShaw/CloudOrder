import { app } from '@azure/functions';
import { buildInvoicePdf } from '../pdf.js';
import { uploadInvoice } from '../blob.js';
import { publishInvoiceGenerated } from '../eventgrid.js';

app.serviceBusQueue('GenerateInvoice', {
  connection: 'ServiceBusConnection',
  queueName: 'confirmed-orders',
  handler: async (message, context) => {
    try {
      const msg = typeof message === 'string' ? JSON.parse(message) : message;
      if (msg.type !== 'OrderConfirmed') {
        context.warn(`Ignoring message type ${msg.type}`);
        return;
      }
      if (!msg.orderId || !Number.isFinite(Number(msg.totalAmount))) {
        throw new Error('Malformed OrderConfirmed message');
      }
      context.log(`Generating invoice for order ${msg.orderId}`);
      const pdf = await buildInvoicePdf(msg);
      const url = await uploadInvoice(msg.orderId, pdf);
      context.log(`Invoice uploaded: ${url}`);
      await publishInvoiceGenerated(msg.orderId, url);
      context.log(`InvoiceGenerated event published for order ${msg.orderId}`);
    } catch (err) {
      context.error('Invoice generation failed', err);
      throw err; // message returns to the queue and is retried
    }
  },
});
