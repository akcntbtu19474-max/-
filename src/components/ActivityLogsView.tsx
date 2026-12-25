import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  RefreshCw,
  Search,
  TriangleAlert,
} from 'lucide-react';
import type { ActivityCategory, ActivityLogEntry } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  formatDateTime,
  getCategoryLabel,
  getLevelLabel,
} from '../lib/formatters.ts';
import { EmptyState, InlineBanner, SkeletonRows } from './ui.tsx';

interface ActivityLogsViewProps {
  logs: ActivityLogEntry[];
  loading: boolean;
  category: ActivityCategory | 'all';
  search: string;
  onCategoryChange: (cat: ActivityCategory | 'all') => void;
  onSearchChange: (value: string) => void;
  onRefresh: () => void;
}

const CATEGORIES: Array<{ id: ActivityCategory | 'all'; label: string }> = [
  { id: 'all', label: 'הכל' },
  { id: 'message', label: 'הודעות' },
  { id: 'bot_action', label: 'פעולות בוט' },
  { id: 'whatsapp', label: 'חיבור WhatsApp' },
  { id: 'error', label: 'שגיאות' },
];

export function ActivityLogsView({
  logs,
  loading,
  category,
  search,
  onCategoryChange,
  onSearchChange,
  onRefresh,
}: ActivityLogsViewProps) {
  const [exporting, setExporting] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  async function handleExportCsv() {
    setExporting(true);
    setExportFeedback(null);
    try {
      await api.exportData('logs', 'csv');
      setExportFeedback({ type: 'success', text: 'יומן הפעילות יוצא בהצלחה לקובץ CSV.' });
    } catch (err) {
      setExportFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בייצוא היומן.' });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4 nl-fade-up">
      {exportFeedback && (
        <InlineBanner
          type={exportFeedback.type}
          text={exportFeedback.text}
          onDismiss={() => setExportFeedback(null)}
        />
      )}

      <div className="nl-card p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl">
          {CATEGORIES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onCategoryChange(item.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                category === item.id
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-400/25'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="חיפוש ביומן..."
              className="nl-input w-full pr-9 pl-3 py-2 text-xs"
            />
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-200 bg-white/[0.06] border border-white/10 rounded-lg hover:bg-white/[0.12] whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-teal-400" />
            <span>ייצוא CSV</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 rounded-lg hover:bg-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>רענן</span>
          </button>
        </div>
      </div>

      <div className="nl-card overflow-hidden">
        {loading && logs.length === 0 ? (
          <SkeletonRows rows={6} />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={Activity}
            title="לא נמצאו רשומות ביומן הפעילות"
            description="הודעות נכנסות ויוצאות, פעולות הבוט ושגיאות מערכת יישמרו כאן אוטומטית."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] bg-white/[0.03] text-xs font-semibold text-slate-400">
                  <th className="py-3 px-4 whitespace-nowrap">תאריך ושעה</th>
                  <th className="py-3 px-4 whitespace-nowrap">קטגוריה</th>
                  <th className="py-3 px-4 whitespace-nowrap">רמה</th>
                  <th className="py-3 px-4">אירוע</th>
                  <th className="py-3 px-4">פירוט</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-sm">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.03] transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-300 whitespace-nowrap">
                      {getCategoryLabel(log.category)}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-medium ${
                          log.level === 'error'
                            ? 'text-red-400'
                            : log.level === 'warning'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }`}
                      >
                        {log.level === 'error' ? (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        ) : log.level === 'warning' ? (
                          <TriangleAlert className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{getLevelLabel(log.level)}</span>
                      </span>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-100">
                      {log.title}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-400 max-w-md truncate">
                      {log.details || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
