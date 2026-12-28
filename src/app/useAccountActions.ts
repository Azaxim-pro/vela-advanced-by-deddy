import { useCallback, useMemo } from 'react';
import { signInLocalAccount, signOutLocalAccount } from '../services/localAuth';
import {
  deleteLocalWatchlistItem,
  upsertLocalWatchlistItem,
  type WatchlistRecord,
} from '../services/localWorkspaceDb';
import {
  enqueueLocalWorkspaceWrite,
  flushLocalWrites,
} from '../services/localPersistence';
import {
  clearWatchlistDeletionSync,
  recordWatchlistDeletionSync,
  saveLocalWatchlistSync,
} from '../services/paperStorage';
import { validateMarket, validateSymbol, validateWatchlistItemInput } from '../validation/index';
import {
  getLocalFavorites,
  resolveTimeframeForMarket,
  setLocalFavorites,
  type FavoriteAssetTarget,
} from './terminalHelpers';
import type { MarketType } from '../types/market';
import type { useTerminalShellState } from './useTerminalShellState';
import type { useAccountWorkspaceState } from './useAccountWorkspaceState';

type ShellApi = ReturnType<typeof useTerminalShellState>;
type AccountApi = ReturnType<typeof useAccountWorkspaceState>;

export interface AccountActionsDeps {
  shell: ShellApi;
  account: AccountApi;
}

export interface AccountActionsApi {
  handleLocalSignIn: (
    email: string,
    password: string,
    displayName: string,
    createAccount: boolean
  ) => Promise<void>;
  handleSignOut: () => Promise<void>;
  isLocalSignedIn: boolean;
  favoriteTargets: FavoriteAssetTarget[];
  effectiveWatchlist: WatchlistRecord[];
  isCurrentInWatchlist: boolean;
  handleToggleFavoriteAsset: (targetSym: string, targetMkt: MarketType) => Promise<void>;
  handleToggleCurrentWatchlist: () => Promise<void>;
  handleRemoveWatchlistItem: (sym: string, mkt: MarketType) => Promise<void>;
  handleSelectWatchlistAsset: (sym: string, mkt: MarketType) => void;
  handleResetChartDefault: () => void;
}

