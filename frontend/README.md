# blackbird frontend

Paper-trading exchange UI for blackbird, built to measure how much latency a TEE gateway adds to the order path.

- **Live market data** from Hyperliquid's public API (no key): order book, trades, candles, mark/oracle/funding/OI.
  Markets: BTC, ETH, SOL, HYPE perps. If the feed can't be reached the app falls back to a simulator and says so in the header (add `?sim` to the URL to force it).
- **Paper trading**: orders fill against the live order book (market orders sweep levels at VWAP; limit orders rest and fill when the book or a trade crosses). Balance, positions, liquidation, fees are local to the browser.
- **Swappable order gateway** with per-order timestamps:
  `created → recorded (gateway clock + signature) → received → verified (exchange checks signature + sequence) → matched`.
  - `Plain`: host clock, no signature (baseline)
  - `Signed (software)`: WebCrypto ECDSA P-256 session key, same checks as the TEE path without the enclave
  - `TEE (backend)`: stub; set `VITE_TEE_GATEWAY_URL` once a backend gateway exists (expected API in `src/gateway/gateways.ts`)
- **Latency tab**: median / p99 per stage and per gateway, tamper and replay tests with accepted/rejected counts, Copy CSV of every record.

## Run

```bash
npm install
npm run dev           # http://localhost:5173 (cross-origin isolated, ~5 µs timers)
npm run build         # production build to dist/
npm run build:single  # one self-contained HTML file in dist-single/
```

Live data needs a normal browser page (`npm run dev`, or a deployed site). Sandboxed previews that block outside WebSockets show simulated data.

## Layout

- `src/markets.ts` market list, timeframes
- `src/feed/` market-data store, Hyperliquid source, offline simulator
- `src/gateway/` order envelope, gateways, exchange verification, order path, latency records
- `src/account.ts` paper account and matching against the live book
- `src/components/` Header, MarketBar, Chart (lightweight-charts), Book, OrderForm, AccountTables, LatencyPanel

## Deploy (Vercel)

Import the GitHub repo at https://vercel.com/new and set **Root Directory** to `frontend`. `vercel.json` sets the build and the cross-origin isolation headers (precise timers). Every push to the default branch redeploys.
