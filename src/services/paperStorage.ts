import { INDICATOR_CATALOG } from '../indicators/calculations';
import type { IndicatorInstance } from '../indicators/types';
import { DEFAULT_PAPER_BALANCE } from './paperTradingEngine';
import type { PaperOrder } from '../types/paperTrading';
import {
  INDICATOR_PARAM_SPECS,
  hasUnsafeKeys,
  safeJsonParse,
  stripUnsafeKeys,
  validateHexColor,
  validateLevelsAnyString,
  validateStochLevelsString,
  validateTimeframe,
} from '../validation/index';

export const LOCAL_PAPER_STORAGE_KEY = 'bt_paper_trading_v1';
export const LOCAL_INDICATORS_STORAGE_KEY = 'bt_indicators_v1';
export const LOCAL_WATCHLIST_STORAGE_KEY = 'bt_watchlist_v1';
export const BACKUP_CANDLES_STORAGE_KEY = 'btc_terminal_backup_candles_v1';
const IDB_NAME = 'bt_paper_trading_idb';
const IDB_VERSION = 2;
const IDB_STORE = 'paperState';
const IDB_WORKSPACE_STORE = 'workspaceCache';
const IDB_KEY = 'v1';
const MAX_LOCALSTORAGE_CLOSED_ORDERS = 150;

export interface LocalPaperTradingState {
  balance: number;
  initialBalance: number;
  orders: PaperOrder[];
  updatedAtMs?: number;
}

export interface LocalWorkspaceBackup {
  symbol: string;
  market: string;
  timeframe: string;
  indicatorsJson?: string;
  watchlistJson?: string;
  candleColorsJson?: string;
  updatedAtMs: number;
}

function sanitizePaperOrder(raw: unknown): PaperOrder | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || hasUnsafeKeys(raw)) return null;
  const o = raw as Partial<PaperOrder>;
  if (
    typeof o.orderId !== 'string' ||
    o.orderId.trim().length < 2 ||
    typeof o.symbol !== 'string' ||
    o.symbol.trim().length < 3 ||
    (o.market !== 'spot' && o.market !== 'futures') ||
    (o.side !== 'LONG' && o.side !== 'SHORT') ||
    (o.status !== 'open' && o.status !== 'closed') ||
    typeof o.entryPrice !== 'number' ||
    !Number.isFinite(o.entryPrice) ||
    o.entryPrice <= 0
  ) {
    return null;
  }

  const cleanSym = o.symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleanSym.length < 3 || cleanSym.length > 24) return null;

  const leverage =
    typeof o.leverage === 'number' && Number.isFinite(o.leverage) && o.leverage >= 1
      ? Math.min(100, Math.round(o.leverage))
      : 1;
  const quantity =
    typeof o.quantity === 'number' && Number.isFinite(o.quantity) && o.quantity > 0
      ? o.quantity
      : 1;
  const marginUsd =
    typeof o.marginUsd === 'number' && Number.isFinite(o.marginUsd) && o.marginUsd > 0
      ? o.marginUsd
      : (quantity * o.entryPrice) / leverage;
  const rawExitPrice =
    typeof o.exitPrice === 'number' && Number.isFinite(o.exitPrice) && o.exitPrice > 0
      ? o.exitPrice
      : null;
  const exitPrice = o.status === 'open' ? null : rawExitPrice ?? o.entryPrice;
  const takeProfit =
    typeof o.takeProfit === 'number' && Number.isFinite(o.takeProfit) && o.takeProfit > 0
      ? o.takeProfit
      : null;
  const stopLoss =
    typeof o.stopLoss === 'number' && Number.isFinite(o.stopLoss) && o.stopLoss > 0
      ? o.stopLoss
      : null;
  const liquidationPrice =
    typeof o.liquidationPrice === 'number' &&
    Number.isFinite(o.liquidationPrice) &&
    o.liquidationPrice > 0
      ? o.liquidationPrice
      : null;
  const realizedPnlUsd =
    typeof o.realizedPnlUsd === 'number' && Number.isFinite(o.realizedPnlUsd)
      ? o.realizedPnlUsd
      : 0;
  const roePct = typeof o.roePct === 'number' && Number.isFinite(o.roePct) ? o.roePct : 0;
  const closeReason =
    o.status === 'open'
      ? 'OPEN'
      : o.closeReason === 'MANUAL' ||
          o.closeReason === 'TP' ||
          o.closeReason === 'SL' ||
          o.closeReason === 'LIQ'
        ? o.closeReason
        : 'MANUAL';
  const openedAtMs =
    typeof o.openedAtMs === 'number' && Number.isFinite(o.openedAtMs) && o.openedAtMs > 0
      ? o.openedAtMs
      : Date.now();
  const rawClosedAtMs =
    typeof o.closedAtMs === 'number' && Number.isFinite(o.closedAtMs) && o.closedAtMs > 0
      ? Math.max(openedAtMs, o.closedAtMs)
      : openedAtMs;
  const closedAtMs = o.status === 'closed' ? rawClosedAtMs : null;

  return {
    orderId: o.orderId.trim().slice(0, 120),
    symbol: cleanSym,
    market: o.market,
    side: o.side,
    status: o.status,
    marginUsd,
    leverage,
    quantity,
    entryPrice: o.entryPrice,
    exitPrice,
    takeProfit,
    stopLoss,
    liquidationPrice,
    realizedPnlUsd,
    roePct,
    closeReason,
    openedAtMs,
    closedAtMs,
  };
}

