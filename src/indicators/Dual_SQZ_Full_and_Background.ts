import { INDICATOR_HISTORY_LIMIT } from './history.ts';

export const MAX_TRM_HISTORY = INDICATOR_HISTORY_LIMIT;

export type OHLC = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

export type SqueezeState = 'ON' | 'OFF' | 'NEUTRAL';
export type MomentumTone =
  | 'BULL_STRONG'
  | 'BULL_WEAK'
  | 'BEAR_STRONG'
  | 'BEAR_RECOVERY'
  | 'NEUTRAL';

export type CoreSettings = {
  length: number;
  bbMultiplier: number;
  kcMultiplier: number;
  maLength: number;
  stepAtrFactor: number;
  minTick: number;
};

export type FullColorSettings = Partial<{
  bullStrong: string;
  bullWeak: string;
  bearStrong: string;
  bearRecovery: string;
  neutral: string;
  squeezeOn: string;
  squeezeOff: string;
  squeezeNeutral: string;
  step: string;
  ma: string;
  zigZag: string;
  swingHigh: string;
  swingLow: string;
}>;

export type FullLayerSettings = {
  enabled: boolean;
  calculation: Partial<CoreSettings>;
  colors?: FullColorSettings;
  showMomentumCandles: boolean;
  candleWickFactor: number;
  minimumWickFactor: number;
  candleBodyTransparency: number;
  candleWickTransparency: number;
  candleBorderTransparency: number;
  showStepLine: boolean;
  showMA: boolean;
  showSqueezeDots: boolean;
  showZigZag?: boolean;
  showMarketStructure?: boolean;
};

export type BackgroundLayerSettings = {
  enabled: boolean;
  opacity: number; // area fill opacity 0..0.9
  heightAtr: number;
  smoothing: number;
  sensitivity: number;
  minimumStrength: number;
  showHighlights: boolean;
  highlightColor: string;
  highlightOpacity: number; // 0..0.9
  showGlow: boolean;
  colors?: Partial<Record<MomentumTone, string>>;
};

export type MomentumCandle = { open: number; high: number; low: number; close: number };
export type TrmArrayValue = {
  base: number;
  layer1: number;
  layer2: number;
  sheen: number;
  tip: number;
};

/**
 * One TRM Array layer point produced by the independent Array engine.
 * Numeric-timestamped so the engine stays decoupled from the chart layer types.
 */
export type TrmArrayEnginePoint = {
  time: number;
  tone: MomentumTone;
  trmArray: TrmArrayValue | null;
};

export type DualSettings = {
  full: FullLayerSettings;
  background?: BackgroundLayerSettings;
};

export type FullPoint = {
  time: number;
  momentum: number | null;
  stepLine: number | null;
  ma: number | null;
  squeeze: SqueezeState;
  tone: MomentumTone;
  momentumCandle?: MomentumCandle;
  trmArray?: TrmArrayValue;
};

export type BackgroundPoint = {
  time: number;
  momentum: number | null;
  tone: MomentumTone;
  color: string | null;
  opacity: number;
};

export type DualPoint = {
  time: number;
  full: FullPoint | null;
  background: BackgroundPoint | null;
};

export type SqzPivotKind = 'swing-high' | 'swing-low';
export type SqzPivotTag = 'H' | 'HH' | 'LH' | 'L' | 'HL' | 'LL';
export type SqzStructureKind = 'BOS' | 'CHoCH' | 'INITIAL_BREAK';
export type SqzTrend = 'bullish' | 'bearish' | 'neutral';

export interface SqzPivot {
  id: string;
  kind: SqzPivotKind;
  price: number;
  pivotIndex: number;
  pivotTime: number;
  confirmedIndex: number;
  confirmedTime: number;
  confirmed: boolean;
  tag: SqzPivotTag;
}

export interface SqzStructureLine {
  id: string;
  kind: SqzPivotKind;
  price: number;
  startIndex: number;
  startTime: number;
  confirmedIndex: number;
  confirmedTime: number;
  endIndex: number | null;
  endTime: number | null;
  endReason: 'broken' | 'superseded' | null;
}

export interface SqzStructureEvent {
  id: string;
  kind: SqzStructureKind;
  direction: 'bullish' | 'bearish';
  level: number;
  levelIndex: number;
  index: number;
  time: number;
  priorTrend: SqzTrend;
  newTrend: 'bullish' | 'bearish';
  value: number;
}

export interface SqzStructureResult {
  trend: SqzTrend;
  pivots: SqzPivot[];
  zigZag: SqzPivot[];
  structureLines: SqzStructureLine[];
  structureEvents: SqzStructureEvent[];
}

const DEFAULTS: CoreSettings = {
  length: 20,
  bbMultiplier: 2,
  kcMultiplier: 1.5,
  maLength: 9,
  stepAtrFactor: 0.05,
  minTick: 1e-8,
};

