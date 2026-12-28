import {
  clearLocalWorkspaceCaches,
  computeIndicatorsListSignature,
  ensureLocalProfile,
  fetchAllLocalWorkspaceOnce,
  saveLocalIndicatorsToDb,
  saveLocalPaperAccountBalance,
  upsertLocalWatchlistItem,
} from '../services/localWorkspaceDb';
import {
  enqueueLocalWorkspaceWrite,
  fetchLocalPaperState,
  resetLocalDbBackoff,
  fetchLocalWorkspace,
  flushLocalWrites,
  hasPendingLocalPaperWrite,
  memoryPaperStore,
} from '../services/localPersistence';
import {
  loadIndicatorsDeletedSync,
  loadLocalIndicatorsSync,
  loadLocalPaperTradingStateSync,
  loadLocalWatchlistSync,
  loadLocalWorkspacePrefSync,
  loadPaperTradingStateFromIdb,
  loadWatchlistDeletedSync,
  loadWorkspaceBackupFromIdb,
  mergeIndicatorInstancesAcrossTiers,
  saveLocalPaperTradingStateDual,
  saveLocalWatchlistSync,
  mergePaperOrderLists,
  mergeWatchlistItemsAcrossTiers,
  sanitizeLocalWatchlistItems,
  saveLocalIndicatorsSync,
  saveLocalWorkspacePrefSync,
  saveWorkspaceBackupToIdb,
  type IndicatorTierSource,
} from '../services/paperStorage';
import { sanitizeCandleColors, type Timeframe } from '../types/market';
import {
  LOCAL_CANDLE_COLORS_KEY,
  LOCAL_LAST_ACTIVITY_KEY,
  filterValidIndicators,
  getLocalFavorites,
  resolveTimeframeForMarket,
  saveCandleColorsSync,
  setLastActivity,
  setLocalFavorites,
} from './terminalHelpers';
import type { IndicatorInstance } from '../indicators/types';
import type { WatchlistRecord } from '../services/localWorkspaceDb';
import type { LocalUser as User } from '../services/localAuth';
import { auth } from '../services/localAuth';
import {
  createAttachLocalSubscriptions,
  type AuthSubscriptionReg,
} from './attachLocalSubscriptions';
import type { useTerminalShellState } from './useTerminalShellState';
import type { usePaperTradingState } from './usePaperTradingState';
import type { useAccountWorkspaceState } from './useAccountWorkspaceState';

type ShellApi = ReturnType<typeof useTerminalShellState>;
type PaperApi = ReturnType<typeof usePaperTradingState>;
type AccountApi = ReturnType<typeof useAccountWorkspaceState>;

export interface AuthStateChangeHandlerCtx {
  reg: AuthSubscriptionReg;
  shell: ShellApi;
  paper: PaperApi;
  account: AccountApi;
}

/**
 * Factory for the onAuthStateChanged callback of the auth/workspace hydration
 * effect. The effect-scope `reg` container carries the mutable subscription
 * handles (`unsubWorkspace` / `unsubPaper`) and the `activeRun` flag so the
 * cleanup in the owning effect can detach them (same shared closure semantics
 * as the original inline handler).
 */
