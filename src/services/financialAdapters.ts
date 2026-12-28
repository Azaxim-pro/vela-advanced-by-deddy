// financialAdapters.ts — Adapter candle & quote kanonis untuk seluruh penyedia
// publik tanpa API key dari laporan riset (21 API utama + legacy).
//
// PERBAIKAN PENTING:
// - Timestamp Candle.time dinormalisasi ke DETIK Unix (UTCTimestamp), sesuai
//   kontrak Lightweight Charts & validation/marketValidation.ts (sebelumnya
//   mengembalikan milidetik sehingga merusak sumbu waktu di chart Klasik).
// - Volume tidak pernah dikarang: bid/ask / close-only = volume 0 & volumeType 'none'.
// - Agregasi sub-menit (5s/10s/15s/30s) dirakit via subMinuteAggregator.ts dari
//   candle 1s native (Gate/OKX) atau recent-trade/ticks (Bybit/Kraken/Coinbase/Bitfinex/biquote).

import type { UTCTimestamp } from 'lightweight-charts';
import type { Candle, Timeframe, VolumeType } from '../types/market';
import {
  FIN_SOURCE_BY_ID,
  FinFetchError,
  finGet,
  type FinInstrument,
  type FinSourceId,
} from './financialSources';
import {
  SUB_MINUTE_SECONDS,
  aggregateCandlesToSeconds,
  aggregateEventsToSeconds,
  isSubMinuteTf,
  type TradeOrTickEvent,
} from './subMinuteAggregator';

const DAY_SEC = 86_400;

function num(raw: unknown): number {
  const v = typeof raw === 'number' ? raw : Number(String(raw ?? ''));
  return Number.isFinite(v) ? v : NaN;
}

/** Konversi epoch ms atau detik ke Unix detik bulat. */
function toEpochSec(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return NaN;
  return raw > 10_000_000_000 ? Math.floor(raw / 1000) : Math.floor(raw);
}

function makeBar(
  timeSecOrMs: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
  quoteVolume: number,
  meta: {
    provider: string;
    venue?: string;
    volumeType: VolumeType;
    synthetic?: boolean;
    isClosed?: boolean;
    sourceTs?: number;
  },
): Candle {
  const sec = toEpochSec(timeSecOrMs);
  const safeVol = Number.isFinite(volume) && volume > 0 ? volume : 0;
  const safeQVol = Number.isFinite(quoteVolume) && quoteVolume > 0 ? quoteVolume : 0;
  const volumeKind: Candle['volumeKind'] =
    meta.volumeType === 'tick_count'
      ? 'tick'
      : meta.volumeType === 'none' || safeVol <= 0
        ? 'none'
        : 'trade';
  return {
    time: sec as UTCTimestamp,
    open,
    high,
    low,
    close,
    volume: safeVol,
    quoteVolume: safeQVol,
    volumeKind,
    provider: meta.provider,
    venue: meta.venue,
    volumeType: safeVol > 0 ? meta.volumeType : 'none',
    synthetic: meta.synthetic,
    isClosed: meta.isClosed,
    sourceTs: meta.sourceTs ?? sec * 1000,
    receiveTs: Date.now(),
  };
}

/** Seri close-only (FX referensi, CoinPaprika harian, BoC, World Bank). Volume selalu 0/none. */
function closeSeries(timesSec: number[], closes: number[], provider: string, venue?: string): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < closes.length; i++) {
    const c = closes[i];
    if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(timesSec[i])) continue;
    const prev = i > 0 && Number.isFinite(closes[i - 1]) && closes[i - 1] > 0 ? closes[i - 1] : c;
    out.push(
      makeBar(timesSec[i], prev, Math.max(prev, c), Math.min(prev, c), c, 0, 0, {
        provider,
        venue,
        volumeType: 'none',
        isClosed: true,
      }),
    );
  }
  return out;
}