const COLORS: Required<FullColorSettings> = {
  bullStrong: '#00E6B2',
  bullWeak: '#8AF7E1',
  bearStrong: '#FF527A',
  bearRecovery: '#FFB86B',
  neutral: '#A9BCE0',
  squeezeOn: '#FF527A',
  squeezeOff: '#00E6B2',
  squeezeNeutral: '#A9BCE0',
  step: '#55E8F2',
  ma: '#FFD889',
  zigZag: '#D4C4FF',
  swingHigh: '#FF6688',
  swingLow: '#28E0B5',
};

const BG_COLORS: Record<MomentumTone, string> = {
  BULL_STRONG: '#00E6B2',
  BULL_WEAK: '#8AF7E1',
  BEAR_STRONG: '#FF527A',
  BEAR_RECOVERY: '#FFB86B',
  NEUTRAL: '#A9BCE0',
};

function validateSettings(c: CoreSettings): void {
  if (!Number.isInteger(c.length) || c.length < 2 || c.length > 350) {
    throw new Error('length must be an integer between 2 and 350');
  }
  if (!Number.isInteger(c.maLength) || c.maLength < 1 || c.maLength > 350) {
    throw new Error('maLength must be an integer between 1 and 350');
  }
  for (const [k, v] of Object.entries(c)) {
    if (!Number.isFinite(v) || v <= 0) {
      throw new Error(`${k} must be finite and > 0`);
    }
  }
}

function validateCandleAt(data: readonly OHLC[], i: number): void {
  const c = data[i];
  if (![c.time, c.open, c.high, c.low, c.close].every(Number.isFinite)) {
    throw new Error(`Non-finite OHLC at ${i}`);
  }
  if (
    c.high < Math.max(c.open, c.close) ||
    c.low > Math.min(c.open, c.close) ||
    c.high < c.low
  ) {
    throw new Error(`Invalid OHLC range at ${i}`);
  }
  if (i > 0 && c.time <= data[i - 1].time) {
    throw new Error('Candles must be chronological with unique timestamps');
  }
}

function validateCandles(data: readonly OHLC[]): void {
  for (let i = 0; i < data.length; i += 1) {
    validateCandleAt(data, i);
  }
}

function sma(a: number[], end: number, n: number): number | null {
  const s = end - n + 1;
  if (s < 0) return null;
  let v = 0;
  for (let i = s; i <= end; i += 1) v += a[i];
  return v / n;
}

function ema(a: number[], n: number): (number | null)[] {
  const o: (number | null)[] = Array(a.length).fill(null);
  if (a.length < n) return o;
  let seed = 0;
  for (let i = 0; i < n; i += 1) seed += a[i];
  o[n - 1] = seed / n;
  const alpha = 2 / (n + 1);
  for (let i = n; i < a.length; i += 1) {
    o[i] = alpha * a[i] + (1 - alpha) * o[i - 1]!;
  }
  return o;
}

function std(a: number[], end: number, n: number): number | null {
  const m = sma(a, end, n);
  if (m === null) return null;
  let sum = 0;
  for (let i = end - n + 1; i <= end; i += 1) sum += (a[i] - m) ** 2;
  return Math.sqrt(sum / n);
}

function extreme(a: number[], end: number, n: number, isHigh: boolean): number | null {
  const s = end - n + 1;
  if (s < 0) return null;
  let v = isHigh ? -Infinity : Infinity;
  for (let i = s; i <= end; i += 1) v = isHigh ? Math.max(v, a[i]) : Math.min(v, a[i]);
  return v;
}

function linRegEnd(a: number[], end: number, n: number): number | null {
  const s = end - n + 1;
  if (s < 0) return null;
  const xm = (n - 1) / 2;
  let ym = 0;
  for (let i = s; i <= end; i += 1) ym += a[i];
  ym /= n;
  let num = 0;
  let den = 0;
  for (let j = 0; j < n; j += 1) {
    num += (j - xm) * (a[s + j] - ym);
    den += (j - xm) ** 2;
  }
  return den === 0 ? ym : ym + (num / den) * (n - 1 - xm);
}

function tone(now: number | null, prev: number | null): MomentumTone {
  if (now === null || now === 0) return 'NEUTRAL';
  if (now > 0) return prev !== null && now < prev ? 'BULL_WEAK' : 'BULL_STRONG';
  return prev !== null && now > prev ? 'BEAR_RECOVERY' : 'BEAR_STRONG';
}

interface CoreComputedState {
  c: CoreSettings;
  h: number[];
  l: number[];
  cl: number[];
  tr: number[];
  atr: (number | null)[];
  kc: (number | null)[];
  detrend: number[];
  dValid: boolean[];
  mom: (number | null)[];
  step: (number | null)[];
  ma: (number | null)[];
  sq: SqueezeState[];
  points: FullPoint[];
}

