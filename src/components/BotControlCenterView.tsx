import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Database,
  FileText,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { NavSection } from './Sidebar.tsx';
import { InlineBanner, KpiCard, PageHeader, SkeletonRows } from './ui.tsx';

interface BotControlCenterViewProps {
  togglingBot: boolean;
  onToggleBot: (nextActive: boolean) => Promise<void> | void;
  onNavigate: (section: NavSection | 'logs') => void;
}

type Snapshot = Awaited<ReturnType<typeof api.getBotControlSnapshot>>;

export function BotControlCenterView({
  togglingBot,
  onToggleBot,
  onNavigate,
}: BotControlCenterViewProps) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmToggleTarget, setConfirmToggleTarget] = useState<boolean | null>(null);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getBotControlSnapshot();
      setSnapshot(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת מרכז השליטה בבוט');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  async function handleConfirmToggle() {
    if (confirmToggleTarget === null) return;
    const next = confirmToggleTarget;
    setConfirmToggleTarget(null);
    await onToggleBot(next);
    await loadSnapshot();
  }

  return (
    <div className="space-y-6 nl-fade-up">
      <PageHeader
        title="מרכז שליטה בבוט"
        description="מצב חי של כל רכיבי הבוט, מדדי עיבוד ושגיאות אחרונות, ושליטה בטוחה עם אישור מפורש."
        icon={Bot}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0c1322] hover:bg-[#131d33] border border-white/[0.08] rounded-xl transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>בדיקת בריאות ורענון</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0c1322] hover:bg-[#131d33] border border-white/[0.08] rounded-xl transition-colors"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>לוגים</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0c1322] hover:bg-[#131d33] border border-white/[0.08] rounded-xl transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>הגדרות</span>
            </button>
          </div>
        }
      />

      {error && <InlineBanner type="error" text={error} />}

      {loading && !snapshot ? (
        <div className="nl-card p-6">
          <SkeletonRows rows={4} />
        </div>
      ) : snapshot ? (
        <>
          {/* What the bot is doing now */}
          <div className="nl-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-sky-500/20">
            <div className="space-y-1.5 min-w-0">
              <div className="flex items-center gap-2">
                <span className={`w-2.5 h-2.5 rounded-full ${snapshot.botActive ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                <h2 className="font-display text-sm font-bold text-white">מה הבוט עושה כרגע?</h2>
              </div>
              <p className="text-sm text-slate-200 leading-relaxed">{snapshot.whatBotIsDoing}</p>
            </div>
            <div className="shrink-0">
              <button
                type="button"
                disabled={togglingBot}
                onClick={() => setConfirmToggleTarget(!snapshot.botActive)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition-colors ${
                  snapshot.botActive
                    ? 'bg-amber-500/15 text-amber-200 border border-amber-500/35 hover:bg-amber-500/25'
                    : 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/35 hover:bg-emerald-500/30'
                }`}
              >
                {snapshot.botActive ? (
                  <>
                    <PauseCircle className="w-4 h-4" />
                    <span>השהה בוט</span>
                  </>
                ) : (
                  <>
                    <PlayCircle className="w-4 h-4" />
                    <span>הפעל בוט</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {confirmToggleTarget !== null && (
            <div className="nl-card p-4 border-amber-500/40 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-amber-100">
                <p className="font-bold">אישור פעולה רגישה</p>
                <p className="mt-0.5 text-amber-200/90">
                  {confirmToggleTarget
                    ? 'האם להפעיל את המענה האוטומטי הגלובלי של הבוט?'
                    : 'האם להשהות את המענה האוטומטי של הבוט לכל הלקוחות?'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleConfirmToggle()}
                  className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-amber-400 text-slate-950 hover:bg-amber-300"
                >
                  אשר פעולה
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmToggleTarget(null)}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-white/[0.15] text-slate-200 hover:bg-white/[0.05]"
                >
                  ביטול
                </button>
              </div>
            </div>
          )}

          {/* KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="ציון בריאות מערכת"
              value={`${snapshot.healthScore}/100`}
              sublabel={snapshot.healthLabel}
              icon={ShieldCheck}
              tone={snapshot.healthScore >= 80 ? 'emerald' : snapshot.healthScore >= 60 ? 'amber' : 'red'}
            />
            <KpiCard
              label="הודעות לקוח שטופלו"
              value={snapshot.counts.processedInbound}
              sublabel={`כשלי עיבוד: ${snapshot.counts.failedMessages}`}
              icon={Activity}
              tone="blue"
            />
            <KpiCard
              label="Fallbacks במנוע AI"
              value={snapshot.counts.fallbacks}
              sublabel={
                snapshot.modules.gemini.lastLatencyMs !== null
                  ? `שיהוי אחרון: ${snapshot.modules.gemini.lastLatencyMs}ms`
                  : 'שיהוי: אין מספיק נתונים'
              }
              icon={Bot}
              tone={snapshot.counts.fallbacks > 0 ? 'amber' : 'teal'}
            />
            <KpiCard
              label="פריטים ממתינים לאישור"
              value={
                snapshot.counts.pendingKnowledgeProposals +
                snapshot.counts.pendingFeedback +
                snapshot.counts.pendingAlerts
              }
              sublabel={`ידע: ${snapshot.counts.pendingKnowledgeProposals} · משוב: ${snapshot.counts.pendingFeedback} · התראות: ${snapshot.counts.pendingAlerts}`}
              icon={AlertTriangle}
              tone={snapshot.counts.failedAlerts > 0 ? 'red' : 'default'}
            />
          </div>

          {/* Modules grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              {
                title: 'חיבור WhatsApp',
                ok: snapshot.modules.whatsapp.healthy,
                statusText: snapshot.modules.whatsapp.healthy ? 'מחובר ותקין' : snapshot.modules.whatsapp.status,
                detail: snapshot.modules.whatsapp.lastError || `אירוע אחרון: ${snapshot.modules.whatsapp.lastEventAt ? snapshot.modules.whatsapp.lastEventAt.slice(11, 16) : 'לא זמין'}`,
              },
              {
                title: 'מנוע Gemini AI',
                ok: snapshot.modules.gemini.configured && !snapshot.modules.gemini.inCooldown && !snapshot.modules.gemini.persistentFailureActive,
                statusText: !snapshot.modules.gemini.configured
                  ? 'לא מוגדר'
                  : snapshot.modules.gemini.inCooldown
                    ? 'Cooldown (429)'
                    : snapshot.modules.gemini.persistentFailureActive
                      ? 'תקלה פעילה'
                      : 'תקין וזמין',
                detail: `בקשות: ${snapshot.modules.gemini.totalRequests} · Timeouts: ${snapshot.modules.gemini.totalTimeouts}`,
              },
              {
                title: 'תשובות מהירות (Fast Reply)',
                ok: snapshot.modules.fastReply.active,
                statusText: 'פעיל',
                detail: snapshot.modules.fastReply.label,
              },
              {
                title: 'זיכרון ושרת',
                ok: snapshot.modules.memory.active,
                statusText: `RSS ${snapshot.modules.memory.rssMb} MB`,
                detail: `Heap ${snapshot.modules.memory.heapMb} MB`,
              },
              {
                title: 'מאגר ידע וגרסאות',
                ok: snapshot.modules.knowledge.active,
                statusText: 'פעיל',
                detail: `הצעות ממתינות לאישור: ${snapshot.modules.knowledge.pendingProposals}`,
              },
              {
                title: 'מסד נתונים SQLite',
                ok: snapshot.modules.database.healthy,
                statusText: snapshot.modules.database.healthy ? 'תקין' : 'נדרשת בדיקה',
                detail: `גודל: ${snapshot.modules.database.sizeKb} KB`,
              },
            ].map((mod) => (
              <div key={mod.title} className="nl-card p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-white flex items-center gap-2">
                    <Database className="w-3.5 h-3.5 text-sky-300" />
                    <span>{mod.title}</span>
                  </h3>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                      mod.ok
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    }`}
                  >
                    {mod.ok ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                    {mod.statusText}
                  </span>
                </div>
                <p className="text-xs text-slate-400 truncate">{mod.detail}</p>
              </div>
            ))}
          </div>

          {/* Active faults & recent errors */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-white">
                תקלות פעילות ({snapshot.activeFaults.length})
              </h3>
              {snapshot.activeFaults.length === 0 ? (
                <p className="text-xs text-emerald-300">אין תקלות מערכת פעילות כרגע.</p>
              ) : (
                <div className="space-y-2">
                  {snapshot.activeFaults.map((f) => (
                    <div key={f.alertKey} className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="font-mono font-semibold text-rose-200">{f.alertKey}</span>
                        <span className="text-rose-300">{f.occurrences}x</span>
                      </div>
                      {f.lastDetail && <p className="text-slate-300 mt-1">{f.lastDetail}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="nl-card p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-white">
                שגיאות אחרונות (מסוננות מסודות)
              </h3>
              {snapshot.recentErrors.length === 0 ? (
                <p className="text-xs text-emerald-300">לא נרשמו שגיאות אחרונות בלוג.</p>
              ) : (
                <div className="space-y-2">
                  {snapshot.recentErrors.map((e) => (
                    <div key={e.id} className="p-3 rounded-xl bg-[#080d17] border border-white/[0.08] text-xs flex justify-between gap-3">
                      <span className="text-slate-200 truncate">{e.title}</span>
                      <span className="font-mono text-slate-500 shrink-0">{e.createdAt.slice(11, 16)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
