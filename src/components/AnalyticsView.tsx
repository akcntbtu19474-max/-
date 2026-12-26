import { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, Download, Info, RefreshCw } from 'lucide-react';
import type { AnalyticsSummary, ExportReportType } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  ComparisonDeltaText,
  ConversionFunnelChart,
  DailyMessagesChart,
  HourlyActivityChart,
  LeadsAndTrialsChart,
  NewConversationsChart,
  PipelineBreakdownChart,
  ResponseSourceBreakdownChart,
  TaskProgressBar,
  TopicsBreakdownChart,
  WeeklyActivityChart,
} from './Charts.tsx';
import { InlineBanner, KpiCard, PageHeader, SkeletonRows } from './ui.tsx';

function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function defaultRange(days: number): { fromDate: string; toDate: string } {
  const to = new Date();
  const from = new Date();
  from.setDate(to.getDate() - (days - 1));
  const fmt = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  return {
    fromDate: fmt(from),
    toDate: fmt(to),
  };
}

function currentMonthRange(): { fromDate: string; toDate: string } {
  const toDate = getTodayLocalIso();
  return { fromDate: `${toDate.slice(0, 7)}-01`, toDate };
}

const EXPORT_REPORTS: Array<{
  type: ExportReportType;
  title: string;
  description: string;
}> = [
  { type: 'leads', title: 'דוח לידים', description: 'מקור, סטטוס, שלב בפייפליין ותאריכי מעקב.' },
  { type: 'conversions', title: 'דוח הרשמות והמרות', description: 'לידים שהומרו ללקוחות בטווח הנבחר.' },
  { type: 'activity', title: 'דוח פעילות ויומן מערכת', description: 'אירועי מערכת, פעולות ושגיאות בטווח.' },
  { type: 'tasks', title: 'דוח משימות צוות', description: 'סטטוס ביצוע, אחראי, עדיפות ותאריכי יעד.' },
  { type: 'conversations', title: 'דוח שיחות (מצטבר ואנונימי)', description: 'סיכום נפח שיחות ומענה בוט/ידני ללא תוכן גולמי.' },
  { type: 'automations', title: 'דוח אוטומציות', description: 'כללי אוטומציה פעילים והיסטוריית הרצות.' },
];

