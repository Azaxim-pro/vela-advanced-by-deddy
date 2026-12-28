// financialSources.ts — Registry, metadata akses transparan, katalog live dinamis,
// dan pembuat instrumen kustom untuk seluruh 21 API publik TANPA API key dari
// laporan riset (+ sumber referensi legacy non-key yang dipertahankan).
//
// Catatan:
// - Binance Spot & Futures tetap memakai pipeline khusus (/api/market + SSE/WS).
// - Setiap instrumen menyimpan metadata akses jujur (official / wrapper / dex-pool
//   / reference / keyless-limited / downloader) dan volumeType asli.
// - Instrumen hasil katalog live & input kustom disimpan dalam registry runtime
//   agar kedua engine chart (Klasik & Vela) selalu dapat me-resolve simbolnya.

import type { Timeframe, VolumeType } from '../types/market';

export type FinGroup =
  | 'exchange'
  | 'multi-asset'
  | 'dex'
  | 'crypto-agg'
  | 'fx'
  | 'macro'
  | 'regulator'
  | 'stats';

export type FinAccessTier =
  | 'official'
  | 'unofficial-wrapper'
  | 'dex-pool'
  | 'keyless-limited'
  | 'reference'
  | 'downloader';

export type FinAuth = 'none';

export type FinSourceId =
  // 11 non-Binance crypto exchanges from PDF (+ Binance documented separately)
  | 'okx'
  | 'bybit'
  | 'coinbase'
  | 'kraken'
  | 'gate'
  | 'bitfinex'
  | 'bitget'
  | 'kucoin'
  | 'mexc'
  | 'poloniex'
  | 'cryptocom'
  // 3 multi-asset sources from PDF
  | 'biquote'
  | 'dukascopy'
  | 'yahoo'
  // 3 DEX / on-chain / aggregators from PDF (+ legacy coingecko)
  | 'geckoterminal'
  | 'dexpaprika'
  | 'coinpaprika'
  | 'coingecko'
  // 3 reference / macro from PDF (+ legacy fawaz)
  | 'frankfurter'
  | 'bankofcanada'
  | 'worldbank'
  | 'fawaz'
  // Legacy keyless stats / regulatory
  | 'eurostat'
  | 'ustreasury'
  | 'sec'
  | 'cftc';

export interface FinSourceMeta {
  id: FinSourceId;
  label: string;
  group: FinGroup;
  auth: FinAuth;
  accessTier: FinAccessTier;
  accessLabel: string;
  attribution: string;
  rateLimit: string;
  host: string;
  base: string;
  badge: string;
  /** true bila sumber bisa dipilih sebagai aset chart */
  chartable: boolean;
  /** true bila termasuk 21 sumber utama pada laporan riset 28 Des 2026 */
  inPdfReport: boolean;
  /** Daftar timeframe native yang didokumentasikan API */
  nativeTimeframes: Timeframe[];
  /** Apakah mendukung agregasi sub-menit (5s/10s/15s/30s) dari 1s/tick/trade */
  supportsSubMinuteAgg: boolean;
  /** Jenis volume jujur untuk sumber ini */
  volumeType: VolumeType;
  /** true bila endpoint katalog live tersedia */
  hasLiveCatalog: boolean;
  /** Format petunjuk input simbol kustom */
  symbolHint: string;
  /** Catatan batasan penting yang ditampilkan transparan di UI */
  caveat: string;
  /** Endpoint ringan untuk tombol uji status manual di modal Info */
  probePath?: string;
  /** URL WS publik (informasional / bridge masa depan) */
  wsUrl?: string;
}

const ACCESS_LABEL: Record<FinAccessTier, string> = {
  official: 'Publik Resmi',
  'unofficial-wrapper': 'Wrapper Tidak Resmi',
  'dex-pool': 'DEX Pool Publik',
  'keyless-limited': 'Terbatas Keyless',
  reference: 'Data Referensi',
  downloader: 'Downloader Lokal',
};

export function getAccessTierLabel(tier: FinAccessTier): string {
  return ACCESS_LABEL[tier];
}

