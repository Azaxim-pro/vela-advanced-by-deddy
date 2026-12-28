import type { Candle } from '../types/market';
import { INDICATOR_HISTORY_LIMIT } from './history.ts';

/** Default number of most-recent bars used by Volume Profile. */
export const VOLUME_PROFILE_LOOKBACK = 140;
/** Fixed bin count keeps the profile stable and inexpensive on low-end devices. */
export const VOLUME_PROFILE_BIN_COUNT = 56;
/** One canonical POC plus six secondary high-volume nodes. */
export const VOLUME_PROFILE_LEVEL_COUNT = 7;

export interface VolumeProfileBin {
  index: number;
  low: number;
  high: number;
  price: number;
  /** Weight allocated to this price bin: quote notional, estimated notional, or tick count. */
  weight: number;
  /** Preserved notional field; zero when only tick-count data is available. */
  quoteVolume: number;
  intensity: number;
}

export interface VolumeControlLevel {
  rank: number;
  binIndex: number;
  price: number;
  weight: number;
  quoteVolume: number;
  isCanonicalPoc: boolean;
}

export interface VolumeProfileResult {
  lookback: number;
  sampleCount: number;
  bins: VolumeProfileBin[];
  controlLevels: VolumeControlLevel[];
  totalQuoteVolume: number;
  maxBinQuoteVolume: number;
  /** Sum/max of the profile weight in its native volume units. */
  totalWeight: number;
  maxBinWeight: number;
  volumeBasis: 'quote-notional' | 'base-notional-estimate' | 'tick-count' | 'mixed' | 'none';
  usedNotionalFallbackCount: number;
  /** Tick-only bars excluded when the lookback also contains trade-volume units. */
  excludedIncompatibleVolumeCount: number;
}

function isUsableCandle(candle: Candle): boolean {
  return (
    Number.isFinite(Number(candle.time)) &&
    Number(candle.time) > 0 &&
    Number.isFinite(candle.open) &&
    Number.isFinite(candle.low) &&
    Number.isFinite(candle.high) &&
    Number.isFinite(candle.close) &&
    candle.high >= Math.max(candle.open, candle.close, candle.low) &&
    candle.low <= Math.min(candle.open, candle.close, candle.high)
  );
}

type VolumeBasis = 'quote-notional' | 'base-notional-estimate' | 'tick-count' | 'none';

function getVolumeWeight(candle: Candle): { value: number; quoteNotional: number; usedFallback: boolean; basis: VolumeBasis } {
  const volume = Number(candle.volume);
  if (candle.volumeKind === 'none') {
    return { value: 0, quoteNotional: 0, usedFallback: false, basis: 'none' };
  }
  // Tick volume is a count of quote updates, not traded units. Never multiply
  // it by price or present it as transaction notional.
  if (candle.volumeKind === 'tick') {
    const ticks = Number.isFinite(volume) && volume > 0 ? volume : 0;
    return { value: ticks, quoteNotional: 0, usedFallback: false, basis: ticks > 0 ? 'tick-count' : 'none' };
  }
  const quoteVolume = Number(candle.quoteVolume);
  if (Number.isFinite(quoteVolume) && quoteVolume > 0) {
    return { value: quoteVolume, quoteNotional: quoteVolume, usedFallback: false, basis: 'quote-notional' };
  }
  const estimatedNotional = volume * Math.abs(candle.close);
  if (Number.isFinite(estimatedNotional) && estimatedNotional > 0) {
    return { value: estimatedNotional, quoteNotional: 0, usedFallback: true, basis: 'base-notional-estimate' };
  }
  return { value: 0, quoteNotional: 0, usedFallback: false, basis: 'none' };
}

/**
 * Calculates a candle-derived profile using the best volume measure available.
 *
 * Quote notional is preferred; base trade volume may be converted to an
 * estimated notional using absolute close-price magnitude (so negative-priced
 * contracts remain usable); tick volume remains a raw activity
 * count and is never relabeled as traded notional. Each candle's measure is
 * spread uniformly across its low-high range because OHLC bars do not reveal
 * the actual intrabar price distribution. This is not order-book liquidity,
 * bid/ask delta, or trade-by-trade volume-at-price.
 */