export function sanitizeLocalPaperTradingState(
  raw: unknown
): LocalPaperTradingState {
  const fallback: LocalPaperTradingState = {
    balance: DEFAULT_PAPER_BALANCE,
    initialBalance: DEFAULT_PAPER_BALANCE,
    orders: [],
  };
  if (!raw || typeof raw !== 'object') return fallback;
  const parsed = raw as Partial<LocalPaperTradingState>;
  const balance =
    typeof parsed.balance === 'number' &&
    Number.isFinite(parsed.balance) &&
    parsed.balance >= 0
      ? parsed.balance
      : DEFAULT_PAPER_BALANCE;
  const initialBalance =
    typeof parsed.initialBalance === 'number' &&
    Number.isFinite(parsed.initialBalance) &&
    parsed.initialBalance >= 0
      ? parsed.initialBalance
      : balance;
  const orders = Array.isArray(parsed.orders)
    ? parsed.orders
        .map(sanitizePaperOrder)
        .filter((o): o is PaperOrder => o !== null)
    : [];
  const updatedAtMs =
    typeof parsed.updatedAtMs === 'number' &&
    Number.isFinite(parsed.updatedAtMs) &&
    parsed.updatedAtMs > 0
      ? parsed.updatedAtMs
      : undefined;
  return { balance, initialBalance, orders, updatedAtMs };
}

function buildCompactLocalStoragePayload(
  payload: LocalPaperTradingState
): LocalPaperTradingState {
  if (payload.orders.length <= MAX_LOCALSTORAGE_CLOSED_ORDERS) {
    return payload;
  }
  const openOrders: PaperOrder[] = [];
  const closedOrders: PaperOrder[] = [];
  for (const order of payload.orders) {
    if (order.status === 'open') {
      openOrders.push(order);
    } else {
      closedOrders.push(order);
    }
  }
  closedOrders.sort((a, b) => (b.closedAtMs ?? b.openedAtMs) - (a.closedAtMs ?? a.openedAtMs));
  const recentClosed = closedOrders.slice(0, MAX_LOCALSTORAGE_CLOSED_ORDERS);
  return {
    balance: payload.balance,
    initialBalance: payload.initialBalance,
    orders: [...openOrders, ...recentClosed],
    updatedAtMs: payload.updatedAtMs,
  };
}

export function getLocalPaperStorageKey(scopeKey?: string): string {
  const normalized = scopeKey?.trim();
  return normalized ? `${LOCAL_PAPER_STORAGE_KEY}_${normalized}` : LOCAL_PAPER_STORAGE_KEY;
}

export function getIdbPaperKey(scopeKey?: string): string {
  const normalized = scopeKey?.trim();
  return normalized ? `user_${normalized}` : IDB_KEY;
}

export function loadLocalPaperTradingStateSync(scopeKey?: string): LocalPaperTradingState {
  const fallback: LocalPaperTradingState = {
    balance: DEFAULT_PAPER_BALANCE,
    initialBalance: DEFAULT_PAPER_BALANCE,
    orders: [],
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const key = getLocalPaperStorageKey(scopeKey);
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsedRes = safeJsonParse<unknown>(raw, 'localPaperState', 4_000_000);
    if (!parsedRes.ok) return fallback;
    return sanitizeLocalPaperTradingState(parsedRes.value);
  } catch {
    return fallback;
  }
}

let cachedPaperIdb: IDBDatabase | null = null;
let cachedPaperIdbPromise: Promise<IDBDatabase | null> | null = null;

function openPaperIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (cachedPaperIdb) {
    return Promise.resolve(cachedPaperIdb);
  }
  if (cachedPaperIdbPromise) {
    return cachedPaperIdbPromise;
  }
  cachedPaperIdbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_WORKSPACE_STORE)) {
          db.createObjectStore(IDB_WORKSPACE_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          if (cachedPaperIdb === db) {
            cachedPaperIdb = null;
            cachedPaperIdbPromise = null;
          }
        };
        db.onclose = () => {
          if (cachedPaperIdb === db) {
            cachedPaperIdb = null;
            cachedPaperIdbPromise = null;
          }
        };
        cachedPaperIdb = db;
        resolve(db);
      };
      req.onerror = () => {
        cachedPaperIdbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        cachedPaperIdbPromise = null;
        resolve(null);
      };
    } catch {
      cachedPaperIdbPromise = null;
      resolve(null);
    }
  });
  return cachedPaperIdbPromise;
}

