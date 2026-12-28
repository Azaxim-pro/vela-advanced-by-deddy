/*
 *  Deddy Super Terminal - device scale engine.
 *
 *  One deterministic mapping from the real viewport to a logical (design)
 *  viewport. The desktop design is authored for a ~1280 px logical width;
 *  every non-desktop device renders that SAME design at a uniform scale
 *  factor, so the layout stays 1:1 with the desktop - only the size differs.
 *
 *   scale = clamp(viewportWidth / REFERENCE, S_MIN, S_MAX)
 *   - landscape: REFERENCE = 1280 (desktop reference width)
 *   - portrait:  REFERENCE = 1200 (guarantees the one-row desktop
 *                                  header once the width >= ~790 px)
 *
 *  Limits (deliberate, audited):
 *   S_MIN = 0.68 - readability/touch floor. At 0.68 a 13px label renders
 *                  ~8.8 CSS px (~24 device px on a dpr-2.75 phone) and a 48px rail
 *                  button ~33 CSS px (~67 device px): legible and tappable.
 *   S_MAX = 1    - never upscale; viewports wider than the reference keep
 *                  the authored size exactly.
 *
 *  Chart-size parity contract: the chart stage must cover the same viewport
 *  fraction as the desktop reference on every device. Chrome is budgeted per
 *  tier so the stage fraction never falls meaningfully below the desktop
 *  baseline (~87% of viewport height at 1440x900):
 *   - phone tier:      two-row compact header (~98) + wrapped timeframe bar
 *                      (~74) - every desktop control stays visible (clock, stream
 *                      status, favorites, all timeframes); stage ~85% of the viewport
 *   - short viewports: 40 + ~32 + 8 padding -> >= 85% stage even at 390 tall
 *  The layout audit asserts this per viewport.
 *
 *  The factor is applied as CSS `zoom` on the application shell together
 *  with a height compensation (100dvh / scale), so the shell always fills
 *  the real viewport while every px inside renders at exactly `scale`
 *  times its authored size. Charts keep measuring their containers in
 *  logical px (clientWidth/ResizeObserver are zoom-invariant under the
 *  standardized CSS zoom model), so Lightweight Charts stay pixel-exact.
 *
 *  Structural variants are driven by classes on <html> computed from the
 *  LOGICAL width, not the real viewport:
 *   pm-tier-desktop   logical >= 1100  - full desktop contract
 *   pm-tier-tablet    640..1099        - icon rail tightens, desktop rows
 *   pm-tier-phone     logical < 640    - compact phone contract
 *   pm-orient-portrait | pm-orient-landscape
 *   pm-short          - very short viewport (compact chrome, landscape)
 *   pm-wide-logical   - logical >= 1600 (roomier rail)
 *   pm-tight-logical  - logical < 500 (phone subset; stream pill text hides)
 */

export type DeviceTier = 'desktop' | 'tablet' | 'phone';
export type DeviceOrientation = 'landscape' | 'portrait';

export interface DeviceScaleState {
  scale: number;
  tier: DeviceTier;
  orientation: DeviceOrientation;
  short: boolean;
  logicalWidth: number;
  logicalHeight: number;
}

/** Desktop reference width: the design target for scale = 1. */
const REF_LANDSCAPE = 1280;
/** Portrait reference width: keeps the desktop one-row header on tablets. */
const REF_PORTRAIT = 1200;
/** Readability floor: never render UI below 68% of authored size. */
const S_MIN = 0.68;
/** Never upscale beyond the authored desktop size. */
const S_MAX = 1;
/** Logical width where the full desktop contract applies. */
const TIER_DESKTOP_MIN = 1100;
/** Logical width under which the compact phone contract applies. */
const TIER_PHONE_MAX = 639;

export function computeDeviceScale(
  viewportWidth: number,
  viewportHeight: number,
): DeviceScaleState {
  const w = Math.max(1, Math.round(viewportWidth));
  const h = Math.max(1, Math.round(viewportHeight));
  const orientation: DeviceOrientation = h > w ? 'portrait' : 'landscape';
  const reference = orientation === 'portrait' ? REF_PORTRAIT : REF_LANDSCAPE;
  const raw = w / reference;
  const scale = Math.min(S_MAX, Math.max(S_MIN, raw));
  // Two decimals keep the CSS var stable across tiny viewport jitters.
  const rounded = Math.round(scale * 100) / 100;
  const logicalWidth = Math.round(w / rounded);
  const logicalHeight = Math.round(h / rounded);
  const tier: DeviceTier =
    logicalWidth >= TIER_DESKTOP_MIN
      ? 'desktop'
      : logicalWidth >= 640
        ? 'tablet'
        : 'phone';
  const short = (h <= 540 && orientation === 'landscape') || h <= 430;

  return { scale: rounded, tier, orientation, short, logicalWidth, logicalHeight };
}

const ROOT_STYLE_KEY = '--pm-app-scale';

export function applyDeviceScale(state: DeviceScaleState): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty(ROOT_STYLE_KEY, String(state.scale));
  const classes = root.classList;
  classes.toggle('pm-tier-desktop', state.tier === 'desktop');
  classes.toggle('pm-tier-tablet', state.tier === 'tablet');
  classes.toggle('pm-tier-phone', state.tier === 'phone');
  classes.toggle('pm-orient-portrait', state.orientation === 'portrait');
  classes.toggle('pm-orient-landscape', state.orientation === 'landscape');
  classes.toggle('pm-short', state.short);
  classes.toggle('pm-wide-logical', state.logicalWidth >= 1600);
  classes.toggle('pm-tight-logical', state.logicalWidth < 500);
}

let installed = false;

/**
 * Install the resize/orientation watcher once. Returns a cleanup that is a
 * no-op unless the caller owns the only installation (dev hot-reload etc.).
 */
export function installDeviceScaleEngine(): () => void {
  if (typeof window === 'undefined' || installed) return () => {};
  installed = true;

  let frame = 0;
  const apply = () => {
    frame = 0;
    const state = computeDeviceScale(window.innerWidth, window.innerHeight);
    applyDeviceScale(state);
  };
  const schedule = () => {
    if (frame) return;
    frame = window.requestAnimationFrame(apply);
  };

  apply();
  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('orientationchange', schedule, { passive: true });
  window.visualViewport?.addEventListener('resize', schedule, { passive: true });

  return () => {
    window.removeEventListener('resize', schedule);
    window.removeEventListener('orientationchange', schedule);
    window.visualViewport?.removeEventListener('resize', schedule);
    if (frame) window.cancelAnimationFrame(frame);
    installed = false;
  };
}
