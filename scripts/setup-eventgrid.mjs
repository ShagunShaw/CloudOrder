const BASE = 'http://localhost:4577';
const SUB = '00000000-0000-0000-0000-000000000000';
const RG = 'cloudorder-rg';
const TOPIC = 'invoice-events';
// Floci runs in Docker, so it reaches your Windows-hosted Order API through host.docker.internal.
// On the VM / in Compose this becomes http://order:8080/events/invoice
const WEBHOOK = process.env.WEBHOOK_URL || 'http://host.docker.internal:8080/events/invoice';

const arm = `${BASE}/subscriptions/${SUB}/resourceGroups/${RG}/providers/Microsoft.EventGrid`;
const v = 'api-version=2022-06-15';

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  console.log(method, url.replace(BASE, ''), res.status);
  if (!res.ok) {
    console.error(text);
    process.exit(1);
  }
  return text ? JSON.parse(text) : {};
}

try {
  await call('PUT', `${BASE}/subscriptions/${SUB}/resourcegroups/${RG}?api-version=2021-04-01`, { location: 'westus2' });

  const topic = await call('PUT', `${arm}/topics/${TOPIC}?${v}`, { location: 'westus2' });
  console.log('topic endpoint reported:', topic.properties?.endpoint);

  const keys = await call('POST', `${arm}/topics/${TOPIC}/listKeys?${v}`);
  console.log('TOPIC KEY (put in local.settings.json):', keys.key1);

  await call('PUT', `${arm}/topics/${TOPIC}/providers/Microsoft.EventGrid/eventSubscriptions/order-callback?${v}`, {
    properties: {
      destination: { endpointType: 'WebHook', properties: { endpointUrl: WEBHOOK } },
      filter: { includedEventTypes: ['InvoiceGenerated'] },
    },
  });
  console.log('done');
} catch (err) {
  console.error(err);
  process.exit(1);
}