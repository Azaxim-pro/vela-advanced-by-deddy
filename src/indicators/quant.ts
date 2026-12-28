// Institutional quant indicator library — deterministic, closed-bar computations.
// Every function is pure: same candles + params -> same output, no hidden state,
// no repainting (values only attach to the bar they are computed on).
import type { UTCTimestamp } from 'lightweight-charts';
import type { Candle } from '../types/market';
import type { IndicatorId, LineValuePoint, PriceSource } from './types';
import { INDICATOR_HISTORY_LIMIT } from './history';

export type QuantPoint = { time: UTCTimestamp; value: number };
export type QuantHistPoint = { time: UTCTimestamp; value: number; color: string };

export interface QuantOverlayOutput {
  lines: Record<string, QuantPoint[]>;
  // Horizontal price lines anchored to the main pane (pivot points, CPR, ...)
  priceLines?: Array<{ key: string; value: number; title: string; color: string }>;
}

export interface QuantPaneOutput {
  lines: Record<string, QuantPoint[]>;
  histogram?: QuantHistPoint[];
  levels?: number[];
}

export interface QuantLineStyle {
  color: string;
  width: number;
  steps?: boolean;
  pointMarkers?: boolean;
}

export const QUANT_OVERLAY_IDS: ReadonlySet<IndicatorId> = new Set<IndicatorId>([
  'ema_ribbon',
  'supertrend',
  'psar',
  'ichimoku',
  'donchian',
  'keltner',
  'regression_channel',
  'pivot_points',
  // core & extended overlays
  'sma',
  'ema',
  'dema',
  'tema',
  'hma',
  'vwma',
  'kama',
  't3',
  'chandelier_exit',
  'bb',
  'envelope',
]);

export const QUANT_PANE_ORDER: readonly IndicatorId[] = [
  'rsi',
  'macd',
  'adx_dmi',
  'atr',
  'cci',
  'williams_r',
  'stoch_rsi',
  'roc',
  'awesome_oscillator',
  'ultimate_oscillator',
  'tsi',
  'mfi',
  'obv',
  'cmf',
  'adl',
  'z_score',
  'hurst',
  'hist_volatility',
  // core & extended panes
  'volume_bars',
  'momentum',
  'trix',
  'dpo',
  'aroon',
  'vortex',
  'kst',
  'fisher',
  'coppock',
  'choppiness',
  'ulcer',
  'stddev',
  'cmo',
  'ppo',
  'pvo',
  'force_index',
  'elder_ray',
  'rvi',
  'bb_percent',
  'schaff_trend_cycle',
  'chaikin_oscillator',
  'ease_of_movement',
  'price_volume_trend',
];

export const QUANT_PANE_IDS: ReadonlySet<IndicatorId> = new Set<IndicatorId>(QUANT_PANE_ORDER);

export const QUANT_IDS: ReadonlySet<IndicatorId> = new Set<IndicatorId>([
  ...QUANT_OVERLAY_IDS,
  ...QUANT_PANE_IDS,
]);

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

type Num = number | null;

function clampIntParam(raw: unknown, fallback: number, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function clampFloatParam(raw: unknown, fallback: number, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function colorParam(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim()) ? raw.trim() : fallback;
}

function widthParam(raw: unknown, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(5, Math.round(num)));
}

function levelsParam(raw: unknown, fallback: number[]): number[] {
  if (typeof raw !== 'string') return fallback;
  const out: number[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const t = part.trim();
    if (!t) continue;
    const n = Number(t);
    if (!Number.isFinite(n) || Math.abs(n) > 1e9) continue;
    const key = n.toFixed(4);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(Number(n.toFixed(4)));
    if (out.length >= 10) break;
  }
  return out;
}

function computeSMA(values: number[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 0 || n < length) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i];
    if (i >= length) sum -= values[i - length];
    if (i >= length - 1) out[i] = sum / length;
  }
  return out;
}

function computeEMA(values: number[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 0 || n < length) return out;
  if (length === 1) {
    for (let i = 0; i < n; i++) out[i] = values[i];
    return out;
  }
  let sum = 0;
  for (let i = 0; i < length; i++) sum += values[i];
  let ema = sum / length;
  out[length - 1] = ema;
  const k = 2 / (length + 1);
  for (let i = length; i < n; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

// Wilder's smoothing (SMMA / RMA)
function computeRMA(values: number[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 0 || n < length) return out;
  let sum = 0;
  for (let i = 0; i < length; i++) sum += values[i];
  let rma = sum / length;
  out[length - 1] = rma;
  for (let i = length; i < n; i++) {
    rma = (rma * (length - 1) + values[i]) / length;
    out[i] = rma;
  }
  return out;
}

// SMA over a sparse (null-prefixed) series, keeping nulls.
function smaSparse(values: Num[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 0 || n < length) return out;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v === null || !Number.isFinite(v)) {
      // reset window semantics: restart accumulation at the gap
      sum = 0;
      count = 0;
      continue;
    }
    sum += v;
    count += 1;
    if (count > length) {
      // subtract the value that left the window
      const leftIdx = i - length;
      const lv = values[leftIdx];
      if (lv !== null && Number.isFinite(lv)) sum -= lv;
      count = length;
    }
    if (count === length) out[i] = sum / length;
  }
  return out;
}

function emaSparse(values: Num[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 0 || n < length) return out;
  let sum = 0;
  let count = 0;
  let ema: number | null = null;
  const k = 2 / (length + 1);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v === null || !Number.isFinite(v)) {
      continue;
    }
    if (ema === null) {
      sum += v;
      count += 1;
      if (count === length) {
        ema = sum / length;
        out[i] = ema;
      }
    } else {
      ema = v * k + ema * (1 - k);
      out[i] = ema;
    }
  }
  return out;
}

function trueRanges(candles: Candle[]): Num[] {
  const n = candles.length;
  const out: Num[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const pc = candles[i - 1].close;
    out[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
  }
  if (n > 0) out[0] = candles[0].high - candles[0].low;
  return out;
}

function highestHigh(candles: Candle[], from: number, to: number): number {
  let hh = -Infinity;
  for (let j = from; j <= to; j++) if (candles[j].high > hh) hh = candles[j].high;
  return hh;
}

function lowestLow(candles: Candle[], from: number, to: number): number {
  let ll = Infinity;
  for (let j = from; j <= to; j++) if (candles[j].low < ll) ll = candles[j].low;
  return ll;
}

function popStdev(values: Array<number | null>, sma: Num[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  for (let i = length - 1; i < n; i++) {
    const mean = sma[i];
    if (mean === null || !Number.isFinite(mean)) continue;
    let sumSq = 0;
    let ok = true;
    for (let j = i - length + 1; j <= i; j++) {
      const v = values[j];
      if (v === null || !Number.isFinite(v)) { ok = false; break; }
      const diff = v - mean;
      sumSq += diff * diff;
    }
    if (ok) out[i] = Math.sqrt(sumSq / length);
  }
  return out;
}

function sourceArr(candles: Candle[], source: PriceSource): number[] {
  return candles.map((c) => {
    switch (source) {
      case 'open': return c.open;
      case 'high': return c.high;
      case 'low': return c.low;
      case 'hl2': return (c.high + c.low) / 2;
      case 'hlc3': return (c.high + c.low + c.close) / 3;
      case 'ohlc4': return (c.open + c.high + c.low + c.close) / 4;
      case 'hlcc4': return (c.high + c.low + c.close + c.close) / 4;
      default: return c.close;
    }
  });
}

function toPoints(candles: Candle[], values: Num[]): QuantPoint[] {
  const pts: QuantPoint[] = [];
  for (let i = 0; i < candles.length; i++) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) pts.push({ time: candles[i].time as UTCTimestamp, value: v });
  }
  return pts;
}

function sanitize(candles: Candle[]): Candle[] {
  return candles.slice(-INDICATOR_HISTORY_LIMIT).filter(
    (c) =>
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.high >= c.low &&
      c.open > 0
  );
}

// ---------------------------------------------------------------------------
// OVERLAY COMPUTATIONS
// ---------------------------------------------------------------------------

function computeEmaRibbon(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const source = (typeof p.emaSource === 'string' ? p.emaSource : 'close') as PriceSource;
  const src = sourceArr(candles, source);
  const lines: Record<string, QuantPoint[]> = {};
  const defs: Array<[string, string, number]> = [
    ['ema9', 'ema9Color', 9],
    ['ema21', 'ema21Color', 21],
    ['ema50', 'ema50Color', 50],
    ['ema100', 'ema100Color', 100],
    ['ema200', 'ema200Color', 200],
  ];
  for (const [key, colorKey, defLen] of defs) {
    const show = p[`show${key.charAt(0).toUpperCase()}${key.slice(1)}`] !== false;
    if (!show) continue;
    const len = clampIntParam(p[`${key}Length`], defLen, 2, INDICATOR_HISTORY_LIMIT);
    const values = computeEMA(src, len);
    lines[key] = toPoints(candles, values);
    void colorKey;
  }
  void colorParam; // colors handled in specs
  return { lines };
}

function computeSuperTrend(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const period = clampIntParam(p.stPeriod, 10, 2, 200);
  const mult = clampFloatParam(p.stMultiplier, 3.0, 0.1, 20);
  const n = candles.length;
  const atr = computeRMA(trueRanges(candles).map((v) => (v === null ? 0 : v)), period);
  const bull: QuantPoint[] = [];
  const bear: QuantPoint[] = [];
  if (n < period + 1) return { lines: { bull, bear } };
  let direction = 1; // 1 up, -1 down
  let prevUpper = Infinity;
  let prevLower = -Infinity;
  let prevClose = candles[period - 1].close;
  for (let i = period; i < n; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + mult * a;
    const basicLower = hl2 - mult * a;
    // Classic clamp rules
    const upper = basicUpper < prevUpper || prevClose > prevUpper ? basicUpper : prevUpper;
    const lower = basicLower > prevLower || prevClose < prevLower ? basicLower : prevLower;
    const close = candles[i].close;
    if (direction === 1 && close < lower) direction = -1;
    else if (direction === -1 && close > upper) direction = 1;
    const value = direction === 1 ? lower : upper;
    const point: QuantPoint = { time: candles[i].time as UTCTimestamp, value };
    (direction === 1 ? bull : bear).push(point);
    prevUpper = upper;
    prevLower = lower;
    prevClose = close;
  }
  // Carry the switch point into both series so lines meet cleanly
  return { lines: { bull, bear } };
}

function computePsar(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const step = clampFloatParam(p.psarStep, 0.02, 0.001, 1);
  const maxAf = clampFloatParam(p.psarMax, 0.2, 0.01, 5);
  const n = candles.length;
  const up: QuantPoint[] = [];
  const down: QuantPoint[] = [];
  if (n < 3) return { lines: { up, down } };
  let bull = candles[1].close >= candles[0].close;
  let sar = bull ? Math.min(candles[0].low, candles[1].low) : Math.max(candles[0].high, candles[1].high);
  let ep = bull ? Math.max(candles[0].high, candles[1].high) : Math.min(candles[0].low, candles[1].low);
  let af = step;
  for (let i = 2; i < n; i++) {
    const prevSar = sar;
    sar = prevSar + af * (ep - prevSar);
    if (bull) {
      sar = Math.min(sar, candles[i - 1].low, candles[i - 2].low);
      if (candles[i].low < sar) {
        bull = false;
        sar = ep;
        ep = candles[i].low;
        af = step;
      } else if (candles[i].high > ep) {
        ep = candles[i].high;
        af = Math.min(maxAf, af + step);
      }
    } else {
      sar = Math.max(sar, candles[i - 1].high, candles[i - 2].high);
      if (candles[i].high > sar) {
        bull = true;
        sar = ep;
        ep = candles[i].high;
        af = step;
      } else if (candles[i].low < ep) {
        ep = candles[i].low;
        af = Math.min(maxAf, af + step);
      }
    }
    const point: QuantPoint = { time: candles[i].time as UTCTimestamp, value: sar };
    (bull ? up : down).push(point);
  }
  return { lines: { up, down } };
}

