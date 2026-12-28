import { useEffect } from 'react';
import { auth } from '../services/localAuth';
import {
  ensureLocalProfile,
  saveLocalWorkspacePreference,
  upsertLocalWatchlistItem,
} from '../services/localWorkspaceDb';
import {
  fetchLocalPaperState,
  flushLocalWrites,
  resetLocalDbBackoff,
  shouldSkipLocalDbAttempt,
} from '../services/localPersistence';
import {
  loadLocalIndicatorsSync,
  loadLocalWatchlistSync,
  loadLocalWorkspacePrefSync,
  mergePaperOrderLists,
  saveLocalIndicatorsSync,
  saveLocalPaperTradingStateDual,
  saveLocalWatchlistSync,
  saveLocalWorkspacePrefSync,
} from '../services/paperStorage';
import {
  computeIndicatorsListSignature,
  saveLocalIndicatorsToDb,
} from '../services/localWorkspaceDb';
import { memoryPaperStore } from '../services/localPersistence';
import type { useTerminalShellState } from './useTerminalShellState';
import type { usePaperTradingState } from './usePaperTradingState';
import type { useAccountWorkspaceState } from './useAccountWorkspaceState';

type ShellApi = ReturnType<typeof useTerminalShellState>;
type PaperApi = ReturnType<typeof usePaperTradingState>;
type AccountApi = ReturnType<typeof useAccountWorkspaceState>;

export interface LocalRecoveryDeps {
  shell: ShellApi;
  paper: PaperApi;
  account: AccountApi;
}

/**
 * Continuous device-local persistence recovery loop: reconcile IndexedDB and
 * LocalStorage snapshots.
 */
