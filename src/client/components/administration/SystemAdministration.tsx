import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiRequest } from '../../lib/api.ts';
import { assignmentDraft, type AdminAction, type RoleStatus } from '../../lib/work-administration.ts';
import { adminError, AssignmentFields, button, input, panel, primary, useAdminAction, useAdminLanguage, type CategoryOption, type Translate } from './shared.tsx';

interface ListedSchool { id: string; name: string; short_name: string; active: boolean; is_demo: boolean; user_count: number }
interface Membership { school_id: string; status: 'active' | 'inactive'; roles: RoleStatus[] }
interface GlobalUser {
  id: string; first_name: string; last_name: string; email: string; global_admin: boolean; is_demo: boolean;
  account_status: string; memberships: Membership[];
}
interface Directory { schools: ListedSchool[]; users: GlobalUser[]; categories: CategoryOption[] }
interface Result { confirmation?: 'requested' | 'unavailable' }

function statusLabel(status: string, l: Translate) {
  const values: Record<string, [string, string]> = {
    inactive: ['Neaktivan', 'Inactive'], active: ['Aktivan', 'Active'],
    unlinked: ['Auth račun nije povezan', 'Auth account not linked'],
    pending_activation: ['Čeka Auth aktivaciju', 'Awaiting Auth activation'],
    password_change_required: ['Obvezna promjena lozinke', 'Password change required'],
    pending_reset: ['Čeka dovršetak reseta na Authu', 'Awaiting Auth reset completion'],
  };
  return l(...(values[status] ?? ['Nepoznat status', 'Unknown status']));
}

function readAccount(form: FormData) {
  return {
    first_name: String(form.get('first_name') ?? ''), last_name: String(form.get('last_name') ?? ''),
    email: String(form.get('email') ?? ''), password: String(form.get('password') ?? ''),
  };
}

function AccountFields() {
  const { l } = useAdminLanguage();
  return <div className="grid gap-3 sm:grid-cols-2">
    <label>{l('Ime', 'First name')}<input className={input} name="first_name" maxLength={150} required /></label>
    <label>{l('Prezime', 'Last name')}<input className={input} name="last_name" maxLength={150} required /></label>
    <label>E-mail<input className={input} type="email" name="email" maxLength={254} required /></label>
    <label>{l('Početna lozinka', 'Initial password')}<input className={input} type="password" autoComplete="new-password" name="password" minLength={12} required /></label>
  </div>;
}

