/**
 * globalMarketIndex.ts — Mesin pencarian, agregasi volume, deduplikasi, dan
 * pemeringkatan aset GLOBAL lintas SELURUH 21 API publik tanpa key.
 *
 * Prinsip integritas data:
 * 1. Tidak ada ketergantungan pada satu penyedia (single-source lock-in).
 * 2. Paralel dengan batas waktu (timeoutMs) per API + cache TTL singkat agar
 *    API yang lambat, rate-limited, atau downloader-only tidak memblokir hasil.
 * 3. Deduplikasi lintas API: instrumen yang sama (mis. BTC/USDT di 9 bursa)
 *    digabung menjadi SATU baris utama dengan sumber volume terbaik yang sah,
 *    sembari menyimpan seluruh sumber pendukung (sources[]) agar pengguna tetap
 *    bisa memilih venue alternatif.
 * 4. Kejujuran volume: tick count (biquote), kurs referensi (Frankfurter, BoC,
 *    fawaz), indikator makro (World Bank), downloader (Dukascopy), serta aset
 *    tanpa volume/tanpa konversi USD tepercaya diberi `hasVolume: false` dan
 *    selalu berada di urutan PALING TERAKHIR setelah aset ber-volume.
 * 5. Urutan deterministik:
 *    - Skor relevansi ASC (0 exact → 1 prefix → 2 contains → 3 name/meta)
 *    - hasVolume DESC (aset ber-volume selalu di atas tanpa volume)
 *    - volumeUsd DESC (volume tertinggi dulu)
 *    - sourceCount DESC (lebih banyak API mengonfirmasi)
 *    - displaySymbol ASC (stabil & deterministik)
 */

import {
  classifyAssetCategory,
  getAssetUsdVolume,
  type AssetCategoryId,
} from './assetCategories';
import {
  fetchAllBinanceSymbols,
  getCachedSymbolsSync,
} from './binanceApi';
import {
  BINANCE_OVERVIEW_META,
  FIN_SOURCES,
  FIN_SOURCE_BY_ID,
  finGet,
  listFinInstruments,
  registerDynamicFinInstrument,
  type FinGroup,
  type FinInstrument,
  type FinSourceId,
} from './financialSources';
import type { MarketType, SymbolAsset, Timeframe, VolumeType } from '../types/market';

export type GlobalSourceId = 'binance' | FinSourceId;

export type GlobalSourceHealth =
  | 'ok'
  | 'no-volume'
  | 'timeout'
  | 'downloader'
  | 'error'
  | 'loading';

export interface GlobalSourceStatus {
  id: GlobalSourceId;
  label: string;
  group: FinGroup;
  status: GlobalSourceHealth;
  itemCount: number;
  volumeItemCount: number;
  latencyMs?: number;
  error?: string;
}

export type GlobalAssetKind =
  | 'spot'
  | 'futures'
  | 'dex'
  | 'fx'
  | 'stock'
  | 'macro'
  | 'downloader';

export interface GlobalSourceListing {
  sourceId: GlobalSourceId;
  sourceLabel: string;
  badge: string;
  nativeSymbol: string;
  market: MarketType;
  lastPrice: number;
  priceChangePercent: number;
  /** Volume USD 24h terverifikasi (0 bila tidak tersedia / tidak terkonversi). */
  volumeUsd: number;
  /** Volume mentah pada satuan quote/native hanya untuk referensi tampilan. */
  rawQuoteVolume: number;
  volumeType: VolumeType;
  hasVolume: boolean;
  /** true bila volume berasal dari pool DEX, bukan centralized orderbook. */
  isDexVolume: boolean;
  binanceAsset?: SymbolAsset;
  finInstrument?: FinInstrument;
}

export interface GlobalAssetEntry {
  canonicalKey: string;
  displaySymbol: string;
  baseAsset: string;
  quoteAsset: string;
  name: string;
  kind: GlobalAssetKind;
  category: Exclude<AssetCategoryId, 'ALL'>;
  /** Sumber utama terpilih (volume USD terbaik yang tersedia). */
  primary: GlobalSourceListing;
  /** Semua sumber yang menyediakan aset ini (diurutkan volume terbaik dulu). */
  sources: GlobalSourceListing[];
  hasVolume: boolean;
  bestVolumeUsd: number;
  lastPrice: number;
  priceChangePercent: number;
  pricePrecision: number;
  timeframes: Timeframe[];
  /** Teks pencarian precomputed huruf kecil. */
  searchSymbolUpper: string;
  searchBaseUpper: string;
  searchQuoteUpper: string;
  searchPairUpper: string;
  searchNameLower: string;
}

export interface GlobalCategoryStat {
  id: Exclude<AssetCategoryId, 'ALL'>;
  label: string;
  shortLabel: string;
  count: number;
  volumeCount: number;
  volumeUsd: number;
  sharePct: number;
}

export interface GlobalMarketSnapshot {
  items: GlobalAssetEntry[];
  sources: GlobalSourceStatus[];
  updatedAt: number;
  totalRawListings: number;
  totalUniqueAssets: number;
  totalVolumeAssets: number;
  totalVolumeUsd: number;
  okSourceCount: number;
  timeoutSourceCount: number;
  errorSourceCount: number;
  loading: boolean;
}

export interface GlobalRankResult extends GlobalAssetEntry {
  relevanceTier: number;
}

type RawObj = Record<string, unknown>;

const USD_QUOTES = new Set([
  'USDT',
  'USDC',
  'FDUSD',
  'USD',
  'BUSD',
  'TUSD',
  'USDP',
  'DAI',
  'USD1',
  'ZUSD',
  'USDG',
]);

const BASE_ALIASES: Record<string, string> = {
  XBT: 'BTC',
  XXBT: 'BTC',
  XETH: 'ETH',
  XLT: 'LTC',
  XLTC: 'LTC',
  XXRP: 'XRP',
  XXLM: 'XLM',
  XDG: 'DOGE',
  XXDG: 'DOGE',
};

const QUOTE_ALIASES: Record<string, string> = {
  ZUSD: 'USD',
  ZEUR: 'EUR',
  ZGBP: 'GBP',
  ZJPY: 'JPY',
  ZCAD: 'CAD',
  ZAUD: 'AUD',
  XXBT: 'BTC',
  XBT: 'BTC',
  XETH: 'ETH',
};

const DEFAULT_TIMEOUT_MS = 5_000;
const SNAPSHOT_TTL_MS = 60_000;

function normalizeAssetCode(raw: string, map: Record<string, string>): string {
  const upper = raw.trim().toUpperCase();
  return map[upper] ?? upper;
}

function toFiniteNumber(val: unknown): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : 0;
}

function inferPrecision(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 2;
  if (price >= 1000) return 2;
  if (price >= 10) return 3;
  if (price >= 1) return 4;
  if (price >= 0.05) return 5;
  return 6;
}

