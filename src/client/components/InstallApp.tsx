import React, { useEffect, useState } from 'react';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const display = window.matchMedia('(display-mode: standalone)');
const standalone = () => display.matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
let prompt: InstallPrompt | null = null;
let installedHere = false;
const notify = () => window.dispatchEvent(new Event('academy-install-change'));
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  prompt = event as InstallPrompt;
  notify();
});
window.addEventListener('appinstalled', () => { installedHere = true; prompt = null; notify(); });

export function InstallApp({ hr, instructions = true }: { hr: boolean; instructions?: boolean }) {
  const [installed, setInstalled] = useState(() => standalone() || installedHere);
  const [available, setAvailable] = useState(Boolean(prompt));
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const update = () => { setInstalled(standalone() || installedHere); setAvailable(Boolean(prompt)); };
    window.addEventListener('academy-install-change', update);
    display.addEventListener('change', update);
    return () => {
      window.removeEventListener('academy-install-change', update);
      display.removeEventListener('change', update);
    };
  }, []);
  if (installed || !window.isSecureContext || (!instructions && !available)) return null;
  return <div className="space-y-2 print:hidden">
    <button type="button" className="min-h-11 rounded-lg border border-current px-3 text-sm" onClick={async () => {
      if (!prompt) { setHelp(!help); return; }
      const current = prompt;
      prompt = null;
      notify();
      try {
        await current.prompt();
        if ((await current.userChoice).outcome === 'accepted') setInstalled(true);
      } catch { setHelp(true); }
    }}>{hr ? 'Instaliraj aplikaciju' : 'Install app'}</button>
    {help && <p className="max-w-sm text-sm">{hr
      ? 'U izborniku preglednika odaberite Instaliraj aplikaciju ako je dostupno. U Safariju na iPhoneu otvorite Dijeli → Dodaj na početni zaslon.'
      : 'Open the browser menu and choose Install app if available. In Safari on iPhone, choose Share → Add to Home Screen.'}</p>}
  </div>;
}
