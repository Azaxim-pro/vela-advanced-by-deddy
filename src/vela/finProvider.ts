/**
 * Deddy ST — DataProvider Vela kustom yang menjembatani seluruh penyedia
 * finansial non-Binance (20 API dari laporan riset + legacy) ke chart Vela.
 *
 * PERBAIKAN KRITIS:
 * - Candle.time dari financialAdapters.ts berupa DETIK Unix (untuk Lightweight Charts).
 * - Vela OHLCV.time WAJIB MILIDETIK Unix (Millis). Karena itu semua bar dikali 1000.
 * - Dukascopy (downloader CLI lokal) menolak secara transparan via DataUnavailableError.
 * - Backfill historis meneruskan `range.to` sebagai `beforeMs` ke adapter exchange.
 * - Polling ringan di `subscribe(...)` menjaga bar live tetap bergerak di Vela.
 */

import {
  DataUnavailableError,
  type BarRange,
  type DataProvider,
  type OHLCV,
  type ProviderCapabilities,
  type ProviderInfo,
  type SymbolDescriptor,
  type SymbolInfo,
} from '@luxalgo/vela';
import { fetchFinCandles } from '../services/financialAdapters';
import {
  FIN_SOURCES,
  FIN_SOURCE_BY_ID,
  findFinInstrument,
  listFinInstruments,
  type FinInstrument,
  type FinSourceId,
} from '../services/financialSources';
import { isSubMinuteTf } from '../services/subMinuteAggregator';
import { TIMEFRAME_SECONDS } from '../services/binanceApi';
import { getGlobalMarketSnapshotSync, rankGlobalAssets } from '../services/globalMarketIndex';
import { getAllVelaSupportedTimeframes, terminalTfToVela, velaTfToTerminal } from './marketMap';
import { type Timeframe } from '../types/market';

/** Seluruh sumber finansial yang chartable di jembatan Deddy. */
const BRIDGED_SOURCES: readonly FinSourceId[] = FIN_SOURCES
  .filter((s) => s.chartable)
  .map((s) => s.id);

const DEFAULT_BARS = 500;
const MAX_BARS = 1000;

function tfMinutes(tf: Timeframe): number {
  const sec = TIMEFRAME_SECONDS[tf] ?? 86_400;
  return sec / 60;
}

function finestVelaTf(inst: FinInstrument): string {
  const sorted = [...inst.tfs].sort((a, b) => tfMinutes(a) - tfMinutes(b));
  return terminalTfToVela(sorted[0] ?? '1d');
}

function defaultVelaTf(inst: FinInstrument): string {
  if (inst.tfs.includes('15m')) return terminalTfToVela('15m');
  if (inst.tfs.includes('1h')) return terminalTfToVela('1h');
  if (inst.tfs.includes('1d')) return terminalTfToVela('1d');
  if (inst.tfs.includes('1Y')) return terminalTfToVela('1Y');
  return finestVelaTf(inst);
}

function sortAscDedup(bars: OHLCV[]): OHLCV[] {
  bars.sort((a, b) => a.time - b.time);
  return bars.filter((b, i) => i === 0 || b.time !== bars[i - 1]!.time);
}

/** Konversi Candle (detik Unix) → Vela OHLCV (milidetik Unix). */
function toVelaOhlcv(c: {
  time: number | string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}): OHLCV {
  const rawTime = Number(c.time);
  const timeMs = rawTime > 10_000_000_000 ? rawTime : rawTime * 1000;
  return {
    time: timeMs,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: Number.isFinite(c.volume) && (c.volume ?? 0) > 0 ? c.volume : 0,
  };
}

function pollIntervalMsFor(inst: FinInstrument, tf: Timeframe): number {
  if (isSubMinuteTf(tf) || tf === '1s') return 5_000;
  if (inst.seriesKind === 'close') return 60_000;
  const meta = FIN_SOURCE_BY_ID[inst.sourceId];
  if (meta?.group === 'dex' || inst.sourceId === 'yahoo') return 30_000;
  return 12_000;
}

export class DeddyFinancialProvider implements DataProvider {
  info(): ProviderInfo {
    const capabilities: ProviderCapabilities = {
      enumerate: true,
      stream: true,
      symbolInfo: true,
    };
    return {
      name: 'deddy',
      displayName: 'Deddy ST Data (21 API Publik Tanpa Key)',
      requiresApiKey: false,
      supportedTimeframes: getAllVelaSupportedTimeframes(),
      capabilities,
    };
  }

  async getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    const inst = resolveBridgedTicker(ticker);
    if (!inst) {
      throw new DataUnavailableError(
        { reason: 'symbol', symbol: ticker },
        `Simbol "${ticker}" tidak ditemukan di katalog penyedia.`,
      );
    }

    if (inst.sourceId === 'dukascopy') {
      throw new DataUnavailableError(
        { reason: 'symbol', symbol: ticker },
        'Dukascopy adalah downloader CLI lokal (dukascopy-node), bukan REST API publik. Pilih biquote untuk XAUUSD/FX live atau Frankfurter/BoC untuk referensi harian.',
      );
    }

    const appTf = velaTfToTerminal(timeframe);
    if (!inst.tfs.includes(appTf)) {
      const sorted = [...inst.tfs].sort((a, b) => tfMinutes(a) - tfMinutes(b));
      const finest = terminalTfToVela(sorted[0] ?? '1d');
      throw new DataUnavailableError({
        reason: 'timeframe',
        symbol: inst.symbol,
        timeframe,
        finest,
        default: defaultVelaTf(inst),
      });
    }

