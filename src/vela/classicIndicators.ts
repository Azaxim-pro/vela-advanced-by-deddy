/**
 * Deddy ST — Jembatan semua 68 indikator engine Klasik ke Vela™ (@luxalgo/vela).
 *
 * Setiap indikator didaftarkan sebagai native indicator Vela dengan prefix `deddy.<id>`
 * dan `catalog: true` sehingga muncul langsung di menu Indikator bawaan Vela™, lengkap
 * dengan legend, toggle tampil/sembunyi, dialog pengaturan (`inputsSchema`), dan
 * penempatan pane yang tepat (`price` untuk overlay, `new` untuk panel osilator/pane).
 *
 * Semua perhitungan memanggil langsung fungsi matematika engine Klasik di `src/indicators/`
 * tanpa menulis ulang rumus (paritas 100% antar kedua engine).
 */

import {
  registerIndicatorSettings,
  registerNativeIndicator,
  type Background,
  type CandleBarColor,
  type DrawingBox,
  type DrawingLabel,
  type DrawingLine,
  type Fill,
  type InputSchema,
  type InputType,
  type InputValue,
  type LegendIndicatorInfo,
  type LineLikeKind,
  type NativeIndicator,
  type NativeIndicatorContext,
  type NativeIndicatorOutput,
  type OHLCV,
  type PriceLine,
  type SeriesPoint,
  type SeriesSpec,
} from '@luxalgo/vela';
import type { UTCTimestamp } from 'lightweight-charts';
import type { Candle } from '../types/market';
import {
  INDICATOR_CATALOG,
  computeBb4Smma,
  computeMarketStructureSmc,
  computeSqueezeMomentum,
  computeStochastic,
  computeTrmArray,
  computeVwap,
} from '../indicators/calculations';
import {
  QUANT_OVERLAY_IDS,
  QUANT_PANE_IDS,
  computeQuantOverlayOutput,
  computeQuantPaneOutput,
  filterVisibleQuantLines,
  isQuantHistogramVisible,
  quantOverlayBandSpec,
  quantOverlayLineSpecs,
  quantPaneSeriesSpecs,
  type QuantHistPoint,
  type QuantPoint,
} from '../indicators/quant';
import { quantParamLabel } from '../indicators/quantMeta';
import { calculateVolumeProfile, VOLUME_PROFILE_LOOKBACK } from '../indicators/volumeProfile';
import type {
  IndicatorDefinition,
  IndicatorId,
  LineValuePoint,
  MarketStructureSmcOutput,
  MomentumTone,
  PriceZone,
} from '../indicators/types';
import { validateIndicatorParams } from '../validation/indicatorValidation';

export const DEDDY_CLASSIC_PREFIX = 'deddy.';
export const CLASSIC_INDICATOR_COUNT = INDICATOR_CATALOG.length;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const HEX_COLOR_8_RE = /^#[0-9a-fA-F]{8}$/;

export function classicTypeForId(id: IndicatorId): string {
  return `${DEDDY_CLASSIC_PREFIX}${id}`;
}

export function classicIdFromType(type: string | undefined): IndicatorId | null {
  if (!type || !type.startsWith(DEDDY_CLASSIC_PREFIX)) return null;
  const raw = type.slice(DEDDY_CLASSIC_PREFIX.length);
  if (raw === 'orders') return null; // Reserved for deddy.orders overlay
  return INDICATOR_BY_ID.has(raw as IndicatorId) ? (raw as IndicatorId) : null;
}

const INDICATOR_BY_ID = new Map<IndicatorId, IndicatorDefinition>(
  INDICATOR_CATALOG.map((def) => [def.id, def]),
);

// ---- Utility helpers --------------------------------------------------------

function toEpochSec(t: number): number {
  if (!Number.isFinite(t)) return 0;
  return t > 10_000_000_000 ? Math.floor(t / 1000) : Math.floor(t);
}

function toEpochMs(t: number): number {
  if (!Number.isFinite(t)) return 0;
  return t > 10_000_000_000 ? Math.floor(t) : Math.floor(t * 1000);
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function hexColor(raw: unknown, fallback: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (HEX_COLOR_RE.test(trimmed) || HEX_COLOR_8_RE.test(trimmed)) return trimmed;
  }
  return fallback;
}

