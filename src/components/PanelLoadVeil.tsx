import { useEffect, useState } from 'react';

/*
 * PanelLoadVeil - boot animation shown inside a feature panel
 * (modal, workspace overlay) while its content mounts and hydrates.
 * The veil fades in over the panel surface and fades away to reveal content.
 */

export function usePanelBoot(minMs = 460): boolean {
  const [booting, setBooting] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setBooting(false), minMs);
    return () => window.clearTimeout(timer);
  }, [minMs]);
  return booting;
}

/** Close a feature panel with the Escape key (desktop-first convention). */
export function useEscapeToClose(onClose: () => void, active = true): void {
  useEffect(() => {
    if (!active) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose, active]);
}

interface PanelLoadVeilProps {
  show: boolean;
  label?: string;
}

export function PanelLoadVeil({ show, label = 'Memuat' }: PanelLoadVeilProps) {
  const [rendered, setRendered] = useState(show);
  useEffect(() => {
    if (show) {
      setRendered(true);
      return;
    }
    if (!rendered) return;
    const timer = window.setTimeout(() => setRendered(false), 220);
    return () => window.clearTimeout(timer);
  }, [show, rendered]);
  if (!rendered) return null;
  return (
    <div className={`pm-panel-veil${show ? '' : ' is-leaving'}`} role="status" aria-live="polite" aria-label={label}>
      <div className="pm-panel-veil-inner">
        <div className="pm-panel-veil-ring" aria-hidden="true" />
        <span className="pm-panel-veil-label">{label}</span>
        <div className="pm-panel-veil-bar" aria-hidden="true" />
      </div>
    </div>
  );
}
