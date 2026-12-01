const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, "shop.db"));

db.exec(`
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, name TEXT, metal TEXT, k TEXT, pur TEXT,
  wt REAL, st INTEGER, mk REAL, occ TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS rates(k TEXT PRIMARY KEY, price REAL NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, name TEXT, phone TEXT, address TEXT, gift_note TEXT,
  payment TEXT, items TEXT, total INTEGER, status TEXT DEFAULT 'new', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);

// Seed sample data (existing rows are left alone)
const seedP = db.prepare("INSERT OR IGNORE INTO products VALUES(?,?,?,?,?,?,?,?,?,?)");
require("./products.json").forEach((p, i) => seedP.run(i, ...p));
const seedR = db.prepare("INSERT OR IGNORE INTO rates(k,price) VALUES(?,?)");
Object.entries({ g22: 6850, g18: 5600, ag: 95 }).forEach(r => seedR.run(...r));

const getRates = () => Object.fromEntries(db.prepare("SELECT k,price FROM rates").all().map(r => [r.k, r.price]));
const getProducts = () => db.prepare("SELECT * FROM products ORDER BY id").all().map(p => ({ ...p, occ: p.occ.split(",") }));

// Same formula as the frontend. The server's total is the one that gets saved.
function price(p, R) {
  const m = Math.round(p.wt * R[p.k]), k = Math.round(m * p.mk / 100), g = Math.round((m + k + p.st) * 0.03);
  return m + k + p.st + g;
}

class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = "";
    req.on("data", c => { s += c; if (s.length > 20000) { reject(new HttpError(413, "Request too large")); req.destroy(); } });
    req.on("end", () => {
      try {
        const b = JSON.parse(s);
        if (!b || typeof b !== "object" || Array.isArray(b)) throw 0;
        resolve(b);
      } catch { reject(new HttpError(400, "Invalid JSON")); }
    });
    req.on("error", reject);
  });
}

function requireAdmin(req) {
  const hash = s => crypto.createHash("sha256").update(s).digest();
  const given = String(req.headers["x-admin-key"] || "");
  if (!ADMIN_KEY || !crypto.timingSafeEqual(hash(given), hash(ADMIN_KEY))) throw new HttpError(401, "Admin key is wrong or not set");
}

const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function createOrder(b) {
  const name = text(b.name, 80), phone = text(b.phone, 10), address = text(b.address, 400);
  if (!name || !address || !/^[0-9]{10}$/.test(phone)) throw new HttpError(400, "Name, 10-digit mobile and address are required");
  if (!["cod", "online-demo"].includes(b.payment)) throw new HttpError(400, "Invalid payment method");
  const entries = Object.entries(b.items && typeof b.items === "object" ? b.items : {});
  if (!entries.length) throw new HttpError(400, "Bag is empty");

  const byId = new Map(getProducts().map(p => [String(p.id), p])), R = getRates();
  const items = entries.map(([id, qty]) => {
    const p = byId.get(id);
    if (!p || !Number.isInteger(qty) || qty < 1 || qty > 20) throw new HttpError(400, "Invalid item or quantity");
    return { id: p.id, name: p.name, qty, unitPrice: price(p, R) };
  });
  const total = items.reduce((a, i) => a + i.qty * i.unitPrice, 0);
  const id = "AJ" + crypto.randomBytes(4).toString("hex").toUpperCase();
  db.prepare("INSERT INTO orders(id,name,phone,address,gift_note,payment,items,total) VALUES(?,?,?,?,?,?,?,?)")
    .run(id, name, phone, address, text(b.giftNote, 300), b.payment, JSON.stringify(items), total);
  return { id, total };
}

async function api(req, url) {
  const route = req.method + " " + url.pathname;
  if (route === "GET /api/products") return [200, getProducts()];
  if (route === "GET /api/rates") return [200, getRates()];
  if (route === "PUT /api/rates") {
    requireAdmin(req);
    const entries = Object.entries(await readBody(req)), known = getRates();
    if (!entries.length || entries.some(([k, v]) => !(k in known) || !Number.isFinite(v) || v <= 0))
      throw new HttpError(400, "Send positive numbers for g22, g18 or ag");
    const up = db.prepare("UPDATE rates SET price=?, updated_at=CURRENT_TIMESTAMP WHERE k=?");
    entries.forEach(([k, v]) => up.run(v, k));
    return [200, getRates()];
  }
  if (route === "POST /api/orders") return [201, createOrder(await readBody(req))];
  if (route === "GET /api/orders") {
    requireAdmin(req);
    return [200, db.prepare("SELECT * FROM orders ORDER BY rowid DESC").all().map(o => ({ ...o, items: JSON.parse(o.items) }))];
  }
  const m = url.pathname.match(/^\/api\/orders\/(AJ[0-9A-F]{8})$/);
  if (m && req.method === "PATCH") {
    requireAdmin(req);
    const { status } = await readBody(req);
    if (!["new", "confirmed", "shipped", "delivered", "cancelled"].includes(status)) throw new HttpError(400, "Invalid status");
    if (!db.prepare("UPDATE orders SET status=? WHERE id=?").run(status, m[1]).changes) throw new HttpError(404, "Order not found");
    return [200, { id: m[1], status }];
  }
  throw new HttpError(404, "Not found");
}

http.createServer(async (req, res) => {
  const send = (code, body, type = "application/json") => {
    res.writeHead(code, { "Content-Type": type + "; charset=utf-8" });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
  };
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/")) return send(...await api(req, url));
    // Only index.html is served, so the database and source stay private
    if (req.method === "GET" && ["/", "/index.html"].includes(url.pathname))
      return send(200, fs.readFileSync(path.join(__dirname, "index.html")), "text/html");
    send(404, { error: "Not found" });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    send(e instanceof HttpError ? e.code : 500, { error: e instanceof HttpError ? e.message : "Server error" });
  }
}).listen(PORT, () => console.log(`Aabhushan Jewels: http://localhost:${PORT}` + (ADMIN_KEY ? "" : "  (ADMIN_KEY not set: admin routes are off)")));
