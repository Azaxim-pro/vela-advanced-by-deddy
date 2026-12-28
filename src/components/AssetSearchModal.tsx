import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Database,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Star,
  TrendingUp,
  X,
} from 'lucide-react';
import { PanelLoadVeil, usePanelBoot } from './PanelLoadVeil';
import {
  ASSET_CATEGORIES,
  type AssetCategoryId,
} from '../services/assetCategories';
import {
  formatCompactVolume,
  formatPrice,
  getCachedSymbolsSync,
  prefetchKlines,
  subscribeAllMarketTickers,
  type MarketTickerPatch,
} from '../services/binanceApi';
import {
  computeGlobalVolumeBreakdown,
  getGlobalMarketSnapshotSync,
  loadGlobalMarketIndex,
  patchGlobalSnapshotWithBinanceAssets,
  rankGlobalAssets,
  type GlobalAssetEntry,
  type GlobalAssetKind,
  type GlobalMarketSnapshot,
  type GlobalSourceListing,
} from '../services/globalMarketIndex';
import type { MarketType, SymbolAsset, Timeframe, VolumeType } from '../types/market';
import { validateSearchQuery, validateSymbolAsset } from '../validation/index';
import {
  FIN_SOURCES,
  FIN_SOURCE_BY_ID,
  buildCustomFinInstrument,
  fetchLiveCatalog,
  searchFinInstruments,
  type FinInstrument,
  type FinSourceId,
} from '../services/financialSources';

export type SearchProviderFilter = 'global' | 'binance' | FinSourceId;
export type GlobalScopeFilter = 'all' | 'favorites' | 'with_volume' | 'spot' | 'futures' | 'multi_asset';
/** 'assets' = mode lengkap di Workspace Aset; 'chart' = mode ringkas di Chart. */
export type SearchMode = 'assets' | 'chart';

interface AssetSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentSymbol: string;
  currentMarket: MarketType;
  currentTimeframe: Timeframe;
  initialProvider?: SearchProviderFilter;
  initialQuery?: string;
  searchMode?: SearchMode;
  favoriteAssets: ReadonlyArray<{ symbol: string; market: MarketType }>;
  onToggleFavorite: (symbol: string, market: MarketType) => void | Promise<void>;
  onSelectAsset: (asset: SymbolAsset) => void;
  onSelectFinInstrument?: (inst: FinInstrument) => void;
}

const CHARTABLE_FIN_SOURCES = FIN_SOURCES.filter((s) => s.chartable && s.inPdfReport);

const VOLUME_LABEL: Record<VolumeType, string> = {
  base_trade: 'Vol: Trade',
  quote_trade: 'Vol: Quote',
  tick_count: 'Tick (tanpa vol)',
  none: 'Tanpa vol',
};

const KIND_LABEL: Record<GlobalAssetKind, string> = {
  spot: 'Spot',
  futures: 'Perp',
  dex: 'DEX',
  fx: 'FX',
  stock: 'Saham',
  macro: 'Makro',
  downloader: 'Lokal',
};

const DEFAULT_GLOBAL_LIMIT = 60;
const QUERY_GLOBAL_LIMIT = 400;

function formatListingVolume(listing: GlobalSourceListing): string {
  if (listing.hasVolume && listing.volumeUsd > 0) {
    return formatCompactVolume(listing.volumeUsd);
  }
  if (listing.volumeType === 'tick_count') return 'Tick';
  return '–';
}

