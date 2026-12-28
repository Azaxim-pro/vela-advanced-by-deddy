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
import { formatPrice } from '../services/binanceApi';
import { aggregateOpenOrders } from '../services/paperTradingEngine';
import type { PaperOrder } from '../types/paperTrading';

interface RenderedOrderLevel {
  kind: 'entry' | 'tp' | 'sl';
  y: number;
  color: string;
  dashed: boolean;
  primaryText: string;
  secondaryText?: string;
  secondaryColor?: string;
  secondaryBg?: string;
}

interface OrderRenderData {
  levels: RenderedOrderLevel[];
}

function formatLotLabel(lots: number): string {
  if (!Number.isFinite(lots) || lots <= 0) return '0';
  if (lots >= 100) return lots.toFixed(0);
  if (lots >= 1) return Number(lots.toFixed(2)).toString();
  return Number(lots.toFixed(4)).toString();
}

function formatSignedUsd(val: number): string {
  if (!Number.isFinite(val)) return '$0.00';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}$${formatted}`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

class OpenOrdersRenderer implements IPrimitivePaneRenderer {
  private data: OrderRenderData;

  constructor(data: OrderRenderData) {
    this.data = data;
  }

  draw(target: CanvasRenderingTarget2D): void {
    if (this.data.levels.length === 0) return;

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const w = mediaSize.width;
      const h = mediaSize.height;
      if (w <= 0 || h <= 0) return;

      context.save();
      const isCompact = w < 480;
      const fontSize = isCompact ? 10 : 11;
      context.font = `700 ${fontSize}px "JetBrains Mono", monospace`;
      context.textBaseline = 'middle';

      const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      const padX = isCompact ? 6 : 8;
      const boxH = isCompact ? 19 : 21;
      const marginX = isCompact ? 6 : 12;

      const resolveNonOverlappingTop = (x: number, totalW: number, desiredTop: number): number => {
        let top = Math.max(4, Math.min(h - boxH - 4, desiredTop));
        const step = boxH + 3;
        for (let attempt = 0; attempt < 8; attempt++) {
          const offset =
            attempt === 0
              ? 0
              : (attempt % 2 === 1 ? -1 : 1) * Math.ceil(attempt / 2) * step;
          const candidate = Math.max(4, Math.min(h - boxH - 4, top + offset));
          const overlaps = placedBoxes.some(
            (b) =>
              x < b.x2 + 4 &&
              x + totalW + 4 > b.x1 &&
              candidate < b.y2 + 2 &&
              candidate + boxH + 2 > b.y1
          );
          if (!overlaps) {
            top = candidate;
            break;
          }
        }
        placedBoxes.push({ x1: x, y1: top, x2: x + totalW, y2: top + boxH });
        return top;
      };

      // 1. Draw all horizontal lines first so badges always sit cleanly above lines
      for (const lvl of this.data.levels) {
        if (lvl.y < -12 || lvl.y > h + 12) continue;
        const yAligned = Math.round(lvl.y) + 0.5;

        context.beginPath();
        context.strokeStyle = lvl.color;
        context.lineWidth = lvl.kind === 'entry' ? 1.8 : 1.3;
        context.setLineDash(lvl.dashed ? [6, 4] : []);
        context.moveTo(0, yAligned);
        context.lineTo(w, yAligned);
        context.stroke();
      }
      context.setLineDash([]);

      // 2. Draw text badges & live PnL box right beside Entry (entry levels placed first so TP/SL never displace them)
      const orderedLevels = [
        ...this.data.levels.filter((l) => l.kind === 'entry'),
        ...this.data.levels.filter((l) => l.kind !== 'entry'),
      ];
      for (const lvl of orderedLevels) {
        if (lvl.y < -12 || lvl.y > h + 12) continue;
        const primaryLabel = lvl.primaryText;
        const secondaryLabel = lvl.secondaryText ?? '';
        let activePrimary = primaryLabel;
        let activeSecondary = secondaryLabel;

        let primaryW = Math.ceil(context.measureText(activePrimary).width) + padX * 2 + 4;
        const gapBetweenBoxes = activeSecondary ? 4 : 0;
        let secondaryW = activeSecondary
          ? Math.ceil(context.measureText(activeSecondary).width) + padX * 2
          : 0;

        if (isCompact && activeSecondary && primaryW + gapBetweenBoxes + secondaryW > w - marginX * 2) {
          activePrimary = activePrimary.replace(' Lot @ ', ' L @ ');
          activeSecondary = activeSecondary.replace('PNL: ', '');
          primaryW = Math.ceil(context.measureText(activePrimary).width) + padX * 2 + 4;
          secondaryW = Math.ceil(context.measureText(activeSecondary).width) + padX * 2;
        }

        const totalW = Math.min(w - marginX * 2, primaryW + gapBetweenBoxes + secondaryW);

        const xStart = marginX;
        const desiredTop = lvl.y - boxH * 0.5;
        const boxTop = resolveNonOverlappingTop(xStart, totalW, desiredTop);
        const centerY = boxTop + boxH * 0.5;

        // Primary badge (Entry BUY/SELL, TP, or SL)
        const clampedPrimaryW = Math.min(primaryW, totalW);
        drawRoundedRect(context, xStart, boxTop, clampedPrimaryW, boxH, 5);
        context.fillStyle = 'rgba(18, 18, 21, 0.94)';
        context.fill();
        context.lineWidth = 1.2;
        context.strokeStyle = lvl.color;
        context.stroke();

        // Colored left accent bar inside primary badge
        drawRoundedRect(context, xStart + 1, boxTop + 1, 3.5, boxH - 2, 2);
        context.fillStyle = lvl.color;
        context.fill();

        context.fillStyle = '#F2F0EB';
        context.fillText(activePrimary, xStart + padX + 3, centerY + 0.5, clampedPrimaryW - padX * 2);

        // Secondary badge right beside Entry (Live Running PnL)
        if (activeSecondary && secondaryW > 0 && xStart + clampedPrimaryW + gapBetweenBoxes + 24 < w - marginX) {
          const secX = xStart + clampedPrimaryW + gapBetweenBoxes;
          const availW = Math.min(secondaryW, w - marginX - secX);
          drawRoundedRect(context, secX, boxTop, availW, boxH, 5);
          context.fillStyle = lvl.secondaryBg ?? 'rgba(18, 18, 21, 0.94)';
          context.fill();
          context.lineWidth = 1.2;
          context.strokeStyle = lvl.secondaryColor ?? lvl.color;
          context.stroke();

          context.fillStyle = lvl.secondaryColor ?? '#F2F0EB';
          context.fillText(activeSecondary, secX + padX, centerY + 0.5, availW - padX * 1.5);
        }
      }

      context.restore();
    });
  }
}

class OpenOrdersPaneView implements IPrimitivePaneView {
  private rendererImpl: OpenOrdersRenderer = new OpenOrdersRenderer({ levels: [] });

  update(data: OrderRenderData): void {
    this.rendererImpl = new OpenOrdersRenderer(data);
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'top';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.rendererImpl;
  }
}

export class OpenOrdersPrimitive implements ISeriesPrimitive<Time> {
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private paneView = new OpenOrdersPaneView();
  private orders: PaperOrder[] = [];
  private currentPrice = 0;
  private pricePrecision = 2;

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
    this.updateAllViews();
  }

  detached(): void {
    this.attachedParam = null;
  }

  setData(orders: PaperOrder[], currentPrice: number, pricePrecision: number): void {
    const wasEmpty = this.orders.length === 0;
    const isEmpty = orders.length === 0;
    this.orders = orders;
    this.currentPrice = currentPrice;
    this.pricePrecision = pricePrecision;
    if (wasEmpty && isEmpty) {
      return;
    }
    this.updateAllViews();
    this.attachedParam?.requestUpdate();
  }

  updateAllViews(): void {
    if (!this.attachedParam || this.orders.length === 0) {
      this.paneView.update({ levels: [] });
      return;
    }

    const { series } = this.attachedParam;
    const levels: RenderedOrderLevel[] = [];
    const groups = aggregateOpenOrders(this.orders, this.currentPrice);

    for (const group of groups) {
      const isLong = group.side === 'LONG';
      const entryColor = isLong ? '#22C58B' : '#E5484D';

      // Consolidated Entry level (average entry price, total lot, total live PnL)
      const entryY = series.priceToCoordinate(group.avgEntryPrice);
      if (entryY !== null && Number.isFinite(entryY)) {
        const isProfit = group.unrealizedPnlUsd >= 0;
        const roeSign = group.roePct >= 0 ? '+' : '';
        const sideLabel = isLong ? 'BUY' : 'SELL';
        const lotLabel = formatLotLabel(group.totalLots);
        const entryStr = formatPrice(group.avgEntryPrice, this.pricePrecision);

        levels.push({
          kind: 'entry',
          y: entryY,
          color: entryColor,
          dashed: false,
          primaryText: `${sideLabel} ${lotLabel} Lot @ ${entryStr}`,
          secondaryText: `PNL: ${formatSignedUsd(group.unrealizedPnlUsd)} (${roeSign}${group.roePct.toFixed(1)}%)`,
          secondaryColor: isProfit ? '#22C58B' : '#E5484D',
          secondaryBg: isProfit ? 'rgba(13, 46, 36, 0.92)' : 'rgba(66, 20, 24, 0.92)',
        });
      }

      // Consolidated Take Profit levels
      for (const tp of group.takeProfitLevels) {
        const tpY = series.priceToCoordinate(tp.price);
        if (tpY !== null && Number.isFinite(tpY)) {
          const tpStr = formatPrice(tp.price, this.pricePrecision);
          levels.push({
            kind: 'tp',
            y: tpY,
            color: '#22C58B',
            dashed: true,
            primaryText: `TP @ ${tpStr} (${formatSignedUsd(tp.pnlUsd)})`,
          });
        }
      }

      // Consolidated Stop Loss levels
      for (const sl of group.stopLossLevels) {
        const slY = series.priceToCoordinate(sl.price);
        if (slY !== null && Number.isFinite(slY)) {
          const slStr = formatPrice(sl.price, this.pricePrecision);
          levels.push({
            kind: 'sl',
            y: slY,
            color: '#E5484D',
            dashed: true,
            primaryText: `SL @ ${slStr} (${formatSignedUsd(sl.pnlUsd)})`,
          });
        }
      }
    }

    this.paneView.update({ levels });
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }
}
