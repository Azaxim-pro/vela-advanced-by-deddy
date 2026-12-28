/**
 * SMC PRO – Smart Money Structure v17.2 – deterministic TypeScript port.
 *
 * Input: chronologically ordered, CLOSED OHLCV candles; calculations are capped
 * at the newest 350 bars. Output: external/internal structure, BOS/CHoCH,
 * order blocks, breakers, supply/demand bases, EQH/EQL liquidity pools, FVG,
 * zone lifecycle, diagnostics, and event signals.
 *
 * This module does not place orders and does not claim predictive certainty.
 * SMC labels are operational definitions; they are not exchange-native data.
 */

import type { Candle } from '../types/market';
import { INDICATOR_HISTORY_LIMIT } from './history';

export const SMC_HISTORY_LIMIT = INDICATOR_HISTORY_LIMIT;

export type Direction = "bullish" | "bearish";
export type MarketTrend = Direction | "neutral";
export type StructureKind = "BOS" | "CHoCH" | "INITIAL_BREAK";
export type ZoneKind = "order-block" | "breaker-block" | "demand" | "supply" | "fair-value-gap";
export type ZoneStatus =
  | "active"
  | "touched"
  | "mitigated"
  | "invalidated"
  | "expired";
export type StructureLineKind = "swing-high" | "swing-low";
export type SignalKind =
  | "structure-break"
  | "order-block-created"
  | "breaker-formed"
  | "breaker-rejection"
  | "zone-created"
  | "zone-touched"
  | "zone-mitigated"
  | "zone-invalidated"
  | "zone-expired"
  | "fvg-created"
  | "liquidity-sweep"
  | "internal-structure-break"
  | "late-pivot-break";

export interface OHLCVBar {
  /** Unix timestamp in seconds, matching the application Candle contract. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Volume units must remain homogeneous inside each relative-volume comparison. */
  volumeKind?: 'trade' | 'tick' | 'none' | 'unknown';
}

export interface IndicatorConfig {
  /** Bars to the left of a candidate pivot. */
  swingLeft: number;
  /** Bars to the right required to confirm a pivot. */
  swingRight: number;
  atrPeriod: number;
  /** Close distance beyond a swing level, expressed in ATR. */
  breakBufferAtr: number;
  /** Minimum true-range expansion for a displacement candle. */
  displacementAtr: number;
  /** Minimum candle-body / high-low ratio for displacement. */
  minBodyFraction: number;
  /** Search depth for an OB origin candle. */
  obLookback: number;
  /** Maximum bars between opposing candle and displacement candle. */
  obMaxDisplacementBars: number;
  baseMinBars: number;
  baseMaxBars: number;
  /** Maximum base height divided by mean ATR of the base. */
  baseRangeAtr: number;
  /** Maximum mean body fraction for a base. */
  baseMaxAvgBodyFraction: number;
  /** Additional ATR distance required to invalidate a zone. */
  zoneInvalidationBufferAtr: number;
  /** Penetration depth (0..1) at which a zone is considered mitigated. */
  mitigationDepth: number;
  /** Maximum age of a zone in bars. */
  maxZoneAge: number;
  /** Maximum retained core zones (OB / breaker / demand / supply). */
  maxZones: number;
  /** Maximum retained FVG zones, tracked independently from core zones. */
  maxFvgZones: number;
  /** Minimum fair-value-gap height relative to ATR. */
  minimumFvgAtr: number;
  /** Minimum quality score for newly created zones (0..100). */
  minimumZoneQuality: number;
  /** EQH/EQL pool lifetime, measured from pool formation. */
  maxLiquidityPoolAge: number;
  /** Maximum pivot-origin separation for pairing equal highs/lows. */
  maxPivotPairDistance: number;
  /** ATR-scaled tolerance used to pair equal pivots. */
  equalLevelToleranceAtr: number;
  /** ATR-scaled wick penetration required to consume/sweep liquidity. */
  liquiditySweepBufferAtr: number;
  /** Independent internal-structure pivot left/right lengths. */
  internalSwingLeft: number;
  internalSwingRight: number;
  /** Feature switches from SMC PRO – Smart Money Structure v17.2. */
  showFvg: boolean;
  showInternalStructure: boolean;
  showLiquidityLevels: boolean;
  showStructureLevels: boolean;
  anchorSwingLinesAtPivot: boolean;
  /** Maximum swing structure lines retained per side. */
  retainedStructureLines: number;
  /** Liquid Glass style controls use transparency percentages, not opacity fractions. */
  zoneFillTransparency: number;
  zoneBorderTransparency: number;
  structureLineTransparency: number;
  liquidityLineTransparency: number;
  zoneBorderWidth: number;
  /** Minimum overlap ratio used to suppress duplicate same-kind zones. */
  dedupeOverlap: number;
  /** Explicit volume provenance; Unknown is diagnostic and never receives a definitive grade. */
  volumeMode: SmcVolumeMode;
  /** Display-only height padding on each side of a zone. */
  visualPadding: number;
}

export const DEFAULT_CONFIG: Readonly<IndicatorConfig> = Object.freeze({
  swingLeft: 3,
  swingRight: 3,
  atrPeriod: 14,
  breakBufferAtr: 0.05,
  displacementAtr: 1.25,
  minBodyFraction: 0.60,
  obLookback: 30,
  obMaxDisplacementBars: 5,
  baseMinBars: 2,
  baseMaxBars: 6,
  baseRangeAtr: 1.25,
  baseMaxAvgBodyFraction: 0.55,
  zoneInvalidationBufferAtr: 0.05,
  mitigationDepth: 0.50,
  maxZoneAge: 349,
  maxZones: 80,
  maxFvgZones: 30,
  minimumFvgAtr: 0.05,
  minimumZoneQuality: 0,
  maxLiquidityPoolAge: 150,
  maxPivotPairDistance: 150,
  equalLevelToleranceAtr: 0.10,
  liquiditySweepBufferAtr: 0.03,
  internalSwingLeft: 2,
  internalSwingRight: 2,
  showFvg: true,
  showInternalStructure: true,
  showLiquidityLevels: true,
  showStructureLevels: true,
  anchorSwingLinesAtPivot: false,
  retainedStructureLines: 120,
  zoneFillTransparency: 80,
  zoneBorderTransparency: 58,
  structureLineTransparency: 40,
  liquidityLineTransparency: 45,
  zoneBorderWidth: 1,
  dedupeOverlap: 0.65,
  volumeMode: 'Unknown',
  visualPadding: 0.40,
});

export interface ConfirmedPivot {
  id: string;
  kind: StructureLineKind;
  price: number;
  pivotIndex: number;
  pivotTime: number;
  confirmedIndex: number;
  confirmedTime: number;
}

export interface StructureEvent {
  id: string;
  kind: StructureKind;
  direction: Direction;
  level: number;
  levelIndex: number;
  index: number;
  time: number;
  priorTrend: MarketTrend;
  newTrend: Direction;
  close: number;
}

export interface StructureLine {
  id: string;
  kind: StructureLineKind;
  price: number;
  startIndex: number;
  startTime: number;
  confirmedIndex: number;
  confirmedTime: number;
  endIndex: number | null;
  endTime: number | null;
  endReason: "broken" | "superseded" | null;
}

export type ZoneStrengthClass = 'strong' | 'moderate' | 'weak' | 'insufficient';
export type ZoneStrengthStage = 'formation-only' | 'follow-through';
export type ZoneVolumeBasis = 'trade' | 'tick' | 'unknown' | 'none';
export type SmcVolumeMode = 'Unknown' | 'Trade Volume' | 'Tick Volume' | 'No Volume';

/**
 * Evidence scores are normalized 0..100 diagnostics, not probabilities.
 * confidence reflects feature coverage / sample availability, not statistical
 * confidence that price will respect a zone.
 */
export interface ZoneStrengthSnapshot {
  score: number | null;
  momentumScore: number | null;
  volumeScore: number | null;
  priceActionScore: number | null;
  volumeRatio: number | null;
  momentumAtr: number | null;
  directionalEfficiency: number | null;
  favorableExcursionAtr: number | null;
  adversePenetration: number | null;
  currentDistanceAtr: number | null;
  sampleBars: number;
  volumeSamples: number;
  volumeBasis: ZoneVolumeBasis;
  confidence: number;
}

export interface ZoneStrength {
  formation: ZoneStrengthSnapshot;
  followThrough: ZoneStrengthSnapshot;
  overallScore: number | null;
  classification: ZoneStrengthClass;
  stage: ZoneStrengthStage;
  confidence: number;
  updatedAt: number;
}

export interface PriceZone {
  id: string;
  /** Pine v17.2 deterministic formation-quality score (0..100), not a probability. */
  qualityScore: number;
  kind: ZoneKind;
  direction: Direction;
  low: number;
  high: number;
  createdAt: number;
  createdTime: number;
  sourceIndex: number;
  sourceEndIndex: number;
  /** Impulse / failure candle used to score the zone at formation. */
  impulseIndex: number;
  strength: ZoneStrength;
  /** Preserved OB evidence after an OB converts into a breaker block. */
  priorStrength: ZoneStrength | null;
  status: ZoneStatus;
  touchedAt: number | null;
  mitigatedAt: number | null;
  invalidatedAt: number | null;
  /** Original order-block kind retained after conversion to a breaker. */
  convertedFrom: "bullish-order-block" | "bearish-order-block" | null;
  /** Diagnostic note; not a probability or trade-quality score. */
  note: string;
}

export interface IndicatorSignal {
  id: string;
  kind: SignalKind;
  index: number;
  time: number;
  direction: Direction | null;
  price: number;
  zoneId: string | null;
  message: string;
}

export interface LiquidityLevel {
  id: string;
  kind: "equal-high" | "equal-low";
  price: number;
  createdIndex: number;
  createdTime: number;
  firstPivotIndex: number;
  secondPivotIndex: number;
}

export interface InternalStructureEvent {
  id: string;
  kind: StructureKind;
  direction: Direction;
  level: number;
  index: number;
  time: number;
  priorTrend: MarketTrend;
  newTrend: Direction;
}

export interface IndicatorDiagnostics {
  inputBars: number;
  validAtrBars: number;
  confirmedPivots: number;
  structureEvents: number;
  zonesCreated: number;
  zonesConvertedToBreaker: number;
  fairValueGapsCreated: number;
  liquiditySweeps: number;
  internalStructureEvents: number;
  warnings: string[];
}

