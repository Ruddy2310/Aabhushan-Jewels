const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { breakup, deliveryFor, FREE_DELIVERY_ABOVE, DELIVERY_FEE } = require('./pricing');

const STATUSES = ['placed', 'confirmed', 'shipped', 'delivered', 'cancelled'];

function createApp(db, { adminToken = process.env.ADMIN_TOKEN } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));

  // ---------- helpers ----------
  const getRates = () =>
    Object.fromEntries(db.prepare('SELECT key, per_gram FROM rates').all().map(r => [r.key, r.per_gram]));

  const toProduct = (row, rates) => {
    const b = breakup(row, rates);
    return {
      id: row.id,
      name: row.name,
      metal: row.metal,
      rateKey: row.rate_key,
      purity: row.purity,
      weight: row.weight_g,
      stonePrice: row.stone_price,
      makingPct: row.making_pct,
      occasions: row.occasions ? row.occasions.split(',').map(s => s.trim()).filter(Boolean) : [],
      note: row.note,
      image: row.image,
      active: !!row.active,
      price: b.total,
      breakup: b,
    };
  };

  const fail = (res, status, error) => res.status(status).json({ error });

  function tx(fn) {
    db.exec('BEGIN');
    try { const out = fn(); db.exec('COMMIT'); return out; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  // Tiny in-memory rate limiter for public POSTs (good enough for one server).
  function limiter(max, windowMs) {
    const hits = new Map();
    return (req, res, next) => {
      const now = Date.now(), key = req.ip;
      const list = (hits.get(key) || []).filter(t => now - t < windowMs);
      if (list.length >= max) return fail(res, 429, 'Too many requests. Please try again in a few minutes.');
      list.push(now); hits.set(key, list); next();
    };
  }

  function requireAdmin(req, res, next) {
    if (!adminToken) return fail(res, 503, 'ADMIN_TOKEN is not set on the server');
    const given = Buffer.from((req.get('authorization') || '').replace(/^Bearer\s+/i, ''));
    const want = Buffer.from(adminToken);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return fail(res, 401, 'Wrong admin token');
    next();
  }

  // ---------- public API ----------
  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.get('/api/config', (req, res) => res.json({ freeDeliveryAbove: FREE_DELIVERY_ABOVE, deliveryFee: DELIVERY_FEE }));

  app.get('/api/rates', (req, res) => {
    res.json(db.prepare('SELECT key, label, per_gram AS perGram, updated_at AS updatedAt FROM rates').all());
  });

  app.get('/api/products', (req, res) => {
    const rates = getRates();
    const rows = db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY sort, id').all();
    res.json(rows.map(r => toProduct(r, rates)));
  });

  app.get('/api/products/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!row) return fail(res, 404, 'Product not found');
    res.json(toProduct(row, getRates()));
  });

  // Place an order. The client only sends product ids + quantities;
  // every price is recalculated here from today's rates.
  app.post('/api/orders', limiter(10, 10 * 60 * 1000), (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const phone = String(b.phone || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    const address = String(b.address || '').trim();
    const giftNote = b.giftNote ? String(b.giftNote).trim().slice(0, 200) : null;
    const payment = b.payment === 'upi' ? 'upi' : b.payment === 'cod' ? 'cod' : null;
    const items = Array.isArray(b.items) ? b.items : [];

    if (name.length < 2 || name.length > 80) return fail(res, 400, 'Please enter your full name');
    if (!/^[6-9]\d{9}$/.test(phone)) return fail(res, 400, 'Please enter a valid 10-digit mobile number');
    if (address.length < 10 || address.length > 500) return fail(res, 400, 'Please enter the full address with pincode');
    if (!/\b\d{6}\b/.test(address)) return fail(res, 400, 'Address must include a 6-digit pincode');
    if (!payment) return fail(res, 400, 'Choose a payment method');
    if (!items.length || items.length > 20) return fail(res, 400, 'Your bag is empty');

    const rates = getRates();
    const getProduct = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1');
    const lines = [];
    for (const it of items) {
      const qty = Number(it && it.qty);
      const row = getProduct.get(Number(it && it.productId));
      if (!row) return fail(res, 400, 'One of the pieces in your bag is no longer available');
      if (!Number.isInteger(qty) || qty < 1 || qty > 10) return fail(res, 400, 'Quantity must be between 1 and 10');
      const bk = breakup(row, rates);
      lines.push({ row, qty, bk });
    }
    const subtotal = lines.reduce((s, l) => s + l.bk.total * l.qty, 0);
    const delivery = deliveryFor(subtotal);
    const total = subtotal + delivery;

    const order = tx(() => {
      let code;
      const exists = db.prepare('SELECT 1 FROM orders WHERE code = ?');
      do { code = 'AJ' + crypto.randomInt(10000, 100000); } while (exists.get(code));
      const { lastInsertRowid: orderId } = db.prepare(`INSERT INTO orders
        (code, name, phone, address, gift_note, payment, subtotal, delivery, total, rates_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(code, name, phone, address, giftNote, payment, subtotal, delivery, total, JSON.stringify(rates));
      const insItem = db.prepare(`INSERT INTO order_items
        (order_id, product_id, name, qty, unit_price, breakup_json) VALUES (?, ?, ?, ?, ?, ?)`);
      for (const l of lines) insItem.run(orderId, l.row.id, l.row.name, l.qty, l.bk.total, JSON.stringify(l.bk));
      return { code, subtotal, delivery, total, status: 'placed' };
    });
    res.status(201).json(order);
  });

  // Customer order tracking: needs the order code AND the phone number used.
  app.get('/api/orders/:code', (req, res) => {
    const phone = String(req.query.phone || '').replace(/\D/g, '').slice(-10);
    const o = db.prepare('SELECT * FROM orders WHERE code = ? AND phone = ?').get(String(req.params.code).toUpperCase(), phone);
    if (!o) return fail(res, 404, 'No order found for that code and phone number');
    res.json(orderOut(o, false));
  });

  function orderOut(o, full) {
    const items = db.prepare('SELECT product_id AS productId, name, qty, unit_price AS unitPrice FROM order_items WHERE order_id = ?').all(o.id);
    const out = { code: o.code, status: o.status, createdAt: o.created_at, subtotal: o.subtotal, delivery: o.delivery, total: o.total, payment: o.payment, items };
    if (full) Object.assign(out, { name: o.name, phone: o.phone, address: o.address, giftNote: o.gift_note, rates: JSON.parse(o.rates_json) });
    return out;
  }

  // ---------- admin API (Authorization: Bearer <ADMIN_TOKEN>) ----------
  const admin = express.Router();
  admin.use(requireAdmin);

  admin.get('/check', (req, res) => res.json({ ok: true }));

  // Update today's rates: { "g22": 6900, "g18": 5650, "ag": 96 }
  admin.put('/rates', (req, res) => {
    const body = req.body || {};
    const known = new Set(Object.keys(getRates()));
    const changes = Object.entries(body).filter(([k]) => known.has(k));
    if (!changes.length) return fail(res, 400, 'Send at least one of: ' + [...known].join(', '));
    for (const [, v] of changes) if (!Number.isInteger(v) || v <= 0 || v > 1e6) return fail(res, 400, 'Rates must be whole rupees per gram');
    tx(() => {
      const up = db.prepare("UPDATE rates SET per_gram = ?, updated_at = datetime('now') WHERE key = ?");
      const hist = db.prepare('INSERT INTO rate_history (key, per_gram) VALUES (?, ?)');
      for (const [k, v] of changes) { up.run(v, k); hist.run(k, v); }
    });
    res.json(db.prepare('SELECT key, label, per_gram AS perGram, updated_at AS updatedAt FROM rates').all());
  });

  admin.get('/rates/history', (req, res) => {
    res.json(db.prepare('SELECT key, per_gram AS perGram, changed_at AS changedAt FROM rate_history ORDER BY id DESC LIMIT 100').all());
  });

  admin.get('/orders', (req, res) => {
    const st = req.query.status;
    const rows = STATUSES.includes(st)
      ? db.prepare('SELECT * FROM orders WHERE status = ? ORDER BY id DESC LIMIT 200').all(st)
      : db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 200').all();
    res.json(rows.map(o => orderOut(o, true)));
  });

  admin.patch('/orders/:code', (req, res) => {
    const status = req.body && req.body.status;
    if (!STATUSES.includes(status)) return fail(res, 400, 'Status must be one of: ' + STATUSES.join(', '));
    const r = db.prepare('UPDATE orders SET status = ? WHERE code = ?').run(status, req.params.code);
    if (!r.changes) return fail(res, 404, 'Order not found');
    res.json(orderOut(db.prepare('SELECT * FROM orders WHERE code = ?').get(req.params.code), true));
  });

  // Products: list (incl. hidden), add, edit, hide
  const PRODUCT_FIELDS = {
    name: ['name', v => typeof v === 'string' && v.trim().length > 1, v => v.trim()],
    metal: ['metal', v => typeof v === 'string' && v.trim().length > 1, v => v.trim()],
    rateKey: ['rate_key', v => Object.keys(getRates()).includes(v), v => v],
    purity: ['purity', v => typeof v === 'string' && v.length > 0, v => v],
    weight: ['weight_g', v => typeof v === 'number' && v > 0, v => v],
    stonePrice: ['stone_price', v => Number.isInteger(v) && v >= 0, v => v],
    makingPct: ['making_pct', v => typeof v === 'number' && v >= 0 && v <= 100, v => v],
    occasions: ['occasions', v => Array.isArray(v), v => v.join(',')],
    note: ['note', v => typeof v === 'string', v => v],
    image: ['image', v => typeof v === 'string', v => v],
    active: ['active', v => typeof v === 'boolean', v => (v ? 1 : 0)],
    sort: ['sort', v => Number.isInteger(v), v => v],
  };
  function pickProduct(body, requireAll) {
    const cols = {};
    for (const [k, [col, ok, conv]] of Object.entries(PRODUCT_FIELDS)) {
      if (body[k] === undefined) continue;
      if (!ok(body[k])) throw Object.assign(new Error(`Invalid value for "${k}"`), { status: 400 });
      cols[col] = conv(body[k]);
    }
    if (requireAll) for (const k of ['name', 'metal', 'rateKey', 'purity', 'weight'])
      if (cols[PRODUCT_FIELDS[k][0]] === undefined) throw Object.assign(new Error(`"${k}" is required`), { status: 400 });
    return cols;
  }

  admin.get('/products', (req, res) => {
    const rates = getRates();
    res.json(db.prepare('SELECT * FROM products ORDER BY sort, id').all().map(r => toProduct(r, rates)));
  });

  admin.post('/products', (req, res) => {
    const cols = pickProduct(req.body || {}, true);
    const keys = Object.keys(cols);
    const { lastInsertRowid } = db.prepare(`INSERT INTO products (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...Object.values(cols));
    res.status(201).json(toProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(lastInsertRowid), getRates()));
  });

  admin.patch('/products/:id', (req, res) => {
    const cols = pickProduct(req.body || {}, false);
    const keys = Object.keys(cols);
    if (!keys.length) return fail(res, 400, 'Nothing to update');
    const r = db.prepare(`UPDATE products SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(cols), Number(req.params.id));
    if (!r.changes) return fail(res, 404, 'Product not found');
    res.json(toProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.id)), getRates()));
  });

  // "Delete" hides the product so old orders still point to it.
  admin.delete('/products/:id', (req, res) => {
    const r = db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(Number(req.params.id));
    if (!r.changes) return fail(res, 404, 'Product not found');
    res.status(204).end();
  });

  app.use('/api/admin', admin);
  app.use('/api', (req, res) => fail(res, 404, 'Not found'));

  // ---------- static site ----------
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

  // ---------- errors ----------
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return fail(res, 400, 'Invalid JSON');
    if (err.status && err.status < 500) return fail(res, err.status, err.message);
    console.error(err);
    fail(res, 500, 'Something went wrong on our side');
  });

  return app;
}

module.exports = { createApp };
