import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';

/** Satu titik pita: garis atas + garis bawah + warna isi untuk segmen tersebut. */
export interface BandFillPoint {
  time: UTCTimestamp;
  upper: number;
  lower: number;
  color: string;
}

export interface BandFillOptions {
  enabled: boolean;
  /** Alpha isi zona 0..0.6. */
  fillOpacity: number;
}

function clampAlpha(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0.1;
  return Math.max(0, Math.min(0.6, num));
}

class BandFillRenderer implements IPrimitivePaneRenderer {
  constructor(
    private readonly attached: SeriesAttachedParameter<Time, SeriesType>,
    private readonly points: readonly BandFillPoint[],
    private readonly options: BandFillOptions
  ) {}

  draw(target: CanvasRenderingTarget2D): void {
    if (!this.options.enabled || this.points.length < 2) return;
    const alpha = clampAlpha(this.options.fillOpacity);
    if (alpha <= 0) return;

    const { chart, series } = this.attached;
    const timeScale = chart.timeScale();
    const visibleRange = timeScale.getVisibleLogicalRange();
    if (!visibleRange) return;

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const width = mediaSize.width;
      const height = mediaSize.height;
      if (width <= 0 || height <= 0) return;

      context.save();
      context.beginPath();
      context.rect(0, 0, width, height);
      context.clip();

      // Isi per-quad antar dua titik berurutan: aman untuk garis dengan waktu
      // berbeda (Ichimoku senkou bergeser ke masa depan) dan tanpa jahitan
      // menumpuk pada alpha rendah.
      for (let i = 0; i < this.points.length - 1; i += 1) {
        const a = this.points[i];
        const b = this.points[i + 1];
        const x1 = timeScale.timeToCoordinate(a.time);
        const x2 = timeScale.timeToCoordinate(b.time);
        if (x1 === null || x2 === null) continue;
        if (x2 < -4 || x1 > width + 4) continue;
        const u1 = series.priceToCoordinate(a.upper);
        const l1 = series.priceToCoordinate(a.lower);
        const u2 = series.priceToCoordinate(b.upper);
        const l2 = series.priceToCoordinate(b.lower);
        if (u1 === null || l1 === null || u2 === null || l2 === null) continue;
        if (Math.min(u1, u2, l1, l2) > height + 40) continue;
        if (Math.max(u1, u2, l1, l2) < -40) continue;

        context.beginPath();
        context.moveTo(x1, u1);
        context.lineTo(x2, u2);
        context.lineTo(x2, l2);
        context.lineTo(x1, l1);
        context.closePath();
        context.fillStyle = a.color;
        context.globalAlpha = alpha;
        context.fill();
        context.globalAlpha = 1;
      }
      context.restore();
    });
  }
}

class BandFillPaneView implements IPrimitivePaneView {
  private rendererImpl: BandFillRenderer | null = null;

  update(
    attached: SeriesAttachedParameter<Time, SeriesType> | null,
    points: readonly BandFillPoint[],
    options: BandFillOptions
  ): void {
    this.rendererImpl =
      attached && options.enabled && options.fillOpacity > 0 && points.length >= 2
        ? new BandFillRenderer(attached, points, options)
        : null;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.rendererImpl;
  }
}

/**
 * Primitive canvas generik untuk mengisi (fill) area di antara dua garis
 * indikator overlay — dipakai BB, Envelope, Donchian, Keltner, Regression
 * Channel, dan awan Ichimoku.
 */
export class BandFillPrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly paneView = new BandFillPaneView();
  private points: readonly BandFillPoint[] = [];
  private options: BandFillOptions = { enabled: false, fillOpacity: 0.1 };

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
    this.updateAllViews();
  }

  detached(): void {
    this.attachedParam = null;
    this.paneView.update(null, [], this.options);
  }

  setData(points: readonly BandFillPoint[], options: BandFillOptions): void {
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
