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
import type { MomentumTone, TrmArrayValue } from '../indicators/Dual_SQZ_Full_and_Background';

export interface TrmArrayPoint extends TrmArrayValue {
  time: UTCTimestamp;
  tone: MomentumTone;
}

export interface TrmArrayOptions {
  enabled: boolean;
  opacity: number;
  showHighlights: boolean;
  highlightColor: string;
  highlightOpacity: number;
  showGlow: boolean;
  colors: Record<MomentumTone, string>;
}

const DEFAULT_COLORS: Record<MomentumTone, string> = {
  BULL_STRONG: '#00E6B2',
  BULL_WEAK: '#8AF7E1',
  BEAR_STRONG: '#FF527A',
  BEAR_RECOVERY: '#FFB86B',
  NEUTRAL: '#A9BCE0',
};

function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function safeHex(value: string, fallback: string): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

class TrmArrayRenderer implements IPrimitivePaneRenderer {
  constructor(
    private readonly attached: SeriesAttachedParameter<Time, SeriesType>,
    private readonly points: readonly TrmArrayPoint[],
    private readonly options: TrmArrayOptions
  ) {}

  draw(target: CanvasRenderingTarget2D): void {
    if (!this.options.enabled || this.points.length < 2) return;
    const { chart, series } = this.attached;
    const timeScale = chart.timeScale();
    if (!timeScale.getVisibleLogicalRange()) return;

    const opacity = clamp(this.options.opacity, 0, 0.9, 0.68);
    const highlightOpacity = clamp(this.options.highlightOpacity, 0, 0.9, 0.48);
    if (opacity <= 0) return;

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const width = mediaSize.width;
      const height = mediaSize.height;
      if (width <= 0 || height <= 0) return;

      context.save();
      context.beginPath();
      context.rect(0, 0, width, height);
      context.clip();

      type Sample = { x: number; base: number; layer1: number; layer2: number; sheen: number; tip: number; tone: MomentumTone };
      const samples: Sample[] = [];
      for (const point of this.points) {
        const x = timeScale.timeToCoordinate(point.time);
        if (x === null || x < -80 || x > width + 80) continue;
        const base = series.priceToCoordinate(point.base);
        const layer1 = series.priceToCoordinate(point.layer1);
        const layer2 = series.priceToCoordinate(point.layer2);
        const sheen = series.priceToCoordinate(point.sheen);
        const tip = series.priceToCoordinate(point.tip);
        if ([base, layer1, layer2, sheen, tip].some((value) => value === null || !Number.isFinite(value))) continue;
        samples.push({ x, base: base!, layer1: layer1!, layer2: layer2!, sheen: sheen!, tip: tip!, tone: point.tone });
      }

      const colorFor = (tone: MomentumTone) => safeHex(this.options.colors[tone] ?? DEFAULT_COLORS[tone], DEFAULT_COLORS[tone]);
      const strip = (
        a: Sample,
        b: Sample,
        upper: (sample: Sample) => number,
        lower: (sample: Sample) => number,
        alpha: number
      ) => {
        context.beginPath();
        context.moveTo(a.x, upper(a));
        context.lineTo(b.x, upper(b));
        context.lineTo(b.x, lower(b));
        context.lineTo(a.x, lower(a));
        context.closePath();
        context.fillStyle = colorFor(a.tone);
        context.globalAlpha = alpha;
        context.fill();
        context.globalAlpha = 1;
      };

      for (let i = 0; i < samples.length - 1; i += 1) {
        const a = samples[i];
        const b = samples[i + 1];
        if (b.x - a.x > 120 || b.x <= a.x) continue;
        if (Math.min(a.base, a.layer1, a.layer2, a.sheen, a.tip, b.base, b.layer1, b.layer2, b.sheen, b.tip) > height + 80) continue;
        if (Math.max(a.base, a.layer1, a.layer2, a.sheen, a.tip, b.base, b.layer1, b.layer2, b.sheen, b.tip) < -80) continue;
        strip(a, b, (s) => s.layer1, (s) => s.base, opacity * 0.38);
        strip(a, b, (s) => s.layer2, (s) => s.layer1, opacity * 0.68);
        strip(a, b, (s) => s.tip, (s) => s.layer2, opacity * 0.9);
      }

      const drawCurve = (selector: (sample: Sample) => number, color: string, alpha: number, lineWidth: number) => {
        if (samples.length < 2) return;
        context.beginPath();
        context.moveTo(samples[0].x, selector(samples[0]));
        for (let i = 1; i < samples.length; i += 1) context.lineTo(samples[i].x, selector(samples[i]));
        context.strokeStyle = color;
        context.globalAlpha = alpha;
        context.lineWidth = lineWidth;
        context.lineJoin = 'round';
        context.lineCap = 'round';
        context.stroke();
        context.globalAlpha = 1;
      };

      if (this.options.showGlow) {
        const toneOrder: MomentumTone[] = ['BULL_STRONG', 'BULL_WEAK', 'BEAR_STRONG', 'BEAR_RECOVERY', 'NEUTRAL'];
        for (const tone of toneOrder) {
          let run: Sample[] = [];
          const drawRun = () => {
            if (run.length >= 2) {
              context.beginPath();
              context.moveTo(run[0].x, run[0].tip);
              for (let i = 1; i < run.length; i += 1) context.lineTo(run[i].x, run[i].tip);
              context.strokeStyle = colorFor(tone);
              context.globalAlpha = opacity * 0.22;
              context.lineWidth = 6;
              context.lineJoin = 'round';
              context.lineCap = 'round';
              context.stroke();
              context.globalAlpha = 1;
            }
            run = [];
          };
          for (const sample of samples) {
            if (sample.tone === tone) run.push(sample);
            else drawRun();
          }
          drawRun();
        }
      }

      drawCurve((sample) => sample.tip, '#FFFFFF', 0.92, 1.4);
      if (this.options.showHighlights && highlightOpacity > 0) {
        drawCurve(
          (sample) => sample.sheen,
          safeHex(this.options.highlightColor, '#E9FCFF'),
          highlightOpacity,
          1
        );
      }

      context.restore();
    });
  }
}

class TrmArrayPaneView implements IPrimitivePaneView {
  private rendererImpl: TrmArrayRenderer | null = null;

  update(
    attached: SeriesAttachedParameter<Time, SeriesType> | null,
    points: readonly TrmArrayPoint[],
    options: TrmArrayOptions
  ): void {
    this.rendererImpl = attached && options.enabled && points.length >= 2
      ? new TrmArrayRenderer(attached, points, options)
      : null;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.rendererImpl;
  }
}

/** Liquid-glass TRM Array overlay. It paints under price candles and never recolors them. */
export class TrmArrayPrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly paneView = new TrmArrayPaneView();
  private points: readonly TrmArrayPoint[] = [];
  private options: TrmArrayOptions = {
    enabled: false,
    opacity: 0.68,
    showHighlights: true,
    highlightColor: '#E9FCFF',
    highlightOpacity: 0.48,
    showGlow: true,
    colors: DEFAULT_COLORS,
  };

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
    this.updateAllViews();
  }

  detached(): void {
    this.attachedParam = null;
    this.paneView.update(null, [], this.options);
  }

  setData(points: readonly TrmArrayPoint[], options: TrmArrayOptions): void {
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