export const AssetSearchModal: React.FC<AssetSearchModalProps> = ({
  isOpen,
  onClose,
  currentSymbol,
  currentMarket,
  currentTimeframe,
  initialProvider = 'global',
  initialQuery = '',
  searchMode = 'assets',
  favoriteAssets,
  onToggleFavorite,
  onSelectAsset,
  onSelectFinInstrument,
}) => {
  const isChartMode = searchMode === 'chart';
  const [providerFilter, setProviderFilter] = useState<SearchProviderFilter>(initialProvider);
  const [scope, setScope] = useState<GlobalScopeFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<AssetCategoryId>('ALL');
  const [query, setQuery] = useState(initialQuery);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Global multi-API index state
  const [snapshot, setSnapshot] = useState<GlobalMarketSnapshot | null>(() =>
    getGlobalMarketSnapshotSync(),
  );
  const [globalRefreshing, setGlobalRefreshing] = useState(false);

  // Individual provider catalog state
  const [customSymbolInput, setCustomSymbolInput] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [finItems, setFinItems] = useState<FinInstrument[]>([]);
  const [finLoading, setFinLoading] = useState(false);
  const [finLive, setFinLive] = useState(false);
  const [finError, setFinError] = useState<string | null>(null);
  const [showCoverageDetail, setShowCoverageDetail] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const binanceMapRef = useRef<Map<string, SymbolAsset>>(new Map());

  useEffect(() => {
    if (!isOpen) return;
    setProviderFilter(initialProvider);
    setScope('all');
    setCategoryFilter('ALL');
    setQuery(initialQuery);
    setExpandedKey(null);
    setCustomSymbolInput('');
    setCustomError(null);
    setSelectionError(null);
    setSelectedIndex(0);
    if (window.matchMedia('(pointer: fine)').matches) {
      setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 20);
    }
  }, [isOpen, initialProvider, initialQuery]);

  // Load merged global index across ALL 21 APIs in parallel with per-API timeouts
  const refreshGlobalIndex = useCallback(async (force = false) => {
    setGlobalRefreshing(true);
    try {
      const snap = await loadGlobalMarketIndex({
        force,
        timeoutMs: 5_000,
        onProgress: (nextSnap) => setSnapshot(nextSnap),
      });
      setSnapshot(snap);
    } finally {
      setGlobalRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (providerFilter === 'global' || providerFilter === 'binance') {
      void refreshGlobalIndex(false);
    }
  }, [isOpen, providerFilter, refreshGlobalIndex]);

  // Live Binance ticker patch into the global index (without blocking or locking to Binance!)
  useEffect(() => {
    if (!isOpen) return;
    const cached = getCachedSymbolsSync('all');
    for (const a of cached) binanceMapRef.current.set(`${a.market}:${a.symbol}`, a);

    const unsub = subscribeAllMarketTickers((patches: MarketTickerPatch[]) => {
      if (patches.length === 0) return;
      const mutated: SymbolAsset[] = [];
      for (const p of patches) {
        const key = `${p.market}:${p.symbol}`;
        const prev = binanceMapRef.current.get(key);
        if (!prev) continue;
        const next: SymbolAsset = {
          ...prev,
          lastPrice: p.lastPrice,
          priceChangePercent: p.priceChangePercent,
          highPrice: p.highPrice,
          lowPrice: p.lowPrice,
          volume: p.volume,
          quoteVolume: p.quoteVolume,
        };
        binanceMapRef.current.set(key, next);
        mutated.push(next);
      }
      if (mutated.length > 0) {
        const patched = patchGlobalSnapshotWithBinanceAssets(mutated);
        if (patched) setSnapshot(patched);
      }
    });
    return () => unsub();
  }, [isOpen]);

  // Individual non-Binance provider live catalog loader
  const loadFinProviderCatalog = useCallback(async (sourceId: FinSourceId, force = false) => {
    setFinLoading(true);
    setFinError(null);
    try {
      const res = await fetchLiveCatalog(sourceId, { force });
      setFinItems(res.items);
      setFinLive(res.live);
      setFinError(res.error ?? null);
    } catch (err) {
      setFinItems(searchFinInstruments('', 200, sourceId));
      setFinLive(false);
      setFinError(err instanceof Error ? err.message : 'Gagal memuat katalog live');
    } finally {
      setFinLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || providerFilter === 'global' || providerFilter === 'binance') return;
    void loadFinProviderCatalog(providerFilter, false);
  }, [isOpen, providerFilter, loadFinProviderCatalog]);

  const favoriteKeySet = useMemo(() => {
    const s = new Set<string>();
    for (const f of favoriteAssets) {
      s.add(`${f.symbol.trim().toUpperCase()}_${f.market}`);
    }
    return s;
  }, [favoriteAssets]);

  const queryValidation = useMemo(() => validateSearchQuery(query), [query]);
  const hasQuery = query.trim().length > 0;

  const isGlobalView = providerFilter === 'global' || providerFilter === 'binance';

  const sourceFilteredItems = useMemo<GlobalAssetEntry[]>(() => {
    const items = snapshot?.items ?? [];
    if (providerFilter === 'binance') {
      return items.filter((item) => item.sources.some((s) => s.sourceId === 'binance'));
    }
    return items;
  }, [snapshot, providerFilter]);

  const scopeFilteredItems = useMemo<GlobalAssetEntry[]>(() => {
    return sourceFilteredItems.filter((item) => {
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (scope === 'favorites') {
        const bSrc = item.sources.find((s) => s.sourceId === 'binance');
        if (!bSrc) return false;
        return favoriteKeySet.has(`${bSrc.nativeSymbol.toUpperCase()}_${bSrc.market}`);
      }
      if (scope === 'with_volume') return item.hasVolume;
      if (scope === 'spot') return item.kind === 'spot' || item.kind === 'dex';
      if (scope === 'futures') return item.kind === 'futures';
      if (scope === 'multi_asset') return item.kind === 'fx' || item.kind === 'stock' || item.kind === 'macro' || item.kind === 'downloader';
      return true;
    });
  }, [sourceFilteredItems, scope, categoryFilter, favoriteKeySet]);

  const rankedGlobalRows = useMemo(() => {
    if (!queryValidation.ok) return [];
    const limit = hasQuery ? QUERY_GLOBAL_LIMIT : (scope === 'favorites' ? 200 : DEFAULT_GLOBAL_LIMIT);
    return rankGlobalAssets(scopeFilteredItems, queryValidation.value, limit);
  }, [scopeFilteredItems, queryValidation, hasQuery, scope]);

  const firstNoVolumeIndex = useMemo(
    () => rankedGlobalRows.findIndex((r) => !r.hasVolume),
    [rankedGlobalRows],
  );

  const globalBreakdown = useMemo(
    () => computeGlobalVolumeBreakdown(sourceFilteredItems),
    [sourceFilteredItems],
  );

  useEffect(() => {
    setSelectedIndex(0);
    setExpandedKey(null);
  }, [query, scope, categoryFilter, providerFilter]);

  const activateListing = useCallback(
    (listing: GlobalSourceListing) => {
      setSelectionError(null);
      if (listing.sourceId === 'binance' && listing.binanceAsset) {
        const chosen = listing.binanceAsset;
        if (chosen.lastPrice <= 0) {
          onSelectAsset({ ...chosen, lastPrice: 0.01 });
          onClose();
          return;
        }
        const valid = validateSymbolAsset(chosen);
        if (!valid.ok) {
          setSelectionError(valid.error);
          return;
        }
        onSelectAsset(valid.value);
        onClose();
        return;
      }
      if (listing.finInstrument) {
        onSelectFinInstrument?.(listing.finInstrument);
        onClose();
      }
    },
    [onSelectAsset, onSelectFinInstrument, onClose],
  );

  const handleOpenCustomSymbol = (e: React.FormEvent) => {
    e.preventDefault();
    if (providerFilter === 'global' || providerFilter === 'binance') return;
    const inst = buildCustomFinInstrument(providerFilter, customSymbolInput);
    if (!inst) {
      const meta = FIN_SOURCE_BY_ID[providerFilter];
      setCustomError(`Format simbol tidak valid. Contoh: ${meta?.symbolHint ?? 'BTCUSDT'}`);
      return;
    }
    setCustomError(null);
    onSelectFinInstrument?.(inst);
    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (isGlobalView && e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) =>
          Math.min(Math.max(0, rankedGlobalRows.length - 1), prev + 1),
        );
      } else if (isGlobalView && e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => Math.max(0, prev - 1));
      } else if (isGlobalView && e.key === 'Enter' && rankedGlobalRows[selectedIndex]) {
        e.preventDefault();
        const chosen = rankedGlobalRows[selectedIndex]!;
        const preferred =
          providerFilter === 'binance'
            ? chosen.sources.find((s) => s.sourceId === 'binance') ?? chosen.primary
            : chosen.primary;
        activateListing(preferred);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isGlobalView, rankedGlobalRows, selectedIndex, providerFilter, activateListing, onClose]);

  if (!isOpen) return null;

  const panelBooting = usePanelBoot(380);
  const totalSourcesCount = snapshot?.sources.length ?? 21;
  const okSources = snapshot?.okSourceCount ?? 0;
  const timeoutSources = snapshot?.timeoutSourceCount ?? 0;
  const errorSources = snapshot?.errorSourceCount ?? 0;

  const scopeButtons: ReadonlyArray<{ id: GlobalScopeFilter; label: string }> = [
    { id: 'all', label: 'Semua' },
    { id: 'with_volume', label: 'Ber-volume' },
    { id: 'spot', label: 'Spot & DEX' },
    { id: 'futures', label: 'Perp' },
    { id: 'multi_asset', label: 'FX / Saham / Makro' },
    { id: 'favorites', label: `Favorit (${favoriteAssets.length})` },
  ];

  return (
    <div
      className="pm-feature-screen-shell pm-asset-search-shell fixed inset-0 z-50 flex items-start justify-center bg-[#0B0B0D]/82 pt-3 sm:pt-7 px-2 sm:px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pm-feature-screen-panel pm-asset-search-panel animate-modal-in w-full max-w-4xl bg-[#121215] border border-white/[0.1] rounded-xl shadow-2xl overflow-hidden flex flex-col h-[92%]">
        <PanelLoadVeil show={panelBooting} label="Memuat pencarian global 21 API" />

        {/* Search Input Header */}
        <div className="px-3.5 sm:px-4 py-3 border-b border-white/[0.08] flex items-center gap-2.5 shrink-0">
          <Search className="w-4 h-4 text-[#EAB354] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              providerFilter === 'global'
                ? 'Cari global 21 API: BTC, ETH, SOL, XAUUSD, EUR/USD, AAPL, CPI…'
                : `Cari aset di ${providerFilter === 'binance' ? 'Binance' : FIN_SOURCE_BY_ID[providerFilter]?.label ?? providerFilter}…`
            }
            className="w-full bg-transparent text-base text-[#F2F0EB] placeholder:text-stone-500 focus:outline-none"
          />
          {hasQuery && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="min-h-[38px] px-3 text-xs font-medium rounded-lg bg-white/[0.06] text-stone-200 hover:bg-white/[0.12] transition-colors shrink-0"
            >
              Reset
            </button>
          )}
          {isGlobalView && (
            <button
              type="button"
              onClick={() => void refreshGlobalIndex(true)}
              disabled={globalRefreshing}
              title="Muat ulang katalog dan volume dari seluruh 21 API"
              aria-label="Muat ulang semua API"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-[#0B0B0D] border border-white/[0.08] text-stone-300 hover:text-[#F5C970] hover:bg-white/[0.06] transition-colors shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${globalRefreshing ? 'animate-spin text-[#EAB354]' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pencarian aset"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-stone-400 hover:text-[#F2F0EB] hover:bg-white/[0.08] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Provider Selector Bar — Default Global (Semua 21 API), diikuti filter per API */}
        <div className="px-3 sm:px-4 py-2 border-b border-white/[0.06] bg-[#0B0B0D]/90 flex items-center gap-1.5 overflow-x-auto pm-no-scrollbar shrink-0">
          <button
            type="button"
            onClick={() => setProviderFilter('global')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap border transition-colors shrink-0 flex items-center gap-1.5 ${
              providerFilter === 'global'
                ? 'bg-[#D99B38]/20 border-[#EAB354]/50 text-[#F5C970]'
                : 'bg-[#121215] border-white/[0.07] text-stone-300 hover:text-[#F2F0EB] hover:bg-white/[0.06]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>Semua API (21)</span>
          </button>
          <button
            type="button"
            onClick={() => setProviderFilter('binance')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors shrink-0 ${
              providerFilter === 'binance'
                ? 'bg-[#D99B38]/20 border-[#EAB354]/50 text-[#F5C970]'
                : 'bg-[#121215] border-white/[0.07] text-stone-400 hover:text-[#F2F0EB] hover:bg-white/[0.06]'
            }`}
          >
            Binance
          </button>
          {CHARTABLE_FIN_SOURCES.map((src) => {
            const active = providerFilter === src.id;
            return (
              <button
                key={src.id}
                type="button"
                onClick={() => setProviderFilter(src.id)}
                className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors shrink-0 flex items-center gap-1.5 ${
                  active
                    ? 'bg-[#D99B38]/20 border-[#EAB354]/50 text-[#F5C970]'
                    : 'bg-[#121215] border-white/[0.07] text-stone-400 hover:text-[#F2F0EB] hover:bg-white/[0.06]'
                }`}
                title={`${src.label} · ${src.accessLabel}`}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: src.badge }}
                  aria-hidden="true"
                />
                <span>{src.label}</span>
              </button>
            );
          })}
        </div>

        {/* GLOBAL MERGED MULTI-API VIEW */}
        {isGlobalView ? (
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Compact Coverage & Ranking Summary Strip (zero-pill, dot separators) */}
            <div className="px-3.5 sm:px-4 py-2 border-b border-white/[0.06] bg-[#0F0F12] flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
              <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-stone-400">
                <span className="font-semibold text-[#F5C970] inline-flex items-center gap-1">
                  <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                  <span>{providerFilter === 'binance' ? 'Filter Binance' : 'Pencarian Global'}</span>
                </span>
                <span className="text-stone-600">·</span>
                <span className="font-mono tabular-nums text-stone-300">
                  {okSources}/{totalSourcesCount} API ber-volume
                </span>
                <span className="text-stone-600">·</span>
                <span className="font-mono tabular-nums text-stone-300">
                  {globalBreakdown.totalCount.toLocaleString('id-ID')} aset unik
                </span>
                <span className="text-stone-600">·</span>
                <span className="font-mono tabular-nums text-[#22C58B]">
                  {globalBreakdown.totalVolumeCount.toLocaleString('id-ID')} ber-volume
                </span>
                {(timeoutSources > 0 || errorSources > 0) && (
                  <>
                    <span className="text-stone-600">·</span>
                    <span className="font-mono tabular-nums text-[#EAB354]">
                      {timeoutSources + errorSources} dilewati/timeout
                    </span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowCoverageDetail((v) => !v)}
                className="text-[11px] font-medium text-stone-300 hover:text-[#F5C970] inline-flex items-center gap-1 shrink-0"
              >
                <span>Status API</span>
                {showCoverageDetail ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {showCoverageDetail && snapshot && (
              <div className="px-3.5 sm:px-4 py-2.5 border-b border-white/[0.06] bg-[#0B0B0D] grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px] max-h-36 overflow-y-auto shrink-0">
                {snapshot.sources.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded border border-white/[0.05] bg-[#121215]"
                  >
                    <span className="truncate text-stone-300">{s.label}</span>
                    <span
                      className={`font-mono tabular-nums shrink-0 ${
                        s.status === 'ok'
                          ? 'text-[#22C58B]'
                          : s.status === 'loading'
                            ? 'text-[#EAB354]'
                            : s.status === 'no-volume' || s.status === 'downloader'
                              ? 'text-stone-500'
                              : 'text-[#E5484D]'
                      }`}
                      title={s.error}
                    >
                      {s.status === 'ok'
                        ? `${s.volumeItemCount}`
                        : s.status === 'loading'
                          ? '…'
                          : s.status === 'timeout'
                            ? 'TO'
                            : s.status === 'downloader'
                              ? 'CLI'
                              : s.status === 'no-volume'
                                ? '0 vol'
                                : 'Err'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Scope & Category Controls */}
            <div className="px-3 sm:px-4 py-2 border-b border-white/[0.06] bg-[#0F0F12]/70 space-y-1.5 shrink-0">
              <div className="flex items-center gap-1.5 overflow-x-auto pm-no-scrollbar">
                {scopeButtons.map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setScope(btn.id)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors shrink-0 ${
                      scope === btn.id
                        ? 'bg-white/[0.12] border-white/[0.2] text-[#F2F0EB]'
                        : 'bg-[#0B0B0D]/70 border-white/[0.06] text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
              {!isChartMode && (
                <div className="flex items-center gap-1.5 overflow-x-auto pm-no-scrollbar">
                  {ASSET_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategoryFilter(cat.id)}
                      className={`min-h-[30px] px-2 rounded text-[11px] font-medium whitespace-nowrap transition-colors shrink-0 ${
                        categoryFilter === cat.id
                          ? 'bg-[#D99B38]/18 text-[#F5C970]'
                          : 'text-stone-400 hover:text-stone-200 hover:bg-white/[0.05]'
                      }`}
                    >
                      {cat.shortLabel}
                    </button>
                  ))}
                </div>
              )}
              <div className="text-[10px] text-stone-500 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Urutan: skor relevansi → volume 24h tertinggi (USD) → aset tanpa volume paling terakhir · 1 baris per aset (sumber volume terbaik)
                </span>
                <span className="font-mono tabular-nums text-stone-400">
                  Total vol gabungan: {formatCompactVolume(globalBreakdown.totalVolumeUsd)}
                </span>
              </div>
            </div>

            {selectionError && (
              <div className="px-4 py-2 text-xs text-[#E5484D] bg-[#E5484D]/10 border-b border-[#E5484D]/25 shrink-0">
                {selectionError}
              </div>
            )}

            {/* Column Header */}
            <div className="grid grid-cols-12 px-3.5 sm:px-4 py-2 text-[11px] font-medium text-stone-400 border-b border-white/[0.06] bg-[#0F0F12] shrink-0">
              <div className="col-span-6 sm:col-span-5">Aset / Sumber Terbaik</div>
              <div className="col-span-3 sm:col-span-3 text-right">Harga</div>
              <div className="col-span-3 sm:col-span-2 text-right">24h %</div>
              <div className="hidden sm:block sm:col-span-2 text-right">Vol 24h (USD)</div>
            </div>

            {/* Ranked Results List */}
            <div className="overflow-y-auto flex-1 divide-y divide-white/[0.04]" data-search-results>
              {!queryValidation.ok ? (
                <div className="p-8 text-center text-sm text-[#EAB354]">
                  {queryValidation.error}
                </div>
              ) : globalRefreshing && rankedGlobalRows.length === 0 ? (
                <div className="p-4 space-y-2">
                  {Array.from({ length: 8 }).map((_, idx) => (
                    <div key={idx} className="h-12 rounded bg-white/[0.03] animate-pulse" />
                  ))}
                </div>
              ) : rankedGlobalRows.length === 0 ? (
                <div className="p-10 text-center text-sm text-stone-400 space-y-1.5">
                  <div>
                    {hasQuery
                      ? `Tidak ada aset global yang cocok dengan "${query}".`
                      : 'Belum ada aset pada filter yang dipilih.'}
                  </div>
                  <div className="text-xs text-stone-500">
                    Pilih penyedia tertentu di bar atas untuk input simbol kustom.
                  </div>
                </div>
              ) : (
                rankedGlobalRows.map((item, idx) => {
                  const preferred =
                    providerFilter === 'binance'
                      ? item.sources.find((s) => s.sourceId === 'binance') ?? item.primary
                      : item.primary;
                  const isSelected = idx === selectedIndex;
                  const isCurrent =
                    preferred.sourceId === 'binance'
                      ? preferred.nativeSymbol === currentSymbol && preferred.market === currentMarket
                      : item.displaySymbol === currentSymbol;
                  const binanceSource = item.sources.find((s) => s.sourceId === 'binance');
                  const isFavorite = binanceSource
                    ? favoriteKeySet.has(`${binanceSource.nativeSymbol.toUpperCase()}_${binanceSource.market}`)
                    : false;
                  const isUp = item.priceChangePercent >= 0;
                  const hasAlternates = item.sources.length > 1;
                  const isExpanded = expandedKey === item.canonicalKey;
                  const showNoVolumeHeader = !hasQuery && idx === firstNoVolumeIndex && firstNoVolumeIndex > 0;

                  return (
                    <React.Fragment key={item.canonicalKey}>
                      {showNoVolumeHeader && (
                        <div className="px-4 py-1.5 bg-[#0B0B0D] text-[11px] font-medium text-stone-500 border-y border-white/[0.06]">
                          Aset tanpa data volume transaksi (referensi, makro, katalog, &amp; tick indikatif)
                        </div>
                      )}
                      <div
                        className={`transition-colors ${
                          isSelected
                            ? 'bg-white/[0.06]'
                            : isCurrent
                              ? 'bg-[#D99B38]/[0.09]'
                              : 'hover:bg-white/[0.04]'
                        }`}
                        onMouseEnter={() => {
                          setSelectedIndex(idx);
                          if (preferred.sourceId === 'binance') {
                            prefetchKlines(preferred.nativeSymbol, currentTimeframe, preferred.market, 600);
                          }
                        }}
                      >
                        <div className="w-full min-h-[56px] grid grid-cols-12 items-center px-3 sm:px-4 py-2 gap-1">
                          <div className="col-span-6 sm:col-span-5 min-w-0 flex items-center gap-1.5 sm:gap-2">
                            {binanceSource && !isChartMode && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void onToggleFavorite(binanceSource.nativeSymbol, binanceSource.market);
                                }}
                                aria-label={isFavorite ? `Hapus ${item.displaySymbol} dari favorit` : `Tambah ${item.displaySymbol} ke favorit`}
                                className={`min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg transition-colors shrink-0 ${
                                  isFavorite
                                    ? 'text-[#EAB354] bg-[#D99B38]/15'
                                    : 'text-stone-500 hover:text-[#EAB354] hover:bg-white/[0.06]'
                                }`}
                              >
                                <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-[#EAB354]' : ''}`} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => activateListing(preferred)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: preferred.badge }}
                                  aria-hidden="true"
                                />
                                <span className="text-sm font-semibold text-[#F2F0EB] truncate">
                                  {item.displaySymbol}
                                </span>
                                <span
                                  className={`text-[10px] font-mono shrink-0 ${
                                    item.kind === 'futures'
                                      ? 'text-[#EAB354]'
                                      : item.kind === 'dex'
                                        ? 'text-cyan-400'
                                        : 'text-stone-400'
                                  }`}
                                >
                                  {KIND_LABEL[item.kind]}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11px] text-stone-400 truncate">
                                {preferred.sourceLabel}
                                {preferred.isDexVolume ? ' · Pool DEX' : ''}
                                {!item.hasVolume ? (preferred.volumeType === 'tick_count' ? ' · Tick' : ' · Tanpa vol') : ''}
                                <span className="sm:hidden">
                                  {' · '}
                                  {item.hasVolume ? formatCompactVolume(item.bestVolumeUsd) : '–'}
                                </span>
                              </div>
                            </button>
                            {hasAlternates && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedKey(isExpanded ? null : item.canonicalKey);
                                }}
                                title="Lihat dan pilih venue/API lain untuk aset ini"
                                className="min-h-[28px] px-2 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-mono text-stone-300 shrink-0"
                              >
                                +{item.sources.length - 1}
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => activateListing(preferred)}
                            className="col-span-6 sm:col-span-7 grid grid-cols-6 sm:grid-cols-7 items-center text-right"
                          >
                            <div className="col-span-3 font-mono tabular-nums text-xs text-[#F2F0EB]">
                              {item.lastPrice > 0 ? formatPrice(item.lastPrice, item.pricePrecision) : '–'}
                            </div>
                            <div
                              className={`col-span-3 sm:col-span-2 font-mono tabular-nums text-xs ${
                                item.lastPrice > 0
                                  ? isUp
                                    ? 'text-[#22C58B]'
                                    : 'text-[#E5484D]'
                                  : 'text-stone-500'
                              }`}
                            >
                              {item.lastPrice > 0
                                ? `${isUp ? '+' : ''}${item.priceChangePercent.toFixed(2)}%`
                                : '–'}
                            </div>
                            <div
                              className={`hidden sm:block sm:col-span-2 font-mono tabular-nums text-[11px] ${
                                item.hasVolume ? 'text-stone-200' : 'text-stone-500'
                              }`}
                            >
                              {formatListingVolume(preferred)}
                            </div>
                          </button>
                        </div>

                        {/* Expandable Alternate API Sources for this Deduplicated Asset */}
                        {isExpanded && hasAlternates && (
                          <div className="px-4 pb-2.5 pt-1 bg-[#0B0B0D]/80 border-t border-white/[0.04] flex flex-wrap gap-1.5">
                            {item.sources.map((src) => (
                              <button
                                key={`${src.sourceId}:${src.nativeSymbol}`}
                                type="button"
                                onClick={() => activateListing(src)}
                                className="min-h-[32px] px-2.5 rounded-lg bg-[#121215] border border-white/[0.08] hover:border-[#EAB354]/45 text-[11px] flex items-center gap-2 transition-colors"
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: src.badge }}
                                  aria-hidden="true"
                                />
                                <span className="font-semibold text-[#F2F0EB]">{src.sourceLabel}</span>
                                <span className="font-mono text-stone-500">{src.nativeSymbol}</span>
                                <span className="font-mono tabular-nums text-[#F5C970]">
                                  {formatListingVolume(src)}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </React.Fragment>
                  );
                })
              )}
            </div>
          </div>
        ) : (() => {
          /* INDIVIDUAL API PROVIDER VIEW (live catalog + custom symbol input) */
          const activeMeta = FIN_SOURCE_BY_ID[providerFilter];
          const qLower = query.trim().toLowerCase();
          const filteredFin = finItems.filter(
            (item) => !qLower || item.searchLower.includes(qLower),
          );

          return (
            <div className="flex-1 min-h-0 flex flex-col">
              <div className="px-3 sm:px-4 py-2.5 border-b border-white/[0.06] bg-[#0F0F12] space-y-2 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold text-[#F2F0EB]">{activeMeta.label}</span>
                    <span className="text-stone-600">·</span>
                    <span className="text-[#EAB354] font-medium">{activeMeta.accessLabel}</span>
                    <span className="text-stone-600">·</span>
                    <span className="font-mono text-stone-400">{VOLUME_LABEL[activeMeta.volumeType]}</span>
                    <span className="text-stone-600">·</span>
                    <span className="font-mono text-stone-400">{activeMeta.nativeTimeframes.length} TF native</span>
                  </div>
                  {activeMeta.hasLiveCatalog && (
                    <button
                      type="button"
                      onClick={() => void loadFinProviderCatalog(activeMeta.id, true)}
                      disabled={finLoading}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/[0.1] text-[11px] font-semibold text-stone-200 hover:bg-white/[0.07] flex items-center gap-1.5 shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${finLoading ? 'animate-spin text-[#EAB354]' : ''}`} />
                      <span>{finLive ? 'Katalog Live' : 'Muat Ulang'}</span>
                    </button>
                  )}
                </div>

                <p className="text-[11px] text-stone-400 leading-relaxed">{activeMeta.caveat}</p>

                {activeMeta.accessTier !== 'downloader' && (
                  <form onSubmit={handleOpenCustomSymbol} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={customSymbolInput}
                      onChange={(e) => {
                        setCustomSymbolInput(e.target.value);
                        if (customError) setCustomError(null);
                      }}
                      placeholder={`Input simbol kustom: ${activeMeta.symbolHint}`}
                      className="flex-1 min-w-0 min-h-[38px] px-3 rounded-lg bg-[#0B0B0D] border border-white/[0.1] text-sm text-[#F2F0EB] placeholder:text-stone-500 font-mono focus:outline-none focus:border-[#EAB354]/50"
                    />
                    <button
                      type="submit"
                      className="min-h-[38px] px-3.5 rounded-lg bg-[#EAB354] text-[#0B0B0D] text-xs font-bold hover:brightness-105 flex items-center gap-1.5 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Buka Simbol</span>
                    </button>
                  </form>
                )}

                {customError && <p className="text-[11px] text-[#E5484D]">{customError}</p>}
                {finError && (
                  <p className="text-[11px] text-[#EAB354] flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5 shrink-0" />
                    <span>{finError}</span>
                  </p>
                )}
              </div>

              <div className="overflow-y-auto flex-1 divide-y divide-white/[0.04]">
                {finLoading && filteredFin.length === 0 ? (
                  <div className="p-4 space-y-2">
                    {Array.from({ length: 7 }).map((_, idx) => (
                      <div key={idx} className="h-12 rounded bg-white/[0.03] animate-pulse" />
                    ))}
                  </div>
                ) : filteredFin.length === 0 ? (
                  <div className="p-10 text-center text-sm text-stone-400">
                    Tidak ada instrumen yang cocok dengan &ldquo;{query}&rdquo;.
                    {activeMeta.accessTier !== 'downloader' && (
                      <span className="block mt-1.5 text-xs text-stone-500">
                        Gunakan input simbol kustom di atas ({activeMeta.symbolHint}).
                      </span>
                    )}
                  </div>
                ) : (
                  filteredFin.map((inst) => (
                    <button
                      key={`${inst.sourceId}:${inst.native}`}
                      type="button"
                      onClick={() => {
                        onSelectFinInstrument?.(inst);
                        onClose();
                      }}
                      className={`w-full min-h-[54px] px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                        currentSymbol === inst.symbol ? 'bg-[#D99B38]/[0.1]' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: activeMeta.badge }}
                            aria-hidden="true"
                          />
                          <span className="text-sm font-semibold text-[#F2F0EB] truncate">
                            {inst.symbol}
                          </span>
                          <span className="text-[11px] font-mono text-stone-500 truncate">
                            {inst.native}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-stone-400 truncate">
                          {inst.name} · {activeMeta.accessLabel}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono text-[11px] text-stone-400 tabular-nums">
                        <div className="text-[#F5C970]">{inst.tfs.length} TF</div>
                        <div className="text-[10px] text-stone-500">
                          {inst.seriesKind === 'close' ? 'Seri Harian/Makro' : VOLUME_LABEL[activeMeta.volumeType]}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};
