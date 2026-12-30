import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  BookOpen,
  Bot,
  CheckCircle2,
  Compass,
  Map,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { NavSection } from './Sidebar.tsx';
import { EmptyState, InlineBanner, KpiCard, PageHeader, SkeletonRows } from './ui.tsx';

interface CommandCenterViewProps {
  onNavigate: (section: NavSection) => void;
}

type CommandCenterTab = 'overview' | 'quality_monitor' | 'whats_new' | 'manager_guide' | 'system_map';

type Snapshot = Awaited<ReturnType<typeof api.getCommandCenterSnapshot>>;
type CommandsCatalog = Awaited<ReturnType<typeof api.getLabCommands>>;
type ReadabilityReport = Awaited<ReturnType<typeof api.getReadabilityQuality>>;
type ReadabilityPreview = Awaited<ReturnType<typeof api.previewReadability>>;

const DEFAULT_PREVIEW_USER = 'אשמח לפרטים על המקום והאימונים';
const DEFAULT_PREVIEW_DRAFT =
  'No Limits הוא סטודיו לאימונים בבעלי המלאכה 4, גדרה. בלוח השבועי יש אימון פונקציונלי, אימוני כוח, פילאטיס, קיקבוקס, טאבאטה, עיצוב ישבן ובטן ו-OPEN GYM, בימים ראשון עד שישי (בוקר, ערב ושישי). אפשרויות הצטרפות: אימון ניסיון (50 ₪), כרטיסיית 10 כניסות (450 ₪) או מנויי UNLIMITED (335–410 ₪ לחודש). במה תרצה להתמקד — שעות, מחירים או סוגי אימונים?';

const ISSUE_LABELS_HE: Record<string, string> = {
  unrequested_topics: 'נושאים שלא התבקשו',
  unrequested_full_pricing_dump: 'שפיכת מחירון מלא ללא בקשה',
  overview_leaked_membership_prices: 'מחירים בתשובת היכרות כללית',
  dense_paragraph: 'פסקה צפופה',
  mobile_wall_at_360px: 'קיר טקסט במסך 360px',
  tight_paragraph_at_320px: 'פסקה צפופה במסך 320px',
  crammed_pipe_line: 'שורת מחירים דחוסה (|)',
  robotic_header_spam: 'כותרת רובוטית מיותרת',
  emoji_after_every_bullet: 'אימוג׳י אחרי כל פריט',
  too_many_emojis: 'עודף אימוג׳ים',
  duplicate_list_items: 'פריטים כפולים ברשימה',
  list_too_long: 'רשימה ארוכה מדי',
  robotic_closer: 'סיום רובוטי',
  overloaded_single_message_topics: 'עומס נושאים בהודעה אחת',
  mixed_topics_in_one_paragraph: 'ערבוב נושאים באותה פסקה',
  multiple_followup_questions: 'יותר מדי שאלות סיום',
  too_long_for_short: 'ארוך למצב SHORT',
  too_long_for_normal: 'ארוך למצב NORMAL',
  verbatim_or_near_duplicate_reply: 'חזרה על תשובה קודמת',
  high_overlap_with_recent_reply: 'דמיון גבוה לתשובה קודמת',
  sales_dump_on_casual_message: 'מכירה מיותרת בשיחה קלילה',
};

