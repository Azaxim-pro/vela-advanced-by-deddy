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
import type { VolumeProfileResult } from '../indicators/volumeProfile';

export interface VolumeOverlayOptions {
  showProfile: boolean;
  showHistogram?: boolean;
  showLevels?: boolean;
  showPoc?: boolean;
  showNodes?: boolean;
  showLevelLabels?: boolean;
  pocColor?: string;
  nodeColor?: string;
  histogramColor?: string;
  /** ketebalan garis POC kanonis (0.5..6 px). */
  pocLineWidth?: number;
  /** ketebalan garis node HVN (0.5..6 px). */
  nodeLineWidth?: number;
  /** opasitas maksimum bar histogram (0.05..1). */
  histogramOpacity?: number;
  profileWidthRatio?: number;
  profileMaxWidthRatio?: number;
  profileMinWidth?: number;
  profileMaxWidth?: number;
  rightPadding?: number;
  panelOpacity?: number;
  borderOpacity?: number;
  labelFontSize?: number;
}

export interface VolumeProfileBounds {
  profileWidth: number;
  left: number;
  right: number;
  usableWidth: number;
}

/** Canonical horizontal pixel bounds for the right-docked Volume Profile overlay. */
export function getVolumeProfileBounds(
  plotWidth: number,
  options: Pick<VolumeOverlayOptions, 'profileWidthRatio' | 'profileMaxWidthRatio' | 'profileMinWidth' | 'profileMaxWidth' | 'rightPadding'> = {}
): VolumeProfileBounds {
  const safeWidth = Number.isFinite(plotWidth) && plotWidth > 0 ? plotWidth : 0;
  if (safeWidth <= 0) {
    return { profileWidth: 0, left: 0, right: 0, usableWidth: 0 };
  }
  const finite = (raw: number | undefined, fallback: number) => Number.isFinite(Number(raw)) ? Number(raw) : fallback;
  const widthRatio = Math.max(0.1, Math.min(0.38, finite(options.profileWidthRatio, 0.21)));
  const maxWidthRatio = Math.max(0.15, Math.min(0.6, finite(options.profileMaxWidthRatio, 0.38)));
  const minWidth = Math.max(40, Math.min(100, finite(options.profileMinWidth, 72)));
  const maxWidth = Math.max(minWidth, Math.min(300, finite(options.profileMaxWidth, 126)));
  const padding = Math.max(0, Math.min(24, finite(options.rightPadding, 4)));
  const desiredWidth = Math.max(minWidth, Math.min(maxWidth, safeWidth * widthRatio));
  const profileWidth = Math.min(safeWidth * maxWidthRatio, desiredWidth);
  const right = Math.max(0, safeWidth - padding);
  const left = Math.max(0, Math.min(right, right - profileWidth));
  const usableWidth = Math.max(1, right - left);
  return { profileWidth, left, right, usableWidth };
}

