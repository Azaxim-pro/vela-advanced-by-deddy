import { useCallback, useEffect } from 'react';
import {
  computeIndicatorsListSignature,
  saveLocalIndicatorsToDb,
} from '../services/localWorkspaceDb';
import {
  enqueueLocalWorkspaceWrite,
  flushLocalWrites,
} from '../services/localPersistence';
import {
  loadLocalIndicatorsSync,
  saveLocalIndicatorsSync,
  saveLocalWatchlistSync,
  saveLocalWorkspacePrefSync,
  saveWorkspaceBackupToIdb,
} from '../services/paperStorage';
import { saveLocalWorkspacePreference } from '../services/localWorkspaceDb';
import { warmupSymbolsBackground } from '../services/binanceApi';
import type { useTerminalShellState } from './useTerminalShellState';
import type { usePaperTradingState } from './usePaperTradingState';
import type { useAccountWorkspaceState } from './useAccountWorkspaceState';

type ShellApi = ReturnType<typeof useTerminalShellState>;
type PaperApi = ReturnType<typeof usePaperTradingState>;
type AccountApi = ReturnType<typeof useAccountWorkspaceState>;

export interface WorkspacePersistenceDeps {
  shell: ShellApi;
  paper: PaperApi;
  account: AccountApi;
}

export interface WorkspacePersistenceApi {
  flushIndicatorSyncNow: () => void;
}