export function calculateVolumeProfile(
  input: readonly Candle[],
  options: { lookback?: number; binCount?: number; levelCount?: number; minNodeDistance?: number; relaxMinNodeDistance?: boolean } = {},
): VolumeProfileResult {
  const clampInteger = (raw: unknown, fallback: number, min: number, max: number): number => {
    const value = Number(raw);
    return Number.isFinite(value)
      ? Math.max(min, Math.min(max, Math.floor(value)))
      : fallback;
  };
  const lookback = clampInteger(options.lookback, VOLUME_PROFILE_LOOKBACK, 1, INDICATOR_HISTORY_LIMIT);
  const binCount = clampInteger(options.binCount, VOLUME_PROFILE_BIN_COUNT, 14, 112);
  const levelCount = clampInteger(options.levelCount, VOLUME_PROFILE_LEVEL_COUNT, 1, 12);
  const minNodeDistance = clampInteger(options.minNodeDistance, 2, 1, 12);

  // Slice first: backfilled chart history must not increase overlay work.
  const candles = input.slice(-lookback).filter(isUsableCandle);

  const empty: VolumeProfileResult = {
    lookback,
    sampleCount: candles.length,
    bins: [],
    controlLevels: [],
    totalQuoteVolume: 0,
    maxBinQuoteVolume: 0,
    totalWeight: 0,
    maxBinWeight: 0,
    volumeBasis: 'none',
    usedNotionalFallbackCount: 0,
    excludedIncompatibleVolumeCount: 0,
  };
  if (candles.length === 0) return empty;

  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  for (const candle of candles) {
    minPrice = Math.min(minPrice, candle.low);
    maxPrice = Math.max(maxPrice, candle.high);
  }
  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice)) return empty;

  // A flat market still needs a non-zero interval. Do not clamp to zero:
  // futures and some commodity contracts can trade at negative prices.
  if (maxPrice <= minPrice) {
    const pad = Math.max(Math.abs(minPrice) * 1e-6, 1e-8);
    minPrice -= pad;
    maxPrice += pad;
  }

  const step = (maxPrice - minPrice) / binCount;
  if (!Number.isFinite(step) || step <= 0) return empty;

  const binWeightTotals = new Float64Array(binCount);
  const binQuoteTotals = new Float64Array(binCount);
  let totalQuoteVolume = 0;
  let totalWeight = 0;
  let usedNotionalFallbackCount = 0;
  const observedVolumeBases = new Set<VolumeBasis>();
  const metrics = candles.map(getVolumeWeight);
  // Trade quantity/notional and tick counts have different dimensions. If
  // both appear in one lookback, prefer trade-volume bars and exclude tick-only
  // bars rather than creating a dimensionally invalid combined POC.
  const hasTradeWeight = metrics.some((metric) => metric.value > 0 && metric.basis !== 'tick-count' && metric.basis !== 'none');
  let excludedIncompatibleVolumeCount = 0;

  for (let candleIndex = 0; candleIndex < candles.length; candleIndex += 1) {
    const candle = candles[candleIndex];
    const metric = metrics[candleIndex];
    if (hasTradeWeight && metric.basis === 'tick-count') {
      excludedIncompatibleVolumeCount += 1;
      continue;
    }
    if (metric.value <= 0) continue;
    observedVolumeBases.add(metric.basis);
    if (metric.usedFallback) usedNotionalFallbackCount += 1;
    totalWeight += metric.value;
    totalQuoteVolume += metric.quoteNotional;

    const range = candle.high - candle.low;
    if (range <= 0) {
      const binIndex = Math.max(0, Math.min(binCount - 1, Math.floor((candle.close - minPrice) / step)));
      binWeightTotals[binIndex] += metric.value;
      binQuoteTotals[binIndex] += metric.quoteNotional;
      continue;
    }

    const firstBin = Math.max(0, Math.min(binCount - 1, Math.floor((candle.low - minPrice) / step)));
    const lastBin = Math.max(0, Math.min(binCount - 1, Math.floor((candle.high - minPrice) / step)));
    let allocated = 0;
    let allocatedQuote = 0;
    for (let binIndex = firstBin; binIndex <= lastBin; binIndex += 1) {
      const binLow = minPrice + binIndex * step;
      const binHigh = binIndex === binCount - 1 ? maxPrice : binLow + step;
      const overlap = Math.max(0, Math.min(candle.high, binHigh) - Math.max(candle.low, binLow));
      if (overlap <= 0) continue;
      const allocation = metric.value * (overlap / range);
      binWeightTotals[binIndex] += allocation;
      const quoteAllocation = metric.quoteNotional * (overlap / range);
      binQuoteTotals[binIndex] += quoteAllocation;
      allocated += allocation;
      allocatedQuote += quoteAllocation;
    }

    // Correct floating-point drift while preserving the candle's total notional.
    const correction = metric.value - allocated;
    if (Math.abs(correction) > 1e-10) {
      const correctionBin = Math.max(0, Math.min(binCount - 1, lastBin));
      binWeightTotals[correctionBin] += correction;
      const quoteCorrection = metric.quoteNotional - allocatedQuote;
      if (Math.abs(quoteCorrection) > 1e-10) binQuoteTotals[correctionBin] += quoteCorrection;
    }
  }

  const maxBinWeight = binWeightTotals.reduce((max, value) => Math.max(max, value), 0);
  const maxBinQuoteVolume = binQuoteTotals.reduce((max, value) => Math.max(max, value), 0);
  const observedBases = [...observedVolumeBases];
  const volumeBasis = observedBases.length === 0
    ? 'none'
    : observedBases.length === 1 ? observedBases[0] : 'mixed';

  const bins: VolumeProfileBin[] = Array.from({ length: binCount }, (_, index) => {
    const low = minPrice + index * step;
    const high = index === binCount - 1 ? maxPrice : low + step;
    const weight = binWeightTotals[index];
    const quoteVolume = binQuoteTotals[index];
    return {
      index,
      low,
      high,
      price: (low + high) / 2,
      weight,
      quoteVolume,
      intensity: maxBinWeight > 0 ? Math.sqrt(weight / maxBinWeight) : 0,
    };
  });

  // A volume profile has one mathematically canonical POC (the global maximum).
  // The remaining labels are separated, ranked high-volume nodes, not
  // additional independent global maxima.
  const rankedBinIndexes = bins
    .map((bin) => bin.index)
    .filter((index) => binWeightTotals[index] > 0)
    .sort((a, b) => binWeightTotals[b] - binWeightTotals[a] || a - b);

  const localPeakIndexes = rankedBinIndexes.filter((index) => {
    const value = binWeightTotals[index];
    const left = index > 0 ? binWeightTotals[index - 1] : Number.NEGATIVE_INFINITY;
    const right = index < binCount - 1 ? binWeightTotals[index + 1] : Number.NEGATIVE_INFINITY;
    return value >= left && value >= right;
  });

  const selected: number[] = [];
  const minPeakDistance = minNodeDistance;
  const trySelect = (candidates: readonly number[], minDistance: number) => {
    for (const index of candidates) {
      if (selected.length >= levelCount) break;
      if (selected.every((existing) => Math.abs(existing - index) >= minDistance)) {
        selected.push(index);
      }
    }
  };
  trySelect(localPeakIndexes, minPeakDistance);
  trySelect(rankedBinIndexes, minPeakDistance);
  if (selected.length < levelCount && options.relaxMinNodeDistance !== false) {
    // Compatibility mode preserves the historical preference for requested node count.
    // Strict mode keeps the user's configured minimum separation and may return fewer nodes.
    trySelect(rankedBinIndexes, 1);
  }

  const controlLevels = selected.slice(0, levelCount).map((binIndex, index) => ({
    rank: index + 1,
    binIndex,
    price: bins[binIndex].price,
    weight: bins[binIndex].weight,
    quoteVolume: bins[binIndex].quoteVolume,
    isCanonicalPoc: index === 0,
  }));

  return {
    lookback,
    sampleCount: candles.length,
    bins,
    controlLevels,
    totalQuoteVolume,
    maxBinQuoteVolume,
    totalWeight,
    maxBinWeight,
    volumeBasis,
    usedNotionalFallbackCount,
    excludedIncompatibleVolumeCount,
  };
}