function computeBarAt(state: CoreComputedState, i: number): void {
  const { c, h, l, cl, tr, atr, kc, detrend, dValid, mom, step, ma, sq } = state;
  tr[i] = i === 0
    ? h[i] - l[i]
    : Math.max(h[i] - l[i], Math.abs(h[i] - cl[i - 1]), Math.abs(l[i] - cl[i - 1]));

  // Progressive EMA seed: starts on the first candle, then uses the configured alpha.
  const alpha = 2 / (c.length + 1);
  atr[i] = i === 0 ? tr[i] : alpha * tr[i] + (1 - alpha) * (atr[i - 1] ?? tr[i]);
  kc[i] = i === 0 ? cl[i] : alpha * cl[i] + (1 - alpha) * (kc[i - 1] ?? cl[i]);

  const availableLength = Math.max(1, Math.min(c.length, i + 1));
  const availableMaLength = Math.max(1, Math.min(c.maLength, i + 1));
  const avg = sma(cl, i, availableLength)!;
  const hh = extreme(h, i, availableLength, true)!;
  const ll = extreme(l, i, availableLength, false)!;
  const sd = std(cl, i, availableLength)!;

  const bu = avg + c.bbMultiplier * sd;
  const bl = avg - c.bbMultiplier * sd;
  const ku = kc[i]! + c.kcMultiplier * atr[i]!;
  const kl = kc[i]! - c.kcMultiplier * atr[i]!;
  sq[i] = bu < ku && bl > kl ? 'ON' : bu > ku && bl < kl ? 'OFF' : 'NEUTRAL';

  detrend[i] = cl[i] - ((hh + ll) / 2 + avg) / 2;
  dValid[i] = Number.isFinite(detrend[i]);
  mom[i] = dValid[i] ? linRegEnd(detrend, i, availableLength) : null;

  const stepSize = Math.max(atr[i]! * c.stepAtrFactor, c.minTick);
  step[i] = mom[i] !== null && Number.isFinite(mom[i]!)
    ? Math.round(mom[i]! / stepSize) * stepSize
    : null;

  const maStart = i - availableMaLength + 1;
  let sum = 0;
  for (let j = maStart; j <= i; j += 1) sum += step[j] ?? 0;
  ma[i] = step[i] !== null ? sum / availableMaLength : null;
}

function createCoreState(data: readonly OHLC[], c: CoreSettings): CoreComputedState {
  const n = data.length;
  const h = data.map((v) => v.high);
  const l = data.map((v) => v.low);
  const cl = data.map((v) => v.close);
  const state: CoreComputedState = {
    c,
    h,
    l,
    cl,
    tr: Array<number>(n).fill(0),
    atr: Array<number | null>(n).fill(null),
    kc: Array<number | null>(n).fill(null),
    detrend: Array<number>(n).fill(0),
    dValid: Array<boolean>(n).fill(false),
    mom: Array<number | null>(n).fill(null),
    step: Array<number | null>(n).fill(null),
    ma: Array<number | null>(n).fill(null),
    sq: Array<SqueezeState>(n).fill('NEUTRAL'),
    points: [],
  };
  for (let i = 0; i < n; i += 1) computeBarAt(state, i);
  state.points = data.map((v, i) => ({
    time: v.time,
    momentum: state.mom[i],
    stepLine: state.step[i],
    ma: state.ma[i],
    squeeze: state.sq[i],
    tone: tone(state.mom[i], i ? state.mom[i - 1] : null),
  }));
  return state;
}

function calculateCore(data: OHLC[], user: Partial<CoreSettings>): FullPoint[] {
  const c: CoreSettings = {
    length: user.length ?? DEFAULTS.length,
    bbMultiplier: user.bbMultiplier ?? DEFAULTS.bbMultiplier,
    kcMultiplier: user.kcMultiplier ?? DEFAULTS.kcMultiplier,
    maLength: user.maLength ?? DEFAULTS.maLength,
    stepAtrFactor: user.stepAtrFactor ?? DEFAULTS.stepAtrFactor,
    minTick: user.minTick ?? DEFAULTS.minTick,
  };
  validateSettings(c);
  validateCandles(data);
  return createCoreState(data, c).points;
}

/**
 * Public windowed core computation used by the independent TRM Array engine.
 * Applies the 350-bar TRM budget, validates the candles and returns the
 * momentum/step/MA/squeeze/tone series for the requested calculation settings.
 */
export function calculateTrmCorePoints(
  data: readonly OHLC[],
  calculation: Partial<CoreSettings>,
): FullPoint[] {
  const windowData: OHLC[] =
    data.length > MAX_TRM_HISTORY ? data.slice(-MAX_TRM_HISTORY) : Array.from(data);
  return calculateCore(windowData, calculation);
}

/**
 * Deterministic Squeeze Momentum ZigZag & Market Structure engine:
 * - ZigZag alternates High pivots above 0 and Low pivots below 0.
 * - An exact momentum close at 0 confirms the active swing; a direct polarity flip also confirms it.
 * - Synthetic candle wicks are ignored by this engine so center-straddling visuals cannot retrigger pivots.
 * - Market Structure tests chronological momentum breaks of confirmed Swing Highs (> 0) and
 *   Swing Lows (< 0) to emit BOS / CHoCH / INITIAL_BREAK events and horizontal Swing lines.
 */