function sortAscDedup(list: Candle[]): Candle[] {
  const seen = new Set<number>();
  return list
    .filter(
      (c) =>
        Number.isFinite(c.time) &&
        c.time > 0 &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.close > 0,
    )
    .sort((a, b) => Number(a.time) - Number(b.time))
    .filter((c) => {
      const k = Number(c.time);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((c) =>
      c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close)
        ? c
        : { ...c, high: Math.max(c.open, c.close), low: Math.min(c.open, c.close) },
    );
}

function weekKeySec(sec: number): number {
  const d = new Date(sec * 1000);
  const day = (d.getUTCDay() + 6) % 7;
  return Math.floor((sec - day * DAY_SEC) / DAY_SEC);
}

function monthKeySec(sec: number): number {
  const d = new Date(sec * 1000);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

function aggregateCloseToTf(list: Candle[], tf: Timeframe, provider: string): Candle[] {
  if (tf !== '1w' && tf !== '1M') return list;
  const buckets = new Map<number, Candle[]>();
  for (const c of list) {
    const key = tf === '1w' ? weekKeySec(Number(c.time)) : monthKeySec(Number(c.time));
    const arr = buckets.get(key);
    if (arr) arr.push(c);
    else buckets.set(key, [c]);
  }
  const keys = [...buckets.keys()].sort((a, b) => a - b);
  return keys.map((key) => {
    const arr = buckets.get(key)!;
    return makeBar(
      Number(arr[0].time),
      arr[0].open,
      Math.max(...arr.map((x) => x.high)),
      Math.min(...arr.map((x) => x.low)),
      arr[arr.length - 1].close,
      0,
      0,
      { provider, volumeType: 'none', synthetic: true, isClosed: true },
    );
  });
}

// =========================================================================
// INTERVAL MAPS PER PROVIDER (100% sesuai dokumentasi PDF)
// =========================================================================

const TF_MAP: Partial<Record<FinSourceId, Partial<Record<Timeframe, string>>>> = {
  okx: {
    '1s': '1s',
    '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m',
    '1h': '1H', '2h': '2H', '4h': '4H', '6h': '6H', '12h': '12H',
    '1d': '1D', '2d': '2D', '3d': '3D', '1w': '1W', '1M': '1M', '3M': '3M',
  },
  bybit: {
    '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30',
    '1h': '60', '2h': '120', '4h': '240', '6h': '360', '12h': '720',
    '1d': 'D', '1w': 'W', '1M': 'M',
  },
  coinbase: {
    '1m': '60', '5m': '300', '15m': '900', '1h': '3600', '6h': '21600', '1d': '86400',
  },
  kraken: {
    '1m': '1', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '4h': '240',
    '1d': '1440', '1w': '10080', '15d': '21600',
  },
  gate: {
    '1s': '1s', '10s': '10s',
    '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m',
    '1h': '1h', '4h': '4h', '8h': '8h',
    '1d': '1d', '1w': '7d', '1M': '30d',
  },
  bitfinex: {
    '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m',
    '1h': '1h', '3h': '3h', '6h': '6h', '12h': '12h',
    '1d': '1D', '1w': '1W', '14d': '14D', '1M': '1M',
  },
  bitget: {
    '1m': '1min', '3m': '3min', '5m': '5min', '15m': '15min', '30m': '30min',
    '1h': '1h', '4h': '4h', '6h': '6h', '12h': '12h',
    '1d': '1day', '3d': '3day', '1w': '1week', '1M': '1M',
  },
  kucoin: {
    '1m': '1min', '3m': '3min', '5m': '5min', '15m': '15min', '30m': '30min',
    '1h': '1hour', '2h': '2hour', '4h': '4hour', '6h': '6hour', '8h': '8hour', '12h': '12hour',
    '1d': '1day', '1w': '1week', '1M': '1month',
  },
  mexc: {
    '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m',
    '1h': '60m', '4h': '4h', '1d': '1d', '1w': '1W', '1M': '1M',
  },
  poloniex: {
    '1m': 'MINUTE_1', '5m': 'MINUTE_5', '10m': 'MINUTE_10', '15m': 'MINUTE_15', '30m': 'MINUTE_30',
    '1h': 'HOUR_1', '2h': 'HOUR_2', '4h': 'HOUR_4', '6h': 'HOUR_6', '12h': 'HOUR_12',
    '1d': 'DAY_1', '3d': 'DAY_3', '1w': 'WEEK_1', '1M': 'MONTH_1',
  },
  cryptocom: {
    '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m',
    '1h': '1h', '2h': '2h', '4h': '4h', '12h': '12h',
    '1d': '1D', '1w': '7D', '14d': '14D', '1M': '1M',
  },
  biquote: {
    '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m',
    '1h': '1h', '4h': '4h', '1d': '1d',
  },
  yahoo: {
    '1m': '1m', '2m': '2m', '5m': '5m', '15m': '15m', '30m': '30m',
    '1h': '60m', '90m': '90m',
    '1d': '1d', '5d': '5d', '1w': '1wk', '1M': '1mo', '3M': '3mo',
  },
  dexpaprika: {
    '1h': '1h', '6h': '6h', '12h': '12h', '1d': '24h',
  },
};

const MAX_BARS: Partial<Record<FinSourceId, number>> = {
  okx: 300,
  bybit: 1000,
  coinbase: 300,
  kraken: 720,
  gate: 1000,
  bitfinex: 1000,
  bitget: 200,
  kucoin: 1000,
  mexc: 1000,
  poloniex: 500,
  cryptocom: 300,
  biquote: 500,
  geckoterminal: 1000,
  dexpaprika: 1000,
};

type Raw = Record<string, unknown>;

export interface FetchCandlesOpts {
  /** Unix ms eksklusif untuk paging mundur (backfill histori). */
  beforeMs?: number;
}

// =========================================================================
// AGREGASI SUB-MENIT (5s/10s/15s/30s) DARI 1s / TRADES
// =========================================================================

async function fetchSubMinuteCandles(
  inst: FinInstrument,
  tf: '5s' | '10s' | '15s' | '30s',
  limit: number,
): Promise<Candle[]> {
  const bucketSec = SUB_MINUTE_SECONDS[tf];

  // 1. Gate.io punya 10s native dan 1s REST
  if (inst.sourceId === 'gate' && tf === '10s') {
    return fetchExchangeNativeCandles(inst, '10s', limit);
  }
  if (inst.sourceId === 'gate' || inst.sourceId === 'okx') {
    const oneSecBars = await fetchExchangeNativeCandles(inst, '1s', 1000);
    const agg = aggregateCandlesToSeconds(oneSecBars, bucketSec, {
      provider: inst.sourceId,
      venue: 'spot',
      volumeType: 'base_trade',
    });
    return agg.slice(-limit);
  }

  // 2. Trade/tick snapshot fallback untuk exchange yang punya endpoint publik recent trades
  const enc = encodeURIComponent(inst.native);
  let events: TradeOrTickEvent[] = [];
  if (inst.sourceId === 'bybit') {
    const raw = (await finGet('bybit', `/market/recent-trade?category=spot&symbol=${enc}&limit=1000`, { ttlMs: 4_000 })) as Raw;
    const rows = (((raw.result as Raw)?.list as Array<Raw>) ?? []);
    events = rows.map((r) => ({
      timeMs: num(r.time),
      price: num(r.price),
      volume: num(r.size),
      kind: 'trade' as const,
    }));
  } else if (inst.sourceId === 'kraken') {
    const raw = (await finGet('kraken', `/Trades?pair=${enc}&count=1000`, { ttlMs: 4_000 })) as Raw;
    const result = (raw.result as Record<string, unknown>) ?? {};
    const arrKey = Object.keys(result).find((k) => Array.isArray(result[k]));
    const rows = arrKey ? ((result[arrKey] as unknown[][]) ?? []) : [];
    events = rows.map((r) => ({
      timeMs: num(r[2]) * 1000,
      price: num(r[0]),
      volume: num(r[1]),
      kind: 'trade' as const,
    }));
  } else if (inst.sourceId === 'coinbase') {
    const raw = (await finGet('coinbase', `/products/${enc}/trades?limit=300`, { ttlMs: 4_000 })) as Array<Raw>;
    events = (Array.isArray(raw) ? raw : []).map((r) => ({
      timeMs: Date.parse(String(r.time ?? '')),
      price: num(r.price),
      volume: num(r.size),
      kind: 'trade' as const,
    }));
  } else if (inst.sourceId === 'bitfinex') {
    const raw = (await finGet('bitfinex', `/trades/${enc}/hist?limit=500`, { ttlMs: 5_000 })) as unknown[][];
    events = (Array.isArray(raw) ? raw : []).map((r) => ({
      timeMs: num(r[1]),
      price: num(r[3]),
      volume: Math.abs(num(r[2])),
      kind: 'trade' as const,
    }));
  } else if (inst.sourceId === 'biquote') {
    // Quote history / tick count only — NEVER fabricate trade volume
    const raw = (await finGet('biquote', `/${enc}/history?limit=300`, { ttlMs: 4_000 })) as unknown;
    const rows = Array.isArray(raw) ? raw : ((raw as Raw)?.data as unknown[]) ?? [];
    events = rows.map((r) => {
      const o = r as Raw;
      const bid = num(o.bid);
      const ask = num(o.ask);
      const px = Number.isFinite(bid) && Number.isFinite(ask) ? (bid + ask) / 2 : num(o.price ?? o.mid ?? o.last);
      const tsRaw = num(o.timestamp ?? o.time ?? o.ts);
      const tsMs = Number.isFinite(tsRaw) ? (tsRaw < 1e12 ? tsRaw * 1000 : tsRaw) : Date.parse(String(o.time ?? o.timestamp ?? ''));
      return {
        timeMs: tsMs,
        price: px,
        kind: 'quote' as const,
      };
    });
  } else {
    throw new FinFetchError(`Agregasi ${tf} belum didukung untuk ${FIN_SOURCE_BY_ID[inst.sourceId].label}`);
  }

  const agg = aggregateEventsToSeconds(events, bucketSec, {
    provider: inst.sourceId,
    venue: inst.sourceId === 'biquote' ? 'broker-feed' : 'spot',
    volumeType: inst.sourceId === 'biquote' ? 'tick_count' : 'base_trade',
  });
  return sortAscDedup(agg).slice(-limit);
}

// =========================================================================
// EXCHANGE CANDLE ADAPTERS (11 non-Binance exchanges)
// =========================================================================

async function fetchExchangeNativeCandles(
  inst: FinInstrument,
  tf: Timeframe,
  limit: number,
  opts?: FetchCandlesOpts,
): Promise<Candle[]> {
  const bar = TF_MAP[inst.sourceId]?.[tf];
  if (!bar) throw new FinFetchError(`Timeframe ${tf} tidak didukung untuk ${inst.symbol}`);
  const max = Math.min(limit, MAX_BARS[inst.sourceId] ?? 300);
  const enc = encodeURIComponent(inst.native);
  const beforeMs = opts?.beforeMs;
  const ttlMs = tf === '1s' || tf === '10s' ? 5_000 : 15_000;

  switch (inst.sourceId) {
    case 'okx': {
      const useHistory = tf === '1s' || beforeMs != null;
      const endpoint = useHistory ? '/market/history-candles' : '/market/candles';
      const afterParam = beforeMs != null ? `&after=${Math.floor(beforeMs)}` : '';
      const raw = (await finGet('okx', `${endpoint}?instId=${enc}&bar=${bar}&limit=${Math.min(max, 300)}${afterParam}`, { ttlMs })) as Raw;
      const rows = (raw.data as string[][] | undefined) ?? [];
      return sortAscDedup(
        rows.map((r) =>
          makeBar(num(r[0]), num(r[1]), num(r[2]), num(r[3]), num(r[4]), num(r[5]), num(r[7] ?? r[6]), {
            provider: 'okx',
            venue: 'spot',
            volumeType: 'base_trade',
            isClosed: r[8] === '1',
          }),
        ),
      );
    }
    case 'bybit': {
      const endParam = beforeMs != null ? `&end=${Math.floor(beforeMs)}` : '';
      const raw = (await finGet('bybit', `/market/kline?category=spot&symbol=${enc}&interval=${bar}&limit=${max}${endParam}`, { ttlMs })) as Raw;
      const list = ((raw.result as Raw | undefined)?.list as string[][] | undefined) ?? [];
      return sortAscDedup(
        list.map((r) =>
          makeBar(num(r[0]), num(r[1]), num(r[2]), num(r[3]), num(r[4]), num(r[5]), num(r[6]), {
            provider: 'bybit',
            venue: 'spot',
            volumeType: 'base_trade',
          }),
        ),
      );
    }
    case 'coinbase': {
      const granSec = Number(bar);
      const end = beforeMs != null ? new Date(beforeMs) : new Date();
      const start = new Date(end.getTime() - max * granSec * 1000);
      const raw = (await finGet(
        'coinbase',
        `/products/${enc}/candles?granularity=${bar}&start=${start.toISOString()}&end=${end.toISOString()}`,
        { ttlMs },
      )) as unknown as string[][];
      const rows = Array.isArray(raw) ? raw : [];
      return sortAscDedup(
        rows.map((r) =>
          makeBar(num(r[0]), num(r[3]), num(r[2]), num(r[1]), num(r[4]), num(r[5]), num(r[5]) * num(r[4]), {
            provider: 'coinbase',
            venue: 'spot',
            volumeType: 'base_trade',
          }),
        ),
      );
    }
    case 'kraken': {
      const raw = (await finGet('kraken', `/OHLC?pair=${enc}&interval=${bar}`, { ttlMs })) as Raw;
      const result = (raw.result as Record<string, unknown> | undefined) ?? {};
      const firstArrKey = Object.keys(result).find((k) => Array.isArray(result[k]));
      const rows = (firstArrKey ? (result[firstArrKey] as string[][]) : []) ?? [];
      const filtered = beforeMs != null ? rows.filter((r) => num(r[0]) * 1000 < beforeMs) : rows;
      return sortAscDedup(
        filtered.map((r) =>
          makeBar(num(r[0]), num(r[1]), num(r[2]), num(r[3]), num(r[4]), num(r[6]), num(r[7]), {
            provider: 'kraken',
            venue: 'spot',
            volumeType: 'base_trade',
          }),
        ),
      );
    }
    case 'gate': {
      const toParam = beforeMs != null ? `&to=${Math.floor(beforeMs / 1000)}` : '';
      const raw = (await finGet('gate', `/spot/candlesticks?currency_pair=${enc}&interval=${bar}&limit=${max}${toParam}`, { ttlMs })) as unknown as string[][];
      const rows = Array.isArray(raw) ? raw : [];
      return sortAscDedup(
        rows.map((r) =>
          makeBar(num(r[0]), num(r[5]), num(r[3]), num(r[4]), num(r[2]), num(r[6] ?? r[1]), num(r[1]), {
            provider: 'gate',
            venue: 'spot',
            volumeType: 'base_trade',
            isClosed: r[7] === 'true',
          }),
        ),
      );
    }
    case 'bitfinex': {
      const endParam = beforeMs != null ? `&end=${Math.floor(beforeMs)}` : '';
      // Bitfinex candle response: [MTS, OPEN, CLOSE, HIGH, LOW, VOLUME]
      const raw = (await finGet('bitfinex', `/candles/trade:${bar}:${enc}/hist?limit=${max}&sort=-1${endParam}`, { ttlMs: 20_000 })) as unknown[][];
      const rows = Array.isArray(raw) ? raw : [];
      return sortAscDedup(
        rows.map((r) =>
          makeBar(num(r[0]), num(r[1]), num(r[3]), num(r[4]), num(r[2]), num(r[5]), num(r[5]) * num(r[2]), {
            provider: 'bitfinex',
            venue: 'spot',
            volumeType: 'base_trade',
          }),
        ),
      );
    }
    case 'bitget': {
      const endParam = beforeMs != null ? `&endTime=${Math.floor(beforeMs)}` : '';
      const raw = (await finGet('bitget', `/api/v2/spot/market/candles?symbol=${enc}&granularity=${bar}&limit=${max}${endParam}`, { ttlMs })) as Raw;
      const rows = (raw.data as string[][] | undefined) ?? [];
      return sortAscDedup(
        rows.map((r) =>
          makeBar(num(r[0]), num(r[1]), num(r[2]), num(r[3]), num(r[4]), num(r[5]), num(r[6]), {
            provider: 'bitget',
            venue: 'spot',
            volumeType: 'base_trade',
          }),
        ),
      );
    }
    case 'kucoin': {
      const endParam = beforeMs != null ? `&endAt=${Math.floor(beforeMs / 1000)}` : '';
      // KuCoin: [time, open, close, high, low, volume, turnover]
      const raw = (await finGet('kucoin', `/api/v1/market/candles?type=${bar}&symbol=${enc}${endParam}`, { ttlMs })) as Raw;
      const rows = (raw.data as string[][] | undefined) ?? [];
      return sortAscDedup(
        rows.map((r) =>
          makeBar(num(r[0]), num(r[1]), num(r[3]), num(r[4]), num(r[2]), num(r[5]), num(r[6]), {
            provider: 'kucoin',
            venue: 'spot',
            volumeType: 'base_trade',
          }),
        ),
      );
    }
    case 'mexc': {
      const endParam = beforeMs != null ? `&endTime=${Math.floor(beforeMs)}` : '';
      const raw = (await finGet('mexc', `/klines?symbol=${enc}&interval=${bar}&limit=${Math.min(max, 1000)}${endParam}`, { ttlMs })) as unknown[][];
      const rows = Array.isArray(raw) ? raw : [];
      return sortAscDedup(
        rows.map((r) =>
          makeBar(num(r[0]), num(r[1]), num(r[2]), num(r[3]), num(r[4]), num(r[5]), num(r[7]), {
            provider: 'mexc',
            venue: 'spot',
            volumeType: 'base_trade',
          }),
        ),
      );
    }
    case 'poloniex': {
      const endParam = beforeMs != null ? `&endTime=${Math.floor(beforeMs)}` : '';
      // Poloniex: [low, high, open, close, amount, quantity, ..., startTime(12), closeTime(13)]
      const raw = (await finGet('poloniex', `/markets/${enc}/candles?interval=${bar}&limit=${Math.min(max, 500)}${endParam}`, { ttlMs })) as unknown[][];
      const rows = Array.isArray(raw) ? raw : [];
      return sortAscDedup(
        rows.map((r) =>
          makeBar(num(r[12] ?? r[9]), num(r[2]), num(r[1]), num(r[0]), num(r[3]), num(r[5]), num(r[4]), {
            provider: 'poloniex',
            venue: 'spot',
            volumeType: 'base_trade',
          }),
        ),
      );
    }
    case 'cryptocom': {
      const endParam = beforeMs != null ? `&end_ts=${Math.floor(beforeMs)}` : '';
      const raw = (await finGet('cryptocom', `/public/get-candlestick?instrument_name=${enc}&timeframe=${bar}&count=${Math.min(max, 300)}${endParam}`, { ttlMs })) as Raw;
      const rows = (((raw.result as Raw)?.data as Array<Raw>) ?? []);
      return sortAscDedup(
        rows.map((r) =>
          makeBar(num(r.t), num(r.o), num(r.h), num(r.l), num(r.c), num(r.v), num(r.v) * num(r.c), {
            provider: 'cryptocom',
            venue: 'spot',
            volumeType: 'base_trade',
          }),
        ),
      );
    }
    default:
      throw new FinFetchError(`Data candle bursa tidak tersedia untuk ${inst.symbol}`);
  }
}

// =========================================================================
// MULTI-ASSET ADAPTERS (biquote, Dukascopy, Yahoo Finance)
// =========================================================================

async function fetchBiquoteCandles(inst: FinInstrument, tf: Timeframe, limit: number): Promise<Candle[]> {
  const bar = TF_MAP.biquote?.[tf];
  if (!bar) throw new FinFetchError(`Timeframe ${tf} tidak didukung biquote`);
  const enc = encodeURIComponent(inst.native);
  const raw = (await finGet('biquote', `/${enc}/ohlc?interval=${bar}&limit=${Math.min(limit, 500)}`, { ttlMs: 10_000 })) as unknown;
  const rows = Array.isArray(raw)
    ? raw
    : ((raw as Raw)?.candles as unknown[]) ?? ((raw as Raw)?.data as unknown[]) ?? ((raw as Raw)?.ohlc as unknown[]) ?? [];
  return sortAscDedup(
    rows.map((item) => {
      if (Array.isArray(item)) {
        return makeBar(num(item[0]), num(item[1]), num(item[2]), num(item[3]), num(item[4]), num(item[5] ?? 0), 0, {
          provider: 'biquote',
          venue: 'broker-feed',
          volumeType: 'tick_count',
        });
      }
      const o = item as Raw;
      const ts = num(o.time ?? o.timestamp ?? o.t ?? Date.parse(String(o.datetime ?? o.date ?? '')));
      return makeBar(
        ts,
        num(o.open ?? o.o),
        num(o.high ?? o.h),
        num(o.low ?? o.l),
        num(o.close ?? o.c),
        num(o.volume ?? o.tickVolume ?? o.tick_volume ?? o.v ?? 0),
        0,
        {
          provider: 'biquote',
          venue: 'broker-feed',
          volumeType: 'tick_count',
        },
      );
    }),
  );
}

function yahooRangeForTf(tf: Timeframe): string {
  if (tf === '1m') return '7d';
  if (tf === '2m' || tf === '5m' || tf === '15m' || tf === '30m' || tf === '90m') return '60d';
  if (tf === '1h') return '730d';
  if (tf === '1d' || tf === '5d') return '2y';
  return '5y';
}

async function fetchYahooCandles(inst: FinInstrument, tf: Timeframe, limit: number): Promise<Candle[]> {
  const interval = TF_MAP.yahoo?.[tf];
  if (!interval) throw new FinFetchError(`Timeframe ${tf} tidak didukung Yahoo Finance`);
  const range = yahooRangeForTf(tf);
  const enc = encodeURIComponent(inst.native);
  const raw = (await finGet('yahoo', `/v8/finance/chart/${enc}?range=${range}&interval=${interval}&includePrePost=false`, { ttlMs: 30_000 })) as Raw;
  const chart = (raw.chart as Raw) ?? {};
  const result = ((chart.result as Array<Raw>) ?? [])[0];
  if (!result) {
    const errDesc = ((chart.error as Raw)?.description as string) ?? 'Simbol tidak ditemukan di Yahoo Finance';
    throw new FinFetchError(errDesc, 404, 'yahoo');
  }
  const timestamps = (result.timestamp as number[]) ?? [];
  const indicators = (result.indicators as Raw) ?? {};
  const quote = ((indicators.quote as Array<Raw>) ?? [])[0] ?? {};
  const opens = (quote.open as Array<number | null>) ?? [];
  const highs = (quote.high as Array<number | null>) ?? [];
  const lows = (quote.low as Array<number | null>) ?? [];
  const closes = (quote.close as Array<number | null>) ?? [];
  const volumes = (quote.volume as Array<number | null>) ?? [];

  const bars: Candle[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    if (o == null || h == null || l == null || c == null) continue;
    if (![o, h, l, c].every((v) => Number.isFinite(v))) continue;
    const v = volumes[i] ?? 0;
    bars.push(
      makeBar(timestamps[i], o, h, l, c, Number.isFinite(v) ? v : 0, 0, {
        provider: 'yahoo',
        venue: 'unofficial-wrapper',
        volumeType: v > 0 ? 'base_trade' : 'none',
      }),
    );
  }
  return sortAscDedup(bars).slice(-limit);
}

// =========================================================================
// DEX POOL ADAPTERS (GeckoTerminal & DexPaprika)
// =========================================================================

function parsePoolRef(inst: FinInstrument): { network: string; pool: string } {
  if (inst.network && inst.poolAddress) return { network: inst.network, pool: inst.poolAddress };
  const [network = '', pool = ''] = inst.native.split('/');
  if (!network || !pool) {
    throw new FinFetchError('Format pool DEX harus "<network>/<pool_address>"');
  }
  return { network, pool };
}

async function fetchGeckoTerminalCandles(inst: FinInstrument, tf: Timeframe, limit: number): Promise<Candle[]> {
  const { network, pool } = parsePoolRef(inst);
  const pathSpec: Partial<Record<Timeframe, { unit: 'minute' | 'hour' | 'day'; agg: number }>> = {
    '1m': { unit: 'minute', agg: 1 },
    '5m': { unit: 'minute', agg: 5 },
    '15m': { unit: 'minute', agg: 15 },
    '1h': { unit: 'hour', agg: 1 },
    '4h': { unit: 'hour', agg: 4 },
    '12h': { unit: 'hour', agg: 12 },
    '1d': { unit: 'day', agg: 1 },
  };
  const spec = pathSpec[tf];
  if (!spec) throw new FinFetchError(`Timeframe ${tf} tidak didukung GeckoTerminal`);
  const path = `/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(pool)}/ohlcv/${spec.unit}?aggregate=${spec.agg}&limit=${Math.min(limit, 1000)}`;
  const raw = (await finGet('geckoterminal', path, { ttlMs: 30_000 })) as Raw;
  const rows = (((raw.data as Raw)?.attributes as Raw)?.ohlcv_list as number[][]) ?? [];
  return sortAscDedup(
    rows.map((r) =>
      makeBar(num(r[0]), num(r[1]), num(r[2]), num(r[3]), num(r[4]), num(r[5]), num(r[5]), {
        provider: 'geckoterminal',
        venue: `dex-pool:${network}`,
        volumeType: 'quote_trade',
      }),
    ),
  );
}

async function fetchDexPaprikaCandles(inst: FinInstrument, tf: Timeframe, limit: number): Promise<Candle[]> {
  const { network, pool } = parsePoolRef(inst);
  const interval = TF_MAP.dexpaprika?.[tf];
  if (!interval) {
    throw new FinFetchError(`DexPaprika tanpa API key hanya mendukung 1h, 6h, 12h, 1d (24 jam terakhir).`);
  }
  const path = `/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(pool)}/ohlcv?start=-24h&interval=${interval}&limit=${Math.min(limit, 1000)}`;
  const raw = (await finGet('dexpaprika', path, { ttlMs: 30_000 })) as unknown;
  const rows = Array.isArray(raw) ? raw : ((raw as Raw)?.data as unknown[]) ?? [];
  return sortAscDedup(
    rows.map((item) => {
      const o = item as Raw;
      const ts = Date.parse(String(o.time_open ?? o.time ?? '')) || num(o.time_open ?? o.time);
      return makeBar(ts, num(o.open), num(o.high), num(o.low), num(o.close), num(o.volume), num(o.volume), {
        provider: 'dexpaprika',
        venue: `dex-pool:${network}`,
        volumeType: 'quote_trade',
      });
    }),
  );
}

// =========================================================================
// REFERENCE & MACRO ADAPTERS (Frankfurter v2/v1, BoC Valet, World Bank, CoinPaprika, CoinGecko, Fawaz)
// =========================================================================

function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * DAY_SEC * 1000).toISOString().slice(0, 10);
}

