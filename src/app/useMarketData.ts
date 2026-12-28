import { useEffect } from 'react';
import {
  TIMEFRAME_SECONDS,
  fetch24hrTicker,
  fetchKlines,
  fetchSymbolMeta,
  getCachedKlines,
  getCachedTickerSync,
  getBackupCandles,
  getStaleCachedKlines,
  inferPrecisionFromCandles,
  loadIdbKlinesFallback,
  prefetchKlines,
  resetNetworkCooldowns,
  subscribeMarketStream,
} from '../services/binanceApi';
import { fetchFinCandles, fetchFinQuote } from '../services/financialAdapters';
import { FIN_SOURCE_BY_ID } from '../services/financialSources';
import {
  LiveSubMinuteBucketBuilder,
  SUB_MINUTE_SECONDS,
  aggregateCandlesToSeconds,
  isSubMinuteTf,
} from '../services/subMinuteAggregator';
import { getPaperAssetKey } from '../services/paperTradingEngine';
import {
  CORE_PREFETCH_TFS,
  INITIAL_BAR_LIMIT,
  capCandlesLength,
} from './terminalHelpers';
import type { Candle, LiveTicker, Timeframe } from '../types/market';
import type { useTerminalShellState } from './useTerminalShellState';
import type { usePaperTradingState } from './usePaperTradingState';
import type { useAccountWorkspaceState } from './useAccountWorkspaceState';

type ShellApi = ReturnType<typeof useTerminalShellState>;
type PaperApi = ReturnType<typeof usePaperTradingState>;
type AccountApi = ReturnType<typeof useAccountWorkspaceState>;

export interface MarketDataDeps {
  shell: ShellApi;
  paper: PaperApi;
  account: AccountApi;
}

/**
 * Fast stale-while-revalidate loader + coalesced low-CPU live stream for
 * Binance assets, plus the poller for assets from non-Binance catalog sources.
 */