export function calculateSqueezeZigZagAndStructure(
  inputPoints: readonly FullPoint[],
): SqzStructureResult {
  // Public boundary: structure calculations never inspect more than the newest 350 bars.
  const offset = Math.max(0, inputPoints.length - MAX_TRM_HISTORY);
  const points = offset > 0 ? inputPoints.slice(-MAX_TRM_HISTORY) : inputPoints;
  const n = points.length;
  if (n === 0) {
    return {
      trend: 'neutral',
      pivots: [],
      zigZag: [],
      structureLines: [],
      structureEvents: [],
    };
  }

  const pivots: SqzPivot[] = [];
  const structureLines: SqzStructureLine[] = [];
  const structureEvents: SqzStructureEvent[] = [];

  type ActiveSqzLevel = { pivot: SqzPivot; line: SqzStructureLine; broken: boolean };
  let trend: SqzTrend = 'neutral';
  const swingState: { high: ActiveSqzLevel | null; low: ActiveSqzLevel | null } = {
    high: null,
    low: null,
  };
  let prevConfirmedHighPrice: number | null = null;
  let prevConfirmedLowPrice: number | null = null;

  let currentSide: 'high' | 'low' | null = null;
  let curExtreme: { index: number; time: number; value: number } | null = null;
  let prevValidMom: number | null = null;

  const confirmPivot = (
    kind: SqzPivotKind,
    extremePt: { index: number; time: number; value: number },
    confirmedIdx: number,
    confirmedTime: number,
  ) => {
    let tag: SqzPivotTag;
    if (kind === 'swing-high') {
      tag =
        prevConfirmedHighPrice === null
          ? 'H'
          : extremePt.value >= prevConfirmedHighPrice
            ? 'HH'
            : 'LH';
      prevConfirmedHighPrice = extremePt.value;
    } else {
      tag =
        prevConfirmedLowPrice === null
          ? 'L'
          : extremePt.value <= prevConfirmedLowPrice
            ? 'LL'
            : 'HL';
      prevConfirmedLowPrice = extremePt.value;
    }

    const pivot: SqzPivot = {
      id: `sqz-pivot-${kind}-${extremePt.index}`,
      kind,
      price: extremePt.value,
      pivotIndex: extremePt.index,
      pivotTime: extremePt.time,
      confirmedIndex: confirmedIdx,
      confirmedTime,
      confirmed: true,
      tag,
    };
    pivots.push(pivot);

    if (kind === 'swing-high') {
      if (swingState.high !== null && swingState.high.line.endIndex === null) {
        swingState.high.line.endIndex = confirmedIdx;
        swingState.high.line.endTime = confirmedTime;
        swingState.high.line.endReason = 'superseded';
      }
      const line: SqzStructureLine = {
        id: `sqz-line-high-${pivot.pivotIndex}`,
        kind: 'swing-high',
        price: pivot.price,
        startIndex: pivot.pivotIndex,
        startTime: pivot.pivotTime,
        confirmedIndex: confirmedIdx,
        confirmedTime,
        endIndex: null,
        endTime: null,
        endReason: null,
      };
      structureLines.push(line);
      swingState.high = { pivot, line, broken: false };
    } else {
      if (swingState.low !== null && swingState.low.line.endIndex === null) {
        swingState.low.line.endIndex = confirmedIdx;
        swingState.low.line.endTime = confirmedTime;
        swingState.low.line.endReason = 'superseded';
      }
      const line: SqzStructureLine = {
        id: `sqz-line-low-${pivot.pivotIndex}`,
        kind: 'swing-low',
        price: pivot.price,
        startIndex: pivot.pivotIndex,
        startTime: pivot.pivotTime,
        confirmedIndex: confirmedIdx,
        confirmedTime,
        endIndex: null,
        endTime: null,
        endReason: null,
      };
      structureLines.push(line);
      swingState.low = { pivot, line, broken: false };
    }
  };

  for (let i = 0; i < n; i += 1) {
    const pt = points[i];
    const val = pt.momentum;
    if (val === null || !Number.isFinite(val)) continue;

    // 1. Test Market Structure breaks only against already-confirmed levels
    if (prevValidMom !== null) {
      const curHigh = swingState.high;
      const curLow = swingState.low;
      const breaksUp =
        curHigh !== null &&
        !curHigh.broken &&
        prevValidMom <= curHigh.pivot.price &&
        val > curHigh.pivot.price;
      const breaksDown =
        curLow !== null &&
        !curLow.broken &&
        prevValidMom >= curLow.pivot.price &&
        val < curLow.pivot.price;

      if (breaksUp && curHigh) {
        const priorTrend = trend;
        const kind: SqzStructureKind =
          priorTrend === 'neutral'
            ? 'INITIAL_BREAK'
            : priorTrend === 'bullish'
              ? 'BOS'
              : 'CHoCH';
        structureEvents.push({
          id: `sqz-struct-${kind}-${i}`,
          kind,
          direction: 'bullish',
          level: curHigh.pivot.price,
          levelIndex: curHigh.pivot.pivotIndex,
          index: i,
          time: pt.time,
          priorTrend,
          newTrend: 'bullish',
          value: val,
        });
        curHigh.broken = true;
        curHigh.line.endIndex = i;
        curHigh.line.endTime = pt.time;
        curHigh.line.endReason = 'broken';
        trend = 'bullish';
      } else if (breaksDown && curLow) {
        const priorTrend = trend;
        const kind: SqzStructureKind =
          priorTrend === 'neutral'
            ? 'INITIAL_BREAK'
            : priorTrend === 'bearish'
              ? 'BOS'
              : 'CHoCH';
        structureEvents.push({
          id: `sqz-struct-${kind}-${i}`,
          kind,
          direction: 'bearish',
          level: curLow.pivot.price,
          levelIndex: curLow.pivot.pivotIndex,
          index: i,
          time: pt.time,
          priorTrend,
          newTrend: 'bearish',
          value: val,
        });
        curLow.broken = true;
        curLow.line.endIndex = i;
        curLow.line.endTime = pt.time;
        curLow.line.endReason = 'broken';
        trend = 'bearish';
      }
    }

    // 2. ZigZag is driven by actual momentum close, never by synthetic wicks.
    // Exact zero confirms the active swing. Consecutive zero bars cannot create
    // duplicate pivots because the active side is cleared after the first touch.
    if (val === 0) {
      if (currentSide === 'high' && curExtreme && curExtreme.value > 0) {
        confirmPivot('swing-high', curExtreme, i, pt.time);
      } else if (currentSide === 'low' && curExtreme && curExtreme.value < 0) {
        confirmPivot('swing-low', curExtreme, i, pt.time);
      }
      currentSide = null;
      curExtreme = null;
    } else if (val > 0) {
      if (currentSide === null) {
        currentSide = 'high';
        curExtreme = { index: i, time: pt.time, value: val };
      } else if (currentSide === 'high') {
        if (!curExtreme || val >= curExtreme.value) curExtreme = { index: i, time: pt.time, value: val };
      } else {
        if (curExtreme && curExtreme.value < 0) confirmPivot('swing-low', curExtreme, i, pt.time);
        currentSide = 'high';
        curExtreme = { index: i, time: pt.time, value: val };
      }
    } else {
      if (currentSide === null) {
        currentSide = 'low';
        curExtreme = { index: i, time: pt.time, value: val };
      } else if (currentSide === 'low') {
        if (!curExtreme || val <= curExtreme.value) curExtreme = { index: i, time: pt.time, value: val };
      } else {
        if (curExtreme && curExtreme.value > 0) confirmPivot('swing-high', curExtreme, i, pt.time);
        currentSide = 'low';
        curExtreme = { index: i, time: pt.time, value: val };
      }
    }

    prevValidMom = val;
  }

  // Append active forming wave's current extreme for complete ZigZag visualization
  const zigZag: SqzPivot[] = [...pivots];
  if (currentSide !== null && curExtreme !== null) {
    if (currentSide === 'high' && curExtreme.value > 0) {
      const tag: SqzPivotTag =
        prevConfirmedHighPrice === null
          ? 'H'
          : curExtreme.value >= prevConfirmedHighPrice
            ? 'HH'
            : 'LH';
      zigZag.push({
        id: `sqz-pivot-high-live-${curExtreme.index}`,
        kind: 'swing-high',
        price: curExtreme.value,
        pivotIndex: curExtreme.index,
        pivotTime: curExtreme.time,
        confirmedIndex: curExtreme.index,
        confirmedTime: curExtreme.time,
        confirmed: false,
        tag,
      });
    } else if (currentSide === 'low' && curExtreme.value < 0) {
      const tag: SqzPivotTag =
        prevConfirmedLowPrice === null
          ? 'L'
          : curExtreme.value <= prevConfirmedLowPrice
            ? 'LL'
            : 'HL';
      zigZag.push({
        id: `sqz-pivot-low-live-${curExtreme.index}`,
        kind: 'swing-low',
        price: curExtreme.value,
        pivotIndex: curExtreme.index,
        pivotTime: curExtreme.time,
        confirmedIndex: curExtreme.index,
        confirmedTime: curExtreme.time,
        confirmed: false,
        tag,
      });
    }
  }

  // Restore source-array coordinates when a caller supplied more than the budget.
  if (offset > 0) {
    for (const pivot of pivots) {
      pivot.pivotIndex += offset;
      pivot.confirmedIndex += offset;
      pivot.id = `sqz-pivot-${pivot.kind}-${pivot.pivotIndex}`;
    }
    for (const line of structureLines) {
      line.startIndex += offset;
      line.confirmedIndex += offset;
      if (line.endIndex !== null) line.endIndex += offset;
      line.id = `sqz-line-${line.kind}-${line.startIndex}`;
    }
    for (const event of structureEvents) {
      event.levelIndex += offset;
      event.index += offset;
    }
  }

  return {
    trend,
    pivots,
    zigZag,
    structureLines,
    structureEvents,
  };
}

