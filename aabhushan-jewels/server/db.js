// SQLite database using Node's built-in driver (node:sqlite, Node 22.13+).
// No native modules to compile, so `npm install` works the same on Windows.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openDb(file = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'aabhushan.db')) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS rates (
      key        TEXT PRIMARY KEY,           -- g22 | g18 | ag
      label      TEXT NOT NULL,
      per_gram   INTEGER NOT NULL CHECK (per_gram > 0),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS rate_history (
      id         INTEGER PRIMARY KEY,
      key        TEXT NOT NULL REFERENCES rates(key),
      per_gram   INTEGER NOT NULL,
      changed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS products (
      id          INTEGER PRIMARY KEY,
      name        TEXT NOT NULL,
      metal       TEXT NOT NULL,             -- Gold | Diamond | Silver | Rose gold
      rate_key    TEXT NOT NULL REFERENCES rates(key),
      purity      TEXT NOT NULL,             -- 22K | 18K | 92.5
      weight_g    REAL NOT NULL CHECK (weight_g > 0),
      stone_price INTEGER NOT NULL DEFAULT 0,
      making_pct  REAL NOT NULL DEFAULT 0,
      occasions   TEXT NOT NULL DEFAULT '',  -- comma separated: Lagna,Dhanteras
      note        TEXT NOT NULL DEFAULT '',
      image       TEXT NOT NULL DEFAULT '',
      active      INTEGER NOT NULL DEFAULT 1,
      sort        INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS orders (
      id         INTEGER PRIMARY KEY,
      code       TEXT NOT NULL UNIQUE,       -- AJ12345
      name       TEXT NOT NULL,
      phone      TEXT NOT NULL,
      address    TEXT NOT NULL,
      gift_note  TEXT,
      payment    TEXT NOT NULL CHECK (payment IN ('cod','upi')),
      subtotal   INTEGER NOT NULL,
      delivery   INTEGER NOT NULL,
      total      INTEGER NOT NULL,
      rates_json TEXT NOT NULL,              -- rates used, so old bills stay correct
      status     TEXT NOT NULL DEFAULT 'placed'
                 CHECK (status IN ('placed','confirmed','shipped','delivered','cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS order_items (
      id           INTEGER PRIMARY KEY,
      order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id   INTEGER NOT NULL REFERENCES products(id),
      name         TEXT NOT NULL,
      qty          INTEGER NOT NULL CHECK (qty > 0),
      unit_price   INTEGER NOT NULL,
      breakup_json TEXT NOT NULL
    );
  `);
  seed(db);
  return db;
}

// Sample data copied from the original front-end (first run only).
function seed(db) {
  if (db.prepare('SELECT COUNT(*) AS n FROM rates').get().n === 0) {
    const ins = db.prepare('INSERT INTO rates (key, label, per_gram) VALUES (?, ?, ?)');
    ins.run('g22', '22K gold', 6850);
    ins.run('g18', '18K gold', 5600);
    ins.run('ag', 'Silver', 95);
  }
  if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n === 0) {
    const P = [
      ['Temple Ring', 'Gold', 'g22', '22K', 4.2, 0, 14, 'Lagna,Dhanteras', 'Lakshmi motif, carved by hand.'],
      ['Solitaire Ring', 'Diamond', 'g18', '18K', 3.1, 32000, 12, 'Bhet,Lagna', 'One stone, a slim band, nothing extra.'],
      ['Silver Band Ring', 'Silver', 'ag', '92.5', 5.5, 0, 25, 'Roz na,Bhet', 'Plain and comfortable, for every day.'],
      ['Rani Haar', 'Gold', 'g22', '22K', 28, 4000, 12, 'Lagna', 'Five layers of kundan with pearl drops.'],
      ['Pearl Chain', 'Silver', 'ag', '92.5', 14, 800, 28, 'Roz na,Bhet', 'Light enough to forget you have it on.'],
      ['Heart Pendant', 'Rose gold', 'g18', '18K', 3.8, 3500, 15, 'Bhet,Roz na', 'Tiny diamonds along one edge.'],
      ['Jhumka Earrings', 'Gold', 'g22', '22K', 8.6, 900, 14, 'Lagna,Dhanteras', 'Temple domes with pearl drops.'],
      ['Diamond Studs', 'Diamond', 'g18', '18K', 2.2, 28000, 12, 'Bhet,Roz na', 'Four-prong, sits close to the ear.'],
      ['Silver Hoops', 'Silver', 'ag', '92.5', 6, 0, 25, 'Roz na', 'Medium hoops that go with everything.'],
      ['Kada Bangle', 'Gold', 'g22', '22K', 22, 0, 10, 'Lagna,Dhanteras', 'Engraved band with a solid hand-feel.'],
      ['Rose Gold Bangle', 'Rose gold', 'g18', '18K', 12, 0, 13, 'Bhet,Roz na', 'Diamond-cut texture that catches light.'],
      ['Oxidised Bangle Set', 'Silver', 'ag', '92.5', 30, 0, 30, 'Roz na,Dhanteras', 'A stack of antique-finish silver bangles.'],
    ];
    const ins = db.prepare(`INSERT INTO products
      (name, metal, rate_key, purity, weight_g, stone_price, making_pct, occasions, note, image, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    P.forEach((p, i) => ins.run(...p, `/images/p${i}.jpg`, i));
  }
}

module.exports = { openDb };
