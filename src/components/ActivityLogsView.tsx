import {
  Activity,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Search,
  TriangleAlert,
} from 'lucide-react';
import type { ActivityCategory, ActivityLogEntry } from '../../shared/types.ts';
import {
  formatDateTime,
  getCategoryLabel,
  getLevelLabel,
} from '../lib/formatters.ts';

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
  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {CATEGORIES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onCategoryChange(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                category === item.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="חיפוש ביומן..."
              className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
            />
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>רענן</span>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading && logs.length === 0 ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-11 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : logs.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Activity className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-900">
              לא נמצאו רשומות ביומן הפעילות
            </p>
            <p className="text-xs text-slate-500">
              הודעות נכנסות ויוצאות, פעולות הבוט ושגיאות מערכת יישמרו כאן אוטומטית.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">תאריך ושעה</th>
                  <th className="py-3 px-4 whitespace-nowrap">קטגוריה</th>
                  <th className="py-3 px-4 whitespace-nowrap">רמה</th>
                  <th className="py-3 px-4">אירוע</th>
                  <th className="py-3 px-4">פירוט</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                      {getCategoryLabel(log.category)}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-medium ${
                          log.level === 'error'
                            ? 'text-red-600'
                            : log.level === 'warning'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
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
                    <td className="py-3 px-4 font-medium text-slate-900">
                      {log.title}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-md truncate">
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