export async function loadPaperTradingStateFromIdb(
  scopeKey?: string
): Promise<LocalPaperTradingState | null> {
  const idb = await openPaperIdb();
  if (!idb) return null;
  const targetKey = getIdbPaperKey(scopeKey);
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(targetKey);
      req.onsuccess = () => {
        resolve(req.result ? sanitizeLocalPaperTradingState(req.result) : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      cachedPaperIdb = null;
      cachedPaperIdbPromise = null;
      resolve(null);
    }
  });
}

async function savePaperTradingStateToIdb(
  state: LocalPaperTradingState,
  scopeKey?: string
): Promise<void> {
  const idb = await openPaperIdb();
  if (!idb) return;
  const targetKey = getIdbPaperKey(scopeKey);
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(state, targetKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      cachedPaperIdb = null;
      cachedPaperIdbPromise = null;
      resolve();
    }
  });
}

export async function saveWorkspaceBackupToIdb(
  scopeKey: string,
  backup: LocalWorkspaceBackup
): Promise<void> {
  const idb = await openPaperIdb();
  if (!idb) return;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_WORKSPACE_STORE, 'readwrite');
      const store = tx.objectStore(IDB_WORKSPACE_STORE);
      store.put(backup, scopeKey || 'guest');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      cachedPaperIdb = null;
      cachedPaperIdbPromise = null;
      resolve();
    }
  });
}

export async function loadWorkspaceBackupFromIdb(
  scopeKey: string
): Promise<LocalWorkspaceBackup | null> {
  const idb = await openPaperIdb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_WORKSPACE_STORE, 'readonly');
      const store = tx.objectStore(IDB_WORKSPACE_STORE);
      const req = store.get(scopeKey || 'guest');
      req.onsuccess = () => resolve((req.result as LocalWorkspaceBackup) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      cachedPaperIdb = null;
      cachedPaperIdbPromise = null;
      resolve(null);
    }
  });
}

let idbWriteChain: Promise<void> = Promise.resolve();

// The compact localStorage mirror is written with a short trailing debounce and
// flushed on pagehide/visibility change: auto-settlements used to serialize the
// whole order ledger back-to-back multiple times per event on the main thread.
let pendingPaperMirrorTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPaperMirror: { serialized: string; lsKey: string } | null = null;
let lastWrittenPaperMirror: string | null = null;

function flushPendingPaperMirror(): void {
  if (pendingPaperMirrorTimer) {
    clearTimeout(pendingPaperMirrorTimer);
    pendingPaperMirrorTimer = null;
  }
  const payload = pendingPaperMirror;
  if (!payload) return;
  pendingPaperMirror = null;
  try {
    window.localStorage.setItem(payload.lsKey, payload.serialized);
    lastWrittenPaperMirror = `${payload.lsKey}\n${payload.serialized}`;
  } catch {
    // Evict disposable legacy candle cache if localStorage quota is tight, then retry on scoped key
    try {
      window.localStorage.removeItem(BACKUP_CANDLES_STORAGE_KEY);
      window.localStorage.setItem(payload.lsKey, payload.serialized);
      lastWrittenPaperMirror = `${payload.lsKey}\n${payload.serialized}`;
    } catch {
      // Full permanent dataset still safely preserved in IndexedDB
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPendingPaperMirror);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingPaperMirror();
  });
}

export function saveLocalPaperTradingStateDual(
  state: LocalPaperTradingState,
  scopeKey?: string
): void {
  if (typeof window === 'undefined') return;
  const fullPayload: LocalPaperTradingState = {
    balance: state.balance,
    initialBalance: state.initialBalance,
    orders: state.orders,
    updatedAtMs: state.updatedAtMs ?? Date.now(),
  };

  // Persist FULL unlimited dataset to IndexedDB asynchronously (hundreds of MB+ capacity)
  idbWriteChain = idbWriteChain
    .then(() => savePaperTradingStateToIdb(fullPayload, scopeKey))
    .catch(() => undefined);

  // Mirror compact fast-boot slice to strict-scoped localStorage (~5MB cap) for <2ms synchronous hydration.
  const compactPayload = buildCompactLocalStoragePayload(fullPayload);
  const serialized = JSON.stringify(compactPayload);
  const lsKey = getLocalPaperStorageKey(scopeKey);
  const mirrorSig = `${lsKey}\n${serialized}`;
  if (mirrorSig === lastWrittenPaperMirror) return;
  pendingPaperMirror = { serialized, lsKey };
  if (pendingPaperMirrorTimer) clearTimeout(pendingPaperMirrorTimer);
  pendingPaperMirrorTimer = setTimeout(flushPendingPaperMirror, 400);
}

