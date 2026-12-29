import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiRequest } from '../../lib/api.ts';
import { assignmentDraft, schoolRoles, type AdminAction, type CoachAssignment, type CoachingRole, type ParentLink, type RoleStatus } from '../../lib/work-administration.ts';
import { adminError, AssignmentFields, button, input, panel, primary, useAdminAction, useAdminLanguage, type CategoryOption, type PlayerOption, type Translate } from './shared.tsx';

interface Member {
  id: string; first_name: string; last_name: string; email: string; active: boolean;
  membership_status: 'active' | 'inactive'; roles: RoleStatus[];
  coaching_assignments: CoachAssignment[]; parent_links: ParentLink[];
}
interface Invitation {
  id: string; email: string; roles: typeof schoolRoles[number][];
  status: string; expires_at: string; coaching_assignments: CoachAssignment[]; parent_links: ParentLink[];
}
interface InviteResult { invitation: Invitation; token?: string; authDelivery?: 'manual' | 'sent' | 'rejected' | 'unavailable' }
interface Directory { users: Member[]; invitations: Invitation[]; categories: CategoryOption[]; players: PlayerOption[] }

function mustConfirmAdmin(member: Member) {
  return member.roles.some(({ role, status }) => role === 'SCHOOL_ADMIN' && status === 'active');
}

function inviteStatus(status: string, l: Translate) {
  const values: Record<string, [string, string]> = {
    pending: ['Na čekanju', 'Pending'], accepted: ['Prihvaćena', 'Accepted'], declined: ['Odbijena', 'Declined'],
    revoked: ['Opozvana', 'Revoked'], replaced: ['Zamijenjena', 'Replaced'], expired: ['Istekla', 'Expired'],
  };
  return l(...(values[status] ?? ['Nepoznat status', 'Unknown status']));
}