export interface IndicatorResult {
  config: IndicatorConfig;
  trend: MarketTrend;
  atr: Array<number | null>;
  pivots: ConfirmedPivot[];
  structureEvents: StructureEvent[];
  structureLines: StructureLine[];
  zones: PriceZone[];
  liquidityLevels: LiquidityLevel[];
  internalStructureEvents: InternalStructureEvent[];
  signals: IndicatorSignal[];
  diagnostics: IndicatorDiagnostics;
}

interface MutableSwing {
  pivot: ConfirmedPivot;
  line: StructureLine;
  broken: boolean;
}

interface DisplacementInfo {
  index: number;
  atr: number;
  range: number;
  bodyFraction: number;
}

function opposite(direction: Direction): Direction {
  return direction === "bullish" ? "bearish" : "bullish";
}

function finite(value: number): boolean {
  return Number.isFinite(value);
}

function candleRange(bar: OHLCVBar): number {
  return Math.max(bar.high - bar.low, Number.EPSILON);
}

function bodyFraction(bar: OHLCVBar): number {
  return Math.abs(bar.close - bar.open) / candleRange(bar);
}

function isBullishCandle(bar: OHLCVBar): boolean {
  return bar.close > bar.open;
}

function isBearishCandle(bar: OHLCVBar): boolean {
  return bar.close < bar.open;
}

function validateBars(bars: readonly OHLCVBar[]): void {
  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    const values = [b.time, b.open, b.high, b.low, b.close, b.volume];
    if (!values.every(finite)) {
      throw new Error(`Non-finite OHLCV value at index ${i}.`);
    }
    if (b.high < Math.max(b.open, b.close) || b.low > Math.min(b.open, b.close)) {
      throw new Error(`Invalid OHLC relationship at index ${i}.`);
    }
    if (b.high < b.low || b.volume < 0) {
      throw new Error(`Invalid high/low or negative volume at index ${i}.`);
    }
    if (b.volumeKind !== undefined && !['trade', 'tick', 'none', 'unknown'].includes(b.volumeKind)) {
      throw new Error(`Unsupported volume provenance at index ${i}.`);
    }
    if (i > 0 && b.time <= bars[i - 1].time) {
      throw new Error(`Timestamps must be strictly increasing (index ${i}).`);
    }
  }
}

function validateConfig(config: IndicatorConfig): void {
  type NumericConfigKey = Exclude<keyof IndicatorConfig, 'volumeMode'>;
  const numericFields: NumericConfigKey[] = [
    "swingLeft", "swingRight", "atrPeriod", "breakBufferAtr",
    "displacementAtr", "minBodyFraction", "obLookback",
    "obMaxDisplacementBars", "baseMinBars", "baseMaxBars",
    "baseRangeAtr", "baseMaxAvgBodyFraction",
    "zoneInvalidationBufferAtr", "mitigationDepth",
    "maxZoneAge", "maxZones", "maxFvgZones", "minimumFvgAtr",
    "minimumZoneQuality", "maxLiquidityPoolAge", "maxPivotPairDistance",
    "equalLevelToleranceAtr", "liquiditySweepBufferAtr", "internalSwingLeft",
    "internalSwingRight", "retainedStructureLines", "zoneFillTransparency",
    "zoneBorderTransparency", "structureLineTransparency", "liquidityLineTransparency",
    "zoneBorderWidth", "dedupeOverlap", "visualPadding",
  ];
  for (const key of numericFields) {
    if (!Number.isFinite(config[key])) {
      throw new Error(`${key} must be a finite number.`);
    }
  }

  const integerFields: NumericConfigKey[] = [
    "swingLeft", "swingRight", "atrPeriod", "obLookback",
    "obMaxDisplacementBars", "baseMinBars", "baseMaxBars",
    "maxZoneAge", "maxZones", "maxFvgZones", "maxLiquidityPoolAge",
    "maxPivotPairDistance", "internalSwingLeft", "internalSwingRight",
    "retainedStructureLines", "zoneFillTransparency", "zoneBorderTransparency",
    "structureLineTransparency", "liquidityLineTransparency", "zoneBorderWidth",
  ];
  for (const key of integerFields) {
    const value = config[key] as number;
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`${key} must be a positive integer.`);
    }
  }

  const booleanFields: Array<keyof IndicatorConfig> = [
    'showFvg', 'showInternalStructure', 'showLiquidityLevels', 'showStructureLevels', 'anchorSwingLinesAtPivot',
  ];
  for (const key of booleanFields) {
    if (typeof config[key] !== 'boolean') throw new Error(`${key} must be a boolean.`);
  }
  if (!['Unknown', 'Trade Volume', 'Tick Volume', 'No Volume'].includes(config.volumeMode)) {
    throw new Error('volumeMode must be Unknown, Trade Volume, Tick Volume, or No Volume.');
  }
  if (config.visualPadding < 0 || config.visualPadding > 1) {
    throw new Error('visualPadding must be between 0 and 1.');
  }
  const integerRanges: Array<[keyof IndicatorConfig, number, number]> = [
    ['swingLeft', 1, 30],
    ['swingRight', 1, 30],
    ['atrPeriod', 1, 200],
    ['obLookback', 1, 200],
    ['obMaxDisplacementBars', 1, 20],
    ['baseMinBars', 1, 12],
    ['baseMaxBars', 2, 20],
    ['maxZoneAge', 10, 349],
    ['maxZones', 30, 100],
    ['maxFvgZones', 5, 60],
    ['maxLiquidityPoolAge', 10, 349],
    ['maxPivotPairDistance', 1, 349],
    ['internalSwingLeft', 1, 15],
    ['internalSwingRight', 1, 15],
    ['retainedStructureLines', 40, 125],
    ['zoneFillTransparency', 0, 85],
    ['zoneBorderTransparency', 0, 85],
    ['structureLineTransparency', 0, 85],
    ['liquidityLineTransparency', 0, 85],
    ['zoneBorderWidth', 1, 4],
  ];
  for (const [key, min, max] of integerRanges) {
    const value = config[key];
    if (typeof value !== 'number' || value < min || value > max) {
      throw new Error(`${key} must be between ${min} and ${max}.`);
    }
  }
  const numericRanges: Array<[keyof IndicatorConfig, number, number]> = [
    ['breakBufferAtr', 0, 5],
    ['displacementAtr', 0.1, 10],
    ['minBodyFraction', 0, 1],
    ['baseRangeAtr', 0.1, 10],
    ['baseMaxAvgBodyFraction', 0, 1],
    ['zoneInvalidationBufferAtr', 0, 5],
    ['mitigationDepth', 0, 1],
    ['dedupeOverlap', 0, 1],
    ['visualPadding', 0, 1],
    ['minimumFvgAtr', 0, 2],
    ['minimumZoneQuality', 0, 100],
    ['equalLevelToleranceAtr', 0.01, 1],
    ['liquiditySweepBufferAtr', 0, 1],
  ];
  for (const [key, min, max] of numericRanges) {
    const value = config[key];
    if (typeof value !== 'number' || value < min || value > max) {
      throw new Error(`${key} must be between ${min} and ${max}.`);
    }
  }
  if (config.baseMaxBars < config.baseMinBars) {
    throw new Error("baseMaxBars must be >= baseMinBars.");
  }
  const unitIntervalFields: NumericConfigKey[] = [
    "minBodyFraction", "baseMaxAvgBodyFraction", "mitigationDepth", "dedupeOverlap",
  ];
  for (const key of unitIntervalFields) {
    const value = config[key] as number;
    if (value < 0 || value > 1) {
      throw new Error(`${key} must be between 0 and 1.`);
    }
  }
  const nonNegativeFields: NumericConfigKey[] = [
    "breakBufferAtr", "displacementAtr", "baseRangeAtr", "zoneInvalidationBufferAtr",
  ];
  for (const key of nonNegativeFields) {
    if ((config[key] as number) < 0) {
      throw new Error(`${key} cannot be negative.`);
    }
  }
}

/** True range and Wilder ATR. ATR is null until atrPeriod observations exist. */
export function calculateATR(
  inputBars: readonly OHLCVBar[],
  period: number,
): Array<number | null> {
  if (!Number.isInteger(period) || period <= 0) {
    throw new Error("ATR period must be a positive integer.");
  }
  const bars = inputBars.length > SMC_HISTORY_LIMIT
    ? inputBars.slice(-SMC_HISTORY_LIMIT)
    : inputBars;
  const output: Array<number | null> = Array(bars.length).fill(null);
  if (bars.length < period) return output;

  const trueRanges: number[] = [];
  for (let i = 0; i < bars.length; i += 1) {
    const current = bars[i];
    const previousClose = i > 0 ? bars[i - 1].close : current.close;
    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - previousClose),
      Math.abs(current.low - previousClose),
    );
    trueRanges.push(tr);
  }

  let seed = 0;
  for (let i = 0; i < period; i += 1) seed += trueRanges[i];
  let atr = seed / period;
  output[period - 1] = atr;

  for (let i = period; i < bars.length; i += 1) {
    atr = ((atr * (period - 1)) + trueRanges[i]) / period;
    output[i] = atr;
  }

  return output;
}

function detectPivot(
  bars: readonly OHLCVBar[],
  pivotIndex: number,
  confirmedIndex: number,
  left: number,
  right: number,
  kind: StructureLineKind,
): ConfirmedPivot | null {
  const price = kind === "swing-high" ? bars[pivotIndex].high : bars[pivotIndex].low;
  const start = pivotIndex - left;
  const end = pivotIndex + right;

  for (let j = start; j < pivotIndex; j += 1) {
    if (kind === "swing-high" && bars[j].high >= price) return null;
    if (kind === "swing-low" && bars[j].low <= price) return null;
  }
  for (let j = pivotIndex + 1; j <= end; j += 1) {
    if (kind === "swing-high" && bars[j].high > price) return null;
    if (kind === "swing-low" && bars[j].low < price) return null;
  }

  return {
    id: `pivot-${kind}-${pivotIndex}`,
    kind,
    price,
    pivotIndex,
    pivotTime: bars[pivotIndex].time,
    confirmedIndex,
    confirmedTime: bars[confirmedIndex].time,
  };
}

