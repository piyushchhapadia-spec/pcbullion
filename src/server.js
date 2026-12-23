const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Store } = require('./store');
const { AcquisitionEngine } = require('./acquisition');
const { parseInr, toFixed2 } = require('./decimal');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'pcbullion-admin';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const store = new Store();
const sseClients = new Set();
const adminTokens = new Set();

function broadcastSnapshot() {
  const payload = `event: price\ndata: ${JSON.stringify(store.getPublicSnapshot())}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

const engine = new AcquisitionEngine(store, broadcastSnapshot);

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function isAuthorized(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return token && adminTokens.has(token);
}

function serveStatic(res, filePath) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    // Server-Sent Events live stream
    if (req.method === 'GET' && pathname === '/api/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`event: price\ndata: ${JSON.stringify(store.getPublicSnapshot())}\n\n`);
      sseClients.add(res);
      const heartbeat = setInterval(() => {
        try {
          res.write(': heartbeat\n\n');
        } catch {
          clearInterval(heartbeat);
          sseClients.delete(res);
        }
      }, 15000);
      req.on('close', () => {
        clearInterval(heartbeat);
        sseClients.delete(res);
      });
      return;
    }

    // Public live price snapshot
    if (req.method === 'GET' && pathname === '/api/public/price') {
      return sendJson(res, 200, store.getPublicSnapshot());
    }

    // Health endpoint
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'pcbullion',
        status: store.state.status.state,
        source: store.state.config.sourceUrl,
      });
    }

    // Admin login
    if (req.method === 'POST' && pathname === '/api/admin/login') {
      const body = await readJsonBody(req);
      if (body.password !== ADMIN_PASSWORD) {
        return sendJson(res, 401, { error: 'Invalid admin passphrase.' });
      }
      const token = crypto.randomBytes(24).toString('hex');
      adminTokens.add(token);
      return sendJson(res, 200, { token });
    }

    // Protected admin routes
    if (pathname.startsWith('/api/admin/')) {
      if (!isAuthorized(req)) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }

      if (req.method === 'GET' && pathname === '/api/admin/status') {
        return sendJson(res, 200, store.getAdminSnapshot());
      }

      if (req.method === 'PUT' && pathname === '/api/admin/config') {
        const body = await readJsonBody(req);
        if (body.markupPer10g !== undefined) {
          const parsed = parseInr(body.markupPer10g);
          if (parsed < 0n) {
            return sendJson(res, 400, { error: 'Markup cannot be negative.' });
          }
          body.markupPer10g = toFixed2(parsed);
        }
        const updated = store.updateConfig(body);
        engine.scheduleNext();
        broadcastSnapshot();
        return sendJson(res, 200, { config: updated, snapshot: store.getAdminSnapshot() });
      }

      if (req.method === 'POST' && pathname === '/api/admin/sync') {
        const result = await engine.runOnce();
        return sendJson(res, 200, { result, snapshot: store.getAdminSnapshot() });
      }

      // Clearly labeled manual/verified test input for environments where kdbullion.in is unreachable
      if (req.method === 'POST' && pathname === '/api/admin/simulate') {
        const body = await readJsonBody(req);
        if (!body.gstInclusiveConfirmed) {
          store.recordFlaggedReview({
            reason: 'Manual test price was not confirmed as GST-inclusive.',
            candidatePrice: String(body.sourcePer10g || ''),
            rawSnippet: 'Manual admin test input without GST confirmation checkbox',
            method: 'manual_test',
          });
          broadcastSnapshot();
          return sendJson(res, 422, {
            error: 'Price flagged for review because GST-inclusive confirmation was not checked.',
            snapshot: store.getAdminSnapshot(),
          });
        }
        const parsed = parseInr(body.sourcePer10g);
        const normalized = toFixed2(parsed);
        store.recordVerifiedPrice({
          sourcePer10g: normalized,
          method: 'manual_verified_test',
          rawSnippet: `Admin verified 24K GST-inclusive test price: ₹${normalized}`,
          isSimulated: true,
        });
        broadcastSnapshot();
        return sendJson(res, 200, { snapshot: store.getAdminSnapshot() });
      }

      if (req.method === 'POST' && pathname.startsWith('/api/admin/review/')) {
        const id = pathname.split('/').pop();
        const body = await readJsonBody(req);
        const item = store.resolveReview(id, body.action === 'APPROVE' ? 'APPROVE' : 'DISMISS');
        if (!item) return sendJson(res, 404, { error: 'Review item not found.' });
        if (body.action === 'APPROVE' && item.candidatePrice) {
          store.recordVerifiedPrice({
            sourcePer10g: item.candidatePrice,
            method: 'admin_approved_review',
            rawSnippet: item.rawSnippet || '',
            isSimulated: false,
          });
        }
        broadcastSnapshot();
        return sendJson(res, 200, { item, snapshot: store.getAdminSnapshot() });
      }

      return sendJson(res, 404, { error: 'Admin endpoint not found.' });
    }

    // Frontend routes
    if (pathname === '/' || pathname === '/index.html') {
      return serveStatic(res, path.join(PUBLIC_DIR, 'index.html'));
    }
    if (pathname === '/admin' || pathname === '/admin.html') {
      return serveStatic(res, path.join(PUBLIC_DIR, 'admin.html'));
    }

    return serveStatic(res, path.join(PUBLIC_DIR, pathname));
  } catch (err) {
    console.error('[Server] Error handling', pathname, err.message);
    return sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`PC BULLION server running at http://localhost:${PORT}`);
  console.log(`Exclusive source: ${store.state.config.sourceUrl}`);
  console.log(`Admin dashboard: http://localhost:${PORT}/admin (passphrase: ${ADMIN_PASSWORD === 'pcbullion-admin' ? 'pcbullion-admin' : '[custom]'})`);
  engine.start();
});