function formatUptime(sec: number): string {
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ימים`);
  if (hours > 0) parts.push(`${hours} ש׳`);
  parts.push(`${mins} דק׳`);
  return parts.join(' ');
}

function getBarHeightClass(value: number, maxValue: number): string {
  if (maxValue <= 0 || value <= 0) return 'h-1';
  const ratio = value / maxValue;
  if (ratio >= 0.85) return 'h-24';
  if (ratio >= 0.65) return 'h-20';
  if (ratio >= 0.45) return 'h-14';
  if (ratio >= 0.25) return 'h-9';
  return 'h-4';
}

const LAUNCHPAD_CARDS: Array<{
  id: NavSection;
  title: string;
  desc: string;
  icon: typeof Bot;
}> = [
  { id: 'bot_control', title: 'מרכז שליטה בבוט', desc: 'מצב חי, שיהוי, שגיאות ופעולות בטוחות', icon: Bot },
  { id: 'conversations', title: 'שיחות WhatsApp', desc: 'תיבת שיחות, חיפוש פנימי ו-Copilot טיוטות', icon: MessageSquare },
  { id: 'alerts', title: 'מרכז התראות', desc: 'מעקב מסירה לשני מנהלים ואישור retry', icon: Bell },
  { id: 'ai_lab', title: 'מעבדת AI ובקרה', desc: 'סימולטור מבודד, גרסאות ידע ודגלים', icon: Sparkles },
  { id: 'customers', title: 'לקוחות ולידים', desc: 'CRM, פניות חדשות ומשימות המשך', icon: Users },
  { id: 'capabilities', title: 'מפת יכולות', desc: 'קטלוג כן של ממומש מול מתוכנן', icon: Map },
];

const SYSTEM_MAP_BLOCKS = [
  {
    title: 'שכבת תקשורת נכנסת',
    items: ['WhatsApp Session', 'ניתוב מנהלים מורשים', 'מניעת כפילויות ורשימת חסימה'],
  },
  {
    title: 'מנוע אינטליגנציה ותשובות',
    items: ['תשובות מהירות (Fast Reply)', 'Gemini AI עם Timeout ו-Fallback', 'מאגר ידע רשמי ומצבי לקוח'],
  },
  {
    title: 'שכבת בקרה ומנהלים',
    items: ['Command Registry עם פקודות עברית', 'הפצה אטומית לשני מנהלים', 'אישור דו-שלבי (TTL 2 דק׳)'],
  },
  {
    title: 'שכבת ממשק ואבחון',
    items: ['Command Center & Bot Control', 'Copilot טיוטות ו-Replay קריאה בלבד', 'ציון בריאות 0-100 וניטור גיבויים'],
  },
];

const WHATS_NEW_ITEMS = [
  {
    title: 'מרכז בקרה מאוחד ומרכז שליטה בבוט',
    desc: 'מבט-על אמיתי על בריאות השרת, התראות, שיהוי, שגיאות אחרונות ובלוק "מה הבוט עושה כרגע?".',
  },
  {
    title: 'סרגל צד RTL מתקפל וחיפוש פנימי',
    desc: 'מצב מורחב ומכווץ הנשמר בדפדפן, קבוצות מתקפלות, Tooltips ומונים חיים.',
  },
  {
    title: 'מרשם פקודות מנהל מרכזי ופקודות בעברית',
    desc: 'תמיכה בפקודות קריאה טבעיות בעברית למנהלים מורשים בלבד (ללא פגיעה בשיחות לקוחות).',
  },
  {
    title: 'תבניות התראות משודרגות ומיסוך מספרי מנהלים',
    desc: 'כל התראה כוללת מה הבוט כבר עשה, מה דורש טיפול וצעד מומלץ. מספרי המנהלים אינם נחשפים בממשק.',
  },
  {
    title: 'מפת יכולות שקופה וכנה',
    desc: 'הפרדה ברורה בין יכולות שממומשות ונבדקו לבין רעיונות שנמצאים בתכנון בלבד.',
  },
];

export function CommandCenterView({ onNavigate }: CommandCenterViewProps) {
  const [tab, setTab] = useState<CommandCenterTab>('overview');
  const [days, setDays] = useState<1 | 7 | 30 | 90>(7);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [commands, setCommands] = useState<CommandsCatalog | null>(null);
  const [cmdFilter, setCmdFilter] = useState('');
  const [cmdCategory, setCmdCategory] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [qualityReport, setQualityReport] = useState<ReadabilityReport | null>(null);
  const [qualityLoading, setQualityLoading] = useState(false);
  const [qualityError, setQualityError] = useState<string | null>(null);
  const [previewUserMsg, setPreviewUserMsg] = useState(DEFAULT_PREVIEW_USER);
  const [previewDraft, setPreviewDraft] = useState(DEFAULT_PREVIEW_DRAFT);
  const [previewWidth, setPreviewWidth] = useState<320 | 360 | 375 | 390 | 412 | 430>(360);
  const [previewResult, setPreviewResult] = useState<ReadabilityPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const loadOverview = useCallback(async (selectedDays: 1 | 7 | 30 | 90) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getCommandCenterSnapshot(selectedDays);
      setSnapshot(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת מרכז הבקרה');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCommands = useCallback(async () => {
    try {
      const data = await api.getLabCommands();
      setCommands(data);
    } catch {
      // handled in UI empty state
    }
  }, []);

  const loadQualityMonitor = useCallback(async () => {
    setQualityLoading(true);
    setQualityError(null);
    try {
      const data = await api.getReadabilityQuality(30);
      setQualityReport(data);
    } catch (err: unknown) {
      setQualityError(err instanceof Error ? err.message : 'שגיאה בטעינת מדדי איכות וקריאות');
    } finally {
      setQualityLoading(false);
    }
  }, []);

  const runReadabilityPreview = useCallback(async (userMessage: string, draftReply: string) => {
    if (!draftReply.trim()) return;
    setPreviewLoading(true);
    try {
      const data = await api.previewReadability({ userMessage, draftReply });
      setPreviewResult(data);
    } catch (err: unknown) {
      setQualityError(err instanceof Error ? err.message : 'שגיאה בהרצת תצוגה מקדימה');
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(days);
  }, [days, loadOverview]);

  useEffect(() => {
    if (tab === 'manager_guide' && !commands) {
      void loadCommands();
    }
    if (tab === 'quality_monitor' && !qualityReport && !qualityLoading) {
      void loadQualityMonitor();
      void runReadabilityPreview(DEFAULT_PREVIEW_USER, DEFAULT_PREVIEW_DRAFT);
    }
  }, [tab, commands, qualityReport, qualityLoading, loadCommands, loadQualityMonitor, runReadabilityPreview]);

  const maxTrend = snapshot
    ? Math.max(
        1,
        ...snapshot.dailyTrend.map((d) => Math.max(d.inbound, d.outbound))
      )
    : 1;

  const filteredCommands = (commands?.commands ?? []).filter((c) => {
    if (cmdCategory !== 'all' && c.category !== cmdCategory) return false;
    const q = cmdFilter.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q) ||
      c.aliases.some((a) => a.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-6 nl-fade-up">
      <PageHeader
        title="מרכז הבקרה המאוחד"
        description="תמונת מצב אמיתית בזמן אמת של No Limits Studio Bot, קיצורי דרך למודולים ומדריך הפקודות למנהלים."
        icon={Compass}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {tab === 'overview' && (
              <div className="inline-flex items-center p-1 bg-[#0c1322] border border-white/[0.08] rounded-xl">
                {([1, 7, 30, 90] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDays(d)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors ${
                      days === d
                        ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {d === 1 ? 'היום' : `${d} ימים`}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                void loadOverview(days);
                if (tab === 'manager_guide') void loadCommands();
                if (tab === 'quality_monitor') void loadQualityMonitor();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0c1322] hover:bg-[#131d33] border border-white/[0.08] rounded-xl transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>רענן</span>
            </button>
          </div>
        }
      />

      {/* Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#0c1322] border border-white/[0.08] rounded-xl">
        {(
          [
            { id: 'overview', label: 'סקירה כללית' },
            { id: 'quality_monitor', label: 'איכות וקריאות WhatsApp' },
            { id: 'whats_new', label: 'מה חדש' },
            { id: 'manager_guide', label: 'מדריך פקודות' },
            { id: 'system_map', label: 'מפת מערכת' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              tab === t.id
                ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <InlineBanner type="error" text={error} />}

      {tab === 'overview' && (
        <div className="space-y-6">
          {loading && !snapshot ? (
            <div className="nl-card p-6">
              <SkeletonRows rows={4} />
            </div>
          ) : snapshot ? (
            <>
              {/* Live status bar */}
              <div className="nl-card p-4 grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${snapshot.botActive ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                  <span className="text-slate-400">בוט:</span>
                  <span className="font-semibold text-white">{snapshot.botActive ? 'פעיל' : 'מושהה'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${snapshot.whatsappStatus === 'connected' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                  <span className="text-slate-400">WhatsApp:</span>
                  <span className="font-semibold text-white">
                    {snapshot.whatsappStatus === 'connected' ? 'מחובר' : snapshot.whatsappStatus}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`w-2.5 h-2.5 rounded-full ${snapshot.aiStatus === 'healthy' ? 'bg-emerald-400' : snapshot.aiStatus === 'cooldown' ? 'bg-amber-400' : 'bg-rose-400'}`} />
                  <span className="text-slate-400">AI:</span>
                  <span className="font-semibold text-white">
                    {snapshot.aiStatus === 'healthy'
                      ? 'תקין'
                      : snapshot.aiStatus === 'cooldown'
                        ? 'Cooldown'
                        : snapshot.aiStatus === 'not_configured'
                          ? 'לא מוגדר'
                          : 'תקלה'}
                  </span>
                </div>
                <div className="text-slate-300">
                  <span className="text-slate-400 ml-1">שיהוי ממוצע:</span>
                  <span className="font-mono font-semibold text-white">
                    {snapshot.avgLatencyMs !== null ? `${snapshot.avgLatencyMs}ms` : 'אין מספיק נתונים'}
                  </span>
                </div>
                <div className="text-slate-300">
                  <span className="text-slate-400 ml-1">זמן פעילות:</span>
                  <span className="font-semibold text-white">{formatUptime(snapshot.uptimeSeconds)}</span>
                </div>
              </div>

              {/* KPI grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard
                  label="ציון איכות ובריאות"
                  value={`${snapshot.healthScore}/100`}
                  sublabel={snapshot.healthLabel}
                  icon={ShieldCheck}
                  tone={snapshot.healthScore >= 80 ? 'emerald' : snapshot.healthScore >= 60 ? 'amber' : 'red'}
                />
                <KpiCard
                  label={`הודעות נכנסות (${days === 1 ? 'היום' : `${days} י׳`})`}
                  value={snapshot.metrics.inboundMessages}
                  sublabel={`בוט: ${snapshot.metrics.outboundBotMessages} · ידני: ${snapshot.metrics.outboundManualMessages}`}
                  icon={MessageSquare}
                  tone="blue"
                />
                <KpiCard
                  label="שיחות ממתינות לטיפול"
                  value={snapshot.metrics.waitingConversations}
                  sublabel={`נציג אנושי: ${snapshot.metrics.manualTakeoverConversations}`}
                  icon={AlertTriangle}
                  tone={snapshot.metrics.waitingConversations > 0 ? 'amber' : 'emerald'}
                />
                <KpiCard
                  label="התראות מנהל פתוחות"
                  value={snapshot.metrics.unacknowledgedAlerts}
                  sublabel={`ממתינות: ${snapshot.metrics.pendingAlerts} · נכשלו: ${snapshot.metrics.failedAlerts}`}
                  icon={Bell}
                  tone={snapshot.metrics.failedAlerts > 0 ? 'red' : snapshot.metrics.pendingAlerts > 0 ? 'amber' : 'teal'}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Daily trend */}
                <div className="nl-card p-5 lg:col-span-2 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-bold text-white">מגמת הודעות אמיתית</h2>
                    <span className="text-[11px] text-slate-400">נכנסות (תכלת) / יוצאות (טורקיז)</span>
                  </div>
                  {snapshot.dailyTrend.length === 0 ? (
                    <p className="text-xs text-slate-400 py-8 text-center">אין מספיק נתונים בטווח הזמן הנבחר.</p>
                  ) : (
                    <div className="flex items-end gap-2 h-28 overflow-x-auto pb-1">
                      {snapshot.dailyTrend.slice(-14).map((d) => (
                        <div key={d.date} className="flex flex-col items-center gap-1 min-w-[28px] flex-1">
                          <div className="flex items-end gap-0.5 h-24">
                            <div
                              title={`נכנסות ${d.date}: ${d.inbound}`}
                              className={`w-2.5 bg-sky-400/80 rounded-t ${getBarHeightClass(d.inbound, maxTrend)}`}
                            />
                            <div
                              title={`יוצאות ${d.date}: ${d.outbound}`}
                              className={`w-2.5 bg-teal-400/80 rounded-t ${getBarHeightClass(d.outbound, maxTrend)}`}
                            />
                          </div>
                          <span className="text-[10px] font-mono text-slate-500">{d.date.slice(5)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Operational snapshot */}
                <div className="nl-card p-5 space-y-3">
                  <h2 className="font-display text-sm font-bold text-white">מצב תפעולי</h2>
                  <dl className="space-y-2.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">אנשי קשר חדשים</dt>
                      <dd className="font-mono text-white font-semibold">{snapshot.metrics.newContacts}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">שיחות פעילות</dt>
                      <dd className="font-mono text-white font-semibold">{snapshot.metrics.activeConversations}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">משימות פתוחות / באיחור</dt>
                      <dd className="font-mono text-white font-semibold">
                        {snapshot.metrics.openTasks} / {snapshot.metrics.overdueTasks}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">שגיאות בטווח</dt>
                      <dd className={`font-mono font-semibold ${snapshot.metrics.errors > 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                        {snapshot.metrics.errors}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Fallbacks (AI)</dt>
                      <dd className="font-mono text-white font-semibold">{snapshot.metrics.fallbacks}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">כשלי עיבוד הודעות</dt>
                      <dd className={`font-mono font-semibold ${snapshot.metrics.failedMessages > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>
                        {snapshot.metrics.failedMessages}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {/* Proactive issues */}
              {snapshot.proactiveIssues.length > 0 && (
                <div className="nl-card p-5 space-y-3">
                  <h2 className="font-display text-sm font-bold text-amber-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4" />
                    פריטים הדורשים תשומת לב ({snapshot.proactiveIssues.length})
                  </h2>
                  <div className="space-y-2">
                    {snapshot.proactiveIssues.map((issue) => (
                      <div key={issue.id} className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs">
                        <p className="font-semibold text-amber-200">{issue.title}</p>
                        <p className="text-slate-300 mt-1">{issue.recommendation}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Launchpad */}
              <div className="space-y-3">
                <h2 className="font-display text-sm font-bold text-white">קיצורי דרך למודולים פעילים</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {LAUNCHPAD_CARDS.map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => onNavigate(card.id)}
                        className="nl-card-interactive p-4 text-right flex items-start justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 text-sm font-semibold text-white">
                            <Icon className="w-4 h-4 text-sky-300 shrink-0" />
                            <span>{card.title}</span>
                          </div>
                          <p className="text-xs text-slate-400">{card.desc}</p>
                        </div>
                        <ArrowLeft className="w-4 h-4 text-slate-500 shrink-0 mt-1" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {tab === 'whats_new' && (
        <div className="nl-card p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-sky-300" />
            <h2 className="font-display text-base font-bold text-white">מה חדש בגרסת מרכז הבקרה</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {WHATS_NEW_ITEMS.map((item) => (
              <div key={item.title} className="p-4 rounded-xl bg-[#080d17] border border-white/[0.08] space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{item.title}</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'manager_guide' && (
        <div className="space-y-4">
          <div className="nl-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-sky-300" />
                  מרשם פקודות WhatsApp למנהלים מורשים
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  {commands
                    ? `סה״כ ${commands.total} פקודות (${commands.readOnlyCount} קריאה בלבד · ${commands.requiresConfirmCount} דורשות אישור דו-שלבי). לקוחות רגילים אינם מיורטים.`
                    : 'טוען קטלוג פקודות...'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={cmdFilter}
                  onChange={(e) => setCmdFilter(e.target.value)}
                  placeholder="חיפוש פקודה..."
                  className="px-3 py-1.5 text-xs nl-input w-48"
                />
                <select
                  value={cmdCategory}
                  onChange={(e) => setCmdCategory(e.target.value)}
                  aria-label="סינון לפי קטגוריה"
                  className="px-3 py-1.5 text-xs nl-input"
                >
                  <option value="all">כל הקטגוריות</option>
                  {(commands?.categories ?? []).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredCommands.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="לא נמצאו פקודות"
                description="נסה מילת חיפוש אחרת או בחר קטגוריה אחרת."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-slate-400">
                      <th className="py-2.5 px-3 font-semibold">פקודה</th>
                      <th className="py-2.5 px-3 font-semibold">קטגוריה</th>
                      <th className="py-2.5 px-3 font-semibold">תיאור</th>
                      <th className="py-2.5 px-3 font-semibold">דוגמה</th>
                      <th className="py-2.5 px-3 font-semibold">סיווג</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {filteredCommands.map((cmd) => (
                      <tr key={cmd.id} className="hover:bg-white/[0.03]">
                        <td className="py-2.5 px-3 font-mono font-semibold text-sky-300 whitespace-nowrap">
                          {cmd.name}
                        </td>
                        <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">{cmd.category}</td>
                        <td className="py-2.5 px-3 text-slate-200">{cmd.description}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-400 whitespace-nowrap">{cmd.example}</td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                              cmd.requiresConfirm
                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                : cmd.readOnly
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                  : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            }`}
                          >
                            {cmd.requiresConfirm ? 'דורש !אישור' : cmd.readOnly ? 'קריאה בלבד' : 'שליטה'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'quality_monitor' && (
        <div className="space-y-6">
          {qualityError && <InlineBanner type="error" text={qualityError} />}
          {qualityLoading && !qualityReport ? (
            <div className="nl-card p-6">
              <SkeletonRows rows={4} />
            </div>
          ) : qualityReport ? (
            <>
              <div className="nl-card p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold text-white">מקור נתונים:</span>
                  <span className="text-slate-300">קריאה בלבד ממסד השיחות המקומי</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-300">מדגם: {qualityReport.sampleSize} הודעות בוט</span>
                </div>
                <span className="text-slate-400">
                  {qualityReport.dataFreshness === 'measured_from_db'
                    ? `נמדד: ${new Date(qualityReport.checkedAt).toLocaleTimeString('he-IL')}`
                    : 'אין מספיק הודעות בוט למדידה'}
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <KpiCard
                  label="ציון קריאות ממוצע"
                  value={qualityReport.averages.readability_score !== null ? `${qualityReport.averages.readability_score}/100` : 'אין נתון'}
                  icon={Sparkles}
                  tone="blue"
                />
                <KpiCard
                  label="רלוונטיות ממוצעת"
                  value={qualityReport.averages.relevance_score !== null ? `${qualityReport.averages.relevance_score}/100` : 'אין נתון'}
                  icon={CheckCircle2}
                  tone="emerald"
                />
                <KpiCard
                  label="צפיפות מידע"
                  value={qualityReport.averages.information_density_score !== null ? `${qualityReport.averages.information_density_score}/100` : 'אין נתון'}
                  icon={Activity}
                  tone="amber"
                />
                <KpiCard
                  label="שיעור מעבר תקין"
                  value={qualityReport.passRate !== null ? `${qualityReport.passRate}%` : 'אין נתון'}
                  icon={ShieldCheck}
                  tone={qualityReport.passRate !== null && qualityReport.passRate >= 80 ? 'emerald' : 'amber'}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="nl-card p-5 space-y-3">
                  <h3 className="text-sm font-bold text-white">התפלגות מצבי אורך תשובה</h3>
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    {(['SHORT', 'NORMAL', 'DETAILED', 'COMPLETE'] as const).map((mode) => (
                      <div key={mode} className="rounded-xl bg-[#0c1322] border border-white/[0.06] px-3 py-2.5 flex items-center justify-between">
                        <span className="font-mono text-sky-300">{mode}</span>
                        <span className="font-bold text-white">{qualityReport.lengthModeDistribution[mode]}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="nl-card p-5 space-y-3">
                  <h3 className="text-sm font-bold text-white">חריגות קריאות נפוצות</h3>
                  {qualityReport.issuesBreakdown.length === 0 ? (
                    <p className="text-xs text-slate-400">לא נמצאו חריגות קריאות במדגם הנוכחי.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {qualityReport.issuesBreakdown.slice(0, 6).map((item) => (
                        <li key={item.issue} className="flex items-center justify-between gap-2 border-b border-white/[0.05] pb-1.5 last:border-0">
                          <span className="text-slate-300">{ISSUE_LABELS_HE[item.issue] ?? item.issue}</span>
                          <span className="font-mono font-semibold text-amber-300">{item.count}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          ) : null}

          <div className="nl-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">תצוגה מקדימה ל-WhatsApp במסכי מובייל (סנדבוקס בלבד)</h3>
                <p className="text-xs text-slate-400">לא נשלחות הודעות ולא נשמר מידע במסד הנתונים.</p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0c1322] border border-white/[0.08]">
                {([320, 360, 375, 390, 412, 430] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setPreviewWidth(w)}
                    className={`px-2 py-1 text-[11px] font-mono rounded-lg transition-colors ${
                      previewWidth === w ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {w}px
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">הודעת הלקוח</label>
                  <input
                    type="text"
                    value={previewUserMsg}
                    onChange={(e) => setPreviewUserMsg(e.target.value)}
                    className="w-full px-3 py-2 text-xs nl-input"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">טיוטת תשובת בוט לפני סינון</label>
                  <textarea
                    rows={5}
                    value={previewDraft}
                    onChange={(e) => setPreviewDraft(e.target.value)}
                    className="w-full px-3 py-2 text-xs nl-input"
                  />
                </div>
                <button
                  type="button"
                  disabled={previewLoading}
                  onClick={() => void runReadabilityPreview(previewUserMsg, previewDraft)}
                  className="px-4 py-2 text-xs font-semibold nl-btn-primary disabled:opacity-60"
                >
                  {previewLoading ? 'בודק...' : 'בדוק ושפר קריאות'}
                </button>
              </div>

              <div className="space-y-3">
                {previewResult && (
                  <>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="rounded-lg bg-[#0c1322] border border-white/[0.06] p-2 text-center">
                        <div className="text-slate-400">מצב אורך</div>
                        <div className="font-mono font-bold text-sky-300">{previewResult.lengthMode}</div>
                      </div>
                      <div className="rounded-lg bg-[#0c1322] border border-white/[0.06] p-2 text-center">
                        <div className="text-slate-400">לפני</div>
                        <div className="font-mono font-bold text-rose-300">{previewResult.before.overall_score}</div>
                      </div>
                      <div className="rounded-lg bg-[#0c1322] border border-white/[0.06] p-2 text-center">
                        <div className="text-slate-400">אחרי</div>
                        <div className="font-mono font-bold text-emerald-300">{previewResult.after.overall_score}</div>
                      </div>
                    </div>

                    <div className="flex justify-center p-4 rounded-xl bg-[#071019] border border-white/[0.06] overflow-x-auto">
                      <div
                        className={`rounded-2xl bg-[#11312c] border border-emerald-500/20 px-3.5 py-2.5 text-[13px] leading-relaxed text-slate-100 whitespace-pre-wrap break-words shrink-0 ${
                          previewWidth === 320
                            ? 'w-[244px]'
                            : previewWidth === 360
                              ? 'w-[276px]'
                              : previewWidth === 375
                                ? 'w-[288px]'
                                : previewWidth === 390
                                  ? 'w-[300px]'
                                  : previewWidth === 412
                                    ? 'w-[318px]'
                                    : 'w-[332px]'
                        }`}
                      >
                        {previewResult.formattedReply}
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-400 flex flex-wrap gap-2">
                      {previewResult.wrapMatrix.map((wm) => (
                        <span
                          key={wm.widthPx}
                          className={`font-mono ${wm.hasDenseWall ? 'text-amber-300' : 'text-emerald-300'}`}
                        >
                          {wm.widthPx}px: {wm.wrappedLines}ש׳
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'system_map' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {SYSTEM_MAP_BLOCKS.map((block) => (
            <div key={block.title} className="nl-card p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Activity className="w-4 h-4 text-teal-300" />
                <span>{block.title}</span>
              </div>
              <ul className="space-y-2 text-xs text-slate-300">
                {block.items.map((it) => (
                  <li key={it} className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                    <span>{it}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
