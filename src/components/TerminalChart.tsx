import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  TickMarkType,
  createChart,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineWidth,
  type LogicalRange,
  type Logical,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { OpenOrdersPrimitive } from '../chart/OpenOrdersPrimitive';
import { DualSqueezePanePrimitive } from '../chart/DualSqueezePanePrimitive';
import { TrmArrayPrimitive, type TrmArrayPoint } from '../chart/TrmArrayPrimitive';
import { MarketStructureSmcPrimitive } from '../chart/MarketStructureSmcPrimitive';
import {
  centerAnchor,
  computeAxisStretchRange,
  computeAxisWheelRange,
  computeVerticalPanRange,
  isPriceAxisHit,
} from '../chart/priceAxisZoom';
import {
  QUANT_IDS,
  QUANT_OVERLAY_IDS,
  QUANT_PANE_ORDER,
  computeQuantOverlayOutput,
  computeQuantPaneOutput,
  quantOverlayBandSpec,
  quantOverlayLineSpecs,
  quantPaneSeriesSpecs,
  filterVisibleQuantLines,
  isQuantHistogramVisible,
  type QuantOverlayOutput,
  type QuantPaneOutput,
} from '../indicators/quant';
import type { IndicatorId } from '../indicators/types';
import { VwapBandsPrimitive } from '../chart/VwapBandsPrimitive';
import { BandFillPrimitive, type BandFillPoint } from '../chart/BandFillPrimitive';
import { HorizontalZonesPrimitive, type HorizontalLevelZone } from '../chart/HorizontalZonesPrimitive';
import {
  VolumeProfilePrimitive,
} from '../chart/VolumeProfilePrimitive';
import { formatPrice } from '../services/binanceApi';
import {
  AUTO_FIT_RIGHT_PAD_BARS,
  AUTO_FIT_TARGET_VISIBLE_BARS,
  AUTO_FIT_VERTICAL_SCALE_MARGIN,
  computeAutoFitViewport,
} from '../chart/chartViewport';
import { aggregateOpenOrders } from '../services/paperTradingEngine';
import {
  DualSqueezeLayerCache,
  buildDualPointsFromLayers,
  calculateSqueezeZigZagAndStructure,
  candlesToDualOhlc,
  composeTrmArrayPoints,
  computeBb4Smma,
  computeMarketStructureSmc,
  computeStochastic,
  computeVwap,
  getBackgroundLayerColors,
  getFullLayerColors,
  paramsToDualSettings,
  paramsToTrmArraySettings,
  type FullPoint,
  type OHLC,
} from '../indicators/calculations';
import { calculateVolumeProfile, VOLUME_PROFILE_LOOKBACK } from '../indicators/volumeProfile';
import { SMC_HISTORY_LIMIT } from '../indicators/marketStructureSmc';
import { INDICATOR_HISTORY_LIMIT, getIndicatorCalculationWindow } from '../indicators/history';
import type {
  Bb4SmmaOutput,
  DualSqueezeOutput,
  FullPoint as _FullPointUnused,
  IndicatorInstance,
  MarketStructureSmcOutput,
  MomentumTone,
  StochasticOutput,
  VwapOutput,
} from '../indicators/types';
import {
  TIMEFRAME_SECONDS,
  getSyncedBinanceNowMs,
  onBinanceTimeSync,
} from '../services/binanceApi';
import {
  DEFAULT_CANDLE_COLORS,
  type Candle,
  type CandleColorConfig,
  type MarketType,
  type Timeframe,
} from '../types/market';
import type { PaperOrder } from '../types/paperTrading';
import {
  sanitizeCandleSeries,
  validateCandle,
  validateCandleColorsInput,
  validateIndicatorParams,
} from '../validation/index';

export interface TerminalChartHandle {
  resetToDefaultView: () => void;
}

interface TerminalChartProps {
  symbol: string;
  market: MarketType;
  timeframe: Timeframe;
  supportedTimeframes: { value: Timeframe; label: string }[];
  candles: Candle[];
  candlesContextKey?: string;
  /** label sumber OHLCV eksplisit untuk aset non-Binance. */
  ohlcvLabel?: string;
  pricePrecision: number;
  tickSize: number;
  loading: boolean;
  error: string | null;
  activeIndicators: IndicatorInstance[];
  crosshairEnabled: boolean;
  candleColors?: CandleColorConfig;
  openOrders?: PaperOrder[];
  currentPrice?: number;
  onSelectTimeframe: (tf: Timeframe) => void;
  onPrefetchTimeframe?: (tf: Timeframe) => void;
  onLoadMoreHistory: () => void;
  onRetry: () => void;
  /** Width share covered by the left top Volume overlay (0..1). */
  leftOverlayRatio?: number;
  /** Reports timeframe dock + primary price-pane height for the left overlay. */
  onPrimaryPaneHeightChange?: (height: number) => void;
}

interface BbSmmaOverlayEntry {
  bbUpper: ISeriesApi<'Line', Time>;
  bbBasis: ISeriesApi<'Line', Time>;
  bbLower: ISeriesApi<'Line', Time>;
  smma21: ISeriesApi<'Line', Time>;
  smma50: ISeriesApi<'Line', Time>;
  smma100: ISeriesApi<'Line', Time>;
  smma200: ISeriesApi<'Line', Time>;
  lastTime: number | null;
  length: number;
  paramsSig: string;
  visualSig: string;
}

interface VwapOverlayEntry {
  center: ISeriesApi<'Line', Time>;
  upper1: ISeriesApi<'Line', Time>;
  lower1: ISeriesApi<'Line', Time>;
  upper2: ISeriesApi<'Line', Time>;
  lower2: ISeriesApi<'Line', Time>;
  upper3: ISeriesApi<'Line', Time>;
  lower3: ISeriesApi<'Line', Time>;
  bandsPrimitive: VwapBandsPrimitive;
  lastTime: number | null;
  length: number;
  paramsSig: string;
  visualSig: string;
}

interface SqueezePaneOverlayEntry {
  momentumCandles: ISeriesApi<'Candlestick', Time>;
  sqzStepLine: ISeriesApi<'Line', Time>;
  sqzMaLine: ISeriesApi<'Line', Time>;
  panePrimitive: DualSqueezePanePrimitive;
  paneIndex: number;
  lastTime: number | null;
  length: number;
  paramsSig: string;
  visualSig: string;
}

interface StochasticPaneOverlayEntry {
  kLine: ISeriesApi<'Line', Time>;
  dLine: ISeriesApi<'Line', Time>;
  levelLines: Map<number, IPriceLine>;
  zoneFill: HorizontalZonesPrimitive;
  paneIndex: number;
  lastTime: number | null;
  length: number;
  paramsSig: string;
  visualSig: string;
  levelsSig: string;
}

function hexColorToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace('#', '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

/** clamp a fractional line-width param (0.5..6 px) with a safe fallback. */
function clampFpWidth(raw: unknown, fallback: number): number {
  const num = Number(raw ?? fallback);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0.5, Math.min(6, num));
}

/** clamp an opacity param (0.02..1) with a safe fallback. */
function clampOpacity(raw: unknown, fallback: number): number {
  const num = Number(raw ?? fallback);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0.02, Math.min(1, num));
}

/** clamp an integer line-width param (1..5 px) with a safe fallback. */
function clampIntWidth(raw: unknown, fallback: number): number {
  const num = Number(raw ?? fallback);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(5, Math.round(num)));
}

export function getCandleRemainingSeconds(
  timeframe: Timeframe,
  nowMs = getSyncedBinanceNowMs(),
  candleCloseMs?: number
): number {
  if (
    typeof candleCloseMs === 'number' &&
    Number.isFinite(candleCloseMs) &&
    candleCloseMs > 0
  ) {
    let targetCloseMs = candleCloseMs;
    if (nowMs >= targetCloseMs) {
      if (timeframe === '1M') {
        const d = new Date(nowMs);
        targetCloseMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0);
      } else {
        const durMs = (TIMEFRAME_SECONDS[timeframe] ?? 60) * 1000;
        const steps = Math.floor((nowMs - targetCloseMs) / durMs) + 1;
        targetCloseMs += steps * durMs;
      }
    }
    return Math.max(1, Math.ceil((targetCloseMs - nowMs) / 1000));
  }

  const d = new Date(nowMs);

  if (timeframe === '1M') {
    const nextMonthStartMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0);
    return Math.max(1, Math.ceil((nextMonthStartMs - nowMs) / 1000));
  }

  if (timeframe === '1w') {
    const day = d.getUTCDay(); // 0 = Sun, 1 = Mon, ...
    const daysSinceMonday = (day + 6) % 7;
    const secIntoWeek =
      daysSinceMonday * 86400 +
      d.getUTCHours() * 3600 +
      d.getUTCMinutes() * 60 +
      d.getUTCSeconds();
    const msIntoSec = d.getUTCMilliseconds();
    const totalWeekSec = 7 * 86400; // 604800
    if (secIntoWeek === 0 && msIntoSec === 0) {
      return totalWeekSec;
    }
    const remainingMs = totalWeekSec * 1000 - (secIntoWeek * 1000 + msIntoSec);
    return Math.max(1, Math.ceil(remainingMs / 1000));
  }

  if (timeframe === '1d') {
    const secIntoDay =
      d.getUTCHours() * 3600 +
      d.getUTCMinutes() * 60 +
      d.getUTCSeconds();
    const msIntoSec = d.getUTCMilliseconds();
    const totalDaySec = 86400;
    if (secIntoDay === 0 && msIntoSec === 0) {
      return totalDaySec;
    }
    const remainingMs = totalDaySec * 1000 - (secIntoDay * 1000 + msIntoSec);
    return Math.max(1, Math.ceil(remainingMs / 1000));
  }

  const durSec = TIMEFRAME_SECONDS[timeframe] ?? 60;
  const nowSec = Math.floor(nowMs / 1000);
  const msIntoSec = nowMs % 1000;
  const secIntoPeriod = nowSec % durSec;
  if (secIntoPeriod === 0 && msIntoSec === 0) {
    return durSec;
  }
  const remainingMs = durSec * 1000 - (secIntoPeriod * 1000 + msIntoSec);
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

