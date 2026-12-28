/**
 * Price-axis vertical stretch/flatten + free chart pan controller (pure math).
 *
 * Pembagian gesture:
 * - SUMBU HARGA (harga aset & level indikator, mouse/touch/roda): stretch
 *   vertikal. Geser/scroll KE ATAS -> chart seperti DITARIK memanjang (lonjong),
 *   KE BAWAH -> seperti DIJEPIT gepeng. Anchor selalu titik TENGAH tampilan
 *   (centerAnchor) sehingga tampilan tetap di posisi - tidak ada lompatan.
 * - BADAN CHART (pane harga maupun pane indikator non-overlay): PAN bebas 2D.
 *   Vertikal menggeser rentang harga pane itu (computeVerticalPanRange),
 *   horizontal digeser oleh library. Pan tidak dibatasi oleh ujung data;
 *   pengguna bebas menggeser viewport ke ruang kosong di luar candle.
 *
 * Konvensi koordinat mengikuti lightweight-charts:
 *   y = plotBottom - (price - from) / (to - from) * plotHeight
 */

export interface PriceRange {
  from: number;
  to: number;
}

/** Batas koefisien stretch (identik dengan sensitivitas drag touch yang ada). */
export const AXIS_STRETCH_MIN_COEFF = 0.04;
export const AXIS_STRETCH_MAX_COEFF = 25;
/** Pembagi sensitivitas drag: dy penuh setinggi sumbu ~ e^(±3.2)× perubahan. */
export const AXIS_DRAG_SENSITIVITY_DIVISOR = 3.2;
/** Zoom per langkah roda mouse (±14% per detik scroll). */
export const AXIS_WHEEL_ZOOM_STEP = 0.14;

export interface AxisGeometry {
  /** Koordinat-y (px, relatif elemen pane) untuk batas atas & bawah area plot. */
  plotTop: number;
  plotBottom: number;
}

export interface AxisGeometryMargins {
  top: number;
  bottom: number;
}

/**
 * Hit-test the rendered right price-axis strip in CSS pixels.
 * The API-reported axis width can be zero during layout/resize; in that case
 * use a conservative fallback so axis gestures remain reachable on mobile.
 */
export function isPriceAxisHit(
  localX: number,
  renderedContainerWidth: number,
  measuredAxisWidth: number,
  horizontalScale: number = 1,
  hitSlop: number = 2,
  minAxisWidth: number = 56
): boolean {
  if (
    !Number.isFinite(localX) ||
    !Number.isFinite(renderedContainerWidth) ||
    renderedContainerWidth <= 0
  ) {
    return false;
  }
  const safeMeasuredWidth = Number.isFinite(measuredAxisWidth) && measuredAxisWidth > 0
    ? measuredAxisWidth
    : 78;
  const safeScale = Number.isFinite(horizontalScale) && horizontalScale > 0
    ? Math.min(4, Math.max(0.25, horizontalScale))
    : 1;
  const safeSlop = Number.isFinite(hitSlop) ? Math.min(12, Math.max(0, hitSlop)) : 2;
  const safeMinWidth = Number.isFinite(minAxisWidth) ? Math.min(160, Math.max(40, minAxisWidth)) : 56;
  const axisWidth = Math.max(safeMinWidth, safeMeasuredWidth * safeScale + safeSlop);
  return localX >= renderedContainerWidth - axisWidth && localX <= renderedContainerWidth + safeSlop;
}

export function axisGeometryFromHeight(
  height: number,
  margins: AxisGeometryMargins
): AxisGeometry {
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 1;
  const top = Number.isFinite(margins?.top) ? Math.min(Math.max(margins.top, 0), 0.9) : 0.04;
  const bottom = Number.isFinite(margins?.bottom) ? Math.min(Math.max(margins.bottom, 0), 0.9) : 0.04;
  const plotTop = safeHeight * top;
  const plotBottom = Math.max(safeHeight * (1 - bottom), plotTop + 1);
  return { plotTop, plotBottom };
}

/** Inverse mapping: koordinat-y pane -> harga (dengan scale margins LC). */
export function priceAtCoordinate(
  range: PriceRange,
  geom: AxisGeometry,
  y: number
): number {
  const { from, to } = range;
  const span = to - from;
  if (!Number.isFinite(span) || span <= 0) return from;
  const plotHeight = Math.max(geom.plotBottom - geom.plotTop, 1);
  const ratio = (geom.plotBottom - y) / plotHeight;
  return from + ratio * span;
}

