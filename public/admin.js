(function () {
  const el = (id) => document.getElementById(id);
  const TOKEN_KEY = 'pcbullion_admin_token';

  let token = sessionStorage.getItem(TOKEN_KEY) || '';

  function fmtTime(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  }

  function showAlert(id, msg, isErr) {
    const box = el(id);
    box.textContent = msg;
    box.className = `alert ${isErr ? 'err' : 'ok'}`;
    box.hidden = false;
    setTimeout(() => {
      box.hidden = true;
    }, 5000);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function renderAdmin(snapshot) {
    const cfg = snapshot.config || {};
    el('cfg-markup').value = cfg.markupPer10g ?? '500.00';
    el('cfg-interval').value = cfg.syncIntervalSeconds ?? 8;
    el('cfg-mode').value = cfg.sourceMode || 'auto';
    el('cfg-endpoint').value = cfg.sourceEndpointUrl || '';
    el('cfg-json-path').value = cfg.jsonPricePath || '';
    el('cfg-gst-keywords').value = Array.isArray(cfg.gstKeywords) ? cfg.gstKeywords.join(', ') : '';
    el('cfg-min').value = cfg.minValidPricePer10g || '50000.00';
    el('cfg-max').value = cfg.maxValidPricePer10g || '300000.00';

    // Reviews
    const reviews = snapshot.flaggedReviews || [];
    const rBody = el('reviews-body');
    if (reviews.length === 0) {
      rBody.innerHTML = '<tr><td colspan="5" class="empty-state">No flagged items.</td></tr>';
    } else {
      rBody.innerHTML = reviews
        .map(
          (r) => `
          <tr>
            <td class="tabular">${fmtTime(r.timestamp)}</td>
            <td class="num">${r.candidatePrice ? `₹${r.candidatePrice}` : '—'}</td>
            <td style="white-space:normal;max-width:340px;">${r.reason}</td>
            <td><span class="tag ${r.resolution === 'PENDING' ? 'warn' : 'ok'}">${r.resolution}</span></td>
            <td>
              ${
                r.resolution === 'PENDING'
                  ? `<button class="btn btn-secondary" style="padding:4px 10px;font-size:0.75rem;" data-review="${r.id}" data-action="DISMISS">Dismiss</button>`
                  : '—'
              }
            </td>
          </tr>
        `
        )
        .join('');
    }

    // Logs
    const logs = snapshot.syncLogs || [];
    const lBody = el('logs-body');
    if (logs.length === 0) {
      lBody.innerHTML = '<tr><td colspan="4" class="empty-state">No logs yet.</td></tr>';
    } else {
      lBody.innerHTML = logs
        .map(
          (l) => `
          <tr>
            <td class="tabular">${fmtTime(l.timestamp)}</td>
            <td><span class="tag ${l.ok ? 'ok' : 'err'}">${l.ok ? 'OK' : 'FAIL'}</span></td>
            <td style="font-family:var(--font-mono);font-size:0.78rem;">${l.method || '—'}</td>
            <td style="white-space:normal;max-width:460px;">${l.message || ''}</td>
          </tr>
        `
        )
        .join('');
    }
  }

  async function loadDashboard() {
    try {
      const snapshot = await api('/api/admin/status');
      el('login-view').hidden = true;
      el('admin-view').hidden = false;
      el('logout-btn').hidden = false;
      renderAdmin(snapshot);
    } catch (err) {
      if (err.status === 401) {
        token = '';
        sessionStorage.removeItem(TOKEN_KEY);
        el('login-view').hidden = false;
        el('admin-view').hidden = true;
        el('logout-btn').hidden = true;
      }
    }
  }

  el('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ password: el('admin-password').value }),
      });
      token = data.token;
      sessionStorage.setItem(TOKEN_KEY, token);
      el('admin-password').value = '';
      await loadDashboard();
    } catch (err) {
      showAlert('login-alert', err.message, true);
    }
  });

  el('logout-btn').addEventListener('click', () => {
    token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    el('login-view').hidden = false;
    el('admin-view').hidden = true;
    el('logout-btn').hidden = true;
  });

  el('config-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const keywords = el('cfg-gst-keywords').value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const data = await api('/api/admin/config', {
        method: 'PUT',
        body: JSON.stringify({
          markupPer10g: el('cfg-markup').value.trim(),
          syncIntervalSeconds: Number(el('cfg-interval').value),
          sourceMode: el('cfg-mode').value,
          sourceEndpointUrl: el('cfg-endpoint').value.trim(),
          jsonPricePath: el('cfg-json-path').value.trim(),
          gstKeywords: keywords,
          minValidPricePer10g: el('cfg-min').value.trim(),
          maxValidPricePer10g: el('cfg-max').value.trim(),
        }),
      });
      renderAdmin(data.snapshot);
      showAlert('config-alert', 'Configuration saved. Live prices recalculated and pushed to connected clients.', false);
    } catch (err) {
      showAlert('config-alert', err.message, true);
    }
  });

  el('sync-now-btn').addEventListener('click', async () => {
    try {
      const data = await api('/api/admin/sync', { method: 'POST' });
      renderAdmin(data.snapshot);
      showAlert('config-alert', `Sync triggered (${data.result?.status || 'DONE'}). Check logs below.`, false);
    } catch (err) {
      showAlert('config-alert', err.message, true);
    }
  });

  el('sim-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/admin/simulate', {
        method: 'POST',
        body: JSON.stringify({
          sourcePer10g: el('sim-price').value.trim(),
          gstInclusiveConfirmed: el('sim-gst').checked,
        }),
      });
      renderAdmin(data.snapshot);
      showAlert('sim-alert', 'Verified test price published and pushed live via SSE.', false);
    } catch (err) {
      showAlert('sim-alert', err.message, true);
      await loadDashboard();
    }
  });

  el('reviews-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-review]');
    if (!btn) return;
    try {
      const data = await api(`/api/admin/review/${btn.dataset.review}`, {
        method: 'POST',
        body: JSON.stringify({ action: btn.dataset.action }),
      });
      renderAdmin(data.snapshot);
    } catch {}
  });

  if (token) {
    loadDashboard();
  }
})();