export const FIN_SOURCES: ReadonlyArray<FinSourceMeta> = [
  // ---- Bursa Crypto (11 non-Binance) ----
  {
    id: 'gate',
    label: 'Gate.io Spot',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'Gate.io API v4',
    rateLimit: '200 req/10s per rute/IP · maks 1.000 bar',
    host: 'api.gateio.ws',
    base: '/api/v4',
    badge: '#22D3EE',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1s', '10s', '1m', '5m', '15m', '30m', '1h', '4h', '8h', '1d', '1w', '1M'],
    supportsSubMinuteAgg: true,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'BTC_USDT',
    caveat: 'REST mendukung 1s & 10s native; WebSocket candle dimulai dari 10s. 5s/15s/30s diagregasi dari 1s REST.',
    probePath: '/spot/tickers?currency_pair=BTC_USDT',
    wsUrl: 'wss://api.gateio.ws/ws/v4/',
  },
  {
    id: 'okx',
    label: 'OKX',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'OKX Public API v5',
    rateLimit: '40 req/2s per IP (candles) · maks 1.440 terbaru',
    host: 'www.okx.com',
    base: '/api/v5',
    badge: '#0BA6D9',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '2d', '3d', '1w', '1M', '3M'],
    supportsSubMinuteAgg: true,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'BTC-USDT',
    caveat: '1s memakai history-candles (histori ~3 bulan). 5s/10s/15s/30s diagregasi dari bar 1s.',
    probePath: '/market/ticker?instId=BTC-USDT',
    wsUrl: 'wss://ws.okx.com:8443/ws/v5/public',
  },
  {
    id: 'bybit',
    label: 'Bybit V5',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'Bybit Public API v5',
    rateLimit: '600 req/5s per IP · maks 1.000 bar',
    host: 'api.bybit.com',
    base: '/v5',
    badge: '#F7A600',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w', '1M'],
    supportsSubMinuteAgg: true,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'BTCUSDT',
    caveat: 'Tidak ada native sub-menit. 5s/10s/15s/30s dirakit dari endpoint recent-trade secara live.',
    probePath: '/market/tickers?category=spot&symbol=BTCUSDT',
    wsUrl: 'wss://stream.bybit.com/v5/public/spot',
  },
  {
    id: 'kucoin',
    label: 'KuCoin Spot',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'KuCoin Public API',
    rateLimit: 'Maks 1.500 bar/request',
    host: 'api.kucoin.com',
    base: '',
    badge: '#34D399',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '1w', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'BTC-USDT',
    caveat: 'startAt/endAt memakai detik Unix. Interval sepi transaksi dapat kosong.',
    probePath: '/api/v1/market/orderbook/level1?symbol=BTC-USDT',
    wsUrl: 'wss://ws-api-spot.kucoin.com',
  },
  {
    id: 'kraken',
    label: 'Kraken Spot',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'Kraken Public API',
    rateLimit: '~1 req/s disarankan · maks 720 OHLC',
    host: 'api.kraken.com',
    base: '/0/public',
    badge: '#7C5CFF',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '15d'],
    supportsSubMinuteAgg: true,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'XBTUSD',
    caveat: 'OHLC maks 720 bar selesai + berjalan. Trades endpoint maks 1.000 trade untuk agregasi 5s–30s.',
    probePath: '/Ticker?pair=XBTUSD',
    wsUrl: 'wss://ws.kraken.com/v2',
  },
  {
    id: 'coinbase',
    label: 'Coinbase Exchange',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'Coinbase Exchange API',
    rateLimit: '10 req/s per IP · maks 300 bar',
    host: 'api.exchange.coinbase.com',
    base: '',
    badge: '#3B82F6',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '5m', '15m', '1h', '6h', '1d'],
    supportsSubMinuteAgg: true,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'BTC-USD',
    caveat: 'Maks 300 bar/request; interval tanpa trade tidak diterbitkan. Sub-menit dari stream/trade.',
    probePath: '/products/BTC-USD/ticker',
    wsUrl: 'wss://ws-feed.exchange.coinbase.com',
  },
  {
    id: 'bitfinex',
    label: 'Bitfinex',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'Bitfinex Public API v2',
    rateLimit: '30 req/menit · default 100, maks 10.000 bar',
    host: 'api-pub.bitfinex.com',
    base: '/v2',
    badge: '#10B981',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '5m', '15m', '30m', '1h', '3h', '6h', '12h', '1d', '1w', '14d', '1M'],
    supportsSubMinuteAgg: true,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'tBTCUSD',
    caveat: 'Format simbol memakai awalan "t" (mis. tBTCUSD). Rate limit publik ketat 30 req/menit.',
    probePath: '/ticker/tBTCUSD',
    wsUrl: 'wss://api-pub.bitfinex.com/ws/2',
  },
  {
    id: 'bitget',
    label: 'Bitget Spot',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'Bitget Public API v2',
    rateLimit: '20 req/s per IP',
    host: 'api.bitget.com',
    base: '',
    badge: '#67E8F9',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '6h', '12h', '1d', '3d', '1w', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'BTCUSDT',
    caveat: 'Parameter granularity memakai string panjang seperti 1min, 1day, 1week.',
    probePath: '/api/v2/spot/market/tickers?symbol=BTCUSDT',
    wsUrl: 'wss://ws.bitget.com/v2/ws/public',
  },
  {
    id: 'mexc',
    label: 'MEXC Spot',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'MEXC Spot API v3',
    rateLimit: 'Default 500, maks 1.000 bar',
    host: 'api.mexc.com',
    base: '/api/v3',
    badge: '#06B6D4',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'BTCUSDT',
    caveat: 'Format interval 1h memakai "60m" pada endpoint Spot V3. Tidak ada native sub-menit.',
    probePath: '/ticker/price?symbol=BTCUSDT',
  },
  {
    id: 'poloniex',
    label: 'Poloniex Spot',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'Poloniex Public Market API',
    rateLimit: 'Default 100, maks 500 bar',
    host: 'api.poloniex.com',
    base: '',
    badge: '#14B8A6',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '5m', '10m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '3d', '1w', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'BTC_USDT',
    caveat: 'Format interval memakai enum huruf besar (MINUTE_1, HOUR_1, DAY_1, dst.).',
    probePath: '/markets/BTC_USDT/price',
    wsUrl: 'wss://ws.poloniex.com/ws/public',
  },
  {
    id: 'cryptocom',
    label: 'Crypto.com Exchange',
    group: 'exchange',
    auth: 'none',
    accessTier: 'official',
    accessLabel: ACCESS_LABEL.official,
    attribution: 'Crypto.com Exchange Public API v1',
    rateLimit: 'Default 25 bar · gunakan start_ts/end_ts',
    host: 'api.crypto.com',
    base: '/exchange/v1',
    badge: '#60A5FA',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d', '1w', '14d', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'base_trade',
    hasLiveCatalog: true,
    symbolHint: 'BTC_USDT',
    caveat: 'Tidak ada interval sub-menit resmi. Default hanya 25 candle kecuali rentang diminta.',
    probePath: '/public/get-tickers?instrument_name=BTC_USDT',
    wsUrl: 'wss://stream.crypto.com/exchange/v1/market',
  },

  // ---- Multi-Aset: Forex, Emas, Indeks, Komoditas, Saham (3) ----
  {
    id: 'biquote',
    label: 'biquote (FX / XAUUSD / CFD)',
    group: 'multi-asset',
    auth: 'none',
    accessTier: 'unofficial-wrapper',
    accessLabel: ACCESS_LABEL['unofficial-wrapper'],
    attribution: 'biquote.io public feed (indikatif MT5)',
    rateLimit: 'Rolling OHLC: M1 300, M5 288, M15/M30 192, H1 168, H4 180, D1 500',
    host: 'biquote.io',
    base: '/api',
    badge: '#F59E0B',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '5m', '15m', '30m', '1h', '4h', '1d'],
    supportsSubMinuteAgg: true,
    volumeType: 'tick_count',
    hasLiveCatalog: true,
    symbolHint: 'XAUUSD',
    caveat: 'Volume bersifat tick volume/indikatif (bukan volume bursa terpusat). Tick update tersampel, bukan setiap perubahan bid/ask.',
    probePath: '/XAUUSD',
  },
  {
    id: 'dukascopy',
    label: 'Dukascopy Node (Historis)',
    group: 'multi-asset',
    auth: 'none',
    accessTier: 'downloader',
    accessLabel: ACCESS_LABEL.downloader,
    attribution: 'dukascopy-node CLI / library lokal',
    rateLimit: 'Tidak berlaku — downloader historis lokal, bukan REST API',
    host: 'localhost',
    base: '',
    badge: '#94A3B8',
    chartable: false,
    inPdfReport: true,
    nativeTimeframes: ['1s', '1m', '5m', '15m', '30m', '1h', '4h', '1d', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'tick_count',
    hasLiveCatalog: false,
    symbolHint: 'eurusd',
    caveat: 'Bukan endpoint REST publik dengan SLA. Tidak dijalankan via web proxy demi keamanan. Gunakan CLI lokal atau fallback ke biquote / Frankfurter / BoC.',
    probePath: '/status',
  },
  {
    id: 'yahoo',
    label: 'Yahoo Finance (Saham / IDX / FX)',
    group: 'multi-asset',
    auth: 'none',
    accessTier: 'unofficial-wrapper',
    accessLabel: ACCESS_LABEL['unofficial-wrapper'],
    attribution: 'Yahoo Finance chart endpoint (tidak resmi)',
    rateLimit: 'Tidak resmi — rawan 429 / challenge cookie-crumb',
    host: 'query1.finance.yahoo.com',
    base: '',
    badge: '#A78BFA',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '2m', '5m', '15m', '30m', '1h', '90m', '1d', '5d', '1w', '1M', '3M'],
    supportsSubMinuteAgg: false,
    volumeType: 'base_trade',
    hasLiveCatalog: false,
    symbolHint: 'AAPL atau BBCA.JK atau ^JKSE',
    caveat: 'Endpoint tidak resmi (intraday dibatasi ~60 hari). Jangan dijadikan feed eksekusi atau sumber tunggal IDX/BEI.',
    probePath: '/v8/finance/chart/AAPL?range=1d&interval=5m',
  },

  // ---- DEX & On-Chain / Agregator (3 + legacy coingecko) ----
  {
    id: 'geckoterminal',
    label: 'GeckoTerminal (DEX Pools)',
    group: 'dex',
    auth: 'none',
    accessTier: 'dex-pool',
    accessLabel: ACCESS_LABEL['dex-pool'],
    attribution: 'GeckoTerminal Public API v2',
    rateLimit: 'Publik terbatas (cache/rate limit) · maks 1.000 bar',
    host: 'api.geckoterminal.com',
    base: '/api/v2',
    badge: '#84CC16',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1m', '5m', '15m', '1h', '4h', '12h', '1d'],
    supportsSubMinuteAgg: false,
    volumeType: 'quote_trade',
    hasLiveCatalog: true,
    symbolHint: 'eth/0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
    caveat: 'Data OHLCV per pool likuiditas spesifik (bukan agregat seluruh pasar). Satu token dapat memiliki banyak pool berbeda.',
    probePath: '/networks?page=1',
  },
  {
    id: 'dexpaprika',
    label: 'DexPaprika (DEX Keyless)',
    group: 'dex',
    auth: 'none',
    accessTier: 'keyless-limited',
    accessLabel: ACCESS_LABEL['keyless-limited'],
    attribution: 'DexPaprika Public API',
    rateLimit: 'Keyless terbatas: 1h+ selama 24 jam terakhir',
    host: 'api.dexpaprika.com',
    base: '',
    badge: '#E879F9',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1h', '6h', '12h', '1d'],
    supportsSubMinuteAgg: false,
    volumeType: 'quote_trade',
    hasLiveCatalog: false,
    symbolHint: 'ethereum/0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
    caveat: 'Akses tanpa API key dibatasi resolusi 1h ke atas dan jendela 24 jam terakhir (riwayat lebih dalam butuh paket berbayar).',
    probePath: '/networks',
  },
  {
    id: 'coinpaprika',
    label: 'CoinPaprika',
    group: 'crypto-agg',
    auth: 'none',
    accessTier: 'keyless-limited',
    accessLabel: ACCESS_LABEL['keyless-limited'],
    attribution: 'Powered by CoinPaprika',
    rateLimit: 'Free keyless: 20.000 req/bulan/IP · 2.000 aset',
    host: 'api.coinpaprika.com',
    base: '/v1',
    badge: '#A3E635',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1d'],
    supportsSubMinuteAgg: false,
    volumeType: 'quote_trade',
    hasLiveCatalog: true,
    symbolHint: 'btc-bitcoin',
    caveat: 'Historis harian gratis dari endpoint tickers/historical (close-only); OHLCV gratis hanya full-day terakhir.',
    probePath: '/coins/btc-bitcoin/ohlcv/latest',
  },
  {
    id: 'coingecko',
    label: 'CoinGecko (Legacy Publik)',
    group: 'crypto-agg',
    auth: 'none',
    accessTier: 'keyless-limited',
    accessLabel: ACCESS_LABEL['keyless-limited'],
    attribution: 'Powered by CoinGecko',
    rateLimit: 'Publik 5–15 call/menit (variabel)',
    host: 'api.coingecko.com',
    base: '/api/v3',
    badge: '#8AE234',
    chartable: true,
    inPdfReport: false,
    nativeTimeframes: ['1d', '1w', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'none',
    hasLiveCatalog: false,
    symbolHint: 'bitcoin',
    caveat: 'Legacy tanpa key (CoinGecko Demo sekarang memakai API key). Dipertahankan sebagai fallback agregat harian.',
    probePath: '/simple/price?ids=bitcoin&vs_currencies=usd',
  },

  // ---- Referensi & Makro (3 + legacy) ----
  {
    id: 'frankfurter',
    label: 'Frankfurter (Kurs Referensi v2)',
    group: 'fx',
    auth: 'none',
    accessTier: 'reference',
    accessLabel: ACCESS_LABEL.reference,
    attribution: 'Frankfurter — 219 mata uang + 39 aset bank sentral',
    rateLimit: 'Tanpa kuota numerik publik · seri sejak 1948',
    host: 'api.frankfurter.dev',
    base: '',
    badge: '#FBBF24',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1d', '1w', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'none',
    hasLiveCatalog: false,
    symbolHint: 'USDIDR',
    caveat: 'Kurs referensi harian (bukan bid/ask eksekusi broker). Pengelompokan mingguan/bulanan hanya agregasi observasi harian.',
    probePath: '/v2/rates?base=USD&quotes=IDR,EUR',
  },
  {
    id: 'bankofcanada',
    label: 'Bank of Canada Valet',
    group: 'fx',
    auth: 'none',
    accessTier: 'reference',
    accessLabel: ACCESS_LABEL.reference,
    attribution: 'Bank of Canada Valet API',
    rateLimit: 'Tanpa cap universal · gunakan cache',
    host: 'www.bankofcanada.ca',
    base: '/valet',
    badge: '#F87171',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1d', '1w', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'none',
    hasLiveCatalog: true,
    symbolHint: 'FXUSDCAD',
    caveat: 'Seri kurs & statistik bank sentral (bukan candle intraday). Pastikan kode seri valid (mis. FXUSDCAD, FXEURCAD).',
    probePath: '/observations/FXUSDCAD/json?recent=5',
  },
  {
    id: 'worldbank',
    label: 'World Bank Indicators',
    group: 'macro',
    auth: 'none',
    accessTier: 'reference',
    accessLabel: ACCESS_LABEL.reference,
    attribution: 'The World Bank — Open Data',
    rateLimit: 'Tanpa cap universal · gunakan cache',
    host: 'api.worldbank.org',
    base: '/v2',
    badge: '#60A5FA',
    chartable: true,
    inPdfReport: true,
    nativeTimeframes: ['1Y'],
    supportsSubMinuteAgg: false,
    volumeType: 'none',
    hasLiveCatalog: false,
    symbolHint: 'IDN/FP.CPI.TOTL.ZG',
    caveat: 'Indikator makro tahunan/triwulanan (bukan feed harga pasar intraday). Nilai historis dapat direvisi penerbit.',
    probePath: '/country/IDN/indicator/FP.CPI.TOTL.ZG?format=json&per_page=5',
  },
  {
    id: 'fawaz',
    label: 'fawazahmed0 Currency CDN',
    group: 'fx',
    auth: 'none',
    accessTier: 'reference',
    accessLabel: ACCESS_LABEL.reference,
    attribution: '@fawazahmed0 currency-api (CC0-1.0)',
    rateLimit: 'Static CDN — tanpa rate limit',
    host: 'cdn.jsdelivr.net',
    base: '',
    badge: '#FCD34D',
    chartable: true,
    inPdfReport: false,
    nativeTimeframes: ['1d', '1w', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'none',
    hasLiveCatalog: false,
    symbolHint: 'USDIDR',
    caveat: 'Legacy CDN harian statis per tanggal. Tanpa volume transaksi.',
    probePath: '/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
  },
  {
    id: 'eurostat',
    label: 'Eurostat',
    group: 'stats',
    auth: 'none',
    accessTier: 'reference',
    accessLabel: ACCESS_LABEL.reference,
    attribution: 'Eurostat Dissemination API',
    rateLimit: 'Gratis · update 2x sehari',
    host: 'ec.europa.eu',
    base: '/eurostat/api/dissemination/statistics/1.0/data',
    badge: '#93C5FD',
    chartable: false,
    inPdfReport: false,
    nativeTimeframes: ['1M', '1Y'],
    supportsSubMinuteAgg: false,
    volumeType: 'none',
    hasLiveCatalog: false,
    symbolHint: 'prc_hicp_manr',
    caveat: 'API statistik Uni Eropa (legacy pendukung, bukan seri chart OHLC).',
  },
  {
    id: 'ustreasury',
    label: 'U.S. Treasury Fiscal Data',
    group: 'macro',
    auth: 'none',
    accessTier: 'reference',
    accessLabel: ACCESS_LABEL.reference,
    attribution: 'U.S. Department of the Treasury',
    rateLimit: 'Tanpa cap universal',
    host: 'api.fiscaldata.treasury.gov',
    base: '/services/api/fiscal_service',
    badge: '#9CA3AF',
    chartable: false,
    inPdfReport: false,
    nativeTimeframes: ['1d', '1M'],
    supportsSubMinuteAgg: false,
    volumeType: 'none',
    hasLiveCatalog: false,
    symbolHint: 'debt_to_penny',
    caveat: 'Data fiskal AS (legacy pendukung, bukan seri chart OHLC).',
  },
  {
    id: 'sec',
    label: 'SEC EDGAR',
    group: 'regulator',
    auth: 'none',
    accessTier: 'reference',
    accessLabel: ACCESS_LABEL.reference,
    attribution: 'U.S. Securities and Exchange Commission',
    rateLimit: 'Fair access 10 req/s · wajib User-Agent',
    host: 'data.sec.gov',
    base: '',
    badge: '#FCA5A5',
    chartable: false,
    inPdfReport: false,
    nativeTimeframes: ['3M', '1Y'],
    supportsSubMinuteAgg: false,
    volumeType: 'none',
    hasLiveCatalog: false,
    symbolHint: 'CIK0000320193',
    caveat: 'Filing regulator AS (legacy pendukung, bukan seri chart OHLC).',
  },
  {
    id: 'cftc',
    label: 'CFTC COT',
    group: 'regulator',
    auth: 'none',
    accessTier: 'reference',
    accessLabel: ACCESS_LABEL.reference,
    attribution: 'U.S. Commodity Futures Trading Commission',
    rateLimit: 'Socrata throttling berlaku',
    host: 'publicreporting.cftc.gov',
    base: '/resource',
    badge: '#FECACA',
    chartable: false,
    inPdfReport: false,
    nativeTimeframes: ['1w'],
    supportsSubMinuteAgg: false,
    volumeType: 'none',
    hasLiveCatalog: false,
    symbolHint: '6dca-aqww',
    caveat: 'Laporan posisi mingguan CFTC (legacy pendukung, bukan seri chart OHLC).',
  },
];

export const FIN_SOURCE_BY_ID: Record<FinSourceId, FinSourceMeta> = FIN_SOURCES.reduce(
  (acc, s) => {
    acc[s.id] = s;
    return acc;
  },
  {} as Record<FinSourceId, FinSourceMeta>,
);

export const GROUP_LABELS: Record<FinGroup, string> = {
  exchange: 'Bursa Crypto',
  'multi-asset': 'Multi-Aset (FX / Emas / Saham)',
  dex: 'DEX & Pool Likuiditas',
  'crypto-agg': 'Agregator Crypto',
  fx: 'FX & Referensi Bank Sentral',
  macro: 'Makro & Statistik Global',
  regulator: 'Regulator (AS)',
  stats: 'Statistik Resmi',
};

/** Metadata ringkas Binance (berjalan via pipeline /api/market tersendiri). */
export const BINANCE_OVERVIEW_META = {
  id: 'binance' as const,
  label: 'Binance Spot & Futures',
  group: 'exchange' as const,
  auth: 'none' as const,
  accessTier: 'official' as FinAccessTier,
  accessLabel: ACCESS_LABEL.official,
  attribution: 'Binance Market Data Public (data-api.binance.vision)',
  rateLimit: 'REST maks 1.000 bar · WS kline 1s & aggTrade live',
  nativeTimeframes: [
    '1s', '1m', '3m', '5m', '15m', '30m',
    '1h', '2h', '4h', '6h', '8h', '12h',
    '1d', '3d', '1w', '1M',
  ] as Timeframe[],
  supportsSubMinuteAgg: true,
  volumeType: 'base_trade' as VolumeType,
  caveat: 'Pipeline utama via /api/market & SSE/WS bridge. Timeframe 5s/10s/15s/30s diagregasi secara live dari 1s/aggTrade.',
};

// =========================================================================
// FETCH LAYER: proxy-first dengan cache TTL & dedup request berjalan.
// =========================================================================

let proxyUsable: boolean | null = null;
let proxyProbe: Promise<boolean> | null = null;

function probeFinancialProxy(): Promise<boolean> {
  if (proxyProbe) return proxyProbe;
  proxyProbe = (async () => {
    try {
      const res = await fetch('/api/financial/__probe', { method: 'GET' });
      const text = await res.text();
      proxyUsable = text.includes('"financial"') || text.includes('financial');
      return proxyUsable;
    } catch {
      proxyUsable = false;
      return false;
    }
  })();
  return proxyProbe;
}

interface CacheEntry {
  at: number;
  data: unknown;
}
const clientCache = new Map<string, CacheEntry>();
const inflightClient = new Map<string, Promise<unknown>>();
const clientCacheMax = 512;

export class FinFetchError extends Error {
  status: number;
  sourceId?: FinSourceId;
  constructor(message: string, status = 0, sourceId?: FinSourceId) {
    super(message);
    this.status = status;
    this.sourceId = sourceId;
  }
}

async function parseJson(res: Response, sourceId?: FinSourceId): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new FinFetchError(`Respons non-JSON dari sumber (${res.status})`, res.status, sourceId);
  }
}