export function SystemAdministration({ section }: { section: 'schools' | 'users' }) {
  const { token, user } = useAuth();
  const { l } = useAdminLanguage();
  const [directory, setDirectory] = useState<Directory>();
  const [search, setSearch] = useState('');
  const [revision, setRevision] = useState(0);
  const [failure, setFailure] = useState<unknown>();
  const [notice, setNotice] = useState('');
  const [formKey, setFormKey] = useState(0);
  const [enrollments, setEnrollments] = useState([{ id: 'first', schoolId: '' }]);
  const { setAction, dialog } = useAdminAction<Result>((result) => {
    setRevision((value) => value + 1);
    if (!result) return;
    if (result.confirmation) {
      setFormKey((value) => value + 1);
      setEnrollments([{ id: 'first', schoolId: '' }]);
      setNotice(result.confirmation === 'requested'
        ? l('Račun je kreiran. Zatražena je potvrda e-maila, nakon koje slijedi promjena početne lozinke.', 'Account created. Email confirmation was requested, followed by the required password change.')
        : l('Račun je kreiran. Dostava potvrde nije potvrđena.', 'Account created. Confirmation delivery was not confirmed.'));
    } else {
      setNotice(l('Promjena je spremljena.', 'Changes saved.'));
    }
  });

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const options = { token, signal: controller.signal };
    const users = section === 'users'
      ? apiRequest<Pick<Directory, 'users'>>('/api/system/users', options) : Promise.resolve({ users: [] });
    const categories = section === 'users'
      ? apiRequest<Pick<Directory, 'categories'>>('/api/system/enrollment-categories', options) : Promise.resolve({ categories: [] });
    void Promise.all([apiRequest<Pick<Directory, 'schools'>>('/api/schools', options), users, categories])
      .then(([schools, listedUsers, categoryList]) => {
        if (!controller.signal.aborted) {
          setDirectory({ ...schools, ...listedUsers, ...categoryList });
          setFailure(undefined);
        }
      }).catch((error: unknown) => { if (!controller.signal.aborted) setFailure(error); });
    return () => controller.abort();
  }, [token, section, revision]);

  const searchableUsers = directory?.users.filter((entry) => [entry.first_name, entry.last_name, entry.email].join(' ').toLocaleLowerCase()
    .includes(search.trim().toLocaleLowerCase()));
  const start = (path: string, body: object, label: string) => {
    setNotice('');
    setAction({ path, method: 'POST', body, label, reauthenticate: true });
  };

  function createUser(root: HTMLFormElement) {
    const form = new FormData(root);
    const memberships = enrollments.map(({ schoolId: school_id }, index) => {
      const fields = new FormData();
      for (const [key, value] of form.entries()) if (key.startsWith(index + '|')) fields.append(key.slice(String(index).length + 1), value);
      return { school_id, ...assignmentDraft(fields) };
    });
    if (memberships.some(({ school_id, roles }) => !school_id || !roles.length)) {
      setNotice(l('Za svako članstvo odaberite školu i barem jednu ulogu.', 'Choose a school and at least one role for each membership.'));
      return;
    }
    start('/api/users', { ...readAccount(form), enrollments: memberships }, l('Kreirajte korisnički račun', 'Create user account'));
    const password = root.elements.namedItem('password');
    if (password instanceof HTMLInputElement) password.value = '';
  }

  return <div className="space-y-5 dark:text-slate-100">
    <h2 className="text-xl font-semibold">{section === 'schools' ? l('Škole', 'Schools') : l('Globalni korisnici', 'Global users')}</h2>
    {failure != null && <div role="alert" className={panel}>{adminError(failure, l)} <button className={button} onClick={() => setRevision((value) => value + 1)}>{l('Osvježi', 'Refresh')}</button></div>}
    {notice && <p role="status">{notice}</p>}
    {!directory && failure == null && <p role="status">{l('Učitavanje…', 'Loading…')}</p>}
    {directory && (section === 'schools' ? <>
      <section className={panel}>
        <h3 className="font-semibold">{l('Pregled škola', 'School directory')}</h3>
        <ul className="grid gap-3 sm:grid-cols-2">{directory.schools.map((school) => <li className="rounded-lg border border-slate-200 p-3 dark:border-slate-700" key={school.id}>
          <p className="font-medium">{school.name} {school.is_demo && '· DEMO'}</p>
          <p className="text-sm">{school.active ? l('Aktivna', 'Active') : l('Neaktivna', 'Inactive')} · {l('Članstva', 'Memberships')} {school.user_count}</p>
        </li>)}</ul>
      </section>
      <section className={panel}>
        <h3 className="font-semibold">{l('Nova škola i prvi administrator', 'New school and first administrator')}</h3>
        <form key={formKey} className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          start('/api/schools', { name: form.get('name'), short_name: form.get('short_name'), administrator: readAccount(form) },
            l('Kreirajte školu i administratora', 'Create school and administrator'));
          const password = event.currentTarget.elements.namedItem('password');
          if (password instanceof HTMLInputElement) password.value = '';
        }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>{l('Naziv škole', 'School name')}<input className={input} name="name" maxLength={150} required /></label>
            <label>{l('Kratki naziv', 'Short name')}<input className={input} name="short_name" maxLength={150} required /></label>
          </div>
          <AccountFields />
          <button className={primary}>{l('Kreiraj školu', 'Create school')}</button>
        </form>
      </section>
    </> : <>
      <section className={panel}>
        <label>{l('Pretraži korisnike', 'Search users')}<input className={input} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        {!searchableUsers?.length && <p>{l('Nema korisnika za prikaz.', 'No users to display.')}</p>}
        {searchableUsers?.map((entry) => <GlobalUserDetails key={entry.id} entry={entry} schools={directory.schools}
          current={user?.id === entry.id} start={start} />)}
      </section>
      <section className={panel}>
        <h3 className="font-semibold">{l('Novi korisnik', 'New user')}</h3>
        <form key={formKey} className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          createUser(event.currentTarget);
        }}>
          <AccountFields />
          {enrollments.map(({ id, schoolId }, index) => <fieldset key={id} className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <legend>{l('Članstvo', 'Membership')} {index + 1}</legend>
            <label>{l('Škola', 'School')}<select className={input} required value={schoolId} onChange={(event) =>
              setEnrollments((current) => current.map((value) => value.id === id ? { ...value, schoolId: event.target.value } : value))}>
              <option value="">{l('Odaberite školu', 'Select a school')}</option>
              {directory.schools.filter((school) => school.active && !school.is_demo && (school.id === schoolId || !enrollments.some((entry) => entry.schoolId === school.id)))
                .map((school) => <option value={school.id} key={school.id}>{school.name}</option>)}
            </select></label>
            {schoolId && <AssignmentFields key={schoolId} prefix={index + '|'}
              categories={directory.categories.filter((category) => category.school_id === schoolId)} />}
            {enrollments.length > 1 && <button className={button} type="button" onClick={() =>
              setEnrollments((current) => current.filter((entry) => entry.id !== id))}>{l('Ukloni članstvo', 'Remove membership')}</button>}
          </fieldset>)}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={enrollments.length >= 30 || enrollments.length >= directory.schools.filter((school) => school.active && !school.is_demo).length}
              onClick={() => setEnrollments((current) => [...current, { id: crypto.randomUUID(), schoolId: '' }])}>{l('Dodaj članstvo', 'Add membership')}</button>
            <button className={primary}>{l('Kreiraj korisnika', 'Create user')}</button>
          </div>
        </form>
      </section>
    </>)}
    {dialog}
  </div>;
}