function computeIchimoku(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const tenkanLen = clampIntParam(p.ichiTenkan, 9, 1, 200);
  const kijunLen = clampIntParam(p.ichiKijun, 26, 1, INDICATOR_HISTORY_LIMIT);
  const senkouLen = clampIntParam(p.ichiSenkou, 52, 1, INDICATOR_HISTORY_LIMIT);
  const disp = clampIntParam(p.ichiDisp, 26, 1, 200);
  const showChikou = p.ichiShowChikou !== false;
  const n = candles.length;
  const lines: Record<string, QuantPoint[]> = { tenkan: [], kijun: [], senkouA: [], senkouB: [] };
  if (showChikou) lines.chikou = [];
  if (n < Math.max(tenkanLen, kijunLen, senkouLen)) return { lines };
  const interval = n >= 2 ? Math.max(1, Number(candles[n - 1].time) - Number(candles[n - 2].time)) : 86400;
  const donchianMid = (len: number): Num[] => {
    const out: Num[] = new Array(n).fill(null);
    for (let i = len - 1; i < n; i++) {
      out[i] = (highestHigh(candles, i - len + 1, i) + lowestLow(candles, i - len + 1, i)) / 2;
    }
    return out;
  };
  const tenkan = donchianMid(tenkanLen);
  const kijun = donchianMid(kijunLen);
  const senkouBBase = donchianMid(senkouLen);
  for (let i = 0; i < n; i++) {
    const t = candles[i].time as UTCTimestamp;
    if (tenkan[i] !== null) lines.tenkan.push({ time: t, value: tenkan[i]! });
    if (kijun[i] !== null) lines.kijun.push({ time: t, value: kijun[i]! });
    // Senkou A/B plotted disp bars into the future
    if (tenkan[i] !== null && kijun[i] !== null) {
      lines.senkouA.push({ time: (Number(t) + disp * interval) as UTCTimestamp, value: (tenkan[i]! + kijun[i]!) / 2 });
    }
    if (senkouBBase[i] !== null) {
      lines.senkouB.push({ time: (Number(t) + disp * interval) as UTCTimestamp, value: senkouBBase[i]! });
    }
    if (showChikou) {
      const pastIdx = i - disp;
      if (pastIdx >= 0) {
        lines.chikou.push({ time: t, value: candles[pastIdx].close });
      }
    }
  }
  return { lines };
}

function computeDonchian(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const len = clampIntParam(p.dcLength, 20, 2, 300);
  const showBasis = p.dcShowBasis !== false;
  const n = candles.length;
  const upper: QuantPoint[] = [];
  const lower: QuantPoint[] = [];
  const basis: QuantPoint[] = [];
  for (let i = len - 1; i < n; i++) {
    const hh = highestHigh(candles, i - len + 1, i);
    const ll = lowestLow(candles, i - len + 1, i);
    const t = candles[i].time as UTCTimestamp;
    upper.push({ time: t, value: hh });
    lower.push({ time: t, value: ll });
    if (showBasis) basis.push({ time: t, value: (hh + ll) / 2 });
  }
  const lines: Record<string, QuantPoint[]> = { upper, lower };
  if (showBasis) lines.basis = basis;
  return { lines };
}

function computeKeltner(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const len = clampIntParam(p.kcLength, 20, 2, 300);
  const atrPeriod = clampIntParam(p.kcAtrPeriod, 14, 1, 200);
  const mult = clampFloatParam(p.kcMultiplier, 2.0, 0.1, 20);
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const basis = computeEMA(closes, len);
  const atr = computeRMA(trueRanges(candles).map((v) => (v === null ? 0 : v)), atrPeriod);
  const upper: QuantPoint[] = [];
  const lower: QuantPoint[] = [];
  const basisPts: QuantPoint[] = [];
  for (let i = 0; i < n; i++) {
    const b = basis[i];
    const a = atr[i];
    if (b === null || a === null) continue;
    const t = candles[i].time as UTCTimestamp;
    basisPts.push({ time: t, value: b });
    upper.push({ time: t, value: b + mult * a });
    lower.push({ time: t, value: b - mult * a });
  }
  return { lines: { basis: basisPts, upper, lower } };
}

function computeRegressionChannel(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const len = clampIntParam(p.rcLength, 100, 10, INDICATOR_HISTORY_LIMIT);
  const mult = clampFloatParam(p.rcMultiplier, 2.0, 0.1, 10);
  const n = candles.length;
  if (n < len) return { lines: { mid: [], upper: [], lower: [] } };
  // Least squares over the last `len` closes (x = 0..len-1)
  const start = n - len;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (let i = 0; i < len; i++) {
    const y = candles[start + i].close;
    sx += i; sy += y; sxy += i * y; sxx += i * i;
  }
  const slope = (len * sxy - sx * sy) / (len * sxx - sx * sx);
  const intercept = (sy - slope * sx) / len;
  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const resid = candles[start + i].close - (intercept + slope * i);
    sumSq += resid * resid;
  }
  const sigma = Math.sqrt(sumSq / len);
  const t0 = candles[start].time as UTCTimestamp;
  const t1 = candles[n - 1].time as UTCTimestamp;
  const mid: QuantPoint[] = [
    { time: t0, value: intercept },
    { time: t1, value: intercept + slope * (len - 1) },
  ];
  const upper: QuantPoint[] = mid.map((pt) => ({ time: pt.time, value: pt.value + mult * sigma }));
  const lower: QuantPoint[] = mid.map((pt) => ({ time: pt.time, value: pt.value - mult * sigma }));
  return { lines: { mid, upper, lower } };
}

function computePivotPoints(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const typeRaw = typeof p.ppType === 'string' ? p.ppType : 'classic';
  const ppColor = colorParam(p.ppPColor, '#E8C67D');
  const rColor = colorParam(p.ppRColor, '#F27D86');
  const sColor = colorParam(p.ppSColor, '#6EB5FF');
  const cprColor = colorParam(p.ppCprColor, '#B48EF0');
  const showCpr = p.ppShowCpr !== false;
  const DAY = 86400_000;
  const n = candles.length;
  if (n < 2) return { lines: {}, priceLines: [] };
  const lastTime = Number(candles[n - 1].time);
  const currentDay = Math.floor(lastTime / DAY);
  // collect buckets for the current day and the previous day
  let prevHigh = -Infinity, prevLow = Infinity, prevClose = 0, prevCount = 0;
  let curHigh = -Infinity, curLow = Infinity, curClose = 0, curCount = 0;
  for (const c of candles) {
    const day = Math.floor(Number(c.time) / DAY);
    if (day === currentDay) { curHigh = Math.max(curHigh, c.high); curLow = Math.min(curLow, c.low); curClose = c.close; curCount++; }
    else if (day === currentDay - 1) { prevHigh = Math.max(prevHigh, c.high); prevLow = Math.min(prevLow, c.low); prevClose = c.close; prevCount++; }
  }
  let h: number, l: number, c: number;
  if (prevCount > 0 && prevHigh > prevLow) {
    h = prevHigh; l = prevLow; c = prevClose;
  } else if (curCount > 1 && curHigh > curLow) {
    h = curHigh; l = curLow; c = curClose;
  } else {
    return { lines: {}, priceLines: [] };
  }
  const range = h - l;
  const priceLines: NonNullable<QuantOverlayOutput['priceLines']> = [];
  const push = (key: string, value: number, title: string, color: string) => {
    if (Number.isFinite(value)) priceLines.push({ key, value, title, color });
  };
  if (typeRaw === 'fibonacci') {
    const pivot = (h + l + c) / 3;
    push('p', pivot, 'P', ppColor);
    push('r1', pivot + 0.382 * range, 'R1', rColor);
    push('r2', pivot + 0.618 * range, 'R2', rColor);
    push('r3', pivot + 1.0 * range, 'R3', rColor);
    push('s1', pivot - 0.382 * range, 'S1', sColor);
    push('s2', pivot - 0.618 * range, 'S2', sColor);
    push('s3', pivot - 1.0 * range, 'S3', sColor);
  } else if (typeRaw === 'camarilla') {
    push('r1', c + 1.1 * range / 12, 'R1', rColor);
    push('r2', c + 1.1 * range / 6, 'R2', rColor);
    push('r3', c + 1.1 * range / 4, 'R3', rColor);
    push('r4', c + 1.1 * range / 2, 'R4', rColor);
    push('s1', c - 1.1 * range / 12, 'S1', sColor);
    push('s2', c - 1.1 * range / 6, 'S2', sColor);
    push('s3', c - 1.1 * range / 4, 'S3', sColor);
    push('s4', c - 1.1 * range / 2, 'S4', sColor);
  } else {
    const pivot = (h + l + c) / 3;
    push('p', pivot, 'P', ppColor);
    push('r1', 2 * pivot - l, 'R1', rColor);
    push('r2', pivot + range, 'R2', rColor);
    push('r3', h + 2 * (pivot - l), 'R3', rColor);
    push('s1', 2 * pivot - h, 'S1', sColor);
    push('s2', pivot - range, 'S2', sColor);
    push('s3', l - 2 * (h - pivot), 'S3', sColor);
  }
  if (showCpr) {
    const pivot = (h + l + c) / 3;
    const bc = (h + l) / 2;
    const tc = 2 * pivot - bc;
    push('bc', bc, 'BC', cprColor);
    push('tc', tc, 'TC', cprColor);
  }
  return { lines: {}, priceLines };
}

// ---------------------------------------------------------------------------
// PANE COMPUTATIONS
// ---------------------------------------------------------------------------

function computeRsiPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.rsiPeriod, 14, 2, 200);
  const maLen = clampIntParam(p.rsiMaLength, 0, 0, 200);
  const n = candles.length;
  const gains: number[] = [0];
  const losses: number[] = [0];
  for (let i = 1; i < n; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    gains.push(diff > 0 ? diff : 0);
    losses.push(diff < 0 ? -diff : 0);
  }
  const avgGain = computeRMA(gains, period);
  const avgLoss = computeRMA(losses, period);
  const rsi: Num[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const g = avgGain[i];
    const l = avgLoss[i];
    if (g === null || l === null) continue;
    rsi[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  const lines: Record<string, QuantPoint[]> = { rsi: toPoints(candles, rsi) };
  if (maLen >= 2) {
    lines.ma = toPoints(candles, smaSparse(rsi, maLen));
  }
  return { lines, levels: levelsParam(p.rsiLevels, [30, 70]) };
}

function computeMacdPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const fast = clampIntParam(p.macdFast, 12, 2, 200);
  const slow = clampIntParam(p.macdSlow, 26, 3, INDICATOR_HISTORY_LIMIT);
  const signal = clampIntParam(p.macdSignal, 9, 1, 200);
  const closes = candles.map((c) => c.close);
  const emaFast = computeEMA(closes, fast);
  const emaSlow = computeEMA(closes, slow);
  const n = candles.length;
  const macdArr: Num[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const f = emaFast[i];
    const s = emaSlow[i];
    if (f !== null && s !== null) macdArr[i] = f - s;
  }
  const signalArr = emaSparse(macdArr, signal);
  const lines: Record<string, QuantPoint[]> = {
    macd: toPoints(candles, macdArr),
    signal: toPoints(candles, signalArr),
  };
  const histogram: QuantHistPoint[] = [];
  for (let i = 0; i < n; i++) {
    const m = macdArr[i];
    const s = signalArr[i];
    if (m === null || s === null) continue;
    const hist = m - s;
    histogram.push({
      time: candles[i].time as UTCTimestamp,
      value: hist,
      color: hist >= 0 ? colorParam(p.macdHistUpColor, '#26A69A') : colorParam(p.macdHistDownColor, '#EF5350'),
    });
  }
  return { lines, histogram, levels: levelsParam(p.macdLevels, [0]) };
}

function computeAtrPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.atrPanePeriod, 14, 1, 200);
  const n = candles.length;
  const values = computeRMA(trueRanges(candles).map((v) => (v === null ? 0 : v)), period);
  return { lines: { atr: toPoints(candles, values) }, levels: [] };
}

function computeAdxDmiPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.adxPeriod, 14, 2, 100);
  const smooth = clampIntParam(p.adxSmoothPeriod, 14, 2, 100);
  const n = candles.length;
  const plusDM: number[] = [0];
  const minusDM: number[] = [0];
  const trRaw = trueRanges(candles);
  for (let i = 1; i < n; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }
  // All three series are indexed j = 0..n-2 where index j corresponds to candle j+1.
  const trS = computeRMA(trRaw.slice(1).map((v) => v ?? 0), period);
  const plusS = computeRMA(plusDM.slice(1), period);
  const minusS = computeRMA(minusDM.slice(1), period);
  const dx: number[] = [];
  const dxCandle: number[] = [];
  for (let j = 0; j < n - 1; j++) {
    const ts = trS[j];
    const tp = plusS[j];
    const tm = minusS[j];
    if (ts === null || tp === null || tm === null) continue;
    const diP = ts === 0 ? 0 : (100 * tp) / ts;
    const diM = ts === 0 ? 0 : (100 * tm) / ts;
    const denom = diP + diM;
    dx.push(denom === 0 ? 0 : (100 * Math.abs(diP - diM)) / denom);
    dxCandle.push(j + 1);
  }
  const adxArr = computeRMA(dx, smooth);
  const lines: Record<string, QuantPoint[]> = { adx: [], diPlus: [], diMinus: [] };
  for (let j = 0; j < dxCandle.length; j++) {
    const i = dxCandle[j];
    const ts = trS[i - 1];
    const tp = plusS[i - 1];
    const tm = minusS[i - 1];
    if (ts === null || tp === null || tm === null) continue;
    const a = adxArr[j];
    const t = candles[i].time as UTCTimestamp;
    if (a !== null) lines.adx.push({ time: t, value: a });
    lines.diPlus.push({ time: t, value: ts === 0 ? 0 : (100 * tp) / ts });
    lines.diMinus.push({ time: t, value: ts === 0 ? 0 : (100 * tm) / ts });
  }
  return { lines, levels: levelsParam(p.adxLevels, [25]) };
}

function computeCciPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.cciPeriod, 20, 2, 200);
  const n = candles.length;
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const sma = computeSMA(tp, period);
  const cci: Num[] = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    const mean = sma[i];
    if (mean === null) continue;
    let meanDev = 0;
    for (let j = i - period + 1; j <= i; j++) meanDev += Math.abs(tp[j] - mean);
    meanDev /= period;
    cci[i] = meanDev === 0 ? 0 : (tp[i] - mean) / (0.015 * meanDev);
  }
  return { lines: { cci: toPoints(candles, cci) }, levels: levelsParam(p.cciLevels, [-100, 100]) };
}

function computeWilliamsPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.wrPeriod, 14, 2, 200);
  const n = candles.length;
  const wr: Num[] = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    const hh = highestHigh(candles, i - period + 1, i);
    const ll = lowestLow(candles, i - period + 1, i);
    const denom = hh - ll;
    wr[i] = denom === 0 ? -50 : (-100 * (hh - candles[i].close)) / denom;
  }
  return { lines: { wr: toPoints(candles, wr) }, levels: levelsParam(p.wrLevels, [-80, -20]) };
}

function computeStochRsiPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const rsiPeriod = clampIntParam(p.rsrRsiPeriod, 14, 2, 200);
  const stochPeriod = clampIntParam(p.rsrStochPeriod, 14, 2, 200);
  const kLen = clampIntParam(p.rsrKPeriod, 3, 1, 50);
  const dLen = clampIntParam(p.rsrDPeriod, 3, 1, 50);
  const n = candles.length;
  const gains: number[] = [0];
  const losses: number[] = [0];
  for (let i = 1; i < n; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    gains.push(diff > 0 ? diff : 0);
    losses.push(diff < 0 ? -diff : 0);
  }
  const rsi = (() => {
    const g = computeRMA(gains, rsiPeriod);
    const l = computeRMA(losses, rsiPeriod);
    const out: Num[] = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const gv = g[i];
      const lv = l[i];
      if (gv === null || lv === null) continue;
      out[i] = lv === 0 ? 100 : 100 - 100 / (1 + gv / lv);
    }
    return out;
  })();
  const raw: Num[] = new Array(n).fill(null);
  for (let i = rsiPeriod + stochPeriod - 2; i < n; i++) {
    const rv = rsi[i];
    if (rv === null) continue;
    let hh = -Infinity;
    let ll = Infinity;
    let ok = true;
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      const v = rsi[j];
      if (v === null) { ok = false; break; }
      if (v > hh) hh = v;
      if (v < ll) ll = v;
    }
    if (!ok) continue;
    raw[i] = hh - ll <= 1e-9 ? 50 : ((rv - ll) / (hh - ll)) * 100;
  }
  const k = smaSparse(raw, kLen);
  const d = smaSparse(k, dLen);
  return {
    lines: { k: toPoints(candles, k), d: toPoints(candles, d) },
    levels: levelsParam(p.rsrLevels, [20, 80]),
  };
}

function computeRocPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.rocPeriod, 12, 1, 200);
  const n = candles.length;
  const roc: Num[] = new Array(n).fill(null);
  for (let i = period; i < n; i++) {
    const base = candles[i - period].close;
    if (base > 0) roc[i] = (100 * (candles[i].close - base)) / base;
  }
  return { lines: { roc: toPoints(candles, roc) }, levels: levelsParam(p.rocLevels, [0]) };
}

function computeAOPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const fast = clampIntParam(p.aoFast, 5, 2, 100);
  const slow = clampIntParam(p.aoSlow, 34, 3, 200);
  const n = candles.length;
  const median = candles.map((c) => (c.high + c.low) / 2);
  const smaF = computeSMA(median, fast);
  const smaS = computeSMA(median, slow);
  const histogram: QuantHistPoint[] = [];
  const bullColor = colorParam(p.aoBullColor, '#26A69A');
  const bearColor = colorParam(p.aoBearColor, '#EF5350');
  let prev: number | null = null;
  for (let i = 0; i < n; i++) {
    const f = smaF[i];
    const s = smaS[i];
    if (f === null || s === null) continue;
    const value = f - s;
    const color = prev !== null && value < prev ? bearColor : bullColor;
    histogram.push({ time: candles[i].time as UTCTimestamp, value, color });
    prev = value;
  }
  return { lines: {}, histogram, levels: levelsParam(p.aoLevels, [0]) };
}

function computeUOPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const p1 = clampIntParam(p.uoFast, 7, 2, 100);
  const p2 = clampIntParam(p.uoMid, 14, 3, 150);
  const p3 = clampIntParam(p.uoSlow, 28, 4, 300);
  const n = candles.length;
  const bp: number[] = [];
  const tr: number[] = [];
  for (let i = 1; i < n; i++) {
    const pc = candles[i - 1].close;
    bp.push(candles[i].close - Math.min(candles[i].low, pc));
    tr.push(Math.max(candles[i].high, pc) - Math.min(candles[i].low, pc));
  }
  const windowSum = (arr: number[], len: number, i: number): number | null => {
    // i is index into bp/tr (0-based over candle 1..n-1)
    if (i + 1 < len) return null;
    let s = 0;
    for (let j = i - len + 1; j <= i; j++) s += arr[j];
    return s;
  };
  const uo: Num[] = new Array(n).fill(null);
  for (let i = 0; i < n - 1; i++) {
    const s1 = windowSum(bp, p1, i);
    const t1 = windowSum(tr, p1, i);
    const s2 = windowSum(bp, p2, i);
    const t2 = windowSum(tr, p2, i);
    const s3 = windowSum(bp, p3, i);
    const t3 = windowSum(tr, p3, i);
    if (s1 === null || t1 === null || s2 === null || t2 === null || s3 === null || t3 === null) continue;
    if (t1 === 0 || t2 === 0 || t3 === 0) continue;
    const a1 = s1 / t1;
    const a2 = s2 / t2;
    const a3 = s3 / t3;
    uo[i + 1] = (100 * (4 * a1 + 2 * a2 + a3)) / 7;
  }
  return { lines: { uo: toPoints(candles, uo) }, levels: levelsParam(p.uoLevels, [30, 70]) };
}

function computeTsiPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const longLen = clampIntParam(p.tsiLong, 25, 2, 200);
  const shortLen = clampIntParam(p.tsiShort, 13, 1, 100);
  const sigLen = clampIntParam(p.tsiSignal, 13, 1, 100);
  const n = candles.length;
  const mom: Num[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) mom[i] = candles[i].close - candles[i - 1].close;
  const momDense: Num[] = mom;
  const ema1 = emaSparse(momDense, longLen);
  const ema2 = emaSparse(ema1, shortLen);
  const absMom: Num[] = mom.map((v) => (v === null ? null : Math.abs(v)));
  const abs1 = emaSparse(absMom, longLen);
  const abs2 = emaSparse(abs1, shortLen);
  const tsi: Num[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const num = ema2[i];
    const den = abs2[i];
    if (num === null || den === null || den === 0) continue;
    tsi[i] = (100 * num) / den;
  }
  const signal = emaSparse(tsi, sigLen);
  return { lines: { tsi: toPoints(candles, tsi), signal: toPoints(candles, signal) }, levels: levelsParam(p.tsiLevels, [0]) };
}

function computeMfiPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.mfiPeriod, 14, 2, 200);
  const n = candles.length;
  const mfi: Num[] = new Array(n).fill(null);
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  for (let i = period; i < n; i++) {
    let pos = 0;
    let neg = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const vol = candles[j].volume ?? 0;
      const flow = tp[j] * vol;
      const delta = tp[j] - tp[j - 1];
      if (delta >= 0) pos += flow; else neg += -flow;
    }
    if (pos + neg <= 0) { mfi[i] = 50; continue; }
    mfi[i] = 100 - 100 / (1 + pos / neg);
  }
  return { lines: { mfi: toPoints(candles, mfi) }, levels: levelsParam(p.mfiLevels, [20, 80]) };
}

function computeObvPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const n = candles.length;
  const obv: Num[] = new Array(n).fill(null);
  let acc = 0;
  obv[0] = 0;
  for (let i = 1; i < n; i++) {
    const vol = candles[i].volume ?? 0;
    if (candles[i].close > candles[i - 1].close) acc += vol;
    else if (candles[i].close < candles[i - 1].close) acc -= vol;
    obv[i] = acc;
  }
  void p;
  return { lines: { obv: toPoints(candles, obv) }, levels: [] };
}

function computeCmfPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.cmfPeriod, 20, 2, 200);
  const n = candles.length;
  const cmf: Num[] = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    let mfvSum = 0;
    let volSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const c = candles[j];
      const vol = c.volume ?? 0;
      const denom = c.high - c.low;
      const mfv = denom === 0 ? 0 : (((c.close - c.low) - (c.high - c.close)) / denom) * vol;
      mfvSum += mfv;
      volSum += vol;
    }
    cmf[i] = volSum === 0 ? 0 : mfvSum / volSum;
  }
  return { lines: { cmf: toPoints(candles, cmf) }, levels: levelsParam(p.cmfLevels, [0]) };
}

function computeAdlPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const n = candles.length;
  const adl: Num[] = new Array(n).fill(null);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const denom = c.high - c.low;
    const mfv = denom === 0 ? 0 : (((c.close - c.low) - (c.high - c.close)) / denom) * (c.volume ?? 0);
    acc += mfv;
    adl[i] = acc;
  }
  void p;
  return { lines: { adl: toPoints(candles, adl) }, levels: [] };
}

function computeZScorePane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.zPeriod, 20, 2, 300);
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const sma = computeSMA(closes, period);
  const sd = popStdev(closes.map((v) => v as number | null), sma, period);
  const z: Num[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const m = sma[i];
    const s = sd[i];
    if (m === null || s === null || s === 0) continue;
    z[i] = (closes[i] - m) / s;
  }
  return { lines: { z: toPoints(candles, z) }, levels: levelsParam(p.zLevels, [-2, 2]) };
}

