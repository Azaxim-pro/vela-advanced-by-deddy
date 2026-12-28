import type { Candle } from '../types/market';
import { getIndicatorCalculationWindow } from './history.ts';
import type {
  LineValuePoint,
  PriceSource,
  VwapAnchorPeriod,
  VwapOutput,
  VwapPoint,
} from './types';

function normalizeVwapAnchor(raw: unknown): VwapAnchorPeriod {
  if (raw === 'week' || raw === 'month') return raw;
  return 'session';
}

export interface VwapSessionOptions {
  timeZone: string;
  startHour: number;
  startMinute: number;
}

// Intl.DateTimeFormat construction is expensive (~10 allocations each); the
// formatter only depends on the timezone, so cache one per timezone at module
// level instead of rebuilding it for every candle on every live tick.
const sessionFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getSessionFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = sessionFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    sessionFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function getSessionDayBucket(timeSec: number, options?: VwapSessionOptions): number {
  const timeZone = options?.timeZone ?? 'UTC';
  const startHour = Math.max(0, Math.min(23, Math.floor(options?.startHour ?? 0)));
  const startMinute = Math.max(0, Math.min(59, Math.floor(options?.startMinute ?? 0)));
  // Fast path: the default UTC-midnight anchor is a pure epoch-day computation.
  if (timeZone === 'UTC' && startHour === 0 && startMinute === 0) {
    return Math.floor(timeSec / 86_400);
  }
  try {
    const parts = getSessionFormatter(timeZone).formatToParts(new Date(timeSec * 1000));
    const o = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const year = Number(o.year);
    const month = Number(o.month);
    const day = Number(o.day);
    const hour = Number(o.hour);
    const minute = Number(o.minute);
    if (![year, month, day, hour, minute].every(Number.isFinite)) throw new Error('Invalid zoned date parts');
    let bucket = Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
    if (hour * 60 + minute < startHour * 60 + startMinute) bucket -= 1;
    return bucket;
  } catch {
    // A bad timezone setting must not break the indicator; fall back to UTC.
    return Math.floor(timeSec / 86_400);
  }
}

function normalizePriceSource(raw: unknown): PriceSource {
  switch (raw) {
    case 'open':
    case 'high':
    case 'low':
    case 'hl2':
    case 'hlc3':
    case 'ohlc4':
    case 'hlcc4':
    case 'close':
      return raw;
    default:
      return 'hlc3';
  }
}

function extractPriceSource(c: Candle, source: PriceSource): number {
  switch (source) {
    case 'open':
      return c.open;
    case 'high':
      return c.high;
    case 'low':
      return c.low;
    case 'hl2':
      return (c.high + c.low) / 2;
    case 'hlc3':
      return (c.high + c.low + c.close) / 3;
    case 'ohlc4':
      return (c.open + c.high + c.low + c.close) / 4;
    case 'hlcc4':
      return (c.high + c.low + c.close + c.close) / 4;
    default:
      return c.close;
  }
}

/**
 * Deterministic UTC anchor bucket matching TradingView Crypto VWAP resets:
 * - session: 00:00 UTC daily reset (07:00 WIB / 08:00 WITA)
 * - week: Monday 00:00 UTC weekly reset (1970-01-01 was Thursday -> +3 days offset)
 * - month: 1st day of UTC month at 00:00 UTC
 */
export function getVwapAnchorBucket(
  timeSec: number,
  anchor: VwapAnchorPeriod,
  sessionOptions?: VwapSessionOptions,
): number {
  if (anchor === 'week') {
    return Math.floor((timeSec + 3 * 86_400) / (7 * 86_400));
  }
  if (anchor === 'month') {
    const d = new Date(timeSec * 1000);
    return d.getUTCFullYear() * 12 + d.getUTCMonth();
  }
  return getSessionDayBucket(timeSec, sessionOptions);
}

/**
 * Canonical TradingView VWAP with 3 symmetric Standard Deviation Bands:
 *   vwap    = sum(src * vol) / sum(vol)
 *   stdev   = sqrt(max(0, sum(src^2 * vol) / sum(vol) - vwap^2))
 *   upper_k = vwap + mult_k * stdev
 *   lower_k = vwap - mult_k * stdev
 */
