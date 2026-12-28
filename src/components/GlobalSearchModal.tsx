import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpLeft,
  CheckSquare,
  Compass,
  Loader2,
  MessageSquare,
  Search,
  Snowflake,
  UserPlus,
  Users,
} from 'lucide-react';
import type { GlobalSearchResult } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { Modal } from './Modal.tsx';
import type { NavSection } from './Sidebar.tsx';

interface GlobalSearchModalProps {
  onClose: () => void;
  onOpenConversation: (conversationId: string) => void;
  onOpenCustomers: () => void;
  onOpenLeads: () => void;
  onOpenArbox: () => void;
  onNavigate?: (section: NavSection) => void;
  onOpenLogs?: () => void;
}

const QUICK_NAV_ITEMS: Array<{ section: NavSection; label: string; keywords: string }> = [
  { section: 'command_center', label: 'מרכז בקרה מאוחד', keywords: 'command center home בית מדריך פקודות' },
  { section: 'dashboard', label: 'לוח בקרה', keywords: 'דאשבורד ראשי סקירה כללית' },
  { section: 'bot_control', label: 'מרכז שליטה בבוט', keywords: 'בוט בריאות השהיה שגיאות' },
  { section: 'handover', label: 'מוכנות ומדריך למאיה', keywords: 'מסירה מדריך מאיה אינטגרציות grow morning' },
  { section: 'capabilities', label: 'מפת יכולות', keywords: 'roadmap קטלוג תכונות' },
  { section: 'conversations', label: 'שיחות WhatsApp', keywords: 'וואטסאפ הודעות צאט copilot' },
  { section: 'leads', label: 'לידים', keywords: 'מתעניינים משפך מכירות' },
  { section: 'sales_intelligence', label: 'מודיעין מכירות', keywords: 'משפך המרה התנגדויות funnel sales intelligence' },
  { section: 'service_intelligence', label: 'שירות ותקלות', keywords: 'פניות תלונות פרטיות הקפאות service tickets' },
  { section: 'decision_center', label: 'מרכז החלטות', keywords: 'אוטונומיה אישורים סיכון אינטגרציות decision center' },
  { section: 'customers', label: 'לקוחות', keywords: 'crm מתאמנים' },
  { section: 'tasks', label: 'משימות', keywords: 'לוח קנבן צוות מעקב' },
  { section: 'automations', label: 'אוטומציות', keywords: 'חוקים התראות' },
  { section: 'arbox', label: 'Arbox', keywords: 'ארבוקס הקפאות מנויים' },
  { section: 'ai_lab', label: 'מעבדת AI ובקרה', keywords: 'סימולטור דגלים replay ידע' },
  { section: 'analytics', label: 'אנליטיקה', keywords: 'דוחות גרפים סטטיסטיקה' },
  { section: 'insights', label: 'תובנות AI', keywords: 'בינה מלאכותית המלצות' },
  { section: 'monitoring', label: 'ניטור מערכת', keywords: 'גיבויים שרת בריאות db' },
  { section: 'alerts', label: 'מרכז התראות', keywords: 'פקודות מנהלים' },
  { section: 'settings', label: 'הגדרות', keywords: 'בוט תצורה' },
];

const SEARCH_HISTORY_KEY = 'nl_global_search_history';

const TASK_STATUS_HE: Record<string, string> = {
  open: 'פתוחה',
  in_progress: 'בטיפול',
  completed: 'הושלמה',
};

