/**
 * Device-local database for Pro Market Terminal.
 * Primary durable store: IndexedDB. Fallback for small records: localStorage.
 * No remote database, authentication provider, or cloud synchronization is used.
 */
export type LocalStoreTier = 'indexeddb' | 'localstorage';

export interface LocalRecord<T = unknown> {
  id: string;
  uid: string;
  collection: string;
  key: string;
  value: T;
  updatedAtMs: number;
  revision: number;
  deleted?: boolean;
}

export interface LocalAccountRecord {
  uid: string;
  email: string;
  displayName: string;
  salt: string;
  passwordHash: string;
  iterations: number;
  createdAtMs: number;
  updatedAtMs: number;
}

const DB_NAME = 'pro-market-terminal-local-db-v1';
const DB_VERSION = 1;
const RECORDS_STORE = 'records';
const ACCOUNTS_STORE = 'accounts';
const LS_RECORD_PREFIX = 'pm_local_record_v1:';
const LS_ACCOUNT_PREFIX = 'pm_local_account_v1:';
const LOCALSTORAGE_MIRROR_MAX_CHARS = 120_000;

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memoryRecords = new Map<string, LocalRecord>();
const memoryAccounts = new Map<string, LocalAccountRecord>();
const listeners = new Map<string, Set<() => void>>();
let broadcast: BroadcastChannel | null = null;
const localWriteQueues = new Map<string, Promise<unknown>>();

type LocalLockManager = {
  request<T>(name: string, options: { mode: 'exclusive' }, callback: () => Promise<T>): Promise<T>;
};

async function withLocalWriteLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  const lockManager = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { locks?: LocalLockManager }).locks
    : undefined;
  if (lockManager?.request) {
    return lockManager.request(`pro-market-terminal:${name}`, { mode: 'exclusive' }, task);
  }
  // Same-tab fallback for browsers without the Web Locks API.
  const previous = localWriteQueues.get(name) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  localWriteQueues.set(name, next);
  try {
    return await next;
  } finally {
    if (localWriteQueues.get(name) === next) localWriteQueues.delete(name);
  }
}

function recordId(uid: string, collection: string, key: string): string {
  return `${uid}\u001f${collection}\u001f${key}`;
}

function eventKey(uid: string, collection: string): string {
  return `${uid}\u001f${collection}`;
}

function safeJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function isValidLocalRecord<T>(value: unknown): value is LocalRecord<T> {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<LocalRecord<T>>;
  return typeof item.id === 'string' && typeof item.uid === 'string' &&
    typeof item.collection === 'string' && typeof item.key === 'string' &&
    Number.isFinite(item.updatedAtMs) && Number.isInteger(item.revision) &&
    (item.revision ?? 0) >= 1 &&
    (item.deleted === undefined || typeof item.deleted === 'boolean') &&
    item.id === recordId(item.uid, item.collection, item.key);
}

function isValidLocalAccount(value: unknown): value is LocalAccountRecord {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<LocalAccountRecord>;
  return typeof item.uid === 'string' && /^local_[a-f0-9]{16,64}$/i.test(item.uid) &&
    typeof item.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email) &&
    typeof item.displayName === 'string' && item.displayName.length <= 80 &&
    typeof item.salt === 'string' && /^[a-f0-9]{32}$/i.test(item.salt) &&
    typeof item.passwordHash === 'string' && /^[a-f0-9]{64}$/i.test(item.passwordHash) &&
    typeof item.iterations === 'number' && Number.isInteger(item.iterations) && item.iterations >= 100_000 && item.iterations <= 2_000_000 &&
    Number.isFinite(item.createdAtMs) && Number.isFinite(item.updatedAtMs);
}

function notify(uid: string, collection: string): void {
  const key = eventKey(uid, collection);
  for (const listener of listeners.get(key) ?? []) {
    try { listener(); } catch { /* isolated subscriber */ }
  }
  try { broadcast?.postMessage({ uid, collection }); } catch { /* optional cross-tab channel */ }
}

