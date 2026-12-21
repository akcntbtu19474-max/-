import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  BackupFileInfo,
  HealthDimensionStatus,
  MonitoringSnapshot,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime, formatUptime } from '../lib/formatters.ts';
import { Modal } from './Modal.tsx';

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

function getDimensionBadge(status: HealthDimensionStatus): {
  label: string;
  textClass: string;
  cardClass: string;
  dotClass: string;
} {
  if (status === 'healthy') {
    return {
      label: 'תקין',
      textClass: 'text-emerald-700',
      cardClass: 'border-emerald-200 bg-white',
      dotClass: 'bg-emerald-500',
    };
  }
  if (status === 'degraded') {
    return {
      label: 'חלקי / התראה',
      textClass: 'text-amber-700',
      cardClass: 'border-amber-200 bg-amber-50/40',
      dotClass: 'bg-amber-500',
    };
  }
  if (status === 'unhealthy') {
    return {
      label: 'תקלה',
      textClass: 'text-red-700',
      cardClass: 'border-red-200 bg-red-50/40',
      dotClass: 'bg-red-500',
    };
  }
  return {
    label: 'לא ידוע',
    textClass: 'text-slate-600',
    cardClass: 'border-slate-200 bg-white',
    dotClass: 'bg-slate-400',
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
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<BackupFileInfo | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<BackupFileInfo | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, b] = await Promise.all([api.getMonitoring(), api.listBackups()]);
      setSnapshot(m);
      setBackups(b.backups);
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

  return (
    <div className="space-y-6 nl-fade-up">
      <div className="nl-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">ניטור מערכת, אמינות וגיבויים</h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">תמונת מצב חיה של 7 רכיבי ליבה: WhatsApp, WebSocket, נכנסות, יוצאות, עיבוד בוט, Gemini ומסד נתונים.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onOpenWhatsApp} className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors">ניהול WhatsApp</button>
          <button type="button" onClick={onOpenLogs} className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors">יומן פעילות</button>
          <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>רענן</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className={`px-4 py-3 rounded-lg border text-sm ${feedback.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {feedback.text}
        </div>
      )}

      {loading && !snapshot ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">טוען נתוני ניטור...</div>
      ) : snapshot && (
        <>
          {(() => {
            const overall = getDimensionBadge(snapshot.overallStatus);
            return (
              <div className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 ${overall.cardClass}`}>
                <div className="flex items-center gap-2.5">
                  <span className={`w-3 h-3 rounded-full shrink-0 ${overall.dotClass}`} />
                  <div>
                    <p className={`text-sm font-bold ${overall.textClass}`}>
                      סטטוס מערכת כולל: {snapshot.overallStatus === 'healthy' ? 'כל רכיבי הליבה תקינים' : snapshot.overallStatus === 'degraded' ? 'פעולה חלקית — קיימות התראות לבדיקה' : 'זוהו תקלות ברכיבים קריטיים'}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      זמן פעילות שרת: <span className="font-mono tabular-nums">{formatUptime(snapshot.health.serverUptimeSeconds)}</span> ·
                      תור פעיל: <span className="font-mono tabular-nums">{snapshot.health.pendingQueueCount}</span> ·
                      תקועים: <span className="font-mono tabular-nums">{snapshot.stuckQueueCount}</span>
                    </p>
                  </div>
                </div>
                {snapshot.dbOk && snapshot.overallStatus === 'healthy' && (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                )}
              </div>
            );
          })()}

          {(snapshot.activeManualTakeoverCount > 0 || snapshot.skippedManualInboundLast24h > 0) && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <p className="font-semibold">
                    {snapshot.activeManualTakeoverCount} מתוך {snapshot.totalConversationsCount} שיחות נמצאות כרגע במצב טיפול אנושי (הבוט מושתק בהן)
                  </p>
                  <p className="text-xs mt-0.5 text-amber-800">
                    {snapshot.skippedManualInboundLast24h > 0
                      ? `ב-24 השעות האחרונות דולגו ${snapshot.skippedManualInboundLast24h} הודעות נכנסות כי השיחות היו בטיפול אנושי (manual_takeover). `
                      : ''}
                    להחזרת מענה אוטומטי בשיחה מסוימת, לחץ על ״החזר למענה אוטומטי״ במסך השיחות.
                  </p>
                </div>
              </div>
              {onOpenConversations && (
                <button
                  type="button"
                  onClick={onOpenConversations}
                  className="px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-lg cursor-pointer shrink-0"
                >
                  פתח שיחות
                </button>
              )}
            </div>
          )}

          {(snapshot.silentDisconnectSuspected || snapshot.health.whatsapp.status === 'qr_required') && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  {snapshot.health.whatsapp.status === 'qr_required'
                    ? 'נדרשת סריקת קוד QR חדשה לחיבור WhatsApp'
                    : 'זוהה חשד לניתוק שקט בחיבור WhatsApp'}
                </p>
                <p className="text-xs mt-0.5">
                  {snapshot.health.whatsapp.status === 'qr_required'
                    ? 'עבור למסך חיבור WhatsApp לסריקת קוד QR מחדש.'
                    : 'מנגנון ה-Watchdog ינסה חיבור מחדש אוטומטי עם Exponential Backoff מבלי למחוק את הסשן.'}
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {snapshot.dimensions.map((dim) => {
              const badge = getDimensionBadge(dim.status);
              return (
                <div key={dim.key} className={`border rounded-xl p-4 space-y-1.5 ${badge.cardClass}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-slate-600">{dim.label}</p>
                    <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${badge.textClass}`}>
                      <span className={`w-2 h-2 rounded-full ${badge.dotClass}`} />
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{dim.detail}</p>
                </div>
              );
            })}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <p className="font-semibold text-slate-800">מדדי צינור הודעות ושרידות</p>
              <p className="text-slate-600">הודעה נכנסת אחרונה: <span className="font-mono tabular-nums">{formatDateTime(snapshot.health.lastInboundMessageAt)}</span> ({formatDurationSeconds(snapshot.timeSinceLastInboundSeconds)})</p>
              <p className="text-slate-600">הודעה יוצאת אחרונה: <span className="font-mono tabular-nums">{formatDateTime(snapshot.lastOutboundMessageAt)}</span> ({formatDurationSeconds(snapshot.timeSinceLastOutboundSeconds)})</p>
              <p className="text-slate-600">הודעות בהמתנה לעיבוד/שליחה: <span className="font-mono tabular-nums font-semibold">{snapshot.unfinishedMessagesCount}</span> · כשלי עיבוד (24 ש׳): <span className="font-mono tabular-nums font-semibold">{snapshot.failedMessagesCount}</span></p>
              <p className="text-slate-600">כשלי התראות / תבניות: <span className="font-mono tabular-nums">{snapshot.failedAlertsCount} / {snapshot.failedTemplateSendsCount}</span> · כשלי Gemini רצופים: <span className="font-mono tabular-nums">{snapshot.geminiConsecutiveFailures}</span></p>
              <p className="text-slate-600">גודל מסד נתונים: <span className="font-mono tabular-nums">{formatBytes(snapshot.dbSizeBytes)}</span> · גיבוי אחרון: <span className="font-mono tabular-nums">{formatDateTime(snapshot.lastBackupAt)}</span></p>
            </div>
            <div className={`border rounded-lg p-3 leading-relaxed ${snapshot.hostingEnvironment.alwaysOnGuaranteed ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
              <p className="font-semibold mb-1 flex items-center gap-1.5">
                <ShieldCheck className={`w-4 h-4 ${snapshot.hostingEnvironment.alwaysOnGuaranteed ? 'text-teal-700' : 'text-amber-600'}`} />
                {snapshot.hostingEnvironment.runtime === 'cloud_run_serverless'
                  ? 'סביבת אירוח: Cloud Run Serverless (לא מובטח 24/7)'
                  : 'סביבת אירוח וזמינות 24/7'}
              </p>
              {snapshot.hostingEnvironment.serviceDetected && (
                <p className="text-[11px] font-mono mb-1 opacity-80" dir="ltr">
                  {snapshot.hostingEnvironment.serviceDetected}
                </p>
              )}
              <p>{snapshot.hostingEnvironment.recommendation}</p>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-teal-700" />
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900">גיבוי ושחזור מסד נתונים (SQLite)</h3>
                  <p className="text-xs text-slate-500">כל שחזור יוצר גיבוי בטיחות אוטומטי לפני שינוי נתונים, ומאמת תקינות קובץ (integrity_check).</p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleCreateBackup}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busy ? 'מגבה...' : 'צור גיבוי עכשיו'}
              </button>
            </div>

            {backups.length === 0 ? (
              <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-4">
                עדיין לא נוצרו גיבויים ידניים. מומלץ ליצור גיבוי ראשון כעת.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold">שם קובץ</th>
                      <th className="px-3 py-2 font-semibold">גודל</th>
                      <th className="px-3 py-2 font-semibold">נוצר בתאריך</th>
                      <th className="px-3 py-2 font-semibold">פעולות</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {backups.map((b) => (
                      <tr key={b.fileName}>
                        <td className="px-3 py-2 font-mono text-slate-800" dir="ltr">{b.fileName}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-600">{formatBytes(b.sizeBytes)}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-600">{formatDateTime(b.createdAt)}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <button type="button" onClick={() => void handleDownload(b.fileName)} className="inline-flex items-center gap-1 px-2 py-1 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer">
                              <Download className="w-3 h-3" /> הורד
                            </button>
                            <button type="button" onClick={() => setConfirmRestore(b)} className="inline-flex items-center gap-1 px-2 py-1 text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded cursor-pointer">
                              <RotateCcw className="w-3 h-3" /> שחזר
                            </button>
                            <button type="button" onClick={() => setConfirmDelete(b)} className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer" title="מחק">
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

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900">שגיאות אחרונות ({snapshot.recentErrors.length})</h3>
            </div>
            {snapshot.recentErrors.length === 0 ? (
              <p className="p-5 text-xs text-slate-500">לא תועדו שגיאות אחרונות.</p>
            ) : (
              <div className="divide-y divide-slate-200">
                {snapshot.recentErrors.map((err) => (
                  <div key={err.id} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="font-semibold text-red-700">{err.title}</span>
                      <span className="font-mono tabular-nums">{formatDateTime(err.createdAt)}</span>
                    </div>
                    {err.details && <p className="text-slate-600 truncate">{err.details}</p>}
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
              <button type="button" onClick={() => setConfirmRestore(null)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">ביטול</button>
              <button type="button" disabled={busy} onClick={handleRestore} className="px-4 py-2 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer disabled:opacity-50">אשר ושחזר</button>
            </>
          }
        >
          <p className="text-sm text-slate-600 break-words">
            פעולה זו תשחזר את טבלאות הנתונים מתוך <strong className="font-mono text-xs break-all">{confirmRestore.fileName}</strong>.
            לפני השחזור ייווצר אוטומטית גיבוי בטיחות של המצב הנוכחי. סיסמת המנהל ומפתחות סודיים לא יידרסו.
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
              <button type="button" onClick={() => setConfirmDelete(null)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">ביטול</button>
              <button type="button" disabled={busy} onClick={handleDelete} className="px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer disabled:opacity-50">מחק</button>
            </>
          }
        >
          <p className="text-sm text-slate-600 break-words">למחוק לצמיתות את <strong className="font-mono text-xs break-all">{confirmDelete.fileName}</strong>?</p>
        </Modal>
      )}
    </div>
  );
}