function findDisplacement(
  bars: readonly OHLCVBar[],
  atr: Array<number | null>,
  endIndex: number,
  direction: Direction,
  maxBars: number,
  config: IndicatorConfig,
): DisplacementInfo | null {
  const first = Math.max(0, endIndex - maxBars + 1);
  for (let i = endIndex; i >= first; i -= 1) {
    const a = atr[i];
    if (a === null || a <= 0) continue;
    const bar = bars[i];
    const directional = direction === "bullish"
      ? isBullishCandle(bar)
      : isBearishCandle(bar);
    const range = bar.high - bar.low;
    const fraction = bodyFraction(bar);
    if (
      directional &&
      range >= a * config.displacementAtr &&
      fraction >= config.minBodyFraction
    ) {
      return { index: i, atr: a, range, bodyFraction: fraction };
    }
  }
  return null;
}

function zoneOverlapRatio(a: PriceZone, b: PriceZone): number {
  const intersection = Math.max(0, Math.min(a.high, b.high) - Math.max(a.low, b.low));
  const denominator = Math.min(a.high - a.low, b.high - b.low);
  return denominator > 0 ? intersection / denominator : 0;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function median(values: readonly number[]): number | null {
  const finiteValues = values.filter((value) => Number.isFinite(value) && value > 0).slice().sort((a, b) => a - b);
  if (finiteValues.length === 0) return null;
  const middle = Math.floor(finiteValues.length / 2);
  return finiteValues.length % 2 === 0
    ? (finiteValues[middle - 1] + finiteValues[middle]) / 2
    : finiteValues[middle];
}

function getVolumeBasis(bar: OHLCVBar | undefined, mode: SmcVolumeMode): ZoneVolumeBasis {
  if (mode === 'No Volume' || !bar || !Number.isFinite(bar.volume) || bar.volume <= 0) return 'none';
  if (mode === 'Trade Volume') return 'trade';
  if (mode === 'Tick Volume') return 'tick';
  return 'unknown';
}

function scoreRelativeVolume(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  // Median-relative logarithmic mapping: 1x=50, 2x=75, 4x=100, 0.25x=0.
  return clampScore(50 + 25 * Math.log2(ratio));
}

function makeEmptyStrengthSnapshot(): ZoneStrengthSnapshot {
  return {
    score: null,
    momentumScore: null,
    volumeScore: null,
    priceActionScore: null,
    volumeRatio: null,
    momentumAtr: null,
    directionalEfficiency: null,
    favorableExcursionAtr: null,
    adversePenetration: null,
    currentDistanceAtr: null,
    sampleBars: 0,
    volumeSamples: 0,
    volumeBasis: 'none',
    confidence: 0,
  };
}

function combineWeightedScores(
  features: Array<{ score: number | null; weight: number }>,
): { score: number | null; confidence: number } {
  const available = features.filter((feature) => feature.score !== null && Number.isFinite(feature.score));
  const constAvailableWeight = available.reduce((sum, feature) => sum + feature.weight, 0);
  if (constAvailableWeight <= 0) return { score: null, confidence: 0 };
  const score = available.reduce((sum, feature) => sum + (feature.score as number) * feature.weight, 0) / constAvailableWeight;
  return { score: clampScore(score), confidence: clampScore(constAvailableWeight * 100) };
}

function calculateDirectionalMomentum(
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  startIndex: number,
  endIndex: number,
  direction: Direction,
): { score: number; signedMoveAtr: number; efficiency: number } | null {
  if (startIndex < 0 || endIndex >= bars.length || endIndex - startIndex < 1) return null;
  const start = bars[startIndex].close;
  const end = bars[endIndex].close;
  const signedMove = (end - start) * (direction === 'bullish' ? 1 : -1);
  let path = 0;
  for (let i = startIndex + 1; i <= endIndex; i += 1) {
    path += Math.abs(bars[i].close - bars[i - 1].close);
  }
  const atrValues = atr.slice(startIndex + 1, endIndex + 1).filter((value): value is number => value !== null && value > 0);
  const referenceAtr = atrValues.length > 0
    ? atrValues.reduce((sum, value) => sum + value, 0) / atrValues.length
    : atr[endIndex] ?? null;
  if (referenceAtr === null || referenceAtr <= 0) return null;
  const signedMoveAtr = signedMove / referenceAtr;
  const efficiency = path > 0 ? Math.max(0, Math.min(1, signedMove / path)) : 0;
  const rocScore = clampScore(50 + 50 * Math.tanh(signedMoveAtr / 1.5));
  const score = clampScore(rocScore * 0.70 + efficiency * 100 * 0.30);
  return { score, signedMoveAtr, efficiency };
}

function calculateImpulseQuality(
  bar: OHLCVBar | undefined,
  atrValue: number | null,
  direction: Direction,
): number | null {
  if (!bar || atrValue === null || atrValue <= 0) return null;
  const range = Math.max(bar.high - bar.low, Number.EPSILON);
  const rangeAtr = range / atrValue;
  const rangeScore = clampScore(((rangeAtr - 0.8) / 2.2) * 100);
  const bodyScore = bodyFraction(bar) * 100;
  const directionalCloseLocation = direction === 'bullish'
    ? (bar.close - bar.low) / range
    : (bar.high - bar.close) / range;
  return clampScore(rangeScore * 0.35 + bodyScore * 0.35 + clampScore(directionalCloseLocation * 100) * 0.30);
}

function calculateFormationVolumeEvidence(
  bars: readonly OHLCVBar[],
  impulseIndex: number,
  volumeMode: SmcVolumeMode,
): { score: number | null; ratio: number | null; samples: number; basis: ZoneVolumeBasis } {
  const impulse = bars[impulseIndex];
  const basis = getVolumeBasis(impulse, volumeMode);
  if (basis === 'none') return { score: null, ratio: null, samples: 0, basis };
  const baseline: number[] = [];
  for (let index = Math.max(0, impulseIndex - 20); index < impulseIndex; index += 1) {
    if (getVolumeBasis(bars[index], volumeMode) === basis && bars[index].volume > 0) baseline.push(bars[index].volume);
  }
  const baselineMedian = median(baseline);
  if (baselineMedian === null || baseline.length < 5 || impulse.volume <= 0) {
    return { score: null, ratio: null, samples: baseline.length, basis };
  }
  const ratio = impulse.volume / baselineMedian;
  return { score: scoreRelativeVolume(ratio), ratio, samples: baseline.length, basis };
}

function calculateFormationStrength(
  zone: PriceZone,
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  volumeMode: SmcVolumeMode,
): ZoneStrengthSnapshot {
  const impulseIndex = Math.max(0, Math.min(zone.impulseIndex, bars.length - 1));
  const startIndex = Math.max(0, Math.min(zone.sourceIndex, impulseIndex - 6));
  const momentum = calculateDirectionalMomentum(bars, atr, startIndex, impulseIndex, zone.direction);
  const volume = calculateFormationVolumeEvidence(bars, impulseIndex, volumeMode);
  const impulseScore = calculateImpulseQuality(bars[impulseIndex], atr[impulseIndex], zone.direction);
  const impulseBar = bars[impulseIndex];
  const impulseAtr = atr[impulseIndex];
  let structureScore: number | null = null;
  if (impulseAtr !== null && impulseAtr > 0 && impulseBar) {
    const breakoutDistance = zone.direction === 'bullish'
      ? (impulseBar.close - zone.high) / impulseAtr
      : (zone.low - impulseBar.close) / impulseAtr;
    structureScore = clampScore(50 + 25 * breakoutDistance);
  }
  const combined = combineWeightedScores([
    { score: momentum?.score ?? null, weight: 0.40 },
    { score: volume.score, weight: 0.25 },
    { score: impulseScore, weight: 0.25 },
    { score: structureScore, weight: 0.10 },
  ]);
  const momentumBars = Math.max(0, impulseIndex - startIndex);
  const sampleFactor = Math.min(1, momentumBars / 5);
  return {
    score: combined.score,
    momentumScore: momentum?.score ?? null,
    volumeScore: volume.score,
    priceActionScore: impulseScore,
    volumeRatio: volume.ratio,
    momentumAtr: momentum?.signedMoveAtr ?? null,
    directionalEfficiency: momentum?.efficiency ?? null,
    favorableExcursionAtr: null,
    adversePenetration: null,
    currentDistanceAtr: null,
    sampleBars: momentumBars,
    volumeSamples: volume.samples,
    volumeBasis: volume.basis,
    confidence: combined.confidence * sampleFactor,
  };
}

/**
 * Incremental follow-through evidence per zone. The original implementation
 * rescanned the zone's entire life (4 loops + 2 median sorts + an ATR slice) on
 * every closed candle for every zone – O(zones x zoneAge) per recompute, which
 * reached tens of millions of iterations on 600+ bar histories. The accumulators
 * below fold the same per-bar operations in the same order, so every output
 * (sums, medians, maxima, counts, floating-point rounding) stays identical.
 */
interface ZoneFollowThroughAccumulator {
  lastFoldedIndex: number;
  volumeBasis: ZoneVolumeBasis;
  volumeMode: SmcVolumeMode;
  alignedVolume: number;
  counterVolume: number;
  maxHigh: number;
  minLow: number;
  retests: number;
  postVolumes: number[];
  sortedPostVolumes: number[];
  baseline: number[];
  sortedBaseline: number[];
  pathLength: number;
  atrSum: number;
  atrCount: number;
  atrAtFormation: number | null;
}

const zoneFollowThroughAccumulators = new WeakMap<PriceZone, ZoneFollowThroughAccumulator>();

function createZoneFollowThroughAccumulator(
  zone: PriceZone,
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  volumeMode: SmcVolumeMode,
): ZoneFollowThroughAccumulator {
  const formation = zone.strength.formation;
  const baseline: number[] = [];
  for (let index = Math.max(0, zone.createdAt - 20); index < zone.createdAt; index += 1) {
    const basis = getVolumeBasis(bars[index], volumeMode);
    if (basis !== 'none' && basis === formation.volumeBasis) baseline.push(bars[index].volume);
  }
  const sortedBaseline = baseline
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  return {
    lastFoldedIndex: zone.createdAt,
    volumeBasis: formation.volumeBasis,
    volumeMode,
    alignedVolume: 0,
    counterVolume: 0,
    maxHigh: Number.NEGATIVE_INFINITY,
    minLow: Number.POSITIVE_INFINITY,
    retests: 0,
    postVolumes: [],
    sortedPostVolumes: [],
    baseline,
    sortedBaseline,
    pathLength: 0,
    atrSum: 0,
    atrCount: 0,
    atrAtFormation: atr[zone.createdAt] ?? atr[Math.max(0, zone.createdAt - 1)] ?? null,
  };
}

function insertSortedAscending(sorted: number[], value: number): void {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  sorted.splice(lo, 0, value);
}

function medianFromSortedAscending(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function foldZoneEvidence(
  zone: PriceZone,
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  acc: ZoneFollowThroughAccumulator,
  fromIndex: number,
  toIndex: number,
): void {
  const directionFactor = zone.direction === 'bullish' ? 1 : -1;
  for (let index = fromIndex; index <= toIndex; index += 1) {
    const bar = bars[index];
    const priorClose = bars[index - 1].close;
    // Volume evidence: identical filter to the original loop (matching basis and
    // volume not <= 0; NaN volumes are kept for volumeSamples parity).
    const basis = getVolumeBasis(bar, acc.volumeMode);
    if (basis === acc.volumeBasis && !(bar.volume <= 0)) {
      acc.postVolumes.push(bar.volume);
      if (Number.isFinite(bar.volume) && bar.volume > 0) {
        insertSortedAscending(acc.sortedPostVolumes, bar.volume);
      }
      const directionalChange = (bar.close - priorClose) * directionFactor;
      if (directionalChange > 0) acc.alignedVolume += bar.volume;
      else if (directionalChange < 0) acc.counterVolume += bar.volume;
    }
    // Price-action and momentum evidence fold for every bar unconditionally.
    acc.maxHigh = Math.max(acc.maxHigh, bar.high);
    acc.minLow = Math.min(acc.minLow, bar.low);
    if (bar.high >= zone.low && bar.low <= zone.high) acc.retests += 1;
    acc.pathLength += Math.abs(bar.close - priorClose);
    const atrValue = atr[index];
    if (atrValue !== null && atrValue > 0) {
      acc.atrSum += atrValue;
      acc.atrCount += 1;
    }
  }
  acc.lastFoldedIndex = toIndex;
}

function calculateIncrementalMomentum(
  zone: PriceZone,
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  acc: ZoneFollowThroughAccumulator,
  currentIndex: number,
): { score: number; signedMoveAtr: number; efficiency: number } | null {
  if (currentIndex >= bars.length || currentIndex - zone.createdAt < 1) return null;
  const start = bars[zone.createdAt].close;
  const end = bars[currentIndex].close;
  const signedMove = (end - start) * (zone.direction === 'bullish' ? 1 : -1);
  const path = acc.pathLength;
  const referenceAtr = acc.atrCount > 0
    ? acc.atrSum / acc.atrCount
    : atr[currentIndex] ?? null;
  if (referenceAtr === null || referenceAtr <= 0) return null;
  const signedMoveAtr = signedMove / referenceAtr;
  const efficiency = path > 0 ? Math.max(0, Math.min(1, signedMove / path)) : 0;
  const rocScore = clampScore(50 + 50 * Math.tanh(signedMoveAtr / 1.5));
  const score = clampScore(rocScore * 0.70 + efficiency * 100 * 0.30);
  return { score, signedMoveAtr, efficiency };
}

function calculateFollowThroughStrength(
  zone: PriceZone,
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  currentIndex: number,
  formation: ZoneStrengthSnapshot,
  volumeMode: SmcVolumeMode,
): ZoneStrengthSnapshot {
  const sampleBars = Math.max(0, currentIndex - zone.createdAt);
  if (sampleBars < 3) {
    return { ...makeEmptyStrengthSnapshot(), sampleBars, volumeBasis: formation.volumeBasis };
  }

  let acc = zoneFollowThroughAccumulators.get(zone);
  if (!acc || acc.volumeBasis !== formation.volumeBasis || acc.volumeMode !== volumeMode || acc.lastFoldedIndex < zone.createdAt) {
    acc = createZoneFollowThroughAccumulator(zone, bars, atr, volumeMode);
    zoneFollowThroughAccumulators.set(zone, acc);
  }
  if (currentIndex > acc.lastFoldedIndex) {
    foldZoneEvidence(zone, bars, atr, acc, acc.lastFoldedIndex + 1, currentIndex);
  }

  const momentum = calculateIncrementalMomentum(zone, bars, atr, acc, currentIndex);
  const baselineMedian = medianFromSortedAscending(acc.sortedBaseline);
  const postVolumeMedian = medianFromSortedAscending(acc.sortedPostVolumes);
  const volumeRatio = baselineMedian !== null && postVolumeMedian !== null && acc.baseline.length >= 5 && acc.postVolumes.length >= 3
    ? postVolumeMedian / baselineMedian
    : null;
  const directionalVolumeBalance = acc.alignedVolume + acc.counterVolume > 0
    ? acc.alignedVolume / (acc.alignedVolume + acc.counterVolume) * 100
    : null;
  const volumeScore = volumeRatio === null || directionalVolumeBalance === null
    ? null
    : clampScore(scoreRelativeVolume(volumeRatio) * 0.60 + directionalVolumeBalance * 0.40);

  let favorableExcursionAtr: number | null = null;
  let adversePenetration: number | null = null;
  let currentDistanceAtr: number | null = null;
  let priceActionScore: number | null = null;
  if (acc.atrAtFormation !== null && acc.atrAtFormation > 0) {
    const favorableDistance = zone.direction === 'bullish'
      ? Math.max(0, acc.maxHigh - zone.high)
      : Math.max(0, zone.low - acc.minLow);
    const adverseDistance = zone.direction === 'bullish'
      ? Math.max(0, zone.high - acc.minLow)
      : Math.max(0, acc.maxHigh - zone.low);
    favorableExcursionAtr = favorableDistance / acc.atrAtFormation;
    adversePenetration = Math.max(0, Math.min(1, adverseDistance / Math.max(zone.high - zone.low, Number.EPSILON)));
    const proximalBoundary = zone.direction === 'bullish' ? zone.high : zone.low;
    currentDistanceAtr = (bars[currentIndex].close - proximalBoundary)
      * (zone.direction === 'bullish' ? 1 : -1) / acc.atrAtFormation;
    const favorableScore = clampScore(100 * (1 - Math.exp(-Math.max(0, favorableExcursionAtr) / 2)));
    const currentLocationScore = clampScore(50 + 50 * Math.tanh(currentDistanceAtr / 2));
    const penetrationScore = clampScore(100 * (1 - adversePenetration));
    priceActionScore = clampScore(favorableScore * 0.40 + currentLocationScore * 0.40 + penetrationScore * 0.20);
    // A confirmed retest rejection improves evidence modestly; it cannot override
    // current-price damage or erase adverse penetration.
    if (acc.retests > 0) {
      const last = bars[currentIndex];
      const rejectedAway = zone.direction === 'bullish'
        ? last.close > zone.high && last.close > last.open
        : last.close < zone.low && last.close < last.open;
      if (rejectedAway) priceActionScore = clampScore(priceActionScore + 5);
    }
  }

  const combined = combineWeightedScores([
    { score: momentum?.score ?? null, weight: 0.50 },
    { score: volumeScore, weight: 0.25 },
    { score: priceActionScore, weight: 0.25 },
  ]);
  return {
    score: combined.score,
    momentumScore: momentum?.score ?? null,
    volumeScore,
    priceActionScore,
    volumeRatio,
    momentumAtr: momentum?.signedMoveAtr ?? null,
    directionalEfficiency: momentum?.efficiency ?? null,
    favorableExcursionAtr,
    adversePenetration,
    currentDistanceAtr,
    sampleBars,
    volumeSamples: acc.postVolumes.length,
    volumeBasis: formation.volumeBasis,
    confidence: combined.confidence * Math.min(1, sampleBars / 5),
  };
}

export function classifyZoneStrength(
  score: number | null,
  confidence: number,
  formation: ZoneStrengthSnapshot,
  followThrough?: ZoneStrengthSnapshot,
): ZoneStrengthClass {
  // A definitive grade requires evidence at formation AND after formation.
  // Tick activity is accepted as a proxy but never relabeled as traded volume.
  // Unknown volume provenance is displayed diagnostically, never used to assert
  // strong/moderate/weak zone quality.
  const formationEvidenceComplete =
    formation.momentumScore !== null &&
    formation.volumeScore !== null &&
    formation.volumeSamples >= 5 &&
    (formation.volumeBasis === 'trade' || formation.volumeBasis === 'tick');
  if (!formationEvidenceComplete || score === null || confidence < 40) return 'insufficient';

  // No zone is graded from formation evidence alone. At least three completed
  // bars after creation and three comparable post-formation volume samples are
  // required so continuation momentum/activity are part of every final grade.
  if (!followThrough || followThrough.sampleBars < 3) return 'insufficient';
  const continuationEvidenceComplete =
    followThrough.momentumScore !== null &&
    followThrough.volumeScore !== null &&
    followThrough.volumeSamples >= 3 &&
    followThrough.volumeBasis === formation.volumeBasis;
  if (!continuationEvidenceComplete) return 'insufficient';

  if (score >= 75) return 'strong';
  if (score >= 55) return 'moderate';
  return 'weak';
}

function initializeZoneStrength(
  zone: PriceZone,
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  volumeMode: SmcVolumeMode,
): void {
  const formation = calculateFormationStrength(zone, bars, atr, volumeMode);
  zone.strength = {
    formation,
    followThrough: makeEmptyStrengthSnapshot(),
    overallScore: formation.score,
    classification: classifyZoneStrength(formation.score, formation.confidence, formation),
    stage: 'formation-only',
    confidence: formation.confidence,
    updatedAt: bars[zone.createdAt]?.time ?? zone.createdTime,
  };
  // Start (or restart, after an OB -> breaker conversion resets createdAt) the
  // incremental follow-through accumulator from a clean state.
  zoneFollowThroughAccumulators.set(zone, createZoneFollowThroughAccumulator(zone, bars, atr, volumeMode));
}

function updateZoneStrength(
  zone: PriceZone,
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  currentIndex: number,
  volumeMode: SmcVolumeMode,
): void {
  const followThrough = calculateFollowThroughStrength(zone, bars, atr, currentIndex, zone.strength.formation, volumeMode);
  if (followThrough.score === null) {
    zone.strength = {
      ...zone.strength,
      followThrough,
      stage: 'formation-only',
      overallScore: zone.strength.formation.score,
      classification: classifyZoneStrength(
        zone.strength.formation.score,
        zone.strength.formation.confidence,
        zone.strength.formation,
        followThrough,
      ),
      confidence: zone.strength.formation.confidence,
      updatedAt: bars[currentIndex].time,
    };
    return;
  }
  const formationScore = zone.strength.formation.score;
  const overallScore = formationScore === null
    ? followThrough.score
    : clampScore(formationScore * 0.40 + followThrough.score * 0.60);
  const confidence = formationScore === null
    ? followThrough.confidence
    : zone.strength.formation.confidence * 0.40 + followThrough.confidence * 0.60;
  zone.strength = {
    ...zone.strength,
    followThrough,
    overallScore,
    classification: classifyZoneStrength(overallScore, confidence, zone.strength.formation, followThrough),
    stage: 'follow-through',
    confidence,
    updatedAt: bars[currentIndex].time,
  };
}

function createZone(
  kind: ZoneKind,
  direction: Direction,
  low: number,
  high: number,
  index: number,
  time: number,
  sourceIndex: number,
  sourceEndIndex: number,
  impulseIndex: number,
  note: string,
  sequence: number,
  qualityScore = 50,
): PriceZone {
  if (!(finite(low) && finite(high)) || high <= low) {
    throw new Error(`Cannot create zero-width or invalid ${kind} zone.`);
  }
  return {
    id: `${kind}-${index}-${sequence}`,
    qualityScore: clampScore(qualityScore),
    kind,
    direction,
    low,
    high,
    createdAt: index,
    createdTime: time,
    sourceIndex,
    sourceEndIndex,
    impulseIndex,
    strength: {
      formation: makeEmptyStrengthSnapshot(),
      followThrough: makeEmptyStrengthSnapshot(),
      overallScore: null,
      classification: 'insufficient',
      stage: 'formation-only',
      confidence: 0,
      updatedAt: time,
    },
    priorStrength: null,
    status: "active",
    touchedAt: null,
    mitigatedAt: null,
    invalidatedAt: null,
    convertedFrom: null,
    note,
  };
}

function addZone(
  zones: PriceZone[],
  candidate: PriceZone,
  config: IndicatorConfig,
): boolean {
  const duplicate = zones.find((zone) =>
    zone.kind === candidate.kind &&
    zone.direction === candidate.direction &&
    zone.status !== "invalidated" &&
    zone.status !== "expired" &&
    zoneOverlapRatio(zone, candidate) >= config.dedupeOverlap,
  );
  // Pine v17.2 improves the retained zone's quality score when a stronger
  // duplicate is detected, even though it does not allocate a second zone.
  if (duplicate) {
    if (candidate.qualityScore > duplicate.qualityScore) {
      duplicate.qualityScore = candidate.qualityScore;
    }
    return false;
  }
  if (candidate.qualityScore < config.minimumZoneQuality) return false;

  zones.push(candidate);
  const isFvg = candidate.kind === "fair-value-gap";
  const limit = isFvg ? config.maxFvgZones : config.maxZones;
  const classCount = () => zones.filter((zone) => (zone.kind === "fair-value-gap") === isFvg).length;
  while (classCount() > limit) {
    let removeIndex = -1;
    let bestPriority = 3;
    let lowestQuality = Number.POSITIVE_INFINITY;
    let oldestBar = Number.POSITIVE_INFINITY;
    for (let i = 0; i < zones.length; i += 1) {
      const zone = zones[i];
      if ((zone.kind === "fair-value-gap") !== isFvg) continue;
      const completed = zone.status === "invalidated" || zone.status === "expired" || zone.status === "mitigated";
      const priority = completed ? 0 : zone.status === "touched" ? 1 : 2;
      if (priority < bestPriority || (priority === bestPriority &&
        (zone.qualityScore < lowestQuality || (zone.qualityScore === lowestQuality && zone.createdAt < oldestBar)))) {
        bestPriority = priority;
        lowestQuality = zone.qualityScore;
        oldestBar = zone.createdAt;
        removeIndex = i;
      }
    }
    if (removeIndex < 0) break;
    zones.splice(removeIndex, 1);
  }
  return zones.includes(candidate);
}

function findOrderBlock(
  bars: readonly OHLCVBar[],
  atr: Array<number | null>,
  event: StructureEvent,
  config: IndicatorConfig,
  sequence: number,
): PriceZone | null {
  const impulse = findDisplacement(
    bars,
    atr,
    event.index,
    event.direction,
    config.obMaxDisplacementBars,
    config,
  );
  if (impulse === null) return null;

  const firstCandidate = Math.max(0, event.index - config.obLookback);
  const firstAllowed = Math.max(firstCandidate, impulse.index - config.obMaxDisplacementBars);
  for (let i = impulse.index - 1; i >= firstAllowed; i -= 1) {
    const candle = bars[i];
    const opposing = event.direction === "bullish"
      ? isBearishCandle(candle)
      : isBullishCandle(candle);
    if (!opposing) continue;

    // Bullish OB: low-to-open range of the final bearish candle.
    // Bearish OB: open-to-high range of the final bullish candle.
    const low = event.direction === "bullish" ? candle.low : candle.open;
    const high = event.direction === "bullish" ? candle.open : candle.high;
    if (high <= low) continue;

    const impulseAtr = atr[impulse.index] ?? 0;
    const impulseRangeAtr = impulseAtr > 0 ? (bars[impulse.index].high - bars[impulse.index].low) / impulseAtr : 0;
    const impulseBody = bodyFraction(bars[impulse.index]);
    const breakoutThreshold = event.direction === "bullish"
      ? event.level + (atr[event.index] ?? 0) * config.breakBufferAtr
      : event.level - (atr[event.index] ?? 0) * config.breakBufferAtr;
    const breakoutExcessAtr = (atr[event.index] ?? 0) > 0
      ? event.direction === "bullish"
        ? (event.close - breakoutThreshold) / (atr[event.index] as number)
        : (breakoutThreshold - event.close) / (atr[event.index] as number)
      : 0;
    const quality = clampScore(
      40 * Math.max(0, Math.min(1, impulseRangeAtr / Math.max(config.displacementAtr * 1.5, 0.01))) +
      35 * impulseBody + 25 * Math.max(0, Math.min(1, breakoutExcessAtr / 0.5)),
    );
    return createZone(
      "order-block",
      event.direction,
      low,
      high,
      event.index,
      bars[event.index].time,
      i,
      impulse.index,
      impulse.index,
      `Final opposing candle before ${event.direction} displacement; confirmed by ${event.kind}.`,
      sequence,
      quality,
    );
  }
  return null;
}

function findBaseZone(
  bars: readonly OHLCVBar[],
  atr: Array<number | null>,
  index: number,
  direction: Direction,
  config: IndicatorConfig,
  sequence: number,
): PriceZone | null {
  const currentAtr = atr[index];
  if (currentAtr === null || currentAtr <= 0) return null;
  const current = bars[index];
  const currentIsDisplacement = findDisplacement(bars, atr, index, direction, 1, config) !== null;
  if (!currentIsDisplacement) return null;

  let selected: { high: number; low: number; start: number; end: number; length: number; score: number } | null = null;
  for (let length = config.baseMinBars; length <= config.baseMaxBars; length += 1) {
    const start = index - length;
    const end = index - 1;
    if (start < 0) continue;

    let baseHigh = Number.NEGATIVE_INFINITY;
    let baseLow = Number.POSITIVE_INFINITY;
    let atrSum = 0;
    let atrCount = 0;
    let bodySum = 0;
    for (let i = start; i <= end; i += 1) {
      const bar = bars[i];
      baseHigh = Math.max(baseHigh, bar.high);
      baseLow = Math.min(baseLow, bar.low);
      bodySum += bodyFraction(bar);
      const value = atr[i];
      if (value !== null && value > 0) {
        atrSum += value;
        atrCount += 1;
      }
    }
    if (atrCount === 0) continue;
    const meanAtr = atrSum / atrCount;
    const meanBody = bodySum / length;
    const baseRange = baseHigh - baseLow;
    const compact = baseRange <= meanAtr * config.baseRangeAtr;
    const lowBody = meanBody <= config.baseMaxAvgBodyFraction;
    const breakoutBuffer = currentAtr * config.breakBufferAtr;
    const brokeOut = direction === "bullish"
      ? current.close > baseHigh + breakoutBuffer
      : current.close < baseLow - breakoutBuffer;
    if (!compact || !lowBody || !brokeOut) continue;

    const compressionQuality = 100 * clampScore(100 * (1 - baseRange / Math.max(meanAtr * config.baseRangeAtr, Number.EPSILON))) / 100;
    const bodyQuality = config.baseMaxAvgBodyFraction > 0
      ? 100 * Math.max(0, Math.min(1, 1 - meanBody / config.baseMaxAvgBodyFraction))
      : meanBody === 0 ? 100 : 0;
    const currentRangeAtr = (current.high - current.low) / currentAtr;
    const displacementQuality = 100 * Math.max(0, Math.min(1, currentRangeAtr / Math.max(config.displacementAtr * 1.5, 0.01)));
    const score = clampScore(compressionQuality * 0.30 + bodyQuality * 0.25 + displacementQuality * 0.45);
    if (!selected || score > selected.score) {
      selected = { high: baseHigh, low: baseLow, start, end, length, score };
    }
  }

  if (!selected) return null;
  return createZone(
    direction === "bullish" ? "demand" : "supply",
    direction,
    selected.low,
    selected.high,
    index,
    current.time,
    selected.start,
    selected.end,
    index,
    `${selected.length}-bar compact base with Pine v17.2 compression/body/displacement score.`,
    sequence,
    selected.score,
  );
}

function addSignal(
  signals: IndicatorSignal[],
  kind: SignalKind,
  index: number,
  bars: readonly OHLCVBar[],
  direction: Direction | null,
  price: number,
  zoneId: string | null,
  message: string,
): void {
  signals.push({
    id: `${kind}-${index}-${signals.length}`,
    kind,
    index,
    time: bars[index].time,
    direction,
    price,
    zoneId,
    message,
  });
}

function crossedThroughLevelAfterPivot(
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  level: number,
  pivotIndex: number,
  confirmedIndex: number,
  direction: Direction,
  bufferAtr: number,
): boolean {
  for (let index = pivotIndex + 1; index <= confirmedIndex; index += 1) {
    const previousAtr = atr[index - 1];
    const currentAtr = atr[index];
    if (previousAtr === null || currentAtr === null) continue;
    const previousThreshold = direction === "bullish"
      ? level + previousAtr * bufferAtr
      : level - previousAtr * bufferAtr;
    const currentThreshold = direction === "bullish"
      ? level + currentAtr * bufferAtr
      : level - currentAtr * bufferAtr;
    const previousClose = bars[index - 1].close;
    const close = bars[index].close;
    if (direction === "bullish"
      ? previousClose <= previousThreshold && close > currentThreshold
      : previousClose >= previousThreshold && close < currentThreshold) return true;
  }
  return false;
}

function tradedThroughLevelAfterPivot(
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  level: number,
  pivotIndex: number,
  confirmedIndex: number,
  direction: Direction,
  bufferAtr: number,
): boolean {
  for (let index = pivotIndex + 1; index <= confirmedIndex; index += 1) {
    const currentAtr = atr[index];
    if (currentAtr === null) continue;
    const traded = direction === "bullish"
      ? bars[index].high > level + currentAtr * bufferAtr
      : bars[index].low < level - currentAtr * bufferAtr;
    if (traded) return true;
  }
  return false;
}

function calculateLiquidityAndInternalStructure(
  bars: readonly OHLCVBar[],
  atr: readonly (number | null)[],
  config: IndicatorConfig,
  signals: IndicatorSignal[],
): { liquidityLevels: LiquidityLevel[]; internalStructureEvents: InternalStructureEvent[]; liquiditySweeps: number } {
  let lastHighReference: { price: number; pivotIndex: number; atr: number } | null = null;
  let lastLowReference: { price: number; pivotIndex: number; atr: number } | null = null;
  let highPool: LiquidityLevel | null = null;
  let lowPool: LiquidityLevel | null = null;
  let activeInternalHigh: { price: number; index: number; broken: boolean } | null = null;
  let activeInternalLow: { price: number; index: number; broken: boolean } | null = null;
  let internalTrend: MarketTrend = "neutral";
  const internalStructureEvents: InternalStructureEvent[] = [];
  let liquiditySweeps = 0;

  const recordInternalEvent = (index: number, direction: Direction, level: number) => {
    const priorTrend = internalTrend;
    const kind: StructureKind = priorTrend === "neutral" ? "INITIAL_BREAK" : priorTrend === direction ? "BOS" : "CHoCH";
    internalStructureEvents.push({
      id: `internal-${kind}-${index}-${internalStructureEvents.length}`,
      kind,
      direction,
      level,
      index,
      time: bars[index].time,
      priorTrend,
      newTrend: direction,
    });
    addSignal(signals, "internal-structure-break", index, bars, direction, level, null,
      `Internal ${kind} confirmed on a closed candle.`);
    internalTrend = direction;
  };

  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    const currentAtr = atr[index];

    // Consumed pivot references cannot seed another equal-high/low pool.
    if (lastHighReference && currentAtr !== null && bar.high > lastHighReference.price + currentAtr * config.liquiditySweepBufferAtr) {
      lastHighReference = null;
    }
    if (lastLowReference && currentAtr !== null && bar.low < lastLowReference.price - currentAtr * config.liquiditySweepBufferAtr) {
      lastLowReference = null;
    }

    // Pool age is anchored to the initial pair formation bar, not a later refresh.
    if (highPool && index - highPool.createdIndex > config.maxLiquidityPoolAge) highPool = null;
    if (lowPool && index - lowPool.createdIndex > config.maxLiquidityPoolAge) lowPool = null;

    // Confirmed liquidity sweeps require wick-through plus close back inside.
    if (highPool && currentAtr !== null) {
      const took = bar.high > highPool.price + currentAtr * config.liquiditySweepBufferAtr;
      if (took) {
        const swept = bar.close < highPool.price;
        if (swept) {
          liquiditySweeps += 1;
          addSignal(signals, "liquidity-sweep", index, bars, "bearish", highPool.price, null,
            "Upper equal-high liquidity swept: wick through and close back below the pool.");
        }
        highPool = null;
        lastHighReference = null;
      }
    }
    if (lowPool && currentAtr !== null) {
      const took = bar.low < lowPool.price - currentAtr * config.liquiditySweepBufferAtr;
      if (took) {
        const swept = bar.close > lowPool.price;
        if (swept) {
          liquiditySweeps += 1;
          addSignal(signals, "liquidity-sweep", index, bars, "bullish", lowPool.price, null,
            "Lower equal-low liquidity swept: wick through and close back above the pool.");
        }
        lowPool = null;
        lastLowReference = null;
      }
    }

    // Internal structure is independent from external swing state.
    if (config.showInternalStructure && index > 0 && currentAtr !== null && currentAtr > 0) {
      if (activeInternalHigh && !activeInternalHigh.broken) {
        const previousAtr = atr[index - 1];
        const previousThreshold = previousAtr === null ? Number.POSITIVE_INFINITY : activeInternalHigh.price + previousAtr * config.breakBufferAtr;
        const currentThreshold = activeInternalHigh.price + currentAtr * config.breakBufferAtr;
        if (previousAtr !== null && bars[index - 1].close <= previousThreshold && bar.close > currentThreshold) {
          activeInternalHigh.broken = true;
          recordInternalEvent(index, "bullish", activeInternalHigh.price);
        }
      }
      if (activeInternalLow && !activeInternalLow.broken) {
        const previousAtr = atr[index - 1];
        const previousThreshold = previousAtr === null ? Number.NEGATIVE_INFINITY : activeInternalLow.price - previousAtr * config.breakBufferAtr;
        const currentThreshold = activeInternalLow.price - currentAtr * config.breakBufferAtr;
        if (previousAtr !== null && bars[index - 1].close >= previousThreshold && bar.close < currentThreshold) {
          activeInternalLow.broken = true;
          recordInternalEvent(index, "bearish", activeInternalLow.price);
        }
      }
    }

    const externalPivotIndex = index - config.swingRight;
    if (externalPivotIndex >= config.swingLeft) {
      const pivotHigh = detectPivot(bars, externalPivotIndex, index, config.swingLeft, config.swingRight, "swing-high");
      const pivotLow = detectPivot(bars, externalPivotIndex, index, config.swingLeft, config.swingRight, "swing-low");

      if (pivotHigh) {
        const atrAtPivot = atr[externalPivotIndex];
        const crossed = crossedThroughLevelAfterPivot(bars, atr, pivotHigh.price, externalPivotIndex, index, "bullish", config.breakBufferAtr);
        const taken = crossed || tradedThroughLevelAfterPivot(bars, atr, pivotHigh.price, externalPivotIndex, index, "bullish", config.liquiditySweepBufferAtr);
        if (!taken && atrAtPivot !== null && atrAtPivot > 0) {
          const reference = lastHighReference;
          const recentReference = reference !== null && externalPivotIndex > reference.pivotIndex &&
            externalPivotIndex - reference.pivotIndex <= config.maxPivotPairDistance;
          if (recentReference && reference) {
            const tolerance = ((atrAtPivot + reference.atr) * 0.5) * config.equalLevelToleranceAtr;
            if (Math.abs(pivotHigh.price - reference.price) <= tolerance) {
              const candidate = (pivotHigh.price + reference.price) * 0.5;
              const isNewPool = highPool === null || Math.abs(candidate - highPool.price) > tolerance * 2;
              if (isNewPool) {
                highPool = {
                  id: `eqh-${index}-${externalPivotIndex}`,
                  kind: "equal-high",
                  price: candidate,
                  createdIndex: index,
                  createdTime: bar.time,
                  firstPivotIndex: reference.pivotIndex,
                  secondPivotIndex: externalPivotIndex,
                };
              } else if (highPool) {
                const pool: LiquidityLevel = highPool;
                highPool = { ...pool, price: (pool.price + candidate) * 0.5 };
              }
            }
          }
          // Always advance to the newest eligible pivot.
          lastHighReference = { price: pivotHigh.price, pivotIndex: externalPivotIndex, atr: atrAtPivot };
        }
      }

      if (pivotLow) {
        const atrAtPivot = atr[externalPivotIndex];
        const crossed = crossedThroughLevelAfterPivot(bars, atr, pivotLow.price, externalPivotIndex, index, "bearish", config.breakBufferAtr);
        const taken = crossed || tradedThroughLevelAfterPivot(bars, atr, pivotLow.price, externalPivotIndex, index, "bearish", config.liquiditySweepBufferAtr);
        if (!taken && atrAtPivot !== null && atrAtPivot > 0) {
          const reference = lastLowReference;
          const recentReference = reference !== null && externalPivotIndex > reference.pivotIndex &&
            externalPivotIndex - reference.pivotIndex <= config.maxPivotPairDistance;
          if (recentReference && reference) {
            const tolerance = ((atrAtPivot + reference.atr) * 0.5) * config.equalLevelToleranceAtr;
            if (Math.abs(pivotLow.price - reference.price) <= tolerance) {
              const candidate = (pivotLow.price + reference.price) * 0.5;
              const isNewPool = lowPool === null || Math.abs(candidate - lowPool.price) > tolerance * 2;
              if (isNewPool) {
                lowPool = {
                  id: `eql-${index}-${externalPivotIndex}`,
                  kind: "equal-low",
                  price: candidate,
                  createdIndex: index,
                  createdTime: bar.time,
                  firstPivotIndex: reference.pivotIndex,
                  secondPivotIndex: externalPivotIndex,
                };
              } else if (lowPool) {
                const pool: LiquidityLevel = lowPool;
                lowPool = { ...pool, price: (pool.price + candidate) * 0.5 };
              }
            }
          }
          lastLowReference = { price: pivotLow.price, pivotIndex: externalPivotIndex, atr: atrAtPivot };
        }
      }
    }

    if (config.showInternalStructure) {
      const internalPivotIndex = index - config.internalSwingRight;
      if (internalPivotIndex >= config.internalSwingLeft) {
        const high = detectPivot(bars, internalPivotIndex, index, config.internalSwingLeft, config.internalSwingRight, "swing-high");
        const low = detectPivot(bars, internalPivotIndex, index, config.internalSwingLeft, config.internalSwingRight, "swing-low");
        if (high) {
          const alreadyBroken = crossedThroughLevelAfterPivot(bars, atr, high.price, internalPivotIndex, index, "bullish", config.breakBufferAtr);
          activeInternalHigh = { price: high.price, index: internalPivotIndex, broken: alreadyBroken };
          if (alreadyBroken && !internalStructureEvents.some((event) => event.index === index)) {
            recordInternalEvent(index, "bullish", high.price);
          }
        }
        if (low) {
          const alreadyBroken = crossedThroughLevelAfterPivot(bars, atr, low.price, internalPivotIndex, index, "bearish", config.breakBufferAtr);
          activeInternalLow = { price: low.price, index: internalPivotIndex, broken: alreadyBroken };
          if (alreadyBroken && !internalStructureEvents.some((event) => event.index === index && event.direction === "bearish")) {
            recordInternalEvent(index, "bearish", low.price);
          }
        }
      }
    }
  }

  return {
    liquidityLevels: [highPool, lowPool].filter((item): item is LiquidityLevel => item !== null),
    internalStructureEvents,
    liquiditySweeps,
  };
}

function updateZones(
  bars: readonly OHLCVBar[],
  atr: Array<number | null>,
  index: number,
  zones: PriceZone[],
  signals: IndicatorSignal[],
  config: IndicatorConfig,
): number {
  const bar = bars[index];
  const previousClose = index > 0 ? bars[index - 1].close : bar.close;
  const a = atr[index] ?? 0;
  const invalidationBuffer = a * config.zoneInvalidationBufferAtr;
  let breakersCreated = 0;

  for (const zone of zones) {
    if (index <= zone.createdAt) continue;

    // Evidence keeps updating through the latest closed candle even after a zone
    // becomes invalidated or expired. State transitions below remain terminal.
    updateZoneStrength(zone, bars, atr, index, config.volumeMode);
    if (zone.status === "invalidated" || zone.status === "expired") continue;

    if (index - zone.createdAt > config.maxZoneAge) {
      zone.status = "expired";
      addSignal(
        signals, "zone-expired", index, bars, zone.direction,
        bar.close, zone.id, `${zone.kind} expired by maximum age.`,
      );
      continue;
    }

    const intersects = bar.high >= zone.low && bar.low <= zone.high;

    if (zone.kind === "breaker-block") {
      const breakerFailed = zone.direction === "bearish"
        ? bar.close > zone.high + invalidationBuffer
        : bar.close < zone.low - invalidationBuffer;
      if (breakerFailed) {
        zone.status = "invalidated";
        zone.invalidatedAt = index;
        addSignal(
          signals, "zone-invalidated", index, bars, zone.direction,
          bar.close, zone.id, "Breaker block invalidated by a close through its far boundary.",
        );
        continue;
      }

      if (intersects && zone.touchedAt === null) {
        zone.touchedAt = index;
        zone.status = "touched";
        addSignal(
          signals, "zone-touched", index, bars, zone.direction,
          bar.close, zone.id, "Price retested the breaker-block range.",
        );
      }

      const rejection = zone.direction === "bearish"
        ? previousClose < zone.low && intersects && bar.close < zone.low && isBearishCandle(bar)
        : previousClose > zone.high && intersects && bar.close > zone.high && isBullishCandle(bar);
      if (rejection && zone.status !== "mitigated") {
        zone.status = "mitigated";
        zone.mitigatedAt = index;
        addSignal(
          signals, "breaker-rejection", index, bars, zone.direction,
          bar.close, zone.id,
          `Confirmed ${zone.direction} breaker rejection: retest followed by close outside the zone.`,
        );
      }
      continue;
    }

    if (intersects && zone.touchedAt === null) {
      zone.touchedAt = index;
      zone.status = "touched";
      addSignal(
        signals, "zone-touched", index, bars, zone.direction,
        bar.close, zone.id, `First retest of ${zone.kind} zone.`,
      );
    }

    const invalid = zone.direction === "bullish"
      ? bar.close < zone.low - invalidationBuffer
      : bar.close > zone.high + invalidationBuffer;
    if (invalid) {
      zone.invalidatedAt = index;
      if (zone.kind === "order-block") {
        const oldDirection = zone.direction;
        zone.priorStrength = {
          ...zone.strength,
          formation: { ...zone.strength.formation },
          followThrough: { ...zone.strength.followThrough },
        };
        zone.kind = "breaker-block";
        zone.direction = opposite(oldDirection);
        // A breaker is a new structure formed at the OB failure candle. Restart
        // its age and evidence window; keep the original price boundaries intact.
        zone.createdAt = index;
        zone.createdTime = bar.time;
        zone.impulseIndex = index;
        zone.invalidatedAt = null;
        zone.status = "active";
        zone.touchedAt = null;
        zone.mitigatedAt = null;
        zone.convertedFrom = oldDirection === "bullish"
          ? "bullish-order-block"
          : "bearish-order-block";
        zone.note = `Failed ${oldDirection} OB converted to ${zone.direction} breaker ` +
          `after close through distal boundary.`;
        initializeZoneStrength(zone, bars, atr, config.volumeMode);
        breakersCreated += 1;
        addSignal(
          signals, "breaker-formed", index, bars, zone.direction,
          bar.close, zone.id, zone.note,
        );
      } else {
        zone.status = "invalidated";
        addSignal(
          signals, "zone-invalidated", index, bars, zone.direction,
          bar.close, zone.id, `${zone.kind} invalidated by a close beyond its distal boundary.`,
        );
      }
      continue;
    }

    if (intersects && zone.status !== "mitigated") {
      const width = zone.high - zone.low;
      const penetration = zone.direction === "bullish"
        ? (zone.high - Math.max(zone.low, bar.low)) / width
        : (Math.min(zone.high, bar.high) - zone.low) / width;
      if (penetration >= config.mitigationDepth) {
        zone.status = "mitigated";
        zone.mitigatedAt = index;
        addSignal(
          signals, "zone-mitigated", index, bars, zone.direction,
          bar.close, zone.id,
          `Price penetrated ${(penetration * 100).toFixed(1)}% of the zone.`,
        );
      }
    }
  }
  return breakersCreated;
}

/**
 * Calculate the indicator over a fully closed historical series.
 * Re-run after each completed candle for a simple deterministic update model.
 */
export function calculateMarketStructureIndicator(
  bars: readonly OHLCVBar[],
  overrides: Partial<IndicatorConfig> = {},
): IndicatorResult {
  const config: IndicatorConfig = { ...DEFAULT_CONFIG, ...overrides };
  validateConfig(config);
  // Bound before validation too: old chart history must not consume indicator work.
  // Match SMC PRO – Smart Money Structure v17.2: only the newest 350 closed candles
  // are validated, measured for ATR, and processed by the structure engine.
  if (bars.length > SMC_HISTORY_LIMIT) bars = bars.slice(-SMC_HISTORY_LIMIT);
  validateBars(bars);

  const atr = calculateATR(bars, config.atrPeriod);
  const pivots: ConfirmedPivot[] = [];
  const structureEvents: StructureEvent[] = [];
  const structureLines: StructureLine[] = [];
  const zones: PriceZone[] = [];
  const signals: IndicatorSignal[] = [];
  const warnings: string[] = [];

  let trend: MarketTrend = "neutral";
  let activeHigh: MutableSwing | null = null;
  let activeLow: MutableSwing | null = null;
  let zoneSequence = 0;
  let zonesCreated = 0;
  let breakersCreated = 0;

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i];
    const currentAtr = atr[i];

    // 1. Test only levels that were confirmed before this candle.
    if (i > 0 && currentAtr !== null && currentAtr > 0) {
      const previousAtr = atr[i - 1];
      const previousUpThreshold = activeHigh && previousAtr !== null
        ? activeHigh.pivot.price + previousAtr * config.breakBufferAtr
        : null;
      const currentUpThreshold = activeHigh
        ? activeHigh.pivot.price + currentAtr * config.breakBufferAtr
        : null;
      const previousDownThreshold = activeLow && previousAtr !== null
        ? activeLow.pivot.price - previousAtr * config.breakBufferAtr
        : null;
      const currentDownThreshold = activeLow
        ? activeLow.pivot.price - currentAtr * config.breakBufferAtr
        : null;
      const breaksUp = activeHigh !== null && !activeHigh.broken &&
        previousUpThreshold !== null && currentUpThreshold !== null &&
        bars[i - 1].close <= previousUpThreshold && bar.close > currentUpThreshold;
      const breaksDown = activeLow !== null && !activeLow.broken &&
        previousDownThreshold !== null && currentDownThreshold !== null &&
        bars[i - 1].close >= previousDownThreshold && bar.close < currentDownThreshold;

      let direction: Direction | null = null;
      if (breaksUp && breaksDown) {
        // Extremely unusual overlap: resolve deterministically using candle body.
        direction = bar.close >= bar.open ? "bullish" : "bearish";
        warnings.push(`Ambiguous dual swing break at index ${i}; resolved by candle body direction.`);
      } else if (breaksUp) {
        direction = "bullish";
      } else if (breaksDown) {
        direction = "bearish";
      }

      if (direction !== null) {
        const swing = direction === "bullish" ? activeHigh : activeLow;
        if (swing !== null && !swing.broken) {
          const priorTrend = trend;
          const kind: StructureKind = priorTrend === "neutral"
            ? "INITIAL_BREAK"
            : priorTrend === direction ? "BOS" : "CHoCH";
          const event: StructureEvent = {
            id: `structure-${kind}-${i}`,
            kind,
            direction,
            level: swing.pivot.price,
            levelIndex: swing.pivot.pivotIndex,
            index: i,
            time: bar.time,
            priorTrend,
            newTrend: direction,
            close: bar.close,
          };
          structureEvents.push(event);
          swing.broken = true;
          swing.line.endIndex = i;
          swing.line.endTime = bar.time;
          swing.line.endReason = "broken";
          trend = direction;
          addSignal(
            signals, "structure-break", i, bars, direction,
            swing.pivot.price, null,
            `${kind}: candle close crossed the confirmed ${direction === "bullish" ? "swing high" : "swing low"}.`,
          );

          const orderBlock = findOrderBlock(bars, atr, event, config, zoneSequence++);
          if (orderBlock !== null && addZone(zones, orderBlock, config)) {
            initializeZoneStrength(orderBlock, bars, atr, config.volumeMode);
            zonesCreated += 1;
            addSignal(
              signals, "order-block-created", i, bars, direction,
              (orderBlock.low + orderBlock.high) / 2, orderBlock.id,
              orderBlock.note,
            );
          }
        }
      }
    }

    // 2. Update existing zones before creating new zones on this candle.
    breakersCreated += updateZones(bars, atr, i, zones, signals, config);

    // 3. Detect a compact base followed by a directional displacement breakout.
    if (currentAtr !== null && currentAtr > 0) {
      for (const direction of ["bullish", "bearish"] as const) {
        const baseZone = findBaseZone(bars, atr, i, direction, config, zoneSequence++);
        if (baseZone !== null && addZone(zones, baseZone, config)) {
          initializeZoneStrength(baseZone, bars, atr, config.volumeMode);
          zonesCreated += 1;
          addSignal(
            signals, "zone-created", i, bars, direction,
            (baseZone.low + baseZone.high) / 2, baseZone.id,
            `${baseZone.kind} detected from a compact base and displacement breakout.`,
          );
        }
      }
    }

    // 3B. Pine v17.2 three-candle Fair Value Gap (closed candle only).
    if (config.showFvg && i >= 2 && currentAtr !== null && currentAtr > 0) {
      const twoBarsAgo = bars[i - 2];
      const bullishGap = bar.low > twoBarsAgo.high && bar.low - twoBarsAgo.high >= currentAtr * config.minimumFvgAtr;
      const bearishGap = bar.high < twoBarsAgo.low && twoBarsAgo.low - bar.high >= currentAtr * config.minimumFvgAtr;
      if (bullishGap) {
        const gapSize = bar.low - twoBarsAgo.high;
        const gapAtr = gapSize / currentAtr;
        const body = bodyFraction(bar);
        const quality = clampScore(
          50 * Math.max(0, Math.min(1, gapAtr / Math.max(config.minimumFvgAtr * 3, 0.05))) +
          30 * body +
          (findDisplacement(bars, atr, i, "bullish", 1, config) ? 20 : 0),
        );
        const fvg = createZone("fair-value-gap", "bullish", twoBarsAgo.high, bar.low, i, bar.time,
          i - 2, i, i, "Bullish three-candle imbalance (Pine v17.2).", zoneSequence++, quality);
        if (addZone(zones, fvg, config)) {
          initializeZoneStrength(fvg, bars, atr, config.volumeMode);
          zonesCreated += 1;
          addSignal(signals, "fvg-created", i, bars, "bullish", (fvg.low + fvg.high) / 2, fvg.id,
            "Bullish three-candle Fair Value Gap confirmed at candle close.");
        }
      }
      if (bearishGap) {
        const gapSize = twoBarsAgo.low - bar.high;
        const gapAtr = gapSize / currentAtr;
        const body = bodyFraction(bar);
        const quality = clampScore(
          50 * Math.max(0, Math.min(1, gapAtr / Math.max(config.minimumFvgAtr * 3, 0.05))) +
          30 * body +
          (findDisplacement(bars, atr, i, "bearish", 1, config) ? 20 : 0),
        );
        const fvg = createZone("fair-value-gap", "bearish", bar.high, twoBarsAgo.low, i, bar.time,
          i - 2, i, i, "Bearish three-candle imbalance (Pine v17.2).", zoneSequence++, quality);
        if (addZone(zones, fvg, config)) {
          initializeZoneStrength(fvg, bars, atr, config.volumeMode);
          zonesCreated += 1;
          addSignal(signals, "fvg-created", i, bars, "bearish", (fvg.low + fvg.high) / 2, fvg.id,
            "Bearish three-candle Fair Value Gap confirmed at candle close.");
        }
      }
    }

    // 4. Confirm external pivots after the full right-side window closes.
    const pivotIndex = i - config.swingRight;
    if (pivotIndex >= config.swingLeft) {
      for (const kind of ["swing-high", "swing-low"] as const) {
        const pivot = detectPivot(bars, pivotIndex, i, config.swingLeft, config.swingRight, kind);
        if (pivot === null) continue;
        pivots.push(pivot);

        const direction: Direction = kind === "swing-high" ? "bullish" : "bearish";
        const alreadyBroken = crossedThroughLevelAfterPivot(
          bars, atr, pivot.price, pivotIndex, i, direction, config.breakBufferAtr,
        );
        const prior = kind === "swing-high" ? activeHigh : activeLow;
        if (prior !== null && prior.line.endIndex === null) {
          prior.line.endIndex = i;
          prior.line.endTime = bar.time;
          prior.line.endReason = "superseded";
        }

        const lineStart = config.anchorSwingLinesAtPivot ? pivot.pivotIndex : i;
        const lineEnd = config.anchorSwingLinesAtPivot ? i : i + 1;
        const line: StructureLine = {
          id: `line-${kind}-${pivot.pivotIndex}`,
          kind,
          price: pivot.price,
          startIndex: lineStart,
          startTime: bars[lineStart]?.time ?? pivot.confirmedTime,
          confirmedIndex: i,
          confirmedTime: bar.time,
          endIndex: alreadyBroken ? i : null,
          endTime: alreadyBroken ? bar.time : null,
          endReason: alreadyBroken ? "broken" : null,
        };
        if (!alreadyBroken && config.showStructureLevels) {
          structureLines.push(line);
          const sameSideLines = structureLines.filter((item) => item.kind === kind);
          if (sameSideLines.length > config.retainedStructureLines) {
            const removeId = sameSideLines[0].id;
            const removeIndex = structureLines.findIndex((item) => item.id === removeId);
            if (removeIndex >= 0) structureLines.splice(removeIndex, 1);
          }
        }
        const swing: MutableSwing = { pivot, line, broken: alreadyBroken };
        if (kind === "swing-high") activeHigh = swing;
        else activeLow = swing;

        // A pivot crossed during its confirmation window is acknowledged at
        // confirmation, never back-plotted onto the earlier crossing candle.
        if (alreadyBroken && !structureEvents.some((event) => event.index === i)) {
          const priorTrend = trend;
          const eventKind: StructureKind = priorTrend === "neutral" ? "INITIAL_BREAK"
            : priorTrend === direction ? "BOS" : "CHoCH";
          const event: StructureEvent = {
            id: `structure-late-${kind}-${i}`,
            kind: eventKind,
            direction,
            level: pivot.price,
            levelIndex: pivot.pivotIndex,
            index: i,
            time: bar.time,
            priorTrend,
            newTrend: direction,
            close: bar.close,
          };
          structureEvents.push(event);
          trend = direction;
          addSignal(signals, "late-pivot-break", i, bars, direction, pivot.price, null,
            `Late ${eventKind}: close-through occurred during pivot confirmation and is acknowledged now.`);
        }
      }
    }
  }

  const advanced = calculateLiquidityAndInternalStructure(bars, atr, config, signals);
  // Independent feature passes append to the same signal collection; restore a
  // stable chronological event stream before returning the shared result.
  signals.sort((left, right) => left.index - right.index);
  const validAtrBars = atr.filter((value) => value !== null).length;
  if (validAtrBars === 0 && bars.length > 0) {
    warnings.push("Not enough bars to initialize ATR; displacement and zone logic did not run.");
  }
  if (bars.length < config.swingLeft + config.swingRight + 1) {
    warnings.push("Not enough bars to confirm a swing pivot.");
  }

  return {
    config,
    trend,
    atr,
    pivots,
    structureEvents,
    structureLines,
    zones,
    liquidityLevels: advanced.liquidityLevels,
    internalStructureEvents: advanced.internalStructureEvents,
    signals,
    diagnostics: {
      inputBars: bars.length,
      validAtrBars,
      confirmedPivots: pivots.length,
      structureEvents: structureEvents.length,
      zonesCreated,
      zonesConvertedToBreaker: breakersCreated,
      fairValueGapsCreated: zones.filter((zone) => zone.kind === "fair-value-gap").length,
      liquiditySweeps: advanced.liquiditySweeps,
      internalStructureEvents: advanced.internalStructureEvents.length,
      warnings,
    },
  };
}

