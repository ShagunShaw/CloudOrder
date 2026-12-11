import { ServiceBusClient } from '@azure/service-bus';
import { config } from '../config.js';

let client = null;
let sender = null;

export function getSender() {
  if (!sender) {
    client = new ServiceBusClient(config.serviceBus.connectionString);
    sender = client.createSender(config.serviceBus.queue);
  }
  return sender;
}

export async function closeServiceBus() {
  try {
    await sender?.close();
    await client?.close();
  } catch (err) {
    console.error('Service Bus close failed', err);
  } finally {
    sender = null;
    client = null;
  }
}

export async function resetSender() {
  await closeServiceBus();
}