# PC BULLION (`www.pcbullion.in`)

Independent live 24K GST-inclusive gold price web application sourced exclusively from **https://www.kdbullion.in**.

## Key Features
- **Exclusive single source**: Monitors `https://www.kdbullion.in` only (no fallback price feeds).
- **GST-inclusive verification**: Rejects GST-exclusive phrasing and flags unverified candidates for admin review instead of publishing them.
- **Exact decimal arithmetic**: Uses `BigInt` scaled by `10,000` (`src/decimal.js`) for zero floating-point drift on per-10g and per-gram prices.
- **Configurable markup**: Defaults to `₹500.00` per 10 grams; adjustable in `/admin`.
- **Live SSE updates**: Pushes verified price changes to all connected browsers via `/api/stream` without page refresh.
- **Stale safeguard**: Retains the last verified price and clearly marks it `STALE` with its last update timestamp when `kdbullion.in` is unavailable.

## Quick Start
```bash
ADMIN_PASSWORD="your-strong-passphrase" PORT=3000 npm start
```
- Public Live Board: `http://localhost:3000/`
- Admin Dashboard: `http://localhost:3000/admin` (default passphrase: `pcbullion-admin` if `ADMIN_PASSWORD` is unset)
- Health Check: `http://localhost:3000/api/health`

## Running Tests
```bash
npm test
```

## Production Notes
- **Headless browser rendering (optional)**: If `kdbullion.in` renders its 24K rate dynamically via JavaScript, install Playwright on your production host:
  ```bash
  npm install playwright && npx playwright install chromium
  ```
  Then select **Headless Browser** or **Auto** mode in `/admin`.
- **Docker**:
  ```bash
  docker build -t pcbullion .
  docker run -d -p 3000:3000 -e ADMIN_PASSWORD="your-strong-passphrase" -v $(pwd)/data:/app/data pcbullion
  ```
- **Nginx + SSE**: See `nginx.conf.example` for reverse-proxy settings with `proxy_buffering off` on `/api/stream`.
