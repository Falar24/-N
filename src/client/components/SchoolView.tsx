import React, { useCallback, useEffect, useState } from 'react';
import { Building2, CheckCircle2, Plus, Trash2, Upload, X } from 'lucide-react';
import { UserRole, type School } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

interface SchoolWithCounts extends School {
  user_count: number;
  player_count: number;
  category_count: number;
}

export function SchoolView() {
  const { token, user, updateCurrentSchool, clearSession, t, language, work } = useAuth();
  const isSuperadmin = user?.role === UserRole.SUPERADMIN && (!work || work.snapshot?.context?.kind === 'system');
  const isSchoolAdmin = user?.role === UserRole.SCHOOL_ADMIN;
  const canEditOwnSchool = isSchoolAdmin || isSuperadmin || work?.snapshot?.context?.kind === 'school_administration';

  const [schools, setSchools] = useState<SchoolWithCounts[]>([]);
  const [school, setSchool] = useState<School | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Form fields for single school edit
  const [form, setForm] = useState({
    name: '',
    short_name: '',
    address: '',
    city: '',
    country: '',
    contact_email: '',
    phone: '',
  });

  // Create new school modal (SUPERADMIN)
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newSchool, setNewSchool] = useState({
    name: '',
    short_name: '',
    address: '',
    city: '',
    country: 'Hrvatska',
    contact_email: '',
    phone: '',
    admin_first_name: '',
    admin_last_name: '',
    admin_email: '',
    admin_password: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (isSuperadmin) {
        const res = await apiRequest<{ schools: SchoolWithCounts[] }>('/api/schools', {
          token,
          onUnauthorized: clearSession,
        });
        setSchools(res.schools);
      } else {
        const res = await apiRequest<{ school: School }>('/api/schools/current', {
          token,
          onUnauthorized: clearSession,
        });
        setSchool(res.school);
        setForm({
          name: res.school.name,
          short_name: res.school.short_name,
          address: res.school.address,
          city: res.school.city,
          country: res.school.country,
          contact_email: res.school.contact_email,
          phone: res.school.phone,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [isSuperadmin, token, clearSession, t.common.errorGeneric]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!school || !canEditOwnSchool) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await apiRequest<{ school: School }>(`/api/schools/${school.id}`, {
        method: 'PATCH',
        token,
        body: form,
        onUnauthorized: clearSession,
      });
      setSchool(res.school);
      updateCurrentSchool(res.school);
      setMessage(t.school.savedSuccess);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !school) return;
    setError(null);
    setMessage(null);

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError(t.school.logoHint);
      return;
    }
    if (file.size > 900_000) {
      setError(t.school.logoHint);
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      try {
        const res = await apiRequest<{ school: School }>(`/api/schools/${school.id}/logo`, {
          method: 'POST',
          token,
          body: { logo: result },
          onUnauthorized: clearSession,
        });
        setSchool(res.school);
        updateCurrentSchool(res.school);
        setMessage(t.school.logoSavedSuccess);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.common.errorGeneric);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogo = async () => {
    if (!school) return;
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ school: School }>(`/api/schools/${school.id}/logo`, {
        method: 'POST',
        token,
        body: { logo: null },
        onUnauthorized: clearSession,
      });
      setSchool(res.school);
      updateCurrentSchool(res.school);
      setMessage(t.school.logoSavedSuccess);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const handleToggleSchoolStatus = async (targetSchool: SchoolWithCounts) => {
    setError(null);
    try {
      await apiRequest(`/api/schools/${targetSchool.id}/status`, {
        method: 'PATCH',
        token,
        body: { active: !targetSchool.active },
        onUnauthorized: clearSession,
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const handleCreateSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/api/schools', {
        method: 'POST',
        token,
        body: {
          name: newSchool.name,
          short_name: newSchool.short_name,
          address: newSchool.address,
          city: newSchool.city,
          country: newSchool.country,
          contact_email: newSchool.contact_email,
          phone: newSchool.phone,
          initial_admin:
            newSchool.admin_email && newSchool.admin_password
              ? {
                  first_name: newSchool.admin_first_name || 'Admin',
                  last_name: newSchool.admin_last_name || newSchool.short_name,
                  email: newSchool.admin_email,
                  password: newSchool.admin_password,
                }
              : undefined,
        },
        onUnauthorized: clearSession,
      });
      setShowCreateModal(false);
      setNewSchool({
        name: '',
        short_name: '',
        address: '',
        city: '',
        country: 'Hrvatska',
        contact_email: '',
        phone: '',
        admin_first_name: '',
        admin_last_name: '',
        admin_email: '',
        admin_password: '',
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">{t.common.loading}</div>;
  }

  // SUPERADMIN PLATFORM VIEW
  if (isSuperadmin) {
    return (
      <div className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">{t.school.platformTitle}</h2>
            <p className="text-sm text-slate-600 mt-1">{t.school.platformSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t.school.addSchool}</span>
          </button>
        </div>

        {error && <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {schools.map((s) => (
            <div key={s.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  {s.logo ? (
                    <img
                      src={s.logo}
                      alt={s.name}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-lg object-cover border border-slate-200 p-0.5 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-[#0B1D39] text-white flex items-center justify-center shrink-0">
                      <Building2 className="w-5 h-5 text-emerald-400" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-900 truncate">{s.name}</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {s.short_name} · {s.city}, {s.country}
                    </p>
                  </div>
                </div>
                <span
                  className={`text-xs font-semibold shrink-0 ${
                    s.active ? 'text-[#16A34A]' : 'text-red-600'
                  }`}
                >
                  {s.active ? t.school.statusActive : t.school.statusInactive}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 text-xs">
                <div>
                  <span className="text-slate-500 block">{t.nav.users}</span>
                  <span className="font-mono tabular-nums font-bold text-slate-900 text-sm">{s.user_count}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">{t.nav.categories}</span>
                  <span className="font-mono tabular-nums font-bold text-slate-900 text-sm">{s.category_count}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">{t.nav.players}</span>
                  <span className="font-mono tabular-nums font-bold text-slate-900 text-sm">{s.player_count}</span>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100 gap-2">
                <span className="text-xs font-mono text-slate-400 truncate">{s.id}</span>
                <button
                  type="button"
                  onClick={() => handleToggleSchoolStatus(s)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap ${
                    s.active
                      ? 'border-red-200 text-red-700 hover:bg-red-50'
                      : 'border-emerald-200 text-[#16A34A] hover:bg-emerald-50'
                  }`}
                >
                  {s.active ? t.school.deactivate : t.school.activate}
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Create School Modal */}
        {showCreateModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
            <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-slate-900">{t.school.createSchoolTitle}</h3>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleCreateSchool} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t.school.schoolName} *</label>
                    <input
                      required
                      value={newSchool.name}
                      onChange={(e) => setNewSchool({ ...newSchool, name: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t.school.shortName} *</label>
                    <input
                      required
                      value={newSchool.short_name}
                      onChange={(e) => setNewSchool({ ...newSchool, short_name: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t.school.city}</label>
                    <input
                      value={newSchool.city}
                      onChange={(e) => setNewSchool({ ...newSchool, city: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t.school.country}</label>
                    <input
                      value={newSchool.country}
                      onChange={(e) => setNewSchool({ ...newSchool, country: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t.school.contactEmail}</label>
                    <input
                      type="email"
                      value={newSchool.contact_email}
                      onChange={(e) => setNewSchool({ ...newSchool, contact_email: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t.school.phone}</label>
                    <input
                      value={newSchool.phone}
                      onChange={(e) => setNewSchool({ ...newSchool, phone: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-900 mb-3">{t.school.initialAdminSection}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      placeholder={t.users.firstName}
                      value={newSchool.admin_first_name}
                      onChange={(e) => setNewSchool({ ...newSchool, admin_first_name: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      placeholder={t.users.lastName}
                      value={newSchool.admin_last_name}
                      onChange={(e) => setNewSchool({ ...newSchool, admin_last_name: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="email"
                      placeholder={t.users.email}
                      value={newSchool.admin_email}
                      onChange={(e) => setNewSchool({ ...newSchool, admin_email: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="password"
                      placeholder={language === 'hr' ? 'Lozinka (min. 8)' : 'Password (min. 8)'}
                      value={newSchool.admin_password}
                      onChange={(e) => setNewSchool({ ...newSchool, admin_password: e.target.value })}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-4">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
                  >
                    {t.common.cancel}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold"
                  >
                    {saving ? t.school.saving : t.common.save}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // TENANT SCHOOL VIEW (SCHOOL_ADMIN EDITABLE, COACHES READ-ONLY)
  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-xl font-bold text-slate-900">{t.school.title}</h2>
        <p className="text-sm text-slate-600 mt-1">
          {canEditOwnSchool ? t.school.subtitle : t.school.readonlyNotice}
        </p>
      </div>

      {message && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>
      )}

      {school && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Logo Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-base font-bold text-slate-900">{t.school.logoTitle}</h3>
            <p className="text-xs text-slate-500 mt-1">{t.school.logoHint}</p>

            <div className="mt-5 flex flex-col items-center justify-center p-6 rounded-xl border border-dashed border-slate-300 bg-slate-50">
              {school.logo ? (
                <img
                  src={school.logo}
                  alt={school.name}
                  referrerPolicy="no-referrer"
                  className="w-32 h-32 rounded-xl object-cover bg-white border border-slate-200 p-1"
                />
              ) : (
                <div className="w-32 h-32 rounded-xl bg-[#0B1D39] text-white flex items-center justify-center">
                  <Building2 className="w-10 h-10 text-emerald-400" />
                </div>
              )}
            </div>

            {canEditOwnSchool && (
              <div className="mt-4 flex flex-col gap-2">
                <label className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0B1D39] hover:bg-[#132B52] text-white text-sm font-medium flex items-center justify-center gap-2 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>{t.school.uploadLogo}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleLogoFileChange}
                    className="hidden"
                  />
                </label>

                {school.logo && (
                  <button
                    type="button"
                    onClick={handleRemoveLogo}
                    className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{t.school.removeLogo}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Profile Form Card */}
          <form onSubmit={handleSaveSchool} className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{t.school.schoolName}</label>
                <input
                  required
                  disabled={!canEditOwnSchool}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{t.school.shortName}</label>
                <input
                  required
                  disabled={!canEditOwnSchool}
                  value={form.short_name}
                  onChange={(e) => setForm({ ...form, short_name: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{t.school.address}</label>
              <input
                disabled={!canEditOwnSchool}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{t.school.city}</label>
                <input
                  disabled={!canEditOwnSchool}
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{t.school.country}</label>
                <input
                  disabled={!canEditOwnSchool}
                  value={form.country}
                  onChange={(e) => setForm({ ...form, country: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{t.school.contactEmail}</label>
                <input
                  type="email"
                  disabled={!canEditOwnSchool}
                  value={form.contact_email}
                  onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{t.school.phone}</label>
                <input
                  disabled={!canEditOwnSchool}
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
              </div>
            </div>

            {canEditOwnSchool && (
              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-5 py-2.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold cursor-pointer"
                >
                  {saving ? t.school.saving : t.school.saveSchool}
                </button>
              </div>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
