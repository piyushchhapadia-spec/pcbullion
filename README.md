# PC BULLION — clean rebuild

This repository is replaced with a new minimal PC BULLION application.

- Exclusive source: https://kdbullion.in/
- Exact target label: GOLD 999 (WITH GST)
- Markup: ₹1,000 per 10 grams
- GST is already included in the source value; no additional GST.
- Refresh interval: 15 seconds.
- Source failures show STALE / SOURCE_UNAVAILABLE; no invented rate is shown.
- Quote endpoint: /api/rates/quote?grams=5

## Deploy
Use Node.js 20+. Set the start command to `npm start` and port to the platform-provided `PORT`. Persistent disk is recommended to retain the last verified rate across restarts.

## Important
The screenshot shows the label and a displayed value, but the exact HTML structure and rate unit still need live verification. This code intentionally refuses to show a live rate unless it finds the exact product row and validates the number. Confirm with KDBULLION that automated fetching is permitted. Do not bypass login, CAPTCHA, anti-bot controls, or rate limits.

## Local
```bash
npm start
```
