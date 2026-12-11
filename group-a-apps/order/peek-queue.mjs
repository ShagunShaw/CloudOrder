import { ServiceBusClient } from '@azure/service-bus';

const conn = 'Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;';
const client = new ServiceBusClient(conn);
try {
  const receiver = client.createReceiver('confirmed-orders');
  const msgs = await receiver.peekMessages(10);
  console.log(msgs.map((m) => ({ id: m.messageId, body: m.body })));
  await receiver.close();
} catch (err) {
  console.error(err);
} finally {
  await client.close();
}