export function mergePaperOrderLists(
  primary: PaperOrder[],
  secondary: PaperOrder[]
): PaperOrder[] {
  const byId = new Map<string, PaperOrder>();
  for (const order of secondary) {
    byId.set(order.orderId, order);
  }
  for (const order of primary) {
    const prev = byId.get(order.orderId);
    if (!prev) {
      byId.set(order.orderId, order);
      continue;
    }
    if (order.status === 'closed' && prev.status === 'open') {
      byId.set(order.orderId, order);
    } else if (prev.status === 'closed' && order.status === 'open') {
      byId.set(order.orderId, prev);
    } else {
      byId.set(order.orderId, order);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.openedAtMs - a.openedAtMs);
}

export interface LocalIndicatorsState {
  indicators: IndicatorInstance[];
  updatedAtMs: number;
  dirtyLocalSave: boolean;
}

export function createDefaultIndicators(): IndicatorInstance[] {
  // Chart default: hanya Stochastic Oscillator yang aktif.
  const stochDef = INDICATOR_CATALOG.find((def) => def.id === 'stochastic');
  if (!stochDef) return [];
  return [
    {
      instanceId: `${stochDef.id}-default`,
      id: stochDef.id,
      name: stochDef.name,
      visible: true,
      params: { ...stochDef.defaultParams },
    },
  ];
}

export function getLocalIndicatorsStorageKey(scopeKey?: string): string {
  const normalized = scopeKey?.trim();
  return normalized
    ? `${LOCAL_INDICATORS_STORAGE_KEY}_${normalized}`
    : LOCAL_INDICATORS_STORAGE_KEY;
}

export function mergeIndicatorParamPatch(
  currentParams: Record<string, number | boolean | string>,
  patch: Record<string, number | boolean | string>
): Record<string, number | boolean | string> {
  return { ...currentParams, ...patch };
}

export function sanitizeSavedIndicatorsList(rawList: unknown): IndicatorInstance[] {
  if (!Array.isArray(rawList)) return createDefaultIndicators();
  if (rawList.length === 0) return [];

  const catalogMap = new Map(INDICATOR_CATALOG.map((d) => [d.id, d]));
  const matched: IndicatorInstance[] = [];
  // TRM Array split migration: legacy combined squeeze_momentum instances carry
  // sqzB* keys; remember them so the independent trm_array instance can be restored.
  let legacySqzB: {
    enabled: boolean;
    heightAtr: number | boolean | string;
    opacity: number | boolean | string;
    smoothing: number | boolean | string;
    sensitivity: number | boolean | string;
    minimumStrength: number | boolean | string;
    showHighlights: boolean;
    highlightColor: number | boolean | string;
    highlightOpacity: number | boolean | string;
    showGlow: boolean;
    calcLength: number | boolean | string;
    calcBbMult: number | boolean | string;
    calcKcMult: number | boolean | string;
  } | null = null;

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<IndicatorInstance>;
    if (typeof raw.instanceId !== 'string' || raw.instanceId.trim().length === 0) continue;

    const targetId = raw.id;
    const def = targetId ? catalogMap.get(targetId) : undefined;
    if (!def) continue;

    const cleanParams: Record<string, number | boolean | string> = { ...def.defaultParams };
    // Saved params (empty for fresh defaults); also consumed by the SMC palette migration below.
    let sourceParams: Record<string, unknown> = {};
    if (raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params)) {
      const strippedParams = stripUnsafeKeys(raw.params) as Record<string, unknown>;
      // Migrate legacy pre-Dual Squeeze parameters cleanly if upgrading from saved presets
      sourceParams = { ...strippedParams };
      if (targetId === 'squeeze_momentum') {
        if (typeof sourceParams.kcLength === 'number' && !('sqzALength' in sourceParams)) {
          sourceParams.sqzALength = sourceParams.kcLength;
        }
        if (typeof sourceParams.kcMult === 'number' && !('sqzAKcMult' in sourceParams)) {
          sourceParams.sqzAKcMult = sourceParams.kcMult;
        }
        if ('sqzBEnabled' in sourceParams && legacySqzB === null) {
          const pick = (k: string, fallback: number | boolean | string): number | boolean | string => {
            const v = sourceParams[k];
            return typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' ? v : fallback;
          };
          legacySqzB = {
            enabled: pick('sqzBEnabled', true) !== false,
            heightAtr: pick('sqzBHeightAtr', 0.6),
            opacity: pick('sqzBOpacity', 0.68),
            smoothing: pick('sqzBSmoothing', 3),
            sensitivity: pick('sqzBSensitivity', 4),
            minimumStrength: pick('sqzBMinimumStrength', 0.25),
            showHighlights: pick('sqzBShowHighlights', true) !== false,
            highlightColor: pick('sqzBHighlightColor', '#E9FCFF'),
            highlightOpacity: pick('sqzBHighlightOpacity', 0.48),
            showGlow: pick('sqzBShowGlow', true) !== false,
            calcLength: pick('sqzALength', 20),
            calcBbMult: pick('sqzABbMult', 2.0),
            calcKcMult: pick('sqzAKcMult', 1.5),
          };
        }
      }

      for (const [k, v] of Object.entries(sourceParams)) {
        if (!(k in def.defaultParams)) continue;
        const spec = INDICATOR_PARAM_SPECS[k];
        if (!spec) continue;
        if (spec.kind === 'boolean' && typeof v === 'boolean') {
          cleanParams[k] = v;
        } else if (spec.kind === 'int' && typeof v === 'number' && Number.isFinite(v)) {
          cleanParams[k] = Math.max(spec.min, Math.min(spec.max, Math.round(v)));
        } else if (spec.kind === 'float' && typeof v === 'number' && Number.isFinite(v)) {
          cleanParams[k] = Math.max(spec.min, Math.min(spec.max, v));
        } else if (spec.kind === 'enum' && typeof v === 'string' && spec.allowed.includes(v.trim())) {
          cleanParams[k] = v.trim();
        } else if (spec.kind === 'color') {
          const hexRes = validateHexColor(v, k);
          if (hexRes.ok) cleanParams[k] = hexRes.value;
        } else if (spec.kind === 'levels') {
          const lvlRes = validateStochLevelsString(v, k);
          if (lvlRes.ok) cleanParams[k] = lvlRes.value;
        } else if (spec.kind === 'levelsAny') {
          // pertahankan level kustom indikator pane (rsiLevels, cciLevels, ...)
          const lvlAnyRes = validateLevelsAnyString(v, k);
          if (lvlAnyRes.ok) cleanParams[k] = lvlAnyRes.value;
        }
      }
    }

    // Migrate legacy SMC style inputs into the active SMC PRO - Smart Money Structure v17.2 schema.
    // Explicit new-schema values win; recognized old defaults map to the new Pine palette,
    // and genuinely custom legacy colors are preserved.
    if (targetId === 'market_structure_smc') {
      const migrateColor = (legacyKey: string, nextKey: string, legacyDefaults: string[], pineDefault: string) => {
        if (Object.prototype.hasOwnProperty.call(sourceParams, nextKey)) return;
        const value = sourceParams[legacyKey];
        if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) return;
        cleanParams[nextKey] = legacyDefaults.some((candidate) => candidate.toUpperCase() === value.toUpperCase())
          ? pineDefault
          : value.toUpperCase();
      };
      migrateColor('bullishObColor', 'bullishObBaseColor', ['#4CD4A9', '#10B981'], '#1E88A8');
      migrateColor('bearishObColor', 'bearishObBaseColor', ['#F27D86', '#EF4444'], '#B03A6E');
      migrateColor('bullishBreakerColor', 'bullishBreakerBaseColor', ['#06B6D4', '#2DD4BF'], '#3A5FB0');
      migrateColor('bearishBreakerColor', 'bearishBreakerBaseColor', ['#F97316', '#FB923C'], '#B8782E');
      migrateColor('demandColor', 'demandBaseColor', ['#6EB5FF', '#38BDF8'], '#1FA38F');
      migrateColor('supplyColor', 'supplyBaseColor', ['#F48FB1', '#C084FC'], '#7B4FB5');
      migrateColor('swingHighColor', 'structureHighBaseColor', ['#EF4444'], '#A03C8C');
      migrateColor('swingLowColor', 'structureLowBaseColor', ['#10B981'], '#2AA89C');
      if (!Object.prototype.hasOwnProperty.call(sourceParams, 'structureLineWidth') && Number.isFinite(Number(sourceParams.smcLineWidth))) {
        cleanParams.structureLineWidth = Math.max(1, Math.min(3, Math.round(Number(sourceParams.smcLineWidth))));
      }
      if (!Object.prototype.hasOwnProperty.call(sourceParams, 'zoneFillTransparency') && Number.isFinite(Number(sourceParams.zoneFillOpacity))) {
        cleanParams.zoneFillTransparency = Math.max(0, Math.min(85, Math.round(100 - Number(sourceParams.zoneFillOpacity) * 100)));
      }
      if (!Object.prototype.hasOwnProperty.call(sourceParams, 'showStructureLevels')) {
        cleanParams.showStructureLevels = typeof sourceParams.showStructureLines === 'boolean'
          ? sourceParams.showStructureLines
          : true;
      }
      // Legacy label keys are deliberately discarded: Pine v17.2 has no text/number annotations.
    }

    matched.push({
      instanceId: raw.instanceId,
      id: def.id,
      name: def.name,
      visible: Boolean(raw.visible ?? true),
      params: cleanParams,
    });
  }

  // TRM Array split: restore the independent trm_array indicator from the legacy
  // combined sqzB* settings so upgraded workspaces keep their Liquid Glass Array.
  if (legacySqzB && legacySqzB.enabled && !matched.some((inst) => inst.id === 'trm_array')) {
    const trmDef = catalogMap.get('trm_array');
    if (trmDef) {
      let migratedId = 'trm_array-default';
      let suffix = 1;
      while (matched.some((inst) => inst.instanceId === migratedId)) {
        migratedId = `trm_array-migrated-${suffix++}`;
      }
      const numOr = (v: number | boolean | string, fallback: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : fallback;
      };
      const colorOr = (v: number | boolean | string, fallback: string) =>
        typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : fallback;
      matched.push({
        instanceId: migratedId,
        id: trmDef.id,
        name: trmDef.name,
        visible: true,
        params: {
          ...trmDef.defaultParams,
          trmLength: Math.max(2, Math.min(350, Math.round(numOr(legacySqzB.calcLength, 20)))),
          trmBbMult: numOr(legacySqzB.calcBbMult, 2.0),
          trmKcMult: numOr(legacySqzB.calcKcMult, 1.5),
          trmHeightAtr: numOr(legacySqzB.heightAtr, 0.6),
          trmOpacity: numOr(legacySqzB.opacity, 0.68),
          trmSmoothing: Math.max(1, Math.min(20, Math.round(numOr(legacySqzB.smoothing, 3)))),
          trmSensitivity: numOr(legacySqzB.sensitivity, 4),
          trmMinimumStrength: numOr(legacySqzB.minimumStrength, 0.25),
          trmShowHighlights: legacySqzB.showHighlights,
          trmHighlightColor: colorOr(legacySqzB.highlightColor, '#E9FCFF'),
          trmHighlightOpacity: numOr(legacySqzB.highlightOpacity, 0.48),
          trmShowGlow: legacySqzB.showGlow,
        },
      });
    }
  }

  if (matched.length === 0) {
    return createDefaultIndicators();
  }
  return matched;
}

