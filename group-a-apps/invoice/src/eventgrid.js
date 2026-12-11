import { getSecret } from './secrets.js';

export async function publishInvoiceGenerated(orderId, blobUrl) {
  const event = [{
    id: `invoice-generated-${orderId}`,
    eventType: 'InvoiceGenerated',
    subject: `orders/${orderId}`,
    eventTime: new Date().toISOString(),
    dataVersion: '1.0',
    data: { orderId: Number(orderId), blobUrl },
  }];

  const res = await fetch(process.env.EVENTGRID_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'aeg-sas-key': await getSecret('eventgrid-topic-key'),
    },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Event Grid publish failed: ${res.status} ${await res.text()}`);
  }
}