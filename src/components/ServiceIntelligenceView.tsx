import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  CheckCircle2,
  Clock,
  Headphones,
  Lightbulb,
  Lock,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  UserCheck,
  Users,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { NavSection } from './Sidebar.tsx';
import { EmptyState, InlineBanner, KpiCard, PageHeader, SkeletonRows } from './ui.tsx';

type PeriodDays = 7 | 30 | 90 | 365;
type ServiceIntelData = Awaited<ReturnType<typeof api.getServiceIntelligence>>;

const PERIOD_OPTIONS: Array<{ days: PeriodDays; label: string }> = [
  { days: 7, label: '7 ימים' },
  { days: 30, label: '30 ימים' },
  { days: 90, label: '90 ימים' },
  { days: 365, label: 'שנה' },
];

const CATEGORY_LABELS: Record<string, string> = {
  all: 'כל הסוגים',
  complaint: 'תלונת שירות',
  service_issue: 'בעיית שירות',
  payment_issue: 'תשלום / חיוב',
  system_issue: 'תקלת מערכת',
  registration_issue: 'בעיית הרשמה',
  coach_or_class_feedback: 'משוב על מדריך/שיעור',
  compensation_request: 'בקשת פיצוי',
  cancellation_request: 'בקשת ביטול',
  freeze_request: 'הקפאה / חזרה',
  manager_request: 'בקשת מנהל',
  privacy_request: 'פרטיות / מחיקה',
  general: 'כללי',
  alert_delivery_failed: 'כשל בשליחת התראה',
};

const STATUS_LABELS: Record<string, string> = {
  all: 'כל הסטטוסים',
  new: 'חדש',
  in_progress: 'בטיפול',
  waiting_customer: 'ממתין ללקוח',
  waiting_manager: 'ממתין למנהל',
  resolved: 'נפתר (מאומת)',
  closed: 'סגור',
};

