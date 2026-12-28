import type { UTCTimestamp } from 'lightweight-charts';
import type { Candle, LiveTicker, MarketType, SymbolAsset, Timeframe } from '../types/market';
import {
  safeJsonParse,
  sanitizeCandleSeries,
  validateCandle,
  validateLiveTicker,
} from '../validation/index';
import {
  loadKlinesFromIdbCache,
  loadSymbolsFromIdbCache,
  saveKlinesToIdbCache,
  saveSymbolsToIdbCache,
} from './localMarketCache';

const SPOT_REST_BASES = [
  'https://data-api.binance.vision',
  'https://api.binance.com',
  'https://api-gcp.binance.com',
  'https://api1.binance.com',
  'https://api2.binance.com',
  'https://api3.binance.com',
  'https://api4.binance.com',
];
const FUTURES_REST_BASES = [
  // Binance documents fapi.binance.com as the USD-M Futures REST base endpoint.
  'https://fapi.binance.com',
];

const SPOT_WS_BASES = [
  'wss://data-stream.binance.vision/stream',
  'wss://stream.binance.com:9443/stream',
  'wss://stream.binance.com:443/stream',
];
const FUTURES_WS_BASES = [
  'wss://fstream.binance.com/stream',
  'wss://fstream.binance.com/ws',
];
const WS_MAX_SESSION_MS = 23 * 60 * 60 * 1000; // Proactive rotation before Binance 24h WS connection limit

let preferredSpotBaseIdx = 0;
let preferredFuturesBaseIdx = 0;
let preferProxyUntil = 0;
const hostCooldowns = new Map<string, number>();

let binanceTimeOffsetMs = 0;
let bestServerTimeRttMs = Infinity;
let lastServerTimeSyncAt = 0;
let serverTimeInFlight: Promise<number> | null = null;
const serverTimeListeners = new Set<() => void>();

export function getSyncedBinanceNowMs(): number {
  return Date.now() + binanceTimeOffsetMs;
}

export function onBinanceTimeSync(listener: () => void): () => void {
  serverTimeListeners.add(listener);
  return () => {
    serverTimeListeners.delete(listener);
  };
}

function notifyServerTimeSynced(): void {
  for (const listener of serverTimeListeners) {
    try {
      listener();
    } catch {
      // Ignore listener error
    }
  }
}

function applyWsEventTimeSample(serverEventMs: number, receiveLocalMs: number): void {
  if (!Number.isFinite(serverEventMs) || serverEventMs <= 0) return;
  const sampleOffset = serverEventMs - receiveLocalMs;
  if (bestServerTimeRttMs === Infinity) {
    // Before REST /time finishes, seed clock offset immediately if device clock is noticeably skewed
    if (Math.abs(sampleOffset - binanceTimeOffsetMs) > 400) {
      binanceTimeOffsetMs = Math.round(sampleOffset);
      notifyServerTimeSynced();
    }
  }
}

export function normalizeBinanceCloseTimeMs(rawCloseMs: number): number | undefined {
  if (!Number.isFinite(rawCloseMs) || rawCloseMs <= 0) return undefined;
  return rawCloseMs % 1000 === 999 ? rawCloseMs + 1 : rawCloseMs;
}

let didWarmupSymbols = false;

export function resetNetworkCooldowns(): void {
  hostCooldowns.clear();
  preferProxyUntil = 0;
  didWarmupSymbols = false;
}

class BinanceRateLimitError extends Error {
  readonly retryAfterMs: number;
  readonly status: number;

  constructor(status: number, retryAfterMs: number) {
    const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
    super(`Server data pasar sedang sibuk (${status}). Mencoba ulang otomatis dalam ${seconds} detik.`);
    this.name = 'BinanceRateLimitError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function getRetryAfterMs(headerValue: string | null, status: number): number {
  if (headerValue) {
    const seconds = Number(headerValue);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(180_000, seconds * 1000);
    }
    const dateMs = Date.parse(headerValue);
    if (Number.isFinite(dateMs) && dateMs > Date.now()) {
      return Math.min(180_000, dateMs - Date.now());
    }
  }
  return status === 418 ? 90_000 : status === 429 ? 30_000 : 12_000;
}

function markHostCooldown(hostKey: string, status: number, retryAfter: string | null): number {
  const now = Date.now();
  let cooldownMs = 8_000;
  if (status === 418 || status === 429) {
    cooldownMs = hostKey === 'proxy'
      ? Math.min(15_000, getRetryAfterMs(retryAfter, status))
      : getRetryAfterMs(retryAfter, status);
  } else if (status === 451 || status === 403) {
    cooldownMs = 300_000;
  } else if (status >= 500) {
    cooldownMs = 10_000;
  }
  hostCooldowns.set(hostKey, now + cooldownMs);
  return cooldownMs;
}

function isHostHealthy(hostKey: string): boolean {
  const until = hostCooldowns.get(hostKey);
  if (!until) return true;
  if (Date.now() >= until) {
    hostCooldowns.delete(hostKey);
    return true;
  }
  return false;
}

export const ALL_TIMEFRAMES: { value: Timeframe; label: string }[] = [
  { value: '1s', label: '1s' },
  { value: '5s', label: '5s' },
  { value: '10s', label: '10s' },
  { value: '15s', label: '15s' },
  { value: '30s', label: '30s' },
  { value: '1m', label: '1m' },
  { value: '2m', label: '2m' },
  { value: '3m', label: '3m' },
  { value: '5m', label: '5m' },
  { value: '10m', label: '10m' },
  { value: '15m', label: '15m' },
  { value: '30m', label: '30m' },
  { value: '1h', label: '1h' },
  { value: '90m', label: '90m' },
  { value: '2h', label: '2h' },
  { value: '3h', label: '3h' },
  { value: '4h', label: '4h' },
  { value: '6h', label: '6h' },
  { value: '8h', label: '8h' },
  { value: '12h', label: '12h' },
  { value: '1d', label: '1D' },
  { value: '2d', label: '2D' },
  { value: '3d', label: '3D' },
  { value: '5d', label: '5D' },
  { value: '1w', label: '1W' },
  { value: '14d', label: '14D' },
  { value: '15d', label: '15D' },
  { value: '1M', label: '1M' },
  { value: '3M', label: '3M' },
  { value: '1Y', label: '1Y' },
];

export const BINANCE_SPOT_TIMEFRAMES: { value: Timeframe; label: string }[] = [
  { value: '1s', label: '1s' },
  { value: '5s', label: '5s' },
  { value: '10s', label: '10s' },
  { value: '15s', label: '15s' },
  { value: '30s', label: '30s' },
  { value: '1m', label: '1m' },
  { value: '3m', label: '3m' },
  { value: '5m', label: '5m' },
  { value: '15m', label: '15m' },
  { value: '30m', label: '30m' },
  { value: '1h', label: '1h' },
  { value: '2h', label: '2h' },
  { value: '4h', label: '4h' },
  { value: '6h', label: '6h' },
  { value: '8h', label: '8h' },
  { value: '12h', label: '12h' },
  { value: '1d', label: '1D' },
  { value: '3d', label: '3D' },
  { value: '1w', label: '1W' },
  { value: '1M', label: '1M' },
];

export const FUTURES_TIMEFRAMES: { value: Timeframe; label: string }[] =
  BINANCE_SPOT_TIMEFRAMES.filter((item) => item.value !== '1s');

export function getSupportedTimeframes(market: MarketType): { value: Timeframe; label: string }[] {
  return market === 'futures' ? FUTURES_TIMEFRAMES : BINANCE_SPOT_TIMEFRAMES;
}

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1s': 1,
  '5s': 5,
  '10s': 10,
  '15s': 15,
  '30s': 30,
  '1m': 60,
  '2m': 120,
  '3m': 180,
  '5m': 300,
  '10m': 600,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '90m': 5400,
  '2h': 7200,
  '3h': 10_800,
  '4h': 14_400,
  '6h': 21_600,
  '8h': 28_800,
  '12h': 43_200,
  '1d': 86_400,
  '2d': 172_800,
  '3d': 259_200,
  '5d': 432_000,
  '1w': 604_800,
  '14d': 1_209_600,
  '15d': 1_296_000,
  '1M': 2_592_000,
  '3M': 7_776_000,
  '1Y': 31_536_000,
};

interface CompactExchangeSymbol {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  pricePrecision: number;
  tickSize: number;
}

interface RawExchangeSymbol {
  symbol: string;
  status: string;
  baseAsset: string;
  quoteAsset: string;
  filters?: Array<{
    filterType: string;
    tickSize?: string;
  }>;
}

interface RawTicker24hr {
  symbol: string;
  lastPrice: string;
  priceChange: string;
  priceChangePercent: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  quoteVolume: string;
}

const symbolCache = new Map<MarketType, { data: SymbolAsset[]; fetchedAt: number }>();
const symbolInFlight = new Map<MarketType, Promise<SymbolAsset[]>>();
const klineCache = new Map<string, { candles: Candle[]; fetchedAt: number }>();

export type KlineSourceProvider = 'Spot Feed' | 'Futures Feed' | 'Local cache' | 'Unavailable';
export interface KlineSourceStatus {
  symbol: string;
  market: MarketType;
  interval: Timeframe;
  provider: KlineSourceProvider;
  updatedAt: number;
  cached: boolean;
}
const klineSourceStatus = new Map<string, KlineSourceStatus>();
const klineSourceListeners = new Set<(status: KlineSourceStatus) => void>();
function klineSourceKey(symbol: string, market: MarketType, interval: Timeframe): string {
  return `${market}:${symbol.toUpperCase()}:${interval}`;
}
function setKlineSourceStatus(status: KlineSourceStatus): void {
  klineSourceStatus.set(klineSourceKey(status.symbol, status.market, status.interval), status);
  for (const listener of klineSourceListeners) {
    try { listener(status); } catch { /* one subscriber must not interrupt feed state */ }
  }
}
export function getKlineSourceStatus(symbol: string, market: MarketType, interval: Timeframe): KlineSourceStatus | null {
  return klineSourceStatus.get(klineSourceKey(symbol, market, interval)) ?? null;
}
export function subscribeKlineSourceStatus(listener: (status: KlineSourceStatus) => void): () => void {
  klineSourceListeners.add(listener);
  return () => { klineSourceListeners.delete(listener); };
}
const klineInFlight = new Map<string, Promise<Candle[]>>();
const tickerCache = new Map<string, { ticker: LiveTicker; fetchedAt: number }>();
const MAX_TICKER_CACHE_ENTRIES = 128;