export function loadLocalIndicatorsSync(scopeKey?: string): LocalIndicatorsState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getLocalIndicatorsStorageKey(scopeKey));
    if (!raw) return null;
    const parsedRes = safeJsonParse<unknown>(raw, 'localIndicators', 256_000);
    if (!parsedRes.ok) return null;
    const parsed = parsedRes.value;
    if (Array.isArray(parsed)) {
      return {
        indicators: sanitizeSavedIndicatorsList(parsed),
        updatedAtMs: 0,
        dirtyLocalSave: false,
      };
    }
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Partial<LocalIndicatorsState>;
    if (!Array.isArray(obj.indicators)) return null;
    return {
      indicators: sanitizeSavedIndicatorsList(obj.indicators),
      updatedAtMs:
        typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs)
          ? obj.updatedAtMs
          : 0,
      dirtyLocalSave: Boolean(obj.dirtyLocalSave),
    };
  } catch {
    return null;
  }
}

export function saveLocalIndicatorsSync(
  state: LocalIndicatorsState,
  scopeKey?: string
): void {
  if (typeof window === 'undefined') return;
  const payload: LocalIndicatorsState = {
    indicators: sanitizeSavedIndicatorsList(state.indicators),
    updatedAtMs:
      typeof state.updatedAtMs === 'number' && Number.isFinite(state.updatedAtMs)
        ? state.updatedAtMs
        : Date.now(),
    dirtyLocalSave: Boolean(state.dirtyLocalSave),
  };
  const key = getLocalIndicatorsStorageKey(scopeKey);
  const serialized = JSON.stringify(payload);
  try {
    window.localStorage.setItem(key, serialized);
  } catch {
    try {
      window.localStorage.removeItem(BACKUP_CANDLES_STORAGE_KEY);
      window.localStorage.setItem(key, serialized);
    } catch {
      // Ignore tight localStorage quota errors; IndexedDB remains the primary durable store
    }
  }
}

