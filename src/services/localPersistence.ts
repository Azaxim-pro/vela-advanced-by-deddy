/**
 * Device-only persistence service.
 * All user/account/workspace/paper-trading data stays in browser storage.
 * Primary store: IndexedDB. Small-record fallback: LocalStorage.
 * This module never sends user data to a backend or cloud service.
 */
import type { PaperOrder } from '../types/paperTrading';
import { DEFAULT_PAPER_BALANCE } from './paperTradingEngine';
import { getLocalRecord, putLocalRecord } from './localDatabase';

export interface LocalPaperState {
  balance: number;
  initialBalance: number;
  orders: PaperOrder[];
  updatedAtMs: number;
}

export interface LocalWorkspaceState {
  symbol?: string;
  market?: string;
  timeframe?: string;
  indicatorsJson?: string;
  watchlistJson?: string;
  candleColorsJson?: string;
  updatedAtMs?: number;
}

class LocalMemoryPaperStore {
  private uid: string | null = null;
  private state: LocalPaperState = {
    balance: DEFAULT_PAPER_BALANCE,
    initialBalance: DEFAULT_PAPER_BALANCE,
    orders: [],
    updatedAtMs: 0,
  };
  setScope(uid: string | null): void {
    if (this.uid === uid) return;
    this.uid = uid;
    this.state = {
      balance: DEFAULT_PAPER_BALANCE,
      initialBalance: DEFAULT_PAPER_BALANCE,
      orders: [],
      updatedAtMs: 0,
    };
  }
  init(orders: PaperOrder[], balance: number, initialBalance: number): void {
    this.state = {
      balance: Number.isFinite(balance) && balance >= 0 ? balance : DEFAULT_PAPER_BALANCE,
      initialBalance: Number.isFinite(initialBalance) && initialBalance >= 0 ? initialBalance : DEFAULT_PAPER_BALANCE,
      orders: mergeOrders([], orders),
      updatedAtMs: Date.now(),
    };
  }
  setBalance(balance: number, initialBalance?: number): void {
    if (Number.isFinite(balance) && balance >= 0) this.state.balance = balance;
    if (initialBalance !== undefined && Number.isFinite(initialBalance) && initialBalance >= 0) this.state.initialBalance = initialBalance;
    this.state.updatedAtMs = Date.now();
  }
  getSnapshot(): LocalPaperState { return structuredClone(this.state); }
}

function mergeOrders(existing: PaperOrder[], incoming: PaperOrder[]): PaperOrder[] {
  const byId = new Map<string, PaperOrder>();
  for (const order of existing) byId.set(order.orderId, order);
  for (const order of incoming) {
    const current = byId.get(order.orderId);
    // A closed order must never be reopened by an older snapshot.
    if (current?.status === 'closed' && order.status === 'open') continue;
    byId.set(order.orderId, order);
  }
  return [...byId.values()].sort((a, b) => a.openedAtMs - b.openedAtMs);
}

const pending = new Map<string, Promise<void>>();
export const memoryPaperStore = new LocalMemoryPaperStore();

export function getLocalDbStatus() {
  return {
    configured: true,
    backingOff: false,
    backoffUntilMs: 0,
    failureCount: 0,
    mode: 'device-only' as const,
  };
}

export function resetLocalDbBackoff(): void { /* Local storage has no network backoff. */ }
export function shouldSkipLocalDbAttempt(): boolean { return false; }
export function hasPendingLocalWrite(uid: string): boolean { return pending.has(uid); }
export function hasPendingLocalPaperWrite(uid: string): boolean { return pending.has(uid); }
export async function hasPendingLocalWriteDurable(_uid: string): Promise<boolean> { return false; }

function queue(uid: string, task: () => Promise<void>): Promise<void> {
  const previous = pending.get(uid) ?? Promise.resolve();
  const next = previous.then(task, task).finally(() => {
    if (pending.get(uid) === next) pending.delete(uid);
  });
  pending.set(uid, next);
  return next;
}

