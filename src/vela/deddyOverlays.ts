/**
 * Deddy ST — overlay chart Vela untuk fitur terminal.
 *
 * `deddy.orders`: native indicator LEGEND-LESS (host-owned overlay) yang
 * menggambar garis harga order paper-trading yang masih terbuka, jadi fitur
 * trading simulasi tetap terlihat di chart engine Vela.
 *
 * Data order hidup di store modul ini; pemilik UI memanggil `setDeddyOrderLines`
 * lalu `refreshDeddyOrdersOverlay(chart)` (atau re-add indikator) untuk
 * memicu komputasi ulang.
 */

import { registerNativeIndicator, stableSeriesId } from '@luxalgo/vela/plugin';
import { type Vela } from '@luxalgo/vela';
import { type NativeIndicatorContext } from '@luxalgo/vela';

export const DEDDY_ORDERS_TYPE = 'deddy.orders';

export interface DeddyOrderLine {
  /** Harga order (limit/entry). */
  price: number;
  /** Label pendek di garis (mis. "BUY 0.5"). */
  label?: string;
  /** Warna garis; default: hijau untuk buy, merah untuk sell. */
  color?: string;
  side?: 'buy' | 'sell';
}

let orderLines: DeddyOrderLine[] = [];

export function setDeddyOrderLines(lines: DeddyOrderLine[]): void {
  orderLines = lines.filter((l) => Number.isFinite(l.price) && l.price > 0);
}

export function getDeddyOrderLines(): DeddyOrderLine[] {
  return orderLines;
}

let registered = false;

/** Daftarkan overlay sekali per halaman (sebelum chart dibuat juga boleh). */
export function registerDeddyOrdersOverlay(): void {
  if (registered) return;
  registered = true;

  registerNativeIndicator({
    type: DEDDY_ORDERS_TYPE,
    title: 'Order Deddy ST',
    shortTitle: 'Orders',
    paneHint: 'price',
    overlay: true,
    legend: false, // host-owned overlay: tanpa baris legend, tanpa objek di tree
    catalog: false, // tidak muncul di picker indikator
    inputsSchema: () => [{ key: 'seed', title: 'Seed', type: 'int', defval: 0, min: 0, max: 1_000_000 }],
    defaultInputs: () => ({ seed: 0 }),
    create: () => {
      let ctx: NativeIndicatorContext | null = null;
      const compute = () => {
        if (!ctx) return;
        const lines = getDeddyOrderLines();
        ctx.emit({
          series: [],
          priceLines: lines.map((line, idx) => ({
            id: stableSeriesId({
              instanceId: DEDDY_ORDERS_TYPE,
              kind: 'hline',
              title: line.label ?? `order-${idx + 1}`,
              ordinal: idx,
            }),
            paneId: '',
            price: line.price,
            color: line.color ?? (line.side === 'sell' ? '#E5484D' : '#22C58B'),
            lineStyle: 'dashed' as const,
            width: 1,
            title: line.label,
          })),
        });
      };
      return {
        start: (c) => {
          ctx = c;
          compute();
        },
        onBars: compute,
        onViewport: () => {},
        setInputs: () => compute(),
        suspend: () => {},
        resume: compute,
        stop: () => {
          ctx = null;
        },
      };
    },
  });
}

/** Pemicu komputasi ulang overlay pada chart yang sedang jalan. */
export function refreshDeddyOrdersOverlay(chart: Vela): void {
  try {
    const existing = chart
      .indicators()
      .find((h) => h.nativeType === DEDDY_ORDERS_TYPE);
    const seed = Math.floor(Math.random() * 1_000_000);
    if (existing) {
      existing.setInputs({ seed });
    } else {
      chart.addNativeIndicator(DEDDY_ORDERS_TYPE, { inputs: { seed } });
    }
  } catch {
    /* chart belum siap / sedang berpindah pasar — abaikan */
  }
}