// Store ONLY tiny stripped exchange metadata (~60KB) instead of raw 25MB+ exchangeInfo JSON graphs
const exchangeInfoCache = new Map<MarketType, { items: CompactExchangeSymbol[]; fetchedAt: number }>();
const exchangeInfoInFlight = new Map<MarketType, Promise<CompactExchangeSymbol[]>>();

function touchTickerCache(market: MarketType, symbol: string, ticker: LiveTicker): void {
  const key = `${market}:${symbol}`;
  if (tickerCache.has(key)) {
    tickerCache.delete(key);
  } else if (tickerCache.size >= MAX_TICKER_CACHE_ENTRIES) {
    const oldestKey = tickerCache.keys().next().value;
    if (oldestKey) tickerCache.delete(oldestKey);
  }
  tickerCache.set(key, { ticker, fetchedAt: Date.now() });
}

const USD_STABLE_QUOTES = new Set([
  'USDT',
  'USDC',
  'FDUSD',
  'USD',
  'BUSD',
  'TUSD',
  'USDP',
  'DAI',
  'USD1',
]);

function computeUsdQuoteVolume(
  quoteAsset: string,
  rawQuoteVol: number,
  tickerMap: Map<string, RawTicker24hr>
): number {
  if (!Number.isFinite(rawQuoteVol) || rawQuoteVol <= 0) return 0;
  if (USD_STABLE_QUOTES.has(quoteAsset)) return rawQuoteVol;

  const directUsdt = tickerMap.get(`${quoteAsset}USDT`);
  if (directUsdt) {
    const px = parseFloat(directUsdt.lastPrice);
    if (Number.isFinite(px) && px > 0) return rawQuoteVol * px;
  }

  const inverseUsdt = tickerMap.get(`USDT${quoteAsset}`);
  if (inverseUsdt) {
    const px = parseFloat(inverseUsdt.lastPrice);
    if (Number.isFinite(px) && px > 0) return rawQuoteVol / px;
  }

  const directUsdc = tickerMap.get(`${quoteAsset}USDC`);
  if (directUsdc) {
    const px = parseFloat(directUsdc.lastPrice);
    if (Number.isFinite(px) && px > 0) return rawQuoteVol * px;
  }

  const inverseUsdc = tickerMap.get(`USDC${quoteAsset}`);
  if (inverseUsdc) {
    const px = parseFloat(inverseUsdc.lastPrice);
    if (Number.isFinite(px) && px > 0) return rawQuoteVol / px;
  }

  const directBtc = tickerMap.get(`${quoteAsset}BTC`);
  const btcUsdt = tickerMap.get('BTCUSDT');
  if (directBtc && btcUsdt) {
    const px1 = parseFloat(directBtc.lastPrice);
    const px2 = parseFloat(btcUsdt.lastPrice);
    if (Number.isFinite(px1) && px1 > 0 && Number.isFinite(px2) && px2 > 0) {
      return rawQuoteVol * px1 * px2;
    }
  }

  return 0;
}

function countDecimals(tickSizeStr: string): number {
  const s = tickSizeStr.trim().toLowerCase();
  const expIdx = s.indexOf('e-');
  if (expIdx !== -1) {
    const exp = parseInt(s.slice(expIdx + 2), 10);
    const mantissa = s.slice(0, expIdx).replace(/\.?0+$/, '');
    const dotInMantissa = mantissa.indexOf('.');
    const extra = dotInMantissa === -1 ? 0 : mantissa.length - dotInMantissa - 1;
    return Number.isFinite(exp) ? exp + extra : 2;
  }
  const trimmed = s.replace(/(\.\d*[1-9])0+$/, '$1').replace(/\.0+$/, '');
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx === -1) return 0;
  return trimmed.length - dotIdx - 1;
}

export function inferPrecisionFromCandles(
  candles: Candle[],
  currentMeta?: { pricePrecision: number; tickSize: number }
): { pricePrecision: number; tickSize: number } {
  if (candles.length === 0) {
    return currentMeta ?? { pricePrecision: 2, tickSize: 0.01 };
  }

  let samplePrice = 0;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (Number.isFinite(candles[i].close) && candles[i].close > 0) {
      samplePrice = candles[i].close;
      break;
    }
  }
  if (samplePrice <= 0) {
    return currentMeta ?? { pricePrecision: 2, tickSize: 0.01 };
  }

  let minPrecision = 2;
  if (samplePrice < 0.0001) minPrecision = 8;
  else if (samplePrice < 0.01) minPrecision = 6;
  else if (samplePrice < 1) minPrecision = 4;
  else if (samplePrice < 25) minPrecision = 3;

  if (currentMeta && currentMeta.tickSize > 0 && currentMeta.pricePrecision >= minPrecision) {
    return currentMeta;
  }

  const precision = Math.min(8, Math.max(minPrecision, currentMeta?.pricePrecision ?? 2));
  const tickSize = Number(Math.pow(10, -precision).toFixed(precision));
  return { pricePrecision: precision, tickSize };
}

async function fetchAttempt(
  url: string,
  timeoutMs: number,
  callerSignal?: AbortSignal
): Promise<Response> {
  if (callerSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCallerAbort = () => controller.abort();
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

async function firstOkResult<T>(tasks: Array<Promise<T>>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (tasks.length === 0) {
      reject(new Error('No network tasks scheduled'));
      return;
    }
    let settled = false;
    let remaining = tasks.length;
    let lastError: unknown;

    for (const task of tasks) {
      task.then(
        (value) => {
          if (!settled) {
            settled = true;
            resolve(value);
          }
        },
        (err) => {
          lastError = err;
          remaining -= 1;
          if (remaining === 0 && !settled) {
            reject(lastError);
          }
        }
      );
    }
  });
}

// Probe the same-origin Binance REST function (Vercel) or Express relay (local dev).
// A static-hosting fallback that returns index.html is rejected by its content type,
// so it can never poison preferProxyUntil or replace real REST candle history.
let proxyEndpointUsable: boolean | null = null;
const proxyEndpointProbePromise: Promise<boolean> =
  typeof window === 'undefined' ||
  !window.location?.origin ||
  window.location.protocol === 'file:'
    ? Promise.resolve(false)
    : (async () => {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 2500);
          const res = await fetch(`${window.location.origin}/api/market/spot/api/v3/time`, {
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          if (!res.ok) return false;
          const contentType = res.headers.get('content-type') ?? '';
          if (!contentType.includes('json')) return false;
          const body = (await res.json()) as { serverTime?: number };
          const serverTime = Number(body?.serverTime);
          return Number.isFinite(serverTime) && serverTime > 0;
        } catch {
          return false;
        }
      })();
if (typeof window !== 'undefined') {
  void proxyEndpointProbePromise.then((ok) => {
    proxyEndpointUsable = ok;
  });
}

