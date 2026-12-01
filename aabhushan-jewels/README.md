# Aabhushan Jewels

Front-end for a jewellery shop in Rajkot (college project).

- Single-file site: `index.html` (HTML + CSS + JS, product photos embedded)
- Live price breakup driven by an editable "Aaj no bhav" gold/silver rate
- Shop by occasion, saved pieces, bag, checkout form, WhatsApp ordering
- Node.js backend with SQLite: products, daily rates and orders
- Bag and saved pieces are kept in `localStorage`

All products, prices, rates and shop details are sample data. Online payment is a demo only.

## Run locally
Needs Node.js 22.13 or newer. No `npm install` (no dependencies).

    ADMIN_KEY=your-secret npm start

Windows PowerShell:

    $env:ADMIN_KEY="your-secret"; npm start

Open http://localhost:3000. The database `shop.db` is created on first run.

## API
| Method | Route | Admin key | Use |
|---|---|---|---|
| GET | `/api/products` | no | product list |
| GET | `/api/rates` | no | current rates |
| PUT | `/api/rates` | yes | update rates, e.g. `{"g22":7000}` |
| POST | `/api/orders` | no | place an order |
| GET | `/api/orders` | yes | all orders |
| PATCH | `/api/orders/:id` | yes | status: new, confirmed, shipped, delivered, cancelled |

Admin routes take the `x-admin-key` header:

    curl -H "x-admin-key: your-secret" http://localhost:3000/api/orders

`products.json` only seeds new products; editing it does not change rows already in `shop.db`.