export interface LocalWatchlistItem {
  id: string;
  symbol: string;
  market: 'spot' | 'futures';
  note: string;
  updatedAtMs: number;
}

export interface LocalWatchlistState {
  items: LocalWatchlistItem[];
  updatedAtMs: number;
  dirtyLocalSave: boolean;
}

export function getLocalWatchlistStorageKey(scopeKey?: string): string {
  const normalized = scopeKey?.trim();
  return normalized
    ? `${LOCAL_WATCHLIST_STORAGE_KEY}_${normalized}`
    : LOCAL_WATCHLIST_STORAGE_KEY;
}

export function sanitizeLocalWatchlistItems(rawList: unknown): LocalWatchlistItem[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const clean: LocalWatchlistItem[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<LocalWatchlistItem>;
    const rawSym = typeof raw.symbol === 'string' ? raw.symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
    if (rawSym.length < 3 || rawSym.length > 24) continue;
    const market: 'spot' | 'futures' = raw.market === 'futures' ? 'futures' : 'spot';
    const id = `${rawSym}_${market}`;
    if (seen.has(id)) continue;
    seen.add(id);
    clean.push({
      id,
      symbol: rawSym,
      market,
      note: typeof raw.note === 'string' ? raw.note.trim().slice(0, 120) : '',
      updatedAtMs:
        typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs)
          ? raw.updatedAtMs
          : 0,
    });
  }
  return clean;
}

