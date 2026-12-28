import { useMemo, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { ALL_TIMEFRAMES, getSupportedTimeframes } from '../services/binanceApi';
import { type FinInstrument } from '../services/financialSources';
import { type WatchlistRecord } from '../services/localWorkspaceDb';
import { type LocalUser as User } from '../services/localAuth';
import {
  type CandleColorConfig,
  type MarketType,
  type Timeframe,
} from '../types/market';
import { type IndicatorInstance } from '../indicators/types';
import { getLocalFavorites, type FavoriteAssetTarget } from './terminalHelpers';

export interface AccountWorkspaceStateOptions {
  candleColors: CandleColorConfig;
  symbol: string;
  market: MarketType;
  timeframe: Timeframe;
  pricePrecision: number;
  activeIndicators: IndicatorInstance[];
  finInstrument: FinInstrument | null;
}

export interface AccountWorkspaceState {
  user: User | null;
  setUser: Dispatch<SetStateAction<User | null>>;
  latestUserRef: RefObject<User | null>;
  authLoading: boolean;
  setAuthLoading: Dispatch<SetStateAction<boolean>>;
  syncStatus: 'local' | 'saving' | 'error';
  setSyncStatus: Dispatch<SetStateAction<'local' | 'saving' | 'error'>>;
  syncError: string | null;
  setSyncError: Dispatch<SetStateAction<string | null>>;
  localNotice: string | null;
  setLocalNotice: Dispatch<SetStateAction<string | null>>;
  watchlist: WatchlistRecord[];
  setWatchlist: Dispatch<SetStateAction<WatchlistRecord[]>>;
  latestWatchlistRef: RefObject<WatchlistRecord[]>;
  latestCandleColorsRef: RefObject<CandleColorConfig>;
  localFavorites: FavoriteAssetTarget[];
  setLocalFavoritesState: Dispatch<SetStateAction<FavoriteAssetTarget[]>>;
  latestLocalFavoritesRef: RefObject<FavoriteAssetTarget[]>;
  mergedGuestFavoritesRef: RefObject<string | null>;
  loadingMoreRef: RefObject<boolean>;
  hasMoreHistoryRef: RefObject<boolean>;
  historyAbortRef: RefObject<AbortController | null>;
  historyContextKey: string;
  historyContextKeyRef: RefObject<string>;
  reloadNonce: number;
  setReloadNonce: Dispatch<SetStateAction<number>>;
  prevAssetRef: RefObject<{ symbol: string; market: MarketType }>;
  isHydratingWorkspaceRef: RefObject<boolean>;
  isHydratingIndicatorsRef: RefObject<boolean>;
  hasWorkspaceSnapshotRef: RefObject<boolean>;
  hasIndicatorsSnapshotRef: RefObject<boolean>;
  knownLocalIndicatorSigsRef: RefObject<Map<string, string>>;
  lastPersistedWorkspaceSigRef: RefObject<string | null>;
  lastPersistedIndicatorsSigRef: RefObject<string | null>;
  latestLocalStateRef: RefObject<{
    symbol: string;
    market: MarketType;
    timeframe: Timeframe;
    pricePrecision: number;
    activeIndicators: IndicatorInstance[];
  }>;
  supportedTimeframes: { value: Timeframe; label: string }[];
}

export function useAccountWorkspaceState(
  options: AccountWorkspaceStateOptions
): AccountWorkspaceState {
  const {
    candleColors,
    symbol,
    market,
    timeframe,
    pricePrecision,
    activeIndicators,
    finInstrument,
  } = options;
  // akun lokal & Local Persistence State (non-blocking: chart always mounts immediately)
  const [user, setUser] = useState<User | null>(null);
  const latestUserRef = useRef<User | null>(user);
  latestUserRef.current = user;
  const [authLoading, setAuthLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState<'local' | 'saving' | 'error'>('local');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [watchlist, setWatchlist] = useState<WatchlistRecord[]>([]);
  const latestWatchlistRef = useRef<WatchlistRecord[]>(watchlist);
  latestWatchlistRef.current = watchlist;
  const latestCandleColorsRef = useRef<CandleColorConfig>(candleColors);
  latestCandleColorsRef.current = candleColors;
  const [localFavorites, setLocalFavoritesState] = useState<FavoriteAssetTarget[]>(() =>
    getLocalFavorites()
  );
  const latestLocalFavoritesRef = useRef<FavoriteAssetTarget[]>(localFavorites);
  latestLocalFavoritesRef.current = localFavorites;
  const mergedGuestFavoritesRef = useRef<string | null>(null);

  const loadingMoreRef = useRef(false);
  const hasMoreHistoryRef = useRef(true);
  const historyAbortRef = useRef<AbortController | null>(null);
  const historyContextKey = `${symbol}:${market}:${timeframe}`;
  const historyContextKeyRef = useRef(historyContextKey);
  historyContextKeyRef.current = historyContextKey;
  const [reloadNonce, setReloadNonce] = useState(0);
  const prevAssetRef = useRef<{ symbol: string; market: MarketType }>({
    symbol: 'BTCUSDT',
    market: 'spot',
  });

  // Local persistence coordination refs (prevents echo writes & handles debounced updates)
  const isHydratingWorkspaceRef = useRef(false);
  const isHydratingIndicatorsRef = useRef(false);
  const hasWorkspaceSnapshotRef = useRef(false);
  const hasIndicatorsSnapshotRef = useRef(false);
  const knownLocalIndicatorSigsRef = useRef<Map<string, string>>(new Map());
  const lastPersistedWorkspaceSigRef = useRef<string | null>(null);
  const lastPersistedIndicatorsSigRef = useRef<string | null>(null);
  const latestLocalStateRef = useRef({
    symbol,
    market,
    timeframe,
    pricePrecision,
    activeIndicators,
  });
  latestLocalStateRef.current = {
    symbol,
    market,
    timeframe,
    pricePrecision,
    activeIndicators,
  };

  // sumber non-Binance membatasi timeframe per kemampuan penyedia.
  const supportedTimeframes = useMemo(() => {
    if (finInstrument) {
      const labels = ALL_TIMEFRAMES.filter((item) => finInstrument.tfs.includes(item.value));
      return labels.length > 0 ? labels : getSupportedTimeframes(market);
    }
    return getSupportedTimeframes(market);
  }, [market, finInstrument]);
  return {
    user,
    setUser,
    latestUserRef,
    authLoading,
    setAuthLoading,
    syncStatus,
    setSyncStatus,
    syncError,
    setSyncError,
    localNotice,
    setLocalNotice,
    watchlist,
    setWatchlist,
    latestWatchlistRef,
    latestCandleColorsRef,
    localFavorites,
    setLocalFavoritesState,
    latestLocalFavoritesRef,
    mergedGuestFavoritesRef,
    loadingMoreRef,
    hasMoreHistoryRef,
    historyAbortRef,
    historyContextKey,
    historyContextKeyRef,
    reloadNonce,
    setReloadNonce,
    prevAssetRef,
    isHydratingWorkspaceRef,
    isHydratingIndicatorsRef,
    hasWorkspaceSnapshotRef,
    hasIndicatorsSnapshotRef,
    knownLocalIndicatorSigsRef,
    lastPersistedWorkspaceSigRef,
    lastPersistedIndicatorsSigRef,
    latestLocalStateRef,
    supportedTimeframes,
  };
}