export function SchoolAdministration() {
  const { token } = useAuth();
  const { language, l, t } = useAdminLanguage();
  const [directory, setDirectory] = useState<Directory>();
  const [revision, setRevision] = useState(0);
  const [failure, setFailure] = useState<unknown>();
  const [search, setSearch] = useState('');
  const [generated, setGenerated] = useState<InviteResult>();
  const [composer, setComposer] = useState(0);
  const [notice, setNotice] = useState('');
  const { setAction, dialog } = useAdminAction<InviteResult>((result) => {
    setRevision((value) => value + 1);
    if (result?.token) {
      setGenerated(result);
      setComposer((value) => value + 1);
    }
    if (result) setNotice(l('Promjena je spremljena.', 'Changes saved.'));
  });

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const options = { token, signal: controller.signal };
    void Promise.all([
      apiRequest<Pick<Directory, 'users'>>('/api/users', options),
      apiRequest<Pick<Directory, 'invitations'>>('/api/invitations', options),
      apiRequest<Pick<Directory, 'categories'>>('/api/categories', options),
      apiRequest<Pick<Directory, 'players'>>('/api/players', options),
    ]).then(([users, invitations, categories, players]) => {
      if (!controller.signal.aborted) {
        setDirectory({ ...users, ...invitations, ...categories, ...players });
        setFailure(undefined);
      }
    }).catch((error: unknown) => { if (!controller.signal.aborted) setFailure(error); });
    return () => controller.abort();
  }, [token, revision]);

  const members = directory?.users.filter((member) => [member.first_name, member.last_name, member.email].join(' ').toLocaleLowerCase(language)
    .includes(search.trim().toLocaleLowerCase(language)));
  const submitInvitation = (form: FormData) => {
    const draft = assignmentDraft(form);
    if (!draft.roles.length) return setNotice(l('Odaberite barem jednu ulogu.', 'Select at least one role.'));
    setNotice('');
    setGenerated(undefined);
    setAction({ path: '/api/invitations', method: 'POST', body: { email: form.get('email'), ...draft },
      reauthenticate: draft.roles.includes('SCHOOL_ADMIN'), label: l('Izdajte pozivnicu', 'Issue invitation') });
  };
  function invitationAction(invite: Invitation, action: 'resend' | 'revoke') {
    setGenerated(undefined);
    setAction({ path: '/api/invitations/' + invite.id + '/' + action, method: 'POST', body: {},
      reauthenticate: action === 'resend' && invite.roles.includes('SCHOOL_ADMIN'),
      label: action === 'resend' ? l('Ponovno izdajte pozivnicu', 'Reissue invitation') : l('Opozovite pozivnicu', 'Revoke invitation') });
  }

  return <div className="space-y-5 dark:text-slate-100">
    <h2 className="text-xl font-semibold">{l('Članstva i pozivnice', 'Memberships and invitations')}</h2>
    {failure != null && <div role="alert" className={panel}>{adminError(failure, l)} <button className={button} onClick={() => setRevision((value) => value + 1)}>{l('Osvježi', 'Refresh')}</button></div>}
    {notice && <p role="status">{notice}</p>}
    {!directory && failure == null && <p role="status">{l('Učitavanje…', 'Loading…')}</p>}
    {directory && <>
      <section className={panel}>
        <h3 className="font-semibold">{l('Članovi škole', 'School members')}</h3>
        <label>{l('Pretraži članove', 'Search members')}<input className={input} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        {!members?.length && <p>{l('Nema članova za prikaz.', 'No members to display.')}</p>}
        {members?.map((member) => <MemberDetails key={member.id} member={member} categories={directory.categories} players={directory.players} setAction={setAction} />)}
      </section>
      <section className={panel}>
        <h3 className="font-semibold">{l('Pozivnice', 'Invitations')}</h3>
        <form key={composer} className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          submitInvitation(new FormData(event.currentTarget));
        }}>
          <label className="block">E-mail<input className={input} name="email" type="email" required maxLength={254} /></label>
          <AssignmentFields categories={directory.categories} players={directory.players} />
          <button className={primary}>{l('Kreiraj pozivnicu', 'Create invitation')}</button>
        </form>
        {generated?.token && <div className="space-y-2 rounded-lg bg-slate-100 p-3 dark:bg-slate-800">
          <p role="status">{generated.authDelivery === 'sent'
            ? l('Pozivnica je izdana. Zahtjev za slanje e-pošte je prihvaćen. Isporuka nije potvrđena.', 'Invitation issued. Email request accepted. Delivery is unconfirmed.')
            : generated.authDelivery === 'manual'
              ? l('Pozivnica je izdana bez e-pošte. Predajte kod samo primatelju.', 'Invitation issued without email. Give the code only to the recipient.')
              : generated.authDelivery === 'rejected'
                ? l('Pozivnica je izdana, ali je zahtjev za slanje odbijen. Pokušajte kasnije putem „Ponovno izdaj”. Prethodni kod tada prestaje vrijediti.', 'Invitation issued. Email request rejected. Retry later using Reissue. This invalidates the previous code.')
                : l('Pozivnica je izdana. Slanje nije potvrđeno. Pokušajte kasnije putem „Ponovno izdaj”.', 'Invitation issued. Email request unconfirmed. Retry later using Reissue.')}</p>
          <label>{l('Kod pozivnice', 'Invitation code')}<input className={input} readOnly value={generated.token} onFocus={(event) => event.currentTarget.select()} /></label>
          <button type="button" className={button} onClick={() => setGenerated(undefined)}>{l('Sakrij kod', 'Hide code')}</button>
        </div>}
        {directory.invitations.map((invite) => <article key={invite.id} className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
          <p className="break-all font-medium">{invite.email} · {inviteStatus(invite.status, l)}</p>
          <p className="text-sm">{invite.roles.map((role) => t.roles[role]).join(', ')} · {l('Istječe', 'Expires')} {new Date(invite.expires_at).toLocaleString(language === 'hr' ? 'hr-HR' : 'en-GB')}</p>
          {invite.coaching_assignments.map((entry) => <p className="text-sm" key={entry.category_id + entry.role}>{t.roles[entry.role]} · {directory.categories.find((category) => category.id === entry.category_id)?.name ?? l('Kategorija izvan popisa', 'Category outside list')}</p>)}
          {!!invite.parent_links.length && <p className="text-sm">{l('Roditeljske poveznice', 'Parent links')} ({invite.parent_links.length})</p>}
          <div className="flex flex-wrap gap-2">
            {['pending', 'expired'].includes(invite.status) && <button className={button} onClick={() => invitationAction(invite, 'resend')}>{l('Ponovno izdaj', 'Reissue')}</button>}
            {invite.status === 'pending' && <button className={button} onClick={() => invitationAction(invite, 'revoke')}>{l('Opozovi', 'Revoke')}</button>}
          </div>
        </article>)}
      </section>
    </>}
    {dialog}
  </div>;
}