/** GET JSON dari sumber finansial publik (tanpa key) dengan cache TTL + dedup + timeout opsional. */
export async function finGet(
  sourceId: FinSourceId,
  path: string,
  opts: { ttlMs?: number; bypassCache?: boolean; timeoutMs?: number } = {},
): Promise<unknown> {
  const meta = FIN_SOURCE_BY_ID[sourceId];
  if (!meta) throw new FinFetchError(`Sumber ${sourceId} tidak dikenal`);

  if (meta.accessTier === 'downloader') {
    throw new FinFetchError(
      `${meta.label}: bukan endpoint REST publik (downloader CLI lokal). ${meta.caveat}`,
      501,
      sourceId,
    );
  }

  const key = `${sourceId}:${path}`;
  const now = Date.now();
  const ttl = opts.ttlMs ?? 60_000;
  if (!opts.bypassCache) {
    const cached = clientCache.get(key);
    if (cached && now - cached.at < ttl) return cached.data;
  }

  const job = inflightClient.get(key);
  if (job) return job;

  const timeoutMs = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : 0;

  const fetchWithTimeout = async (url: string): Promise<Response> => {
    if (!timeoutMs) return fetch(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { signal: controller.signal });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new FinFetchError(`Batas waktu habis (${timeoutMs} ms)`, 504, sourceId);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };

  const exec = (async (): Promise<unknown> => {
    const useProxy = (await probeFinancialProxy()) && proxyUsable !== false;
    if (useProxy) {
      const url = `/api/financial/${sourceId}${path}`;
      const res = await fetchWithTimeout(url);
      const data = await parseJson(res, sourceId);
      if (!res.ok) {
        const msg =
          (data as { error?: string; message?: string })?.error ??
          (data as { message?: string })?.message ??
          `HTTP ${res.status}`;
        throw new FinFetchError(String(msg), res.status, sourceId);
      }
      return data;
    }
    const direct = new URL(`https://${meta.host}${meta.base}${path}`);
    const res = await fetchWithTimeout(direct.toString());
    const data = await parseJson(res, sourceId);
    if (!res.ok) throw new FinFetchError(`HTTP ${res.status}`, res.status, sourceId);
    return data;
  })();

  const tracked = exec
    .then((data) => {
      if (clientCache.size >= clientCacheMax) {
        const oldest = clientCache.keys().next().value;
        if (oldest) clientCache.delete(oldest);
      }
      clientCache.set(key, { at: Date.now(), data });
      return data;
    })
    .finally(() => inflightClient.delete(key));
  inflightClient.set(key, tracked);
  return tracked;
}

