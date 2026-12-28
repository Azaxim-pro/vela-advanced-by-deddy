import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type { VwapPoint } from '../indicators/types';

export interface VwapBandsFillOptions {
  showFill: boolean;
  showBand1: boolean;
  showBand2: boolean;
  showBand3: boolean;
  band1Color: string;
  band2Color: string;
  band3Color: string;
  /** base ribbon alpha for the innermost band; outer ribbons scale down. */
  fillOpacity?: number;
}

function hexToRgbTriplet(hex: string, fallback: string): string {
  const cleaned = hex.trim();
  const match = /^#([0-9a-fA-F]{6})$/.exec(cleaned);
  if (!match) return fallback;
  const num = parseInt(match[1], 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `${r}, ${g}, ${b}`;
}

interface CoordSample {
  x: number;
  u1: number;
  l1: number;
  u2: number;
  l2: number;
  u3: number;
  l3: number;
}

class VwapBandsRenderer implements IPrimitivePaneRenderer {
  constructor(
    private readonly attached: SeriesAttachedParameter<Time, SeriesType>,
    private readonly points: readonly VwapPoint[],
    private readonly options: VwapBandsFillOptions
  ) {}

  draw(target: CanvasRenderingTarget2D): void {
    if (!this.options.showFill || this.points.length < 2) return;
    if (!this.options.showBand1 && !this.options.showBand2 && !this.options.showBand3) return;

    const { chart, series } = this.attached;
    const timeScale = chart.timeScale();
    const visibleRange = timeScale.getVisibleLogicalRange();
    if (!visibleRange) return;

    const rgb1 = hexToRgbTriplet(this.options.band1Color, '0, 230, 178');
    const rgb2 = hexToRgbTriplet(this.options.band2Color, '138, 247, 225');
    const rgb3 = hexToRgbTriplet(this.options.band3Color, '255, 82, 122');
    // adjustable ribbon opacity — inner band uses the configured alpha,
    // outer ribbons stay slightly softer so the gradient hierarchy is preserved.
    const alphaRaw = Number(this.options.fillOpacity ?? 0.10);
    const alpha1 = Number.isFinite(alphaRaw) ? Math.max(0, Math.min(0.5, alphaRaw)) : 0.10;
    if (alpha1 <= 0) return;
    const alphaOuter = Math.max(0.01, alpha1 * 0.82);

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const width = mediaSize.width;
      const height = mediaSize.height;
      if (width <= 0 || height <= 0) return;

      context.save();
      context.beginPath();
      context.rect(0, 0, width, height);
      context.clip();

      const fillRibbon = (
        segment: readonly CoordSample[],
        getTop: (s: CoordSample) => number,
        getBottom: (s: CoordSample) => number,
        fillStyle: string
      ) => {
        if (segment.length < 2) return;
        context.beginPath();
        context.moveTo(segment[0].x, getTop(segment[0]));
        for (let i = 1; i < segment.length; i += 1) {
          context.lineTo(segment[i].x, getTop(segment[i]));
        }
        for (let i = segment.length - 1; i >= 0; i -= 1) {
          context.lineTo(segment[i].x, getBottom(segment[i]));
        }
        context.closePath();
        context.fillStyle = fillStyle;
        context.fill();
      };

      const renderSegment = (segment: readonly CoordSample[]) => {
        if (segment.length < 2) return;
        // Subtle translucent TradingView-style band shading without obscuring candles or grid.
        if (this.options.showBand1) {
          fillRibbon(segment, (s) => s.u1, (s) => s.l1, `rgba(${rgb1}, ${alpha1.toFixed(3)})`);
        }
        if (this.options.showBand2) {
          if (this.options.showBand1) {
            fillRibbon(segment, (s) => s.u2, (s) => s.u1, `rgba(${rgb2}, ${alphaOuter.toFixed(3)})`);
            fillRibbon(segment, (s) => s.l1, (s) => s.l2, `rgba(${rgb2}, ${alphaOuter.toFixed(3)})`);
          } else {
            fillRibbon(segment, (s) => s.u2, (s) => s.l2, `rgba(${rgb2}, ${alpha1.toFixed(3)})`);
          }
        }
        if (this.options.showBand3) {
          if (this.options.showBand2) {
            fillRibbon(segment, (s) => s.u3, (s) => s.u2, `rgba(${rgb3}, ${alphaOuter.toFixed(3)})`);
            fillRibbon(segment, (s) => s.l2, (s) => s.l3, `rgba(${rgb3}, ${alphaOuter.toFixed(3)})`);
          } else if (this.options.showBand1) {
            fillRibbon(segment, (s) => s.u3, (s) => s.u1, `rgba(${rgb3}, ${alphaOuter.toFixed(3)})`);
            fillRibbon(segment, (s) => s.l1, (s) => s.l3, `rgba(${rgb3}, ${alphaOuter.toFixed(3)})`);
          } else {
            fillRibbon(segment, (s) => s.u3, (s) => s.l3, `rgba(${rgb3}, ${alpha1.toFixed(3)})`);
          }
        }
      };

      let currentSessionId: number | null = null;
      let currentSegment: CoordSample[] = [];

      for (let i = 0; i < this.points.length; i += 1) {
        const pt = this.points[i];
        const x = timeScale.timeToCoordinate(pt.time);
        if (x === null || x < -120 || x > width + 120) {
          if (x !== null && x > width + 120 && currentSegment.length > 0) {
            // Include one trailing offscreen vertex so ribbon stays flush to right edge.
            const u1 = series.priceToCoordinate(pt.upper1);
            const l1 = series.priceToCoordinate(pt.lower1);
            const u2 = series.priceToCoordinate(pt.upper2);
            const l2 = series.priceToCoordinate(pt.lower2);
            const u3 = series.priceToCoordinate(pt.upper3);
            const l3 = series.priceToCoordinate(pt.lower3);
            if (
              u1 !== null &&
              l1 !== null &&
              u2 !== null &&
              l2 !== null &&
              u3 !== null &&
              l3 !== null &&
              pt.sessionId === currentSessionId
            ) {
              currentSegment.push({ x, u1, l1, u2, l2, u3, l3 });
            }
            break;
          }
          continue;
        }

        const u1 = series.priceToCoordinate(pt.upper1);
        const l1 = series.priceToCoordinate(pt.lower1);
        const u2 = series.priceToCoordinate(pt.upper2);
        const l2 = series.priceToCoordinate(pt.lower2);
        const u3 = series.priceToCoordinate(pt.upper3);
        const l3 = series.priceToCoordinate(pt.lower3);
        if (
          u1 === null ||
          l1 === null ||
          u2 === null ||
          l2 === null ||
          u3 === null ||
          l3 === null
        ) {
          continue;
        }

        if (currentSessionId !== null && pt.sessionId !== currentSessionId) {
          renderSegment(currentSegment);
          currentSegment = [];
        }
        currentSessionId = pt.sessionId;
        currentSegment.push({ x, u1, l1, u2, l2, u3, l3 });
      }

      renderSegment(currentSegment);
      context.restore();
    });
  }
}