async function fetchWithFallback(
  path: string,
  market: MarketType,
  signal?: AbortSignal,
  timeoutMs = 3500
): Promise<Response> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  // Use the same-origin Binance-only REST proxy where available, then rotate through
  // official Binance mirrors if the function/relay is unreachable.
  const hasBrowserProxy =
    typeof window !== 'undefined' &&
    Boolean(window.location?.origin) &&
    proxyEndpointUsable !== false;
  const proxyUrl = hasBrowserProxy ? `${window.location.origin}/api/market/${market}${path}` : '';
  const bases = market === 'futures' ? FUTURES_REST_BASES : SPOT_REST_BASES;
  const startIdx = market === 'futures' ? preferredFuturesBaseIdx : preferredSpotBaseIdx;

  let sawRateLimitStatus: number | null = null;
  let minRateLimitMs = 15_000;
  let lastErr: unknown;

  const attemptTarget = async (
    targetUrl: string,
    hostKey: string,
    customTimeoutMs: number,
    localSignal?: AbortSignal
  ): Promise<Response> => {
    const mergedCtrl = new AbortController();
    const onOuterAbort = () => mergedCtrl.abort();
    const onLocalAbort = () => mergedCtrl.abort();
    signal?.addEventListener('abort', onOuterAbort, { once: true });
    localSignal?.addEventListener('abort', onLocalAbort, { once: true });

    try {
      const res = await fetchAttempt(targetUrl, customTimeoutMs, mergedCtrl.signal);
      if (res.ok) {
        // Static SPA hosts answer unknown /api/* paths with 200 + index.html.
        // Feeding that HTML into res.json() used to reject the whole fetch and
        // skip the remaining mirrors, leaving the chart with only live-stream bars.
        const contentType = res.headers.get('content-type') ?? '';
        if (contentType.includes('text/html')) {
          const htmlErr = new Error(
            `Jalur data ${market === 'futures' ? 'Futures' : 'Spot'} mengembalikan HTML, bukan JSON`
          );
          (htmlErr as Error & { httpStatus?: number }).httpStatus = 502;
          throw htmlErr;
        }
        return res;
      }
      if (res.status === 418 || res.status === 429 || res.status === 451 || res.status === 403 || res.status >= 500) {
        const cd = markHostCooldown(hostKey, res.status, res.headers.get('Retry-After'));
        if (res.status === 418 || res.status === 429) {
          sawRateLimitStatus = res.status;
          minRateLimitMs = Math.min(minRateLimitMs, cd);
        }
      }
      const err = new Error(`Jalur data ${market === 'futures' ? 'Futures' : 'Spot'} HTTP ${res.status}`);
      (err as Error & { httpStatus?: number }).httpStatus = res.status;
      throw err;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if ((err as Error & { httpStatus?: number })?.httpStatus === undefined) {
        // Network/CORS failure on direct mirror -> cool down temporarily
        if (hostKey !== 'proxy') {
          hostCooldowns.set(hostKey, Date.now() + 20_000);
        }
      }
      throw err;
    } finally {
      signal?.removeEventListener('abort', onOuterAbort);
      localSignal?.removeEventListener('abort', onLocalAbort);
    }
  };

  // Alternative 1: Fast-path same-origin Binance relay if direct browser calls were recently blocked/slow
  if (hasBrowserProxy && Date.now() < preferProxyUntil && isHostHealthy('proxy')) {
    try {
      return await attemptTarget(proxyUrl, 'proxy', timeoutMs + 1500);
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      lastErr = err;
    }
  }

  // Pick first healthy direct mirror
  let primaryIdx = startIdx;
  for (let offset = 0; offset < bases.length; offset++) {
    const idx = (startIdx + offset) % bases.length;
    if (isHostHealthy(bases[idx])) {
      primaryIdx = idx;
      break;
    }
  }
  const primaryBase = bases[primaryIdx];

  // Alternative 2: Try primary direct mirror + hedge with server relay after 600ms
  if (hasBrowserProxy && isHostHealthy(primaryBase)) {
    const directCtrl = new AbortController();
    const proxyCtrl = new AbortController();
    const directTask = attemptTarget(`${primaryBase}${path}`, primaryBase, timeoutMs, directCtrl.signal).then((res) => ({
      source: 'direct' as const,
      res,
    }));
    let hedgeTimerId: ReturnType<typeof setTimeout> | null = null;
    const hedgeGate = new Promise<'hedge'>((resolve) => {
      hedgeTimerId = setTimeout(() => resolve('hedge'), 600);
    });

    try {
      const early = await Promise.race([
        directTask.catch((err) => ({ source: 'direct_err' as const, err })),
        hedgeGate,
      ]);
      if (hedgeTimerId) {
        clearTimeout(hedgeTimerId);
        hedgeTimerId = null;
      }
      if (early !== 'hedge' && early.source === 'direct') {
        if (market === 'futures') preferredFuturesBaseIdx = primaryIdx;
        else preferredSpotBaseIdx = primaryIdx;
        return early.res;
      }

      if (early === 'hedge' && isHostHealthy('proxy')) {
        const proxyTask = attemptTarget(proxyUrl, 'proxy', timeoutMs + 1500, proxyCtrl.signal).then((res) => ({
          source: 'proxy' as const,
          res,
        }));
        const winner = await firstOkResult<{ source: 'direct' | 'proxy'; res: Response }>([
          directTask,
          proxyTask,
        ]);
        if (winner.source === 'proxy') {
          directCtrl.abort();
          preferProxyUntil = Date.now() + 180_000;
        } else {
          proxyCtrl.abort();
          if (market === 'futures') preferredFuturesBaseIdx = primaryIdx;
          else preferredSpotBaseIdx = primaryIdx;
        }
        return winner.res;
      }

      if (early !== 'hedge' && early.source === 'direct_err') {
        lastErr = early.err;
      }
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      lastErr = err;
    } finally {
      if (hedgeTimerId) {
        clearTimeout(hedgeTimerId);
        hedgeTimerId = null;
      }
    }
  }

  // Alternative 3: Try server relay directly if not yet attempted
  if (hasBrowserProxy && isHostHealthy('proxy')) {
    try {
      const proxyRes = await attemptTarget(proxyUrl, 'proxy', timeoutMs + 2000);
      preferProxyUntil = Date.now() + 180_000;
      return proxyRes;
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      lastErr = err;
    }
  }

  // Alternative 4: Rotate through all remaining healthy direct mirrors
  const triedBases = new Set<string>();
  for (let offset = 0; offset < bases.length; offset++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const idx = (primaryIdx + offset) % bases.length;
    const base = bases[idx];
    if (!isHostHealthy(base)) continue;
    triedBases.add(base);
    try {
      const res = await attemptTarget(`${base}${path}`, base, timeoutMs);
      if (market === 'futures') preferredFuturesBaseIdx = idx;
      else preferredSpotBaseIdx = idx;
      return res;
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      lastErr = err;
      const status = (err as Error & { httpStatus?: number })?.httpStatus;
      if (status === 400) break;
    }
  }

  // Alternative 5: Last-resort attempt via proxy or remaining cooled mirrors before giving up
  if (hasBrowserProxy && isHostHealthy('proxy')) {
    try {
      return await attemptTarget(proxyUrl, 'proxy', timeoutMs + 2500);
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      lastErr = err;
    }
  }

  for (let offset = 0; offset < bases.length; offset++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const idx = (primaryIdx + offset) % bases.length;
    const base = bases[idx];
    if (triedBases.has(base)) continue;
    try {
      const res = await attemptTarget(`${base}${path}`, base, timeoutMs);
      if (market === 'futures') preferredFuturesBaseIdx = idx;
      else preferredSpotBaseIdx = idx;
      return res;
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      lastErr = err;
      if ((err as Error & { httpStatus?: number })?.httpStatus === 400) break;
    }
  }

  if (sawRateLimitStatus !== null) {
    throw new BinanceRateLimitError(sawRateLimitStatus, minRateLimitMs);
  }

  throw (
    lastErr ??
    new Error(`Gagal terhubung ke jalur data ${market === 'futures' ? 'Futures' : 'Spot'}`)
  );
}

async function getCompactExchangeInfo(market: MarketType): Promise<CompactExchangeSymbol[]> {
  const cached = exchangeInfoCache.get(market);
  if (cached && Date.now() - cached.fetchedAt < 1_800_000) {
    return cached.items;
  }

  const inflight = exchangeInfoInFlight.get(market);
  if (inflight) return inflight;

  const path = market === 'futures' ? '/fapi/v1/exchangeInfo' : '/api/v3/exchangeInfo';
  const job = fetchWithFallback(path, market, undefined, 8000)
    .then((res) => res.json() as Promise<{ symbols: RawExchangeSymbol[] }>)
    .then((raw) => {
      const compact: CompactExchangeSymbol[] = [];
      for (const s of raw.symbols) {
        if (s.status !== 'TRADING') continue;
        const priceFilter = s.filters?.find((f) => f.filterType === 'PRICE_FILTER');
        const tickSizeStr = priceFilter?.tickSize ?? '0.01';
        compact.push({
          symbol: s.symbol,
          baseAsset: s.baseAsset,
          quoteAsset: s.quoteAsset,
          tickSize: parseFloat(tickSizeStr) || 0.01,
          pricePrecision: Math.min(8, Math.max(2, countDecimals(tickSizeStr))),
        });
      }
      exchangeInfoCache.set(market, { items: compact, fetchedAt: Date.now() });
      return compact;
    })
    .finally(() => {
      exchangeInfoInFlight.delete(market);
    });

  exchangeInfoInFlight.set(market, job);
  return job;
}

export function getCachedSymbolsSync(market: MarketType | 'all'): SymbolAsset[] {
  if (market === 'all') {
    const s = symbolCache.get('spot')?.data ?? [];
    const f = symbolCache.get('futures')?.data ?? [];
    if (s.length === 0 && f.length === 0) return [];
    return [...s, ...f].sort(
      (a, b) => (b.quoteVolumeUsd ?? b.quoteVolume) - (a.quoteVolumeUsd ?? a.quoteVolume)
    );
  }
  return symbolCache.get(market)?.data ?? [];
}

export function getCachedTickerSync(symbol: string, market: MarketType): LiveTicker | null {
  const cachedDirect = tickerCache.get(`${market}:${symbol}`);
  const found = symbolCache.get(market)?.data.find((s) => s.symbol === symbol);
  if (cachedDirect && (!found || cachedDirect.fetchedAt >= (symbolCache.get(market)?.fetchedAt ?? 0))) {
    return cachedDirect.ticker;
  }
  if (!found || !Number.isFinite(found.lastPrice) || found.lastPrice <= 0) {
    return cachedDirect?.ticker ?? null;
  }
  const pct = found.priceChangePercent || 0;
  const approxOpen = pct !== -100 ? found.lastPrice / (1 + pct / 100) : found.lastPrice;
  return {
    symbol: found.symbol,
    lastPrice: found.lastPrice,
    priceChange: found.lastPrice - approxOpen,
    priceChangePercent: pct,
    highPrice: found.highPrice,
    lowPrice: found.lowPrice,
    volume: found.volume,
    quoteVolume: found.quoteVolume,
  };
}

const symbolMetaCache = new Map<string, { pricePrecision: number; tickSize: number }>();

export async function fetchSymbols(
  market: MarketType,
  forceRefresh = false
): Promise<SymbolAsset[]> {
  let cached = symbolCache.get(market);
  if (!cached) {
    const idbSym = await loadSymbolsFromIdbCache(market);
    if (idbSym && idbSym.data.length > 0 && !symbolCache.has(market)) {
      cached = { data: idbSym.data, fetchedAt: idbSym.savedAtMs };
      symbolCache.set(market, cached);
    }
  }
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 180_000) {
    return cached.data;
  }

  if (!forceRefresh) {
    const existingFlight = symbolInFlight.get(market);
    if (existingFlight) return existingFlight;
  }

  const job = (async () => {
    const tickerPath = market === 'futures' ? '/fapi/v1/ticker/24hr' : '/api/v3/ticker/24hr';

    const [infoItems, tickerRes] = await Promise.all([
      getCompactExchangeInfo(market),
      fetchWithFallback(tickerPath, market, undefined, 8000),
    ]);

    const tickersJson = (await tickerRes.json()) as RawTicker24hr[];

    const tickerMap = new Map<string, RawTicker24hr>();
    for (const t of tickersJson) {
      tickerMap.set(t.symbol, t);
    }

    const assets: SymbolAsset[] = [];
    for (const s of infoItems) {
      const ticker = tickerMap.get(s.symbol);
      if (!ticker) continue;

      const lastPrice = parseFloat(ticker.lastPrice);
      if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;

      const rawQuoteVol = parseFloat(ticker.quoteVolume) || 0;
      const quoteVolumeUsd = computeUsdQuoteVolume(s.quoteAsset, rawQuoteVol, tickerMap);

      assets.push({
        symbol: s.symbol,
        baseAsset: s.baseAsset,
        quoteAsset: s.quoteAsset,
        market,
        pricePrecision: s.pricePrecision,
        tickSize: s.tickSize,
        lastPrice,
        priceChangePercent: parseFloat(ticker.priceChangePercent) || 0,
        highPrice: parseFloat(ticker.highPrice) || lastPrice,
        lowPrice: parseFloat(ticker.lowPrice) || lastPrice,
        quoteVolume: rawQuoteVol,
        quoteVolumeUsd,
        volume: parseFloat(ticker.volume) || 0,
      });
    }

    assets.sort(
      (a, b) => (b.quoteVolumeUsd ?? b.quoteVolume) - (a.quoteVolumeUsd ?? a.quoteVolume)
    );
    symbolCache.set(market, { data: assets, fetchedAt: Date.now() });
    void saveSymbolsToIdbCache(market, assets);
    return assets;
  })();

  symbolInFlight.set(market, job);
  try {
    return await job;
  } catch (err) {
    if (cached && cached.data.length > 0) {
      return cached.data;
    }
    throw err;
  } finally {
    if (symbolInFlight.get(market) === job) {
      symbolInFlight.delete(market);
    }
  }
}