function hexToRgbTriplet(hex: string | undefined, fallback: string): string {
  const cleaned = hex?.trim();
  const match = /^#([0-9a-fA-F]{6})$/.exec(cleaned ?? '');
  if (!match) return fallback;
  const num = parseInt(match[1], 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `${r}, ${g}, ${b}`;
}

class VolumeOverlayRenderer implements IPrimitivePaneRenderer {
  private readonly attached: SeriesAttachedParameter<Time, SeriesType>;
  private readonly data: VolumeProfileResult | null;
  private readonly options: VolumeOverlayOptions;

  constructor(
    attached: SeriesAttachedParameter<Time, SeriesType>,
    data: VolumeProfileResult | null,
    options: VolumeOverlayOptions
  ) {
    this.attached = attached;
    this.data = data;
    this.options = options;
  }

  draw(target: CanvasRenderingTarget2D): void {
    const data = this.data;
    if (!data || data.sampleCount === 0 || !this.options.showProfile || data.maxBinWeight <= 0) {
      return;
    }

    const showHistogram = this.options.showHistogram !== false;
    const showLevels = this.options.showLevels !== false;
    const showPoc = this.options.showPoc !== false;
    const showNodes = this.options.showNodes !== false;
    if (!showHistogram && (!showLevels || (!showPoc && !showNodes))) return;

    const { series } = this.attached;
    const histRgb = hexToRgbTriplet(this.options.histogramColor, '168, 162, 158');
    const pocRgb = hexToRgbTriplet(this.options.pocColor, '232, 198, 125');
    const nodeRgb = hexToRgbTriplet(this.options.nodeColor, '132, 207, 195');
    // adjustable line widths + histogram opacity (defaults preserve prior visuals).
    const clampW = (raw: number | undefined, fallback: number): number => {
      const num = Number(raw ?? fallback);
      return Number.isFinite(num) ? Math.max(0.5, Math.min(6, num)) : fallback;
    };
    const pocLineWidth = clampW(this.options.pocLineWidth, 2.4);
    const nodeLineWidth = clampW(this.options.nodeLineWidth, 1.8);
    const histAlphaRaw = Number(this.options.histogramOpacity ?? 0.42);
    const histAlphaMax = Number.isFinite(histAlphaRaw) ? Math.max(0.05, Math.min(1, histAlphaRaw)) : 0.42;
    const panelOpacityRaw = Number(this.options.panelOpacity ?? 0.44);
    const panelOpacity = Number.isFinite(panelOpacityRaw) ? Math.max(0, Math.min(0.9, panelOpacityRaw)) : 0.44;
    const borderOpacityRaw = Number(this.options.borderOpacity ?? 0.26);
    const borderOpacity = Number.isFinite(borderOpacityRaw) ? Math.max(0, Math.min(0.9, borderOpacityRaw)) : 0.26;
    const fontSizeRaw = Number(this.options.labelFontSize ?? 8.5);
    const labelFontSize = Number.isFinite(fontSizeRaw) ? Math.max(7, Math.min(16, fontSizeRaw)) : 8.5;

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const width = mediaSize.width;
      const height = mediaSize.height;
      if (width <= 0 || height <= 0) return;

      context.save();
      context.beginPath();
      context.rect(0, 0, width, height);
      context.clip();

      const { left, right, usableWidth } = getVolumeProfileBounds(width, this.options);

      context.fillStyle = `rgba(18, 18, 21, ${panelOpacity.toFixed(3)})`;
      context.fillRect(left, 0, usableWidth, height);
      context.strokeStyle = `rgba(217, 155, 56, ${borderOpacity.toFixed(3)})`;
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(left, 0);
      context.lineTo(left, height);
      context.stroke();

      // Convert the fixed price grid once per paint for the histogram bins.
      if (showHistogram) {
        const binCoordinates = data.bins.map((bin) => {
          const yHigh = series.priceToCoordinate(bin.high);
          const yLow = series.priceToCoordinate(bin.low);
          if (yHigh === null || yLow === null) return null;
          return {
            top: Math.max(0, Math.min(yHigh, yLow)),
            bottom: Math.min(height, Math.max(yHigh, yLow)),
          };
        });

        // Horizontal histogram: source-native activity weight assigned to each price bin.
        for (const bin of data.bins) {
          if (bin.weight <= 0) continue;
          const row = binCoordinates[bin.index];
          if (!row) continue;
          const top = row.top;
          const bottom = row.bottom;
          if (bottom < 0 || top > height) continue;
          const intensity = bin.intensity;
          const alphaFloor = Math.min(0.14, histAlphaMax * 0.35);
          const barWidth = Math.max(1, usableWidth * (bin.weight / data.maxBinWeight));
          context.fillStyle = `rgba(${histRgb}, ${(alphaFloor + intensity * (histAlphaMax - alphaFloor)).toFixed(3)})`;
          context.fillRect(right - barWidth, top, barWidth, Math.max(1, bottom - top));
        }
      }

      // One canonical POC plus separated secondary high-volume nodes.
      if (showLevels) {
        for (const level of data.controlLevels) {
          if (level.isCanonicalPoc ? !showPoc : !showNodes) continue;
          const y = series.priceToCoordinate(level.price);
          if (y === null || y < -7 || y > height + 7) continue;
          const color = level.isCanonicalPoc
            ? `rgba(${pocRgb}, 0.95)`
            : `rgba(${nodeRgb}, 0.85)`;
          context.strokeStyle = color;
          context.lineWidth = level.isCanonicalPoc ? pocLineWidth : nodeLineWidth;
          context.setLineDash(level.isCanonicalPoc ? [] : [4, 3]);

          context.beginPath();
          context.moveTo(left - 12, y);
          context.lineTo(right, y);
          context.stroke();
          context.setLineDash([]);

          if (this.options.showLevelLabels === false) continue;
          const label = level.isCanonicalPoc ? 'POC' : `P${level.rank}`;
          context.font = `600 ${labelFontSize}px "JetBrains Mono", monospace`;
          const labelWidth = context.measureText(label).width + 6;
          const labelX = Math.max(1, left - labelWidth - 2);
          const labelY = Math.max(8, Math.min(height - 2, y));
          context.fillStyle = 'rgba(18, 18, 21, 0.88)';
          const labelHeight = Math.max(10, labelFontSize + 4);
          context.fillRect(labelX, labelY - labelHeight / 2, labelWidth, labelHeight);
          context.fillStyle = color;
          context.textBaseline = 'middle';
          context.fillText(label, labelX + 3, labelY);
        }
      }

      context.restore();
    });
  }
}

class VolumeOverlayPaneView implements IPrimitivePaneView {
  private rendererImpl: VolumeOverlayRenderer | null = null;

  update(
    attached: SeriesAttachedParameter<Time, SeriesType> | null,
    data: VolumeProfileResult | null,
    options: VolumeOverlayOptions
  ): void {
    this.rendererImpl = attached && data && options.showProfile
      ? new VolumeOverlayRenderer(attached, data, options)
      : null;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.rendererImpl;
  }
}

/** Lightweight canvas primitive for the candle-derived volume profile. */
export class VolumeProfilePrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private readonly paneView = new VolumeOverlayPaneView();
  private data: VolumeProfileResult | null = null;
  private options: VolumeOverlayOptions = { showProfile: false };

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
    this.updateAllViews();
  }

  detached(): void {
    this.attachedParam = null;
    this.paneView.update(null, null, this.options);
  }

  setData(data: VolumeProfileResult | null, options: VolumeOverlayOptions): void {
    this.data = data;
    this.options = options;
    this.updateAllViews();
    this.attachedParam?.requestUpdate();
  }

  refresh(): void {
    this.updateAllViews();
    this.attachedParam?.requestUpdate();
  }

  updateAllViews(): void {
    this.paneView.update(this.attachedParam, this.data, this.options);
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }
}
