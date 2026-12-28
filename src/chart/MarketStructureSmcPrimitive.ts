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
import type { IndicatorResult as MarketStructureSmcOutput } from '../indicators/marketStructureSmc';
import { expandZoneVisualRange } from './marketStructureRenderMath';

export interface SmcPrimitiveOptions {
  visualPadding?: number;
  showStructureLevels?: boolean;
  showOrderBlocks?: boolean;
  showBreakerBlocks?: boolean;
  showSupplyDemand?: boolean;
  showFvg?: boolean;
  showLiquidityLevels?: boolean;
  /** Original chart logical index of result index 0 (SMC engine calculates only the last 350 bars). */
  barIndexOffset?: number;
  bullishObBaseColor?: string;
  bearishObBaseColor?: string;
  bullishBreakerBaseColor?: string;
  bearishBreakerBaseColor?: string;
  demandBaseColor?: string;
  supplyBaseColor?: string;
  bullishFvgBaseColor?: string;
  bearishFvgBaseColor?: string;
  bullishObStrength?: number;
  bearishObStrength?: number;
  bullishBbStrength?: number;
  bearishBbStrength?: number;
  demandStrength?: number;
  supplyStrength?: number;
  bullishFvgStrength?: number;
  bearishFvgStrength?: number;
  structureHighBaseColor?: string;
  structureLowBaseColor?: string;
  swingHighStrength?: number;
  swingLowStrength?: number;
  liquidityHighBaseColor?: string;
  liquidityLowBaseColor?: string;
  liquidityHighStrength?: number;
  liquidityLowStrength?: number;
  zoneFillTransparency?: number;
  zoneBorderTransparency?: number;
  structureLineTransparency?: number;
  liquidityLineTransparency?: number;
  structureLineWidth?: number;
  liquidityLineWidth?: number;
  zoneBorderWidth?: number;
  retainedStructureLines?: number;
}

interface RenderedLine {
  y: number;
  x1: number;
  x2: number;
  extendToRightEdge: boolean;
  color: string;
  dashPattern: number[];
  lineWidth: number;
}

interface RenderedZone {
  x1: number;
  x2: number;
  extendToRightEdge: boolean;
  yTop: number;
  yBottom: number;
  fillColor: string;
  borderColor: string;
  lineWidth: number;
  dashPattern: number[];
}

interface SmcRenderData {
  lines: RenderedLine[];
  zones: RenderedZone[];
}

const hexRgbPrefixCache = new Map<string, string>();

function hexToRgba(hex: string, alpha: number): string {
  let prefix = hexRgbPrefixCache.get(hex);
  if (prefix === undefined) {
    const clean = hex.trim().replace('#', '');
    if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      prefix = Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? `rgba(${r}, ${g}, ${b}, ` : '';
    } else if (clean.length === 3) {
      const r = parseInt(clean[0] + clean[0], 16);
      const g = parseInt(clean[1] + clean[1], 16);
      const b = parseInt(clean[2] + clean[2], 16);
      prefix = Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? `rgba(${r}, ${g}, ${b}, ` : '';
    } else {
      prefix = '';
    }
    if (hexRgbPrefixCache.size < 128) {
      hexRgbPrefixCache.set(hex, prefix);
    }
  }
  return prefix ? `${prefix}${alpha})` : hex;
}

