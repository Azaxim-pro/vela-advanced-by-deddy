import { Palette, RotateCcw, User as UserIcon, Wallet, X } from 'lucide-react';
import { PanelLoadVeil, usePanelBoot } from './PanelLoadVeil';
import { type MainScreen } from '../app/terminalHelpers';

/*
 * Quick actions panel – terminal settings & tools with a boot veil.
 */
export function QuickActionsPanel({ onClose, onNavigate, onOpenCandleColors, onResetChart, onOpenAccount }: {
  onClose: () => void;
  onNavigate: (screen: MainScreen) => void;
  onOpenCandleColors: () => void;
  onResetChart: () => void;
  onOpenAccount: () => void;
}) {
  const booting = usePanelBoot(380);
  return (
    <div className="pm-feature-screen-shell pm-quick-workspace-shell" role="dialog" aria-modal="true" aria-label="Aksi cepat">
      <section className="pm-feature-screen-panel pm-quick-workspace-panel">
        <PanelLoadVeil show={booting} label="Menyiapkan alat" />
        <header className="pm-quick-header">
          <div><strong>Aksi cepat</strong><small>Pengaturan dan alat terminal</small></div>
          <button type="button" className="pm-icon-button" data-sound="close" onClick={onClose} aria-label="Tutup menu"><X size={18} /></button>
        </header>
        <div className="pm-quick-page-content">
          <div className="pm-quick-grid">
            <button type="button" data-sound="nav" onClick={() => { onClose(); onNavigate('trade'); }}>
              <Wallet size={20} /><span>Trade</span><small>Eksekusi dan order terbuka</small>
            </button>
            <button type="button" onClick={() => { onClose(); onOpenCandleColors(); }}>
              <Palette size={20} /><span>Warna candle</span><small>Warna naik/turun</small>
            </button>
            <button type="button" onClick={() => { onClose(); onResetChart(); }}>
              <RotateCcw size={20} /><span>Reset chart</span><small>Skala dan posisi</small>
            </button>
            <button type="button" onClick={() => { onClose(); onOpenAccount(); }}>
              <UserIcon size={20} /><span>Akun</span><small>Profil & favorit</small>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
