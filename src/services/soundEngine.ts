/*
 * SoundFX engine - premium UI feedback sounds synthesized with the Web Audio API.
 * Zero asset files: every sound is generated on the fly, keeping the bundle light.
 *
 * - One shared, lazily-created AudioContext (unlocked by the first user gesture).
 * - Global capture listener plays a sound for every button press; a button can
 *   override its sound with `data-sound="nav|open|close|toggle|tap|success|error|none"`.
 * - Sounds are ALWAYS on: there is no mute state, no toggle and no stored
 *   preference - every button press gives audio feedback.
 */

export type SoundName =
  | 'tap'
  | 'nav'
  | 'open'
  | 'close'
  | 'toggle'
  | 'success'
  | 'error'
  | 'remove';

const MAX_ACTIVE_VOICES = 8;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let activeVoices = 0;

function ensureContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => { /* ignored */ });
  return ctx;
}

interface Voice {
  gain: GainNode;
  stopAt: number;
}

const liveVoices = new Set<Voice>();

function tone(
  at: number,
  opts: {
    type?: OscillatorType;
    freq: number;
    endFreq?: number;
    dur: number;
    gain?: number;
    attack?: number;
    filter?: { type: BiquadFilterType; freq: number; q?: number; endFreq?: number };
  },
): void {
  const audio = ctx;
  if (!audio || !master) return;
  const { type = 'sine', freq, endFreq, dur, gain = 0.12, attack = 0.004 } = opts;
  const osc = audio.createOscillator();
  const env = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), at + dur);

  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(gain, at + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(env);

  let tail: AudioNode = env;
  if (opts.filter) {
    const bq = audio.createBiquadFilter();
    bq.type = opts.filter.type;
    bq.frequency.setValueAtTime(opts.filter.freq, at);
    if (opts.filter.endFreq !== undefined) bq.frequency.exponentialRampToValueAtTime(Math.max(1, opts.filter.endFreq), at + dur);
    bq.Q.value = opts.filter.q ?? 0.8;
    env.connect(bq);
    tail = bq;
  }
  tail.connect(master);

  const voice: Voice = { gain: env, stopAt: at + dur + 0.05 };
  liveVoices.add(voice);
  activeVoices += 1;
  osc.start(at);
  osc.stop(voice.stopAt);
  osc.onended = () => {
    liveVoices.delete(voice);
    activeVoices = Math.max(0, activeVoices - 1);
    try {
      env.disconnect();
      osc.disconnect();
    } catch { /* already disconnected */ }
  };
}

/** Play one of the named UI sounds. Safe to call before any user gesture. */
export function playSound(name: SoundName): void {
  const audio = ensureContext();
  if (!audio) return;
  // Voice budget keeps rapid clicking crisp instead of mushy.
  if (activeVoices >= MAX_ACTIVE_VOICES) return;
  const t0 = audio.currentTime + 0.001;

  switch (name) {
    case 'tap': {
      // Soft glass tick: fast pitch drop with a airy high overtone.
      tone(t0, { type: 'triangle', freq: 1650, endFreq: 950, dur: 0.055, gain: 0.055 });
      tone(t0 + 0.012, { type: 'sine', freq: 2600, dur: 0.03, gain: 0.022 });
      break;
    }
    case 'nav': {
      // Workspace jump: rising sweep + faint chime tail.
      tone(t0, { type: 'sawtooth', freq: 300, endFreq: 700, dur: 0.16, gain: 0.05, filter: { type: 'lowpass', freq: 500, endFreq: 2400, q: 1.4 } });
      tone(t0 + 0.06, { type: 'sine', freq: 880, dur: 0.14, gain: 0.045 });
      tone(t0 + 0.11, { type: 'sine', freq: 1320, dur: 0.12, gain: 0.03 });
      break;
    }
    case 'open': {
      // Panel unfold: smooth upward glide with shimmer.
      tone(t0, { type: 'triangle', freq: 340, endFreq: 820, dur: 0.2, gain: 0.06 });
      tone(t0 + 0.09, { type: 'sine', freq: 1240, dur: 0.1, gain: 0.028 });
      break;
    }
    case 'close': {
      // Panel fold: mirrored downward glide.
      tone(t0, { type: 'triangle', freq: 640, endFreq: 260, dur: 0.16, gain: 0.055 });
      break;
    }
    case 'toggle': {
      // Switch flip: two quick round pops, pitch up = "on".
      tone(t0, { type: 'square', freq: 520, dur: 0.03, gain: 0.035, filter: { type: 'lowpass', freq: 1800 } });
      tone(t0 + 0.045, { type: 'square', freq: 820, dur: 0.035, gain: 0.035, filter: { type: 'lowpass', freq: 2400 } });
      break;
    }
    case 'success': {
      // Confirmation bell arpeggio.
      tone(t0, { type: 'sine', freq: 660, dur: 0.14, gain: 0.06 });
      tone(t0 + 0.08, { type: 'sine', freq: 880, dur: 0.16, gain: 0.055 });
      tone(t0 + 0.16, { type: 'sine', freq: 1320, dur: 0.22, gain: 0.05 });
      break;
    }
    case 'error': {
      // Low double buzz, unmistakably a "no".
      tone(t0, { type: 'sawtooth', freq: 170, dur: 0.1, gain: 0.05, filter: { type: 'lowpass', freq: 700, q: 2 } });
      tone(t0 + 0.13, { type: 'sawtooth', freq: 150, dur: 0.12, gain: 0.05, filter: { type: 'lowpass', freq: 640, q: 2 } });
      break;
    }
    case 'remove': {
      // Soft low thud for deletions.
      tone(t0, { type: 'sine', freq: 240, endFreq: 120, dur: 0.14, gain: 0.07 });
      break;
    }
  }
}

function resolveSoundFor(el: Element): SoundName | null {
  const explicit = el.getAttribute('data-sound');
  if (explicit) {
    if (explicit === 'none' || explicit === 'off') return null;
    if (['tap', 'nav', 'open', 'close', 'toggle', 'success', 'error', 'remove'].includes(explicit)) {
      return explicit as SoundName;
    }
  }
  // Sensible defaults by location in the app shell.
  if (el.closest('.pm-rail-nav')) return 'nav';
  if (el.closest('[data-sound-zone="close"]')) return 'close';
  return 'tap';
}

/** Install the global press listener. Idempotent; called once at app bootstrap. */
export function installGlobalButtonSounds(): void {
  if (typeof document === 'undefined') return;
  const w = window as Window & { __pmSoundInstalled?: boolean };
  if (w.__pmSoundInstalled) return;
  w.__pmSoundInstalled = true;

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== 'function') return;
      const el = target.closest<HTMLElement>('button, [role="button"], [role="tab"]');
      if (!el || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return;
      if (el.closest('[data-sound-scope="off"]')) return;
      const sound = resolveSoundFor(el);
      if (sound) playSound(sound);
    },
    { capture: true, passive: true },
  );
}