export function loadLocalWatchlistSync(scopeKey?: string): LocalWatchlistState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getLocalWatchlistStorageKey(scopeKey));
    if (!raw) return null;
    const parsedRes = safeJsonParse<unknown>(raw, 'localWatchlist', 256_000);
    if (!parsedRes.ok) return null;
    const parsed = parsedRes.value;
    if (Array.isArray(parsed)) {
      return {
        items: sanitizeLocalWatchlistItems(parsed),
        updatedAtMs: 0,
        dirtyLocalSave: false,
      };
    }
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Partial<LocalWatchlistState>;
    if (!Array.isArray(obj.items)) return null;
    return {
      items: sanitizeLocalWatchlistItems(obj.items),
      updatedAtMs:
        typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs)
          ? obj.updatedAtMs
          : 0,
      dirtyLocalSave: Boolean(obj.dirtyLocalSave),
    };
  } catch {
    return null;
  }
}

export function saveLocalWatchlistSync(
  state: LocalWatchlistState,
  scopeKey?: string
): void {
  if (typeof window === 'undefined') return;
  const payload: LocalWatchlistState = {
    items: sanitizeLocalWatchlistItems(state.items),
    updatedAtMs:
      typeof state.updatedAtMs === 'number' && Number.isFinite(state.updatedAtMs)
        ? state.updatedAtMs
        : Date.now(),
    dirtyLocalSave: Boolean(state.dirtyLocalSave),
  };
  const key = getLocalWatchlistStorageKey(scopeKey);
  const serialized = JSON.stringify(payload);
  try {
    window.localStorage.setItem(key, serialized);
  } catch {
    try {
      window.localStorage.removeItem(BACKUP_CANDLES_STORAGE_KEY);
      window.localStorage.setItem(key, serialized);
    } catch {
      // Ignore tight localStorage quota errors; IndexedDB remains the primary durable store
    }
  }
}

export interface LocalWorkspacePrefState {
  symbol: string;
  market: 'spot' | 'futures';
  timeframe: string;
  candleColorsJson?: string;
  updatedAtMs: number;
  dirtyLocalSave: boolean;
}

const LOCAL_WORKSPACE_PREF_KEY = 'bt_workspace_pref_v1';
const LOCAL_WATCHLIST_DELETED_KEY = 'bt_watchlist_deleted_v1';
const LOCAL_INDICATORS_DELETED_KEY = 'bt_indicators_deleted_v1';

function getScopedKey(prefix: string, scopeKey?: string): string {
  const normalized = scopeKey?.trim();
  return normalized ? `${prefix}_${normalized}` : prefix;
}

export function loadLocalWorkspacePrefSync(scopeKey?: string): LocalWorkspacePrefState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getScopedKey(LOCAL_WORKSPACE_PREF_KEY, scopeKey));
    if (!raw) return null;
    const parsedRes = safeJsonParse<Partial<LocalWorkspacePrefState>>(raw, 'localWorkspacePref', 65_536);
    if (!parsedRes.ok || !parsedRes.value || typeof parsedRes.value !== 'object') return null;
    const obj = parsedRes.value;
    const sym =
      typeof obj.symbol === 'string' && obj.symbol.trim().length >= 3
        ? obj.symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24)
        : '';
    if (!sym) return null;
    const tfRes = validateTimeframe(obj.timeframe, 'timeframe');
    return {
      symbol: sym,
      market: obj.market === 'futures' ? 'futures' : 'spot',
      timeframe: tfRes.ok ? tfRes.value : '15m',
      candleColorsJson: typeof obj.candleColorsJson === 'string' ? obj.candleColorsJson : undefined,
      updatedAtMs:
        typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs)
          ? obj.updatedAtMs
          : 0,
      dirtyLocalSave: Boolean(obj.dirtyLocalSave),
    };
  } catch {
    return null;
  }
}

export function saveLocalWorkspacePrefSync(
  state: LocalWorkspacePrefState,
  scopeKey?: string
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getScopedKey(LOCAL_WORKSPACE_PREF_KEY, scopeKey),
      JSON.stringify(state)
    );
  } catch {
    // Ignore storage quota errors; IDB remains available
  }
}

function readDeletionTombstones(prefix: string, scopeKey?: string): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getScopedKey(prefix, scopeKey));
    if (!raw) return {};
    const parsedRes = safeJsonParse<Record<string, unknown>>(raw, 'tombstones', 65_536);
    if (!parsedRes.ok || !parsedRes.value || typeof parsedRes.value !== 'object') return {};
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsedRes.value)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function writeDeletionTombstones(
  prefix: string,
  map: Record<string, number>,
  scopeKey?: string
): void {
  if (typeof window === 'undefined') return;
  const entries = Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 200);
  try {
    window.localStorage.setItem(
      getScopedKey(prefix, scopeKey),
      JSON.stringify(Object.fromEntries(entries))
    );
  } catch {
    // Ignore quota limits
  }
}

export function loadWatchlistDeletedSync(scopeKey?: string): Record<string, number> {
  return readDeletionTombstones(LOCAL_WATCHLIST_DELETED_KEY, scopeKey);
}