export function computeVwap(
  inputCandles: readonly Candle[],
  params: Record<string, number | boolean | string> = {},
  sessionOptions?: VwapSessionOptions,
): VwapOutput {
  const candles = getIndicatorCalculationWindow(inputCandles);
  const anchor = normalizeVwapAnchor(params.vwapAnchor);
  const source = normalizePriceSource(params.vwapSource);

  const clampMult = (val: unknown, fallback: number): number => {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(0.1, Math.min(10, num));
  };

  const mult1 = clampMult(params.vwapMult1, 1.0);
  const mult2 = clampMult(params.vwapMult2, 2.0);
  const mult3 = clampMult(params.vwapMult3, 3.0);

  const vwapSeries: LineValuePoint[] = [];
  const upper1Series: LineValuePoint[] = [];
  const lower1Series: LineValuePoint[] = [];
  const upper2Series: LineValuePoint[] = [];
  const lower2Series: LineValuePoint[] = [];
  const upper3Series: LineValuePoint[] = [];
  const lower3Series: LineValuePoint[] = [];
  const points: VwapPoint[] = [];

  if (candles.length === 0) {
    return {
      vwapSeries,
      upper1Series,
      lower1Series,
      upper2Series,
      lower2Series,
      upper3Series,
      lower3Series,
      points,
      latest: null,
    };
  }

  const hasTradeVolume = candles.some((candle) =>
    candle.volumeKind !== 'tick' && candle.volumeKind !== 'none' &&
    Number.isFinite(candle.volume) && candle.volume > 0,
  );
  const hasTickVolume = candles.some((candle) =>
    candle.volumeKind === 'tick' && Number.isFinite(candle.volume) && candle.volume > 0,
  );
  // Never combine tick counts with trade quantities. Prefer trade quantity if
  // a source changes volume semantics during the lookback; otherwise tick
  // volume is used as a visibly disclosed proxy.
  const selectedVolumeKind: 'trade' | 'tick' | 'none' = hasTradeVolume
    ? 'trade'
    : hasTickVolume ? 'tick' : 'none';

  let prevBucket: number | null = null;
  let sessionId = -1;
  let sumSrcVol = 0;
  let sumVol = 0;
  let sumSrc2Vol = 0;

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const timeSec = Number(c.time);
    if (
      !Number.isFinite(timeSec) ||
      timeSec <= 0 ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close)
    ) {
      continue;
    }

    const src = extractPriceSource(c, source);
    if (!Number.isFinite(src)) continue;

    const bucket = getVwapAnchorBucket(timeSec, anchor, sessionOptions);
    if (prevBucket === null || bucket !== prevBucket) {
      prevBucket = bucket;
      sessionId += 1;
      sumSrcVol = 0;
      sumVol = 0;
      sumSrc2Vol = 0;
    }

    const candleVolumeKind = c.volumeKind === 'tick' ? 'tick' : c.volumeKind === 'none' ? 'none' : 'trade';
    const vol = candleVolumeKind === selectedVolumeKind && Number.isFinite(c.volume) && c.volume > 0
      ? c.volume
      : 0;
    // A VWAP needs an observed weighting measure. Do not manufacture a
    // synthetic equal-weight average when the provider has no trade/tick volume. When the
    // current bar has no volume but the anchor already has valid observations,
    // the last valid VWAP remains the latest plotted value until a new weighted
    // bar arrives.
    if (vol <= 0) continue;
    sumSrcVol += src * vol;
    sumVol += vol;
    sumSrc2Vol += src * src * vol;

    const vwap = sumSrcVol / sumVol;
    const variance = sumVol > 0 ? Math.max(0, sumSrc2Vol / sumVol - vwap * vwap) : 0;
    const stdev = Math.sqrt(variance);

    const upper1 = vwap + mult1 * stdev;
    const lower1 = vwap - mult1 * stdev;
    const upper2 = vwap + mult2 * stdev;
    const lower2 = vwap - mult2 * stdev;
    const upper3 = vwap + mult3 * stdev;
    const lower3 = vwap - mult3 * stdev;

    if (
      !Number.isFinite(vwap) ||
      !Number.isFinite(upper1) ||
      !Number.isFinite(lower1) ||
      !Number.isFinite(upper2) ||
      !Number.isFinite(lower2) ||
      !Number.isFinite(upper3) ||
      !Number.isFinite(lower3)
    ) {
      continue;
    }

    const t = c.time;
    vwapSeries.push({ time: t, value: vwap });
    upper1Series.push({ time: t, value: upper1 });
    lower1Series.push({ time: t, value: lower1 });
    upper2Series.push({ time: t, value: upper2 });
    lower2Series.push({ time: t, value: lower2 });
    upper3Series.push({ time: t, value: upper3 });
    lower3Series.push({ time: t, value: lower3 });

    points.push({
      time: t,
      sessionId,
      vwap,
      stdev,
      upper1,
      lower1,
      upper2,
      lower2,
      upper3,
      lower3,
    });
  }

  return {
    vwapSeries,
    upper1Series,
    lower1Series,
    upper2Series,
    lower2Series,
    upper3Series,
    lower3Series,
    points,
    latest: points.length > 0 ? points[points.length - 1] : null,
  };
}