/** Small chart adapter contract. Implement these methods in the chart library. */
export interface OverlaySink {
  upsertHorizontalLine(item: {
    id: string;
    price: number;
    startTime: number;
    endTime: number | null;
    role: "swing-high" | "swing-low";
    label: string;
    broken: boolean;
  }): void;
  upsertPriceZone(item: {
    id: string;
    low: number;
    high: number;
    startTime: number;
    direction: Direction;
    kind: ZoneKind;
    status: ZoneStatus;
    strength: ZoneStrength;
  }): void;
  addMarker(item: {
    id: string;
    time: number;
    price: number;
    direction: Direction | null;
    label: string;
    role: SignalKind;
  }): void;
}

/** Push the computed output into a chart adapter; no chart vendor is required. */
export function renderIndicatorOutput(
  result: IndicatorResult,
  bars: readonly OHLCVBar[],
  sink: OverlaySink,
): void {
  for (const line of result.structureLines) {
    sink.upsertHorizontalLine({
      id: line.id,
      price: line.price,
      startTime: line.startTime,
      endTime: line.endTime,
      role: line.kind,
      label: line.kind === "swing-high" ? "Swing High" : "Swing Low",
      broken: line.endReason === "broken",
    });
  }

  for (const zone of result.zones) {
    sink.upsertPriceZone({
      id: zone.id,
      low: zone.low,
      high: zone.high,
      startTime: zone.createdTime,
      direction: zone.direction,
      kind: zone.kind,
      status: zone.status,
      strength: zone.strength,
    });
  }

  for (const signal of result.signals) {
    sink.addMarker({
      id: signal.id,
      time: signal.time,
      price: signal.price,
      direction: signal.direction,
      label: signal.kind === "structure-break"
        ? signal.message.split(":")[0]
        : signal.kind,
      role: signal.kind,
    });
  }

  if (bars.length !== result.atr.length) {
    throw new Error("Bars and indicator result length do not match.");
  }
}

