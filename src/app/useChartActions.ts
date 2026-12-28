import { useCallback } from 'react';
import { ALL_TIMEFRAMES, fetchKlines, prefetchKlines, resetNetworkCooldowns } from '../services/binanceApi';
import { fetchFinCandles } from '../services/financialAdapters';
import { FIN_SOURCE_BY_ID, type FinInstrument } from '../services/financialSources';
import { isSubMinuteTf } from '../services/subMinuteAggregator';
import { type TerminalMarketRef } from '../vela/marketMap';
import { validateSymbolAsset, validateTimeframeForMarket } from '../validation/index';
import {
  INITIAL_BAR_LIMIT,
  resolveTimeframeForMarket,
} from './terminalHelpers';
import type { SymbolAsset, Timeframe } from '../types/market';
import type { useTerminalShellState } from './useTerminalShellState';
import type { useAccountWorkspaceState } from './useAccountWorkspaceState';

type ShellApi = ReturnType<typeof useTerminalShellState>;
type AccountApi = ReturnType<typeof useAccountWorkspaceState>;

export interface ChartActionsDeps {
  shell: ShellApi;
  account: AccountApi;
}

export interface ChartActionsApi {
  handleLoadMoreHistory: () => void;
  handlePrefetchTimeframe: (tf: Timeframe) => void;
  handleRetryChart: () => void;
  handleSelectAsset: (asset: SymbolAsset) => void;
  handleSelectFinInstrument: (inst: FinInstrument) => void;
  handleVelaMarketChange: (ref: TerminalMarketRef) => void;
  handleSelectTimeframe: (tf: Timeframe) => void;
}

function pickDefaultFinTimeframe(inst: FinInstrument, prev: Timeframe): Timeframe {
  if (inst.tfs.includes(prev)) return prev;
  if (inst.tfs.includes('15m')) return '15m';
  if (inst.tfs.includes('1h')) return '1h';
  if (inst.tfs.includes('1d')) return '1d';
  if (inst.tfs.includes('1Y')) return '1Y';
  const finLabels = ALL_TIMEFRAMES.filter((item) => inst.tfs.includes(item.value));
  return finLabels[finLabels.length - 1]?.value ?? '1d';
}