/**
 * Fingerprint a candle prefix [0 .. count - 1] using exact Float64 bit patterns
 * so live ticks on bar N-1 never re-hash unchanged closed bars and any middle-history
 * edit immediately invalidates the cache.
 */
function fingerprintPrefix(data: readonly OHLC[], count: number): string {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  let hashA = 2166136261;
  let hashB = 0x9e3779b9;
  const mix = (value: number) => {
    view.setFloat64(0, value, true);
    const low = view.getUint32(0, true);
    const high = view.getUint32(4, true);
    hashA = Math.imul(hashA ^ low, 16777619);
    hashA = Math.imul(hashA ^ high, 16777619);
    hashB = Math.imul(hashB ^ high, 2246822519);
    hashB = Math.imul(hashB ^ low, 3266489917);
  };
  for (let i = 0; i < count; i += 1) {
    const c = data[i];
    mix(c.time);
    mix(c.open);
    mix(c.high);
    mix(c.low);
    mix(c.close);
  }
  return `${count}:${(hashA >>> 0).toString(36)}:${(hashB >>> 0).toString(36)}`;
}

/**
 * Single-layer incremental cache keyed by calculation parameters + closed prefix
 * fingerprint + last timestamp. On real-time candle ticks or 1-bar appends, only the
 * trailing bar(s) are evaluated in O(length + maLength) instead of recomputing full history.
 */
