const fs = require('fs');
const path = require('path');
const { computePricing } = require('./decimal');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

const DEFAULT_STATE = {
  config: {
    sourceUrl: 'https://www.kdbullion.in',
    sourceMode: 'auto', // 'auto' | 'http_html' | 'endpoint_json' | 'headless_browser'
    sourceEndpointUrl: '',
    jsonPricePath: 'data.gold24kGstInclusive',
    htmlPriceSelector: '',
    gstKeywords: ['gst', 'incl', 'inclusive', 'with gst', 'inc. gst', 'gst included'],
    markupPer10g: '500.00',
    syncIntervalSeconds: 8, // 5–10s target
    staleAfterSeconds: 30,
    minValidPricePer10g: '50000.00',
    maxValidPricePer10g: '300000.00',
  },
  status: {
    state: 'STALE', // 'LIVE' | 'STALE' | 'REVIEW_REQUIRED'
    sourceReachable: false,
    lastSyncAttemptAt: null,
    lastSuccessfulSyncAt: null,
    lastPriceChangeAt: null,
    consecutiveFailures: 0,
    lastError: 'Initial startup — awaiting first verified sync from kdbullion.in',
    acquisitionMethodUsed: null,
    gstVerified: false,
    isSimulated: false,
  },
  currentPrice: null, // { sourcePer10g, markupPer10g, finalPer10g, sourcePer1g, markupPer1g, finalPer1g, formatted, recordedAt, gstVerified, sourceLabel, isSimulated }
  flaggedReviews: [], // Unverified GST or anomalous prices requiring admin review
  history: [], // Last 200 verified price changes
  syncLogs: [], // Last 100 sync attempts
};

