import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Link2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  BackupFileInfo,
  DatabaseHealthDiagnostics,
  HealthDimensionStatus,
  MonitoringSnapshot,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime, formatUptime } from '../lib/formatters.ts';
import { Modal } from './Modal.tsx';
import { KpiCard } from './ui.tsx';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDurationSeconds(seconds: number | null): string {
  if (seconds === null) return 'אין נתון';
  if (seconds < 60) return `לפני ${seconds} שנ׳`;
  if (seconds < 3600) return `לפני ${Math.floor(seconds / 60)} דק׳`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `לפני ${h} ש׳ ו-${m} דק׳`;
}

function getDimensionStyle(status: HealthDimensionStatus) {
  if (status === 'healthy') {
    return {
      label: 'תקין',
      textClass: 'text-emerald-300',
      cardClass: 'border-emerald-500/25 bg-[#0c1322]',
      dotClass: 'bg-emerald-400',
    };
  }
  if (status === 'degraded') {
    return {
      label: 'חלקי / התראה',
      textClass: 'text-amber-300',
      cardClass: 'border-amber-500/30 bg-amber-500/5',
      dotClass: 'bg-amber-400',
    };
  }
  if (status === 'unhealthy') {
    return {
      label: 'תקלה',
      textClass: 'text-rose-300',
      cardClass: 'border-rose-500/35 bg-rose-500/5',
      dotClass: 'bg-rose-400',
    };
  }
  return {
    label: 'לא ידוע',
    textClass: 'text-slate-400',
    cardClass: 'border-white/[0.08] bg-[#0c1322]',
    dotClass: 'bg-slate-500',
  };
}

interface MonitoringViewProps {
  onOpenLogs: () => void;
  onOpenWhatsApp: () => void;
  onOpenConversations?: () => void;
}

