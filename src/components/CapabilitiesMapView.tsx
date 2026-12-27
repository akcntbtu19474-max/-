import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  LayoutGrid,
  List,
  Map,
  Search,
  Star,
} from 'lucide-react';
import {
  CAPABILITIES_CATALOG,
  CAPABILITY_STATUS_META,
  getCapabilitiesSummary,
  type CapabilityItem,
  type CapabilityStatus,
} from '../../shared/capabilitiesCatalog.ts';
import type { NavSection } from './Sidebar.tsx';
import { EmptyState, PageHeader } from './ui.tsx';

interface CapabilitiesMapViewProps {
  onNavigate: (section: NavSection) => void;
}

const FAVORITES_KEY = 'nl_capability_favorites';

function progressWidthClass(percent: number): string {
  if (percent >= 95) return 'w-full';
  if (percent >= 85) return 'w-11/12';
  if (percent >= 75) return 'w-3/4';
  if (percent >= 60) return 'w-2/3';
  if (percent >= 45) return 'w-1/2';
  if (percent >= 25) return 'w-1/3';
  if (percent >= 10) return 'w-1/6';
  return 'w-0';
}

export function CapabilitiesMapView({ onNavigate }: CapabilitiesMapViewProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'favorites' | CapabilityStatus>('all');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [selectedItem, setSelectedItem] = useState<CapabilityItem | null>(null);
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FAVORITES_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const summary = useMemo(() => getCapabilitiesSummary(), []);
  const categories = useMemo(
    () => Array.from(new Set(CAPABILITIES_CATALOG.map((c) => c.category))),
    []
  );

  const toggleFavorite = (id: string) => {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CAPABILITIES_CATALOG.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (statusFilter === 'favorites' && !favorites.includes(item.id)) return false;
      if (statusFilter !== 'all' && statusFilter !== 'favorites' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.dependencies.toLowerCase().includes(q)
      );
    });
  }, [query, category, statusFilter, favorites]);

  return (
    <div className="space-y-6 nl-fade-up">
      <PageHeader
        title="מפת יכולות ומפת דרכים"
        description="קטלוג כן ומאומת של כל המודולים הפעילים במערכת לעומת פריטים המתוכננים להמשך — ללא פריטי סרק."
        icon={Map}
        actions={
          <div className="inline-flex items-center p-1 bg-[#0c1322] border border-white/[0.08] rounded-xl">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              aria-label="תצוגת כרטיסים"
              className={`p-1.5 rounded-lg transition-colors ${viewMode === 'cards' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:text-white'}`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="תצוגת טבלה"
              className={`p-1.5 rounded-lg transition-colors ${viewMode === 'table' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:text-white'}`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        }
      />

      {/* Honest summary bar */}
      <div className="nl-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-slate-300">
              סה״כ בקטלוג: <strong className="font-mono text-white">{summary.total}</strong>
            </span>
            <span className="text-emerald-300">
              ממומש ונבדק: <strong className="font-mono">{summary.counts.implemented_verified}</strong>
            </span>
            <span className="text-sky-300">
              ממומש (ללא בדיקה חיה): <strong className="font-mono">{summary.counts.implemented_unverified}</strong>
            </span>
            <span className="text-slate-400">
              מתוכנן בלבד: <strong className="font-mono">{summary.counts.planned}</strong>
            </span>
          </div>
          <span className="font-mono font-bold text-emerald-300">{summary.implementedPercent}% מומש בפועל</span>
        </div>
        <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
          <div className={`h-full bg-emerald-400 rounded-full transition-all ${progressWidthClass(summary.implementedPercent)}`} />
        </div>
        <p className="text-[11px] text-slate-500">
          הערת שקיפות: מפה זו מציגה יכולות אמיתיות בלבד שנמצאות בקוד או מתוכננות לפיתוח עתידי. לא נוצרו שורות מדומות כדי לנפח את הספירה.
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="חיפוש יכולת, קטגוריה או תלות..."
            className="w-full pr-9 pl-3 py-2 text-xs nl-input"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="סינון קטגוריה"
          className="px-3 py-2 text-xs nl-input"
        >
          <option value="all">כל הקטגוריות</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          aria-label="סינון סטטוס"
          className="px-3 py-2 text-xs nl-input"
        >
          <option value="all">כל הסטטוסים</option>
          <option value="favorites">מועדפים ({favorites.length})</option>
          <option value="implemented_verified">ממומש ונבדק</option>
          <option value="implemented_unverified">ממומש — ממתין לבדיקה חיה</option>
          <option value="planned">מתוכנן בלבד</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Map}
          title="לא נמצאו יכולות תואמות"
          description="נסה לשנות את מסנני החיפוש או הסטטוס."
        />
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((item) => {
            const meta = CAPABILITY_STATUS_META[item.status];
            const isFav = favorites.includes(item.id);
            return (
              <div
                key={item.id}
                className="nl-card p-4 flex flex-col justify-between gap-3 hover:border-sky-500/30 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-medium ${meta.badgeClass}`}>
                      {meta.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleFavorite(item.id)}
                      aria-label={isFav ? 'הסר ממועדפים' : 'הוסף למועדפים'}
                      className={`p-1 rounded-lg transition-colors ${isFav ? 'text-amber-300' : 'text-slate-500 hover:text-slate-300'}`}
                    >
                      <Star className={`w-4 h-4 ${isFav ? 'fill-amber-300' : ''}`} />
                    </button>
                  </div>
                  <h3 className="text-sm font-bold text-white">{item.title}</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">{item.description}</p>
                </div>
                <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSelectedItem(item)}
                    className="text-sky-300 hover:text-sky-200 font-medium"
                  >
                    פרטים ותלויות
                  </button>
                  {item.linkedView && (
                    <button
                      type="button"
                      onClick={() => onNavigate(item.linkedView as NavSection)}
                      className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                    >
                      <span>פתח מסך</span>
                      <ArrowLeft className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="nl-card overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-slate-400">
                <th className="py-3 px-3 font-semibold">מועדף</th>
                <th className="py-3 px-3 font-semibold">יכולת</th>
                <th className="py-3 px-3 font-semibold">קטגוריה</th>
                <th className="py-3 px-3 font-semibold">סטטוס</th>
                <th className="py-3 px-3 font-semibold">מורכבות</th>
                <th className="py-3 px-3 font-semibold">ערך</th>
                <th className="py-3 px-3 font-semibold">פעולה</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filtered.map((item) => {
                const meta = CAPABILITY_STATUS_META[item.status];
                const isFav = favorites.includes(item.id);
                return (
                  <tr key={item.id} className="hover:bg-white/[0.03]">
                    <td className="py-2.5 px-3">
                      <button type="button" onClick={() => toggleFavorite(item.id)} aria-label="מועדף">
                        <Star className={`w-4 h-4 ${isFav ? 'text-amber-300 fill-amber-300' : 'text-slate-600'}`} />
                      </button>
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-white">{item.title}</td>
                    <td className="py-2.5 px-3 text-slate-400">{item.category}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-medium ${meta.badgeClass}`}>
                        {meta.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">{item.complexity}</td>
                    <td className="py-2.5 px-3 text-slate-300">{item.businessValue}</td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => setSelectedItem(item)}
                        className="text-sky-300 hover:text-sky-200 font-medium"
                      >
                        פרטים
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Detail panel */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="nl-card max-w-lg w-full p-6 space-y-4 border-sky-500/30">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-medium ${CAPABILITY_STATUS_META[selectedItem.status].badgeClass}`}>
                  {CAPABILITY_STATUS_META[selectedItem.status].label}
                </span>
                <h3 className="font-display text-base font-bold text-white mt-2">{selectedItem.title}</h3>
                <p className="text-xs text-slate-400">{selectedItem.category}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="text-xs text-slate-400 hover:text-white px-2 py-1"
              >
                סגור
              </button>
            </div>
            <p className="text-sm text-slate-200 leading-relaxed">{selectedItem.description}</p>
            <dl className="grid grid-cols-2 gap-3 text-xs bg-[#080d17] p-3 rounded-xl border border-white/[0.06]">
              <div>
                <dt className="text-slate-500">תלויות</dt>
                <dd className="text-slate-200 mt-0.5">{selectedItem.dependencies}</dd>
              </div>
              <div>
                <dt className="text-slate-500">ערך עסקי</dt>
                <dd className="text-slate-200 mt-0.5">{selectedItem.businessValue}</dd>
              </div>
              <div>
                <dt className="text-slate-500">מורכבות</dt>
                <dd className="text-slate-200 mt-0.5">{selectedItem.complexity}</dd>
              </div>
              <div>
                <dt className="text-slate-500">רמת סיכון</dt>
                <dd className="text-slate-200 mt-0.5">{selectedItem.risk}</dd>
              </div>
            </dl>
            <div className="flex items-center justify-end gap-2">
              {selectedItem.linkedView && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedItem.linkedView as NavSection;
                    setSelectedItem(null);
                    onNavigate(target);
                  }}
                  className="px-4 py-2 text-xs font-bold rounded-xl bg-sky-400 text-slate-950 hover:bg-sky-300"
                >
                  פתח מסך
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="px-4 py-2 text-xs font-medium rounded-xl border border-white/[0.12] text-slate-200 hover:bg-white/[0.05]"
              >
                סגור
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
