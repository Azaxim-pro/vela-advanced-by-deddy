import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  Logical,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type {
  DualPoint,
  FullColorSettings,
  SqzPivot,
  SqzPivotKind,
  SqzStructureResult,
  SqueezeState as DualSqueezeState,
} from '../indicators/Dual_SQZ_Full_and_Background';

export interface DualSqueezePrimitiveOptions {
  fullEnabled: boolean;
  backgroundEnabled?: boolean;
  showSqueezeDots: boolean;
  showZigZag: boolean;
  showMarketStructure: boolean;
  fullColors: Required<FullColorSettings>;
  /** ketebalan garis ZigZag momentum (0.5..6 px). */
  zigZagWidth?: number;
  /** Original chart logical index of the first TRM candle (TRM uses only the newest 350 bars). */
  barIndexOffset?: number;
}

export interface RenderedSqzBackgroundSpan {
  x: number;
  width: number;
  fillStyle: string;
}

export interface RenderedSqueezeDot {
  x: number;
  radius: number;
  fillStyle: string;
}

export interface RenderedSqzZigZagPoint {
  x: number;
  y: number;
  kind: SqzPivotKind;
  tag: string;
  confirmed: boolean;
  color: string;
}

export interface RenderedSqzStructureLine {
  y: number;
  x1: number;
  x2: number;
  extendToRightEdge: boolean;
  color: string;
  dashPattern: number[];
  lineWidth: number;
  label: string;
}

export interface RenderedSqzMarker {
  x: number;
  y: number;
  color: string;
  textColor: string;
  label: string;
  isUp: boolean;
}

export interface SqueezePaneRenderData {
  zeroLineY: number | null;
  backgroundColumns: RenderedSqzBackgroundSpan[];
  dots: RenderedSqueezeDot[];
  zigZag: { points: RenderedSqzZigZagPoint[]; color: string; lineWidth: number } | null;
  structureLines: RenderedSqzStructureLine[];
  structureMarkers: RenderedSqzMarker[];
}

const hexRgbPrefixCache = new Map<string, string>();

export function hexToRgba(hex: string, alpha: number): string {
  const clampedAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 0));
  let prefix = hexRgbPrefixCache.get(hex);
  if (prefix === undefined) {
    const clean = hex.trim().replace('#', '');
    if (/^[0-9a-fA-F]{6}$/.test(clean)) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      prefix = `rgba(${r}, ${g}, ${b}, `;
    } else if (/^[0-9a-fA-F]{3}$/.test(clean)) {
      const r = parseInt(clean[0] + clean[0], 16);
      const g = parseInt(clean[1] + clean[1], 16);
      const b = parseInt(clean[2] + clean[2], 16);
      prefix = `rgba(${r}, ${g}, ${b}, `;
    } else {
      prefix = '';
    }
    if (hexRgbPrefixCache.size < 128) {
      hexRgbPrefixCache.set(hex, prefix);
    }
  }
  return prefix ? `${prefix}${clampedAlpha})` : hex;
}

export function getVisibleIndexBounds(
  totalPoints: number,
  visibleFrom: number | null,
  visibleTo: number | null
): { start: number; end: number } {
  if (totalPoints <= 0) return { start: 0, end: -1 };
  const rawFrom = visibleFrom !== null && Number.isFinite(visibleFrom) ? Math.floor(visibleFrom) - 1 : 0;
  const rawTo =
    visibleTo !== null && Number.isFinite(visibleTo) ? Math.ceil(visibleTo) + 1 : totalPoints - 1;
  const start = Math.max(0, rawFrom);
  const end = Math.min(totalPoints - 1, rawTo);
  return { start, end };
}

