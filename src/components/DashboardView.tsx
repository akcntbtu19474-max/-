import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpLeft,
  Bell,
  Bot,
  CalendarCheck,
  CheckCircle2,
  CheckSquare,
  Cpu,
  Hand,
  Inbox,
  Link2,
  MessageSquare,
  Power,
  QrCode,
  Send,
  Snowflake,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import type { AnalyticsSummary, DashboardSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  formatDateTime,
  getCategoryLabel,
  getWhatsAppStatusLabel,
} from '../lib/formatters.ts';
import {
  DailyMessagesChart,
  HourlyActivityChart,
  NewConversationsChart,
  ResponseSourceBreakdownChart,
  TaskProgressBar,
  TopicsBreakdownChart,
  WeeklyActivityChart,
} from './Charts.tsx';
import { LiveUptimeDisplay } from './LiveUptimeTimer.tsx';
import type { NavSection } from './Sidebar.tsx';
import {
  EmptyState,
  ErrorState,
  InitialsAvatar,
  KpiCard,
  SegmentedTabs,
} from './ui.tsx';

type TimeRangeKey = 'today' | 'week' | 'month' | 'last30';

const RANGE_OPTIONS: Array<{ id: TimeRangeKey; label: string }> = [
  { id: 'today', label: 'היום' },
  { id: 'week', label: 'השבוע' },
  { id: 'month', label: 'החודש' },
  { id: 'last30', label: '30 הימים האחרונים' },
];

function computeDateRange(key: TimeRangeKey): { fromDate: string; toDate: string } {
  const now = new Date();
  const toDate = now.toISOString().slice(0, 10);
  const from = new Date(now);
  if (key === 'today') return { fromDate: toDate, toDate };
  if (key === 'week') {
    from.setDate(now.getDate() - 6);
    return { fromDate: from.toISOString().slice(0, 10), toDate };
  }
  if (key === 'month') {
    from.setDate(1);
    return { fromDate: from.toISOString().slice(0, 10), toDate };
  }
  from.setDate(now.getDate() - 29);
  return { fromDate: from.toISOString().slice(0, 10), toDate };
}

function getIsraelGreeting(date: Date): string {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jerusalem',
  }).format(date);
  const hour = Number(hourStr);
  if (hour >= 5 && hour < 12) return 'בוקר טוב';
  if (hour >= 12 && hour < 17) return 'צהריים טובים';
  if (hour >= 17 && hour < 21) return 'ערב טוב';
  return 'לילה טוב';
}

function formatIsraelClock(date: Date): string {
  const datePart = new Intl.DateTimeFormat('he-IL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Asia/Jerusalem',
  }).format(date);
  const timePart = new Intl.DateTimeFormat('he-IL', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jerusalem',
  }).format(date);
  return `${datePart} · ${timePart}`;
}

function getArboxLabel(status?: string): string {
  if (status === 'connected') return 'מחובר';
  if (status === 'pending_setup') return 'ממתין להגדרה';
  if (status === 'auth_error') return 'שגיאת אימות';
  if (status === 'rate_limited') return 'הגבלת קצב זמנית';
  if (status === 'server_error') return 'שגיאת שרת';
  return 'מנותק';
}

interface DashboardViewProps {
  summary: DashboardSummary | null;
  loading: boolean;
  error: string | null;
  togglingBot: boolean;
  waitingHumanCount?: number;
  failedAlertsCount?: number;
  onToggleBot: (nextActive: boolean) => void;
  onNavigate: (
    section: NavSection | 'whatsapp' | 'blocked' | 'logs',
    conversationId?: string
  ) => void;
}

