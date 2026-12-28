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

export interface HorizontalLevelZone {
  lower: number;
  upper: number;
}

function normalizeHexColor(value: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#38BDF8';
}

function clampOpacity(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(0.6, value)) : 0.1;
}

class HorizontalZonesRenderer implements IPrimitivePaneRenderer {
  constructor(
    private readonly attached: SeriesAttachedParameter<Time, SeriesType>,
    private readonly zones: readonly HorizontalLevelZone[],
    private readonly color: string,
    private readonly opacity: number
  ) {}

  draw(target: CanvasRenderingTarget2D): void {
    if (this.zones.length === 0 || this.opacity <= 0) return;
    const { series } = this.attached;
    const color = normalizeHexColor(this.color);
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      if (mediaSize.width <= 0 || mediaSize.height <= 0) return;
      context.save();
      context.beginPath();
      context.rect(0, 0, mediaSize.width, mediaSize.height);
      context.clip();
      context.fillStyle = color;
      context.globalAlpha = this.opacity;
      for (const zone of this.zones) {
        if (!Number.isFinite(zone.lower) || !Number.isFinite(zone.upper) || zone.lower >= zone.upper) continue;
        const yLower = series.priceToCoordinate(zone.lower);
        const yUpper = series.priceToCoordinate(zone.upper);
        if (yLower === null || yUpper === null) continue;
        const top = Math.max(0, Math.min(yLower, yUpper));
        const bottom = Math.min(mediaSize.height, Math.max(yLower, yUpper));
        if (bottom <= top) continue;
        context.fillRect(0, top, mediaSize.width, bottom - top);
      }
      context.restore();
    });
  }
}

class HorizontalZonesPaneView implements IPrimitivePaneView {
  private rendererImpl: HorizontalZonesRenderer | null = null;

  update(
    attached: SeriesAttachedParameter<Time, SeriesType> | null,
    zones: readonly HorizontalLevelZone[],
    color: string,
    opacity: number,
    enabled: boolean
  ): void {
    this.rendererImpl = attached && enabled && opacity > 0 && zones.length > 0
      ? new HorizontalZonesRenderer(attached, zones, color, opacity)
      : null;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.rendererImpl;
  }
}

/** Fills configured horizontal ranges in an indicator pane without adding data series. */
export class HorizontalZonesPrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly paneView = new HorizontalZonesPaneView();
  private zones: readonly HorizontalLevelZone[] = [];
  private color = '#38BDF8';
  private opacity = 0.1;
  private enabled = false;

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
    this.updateAllViews();
  }

  detached(): void {
    this.attachedParam = null;
    this.paneView.update(null, [], this.color, this.opacity, false);
  }

  setZones(
    zones: readonly HorizontalLevelZone[],
    color: string,
    opacity: number,
    enabled: boolean
  ): void {
    this.zones = zones.filter((zone) => Number.isFinite(zone.lower) && Number.isFinite(zone.upper) && zone.lower < zone.upper);
    this.color = normalizeHexColor(color);
    this.opacity = clampOpacity(opacity);
    this.enabled = enabled;
    this.updateAllViews();
    this.attachedParam?.requestUpdate();
  }

  updateAllViews(): void {
    this.paneView.update(this.attachedParam, this.zones, this.color, this.opacity, this.enabled);
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }
}