function lowerBoundSqzPivotIndex(pivots: readonly SqzPivot[], target: number): number {
  let low = 0;
  let high = pivots.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (pivots[middle].pivotIndex < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function getSqueezeDotColor(state: DualSqueezeState, colors: Required<FullColorSettings>): string {
  switch (state) {
    case 'ON':
      return colors.squeezeOn;
    case 'OFF':
      return colors.squeezeOff;
    default:
      return colors.squeezeNeutral;
  }
}

class SqueezeBottomRenderer implements IPrimitivePaneRenderer {
  private readonly zeroLineY: number | null;
  private readonly backgroundColumns: RenderedSqzBackgroundSpan[];
  private readonly lines: RenderedSqzStructureLine[];

  constructor(
    zeroLineY: number | null,
    backgroundColumns: RenderedSqzBackgroundSpan[],
    lines: RenderedSqzStructureLine[]
  ) {
    this.zeroLineY = zeroLineY;
    this.backgroundColumns = backgroundColumns;
    this.lines = lines;
  }

  draw(target: CanvasRenderingTarget2D): void {
    if (
      this.zeroLineY === null &&
      this.backgroundColumns.length === 0 &&
      this.lines.length === 0
    ) {
      return;
    }
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const w = mediaSize.width;
      const h = mediaSize.height;
      if (w <= 0 || h <= 0) return;

      context.save();

      // 0. Dual SQZ B full-height momentum background tone bands (drawn behind everything else)
      for (let i = 0; i < this.backgroundColumns.length; i += 1) {
        const span = this.backgroundColumns[i];
        const x1 = Math.max(0, span.x);
        const x2 = Math.min(w, span.x + span.width);
        if (x2 <= x1) continue;
        context.fillStyle = span.fillStyle;
        context.fillRect(x1, 0, x2 - x1, h);
      }

      // 1. Subtle 0-line boundary separating High (> 0) and Low (< 0)
      if (this.zeroLineY !== null && Number.isFinite(this.zeroLineY) && this.zeroLineY >= 0 && this.zeroLineY <= h) {
        context.strokeStyle = 'rgba(168, 162, 158, 0.28)';
        context.lineWidth = 1;
        context.setLineDash([4, 4]);
        context.beginPath();
        context.moveTo(0, this.zeroLineY);
        context.lineTo(w, this.zeroLineY);
        context.stroke();
      }

      // 2. Horizontal Swing High / Swing Low Market Structure lines
      for (let i = 0; i < this.lines.length; i += 1) {
        const line = this.lines[i];
        const xEnd = line.extendToRightEdge ? w : line.x2;
        if (xEnd < 0 || line.x1 > w || line.y < -4 || line.y > h + 4) continue;

        const drawStart = Math.max(0, line.x1);
        const drawEnd = Math.min(w, xEnd);
        if (drawEnd <= drawStart) continue;

        context.strokeStyle = line.color;
        context.lineWidth = line.lineWidth;
        context.setLineDash(line.dashPattern);
        context.beginPath();
        context.moveTo(drawStart, line.y);
        context.lineTo(drawEnd, line.y);
        context.stroke();

        if (line.label && line.extendToRightEdge && drawEnd - drawStart > 40) {
          context.font = '600 9px "JetBrains Mono", monospace';
          context.setLineDash([]);
          const textW = context.measureText(line.label).width;
          const labelX = Math.max(drawStart + 4, drawEnd - textW - 6);
          const labelY = line.y < 14 ? line.y + 11 : line.y - 4;
          context.fillStyle = line.color;
          context.fillText(line.label, labelX, labelY);
        }
      }

      context.setLineDash([]);
      context.restore();
    });
  }
}

class SqueezeTopRenderer implements IPrimitivePaneRenderer {
  private readonly dots: RenderedSqueezeDot[];
  private readonly zigZag: { points: RenderedSqzZigZagPoint[]; color: string; lineWidth: number } | null;
  private readonly markers: RenderedSqzMarker[];

  constructor(
    dots: RenderedSqueezeDot[],
    zigZag: { points: RenderedSqzZigZagPoint[]; color: string; lineWidth: number } | null,
    markers: RenderedSqzMarker[]
  ) {
    this.dots = dots;
    this.zigZag = zigZag;
    this.markers = markers;
  }

  draw(target: CanvasRenderingTarget2D): void {
    if (this.dots.length === 0 && !this.zigZag && this.markers.length === 0) return;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const w = mediaSize.width;
      const h = mediaSize.height;
      if (w <= 0 || h <= 0) return;

      context.save();

      // 1. ZigZag polyline connecting alternating High (> 0) and Low (< 0) pivots
      if (this.zigZag && this.zigZag.points.length >= 2) {
        const pts = this.zigZag.points;
        context.strokeStyle = this.zigZag.color;
        context.lineWidth = this.zigZag.lineWidth;
        context.setLineDash([]);
        context.beginPath();
        context.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i += 1) {
          context.lineTo(pts[i].x, pts[i].y);
        }
        context.stroke();

        context.font = '700 9px "JetBrains Mono", monospace';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        for (let i = 0; i < pts.length; i += 1) {
          const p = pts[i];
          if (p.x < -12 || p.x > w + 12) continue;

          // Vertex dot
          context.beginPath();
          context.arc(p.x, p.y, p.confirmed ? 2.6 : 2.1, 0, Math.PI * 2);
          context.fillStyle = p.color;
          context.fill();

          // Pivot structure tag (HH/LH above highs, HL/LL below lows)
          if (p.tag && p.x >= 10 && p.x <= w - 10) {
            const rawTagY = p.kind === 'swing-high' ? p.y - 10 : p.y + 10;
            const tagY = Math.max(7, Math.min(h - 14, rawTagY));
            context.fillStyle = p.confirmed ? p.color : hexToRgba(p.color, 0.75);
            context.fillText(p.tag, p.x, tagY);
          }
        }
      }