export function AnalyticsView() {
  const initial = defaultRange(30);
  const [fromDate, setFromDate] = useState(initial.fromDate);
  const [toDate, setToDate] = useState(initial.toDate);
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAnalytics({ fromDate, toDate });
      if (seq !== loadSeqRef.current) return;
      setData(res);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת דוחות אנליטיקה.');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    void load();
  }, [load]);

  function applyPreset(days: number) {
    const r = defaultRange(days);
    setFromDate(r.fromDate);
    setToDate(r.toDate);
  }

  async function handleExport(type: ExportReportType, format: 'csv' | 'json') {
    const key = `${type}:${format}`;
    setExportingKey(key);
    setExportNotice(null);
    try {
      await api.exportData(type, format, { fromDate, toDate });
      setExportNotice({
        type: 'success',
        text: `הדוח "${EXPORT_REPORTS.find((r) => r.type === type)?.title ?? type}" יוצא בהצלחה (${format.toUpperCase()}).`,
      });
    } catch (err) {
      setExportNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'שגיאה בייצוא הדוח.',
      });
    } finally {
      setExportingKey(null);
    }
  }

  const prev = data?.previousPeriod?.totals;

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title="אנליטיקה ודוחות אמת"
        description="כל המדדים, השוואות התקופות והגרפים מחושבים ישירות ממסד הנתונים ללא נתוני דמה."
        icon={BarChart3}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyPreset(1)}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              היום
            </button>
            <button
              type="button"
              onClick={() => applyPreset(7)}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              7 ימים
            </button>
            <button
              type="button"
              onClick={() => applyPreset(30)}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              30 ימים
            </button>
            <button
              type="button"
              onClick={() => {
                const m = currentMonthRange();
                setFromDate(m.fromDate);
                setToDate(m.toDate);
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              החודש
            </button>
            <button
              type="button"
              onClick={() => applyPreset(90)}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              90 ימים
            </button>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="nl-input px-2.5 py-1.5 text-xs"
              aria-label="מתאריך"
            />
            <span className="text-xs text-slate-400">עד</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="nl-input px-2.5 py-1.5 text-xs"
              aria-label="עד תאריך"
            />
            <button
              type="button"
              onClick={() => void load()}
              className="p-2 bg-sky-400 text-[#060a12] hover:bg-sky-300 rounded-lg transition-colors shrink-0"
              title="רענן"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      />

      {error && <InlineBanner type="error" text={error} onDismiss={() => setError(null)} />}

      {loading && !data ? (
        <div className="nl-card">
          <SkeletonRows rows={6} />
        </div>
      ) : data && (
        <>
          {data.dataNotes.length > 0 && (
            <div className="nl-card p-4 space-y-1.5 text-xs text-slate-300">
              {data.dataNotes.map((note, idx) => (
                <p key={idx} className="flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 text-sky-400 mt-0.5 shrink-0" />
                  <span>{note}</span>
                </p>
              ))}
            </div>
          )}

          {/* KPI Grid with Period-over-Period Deltas */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <KpiCard label="שיחות חדשות" value={data.kpis.newConversations} tone="teal" />
            <KpiCard label="הודעות נכנסות" value={data.kpis.inboundMessages} tone="blue" />
            <KpiCard label="הודעות יוצאות" value={data.kpis.outboundMessages} tone="violet" />
            <KpiCard label="מנוהלות ע״י הבוט" value={data.kpis.botManagedConversations} tone="emerald" />
            <KpiCard label="הועברו לנציג" value={data.kpis.handoffConversations} tone="amber" />
            <KpiCard label="לקוחות חדשים" value={data.kpis.newCustomers} />
            <KpiCard label="לידים (WhatsApp)" value={`${data.kpis.newLeads} (${data.kpis.whatsappLeads})`} />
            <KpiCard label="ניסיונות (נקבעו)" value={`${data.kpis.trialRequests} (${data.kpis.scheduledTrials})`} />
            <KpiCard
              label="שיעור המרה"
              value={data.kpis.conversionRatePercent !== null ? `${data.kpis.conversionRatePercent}%` : 'אין נתונים'}
            />
            <KpiCard
              label="זמן תגובה ממוצע"
              value={data.kpis.avgResponseMs !== null ? `${data.kpis.avgResponseMs}ms` : 'טרם נמדד'}
            />
          </div>

          {/* Period-over-Period Comparison Strip */}
          {data.previousPeriod && prev && (
            <section className="nl-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-100">
                  השוואה מול התקופה הקודמת
                </h3>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {data.previousPeriod.fromDate} – {data.previousPeriod.toDate}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg p-3 space-y-1">
                  <p className="text-slate-400">לידים חדשים</p>
                  <p className="font-mono text-base font-bold text-slate-100 tabular-nums">{data.kpis.newLeads}</p>
                  <ComparisonDeltaText current={data.kpis.newLeads} previous={prev.newLeads} />
                </div>
                <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg p-3 space-y-1">
                  <p className="text-slate-400">הרשמות שהושלמו</p>
                  <p className="font-mono text-base font-bold text-slate-100 tabular-nums">{data.kpis.convertedLeads}</p>
                  <ComparisonDeltaText current={data.kpis.convertedLeads} previous={prev.convertedLeads} />
                </div>
                <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg p-3 space-y-1">
                  <p className="text-slate-400">אימוני ניסיון</p>
                  <p className="font-mono text-base font-bold text-slate-100 tabular-nums">{data.kpis.trialRequests}</p>
                  <ComparisonDeltaText current={data.kpis.trialRequests} previous={prev.trialRequests} />
                </div>
                <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg p-3 space-y-1">
                  <p className="text-slate-400">פניות נכנסות</p>
                  <p className="font-mono text-base font-bold text-slate-100 tabular-nums">{data.kpis.inboundMessages}</p>
                  <ComparisonDeltaText current={data.kpis.inboundMessages} previous={prev.inboundMessages} />
                </div>
                <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg p-3 space-y-1">
                  <p className="text-slate-400">שיחות חדשות</p>
                  <p className="font-mono text-base font-bold text-slate-100 tabular-nums">{data.kpis.newConversations}</p>
                  <ComparisonDeltaText current={data.kpis.newConversations} previous={prev.newConversations} />
                </div>
                <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg p-3 space-y-1">
                  <p className="text-slate-400">שגיאות מערכת</p>
                  <p className="font-mono text-base font-bold text-slate-100 tabular-nums">{data.kpis.systemErrors}</p>
                  <ComparisonDeltaText
                    current={data.kpis.systemErrors}
                    previous={prev.systemErrors}
                    higherIsBetter={false}
                  />
                </div>
              </div>
            </section>
          )}

          {/* Traffic Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-7 nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">הודעות נכנסות ויוצאות לפי יום</h3>
              <DailyMessagesChart data={data.dailySeries} />
            </section>
            <section className="lg:col-span-5 nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">שיחות חדשות לאורך זמן</h3>
              <NewConversationsChart data={data.dailySeries} />
            </section>
          </div>

          {/* Leads, Trials & Funnel */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-7 nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">
                לידים, אימוני ניסיון והרשמות לאורך זמן
              </h3>
              <LeadsAndTrialsChart data={data.dailySeries} />
            </section>
            <section className="lg:col-span-5 nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">משפך המרה (בטווח הנבחר)</h3>
              <ConversionFunnelChart steps={data.conversionFunnel ?? []} />
            </section>
          </div>

          {/* Sales Pipeline & Tasks Progress */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">
                ביצועי פייפליין מכירות (כלל הלידים הפעילים)
              </h3>
              <PipelineBreakdownChart stages={data.pipelineBreakdown ?? []} />
            </section>
            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">התקדמות משימות צוות</h3>
              {data.taskProgress ? (
                <TaskProgressBar progress={data.taskProgress} />
              ) : (
                <p className="text-xs text-slate-500">נתוני משימות אינם זמינים.</p>
              )}
            </section>
          </div>

          {/* Hours & Days */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">שעות עומס (פניות נכנסות)</h3>
              <HourlyActivityChart data={data.peakHours} />
            </section>
            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">התפלגות לפי ימי השבוע</h3>
              <WeeklyActivityChart data={data.peakDays} />
            </section>
          </div>

          {/* Topics, Response Sources & Quality */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">נושאי פנייה נפוצים</h3>
              <TopicsBreakdownChart data={data.topTopics} />
            </section>

            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">מקור מענה בשיחות</h3>
              <ResponseSourceBreakdownChart items={data.responseBreakdown ?? []} />
            </section>

            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-100">איכות מענה ושגיאות מערכת</h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5">
                  <p className="text-slate-400">בוט / ידניות</p>
                  <p className="font-mono text-lg font-bold text-slate-100 mt-1 tabular-nums">
                    {data.kpis.botReplies} / {data.kpis.manualReplies}
                  </p>
                </div>
                <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5">
                  <p className="text-slate-400">שגיאות מערכת</p>
                  <p className="font-mono text-lg font-bold text-red-400 mt-1 tabular-nums">
                    {data.kpis.systemErrors}
                  </p>
                </div>
                <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5">
                  <p className="text-slate-400">דגימות (≤ 3 ש׳)</p>
                  <p className="font-mono text-lg font-bold text-slate-100 mt-1 tabular-nums">
                    {data.kpis.responseSamplesCount}{' '}
                    {data.kpis.within3sPercent !== null ? `(${data.kpis.within3sPercent}%)` : ''}
                  </p>
                </div>
                <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5">
                  <p className="text-slate-400">גיבוי / ללא מענה</p>
                  <p className="font-mono text-lg font-bold text-amber-400 mt-1 tabular-nums">
                    {data.kpis.fallbackRepliesCount}
                  </p>
                </div>
              </div>
              {data.unansweredTopics.length > 0 && (
                <div className="pt-2 space-y-1.5 border-t border-white/[0.08]">
                  <p className="text-[11px] font-semibold text-slate-300">נושאים שדרשו גיבוי:</p>
                  {data.unansweredTopics.map((u) => (
                    <div key={u.topic} className="flex items-center justify-between text-xs text-slate-300">
                      <span>{u.topic}</span>
                      <span className="font-mono tabular-nums text-amber-400">{u.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Reports & Export Section (Protected CSV UTF-8 BOM / JSON) */}
          <section className="nl-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                  דוחות וייצוא מנהלים
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  ייצוא מאובטח לטווח <span className="font-mono tabular-nums">{fromDate} – {toDate}</span> בפורמט CSV (תואם Excel עברית עם הגנת נוסחאות) או JSON.
                </p>
              </div>
            </div>

            {exportNotice && (
              <InlineBanner
                type={exportNotice.type}
                text={exportNotice.text}
                onDismiss={() => setExportNotice(null)}
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {EXPORT_REPORTS.map((rep) => (
                <div
                  key={rep.type}
                  className="bg-white/[0.025] border border-white/[0.08] rounded-xl p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-bold text-slate-100">{rep.title}</p>
                    <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{rep.description}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={exportingKey !== null}
                      onClick={() => void handleExport(rep.type, 'csv')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-400 text-[#060a12] hover:bg-sky-300 transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{exportingKey === `${rep.type}:csv` ? 'מייצא…' : 'CSV'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingKey !== null}
                      onClick={() => void handleExport(rep.type, 'json')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white/[0.07] text-slate-200 hover:bg-white/[0.14] border border-white/[0.1] transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      <span>{exportingKey === `${rep.type}:json` ? 'מייצא…' : 'JSON'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