export function useChartActions(deps: ChartActionsDeps): ChartActionsApi {
  const { shell, account } = deps;
  const {
    symbol,
    market,
    timeframe,
    finInstrument,
    candlesRef,
    setCandles,
    setSymbol,
    setMarket,
    setTimeframe,
    setPricePrecision,
    setTickSize,
    setFinInstrument,
    userMutatedWorkspaceRef,
  } = shell;
  const { setReloadNonce, historyAbortRef, hasMoreHistoryRef, loadingMoreRef, historyContextKeyRef } = account;

  const handleLoadMoreHistory = useCallback(() => {
    const currentCandles = candlesRef.current;
    if (
      loadingMoreRef.current ||
      !hasMoreHistoryRef.current ||
      currentCandles.length === 0 ||
      currentCandles.length >= INITIAL_BAR_LIMIT
    ) {
      return;
    }

    const oldestTimeMs = Number(currentCandles[0]!.time) * 1000 - 1;
    const requestContextKey = `${symbol}:${market}:${timeframe}`;

    // Non-Binance backfill (hanya untuk exchange yang mendukung beforeMs)
    if (finInstrument) {
      const meta = FIN_SOURCE_BY_ID[finInstrument.sourceId];
      if (!meta || meta.group !== 'exchange' || isSubMinuteTf(timeframe)) return;
      loadingMoreRef.current = true;
      fetchFinCandles(finInstrument, timeframe, 300, { beforeMs: oldestTimeMs })
        .then((older) => {
          if (historyContextKeyRef.current !== requestContextKey) return;
          if (older.length < 10) hasMoreHistoryRef.current = false;
          if (older.length > 0) {
            setCandles((prev) => {
              if (prev.length === 0) return older.slice(-INITIAL_BAR_LIMIT);
              const firstPrevTime = prev[0]!.time;
              const uniqueOlder = older.filter((c) => c.time < firstPrevTime);
              if (uniqueOlder.length === 0) return prev;
              return [...uniqueOlder, ...prev].slice(0, INITIAL_BAR_LIMIT);
            });
          }
        })
        .catch(() => {
          hasMoreHistoryRef.current = false;
        })
        .finally(() => {
          loadingMoreRef.current = false;
        });
      return;
    }

    // Binance sub-minute (5s-30s) diagregasi lokal dari 1s/aggTrade; lewati request REST interval tidak valid
    if (isSubMinuteTf(timeframe)) return;

    loadingMoreRef.current = true;
    const requestController = new AbortController();
    historyAbortRef.current = requestController;

    fetchKlines(
      symbol,
      timeframe,
      market,
      INITIAL_BAR_LIMIT,
      oldestTimeMs,
      false,
      requestController.signal
    )
      .then((older) => {
        if (
          requestController.signal.aborted ||
          historyContextKeyRef.current !== requestContextKey
        ) return;
        if (older.length < 10) hasMoreHistoryRef.current = false;
        if (older.length > 0) {
          setCandles((prev) => {
            if (prev.length === 0) return older.slice(-INITIAL_BAR_LIMIT);
            const firstPrevTime = prev[0].time;
            const uniqueOlder = older.filter((c) => c.time < firstPrevTime);
            if (uniqueOlder.length === 0) return prev;
            return [...uniqueOlder, ...prev].slice(0, INITIAL_BAR_LIMIT);
          });
        }
      })
      .catch(() => {
        if (requestController.signal.aborted) return;
      })
      .finally(() => {
        if (historyAbortRef.current === requestController) {
          historyAbortRef.current = null;
          loadingMoreRef.current = false;
        }
      });
  }, [symbol, timeframe, market, finInstrument]);

  const handlePrefetchTimeframe = useCallback(
    (tf: Timeframe) => {
      if (finInstrument || isSubMinuteTf(tf)) return;
      prefetchKlines(symbol, tf, market, INITIAL_BAR_LIMIT);
    },
    [symbol, market, finInstrument]
  );

  const handleRetryChart = useCallback(() => {
    resetNetworkCooldowns();
    setReloadNonce((n) => n + 1);
  }, []);

  const handleSelectAsset = useCallback((asset: SymbolAsset) => {
    const res = validateSymbolAsset(asset);
    if (!res.ok) return;
    userMutatedWorkspaceRef.current = true;
    setFinInstrument(null);
    setSymbol(res.value.symbol);
    setMarket(res.value.market);
    setTimeframe((prev) => resolveTimeframeForMarket(prev, res.value.market));
    setPricePrecision(res.value.pricePrecision);
    setTickSize(res.value.tickSize);
  }, []);

  /** Pilih aset dari katalog API non-Binance mana pun. */
  const handleSelectFinInstrument = useCallback((inst: FinInstrument) => {
    userMutatedWorkspaceRef.current = true;
    setFinInstrument(inst);
    setSymbol(inst.symbol);
    setMarket('spot');
    setTimeframe((prev) => pickDefaultFinTimeframe(inst, prev));
  }, []);

  /** Sinkron balik dari chart Vela: user pindah simbol/timeframe di dalam engine Vela. */
  const handleVelaMarketChange = useCallback((ref: TerminalMarketRef) => {
    if (ref.finInstrument) {
      const inst = ref.finInstrument;
      setFinInstrument(inst);
      setSymbol(inst.symbol);
      setMarket('spot');
      setTimeframe((prev) => pickDefaultFinTimeframe(inst, ref.timeframe || prev));
      return;
    }
    userMutatedWorkspaceRef.current = true;
    setFinInstrument(null);
    setSymbol(ref.symbol);
    setMarket(ref.market);
    setTimeframe((prev) => resolveTimeframeForMarket(ref.timeframe || prev, ref.market));
  }, []);

  const handleSelectTimeframe = useCallback(
    (tf: Timeframe) => {
      if (finInstrument) {
        if (!finInstrument.tfs.includes(tf)) return;
        userMutatedWorkspaceRef.current = true;
        setTimeframe(tf);
        return;
      }
      const res = validateTimeframeForMarket(tf, market);
      if (!res.ok) return;
      userMutatedWorkspaceRef.current = true;
      setTimeframe(res.value);
    },
    [market, finInstrument]
  );

  return {
    handleLoadMoreHistory,
    handlePrefetchTimeframe,
    handleRetryChart,
    handleSelectAsset,
    handleSelectFinInstrument,
    handleVelaMarketChange,
    handleSelectTimeframe,
  };
}