function splitKnownPair(rawSymbol: string): { base: string; quote: string } {
  const clean = rawSymbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (const q of ['USDT', 'USDC', 'FDUSD', 'USD1', 'BUSD', 'TUSD', 'USDP', 'DAI', 'USD', 'BTC', 'ETH', 'BNB', 'EUR', 'GBP', 'JPY', 'IDR', 'TRY', 'CAD']) {
    if (clean.endsWith(q) && clean.length > q.length) {
      return {
        base: normalizeAssetCode(clean.slice(0, clean.length - q.length), BASE_ALIASES),
        quote: normalizeAssetCode(q, QUOTE_ALIASES),
      };
    }
  }
  return { base: normalizeAssetCode(clean, BASE_ALIASES), quote: 'USD' };
}

function buildCanonicalKey(
  sourceId: GlobalSourceId,
  market: MarketType,
  baseRaw: string,
  quoteRaw: string,
  nativeSymbol: string,
  finInst?: FinInstrument,
): { canonicalKey: string; base: string; quote: string; displaySymbol: string; kind: GlobalAssetKind } {
  const base = normalizeAssetCode(baseRaw, BASE_ALIASES);
  const quote = normalizeAssetCode(quoteRaw, QUOTE_ALIASES);

  if (sourceId === 'binance') {
    const kind: GlobalAssetKind = market === 'futures' ? 'futures' : 'spot';
    const prefix = kind === 'futures' ? 'perp' : 'spot';
    return {
      canonicalKey: `${prefix}:${base}/${quote}`,
      base,
      quote,
      displaySymbol: `${base}/${quote}`,
      kind,
    };
  }

  const meta = FIN_SOURCE_BY_ID[sourceId];
  if (meta?.group === 'exchange') {
    return {
      canonicalKey: `spot:${base}/${quote}`,
      base,
      quote,
      displaySymbol: `${base}/${quote}`,
      kind: 'spot',
    };
  }

  if (sourceId === 'coinpaprika' || sourceId === 'coingecko') {
    return {
      canonicalKey: `spot:${base}/USD`,
      base,
      quote: 'USD',
      displaySymbol: `${base}/USD`,
      kind: 'spot',
    };
  }

  if (meta?.group === 'dex') {
    const display = finInst?.symbol ?? `${base}/${quote}`;
    return {
      canonicalKey: `dex:${sourceId}:${nativeSymbol.toLowerCase()}`,
      base,
      quote,
      displaySymbol: display,
      kind: 'dex',
    };
  }

  if (sourceId === 'yahoo') {
    const display = finInst?.symbol ?? nativeSymbol.toUpperCase();
    return {
      canonicalKey: `stock:yahoo:${nativeSymbol.toUpperCase()}`,
      base: display,
      quote: finInst?.quote ?? 'USD',
      displaySymbol: display,
      kind: 'stock',
    };
  }

  if (sourceId === 'biquote') {
    const display = finInst?.symbol ?? nativeSymbol.toUpperCase();
    return {
      canonicalKey: `fx:biquote:${nativeSymbol.toUpperCase()}`,
      base: display,
      quote: finInst?.quote ?? 'USD',
      displaySymbol: display,
      kind: 'fx',
    };
  }

  if (sourceId === 'dukascopy') {
    const display = finInst?.symbol ?? nativeSymbol.toUpperCase();
    return {
      canonicalKey: `downloader:dukascopy:${nativeSymbol.toLowerCase()}`,
      base: display,
      quote: finInst?.quote ?? 'USD',
      displaySymbol: display,
      kind: 'downloader',
    };
  }

  if (sourceId === 'frankfurter' || sourceId === 'fawaz') {
    const pair = nativeSymbol.toUpperCase().replace(/[^A-Z]/g, '');
    const f = pair.length === 6 ? pair.slice(0, 3) : base;
    const t = pair.length === 6 ? pair.slice(3, 6) : quote;
    return {
      canonicalKey: `fx:ref:${f}/${t}`,
      base: f,
      quote: t,
      displaySymbol: `${f}/${t}`,
      kind: 'fx',
    };
  }

  if (sourceId === 'bankofcanada') {
    return {
      canonicalKey: `fx:boc:${nativeSymbol.toUpperCase()}`,
      base: finInst?.symbol ?? nativeSymbol.toUpperCase(),
      quote: 'CAD',
      displaySymbol: finInst?.symbol ?? nativeSymbol.toUpperCase(),
      kind: 'fx',
    };
  }

  return {
    canonicalKey: `macro:${sourceId}:${nativeSymbol}`,
    base: finInst?.symbol ?? nativeSymbol,
    quote: finInst?.quote ?? 'IDX',
    displaySymbol: finInst?.symbol ?? nativeSymbol,
    kind: 'macro',
  };
}

function estimateUsdFromRefPrices(
  quoteAsset: string,
  rawQuoteVol: number,
  refPricesUsd: ReadonlyMap<string, number>,
): number {
  if (!Number.isFinite(rawQuoteVol) || rawQuoteVol <= 0) return 0;
  const q = normalizeAssetCode(quoteAsset, QUOTE_ALIASES);
  if (USD_QUOTES.has(q)) return rawQuoteVol;
  const rate = refPricesUsd.get(q);
  if (rate && rate > 0) return rawQuoteVol * rate;
  return 0;
}

function compareListingsByBestVolume(a: GlobalSourceListing, b: GlobalSourceListing): number {
  if (a.hasVolume !== b.hasVolume) return a.hasVolume ? -1 : 1;
  if (b.volumeUsd !== a.volumeUsd) return b.volumeUsd - a.volumeUsd;
  if (a.sourceId === 'binance' && b.sourceId !== 'binance') return -1;
  if (b.sourceId === 'binance' && a.sourceId !== 'binance') return 1;
  return a.sourceLabel.localeCompare(b.sourceLabel);
}

export interface RawListingDraft {
  sourceId: GlobalSourceId;
  sourceLabel: string;
  badge: string;
  nativeSymbol: string;
  baseAsset: string;
  quoteAsset: string;
  name: string;
  market: MarketType;
  lastPrice: number;
  priceChangePercent: number;
  rawQuoteVolume: number;
  /** Diisi langsung bila API sudah memberi nilai USD pasti (mis. DEX pool / CoinPaprika / Binance USD). */
  directVolumeUsd?: number;
  volumeType: VolumeType;
  isDexVolume?: boolean;
  timeframes: Timeframe[];
  binanceAsset?: SymbolAsset;
  finInstrument?: FinInstrument;
}

/**
 * Menggabungkan listing mentah dari semua API menjadi daftar aset unik terdeduplikasi.
 * Ekspor ini juga dipakai oleh unit test untuk memverifikasi deduplikasi & provenance volume.
 */