function MemberDetails({ member, categories, players, setAction }: {
  member: Member; categories: CategoryOption[]; players: PlayerOption[]; setAction: (action: AdminAction) => void;
}) {
  const { l, t } = useAdminLanguage();
  const change = (body: object, label: string, reauthenticate = false) => setAction({
    path: '/api/users/' + member.id, method: 'PATCH', body, label: label + ' · ' + member.email, reauthenticate,
  });
  const activeRoles = member.roles.filter((role) => role.status === 'active').map((role) => role.role);
  const categoryLabel = (id: string) => {
    const category = categories.find((entry) => entry.id === id);
    return category ? [category.name, category.season_name].filter(Boolean).join(' · ') : l('Kategorija izvan popisa', 'Category outside list');
  };
  const playerLabel = (id: string) => {
    const player = players.find((entry) => entry.id === id);
    return player ? player.last_name + ' ' + player.first_name : l('Igrač izvan popisa', 'Player outside list');
  };
  return <details className="group rounded-lg border border-slate-200 p-3 dark:border-slate-700">
    <summary className="min-h-11 cursor-pointer break-all font-medium">
      {member.last_name} {member.first_name} · {member.membership_status === 'inactive'
        ? l('Neaktivno članstvo', 'Inactive membership')
        : member.active ? l('Aktivno članstvo', 'Active membership') : l('Članstvo aktivno, račun neaktivan', 'Membership active, account inactive')}
    </summary>
    <div className="space-y-3">
      <p className="break-all text-sm">{member.email}</p>
      <div className="flex flex-wrap gap-2">
        {schoolRoles.map((role) => {
          const active = activeRoles.includes(role);
          return <div key={role} className="space-y-1 rounded-lg bg-slate-100 p-2 dark:bg-slate-800">
            <p className="text-sm">{t.roles[role]} · {active ? l('Aktivna', 'Active') : l('Nedodijeljena ili neaktivna', 'Unassigned or inactive')}</p>
            {member.membership_status === 'active' && (member.active || active) && <button className={button} onClick={() => change(
              { action: active ? 'revoke_role' : 'grant_role', role },
              (active ? l('Opozovite ulogu', 'Revoke role') : l('Dodijelite ulogu', 'Grant role')) + ' · ' + t.roles[role],
              role === 'SCHOOL_ADMIN',
            )}>{active ? l('Opozovi ulogu', 'Revoke role') : l('Dodijeli ulogu', 'Grant role')}</button>}
          </div>;
        })}
      </div>
      {member.active && (['HEAD_COACH', 'ASSISTANT_COACH'] as const).filter((role) => activeRoles.includes(role)).map((role: CoachingRole) =>
        <div key={role} className="space-y-2">
          <p className="font-medium">{t.roles[role]} · {l('Trenerska zaduženja', 'Coaching assignments')}</p>
          {member.coaching_assignments.filter((entry) => entry.role === role).map((entry) => <div key={entry.category_id} className="flex flex-wrap items-center gap-2">
            <span>{categoryLabel(entry.category_id)}</span><button className={button} onClick={() => change(
              { action: 'set_coach_assignment', role, category_id: entry.category_id, assigned: false }, l('Uklonite zaduženje', 'Remove assignment'),
            )}>{l('Ukloni', 'Remove')}</button>
          </div>)}
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            change({ action: 'set_coach_assignment', role, category_id: new FormData(event.currentTarget).get('category'), assigned: true },
              l('Dodijelite zaduženje', 'Add assignment'));
          }}>
            <label>{l('Kategorija', 'Category')}<select className={input} name="category" defaultValue="" required>
              <option value="">{l('Odaberite kategoriju', 'Select a category')}</option>
              {categories.filter((category) => !member.coaching_assignments.some((entry) => entry.role === role && entry.category_id === category.id))
                .map((category) => <option value={category.id} key={category.id}>{categoryLabel(category.id)}</option>)}
            </select></label>
            <button className={button}>{l('Dodaj zaduženje', 'Add assignment')}</button>
          </form>
        </div>)}
      {member.active && activeRoles.includes('PARENT') && <div className="space-y-2">
        <p className="font-medium">{l('Roditeljske poveznice', 'Parent links')}</p>
        {member.parent_links.map((entry) => <div key={entry.player_id} className="flex flex-wrap items-center gap-2">
          <span>{playerLabel(entry.player_id)} · {entry.relationship === 'guardian' ? l('Skrbnik', 'Guardian') : l('Roditelj', 'Parent')}</span>
          <button className={button} onClick={() => change({ action: 'set_parent_link', player_id: entry.player_id, linked: false },
            l('Uklonite roditeljsku poveznicu', 'Remove parent link'))}>{l('Ukloni poveznicu', 'Remove link')}</button>
        </div>)}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          change({ action: 'set_parent_link', player_id: form.get('player'), relationship: form.get('relationship'), linked: true },
            l('Spremite roditeljsku poveznicu', 'Save parent link'));
        }}>
          <label>{l('Igrač', 'Player')}<select className={input} name="player" defaultValue="" required>
            <option value="">{l('Odaberite igrača', 'Select a player')}</option>
            {players.map((player) => <option key={player.id} value={player.id}>{playerLabel(player.id)}</option>)}
          </select></label>
          <label>{l('Odnos', 'Relationship')}<select className={input} name="relationship">
            <option value="parent">{l('Roditelj', 'Parent')}</option><option value="guardian">{l('Skrbnik', 'Guardian')}</option>
          </select></label>
          <button className={button}>{l('Spremi poveznicu', 'Save link')}</button>
        </form>
      </div>}
      {member.membership_status === 'active' && <button className={button} onClick={() =>
        change({ action: 'deactivate_membership' }, l('Deaktivirajte članstvo', 'Deactivate membership'), mustConfirmAdmin(member))}>
        {l('Deaktiviraj članstvo', 'Deactivate membership')}
      </button>}
    </div>
  </details>;
}
