# JunkHustle Instant Estimate

Instant junk removal price ranges for JunkHustle Junk Removal LLC (Palm Beach County, FL).
ISM 4421 final project. Plain HTML/CSS/JS, one Netlify Function, Netlify Forms.

## How it works
1. **Your junk** – upload up to 4 photos or one short video (AI lists items and sizes) or pick items from a list.
2. **Job details** – city, construction debris, elevator/stairs, long carry, first-time customer.
3. **Your price** – low–high range with a line-by-line breakdown.
4. **Book** – Netlify Forms submission with the full estimate attached, then a confirmation screen with text/call buttons.

If the AI is down, slow, or not configured, the page switches to the item list. It never dead-ends.

## Files
| Path | What it does |
|---|---|
| `public/js/config.js` | **All prices, fees, item sizes, tire prices, time rules, and cities.** Edit this to change pricing. |
| `public/js/pricing.js` | Price math and booking-date rules (Eastern Time) |
| `public/js/app.js` | Page logic for the 4 steps |
| `public/js/photos.js` | Resizes photos in the browser (~1024px JPEG), takes 6 still frames from a video (the video itself is never uploaded), and calls the AI function |
| `public/index.html` | The page, including the static `booking` form Netlify detects at deploy |
| `netlify/functions/estimate.mjs` | Sends photos and video frames to Gemini and returns cleaned-up JSON |
| `public/assets/` | Logo/photo placeholders (see `public/assets/README.md`) |
| `tests/` | Pricing + date tests, and a phone-browser end-to-end test |

## Environment variables (Netlify UI only, never in code)
- `GEMINI_API_KEY` – Google AI Studio key
- `GEMINI_MODEL` – optional, defaults to `gemini-4-hydrogen`
- `GEMINI_THINKING` – optional, `low` / `medium` / `high` (default `medium`; use `low` if estimates time out)
- `GEMINI_RUNS` – optional, how many times the AI looks at the photos (default 3, middle answer used)
- `GEMINI_FALLBACK_MODEL` – optional, model tried when the main one is busy (default `gemini-3.5-flash-lite`)
- `GMAIL_USER` – Gmail address that sends customers a copy of their booking
- `GMAIL_APP_PASSWORD` – Google app password for that Gmail account (not the normal password). Without these two, bookings still work; the customer email is skipped.

- `OWNER_EMAIL` – optional, where new-booking alerts go (default: the business email in `config.js`)

`netlify/functions/submission-created.mjs` runs automatically after each verified booking. It emails the owner a "new booking request" alert (with text/call/email buttons; replying goes to the customer) and emails the customer a copy of their request.

## Run tests
```bash
npm test              # pricing + booking-date rules
npm run table         # prints the 8 example jobs as a table
npx netlify-cli dev   # local site at http://localhost:8888
node tests/e2e.mjs    # browser test (needs the local site running)
```