export function useMarketData(deps: MarketDataDeps): void {
  const { shell, paper, account } = deps;
  const {
    symbol,
    market,
    timeframe,
    finInstrument,
    finInstrumentRef,
    candlesRef,
    candlesContextKeyRef,
    setCandles,
    setCandlesContextKey,
    setLoading,
    setError,
    setPricePrecision,
    setTickSize,
    setTicker,
    setLiveVerifiedContextKey,
    setLiveVerifiedTickerKey,
    setStreamStatus,
  } = shell;
  const {
    paperPriceUpdatedAtRef,
    latestPaperLivePricesRef,
    latestCandlesMetaRef,
    evaluateAndSettlePaperOrdersSyncRef,
  } = paper;
  const { reloadNonce, setReloadNonce, historyAbortRef, hasMoreHistoryRef, loadingMoreRef, prevAssetRef } = account;
  // Fast stale-while-revalidate loader + coalesced low-CPU live stream
  useEffect(() => {
    // saat aset dari sumber katalog non-Binance aktif, pipeline Binance
    // (klines REST + WS stream) dilewati sepenuhnya – data diambil adapter.
    if (finInstrumentRef.current) return;
    let cancelled = false;
    const controller = new AbortController();
    historyAbortRef.current?.abort();
    historyAbortRef.current = null;
    hasMoreHistoryRef.current = true;
    loadingMoreRef.current = false;

    const isSameAssetSwitch =
      prevAssetRef.current.symbol === symbol && prevAssetRef.current.market === market;
    prevAssetRef.current = { symbol, market };

    if (!isSameAssetSwitch) {
      setLiveVerifiedTickerKey('');
      const syncTicker = getCachedTickerSync(symbol, market);
      if (syncTicker) {
        setTicker({ value: syncTicker, market });
      } else {
        setTicker(null);
      }
    }
    const isAggSubMinute = isSubMinuteTf(timeframe);
    const aggBucketSec = isAggSubMinute ? SUB_MINUTE_SECONDS[timeframe] : 0;
    const binanceRestTf: Timeframe = isAggSubMinute
      ? market === 'futures'
        ? '1m'
        : '1s'
      : timeframe;
    const subMinBuilder = isAggSubMinute
      ? new LiveSubMinuteBucketBuilder(aggBucketSec, {
          provider: 'binance',
          venue: market,
          maxBars: INITIAL_BAR_LIMIT,
        })
      : null;

    const currentContextKey = `${symbol}:${market}:${timeframe}`;
    const freshCachedCandles =
      !isAggSubMinute && reloadNonce === 0
        ? getCachedKlines(symbol, binanceRestTf, market, INITIAL_BAR_LIMIT)
        : null;
    const staleFallbackCandles =
      !isAggSubMinute && (!freshCachedCandles || freshCachedCandles.length === 0)
        ? getStaleCachedKlines(symbol, binanceRestTf, market, INITIAL_BAR_LIMIT) ??
          getBackupCandles(symbol, binanceRestTf, market)
        : null;
    const seedCandles = freshCachedCandles ?? staleFallbackCandles;

    setLiveVerifiedContextKey('');

    if (seedCandles && seedCandles.length > 0) {
      const cappedSeed = capCandlesLength(seedCandles);
      setCandles(cappedSeed);
      setCandlesContextKey(currentContextKey);
      setLoading(false);
      setError(null);
      const refinedCached = inferPrecisionFromCandles(cappedSeed);
      setPricePrecision((prev) => Math.max(prev, refinedCached.pricePrecision));
    } else {
      if (!isSameAssetSwitch) {
        setCandles([]);
        setCandlesContextKey('');
      }
      setLoading(true);
      setError(null);
    }
    let autoRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let backfillRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let recoveredViaStream = false;
    let hasCandlesInCtx = Boolean(seedCandles && seedCandles.length > 0);
    // True once a full-history fetch delivered bars in this context. The low-data
    // watchdog only fires when history never arrived (silently failed backfill),
    // so symbols with genuinely short history are never reloaded in a loop.
    let historyFetchSettledWithBars = hasCandlesInCtx && Boolean(seedCandles && seedCandles.length >= 100);

    // Heals residual "one-candle chart" states: the live stream can verify a
    // context with a single bar while the REST history fetch was aborted or
    // failed silently. If the context is still current but barely has bars
    // 12s later, force one full reload instead of waiting for a manual switch.
    let lowDataWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
    const armLowDataWatchdog = () => {
      if (lowDataWatchdogTimer) clearTimeout(lowDataWatchdogTimer);
      lowDataWatchdogTimer = setTimeout(() => {
        if (cancelled || controller.signal.aborted) return;
        if (historyFetchSettledWithBars) return;
        if (candlesContextKeyRef.current !== currentContextKey) return;
        if (candlesRef.current.length >= 50) return;
        setReloadNonce((n) => n + 1);
      }, 12_000);
    };
    armLowDataWatchdog();

    if (!hasCandlesInCtx && !isAggSubMinute) {
      void loadIdbKlinesFallback(symbol, binanceRestTf, market).then((idbCandles) => {
        if (cancelled || hasCandlesInCtx || !idbCandles || idbCandles.length === 0) return;
        hasCandlesInCtx = true;
        const cappedIdb = capCandlesLength(idbCandles);
        setCandles(cappedIdb);
        setCandlesContextKey(currentContextKey);
        setLoading(false);
        setError(null);
        const refined = inferPrecisionFromCandles(cappedIdb);
        setPricePrecision((prev) => Math.max(prev, refined.pricePrecision));
      });
    }

    const fetchFreshCandles =
      isAggSubMinute && market === 'futures'
        ? Promise.resolve<Candle[]>([])
        : freshCachedCandles
          ? fetchKlines(symbol, binanceRestTf, market, 50, undefined, true, controller.signal)
          : fetchKlines(
              symbol,
              binanceRestTf,
              market,
              INITIAL_BAR_LIMIT,
              undefined,
              reloadNonce > 0,
              controller.signal
            );

    Promise.allSettled([
      fetchSymbolMeta(symbol, market, controller.signal),
      fetchFreshCandles,
      fetch24hrTicker(symbol, market, controller.signal),
    ]).then(([metaRes, klinesRes, tickerRes]) => {
      if (cancelled || controller.signal.aborted) return;

      if (klinesRes.status === 'rejected') {
        if (!hasCandlesInCtx && !recoveredViaStream) {
          setCandles([]);
          setCandlesContextKey('');
          setError(
            klinesRes.reason instanceof Error
              ? klinesRes.reason.message
              : 'Gagal memuat data pasar live'
          );
          // Auto-schedule recovery retry (1.2s -> 2.5s -> 5s -> 8s) so transient drops heal automatically
          const delayMs = Math.min(8_000, Math.round(1_200 * Math.pow(1.6, Math.min(reloadNonce, 5))));
          autoRetryTimer = setTimeout(() => {
            if (!cancelled) {
              setReloadNonce((n) => n + 1);
            }
          }, delayMs);
        }
        setLoading(false);
        return;
      }

      const rawFetched = klinesRes.value;
      const fetched =
        isAggSubMinute && market === 'spot'
          ? aggregateCandlesToSeconds(rawFetched, aggBucketSec, {
              provider: 'binance',
              venue: 'spot',
              volumeType: 'base_trade',
            })
          : rawFetched;
      const mergedCandles = (() => {
        if (!freshCachedCandles || fetched.length === 0) return capCandlesLength(fetched);
        const firstFreshTime = fetched[0].time;
        let cut = freshCachedCandles.length;
        while (cut > 0 && freshCachedCandles[cut - 1].time >= firstFreshTime) cut -= 1;
        return capCandlesLength([...freshCachedCandles.slice(0, cut), ...fetched]);
      })();

      const rawMeta =
        metaRes.status === 'fulfilled'
          ? metaRes.value
          : { pricePrecision: 2, tickSize: 0.01 };
      const refinedMeta = inferPrecisionFromCandles(mergedCandles, rawMeta);
      if (mergedCandles.length > 0) {
        hasCandlesInCtx = true;
        historyFetchSettledWithBars = true;
      }
      setError(null);
      setPricePrecision(refinedMeta.pricePrecision);
      setTickSize(refinedMeta.tickSize);
      setCandles((prev) => {
        if (isAggSubMinute) {
          if (mergedCandles.length === 0) return prev;
          const lastMergedTime = mergedCandles[mergedCandles.length - 1].time;
          const newerLiveBars = prev.filter((c) => c.time > lastMergedTime);
          return capCandlesLength(newerLiveBars.length > 0 ? [...mergedCandles, ...newerLiveBars] : mergedCandles);
        }
        if (!freshCachedCandles || prev.length === 0 || mergedCandles.length === 0) {
          return mergedCandles;
        }
        const lastMergedTime = mergedCandles[mergedCandles.length - 1].time;
        const newerLiveBars = prev.filter((c) => c.time > lastMergedTime);
        if (newerLiveBars.length === 0) return mergedCandles;
        return capCandlesLength([...mergedCandles, ...newerLiveBars]);
      });
      setCandlesContextKey(currentContextKey);
      if (mergedCandles.length > 0) {
        paperPriceUpdatedAtRef.current[getPaperAssetKey(symbol, market)] = Date.now();
        setLiveVerifiedContextKey(currentContextKey);
        // Backup persistence is handled by the 3s throttled candle-backup effect;
        // skipping the synchronous write here keeps symbol/timeframe switches snappy.
      }
      if (tickerRes.status === 'fulfilled' && tickerRes.value.symbol === symbol) {
        paperPriceUpdatedAtRef.current[getPaperAssetKey(symbol, market)] = Date.now();
        setLiveVerifiedTickerKey(`${symbol}:${market}`);
        setTicker({ value: tickerRes.value, market });
        setLiveVerifiedContextKey(currentContextKey);
      }
      setLoading(false);

      // Quietly prefetch core timeframes immediately after active chart settles
      setTimeout(() => {
        if (cancelled) return;
        for (const tfPref of CORE_PREFETCH_TFS) {
          if (tfPref !== timeframe) {
            prefetchKlines(symbol, tfPref, market, INITIAL_BAR_LIMIT);
          }
        }
      }, 120);
    });

    const tfSec = TIMEFRAME_SECONDS[timeframe] ?? 900;

    // Stream directly without artificial throttling while keeping latest-event ordering lossless
    let pendingCandle: { candle: Candle; isClosed: boolean; eventTimeMs: number } | null = null;
    let pendingSyncBars: { bars: Candle[]; savedAtMs: number } | null = null;
    let pendingTrade: {
      price: number;
      timeMs: number;
      eventTimeMs: number;
      qtyDelta: number;
      quoteDelta: number;
    } | null = null;
    let pendingTicker: { ticker: LiveTicker; eventTimeMs: number } | null = null;
    let lastKlineEventMs = 0;
    let lastTradeEventMs = 0;
    let sentVerifiedTickerKey = '';
    let sentVerifiedContextKey = '';

    // Coalesce live WebSocket bursts into one React commit per ~150ms instead of
    // re-rendering the whole app for every aggTrade/kline frame (up to 100+/sec
    // on liquid pairs). Latest-event-wins semantics below keep the data lossless;
    // trade volume deltas accumulate while waiting so nothing is dropped.
    let liveFlushTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleLiveFlush = () => {
      if (cancelled || liveFlushTimer) return;
      liveFlushTimer = setTimeout(() => {
        liveFlushTimer = null;
        flushLiveUpdates();
      }, 150);
    };

    const flushLiveUpdates = () => {
      if (cancelled) return;

      const candlePatch = pendingCandle;
      const syncPatch = pendingSyncBars;
      const tradePatch = pendingTrade;
      const tickerPatch = pendingTicker;
      pendingCandle = null;
      pendingSyncBars = null;
      pendingTrade = null;
      pendingTicker = null;

      if (candlePatch && candlePatch.eventTimeMs > lastKlineEventMs) {
        lastKlineEventMs = candlePatch.eventTimeMs;
      }
      if (tradePatch && tradePatch.eventTimeMs > lastTradeEventMs) {
        lastTradeEventMs = tradePatch.eventTimeMs;
      }

      if (syncPatch || candlePatch || tradePatch) {
        const shouldHealFromEmpty =
          !hasCandlesInCtx && Boolean((syncPatch && syncPatch.bars.length > 0) || candlePatch);
        if (shouldHealFromEmpty) {
          hasCandlesInCtx = true;
        }
        setCandles((prev) => {
          if (prev.length === 0) {
            if (syncPatch && syncPatch.bars.length > 0) {
              return capCandlesLength(syncPatch.bars);
            }
            if (candlePatch) {
              return [candlePatch.candle];
            }
            return prev;
          }
          let next = prev;

          if (syncPatch && syncPatch.bars.length > 0) {
            const recentBars = syncPatch.bars;
            const lastPrev = next[next.length - 1];
            const firstRecentTime = recentBars[0].time;
            let cutIdx = next.length;
            while (cutIdx > 0 && next[cutIdx - 1].time >= firstRecentTime) {
              cutIdx -= 1;
            }
            const merged = [...next.slice(0, cutIdx), ...recentBars];
            if (merged.length > 0 && merged[merged.length - 1].time >= lastPrev.time) {
              const mergedTail = merged[merged.length - 1];
              if (
                mergedTail.time === lastPrev.time &&
                lastTradeEventMs > syncPatch.savedAtMs
              ) {
                merged[merged.length - 1] = {
                  ...mergedTail,
                  high: Math.max(mergedTail.high, lastPrev.high),
                  low: Math.min(mergedTail.low, lastPrev.low),
                  close: lastPrev.close,
                };
              }
              next = merged;
            }
          }

          if (candlePatch) {
            const c = candlePatch.candle;
            const last = next[next.length - 1];
            if (c.time === last.time) {
              if (next === prev) next = prev.slice();
              const hasNewerLiveTrade = !candlePatch.isClosed && lastTradeEventMs > candlePatch.eventTimeMs;
              next[next.length - 1] = hasNewerLiveTrade
                ? {
                    ...c,
                    high: Math.max(c.high, last.high),
                    low: Math.min(c.low, last.low),
                    close: last.close,
                    closeTimeMs: c.closeTimeMs ?? last.closeTimeMs,
                  }
                : {
                    ...c,
                    closeTimeMs: c.closeTimeMs ?? last.closeTimeMs,
                  };
            } else if (c.time > last.time) {
              next = [...next, c];
            }
          }

          if (tradePatch && !isAggSubMinute) {
            const last = next[next.length - 1];
            const lastCloseMs = last.closeTimeMs ?? (Number(last.time) + tfSec) * 1000;
            if (tradePatch.timeMs >= lastCloseMs) {
              const durMs = tfSec * 1000;
              const steps = Math.floor((tradePatch.timeMs - lastCloseMs) / durMs);
              const nextOpenMs = lastCloseMs + steps * durMs;
              const nextCloseMs = nextOpenMs + durMs;
              const nextTime = Math.floor(nextOpenMs / 1000) as Candle['time'];
              if (nextTime > last.time) {
                next = [
                  ...next,
                  {
                    time: nextTime,
                    open: last.close,
                    high: Math.max(last.close, tradePatch.price),
                    low: Math.min(last.close, tradePatch.price),
                    close: tradePatch.price,
                    volume: tradePatch.qtyDelta,
                    quoteVolume: tradePatch.quoteDelta,
                    volumeKind: 'trade',
                    closeTimeMs: nextCloseMs,
                  },
                ];
              } else {
                if (next === prev) next = prev.slice();
                next[next.length - 1] = {
                  ...last,
                  high: Math.max(last.high, tradePatch.price),
                  low: Math.min(last.low, tradePatch.price),
                  close: tradePatch.price,
                  volume: last.volume + tradePatch.qtyDelta,
                  quoteVolume: last.quoteVolume + tradePatch.quoteDelta,
                };
              }
            } else {
              if (next === prev) next = prev.slice();
              next[next.length - 1] = {
                ...last,
                high: Math.max(last.high, tradePatch.price),
                low: Math.min(last.low, tradePatch.price),
                close: tradePatch.price,
                volume: last.volume + tradePatch.qtyDelta,
                quoteVolume: last.quoteVolume + tradePatch.quoteDelta,
              };
            }
          }

          return capCandlesLength(next);
        });
        if (shouldHealFromEmpty && !recoveredViaStream) {
          recoveredViaStream = true;
          if (autoRetryTimer) {
            clearTimeout(autoRetryTimer);
            autoRetryTimer = null;
          }
          setError(null);
          setLoading(false);
          setCandlesContextKey(currentContextKey);
          paperPriceUpdatedAtRef.current[getPaperAssetKey(symbol, market)] = Date.now();
          setLiveVerifiedContextKey(currentContextKey);
          // Backfill full 1000-bar history now that live stream connectivity succeeded.
          // For sub-minute aggregated intervals, skip raw Binance interval requests.
          const runHistoryBackfill = (attemptNo: number) => {
            if (isAggSubMinute && market === 'futures') return;
            fetchKlines(symbol, binanceRestTf, market, INITIAL_BAR_LIMIT, undefined, true, controller.signal)
              .then((rawFullBars) => {
                const fullBars = isAggSubMinute
                  ? aggregateCandlesToSeconds(rawFullBars, aggBucketSec, {
                      provider: 'binance',
                      venue: market,
                      volumeType: 'base_trade',
                    })
                  : rawFullBars;
                if (cancelled || controller.signal.aborted || fullBars.length === 0) return;
                if (fullBars.length >= 50) {
                  historyFetchSettledWithBars = true;
                }
                const refinedFull = inferPrecisionFromCandles(fullBars);
                setPricePrecision((prev) => Math.max(prev, refinedFull.pricePrecision));
                setTickSize(refinedFull.tickSize);
                setCandles((prev) => {
                  const lastFullTime = fullBars[fullBars.length - 1].time;
                  const newer = prev.filter((c) => c.time > lastFullTime);
                  return capCandlesLength(newer.length > 0 ? [...fullBars, ...newer] : fullBars);
                });
                setCandlesContextKey(currentContextKey);
                paperPriceUpdatedAtRef.current[getPaperAssetKey(symbol, market)] = Date.now();
                setLiveVerifiedContextKey(currentContextKey);
              })
              .catch(() => {
                if (cancelled || controller.signal.aborted) return;
                if (attemptNo < 3) {
                  backfillRetryTimer = setTimeout(() => {
                    if (!cancelled && !controller.signal.aborted) {
                      runHistoryBackfill(attemptNo + 1);
                    }
                  }, 1200 * attemptNo);
                }
              });
          };
          runHistoryBackfill(1);
        }
      }

      if (tickerPatch || tradePatch || candlePatch || syncPatch) {
        const activeAssetKey = getPaperAssetKey(symbol, market);
        const eventNowMs = Date.now();
        paperPriceUpdatedAtRef.current[activeAssetKey] = eventNowMs;
        if (tickerPatch || tradePatch || candlePatch) {
          const verifiedTickerKey = `${symbol}:${market}`;
          if (sentVerifiedTickerKey !== verifiedTickerKey) {
            sentVerifiedTickerKey = verifiedTickerKey;
            setLiveVerifiedTickerKey(verifiedTickerKey);
          }
          if (sentVerifiedContextKey !== currentContextKey) {
            sentVerifiedContextKey = currentContextKey;
            setLiveVerifiedContextKey(currentContextKey);
          }
        }

        const useTradePrice =
          tradePatch &&
          (!candlePatch || tradePatch.eventTimeMs >= candlePatch.eventTimeMs) &&
          (!tickerPatch || tradePatch.eventTimeMs >= tickerPatch.eventTimeMs);

        let syncLivePx: number | undefined;
        if (useTradePrice) {
          syncLivePx = tradePatch.price;
        } else if (
          candlePatch &&
          (!tickerPatch || candlePatch.eventTimeMs >= tickerPatch.eventTimeMs)
        ) {
          syncLivePx = candlePatch.candle.close;
        } else if (tickerPatch && tickerPatch.ticker.symbol === symbol) {
          syncLivePx = tickerPatch.ticker.lastPrice;
        } else if (tradePatch) {
          syncLivePx = tradePatch.price;
        } else if (syncPatch && syncPatch.bars.length > 0) {
          syncLivePx = syncPatch.bars[syncPatch.bars.length - 1].close;
        }

        if (typeof syncLivePx === 'number' && Number.isFinite(syncLivePx) && syncLivePx > 0) {
          latestPaperLivePricesRef.current = {
            ...latestPaperLivePricesRef.current,
            [activeAssetKey]: syncLivePx,
          };
        }

        const syncCandleBars: Candle[] = [];
        if (syncPatch && syncPatch.bars.length > 0) {
          syncCandleBars.push(...syncPatch.bars);
        }
        if (candlePatch) {
          syncCandleBars.push(candlePatch.candle);
        }
        evaluateAndSettlePaperOrdersSyncRef.current({
          assetKey: activeAssetKey,
          price: syncLivePx,
          updatedAtMs: eventNowMs,
          candleBars: syncCandleBars.length > 0 ? syncCandleBars : undefined,
        });

        if (tickerPatch || tradePatch || candlePatch) {
          setTicker((prev) => {
            if (tickerPatch) {
              const t = tickerPatch.ticker;
              if (t.symbol !== symbol) return prev;
              const prevSameAsset =
                prev && prev.market === market && prev.value.symbol === symbol ? prev.value : null;
              const newestStreamPriceMs = Math.max(lastTradeEventMs, lastKlineEventMs);
              let latestPx = t.lastPrice;
              if (useTradePrice) {
                latestPx = tradePatch.price;
              } else if (candlePatch && candlePatch.eventTimeMs > tickerPatch.eventTimeMs) {
                latestPx = candlePatch.candle.close;
              } else if (prevSameAsset && tickerPatch.eventTimeMs < newestStreamPriceMs) {
                // Preserve fresher real-time trade/kline price over slower 1s @ticker snapshot
                latestPx = prevSameAsset.lastPrice;
              }
              const open24h = t.lastPrice - t.priceChange;
              const nextChange = open24h > 0 ? latestPx - open24h : t.priceChange;
              const nextPct =
                open24h > 0 ? (nextChange / open24h) * 100 : t.priceChangePercent;
              const nextValue = {
                ...t,
                lastPrice: latestPx,
                priceChange: nextChange,
                priceChangePercent: nextPct,
                highPrice: t.highPrice > 0 ? Math.max(t.highPrice, latestPx) : latestPx,
                lowPrice: t.lowPrice > 0 ? Math.min(t.lowPrice, latestPx) : latestPx,
              };
              // Skip the state churn entirely when the 1s ticker snapshot changed nothing.
              if (
                prevSameAsset &&
                prevSameAsset.lastPrice === nextValue.lastPrice &&
                prevSameAsset.priceChange === nextValue.priceChange &&
                prevSameAsset.priceChangePercent === nextValue.priceChangePercent &&
                prevSameAsset.highPrice === nextValue.highPrice &&
                prevSameAsset.lowPrice === nextValue.lowPrice
              ) {
                return prev;
              }
              return { value: nextValue, market };
            }
            if (!prev || prev.market !== market || prev.value.symbol !== symbol) return prev;
            const nextPx = useTradePrice
              ? tradePatch.price
              : candlePatch && candlePatch.eventTimeMs >= lastTradeEventMs && candlePatch.eventTimeMs >= lastKlineEventMs
              ? candlePatch.candle.close
              : tradePatch?.price ?? prev.value.lastPrice;
            const open24h = prev.value.lastPrice - prev.value.priceChange;
            const nextChange = open24h > 0 ? nextPx - open24h : prev.value.priceChange;
            const nextPct =
              open24h > 0 ? (nextChange / open24h) * 100 : prev.value.priceChangePercent;
            if (
              prev.value.lastPrice === nextPx &&
              prev.value.priceChange === nextChange &&
              prev.value.priceChangePercent === nextPct
            ) {
              return prev;
            }
            return {
              ...prev,
              value: {
                ...prev.value,
                lastPrice: nextPx,
                priceChange: nextChange,
                priceChangePercent: nextPct,
                highPrice: prev.value.highPrice > 0 ? Math.max(prev.value.highPrice, nextPx) : nextPx,
                lowPrice: prev.value.lowPrice > 0 ? Math.min(prev.value.lowPrice, nextPx) : nextPx,
              },
            };
          });
        }
      }
    };

    const unsubscribe = subscribeMarketStream(symbol, binanceRestTf, market, {
      onCandle: (liveCandle, isClosed, eventTimeMs = Date.now()) => {
        if (cancelled) return;
        if (subMinBuilder) {
          // For sub-minute aggregated intervals, do not overwrite buckets with raw 1s/1m kline frames.
          if (binanceRestTf === '1s') {
            const aggBar = subMinBuilder.push({
              timeMs: Number(liveCandle.time) * 1000,
              price: liveCandle.close,
              volume: 0,
              kind: 'trade',
            });
            if (aggBar) {
              pendingCandle = { candle: aggBar, isClosed: false, eventTimeMs };
              scheduleLiveFlush();
            }
          }
          return;
        }
        pendingCandle = { candle: liveCandle, isClosed, eventTimeMs };
        scheduleLiveFlush();
      },
      onCandlesSync: (recentBars, savedAtMs = Date.now()) => {
        if (cancelled || recentBars.length === 0) return;
        if (isAggSubMinute) {
          if (binanceRestTf === '1s') {
            const aggBars = aggregateCandlesToSeconds(recentBars, aggBucketSec, {
              provider: 'binance',
              venue: market,
              volumeType: 'base_trade',
            });
            if (aggBars.length > 0) {
              pendingSyncBars = { bars: aggBars, savedAtMs };
              scheduleLiveFlush();
            }
          }
          return;
        }
        pendingSyncBars = { bars: recentBars, savedAtMs };
        scheduleLiveFlush();
      },
      onTradePrice: (price, tradeTimeMs, qty = 0, eventTimeMs = Date.now()) => {
        if (cancelled) return;
        const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
        if (subMinBuilder) {
          const aggBar = subMinBuilder.push({
            timeMs: tradeTimeMs,
            price,
            volume: safeQty,
            quoteVolume: price * safeQty,
            kind: 'trade',
          });
          if (aggBar) {
            pendingCandle = { candle: aggBar, isClosed: false, eventTimeMs };
            if (!hasCandlesInCtx) {
              setCandlesContextKey(currentContextKey);
            }
          }
        }
        // Accumulate deltas so coalescing multiple trades per flush keeps volume exact.
        pendingTrade = {
          price,
          timeMs: tradeTimeMs,
          eventTimeMs,
          qtyDelta: (pendingTrade?.qtyDelta ?? 0) + safeQty,
          quoteDelta: (pendingTrade?.quoteDelta ?? 0) + price * safeQty,
        };
        scheduleLiveFlush();
      },
      onTicker: (liveTicker, eventTimeMs = Date.now()) => {
        if (cancelled) return;
        pendingTicker = { ticker: liveTicker, eventTimeMs };
        scheduleLiveFlush();
      },
      onStatusChange: (status) => {
        if (!cancelled) setStreamStatus(status);
      },
    });

    const handleOnlineRecover = () => {
      if (cancelled) return;
      resetNetworkCooldowns();
      setError((prevErr) => {
        if (prevErr) {
          setReloadNonce((n) => n + 1);
        }
        return prevErr;
      });
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnlineRecover);
    }

    return () => {
      cancelled = true;
      if (autoRetryTimer) clearTimeout(autoRetryTimer);
      if (backfillRetryTimer) clearTimeout(backfillRetryTimer);
      if (lowDataWatchdogTimer) clearTimeout(lowDataWatchdogTimer);
      if (liveFlushTimer) {
        clearTimeout(liveFlushTimer);
        liveFlushTimer = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnlineRecover);
      }
      controller.abort();
      if (historyAbortRef.current) {
        historyAbortRef.current.abort();
        historyAbortRef.current = null;
      }
      loadingMoreRef.current = false;
      unsubscribe();
    };
  }, [symbol, market, timeframe, reloadNonce]);

  // Loader + poller jujur untuk seluruh penyedia katalog API non-Binance.
  useEffect(() => {
    const inst = finInstrument;
    if (!inst) return;
    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let candlePollTimer: ReturnType<typeof setTimeout> | null = null;
    const contextKey = `${inst.symbol}:spot:${timeframe}`;
    const sourceMeta = FIN_SOURCE_BY_ID[inst.sourceId];
    setLiveVerifiedContextKey('');
    setLiveVerifiedTickerKey('');
    setError(null);
    setLoading(true);
    setCandles([]);
    setCandlesContextKey('');
    setStreamStatus('connecting');

    if (inst.sourceId === 'dukascopy') {
      setLoading(false);
      setStreamStatus('error');
      setError(
        `${sourceMeta?.label ?? 'Dukascopy'}: downloader CLI lokal (dukascopy-node), bukan REST API publik. Gunakan biquote untuk XAUUSD/FX live atau Frankfurter/BoC untuk referensi harian.`,
      );
      return;
    }

    const applyQuote = (price: number, changePctHint?: number) => {
      if (cancelled || !Number.isFinite(price) || price <= 0) return;
      const ref = latestCandlesMetaRef.current?.candles ?? [];
      const lastC = ref[ref.length - 1];
      const prevC = ref[ref.length - 2];
      const changePct = Number.isFinite(changePctHint)
        ? (changePctHint as number)
        : prevC && prevC.close > 0
        ? ((price - prevC.close) / prevC.close) * 100
        : 0;
      setTicker({
        value: {
          symbol: inst.symbol,
          lastPrice: price,
          priceChange: prevC ? price - prevC.close : 0,
          priceChangePercent: changePct,
          highPrice: lastC?.high ?? price,
          lowPrice: lastC?.low ?? price,
          volume: lastC?.volume ?? 0,
          quoteVolume: lastC?.quoteVolume ?? 0,
        },
        market: 'spot',
      });
      setLiveVerifiedTickerKey(`${inst.symbol}:spot`);
      setLiveVerifiedContextKey(contextKey);
    };

    const loadCandles = async (isRefresh = false) => {
      try {
        const list = await fetchFinCandles(inst, timeframe, isRefresh ? 120 : 400);
        if (cancelled) return;
        if (list.length === 0) {
          if (!isRefresh) throw new Error('Sumber tidak mengembalikan candle untuk timeframe ini.');
          return;
        }
        if (isRefresh) {
          setCandles((prev) => {
            if (prev.length === 0) return capCandlesLength(list);
            const firstNewTime = list[0]!.time;
            let cut = prev.length;
            while (cut > 0 && prev[cut - 1]!.time >= firstNewTime) cut -= 1;
            return capCandlesLength([...prev.slice(0, cut), ...list]);
          });
        } else {
          const capped = capCandlesLength(list);
          setCandles(capped);
          setCandlesContextKey(contextKey);
          const refined = inferPrecisionFromCandles(capped);
          setPricePrecision((prevPrecision) => Math.max(prevPrecision, refined.pricePrecision));
          setLoading(false);
        }
        setError(null);
        setStreamStatus('live');
        const lastClose = list[list.length - 1]?.close;
        if (Number.isFinite(lastClose)) applyQuote(lastClose as number);
      } catch (err) {
        if (cancelled) return;
        if (!isRefresh) {
          setLoading(false);
          setCandles([]);
          setCandlesContextKey('');
          setStreamStatus('error');
          setError(`Gagal memuat data ${inst.symbol}: ${(err as Error).message}`);
        }
      }
    };

    void loadCandles(false);

    const candleRefreshMs =
      isSubMinuteTf(timeframe) || timeframe === '1s'
        ? 5_000
        : inst.seriesKind === 'close'
          ? 60_000
          : sourceMeta?.group === 'dex' || inst.sourceId === 'yahoo'
            ? 30_000
            : 15_000;

    const scheduleCandleRefresh = () => {
      if (cancelled) return;
      candlePollTimer = setTimeout(() => {
        void loadCandles(true).finally(() => scheduleCandleRefresh());
      }, candleRefreshMs);
    };
    scheduleCandleRefresh();

    const pollQuote = async () => {
      if (cancelled) return;
      try {
        const q = await fetchFinQuote(inst);
        applyQuote(q.price, q.changePct);
        if (!cancelled) setStreamStatus('live');
      } catch {
        // Sumber tanpa quote endpoint (mis. DEX/World Bank) tetap diperbarui oleh poll candle.
      } finally {
        if (!cancelled) pollTimer = setTimeout(pollQuote, inst.seriesKind === 'close' ? 60_000 : 12_000);
      }
    };
    if (
      inst.sourceId !== 'geckoterminal' &&
      inst.sourceId !== 'dexpaprika' &&
      inst.sourceId !== 'worldbank'
    ) {
      pollTimer = setTimeout(pollQuote, 2_500);
    }

    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
      if (candlePollTimer) clearTimeout(candlePollTimer);
    };
  }, [finInstrument, timeframe, reloadNonce]);
}
