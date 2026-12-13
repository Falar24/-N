import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, Edit2, Plus, Users, X } from 'lucide-react';
import {
  UserRole,
  type CategoryWithDetails,
  type PublicUser,
  type Season,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

export function CategoriesView() {
  const { token, user, clearSession, t, work, language } = useAuth();
  const workScoped = Boolean(work);
  const isAdmin = user?.role === UserRole.SCHOOL_ADMIN || user?.role === UserRole.SUPERADMIN;

  const [seasons, setSeasons] = useState<Season[]>([]);
  const [selectedSeasonId, setSelectedSeasonId] = useState<string>('ALL');
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [coaches, setCoaches] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Category modal
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CategoryWithDetails | null>(null);
  const [categoryForm, setCategoryForm] = useState({
    name: '',
    age_group: '',
    season_id: '',
    active: true,
    head_coach_ids: [] as string[],
    assistant_coach_ids: [] as string[],
  });

  // Season modal
  const [seasonModalOpen, setSeasonModalOpen] = useState(false);
  const [seasonForm, setSeasonForm] = useState({
    name: '',
    start_date: '2028-08-01',
    end_date: '2029-06-30',
    is_current: false,
  });

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [seasonsRes, categoriesRes] = await Promise.all([
        apiRequest<{ seasons: Season[] }>('/api/seasons', { token, onUnauthorized: clearSession }),
        apiRequest<{ categories: CategoryWithDetails[] }>('/api/categories', {
          token,
          onUnauthorized: clearSession,
        }),
      ]);
      setSeasons(seasonsRes.seasons);
      setCategories(categoriesRes.categories);

      if (isAdmin && !workScoped) {
        const usersRes = await apiRequest<{ users: PublicUser[] }>('/api/users', {
          token,
          onUnauthorized: clearSession,
        });
        setCoaches(
          usersRes.users.filter(
            (u) => u.active && (u.role === UserRole.HEAD_COACH || u.role === UserRole.ASSISTANT_COACH)
          )
        );
      }

      const currentSeason = seasonsRes.seasons.find((s) => s.is_current);
      setSelectedSeasonId((prev) => (prev === 'ALL' && currentSeason ? currentSeason.id : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [token, clearSession, isAdmin, workScoped, t.common.errorGeneric]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredCategories = useMemo(() => {
    if (selectedSeasonId === 'ALL') return categories;
    return categories.filter((c) => c.season_id === selectedSeasonId);
  }, [categories, selectedSeasonId]);

  const openCreateCategory = () => {
    setEditingCategory(null);
    setFormError(null);
    const defaultSeasonId =
      selectedSeasonId !== 'ALL'
        ? selectedSeasonId
        : seasons.find((s) => s.is_current)?.id ?? seasons[0]?.id ?? '';
    setCategoryForm({
      name: '',
      age_group: '',
      season_id: defaultSeasonId,
      active: true,
      head_coach_ids: [],
      assistant_coach_ids: [],
    });
    setCategoryModalOpen(true);
  };

  const openEditCategory = (cat: CategoryWithDetails) => {
    setEditingCategory(cat);
    setFormError(null);
    setCategoryForm({
      name: cat.name,
      age_group: cat.age_group,
      season_id: cat.season_id,
      active: cat.active,
      head_coach_ids: cat.head_coaches.map((h) => h.user_id),
      assistant_coach_ids: cat.assistant_coaches.map((a) => a.user_id),
    });
    setCategoryModalOpen(true);
  };

  const toggleHeadCoach = (coachId: string) => {
    setCategoryForm((prev) => {
      const exists = prev.head_coach_ids.includes(coachId);
      return {
        ...prev,
        head_coach_ids: exists
          ? prev.head_coach_ids.filter((id) => id !== coachId)
          : [...prev.head_coach_ids, coachId],
        assistant_coach_ids: prev.assistant_coach_ids.filter((id) => id !== coachId),
      };
    });
  };

  const toggleAssistantCoach = (coachId: string) => {
    setCategoryForm((prev) => {
      const exists = prev.assistant_coach_ids.includes(coachId);
      return {
        ...prev,
        assistant_coach_ids: exists
          ? prev.assistant_coach_ids.filter((id) => id !== coachId)
          : [...prev.assistant_coach_ids, coachId],
        head_coach_ids: prev.head_coach_ids.filter((id) => id !== coachId),
      };
    });
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        name: categoryForm.name,
        age_group: categoryForm.age_group,
        season_id: categoryForm.season_id,
        active: categoryForm.active,
        ...(!work ? {
          head_coach_ids: categoryForm.head_coach_ids,
          assistant_coach_ids: categoryForm.assistant_coach_ids,
        } : {}),
      };
      if (editingCategory) {
        await apiRequest(`/api/categories/${editingCategory.id}`, {
          method: 'PATCH',
          token,
          body: payload,
          onUnauthorized: clearSession,
        });
      } else {
        await apiRequest('/api/categories', {
          method: 'POST',
          token,
          body: payload,
          onUnauthorized: clearSession,
        });
      }
      setCategoryModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSeason = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const res = await apiRequest<{ season: Season }>('/api/seasons', {
        method: 'POST',
        token,
        body: seasonForm,
        onUnauthorized: clearSession,
      });
      setSeasonModalOpen(false);
      setSeasonForm({ name: '', start_date: '2028-08-01', end_date: '2029-06-30', is_current: false });
      setSelectedSeasonId(res.season.id);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.categories.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.categories.subtitle}</p>
        </div>
        {isAdmin && (
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setSeasonModalOpen(true);
              }}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Calendar className="w-4 h-4" />
              <span>{t.categories.addSeason}</span>
            </button>
            <button
              type="button"
              onClick={openCreateCategory}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{t.categories.addCategory}</span>
            </button>
          </div>
        )}
      </div>

      {/* Season Filter Segmented Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-2 overflow-x-auto">
        <span className="text-xs font-semibold text-slate-500 mr-1 whitespace-nowrap">
          {t.categories.seasonLabel}:
        </span>
        <button
          type="button"
          onClick={() => setSelectedSeasonId('ALL')}
          className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
            selectedSeasonId === 'ALL'
              ? 'bg-[#0B1D39] text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          {t.categories.allSeasons}
        </button>
        {seasons.map((season) => (
          <button
            key={season.id}
            type="button"
            onClick={() => setSelectedSeasonId(season.id)}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer font-mono tabular-nums ${
              selectedSeasonId === season.id
                ? 'bg-[#0B1D39] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {season.name}
            {season.is_current ? ` · ${t.categories.currentSeasonTag}` : ''}
          </button>
        ))}
      </div>

      {error && <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>}

      {loading ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">{t.common.loading}</div>
      ) : filteredCategories.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
          {t.categories.emptyCategories}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredCategories.map((cat) => (
            <div key={cat.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono text-slate-500">
                      {cat.age_group} · {cat.season_name}
                    </p>
                    <h3 className="text-lg font-bold text-slate-900 mt-0.5">{cat.name}</h3>
                  </div>
                  <span className={`text-xs font-semibold ${cat.active ? 'text-[#16A34A]' : 'text-slate-400'}`}>
                    {cat.active ? t.common.active : t.common.inactive}
                  </span>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 space-y-2 text-xs">
                  <div>
                    <span className="text-slate-500">
                      {cat.head_coaches && cat.head_coaches.length > 1
                        ? t.categories.headCoaches
                        : t.categories.headCoach}:{' '}
                    </span>
                    <span className="font-semibold text-slate-800">
                      {cat.head_coaches && cat.head_coaches.length > 0
                        ? cat.head_coaches.map((h) => `${h.first_name} ${h.last_name}`).join(', ')
                        : t.categories.noHeadCoach}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">{t.categories.assistantCoaches}: </span>
                    <span className="text-slate-700">
                      {cat.assistant_coaches.length > 0
                        ? cat.assistant_coaches.map((a) => `${a.first_name} ${a.last_name}`).join(', ')
                        : '—'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-sm text-slate-700">
                  <Users className="w-4 h-4 text-[#0B1D39]" />
                  <span className="font-mono tabular-nums font-bold">{cat.player_count}</span>
                  <span className="text-xs text-slate-500">{t.categories.playersCount}</span>
                </div>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => openEditCategory(cat)}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>{t.common.edit}</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Category Create / Edit Modal */}
      {categoryModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {editingCategory ? t.categories.editCategory : t.categories.addCategory}
              </h3>
              <button
                type="button"
                onClick={() => setCategoryModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveCategory} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.categories.categoryName} *
                  </label>
                  <input
                    required
                    placeholder="npr. U15 A"
                    value={categoryForm.name}
                    onChange={(e) => setCategoryForm({ ...categoryForm, name: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.categories.ageGroup} *
                  </label>
                  <input
                    required
                    placeholder="npr. U15"
                    value={categoryForm.age_group}
                    onChange={(e) => setCategoryForm({ ...categoryForm, age_group: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.categories.seasonLabel} *
                </label>
                <select
                  required
                  value={categoryForm.season_id}
                  onChange={(e) => setCategoryForm({ ...categoryForm, season_id: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {seasons.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              {work ? <p className="text-sm text-slate-600 dark:text-slate-300">
                {language === 'hr' ? 'Za dodjelu trenera otvorite Korisnici → Članstva i pozivnice.'
                  : 'To assign coaches, open Users → Memberships and invitations.'}
              </p> : <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {t.categories.headCoaches}
                </label>
                <div className="space-y-1.5 max-h-36 overflow-y-auto border border-slate-200 rounded-lg p-2.5">
                  {coaches
                    .filter((c) => !categoryForm.assistant_coach_ids.includes(c.id))
                    .map((c) => (
                      <label key={c.id} className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer py-1">
                        <input
                          type="checkbox"
                          checked={categoryForm.head_coach_ids.includes(c.id)}
                          onChange={() => toggleHeadCoach(c.id)}
                          className="w-4 h-4 accent-[#16A34A]"
                        />
                        <span>
                          {c.first_name} {c.last_name} ({t.roles[c.role]})
                        </span>
                      </label>
                    ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {t.categories.assistantCoaches}
                </label>
                <div className="space-y-1.5 max-h-36 overflow-y-auto border border-slate-200 rounded-lg p-2.5">
                  {coaches
                    .filter((c) => !categoryForm.head_coach_ids.includes(c.id))
                    .map((c) => (
                      <label key={c.id} className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer py-1">
                        <input
                          type="checkbox"
                          checked={categoryForm.assistant_coach_ids.includes(c.id)}
                          onChange={() => toggleAssistantCoach(c.id)}
                          className="w-4 h-4 accent-[#16A34A]"
                        />
                        <span>
                          {c.first_name} {c.last_name}
                        </span>
                      </label>
                    ))}
                </div>
              </div>

              </>}

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setCategoryModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold cursor-pointer"
                >
                  {saving ? t.school.saving : t.categories.saveCategory}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Season Modal */}
      {seasonModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">{t.categories.createSeasonTitle}</h3>
              <button
                type="button"
                onClick={() => setSeasonModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {formError}
              </div>
            )}

            <form onSubmit={handleCreateSeason} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.categories.seasonLabel} *
                </label>
                <input
                  required
                  placeholder={t.categories.seasonNamePlaceholder}
                  value={seasonForm.name}
                  onChange={(e) => setSeasonForm({ ...seasonForm, name: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.categories.startDate}</label>
                  <input
                    type="date"
                    required
                    value={seasonForm.start_date}
                    onChange={(e) => setSeasonForm({ ...seasonForm, start_date: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.categories.endDate}</label>
                  <input
                    type="date"
                    required
                    value={seasonForm.end_date}
                    onChange={(e) => setSeasonForm({ ...seasonForm, end_date: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={seasonForm.is_current}
                  onChange={(e) => setSeasonForm({ ...seasonForm, is_current: e.target.checked })}
                  className="w-4 h-4 accent-[#16A34A]"
                />
                <span>{t.categories.setAsCurrent}</span>
              </label>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setSeasonModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold cursor-pointer"
                >
                  {saving ? t.school.saving : t.categories.saveSeason}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