const HURST_LAGS = [8, 16, 32] as const;

function computeHurstPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const window = clampIntParam(p.huWindow, 128, 64, INDICATOR_HISTORY_LIMIT);
  const n = candles.length;
  const hurst: Num[] = new Array(n).fill(null);
  if (n < window + 1) return { lines: { hurst: toPoints(candles, hurst) }, levels: levelsParam(p.huLevels, [0.5]) };
  const logRet: number[] = [0];
  for (let i = 1; i < n; i++) {
    const prev = candles[i - 1].close;
    logRet.push(prev > 0 ? Math.log(candles[i].close / prev) : 0);
  }
  for (let i = window; i < n; i++) {
    const r = logRet.slice(i - window + 1, i + 1); // window-1 returns
    const len = r.length;
    const xs: number[] = [];
    const ys: number[] = [];
    for (const lag of HURST_LAGS) {
      if (lag * 2 > len) continue;
      const segments = Math.floor(len / lag);
      if (segments < 2) continue;
      let rsSum = 0;
      let used = 0;
      for (let s = 0; s < segments; s++) {
        const seg = r.slice(s * lag, (s + 1) * lag);
        const mean = seg.reduce((a, b) => a + b, 0) / lag;
        let cum = 0;
        let min = Infinity;
        let max = -Infinity;
        let sumSq = 0;
        for (const v of seg) {
          const d = v - mean;
          cum += d;
          if (cum < min) min = cum;
          if (cum > max) max = cum;
          sumSq += d * d;
        }
        const stdev = Math.sqrt(sumSq / lag);
        if (stdev <= 1e-12) continue;
        rsSum += (max - min) / stdev;
        used += 1;
      }
      if (used === 0) continue;
      xs.push(Math.log(lag));
      ys.push(Math.log(rsSum / used));
    }
    if (xs.length < 2) continue;
    // least squares slope
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let k = 0; k < xs.length; k++) {
      sx += xs[k]; sy += ys[k]; sxy += xs[k] * ys[k]; sxx += xs[k] * xs[k];
    }
    const denom = xs.length * sxx - sx * sx;
    if (denom === 0) continue;
    const slope = (xs.length * sxy - sx * sy) / denom;
    hurst[i] = Math.max(0, Math.min(1, slope));
  }
  return { lines: { hurst: toPoints(candles, hurst) }, levels: levelsParam(p.huLevels, [0.5]) };
}

function computeHistVolPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.hvPeriod, 20, 2, 300);
  const annual = clampIntParam(p.hvAnnualization, 365, 1, 8760);
  const n = candles.length;
  const logRet: Num[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const prev = candles[i - 1].close;
    if (prev > 0) logRet[i] = Math.log(candles[i].close / prev);
  }
  const dense: number[] = [];
  const idxMap: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = logRet[i];
    if (v !== null) { dense.push(v); idxMap.push(i); }
  }
  const hv: Num[] = new Array(n).fill(null);
  for (let k = period; k <= dense.length; k++) {
    const i = idxMap[k - 1];
    let sum = 0;
    let sumSq = 0;
    for (let j = k - period; j < k; j++) {
      sum += dense[j];
      sumSq += dense[j] * dense[j];
    }
    const mean = sum / period;
    const variance = sumSq / period - mean * mean;
    hv[i] = Math.sqrt(Math.max(0, variance)) * Math.sqrt(annual) * 100;
  }
  return { lines: { hv: toPoints(candles, hv) }, levels: [] };
}

// ---------------------------------------------------------------------------
// Core and extended indicators (SMA, EMA, BB, Envelope, Volume, Momentum,
// TRIX, DPO, Aroon, Vortex, KST, Fisher, Coppock, Choppiness, Ulcer, StdDev)
// ---------------------------------------------------------------------------

function wmaSparse(values: Num[], length: number): Num[] {
  const n = values.length;
  const out: Num[] = new Array(n).fill(null);
  if (length <= 0 || n < length) return out;
  const denom = (length * (length + 1)) / 2;
  for (let i = length - 1; i < n; i++) {
    let sum = 0;
    let ok = true;
    for (let k = 0; k < length; k++) {
      const v = values[i - k];
      if (v === null) { ok = false; break; }
      sum += v * (length - k);
    }
    if (ok) out[i] = sum / denom;
  }
  return out;
}

function computeSmaOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const len = clampIntParam(p.smaLength, 20, 1, INDICATOR_HISTORY_LIMIT);
  const values = computeSMA(candles.map((c) => c.close), len);
  return { lines: { sma: toPoints(candles, values) } };
}

function computeEmaOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const len = clampIntParam(p.emaLength, 21, 1, INDICATOR_HISTORY_LIMIT);
  const values = computeEMA(candles.map((c) => c.close), len);
  return { lines: { ema: toPoints(candles, values) } };
}

function computeDemaOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const length = clampIntParam(p.demaLength, 21, 1, INDICATOR_HISTORY_LIMIT);
  const first = computeEMA(candles.map((c) => c.close), length);
  const second = emaSparse(first, length);
  const values: Num[] = first.map((value, index) => value === null || second[index] === null
    ? null
    : (2 * value) - (second[index] as number));
  return { lines: { dema: toPoints(candles, values) } };
}

function computeTemaOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const length = clampIntParam(p.temaLength, 21, 1, INDICATOR_HISTORY_LIMIT);
  const first = computeEMA(candles.map((c) => c.close), length);
  const second = emaSparse(first, length);
  const third = emaSparse(second, length);
  const values: Num[] = first.map((value, index) => value === null || second[index] === null || third[index] === null
    ? null
    : (3 * value) - (3 * (second[index] as number)) + (third[index] as number));
  return { lines: { tema: toPoints(candles, values) } };
}

function computeHmaOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const length = clampIntParam(p.hmaLength, 21, 2, INDICATOR_HISTORY_LIMIT);
  const halfLength = Math.max(1, Math.floor(length / 2));
  const rootLength = Math.max(1, Math.floor(Math.sqrt(length)));
  const values = candles.map((c) => c.close);
  const halfWma = wmaSparse(values, halfLength);
  const fullWma = wmaSparse(values, length);
  const raw: Num[] = values.map((_, index) => halfWma[index] === null || fullWma[index] === null
    ? null
    : (2 * (halfWma[index] as number)) - (fullWma[index] as number));
  return { lines: { hma: toPoints(candles, wmaSparse(raw, rootLength)) } };
}

function computeVwmaOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const length = clampIntParam(p.vwmaLength, 20, 1, INDICATOR_HISTORY_LIMIT);
  const values: Num[] = new Array(candles.length).fill(null);
  for (let i = length - 1; i < candles.length; i++) {
    let weighted = 0;
    let volumeSum = 0;
    for (let j = i - length + 1; j <= i; j++) {
      const volume = Math.max(0, candles[j].volume);
      weighted += candles[j].close * volume;
      volumeSum += volume;
    }
    if (volumeSum > 1e-14) values[i] = weighted / volumeSum;
  }
  return { lines: { vwma: toPoints(candles, values) } };
}

function computeKamaOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const length = clampIntParam(p.kamaLength, 10, 2, 300);
  const fast = clampIntParam(p.kamaFast, 2, 1, 50);
  const slow = Math.max(fast + 1, clampIntParam(p.kamaSlow, 30, 2, INDICATOR_HISTORY_LIMIT));
  const closes = candles.map((c) => c.close);
  const values: Num[] = new Array(candles.length).fill(null);
  const fastSC = 2 / (fast + 1);
  const slowSC = 2 / (slow + 1);
  let previous: number | null = null;
  for (let i = length; i < closes.length; i++) {
    let volatility = 0;
    for (let j = i - length + 1; j <= i; j++) volatility += Math.abs(closes[j] - closes[j - 1]);
    const change = Math.abs(closes[i] - closes[i - length]);
    const efficiency = volatility <= 1e-14 ? 0 : Math.min(1, change / volatility);
    const smoothing = Math.pow(efficiency * (fastSC - slowSC) + slowSC, 2);
    previous = previous === null ? closes[i] : previous + smoothing * (closes[i] - previous);
    values[i] = previous;
  }
  return { lines: { kama: toPoints(candles, values) } };
}

function computeT3Overlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const length = clampIntParam(p.t3Length, 10, 1, 300);
  const volumeFactor = clampFloatParam(p.t3VolumeFactor, 0.7, 0, 1);
  const closes = candles.map((c) => c.close);
  const e1 = computeEMA(closes, length);
  const e2 = emaSparse(e1, length);
  const e3 = emaSparse(e2, length);
  const e4 = emaSparse(e3, length);
  const e5 = emaSparse(e4, length);
  const e6 = emaSparse(e5, length);
  const v = volumeFactor;
  const c1 = -v * v * v;
  const c2 = 3 * v * v + 3 * v * v * v;
  const c3 = -6 * v * v - 3 * v - 3 * v * v * v;
  const c4 = 1 + 3 * v + v * v * v + 3 * v * v;
  const values: Num[] = new Array(candles.length).fill(null);
  for (let i = 0; i < values.length; i++) {
    if (e3[i] === null || e4[i] === null || e5[i] === null || e6[i] === null) continue;
    values[i] = c1 * (e6[i] as number) + c2 * (e5[i] as number) + c3 * (e4[i] as number) + c4 * (e3[i] as number);
  }
  return { lines: { t3: toPoints(candles, values) } };
}

function computeChandelierExitOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const length = clampIntParam(p.chaLength, 22, 2, 300);
  const multiplier = clampFloatParam(p.chaAtrMultiplier, 3, 0.1, 20);
  const atr = computeRMA(trueRanges(candles).map((v) => v ?? 0), length);
  const long: Num[] = new Array(candles.length).fill(null);
  const short: Num[] = new Array(candles.length).fill(null);
  for (let i = length - 1; i < candles.length; i++) {
    const a = atr[i];
    if (a === null) continue;
    long[i] = highestHigh(candles, i - length + 1, i) - multiplier * a;
    short[i] = lowestLow(candles, i - length + 1, i) + multiplier * a;
  }
  return { lines: { long: toPoints(candles, long), short: toPoints(candles, short) } };
}

function computeBollingerOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const len = clampIntParam(p.bbxLength, 20, 2, INDICATOR_HISTORY_LIMIT);
  const mult = clampFloatParam(p.bbxStdDev, 2.0, 0.1, 10);
  const closes = candles.map((c) => c.close);
  const basis = computeSMA(closes, len);
  const upper: Num[] = new Array(candles.length).fill(null);
  const lower: Num[] = new Array(candles.length).fill(null);
  for (let i = len - 1; i < candles.length; i++) {
    const mean = basis[i];
    if (mean === null) continue;
    let variance = 0;
    for (let k = 0; k < len; k++) variance += (closes[i - k] - mean) ** 2;
    const sd = Math.sqrt(variance / len);
    upper[i] = mean + mult * sd;
    lower[i] = mean - mult * sd;
  }
  return {
    lines: {
      mid: toPoints(candles, basis),
      upper: toPoints(candles, upper),
      lower: toPoints(candles, lower),
    },
  };
}

function computeEnvelopeOverlay(candles: Candle[], p: Record<string, number | boolean | string>): QuantOverlayOutput {
  const len = clampIntParam(p.envLength, 20, 2, INDICATOR_HISTORY_LIMIT);
  const percent = clampFloatParam(p.envPercent, 2.5, 0.1, 50);
  const basis = computeSMA(candles.map((c) => c.close), len);
  const upper: Num[] = new Array(candles.length).fill(null);
  const lower: Num[] = new Array(candles.length).fill(null);
  for (let i = 0; i < candles.length; i++) {
    const mean = basis[i];
    if (mean === null) continue;
    const shift = (mean * percent) / 100;
    upper[i] = mean + shift;
    lower[i] = mean - shift;
  }
  return {
    lines: {
      basis: toPoints(candles, basis),
      upper: toPoints(candles, upper),
      lower: toPoints(candles, lower),
    },
  };
}

function computeVolumeBarsPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const upColor = colorParam(p.volUpColor, '#26A69A');
  const downColor = colorParam(p.volDownColor, '#EF5350');
  const histogram: QuantHistPoint[] = candles.map((c) => ({
    time: c.time as UTCTimestamp,
    value: c.volume,
    color: c.close >= c.open ? upColor : downColor,
  }));
  const lines: Record<string, QuantPoint[]> = {};
  if (p.volShowMa !== false) {
    const maLen = clampIntParam(p.volMaLength, 20, 2, INDICATOR_HISTORY_LIMIT);
    const volumes = candles.map((c) => c.volume);
    lines.ma = toPoints(candles, smaSparse(volumes.map((v) => v as Num), maLen));
  }
  return { lines, histogram };
}

function computeMomentumPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const len = clampIntParam(p.momLength, 10, 1, 200);
  const n = candles.length;
  const values: Num[] = new Array(n).fill(null);
  for (let i = len; i < n; i++) values[i] = candles[i].close - candles[i - len].close;
  return { lines: { mom: toPoints(candles, values) }, levels: levelsParam(p.momLevels, [0]) };
}

function computeTrixPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const len = clampIntParam(p.trixLength, 15, 1, 200);
  const signalLen = clampIntParam(p.trixSignal, 9, 1, 200);
  const closes = candles.map((c) => c.close);
  const e1 = computeEMA(closes, len);
  const e2 = emaSparse(e1, len);
  const e3 = emaSparse(e2, len);
  const n = e3.length;
  const trix: Num[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const cur = e3[i];
    const prev = e3[i - 1];
    if (cur === null || prev === null || prev === 0) continue;
    trix[i] = ((cur - prev) / prev) * 100;
  }
  return {
    lines: {
      trix: toPoints(candles, trix),
      signal: toPoints(candles, emaSparse(trix, signalLen)),
    },
    levels: levelsParam(p.trixLevels, [0]),
  };
}

function computeDpoPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const len = clampIntParam(p.dpoLength, 21, 2, 300);
  const shift = Math.floor(len / 2) + 1;
  const closes = candles.map((c) => c.close);
  const sma = computeSMA(closes, len);
  const n = candles.length;
  const values: Num[] = new Array(n).fill(null);
  for (let i = shift; i < n; i++) {
    const mean = sma[i - shift];
    if (mean === null) continue;
    values[i] = closes[i] - mean;
  }
  return { lines: { dpo: toPoints(candles, values) }, levels: levelsParam(p.dpoLevels, [0]) };
}

function computeAroonPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const len = clampIntParam(p.aroonLength, 25, 2, 300);
  const n = candles.length;
  const up: Num[] = new Array(n).fill(null);
  const down: Num[] = new Array(n).fill(null);
  for (let i = len; i < n; i++) {
    let hiIdx = i;
    let loIdx = i;
    for (let k = 0; k <= len; k++) {
      if (candles[i - k].high >= candles[hiIdx].high) hiIdx = i - k;
      if (candles[i - k].low <= candles[loIdx].low) loIdx = i - k;
    }
    up[i] = ((len - (i - hiIdx)) / len) * 100;
    down[i] = ((len - (i - loIdx)) / len) * 100;
  }
  return {
    lines: {
      up: toPoints(candles, up),
      down: toPoints(candles, down),
    },
    levels: levelsParam(p.aroonLevels, [30, 70]),
  };
}

function computeVortexPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const len = clampIntParam(p.viLength, 14, 2, 200);
  const n = candles.length;
  const plus: Num[] = new Array(n).fill(null);
  const minus: Num[] = new Array(n).fill(null);
  const tr = trueRanges(candles).map((v) => (v === null ? 0 : v));
  for (let i = len; i < n; i++) {
    let vmP = 0;
    let vmM = 0;
    let sumTr = 0;
    for (let k = 1; k <= len; k++) {
      const cur = candles[i - k + 1];
      const prev = candles[i - k];
      vmP += Math.abs(cur.high - prev.low);
      vmM += Math.abs(cur.low - prev.high);
      sumTr += tr[i - k + 1];
    }
    if (sumTr > 0) {
      plus[i] = vmP / sumTr;
      minus[i] = vmM / sumTr;
    }
  }
  return {
    lines: {
      plus: toPoints(candles, plus),
      minus: toPoints(candles, minus),
    },
    levels: levelsParam(p.viLevels, [1]),
  };
}

function computeKstPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const signalLen = clampIntParam(p.kstSignal, 9, 1, 200);
  const closes = candles.map((c) => c.close);
  const roc = (n: number): Num[] => {
    const out: Num[] = new Array(closes.length).fill(null);
    for (let i = n; i < closes.length; i++) out[i] = ((closes[i] - closes[i - n]) / closes[i - n]) * 100;
    return out;
  };
  const k1 = smaSparse(roc(10), 10);
  const k2 = smaSparse(roc(15), 10);
  const k3 = smaSparse(roc(20), 10);
  const k4 = smaSparse(roc(30), 15);
  const n = closes.length;
  const kst: Num[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const a = k1[i];
    const b = k2[i];
    const c = k3[i];
    const d = k4[i];
    if (a === null || b === null || c === null || d === null) continue;
    kst[i] = a + 2 * b + 3 * c + 4 * d;
  }
  return {
    lines: {
      kst: toPoints(candles, kst),
      signal: toPoints(candles, smaSparse(kst, signalLen)),
    },
    levels: levelsParam(p.kstLevels, [0]),
  };
}

function computeFisherPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const len = clampIntParam(p.fisherLength, 9, 2, 200);
  const n = candles.length;
  const values: Num[] = new Array(n).fill(null);
  let prevFisher = 0;
  for (let i = len - 1; i < n; i++) {
    let maxMid = -Infinity;
    let minMid = Infinity;
    for (let k = 0; k < len; k++) {
      const mid = (candles[i - k].high + candles[i - k].low) / 2;
      if (mid > maxMid) maxMid = mid;
      if (mid < minMid) minMid = mid;
    }
    const mid = (candles[i].high + candles[i].low) / 2;
    const range = maxMid - minMid;
    const raw = range > 0 ? (2 * (mid - minMid)) / range - 1 : 0;
    const clamped = Math.max(-0.999, Math.min(0.999, 0.66 * raw + 0.67 * prevFisher));
    const fisher = 0.5 * Math.log((1 + clamped) / (1 - clamped)) + 0.5 * prevFisher;
    values[i] = fisher;
    prevFisher = fisher;
  }
  return { lines: { fisher: toPoints(candles, values) }, levels: levelsParam(p.fisherLevels, [-1.5, 1.5]) };
}

function computeCoppockPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const rocLong = clampIntParam(p.coppockRocLong, 14, 2, 100);
  const rocShort = clampIntParam(p.coppockRocShort, 11, 2, 100);
  const wmaLen = clampIntParam(p.coppockWmaLength, 10, 2, 100);
  const closes = candles.map((c) => c.close);
  const n = closes.length;
  const combined: Num[] = new Array(n).fill(null);
  const rocA = rocLong;
  const rocB = rocShort;
  for (let i = Math.max(rocA, rocB); i < n; i++) {
    const a = ((closes[i] - closes[i - rocA]) / closes[i - rocA]) * 100;
    const b = ((closes[i] - closes[i - rocB]) / closes[i - rocB]) * 100;
    combined[i] = a + b;
  }
  return { lines: { coppock: toPoints(candles, wmaSparse(combined, wmaLen)) }, levels: levelsParam(p.coppockLevels, [0]) };
}

function computeChoppinessPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const len = clampIntParam(p.chopLength, 14, 2, 200);
  const n = candles.length;
  const tr = trueRanges(candles).map((v) => (v === null ? 0 : v));
  const values: Num[] = new Array(n).fill(null);
  for (let i = len; i < n; i++) {
    let sumTr = 0;
    let maxHigh = -Infinity;
    let minLow = Infinity;
    for (let k = 0; k < len; k++) {
      const c = candles[i - k];
      sumTr += tr[i - k];
      if (c.high > maxHigh) maxHigh = c.high;
      if (c.low < minLow) minLow = c.low;
    }
    const range = maxHigh - minLow;
    if (range > 0 && sumTr > 0) {
      values[i] = (100 * Math.log10(sumTr / range)) / Math.log10(len);
    }
  }
  return { lines: { chop: toPoints(candles, values) }, levels: levelsParam(p.chopLevels, [38.2, 61.8]) };
}

function computeUlcerPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const len = clampIntParam(p.ulcerLength, 14, 2, 300);
  const n = candles.length;
  const values: Num[] = new Array(n).fill(null);
  for (let i = len - 1; i < n; i++) {
    let maxClose = -Infinity;
    let sumSq = 0;
    for (let k = 0; k < len; k++) {
      if (candles[i - k].close > maxClose) maxClose = candles[i - k].close;
    }
    for (let k = 0; k < len; k++) {
      const dd = ((candles[i - k].close - maxClose) / maxClose) * 100;
      sumSq += dd * dd;
    }
    values[i] = Math.sqrt(sumSq / len);
  }
  return { lines: { ulcer: toPoints(candles, values) }, levels: levelsParam(p.ulcerLevels, [5]) };
}

function computeStdDevPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const len = clampIntParam(p.sdLength, 20, 2, INDICATOR_HISTORY_LIMIT);
  const closes = candles.map((c) => c.close);
  const n = closes.length;
  const values: Num[] = new Array(n).fill(null);
  for (let i = len - 1; i < n; i++) {
    let mean = 0;
    for (let k = 0; k < len; k++) mean += closes[i - k];
    mean /= len;
    let variance = 0;
    for (let k = 0; k < len; k++) variance += (closes[i - k] - mean) ** 2;
    values[i] = Math.sqrt(variance / len);
  }
  return { lines: { sd: toPoints(candles, values) } };
}

function computeCmoPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const length = clampIntParam(p.cmoPeriod, 14, 2, 300);
  const values: Num[] = new Array(candles.length).fill(null);
  const gains = new Array(candles.length).fill(0);
  const losses = new Array(candles.length).fill(0);
  for (let i = 1; i < candles.length; i++) {
    const change = candles[i].close - candles[i - 1].close;
    gains[i] = Math.max(0, change);
    losses[i] = Math.max(0, -change);
  }
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i < candles.length; i++) {
    gainSum += gains[i];
    lossSum += losses[i];
    if (i > length) {
      gainSum -= gains[i - length];
      lossSum -= losses[i - length];
    }
    if (i >= length) {
      const total = gainSum + lossSum;
      values[i] = total <= 1e-14 ? 0 : (100 * (gainSum - lossSum)) / total;
    }
  }
  return { lines: { cmo: toPoints(candles, values) }, levels: levelsParam(p.cmoLevels, [-50, 0, 50]) };
}

function computePpoPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const fast = clampIntParam(p.ppoFast, 12, 2, 200);
  const slow = clampIntParam(p.ppoSlow, 26, 3, INDICATOR_HISTORY_LIMIT);
  const signalLen = clampIntParam(p.ppoSignal, 9, 1, 200);
  const closes = candles.map((c) => c.close);
  const fastEma = computeEMA(closes, fast);
  const slowEma = computeEMA(closes, slow);
  const ppo: Num[] = new Array(candles.length).fill(null);
  for (let i = 0; i < candles.length; i++) {
    const f = fastEma[i];
    const sl = slowEma[i];
    if (f === null || sl === null || sl <= 0) continue;
    ppo[i] = ((f - sl) / sl) * 100;
  }
  const signal = emaSparse(ppo, signalLen);
  const histogram: QuantHistPoint[] = [];
  for (let i = 0; i < candles.length; i++) {
    const a = ppo[i];
    const b = signal[i];
    if (a === null || b === null) continue;
    const delta = a - b;
    histogram.push({
      time: candles[i].time as UTCTimestamp,
      value: delta,
      color: delta >= 0 ? colorParam(p.ppoHistUpColor, '#26A69A') : colorParam(p.ppoHistDownColor, '#EF5350'),
    });
  }
  return { lines: { ppo: toPoints(candles, ppo), signal: toPoints(candles, signal) }, histogram, levels: levelsParam(p.ppoLevels, [0]) };
}

function computePvoPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const fast = clampIntParam(p.pvoFast, 12, 2, 200);
  const slow = clampIntParam(p.pvoSlow, 26, 3, INDICATOR_HISTORY_LIMIT);
  const signalLen = clampIntParam(p.pvoSignal, 9, 1, 200);
  const volume = candles.map((c) => Math.max(0, Number.isFinite(c.volume) ? c.volume : 0));
  const fastEma = computeEMA(volume, fast);
  const slowEma = computeEMA(volume, slow);
  const pvo: Num[] = new Array(candles.length).fill(null);
  for (let i = 0; i < candles.length; i++) {
    const f = fastEma[i];
    const sl = slowEma[i];
    if (f === null || sl === null) continue;
    // Tidak ada basis volume yang valid: hasil harus kosong, bukan garis netral palsu.
    if (sl <= 1e-14) continue;
    pvo[i] = ((f - sl) / sl) * 100;
  }
  const signal = emaSparse(pvo, signalLen);
  const histogram: QuantHistPoint[] = [];
  for (let i = 0; i < candles.length; i++) {
    const a = pvo[i];
    const b = signal[i];
    if (a === null || b === null) continue;
    const delta = a - b;
    histogram.push({
      time: candles[i].time as UTCTimestamp,
      value: delta,
      color: delta >= 0 ? colorParam(p.pvoHistUpColor, '#26A69A') : colorParam(p.pvoHistDownColor, '#EF5350'),
    });
  }
  return { lines: { pvo: toPoints(candles, pvo), signal: toPoints(candles, signal) }, histogram, levels: levelsParam(p.pvoLevels, [0]) };
}

function computeForceIndexPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const period = clampIntParam(p.fiPeriod, 13, 1, 300);
  const impulse: Num[] = new Array(candles.length).fill(null);
  for (let i = 1; i < candles.length; i++) {
    const volume = Math.max(0, Number.isFinite(candles[i].volume) ? candles[i].volume : 0);
    impulse[i] = (candles[i].close - candles[i - 1].close) * volume;
  }
  const force = emaSparse(impulse, period);
  return { lines: { force: toPoints(candles, force) }, levels: levelsParam(p.fiLevels, [0]) };
}

function computeElderRayPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const length = clampIntParam(p.erLength, 13, 2, 300);
  const ema = computeEMA(candles.map((c) => c.close), length);
  const bull: Num[] = new Array(candles.length).fill(null);
  const bear: Num[] = new Array(candles.length).fill(null);
  for (let i = 0; i < candles.length; i++) {
    if (ema[i] === null) continue;
    bull[i] = candles[i].high - ema[i]!;
    bear[i] = candles[i].low - ema[i]!;
  }
  return { lines: { bull: toPoints(candles, bull), bear: toPoints(candles, bear) }, levels: levelsParam(p.erLevels, [0]) };
}

function computeRviPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const length = clampIntParam(p.rviLength, 10, 2, 200);
  const signalLength = clampIntParam(p.rviSignalLength, 4, 1, 100);
  const n = candles.length;
  const rawNum: number[] = new Array(n).fill(0);
  const rawDen: number[] = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    rawNum[i] = candles[i].close - candles[i].open;
    rawDen[i] = Math.max(0, candles[i].high - candles[i].low);
  }
  const avgNum = computeSMA(rawNum, length);
  const avgDen = computeSMA(rawDen, length);
  const rvi: Num[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const num = avgNum[i];
    const den = avgDen[i];
    if (num === null || den === null) continue;
    rvi[i] = den <= 1e-14 ? 0 : num / den;
  }
  const signal: Num[] = new Array(n).fill(null);
  // Standard RVI uses a 4-bar symmetric weighted signal [1,2,2,1].
  // Generalized to selected signal length while preserving that symmetry.
  const weights = Array.from({ length: signalLength }, (_, index) => Math.min(index + 1, signalLength - index));
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  for (let i = signalLength - 1; i < n; i++) {
    let sum = 0;
    let valid = true;
    for (let j = 0; j < signalLength; j++) {
      const v = rvi[i - signalLength + 1 + j];
      if (v === null) { valid = false; break; }
      sum += v * weights[j];
    }
    if (valid) signal[i] = sum / weightTotal;
  }
  return { lines: { rvi: toPoints(candles, rvi), signal: toPoints(candles, signal) }, levels: levelsParam(p.rviLevels, [0]) };
}

function computeSchaffTrendCyclePane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const fast = clampIntParam(p.stcFast, 2, 2, 100);
  const slow = Math.max(fast + 1, clampIntParam(p.stcSlow, 50, 3, 300));
  const cycle = clampIntParam(p.stcCycle, 10, 2, 100);
  const smooth = clampIntParam(p.stcSmooth, 3, 1, 50);
  const macdFast = computeEMA(candles.map((c) => c.close), fast);
  const macdSlow = computeEMA(candles.map((c) => c.close), slow);
  const macd: Num[] = candles.map((_, i) => macdFast[i] === null || macdSlow[i] === null ? null : (macdFast[i] as number) - (macdSlow[i] as number));
  const stochastic = (input: Num[]): Num[] => {
    const out: Num[] = new Array(input.length).fill(null);
    for (let i = cycle - 1; i < input.length; i++) {
      const window = input.slice(i - cycle + 1, i + 1);
      if (window.some((v) => v === null)) continue;
      const vals = window as number[];
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      out[i] = hi - lo <= 1e-14 ? 50 : ((input[i] as number) - lo) / (hi - lo) * 100;
    }
    return out;
  };
  const firstRaw = stochastic(macd);
  const firstSmooth = emaSparse(firstRaw, smooth);
  const secondRaw = stochastic(firstSmooth);
  const stc = emaSparse(secondRaw, smooth);
  return { lines: { stc: toPoints(candles, stc) }, levels: levelsParam(p.stcLevels, [25, 75]) };
}

function computeChaikinOscillatorPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const fast = clampIntParam(p.chOscFast, 3, 2, 100);
  const slow = Math.max(fast + 1, clampIntParam(p.chOscSlow, 10, 3, 200));
  const adl: number[] = new Array(candles.length).fill(0);
  let cumulative = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const range = c.high - c.low;
    const moneyFlowMultiplier = range <= 1e-14 ? 0 : ((c.close - c.low) - (c.high - c.close)) / range;
    const volume = Math.max(0, Number.isFinite(c.volume) ? c.volume : 0);
    cumulative += moneyFlowMultiplier * volume;
    adl[i] = cumulative;
  }
  const fastEma = computeEMA(adl, fast);
  const slowEma = computeEMA(adl, slow);
  const oscillator: Num[] = new Array(candles.length).fill(null);
  for (let i = 0; i < candles.length; i++) {
    if (fastEma[i] === null || slowEma[i] === null) continue;
    oscillator[i] = (fastEma[i] as number) - (slowEma[i] as number);
  }
  return { lines: { chaikin: toPoints(candles, oscillator) }, levels: levelsParam(p.chOscLevels, [0]) };
}

function computeEaseOfMovementPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const length = clampIntParam(p.eomLength, 14, 1, 200);
  const scale = clampFloatParam(p.eomVolumeScale, 100_000_000, 1, 1e12);
  const raw: Num[] = new Array(candles.length).fill(null);
  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];
    const midpointMove = ((current.high + current.low) - (previous.high + previous.low)) / 2;
    const boxRatio = Math.max(0, current.high - current.low);
    const volume = Math.max(0, Number.isFinite(current.volume) ? current.volume : 0);
    if (volume <= 1e-14) continue;
    raw[i] = (midpointMove * boxRatio) / (volume / scale);
  }
  return { lines: { eom: toPoints(candles, smaSparse(raw, length)) }, levels: levelsParam(p.eomLevels, [0]) };
}

function computePriceVolumeTrendPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const signalLength = clampIntParam(p.pvtSignalLength, 21, 1, 200);
  const pvt: Num[] = new Array(candles.length).fill(null);
  let cumulative = 0;
  if (candles.length > 0) pvt[0] = 0;
  for (let i = 1; i < candles.length; i++) {
    const previousClose = candles[i - 1].close;
    const volume = Math.max(0, Number.isFinite(candles[i].volume) ? candles[i].volume : 0);
    if (previousClose > 0) cumulative += volume * ((candles[i].close - previousClose) / previousClose);
    pvt[i] = cumulative;
  }
  const signal = emaSparse(pvt, signalLength);
  return { lines: { pvt: toPoints(candles, pvt), signal: toPoints(candles, signal) }, levels: levelsParam(p.pvtLevels, [0]) };
}

function computeBollingerPercentPane(candles: Candle[], p: Record<string, number | boolean | string>): QuantPaneOutput {
  const length = clampIntParam(p.bbpLength, 20, 2, INDICATOR_HISTORY_LIMIT);
  const multiplier = clampFloatParam(p.bbpStdDev, 2, 0.1, 10);
  const closes = candles.map((c) => c.close);
  const basis = computeSMA(closes, length);
  const deviation = popStdev(closes, basis, length);
  const percentB: Num[] = new Array(candles.length).fill(null);
  for (let i = 0; i < candles.length; i++) {
    const mid = basis[i];
    const sd = deviation[i];
    if (mid === null || sd === null) continue;
    const width = 2 * multiplier * sd;
    percentB[i] = width <= 1e-14 ? 0.5 : (closes[i] - (mid - multiplier * sd)) / width;
  }
  return { lines: { percentB: toPoints(candles, percentB) }, levels: levelsParam(p.bbpLevels, [0, 0.5, 1]) };
}

// ---------------------------------------------------------------------------
// DISPATCH
// ---------------------------------------------------------------------------

export function computeQuantOverlayOutput(
  id: IndicatorId,
  rawCandles: Candle[],
  params: Record<string, number | boolean | string>
): QuantOverlayOutput | null {
  if (!QUANT_OVERLAY_IDS.has(id)) return null;
  const candles = sanitize(rawCandles);
  if (candles.length === 0) return null;
  switch (id) {
    case 'ema_ribbon': return computeEmaRibbon(candles, params);
    case 'supertrend': return computeSuperTrend(candles, params);
    case 'psar': return computePsar(candles, params);
    case 'ichimoku': return computeIchimoku(candles, params);
    case 'donchian': return computeDonchian(candles, params);
    case 'keltner': return computeKeltner(candles, params);
    case 'regression_channel': return computeRegressionChannel(candles, params);
    case 'pivot_points': return computePivotPoints(candles, params);
    case 'sma': return computeSmaOverlay(candles, params);
    case 'ema': return computeEmaOverlay(candles, params);
    case 'dema': return computeDemaOverlay(candles, params);
    case 'tema': return computeTemaOverlay(candles, params);
    case 'hma': return computeHmaOverlay(candles, params);
    case 'vwma': return computeVwmaOverlay(candles, params);
    case 'kama': return computeKamaOverlay(candles, params);
    case 't3': return computeT3Overlay(candles, params);
    case 'chandelier_exit': return computeChandelierExitOverlay(candles, params);
    case 'bb': return computeBollingerOverlay(candles, params);
    case 'envelope': return computeEnvelopeOverlay(candles, params);
    default: return null;
  }
}

