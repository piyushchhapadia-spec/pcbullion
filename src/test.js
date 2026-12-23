const assert = require('assert');
const { computePricing } = require('./decimal');
const { parseHtmlFor24kGstPrice, hasGstInclusiveIndicator } = require('./acquisition');

// 1. Exact decimal arithmetic check (from Master Prompt example)
const pricing = computePricing('1,35,000', '500');
assert.strictEqual(pricing.sourcePer10g, '135000.00');
assert.strictEqual(pricing.markupPer10g, '500.00');
assert.strictEqual(pricing.finalPer10g, '135500.00');
assert.strictEqual(pricing.finalPer1g, '13550.00');
assert.strictEqual(pricing.formatted.finalPer10g, '₹1,35,500');
assert.strictEqual(pricing.formatted.finalPer1g, '₹13,550.00');

// 2. Non-integer per-gram division (exact rounding)
const p2 = computePricing('135003.50', '500.00');
assert.strictEqual(p2.finalPer10g, '135503.50');
assert.strictEqual(p2.finalPer1g, '13550.35');

// 3. GST-inclusive verification checks
const cfg = {
  gstKeywords: ['gst', 'incl', 'inclusive', 'with gst'],
  minValidPricePer10g: '50000.00',
  maxValidPricePer10g: '300000.00',
};
const okHtml = '<div>24K Gold Rate: ₹1,35,000 (Inclusive of GST)</div>';
const okRes = parseHtmlFor24kGstPrice(okHtml, cfg);
assert.strictEqual(okRes.status, 'OK');
assert.strictEqual(okRes.sourcePer10g, '135000.00');
assert.strictEqual(okRes.gstVerified, true);

// 4. GST-exclusive rejection
const exclHtml = '<div>24K Gold Rate: ₹1,31,000 (GST exclusive)</div>';
const exclRes = parseHtmlFor24kGstPrice(exclHtml, cfg);
assert.strictEqual(exclRes.status, 'REVIEW');

// 5. Missing GST indicator flagged for review
const noGstHtml = '<div>24K Gold Rate: ₹1,35,000</div>';
const noGstRes = parseHtmlFor24kGstPrice(noGstHtml, cfg);
assert.strictEqual(noGstRes.status, 'REVIEW');

// 6. Direct GST helper test
assert.strictEqual(hasGstInclusiveIndicator('Price incl. GST', cfg.gstKeywords).verified, true);
assert.strictEqual(hasGstInclusiveIndicator('Price + GST extra', cfg.gstKeywords).verified, false);

console.log('ALL TESTS PASSED: decimal arithmetic + GST verification + HTML parser');