export async function fetchAllBinanceSymbols(forceRefresh = false): Promise<SymbolAsset[]> {
  const [spot, futures] = await Promise.all([
    fetchSymbols('spot', forceRefresh).catch(() => getCachedSymbolsSync('spot')),
    fetchSymbols('futures', forceRefresh).catch(() => getCachedSymbolsSync('futures')),
  ]);
  return [...spot, ...futures].sort(
    (a, b) => (b.quoteVolumeUsd ?? b.quoteVolume) - (a.quoteVolumeUsd ?? a.quoteVolume)
  );
}

export function warmupSymbolsBackground(): void {
  if (didWarmupSymbols) return;
  didWarmupSymbols = true;
  void fetchAllBinanceSymbols(false)
    .then((all) => {
      if (all.length === 0) {
        didWarmupSymbols = false;
      }
    })
    .catch(() => {
      didWarmupSymbols = false;
    });
}

export async function fetch24hrTicker(
  symbol: string,
  market: MarketType,
  signal?: AbortSignal
): Promise<LiveTicker> {
  const path =
    market === 'futures'
      ? `/fapi/v1/ticker/24hr?symbol=${encodeURIComponent(symbol)}`
      : `/api/v3/ticker/24hr?symbol=${encodeURIComponent(symbol)}`;

  const res = await fetchWithFallback(path, market, signal);
  const raw = (await res.json()) as RawTicker24hr;
  const candidate: LiveTicker = {
    symbol: raw?.symbol,
    lastPrice: parseFloat(raw?.lastPrice),
    priceChange: parseFloat(raw?.priceChange) || 0,
    priceChangePercent: parseFloat(raw?.priceChangePercent) || 0,
    highPrice: parseFloat(raw?.highPrice) || parseFloat(raw?.lastPrice),
    lowPrice: parseFloat(raw?.lowPrice) || parseFloat(raw?.lastPrice),
    volume: parseFloat(raw?.volume) || 0,
    quoteVolume: parseFloat(raw?.quoteVolume) || 0,
  };
  const validRes = validateLiveTicker(candidate, symbol);
  if (!validRes.ok) {
    throw new Error(validRes.error);
  }
  touchTickerCache(market, validRes.value.symbol, validRes.value);
  return validRes.value;
}

export async function fetchSymbolMeta(
  symbol: string,
  market: MarketType,
  signal?: AbortSignal
): Promise<{ pricePrecision: number; tickSize: number }> {
  const metaKey = `${market}:${symbol}`;
  const memoMeta = symbolMetaCache.get(metaKey);
  if (memoMeta) return memoMeta;

  const cachedSym = symbolCache.get(market)?.data.find((s) => s.symbol === symbol);
  if (cachedSym) {
    const meta = { pricePrecision: cachedSym.pricePrecision, tickSize: cachedSym.tickSize };
    symbolMetaCache.set(metaKey, meta);
    return meta;
  }

  const cachedCompact = exchangeInfoCache.get(market)?.items.find((s) => s.symbol === symbol);
  if (cachedCompact) {
    const meta = { pricePrecision: cachedCompact.pricePrecision, tickSize: cachedCompact.tickSize };
    symbolMetaCache.set(metaKey, meta);
    return meta;
  }

  try {
    if (market === 'futures') {
      const items = await getCompactExchangeInfo('futures');
      const found = items.find((s) => s.symbol === symbol);
      if (found) {
        const meta = { pricePrecision: found.pricePrecision, tickSize: found.tickSize };
        symbolMetaCache.set(metaKey, meta);
        return meta;
      }
    } else {
      // Single-symbol spot query (~1KB) avoids downloading huge 2MB spot exchangeInfo synchronously
      const raw = (await fetchWithFallback(
        `/api/v3/exchangeInfo?symbol=${encodeURIComponent(symbol)}`,
        'spot',
        signal
      ).then((r) => r.json())) as { symbols: RawExchangeSymbol[] };
      const info = raw.symbols.find((s) => s.symbol === symbol);
      const tickSizeStr =
        info?.filters?.find((f) => f.filterType === 'PRICE_FILTER')?.tickSize ?? '0.01';
      const tickSize = parseFloat(tickSizeStr) || 0.01;
      const meta = {
        pricePrecision: Math.min(8, Math.max(2, countDecimals(tickSizeStr))),
        tickSize,
      };
      symbolMetaCache.set(metaKey, meta);
      return meta;
    }
  } catch {
    // Fallback below
  }
  return { pricePrecision: 2, tickSize: 0.01 };
}

type RawKline = [
  number,
  string,
  string,
  string,
  string,
  string,
  number,
  string,
  ...unknown[],
];

function parseRawKlines(raw: RawKline[]): Candle[] {
  const candidates: unknown[] = [];
  for (const k of raw) {
    if (!Array.isArray(k) || k.length < 8) continue;
    const time = Math.floor(Number(k[0]) / 1000);
    const open = parseFloat(k[1]);
    const high = parseFloat(k[2]);
    const low = parseFloat(k[3]);
    const close = parseFloat(k[4]);
    const volume = parseFloat(k[5]);
    const closeTimeMs = normalizeBinanceCloseTimeMs(Number(k[6]));
    const quoteVolume = parseFloat(k[7]);
    if (
      !Number.isFinite(time) ||
      time <= 0 ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0
    ) {
      continue;
    }
    candidates.push({
      time: time as UTCTimestamp,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
      quoteVolume: Number.isFinite(quoteVolume) && quoteVolume >= 0 ? quoteVolume : 0,
      volumeKind: 'trade',
      closeTimeMs,
    });
  }
  const seriesRes = sanitizeCandleSeries(candidates);
  return seriesRes.ok ? seriesRes.value : [];
}

// Binance klines endpoints (spot uiKlines/klines and futures /fapi/v1/klines)
// accept up to 1000 bars per request; the terminal default history is 1000 candles.
const MAX_KLINE_LIMIT = 1000;

const MAX_KLINE_CACHE_ENTRIES = 256;

function makeKlineCacheKey(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  limit: number,
  endTimeMs?: number
): string {
  const safeLimit = Math.max(1, Math.min(MAX_KLINE_LIMIT, limit));
  return `${market}:${symbol}:${interval}:${safeLimit}:${endTimeMs ?? 'latest'}`;
}

function touchKlineCache(key: string, value: { candles: Candle[]; fetchedAt: number }): void {
  klineCache.delete(key);
  klineCache.set(key, value);
}

function findFreshLatestCachedEntry(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  requestedLimit: number,
  maxAgeMs: number
): Candle[] | null {
  const exactKey = makeKlineCacheKey(symbol, interval, market, requestedLimit);
  const exact = klineCache.get(exactKey);
  if (exact && exact.candles.length > 0 && Date.now() - exact.fetchedAt < maxAgeMs) {
    touchKlineCache(exactKey, exact);
    return exact.candles;
  }

  // Superset lookup: reuse any cached latest frame with >= requestedLimit bars
  const prefix = `${market}:${symbol}:${interval}:`;
  const now = Date.now();
  for (const [k, v] of klineCache.entries()) {
    if (!k.startsWith(prefix) || !k.endsWith(':latest')) continue;
    if (v.candles.length >= requestedLimit && now - v.fetchedAt < maxAgeMs) {
      touchKlineCache(k, v);
      return v.candles.slice(v.candles.length - requestedLimit);
    }
  }
  return null;
}

export function getCachedKlines(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  limit = MAX_KLINE_LIMIT
): Candle[] | null {
  const safeLimit = Math.max(1, Math.min(MAX_KLINE_LIMIT, limit));
  return findFreshLatestCachedEntry(symbol, interval, market, safeLimit, 120_000);
}

export function getStaleCachedKlines(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  limit = MAX_KLINE_LIMIT
): Candle[] | null {
  const safeLimit = Math.max(1, Math.min(MAX_KLINE_LIMIT, limit));
  return findFreshLatestCachedEntry(symbol, interval, market, safeLimit, Number.MAX_SAFE_INTEGER);
}

const BACKUP_CANDLES_STORAGE_KEY = 'btc_terminal_backup_candles_v1';

// IndexedDB kline-cache writes are coalesced per symbol:interval: market bursts
// (symbol switch + 6-TF prefetch) each cloned 1000 candles into a fresh
// transaction within the same second. The trailing timer keeps only the latest payload.
const klinesIdbWriteTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleKlinesIdbWrite(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  candles: Candle[]
): void {
  const cacheKey = `${market}:${symbol}:${interval}`;
  const existingTimer = klinesIdbWriteTimers.get(cacheKey);
  if (existingTimer) clearTimeout(existingTimer);
  klinesIdbWriteTimers.set(
    cacheKey,
    setTimeout(() => {
      klinesIdbWriteTimers.delete(cacheKey);
      void saveKlinesToIdbCache(symbol, interval, market, candles);
    }, 1500)
  );
}

let lastBackupCandlesFingerprint: string | null = null;

export function saveBackupCandles(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  candles: Candle[]
): void {
  if (candles.length === 0) return;
  scheduleKlinesIdbWrite(symbol, interval, market, candles);
  if (typeof localStorage === 'undefined') return;
  try {
    const trimmed = candles.length > 1000 ? candles.slice(candles.length - 1000) : candles;
    const lastBar = trimmed[trimmed.length - 1];
    const fingerprint = `${market}:${symbol}:${interval}:${lastBar.time}:${lastBar.close}:${lastBar.volume}`;
    // Skip redundant synchronous writes when the tail snapshot has not changed.
    if (fingerprint === lastBackupCandlesFingerprint) return;
    lastBackupCandlesFingerprint = fingerprint;
    localStorage.setItem(
      BACKUP_CANDLES_STORAGE_KEY,
      JSON.stringify({
        key: `${market}:${symbol}:${interval}`,
        savedAt: Date.now(),
        candles: trimmed,
      })
    );
  } catch {
    lastBackupCandlesFingerprint = null;
    // Ignore quota or storage restriction errors
  }
}

