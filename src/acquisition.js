/**
 * PC BULLION — Exclusive Single-Source Price Acquisition Engine
 * Source: https://www.kdbullion.in ONLY. No alternative price feeds permitted.
 *
 * Strictly verifies GST-inclusive 24K gold rates before publishing.
 * If GST inclusion cannot be verified, flags the candidate price for admin review.
 */

const { parseInr, toFixed2 } = require('./decimal');

function readJsonPath(obj, dotPath) {
  if (!dotPath || !obj) return undefined;
  return dotPath.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
}

function hasGstInclusiveIndicator(text, keywords) {
  const lower = String(text || '').toLowerCase();
  // Reject explicit GST-exclusive wording near the candidate
  if (/(excl\.?|exclusive|without|plus|\+)\s*gst/.test(lower) || /gst\s*(extra|excluded|exclusive|excl\.?)/.test(lower)) {
    return { verified: false, reason: 'Explicit GST-exclusive indicator detected near price.' };
  }
  const matched = (keywords || []).some((kw) => lower.includes(String(kw).toLowerCase()));
  if (!matched) {
    return {
      verified: false,
      reason: 'GST-inclusive label could not be verified alongside the extracted 24K gold price.',
    };
  }
  return { verified: true, reason: null };
}

function validatePriceBounds(rawPriceStr, config) {
  let scaled;
  try {
    scaled = parseInr(rawPriceStr);
  } catch (err) {
    return { valid: false, reason: `Invalid numeric price format: "${rawPriceStr}"` };
  }
  const min = parseInr(config.minValidPricePer10g || '50000.00');
  const max = parseInr(config.maxValidPricePer10g || '300000.00');
  if (scaled < min || scaled > max) {
    return {
      valid: false,
      reason: `Extracted price ₹${toFixed2(scaled)} falls outside configured valid bounds (₹${toFixed2(min)} – ₹${toFixed2(max)}).`,
      candidatePrice: toFixed2(scaled),
    };
  }
  return { valid: true, normalized: toFixed2(scaled) };
}

/**
 * Extract candidate 24K price & surrounding context from raw HTML.
 */
function parseHtmlFor24kGstPrice(html, config) {
  // Strip script/style tags for text inspection
  const plainText = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Look for 24K gold rate pattern with Indian/plain formatting (e.g., 1,35,000 or 135000)
  const patterns = [
    /24\s*k(?:arat|t)?[^₹\d]{0,80}(?:₹|rs\.?|inr)?\s*(\d{1,2},\d{2},\d{3}(?:\.\d{1,2})?|\d{5,6}(?:\.\d{1,2})?)/i,
    /(?:gold\s*24\s*k|24\s*k\s*gold)[^₹\d]{0,100}(\d{1,2},\d{2},\d{3}(?:\.\d{1,2})?|\d{5,6}(?:\.\d{1,2})?)/i,
  ];

  for (const regex of patterns) {
    const match = plainText.match(regex);
    if (match && match[1]) {
      const idx = match.index || 0;
      const snippet = plainText.slice(Math.max(0, idx - 60), Math.min(plainText.length, idx + 140));
      const gstCheck = hasGstInclusiveIndicator(snippet, config.gstKeywords);
      const bounds = validatePriceBounds(match[1], config);

      if (!bounds.valid) {
        return { status: 'REVIEW', reason: bounds.reason, candidatePrice: match[1], snippet };
      }
      if (!gstCheck.verified) {
        return { status: 'REVIEW', reason: gstCheck.reason, candidatePrice: bounds.normalized, snippet };
      }
      return { status: 'OK', sourcePer10g: bounds.normalized, gstVerified: true, snippet };
    }
  }

  return { status: 'NOT_FOUND', reason: 'Could not locate a 24K gold price in KDBullion.in HTML response.' };
}