async function fetchReferenceCandles(inst: FinInstrument, tf: Timeframe, limit: number): Promise<Candle[]> {
  const spanDays = Math.max(90, Math.min(limit, 1200) * (tf === '1M' ? 30 : tf === '1w' ? 7 : 1.5));
  const start = daysAgoIso(Math.min(spanDays, 3650));
  const end = daysAgoIso(0);

  if (inst.sourceId === 'frankfurter') {
    const from = inst.native.slice(0, 3);
    const to = inst.native.slice(3, 6);
    const timesSec: number[] = [];
    const closes: number[] = [];

    try {
      // Coba endpoint v2 (laporan 2026) terlebih dahulu
      const groupParam = tf === '1M' ? '&group=month' : tf === '1w' ? '&group=week' : '';
      const rawV2 = (await finGet(
        'frankfurter',
        `/v2/rates?from=${start}&to=${end}&base=${from}&quotes=${to}${groupParam}`,
        { ttlMs: 900_000 },
      )) as unknown;
      if (Array.isArray(rawV2)) {
        for (const row of rawV2 as Array<Raw>) {
          const d = String(row.date ?? '');
          const r = num(row.rate);
          if (d && Number.isFinite(r) && r > 0) {
            timesSec.push(Math.floor(new Date(`${d}T16:00:00Z`).getTime() / 1000));
            closes.push(r);
          }
        }
      }
    } catch {
      // Fallback mulus ke v1
    }

    if (closes.length === 0) {
      const raw = (await finGet('frankfurter', `/v1/${start}..?base=${from}&symbols=${to}`, { ttlMs: 900_000 })) as Raw;
      const rates = (raw.rates as Raw) ?? {};
      const entries = Object.keys(rates).sort();
      for (const d of entries) {
        const val = num((rates[d] as Raw)?.[to] ?? (rates[d] as Raw)?.[to.toLowerCase()]);
        if (Number.isFinite(val) && val > 0) {
          timesSec.push(Math.floor(new Date(`${d}T16:00:00Z`).getTime() / 1000));
          closes.push(val);
        }
      }
    }

    const baseBars = closeSeries(timesSec, closes, 'frankfurter', 'reference-fx');
    return sortAscDedup(aggregateCloseToTf(baseBars, tf, 'frankfurter')).slice(-limit);
  }

  if (inst.sourceId === 'bankofcanada') {
    const raw = (await finGet(
      'bankofcanada',
      `/observations/${encodeURIComponent(inst.native)}/json?start_date=${start}&end_date=${end}`,
      { ttlMs: 900_000 },
    )) as Raw;
    const obs = (raw.observations as Array<Raw>) ?? [];
    const timesSec: number[] = [];
    const closes: number[] = [];
    for (const row of obs) {
      const d = String(row.d ?? '');
      const entry = row[inst.native] as Raw | undefined;
      const v = num(entry?.v);
      if (d && Number.isFinite(v) && v > 0) {
        timesSec.push(Math.floor(new Date(`${d}T16:00:00Z`).getTime() / 1000));
        closes.push(v);
      }
    }
    const baseBars = closeSeries(timesSec, closes, 'bankofcanada', 'reference-fx');
    return sortAscDedup(aggregateCloseToTf(baseBars, tf, 'bankofcanada')).slice(-limit);
  }

  if (inst.sourceId === 'worldbank') {
    const [iso = 'IDN', indicator = 'FP.CPI.TOTL.ZG'] = inst.native.split('/');
    const raw = (await finGet(
      'worldbank',
      `/country/${encodeURIComponent(iso)}/indicator/${encodeURIComponent(indicator)}?format=json&per_page=100`,
      { ttlMs: 900_000 },
    )) as unknown[];
    const rows = Array.isArray(raw?.[1]) ? (raw[1] as Array<Raw>) : [];
    const sorted = rows
      .map((r) => ({ year: Number(r.date), val: num(r.value) }))
      .filter((r) => Number.isFinite(r.year) && r.year >= 1960 && Number.isFinite(r.val))
      .sort((a, b) => a.year - b.year);
    const timesSec = sorted.map((r) => Math.floor(Date.UTC(r.year, 0, 1) / 1000));
    const closes = sorted.map((r) => r.val);
    return sortAscDedup(closeSeries(timesSec, closes, 'worldbank', 'macro-annual')).slice(-limit);
  }

  if (inst.sourceId === 'coinpaprika') {
    const startDaily = daysAgoIso(360);
    const raw = (await finGet(
      'coinpaprika',
      `/tickers/${encodeURIComponent(inst.native)}/historical?start=${startDaily}&interval=1d`,
      { ttlMs: 300_000 },
    )) as Array<Raw>;
    const rows = Array.isArray(raw) ? raw : [];
    const bars = rows.map((r) => {
      const ts = Math.floor(Date.parse(String(r.timestamp ?? '')) / 1000);
      const px = num(r.price);
      const vol = num(r.volume_24h ?? 0);
      return makeBar(ts, px, px, px, px, vol, vol, {
        provider: 'coinpaprika',
        venue: 'aggregator-daily',
        volumeType: vol > 0 ? 'quote_trade' : 'none',
        isClosed: true,
      });
    });
    return sortAscDedup(bars).slice(-limit);
  }

  if (inst.sourceId === 'coingecko') {
    const days = Math.min(365, Math.max(limit, 60));
    const raw = (await finGet(
      'coingecko',
      `/coins/${encodeURIComponent(inst.native)}/market_chart?vs_currency=usd&days=${days}&interval=daily`,
      { ttlMs: 900_000 },
    )) as Raw;
    const prices = (raw.prices as Array<[number, number]>) ?? [];
    const timesSec = prices.map((p) => Math.floor(p[0] / 1000));
    const closes = prices.map((p) => num(p[1]));
    const baseBars = closeSeries(timesSec, closes, 'coingecko', 'aggregator-legacy');
    return sortAscDedup(aggregateCloseToTf(baseBars, tf, 'coingecko')).slice(-limit);
  }

  if (inst.sourceId === 'fawaz') {
    const from = inst.native.slice(0, 3).toLowerCase();
    const to = inst.native.slice(3, 6).toLowerCase();
    const days = Math.min(60, Math.max(30, Math.ceil(limit * 1.2)));
    const dates: string[] = [];
    for (let i = days; i >= 0; i--) dates.push(daysAgoIso(i));
    const collected: Array<{ d: string; rate: number }> = [];
    const BATCH = 8;
    for (let i = 0; i < dates.length; i += BATCH) {
      const part = await Promise.all(
        dates.slice(i, i + BATCH).map(async (d) => {
          try {
            const raw = (await finGet('fawaz', `/npm/@fawazahmed0/currency-api@${d}/v1/currencies/${from}.json`, {
              ttlMs: 3_600_000,
            })) as Raw;
            const rate = num(((raw[from] as Raw) ?? {})[to]);
            return { d, rate: Number.isFinite(rate) ? rate : NaN };
          } catch {
            return { d, rate: NaN };
          }
        }),
      );
      collected.push(...part);
    }
    const valid = collected.filter((e) => Number.isFinite(e.rate) && e.rate > 0);
    const timesSec = valid.map((e) => Math.floor(new Date(`${e.d}T16:00:00Z`).getTime() / 1000));
    const closes = valid.map((e) => e.rate);
    const baseBars = closeSeries(timesSec, closes, 'fawaz', 'cdn-fx');
    return sortAscDedup(aggregateCloseToTf(baseBars, tf, 'fawaz')).slice(-limit);
  }

  throw new FinFetchError(`Data referensi belum didukung untuk ${inst.sourceId}`);
}