export type SourceProbeStatus = 'untested' | 'ok' | 'rate-limit' | 'downloader' | 'error';

export interface SourceProbeResult {
  sourceId: FinSourceId | 'binance';
  status: SourceProbeStatus;
  latencyMs?: number;
  message: string;
  checkedAt: number;
}

/** Uji status koneksi aktual satu kali atas permintaan pengguna. */
export async function probeFinSource(sourceId: FinSourceId | 'binance'): Promise<SourceProbeResult> {
  const started = Date.now();
  if (sourceId === 'binance') {
    try {
      const res = await fetch('/api/market/spot/api/v3/ping');
      const latencyMs = Date.now() - started;
      if (res.ok) {
        return { sourceId, status: 'ok', latencyMs, message: `Terhubung (${latencyMs} ms)`, checkedAt: Date.now() };
      }
      return {
        sourceId,
        status: res.status === 429 ? 'rate-limit' : 'error',
        latencyMs,
        message: `HTTP ${res.status}`,
        checkedAt: Date.now(),
      };
    } catch (err) {
      return {
        sourceId,
        status: 'error',
        message: err instanceof Error ? err.message : 'Gagal menghubungi /api/market',
        checkedAt: Date.now(),
      };
    }
  }

  const meta = FIN_SOURCE_BY_ID[sourceId];
  if (!meta) {
    return { sourceId, status: 'error', message: 'Sumber tidak dikenal', checkedAt: Date.now() };
  }
  if (meta.accessTier === 'downloader') {
    return {
      sourceId,
      status: 'downloader',
      message: 'Downloader lokal (CLI), bukan REST API publik',
      checkedAt: Date.now(),
    };
  }
  if (!meta.probePath) {
    return { sourceId, status: 'untested', message: 'Tidak ada rute probe ringan', checkedAt: Date.now() };
  }
  try {
    await finGet(sourceId, meta.probePath, { ttlMs: 0, bypassCache: true });
    const latencyMs = Date.now() - started;
    return {
      sourceId,
      status: 'ok',
      latencyMs,
      message: `Terhubung (${latencyMs} ms)`,
      checkedAt: Date.now(),
    };
  } catch (err) {
    const status = err instanceof FinFetchError ? err.status : 0;
    const latencyMs = Date.now() - started;
    return {
      sourceId,
      status: status === 429 || status === 418 ? 'rate-limit' : 'error',
      latencyMs,
      message: err instanceof Error ? err.message : 'Gagal dijangkau',
      checkedAt: Date.now(),
    };
  }
}

// =========================================================================
// INSTRUMEN & TIMEFRAME (termasuk sub-menit 5s/10s/15s/30s)
// =========================================================================

export interface FinInstrument {
  sourceId: FinSourceId;
  /** Simbol tampil di UI, mis. "BTC/USDT", "XAUUSD", "AAPL", "ETH/WETH-USDC" */
  symbol: string;
  /** Simbol native sumber, mis. "BTC-USDT", "tBTCUSD", "eth/0x...", "FXUSDCAD" */
  native: string;
  name: string;
  quote: string;
  tfs: Timeframe[];
  seriesKind: 'ohlc' | 'close';
  searchLower: string;
  accessTier?: FinAccessTier;
  volumeType?: VolumeType;
  isCustom?: boolean;
  /** Metadata tambahan untuk DEX/Makro */
  network?: string;
  poolAddress?: string;
}

const SUB_MIN_AGG: Timeframe[] = ['5s', '10s', '15s', '30s'];

