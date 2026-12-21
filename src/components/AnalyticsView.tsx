import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Info, RefreshCw } from 'lucide-react';
import type { AnalyticsSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  DailyMessagesChart,
  HourlyActivityChart,
  NewConversationsChart,
  TopicsBreakdownChart,
  WeeklyActivityChart,
} from './Charts.tsx';
import { InlineBanner, KpiCard, PageHeader, SkeletonRows } from './ui.tsx';

function defaultRange(days: number): { fromDate: string; toDate: string } {
  const to = new Date();
  const from = new Date();
  from.setDate(to.getDate() - (days - 1));
  return {
    fromDate: from.toISOString().slice(0, 10),
    toDate: to.toISOString().slice(0, 10),
  };
}

export function AnalyticsView() {
  const initial = defaultRange(30);
  const [fromDate, setFromDate] = useState(initial.fromDate);
  const [toDate, setToDate] = useState(initial.toDate);
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAnalytics({ fromDate, toDate });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת דוחות אנליטיקה.');
    } finally {
      setLoading(false);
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

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title="אנליטיקה ודוחות אמת"
        description="כל המדדים והגרפים מחושבים ישירות ממסד הנתונים ללא נתוני דמה."
        icon={BarChart3}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyPreset(7)}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              7 ימים
            </button>
            <button
              type="button"
              onClick={() => applyPreset(30)}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              30 ימים
            </button>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            />
            <span className="text-xs text-slate-400">עד</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            />
            <button
              type="button"
              onClick={() => void load()}
              className="p-2 bg-teal-700 text-white hover:bg-teal-800 rounded-lg transition-colors"
              title="רענן"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      />

      {error && <InlineBanner type="error" text={error} />}

      {loading && !data ? (
        <div className="nl-card">
          <SkeletonRows rows={6} />
        </div>
      ) : data && (
        <>
          {data.dataNotes.length > 0 && (
            <div className="nl-card bg-slate-50/70 p-4 space-y-1.5 text-xs text-slate-600">
              {data.dataNotes.map((note, idx) => (
                <p key={idx} className="flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 text-teal-700 mt-0.5 shrink-0" />
                  <span>{note}</span>
                </p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <KpiCard label="שיחות חדשות" value={data.kpis.newConversations} tone="teal" />
            <KpiCard label="הודעות נכנסות" value={data.kpis.inboundMessages} />
            <KpiCard label="הודעות יוצאות" value={data.kpis.outboundMessages} />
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

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-7 nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">הודעות נכנסות ויוצאות לפי יום</h3>
              <DailyMessagesChart data={data.dailySeries} />
            </section>
            <section className="lg:col-span-5 nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">שיחות חדשות לאורך זמן</h3>
              <NewConversationsChart data={data.dailySeries} />
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">שעות עומס (פניות נכנסות)</h3>
              <HourlyActivityChart data={data.peakHours} />
            </section>
            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">התפלגות לפי ימי השבוע</h3>
              <WeeklyActivityChart data={data.peakDays} />
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">נושאי פנייה נפוצים</h3>
              <TopicsBreakdownChart data={data.topTopics} />
            </section>

            <section className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">איכות מענה ושגיאות מערכת</h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5">
                  <p className="text-slate-500">תשובות בוט / ידניות</p>
                  <p className="font-mono text-lg font-bold text-slate-900 mt-1 tabular-nums">
                    {data.kpis.botReplies} / {data.kpis.manualReplies}
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5">
                  <p className="text-slate-500">שגיאות מערכת בטווח</p>
                  <p className="font-mono text-lg font-bold text-red-700 mt-1 tabular-nums">
                    {data.kpis.systemErrors}
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5">
                  <p className="text-slate-500">דגימות תגובה (≤ 3 ש׳)</p>
                  <p className="font-mono text-lg font-bold text-slate-900 mt-1 tabular-nums">
                    {data.kpis.responseSamplesCount}{' '}
                    {data.kpis.within3sPercent !== null ? `(${data.kpis.within3sPercent}%)` : ''}
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5">
                  <p className="text-slate-500">תשובות גיבוי / ללא מענה</p>
                  <p className="font-mono text-lg font-bold text-amber-700 mt-1 tabular-nums">
                    {data.kpis.fallbackRepliesCount}
                  </p>
                </div>
              </div>
              {data.unansweredTopics.length > 0 && (
                <div className="pt-2 space-y-1.5 border-t border-slate-100">
                  <p className="text-[11px] font-semibold text-slate-600">נושאים שדרשו גיבוי:</p>
                  {data.unansweredTopics.map((u) => (
                    <div key={u.topic} className="flex items-center justify-between text-xs text-slate-700">
                      <span>{u.topic}</span>
                      <span className="font-mono tabular-nums">{u.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
