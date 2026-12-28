import {
  computeIndicatorsListSignature,
  saveLocalIndicatorsToDb,
  saveLocalPaperAccountBalance,
  subscribeLocalPaperTrading,
  subscribeLocalWorkspace,
  upsertLocalWatchlistItem,
} from '../services/localWorkspaceDb';
import { hasPendingLocalPaperWrite, memoryPaperStore } from '../services/localPersistence';
import { saveLocalWorkspacePreference } from '../services/localWorkspaceDb';
import { auth } from '../services/localAuth';
import {
  loadIndicatorsDeletedSync,
  loadLocalIndicatorsSync,
  loadWatchlistDeletedSync,
  mergeIndicatorInstancesAcrossTiers,
  mergeWatchlistItemsAcrossTiers,
  saveLocalIndicatorsSync,
  saveLocalPaperTradingStateDual,
  saveLocalWatchlistSync,
  saveLocalWorkspacePrefSync,
} from '../services/paperStorage';
import {
  INITIAL_INDICATORS,
  getLocalFavorites,
  resolveTimeframeForMarket,
} from './terminalHelpers';
import type { IndicatorInstance } from '../indicators/types';
import type { LocalUser as User } from '../services/localAuth';
import type { useTerminalShellState } from './useTerminalShellState';
import type { usePaperTradingState } from './usePaperTradingState';
import type { useAccountWorkspaceState } from './useAccountWorkspaceState';

type ShellApi = ReturnType<typeof useTerminalShellState>;
type PaperApi = ReturnType<typeof usePaperTradingState>;
type AccountApi = ReturnType<typeof useAccountWorkspaceState>;

/** Mutable effect-scope subscription registry shared by the auth handler and its cleanup. */
export interface AuthSubscriptionReg {
  activeRun: boolean;
  unsubWorkspace: (() => void) | null;
  unsubPaper: (() => void) | null;
}

export interface AttachLocalSubscriptionsCtx
  extends Pick<
    ShellApi,
    | 'finInstrumentRef'
    | 'latestIndicatorsRef'
    | 'userMutatedIndicatorsRef'
    | 'userMutatedWorkspaceRef'
    | 'hasSavedIndicatorsTierRef'
    | 'lastLocalIndicatorEditAtMsRef'
    | 'hasSettledAuthIndicatorsHydrationRef'
    | 'setSymbol'
    | 'setMarket'
    | 'setTimeframe'
  >,
  Pick<
    PaperApi,
    | 'authSessionGenRef'
    | 'recentlySettledOrdersRef'
    | 'localAttachedUidRef'
    | 'latestPaperRef'
    | 'persistPaperLocal'
    | 'enqueuePaperWrite'
    | 'localDbHydratedUidRef'
    | 'setPaperBalance'
    | 'setPaperInitialBalance'
    | 'initializedLocalPaperUidRef'
  >,
  Pick<
    AccountApi,
    | 'setSyncStatus'
    | 'lastPersistedIndicatorsSigRef'
    | 'setSyncError'
    | 'setLocalNotice'
    | 'hasWorkspaceSnapshotRef'
    | 'latestLocalStateRef'
    | 'lastPersistedWorkspaceSigRef'
    | 'isHydratingWorkspaceRef'
    | 'latestCandleColorsRef'
    | 'knownLocalIndicatorSigsRef'
    | 'isHydratingIndicatorsRef'
    | 'hasIndicatorsSnapshotRef'
    | 'mergedGuestFavoritesRef'
    | 'latestWatchlistRef'
    | 'setWatchlist'
  > {
  reg: AuthSubscriptionReg;
  myGen: number;
  nextUser: User;
  applyHydratedIndicators: (next: IndicatorInstance[]) => IndicatorInstance[];
}

