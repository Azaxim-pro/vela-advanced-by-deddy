import { useEffect, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { PanelLoadVeil, useEscapeToClose, usePanelBoot } from './PanelLoadVeil';
import {
  DEFAULT_CANDLE_COLORS,
  type CandleColorConfig,
} from '../types/market';
import { validateCandleColorsInput } from '../validation/index';

interface CandleColorModalProps {
  isOpen: boolean;
  onClose: () => void;
  candleColors: CandleColorConfig;
  onChangeCandleColors: (next: CandleColorConfig) => void;
  onResetDefault: () => void;
}

const CANDLE_COLOR_PRESETS: {
  id: string;
  label: string;
  note: string;
  colors: CandleColorConfig;
}[] = [
  {
    id: 'default',
    label: 'Default',
    note: 'Hijau sage & merah muted untuk sesi panjang',
    colors: DEFAULT_CANDLE_COLORS,
  },
  {
    id: 'terminal_pro',
    label: 'Terminal Pro',
    note: 'Tajam khas terminal kripto',
    colors: {
      upColor: '#0ECB81',
      downColor: '#F6465D',
      wickUpColor: '#2EE59D',
      wickDownColor: '#FF6B7F',
      borderUpColor: '#0ECB81',
      borderDownColor: '#F6465D',
    },
  },
  {
    id: 'classic',
    label: 'Klasik TV',
    note: 'Nyaman untuk sesi panjang',
    colors: {
      upColor: '#089981',
      downColor: '#F23645',
      wickUpColor: '#26A69A',
      wickDownColor: '#EF5350',
      borderUpColor: '#089981',
      borderDownColor: '#F23645',
    },
  },
  {
    id: 'cyan_coral',
    label: 'Cyan / Coral',
    note: 'Kontras tinggi & ramah mata',
    colors: {
      upColor: '#06B6D4',
      downColor: '#FB7185',
      wickUpColor: '#22D3EE',
      wickDownColor: '#FDA4AF',
      borderUpColor: '#06B6D4',
      borderDownColor: '#FB7185',
    },
  },
  {
    id: 'sky_orange',
    label: 'Biru / Oranye',
    note: 'Aman untuk buta warna',
    colors: {
      upColor: '#38BDF8',
      downColor: '#FB923C',
      wickUpColor: '#7DD3FC',
      wickDownColor: '#FDBA74',
      borderUpColor: '#38BDF8',
      borderDownColor: '#FB923C',
    },
  },
  {
    id: 'mint_magenta',
    label: 'Mint / Pink',
    note: 'Neon lembut di hitam pekat',
    colors: {
      upColor: '#2DD4BF',
      downColor: '#EC4899',
      wickUpColor: '#5EEAD4',
      wickDownColor: '#F472B6',
      borderUpColor: '#2DD4BF',
      borderDownColor: '#EC4899',
    },
  },
  {
    id: 'amber_purple',
    label: 'Emas / Ungu',
    note: 'Tegas tanpa menyilaukan',
    colors: {
      upColor: '#FACC15',
      downColor: '#A855F7',
      wickUpColor: '#FDE047',
      wickDownColor: '#C084FC',
      borderUpColor: '#FACC15',
      borderDownColor: '#A855F7',
    },
  },
  {
    id: 'ivory_crimson',
    label: 'Putih / Merah',
    note: 'Gaya pro institusional',
    colors: {
      upColor: '#F8FAFC',
      downColor: '#EF4444',
      wickUpColor: '#E2E8F0',
      wickDownColor: '#F87171',
      borderUpColor: '#F8FAFC',
      borderDownColor: '#EF4444',
    },
  },
  {
    id: 'mono',
    label: 'Monokrom',
    note: 'Fokus murni price action',
    colors: {
      upColor: '#F8FAFC',
      downColor: '#64748B',
      wickUpColor: '#E2E8F0',
      wickDownColor: '#94A3B8',
      borderUpColor: '#F8FAFC',
      borderDownColor: '#64748B',
    },
  },
];

export function CandleColorModal({
  isOpen,
  onClose,
  candleColors,
  onChangeCandleColors,
  onResetDefault,
}: CandleColorModalProps) {
  const [colorErr, setColorErr] = useState<string | null>(null);
  useEffect(() => {
    if (isOpen) setColorErr(null);
  }, [isOpen]);

  const commitColors = (candidate: CandleColorConfig) => {
    const res = validateCandleColorsInput(candidate);
    if (!res.ok) {
      setColorErr(res.error);
      return;
    }
    setColorErr(null);
    onChangeCandleColors(res.value);
  };

  const updateUpBody = (hex: string) => {
    const upper = hex.toUpperCase();
    commitColors({
      ...candleColors,
      upColor: upper,
      borderUpColor: upper,
    });
  };

  const updateDownBody = (hex: string) => {
    const upper = hex.toUpperCase();
    commitColors({
      ...candleColors,
      downColor: upper,
      borderDownColor: upper,
    });
  };

  const updateUpWick = (hex: string) => {
    commitColors({
      ...candleColors,
      wickUpColor: hex.toUpperCase(),
    });
  };

  const updateDownWick = (hex: string) => {
    commitColors({
      ...candleColors,
      wickDownColor: hex.toUpperCase(),
    });
  };

  const isDefault =
    candleColors.upColor === DEFAULT_CANDLE_COLORS.upColor &&
    candleColors.downColor === DEFAULT_CANDLE_COLORS.downColor &&
    candleColors.wickUpColor === DEFAULT_CANDLE_COLORS.wickUpColor &&
    candleColors.wickDownColor === DEFAULT_CANDLE_COLORS.wickDownColor;

  const panelBooting = usePanelBoot(460);
  useEscapeToClose(onClose);
  if (!isOpen) return null;

  return (
    <div
      className="pm-feature-screen-shell pm-candle-color-shell fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="pm-feature-screen-panel pm-candle-color-panel w-full max-w-lg max-h-[90vh] flex flex-col rounded-xl bg-[#121215] border border-white/[0.10] shadow-2xl overflow-hidden text-[#F2F0EB]"
        onClick={(e) => e.stopPropagation()}
      >
        <PanelLoadVeil show={panelBooting} label="Memuat pengaturan warna" />
        <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0 bg-[#0F0F12]">
          <div>
            <h2 className="text-base font-bold text-[#F2F0EB]">Warna Candle</h2>
            <p className="text-xs text-stone-400 mt-0.5">
              Template pilihan optimal untuk latar belakang obsidian &amp; kustomisasi bebas
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-stone-400 hover:text-[#F2F0EB] border border-white/[0.08] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          {/* Live Preview */}
          <div className="rounded-xl bg-[#0B0B0D] border border-white/[0.08] px-4 py-3.5 flex items-center justify-center gap-10">
            <div className="flex flex-col items-center gap-1.5">
              <div className="relative w-6 h-14 flex items-center justify-center">
                <div
                  className="w-0.5 h-14 rounded-full"
                  style={{ backgroundColor: candleColors.wickUpColor }}
                />
                <div
                  className="absolute w-4 h-8 rounded-[2px]"
                  style={{ backgroundColor: candleColors.upColor }}
                />
              </div>
              <span className="text-[11px] font-medium text-stone-400">Naik (Bullish)</span>
            </div>

            <div className="flex flex-col items-center gap-1.5">
              <div className="relative w-6 h-14 flex items-center justify-center">
                <div
                  className="w-0.5 h-14 rounded-full"
                  style={{ backgroundColor: candleColors.wickDownColor }}
                />
                <div
                  className="absolute w-4 h-8 rounded-[2px]"
                  style={{ backgroundColor: candleColors.downColor }}
                />
              </div>
              <span className="text-[11px] font-medium text-stone-400">Turun (Bearish)</span>
            </div>
          </div>

          {/* Preset Themes */}
          <div>
            <div className="text-xs font-semibold text-stone-400 mb-2">
              Template Warna Latar Obsidian
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {CANDLE_COLOR_PRESETS.map((preset) => {
                const active =
                  candleColors.upColor === preset.colors.upColor &&
                  candleColors.downColor === preset.colors.downColor &&
                  candleColors.wickUpColor === preset.colors.wickUpColor &&
                  candleColors.wickDownColor === preset.colors.wickDownColor;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => commitColors({ ...preset.colors })}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-left transition-colors ${
                      active
                        ? 'bg-[#D99B38]/15 border-[#EAB354]/50 text-[#F5C970]'
                        : 'bg-[#0B0B0D] border-white/[0.08] text-stone-200 hover:bg-white/[0.05] hover:border-white/[0.14]'
                    }`}
                  >
                    <span className="flex items-center gap-1 shrink-0 bg-[#18181C] px-1.5 py-1 rounded border border-white/[0.06]">
                      <span className="relative w-2 h-5 flex items-center justify-center">
                        <span
                          className="w-px h-5"
                          style={{ backgroundColor: preset.colors.wickUpColor }}
                        />
                        <span
                          className="absolute w-2 h-3 rounded-[1px]"
                          style={{ backgroundColor: preset.colors.upColor }}
                        />
                      </span>
                      <span className="relative w-2 h-5 flex items-center justify-center">
                        <span
                          className="w-px h-5"
                          style={{ backgroundColor: preset.colors.wickDownColor }}
                        />
                        <span
                          className="absolute w-2 h-3 rounded-[1px]"
                          style={{ backgroundColor: preset.colors.downColor }}
                        />
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold truncate">{preset.label}</span>
                      <span className="block text-[10px] text-stone-400 truncate">
                        {preset.note}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Color Pickers */}
          <div className="space-y-2.5 pt-2.5 border-t border-white/[0.08]">
            <div className="text-xs font-semibold text-stone-400">Kustomisasi Warna</div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.08] hover:border-white/[0.15] cursor-pointer transition-colors">
                <div>
                  <div className="text-xs font-medium text-[#F2F0EB]">Body Naik</div>
                  <div className="text-[11px] font-mono tabular-nums text-stone-400">{candleColors.upColor}</div>
                </div>
                <input
                  type="color"
                  value={candleColors.upColor}
                  onChange={(e) => updateUpBody(e.target.value)}
                  className="w-9 h-8 p-0.5 rounded bg-transparent border border-white/[0.15] cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.08] hover:border-white/[0.15] cursor-pointer transition-colors">
                <div>
                  <div className="text-xs font-medium text-[#F2F0EB]">Body Turun</div>
                  <div className="text-[11px] font-mono tabular-nums text-stone-400">{candleColors.downColor}</div>
                </div>
                <input
                  type="color"
                  value={candleColors.downColor}
                  onChange={(e) => updateDownBody(e.target.value)}
                  className="w-9 h-8 p-0.5 rounded bg-transparent border border-white/[0.15] cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.08] hover:border-white/[0.15] cursor-pointer transition-colors">
                <div>
                  <div className="text-xs font-medium text-[#F2F0EB]">Sumbu Naik</div>
                  <div className="text-[11px] font-mono tabular-nums text-stone-400">{candleColors.wickUpColor}</div>
                </div>
                <input
                  type="color"
                  value={candleColors.wickUpColor}
                  onChange={(e) => updateUpWick(e.target.value)}
                  className="w-9 h-8 p-0.5 rounded bg-transparent border border-white/[0.15] cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B0B0D] border border-white/[0.08] hover:border-white/[0.15] cursor-pointer transition-colors">
                <div>
                  <div className="text-xs font-medium text-[#F2F0EB]">Sumbu Turun</div>
                  <div className="text-[11px] font-mono tabular-nums text-stone-400">{candleColors.wickDownColor}</div>
                </div>
                <input
                  type="color"
                  value={candleColors.wickDownColor}
                  onChange={(e) => updateDownWick(e.target.value)}
                  className="w-9 h-8 p-0.5 rounded bg-transparent border border-white/[0.15] cursor-pointer shrink-0"
                />
              </label>
            </div>
            {colorErr && (
              <div className="px-3 py-2 rounded-lg bg-[#E5484D]/10 border border-[#E5484D]/30 text-xs text-[#F29C9F]">
                {colorErr}
              </div>
            )}
          </div>
        </div>

        <div className="px-4 py-3 border-t border-white/[0.08] flex items-center justify-between gap-3 bg-[#0F0F12]">
          <button
            type="button"
            disabled={isDefault}
            onClick={onResetDefault}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] disabled:opacity-40 text-xs font-semibold text-stone-200 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#EAB354]" />
            <span>Reset Default</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#D99B38] hover:bg-[#EAB354] active:bg-[#F5C970] text-[#0B0B0D] text-xs font-bold transition-colors"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
}