export class DualSqueezeLayerCache {
  private configKey = '';
  private closedCount = 0;
  private closedFingerprint = '';
  private lastBarSnapshot: OHLC | null = null;
  private state: CoreComputedState | null = null;
  public fullRecomputes = 0;
  public incrementalUpdates = 0;
  public cacheHits = 0;

  clear(): void {
    this.configKey = '';
    this.closedCount = 0;
    this.closedFingerprint = '';
    this.lastBarSnapshot = null;
    this.state = null;
  }

  compute(data: OHLC[], user: Partial<CoreSettings>): FullPoint[] {
    // Enforce the TRM budget at the engine boundary, even for callers that
    // bypass TerminalChart's normal 350-bar window selector.
    if (data.length > MAX_TRM_HISTORY) data = data.slice(-MAX_TRM_HISTORY);
    const c: CoreSettings = { ...DEFAULTS, ...user };
    validateSettings(c);

    const cfgKey = `${c.length}|${c.bbMultiplier}|${c.kcMultiplier}|${c.maLength}|${c.stepAtrFactor}|${c.minTick}`;
    const n = data.length;
    if (n === 0) {
      this.clear();
      this.configKey = cfgKey;
      return [];
    }

    // Exact cache hit (identical bar count, identical closed prefix, identical last OHLC)
    if (
      this.state &&
      this.configKey === cfgKey &&
      n === this.state.points.length &&
      this.lastBarSnapshot &&
      data[n - 1].time === this.lastBarSnapshot.time &&
      data[n - 1].open === this.lastBarSnapshot.open &&
      data[n - 1].high === this.lastBarSnapshot.high &&
      data[n - 1].low === this.lastBarSnapshot.low &&
      data[n - 1].close === this.lastBarSnapshot.close
    ) {
      const prefixCount = Math.max(0, n - 1);
      if (prefixCount === this.closedCount && fingerprintPrefix(data, prefixCount) === this.closedFingerprint) {
        this.cacheHits += 1;
        return this.state.points;
      }
    }

    // Incremental fast path for live tick update (same length) or 1-bar append (n === prev + 1)
    if (
      this.state &&
      this.configKey === cfgKey &&
      n >= c.length + 1 &&
      (n === this.state.points.length || n === this.state.points.length + 1)
    ) {
      const unchangedPrefixCount = this.state.points.length - 1;
      if (unchangedPrefixCount >= c.length && unchangedPrefixCount < n) {
        const prefixFp = fingerprintPrefix(data, unchangedPrefixCount);
        const matchesCachedPrefix =
          unchangedPrefixCount === this.closedCount
            ? prefixFp === this.closedFingerprint
            : data[unchangedPrefixCount - 1].time === this.state.points[unchangedPrefixCount - 1].time &&
              data[unchangedPrefixCount - 1].close === this.state.cl[unchangedPrefixCount - 1];

        if (matchesCachedPrefix) {
          // Validate only the updated/appended bar(s)
          for (let i = unchangedPrefixCount; i < n; i += 1) {
            validateCandleAt(data, i);
          }

          const st = this.state;
          st.h.length = n;
          st.l.length = n;
          st.cl.length = n;
          st.tr.length = n;
          st.atr.length = n;
          st.kc.length = n;
          st.detrend.length = n;
          st.dValid.length = n;
          st.mom.length = n;
          st.step.length = n;
          st.ma.length = n;
          st.sq.length = n;
          st.points = st.points.slice(0, unchangedPrefixCount);

          for (let i = unchangedPrefixCount; i < n; i += 1) {
            const bar = data[i];
            st.h[i] = bar.high;
            st.l[i] = bar.low;
            st.cl[i] = bar.close;
            computeBarAt(st, i);
            st.points.push({
              time: bar.time,
              momentum: st.mom[i],
              stepLine: st.step[i],
              ma: st.ma[i],
              squeeze: st.sq[i],
              tone: tone(st.mom[i], i ? st.mom[i - 1] : null),
            });
          }

          this.closedCount = Math.max(0, n - 1);
          this.closedFingerprint = fingerprintPrefix(data, this.closedCount);
          const tail = data[n - 1];
          this.lastBarSnapshot = { ...tail };
          this.incrementalUpdates += 1;
          return st.points;
        }
      }
    }

    // Full validated rebuild uses the same progressive warm-up kernel as the public calculation.
    validateCandles(data);
    const st = createCoreState(data, c);

    this.state = st;
    this.configKey = cfgKey;
    this.closedCount = Math.max(0, n - 1);
    this.closedFingerprint = fingerprintPrefix(data, this.closedCount);
    this.lastBarSnapshot = { ...data[n - 1] };
    this.fullRecomputes += 1;
    return st.points;
  }
}

