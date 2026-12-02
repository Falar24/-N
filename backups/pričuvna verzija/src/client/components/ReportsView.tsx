import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import {
  ReportType,
  type CategoryWithDetails,
  type ReportPreview,
  type Season,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';

export function ReportsView() {
  const { token, language, clearSession, t } = useAuth();

  const [seasons, setSeasons] = useState<Season[]>([]);
  const [categories, setCategories] = useState<CategoryWithDetails[]>([]);
  const [reportType, setReportType] = useState<ReportType>(ReportType.ATTENDANCE);
  const [seasonFilter, setSeasonFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  const [report, setReport] = useState<ReportPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMeta = useCallback(async () => {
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
      const currentSeason = seasonsRes.seasons.find((s) => s.is_current);
      if (currentSeason) {
        setSeasonFilter(currentSeason.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    }
  }, [token, clearSession, t.common.errorGeneric]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const buildQueryParams = useCallback(() => {
    const params = new URLSearchParams();
    params.set('type', reportType);
    params.set('lang', language);
    if (seasonFilter !== 'ALL') params.set('seasonId', seasonFilter);
    if (categoryFilter !== 'ALL') params.set('categoryId', categoryFilter);
    return params.toString();
  }, [reportType, language, seasonFilter, categoryFilter]);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ report: ReportPreview }>(
        `/api/reports/preview?${buildQueryParams()}`,
        {
          token,
          onUnauthorized: clearSession,
        }
      );
      setReport(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams, token, clearSession, t.common.errorGeneric]);

  useEffect(() => {
    loadPreview();
  }, [loadPreview]);

  const filteredCategoryOptions = useMemo(() => {
    if (seasonFilter === 'ALL') return categories;
    return categories.filter((c) => c.season_id === seasonFilter);
  }, [categories, seasonFilter]);

  const handleSeasonChange = (nextSeason: string) => {
    setSeasonFilter(nextSeason);
    if (nextSeason !== 'ALL' && categoryFilter !== 'ALL') {
      const cat = categories.find((c) => c.id === categoryFilter);
      if (cat && cat.season_id !== nextSeason) {
        setCategoryFilter('ALL');
      }
    }
  };

  const handleDownloadCsv = async () => {
    if (!token) return;
    setDownloading(true);
    setError(null);
    try {
      const response = await fetch(`/api/reports/csv?${buildQueryParams()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (response.status === 401) {
        clearSession();
        return;
      }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || t.common.errorGeneric);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `academy-${reportType}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setDownloading(false);
    }
  };

  const reportTypes: Array<{ value: ReportType; label: string }> = [
    { value: ReportType.ATTENDANCE, label: t.reports.types.attendance },
    { value: ReportType.PERFORMANCE, label: t.reports.types.performance },
    { value: ReportType.MATCHES, label: t.reports.types.matches },
    { value: ReportType.ROSTER, label: t.reports.types.roster },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Export Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t.reports.title}</h2>
          <p className="text-sm text-slate-600 mt-1">{t.reports.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={downloading || loading}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{downloading ? t.reports.downloading : t.reports.downloadCsv}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            disabled={loading}
            className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>{t.reports.printReport}</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3 print:hidden">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">{t.reports.reportType}</label>
          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value as ReportType)}
            className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {reportTypes.map((rt) => (
              <option key={rt.value} value={rt.value}>
                {rt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">{t.categories.seasonLabel}</label>
          <select
            value={seasonFilter}
            onChange={(e) => handleSeasonChange(e.target.value)}
            className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">{t.categories.allSeasons}</option>
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">{t.players.category}</label>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">{t.players.allCategories}</option>
            {filteredCategoryOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.season_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 print:hidden">
          {error}
        </div>
      )}

      {/* Printable Report Sheet */}
      {loading || !report ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">{t.common.loading}</div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:border-0">
          <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#16A34A] uppercase tracking-wider">{report.school_name}</p>
              <h3 className="text-lg font-bold text-slate-900 mt-1 flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-[#0B1D39] print:hidden" />
                <span>{t.reports.types[report.type]}</span>
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                {t.categories.seasonLabel}: {report.season_label} · {t.players.category}: {report.category_label}
              </p>
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums sm:text-right">
              <p>
                {t.reports.generatedAt}: {report.generated_at.slice(0, 16).replace('T', ' ')}
              </p>
              <p className="mt-0.5 font-semibold text-slate-800">
                {t.reports.recordsCount}: {report.rows.length}
              </p>
            </div>
          </div>

          {report.rows.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">{t.reports.emptyRows}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    {report.columns.map((col, idx) => (
                      <th key={`${col}-${idx}`} className="py-3 px-4 whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                  {report.rows.map((row, rowIdx) => (
                    <tr key={rowIdx} className="hover:bg-slate-50/70">
                      {row.map((cell, cellIdx) => (
                        <td
                          key={cellIdx}
                          className={`py-3 px-4 text-slate-700 ${
                            typeof cell === 'number' ? 'font-mono tabular-nums font-medium text-slate-900' : ''
                          }`}
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