/** Gabungkan timeframe native + agregasi sub-menit 5s-30s bila didukung. */
export function buildInstrumentTimeframes(meta: FinSourceMeta): Timeframe[] {
  const set = new Set<Timeframe>(meta.nativeTimeframes);
  if (meta.supportsSubMinuteAgg) {
    for (const tf of SUB_MIN_AGG) set.add(tf);
  }
  const order: Timeframe[] = [
    '1s', '5s', '10s', '15s', '30s',
    '1m', '2m', '3m', '5m', '10m', '15m', '30m',
    '1h', '90m', '2h', '3h', '4h', '6h', '8h', '12h',
    '1d', '2d', '3d', '5d', '1w', '14d', '15d',
    '1M', '3M', '1Y',
  ];
  return order.filter((tf) => set.has(tf));
}

function makeInst(
  sourceId: FinSourceId,
  symbol: string,
  native: string,
  name: string,
  quote: string,
  opts?: {
    seriesKind?: 'ohlc' | 'close';
    tfs?: Timeframe[];
    isCustom?: boolean;
    network?: string;
    poolAddress?: string;
  },
): FinInstrument {
  const meta = FIN_SOURCE_BY_ID[sourceId];
  const seriesKind = opts?.seriesKind ?? 'ohlc';
  return {
    sourceId,
    symbol,
    native,
    name,
    quote,
    tfs: opts?.tfs ?? buildInstrumentTimeframes(meta),
    seriesKind,
    searchLower: `${sourceId} ${symbol} ${native} ${name}`.toLowerCase(),
    accessTier: meta.accessTier,
    volumeType: meta.volumeType,
    isCustom: opts?.isCustom,
    network: opts?.network,
    poolAddress: opts?.poolAddress,
  };
}

// ---- Registry dinamis untuk katalog live + simbol kustom ----
const dynamicRegistry = new Map<string, FinInstrument>();
const liveCatalogCache = new Map<FinSourceId, { at: number; items: FinInstrument[]; live: boolean; error?: string }>();
const LIVE_CATALOG_TTL_MS = 300_000;

function registryKey(sourceId: FinSourceId, native: string): string {
  return `${sourceId}:${native}`;
}

export function registerDynamicFinInstrument(inst: FinInstrument): FinInstrument {
  dynamicRegistry.set(registryKey(inst.sourceId, inst.native), inst);
  return inst;
}

// ---- Daftar kurasi awal (cepat & fallback saat upstream rate-limited) ----
const CRYPTO_PAIRS: ReadonlyArray<{ base: string; quote: string; name: string }> = [
  { base: 'BTC', quote: 'USDT', name: 'Bitcoin / Tether' },
  { base: 'ETH', quote: 'USDT', name: 'Ethereum / Tether' },
  { base: 'SOL', quote: 'USDT', name: 'Solana / Tether' },
  { base: 'BNB', quote: 'USDT', name: 'BNB / Tether' },
  { base: 'XRP', quote: 'USDT', name: 'XRP / Tether' },
  { base: 'ADA', quote: 'USDT', name: 'Cardano / Tether' },
  { base: 'DOGE', quote: 'USDT', name: 'Dogecoin / Tether' },
  { base: 'AVAX', quote: 'USDT', name: 'Avalanche / Tether' },
  { base: 'LINK', quote: 'USDT', name: 'Chainlink / Tether' },
  { base: 'DOT', quote: 'USDT', name: 'Polkadot / Tether' },
  { base: 'LTC', quote: 'USDT', name: 'Litecoin / Tether' },
  { base: 'TRX', quote: 'USDT', name: 'TRON / Tether' },
];

const FX_PAIRS: ReadonlyArray<{ from: string; to: string; name: string }> = [
  { from: 'USD', to: 'IDR', name: 'Rupiah per Dolar AS' },
  { from: 'EUR', to: 'USD', name: 'Dolar AS per Euro' },
  { from: 'USD', to: 'JPY', name: 'Yen per Dolar AS' },
  { from: 'GBP', to: 'USD', name: 'Dolar AS per Pound' },
  { from: 'USD', to: 'SGD', name: 'Dolar Singapura per Dolar AS' },
  { from: 'USD', to: 'CHF', name: 'Franc per Dolar AS' },
  { from: 'AUD', to: 'USD', name: 'Dolar AS per Dolar Australia' },
  { from: 'EUR', to: 'IDR', name: 'Rupiah per Euro' },
  { from: 'USD', to: 'MYR', name: 'Ringgit per Dolar AS' },
  { from: 'USD', to: 'CNY', name: 'Yuan per Dolar AS' },
  { from: 'USD', to: 'INR', name: 'Rupee per Dolar AS' },
  { from: 'USD', to: 'KRW', name: 'Won per Dolar AS' },
];