if (typeof BroadcastChannel !== 'undefined') {
  try {
    broadcast = new BroadcastChannel('pm-local-db-events-v1');
    broadcast.onmessage = (event: MessageEvent) => {
      const data = event.data as { uid?: unknown; collection?: unknown } | null;
      if (data && typeof data.uid === 'string' && typeof data.collection === 'string') {
        for (const listener of listeners.get(eventKey(data.uid, data.collection)) ?? []) {
          try { listener(); } catch { /* isolated subscriber */ }
        }
      }
    };
  } catch { broadcast = null; }
}

export function openLocalDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let settled = false;
    const failOpen = () => {
      if (settled) return;
      settled = true;
      dbPromise = null;
      resolve(null);
    };
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(RECORDS_STORE)) {
          const store = db.createObjectStore(RECORDS_STORE, { keyPath: 'id' });
          store.createIndex('uidCollection', ['uid', 'collection'], { unique: false });
          store.createIndex('uid', 'uid', { unique: false });
        }
        if (!db.objectStoreNames.contains(ACCOUNTS_STORE)) {
          const store = db.createObjectStore(ACCOUNTS_STORE, { keyPath: 'uid' });
          store.createIndex('email', 'email', { unique: true });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) { db.close(); return; }
        settled = true;
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
      request.onerror = failOpen;
      request.onblocked = failOpen;
    } catch { failOpen(); }
  });
  return dbPromise;
}

async function getStoredLocalRecord<T>(uid: string, collection: string, key: string): Promise<LocalRecord<T> | null> {
  const id = recordId(uid, collection, key);
  const db = await openLocalDatabase();
  let indexed: LocalRecord<T> | null = null;
  if (db) {
    try {
      indexed = await new Promise<LocalRecord<T> | null>((resolve, reject) => {
        const tx = db.transaction(RECORDS_STORE, 'readonly');
        const req = tx.objectStore(RECORDS_STORE).get(id);
        req.onsuccess = () => {
          const value = req.result as unknown;
          resolve(isValidLocalRecord<T>(value) ? value : null);
        };
        req.onerror = () => reject(req.error);
      });
    } catch { /* use other device-local copies */ }
  }
  let local: LocalRecord<T> | null = null;
  try {
    const parsed = safeJson<unknown>(localStorage.getItem(`${LS_RECORD_PREFIX}${id}`));
    if (isValidLocalRecord<T>(parsed)) local = parsed;
  } catch { /* LocalStorage may be unavailable */ }
  const memoryValue = memoryRecords.get(id) as LocalRecord<T> | undefined;
  const memory = isValidLocalRecord<T>(memoryValue) ? memoryValue : null;
  const winner = newestRecord([indexed, local, memory]);
  if (winner) memoryRecords.set(id, winner);
  return winner;
}

async function putLocalRecordUnlocked<T>(
  uid: string,
  collection: string,
  key: string,
  value: T,
): Promise<{ tier: LocalStoreTier }> {
  if (!uid || !collection || !key) throw new Error('Local record key tidak valid.');
  const id = recordId(uid, collection, key);
  const now = Date.now();
  const existing = await getStoredLocalRecord<unknown>(uid, collection, key);
  const record: LocalRecord<T> = {
    id, uid, collection, key, value,
    // Monotonic metadata ensures a new write can supersede an earlier tombstone
    // even when the device clock has millisecond resolution or moves backwards.
    updatedAtMs: Math.max(now, (existing?.updatedAtMs ?? 0) + 1),
    revision: (existing?.revision ?? 0) + 1,
  };
  const db = await openLocalDatabase();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(RECORDS_STORE, 'readwrite');
        tx.objectStore(RECORDS_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write gagal.'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write dibatalkan.'));
      });
      memoryRecords.set(id, record);
      // Keep a compact device-local mirror for small records. Large ledgers remain
      // IndexedDB-only to avoid exhausting LocalStorage's much smaller quota.
      try {
        const serialized = JSON.stringify(record);
        if (serialized.length <= LOCALSTORAGE_MIRROR_MAX_CHARS) {
          localStorage.setItem(`${LS_RECORD_PREFIX}${id}`, serialized);
        }
      } catch { /* IndexedDB write is already durable; mirror is best-effort. */ }
      notify(uid, collection);
      return { tier: 'indexeddb' };
    } catch { /* fall through to localStorage backup */ }
  }
  try {
    localStorage.setItem(`${LS_RECORD_PREFIX}${id}`, JSON.stringify(record));
    memoryRecords.set(id, record);
    notify(uid, collection);
    return { tier: 'localstorage' };
  } catch {
    throw new Error('Penyimpanan lokal tidak tersedia. Aktifkan ruang penyimpanan browser dan coba lagi.');
  }
}