    const limit = Math.min(Math.max(range.limit ?? DEFAULT_BARS, 10), MAX_BARS);
    const meta = FIN_SOURCE_BY_ID[inst.sourceId];
    const supportsBackfill = meta?.group === 'exchange';

    // Jika Vela meminta window historis lama (`range.to`) dan bukan exchange backfillable, akhiri dengan rapi.
    if (range.from != null && !supportsBackfill) {
      return [];
    }

    const beforeMs =
      range.to != null && Number.isFinite(range.to) ? Math.floor(range.to) : undefined;

    const candles = await fetchFinCandles(inst, appTf, limit, beforeMs ? { beforeMs } : undefined);
    let bars = candles.map((c) => toVelaOhlcv(c));
    if (range.to != null) {
      bars = bars.filter((b) => b.time <= range.to!);
    }
    if (range.from != null) {
      bars = bars.filter((b) => b.time >= range.from!);
    }
    return sortAscDedup(bars);
  }

  subscribe(
    ticker: string,
    timeframe: string,
    onBar: (bar: OHLCV) => void,
  ): () => void {
    const inst = resolveBridgedTicker(ticker);
    if (!inst || inst.sourceId === 'dukascopy') {
      return () => {};
    }
    const appTf = velaTfToTerminal(timeframe);
    if (!inst.tfs.includes(appTf)) {
      return () => {};
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const intervalMs = pollIntervalMsFor(inst, appTf);
    let lastSentTime = 0;

    const tick = async () => {
      if (cancelled) return;
      try {
        const fetchCount = isSubMinuteTf(appTf) || appTf === '1s' ? 60 : 5;
        const candles = await fetchFinCandles(inst, appTf, fetchCount);
        if (cancelled || candles.length === 0) return;
        const latest = toVelaOhlcv(candles[candles.length - 1]!);
        if (latest.time >= lastSentTime) {
          lastSentTime = latest.time;
          onBar(latest);
        }
      } catch {
        // Biarkan poll berikutnya mencoba ulang tanpa memutus chart.
      } finally {
        if (!cancelled) {
          timer = setTimeout(() => void tick(), intervalMs);
        }
      }
    };

    timer = setTimeout(() => void tick(), intervalMs);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const inst = resolveBridgedTicker(ticker);
    if (!inst) return undefined;
    const meta = FIN_SOURCE_BY_ID[inst.sourceId];
    const list = [...new Set(inst.tfs.map((tf) => terminalTfToVela(tf)))];
    const info: SymbolInfo = {
      ticker,
      description: `${inst.name} · ${meta?.accessLabel ?? 'Publik'}`,
      type:
        inst.sourceId === 'yahoo'
          ? 'stock'
          : inst.seriesKind === 'close' || meta?.group === 'fx' || meta?.group === 'macro'
            ? 'forex'
            : 'crypto',
      currency: inst.quote,
      timezone: 'Etc/UTC',
      timeframes: {
        finest: finestVelaTf(inst),
        default: defaultVelaTf(inst),
        list,
      },
    };
    if (inst.seriesKind === 'close') {
      info.ohlc = false;
      info.volume = false;
    } else if (meta?.volumeType === 'none') {
      info.volume = false;
    }
    return info;
  }

  async listSymbols(): Promise<SymbolDescriptor[]> {
    const snap = getGlobalMarketSnapshotSync();
    if (snap && snap.items.length > 0) {
      const ranked = rankGlobalAssets(snap.items, '', 600);
      const out: SymbolDescriptor[] = [];
      for (const item of ranked) {
        const src = item.primary;
        if (src.sourceId === 'dukascopy') continue;
        if (src.sourceId === 'binance') continue; // BinanceProvider already serves binance symbols
        if (!src.finInstrument) continue;
        const inst = src.finInstrument;
        const volNote = item.hasVolume
          ? `Vol $${Math.round(item.bestVolumeUsd).toLocaleString('en-US')}`
          : 'Tanpa vol';
        out.push({
          ticker: `${inst.sourceId}.${inst.native}`,
          description: `${item.displaySymbol} · ${src.sourceLabel} · ${volNote}`,
          type:
            item.kind === 'stock'
              ? 'stock'
              : item.kind === 'fx' || item.kind === 'macro'
                ? 'forex'
                : 'crypto',
          prefix: 'DEDDY',
        });
      }
      if (out.length > 0) return out;
    }

    // Fallback sinkron sebelum snapshot global selesai dimuat
    const out: SymbolDescriptor[] = [];
    for (const sourceId of BRIDGED_SOURCES) {
      if (sourceId === 'dukascopy') continue;
      for (const inst of listFinInstruments(sourceId)) {
        const meta = FIN_SOURCE_BY_ID[sourceId];
        out.push({
          ticker: `${inst.sourceId}.${inst.native}`,
          description: `${inst.name} · ${meta?.label ?? sourceId} · Tanpa vol`,
          type:
            sourceId === 'yahoo'
              ? 'stock'
              : inst.seriesKind === 'close' || meta?.group === 'fx' || meta?.group === 'macro'
                ? 'forex'
                : 'crypto',
          prefix: 'DEDDY',
        });
      }
    }
    return out;
  }
}

/** "okx.BTC-USDT" → FinInstrument dari registry dinamis/kurasi terminal. */
export function resolveBridgedTicker(ticker: string): FinInstrument | null {
  const dotIdx = ticker.indexOf('.');
  if (dotIdx <= 0) return null;
  const sourceId = ticker.slice(0, dotIdx) as FinSourceId;
  const native = ticker.slice(dotIdx + 1);
  return findFinInstrument(sourceId, native) ?? null;
}