export function getBackupCandles(
  symbol: string,
  interval: Timeframe,
  market: MarketType
): Candle[] | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(BACKUP_CANDLES_STORAGE_KEY);
    if (!raw) return null;
    const parsedRes = safeJsonParse<{ key?: string; savedAt?: number; candles?: unknown[] }>(
      raw,
      'backupCandles',
      512_000
    );
    if (!parsedRes.ok || parsedRes.value.key !== `${market}:${symbol}:${interval}`) {
      return null;
    }
    const seriesRes = sanitizeCandleSeries(parsedRes.value.candles, { requireNonEmpty: true });
    return seriesRes.ok ? seriesRes.value : null;
  } catch {
    return null;
  }
}

export async function loadIdbKlinesFallback(
  symbol: string,
  interval: Timeframe,
  market: MarketType
): Promise<Candle[] | null> {
  const idbCandles = await loadKlinesFromIdbCache(symbol, interval, market);
  if (idbCandles && idbCandles.length > 0) {
    setKlineSourceStatus({ symbol, market, interval, provider: 'Local cache', updatedAt: Date.now(), cached: true });
    const key = makeKlineCacheKey(symbol, interval, market, idbCandles.length);
    if (!klineCache.has(key)) {
      touchKlineCache(key, { candles: idbCandles, fetchedAt: Date.now() - 120_000 });
    }
    return idbCandles;
  }
  return null;
}

export async function fetchKlines(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  limit = MAX_KLINE_LIMIT,
  endTimeMs?: number,
  bypassCache = false,
  signal?: AbortSignal
): Promise<Candle[]> {
  if (market === 'futures' && interval === '1s') {
    throw new Error('Timeframe 1s tidak didukung pada pasar Futures.');
  }

  const safeLimit = Math.max(1, Math.min(MAX_KLINE_LIMIT, limit));
  const cacheKey = makeKlineCacheKey(symbol, interval, market, safeLimit, endTimeMs);

  if (!bypassCache) {
    if (endTimeMs) {
      const cached = klineCache.get(cacheKey);
      if (cached && cached.candles.length > 0) {
        touchKlineCache(cacheKey, cached);
        const previousSource = getKlineSourceStatus(symbol, market, interval);
        setKlineSourceStatus({ symbol, market, interval, provider: previousSource?.provider ?? 'Local cache', updatedAt: cached.fetchedAt, cached: true });
        return cached.candles;
      }
    } else {
      const fresh = findFreshLatestCachedEntry(symbol, interval, market, safeLimit, 12_000);
      if (fresh) {
        const previousSource = getKlineSourceStatus(symbol, market, interval);
        setKlineSourceStatus({ symbol, market, interval, provider: previousSource?.provider ?? 'Local cache', updatedAt: Date.now(), cached: true });
        return fresh;
      }
    }
    const inFlight = klineInFlight.get(cacheKey);
    if (inFlight) return inFlight;
  }

  const runFetch = async (): Promise<Candle[]> => {
    let candles: Candle[] = [];
    let resolvedProvider: KlineSourceProvider = market === 'futures' ? 'Futures Feed' : 'Spot Feed';
    const params = new URLSearchParams({
      symbol,
      interval,
      limit: String(safeLimit),
    });
    if (endTimeMs) {
      params.set('endTime', String(endTimeMs));
    }

    let primaryError: unknown = null;
    let parsedCandles: Candle[] = [];
    try {
      let res: Response;
      if (market === 'futures') {
        res = await fetchWithFallback(`/fapi/v1/klines?${params.toString()}`, 'futures', signal);
      } else {
        try {
          res = await fetchWithFallback(`/api/v3/uiKlines?${params.toString()}`, 'spot', signal);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) throw err;
          res = await fetchWithFallback(`/api/v3/klines?${params.toString()}`, 'spot', signal);
        }
      }
      const raw = (await res.json()) as RawKline[];
      parsedCandles = Array.isArray(raw) ? parseRawKlines(raw) : [];
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) throw err;
      primaryError = err;
    }

    candles = parsedCandles.length > safeLimit
      ? parsedCandles.slice(parsedCandles.length - safeLimit)
      : parsedCandles;

    if (candles.length === 0) {
      // An HTTP 200 with an empty/malformed payload is still a source failure.
      // Never leave a previous venue label visible when every source returned no bars.
      setKlineSourceStatus({ symbol, market, interval, provider: 'Unavailable', updatedAt: Date.now(), cached: false });
      if (primaryError) throw primaryError;
    }
    if (candles.length > 0) {
      setKlineSourceStatus({ symbol, market, interval, provider: resolvedProvider, updatedAt: Date.now(), cached: false });
    }

    // Keep LRU klineCache warm across all 14 TFs + multiple pairs without bloating RAM
    if (!bypassCache && candles.length > 0 && (endTimeMs || safeLimit >= 60)) {
      if (klineCache.has(cacheKey)) {
        klineCache.delete(cacheKey);
      } else if (klineCache.size >= MAX_KLINE_CACHE_ENTRIES) {
        const oldestKey = klineCache.keys().next().value;
        if (oldestKey) klineCache.delete(oldestKey);
      }
      klineCache.set(cacheKey, { candles, fetchedAt: Date.now() });
      if (!endTimeMs && safeLimit >= 60) {
        scheduleKlinesIdbWrite(symbol, interval, market, candles);
      }
    }
    return candles;
  };

  if (!bypassCache && !endTimeMs && !signal) {
    const p = runFetch().finally(() => {
      if (klineInFlight.get(cacheKey) === p) {
        klineInFlight.delete(cacheKey);
      }
    });
    klineInFlight.set(cacheKey, p);
    return p;
  }

  return runFetch();
}

export function prefetchKlines(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  limit = MAX_KLINE_LIMIT
): void {
  const safeLimit = Math.max(1, Math.min(MAX_KLINE_LIMIT, limit));
  if (getCachedKlines(symbol, interval, market, safeLimit)) return;
  void fetchKlines(symbol, interval, market, safeLimit).catch(() => {
    // Silent background prefetch
  });
}

export async function syncBinanceServerTime(
  market: MarketType = 'spot',
  force = false
): Promise<number> {
  const now = Date.now();
  if (!force && bestServerTimeRttMs < 500 && now - lastServerTimeSyncAt < 45_000) {
    return binanceTimeOffsetMs;
  }
  if (serverTimeInFlight) return serverTimeInFlight;

  const path = market === 'futures' ? '/fapi/v1/time' : '/api/v3/time';
  const job = (async () => {
    try {
      const t0 = Date.now();
      const res = await fetchWithFallback(path, market, undefined, 2500);
      const t1 = Date.now();
      const rtt = t1 - t0;
      const body = (await res.json()) as { serverTime?: number };
      const serverTime = Number(body?.serverTime);
      if (Number.isFinite(serverTime) && serverTime > 0 && rtt < 2000) {
        const estimatedServerNowAtT1 = serverTime + rtt / 2;
        const measuredOffset = Math.round(estimatedServerNowAtT1 - t1);
        const driftFromCurrent = Math.abs(measuredOffset - binanceTimeOffsetMs);
        if (
          bestServerTimeRttMs === Infinity ||
          rtt <= bestServerTimeRttMs + 80 ||
          driftFromCurrent > 350
        ) {
          binanceTimeOffsetMs = measuredOffset;
          bestServerTimeRttMs = Math.min(bestServerTimeRttMs, rtt);
          notifyServerTimeSynced();
        }
        lastServerTimeSyncAt = t1;
      }
    } catch {
      // Keep previous offset if transient /time call fails
    }
    return binanceTimeOffsetMs;
  })().finally(() => {
    if (serverTimeInFlight === job) {
      serverTimeInFlight = null;
    }
  });

  serverTimeInFlight = job;
  return job;
}

export interface StreamHandlers {
  onCandle: (candle: Candle, isClosed: boolean, eventTimeMs?: number) => void;
  onCandlesSync?: (recentCandles: Candle[], syncedAtMs: number) => void;
  onTradePrice?: (price: number, tradeTimeMs: number, qty: number, eventTimeMs?: number) => void;
  onTicker: (ticker: LiveTicker, eventTimeMs?: number) => void;
  onStatusChange?: (status: 'connecting' | 'live' | 'reconnecting' | 'error') => void;
}