export function useLocalRecovery(deps: LocalRecoveryDeps): void {
  const { shell, paper, account } = deps;
  const { finInstrumentRef, latestIndicatorsRef } = shell;
  const {
    latestPaperRef,
    setPaperBalance,
    setPaperInitialBalance,
    setPaperOrders,
    localDbHydratedUidRef,
    attachLocalSubscriptionsRef,
    localAttachedUidRef,
  } = paper;
  const {
    user,
    setSyncStatus,
    setSyncError,
    setLocalNotice,
    latestLocalStateRef,
    lastPersistedWorkspaceSigRef,
    latestCandleColorsRef,
    hasWorkspaceSnapshotRef,
    hasIndicatorsSnapshotRef,
    knownLocalIndicatorSigsRef,
    lastPersistedIndicatorsSigRef,
    latestWatchlistRef,
  } = account;
  // Continuous device-local persistence recovery loop: reconcile IndexedDB and LocalStorage snapshots
  useEffect(() => {
    if (!user || !user.isLocalAccount) return;
    let cancelled = false;
    let recoveryInFlight = false;

    const runAutoRecovery = async () => {
      if (cancelled || recoveryInFlight || auth.currentUser?.uid !== user.uid) return;
      recoveryInFlight = true;
      try {
        // 1. Flush queued device-local writes automatically
        if (!shouldSkipLocalDbAttempt()) {
          await flushLocalWrites(user.uid).catch(() => false);
        }

        // If initial login could not hydrate local paper state, retry reading the device database
        if (!cancelled && localDbHydratedUidRef.current !== user.uid && !shouldSkipLocalDbAttempt()) {
          if (!cancelled) {
            const storedPaper = await fetchLocalPaperState(user.uid).catch(() => null);
            if (storedPaper && !cancelled) {
              localDbHydratedUidRef.current = user.uid;
              const snap = latestPaperRef.current;
              const merged = mergePaperOrderLists(snap.orders, storedPaper.orders);
              const nextBal =
                snap.balance !== 10000 || snap.orders.length > storedPaper.orders.length
                  ? snap.balance
                  : storedPaper.balance;
              const nextInit =
                snap.initialBalance !== 10000 || snap.orders.length > storedPaper.orders.length
                  ? snap.initialBalance
                  : storedPaper.initialBalance;
              if (
                merged.length !== snap.orders.length ||
                nextBal !== snap.balance ||
                nextInit !== snap.initialBalance
              ) {
                memoryPaperStore.init(merged, nextBal, nextInit);
                latestPaperRef.current = {
                  balance: nextBal,
                  initialBalance: nextInit,
                  orders: merged,
                };
                setPaperBalance(nextBal);
                setPaperInitialBalance(nextInit);
                setPaperOrders(merged);
                saveLocalPaperTradingStateDual(
                  {
                    balance: nextBal,
                    initialBalance: nextInit,
                    orders: merged,
                    updatedAtMs: Date.now(),
                  },
                  user.uid
                );
              }
            }
          }
        }

        if (cancelled) return;

        // 2. Check if local database became available after 'unavailable' cooldown or daily UTC quota reset
        if (true) {
          await ensureLocalProfile(user).catch(() => {});
          if (cancelled) return;

          if (localAttachedUidRef.current !== user.uid) {
            attachLocalSubscriptionsRef.current?.();
          }

          const localWs = loadLocalWorkspacePrefSync(user.uid);
          const snap = latestLocalStateRef.current;
          const wsSig = `${snap.symbol}|${snap.market}|${snap.timeframe}`;
          if (finInstrumentRef.current) {
            // jangan menulis snapshot aset sumber katalog ke basis lokal.
          } else if (localWs?.dirtyLocalSave || (hasWorkspaceSnapshotRef.current && wsSig !== lastPersistedWorkspaceSigRef.current)) {
            await saveLocalWorkspacePreference(user.uid, {
              symbol: snap.symbol,
              market: snap.market,
              timeframe: snap.timeframe,
            })
              .then(() => {
                lastPersistedWorkspaceSigRef.current = wsSig;
                saveLocalWorkspacePrefSync(
                  {
                    symbol: snap.symbol,
                    market: snap.market,
                    timeframe: snap.timeframe,
                    candleColorsJson: JSON.stringify(latestCandleColorsRef.current),
                    updatedAtMs: Date.now(),
                    dirtyLocalSave: false,
                  },
                  user.uid
                );
              })
              .catch(() => undefined);
          }

          const localInd = loadLocalIndicatorsSync(user.uid);
          const curInds = latestIndicatorsRef.current;
          const indSig = computeIndicatorsListSignature(curInds);
          if (localInd?.dirtyLocalSave || (hasIndicatorsSnapshotRef.current && indSig !== lastPersistedIndicatorsSigRef.current)) {
            await saveLocalIndicatorsToDb(user.uid, curInds, knownLocalIndicatorSigsRef.current)
              .then((nextSigs) => {
                knownLocalIndicatorSigsRef.current = nextSigs;
                if (computeIndicatorsListSignature(latestIndicatorsRef.current) === indSig) {
                  lastPersistedIndicatorsSigRef.current = indSig;
                  saveLocalIndicatorsSync(
                    {
                      indicators: latestIndicatorsRef.current,
                      updatedAtMs: Date.now(),
                      dirtyLocalSave: false,
                    },
                    user.uid
                  );
                }
              })
              .catch(() => undefined);
          }

          const localWl = loadLocalWatchlistSync(user.uid);
          if (localWl?.dirtyLocalSave) {
            for (const item of latestWatchlistRef.current) {
              await upsertLocalWatchlistItem(user.uid, item.symbol, item.market, item.note).catch(
                () => undefined
              );
            }
            saveLocalWatchlistSync(
              {
                items: latestWatchlistRef.current,
                updatedAtMs: Date.now(),
                dirtyLocalSave: false,
              },
              user.uid
            );
          }
        }
      } finally {
        recoveryInFlight = false;
      }
    };

    const onOnline = () => {
      resetLocalDbBackoff();
      void runAutoRecovery();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void runAutoRecovery();
      }
    };
    const onFocus = () => {
      void runAutoRecovery();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    const retryInterval = setInterval(() => {
      void runAutoRecovery();
    }, 20_000);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(retryInterval);
    };
  }, [user]);
}