export function putLocalRecord<T>(
  uid: string,
  collection: string,
  key: string,
  value: T,
): Promise<{ tier: LocalStoreTier }> {
  if (!uid || !collection || !key) return Promise.reject(new Error('Local record key tidak valid.'));
  return withLocalWriteLock(`record:${recordId(uid, collection, key)}`, () =>
    putLocalRecordUnlocked(uid, collection, key, value)
  );
}

function newestRecord<T>(records: Array<LocalRecord<T> | null>): LocalRecord<T> | null {
  const valid = records.filter((item): item is LocalRecord<T> => Boolean(item));
  if (!valid.length) return null;
  // updatedAtMs -> revision -> tombstone ordering resolves mirrored copies of
  // the same record. The former JSON.stringify(value) tie-breaker serialized the
  // full record value (for the paper ledger, the whole order history) twice per
  // comparison on EVERY read and never removed because exact metadata ties carry
  // identical mirrored payloads.
  return valid.sort((a, b) =>
    b.updatedAtMs - a.updatedAtMs ||
    b.revision - a.revision ||
    Number(Boolean(b.deleted)) - Number(Boolean(a.deleted))
  )[0] ?? null;
}

export async function getLocalRecord<T>(uid: string, collection: string, key: string): Promise<LocalRecord<T> | null> {
  const winner = await getStoredLocalRecord<T>(uid, collection, key);
  return winner && !winner.deleted ? winner : null;
}

export async function listLocalRecords<T>(uid: string, collection: string): Promise<LocalRecord<T>[]> {
  const result = new Map<string, LocalRecord<T>>();
  const merge = (item: LocalRecord<T>) => {
    const current = result.get(item.id);
    const winner = newestRecord([current ?? null, item]);
    if (winner) result.set(item.id, winner);
  };
  const db = await openLocalDatabase();
  if (db) {
    try {
      const items = await new Promise<LocalRecord<T>[]>((resolve, reject) => {
        const tx = db.transaction(RECORDS_STORE, 'readonly');
        const index = tx.objectStore(RECORDS_STORE).index('uidCollection');
        const req = index.getAll(IDBKeyRange.only([uid, collection]));
        req.onsuccess = () => resolve((req.result as LocalRecord<T>[]) ?? []);
        req.onerror = () => reject(req.error);
      });
      for (const item of items) if (isValidLocalRecord<T>(item)) merge(item);
    } catch { /* use LocalStorage and memory copies */ }
  }
  for (const item of memoryRecords.values()) {
    if (isValidLocalRecord<T>(item) && item.uid === uid && item.collection === collection) merge(item);
  }
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k?.startsWith(LS_RECORD_PREFIX)) continue;
      const item = safeJson<LocalRecord<T>>(localStorage.getItem(k));
      if (isValidLocalRecord<T>(item) && item.uid === uid && item.collection === collection) merge(item);
    }
  } catch { /* use available local copies */ }
  return [...result.values()]
    .filter((item) => !item.deleted)
    .sort((a, b) => a.updatedAtMs - b.updatedAtMs);
}