export function mergeAndDeduplicateListings(
  drafts: ReadonlyArray<RawListingDraft>,
): GlobalAssetEntry[] {
  // Langkah 1: Bangun peta harga referensi USD (BTC, ETH, BNB, EUR, dll.) dari listing USD yang valid.
  const refPricesUsd = new Map<string, number>();
  for (const d of drafts) {
    if (d.lastPrice <= 0) continue;
    const q = normalizeAssetCode(d.quoteAsset, QUOTE_ALIASES);
    const b = normalizeAssetCode(d.baseAsset, BASE_ALIASES);
    if (USD_QUOTES.has(q) && !refPricesUsd.has(b)) {
      refPricesUsd.set(b, d.lastPrice);
    }
  }

  // Langkah 2: Kelompokkan menurut canonicalKey.
  const groups = new Map<
    string,
    {
      canonicalKey: string;
      displaySymbol: string;
      base: string;
      quote: string;
      name: string;
      kind: GlobalAssetKind;
      sources: GlobalSourceListing[];
      tfSet: Set<Timeframe>;
    }
  >();

  for (const d of drafts) {
    const can = buildCanonicalKey(
      d.sourceId,
      d.market,
      d.baseAsset,
      d.quoteAsset,
      d.nativeSymbol,
      d.finInstrument,
    );

    // Kejujuran volume: tick_count & none TIDAK BOLEH dianggap memiliki volume transaksi.
    const isTradeOrDexVolume =
      d.volumeType === 'base_trade' || d.volumeType === 'quote_trade';
    const rawUsd =
      d.directVolumeUsd && d.directVolumeUsd > 0
        ? d.directVolumeUsd
        : estimateUsdFromRefPrices(can.quote, d.rawQuoteVolume, refPricesUsd);
    const volumeUsd =
      isTradeOrDexVolume && Number.isFinite(rawUsd) && rawUsd > 0 ? rawUsd : 0;
    const hasVolume = volumeUsd > 0;

    const listing: GlobalSourceListing = {
      sourceId: d.sourceId,
      sourceLabel: d.sourceLabel,
      badge: d.badge,
      nativeSymbol: d.nativeSymbol,
      market: d.market,
      lastPrice: Number.isFinite(d.lastPrice) && d.lastPrice > 0 ? d.lastPrice : 0,
      priceChangePercent: Number.isFinite(d.priceChangePercent) ? d.priceChangePercent : 0,
      volumeUsd,
      rawQuoteVolume:
        isTradeOrDexVolume && Number.isFinite(d.rawQuoteVolume) && d.rawQuoteVolume > 0
          ? d.rawQuoteVolume
          : 0,
      volumeType: d.volumeType,
      hasVolume,
      isDexVolume: Boolean(d.isDexVolume),
      binanceAsset: d.binanceAsset,
      finInstrument: d.finInstrument,
    };

    let group = groups.get(can.canonicalKey);
    if (!group) {
      group = {
        canonicalKey: can.canonicalKey,
        displaySymbol: can.displaySymbol,
        base: can.base,
        quote: can.quote,
        name: d.name,
        kind: can.kind,
        sources: [listing],
        tfSet: new Set(d.timeframes),
      };
      groups.set(can.canonicalKey, group);
    } else {
      // Hindari duplikat exact dari sourceId+nativeSymbol yang sama
      const existingIdx = group.sources.findIndex(
        (s) => s.sourceId === listing.sourceId && s.nativeSymbol === listing.nativeSymbol,
      );
      if (existingIdx >= 0) {
        if (compareListingsByBestVolume(listing, group.sources[existingIdx]!) < 0) {
          group.sources[existingIdx] = listing;
        }
      } else {
        group.sources.push(listing);
      }
      for (const tf of d.timeframes) group.tfSet.add(tf);
      if (d.name.length > 0 && d.name.length < group.name.length && group.name.includes('(')) {
        group.name = d.name;
      }
    }
  }

  // Langkah 3: Pilih sumber volume terbaik sebagai primary untuk setiap aset unik.
  const out: GlobalAssetEntry[] = [];
  for (const g of groups.values()) {
    g.sources.sort(compareListingsByBestVolume);
    const primary = g.sources[0]!;
    const bestVolumeUsd = primary.hasVolume ? primary.volumeUsd : 0;
    const priceSource = primary.lastPrice > 0
      ? primary
      : g.sources.find((s) => s.lastPrice > 0) ?? primary;
    const displayCompact = g.displaySymbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const category =
      g.kind === 'fx' || g.kind === 'macro'
        ? 'STABLE_FX'
        : g.kind === 'stock'
          ? 'ALT_OTHER'
          : classifyAssetCategory(g.base);

    out.push({
      canonicalKey: g.canonicalKey,
      displaySymbol: g.displaySymbol,
      baseAsset: g.base,
      quoteAsset: g.quote,
      name: g.name,
      kind: g.kind,
      category,
      primary,
      sources: g.sources,
      hasVolume: primary.hasVolume,
      bestVolumeUsd,
      lastPrice: priceSource.lastPrice,
      priceChangePercent: priceSource.priceChangePercent,
      pricePrecision:
        primary.binanceAsset?.pricePrecision ?? inferPrecision(priceSource.lastPrice),
      timeframes: Array.from(g.tfSet),
      searchSymbolUpper: displayCompact,
      searchBaseUpper: g.base.toUpperCase(),
      searchQuoteUpper: g.quote.toUpperCase(),
      searchPairUpper: g.displaySymbol.toUpperCase(),
      searchNameLower: `${g.displaySymbol} ${g.base} ${g.quote} ${g.name} ${g.sources.map((s) => `${s.sourceLabel} ${s.nativeSymbol}`).join(' ')}`.toLowerCase(),
    });
  }

  return out;
}

/**
 * Skor relevansi bertingkat (lebih kecil = lebih relevan):
 * 0 = kecocokan persis simbol / pair / base
 * 1 = awalan simbol / pair / base / native
 * 2 = substring di dalam simbol / base / quote
 * 3 = kecocokan di nama / penyedia / deskripsi
 * -1 = tidak cocok
 */
function scoreAssetRelevance(item: GlobalAssetEntry, normQ: string, rawQLower: string): number {
  if (!normQ) return 0;
  if (
    item.searchSymbolUpper === normQ ||
    item.searchBaseUpper === normQ ||
    item.searchPairUpper === rawQLower.toUpperCase()
  ) {
    return 0;
  }
  if (
    item.searchSymbolUpper.startsWith(normQ) ||
    item.searchBaseUpper.startsWith(normQ) ||
    item.searchPairUpper.startsWith(rawQLower.toUpperCase())
  ) {
    return 1;
  }
  if (
    item.searchSymbolUpper.includes(normQ) ||
    item.searchBaseUpper.includes(normQ) ||
    item.searchQuoteUpper.includes(normQ)
  ) {
    return 2;
  }
  if (item.searchNameLower.includes(rawQLower)) {
    return 3;
  }
  return -1;
}

/**
 * Urutkan aset global berdasarkan:
 * 1. Skor relevansi (ASC) — saat query kosong semua tier 0
 * 2. hasVolume (true selalu di atas false)
 * 3. Volume USD terbaik (DESC)
 * 4. Jumlah sumber pendukung (DESC)
 * 5. Simbol alfabetis (ASC)
 */