// =========================================================================
// DISPATCHER UTAMA
// =========================================================================

export async function fetchFinCandles(
  inst: FinInstrument,
  tf: Timeframe,
  limit = 400,
  opts?: FetchCandlesOpts,
): Promise<Candle[]> {
  if (inst.sourceId === 'dukascopy') {
    throw new FinFetchError(
      'Dukascopy menggunakan CLI downloader lokal (dukascopy-node), bukan REST API publik. Gunakan biquote untuk XAUUSD/FX live atau Frankfurter/BoC untuk referensi harian.',
      501,
      'dukascopy',
    );
  }

  if (!inst.tfs.includes(tf)) {
    throw new FinFetchError(`Timeframe ${tf} tidak tersedia untuk ${inst.symbol}`);
  }

  // Sub-menit (5s/10s/15s/30s)
  if (isSubMinuteTf(tf)) {
    return fetchSubMinuteCandles(inst, tf, limit);
  }

  switch (inst.sourceId) {
    case 'biquote':
      return fetchBiquoteCandles(inst, tf, limit);
    case 'yahoo':
      return fetchYahooCandles(inst, tf, limit);
    case 'geckoterminal':
      return fetchGeckoTerminalCandles(inst, tf, limit);
    case 'dexpaprika':
      return fetchDexPaprikaCandles(inst, tf, limit);
    case 'frankfurter':
    case 'bankofcanada':
    case 'worldbank':
    case 'coinpaprika':
    case 'coingecko':
    case 'fawaz':
      return fetchReferenceCandles(inst, tf, limit);
    default:
      return fetchExchangeNativeCandles(inst, tf, limit, opts);
  }
}

