import {
  findLocalAccountByEmail,
  getLocalAccount,
  putLocalAccount,
  type LocalAccountRecord,
} from './localDatabase';

export interface LocalUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  /** Marks a device-local identity; this is not email verification. */
  isLocalAccount: true;
}

type AuthListener = (user: LocalUser | null) => void;
const SESSION_KEY = 'pm_local_auth_session_v1';
const PBKDF2_ITERATIONS = 310_000;
const listeners = new Set<AuthListener>();
let authVersion = 0;
let sessionHydration: Promise<void> | null = null;
let inMemorySessionUid: string | null = null;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[0-9a-f]+$/i.test(value) || value.length % 2 !== 0) throw new Error('Credential lokal rusak.');
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function equalConstantTime(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function derivePasswordHash(password: string, salt: Uint8Array<ArrayBuffer>, iterations = PBKDF2_ITERATIONS): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('WebCrypto tidak tersedia. Gunakan HTTPS atau localhost.');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, 256);
  return bytesToHex(new Uint8Array(bits));
}

function toUser(account: LocalAccountRecord): LocalUser {
  return {
    uid: account.uid,
    email: account.email,
    displayName: account.displayName,
    photoURL: null,
    isLocalAccount: true,
  };
}

export const auth: { currentUser: LocalUser | null } = { currentUser: null };
function publish(user: LocalUser | null): void {
  authVersion += 1;
  auth.currentUser = user;
  inMemorySessionUid = user?.uid ?? null;
  for (const listener of listeners) {
    try { listener(user); } catch { /* isolate auth listeners */ }
  }
}

async function hydrateSessionOnce(): Promise<void> {
  if (!sessionHydration) {
    const versionAtStart = authVersion;
    sessionHydration = (async () => {
      let uid = inMemorySessionUid;
      try { uid = sessionStorage.getItem(SESSION_KEY) || uid; }
      catch { /* a memory session remains usable until this tab closes */ }
      let restored: LocalUser | null = null;
      if (uid) {
        const account = await getLocalAccount(uid).catch(() => null);
        if (account) restored = toUser(account);
        else {
          inMemorySessionUid = null;
          try { sessionStorage.removeItem(SESSION_KEY); } catch { /* unavailable */ }
        }
      }
      // An explicit sign-in/sign-out during hydration always wins over an older read.
      if (authVersion === versionAtStart) auth.currentUser = restored;
    })().catch(() => {
      if (authVersion === versionAtStart) auth.currentUser = null;
    });
  }
  await sessionHydration;
}

export function onAuthStateChanged(_auth: typeof auth, callback: AuthListener): () => void {
  let active = true;
  let delivered = false;
  const listener: AuthListener = (user) => {
    if (!active) return;
    delivered = true;
    callback(user);
  };
  listeners.add(listener);
  void hydrateSessionOnce().then(() => {
    if (active && !delivered) listener(auth.currentUser);
  });
  return () => { active = false; listeners.delete(listener); };
}

export async function signInLocalAccount(input: {
  email: string;
  password: string;
  displayName?: string;
  createAccount?: boolean;
}): Promise<LocalUser> {
  const email = input.email.trim().toLowerCase();
  const password = input.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Format email tidak valid.');
  if (password.length < 10 || password.length > 256) throw new Error('Kata sandi harus 10-256 karakter.');

  let account = await findLocalAccountByEmail(email);
  if (input.createAccount) {
    if (account) throw new Error('Akun lokal dengan email tersebut sudah ada.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const passwordHash = await derivePasswordHash(password, salt);
    account = {
      uid: `local_${crypto.randomUUID().replace(/-/g, '')}`,
      email,
      displayName: (input.displayName?.trim() || email.split('@')[0]).slice(0, 80),
      salt: bytesToHex(salt),
      passwordHash,
      iterations: PBKDF2_ITERATIONS,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    };
    await putLocalAccount(account);
  } else {
    if (!account) throw new Error('Akun lokal tidak ditemukan pada perangkat ini. Buat akun lokal terlebih dahulu.');
    const actual = await derivePasswordHash(password, hexToBytes(account.salt), account.iterations);
    if (!equalConstantTime(hexToBytes(actual), hexToBytes(account.passwordHash))) {
      throw new Error('Email atau kata sandi salah.');
    }
  }

  inMemorySessionUid = account.uid;
  try { sessionStorage.setItem(SESSION_KEY, account.uid); }
  catch { /* current tab can still use the in-memory session; refresh requires login */ }
  const user = toUser(account);
  publish(user);
  return user;
}

export async function signOutLocalAccount(): Promise<void> {
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* session is cleared in memory regardless */ }
  inMemorySessionUid = null;
  publish(null);
}
