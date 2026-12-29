import React, { useEffect, useRef, useState } from 'react';
import { Building2, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { ApiError, apiRequest } from '../lib/api.ts';
import { invalidCallback, passwordCallback, invitationCallback, supabaseClient } from '../lib/supabase.ts';
import { invitationFromUrl, workHeaders, type WorkSelection } from '../lib/work-session.ts';

const field = 'w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-900';
const primary = 'min-h-11 rounded-lg bg-[#16763d] px-4 py-2 font-semibold text-white hover:bg-green-800 disabled:opacity-50';
const secondary = 'min-h-11 rounded-lg border border-slate-300 px-4 py-2 dark:border-slate-600 disabled:opacity-50';

const roleLabels = {
  SCHOOL_ADMIN: ['Administrator škole', 'School administrator'],
  HEAD_COACH: ['Glavni trener', 'Head coach'],
  ASSISTANT_COACH: ['Pomoćni trener', 'Assistant coach'],
  PARENT: ['Roditelj', 'Parent'],
  SUPERADMIN: ['Administrator sustava', 'System administrator'],
};

function message(code: string | null, hr: boolean) {
  const labels: Record<string, [string, string]> = {
    LINK_INVALID: ['Poveznica je istekla ili je već korištena. Prijavite se za pregled pozivnica ili zatražite novu poveznicu.', 'Link expired or already used. Sign in to find invitations or request a new link.'],
    RECOVERY_REQUEST: ['Ako je račun dostupan, provjerite e-poštu i neželjenu poštu. Ako poruka ne stigne, pokušajte ponovno kasnije.', 'If the account is available, check your inbox and spam folder. Retry later if no email arrives.'],
    INVALID_CREDENTIALS: ['Provjerite e-mail, potvrdu adrese i lozinku.', 'Check your email address, confirmation and password.'],
    IDENTITY_NOT_LINKED: ['Odaberite „Nastavi aktivaciju” i pronađite pozivnice prijavom.', 'Open your invitation to link this account.'],
    PASSWORD_CHANGED: ['Lozinka je promijenjena. Prijavite se novom lozinkom.', 'Password changed. Sign in with your new password.'],
    SESSION_RESTORE_FAILED: ['Obnova sesije nije uspjela. Osvježite stranicu ili se ponovno prijavite.', 'Could not restore the session. Reload the page or sign in again.'],
    WORK_RATE_LIMIT: ['Previše pokušaja. Pričekajte i pokušajte ponovno.', 'Too many attempts. Wait and try again.'],
    LOGOUT_FAILED: ['Odjava nije potvrđena. Pokušajte ponovno.', 'Sign-out was not confirmed. Try again.'],
    SESSION_EXPIRED: ['Sesija je istekla. Prijavite se ponovno.', 'Your session expired. Sign in again.'],
    CONTEXT_NOT_AVAILABLE: ['Radni kontekst više nije dostupan. Provjerite dostupne uloge.', 'This workspace is no longer available. Check your available roles.'],
    STALE_CONTEXT: ['Radni kontekst se promijenio. Odaberite ga ponovno.', 'Your workspace changed. Select it again.'],
    INVITATION_UNAVAILABLE: ['Nema dostupne pozivnice za ovaj račun ili kod. Provjerite adresu i kod. Ako je pozivnica istekla, zatražite novu od škole.', 'The invitation is invalid, expired or no longer available for this account.'],
    INVITATION_RATE_LIMIT: ['Previše pokušaja. Pokušajte kasnije.', 'Too many attempts. Try again later.'],
    INVITATION_DECLINED: ['Pozivnica je odbijena.', 'Invitation declined.'],
    INVITATION_ACCEPTED: ['Pozivnica je prihvaćena. Prijavite se za nastavak.', 'Invitation accepted. Sign in to continue.'],
    CONFIRMED_PASSWORD_LOGIN_REQUIRED: ['Potvrdite e-mail pa se prijavite lozinkom.', 'Confirm your email and sign in with your password.'],
    INVALID_PASSWORD: ['Nova lozinka mora imati najmanje 12 znakova i najviše 72 bajta.', 'Use at least 12 characters and at most 72 bytes.'],
    PASSWORD_MISMATCH: ['Lozinke se ne podudaraju.', 'The passwords do not match.'],
    PASSWORD_MUST_DIFFER: ['Nova lozinka mora se razlikovati od trenutne.', 'The new password must differ from the current password.'],
    PASSWORD_CHANGE_UNAVAILABLE: ['Promjena lozinke trenutačno nije dostupna. Obratite se administratoru.', 'Password change is unavailable. Contact your administrator.'],
    IDENTITY_INACTIVE: ['Korisnički račun je deaktiviran.', 'This account has been deactivated.'],
    INVITATION_CONFLICT: ['Pozivnica se promijenila. Pokušajte ponovno ili zatražite novu.', 'The invitation changed. Try again or request another invitation.'],
    ACTIVATION_FAILED: ['Postavljanje lozinke nije uspjelo. Provjerite zahtjeve za lozinku i valjanost potvrde e-maila.', 'Could not set the password. Check the password requirements and email confirmation.'],
    AUTH_UNAVAILABLE: ['Autentikacija pozivnice nije dostupna.', 'Invitation authentication is unavailable.'],
  };
  return code ? (labels[code] ?? ['Zahtjev nije uspio. Pokušajte ponovno.', 'The request failed. Try again.'])[hr ? 0 : 1] : null;
}

function read(form: FormData, key: string) {
  return String(form.get(key) ?? '');
}

export function WorkAccountView({ children }: { children: React.ReactNode }) {
  const { work, t, user, token, initializing, language, setLanguage, login, logout } = useAuth();
  const hr = language === 'hr';
  const l = (croatian: string, english: string) => hr ? croatian : english;
  const [invitationOpen, setInvitationOpen] = useState(invitationCallback);
  const [choices, setChoices] = useState<{ id: string; school: string }[]>([]);
  const [selected, setSelected] = useState('');
  const [invitation, setInvitation] = useState('');
  const [invitedEmail, setInvitedEmail] = useState('');
  const [activate, setActivate] = useState(false);
  const [recover, setRecover] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(invalidCallback ? 'LINK_INVALID' : null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    const secret = invitationFromUrl(url);
    if (secret === null) return;
    window.history.replaceState(window.history.state, '', url);
    setInvitation(secret);
    setInvitationOpen(true);
  }, []);

  useEffect(() => {
    if (!invitationOpen || !supabaseClient) return;
    let active = true;
    const client = supabaseClient;
    async function discover() {
      const { data: { session } } = await client.auth.getSession();
      if (!active) return;
      if (!session) {
        if (invitationCallback) setFeedback('LINK_INVALID');
        return;
      }
      const { data: { user } } = await client.auth.getUser(session.access_token);
      if (!active) return;
      if (!user?.email_confirmed_at || !user.email) {
        setFeedback('LINK_INVALID');
        return;
      }
      setInvitedEmail(user.email);
      setActivate(passwordCallback);
      const { invitations } = await apiRequest<{ invitations: typeof choices }>('/api/invitations/lookup', {
        method: 'POST', headers: workHeaders(session.access_token), body: {},
      });
      if (!active) return;
      setChoices(invitations);
      setSelected(invitations.length === 1 ? invitations[0].id : '');
      if (!invitations.length && !passwordCallback) setFeedback('INVITATION_UNAVAILABLE');
    }
    void discover().catch(() => { if (active) setFeedback('REQUEST_FAILED'); });
    return () => { active = false; };
  }, [invitationOpen]);

  if (!work || initializing) return children;
  const { snapshot, choosing } = work;
  const passwordRequired = Boolean(snapshot?.mustChangePassword);
  if (user && token && !choosing && !invitationOpen && !passwordRequired) return children;

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      await action();
    } catch (error) {
      setFeedback(error instanceof ApiError ? error.message : 'REQUEST_FAILED');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function submit(action: (form: FormData, intent?: string) => Promise<void>) {
    return (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const button = (event.nativeEvent as SubmitEvent).submitter;
      void run(() => action(form, button instanceof HTMLButtonElement ? button.value : undefined));
    };
  }

  function choose(selection: WorkSelection) {
    if (work) void run(() => work.select(selection));
  }

  async function requestRecovery(form: FormData) {
    if (!supabaseClient) throw new ApiError(503, 'AUTH_UNAVAILABLE');
    const { error } = await supabaseClient.auth.resetPasswordForEmail(read(form, 'email').trim(), {
      redirectTo: window.location.origin + '/',
    });
    if (error && !error.status) throw new ApiError(503, 'REQUEST_FAILED');
    setFeedback('RECOVERY_REQUEST');
  }

  async function setPassword(form: FormData) {
    if (!supabaseClient || !passwordCallback) throw new ApiError(401, 'LINK_INVALID');
    const password = read(form, 'password');
    if (password !== read(form, 'confirmation')) throw new ApiError(400, 'PASSWORD_MISMATCH');
    if (password.length < 12 || new TextEncoder().encode(password).length > 72) throw new ApiError(400, 'INVALID_PASSWORD');
    const { data } = await supabaseClient.auth.getUser();
    if (!data.user?.email_confirmed_at || data.user.email !== invitedEmail) throw new ApiError(401, 'LINK_INVALID');
    const result = await supabaseClient.auth.updateUser({ password });
    if (result.error) throw new ApiError(400, 'ACTIVATION_FAILED');
    await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => undefined);
    setActivate(false);
    setInvitationOpen(Boolean(choices.length || invitation));
    setFeedback('PASSWORD_CHANGED');
  }

  async function resolveInvitation(form: FormData, intent?: string) {
    const decision = intent === 'decline' ? 'decline' : 'accept';
    const secret = invitation.trim();
    const lookup = !secret && !selected;
    if (secret && !/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new ApiError(400, 'INVITATION_UNAVAILABLE');
    if (!supabaseClient) throw new ApiError(503, 'AUTH_UNAVAILABLE');
    const email = read(form, 'email').trim().toLowerCase();
    const password = read(form, 'password');
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error || !data.session || !data.user?.email_confirmed_at) {
      throw new ApiError(401, 'CONFIRMED_PASSWORD_LOGIN_REQUIRED');
    }
    try {
      if (lookup) {
        const { invitations } = await apiRequest<{ invitations: typeof choices }>('/api/invitations/lookup', {
          method: 'POST', headers: workHeaders(data.session.access_token), body: {},
        });
        setChoices(invitations);
        setSelected(invitations.length === 1 ? invitations[0].id : '');
        if (!invitations.length) setFeedback('INVITATION_UNAVAILABLE');
        return;
      }
      await apiRequest('/api/invitations/' + decision, {
        method: 'POST', headers: workHeaders(data.session.access_token),
        body: { ...(secret ? { token: secret } : { invitation_id: selected }), first_name: read(form, 'firstName'), last_name: read(form, 'lastName') },
      });
    } finally {
      await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => undefined);
    }
    setChoices([]);
    setSelected('');
    setInvitedEmail('');
    setInvitation('');
    setInvitationOpen(false);
    if (decision === 'accept') {
      try { await login(email, password); } catch { setFeedback('INVITATION_ACCEPTED'); }
    } else {
      setFeedback('INVITATION_DECLINED');
    }
  }

  const description = message(feedback ?? work.notice, hr);
  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-8 dark:bg-[#071327] dark:text-slate-100">
      <section className="mx-auto mt-6 w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8 dark:border-slate-700 dark:bg-[#0B1D39]">
        <header className="mb-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-semibold"><ShieldCheck className="size-6 text-green-600" />Football Academy Manager</div>
          <label>
            <span className="sr-only">{l('Jezik', 'Language')}</span>
            <select className={field} value={language} onChange={(e) => setLanguage(e.target.value === 'hr' ? 'hr' : 'en')}>
              <option value="hr">HR</option><option value="en">EN</option>
            </select>
          </label>
        </header>
        {description && <p role="status" className="mb-4 rounded-lg bg-slate-100 p-3 dark:bg-slate-800">{description}</p>}
        {passwordRequired ? (
          <form className="grid gap-3" onSubmit={submit(async (form) => {
            const next = read(form, 'newPassword');
            if (next !== read(form, 'confirmation')) {
              throw new ApiError(400, 'PASSWORD_MISMATCH');
            }
            await work.changePassword(read(form, 'currentPassword'), next);
          })}>
            <h1 className="text-xl font-semibold">{l('Promjena početne lozinke', 'Change your initial password')}</h1>
            <label>{l('Trenutna lozinka', 'Current password')}<input className={field} name="currentPassword" type="password" autoComplete="current-password" required /></label>
            <label>{l('Nova lozinka', 'New password')}<input className={field} name="newPassword" type="password" autoComplete="new-password" minLength={12} required /></label>
            <label>{l('Ponovite novu lozinku', 'Repeat new password')}<input className={field} name="confirmation" type="password" autoComplete="new-password" minLength={12} required /></label>
            <button disabled={busy} className={primary}>{l('Promijeni lozinku', 'Change password')}</button>
          </form>
        ) : recover ? (
          <form key="recover" className="grid gap-3" onSubmit={submit(requestRecovery)}>
            <h1>{l('Zaboravljena ili nepostavljena lozinka', 'Forgotten or unset password')}</h1>
            <label>E-mail<input className={field} name="email" type="email" defaultValue={invitedEmail} required /></label>
            <button disabled={busy} className={primary}>{l('Zatraži novu poveznicu', 'Request a new link')}</button>
            <button type="button" className={secondary} onClick={() => { setRecover(false); setFeedback(null); }}>{l('Natrag', 'Back')}</button>
          </form>
        ) : invitationOpen && activate ? (
          <form key="activation" className="grid gap-3" onSubmit={submit(setPassword)}>
            <h1>{l('Postavljanje lozinke', 'Set password')} · {invitedEmail}</h1>
            <label>{l('Nova lozinka (najmanje 12 znakova)', 'New password (at least 12 characters)')}<input className={field} name="password" type="password" autoComplete="new-password" minLength={12} required /></label>
            <label>{l('Ponovite lozinku', 'Repeat password')}<input className={field} name="confirmation" type="password" autoComplete="new-password" required /></label>
            <button disabled={busy} className={primary}>{l('Spremi lozinku', 'Save password')}</button>
            <button disabled={busy} type="button" className={secondary} onClick={() => setActivate(false)}>{l('Koristi postojeću lozinku', 'Use existing password')}</button>
          </form>
        ) : invitationOpen ? (
          <form className="grid gap-3" onSubmit={submit(resolveInvitation)}>
            <h1 className="text-xl font-semibold">{l('Pozivnica za školu', 'School invitation')}</h1>
            {choices.length > 0 && !invitation.trim() && (
              <label>{l('Škola', 'School')}
                <select className={field} value={selected} required onChange={(e) => setSelected(e.target.value)}>
                  <option value="" disabled>{l('Odaberite školu', 'Choose a school')}</option>
                  {choices.map(({ id, school }) => <option key={id} value={id}>{school}</option>)}
                </select>
              </label>
            )}
            <label>{l('Kod pozivnice (neobavezno)', 'Invitation code (optional)')}<input className={field} value={invitation} onChange={(e) => setInvitation(e.target.value)} autoComplete="off" spellCheck={false} /></label>
            <label>E-mail<input key={invitedEmail} className={field} name="email" type="email" defaultValue={invitedEmail || snapshot?.user.email} autoComplete="username" required onChange={() => { setChoices([]); setSelected(''); }} /></label>
            <label>{l('Lozinka', 'Password')}<input className={field} name="password" type="password" autoComplete="current-password" required /></label>
            {!invitation.trim() && !choices.length ? <>
              <p>{l('Prijavite se za pregled aktivnih pozivnica bez koda.', 'Sign in to find active invitations without a code.')}</p>
              <button disabled={busy} className={primary}>{l('Pronađi pozivnice', 'Find invitations')}</button>
            </> : <>
            <p className="text-sm">{l('Za prvi pristup obavezno unesite ime i prezime. Ako već imate račun, možete ostaviti polja prazna.', 'First and last names are required for first-time access only.')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>{l('Ime', 'First name')}<input className={field} name="firstName" autoComplete="given-name" maxLength={100} /></label>
              <label>{l('Prezime', 'Last name')}<input className={field} name="lastName" autoComplete="family-name" maxLength={100} /></label>
              <button disabled={busy} className={primary} value="accept">{l('Prihvati pozivnicu', 'Accept invitation')}</button>
              <button disabled={busy} className={secondary} value="decline">{l('Odbij pozivnicu', 'Decline invitation')}</button>
            </div></>}
            <button className={secondary} disabled={busy} type="button" onClick={() => { setInvitationOpen(false); setInvitation(''); setChoices([]); setSelected(''); setInvitedEmail(''); setActivate(false); setFeedback(null); }}>{l('Natrag', 'Back')}</button>
          </form>
        ) : snapshot ? (
          <div className="grid gap-3">
            <h1 className="text-xl font-semibold">{l('Odaberite radni kontekst', 'Choose your workspace')}</h1>
            <p className="break-all text-sm">{snapshot.user.email}</p>
            {!snapshot.contexts.schools.length && !snapshot.contexts.system &&
              <p>{l('Račun trenutno nema aktivno članstvo. Možete otvoriti pozivnicu ili se odjaviti.', 'Your account has no active membership. You can open an invitation or sign out.')}</p>}
            {snapshot.contexts.schools.map(({ schoolId, name, role }) => (
              <button key={schoolId + role} className={secondary + ' flex items-center gap-3 text-left'} disabled={busy} onClick={() => choose({ kind: 'school', schoolId, role })}>
                <Building2 className="size-5 shrink-0" /><span><strong className="block">{name}</strong>{roleLabels[role][hr ? 0 : 1]}</span>
              </button>
            ))}
            {snapshot.contexts.system && <button className={primary} disabled={busy} onClick={() => choose({ kind: 'system' })}>{l('Sistemski kontekst', 'System workspace')}</button>}
          </div>
        ) : (
          <form className="grid gap-3" onSubmit={submit(async (form) => login(read(form, 'email'), read(form, 'password')))}>
            <h1 className="text-xl font-semibold">{l('Prijava', 'Sign in')}</h1>
            <label>E-mail<input className={field} name="email" type="email" autoComplete="username" required /></label>
            <label>{l('Lozinka', 'Password')}<input className={field} name="password" type="password" autoComplete="current-password" required /></label>
            <button className={primary} disabled={busy}>{l('Prijavi se', 'Sign in')}</button>
          </form>
        )}
        <footer className="mt-4 flex flex-wrap gap-2">
          {!recover && !passwordRequired && <button className={secondary} disabled={busy} onClick={() => { setFeedback(null); setRecover(true); }}>{l('Nemate lozinku ili ste je zaboravili? Zatražite poveznicu', 'No password or forgot it? Request a link')}</button>}
          {!recover && !invitationOpen && !passwordRequired && <button className={secondary} disabled={busy} onClick={() => { setFeedback(null); setInvitationOpen(true); }}>{l('Nastavi aktivaciju / otvori pozivnicu', 'Continue activation / open invitation')}</button>}
          {choosing && token && !invitationOpen && !passwordRequired &&
            <button className={secondary} disabled={busy} onClick={work.close}>{l('Povratak u radni kontekst', 'Return to workspace')}</button>}
          {snapshot && <button className={secondary} disabled={busy} onClick={() => { setFeedback(null); setInvitationOpen(false); void logout(); }}>{t.logout}</button>}
        </footer>
      </section>
    </main>
  );
}
