# Deddy Super Terminal

Terminal pasar profesional (crypto, saham, komoditas, FX) dengan **dua engine chart**,
**70+ indikator**, **alat menggambar selengkap TradingView-class**, trading simulasi,
dan akun lokal. Berbasis React + Vite + Express dan **bisa diinstall sebagai Web App
(PWA) fullscreen** ke perangkat.

> Engine chart utama: **Vela™** (`@luxalgo/vela` by LuxAlgo, Apache-2.0) — logika
> pembuatan chart mengikuti Vela: workspace lengkap dalam satu panggilan, provider
> data pluggable, gambar & indikator tersimpan otomatis. Atribusi Vela tetap
> ditampilkan di pojok kiri-bawah chart sesuai ketentuan lisensi (lihat `NOTICE`).

## Engine Chart: Vela™ (default) & Klasik

Ganti engine kapan saja lewat tombol **VST / KL** di toolbar kanan-atas (preferensi
tersimpan per perangkat). State pasar (simbol, timeframe) tetap sinkron di kedua engine.

### Fitur Vela yang terintegrasi (semua fitur chart Vela)

- **Workspace lengkap** — topbar (simbol, timeframe, style, indikator, undo/redo,
  alert, data window, object tree, screenshot, fullscreen), status line OHLC,
  watermark simbol, bottom bar (rentang 1D–ALL, jam, timezone).
- **70+ indikator bawaan** — MA/EMA/WMA family, Bollinger Bands, RSI, MACD,
  Stochastic, ATR, ADX, SuperTrend, VWAP, Pivot Points, volume studies, dan lainnya
  (menu **Indicators** di topbar Vela, lengkap dengan dialog pengaturan + persist).
- **Alat menggambar selengkap Vela** — trendline/ray/extended/hline/vline, box,
  ellipse, triangle, polyline, freehand, parallel/disjoint/regression channel,
  keluarga Fibonacci (retracement, extension, channel, arcs, circles, fan, spiral,
  time zones, wedge, speed fan), Gann box/fan/square, keluarga pitchfork, pola
  harmonic (XABCD, Gartley, Bat, Butterfly, Crab, Cypher, Shark) + Head & Shoulders
  + Elliott, price action (Fair Value Gap, Order Block, Likuiditas), anotasi (teks,
  catatan, callout, price label, stempel, highlighter, panah), measure & posisi
  long/short. Semua bisa diedit, dikunci, di-undo, dan otomatis tersimpan.
- **Semua API data bawaan Vela** — `BinanceProvider` (spot + perpetual `SYMBOL.P`),
  `CoinbaseProvider` (Exchange, ratusan produk), `HyperliquidProvider` (perp, spot,
  HIP-3 builder dex) — plus **jembatan `DEDDY` kustom** yang menghubungkan 17 sumber
  data finansial milik terminal (OKX, Bybit, Kraken, Gate, Bitget, KuCoin, CoinGecko,
  Frankfurter/ECB, fawazahmed0 FX, dst.) ke chart Vela sebagai `DataProvider`.
- **Persistence** — layout, indikator, gambar, style, timezone tersimpan di
  localStorage dan dipulihkan otomatis.
- **Overlay order** — order paper-trading aktif (Entry/TP/SL/LIQ) digambar sebagai
  garis harga pada chart Vela (native indicator legend-less `deddy.orders`).

Sesuai kebutuhan proyek: fitur **heatmap** dan **UI primitives Vela** *tidak*
diintegrasikan — UI terminal tetap 100% milik Deddy ST.

## Fitur Terminal (tetap & ter-update)

- Chart klasik (lightweight-charts) dengan overlay khusus: struktur pasar SMC,
  VWAP bands, volume profile, zona horizontal, panah order — tetap tersedia lewat
  tombol engine **KL**.
- Trading simulasi (paper trading) dengan margin/leverage, TP/SL otomatis,
  likuidasi, dan riwayat.
- Akun lokal (database perangkat), watchlist/favorit, workspace tersimpan.
- Pencarian aset lintas 17 penyedia data, harga live Binance + penyedia finansial.
- Fitur AI (opsional, via `GEMINI_API_KEY`).

## Fitur PWA (Install ke Perangkat)

- Pop-up instalasi otomatis saat browser menandai aplikasi bisa diinstall
  (Chrome/Edge/Android/ChromeOS), plus tombol mengambang **Install App**.