function GlobalUserDetails({ entry, schools, current, start }: {
  entry: GlobalUser; schools: ListedSchool[]; current: boolean; start: (path: string, body: object, label: string) => void;
}) {
  const { l, t } = useAdminLanguage();
  const prefix = '/api/system/users/' + entry.id + '/';
  const action = (suffix: string, label: string, body: object = {}) => start(prefix + suffix, body, label + ' · ' + entry.email);
  const editable = !entry.is_demo && !['inactive', 'unlinked'].includes(entry.account_status);
  return <details className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
    <summary className="min-h-11 cursor-pointer break-all font-medium">{entry.last_name} {entry.first_name} · {statusLabel(entry.account_status, l)}</summary>
    <div className="space-y-3">
      <p className="break-all text-sm">{entry.email}{entry.is_demo && ' · DEMO'}{entry.global_admin && ' · ' + t.roles.SUPERADMIN}</p>
      {entry.memberships.map((membership) => {
        const school = schools.find((item) => item.id === membership.school_id);
        const admin = membership.roles.some((item) => item.role === 'SCHOOL_ADMIN' && item.status === 'active');
        return <div className="space-y-2 rounded-lg bg-slate-100 p-3 dark:bg-slate-800" key={membership.school_id}>
          <p>{school?.name ?? l('Škola izvan popisa', 'School outside directory')} · {membership.status === 'active' ? l('Aktivno članstvo', 'Active membership') : l('Neaktivno članstvo', 'Inactive membership')}</p>
          <p className="text-sm">{membership.roles.map(({ role, status }) => t.roles[role] + (status === 'inactive' ? l(' (neaktivna)', ' (inactive)') : '')).join(', ')}</p>
          {editable && membership.status === 'active' && school?.active && !school.is_demo && (!current || admin) &&
            <button className={button} onClick={() => action(admin ? 'revoke-school-admin' : 'grant-school-admin',
              admin ? l('Opozovite školsku administratorsku ulogu', 'Revoke school administrator role') : l('Dodijelite školsku administratorsku ulogu', 'Grant school administrator role'),
              { school_id: membership.school_id })}>
              {admin ? l('Opozovi školskog administratora', 'Revoke school administrator') : l('Dodijeli školskog administratora', 'Grant school administrator')}
            </button>}
        </div>;
      })}
      <div className="flex flex-wrap gap-2">
        {editable && (!current || entry.global_admin) && <button className={button} onClick={() =>
          action(entry.global_admin ? 'revoke-global' : 'grant-global', entry.global_admin ? l('Opozovite globalnu administratorsku ulogu', 'Revoke global administrator role') : l('Dodijelite globalnu administratorsku ulogu', 'Grant global administrator role'))}>
          {entry.global_admin ? l('Opozovi globalnog administratora', 'Revoke global administrator') : l('Dodijeli globalnog administratora', 'Grant global administrator')}
        </button>}
        {!current && !entry.is_demo && entry.account_status !== 'unlinked' && <button className={button}
          onClick={() => action('deactivate', l('Potvrdite globalnu deaktivaciju', 'Confirm global deactivation'))}>
          {entry.account_status === 'inactive' ? l('Ponovi Auth deaktivaciju', 'Retry Auth deactivation') : l('Globalno deaktiviraj', 'Deactivate globally')}
        </button>}
      </div>
      {editable && !current && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        action('reset-password', l('Potvrdite resetiranje lozinke', 'Confirm password reset'), { password: new FormData(form).get('password') });
        form.reset();
      }}>
        <label>{l('Nova početna lozinka', 'New initial password')}<input className={input} type="password" name="password" minLength={12} autoComplete="new-password" required /></label>
        <button className={button}>{l('Resetiraj lozinku', 'Reset password')}</button>
      </form>}
    </div>
  </details>;
}