/**
 * Adapter for application candles:
 * Converts Candle[] to OHLCVBar[] using canonical Unix-second timestamps and returns IndicatorResult.
 */
export function computeMarketStructureSmc(
  candles: readonly Candle[],
  overrides?: Partial<IndicatorConfig>,
): IndicatorResult {
  const config: IndicatorConfig = { ...DEFAULT_CONFIG, ...overrides };
  validateConfig(config);

  if (!candles || candles.length === 0) {
    return {
      config,
      trend: "neutral",
      atr: [],
      pivots: [],
      structureEvents: [],
      structureLines: [],
      zones: [],
      liquidityLevels: [],
      internalStructureEvents: [],
      signals: [],
      diagnostics: {
        inputBars: 0,
        validAtrBars: 0,
        confirmedPivots: 0,
        structureEvents: 0,
        zonesCreated: 0,
        zonesConvertedToBreaker: 0,
        fairValueGapsCreated: 0,
        liquiditySweeps: 0,
        internalStructureEvents: 0,
        warnings: ["No candles supplied."],
      },
    };
  }

  const calculationWindow = candles.slice(-SMC_HISTORY_LIMIT);
  const bars: OHLCVBar[] = calculationWindow.map((c) => ({
    // Chart timestamps are canonical Unix seconds; keep the same unit as candle data.
    time: typeof c.time === 'number' ? c.time : Number(c.time),
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume ?? 0,
    volumeKind: c.volumeKind ?? (c.volume > 0 ? 'unknown' : 'none'),
  }));

  return calculateMarketStructureIndicator(bars, overrides);
}
