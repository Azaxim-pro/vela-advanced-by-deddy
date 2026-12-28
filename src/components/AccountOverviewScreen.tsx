import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Database,
  HardDrive,
  KeyRound,
  ShieldCheck,
  UserRound,
  Wallet,
} from 'lucide-react';
import type { LocalUser } from '../services/localAuth';
import type { PaperOrder, PaperStatsTimeframe } from '../types/paperTrading';
import type { MarketType } from '../types/market';
import {
  PAPER_STATS_TIMEFRAMES,
  buildDailyPnlCalendarMonth,
  computeDailyProfitLossCounts,
  computePaperTradingStats,
  computeUnrealizedPnl,
  filterClosedOrdersByDate,
  filterClosedOrdersByMonth,
  filterClosedOrdersByMonthWeek,
  filterClosedOrdersByTimeframe,
  filterClosedOrdersByYear,
  getPaperAssetKey,
  getWitaDateString,
  getWitaMonthString,
  getWitaYearString,
  shiftWitaMonthString,
} from '../services/paperTradingEngine';
import { getSyncedBinanceNowMs } from '../services/binanceApi';
import { checkLocalStorageHealth } from '../services/localDatabase';
import { validateBalanceTransaction, validateWitaCalendarInput } from '../validation/index';

interface AccountOverviewScreenProps {
  user: LocalUser | null;
  authLoading: boolean;
  localDbStatus: 'ready' | 'unavailable';
  balance: number;
  initialBalance: number;
  orders: PaperOrder[];
  livePrices: Record<string, number>;
  currentSymbol: string;
  currentMarket: MarketType;
  currentPrice: number;
  onManageAccount: () => void;
  onUpdateBalance: (
    newBalance: number,
    resetInitial?: boolean,
    explicitInitialBalance?: number,
    auditAction?: string,
    auditDetails?: string
  ) => void;
}

function usd(value: number): string {
  return `${value < 0 ? '-' : ''}$${Math.abs(Number.isFinite(value) ? value : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function signedUsd(value: number): string {
  const abs = Math.abs(Number.isFinite(value) ? value : 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (value > 0) return `+$${abs}`;
  if (value < 0) return `-$${abs}`;
  return `$${abs}`;
}

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function formatMonthLabelId(monthStr: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthStr.trim());
  if (!m) return monthStr;
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${MONTH_NAMES_ID[monthIdx]} ${m[1]}`;
}

