import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpLeft,
  Ban,
  CheckCircle2,
  Clock,
  GitBranch,
  Headphones,
  Lightbulb,
  Lock,
  PlugZap,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { NavSection } from './Sidebar.tsx';
import { EmptyState, InlineBanner, KpiCard, PageHeader, SkeletonRows } from './ui.tsx';

type PeriodDays = 7 | 30 | 90 | 365;
type DecisionCenterData = Awaited<ReturnType<typeof api.getDecisionCenter>>;
type ProductionReadinessData = Awaited<ReturnType<typeof api.getProductionReadiness>>;

const PERIOD_OPTIONS: Array<{ days: PeriodDays; label: string }> = [
  { days: 7, label: '7 ימים' },
  { days: 30, label: '30 ימים' },
  { days: 90, label: '90 ימים' },
  { days: 365, label: 'שנה' },
];

const CIRCUIT_META: Record<'closed' | 'open' | 'half_open', { label: string; cls: string }> = {
  closed: { label: 'תקין (Closed)', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  half_open: { label: 'בדיקה (Half-Open)', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  open: { label: 'מופסק (Open)', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
};

const REC_META: Record<'high' | 'medium' | 'info', { label: string; cls: string }> = {
  high: { label: 'דחיפות גבוהה', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/25' },
  medium: { label: 'בינוני', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/25' },
  info: { label: 'מידע', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/25' },
};

export function DecisionCenterView({
  onNavigate,
}: {
  onNavigate?: (section: NavSection) => void;
}) {
  const [days, setDays] = useState<PeriodDays>(30);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [processTypeFilter, setProcessTypeFilter] = useState<string>('all');
  const [riskLevelFilter, setRiskLevelFilter] = useState<string>('all');
  const [data, setData] = useState<DecisionCenterData | null>(null);
  const [readiness, setReadiness] = useState<ProductionReadinessData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, pr] = await Promise.all([
        api.getDecisionCenter({
          days,
          status: statusFilter,
          processType: processTypeFilter,
          riskLevel: riskLevelFilter,
        }),
        api.getProductionReadiness().catch(() => null),
      ]);
      setData(res);
      setReadiness(pr);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת מרכז ההחלטות.');
    } finally {
      setLoading(false);
    }
  }, [days, statusFilter, processTypeFilter, riskLevelFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="space-y-5" dir="rtl">
      <PageHeader
        title="מרכז החלטות ואוטונומיה (Decision Center)"
        description="תצוגה מבוקרת לקריאה בלבד של אישורים ממתינים, תהליכים תקועים, תקלות אינטגרציה, חריגות אבטחה והתאוששות מתהליכים."
        icon={GitBranch}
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
              aria-label="סינון לפי סטטוס תהליך"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="nl-input text-xs py-1.5 px-2.5 w-auto"
            >
              <option value="all">כל הסטטוסים</option>
              <option value="pending">ממתין</option>
              <option value="in_progress">בתהליך</option>
              <option value="awaiting_approval">ממתין לאישור מנהל</option>
              <option value="ambiguous_needs_check">תוצאה לא ידועה (בבדיקה)</option>
              <option value="completed">הושלם מאומת</option>
              <option value="failed">נכשל</option>
              <option value="cancelled">בוטל</option>
              <option value="expired">פג תוקף</option>
            </select>
            <select
              aria-label="סינון לפי סוג תהליך"
              value={processTypeFilter}
              onChange={(e) => setProcessTypeFilter(e.target.value)}
              className="nl-input text-xs py-1.5 px-2.5 w-auto"
            >
              <option value="all">כל סוגי התהליכים</option>
              <option value="freeze_inquiry">הקפאה</option>
              <option value="return_from_freeze">חזרה מהקפאה</option>
              <option value="payment_check">בדיקת תשלום</option>
              <option value="membership_status">מצב מנוי</option>
              <option value="cancellation_flow">ביטול מנוי</option>
              <option value="privacy_flow">פרטיות</option>
              <option value="complaint_handling">טיפול בתלונה</option>
            </select>
            <select
              aria-label="סינון לפי רמת סיכון"
              value={riskLevelFilter}
              onChange={(e) => setRiskLevelFilter(e.target.value)}
              className="nl-input text-xs py-1.5 px-2.5 w-auto"
            >
              <option value="all">כל רמות הסיכון</option>
              <option value="low">נמוכה</option>
              <option value="medium">בינונית</option>
              <option value="high">גבוהה</option>
              <option value="critical">קריטית</option>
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
            <InlineBanner type="info" text={data.readOnlyGuardNote} />
          </div>
          {onNavigate && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('service_intelligence')}
                className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Headphones className="w-3.5 h-3.5" />
                <span>שירות ותקלות</span>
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
                onClick={() => onNavigate('monitoring')}
                className="nl-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Activity className="w-3.5 h-3.5" />
                <span>ניטור</span>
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
              label="ממתינות לאישור מנהל"
              value={data.summary.pendingApprovalsCount}
              sublabel={`${data.permissionSummary.approvalRequired} סוגי פעולות מוגנות`}
              icon={Lock}
              tone="red"
            />
            <KpiCard
              label="תהליכים תקועים (24ש׳+)"
              value={data.summary.stuckProcessesCount}
              sublabel="דורשים בדיקת סטטוס"
              icon={Clock}
              tone="amber"
            />
            <KpiCard
              label="פעולות שנכשלו"
              value={data.summary.failedActionsCount}
              sublabel="ללא סימון הצלחה כוזב"
              icon={XCircle}
              tone="red"
            />
            <KpiCard
              label="אינטגרציות לא מחוברות"
              value={data.summary.disconnectedIntegrationsCount}
              sublabel="מופרד ממוגדר בקובץ"
              icon={PlugZap}
              tone="violet"
            />
            <KpiCard
              label="כפולות / ללא הרשאה שנחסמו"
              value={data.summary.blockedDuplicates + data.summary.blockedUnauthorized}
              sublabel={`${data.summary.blockedDuplicates} כפולות | ${data.summary.blockedUnauthorized} הרשאה`}
              icon={Ban}
              tone="blue"
            />
            <KpiCard
              label="העברות פתוחות לנציג"
              value={data.summary.unclosedHandoffsCount}
              sublabel={`${data.summary.unusualRequests} חריגות אבטחה`}
              icon={ShieldAlert}
              tone="teal"
            />
          </div>

          <section className="nl-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                  מצב אינטגרציות ותזמור (6 רמות אמת נפרדות)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  הפרדה מלאה בין מוגדר בהגדרות, מחובר, מאומת זהות, מאומת, נבדק, ונבדק בפעולה אמיתית. אין שינוי או פעולות כתיבה חדשות מול Arbox.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${
                    data.automationKillSwitchActive
                      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                      : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                  }`}
                >
                  Kill Switch: {data.automationKillSwitchActive ? 'מופעל (אוטומציות מושהות)' : 'כבוי (רגיל)'}
                </span>
                <span className="text-[11px] font-medium px-2.5 py-1 rounded-lg bg-slate-800/80 border border-white/[0.08] text-slate-300 tabular-nums">
                  {data.permissionSummary.autoAllowed} אוטומטיות · {data.permissionSummary.systemVerified} אימות מערכת · {data.permissionSummary.approvalRequired} דורשות אישור
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {data.integrations.map((intg) => {
                const cb = CIRCUIT_META[intg.circuitState];
                return (
                  <div
                    key={intg.id}
                    className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-slate-100">{intg.name}</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">{intg.roleHe}</p>
                      </div>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border shrink-0 ${cb.cls}`}>
                        {cb.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <span className={intg.configuredInEnv ? 'text-emerald-300' : 'text-slate-500'}>
                        {intg.configuredInEnv ? '✓ מוגדר' : '○ לא מוגדר'}
                      </span>
                      <span className={intg.connected ? 'text-emerald-300' : 'text-amber-300'}>
                        {intg.connected ? '✓ מחובר' : '○ לא מחובר'}
                      </span>
                      <span className={intg.authenticated ? 'text-emerald-300' : 'text-slate-400'}>
                        {intg.authenticated ? '✓ מאומת זהות' : '○ לא מאומת זהות'}
                      </span>
                      <span className={intg.verified ? 'text-emerald-300' : 'text-slate-400'}>
                        {intg.verified ? '✓ מאומת' : '○ לא מאומת'}
                      </span>
                      <span className={intg.tested ? 'text-emerald-300' : 'text-slate-400'}>
                        {intg.tested ? '✓ נבדק' : '○ לא נבדק'}
                      </span>
                      <span className={intg.testedInRealAction ? 'text-emerald-300' : 'text-slate-400'}>
                        {intg.testedInRealAction ? '✓ נבדק בפועל' : '○ לא נבדק בפועל'}
                      </span>
                    </div>

                    {(intg.availabilityLabelHe || intg.errorCategory) && (
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-300 pt-1 border-t border-white/[0.06]">
                        <span>{intg.availabilityLabelHe ?? ''}</span>
                        {intg.errorCategory && (
                          <span className="font-mono text-amber-300/90">{intg.errorCategory}</span>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-white/[0.06]">
                      <span>אמינות: {Math.round(intg.reliabilityScore * 100)}%</span>
                      <span className="truncate max-w-[180px]">{intg.usageLimitNote}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-6 nl-card p-5 space-y-4">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                  פעולות שממתינות לאישור מנהל
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  אף פעולה רגישה או כספית אינה מבוצעת מתוך מסך זה ללא הרשאה ואישור מפורש.
                </p>
              </div>
              {data.pendingApprovals.length === 0 ? (
                <EmptyState
                  icon={ShieldCheck}
                  title="אין פעולות הממתינות לאישור כרגע"
                  description="בקשות הקפאה, ביטול או פרטיות יופיעו כאן עם מזהה ממוסך ורמת סיכון."
                />
              ) : (
                <div className="space-y-2.5">
                  {data.pendingApprovals.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] text-sky-300">{item.id}</span>
                          <span className="text-[11px] text-slate-400">{item.customerRef}</span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                              item.riskLevel === 'critical'
                                ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {item.riskLevel === 'critical' ? 'סיכון קריטי' : 'סיכון גבוה'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-100 truncate">{item.reasonHe}</p>
                      </div>
                      <span className="text-[10px] px-2 py-1 rounded-md bg-slate-800 text-slate-300 border border-white/[0.06] shrink-0">
                        ממתין לאישור
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="lg:col-span-6 nl-card p-5 space-y-4">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                  תהליכים תקועים ופעולות שנכשלו
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  מעקב כנה אחר תהליכים פתוחים מעל 24 שעות וכשלים טכניים.
                </p>
              </div>
              {data.stuckProcesses.length === 0 && data.failedActions.length === 0 ? (
                <EmptyState
                  icon={CheckCircle2}
                  title="אין תהליכים תקועים או כשלים פתוחים"
                  description="המנוע מציג כאן כל תהליך שלא נסגר או כל פעולה שכשלה."
                />
              ) : (
                <div className="space-y-2.5">
                  {data.stuckProcesses.map((sp) => (
                    <div
                      key={`stuck-${sp.id}`}
                      className="rounded-xl bg-[#0c1322] border border-amber-500/20 p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono text-amber-300">{sp.id}</span>
                        <span className="text-amber-200 tabular-nums">{sp.waitHours} שעות המתנה</span>
                      </div>
                      <p className="text-[11px] text-slate-300">
                        {sp.customerRef} · {sp.category} · הגורם הבא: {sp.nextActor}
                      </p>
                    </div>
                  ))}
                  {data.failedActions.map((fa) => (
                    <div
                      key={`fail-${fa.id}`}
                      className="rounded-xl bg-[#0c1322] border border-rose-500/20 p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-rose-300 font-semibold flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {fa.source}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">{fa.id}</span>
                      </div>
                      <p className="text-[11px] text-slate-300">{fa.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="nl-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                  Persistence & Crash Recovery Intelligence (קריאה בלבד)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  מעקב עמיד אחר תהליכים ששוחזרו מאתחול, תהליכים עם תוצאה לא ידועה, שיעור התאוששות והיסטוריית החלטות — ללא כפתורי ביצוע או שינוי אוטומטי.
                </p>
              </div>
              <span className="text-[11px] font-medium px-2.5 py-1 rounded-lg bg-slate-800/80 border border-white/[0.08] text-slate-300">
                {data.persistenceMigrated ? 'טבלאות Persistence מחוברות (קריאה בלבד)' : 'מיגרציה מוכנה — טרם הופעלה על המסד החי'}
              </span>
            </div>

            {!data.persistenceMigrated || !data.persistence ? (
              <InlineBanner
                type="info"
                text="קוד המיגרציה התואם לאחור מוכן ובדוק במסדים זמניים בלבד. בהתאם לכללי הבטיחות, המיגרציה לא הורצה על מסד הנתונים החי."
              />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5 text-xs">
                  <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                    <p className="text-slate-400">פתוחים</p>
                    <p className="text-lg font-bold text-sky-300 tabular-nums mt-0.5">{data.persistence.counts.openProcesses}</p>
                  </div>
                  <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                    <p className="text-slate-400">שוחזרו מאתחול</p>
                    <p className="text-lg font-bold text-amber-300 tabular-nums mt-0.5">{data.persistence.counts.recoveredProcesses}</p>
                  </div>
                  <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                    <p className="text-slate-400">תוצאה לא ידועה</p>
                    <p className="text-lg font-bold text-rose-300 tabular-nums mt-0.5">{data.persistence.counts.ambiguousProcesses}</p>
                  </div>
                  <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                    <p className="text-slate-400">ממתינים לאישור</p>
                    <p className="text-lg font-bold text-violet-300 tabular-nums mt-0.5">{data.persistence.counts.awaitingApproval}</p>
                  </div>
                  <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                    <p className="text-slate-400">נכשלו</p>
                    <p className="text-lg font-bold text-rose-400 tabular-nums mt-0.5">{data.persistence.counts.failedProcesses}</p>
                  </div>
                  <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                    <p className="text-slate-400">הושלמו מאומת</p>
                    <p className="text-lg font-bold text-emerald-300 tabular-nums mt-0.5">{data.persistence.counts.verifiedCompleted}</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
                  <span>
                    שיעור התאוששות:{' '}
                    {data.persistence.metrics.successfulRecoveryRate === null
                      ? '—'
                      : `${data.persistence.metrics.successfulRecoveryRate}%`}
                  </span>
                  <span>·</span>
                  <span>כפילויות שנחסמו: {data.persistence.metrics.duplicateProcessAttempts}</span>
                  <span>·</span>
                  <span>
                    זמן התאוששות ממוצע:{' '}
                    {data.persistence.metrics.averageRecoveryTimeMs === null
                      ? '—'
                      : `${data.persistence.metrics.averageRecoveryTimeMs}ms`}
                  </span>
                </div>

                {data.persistence.processes.length > 0 && (
                  <div className="space-y-2">
                    {data.persistence.processes.slice(0, 10).map((proc) => (
                      <div
                        key={proc.processId}
                        className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sky-300">{proc.processId}</span>
                            <span className="text-slate-400">{proc.customerRef}</span>
                            <span className="px-2 py-0.5 rounded bg-slate-800 border border-white/[0.06] text-slate-200 text-[10px]">
                              {proc.status}
                            </span>
                            <span className="text-[10px] text-slate-400">סיכון: {proc.riskLevel}</span>
                            {proc.recoveredFromCrash && (
                              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25 text-[10px]">
                                שוחזר מאתחול
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-300">
                            {proc.processType} · שלב: {proc.currentStep} · ניסיונות: {proc.attempts} · המתנה: {proc.waitHours} ש׳
                            {proc.failureReason ? ` · סיבה: ${proc.failureReason}` : ''}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {data.persistence.recentAudits.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                    <p className="text-xs font-bold text-slate-200">היסטוריית החלטות אחרונה (ממוסך)</p>
                    {data.persistence.recentAudits.slice(0, 6).map((aud) => (
                      <div key={aud.auditId} className="text-[11px] text-slate-300 flex flex-wrap justify-between gap-2">
                        <span>
                          <span className="font-mono text-sky-300">{aud.actionType}</span> · {aud.permissionResult} · {aud.verifiedOutcome}
                        </span>
                        <span className="text-slate-500 truncate max-w-[260px]">{aud.decisionReason}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {readiness && (
            <section className="nl-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                    מוכנות לייצור ובטיחות מיגרציות (קריאה בלבד)
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">{readiness.disclaimerHe}</p>
                </div>
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-800/80 border border-white/[0.08] text-slate-200">
                  {readiness.overallStatus === 'ready'
                    ? 'מוכן לייצור'
                    : readiness.overallStatus === 'ready_with_pending_migrations'
                      ? 'תקין — מיגרציות ממתינות לאישור'
                      : 'נדרשת בדיקה'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5 text-xs">
                <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                  <p className="text-slate-400">SQLite Integrity</p>
                  <p className={`font-bold mt-0.5 ${readiness.integrityCheckOk ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {readiness.integrityCheckOk ? 'OK' : readiness.integrityDetail}
                  </p>
                </div>
                <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                  <p className="text-slate-400">messages.id TEXT</p>
                  <p className={`font-bold mt-0.5 ${readiness.messagesIdTypeIsText ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {readiness.messagesIdTypeIsText ? 'תואם' : 'לבדיקה'}
                  </p>
                </div>
                <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                  <p className="text-slate-400">Persistence DB</p>
                  <p className="font-bold text-slate-200 mt-0.5">{readiness.persistenceMigrated ? 'מחובר' : 'ממתין לאישור'}</p>
                </div>
                <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                  <p className="text-slate-400">BI Tables</p>
                  <p className="font-bold text-slate-200 mt-0.5">{readiness.biMigrated ? 'מחובר' : 'ממתין לאישור'}</p>
                </div>
                <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                  <p className="text-slate-400">אינדקסים</p>
                  <p className="font-bold text-sky-300 tabular-nums mt-0.5">{readiness.existingIndexesCount}</p>
                </div>
                <div className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-3">
                  <p className="text-slate-400">Foreign Keys</p>
                  <p className="font-bold text-slate-200 mt-0.5">{readiness.foreignKeysEnabled ? 'מופעל' : 'כבוי'}</p>
                </div>
              </div>
              {readiness.manualApprovalRequiredItems.length > 0 && (
                <div className="space-y-1 pt-1 text-[11px] text-amber-200/90">
                  <p className="font-semibold text-slate-200">פריטים הדורשים אישור ידני:</p>
                  {readiness.manualApprovalRequiredItems.map((item) => (
                    <p key={item}>• {item}</p>
                  ))}
                </div>
              )}
            </section>
          )}

          <section className="nl-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500/12 border border-amber-500/25 text-amber-300 flex items-center justify-center shrink-0">
                  <Lightbulb className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                    המלצות מבוקרות למנהלים (ללא שינוי אוטומטי)
                  </h3>
                  <p className="text-xs text-slate-400">
                    אין שינוי אוטומטי בקוד, בהרשאות או במדיניות הסטודיו.
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-medium px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/25 text-emerald-300">
                קריאה בלבד
              </span>
            </div>

            {data.recommendations.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">אין התראות או המלצות חריגות בטווח הנבחר.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.recommendations.map((rec) => {
                  const meta = REC_META[rec.priority];
                  return (
                    <div
                      key={rec.id}
                      className="rounded-xl bg-[#0c1322] border border-white/[0.08] p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-xs sm:text-sm font-bold text-slate-100">
                          {rec.titleHe}
                        </span>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border shrink-0 ${meta.cls}`}>
                          {meta.label}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">{rec.detailHe}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
