import test from 'node:test';
import assert from 'node:assert/strict';

const ORDER = process.env.ORDER_URL || 'http://localhost:8080';
const INV = process.env.INVENTORY_URL || 'http://localhost:8082';
const TOKEN_URL = 'http://localhost:4577/00000000-0000-0000-0000-000000000002/oauth2/v2.0/token';

async function token(clientId, secret) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret, scope: 'api://cloudorder/.default' }),
  });
  return (await res.json()).access_token;
}
const CUSTOMER = await token('aaaaaaaa-1111-1111-1111-111111111111', 'customer-dev-secret');
const SERVICE = await token('aaaaaaaa-3333-3333-3333-333333333333', 'order-service-dev-secret');

const json = { 'Content-Type': 'application/json', Authorization: `Bearer ${CUSTOMER}` };
const svcJson = { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE}` };
const authH = { Authorization: `Bearer ${CUSTOMER}` };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function placeOrder(productId, quantity) {
  const res = await fetch(`${ORDER}/orders`, { method: 'POST', headers: json, body: JSON.stringify({ productId, quantity }) });
  return { status: res.status, body: await res.json() };
}
async function getOrder(id) {
  return (await fetch(`${ORDER}/orders/${id}`, { headers: authH })).json();
}
async function stock(productId) {
  const products = await (await fetch(`${INV}/products`, { headers: authH })).json();
  return products.find((p) => p.id === productId).available;
}
async function waitFor(fn, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(1000);
  }
  throw new Error('timed out waiting');
}

test('happy path: confirmed, stock reduced, invoice ready and downloadable', { timeout: 60000 }, async () => {
  const before = await stock('mouse-301');
  const { status, body } = await placeOrder('mouse-301', 2);
  assert.equal(status, 201);
  assert.equal(body.status, 'Confirmed');
  assert.equal(Number(body.totalAmount), 1600);
  assert.equal(await stock('mouse-301'), before - 2);

  await waitFor(async () => (await getOrder(body.id)).invoiceStatus === 'Ready');
  const pdf = await fetch(`${ORDER}/orders/${body.id}/invoice`, { headers: authH });
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type'), /pdf/);
});

test('insufficient stock: rejected, stock unchanged, no invoice', async () => {
  const before = await stock('laptop-101');
  const { body } = await placeOrder('laptop-101', 100);
  assert.equal(body.status, 'Rejected');
  assert.equal(body.rejectReason, 'INSUFFICIENT_STOCK');
  assert.equal(body.invoiceStatus, 'NotRequested');
  assert.equal(await stock('laptop-101'), before);
});

test('unknown product is rejected', async () => {
  const { body } = await placeOrder('nope-000', 1);
  assert.equal(body.status, 'Rejected');
  assert.equal(body.rejectReason, 'PRODUCT_NOT_FOUND');
});

test('invalid input returns 400', async () => {
  const { status } = await placeOrder('mouse-301', 0);
  assert.equal(status, 400);
});

test('reserve is idempotent; release is idempotent', async () => {
  const id = `test-idem-${Date.now()}`;
  const body = JSON.stringify({ orderId: id, productId: 'mouse-301', quantity: 1 });
  const before = await stock('mouse-301');

  const r1 = await fetch(`${INV}/inventory/reserve`, { method: 'POST', headers: svcJson, body });
  const r2 = await fetch(`${INV}/inventory/reserve`, { method: 'POST', headers: svcJson, body });
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(await stock('mouse-301'), before - 1);

  const rel = JSON.stringify({ orderId: id });
  await fetch(`${INV}/inventory/release`, { method: 'POST', headers: svcJson, body: rel });
  await fetch(`${INV}/inventory/release`, { method: 'POST', headers: svcJson, body: rel });
  assert.equal(await stock('mouse-301'), before);
});

test('concurrent orders never oversell: stock drop equals confirmed quantity', { timeout: 60000 }, async () => {
  const before = await stock('mouse-301');
  const results = await Promise.all(Array.from({ length: 10 }, () => placeOrder('mouse-301', 1)));
  const confirmed = results.filter((r) => r.status === 201 && r.body.status === 'Confirmed').length;
  const odd = results.filter((r) => r.status !== 201 || !['Confirmed', 'Rejected'].includes(r.body.status));
  assert.equal(odd.length, 0, `unexpected responses: ${JSON.stringify(odd)}`);
  const after = await stock('mouse-301');
  assert.ok(after >= 0);
  assert.equal(before - after, confirmed);
});

test('duplicate Event Grid delivery is harmless', async () => {
  const { body } = await placeOrder('mouse-301', 1);
  const evt = JSON.stringify([{ id: `dup-${Date.now()}`, eventType: 'InvoiceGenerated', subject: `orders/${body.id}`, data: { orderId: body.id } }]);
  const a = await fetch(`${ORDER}/events/invoice`, { method: 'POST', headers: json, body: evt });
  const b = await fetch(`${ORDER}/events/invoice`, { method: 'POST', headers: json, body: evt });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal((await getOrder(body.id)).invoiceStatus, 'Ready');
});

test('auth: no token is rejected, customer cannot call Inventory reserve', async () => {
  const noToken = await fetch(`${ORDER}/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noToken.status, 401);
  const wrongRole = await fetch(`${INV}/inventory/reserve`, { method: 'POST', headers: json, body: JSON.stringify({ orderId: 'x', productId: 'mouse-301', quantity: 1 }) });
  assert.equal(wrongRole.status, 403);
});