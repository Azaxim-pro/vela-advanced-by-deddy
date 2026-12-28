/** Pure display-only geometry helpers for Market Structure / SMC. */

export const SMC_ZONE_VISUAL_PADDING_RATIO = 0.40;

export interface ExpandedVisualZone {
  low: number;
  high: number;
}

/**
 * Expands the rendered zone by `paddingRatio` of the original height on each
 * side. This is strictly visual: callers must continue using raw low/high for
 * touch, mitigation, invalidation and signal logic.
 */
export function expandZoneVisualRange(
  low: number,
  high: number,
  paddingRatio = 0.4,
  floor: number | null = null
): ExpandedVisualZone | null {
  if (![low, high, paddingRatio].every(Number.isFinite)) return null;
  if (floor !== null && !Number.isFinite(floor)) return null;
  if (high <= low || paddingRatio < 0) return null;
  const padding = (high - low) * paddingRatio;
  const expandedLow = low - padding;
  return {
    // Do not clamp by default: some futures/commodity contracts can trade
    // below zero. A caller may explicitly supply a market-specific floor.
    low: floor === null ? expandedLow : Math.max(floor, expandedLow),
    high: high + padding,
  };
}

/** Centre point of the complete swing-to-break horizontal structure range. */
export function getStructureRangeMidpoint(startX: number, endX: number): number | null {
  if (!Number.isFinite(startX) || !Number.isFinite(endX)) return null;
  return startX + (endX - startX) / 2;
}