export function formatCandleCountdown(totalSec: number, timeframe: Timeframe): string {
  const safeSec = Math.max(1, Math.round(totalSec));
  const days = Math.floor(safeSec / 86400);
  const hours = Math.floor((safeSec % 86400) / 3600);
  const mins = Math.floor((safeSec % 3600) / 60);
  const secs = safeSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');

  if (timeframe === '1s' || timeframe === '1m') {
    return `${safeSec}s`;
  }
  if (days > 0) {
    return `${days}d ${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  if (
    hours > 0 ||
    ['1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M'].includes(timeframe)
  ) {
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

const WITA_OFFSET_SEC = 8 * 3600;
const WITA_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];
const WITA_DAYS_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const DAILY_PLUS_TFS = new Set<Timeframe>(['1d', '3d', '1w', '1M']);

function padWita2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function getWitaDateParts(time: Time) {
  if (typeof time === 'number') {
    const d = new Date((time + WITA_OFFSET_SEC) * 1000);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth(),
      day: d.getUTCDate(),
      dow: d.getUTCDay(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
      hasTime: true,
    };
  }
  if (typeof time === 'string') {
    const [y, m, day] = time.split('-').map(Number);
    const d = new Date(Date.UTC(y || 1970, (m || 1) - 1, day || 1));
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth(),
      day: d.getUTCDate(),
      dow: d.getUTCDay(),
      hour: 0,
      minute: 0,
      second: 0,
      hasTime: false,
    };
  }
  const d = new Date(Date.UTC(time.year, time.month - 1, time.day));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
    dow: d.getUTCDay(),
    hour: 0,
    minute: 0,
    second: 0,
    hasTime: false,
  };
}

export function formatWitaCrosshairTime(time: Time): string {
  const p = getWitaDateParts(time);
  const yy = String(p.year).slice(-2);
  const datePart = `${WITA_DAYS_SHORT[p.dow]}, ${padWita2(p.day)} ${WITA_MONTHS_SHORT[p.month]} '${yy}`;
  if (!p.hasTime) return `${datePart} WITA`;
  if (p.second !== 0) {
    return `${datePart} ${padWita2(p.hour)}:${padWita2(p.minute)}:${padWita2(p.second)} WITA`;
  }
  return `${datePart} ${padWita2(p.hour)}:${padWita2(p.minute)} WITA`;
}

export function formatWitaTickMark(
  time: Time,
  tickMarkType: TickMarkType,
  timeframe: Timeframe
): string {
  const p = getWitaDateParts(time);
  const isDailyPlus = DAILY_PLUS_TFS.has(timeframe);

  if (tickMarkType === TickMarkType.Year) {
    return String(p.year);
  }
  if (tickMarkType === TickMarkType.Month) {
    return WITA_MONTHS_SHORT[p.month];
  }
  if (timeframe === '1M') {
    return WITA_MONTHS_SHORT[p.month];
  }
  if (isDailyPlus) {
    return String(p.day);
  }
  if (p.hasTime && p.hour === 0 && p.minute === 0 && p.second === 0) {
    return `${p.day} ${WITA_MONTHS_SHORT[p.month]}`;
  }
  if (tickMarkType === TickMarkType.TimeWithSeconds || (timeframe === '1s' && p.second !== 0)) {
    return `${padWita2(p.hour)}:${padWita2(p.minute)}:${padWita2(p.second)}`;
  }
  return `${padWita2(p.hour)}:${padWita2(p.minute)}`;
}

void (0 as unknown as _FullPointUnused);

export const TerminalChart = memo(forwardRef<TerminalChartHandle, TerminalChartProps>(({
  symbol,
  market,
  timeframe,
  supportedTimeframes,
  candles,
  candlesContextKey: _candlesContextKey,
  ohlcvLabel,
  pricePrecision,
  tickSize,
  loading,
  error,
  activeIndicators,
  crosshairEnabled,
  candleColors = DEFAULT_CANDLE_COLORS,
  openOrders,
  currentPrice = 0,
  onSelectTimeframe,
  onPrefetchTimeframe,
  onLoadMoreHistory,
  onRetry,
  leftOverlayRatio = 0,
  onPrimaryPaneHeightChange,
}, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const timeframeBarRef = useRef<HTMLDivElement>(null);
  const onPrimaryPaneHeightChangeRef = useRef(onPrimaryPaneHeightChange);
  onPrimaryPaneHeightChangeRef.current = onPrimaryPaneHeightChange;
  const reportPrimaryPaneHeightRef = useRef<() => void>(() => {});
  const chartRef = useRef<IChartApi | null>(null);
  const crosshairEnabledRef = useRef(crosshairEnabled);
  crosshairEnabledRef.current = crosshairEnabled;
  const crosshairAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick', Time> | null>(null);
  const openOrdersPrimitiveRef = useRef<OpenOrdersPrimitive | null>(null);
  const volumeProfilePrimitiveRef = useRef<VolumeProfilePrimitive | null>(null);
  const bbSmmaOverlayRef = useRef<BbSmmaOverlayEntry | null>(null);
  const vwapOverlayRef = useRef<VwapOverlayEntry | null>(null);
  const trmArrayPrimitiveRef = useRef<TrmArrayPrimitive | null>(null);
  const squeezePaneOverlayRef = useRef<SqueezePaneOverlayEntry | null>(null);
  const stochPaneOverlayRef = useRef<StochasticPaneOverlayEntry | null>(null);
  const smcPrimitiveRef = useRef<MarketStructureSmcPrimitive | null>(null);
  interface QuantOverlayEntry {
    series: Map<string, ISeriesApi<'Line', Time>>;
    priceLines: IPriceLine[];
    paneIndex: number;
    paramsSig: string;
    /** primitive isi zona band (BB/Envelope/Donchian/Keltner/Regression/Ichi cloud). */
    fill: BandFillPrimitive | null;
    fillHostKey: string | null;
  }
  interface QuantPaneEntry {
    lines: Map<string, ISeriesApi<'Line', Time>>;
    hist: ISeriesApi<'Histogram', Time> | null;
    levelOwner: ISeriesApi<'Line', Time> | null;
    levelLines: Map<string, IPriceLine>;
    zoneFill: HorizontalZonesPrimitive | null;
    zoneHost: ISeriesApi<'Line' | 'Histogram', Time> | null;
    paneIndex: number;
    paramsSig: string;
  }
  const quantOverlayRefsRef = useRef<Map<string, QuantOverlayEntry>>(new Map());
  const quantPaneRefsRef = useRef<Map<string, QuantPaneEntry>>(new Map());
  const lastSmcSyncRef = useRef<{ output: MarketStructureSmcOutput | null; optsSig: string } | null>(null);
  const lastPanelLayoutSigRef = useRef<string>('');
  const lastCountdownTextRef = useRef<string>('');

  const safeCandleColors = useMemo(() => {
    const res = validateCandleColorsInput(candleColors);
    return res.ok ? res.value : DEFAULT_CANDLE_COLORS;
  }, [candleColors]);

  // Incremental candle sanitization: on single-tick updates/appends, validate only the modified tail bar(s)
  const rawCandlesCacheRef = useRef<{ raw: Candle[]; safe: Candle[] }>({ raw: [], safe: [] });
  const safeCandles = useMemo(() => {
    const prev = rawCandlesCacheRef.current;
    if (candles === prev.raw) {
      return prev.safe.length > 1000 ? prev.safe.slice(prev.safe.length - 1000) : prev.safe;
    }
    if (
      Array.isArray(candles) &&
      prev.raw.length >= 2 &&
      prev.safe.length === prev.raw.length &&
      (candles.length === prev.raw.length || candles.length === prev.raw.length + 1)
    ) {
      const prefixLen = prev.raw.length - 1;
      let prefixMatches = true;
      for (let i = 0; i < prefixLen; i += 1) {
        if (candles[i] !== prev.raw[i]) {
          prefixMatches = false;
          break;
        }
      }
      if (prefixMatches) {
        const lastSafePrevTime = Number(prev.safe[prefixLen - 1].time);
        const tailRes1 = validateCandle(candles[prefixLen], `candles[${prefixLen}]`);
        if (tailRes1.ok && Number(tailRes1.value.time) > lastSafePrevTime) {
          if (candles.length === prev.raw.length) {
            const nextSafe = prev.safe.slice(0, prefixLen);
            nextSafe.push(tailRes1.value);
            const cappedSafe = nextSafe.length > 1000 ? nextSafe.slice(nextSafe.length - 1000) : nextSafe;
            rawCandlesCacheRef.current = { raw: candles, safe: cappedSafe };
            return cappedSafe;
          }
          const tailRes2 = validateCandle(candles[prefixLen + 1], `candles[${prefixLen + 1}]`);
          if (tailRes2.ok && Number(tailRes2.value.time) > Number(tailRes1.value.time)) {
            const nextSafe = prev.safe.slice(0, prefixLen);
            nextSafe.push(tailRes1.value, tailRes2.value);
            const cappedSafe = nextSafe.length > 1000 ? nextSafe.slice(nextSafe.length - 1000) : nextSafe;
            rawCandlesCacheRef.current = { raw: candles, safe: cappedSafe };
            return cappedSafe;
          }
        }
      }
    }
    const res = sanitizeCandleSeries(candles, { requireNonEmpty: false });
    const sanitized = res.ok ? res.value : [];
    const nextSafe = sanitized.length > 1000 ? sanitized.slice(sanitized.length - 1000) : sanitized;
    rawCandlesCacheRef.current = { raw: candles, safe: nextSafe };
    return nextSafe;
  }, [candles]);

  // The chart keeps up to 1,000 bars for navigation; every indicator engine
  // receives a single canonical window of the newest 350 bars only.
  const indicatorCandles = useMemo(
    () => getIndicatorCalculationWindow(safeCandles),
    [safeCandles]
  );

  const countdownBadgeRef = useRef<HTMLDivElement>(null);
  const countdownTextRef = useRef<HTMLSpanElement>(null);
  const lastCandleRef = useRef<{ time: number; close: number; closeTimeMs?: number } | null>(null);
  const candlesRef = useRef<Candle[]>(safeCandles);
  candlesRef.current = safeCandles;
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;
  const marketRef = useRef(market);
  marketRef.current = market;
  const pricePrecisionRef = useRef(pricePrecision);
  pricePrecisionRef.current = pricePrecision;
  const timeframeRef = useRef<Timeframe>(timeframe);
  timeframeRef.current = timeframe;
  const syncCountdownPosRef = useRef<() => void>(() => {});

  const vpInst = useMemo(
    () => activeIndicators.find((i) => i.id === 'volume_profile' && i.visible) ?? null,
    [activeIndicators]
  );
  // Live-tick gate for bounded-window indicator recomputes (VWAP / BB+4SMMA /
  // Stochastic / Quant / Volume Profile). Their series only change meaningfully when a
  // candle CLOSES, so they key on a cheap fingerprint of the closed-bar tail
  // (last 3 closed bars) instead of the per-tick safeCandles identity. The
  // forming bar keeps updating via the incremental squeeze-layer caches.
  const indicatorRecomputeSig = useMemo(() => {
    const n = indicatorCandles.length;
    if (n === 0) return '0';
    const last = indicatorCandles[n - 1];
    const lastIsOpen =
      typeof last.closeTimeMs === 'number' &&
      Number.isFinite(last.closeTimeMs) &&
      getSyncedBinanceNowMs() < last.closeTimeMs;
    const closedCount = lastIsOpen ? n - 1 : n;
    const fingerprint = (candle: Candle | null | undefined) =>
      candle
        ? `${candle.time}:${candle.open}:${candle.high}:${candle.low}:${candle.close}:${candle.volume}`
        : '';
    return [
      closedCount,
      indicatorCandles[0].time,
      fingerprint(indicatorCandles[closedCount - 1]),
      fingerprint(indicatorCandles[closedCount - 2]),
      fingerprint(indicatorCandles[closedCount - 3]),
    ].join('|');
  }, [indicatorCandles]);

  // Volume Profile uses the configured lookback window (default 140 most-recent bars)
  // and is managed from the Indicator Library. Mismatched symbol/timeframe contexts are blanked.
  const volumeProfile = useMemo(() => {
    if (!vpInst) return null;
    const expectedContextKey = `${symbol}:${market}:${timeframe}`;
    if (_candlesContextKey && _candlesContextKey !== expectedContextKey) return null;
    const valid = validateIndicatorParams(vpInst.id, vpInst.params);
    const params = valid.ok ? valid.value : vpInst.params;
    return calculateVolumeProfile(indicatorCandles, {
      lookback: Number(params.vpLookback ?? VOLUME_PROFILE_LOOKBACK),
      binCount: Number(params.vpBinCount ?? 56),
      levelCount: Number(params.vpLevelCount ?? 7),
      minNodeDistance: Number(params.vpMinNodeDistance ?? 2),
      relaxMinNodeDistance: params.vpRelaxNodeDistance !== false,
    });
    // Keyed on the closed-bar fingerprint: the profile cannot change until a bar
    // closes, so this no longer rebuilds (and re-setData's) the primitive every tick.
  }, [vpInst, indicatorRecomputeSig, indicatorCandles, _candlesContextKey, symbol, market, timeframe]);

  const [chartRuntimeError, setChartRuntimeError] = useState<string | null>(null);
  const [chartMountAttempt, setChartMountAttempt] = useState(0);
  const hasInitializedRangeRef = useRef(false);

  const getPlotWidth = (chart: IChartApi | null, fallbackWidth?: number): number => {
    const el = containerRef.current;
    const totalWidth = el && el.clientWidth > 0 ? el.clientWidth : (fallbackWidth ?? 0);
    if (totalWidth <= 0) return 0;
    const visibleWidth = totalWidth * (1 - Math.max(0, Math.min(0.8, leftOverlayRatio)));
    const isMobile = visibleWidth < 640;
    const measuredAxisWidth = chart ? chart.priceScale('right').width() : 0;
    const axisWidth = measuredAxisWidth > 0 ? measuredAxisWidth : (isMobile ? 70 : 78);
    return Math.max(1, totalWidth - axisWidth);
  };

  /** Validasi param warna hex dari instance indikator; fallback bila tidak valid. */
  const validateHexColorParam = (raw: unknown, fallback: string): string => {
    const v = typeof raw === 'string' ? raw.trim() : '';
    return /^#[0-9A-Fa-f]{6}$/.test(v) || /^#[0-9A-Fa-f]{3}$/.test(v) ? v : fallback;
  };

  /** Ubah hex menjadi rgba dengan alpha tertentu agar gaya garis level tetap halus. */
  const hexToRgba = (hex: string, alpha: number): string => {
    const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  };

  const applyAutoFitViewport = (chart: IChartApi, len: number) => {
    if (len <= 0) return;

    // Auto-scale creates a balanced vertical view with enough breathing room.
    chart.priceScale('right').applyOptions({
      autoScale: true,
      scaleMargins: { top: AUTO_FIT_VERTICAL_SCALE_MARGIN, bottom: AUTO_FIT_VERTICAL_SCALE_MARGIN },
    });
    const panes = chart.panes();
    for (let p = 1; p < panes.length; p += 1) {
      panes[p].priceScale('right').applyOptions({
        autoScale: true,
        scaleMargins: { top: AUTO_FIT_VERTICAL_SCALE_MARGIN, bottom: AUTO_FIT_VERTICAL_SCALE_MARGIN },
      });
    }

    const fit = computeAutoFitViewport(len, getPlotWidth(chart));
    if (!fit) {
      return;
    }

    chart.timeScale().applyOptions({
      rightOffset: AUTO_FIT_RIGHT_PAD_BARS,
      barSpacing: fit.barSpacing,
      fixLeftEdge: false,
      fixRightEdge: false,
      rightBarStaysOnScroll: false,
      shiftVisibleRangeOnNewBar: false,
    });
    chart.timeScale().setVisibleLogicalRange({
      from: fit.from as Logical,
      to: fit.to as Logical,
    });

    hasInitializedRangeRef.current = true;
  };

  useImperativeHandle(
    ref,
    () => ({
      resetToDefaultView: () => {
        const chart = chartRef.current;
        if (!chart) return;
        const len = candlesRef.current.length;
        if (len > 0) {
          applyAutoFitViewport(chart, len);
        } else {
          chart.priceScale('right').applyOptions({
            autoScale: true,
            scaleMargins: { top: AUTO_FIT_VERTICAL_SCALE_MARGIN, bottom: AUTO_FIT_VERTICAL_SCALE_MARGIN },
          });
        }
        requestAnimationFrame(() => {
          syncCountdownPosRef.current();
        });
      },
    }),
    []
  );

  const prevCandlesMetaRef = useRef<{
    symbol: string;
    market: MarketType;
    timeframe: Timeframe;
    firstTime: number | null;
    lastTime: number | null;
    seriesLastTime: number | null;
    firstOpen: number | null;
    penultimateClose: number | null;
    length: number;
  }>({
    symbol,
    market,
    timeframe,
    firstTime: null,
    lastTime: null,
    seriesLastTime: null,
    firstOpen: null,
    penultimateClose: null,
    length: 0,
  });

  const loadMoreThrottleRef = useRef(0);
  const onLoadMoreRef = useRef(onLoadMoreHistory);
  onLoadMoreRef.current = onLoadMoreHistory;

  const squeezeInst = useMemo(
    () => activeIndicators.find((i) => i.id === 'squeeze_momentum' && i.visible) ?? null,
    [activeIndicators]
  );

  // TRM Array – indikator independen dengan instance, engine, dan setelan sendiri.
  const trmArrayInst = useMemo(
    () => activeIndicators.find((i) => i.id === 'trm_array' && i.visible) ?? null,
    [activeIndicators]
  );

  const bbSmmaInst = useMemo(
    () => activeIndicators.find((i) => i.id === 'bb_4smma' && i.visible) ?? null,
    [activeIndicators]
  );

  const stochInst = useMemo(
    () => activeIndicators.find((i) => i.id === 'stochastic' && i.visible) ?? null,
    [activeIndicators]
  );

  const vwapInst = useMemo(
    () => activeIndicators.find((i) => i.id === 'vwap' && i.visible) ?? null,
    [activeIndicators]
  );

  const vwapOutput = useMemo<VwapOutput | null>(() => {
    if (!vwapInst || indicatorCandles.length === 0) return null;
    const expectedContextKey = `${symbol}:${market}:${timeframe}`;
    if (_candlesContextKey && _candlesContextKey !== expectedContextKey) return null;
    const valid = validateIndicatorParams(vwapInst.id, vwapInst.params);
    const params = valid.ok ? valid.value : vwapInst.params;
    return computeVwap(indicatorCandles, params);
    // Gated on the closed-bar fingerprint (plus params/context) so the O(n)
    // session-bucket pass runs per closed candle instead of per live tick.
  }, [vwapInst, indicatorRecomputeSig, indicatorCandles, _candlesContextKey, symbol, market, timeframe]);

  // All indicator engines are capped at the newest 350 bars; the main chart retains up to 1,000 bars.
  const trmCandles = indicatorCandles.slice(-INDICATOR_HISTORY_LIMIT);
  const dualOhlc = useMemo<OHLC[]>(() => candlesToDualOhlc(trmCandles), [trmCandles]);

  const dualSettings = useMemo(
    () => (squeezeInst ? paramsToDualSettings(squeezeInst.params, tickSize) : null),
    [squeezeInst, tickSize]
  );

  // Setelan TRM Array – dibaca dari instance trm_array, bukan dari TRM Candles.
  const trmArraySettings = useMemo(
    () => (trmArrayInst ? paramsToTrmArraySettings(trmArrayInst.params, tickSize) : null),
    [trmArrayInst, tickSize]
  );

  // Engine TRM Candles (panel momentum) – cache milik indikator ini sendiri.
  const sqzFullCacheRef = useRef<DualSqueezeLayerCache | null>(null);
  if (!sqzFullCacheRef.current) sqzFullCacheRef.current = new DualSqueezeLayerCache();

  const fullCalcLength = dualSettings?.full.calculation.length ?? 20;
  const fullCalcBbMult = dualSettings?.full.calculation.bbMultiplier ?? 2.0;
  const fullCalcKcMult = dualSettings?.full.calculation.kcMultiplier ?? 1.5;
  const fullCalcMaLength = dualSettings?.full.calculation.maLength ?? 9;
  const fullCalcStepFactor = dualSettings?.full.calculation.stepAtrFactor ?? 0.05;
  const fullCalcMinTick = dualSettings?.full.calculation.minTick ?? 1e-8;
  const sqzEngineEnabled = Boolean(squeezeInst && dualSettings?.full.enabled);

  const sqzFullLayerPoints = useMemo<FullPoint[] | null>(() => {
    if (!sqzEngineEnabled || dualOhlc.length === 0) return null;
    try {
      return sqzFullCacheRef.current!.compute(dualOhlc, {
        length: fullCalcLength,
        bbMultiplier: fullCalcBbMult,
        kcMultiplier: fullCalcKcMult,
        maLength: fullCalcMaLength,
        stepAtrFactor: fullCalcStepFactor,
        minTick: fullCalcMinTick,
      });
    } catch {
      return null;
    }
  }, [sqzEngineEnabled, dualOhlc, fullCalcLength, fullCalcBbMult, fullCalcKcMult, fullCalcMaLength, fullCalcStepFactor, fullCalcMinTick]);

  const squeezeOutput = useMemo<DualSqueezeOutput | null>(() => {
    if (!squeezeInst || !dualSettings || dualOhlc.length === 0 || !dualSettings.full.enabled) return null;
    try {
      const fullColors = getFullLayerColors(dualSettings.full.colors);
      const bgColors = getBackgroundLayerColors();
      const points = buildDualPointsFromLayers(
        dualOhlc,
        sqzFullLayerPoints,
        undefined,
        undefined,
        dualSettings.full
      );
      const structure = calculateSqueezeZigZagAndStructure(sqzFullLayerPoints ?? []);
      return {
        points,
        settings: dualSettings,
        fullColors,
        bgColors,
        latest: points.length > 0 ? points[points.length - 1] : null,
        structure,
      };
    } catch {
      return null;
    }
  }, [squeezeInst, dualSettings, dualOhlc, sqzFullLayerPoints]);

  // Engine TRM Array – cache TERPISAH dengan kalkulasi milik Array sendiri
  // (Periode/BB/KC dari setelan trm_array), tidak pernah berbagi core dengan TRM Candles.
  const trmArrayCoreCacheRef = useRef<DualSqueezeLayerCache | null>(null);
  if (!trmArrayCoreCacheRef.current) trmArrayCoreCacheRef.current = new DualSqueezeLayerCache();

  const trmArrayEnabled = Boolean(trmArrayInst && trmArraySettings?.enabled);
  const trmArrayCalcLength = trmArraySettings?.calculation.length ?? 20;
  const trmArrayCalcBbMult = trmArraySettings?.calculation.bbMultiplier ?? 2.0;
  const trmArrayCalcKcMult = trmArraySettings?.calculation.kcMultiplier ?? 1.5;
  const trmArrayCalcMinTick = trmArraySettings?.calculation.minTick ?? 1e-8;

  const trmArrayCorePoints = useMemo<FullPoint[] | null>(() => {
    if (!trmArrayEnabled || dualOhlc.length === 0) return null;
    try {
      return trmArrayCoreCacheRef.current!.compute(dualOhlc, {
        length: trmArrayCalcLength,
        bbMultiplier: trmArrayCalcBbMult,
        kcMultiplier: trmArrayCalcKcMult,
        minTick: trmArrayCalcMinTick,
      });
    } catch {
      return null;
    }
  }, [trmArrayEnabled, dualOhlc, trmArrayCalcLength, trmArrayCalcBbMult, trmArrayCalcKcMult, trmArrayCalcMinTick]);

  const trmArrayOutput = useMemo(() => {
    if (!trmArrayInst || !trmArraySettings || dualOhlc.length === 0 || !trmArrayEnabled) return null;
    try {
      const points = composeTrmArrayPoints(dualOhlc, trmArrayCorePoints, trmArraySettings);
      return {
        points,
        settings: trmArraySettings,
        colors: getBackgroundLayerColors(trmArraySettings.colors),
        latest: points.length > 0 ? points[points.length - 1] : null,
      };
    } catch {
      return null;
    }
  }, [trmArrayInst, trmArraySettings, trmArrayEnabled, dualOhlc, trmArrayCorePoints]);

  const bbSmmaOutput = useMemo<Bb4SmmaOutput | null>(() => {
    if (!bbSmmaInst || indicatorCandles.length === 0) return null;
    const valid = validateIndicatorParams(bbSmmaInst.id, bbSmmaInst.params);
    if (!valid.ok) return null;
    return computeBb4Smma(indicatorCandles, valid.value, { skipSanitize: true });
    // O(n*bbLength) recomputation is gated to closed-bar transitions via the fingerprint.
  }, [bbSmmaInst, indicatorRecomputeSig, indicatorCandles]);

  const stochOutput = useMemo<StochasticOutput | null>(() => {
    if (!stochInst || indicatorCandles.length === 0) return null;
    const valid = validateIndicatorParams(stochInst.id, stochInst.params);
    if (!valid.ok) return null;
    return computeStochastic(indicatorCandles, valid.value, { skipSanitize: true });
    // O(n*kPeriod) window loop is gated to closed-bar transitions via the fingerprint.
  }, [stochInst, indicatorRecomputeSig, indicatorCandles]);

  const quantInsts = useMemo(
    () => activeIndicators.filter((i) => i.visible && QUANT_IDS.has(i.id)),
    [activeIndicators]
  );

  // instance garis horizontal manual (bukan bagian dari pustaka quant).
  const horizontalLineInsts = useMemo(
    () => activeIndicators.filter((i) => i.visible && i.id === 'horizontal_lines'),
    [activeIndicators]
  );

  const quantOverlayOutputs = useMemo(() => {
    const map = new Map<string, { id: IndicatorId; out: QuantOverlayOutput }>();
    if (indicatorCandles.length === 0) return map;
    for (const inst of quantInsts) {
      if (!QUANT_OVERLAY_IDS.has(inst.id)) continue;
      const valid = validateIndicatorParams(inst.id, inst.params);
      if (!valid.ok) continue;
      try {
        const out = computeQuantOverlayOutput(inst.id, indicatorCandles, valid.value);
        if (out) map.set(inst.instanceId, { id: inst.id, out });
      } catch {}
    }
    return map;
  }, [quantInsts, indicatorRecomputeSig, indicatorCandles]);

  const quantPaneOutputs = useMemo(() => {
    const map = new Map<string, { id: IndicatorId; out: QuantPaneOutput }>();
    if (indicatorCandles.length === 0) return map;
    for (const inst of quantInsts) {
      if (!QUANT_PANE_ORDER.includes(inst.id)) continue;
      const valid = validateIndicatorParams(inst.id, inst.params);
      if (!valid.ok) continue;
      try {
        const out = computeQuantPaneOutput(inst.id, indicatorCandles, valid.value);
        if (out) map.set(inst.instanceId, { id: inst.id, out });
      } catch {}
    }
    return map;
  }, [quantInsts, indicatorRecomputeSig, indicatorCandles]);

  const smcInst = useMemo(
    () => activeIndicators.find((i) => i.id === 'market_structure_smc' && i.visible) ?? null,
    [activeIndicators]
  );

  // Academic specification requires strictly CLOSED OHLCV candles to prevent intrabar repainting
  // and avoid recomputing the full history on every live tick.
  const smcClosedCacheRef = useRef<{ sig: string; refs: Candle[]; candles: Candle[] }>({
    sig: '',
    refs: [],
    candles: [],
  });
  const smcClosedCandles = useMemo(() => {
    if (!smcInst || indicatorCandles.length === 0) {
      smcClosedCacheRef.current = { sig: '', refs: [], candles: [] };
      return smcClosedCacheRef.current.candles;
    }
    const last = indicatorCandles[indicatorCandles.length - 1];
    const nowMs = getSyncedBinanceNowMs();
    const isLastOpen =
      typeof last.closeTimeMs === 'number' &&
      Number.isFinite(last.closeTimeMs) &&
      nowMs < last.closeTimeMs;
    const n = indicatorCandles.length - (isLastOpen ? 1 : 0);

    // Only the newest 350 CLOSED candles enter the SMC engine and its cache.
    // The main chart independently retains up to 1,000 candles.
    const closedRefs = isLastOpen ? indicatorCandles.slice(0, n) : indicatorCandles;
    const windowRefs = closedRefs.slice(-SMC_HISTORY_LIMIT);
    const windowCount = windowRefs.length;
    const prevCache = smcClosedCacheRef.current;
    if (windowCount > 0 && prevCache.refs.length === windowCount) {
      let sameRefs = true;
      for (let i = 0; i < windowCount; i += 1) {
        if (windowRefs[i] !== prevCache.refs[i]) {
          sameRefs = false;
          break;
        }
      }
      if (sameRefs) return prevCache.candles;
    }

    // Fingerprint every closed bar so an exchange correction in the middle of
    // the history cannot leave the SMC result stale. Two independent 32-bit
    // hashes operate on the exact Float64 bit patterns without building a large
    // JSON/string copy of the candle array.
    const buffer = new ArrayBuffer(8);
    const view = new DataView(buffer);
    let hashA = 2166136261;
    let hashB = 0x9e3779b9;
    const mixNumber = (value: number) => {
      view.setFloat64(0, value, true);
      const low = view.getUint32(0, true);
      const high = view.getUint32(4, true);
      hashA = Math.imul(hashA ^ low, 16777619);
      hashA = Math.imul(hashA ^ high, 16777619);
      hashB = Math.imul(hashB ^ high, 2246822519);
      hashB = Math.imul(hashB ^ low, 3266489917);
    };
    for (let i = 0; i < windowCount; i += 1) {
      const candle = windowRefs[i];
      mixNumber(Number(candle.time));
      mixNumber(candle.open);
      mixNumber(candle.high);
      mixNumber(candle.low);
      mixNumber(candle.close);
      mixNumber(candle.volume ?? 0);
    }
    const sig = `${windowCount}:${(hashA >>> 0).toString(36)}:${(hashB >>> 0).toString(36)}`;

    // Only replace output array when closed-candle values actually change.
    if (sig !== prevCache.sig) {
      smcClosedCacheRef.current = { sig, refs: windowRefs, candles: windowRefs };
    } else {
      smcClosedCacheRef.current = { sig, refs: windowRefs, candles: prevCache.candles };
    }
    return smcClosedCacheRef.current.candles;
  }, [smcInst, indicatorCandles]);

  const smcBarIndexOffset = useMemo(() => {
    if (!smcInst || indicatorCandles.length === 0) return 0;
    const last = safeCandles[safeCandles.length - 1];
    const nowMs = getSyncedBinanceNowMs();
    const isLastOpen =
      typeof last.closeTimeMs === 'number' &&
      Number.isFinite(last.closeTimeMs) &&
      nowMs < last.closeTimeMs;
    const closedCount = safeCandles.length - (isLastOpen ? 1 : 0);
    return Math.max(0, closedCount - smcClosedCandles.length);
  }, [smcInst, safeCandles, smcClosedCandles]);

  const smcOutput = useMemo<MarketStructureSmcOutput | null>(() => {
    if (!smcInst || smcClosedCandles.length === 0) return null;
    const valid = validateIndicatorParams(smcInst.id, smcInst.params);
    if (!valid.ok) return null;
    try {
      return computeMarketStructureSmc(smcClosedCandles, valid.value as any);
    } catch {
      return null;
    }
  }, [smcClosedCandles, smcInst]);

  const activePriceLinesRef = useRef<Map<string, IPriceLine>>(new Map());

  // status garis harga manual per instance (sig untuk deteksi perubahan).
  const horizontalLinesRef = useRef<
    Map<string, { sig: string; lines: IPriceLine[]; owner: ISeriesApi<'Candlestick', Time> | null }>
  >(new Map());

  // 1. Initialize chart once with measured dimensions; retry only after a chart-engine failure.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Do not create a 1px/guessed-size chart. The stage has a minimum height and
    // the mount is measured from its real layout box; ResizeObserver handles later changes.
    const mountRect = el.getBoundingClientRect();
    const initialWidth = Math.round(el.clientWidth || mountRect.width);
    const initialHeight = Math.round(el.clientHeight || mountRect.height);
    if (initialWidth < 240 || initialHeight < 180) {
      // The responsive shell may still be completing its first layout on a phone or
      // after an orientation change. Never initialise Lightweight Charts at 0x0.
      const retryTimer = window.setTimeout(() => setChartMountAttempt((value) => value + 1), 160);
      return () => window.clearTimeout(retryTimer);
    }
    const initialPlotWidth = Math.max(1, initialWidth - 78);
    const initialFit = computeAutoFitViewport(AUTO_FIT_TARGET_VISIBLE_BARS, initialPlotWidth);
    if (!initialFit) return;

    let chart: IChartApi;
    try {
      chart = createChart(el, {
        // One deterministic sizing owner (the ResizeObserver below). Combining
        // autoSize and custom resize observers can create zero-size/resize races.
        autoSize: false,
        width: initialWidth,
        height: initialHeight,
        layout: {
          background: { type: ColorType.Solid, color: '#0B0B0D' },
          textColor: '#A8A29E',
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: 11,
          panes: {
            enableResize: true,
            separatorColor: 'rgba(255, 255, 255, 0.08)',
            separatorHoverColor: 'rgba(234, 179, 84, 0.6)',
          },
        },
        grid: {
          vertLines: { color: 'rgba(255, 255, 255, 0.035)' },
          horzLines: { color: 'rgba(255, 255, 255, 0.035)' },
        },
        crosshair: {
          // crosshair aktif (mode Normal) mengikuti kursor di semua pane.
          // Garis 1px dashed + label sumbu berlatang gelap agar terbaca tanpa menutupi candle.
          mode: crosshairEnabledRef.current ? CrosshairMode.Normal : CrosshairMode.Hidden,
          vertLine: {
            visible: crosshairEnabledRef.current,
            color: 'rgba(234, 179, 84, 0.45)',
            width: 1,
            style: LineStyle.Dashed,
            labelBackgroundColor: '#18181C',
          },
          horzLine: {
            visible: crosshairEnabledRef.current,
            color: 'rgba(234, 179, 84, 0.45)',
            width: 1,
            style: LineStyle.Dashed,
            labelBackgroundColor: '#18181C',
          },
        },
        rightPriceScale: {
          autoScale: true,
          borderColor: 'rgba(255, 255, 255, 0.08)',
          scaleMargins: { top: AUTO_FIT_VERTICAL_SCALE_MARGIN, bottom: AUTO_FIT_VERTICAL_SCALE_MARGIN },
          minimumWidth: 78,
        },
        // Crosshair mode owns pointer movement exclusively. Chart navigation is
        // enabled only when Crosshair is OFF.
        handleScroll: crosshairEnabledRef.current ? false : {
          mouseWheel: true,
          pressedMouseMove: true,
          horzTouchDrag: true,
          vertTouchDrag: false,
        },
        handleScale: crosshairEnabledRef.current ? false : {
          axisPressedMouseMove: { time: true, price: false },
          axisDoubleClickReset: { time: true, price: false },
          mouseWheel: true,
          pinch: true,
        },
        localization: {
          locale: 'id-ID',
          timeFormatter: formatWitaCrosshairTime,
        },
        timeScale: {
          borderColor: 'rgba(255, 255, 255, 0.08)',
          timeVisible: !DAILY_PLUS_TFS.has(timeframeRef.current),
          secondsVisible: timeframeRef.current === '1s',
          rightOffset: AUTO_FIT_RIGHT_PAD_BARS,
          fixLeftEdge: false,
          fixRightEdge: false,
          barSpacing: initialFit.barSpacing,
          minBarSpacing: 0.5,
          maxBarSpacing: 44,
          rightBarStaysOnScroll: false,
          lockVisibleTimeRangeOnResize: true,
          shiftVisibleRangeOnNewBar: false,
          tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
            formatWitaTickMark(time, tickMarkType, timeframeRef.current),
        },
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Chart engine gagal diinisialisasi.';
      setChartRuntimeError(message);
      console.error('[TerminalChart:init]', cause);
      return;
    }
    const rememberCrosshairAnchor = (param: { point?: { x: number; y: number } | null }) => {
      if (!param.point || !Number.isFinite(param.point.x) || !Number.isFinite(param.point.y)) return;
      crosshairAnchorRef.current = { x: param.point.x, y: param.point.y };
    };
    chart.subscribeCrosshairMove(rememberCrosshairAnchor);
    setChartRuntimeError(null);

    let candleSeries: ISeriesApi<'Candlestick', Time>;
    try {
      candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: safeCandleColors.upColor,
        downColor: safeCandleColors.downColor,
        borderVisible: false,
        borderUpColor: safeCandleColors.borderUpColor,
        borderDownColor: safeCandleColors.borderDownColor,
        wickUpColor: safeCandleColors.wickUpColor,
        wickDownColor: safeCandleColors.wickDownColor,
        priceLineColor: '#EAB354',
        priceLineStyle: LineStyle.Dotted,
        lastValueVisible: true,
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Candlestick series gagal dibuat.';
      setChartRuntimeError(message);
      console.error('[TerminalChart:series]', cause);
      chart.remove();
      return;
    }
    setChartRuntimeError(null);
    candleSeriesRef.current = candleSeries;
    chartRef.current = chart;

    // Decorative/order primitives must never prevent the core candle series from rendering.
    const openOrdersPrimitive = new OpenOrdersPrimitive();
    try { candleSeries.attachPrimitive(openOrdersPrimitive); } catch (cause) { console.warn('[TerminalChart:open-orders-primitive]', cause); }
    const volumeProfilePrimitive = new VolumeProfilePrimitive();
    try { candleSeries.attachPrimitive(volumeProfilePrimitive); } catch (cause) { console.warn('[TerminalChart:volume-profile-primitive]', cause); }
    const trmArrayPrimitive = new TrmArrayPrimitive();
    try { candleSeries.attachPrimitive(trmArrayPrimitive); trmArrayPrimitiveRef.current = trmArrayPrimitive; } catch (cause) { console.warn('[TerminalChart:trm-array-primitive]', cause); }

    let lastBadgeOpacity = '0';
    let lastBadgeMinWidth = '';
    let lastBadgeTop = '';
    syncCountdownPosRef.current = () => {
      const badge = countdownBadgeRef.current;
      const lc = lastCandleRef.current;
      if (!badge || !el) return;
      if (!lc) {
        if (lastBadgeOpacity !== '0') {
          lastBadgeOpacity = '0';
          badge.style.opacity = '0';
        }
        return;
      }

      const psWidth = chart.priceScale('right').width();
      const y = candleSeries.priceToCoordinate(lc.close);
      const pane0H = chart.paneSize(0).height;
      const h = pane0H > 0 ? pane0H : el.clientHeight;
      const badgeH = badge.offsetHeight > 0 ? badge.offsetHeight : 17;
      if (lastBadgeOpacity !== '1') {
        lastBadgeOpacity = '1';
        badge.style.opacity = '1';
      }
      const nextMinWidth = `${Math.max(58, Math.round(psWidth - 2))}px`;
      if (nextMinWidth !== lastBadgeMinWidth) {
        lastBadgeMinWidth = nextMinWidth;
        badge.style.minWidth = nextMinWidth;
      }
      let nextTop = '6px';
      if (y !== null && Number.isFinite(y) && h > 0) {
        const belowTop = Math.round(y + 13);
        const aboveTop = Math.round(y - 13 - badgeH);
        const maxTop = Math.max(2, h - badgeH - 2);
        let topPx: number;
        if (belowTop <= maxTop) {
          topPx = Math.max(2, belowTop);
        } else if (aboveTop >= 2) {
          topPx = aboveTop;
        } else {
          topPx = maxTop;
        }
        nextTop = `${topPx}px`;
      }
      if (nextTop !== lastBadgeTop) {
        lastBadgeTop = nextTop;
        badge.style.top = nextTop;
      }
    };

    let resizeRaf: number | null = null;
    let layoutReportRaf: number | null = null;
    const schedulePrimaryPaneHeightReport = () => {
      if (layoutReportRaf !== null) cancelAnimationFrame(layoutReportRaf);
      layoutReportRaf = requestAnimationFrame(() => {
        layoutReportRaf = null;
        const paneHeight = chart.paneSize(0).height;
        const timeframeHeight = timeframeBarRef.current?.getBoundingClientRect().height ?? 0;
        if (paneHeight > 0 && timeframeHeight >= 0) {
          onPrimaryPaneHeightChangeRef.current?.(Math.ceil(timeframeHeight + paneHeight));
        }
      });
    };
    reportPrimaryPaneHeightRef.current = schedulePrimaryPaneHeightReport;

    const syncChartSize = () => {
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        if (!el || !chartRef.current) return;
        const rect = el.getBoundingClientRect();
        const w = Math.round(el.clientWidth || rect.width);
        const h = Math.round(el.clientHeight || rect.height);
        if (w >= 200 && h >= 150) {
          chart.applyOptions({
            layout: { fontSize: 11 },
            rightPriceScale: {
              scaleMargins: { top: AUTO_FIT_VERTICAL_SCALE_MARGIN, bottom: AUTO_FIT_VERTICAL_SCALE_MARGIN },
              minimumWidth: 78,
            },
          });
          try {
            // Device/layout changes resize pixels only; they never refit or re-anchor.
            chart.resize(w, h);
          } catch (cause) {
            console.error('[TerminalChart:resize]', cause);
            setChartRuntimeError(cause instanceof Error ? cause.message : 'Ukuran chart tidak dapat diperbarui.');
            return;
          }
          syncCountdownPosRef.current();
          schedulePrimaryPaneHeightReport();
        }
      });
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncChartSize();
          })
        : null;
    resizeObserver?.observe(el);

    const paneSurfaceObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => schedulePrimaryPaneHeightReport())
        : null;
    const observePaneSurfaces = () => {
      if (!paneSurfaceObserver) return;
      el.querySelectorAll('canvas').forEach((canvas) => paneSurfaceObserver.observe(canvas));
      schedulePrimaryPaneHeightReport();
    };
    observePaneSurfaces();
    const chartDomObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => observePaneSurfaces())
        : null;
    chartDomObserver?.observe(el, { childList: true, subtree: true });
    const timeframeBarObserver =
      typeof ResizeObserver !== 'undefined' && timeframeBarRef.current
        ? new ResizeObserver(() => schedulePrimaryPaneHeightReport())
        : null;
    if (timeframeBarRef.current) timeframeBarObserver?.observe(timeframeBarRef.current);

    const handleVisibilityOrPageShow = () => {
      if (document.visibilityState === 'visible') {
        syncChartSize();
      }
    };
    window.addEventListener('pageshow', syncChartSize);
    window.addEventListener('resize', syncChartSize);
    document.addEventListener('visibilitychange', handleVisibilityOrPageShow);

    // Ensure post-layout measurement syncs immediately on first paint
    const initPostPaintTimer = setTimeout(syncChartSize, 80);

    chart.timeScale().subscribeVisibleLogicalRangeChange((range: LogicalRange | null) => {
      if (!range) return;
      syncCountdownPosRef.current();
      if (range.from < 60) {
        const now = Date.now();
        if (now - loadMoreThrottleRef.current > 1200) {
          loadMoreThrottleRef.current = now;
          onLoadMoreRef.current();
        }
      }
    });

    // 250ms live countdown ticker synchronized to Binance server clock & exact bar close timestamp
    const updateCountdownText = () => {
      const span = countdownTextRef.current;
      const lc = lastCandleRef.current;
      if (!span) return;
      if (!lc) {
        if (lastCountdownTextRef.current !== '') {
          lastCountdownTextRef.current = '';
          span.textContent = '';
        }
        return;
      }
      const remSec = getCandleRemainingSeconds(
        timeframeRef.current,
        getSyncedBinanceNowMs(),
        lc.closeTimeMs
      );
      const formatted = formatCandleCountdown(remSec, timeframeRef.current);
      if (formatted !== lastCountdownTextRef.current) {
        lastCountdownTextRef.current = formatted;
        span.textContent = formatted;
      }
    };
    const countdownTimer = setInterval(updateCountdownText, 250);
    const unsubscribeTimeSync = onBinanceTimeSync(updateCountdownText);

    // Crosshair ON locks chart navigation; Crosshair OFF enables unrestricted pan/zoom.
    let desktopPriceDragActive = false;
    let desktopSyncRaf: number | null = null;
    const scheduleCountdownSync = () => {
      if (desktopSyncRaf !== null) return;
      desktopSyncRaf = requestAnimationFrame(() => {
        desktopSyncRaf = null;
        syncCountdownPosRef.current();
      });
    };

    const hitTestChartZone = (clientX: number, clientY: number) => {
      const rect = el.getBoundingClientRect();
      // Use the rendered box for pointer coordinates. This remains correct when
      // the responsive shell applies fractional sizing or a CSS transform.
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      const logicalWidth = rect.width || el.clientWidth;
      const panes = chart.panes();
      let paneIndex = -1;
      let axisH = 0;

      // First choice: the actual pane DOM rectangle. It follows user-resized panes
      // and includes the exact vertical placement used by Lightweight Charts.
      for (let index = 0; index < panes.length; index += 1) {
        try {
          const paneElement = panes[index].getHTMLElement();
          const paneRect = paneElement?.getBoundingClientRect();
          if (!paneRect || paneRect.height <= 0) continue;
          if (clientY >= paneRect.top - 1 && clientY <= paneRect.bottom + 1) {
            paneIndex = index;
            axisH = paneRect.height;
            break;
          }
        } catch {
          // Fall through to paneSize-based hit testing below.
        }
      }

      // Fallback: pane DOM elements can be temporarily unavailable during a
      // responsive resize/rebuild. paneSize() is maintained by the chart API and
      // keeps the axis interaction available during that transition.
      if (paneIndex < 0) {
        let cursorY = rect.top;
        let nearestIndex = -1;
        let nearestDistance = Infinity;
        let nearestHeight = 0;
        for (let index = 0; index < panes.length; index += 1) {
          const paneHeight = Math.max(0, chart.paneSize(index).height || 0);
          if (paneHeight <= 0) continue;
          const paneBottom = cursorY + paneHeight;
          if (clientY >= cursorY && clientY <= paneBottom) {
            paneIndex = index;
            axisH = paneHeight;
            break;
          }
          const distance = clientY < cursorY ? cursorY - clientY : clientY - paneBottom;
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearestIndex = index;
            nearestHeight = paneHeight;
          }
          cursorY = paneBottom;
        }
        // Pane separators are only a few pixels high. Associate a pointer on a
        // separator with its nearest pane, but never with a distant/hidden pane.
        if (paneIndex < 0 && nearestIndex >= 0 && nearestDistance <= 6) {
          paneIndex = nearestIndex;
          axisH = nearestHeight;
        }
      }

      const activeScale = paneIndex >= 0
        ? panes[paneIndex].priceScale('right')
        : chart.priceScale('right');
      const measuredScaleWidth = activeScale.width() || chart.priceScale('right').width();
      // Lightweight Charts reports price-scale width in its layout coordinate
      // system. Match it to the rendered container when a responsive transform
      // changes the on-screen width.
      const scaleX = el.clientWidth > 0 && rect.width > 0
        ? rect.width / el.clientWidth
        : 1;
      const scaleY = el.clientHeight > 0 && rect.height > 0
        ? rect.height / el.clientHeight
        : 1;
      const inPane = paneIndex >= 0 && axisH > 0;
      const inAxisBounds = isPriceAxisHit(localX, logicalWidth, measuredScaleWidth, scaleX);
      const psWidth = Math.max(56, (measuredScaleWidth || 78) * scaleX + 2);
      return {
        inPriceAxis: inPane && inAxisBounds,
        inPanePlot: inPane && localX >= 0 && localX < logicalWidth - psWidth,
        paneIndex,
        localX,
        localY,
        axisH,
        scaleX,
        scaleY,
        rect,
      };
    };

    let crosshairTouchId: number | null = null;
    let crosshairMouseDrag: { pointerX: number; pointerY: number; anchorX: number; anchorY: number } | null = null;
    let crosshairTouchDrag: { pointerX: number; pointerY: number; anchorX: number; anchorY: number } | null = null;
    const moveCrosshairToPoint = (clientX: number, clientY: number) => {
      if (!crosshairEnabledRef.current) return;
      const hit = hitTestChartZone(clientX, clientY);
      const panes = chart.panes();
      if (panes.length === 0) return;
      // The pointer may be over the time axis, price scale, pane splitter, or
      // empty chart margin. Use the nearest valid pane instead of rejecting it.
      let paneIndex = hit.paneIndex;
      if (paneIndex < 0) {
        const containerRect = el.getBoundingClientRect();
        const y = Math.min(containerRect.bottom, Math.max(containerRect.top, clientY));
        let nearestDistance = Infinity;
        for (let index = 0; index < panes.length; index += 1) {
          const paneRect = panes[index].getHTMLElement()?.getBoundingClientRect();
          if (!paneRect || paneRect.height <= 0) continue;
          const distance = y < paneRect.top ? paneRect.top - y : y > paneRect.bottom ? y - paneRect.bottom : 0;
          if (distance < nearestDistance) {
            nearestDistance = distance;
            paneIndex = index;
          }
        }
      }
      if (paneIndex < 0 || paneIndex >= panes.length) return;
      const pane = panes[paneIndex];
      if (!pane) return;
      let paneRect: DOMRect | null = null;
      try {
        paneRect = pane.getHTMLElement()?.getBoundingClientRect() ?? null;
      } catch {
        paneRect = null;
      }
      const paneLogicalHeight = chart.paneSize(paneIndex).height;
      const paneScaleY = paneRect && paneLogicalHeight > 0
        ? paneRect.height / paneLogicalHeight
        : hit.scaleY;
      const rawPaneY = paneRect
        ? (clientY - paneRect.top) / Math.max(0.01, paneScaleY)
        : hit.localY / Math.max(0.01, hit.scaleY);
      const paneY = Math.max(0, Math.min(Math.max(1, paneLogicalHeight) - 1, rawPaneY));
      const series = (pane.getSeries()[0] ?? (paneIndex === 0 ? candleSeriesRef.current : null)) as ISeriesApi<any, Time> | null;
      if (!series) return;
      const containerRect = el.getBoundingClientRect();
      const scaleX = el.clientWidth > 0 && containerRect.width > 0 ? containerRect.width / el.clientWidth : 1;
      const localX = clientX - containerRect.left;
      const scaleWidth = pane.priceScale('right').width() || chart.priceScale('right').width() || 78;
      const plotWidth = Math.max(1, containerRect.width - (scaleWidth * scaleX));
      const clampedX = Math.max(1, Math.min(plotWidth - 1, localX));
      const chartX = clampedX / Math.max(0.01, scaleX);
      let time = chart.timeScale().coordinateToTime(chartX);
      // coordinateToTime may return null at the empty margins beyond the first
      // or last candle. Map the pointer to the nearest available logical bar so
      // the reticle can still travel freely to every edge of the chart.
      if (time === null) {
        const logical = chart.timeScale().coordinateToLogical(chartX);
        const available = candlesRef.current;
        if (logical !== null && Number.isFinite(Number(logical)) && available.length > 0) {
          const nearestIndex = Math.max(0, Math.min(available.length - 1, Math.round(Number(logical))));
          time = available[nearestIndex].time as Time;
        }
      }
      const price = series.coordinateToPrice(paneY);
      if (time === null || price === null || !Number.isFinite(price)) return;
      try {
        chart.setCrosshairPosition(price, time, series);
        const resolvedY = paneRect
          ? paneRect.top + paneY * paneScaleY - containerRect.top
          : paneY * hit.scaleY;
        crosshairAnchorRef.current = { x: clampedX, y: Math.max(0, Math.min(containerRect.height, resolvedY)) };
      } catch {
        // A chart data refresh may invalidate the pointer's time between events.
      }
    };

    let paneVertDrag: {
      kind: 'mouse' | 'touch';
      paneIndex: number;
      touchId?: number;
      startX: number;
      startY: number;
      startTimeMs: number;
      axisInnerHeight: number;
      startRange: { from: number; to: number } | null;
      unlocked: boolean;
    } | null = null;

    // Drag vertikal pada sumbu harga (mouse): geser ke atas = chart seperti
    // ditarik memanjang (lonjong), geser ke bawah = dijepit gepeng. Anchor di
    // TENGAH tampilan sehingga chart tetap di posisi – tidak ada lompatan konten.
    let desktopAxisDrag: {
      paneIndex: number;
      startY: number;
      axisHeight: number;
      startRange: { from: number; to: number };
      anchorPrice: number;
    } | null = null;

    const onMouseDownCapture = (e: MouseEvent) => {
      if (crosshairEnabledRef.current) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        paneVertDrag = null;
        desktopAxisDrag = null;
        desktopPriceDragActive = false;
        const rect = el.getBoundingClientRect();
        const anchor = crosshairAnchorRef.current ?? {
          x: Math.max(1, rect.width - 88) * 0.5,
          y: rect.height * 0.5,
        };
        crosshairMouseDrag = {
          pointerX: e.clientX,
          pointerY: e.clientY,
          anchorX: rect.left + anchor.x,
          anchorY: rect.top + anchor.y,
        };
        return;
      }
      if (e.button !== 0) return;
      const hit = hitTestChartZone(e.clientX, e.clientY);

      if (hit.inPriceAxis) {
        desktopPriceDragActive = true;
        paneVertDrag = null;
        const activeScale =
          chart.panes()[hit.paneIndex]?.priceScale('right') ?? chart.priceScale('right');
        const startRange = activeScale?.getVisibleRange() ?? null;
        if (
          startRange &&
          Number.isFinite(startRange.from) &&
          Number.isFinite(startRange.to) &&
          startRange.to > startRange.from
        ) {
          // Kuasai gesture ini (cegah drag sumbu bawaan library) agar controller
          // stretch/flatten kita yang mengatur skala – simetris dari tengah view.
          e.preventDefault();
          e.stopPropagation();
          const range = { from: startRange.from, to: startRange.to };
          desktopAxisDrag = {
            paneIndex: hit.paneIndex,
            startY: hit.localY,
            axisHeight: Math.max(120, hit.axisH),
            startRange: range,
            anchorPrice: centerAnchor(range),
          };
        }
        return;
      }

      if (hit.inPanePlot) {
        const activeScale = chart.panes()[hit.paneIndex]?.priceScale('right');
        const startRange = activeScale?.getVisibleRange() ?? null;
        paneVertDrag = {
          kind: 'mouse',
          paneIndex: hit.paneIndex,
          startX: hit.localX,
          startY: hit.localY,
          startTimeMs: Date.now(),
          axisInnerHeight: Math.max(80, hit.axisH * 0.94),
          startRange:
            startRange &&
            Number.isFinite(startRange.from) &&
            Number.isFinite(startRange.to) &&
            startRange.to > startRange.from
              ? { from: startRange.from, to: startRange.to }
              : null,
          unlocked: false,
        };
      }
    };

    const applyPaneVertDrag = (localX: number, localY: number) => {
      if (!paneVertDrag?.startRange) return;
      const dx = localX - paneVertDrag.startX;
      const dy = localY - paneVertDrag.startY;

      if (!paneVertDrag.unlocked) {
        if (
          paneVertDrag.kind === 'touch' &&
          Date.now() - paneVertDrag.startTimeMs > 280 &&
          Math.abs(dy) < 6
        ) {
          paneVertDrag = null;
          return;
        }
        // Keep horizontal chart panning native; claim the gesture after clear vertical intent.
        if (Math.abs(dy) < 4 || Math.hypot(dx, dy) < 7) return;

        paneVertDrag.unlocked = true;
        const activeScale = chart.panes()[paneVertDrag.paneIndex]?.priceScale('right');
        activeScale?.setAutoScale(false);
      }

      const activeScale = chart.panes()[paneVertDrag.paneIndex]?.priceScale('right');
      if (!activeScale) return;
      // Vertical pan is intentionally unbounded and independent of data edges.
      const panned = computeVerticalPanRange(
        paneVertDrag.startRange,
        dy,
        paneVertDrag.axisInnerHeight
      );
      if (!panned) return;
      activeScale.setVisibleRange(panned);
      scheduleCountdownSync();
    };

    const onWindowMouseMove = (e: MouseEvent) => {
      if (crosshairEnabledRef.current && crosshairMouseDrag) {
        moveCrosshairToPoint(
          crosshairMouseDrag.anchorX + (e.clientX - crosshairMouseDrag.pointerX),
          crosshairMouseDrag.anchorY + (e.clientY - crosshairMouseDrag.pointerY)
        );
        return;
      }
      if (crosshairEnabledRef.current) return;
      const rect = el.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      if (desktopPriceDragActive) {
        scheduleCountdownSync();
      }
      if (desktopAxisDrag) {
        const dy = desktopAxisDrag.startY - localY; // positif = geser ke atas
        const result = computeAxisStretchRange(
          desktopAxisDrag.startRange,
          desktopAxisDrag.anchorPrice,
          dy,
          desktopAxisDrag.axisHeight
        );
        if (result) {
          const activeScale = chart.panes()[desktopAxisDrag.paneIndex]?.priceScale('right');
          if (activeScale) {
            activeScale.setAutoScale(false);
            activeScale.setVisibleRange(result.range);
            scheduleCountdownSync();
          }
        }
        return;
      }
      if (paneVertDrag && paneVertDrag.kind === 'mouse') {
        applyPaneVertDrag(localX, localY);
      }
    };

    const onWindowMouseUp = () => {
      crosshairMouseDrag = null;
      if (desktopPriceDragActive) {
        desktopPriceDragActive = false;
        scheduleCountdownSync();
      }
      if (desktopAxisDrag) {
        desktopAxisDrag = null;
        scheduleCountdownSync();
      }
      if (paneVertDrag && paneVertDrag.kind === 'mouse') {
        paneVertDrag = null;
      }
    };

    // In pinned-crosshair mode, hovering alone must not relocate the reticle.
    // Window capture still receives drag motion first and translates the stored
    // crosshair by pointer delta; these chart-level capture handlers then block
    // Lightweight Charts' native hover-to-pointer snapping.
    const blockNativeCrosshairHover = (e: Event) => {
      if (!crosshairEnabledRef.current) return;
      e.preventDefault();
      e.stopPropagation();
    };

    const onDblClickAxis = (e: MouseEvent) => {
      if (crosshairEnabledRef.current) return;
      const hit = hitTestChartZone(e.clientX, e.clientY);
      if (!hit.inPriceAxis) return;
      // Reset langsung: kembalikan auto-scale pane yang diklik.
      const activeScale = chart.panes()[hit.paneIndex]?.priceScale('right');
      activeScale?.applyOptions({ autoScale: true });
      scheduleCountdownSync();
    };

    // Roda mouse di atas sumbu harga: scroll ke atas = chart ditarik lonjong,
    // ke bawah = dijepit gepeng – simetris dari tengah view (tetap di posisi).
    const onWheelCapture = (e: WheelEvent) => {
      if (crosshairEnabledRef.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const hit = hitTestChartZone(e.clientX, e.clientY);
      if (!hit.inPriceAxis) return;
      const activeScale = chart.panes()[hit.paneIndex]?.priceScale('right');
      const range = activeScale?.getVisibleRange() ?? null;
      if (
        !range ||
        !Number.isFinite(range.from) ||
        !Number.isFinite(range.to) ||
        range.to <= range.from
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const anchorPrice = centerAnchor({ from: range.from, to: range.to });
      const result = computeAxisWheelRange({ from: range.from, to: range.to }, anchorPrice, e.deltaY);
      if (!result) return;
      activeScale.setAutoScale(false);
      activeScale.setVisibleRange(result.range);
      scheduleCountdownSync();
    };

    let touchPriceDrag: {
      touchId: number;
      paneIndex: number;
      startY: number;
      axisHeight: number;
      startRange: { from: number; to: number };
      moved: boolean;
    } | null = null;
    let lastPriceAxisTapTime = 0;
    let lastPriceAxisTapY = 0;
    let lastPriceAxisTapPaneIndex = -1;

    const onTouchStartCapture = (e: TouchEvent) => {
      if (crosshairEnabledRef.current) {
        paneVertDrag = null;
        touchPriceDrag = null;
        e.preventDefault();
        e.stopPropagation();
        if (e.touches.length !== 1) {
          crosshairTouchId = null;
          return;
        }
        const touch = e.touches[0];
        crosshairTouchId = touch.identifier;
        const rect = el.getBoundingClientRect();
        const anchor = crosshairAnchorRef.current ?? {
          x: Math.max(1, rect.width - 88) * 0.5,
          y: rect.height * 0.5,
        };
        crosshairTouchDrag = {
          pointerX: touch.clientX,
          pointerY: touch.clientY,
          anchorX: rect.left + anchor.x,
          anchorY: rect.top + anchor.y,
        };
        return;
      }
      if (e.touches.length !== 1) {
        touchPriceDrag = null;
        paneVertDrag = null;
        return;
      }
      const touch = e.touches[0];
      const hit = hitTestChartZone(touch.clientX, touch.clientY);
      if (hit.inPriceAxis) {
        paneVertDrag = null;
        const activeScale = chart.panes()[hit.paneIndex]?.priceScale('right');
        const startRange = activeScale?.getVisibleRange() ?? null;
        if (
          !startRange ||
          !Number.isFinite(startRange.from) ||
          !Number.isFinite(startRange.to) ||
          startRange.to <= startRange.from
        ) {
          return;
        }

        e.preventDefault();
        e.stopPropagation();
        touchPriceDrag = {
          touchId: touch.identifier,
          paneIndex: hit.paneIndex,
          startY: hit.localY,
          axisHeight: Math.max(120, hit.axisH),
          startRange: { from: startRange.from, to: startRange.to },
          moved: false,
        };
        return;
      }

      if (hit.inPanePlot) {
        const activeScale = chart.panes()[hit.paneIndex]?.priceScale('right');
        const startRange = activeScale?.getVisibleRange() ?? null;
        paneVertDrag = {
          kind: 'touch',
          paneIndex: hit.paneIndex,
          touchId: touch.identifier,
          startX: hit.localX,
          startY: hit.localY,
          startTimeMs: Date.now(),
          axisInnerHeight: Math.max(80, hit.axisH * 0.94),
          startRange:
            startRange &&
            Number.isFinite(startRange.from) &&
            Number.isFinite(startRange.to) &&
            startRange.to > startRange.from
              ? { from: startRange.from, to: startRange.to }
              : null,
          unlocked: false,
        };
      }
    };

    const findTouchById = (list: TouchList, id?: number): Touch | null => {
      if (id === undefined || id === null) return null;
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].identifier === id) return list[i];
      }
      return null;
    };

    const onTouchMoveCapture = (e: TouchEvent) => {
      if (crosshairEnabledRef.current) {
        e.preventDefault();
        e.stopPropagation();
        if (crosshairTouchId === null) return;
        const matched = findTouchById(e.touches, crosshairTouchId);
        if (!matched) return;
        if (crosshairTouchDrag) {
          moveCrosshairToPoint(
            crosshairTouchDrag.anchorX + (matched.clientX - crosshairTouchDrag.pointerX),
            crosshairTouchDrag.anchorY + (matched.clientY - crosshairTouchDrag.pointerY)
          );
        }
        return;
      }
      if (touchPriceDrag) {
        const matched = findTouchById(e.touches, touchPriceDrag.touchId);
        if (!matched) return;

        e.preventDefault();
        e.stopPropagation();
        const rect = el.getBoundingClientRect();
        const localY = matched.clientY - rect.top;
        if (!touchPriceDrag.moved && Math.abs(localY - touchPriceDrag.startY) >= 3) {
          touchPriceDrag.moved = true;
        }
        if (!touchPriceDrag.moved) return;

        const dy = touchPriceDrag.startY - localY;
        const stretch = computeAxisStretchRange(
          touchPriceDrag.startRange,
          centerAnchor(touchPriceDrag.startRange),
          dy,
          touchPriceDrag.axisHeight
        );
        const activeScale = chart.panes()[touchPriceDrag.paneIndex]?.priceScale('right');
        if (stretch && activeScale) {
          activeScale.setAutoScale(false);
          activeScale.setVisibleRange(stretch.range);
          syncCountdownPosRef.current();
        }
        return;
      }

      if (paneVertDrag && paneVertDrag.kind === 'touch') {
        const matched = findTouchById(e.touches, paneVertDrag.touchId);
        if (!matched) return;
        const rect = el.getBoundingClientRect();
        applyPaneVertDrag(matched.clientX - rect.left, matched.clientY - rect.top);
        if (paneVertDrag?.unlocked) e.preventDefault();
      }
    };

    const onTouchEndCapture = (e: TouchEvent) => {
      if (crosshairEnabledRef.current) {
        e.preventDefault();
        e.stopPropagation();
        if (crosshairTouchId !== null) {
          const endedCrosshair = findTouchById(e.changedTouches, crosshairTouchId);
          if (endedCrosshair || e.touches.length === 0) {
            crosshairTouchId = null;
            crosshairTouchDrag = null;
          }
        }
        return;
      }
      if (crosshairTouchId !== null) {
        const endedCrosshair = findTouchById(e.changedTouches, crosshairTouchId);
        if (endedCrosshair || e.touches.length === 0) crosshairTouchId = null;
      }
      if (paneVertDrag && paneVertDrag.kind === 'touch') {
        const endedPane = findTouchById(e.changedTouches, paneVertDrag.touchId);
        if (endedPane || e.touches.length === 0) paneVertDrag = null;
      }

      if (!touchPriceDrag) return;
      const ended = findTouchById(e.changedTouches, touchPriceDrag.touchId);
      if (!ended && e.touches.length > 0) return;

      e.stopPropagation();
      if (!touchPriceDrag.moved) {
        const now = Date.now();
        if (
          now - lastPriceAxisTapTime < 320 &&
          lastPriceAxisTapPaneIndex === touchPriceDrag.paneIndex &&
          Math.abs(touchPriceDrag.startY - lastPriceAxisTapY) < 32
        ) {
          const activeScale = chart.panes()[touchPriceDrag.paneIndex]?.priceScale('right');
          activeScale?.applyOptions({
            autoScale: true,
            ...(touchPriceDrag.paneIndex === 0
              ? { scaleMargins: { top: AUTO_FIT_VERTICAL_SCALE_MARGIN, bottom: AUTO_FIT_VERTICAL_SCALE_MARGIN } }
              : {}),
          });
          lastPriceAxisTapTime = 0;
          lastPriceAxisTapPaneIndex = -1;
          scheduleCountdownSync();
        } else {
          lastPriceAxisTapTime = now;
          lastPriceAxisTapY = touchPriceDrag.startY;
          lastPriceAxisTapPaneIndex = touchPriceDrag.paneIndex;
        }
      }
      touchPriceDrag = null;
    };

    el.addEventListener('mousedown', onMouseDownCapture, { capture: true });
    el.addEventListener('mousemove', blockNativeCrosshairHover, { capture: true });
    el.addEventListener('pointermove', blockNativeCrosshairHover, { capture: true });
    el.addEventListener('dblclick', onDblClickAxis, { capture: true });
    el.addEventListener('wheel', onWheelCapture, { capture: true, passive: false });
    window.addEventListener('mousemove', onWindowMouseMove, { capture: true, passive: true });
    window.addEventListener('mouseup', onWindowMouseUp, { capture: true, passive: true });
    el.addEventListener('touchstart', onTouchStartCapture, { capture: true, passive: false });
    el.addEventListener('touchmove', onTouchMoveCapture, { capture: true, passive: false });
    el.addEventListener('touchend', onTouchEndCapture, { capture: true, passive: false });
    el.addEventListener('touchcancel', onTouchEndCapture, { capture: true, passive: false });

    openOrdersPrimitiveRef.current = openOrdersPrimitive;
    volumeProfilePrimitiveRef.current = volumeProfilePrimitive;

    return () => {
      clearInterval(countdownTimer);
      unsubscribeTimeSync();
      clearTimeout(initPostPaintTimer);
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      if (layoutReportRaf !== null) cancelAnimationFrame(layoutReportRaf);
      reportPrimaryPaneHeightRef.current = () => {};
      if (desktopSyncRaf !== null) cancelAnimationFrame(desktopSyncRaf);
      el.removeEventListener('mousedown', onMouseDownCapture, { capture: true });
      el.removeEventListener('mousemove', blockNativeCrosshairHover, { capture: true });
      el.removeEventListener('pointermove', blockNativeCrosshairHover, { capture: true });
      el.removeEventListener('dblclick', onDblClickAxis, { capture: true });
      el.removeEventListener('wheel', onWheelCapture, { capture: true });
      window.removeEventListener('mousemove', onWindowMouseMove, { capture: true });
      window.removeEventListener('mouseup', onWindowMouseUp, { capture: true });
      el.removeEventListener('touchstart', onTouchStartCapture, { capture: true });
      el.removeEventListener('touchmove', onTouchMoveCapture, { capture: true });
      el.removeEventListener('touchend', onTouchEndCapture, { capture: true });
      el.removeEventListener('touchcancel', onTouchEndCapture, { capture: true });
      chart.unsubscribeCrosshairMove(rememberCrosshairAnchor);
      resizeObserver?.disconnect();
      paneSurfaceObserver?.disconnect();
      chartDomObserver?.disconnect();
      timeframeBarObserver?.disconnect();
      window.removeEventListener('pageshow', syncChartSize);
      window.removeEventListener('resize', syncChartSize);
      document.removeEventListener('visibilitychange', handleVisibilityOrPageShow);
      if (candleSeries && smcPrimitiveRef.current) {
        try {
          candleSeries.detachPrimitive(smcPrimitiveRef.current);
        } catch {}
      }
      smcPrimitiveRef.current = null;
      lastSmcSyncRef.current = null;
      bbSmmaOverlayRef.current = null;

      if (vwapOverlayRef.current) {
        const oldVwap = vwapOverlayRef.current;
        try {
          oldVwap.bandsPrimitive.clearData();
          oldVwap.center.detachPrimitive(oldVwap.bandsPrimitive);
        } catch {}
      }
      vwapOverlayRef.current = null;

      if (squeezePaneOverlayRef.current) {
        const oldSqz = squeezePaneOverlayRef.current;
        try {
          oldSqz.panePrimitive.clearData();
          oldSqz.momentumCandles.detachPrimitive(oldSqz.panePrimitive);
        } catch {}
      }
      squeezePaneOverlayRef.current = null;
      if (stochPaneOverlayRef.current) {
        const oldStoch = stochPaneOverlayRef.current;
        try { oldStoch.kLine.detachPrimitive(oldStoch.zoneFill); } catch {}
        for (const line of oldStoch.levelLines.values()) {
          try { oldStoch.kLine.removePriceLine(line); } catch {}
        }
      }
      stochPaneOverlayRef.current = null;

      for (const entry of quantOverlayRefsRef.current.values()) {
        if (entry.fill && entry.fillHostKey === '__candle__' && candleSeries) {
          try { candleSeries.detachPrimitive(entry.fill); } catch {}
        }
        for (const series of entry.series.values()) {
          try {
            chart.removeSeries(series);
          } catch {}
        }
        if (candleSeries) {
          for (const line of entry.priceLines) {
            try {
              candleSeries.removePriceLine(line);
            } catch {}
          }
        }
      }
      quantOverlayRefsRef.current.clear();
      for (const entry of quantPaneRefsRef.current.values()) {
        for (const line of entry.levelLines.values()) {
          try {
            entry.levelOwner?.removePriceLine(line);
          } catch {}
        }
        for (const series of entry.lines.values()) {
          try {
            chart.removeSeries(series);
          } catch {}
        }
        if (entry.hist) {
          try {
            chart.removeSeries(entry.hist);
          } catch {}
        }
      }
      quantPaneRefsRef.current.clear();

      const priceLinesMap = activePriceLinesRef.current;
      if (candleSeries) {
        for (const line of priceLinesMap.values()) {
          try {
            candleSeries.removePriceLine(line);
          } catch {}
        }
      }
      priceLinesMap.clear();
      // Cleanup: remove the primitive before removing the chart.
      if (candleSeries && volumeProfilePrimitiveRef.current) {
        try {
          candleSeries.detachPrimitive(volumeProfilePrimitiveRef.current);
        } catch {}
      }
      volumeProfilePrimitiveRef.current = null;
      if (candleSeries && trmArrayPrimitiveRef.current) {
        try { trmArrayPrimitiveRef.current.clearData(); candleSeries.detachPrimitive(trmArrayPrimitiveRef.current); } catch {}
      }
      trmArrayPrimitiveRef.current = null;
      // New chart instance on the next mount must re-apply pane stretch factors.
      lastPanelLayoutSigRef.current = '';
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      openOrdersPrimitiveRef.current = null;
    };
  }, [chartMountAttempt]);

  // Keep Volume Profile primitive synchronized with the active Indicator Library settings.
  useEffect(() => {
    if (!vpInst || !volumeProfile) {
      volumeProfilePrimitiveRef.current?.setData(null, { showProfile: false });
      return;
    }
    const p = vpInst.params;
    volumeProfilePrimitiveRef.current?.setData(volumeProfile, {
      showProfile: true,
      showHistogram: p.vpShowHistogram !== false,
      showLevels: p.vpShowLevels !== false,
      showPoc: p.vpShowPoc !== false,
      showNodes: p.vpShowNodes !== false,
      showLevelLabels: p.vpShowLevelLabels !== false,
      pocColor: typeof p.vpPocColor === 'string' ? p.vpPocColor : '#E8C67D',
      nodeColor: typeof p.vpNodeColor === 'string' ? p.vpNodeColor : '#84CFC3',
      histogramColor: typeof p.vpHistogramColor === 'string' ? p.vpHistogramColor : '#7EB6C4',
      // ketebalan garis POC/Node dan transparansi histogram dapat diatur.
      pocLineWidth: clampFpWidth(p.vpPocLineWidth, 2.4),
      nodeLineWidth: clampFpWidth(p.vpNodeLineWidth, 1.8),
      histogramOpacity: clampOpacity(p.vpHistogramOpacity, 0.42),
      profileWidthRatio: Number(p.vpProfileWidthRatio ?? 0.21),
      profileMaxWidthRatio: Number(p.vpProfileMaxWidthRatio ?? 0.38),
      profileMinWidth: Number(p.vpProfileMinWidth ?? 72),
      profileMaxWidth: Number(p.vpProfileMaxWidth ?? 126),
      rightPadding: Number(p.vpRightPadding ?? 4),
      panelOpacity: Number(p.vpPanelOpacity ?? 0.44),
      borderOpacity: Number(p.vpBorderOpacity ?? 0.26),
      labelFontSize: Number(p.vpLabelFontSize ?? 8.5),
    });
  }, [vpInst, volumeProfile]);

  // Volume Profile visibility changes only the overlay, never the chart viewport.

  // 1b. Render consolidated Open Orders (avg Entry BUY/SELL, total Lot, total PnL, TP, SL) and right-axis price tags
  // Price lines depend on orders/precision only; the live PnL tags re-render at
  // most ~2Hz (still instantaneous to the eye) instead of on every trade tick.
  const openOrdersDrawSigRef = useRef('');
  const lastOpenOrdersDrawAtRef = useRef(0);
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const openOrdersPrimitive = openOrdersPrimitiveRef.current;
    if (!candleSeries) return;
    const structureSig = `${openOrders ? openOrders.length : 0}|${symbol}|${market}|${pricePrecision}`;
    const drawNowMs = Date.now();
    const structureChanged = structureSig !== openOrdersDrawSigRef.current;
    if (!structureChanged && drawNowMs - lastOpenOrdersDrawAtRef.current < 500) return;
    openOrdersDrawSigRef.current = structureSig;
    lastOpenOrdersDrawAtRef.current = drawNowMs;

    const currentMap = activePriceLinesRef.current;
    const currentSymbolUpper = symbol.trim().toUpperCase();
    const relevantOrders =
      openOrders && openOrders.length > 0
        ? openOrders.filter(
            (o) =>
              o.status === 'open' &&
              o.symbol.trim().toUpperCase() === currentSymbolUpper &&
              o.market === market
          )
        : [];

    if (relevantOrders.length === 0 && currentMap.size === 0) {
      if (openOrdersPrimitive) {
        openOrdersPrimitive.setData([], currentPrice, pricePrecision);
      }
      return;
    }

    if (openOrdersPrimitive) {
      openOrdersPrimitive.setData(relevantOrders, currentPrice, pricePrecision);
    }

    const groups = aggregateOpenOrders(relevantOrders, currentPrice);
    const desiredKeys = new Set<string>();

    const upsertPriceLine = (
      lineKey: string,
      price: number,
      color: string,
      lineStyle: LineStyle
    ) => {
      if (!Number.isFinite(price) || price <= 0) return;
      desiredKeys.add(lineKey);
      const existing = currentMap.get(lineKey);
      if (existing) {
        existing.applyOptions({
          price,
          color,
          lineStyle,
          lineVisible: false,
          axisLabelVisible: true,
          title: '',
        });
      } else {
        const created = candleSeries.createPriceLine({
          price,
          color,
          lineWidth: 1,
          lineStyle,
          lineVisible: false,
          axisLabelVisible: true,
          title: '',
        });
        currentMap.set(lineKey, created);
      }
    };

    for (const group of groups) {
      const sideColor = group.side === 'LONG' ? '#22C58B' : '#E5484D';
      upsertPriceLine(
        `${group.groupKey}:entry`,
        group.avgEntryPrice,
        sideColor,
        LineStyle.Solid
      );

      for (const tp of group.takeProfitLevels) {
        upsertPriceLine(
          `${group.groupKey}:tp:${tp.price}`,
          tp.price,
          '#22C58B',
          LineStyle.Dashed
        );
      }

      for (const sl of group.stopLossLevels) {
        upsertPriceLine(
          `${group.groupKey}:sl:${sl.price}`,
          sl.price,
          '#E5484D',
          LineStyle.Dashed
        );
      }
    }

    for (const [lineKey, line] of currentMap.entries()) {
      if (!desiredKeys.has(lineKey)) {
        try {
          candleSeries.removePriceLine(line);
        } catch {}
        currentMap.delete(lineKey);
      }
    }
  }, [openOrders, currentPrice, symbol, market, pricePrecision]);

  // Crosshair toggle is applied in-place; switching it never rebuilds the chart.
  // chartMountAttempt is included so a retried chart receives the current preference.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const el = containerRef.current;
    if (el) el.style.touchAction = crosshairEnabled ? 'none' : '';
    if (!crosshairEnabled) {
      chart.clearCrosshairPosition();
      crosshairAnchorRef.current = null;
    }
    chart.applyOptions({
      crosshair: {
        mode: crosshairEnabled ? CrosshairMode.Normal : CrosshairMode.Hidden,
        vertLine: { visible: crosshairEnabled },
        horzLine: { visible: crosshairEnabled },
      },
      handleScroll: crosshairEnabled ? false : {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: crosshairEnabled ? false : {
        axisPressedMouseMove: { time: true, price: false },
        axisDoubleClickReset: { time: true, price: false },
        mouseWheel: true,
        pinch: true,
      },
    });
    let initialPositionRaf: number | null = null;
    if (crosshairEnabled && !crosshairAnchorRef.current) {
      // Defer the initial anchor until all effects in this commit have set data
      // on the candle series; coordinateToTime() is null on an empty chart.
      initialPositionRaf = requestAnimationFrame(() => {
        if (crosshairAnchorRef.current || !crosshairEnabledRef.current) return;
        const pane = chart.panes()[0];
        const series = (pane?.getSeries()[0] ?? candleSeriesRef.current) as ISeriesApi<any, Time> | null;
        const paneHeight = pane ? chart.paneSize(0).height : 0;
        const x = chart.timeScale().width() * 0.5;
        const y = Math.max(1, paneHeight * 0.5);
        const time = chart.timeScale().coordinateToTime(x);
        const price = series?.coordinateToPrice(y) ?? null;
        if (series && time !== null && price !== null && Number.isFinite(price)) {
          try {
            chart.setCrosshairPosition(price, time, series);
            crosshairAnchorRef.current = { x, y };
          } catch {}
        }
      });
    }
    return () => {
      if (initialPositionRaf !== null) cancelAnimationFrame(initialPositionRaf);
    };
  }, [crosshairEnabled, chartMountAttempt, safeCandles.length]);

  // 2. Update price format & time axis visibility when symbol/timeframe changes
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries) return;
    const minMove = tickSize > 0 ? tickSize : Math.pow(10, -pricePrecision);
    candleSeries.applyOptions({
      priceFormat: {
        type: 'price',
        precision: pricePrecision,
        minMove,
      },
    });

    if (bbSmmaOverlayRef.current) {
      const pf = { type: 'price' as const, precision: pricePrecision, minMove };
      const ov = bbSmmaOverlayRef.current;
      ov.bbUpper.applyOptions({ priceFormat: pf });
      ov.bbBasis.applyOptions({ priceFormat: pf });
      ov.bbLower.applyOptions({ priceFormat: pf });
      ov.smma21.applyOptions({ priceFormat: pf });
      ov.smma50.applyOptions({ priceFormat: pf });
      ov.smma100.applyOptions({ priceFormat: pf });
      ov.smma200.applyOptions({ priceFormat: pf });
    }

    if (vwapOverlayRef.current) {
      const pf = { type: 'price' as const, precision: pricePrecision, minMove };
      const ov = vwapOverlayRef.current;
      ov.center.applyOptions({ priceFormat: pf });
      ov.upper1.applyOptions({ priceFormat: pf });
      ov.lower1.applyOptions({ priceFormat: pf });
      ov.upper2.applyOptions({ priceFormat: pf });
      ov.lower2.applyOptions({ priceFormat: pf });
      ov.upper3.applyOptions({ priceFormat: pf });
      ov.lower3.applyOptions({ priceFormat: pf });
    }

    chart.timeScale().applyOptions({
      timeVisible: !DAILY_PLUS_TFS.has(timeframe),
      secondsVisible: timeframe === '1s',
    });
  }, [pricePrecision, tickSize, timeframe]);

  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;
    candleSeries.applyOptions({
      upColor: safeCandleColors.upColor,
      downColor: safeCandleColors.downColor,
      borderUpColor: safeCandleColors.borderUpColor,
      borderDownColor: safeCandleColors.borderDownColor,
      wickUpColor: safeCandleColors.wickUpColor,
      wickDownColor: safeCandleColors.wickDownColor,
    });
  }, [safeCandleColors]);

  // 3. Push candle data & active overlays while strictly preserving user's zoom & scroll position
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries) return;

    const expectedCtxKey = `${symbol}:${market}:${timeframe}`;
    if (_candlesContextKey && _candlesContextKey !== expectedCtxKey && safeCandles.length > 0) {
      return;
    }

    const toCandlePoint = (c: Candle): CandlestickData<Time> => ({
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    });

    const prev = prevCandlesMetaRef.current;
    const firstTime = safeCandles.length > 0 ? safeCandles[0].time : null;
    const lastTime = safeCandles.length > 0 ? safeCandles[safeCandles.length - 1].time : null;
    const firstOpen = safeCandles.length > 0 ? safeCandles[0].open : null;
    const penultimateClose =
      safeCandles.length > 1 ? safeCandles[safeCandles.length - 2].close : null;

    const contextChanged =
      prev.symbol !== symbol ||
      prev.market !== market ||
      prev.timeframe !== timeframe ||
      (prev.length === 0 && safeCandles.length > 0);

    const buildAscendingCandles = (list: Candle[]) => {
      const pts: CandlestickData<Time>[] = [];
      let prevT = -Infinity;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const t = Number(c.time);
        if (
          !Number.isFinite(t) ||
          !Number.isFinite(c.open) ||
          !Number.isFinite(c.high) ||
          !Number.isFinite(c.low) ||
          !Number.isFinite(c.close)
        ) {
          continue;
        }
        const pt = toCandlePoint(c);
        if (t > prevT) {
          pts.push(pt);
          prevT = t;
        } else if (t === prevT && pts.length > 0) {
          pts[pts.length - 1] = pt;
        }
      }
      return pts;
    };

    const isSingleTickUpdate =
      !contextChanged &&
      prev.seriesLastTime !== null &&
      safeCandles.length > 0 &&
      safeCandles.length === prev.length &&
      firstTime === prev.firstTime &&
      lastTime !== null &&
      Number(lastTime) >= prev.seriesLastTime &&
      firstOpen === prev.firstOpen &&
      penultimateClose === prev.penultimateClose;

    const isSingleBarAppend =
      !contextChanged &&
      prev.seriesLastTime !== null &&
      safeCandles.length === prev.length + 1 &&
      safeCandles.length >= 2 &&
      firstTime === prev.firstTime &&
      firstOpen === prev.firstOpen &&
      prev.lastTime !== null &&
      safeCandles[safeCandles.length - 2].time === prev.lastTime &&
      Number(safeCandles[safeCandles.length - 2].time) >= prev.seriesLastTime &&
      Number(safeCandles[safeCandles.length - 1].time) > Number(safeCandles[safeCandles.length - 2].time);

    const isHistoryPrepend =
      !contextChanged &&
      safeCandles.length > prev.length &&
      prev.firstTime !== null &&
      firstTime !== null &&
      firstTime < prev.firstTime;

    let committedSeriesLastTime: number | null =
      lastTime !== null ? Number(lastTime) : null;

    let usedIncrementalUpdate = false;
    if (isSingleTickUpdate) {
      const last = safeCandles[safeCandles.length - 1];
      try {
        candleSeries.update(toCandlePoint(last));
        setChartRuntimeError(null);
        committedSeriesLastTime = Number(last.time);
        usedIncrementalUpdate = true;
      } catch {
        usedIncrementalUpdate = false;
      }
    } else if (isSingleBarAppend) {
      const closedPrev = safeCandles[safeCandles.length - 2];
      const nextLive = safeCandles[safeCandles.length - 1];
      try {
        candleSeries.update(toCandlePoint(closedPrev));
        candleSeries.update(toCandlePoint(nextLive));
        setChartRuntimeError(null);
        committedSeriesLastTime = Number(nextLive.time);
        usedIncrementalUpdate = true;
      } catch {
        usedIncrementalUpdate = false;
      }
    }

    if (!usedIncrementalUpdate) {
      const prevLogicalRange = hasInitializedRangeRef.current
        ? chart.timeScale().getVisibleLogicalRange()
        : null;

      const candlePoints = buildAscendingCandles(safeCandles);
      try {
        candleSeries.setData(candlePoints);
        setChartRuntimeError(null);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'Data candle tidak dapat dirender.';
        setChartRuntimeError(message);
        console.error('[TerminalChart:setData]', cause);
        return;
      }
      committedSeriesLastTime =
        candlePoints.length > 0 ? Number(candlePoints[candlePoints.length - 1].time) : null;

      if (isHistoryPrepend && prevLogicalRange) {
        let addedCount = safeCandles.length - prev.length;
        if (prev.firstTime !== null) {
          let prepended = 0;
          while (
            prepended < safeCandles.length &&
            Number(safeCandles[prepended].time) < prev.firstTime
          ) {
            prepended += 1;
          }
          if (prepended > 0) addedCount = prepended;
        }
        if (addedCount > 0) {
          // Preserve the same visual candles after prepending older history.
          chart.timeScale().setVisibleLogicalRange({
            from: (prevLogicalRange.from + addedCount) as Logical,
            to: (prevLogicalRange.to + addedCount) as Logical,
          });
        }
      } else if (safeCandles.length > 0) {
        if (!hasInitializedRangeRef.current || contextChanged) {
          applyAutoFitViewport(chart, safeCandles.length);
        } else if (prevLogicalRange) {
          // Full data replacement preserves the exact viewport selected by the user.
          chart.timeScale().setVisibleLogicalRange(prevLogicalRange);
        }
      }
    }

    const latestCandle = safeCandles.length > 0 ? safeCandles[safeCandles.length - 1] : null;
    lastCandleRef.current = latestCandle
      ? {
          time: Number(latestCandle.time),
          close: latestCandle.close,
          closeTimeMs: latestCandle.closeTimeMs,
        }
      : null;
    if (countdownTextRef.current && latestCandle) {
      const remSec = getCandleRemainingSeconds(
        timeframe,
        getSyncedBinanceNowMs(),
        latestCandle.closeTimeMs
      );
      const formatted = formatCandleCountdown(remSec, timeframe);
      if (formatted !== lastCountdownTextRef.current) {
        lastCountdownTextRef.current = formatted;
        countdownTextRef.current.textContent = formatted;
      }
    }
    requestAnimationFrame(() => syncCountdownPosRef.current());

    prevCandlesMetaRef.current = {
      symbol,
      market,
      timeframe,
      firstTime,
      lastTime,
      seriesLastTime: committedSeriesLastTime,
      firstOpen,
      penultimateClose,
      length: safeCandles.length,
    };

    // Squeeze Momentum + Bollinger Bands + 4 Smoothed Moving Averages overlay sync
    const minMove = tickSize > 0 ? tickSize : Math.pow(10, -pricePrecision);
    const curCandleLen = safeCandles.length;
    const curLastTime = curCandleLen > 0 ? Number(safeCandles[curCandleLen - 1].time) : null;

    // 1. BOLLINGER BANDS + 4 SMMA (Pane 0 Overlay)
    if (!bbSmmaInst || !bbSmmaOutput) {
      if (bbSmmaOverlayRef.current) {
        const ov = bbSmmaOverlayRef.current;
        chart.removeSeries(ov.bbUpper);
        chart.removeSeries(ov.bbBasis);
        chart.removeSeries(ov.bbLower);
        chart.removeSeries(ov.smma21);
        chart.removeSeries(ov.smma50);
        chart.removeSeries(ov.smma100);
        chart.removeSeries(ov.smma200);
        bbSmmaOverlayRef.current = null;
      }
    } else {
      let ov = bbSmmaOverlayRef.current;
      if (!ov) {
        const pf = { type: 'price' as const, precision: pricePrecision, minMove };
        const makeOverlayLine = (color: string, lineWidth: LineWidth) =>
          chart.addSeries(LineSeries, {
            color,
            lineWidth,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            priceFormat: pf,
          });

        ov = {
          bbUpper: makeOverlayLine('#2196F3', 1),
          bbBasis: makeOverlayLine('#FF9800', 1),
          bbLower: makeOverlayLine('#2196F3', 1),
          smma21: makeOverlayLine('#FFEB3B', 2),
          smma50: makeOverlayLine('#2196F3', 2),
          smma100: makeOverlayLine('#FF9800', 2),
          smma200: makeOverlayLine('#FF5252', 2),
          lastTime: null,
          length: 0,
          paramsSig: '',
          visualSig: '',
        };
        bbSmmaOverlayRef.current = ov;
      }

      const p = bbSmmaInst.params;
      const clampLw = (v: unknown, fallback: number): LineWidth =>
        Math.max(1, Math.min(5, Math.round(Number(v ?? fallback)))) as LineWidth;

      const showBB = Boolean(p.showBB ?? true);
      const showBBUpper = showBB && Boolean(p.showBBUpper ?? true);
      const showBBBasis = showBB && Boolean(p.showBBBasis ?? true);
      const showBBLower = showBB && Boolean(p.showBBLower ?? true);
      const bbLw = clampLw(p.bbLineWidth, 1);
      const bbUpperWidth = clampLw(p.bbUpperWidth, bbLw);
      const bbBasisWidth = clampLw(p.bbBasisWidth, bbLw);
      const bbLowerWidth = clampLw(p.bbLowerWidth, bbLw);
      const bbUpperColor = String(p.bbUpperColor ?? '#2196F3');
      const bbBasisColor = String(p.bbBasisColor ?? '#FF9800');
      const bbLowerColor = String(p.bbLowerColor ?? '#2196F3');
      const smma21Color = String(p.smma21Color ?? '#FFEB3B');
      const smma21Width = clampLw(p.smma21Width, 2);
      const showSMMA21 = Boolean(p.showSMMA21 ?? true);
      const smma50Color = String(p.smma50Color ?? '#2196F3');
      const smma50Width = clampLw(p.smma50Width, 2);
      const showSMMA50 = Boolean(p.showSMMA50 ?? true);
      const smma100Color = String(p.smma100Color ?? '#FF9800');
      const smma100Width = clampLw(p.smma100Width, 2);
      const showSMMA100 = Boolean(p.showSMMA100 ?? true);
      const smma200Color = String(p.smma200Color ?? '#FF5252');
      const smma200Width = clampLw(p.smma200Width, 2);
      const showSMMA200 = Boolean(p.showSMMA200 ?? true);

      const visualSig = [
        showBB,
        showBBUpper,
        showBBBasis,
        showBBLower,
        bbLw,
        bbUpperWidth,
        bbBasisWidth,
        bbLowerWidth,
        bbUpperColor,
        bbBasisColor,
        bbLowerColor,
        smma21Color,
        smma21Width,
        showSMMA21,
        smma50Color,
        smma50Width,
        showSMMA50,
        smma100Color,
        smma100Width,
        showSMMA100,
        smma200Color,
        smma200Width,
        showSMMA200,
      ].join('|');

      if (ov.visualSig !== visualSig) {
        ov.bbUpper.applyOptions({
          color: bbUpperColor,
          lineWidth: bbUpperWidth,
          visible: showBBUpper,
        });
        ov.bbBasis.applyOptions({
          color: bbBasisColor,
          lineWidth: bbBasisWidth,
          visible: showBBBasis,
        });
        ov.bbLower.applyOptions({
          color: bbLowerColor,
          lineWidth: bbLowerWidth,
          visible: showBBLower,
        });
        ov.smma21.applyOptions({
          color: smma21Color,
          lineWidth: smma21Width,
          visible: showSMMA21,
        });
        ov.smma50.applyOptions({
          color: smma50Color,
          lineWidth: smma50Width,
          visible: showSMMA50,
        });
        ov.smma100.applyOptions({
          color: smma100Color,
          lineWidth: smma100Width,
          visible: showSMMA100,
        });
        ov.smma200.applyOptions({
          color: smma200Color,
          lineWidth: smma200Width,
          visible: showSMMA200,
        });
        ov.visualSig = visualSig;
      }

      const paramsSig = [
        p.bbSource ?? 'close',
        p.bbLength ?? 20,
        p.bbMult ?? 2.0,
        p.smmaSource ?? 'close',
        p.smma21Length ?? 21,
        p.smma50Length ?? 50,
        p.smma100Length ?? 100,
        p.smma200Length ?? 200,
        showBB,
        showBBUpper,
        showBBBasis,
        showBBLower,
        bbLw,
        p.showSMMA21 ?? true,
        p.showSMMA50 ?? true,
        p.showSMMA100 ?? true,
        p.showSMMA200 ?? true,
      ].join('|');

      const isTickUpdate =
        !contextChanged &&
        ov.paramsSig === paramsSig &&
        ov.lastTime !== null &&
        curCandleLen === ov.length &&
        curLastTime !== null &&
        curLastTime >= ov.lastTime;
      const isBarAppend =
        !contextChanged &&
        ov.paramsSig === paramsSig &&
        ov.lastTime !== null &&
        curCandleLen === ov.length + 1 &&
        curLastTime !== null &&
        curLastTime > ov.lastTime;

      const syncLineSeries = (
        line: ISeriesApi<'Line', Time>,
        pts: Array<{ time: Time; value: number }>
      ) => {
        if ((isTickUpdate || isBarAppend) && pts.length > 0) {
          try {
            if (isBarAppend && pts.length >= 2) {
              line.update(pts[pts.length - 2]);
            }
            line.update(pts[pts.length - 1]);
            return;
          } catch {
            // Fall back to full setData when boundaries diverge
          }
        }
        line.setData(pts);
      };

      syncLineSeries(ov.bbUpper, bbSmmaOutput.bbUpperSeries);
      syncLineSeries(ov.bbBasis, bbSmmaOutput.bbBasisSeries);
      syncLineSeries(ov.bbLower, bbSmmaOutput.bbLowerSeries);
      syncLineSeries(ov.smma21, bbSmmaOutput.smma21Series);
      syncLineSeries(ov.smma50, bbSmmaOutput.smma50Series);
      syncLineSeries(ov.smma100, bbSmmaOutput.smma100Series);
      syncLineSeries(ov.smma200, bbSmmaOutput.smma200Series);

      ov.lastTime = curLastTime;
      ov.length = curCandleLen;
      ov.paramsSig = paramsSig;
    }

    // 1a. TRM ARRAY – indikator independen: engine & setelan milik trm_array sendiri.
    if (!trmArrayInst || !trmArrayOutput || !trmArraySettings?.enabled || !trmArrayPrimitiveRef.current) {
      trmArrayPrimitiveRef.current?.clearData();
    } else {
      const points: TrmArrayPoint[] = [];
      for (const point of trmArrayOutput.points) {
        if (!point.trmArray) continue;
        points.push({ time: point.time as UTCTimestamp, ...point.trmArray, tone: point.tone });
      }
      trmArrayPrimitiveRef.current.setData(points, {
        enabled: true,
        opacity: Math.max(0, Math.min(0.9, Number(trmArraySettings.opacity ?? 0.68))),
        showHighlights: trmArraySettings.showHighlights,
        highlightColor: trmArraySettings.highlightColor,
        highlightOpacity: trmArraySettings.highlightOpacity,
        showGlow: trmArraySettings.showGlow,
        colors: trmArrayOutput.colors,
      });
    }

    // 1b. VWAP (SESSION + 3 STANDARD DEVIATION BANDS OVERLAY ON PANE 0)
    if (!vwapInst || !vwapOutput) {
      if (vwapOverlayRef.current) {
        const ov = vwapOverlayRef.current;
        try {
          ov.bandsPrimitive.clearData();
          ov.center.detachPrimitive(ov.bandsPrimitive);
        } catch {}
        try { chart.removeSeries(ov.center); } catch {}
        try { chart.removeSeries(ov.upper1); } catch {}
        try { chart.removeSeries(ov.lower1); } catch {}
        try { chart.removeSeries(ov.upper2); } catch {}
        try { chart.removeSeries(ov.lower2); } catch {}
        try { chart.removeSeries(ov.upper3); } catch {}
        try { chart.removeSeries(ov.lower3); } catch {}
        vwapOverlayRef.current = null;
      }
    } else {
      const p = vwapInst.params;
      const clampVwapLw = (v: unknown, fallback: number): LineWidth =>
        Math.max(1, Math.min(4, Math.round(Number(v ?? fallback)))) as LineWidth;

      const showCenter = p.vwapShowCenter !== false;
      const showBand1 = Boolean(p.vwapShowBand1 ?? true);
      const showBand2 = Boolean(p.vwapShowBand2 ?? true);
      const showBand3 = Boolean(p.vwapShowBand3 ?? true);
      const showBand1Upper = showBand1 && p.vwapShowBand1Upper !== false;
      const showBand1Lower = showBand1 && p.vwapShowBand1Lower !== false;
      const showBand2Upper = showBand2 && p.vwapShowBand2Upper !== false;
      const showBand2Lower = showBand2 && p.vwapShowBand2Lower !== false;
      const showBand3Upper = showBand3 && p.vwapShowBand3Upper !== false;
      const showBand3Lower = showBand3 && p.vwapShowBand3Lower !== false;
      const showFill = Boolean(p.vwapShowFill ?? true);
      const showPriceLabels = Boolean(p.vwapShowPriceLabels ?? true);
      // transparansi arsiran pita VWAP dapat diatur.
      const vwapFillOpacityRaw = Number(p.vwapFillOpacity ?? 0.10);
      const vwapFillOpacity = Number.isFinite(vwapFillOpacityRaw)
        ? Math.max(0, Math.min(0.5, vwapFillOpacityRaw))
        : 0.10;
      const lw = clampVwapLw(p.vwapLineWidth, 1);
      const band1Lw = clampVwapLw(p.vwapBand1LineWidth, lw);
      const band2Lw = clampVwapLw(p.vwapBand2LineWidth, lw);
      const band3Lw = clampVwapLw(p.vwapBand3LineWidth, lw);
      const vwapColor = String(p.vwapColor ?? '#FFD166');
      const band1Color = String(p.vwapBand1Color ?? '#00E6B2');
      const band2Color = String(p.vwapBand2Color ?? '#8AF7E1');
      const band3Color = String(p.vwapBand3Color ?? '#FF527A');

      let ov = vwapOverlayRef.current;
      if (!ov) {
        const pf = { type: 'price' as const, precision: pricePrecision, minMove };
        const makeVwapLine = (color: string, visible: boolean, lineWidth: LineWidth) =>
          chart.addSeries(LineSeries, {
            color,
            lineWidth,
            visible,
            priceLineVisible: false,
            lastValueVisible: showPriceLabels && visible,
            crosshairMarkerVisible: false,
            priceFormat: pf,
          });

        const upper3 = makeVwapLine(band3Color, showBand3Upper, band3Lw);
        const lower3 = makeVwapLine(band3Color, showBand3Lower, band3Lw);
        const upper2 = makeVwapLine(band2Color, showBand2Upper, band2Lw);
        const lower2 = makeVwapLine(band2Color, showBand2Lower, band2Lw);
        const upper1 = makeVwapLine(band1Color, showBand1Upper, band1Lw);
        const lower1 = makeVwapLine(band1Color, showBand1Lower, band1Lw);
        const center = makeVwapLine(vwapColor, showCenter, lw);
        const bandsPrimitive = new VwapBandsPrimitive();
        center.attachPrimitive(bandsPrimitive);

        ov = {
          center,
          upper1,
          lower1,
          upper2,
          lower2,
          upper3,
          lower3,
          bandsPrimitive,
          lastTime: null,
          length: 0,
          paramsSig: '',
          visualSig: '',
        };
        vwapOverlayRef.current = ov;
      }

      const visualSig = [
        showCenter,
        showBand1,
        showBand1Upper,
        showBand1Lower,
        showBand2,
        showBand2Upper,
        showBand2Lower,
        showBand3,
        showBand3Upper,
        showBand3Lower,
        showPriceLabels,
        lw,
        band1Lw,
        band2Lw,
        band3Lw,
        vwapColor,
        band1Color,
        band2Color,
        band3Color,
      ].join('|');

      if (ov.visualSig !== visualSig) {
        ov.center.applyOptions({
          color: vwapColor,
          lineWidth: lw,
          visible: showCenter,
          lastValueVisible: showPriceLabels && showCenter,
        });
        ov.upper1.applyOptions({
          color: band1Color,
          lineWidth: band1Lw,
          visible: showBand1Upper,
          lastValueVisible: showPriceLabels && showBand1Upper,
        });
        ov.lower1.applyOptions({
          color: band1Color,
          lineWidth: band1Lw,
          visible: showBand1Lower,
          lastValueVisible: showPriceLabels && showBand1Lower,
        });
        ov.upper2.applyOptions({
          color: band2Color,
          lineWidth: band2Lw,
          visible: showBand2Upper,
          lastValueVisible: showPriceLabels && showBand2Upper,
        });
        ov.lower2.applyOptions({
          color: band2Color,
          lineWidth: band2Lw,
          visible: showBand2Lower,
          lastValueVisible: showPriceLabels && showBand2Lower,
        });
        ov.upper3.applyOptions({
          color: band3Color,
          lineWidth: band3Lw,
          visible: showBand3Upper,
          lastValueVisible: showPriceLabels && showBand3Upper,
        });
        ov.lower3.applyOptions({
          color: band3Color,
          lineWidth: band3Lw,
          visible: showBand3Lower,
          lastValueVisible: showPriceLabels && showBand3Lower,
        });
        ov.visualSig = visualSig;
      }

      const paramsSig = [
        p.vwapAnchor ?? 'session',
        p.vwapSource ?? 'hlc3',
        p.vwapMult1 ?? 1.0,
        p.vwapMult2 ?? 2.0,
        p.vwapMult3 ?? 3.0,
      ].join('|');

      const isTickUpdate =
        !contextChanged &&
        ov.paramsSig === paramsSig &&
        ov.lastTime !== null &&
        curCandleLen === ov.length &&
        curLastTime !== null &&
        curLastTime >= ov.lastTime;
      const isBarAppend =
        !contextChanged &&
        ov.paramsSig === paramsSig &&
        ov.lastTime !== null &&
        curCandleLen === ov.length + 1 &&
        curLastTime !== null &&
        curLastTime > ov.lastTime;

      const syncVwapLine = (
        line: ISeriesApi<'Line', Time>,
        pts: Array<{ time: Time; value: number }>
      ) => {
        if ((isTickUpdate || isBarAppend) && pts.length > 0) {
          try {
            if (isBarAppend && pts.length >= 2) {
              line.update(pts[pts.length - 2]);
            }
            line.update(pts[pts.length - 1]);
            return;
          } catch {}
        }
        line.setData(pts);
      };

      syncVwapLine(ov.center, vwapOutput.vwapSeries);
      syncVwapLine(ov.upper1, vwapOutput.upper1Series);
      syncVwapLine(ov.lower1, vwapOutput.lower1Series);
      syncVwapLine(ov.upper2, vwapOutput.upper2Series);
      syncVwapLine(ov.lower2, vwapOutput.lower2Series);
      syncVwapLine(ov.upper3, vwapOutput.upper3Series);
      syncVwapLine(ov.lower3, vwapOutput.lower3Series);

      ov.bandsPrimitive.setData(vwapOutput.points, {
        showFill,
        showBand1,
        showBand2,
        showBand3,
        band1Color,
        band2Color,
        band3Color,
        fillOpacity: vwapFillOpacity,
      });

      ov.lastTime = curLastTime;
      ov.length = curCandleLen;
      ov.paramsSig = paramsSig;
    }

    // 1b. QUANT OVERLAYS (generic line overlays on the main pane)
    {
      const desired = new Set<string>();
      for (const inst of quantInsts) {
        const bundle = quantOverlayOutputs.get(inst.instanceId);
        if (!bundle) continue;
        desired.add(inst.instanceId);
        const rawSpecs = quantOverlayLineSpecs(bundle.id, inst.params);
        const specs = filterVisibleQuantLines(rawSpecs, inst.params);
        const overlayOpacityRaw = Number(inst.params.seriesOpacity ?? 1);
        const overlayOpacity = Number.isFinite(overlayOpacityRaw) ? Math.max(0.05, Math.min(1, overlayOpacityRaw)) : 1;
        const showOverlayValueLabels = Boolean(inst.params.showValueLabels);
        const paramsSig = JSON.stringify([bundle.id, inst.params, Object.keys(specs)]);
        let entry = quantOverlayRefsRef.current.get(inst.instanceId);
        if (!entry) {
          entry = { series: new Map(), priceLines: [], paneIndex: 0, paramsSig: '', fill: null, fillHostKey: null };
          quantOverlayRefsRef.current.set(inst.instanceId, entry);
        }
        if (entry.paramsSig !== paramsSig) {
          for (const [key, series] of entry.series) {
            if (!specs[key]) {
              try {
                chart.removeSeries(series);
              } catch {}
              entry.series.delete(key);
              if (entry.fillHostKey === key) {
                entry.fill = null;
                entry.fillHostKey = null;
              }
            }
          }
          for (const [key, style] of Object.entries(specs)) {
            const existing = entry.series.get(key);
            if (existing) {
              existing.applyOptions({
                color: hexToRgba(style.color, overlayOpacity),
                lineWidth: style.width as LineWidth,
                lineType: style.steps ? LineType.WithSteps : LineType.Simple,
                pointMarkersVisible: Boolean(style.pointMarkers),
                lastValueVisible: showOverlayValueLabels,
              });
            } else {
              const created = chart.addSeries(LineSeries, {
                color: hexToRgba(style.color, overlayOpacity),
                lineWidth: style.width as LineWidth,
                lineType: style.steps ? LineType.WithSteps : LineType.Simple,
                pointMarkersVisible: Boolean(style.pointMarkers),
                priceLineVisible: false,
                lastValueVisible: showOverlayValueLabels,
                crosshairMarkerVisible: false,
              });
              entry.series.set(key, created);
            }
          }
          entry.paramsSig = paramsSig;
        }
        for (const [key, series] of entry.series) {
          const pts = bundle.out.lines[key] ?? [];
          series.setData(pts as Array<{ time: Time; value: number }>);
        }
        // isi zona antar dua garis overlay (alpha & warna dari parameter).
        const bandSpec = quantOverlayBandSpec(bundle.id, inst.params);
        if (bandSpec && candleSeriesRef.current) {
          // Fill is an independent visual layer: it remains visible even when
          // the user hides every boundary line. In that case, host it on candles.
          const hostKey = entry.series.has(bandSpec.upperKey)
            ? bandSpec.upperKey
            : entry.series.keys().next().value ?? '__candle__';
          if (!entry.fill || entry.fillHostKey !== hostKey) {
            if (entry.fill) {
              try { entry.fill.clearData(); } catch {}
              const previousHost = entry.fillHostKey === '__candle__'
                ? candleSeriesRef.current
                : entry.fillHostKey ? entry.series.get(entry.fillHostKey) ?? null : null;
              try { previousHost?.detachPrimitive(entry.fill); } catch {}
              entry.fill = null;
              entry.fillHostKey = null;
            }
            const host = hostKey === '__candle__'
              ? candleSeriesRef.current
              : entry.series.get(hostKey) ?? null;
            if (host) {
              entry.fill = new BandFillPrimitive();
              entry.fillHostKey = hostKey;
              try {
                host.attachPrimitive(entry.fill);
              } catch {
                entry.fill = null;
                entry.fillHostKey = null;
              }
            }
          }
          if (entry.fill) {
            const upperPts = bundle.out.lines[bandSpec.upperKey] ?? [];
            const lowerPts = bundle.out.lines[bandSpec.lowerKey] ?? [];
            const lowerByTime = new Map<string, number>();
            for (const pt of lowerPts) lowerByTime.set(String(pt.time), pt.value);
            const rawOpacity = Number(inst.params[bandSpec.opacityParamKey] ?? bandSpec.fallbackOpacity);
            const opacity = Number.isFinite(rawOpacity)
              ? Math.max(0, Math.min(0.6, rawOpacity))
              : bandSpec.fallbackOpacity;
            const fillPts: BandFillPoint[] = [];
            for (const pt of upperPts) {
              const lowerVal = lowerByTime.get(String(pt.time));
              if (lowerVal === undefined) continue;
              const useAlt = bandSpec.altColor !== null && pt.value < lowerVal;
              fillPts.push({
                time: pt.time,
                upper: Math.max(pt.value, lowerVal),
                lower: Math.min(pt.value, lowerVal),
                color: useAlt ? (bandSpec.altColor as string) : bandSpec.color,
              });
            }
            entry.fill.setData(fillPts, { enabled: bandSpec.show && opacity > 0 && fillPts.length >= 2, fillOpacity: opacity });
          }
        }
        if (bundle.out.priceLines && candleSeriesRef.current) {
          for (const line of entry.priceLines) {
            try {
              candleSeriesRef.current.removePriceLine(line);
            } catch {}
          }
          entry.priceLines = [];
          // ketebalan garis level pivot (P/R/S/CPR) dapat diatur (1..5 px).
          const ppLw = clampIntWidth(inst.params.ppLineWidth, 1) as LineWidth;
          const showOverlayLevels = inst.params.showLevelLines !== false;
          const showOverlayLevelLabels = inst.params.showLevelLabels !== false;
          for (const pl of (showOverlayLevels ? bundle.out.priceLines : [])) {
            const levelVisibilityKey = pl.key === 'p' ? 'ppShowP' : pl.key === 'bc' ? 'ppShowBC' : pl.key === 'tc' ? 'ppShowTC' : `ppShow${pl.key.toUpperCase()}`;
            if (inst.params[levelVisibilityKey] === false) continue;
            try {
              entry.priceLines.push(
                candleSeriesRef.current.createPriceLine({
                  price: pl.value,
                  color: pl.color,
                  lineWidth: (pl.key === 'p'
                    ? clampIntWidth(inst.params.ppPivotWidth, ppLw)
                    : pl.key.startsWith('r')
                    ? clampIntWidth(inst.params.ppResistanceWidth, ppLw)
                    : pl.key.startsWith('s')
                    ? clampIntWidth(inst.params.ppSupportWidth, ppLw)
                    : clampIntWidth(inst.params.ppCprWidth, ppLw)) as LineWidth,
                  lineStyle: LineStyle.Dashed,
                  axisLabelVisible: showOverlayLevelLabels,
                  title: pl.title,
                })
              );
            } catch {}
          }
        }
      }
      for (const [key, entry] of Array.from(quantOverlayRefsRef.current.entries())) {
        if (desired.has(key)) continue;
        for (const series of entry.series.values()) {
          try {
            chart.removeSeries(series);
          } catch {}
        }
        if (entry.fill) {
          try { entry.fill.clearData(); } catch {}
          if (entry.fillHostKey === '__candle__' && candleSeriesRef.current) {
            try { candleSeriesRef.current.detachPrimitive(entry.fill); } catch {}
          }
        }
        if (candleSeriesRef.current) {
          for (const line of entry.priceLines) {
            try {
              candleSeriesRef.current.removePriceLine(line);
            } catch {}
          }
        }
        quantOverlayRefsRef.current.delete(key);
      }
    }

    // 2. DYNAMIC SUB-PANES (Squeeze Momentum and/or Stochastic Pane)
    const hasSqueezePane = Boolean(
      squeezeInst &&
      squeezeOutput &&
      squeezeOutput.settings.full.enabled
    );
    const hasStochPane = Boolean(stochInst && stochOutput);
    const squeezePaneIdx = hasSqueezePane ? 1 : -1;
    const stochPaneIdx = hasStochPane ? 1 + (hasSqueezePane ? 1 : 0) : -1;
    const orderedQuantPaneInsts = QUANT_PANE_ORDER.flatMap((id) =>
      quantInsts.filter((inst) => inst.id === id && quantPaneOutputs.has(inst.instanceId))
    );
    const subPaneCount =
      (hasSqueezePane ? 1 : 0) + (hasStochPane ? 1 : 0) + orderedQuantPaneInsts.length;
    const desiredPaneCount = 1 + subPaneCount;

    const detachSqueezeOverlay = (oldSqz: SqueezePaneOverlayEntry) => {
      try {
        oldSqz.panePrimitive.clearData();
        oldSqz.momentumCandles.detachPrimitive(oldSqz.panePrimitive);
      } catch {}
      try {
        chart.removeSeries(oldSqz.momentumCandles);
      } catch {}
      try {
        chart.removeSeries(oldSqz.sqzStepLine);
      } catch {}
      try {
        chart.removeSeries(oldSqz.sqzMaLine);
      } catch {}
    };

    // Tear down any removed pane indicator series or series shifting pane before trimming panes
    if (!hasSqueezePane && squeezePaneOverlayRef.current) {
      detachSqueezeOverlay(squeezePaneOverlayRef.current);
      squeezePaneOverlayRef.current = null;
    }
    if (
      (!hasStochPane ||
        (stochPaneOverlayRef.current && stochPaneOverlayRef.current.paneIndex !== stochPaneIdx)) &&
      stochPaneOverlayRef.current
    ) {
      const oldStoch = stochPaneOverlayRef.current;
      for (const line of oldStoch.levelLines.values()) {
        try {
          oldStoch.kLine.removePriceLine(line);
        } catch {}
      }
      oldStoch.levelLines.clear();
      try { oldStoch.kLine.detachPrimitive(oldStoch.zoneFill); } catch {}
      try {
        chart.removeSeries(oldStoch.kLine);
      } catch {}
      try {
        chart.removeSeries(oldStoch.dLine);
      } catch {}
      stochPaneOverlayRef.current = null;
    }
    if (squeezePaneOverlayRef.current && squeezePaneOverlayRef.current.paneIndex !== squeezePaneIdx) {
      detachSqueezeOverlay(squeezePaneOverlayRef.current);
      squeezePaneOverlayRef.current = null;
    }

    // Pane add/remove + default stretch factors ONLY when the pane layout signature
    // changed. Re-applying stretch factors on every tick would snap the user's
    // manually dragged pane separators back to the default proportions.
    const panelLayoutSig = `${subPaneCount}|${hasSqueezePane}|${hasStochPane}|${orderedQuantPaneInsts
      .map((i) => i.instanceId)
      .join('.')}`;
    const panelLayoutChanged = lastPanelLayoutSigRef.current !== panelLayoutSig;
    if (panelLayoutChanged) {
      try {
        while (chart.panes().length < desiredPaneCount) {
          chart.addPane();
        }
        for (let p = chart.panes().length - 1; p >= desiredPaneCount; p--) {
          chart.removePane(p);
        }
        const panes = chart.panes();
        const mainFactor =
          subPaneCount === 0 ? 1.0 : Math.max(0.3, 0.86 - 0.14 * subPaneCount);
        const subFactor = subPaneCount === 0 ? 0 : (1 - mainFactor) / subPaneCount;
        if (panes[0]) panes[0].setStretchFactor(mainFactor);
        for (let p = 1; p < panes.length && p <= subPaneCount; p++) {
          if (panes[p]) panes[p].setStretchFactor(subFactor);
        }
      } catch {}
      // Fresh pane layout: previous per-pane custom price ranges are meaningless.
      lastPanelLayoutSigRef.current = panelLayoutSig;
    }

    // 2a. TRM MOMENTUM CANDLES + ZERO-LINE ZIGZAG + MARKET STRUCTURE PANE
    if (hasSqueezePane && squeezeInst && squeezeOutput && squeezePaneIdx >= 1) {
      const { settings, fullColors, points, structure } = squeezeOutput;
      const sqzPrecision = Math.min(8, Math.max(2, pricePrecision));
      const sqzMinMove = Number(Math.pow(10, -sqzPrecision).toFixed(sqzPrecision));
      const showMomentumCandles = settings.full.enabled && settings.full.showMomentumCandles;
      const clampSqzLw = (v: unknown, fallback: number): LineWidth =>
        Math.max(1, Math.min(5, Math.round(Number(v ?? fallback)))) as LineWidth;
      const sqzStepWidth = clampSqzLw(squeezeInst.params.sqzAStepLineWidth, 2);
      const sqzMaWidth = clampSqzLw(squeezeInst.params.sqzAMaLineWidth, 2);

      let ov = squeezePaneOverlayRef.current;
      if (!ov) {
        const momentumCandles = chart.addSeries(
          CandlestickSeries,
          {
            upColor: fullColors.bullStrong,
            downColor: fullColors.bearStrong,
            borderVisible: true,
            borderUpColor: fullColors.bullStrong,
            borderDownColor: fullColors.bearStrong,
            wickUpColor: fullColors.bullStrong,
            wickDownColor: fullColors.bearStrong,
            visible: showMomentumCandles,
            priceLineVisible: false,
            lastValueVisible: false,
            priceFormat: { type: 'price', precision: sqzPrecision, minMove: sqzMinMove },
          },
          squeezePaneIdx
        );
        const sqzStepLine = chart.addSeries(LineSeries, {
          lineType: LineType.WithSteps, color: fullColors.step, lineWidth: sqzStepWidth,
          priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
          priceFormat: { type: 'price', precision: sqzPrecision, minMove: sqzMinMove },
        }, squeezePaneIdx);
        const sqzMaLine = chart.addSeries(LineSeries, {
          lineType: LineType.Simple, color: fullColors.ma, lineWidth: sqzMaWidth,
          priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
          priceFormat: { type: 'price', precision: sqzPrecision, minMove: sqzMinMove },
        }, squeezePaneIdx);
        const panePrimitive = new DualSqueezePanePrimitive();
        momentumCandles.attachPrimitive(panePrimitive);
        ov = {
          momentumCandles, sqzStepLine, sqzMaLine, panePrimitive,
          paneIndex: squeezePaneIdx, lastTime: null, length: 0, paramsSig: '', visualSig: '',
        };
        squeezePaneOverlayRef.current = ov;
      }

      const sqzVisualSig = `${fullColors.bullStrong}|${fullColors.bearStrong}|${showMomentumCandles ? 1 : 0}|${sqzPrecision}|${sqzMinMove}|${squeezePaneIdx}|${sqzStepWidth}|${sqzMaWidth}`;
      if (ov.visualSig !== sqzVisualSig) {
        try {
          chart.panes()[squeezePaneIdx]?.priceScale('right').applyOptions({
            autoScale: true, scaleMargins: { top: AUTO_FIT_VERTICAL_SCALE_MARGIN, bottom: AUTO_FIT_VERTICAL_SCALE_MARGIN },
          });
        } catch {}
        ov.momentumCandles.applyOptions({
          visible: showMomentumCandles,
          upColor: fullColors.bullStrong,
          downColor: fullColors.bearStrong,
          borderUpColor: fullColors.bullStrong,
          borderDownColor: fullColors.bearStrong,
          wickUpColor: fullColors.bullStrong,
          wickDownColor: fullColors.bearStrong,
          priceFormat: { type: 'price', precision: sqzPrecision, minMove: sqzMinMove },
        });
        ov.sqzStepLine.applyOptions({ color: fullColors.step, lineWidth: sqzStepWidth,
          visible: settings.full.showStepLine, priceFormat: { type: 'price', precision: sqzPrecision, minMove: sqzMinMove } });
        ov.sqzMaLine.applyOptions({ color: fullColors.ma, lineWidth: sqzMaWidth,
          visible: settings.full.showMA, priceFormat: { type: 'price', precision: sqzPrecision, minMove: sqzMinMove } });
        ov.visualSig = sqzVisualSig;
      }

      const bodyAlpha = 1 - Math.max(0, Math.min(85, settings.full.candleBodyTransparency)) / 100;
      const wickAlpha = 1 - Math.max(0, Math.min(85, settings.full.candleWickTransparency)) / 100;
      const borderAlpha = 1 - Math.max(0, Math.min(85, settings.full.candleBorderTransparency)) / 100;
      const colorForTone = (tone: MomentumTone) => {
        switch (tone) {
          case 'BULL_STRONG': return fullColors.bullStrong;
          case 'BULL_WEAK': return fullColors.bullWeak;
          case 'BEAR_STRONG': return fullColors.bearStrong;
          case 'BEAR_RECOVERY': return fullColors.bearRecovery;
          default: return fullColors.neutral;
        }
      };
      const candleData: CandlestickData<Time>[] = [];
      const stepData: Array<{ time: Time; value: number }> = [];
      const maData: Array<{ time: Time; value: number }> = [];
      for (const point of points) {
        const full = point.full;
        if (!full) continue;
        const time = full.time as UTCTimestamp;
        const candle = full.momentumCandle;
        if (candle && [candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)) {
          const toneColor = colorForTone(full.tone);
          candleData.push({
            time,
            open: candle.open,
            high: Math.max(candle.high, candle.open, candle.close, 1e-12),
            low: Math.min(candle.low, candle.open, candle.close, -1e-12),
            close: candle.close,
            color: hexToRgba(toneColor, bodyAlpha),
            wickColor: hexToRgba(toneColor, wickAlpha),
            borderColor: hexToRgba(toneColor, borderAlpha),
          });
        }
        if (settings.full.showStepLine && full.stepLine !== null && Number.isFinite(full.stepLine)) {
          stepData.push({ time, value: full.stepLine });
        }
        if (settings.full.showMA && full.ma !== null && Number.isFinite(full.ma)) {
          maData.push({ time, value: full.ma });
        }
      }
      ov.momentumCandles.setData(candleData);
      ov.sqzStepLine.setData(stepData);
      ov.sqzMaLine.setData(maData);
      ov.panePrimitive.setData(points, structure ?? null, {
        fullEnabled: settings.full.enabled,
        backgroundEnabled: false,
        showSqueezeDots: settings.full.showSqueezeDots,
        showZigZag: settings.full.showZigZag ?? true,
        showMarketStructure: settings.full.showMarketStructure ?? true,
        fullColors,
        zigZagWidth: clampFpWidth(squeezeInst?.params.sqzAZigZagWidth, 1.8),
        // TRM points are bounded to 350 recent bars; translate its local
        // structure indices back to the full 1000-bar chart logical coordinate.
        barIndexOffset: Math.max(0, safeCandles.length - points.length),
      });

      const paramsSig = JSON.stringify({ full: settings.full, fullColors, background: settings.background });
      ov.lastTime = points.length ? points[points.length - 1].time : null;
      ov.length = points.length;
      ov.paramsSig = paramsSig;
    }

    // 2b. STOCHASTIC OSCILLATOR PANE
    if (hasStochPane && stochInst && stochOutput && stochPaneIdx >= 1) {
      const p = stochInst.params;
      const clampStochLw = (v: unknown, fallback: number): LineWidth =>
        Math.max(1, Math.min(5, Math.round(Number(v ?? fallback)))) as LineWidth;
      const showMainLine = p.stochShowMain !== false;
      const showSignalLine = p.stochShowSignal !== false;
      const mainColor = String(p.stochMainColor ?? '#26A69A');
      const mainWidth = clampStochLw(p.stochMainWidth, 2);
      const signalColor = String(p.stochSignalColor ?? '#EF4444');
      const signalWidth = clampStochLw(p.stochSignalWidth, 2);
      const stochOpacityRaw = Number(p.seriesOpacity ?? 1);
      const stochOpacity = Number.isFinite(stochOpacityRaw) ? Math.max(0.05, Math.min(1, stochOpacityRaw)) : 1;
      const showStochValueLabels = Boolean(p.showValueLabels);

      let ov = stochPaneOverlayRef.current;
      if (!ov) {
        const stochAutoscale = () => ({
          priceRange: { minValue: 0, maxValue: 100 },
          margins: { above: 6, below: 6 },
        });
        const kLine = chart.addSeries(
          LineSeries,
          {
            priceScaleId: 'right',
            color: hexToRgba(mainColor, stochOpacity),
            lineWidth: mainWidth,
            visible: showMainLine,
            priceLineVisible: false,
            lastValueVisible: showStochValueLabels && showMainLine,
            crosshairMarkerVisible: false,
            priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
            autoscaleInfoProvider: stochAutoscale,
          },
          stochPaneIdx
        );
        const dLine = chart.addSeries(
          LineSeries,
          {
            priceScaleId: 'right',
            color: hexToRgba(signalColor, stochOpacity),
            lineWidth: signalWidth,
            visible: showSignalLine,
            priceLineVisible: false,
            lastValueVisible: showStochValueLabels && showSignalLine,
            crosshairMarkerVisible: false,
            priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
            autoscaleInfoProvider: stochAutoscale,
          },
          stochPaneIdx
        );
        ov = {
          kLine,
          dLine,
          levelLines: new Map(),
          zoneFill: new HorizontalZonesPrimitive(),
          paneIndex: stochPaneIdx,
          lastTime: null,
          length: 0,
          paramsSig: '',
          visualSig: '',
          levelsSig: '',
        };
        try { kLine.attachPrimitive(ov.zoneFill); } catch {}
        stochPaneOverlayRef.current = ov;
      }

      const stochVisualSig = `${mainColor}|${mainWidth}|${signalColor}|${signalWidth}|${stochOpacity}|${showStochValueLabels}|${showMainLine}|${showSignalLine}`;
      if (ov.visualSig !== stochVisualSig) {
        ov.kLine.applyOptions({
          color: hexToRgba(mainColor, stochOpacity),
          lineWidth: mainWidth,
          visible: showMainLine,
          lastValueVisible: showStochValueLabels && showMainLine,
        });
        ov.dLine.applyOptions({
          color: hexToRgba(signalColor, stochOpacity),
          lineWidth: signalWidth,
          visible: showSignalLine,
          lastValueVisible: showStochValueLabels && showSignalLine,
        });
        ov.visualSig = stochVisualSig;
      }

      const paramsSig = [
        p.stochKPeriod ?? 35,
        p.stochDPeriod ?? 2,
        p.stochSlowing ?? 2,
        p.stochPriceField ?? 'low_high',
        p.stochMaMethod ?? 'sma',
        p.stochLevels ?? '20, 80, 50',
        p.stochLevelsWidth ?? 2,
        p.showLevelLines ?? true,
        p.showLevelLabels ?? true,
      ].join('|');

      const isTickUpdate =
        !contextChanged &&
        ov.paramsSig === paramsSig &&
        ov.lastTime !== null &&
        curCandleLen === ov.length &&
        curLastTime !== null &&
        curLastTime >= ov.lastTime;

      const isBarAppend =
        !contextChanged &&
        ov.paramsSig === paramsSig &&
        ov.lastTime !== null &&
        curCandleLen === ov.length + 1 &&
        curLastTime !== null &&
        curLastTime > ov.lastTime;

      const syncStochLine = (
        line: ISeriesApi<'Line', Time>,
        pts: Array<{ time: Time; value: number }>
      ) => {
        if ((isTickUpdate || isBarAppend) && pts.length > 0) {
          try {
            if (isBarAppend && pts.length >= 2) {
              line.update(pts[pts.length - 2]);
            }
            line.update(pts[pts.length - 1]);
            return;
          } catch {}
        }
        line.setData(pts);
      };

      syncStochLine(ov.kLine, stochOutput.kSeries);
      syncStochLine(ov.dLine, stochOutput.dSeries);

      // Sync horizontal level lines (position + thickness + color configurable) when they changed
      const stochLevelsWidth = clampStochLw(p.stochLevelsWidth, 2);
      const stochLevelsColor = validateHexColorParam(p.stochLevelsColor, 'rgba(248, 250, 252, 0.95)');
      const showStochLevelLines = p.showLevelLines !== false;
      const showStochLevelLabels = p.showLevelLabels !== false;
      const nextLevelsSig = `${stochOutput.levels.join(',')}|${stochLevelsWidth}|${stochLevelsColor}|${showStochLevelLines}|${showStochLevelLabels}`;
      const stochLevelLineOptions = {
        color: stochLevelsColor,
        lineWidth: stochLevelsWidth,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: showStochLevelLabels,
        title: '',
      };
      if (ov.levelsSig !== nextLevelsSig) {
        const desiredLevels = new Set(showStochLevelLines ? stochOutput.levels : []);
        for (const [lvl, existingLine] of ov.levelLines.entries()) {
          if (!desiredLevels.has(lvl)) {
            try {
              ov.kLine.removePriceLine(existingLine);
            } catch {}
            ov.levelLines.delete(lvl);
          } else {
            existingLine.applyOptions(stochLevelLineOptions);
          }
        }
        for (const lvl of (showStochLevelLines ? stochOutput.levels : [])) {
          if (!ov.levelLines.has(lvl)) {
            const line = ov.kLine.createPriceLine({
              price: lvl,
              ...stochLevelLineOptions,
            });
            ov.levelLines.set(lvl, line);
          }
        }
        ov.levelsSig = nextLevelsSig;
      }

      const stochZones: HorizontalLevelZone[] = String(p.levelZoneRanges ?? '0:20;80:100')
        .split(';')
        .map((part) => {
          const [lowerRaw, upperRaw] = part.split(':');
          const lower = Number(lowerRaw);
          const upper = Number(upperRaw);
          return part.trim() && Number.isFinite(lower) && Number.isFinite(upper) && lower < upper
            ? { lower, upper }
            : null;
        })
        .filter((zone): zone is HorizontalLevelZone => zone !== null);
      ov.zoneFill.setZones(
        stochZones,
        validateHexColorParam(p.levelZoneColor, '#38BDF8'),
        Number(p.levelZoneOpacity ?? 0.1),
        Boolean(p.levelZoneEnabled)
      );

      ov.lastTime = curLastTime;
      ov.length = curCandleLen;
      ov.paramsSig = paramsSig;
    }

    // 2c. QUANT PANE INDICATORS (generic pane series + levels)
    {
      const teardownQuantPane = (e: QuantPaneEntry) => {
        if (e.zoneFill && e.zoneHost) {
          try { e.zoneHost.detachPrimitive(e.zoneFill); } catch {}
        }
        e.zoneFill = null;
        e.zoneHost = null;
        for (const line of e.levelLines.values()) {
          try {
            e.levelOwner?.removePriceLine(line);
          } catch {}
        }
        e.levelLines.clear();
        for (const series of e.lines.values()) {
          try {
            chart.removeSeries(series);
          } catch {}
        }
        e.lines.clear();
        if (e.hist) {
          try {
            chart.removeSeries(e.hist);
          } catch {}
          e.hist = null;
        }
        e.levelOwner = null;
      };
      for (let qi = 0; qi < orderedQuantPaneInsts.length; qi++) {
        const inst = orderedQuantPaneInsts[qi];
        const bundle = quantPaneOutputs.get(inst.instanceId);
        if (!bundle) continue;
        const paneIdx = 1 + (hasSqueezePane ? 1 : 0) + (hasStochPane ? 1 : 0) + qi;
        const rawSpecs = quantPaneSeriesSpecs(bundle.id, inst.params);
        const specs = {
          lines: filterVisibleQuantLines(rawSpecs.lines, inst.params),
          histogram: rawSpecs.histogram && isQuantHistogramVisible(inst.params),
        };
        const paramsSig = JSON.stringify([bundle.id, inst.params, bundle.out.levels]);
        let entry = quantPaneRefsRef.current.get(inst.instanceId);
        if (!entry) {
          entry = {
            lines: new Map(),
            hist: null,
            levelOwner: null,
            levelLines: new Map(),
            zoneFill: null,
            zoneHost: null,
            paneIndex: -1,
            paramsSig: '',
          };
          quantPaneRefsRef.current.set(inst.instanceId, entry);
        }
        if (entry.paneIndex !== paneIdx) {
          teardownQuantPane(entry);
          entry.paneIndex = paneIdx;
          entry.paramsSig = '';
        }
        if (entry.paramsSig !== paramsSig) {
          for (const [key, series] of entry.lines) {
            if (!specs.lines[key]) {
              try {
                chart.removeSeries(series);
              } catch {}
              entry.lines.delete(key);
            }
          }
          if (entry.hist && !specs.histogram) {
            try {
              chart.removeSeries(entry.hist);
            } catch {}
            entry.hist = null;
          }
          const panePrecision = 2;
          const paneMinMove = Math.pow(10, -panePrecision);
          const seriesOpacityRaw = Number(inst.params.seriesOpacity ?? 1);
          const seriesOpacity = Number.isFinite(seriesOpacityRaw) ? Math.max(0.05, Math.min(1, seriesOpacityRaw)) : 1;
          const showValueLabels = Boolean(inst.params.showValueLabels);
          for (const [key, style] of Object.entries(specs.lines)) {
            const existing = entry.lines.get(key);
            if (existing) {
              existing.applyOptions({
                color: hexToRgba(style.color, seriesOpacity),
                lineWidth: style.width as LineWidth,
                lineType: style.steps ? LineType.WithSteps : LineType.Simple,
                pointMarkersVisible: Boolean(style.pointMarkers),
                lastValueVisible: showValueLabels,
              });
            } else {
              entry.lines.set(
                key,
                chart.addSeries(
                  LineSeries,
                  {
                    color: hexToRgba(style.color, seriesOpacity),
                    lineWidth: style.width as LineWidth,
                    lineType: style.steps ? LineType.WithSteps : LineType.Simple,
                    pointMarkersVisible: Boolean(style.pointMarkers),
                    priceLineVisible: false,
                    lastValueVisible: showValueLabels,
                    crosshairMarkerVisible: false,
                    priceFormat: { type: 'price', precision: panePrecision, minMove: paneMinMove },
                  },
                  paneIdx
                )
              );
            }
          }
          if (specs.histogram && !entry.hist) {
            entry.hist = chart.addSeries(
              HistogramSeries,
              {
                base: 0,
                priceLineVisible: false,
                lastValueVisible: false,
                priceFormat: { type: 'price', precision: panePrecision, minMove: paneMinMove },
              },
              paneIdx
            );
          }
          if (entry.hist) {
            entry.hist.applyOptions({
              priceFormat: { type: 'price', precision: panePrecision, minMove: paneMinMove },
              lastValueVisible: showValueLabels,
            });
          }
          for (const line of entry.levelLines.values()) {
            try {
              entry.levelOwner?.removePriceLine(line);
            } catch {}
          }
          entry.levelLines.clear();
          const firstSeries = entry.lines.size > 0 ? entry.lines.values().next().value ?? null : null;
          entry.levelOwner = firstSeries;
          // ketebalan garis level fixed dapat diatur per indikator panel (1..5 px).
          const qLevelsWidth = clampIntWidth(inst.params.levelsWidth, 1) as LineWidth;
          // warna garis level fixed dapat diatur per indikator panel.
          const qLevelsColor = hexToRgba(validateHexColorParam(inst.params.levelsColor, '#94B2D6'), 0.55);
          const showLevelLines = inst.params.showLevelLines !== false;
          const showLevelLabels = inst.params.showLevelLabels !== false;
          if (firstSeries && showLevelLines) {
            for (const lvl of (bundle.out.levels ?? [])) {
              if (!Number.isFinite(lvl)) continue;
              try {
                entry.levelLines.set(
                  String(lvl),
                  firstSeries.createPriceLine({
                    price: lvl,
                    color: qLevelsColor,
                    lineWidth: qLevelsWidth,
                    lineStyle: LineStyle.Dashed,
                    axisLabelVisible: showLevelLabels,
                    title: '',
                  })
                );
              } catch {}
            }
          }
          entry.paramsSig = paramsSig;
        }
        for (const [key, series] of entry.lines) {
          const pts = bundle.out.lines[key] ?? [];
          series.setData(pts as Array<{ time: Time; value: number }>);
        }
        if (entry.hist) {
          const hist = bundle.out.histogram ?? [];
          const histogramOpacityRaw = Number(inst.params.histogramOpacity ?? 0.85);
          const histogramOpacity = Number.isFinite(histogramOpacityRaw) ? Math.max(0.05, Math.min(1, histogramOpacityRaw)) : 0.85;
          entry.hist.setData(hist.map((point) => ({
            ...point,
            color: hexToRgba(point.color, histogramOpacity),
          })) as Array<{ time: Time; value: number; color: string }>);
        }
        const zoneHost = (entry.lines.values().next().value ?? entry.hist) as ISeriesApi<any, Time> | null;
        if (zoneHost && entry.zoneHost !== zoneHost) {
          if (entry.zoneFill && entry.zoneHost) {
            try { entry.zoneHost.detachPrimitive(entry.zoneFill); } catch {}
          }
          const primitive = new HorizontalZonesPrimitive();
          try {
            zoneHost.attachPrimitive(primitive);
            entry.zoneFill = primitive;
            entry.zoneHost = zoneHost;
          } catch {
            entry.zoneFill = null;
            entry.zoneHost = null;
          }
        }
        if (!zoneHost && entry.zoneFill && entry.zoneHost) {
          try { entry.zoneHost.detachPrimitive(entry.zoneFill); } catch {}
          entry.zoneFill = null;
          entry.zoneHost = null;
        }
        if (entry.zoneFill) {
          const zoneRanges = String(inst.params.levelZoneRanges ?? '')
            .split(';')
            .map((part): HorizontalLevelZone | null => {
              const [lowerRaw, upperRaw] = part.split(':');
              const lower = Number(lowerRaw);
              const upper = Number(upperRaw);
              return part.trim() && Number.isFinite(lower) && Number.isFinite(upper) && lower < upper
                ? { lower, upper }
                : null;
            })
            .filter((zone): zone is HorizontalLevelZone => zone !== null);
          entry.zoneFill.setZones(
            zoneRanges,
            validateHexColorParam(inst.params.levelZoneColor, '#38BDF8'),
            Number(inst.params.levelZoneOpacity ?? 0.1),
            Boolean(inst.params.levelZoneEnabled)
          );
        }
      }
      const desiredPaneIds = new Set(orderedQuantPaneInsts.map((i) => i.instanceId));
      for (const [key, entry] of Array.from(quantPaneRefsRef.current.entries())) {
        if (desiredPaneIds.has(key)) continue;
        teardownQuantPane(entry);
        quantPaneRefsRef.current.delete(key);
      }
    }

    // 3. SMC PRO – Smart Money Structure v17.2 – 350-bar, close-confirmed engine.
    if (!smcPrimitiveRef.current) {
      const smcPrimitive = new MarketStructureSmcPrimitive();
      candleSeries.attachPrimitive(smcPrimitive);
      smcPrimitiveRef.current = smcPrimitive;
    }

    if (smcInst && smcOutput) {
      const p = smcInst.params;
      const showStructureLevels = Boolean(p.showStructureLevels ?? true);
      const showOrderBlocks = Boolean(p.showOrderBlocks ?? true);
      const showBreakerBlocks = Boolean(p.showBreakerBlocks ?? true);
      const showSupplyDemand = Boolean(p.showSupplyDemand ?? true);
      const showFvg = Boolean(p.showFvg ?? true);
      const showLiquidityLevels = Boolean(p.showLiquidityLevels ?? true);
      const showInternalStructure = Boolean(p.showInternalStructure ?? true);
      const visualPaddingRaw = Number(p.visualPadding ?? smcOutput.config.visualPadding ?? 0.40);
      const visualPadding = Number.isFinite(visualPaddingRaw) ? Math.max(0, Math.min(1, visualPaddingRaw)) : 0.40;
      const options = {
        showStructureLevels,
        showOrderBlocks,
        showBreakerBlocks,
        showSupplyDemand,
        showFvg,
        showLiquidityLevels,
        barIndexOffset: smcBarIndexOffset,
        visualPadding,
        bullishObBaseColor: String(p.bullishObBaseColor ?? '#1E88A8'),
        bearishObBaseColor: String(p.bearishObBaseColor ?? '#B03A6E'),
        bullishBreakerBaseColor: String(p.bullishBreakerBaseColor ?? '#3A5FB0'),
        bearishBreakerBaseColor: String(p.bearishBreakerBaseColor ?? '#B8782E'),
        demandBaseColor: String(p.demandBaseColor ?? '#1FA38F'),
        supplyBaseColor: String(p.supplyBaseColor ?? '#7B4FB5'),
        bullishFvgBaseColor: String(p.bullishFvgBaseColor ?? '#3A8FBF'),
        bearishFvgBaseColor: String(p.bearishFvgBaseColor ?? '#B5506A'),
        bullishObStrength: Number(p.bullishObStrength ?? 100),
        bearishObStrength: Number(p.bearishObStrength ?? 100),
        bullishBbStrength: Number(p.bullishBbStrength ?? 100),
        bearishBbStrength: Number(p.bearishBbStrength ?? 100),
        demandStrength: Number(p.demandStrength ?? 100),
        supplyStrength: Number(p.supplyStrength ?? 100),
        bullishFvgStrength: Number(p.bullishFvgStrength ?? 100),
        bearishFvgStrength: Number(p.bearishFvgStrength ?? 100),
        structureHighBaseColor: String(p.structureHighBaseColor ?? '#A03C8C'),
        structureLowBaseColor: String(p.structureLowBaseColor ?? '#2AA89C'),
        swingHighStrength: Number(p.swingHighStrength ?? 100),
        swingLowStrength: Number(p.swingLowStrength ?? 100),
        liquidityHighBaseColor: String(p.liquidityHighBaseColor ?? '#B8963F'),
        liquidityLowBaseColor: String(p.liquidityLowBaseColor ?? '#2FA88C'),
        liquidityHighStrength: Number(p.liquidityHighStrength ?? 100),
        liquidityLowStrength: Number(p.liquidityLowStrength ?? 100),
        zoneFillTransparency: Number(p.zoneFillTransparency ?? 80),
        zoneBorderTransparency: Number(p.zoneBorderTransparency ?? 58),
        structureLineTransparency: Number(p.structureLineTransparency ?? 40),
        liquidityLineTransparency: Number(p.liquidityLineTransparency ?? 45),
        structureLineWidth: Number(p.structureLineWidth ?? 1),
        liquidityLineWidth: Number(p.liquidityLineWidth ?? 2),
        zoneBorderWidth: Number(p.zoneBorderWidth ?? 1),
        retainedStructureLines: Number(p.retainedStructureLines ?? 120),
      };
      const optsSig = JSON.stringify(options);

      if (!lastSmcSyncRef.current || lastSmcSyncRef.current.output !== smcOutput || lastSmcSyncRef.current.optsSig !== optsSig) {
        smcPrimitiveRef.current.setData(smcOutput, options);
        lastSmcSyncRef.current = { output: smcOutput, optsSig };
      }
      // Internal BOS/ChOCH are calculated and exposed in result diagnostics/signals;
      // Pine v17.2 intentionally renders no internal labels or text on the price chart.
      void showInternalStructure;
    } else if (!lastSmcSyncRef.current || lastSmcSyncRef.current.output !== null) {
      smcPrimitiveRef.current.setData(null);
      lastSmcSyncRef.current = { output: null, optsSig: '' };
    }

    // 2e. GARIS HORIZONTAL MANUAL – price lines langsung dari input angka level.
    // Level adalah harga murni sehingga tetap ada saat berpindah timeframe/ganti simbol.
    {
      const ownerSeries = candleSeriesRef.current;
      const desired = new Map<
        string,
        { sig: string; levels: number[]; width: LineWidth; color: string; opacity: number; showLabels: boolean }
      >();
      for (const inst of horizontalLineInsts) {
        const parsedLevels: number[] = [];
        const seen = new Set<string>();
        const rawLevels = typeof inst.params.hlLevels === 'string' ? inst.params.hlLevels : '';
        for (const part of rawLevels.split(',')) {
          const t = part.trim();
          if (!t) continue;
          const n = Number(t);
          if (!Number.isFinite(n) || Math.abs(n) > 1e9) continue;
          const key = n.toFixed(8);
          if (seen.has(key)) continue;
          seen.add(key);
          parsedLevels.push(Number(n.toFixed(8)));
          if (parsedLevels.length >= 10) break;
        }
        const showLines = inst.params.hlShowLines !== false;
        const levels = showLines ? parsedLevels : [];
        const width = clampIntWidth(inst.params.hlLineWidth, 2) as LineWidth;
        const baseColor = validateHexColorParam(inst.params.hlColor, '#38BDF8');
        const opacityRaw = Number(inst.params.hlOpacity ?? 1);
        const opacity = Number.isFinite(opacityRaw) ? Math.max(0.05, Math.min(1, opacityRaw)) : 1;
        const color = hexToRgba(baseColor, opacity);
        const showLabels = inst.params.hlShowLabels !== false;
        desired.set(inst.instanceId, {
          sig: `${levels.map((l) => l.toFixed(8)).join(',')}|${width}|${color}|${showLabels}`,
          levels,
          width,
          color,
          opacity,
          showLabels,
        });
      }
      const stateMap = horizontalLinesRef.current;
      for (const [instId, state] of Array.from(stateMap.entries())) {
        if (!desired.has(instId) || state.owner !== ownerSeries) {
          for (const line of state.lines) {
            try {
              state.owner?.removePriceLine(line);
            } catch {}
          }
          stateMap.delete(instId);
        }
      }
      if (ownerSeries) {
        for (const [instId, want] of desired) {
          const cur = stateMap.get(instId);
          if (cur && cur.sig === want.sig && cur.owner === ownerSeries) continue;
          // Hapus garis-garis lama instance ini sebelum membuat yang baru
          // (level berubah saat pengguna mengetik angka baru).
          if (cur) {
            for (const line of cur.lines) {
              try {
                cur.owner?.removePriceLine(line);
              } catch {}
            }
          }
          const lines: IPriceLine[] = [];
          for (const lvl of want.levels) {
            try {
              lines.push(
                ownerSeries.createPriceLine({
                  price: lvl,
                  color: want.color,
                  lineWidth: want.width,
                  lineStyle: LineStyle.Solid,
                  axisLabelVisible: want.showLabels,
                  title: '',
                })
              );
            } catch {}
          }
          stateMap.set(instId, { sig: want.sig, lines, owner: ownerSeries });
        }
      }
    }

    // Pane count/stretch changes alter the primary pane's height; keep the left
    // top Volume panel clipped exactly at the primary/indicator separator.
    if (!usedIncrementalUpdate || panelLayoutChanged) {
      requestAnimationFrame(() => reportPrimaryPaneHeightRef.current());
    }
  }, [
    safeCandles,
    _candlesContextKey,
    squeezeInst,
    squeezeOutput,
    trmArrayInst,
    trmArrayOutput,
    bbSmmaInst,
    bbSmmaOutput,
    vwapInst,
    vwapOutput,
    stochInst,
    stochOutput,
    smcInst,
    smcOutput,
    quantInsts,
    quantOverlayOutputs,
    quantPaneOutputs,
    horizontalLineInsts,
    symbol,
    market,
    timeframe,
    pricePrecision,
    tickSize,
    // When the chart mounts/re-mounts after a delayed size measurement or retry,
    // replay the already-loaded candle data into the new CandlestickSeries.
    chartMountAttempt,
  ]);

  return (
    <div className="w-full h-full min-h-0 flex flex-col bg-[#0B0B0D] select-none overflow-hidden" data-terminal-chart-root>
      {/* All Timeframes Selector Docked Evenly Above the Chart */}
      <div
        ref={timeframeBarRef}
        data-capture="tf-bar"
        style={leftOverlayRatio > 0 ? { paddingLeft: `${Math.max(0, Math.min(0.8, leftOverlayRatio)) * 100}%` } : undefined}
        className={`shrink-0 w-full bg-[#0F0F12] border-b border-white/[0.08] p-1 sm:p-1.5 flex gap-1 sm:gap-1.5 overflow-x-auto pm-no-scrollbar ${
          supportedTimeframes.length === 16
            ? 'sm:grid sm:overflow-x-visible grid-cols-4 sm:grid-cols-8 lg:grid-cols-[repeat(16,minmax(0,1fr))]'
            : supportedTimeframes.length === 15
            ? 'sm:grid sm:overflow-x-visible grid-cols-5 lg:grid-cols-[repeat(15,minmax(0,1fr))]'
            : supportedTimeframes.length === 14
            ? 'sm:grid sm:overflow-x-visible grid-cols-5 lg:grid-cols-[repeat(14,minmax(0,1fr))]'
            : supportedTimeframes.length <= 13
            ? 'sm:grid sm:overflow-x-visible grid-cols-4 sm:grid-cols-7 lg:flex lg:justify-start'
            : 'sm:flex sm:overflow-x-auto'
        }`}
      >
        {supportedTimeframes.map((tf) => {
          const active = timeframe === tf.value;
          return (
            <button
              key={tf.value}
              type="button"
              data-active={active ? '1' : '0'}
              onMouseEnter={() => onPrefetchTimeframe?.(tf.value)}
              onTouchStart={() => onPrefetchTimeframe?.(tf.value)}
              onClick={() => onSelectTimeframe(tf.value)}
              className={`min-h-[34px] sm:min-h-[38px] shrink-0 min-w-[48px] px-2.5 sm:px-2.5 flex items-center justify-center text-[11px] sm:text-xs font-mono font-semibold rounded-lg transition-all duration-150 ease-out active:scale-[0.97] whitespace-nowrap border ${
                supportedTimeframes.length > 13 && supportedTimeframes.length <= 16 ? 'sm:min-w-0 sm:w-full' : ''
              } ${
                active
                  ? 'bg-[#D99B38]/18 text-[#F5C970] border-[#EAB354]/45 shadow-sm'
                  : 'bg-[#0B0B0D]/80 text-stone-400 hover:text-[#F2F0EB] hover:bg-white/[0.06] active:bg-white/[0.1] border-white/[0.06]'
              }`}
            >
              {loading && active ? (
                <span
                  className="pm-tf-spin"
                  style={{ width: 13, height: 13, borderWidth: 2 }}
                  aria-label={`Memuat timeframe ${tf.label}`}
                />
              ) : (
                tf.label
              )}
            </button>
          );
        })}
      </div>

      <div className="pm-chart-stage relative w-full flex-1 min-h-[240px] min-w-0 overflow-hidden" data-chart-stage>
        <div ref={containerRef} className="absolute inset-0 w-full h-full touch-none" />
        <span className="pm-chart-feed-pill" title="Status data OHLCV">
          {ohlcvLabel ?? 'OHLCV LIVE'}
        </span>

        {/* Live Candle Close Countdown Docked Directly on Right Price Axis Under Price Level */}
        <div
          ref={countdownBadgeRef}
          data-capture="countdown"
          style={{ opacity: 0, top: '8px', right: '1px' }}
          title={`Sisa waktu tutup candle (${timeframe})`}
          className="absolute z-10 pointer-events-none px-1 py-[1px] rounded-xs bg-[#18181C]/95 border border-[#EAB354]/40 text-[#F5C970] font-mono text-[9.5px] sm:text-[10px] font-semibold tabular-nums text-center leading-tight shadow-sm whitespace-nowrap transition-[opacity] duration-150"
        >
          <span ref={countdownTextRef} />
        </div>

        {/* Loading Overlay */}
        {loading && safeCandles.length === 0 && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-[#0B0B0D]/80 pointer-events-none">
            <div className="pm-skeleton-candles" aria-hidden="true">
              {[0.42, 0.58, 0.35, 0.66, 0.5, 0.74, 0.46, 0.62, 0.39, 0.7, 0.55, 0.8, 0.44, 0.6, 0.37, 0.68, 0.52, 0.77, 0.47, 0.64].map(
                (h, i) => (
                  <span
                    key={i}
                    className={i % 3 === 0 ? 'is-up' : 'is-down'}
                    style={{ height: `${Math.round(h * 72)}px`, animationDelay: `${i * 55}ms` }}
                  />
                )
              )}
            </div>
            <div className="flex items-center gap-2.5 text-xs text-stone-300 font-mono px-3 py-1.5 rounded-md bg-[#121215]/95 border border-white/[0.08]">
              <span className="w-2 h-2 rounded-full bg-[#EAB354] animate-ping" />
              <span>Memuat candle {symbol} {timeframe}...</span>
            </div>
          </div>
        )}
        {loading && safeCandles.length > 0 && (
          <>
            {/* Veil tipis di atas chart saat berpindah timeframe; chart tetap interaktif */}
            <div className="pm-tf-veil absolute inset-0 z-10 pointer-events-none" data-capture="tf-loading-veil" />
            {/* Bar progres sweep di tepi atas stage */}
            <div className="absolute inset-x-3 top-1.5 z-20 pointer-events-none" data-capture="tf-loading-progress">
              <div className="pm-tf-progress" />
            </div>
            {/* Pill spinner + label timeframe tujuan */}
            <div
              className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 pointer-events-none flex items-center gap-2.5 px-3.5 py-2 rounded-lg bg-[#121215]/95 border border-[#EAB354]/40 shadow-lg"
              data-capture="tf-loading-pill"
            >
              <span className="pm-tf-spin" aria-hidden="true" />
              <span className="text-[11px] sm:text-xs text-[#F5C970] font-mono font-semibold tracking-wide whitespace-nowrap">
                Memuat {symbol} · {timeframe}
              </span>
            </div>
          </>
        )}

        {/* Empty State when asset has no bars on selected timeframe */}
        {!loading && !error && safeCandles.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0B0B0D]/85 p-6">
            <div className="max-w-sm text-center space-y-3">
              <p className="text-sm text-stone-300">
                Belum ada data candle untuk {symbol} pada timeframe {timeframe}.
              </p>
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[42px] px-5 py-2.5 rounded-xl bg-[#D99B38] hover:bg-[#EAB354] text-[#0B0B0D] text-sm font-semibold transition-colors"
              >
                Muat Ulang
              </button>
            </div>
          </div>
        )}

        {/* Chart engine errors are captured from effects and shown visibly (ErrorBoundary does not catch async effect failures). */}
        {chartRuntimeError && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0B0B0D]/95 p-6">
            <div className="max-w-lg rounded-2xl border border-red-400/25 bg-[#121215] p-6 text-center space-y-3">
              <p className="text-sm font-semibold text-red-300">Chart engine gagal dirender</p>
              <p className="text-xs text-stone-300 break-words">{chartRuntimeError}</p>
              <button
                type="button"
                onClick={() => { setChartRuntimeError(null); setChartMountAttempt((value) => value + 1); }}
                className="min-h-[48px] px-5 rounded-xl bg-[#D99B38] hover:bg-[#EAB354] text-[#0B0B0D] font-semibold"
              >
                Inisialisasi ulang chart
              </button>
            </div>
          </div>
        )}

        {/* Error State Overlay */}
        {error && safeCandles.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0B0B0D]/90 p-6">
            <div className="max-w-sm text-center space-y-3">
              <p className="text-sm font-medium text-red-400">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[42px] px-5 py-2.5 rounded-xl bg-[#D99B38] hover:bg-[#EAB354] text-[#0B0B0D] text-sm font-semibold transition-colors"
              >
                Retry Connection
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}));

TerminalChart.displayName = 'TerminalChart';
