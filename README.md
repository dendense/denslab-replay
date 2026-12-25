<h1 align="center">denslab·replay</h1>

<p align="center"><b>Bar replay and manual backtesting for XAUUSD and Nasdaq, on your own MetaTrader 5 data.</b><br>
SMT divergence against XAGUSD and the S&amp;P 500, drawing tools, simulated orders and statistics. Runs on your machine.</p>

<p align="center">
  <img alt="Node 22.13+" src="https://img.shields.io/badge/node-22.13%2B-008C8D">
  <img alt="React 19 · Vite · Tailwind v4" src="https://img.shields.io/badge/React%2019%20%C2%B7%20Vite%20%C2%B7%20Tailwind%20v4-0b3289">
  <img alt="UI: Dens-UI" src="https://img.shields.io/badge/UI-Dens--UI-008C8D">
  <img alt="Charts: Lightweight Charts" src="https://img.shields.io/badge/charts-Lightweight%20Charts-FF8A00">
  <img alt="license MIT" src="https://img.shields.io/badge/license-MIT-566361">
</p>

<p align="center"><a href="#quick-start">Quick start</a> · <a href="#using-it">Using it</a> · <a href="#how-it-works">How it works</a> · <a href="#troubleshooting">Troubleshooting</a> · <a href="#panduan-singkat-bahasa-indonesia">Bahasa Indonesia</a></p>

---

Practising a strategy on a live chart takes weeks of screen time per setup. Replay lets you go back to any day between 2020 and today, hide everything after it, and trade forward bar by bar as if it were live. You get dozens of setups in an evening, and a record of how each one went.

denslab·replay pulls the bars from the MetaTrader 5 terminal you already use, through MT5's built-in MCP server, and keeps them in a local SQLite file. Nothing leaves your machine and nothing is sent to your broker: every order in replay is simulated.

## Features

