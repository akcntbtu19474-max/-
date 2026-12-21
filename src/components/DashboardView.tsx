import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  Bell,
  Bot,
  CheckCircle2,
  Hand,
  Inbox,
  MessageSquare,
  Power,
  QrCode,
  Send,
  UserPlus,
  Users,
} from 'lucide-react';
import type { AnalyticsSummary, DashboardSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  formatDateTime,
  formatUptime,
  getCategoryLabel,
  getWhatsAppStatusLabel,
} from '../lib/formatters.ts';
import {
  DailyMessagesChart,
  HourlyActivityChart,
  NewConversationsChart,
  TopicsBreakdownChart,
  WeeklyActivityChart,
} from './Charts.tsx';
import type { NavSection } from './Sidebar.tsx';
import { EmptyState, InitialsAvatar, InlineBanner, KpiCard } from './ui.tsx';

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
  if (key === 'today') {
    return { fromDate: toDate, toDate };
  }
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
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
      <InlineBanner
        type="error"
        text={`לא ניתן לטעון את נתוני לוח הבקרה: ${error}`}
      />
    );
  }

  if (!summary) return null;

  const waConnected = summary.whatsapp.status === 'connected';
  const totalAttention =
    waitingHumanCount +
    failedAlertsCount +
    (waConnected ? 0 : 1);

  return (
    <div className="space-y-6 nl-fade-up">
      {/* Executive hero header */}
      <section className="nl-obsidian-mesh rounded-2xl p-5 sm:p-7 text-white border border-white/10 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 min-w-0">
            <p className="text-xs font-mono text-teal-300/90 tabular-nums">
              {formatIsraelClock(now)}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
              {getIsraelGreeting(now)}, צוות No Limits
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 pt-0.5">
              <span className={summary.botActive ? 'text-emerald-300 font-semibold' : 'text-slate-300'}>
                בוט: {summary.botActive ? 'פעיל ועונה אוטומטית' : 'מושהה'}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className={waConnected ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-medium'}>
                WhatsApp: {getWhatsAppStatusLabel(summary.whatsapp.status)}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className={summary.geminiConfigured ? 'text-slate-200' : 'text-amber-300'}>
                Gemini: {summary.geminiConfigured ? 'מוגדר וזמין' : 'חסר מפתח'}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-400">
                זמן פעילות: {formatUptime(summary.whatsapp.uptimeSeconds)}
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
                  ? 'bg-white/10 text-white hover:bg-white/20 border border-white/15'
                  : 'bg-teal-500 text-obsidian hover:bg-teal-400'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>{summary.botActive ? 'השהה בוט' : 'הפעל בוט'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('whatsapp')}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-white text-obsidian hover:bg-slate-100 transition-colors whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>{waConnected ? 'מרכז WhatsApp' : 'חבר WhatsApp'}</span>
            </button>
          </div>
        </div>

        {/* Important live alerts bar inside hero only when real alerts exist */}
        {totalAttention > 0 && (
          <div className="mt-5 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" />
              <span>
                {!waConnected && 'חיבור WhatsApp אינו פעיל כרגע'}
                {!waConnected && (waitingHumanCount > 0 || failedAlertsCount > 0) && ' · '}
                {waitingHumanCount > 0 && `${waitingHumanCount} שיחות ממתינות לנציג אנושי`}
                {waitingHumanCount > 0 && failedAlertsCount > 0 && ' · '}
                {failedAlertsCount > 0 && `${failedAlertsCount} התראות מנהל שנכשלו בשליחה`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="text-teal-300 hover:text-white font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap"
            >
              <span>למרכז ההתראות</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* Primary KPI Strip (100% real DB metrics) */}
      <section className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
        <KpiCard
          label="שיחות פעילות (כולל)"
          value={summary.metrics.activeConversations}
          sublabel={`${summary.metrics.manualTakeoverCount} בטיפול אנושי`}
          icon={Users}
          tone="teal"
          onClick={() => onNavigate('conversations')}
        />
        <KpiCard
          label="הודעות שהתקבלו"
          value={summary.metrics.receivedMessages}
          sublabel={analytics ? `${analytics.kpis.inboundMessages} בטווח שנבחר` : undefined}
          icon={Inbox}
        />
        <KpiCard
          label="הודעות שנשלחו"
          value={summary.metrics.sentMessages}
          sublabel={analytics ? `${analytics.kpis.outboundMessages} בטווח שנבחר` : undefined}
          icon={Send}
        />
        <KpiCard
          label="ממתינות לנציג אנושי"
          value={waitingHumanCount}
          sublabel={failedAlertsCount > 0 ? `${failedAlertsCount} כשלים בהתראות` : 'ללא כשלי שליחה'}
          icon={Hand}
          tone={waitingHumanCount > 0 ? 'amber' : 'default'}
          onClick={() => onNavigate('alerts')}
        />
        <KpiCard
          label="לקוחות חדשים בטווח"
          value={analytics ? analytics.kpis.newCustomers : '—'}
          sublabel={analytics ? `${analytics.kpis.newLeads} לידים חדשים` : undefined}
          icon={UserPlus}
          tone="emerald"
          onClick={() => onNavigate('customers')}
        />
        <KpiCard
          label="טופלו ע״י הבוט"
          value={analytics ? analytics.kpis.botManagedConversations : '—'}
          sublabel={
            analytics
              ? `${analytics.kpis.handoffConversations} הועברו לנציג`
              : `${summary.metrics.blockedNumbersCount} חסומים לבוט`
          }
          icon={Bot}
        />
      </section>

      {/* Date range selector + Charts header */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">
              ביצועים ומגמות בזמן אמת
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              כל הגרפים מבוססים על נתוני אמת מתוך מסד הנתונים של הסטודיו.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200/80 rounded-xl">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRangeKey(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  rangeKey === opt.id
                    ? 'bg-obsidian text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {analyticsError && <InlineBanner type="error" text={analyticsError} />}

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
                    <h4 className="font-display text-sm font-bold text-slate-900">
                      הודעות נכנסות ויוצאות לפי יום
                    </h4>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {analytics.kpis.botReplies} בוט · {analytics.kpis.manualReplies} ידני
                    </span>
                  </div>
                  <DailyMessagesChart data={analytics.dailySeries} />
                </div>

                <div className="lg:col-span-5 nl-card p-5 space-y-3">
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    שיחות חדשות לאורך זמן
                  </h4>
                  <NewConversationsChart data={analytics.dailySeries} />
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="nl-card p-5 space-y-3">
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    פעילות לפי שעות היום
                  </h4>
                  <HourlyActivityChart data={analytics.peakHours} />
                </div>

                <div className="nl-card p-5 space-y-3">
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    נושאים נפוצים בשיחות
                  </h4>
                  <TopicsBreakdownChart data={analytics.topTopics} />
                </div>

                <div className="nl-card p-5 space-y-3">
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    פעילות הבוט לפי ימים
                  </h4>
                  <WeeklyActivityChart data={analytics.peakDays} />
                </div>
              </div>
            </>
          )
        )}
      </section>

      {/* Live operational status strip */}
      <section className="nl-card px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex items-center gap-2.5">
          {summary.geminiConfigured ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          )}
          <span className="font-medium text-slate-800">
            {summary.botName || 'No Limits Bot'}
          </span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span>
            חסומים לבוט:{' '}
            <button
              type="button"
              onClick={() => onNavigate('blocked')}
              className="font-mono font-semibold text-teal-700 hover:underline tabular-nums"
            >
              {summary.metrics.blockedNumbersCount}
            </button>
          </span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span>
            שגיאות: <strong className="font-mono tabular-nums text-slate-900">{summary.metrics.errorCount}</strong>
          </span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span>
            ניתוקים (24 ש׳): <strong className="font-mono tabular-nums text-slate-900">{summary.whatsapp.disconnectsLast24h}</strong>
          </span>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('analytics')}
          className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-800 hover:underline"
        >
          <span>לדוחות אנליטיקה מלאים</span>
          <ArrowUpLeft className="w-3.5 h-3.5" />
        </button>
      </section>

      {/* Bottom feed: Recent conversations & activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-7 nl-card overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-4">
            <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
              שיחות אחרונות
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('conversations')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline whitespace-nowrap shrink-0"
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
                    className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
                  >
                    עבור לחיבור WhatsApp
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {summary.recentConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onNavigate('conversations', conv.id)}
                  className="w-full text-right px-5 py-3.5 hover:bg-slate-50/90 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <InitialsAvatar name={conv.contactName} seed={conv.phone} />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                        <span className="font-semibold text-slate-900 truncate">
                          {conv.contactName}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span
                          className={`text-[11px] font-semibold ${
                            conv.isBlocked
                              ? 'text-red-700'
                              : conv.waitingForHuman
                                ? 'text-amber-700'
                                : conv.manualTakeover
                                  ? 'text-amber-700'
                                  : 'text-teal-700'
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
                      <p className="text-xs text-slate-500 truncate">
                        {conv.lastMessageText || 'ללא תוכן טקסט'}
                      </p>
                    </div>
                  </div>
                  <div className="text-left shrink-0 space-y-0.5">
                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {formatDateTime(conv.lastMessageAt)}
                    </p>
                    <p className="text-[11px] text-slate-400 tabular-nums">
                      {conv.messageCount} הודעות
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 nl-card overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-4">
            <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
              יומן פעילות אחרון
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline whitespace-nowrap shrink-0"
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
            <div className="divide-y divide-slate-100">
              {summary.recentLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`font-semibold ${
                        log.level === 'error'
                          ? 'text-red-600'
                          : log.level === 'warning'
                            ? 'text-amber-700'
                            : 'text-slate-600'
                      }`}
                    >
                      {getCategoryLabel(log.category)}
                    </span>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 leading-snug">{log.title}</p>
                  {log.details && (
                    <p className="text-xs text-slate-500 truncate">{log.details}</p>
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
