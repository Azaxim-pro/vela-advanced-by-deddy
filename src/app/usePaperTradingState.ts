import { useCallback, useMemo, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import {
  enqueueLocalPaperWrite,
  flushLocalWrites,
  memoryPaperStore,
  resetLocalDbBackoff,
} from '../services/localPersistence';
import {
  loadLocalPaperTradingStateSync,
  saveLocalPaperTradingStateDual,
} from '../services/paperStorage';
import { type OrderEnvelopeTracker } from '../services/paperTradingEngine';
import { type Candle } from '../types/market';
import { type PaperOrder } from '../types/paperTrading';
import { type LocalUser as User } from '../services/localAuth';

export interface PaperTradingState {
  paperBalance: number;
  setPaperBalance: Dispatch<SetStateAction<number>>;
  paperInitialBalance: number;
  setPaperInitialBalance: Dispatch<SetStateAction<number>>;
  paperOrders: PaperOrder[];
  setPaperOrders: Dispatch<SetStateAction<PaperOrder[]>>;
  paperLivePrices: Record<string, number>;
  setPaperLivePrices: Dispatch<SetStateAction<Record<string, number>>>;
  latestPaperLivePricesRef: RefObject<Record<string, number>>;
  paperPriceUpdatedAtRef: RefObject<Record<string, number>>;
  paperLiveStateSyncAtRef: RefObject<number>;
  lastPaperEvalRunAtRef: RefObject<number>;
  openOrdersCacheRef: RefObject<{ source: PaperOrder[]; open: PaperOrder[] }>;
  latestPaperRef: RefObject<{
    balance: number;
    initialBalance: number;
    orders: PaperOrder[];
  }>;
  hasHydratedIdbRef: RefObject<boolean>;
  guestMutatedBeforeIdbRef: RefObject<boolean>;
  settlingPaperIdsRef: RefObject<Set<string>>;
  recentlySettledOrdersRef: RefObject<Map<string, PaperOrder>>;
  postEntryEnvelopesRef: RefObject<Map<string, OrderEnvelopeTracker>>;
  latestCandlesMetaRef: RefObject<{ assetKey: string; candles: Candle[] }>;
  evaluateAndSettlePaperOrdersSyncRef: RefObject<
    (feedUpdate?: {
      assetKey: string;
      price?: number;
      updatedAtMs?: number;
      candleBars?: ReadonlyArray<Candle>;
    }) => void
  >;
  initializedLocalPaperUidRef: RefObject<string | null>;
  authSessionGenRef: RefObject<number>;
  prevAuthUidRef: RefObject<string | null>;
  localDbHydratedUidRef: RefObject<string | null>;
  localAttachedUidRef: RefObject<string | null>;
  attachLocalSubscriptionsRef: RefObject<(() => void) | null>;
  enqueuePaperWrite: (task: () => Promise<void>) => Promise<void>;
  enqueueBatchedPaperWrite: (task: () => Promise<void>) => Promise<void>;
  commitPaperMemoryAndLocal: (
    balance: number,
    initialBalance: number,
    orders: PaperOrder[],
    uid?: string | null
  ) => void;
  persistPaperLocal: (
    targetUser: User | null,
    payload: {
      balance?: number;
      initialBalance?: number;
      orders?: PaperOrder[];
      auditAction?: string;
      auditDetails?: string;
    }
  ) => void;
}

export function usePaperTradingState(): PaperTradingState {
  // Paper Trading State (device-only: runtime memory -> IndexedDB -> LocalStorage)
  const initialLocalPaper = useMemo(() => {
    const local = loadLocalPaperTradingStateSync();
    memoryPaperStore.init(local.orders, local.balance, local.initialBalance);
    return local;
  }, []);
  const [paperBalance, setPaperBalance] = useState<number>(initialLocalPaper.balance);
  const [paperInitialBalance, setPaperInitialBalance] = useState<number>(
    initialLocalPaper.initialBalance
  );
  const [paperOrders, setPaperOrders] = useState<PaperOrder[]>(initialLocalPaper.orders);
  const [paperLivePrices, setPaperLivePrices] = useState<Record<string, number>>({});
  const latestPaperLivePricesRef = useRef<Record<string, number>>(paperLivePrices);
  latestPaperLivePricesRef.current = paperLivePrices;
  const paperPriceUpdatedAtRef = useRef<Record<string, number>>({});
  // Perf guards: throttle per-tick React state churn + reuse the filtered open-order list.
  const paperLiveStateSyncAtRef = useRef(0);
  const lastPaperEvalRunAtRef = useRef(0);
  const openOrdersCacheRef = useRef<{ source: PaperOrder[]; open: PaperOrder[] }>({
    source: [],
    open: [],
  });
  const latestPaperRef = useRef({
    balance: paperBalance,
    initialBalance: paperInitialBalance,
    orders: paperOrders,
  });
  latestPaperRef.current = {
    balance: paperBalance,
    initialBalance: paperInitialBalance,
    orders: paperOrders,
  };
  const hasHydratedIdbRef = useRef(false);
  const guestMutatedBeforeIdbRef = useRef(false);
  const settlingPaperIdsRef = useRef<Set<string>>(new Set());
  const recentlySettledOrdersRef = useRef<Map<string, PaperOrder>>(new Map());
  const postEntryEnvelopesRef = useRef<Map<string, OrderEnvelopeTracker>>(new Map());
  const latestCandlesMetaRef = useRef<{ assetKey: string; candles: Candle[] }>({
    assetKey: '',
    candles: [],
  });
  const evaluateAndSettlePaperOrdersSyncRef = useRef<
    (feedUpdate?: {
      assetKey: string;
      price?: number;
      updatedAtMs?: number;
      candleBars?: ReadonlyArray<Candle>;
    }) => void
  >(() => {});
  const initializedLocalPaperUidRef = useRef<string | null>(null);
  const authSessionGenRef = useRef(0);
  const prevAuthUidRef = useRef<string | null>(null);
  const localDbHydratedUidRef = useRef<string | null>(null);
  const localAttachedUidRef = useRef<string | null>(null);
  const attachLocalSubscriptionsRef = useRef<(() => void) | null>(null);
  const paperWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const enqueuePaperWrite = useCallback((task: () => Promise<void>) => {
    const next = paperWriteQueueRef.current.then(task, task);
    paperWriteQueueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const enqueueBatchedPaperWrite = useCallback(
    (task: () => Promise<void>) => enqueuePaperWrite(task),
    [enqueuePaperWrite]
  );

  const commitPaperMemoryAndLocal = useCallback(
    (balance: number, initialBalance: number, orders: PaperOrder[], uid?: string | null) => {
      memoryPaperStore.init(orders, balance, initialBalance);
      saveLocalPaperTradingStateDual(
        {
          balance,
          initialBalance,
          orders,
          updatedAtMs: Date.now(),
        },
        uid ?? undefined
      );
    },
    []
  );

  const persistPaperLocal = useCallback(
    (
      targetUser: User | null,
      payload: {
        balance?: number;
        initialBalance?: number;
        orders?: PaperOrder[];
        auditAction?: string;
        auditDetails?: string;
      }
    ) => {
      if (!targetUser || !targetUser.isLocalAccount) return;
      resetLocalDbBackoff();
      enqueueLocalPaperWrite(targetUser.uid, payload);
      void flushLocalWrites(targetUser.uid);
    },
    []
  );
  return {
    paperBalance,
    setPaperBalance,
    paperInitialBalance,
    setPaperInitialBalance,
    paperOrders,
    setPaperOrders,
    paperLivePrices,
    setPaperLivePrices,
    latestPaperLivePricesRef,
    paperPriceUpdatedAtRef,
    paperLiveStateSyncAtRef,
    lastPaperEvalRunAtRef,
    openOrdersCacheRef,
    latestPaperRef,
    hasHydratedIdbRef,
    guestMutatedBeforeIdbRef,
    settlingPaperIdsRef,
    recentlySettledOrdersRef,
    postEntryEnvelopesRef,
    latestCandlesMetaRef,
    evaluateAndSettlePaperOrdersSyncRef,
    initializedLocalPaperUidRef,
    authSessionGenRef,
    prevAuthUidRef,
    localDbHydratedUidRef,
    localAttachedUidRef,
    attachLocalSubscriptionsRef,
    enqueuePaperWrite,
    enqueueBatchedPaperWrite,
    commitPaperMemoryAndLocal,
    persistPaperLocal,
  };
}
