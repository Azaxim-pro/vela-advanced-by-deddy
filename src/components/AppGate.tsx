import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, BarChart3 } from 'lucide-react';
import { warmupSymbolsBackground } from '../services/binanceApi';
import { SplashGlobe3D } from './SplashGlobe3D';

const BOOT_MIN_MS = 3_000;
const BOOT_MAX_MS = 5_000;

type GatePhase = 'splash' | 'boot' | 'app';

const BootScreen: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [progress, setProgress] = useState(6);

  useEffect(() => {
    const started = Date.now();
    let done = false;
    warmupSymbolsBackground();
    const finish = () => {
      if (done) return;
      done = true;
      const elapsed = Date.now() - started;
      const wait = Math.max(0, BOOT_MIN_MS - elapsed);
      setTimeout(onDone, wait + 250);
    };
    // deadline keras 5 detik: preloading lambat tidak boleh membekukan akses
    const deadline = setTimeout(finish, BOOT_MAX_MS);
    const tick = setInterval(() => {
      const elapsed = Date.now() - started;
      setProgress(Math.min(97, 6 + (elapsed / (BOOT_MIN_MS + 600)) * 92));
    }, 120);
    // penyelesaian cepat bila preloading selesai sebelum deadline
    const quick = setTimeout(finish, Math.max(BOOT_MIN_MS, 800));
    return () => { clearTimeout(deadline); clearInterval(tick); clearTimeout(quick); };
  }, [onDone]);

  return (
    <div
      className="absolute inset-0 flex items-center justify-center"
      data-boot-screen
      style={{
        background:
          'radial-gradient(ellipse 60% 44% at 50% 8%, rgba(217,155,56,0.085), transparent 62%), radial-gradient(ellipse 50% 40% at 88% 92%, rgba(217,155,56,0.04), transparent 58%), #0B0B0D',
      }}
    >
      <div className="w-full max-w-sm px-6 text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-xl bg-[#D99B38]/12 border border-[#D99B38]/34 flex items-center justify-center">
          <BarChart3 className="w-6 h-6 text-[#EAB354]" />
        </div>
        <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden border border-white/[0.06]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#C8882A] via-[#EAB354] to-[#F5C970] transition-[width] duration-150"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>
    </div>
  );
};

export const AppGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [phase, setPhase] = useState<GatePhase>('splash');

  const handleBootDone = useCallback(() => setPhase('app'), []);
  const enterTerminal = useCallback(() => setPhase('boot'), []);

  if (phase === 'app') {
    return <>{children}</>;
  }

  return (
    <div className="fixed inset-0 bg-[#09090B] overflow-hidden" data-app-gate={phase}>
      <SplashGlobe3D compact={phase !== 'splash'} />

      {phase === 'splash' && (
        <div
          className="absolute inset-x-0 bottom-0 z-10 flex justify-center pb-10 sm:pb-12"
          data-splash-screen
        >
          <button
            type="button"
            onClick={enterTerminal}
            data-splash-enter
            autoFocus
            aria-label="Buka terminal"
            title="Masuk ke terminal pasar"
            className="min-h-[52px] px-8 py-3 rounded-xl bg-[#EAB354] hover:bg-[#F5C970] active:bg-[#D99B38] border border-[#F5C970]/40 text-[#0B0B0D] text-sm font-semibold inline-flex items-center gap-2.5 shadow-[0_12px_36px_rgba(0,0,0,0.6),0_0_24px_rgba(217,155,56,0.22)] transition-all active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C970]/80"
          >
            <span className="whitespace-nowrap">Masuk ke Terminal</span>
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      )}

      {phase === 'boot' && <BootScreen onDone={handleBootDone} />}
    </div>
  );
};