- Panduan instalasi manual untuk **iOS Safari**.
- Setelah diinstall, aplikasi terbuka **fullscreen penuh** (kiri, kanan, atas,
  bawah) tanpa bilah alamat — manifest `display: fullscreen` +
  `display_override: ['fullscreen', 'standalone']`.
- Logo & nama aplikasi: **Deddy ST** (ikon digenerate otomatis saat build dari
  `public/icon.svg` + `scripts/generate-pwa-icons.mjs`, termasuk varian maskable).

## Struktur Proyek

```
.
├── index.html                     # Shell HTML + splash premount
├── src/
│   ├── main.tsx                   # Entry React + registerSW + PWAInstallGate
│   ├── App.tsx                    # Shell terminal + engine switch (VST/KL)
│   ├── components/
│   │   ├── VelaChartPanel.tsx     # Integrasi Vela™ workspace (lazy-loaded)
│   │   ├── TerminalChart.tsx      # Engine klasik (lightweight-charts)
│   │   ├── PWAInstallModal.tsx    # Pop-up instalasi web app
│   │   ├── PWAInstallGate.tsx     # Tombol install mengambang + auto pop-up
│   │   └── ...
│   ├── vela/
│   │   ├── marketMap.ts           # Pemetaan simbol/timeframe terminal ↔ Vela
│   │   ├── finProvider.ts         # DataProvider "DEDDY" (17 sumber finansial)
│   │   ├── deddyOverlays.ts       # Overlay garis harga order paper-trading
│   │   └── theme.ts               # Tema Vela aesthetic Deddy ST
│   ├── services/                  # Binance API, financial sources, paper trading,
│   │                              # auth lokal, database perangkat, sound engine
│   └── chart/                     # Primitives engine klasik
├── server.ts                      # Express: static dist + proxy Binance/finansial
├── server/                        # Modul proxy (financial & binance)
├── api/                           # Serverless proxy (Vercel-compatible)
├── public/icon.svg                # Sumber desain ikon Deddy ST
├── scripts/generate-pwa-icons.mjs # Generator ikon PWA (tanpa dependency)
├── vite.config.ts                 # Vite + vite-plugin-pwa (manifest, workbox)
├── NOTICE                         # Atribusi Vela™ / penyedia data
└── package.json
```

Ikon PWA (`pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`,
`apple-touch-icon.png`) digenerate otomatis oleh `prebuild` setiap kali build,
jadi repo tetap ringkas tanpa file biner.

## Menjalankan Lokal

```bash
bun install          # atau: npm install
bun run dev          # dev server (http://localhost:3000)
```

## Build & Deploy Produksi

Aplikasi ini **butuh server** (proxy data Binance/finansial, WebSocket), jadi
tidak bisa hanya di-deploy sebagai file statis.

```bash
bun install          # atau: npm install
bun run build        # menghasilkan dist/ + manifest.webmanifest + sw.js
```

Serve hasil build dengan server Express:

```bash
NODE_ENV=production PORT=3000 bun run start
# atau dengan npm:
NODE_ENV=production PORT=3000 npm run start
```

Variabel lingkungan (lihat `.env.example`):

- `PORT` — port server (default 3000)
- `GEMINI_API_KEY` — opsional, untuk fitur AI
- `NODE_ENV=production` — wajib agar Express menyajikan `dist/`

### Deploy Docker

```bash
docker build -t deddy-super-terminal .
docker run -p 3000:3000 -e NODE_ENV=production deddy-super-terminal
```

### Deploy ke VPS

```bash
git clone https://github.com/Azaxim-pro/Deddy_Super_terminal.git
cd Deddy_Super_terminal
bun install && bun run build
NODE_ENV=production PORT=3000 pm2 start "bun run start" --name deddy-terminal
```

### Catatan

- PWA dianggap *installable* saat di-serve via **HTTPS** (atau localhost) dengan
  manifest valid + service worker terdaftar — semua sudah disiapkan.
- Data chart crypto mengalir langsung dari API publik Binance/Coinbase/Hyperliquid
  (tanpa API key); sumber finansial lain melewati proxy server bawaan.

## Lisensi & Atribusi

Kode proyek ini milik pemiliknya. Engine chart **Vela™** (@luxalgo/vela) dilisensikan
Apache-2.0 oleh LuxAlgo — watermark atribusi Vela dipertahankan di setiap chart dan
kredit lengkap ada di `NOTICE`.