class Store {
  constructor() {
    this.state = null;
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(STATE_FILE)) {
        const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
        this.state = {
          ...DEFAULT_STATE,
          ...raw,
          config: { ...DEFAULT_STATE.config, ...(raw.config || {}) },
          status: { ...DEFAULT_STATE.status, ...(raw.status || {}) },
          flaggedReviews: Array.isArray(raw.flaggedReviews) ? raw.flaggedReviews : [],
          history: Array.isArray(raw.history) ? raw.history : [],
          syncLogs: Array.isArray(raw.syncLogs) ? raw.syncLogs : [],
        };
      } else {
        this.state = JSON.parse(JSON.stringify(DEFAULT_STATE));
        this.save();
      }
    } catch (err) {
      console.error('[Store] Failed to load state, initializing defaults:', err.message);
      this.state = JSON.parse(JSON.stringify(DEFAULT_STATE));
    }
  }

  save() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = STATE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, STATE_FILE);
    } catch (err) {
      console.error('[Store] Failed to save state:', err.message);
    }
  }

  getPublicSnapshot() {
    return {
      brand: 'PC BULLION',
      domain: 'www.pcbullion.in',
      exclusiveSource: this.state.config.sourceUrl,
      markupPer10g: this.state.config.markupPer10g,
      syncIntervalSeconds: this.state.config.syncIntervalSeconds,
      status: this.state.status,
      currentPrice: this.state.currentPrice,
      history: this.state.history.slice(0, 60),
      pendingReviewCount: this.state.flaggedReviews.filter((r) => r.resolution === 'PENDING').length,
      serverTime: new Date().toISOString(),
    };
  }

  getAdminSnapshot() {
    return {
      ...this.getPublicSnapshot(),
      config: this.state.config,
      flaggedReviews: this.state.flaggedReviews.slice(0, 50),
      syncLogs: this.state.syncLogs.slice(0, 60),
    };
  }

  updateConfig(patch) {
    const allowed = [
      'sourceMode',
      'sourceEndpointUrl',
      'jsonPricePath',
      'htmlPriceSelector',
      'gstKeywords',
      'markupPer10g',
      'syncIntervalSeconds',
      'staleAfterSeconds',
      'minValidPricePer10g',
      'maxValidPricePer10g',
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) {
        this.state.config[key] = patch[key];
      }
    }

    // Clamp sync interval to 5–60s
    const interval = Number(this.state.config.syncIntervalSeconds);
    this.state.config.syncIntervalSeconds = Number.isFinite(interval)
      ? Math.max(5, Math.min(60, Math.round(interval)))
      : 8;

    // Recalculate current price immediately if markup changed
    if (patch.markupPer10g !== undefined && this.state.currentPrice) {
      const pricing = computePricing(
        this.state.currentPrice.sourcePer10g,
        this.state.config.markupPer10g
      );
      this.state.currentPrice = {
        ...this.state.currentPrice,
        ...pricing,
        recalculatedAt: new Date().toISOString(),
      };
    }

    this.save();
    return this.state.config;
  }

  recordSyncLog(entry) {
    this.state.syncLogs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    });
    if (this.state.syncLogs.length > 100) {
      this.state.syncLogs.length = 100;
    }
  }

  recordVerifiedPrice({ sourcePer10g, method, rawSnippet = '', isSimulated = false }) {
    const now = new Date().toISOString();
    const pricing = computePricing(sourcePer10g, this.state.config.markupPer10g);

    const prevSource = this.state.currentPrice ? this.state.currentPrice.sourcePer10g : null;
    const priceChanged = prevSource !== pricing.sourcePer10g;

    this.state.currentPrice = {
      ...pricing,
      recordedAt: now,
      gstVerified: true,
      sourceLabel: isSimulated
        ? 'Verified Test Input (Manual Admin Entry)'
        : 'KDBullion.in (24K GST-Inclusive)',
      isSimulated,
    };

    this.state.status = {
      state: 'LIVE',
      sourceReachable: !isSimulated,
      lastSyncAttemptAt: now,
      lastSuccessfulSyncAt: now,
      lastPriceChangeAt: priceChanged ? now : this.state.status.lastPriceChangeAt || now,
      consecutiveFailures: 0,
      lastError: null,
      acquisitionMethodUsed: method,
      gstVerified: true,
      isSimulated,
    };

    if (priceChanged) {
      this.state.history.unshift({
        id: `px_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
        sourcePer10g: pricing.sourcePer10g,
        markupPer10g: pricing.markupPer10g,
        finalPer10g: pricing.finalPer10g,
        finalPer1g: pricing.finalPer1g,
        previousSourcePer10g: prevSource,
        gstVerified: true,
        isSimulated,
        method,
      });
      if (this.state.history.length > 200) {
        this.state.history.length = 200;
      }
    }

    this.recordSyncLog({
      ok: true,
      method,
      sourcePer10g: pricing.sourcePer10g,
      finalPer10g: pricing.finalPer10g,
      gstVerified: true,
      priceChanged,
      isSimulated,
      message: priceChanged
        ? `New verified 24K GST-inclusive price published: ${pricing.formatted.finalPer10g}`
        : `Price unchanged (${pricing.formatted.finalPer10g})`,
      rawSnippet: rawSnippet.slice(0, 180),
    });

    this.save();
    return { priceChanged, currentPrice: this.state.currentPrice };
  }

  recordFlaggedReview({ reason, candidatePrice, rawSnippet = '', method = 'http_html' }) {
    const now = new Date().toISOString();
    const item = {
      id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      reason,
      candidatePrice: candidatePrice || null,
      rawSnippet: rawSnippet.slice(0, 240),
      method,
      resolution: 'PENDING',
    };
    this.state.flaggedReviews.unshift(item);
    if (this.state.flaggedReviews.length > 50) {
      this.state.flaggedReviews.length = 50;
    }

    this.state.status.lastSyncAttemptAt = now;
    this.state.status.state = this.state.currentPrice ? 'STALE' : 'REVIEW_REQUIRED';
    this.state.status.gstVerified = false;
    this.state.status.lastError = reason;

    this.recordSyncLog({
      ok: false,
      method,
      gstVerified: false,
      message: `Flagged for review: ${reason}`,
      rawSnippet: rawSnippet.slice(0, 180),
    });

    this.save();
    return item;
  }

  recordSyncFailure({ error, method }) {
    const now = new Date().toISOString();
    this.state.status.lastSyncAttemptAt = now;
    this.state.status.sourceReachable = false;
    this.state.status.consecutiveFailures += 1;
    this.state.status.lastError = error;

    // Never represent an old rate as live when source is unavailable
    if (this.state.status.state === 'LIVE' && !this.state.status.isSimulated) {
      this.state.status.state = 'STALE';
    } else if (!this.state.currentPrice) {
      this.state.status.state = 'STALE';
    }

    this.recordSyncLog({
      ok: false,
      method,
      message: `Sync failed: ${error}`,
    });

    this.save();
  }

  resolveReview(id, action) {
    const item = this.state.flaggedReviews.find((r) => r.id === id);
    if (!item) return null;
    item.resolution = action === 'APPROVE' ? 'APPROVED' : 'DISMISSED';
    item.resolvedAt = new Date().toISOString();
    this.save();
    return item;
  }
}

module.exports = { Store };