const CURATED_INSTRUMENTS: ReadonlyArray<FinInstrument> = [
  // Crypto Exchanges
  ...CRYPTO_PAIRS.map((p) => makeInst('gate', `${p.base}/${p.quote}`, `${p.base}_${p.quote}`, p.name, p.quote)),
  ...CRYPTO_PAIRS.map((p) => makeInst('okx', `${p.base}/${p.quote}`, `${p.base}-${p.quote}`, p.name, p.quote)),
  ...CRYPTO_PAIRS.map((p) => makeInst('bybit', `${p.base}/${p.quote}`, `${p.base}${p.quote}`, p.name, p.quote)),
  ...CRYPTO_PAIRS.map((p) => makeInst('kucoin', `${p.base}/${p.quote}`, `${p.base}-${p.quote}`, p.name, p.quote)),
  ...CRYPTO_PAIRS.slice(0, 10).map((p) => {
    const base = p.base === 'BTC' ? 'XBT' : p.base === 'LTC' ? 'XLT' : p.base;
    return makeInst('kraken', `${p.base}/USD`, `${base}USD`, `${p.name.replace('Tether', 'USD')}`, 'USD');
  }),
  ...CRYPTO_PAIRS.slice(0, 10).map((p) => makeInst('coinbase', `${p.base}/USD`, `${p.base}-USD`, `${p.name.replace('Tether', 'USD')}`, 'USD')),
  ...CRYPTO_PAIRS.slice(0, 8).map((p) => makeInst('bitfinex', `${p.base}/USD`, `t${p.base}USD`, `${p.name.replace('Tether', 'USD')}`, 'USD')),
  ...CRYPTO_PAIRS.map((p) => makeInst('bitget', `${p.base}/${p.quote}`, `${p.base}${p.quote}`, p.name, p.quote)),
  ...CRYPTO_PAIRS.map((p) => makeInst('mexc', `${p.base}/${p.quote}`, `${p.base}${p.quote}`, p.name, p.quote)),
  ...CRYPTO_PAIRS.slice(0, 10).map((p) => makeInst('poloniex', `${p.base}/${p.quote}`, `${p.base}_${p.quote}`, p.name, p.quote)),
  ...CRYPTO_PAIRS.slice(0, 10).map((p) => makeInst('cryptocom', `${p.base}/${p.quote}`, `${p.base}_${p.quote}`, p.name, p.quote)),

  // Multi-Asset: biquote
  makeInst('biquote', 'XAUUSD', 'XAUUSD', 'Emas / Dolar AS (indikatif biquote)', 'USD'),
  makeInst('biquote', 'XAGUSD', 'XAGUSD', 'Perak / Dolar AS (indikatif biquote)', 'USD'),
  makeInst('biquote', 'EURUSD', 'EURUSD', 'Euro / Dolar AS (indikatif biquote)', 'USD'),
  makeInst('biquote', 'GBPUSD', 'GBPUSD', 'Pound / Dolar AS (indikatif biquote)', 'USD'),
  makeInst('biquote', 'USDJPY', 'USDJPY', 'Dolar AS / Yen (indikatif biquote)', 'JPY'),
  makeInst('biquote', 'AUDUSD', 'AUDUSD', 'Dolar Australia / USD (biquote)', 'USD'),
  makeInst('biquote', 'USDCHF', 'USDCHF', 'Dolar AS / Franc (biquote)', 'CHF'),
  makeInst('biquote', 'US500', 'US500', 'S&P 500 CFD (indikatif biquote)', 'USD'),
  makeInst('biquote', 'NAS100', 'NAS100', 'Nasdaq 100 CFD (indikatif biquote)', 'USD'),

  // Multi-Asset: Dukascopy (downloader-only placeholder for transparent access)
  makeInst('dukascopy', 'EUR/USD', 'eurusd', 'EUR/USD (Downloader Lokal CLI)', 'USD'),
  makeInst('dukascopy', 'XAU/USD', 'xauusd', 'XAU/USD (Downloader Lokal CLI)', 'USD'),

  // Multi-Asset: Yahoo Finance
  makeInst('yahoo', 'AAPL', 'AAPL', 'Apple Inc. (Yahoo Finance)', 'USD'),
  makeInst('yahoo', 'NVDA', 'NVDA', 'NVIDIA Corp. (Yahoo Finance)', 'USD'),
  makeInst('yahoo', 'MSFT', 'MSFT', 'Microsoft Corp. (Yahoo Finance)', 'USD'),
  makeInst('yahoo', 'TSLA', 'TSLA', 'Tesla Inc. (Yahoo Finance)', 'USD'),
  makeInst('yahoo', 'SPY', 'SPY', 'SPDR S&P 500 ETF', 'USD'),
  makeInst('yahoo', '^GSPC', '^GSPC', 'S&P 500 Index', 'USD'),
  makeInst('yahoo', 'GC=F', 'GC=F', 'Gold Futures COMEX', 'USD'),
  makeInst('yahoo', 'EURUSD=X', 'EURUSD=X', 'EUR/USD (Yahoo FX)', 'USD'),
  makeInst('yahoo', 'IDR=X', 'IDR=X', 'USD/IDR (Yahoo FX)', 'IDR'),
  makeInst('yahoo', '^JKSE', '^JKSE', 'IHSG Composite Index (BEI)', 'IDR'),
  makeInst('yahoo', 'BBCA.JK', 'BBCA.JK', 'Bank Central Asia Tbk (IDX)', 'IDR'),
  makeInst('yahoo', 'BBRI.JK', 'BBRI.JK', 'Bank Rakyat Indonesia Tbk (IDX)', 'IDR'),
  makeInst('yahoo', 'BMRI.JK', 'BMRI.JK', 'Bank Mandiri Tbk (IDX)', 'IDR'),
  makeInst('yahoo', 'TLKM.JK', 'TLKM.JK', 'Telkom Indonesia Tbk (IDX)', 'IDR'),

  // DEX: GeckoTerminal (featured verified mainnet pools)
  makeInst('geckoterminal', 'WETH/USDC (ETH Pool)', 'eth/0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640', 'Uniswap v3 WETH/USDC 0.05%', 'USDC', {
    network: 'eth',
    poolAddress: '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
  }),
  makeInst('geckoterminal', 'WBTC/WETH (ETH Pool)', 'eth/0xcbcdf9626bc03e24f779434178a73a0b4bad62ed', 'Uniswap v3 WBTC/WETH 0.3%', 'WETH', {
    network: 'eth',
    poolAddress: '0xcbcdf9626bc03e24f779434178a73a0b4bad62ed',
  }),
  makeInst('geckoterminal', 'SOL/USDC (Solana Pool)', 'solana/Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', 'Orca SOL/USDC Whirlpool', 'USDC', {
    network: 'solana',
    poolAddress: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE',
  }),

  // DEX: DexPaprika (keyless 1h+ / 24h)
  makeInst('dexpaprika', 'WETH/USDC (ETH)', 'ethereum/0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640', 'Uniswap v3 WETH/USDC (Keyless 1h+ 24h)', 'USDC', {
    network: 'ethereum',
    poolAddress: '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
  }),

  // Crypto Aggregators: CoinPaprika & CoinGecko (legacy)
  ...[
    { s: 'BTC/USD', n: 'btc-bitcoin', name: 'Bitcoin (CoinPaprika Harian)' },
    { s: 'ETH/USD', n: 'eth-ethereum', name: 'Ethereum (CoinPaprika Harian)' },
    { s: 'SOL/USD', n: 'sol-solana', name: 'Solana (CoinPaprika Harian)' },
    { s: 'XRP/USD', n: 'xrp-xrp', name: 'XRP (CoinPaprika Harian)' },
    { s: 'DOGE/USD', n: 'doge-dogecoin', name: 'Dogecoin (CoinPaprika Harian)' },
  ].map((p) => makeInst('coinpaprika', p.s, p.n, p.name, 'USD', { seriesKind: 'close' })),
  ...[
    { s: 'BTC/USD', n: 'bitcoin', name: 'Bitcoin (CoinGecko Legacy)' },
    { s: 'ETH/USD', n: 'ethereum', name: 'Ethereum (CoinGecko Legacy)' },
    { s: 'SOL/USD', n: 'solana', name: 'Solana (CoinGecko Legacy)' },
    { s: 'XRP/USD', n: 'ripple', name: 'XRP (CoinGecko Legacy)' },
  ].map((p) => makeInst('coingecko', p.s, p.n, p.name, 'USD', { seriesKind: 'close' })),

  // Reference: Frankfurter & fawaz
  ...FX_PAIRS.map((p) => makeInst('frankfurter', `${p.from}/${p.to}`, `${p.from}${p.to}`, `${p.name} (Frankfurter)`, p.to, { seriesKind: 'close' })),
  ...FX_PAIRS.slice(0, 6).map((p) => makeInst('fawaz', `${p.from}/${p.to}`, `${p.from}${p.to}`, `${p.name} (CDN)`, p.to, { seriesKind: 'close' })),

  // Reference: Bank of Canada Valet
  makeInst('bankofcanada', 'USD/CAD (BoC)', 'FXUSDCAD', 'US Dollar to Canadian Dollar (Valet)', 'CAD', { seriesKind: 'close' }),
  makeInst('bankofcanada', 'EUR/CAD (BoC)', 'FXEURCAD', 'Euro to Canadian Dollar (Valet)', 'CAD', { seriesKind: 'close' }),
  makeInst('bankofcanada', 'GBP/CAD (BoC)', 'FXGBPCAD', 'British Pound to Canadian Dollar (Valet)', 'CAD', { seriesKind: 'close' }),
  makeInst('bankofcanada', 'JPY/CAD (BoC)', 'FXJPYCAD', 'Japanese Yen to Canadian Dollar (Valet)', 'CAD', { seriesKind: 'close' }),
  makeInst('bankofcanada', 'IDR/CAD (BoC)', 'FXIDRCAD', 'Indonesian Rupiah to CAD (Valet)', 'CAD', { seriesKind: 'close' }),

  // Macro: World Bank Indicators
  makeInst('worldbank', 'IDN CPI Inflasi', 'IDN/FP.CPI.TOTL.ZG', 'Inflasi Konsumen Tahunan Indonesia (%)', '%', { seriesKind: 'close' }),
  makeInst('worldbank', 'IDN GDP Growth', 'IDN/NY.GDP.MKTP.KD.ZG', 'Pertumbuhan PDB Tahunan Indonesia (%)', '%', { seriesKind: 'close' }),
  makeInst('worldbank', 'USA CPI Inflasi', 'USA/FP.CPI.TOTL.ZG', 'Inflasi Konsumen Tahunan AS (%)', '%', { seriesKind: 'close' }),
  makeInst('worldbank', 'USA GDP Growth', 'USA/NY.GDP.MKTP.KD.ZG', 'Pertumbuhan PDB Tahunan AS (%)', '%', { seriesKind: 'close' }),
];

// =========================================================================
// KATALOG LIVE PER PENYEDIA (dengan cache & fallback kurasi)
// =========================================================================

export interface LiveCatalogResult {
  sourceId: FinSourceId;
  items: FinInstrument[];
  live: boolean;
  error?: string;
}

type RawObj = Record<string, unknown>;

