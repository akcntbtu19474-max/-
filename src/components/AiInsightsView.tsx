import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  BookOpen,
  Clock,
  Lightbulb,
  MessageSquare,
  RefreshCw,
  TrendingUp,
  UserPlus,
} from 'lucide-react';
import type {
  AiInsightsReport,
  FollowUpSuggestion,
  QualitySummaryReport,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { HourlyActivityChart } from './Charts.tsx';
import { EmptyState, InlineBanner, KpiCard, PageHeader, SkeletonRows } from './ui.tsx';

interface AiInsightsViewProps {
  onOpenConversation: (conversationId: string) => void;
  onOpenLeads: () => void;
  onOpenKnowledge: () => void;
  onOpenMonitoringLogs: () => void;
}

const PRIORITY_LABELS: Record<'high' | 'medium' | 'low', { label: string; cls: string }> = {
  high: { label: 'עדיפות גבוהה', cls: 'text-rose-300' },
  medium: { label: 'עדיפות בינונית', cls: 'text-amber-300' },
  low: { label: 'שיפור כללי', cls: 'text-sky-300' },
};

const AREA_LABELS: Record<string, string> = {
  bot: 'בוט AI',
  sales: 'מכירות ולידים',
  operations: 'תפעול',
  knowledge: 'בסיס ידע',
  arbox: 'Arbox',
};

export function AiInsightsView({
  onOpenConversation,
  onOpenLeads,
  onOpenKnowledge,
  onOpenMonitoringLogs,
}: AiInsightsViewProps) {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [report, setReport] = useState<AiInsightsReport | null>(null);
  const [quality, setQuality] = useState<QualitySummaryReport | null>(null);
  const [followUps, setFollowUps] = useState<{
    suggestions: FollowUpSuggestion[];
    withinAllowedHours: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (rangeDays: number) => {
    setLoading(true);
    setError(null);
    try {
      const [data, qualityData, fuData] = await Promise.all([
        api.getInsights(rangeDays),
        api.getQualityReport(20).catch(() => null),
        api.getFollowUpSuggestions().catch(() => null),
      ]);
      setReport(data);
      setQuality(qualityData);
      setFollowUps(fuData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת דוח התובנות.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(days);
  }, [days, load]);

  return (
    <div className="space-y-6 nl-fade-up">
      <PageHeader
        title="תובנות AI לעסק"
        description="ניתוח נתונים אמיתיים מתוך מסד הנתונים של No Limits Studio — נושאים נפוצים, פערי מענה, לידים שמחכים לטיפול והמלצות מעשיות."
        icon={Lightbulb}
        actions={
          <>
            <div className="flex items-center gap-1 p-1 bg-[#080d17] border border-white/[0.08] rounded-xl">
              {([7, 30, 90] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    days === d
                      ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {d} ימים
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void load(days)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>רענן תובנות</span>
            </button>
          </>
        }
      />

      {error && <InlineBanner type="error" text={error} onDismiss={() => setError(null)} />}

      {loading && !report ? (
        <div className="nl-card">
          <SkeletonRows rows={6} />
        </div>
      ) : (
        report && (
          <>
            {/* Summary KPIs */}
            <section className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
              <KpiCard
                label={`שיחות (${report.rangeDays} ימים)`}
                value={report.totals.conversations}
                sublabel={`${report.totals.inboundMessages} נכנסות · ${report.totals.outboundMessages} יוצאות`}
                icon={MessageSquare}
                tone="blue"
              />
              <KpiCard
                label="לידים דורשי טיפול"
                value={report.totals.staleLeads}
                sublabel={`מתוך ${report.totals.leads} לידים`}
                icon={UserPlus}
                tone={report.totals.staleLeads > 0 ? 'amber' : 'emerald'}
                onClick={onOpenLeads}
              />
              <KpiCard
                label="העברות לנציג"
                value={report.totals.handoffCount}
                sublabel="שיחות שעברו לטיפול אנושי"
                icon={TrendingUp}
                tone="violet"
              />
              <KpiCard
                label="תשובות גיבוי (Fallback)"
                value={report.totals.fallbackCount}
                sublabel="נושאים לחיזוק בסיס ידע"
                icon={BookOpen}
                tone={report.totals.fallbackCount > 0 ? 'amber' : 'teal'}
                onClick={onOpenKnowledge}
              />
              <KpiCard
                label="שגיאות ובקשות פתוחות"
                value={report.totals.errorsCount}
                sublabel={`${report.totals.pendingFreezeCount} הקפאות · ${report.totals.overdueTasksCount ?? 0} משימות באיחור`}
                icon={AlertTriangle}
                tone={report.totals.errorsCount > 0 ? 'red' : 'emerald'}
                onClick={onOpenMonitoringLogs}
              />
            </section>

            {/* Bot Quality & Opt-Out-Safe Follow-Up Queue Summary */}
            <section className="nl-card p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                    איכות שיחות ומעקב לידים
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {quality?.disclaimer ??
                      'הציון מעריך אך ורק את איכות המענה של הבוט ותהליך השירות — ואינו ציון של הלקוח.'}
                  </p>
                </div>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {quality ? `מדגם: ${quality.sampleSize} שיחות` : 'טוען נתונים'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5 space-y-1">
                  <p className="text-slate-400">ציון איכות מענה ממוצע</p>
                  <p className="font-mono text-xl font-bold text-slate-100 tabular-nums">
                    {quality && quality.averageScore !== null
                      ? `${quality.averageScore} / 100`
                      : 'לא זמין'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {quality && quality.sampleSize > 0
                      ? 'מחושב מ-10 מדדים אמיתיים מתוך השיחות'
                      : 'טרם הצטברו שיחות מדורגות במסד הנתונים'}
                  </p>
                </div>

                <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5 space-y-1">
                  <p className="text-slate-400">טיוטות מעקב לידים (לקריאה בלבד)</p>
                  <p className="font-mono text-xl font-bold text-slate-100 tabular-nums">
                    {followUps
                      ? `${followUps.suggestions.filter((s) => s.eligible).length} זמינות · ${followUps.suggestions.filter((s) => !s.eligible).length} חסומות`
                      : 'לא זמין'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {followUps
                      ? followUps.withinAllowedHours
                        ? 'כעת בתוך שעות פעילות מותרות (א׳–ו׳ 09:00–20:00) · ללא שליחה אוטומטית'
                        : 'מחוץ לשעות השליחה המותרות בישראל · אין שליחה אוטומטית'
                      : 'מכבד Opt-out, השתלטות ידנית וזמני השהיה'}
                  </p>
                </div>

                <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5 space-y-1">
                  <p className="text-slate-400">אירועי איכות שזוהו</p>
                  <p className="font-mono text-xl font-bold text-slate-100 tabular-nums">
                    {quality ? quality.issues.length : 'לא זמין'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    שיחות לא נענות, חזרות, גיבויים, תשובות ארוכות ותלונות
                  </p>
                </div>
              </div>

              {quality && quality.issues.length > 0 && (
                <div className="border-t border-white/[0.06] pt-3 space-y-2">
                  <p className="text-[11px] font-semibold text-slate-300">נושאים מובילים לבדיקה</p>
                  <ul className="divide-y divide-white/[0.06] text-xs">
                    {quality.issues.slice(0, 4).map((iss) => (
                      <li key={iss.id} className="py-2 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <span
                            className={`font-semibold ${
                              iss.severity === 'high'
                                ? 'text-rose-300'
                                : iss.severity === 'medium'
                                  ? 'text-amber-300'
                                  : 'text-sky-300'
                            }`}
                          >
                            {iss.title}
                          </span>
                          <p className="text-[11px] text-slate-400 mt-0.5">{iss.detail}</p>
                        </div>
                        {iss.conversationId && (
                          <button
                            type="button"
                            onClick={() => onOpenConversation(iss.conversationId!)}
                            className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 whitespace-nowrap shrink-0"
                          >
                            פתח שיחה
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Trends (Positive / Negative) */}
            {report.trends && report.trends.length > 0 && (
              <section className="nl-card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                    מגמות מול התקופה הקודמת ({report.rangeDays} ימים קודמים)
                  </h3>
                  <span className="text-[11px] text-slate-400">חיוביות ושליליות על בסיס נתוני אמת</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
                  {report.trends.map((tr) => {
                    const cls =
                      tr.sentiment === 'positive'
                        ? 'text-emerald-400'
                        : tr.sentiment === 'negative'
                          ? 'text-rose-400'
                          : 'text-slate-400';
                    const sign = tr.delta > 0 ? '+' : '';
                    return (
                      <div
                        key={tr.metric}
                        className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5 space-y-1"
                      >
                        <p className="text-slate-400">{tr.label}</p>
                        <p className="font-mono text-lg font-bold text-slate-100 tabular-nums">
                          {tr.current}
                        </p>
                        <p className={`font-mono text-[11px] tabular-nums ${cls}`}>
                          {tr.delta === 0
                            ? 'ללא שינוי'
                            : tr.deltaPercent !== null
                              ? `${sign}${tr.deltaPercent}% (${sign}${tr.delta})`
                              : `${sign}${tr.delta} (ללא בסיס קודם)`}
                        </p>
                        <p className="text-[10px] text-slate-500 leading-snug">{tr.evidence}</p>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Anomalies & Registration Drop-offs */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <section className="nl-card overflow-hidden">
                <div className="px-5 py-4 border-b border-white/[0.08]">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    חריגות הדורשות תשומת לב ({report.anomalies?.length ?? 0})
                  </h3>
                </div>
                {!report.anomalies || report.anomalies.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">לא זוהו חריגות חריפות בטווח הנבחר.</p>
                ) : (
                  <div className="divide-y divide-white/[0.06] text-xs">
                    {report.anomalies.map((an) => (
                      <div key={an.id} className="px-5 py-3.5 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-semibold ${
                              an.severity === 'high'
                                ? 'text-rose-300'
                                : an.severity === 'medium'
                                  ? 'text-amber-300'
                                  : 'text-sky-300'
                            }`}
                          >
                            {an.severity === 'high' ? 'חריגה גבוהה' : an.severity === 'medium' ? 'לתשומת לב' : 'עדכון'}
                          </span>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] text-slate-400">{an.evidence}</span>
                        </div>
                        <p className="font-semibold text-slate-100">{an.title}</p>
                        <p className="text-slate-400">{an.detail}</p>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="nl-card overflow-hidden">
                <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    נקודות עצירה בתהליך ההרשמה
                  </h3>
                  <button
                    type="button"
                    onClick={onOpenLeads}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-sky-200"
                  >
                    <span>לפייפליין</span>
                    <ArrowUpLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
                {!report.dropOffPoints || report.dropOffPoints.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">אין כרגע לידים פתוחים לניתוח נקודות עצירה.</p>
                ) : (
                  <div className="p-5 space-y-3">
                    {report.dropOffPoints.map((dp) => (
                      <div key={dp.stage} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-200 font-medium">{dp.label}</span>
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            <strong className="text-slate-100">{dp.count}</strong> · {dp.shareOfOpenPercent}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-800/80 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-amber-400/85"
                            style={{ width: `${Math.max(5, Math.min(100, dp.shareOfOpenPercent))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Prioritized Recommendations */}
            <section className="nl-card overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                    המלצות מעשיות לפי סדר עדיפות
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    מבוסס אך ורק על נתונים מאומתים מהמערכת — ללא מדדים מומצאים.
                  </p>
                </div>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  עודכן: {formatDateTime(report.generatedAt)}
                </span>
              </div>

              {report.recommendations.length === 0 ? (
                <EmptyState
                  icon={Lightbulb}
                  title="אין המלצות דחופות כרגע"
                  description="ברגע שיצטברו שיחות, לידים או שגיאות בטווח הזמן הנבחר, יופיעו כאן המלצות מבוססות נתונים."
                />
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {report.recommendations.map((rec) => {
                    const p = PRIORITY_LABELS[rec.priority];
                    return (
                      <div key={rec.id} className="p-5 flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className={`font-semibold ${p.cls}`}>{p.label}</span>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-slate-400">{AREA_LABELS[rec.area] ?? rec.area}</span>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] text-slate-400">{rec.evidence}</span>
                        </div>
                        <p className="text-sm font-semibold text-slate-100">{rec.title}</p>
                        <p className="text-xs text-slate-400 leading-relaxed">{rec.description}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Topics & Peak Hours */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <section className="lg:col-span-5 nl-card p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    הנושאים הנפוצים ביותר
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    {report.peakDay ? `יום שיא: ${report.peakDay.label}` : 'אין מספיק נתונים'}
                  </span>
                </div>
                {report.topTopics.length === 0 ? (
                  <p className="text-xs text-slate-500 py-8 text-center">
                    טרם הצטברו מספיק הודעות לניתוח נושאים.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {report.topTopics.map((t, idx) => (
                      <div key={t.topic} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="text-slate-200 font-medium truncate">{t.topic}</span>
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                            <strong className="text-slate-100">{t.count}</strong> · {t.sharePercent}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-800/80 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              idx === 0 ? 'bg-sky-400' : idx === 1 ? 'bg-violet-400' : 'bg-teal-400/80'
                            }`}
                            style={{ width: `${Math.max(4, Math.min(100, t.sharePercent))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="lg:col-span-7 nl-card p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    שעות פעילות ושיא פניות
                  </h3>
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-400 font-mono tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-sky-400" />
                    {report.peakHour
                      ? `${String(report.peakHour.hour).padStart(2, '0')}:00 (${report.peakHour.count})`
                      : 'אין נתון'}
                  </span>
                </div>
                <HourlyActivityChart data={report.peakHours} />
              </section>
            </div>

            {/* Privacy-Preserving Aggregated Conversation Analytics */}
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="nl-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.08]">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    התנגדויות נפוצות (מצטבר)
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">ניתוח אנונימי ללא שמות או מספרי טלפון.</p>
                </div>
                {!report.objectionsBreakdown || report.objectionsBreakdown.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">לא זוהו דפוסי התנגדות בולטים בטווח הנבחר.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06] text-xs">
                    {report.objectionsBreakdown.map((o) => (
                      <li key={o.label} className="px-5 py-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-100">{o.label}</span>
                          <span className="font-mono text-amber-300 font-semibold tabular-nums">{o.count}</span>
                        </div>
                        {o.note && <p className="text-[11px] text-slate-400 leading-snug">{o.note}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="nl-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.08]">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    סיבות לאי-הצטרפות
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">מוצג רק כאשר הלקוח ציין סיבה מפורשת.</p>
                </div>
                {!report.nonJoinReasons || report.nonJoinReasons.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">לא נרשמו סיבות מפורשות לאי-הצטרפות בטווח זה.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06] text-xs">
                    {report.nonJoinReasons.map((r) => (
                      <li key={r.label} className="px-5 py-3 flex items-center justify-between gap-2">
                        <span className="text-slate-200">{r.label}</span>
                        <span className="font-mono text-rose-300 font-semibold tabular-nums shrink-0">{r.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="nl-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.08]">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    שאלות חוזרות (אנונימי)
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">דפוסי שאלות לשיפור הבוט ובסיס הידע.</p>
                </div>
                {!report.recurringQuestions || report.recurringQuestions.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">לא זוהו מקבצי שאלות חוזרות בטווח הנבחר.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06] text-xs">
                    {report.recurringQuestions.map((q) => (
                      <li key={q.label} className="px-5 py-3 flex items-center justify-between gap-2">
                        <span className="text-slate-200">{q.label}</span>
                        <span className="font-mono text-sky-300 font-semibold tabular-nums shrink-0">{q.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* Weak Topics & KB Suggestions */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <section className="nl-card overflow-hidden">
                <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    נושאים עם חוסר מענה / Fallback
                  </h3>
                  <button
                    type="button"
                    onClick={onOpenKnowledge}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-sky-200"
                  >
                    <span>בסיס הידע</span>
                    <ArrowUpLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
                {report.weakTopics.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">לא זוהו נושאים חלשים חוזרים בטווח הנבחר.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06] text-xs">
                    {report.weakTopics.map((wt) => (
                      <li key={wt.topic} className="px-5 py-3.5 flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <p className="font-semibold text-slate-100">{wt.topic}</p>
                          <p className="text-slate-400">{wt.note}</p>
                        </div>
                        <span className="font-mono text-amber-300 font-semibold tabular-nums shrink-0">
                          {wt.count} מופעים
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="nl-card overflow-hidden">
                <div className="px-5 py-4 border-b border-white/[0.08]">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    הצעות לעדכון בסיס הידע של הסטודיו
                  </h3>
                </div>
                {report.knowledgeSuggestions.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">אין הצעות עדכון פתוחות כרגע.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06] text-xs text-slate-300">
                    {report.knowledgeSuggestions.map((s, idx) => (
                      <li key={idx} className="px-5 py-3.5 leading-relaxed">
                        {s}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Leads needing attention & Conversations to improve */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <section className="nl-card overflow-hidden">
                <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    לידים שממתינים לטיפול ({report.leadsNeedingAttention.length})
                  </h3>
                  <button
                    type="button"
                    onClick={onOpenLeads}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-sky-200"
                  >
                    <span>לניהול לידים</span>
                    <ArrowUpLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
                {report.leadsNeedingAttention.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">כל הלידים הפתוחים מעודכנים — אין חריגות זמן.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06] text-xs">
                    {report.leadsNeedingAttention.map((l) => (
                      <li key={l.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-100 truncate">{l.fullName}</p>
                          <p className="text-slate-400 truncate mt-0.5">{l.reason}</p>
                        </div>
                        <span className="font-mono text-amber-300 font-semibold tabular-nums shrink-0">
                          {l.hoursSinceUpdate} ש׳
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="nl-card overflow-hidden">
                <div className="px-5 py-4 border-b border-white/[0.08]">
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    שיחות שמומלץ לבדוק ולשפר ({report.conversationsToImprove.length})
                  </h3>
                </div>
                {report.conversationsToImprove.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">לא אותרו שיחות חריגות הדורשות בדיקה מיוחדת.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.06] text-xs">
                    {report.conversationsToImprove.map((c) => (
                      <li key={c.conversationId}>
                        <button
                          type="button"
                          onClick={() => onOpenConversation(c.conversationId)}
                          className="w-full text-right px-5 py-3.5 hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-100 truncate">{c.contactName}</p>
                            <p className="text-slate-400 truncate mt-0.5">{c.reason}</p>
                          </div>
                          <span className="font-mono text-slate-400 tabular-nums shrink-0">
                            {c.messageCount} הוד׳
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Recurring errors */}
            <section className="nl-card overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-100">
                  תקלות חוזרות ({report.recurringErrors.length})
                </h3>
                <button
                  type="button"
                  onClick={onOpenMonitoringLogs}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-sky-200"
                >
                  <span>ליומן מערכת</span>
                  <ArrowUpLeft className="w-3.5 h-3.5" />
                </button>
              </div>
              {report.recurringErrors.length === 0 ? (
                <p className="p-5 text-xs text-slate-400">לא זוהו תקלות חוזרות בטווח הנבחר.</p>
              ) : (
                <div className="divide-y divide-white/[0.06] text-xs">
                  {report.recurringErrors.map((err, idx) => (
                    <div key={`${err.title}-${idx}`} className="px-5 py-3.5 flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold text-rose-300">{err.title}</p>
                        {err.sampleDetail && (
                          <p className="text-slate-400 truncate max-w-2xl">{err.sampleDetail}</p>
                        )}
                      </div>
                      <div className="text-left font-mono tabular-nums shrink-0 space-y-0.5">
                        <p className="text-rose-200 font-semibold">{err.count} מופעים</p>
                        <p className="text-[11px] text-slate-500">{formatDateTime(err.lastOccurredAt)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Honest data notes */}
            {report.dataNotes.length > 0 && (
              <section className="nl-card px-5 py-4 space-y-1.5 text-xs text-slate-400">
                <p className="font-semibold text-slate-300">הערות שקיפות על הנתונים</p>
                {report.dataNotes.map((note, idx) => (
                  <p key={idx}>· {note}</p>
                ))}
              </section>
            )}
          </>
        )
      )}
    </div>
  );
}
