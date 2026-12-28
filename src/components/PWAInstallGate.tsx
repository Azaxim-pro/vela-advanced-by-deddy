import React, { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { PWAInstallModal } from './PWAInstallModal';
import { usePWAInstall } from '../hooks/usePWAInstall';

/**
 * PWAInstallGate — komponen mandiri untuk fitur "Install sebagai Web App".
 *
 * Dipasang di src/main.tsx sebagai saudara <App /> di dalam AppGate sehingga
 * hanya aktif setelah splash selesai. Bertanggung jawab atas:
 *  - Pop-up instalasi yang muncul otomatis saat browser menandai aplikasi
 *    ini bisa diinstall (beforeinstallprompt), dengan cooldown 24 jam bila
 *    pengguna memilih "Nanti saja".
 *  - Tombol mengambang (FAB) "Install App" di kanan-bawah yang selalu bisa
 *    dipakai membuka pop-up (termasuk panduan iOS Safari).
 *  - Gaya tombol/animasi inline via <style> agar tidak menyentuh index.css.
 */
export const PWAInstallGate: React.FC = () => {
  const pwaInstall = usePWAInstall();
  const [isOpen, setIsOpen] = useState(false);
  const [showFab, setShowFab] = useState(false);
  const autoPromptedRef = useRef(false);

  // FAB tampil ketika perangkat bisa menginstall dan app belum terpasang.
  useEffect(() => {
    const installable =
      pwaInstall.canPrompt || pwaInstall.isIOS || pwaInstall.isAndroid;
    setShowFab(!pwaInstall.isInstalled && installable);
  }, [
    pwaInstall.canPrompt,
    pwaInstall.isInstalled,
    pwaInstall.isIOS,
    pwaInstall.isAndroid,
  ]);

  // Pop-up muncul otomatis satu kali per sesi saat instalasi tersedia.
  useEffect(() => {
    if (autoPromptedRef.current) return;
    if (
      !pwaInstall.canPrompt ||
      pwaInstall.isInstalled ||
      pwaInstall.isDismissedRecently
    ) {
      return;
    }
    autoPromptedRef.current = true;
    const timer = window.setTimeout(() => setIsOpen(true), 2200);
    return () => window.clearTimeout(timer);
  }, [
    pwaInstall.canPrompt,
    pwaInstall.isInstalled,
    pwaInstall.isDismissedRecently,
  ]);

  return (
    <>
      <style>{`
        @keyframes pm-pwa-fab-dot-pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.35; transform: scale(0.72); }
        }
        @keyframes pm-pwa-fab-in {
          from { opacity: 0; transform: translateY(14px) scale(0.94); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .pm-pwa-fab {
          position: fixed;
          right: 16px;
          bottom: calc(18px + env(safe-area-inset-bottom, 0px));
          z-index: 105;
          display: inline-flex;
          align-items: center;
          gap: 9px;
          min-height: 46px;
          padding: 10px 18px;
          border-radius: 999px;
          border: 1px solid rgba(234, 179, 84, 0.45);
          background: linear-gradient(180deg, #F5C970 0%, #EAB354 55%, #D99B38 100%);
          color: #0B0B0D;
          font-family: inherit;
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 0.01em;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45), 0 4px 14px rgba(234, 179, 84, 0.28);
          cursor: pointer;
          animation: pm-pwa-fab-in 0.45s cubic-bezier(0.21, 1.02, 0.73, 1) both;
          transition: filter 0.15s ease, transform 0.15s ease;
        }
        .pm-pwa-fab:hover { filter: brightness(1.06); }
        .pm-pwa-fab:active { transform: scale(0.98); }
        .pm-pwa-fab-dot {
          width: 7px;
          height: 7px;
          border-radius: 999px;
          background: #22C58B;
          box-shadow: 0 0 6px rgba(34, 197, 139, 0.85);
          animation: pm-pwa-fab-dot-pulse 1.8s ease-in-out infinite;
        }
        @media (max-width: 480px) {
          .pm-pwa-fab { right: 12px; bottom: calc(14px + env(safe-area-inset-bottom, 0px)); }
        }
      `}</style>

      {showFab && !isOpen && (
        <button
          type="button"
          className="pm-pwa-fab"
          onClick={() => setIsOpen(true)}
          title="Install aplikasi ke perangkat · layar penuh kiri-kanan-atas-bawah"
          aria-label="Install aplikasi ke perangkat"
          data-pwa-install-fab
        >
          <Download size={17} aria-hidden="true" />
          <span>Install App</span>
          <span className="pm-pwa-fab-dot" aria-hidden="true" />
        </button>
      )}

      {isOpen && (
        <PWAInstallModal
          isOpen={isOpen}
          canPrompt={pwaInstall.canPrompt}
          isInstalled={pwaInstall.isInstalled}
          isIOS={pwaInstall.isIOS}
          isAndroid={pwaInstall.isAndroid}
          canFullscreen={pwaInstall.canFullscreen}
          isFullscreen={pwaInstall.isFullscreen}
          onClose={() => setIsOpen(false)}
          onDismiss={() => {
            pwaInstall.dismissPrompt();
            setIsOpen(false);
          }}
          onInstall={pwaInstall.promptInstall}
          onToggleFullscreen={pwaInstall.toggleFullscreen}
        />
      )}
    </>
  );
};
