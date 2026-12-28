import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Maximize,
  Minimize,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';

interface PWAInstallModalProps {
  isOpen: boolean;
  canPrompt: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  canFullscreen: boolean;
  isFullscreen: boolean;
  onClose: () => void;
  onDismiss: () => void;
  onInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  onToggleFullscreen: () => Promise<boolean>;
}

export const PWAInstallModal: React.FC<PWAInstallModalProps> = ({
  isOpen,
  canPrompt,
  isInstalled,
  isIOS,
  isAndroid,
  canFullscreen,
  isFullscreen,
  onClose,
  onDismiss,
  onInstall,
  onToggleFullscreen,
}) => {
  const [installing, setInstalling] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStatusMessage(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onDismiss]);

  if (!isOpen) return null;

  const handleInstallClick = async () => {
    if (installing) return;
    setInstalling(true);
    setStatusMessage(null);
    try {
      const outcome = await onInstall();
      if (outcome === 'accepted') {
        onClose();
      } else if (outcome === 'dismissed') {
        setStatusMessage('Instalasi dibatalkan. Anda dapat menginstall kapan saja dari menu ini.');
      } else {
        setStatusMessage('Gunakan menu browser untuk menambahkan aplikasi ke layar utama.');
      }
    } finally {
      setInstalling(false);
    }
  };

  const handleFullscreenClick = async () => {
    await onToggleFullscreen();
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pm-pwa-install-title"
      data-pwa-install-modal
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onDismiss();
        }
      }}
    >
      <div className="animate-modal-in relative w-full max-w-md overflow-hidden rounded-2xl border border-[#EAB354]/25 bg-[#121215] text-[#F2F0EB] shadow-[0_24px_80px_rgba(0,0,0,0.72)]">
        <div className="pointer-events-none h-[2px] w-full bg-gradient-to-r from-transparent via-[#EAB354] to-transparent opacity-80" />

        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 pt-5 pb-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#EAB354]/30 bg-[#18181C] shadow-[0_0_24px_rgba(234,179,84,0.14)]">
              <img
                src="/icon.svg"
                alt="Ikon Deddy Super Terminal"
                className="h-9 w-9 object-contain"
              />
            </div>
            <div className="min-w-0">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#EAB354]">
                Web App • Fullscreen
              </p>
              <h2
                id="pm-pwa-install-title"
                className="mt-0.5 text-base font-bold leading-snug text-[#F2F0EB]"
              >
                Install Deddy Super Terminal
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            data-sound="close"
            aria-label="Tutup jendela instalasi"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#18181C] text-[#A8A49B] transition-colors hover:border-[#EAB354]/40 hover:bg-[#202026] hover:text-[#F2F0EB]"
          >
            <X size={17} />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <p className="text-[13px] leading-relaxed text-[#C9C4BA]">
            Pasang aplikasi langsung ke perangkat Anda agar terbuka dalam mode{' '}
            <strong className="font-semibold text-[#F5C970]">layar penuh (fullscreen)</strong>{' '}
            penuh kiri, kanan, atas, dan bawah tanpa bilah alamat browser.
          </p>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-white/[0.07] bg-[#18181C] px-2.5 py-2.5 text-center">
              <Maximize size={15} className="mx-auto text-[#F5C970]" />
              <div className="mt-1.5 text-[11px] font-semibold text-[#F2F0EB]">Layar Penuh</div>
              <div className="mt-0.5 text-[10px] text-[#9A958B]">Edge-to-edge</div>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#18181C] px-2.5 py-2.5 text-center">
              <Smartphone size={15} className="mx-auto text-[#F5C970]" />
              <div className="mt-1.5 text-[11px] font-semibold text-[#F2F0EB]">Ikon Langsung</div>
              <div className="mt-0.5 text-[10px] text-[#9A958B]">Layar utama</div>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#18181C] px-2.5 py-2.5 text-center">
              <Download size={15} className="mx-auto text-[#F5C970]" />
              <div className="mt-1.5 text-[11px] font-semibold text-[#F2F0EB]">Akses Cepat</div>
              <div className="mt-0.5 text-[10px] text-[#9A958B]">Cache lokal</div>
            </div>
          </div>

          {isInstalled ? (
            <div className="flex items-start gap-3 rounded-xl border border-[#22C58B]/30 bg-[#22C58B]/10 p-3.5 text-[12.5px] text-[#D8F7EA]">
              <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[#22C58B]" />
              <div>
                <div className="font-semibold text-[#F2F0EB]">Aplikasi sudah terpasang</div>
                <p className="mt-0.5 text-[12px] text-[#A9D7C5]">
                  Deddy Super Terminal sudah berjalan sebagai aplikasi di perangkat Anda.
                </p>
              </div>
            </div>
          ) : canPrompt ? (
            <div className="rounded-xl border border-[#EAB354]/20 bg-[#18181C] p-3.5 text-[12px] text-[#C9C4BA]">
              Perangkat Anda mendukung instalasi satu klik langsung ke layar utama dengan tampilan
              fullscreen penuh.
            </div>
          ) : isIOS ? (
            <div className="space-y-2.5 rounded-xl border border-[#EAB354]/25 bg-[#18181C] p-3.5">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#F5C970]">
                Panduan Instalasi Safari (iOS)
              </p>
              <ol className="space-y-2 text-[12.5px] text-[#D7D3CA]">
                <li className="flex items-center gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#EAB354]/20 font-mono text-[10px] font-bold text-[#F5C970]">
                    1
                  </span>
                  <span className="inline-flex items-center gap-1.5 flex-wrap">
                    Ketuk tombol <strong className="text-[#F2F0EB]">Share</strong>
                    <Share size={13} className="text-[#F5C970]" /> di bilah Safari
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#EAB354]/20 font-mono text-[10px] font-bold text-[#F5C970]">
                    2
                  </span>
                  <span className="inline-flex items-center gap-1.5 flex-wrap">
                    Pilih <strong className="text-[#F2F0EB]">Tambah ke Layar Utama</strong>
                    <PlusSquare size={13} className="text-[#F5C970]" />
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#EAB354]/20 font-mono text-[10px] font-bold text-[#F5C970]">
                    3
                  </span>
                  <span>
                    Ketuk <strong className="text-[#F2F0EB]">Tambah</strong> lalu buka dari layar
                    utama
                  </span>
                </li>
              </ol>
            </div>
          ) : (
            <div className="space-y-2 rounded-xl border border-[#EAB354]/20 bg-[#18181C] p-3.5">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#F5C970]">
                {isAndroid ? 'Panduan Instalasi Android' : 'Panduan Instalasi Browser'}
              </p>
              <p className="text-[12.5px] leading-relaxed text-[#D7D3CA]">
                Buka menu browser{' '}
                <MoreVertical size={13} className="inline -mt-0.5 text-[#F5C970]" /> lalu pilih{' '}
                <strong className="text-[#F2F0EB]">Install app</strong> atau{' '}
                <strong className="text-[#F2F0EB]">Tambahkan ke layar utama</strong>.
              </p>
            </div>
          )}

          {statusMessage && (
            <p className="rounded-lg border border-white/[0.08] bg-[#202026] px-3 py-2 text-[12px] text-[#E6D4B2]">
              {statusMessage}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-white/[0.08] bg-[#0F0F12] px-5 py-4">
          {!isInstalled && canPrompt && (
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstallClick()}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#F5C970] via-[#EAB354] to-[#D99B38] px-4 py-2.5 text-[13px] font-bold text-[#0B0B0D] shadow-[0_6px_22px_rgba(234,179,84,0.28)] transition hover:brightness-105 active:scale-[0.99] disabled:opacity-60"
            >
              <Download size={16} />
              <span>{installing ? 'Menyiapkan instalasi...' : 'Install Sekarang'}</span>
            </button>
          )}

          <div className="flex items-center gap-2">
            {canFullscreen && (
              <button
                type="button"
                onClick={() => void handleFullscreenClick()}
                className="flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl border border-[#EAB354]/30 bg-[#18181C] px-3.5 py-2 text-[12.5px] font-semibold text-[#F5C970] transition-colors hover:border-[#EAB354]/55 hover:bg-[#202026]"
              >
                {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
                <span>{isFullscreen ? 'Keluar Fullscreen' : 'Layar Penuh'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onDismiss}
              data-sound="close"
              className="flex min-h-[42px] flex-1 items-center justify-center rounded-xl border border-white/[0.1] bg-[#18181C] px-3.5 py-2 text-[12.5px] font-semibold text-[#C9C4BA] transition-colors hover:bg-[#202026] hover:text-[#F2F0EB]"
            >
              {isInstalled ? 'Tutup' : 'Nanti saja'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
