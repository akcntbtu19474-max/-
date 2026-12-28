import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Compass,
  CreditCard,
  FileBarChart2,
  Filter,
  Lightbulb,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Target,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { NavSection } from './Sidebar.tsx';
import { EmptyState, InlineBanner, KpiCard, PageHeader, SkeletonRows } from './ui.tsx';

type PeriodDays = 7 | 30 | 90 | 365;
type DataOrigin = 'production' | 'test' | 'simulated';
type SalesTab = 'overview' | 'daily';

type SalesIntelData = Awaited<ReturnType<typeof api.getSalesIntelligence>>;
type DailyIntelData = Awaited<ReturnType<typeof api.getDailyIntelligence>>;

const PERIOD_OPTIONS: Array<{ days: PeriodDays; label: string }> = [
  { days: 7, label: '7 ימים' },
  { days: 30, label: '30 ימים' },
  { days: 90, label: '90 ימים' },
  { days: 365, label: 'שנה' },
];

const ORIGIN_META: Record<DataOrigin, { label: string; cls: string }> = {
  production: { label: 'Production data (נתוני אמת)', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  test: { label: 'Test data (נתוני בדיקה)', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  simulated: { label: 'Simulated data (סימולציה)', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/30' },
};

const SALES_STAGE_LABELS: Record<string, string> = {
  initial_interest: 'עניין ראשוני',
  seeking_info: 'איסוף מידע',
  checking_pricing: 'בדיקת מחירים',
  comparing_plans: 'השוואת מסלולים',
  hesitating: 'התלבטות / התנגדות',
  ready_to_start: 'בשלות להצטרפות',
  booking_trial: 'תיאום אימון ניסיון',
  joining_request: 'בקשת הצטרפות',
  existing_member: 'לקוח קיים (שירות)',
};

const OBJECTION_LABELS: Record<string, string> = {
  too_expensive: 'מחיר / יקר לי',
  need_to_think: 'צריך לחשוב על זה',
  parents_approval: 'התייעצות עם הורים / חבר',
  call_back_later: 'חזרה במועד מאוחר יותר',
  checking_others: 'בדיקת מקומות אחרים',
  consistency_doubt: 'חשש מחוסר התמדה',
  no_time: 'מחסור בזמן',
  beginner_new: 'חדש/ה בתחום / ללא ניסיון',
  fear_of_failure: 'חשש להתחיל / לא להצליח',
  just_looking: 'רק בודק/ת פרטים',
  fear_of_commitment: 'חשש מהתחייבות',
  talk_to_someone: 'רוצה לדבר עם נציג',
};

const LOST_REASON_LABELS: Record<string, string> = {
  still_active_too_early: 'פעיל — מוקדם לסמן כאבוד',
  explicitly_not_interested: 'לא מעוניין במפורש',
  chose_competitor: 'בחר מקום אחר',
  price_objection: 'התנגדות מחיר',
  no_matching_schedule: 'אין שעה מתאימה',
  requested_callback: 'ביקש לחזור אליו',
  postponed_decision: 'דחה החלטה',
  unanswered_info_request: 'שאל ולא קיבל מענה מספק',
  disappeared_mid_chat: 'נעלם באמצע השיחה',
  unknown_non_progression: 'סיבה לא ידועה',
};

const SUGGESTION_META: Record<
  'objection' | 'funnel' | 'integration',
  { label: string; badgeClass: string; icon: typeof Lightbulb }
> = {
  objection: { label: 'התנגדות חוזרת', badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/25', icon: AlertTriangle },
  funnel: { label: 'משפך שיחות', badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/25', icon: Clock },
  integration: { label: 'אימות נתונים', badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/25', icon: CreditCard },
};

export function SalesIntelligenceView({ onNavigate }: { onNavigate?: (section: NavSection) => void }) {
  const [activeTab, setActiveTab] = useState<SalesTab>('overview');
  const [days, setDays] = useState<PeriodDays>(30);
  const [dataOrigin, setDataOrigin] = useState<DataOrigin>('production');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [goalFilter, setGoalFilter] = useState<string>('all');
  const [dealStatusFilter, setDealStatusFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [dailyDate, setDailyDate] = useState<string>(() => new Date().toISOString().slice(0, 10));

  const [data, setData] = useState<SalesIntelData | null>(null);
  const [dailyData, setDailyData] = useState<DailyIntelData | null>(null);
  const [loading, setLoading] = useState(true);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSales = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getSalesIntelligence({
        days,
        from: fromDate || undefined,
        to: toDate || undefined,
        source: sourceFilter,
        goal: goalFilter,
        dealStatus: dealStatusFilter,
        dataOrigin,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת נתוני מודיעין המכירות.');
    } finally {
      setLoading(false);
    }
  }, [days, fromDate, toDate, sourceFilter, goalFilter, dealStatusFilter, dataOrigin]);

  const loadDaily = useCallback(async () => {
    setDailyLoading(true);
    setError(null);
    try {
      const res = await api.getDailyIntelligence({ date: dailyDate, dataOrigin });
      setDailyData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת סיכום מנהלים יומי.');
    } finally {
      setDailyLoading(false);
    }
  }, [dailyDate, dataOrigin]);

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  useEffect(() => {
    if (activeTab === 'daily') {
      void loadDaily();
    }
  }, [activeTab, loadDaily]);

  const bi = data?.biInsights;
  const originBadge = ORIGIN_META[dataOrigin];

  const funnelSteps = data
    ? [
        { id: 'leads', label: 'לידים חדשים (טבלת leads)', value: data.funnel.newLeads, barClass: 'bg-sky-500/80', note: 'רשומות שנוצרו בטווח הזמן' },
        { id: 'inquiries', label: 'שיחות פעילות עם מתעניינים', value: data.funnel.activeInquiries, barClass: 'bg-teal-500/80', note: 'שיחות שבהן התקבלה לפחות הודעת לקוח אחת' },
        { id: 'trials_req', label: 'בקשות לאימון ניסיון', value: data.funnel.trialSessionsRequested, barClass: 'bg-indigo-500/80', note: 'רשומות בטבלת trial_sessions' },
        { id: 'trial_links', label: 'קישורי ניסיון שנשלחו', value: data.funnel.trialLinksSent, barClass: 'bg-violet-500/80', note: 'לפי מצב שיחה — אינו מהווה אישור תשלום' },
        { id: 'conversions', label: 'עסקאות והצטרפויות מאומתות', value: data.funnel.verifiedConversions, barClass: 'bg-emerald-500/80', note: 'מבוסס על רשומות מאומתות בלבד' },
      ]
    : [];

  const maxFunnelValue = Math.max(1, ...funnelSteps.map((s) => s.value));
  const stageEntries = data ? Object.entries(data.salesStageCounts).sort((a, b) => b[1] - a[1]) : [];
  const totalStageCount = Math.max(1, stageEntries.reduce((acc, [, count]) => acc + count, 0));
  const maxObjectionCount = Math.max(1, ...(data?.topObjections.map((o) => o.count) ?? [0]));
  const maxTrendVal = Math.max(1, ...(data?.dailyTrend.flatMap((d) => [d.leads, d.inquiries]) ?? [0]));

  return (
    <div className="space-y-5" dir="rtl">
      <PageHeader
        title="מודיעין מכירות, ייחוס וסיכום יומי"
        description="ניתוח מניעי לקוחות, מקורות הגעה (First Touch vs Decision Driver), לידים שלא התקדמו וסיכום מנהלים יומי — ללא חשיפת מידע אישי."
        icon={TrendingUp}
        actions={
          <>
            <span className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border whitespace-nowrap ${originBadge.cls}`}>
              {originBadge.label}
            </span>
            <select
              aria-label="מקור נתונים"
              value={dataOrigin}
              onChange={(e) => setDataOrigin(e.target.value as DataOrigin)}
              className="nl-input text-xs py-1.5 px-2.5 w-auto"
            >
              <option value="production">Production data</option>
              <option value="test">Test data</option>
              <option value="simulated">Simulated data</option>
            </select>
            <button
              type="button"
              onClick={() => void (activeTab === 'daily' ? loadDaily() : loadSales())}
              disabled={loading || dailyLoading}
              className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading || dailyLoading ? 'animate-spin' : ''}`} />
              <span>רענן</span>
            </button>
          </>
        }
      />

      {/* Clean tab switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-[#0c1322] border border-white/[0.08] rounded-xl">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
              activeTab === 'overview' ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35' : 'text-slate-400 hover:text-white'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>מודיעין מכירות ומשפך</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('daily')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
              activeTab === 'daily' ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35' : 'text-slate-400 hover:text-white'
            }`}
          >
            <FileBarChart2 className="w-3.5 h-3.5" />
            <span>סיכום מנהלים יומי</span>
          </button>
        </div>

        {onNavigate && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => onNavigate('leads')} className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs">
              <UserPlus className="w-3.5 h-3.5" />
              <span>לידים</span>
              <ArrowUpLeft className="w-3 h-3 opacity-70" />
            </button>
            <button type="button" onClick={() => onNavigate('conversations')} className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs">
              <MessageSquare className="w-3.5 h-3.5" />
              <span>שיחות</span>
              <ArrowUpLeft className="w-3 h-3 opacity-70" />
            </button>
            <button type="button" onClick={() => onNavigate('decision_center')} className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>מרכז החלטות</span>
              <ArrowUpLeft className="w-3 h-3 opacity-70" />
            </button>
          </div>
        )}
      </div>

      {error && <InlineBanner type="error" text={error} />}

      {activeTab === 'daily' ? (
        <div className="space-y-4">
          <div className="nl-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <CalendarCheck className="w-4 h-4 text-sky-400" />
              <span>תאריך לדוח יומי:</span>
              <input
                type="date"
                aria-label="בחר תאריך לדוח יומי"
                value={dailyDate}
                onChange={(e) => setDailyDate(e.target.value)}
                className="nl-input text-xs py-1 px-2 w-auto"
              />
            </div>
            {dailyData && <span className="text-[11px] text-slate-400">{dailyData.honestyNoteHe}</span>}
          </div>

          {dailyLoading && !dailyData ? (
            <div className="nl-card"><SkeletonRows rows={5} /></div>
          ) : dailyData ? (
            <>
              <div className="rounded-xl bg-[#0c1322] border border-sky-500/25 p-4 text-sm text-slate-100 leading-relaxed">
                <p className="text-[11px] font-semibold text-sky-300 mb-1">סיכום מילולי אוטומטי ({dailyData.dateIso})</p>
                {dailyData.narrativeSummaryHe}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <KpiCard label="עסקאות מאומתות היום" value={dailyData.verifiedDealsToday} sublabel="ממקורות מאומתים בלבד" icon={CheckCircle2} tone="emerald" />
                <KpiCard label="לידים חדשים היום" value={dailyData.newLeadsToday} sublabel="רשומות חדשות בטבלת leads" icon={UserPlus} tone="blue" />
                <KpiCard label="שיחות ממתינות למענה" value={dailyData.waitingReplyCount} sublabel="הודעה אחרונה מהלקוח" icon={MessageSquare} tone="amber" />
                <KpiCard label="תהליכי שירות פתוחים" value={dailyData.openServiceProcessesCount} sublabel="פניות שירות והקפאות" icon={Users} tone="violet" />
                <KpiCard label="עסקאות ממתינות לאימות" value={dailyData.dealsPendingVerificationCount} sublabel="לא נשלח סיכום למנהל" icon={Clock} tone="amber" />
                <KpiCard label="בקשות לשיחה עם מנהל" value={dailyData.managerCallbackRequests} sublabel="ממתינות לחזרה אנושית" icon={UserCheck} tone="red" />
                <KpiCard label="תקלות שדורשות טיפול" value={dailyData.openFaultsCount} sublabel="אירועי error ביומן הפעילות" icon={AlertTriangle} tone="red" />
                <KpiCard label="שיחות שנקטעו" value={dailyData.interruptedConversationsCount} sublabel="ללא תגובה מעל 24 שעות" icon={Compass} tone="teal" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <section className="nl-card p-4 space-y-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">סיבות הצטרפות נפוצות</h3>
                  {dailyData.commonJoiningReasons.length === 0 ? (
                    <p className="text-xs text-slate-400">לא צוינו סיבות מובהקות היום.</p>
                  ) : (
                    dailyData.commonJoiningReasons.map((r) => (
                      <div key={r.key} className="flex justify-between text-xs text-slate-200">
                        <span>{r.labelHe}</span>
                        <span className="font-bold tabular-nums text-sky-300">{r.count}</span>
                      </div>
                    ))
                  )}
                </section>
                <section className="nl-card p-4 space-y-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">מטרות הלקוחות</h3>
                  {dailyData.customerGoals.length === 0 ? (
                    <p className="text-xs text-slate-400">לא זוהו מטרות מפורשות היום.</p>
                  ) : (
                    dailyData.customerGoals.map((g) => (
                      <div key={g.key} className="flex justify-between text-xs text-slate-200">
                        <span>{g.labelHe}</span>
                        <span className="font-bold tabular-nums text-emerald-300">{g.count}</span>
                      </div>
                    ))
                  )}
                </section>
                <section className="nl-card p-4 space-y-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">התנגדויות חוזרות</h3>
                  {dailyData.recurringObjections.length === 0 ? (
                    <p className="text-xs text-slate-400">לא נרשמו התנגדויות היום.</p>
                  ) : (
                    dailyData.recurringObjections.map((o) => (
                      <div key={o.key} className="flex justify-between text-xs text-slate-200">
                        <span>{OBJECTION_LABELS[o.key] ?? o.key}</span>
                        <span className="font-bold tabular-nums text-amber-300">{o.count}</span>
                      </div>
                    ))
                  )}
                </section>
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <>
          {/* Filter bar */}
          <div className="nl-card p-3.5 flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-1 p-1 bg-[#0c1322] border border-white/[0.08] rounded-xl">
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.days}
                  type="button"
                  onClick={() => {
                    setFromDate('');
                    setToDate('');
                    setDays(opt.days);
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    !fromDate && !toDate && days === opt.days
                      ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Filter className="w-3.5 h-3.5" />
              <input type="date" aria-label="מתאריך" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="nl-input text-xs py-1 px-2 w-auto" />
              <span>עד</span>
              <input type="date" aria-label="עד תאריך" value={toDate} onChange={(e) => setToDate(e.target.value)} className="nl-input text-xs py-1 px-2 w-auto" />
            </div>
            <select aria-label="סינון לפי מקור הגעה" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="nl-input text-xs py-1.5 px-2 w-auto">
              <option value="all">כל מקורות ההגעה</option>
              <option value="social_media">רשתות חברתיות</option>
              <option value="recommendation">המלצה</option>
              <option value="advertisement">פרסום</option>
              <option value="other">אחר</option>
              <option value="unknown">לא ידוע</option>
            </select>
            <select aria-label="סינון לפי מטרת הצטרפות" value={goalFilter} onChange={(e) => setGoalFilter(e.target.value)} className="nl-input text-xs py-1.5 px-2 w-auto">
              <option value="all">כל המטרות</option>
              <option value="weight_loss">ירידה במשקל</option>
              <option value="toning">חיטוב</option>
              <option value="muscle_gain">מסת שריר</option>
              <option value="strength">שיפור כוח</option>
              <option value="general_fitness">כושר כללי</option>
              <option value="endurance">סיבולת</option>
              <option value="return_to_fitness">חזרה לכושר</option>
              <option value="beginner_start">מתחיל מאפס</option>
              <option value="routine_consistency">שמירה על שגרה</option>
              <option value="unknown">לא ידועה</option>
            </select>
            <select aria-label="סינון לפי סטטוס עסקה" value={dealStatusFilter} onChange={(e) => setDealStatusFilter(e.target.value)} className="nl-input text-xs py-1.5 px-2 w-auto">
              <option value="all">כל העסקאות</option>
              <option value="verified">מאומתות בלבד</option>
              <option value="open">פתוחות / לא נרשמו</option>
            </select>
          </div>

          {data && <InlineBanner type="info" text={data.dataHonestyNote} />}

          {loading && !data ? (
            <div className="nl-card"><SkeletonRows rows={6} /></div>
          ) : data ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                <KpiCard label="לידים חדשים" value={data.funnel.newLeads} sublabel={`ב-${data.days} הימים האחרונים`} icon={UserPlus} tone="blue" />
                <KpiCard label="עסקאות מאומתות" value={data.funnel.verifiedConversions} sublabel={bi?.conversionRatePct !== null && bi?.conversionRatePct !== undefined ? `המרה: ${bi.conversionRatePct}%` : 'אין בסיס לחישוב המרה'} icon={CheckCircle2} tone="emerald" />
                <KpiCard label="שיחות פעילות" value={data.funnel.activeInquiries} sublabel="שיחות נכנסות ייחודיות" icon={MessageSquare} tone="teal" />
                <KpiCard label="קישורי ניסיון" value={data.funnel.trialLinksSent} sublabel={`${data.funnel.trialSessionsRequested} בקשות רשומות`} icon={CalendarCheck} tone="violet" />
                <KpiCard
                  label="זמן ממוצע לעסקה"
                  value={bi?.avgTimeToConversionHours !== null && bi?.avgTimeToConversionHours !== undefined ? `${bi.avgTimeToConversionHours} ש׳` : '—'}
                  sublabel="מפתיחת ליד ועד המרה"
                  icon={Clock}
                  tone="amber"
                />
                <KpiCard label="תשלומים מאומתים" value={data.funnel.verifiedPayments === null ? 'לא מחובר' : data.funnel.verifiedPayments} sublabel="Grow לא מחובר" icon={CreditCard} tone="red" />
              </div>

              {/* Attribution Quality KPIs */}
              {bi && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="nl-card p-3.5 flex items-center justify-between text-xs">
                    <div>
                      <p className="text-slate-400">עסקאות ללא סיבת הצטרפות ידועה</p>
                      <p className="text-lg font-bold text-amber-300 tabular-nums mt-0.5">{bi.dealsWithoutReasonCount}</p>
                    </div>
                    <Target className="w-5 h-5 text-amber-400/80" />
                  </div>
                  <div className="nl-card p-3.5 flex items-center justify-between text-xs">
                    <div>
                      <p className="text-slate-400">עסקאות ללא מקור הגעה</p>
                      <p className="text-lg font-bold text-sky-300 tabular-nums mt-0.5">{bi.dealsWithoutSourceCount}</p>
                    </div>
                    <Compass className="w-5 h-5 text-sky-400/80" />
                  </div>
                  <div className="nl-card p-3.5 flex items-center justify-between text-xs">
                    <div>
                      <p className="text-slate-400">שיחות להשלמת מידע</p>
                      <p className="text-lg font-bold text-violet-300 tabular-nums mt-0.5">{bi.incompleteInfoConversationsCount}</p>
                    </div>
                    <MessageSquare className="w-5 h-5 text-violet-400/80" />
                  </div>
                </div>
              )}

              {/* Motivation + Attribution + Decision Drivers + Lost Leads */}
              {bi && (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                  <section className="nl-card p-4 space-y-2.5">
                    <h3 className="font-display text-sm font-bold text-slate-100">מטרות אימון נפוצות</h3>
                    {bi.commonGoals.length === 0 ? (
                      <p className="text-xs text-slate-400">לא זוהו מטרות מפורשות בטווח זה.</p>
                    ) : (
                      bi.commonGoals.map((g) => (
                        <div key={g.key} className="flex justify-between text-xs text-slate-200">
                          <span>{g.labelHe}</span>
                          <span className="font-bold text-emerald-300 tabular-nums">{g.count}</span>
                        </div>
                      ))
                    )}
                  </section>
                  <section className="nl-card p-4 space-y-2.5">
                    <h3 className="font-display text-sm font-bold text-slate-100">מקורות הגעה (First Touch)</h3>
                    {bi.arrivalSources.length === 0 ? (
                      <p className="text-xs text-slate-400">אין נתוני מקור הגעה בטווח זה.</p>
                    ) : (
                      bi.arrivalSources.map((s) => (
                        <div key={s.key} className="flex justify-between text-xs text-slate-200">
                          <span>{s.labelHe}</span>
                          <span className="font-bold text-sky-300 tabular-nums">{s.count}</span>
                        </div>
                      ))
                    )}
                  </section>
                  <section className="nl-card p-4 space-y-2.5">
                    <h3 className="font-display text-sm font-bold text-slate-100">גורמי החלטה (Decision Drivers)</h3>
                    {bi.decisionDrivers.length === 0 ? (
                      <p className="text-xs text-slate-400">לא צוינו גורמי החלטה מפורשים.</p>
                    ) : (
                      bi.decisionDrivers.map((d) => (
                        <div key={d.key} className="flex justify-between text-xs text-slate-200">
                          <span>{d.labelHe}</span>
                          <span className="font-bold text-violet-300 tabular-nums">{d.count}</span>
                        </div>
                      ))
                    )}
                  </section>
                  <section className="nl-card p-4 space-y-2.5">
                    <h3 className="font-display text-sm font-bold text-slate-100">סיבות אי־התקדמות (Lost Leads)</h3>
                    {bi.lostLeadReasons.length === 0 ? (
                      <p className="text-xs text-slate-400">לא זוהו לידים אבודים בטווח זה.</p>
                    ) : (
                      bi.lostLeadReasons.map((l) => (
                        <div key={l.reason} className="flex justify-between text-xs text-slate-200">
                          <span>{LOST_REASON_LABELS[l.reason] ?? l.reason}</span>
                          <span className="font-bold text-rose-300 tabular-nums">{l.count}</span>
                        </div>
                      ))
                    )}
                  </section>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <section className="lg:col-span-7 nl-card p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">משפך מכירות מאומת</h3>
                    <span className="text-[11px] font-medium px-2.5 py-1 rounded-lg bg-slate-800/80 border border-white/[0.08] text-slate-300 tabular-nums">
                      {data.statesScanned} מצבי שיחה נסרקו
                    </span>
                  </div>
                  <div className="space-y-3">
                    {funnelSteps.map((step) => {
                      const pct = Math.round((step.value / maxFunnelValue) * 100);
                      return (
                        <div key={step.id} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-200">{step.label}</span>
                            <span className="font-bold text-slate-100 tabular-nums">{step.value}</span>
                          </div>
                          <div className="h-2.5 rounded-full bg-slate-800/90 overflow-hidden">
                            <div className={`h-full rounded-full ${step.barClass}`} style={{ width: `${step.value === 0 ? 0 : Math.max(4, pct)}%` }} />
                          </div>
                          <p className="text-[11px] text-slate-400">{step.note}</p>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="lg:col-span-5 nl-card p-5 space-y-4">
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">שלבי מכירה ומסלולים שנבחרו</h3>
                  {stageEntries.length === 0 ? (
                    <EmptyState icon={TrendingUp} title="אין נתוני שלבים בטווח זה" description="הנתונים יופיעו אוטומטית עם הצטברות שיחות." />
                  ) : (
                    <div className="space-y-2.5">
                      {stageEntries.map(([stage, count]) => {
                        const pct = Math.round((count / totalStageCount) * 100);
                        return (
                          <div key={stage} className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="text-slate-200">{SALES_STAGE_LABELS[stage] ?? stage}</span>
                              <span className="text-slate-300 tabular-nums">{count} ({pct}%)</span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-800/90 overflow-hidden">
                              <div className="h-full rounded-full bg-sky-500/75" style={{ width: `${Math.max(4, pct)}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {bi && bi.chosenPlans.length > 0 && (
                    <div className="pt-3 border-t border-white/[0.06] space-y-1.5">
                      <p className="text-xs font-semibold text-slate-300">מסלולים שנבחרו (עסקאות מאומתות)</p>
                      {bi.chosenPlans.map((cp) => (
                        <div key={cp.plan} className="flex justify-between text-xs text-slate-200">
                          <span>{cp.plan}</span>
                          <span className="font-bold text-emerald-300 tabular-nums">{cp.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <section className="lg:col-span-5 nl-card p-5 space-y-3">
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">התנגדויות מובילות</h3>
                  {data.topObjections.length === 0 ? (
                    <EmptyState icon={ShieldCheck} title="לא זוהו התנגדויות בטווח זה" description="לא נרשמו התנגדויות בטווח הנבחר." />
                  ) : (
                    data.topObjections.map((obj) => (
                      <div key={obj.key} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-slate-200">{OBJECTION_LABELS[obj.key] ?? obj.key}</span>
                          <span className="font-bold text-amber-300 tabular-nums">{obj.count}</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-800/90 overflow-hidden">
                          <div className="h-full rounded-full bg-amber-500/75" style={{ width: `${Math.max(6, Math.round((obj.count / maxObjectionCount) * 100))}%` }} />
                        </div>
                      </div>
                    ))
                  )}
                </section>

                <section className="lg:col-span-7 nl-card p-5 space-y-3">
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">מגמה יומית ושבועית</h3>
                  {data.dailyTrend.length === 0 ? (
                    <EmptyState icon={TrendingUp} title="אין תנועה בטווח הנבחר" description="כשיתווספו לידים או שיחות, הגרף יוצג כאן." />
                  ) : (
                    <div className="flex items-end gap-2 h-36 pt-2 overflow-x-auto">
                      {data.dailyTrend.map((point) => (
                        <div key={point.date} className="flex-1 min-w-[32px] flex flex-col items-center gap-1 h-full justify-end" title={`${point.date}: לידים ${point.leads}, שיחות ${point.inquiries}`}>
                          <div className="w-full flex items-end justify-center gap-1 h-24">
                            <div className="w-2.5 rounded-t bg-sky-400/85" style={{ height: `${point.leads > 0 ? Math.max(8, Math.round((point.leads / maxTrendVal) * 100)) : 2}%` }} />
                            <div className="w-2.5 rounded-t bg-teal-400/85" style={{ height: `${point.inquiries > 0 ? Math.max(8, Math.round((point.inquiries / maxTrendVal) * 100)) : 2}%` }} />
                          </div>
                          <span className="text-[10px] text-slate-400 tabular-nums">{point.date.slice(5)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {bi && bi.weeklyTrend.length > 0 && (
                    <div className="pt-2 border-t border-white/[0.06] flex flex-wrap gap-2 text-[11px] text-slate-300">
                      {bi.weeklyTrend.slice(-6).map((w) => (
                        <span key={w.week} className="px-2 py-0.5 rounded bg-slate-800/70 border border-white/[0.06] tabular-nums">
                          {w.week}: {w.leads} לידים / {w.inquiries} שיחות
                        </span>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              <section className="nl-card p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">הצעות שיפור מבוקרות (קריאה בלבד)</h3>
                  <span className="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/25 text-emerald-300">ללא שינוי אוטומטי</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {data.suggestions.map((sug) => {
                    const meta = SUGGESTION_META[sug.kind];
                    const SugIcon = meta.icon;
                    return (
                      <div key={sug.id} className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs sm:text-sm font-bold text-slate-100 flex items-center gap-2">
                            <SugIcon className="w-4 h-4 text-slate-300 shrink-0" />
                            {sug.title}
                          </span>
                          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${meta.badgeClass}`}>{meta.label}</span>
                        </div>
                        <p className="text-xs text-slate-300">{sug.detail}</p>
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
