// Price breakup — same formula the front-end used, now done on the server
// so customers can't change prices from the browser.
//   metal   = weight × today's rate
//   making  = metal × making %
//   stones  = fixed stone / pearl price
//   GST     = 3% on (metal + making + stones)

const GST_PCT = 3;
const FREE_DELIVERY_ABOVE = Number(process.env.FREE_DELIVERY_ABOVE || 25000);
const DELIVERY_FEE = Number(process.env.DELIVERY_FEE || 250);

function breakup(product, rates) {
  const rate = rates[product.rate_key];
  if (!rate) throw new Error(`No rate set for "${product.rate_key}"`);
  const metal = Math.round(product.weight_g * rate);
  const making = Math.round((metal * product.making_pct) / 100);
  const stones = product.stone_price;
  const gst = Math.round(((metal + making + stones) * GST_PCT) / 100);
  return { rate, metal, making, stones, gst, total: metal + making + stones + gst };
}

function deliveryFor(subtotal) {
  return subtotal >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_FEE;
}

module.exports = { breakup, deliveryFor, GST_PCT, FREE_DELIVERY_ABOVE, DELIVERY_FEE };
