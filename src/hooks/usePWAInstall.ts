import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

// Capture the browser install event as early as possible (module scope, before
// React mounts) so a prompt fired during boot is never missed.
let capturedInstallEvent: BeforeInstallPromptEvent | null = null;
const INSTALL_AVAILABLE_EVENT = 'pm:pwa-install-available';

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event: Event) => {
    event.preventDefault();
    if (!capturedInstallEvent) {
      capturedInstallEvent = event as BeforeInstallPromptEvent;
      window.dispatchEvent(new CustomEvent(INSTALL_AVAILABLE_EVENT));
    }
  });
}

const DISMISS_STORAGE_KEY = 'pm_pwa_install_dismissed_at';
const DISMISS_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function detectInstalledMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
    const isMinimalUi = window.matchMedia('(display-mode: minimal-ui)').matches;
    // NB: (display-mode: fullscreen) di beberapa engine juga match ketika page
    // masuk fullscreen via Fullscreen API (bukan karena app ter-install).
    // Guard dengan cek fullscreenElement aktif agar toggle "Layar Penuh"
    // di dalam app tidak salah mengubah status ter-install.
    const isFullscreenMode =
      window.matchMedia('(display-mode: fullscreen)').matches &&
      !Boolean(getFullscreenElement());
    const isIOSStandalone =
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
    return isStandalone || isMinimalUi || isFullscreenMode || isIOSStandalone;
  } catch {
    return false;
  }
}

function detectIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isAppleTouch = /iPad|iPhone|iPod/.test(ua);
  const isIPadOS =
    window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints ?? 0) > 1;
  return isAppleTouch || isIPadOS;
}

function detectAndroid(): boolean {
  if (typeof window === 'undefined') return false;
  return /Android/i.test(window.navigator.userAgent || '');
}

function readIsDismissedRecently(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts) || ts <= 0) return false;
    return Date.now() - ts < DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function checkCanFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as Document & { webkitFullscreenEnabled?: boolean };
  const root = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  return Boolean(
    (doc.fullscreenEnabled || doc.webkitFullscreenEnabled) &&
      (typeof root.requestFullscreen === 'function' ||
        typeof root.webkitRequestFullscreen === 'function')
  );
}

export interface PWAInstallState {
  canPrompt: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isDismissedRecently: boolean;
  canFullscreen: boolean;
  isFullscreen: boolean;
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  dismissPrompt: () => void;
  toggleFullscreen: () => Promise<boolean>;
}

export function usePWAInstall(): PWAInstallState {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => capturedInstallEvent
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectInstalledMode());
  const [isDismissedRecently, setIsDismissedRecently] = useState<boolean>(() =>
    readIsDismissedRecently()
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(getFullscreenElement()));
  const [canFullscreen] = useState<boolean>(() => checkCanFullscreen());
  const [isIOS] = useState<boolean>(() => detectIOS());
  const [isAndroid] = useState<boolean>(() => detectAndroid());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      capturedInstallEvent = event as BeforeInstallPromptEvent;
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleInstallAvailable = () => {
      if (capturedInstallEvent) {
        setDeferredPrompt(capturedInstallEvent);
      }
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      try {
        window.localStorage.removeItem(DISMISS_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      setIsDismissedRecently(false);
    };

    const handleDisplayModeChange = () => {
      // Hanya media query standalone/minimal-ui yang dipantau; perubahan
      // display-mode: fullscreen akibat Fullscreen API tidak boleh dianggap
      // sebagai perubahan status instalasi.
      setIsInstalled((prev) => prev || detectInstalledMode());
    };

    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(getFullscreenElement()));
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener(INSTALL_AVAILABLE_EVENT, handleInstallAvailable);
    window.addEventListener('appinstalled', handleAppInstalled);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

    let standaloneMq: MediaQueryList | null = null;
    try {
      standaloneMq = window.matchMedia('(display-mode: standalone)');
      standaloneMq.addEventListener?.('change', handleDisplayModeChange);
    } catch {
      // Ignore unsupported matchMedia listeners
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener(INSTALL_AVAILABLE_EVENT, handleInstallAvailable);
      window.removeEventListener('appinstalled', handleAppInstalled);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      standaloneMq?.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = deferredPrompt ?? capturedInstallEvent;
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      capturedInstallEvent = null;
      setDeferredPrompt(null);
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
      }
      return choice.outcome;
    } catch {
      capturedInstallEvent = null;
      setDeferredPrompt(null);
      return 'unavailable';
    }
  }, [deferredPrompt]);

  const dismissPrompt = useCallback(() => {
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // Ignore storage errors
    }
    setIsDismissedRecently(true);
  }, []);

  const toggleFullscreen = useCallback(async (): Promise<boolean> => {
    if (typeof document === 'undefined') return false;
    try {
      const current = getFullscreenElement();
      if (current) {
        const doc = document as Document & {
          webkitExitFullscreen?: () => Promise<void> | void;
        };
        if (typeof doc.exitFullscreen === 'function') {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
        setIsFullscreen(false);
        return false;
      }

      const root = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void;
      };
      if (typeof root.requestFullscreen === 'function') {
        await root.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      } else if (typeof root.webkitRequestFullscreen === 'function') {
        await root.webkitRequestFullscreen();
      }
      const entered = Boolean(getFullscreenElement());
      setIsFullscreen(entered);
      return entered;
    } catch {
      return Boolean(getFullscreenElement());
    }
  }, []);

  return {
    canPrompt: deferredPrompt !== null,
    isInstalled,
    isIOS,
    isAndroid,
    isDismissedRecently,
    canFullscreen,
    isFullscreen,
    promptInstall,
    dismissPrompt,
    toggleFullscreen,
  };
}