export function createAuthStateChangeHandler(
  ctx: AuthStateChangeHandlerCtx
): (nextUser: User | null) => void {
  const { reg, shell, paper, account } = ctx;
  const {
    setSymbol,
    setMarket,
    setTimeframe,
    setCandleColors,
    setActiveIndicators,
    latestIndicatorsRef,
    userMutatedIndicatorsRef,
    userMutatedWatchlistRef,
    userMutatedWorkspaceRef,
    userMutatedCandleColorsRef,
    hasSavedIndicatorsTierRef,
    hydratedScopedWorkspaceUidRef,
    hasSettledAuthIndicatorsHydrationRef,
    finInstrumentRef,
  } = shell;
  const {
    latestPaperRef,
    setPaperBalance,
    setPaperInitialBalance,
    setPaperOrders,
    hasHydratedIdbRef,
    guestMutatedBeforeIdbRef,
    settlingPaperIdsRef,
    recentlySettledOrdersRef,
    initializedLocalPaperUidRef,
    authSessionGenRef,
    prevAuthUidRef,
    localDbHydratedUidRef,
    localAttachedUidRef,
    attachLocalSubscriptionsRef,
    enqueuePaperWrite,
    persistPaperLocal,
  } = paper;
  const {
    setUser,
    latestUserRef,
    setAuthLoading,
    setSyncStatus,
    setSyncError,
    setLocalNotice,
    setWatchlist,
    latestWatchlistRef,
    latestCandleColorsRef,
    setLocalFavoritesState,
    latestLocalFavoritesRef,
    mergedGuestFavoritesRef,
    isHydratingWorkspaceRef,
    isHydratingIndicatorsRef,
    hasWorkspaceSnapshotRef,
    hasIndicatorsSnapshotRef,
    knownLocalIndicatorSigsRef,
    lastPersistedWorkspaceSigRef,
    lastPersistedIndicatorsSigRef,
    latestLocalStateRef,
  } = account;
  return (nextUser) => {
    if (reg.unsubWorkspace) {
      reg.unsubWorkspace();
      reg.unsubWorkspace = null;
    }
    if (reg.unsubPaper) {
      reg.unsubPaper();
      reg.unsubPaper = null;
    }

    authSessionGenRef.current += 1;
    const myGen = authSessionGenRef.current;
    const nextUid = nextUser?.uid ?? null;
    if (prevAuthUidRef.current !== nextUid) {
      clearLocalWorkspaceCaches();
      guestMutatedBeforeIdbRef.current = false;
      userMutatedWatchlistRef.current = false;
      hydratedScopedWorkspaceUidRef.current = null;
      if (nextUid !== null) {
        userMutatedIndicatorsRef.current = false;
        userMutatedWorkspaceRef.current = false;
        userMutatedCandleColorsRef.current = false;
        hasSavedIndicatorsTierRef.current = false;
      }
      prevAuthUidRef.current = nextUid;
    }
    localDbHydratedUidRef.current = null;
    localAttachedUidRef.current = null;
    attachLocalSubscriptionsRef.current = null;

    hasWorkspaceSnapshotRef.current = false;
    hasIndicatorsSnapshotRef.current = false;
    hasSettledAuthIndicatorsHydrationRef.current = false;
    knownLocalIndicatorSigsRef.current = new Map();
    lastPersistedWorkspaceSigRef.current = null;
    lastPersistedIndicatorsSigRef.current = null;

    const applyHydratedIndicators = (next: IndicatorInstance[]) => {
      const clean = filterValidIndicators(next);
      latestIndicatorsRef.current = clean;
      setActiveIndicators(clean);
      return clean;
    };
    const withIdbTimeout = <T,>(promise: Promise<T | null>, ms = 1500): Promise<T | null> =>
      Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);

    if (!nextUser) {
      setUser(null);
      latestUserRef.current = null;
      setAuthLoading(false);
      setSyncStatus('local');
      setSyncError(null);
      setLocalNotice(null);
      setWatchlist([]);
      mergedGuestFavoritesRef.current = null;
      settlingPaperIdsRef.current.clear();
      recentlySettledOrdersRef.current.clear();
      initializedLocalPaperUidRef.current = null;

      memoryPaperStore.setScope(null);
      const localPaper = loadLocalPaperTradingStateSync();
      memoryPaperStore.init(localPaper.orders, localPaper.balance, localPaper.initialBalance);
      latestPaperRef.current = {
        balance: localPaper.balance,
        initialBalance: localPaper.initialBalance,
        orders: localPaper.orders,
      };
      setPaperBalance(localPaper.balance);
      setPaperInitialBalance(localPaper.initialBalance);
      setPaperOrders(localPaper.orders);
      hasHydratedIdbRef.current = false;

      void loadPaperTradingStateFromIdb().then((idbState) => {
        if (!reg.activeRun || myGen !== authSessionGenRef.current) {
          hasHydratedIdbRef.current = true;
          return;
        }
        if (idbState) {
          const idbUpdatedAt = idbState.updatedAtMs ?? 0;
          const liveSnap = latestPaperRef.current;
          const mergedOrders = mergePaperOrderLists(liveSnap.orders, idbState.orders);
          const adoptIdbBalance =
            !guestMutatedBeforeIdbRef.current &&
            (idbState.orders.length > liveSnap.orders.length ||
              idbUpdatedAt >= (localPaper.updatedAtMs ?? 0));
          const nextBalance = adoptIdbBalance ? idbState.balance : liveSnap.balance;
          const nextInitial = adoptIdbBalance
            ? idbState.initialBalance
            : liveSnap.initialBalance;
          memoryPaperStore.init(mergedOrders, nextBalance, nextInitial);
          latestPaperRef.current = {
            balance: nextBalance,
            initialBalance: nextInitial,
            orders: mergedOrders,
          };
          setPaperBalance(nextBalance);
          setPaperInitialBalance(nextInitial);
          setPaperOrders(mergedOrders);
        }
        hasHydratedIdbRef.current = true;
      });

      const guestLocalInd = loadLocalIndicatorsSync();
      if (guestLocalInd && !userMutatedIndicatorsRef.current) {
        hasSavedIndicatorsTierRef.current = true;
        applyHydratedIndicators(guestLocalInd.indicators);
      }

      const guestWlTombstones = loadWatchlistDeletedSync('guest');
      const guestIndTombstones = loadIndicatorsDeletedSync('guest');

      void loadWorkspaceBackupFromIdb('guest').then((backup) => {
        if (!reg.activeRun || myGen !== authSessionGenRef.current || !backup) return;

        let hasLsActivity = false;
        try { hasLsActivity = typeof window !== 'undefined' && Boolean(window.localStorage.getItem(LOCAL_LAST_ACTIVITY_KEY)); } catch { hasLsActivity = false; }
        if (!hasLsActivity && !userMutatedWorkspaceRef.current && backup.symbol) {
          setSymbol(backup.symbol);
          setMarket(backup.market === 'futures' ? 'futures' : 'spot');
          if (backup.timeframe) setTimeframe(backup.timeframe as Timeframe);
        }

        if (backup.candleColorsJson && !userMutatedCandleColorsRef.current) {
          let hasLsColors = false;
          try { hasLsColors = typeof window !== 'undefined' && Boolean(window.localStorage.getItem(LOCAL_CANDLE_COLORS_KEY)); } catch { hasLsColors = false; }
          if (!hasLsColors) {
            try {
              const parsedColors = sanitizeCandleColors(JSON.parse(backup.candleColorsJson));
              setCandleColors(parsedColors);
              saveCandleColorsSync(parsedColors);
            } catch {
              // Ignore malformed candle colors backup
            }
          }
        }

        if (backup.watchlistJson && !userMutatedWatchlistRef.current) {
          try {
            const parsedWl = JSON.parse(backup.watchlistJson) as unknown;
            if (Array.isArray(parsedWl)) {
              const idbWl = sanitizeLocalWatchlistItems(parsedWl);
              const lsWl = getLocalFavorites().map((f) => ({
                id: `${f.symbol}_${f.market}`,
                symbol: f.symbol,
                market: f.market,
                note: '',
                updatedAtMs: 0,
              }));
              const mergedGuestWl = mergeWatchlistItemsAcrossTiers(
                [lsWl, idbWl],
                guestWlTombstones
              );
              const targets = mergedGuestWl.map((w) => ({ symbol: w.symbol, market: w.market }));
              latestLocalFavoritesRef.current = targets;
              setLocalFavoritesState(targets);
              setLocalFavorites(targets);
            }
          } catch {
            // Ignore malformed guest watchlist backup
          }
        }

        if (!userMutatedIndicatorsRef.current && backup.indicatorsJson) {
          try {
            const parsedInd = JSON.parse(backup.indicatorsJson) as unknown;
            if (Array.isArray(parsedInd)) {
              const idbInds = filterValidIndicators(parsedInd);
              const mergedGuestInds = guestLocalInd
                ? mergeIndicatorInstancesAcrossTiers(
                    [
                      { items: guestLocalInd.indicators, updatedAtMs: guestLocalInd.updatedAtMs },
                      { items: idbInds, updatedAtMs: backup.updatedAtMs ?? 0 },
                    ],
                    guestIndTombstones
                  )
                : idbInds;
              hasSavedIndicatorsTierRef.current = true;
              applyHydratedIndicators(mergedGuestInds);
              saveLocalIndicatorsSync({
                indicators: mergedGuestInds,
                updatedAtMs: Math.max(guestLocalInd?.updatedAtMs ?? 0, backup.updatedAtMs ?? Date.now()),
                dirtyLocalSave: false,
              });
            }
          } catch {
            // Ignore malformed IDB backup
          }
        }
      });
      return;
    }

    if (!nextUser.isLocalAccount) {
      setUser(nextUser);
      latestUserRef.current = nextUser;
      setAuthLoading(false);
      setSyncStatus('local');
      setSyncError(null);
      setLocalNotice(null);
      return;
    }

    setUser(nextUser);
    latestUserRef.current = nextUser;
    setAuthLoading(false);
    setSyncStatus('saving');
    setSyncError(null);
    setLocalNotice(null);

    // Phase 1 (<2ms): Scope Memory RAM & hydrate fast user-scoped local snapshots
    const scopedLocalPref = loadLocalWorkspacePrefSync(nextUser.uid);
    if (scopedLocalPref && !userMutatedWorkspaceRef.current) {
      isHydratingWorkspaceRef.current = true;
      setSymbol(scopedLocalPref.symbol);
      setMarket(scopedLocalPref.market);
      setTimeframe(
        resolveTimeframeForMarket(scopedLocalPref.timeframe as Timeframe, scopedLocalPref.market)
      );
      if (scopedLocalPref.candleColorsJson && !userMutatedCandleColorsRef.current) {
        try {
          setCandleColors(sanitizeCandleColors(JSON.parse(scopedLocalPref.candleColorsJson)));
        } catch {
          // Ignore
        }
      }
      setTimeout(() => {
        isHydratingWorkspaceRef.current = false;
      }, 0);
    }
    hydratedScopedWorkspaceUidRef.current = nextUser.uid;

    const scopedLocalIndicators = loadLocalIndicatorsSync(nextUser.uid);
    if (scopedLocalIndicators) {
      hasSavedIndicatorsTierRef.current = true;
      applyHydratedIndicators(scopedLocalIndicators.indicators);
    }

    const wlTombstonesInit = loadWatchlistDeletedSync(nextUser.uid);
    const scopedLocalWatchlist = loadLocalWatchlistSync(nextUser.uid);
    const guestSeedWl = getLocalFavorites().map((f) => ({
      id: `${f.symbol}_${f.market}`,
      symbol: f.symbol,
      market: f.market,
      note: '',
      updatedAtMs: 0,
    }));
    const phase1Watchlist = mergeWatchlistItemsAcrossTiers(
      [scopedLocalWatchlist?.items ?? [], guestSeedWl],
      wlTombstonesInit
    );
    if (phase1Watchlist.length > 0 || scopedLocalWatchlist) {
      latestWatchlistRef.current = phase1Watchlist;
      setWatchlist(phase1Watchlist);
    }

    memoryPaperStore.setScope(nextUser.uid);
    const scopedLocalPaper = loadLocalPaperTradingStateSync(nextUser.uid);
    memoryPaperStore.init(
      scopedLocalPaper.orders,
      scopedLocalPaper.balance,
      scopedLocalPaper.initialBalance
    );
    latestPaperRef.current = {
      balance: scopedLocalPaper.balance,
      initialBalance: scopedLocalPaper.initialBalance,
      orders: scopedLocalPaper.orders,
    };
    setPaperBalance(scopedLocalPaper.balance);
    setPaperInitialBalance(scopedLocalPaper.initialBalance);
    setPaperOrders(scopedLocalPaper.orders);
    hasHydratedIdbRef.current = false;

    // Phase 2 (~5ms): Hydrate full unlimited dataset from user-scoped IndexedDB
    const idbPaperPromise = withIdbTimeout(loadPaperTradingStateFromIdb(nextUser.uid));
    const idbWorkspacePromise = withIdbTimeout(loadWorkspaceBackupFromIdb(nextUser.uid));

    void idbPaperPromise.then((idbState) => {
      if (
        !reg.activeRun ||
        myGen !== authSessionGenRef.current ||
        auth.currentUser?.uid !== nextUser.uid
      ) {
        return;
      }
      if (idbState) {
        const liveSnap = latestPaperRef.current;
        const mergedOrders = mergePaperOrderLists(liveSnap.orders, idbState.orders);
        const localPaperAlreadyHydrated = localDbHydratedUidRef.current === nextUser.uid;
        const adoptIdbBalance =
          !localPaperAlreadyHydrated &&
          ((idbState.updatedAtMs ?? 0) >= (scopedLocalPaper.updatedAtMs ?? 0) ||
            idbState.orders.length > liveSnap.orders.length);
        const nextBal = adoptIdbBalance ? idbState.balance : liveSnap.balance;
        const nextInit = adoptIdbBalance ? idbState.initialBalance : liveSnap.initialBalance;
        memoryPaperStore.init(mergedOrders, nextBal, nextInit);
        latestPaperRef.current = {
          balance: nextBal,
          initialBalance: nextInit,
          orders: mergedOrders,
        };
        setPaperBalance(nextBal);
        setPaperInitialBalance(nextInit);
        setPaperOrders(mergedOrders);
      }
      hasHydratedIdbRef.current = true;
    });

    void idbWorkspacePromise.then((wsBackup) => {
      if (
        !reg.activeRun ||
        myGen !== authSessionGenRef.current ||
        auth.currentUser?.uid !== nextUser.uid ||
        !wsBackup
      ) {
        return;
      }
      if (
        !hasWorkspaceSnapshotRef.current &&
        !userMutatedWorkspaceRef.current &&
        (!scopedLocalPref || (wsBackup.updatedAtMs ?? 0) > scopedLocalPref.updatedAtMs)
      ) {
        setSymbol((prev) => (prev === wsBackup.symbol ? prev : wsBackup.symbol));
        setMarket((prev) =>
          wsBackup.market === 'futures' || wsBackup.market === 'spot' ? wsBackup.market : prev
        );
        setTimeframe((prev) => (wsBackup.timeframe ? (wsBackup.timeframe as Timeframe) : prev));
      }
      if (
        wsBackup.candleColorsJson &&
        !userMutatedCandleColorsRef.current &&
        (!scopedLocalPref?.candleColorsJson ||
          (wsBackup.updatedAtMs ?? 0) > (scopedLocalPref?.updatedAtMs ?? 0))
      ) {
        try {
          setCandleColors(sanitizeCandleColors(JSON.parse(wsBackup.candleColorsJson)));
        } catch {
          // Ignore malformed candleColors IDB backup
        }
      }
      const latestLocalInd = loadLocalIndicatorsSync(nextUser.uid);
      if (
        !hasIndicatorsSnapshotRef.current &&
        !userMutatedIndicatorsRef.current &&
        wsBackup.indicatorsJson
      ) {
        try {
          const parsedInd = JSON.parse(wsBackup.indicatorsJson) as unknown;
          if (Array.isArray(parsedInd)) {
            const idbInds = filterValidIndicators(parsedInd);
            const indTombstones = loadIndicatorsDeletedSync(nextUser.uid);
            const merged = latestLocalInd
              ? mergeIndicatorInstancesAcrossTiers(
                  [
                    { items: latestIndicatorsRef.current, updatedAtMs: latestLocalInd.updatedAtMs },
                    { items: idbInds, updatedAtMs: wsBackup.updatedAtMs ?? 0 },
                  ],
                  indTombstones
                )
              : idbInds;
            hasSavedIndicatorsTierRef.current = true;
            const clean = applyHydratedIndicators(merged);
            saveLocalIndicatorsSync(
              {
                indicators: clean,
                updatedAtMs: Math.max(latestLocalInd?.updatedAtMs ?? 0, wsBackup.updatedAtMs || Date.now()),
                dirtyLocalSave: Boolean(latestLocalInd?.dirtyLocalSave),
              },
              nextUser.uid
            );
          }
        } catch {
          // Ignore malformed IDB backup
        }
      }
      if (wsBackup.watchlistJson && !userMutatedWatchlistRef.current) {
        try {
          const parsedWl = JSON.parse(wsBackup.watchlistJson) as unknown;
          if (Array.isArray(parsedWl)) {
            const idbWl = sanitizeLocalWatchlistItems(parsedWl);
            const curTombstones = loadWatchlistDeletedSync(nextUser.uid);
            const mergedWl = mergeWatchlistItemsAcrossTiers(
              [latestWatchlistRef.current, idbWl],
              curTombstones
            );
            latestWatchlistRef.current = mergedWl;
            setWatchlist(mergedWl);
            saveLocalWatchlistSync(
              {
                items: mergedWl,
                updatedAtMs: Math.max(
                  loadLocalWatchlistSync(nextUser.uid)?.updatedAtMs ?? 0,
                  wsBackup.updatedAtMs || Date.now()
                ),
                dirtyLocalSave: Boolean(loadLocalWatchlistSync(nextUser.uid)?.dirtyLocalSave),
              },
              nextUser.uid
            );
          }
        } catch {
          // Ignore malformed IDB backup
        }
      }
    });

    // Phase 3: Flush queued local mutations and reconcile device-local storage copies
    // (IndexedDB, LocalStorage, and runtime memory) and restore missing local records safely.
    void (async () => {
      resetLocalDbBackoff();
      const [, idbPaper, wsBackup] = await Promise.all([
        flushLocalWrites(nextUser.uid).catch(() => false),
        idbPaperPromise,
        idbWorkspacePromise,
      ]);

      const localUid = nextUser.uid;
      if (
        !reg.activeRun ||
        myGen !== authSessionGenRef.current ||
        auth.currentUser?.uid !== nextUser.uid
      ) {
        return;
      }

      const [localPaperRes, localWorkspaceRes, localSnapshotRes] = await Promise.allSettled([
        fetchLocalPaperState(localUid),
        fetchLocalWorkspace(localUid),
        fetchAllLocalWorkspaceOnce(nextUser.uid),
      ]);

      if (
        !reg.activeRun ||
        myGen !== authSessionGenRef.current ||
        auth.currentUser?.uid !== nextUser.uid
      ) {
        return;
      }

      const storedPaper = localPaperRes.status === 'fulfilled' ? localPaperRes.value : null;
      const storedWorkspace = localWorkspaceRes.status === 'fulfilled' ? localWorkspaceRes.value : null;
      const localSnapshot = localSnapshotRes.status === 'fulfilled' ? localSnapshotRes.value : null;

      // 1. PAPER TRADING: Aggregate orders from local runtime, IndexedDB and LocalStorage backups
      const liveSnap = latestPaperRef.current;
      let mergedOrders = liveSnap.orders;
      if (idbPaper && idbPaper.orders.length > 0) {
        mergedOrders = mergePaperOrderLists(mergedOrders, idbPaper.orders);
      }
      if (storedPaper && storedPaper.orders.length > 0) {
        mergedOrders = mergePaperOrderLists(mergedOrders, storedPaper.orders);
      }
      if (localSnapshot && localSnapshot.paperOrders.length > 0) {
        mergedOrders = mergePaperOrderLists(mergedOrders, localSnapshot.paperOrders);
      }
      const finalMergedOrders = mergedOrders.map(
        (o) => recentlySettledOrdersRef.current.get(o.orderId) ?? o
      );

      if (storedPaper) {
        localDbHydratedUidRef.current = nextUser.uid;
      }

      const localPaperAccount = localSnapshot?.paperAccount ?? null;
      const localHasPending =
        hasPendingLocalPaperWrite(nextUser.uid) || recentlySettledOrdersRef.current.size > 0;
      const localIsCustom =
        liveSnap.balance !== 10000 ||
        liveSnap.initialBalance !== 10000 ||
        liveSnap.orders.length > 0 ||
        (idbPaper !== null &&
          (idbPaper.balance !== 10000 ||
            idbPaper.initialBalance !== 10000 ||
            idbPaper.orders.length > 0));
      const localSeedBal =
        idbPaper &&
        ((idbPaper.updatedAtMs ?? 0) >= (scopedLocalPaper.updatedAtMs ?? 0) ||
          idbPaper.orders.length > scopedLocalPaper.orders.length)
          ? idbPaper.balance
          : liveSnap.balance;
      const localSeedInit =
        idbPaper &&
        ((idbPaper.updatedAtMs ?? 0) >= (scopedLocalPaper.updatedAtMs ?? 0) ||
          idbPaper.orders.length > scopedLocalPaper.orders.length)
          ? idbPaper.initialBalance
          : liveSnap.initialBalance;

      const storedPaperIsCustom = Boolean(
        storedPaper &&
          (storedPaper.balance !== 10000 ||
            storedPaper.initialBalance !== 10000 ||
            storedPaper.orders.length > 0)
      );
      const localAccountIsCustom = Boolean(
        localPaperAccount && (localPaperAccount.balance !== 10000 || localPaperAccount.initialBalance !== 10000)
      );

      let nextBal = localSeedBal;
      let nextInit = localSeedInit;
      if (localHasPending) {
        nextBal = localSeedBal;
        nextInit = localSeedInit;
      } else if (storedPaperIsCustom && storedPaper) {
        nextBal = storedPaper.balance;
        nextInit = storedPaper.initialBalance;
      } else if (localAccountIsCustom && localPaperAccount) {
        nextBal = localPaperAccount.balance;
        nextInit = localPaperAccount.initialBalance;
      } else if (localIsCustom) {
        nextBal = localSeedBal;
        nextInit = localSeedInit;
      } else if (storedPaper) {
        nextBal = storedPaper.balance;
        nextInit = storedPaper.initialBalance;
      } else if (localPaperAccount) {
        nextBal = localPaperAccount.balance;
        nextInit = localPaperAccount.initialBalance;
      }

      memoryPaperStore.init(finalMergedOrders, nextBal, nextInit);
      latestPaperRef.current = {
        balance: nextBal,
        initialBalance: nextInit,
        orders: finalMergedOrders,
      };
      setPaperBalance(nextBal);
      setPaperInitialBalance(nextInit);
      setPaperOrders(finalMergedOrders);
      saveLocalPaperTradingStateDual(
        {
          balance: nextBal,
          initialBalance: nextInit,
          orders: finalMergedOrders,
          updatedAtMs: Date.now(),
        },
        nextUser.uid
      );

      // Backfill database lokal if missing orders or balance differs from merged state
      if (storedPaper) {
        const storedIds = new Set(storedPaper.orders.map((o) => o.orderId));
        const missingInLocalLedger = finalMergedOrders.filter((o) => !storedIds.has(o.orderId));
        const balanceDiffers =
          storedPaper.balance !== nextBal || storedPaper.initialBalance !== nextInit;
        if (missingInLocalLedger.length > 0 || balanceDiffers) {
          persistPaperLocal(nextUser, {
            balance: nextBal,
            initialBalance: nextInit,
            orders: missingInLocalLedger,
            auditAction: 'MERGE_LOCAL_RECORDS',
          });
        }
      } else if (finalMergedOrders.length > 0 || nextBal !== 10000 || nextInit !== 10000) {
        persistPaperLocal(nextUser, {
          balance: nextBal,
          initialBalance: nextInit,
          orders: finalMergedOrders,
          auditAction: 'BACKFILL_LOCAL_RECORDS',
        });
      }

      if (!localPaperAccount || localPaperAccount.balance !== nextBal || localPaperAccount.initialBalance !== nextInit) {
        void enqueuePaperWrite(() =>
          saveLocalPaperAccountBalance(nextUser.uid, nextBal, nextInit)
        ).catch(() => undefined);
      }

      // 2. INDICATORS: Aggregate from all local persisted copies
      const latestLocalInd = loadLocalIndicatorsSync(nextUser.uid);
      let idbInds: IndicatorInstance[] | null = null;
      if (wsBackup?.indicatorsJson) {
        try {
          const parsed = JSON.parse(wsBackup.indicatorsJson) as unknown;
          if (Array.isArray(parsed)) idbInds = filterValidIndicators(parsed);
        } catch {
          // Ignore malformed JSON
        }
      }
      let workspaceBackupIndicators: IndicatorInstance[] | null = null;
      if (storedWorkspace?.indicatorsJson) {
        try {
          const parsed = JSON.parse(storedWorkspace.indicatorsJson) as unknown;
          if (Array.isArray(parsed)) workspaceBackupIndicators = filterValidIndicators(parsed);
        } catch {
          // Ignore malformed JSON
        }
      }
      const localSnapshotIndicators = localSnapshot?.indicators ?? null;
      if (localSnapshot && localSnapshot.indicatorSigs.size > 0 && knownLocalIndicatorSigsRef.current.size === 0) {
        knownLocalIndicatorSigsRef.current = localSnapshot.indicatorSigs;
      }

      const indTombstones = loadIndicatorsDeletedSync(nextUser.uid);
      const indicatorSources: IndicatorTierSource[] = [];
      if (latestLocalInd || userMutatedIndicatorsRef.current) {
        indicatorSources.push({
          items: latestIndicatorsRef.current,
          updatedAtMs: latestLocalInd?.updatedAtMs ?? Date.now(),
        });
      }
      if (idbInds !== null) {
        indicatorSources.push({
          items: idbInds,
          updatedAtMs: wsBackup?.updatedAtMs ?? 0,
        });
      }
      if (workspaceBackupIndicators !== null) {
        indicatorSources.push({
          items: workspaceBackupIndicators,
          updatedAtMs: storedWorkspace?.updatedAtMs ?? 0,
        });
      }
      if (localSnapshotIndicators !== null) {
        indicatorSources.push({
          items: localSnapshotIndicators,
          updatedAtMs: 0,
        });
      }

      const hasAnySavedIndicators = indicatorSources.length > 0;
      hasSavedIndicatorsTierRef.current = hasAnySavedIndicators;

      const mergedInds = hasAnySavedIndicators
        ? mergeIndicatorInstancesAcrossTiers(indicatorSources, indTombstones)
        : latestIndicatorsRef.current;

      isHydratingIndicatorsRef.current = true;
      hasIndicatorsSnapshotRef.current = true;
      hasSettledAuthIndicatorsHydrationRef.current = true;
      const cleanMergedInds = applyHydratedIndicators(mergedInds);
      const mergedIndSig = computeIndicatorsListSignature(cleanMergedInds);
      const snapshotIndicatorSignature = localSnapshotIndicators ? computeIndicatorsListSignature(localSnapshotIndicators) : '';
      saveLocalIndicatorsSync(
        {
          indicators: cleanMergedInds,
          updatedAtMs: Date.now(),
          dirtyLocalSave: mergedIndSig !== snapshotIndicatorSignature,
        },
        nextUser.uid
      );
      setTimeout(() => {
        isHydratingIndicatorsRef.current = false;
      }, 0);

      if (localSnapshotIndicators === null || mergedIndSig !== snapshotIndicatorSignature) {
        void saveLocalIndicatorsToDb(
          nextUser.uid,
          cleanMergedInds,
          knownLocalIndicatorSigsRef.current
        )
          .then((nextSigs) => {
            knownLocalIndicatorSigsRef.current = nextSigs;
            if (computeIndicatorsListSignature(latestIndicatorsRef.current) === mergedIndSig) {
              lastPersistedIndicatorsSigRef.current = mergedIndSig;
              saveLocalIndicatorsSync(
                {
                  indicators: latestIndicatorsRef.current,
                  updatedAtMs: Date.now(),
                  dirtyLocalSave: false,
                },
                nextUser.uid
              );
            }
          })
          .catch(() => undefined);
      } else if (mergedIndSig === snapshotIndicatorSignature) {
        lastPersistedIndicatorsSigRef.current = mergedIndSig;
      }

      // 3. WATCHLIST: Merge local IndexedDB, LocalStorage and guest favourites
      const wlTombstones = loadWatchlistDeletedSync(nextUser.uid);
      const latestLocalWl = loadLocalWatchlistSync(nextUser.uid)?.items ?? [];
      let idbWl: WatchlistRecord[] = [];
      if (wsBackup?.watchlistJson) {
        try {
          const parsed = JSON.parse(wsBackup.watchlistJson) as unknown;
          if (Array.isArray(parsed)) idbWl = sanitizeLocalWatchlistItems(parsed);
        } catch {
          // Ignore malformed JSON
        }
      }
      let workspaceBackupWatchlist: WatchlistRecord[] = [];
      if (storedWorkspace?.watchlistJson) {
        try {
          const parsed = JSON.parse(storedWorkspace.watchlistJson) as unknown;
          if (Array.isArray(parsed)) workspaceBackupWatchlist = sanitizeLocalWatchlistItems(parsed);
        } catch {
          // Ignore malformed JSON
        }
      }
      const localSnapshotWatchlist = localSnapshot?.watchlist ?? [];
      const guestWl = getLocalFavorites().map((f) => ({
        id: `${f.symbol}_${f.market}`,
        symbol: f.symbol,
        market: f.market,
        note: '',
        updatedAtMs: 0,
      }));

      const mergedWl = mergeWatchlistItemsAcrossTiers(
        [latestWatchlistRef.current, latestLocalWl, idbWl, workspaceBackupWatchlist, localSnapshotWatchlist, guestWl],
        wlTombstones
      );
      mergedGuestFavoritesRef.current = nextUser.uid;
      latestWatchlistRef.current = mergedWl;
      setWatchlist(mergedWl);
      saveLocalWatchlistSync(
        {
          items: mergedWl,
          updatedAtMs: Date.now(),
          dirtyLocalSave: false,
        },
        nextUser.uid
      );

      if (true) {
        const snapshotWatchlistKeys = new Set(localSnapshotWatchlist.map((w) => `${w.symbol}_${w.market}`));
        for (const item of mergedWl) {
          if (!snapshotWatchlistKeys.has(`${item.symbol}_${item.market}`)) {
            void upsertLocalWatchlistItem(nextUser.uid, item.symbol, item.market, item.note).catch(
              () => undefined
            );
          }
        }
      }

      // 4. WORKSPACE PREFERENCES & CANDLE COLORS across ALL tiers
      const localWsMeta = loadLocalWorkspacePrefSync(nextUser.uid);
      let resolvedSymbol = latestLocalStateRef.current.symbol;
      let resolvedMarket = latestLocalStateRef.current.market;
      let resolvedTimeframe = latestLocalStateRef.current.timeframe;
      let resolvedColors = latestCandleColorsRef.current;

      if (!userMutatedWorkspaceRef.current && !localWsMeta?.dirtyLocalSave) {
        if (storedWorkspace && storedWorkspace.symbol) {
          resolvedSymbol = storedWorkspace.symbol;
          resolvedMarket = storedWorkspace.market === 'futures' ? 'futures' : 'spot';
          resolvedTimeframe = (storedWorkspace.timeframe as Timeframe) || '15m';
        } else if (localSnapshot?.workspace) {
          resolvedSymbol = localSnapshot.workspace.symbol;
          resolvedMarket = localSnapshot.workspace.market;
          resolvedTimeframe = localSnapshot.workspace.timeframe;
        } else if (wsBackup?.symbol) {
          resolvedSymbol = wsBackup.symbol;
          resolvedMarket = wsBackup.market === 'futures' ? 'futures' : 'spot';
          resolvedTimeframe = (wsBackup.timeframe as Timeframe) || '15m';
        } else if (localWsMeta?.symbol) {
          resolvedSymbol = localWsMeta.symbol;
          resolvedMarket = localWsMeta.market;
          resolvedTimeframe = localWsMeta.timeframe as Timeframe;
        }
      }

      if (!userMutatedCandleColorsRef.current) {
        const colorCandidateJson =
          storedWorkspace?.candleColorsJson ??
          wsBackup?.candleColorsJson ??
          localWsMeta?.candleColorsJson;
        if (colorCandidateJson) {
          try {
            resolvedColors = sanitizeCandleColors(JSON.parse(colorCandidateJson));
          } catch {
            // Ignore malformed JSON
          }
        }
      }

      resolvedTimeframe = resolveTimeframeForMarket(resolvedTimeframe, resolvedMarket);
      isHydratingWorkspaceRef.current = true;
      hasWorkspaceSnapshotRef.current = true;
      setSymbol(resolvedSymbol);
      setMarket(resolvedMarket);
      setTimeframe(resolvedTimeframe);
      setCandleColors(resolvedColors);
      setLastActivity({
        symbol: resolvedSymbol,
        market: resolvedMarket,
        timeframe: resolvedTimeframe,
      });
      saveCandleColorsSync(resolvedColors);
      const resolvedColorsJson = JSON.stringify(resolvedColors);
      saveLocalWorkspacePrefSync(
        {
          symbol: resolvedSymbol,
          market: resolvedMarket,
          timeframe: resolvedTimeframe,
          candleColorsJson: resolvedColorsJson,
          updatedAtMs: Date.now(),
          dirtyLocalSave: false,
        },
        nextUser.uid
      );
      setTimeout(() => {
        isHydratingWorkspaceRef.current = false;
      }, 0);

      const resolvedIndJson = JSON.stringify(mergedInds);
      const resolvedWlJson = JSON.stringify(mergedWl);
      void saveWorkspaceBackupToIdb(nextUser.uid, {
        symbol: resolvedSymbol,
        market: resolvedMarket,
        timeframe: resolvedTimeframe,
        indicatorsJson: resolvedIndJson,
        watchlistJson: resolvedWlJson,
        candleColorsJson: resolvedColorsJson,
        updatedAtMs: Date.now(),
      });

      const workspaceBackupIndicatorSignature = workspaceBackupIndicators ? computeIndicatorsListSignature(workspaceBackupIndicators) : '';
      const workspaceBackupWatchlistIds = new Set(workspaceBackupWatchlist.map((w) => w.id));
      const missingWorkspaceBackupWatchlistItems = mergedWl.some((w) => !workspaceBackupWatchlistIds.has(w.id));
      if (
        !storedWorkspace ||
        workspaceBackupIndicatorSignature !== mergedIndSig ||
        missingWorkspaceBackupWatchlistItems ||
        !storedWorkspace.candleColorsJson
      ) {
        enqueueLocalWorkspaceWrite(nextUser.uid, {
          symbol: resolvedSymbol,
          market: resolvedMarket,
          timeframe: resolvedTimeframe,
          indicatorsJson: resolvedIndJson,
          watchlistJson: resolvedWlJson,
          candleColorsJson: resolvedColorsJson,
        });
        void flushLocalWrites(nextUser.uid).catch(() => undefined);
      }

      // Workspace lokal telah direkonsiliasi. Penulisan lokal
      // hanya dianggap selesai setelah IndexedDB atau LocalStorage mengonfirmasi penulisan.
      setSyncStatus('local');
      setSyncError(null);
      setLocalNotice('Data lokal siap dan tersimpan pada perangkat.');
    })().catch(() => {
      setSyncStatus('local');
      setSyncError(null);
      setLocalNotice('Database lokal belum dapat dimuat sepenuhnya. Periksa ruang penyimpanan perangkat.');
    });


    const attachSubscriptions = createAttachLocalSubscriptions({
      reg,
      myGen,
      nextUser,
      applyHydratedIndicators,
      ...shell,
      ...paper,
      ...account,
    });

    attachLocalSubscriptionsRef.current = attachSubscriptions;

    ensureLocalProfile(nextUser)
      .catch(() => {
        if (!reg.activeRun || myGen !== authSessionGenRef.current) return;
        setSyncStatus('local');
        setSyncError(null);
        setLocalNotice('Profil lokal belum dapat diperbarui. Periksa izin penyimpanan perangkat.');
      })
      .finally(() => {
        attachSubscriptions();
      });
  };
}
