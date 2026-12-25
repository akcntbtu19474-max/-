import { useCallback, useEffect, useState } from 'react';
import {
  Eye,
  Play,
  RefreshCw,
  ShieldCheck,
  TestTube2,
  Workflow,
} from 'lucide-react';
import type { AutomationLogRecord, AutomationRuleRecord } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { EmptyState, InlineBanner, PageHeader, SkeletonRows } from './ui.tsx';

export function AutomationsView() {
  const [rules, setRules] = useState<AutomationRuleRecord[]>([]);
  const [logs, setLogs] = useState<AutomationLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [draftThresholds, setDraftThresholds] = useState<Record<string, number>>({});
  const [draftCooldowns, setDraftCooldowns] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesRes, logsRes] = await Promise.all([
        api.listAutomations(),
        api.listAutomationLogs(60),
      ]);
      setRules(rulesRes.rules);
      setLogs(logsRes.logs);
      const tMap: Record<string, number> = {};
      const cMap: Record<string, number> = {};
      for (const r of rulesRes.rules) {
        tMap[r.ruleKey] = r.thresholdValue;
        cMap[r.ruleKey] = r.cooldownHours;
      }
      setDraftThresholds(tMap);
      setDraftCooldowns(cMap);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת האוטומציות.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleToggle(rule: AutomationRuleRecord) {
    setBusyKey(rule.ruleKey);
    setFeedback(null);
    try {
      const res = await api.updateAutomation(rule.ruleKey, { enabled: !rule.enabled });
      setRules((prev) => prev.map((r) => (r.ruleKey === rule.ruleKey ? res.rule : r)));
      setFeedback({
        type: 'success',
        text: `${res.rule.title} ${res.rule.enabled ? 'הופעלה' : 'הושבתה'}.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בעדכון האוטומציה.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveLimits(rule: AutomationRuleRecord) {
    setBusyKey(rule.ruleKey);
    setFeedback(null);
    try {
      const res = await api.updateAutomation(rule.ruleKey, {
        thresholdValue: Number(draftThresholds[rule.ruleKey] ?? rule.thresholdValue),
        cooldownHours: Number(draftCooldowns[rule.ruleKey] ?? rule.cooldownHours),
      });
      setRules((prev) => prev.map((r) => (r.ruleKey === rule.ruleKey ? res.rule : r)));
      setFeedback({ type: 'success', text: `ערכי הסף עבור "${res.rule.title}" נשמרו.` });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשמירת ערכי סף.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handlePreview(rule: AutomationRuleRecord) {
    setBusyKey(rule.ruleKey);
    setFeedback(null);
    try {
      const res = await api.previewAutomation(rule.ruleKey);
      setFeedback({
        type: 'info',
        text: `תצוגה מקדימה (ללא שמירה וללא שליחה): ${res.summary} · התאמות: ${res.matchedCount} · פעולה צפויה: ${res.wouldPerformAction}`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת תצוגה מקדימה.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRun(rule: AutomationRuleRecord, dryRun: boolean) {
    setBusyKey(rule.ruleKey);
    setFeedback(null);
    try {
      const res = await api.runAutomation(rule.ruleKey, dryRun);
      setRules((prev) => prev.map((r) => (r.ruleKey === rule.ruleKey ? res.rule : r)));
      const logsRes = await api.listAutomationLogs(60);
      setLogs(logsRes.logs);
      setFeedback({
        type: res.ok ? (res.matchedCount > 0 ? 'info' : 'success') : 'error',
        text: `${dryRun ? 'בדיקה יבשה' : 'הרצה'}: ${res.summary}${
          res.duplicate ? ' (תועד כבר באותו חלון מניעת כפילות)' : ''
        }${res.alertEnqueued ? ' · התראה נוספה לתור המנהלים.' : ''}`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בהרצת האוטומציה.' });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-6 nl-fade-up">
      <PageHeader
        title="מנוע אוטומציות חכמות"
        description="חוקים פנימיים שמנטרים לידים, שיחות תקועות, בקשות הקפאה ותקלות מערכת — ומעדכנים את המנהלים בלבד."
        icon={Workflow}
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-white/[0.08] rounded-xl transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>רענן</span>
          </button>
        }
      />

      <div className="rounded-xl border border-teal-500/25 bg-teal-500/10 px-4 py-3 text-xs text-teal-200 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-teal-300" />
        <span>
          מדיניות בטיחות פעילה: מנוע האוטומציות שולח התראות פנימיות לצוות הניהול בלבד עם מניעת כפילויות (<span className="font-mono">event_key</span>). הוא <strong>לעולם אינו שולח הודעות שיווקיות או יזומות ללקוחות</strong>.
        </span>
      </div>

      {feedback && (
        <InlineBanner type={feedback.type} text={feedback.text} onDismiss={() => setFeedback(null)} />
      )}

      {loading && rules.length === 0 ? (
        <div className="nl-card">
          <SkeletonRows rows={5} />
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {rules.map((rule) => {
            const isBusy = busyKey === rule.ruleKey;
            const thresholdVal = draftThresholds[rule.ruleKey] ?? rule.thresholdValue;
            const cooldownVal = draftCooldowns[rule.ruleKey] ?? rule.cooldownHours;
            const changed =
              thresholdVal !== rule.thresholdValue || cooldownVal !== rule.cooldownHours;

            return (
              <section key={rule.ruleKey} className="nl-card p-5 space-y-4 flex flex-col justify-between">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
                        {rule.title}
                      </h3>
                      <p className="text-xs text-slate-400 leading-relaxed">{rule.description}</p>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggle(rule)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                        rule.enabled
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                          : 'bg-slate-800 text-slate-400 border border-white/[0.08] hover:text-slate-200'
                      }`}
                    >
                      {rule.enabled ? 'פעיל' : 'כבוי'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                    <span>טריגר: <strong className="text-slate-200">{rule.triggerLabel}</strong></span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span>פעולה: <strong className="text-sky-300">{rule.actionLabel}</strong></span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-3 border-t border-white/[0.06]">
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-400 block">סף הפעלה ({rule.thresholdUnit})</span>
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={thresholdVal}
                      onChange={(e) =>
                        setDraftThresholds((prev) => ({
                          ...prev,
                          [rule.ruleKey]: Number(e.target.value),
                        }))
                      }
                      className="nl-input w-full px-3 py-1.5 text-xs font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-400 block">השהיה בין התראות (שעות)</span>
                    <input
                      type="number"
                      min={1}
                      max={168}
                      value={cooldownVal}
                      onChange={(e) =>
                        setDraftCooldowns((prev) => ({
                          ...prev,
                          [rule.ruleKey]: Number(e.target.value),
                        }))
                      }
                      className="nl-input w-full px-3 py-1.5 text-xs font-mono tabular-nums"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {rule.lastRunAt ? `הורץ: ${formatDateTime(rule.lastRunAt)}` : 'טרם הורץ'} ·{' '}
                    {rule.totalTriggeredCount} התרעות
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {changed && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSaveLimits(rule)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-lg transition-colors disabled:opacity-50"
                      >
                        שמור
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handlePreview(rule)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-200 bg-teal-500/10 hover:bg-teal-500/20 border border-teal-400/25 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>תצוגה מקדימה</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleRun(rule, true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <TestTube2 className="w-3.5 h-3.5" />
                      <span>הרץ בדיקה</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || !rule.enabled}
                      onClick={() => void handleRun(rule, false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 rounded-lg transition-colors disabled:opacity-40"
                    >
                      <Play className="w-3 h-3" />
                      <span>הפעל עכשיו</span>
                    </button>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Logs */}
      <section className="nl-card overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <h3 className="font-display text-sm sm:text-base font-bold text-slate-100">
            יומן הרצות אוטומציות ({logs.length})
          </h3>
        </div>
        {logs.length === 0 ? (
          <EmptyState
            icon={Workflow}
            title="אין עדיין היסטוריית הרצות"
            description="לחץ על 'הרץ בדיקה' באחד החוקים למעלה כדי לבחון את מצב הנתונים בזמן אמת."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#080d17] text-slate-400 border-b border-white/[0.08]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">מועד</th>
                  <th className="px-4 py-2.5 font-semibold">חוק</th>
                  <th className="px-4 py-2.5 font-semibold">תוצאה</th>
                  <th className="px-4 py-2.5 font-semibold">התאמות</th>
                  <th className="px-4 py-2.5 font-semibold">התראה</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-200 whitespace-nowrap">
                      {rules.find((r) => r.ruleKey === log.ruleKey)?.title ?? log.ruleKey}
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">{log.summary}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-sky-300 font-semibold">
                      {log.matchedCount}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span
                        className={
                          log.alertEnqueued
                            ? 'text-amber-300 font-semibold'
                            : 'text-slate-500'
                        }
                      >
                        {log.alertEnqueued ? 'נשלחה למנהלים' : 'תיעוד בלבד'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
