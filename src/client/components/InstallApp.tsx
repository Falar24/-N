import { useSyncExternalStore } from 'react';
import { Download } from 'lucide-react';
import { installState, requestInstall, subscribeInstall } from '../lib/pwa-install.ts';

function instructions(hr: boolean) {
  if (!window.isSecureContext) return hr ? 'Za instalaciju otvorite aplikaciju putem HTTPS-a.' : 'Open the app over HTTPS to install it.';
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return hr ? 'U Safariju odaberite Dijeli → Dodaj na početni zaslon.' : 'In Safari, choose Share → Add to Home Screen.';
  }
  if (/Android/.test(ua)) return hr
    ? 'U izborniku preglednika odaberite Dodaj na početni zaslon ili Instaliraj aplikaciju, ako je dostupno.'
    : 'Open the browser menu and choose Add to Home screen or Install app, if available.';
  if (/Macintosh/.test(ua) && /Version\/.*Safari/.test(ua)) return hr
    ? 'U Safariju odaberite Datoteka → Dodaj u Dock, ako je dostupno.'
    : 'In Safari, choose File → Add to Dock, if available.';
  return hr ? 'U Chromeu ili Edgeu potražite ikonu za instalaciju u adresnoj traci ili opciju za instalaciju u izborniku.'
    : 'In Chrome or Edge, look for the install icon in the address bar or the installation option in the browser menu.';
}

export function InstallApp({ hr }: { hr: boolean }) {
  const state = useSyncExternalStore(subscribeInstall, installState);
  return <section aria-labelledby="install-title" className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 print:hidden">
    <h3 id="install-title" className="flex items-center gap-2.5 font-bold">
      <Download aria-hidden className="h-5 w-5 shrink-0 text-green-700 dark:text-green-400" />
      {hr ? 'Instalacija aplikacije' : 'App installation'}
    </h3>
    {state === 'available' ?
      <button type="button" className="min-h-11 rounded-lg bg-pitch-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800"
        onClick={requestInstall}>{hr ? 'Instaliraj aplikaciju' : 'Install app'}</button> :
      <p role="status" className="text-sm leading-relaxed text-slate-600 dark:text-slate-200">
        {state === 'installed' ? (hr ? 'Aplikacija je instalirana' : 'App installed') : instructions(hr)}
      </p>}
  </section>;
}