- **Live chart and replay on the same canvas.** The chart follows MT5 live. Press Replay, pick a date (or click a bar), and the future disappears.
- **Candles that form like live.** In replay, the candle on screen is built from the lowest timeframe you have synced. An H1 candle grows minute by minute when M1 data exists, so you see wicks form in order.
- **Play, step and jump.** Play at 1× to 32×, step one bar (→), close the current candle (Shift+→), step back one candle (←), or jump to a date. Stepping back restores the account as it was then: trades opened later are undone. Change timeframe mid-replay without losing your place.
- **Paper trading in live mode.** The trade panel and the price-line buttons also work on the live chart. Orders fill on live MT5 prices (walked through M1 bars as they update, so an order placed mid-bar only sees price after it). Each symbol has its own paper account, saved on the server; when you open the app again it first works through the bars it missed, so stops and targets hit while it was closed are applied. Replays keep their own separate account. Reset the paper account from the trade panel.
- **Trade from the price line.** In replay, the last-price line has ▲ (long) and ▼ (short) buttons. A click opens a market order with the stop 1.5 × ATR(14) away and the target at 2R, sized to the risk % in Settings. Drag the SL and TP lines to move them.
- **SMT divergence.** XAUUSD is paired with XAGUSD, NAS100 with the S&P 500. The correlated chart sits below with synced time, crosshair and zoom, and SMT swings are marked on both. In replay the detection only uses bars you have already seen.
- **Candle close countdown** under the last price on every timeframe, on both charts. Live it follows the clock; in replay it follows the replay cursor.
- **Indicators, off by default.** EMA 50/100/200, MACD (12, 26, 9), RSI (14) and fair value gaps from the 15m, 30m, 1h and 4h charts, switched on from the Indicators menu in the top bar.
- **IFVG setups with a checklist.** Marks inversion fair value gap setups with entry, stop, break-even and two targets, and shows a Checklist / Status box: Liquidity Sweep, HTF PDA Delivery, Volume, IFVG, Clear Targets and SMT. Off by default; see [IFVG checklist](#ifvg-checklist).
- **Drawing tools.** Trend line, ray, extended line, horizontal line and ray, vertical line, rectangle, Fibonacci retracement, long and short position, text and measure. Magnet snaps to OHLC. Drawings are stored per symbol, in price and time, so they stay put across timeframes. Undo and redo included.
- **Simulated trading.** Market, limit and stop orders with stop loss and take profit, sized by lots or by % risk. Spread comes from each MT5 bar or a fixed value. Drag SL/TP lines on the chart; turn a long/short drawing into an order in one click.
- **Statistics.** Net profit, win rate, profit factor, average R, expectancy, max drawdown, an equity curve, and results per session (Asia, London, New York). **Export CSV** saves the closed trades. Each trade records its spread assumption: `mt5` (the spread stored with each bar), `manual` (the fixed value from Settings) or `mixed` (the mode changed while it was open), plus the spread in points at entry and exit. Two people who replay the same day can compare their spread assumptions directly instead of guessing from screenshots.
- **Sessions you can save.** Save a replay with its trades and come back to it later.
- **Session shading** for Asia, London and New York, and a chart time zone of your choice.

## Requirements

- **Node.js 22.13 or newer.** It ships `node:sqlite`, so there is no native module to compile.
- **MetaTrader 5 build 6275 or newer** with the built-in MCP server. Any broker works; the setup wizard finds your broker's symbol names (`XAUUSD`, `XAUUSDm`, `XAUUSDc`, `USTEC`, `NAS100`, `US500`…).
- macOS, Windows or Linux. On macOS, MT5 under Wine exposes the MCP port on localhost.

## Quick start

```bash
git clone https://github.com/dendense/denslab-replay.git
cd denslab-replay
npm run setup
```

The setup wizard:

1. checks your Node version,
2. installs dependencies,
3. connects to MT5 (it asks for the MCP token and keeps it in `.env`, hidden as you type),
4. finds your broker's names for XAUUSD, NAS100, XAGUSD and S&P 500, with their digits and contract size,
5. asks for the date range (default 2020-01-01 → 2026-12-31) and timeframes,
6. offers to download the bars right away.

Then start the app:

```bash
npm run dev
```

Open <http://localhost:5178>.

To run it without the dev server:

```bash
npm run build && npm start
```

Open <http://localhost:5179>.

### Turning on the MT5 MCP server

1. In MetaTrader 5, open **Tools → Options → MCP**.
2. Enable the server. The default address is `http://127.0.0.1:22346/mcp`.
3. Copy the token. The wizard asks for it.
4. Make sure every symbol you want is **visible in Market Watch** (Ctrl+M, right-click, Symbols). MT5 only serves chart history for symbols shown there.

denslab·replay calls a short list of read-only MT5 tools: `get_time_information`, `terminal_get_info`, `get_marketwatch_symbols`, `get_chart_history`, and the `trade_order_calc_profit` calculator during setup. It never calls an order tool.

## Keep it running (macOS)

`npm run dev` stops when you close the terminal. To keep the app up all the time, install it as a launchd agent. It starts at login and launchd restarts it within about 10 seconds if it stops or crashes.

```bash
npm run service install       # builds the app, then starts it on http://localhost:5177
npm run service status        # running?, pid, restarts, MT5 connection
npm run service restart
npm run service logs          # last 40 lines of ~/Library/Logs/denslab-replay.log
npm run service uninstall
```

Use another port with `npm run service install -- --port 5200`. The service uses its own port, so `npm run dev` (5178/5179) can run next to it against the same database. After `git pull`, run `npm run service install` again to rebuild and reload. If you switch Node versions (nvm, fnm), reinstall too: the agent stores the path of the Node binary it was installed with.

If the service log shows `EPERM` or "Operation not permitted", macOS is blocking Node from reading the project folder. Move the project out of Documents/Desktop, or give Node access in System Settings → Privacy & Security → Files and Folders.

On Linux or Windows, run `npm run build && npm start` under systemd, pm2 or Task Scheduler.

## Using it

### Getting data

The **Data** dialog (database icon, top right) shows what is stored for every symbol and timeframe and syncs from MT5 with a progress bar. Sync is resumable: it only fetches what is missing before the first bar and after the last one. From the terminal:

```bash
npm run sync                                      # everything in config.json
npm run sync -- --symbols XAUUSD,XAGUSD --tf M1   # just some of it
```

Seven years of M5 to D1 for four symbols takes a few minutes. M1 is about 2.5 million bars per symbol, so it is left out of the first sync; add it when you want minute-by-minute candles. How far back M1 goes depends on your broker.

### Replay

1. Press **Replay** (or Shift+R).
2. Pick a date and time, use a session preset, choose a random weekday, or press **Pick bar on chart** and click a candle.
3. Step with → or press Space to play. The status bar shows the replay time and session.
4. Place orders from the panel on the right, or draw a long/short position and press **Place order**.
5. Press **Back to live** to leave replay. Press the save icon in the replay bar to keep the session.

Jumping forward walks every bar in between, so pending orders and stops still fill. Jumping back starts a fresh replay.

### Keyboard

| Key | Action |
| --- | --- |
| Space | Play / pause (replay) |
| → | One base bar forward |
| Shift+→ | Close the current candle |
| ← | Back one candle (account restored to that moment) |
| Shift+R | Start replay |
| T, H, V, R, F, L, S, M | Trend line, horizontal line, vertical line, rectangle, Fib, long, short, measure |
| Esc | Cursor tool, cancel drawing |
| Delete / Backspace | Remove the selected drawing |
| Ctrl/⌘+Z, Ctrl/⌘+Shift+Z | Undo, redo |

### How orders fill

Bars are bid prices, as in MT5; the ask is bid plus spread. Each bar is walked as a path: bullish bars open → low → high → close, bearish bars open → high → low → close. Pending orders, stops and targets are checked in that order, so a bar that touches both your stop and your target resolves by which one the path reaches first. A gap through a level fills at the open. R multiples use the risk at the stop when the trade opened.

This is a model of intrabar movement. The finer the base timeframe, the closer it gets to what happened.

### Indicators

All indicators start off. Turn them on from **Indicators** in the top bar; the choice is saved.

- **EMA 50, 100, 200** on closes, drawn on the price chart.
- **MACD (12, 26, 9)** and **RSI (14, Wilder)** each get their own pane under the price chart.
- **FVG 15M, 30M, 1H, 4H.** A fair value gap is a three-candle pattern: bullish when the low of candle 3 is above the high of candle 1, bearish when the high of candle 3 is below the low of candle 1. The zone runs from the middle candle to the right edge, and is removed once price trades through all of it. Thin gaps are hidden: a gap must be at least 0.5 × ATR(14) of its own timeframe, measured when it formed (Settings → FVG minimum size; about a quarter of all gaps pass on XAUUSD and NAS100). Pick "Show all gaps" to turn the filter off. Gaps from a higher timeframe are shown on any chart timeframe. In replay a gap appears only after its third candle has closed, and only bars before the cursor are used.

### IFVG checklist

Turn on **Indicators → IFVG setups** (M1 to H1). It is a review aid, not a signal service. A setup prints when a candle closes and all of this has happened, in order (short shown; long is the mirror image):

1. **Liquidity sweep.** Price trades above a swing high (5 bars each side), the last Asia or London high, or the previous day high.
2. **Fair value gap.** The move up into that high left a bullish gap.
3. **Inversion.** Within 15 candles of the sweep, a candle closes below that gap. With several gaps in the move, the newest one counts.
4. **HTF delivery** (can be turned off). Price tapped a bearish M15, M30, H1 or H4 gap that is still open.
5. **Not too late.** The candle has not closed past TP1.

The stop sits at the sweep wick. BE, TP1 and TP2 are the nearest liquidity levels on the other side.

| Checklist row | Met when |
| --- | --- |
| Liquidity Sweep | Always, for a printed setup (step 1) |
| HTF PDA Delivery | Step 4 holds |
| Volume | The inversion candle's tick volume is above the average of the 20 candles before it |
| IFVG | Always, for a printed setup (step 3) |
| Clear Targets | TP1 and TP2 exist and TP1 is at least 1R away |
| SMT | The correlated symbol did not take its own matching high or low. Needs the SMT chart |

A dash means the row could not be checked. The header shows the direction, the time the setup printed and its status: Active, TP1 hit, TP2 hit, Stopped, or Replaced by an opposite setup. If one candle touches both the stop and a target, the stop counts. Menu options: Require HTF delivery (on), Require SMT, Long only, Short only.

Asia is 00:00–08:00 UTC and London 08:00–14:30 UTC here (20:00–04:00 and 04:00–10:30 at UTC−4), which differs from the session shading. The thresholds are constants at the top of `src/lib/ifvg.ts`. Detection reads closed candles only, so replay shows what you would have seen live.

The idea follows the public description of [JW IFVG Indicator Pro](https://www.tradingview.com/v/GQxGs2x0/) by Jattwood11. Its source is closed, so this is an independent implementation: the Volume and Clear Targets rules are our own, and the two will not always print the same setups.

### SMT

A swing high or low is a fractal pivot with N bars on each side (Settings → SMT swing strength, default 5). Swings on the two charts are matched when they are within three bars of each other.

- **Bearish SMT**: at matching swing highs, one symbol makes a higher high and the other does not.
- **Bullish SMT**: at matching swing lows, one symbol makes a lower low and the other does not.

The lines connect the two swings on each chart. A pivot is only confirmed N bars after it forms, which is also how it works in replay.

## How it works

```
MetaTrader 5 ── MCP (read-only) ──▶ server/  ── SQLite (data/replay.db)
                                       │
                                       └── /api ──▶ React app (Vite)
                                                    ├─ Lightweight Charts + drawing primitive
                                                    ├─ replay feed (base-timeframe aggregation)
                                                    ├─ simulated broker
                                                    └─ SMT detector
```

| Path | What it does |
| --- | --- |
| `server/mt5.mjs` | MCP client for MT5, read-only tool list |
| `server/sync.mjs` | Resumable download into SQLite, CLI and API |
| `server/db.mjs` | Bars, settings, drawings and saved sessions |
| `server/index.mjs` | HTTP API, and serves `dist/` after a build |
| `src/replay/feed.ts` | Live and replay bar source, forming-candle aggregation |
| `src/replay/broker.ts` | Order fills, SL/TP, P&amp;L, statistics |
| `src/lib/exportCsv.ts` | Trade export with the spread assumption per trade |
| `src/replay/smt.ts` | Pivots and SMT divergence |
| `src/lib/indicators.ts` | EMA, MACD, RSI and fair value gaps |
| `src/lib/ifvg.ts` | IFVG setups, liquidity levels and the checklist |
| `src/chart/` | Chart controller, drawing tools and hit testing |
| `src/components/ui/` | Dens-UI components |
| `scripts/setup.mjs` | Install wizard |
| `scripts/doctor.mjs` | Health check: `npm run doctor` |
| `scripts/service.mjs` | macOS launchd agent: `npm run service install` |

### Configuration

`config.json` is written by the wizard. `config.example.json` shows every key:

```json
{
  "mt5": { "url": "http://127.0.0.1:22346/mcp" },
  "range": { "from": "2020-01-01", "to": "2026-12-31" },
  "timeframes": ["M1", "M3", "M5", "M15", "M30", "H1", "H4", "D1"],
  "symbols": {
    "XAUUSD": { "broker": "XAUUSDm", "label": "Gold", "digits": 3, "contractSize": 100, "pair": "XAGUSD", "role": "primary" }
  }
}
```

`role: "primary"` symbols get a tab in the top bar; `pair` names the symbol shown below for SMT. Add any other symbol the same way.

`.env` holds the MT5 token and optional ports (`API_PORT`, default 5179; `WEB_PORT`, default 5178). Both files are git-ignored.

### API

| Method and path | Returns |
| --- | --- |
| `GET /api/health` | MT5 connection state |
| `GET /api/config` | Symbols, timeframes, range |
| `GET /api/coverage` | Bars per symbol and timeframe |
| `GET /api/bars?symbol&tf&before&limit` | Bars before a time (also `from`, `from`+`to`) |
| `GET /api/latest?symbol&tf&since` | Newest bars, refreshed from MT5 |
| `GET/POST/DELETE /api/sync` | Sync status, start, stop |
| `GET/PUT/DELETE /api/sessions/:id` | Saved replay sessions |
| `GET/PUT /api/kv/:key` | Settings and drawings |

The server listens on 127.0.0.1 only.

## Development

```bash
npm run dev         # API with --watch + Vite
npm test            # unit tests: broker fills, SMT, resampling, indicators
npm run typecheck
npm run doctor      # Node, config, MT5, database
```

UI components come from [Dens-UI](https://dendense.github.io/dens-ui) (shadcn-style, copied into `src/components/ui`, yours to edit). The chart look takes after the OpenMarket chart: a tool rail on the left, symbol and interval chips on top, an OHLC legend, light up candles and orange down candles.

## Troubleshooting

**"MetaTrader 5 is not running, or its MCP server is off".** Start MT5, then Tools → Options → MCP and enable the server. `npm run doctor` tests the connection.

**"MT5 MCP rejected the token (401)".** The token changed. Copy it again and run `npm run setup`. After generating a new token, restart the MCP server in MT5.

**"… has no chart data in MT5".** The symbol is hidden. Show it in Market Watch (Ctrl+M, right-click, Symbols).

**A symbol starts later than 2020.** History depth is set by your broker, not by this app. On an Exness demo, for example, XAUUSD goes back to 2019 while USTEC, XAGUSD and US500 start in August 2022, so SMT before that date shows only one chart. Sync finds the first date MT5 has with a few D1 requests and starts there. The Data dialog shows the first stored bar for every series. To get deeper index history, point the symbols at an MT5 account with a broker that keeps more.

**Replay candles jump instead of growing.** Only the display timeframe is stored for that date. Sync M5 or M1.

## Disclaimer

For education and practice. Replay results are a simulation and do not predict live results. Nothing here is financial advice.

## Credits and license

- Charts: [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/), Apache-2.0. Copyright TradingView, Inc.
- UI: [Dens-UI](https://github.com/dendense/dens-ui), MIT.
- Icons: [Lucide](https://lucide.dev), ISC.

denslab·replay is MIT licensed. See [LICENSE](LICENSE).

---

## Panduan singkat (Bahasa Indonesia)

denslab·replay adalah aplikasi lokal untuk **replay chart dan backtest manual** XAUUSD dan NASDAQ, dengan **SMT** terhadap XAGUSD dan S&P 500. Data candle diambil dari terminal MetaTrader 5 milikmu lewat MCP bawaan MT5, lalu disimpan di SQLite lokal. Semua order di mode replay adalah simulasi, tidak ada yang dikirim ke broker.

**Instalasi**

```bash
git clone https://github.com/dendense/denslab-replay.git
cd denslab-replay
npm run setup
```

Wizard akan mengecek Node (minimal 22.13), memasang dependensi, menyambung ke MT5 (minta token MCP dari Tools → Options → MCP), mencari nama simbol broker-mu, lalu menawarkan unduh data 2020–2026.

**Menjalankan**

```bash
npm run dev
```

Buka <http://localhost:5178>.

**Jalan terus di background (macOS)**

`npm run service install` membangun aplikasi lalu memasangnya sebagai LaunchAgent di http://localhost:5177. Aplikasi otomatis jalan saat login dan di-restart oleh launchd kalau berhenti. Cek dengan `npm run service status`; hapus dengan `npm run service uninstall`. Setelah `git pull`, jalankan `npm run service install` lagi.

**Cara pakai**

- **Replay** (Shift+R): pilih tanggal dan jam, preset sesi, hari acak, atau klik bar di chart.
- **Spasi** untuk play/pause, **→** maju satu bar, **Shift+→** tutup candle berjalan.
- Order Market/Limit/Stop dengan SL/TP, ukuran lot atau % risiko. Garis SL/TP bisa digeser di chart.
- Tool Long/Short bisa langsung dijadikan order lewat tombol **Place order**.
- Hitung mundur candle close tampil di bawah harga terakhir pada setiap TF. Di replay, hitungannya mengikuti kursor replay.
- Menu **Indicators** di top bar: EMA 50/100/200, MACD, RSI, dan FVG 15M/30M/1H/4H. Semua mati secara default. FVG tipis disembunyikan: gap minimal 0,5 × ATR(14) di TF-nya (atur di Settings → FVG minimum size).
- **Indicators → IFVG setups**: menandai setup IFVG (M1–H1) beserta box Checklist/Status: Liquidity Sweep, HTF PDA Delivery, Volume, IFVG, Clear Targets, SMT. Arahkan kursor ke tiap baris untuk melihat alasannya. Ini alat bantu review, bukan sinyal.
- Statistik: net profit, win rate, profit factor, rata-rata R, drawdown, kurva equity, hasil per sesi.
- Simbol harus tampil di **Market Watch** MT5 supaya history-nya bisa diambil.

Untuk latihan dan edukasi, bukan saran keuangan.
