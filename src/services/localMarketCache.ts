import type { Candle, MarketType, SymbolAsset, Timeframe } from '../types/market';
import { sanitizeCandleSeries, validateSymbolAsset } from '../validation/index';

const MARKET_IDB_NAME = 'bt_market_cache_idb';
const MARKET_IDB_VERSION = 1;
const KLINES_STORE = 'klines';
const SYMBOLS_STORE = 'symbols';
const MAX_IDB_KLINE_ENTRIES = 120;
const MAX_BARS_PER_IDB_KEY = 1000;

interface CachedKlineRecord {
  key: string;
  candles: Candle[];
  savedAtMs: number;
}

interface CachedSymbolsRecord {
  market: MarketType;
  data: SymbolAsset[];
  savedAtMs: number;
}

let idbInstancePromise: Promise<IDBDatabase | null> | null = null;

function openMarketCacheIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (idbInstancePromise) return idbInstancePromise;
  idbInstancePromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(MARKET_IDB_NAME, MARKET_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(KLINES_STORE)) {
          const kStore = db.createObjectStore(KLINES_STORE, { keyPath: 'key' });
          kStore.createIndex('savedAtMs', 'savedAtMs', { unique: false });
        }
        if (!db.objectStoreNames.contains(SYMBOLS_STORE)) {
          db.createObjectStore(SYMBOLS_STORE, { keyPath: 'market' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          idbInstancePromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        idbInstancePromise = null;
        resolve(null);
      };
    } catch {
      idbInstancePromise = null;
      resolve(null);
    }
  });
  return idbInstancePromise;
}

export async function loadKlinesFromIdbCache(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
): Promise<Candle[] | null> {
  const db = await openMarketCacheIdb();
  if (!db) return null;
  const key = `${market}:${symbol}:${interval}`;
  return new Promise<Candle[] | null>((resolve) => {
    try {
      const tx = db.transaction(KLINES_STORE, 'readonly');
      const store = tx.objectStore(KLINES_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as CachedKlineRecord | undefined;
        if (rec && Array.isArray(rec.candles) && rec.candles.length > 0) {
          const validRes = sanitizeCandleSeries(rec.candles, { requireNonEmpty: true });
          if (!validRes.ok) {
            resolve(null);
            return;
          }
          const trimmed =
            validRes.value.length > MAX_BARS_PER_IDB_KEY
              ? validRes.value.slice(validRes.value.length - MAX_BARS_PER_IDB_KEY)
              : validRes.value;
          resolve(trimmed);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let pruneCounter = 0;

export async function saveKlinesToIdbCache(
  symbol: string,
  interval: Timeframe,
  market: MarketType,
  candles: Candle[],
): Promise<void> {
  if (candles.length === 0) return;
  const db = await openMarketCacheIdb();
  if (!db) return;
  const key = `${market}:${symbol}:${interval}`;
  const trimmed =
    candles.length > MAX_BARS_PER_IDB_KEY
      ? candles.slice(candles.length - MAX_BARS_PER_IDB_KEY)
      : candles;
  const record: CachedKlineRecord = {
    key,
    candles: trimmed,
    savedAtMs: Date.now(),
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(KLINES_STORE, 'readwrite');
      const store = tx.objectStore(KLINES_STORE);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  pruneCounter += 1;
  if (pruneCounter % 15 === 0) {
    void pruneOldKlinesFromIdb(db);
  }
}

async function pruneOldKlinesFromIdb(db: IDBDatabase): Promise<void> {
  try {
    const tx = db.transaction(KLINES_STORE, 'readwrite');
    const store = tx.objectStore(KLINES_STORE);
    const countReq = store.count();
    countReq.onsuccess = () => {
      const total = countReq.result;
      if (total <= MAX_IDB_KLINE_ENTRIES) return;
      let toDelete = total - MAX_IDB_KLINE_ENTRIES;
      const index = store.index('savedAtMs');
      const cursorReq = index.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor && toDelete > 0) {
          cursor.delete();
          toDelete -= 1;
          cursor.continue();
        }
      };
    };
  } catch {
    // Non-fatal cleanup
  }
}

export async function loadSymbolsFromIdbCache(
  market: MarketType,
): Promise<{ data: SymbolAsset[]; savedAtMs: number } | null> {
  const db = await openMarketCacheIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SYMBOLS_STORE, 'readonly');
      const store = tx.objectStore(SYMBOLS_STORE);
      const req = store.get(market);
      req.onsuccess = () => {
        const rec = req.result as CachedSymbolsRecord | undefined;
        if (rec && Array.isArray(rec.data) && rec.data.length > 0) {
          const clean: SymbolAsset[] = [];
          for (const item of rec.data) {
            const symRes = validateSymbolAsset(item);
            if (symRes.ok) clean.push(symRes.value);
          }
          resolve(clean.length > 0 ? { data: clean, savedAtMs: rec.savedAtMs } : null);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveSymbolsToIdbCache(
  market: MarketType,
  data: SymbolAsset[],
): Promise<void> {
  if (data.length === 0) return;
  const db = await openMarketCacheIdb();
  if (!db) return;
  const record: CachedSymbolsRecord = {
    market,
    data,
    savedAtMs: Date.now(),
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(SYMBOLS_STORE, 'readwrite');
      const store = tx.objectStore(SYMBOLS_STORE);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
