const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../server/db');
const { createApp } = require('../server/app');

let server, base;
const TOKEN = 'test-token';
const auth = { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' };
const json = { 'content-type': 'application/json' };
const order = (over = {}) => ({
  name: 'Rudra Patel', phone: '9876543210', address: 'Kalawad Road, Rajkot 360005', payment: 'cod',
  items: [{ productId: 1, qty: 1 }], ...over,
});

before(async () => {
  server = createApp(openDb(':memory:'), { adminToken: TOKEN }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('lists seeded products with server-side prices', async () => {
  const list = await (await fetch(base + '/api/products')).json();
  assert.equal(list.length, 12);
  const ring = list.find(p => p.name === 'Temple Ring');
  // 4.2g × 6850 = 28770; making 14% = 4028; GST 3% of 32798 = 984
  assert.deepEqual([ring.breakup.metal, ring.breakup.making, ring.breakup.gst, ring.price], [28770, 4028, 984, 33782]);
});

test('places an order and ignores any price sent by the client', async () => {
  const res = await fetch(base + '/api/orders', { method: 'POST', headers: json, body: JSON.stringify(order({ total: 1 })) });
  assert.equal(res.status, 201);
  const o = await res.json();
  assert.match(o.code, /^AJ\d{5}$/);
  assert.equal(o.subtotal, 33782);
  assert.equal(o.delivery, 0); // above ₹25,000
  const track = await (await fetch(`${base}/api/orders/${o.code}?phone=9876543210`)).json();
  assert.equal(track.status, 'placed');
  assert.equal((await fetch(`${base}/api/orders/${o.code}?phone=9999999999`)).status, 404);
});

test('adds delivery fee below the free-delivery limit', async () => {
  const o = await (await fetch(base + '/api/orders', { method: 'POST', headers: json, body: JSON.stringify(order({ items: [{ productId: 3, qty: 1 }] })) })).json();
  assert.equal(o.delivery, 250);
  assert.equal(o.total, o.subtotal + 250);
});

test('rejects bad orders', async () => {
  for (const bad of [{ phone: '12345' }, { address: 'Rajkot' }, { items: [] }, { items: [{ productId: 999, qty: 1 }] }, { items: [{ productId: 1, qty: 50 }] }, { payment: 'bitcoin' }]) {
    const res = await fetch(base + '/api/orders', { method: 'POST', headers: json, body: JSON.stringify(order(bad)) });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
});

test('admin routes need the token', async () => {
  assert.equal((await fetch(base + '/api/admin/orders')).status, 401);
  assert.equal((await fetch(base + '/api/admin/orders', { headers: { authorization: 'Bearer nope' } })).status, 401);
});

test('admin updates rates and prices follow', async () => {
  const res = await fetch(base + '/api/admin/rates', { method: 'PUT', headers: auth, body: JSON.stringify({ g22: 7000 }) });
  assert.equal(res.status, 200);
  const ring = await (await fetch(base + '/api/products/1')).json();
  assert.equal(ring.breakup.metal, 29400);
  const hist = await (await fetch(base + '/api/admin/rates/history', { headers: auth })).json();
  assert.equal(hist[0].perGram, 7000);
  assert.equal((await fetch(base + '/api/admin/rates', { method: 'PUT', headers: auth, body: JSON.stringify({ g22: -5 }) })).status, 400);
});

test('admin sees and updates orders', async () => {
  const list = await (await fetch(base + '/api/admin/orders', { headers: auth })).json();
  assert.ok(list.length >= 2);
  assert.equal(list[0].phone, '9876543210');
  const up = await fetch(`${base}/api/admin/orders/${list[0].code}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ status: 'shipped' }) });
  assert.equal((await up.json()).status, 'shipped');
});

test('admin adds, edits and hides a product', async () => {
  const created = await (await fetch(base + '/api/admin/products', { method: 'POST', headers: auth,
    body: JSON.stringify({ name: 'Mangalsutra', metal: 'Gold', rateKey: 'g22', purity: '22K', weight: 10, makingPct: 12, occasions: ['Lagna'] }) })).json();
  assert.ok(created.id);
  const edited = await (await fetch(`${base}/api/admin/products/${created.id}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ weight: 12 }) })).json();
  assert.equal(edited.weight, 12);
  assert.equal((await fetch(`${base}/api/admin/products/${created.id}`, { method: 'DELETE', headers: auth })).status, 204);
  assert.equal((await fetch(`${base}/api/products/${created.id}`)).status, 404);
  assert.equal((await fetch(base + '/api/admin/products', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'X' }) })).status, 400);
});
