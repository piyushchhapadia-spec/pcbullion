(function () {
  const el = (id) => document.getElementById(id);

  function fmtTime(iso) {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      return d.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      });
    } catch {
      return iso;
    }
  }

  function formatInr(val, showDecimals) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '—';
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: showDecimals ? 2 : (n % 1 !== 0 ? 2 : 0),
      maximumFractionDigits: 2,
    }).format(n);
  }

  let lastFinal10g = null;

  function renderSparkline(history) {
    const wrap = el('sparkline');
    if (!history || history.length < 2) {
      wrap.hidden = true;
      wrap.innerHTML = '';
      return;
    }
    wrap.hidden = false;
    const pts = history.slice(0, 24).reverse().map((h) => Number(h.finalPer10g));
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const range = max - min || 1;
    const w = 960;
    const h = 68;
    const coords = pts.map((v, i) => {
      const x = (i / (pts.length - 1)) * w;
      const y = h - 8 - ((v - min) / range) * (h - 16);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    wrap.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" aria-label="24K price trend">
        <polyline fill="none" stroke="#d4af37" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${coords.join(' ')}" />
      </svg>
    `;
  }

  function render(snapshot) {
    const status = snapshot.status || {};
    const price = snapshot.currentPrice;
    const badge = el('status-badge');
    const banner = el('stale-banner');

    // Status badge
    if (status.state === 'LIVE') {
      badge.className = 'status-badge live';
      badge.textContent = status.isSimulated ? 'LIVE · TEST INPUT' : 'LIVE';
      banner.hidden = true;
    } else if (status.state === 'REVIEW_REQUIRED') {
      badge.className = 'status-badge review';
      badge.textContent = 'REVIEW REQUIRED';
      banner.hidden = false;
      el('stale-message').textContent = status.lastError || 'GST inclusion could not be verified. Price held for review.';
      el('stale-last-updated').textContent = status.lastSuccessfulSyncAt
        ? `Last verified: ${fmtTime(status.lastSuccessfulSyncAt)}`
        : 'No verified rate yet';
    } else {
      badge.className = 'status-badge stale';
      badge.textContent = 'STALE';
      banner.hidden = false;
      el('stale-message').textContent = status.lastError || 'KDBullion.in is currently unavailable. Retaining last verified price.';
      el('stale-last-updated').textContent = status.lastSuccessfulSyncAt
        ? `Last updated: ${fmtTime(status.lastSuccessfulSyncAt)}`
        : 'No verified rate yet';
    }

    // Price display
    if (price) {
      el('price-10g').textContent = price.formatted.finalPer10g;
      el('price-1g').textContent = price.formatted.finalPer1g;
      el('bd-source').textContent = price.formatted.sourcePer10g;
      el('bd-markup').textContent = `+ ${price.formatted.markupPer10g}`;
      el('bd-final').textContent = price.formatted.finalPer10g;
      el('gst-status').textContent = price.gstVerified ? 'Verified Inclusive' : 'Unverified';
      el('source-mode-tag').innerHTML = price.isSimulated
        ? 'Source: <strong style="color:var(--stale);">Admin Test Input</strong>'
        : 'Source: <strong>kdbullion.in</strong>';

      if (lastFinal10g && lastFinal10g !== price.finalPer10g) {
        const card = el('card-10g');
        card.classList.add('flash-up');
        setTimeout(() => card.classList.remove('flash-up'), 900);
      }
      lastFinal10g = price.finalPer10g;
    } else {
      el('price-10g').textContent = '—';
      el('price-1g').textContent = '—';
      el('bd-source').textContent = '—';
      el('bd-markup').textContent = `+ ${formatInr(snapshot.markupPer10g || 500, false)}`;
      el('bd-final').textContent = '—';
      el('gst-status').textContent = 'Awaiting source';
    }

    // Sync info
    el('sync-last-ok').textContent = status.lastSuccessfulSyncAt ? fmtTime(status.lastSuccessfulSyncAt) : 'Never';
    el('sync-last-attempt').textContent = fmtTime(status.lastSyncAttemptAt);
    el('sync-interval').textContent = `${snapshot.syncIntervalSeconds || 8}s`;

    // History
    const history = snapshot.history || [];
    el('history-count').textContent = `${history.length} ${history.length === 1 ? 'record' : 'records'}`;
    renderSparkline(history);

    const tbody = el('history-body');
    if (history.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No verified source price recorded yet.</td></tr>';
    } else {
      tbody.innerHTML = history
        .map(
          (row) => `
          <tr>
            <td class="tabular">${fmtTime(row.timestamp)}</td>
            <td class="num">${formatInr(row.sourcePer10g, false)}</td>
            <td class="num">+ ${formatInr(row.markupPer10g, false)}</td>
            <td class="gold">${formatInr(row.finalPer10g, false)}</td>
            <td class="num">${formatInr(row.finalPer1g, true)}</td>
            <td><span class="tag ${row.isSimulated ? 'warn' : 'ok'}">${row.isSimulated ? 'Test' : 'Live'}</span></td>
          </tr>
        `
        )
        .join('');
    }
  }

  // Initial fetch
  fetch('/api/public/price')
    .then((r) => r.json())
    .then(render)
    .catch(() => {});

  // Real-time Server-Sent Events
  function connectStream() {
    const sseState = el('sse-state');
    const es = new EventSource('/api/stream');
    es.addEventListener('open', () => {
      sseState.textContent = 'Connected';
      sseState.style.color = 'var(--live)';
    });
    es.addEventListener('price', (e) => {
      try {
        render(JSON.parse(e.data));
      } catch {}
    });
    es.addEventListener('error', () => {
      sseState.textContent = 'Reconnecting…';
      sseState.style.color = 'var(--stale)';
    });
  }

  connectStream();
})();