function formatDateLabelId(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${Number(m[3])} ${MONTH_NAMES_ID[monthIdx].slice(0, 3)} ${m[1]}`;
}

const LocalState: React.FC<{ ready: boolean; label: string }> = ({ ready, label }) => (
  <span className={`pm-tier-state ${ready ? 'good' : 'warn'}`}>{ready ? 'Aktif' : label}</span>
);

export const AccountOverviewScreen: React.FC<AccountOverviewScreenProps> = ({
  user,
  authLoading,
  localDbStatus,
  balance,
  initialBalance,
  orders,
  livePrices,
  currentSymbol,
  currentMarket,
  currentPrice,
  onManageAccount,
  onUpdateBalance,
}) => {
  const [health, setHealth] = useState({ indexedDb: false, localStorage: false });
  const [balanceAction, setBalanceAction] = useState<'deposit' | 'withdraw'>('deposit');
  const [balanceAmount, setBalanceAmount] = useState('');
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [balanceNotice, setBalanceNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void checkLocalStorageHealth().then((result) => { if (alive) setHealth(result); });
    const storage = navigator.storage as StorageManager & { persist?: () => Promise<boolean> };
    if (storage?.persist) void storage.persist().catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const stats = useMemo(() => {
    const closed = orders.filter((order) => order.status === 'closed');
    const wins = closed.filter((order) => order.realizedPnlUsd > 0).length;
    const losses = closed.filter((order) => order.realizedPnlUsd < 0).length;
    const realized = closed.reduce((sum, order) => sum + order.realizedPnlUsd, 0);
    const grossProfit = closed.reduce((sum, order) => sum + Math.max(0, order.realizedPnlUsd), 0);
    const grossLoss = Math.abs(closed.reduce((sum, order) => sum + Math.min(0, order.realizedPnlUsd), 0));
    return {
      closedCount: closed.length,
      openCount: orders.filter((order) => order.status === 'open').length,
      wins,
      losses,
      realized,
      winRate: closed.length ? wins / closed.length * 100 : 0,
      profitFactor: grossLoss ? grossProfit / grossLoss : grossProfit > 0 ? null : 0,
    };
  }, [orders]);

  const accountExposure = useMemo(() => {
    const openOrders = orders.filter((order) => order.status === 'open');
    const lockedMargin = openOrders.reduce((sum, order) => sum + order.marginUsd, 0);
    const unrealizedPnl = openOrders.reduce((sum, order) => {
      const key = getPaperAssetKey(order.symbol, order.market);
      const mark = order.symbol === currentSymbol && order.market === currentMarket && currentPrice > 0
        ? currentPrice
        : livePrices[key] ?? order.entryPrice;
      return sum + computeUnrealizedPnl(order, mark).pnlUsd;
    }, 0);
    return {
      lockedMargin,
      availableBalance: Math.max(0, balance - lockedMargin),
      unrealizedPnl,
      equity: balance + unrealizedPnl,
    };
  }, [orders, balance, livePrices, currentSymbol, currentMarket, currentPrice]);

  // -- Statistik rentang waktu (preset & kalender, WITA) --
  const [rangeClockMs, setRangeClockMs] = useState<number>(() => getSyncedBinanceNowMs());
  const [rangeFilterMode, setRangeFilterMode] = useState<'preset' | 'calendar'>('preset');
  const [rangeTimeframe, setRangeTimeframe] = useState<PaperStatsTimeframe>('today');
  const [rangeCalendarType, setRangeCalendarType] = useState<'date' | 'month' | 'year'>('date');
  const [rangeDateStr, setRangeDateStr] = useState(() => getWitaDateString(Date.now()));
  const [rangeMonthStr, setRangeMonthStr] = useState(() => getWitaMonthString(Date.now()));
  const [rangeYearStr, setRangeYearStr] = useState(() => getWitaYearString(Date.now()));
  const [rangeWeekNumber, setRangeWeekNumber] = useState<1 | 2 | 3 | 4 | null>(null);
  const [rangeGridMonth, setRangeGridMonth] = useState(() => getWitaMonthString(Date.now()));

  useEffect(() => {
    setRangeClockMs(getSyncedBinanceNowMs());
    const timer = setInterval(() => setRangeClockMs(getSyncedBinanceNowMs()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const rangeCalendarValidation = useMemo(() => {
    if (rangeFilterMode !== 'calendar') return null;
    const value =
      rangeCalendarType === 'date'
        ? rangeDateStr
        : rangeCalendarType === 'month'
          ? rangeMonthStr
          : rangeYearStr;
    return validateWitaCalendarInput({ mode: rangeCalendarType, value });
  }, [rangeFilterMode, rangeCalendarType, rangeDateStr, rangeMonthStr, rangeYearStr]);

  const rangeCalendarErr =
    rangeCalendarValidation && !rangeCalendarValidation.ok
      ? rangeCalendarValidation.error
      : null;

  const rangeFilteredOrders = useMemo(() => {
    const closed = orders.filter((order) => order.status === 'closed');
    if (rangeFilterMode === 'preset') {
      return filterClosedOrdersByTimeframe(closed, rangeTimeframe, rangeClockMs);
    }
    if (rangeCalendarValidation && !rangeCalendarValidation.ok) return [];
    if (rangeCalendarType === 'date') {
      return filterClosedOrdersByDate(closed, rangeDateStr);
    }
    if (rangeCalendarType === 'month') {
      if (rangeWeekNumber !== null) {
        return filterClosedOrdersByMonthWeek(closed, rangeMonthStr, rangeWeekNumber, rangeClockMs);
      }
      return filterClosedOrdersByMonth(closed, rangeMonthStr);
    }
    return filterClosedOrdersByYear(closed, rangeYearStr);
  }, [orders, rangeFilterMode, rangeTimeframe, rangeCalendarType, rangeDateStr, rangeMonthStr, rangeYearStr, rangeWeekNumber, rangeClockMs, rangeCalendarValidation]);

  const rangeStats = useMemo(
    () => computePaperTradingStats(rangeFilteredOrders, initialBalance),
    [rangeFilteredOrders, initialBalance]
  );

  const rangeDayCounts = useMemo(
    () => computeDailyProfitLossCounts(rangeFilteredOrders),
    [rangeFilteredOrders]
  );

  const rangePeriodLabel = useMemo(() => {
    if (rangeFilterMode === 'preset') {
      return PAPER_STATS_TIMEFRAMES.find((t) => t.timeframe === rangeTimeframe)?.label ?? 'Hari Ini';
    }
    if (rangeCalendarType === 'date') return formatDateLabelId(rangeDateStr);
    if (rangeCalendarType === 'month') {
      const monthLabel = formatMonthLabelId(rangeMonthStr);
      if (rangeWeekNumber === 1) return `Minggu 1 (Tgl 1–7) · ${monthLabel}`;
      if (rangeWeekNumber === 2) return `Minggu 2 (Tgl 8–14) · ${monthLabel}`;
      if (rangeWeekNumber === 3) return `Minggu 3 (Tgl 15–21) · ${monthLabel}`;
      if (rangeWeekNumber === 4) return `Minggu 4 (Tgl 22+ Incl. >30) · ${monthLabel}`;
      return monthLabel;
    }
    return `Tahun ${rangeYearStr}`;
  }, [rangeFilterMode, rangeTimeframe, rangeCalendarType, rangeDateStr, rangeMonthStr, rangeYearStr, rangeWeekNumber]);

  const currentWitaMonthStr = useMemo(() => getWitaMonthString(rangeClockMs), [rangeClockMs]);

  const rangeCalendarMonth = useMemo(
    () => buildDailyPnlCalendarMonth(orders, rangeGridMonth, rangeClockMs),
    [orders, rangeGridMonth, rangeClockMs]
  );

  const lockedMargin = accountExposure.lockedMargin;

  const handleBalanceSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBalanceError(null);
    setBalanceNotice(null);
    const parsedAmount = Number(balanceAmount.trim().replace(',', '.'));
    const result = validateBalanceTransaction({
      type: balanceAction,
      amount: parsedAmount,
      currentBalance: balance,
      currentInitialBalance: initialBalance,
      lockedMargin,
    });
    if (result.ok === false) {
      setBalanceError(result.error);
      return;
    }
    onUpdateBalance(
      result.value.nextBalance,
      false,
      result.value.nextInitialBalance,
      balanceAction === 'deposit' ? 'ACCOUNT_DEPOSIT' : 'ACCOUNT_WITHDRAWAL',
      `${balanceAction === 'deposit' ? 'Deposit' : 'Withdrawal'} ${usd(result.value.amount)}`
    );
    setBalanceAmount('');
    setBalanceNotice(balanceAction === 'deposit' ? 'Saldo berhasil diperbarui.' : 'Penarikan saldo berhasil dicatat.');
  };

  return (
    <section className="pm-screen pm-account-screen" aria-label="Akun dan statistik akun">
      <header className="pm-screen-header">
        <div className="pm-brand-line">
          <div className="pm-brand-mark"><UserRound size={19} /></div>
          <div className="min-w-0">
            <div className="pm-screen-kicker">ACCOUNT CENTER</div>
            <h1>Akun</h1>
          </div>
          <button type="button" className="pm-account-manage" onClick={onManageAccount}>Kelola akun</button>
        </div>
      </header>

      <div className="pm-account-scroll">
        <section className="pm-account-profile glass">
          <div className="pm-profile-avatar"><UserRound size={25} /></div>
          <div className="min-w-0 flex-1">
            <strong>{authLoading ? 'Memeriksa akun...' : user?.displayName || 'Mode tamu'}</strong>
            <small>{user?.email || 'Belum ada profil pengguna'}</small>
          </div>
          <span className={`pm-auth-chip ${user ? 'connected' : ''}`}>{user ? 'ACCOUNT ACTIVE' : 'GUEST'}</span>
        </section>

        <div className="pm-account-dashboard-grid">
          <section className="pm-account-main-column">
            <div className="pm-account-section-head">
              <div><span>ACCOUNT BALANCE</span><h2>Ringkasan saldo</h2></div>
              <Wallet size={18} />
            </div>
            <div className="pm-account-balance-card glass">
              <div>
                <small>Saldo akun</small>
                <strong>{usd(balance)}</strong>
                <span>Modal awal {usd(initialBalance)}</span>
                <div className="pm-account-balance-metrics">
                  <div><small>Ekuitas</small><b>{usd(accountExposure.equity)}</b></div>
                  <div><small>Tersedia</small><b>{usd(accountExposure.availableBalance)}</b></div>
                  <div><small>Margin terkunci</small><b>{usd(accountExposure.lockedMargin)}</b></div>
                  <div><small>Unrealized PnL</small><b className={accountExposure.unrealizedPnl >= 0 ? 'positive' : 'negative'}>{usd(accountExposure.unrealizedPnl)}</b></div>
                </div>
              </div>
              <div className="pm-balance-icon"><Wallet size={21} /></div>
            </div>

            <section className="pm-account-balance-actions glass">
              <div className="pm-account-section-head compact">
                <div><span>BALANCE MANAGEMENT</span><h2>Pengelolaan saldo</h2></div>
              </div>
              <div className="pm-account-action-tabs" role="group" aria-label="Jenis perubahan saldo">
                <button type="button" className={balanceAction === 'deposit' ? 'active' : ''} onClick={() => { setBalanceAction('deposit'); setBalanceError(null); }}>
                  <ArrowDownToLine size={14} /> Tambah
                </button>
                <button type="button" className={balanceAction === 'withdraw' ? 'active' : ''} onClick={() => { setBalanceAction('withdraw'); setBalanceError(null); }}>
                  <ArrowUpFromLine size={14} /> Tarik
                </button>
              </div>
              <form onSubmit={handleBalanceSubmit} className="pm-account-balance-form">
                <label htmlFor="account-balance-amount">Nominal (USDT)</label>
                <div className="pm-account-balance-input-row">
                  <input
                    id="account-balance-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    value={balanceAmount}
                    onChange={(event) => setBalanceAmount(event.target.value)}
                    placeholder="0.00"
                  />
                  <button type="submit" disabled={!balanceAmount.trim()}>
                    {balanceAction === 'deposit' ? 'Tambah saldo' : 'Tarik saldo'}
                  </button>
                </div>
                {balanceError && <p className="pm-account-form-error">{balanceError}</p>}
                {balanceNotice && <p className="pm-account-form-success">{balanceNotice}</p>}
                <small className="pm-account-form-help">Margin posisi terbuka akan tetap dikunci dan tidak dapat ditarik.</small>
              </form>
            </section>
          </section>

          <section className="pm-account-stats-column">
            <div className="pm-account-section-head">
              <div><span>PERFORMANCE OVERVIEW</span><h2>Statistik akun</h2></div>
              <Activity size={18} />
            </div>
            <div className="pm-account-stat-grid">
              <div className="pm-account-stat glass"><small>Realized PnL</small><strong className={stats.realized >= 0 ? 'positive' : 'negative'}>{usd(stats.realized)}</strong></div>
              <div className="pm-account-stat glass"><small>Win rate</small><strong>{stats.winRate.toFixed(1)}%</strong></div>
              <div className="pm-account-stat glass"><small>Trade selesai</small><strong>{stats.closedCount}</strong></div>
              <div className="pm-account-stat glass"><small>Posisi terbuka</small><strong>{stats.openCount}</strong></div>
              <div className="pm-account-stat glass"><small>Profit factor</small><strong>{stats.profitFactor === null ? '∞' : stats.profitFactor.toFixed(2)}</strong></div>
              <div className="pm-account-stat glass"><small>Win / Loss</small><strong>{stats.wins} / {stats.losses}</strong></div>
            </div>
          </section>
        </div>

        {/* Statistik akun per rentang waktu: preset & kalender (WITA) */}
        <section
          className="pm-account-range-stats glass"
          data-testid="account-range-stats"
          aria-label="Statistik akun per rentang waktu preset dan kalender"
        >
          <div className="pm-account-section-head compact">
            <div><span>PERFORMANCE RANGE</span><h2>Statistik rentang waktu</h2></div>
            <CalendarRange size={18} />
          </div>

          {/* Pemilih periode: Preset Waktu / Kalender */}
          <div className="p-3.5 rounded-xl bg-[#0B0B0D] border border-white/[0.08] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#121215] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setRangeFilterMode('preset')}
                  className={`min-h-[32px] px-3 rounded-md text-xs font-semibold transition-colors ${
                    rangeFilterMode === 'preset'
                      ? 'bg-[#D99B38] text-[#0B0B0D] font-bold'
                      : 'text-stone-400 hover:text-[#F2F0EB]'
                  }`}
                >
                  Preset Waktu
                </button>
                <button
                  type="button"
                  onClick={() => setRangeFilterMode('calendar')}
                  className={`min-h-[32px] px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    rangeFilterMode === 'calendar'
                      ? 'bg-[#D99B38] text-[#0B0B0D] font-bold'
                      : 'text-stone-400 hover:text-[#F2F0EB]'
                  }`}
                >
                  <CalendarRange className="w-3.5 h-3.5" />
                  <span>Kalender (Tanggal/Bulan/Tahun)</span>
                </button>
              </div>
              <span
                className="px-2.5 py-1 rounded-md bg-[#D99B38]/12 border border-[#EAB354]/30 text-[11px] font-semibold text-[#F5C970] font-mono tabular-nums"
                data-testid="account-range-period-label"
              >
                {rangePeriodLabel}
              </span>
            </div>

            {rangeFilterMode === 'preset' ? (
              <div className="flex flex-wrap gap-1.5">
                {PAPER_STATS_TIMEFRAMES.map((item) => (
                  <button
                    key={item.timeframe}
                    type="button"
                    onClick={() => setRangeTimeframe(item.timeframe)}
                    className={`min-h-[34px] px-3.5 rounded-lg border text-xs font-semibold transition-colors ${
                      rangeTimeframe === item.timeframe
                        ? 'bg-[#D99B38] text-[#0B0B0D] border-[#EAB354] font-bold'
                        : 'bg-[#121215] hover:bg-white/[0.06] text-stone-300 border-white/[0.08]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-[#121215] border border-white/[0.08] w-fit">
                    {(['date', 'month', 'year'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setRangeCalendarType(t)}
                        className={`min-h-[30px] px-3 rounded-md text-xs font-semibold transition-colors ${
                          rangeCalendarType === t
                            ? 'bg-[#D99B38]/18 text-[#F5C970] border border-[#EAB354]/35'
                            : 'text-stone-400 hover:text-[#F2F0EB]'
                        }`}
                      >
                        {t === 'date' ? 'Tanggal' : t === 'month' ? 'Bulan' : 'Tahun'}
                      </button>
                    ))}
                  </div>
                  {rangeCalendarType === 'month' && (
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-[#121215] border border-white/[0.08] w-fit">
                      <button
                        type="button"
                        onClick={() => setRangeWeekNumber(null)}
                        className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors ${
                          rangeWeekNumber === null
                            ? 'bg-[#D99B38]/18 text-[#F5C970] border border-[#EAB354]/35'
                            : 'text-stone-400 hover:text-[#F2F0EB]'
                        }`}
                      >
                        Sebulan
                      </button>
                      {([1, 2, 3, 4] as const).map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => setRangeWeekNumber(w)}
                          className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors ${
                            rangeWeekNumber === w
                              ? 'bg-[#D99B38]/18 text-[#F5C970] border border-[#EAB354]/35'
                              : 'text-stone-400 hover:text-[#F2F0EB]'
                          }`}
                        >
                          Minggu {w}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  {rangeCalendarType === 'date' && (
                    <input
                      type="date"
                      aria-label="Tanggal statistik akun"
                      value={rangeDateStr}
                      onChange={(e) => {
                        const v = e.target.value;
                        setRangeDateStr(v);
                        if (validateWitaCalendarInput({ mode: 'date', value: v }).ok) {
                          setRangeGridMonth(v.slice(0, 7));
                        }
                      }}
                      className="w-full sm:w-64 h-10 px-3 rounded-lg bg-[#121215] border border-white/[0.12] text-xs font-mono text-[#F2F0EB] focus:outline-none focus:border-[#EAB354]"
                    />
                  )}
                  {rangeCalendarType === 'month' && (
                    <input
                      type="month"
                      aria-label="Bulan statistik akun"
                      value={rangeMonthStr}
                      onChange={(e) => {
                        const v = e.target.value;
                        setRangeMonthStr(v);
                        setRangeWeekNumber(null);
                        if (validateWitaCalendarInput({ mode: 'month', value: v }).ok) {
                          setRangeGridMonth(v);
                        }
                      }}
                      className="w-full sm:w-64 h-10 px-3 rounded-lg bg-[#121215] border border-white/[0.12] text-xs font-mono text-[#F2F0EB] focus:outline-none focus:border-[#EAB354]"
                    />
                  )}
                  {rangeCalendarType === 'year' && (
                    <input
                      type="number"
                      min="2017"
                      max="2100"
                      aria-label="Tahun statistik akun"
                      value={rangeYearStr}
                      onChange={(e) => setRangeYearStr(e.target.value)}
                      placeholder="Tahun (e.g. 2026)"
                      className="w-full sm:w-48 h-10 px-3 rounded-lg bg-[#121215] border border-white/[0.12] text-xs font-mono text-[#F2F0EB] focus:outline-none focus:border-[#EAB354]"
                    />
                  )}
                  {rangeCalendarErr && (
                    <p className="mt-1.5 text-xs text-[#F29C9F]">{rangeCalendarErr}</p>
                  )}
                </div>
              </div>
            )}

            {/* KPI rentang terpilih + Kalender PnL akun */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5 items-start mt-3.5">
              <div className="space-y-2.5">
                <div className="p-3.5 rounded-xl bg-[#121215] border border-white/[0.08]">
                  <div className="text-[11px] text-stone-400">
                    Total Realized PnL ({rangePeriodLabel})
                  </div>
                  <div
                    className={`font-mono text-2xl sm:text-3xl font-bold tabular-nums mt-1 ${
                      rangeStats.totalRealizedPnl > 0
                        ? 'text-[#22C58B]'
                        : rangeStats.totalRealizedPnl < 0
                          ? 'text-[#E5484D]'
                          : 'text-[#F2F0EB]'
                    }`}
                    data-testid="account-range-total-pnl"
                  >
                    {signedUsd(rangeStats.totalRealizedPnl)}
                  </div>
                  <div className="text-[11px] font-mono text-stone-400 mt-1 tabular-nums">
                    Gross Profit <span className="text-[#22C58B]">{signedUsd(rangeStats.grossProfit)}</span>
                    <span className="mx-1.5 text-stone-600">·</span>
                    Gross Loss <span className="text-[#E5484D]">{signedUsd(-rangeStats.grossLoss)}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="px-2.5 py-2 rounded-lg bg-[#121215] border border-white/[0.08]">
                    <div className="text-[10px] text-stone-400">Order</div>
                    <div className="font-mono text-xs sm:text-sm font-bold text-[#F2F0EB] tabular-nums mt-0.5">
                      {rangeStats.totalTrades}
                    </div>
                    <div className="text-[10px] font-mono text-stone-400 mt-0.5 tabular-nums">
                      <span className="text-[#22C58B]">{rangeStats.winCount}W</span>
                      <span className="mx-0.5">/</span>
                      <span className="text-[#E5484D]">{rangeStats.lossCount}L</span>
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#121215] border border-white/[0.08]">
                    <div className="text-[10px] text-stone-400">Win Rate</div>
                    <div
                      className={`font-mono text-xs sm:text-sm font-bold tabular-nums mt-0.5 ${
                        rangeStats.winRatePct >= 50 ? 'text-[#22C58B]' : 'text-[#F5C970]'
                      }`}
                    >
                      {rangeStats.winRatePct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#121215] border border-white/[0.08]">
                    <div className="text-[10px] text-stone-400">Profit Factor</div>
                    <div className="font-mono text-xs sm:text-sm font-bold text-[#F2F0EB] tabular-nums mt-0.5">
                      {Number.isFinite(rangeStats.profitFactor)
                        ? rangeStats.profitFactor.toFixed(2)
                        : '∞'}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#121215] border border-white/[0.08]">
                    <div className="text-[10px] text-stone-400">Expectancy / Order</div>
                    <div
                      className={`font-mono text-xs sm:text-sm font-bold tabular-nums mt-0.5 ${
                        rangeStats.expectancyUsd > 0
                          ? 'text-[#22C58B]'
                          : rangeStats.expectancyUsd < 0
                            ? 'text-[#E5484D]'
                            : 'text-stone-300'
                      }`}
                    >
                      {signedUsd(rangeStats.expectancyUsd)}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#121215] border border-white/[0.08]">
                    <div className="text-[10px] text-stone-400">Trade Terbaik</div>
                    <div className="font-mono text-xs sm:text-sm font-bold text-[#22C58B] tabular-nums mt-0.5">
                      {signedUsd(rangeStats.bestTradePnl)}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#121215] border border-white/[0.08]">
                    <div className="text-[10px] text-stone-400">Trade Terburuk</div>
                    <div className="font-mono text-xs sm:text-sm font-bold text-[#E5484D] tabular-nums mt-0.5">
                      {signedUsd(rangeStats.worstTradePnl)}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#121215] border border-white/[0.08]">
                    <div className="text-[10px] text-stone-400">Hari Profit / Loss</div>
                    <div className="font-mono text-xs sm:text-sm font-bold tabular-nums mt-0.5">
                      <span className="text-[#22C58B]">{rangeDayCounts.profitDays}</span>
                      <span className="text-stone-600 mx-0.5">/</span>
                      <span className="text-[#E5484D]">{rangeDayCounts.lossDays}</span>
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#121215] border border-white/[0.08]">
                    <div className="text-[10px] text-stone-400">Avg Win / Avg Loss</div>
                    <div className="font-mono text-xs sm:text-sm font-bold tabular-nums mt-0.5">
                      <span className="text-[#22C58B]">{signedUsd(rangeStats.avgWin)}</span>
                      <span className="text-stone-600 mx-0.5">/</span>
                      <span className="text-[#E5484D]">{signedUsd(-rangeStats.avgLoss)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Kalender PnL akun (s/d hari ini, navigasi bulan) */}
              <div className="p-3.5 rounded-xl bg-[#121215] border border-white/[0.08] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs sm:text-sm font-bold text-[#F2F0EB] flex items-center gap-1.5">
                    <CalendarRange className="w-4 h-4 text-[#EAB354]" />
                    <span>Kalender PnL Akun</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRangeGridMonth((prev) => shiftWitaMonthString(prev, -1))}
                      title="Bulan sebelumnya"
                      aria-label="Bulan kalender sebelumnya"
                      className="w-8 h-8 rounded-lg bg-[#0B0B0D] hover:bg-white/[0.08] border border-white/[0.10] flex items-center justify-center text-stone-300 transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <div className="min-w-[110px] text-center text-xs font-bold text-[#F2F0EB] font-mono">
                      {formatMonthLabelId(rangeCalendarMonth.monthStr)}
                    </div>
                    <button
                      type="button"
                      disabled={rangeCalendarMonth.monthStr >= currentWitaMonthStr}
                      onClick={() => setRangeGridMonth((prev) => shiftWitaMonthString(prev, 1))}
                      title="Bulan berikutnya"
                      aria-label="Bulan kalender berikutnya"
                      className="w-8 h-8 rounded-lg bg-[#0B0B0D] hover:bg-white/[0.08] disabled:opacity-35 disabled:pointer-events-none border border-white/[0.10] flex items-center justify-center text-stone-300 transition-colors"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const todayStr = getWitaDateString(rangeClockMs);
                        setRangeGridMonth(getWitaMonthString(rangeClockMs));
                        setRangeFilterMode('calendar');
                        setRangeCalendarType('date');
                        setRangeDateStr(todayStr);
                        setRangeWeekNumber(null);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-[#D99B38]/15 hover:bg-[#D99B38]/25 border border-[#EAB354]/35 text-[11px] font-semibold text-[#F5C970] transition-colors"
                    >
                      Hari Ini
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="px-2.5 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.06]">
                    <div className="text-[10px] text-stone-400">PnL Bulan (s/d Hari Ini)</div>
                    <div
                      className={`font-mono text-xs sm:text-sm font-bold tabular-nums mt-0.5 ${
                        rangeCalendarMonth.monthTotalPnlUsd > 0
                          ? 'text-[#22C58B]'
                          : rangeCalendarMonth.monthTotalPnlUsd < 0
                            ? 'text-[#E5484D]'
                            : 'text-stone-300'
                      }`}
                    >
                      {signedUsd(rangeCalendarMonth.monthTotalPnlUsd)}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.06]">
                    <div className="text-[10px] text-stone-400">WR Bulan Ini</div>
                    <div className="font-mono text-xs sm:text-sm font-bold text-[#F2F0EB] tabular-nums mt-0.5">
                      {rangeCalendarMonth.monthWinRatePct.toFixed(1)}%{' '}
                      <span className="text-[10px] text-stone-400 font-normal">
                        ({rangeCalendarMonth.monthTradeCount}T)
                      </span>
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.06]">
                    <div className="text-[10px] text-stone-400">Hari Profit / Loss</div>
                    <div className="font-mono text-xs sm:text-sm font-bold tabular-nums mt-0.5">
                      <span className="text-[#22C58B]">{rangeCalendarMonth.greenDays} Profit</span>
                      <span className="text-stone-600 mx-1">·</span>
                      <span className="text-[#E5484D]">{rangeCalendarMonth.redDays} Loss</span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center">
                  {['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((dayLabel) => (
                    <div
                      key={dayLabel}
                      className="py-1 text-[10px] font-semibold uppercase tracking-wide text-stone-500"
                    >
                      {dayLabel}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {Array.from({ length: rangeCalendarMonth.leadingEmptyDays }).map((_, i) => (
                    <div
                      key={`empty-${i}`}
                      className="min-h-[48px] rounded-lg bg-[#0B0B0D]/40 border border-white/[0.03]"
                    />
                  ))}

                  {rangeCalendarMonth.days.map((cell) => {
                    const isSelected =
                      rangeFilterMode === 'calendar' &&
                      rangeCalendarType === 'date' &&
                      rangeDateStr === cell.dateStr;

                    if (cell.isFuture) {
                      return (
                        <div
                          key={cell.dateStr}
                          className="min-h-[48px] p-1 rounded-lg bg-[#0B0B0D]/35 border border-white/[0.04] opacity-35 flex flex-col justify-between select-none"
                        >
                          <span className="font-mono text-[10px] text-stone-500">{cell.day}</span>
                          <span className="font-mono text-[10px] text-stone-600 text-center">–</span>
                        </div>
                      );
                    }

                    const hasTrades = cell.tradeCount > 0;
                    const isProfit = hasTrades && cell.totalPnlUsd > 0;
                    const isLoss = hasTrades && cell.totalPnlUsd < 0;

                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        onClick={() => {
                          setRangeFilterMode('calendar');
                          setRangeCalendarType('date');
                          setRangeDateStr(cell.dateStr);
                          setRangeWeekNumber(null);
                          setRangeGridMonth(cell.dateStr.slice(0, 7));
                        }}
                        title={`${formatDateLabelId(cell.dateStr)}: ${signedUsd(cell.totalPnlUsd)} (${cell.tradeCount} trade, WR ${cell.winRatePct.toFixed(0)}%)`}
                        className={`min-h-[48px] p-1 rounded-lg border text-left flex flex-col justify-between transition-all ${
                          isSelected
                            ? 'ring-2 ring-[#EAB354] border-[#EAB354] bg-[#D99B38]/18'
                            : isProfit
                              ? 'bg-[#22C58B]/12 border-[#22C58B]/35 hover:bg-[#22C58B]/20'
                              : isLoss
                                ? 'bg-[#E5484D]/12 border-[#E5484D]/35 hover:bg-[#E5484D]/20'
                                : 'bg-[#0B0B0D] border-white/[0.07] hover:border-white/[0.18]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-0.5 w-full">
                          <span
                            className={`font-mono text-[10px] font-bold ${
                              cell.isToday ? 'text-[#F5C970]' : 'text-stone-300'
                            }`}
                          >
                            {cell.day}
                          </span>
                          {cell.isToday && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#EAB354] shrink-0" />
                          )}
                        </div>
                        {hasTrades ? (
                          <>
                            <span
                              className={`font-mono text-[10px] font-bold tabular-nums text-center ${
                                isProfit ? 'text-[#22C58B]' : isLoss ? 'text-[#E5484D]' : 'text-stone-300'
                              }`}
                            >
                              {signedUsd(cell.totalPnlUsd)}
                            </span>
                            <span className="font-mono text-[9px] text-stone-400 text-center">
                              {cell.tradeCount}T
                            </span>
                          </>
                        ) : (
                          <span className="font-mono text-[10px] text-stone-600 text-center">–</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>

        <div className="pm-account-section-head">
          <div><span>ACCOUNT SECURITY</span><h2>Profil, penyimpanan, dan keamanan</h2></div>
          <ShieldCheck size={18} />
        </div>
        <div className="pm-storage-tier-list glass">
          <div className="pm-storage-tier-row">
            <div className="pm-tier-icon"><Database size={17} /></div>
            <div className="pm-tier-copy"><strong>Data &amp; workspace</strong><small>Akun, workspace, indikator, dan ledgers trade tersimpan aman</small></div>
            <LocalState ready={health.indexedDb && localDbStatus === 'ready'} label="Tidak tersedia" />
          </div>
          <div className="pm-storage-tier-row">
            <div className="pm-tier-icon"><HardDrive size={17} /></div>
            <div className="pm-tier-copy"><strong>Preferensi tampilan</strong><small>Konfigurasi dan pengaturan tampilan tersimpan</small></div>
            <LocalState ready={health.localStorage} label="Tidak tersedia" />
          </div>
          <div className="pm-storage-tier-row">
            <div className="pm-tier-icon"><KeyRound size={17} /></div>
            <div className="pm-tier-copy"><strong>Keamanan akun</strong><small>Kata sandi terlindungi dan tidak dikirim ke jaringan</small></div>
            <LocalState ready={Boolean(user)} label="Belum masuk" />
          </div>
        </div>
      </div>
    </section>
  );
};
