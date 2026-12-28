/** Deterministic chart viewport defaults. Auto-fit is a one-shot action only. */
export const AUTO_FIT_RIGHT_PAD_BARS = 0.5;
export const AUTO_FIT_TARGET_VISIBLE_BARS = 50;
/** Use 88% of the primary pane height for price action, retaining a safe top/bottom margin. */
export const AUTO_FIT_VERTICAL_SCALE_MARGIN = 0.06;
export const AUTO_FIT_TARGET_BAR_SPACING = 6;
export const AUTO_FIT_MIN_BAR_SPACING = 0.5;
export const AUTO_FIT_MAX_BAR_SPACING = 10.5;
export const AUTO_FIT_MIN_VISIBLE_BARS = 1;

export interface AutoFitViewport {
  from: number;
  to: number;
  rightOffset: number;
  visibleBars: number;
  barSpacing: number;
}

/**
 * Snugly frame the newest candles: half a candle slot of padding on the left
 * and right edges (pas kiri/kanan), while the chart's price scales keep 6% top/bottom margins for a taller, clearly framed candle view. The rendered data
 * series still carries the full 1000-candle history - only the default window
 * is 50 bars. This range is applied only when the user explicitly invokes
 * Auto Fit or when a new market context loads.
 */
export function computeAutoFitViewport(
  candleCount: number,
  plotWidth: number,
  targetVisibleBars = AUTO_FIT_TARGET_VISIBLE_BARS,
  rightPadBars = AUTO_FIT_RIGHT_PAD_BARS
): AutoFitViewport | null {
  if (!Number.isFinite(candleCount) || candleCount <= 0) return null;

  const safeCount = Math.max(1, Math.floor(candleCount));
  const safeWidth = Number.isFinite(plotWidth) && plotWidth > 0 ? plotWidth : 720;
  const safePad = Math.max(0, Math.min(50, rightPadBars));
  const target = Math.max(AUTO_FIT_MIN_VISIBLE_BARS, Math.floor(targetVisibleBars));
  // History count is the governing limit, not available pixel width. Narrow
  // screens compress bar spacing so every candle in the requested window is
  // present immediately instead of silently reducing the rendered history.
  const visibleBars = Math.min(safeCount, target);
  const from = Math.max(-0.5, safeCount - visibleBars - 0.5);
  const to = safeCount - 1 + safePad;
  const logicalSlots = Math.max(1, to - from + 1);
  const barSpacing = Math.max(
    AUTO_FIT_MIN_BAR_SPACING,
    Math.min(AUTO_FIT_MAX_BAR_SPACING, safeWidth / logicalSlots)
  );

  return {
    from,
    to,
    rightOffset: safePad,
    visibleBars,
    barSpacing,
  };
}