export function DashboardView({
  summary,
  loading,
  error,
  togglingBot,
  waitingHumanCount = 0,
  failedAlertsCount = 0,
  onToggleBot,
  onNavigate,
}: DashboardViewProps) {
  const [rangeKey, setRangeKey] = useState<TimeRangeKey>('last30');
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(true);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const fetchAnalytics = useCallback(async (key: TimeRangeKey) => {
    setLoadingAnalytics(true);
    setAnalyticsError(null);
    try {
      const range = computeDateRange(key);
      const data = await api.getAnalytics(range);
      setAnalytics(data);
    } catch (err) {
      setAnalyticsError(err instanceof Error ? err.message : 'שגיאה בטעינת נתוני גרפים.');
    } finally {
      setLoadingAnalytics(false);
    }
  }, []);

  useEffect(() => {
    void fetchAnalytics(rangeKey);
  }, [rangeKey, fetchAnalytics]);

  if (loading && !summary) {
    return (
      <div className="space-y-6">
        <div className="h-36 rounded-2xl nl-skeleton" />
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl nl-skeleton" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-72 rounded-xl nl-skeleton" />
          <div className="lg:col-span-5 h-72 rounded-xl nl-skeleton" />
        </div>
      </div>
    );
  }

  if (error && !summary) {
    return (
      <ErrorState
        title="לא ניתן לטעון את נתוני לוח הבקרה"
        description={error}
      />
    );
  }

  if (!summary) return null;

  const waConnected = summary.whatsapp.status === 'connected';
  const ext = summary.extendedStats;
  const totalAttention =
    waitingHumanCount +
    failedAlertsCount +
    (ext?.overdueTasksCount ?? 0) +
    (ext?.pendingFreezeCount ?? 0) +
    (ext?.pendingUnfreezeCount ?? 0) +
    (ext?.arboxStatus === 'auth_error' || ext?.arboxStatus === 'server_error' ? 1 : 0) +
    (waConnected ? 0 : 1);

  return (
    <div className="space-y-6 nl-fade-up">
      {/* Executive Dark Hero */}
      <section className="nl-obsidian-mesh rounded-2xl p-5 sm:p-7 text-slate-100 border border-white/[0.1]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 min-w-0">
            <p className="text-xs font-mono text-sky-300/90 tabular-nums">
              {formatIsraelClock(now)}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              {getIsraelGreeting(now)}, צוות No Limits
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 pt-0.5">
              <span className={summary.botActive ? 'text-emerald-300 font-semibold' : 'text-slate-400'}>
                בוט: {summary.botActive ? 'פעיל ועונה אוטומטית' : 'מושהה'}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <span className={waConnected && summary.whatsapp.isSocketOpen ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-medium'}>
                  WhatsApp: {getWhatsAppStatusLabel(summary.whatsapp.status)}
                </span>
                {waConnected && summary.whatsapp.isSocketOpen && summary.whatsapp.connectedSinceAt && (
                  <LiveUptimeDisplay
                    startIso={summary.whatsapp.connectedSinceAt}
                    isActive={true}
                    variant="inline"
                    tone="emerald"
                  />
                )}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className={summary.geminiConfigured ? 'text-sky-200' : 'text-amber-300'}>
                Gemini: {summary.geminiConfigured ? 'מוגדר וזמין' : 'חסר מפתח'}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span
                className={
                  ext?.arboxStatus === 'connected'
                    ? 'text-teal-300 font-medium'
                    : 'text-slate-400'
                }
              >
                Arbox: {getArboxLabel(ext?.arboxStatus)}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5 text-slate-400">
                <span>שרת:</span>
                <LiveUptimeDisplay
                  startIso={summary.whatsapp.serverStartedAt}
                  isActive={Boolean(summary.whatsapp.serverStartedAt)}
                  inactiveLabel="לא ידוע"
                  variant="inline"
                  tone="sky"
                />
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={togglingBot}
              onClick={() => onToggleBot(!summary.botActive)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap disabled:opacity-50 ${
                summary.botActive
                  ? 'bg-white/[0.08] text-white hover:bg-white/[0.15] border border-white/[0.14]'
                  : 'bg-teal-400 text-slate-950 hover:bg-teal-300'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>{summary.botActive ? 'השהה בוט' : 'הפעל בוט'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('whatsapp')}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-sky-400 text-slate-950 hover:bg-sky-300 transition-colors whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>{waConnected ? 'מרכז WhatsApp' : 'חבר WhatsApp'}</span>
            </button>
          </div>
        </div>

        {/* Real quick-navigation shortcuts */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <button type="button" onClick={() => onNavigate('conversations')} className="nl-btn-secondary">
            <MessageSquare className="w-3.5 h-3.5 text-sky-300" />
            <span>שיחות</span>
          </button>
          <button type="button" onClick={() => onNavigate('alerts')} className="nl-btn-secondary">
            <Bell className="w-3.5 h-3.5 text-amber-300" />
            <span>התראות</span>
          </button>
          <button type="button" onClick={() => onNavigate('leads')} className="nl-btn-secondary">
            <UserPlus className="w-3.5 h-3.5 text-violet-300" />
            <span>לידים</span>
          </button>
          <button type="button" onClick={() => onNavigate('service_intelligence')} className="nl-btn-secondary">
            <Hand className="w-3.5 h-3.5 text-teal-300" />
            <span>שירות ותקלות</span>
          </button>
          <button type="button" onClick={() => onNavigate('settings')} className="nl-btn-ghost">
            <span>הגדרות בוט</span>
            <ArrowUpLeft className="w-3 h-3 opacity-70" />
          </button>
        </div>

        {totalAttention > 0 && (
          <div className="mt-5 pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" />
              <span>
                {[
                  !waConnected ? 'חיבור WhatsApp אינו פעיל כרגע' : null,
                  waitingHumanCount > 0 ? `${waitingHumanCount} שיחות ממתינות לנציג אנושי` : null,
                  failedAlertsCount > 0 ? `${failedAlertsCount} התראות מנהל שנכשלו בשליחה` : null,
                  (ext?.overdueTasksCount ?? 0) > 0 ? `${ext!.overdueTasksCount} משימות באיחור` : null,
                  (ext?.pendingFreezeCount ?? 0) > 0 ? `${ext!.pendingFreezeCount} בקשות הקפאה ממתינות` : null,
                  (ext?.pendingUnfreezeCount ?? 0) > 0 ? `${ext!.pendingUnfreezeCount} בקשות החזרה ממתינות` : null,
                  ext?.arboxStatus === 'auth_error' || ext?.arboxStatus === 'server_error'
                    ? 'שגיאת חיבור מול Arbox'
                    : ext?.arboxStatus === 'connected' && ext?.arboxIsDataFresh === false
                      ? 'נתוני סנכרון Arbox אינם עדכניים'
                      : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="text-sky-300 hover:text-white font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap"
            >
              <span>למרכז ההתראות</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* Primary Real DB KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
        <KpiCard
          label="שיחות פעילות"
          value={summary.metrics.activeConversations}
          sublabel={`${summary.metrics.manualTakeoverCount} בטיפול אנושי`}
          icon={Users}
          tone="blue"
          onClick={() => onNavigate('conversations')}
        />
        <KpiCard
          label="לידים פתוחים"
          value={ext ? ext.openLeadsCount : '—'}
          sublabel={ext ? `${ext.newLeadsCount} לידים חדשים` : undefined}
          icon={UserPlus}
          tone="violet"
          onClick={() => onNavigate('leads')}
        />
        <KpiCard
          label="לקוחות קיימים"
          value={ext ? ext.existingCustomersCount : '—'}
          sublabel={ext ? `${ext.customersContactedCount} פנו לסטודיו` : undefined}
          icon={UserCheck}
          tone="teal"
          onClick={() => onNavigate('customers')}
        />
        <KpiCard
          label="אימוני ניסיון שנקבעו"
          value={ext ? ext.trialsBookedCount : '—'}
          sublabel="רשומות במערכת"
          icon={CalendarCheck}
          tone="emerald"
          onClick={() => onNavigate('trials')}
        />
        <KpiCard
          label="ממתינים לנציג"
          value={waitingHumanCount}
          sublabel={failedAlertsCount > 0 ? `${failedAlertsCount} כשלי התראה` : 'ללא כשלי התראה'}
          icon={Hand}
          tone={waitingHumanCount > 0 ? 'amber' : 'default'}
          onClick={() => onNavigate('alerts')}
        />
        <KpiCard
          label="בקשות הקפאה / החזרה"
          value={ext ? ext.pendingFreezeCount + ext.pendingUnfreezeCount : 0}
          sublabel={
            ext
              ? `הקפאה ${ext.pendingFreezeCount} · החזרה ${ext.pendingUnfreezeCount}`
              : 'דורשות אישור מנהל'
          }
          icon={Snowflake}
          tone={(ext?.pendingFreezeCount ?? 0) + (ext?.pendingUnfreezeCount ?? 0) > 0 ? 'amber' : 'default'}
          onClick={() => onNavigate('arbox')}
        />
      </section>

      {/* Secondary Real Operations Strip (compact tier for visual hierarchy) */}
      <section className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-3">
        <KpiCard
          size="sm"
          label="מתעניינים / הרשמות"
          value={ext ? `${ext.interestedCount ?? 0} / ${ext.completedRegistrationsCount ?? 0}` : '—'}
          sublabel="לידים פעילים / הצטרפו"
          icon={UserPlus}
          tone="emerald"
          onClick={() => onNavigate('leads')}
        />
        <KpiCard
          size="sm"
          label="משימות פתוחות"
          value={ext ? (ext.openTasksCount ?? 0) : '—'}
          sublabel={
            ext && (ext.overdueTasksCount ?? 0) > 0
              ? `${ext.overdueTasksCount} באיחור`
              : 'ללא משימות באיחור'
          }
          icon={CheckSquare}
          tone={(ext?.overdueTasksCount ?? 0) > 0 ? 'amber' : 'default'}
          onClick={() => onNavigate('tasks')}
        />
        <KpiCard
          size="sm"
          label="הודעות שהתקבלו"
          value={summary.metrics.receivedMessages}
          sublabel={analytics ? `${analytics.kpis.inboundMessages} בטווח שנבחר` : undefined}
          icon={Inbox}
        />
        <KpiCard
          size="sm"
          label="הודעות שנשלחו / נכשלו"
          value={ext ? `${ext.sentMessagesCount}` : summary.metrics.sentMessages}
          sublabel={ext ? `${ext.failedMessagesCount} כשלי שליחה` : undefined}
          icon={Send}
          tone={(ext?.failedMessagesCount ?? 0) > 0 ? 'red' : 'default'}
        />
        <KpiCard
          size="sm"
          label="לקוחות פעילים (Arbox)"
          value={ext?.activeMembershipsCount !== null && ext?.activeMembershipsCount !== undefined ? ext.activeMembershipsCount : 'לא מאומת'}
          sublabel={
            ext?.activeMembershipsCount !== null && ext?.activeMembershipsCount !== undefined
              ? 'מאומת מ-Arbox'
              : ext?.arboxLastSyncAt
                ? ext.arboxIsDataFresh === false
                  ? 'סנכרון ישן · אין ספירה כללית מאומתת'
                  : 'אין נתיב ספירה כללית מאומת'
                : 'דורש סנכרון Arbox'
          }
          icon={Link2}
          tone={ext?.arboxStatus === 'auth_error' || ext?.arboxStatus === 'server_error' ? 'red' : 'default'}
          onClick={() => onNavigate('arbox')}
        />
        <KpiCard
          size="sm"
          label="זיכרון שרת / טופלו בבוט"
          value={ext ? `${ext.memoryHeapUsedMb} MB` : '—'}
          sublabel={
            analytics
              ? `${analytics.kpis.botManagedConversations} שיחות טופלו ע״י בוט`
              : `${summary.metrics.blockedNumbersCount} חסומים לבוט`
          }
          icon={Cpu}
          onClick={() => onNavigate('monitoring')}
        />
      </section>

      {/* Today vs Week vs Month Real Comparison */}
      {ext?.periodComparison && (
        <section className="nl-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-slate-100">
              השוואת תקופות: היום · שבוע · חודש
            </h3>
            <span className="text-[11px] text-slate-400 font-mono tabular-nums">
              זמן ישראל · נתוני אמת מה-DB
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right min-w-[540px]">
              <thead className="bg-white/[0.02] text-slate-400 border-b border-white/[0.06]">
                <tr>
                  <th className="px-5 py-2.5 font-semibold">תקופה</th>
                  <th className="px-4 py-2.5 font-semibold">לידים חדשים</th>
                  <th className="px-4 py-2.5 font-semibold">הרשמות שהושלמו</th>
                  <th className="px-4 py-2.5 font-semibold">אימוני ניסיון</th>
                  <th className="px-4 py-2.5 font-semibold">שיחות חדשות</th>
                  <th className="px-4 py-2.5 font-semibold">הודעות נכנסות / יוצאות</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] font-mono tabular-nums">
                {([ext.periodComparison.today, ext.periodComparison.week, ext.periodComparison.month] as const).map((bucket) => (
                  <tr key={bucket.label} className="hover:bg-white/[0.02] transition-colors">
                    <td className="px-5 py-3 font-sans font-semibold text-slate-100">
                      {bucket.label}
                      <span className="block font-mono text-[10px] font-normal text-slate-500 mt-0.5">
                        {bucket.fromDate === bucket.toDate ? bucket.toDate : `${bucket.fromDate} – ${bucket.toDate}`}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-violet-300 font-semibold">{bucket.newLeads}</td>
                    <td className="px-4 py-3 text-emerald-300 font-semibold">{bucket.conversions}</td>
                    <td className="px-4 py-3 text-teal-300">{bucket.trials}</td>
                    <td className="px-4 py-3 text-sky-300">{bucket.newConversations}</td>
                    <td className="px-4 py-3 text-slate-200">
                      {bucket.inboundMessages} / {bucket.outboundMessages}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Date range selector + Charts */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-slate-100">
              ביצועים ומגמות בזמן אמת
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              כל הגרפים מבוססים על נתוני אמת מתוך מסד הנתונים של הסטודיו.
            </p>
          </div>
          <SegmentedTabs
            ariaLabel="בחירת טווח זמנים לנתוני גרפים"
            items={RANGE_OPTIONS}
            value={rangeKey}
            onChange={setRangeKey}
          />
        </div>

        {analyticsError && (
          <ErrorState
            title="שגיאה בטעינת נתוני הגרפים"
            description={analyticsError}
            retrying={loadingAnalytics}
            onRetry={() => void fetchAnalytics(rangeKey)}
          />
        )}

        {loadingAnalytics && !analytics ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 h-72 rounded-xl nl-skeleton" />
            <div className="lg:col-span-5 h-72 rounded-xl nl-skeleton" />
          </div>
        ) : (
          analytics && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 nl-card p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display text-sm font-bold text-slate-100">
                      הודעות נכנסות ויוצאות לפי יום
                    </h4>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {analytics.kpis.botReplies} בוט · {analytics.kpis.manualReplies} ידני
                    </span>
                  </div>
                  <DailyMessagesChart data={analytics.dailySeries} />
                </div>

                <div className="lg:col-span-5 nl-card p-5 space-y-3">
                  <h4 className="font-display text-sm font-bold text-slate-100">
                    שיחות חדשות לאורך זמן
                  </h4>
                  <NewConversationsChart data={analytics.dailySeries} />
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="nl-card p-5 space-y-3">
                  <h4 className="font-display text-sm font-bold text-slate-100">
                    פעילות לפי שעות היום
                  </h4>
                  <HourlyActivityChart data={analytics.peakHours} />
                </div>

                <div className="nl-card p-5 space-y-3">
                  <h4 className="font-display text-sm font-bold text-slate-100">
                    נושאים נפוצים בשיחות
                  </h4>
                  <TopicsBreakdownChart data={analytics.topTopics} />
                </div>

                <div className="nl-card p-5 space-y-3 min-w-0">
                  <h4 className="font-display text-sm font-bold text-slate-100">
                    פעילות לפי ימים
                  </h4>
                  <WeeklyActivityChart data={analytics.peakDays} />
                </div>
              </div>

              {(analytics.responseBreakdown || analytics.taskProgress) && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {analytics.responseBreakdown && (
                    <div className={`${analytics.taskProgress ? 'lg:col-span-6' : 'lg:col-span-12'} nl-card p-5 space-y-3 min-w-0`}>
                      <h4 className="font-display text-sm font-bold text-slate-100">
                        התפלגות מקור מענה (אמת מהלוגים)
                      </h4>
                      <ResponseSourceBreakdownChart items={analytics.responseBreakdown} />
                    </div>
                  )}
                  {analytics.taskProgress && (
                    <div className={`${analytics.responseBreakdown ? 'lg:col-span-6' : 'lg:col-span-12'} nl-card p-5 space-y-3 min-w-0`}>
                      <h4 className="font-display text-sm font-bold text-slate-100">
                        התקדמות משימות צוות
                      </h4>
                      <TaskProgressBar progress={analytics.taskProgress} />
                    </div>
                  )}
                </div>
              )}
            </>
          )
        )}
      </section>

      {/* Live operational status strip */}
      <section className="nl-card px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
        <div className="flex flex-wrap items-center gap-2.5">
          {summary.geminiConfigured ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          )}
          <span className="font-semibold text-slate-200">
            {summary.botName || 'No Limits Bot'}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span>
            חסומים לבוט:{' '}
            <button
              type="button"
              onClick={() => onNavigate('blocked')}
              className="font-mono font-semibold text-sky-300 hover:underline tabular-nums"
            >
              {summary.metrics.blockedNumbersCount}
            </button>
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span>
            שגיאות: <strong className="font-mono tabular-nums text-slate-100">{summary.metrics.errorCount}</strong>
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span>
            שגיאות Arbox: <strong className="font-mono tabular-nums text-slate-100">{ext?.arboxErrorCount ?? 0}</strong>
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span>
            ניתוקים (24 ש׳): <strong className="font-mono tabular-nums text-slate-100">{summary.whatsapp.disconnectsLast24h}</strong>
          </span>
        </div>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => onNavigate('insights')}
            className="inline-flex items-center gap-1 font-semibold text-violet-300 hover:text-violet-200 hover:underline"
          >
            <Bot className="w-3.5 h-3.5" />
            <span>תובנות AI</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('monitoring')}
            className="inline-flex items-center gap-1 font-semibold text-sky-300 hover:text-sky-200 hover:underline"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>מרכז ניטור</span>
          </button>
        </div>
      </section>

      {/* Bottom feed: Recent conversations & activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-7 nl-card overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
            <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
              שיחות אחרונות
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('conversations')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-sky-200 hover:underline whitespace-nowrap shrink-0"
            >
              <span>לכל השיחות</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          {summary.recentConversations.length === 0 ? (
            <EmptyState
              icon={MessageSquare}
              title="עדיין לא התקבלו שיחות"
              description="ברגע שתחבר את WhatsApp ותתקבל הודעה ממתאמן, השיחה תופיע כאן בזמן אמת."
              action={
                !waConnected ? (
                  <button
                    type="button"
                    onClick={() => onNavigate('whatsapp')}
                    className="px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 rounded-lg hover:bg-sky-300 transition-colors"
                  >
                    עבור לחיבור WhatsApp
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {summary.recentConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onNavigate('conversations', conv.id)}
                  className="w-full text-right px-5 py-3.5 hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <InitialsAvatar name={conv.contactName} seed={conv.phone} />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                        <span className="font-semibold text-slate-100 truncate">
                          {conv.contactName}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span
                          className={`text-[11px] font-semibold ${
                            conv.isBlocked
                              ? 'text-rose-300'
                              : conv.waitingForHuman || conv.manualTakeover
                                ? 'text-amber-300'
                                : 'text-teal-300'
                          }`}
                        >
                          {conv.isBlocked
                            ? 'חסום לבוט'
                            : conv.waitingForHuman
                              ? 'ממתין לנציג'
                              : conv.manualTakeover
                                ? 'טיפול אנושי'
                                : 'בוט פעיל'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 truncate">
                        {conv.lastMessageText || 'ללא תוכן טקסט'}
                      </p>
                    </div>
                  </div>
                  <div className="text-left shrink-0 space-y-0.5">
                    <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {formatDateTime(conv.lastMessageAt)}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {conv.messageCount} הודעות
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 nl-card overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
            <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
              יומן פעילות אחרון
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-sky-200 hover:underline whitespace-nowrap shrink-0"
            >
              <span>היסטוריה מלאה</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          {summary.recentLogs.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="אין תיעוד פעילות עדיין"
              description="אירועי מערכת, הודעות ושגיאות יופיעו כאן אוטומטית."
            />
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {summary.recentLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`font-semibold ${
                        log.level === 'error'
                          ? 'text-rose-300'
                          : log.level === 'warning'
                            ? 'text-amber-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {getCategoryLabel(log.category)}
                    </span>
                    <span className="font-mono text-slate-500 tabular-nums">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-200 leading-snug">{log.title}</p>
                  {log.details && (
                    <p className="text-xs text-slate-400 truncate">{log.details}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