export function computeQuantPaneOutput(
  id: IndicatorId,
  rawCandles: Candle[],
  params: Record<string, number | boolean | string>
): QuantPaneOutput | null {
  if (!QUANT_PANE_IDS.has(id)) return null;
  const candles = sanitize(rawCandles);
  if (candles.length === 0) return null;
  switch (id) {
    case 'rsi': return computeRsiPane(candles, params);
    case 'macd': return computeMacdPane(candles, params);
    case 'atr': return computeAtrPane(candles, params);
    case 'adx_dmi': return computeAdxDmiPane(candles, params);
    case 'cci': return computeCciPane(candles, params);
    case 'williams_r': return computeWilliamsPane(candles, params);
    case 'stoch_rsi': return computeStochRsiPane(candles, params);
    case 'roc': return computeRocPane(candles, params);
    case 'awesome_oscillator': return computeAOPane(candles, params);
    case 'ultimate_oscillator': return computeUOPane(candles, params);
    case 'tsi': return computeTsiPane(candles, params);
    case 'mfi': return computeMfiPane(candles, params);
    case 'obv': return computeObvPane(candles, params);
    case 'cmf': return computeCmfPane(candles, params);
    case 'adl': return computeAdlPane(candles, params);
    case 'z_score': return computeZScorePane(candles, params);
    case 'hurst': return computeHurstPane(candles, params);
    case 'hist_volatility': return computeHistVolPane(candles, params);
    case 'volume_bars': return computeVolumeBarsPane(candles, params);
    case 'momentum': return computeMomentumPane(candles, params);
    case 'trix': return computeTrixPane(candles, params);
    case 'dpo': return computeDpoPane(candles, params);
    case 'aroon': return computeAroonPane(candles, params);
    case 'vortex': return computeVortexPane(candles, params);
    case 'kst': return computeKstPane(candles, params);
    case 'fisher': return computeFisherPane(candles, params);
    case 'coppock': return computeCoppockPane(candles, params);
    case 'choppiness': return computeChoppinessPane(candles, params);
    case 'ulcer': return computeUlcerPane(candles, params);
    case 'stddev': return computeStdDevPane(candles, params);
    case 'cmo': return computeCmoPane(candles, params);
    case 'ppo': return computePpoPane(candles, params);
    case 'pvo': return computePvoPane(candles, params);
    case 'force_index': return computeForceIndexPane(candles, params);
    case 'elder_ray': return computeElderRayPane(candles, params);
    case 'rvi': return computeRviPane(candles, params);
    case 'bb_percent': return computeBollingerPercentPane(candles, params);
    case 'schaff_trend_cycle': return computeSchaffTrendCyclePane(candles, params);
    case 'chaikin_oscillator': return computeChaikinOscillatorPane(candles, params);
    case 'ease_of_movement': return computeEaseOfMovementPane(candles, params);
    case 'price_volume_trend': return computePriceVolumeTrendPane(candles, params);
    default: return null;
  }
}

// ---------------------------------------------------------------------------
// SERIES STYLE SPECS (colors/widths from params)
// ---------------------------------------------------------------------------

export function quantOverlayLineSpecs(
  id: IndicatorId,
  p: Record<string, number | boolean | string>
): Record<string, QuantLineStyle> {
  switch (id) {
    case 'ema_ribbon': {
      const specs: Record<string, QuantLineStyle> = {};
      const rows: Array<[string, string, string, string, number, string]> = [
        ['ema9', 'showEma9', 'ema9Color', '#F3C969', 1, 'ema9Width'],
        ['ema21', 'showEma21', 'ema21Color', '#7CD7C4', 1, 'ema21Width'],
        ['ema50', 'showEma50', 'ema50Color', '#5B9BD5', 1, 'ema50Width'],
        ['ema100', 'showEma100', 'ema100Color', '#B48EF0', 1, 'ema100Width'],
        ['ema200', 'showEma200', 'ema200Color', '#F06B72', 1, 'ema200Width'],
      ];
      for (const [key, showKey, colorKey, color, width, widthKey] of rows) {
        if (p[showKey] === false) continue;
        specs[key] = { color: colorParam(p[colorKey], color), width: widthParam(p[widthKey], width) };
      }
      return specs;
    }
    case 'supertrend':
      return {
        bull: { color: colorParam(p.stBullColor, '#26A69A'), width: widthParam(p.stBullWidth, widthParam(p.stLineWidth, 2)) },
        bear: { color: colorParam(p.stBearColor, '#EF5350'), width: widthParam(p.stBearWidth, widthParam(p.stLineWidth, 2)) },
      };
    case 'psar':
      return {
        up: { color: colorParam(p.psarUpColor, '#F3C969'), width: widthParam(p.psarUpWidth, 1), pointMarkers: true },
        down: { color: colorParam(p.psarDownColor, '#5B9BD5'), width: widthParam(p.psarDownWidth, 1), pointMarkers: true },
      };
    case 'ichimoku': {
      const specs: Record<string, QuantLineStyle> = {
        tenkan: { color: colorParam(p.ichiTenkanColor, '#F3C969'), width: widthParam(p.ichiTenkanWidth, widthParam(p.ichiLineWidth, 1)) },
        kijun: { color: colorParam(p.ichiKijunColor, '#F06B72'), width: widthParam(p.ichiKijunWidth, widthParam(p.ichiLineWidth, 1)) },
        senkouA: { color: colorParam(p.ichiSenkouAColor, '#26A69A'), width: widthParam(p.ichiSenkouAWidth, widthParam(p.ichiLineWidth, 1)) },
        senkouB: { color: colorParam(p.ichiSenkouBColor, '#EF5350'), width: widthParam(p.ichiSenkouBWidth, widthParam(p.ichiLineWidth, 1)) },
      };
      if (p.ichiShowChikou !== false) {
        specs.chikou = { color: colorParam(p.ichiChikouColor, '#B48EF0'), width: widthParam(p.ichiChikouWidth, widthParam(p.ichiLineWidth, 1)) };
      }
      return specs;
    }
    case 'donchian': {
      const specs: Record<string, QuantLineStyle> = {
        upper: { color: colorParam(p.dcUpperColor, '#26A69A'), width: widthParam(p.dcUpperLineWidth, widthParam(p.dcLineWidth, 1)) },
        lower: { color: colorParam(p.dcLowerColor, '#EF5350'), width: widthParam(p.dcLowerLineWidth, widthParam(p.dcLineWidth, 1)) },
      };
      if (p.dcShowBasis !== false) {
        specs.basis = { color: colorParam(p.dcBasisColor, '#8994A7'), width: widthParam(p.dcBasisLineWidth, widthParam(p.dcLineWidth, 1)) };
      }
      return specs;
    }
    case 'keltner':
      return {
        basis: { color: colorParam(p.kcBasisColor, '#F3C969'), width: widthParam(p.kcBasisLineWidth, widthParam(p.kcLineWidth, 1)) },
        upper: { color: colorParam(p.kcUpperColor, '#26A69A'), width: widthParam(p.kcUpperLineWidth, widthParam(p.kcLineWidth, 1)) },
        lower: { color: colorParam(p.kcLowerColor, '#26A69A'), width: widthParam(p.kcLowerLineWidth, widthParam(p.kcLineWidth, 1)) },
      };
    case 'regression_channel':
      return {
        mid: { color: colorParam(p.rcMidColor, '#F3C969'), width: widthParam(p.rcMidLineWidth, widthParam(p.rcLineWidth, 1)) },
        upper: { color: colorParam(p.rcBandColor, '#26A69A'), width: widthParam(p.rcUpperLineWidth, widthParam(p.rcLineWidth, 1)) },
        lower: { color: colorParam(p.rcBandColor, '#26A69A'), width: widthParam(p.rcLowerLineWidth, widthParam(p.rcLineWidth, 1)) },
      };
    case 'sma':
      return { sma: { color: colorParam(p.smaColor, '#F3C969'), width: widthParam(p.smaLineWidth, 2) } };
    case 'ema':
      return { ema: { color: colorParam(p.emaColor, '#7CD7C4'), width: widthParam(p.emaLineWidth, 2) } };
    case 'dema':
      return { dema: { color: colorParam(p.demaColor, '#5B9BD5'), width: widthParam(p.demaLineWidth, 2) } };
    case 'tema':
      return { tema: { color: colorParam(p.temaColor, '#B48EF0'), width: widthParam(p.temaLineWidth, 2) } };
    case 'hma':
      return { hma: { color: colorParam(p.hmaColor, '#F3C969'), width: widthParam(p.hmaLineWidth, 2) } };
    case 'vwma':
      return { vwma: { color: colorParam(p.vwmaColor, '#26A69A'), width: widthParam(p.vwmaLineWidth, 2) } };
    case 'kama':
      return { kama: { color: colorParam(p.kamaColor, '#E8C67D'), width: widthParam(p.kamaLineWidth, 2) } };
    case 't3':
      return { t3: { color: colorParam(p.t3Color, '#A78BFA'), width: widthParam(p.t3LineWidth, 2) } };
    case 'chandelier_exit':
      return {
        ...(p.chaShowLong !== false ? { long: { color: colorParam(p.chaLongColor, '#26A69A'), width: widthParam(p.chaLongLineWidth, 2), steps: true } } : {}),
        ...(p.chaShowShort !== false ? { short: { color: colorParam(p.chaShortColor, '#EF5350'), width: widthParam(p.chaShortLineWidth, 2), steps: true } } : {}),
      };
    case 'bb':
      return {
        mid: { color: colorParam(p.bbxMidColor, '#8994A7'), width: widthParam(p.bbxMidWidth, widthParam(p.bbxLineWidth, 1)) },
        upper: { color: colorParam(p.bbxUpperColor, '#26A69A'), width: widthParam(p.bbxUpperWidth, widthParam(p.bbxLineWidth, 1)) },
        lower: { color: colorParam(p.bbxLowerColor, '#26A69A'), width: widthParam(p.bbxLowerWidth, widthParam(p.bbxLineWidth, 1)) },
      };
    case 'envelope':
      return {
        basis: { color: colorParam(p.envBasisColor, '#F3C969'), width: widthParam(p.envBasisLineWidth, widthParam(p.envLineWidth, 1)) },
        upper: { color: colorParam(p.envBandColor, '#26A69A'), width: widthParam(p.envUpperLineWidth, widthParam(p.envLineWidth, 1)) },
        lower: { color: colorParam(p.envBandColor, '#26A69A'), width: widthParam(p.envLowerLineWidth, widthParam(p.envLineWidth, 1)) },
      };
    default:
      return {};
  }
}

// ---------------------------------------------------------------------------
// BAND FILL SPECS (isi zona antar dua garis overlay, alpha dapat diatur)
// ---------------------------------------------------------------------------

export interface QuantBandSpec {
  upperKey: string;
  lowerKey: string;
  color: string;
  /** Warna alternatif saat garis bawah di atas garis atas (awan Ichimoku). */
  altColor: string | null;
  opacityParamKey: string;
  fallbackOpacity: number;
  show: boolean;
}

export function quantOverlayBandSpec(
  id: IndicatorId,
  p: Record<string, number | boolean | string>
): QuantBandSpec | null {
  switch (id) {
    case 'bb':
      return {
        upperKey: 'upper',
        lowerKey: 'lower',
        color: colorParam(p.bbxFillColor, '#8994A7'),
        altColor: null,
        opacityParamKey: 'bbxFillOpacity',
        fallbackOpacity: 0.12,
        show: p.bbxShowFill !== false,
      };
    case 'envelope':
      return {
        upperKey: 'upper',
        lowerKey: 'lower',
        color: colorParam(p.envFillColor, '#26A69A'),
        altColor: null,
        opacityParamKey: 'envFillOpacity',
        fallbackOpacity: 0.1,
        show: p.envShowFill !== false,
      };
    case 'donchian':
      return {
        upperKey: 'upper',
        lowerKey: 'lower',
        color: colorParam(p.dcFillColor, '#26A69A'),
        altColor: null,
        opacityParamKey: 'dcFillOpacity',
        fallbackOpacity: 0.1,
        show: p.dcShowFill !== false,
      };
    case 'keltner':
      return {
        upperKey: 'upper',
        lowerKey: 'lower',
        color: colorParam(p.kcFillColor, '#26A69A'),
        altColor: null,
        opacityParamKey: 'kcFillOpacity',
        fallbackOpacity: 0.1,
        show: p.kcShowFill !== false,
      };
    case 'regression_channel':
      return {
        upperKey: 'upper',
        lowerKey: 'lower',
        color: colorParam(p.rcFillColor, '#26A69A'),
        altColor: null,
        opacityParamKey: 'rcFillOpacity',
        fallbackOpacity: 0.1,
        show: p.rcShowFill !== false,
      };
    case 'ichimoku':
      return {
        upperKey: 'senkouA',
        lowerKey: 'senkouB',
        color: colorParam(p.ichiCloudColor, '#26A69A'),
        altColor: colorParam(p.ichiCloudBearColor, '#EF5350'),
        opacityParamKey: 'ichiCloudOpacity',
        fallbackOpacity: 0.12,
        show: p.ichiShowCloud !== false,
      };
    default:
      return null;
  }
}