/**
 * TRM Candles layer (independent): builds synthetic momentum OHLC from the
 * candle engine's own core points. Each candle straddles the zero line:
 *   High = max(open, close, 0) + wick, Low = min(open, close, 0) - wick.
 */
export function composeTrmCandlePoints(
  inputData: readonly OHLC[],
  inputCorePoints: FullPoint[] | null,
  fullSettings?: FullLayerSettings,
): Array<FullPoint | null> {
  if (!fullSettings?.enabled) return inputData.map(() => null);
  // Keep direct callers inside the same 350-bar budget and preserve tail alignment.
  const dataOffset = Math.max(0, inputData.length - MAX_TRM_HISTORY);
  const data = dataOffset > 0 ? inputData.slice(-MAX_TRM_HISTORY) : inputData;
  const corePoints = inputCorePoints
    ? inputCorePoints.length === inputData.length
      ? inputCorePoints.slice(-MAX_TRM_HISTORY)
      : inputCorePoints.slice(-data.length)
    : null;
  const candleWickFactor = Math.max(0, Math.min(1, Number(fullSettings?.candleWickFactor ?? 0.22)));
  const minimumWickFactor = Math.max(0, Math.min(0.5, Number(fullSettings?.minimumWickFactor ?? 0.08)));
  let averageMomentumMove: number | null = null;
  let previousMomentum: number | null = null;

  return data.map((c, i) => {
    const source = corePoints?.[i] ?? null;
    if (!source) return null;
    const momentum = source.momentum;
    const momentumOpen = momentum === null ? null : (previousMomentum ?? 0);
    const momentumClose = momentum;
    const bodyMove = momentumOpen === null || momentumClose === null ? null : Math.abs(momentumClose - momentumOpen);
    if (bodyMove !== null) {
      averageMomentumMove = averageMomentumMove === null
        ? bodyMove
        : (2 / 6) * bodyMove + (1 - 2 / 6) * averageMomentumMove;
    }
    const wick = bodyMove === null ? null : Math.max(
      bodyMove * candleWickFactor,
      (averageMomentumMove ?? 0) * minimumWickFactor,
      Math.max((averageMomentumMove ?? 0) * 0.02, 1e-10),
    );
    const momentumCandle: MomentumCandle | undefined = momentumOpen !== null && momentumClose !== null && wick !== null
      ? {
        open: momentumOpen,
        close: momentumClose,
        high: Math.max(momentumOpen, momentumClose, 0) + wick,
        low: Math.min(momentumOpen, momentumClose, 0) - wick,
      }
      : undefined;
    if (momentum !== null) previousMomentum = momentum;
    return { ...source, momentumCandle };
  });
}

/**
 * TRM Array layer (independent): Liquid Glass wave values on the price chart
 * computed from the Array engine's own core points and its own visual settings.
 * The area EMA of TR keeps a fixed 15-bar alpha; momentum smoothing uses the
 * configured Array smoothing period.
 */
