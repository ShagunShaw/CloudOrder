import { ServiceBusClient } from '@azure/service-bus';

const conn =
  process.env.SERVICEBUS_CONNECTION_STRING ||
  'Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;';
const queue = 'confirmed-orders';
const [cmd, a, b] = process.argv.slice(2);

const client = new ServiceBusClient(conn);
try {
  if (cmd === 'poison') {
    const s = client.createSender(queue);
    await s.sendMessages({
      messageId: `poison-${Date.now()}`,
      body: { type: 'OrderConfirmed', orderId: '', totalAmount: 'abc' },
    });
    await s.close();
    console.log('poison message sent');
  } else if (cmd === 'replay') {
    const s = client.createSender(queue);
    await s.sendMessages({
      messageId: `order-confirmed-${a}`,
      body: { type: 'OrderConfirmed', orderId: String(a), totalAmount: Number(b), currency: 'INR' },
    });
    await s.close();
    console.log(`replayed OrderConfirmed for order ${a}`);
  } else if (cmd === 'dlq') {
    const r = client.createReceiver(queue, { subQueueType: 'deadLetter' });
    const msgs = await r.peekMessages(10);
    console.log(
      msgs.map((m) => ({
        id: m.messageId,
        deliveryCount: m.deliveryCount,
        reason: m.deadLetterReason,
        description: m.deadLetterErrorDescription,
        body: m.body,
      }))
    );
    await r.close();
  } else {
    console.log('usage: node sb-tools.mjs poison | replay <orderId> <totalAmount> | dlq');
  }
} catch (err) {
  console.error(err);
} finally {
  await client.close();
}