export function useWorkspacePersistence(deps: WorkspacePersistenceDeps): WorkspacePersistenceApi {
  const { shell, paper, account } = deps;
  const {
    symbol,
    market,
    timeframe,
    candleColors,
    activeIndicators,
    hydratedScopedWorkspaceUidRef,
    hasSettledAuthIndicatorsHydrationRef,
    userMutatedIndicatorsRef,
    userMutatedWorkspaceRef,
    latestIndicatorsRef,
    pendingWorkspaceBackupTimerRef,
    pendingIndicatorLocalTimerRef,
    finInstrumentRef,
    activeScreen,
    openAssetSearch,
    setAssetHomeView,
    navigateMainScreen,
  } = shell;
  const { user, authLoading } = account;
  const {
    setSyncStatus,
    setSyncError,
    setLocalNotice,
    watchlist,
    localFavorites,
    latestUserRef,
    latestLocalStateRef,
    latestWatchlistRef,
    latestLocalFavoritesRef,
    latestCandleColorsRef,
    isHydratingWorkspaceRef,
    isHydratingIndicatorsRef,
    hasWorkspaceSnapshotRef,
    hasIndicatorsSnapshotRef,
    knownLocalIndicatorSigsRef,
    lastPersistedWorkspaceSigRef,
    lastPersistedIndicatorsSigRef,
  } = account;
  const flushIndicatorSyncNow = useCallback(() => {
    if (pendingWorkspaceBackupTimerRef.current) {
      clearTimeout(pendingWorkspaceBackupTimerRef.current);
      pendingWorkspaceBackupTimerRef.current = null;
    }
    if (pendingIndicatorLocalTimerRef.current) {
      clearTimeout(pendingIndicatorLocalTimerRef.current);
      pendingIndicatorLocalTimerRef.current = null;
    }

    const curUser = latestUserRef.current;
    const verifiedUser = curUser && curUser.isLocalAccount ? curUser : null;
    const scopeKey = verifiedUser ? verifiedUser.uid : 'guest';
    const snap = latestLocalStateRef.current;
    const currentInds = latestIndicatorsRef.current;
    const indicatorsJson = JSON.stringify(currentInds);
    const effectiveWatchlistForBackup = verifiedUser
      ? latestWatchlistRef.current
      : latestLocalFavoritesRef.current.map((f) => ({
          id: `${f.symbol}_${f.market}`,
          symbol: f.symbol,
          market: f.market,
          note: '',
          updatedAtMs: 0,
        }));
    const watchlistJson = JSON.stringify(effectiveWatchlistForBackup);
    const candleColorsJson = JSON.stringify(latestCandleColorsRef.current);
    saveLocalIndicatorsSync(
      {
        indicators: currentInds,
        updatedAtMs: Date.now(),
        dirtyLocalSave: Boolean(
          verifiedUser &&
            computeIndicatorsListSignature(currentInds) !== lastPersistedIndicatorsSigRef.current
        ),
      },
      verifiedUser?.uid
    );
    if (verifiedUser) {
      saveLocalWatchlistSync(
        {
          items: latestWatchlistRef.current,
          updatedAtMs: Date.now(),
          dirtyLocalSave: false,
        },
        verifiedUser.uid
      );
      if (hydratedScopedWorkspaceUidRef.current === verifiedUser.uid) {
        saveLocalWorkspacePrefSync(
          {
            symbol: snap.symbol,
            market: snap.market,
            timeframe: snap.timeframe,
            candleColorsJson,
            updatedAtMs: Date.now(),
            dirtyLocalSave: false,
          },
          verifiedUser.uid
        );
      }
    }
    void saveWorkspaceBackupToIdb(scopeKey, {
      symbol: snap.symbol,
      market: snap.market,
      timeframe: snap.timeframe,
      indicatorsJson,
      watchlistJson,
      candleColorsJson,
      updatedAtMs: Date.now(),
    });

    if (verifiedUser) {
      enqueueLocalWorkspaceWrite(verifiedUser.uid, {
        symbol: snap.symbol,
        market: snap.market,
        timeframe: snap.timeframe,
        indicatorsJson,
        watchlistJson,
        candleColorsJson,
      });
      void flushLocalWrites(verifiedUser.uid);

      const sig = computeIndicatorsListSignature(currentInds);
      if (
        sig !== lastPersistedIndicatorsSigRef.current &&
        (hasIndicatorsSnapshotRef.current || userMutatedIndicatorsRef.current)
      ) {
        void saveLocalIndicatorsToDb(
          verifiedUser.uid,
          currentInds,
          knownLocalIndicatorSigsRef.current
        )
          .then((nextSigs) => {
            knownLocalIndicatorSigsRef.current = nextSigs;
            if (computeIndicatorsListSignature(latestIndicatorsRef.current) === sig) {
              lastPersistedIndicatorsSigRef.current = sig;
              saveLocalIndicatorsSync(
                {
                  indicators: latestIndicatorsRef.current,
                  updatedAtMs: Date.now(),
                  dirtyLocalSave: false,
                },
                verifiedUser.uid
              );
            }
            setSyncStatus('local');
            setSyncError(null);
            setLocalNotice(null);
          })
          .catch(() => {
            // The local persistence layer confirms durable writes before returning.
            // Report storage failures explicitly; never claim a write succeeded when it did not.
            setSyncStatus('local');
            setSyncError(null);
            setLocalNotice('Perubahan belum selesai ditulis ke penyimpanan lokal.');
          });
      }
    }
  }, []);

  // Flush pending indicator & workspace changes immediately if user switches away or closes tab
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushIndicatorSyncNow();
      }
    };
    const onPageHide = () => {
      flushIndicatorSyncNow();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
    };
  }, [flushIndicatorSyncNow]);

  // Persist workspace, indicators, watchlist and candle colors across IndexedDB + LocalStorage
  useEffect(() => {
    if (authLoading) return;
    const verifiedUid = user && user.isLocalAccount ? user.uid : null;
    const scopeKey = verifiedUid ?? 'guest';
    const indicatorsJson = JSON.stringify(activeIndicators);
    const effectiveWatchlistForBackup = verifiedUid
      ? watchlist
      : localFavorites.map((f) => ({
          id: `${f.symbol}_${f.market}`,
          symbol: f.symbol,
          market: f.market,
          note: '',
          updatedAtMs: 0,
        }));
    const watchlistJson = JSON.stringify(effectiveWatchlistForBackup);
    const candleColorsJson = JSON.stringify(candleColors);
    const canPersistIndicatorsLocally =
      !verifiedUid ||
      hasSettledAuthIndicatorsHydrationRef.current ||
      userMutatedIndicatorsRef.current ||
      Boolean(loadLocalIndicatorsSync(verifiedUid));

    // Synchronous local journal first: keep the latest user-visible state in
    // localStorage before debounced IndexedDB / LocalStorage writes.
    // Persist a fast local snapshot before debounced IndexedDB writes.
    const snapshotNow = Date.now();
    const workspaceSig = `${symbol}|${market}|${timeframe}`;
    const indicatorsSig = computeIndicatorsListSignature(activeIndicators);
    const mayWriteWorkspaceSnapshot =
      (!verifiedUid || hydratedScopedWorkspaceUidRef.current === verifiedUid) &&
      !isHydratingWorkspaceRef.current;
    if (verifiedUid && mayWriteWorkspaceSnapshot) {
      saveLocalWorkspacePrefSync(
        {
          symbol,
          market,
          timeframe,
          candleColorsJson,
          updatedAtMs: snapshotNow,
          dirtyLocalSave: Boolean(verifiedUid && hasWorkspaceSnapshotRef.current && workspaceSig !== lastPersistedWorkspaceSigRef.current),
        },
        verifiedUid ?? undefined
      );
    }
    if (canPersistIndicatorsLocally && !isHydratingIndicatorsRef.current) {
      saveLocalIndicatorsSync(
        {
          indicators: activeIndicators,
          updatedAtMs: snapshotNow,
          dirtyLocalSave: Boolean(verifiedUid && indicatorsSig !== lastPersistedIndicatorsSigRef.current),
        },
        verifiedUid ?? undefined
      );
    }
    if (!verifiedUid || hydratedScopedWorkspaceUidRef.current === verifiedUid) {
      saveLocalWatchlistSync(
        {
          items: effectiveWatchlistForBackup,
          updatedAtMs: snapshotNow,
          dirtyLocalSave: false,
        },
        verifiedUid ?? undefined
      );
    }

    if (pendingWorkspaceBackupTimerRef.current) {
      clearTimeout(pendingWorkspaceBackupTimerRef.current);
    }
    const timer = setTimeout(() => {
      pendingWorkspaceBackupTimerRef.current = null;
      if (canPersistIndicatorsLocally) {
        void saveWorkspaceBackupToIdb(scopeKey, {
          symbol,
          market,
          timeframe,
          indicatorsJson,
          watchlistJson,
          candleColorsJson,
          updatedAtMs: Date.now(),
        });
      }
      if (user && user.isLocalAccount) {
        enqueueLocalWorkspaceWrite(user.uid, {
          symbol,
          market,
          timeframe,
          indicatorsJson: canPersistIndicatorsLocally ? indicatorsJson : undefined,
          watchlistJson,
          candleColorsJson,
        });
        void flushLocalWrites(user.uid);
      }
    }, 200);
    pendingWorkspaceBackupTimerRef.current = timer;
    return () => {
      clearTimeout(timer);
      if (pendingWorkspaceBackupTimerRef.current === timer) {
        pendingWorkspaceBackupTimerRef.current = null;
      }
    };
  }, [authLoading, user, symbol, market, timeframe, activeIndicators, watchlist, localFavorites, candleColors]);

  // Debounced persist of active symbol / market / timeframe to the device-local database
  useEffect(() => {
    if (!user || !user.isLocalAccount) return;
    // aset sumber katalog non-Binance tidak dipersist (snapshot terakhir
    // tetap aset Binance; restorasi reload kembali ke sana).
    if (finInstrumentRef.current) return;
    if (!hasWorkspaceSnapshotRef.current || isHydratingWorkspaceRef.current) return;

    const sig = `${symbol}|${market}|${timeframe}`;
    if (sig === lastPersistedWorkspaceSigRef.current) return;

    setSyncStatus('saving');
    const timer = setTimeout(() => {
      void saveLocalWorkspacePreference(user.uid, { symbol, market, timeframe })
        .then(() => {
          lastPersistedWorkspaceSigRef.current = sig;
          setSyncStatus('local');
          setSyncError(null);
          setLocalNotice(null);
        })
        .catch(() => {
          setSyncStatus('local');
          setSyncError(null);
          setLocalNotice('Perubahan belum selesai ditulis ke penyimpanan lokal.');
        });
    }, 650);

    return () => clearTimeout(timer);
  }, [user, symbol, market, timeframe]);

  // Fast-debounced persist of indicator configs & params to the device-local database
  useEffect(() => {
    if (!user || !user.isLocalAccount) return;
    if (isHydratingIndicatorsRef.current) return;
    if (!hasIndicatorsSnapshotRef.current && !userMutatedIndicatorsRef.current) return;

    const sig = computeIndicatorsListSignature(activeIndicators);
    if (sig === lastPersistedIndicatorsSigRef.current) return;

    setSyncStatus('saving');
    if (pendingIndicatorLocalTimerRef.current) {
      clearTimeout(pendingIndicatorLocalTimerRef.current);
    }
    const timer = setTimeout(() => {
      pendingIndicatorLocalTimerRef.current = null;
      void saveLocalIndicatorsToDb(
        user.uid,
        activeIndicators,
        knownLocalIndicatorSigsRef.current
      )
        .then((nextSigs) => {
          knownLocalIndicatorSigsRef.current = nextSigs;
          if (computeIndicatorsListSignature(latestIndicatorsRef.current) === sig) {
            lastPersistedIndicatorsSigRef.current = sig;
            saveLocalIndicatorsSync(
              {
                indicators: latestIndicatorsRef.current,
                updatedAtMs: Date.now(),
                dirtyLocalSave: false,
              },
              user.uid
            );
          }
          setSyncStatus('local');
          setSyncError(null);
          setLocalNotice(null);
        })
        .catch(() => {
          setSyncStatus('local');
          setSyncError(null);
          setLocalNotice('Perubahan belum selesai ditulis ke penyimpanan lokal.');
        });
    }, 250);
    pendingIndicatorLocalTimerRef.current = timer;

    return () => {
      clearTimeout(timer);
      if (pendingIndicatorLocalTimerRef.current === timer) {
        pendingIndicatorLocalTimerRef.current = null;
      }
    };
  }, [user, activeIndicators]);

  // Warm up Binance symbol catalog silently during browser idle time
  useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => warmupSymbolsBackground(), { timeout: 1500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(warmupSymbolsBackground, 800);
    return () => clearTimeout(timer);
  }, []);

  // Global keyboard shortcut '/' or Cmd/Ctrl+K – arahkan ke GERBANG TUNGGAL
  // pencarian aset: navigasi Workspace Aset (bukan membuka modal dari mana pun).
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isInput) return;

      if (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        // kontekstual – di Chart buka pencarian mode chart; di layar
        // lain antar ke Workspace Aset (mode lengkap).
        if (activeScreen === 'chart') {
          openAssetSearch('chart');
        } else {
          setAssetHomeView('all');
          navigateMainScreen('assets');
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [navigateMainScreen, activeScreen, openAssetSearch]);
  return { flushIndicatorSyncNow };
}