/** Reads the canonical paper ledger; migrates the older split records once if needed. */
export async function readLocalPaperState(uid: string): Promise<LocalPaperState> {
  const canonical = await getLocalRecord<LocalPaperState>(uid, 'paper', 'state');
  if (canonical?.value && Array.isArray(canonical.value.orders)) {
    const value = canonical.value;
    return {
      balance: Number.isFinite(value.balance) && value.balance >= 0 ? value.balance : DEFAULT_PAPER_BALANCE,
      initialBalance: Number.isFinite(value.initialBalance) && value.initialBalance >= 0 ? value.initialBalance : DEFAULT_PAPER_BALANCE,
      orders: mergeOrders([], value.orders),
      updatedAtMs: Number.isFinite(value.updatedAtMs) ? value.updatedAtMs : canonical.updatedAtMs,
    };
  }

  const [accountRecord, ordersRecord] = await Promise.all([
    getLocalRecord<{ balance: number; initialBalance: number }>(uid, 'paper', 'account'),
    getLocalRecord<PaperOrder[]>(uid, 'paper', 'orders'),
  ]);
  const legacy: LocalPaperState = {
    balance: Number.isFinite(accountRecord?.value.balance) && accountRecord!.value.balance >= 0
      ? accountRecord!.value.balance : DEFAULT_PAPER_BALANCE,
    initialBalance: Number.isFinite(accountRecord?.value.initialBalance) && accountRecord!.value.initialBalance >= 0
      ? accountRecord!.value.initialBalance : DEFAULT_PAPER_BALANCE,
    orders: Array.isArray(ordersRecord?.value) ? mergeOrders([], ordersRecord.value) : [],
    updatedAtMs: Math.max(accountRecord?.updatedAtMs ?? 0, ordersRecord?.updatedAtMs ?? 0),
  };
  if (accountRecord || ordersRecord) await writeLocalPaperState(uid, legacy);
  return legacy;
}

/** Canonical write path for every paper-trading mutation. */
export async function writeLocalPaperState(uid: string, state: LocalPaperState): Promise<void> {
  if (!uid) throw new Error('UID akun lokal tidak valid.');
  if (!Number.isFinite(state.balance) || state.balance < 0 ||
    !Number.isFinite(state.initialBalance) || state.initialBalance < 0 ||
    !Array.isArray(state.orders)) {
    throw new Error('Snapshot paper trading lokal tidak valid.');
  }
  const clean: LocalPaperState = {
    balance: state.balance,
    initialBalance: state.initialBalance,
    orders: mergeOrders([], state.orders),
    updatedAtMs: Number.isFinite(state.updatedAtMs) ? state.updatedAtMs : Date.now(),
  };
  await putLocalRecord(uid, 'paper', 'state', clean);
}

export function enqueueLocalPaperWrite(
  uid: string,
  payload: Partial<LocalPaperState> & { orders?: PaperOrder[] },
): Promise<void> {
  return queue(uid, async () => {
    const prev = await readLocalPaperState(uid);
    const next: LocalPaperState = {
      balance: payload.balance ?? prev.balance,
      initialBalance: payload.initialBalance ?? prev.initialBalance,
      orders: payload.orders ? mergeOrders(prev.orders, payload.orders) : prev.orders,
      updatedAtMs: Date.now(),
    };
    await writeLocalPaperState(uid, next);
    memoryPaperStore.setScope(uid);
    memoryPaperStore.init(next.orders, next.balance, next.initialBalance);
  });
}

export function enqueueLocalWorkspaceWrite(uid: string, payload: LocalWorkspaceState): Promise<void> {
  return queue(uid, async () => {
    const current = await getLocalRecord<LocalWorkspaceState>(uid, 'workspace', 'backup');
    await putLocalRecord(uid, 'workspace', 'backup', {
      ...(current?.value ?? {}),
      ...payload,
      updatedAtMs: Date.now(),
    });
  });
}

export async function fetchLocalPaperState(uid: string): Promise<LocalPaperState | null> {
  if (!uid) return null;
  const state = await readLocalPaperState(uid);
  const exists = await getLocalRecord<LocalPaperState>(uid, 'paper', 'state');
  return exists ? state : null;
}

export async function fetchLocalWorkspace(uid: string): Promise<LocalWorkspaceState | null> {
  if (!uid) return null;
  return (await getLocalRecord<LocalWorkspaceState>(uid, 'workspace', 'backup'))?.value ?? null;
}

export async function flushLocalWrites(uid: string): Promise<boolean> {
  try { await pending.get(uid); return true; } catch { return false; }
}

export async function savePaperLocal(
  uid: string,
  payload: Partial<LocalPaperState> & { orders?: PaperOrder[] },
): Promise<boolean> {
  try { await enqueueLocalPaperWrite(uid, payload); return true; } catch { return false; }
}