export function createAttachLocalSubscriptions(ctx: AttachLocalSubscriptionsCtx): () => void {
  const {
    reg,
    myGen,
    nextUser,
    applyHydratedIndicators,
    finInstrumentRef,
    latestIndicatorsRef,
    userMutatedIndicatorsRef,
    userMutatedWorkspaceRef,
    hasSavedIndicatorsTierRef,
    lastLocalIndicatorEditAtMsRef,
    hasSettledAuthIndicatorsHydrationRef,
    setSymbol,
    setMarket,
    setTimeframe,
    setSyncStatus,
    setSyncError,
    setLocalNotice,
    hasWorkspaceSnapshotRef,
    latestLocalStateRef,
    lastPersistedWorkspaceSigRef,
    isHydratingWorkspaceRef,
    latestCandleColorsRef,
    knownLocalIndicatorSigsRef,
    isHydratingIndicatorsRef,
    hasIndicatorsSnapshotRef,
    mergedGuestFavoritesRef,
    latestWatchlistRef,
    setWatchlist,
    lastPersistedIndicatorsSigRef,
    authSessionGenRef,
    localAttachedUidRef,
    latestPaperRef,
    persistPaperLocal,
    enqueuePaperWrite,
    localDbHydratedUidRef,
    setPaperBalance,
    setPaperInitialBalance,
    initializedLocalPaperUidRef,
    recentlySettledOrdersRef,
  } = ctx;
  return () => {
      if (
        !reg.activeRun ||
        myGen !== authSessionGenRef.current ||
        auth.currentUser?.uid !== nextUser.uid
      ) {
        return;
      }
      if (localAttachedUidRef.current === nextUser.uid) {
        return;
      }
      localAttachedUidRef.current = nextUser.uid;
      if (reg.unsubWorkspace) {
        reg.unsubWorkspace();
        reg.unsubWorkspace = null;
      }
      if (reg.unsubPaper) {
        reg.unsubPaper();
        reg.unsubPaper = null;
      }
      reg.unsubWorkspace = subscribeLocalWorkspace(nextUser.uid, {
        onWorkspace: (pref) => {
          if (finInstrumentRef.current) {
            // mode aset sumber katalog – snapshot Binance tidak menimpa.
            hasWorkspaceSnapshotRef.current = true;
            return;
          }
          if (!pref) {
            hasWorkspaceSnapshotRef.current = true;
            const snap = latestLocalStateRef.current;
            const initialSig = `${snap.symbol}|${snap.market}|${snap.timeframe}`;
            void saveLocalWorkspacePreference(nextUser.uid, {
              symbol: snap.symbol,
              market: snap.market,
              timeframe: snap.timeframe,
            })
              .then(() => {
                lastPersistedWorkspaceSigRef.current = initialSig;
                if (reg.activeRun) {
                  setSyncStatus('local');
                  setSyncError(null);
                  setLocalNotice(null);
                }
              })
              .catch(() => {
                if (!reg.activeRun) return;
                setSyncStatus('local');
                setSyncError(null);
                setLocalNotice('Preferensi belum selesai ditulis ke penyimpanan lokal.');
              });
            return;
          }
          // Guard pantulan tulis-lokal: setelah snapshot awal terpasang, state
          // memori adalah sumber kebenaran. Tulisan tertunda yang masih membawa
          // snapshot lama (mis. antrean simpan indikator yang dipicu tepat
          // sebelum pengguna memindah timeframe) tidak boleh mengembalikan
          // symbol/market/timeframe ke pilihan sebelumnya – tegaskan kembali
          // pilihan terbaru ke basis data, bukan sebaliknya.
          const liveSnap = latestLocalStateRef.current;
          const prefSig = `${pref.symbol}|${pref.market}|${pref.timeframe}`;
          const liveSig = `${liveSnap.symbol}|${liveSnap.market}|${liveSnap.timeframe}`;
          if (
            hasWorkspaceSnapshotRef.current &&
            userMutatedWorkspaceRef.current &&
            prefSig !== liveSig
          ) {
            lastPersistedWorkspaceSigRef.current = liveSig;
            void saveLocalWorkspacePreference(nextUser.uid, {
              symbol: liveSnap.symbol,
              market: liveSnap.market,
              timeframe: liveSnap.timeframe,
            }).catch(() => undefined);
            return;
          }
          isHydratingWorkspaceRef.current = true;
          hasWorkspaceSnapshotRef.current = true;
          lastPersistedWorkspaceSigRef.current = `${pref.symbol}|${pref.market}|${pref.timeframe}`;
          setSymbol((prev) => (prev === pref.symbol ? prev : pref.symbol));
          setMarket((prev) => (prev === pref.market ? prev : pref.market));
          setTimeframe((prev) => {
            const nextTf = resolveTimeframeForMarket(pref.timeframe, pref.market);
            return prev === nextTf ? prev : nextTf;
          });
          saveLocalWorkspacePrefSync(
            {
              symbol: pref.symbol,
              market: pref.market,
              timeframe: pref.timeframe,
              candleColorsJson: JSON.stringify(latestCandleColorsRef.current),
              updatedAtMs: Date.now(),
              dirtyLocalSave: false,
            },
            nextUser.uid
          );
          setSyncStatus('local');
          setSyncError(null);
          setLocalNotice(null);
          setTimeout(() => {
            isHydratingWorkspaceRef.current = false;
          }, 0);
        },
        onIndicators: (storedIndicators, storedIndicatorSignatures) => {
          knownLocalIndicatorSigsRef.current = storedIndicatorSignatures;
          hasSettledAuthIndicatorsHydrationRef.current = true;

          const localIndMeta = loadLocalIndicatorsSync(nextUser.uid);
          const currentLocal = latestIndicatorsRef.current;
          const currentSig = computeIndicatorsListSignature(currentLocal);
          const storedIndicatorSignature = computeIndicatorsListSignature(storedIndicators);
          const hasLegacyDocs = Array.from(storedIndicatorSignatures.values()).some(
            (sig) => sig === '__legacy_removed__'
          );
          const recentLocalEdit =
            lastLocalIndicatorEditAtMsRef.current > 0 &&
            Date.now() - lastLocalIndicatorEditAtMsRef.current < 15_000;
          const localHasPendingChanges = Boolean(
            localIndMeta?.dirtyLocalSave ||
              userMutatedIndicatorsRef.current ||
              (recentLocalEdit && currentSig !== storedIndicatorSignature)
          );

          if (localHasPendingChanges) {
            hasIndicatorsSnapshotRef.current = true;
            if (currentSig === storedIndicatorSignature) {
              lastPersistedIndicatorsSigRef.current = currentSig;
              saveLocalIndicatorsSync(
                {
                  indicators: currentLocal,
                  updatedAtMs: Date.now(),
                  dirtyLocalSave: false,
                },
                nextUser.uid
              );
            } else if (true) {
              setSyncStatus('saving');
              void saveLocalIndicatorsToDb(
                nextUser.uid,
                currentLocal,
                knownLocalIndicatorSigsRef.current
              )
                .then((nextSigs) => {
                  knownLocalIndicatorSigsRef.current = nextSigs;
                  if (computeIndicatorsListSignature(latestIndicatorsRef.current) === currentSig) {
                    lastPersistedIndicatorsSigRef.current = currentSig;
                    saveLocalIndicatorsSync(
                      {
                        indicators: latestIndicatorsRef.current,
                        updatedAtMs: Date.now(),
                        dirtyLocalSave: false,
                      },
                      nextUser.uid
                    );
                    setSyncStatus('local');
                    setSyncError(null);
                    setLocalNotice(null);
                  }
                })
                .catch(() => {
                  setSyncStatus('local');
                  setSyncError(null);
                  setLocalNotice('Indikator belum selesai ditulis ke penyimpanan lokal.');
                });
            } else {
              setSyncStatus('local');
              setSyncError(null);
              setLocalNotice('Database indikator lokal tidak tersedia. Periksa ruang penyimpanan.');
            }
            if (currentSig === storedIndicatorSignature) {
              setSyncStatus('local');
              setSyncError(null);
              setLocalNotice(null);
            }
            return;
          }

          if (storedIndicators.length === 0) {
            hasIndicatorsSnapshotRef.current = true;
            const resolvedInds =
              localIndMeta && localIndMeta.indicators.length === 0 && !hasLegacyDocs
                ? []
                : currentLocal.length > 0
                  ? currentLocal
                  : INITIAL_INDICATORS;
            const resolvedSig = computeIndicatorsListSignature(resolvedInds);
            isHydratingIndicatorsRef.current = true;
            applyHydratedIndicators(resolvedInds);
            saveLocalIndicatorsSync(
              {
                indicators: resolvedInds,
                updatedAtMs: Date.now(),
                dirtyLocalSave: false,
              },
              nextUser.uid
            );
            setTimeout(() => {
              isHydratingIndicatorsRef.current = false;
            }, 0);

            if (resolvedInds.length > 0 || hasLegacyDocs) {
              void saveLocalIndicatorsToDb(
                nextUser.uid,
                resolvedInds,
                knownLocalIndicatorSigsRef.current
              )
                .then((nextSigs) => {
                  knownLocalIndicatorSigsRef.current = nextSigs;
                  if (computeIndicatorsListSignature(latestIndicatorsRef.current) === resolvedSig) {
                    lastPersistedIndicatorsSigRef.current = resolvedSig;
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
                .then(() => {
                  setSyncStatus('local');
                  setSyncError(null);
                  setLocalNotice(null);
                })
                .catch(() => {
                  setSyncStatus('local');
                  setSyncError(null);
                  setLocalNotice('Indikator belum selesai ditulis ke penyimpanan lokal.');
                });
              setSyncStatus('saving');
            } else {
              lastPersistedIndicatorsSigRef.current = resolvedSig;
              setSyncStatus('local');
              setSyncError(null);
              setLocalNotice(null);
            }
            return;
          }

          const indTombstones = loadIndicatorsDeletedSync(nextUser.uid);
          const finalIndicators = hasSavedIndicatorsTierRef.current
            ? mergeIndicatorInstancesAcrossTiers(
                [
                  { items: currentLocal, updatedAtMs: localIndMeta?.updatedAtMs ?? 0 },
                  { items: storedIndicators, updatedAtMs: 0 },
                ],
                indTombstones
              )
            : storedIndicators;

          isHydratingIndicatorsRef.current = true;
          hasIndicatorsSnapshotRef.current = true;
          hasSavedIndicatorsTierRef.current = true;
          const cleanFinalIndicators = applyHydratedIndicators(finalIndicators);
          const finalSig = computeIndicatorsListSignature(cleanFinalIndicators);
          lastPersistedIndicatorsSigRef.current = finalSig;
          saveLocalIndicatorsSync(
            {
              indicators: cleanFinalIndicators,
              updatedAtMs: Date.now(),
              dirtyLocalSave: false,
            },
            nextUser.uid
          );
          setTimeout(() => {
            isHydratingIndicatorsRef.current = false;
          }, 0);
          if (hasLegacyDocs || finalSig !== storedIndicatorSignature) {
            setSyncStatus('saving');
            void saveLocalIndicatorsToDb(nextUser.uid, cleanFinalIndicators, storedIndicatorSignatures)
              .then((nextSigs) => {
                knownLocalIndicatorSigsRef.current = nextSigs;
                setSyncStatus('local');
                setSyncError(null);
                setLocalNotice(null);
              })
              .catch(() => {
                setSyncStatus('local');
                setSyncError(null);
                setLocalNotice('Indikator belum selesai ditulis ke penyimpanan lokal.');
              });
          } else {
            setSyncStatus('local');
            setSyncError(null);
            setLocalNotice(null);
          }
        },
        onWatchlist: (items) => {
          const curTombstones = loadWatchlistDeletedSync(nextUser.uid);
          const guestItems =
            mergedGuestFavoritesRef.current !== nextUser.uid
              ? getLocalFavorites().map((f) => ({
                  id: `${f.symbol}_${f.market}`,
                  symbol: f.symbol,
                  market: f.market,
                  note: '',
                  updatedAtMs: 0,
                }))
              : [];
          mergedGuestFavoritesRef.current = nextUser.uid;
          const mergedWl = mergeWatchlistItemsAcrossTiers(
            [latestWatchlistRef.current, items, guestItems],
            curTombstones
          );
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
            const existingKeys = new Set(items.map((w) => `${w.symbol}_${w.market}`));
            for (const w of mergedWl) {
              if (!existingKeys.has(`${w.symbol}_${w.market}`)) {
                void upsertLocalWatchlistItem(nextUser.uid, w.symbol, w.market, w.note).catch(
                  () => undefined
                );
              }
            }
          }
        },
        onSyncError: () => {
          if (!reg.activeRun || myGen !== authSessionGenRef.current) return;
          localAttachedUidRef.current = null;
          if (reg.unsubWorkspace) {
            reg.unsubWorkspace();
            reg.unsubWorkspace = null;
          }
          if (reg.unsubPaper) {
            reg.unsubPaper();
            reg.unsubPaper = null;
          }
          hasWorkspaceSnapshotRef.current = true;
          hasIndicatorsSnapshotRef.current = true;
          hasSettledAuthIndicatorsHydrationRef.current = true;
          setSyncStatus('local');
          setSyncError(null);
          setLocalNotice('Database lokal tidak dapat dibaca. Periksa izin dan kapasitas browser.');
        },
      });

      reg.unsubPaper = subscribeLocalPaperTrading(nextUser.uid, {
        onAccount: (acc) => {
          if (!reg.activeRun || myGen !== authSessionGenRef.current) return;
          if (!acc) {
            if (initializedLocalPaperUidRef.current === nextUser.uid) return;
            initializedLocalPaperUidRef.current = nextUser.uid;
            const snap = latestPaperRef.current;
            persistPaperLocal(nextUser, {
              balance: snap.balance,
              initialBalance: snap.initialBalance,
              orders: snap.orders,
              auditAction: 'INITIAL_LOCAL_LOAD',
            });
            void enqueuePaperWrite(() =>
              saveLocalPaperAccountBalance(nextUser.uid, snap.balance, snap.initialBalance)
            ).catch(() => undefined);
            return;
          }
          const curSnap = latestPaperRef.current;
          const localLedgerAhead =
            recentlySettledOrdersRef.current.size > 0 ||
            hasPendingLocalPaperWrite(nextUser.uid) ||
            (localDbHydratedUidRef.current === nextUser.uid &&
              (curSnap.balance !== acc.balance || curSnap.initialBalance !== acc.initialBalance));
          if (localLedgerAhead) {
            if (curSnap.balance !== acc.balance || curSnap.initialBalance !== acc.initialBalance) {
              void enqueuePaperWrite(() =>
                saveLocalPaperAccountBalance(nextUser.uid, curSnap.balance, curSnap.initialBalance)
              ).catch(() => undefined);
            }
            return;
          }
          memoryPaperStore.setBalance(acc.balance, acc.initialBalance);
          latestPaperRef.current = {
            ...curSnap,
            balance: acc.balance,
            initialBalance: acc.initialBalance,
          };
          setPaperBalance(acc.balance);
          setPaperInitialBalance(acc.initialBalance);
          saveLocalPaperTradingStateDual(
            {
              balance: acc.balance,
              initialBalance: acc.initialBalance,
              orders: curSnap.orders,
              updatedAtMs: Date.now(),
            },
            nextUser.uid
          );
        },
        onSyncError: () => {
          if (!reg.activeRun || myGen !== authSessionGenRef.current) return;
          localAttachedUidRef.current = null;
          if (reg.unsubWorkspace) {
            reg.unsubWorkspace();
            reg.unsubWorkspace = null;
          }
          if (reg.unsubPaper) {
            reg.unsubPaper();
            reg.unsubPaper = null;
          }
          hasWorkspaceSnapshotRef.current = true;
          hasIndicatorsSnapshotRef.current = true;
          hasSettledAuthIndicatorsHydrationRef.current = true;
          setSyncStatus('local');
          setSyncError(null);
          setLocalNotice('Database lokal tidak dapat dibaca. Periksa izin dan kapasitas browser.');
        },
      });
  };
}
