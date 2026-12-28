/** Local-only workspace and paper-trading repository backed by IndexedDB. */
import type { LocalUser } from './localAuth';
import {
  deleteLocalRecord,
  getLocalRecord,
  listLocalRecords,
  putLocalRecord,
  subscribeLocalRecords,
} from './localDatabase';
import { INDICATOR_CATALOG } from '../indicators/calculations';
import { readLocalPaperState, writeLocalPaperState } from './localPersistence';
import type { IndicatorInstance } from '../indicators/types';
import type { MarketType, Timeframe } from '../types/market';
import type { PaperOrder } from '../types/paperTrading';
import {
  validateIndicatorInstance,
  validateMarket,
  validatePaperBalanceUpdate,
  validatePaperOrderRecord,
  validateSymbol,
  validateTimeframe,
  validateWatchlistItemInput,
  validateWorkspacePref,
} from '../validation/index';

export interface WorkspacePrefRecord { symbol: string; market: MarketType; timeframe: Timeframe; }
export interface WatchlistRecord { id: string; symbol: string; market: MarketType; note: string; updatedAtMs: number; }
export interface PaperAccountRecord { balance: number; initialBalance: number; }
export type LocalUnsubscribe = () => void;

const defaultPaperAccount = (): PaperAccountRecord => ({ balance: 10_000, initialBalance: 10_000 });
const signature = (value: unknown): string => JSON.stringify(value);

export function clearLocalWorkspaceCaches(_uid?: string): void {
  // Reads are IndexedDB-backed; there is no remote cache to invalidate.
}

export function computeIndicatorDocSignature(inst: IndicatorInstance, idx: number): string {
  return signature({ idx, instanceId: inst.instanceId, id: inst.id, visible: inst.visible, params: inst.params });
}

export function computeIndicatorsListSignature(indicators: IndicatorInstance[]): string {
  return signature(indicators.map((item, index) => computeIndicatorDocSignature(item, index)));
}

export async function ensureLocalProfile(user: LocalUser, _forceRefresh = false): Promise<void> {
  await putLocalRecord(user.uid, 'profile', 'main', {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    authMode: 'device-local',
    updatedAtMs: Date.now(),
  });
}

export async function saveLocalWorkspacePreference(
  uid: string,
  preference: WorkspacePrefRecord,
): Promise<void> {
  const valid = validateWorkspacePref(preference);
  if (!valid.ok) throw new Error('Preferensi workspace tidak valid.');
  await putLocalRecord(uid, 'workspace', 'preference', valid.value);
}

export async function saveLocalIndicatorsToDb(
  uid: string,
  indicators: IndicatorInstance[],
  _knownSignatures?: Map<string, string>,
): Promise<Map<string, string>> {
  const catalog = new Set(INDICATOR_CATALOG.map((item) => item.id));
  const clean: IndicatorInstance[] = [];
  for (const item of indicators) {
    if (!catalog.has(item.id)) continue;
    const result = validateIndicatorInstance(item);
    if (result.ok) clean.push(result.value);
  }
  await putLocalRecord(uid, 'indicators', 'list', clean);
  return new Map(clean.map((item, index) => [item.instanceId, computeIndicatorDocSignature(item, index)]));
}

export async function upsertLocalWatchlistItem(
  uid: string,
  symbol: string,
  market: MarketType,
  note = '',
): Promise<void> {
  const validSymbol = validateSymbol(symbol);
  const validMarket = validateMarket(market);
  if (!validSymbol.ok || !validMarket.ok) throw new Error('Pair favorit tidak valid.');
  const id = `${validSymbol.value}_${validMarket.value}`;
  const itemResult = validateWatchlistItemInput({ id, symbol: validSymbol.value, market: validMarket.value, note, updatedAtMs: Date.now() });
  if (!itemResult.ok) throw new Error('Data favorit tidak valid.');
  await putLocalRecord(uid, 'watchlist', id, itemResult.value);
}

export async function deleteLocalWatchlistItem(uid: string, symbol: string, market: MarketType): Promise<void> {
  await deleteLocalRecord(uid, 'watchlist', `${symbol.toUpperCase()}_${market}`);
}

