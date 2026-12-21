// Installed-app support: the service worker (pwa/sw.js, built by vite.config.ts) and the browser's install prompt.
// Nothing here is needed to play in a browser tab; it only lets the table run in its own window and open offline.
import { create } from 'zustand';

declare const __BUILD_ID__: string;

interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

export type Platform = 'ios' | 'android' | 'desktop';

interface AppState {
  /** Running in its own window (installed), not a browser tab. */
  standalone: boolean;
  /** The browser offered its install prompt (Chrome and Edge on Windows, Mac, Android, ChromeOS). */
  canPrompt: boolean;
  /** Installed during this visit. */
  installed: boolean;
  /** The service worker controls the page, so the table opens without a network. */
  offlineReady: boolean;
  /** Site storage is marked persistent, so the browser will not clear card art to free space. */
  persisted: boolean | null;
  online: boolean;
  platform: Platform;
}

let deferred: InstallPrompt | null = null;

const isStandalone = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const platform = (): Platform => {
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
};

export const useApp = create<AppState>(() => ({
  standalone: typeof window !== 'undefined' && isStandalone(), canPrompt: false, installed: false,
  offlineReady: typeof navigator !== 'undefined' && !!navigator.serviceWorker?.controller, persisted: null,
  online: typeof navigator === 'undefined' || navigator.onLine, platform: typeof navigator === 'undefined' ? 'desktop' : platform(),
}));

/** Shows the browser's own install dialog. Only works after the browser offered it (canPrompt). */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const p = deferred; deferred = null; useApp.setState({ canPrompt: false });
  await p.prompt();
  return (await p.userChoice).outcome === 'accepted';
}

/** Asks the browser to keep this site's storage (card pool, art, saved games) when the disk is short of space. */
export async function persistStorage(): Promise<boolean | null> {
  if (!navigator.storage?.persist) return null;
  const now = (await navigator.storage.persisted?.()) || (await navigator.storage.persist());
  useApp.setState({ persisted: now });
  return now;
}

/** Reloads into the newest build. If a newer service worker is waiting, it takes over first. */
export async function reloadToNewest() {
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  if (reg?.waiting && navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    reg.waiting.postMessage('skip-waiting');
    setTimeout(() => location.reload(), 3000); // in case the hand-over never comes
    return;
  }
  location.reload();
}

export function startApp() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as InstallPrompt; useApp.setState({ canPrompt: true }); });
  window.addEventListener('appinstalled', () => { deferred = null; useApp.setState({ canPrompt: false, installed: true }); });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', () => useApp.setState({ standalone: isStandalone() }));
  window.addEventListener('online', () => useApp.setState({ online: true }));
  window.addEventListener('offline', () => useApp.setState({ online: false }));
  navigator.storage?.persisted?.().then((p) => useApp.setState({ persisted: p })).catch(() => {});
  // An installed app keeps its storage; Chrome and Edge usually grant this without asking once the app is installed.
  if (isStandalone()) void persistStorage().catch(() => {});

  // Only real builds of the multi-file site have a service worker. The dev server and the single-file build do not.
  if (__BUILD_ID__ === 'dev' || !('serviceWorker' in navigator) || location.protocol === 'file:') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' })
      .then(() => navigator.serviceWorker.ready)
      .then(() => useApp.setState({ offlineReady: true }))
      .catch(() => { /* no single-file sw.js, or the browser refused: the table still works in a tab */ });
    navigator.serviceWorker.addEventListener('controllerchange', () => useApp.setState({ offlineReady: true }));
  });
}