async function deleteLocalRecordUnlocked(uid: string, collection: string, key: string): Promise<void> {
  const id = recordId(uid, collection, key);
  const existing = await getStoredLocalRecord<unknown>(uid, collection, key);
  const tombstone: LocalRecord<null> = {
    id, uid, collection, key, value: null,
    updatedAtMs: Math.max(Date.now(), (existing?.updatedAtMs ?? 0) + 1),
    revision: (existing?.revision ?? 0) + 1,
    deleted: true,
  };
  const db = await openLocalDatabase();
  let deleted = false;
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(RECORDS_STORE, 'readwrite');
        tx.objectStore(RECORDS_STORE).put(tombstone);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      deleted = true;
    } catch { /* try LocalStorage tombstone */ }
  }
  try {
    localStorage.setItem(`${LS_RECORD_PREFIX}${id}`, JSON.stringify(tombstone));
    deleted = true;
  } catch { /* another durable local tier may still have succeeded */ }
  if (!deleted) throw new Error('Record lokal tidak dapat dihapus karena storage tidak tersedia.');
  memoryRecords.set(id, tombstone);
  notify(uid, collection);
}

export function deleteLocalRecord(uid: string, collection: string, key: string): Promise<void> {
  if (!uid || !collection || !key) return Promise.reject(new Error('Local record key tidak valid.'));
  return withLocalWriteLock(`record:${recordId(uid, collection, key)}`, () =>
    deleteLocalRecordUnlocked(uid, collection, key)
  );
}

export function subscribeLocalRecords(uid: string, collection: string, listener: () => void): () => void {
  const key = eventKey(uid, collection);
  const bucket = listeners.get(key) ?? new Set<() => void>();
  bucket.add(listener);
  listeners.set(key, bucket);
  return () => {
    bucket.delete(listener);
    if (bucket.size === 0) listeners.delete(key);
  };
}

async function putLocalAccountUnlocked(account: LocalAccountRecord): Promise<LocalStoreTier> {
  if (!isValidLocalAccount(account)) throw new Error('Record akun lokal tidak valid.');
  const normalized = { ...account, email: account.email.trim().toLowerCase() };
  const existingByEmail = await findLocalAccountByEmail(normalized.email);
  if (existingByEmail && existingByEmail.uid !== normalized.uid) {
    throw new Error('Akun lokal dengan email tersebut sudah ada pada perangkat ini.');
  }

  const existingByUid = await getLocalAccount(normalized.uid);
  const nextAccount: LocalAccountRecord = {
    ...normalized,
    createdAtMs: existingByUid?.createdAtMs ?? normalized.createdAtMs,
    updatedAtMs: Math.max(Date.now(), (existingByUid?.updatedAtMs ?? 0) + 1),
  };
  const db = await openLocalDatabase();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(ACCOUNTS_STORE, 'readwrite');
        tx.objectStore(ACCOUNTS_STORE).put(nextAccount);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB account write failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB account write aborted.'));
      });
      memoryAccounts.set(nextAccount.uid, nextAccount);
      try {
        localStorage.setItem(`${LS_ACCOUNT_PREFIX}${nextAccount.uid}`, JSON.stringify(nextAccount));
      } catch { /* IndexedDB remains the confirmed durable account store. */ }
      return 'indexeddb';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'ConstraintError') {
        throw new Error('Email tersebut sudah digunakan oleh akun lokal lain pada perangkat ini.');
      }
      /* Other storage failures may use the device-local LocalStorage fallback. */
    }
  }
  try {
    localStorage.setItem(`${LS_ACCOUNT_PREFIX}${nextAccount.uid}`, JSON.stringify(nextAccount));
    memoryAccounts.set(nextAccount.uid, nextAccount);
    return 'localstorage';
  } catch {
    throw new Error('Database akun lokal tidak tersedia.');
  }
}

export function putLocalAccount(account: LocalAccountRecord): Promise<LocalStoreTier> {
  if (!account || typeof account.email !== 'string') {
    return Promise.reject(new Error('Record akun lokal tidak valid.'));
  }
  const normalizedEmail = account.email.trim().toLowerCase();
  return withLocalWriteLock(`account-email:${normalizedEmail}`, () => putLocalAccountUnlocked(account));
}