export function composeTrmArrayPoints(
  inputData: readonly OHLC[],
  inputCorePoints: FullPoint[] | null,
  arraySettings: BackgroundLayerSettings,
): TrmArrayEnginePoint[] {
  // Keep direct callers inside the same 350-bar budget and preserve tail alignment.
  const dataOffset = Math.max(0, inputData.length - MAX_TRM_HISTORY);
  const data = dataOffset > 0 ? inputData.slice(-MAX_TRM_HISTORY) : inputData;
  const corePoints = inputCorePoints
    ? inputCorePoints.length === inputData.length
      ? inputCorePoints.slice(-MAX_TRM_HISTORY)
      : inputCorePoints.slice(-data.length)
    : null;
  const smoothing = Math.max(1, Math.min(20, Math.round(arraySettings.smoothing ?? 3)));
  const sensitivity = Math.max(0.5, Math.min(12, Number(arraySettings.sensitivity ?? 4)));
  const minStrength = Math.max(0, Math.min(0.75, Number(arraySettings.minimumStrength ?? 0.25)));
  const heightAtr = Math.max(0.05, Math.min(1.5, Number(arraySettings.heightAtr ?? 0.6)));
  const alpha = 2 / (smoothing + 1);
  const atrAlpha = 2 / 15;
  let areaAtr: number | null = null;
  let areaMomentum: number | null = null;

  return data.map((c, i) => {
    const source = corePoints?.[i] ?? null;
    const momentum = source?.momentum ?? null;
    const previousClose = i > 0 ? data[i - 1].close : c.close;
    const tr = i === 0
      ? c.high - c.low
      : Math.max(c.high - c.low, Math.abs(c.high - previousClose), Math.abs(c.low - previousClose));
    areaAtr = areaAtr === null ? tr : atrAlpha * tr + (1 - atrAlpha) * areaAtr;

    if (momentum !== null) {
      areaMomentum = areaMomentum === null ? momentum : alpha * momentum + (1 - alpha) * areaMomentum;
    }

    const rawRatio = areaMomentum !== null && areaAtr !== null && areaAtr > 0 ? areaMomentum / areaAtr : null;
    const scaled = rawRatio === null ? null : Math.max(-1, Math.min(1, rawRatio * sensitivity));
    let visibleMomentum = scaled;
    if (scaled !== null && scaled > 0) visibleMomentum = Math.max(scaled, minStrength);
    else if (scaled !== null && scaled < 0) visibleMomentum = Math.min(scaled, -minStrength);
    const offset = visibleMomentum !== null && areaAtr !== null ? visibleMomentum * areaAtr * heightAtr : null;
    const base = (c.high + c.low + c.close) / 3;
    const trmArray: TrmArrayValue | null = arraySettings.enabled !== false && offset !== null
      ? {
        base,
        layer1: base + offset * 0.34,
        layer2: base + offset * 0.70,
        sheen: base + offset * 0.88,
        tip: base + offset,
      }
      : null;
    return { time: c.time, tone: source?.tone ?? 'NEUTRAL', trmArray };
  });
}

export function buildDualPointsFromLayers(
  data: readonly OHLC[],
  fullPoints: FullPoint[] | null,
  unusedBgPoints: FullPoint[] | null = null,
  bgSettings?: BackgroundLayerSettings,
  fullSettings?: FullLayerSettings,
): DualPoint[] {
  // Keep the public composition helper bounded and preserve point alignment.
  if (data.length > MAX_TRM_HISTORY) {
    const offset = data.length - MAX_TRM_HISTORY;
    data = data.slice(offset);
    fullPoints = fullPoints?.slice(offset) ?? null;
  }
  const candlePoints = composeTrmCandlePoints(data, fullPoints, fullSettings);
  const arraySettings = bgSettings;
  const arrayPoints = arraySettings
    ? composeTrmArrayPoints(data, fullPoints, arraySettings)
    : [];
  return data.map((c, i) => {
    const full = candlePoints[i] ?? null;
    if (full && arrayPoints[i]?.trmArray) {
      full.trmArray = arrayPoints[i].trmArray;
    }
    return { time: c.time, full, background: null };
  });
}

/**
 * Legacy combined composition (kept for the public compute helper): momentum
 * candles in the oscillator pane + TRM Array overlay on price from one core.
 * The shipped chart drives TWO independent engines instead — see
 * composeTrmCandlePoints (TRM Candles) and composeTrmArrayPoints (TRM Array).
 */
export function calculateDualSqueezePanel(data: OHLC[], settings: DualSettings): DualPoint[] {
  const windowData = data.length > MAX_TRM_HISTORY ? data.slice(-MAX_TRM_HISTORY) : data;
  validateCandles(windowData);
  const engineEnabled = settings.full.enabled || settings.background?.enabled === true;
  const full = engineEnabled ? calculateCore(windowData, settings.full.calculation) : null;
  return buildDualPointsFromLayers(windowData, full, null, settings.background, settings.full);
}

export function getFullLayerColors(user: FullColorSettings = {}): Required<FullColorSettings> {
  return { ...COLORS, ...user };
}

export function getBackgroundLayerColors(user: Partial<Record<MomentumTone, string>> = {}) {
  return { ...BG_COLORS, ...user };
}

export const DEFAULT_DUAL_SETTINGS: DualSettings = {
  full: {
    enabled: true,
    calculation: {
      length: 20,
      bbMultiplier: 2,
      kcMultiplier: 1.5,
      maLength: 9,
      stepAtrFactor: 0.05,
    },
    showMomentumCandles: true,
    candleWickFactor: 0.22,
    minimumWickFactor: 0.08,
    candleBodyTransparency: 12,
    candleWickTransparency: 0,
    candleBorderTransparency: 0,
    showStepLine: true,
    showMA: true,
    showSqueezeDots: true,
    showZigZag: true,
    showMarketStructure: true,
  },
  background: {
    enabled: true,
    opacity: 0.68,
    heightAtr: 0.6,
    smoothing: 3,
    sensitivity: 4,
    minimumStrength: 0.25,
    showHighlights: true,
    highlightColor: '#E9FCFF',
    highlightOpacity: 0.48,
    showGlow: true,
  },
};