/** Parse hex 6-digit menjadi kanal RGB; null bila format tidak valid. */
function hexToRgbChannels(hex: string): { r: number; g: number; b: number } | null {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

/** Matches Pine v17.2: bounded chroma intensity around neutral RGB 127.5. */
function adjustColorIntensity(hex: string, strength = 100): string {
  const rgb = hexToRgbChannels(hex);
  if (!rgb) return hex;
  const factor = Math.max(70, Math.min(130, Number.isFinite(strength) ? strength : 100)) / 100;
  const pivot = 127.5;
  const channel = (value: number) => Math.max(0, Math.min(255, Math.round(pivot + (value - pivot) * factor)));
  return `#${[channel(rgb.r), channel(rgb.g), channel(rgb.b)].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

class SmcPaneRenderer implements IPrimitivePaneRenderer {
  private data: SmcRenderData;

  constructor(data: SmcRenderData) {
    this.data = data;
  }

  draw(target: CanvasRenderingTarget2D): void {
    const { lines, zones } = this.data;
    if (lines.length === 0 && zones.length === 0) return;

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const w = mediaSize.width;
      const h = mediaSize.height;
      if (w <= 0 || h <= 0) return;

      context.save();

      // 1. Draw Zones (Order Blocks, Breaker Blocks, Supply & Demand)
      for (const z of zones) {
        const xEnd = z.extendToRightEdge ? w : z.x2;
        if (xEnd < 0 || z.x1 > w || z.yBottom < 0 || z.yTop > h) continue;

        const left = Math.max(0, z.x1);
        const right = Math.min(w, xEnd);
        const width = right - left;
        if (width < 2) continue;

        const top = Math.min(z.yTop, z.yBottom);
        const height = Math.max(3, Math.abs(z.yBottom - z.yTop));

        context.fillStyle = z.fillColor;
        context.fillRect(left, top, width, height);

        context.strokeStyle = z.borderColor;
        context.lineWidth = z.lineWidth;
        context.setLineDash(z.dashPattern);
        context.strokeRect(left, top, width, height);
        context.setLineDash([]);
      }

      // 2. Draw Structure Lines (Swing High / Swing Low)
      for (const l of lines) {
        if (l.y < -10 || l.y > h + 10) continue;
        const xEndRaw = l.extendToRightEdge ? w : l.x2;
        if (xEndRaw < 0 || l.x1 > w) continue;

        const xStart = Math.max(0, l.x1);
        const xEnd = Math.min(w, xEndRaw);
        if (xEnd <= xStart) continue;

        context.strokeStyle = l.color;
        context.lineWidth = l.lineWidth;
        context.setLineDash(l.dashPattern);

        context.beginPath();
        context.moveTo(xStart, l.y);
        context.lineTo(xEnd, l.y);
        context.stroke();
        context.setLineDash([]);
      }

      context.restore();
    });
  }
}

class SmcPaneView implements IPrimitivePaneView {
  private rendererImpl: SmcPaneRenderer | null = null;

  update(data: SmcRenderData): void {
    const hasData = data.lines.length > 0 || data.zones.length > 0;
    this.rendererImpl = hasData ? new SmcPaneRenderer(data) : null;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'normal';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.rendererImpl;
  }
}

export class MarketStructureSmcPrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private paneView = new SmcPaneView();
  private result: MarketStructureSmcOutput | null = null;
  private options: SmcPrimitiveOptions = {};

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
    this.updateAllViews();
  }

  detached(): void {
    this.attachedParam = null;
  }

  setData(result: MarketStructureSmcOutput | null, options: SmcPrimitiveOptions = {}): void {
    this.result = result;
    this.options = options;
    this.updateAllViews();
    this.attachedParam?.requestUpdate();
  }

  updateAllViews(): void {
    if (!this.attachedParam || !this.result) {
      this.paneView.update({ lines: [], zones: [] });
      return;
    }

    const { chart, series } = this.attachedParam;
    const timeScale = chart.timeScale();
    const visibleRange = timeScale.getVisibleLogicalRange();
    const opts = this.options;
    const barIndexOffset = Math.max(0, Math.trunc(Number(opts.barIndexOffset ?? 0) || 0));
    // Engine indices are relative to the 350-bar SMC window; chart logical indices
    // are relative to the full price history. Translate visible ranges before culling.
    const visibleFrom = visibleRange ? visibleRange.from - barIndexOffset - 1 : Number.NEGATIVE_INFINITY;
    const visibleTo = visibleRange ? visibleRange.to - barIndexOffset + 1 : Number.POSITIVE_INFINITY;
    const isOutsideVisibleRange = (startIndex: number, endIndex: number): boolean =>
      endIndex < visibleFrom || startIndex > visibleTo;

    const resolveBarX = (barIndex: number | null | undefined, barTime?: number | null): number | null => {
      if (barTime !== null && barTime !== undefined) {
        const byTime = timeScale.timeToCoordinate(barTime as unknown as Time);
        if (byTime !== null && Number.isFinite(byTime)) return byTime;
      }
      if (typeof barIndex === 'number' && Number.isFinite(barIndex)) {
        const byLogical = timeScale.logicalToCoordinate((barIndex + barIndexOffset) as Logical);
        if (byLogical !== null && Number.isFinite(byLogical)) return byLogical;
      }
      return null;
    };

    const showLines = opts.showStructureLevels ?? true;
    const showOb = opts.showOrderBlocks ?? true;
    const showBreakers = opts.showBreakerBlocks ?? true;
    const showSd = opts.showSupplyDemand ?? true;
    const showFvg = opts.showFvg ?? true;
    const showLiquidity = opts.showLiquidityLevels ?? true;

    const colBullOb = adjustColorIntensity(opts.bullishObBaseColor ?? '#1E88A8', Number(opts.bullishObStrength ?? 100));
    const colBearOb = adjustColorIntensity(opts.bearishObBaseColor ?? '#B03A6E', Number(opts.bearishObStrength ?? 100));
    const colBullBrk = adjustColorIntensity(opts.bullishBreakerBaseColor ?? '#3A5FB0', Number(opts.bullishBbStrength ?? 100));
    const colBearBrk = adjustColorIntensity(opts.bearishBreakerBaseColor ?? '#B8782E', Number(opts.bearishBbStrength ?? 100));
    const colDemand = adjustColorIntensity(opts.demandBaseColor ?? '#1FA38F', Number(opts.demandStrength ?? 100));
    const colSupply = adjustColorIntensity(opts.supplyBaseColor ?? '#7B4FB5', Number(opts.supplyStrength ?? 100));
    const colBullFvg = adjustColorIntensity(opts.bullishFvgBaseColor ?? '#3A8FBF', Number(opts.bullishFvgStrength ?? 100));
    const colBearFvg = adjustColorIntensity(opts.bearishFvgBaseColor ?? '#B5506A', Number(opts.bearishFvgStrength ?? 100));
    const colSwingHigh = adjustColorIntensity(opts.structureHighBaseColor ?? '#A03C8C', Number(opts.swingHighStrength ?? 100));
    const colSwingLow = adjustColorIntensity(opts.structureLowBaseColor ?? '#2AA89C', Number(opts.swingLowStrength ?? 100));
    const colLiquidityHigh = adjustColorIntensity(opts.liquidityHighBaseColor ?? '#B8963F', Number(opts.liquidityHighStrength ?? 100));
    const colLiquidityLow = adjustColorIntensity(opts.liquidityLowBaseColor ?? '#2FA88C', Number(opts.liquidityLowStrength ?? 100));

    const structureLineWidth = Math.max(1, Math.min(3, Number(opts.structureLineWidth ?? 1) || 1));
    const liquidityLineWidth = Math.max(1, Math.min(4, Number(opts.liquidityLineWidth ?? 2) || 2));
    const zoneBorderWidth = Math.max(1, Math.min(4, Number(opts.zoneBorderWidth ?? 1) || 1));
    const zoneFillTransparency = Math.max(0, Math.min(85, Number(opts.zoneFillTransparency ?? 80)));
    const zoneBorderTransparency = Math.max(0, Math.min(85, Number(opts.zoneBorderTransparency ?? 58)));
    const structureLineTransparency = Math.max(0, Math.min(85, Number(opts.structureLineTransparency ?? 40)));
    const liquidityLineTransparency = Math.max(0, Math.min(85, Number(opts.liquidityLineTransparency ?? 45)));
    const zoneFillBase = Math.max(0.02, Math.min(1, 1 - zoneFillTransparency / 100));

    const renderedLines: RenderedLine[] = [];
    const renderedZones: RenderedZone[] = [];

    // 1. Structure Lines
    if (showLines) {
      for (const line of this.result.structureLines) {
        if (isOutsideVisibleRange(line.startIndex, line.endIndex ?? Number.POSITIVE_INFINITY)) continue;
        const y = series.priceToCoordinate(line.price);
        if (y === null || !Number.isFinite(y)) continue;

        const x1 = resolveBarX(line.startIndex, line.startTime);
        if (x1 === null) continue;

        const isClosed = line.endIndex !== null && line.endTime !== null;
        let x2 = x1;
        let extendToRightEdge = false;

        if (isClosed) {
          const x2Resolved = resolveBarX(line.endIndex, line.endTime);
          if (x2Resolved === null) continue;
          x2 = x2Resolved;
        } else {
          extendToRightEdge = true;
        }

        const baseColor = line.kind === 'swing-high' ? colSwingHigh : colSwingLow;
        const dashPattern: number[] = [];

        renderedLines.push({
          y,
          x1,
          x2,
          extendToRightEdge,
          color: hexToRgba(baseColor, 1 - structureLineTransparency / 100),
          dashPattern,
          lineWidth: structureLineWidth,
        });
      }
    }

    // Active EQH/EQL liquidity pools. Pine v17.2 draws only the active level;
    // it disappears on sweep, breakout-through, or pool expiry.
    if (showLiquidity) {
      for (const level of this.result.liquidityLevels ?? []) {
        if (isOutsideVisibleRange(level.createdIndex, Number.POSITIVE_INFINITY)) continue;
        const y = series.priceToCoordinate(level.price);
        const x1 = resolveBarX(level.createdIndex, level.createdTime);
        if (x1 === null || y === null || !Number.isFinite(y)) continue;
        const isHigh = level.kind === 'equal-high';
        renderedLines.push({
          y,
          x1,
          x2: x1,
          extendToRightEdge: true,
          color: hexToRgba(isHigh ? colLiquidityHigh : colLiquidityLow, 1 - liquidityLineTransparency / 100),
          dashPattern: [4, 3],
          lineWidth: liquidityLineWidth,
        });
      }
    }

    // 2. Zones
    const maxZoneAge = this.result.config?.maxZoneAge ?? 349;
    for (const zone of this.result.zones) {
      if (zone.kind === 'order-block' && !showOb) continue;
      if (zone.kind === 'breaker-block' && !showBreakers) continue;
      if ((zone.kind === 'demand' || zone.kind === 'supply') && !showSd) continue;
      if (zone.kind === 'fair-value-gap' && !showFvg) continue;
      if (zone.status === 'invalidated') continue;
      const visualEndIndex = zone.status === 'expired'
        ? zone.createdAt + maxZoneAge + 1
        : Number.POSITIVE_INFINITY;
      if (isOutsideVisibleRange(zone.createdAt, visualEndIndex)) continue;

      // Display padding never changes the authoritative raw price bounds.
      const visualPadding = Math.max(0, Math.min(1, Number(opts.visualPadding ?? this.result.config?.visualPadding ?? 0.40)));
      const visualRange = expandZoneVisualRange(zone.low, zone.high, visualPadding);
      if (!visualRange) continue;

      const visualHigh = visualRange.high;
      const visualLow = visualRange.low;
      const yTop = series.priceToCoordinate(visualHigh);
      const yBottom = series.priceToCoordinate(visualLow);
      if (yTop === null || yBottom === null || !Number.isFinite(yTop) || !Number.isFinite(yBottom)) {
        continue;
      }

      const x1 = resolveBarX(zone.createdAt, zone.createdTime);
      if (x1 === null) continue;

      let x2 = x1;
      let extendToRightEdge = true;
      if (zone.status === 'expired') {
        const expIdx = visualEndIndex;
        const xExp = resolveBarX(expIdx, null);
        if (xExp === null) continue;
        x2 = xExp;
        extendToRightEdge = false;
      }

      let baseColor: string;
      let dashPattern: number[] = [];

      if (zone.kind === 'order-block') {
        baseColor = zone.direction === 'bullish' ? colBullOb : colBearOb;
        dashPattern = [];
      } else if (zone.kind === 'breaker-block') {
        baseColor = zone.direction === 'bullish' ? colBullBrk : colBearBrk;
        dashPattern = [5, 3];
      } else if (zone.kind === 'demand') {
        baseColor = colDemand;
        dashPattern = [2, 2];
      } else if (zone.kind === 'supply') {
        baseColor = colSupply;
        dashPattern = [2, 2];
      } else {
        baseColor = zone.direction === 'bullish' ? colBullFvg : colBearFvg;
        dashPattern = [2, 2];
      }

      // Indicator-specific strength remains analytical metadata; Pine v17.2
      // styling is category color + bounded intensity + fixed user transparency.
      const fillAlpha = zoneFillBase;
      const borderAlpha = 1 - zoneBorderTransparency / 100;
      const lineWidth = zoneBorderWidth;

      const isExpired = zone.status === 'expired';
      const isMitigated = zone.status === 'mitigated';
      const isTouched = zone.status === 'touched';
      const statusTag = isExpired
        ? ' (Expired)'
        : isMitigated
          ? ' (Mitigated)'
          : isTouched
            ? ' (Retested)'
            : '';
      void statusTag;

      renderedZones.push({
        x1,
        x2,
        extendToRightEdge,
        yTop,
        yBottom,
        fillColor: hexToRgba(baseColor, fillAlpha),
        borderColor: hexToRgba(baseColor, borderAlpha),
        lineWidth,
        dashPattern,
      });
    }

    this.paneView.update({
      lines: renderedLines,
      zones: renderedZones,
    });
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }
}
