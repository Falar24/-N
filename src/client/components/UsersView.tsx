import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit2, Plus, Search, X } from 'lucide-react';
import {
  CoachAssignmentRole,
  UserRole,
  type CategoryWithDetails,
  type PlayerWithDetails,
  type PublicUser,
  type School,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

export function UsersView() {
  const { token, user: currentUser, clearSession, t } = useAuth();
  const isSuperadmin = currentUser?.role === UserRole.SUPERADMIN;

  const [users, setUsers] = useState<PublicUser[]>([]);
  const [schools, setSchools] = useState<School[]>([]);
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [players, setPlayers] = useState<PlayerWithDetails[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<PublicUser | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [form, setForm] = useState<{
    first_name: string;
    last_name: string;
    email: string;
    password: string;
    role: UserRole;
    school_id: string;
    active: boolean;
    category_assignments: Array<{ category_id: string; assignment_role: CoachAssignmentRole }>;
    linked_player_ids: string[];
  }>({
    first_name: '',
    last_name: '',
    email: '',
    password: '',
    role: UserRole.HEAD_COACH,
    school_id: currentUser?.school_id ?? '',
    active: true,
    category_assignments: [],
    linked_player_ids: [],
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [usersRes, categoriesRes, playersRes] = await Promise.all([
        apiRequest<{ users: PublicUser[] }>('/api/users', { token, onUnauthorized: clearSession }),
        apiRequest<{ categories: CategoryWithDetails[] }>('/api/categories', {
          token,
          onUnauthorized: clearSession,
        }),
        apiRequest<{ players: PlayerWithDetails[] }>('/api/players', {
          token,
          onUnauthorized: clearSession,
        }).catch(() => ({ players: [] as PlayerWithDetails[] })),
      ]);
      setUsers(usersRes.users);
      setCategories(categoriesRes.categories);
      setPlayers(playersRes.players);

      if (isSuperadmin) {
        const schoolsRes = await apiRequest<{ schools: School[] }>('/api/schools', {
          token,
          onUnauthorized: clearSession,
        });
        setSchools(schoolsRes.schools);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [token, clearSession, isSuperadmin, t.common.errorGeneric]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const schoolNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of schools) map.set(s.id, s.name);
    return map;
  }, [schools]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.first_name.toLowerCase().includes(q) ||
        u.last_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
      );
    });
  }, [users, roleFilter, search]);

  const openCreateModal = () => {
    setEditingUser(null);
    setFormError(null);
    setForm({
      first_name: '',
      last_name: '',
      email: '',
      password: '',
      role: UserRole.HEAD_COACH,
      school_id: currentUser?.school_id ?? '',
      active: true,
      category_assignments: [],
      linked_player_ids: [],
    });
    setModalOpen(true);
  };

  const openEditModal = (target: PublicUser) => {
    setEditingUser(target);
    setFormError(null);
    setForm({
      first_name: target.first_name,
      last_name: target.last_name,
      email: target.email,
      password: '',
      role: target.role,
      school_id: target.school_id,
      active: target.active,
      category_assignments: (target.assigned_categories ?? []).map((c) => ({
        category_id: c.category_id,
        assignment_role: c.assignment_role,
      })),
      linked_player_ids: (target.linked_players ?? []).map((p) => p.player_id),
    });
    setModalOpen(true);
  };

  const toggleCategoryAssignment = (categoryId: string) => {
    setForm((prev) => {
      const exists = prev.category_assignments.some((a) => a.category_id === categoryId);
      if (exists) {
        return {
          ...prev,
          category_assignments: prev.category_assignments.filter((a) => a.category_id !== categoryId),
        };
      }
      const defaultAssignmentRole =
        prev.role === UserRole.HEAD_COACH
          ? CoachAssignmentRole.HEAD_COACH
          : CoachAssignmentRole.ASSISTANT_COACH;
      return {
        ...prev,
        category_assignments: [
          ...prev.category_assignments,
          { category_id: categoryId, assignment_role: defaultAssignmentRole },
        ],
      };
    });
  };

  const updateAssignmentRole = (categoryId: string, assignmentRole: CoachAssignmentRole) => {
    setForm((prev) => ({
      ...prev,
      category_assignments: prev.category_assignments.map((a) =>
        a.category_id === categoryId ? { ...a, assignment_role: assignmentRole } : a
      ),
    }));
  };

  const toggleLinkedPlayer = (playerId: string) => {
    setForm((prev) => {
      const exists = prev.linked_player_ids.includes(playerId);
      return {
        ...prev,
        linked_player_ids: exists
          ? prev.linked_player_ids.filter((id) => id !== playerId)
          : [...prev.linked_player_ids, playerId],
      };
    });
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const isCoach = form.role === UserRole.HEAD_COACH || form.role === UserRole.ASSISTANT_COACH;
      const isParent = form.role === UserRole.PARENT;
      if (editingUser) {
        await apiRequest(`/api/users/${editingUser.id}`, {
          method: 'PATCH',
          token,
          body: {
            first_name: form.first_name,
            last_name: form.last_name,
            email: form.email,
            role: form.role,
            active: form.active,
            ...(form.password ? { password: form.password } : {}),
            category_assignments: isCoach ? form.category_assignments : [],
            linked_player_ids: isParent ? form.linked_player_ids : [],
          },
          onUnauthorized: clearSession,
        });
      } else {
        await apiRequest('/api/users', {
          method: 'POST',
          token,
          body: {
            first_name: form.first_name,
            last_name: form.last_name,
            email: form.email,
            password: form.password,
            role: form.role,
            school_id: form.school_id,
            active: form.active,
            category_assignments: isCoach ? form.category_assignments : [],
            linked_player_ids: isParent ? form.linked_player_ids : [],
          },
          onUnauthorized: clearSession,
        });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleUserActive = async (target: PublicUser) => {
    setError(null);
    try {
      await apiRequest(`/api/users/${target.id}`, {
        method: 'PATCH',
        token,
        body: { active: !target.active },
        onUnauthorized: clearSession,
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const isCoachRole = form.role === UserRole.HEAD_COACH || form.role === UserRole.ASSISTANT_COACH;
  const isParentRole = form.role === UserRole.PARENT;
  const assignableCategories = categories.filter((c) => c.school_id === form.school_id);
  const linkablePlayers = players.filter((p) => p.school_id === form.school_id);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.users.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.users.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{t.users.addUser}</span>
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.users.searchPlaceholder}
            className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">{t.users.allRoles}</option>
          {isSuperadmin && <option value={UserRole.SUPERADMIN}>{t.roles.SUPERADMIN}</option>}
          <option value={UserRole.SCHOOL_ADMIN}>{t.roles.SCHOOL_ADMIN}</option>
          <option value={UserRole.HEAD_COACH}>{t.roles.HEAD_COACH}</option>
          <option value={UserRole.ASSISTANT_COACH}>{t.roles.ASSISTANT_COACH}</option>
          <option value={UserRole.PARENT}>{t.roles.PARENT}</option>
        </select>
      </div>

      {error && <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>}

      {loading ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">{t.common.loading}</div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3.5 px-4">{t.users.firstName} / {t.users.lastName}</th>
                  <th className="py-3.5 px-4">{t.users.email}</th>
                  <th className="py-3.5 px-4">{t.users.role}</th>
                  {isSuperadmin && <th className="py-3.5 px-4">{t.users.school}</th>}
                  <th className="py-3.5 px-4">{t.users.assignedCategories}</th>
                  <th className="py-3.5 px-4">{t.users.status}</th>
                  <th className="py-3.5 px-4 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4 font-semibold text-slate-900">
                      {u.first_name} {u.last_name}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-600">{u.email}</td>
                    <td className="py-3.5 px-4 text-slate-700">{t.roles[u.role]}</td>
                    {isSuperadmin && (
                      <td className="py-3.5 px-4 text-slate-600">
                        {schoolNameMap.get(u.school_id) ?? u.school_id}
                      </td>
                    )}
                    <td className="py-3.5 px-4 text-xs text-slate-600">
                      {u.role === UserRole.PARENT
                        ? u.linked_players && u.linked_players.length > 0
                          ? u.linked_players
                              .map((p) => `${p.first_name} ${p.last_name} (${p.category_name})`)
                              .join(' · ')
                          : t.users.noLinkedPlayers
                        : u.assigned_categories && u.assigned_categories.length > 0
                          ? u.assigned_categories
                              .map((c) => `${c.category_name} (${c.season_name})`)
                              .join(' · ')
                          : '—'}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className={`text-xs font-semibold ${u.active ? 'text-[#16A34A]' : 'text-red-600'}`}>
                        {u.active ? t.users.active : t.users.inactive}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
                        >
                          {t.common.edit}
                        </button>
                        {u.id !== currentUser?.id && (
                          <button
                            type="button"
                            onClick={() => handleToggleUserActive(u)}
                            className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                              u.active
                                ? 'border-red-200 text-red-700 hover:bg-red-50'
                                : 'border-emerald-200 text-[#16A34A] hover:bg-emerald-50'
                            }`}
                          >
                            {u.active ? t.users.deactivate : t.users.activate}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Touch Cards */}
          <div className="md:hidden divide-y divide-slate-200">
            {filteredUsers.map((u) => (
              <div key={u.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {u.first_name} {u.last_name}
                    </p>
                    <p className="text-xs font-mono text-slate-500 mt-0.5">{u.email}</p>
                    <p className="text-xs text-slate-600 mt-1">{t.roles[u.role]}</p>
                  </div>
                  <span className={`text-xs font-semibold ${u.active ? 'text-[#16A34A]' : 'text-red-600'}`}>
                    {u.active ? t.users.active : t.users.inactive}
                  </span>
                </div>

                {u.assigned_categories && u.assigned_categories.length > 0 && (
                  <p className="text-xs text-slate-600">
                    {t.users.assignedCategories}:{' '}
                    {u.assigned_categories.map((c) => `${c.category_name} (${c.season_name})`).join(' · ')}
                  </p>
                )}

                {u.role === UserRole.PARENT && (
                  <p className="text-xs text-slate-600">
                    {t.users.linkedPlayers}:{' '}
                    {u.linked_players && u.linked_players.length > 0
                      ? u.linked_players
                          .map((p) => `${p.first_name} ${p.last_name} (${p.category_name})`)
                          .join(' · ')
                      : t.users.noLinkedPlayers}
                  </p>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openEditModal(u)}
                    className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>{t.common.edit}</span>
                  </button>
                  {u.id !== currentUser?.id && (
                    <button
                      type="button"
                      onClick={() => handleToggleUserActive(u)}
                      className={`flex-1 min-h-[44px] px-3 py-2 rounded-lg border text-xs font-semibold ${
                        u.active
                          ? 'border-red-200 text-red-700'
                          : 'border-emerald-200 text-[#16A34A]'
                      }`}
                    >
                      {u.active ? t.users.deactivate : t.users.activate}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add / Edit User Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {editingUser ? t.users.editUser : t.users.addUser}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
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

            <form onSubmit={handleSaveUser} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.users.firstName} *</label>
                  <input
                    required
                    value={form.first_name}
                    onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.users.lastName} *</label>
                  <input
                    required
                    value={form.last_name}
                    onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{t.users.email} *</label>
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.users.password} {editingUser ? '' : '*'}
                </label>
                <input
                  type="password"
                  required={!editingUser}
                  minLength={editingUser ? undefined : 8}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                {editingUser && <p className="text-[11px] text-slate-500 mt-1">{t.users.passwordEditHint}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{t.users.role} *</label>
                  <select
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {isSuperadmin && <option value={UserRole.SUPERADMIN}>{t.roles.SUPERADMIN}</option>}
                    <option value={UserRole.SCHOOL_ADMIN}>{t.roles.SCHOOL_ADMIN}</option>
                    <option value={UserRole.HEAD_COACH}>{t.roles.HEAD_COACH}</option>
                    <option value={UserRole.ASSISTANT_COACH}>{t.roles.ASSISTANT_COACH}</option>
                    <option value={UserRole.PARENT}>{t.roles.PARENT}</option>
                  </select>
                </div>

                {isSuperadmin && !editingUser && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t.users.school} *</label>
                    <select
                      value={form.school_id}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          school_id: e.target.value,
                          category_assignments: [],
                          linked_player_ids: [],
                        })
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {schools.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Multi-Category Coach Assignment */}
              {isCoachRole && (
                <div className="pt-3 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-900">{t.users.assignedCategories}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5 mb-2.5">{t.users.coachMultiHint}</p>
                  {assignableCategories.length === 0 ? (
                    <p className="text-xs text-slate-500">{t.users.noCategories}</p>
                  ) : (
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {assignableCategories.map((cat) => {
                        const existing = form.category_assignments.find((a) => a.category_id === cat.id);
                        return (
                          <div
                            key={cat.id}
                            className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-slate-200"
                          >
                            <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer min-w-0">
                              <input
                                type="checkbox"
                                checked={Boolean(existing)}
                                onChange={() => toggleCategoryAssignment(cat.id)}
                                className="w-4 h-4 accent-[#16A34A]"
                              />
                              <span className="truncate">
                                {cat.name} · {cat.season_name}
                              </span>
                            </label>
                            {existing && (
                              <select
                                value={existing.assignment_role}
                                onChange={(e) =>
                                  updateAssignmentRole(cat.id, e.target.value as CoachAssignmentRole)
                                }
                                className="text-xs border border-slate-300 rounded-md px-2 py-1 bg-white"
                              >
                                <option value={CoachAssignmentRole.HEAD_COACH}>{t.users.headRole}</option>
                                <option value={CoachAssignmentRole.ASSISTANT_COACH}>{t.users.assistantRole}</option>
                              </select>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Parent-Player Linking */}
              {isParentRole && (
                <div className="pt-3 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-900">{t.users.linkedPlayers}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5 mb-2.5">{t.users.parentLinksHint}</p>
                  {linkablePlayers.length === 0 ? (
                    <p className="text-xs text-slate-500">{t.users.noPlayersInSchool}</p>
                  ) : (
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {linkablePlayers.map((player) => {
                        const checked = form.linked_player_ids.includes(player.id);
                        return (
                          <label
                            key={player.id}
                            className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-slate-200 cursor-pointer text-sm text-slate-800"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleLinkedPlayer(player.id)}
                                className="w-4 h-4 accent-[#16A34A]"
                              />
                              <span className="truncate font-medium">
                                {player.first_name} {player.last_name}
                              </span>
                            </span>
                            <span className="text-xs text-slate-500 shrink-0">
                              {player.category_name} · {player.season_name}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold cursor-pointer"
                >
                  {saving ? t.school.saving : t.users.saveUser}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
