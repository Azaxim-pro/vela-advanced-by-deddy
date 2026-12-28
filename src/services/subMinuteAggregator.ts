// subMinuteAggregator.ts — Agregator deterministik berbasis bucket UTC untuk
// membentuk candle sub-menit (5s, 10s, 15s, 30s) dari candle 1s native atau
// event trade/tick real-time.
//
// Aturan kejujuran data (sesuai laporan riset & standar audit):
//   - Tidak pernah mengarang volume dari perubahan harga bid/ask.
//   - Event trade menyimpan volume transaksi asli (`base_trade`).
//   - Event quote-only bid/ask memakai harga mid = (bid+ask)/2 dengan volume 0
//     dan `volumeType: 'tick_count'` (jika menghitung update quote) atau 'none'.
//   - Seluruh candle agregasi ditandai `synthetic: true`.

import type { UTCTimestamp } from 'lightweight-charts';
import type { Candle, Timeframe, VolumeType } from '../types/market';

export type SubMinuteTf = '5s' | '10s' | '15s' | '30s';

export const SUB_MINUTE_SECONDS: Record<SubMinuteTf, number> = {
  '5s': 5,
  '10s': 10,
  '15s': 15,
  '30s': 30,
};

export function isSubMinuteTf(tf: Timeframe): tf is SubMinuteTf {
  return tf === '5s' || tf === '10s' || tf === '15s' || tf === '30s';
}

export interface TradeOrTickEvent {
  /** Timestamp event dalam milidetik UTC. */
  timeMs: number;
  /** Harga transaksi atau mid-price (bid+ask)/2. */
  price: number;
  /** Volume transaksi jika tersedia (bukan delta harga!). */
  volume?: number | null;
  /** Volume dalam quote currency jika tersedia. */
  quoteVolume?: number | null;
  /** Sumber event: 'trade' (punya volume transaksi) atau 'quote' (hanya bid/ask). */
  kind: 'trade' | 'quote';
}

export interface AggregateOptions {
  provider: string;
  venue?: string;
  volumeType?: VolumeType;
}

/**
 * Agregasi seri candle resolusi lebih kecil (biasanya 1s) ke bucket detik UTC.
 * Menjaga urutan ASC, dedup timestamp, dan menandai hasil sebagai synthetic.
 */
export function aggregateCandlesToSeconds(
  sourceBars: ReadonlyArray<Candle>,
  bucketSec: number,
  opts: AggregateOptions,
): Candle[] {
  if (!Number.isFinite(bucketSec) || bucketSec <= 0 || sourceBars.length === 0) return [];
  const sorted = [...sourceBars]
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => Number(a.time) - Number(b.time));
  if (sorted.length === 0) return [];

  const buckets = new Map<number, Candle>();
  const nowSec = Math.floor(Date.now() / 1000);
  const receiveTs = Date.now();

  for (const bar of sorted) {
    const barSec = Math.floor(Number(bar.time));
    const bucketOpenSec = Math.floor(barSec / bucketSec) * bucketSec;
    const prev = buckets.get(bucketOpenSec);
    const volKind = bar.volumeKind ?? 'none';
    const hasVolume = volKind !== 'none' && Number.isFinite(bar.volume) && bar.volume > 0;
    const volumeType: VolumeType =
      opts.volumeType ?? bar.volumeType ?? (volKind === 'tick' ? 'tick_count' : hasVolume ? 'base_trade' : 'none');

    if (!prev) {
      buckets.set(bucketOpenSec, {
        time: bucketOpenSec as UTCTimestamp,
        open: bar.open,
        high: Math.max(bar.open, bar.high, bar.low, bar.close),
        low: Math.min(bar.open, bar.high, bar.low, bar.close),
        close: bar.close,
        volume: hasVolume ? bar.volume : 0,
        quoteVolume: Number.isFinite(bar.quoteVolume) && bar.quoteVolume > 0 ? bar.quoteVolume : 0,
        volumeKind: volumeType === 'tick_count' ? 'tick' : volumeType === 'none' ? 'none' : 'trade',
        closeTimeMs: (bucketOpenSec + bucketSec) * 1000,
        provider: opts.provider,
        venue: opts.venue ?? bar.venue,
        volumeType,
        synthetic: true,
        isClosed: bucketOpenSec + bucketSec <= nowSec,
        sourceTs: bar.sourceTs ?? barSec * 1000,
        receiveTs,
      });
    } else {
      prev.high = Math.max(prev.high, bar.high, bar.close);
      prev.low = Math.min(prev.low, bar.low, bar.close);
      prev.close = bar.close;
      if (hasVolume) prev.volume += bar.volume;
      if (Number.isFinite(bar.quoteVolume) && bar.quoteVolume > 0) {
        prev.quoteVolume += bar.quoteVolume;
      }
      prev.sourceTs = Math.max(prev.sourceTs ?? 0, bar.sourceTs ?? barSec * 1000);
      prev.isClosed = bucketOpenSec + bucketSec <= nowSec;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => Number(a.time) - Number(b.time));
}

/**
 * Agregasi array event trade/tick menjadi candle bucket detik UTC.
 * Tidak mengisi bucket kosong dengan candle palsu.
 */