      // 2. Market Structure break badges (BOS / CHoCH / INIT)
      if (this.markers.length > 0) {
        context.font = '700 9px "JetBrains Mono", monospace';
        context.textBaseline = 'middle';
        context.textAlign = 'left';
        for (let i = 0; i < this.markers.length; i += 1) {
          const m = this.markers[i];
          if (m.x < -24 || m.x > w + 24 || m.y < -12 || m.y > h + 12) continue;

          const textW = context.measureText(m.label).width;
          const badgeW = textW + 8;
          const badgeH = 14;
          const badgeX = Math.max(2, Math.min(w - badgeW - 2, m.x - badgeW * 0.5));
          const rawY = m.isUp ? m.y - badgeH - 3 : m.y + 3;
          const badgeY = Math.max(2, Math.min(h - badgeH - 2, rawY));

          context.fillStyle = m.color;
          context.fillRect(badgeX, badgeY, badgeW, badgeH);
          context.fillStyle = m.textColor;
          context.fillText(m.label, badgeX + 4, badgeY + badgeH * 0.5);
        }
      }

      // 3. Baseline Squeeze ON/OFF/Neutral dots
      if (this.dots.length > 0) {
        const dotY = Math.max(6, h - 7);
        for (let i = 0; i < this.dots.length; i += 1) {
          const d = this.dots[i];
          if (d.x < -8 || d.x > w + 8) continue;
          context.beginPath();
          context.arc(d.x, dotY, d.radius, 0, Math.PI * 2);
          context.fillStyle = d.fillStyle;
          context.fill();
        }
      }

      context.restore();
    });
  }
}

class SqueezeBottomPaneView implements IPrimitivePaneView {
  private rendererImpl: SqueezeBottomRenderer | null = null;

  update(
    zeroLineY: number | null,
    backgroundColumns: RenderedSqzBackgroundSpan[],
    lines: RenderedSqzStructureLine[]
  ): void {
    this.rendererImpl =
      zeroLineY !== null || backgroundColumns.length > 0 || lines.length > 0
        ? new SqueezeBottomRenderer(zeroLineY, backgroundColumns, lines)
        : null;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.rendererImpl;
  }
}

class SqueezeTopPaneView implements IPrimitivePaneView {
  private rendererImpl: SqueezeTopRenderer | null = null;

  update(
    dots: RenderedSqueezeDot[],
    zigZag: { points: RenderedSqzZigZagPoint[]; color: string; lineWidth: number } | null,
    markers: RenderedSqzMarker[]
  ): void {
    this.rendererImpl =
      dots.length > 0 || zigZag !== null || markers.length > 0
        ? new SqueezeTopRenderer(dots, zigZag, markers)
        : null;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'top';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.rendererImpl;
  }
}

/**
 * Pure visible-range builder for Squeeze Momentum ZigZag, Market Structure, and Squeeze Dots.
 * Exported cleanly for deterministic unit verification.
 */