export function recordWatchlistDeletionSync(
  symbol: string,
  market: 'spot' | 'futures',
  scopeKey?: string
): void {
  const key = `${symbol.trim().toUpperCase()}_${market === 'futures' ? 'futures' : 'spot'}`;
  const map = readDeletionTombstones(LOCAL_WATCHLIST_DELETED_KEY, scopeKey);
  map[key] = Date.now();
  writeDeletionTombstones(LOCAL_WATCHLIST_DELETED_KEY, map, scopeKey);
}

export function clearWatchlistDeletionSync(
  symbol: string,
  market: 'spot' | 'futures',
  scopeKey?: string
): void {
  const key = `${symbol.trim().toUpperCase()}_${market === 'futures' ? 'futures' : 'spot'}`;
  const map = readDeletionTombstones(LOCAL_WATCHLIST_DELETED_KEY, scopeKey);
  if (key in map) {
    delete map[key];
    writeDeletionTombstones(LOCAL_WATCHLIST_DELETED_KEY, map, scopeKey);
  }
}

export function loadIndicatorsDeletedSync(scopeKey?: string): Record<string, number> {
  return readDeletionTombstones(LOCAL_INDICATORS_DELETED_KEY, scopeKey);
}

export function recordIndicatorDeletionSync(
  indicatorKey: string,
  scopeKey?: string
): void {
  if (!indicatorKey) return;
  const map = readDeletionTombstones(LOCAL_INDICATORS_DELETED_KEY, scopeKey);
  map[indicatorKey] = Date.now();
  writeDeletionTombstones(LOCAL_INDICATORS_DELETED_KEY, map, scopeKey);
}

export function clearIndicatorDeletionSync(
  indicatorKey: string,
  scopeKey?: string
): void {
  if (!indicatorKey) return;
  const map = readDeletionTombstones(LOCAL_INDICATORS_DELETED_KEY, scopeKey);
  if (indicatorKey in map) {
    delete map[indicatorKey];
    writeDeletionTombstones(LOCAL_INDICATORS_DELETED_KEY, map, scopeKey);
  }
}

export function mergeWatchlistItemsAcrossTiers(
  sources: LocalWatchlistItem[][],
  deletedTombstones: Record<string, number> = {}
): LocalWatchlistItem[] {
  const map = new Map<string, LocalWatchlistItem>();
  for (const list of sources) {
    for (const raw of list) {
      if (!raw || !raw.symbol) continue;
      const cleanSym = raw.symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleanSym.length < 3 || cleanSym.length > 24) continue;
      const mkt: 'spot' | 'futures' = raw.market === 'futures' ? 'futures' : 'spot';
      const id = `${cleanSym}_${mkt}`;
      const ts =
        typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs)
          ? raw.updatedAtMs
          : 0;
      const deletedAt = deletedTombstones[id];
      if (deletedAt && ts <= deletedAt) {
        continue;
      }
      const existing = map.get(id);
      if (!existing) {
        map.set(id, {
          id,
          symbol: cleanSym,
          market: mkt,
          note: typeof raw.note === 'string' ? raw.note.trim().slice(0, 120) : '',
          updatedAtMs: ts,
        });
      } else {
        map.set(id, {
          id,
          symbol: cleanSym,
          market: mkt,
          note: existing.note || (typeof raw.note === 'string' ? raw.note.trim().slice(0, 120) : ''),
          updatedAtMs: Math.max(existing.updatedAtMs || 0, ts),
        });
      }
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0) || a.symbol.localeCompare(b.symbol)
  );
}

export interface IndicatorTierSource {
  items: IndicatorInstance[];
  updatedAtMs?: number;
  authoritative?: boolean;
}

export function mergeIndicatorInstancesAcrossTiers(
  sources: IndicatorTierSource[],
  deletedTombstones: Record<string, number> = {}
): IndicatorInstance[] {
  if (sources.length === 0) return [];
  const authoritative = sources.find((s) => s.authoritative);
  if (authoritative) {
    return sanitizeSavedIndicatorsList(authoritative.items);
  }

  const ordered = [...sources].sort(
    (a, b) => (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0)
  );
  const allowMultipleMap = new Map(INDICATOR_CATALOG.map((d) => [d.id, d.allowMultiple]));
  const result: IndicatorInstance[] = [];
  const seenInstanceIds = new Set<string>();
  const seenSingleIds = new Set<string>();

  for (const src of ordered) {
    const srcTs = src.updatedAtMs ?? 0;
    const sanitized = sanitizeSavedIndicatorsList(src.items);
    for (const inst of sanitized) {
      const deletedAt = deletedTombstones[inst.instanceId] ?? deletedTombstones[inst.id];
      if (deletedAt && srcTs <= deletedAt) {
        continue;
      }
      if (seenInstanceIds.has(inst.instanceId)) continue;
      if (!allowMultipleMap.get(inst.id) && seenSingleIds.has(inst.id)) continue;
      seenInstanceIds.add(inst.instanceId);
      seenSingleIds.add(inst.id);
      result.push(inst);
    }
  }

  return result;
}
