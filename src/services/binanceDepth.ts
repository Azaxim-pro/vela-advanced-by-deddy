// Binance order book depth (REST poll) - compact ladder for the Terminal
// Trading workspace. Offline-first: every failure resolves to a friendly
// status instead of throwing into the UI loop.
import type { MarketType } from '../types/market';

export interface DepthLevel {
  price: number;
  qty: number;
}

export interface DepthSnapshot {
  bids: DepthLevel[]; // descending by price (best bid first)
  asks: DepthLevel[]; // ascending by price (best ask first)
  fetchedAt: number;
}

const SPOT_HOSTS = [
  'https://data-api.binance.vision',
  'https://api.binance.com',
  'https://api-gcp.binance.com',
  'https://api1.binance.com',
] as const;

const FUTURES_HOSTS = [
  'https://fapi.binance.com',
] as const;

function parseLevels(raw: unknown, maxLevels: number): DepthLevel[] {
  if (!Array.isArray(raw)) return [];
  const out: DepthLevel[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const price = Number(entry[0]);
    const qty = Number(entry[1]);
    if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) continue;
    out.push({ price, qty });
    if (out.length >= maxLevels) break;
  }
  return out;
}

export async function fetchOrderBookDepth(
  symbol: string,
  market: MarketType,
  limit: 20 | 50 = 20,
  signal?: AbortSignal,
): Promise<DepthSnapshot> {
  const cleanSymbol = symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (!cleanSymbol) throw new Error('EMPTY_SYMBOL');
  const hosts = market === 'futures' ? FUTURES_HOSTS : SPOT_HOSTS;
  const path = market === 'futures'
    ? `/fapi/v1/depth?symbol=${cleanSymbol}&limit=${limit}`
    : `/api/v3/depth?symbol=${cleanSymbol}&limit=${limit}`;

  let lastError: unknown = null;
  for (const host of hosts) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    const onOuterAbort = () => controller.abort();
    signal?.addEventListener('abort', onOuterAbort, { once: true });
    try {
      const res = await fetch(`${host}${path}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const data: unknown = await res.json();
      const payload = data as { bids?: unknown; asks?: unknown };
      const bids = parseLevels(payload.bids, limit);
      const asks = parseLevels(payload.asks, limit);
      if (bids.length === 0 || asks.length === 0) throw new Error('EMPTY_BOOK');
      return { bids, asks, fetchedAt: Date.now() };
    } catch (err) {
      lastError = err;
      if (signal?.aborted) throw err;
      // try the next mirror
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onOuterAbort);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('DEPTH_UNAVAILABLE');
}