export function rankGlobalAssets(
  items: ReadonlyArray<GlobalAssetEntry>,
  query: string,
  limit = 600,
): GlobalRankResult[] {
  const rawQLower = query.trim().toLowerCase();
  const normQ = rawQLower.toUpperCase().replace(/[^A-Z0-9]/g, '');

  const scored: GlobalRankResult[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const tier = scoreAssetRelevance(item, normQ, rawQLower);
    if (tier < 0) continue;
    scored.push({ ...item, relevanceTier: tier });
  }

  scored.sort((a, b) => {
    if (a.relevanceTier !== b.relevanceTier) return a.relevanceTier - b.relevanceTier;
    if (a.hasVolume !== b.hasVolume) return a.hasVolume ? -1 : 1;
    if (b.bestVolumeUsd !== a.bestVolumeUsd) return b.bestVolumeUsd - a.bestVolumeUsd;
    if (b.sources.length !== a.sources.length) return b.sources.length - a.sources.length;
    return a.displaySymbol.localeCompare(b.displaySymbol);
  });

  return limit > 0 ? scored.slice(0, limit) : scored;
}

/** Hitung ranking kategori menggunakan volume gabungan lintas semua API. */
export function computeGlobalVolumeBreakdown(
  items: ReadonlyArray<GlobalAssetEntry>,
): {
  totalCount: number;
  totalVolumeCount: number;
  totalVolumeUsd: number;
  spotVolumeUsd: number;
  spotCount: number;
  futuresVolumeUsd: number;
  futuresCount: number;
  dexVolumeUsd: number;
  dexCount: number;
  otherCount: number;
  categories: GlobalCategoryStat[];
} {
  const defs: ReadonlyArray<{ id: Exclude<AssetCategoryId, 'ALL'>; label: string; shortLabel: string }> = [
    { id: 'MAJOR', label: 'Mayor (BTC/ETH)', shortLabel: 'Mayor' },
    { id: 'LAYER1', label: 'Layer-1', shortLabel: 'Layer-1' },
    { id: 'DEFI_L2', label: 'DeFi & Layer-2', shortLabel: 'DeFi/L2' },
    { id: 'AI_GAMING', label: 'AI & Gaming', shortLabel: 'AI/Game' },
    { id: 'MEME', label: 'Meme', shortLabel: 'Meme' },
    { id: 'STABLE_FX', label: 'Stable, Emas & Fiat', shortLabel: 'Stable/FX' },
    { id: 'ALT_OTHER', label: 'Saham & Alt Lainnya', shortLabel: 'Saham/Alt' },
  ];
  const counts = new Map<Exclude<AssetCategoryId, 'ALL'>, number>();
  const volCounts = new Map<Exclude<AssetCategoryId, 'ALL'>, number>();
  const vols = new Map<Exclude<AssetCategoryId, 'ALL'>, number>();
  for (const d of defs) {
    counts.set(d.id, 0);
    volCounts.set(d.id, 0);
    vols.set(d.id, 0);
  }

  let totalVolumeUsd = 0;
  let totalVolumeCount = 0;
  let spotVolumeUsd = 0;
  let spotCount = 0;
  let futuresVolumeUsd = 0;
  let futuresCount = 0;
  let dexVolumeUsd = 0;
  let dexCount = 0;
  let otherCount = 0;

  for (const item of items) {
    const v = item.hasVolume ? item.bestVolumeUsd : 0;
    totalVolumeUsd += v;
    if (item.hasVolume) totalVolumeCount += 1;

    if (item.kind === 'spot') {
      spotCount += 1;
      spotVolumeUsd += v;
    } else if (item.kind === 'futures') {
      futuresCount += 1;
      futuresVolumeUsd += v;
    } else if (item.kind === 'dex') {
      dexCount += 1;
      dexVolumeUsd += v;
    } else {
      otherCount += 1;
    }

    counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    if (item.hasVolume) {
      volCounts.set(item.category, (volCounts.get(item.category) ?? 0) + 1);
    }
    vols.set(item.category, (vols.get(item.category) ?? 0) + v);
  }

  const categories: GlobalCategoryStat[] = defs
    .map((d) => {
      const volumeUsd = vols.get(d.id) ?? 0;
      return {
        id: d.id,
        label: d.label,
        shortLabel: d.shortLabel,
        count: counts.get(d.id) ?? 0,
        volumeCount: volCounts.get(d.id) ?? 0,
        volumeUsd,
        sharePct: totalVolumeUsd > 0 ? (volumeUsd / totalVolumeUsd) * 100 : 0,
      };
    })
    .sort((a, b) => {
      const aHas = a.volumeUsd > 0;
      const bHas = b.volumeUsd > 0;
      if (aHas !== bHas) return aHas ? -1 : 1;
      if (b.volumeUsd !== a.volumeUsd) return b.volumeUsd - a.volumeUsd;
      return b.count - a.count;
    });

  return {
    totalCount: items.length,
    totalVolumeCount,
    totalVolumeUsd,
    spotVolumeUsd,
    spotCount,
    futuresVolumeUsd,
    futuresCount,
    dexVolumeUsd,
    dexCount,
    otherCount,
    categories,
  };
}

// =========================================================================
// COLLECTORS PER API (paralel dengan batas waktu per API)
// =========================================================================

function makeFinInst(
  sourceId: FinSourceId,
  symbol: string,
  native: string,
  name: string,
  quote: string,
  extra?: { seriesKind?: 'ohlc' | 'close'; network?: string; poolAddress?: string },
): FinInstrument {
  const meta = FIN_SOURCE_BY_ID[sourceId];
  const baseTfs = [...meta.nativeTimeframes];
  if (meta.supportsSubMinuteAgg) {
    for (const s of ['5s', '10s', '15s', '30s'] as Timeframe[]) {
      if (!baseTfs.includes(s)) baseTfs.push(s);
    }
  }
  const inst: FinInstrument = {
    sourceId,
    symbol,
    native,
    name,
    quote,
    tfs: baseTfs,
    seriesKind: extra?.seriesKind ?? 'ohlc',
    searchLower: `${symbol} ${native} ${name} ${meta.label}`.toLowerCase(),
    network: extra?.network,
    poolAddress: extra?.poolAddress,
  };
  return registerDynamicFinInstrument(inst);
}

function makeCuratedDrafts(sourceId: FinSourceId): RawListingDraft[] {
  const meta = FIN_SOURCE_BY_ID[sourceId];
  if (!meta || !meta.chartable) return [];
  const items = listFinInstruments(sourceId);
  return items.map((inst) => {
    const pair = inst.symbol.includes('/')
      ? { base: inst.symbol.split('/')[0]!, quote: inst.symbol.split('/')[1]! }
      : { base: inst.symbol, quote: inst.quote };
    return {
      sourceId,
      sourceLabel: meta.label,
      badge: meta.badge,
      nativeSymbol: inst.native,
      baseAsset: pair.base,
      quoteAsset: pair.quote,
      name: inst.name,
      market: 'spot',
      lastPrice: 0,
      priceChangePercent: 0,
      rawQuoteVolume: 0,
      volumeType: meta.volumeType,
      timeframes: inst.tfs,
      finInstrument: inst,
    };
  });
}