export function subscribeMarketStream(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  handlers: StreamHandlers
): () => void {
  const lower = symbol.toLowerCase();
  const klineStream = `${lower}@kline_${interval}`;
  const tickerStream = `${lower}@ticker`;
  const aggTradeStream = `${lower}@aggTrade`;
  const streams = `${klineStream}/${tickerStream}/${aggTradeStream}`;

  let ws: WebSocket | null = null;
  let sse: EventSource | null = null;
  let closedByUser = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  let sseBootstrapTimer: ReturnType<typeof setTimeout> | null = null;
  let initialRestTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let watchdogTimer: ReturnType<typeof setInterval> | null = null;

  let attempt = 0;
  let wsFailures = 0;
  let directWsMsgStreak = 0;
  let wsOpen = false;
  let sseActive = false;
  let sseStartedAt = 0;
  let wsConnectedAt = 0;
  let lastWsMsgAt = 0;
  let lastSseMsgAt = 0;
  let lastRestOkAt = 0;
  let pollInFlight = false;
  let lastRestAttemptAt = 0;
  const restMinIntervalMs = 0;
  let restRetryAfterAt = 0;
  let syncAbortController: AbortController | null = null;

  // Emit stream status transitions only - per-message emission scheduled a state
  // update for every WS frame even though React bails out on identical values.
  let lastStreamStatus: 'connecting' | 'live' | 'reconnecting' | 'error' | null = null;
  const emitStreamStatus = (status: 'connecting' | 'live' | 'reconnecting' | 'error') => {
    if (lastStreamStatus === status) return;
    lastStreamStatus = status;
    handlers.onStatusChange?.(status);
  };

  const isAnyStreamFresh = (windowMs = 2_500) => {
    const now = Date.now();
    return (
      (wsOpen && now - lastWsMsgAt <= windowMs) ||
      (sseActive && now - lastSseMsgAt <= windowMs) ||
      now - lastRestOkAt <= windowMs
    );
  };

  const syncViaRest = async (barCount = 2) => {
    const reqStartMs = Date.now();
    const effectiveBarCount = interval === '1s' ? Math.max(barCount, 10) : barCount;
    if (
      closedByUser ||
      reqStartMs < restRetryAfterAt ||
      pollInFlight ||
      reqStartMs - lastRestAttemptAt < restMinIntervalMs
    ) {
      return;
    }
    pollInFlight = true;
    lastRestAttemptAt = reqStartMs;
    const requestController = new AbortController();
    const requestTimeout = setTimeout(() => requestController.abort(), 10_000);
    syncAbortController = requestController;
    try {
      const [recentRes, tickerRes] = await Promise.allSettled([
        fetchKlines(
          symbol,
          interval,
          market,
          effectiveBarCount,
          undefined,
          true,
          requestController.signal
        ),
        fetch24hrTicker(symbol, market, requestController.signal),
      ]);
      if (closedByUser || requestController.signal.aborted) return;
      // Do not clobber fresher WebSocket/SSE frames that arrived while REST was in-flight
      if (lastWsMsgAt > reqStartMs || lastSseMsgAt > reqStartMs) {
        return;
      }
      const rejectedResults = [recentRes, tickerRes].filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected'
      );
      const rateLimitError = rejectedResults
        .map((result) => result.reason)
        .find((reason): reason is BinanceRateLimitError => reason instanceof BinanceRateLimitError);
      if (rateLimitError && recentRes.status === 'rejected' && tickerRes.status === 'rejected') {
        restRetryAfterAt = Date.now() + Math.max(12_000, rateLimitError.retryAfterMs);
        if (!isAnyStreamFresh(4_500)) {
          emitStreamStatus('reconnecting');
        }
        return;
      }
      let gotData = false;
      const snapshotEventMs = getSyncedBinanceNowMs();
      if (recentRes.status === 'fulfilled' && recentRes.value.length > 0) {
        gotData = true;
        handlers.onCandlesSync?.(recentRes.value, snapshotEventMs);
        const latest = recentRes.value[recentRes.value.length - 1];
        handlers.onCandle(latest, false, snapshotEventMs);
      }
      if (tickerRes.status === 'fulfilled' && tickerRes.value.lastPrice > 0) {
        gotData = true;
        handlers.onTicker(tickerRes.value, snapshotEventMs);
      }
      if (gotData) {
        lastRestOkAt = Date.now();
        emitStreamStatus('live');
      } else if (!isAnyStreamFresh(4_500)) {
        emitStreamStatus('reconnecting');
      }
    } catch (error) {
      if (error instanceof BinanceRateLimitError) {
        restRetryAfterAt = Date.now() + Math.max(12_000, error.retryAfterMs);
      }
    } finally {
      clearTimeout(requestTimeout);
      if (syncAbortController === requestController) syncAbortController = null;
      pollInFlight = false;
    }
  };

  const cleanupWs = () => {
    wsOpen = false;
    directWsMsgStreak = 0;
    if (connectTimeoutTimer) {
      clearTimeout(connectTimeoutTimer);
      connectTimeoutTimer = null;
    }
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
        try {
          ws.close();
        } catch {
          // Ignore close error
        }
      }
      ws = null;
    }
  };

  const cleanupSse = () => {
    sseActive = false;
    if (sseReconnectTimer) {
      clearTimeout(sseReconnectTimer);
      sseReconnectTimer = null;
    }
    if (sse) {
      sse.onopen = null;
      sse.onmessage = null;
      sse.onerror = null;
      try {
        sse.close();
      } catch {
        // Ignore close error
      }
      sse = null;
    }
  };

  const scheduleReconnect = (immediate = false) => {
    if (closedByUser) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    attempt += 1;
    const baseDelay = Math.min(4_000, 180 * Math.pow(1.45, Math.min(attempt, 8)));
    const jitter = Math.random() * 140;
    const delay = immediate ? 80 : Math.round(baseDelay + jitter);
    if (!isAnyStreamFresh(4_500)) {
      emitStreamStatus('reconnecting');
    }
    reconnectTimer = setTimeout(connectWs, delay);
  };

  const processStreamPayload = (streamName: string | undefined, payload: Record<string, unknown>) => {
    const payloadSym = typeof payload.s === 'string' ? payload.s : '';
    if (payloadSym && payloadSym !== symbol) return;

    const receiveLocalMs = Date.now();
    const ev = typeof payload.e === 'string' ? payload.e : '';
    const rawEventTime = Number(payload.E);
    const hasServerEventTime = Number.isFinite(rawEventTime) && rawEventTime > 0;
    if (hasServerEventTime) {
      applyWsEventTimeSample(rawEventTime, receiveLocalMs);
    }
    const safeEventTimeMs = hasServerEventTime ? rawEventTime : receiveLocalMs + binanceTimeOffsetMs;

    if (streamName?.includes('@kline_') || ev === 'kline') {
      const k = payload.k as {
        s: string;
        t: number;
        T?: number;
        o: string;
        h: string;
        l: string;
        c: string;
        v: string;
        q: string;
        x: boolean;
      };
      if (!k || (k.s && k.s !== symbol)) return;
      const time = Math.floor(Number(k.t) / 1000);
      const open = parseFloat(k.o);
      const high = parseFloat(k.h);
      const low = parseFloat(k.l);
      const close = parseFloat(k.c);
      const volume = parseFloat(k.v);
      const quoteVolume = parseFloat(k.q);
      const closeTimeMs = k.T !== undefined ? normalizeBinanceCloseTimeMs(Number(k.T)) : undefined;
      if (
        !Number.isFinite(time) ||
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close) ||
        open <= 0 ||
        high <= 0 ||
        low <= 0 ||
        close <= 0
      ) {
        return;
      }
      const candleRes = validateCandle(
        {
          time: time as UTCTimestamp,
          open,
          high: Math.max(high, open, close),
          low: Math.min(low, open, close),
          close,
          volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
          quoteVolume: Number.isFinite(quoteVolume) && quoteVolume >= 0 ? quoteVolume : 0,
          volumeKind: 'trade',
          closeTimeMs,
        },
        'wsKline'
      );
      if (!candleRes.ok) return;
      handlers.onCandle(candleRes.value, Boolean(k.x), safeEventTimeMs);
    } else if (streamName?.includes('@aggTrade') || ev === 'aggTrade') {
      const price = parseFloat(String(payload.p ?? ''));
      const qty = parseFloat(String(payload.q ?? '0'));
      const tradeTimeMs = Number(payload.T ?? safeEventTimeMs);
      if (Number.isFinite(price) && price > 0) {
        handlers.onTradePrice?.(
          price,
          Number.isFinite(tradeTimeMs) ? tradeTimeMs : safeEventTimeMs,
          Number.isFinite(qty) && qty >= 0 ? qty : 0,
          safeEventTimeMs
        );
      }
    } else if (streamName?.includes('@ticker') || ev === '24hrTicker') {
      const d = payload as {
        s: string;
        c: string;
        p: string;
        P: string;
        h: string;
        l: string;
        v: string;
        q: string;
      };
      const lastPrice = parseFloat(d.c);
      const tickerRes = validateLiveTicker(
        {
          symbol: d.s,
          lastPrice,
          priceChange: parseFloat(d.p) || 0,
          priceChangePercent: parseFloat(d.P) || 0,
          highPrice: parseFloat(d.h) || lastPrice,
          lowPrice: parseFloat(d.l) || lastPrice,
          volume: parseFloat(d.v) || 0,
          quoteVolume: parseFloat(d.q) || 0,
        },
        symbol
      );
      if (!tickerRes.ok) return;
      handlers.onTicker(tickerRes.value, safeEventTimeMs);
    }
  };

  // Alternative Stream Path 2: Server-Sent Events (/api/stream) over HTTPS
  // Automatically bridges Binance WS + server-side REST fallback when browser direct WebSocket is blocked/slow
  const startSseFallback = () => {
    if (!import.meta.env?.DEV) return;
    if (
      closedByUser ||
      sse ||
      typeof window === 'undefined' ||
      typeof EventSource === 'undefined'
    ) {
      return;
    }

    // Do not repeatedly open an SSE endpoint on static hosting. The local SSE
    // relay is available only when the one-time Binance proxy probe succeeds.
    if (proxyEndpointUsable === null) {
      void proxyEndpointProbePromise.then((available) => {
        if (available) startSseFallback();
      });
      return;
    }
    if (!proxyEndpointUsable) return;

    const qs = new URLSearchParams({ symbol, market, interval });
    const streamUrl = `${window.location.origin}/api/stream?${qs.toString()}`;
    sseStartedAt = Date.now();
    try {
      sse = new EventSource(streamUrl);
    } catch {
      sseStartedAt = 0;
      return;
    }

    sse.onopen = () => {
      if (closedByUser) return;
      sseActive = true;
      lastSseMsgAt = Date.now();
      emitStreamStatus('live');
    };

    sse.onmessage = (event) => {
      if (closedByUser) return;
      lastSseMsgAt = Date.now();
      sseActive = true;
      emitStreamStatus('live');
      // Avoid double-applying frames when direct WS is actively flowing
      if (wsOpen && Date.now() - lastWsMsgAt < 1_500 && directWsMsgStreak >= 2) {
        return;
      }
      try {
        const msg = JSON.parse(event.data as string) as {
          stream?: string;
          data?: Record<string, unknown>;
          e?: string;
        };
        if (msg.data && typeof msg.data === 'object') {
          processStreamPayload(msg.stream, msg.data);
        } else if (msg.e) {
          processStreamPayload(undefined, msg as unknown as Record<string, unknown>);
        }
      } catch {
        // Ignore malformed SSE JSON frame
      }
    };

    sse.onerror = () => {
      sseActive = false;
      if (closedByUser) return;
      if (sse) {
        try {
          sse.close();
        } catch {
          // Ignore
        }
        sse = null;
      }
      if (!sseReconnectTimer && (!wsOpen || Date.now() - lastWsMsgAt > 2_000)) {
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null;
          startSseFallback();
        }, 2_000);
      }
    };
  };

  const connectWs = () => {
    if (closedByUser) return;
    cleanupWs();
    if (attempt === 0 && !isAnyStreamFresh(4_000)) {
      handlers.onStatusChange?.('connecting');
    }

    const base =
      market === 'futures'
        ? FUTURES_WS_BASES[attempt % FUTURES_WS_BASES.length]
        : SPOT_WS_BASES[attempt % SPOT_WS_BASES.length];

    const isRawWs = base.endsWith('/ws');
    const url = isRawWs ? `${base}/${klineStream ?? aggTradeStream}` : `${base}?streams=${streams}`;
    try {
      ws = new WebSocket(url);
    } catch {
      wsFailures += 1;
      startSseFallback();
      scheduleReconnect();
      return;
    }

    // Rapid failover: switch WS mirror + spin up SSE bridge if handshake stalls > 2s
    connectTimeoutTimer = setTimeout(() => {
      connectTimeoutTimer = null;
      if (!closedByUser && !wsOpen) {
        wsFailures += 1;
        cleanupWs();
        startSseFallback();
        scheduleReconnect(true);
      }
    }, 2_000);

    ws.onopen = () => {
      if (closedByUser) return;
      if (connectTimeoutTimer) {
        clearTimeout(connectTimeoutTimer);
        connectTimeoutTimer = null;
      }
      wsOpen = true;
      wsConnectedAt = Date.now();
      lastWsMsgAt = wsConnectedAt;
      attempt = 0;
      emitStreamStatus('live');

      if (isRawWs && ws) {
        const subParams = klineStream
          ? [klineStream, tickerStream, aggTradeStream]
          : [tickerStream, aggTradeStream];
        try {
          ws.send(
            JSON.stringify({
              method: 'SUBSCRIBE',
              params: subParams,
              id: 1,
            })
          );
        } catch {
          // Non-fatal
        }
      }
    };

    ws.onmessage = (event) => {
      lastWsMsgAt = Date.now();
      directWsMsgStreak += 1;
      wsFailures = 0;
      emitStreamStatus('live');
      if (sse && directWsMsgStreak >= 3) {
        cleanupSse();
      }
      try {
        const msg = JSON.parse(event.data as string) as {
          stream?: string;
          data?: Record<string, unknown>;
          e?: string;
        };
        if (msg.data && typeof msg.data === 'object') {
          processStreamPayload(msg.stream, msg.data);
        } else if (msg.e) {
          processStreamPayload(undefined, msg as unknown as Record<string, unknown>);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      if (!closedByUser) {
        wsFailures += 1;
        cleanupWs();
        startSseFallback();
        scheduleReconnect();
      }
    };

    ws.onclose = () => {
      if (!closedByUser) {
        wsOpen = false;
        wsFailures += 1;
        startSseFallback();
        scheduleReconnect();
      }
    };
  };

  void syncBinanceServerTime(market);
  connectWs();

  const timeSyncTimer = setInterval(() => {
    if (!closedByUser) {
      void syncBinanceServerTime(market);
    }
  }, 60_000);

  // If direct WebSocket hasn't produced live data within 1.6s, automatically attach HTTPS SSE relay
  sseBootstrapTimer = setTimeout(() => {
    if (!closedByUser && (!wsOpen || Date.now() - lastWsMsgAt > 1_400)) {
      startSseFallback();
    }
  }, 1_600);

  initialRestTimer = setTimeout(() => {
    if (!closedByUser && Date.now() - lastWsMsgAt > 180 && Date.now() - lastSseMsgAt > 180) {
      void syncViaRest(2);
    }
  }, 220);

  // Alternative Stream Path 3: REST sync fallback (uses multi-mirror + proxy rotation)
  const pollMs = 1_100;
  pollTimer = setInterval(() => {
    if (closedByUser) return;
    const now = Date.now();
    const msSinceWs = now - lastWsMsgAt;
    const msSinceSse = now - lastSseMsgAt;
    if ((!wsOpen || msSinceWs > 1_600) && (!sseActive || msSinceSse > 2_000)) {
      void syncViaRest(2);
    }
  }, pollMs);

  watchdogTimer = setInterval(() => {
    if (closedByUser) return;
    const now = Date.now();
    const silentMs = now - lastWsMsgAt;
    const hasAltLive = (sseActive && now - lastSseMsgAt < 4_500) || now - lastRestOkAt < 4_000;
    const staleThreshold = hasAltLive ? 14_000 : 6_000;
    if (!wsOpen && !sse && wsFailures >= 1) {
      startSseFallback();
    }
    if (sse) {
      const sseConnectStuck = !sseActive && sseStartedAt > 0 && now - sseStartedAt > 6_000;
      const sseSilentStuck = sseActive && lastSseMsgAt > 0 && now - lastSseMsgAt > 15_000;
      if (sseConnectStuck || sseSilentStuck) {
        cleanupSse();
        if (!wsOpen || now - lastWsMsgAt > 3_500) {
          startSseFallback();
        }
      }
    }
    if (wsOpen && wsConnectedAt > 0 && now - wsConnectedAt >= WS_MAX_SESSION_MS) {
      cleanupWs();
      connectWs();
      void syncViaRest(20);
      return;
    }
    if (wsOpen && lastWsMsgAt > 0 && silentMs > staleThreshold) {
      cleanupWs();
      startSseFallback();
      scheduleReconnect(true);
    }
  }, 2_500);

  const handleResume = () => {
    if (closedByUser) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    resetNetworkCooldowns();
    restRetryAfterAt = 0;
    void syncBinanceServerTime(market, true);
    void syncViaRest(20);
    if (!wsOpen || Date.now() - lastWsMsgAt > 3_500) {
      attempt = 0;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      connectWs();
      if (sseReconnectTimer) {
        clearTimeout(sseReconnectTimer);
        sseReconnectTimer = null;
      }
      startSseFallback();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleResume);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('pageshow', handleResume);
  }

  return () => {
    closedByUser = true;
    syncAbortController?.abort();
    syncAbortController = null;
    clearInterval(timeSyncTimer);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (sseReconnectTimer) clearTimeout(sseReconnectTimer);
    if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);
    if (sseBootstrapTimer) clearTimeout(sseBootstrapTimer);
    if (initialRestTimer) clearTimeout(initialRestTimer);
    if (pollTimer) clearInterval(pollTimer);
    if (watchdogTimer) clearInterval(watchdogTimer);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleResume);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('pageshow', handleResume);
    }
    cleanupWs();
    cleanupSse();
  };
}

