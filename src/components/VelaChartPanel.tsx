/**
 * Deddy ST — VelaChartPanel.
 *
 * Integrasi penuh Vela™ (@luxalgo/vela) ke Deddy Super Terminal:
 * - Workspace lengkap (topbar simbol/timeframe/style, menu 70+ indikator bawaan,
 *   status line, watermark, bottom bar rentang+jam+timezone, object tree,
 *   keyboard-first UX).
 * - Semua provider bawaan Vela (Binance spot/perp, Coinbase, Hyperliquid) +
 *   jembatan finansial Deddy (seluruh 20 API publik non-Binance dari laporan riset).
 * - Menangani sumber downloader lokal (Dukascopy) dan kegagalan load secara transparan.
 */

import { useEffect, useRef, useState } from 'react';
import { VelaWorkspace } from '@luxalgo/vela/workspace';
import { BinanceProvider } from '@luxalgo/vela/providers/binance';
import { CoinbaseProvider } from '@luxalgo/vela/providers/coinbase';
import { HyperliquidProvider } from '@luxalgo/vela/providers/hyperliquid';
import { type IndicatorHandle, type LegendIndicatorInfo, type Vela } from '@luxalgo/vela';
import { AlertTriangle } from 'lucide-react';
import { DeddyFinancialProvider } from '../vela/finProvider';
import { FIN_SOURCE_BY_ID, type FinInstrument } from '../services/financialSources';
import { type MarketType, type Timeframe } from '../types/market';
import type { IndicatorId, IndicatorInstance } from '../indicators/types';
import {
  fromVelaMarket,
  terminalTfToVela,
  velaTfToTerminal,
  toVelaMarket,
  type TerminalMarketRef,
} from '../vela/marketMap';
import { DEDDY_VELA_STORAGE_KEY, deddyVelaTheme } from '../vela/theme';
import {
  registerDeddyOrdersOverlay,
  refreshDeddyOrdersOverlay,
  setDeddyOrderLines,
  type DeddyOrderLine,
} from '../vela/deddyOverlays';
import {
  classicIdFromType,
  classicTypeForId,
  registerAllClassicIndicators,
  registerClassicIndicatorSettings,
} from '../vela/classicIndicators';

interface SyncedClassicEntry {
  handle: IndicatorHandle;
  id: IndicatorId;
  paramsKey: string;
  visible: boolean;
}

export interface VelaClassicSettingsRequest {
  instanceId: string | null;
  id: IndicatorId;
  params: Record<string, number | boolean | string>;
  visible: boolean;
}

function extractPrimitiveInputs(
  raw: Record<string, unknown> | undefined,
): Record<string, number | boolean | string> {
  const out: Record<string, number | boolean | string> = {};
  if (!raw) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      typeof value === 'string'
    ) {
      out[key] = value;
    }
  }
  return out;
}

export interface VelaChartPanelProps {
  symbol: string;
  market: MarketType;
  timeframe: Timeframe;
  finInstrument: FinInstrument | null;
  /** Garis harga order paper-trading aktif (overlay deddy.orders). */
  orderLines: DeddyOrderLine[];
  /** Daftar indikator Klasik aktif dari header terminal agar sinkron ke Vela™. */
  activeIndicators?: IndicatorInstance[];
  /** Dipanggil saat user mengubah simbol/timeframe dari dalam chart Vela. */
  onMarketChange?: (ref: TerminalMarketRef) => void;
  /** Dipanggil saat user menekan simbol / mengetik simbol di Vela agar memakai pencarian global 21 API. */
  onRequestGlobalSearch?: (initialQuery?: string) => void;
  /** Dipanggil saat user menekan gear / double-click legend / settings indikator Klasik di Vela™. */
  onOpenIndicatorSettings?: (req: VelaClassicSettingsRequest) => string | null;
  /** Dipanggil saat visibilitas indikator Klasik diubah dari legend / object tree Vela™. */
  onSyncIndicatorVisibility?: (instanceId: string, visible: boolean) => void;
  /** Dipanggil saat input indikator Klasik diubah dari dalam Vela™. */
  onSyncIndicatorParams?: (
    instanceId: string,
    params: Record<string, number | boolean | string>,
  ) => void;
  /** Dipanggil saat indikator Klasik dihapus dari legend Vela™. */
  onRemoveIndicator?: (instanceId: string) => void;
}