export async function getLocalAccount(uid: string): Promise<LocalAccountRecord | null> {
  const db = await openLocalDatabase();
  let indexed: LocalAccountRecord | null = null;
  if (db) {
    try {
      indexed = await new Promise<LocalAccountRecord | null>((resolve, reject) => {
        const tx = db.transaction(ACCOUNTS_STORE, 'readonly');
        const req = tx.objectStore(ACCOUNTS_STORE).get(uid);
        req.onsuccess = () => {
          const value = req.result as unknown;
          resolve(isValidLocalAccount(value) ? value : null);
        };
        req.onerror = () => reject(req.error);
      });
    } catch { /* use LocalStorage and memory copies */ }
  }
  let local: LocalAccountRecord | null = null;
  try {
    const value = safeJson<unknown>(localStorage.getItem(`${LS_ACCOUNT_PREFIX}${uid}`));
    if (isValidLocalAccount(value)) local = value;
  } catch { /* LocalStorage may be unavailable */ }
  const memoryValue = memoryAccounts.get(uid);
  const memory = isValidLocalAccount(memoryValue) ? memoryValue : null;
  const winner = [indexed, local, memory]
    .filter((item): item is LocalAccountRecord => Boolean(item))
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0] ?? null;
  if (winner) memoryAccounts.set(uid, winner);
  return winner;
}

export async function findLocalAccountByEmail(email: string): Promise<LocalAccountRecord | null> {
  const normalized = email.trim().toLowerCase();
  const candidates: LocalAccountRecord[] = [];
  const db = await openLocalDatabase();
  if (db) {
    try {
      const values = await new Promise<LocalAccountRecord[]>((resolve, reject) => {
        const tx = db.transaction(ACCOUNTS_STORE, 'readonly');
        const req = tx.objectStore(ACCOUNTS_STORE).getAll();
        req.onsuccess = () => resolve(((req.result as unknown[]) ?? []).filter(isValidLocalAccount));
        req.onerror = () => reject(req.error);
      });
      candidates.push(...values.filter((value) => value.email.trim().toLowerCase() === normalized));
    } catch { /* use LocalStorage and memory copies */ }
  }
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(LS_ACCOUNT_PREFIX)) continue;
      const value = safeJson<unknown>(localStorage.getItem(key));
      if (isValidLocalAccount(value) && value.email.trim().toLowerCase() === normalized) candidates.push(value);
    }
  } catch { /* use available local copies */ }
  for (const value of memoryAccounts.values()) {
    if (isValidLocalAccount(value) && value.email.trim().toLowerCase() === normalized) candidates.push(value);
  }
  const winner = candidates.sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0] ?? null;
  if (winner) memoryAccounts.set(winner.uid, winner);
  return winner;
}

export async function checkLocalStorageHealth(): Promise<{ indexedDb: boolean; localStorage: boolean }> {
  const db = await openLocalDatabase();
  let indexedDbOk = false;
  if (db) {
    const healthId = `__pm_storage_health__:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(RECORDS_STORE, 'readwrite');
        const store = tx.objectStore(RECORDS_STORE);
        store.put({ id: healthId, uid: '__health__', collection: '__health__', key: healthId, value: true, updatedAtMs: Date.now(), revision: 1 });
        store.delete(healthId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      indexedDbOk = true;
    } catch { indexedDbOk = false; }
  }
  let localStorageOk = false;
  try {
    const key = `__pm_health_${Date.now()}`;
    localStorage.setItem(key, '1');
    localStorage.removeItem(key);
    localStorageOk = true;
  } catch { localStorageOk = false; }
  return { indexedDb: indexedDbOk, localStorage: localStorageOk };
}

export async function exportLocalDatabase(uid: string): Promise<Record<string, unknown>> {
  const collections = ['profile', 'workspace', 'indicators', 'watchlist', 'paper'];
  const result: Record<string, unknown> = { exportedAtMs: Date.now(), uid, version: 1 };
  for (const collection of collections) {
    result[collection] = await listLocalRecords(uid, collection);
  }
  return result;
}