const URGENCY_META: Record<string, { label: string; badge: string }> = {
  critical: { label: 'מנהל / קריטי', badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  high: { label: 'דחוף', badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  medium: { label: 'חשוב', badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  low: { label: 'רגיל', badge: 'bg-slate-700/60 text-slate-300 border-white/10' },
};

const SUGGESTION_META: Record<
  'recurring' | 'sla' | 'integration' | 'privacy',
  { label: string; badge: string; icon: typeof Lightbulb }
> = {
  recurring: {
    label: 'בעיה חוזרת',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
    icon: AlertTriangle,
  },
  sla: {
    label: 'סגירת מעגל',
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/25',
    icon: Clock,
  },
  privacy: {
    label: 'פרטיות ואבטחה',
    badge: 'bg-violet-500/15 text-violet-300 border-violet-500/25',
    icon: Lock,
  },
  integration: {
    label: 'מגבלת אימות',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/25',
    icon: ShieldAlert,
  },
};

export function ServiceIntelligenceView({
  onNavigate,
}: {
  onNavigate?: (section: NavSection) => void;
}) {
  const [days, setDays] = useState<PeriodDays>(30);
  const [category, setCategory] = useState<string>('all');
  const [status, setStatus] = useState<string>('all');
  const [data, setData] = useState<ServiceIntelData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getServiceIntelligence({ days, category, status });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת נתוני השירות.');
    } finally {
      setLoading(false);
    }
  }, [days, category, status]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const maxRecurring = Math.max(1, ...(data?.topRecurringIssues.map((x) => x.count) ?? [0]));
  const maxHandoff = Math.max(1, ...(data?.commonHandoffReasons.map((x) => x.count) ?? [0]));

  return (
    <div className="space-y-5" dir="rtl">
      <PageHeader
        title="מרכז שירות לקוחות וטיפול בתקלות"
        description="מעקב מקצה לקצה אחר פניות פתוחות, סגירת מעגל מאומתת, בקשות פרטיות ותקלות חוזרות — ללא חשיפת טלפונים גולמיים."
        icon={Headphones}
        actions={
          <>
            <div className="inline-flex items-center gap-1 p-1 bg-[#0c1322] border border-white/[0.08] rounded-xl">
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.days}
                  type="button"
                  onClick={() => setDays(opt.days)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    days === opt.days
                      ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <select
              aria-label="סינון לפי סוג פנייה"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="nl-input text-xs py-1.5 px-2.5 w-auto"
            >
              {Object.entries(CATEGORY_LABELS)
                .filter(([k]) => k !== 'alert_delivery_failed')
                .map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
            </select>
            <select
              aria-label="סינון לפי סטטוס"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="nl-input text-xs py-1.5 px-2.5 w-auto"
            >
              {Object.entries(STATUS_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>רענן</span>
            </button>
          </>
        }
      />

      {data && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 min-w-[260px]">
            <InlineBanner type="info" text={data.dataHonestyNote} />
          </div>
          {onNavigate && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('conversations')}
                className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>שיחות</span>
                <ArrowUpLeft className="w-3 h-3 opacity-70" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('alerts')}
                className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>התראות</span>
                <ArrowUpLeft className="w-3 h-3 opacity-70" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('lifecycle')}
                className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Users className="w-3.5 h-3.5" />
                <span>מחזור לקוח</span>
                <ArrowUpLeft className="w-3 h-3 opacity-70" />
              </button>
            </div>
          )}
        </div>
      )}

      {data?.dbWarning && <InlineBanner type="warning" text={data.dbWarning} />}
      {error && <InlineBanner type="error" text={error} />}

      {loading && !data ? (
        <div className="nl-card">
          <SkeletonRows rows={6} />
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
            <KpiCard
              label="פניות פתוחות"
              value={data.summary.openTickets}
              sublabel={`${data.summary.waitingHandling} ממתינות לטיפול`}
              icon={Headphones}
              tone="blue"
            />
            <KpiCard
              label="דחופות / מנהל"
              value={data.summary.urgentTickets}
              sublabel={`${data.summary.escalatedToManager} ממתינות למנהל`}
              icon={ShieldAlert}
              tone="red"
            />
            <KpiCard
              label="לא נסגרו אחרי העברה"
              value={data.summary.unclosedEscalations}
              sublabel="דורשות סגירת מעגל"
              icon={UserCheck}
              tone="amber"
            />
            <KpiCard
              label="זמן המתנה ממוצע"
              value={
                data.summary.avgWaitHours === null
                  ? '—'
                  : `${data.summary.avgWaitHours} ש׳`
              }
              sublabel={`${data.summary.waitingCustomer} ממתינות ללקוח`}
              icon={Clock}
              tone="teal"
            />
            <KpiCard
              label="נפתרו באופן מאומת"
              value={data.summary.verifiedResolved}
              sublabel="עם אירוע resolved_at בלבד"
              icon={CheckCircle2}
              tone="emerald"
            />
            <KpiCard
              label="הקפאות ופרטיות פתוחות"
              value={data.summary.freezePending + data.summary.privacyOpen}
              sublabel={`${data.summary.freezePending} הקפאות | ${data.summary.privacyOpen} פרטיות`}
              icon={Snowflake}
              tone="violet"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-7 nl-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                    סיכומי פניות פתוחות למנהל (מזהה ממוסך)
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    תצוגה קצרה של פניות שטרם נסגרו באופן מאומת — ללא חשיפת מספרי טלפון.
                  </p>
                </div>
                <span className="text-[11px] font-medium px-2.5 py-1 rounded-lg bg-slate-800/80 border border-white/[0.08] text-slate-300 tabular-nums">
                  {data.summary.repeatCustomerCount} לקוחות עם פנייה חוזרת
                </span>
              </div>

              {data.ticketSummaries.length === 0 ? (
                <EmptyState
                  icon={ShieldCheck}
                  title="אין פניות פתוחות בטווח והסינון שנבחרו"
                  description="כאשר ייפתחו פניות שירות חדשות, הסיכום הקצר ורמת הדחיפות יופיעו כאן."
                />
              ) : (
                <div className="space-y-2.5">
                  {data.ticketSummaries.map((t) => {
                    const urg = URGENCY_META[t.urgency] ?? URGENCY_META.low;
                    return (
                      <div
                        key={t.ticketCode}
                        className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px] text-sky-300">{t.ticketCode}</span>
                            <span className="text-[11px] text-slate-400">{t.customerRef}</span>
                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${urg.badge}`}>
                              {urg.label}
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 border border-white/[0.06]">
                              {STATUS_LABELS[t.status] ?? t.status}
                            </span>
                          </div>
                          <p className="text-xs font-medium text-slate-100 truncate">
                            {t.subject || CATEGORY_LABELS[t.category] || t.category}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {CATEGORY_LABELS[t.category] ?? t.category} · המתנה: {t.waitHours} שעות ·{' '}
                            {t.hasVerifiedResolution ? 'סגירה מאומתת' : 'טרם נסגר באופן מאומת'}
                          </p>
                        </div>
                        {t.needsManager && (
                          <span className="text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/25 text-rose-300 shrink-0">
                            דורש מנהל
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="lg:col-span-5 space-y-4">
              <div className="nl-card p-5 space-y-4">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                    סוגי בעיות חוזרות
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    התפלגות פניות לפי קטגוריה בטווח הנבחר.
                  </p>
                </div>
                {data.topRecurringIssues.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">אין נתונים בטווח זה.</p>
                ) : (
                  <div className="space-y-2.5">
                    {data.topRecurringIssues.map((item) => {
                      const pct = Math.round((item.count / maxRecurring) * 100);
                      return (
                        <div key={item.key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-200 font-medium">
                              {CATEGORY_LABELS[item.key] ?? item.key}
                            </span>
                            <span className="font-bold text-sky-300 tabular-nums">{item.count}</span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-sky-500/80"
                              style={{ width: `${Math.max(6, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="nl-card p-5 space-y-4">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                    סיבות נפוצות להעברה לנציג
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    מקרים שהצריכו התערבות אנושית או סגירת מעגל.
                  </p>
                </div>
                {data.commonHandoffReasons.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">אין העברות חריגות בטווח זה.</p>
                ) : (
                  <div className="space-y-2.5">
                    {data.commonHandoffReasons.map((item) => {
                      const pct = Math.round((item.count / maxHandoff) * 100);
                      return (
                        <div key={item.key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-200 font-medium">
                              {CATEGORY_LABELS[item.key] ?? item.key}
                            </span>
                            <span className="font-bold text-amber-300 tabular-nums">{item.count}</span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-amber-500/80"
                              style={{ width: `${Math.max(6, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>

          <section className="nl-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500/12 border border-amber-500/25 text-amber-300 flex items-center justify-center shrink-0">
                  <Lightbulb className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                    המלצות לשיפור שירות (קריאה בלבד)
                  </h3>
                  <p className="text-xs text-slate-400">
                    אין שינוי אוטומטי של מדיניות, נהלים או נתוני לקוחות.
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-medium px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/25 text-emerald-300">
                ללא שינוי אוטומטי
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {data.suggestions.map((sug) => {
                const meta = SUGGESTION_META[sug.kind];
                const SugIcon = meta.icon;
                return (
                  <div
                    key={sug.id}
                    className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-xs sm:text-sm font-bold text-slate-100 flex items-center gap-2">
                        <SugIcon className="w-4 h-4 text-slate-300 shrink-0" />
                        {sug.title}
                      </span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border shrink-0 ${meta.badge}`}>
                        {meta.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">{sug.detail}</p>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