export interface LocalWorkspaceSubscriptions {
  onWorkspace: (pref: WorkspacePrefRecord | null) => void;
  onIndicators: (indicators: IndicatorInstance[], signatures: Map<string, string>) => void;
  onWatchlist: (items: WatchlistRecord[]) => void;
  onSyncError: (message: string) => void;
}

async function emitWorkspace(uid: string, callbacks: LocalWorkspaceSubscriptions): Promise<void> {
  try {
    const [pref, indRecord, watchRecords] = await Promise.all([
      getLocalRecord<WorkspacePrefRecord>(uid, 'workspace', 'preference'),
      getLocalRecord<IndicatorInstance[]>(uid, 'indicators', 'list'),
      listLocalRecords<WatchlistRecord>(uid, 'watchlist'),
    ]);
    callbacks.onWorkspace(pref?.value ?? null);
    const indicators = Array.isArray(indRecord?.value) ? indRecord.value : [];
    callbacks.onIndicators(indicators, new Map(indicators.map((item, index) => [item.instanceId, computeIndicatorDocSignature(item, index)])));
    callbacks.onWatchlist(watchRecords.map((record) => record.value).filter((item) => item && typeof item.symbol === 'string')
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs));
  } catch (error) {
    callbacks.onSyncError(error instanceof Error ? error.message : 'Database lokal tidak dapat dibaca.');
  }
}

export function subscribeLocalWorkspace(uid: string, callbacks: LocalWorkspaceSubscriptions): LocalUnsubscribe {
  let active = true;
  const refresh = () => { if (active) void emitWorkspace(uid, callbacks); };
  const unsubscribers = ['workspace', 'indicators', 'watchlist'].map((collection) => subscribeLocalRecords(uid, collection, refresh));
  refresh();
  return () => { active = false; unsubscribers.forEach((unsubscribe) => unsubscribe()); };
}

export async function saveLocalPaperAccountBalance(uid: string, balance: number, initialBalance?: number): Promise<void> {
  const current = await readLocalPaperState(uid);
  const requestedInitialBalance = initialBalance ?? current.initialBalance;
  const valid = validatePaperBalanceUpdate({ balance, initialBalance: requestedInitialBalance, lockedMargin: 0 });
  if (!valid.ok) throw new Error('Saldo simulasi tidak valid.');
  await writeLocalPaperState(uid, {
    ...current,
    balance: valid.value.balance,
    initialBalance: valid.value.initialBalance ?? requestedInitialBalance,
    updatedAtMs: Date.now(),
  });
}

async function readPaper(uid: string): Promise<{ account: PaperAccountRecord; orders: PaperOrder[]; exists: boolean }> {
  const [stateRecord, accountRecord, ordersRecord] = await Promise.all([
    getLocalRecord<unknown>(uid, 'paper', 'state'),
    getLocalRecord<PaperAccountRecord>(uid, 'paper', 'account'),
    getLocalRecord<PaperOrder[]>(uid, 'paper', 'orders'),
  ]);
  const state = await readLocalPaperState(uid);
  const exists = Boolean(stateRecord || accountRecord || ordersRecord);
  return {
    account: { balance: state.balance, initialBalance: state.initialBalance },
    orders: state.orders,
    exists,
  };
}

function mergeOrderList(existing: PaperOrder[], incoming: PaperOrder[]): PaperOrder[] {
  const map = new Map(existing.map((order) => [order.orderId, order]));
  for (const order of incoming) {
    const previous = map.get(order.orderId);
    if (previous?.status === 'closed' && order.status === 'open') continue;
    map.set(order.orderId, order);
  }
  return [...map.values()].sort((a, b) => b.openedAtMs - a.openedAtMs);
}

export async function createLocalPaperOrdersBatch(uid: string, orders: PaperOrder[]): Promise<void> {
  if (!orders.length) return;
  const state = await readLocalPaperState(uid);
  const clean = orders.map((order) => validatePaperOrderRecord(order, 'localOrder')).filter((result) => result.ok).map((result) => result.value);
  await writeLocalPaperState(uid, { ...state, orders: mergeOrderList(state.orders, clean), updatedAtMs: Date.now() });
}

export async function createLocalPaperOrder(uid: string, order: PaperOrder): Promise<void> {
  await createLocalPaperOrdersBatch(uid, [order]);
}