function withAlpha(hex: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const base = hex.trim();
  if (HEX_COLOR_RE.test(base)) {
    const r = parseInt(base.slice(1, 3), 16);
    const g = parseInt(base.slice(3, 5), 16);
    const b = parseInt(base.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
  }
  if (HEX_COLOR_8_RE.test(base)) {
    const r = parseInt(base.slice(1, 3), 16);
    const g = parseInt(base.slice(3, 5), 16);
    const b = parseInt(base.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
  }
  return base;
}

/** Exact match of Classic MarketStructureSmcPrimitive adjustColorIntensity (70–130%). */
function adjustColorIntensity(hex: string, strength = 100): string {
  const clean = hex.trim();
  if (!HEX_COLOR_RE.test(clean) && !HEX_COLOR_8_RE.test(clean)) return clean;
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  const factor = Math.max(70, Math.min(130, Number.isFinite(strength) ? strength : 100)) / 100;
  const pivot = 127.5;
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(pivot + (v - pivot) * factor)));
  return `#${[ch(r), ch(g), ch(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function clampNum(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampWidth(raw: unknown, fallback: number): number {
  return Math.max(1, Math.min(5, Math.round(clampNum(raw, fallback, 1, 5))));
}

function stableId(instanceId: string, key: string): string {
  return `${instanceId}:${key}`;
}

function ohlcvToCandles(bars: readonly OHLCV[]): Candle[] {
  const out: Candle[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const vol = isFiniteNum(b.volume) && b.volume >= 0 ? b.volume : 0;
    out[i] = {
      time: toEpochSec(b.time) as UTCTimestamp,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: vol,
      quoteVolume: 0,
    };
  }
  return out;
}

function barTimeMsAt(bars: readonly OHLCV[], index: number): number {
  if (bars.length === 0) return 0;
  const clamped = Math.max(0, Math.min(bars.length - 1, Math.round(index)));
  return bars[clamped].time;
}

function estimateBarStepMs(bars: readonly OHLCV[]): number {
  if (bars.length >= 2) {
    const diff = bars[bars.length - 1].time - bars[bars.length - 2].time;
    if (diff > 0 && Number.isFinite(diff)) return diff;
  }
  return 60_000;
}

/**
 * Align classic `{ time: sec, value }` points 1:1 to Vela `bars[]` (ms).
 * Missing bars become `{ time: bar.time, value: null }` — never compacted.
 */
function alignLinePoints(
  bars: readonly OHLCV[],
  pts: ReadonlyArray<{ time: number; value: number; color?: string }>,
): SeriesPoint[] {
  const bySec = new Map<number, { value: number; color?: string }>();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!isFiniteNum(p.value)) continue;
    bySec.set(toEpochSec(Number(p.time)), { value: p.value, color: p.color });
  }
  const out: SeriesPoint[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const hit = bySec.get(toEpochSec(bar.time));
    if (hit) {
      out[i] = hit.color
        ? { time: bar.time, value: hit.value, color: hit.color }
        : { time: bar.time, value: hit.value };
    } else {
      out[i] = { time: bar.time, value: null };
    }
  }
  return out;
}

function alignHistogramPoints(
  bars: readonly OHLCV[],
  pts: ReadonlyArray<QuantHistPoint>,
): SeriesPoint[] {
  const bySec = new Map<number, { value: number; color: string }>();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!isFiniteNum(p.value)) continue;
    bySec.set(toEpochSec(Number(p.time)), { value: p.value, color: p.color });
  }
  const out: SeriesPoint[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const hit = bySec.get(toEpochSec(bar.time));
    out[i] = hit
      ? { time: bar.time, value: hit.value, color: hit.color }
      : { time: bar.time, value: null };
  }
  return out;
}

function makeLineSeries(
  instanceId: string,
  key: string,
  title: string,
  paneId: string,
  kind: LineLikeKind,
  points: SeriesPoint[],
  color: string,
  width: number,
  options?: { lineStyle?: 'solid' | 'dashed' | 'dotted'; base?: number; overlay?: boolean },
): SeriesSpec {
  return {
    id: stableId(instanceId, key),
    title,
    paneId,
    kind,
    points,
    style: {
      color,
      width,
      lineStyle: options?.lineStyle ?? 'solid',
      ...(options?.base !== undefined ? { base: options.base } : {}),
    },
    ...(options?.overlay ? { overlay: true } : {}),
  };
}

function sanitizeParams(
  def: IndicatorDefinition,
  rawParams: Record<string, InputValue | number | boolean | string> | undefined,
): Record<string, number | boolean | string> {
  const merged: Record<string, number | boolean | string> = { ...def.defaultParams };
  if (rawParams) {
    for (const [k, v] of Object.entries(rawParams)) {
      if (v === undefined || v === null) continue;
      if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') {
        merged[k] = v;
      }
    }
  }
  try {
    const valid = validateIndicatorParams(def.id, merged);
    if (valid.ok) return valid.value;
  } catch {
    /* fallback to merged defaults */
  }
  return merged;
}

// ---- Indicator-specific builders --------------------------------------------

function buildQuantOverlay(
  def: IndicatorDefinition,
  bars: readonly OHLCV[],
  candles: Candle[],
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = 'price';
  const out = computeQuantOverlayOutput(def.id, candles, params);
  if (!out) return { paneHint: 'price', series: [], fills: [], priceLines: [] };

  const specs = filterVisibleQuantLines(quantOverlayLineSpecs(def.id, params), params);
  const series: SeriesSpec[] = [];
  const seriesIdByKey = new Map<string, string>();

  for (const [key, style] of Object.entries(specs)) {
    const rawPts: QuantPoint[] | undefined = out.lines[key];
    if (!rawPts) continue;
    const kind: LineLikeKind = style.pointMarkers
      ? 'circles'
      : style.steps
        ? 'step'
        : 'line';
    const spec = makeLineSeries(
      instanceId,
      key,
      `${def.shortName} ${key}`,
      paneId,
      kind,
      alignLinePoints(bars, rawPts),
      style.color,
      style.width,
      { overlay: true },
    );
    series.push(spec);
    seriesIdByKey.set(key, spec.id);
  }

  // Band fill (BB, Envelope, Donchian, Keltner, Regression Channel, Ichimoku Cloud)
  const fills: Fill[] = [];
  const bandSpec = quantOverlayBandSpec(def.id, params);
  if (bandSpec && bandSpec.show) {
    const upperId = seriesIdByKey.get(bandSpec.upperKey);
    const lowerId = seriesIdByKey.get(bandSpec.lowerKey);
    const upperPts = out.lines[bandSpec.upperKey];
    const lowerPts = out.lines[bandSpec.lowerKey];
    if (upperId && lowerId && upperPts && lowerPts) {
      const opacity = clampNum(params[bandSpec.opacityParamKey], bandSpec.fallbackOpacity, 0, 0.85);
      if (bandSpec.altColor) {
        const upAligned = alignLinePoints(bars, upperPts);
        const loAligned = alignLinePoints(bars, lowerPts);
        const bullFill = withAlpha(bandSpec.color, opacity);
        const bearFill = withAlpha(bandSpec.altColor, opacity);
        const colors: Array<string | null> = new Array(bars.length);
        for (let i = 0; i < bars.length; i++) {
          const u = upAligned[i].value;
          const l = loAligned[i].value;
          if (u === null || l === null) colors[i] = null;
          else colors[i] = u >= l ? bullFill : bearFill;
        }
        fills.push({
          id: stableId(instanceId, 'band'),
          paneId,
          fromSeriesId: upperId,
          toSeriesId: lowerId,
          colors,
          overlay: true,
        });
      } else {
        fills.push({
          id: stableId(instanceId, 'band'),
          paneId,
          fromSeriesId: upperId,
          toSeriesId: lowerId,
          color: withAlpha(bandSpec.color, opacity),
          overlay: true,
        });
      }
    }
  }

  // Horizontal price lines (Pivot Points, CPR)
  const priceLines: PriceLine[] = [];
  if (out.priceLines) {
    for (const pl of out.priceLines) {
      if (!isFiniteNum(pl.value)) continue;
      priceLines.push({
        id: stableId(instanceId, `pl_${pl.key}`),
        paneId,
        price: pl.value,
        color: pl.color,
        lineStyle: pl.key === 'P' ? 'solid' : 'dashed',
        width: 1,
        title: pl.title,
      });
    }
  }

  return { paneHint: 'price', series, fills, priceLines };
}

function buildQuantPane(
  def: IndicatorDefinition,
  bars: readonly OHLCV[],
  candles: Candle[],
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = instanceId;
  const out = computeQuantPaneOutput(def.id, candles, params);
  if (!out) return { paneHint: 'new', series: [], priceLines: [] };

  const paneSpec = quantPaneSeriesSpecs(def.id, params);
  const visibleLines = filterVisibleQuantLines(paneSpec.lines, params);
  const series: SeriesSpec[] = [];

  if (paneSpec.histogram && out.histogram && isQuantHistogramVisible(params)) {
    series.push(
      makeLineSeries(
        instanceId,
        'hist',
        `${def.shortName} Hist`,
        paneId,
        'histogram',
        alignHistogramPoints(bars, out.histogram),
        '#26A69A',
        1,
        { base: 0 },
      ),
    );
  }

  for (const [key, style] of Object.entries(visibleLines)) {
    const rawPts: QuantPoint[] | undefined = out.lines[key];
    if (!rawPts) continue;
    const kind: LineLikeKind = style.pointMarkers
      ? 'circles'
      : style.steps
        ? 'step'
        : 'line';
    series.push(
      makeLineSeries(
        instanceId,
        key,
        `${def.shortName} ${key}`,
        paneId,
        kind,
        alignLinePoints(bars, rawPts),
        style.color,
        style.width,
      ),
    );
  }

  const priceLines: PriceLine[] = [];
  if (out.levels) {
    const lvlWidth = clampWidth(params.levelsWidth, 1);
    for (let i = 0; i < out.levels.length; i++) {
      const lv = out.levels[i];
      if (!isFiniteNum(lv)) continue;
      priceLines.push({
        id: stableId(instanceId, `lvl_${i}`),
        paneId,
        price: lv,
        color: lv === 0 ? 'rgba(148,163,184,0.45)' : 'rgba(234,179,84,0.35)',
        lineStyle: 'dashed',
        width: lvlWidth,
        title: String(lv),
      });
    }
  }

  return { paneHint: 'new', series, priceLines };
}

function buildBb4Smma(
  def: IndicatorDefinition,
  bars: readonly OHLCV[],
  candles: Candle[],
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = 'price';
  const out = computeBb4Smma(candles, params);
  const series: SeriesSpec[] = [];
  const baseBbW = clampWidth(params.bbLineWidth, 1);

  if (params.showBB !== false) {
    if (params.showBBUpper !== false) {
      series.push(
        makeLineSeries(
          instanceId,
          'bbUpper',
          'BB Upper',
          paneId,
          'line',
          alignLinePoints(bars, out.bbUpperSeries),
          hexColor(params.bbUpperColor, '#2196F3'),
          clampWidth(params.bbUpperWidth, baseBbW),
          { overlay: true },
        ),
      );
    }
    if (params.showBBBasis !== false) {
      series.push(
        makeLineSeries(
          instanceId,
          'bbBasis',
          'BB Basis',
          paneId,
          'line',
          alignLinePoints(bars, out.bbBasisSeries),
          hexColor(params.bbBasisColor, '#FF9800'),
          clampWidth(params.bbBasisWidth, baseBbW),
          { overlay: true },
        ),
      );
    }
    if (params.showBBLower !== false) {
      series.push(
        makeLineSeries(
          instanceId,
          'bbLower',
          'BB Lower',
          paneId,
          'line',
          alignLinePoints(bars, out.bbLowerSeries),
          hexColor(params.bbLowerColor, '#2196F3'),
          clampWidth(params.bbLowerWidth, baseBbW),
          { overlay: true },
        ),
      );
    }
  }

  const smmaRows: Array<[string, string, string, string, LineValuePoint[], string]> = [
    ['smma21', 'showSMMA21', 'smma21Color', 'smma21Width', out.smma21Series, '#FFEB3B'],
    ['smma50', 'showSMMA50', 'smma50Color', 'smma50Width', out.smma50Series, '#2196F3'],
    ['smma100', 'showSMMA100', 'smma100Color', 'smma100Width', out.smma100Series, '#FF9800'],
    ['smma200', 'showSMMA200', 'smma200Color', 'smma200Width', out.smma200Series, '#FF5252'],
  ];

  for (const [key, showKey, colorKey, widthKey, pts, fallbackColor] of smmaRows) {
    if (params[showKey] === false) continue;
    series.push(
      makeLineSeries(
        instanceId,
        key,
        `${def.shortName} ${key.toUpperCase()}`,
        paneId,
        'line',
        alignLinePoints(bars, pts),
        hexColor(params[colorKey], fallbackColor),
        clampWidth(params[widthKey], 2),
        { overlay: true },
      ),
    );
  }

  return { paneHint: 'price', series };
}

function buildStochastic(
  def: IndicatorDefinition,
  bars: readonly OHLCV[],
  candles: Candle[],
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = instanceId;
  const out = computeStochastic(candles, params);
  const series: SeriesSpec[] = [];

  if (params.stochShowMain !== false) {
    series.push(
      makeLineSeries(
        instanceId,
        'k',
        `${def.shortName} %K`,
        paneId,
        'line',
        alignLinePoints(bars, out.kSeries),
        hexColor(params.stochMainColor, '#26A69A'),
        clampWidth(params.stochMainWidth, 2),
      ),
    );
  }
  if (params.stochShowSignal !== false) {
    series.push(
      makeLineSeries(
        instanceId,
        'd',
        `${def.shortName} %D`,
        paneId,
        'line',
        alignLinePoints(bars, out.dSeries),
        hexColor(params.stochSignalColor, '#EF5350'),
        clampWidth(params.stochSignalWidth, 2),
      ),
    );
  }

  const lvlWidth = clampWidth(params.stochLevelsWidth ?? params.levelsWidth, 1);
  const priceLines: PriceLine[] = out.levels
    .filter((lv) => isFiniteNum(lv))
    .map((lv, i) => ({
      id: stableId(instanceId, `lvl_${i}`),
      paneId,
      price: lv,
      color: 'rgba(148,163,184,0.42)',
      lineStyle: 'dashed',
      width: lvlWidth,
      title: String(lv),
    }));

  return { paneHint: 'new', series, priceLines };
}

function buildVwap(
  bars: readonly OHLCV[],
  candles: Candle[],
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = 'price';
  const out = computeVwap(candles, params);
  const series: SeriesSpec[] = [];
  const fills: Fill[] = [];
  const lineW = clampWidth(params.vwapLineWidth, 2);
  const fillOpacity = clampNum(params.vwapFillOpacity, 0.1, 0, 0.6);

  if (params.vwapShowCenter !== false) {
    series.push(
      makeLineSeries(
        instanceId,
        'vwap',
        'VWAP',
        paneId,
        'line',
        alignLinePoints(bars, out.vwapSeries),
        hexColor(params.vwapColor, '#F5C970'),
        clampWidth(params.vwapCenterWidth, lineW),
        { overlay: true },
      ),
    );
  }

  const bands: Array<{
    key: string;
    showKey: string;
    upperKey: string;
    lowerKey: string;
    colorKey: string;
    fallbackColor: string;
    upperPts: LineValuePoint[];
    lowerPts: LineValuePoint[];
  }> = [
    {
      key: 'b1',
      showKey: 'vwapShowBand1',
      upperKey: 'vwapShowBand1Upper',
      lowerKey: 'vwapShowBand1Lower',
      colorKey: 'vwapBand1Color',
      fallbackColor: '#22C58B',
      upperPts: out.upper1Series,
      lowerPts: out.lower1Series,
    },
    {
      key: 'b2',
      showKey: 'vwapShowBand2',
      upperKey: 'vwapShowBand2Upper',
      lowerKey: 'vwapShowBand2Lower',
      colorKey: 'vwapBand2Color',
      fallbackColor: '#38BDF8',
      upperPts: out.upper2Series,
      lowerPts: out.lower2Series,
    },
    {
      key: 'b3',
      showKey: 'vwapShowBand3',
      upperKey: 'vwapShowBand3Upper',
      lowerKey: 'vwapShowBand3Lower',
      colorKey: 'vwapBand3Color',
      fallbackColor: '#A78BFA',
      upperPts: out.upper3Series,
      lowerPts: out.lower3Series,
    },
  ];

  for (const b of bands) {
    if (params[b.showKey] === false) continue;
    const color = hexColor(params[b.colorKey], b.fallbackColor);
    let upperId: string | null = null;
    let lowerId: string | null = null;
    if (params[b.upperKey] !== false) {
      const sp = makeLineSeries(
        instanceId,
        `${b.key}u`,
        `VWAP +${b.key.slice(1)}σ`,
        paneId,
        'line',
        alignLinePoints(bars, b.upperPts),
        color,
        1,
        { lineStyle: 'dashed', overlay: true },
      );
      series.push(sp);
      upperId = sp.id;
    }
    if (params[b.lowerKey] !== false) {
      const sp = makeLineSeries(
        instanceId,
        `${b.key}l`,
        `VWAP -${b.key.slice(1)}σ`,
        paneId,
        'line',
        alignLinePoints(bars, b.lowerPts),
        color,
        1,
        { lineStyle: 'dashed', overlay: true },
      );
      series.push(sp);
      lowerId = sp.id;
    }
    if (upperId && lowerId && fillOpacity > 0 && params.vwapShowFill !== false) {
      fills.push({
        id: stableId(instanceId, `fill_${b.key}`),
        paneId,
        fromSeriesId: upperId,
        toSeriesId: lowerId,
        color: withAlpha(color, fillOpacity),
        overlay: true,
      });
    }
  }

  return { paneHint: 'price', series, fills };
}

function buildVolumeProfile(
  bars: readonly OHLCV[],
  candles: Candle[],
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = 'price';
  if (bars.length === 0) return { paneHint: 'price', priceLines: [], boxes: [] };

  const lookback = Math.max(10, Math.round(clampNum(params.vpLookback, VOLUME_PROFILE_LOOKBACK, 10, 500)));
  const binCount = Math.max(14, Math.min(112, Math.round(clampNum(params.vpBinCount, 56, 14, 112))));
  const levelCount = Math.max(1, Math.min(12, Math.round(clampNum(params.vpLevelCount, 7, 1, 12))));
  const minNodeDistance = Math.max(1, Math.min(12, Math.round(clampNum(params.vpMinNodeDistance, 2, 1, 12))));

  const vp = calculateVolumeProfile(candles, {
    lookback,
    binCount,
    levelCount,
    minNodeDistance,
    relaxMinNodeDistance: Boolean(params.vpRelaxNodeDistance),
  });

  const pocColor = hexColor(params.vpPocColor, '#F5C970');
  const nodeColor = hexColor(params.vpNodeColor, '#38BDF8');
  const histColor = hexColor(params.vpHistogramColor, '#64748B');
  const histOpacity = clampNum(params.vpHistogramOpacity, 0.38, 0.08, 0.9);
  const pocWidth = clampWidth(params.vpPocLineWidth, 2);
  const nodeWidth = clampWidth(params.vpNodeLineWidth, 1);

  const priceLines: PriceLine[] = [];
  for (const lv of vp.controlLevels) {
    if (!isFiniteNum(lv.price)) continue;
    if (lv.isCanonicalPoc && params.vpShowPoc === false) continue;
    if (!lv.isCanonicalPoc && params.vpShowNodes === false) continue;
    priceLines.push({
      id: stableId(instanceId, `vp_lv_${lv.rank}`),
      paneId,
      price: lv.price,
      color: lv.isCanonicalPoc ? pocColor : withAlpha(nodeColor, 0.72),
      lineStyle: lv.isCanonicalPoc ? 'solid' : 'dashed',
      width: lv.isCanonicalPoc ? pocWidth : nodeWidth,
      title: params.vpShowLevelLabels === false ? undefined : lv.isCanonicalPoc ? 'POC' : `HVN ${lv.rank}`,
    });
  }

  const boxes: DrawingBox[] = [];
  if (vp.bins.length > 0 && vp.maxBinWeight > 0) {
    const endIdx = bars.length - 1;
    const windowBars = Math.min(lookback, bars.length);
    const maxWidthBars = Math.max(4, Math.floor(windowBars * clampNum(params.vpProfileWidthRatio, 0.24, 0.08, 0.5)));
    const rightTime = bars[endIdx].time;
    const stepMs = estimateBarStepMs(bars);

    for (let i = 0; i < vp.bins.length; i++) {
      const bin = vp.bins[i];
      if (!isFiniteNum(bin.low) || !isFiniteNum(bin.high) || bin.weight <= 0) continue;
      const ratio = Math.max(0.02, Math.min(1, bin.intensity));
      const spanBars = Math.max(1, Math.round(ratio * maxWidthBars));
      const leftTime = rightTime - spanBars * stepMs;
      const isPoc = vp.controlLevels.some((lv) => lv.isCanonicalPoc && lv.binIndex === bin.index);
      boxes.push({
        id: stableId(instanceId, `vp_bin_${bin.index}`),
        paneId,
        xloc: 'bar_time',
        left: leftTime,
        right: rightTime,
        top: bin.high,
        bottom: bin.low,
        extend: 'none',
        bgColor: isPoc ? withAlpha(pocColor, Math.min(0.85, histOpacity + 0.28)) : withAlpha(histColor, histOpacity),
        borderColor: isPoc ? withAlpha(pocColor, 0.85) : undefined,
        borderWidth: isPoc ? 1 : 0,
        borderStyle: 'solid',
        textSize: 'tiny',
        hAlign: 'right',
        vAlign: 'center',
        wrap: false,
        fontFamily: 'monospace',
        bold: false,
        italic: false,
        overlay: true,
      });
    }
  }

  return { paneHint: 'price', priceLines, boxes };
}

function zonePaletteFromParams(
  zone: PriceZone,
  params: Record<string, number | boolean | string>,
): { fill: string; border: string; label: string } {
  const isBull = zone.direction === 'bullish';
  switch (zone.kind) {
    case 'order-block': {
      const base = isBull
        ? hexColor(params.bullishObBaseColor, '#1E88A8')
        : hexColor(params.bearishObBaseColor, '#B03A6E');
      const strength = Number(isBull ? params.bullishObStrength ?? 100 : params.bearishObStrength ?? 100);
      const col = adjustColorIntensity(base, strength);
      return { fill: col, border: col, label: isBull ? 'OB+' : 'OB-' };
    }
    case 'breaker-block': {
      const base = isBull
        ? hexColor(params.bullishBreakerBaseColor, '#3A5FB0')
        : hexColor(params.bearishBreakerBaseColor, '#B8782E');
      const strength = Number(isBull ? params.bullishBbStrength ?? 100 : params.bearishBbStrength ?? 100);
      const col = adjustColorIntensity(base, strength);
      return { fill: col, border: col, label: isBull ? 'BB+' : 'BB-' };
    }
    case 'demand': {
      const col = adjustColorIntensity(hexColor(params.demandBaseColor, '#1FA38F'), Number(params.demandStrength ?? 100));
      return { fill: col, border: col, label: 'DEM' };
    }
    case 'supply': {
      const col = adjustColorIntensity(hexColor(params.supplyBaseColor, '#7B4FB5'), Number(params.supplyStrength ?? 100));
      return { fill: col, border: col, label: 'SUP' };
    }
    case 'fair-value-gap': {
      const base = isBull
        ? hexColor(params.bullishFvgBaseColor, '#3A8FBF')
        : hexColor(params.bearishFvgBaseColor, '#B5506A');
      const strength = Number(isBull ? params.bullishFvgStrength ?? 100 : params.bearishFvgStrength ?? 100);
      const col = adjustColorIntensity(base, strength);
      return { fill: col, border: col, label: isBull ? 'FVG+' : 'FVG-' };
    }
  }
}

function buildMarketStructureSmc(
  bars: readonly OHLCV[],
  candles: Candle[],
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = 'price';
  if (bars.length < 5) return { paneHint: 'price', boxes: [], lines: [], labels: [] };

  let smc: MarketStructureSmcOutput;
  try {
    smc = computeMarketStructureSmc(candles, params as Record<string, unknown>);
  } catch {
    return { paneHint: 'price', boxes: [], lines: [], labels: [] };
  }

  const showOrderBlocks = params.showOrderBlocks !== false;
  const showBreakerBlocks = params.showBreakerBlocks !== false;
  const showSupplyDemand = params.showSupplyDemand !== false;
  const showFvg = params.showFvg !== false;
  const showStructureLevels = params.showStructureLevels !== false;
  const showLiquidityLevels = params.showLiquidityLevels !== false;
  const showInternalStructure = params.showInternalStructure !== false;
  const anchorAtPivot = Boolean(params.anchorSwingLinesAtPivot ?? false);

  const fillAlpha = Math.max(0.05, Math.min(1, (100 - clampNum(params.zoneFillTransparency, 80, 0, 85)) / 100));
  const borderAlpha = Math.max(0.15, Math.min(1, (100 - clampNum(params.zoneBorderTransparency, 58, 0, 85)) / 100));
  const structAlpha = Math.max(0.15, Math.min(1, (100 - clampNum(params.structureLineTransparency, 40, 0, 85)) / 100));
  const liqAlpha = Math.max(0.15, Math.min(1, (100 - clampNum(params.liquidityLineTransparency, 45, 0, 85)) / 100));
  const borderWidth = Math.max(1, Math.min(4, Math.round(clampNum(params.zoneBorderWidth, 1, 1, 4))));
  const structureLineWidth = Math.max(1, Math.min(3, Math.round(clampNum(params.structureLineWidth, 1, 1, 3))));
  const liquidityLineWidth = Math.max(1, Math.min(4, Math.round(clampNum(params.liquidityLineWidth, 2, 1, 4))));
  const retainedPerDir = Math.max(40, Math.min(125, Math.round(clampNum(params.retainedStructureLines, 120, 40, 125))));
  const visualPadding = clampNum(params.visualPadding, 0.4, 0, 1);

  const colSwingHigh = adjustColorIntensity(
    hexColor(params.structureHighBaseColor, '#A03C8C'),
    Number(params.swingHighStrength ?? 100),
  );
  const colSwingLow = adjustColorIntensity(
    hexColor(params.structureLowBaseColor, '#2AA89C'),
    Number(params.swingLowStrength ?? 100),
  );
  const colLiqHigh = adjustColorIntensity(
    hexColor(params.liquidityHighBaseColor, '#B8963F'),
    Number(params.liquidityHighStrength ?? 100),
  );
  const colLiqLow = adjustColorIntensity(
    hexColor(params.liquidityLowBaseColor, '#2FA88C'),
    Number(params.liquidityLowStrength ?? 100),
  );

  const boxes: DrawingBox[] = [];
  const lines: DrawingLine[] = [];
  const labels: DrawingLabel[] = [];
  const stepMs = estimateBarStepMs(bars);
  const lastTime = bars[bars.length - 1].time;

  // Zones (OB, Breaker, Supply/Demand, FVG) honoring every category toggle
  const maxCore = Math.max(30, Math.min(100, Math.round(clampNum(params.maxZones, 80, 30, 100))));
  const maxFvg = Math.max(5, Math.min(60, Math.round(clampNum(params.maxFvgZones, 30, 5, 60))));
  const visibleZones = smc.zones
    .filter((z) => {
      if (z.status === 'invalidated' || z.status === 'expired') return false;
      if (z.kind === 'order-block') return showOrderBlocks;
      if (z.kind === 'breaker-block') return showBreakerBlocks;
      if (z.kind === 'demand' || z.kind === 'supply') return showSupplyDemand;
      if (z.kind === 'fair-value-gap') return showFvg;
      return true;
    })
    .slice(-(maxCore + maxFvg));

  for (const z of visibleZones) {
    if (!isFiniteNum(z.low) || !isFiniteNum(z.high)) continue;
    const pal = zonePaletteFromParams(z, params);
    const leftTime = z.sourceIndex >= 0 && z.sourceIndex < bars.length
      ? barTimeMsAt(bars, z.sourceIndex)
      : toEpochMs(z.createdTime);
    const rightTime = z.status === 'active' || z.status === 'touched'
      ? lastTime + stepMs * 4
      : barTimeMsAt(bars, z.mitigatedAt ?? z.createdAt);
    const dim = z.status === 'mitigated' ? 0.55 : 1;
    const rawHigh = Math.max(z.high, z.low);
    const rawLow = Math.min(z.high, z.low);
    const height = Math.max(0, rawHigh - rawLow);
    const pad = height > 0 ? height * visualPadding * 0.25 : 0;

    boxes.push({
      id: stableId(instanceId, `zone_${z.id}`),
      paneId,
      xloc: 'bar_time',
      left: leftTime,
      right: Math.max(rightTime, leftTime + stepMs),
      top: rawHigh + pad,
      bottom: rawLow - pad,
      extend: 'none',
      bgColor: withAlpha(pal.fill, fillAlpha * dim),
      borderColor: withAlpha(pal.border, borderAlpha * dim),
      borderWidth,
      borderStyle: z.kind === 'fair-value-gap' ? 'dashed' : 'solid',
      text: pal.label,
      textColor: withAlpha(pal.border, Math.min(1, borderAlpha + 0.25)),
      textSize: 'tiny',
      hAlign: 'right',
      vAlign: 'top',
      wrap: false,
      fontFamily: 'monospace',
      bold: true,
      italic: false,
      overlay: true,
    });
  }

  // Structure Lines (Swing High/Low) respecting retainedStructureLines, anchorSwingLinesAtPivot & custom colors
  if (showStructureLevels) {
    const highs = smc.structureLines.filter((sl) => sl.kind === 'swing-high').slice(-retainedPerDir);
    const lows = smc.structureLines.filter((sl) => sl.kind === 'swing-low').slice(-retainedPerDir);
    for (const sl of [...highs, ...lows]) {
      if (!isFiniteNum(sl.price)) continue;
      const x1 = toEpochMs(anchorAtPivot ? sl.startTime : sl.confirmedTime);
      const x2 = sl.endTime ? toEpochMs(sl.endTime) : lastTime;
      const color = sl.kind === 'swing-high' ? colSwingHigh : colSwingLow;
      lines.push({
        id: stableId(instanceId, `sl_${sl.id}`),
        paneId,
        xloc: 'bar_time',
        x1,
        y1: sl.price,
        x2: Math.max(x2, x1 + stepMs),
        y2: sl.price,
        extend: 'none',
        color: withAlpha(color, structAlpha),
        invisible: false,
        width: structureLineWidth,
        style: sl.endReason === 'broken' ? 'dashed' : 'solid',
        arrowLeft: false,
        arrowRight: false,
        overlay: true,
      });
    }
  }

  // Structure Events (BOS / CHoCH) — styled with user structure colors & width
  if (showStructureLevels) {
    for (const ev of smc.structureEvents.slice(-28)) {
      if (!isFiniteNum(ev.level)) continue;
      const x1 = barTimeMsAt(bars, ev.levelIndex);
      const x2 = toEpochMs(ev.time);
      const color = ev.direction === 'bullish' ? colSwingLow : colSwingHigh;
      lines.push({
        id: stableId(instanceId, `ev_${ev.id}`),
        paneId,
        xloc: 'bar_time',
        x1,
        y1: ev.level,
        x2: Math.max(x2, x1 + stepMs),
        y2: ev.level,
        extend: 'none',
        color: withAlpha(color, structAlpha),
        invisible: false,
        width: ev.kind === 'CHoCH' ? Math.min(3, structureLineWidth + 1) : structureLineWidth,
        style: ev.kind === 'CHoCH' ? 'solid' : 'dashed',
        arrowLeft: false,
        arrowRight: false,
        overlay: true,
      });
      labels.push({
        id: stableId(instanceId, `evl_${ev.id}`),
        paneId,
        xloc: 'bar_time',
        x: Math.round((x1 + Math.max(x2, x1)) / 2),
        y: ev.level,
        yloc: 'price',
        text: ev.kind === 'INITIAL_BREAK' ? 'BOS' : ev.kind,
        style: ev.direction === 'bullish' ? 'label_down' : 'label_up',
        color: withAlpha(color, Math.min(0.95, structAlpha + 0.15)),
        textColor: '#0B0B0D',
        size: 'tiny',
        textAlign: 'center',
        fontFamily: 'monospace',
        overlay: true,
      });
    }
  }

  // Internal Structure Events
  if (showInternalStructure) {
    for (const iev of smc.internalStructureEvents.slice(-18)) {
      if (!isFiniteNum(iev.level)) continue;
      const x = toEpochMs(iev.time);
      const color = iev.direction === 'bullish' ? colSwingLow : colSwingHigh;
      labels.push({
        id: stableId(instanceId, `iev_${iev.id}`),
        paneId,
        xloc: 'bar_time',
        x,
        y: iev.level,
        yloc: 'price',
        text: `i${iev.kind === 'INITIAL_BREAK' ? 'BOS' : iev.kind}`,
        style: 'none',
        textColor: withAlpha(color, Math.min(0.95, structAlpha + 0.1)),
        size: 'tiny',
        textAlign: 'center',
        fontFamily: 'monospace',
        overlay: true,
      });
    }
  }

  // Liquidity Levels (EQH / EQL) honoring custom colors, strength, width & transparency
  if (showLiquidityLevels) {
    for (const liq of smc.liquidityLevels.slice(-30)) {
      if (!isFiniteNum(liq.price)) continue;
      const x1 = barTimeMsAt(bars, liq.firstPivotIndex);
      const x2 = barTimeMsAt(bars, liq.secondPivotIndex);
      const color = liq.kind === 'equal-high' ? colLiqHigh : colLiqLow;
      lines.push({
        id: stableId(instanceId, `liq_${liq.id}`),
        paneId,
        xloc: 'bar_time',
        x1,
        y1: liq.price,
        x2: Math.max(x2, x1 + stepMs),
        y2: liq.price,
        extend: 'none',
        color: withAlpha(color, liqAlpha),
        invisible: false,
        width: liquidityLineWidth,
        style: 'dashed',
        arrowLeft: false,
        arrowRight: false,
        overlay: true,
      });
      labels.push({
        id: stableId(instanceId, `liql_${liq.id}`),
        paneId,
        xloc: 'bar_time',
        x: Math.max(x2, x1),
        y: liq.price,
        yloc: 'price',
        text: liq.kind === 'equal-high' ? 'EQH' : 'EQL',
        style: 'none',
        textColor: withAlpha(color, Math.min(1, liqAlpha + 0.2)),
        size: 'tiny',
        textAlign: 'right',
        fontFamily: 'monospace',
        overlay: true,
      });
    }
  }

  return { paneHint: 'price', boxes, lines, labels };
}

function toneColor(
  tone: MomentumTone,
  palette: Record<MomentumTone, string>,
): string {
  return palette[tone] ?? palette.NEUTRAL ?? '#A9BCE0';
}

function buildSqueezeMomentum(
  def: IndicatorDefinition,
  bars: readonly OHLCV[],
  candles: Candle[],
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = instanceId;
  const out = computeSqueezeMomentum(candles, params);
  if (!out.settings.full.enabled) {
    return { paneHint: 'new', series: [], lines: [], labels: [], priceLines: [] };
  }
  const series: SeriesSpec[] = [];
  const lines: DrawingLine[] = [];
  const labels: DrawingLabel[] = [];

  // Map output points by epoch seconds
  const bySec = new Map<number, (typeof out.points)[number]>();
  for (const pt of out.points) {
    bySec.set(toEpochSec(pt.time), pt);
  }

  // 1. Synthetic TRM Momentum Candles (aligned 1:1 with bars, honoring body/wick/border transparency)
  if (out.settings.full.showMomentumCandles) {
    const bodyAlpha = 1 - Math.max(0, Math.min(85, out.settings.full.candleBodyTransparency)) / 100;
    const wickAlpha = 1 - Math.max(0, Math.min(85, out.settings.full.candleWickTransparency)) / 100;
    const borderAlpha = 1 - Math.max(0, Math.min(85, out.settings.full.candleBorderTransparency)) / 100;
    const synthBars: OHLCV[] = new Array(bars.length);
    const barColors: Array<CandleBarColor | null> = new Array(bars.length);

    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const fp = bySec.get(toEpochSec(b.time))?.full;
      const mc = fp?.momentumCandle;
      if (
        mc &&
        isFiniteNum(mc.open) &&
        isFiniteNum(mc.high) &&
        isFiniteNum(mc.low) &&
        isFiniteNum(mc.close)
      ) {
        synthBars[i] = {
          time: b.time,
          open: mc.open,
          high: mc.high,
          low: mc.low,
          close: mc.close,
        };
        const baseColor =
          fp.tone === 'BULL_STRONG'
            ? out.fullColors.bullStrong
            : fp.tone === 'BULL_WEAK'
              ? out.fullColors.bullWeak
              : fp.tone === 'BEAR_STRONG'
                ? out.fullColors.bearStrong
                : fp.tone === 'BEAR_RECOVERY'
                  ? out.fullColors.bearRecovery
                  : out.fullColors.neutral;
        barColors[i] = {
          color: withAlpha(baseColor, bodyAlpha),
          wickColor: withAlpha(baseColor, wickAlpha),
          borderColor: withAlpha(baseColor, borderAlpha),
        };
      } else {
        synthBars[i] = { time: b.time, open: NaN, high: NaN, low: NaN, close: NaN };
        barColors[i] = null;
      }
    }

    series.push({
      id: stableId(instanceId, 'trm_candles'),
      title: `${def.shortName}`,
      paneId,
      kind: 'candle',
      bars: synthBars,
      style: {
        up: out.fullColors.bullStrong,
        down: out.fullColors.bearStrong,
      },
      barColors,
    });
  }

  // 2. Step line
  if (out.settings.full.showStepLine) {
    const stepPts: SeriesPoint[] = bars.map((b) => {
      const v = bySec.get(toEpochSec(b.time))?.full?.stepLine;
      return { time: b.time, value: isFiniteNum(v) ? v : null };
    });
    series.push(
      makeLineSeries(
        instanceId,
        'step',
        'Step',
        paneId,
        'step',
        stepPts,
        out.fullColors.step,
        clampWidth(params.sqzAStepLineWidth, 2),
      ),
    );
  }

  // 3. MA line
  if (out.settings.full.showMA) {
    const maPts: SeriesPoint[] = bars.map((b) => {
      const v = bySec.get(toEpochSec(b.time))?.full?.ma;
      return { time: b.time, value: isFiniteNum(v) ? v : null };
    });
    series.push(
      makeLineSeries(
        instanceId,
        'ma',
        'MA',
        paneId,
        'line',
        maPts,
        out.fullColors.ma,
        clampWidth(params.sqzAMaLineWidth, 2),
      ),
    );
  }

  // 4. Squeeze dots at zero line
  if (out.settings.full.showSqueezeDots) {
    const dotPts: SeriesPoint[] = bars.map((b) => {
      const fp = bySec.get(toEpochSec(b.time))?.full;
      if (!fp) return { time: b.time, value: null };
      const dotColor =
        fp.squeeze === 'ON'
          ? out.fullColors.squeezeOn
          : fp.squeeze === 'OFF'
            ? out.fullColors.squeezeOff
            : out.fullColors.squeezeNeutral;
      return { time: b.time, value: 0, color: dotColor };
    });
    series.push(
      makeLineSeries(
        instanceId,
        'sqz_dots',
        'Squeeze',
        paneId,
        'circles',
        dotPts,
        out.fullColors.squeezeNeutral,
        2,
      ),
    );
  }

  // 5. ZigZag + Swing/Structure events in pane
  if (out.structure) {
    if (out.settings.full.showZigZag !== false && out.structure.zigZag.length >= 2) {
      const zzW = Math.max(0.5, Math.min(5, clampNum(params.sqzAZigZagWidth, 1.8, 0.5, 5)));
      for (let i = 1; i < out.structure.zigZag.length; i++) {
        const a = out.structure.zigZag[i - 1];
        const b = out.structure.zigZag[i];
        if (!isFiniteNum(a.price) || !isFiniteNum(b.price)) continue;
        lines.push({
          id: stableId(instanceId, `zz_${i}`),
          paneId,
          xloc: 'bar_time',
          x1: toEpochMs(a.pivotTime),
          y1: a.price,
          x2: toEpochMs(b.pivotTime),
          y2: b.price,
          extend: 'none',
          color: withAlpha(out.fullColors.zigZag, 0.85),
          invisible: false,
          width: zzW,
          style: 'solid',
          arrowLeft: false,
          arrowRight: false,
        });
      }
    }

    if (out.settings.full.showMarketStructure !== false) {
      for (const pv of out.structure.pivots.slice(-24)) {
        if (!isFiniteNum(pv.price)) continue;
        labels.push({
          id: stableId(instanceId, `pv_${pv.id}`),
          paneId,
          xloc: 'bar_time',
          x: toEpochMs(pv.pivotTime),
          y: pv.price,
          yloc: 'price',
          text: pv.tag,
          style: 'none',
          textColor: pv.kind === 'swing-high' ? out.fullColors.swingHigh : out.fullColors.swingLow,
          size: 'tiny',
          textAlign: 'center',
          fontFamily: 'monospace',
        });
      }

      for (const ev of out.structure.structureEvents.slice(-18)) {
        if (!isFiniteNum(ev.level)) continue;
        const x2 = toEpochMs(ev.time);
        const x1 = ev.levelIndex >= 0 && ev.levelIndex < bars.length
          ? barTimeMsAt(bars, ev.levelIndex)
          : x2 - estimateBarStepMs(bars) * 6;
        const color = ev.direction === 'bullish' ? out.fullColors.bullStrong : out.fullColors.bearStrong;
        lines.push({
          id: stableId(instanceId, `sqz_ev_${ev.id}`),
          paneId,
          xloc: 'bar_time',
          x1,
          y1: ev.level,
          x2,
          y2: ev.level,
          extend: 'none',
          color: withAlpha(color, 0.85),
          invisible: false,
          width: 1,
          style: ev.kind === 'CHoCH' ? 'solid' : 'dashed',
          arrowLeft: false,
          arrowRight: false,
        });
        labels.push({
          id: stableId(instanceId, `sqz_evl_${ev.id}`),
          paneId,
          xloc: 'bar_time',
          x: Math.round((x1 + x2) / 2),
          y: ev.level,
          yloc: 'price',
          text: ev.kind === 'INITIAL_BREAK' ? 'BOS' : ev.kind,
          style: 'none',
          textColor: color,
          size: 'tiny',
          textAlign: 'center',
          fontFamily: 'monospace',
        });
      }
    }
  }

  const priceLines: PriceLine[] = [
    {
      id: stableId(instanceId, 'zero'),
      paneId,
      price: 0,
      color: 'rgba(148,163,184,0.35)',
      lineStyle: 'dotted',
      width: 1,
    },
  ];

  return { paneHint: 'new', series, lines, labels, priceLines };
}

function buildTrmArray(
  bars: readonly OHLCV[],
  candles: Candle[],
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = 'price';
  const out = computeTrmArray(candles, params);
  const boxes: DrawingBox[] = [];
  const backgrounds: Background[] = [];
  if (!out.settings.enabled || bars.length === 0 || out.points.length === 0) {
    return { paneHint: 'price', boxes, backgrounds };
  }

  const stepMs = estimateBarStepMs(bars);
  const halfStep = Math.max(1, Math.floor(stepMs * 0.45));
  const opacity = clampNum(out.settings.opacity, 0.68, 0, 0.9);
  const showHighlight = out.settings.showHighlights;
  const showGlow = out.settings.showGlow;
  const hlColor = hexColor(out.settings.highlightColor, '#E9FCFF');
  const hlOpacity = clampNum(out.settings.highlightOpacity, 0.48, 0, 0.9);

  // Limit ribbon boxes to the newest 180 bars to keep rendering crisp and 60fps
  const bySec = new Map<number, (typeof out.points)[number]>();
  for (const p of out.points) bySec.set(toEpochSec(p.time), p);

  const startIdx = Math.max(0, bars.length - 180);
  for (let i = startIdx; i < bars.length; i++) {
    const b = bars[i];
    const pt = bySec.get(toEpochSec(b.time));
    const arr = pt?.trmArray;
    if (!pt || !arr) continue;
    if (!isFiniteNum(arr.base) || !isFiniteNum(arr.tip)) continue;

    const c = toneColor(pt.tone, out.colors);
    const top = Math.max(arr.base, arr.tip);
    const bot = Math.min(arr.base, arr.tip);
    if (top - bot <= 0) continue;

    // Optional outer glow halo (trmShowGlow)
    if (showGlow && opacity > 0) {
      const glowPad = (top - bot) * 0.14;
      boxes.push({
        id: stableId(instanceId, `trm_glow_${i}`),
        paneId,
        xloc: 'bar_time',
        left: b.time - halfStep,
        right: b.time + halfStep,
        top: top + glowPad,
        bottom: bot - glowPad,
        extend: 'none',
        bgColor: withAlpha(c, opacity * 0.22),
        borderColor: undefined,
        borderWidth: 0,
        borderStyle: 'solid',
        textSize: 'tiny',
        hAlign: 'center',
        vAlign: 'center',
        wrap: false,
        fontFamily: 'default',
        bold: false,
        italic: false,
        overlay: true,
      });
    }

    // Core Liquid Glass fill layers (base -> layer1 -> tip)
    if (opacity > 0) {
      boxes.push({
        id: stableId(instanceId, `trm_${i}`),
        paneId,
        xloc: 'bar_time',
        left: b.time - halfStep,
        right: b.time + halfStep,
        top,
        bottom: bot,
        extend: 'none',
        bgColor: withAlpha(c, opacity * 0.52),
        borderColor: undefined,
        borderWidth: 0,
        borderStyle: 'solid',
        textSize: 'tiny',
        hAlign: 'center',
        vAlign: 'center',
        wrap: false,
        fontFamily: 'default',
        bold: false,
        italic: false,
        overlay: true,
      });
      if (isFiniteNum(arr.layer1)) {
        const l1Top = Math.max(arr.layer1, arr.tip);
        const l1Bot = Math.min(arr.layer1, arr.tip);
        if (l1Top > l1Bot) {
          boxes.push({
            id: stableId(instanceId, `trm_l1_${i}`),
            paneId,
            xloc: 'bar_time',
            left: b.time - halfStep,
            right: b.time + halfStep,
            top: l1Top,
            bottom: l1Bot,
            extend: 'none',
            bgColor: withAlpha(c, Math.min(0.95, opacity * 0.42)),
            borderColor: undefined,
            borderWidth: 0,
            borderStyle: 'solid',
            textSize: 'tiny',
            hAlign: 'center',
            vAlign: 'center',
            wrap: false,
            fontFamily: 'default',
            bold: false,
            italic: false,
            overlay: true,
          });
        }
      }
    }

    // Specular highlight sheen (trmShowHighlights / trmHighlightColor / trmHighlightOpacity)
    if (showHighlight && hlOpacity > 0 && isFiniteNum(arr.sheen) && isFiniteNum(arr.layer2)) {
      const sTop = Math.max(arr.layer2, arr.tip);
      const sBot = Math.min(arr.layer2, arr.tip);
      if (sTop > sBot) {
        boxes.push({
          id: stableId(instanceId, `trm_hi_${i}`),
          paneId,
          xloc: 'bar_time',
          left: b.time - halfStep,
          right: b.time + halfStep,
          top: sTop,
          bottom: sBot,
          extend: 'none',
          bgColor: withAlpha(hlColor, hlOpacity * 0.5),
          borderColor: undefined,
          borderWidth: 0,
          borderStyle: 'solid',
          textSize: 'tiny',
          hAlign: 'center',
          vAlign: 'center',
          wrap: false,
          fontFamily: 'default',
          bold: false,
          italic: false,
          overlay: true,
        });
      }
    }
  }

  return { paneHint: 'price', boxes, backgrounds };
}

function buildHorizontalLines(
  params: Record<string, number | boolean | string>,
  instanceId: string,
): NativeIndicatorOutput {
  const paneId = 'price';
  const raw = typeof params.hlLevels === 'string' ? params.hlLevels : '';
  const width = clampWidth(params.hlLineWidth, 2);
  const color = hexColor(params.hlColor, '#38BDF8');

  const seen = new Set<string>();
  const priceLines: PriceLine[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const price = Number(trimmed);
    if (!Number.isFinite(price) || price <= 0) continue;
    const key = price.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    priceLines.push({
      id: stableId(instanceId, `hl_${key}`),
      paneId,
      price,
      color,
      lineStyle: 'solid',
      width,
      title: trimmed,
    });
    if (priceLines.length >= 24) break;
  }

  return { paneHint: 'price', priceLines };
}

// ---- Unified pure dispatcher (used by Vela & automated tests) ---------------

export function buildClassicIndicatorOutput(
  id: IndicatorId,
  bars: readonly OHLCV[],
  rawParams: Record<string, InputValue | number | boolean | string> | undefined,
  instanceId: string,
): NativeIndicatorOutput {
  const def = INDICATOR_BY_ID.get(id);
  if (!def) {
    return { paneHint: 'price', series: [] };
  }
  const params = sanitizeParams(def, rawParams);
  if (bars.length === 0) {
    return {
      paneHint: def.category === 'overlay' ? 'price' : 'new',
      series: [],
      priceLines: [],
    };
  }

  const candles = ohlcvToCandles(bars);

  switch (id) {
    case 'squeeze_momentum':
      return buildSqueezeMomentum(def, bars, candles, params, instanceId);
    case 'trm_array':
      return buildTrmArray(bars, candles, params, instanceId);
    case 'bb_4smma':
      return buildBb4Smma(def, bars, candles, params, instanceId);
    case 'stochastic':
      return buildStochastic(def, bars, candles, params, instanceId);
    case 'vwap':
      return buildVwap(bars, candles, params, instanceId);
    case 'volume_profile':
      return buildVolumeProfile(bars, candles, params, instanceId);
    case 'market_structure_smc':
      return buildMarketStructureSmc(bars, candles, params, instanceId);
    case 'horizontal_lines':
      return buildHorizontalLines(params, instanceId);
    default:
      if (QUANT_OVERLAY_IDS.has(id)) {
        return buildQuantOverlay(def, bars, candles, params, instanceId);
      }
      if (QUANT_PANE_IDS.has(id)) {
        return buildQuantPane(def, bars, candles, params, instanceId);
      }
      return {
        paneHint: def.category === 'overlay' ? 'price' : 'new',
        series: [],
      };
  }
}

// ---- Vela InputSchema builder -----------------------------------------------

const PRICE_SOURCE_OPTIONS = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'hlcc4'];

interface CustomInputMeta {
  title?: string;
  min?: number;
  max?: number;
  step?: number;
  group?: string;
  tab?: string;
  options?: string[];
}

const CUSTOM_INPUT_META: Record<string, CustomInputMeta> = {
  // ---- TRM Candles (squeeze_momentum) ----
  sqzAEnabled: { title: 'Aktifkan Panel TRM Candles', tab: 'Parameter', group: 'Engine' },
  sqzALength: { title: 'TRM Length', min: 2, max: 350, step: 1, tab: 'Parameter', group: 'Engine' },
  sqzABbMult: { title: 'BB Multiplier', min: 0.1, max: 20, step: 0.1, tab: 'Parameter', group: 'Engine' },
  sqzAKcMult: { title: 'KC Multiplier', min: 0.1, max: 20, step: 0.1, tab: 'Parameter', group: 'Engine' },
  sqzAMaLength: { title: 'Step MA Length', min: 1, max: 350, step: 1, tab: 'Parameter', group: 'Engine' },
  sqzAStepAtrFactor: { title: 'Step ATR Factor', min: 0.001, max: 5, step: 0.01, tab: 'Parameter', group: 'Engine' },
  sqzAShowMomentumCandles: { title: 'Tampilkan Momentum Candles', tab: 'Parameter', group: 'Komponen Plot' },
  sqzACandleWickFactor: { title: 'Wick / Body Ratio', min: 0, max: 1, step: 0.02, tab: 'Parameter', group: 'Komponen Plot' },
  sqzAMinimumWickFactor: { title: 'Minimum Wick Ratio', min: 0, max: 0.5, step: 0.01, tab: 'Parameter', group: 'Komponen Plot' },
  sqzACandleBodyTransparency: { title: 'Transparansi Body (%)', min: 0, max: 85, step: 1, tab: 'Gaya', group: 'Transparansi Candle' },
  sqzACandleWickTransparency: { title: 'Transparansi Wick (%)', min: 0, max: 85, step: 1, tab: 'Gaya', group: 'Transparansi Candle' },
  sqzACandleBorderTransparency: { title: 'Transparansi Border (%)', min: 0, max: 85, step: 1, tab: 'Gaya', group: 'Transparansi Candle' },
  sqzAShowStepLine: { title: 'Tampilkan Step Line', tab: 'Parameter', group: 'Komponen Plot' },
  sqzAShowMA: { title: 'Tampilkan MA Line', tab: 'Parameter', group: 'Komponen Plot' },
  sqzAShowSqueezeDots: { title: 'Tampilkan Squeeze Dots', tab: 'Parameter', group: 'Komponen Plot' },
  sqzAShowZigZag: { title: 'Tampilkan ZigZag', tab: 'Parameter', group: 'Komponen Plot' },
  sqzAShowMarketStructure: { title: 'Tampilkan Market Structure (BOS/CHoCH)', tab: 'Parameter', group: 'Komponen Plot' },
  sqzAZigZagColor: { title: 'Warna Garis ZigZag', tab: 'Gaya', group: 'ZigZag & Struktur' },
  sqzASwingHighColor: { title: 'Warna Swing High (> 0)', tab: 'Gaya', group: 'ZigZag & Struktur' },
  sqzASwingLowColor: { title: 'Warna Swing Low (< 0)', tab: 'Gaya', group: 'ZigZag & Struktur' },
  sqzAZigZagWidth: { title: 'Tebal Garis ZigZag (px)', min: 0.5, max: 5, step: 0.1, tab: 'Gaya', group: 'ZigZag & Struktur' },
  sqzAStepLineWidth: { title: 'Tebal Step Line (px)', min: 1, max: 5, step: 1, tab: 'Gaya', group: 'ZigZag & Struktur' },
  sqzAMaLineWidth: { title: 'Tebal MA Line (px)', min: 1, max: 5, step: 1, tab: 'Gaya', group: 'ZigZag & Struktur' },
  sqzABullStrongColor: { title: 'Bull Strong', tab: 'Gaya', group: 'Palet Momentum' },
  sqzABullWeakColor: { title: 'Bull Weak', tab: 'Gaya', group: 'Palet Momentum' },
  sqzABearStrongColor: { title: 'Bear Strong', tab: 'Gaya', group: 'Palet Momentum' },
  sqzABearRecoveryColor: { title: 'Bear Recovery', tab: 'Gaya', group: 'Palet Momentum' },
  sqzANeutralColor: { title: 'Neutral', tab: 'Gaya', group: 'Palet Momentum' },
  sqzAStepColor: { title: 'Step Line', tab: 'Gaya', group: 'Palet Momentum' },
  sqzAMaColor: { title: 'MA Line', tab: 'Gaya', group: 'Palet Momentum' },
  sqzASqueezeOnColor: { title: 'Squeeze ON Dot', tab: 'Gaya', group: 'Palet Momentum' },
  sqzASqueezeOffColor: { title: 'Squeeze OFF Dot', tab: 'Gaya', group: 'Palet Momentum' },
  sqzASqueezeNeutralColor: { title: 'Squeeze Neutral Dot', tab: 'Gaya', group: 'Palet Momentum' },

  // ---- TRM Array (trm_array) ----
  trmEnabled: { title: 'Aktifkan TRM Array', tab: 'Parameter', group: 'Engine' },
  trmLength: { title: 'TRM Array Length', min: 2, max: 350, step: 1, tab: 'Parameter', group: 'Engine' },
  trmBbMult: { title: 'BB Multiplier Array', min: 0.1, max: 20, step: 0.1, tab: 'Parameter', group: 'Engine' },
  trmKcMult: { title: 'KC Multiplier Array', min: 0.1, max: 20, step: 0.1, tab: 'Parameter', group: 'Engine' },
  trmHeightAtr: { title: 'Array Height (ATR)', min: 0.05, max: 1.5, step: 0.05, tab: 'Parameter', group: 'Gelombang' },
  trmOpacity: { title: 'Array Fill Opacity', min: 0, max: 0.9, step: 0.01, tab: 'Parameter', group: 'Gelombang' },
  trmSmoothing: { title: 'Momentum Smoothing', min: 1, max: 20, step: 1, tab: 'Parameter', group: 'Gelombang' },
  trmSensitivity: { title: 'Momentum Sensitivity', min: 0.5, max: 12, step: 0.5, tab: 'Parameter', group: 'Gelombang' },
  trmMinimumStrength: { title: 'Minimum Wave Strength', min: 0, max: 0.75, step: 0.05, tab: 'Parameter', group: 'Gelombang' },
  trmShowHighlights: { title: 'Tampilkan Glass Highlights', tab: 'Gaya', group: 'Efek Kaca & Glow' },
  trmHighlightColor: { title: 'Warna Highlight', tab: 'Gaya', group: 'Efek Kaca & Glow' },
  trmHighlightOpacity: { title: 'Opasitas Highlight', min: 0, max: 0.9, step: 0.05, tab: 'Gaya', group: 'Efek Kaca & Glow' },
  trmShowGlow: { title: 'Tampilkan Outer Glow', tab: 'Gaya', group: 'Efek Kaca & Glow' },
  trmBullStrongColor: { title: 'Bull Strong', tab: 'Gaya', group: 'Palet Tone' },
  trmBullWeakColor: { title: 'Bull Weak', tab: 'Gaya', group: 'Palet Tone' },
  trmBearStrongColor: { title: 'Bear Strong', tab: 'Gaya', group: 'Palet Tone' },
  trmBearRecoveryColor: { title: 'Bear Recovery', tab: 'Gaya', group: 'Palet Tone' },
  trmNeutralColor: { title: 'Neutral', tab: 'Gaya', group: 'Palet Tone' },

  // ---- SMC Pro (market_structure_smc) ----
  swingLeft: { title: 'Swing Kiri (bar)', min: 1, max: 30, step: 1, tab: 'Deteksi', group: 'Struktur Eksternal' },
  swingRight: { title: 'Swing Kanan (bar)', min: 1, max: 30, step: 1, tab: 'Deteksi', group: 'Struktur Eksternal' },
  atrPeriod: { title: 'Periode ATR Wilder', min: 1, max: 200, step: 1, tab: 'Deteksi', group: 'Struktur Eksternal' },
  breakBufferAtr: { title: 'Buffer BOS / CHoCH (ATR)', min: 0, max: 5, step: 0.01, tab: 'Deteksi', group: 'Struktur Eksternal' },
  displacementAtr: { title: 'Displacement Minimum (ATR)', min: 0.1, max: 10, step: 0.05, tab: 'Deteksi', group: 'Struktur Eksternal' },
  minBodyFraction: { title: 'Body Fraction Minimum', min: 0, max: 1, step: 0.01, tab: 'Deteksi', group: 'Struktur Eksternal' },
  obLookback: { title: 'Batas Pencarian OB (bar)', min: 1, max: 200, step: 1, tab: 'Deteksi', group: 'Struktur Eksternal' },
  obMaxDisplacementBars: { title: 'Maks. Jarak OB ke Displacement', min: 1, max: 20, step: 1, tab: 'Deteksi', group: 'Struktur Eksternal' },
  minimumZoneQuality: { title: 'Kualitas Zona Minimum (0–100)', min: 0, max: 100, step: 5, tab: 'Deteksi', group: 'Struktur Eksternal' },
  baseMinBars: { title: 'Panjang Minimum Base', min: 1, max: 12, step: 1, tab: 'Base', group: 'Lifecycle Zona' },
  baseMaxBars: { title: 'Panjang Maksimum Base', min: 2, max: 20, step: 1, tab: 'Base', group: 'Lifecycle Zona' },
  baseRangeAtr: { title: 'Maks. Range Base (ATR)', min: 0.1, max: 10, step: 0.05, tab: 'Base', group: 'Lifecycle Zona' },
  baseMaxAvgBodyFraction: { title: 'Maks. Rata-rata Body Base', min: 0, max: 1, step: 0.01, tab: 'Base', group: 'Lifecycle Zona' },
  zoneInvalidationBufferAtr: { title: 'Buffer Invalidasi Zona (ATR)', min: 0, max: 5, step: 0.01, tab: 'Base', group: 'Lifecycle Zona' },
  mitigationDepth: { title: 'Kedalaman Mitigasi (0–1)', min: 0, max: 1, step: 0.01, tab: 'Base', group: 'Lifecycle Zona' },
  maxZoneAge: { title: 'Maks. Umur Zona (bar)', min: 10, max: 349, step: 1, tab: 'Base', group: 'Lifecycle Zona' },
  maxZones: { title: 'Maks. Zona Inti OB/BB/SD', min: 30, max: 100, step: 1, tab: 'Base', group: 'Lifecycle Zona' },
  dedupeOverlap: { title: 'Ambang Deduplikasi Overlap', min: 0, max: 1, step: 0.01, tab: 'Base', group: 'Lifecycle Zona' },
  volumeMode: { title: 'Asal Data Volume', options: ['Unknown', 'Trade Volume', 'Tick Volume', 'No Volume'], tab: 'Base', group: 'Lifecycle Zona' },
  visualPadding: { title: 'Padding Visual Zona per Sisi', min: 0, max: 1, step: 0.05, tab: 'Base', group: 'Lifecycle Zona' },
  showInternalStructure: { title: 'Aktifkan Struktur Internal', tab: 'Internal', group: 'Internal Structure' },
  internalSwingLeft: { title: 'Internal Swing Kiri', min: 1, max: 15, step: 1, tab: 'Internal', group: 'Internal Structure' },
  internalSwingRight: { title: 'Internal Swing Kanan', min: 1, max: 15, step: 1, tab: 'Internal', group: 'Internal Structure' },
  showStructureLevels: { title: 'Tampilkan Swing High / Low', tab: 'Internal', group: 'External Swing' },
  anchorSwingLinesAtPivot: { title: 'Mulai Garis dari Pivot Asal', tab: 'Internal', group: 'External Swing' },
  retainedStructureLines: { title: 'Garis Tersimpan per Arah', min: 40, max: 125, step: 1, tab: 'Internal', group: 'External Swing' },
  showLiquidityLevels: { title: 'Tampilkan Pool EQH / EQL', tab: 'Internal', group: 'Likuiditas' },
  equalLevelToleranceAtr: { title: 'Toleransi Equal-Level (ATR)', min: 0.01, max: 1, step: 0.01, tab: 'Internal', group: 'Likuiditas' },
  liquiditySweepBufferAtr: { title: 'Buffer Sweep (ATR)', min: 0, max: 1, step: 0.01, tab: 'Internal', group: 'Likuiditas' },
  maxLiquidityPoolAge: { title: 'Umur Maks. Pool (bar)', min: 10, max: 349, step: 1, tab: 'Internal', group: 'Likuiditas' },
  maxPivotPairDistance: { title: 'Jarak Maks. Pasangan Pivot', min: 1, max: 349, step: 1, tab: 'Internal', group: 'Likuiditas' },
  showFvg: { title: 'Tampilkan Fair Value Gaps', tab: 'FVG', group: 'FVG' },
  minimumFvgAtr: { title: 'Ukuran Minimum FVG (ATR)', min: 0, max: 2, step: 0.01, tab: 'FVG', group: 'FVG' },
  maxFvgZones: { title: 'Maks. FVG Tersimpan', min: 5, max: 60, step: 1, tab: 'FVG', group: 'FVG' },
  showOrderBlocks: { title: 'Tampilkan Order Blocks', tab: 'Gaya', group: 'Order Blocks' },
  bullishObBaseColor: { title: 'Bullish OB', tab: 'Gaya', group: 'Order Blocks' },
  bullishObStrength: { title: 'Intensitas Bullish OB (%)', min: 70, max: 130, step: 5, tab: 'Gaya', group: 'Order Blocks' },
  bearishObBaseColor: { title: 'Bearish OB', tab: 'Gaya', group: 'Order Blocks' },
  bearishObStrength: { title: 'Intensitas Bearish OB (%)', min: 70, max: 130, step: 5, tab: 'Gaya', group: 'Order Blocks' },
  showBreakerBlocks: { title: 'Tampilkan Breaker Blocks', tab: 'Gaya', group: 'Breaker Blocks' },
  bullishBreakerBaseColor: { title: 'Bullish Breaker', tab: 'Gaya', group: 'Breaker Blocks' },
  bullishBbStrength: { title: 'Intensitas Bullish Breaker (%)', min: 70, max: 130, step: 5, tab: 'Gaya', group: 'Breaker Blocks' },
  bearishBreakerBaseColor: { title: 'Bearish Breaker', tab: 'Gaya', group: 'Breaker Blocks' },
  bearishBbStrength: { title: 'Intensitas Bearish Breaker (%)', min: 70, max: 130, step: 5, tab: 'Gaya', group: 'Breaker Blocks' },
  showSupplyDemand: { title: 'Tampilkan Supply / Demand', tab: 'Gaya', group: 'Supply / Demand' },
  demandBaseColor: { title: 'Demand', tab: 'Gaya', group: 'Supply / Demand' },
  demandStrength: { title: 'Intensitas Demand (%)', min: 70, max: 130, step: 5, tab: 'Gaya', group: 'Supply / Demand' },
  supplyBaseColor: { title: 'Supply', tab: 'Gaya', group: 'Supply / Demand' },
  supplyStrength: { title: 'Intensitas Supply (%)', min: 70, max: 130, step: 5, tab: 'Gaya', group: 'Supply / Demand' },
  bullishFvgBaseColor: { title: 'Bullish FVG', tab: 'Gaya', group: 'FVG' },
  bullishFvgStrength: { title: 'Intensitas Bullish FVG (%)', min: 70, max: 130, step: 5, tab: 'Gaya', group: 'FVG' },
  bearishFvgBaseColor: { title: 'Bearish FVG', tab: 'Gaya', group: 'FVG' },
  bearishFvgStrength: { title: 'Intensitas Bearish FVG (%)', min: 70, max: 130, step: 5, tab: 'Gaya', group: 'FVG' },
  zoneFillTransparency: { title: 'Transparansi Fill Zona (%)', min: 0, max: 85, step: 1, tab: 'Gaya', group: 'Transparansi & Border' },
  zoneBorderTransparency: { title: 'Transparansi Border Zona (%)', min: 0, max: 85, step: 1, tab: 'Gaya', group: 'Transparansi & Border' },
  zoneBorderWidth: { title: 'Ketebalan Border Zona (px)', min: 1, max: 4, step: 1, tab: 'Gaya', group: 'Transparansi & Border' },
  structureHighBaseColor: { title: 'Swing High', tab: 'Level', group: 'Garis Struktur' },
  swingHighStrength: { title: 'Intensitas Swing High (%)', min: 70, max: 130, step: 5, tab: 'Level', group: 'Garis Struktur' },
  structureLowBaseColor: { title: 'Swing Low', tab: 'Level', group: 'Garis Struktur' },
  swingLowStrength: { title: 'Intensitas Swing Low (%)', min: 70, max: 130, step: 5, tab: 'Level', group: 'Garis Struktur' },
  structureLineWidth: { title: 'Tebal Garis Struktur (px)', min: 1, max: 3, step: 1, tab: 'Level', group: 'Garis Struktur' },
  structureLineTransparency: { title: 'Transparansi Garis Struktur (%)', min: 0, max: 85, step: 1, tab: 'Level', group: 'Garis Struktur' },
  liquidityHighBaseColor: { title: 'Upper Liquidity', tab: 'Level', group: 'Garis Likuiditas' },
  liquidityHighStrength: { title: 'Intensitas Upper Liquidity (%)', min: 70, max: 130, step: 5, tab: 'Level', group: 'Garis Likuiditas' },
  liquidityLowBaseColor: { title: 'Lower Liquidity', tab: 'Level', group: 'Garis Likuiditas' },
  liquidityLowStrength: { title: 'Intensitas Lower Liquidity (%)', min: 70, max: 130, step: 5, tab: 'Level', group: 'Garis Likuiditas' },
  liquidityLineWidth: { title: 'Tebal Garis Likuiditas (px)', min: 1, max: 4, step: 1, tab: 'Level', group: 'Garis Likuiditas' },
  liquidityLineTransparency: { title: 'Transparansi Garis Likuiditas (%)', min: 0, max: 85, step: 1, tab: 'Level', group: 'Garis Likuiditas' },
};

function inferInputSchema(def: IndicatorDefinition): InputSchema[] {
  const schemas: InputSchema[] = [];
  for (const [key, value] of Object.entries(def.defaultParams)) {
    const meta = CUSTOM_INPUT_META[key];
    const label = meta?.title ?? quantParamLabel(key);
    let type: InputType = 'string';
    let options: string[] | undefined = meta?.options;

    if (typeof value === 'boolean') {
      type = 'bool';
    } else if (typeof value === 'number') {
      type = Number.isInteger(value) && (!meta?.step || Number.isInteger(meta.step)) ? 'int' : 'float';
    } else if (typeof value === 'string') {
      if (HEX_COLOR_RE.test(value.trim())) {
        type = 'color';
      } else if (!options) {
        if (/source$/i.test(key)) {
          type = 'string';
          options = PRICE_SOURCE_OPTIONS;
        } else if (key === 'stochPriceField') {
          type = 'string';
          options = ['low_high', 'close_close'];
        } else if (key === 'stochMaMethod') {
          type = 'string';
          options = ['sma', 'ema', 'smma', 'lwma'];
        } else if (key === 'vwapAnchor') {
          type = 'string';
          options = ['session', 'week', 'month'];
        } else if (key === 'ppType') {
          type = 'string';
          options = ['classic', 'fibonacci', 'camarilla', 'woodie', 'demark'];
        } else if (key === 'volumeMode') {
          type = 'string';
          options = ['Unknown', 'Trade Volume', 'Tick Volume', 'No Volume'];
        }
      }
    }

    const isStyleKey =
      type === 'color' ||
      /width$/i.test(key) ||
      /opacity$/i.test(key) ||
      /transparency$/i.test(key) ||
      /^show/i.test(key);

    schemas.push({
      key,
      title: label,
      type,
      defval: value,
      ...(options ? { options } : {}),
      ...(meta?.min !== undefined ? { min: meta.min } : {}),
      ...(meta?.max !== undefined ? { max: meta.max } : {}),
      ...(meta?.step !== undefined
        ? { step: meta.step }
        : type === 'int'
          ? { step: 1 }
          : type === 'float'
            ? { step: 0.05 }
            : {}),
      ...(meta?.tab ? { tab: meta.tab } : {}),
      group: meta?.group ?? (isStyleKey ? 'Tampilan' : 'Parameter'),
    });
  }
  return schemas;
}

// ---- Native indicator registration ------------------------------------------

let registered = false;

function createClassicNativeInstance(def: IndicatorDefinition): NativeIndicator {
  let ctx: NativeIndicatorContext | null = null;
  let currentInputs: Record<string, InputValue> = { ...def.defaultParams };
  let active = false;

  const emitNow = () => {
    if (!ctx || !active) return;
    try {
      const bars = ctx.bars();
      const out = buildClassicIndicatorOutput(def.id, bars, currentInputs, ctx.id);
      ctx.emit(out);
    } catch {
      ctx.emit({
        paneHint: def.category === 'overlay' ? 'price' : 'new',
        series: [],
      });
    }
  };

  return {
    start(nextCtx, inputs) {
      ctx = nextCtx;
      currentInputs = { ...def.defaultParams, ...inputs };
      active = true;
      emitNow();
    },
    onBars() {
      emitNow();
    },
    onViewport() {
      /* Range-independent except VP which anchors to rightmost bars on bar updates */
    },
    setInputs(inputs) {
      currentInputs = { ...def.defaultParams, ...inputs };
      emitNow();
    },
    suspend() {
      active = false;
    },
    resume() {
      active = true;
      emitNow();
    },
    stop() {
      active = false;
      ctx = null;
    },
  };
}

/**
 * Daftarkan semua 68 indikator Klasik Deddy ST ke registry Vela™ secara idempoten.
 * Aman dipanggil berulang kali.
 */
export function registerAllClassicIndicators(): number {
  if (registered) return INDICATOR_CATALOG.length;
  registered = true;

  for (const def of INDICATOR_CATALOG) {
    registerNativeIndicator({
      type: classicTypeForId(def.id),
      title: `${def.name} (Klasik)`,
      shortTitle: def.shortName,
      paneHint: def.category === 'overlay' ? 'price' : 'new',
      overlay: def.category === 'overlay',
      multiInstance: def.allowMultiple,
      catalog: true,
      inputsSchema: () => inferInputSchema(def),
      defaultInputs: () => ({ ...def.defaultParams }),
      create: () => createClassicNativeInstance(def),
    });
  }

  return INDICATOR_CATALOG.length;
}

/**
 * Hubungkan tombol gear / double-click / object-tree settings di Vela™ untuk
 * seluruh indikator `deddy.<id>` agar membuka modal kustomisasi penuh yang sama
 * persis dengan engine Klasik (TRM Candles, TRM Array, SMC Pro, dst.).
 */
export function registerClassicIndicatorSettings(
  onOpen: (indicator: LegendIndicatorInfo) => void,
): () => void {
  return registerIndicatorSettings({
    id: 'deddy-classic-settings',
    order: 0,
    when: (indicator) => classicIdFromType(indicator.nativeType) !== null,
    open: (_ctx, indicator) => {
      onOpen(indicator);
    },
  });
}