export function buildSqueezePanePrimitives(
  points: readonly DualPoint[],
  structure: SqzStructureResult | null,
  options: DualSqueezePrimitiveOptions,
  visibleFrom: number | null,
  visibleTo: number | null,
  resolveBarX: (index: number, time?: number) => number | null,
  priceToY: (price: number) => number | null,
  fallbackBarSpacing = 6
): SqueezePaneRenderData {
  const backgroundColumns: RenderedSqzBackgroundSpan[] = [];
  const dots: RenderedSqueezeDot[] = [];
  const structureLines: RenderedSqzStructureLine[] = [];
  const structureMarkers: RenderedSqzMarker[] = [];

  const n = points.length;
  const rawOffset = Number(options.barIndexOffset ?? 0);
  const barIndexOffset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
  // Local TRM engine indices are local to the TRM 350-bar window, while the
  // visible logical range belongs to the full chart series (up to 1000 bars).
  const localVisibleFrom = visibleFrom !== null && Number.isFinite(visibleFrom)
    ? visibleFrom - barIndexOffset
    : null;
  const localVisibleTo = visibleTo !== null && Number.isFinite(visibleTo)
    ? visibleTo - barIndexOffset
    : null;
  const bgEnabled = options.backgroundEnabled ?? true;
  if (n === 0 || (!options.fullEnabled && !bgEnabled)) {
    return {
      zeroLineY: null,
      backgroundColumns,
      dots,
      zigZag: null,
      structureLines,
      structureMarkers,
    };
  }

  const zeroLineY = options.fullEnabled ? priceToY(0) : null;
  const { start, end } = getVisibleIndexBounds(n, localVisibleFrom, localVisibleTo);

  // 0. Dual SQZ B background tone columns (coalesced across matching adjacent fills)
  if (bgEnabled && end >= start) {
    const slotW = Math.max(1, Number.isFinite(fallbackBarSpacing) && fallbackBarSpacing > 0 ? fallbackBarSpacing : 6);
    const halfW = slotW * 0.5;
    for (let i = start; i <= end; i += 1) {
      const bg = points[i].background;
      if (!bg || !bg.color || bg.opacity <= 0) continue;
      const x = resolveBarX(i, points[i].time);
      if (x === null || !Number.isFinite(x)) continue;
      const fillStyle = hexToRgba(bg.color, bg.opacity);
      const colLeft = x - halfW;
      const colRight = x + halfW;
      const prev = backgroundColumns[backgroundColumns.length - 1];
      if (prev && prev.fillStyle === fillStyle && colLeft <= prev.x + prev.width + 0.75) {
        prev.width = Math.max(prev.width, colRight - prev.x);
      } else {
        backgroundColumns.push({
          x: colLeft,
          width: colRight - colLeft,
          fillStyle,
        });
      }
    }
  }

  if (!options.fullEnabled) {
    return {
      zeroLineY,
      backgroundColumns,
      dots,
      zigZag: null,
      structureLines,
      structureMarkers,
    };
  }

  // 1. Baseline Squeeze ON/OFF/Neutral dots
  if (options.showSqueezeDots && end >= start) {
    const dotRadius = Math.max(1.5, Math.min(3.2, fallbackBarSpacing * 0.28));
    for (let i = start; i <= end; i += 1) {
      const pt = points[i];
      if (!pt.full) continue;
      const x = resolveBarX(i, pt.time);
      if (x === null || !Number.isFinite(x)) continue;
      dots.push({
        x,
        radius: dotRadius,
        fillStyle: getSqueezeDotColor(pt.full.squeeze, options.fullColors),
      });
    }
  }

  // 2. ZigZag connecting strictly High (> 0) and Low (< 0) pivots
  const zigZagWidth = Math.max(
    0.5,
    Math.min(6, Number(options.zigZagWidth ?? 1.8) || 1.8)
  );
  let zigZag: { points: RenderedSqzZigZagPoint[]; color: string; lineWidth: number } | null = null;
  if (options.showZigZag && structure && structure.zigZag.length >= 2) {
    const allZz = structure.zigZag;
    const firstIdx = localVisibleFrom !== null
      ? Math.max(0, lowerBoundSqzPivotIndex(allZz, Math.floor(localVisibleFrom)) - 1)
      : 0;
    const afterIdx = localVisibleTo !== null
      ? Math.min(allZz.length, lowerBoundSqzPivotIndex(allZz, Math.ceil(localVisibleTo) + 1) + 1)
      : allZz.length;

    const zzPts: RenderedSqzZigZagPoint[] = [];
    for (let i = firstIdx; i < afterIdx; i += 1) {
      const p = allZz[i];
      // Enforce strict invariant: High strictly > 0, Low strictly < 0
      if (p.kind === 'swing-high' && p.price <= 0) continue;
      if (p.kind === 'swing-low' && p.price >= 0) continue;
      const x = resolveBarX(p.pivotIndex, p.pivotTime);
      const y = priceToY(p.price);
      if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      zzPts.push({
        x,
        y,
        kind: p.kind,
        tag: p.tag,
        confirmed: p.confirmed,
        color: p.kind === 'swing-high' ? options.fullColors.swingHigh : options.fullColors.swingLow,
      });
    }
    if (zzPts.length >= 2) {
      zigZag = { points: zzPts, color: options.fullColors.zigZag, lineWidth: zigZagWidth };
    }
  }

  // 3. Market Structure horizontal Swing lines & BOS / CHoCH / INIT break badges
  if (options.showMarketStructure && structure) {
    const vFrom = localVisibleFrom !== null ? localVisibleFrom - 1 : Number.NEGATIVE_INFINITY;
    const vTo = localVisibleTo !== null ? localVisibleTo + 1 : Number.POSITIVE_INFINITY;

    for (let i = 0; i < structure.structureLines.length; i += 1) {
      const line = structure.structureLines[i];
      const lineEndIdx = line.endIndex ?? Number.POSITIVE_INFINITY;
      if (lineEndIdx < vFrom || line.startIndex > vTo) continue;

      const y = priceToY(line.price);
      if (y === null || !Number.isFinite(y)) continue;
      const x1 = resolveBarX(line.startIndex, line.startTime);
      if (x1 === null || !Number.isFinite(x1)) continue;

      const isClosed = line.endIndex !== null && line.endTime !== null;
      const isBroken = line.endReason === 'broken';
      let x2 = x1;
      let extendToRightEdge = false;
      if (isClosed) {
        const resolvedX2 = resolveBarX(line.endIndex!, line.endTime!);
        if (resolvedX2 === null || !Number.isFinite(resolvedX2)) continue;
        x2 = resolvedX2;
      } else {
        extendToRightEdge = true;
      }

      const baseColor =
        line.kind === 'swing-high' ? options.fullColors.swingHigh : options.fullColors.swingLow;

      structureLines.push({
        y,
        x1,
        x2,
        extendToRightEdge,
        color: isClosed ? hexToRgba(baseColor, isBroken ? 0.55 : 0.25) : baseColor,
        dashPattern: isClosed ? [3, 3] : line.kind === 'swing-high' ? [] : [6, 4],
        lineWidth: isClosed ? 1 : 1.4,
        label: !isClosed ? (line.kind === 'swing-high' ? 'Swing High' : 'Swing Low') : '',
      });
    }

    for (let i = 0; i < structure.structureEvents.length; i += 1) {
      const ev = structure.structureEvents[i];
      if (ev.index < vFrom || ev.index > vTo) continue;
      const x = resolveBarX(ev.index, ev.time);
      const y = priceToY(ev.level);
      if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      const isUp = ev.direction === 'bullish';
      const shortKind = ev.kind === 'INITIAL_BREAK' ? 'INIT' : ev.kind;
      structureMarkers.push({
        x,
        y,
        color: isUp ? '#22C58B' : '#E5484D',
        textColor: '#0B0B0D',
        label: `${isUp ? '▲' : '▼'} ${shortKind}`,
        isUp,
      });
    }
  }

  return {
    zeroLineY,
    backgroundColumns,
    dots,
    zigZag,
    structureLines,
    structureMarkers,
  };
}

