const { openDb } = require('./db');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT || 3000);
const app = createApp(openDb());

if (!process.env.ADMIN_TOKEN) console.warn('⚠  ADMIN_TOKEN is not set — admin page and admin API are disabled. Add it to .env');

app.listen(PORT, () => {
  console.log(`Aabhushan Jewels running at http://localhost:${PORT}`);
  console.log(`Admin page:              http://localhost:${PORT}/admin`);
});