export default function VelaChartPanel({
  symbol,
  market,
  timeframe,
  finInstrument,
  orderLines,
  activeIndicators = [],
  onMarketChange,
  onRequestGlobalSearch,
  onOpenIndicatorSettings,
  onSyncIndicatorVisibility,
  onSyncIndicatorParams,
  onRemoveIndicator,
}: VelaChartPanelProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<VelaWorkspace | null>(null);
  const chartRef = useRef<Vela | null>(null);
  const appliedRef = useRef<string>('');
  const syncedClassicRef = useRef<Map<string, SyncedClassicEntry>>(new Map());
  const velaIdToInstanceRef = useRef<Map<string, string>>(new Map());
  const indicatorsRef = useRef<IndicatorInstance[]>(activeIndicators);
  indicatorsRef.current = activeIndicators;
  const changeCbRef = useRef(onMarketChange);
  changeCbRef.current = onMarketChange;
  const searchCbRef = useRef(onRequestGlobalSearch);
  searchCbRef.current = onRequestGlobalSearch;
  const openSettingsCbRef = useRef(onOpenIndicatorSettings);
  openSettingsCbRef.current = onOpenIndicatorSettings;
  const syncVisCbRef = useRef(onSyncIndicatorVisibility);
  syncVisCbRef.current = onSyncIndicatorVisibility;
  const syncParamsCbRef = useRef(onSyncIndicatorParams);
  syncParamsCbRef.current = onSyncIndicatorParams;
  const removeCbRef = useRef(onRemoveIndicator);
  removeCbRef.current = onRemoveIndicator;
  const [notice, setNotice] = useState<string | null>(null);

  const syncClassicIndicators = (chart: Vela | null, list: IndicatorInstance[]) => {
    if (!chart) return;
    const synced = syncedClassicRef.current;
    const reverse = velaIdToInstanceRef.current;
    const nextIds = new Set<string>();

    for (const inst of list) {
      nextIds.add(inst.instanceId);
      const paramsKey = JSON.stringify(inst.params ?? {});
      const existing = synced.get(inst.instanceId);

      if (!existing || existing.id !== inst.id) {
        if (existing) {
          reverse.delete(existing.handle.id);
          try {
            existing.handle.remove();
          } catch {
            /* noop */
          }
          synced.delete(inst.instanceId);
        }
        try {
          const handle = chart.addNativeIndicator(classicTypeForId(inst.id), {
            inputs: inst.params,
          });
          synced.set(inst.instanceId, {
            handle,
            id: inst.id,
            paramsKey,
            visible: inst.visible,
          });
          reverse.set(handle.id, inst.instanceId);
          if (!inst.visible) {
            handle.setVisible(false);
          }
        } catch {
          /* skip single failed indicator so others keep rendering */
        }
        continue;
      }

      if (existing.paramsKey !== paramsKey) {
        existing.paramsKey = paramsKey;
        try {
          existing.handle.setInputs(inst.params);
        } catch {
          /* noop */
        }
      }
      if (existing.visible !== inst.visible) {
        existing.visible = inst.visible;
        try {
          existing.handle.setVisible(inst.visible);
        } catch {
          /* noop */
        }
      }
    }

    for (const [instanceId, entry] of synced.entries()) {
      if (nextIds.has(instanceId)) continue;
      reverse.delete(entry.handle.id);
      synced.delete(instanceId);
      try {
        entry.handle.remove();
      } catch {
        /* noop */
      }
    }
  };

  const marketKey = (
    ref: TerminalMarketRef | null,
    tf: Timeframe,
  ) =>
    ref
      ? `${ref.symbol}|${ref.market}|${tf}|${
          ref.finInstrument
            ? `${ref.finInstrument.sourceId}.${ref.finInstrument.native}`
            : ''
        }`
      : '';

  // ---- Mount: bangun workspace Vela satu kali -------------------------------
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    registerDeddyOrdersOverlay();
    registerAllClassicIndicators();
    const unregisterSettings = registerClassicIndicatorSettings((ind: LegendIndicatorInfo) => {
      const classicId = classicIdFromType(ind.nativeType);
      if (!classicId) return;
      const chart = chartRef.current;
      const handle = chart?.indicators().find((h) => h.id === ind.id) ?? null;
      const existingInstanceId = velaIdToInstanceRef.current.get(ind.id) ?? null;
      const params = extractPrimitiveInputs(handle?.inputValues());
      const visible = handle ? handle.visible : true;
      const targetId = openSettingsCbRef.current?.({
        instanceId: existingInstanceId,
        id: classicId,
        params,
        visible,
      });
      if (!existingInstanceId && targetId && handle) {
        const currentEntry = syncedClassicRef.current.get(targetId);
        if (!currentEntry) {
          syncedClassicRef.current.set(targetId, {
            handle,
            id: classicId,
            paramsKey: JSON.stringify(params),
            visible,
          });
          velaIdToInstanceRef.current.set(handle.id, targetId);
        } else if (currentEntry.handle.id !== handle.id) {
          try {
            handle.remove();
          } catch {
            /* noop */
          }
        }
      }
    });
    setDeddyOrderLines(orderLines);

    const market0 = toVelaMarket(symbol, market, finInstrument, timeframe);
    const ws = new VelaWorkspace(host, {
      layout: false, // satu chart penuh
      symbol: market0.symbol,
      timeframe: terminalTfToVela(timeframe),
      live: true,
      theme: deddyVelaTheme(),
      providers: {
        binance: () => new BinanceProvider(),
        coinbase: () => new CoinbaseProvider(),
        hyperliquid: () => new HyperliquidProvider(),
        deddy: () => new DeddyFinancialProvider(),
      },
      persist: DEDDY_VELA_STORAGE_KEY,
      watermark: true,
      statusline: true,
      bottombar: true,
      volume: true,
      symbolMenuFromKey: true,
      animations: true,
    });
    wsRef.current = ws;

    // Arahkan pencarian simbol utama di dalam Vela (klik topbar/mobile bar/shortcut/ketik huruf)
    // ke pencarian global 21 API yang sama dengan engine Klasik.
    // Input Compare/indikator yang menyertakan `opts.onSelect` tetap memakai picker bawaan Vela.
    const pickerHost = ws as unknown as {
      symbolPicker?: {
        open?: (query?: string, opts?: { onSelect?: (s: string) => void }) => void;
        type?: (text: string) => void;
      };
    };
    const rawPicker = pickerHost.symbolPicker;
    const origOpen = rawPicker?.open?.bind(rawPicker);
    const origType = rawPicker?.type?.bind(rawPicker);
    if (rawPicker && origOpen) {
      rawPicker.open = (query?: string, opts?: { onSelect?: (s: string) => void }) => {
        if (!opts?.onSelect && searchCbRef.current) {
          searchCbRef.current(typeof query === 'string' ? query : '');
          return;
        }
        origOpen(query, opts);
      };
    }
    if (rawPicker && origType) {
      rawPicker.type = (text: string) => {
        if (searchCbRef.current) {
          searchCbRef.current(typeof text === 'string' ? text : '');
          return;
        }
        origType(text);
      };
    }

    let disposed = false;
    let unsubMarket: (() => void) | null = null;
    let unsubVis: (() => void) | null = null;
    let unsubRemoved: (() => void) | null = null;
    let unsubInputs: (() => void) | null = null;

    const syncBack = (velaSymbol: string, velaTf: string) => {
      const mapped = fromVelaMarket(velaSymbol);
      if (!mapped) return;
      const tf = velaTfToTerminal(velaTf);
      appliedRef.current = marketKey(mapped, tf);
      changeCbRef.current?.({ ...mapped, timeframe: tf });
    };

    void ws.chart
      .ready()
      .then(() => {
        if (disposed) return;
        chartRef.current = ws.chart;

        // Sinkron balik: simbol/timeframe dipilih dari dalam chart Vela → state terminal.
        unsubMarket = ws.chart.on('market:changed', (ev) => {
          const { symbol: nextSymbol, timeframe: nextTf } = ev as {
            symbol: string;
            timeframe: string;
          };
          if (nextSymbol) syncBack(nextSymbol, nextTf);
        });

        // Sinkron balik visibilitas indikator Klasik dari legend / object tree Vela™.
        unsubVis = ws.chart.on('indicator:visibility', (ev) => {
          const instanceId = velaIdToInstanceRef.current.get(ev.id);
          if (!instanceId) return;
          const entry = syncedClassicRef.current.get(instanceId);
          if (!entry || entry.visible === ev.visible) return;
          entry.visible = ev.visible;
          syncVisCbRef.current?.(instanceId, ev.visible);
        });

        // Sinkron balik hapus indikator Klasik dari legend Vela™.
        unsubRemoved = ws.chart.on('indicator:removed', (ev) => {
          const instanceId = velaIdToInstanceRef.current.get(ev.id);
          if (!instanceId) return;
          velaIdToInstanceRef.current.delete(ev.id);
          syncedClassicRef.current.delete(instanceId);
          removeCbRef.current?.(instanceId);
        });

        // Sinkron balik perubahan input indikator Klasik dari dalam Vela™.
        unsubInputs = ws.chart.on('indicator:inputs', (ev) => {
          const instanceId = velaIdToInstanceRef.current.get(ev.id);
          if (!instanceId) return;
          const entry = syncedClassicRef.current.get(instanceId);
          if (!entry) return;
          const nextParams = extractPrimitiveInputs(entry.handle.inputValues());
          const nextKey = JSON.stringify(nextParams);
          if (entry.paramsKey === nextKey) return;
          entry.paramsKey = nextKey;
          syncParamsCbRef.current?.(instanceId, nextParams);
        });

        // Pastikan terminal mengikuti market yang ter-restore dari persistence.
        const current = ws.chart.market?.symbol;
        if (current) syncBack(current, String(ws.chart.market?.timeframe ?? '15'));
        refreshDeddyOrdersOverlay(ws.chart);
        syncClassicIndicators(ws.chart, indicatorsRef.current);
      })
      .catch((err) => {
        if (!disposed) {
          setNotice(err instanceof Error ? err.message : 'Vela gagal memuat market awal.');
        }
      });

    return () => {
      disposed = true;
      if (rawPicker && origOpen) rawPicker.open = origOpen;
      if (rawPicker && origType) rawPicker.type = origType;
      try {
        unregisterSettings();
      } catch {
        /* noop */
      }
      try {
        unsubMarket?.();
        unsubVis?.();
        unsubRemoved?.();
        unsubInputs?.();
      } catch {
        /* noop */
      }
      syncedClassicRef.current.clear();
      velaIdToInstanceRef.current.clear();
      chartRef.current = null;
      wsRef.current = null;
      try {
        ws.destroy();
      } catch {
        /* noop */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Sinkron terminal → chart (simbol / market / timeframe) ---------------
  useEffect(() => {
    if (finInstrument?.sourceId === 'dukascopy') {
      const meta = FIN_SOURCE_BY_ID.dukascopy;
      setNotice(`${meta.label}: ${meta.caveat}`);
      return;
    }

    const ws = wsRef.current;
    const chart = chartRef.current;
    const next = toVelaMarket(symbol, market, finInstrument, timeframe);
    const velaTf = terminalTfToVela(timeframe);
    const key = `${next.symbol}|${velaTf}`;
    setNotice(null);

    if (!ws || !chart) {
      appliedRef.current = key;
      return;
    }
    if (appliedRef.current === key) return;
    appliedRef.current = key;
    void ws.chart
      .setMarket({ symbol: next.symbol, timeframe: velaTf })
      .catch((err) => {
        setNotice(err instanceof Error ? err.message : `Gagal memuat ${next.symbol} (${timeframe}) di Vela.`);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, market, timeframe, finInstrument]);

  // ---- Overlay order paper-trading ------------------------------------------
  useEffect(() => {
    setDeddyOrderLines(orderLines);
    const chart = chartRef.current;
    if (chart) refreshDeddyOrdersOverlay(chart);
  }, [orderLines]);

  // ---- Sinkron semua indikator Klasik aktif ke Vela™ ------------------------
  useEffect(() => {
    syncClassicIndicators(chartRef.current, activeIndicators);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndicators]);

  return (
    <div className="absolute inset-0 min-w-0 min-h-0 overflow-hidden rounded-lg sm:rounded-xl border border-white/[0.08] bg-[#0B0B0D]">
      {/* pm-vela-stage: netralkan zoom device-scale shell agar canvas Vela terukur
          1:1 dengan piksel nyata (getBoundingClientRect Vela terpengaruh zoom). */}
      <div ref={hostRef} className="pm-vela-stage absolute inset-0" />
      {notice && (
        <div
          role="status"
          className="absolute bottom-11 left-3 right-3 sm:right-auto sm:max-w-lg z-20 flex items-start gap-2.5 rounded-xl bg-[#121215]/95 border border-[#EAB354]/45 px-3.5 py-2.5 text-xs text-stone-200 shadow-lg backdrop-blur-sm"
        >
          <AlertTriangle className="w-4 h-4 text-[#EAB354] shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 leading-relaxed">{notice}</div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-stone-400 hover:text-[#F2F0EB] px-1 text-xs font-semibold shrink-0"
            aria-label="Tutup pemberitahuan"
          >
            Tutup
          </button>
        </div>
      )}
    </div>
  );
}