export function aggregateEventsToSeconds(
  events: ReadonlyArray<TradeOrTickEvent>,
  bucketSec: number,
  opts: AggregateOptions,
): Candle[] {
  if (!Number.isFinite(bucketSec) || bucketSec <= 0 || events.length === 0) return [];
  const valid = events
    .filter((e) => Number.isFinite(e.timeMs) && e.timeMs > 0 && Number.isFinite(e.price) && e.price > 0)
    .sort((a, b) => a.timeMs - b.timeMs);
  if (valid.length === 0) return [];

  const buckets = new Map<number, Candle>();
  const nowSec = Math.floor(Date.now() / 1000);
  const receiveTs = Date.now();

  for (const ev of valid) {
    const bucketOpenSec = Math.floor(ev.timeMs / 1000 / bucketSec) * bucketSec;
    const isTrade = ev.kind === 'trade';
    const tradeVol = isTrade && ev.volume != null && Number.isFinite(ev.volume) && ev.volume > 0 ? ev.volume : 0;
    const quoteVol =
      isTrade && ev.quoteVolume != null && Number.isFinite(ev.quoteVolume) && ev.quoteVolume > 0
        ? ev.quoteVolume
        : tradeVol * ev.price;
    const volumeType: VolumeType = opts.volumeType ?? (isTrade ? (tradeVol > 0 ? 'base_trade' : 'none') : 'tick_count');
    const prev = buckets.get(bucketOpenSec);

    if (!prev) {
      buckets.set(bucketOpenSec, {
        time: bucketOpenSec as UTCTimestamp,
        open: ev.price,
        high: ev.price,
        low: ev.price,
        close: ev.price,
        volume: isTrade ? tradeVol : 1,
        quoteVolume: isTrade ? quoteVol : 0,
        volumeKind: isTrade ? (tradeVol > 0 ? 'trade' : 'none') : 'tick',
        closeTimeMs: (bucketOpenSec + bucketSec) * 1000,
        provider: opts.provider,
        venue: opts.venue,
        volumeType,
        synthetic: true,
        isClosed: bucketOpenSec + bucketSec <= nowSec,
        sourceTs: ev.timeMs,
        receiveTs,
      });
    } else {
      prev.high = Math.max(prev.high, ev.price);
      prev.low = Math.min(prev.low, ev.price);
      prev.close = ev.price;
      if (isTrade) {
        prev.volume += tradeVol;
        prev.quoteVolume += quoteVol;
      } else {
        // Quote-only tick update: increment tick count ONLY, never fabricate trade volume
        prev.volume += 1;
      }
      prev.sourceTs = Math.max(prev.sourceTs ?? 0, ev.timeMs);
      prev.isClosed = bucketOpenSec + bucketSec <= nowSec;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => Number(a.time) - Number(b.time));
}

/**
 * Helper stateful untuk merakit candle sub-menit secara incremental dari stream live.
 */
export class LiveSubMinuteBucketBuilder {
  private readonly bucketSec: number;
  private readonly provider: string;
  private readonly venue?: string;
  private readonly bars: Candle[] = [];
  private readonly maxBars: number;

  constructor(bucketSec: number, opts: AggregateOptions & { maxBars?: number; seedBars?: Candle[] }) {
    this.bucketSec = bucketSec;
    this.provider = opts.provider;
    this.venue = opts.venue;
    this.maxBars = opts.maxBars ?? 600;
    if (opts.seedBars?.length) {
      this.bars.push(...opts.seedBars.slice(-this.maxBars));
    }
  }

  push(event: TradeOrTickEvent): Candle | null {
    if (!Number.isFinite(event.timeMs) || event.timeMs <= 0 || !Number.isFinite(event.price) || event.price <= 0) {
      return null;
    }
    const bucketOpenSec = Math.floor(event.timeMs / 1000 / this.bucketSec) * this.bucketSec;
    const isTrade = event.kind === 'trade';
    const tradeVol =
      isTrade && event.volume != null && Number.isFinite(event.volume) && event.volume > 0 ? event.volume : 0;
    const quoteVol =
      isTrade && event.quoteVolume != null && Number.isFinite(event.quoteVolume) && event.quoteVolume > 0
        ? event.quoteVolume
        : tradeVol * event.price;

    const last = this.bars[this.bars.length - 1];
    if (last && Number(last.time) === bucketOpenSec) {
      const updated: Candle = {
        ...last,
        high: Math.max(last.high, event.price),
        low: Math.min(last.low, event.price),
        close: event.price,
        volume: last.volume + (isTrade ? tradeVol : 1),
        quoteVolume: last.quoteVolume + (isTrade ? quoteVol : 0),
        sourceTs: Math.max(last.sourceTs ?? 0, event.timeMs),
        receiveTs: Date.now(),
        isClosed: false,
      };
      this.bars[this.bars.length - 1] = updated;
      return updated;
    }

    if (last && bucketOpenSec < Number(last.time)) {
      // Out-of-order late event: ignore rather than corrupting monotonic series
      return null;
    }

    if (last) {
      this.bars[this.bars.length - 1] = { ...last, isClosed: true };
    }

    const nextBar: Candle = {
      time: bucketOpenSec as UTCTimestamp,
      open: event.price,
      high: event.price,
      low: event.price,
      close: event.price,
      volume: isTrade ? tradeVol : 1,
      quoteVolume: isTrade ? quoteVol : 0,
      volumeKind: isTrade ? (tradeVol > 0 ? 'trade' : 'none') : 'tick',
      closeTimeMs: (bucketOpenSec + this.bucketSec) * 1000,
      provider: this.provider,
      venue: this.venue,
      volumeType: isTrade ? (tradeVol > 0 ? 'base_trade' : 'none') : 'tick_count',
      synthetic: true,
      isClosed: false,
      sourceTs: event.timeMs,
      receiveTs: Date.now(),
    };
    this.bars.push(nextBar);
    if (this.bars.length > this.maxBars) {
      this.bars.splice(0, this.bars.length - this.maxBars);
    }
    return nextBar;
  }

  getBars(): Candle[] {
    return this.bars.slice();
  }
}