// =========================================================================
// QUOTE (harga terkini lintas semua penyedia chartable)
// =========================================================================

export interface FinQuote {
  price: number;
  changePct?: number;
}

export async function fetchFinQuote(inst: FinInstrument): Promise<FinQuote> {
  const enc = encodeURIComponent(inst.native);
  switch (inst.sourceId) {
    case 'okx': {
      const raw = (await finGet('okx', `/market/ticker?instId=${enc}`, { ttlMs: 4_000 })) as Raw;
      return { price: num(((raw.data as Array<Raw>) ?? [])[0]?.last) };
    }
    case 'bybit': {
      const raw = (await finGet('bybit', `/market/tickers?category=spot&symbol=${enc}`, { ttlMs: 4_000 })) as Raw;
      const item = ((raw.result as Raw)?.list as Array<Raw> | undefined)?.[0];
      return { price: num(item?.lastPrice) };
    }
    case 'coinbase': {
      const raw = (await finGet('coinbase', `/products/${enc}/ticker`, { ttlMs: 4_000 })) as Raw;
      return { price: num(raw.price) };
    }
    case 'kraken': {
      const raw = (await finGet('kraken', `/Ticker?pair=${enc}`, { ttlMs: 4_000 })) as Raw;
      const result = (raw.result as Record<string, unknown>) ?? {};
      const k = Object.keys(result)[0];
      const entry = (result[k] as Record<string, unknown>) ?? {};
      const lastTrade = (entry.c as string[] | undefined)?.[0];
      return { price: num(lastTrade) };
    }
    case 'gate': {
      const raw = (await finGet('gate', `/spot/tickers?currency_pair=${enc}`, { ttlMs: 4_000 })) as unknown as Array<Raw>;
      return { price: num(raw?.[0]?.last) };
    }
    case 'bitfinex': {
      const raw = (await finGet('bitfinex', `/ticker/${enc}`, { ttlMs: 5_000 })) as number[];
      // [BID, BID_SIZE, ASK, ASK_SIZE, DAILY_CHANGE, DAILY_CHANGE_RELATIVE, LAST_PRICE, ...]
      return { price: num(raw?.[6]), changePct: Number.isFinite(num(raw?.[5])) ? num(raw?.[5]) * 100 : undefined };
    }
    case 'bitget': {
      const raw = (await finGet('bitget', `/api/v2/spot/market/tickers?symbol=${enc}`, { ttlMs: 4_000 })) as Raw;
      return { price: num(((raw.data as Array<Raw>) ?? [])[0]?.lastPr) };
    }
    case 'kucoin': {
      const raw = (await finGet('kucoin', `/api/v1/market/orderbook/level1?symbol=${enc}`, { ttlMs: 4_000 })) as Raw;
      return { price: num((raw.data as Raw)?.price) };
    }
    case 'mexc': {
      const raw = (await finGet('mexc', `/ticker/price?symbol=${enc}`, { ttlMs: 4_000 })) as Raw;
      return { price: num(raw.price) };
    }
    case 'poloniex': {
      const raw = (await finGet('poloniex', `/markets/${enc}/price`, { ttlMs: 4_000 })) as Raw;
      return { price: num(raw.price) };
    }
    case 'cryptocom': {
      const raw = (await finGet('cryptocom', `/public/get-tickers?instrument_name=${enc}`, { ttlMs: 4_000 })) as Raw;
      const entry = (((raw.result as Raw)?.data as Array<Raw>) ?? [])[0];
      return { price: num(entry?.a) };
    }
    case 'biquote': {
      const raw = (await finGet('biquote', `/${enc}`, { ttlMs: 4_000 })) as Raw;
      const bid = num(raw.bid);
      const ask = num(raw.ask);
      const mid = Number.isFinite(bid) && Number.isFinite(ask) ? (bid + ask) / 2 : num(raw.price ?? raw.mid ?? raw.last);
      return { price: mid };
    }
    case 'yahoo': {
      const raw = (await finGet('yahoo', `/v8/finance/chart/${enc}?range=1d&interval=5m`, { ttlMs: 15_000 })) as Raw;
      const meta = ((((raw.chart as Raw)?.result as Array<Raw>) ?? [])[0]?.meta as Raw) ?? {};
      const px = num(meta.regularMarketPrice);
      const prev = num(meta.chartPreviousClose);
      return {
        price: px,
        changePct: Number.isFinite(prev) && prev > 0 ? ((px - prev) / prev) * 100 : undefined,
      };
    }
    case 'coinpaprika': {
      const raw = (await finGet('coinpaprika', `/tickers/${enc}`, { ttlMs: 30_000 })) as Raw;
      const usd = (raw.quotes as Raw)?.USD as Raw | undefined;
      return { price: num(usd?.price), changePct: num(usd?.percent_change_24h) };
    }
    case 'coingecko': {
      const raw = (await finGet('coingecko', `/simple/price?ids=${enc}&vs_currencies=usd&include_24hr_change=true`, { ttlMs: 30_000 })) as Raw;
      const entry = (raw[inst.native] as Raw) ?? {};
      return { price: num(entry.usd), changePct: num(entry.usd_24h_change) };
    }
    case 'frankfurter': {
      const from = inst.native.slice(0, 3);
      const to = inst.native.slice(3, 6);
      try {
        const rawV2 = (await finGet('frankfurter', `/v2/rates?base=${from}&quotes=${to}`, { ttlMs: 900_000 })) as unknown;
        if (Array.isArray(rawV2) && rawV2[0]) {
          const r = num((rawV2[0] as Raw).rate);
          if (Number.isFinite(r) && r > 0) return { price: r };
        }
      } catch {
        // Fallback v1
      }
      const raw = (await finGet('frankfurter', `/v1/latest?base=${from}&symbols=${to}`, { ttlMs: 900_000 })) as Raw;
      const rates = (raw.rates as Raw) ?? {};
      return { price: num(rates[to] ?? rates[to.toLowerCase()]) };
    }
    case 'bankofcanada': {
      const raw = (await finGet('bankofcanada', `/observations/${enc}/json?recent=1`, { ttlMs: 900_000 })) as Raw;
      const obs = ((raw.observations as Array<Raw>) ?? [])[0];
      return { price: num((obs?.[inst.native] as Raw)?.v) };
    }
    case 'fawaz': {
      const from = inst.native.slice(0, 3).toLowerCase();
      const to = inst.native.slice(3, 6).toLowerCase();
      const raw = (await finGet('fawaz', `/npm/@fawazahmed0/currency-api@latest/v1/currencies/${from}.json`, { ttlMs: 3_600_000 })) as Raw;
      return { price: num(((raw[from] as Raw) ?? {})[to]) };
    }
    default:
      throw new FinFetchError('Quote langsung tidak tersedia untuk sumber ini');
  }
}

export { FIN_SOURCE_BY_ID };