export interface QuantPaneSeriesSpec {
  lines: Record<string, QuantLineStyle>;
  histogram: boolean;
}

/** Return only enabled output lines. Hidden outputs are not calculated differently;
 *  this is a presentation switch, preserving each indicator's mathematical series. */
export function filterVisibleQuantLines<T>(
  lines: Record<string, T>,
  params: Record<string, number | boolean | string>
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(lines).filter(([key]) => params[`showLine_${key}`] !== false)
  );
}

export function isQuantHistogramVisible(params: Record<string, number | boolean | string>): boolean {
  return params.showHistogram !== false;
}

export function quantPaneSeriesSpecs(
  id: IndicatorId,
  p: Record<string, number | boolean | string>
): QuantPaneSeriesSpec {
  switch (id) {
    case 'rsi':
      return {
        lines: {
          rsi: { color: colorParam(p.rsiColor, '#B48EF0'), width: widthParam(p.rsiLineWidth, 2) },
          ...(Number(p.rsiMaLength ?? 0) >= 2
            ? { ma: { color: colorParam(p.rsiMaColor, '#F3C969'), width: widthParam(p.rsiMaLineWidth, widthParam(p.rsiLineWidth, 1)) } }
            : {}),
        },
        histogram: false,
      };
    case 'macd':
      return {
        lines: {
          macd: { color: colorParam(p.macdLineColor, '#5B9BD5'), width: widthParam(p.macdLineWidth, 2) },
          signal: { color: colorParam(p.macdSignalColor, '#F06B72'), width: widthParam(p.macdSignalLineWidth, 1) },
        },
        histogram: true,
      };
    case 'atr':
      return { lines: { atr: { color: colorParam(p.atrColor, '#F3C969'), width: widthParam(p.atrLineWidth, 2) } }, histogram: false };
    case 'adx_dmi':
      return {
        lines: {
          adx: { color: colorParam(p.adxColor, '#F3C969'), width: widthParam(p.adxLineWidth, 2) },
          diPlus: { color: colorParam(p.diPlusColor, '#26A69A'), width: widthParam(p.diPlusLineWidth, widthParam(p.diLineWidth, 1)) },
          diMinus: { color: colorParam(p.diMinusColor, '#EF5350'), width: widthParam(p.diMinusLineWidth, widthParam(p.diLineWidth, 1)) },
        },
        histogram: false,
      };
    case 'cci':
      return { lines: { cci: { color: colorParam(p.cciColor, '#5B9BD5'), width: widthParam(p.cciLineWidth, 2) } }, histogram: false };
    case 'williams_r':
      return { lines: { wr: { color: colorParam(p.wrColor, '#B48EF0'), width: widthParam(p.wrLineWidth, 2) } }, histogram: false };
    case 'stoch_rsi':
      return {
        lines: {
          k: { color: colorParam(p.rsrKColor, '#26A69A'), width: widthParam(p.rsrKLineWidth, widthParam(p.rsrLineWidth, 2)) },
          d: { color: colorParam(p.rsrDColor, '#EF5350'), width: widthParam(p.rsrDLineWidth, widthParam(p.rsrLineWidth, 1)) },
        },
        histogram: false,
      };
    case 'roc':
      return { lines: { roc: { color: colorParam(p.rocColor, '#7CD7C4'), width: widthParam(p.rocLineWidth, 2) } }, histogram: false };
    case 'awesome_oscillator':
      return { lines: {}, histogram: true };
    case 'ultimate_oscillator':
      return { lines: { uo: { color: colorParam(p.uoColor, '#B48EF0'), width: widthParam(p.uoLineWidth, 2) } }, histogram: false };
    case 'tsi':
      return {
        lines: {
          tsi: { color: colorParam(p.tsiColor, '#5B9BD5'), width: widthParam(p.tsiLineWidth, 2) },
          signal: { color: colorParam(p.tsiSignalColor, '#F06B72'), width: widthParam(p.tsiSignalLineWidth, 1) },
        },
        histogram: false,
      };
    case 'mfi':
      return { lines: { mfi: { color: colorParam(p.mfiColor, '#7CD7C4'), width: widthParam(p.mfiLineWidth, 2) } }, histogram: false };
    case 'obv':
      return { lines: { obv: { color: colorParam(p.obvColor, '#F3C969'), width: widthParam(p.obvLineWidth, 2) } }, histogram: false };
    case 'cmf':
      return { lines: { cmf: { color: colorParam(p.cmfColor, '#7CD7C4'), width: widthParam(p.cmfLineWidth, 2) } }, histogram: false };
    case 'adl':
      return { lines: { adl: { color: colorParam(p.adlColor, '#B48EF0'), width: widthParam(p.adlLineWidth, 2) } }, histogram: false };
    case 'z_score':
      return { lines: { z: { color: colorParam(p.zColor, '#F3C969'), width: widthParam(p.zLineWidth, 2) } }, histogram: false };
    case 'hurst':
      return { lines: { hurst: { color: colorParam(p.huColor, '#B48EF0'), width: widthParam(p.huLineWidth, 2) } }, histogram: false };
    case 'hist_volatility':
      return { lines: { hv: { color: colorParam(p.hvColor, '#F06B72'), width: widthParam(p.hvLineWidth, 2) } }, histogram: false };
    case 'volume_bars':
      return {
        lines: p.volShowMa !== false
          ? { ma: { color: colorParam(p.volMaColor, '#F3C969'), width: widthParam(p.volMaLineWidth, 1) } }
          : {},
        histogram: true,
      };
    case 'momentum':
      return { lines: { mom: { color: colorParam(p.momColor, '#B48EF0'), width: widthParam(p.momLineWidth, 2) } }, histogram: false };
    case 'trix':
      return {
        lines: {
          trix: { color: colorParam(p.trixColor, '#5B9BD5'), width: widthParam(p.trixLineWidth, 2) },
          signal: { color: colorParam(p.trixSignalColor, '#F06B72'), width: widthParam(p.trixSignalLineWidth, 1) },
        },
        histogram: false,
      };
    case 'dpo':
      return { lines: { dpo: { color: colorParam(p.dpoColor, '#7CD7C4'), width: widthParam(p.dpoLineWidth, 2) } }, histogram: false };
    case 'aroon':
      return {
        lines: {
          up: { color: colorParam(p.aroonUpColor, '#26A69A'), width: widthParam(p.aroonUpLineWidth, widthParam(p.aroonLineWidth, 2)) },
          down: { color: colorParam(p.aroonDownColor, '#EF5350'), width: widthParam(p.aroonDownLineWidth, widthParam(p.aroonLineWidth, 2)) },
        },
        histogram: false,
      };
    case 'vortex':
      return {
        lines: {
          plus: { color: colorParam(p.viPlusColor, '#26A69A'), width: widthParam(p.viPlusLineWidth, widthParam(p.viLineWidth, 2)) },
          minus: { color: colorParam(p.viMinusColor, '#EF5350'), width: widthParam(p.viMinusLineWidth, widthParam(p.viLineWidth, 2)) },
        },
        histogram: false,
      };
    case 'kst':
      return {
        lines: {
          kst: { color: colorParam(p.kstColor, '#5B9BD5'), width: widthParam(p.kstLineWidth, 2) },
          signal: { color: colorParam(p.kstSignalColor, '#F06B72'), width: widthParam(p.kstSignalLineWidth, 1) },
        },
        histogram: false,
      };
    case 'fisher':
      return { lines: { fisher: { color: colorParam(p.fisherColor, '#F3C969'), width: widthParam(p.fisherLineWidth, 2) } }, histogram: false };
    case 'coppock':
      return { lines: { coppock: { color: colorParam(p.coppockColor, '#B48EF0'), width: widthParam(p.coppockLineWidth, 2) } }, histogram: false };
    case 'choppiness':
      return { lines: { chop: { color: colorParam(p.chopColor, '#8994A7'), width: widthParam(p.chopLineWidth, 2) } }, histogram: false };
    case 'ulcer':
      return { lines: { ulcer: { color: colorParam(p.ulcerColor, '#EF5350'), width: widthParam(p.ulcerLineWidth, 2) } }, histogram: false };
    case 'stddev':
      return { lines: { sd: { color: colorParam(p.sdColor, '#7CD7C4'), width: widthParam(p.sdLineWidth, 2) } }, histogram: false };
    case 'cmo':
      return { lines: { cmo: { color: colorParam(p.cmoColor, '#B48EF0'), width: widthParam(p.cmoLineWidth, 2) } }, histogram: false };
    case 'ppo':
      return {
        lines: {
          ppo: { color: colorParam(p.ppoColor, '#5B9BD5'), width: widthParam(p.ppoLineWidth, 2) },
          signal: { color: colorParam(p.ppoSignalColor, '#F06B72'), width: widthParam(p.ppoSignalLineWidth, 1) },
        },
        histogram: true,
      };
    case 'pvo':
      return {
        lines: {
          pvo: { color: colorParam(p.pvoColor, '#5B9BD5'), width: widthParam(p.pvoLineWidth, 2) },
          signal: { color: colorParam(p.pvoSignalColor, '#F06B72'), width: widthParam(p.pvoSignalLineWidth, 1) },
        },
        histogram: true,
      };
    case 'force_index':
      return { lines: { force: { color: colorParam(p.fiColor, '#F3C969'), width: widthParam(p.fiLineWidth, 2) } }, histogram: false };
    case 'elder_ray':
      return {
        lines: {
          bull: { color: colorParam(p.erBullColor, '#26A69A'), width: widthParam(p.erBullLineWidth, 2) },
          bear: { color: colorParam(p.erBearColor, '#EF5350'), width: widthParam(p.erBearLineWidth, 2) },
        },
        histogram: false,
      };
    case 'rvi':
      return {
        lines: {
          rvi: { color: colorParam(p.rviColor, '#5B9BD5'), width: widthParam(p.rviLineWidth, 2) },
          signal: { color: colorParam(p.rviSignalColor, '#F06B72'), width: widthParam(p.rviSignalLineWidth, 1) },
        },
        histogram: false,
      };
    case 'bb_percent':
      return { lines: { percentB: { color: colorParam(p.bbpColor, '#7CD7C4'), width: widthParam(p.bbpLineWidth, 2) } }, histogram: false };
    case 'schaff_trend_cycle':
      return { lines: { stc: { color: colorParam(p.stcColor, '#A78BFA'), width: widthParam(p.stcLineWidth, 2) } }, histogram: false };
    case 'chaikin_oscillator':
      return { lines: { chaikin: { color: colorParam(p.chOscColor, '#5B9BD5'), width: widthParam(p.chOscLineWidth, 2) } }, histogram: false };
    case 'ease_of_movement':
      return { lines: { eom: { color: colorParam(p.eomColor, '#F3C969'), width: widthParam(p.eomLineWidth, 2) } }, histogram: false };
    case 'price_volume_trend':
      return { lines: { pvt: { color: colorParam(p.pvtColor, '#26A69A'), width: widthParam(p.pvtLineWidth, 2) }, signal: { color: colorParam(p.pvtSignalColor, '#F06B72'), width: widthParam(p.pvtSignalLineWidth, 1) } }, histogram: false };
    default:
      return { lines: {}, histogram: false };
  }
}

// Re-export for consumers that want the plain point type
export type { LineValuePoint };