async function fetchBinanceDrafts(timeoutMs: number): Promise<{
  drafts: RawListingDraft[];
  status: GlobalSourceStatus;
}> {
  const t0 = Date.now();
  try {
    const cached = getCachedSymbolsSync('all');
    const fetchPromise = fetchAllBinanceSymbols(false);
    const timeoutPromise = new Promise<SymbolAsset[]>((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout ${timeoutMs} ms`)), timeoutMs),
    );
    const list = await Promise.race([fetchPromise, timeoutPromise]).catch((err) => {
      if (cached.length > 0) return cached;
      throw err;
    });
    const drafts: RawListingDraft[] = list.map((asset) => {
      const volUsd = getAssetUsdVolume(asset);
      return {
        sourceId: 'binance',
        sourceLabel: BINANCE_OVERVIEW_META.label,
        badge: '#EAB354',
        nativeSymbol: asset.symbol,
        baseAsset: asset.baseAsset,
        quoteAsset: asset.quoteAsset,
        name: `${asset.baseAsset} / ${asset.quoteAsset} (Binance ${asset.market === 'futures' ? 'Perp' : 'Spot'})`,
        market: asset.market,
        lastPrice: asset.lastPrice,
        priceChangePercent: asset.priceChangePercent,
        rawQuoteVolume: asset.quoteVolume,
        directVolumeUsd: volUsd > 0 ? volUsd : undefined,
        volumeType: 'quote_trade',
        timeframes: BINANCE_OVERVIEW_META.nativeTimeframes,
        binanceAsset: asset,
      };
    });
    const volCount = drafts.filter((d) => (d.directVolumeUsd ?? 0) > 0).length;
    return {
      drafts,
      status: {
        id: 'binance',
        label: BINANCE_OVERVIEW_META.label,
        group: 'exchange',
        status: drafts.length > 0 ? (volCount > 0 ? 'ok' : 'no-volume') : 'error',
        itemCount: drafts.length,
        volumeItemCount: volCount,
        latencyMs: Date.now() - t0,
      },
    };
  } catch (err) {
    const cached = getCachedSymbolsSync('all');
    const msg = err instanceof Error ? err.message : 'Gagal memuat Binance';
    const drafts: RawListingDraft[] = cached.map((asset) => ({
      sourceId: 'binance',
      sourceLabel: BINANCE_OVERVIEW_META.label,
      badge: '#EAB354',
      nativeSymbol: asset.symbol,
      baseAsset: asset.baseAsset,
      quoteAsset: asset.quoteAsset,
      name: `${asset.baseAsset} / ${asset.quoteAsset} (Binance ${asset.market === 'futures' ? 'Perp' : 'Spot'})`,
      market: asset.market,
      lastPrice: asset.lastPrice,
      priceChangePercent: asset.priceChangePercent,
      rawQuoteVolume: asset.quoteVolume,
      directVolumeUsd: getAssetUsdVolume(asset) || undefined,
      volumeType: 'quote_trade',
      timeframes: BINANCE_OVERVIEW_META.nativeTimeframes,
      binanceAsset: asset,
    }));
    const isTimeout = /timeout|batas waktu/i.test(msg);
    return {
      drafts,
      status: {
        id: 'binance',
        label: BINANCE_OVERVIEW_META.label,
        group: 'exchange',
        status: drafts.length > 0 ? 'ok' : isTimeout ? 'timeout' : 'error',
        itemCount: drafts.length,
        volumeItemCount: drafts.filter((d) => (d.directVolumeUsd ?? 0) > 0).length,
        latencyMs: Date.now() - t0,
        error: msg,
      },
    };
  }
}

async function fetchFinSourceDrafts(
  sourceId: FinSourceId,
  timeoutMs: number,
): Promise<{ drafts: RawListingDraft[]; status: GlobalSourceStatus }> {
  const meta = FIN_SOURCE_BY_ID[sourceId];
  const t0 = Date.now();
  const baseStatus = (
    status: GlobalSourceHealth,
    drafts: RawListingDraft[],
    error?: string,
  ): GlobalSourceStatus => ({
    id: sourceId,
    label: meta.label,
    group: meta.group,
    status,
    itemCount: drafts.length,
    volumeItemCount: drafts.filter((d) => {
      const hasType = d.volumeType === 'base_trade' || d.volumeType === 'quote_trade';
      return hasType && ((d.directVolumeUsd ?? 0) > 0 || d.rawQuoteVolume > 0);
    }).length,
    latencyMs: Date.now() - t0,
    error,
  });

  if (meta.accessTier === 'downloader') {
    const drafts = makeCuratedDrafts(sourceId);
    return { drafts, status: baseStatus('downloader', drafts, 'Downloader CLI lokal (tanpa REST/volume)') };
  }

  try {
    let drafts: RawListingDraft[] = [];

    switch (sourceId) {
      case 'okx': {
        const raw = (await finGet('okx', '/market/tickers?instType=SPOT', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj;
        const rows = ((raw.data as RawObj[]) ?? []).slice(0, 500);
        drafts = rows.map((r) => {
          const id = String(r.instId ?? '');
          const [base = id, quote = 'USDT'] = id.split('-');
          const last = toFiniteNumber(r.last);
          const open24 = toFiniteNumber(r.open24h);
          const chg = open24 > 0 ? ((last - open24) / open24) * 100 : 0;
          const volCcy = toFiniteNumber(r.volCcy24h);
          const inst = makeFinInst('okx', `${base}/${quote}`, id, `${base} / ${quote} (OKX Spot)`, quote);
          return {
            sourceId: 'okx',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: id,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: last,
            priceChangePercent: chg,
            rawQuoteVolume: volCcy,
            volumeType: 'quote_trade',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'bybit': {
        const raw = (await finGet('bybit', '/market/tickers?category=spot', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj;
        const rows = (((raw.result as RawObj)?.list as RawObj[]) ?? []).slice(0, 500);
        drafts = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const { base, quote } = splitKnownPair(sym);
          const last = toFiniteNumber(r.lastPrice);
          const chg = toFiniteNumber(r.price24hPcnt) * 100;
          const turnover = toFiniteNumber(r.turnover24h);
          const inst = makeFinInst('bybit', `${base}/${quote}`, sym, `${base} / ${quote} (Bybit Spot)`, quote);
          return {
            sourceId: 'bybit',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: sym,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: last,
            priceChangePercent: chg,
            rawQuoteVolume: turnover,
            volumeType: 'quote_trade',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'gate': {
        const raw = (await finGet('gate', '/spot/tickers', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj[];
        const rows = (Array.isArray(raw) ? raw : []).slice(0, 500);
        drafts = rows.map((r) => {
          const id = String(r.currency_pair ?? '');
          const [base = id, quote = 'USDT'] = id.split('_');
          const last = toFiniteNumber(r.last);
          const chg = toFiniteNumber(r.change_percentage);
          const qVol = toFiniteNumber(r.quote_volume);
          const inst = makeFinInst('gate', `${base}/${quote}`, id, `${base} / ${quote} (Gate.io)`, quote);
          return {
            sourceId: 'gate',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: id,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: last,
            priceChangePercent: chg,
            rawQuoteVolume: qVol,
            volumeType: 'quote_trade',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'kucoin': {
        const raw = (await finGet('kucoin', '/api/v1/market/allTickers', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj;
        const rows = (((raw.data as RawObj)?.ticker as RawObj[]) ?? []).slice(0, 500);
        drafts = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const [base = sym, quote = 'USDT'] = sym.split('-');
          const last = toFiniteNumber(r.last);
          const chg = toFiniteNumber(r.changeRate) * 100;
          const volValue = toFiniteNumber(r.volValue);
          const inst = makeFinInst('kucoin', `${base}/${quote}`, sym, `${base} / ${quote} (KuCoin)`, quote);
          return {
            sourceId: 'kucoin',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: sym,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: last,
            priceChangePercent: chg,
            rawQuoteVolume: volValue,
            volumeType: 'quote_trade',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'bitget': {
        const raw = (await finGet('bitget', '/api/v2/spot/market/tickers', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj;
        const rows = ((raw.data as RawObj[]) ?? []).slice(0, 500);
        drafts = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const { base, quote } = splitKnownPair(sym);
          const last = toFiniteNumber(r.lastPr);
          const chg = toFiniteNumber(r.change24h) * 100;
          const usdtVol = toFiniteNumber(r.usdtVolume);
          const qVol = toFiniteNumber(r.quoteVolume);
          const inst = makeFinInst('bitget', `${base}/${quote}`, sym, `${base} / ${quote} (Bitget)`, quote);
          return {
            sourceId: 'bitget',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: sym,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: last,
            priceChangePercent: chg,
            rawQuoteVolume: qVol,
            directVolumeUsd: usdtVol > 0 ? usdtVol : undefined,
            volumeType: 'quote_trade',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'mexc': {
        const raw = (await finGet('mexc', '/ticker/24hr', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj[];
        const rows = (Array.isArray(raw) ? raw : []).slice(0, 500);
        drafts = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const { base, quote } = splitKnownPair(sym);
          const last = toFiniteNumber(r.lastPrice);
          const chg = toFiniteNumber(r.priceChangePercent) * 100;
          const qVol = toFiniteNumber(r.quoteVolume);
          const inst = makeFinInst('mexc', `${base}/${quote}`, sym, `${base} / ${quote} (MEXC Spot)`, quote);
          return {
            sourceId: 'mexc',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: sym,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: last,
            priceChangePercent: chg,
            rawQuoteVolume: qVol,
            volumeType: 'quote_trade',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'poloniex': {
        const raw = (await finGet('poloniex', '/markets/ticker24h', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj[];
        const rows = (Array.isArray(raw) ? raw : []).slice(0, 400);
        drafts = rows.map((r) => {
          const sym = String(r.symbol ?? '');
          const [base = sym, quote = 'USDT'] = sym.split('_');
          const last = toFiniteNumber(r.close);
          const chg = toFiniteNumber(r.dailyChange) * 100;
          const amount = toFiniteNumber(r.amount);
          const inst = makeFinInst('poloniex', `${base}/${quote}`, sym, `${base} / ${quote} (Poloniex)`, quote);
          return {
            sourceId: 'poloniex',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: sym,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: last,
            priceChangePercent: chg,
            rawQuoteVolume: amount,
            volumeType: 'quote_trade',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'cryptocom': {
        const raw = (await finGet('cryptocom', '/public/get-tickers', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj;
        const rows = (((raw.result as RawObj)?.data as RawObj[]) ?? []).slice(0, 400);
        drafts = rows.map((r) => {
          const id = String(r.i ?? '');
          const [base = id, quote = 'USD'] = id.split('_');
          const last = toFiniteNumber(r.a);
          const chg = toFiniteNumber(r.c) * 100;
          const vv = toFiniteNumber(r.vv);
          const inst = makeFinInst('cryptocom', `${base}/${quote}`, id, `${base} / ${quote} (Crypto.com)`, quote);
          return {
            sourceId: 'cryptocom',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: id,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: last,
            priceChangePercent: chg,
            rawQuoteVolume: vv,
            directVolumeUsd: vv > 0 ? vv : undefined,
            volumeType: 'quote_trade',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'bitfinex': {
        const raw = (await finGet('bitfinex', '/tickers?symbols=ALL', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as unknown[][];
        const rows = (Array.isArray(raw) ? raw : []).filter((row) => Array.isArray(row) && String(row[0] ?? '').startsWith('t')).slice(0, 350);
        drafts = rows.map((row) => {
          const native = String(row[0]);
          const body = native.slice(1);
          const base = body.includes(':') ? body.split(':')[0]! : body.slice(0, -3);
          const quote = body.includes(':') ? body.split(':')[1]! : body.slice(-3);
          const chgRel = toFiniteNumber(row[6]) * 100;
          const last = toFiniteNumber(row[7]);
          const baseVol = toFiniteNumber(row[8]);
          const quoteVol = last > 0 && baseVol > 0 ? last * baseVol : 0;
          const inst = makeFinInst('bitfinex', `${base}/${quote}`, native, `${base} / ${quote} (Bitfinex)`, quote);
          return {
            sourceId: 'bitfinex',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: native,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: last,
            priceChangePercent: chgRel,
            rawQuoteVolume: quoteVol,
            volumeType: 'quote_trade',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'kraken': {
        const raw = (await finGet('kraken', '/AssetPairs', { ttlMs: SNAPSHOT_TTL_MS * 5, timeoutMs })) as RawObj;
        const result = (raw.result as Record<string, RawObj>) ?? {};
        drafts = Object.entries(result).slice(0, 300).map(([pairKey, r]) => {
          const wsname = String(r.wsname ?? pairKey);
          const [base = wsname, quote = 'USD'] = wsname.includes('/') ? wsname.split('/') : [wsname, 'USD'];
          const inst = makeFinInst('kraken', wsname, pairKey, `${wsname} (Kraken Spot)`, quote);
          return {
            sourceId: 'kraken',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: pairKey,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: 0,
            priceChangePercent: 0,
            rawQuoteVolume: 0,
            volumeType: 'none', // endpoint AssetPairs tidak menyediakan volume 24h
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'coinbase': {
        const raw = (await finGet('coinbase', '/products', { ttlMs: SNAPSHOT_TTL_MS * 5, timeoutMs })) as RawObj[];
        const rows = (Array.isArray(raw) ? raw : []).filter((r) => r.status === 'online').slice(0, 300);
        drafts = rows.map((r) => {
          const id = String(r.id ?? '');
          const base = String(r.base_currency ?? id.split('-')[0] ?? id);
          const quote = String(r.quote_currency ?? id.split('-')[1] ?? 'USD');
          const inst = makeFinInst('coinbase', `${base}/${quote}`, id, `${base} / ${quote} (Coinbase)`, quote);
          return {
            sourceId: 'coinbase',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: id,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: 0,
            priceChangePercent: 0,
            rawQuoteVolume: 0,
            volumeType: 'none', // endpoint /products tidak menyediakan volume 24h
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'geckoterminal': {
        const raw = (await finGet('geckoterminal', '/networks/eth/trending_pools?page=1', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj;
        const rows = ((raw.data as RawObj[]) ?? []).slice(0, 60);
        drafts = rows.map((r): RawListingDraft => {
          const attrs = (r.attributes as RawObj) ?? {};
          const addr = String(attrs.address ?? '');
          const name = String(attrs.name ?? addr.slice(0, 10));
          const [base = name, quote = 'USD'] = name.includes('/') ? name.split('/').map((s) => s.trim()) : [name, 'USD'];
          const volUsd = toFiniteNumber((attrs.volume_usd as RawObj)?.h24);
          const price = toFiniteNumber(attrs.base_token_price_usd);
          const chg = toFiniteNumber((attrs.price_change_percentage as RawObj)?.h24);
          const inst = makeFinInst('geckoterminal', name, `eth/${addr}`, `${name} (ETH Trending Pool)`, quote, {
            network: 'eth',
            poolAddress: addr,
          });
          return {
            sourceId: 'geckoterminal',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: `eth/${addr}`,
            baseAsset: base,
            quoteAsset: quote,
            name: inst.name,
            market: 'spot',
            lastPrice: price,
            priceChangePercent: chg,
            rawQuoteVolume: volUsd,
            directVolumeUsd: volUsd > 0 ? volUsd : undefined,
            volumeType: volUsd > 0 ? 'quote_trade' : 'none',
            isDexVolume: true,
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        }).filter((d) => Boolean(d.finInstrument?.poolAddress));
        break;
      }
      case 'coinpaprika': {
        const raw = (await finGet('coinpaprika', '/tickers?limit=200', { ttlMs: SNAPSHOT_TTL_MS, timeoutMs })) as RawObj[];
        const rows = (Array.isArray(raw) ? raw : []).slice(0, 200);
        drafts = rows.map((r) => {
          const id = String(r.id ?? '');
          const sym = String(r.symbol ?? id).toUpperCase();
          const name = String(r.name ?? id);
          const usd = ((r.quotes as RawObj)?.USD as RawObj) ?? {};
          const price = toFiniteNumber(usd.price);
          const vol24 = toFiniteNumber(usd.volume_24h);
          const chg = toFiniteNumber(usd.percent_change_24h);
          const inst = makeFinInst('coinpaprika', `${sym}/USD`, id, `${name} (CoinPaprika Harian)`, 'USD', { seriesKind: 'close' });
          return {
            sourceId: 'coinpaprika',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: id,
            baseAsset: sym,
            quoteAsset: 'USD',
            name: inst.name,
            market: 'spot',
            lastPrice: price,
            priceChangePercent: chg,
            rawQuoteVolume: vol24,
            directVolumeUsd: vol24 > 0 ? vol24 : undefined,
            volumeType: vol24 > 0 ? 'quote_trade' : 'none',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        });
        break;
      }
      case 'biquote': {
        const raw = (await finGet('biquote', '/symbols', { ttlMs: SNAPSHOT_TTL_MS * 5, timeoutMs })) as unknown;
        const rows = Array.isArray(raw)
          ? raw
          : ((raw as RawObj)?.symbols as unknown[]) ?? [];
        drafts = rows.slice(0, 200).map((entry): RawListingDraft => {
          const sym = typeof entry === 'string' ? entry : String((entry as RawObj)?.symbol ?? (entry as RawObj)?.name ?? '');
          const desc = typeof entry === 'object' && entry ? String((entry as RawObj)?.description ?? '') : '';
          const inst = makeFinInst('biquote', sym, sym, desc || `${sym} (indikatif biquote)`, 'USD');
          return {
            sourceId: 'biquote',
            sourceLabel: meta.label,
            badge: meta.badge,
            nativeSymbol: sym,
            baseAsset: sym,
            quoteAsset: 'USD',
            name: inst.name,
            market: 'spot',
            lastPrice: 0,
            priceChangePercent: 0,
            rawQuoteVolume: 0,
            // Kejujuran data: tick count biquote TIDAK boleh masuk ranking volume bursa.
            volumeType: 'tick_count',
            timeframes: inst.tfs,
            finInstrument: inst,
          };
        }).filter((d) => d.nativeSymbol.length > 0);
        break;
      }
      case 'bankofcanada': {
        const raw = (await finGet('bankofcanada', '/lists/series/json', { ttlMs: SNAPSHOT_TTL_MS * 5, timeoutMs })) as RawObj;
        const seriesObj = (raw.series as Record<string, RawObj>) ?? {};
        drafts = Object.entries(seriesObj)
          .filter(([k]) => k.startsWith('FX'))
          .slice(0, 60)
          .map(([k, v]) => {
            const label = String(v.label ?? k);
            const inst = makeFinInst('bankofcanada', k, k, `${label} (BoC Valet)`, 'CAD', { seriesKind: 'close' });
            return {
              sourceId: 'bankofcanada',
              sourceLabel: meta.label,
              badge: meta.badge,
              nativeSymbol: k,
              baseAsset: k,
              quoteAsset: 'CAD',
              name: inst.name,
              market: 'spot',
              lastPrice: 0,
              priceChangePercent: 0,
              rawQuoteVolume: 0,
              volumeType: 'none',
              timeframes: inst.tfs,
              finInstrument: inst,
            };
          });
        break;
      }
      default: {
        // Yahoo Finance, DexPaprika, CoinGecko, Frankfurter, fawaz, World Bank
        drafts = makeCuratedDrafts(sourceId);
        return {
          drafts,
          status: baseStatus('no-volume', drafts),
        };
      }
    }

    if (drafts.length === 0) {
      drafts = makeCuratedDrafts(sourceId);
      return {
        drafts,
        status: baseStatus('no-volume', drafts, 'Respons live kosong; memakai daftar kurasi.'),
      };
    }

    const st = baseStatus('ok', drafts);
    if (st.volumeItemCount === 0) st.status = 'no-volume';
    return { drafts, status: st };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal memuat katalog';
    const isTimeout = /timeout|batas waktu/i.test(msg);
    const curated = makeCuratedDrafts(sourceId);
    return {
      drafts: curated,
      status: baseStatus(isTimeout ? 'timeout' : 'error', curated, msg),
    };
  }
}

// =========================================================================
// ORCHESTRATOR PARALEL DENGAN PROGRESSIVE UPDATE + CACHE TTL
// =========================================================================

const CHARTABLE_FIN_IDS: ReadonlyArray<FinSourceId> = FIN_SOURCES
  .filter((s) => s.chartable && s.inPdfReport)
  .map((s) => s.id);

let cachedSnapshot: GlobalMarketSnapshot | null = null;
let inflightSnapshot: Promise<GlobalMarketSnapshot> | null = null;

function buildSnapshot(
  draftsBySource: ReadonlyMap<GlobalSourceId, RawListingDraft[]>,
  statusBySource: ReadonlyMap<GlobalSourceId, GlobalSourceStatus>,
  loading: boolean,
): GlobalMarketSnapshot {
  const allDrafts: RawListingDraft[] = [];
  for (const list of draftsBySource.values()) {
    for (let i = 0; i < list.length; i++) allDrafts.push(list[i]!);
  }
  const items = mergeAndDeduplicateListings(allDrafts);
  const sources = Array.from(statusBySource.values());
  let totalVolumeAssets = 0;
  let totalVolumeUsd = 0;
  for (const item of items) {
    if (item.hasVolume) {
      totalVolumeAssets += 1;
      totalVolumeUsd += item.bestVolumeUsd;
    }
  }
  const okSourceCount = sources.filter((s) => s.status === 'ok').length;
  const timeoutSourceCount = sources.filter((s) => s.status === 'timeout').length;
  const errorSourceCount = sources.filter((s) => s.status === 'error').length;

  return {
    items,
    sources,
    updatedAt: Date.now(),
    totalRawListings: allDrafts.length,
    totalUniqueAssets: items.length,
    totalVolumeAssets,
    totalVolumeUsd,
    okSourceCount,
    timeoutSourceCount,
    errorSourceCount,
    loading,
  };
}

/** Baca snapshot cache secara sinkron (dipakai Vela provider & initial state UI). */
export function getGlobalMarketSnapshotSync(): GlobalMarketSnapshot | null {
  return cachedSnapshot;
}

/** Muat katalog & volume live paralel dari seluruh 21 API publik dengan batas waktu per API. */
export async function loadGlobalMarketIndex(opts: {
  force?: boolean;
  timeoutMs?: number;
  onProgress?: (snap: GlobalMarketSnapshot) => void;
} = {}): Promise<GlobalMarketSnapshot> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!opts.force && cachedSnapshot && Date.now() - cachedSnapshot.updatedAt < SNAPSHOT_TTL_MS) {
    opts.onProgress?.(cachedSnapshot);
    return cachedSnapshot;
  }

  if (inflightSnapshot && !opts.force) {
    return inflightSnapshot;
  }

  const run = (async (): Promise<GlobalMarketSnapshot> => {
    const draftsBySource = new Map<GlobalSourceId, RawListingDraft[]>();
    const statusBySource = new Map<GlobalSourceId, GlobalSourceStatus>();

    // Seed awal sinkron agar UI langsung menampilkan aset sementara katalog live masuk paralel.
    const cachedBinance = getCachedSymbolsSync('all');
    if (cachedBinance.length > 0) {
      draftsBySource.set(
        'binance',
        cachedBinance.map((asset) => ({
          sourceId: 'binance',
          sourceLabel: BINANCE_OVERVIEW_META.label,
          badge: '#EAB354',
          nativeSymbol: asset.symbol,
          baseAsset: asset.baseAsset,
          quoteAsset: asset.quoteAsset,
          name: `${asset.baseAsset} / ${asset.quoteAsset} (Binance ${asset.market === 'futures' ? 'Perp' : 'Spot'})`,
          market: asset.market,
          lastPrice: asset.lastPrice,
          priceChangePercent: asset.priceChangePercent,
          rawQuoteVolume: asset.quoteVolume,
          directVolumeUsd: getAssetUsdVolume(asset) || undefined,
          volumeType: 'quote_trade',
          timeframes: BINANCE_OVERVIEW_META.nativeTimeframes,
          binanceAsset: asset,
        })),
      );
    }
    statusBySource.set('binance', {
      id: 'binance',
      label: BINANCE_OVERVIEW_META.label,
      group: 'exchange',
      status: 'loading',
      itemCount: cachedBinance.length,
      volumeItemCount: 0,
    });
    for (const id of CHARTABLE_FIN_IDS) {
      const meta = FIN_SOURCE_BY_ID[id];
      const curated = makeCuratedDrafts(id);
      draftsBySource.set(id, curated);
      statusBySource.set(id, {
        id,
        label: meta.label,
        group: meta.group,
        status: meta.accessTier === 'downloader' ? 'downloader' : 'loading',
        itemCount: curated.length,
        volumeItemCount: 0,
      });
    }

    if (opts.onProgress) {
      const seedSnap = buildSnapshot(draftsBySource, statusBySource, true);
      cachedSnapshot = seedSnap;
      opts.onProgress(seedSnap);
    }

    const emitThrottled = (() => {
      let lastEmit = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;
      return (immediate = false) => {
        const now = Date.now();
        const doEmit = () => {
          lastEmit = Date.now();
          const snap = buildSnapshot(draftsBySource, statusBySource, true);
          cachedSnapshot = snap;
          opts.onProgress?.(snap);
        };
        if (immediate || now - lastEmit >= 180) {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          doEmit();
        } else if (!timer) {
          timer = setTimeout(() => {
            timer = null;
            doEmit();
          }, 180 - (now - lastEmit));
        }
      };
    })();

    const tasks: Array<Promise<void>> = [
      fetchBinanceDrafts(timeoutMs).then((res) => {
        draftsBySource.set('binance', res.drafts);
        statusBySource.set('binance', res.status);
        emitThrottled(false);
      }),
      ...CHARTABLE_FIN_IDS.map((id) =>
        fetchFinSourceDrafts(id, timeoutMs).then((res) => {
          draftsBySource.set(id, res.drafts);
          statusBySource.set(id, res.status);
          emitThrottled(false);
        }),
      ),
    ];

    await Promise.allSettled(tasks);
    const finalSnap = buildSnapshot(draftsBySource, statusBySource, false);
    cachedSnapshot = finalSnap;
    opts.onProgress?.(finalSnap);
    return finalSnap;
  })();

  inflightSnapshot = run.finally(() => {
    if (inflightSnapshot === run) inflightSnapshot = null;
  });
  return run;
}

/** Patch snapshot global yang ter-cache ketika ticker Binance live masuk. */
export function patchGlobalSnapshotWithBinanceAssets(
  binanceAssets: ReadonlyArray<SymbolAsset>,
): GlobalMarketSnapshot | null {
  if (!cachedSnapshot || binanceAssets.length === 0) return cachedSnapshot;
  const byKey = new Map<string, SymbolAsset>();
  for (const a of binanceAssets) {
    byKey.set(`${a.market}:${a.symbol}`, a);
  }
  let changed = false;
  const nextItems = cachedSnapshot.items.map((item) => {
    const bIdx = item.sources.findIndex((s) => s.sourceId === 'binance');
    if (bIdx < 0) return item;
    const prev = item.sources[bIdx]!;
    const fresh = byKey.get(`${prev.market}:${prev.nativeSymbol}`);
    if (!fresh) return item;
    const freshVol = getAssetUsdVolume(fresh);
    if (fresh.lastPrice === prev.lastPrice && freshVol === prev.volumeUsd) return item;
    changed = true;
    const nextSources = [...item.sources];
    nextSources[bIdx] = {
      ...prev,
      lastPrice: fresh.lastPrice,
      priceChangePercent: fresh.priceChangePercent,
      rawQuoteVolume: fresh.quoteVolume,
      volumeUsd: freshVol > 0 ? freshVol : prev.volumeUsd,
      hasVolume: freshVol > 0 || prev.hasVolume,
      binanceAsset: fresh,
    };
    nextSources.sort(compareListingsByBestVolume);
    const primary = nextSources[0]!;
    return {
      ...item,
      primary,
      sources: nextSources,
      hasVolume: primary.hasVolume,
      bestVolumeUsd: primary.hasVolume ? primary.volumeUsd : 0,
      lastPrice: primary.lastPrice > 0 ? primary.lastPrice : item.lastPrice,
      priceChangePercent: primary.lastPrice > 0 ? primary.priceChangePercent : item.priceChangePercent,
    };
  });
  if (!changed) return cachedSnapshot;
  const nextSnap: GlobalMarketSnapshot = {
    ...cachedSnapshot,
    items: nextItems,
  };
  cachedSnapshot = nextSnap;
  return nextSnap;
}
