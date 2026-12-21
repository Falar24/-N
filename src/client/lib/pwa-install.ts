// Capture the one-shot event before the lazy settings module loads.
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}

const display = window.matchMedia('(display-mode: standalone)');
let deferred: InstallPrompt | null = null;
let installedHere = false;
const subscribers = new Set<() => void>();
const notify = () => subscribers.forEach(update => update());

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferred = event as InstallPrompt;
  installedHere = false;
  notify();
});
window.addEventListener('appinstalled', () => {
  installedHere = true;
  deferred = null;
  notify();
});
display.addEventListener?.('change', notify);

export function subscribeInstall(update: () => void) {
  subscribers.add(update);
  return () => { subscribers.delete(update); };
}

export function installState() {
  if (installedHere || display.matches || (navigator as Navigator & { standalone?: boolean }).standalone) return 'installed';
  return deferred && window.isSecureContext ? 'available' : 'manual';
}

export async function requestInstall() {
  if (!deferred || installState() !== 'available') return;
  const event = deferred;
  deferred = null;
  notify();
  try {
    await event.prompt();
    // Only appinstalled or standalone mode confirms installation.
  } catch {
    // The browser may have expired the event. Manual instructions remain visible.
  }
}
