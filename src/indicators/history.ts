/** One hard calculation budget shared by every indicator engine. */
export const INDICATOR_HISTORY_LIMIT = 350;

/**
 * Return only the newest indicator calculation window.
 * The chart series may retain more history; this helper bounds indicator work.
 */
export function getIndicatorCalculationWindow<T>(candles: readonly T[]): T[] {
  const start = Math.max(0, candles.length - INDICATOR_HISTORY_LIMIT);
  return candles.slice(start);
}