async function fetchWithTimeout(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'PCBullion-PriceMonitor/1.0 (+https://www.pcbullion.in)',
        Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function acquireFromJsonEndpoint(config) {
  if (!config.sourceEndpointUrl) {
    return { status: 'SKIP', reason: 'No JSON endpoint configured.' };
  }
  const body = await fetchWithTimeout(config.sourceEndpointUrl, 7000);
  const data = JSON.parse(body);
  const rawPrice = readJsonPath(data, config.jsonPricePath);
  if (rawPrice === undefined || rawPrice === null) {
    return { status: 'REVIEW', reason: `JSON path "${config.jsonPricePath}" not found in endpoint response.`, snippet: body.slice(0, 200) };
  }
  const bounds = validatePriceBounds(rawPrice, config);
  if (!bounds.valid) {
    return { status: 'REVIEW', reason: bounds.reason, candidatePrice: String(rawPrice), snippet: body.slice(0, 200) };
  }
  const gstCheck = hasGstInclusiveIndicator(body, config.gstKeywords);
  if (!gstCheck.verified) {
    return { status: 'REVIEW', reason: gstCheck.reason, candidatePrice: bounds.normalized, snippet: body.slice(0, 200) };
  }
  return { status: 'OK', sourcePer10g: bounds.normalized, gstVerified: true, method: 'endpoint_json', snippet: body.slice(0, 200) };
}

async function acquireFromHttpHtml(config) {
  const html = await fetchWithTimeout(config.sourceUrl, 8000);
  const parsed = parseHtmlFor24kGstPrice(html, config);
  return { ...parsed, method: 'http_html' };
}

/**
 * Optional dynamic browser rendering adapter using Playwright when installed
 * in a production host with Chromium and outbound access.
 */
async function acquireFromHeadlessBrowser(config) {
  let playwright;
  try {
    playwright = require('playwright');
  } catch {
    return {
      status: 'SKIP',
      reason: 'Playwright not installed in this environment (install with `npm install playwright` for dynamic rendering).',
    };
  }

  let browser;
  try {
    browser = await playwright.chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(config.sourceUrl, { waitUntil: 'networkidle', timeout: 15000 });
    const html = await page.content();
    const parsed = parseHtmlFor24kGstPrice(html, config);
    return { ...parsed, method: 'headless_browser' };
  } finally {
    if (browser) await browser.close();
  }
}

class AcquisitionEngine {
  constructor(store, onUpdate) {
    this.store = store;
    this.onUpdate = onUpdate;
    this.timer = null;
    this.inFlight = false;
  }

  start() {
    this.stop();
    // Run an initial check quickly, then schedule at configured interval
    setTimeout(() => this.runOnce().catch(() => {}), 500);
    this.scheduleNext();
  }

  scheduleNext() {
    if (this.timer) clearTimeout(this.timer);
    const intervalMs = Math.max(5, Number(this.store.state.config.syncIntervalSeconds) || 8) * 1000;
    this.timer = setTimeout(async () => {
      await this.runOnce().catch(() => {});
      this.scheduleNext();
    }, intervalMs);
  }

  stop() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async runOnce() {
    if (this.inFlight) return { skipped: true, reason: 'Sync already in progress.' };
    this.inFlight = true;
    const config = this.store.state.config;
    const mode = config.sourceMode || 'auto';

    try {
      let result = null;

      if (mode === 'endpoint_json') {
        result = await acquireFromJsonEndpoint(config);
      } else if (mode === 'http_html') {
        result = await acquireFromHttpHtml(config);
      } else if (mode === 'headless_browser') {
        result = await acquireFromHeadlessBrowser(config);
      } else {
        // auto mode: endpoint (if set) -> HTTP/HTML -> headless browser (if installed)
        if (config.sourceEndpointUrl) {
          result = await acquireFromJsonEndpoint(config);
        }
        if (!result || result.status === 'SKIP' || result.status === 'NOT_FOUND') {
          result = await acquireFromHttpHtml(config);
        }
        if (result && result.status === 'NOT_FOUND') {
          const browserResult = await acquireFromHeadlessBrowser(config);
          if (browserResult.status !== 'SKIP') {
            result = browserResult;
          }
        }
      }

      if (!result || result.status === 'SKIP') {
        this.store.recordSyncFailure({
          error: (result && result.reason) || 'No acquisition method produced a result.',
          method: mode,
        });
      } else if (result.status === 'OK') {
        this.store.recordVerifiedPrice({
          sourcePer10g: result.sourcePer10g,
          method: result.method,
          rawSnippet: result.snippet || '',
          isSimulated: false,
        });
      } else if (result.status === 'REVIEW') {
        this.store.recordFlaggedReview({
          reason: result.reason,
          candidatePrice: result.candidatePrice,
          rawSnippet: result.snippet || '',
          method: result.method,
        });
      } else {
        this.store.recordSyncFailure({
          error: result.reason || 'Source price not found.',
          method: result.method || mode,
        });
      }

      this.onUpdate();
      return result;
    } catch (err) {
      this.store.recordSyncFailure({
        error: `KDBullion.in unreachable: ${err.message}`,
        method: mode,
      });
      this.onUpdate();
      return { status: 'ERROR', error: err.message };
    } finally {
      this.inFlight = false;
    }
  }
}

module.exports = {
  AcquisitionEngine,
  parseHtmlFor24kGstPrice,
  hasGstInclusiveIndicator,
  validatePriceBounds,
};
