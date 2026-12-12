import { spec } from '../group-a-apps/order/src/openapi.js';

const BASE = 'http://localhost:4577';
const SUB = '00000000-0000-0000-0000-000000000000';
const RG = 'cloudorder-rg';
const SVC = 'cloudorder-apim';
const V = 'api-version=2022-08-01';
const arm = `${BASE}/subscriptions/${SUB}/resourceGroups/${RG}/providers/Microsoft.ApiManagement/service/${SVC}`;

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
  // The Event Grid webhook stays internal; only customer-facing routes go public.
  const publicSpec = structuredClone(spec);
  delete publicSpec.paths['/events/invoice'];

  await call('PUT', `${BASE}/subscriptions/${SUB}/resourcegroups/${RG}?api-version=2021-04-01`, { location: 'westus2' });

  await call('PUT', `${arm}?${V}`, {
    location: 'westus2',
    sku: { name: 'Developer', capacity: 1 },
    properties: { publisherEmail: 'admin@cloudorder.local', publisherName: 'CloudOrder' },
  });

  await call('PUT', `${arm}/apis/order-api?${V}`, {
    properties: {
      displayName: 'Order API',
      path: 'shop',
      protocols: ['http', 'https'],
      serviceUrl: 'http://nginx:9000',
      subscriptionRequired: true,
      format: 'openapi+json',
      value: JSON.stringify(publicSpec),
    },
  });

  await call('PUT', `${arm}/products/cloudorder-product?${V}`, {
    properties: { displayName: 'CloudOrder', state: 'published', subscriptionRequired: true },
  });
  await call('PUT', `${arm}/products/cloudorder-product/apis/order-api?${V}`, {});

  const sub = await call('PUT', `${arm}/subscriptions/demo-client?${V}`, {
    properties: {
      displayName: 'Demo client',
      scope: `${arm.replace(BASE, '')}/products/cloudorder-product`,
      state: 'active',
    },
  });

  let key = sub.properties?.primaryKey || sub.primaryKey;
  if (!key) {
    const fetched = await call('GET', `${arm}/subscriptions/demo-client?${V}`);
    key = fetched.properties?.primaryKey || fetched.primaryKey;
  }

  console.log('\nSUBSCRIPTION KEY:', key);
  if (!key) console.log('Full subscription payload:', JSON.stringify(sub, null, 2));
} catch (err) {
  console.error(err);
  process.exit(1);
}