export function useAccountActions(deps: AccountActionsDeps): AccountActionsApi {
  const { shell, account } = deps;
  const {
    symbol,
    market,
    setSymbol,
    setMarket,
    setTimeframe,
    chartHandleRef,
    userMutatedWatchlistRef,
    userMutatedWorkspaceRef,
  } = shell;
  const {
    user,
    watchlist,
    localFavorites,
    setSyncStatus,
    setSyncError,
    setLocalNotice,
    setWatchlist,
    setLocalFavoritesState,
    latestWatchlistRef,
    latestLocalFavoritesRef,
  } = account;
  const handleLocalSignIn = useCallback(async (email: string, password: string, displayName: string, createAccount: boolean) => {
    setSyncError(null);
    await signInLocalAccount({ email, password, displayName, createAccount });
  }, []);

  const handleSignOut = useCallback(async () => {
    await signOutLocalAccount();
  }, []);

  const isLocalSignedIn = Boolean(user && user.isLocalAccount);

  const favoriteTargets = useMemo<FavoriteAssetTarget[]>(() => {
    if (isLocalSignedIn) {
      return watchlist.map((w) => ({ symbol: w.symbol, market: w.market }));
    }
    return localFavorites;
  }, [isLocalSignedIn, watchlist, localFavorites]);

  const effectiveWatchlist = useMemo<WatchlistRecord[]>(() => {
    if (isLocalSignedIn) return watchlist;
    return localFavorites.map((f) => ({
      id: `${f.symbol}_${f.market}`,
      symbol: f.symbol,
      market: f.market,
      note: '',
      updatedAtMs: 0,
    }));
  }, [isLocalSignedIn, watchlist, localFavorites]);

  const isCurrentInWatchlist = useMemo(
    () => favoriteTargets.some((w) => w.symbol === symbol && w.market === market),
    [favoriteTargets, symbol, market]
  );

  const handleToggleFavoriteAsset = useCallback(
    async (targetSym: string, targetMkt: MarketType) => {
      const itemRes = validateWatchlistItemInput({ symbol: targetSym, market: targetMkt, note: '' });
      if (!itemRes.ok) return;
      const validSym = itemRes.value.symbol;
      const validMkt = itemRes.value.market;

      if (!user || !user.isLocalAccount) {
        userMutatedWatchlistRef.current = true;
        setLocalFavoritesState((prev) => {
          const exists = prev.some((w) => w.symbol === validSym && w.market === validMkt);
          if (exists) {
            recordWatchlistDeletionSync(validSym, validMkt, 'guest');
          } else {
            clearWatchlistDeletionSync(validSym, validMkt, 'guest');
          }
          const next = exists
            ? prev.filter((w) => !(w.symbol === validSym && w.market === validMkt))
            : [{ symbol: validSym, market: validMkt }, ...prev].slice(0, 64);
          latestLocalFavoritesRef.current = next;
          setLocalFavorites(next);
          return next;
        });
        return;
      }

      userMutatedWatchlistRef.current = true;
      const prevList = latestWatchlistRef.current;
      const wasInWatchlist = prevList.some(
        (w) => w.symbol === validSym && w.market === validMkt
      );
      if (wasInWatchlist) {
        recordWatchlistDeletionSync(validSym, validMkt, user.uid);
      } else {
        clearWatchlistDeletionSync(validSym, validMkt, user.uid);
      }
      const nextList: WatchlistRecord[] = wasInWatchlist
        ? prevList.filter((w) => !(w.symbol === validSym && w.market === validMkt))
        : [
            {
              id: itemRes.value.id,
              symbol: validSym,
              market: validMkt,
              note: itemRes.value.note,
              updatedAtMs: Date.now(),
            },
            ...prevList,
          ];
      latestWatchlistRef.current = nextList;
      setWatchlist(nextList);
      saveLocalWatchlistSync(
        {
          items: nextList,
          updatedAtMs: Date.now(),
          dirtyLocalSave: true,
        },
        user.uid
      );
      enqueueLocalWorkspaceWrite(user.uid, {
        watchlistJson: JSON.stringify(nextList),
      });
      void flushLocalWrites(user.uid);

      try {
        setSyncStatus('saving');
        if (wasInWatchlist) {
          await deleteLocalWatchlistItem(user.uid, validSym, validMkt);
        } else {
          await upsertLocalWatchlistItem(user.uid, validSym, validMkt, '');
        }
        saveLocalWatchlistSync(
          {
            items: latestWatchlistRef.current,
            updatedAtMs: Date.now(),
            dirtyLocalSave: false,
          },
          user.uid
        );
        setSyncStatus('local');
        setSyncError(null);
        setLocalNotice(null);
      } catch {
        setSyncStatus('local');
        setSyncError(null);
        setLocalNotice('Daftar aset belum selesai ditulis ke penyimpanan lokal.');
      }
    },
    [user]
  );

  const handleToggleCurrentWatchlist = useCallback(async () => {
    await handleToggleFavoriteAsset(symbol, market);
  }, [handleToggleFavoriteAsset, symbol, market]);

  const handleRemoveWatchlistItem = useCallback(
    async (sym: string, mkt: MarketType) => {
      const itemRes = validateWatchlistItemInput({ symbol: sym, market: mkt });
      if (!itemRes.ok) return;
      const validSym = itemRes.value.symbol;
      const validMkt = itemRes.value.market;

      if (!user || !user.isLocalAccount) {
        userMutatedWatchlistRef.current = true;
        recordWatchlistDeletionSync(validSym, validMkt, 'guest');
        setLocalFavoritesState((prev) => {
          const next = prev.filter((w) => !(w.symbol === validSym && w.market === validMkt));
          latestLocalFavoritesRef.current = next;
          setLocalFavorites(next);
          return next;
        });
        return;
      }
      userMutatedWatchlistRef.current = true;
      recordWatchlistDeletionSync(validSym, validMkt, user.uid);
      const nextList = latestWatchlistRef.current.filter(
        (w) => !(w.symbol === validSym && w.market === validMkt)
      );
      latestWatchlistRef.current = nextList;
      setWatchlist(nextList);
      saveLocalWatchlistSync(
        {
          items: nextList,
          updatedAtMs: Date.now(),
          dirtyLocalSave: true,
        },
        user.uid
      );
      enqueueLocalWorkspaceWrite(user.uid, {
        watchlistJson: JSON.stringify(nextList),
      });
      void flushLocalWrites(user.uid);

      try {
        await deleteLocalWatchlistItem(user.uid, validSym, validMkt);
        saveLocalWatchlistSync(
          {
            items: latestWatchlistRef.current,
            updatedAtMs: Date.now(),
            dirtyLocalSave: false,
          },
          user.uid
        );
        setSyncStatus('local');
        setSyncError(null);
        setLocalNotice(null);
      } catch {
        setSyncStatus('local');
        setSyncError(null);
        setLocalNotice('Daftar aset belum selesai ditulis ke penyimpanan lokal.');
      }
    },
    [user]
  );

  const handleSelectWatchlistAsset = useCallback((sym: string, mkt: MarketType) => {
    const sRes = validateSymbol(sym);
    const mRes = validateMarket(mkt);
    if (!sRes.ok || !mRes.ok) return;
    userMutatedWorkspaceRef.current = true;
    setSymbol(sRes.value);
    setMarket(mRes.value);
    setTimeframe((prev) => resolveTimeframeForMarket(prev, mRes.value));
  }, []);

  const handleResetChartDefault = useCallback(() => {
    chartHandleRef.current?.resetToDefaultView();
  }, []);
  return {
    handleLocalSignIn,
    handleSignOut,
    isLocalSignedIn,
    favoriteTargets,
    effectiveWatchlist,
    isCurrentInWatchlist,
    handleToggleFavoriteAsset,
    handleToggleCurrentWatchlist,
    handleRemoveWatchlistItem,
    handleSelectWatchlistAsset,
    handleResetChartDefault,
  };
}