export async function fetchLiveCatalog(
  sourceId: FinSourceId,
  opts: { force?: boolean; maxItems?: number } = {},
): Promise<LiveCatalogResult> {
  const maxItems = opts.maxItems ?? 300;
  const cached = liveCatalogCache.get(sourceId);
  if (!opts.force && cached && Date.now() - cached.at < LIVE_CATALOG_TTL_MS) {
    return { sourceId, items: cached.items, live: cached.live, error: cached.error };
  }

  const curated = CURATED_INSTRUMENTS.filter((i) => i.sourceId === sourceId);
  const meta = FIN_SOURCE_BY_ID[sourceId];
  if (!meta || !meta.hasLiveCatalog) {
    return { sourceId, items: curated, live: false };
  }

  let liveItems: FinInstrument[] = [];
  try {
    switch (sourceId) {
      case 'okx': {
        const raw = (await finGet('okx', '/public/instruments?instType=SPOT', { ttlMs: LIVE_CATALOG_TTL_MS })) as RawObj;
        const rows = ((raw.data as Array<RawObj>) ?? []).filter((r) => r.state === 'live').slice(0, maxItems);
        liveItems = rows.map((r) => {
          const id = String(r.instId ?? '');
          const base = String(r.baseCcy ?? id.split('-')[0] ?? id);
          const quote = String(r.quoteCcy ?? id.split('-')[1] ?? 'USDT');
          return makeInst('okx', `${base}/${quote}`, id, `${base} / ${quote} (OKX Spot)`, quote);
        });
        break;
      }
      case 'bybit': {
        const raw = (await finGet('bybit', '/market/instruments-info?category=spot&limit=500', { ttlMs: LIVE_CATALOG_TTL_MS })) as RawObj;
        const rows = (((raw.result as RawObj)?.list as Array<RawObj>) ?? []).filter((r) => r.status === 'Trading').slice(0, maxItems);
        liveItems = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const base = String(r.baseCoin ?? sym);
          const quote = String(r.quoteCoin ?? 'USDT');
          return makeInst('bybit', `${base}/${quote}`, sym, `${base} / ${quote} (Bybit Spot)`, quote);
        });
        break;
      }
      case 'gate': {
        const raw = (await finGet('gate', '/spot/currency_pairs', { ttlMs: LIVE_CATALOG_TTL_MS })) as Array<RawObj>;
        const rows = (Array.isArray(raw) ? raw : []).filter((r) => r.trade_status === 'tradable').slice(0, maxItems);
        liveItems = rows.map((r) => {
          const id = String(r.id ?? '');
          const base = String(r.base ?? id.split('_')[0] ?? id);
          const quote = String(r.quote ?? id.split('_')[1] ?? 'USDT');
          return makeInst('gate', `${base}/${quote}`, id, `${base} / ${quote} (Gate.io)`, quote);
        });
        break;
      }
      case 'kucoin': {
        const raw = (await finGet('kucoin', '/api/v2/symbols', { ttlMs: LIVE_CATALOG_TTL_MS })) as RawObj;
        const rows = ((raw.data as Array<RawObj>) ?? []).filter((r) => r.enableTrading !== false).slice(0, maxItems);
        liveItems = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const base = String(r.baseCurrency ?? sym.split('-')[0] ?? sym);
          const quote = String(r.quoteCurrency ?? sym.split('-')[1] ?? 'USDT');
          return makeInst('kucoin', `${base}/${quote}`, sym, `${base} / ${quote} (KuCoin)`, quote);
        });
        break;
      }
      case 'kraken': {
        const raw = (await finGet('kraken', '/AssetPairs', { ttlMs: LIVE_CATALOG_TTL_MS })) as RawObj;
        const result = (raw.result as Record<string, RawObj>) ?? {};
        liveItems = Object.entries(result).slice(0, maxItems).map(([pairKey, r]) => {
          const wsname = String(r.wsname ?? pairKey);
          const quote = wsname.includes('/') ? wsname.split('/')[1]! : String(r.quote ?? 'USD');
          return makeInst('kraken', wsname, pairKey, `${wsname} (Kraken Spot)`, quote);
        });
        break;
      }
      case 'coinbase': {
        const raw = (await finGet('coinbase', '/products', { ttlMs: LIVE_CATALOG_TTL_MS })) as Array<RawObj>;
        const rows = (Array.isArray(raw) ? raw : []).filter((r) => r.status === 'online').slice(0, maxItems);
        liveItems = rows.map((r) => {
          const id = String(r.id ?? '');
          const base = String(r.base_currency ?? id.split('-')[0] ?? id);
          const quote = String(r.quote_currency ?? id.split('-')[1] ?? 'USD');
          return makeInst('coinbase', `${base}/${quote}`, id, `${base} / ${quote} (Coinbase)`, quote);
        });
        break;
      }
      case 'bitfinex': {
        const raw = (await finGet('bitfinex', '/conf/pub:list:pair:exchange', { ttlMs: LIVE_CATALOG_TTL_MS })) as unknown[][];
        const list = Array.isArray(raw?.[0]) ? raw[0] : [];
        liveItems = list.slice(0, maxItems).map((item) => {
          const clean = String(item);
          const native = clean.startsWith('t') ? clean : `t${clean}`;
          const quote = clean.includes(':') ? clean.split(':')[1]! : clean.slice(-3);
          const base = clean.includes(':') ? clean.split(':')[0]! : clean.slice(0, -3);
          return makeInst('bitfinex', `${base}/${quote}`, native, `${base} / ${quote} (Bitfinex)`, quote);
        });
        break;
      }
      case 'bitget': {
        const raw = (await finGet('bitget', '/api/v2/spot/public/symbols', { ttlMs: LIVE_CATALOG_TTL_MS })) as RawObj;
        const rows = ((raw.data as Array<RawObj>) ?? []).filter((r) => r.status === 'online').slice(0, maxItems);
        liveItems = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const base = String(r.baseCoin ?? sym);
          const quote = String(r.quoteCoin ?? 'USDT');
          return makeInst('bitget', `${base}/${quote}`, sym, `${base} / ${quote} (Bitget)`, quote);
        });
        break;
      }
      case 'mexc': {
        const raw = (await finGet('mexc', '/exchangeInfo', { ttlMs: LIVE_CATALOG_TTL_MS })) as RawObj;
        const rows = ((raw.symbols as Array<RawObj>) ?? []).filter((r) => r.status === '1' || r.status === 'ENABLED').slice(0, maxItems);
        liveItems = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const base = String(r.baseAsset ?? sym);
          const quote = String(r.quoteAsset ?? 'USDT');
          return makeInst('mexc', `${base}/${quote}`, sym, `${base} / ${quote} (MEXC Spot)`, quote);
        });
        break;
      }
      case 'poloniex': {
        const raw = (await finGet('poloniex', '/markets', { ttlMs: LIVE_CATALOG_TTL_MS })) as Array<RawObj>;
        const rows = (Array.isArray(raw) ? raw : []).slice(0, maxItems);
        liveItems = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const base = String(r.baseCurrencyName ?? sym.split('_')[0] ?? sym);
          const quote = String(r.quoteCurrencyName ?? sym.split('_')[1] ?? 'USDT');
          return makeInst('poloniex', `${base}/${quote}`, sym, `${base} / ${quote} (Poloniex)`, quote);
        });
        break;
      }
      case 'cryptocom': {
        const raw = (await finGet('cryptocom', '/public/get-instruments', { ttlMs: LIVE_CATALOG_TTL_MS })) as RawObj;
        const rows = (((raw.result as RawObj)?.data as Array<RawObj>) ?? []).slice(0, maxItems);
        liveItems = rows.map((r) => {
          const id = String(r.symbol ?? r.instrument_name ?? '');
          const base = String(r.base_ccy ?? id.split('_')[0] ?? id);
          const quote = String(r.quote_ccy ?? id.split('_')[1] ?? 'USDT');
          return makeInst('cryptocom', `${base}/${quote}`, id, `${base} / ${quote} (Crypto.com)`, quote);
        });
        break;
      }
      case 'biquote': {
        const raw = (await finGet('biquote', '/symbols', { ttlMs: LIVE_CATALOG_TTL_MS })) as unknown;
        const rows = Array.isArray(raw)
          ? raw
          : ((raw as RawObj)?.symbols as unknown[]) ?? [];
        liveItems = rows.slice(0, maxItems).map((entry) => {
          const sym = typeof entry === 'string' ? entry : String((entry as RawObj)?.symbol ?? (entry as RawObj)?.name ?? '');
          const desc = typeof entry === 'object' && entry ? String((entry as RawObj)?.description ?? '') : '';
          return makeInst('biquote', sym, sym, desc || `${sym} (indikatif biquote)`, 'USD');
        }).filter((i) => i.native.length > 0);
        break;
      }
      case 'geckoterminal': {
        const raw = (await finGet('geckoterminal', '/networks/eth/trending_pools?page=1', { ttlMs: LIVE_CATALOG_TTL_MS })) as RawObj;
        const rows = ((raw.data as Array<RawObj>) ?? []).slice(0, 60);
        liveItems = rows.map((r) => {
          const attrs = (r.attributes as RawObj) ?? {};
          const addr = String(attrs.address ?? '');
          const name = String(attrs.name ?? addr.slice(0, 10));
          return makeInst('geckoterminal', name, `eth/${addr}`, `${name} (ETH Trending Pool)`, 'USD', {
            network: 'eth',
            poolAddress: addr,
          });
        }).filter((i) => Boolean(i.poolAddress));
        break;
      }
      case 'coinpaprika': {
        const raw = (await finGet('coinpaprika', '/coins', { ttlMs: LIVE_CATALOG_TTL_MS })) as Array<RawObj>;
        const rows = (Array.isArray(raw) ? raw : []).filter((r) => r.is_active !== false).slice(0, maxItems);
        liveItems = rows.map((r) => {
          const id = String(r.id ?? '');
          const sym = String(r.symbol ?? id.toUpperCase());
          const name = String(r.name ?? id);
          return makeInst('coinpaprika', `${sym}/USD`, id, `${name} (CoinPaprika Harian)`, 'USD', { seriesKind: 'close' });
        });
        break;
      }
      case 'bankofcanada': {
        const raw = (await finGet('bankofcanada', '/lists/series/json', { ttlMs: LIVE_CATALOG_TTL_MS })) as RawObj;
        const seriesObj = (raw.series as Record<string, RawObj>) ?? {};
        liveItems = Object.entries(seriesObj)
          .filter(([k]) => k.startsWith('FX'))
          .slice(0, maxItems)
          .map(([k, v]) => {
            const label = String(v.label ?? k);
            return makeInst('bankofcanada', k, k, `${label} (BoC Valet)`, 'CAD', { seriesKind: 'close' });
          });
        break;
      }
      default:
        break;
    }

    if (liveItems.length > 0) {
      for (const item of liveItems) registerDynamicFinInstrument(item);
      liveCatalogCache.set(sourceId, { at: Date.now(), items: liveItems, live: true });
      return { sourceId, items: liveItems, live: true };
    }
    liveCatalogCache.set(sourceId, { at: Date.now(), items: curated, live: false, error: 'Katalog live kosong; memakai daftar kurasi.' });
    return { sourceId, items: curated, live: false, error: 'Katalog live kosong; memakai daftar kurasi.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal memuat katalog live';
    liveCatalogCache.set(sourceId, { at: Date.now(), items: curated, live: false, error: msg });
    return { sourceId, items: curated, live: false, error: msg };
  }
}

