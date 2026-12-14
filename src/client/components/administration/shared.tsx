import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext.tsx';
import { ApiError } from '../../lib/api.ts';
import { administer, schoolRoles, type AdminAction, type SchoolRole } from '../../lib/work-administration.ts';

export const panel = 'space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900';
export const button = 'min-h-11 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800';
export const primary = 'min-h-11 rounded-lg bg-[#16763d] px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50';
export const input = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-900';
export type Translate = (hr: string, en: string) => string;

export function useAdminLanguage() {
  const { language, t } = useAuth();
  const l: Translate = (hr, en) => language === 'hr' ? hr : en;
  return { language, l, t };
}

export function adminError(error: unknown, l: Translate) {
  const code = error instanceof ApiError ? error.message : '';
  const messages: Record<string, [string, string]> = {
    INVALID_CREDENTIALS: ['Lozinka za potvrdu nije ispravna.', 'The confirmation password is incorrect.'],
    MEMBERSHIP_REAUTH_REQUIRED: ['Potrebna je nova potvrda identiteta.', 'Fresh authentication is required.'],
    LAST_SCHOOL_ADMINISTRATOR: ['Škola mora zadržati aktivnog administratora.', 'The school must retain an active administrator.'],
    LAST_GLOBAL_ADMINISTRATOR: ['Sustav mora zadržati aktivnog administratora.', 'The system must retain an active administrator.'],
    DUPLICATE_RESOURCE: ['Račun ili pozivnica s tim podacima već postoji.', 'An account or invitation with these details already exists.'],
    INVITATION_CLOSED: ['Pozivnica više nije otvorena.', 'The invitation is no longer open.'],
    INVITATION_RATE_LIMIT: ['Previše pozivnica. Pokušajte kasnije.', 'Too many invitations. Try again later.'],
    AUTH_PROVISIONING_ACTIVATION_REQUIRED: ['Zapis je kreiran. Auth aktivacija zahtijeva oporavak.', 'The record was created. Auth activation requires recovery.'],
    AUTH_DEACTIVATION_INCOMPLETE: ['Pristup aplikaciji je opozvan. Auth deaktivaciju treba ponoviti.', 'App access was revoked. Auth deactivation must be retried.'],
    PASSWORD_RESET_INCOMPLETE: ['Pristup je blokiran. Reset na Authu treba ponoviti.', 'Access is blocked. The Auth reset must be retried.'],
    AUTH_PROVISIONING_UNAVAILABLE: ['Kreiranje računa preko Autha nije dostupno.', 'Auth account provisioning is unavailable.'],
  };
  return l(...(messages[code] ?? ['Operacija nije dovršena. Provjerite trenutno stanje i pokušajte ponovno.', 'The operation did not complete. Check the current state and try again.']));
}

export function ActionDialog({ action, submit, close }: {
  action: AdminAction; submit: (password: string) => Promise<void>; close: () => void;
}) {
  const { l } = useAdminLanguage();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return <dialog ref={ref} aria-labelledby="admin-confirm-title" onCancel={(event) => {
    event.preventDefault();
    if (!busy) close();
  }} className="m-auto w-[min(90vw,30rem)] rounded-xl border border-slate-300 bg-white p-5 text-slate-900 backdrop:bg-slate-950/60 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      if (busy) return;
      const form = event.currentTarget;
      const password = String(new FormData(form).get('proof') ?? '');
      form.reset();
      setBusy(true);
      setFailure('');
      void submit(password).catch((error) => {
        setFailure(adminError(error, l));
        setBusy(false);
      });
    }}>
      <h2 id="admin-confirm-title" className="text-lg font-semibold">{action.label}</h2>
      {failure && <p role="alert">{failure}</p>}
      {action.reauthenticate && <label className="block">{l('Vaša trenutna lozinka', 'Your current password')}
        <input className={input} name="proof" type="password" autoComplete="current-password" required disabled={busy} />
      </label>}
      <div className="flex flex-wrap gap-2">
        <button className={primary} disabled={busy}>{l('Potvrdi', 'Confirm')}</button>
        <button className={button} type="button" disabled={busy} onClick={close}>{l('Odustani', 'Cancel')}</button>
      </div>
    </form>
  </dialog>;
}

export function useAdminAction<T>(after: (result?: T) => void) {
  const { token, user } = useAuth();
  const [action, setAction] = useState<AdminAction | null>(null);
  const dialog = action && <ActionDialog action={action} close={() => setAction(null)} submit={async (password) => {
    if (!token || !user) return;
    try {
      after(await administer<T>(token, user.email, action, password));
      setAction(null);
    } catch (error) {
      after();
      throw error;
    }
  }} />;
  return { setAction, dialog };
}

export interface CategoryOption { id: string; name: string; season_name?: string; school_id?: string }
export interface PlayerOption { id: string; first_name: string; last_name: string }

export function AssignmentFields({ categories, players, prefix = '' }: { categories: CategoryOption[]; players?: PlayerOption[]; prefix?: string }) {
  const { l, t } = useAdminLanguage();
  const [roles, setRoles] = useState<SchoolRole[]>([]);
  return <fieldset className="space-y-3">
    <legend className="font-medium">{l('Uloge i zaduženja', 'Roles and assignments')}</legend>
    <div className="grid gap-2 sm:grid-cols-2">{schoolRoles.map((role) => <label key={role} className="flex min-h-10 items-center gap-2">
      <input type="checkbox" name={prefix + 'role:' + role} checked={roles.includes(role)} onChange={(event) => {
        setRoles(event.target.checked ? [...roles, role] : roles.filter((value) => value !== role));
      }} />{t.roles[role]}
    </label>)}</div>
    {(['HEAD_COACH', 'ASSISTANT_COACH'] as const).filter((role) => roles.includes(role)).map((role) => <fieldset key={role} className="max-h-48 overflow-auto rounded-lg border border-slate-300 p-2 dark:border-slate-600">
      <legend>{t.roles[role]} · {l('Kategorije', 'Categories')}</legend>
      {categories.map((category) => <label key={category.id} className="flex min-h-9 items-center gap-2">
        <input type="checkbox" name={prefix + 'category:' + role} value={category.id} />
        {category.name}{category.season_name && ' · ' + category.season_name}
      </label>)}
    </fieldset>)}
    {players && roles.includes('PARENT') && <fieldset className="max-h-56 space-y-2 overflow-auto rounded-lg border border-slate-300 p-2 dark:border-slate-600">
      <legend>{l('Roditeljske poveznice', 'Parent links')}</legend>
      {players.map((player) => <label key={player.id} className="block">
        {player.last_name} {player.first_name}
        <select className={input} name={prefix + 'player:' + player.id} defaultValue="">
          <option value="">{l('Bez poveznice', 'No link')}</option>
          <option value="parent">{l('Roditelj', 'Parent')}</option>
          <option value="guardian">{l('Skrbnik', 'Guardian')}</option>
        </select>
      </label>)}
    </fieldset>}
  </fieldset>;
}
