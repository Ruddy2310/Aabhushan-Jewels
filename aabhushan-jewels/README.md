# Aabhushan Jewels

Jewellery shop in Rajkot (college project): website + backend.

- Backend: Node.js + Express + SQLite (built-in `node:sqlite`, no native build)
- Products, daily gold/silver rates (Aaj no bhav) and orders live in the database
- Prices are calculated on the server; the browser only sends product ids and quantities
- Admin page at `/admin`: edit rates, see/update orders, edit/add/hide products

## Run (needs Node 22.13 or newer)
```
cd aabhushan-jewels
npm install
copy .env.example .env      (Mac/Linux: cp .env.example .env)
# open .env and change ADMIN_TOKEN to your own long password
npm start
```
Site: http://localhost:3000  ·  Admin: http://localhost:3000/admin

## Test
`npm test`

## API
Public: `GET /api/products`, `GET /api/rates`, `POST /api/orders`, `GET /api/orders/:code?phone=...`
Admin (header `Authorization: Bearer <ADMIN_TOKEN>`): `PUT /api/admin/rates`, `GET /api/admin/orders`, `PATCH /api/admin/orders/:code`, `GET/POST/PATCH/DELETE /api/admin/products`

All products, prices, rates and shop details are sample data.