class VwapBandsPaneView implements IPrimitivePaneView {
  private rendererImpl: VwapBandsRenderer | null = null;

  update(
    attached: SeriesAttachedParameter<Time, SeriesType> | null,
    points: readonly VwapPoint[],
    options: VwapBandsFillOptions
  ): void {
    this.rendererImpl =
      attached && options.showFill && points.length >= 2
        ? new VwapBandsRenderer(attached, points, options)
        : null;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.rendererImpl;
  }
}

/** Lightweight canvas primitive for session-isolated translucent VWAP standard-deviation band fills. */
export class VwapBandsPrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly paneView = new VwapBandsPaneView();
  private points: readonly VwapPoint[] = [];
  private options: VwapBandsFillOptions = {
    showFill: false,
    showBand1: true,
    showBand2: true,
    showBand3: true,
    band1Color: '#4CAF50',
    band2Color: '#9E9D24',
    band3Color: '#26A69A',
    fillOpacity: 0.055,
  };

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
    this.updateAllViews();
  }

  detached(): void {
    this.attachedParam = null;
    this.paneView.update(null, [], this.options);
  }

  setData(points: readonly VwapPoint[], options: VwapBandsFillOptions): void {
    this.points = points;
    this.options = options;
    this.updateAllViews();
    this.attachedParam?.requestUpdate();
  }

  clearData(): void {
    this.points = [];
    this.updateAllViews();
    this.attachedParam?.requestUpdate();
  }

  updateAllViews(): void {
    this.paneView.update(this.attachedParam, this.points, this.options);
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }
}