export async function updateLocalPaperOrderTargets(
  uid: string, orderId: string, takeProfit: number | null, stopLoss: number | null,
): Promise<void> {
  await updateLocalPaperOrderTargetsBatch(uid, [{ orderId, takeProfit, stopLoss }]);
}

export async function updateLocalPaperOrderTargetsBatch(
  uid: string,
  updates: Array<{ orderId: string; takeProfit: number | null; stopLoss: number | null }>,
): Promise<void> {
  const state = await readLocalPaperState(uid);
  const updateMap = new Map(updates.map((item) => [item.orderId, item]));
  const next = state.orders.map((order) => {
    const update = updateMap.get(order.orderId);
    if (!update || order.status !== 'open') return order;
    return { ...order, takeProfit: update.takeProfit, stopLoss: update.stopLoss };
  });
  await writeLocalPaperState(uid, { ...state, orders: next, updatedAtMs: Date.now() });
}

export async function settleLocalPaperOrdersBatch(
  uid: string, closedOrders: PaperOrder[], nextBalance: number, initialBalance: number,
): Promise<void> {
  const validBalance = validatePaperBalanceUpdate({ balance: nextBalance, initialBalance, lockedMargin: 0 });
  if (!validBalance.ok) throw new Error('Saldo penutupan trade tidak valid.');
  const state = await readLocalPaperState(uid);
  const closedById = new Map(closedOrders.map((order) => [order.orderId, { ...order, status: 'closed' as const, exitPrice: order.exitPrice ?? order.entryPrice, closedAtMs: order.closedAtMs ?? Date.now() }]));
  const merged = state.orders.map((order) => closedById.get(order.orderId) ?? order);
  for (const order of closedById.values()) if (!merged.some((item) => item.orderId === order.orderId)) merged.push(order);
  await writeLocalPaperState(uid, {
    balance: validBalance.value.balance,
    initialBalance: validBalance.value.initialBalance ?? initialBalance,
    orders: mergeOrderList([], merged),
    updatedAtMs: Date.now(),
  });
}

export interface LocalPaperTradingSubscriptions {
  onAccount: (account: PaperAccountRecord | null) => void;
  onOrders?: (orders: PaperOrder[]) => void;
  onSyncError: (message: string) => void;
}

export function subscribeLocalPaperTrading(uid: string, callbacks: LocalPaperTradingSubscriptions): LocalUnsubscribe {
  let active = true;
  const refresh = async () => {
    try {
      const { account, orders, exists } = await readPaper(uid);
      if (!active) return;
      callbacks.onAccount(exists ? account : null);
      callbacks.onOrders?.(orders);
    } catch (error) {
      callbacks.onSyncError(error instanceof Error ? error.message : 'Database trade lokal gagal dibaca.');
    }
  };
  const unsubAccount = subscribeLocalRecords(uid, 'paper', () => { void refresh(); });
  void refresh();
  return () => { active = false; unsubAccount(); };
}

export interface LocalWorkspaceSnapshot {
  workspace: WorkspacePrefRecord | null;
  indicators: IndicatorInstance[] | null;
  indicatorSigs: Map<string, string>;
  watchlist: WatchlistRecord[] | null;
  paperAccount: PaperAccountRecord | null;
  paperOrders: PaperOrder[];
}

export async function fetchAllLocalWorkspaceOnce(uid: string): Promise<LocalWorkspaceSnapshot> {
  const [workspace, indicators, watchlist, paper] = await Promise.all([
    getLocalRecord<WorkspacePrefRecord>(uid, 'workspace', 'preference'),
    getLocalRecord<IndicatorInstance[]>(uid, 'indicators', 'list'),
    listLocalRecords<WatchlistRecord>(uid, 'watchlist'),
    readPaper(uid),
  ]);
  const cleanIndicators = Array.isArray(indicators?.value) ? indicators.value : null;
  return {
    workspace: workspace?.value ?? null,
    indicators: cleanIndicators,
    indicatorSigs: new Map((cleanIndicators ?? []).map((item, index) => [item.instanceId, computeIndicatorDocSignature(item, index)])),
    watchlist: watchlist.map((record) => record.value),
    paperAccount: paper.exists ? paper.account : null,
    paperOrders: paper.orders,
  };
}

export async function fetchLegacyLocalPaperOrdersOnce(_uid: string): Promise<PaperOrder[]> { return []; }