export function GlobalSearchModal({
  onClose,
  onOpenConversation,
  onOpenCustomers,
  onOpenLeads,
  onOpenArbox,
  onNavigate,
  onOpenLogs,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GlobalSearchResult | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const inputRef = useRef<HTMLInputElement | null>(null);

  const pushSearchHistory = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((x) => x !== clean)].slice(0, 5);
      try {
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResult(null);
      setError(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.globalSearch(trimmed);
        if (!cancelled) {
          setResult(res);
          pushSearchHistory(trimmed);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'שגיאה בחיפוש.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const matchedNavItems = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return QUICK_NAV_ITEMS;
    return QUICK_NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(trimmed) ||
        item.keywords.toLowerCase().includes(trimmed)
    );
  }, [query]);

  const tasksHits = result?.tasks ?? [];
  const activityHits = result?.activityLogs ?? [];

  const totalHits = result
    ? result.conversations.length +
      result.customers.length +
      result.leads.length +
      result.freezeRequests.length +
      tasksHits.length +
      activityHits.length
    : 0;

  return (
    <Modal title="חיפוש גלובלי וניווט מהיר" size="lg" onClose={onClose}>
      <div className="space-y-4">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="חפש שם, טלפון, משימה, יומן פעילות או מסך לניווט מהיר..."
            className="nl-input w-full pr-10 pl-10 py-2.5 text-sm"
          />
          {loading && (
            <Loader2 className="w-4 h-4 text-sky-400 animate-spin absolute left-3.5 top-1/2 -translate-y-1/2" />
          )}
        </div>

        {error && <p className="text-xs text-rose-300">{error}</p>}

        {onNavigate && matchedNavItems.length > 0 && (
          <div className="space-y-1.5 text-xs">
            <p className="font-semibold text-slate-400 flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 text-sky-400" />
              ניווט מהיר ({matchedNavItems.length})
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {matchedNavItems.map((item) => (
                <button
                  key={item.section}
                  type="button"
                  onClick={() => {
                    onNavigate(item.section);
                    onClose();
                  }}
                  className="px-3 py-2 rounded-xl border border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.06] text-slate-200 flex items-center justify-between gap-2 transition-colors text-right"
                >
                  <span className="font-medium truncate">{item.label}</span>
                  <ArrowUpLeft className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}

        {query.trim().length < 2 ? (
          <div className="space-y-2 py-2">
            {recentSearches.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs">
                <span className="text-slate-500">חיפושים אחרונים:</span>
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => setQuery(term)}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300"
                  >
                    {term}
                  </button>
                ))}
              </div>
            )}
            <p className="text-xs text-slate-400 text-center">
              הקלד לפחות 2 תווים לחיפוש בשיחות, לקוחות, לידים, משימות, הקפאות ויומני פעילות. (Ctrl/Cmd+K)
            </p>
          </div>
        ) : result && totalHits === 0 && matchedNavItems.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-6">
            לא נמצאו תוצאות עבור &quot;{result.query}&quot;.
          </p>
        ) : (
          result && (
            <div className="space-y-4 text-xs">
              {result.conversations.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-400 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-sky-400" />
                    שיחות ({result.conversations.length})
                  </p>
                  <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] overflow-hidden">
                    {result.conversations.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          onOpenConversation(c.id);
                          onClose();
                        }}
                        className="w-full text-right px-4 py-2.5 hover:bg-white/[0.04] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-100 truncate">{c.contactName}</p>
                          {c.lastMessageText && (
                            <p className="text-slate-400 truncate mt-0.5">{c.lastMessageText}</p>
                          )}
                        </div>
                        <span className="font-mono text-slate-400 tabular-nums shrink-0" dir="ltr">
                          {c.phone}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {result.customers.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-400 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-teal-400" />
                    לקוחות ({result.customers.length})
                  </p>
                  <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] overflow-hidden">
                    {result.customers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          onOpenCustomers();
                          onClose();
                        }}
                        className="w-full text-right px-4 py-2.5 hover:bg-white/[0.04] flex items-center justify-between gap-3"
                      >
                        <span className="font-semibold text-slate-100 truncate">{c.fullName}</span>
                        <span className="font-mono text-slate-400 tabular-nums shrink-0" dir="ltr">
                          {c.phone}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {result.leads.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-400 flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-violet-400" />
                    לידים ({result.leads.length})
                  </p>
                  <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] overflow-hidden">
                    {result.leads.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => {
                          onOpenLeads();
                          onClose();
                        }}
                        className="w-full text-right px-4 py-2.5 hover:bg-white/[0.04] flex items-center justify-between gap-3"
                      >
                        <span className="font-semibold text-slate-100 truncate">{l.fullName}</span>
                        <span className="font-mono text-slate-400 tabular-nums shrink-0" dir="ltr">
                          {l.phone}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {tasksHits.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-400 flex items-center gap-1.5">
                    <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                    משימות ({tasksHits.length})
                  </p>
                  <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] overflow-hidden">
                    {tasksHits.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          onNavigate?.('tasks');
                          onClose();
                        }}
                        className="w-full text-right px-4 py-2.5 hover:bg-white/[0.04] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-100 truncate block">{t.title}</span>
                          <span className="text-[11px] text-slate-400">
                            {TASK_STATUS_HE[t.status] ?? t.status}
                            {t.assignee ? ` · ${t.assignee}` : ''}
                          </span>
                        </div>
                        {t.dueDate && (
                          <span className="font-mono text-slate-400 tabular-nums shrink-0" dir="ltr">
                            {t.dueDate}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {result.freezeRequests.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-400 flex items-center gap-1.5">
                    <Snowflake className="w-3.5 h-3.5 text-sky-300" />
                    בקשות הקפאה/החזרה ({result.freezeRequests.length})
                  </p>
                  <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] overflow-hidden">
                    {result.freezeRequests.map((f) => (
                      <button
                        key={f.requestCode}
                        type="button"
                        onClick={() => {
                          onOpenArbox();
                          onClose();
                        }}
                        className="w-full text-right px-4 py-2.5 hover:bg-white/[0.04] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-100">
                            {f.actionType === 'freeze' ? 'הקפאה' : 'החזרה'} · {f.customerName || f.customerPhone}
                          </span>
                          <span className="block text-slate-400 font-mono text-[11px]">{f.requestCode} · {f.status}</span>
                        </div>
                        <span className="font-mono text-slate-400 tabular-nums shrink-0" dir="ltr">
                          {f.customerPhone}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activityHits.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-400 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-amber-300" />
                    יומן פעילות ({activityHits.length})
                  </p>
                  <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] overflow-hidden">
                    {activityHits.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          if (onOpenLogs) {
                            onOpenLogs();
                          } else {
                            onNavigate?.('monitoring');
                          }
                          onClose();
                        }}
                        className="w-full text-right px-4 py-2.5 hover:bg-white/[0.04] flex items-center justify-between gap-3"
                      >
                        <span className="font-semibold text-slate-100 truncate">{a.title}</span>
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                          {formatDateTime(a.createdAt)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )
        )}
      </div>
    </Modal>
  );
}