/** Buat instrumen kustom valid dari input manual user untuk penyedia mana pun. */
export function buildCustomFinInstrument(sourceId: FinSourceId, rawInput: string): FinInstrument | null {
  const cleaned = rawInput.trim();
  if (!cleaned || cleaned.length > 140) return null;
  const meta = FIN_SOURCE_BY_ID[sourceId];
  if (!meta) return null;

  let native = cleaned;
  let display = cleaned;
  let quote = 'USD';
  let network: string | undefined;
  let poolAddress: string | undefined;
  let seriesKind: 'ohlc' | 'close' =
    meta.group === 'fx' || meta.group === 'macro' || meta.id === 'coinpaprika' || meta.id === 'coingecko'
      ? 'close'
      : 'ohlc';

  if (sourceId === 'geckoterminal' || sourceId === 'dexpaprika') {
    const parts = cleaned.split('/').map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    network = parts[0]!.toLowerCase();
    poolAddress = parts[1]!;
    native = `${network}/${poolAddress}`;
    display = `${network.toUpperCase()} ${poolAddress.slice(0, 6)}…${poolAddress.slice(-4)}`;
    quote = 'USD';
  } else if (sourceId === 'worldbank') {
    const parts = cleaned.split('/').map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    native = `${parts[0]!.toUpperCase()}/${parts[1]!}`;
    display = `${parts[0]!.toUpperCase()} ${parts[1]!}`;
    quote = 'IDX';
    seriesKind = 'close';
  } else if (sourceId === 'frankfurter' || sourceId === 'fawaz') {
    const pair = cleaned.toUpperCase().replace(/[^A-Z]/g, '');
    if (pair.length !== 6) return null;
    native = pair;
    display = `${pair.slice(0, 3)}/${pair.slice(3, 6)}`;
    quote = pair.slice(3, 6);
    seriesKind = 'close';
  } else if (sourceId === 'bitfinex') {
    const norm = cleaned.startsWith('t') ? cleaned : `t${cleaned.replace(/[^A-Za-z0-9:]/g, '').toUpperCase()}`;
    native = norm;
    display = norm.slice(1);
    quote = norm.includes(':') ? norm.split(':')[1]! : norm.slice(-3);
  } else if (sourceId === 'yahoo') {
    native = cleaned.toUpperCase();
    display = native;
    quote = native.endsWith('.JK') || native === '^JKSE' ? 'IDR' : 'USD';
  } else if (sourceId === 'bankofcanada') {
    native = cleaned.toUpperCase().replace(/[^A-Z0-9._-]/g, '');
    display = native;
    quote = 'CAD';
    seriesKind = 'close';
  } else if (sourceId === 'coinpaprika' || sourceId === 'coingecko') {
    native = cleaned.toLowerCase().replace(/[^a-z0-9-]/g, '');
    display = `${native.toUpperCase()}/USD`;
    quote = 'USD';
    seriesKind = 'close';
  } else {
    // Crypto exchanges & biquote
    const upper = cleaned.toUpperCase();
    if (sourceId === 'okx' || sourceId === 'kucoin' || sourceId === 'coinbase') {
      native = upper.replace(/[/_]/g, '-');
    } else if (sourceId === 'gate' || sourceId === 'poloniex' || sourceId === 'cryptocom') {
      native = upper.replace(/[/-]/g, '_');
    } else {
      native = upper.replace(/[/_-]/g, '');
    }
    display = upper.replace(/[-_]/g, '/');
    const quoteGuess = upper.match(/(USDT|USDC|USD|BTC|ETH|EUR|IDR|JPY)$/);
    quote = quoteGuess?.[1] ?? 'USD';
  }

  const inst = makeInst(
    sourceId,
    display,
    native,
    `${display} (${meta.label} · Kustom)`,
    quote,
    { seriesKind, isCustom: true, network, poolAddress },
  );
  return registerDynamicFinInstrument(inst);
}

// =========================================================================
// SEARCH & LOOKUP
// =========================================================================

function getAllKnownInstruments(sourceFilter?: FinSourceId): FinInstrument[] {
  const merged = new Map<string, FinInstrument>();
  for (const inst of CURATED_INSTRUMENTS) {
    if (sourceFilter && inst.sourceId !== sourceFilter) continue;
    merged.set(registryKey(inst.sourceId, inst.native), inst);
  }
  for (const [k, inst] of dynamicRegistry) {
    if (sourceFilter && inst.sourceId !== sourceFilter) continue;
    merged.set(k, inst);
  }
  return Array.from(merged.values());
}

export function searchFinInstruments(
  query: string,
  limit = 100,
  sourceFilter?: FinSourceId,
): FinInstrument[] {
  const q = query.trim().toLowerCase();
  const list = getAllKnownInstruments(sourceFilter);
  if (!q) return sourceFilter ? list.slice(0, limit) : list.slice(0, limit);

  // Round-robin antar penyedia agar seluruh sumber relevan tampil seimbang
  const pools = new Map<FinSourceId, FinInstrument[]>();
  for (const item of list) {
    if (!item.searchLower.includes(q)) continue;
    const arr = pools.get(item.sourceId);
    if (arr) arr.push(item);
    else pools.set(item.sourceId, [item]);
  }
  const queues = [...pools.values()];
  const out: FinInstrument[] = [];
  let added = true;
  while (out.length < limit && added) {
    added = false;
    for (const queue of queues) {
      const next = queue.shift();
      if (next) {
        out.push(next);
        added = true;
        if (out.length >= limit) break;
      }
    }
  }
  return out;
}

export function listFinInstruments(sourceId: FinSourceId): FinInstrument[] {
  const cached = liveCatalogCache.get(sourceId);
  if (cached && cached.items.length > 0) return cached.items;
  return getAllKnownInstruments(sourceId);
}

export function findFinInstrument(sourceId: FinSourceId, native: string): FinInstrument | null {
  const dyn = dynamicRegistry.get(registryKey(sourceId, native));
  if (dyn) return dyn;
  const curated = CURATED_INSTRUMENTS.find((i) => i.sourceId === sourceId && i.native === native);
  if (curated) return curated;
  // Izinkan resolve instrumen kustom dari persistence/Vela URL bila format valid
  if (FIN_SOURCE_BY_ID[sourceId] && native.trim().length > 0) {
    return buildCustomFinInstrument(sourceId, native);
  }
  return null;
}