export function MonitoringView({
  onOpenLogs,
  onOpenWhatsApp,
  onOpenConversations,
}: MonitoringViewProps) {
  const [snapshot, setSnapshot] = useState<MonitoringSnapshot | null>(null);
  const [dbHealth, setDbHealth] = useState<DatabaseHealthDiagnostics | null>(null);
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [errorSearch, setErrorSearch] = useState('');
  const [confirmRestore, setConfirmRestore] = useState<BackupFileInfo | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<BackupFileInfo | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, b, dh] = await Promise.all([
        api.getMonitoring(),
        api.listBackups(),
        api.getDbHealth().catch(() => null),
      ]);
      setSnapshot(m);
      setBackups(b.backups);
      setDbHealth(dh);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת נתוני ניטור.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreateBackup() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.createBackup('manual');
      setBackups(res.backups);
      setFeedback({ type: 'success', text: `נוצר גיבוי מאובטח חדש: ${res.backup.fileName}` });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה ביצירת גיבוי.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRestore() {
    if (!confirmRestore) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.restoreBackup(confirmRestore.fileName);
      setConfirmRestore(null);
      setBackups(res.backups);
      setFeedback({
        type: 'success',
        text: `השחזור הושלם מתוך ${res.restoredFrom}. נוצר גיבוי בטיחות אוטומטי: ${res.safetyBackup.fileName}`,
      });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשחזור הגיבוי.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      const res = await api.deleteBackup(confirmDelete.fileName);
      setConfirmDelete(null);
      setBackups(res.backups);
      setFeedback({ type: 'success', text: 'קובץ הגיבוי נמחק.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה במחיקת גיבוי.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload(fileName: string) {
    try {
      await api.downloadBackup(fileName);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בהורדת קובץ הגיבוי.' });
    }
  }

  async function handleExportLogs() {
    try {
      await api.exportData('logs', 'csv');
      setFeedback({ type: 'success', text: 'יומן הפעילות יוצא ל-CSV.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בייצוא יומן.' });
    }
  }

  const sm = snapshot?.serverMetrics;
  const filteredErrors = (snapshot?.recentErrors ?? []).filter((err) => {
    if (!errorSearch.trim()) return true;
    const q = errorSearch.trim().toLowerCase();
    return (
      err.title.toLowerCase().includes(q) ||
      (err.details?.toLowerCase().includes(q) ?? false)
    );
  });

  return (
    <div className="space-y-6 nl-fade-up">
      <div className="nl-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-400/20 text-sky-300 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-100">
              מרכז שליטה, ניטור וגיבויים
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              מדדי שרת אמיתיים, ביצועי Gemini, חיבורי WhatsApp ו-Arbox, יומן שגיאות וגיבויי SQLite.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onOpenWhatsApp} className="px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-white/[0.08] rounded-xl transition-colors">ניהול WhatsApp</button>
          <button type="button" onClick={onOpenLogs} className="px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-white/[0.08] rounded-xl transition-colors">יומן מלא</button>
          <button type="button" onClick={() => void handleExportLogs()} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-white/[0.08] rounded-xl transition-colors">
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>רענן</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className={`px-4 py-3 rounded-xl border text-xs sm:text-sm ${feedback.type === 'success' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200' : 'bg-rose-500/10 border-rose-500/30 text-rose-200'}`}>
          {feedback.text}
        </div>
      )}

      {loading && !snapshot ? (
        <div className="nl-card p-8 text-center text-sm text-slate-400">טוען נתוני ניטור...</div>
      ) : snapshot && (
        <>
          {/* Real Server, Gemini & Arbox Metrics */}
          {sm && (
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <KpiCard
                label="זיכרון שרת (RSS / Heap)"
                value={`${sm.memoryRssMb} MB`}
                sublabel={`Heap ${sm.memoryHeapUsedMb}/${sm.memoryHeapTotalMb} MB · ${sm.nodeVersion}`}
                icon={Cpu}
                tone="blue"
              />
              <KpiCard
                label="ביצועי Gemini AI"
                value={sm.geminiAvgLatencyMs !== null ? `${sm.geminiAvgLatencyMs} ms` : '—'}
                sublabel={`${sm.geminiTotalRequests} בקשות · ${sm.geminiFallbackCount} Fallbacks`}
                icon={Bot}
                tone="violet"
              />
              <KpiCard
                label="סטטוס Arbox & הקפאות"
                value={sm.arboxPendingFreezeCount}
                sublabel={`בקשות פתוחות · ${sm.arboxErrorCount} שגיאות · ${sm.arboxSyncedSessionsCount} אימונים`}
                icon={Link2}
                tone={sm.arboxErrorCount > 0 ? 'amber' : 'teal'}
              />
              <KpiCard
                label="יציבות WhatsApp"
                value={formatUptime(sm.uptimeSeconds)}
                sublabel={`ניסיונות חיבור: ${sm.waReconnectAttemptsRecent}`}
                icon={Activity}
                tone="emerald"
              />
            </section>
          )}

          {(() => {
            const overall = getDimensionStyle(snapshot.overallStatus);
            return (
              <div className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 ${overall.cardClass}`}>
                <div className="flex items-center gap-2.5">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${overall.dotClass}`} />
                  <div>
                    <p className={`text-sm font-bold ${overall.textClass}`}>
                      סטטוס מערכת כולל: {snapshot.overallStatus === 'healthy' ? 'כל רכיבי הליבה תקינים' : snapshot.overallStatus === 'degraded' ? 'פעולה חלקית — קיימות התראות לבדיקה' : 'זוהו תקלות ברכיבים קריטיים'}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                      זמן פעילות: {formatUptime(snapshot.health.serverUptimeSeconds)} · תור פעיל: {snapshot.health.pendingQueueCount} · תקועים: {snapshot.stuckQueueCount}
                    </p>
                  </div>
                </div>
                {snapshot.dbOk && snapshot.overallStatus === 'healthy' && (
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                )}
              </div>
            );
          })()}

          {(snapshot.activeManualTakeoverCount > 0 || snapshot.skippedManualInboundLast24h > 0) && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 text-sm text-amber-200 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-300" />
                <div>
                  <p className="font-semibold">
                    {snapshot.activeManualTakeoverCount} מתוך {snapshot.totalConversationsCount} שיחות נמצאות במצב טיפול אנושי
                  </p>
                  <p className="text-xs mt-0.5 text-amber-200/80">
                    {snapshot.skippedManualInboundLast24h > 0
                      ? `ב-24 השעות האחרונות דולגו ${snapshot.skippedManualInboundLast24h} הודעות נכנסות כי השיחות היו בטיפול אנושי.`
                      : 'להחזרת מענה אוטומטי ניתן לפתוח את מסך השיחות.'}
                  </p>
                </div>
              </div>
              {onOpenConversations && (
                <button
                  type="button"
                  onClick={onOpenConversations}
                  className="px-3 py-1.5 text-xs font-semibold bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg shrink-0"
                >
                  פתח שיחות
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {snapshot.dimensions.map((dim) => {
              const badge = getDimensionStyle(dim.status);
              return (
                <div key={dim.key} className={`border rounded-xl p-4 space-y-1.5 ${badge.cardClass}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-200">{dim.label}</p>
                    <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${badge.textClass}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`} />
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">{dim.detail}</p>
                </div>
              );
            })}
          </div>

          <div className="nl-card p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5 text-slate-400">
              <p className="font-semibold text-slate-200">מדדי צינור הודעות ושרידות</p>
              <p>הודעה נכנסת אחרונה: <span className="font-mono tabular-nums text-slate-200">{formatDateTime(snapshot.health.lastInboundMessageAt)}</span> ({formatDurationSeconds(snapshot.timeSinceLastInboundSeconds)})</p>
              <p>הודעה יוצאת אחרונה: <span className="font-mono tabular-nums text-slate-200">{formatDateTime(snapshot.lastOutboundMessageAt)}</span> ({formatDurationSeconds(snapshot.timeSinceLastOutboundSeconds)})</p>
              <p>הודעות בהמתנה: <span className="font-mono tabular-nums font-semibold text-slate-200">{snapshot.unfinishedMessagesCount}</span> · כשלי עיבוד (24 ש׳): <span className="font-mono tabular-nums font-semibold text-slate-200">{snapshot.failedMessagesCount}</span></p>
              <p>כשלי התראות / תבניות: <span className="font-mono tabular-nums text-slate-200">{snapshot.failedAlertsCount} / {snapshot.failedTemplateSendsCount}</span> · כשלי Gemini רצופים: <span className="font-mono tabular-nums text-slate-200">{snapshot.geminiConsecutiveFailures}</span></p>
              <p>גודל DB: <span className="font-mono tabular-nums text-slate-200">{formatBytes(snapshot.dbSizeBytes)}</span> · גיבוי אחרון: <span className="font-mono tabular-nums text-slate-200">{formatDateTime(snapshot.lastBackupAt)}</span></p>
            </div>
            <div className={`border rounded-lg p-3 leading-relaxed ${snapshot.hostingEnvironment.alwaysOnGuaranteed ? 'bg-[#080d17] border-white/[0.08] text-slate-300' : 'bg-amber-500/10 border-amber-500/30 text-amber-200'}`}>
              <p className="font-semibold mb-1 flex items-center gap-1.5">
                <ShieldCheck className={`w-4 h-4 ${snapshot.hostingEnvironment.alwaysOnGuaranteed ? 'text-teal-300' : 'text-amber-300'}`} />
                {snapshot.hostingEnvironment.runtime === 'cloud_run_serverless'
                  ? 'סביבת אירוח: Cloud Run Serverless'
                  : 'סביבת אירוח וזמינות 24/7'}
              </p>
              <p className="text-xs opacity-90">{snapshot.hostingEnvironment.recommendation}</p>
            </div>
          </div>

          {dbHealth && (
            <section className="nl-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-teal-300" />
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-100">
                      תקינות מסד הנתונים (קריאה בלבד)
                    </h3>
                    <p className="text-xs text-slate-400 font-mono tabular-nums">
                      בדיקה: {dbHealth.integrityCheck === 'ok' ? 'תקין (ok)' : dbHealth.integrityCheck} · מצב יומן: {dbHealth.journalMode} · גודל: {formatBytes(dbHealth.fileSizeBytes)} · אינדקסים: {dbHealth.indexCount}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                  נבדק: {formatDateTime(dbHealth.checkedAt)}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                {Object.entries(dbHealth.tableCounts).map(([tableName, count]) => (
                  <div
                    key={tableName}
                    className="bg-[#080d17] border border-white/[0.08] rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <span className="font-mono text-[11px] text-slate-400 truncate" dir="ltr">
                      {tableName}
                    </span>
                    <span className="font-mono font-bold tabular-nums text-slate-100 shrink-0">
                      {count}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="nl-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-sky-300" />
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-100">גיבוי ושחזור מסד נתונים (SQLite)</h3>
                  <p className="text-xs text-slate-400">כל שחזור יוצר גיבוי בטיחות אוטומטי לפני שינוי נתונים, ומאמת תקינות קובץ.</p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleCreateBackup}
                className="px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg disabled:opacity-50"
              >
                {busy ? 'מגבה...' : 'צור גיבוי עכשיו'}
              </button>
            </div>

            {backups.length === 0 ? (
              <p className="text-xs text-slate-400 bg-[#080d17] border border-white/[0.08] rounded-lg p-4">
                עדיין לא נוצרו גיבויים ידניים. מומלץ ליצור גיבוי ראשון כעת.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-[#080d17] border-b border-white/[0.08] text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-semibold">שם קובץ</th>
                      <th className="px-3 py-2 font-semibold">גודל</th>
                      <th className="px-3 py-2 font-semibold">נוצר בתאריך</th>
                      <th className="px-3 py-2 font-semibold">פעולות</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {backups.map((b) => (
                      <tr key={b.fileName} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2 font-mono text-slate-200" dir="ltr">{b.fileName}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-400">{formatBytes(b.sizeBytes)}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-400">{formatDateTime(b.createdAt)}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <button type="button" onClick={() => void handleDownload(b.fileName)} className="inline-flex items-center gap-1 px-2 py-1 text-slate-200 bg-slate-800 hover:bg-slate-700 rounded">
                              <Download className="w-3 h-3" /> הורד
                            </button>
                            <button type="button" onClick={() => setConfirmRestore(b)} className="inline-flex items-center gap-1 px-2 py-1 text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 rounded">
                              <RotateCcw className="w-3 h-3" /> שחזר
                            </button>
                            <button type="button" onClick={() => setConfirmDelete(b)} className="p-1 text-rose-300 hover:bg-rose-500/15 rounded" title="מחק">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="nl-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-display text-sm font-bold text-slate-100">
                שגיאות אחרונות ({filteredErrors.length})
              </h3>
              <input
                type="search"
                value={errorSearch}
                onChange={(e) => setErrorSearch(e.target.value)}
                placeholder="סינון שגיאות..."
                className="nl-input px-3 py-1.5 text-xs w-full sm:w-56"
              />
            </div>
            {filteredErrors.length === 0 ? (
              <p className="p-5 text-xs text-slate-400">לא תועדו שגיאות התואמות לחיפוש.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {filteredErrors.map((err) => (
                  <div key={err.id} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2 text-slate-400">
                      <span className="font-semibold text-rose-300">{err.title}</span>
                      <span className="font-mono tabular-nums text-slate-500 shrink-0">{formatDateTime(err.createdAt)}</span>
                    </div>
                    {err.details && <p className="text-slate-400 truncate">{err.details}</p>}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {confirmRestore && (
        <Modal
          title="אישור שחזור מסד נתונים"
          size="sm"
          onClose={() => setConfirmRestore(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmRestore(null)} className="px-4 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg">ביטול</button>
              <button type="button" disabled={busy} onClick={handleRestore} className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg disabled:opacity-50">אשר ושחזר</button>
            </>
          }
        >
          <p className="text-sm text-slate-300 break-words">
            פעולה זו תשחזר את טבלאות הנתונים מתוך <strong className="font-mono text-xs break-all text-white">{confirmRestore.fileName}</strong>. לפני השחזור ייווצר אוטומטית גיבוי בטיחות.
          </p>
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title="מחיקת קובץ גיבוי"
          size="sm"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmDelete(null)} className="px-4 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg">ביטול</button>
              <button type="button" disabled={busy} onClick={handleDelete} className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg disabled:opacity-50">מחק</button>
            </>
          }
        >
          <p className="text-sm text-slate-300 break-words">
            למחוק לצמיתות את <strong className="font-mono text-xs break-all text-white">{confirmDelete.fileName}</strong>?
          </p>
        </Modal>
      )}
    </div>
  );
}
