import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, LogIn, LogOut, Star, UserRoundPlus, X } from 'lucide-react';
import { PanelLoadVeil, useEscapeToClose, usePanelBoot } from './PanelLoadVeil';
import type { LocalUser } from '../services/localAuth';
import { prefetchKlines } from '../services/binanceApi';
import type { WatchlistRecord } from '../services/localWorkspaceDb';
import type { MarketType, Timeframe } from '../types/market';

interface AuthAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: LocalUser | null;
  authLoading: boolean;
  syncStatus: 'local' | 'saving' | 'error';
  syncError: string | null;
  localNotice?: string | null;
  watchlist: WatchlistRecord[];
  currentSymbol: string;
  currentMarket: MarketType;
  currentTimeframe: Timeframe;
  onLocalSignIn: (email: string, password: string, displayName: string, createAccount: boolean) => Promise<void>;
  onSignOut: () => Promise<void>;
  onSelectWatchlistAsset: (symbol: string, market: MarketType) => void;
  onRemoveWatchlistItem: (symbol: string, market: MarketType) => void;
  onToggleCurrentWatchlist: () => void;
}

export const AuthAccountModal: React.FC<AuthAccountModalProps> = ({
  isOpen,
  onClose,
  user,
  authLoading,
  syncError,
  localNotice,
  watchlist,
  currentSymbol,
  currentMarket,
  currentTimeframe,
  onLocalSignIn,
  onSignOut,
  onSelectWatchlistAsset,
  onRemoveWatchlistItem,
  onToggleCurrentWatchlist,
}) => {
  const [busy, setBusy] = useState(false);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [createAccount, setCreateAccount] = useState(false);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  if (!isOpen) return null;
  const isCurrentSaved = watchlist.some((item) => item.symbol === currentSymbol && item.market === currentMarket);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setLocalErr(null);
    try {
      await onLocalSignIn(email, password, displayName, createAccount);
      setPassword('');
    } catch (error) {
      setLocalErr(error instanceof Error ? error.message : 'Autentikasi gagal.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setLocalErr(null);
    try {
      await onSignOut();
    } catch (error) {
      setLocalErr(error instanceof Error ? error.message : 'Gagal keluar dari akun.');
    } finally {
      setBusy(false);
    }
  };

  const panelBooting = usePanelBoot(460);
  useEscapeToClose(onClose);

  return (
    <div
      className="pm-feature-screen-shell pm-auth-account-shell fixed inset-0 z-50 flex items-start justify-center bg-black/85 pt-4 sm:pt-12 px-3 sm:px-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <section className="pm-feature-screen-panel pm-auth-account-panel animate-modal-in w-full max-w-lg bg-[#121215] border border-white/[0.10] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[calc(88dvh/var(--pm-app-scale,1))]">
        <PanelLoadVeil show={panelBooting} label="Memuat akun" />
        <header className="px-4 py-3 border-b border-white/[0.08] bg-[#0F0F12] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className="w-4 h-4 text-[#EAB354] shrink-0" />
            <h2 className="text-sm font-semibold text-[#F2F0EB]">Akun</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal akun"
            className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-lg text-stone-400 hover:text-[#F2F0EB] hover:bg-white/[0.08] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </header>
        <div className="p-4 space-y-4 overflow-y-auto">
          {(localErr || syncError || localNotice) && (
            <div role="alert" className="p-3 rounded-lg bg-[#E5484D]/10 border border-[#E5484D]/30 text-xs text-[#F29C9F]">
              {localErr || syncError || localNotice}
            </div>
          )}

          {!user ? (
            <>
              <div className="flex gap-2 rounded-lg bg-[#0B0B0D] p-1 border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setCreateAccount(false)}
                  className={`flex-1 min-h-[42px] rounded-md text-xs font-semibold transition-colors ${!createAccount ? 'bg-[#D99B38]/18 text-[#F5C970] border border-[#EAB354]/35' : 'text-stone-400 hover:text-stone-200 border border-transparent'}`}
                >
                  Masuk
                </button>
                <button
                  type="button"
                  onClick={() => setCreateAccount(true)}
                  className={`flex-1 min-h-[42px] rounded-md text-xs font-semibold transition-colors ${createAccount ? 'bg-[#D99B38]/18 text-[#F5C970] border border-[#EAB354]/35' : 'text-stone-400 hover:text-stone-200 border border-transparent'}`}
                >
                  Buat akun
                </button>
              </div>
              <form onSubmit={(event) => void handleSubmit(event)} className="rounded-xl bg-[#0B0B0D] border border-white/[0.08] p-4 space-y-3">
                {createAccount && (
                  <label className="block space-y-1.5">
                    <span className="text-xs text-stone-400">Nama tampilan</span>
                    <input
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      autoComplete="name"
                      maxLength={80}
                      placeholder="Nama trader"
                      className="w-full min-h-[46px] px-3 rounded-lg bg-[#121215] border border-white/[0.10] text-sm text-[#F2F0EB] placeholder:text-stone-500 outline-none focus:border-[#EAB354]/60"
                    />
                  </label>
                )}
                <label className="block space-y-1.5">
                  <span className="text-xs text-stone-400">Email</span>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="username"
                    maxLength={254}
                    placeholder="nama@email.com"
                    className="w-full min-h-[46px] px-3 rounded-lg bg-[#121215] border border-white/[0.10] text-sm text-[#F2F0EB] placeholder:text-stone-500 outline-none focus:border-[#EAB354]/60"
                  />
                </label>
                {/* kata sandi bisa dilihat/disembunyikan – toggle mata di dalam kolom, tanpa menggeser layout (pr-11 + tombol absolut). */}
                <label className="block space-y-1.5">
                  <span className="text-xs text-stone-400">Kata sandi (minimal 10 karakter)</span>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={10}
                      maxLength={256}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete={createAccount ? 'new-password' : 'current-password'}
                      placeholder="Kata sandi"
                      className="w-full min-h-[46px] rounded-lg bg-[#121215] border border-white/[0.10] pl-3 pr-12 text-sm text-[#F2F0EB] placeholder:text-stone-500 outline-none focus:border-[#EAB354]/60"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                      aria-pressed={showPassword}
                      title={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-md text-stone-400 hover:text-[#F2F0EB] hover:bg-white/[0.08] transition-colors"
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </label>
                <button
                  type="submit"
                  disabled={busy || authLoading}
                  className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-lg bg-[#D99B38] hover:bg-[#EAB354] active:bg-[#F5C970] disabled:opacity-60 text-[#0B0B0D] text-sm font-bold transition-colors"
                >
                  {createAccount ? <UserRoundPlus size={17} /> : <LogIn size={17} />}
                  {busy ? 'Memproses...' : createAccount ? 'Buat akun' : 'Masuk'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="rounded-xl bg-[#0B0B0D] border border-white/[0.08] p-4 flex items-center gap-3">
                <div className="w-11 h-11 rounded-lg bg-[#D99B38]/15 border border-[#EAB354]/30 text-[#F5C970] flex items-center justify-center font-bold shrink-0">
                  {(user.displayName || user.email || 'L')[0].toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <strong className="block text-sm text-[#F2F0EB] truncate">{user.displayName}</strong>
                  <small className="block text-xs text-stone-400 truncate">{user.email}</small>
                  <small className="block text-[10px] font-mono text-[#EAB354] mt-1 tracking-wider">AKUN AKTIF</small>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSignOut()}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-3 rounded-lg bg-white/[0.05] hover:bg-[#E5484D]/18 border border-white/[0.08] hover:border-[#E5484D]/35 text-xs font-semibold text-stone-200 transition-colors"
                >
                  <LogOut size={15} />
                  Keluar
                </button>
              </div>
              <div className="rounded-lg bg-[#22C58B]/10 border border-[#22C58B]/25 p-3 text-xs text-[#6EE7B7] flex items-center gap-2">
                <KeyRound size={15} />
                Status akun: aktif.
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm text-[#F2F0EB] flex items-center gap-2">
                    <Star size={15} className="text-[#EAB354]" />
                    Favorit tersimpan ({watchlist.length})
                  </strong>
                  <button
                    type="button"
                    onClick={() => void onToggleCurrentWatchlist()}
                    className="min-h-[38px] px-3 rounded-lg bg-[#0B0B0D] border border-white/[0.10] text-xs font-semibold text-stone-200 hover:bg-white/[0.07] transition-colors"
                  >
                    {isCurrentSaved ? 'Hapus pair aktif' : 'Simpan pair aktif'}
                  </button>
                </div>
                {watchlist.length === 0 ? (
                  <p className="text-xs text-stone-500 p-3 rounded-lg bg-[#0B0B0D] border border-white/[0.08]">
                    Belum ada pair favorit.
                  </p>
                ) : (
                  <div className="rounded-lg bg-[#0B0B0D] border border-white/[0.08] divide-y divide-white/[0.06] max-h-60 overflow-y-auto">
                    {watchlist.map((item) => (
                      <div key={item.id} className="flex items-center gap-2 px-3 py-2">
                        <button
                          type="button"
                          onMouseEnter={() => prefetchKlines(item.symbol, currentTimeframe, item.market, 600)}
                          onClick={() => { onSelectWatchlistAsset(item.symbol, item.market); onClose(); }}
                          className="flex-1 min-h-[42px] text-left flex items-center gap-2 min-w-0"
                        >
                          <strong className="text-sm text-[#F2F0EB] font-mono">{item.symbol}</strong>
                          <span className="text-[10px] text-stone-400 font-mono">
                            {item.market === 'futures' ? 'Futures' : 'Spot'}
                          </span>
                          {item.symbol === currentSymbol && item.market === currentMarket && (
                            <span className="text-[10px] text-[#EAB354] font-mono">· Aktif</span>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Hapus ${item.symbol}`}
                          onClick={() => onRemoveWatchlistItem(item.symbol, item.market)}
                          className="min-w-[38px] min-h-[38px] rounded-md text-stone-400 hover:text-[#E5484D] hover:bg-[#E5484D]/10 transition-colors"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
};