function clampCoeff(coeff: number): number {
  if (Number.isNaN(coeff)) return 1;
  if (!Number.isFinite(coeff)) return coeff > 0 ? AXIS_STRETCH_MAX_COEFF : AXIS_STRETCH_MIN_COEFF;
  return Math.min(AXIS_STRETCH_MAX_COEFF, Math.max(AXIS_STRETCH_MIN_COEFF, coeff));
}

/**
 * Anchor standar: harga di TENGAH tampilan. Dengan anchor ini peregangan
 * bersifat simetris - konten di tengah layar tetap di posisinya, view tidak
 * pernah melompat saat pengguna menggeser ke atas/bawah.
 */
export function centerAnchor(range: PriceRange): number {
  return (range.from + range.to) / 2;
}

function anchorClamped(range: PriceRange, anchor: number): number {
  const min = Math.min(range.from, range.to);
  const max = Math.max(range.from, range.to);
  if (!Number.isFinite(anchor)) return (min + max) / 2;
  return Math.min(max, Math.max(min, anchor));
}

function buildRange(
  anchor: number,
  lowerDist: number,
  upperDist: number
): PriceRange | null {
  const from = anchor - lowerDist;
  const to = anchor + upperDist;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null;
  return { from, to };
}

export interface AxisStretchResult {
  range: PriceRange;
  coeff: number;
}

/**
 * Stretch/flatten oleh drag vertikal pada sumbu harga.
 * @param dy startY - currentY -> positif saat geser ke atas (menyempit/lonjong).
 * @param axisHeight tinggi elemen sumbu pane dalam px (makin tinggi makin halus).
 */
export function computeAxisStretchRange(
  startRange: PriceRange,
  anchorPrice: number,
  dy: number,
  axisHeight: number,
  sensitivityDivisor: number = AXIS_DRAG_SENSITIVITY_DIVISOR
): AxisStretchResult | null {
  const span = startRange.to - startRange.from;
  if (!Number.isFinite(span) || span <= 0) return null;
  const safeHeight = Number.isFinite(axisHeight) && axisHeight > 0 ? axisHeight : 240;
  const sensitivity = sensitivityDivisor / Math.max(240, safeHeight);
  const coeff = clampCoeff(Math.exp(-dy * sensitivity));
  const anchor = anchorClamped(startRange, anchorPrice);
  const range = buildRange(anchor, (anchor - startRange.from) * coeff, (startRange.to - anchor) * coeff);
  if (!range) return null;
  return { range, coeff };
}

/**
 * Stretch/flatten oleh roda mouse pada sumbu harga.
 * deltaY < 0 (scroll ke atas) -> zoom-in vertikal (lonjong);
 * deltaY > 0 (scroll ke bawah) -> zoom-out (gepeng).
 */
export function computeAxisWheelRange(
  currentRange: PriceRange,
  anchorPrice: number,
  deltaY: number,
  step: number = AXIS_WHEEL_ZOOM_STEP
): AxisStretchResult | null {
  const span = currentRange.to - currentRange.from;
  if (!Number.isFinite(span) || span <= 0) return null;
  const safeDelta = Number.isFinite(deltaY) ? deltaY : 0;
  // Normalisasi delta (deltaMode piksel); satu notch ±100 -> satu langkah penuh.
  const normalized = Math.max(-1, Math.min(1, safeDelta / 100));
  const coeff = clampCoeff(Math.exp(normalized * step));
  const anchor = anchorClamped(currentRange, anchorPrice);
  const range = buildRange(anchor, (anchor - currentRange.from) * coeff, (currentRange.to - anchor) * coeff);
  if (!range) return null;
  return { range, coeff };
}

/**
 * Pan vertikal murni pada badan chart (pane harga/indikator):
 * @param dy localY - startY (positif saat drag ke bawah -> rentang bergeser ke
 *   harga lebih tinggi, konten mengikuti arah mouse seperti TradingView).
 * @param axisHeight tinggi area plot pane dalam px (referensi kecepatan geser).
 */
export function computeVerticalPanRange(
  startRange: PriceRange,
  dy: number,
  axisHeight: number
): PriceRange | null {
  const span = startRange.to - startRange.from;
  if (!Number.isFinite(span) || span <= 0) return null;
  const safeHeight = Number.isFinite(axisHeight) && axisHeight > 0 ? axisHeight : 240;
  const valueDelta = (dy / safeHeight) * span;
  if (!Number.isFinite(valueDelta)) return null;
  const from = startRange.from + valueDelta;
  const to = startRange.to + valueDelta;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return { from, to };
}