export interface MarketTickerPatch {
  symbol: string;
  market: MarketType;
  lastPrice: number;
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  quoteVolume: number;
}

export function subscribeAllMarketTickers(
  onBatch: (patches: MarketTickerPatch[], source: 'ws' | 'sse' | 'rest') => void,
  onStreamModeChange?: (mode: 'ws' | 'sse' | 'rest' | 'connecting') => void
): () => void {
  let closed = false;
  const wsByMarket: Record<MarketType, WebSocket | null> = { spot: null, futures: null };
  const attemptByMarket: Record<MarketType, number> = { spot: 0, futures: 0 };
  const reconnectTimerByMarket: Record<MarketType, ReturnType<typeof setTimeout> | null> = {
    spot: null,
    futures: null,
  };
  const handshakeTimerByMarket: Record<MarketType, ReturnType<typeof setTimeout> | null> = {
    spot: null,
    futures: null,
  };
  const lastWsMsgAtByMarket: Record<MarketType, number> = { spot: 0, futures: 0 };
  const wsConnectedAtByMarket: Record<MarketType, number> = { spot: 0, futures: 0 };
  const pendingPatches = new Map<string, MarketTickerPatch>();

  let sse: EventSource | null = null;
  let sseActive = false;
  let lastSseMsgAt = 0;
  let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRestOkAt = 0;
  let restPollInFlight = false;
  let flushTimer: ReturnType<typeof setInterval> | null = null;
  let restTimer: ReturnType<typeof setInterval> | null = null;
  let watchdogTimer: ReturnType<typeof setInterval> | null = null;
  let sseBootstrapTimer: ReturnType<typeof setTimeout> | null = null;

  const enqueueRawArray = (market: MarketType, items: unknown[]) => {
    for (let i = 0; i < items.length; i++) {
      const raw = items[i] as Record<string, unknown>;
      if (!raw) continue;
      const sym = typeof raw.s === 'string' ? raw.s : typeof raw.symbol === 'string' ? raw.symbol : '';
      if (!sym) continue;
      const lastPrice = parseFloat(String(raw.c ?? raw.lastPrice ?? ''));
      if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;
      const priceChangePercent = parseFloat(String(raw.P ?? raw.priceChangePercent ?? '0'));
      const highPrice = parseFloat(String(raw.h ?? raw.highPrice ?? lastPrice));
      const lowPrice = parseFloat(String(raw.l ?? raw.lowPrice ?? lastPrice));
      const volume = parseFloat(String(raw.v ?? raw.volume ?? '0'));
      const quoteVolume = parseFloat(String(raw.q ?? raw.quoteVolume ?? '0'));

      // Binance's own !ticker@arr frames carry well-formed symbols and every
      // numeric field is already finite-guarded above, so the generic
      // validateLiveTicker pipeline (object walk + regex + 7 result allocations
      // per item, ~2-3k items/sec) is replaced by a cheap symbol sanity check.
      const normalizedSym = sym.trim().toUpperCase();
      if (!/^[A-Z0-9._-]{1,40}$/.test(normalizedSym)) continue;

      const safeHigh = Number.isFinite(highPrice) && highPrice > 0
        ? Math.max(highPrice, lastPrice)
        : lastPrice;
      const safeLow = Number.isFinite(lowPrice) && lowPrice > 0
        ? Math.min(lowPrice, safeHigh)
        : lastPrice;

      pendingPatches.set(`${normalizedSym}_${market}`, {
        symbol: normalizedSym,
        market,
        lastPrice,
        priceChangePercent: Number.isFinite(priceChangePercent) ? priceChangePercent : 0,
        highPrice: safeHigh,
        lowPrice: safeLow,
        volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
        quoteVolume: Number.isFinite(quoteVolume) && quoteVolume >= 0 ? quoteVolume : 0,
      });
    }
  };

  let lastFlushSource: 'ws' | 'sse' | 'rest' = 'ws';
  const flushPending = () => {
    if (closed || pendingPatches.size === 0) return;
    const batch = Array.from(pendingPatches.values());
    pendingPatches.clear();
    onBatch(batch, lastFlushSource);
  };

  const cleanupMarketWs = (market: MarketType) => {
    if (handshakeTimerByMarket[market]) {
      clearTimeout(handshakeTimerByMarket[market]!);
      handshakeTimerByMarket[market] = null;
    }
    const ws = wsByMarket[market];
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      } catch {
        // Ignore close error
      }
      wsByMarket[market] = null;
    }
  };

  const cleanupSse = () => {
    sseActive = false;
    if (sseReconnectTimer) {
      clearTimeout(sseReconnectTimer);
      sseReconnectTimer = null;
    }
    if (sse) {
      sse.onopen = null;
      sse.onmessage = null;
      sse.onerror = null;
      try {
        sse.close();
      } catch {
        // Ignore
      }
      sse = null;
    }
  };

  const startSseFallback = () => {
    if (!import.meta.env?.DEV) return;
    if (
      closed ||
      sse ||
      typeof window === 'undefined' ||
      typeof EventSource === 'undefined'
    ) {
      return;
    }
    // On Vercel's static Vite deployment there is no local SSE server; skip
    // the dead endpoint and let the direct Binance WebSocket reconnect path run.
    if (proxyEndpointUsable === null) {
      void proxyEndpointProbePromise.then((available) => {
        if (available) startSseFallback();
      });
      return;
    }
    if (!proxyEndpointUsable) return;
    try {
      sse = new EventSource(`${window.location.origin}/api/market-tickers-stream`);
    } catch {
      return;
    }
    sse.onopen = () => {
      if (closed) return;
      sseActive = true;
      lastSseMsgAt = Date.now();
      onStreamModeChange?.('sse');
    };
    sse.onmessage = (event) => {
      if (closed) return;
      lastSseMsgAt = Date.now();
      sseActive = true;
      try {
        const msg = JSON.parse(event.data as string) as {
          market?: MarketType;
          items?: unknown[];
        };
        if ((msg.market === 'spot' || msg.market === 'futures') && Array.isArray(msg.items)) {
          const now = Date.now();
          if (now - lastWsMsgAtByMarket[msg.market] < 1800) return;
          lastFlushSource = 'sse';
          enqueueRawArray(msg.market, msg.items);
          onStreamModeChange?.('sse');
        }
      } catch {
        // Ignore malformed SSE ticker batch
      }
    };
    sse.onerror = () => {
      sseActive = false;
      if (sse) {
        try {
          sse.close();
        } catch {
          // Ignore
        }
        sse = null;
      }
      if (!closed && !sseReconnectTimer) {
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null;
          const now = Date.now();
          if (now - lastWsMsgAtByMarket.spot > 2500 || now - lastWsMsgAtByMarket.futures > 2500) {
            startSseFallback();
          }
        }, 2500);
      }
    };
  };

  const connectMarketWs = (market: MarketType) => {
    if (closed || typeof WebSocket === 'undefined') return;
    cleanupMarketWs(market);
    if (reconnectTimerByMarket[market]) {
      clearTimeout(reconnectTimerByMarket[market]!);
      reconnectTimerByMarket[market] = null;
    }

    const bases = market === 'futures' ? FUTURES_WS_BASES : SPOT_WS_BASES;
    const base = bases[attemptByMarket[market] % bases.length];
    const url = base.endsWith('/ws')
      ? `${base}/!ticker@arr`
      : base.endsWith('/stream')
        ? `${base.slice(0, -'/stream'.length)}/ws/!ticker@arr`
        : `${base}?streams=!ticker@arr`;

    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      attemptByMarket[market] += 1;
      startSseFallback();
      reconnectTimerByMarket[market] = setTimeout(
        () => connectMarketWs(market),
        Math.min(5000, 400 * attemptByMarket[market])
      );
      return;
    }

    wsByMarket[market] = ws;
    handshakeTimerByMarket[market] = setTimeout(() => {
      handshakeTimerByMarket[market] = null;
      if (!closed && wsByMarket[market] === ws && ws.readyState !== WebSocket.OPEN) {
        attemptByMarket[market] += 1;
        cleanupMarketWs(market);
        startSseFallback();
        reconnectTimerByMarket[market] = setTimeout(() => connectMarketWs(market), 200);
      }
    }, 2500);

    ws.onopen = () => {
      if (handshakeTimerByMarket[market]) {
        clearTimeout(handshakeTimerByMarket[market]!);
        handshakeTimerByMarket[market] = null;
      }
      if (closed || wsByMarket[market] !== ws) return;
      attemptByMarket[market] = 0;
      const openNow = Date.now();
      wsConnectedAtByMarket[market] = openNow;
      lastWsMsgAtByMarket[market] = openNow;
      onStreamModeChange?.('ws');
    };

    ws.onmessage = (event) => {
      if (closed || wsByMarket[market] !== ws || typeof event.data !== 'string') return;
      lastWsMsgAtByMarket[market] = Date.now();
      try {
        const parsed = JSON.parse(event.data) as unknown;
        const arr = Array.isArray(parsed)
          ? parsed
          : parsed && typeof parsed === 'object' && Array.isArray((parsed as { data?: unknown }).data)
            ? ((parsed as { data: unknown[] }).data)
            : null;
        if (!arr || arr.length === 0) return;
        lastFlushSource = 'ws';
        enqueueRawArray(market, arr);
        onStreamModeChange?.('ws');
        if (
          sse &&
          Date.now() - lastWsMsgAtByMarket.spot < 2000 &&
          Date.now() - lastWsMsgAtByMarket.futures < 2000
        ) {
          cleanupSse();
        }
      } catch {
        // Ignore malformed ticker frame
      }
    };

    ws.onerror = () => {
      if (handshakeTimerByMarket[market]) {
        clearTimeout(handshakeTimerByMarket[market]!);
        handshakeTimerByMarket[market] = null;
      }
      if (!closed) startSseFallback();
    };

    ws.onclose = () => {
      if (handshakeTimerByMarket[market]) {
        clearTimeout(handshakeTimerByMarket[market]!);
        handshakeTimerByMarket[market] = null;
      }
      if (closed || wsByMarket[market] !== ws) return;
      wsByMarket[market] = null;
      attemptByMarket[market] += 1;
      startSseFallback();
      const delay = Math.min(5000, 300 * Math.pow(1.45, Math.min(attemptByMarket[market], 6)));
      reconnectTimerByMarket[market] = setTimeout(() => connectMarketWs(market), Math.round(delay));
    };
  };

  const pollRestFallback = async () => {
    if (closed || restPollInFlight) return;
    const now = Date.now();
    const wsBothFresh =
      now - lastWsMsgAtByMarket.spot < 3500 && now - lastWsMsgAtByMarket.futures < 3500;
    const sseFresh = sseActive && now - lastSseMsgAt < 3500;
    if (wsBothFresh || sseFresh) return;
    restPollInFlight = true;
    try {
      const [spotList, futuresList] = await Promise.all([
        fetchSymbols('spot', true).catch(() => []),
        fetchSymbols('futures', true).catch(() => []),
      ]);
      if (closed) return;
      const pushAssetList = (list: SymbolAsset[]) => {
        for (let i = 0; i < list.length; i++) {
          const a = list[i];
          pendingPatches.set(`${a.symbol}_${a.market}`, {
            symbol: a.symbol,
            market: a.market,
            lastPrice: a.lastPrice,
            priceChangePercent: a.priceChangePercent,
            highPrice: a.highPrice,
            lowPrice: a.lowPrice,
            volume: a.volume,
            quoteVolume: a.quoteVolume,
          });
        }
      };
      if (spotList.length > 0 || futuresList.length > 0) {
        lastFlushSource = 'rest';
        lastRestOkAt = Date.now();
        pushAssetList(spotList);
        pushAssetList(futuresList);
        flushPending();
        onStreamModeChange?.('rest');
      }
    } finally {
      restPollInFlight = false;
    }
  };

  onStreamModeChange?.('connecting');
  connectMarketWs('futures');
  connectMarketWs('spot');

  flushTimer = setInterval(flushPending, 500);
  sseBootstrapTimer = setTimeout(() => {
    if (closed) return;
    const now = Date.now();
    if (now - lastWsMsgAtByMarket.spot > 1800 || now - lastWsMsgAtByMarket.futures > 1800) {
      startSseFallback();
    }
  }, 1900);

  restTimer = setInterval(() => {
    void pollRestFallback();
  }, 4000);

  watchdogTimer = setInterval(() => {
    if (closed) return;
    const now = Date.now();
    for (const m of ['spot', 'futures'] as const) {
      const ws = wsByMarket[m];
      const staleBySilence =
        ws && ws.readyState === WebSocket.OPEN && lastWsMsgAtByMarket[m] > 0 && now - lastWsMsgAtByMarket[m] > 12_000;
      const near24hLimit =
        ws && ws.readyState === WebSocket.OPEN && wsConnectedAtByMarket[m] > 0 && now - wsConnectedAtByMarket[m] >= WS_MAX_SESSION_MS;
      if (staleBySilence || near24hLimit) {
        connectMarketWs(m);
      }
    }
    if (!sse && now - lastWsMsgAtByMarket.spot > 4000 && now - lastWsMsgAtByMarket.futures > 4000 && now - lastRestOkAt > 6000) {
      startSseFallback();
    }
  }, 4000);

  return () => {
    closed = true;
    if (flushTimer) clearInterval(flushTimer);
    if (restTimer) clearInterval(restTimer);
    if (watchdogTimer) clearInterval(watchdogTimer);
    if (sseBootstrapTimer) clearTimeout(sseBootstrapTimer);
    if (reconnectTimerByMarket.spot) clearTimeout(reconnectTimerByMarket.spot);
    if (reconnectTimerByMarket.futures) clearTimeout(reconnectTimerByMarket.futures);
    cleanupMarketWs('spot');
    cleanupMarketWs('futures');
    cleanupSse();
    pendingPatches.clear();
  };
}

export function formatPrice(price: number, precision = 2): string {
  if (!Number.isFinite(price)) return '-';
  return price.toLocaleString('en-US', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

export function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol)) return '-';
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(2)}K`;
  return vol.toFixed(2);
}
