import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import { dashboardActions, dashboardDestination, type DashboardNavigate } from '../lib/dashboard-navigation.ts';
import type { AdvancedDashboard, DashboardEvent, DashboardPage } from '../../shared/dashboard.ts';
import { UserRole } from '../../shared/types.ts';

export function QuickAccess({ onNavigate, categoryId, selectCategory }: {
  onNavigate: DashboardNavigate; categoryId?: string; selectCategory: (id?: string) => void;
}) {
  const { token, user, language, work } = useAuth();
  const hr = language === 'hr';
  const l = (croatian: string, english: string) => hr ? croatian : english;
  const staff = user?.role === UserRole.HEAD_COACH || user?.role === UserRole.ASSISTANT_COACH || user?.role === UserRole.SCHOOL_ADMIN;
  const [data, setData] = useState<AdvancedDashboard>();
  const [events, setEvents] = useState<{ categoryId?: string; items: DashboardEvent[] }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!staff || !token) return;
    const controller = new AbortController();
    const options = { token, signal: controller.signal };
    const parameters = new URLSearchParams({ window: '7', limit: '10' });
    if (categoryId) parameters.set('categoryId', categoryId);
    setFailed(false);
    void Promise.all([
      apiRequest<AdvancedDashboard>('/api/dashboard/advanced', options),
      apiRequest<DashboardPage<DashboardEvent>>('/api/dashboard/advanced/calendar?' + parameters, options),
    ]).then(([dashboard, calendar]) => {
      if (!controller.signal.aborted) {
        setData(dashboard);
        setEvents({ categoryId, items: calendar.items });
      }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [staff, token, categoryId]);
  const category = data?.categories.find((item) => item.id === categoryId);
  const scope = category ? { categoryId: category.id, seasonId: category.season_id } : {};
  const actions = staff && user ? dashboardActions(user.role, Boolean(data?.categories.length), scope)
    .filter(([, , section]) => ['trainings', 'attendance', 'performance', 'matches'].includes(section)) : [];
  const control = 'min-h-12 rounded-lg border border-slate-300 bg-white px-4 py-2 text-left font-medium hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';
  return <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <h2 className="text-xl font-semibold">{l('Brzi pristup', 'Quick access')}</h2>
    {!staff && <button className={control} onClick={() => onNavigate('dashboard')}>{l('Otvori pregled', 'Open dashboard')}</button>}
    {work?.snapshot?.context?.kind === 'system' &&
      <div className="flex flex-wrap gap-2">
        <button className={control} onClick={() => onNavigate('school')}>{l('Škole', 'Schools')}</button>
        <button className={control} onClick={() => onNavigate('users')}>{l('Korisnici', 'Users')}</button>
      </div>}
    {staff && <>
      {failed && <p role="alert">{l('Događaji ili kategorije trenutačno nisu dostupni.', 'Events or categories are currently unavailable.')}</p>}
      <label className="block">
        {l('Kategorija', 'Category')}
        <select className={control + ' mt-1 block w-full'} value={category?.id ?? ''} onChange={(event) => selectCategory(event.target.value || undefined)}>
          <option value="">{l('Sve dostupne kategorije', 'All available categories')}</option>
          {data?.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <button className={control} onClick={() => onNavigate('trainings', scope)}>{l('Treninzi', 'Training sessions')}</button>
        <button className={control} onClick={() => onNavigate('matches', scope)}>{l('Utakmice i turniri', 'Matches and tournaments')}</button>
        {actions.map(([croatian, english, section, context]) => <button key={english} className={control}
          onClick={() => onNavigate(section, context)}>{l(croatian, english)}</button>)}
      </div>
      {(events?.categoryId === categoryId ? events?.items ?? [] : []).map((event) => {
        if (!['TRAINING', 'MATCH', 'TOURNAMENT', 'TOURNAMENT_MATCH', 'PERIODIC', 'FINAL'].includes(event.type)) return null;
        const [section, context] = dashboardDestination(event);
        return <article className="grid gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700" key={event.id}>
          <div className="break-words font-medium">{event.title} · {event.date}</div>
          <div className="flex flex-wrap gap-2">
            <button className={control} onClick={() => onNavigate(section, context)}>{l('Otvori događaj', 'Open event')}</button>
            {event.type === 'TRAINING' && <>
              <button className={control} onClick={() => onNavigate('attendance', context)}>{l('Prisutnost', 'Attendance')}</button>
              <button className={control} onClick={() => onNavigate('trainings', { ...context, intent: 'ratings' })}>{l('Ocjene', 'Ratings')}</button>
            </>}
            {event.type === 'TOURNAMENT' && user?.role !== UserRole.ASSISTANT_COACH &&
              <button className={control} onClick={() => onNavigate('matches', { ...context, intent: 'tournamentEvaluation' })}>{l('Evaluacija turnira', 'Tournament assessment')}</button>}
            {['MATCH', 'TOURNAMENT_MATCH'].includes(event.type) && user?.role !== UserRole.ASSISTANT_COACH &&
              <button className={control} onClick={() => onNavigate('matches', { ...context, intent: 'result' })}>{l('Rezultat', 'Result')}</button>}
          </div>
        </article>;
      })}
    </>}
  </section>;
}