export class DualSqueezePanePrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly bottomView = new SqueezeBottomPaneView();
  private readonly topView = new SqueezeTopPaneView();
  private readonly views: readonly IPrimitivePaneView[] = [this.bottomView, this.topView];
  private points: DualPoint[] = [];
  private structure: SqzStructureResult | null = null;
  private options: DualSqueezePrimitiveOptions | null = null;

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
    this.updateAllViews();
  }

  detached(): void {
    this.attachedParam = null;
  }

  setData(
    points: DualPoint[],
    structure: SqzStructureResult | null,
    options: DualSqueezePrimitiveOptions
  ): void {
    this.points = points;
    this.structure = structure;
    this.options = options;
    this.updateAllViews();
    this.attachedParam?.requestUpdate();
  }

  clearData(): void {
    this.points = [];
    this.structure = null;
    this.options = null;
    this.bottomView.update(null, [], []);
    this.topView.update([], null, []);
    this.attachedParam?.requestUpdate();
  }

  updateAllViews(): void {
    if (!this.attachedParam || !this.options || this.points.length === 0) {
      this.bottomView.update(null, [], []);
      this.topView.update([], null, []);
      return;
    }

    const { chart, series } = this.attachedParam;
    const timeScale = chart.timeScale();
    const visibleRange = timeScale.getVisibleLogicalRange();
    const barSpacing = Number(timeScale.options().barSpacing) || 6;

    const data = buildSqueezePanePrimitives(
      this.points,
      this.structure,
      this.options,
      visibleRange ? visibleRange.from : null,
      visibleRange ? visibleRange.to : null,
      (index, time) => {
        if (typeof time === 'number' && Number.isFinite(time)) {
          const byTime = timeScale.timeToCoordinate(time as unknown as Time);
          if (byTime !== null && Number.isFinite(byTime)) return byTime;
        }
        const offset = Math.max(0, Math.trunc(Number(this.options?.barIndexOffset ?? 0) || 0));
        return timeScale.logicalToCoordinate((index + offset) as Logical);
      },
      (price) => series.priceToCoordinate(price),
      barSpacing
    );

    this.bottomView.update(data.zeroLineY, data.backgroundColumns, data.structureLines);
    this.topView.update(data.dots, data.zigZag, data.structureMarkers);
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views;
  }
}
