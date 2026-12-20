import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Info, RefreshCw } from 'lucide-react';
import type { AnalyticsSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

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

  const maxDaily = Math.max(
    1,
    ...(data?.dailySeries.map((d) => Math.max(d.inboundMessages, d.outboundMessages)) ?? [1])
  );
  const maxHour = Math.max(1, ...(data?.peakHours.map((h) => h.inboundCount) ?? [1]));
  const maxDay = Math.max(1, ...(data?.peakDays.map((d) => d.inboundCount) ?? [1]));

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <BarChart3 className="w-5 h-5 text-teal-700 mt-0.5 shrink-0" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">אנליטיקה ודוחות אמת</h2>
            <p className="text-xs text-slate-500 mt-0.5">כל הנתונים מחושבים ישירות ממסד הנתונים ללא נתוני דמה.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => applyPreset(7)} className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">7 ימים</button>
          <button type="button" onClick={() => applyPreset(30)} className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">30 ימים</button>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg" />
          <span className="text-xs text-slate-400">עד</span>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg" />
          <button type="button" onClick={() => void load()} className="p-2 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer" title="רענן">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700">{error}</div>}

      {loading && !data ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">מחשב נתוני אמת...</div>
      ) : data && (
        <>
          {data.dataNotes.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1 text-xs text-slate-600">
              {data.dataNotes.map((note, idx) => (
                <p key={idx} className="flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 text-teal-700 mt-0.5 shrink-0" />
                  <span>{note}</span>
                </p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { label: 'שיחות חדשות', val: data.kpis.newConversations },
              { label: 'הודעות נכנסות', val: data.kpis.inboundMessages },
              { label: 'הודעות יוצאות', val: data.kpis.outboundMessages },
              { label: 'מנוהלות ע״י הבוט', val: data.kpis.botManagedConversations },
              { label: 'הועברו לנציג', val: data.kpis.handoffConversations },
              { label: 'לקוחות חדשים', val: data.kpis.newCustomers },
              { label: 'לידים (WhatsApp)', val: `${data.kpis.newLeads} (${data.kpis.whatsappLeads})` },
              { label: 'ניסיונות (נקבעו)', val: `${data.kpis.trialRequests} (${data.kpis.scheduledTrials})` },
              { label: 'שיעור המרה', val: data.kpis.conversionRatePercent !== null ? `${data.kpis.conversionRatePercent}%` : 'אין נתונים' },
              {
                label: 'זמן תגובה ממוצע',
                val: data.kpis.avgResponseMs !== null ? `${data.kpis.avgResponseMs}ms` : 'טרם נמדד',
              },
            ].map((item) => (
              <div key={item.label} className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                <p className="text-[11px] text-slate-500">{item.label}</p>
                <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">{item.val}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">הודעות נכנסות ויוצאות לפי יום</h3>
              <div className="h-44 flex items-end gap-1 overflow-x-auto pb-2 border-b border-slate-200">
                {data.dailySeries.map((pt) => (
                  <div key={pt.date} className="flex-1 min-w-[10px] flex flex-col items-center gap-0.5 h-full justify-end" title={`${pt.date}: נכנסות ${pt.inboundMessages}, יוצאות ${pt.outboundMessages}`}>
                    <div className="w-full flex items-end justify-center gap-[1px] h-full">
                      <div className="w-1.5 bg-teal-600 rounded-t" style={{ height: `${Math.max(2, (pt.inboundMessages / maxDaily) * 100)}%` }} />
                      <div className="w-1.5 bg-slate-300 rounded-t" style={{ height: `${Math.max(2, (pt.outboundMessages / maxDaily) * 100)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>{data.range.fromDate}</span>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 bg-teal-600 inline-block rounded-sm" /> נכנסות</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 bg-slate-300 inline-block rounded-sm" /> יוצאות</span>
                </div>
                <span>{data.range.toDate}</span>
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">שעות עומס (פניות נכנסות)</h3>
              <div className="h-44 flex items-end gap-1 border-b border-slate-200 pb-2">
                {data.peakHours.map((h) => (
                  <div key={h.hour} className="flex-1 flex flex-col items-center justify-end h-full gap-1" title={`${String(h.hour).padStart(2, '0')}:00 — ${h.inboundCount} פניות`}>
                    <div className="w-full bg-teal-700/80 rounded-t" style={{ height: `${Math.max(h.inboundCount > 0 ? 8 : 2, (h.inboundCount / maxHour) * 100)}%` }} />
                    {h.hour % 4 === 0 && <span className="text-[10px] font-mono text-slate-500">{h.hour}</span>}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1 text-center pt-1">
                {data.peakDays.map((d) => (
                  <div key={d.dayOfWeek} className="space-y-1">
                    <div className="h-2 bg-slate-100 rounded overflow-hidden">
                      <div className="h-full bg-teal-600" style={{ width: `${(d.inboundCount / maxDay) * 100}%` }} />
                    </div>
                    <p className="text-[10px] text-slate-600">{d.label} ({d.inboundCount})</p>
                  </div>
                ))}
              </div>
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">נושאי פנייה נפוצים (סיווג הודעות אמת)</h3>
              {data.topTopics.length === 0 ? (
                <p className="text-xs text-slate-500">אין הודעות נכנסות בטווח זה.</p>
              ) : (
                <div className="space-y-2">
                  {data.topTopics.map((t) => (
                    <div key={t.topic} className="flex items-center justify-between text-xs border-b border-slate-100 pb-1.5">
                      <span className="text-slate-800">{t.topic}</span>
                      <span className="font-mono font-semibold text-teal-700 tabular-nums">{t.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900">איכות מענה ושגיאות מערכת</h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-slate-500">תשובות בוט / ידניות</p>
                  <p className="font-mono text-base font-bold text-slate-900 mt-1 tabular-nums">{data.kpis.botReplies} / {data.kpis.manualReplies}</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-slate-500">שגיאות מערכת בטווח</p>
                  <p className="font-mono text-base font-bold text-red-700 mt-1 tabular-nums">{data.kpis.systemErrors}</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-slate-500">דגימות תגובה (≤ 3 ש׳)</p>
                  <p className="font-mono text-base font-bold text-slate-900 mt-1 tabular-nums">
                    {data.kpis.responseSamplesCount} {data.kpis.within3sPercent !== null ? `(${data.kpis.within3sPercent}%)` : ''}
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-slate-500">תשובות גיבוי / ללא מענה</p>
                  <p className="font-mono text-base font-bold text-amber-700 mt-1 tabular-nums">{data.kpis.fallbackRepliesCount}</p>
                </div>
              </div>
              {data.unansweredTopics.length > 0 && (
                <div className="pt-2 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-600">נושאים שדרשו גיבוי:</p>
                  {data.unansweredTopics.map((u) => (
                    <div key={u.topic} className="flex items-center justify-between text-xs text-slate-700">
                      <span>{u.topic}</span>
                      <span className="font-mono">{u.count}</span>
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
