import { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Inbox,
  Loader2,
  LogOut,
  Power,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type { ActivityLogEntry, SystemHealthSummary, WhatsAppState } from '../../shared/types.ts';
import {
  formatDateTime,
  formatUptime,
  getWhatsAppStatusLabel,
} from '../lib/formatters.ts';
import { ConfirmModal, InlineBanner, KpiCard } from './ui.tsx';

interface WhatsAppConnectViewProps {
  waState: WhatsAppState;
  health: SystemHealthSummary | null;
  botActive: boolean;
  togglingBot?: boolean;
  receivedMessages?: number;
  sentMessages?: number;
  recentLogs?: ActivityLogEntry[];
  busy: boolean;
  actionError: string | null;
  loadingInitial?: boolean;
  serverUnreachable?: boolean;
  serverErrorMessage?: string | null;
  sseConnected?: boolean;
  onToggleBot?: (nextActive: boolean) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onUnpair: () => void;
  onRefresh: () => void;
}

export function WhatsAppConnectView({
  waState,
  health,
  botActive,
  togglingBot = false,
  receivedMessages = 0,
  sentMessages = 0,
  recentLogs = [],
  busy,
  actionError,
  loadingInitial = false,
  serverUnreachable = false,
  serverErrorMessage = null,
  sseConnected = false,
  onToggleBot,
  onConnect,
  onDisconnect,
  onUnpair,
  onRefresh,
}: WhatsAppConnectViewProps) {
  const [confirmAction, setConfirmAction] = useState<'disconnect' | 'unpair' | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isCheckingStatus = loadingInitial || waState.status === 'unknown';
  const isConnected = waState.status === 'connected' && waState.isSocketOpen;
  const isQrRequired =
    !isCheckingStatus &&
    !isConnected &&
    !serverUnreachable &&
    waState.status === 'qr_required' &&
    Boolean(waState.qrCodeDataUrl);
  const isReconnecting = waState.status === 'reconnecting';
  const isError = waState.status === 'error';

  useEffect(() => {
    if (!isConnected || !waState.lastConnectedAt) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, [isConnected, waState.lastConnectedAt]);

  const connectedDurationSec = (() => {
    if (!isConnected || !waState.lastConnectedAt) return null;
    const ts = Date.parse(waState.lastConnectedAt);
    if (Number.isNaN(ts)) return null;
    return Math.max(0, Math.floor((nowMs - ts) / 1000));
  })();

  const recentErrors = recentLogs
    .filter((l) => l.level === 'error' || l.category === 'whatsapp')
    .slice(0, 6);

  const geminiLabel =
    health?.geminiStatus === 'available'
      ? 'זמין ומוכן'
      : health?.geminiStatus === 'cooldown'
        ? 'מגבלת קצב זמנית (429)'
        : health?.geminiStatus === 'persistent_failure'
          ? 'שגיאת חיבור מתמשכת'
          : 'חסר מפתח API';

  return (
    <div className="space-y-6 nl-fade-up">
      {/* Control Center Hero */}
      <section className="nl-obsidian-mesh rounded-2xl p-5 sm:p-6 text-white border border-white/10">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 min-w-0">
            <div className="flex items-center gap-2.5">
              {isConnected ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              ) : isError ? (
                <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
              ) : isReconnecting ? (
                <Loader2 className="w-5 h-5 text-amber-400 animate-spin shrink-0" />
              ) : (
                <Smartphone className="w-5 h-5 text-slate-400 shrink-0" />
              )}
              <h2 className="font-display text-lg sm:text-xl font-bold">
                מרכז שליטה WhatsApp · {getWhatsAppStatusLabel(waState.status)}
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-300/90 max-w-2xl leading-relaxed">
              חיבור רציף באמצעות WhatsApp Web Multi-Device בצד השרת, עם שמירת סשן, שחזור אוטומטי והפרדה ברורה בין ניתוק זמני לביטול קישור.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onToggleBot && (
              <button
                type="button"
                disabled={togglingBot || busy}
                onClick={() => onToggleBot(!botActive)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap disabled:opacity-50 ${
                  botActive
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 hover:bg-emerald-500/30'
                    : 'bg-teal-500 text-obsidian hover:bg-teal-400'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                <span>{botActive ? 'עצירת הבוט' : 'הפעלת הבוט'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-white/10 border border-white/15 rounded-xl hover:bg-white/20 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>רענון סטטוס</span>
            </button>

            {isCheckingStatus || serverUnreachable ? null : isConnected || isQrRequired || isReconnecting ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmAction('disconnect')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-100 bg-amber-500/20 border border-amber-400/30 rounded-xl hover:bg-amber-500/30 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>ניתוק WhatsApp</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={onConnect}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-obsidian bg-white rounded-xl hover:bg-slate-100 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>{waState.hasSavedSession ? 'חיבור WhatsApp מהסשן השמור' : 'חיבור WhatsApp'}</span>
              </button>
            )}

            {waState.hasSavedSession && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmAction('unpair')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-200 bg-red-500/15 border border-red-400/30 rounded-xl hover:bg-red-500/25 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>ביטול קישור</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {serverUnreachable && (
        <InlineBanner
          type="error"
          text={`אין תקשורת מול השרת כרגע${serverErrorMessage ? ` (${serverErrorMessage})` : ''}. לא מוצג קוד QR כדי למנוע בלבול עד להחזרת הסנכרון מול השרת.`}
        />
      )}

      {(actionError || waState.lastError) && (
        <InlineBanner type="error" text={actionError || waState.lastError || ''} />
      )}

      {/* Real telemetry KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label="משך חיבור רצוף נוכחי"
          value={connectedDurationSec !== null ? formatUptime(connectedDurationSec) : 'לא מחובר'}
          sublabel={waState.lastConnectedAt ? `מאז ${formatDateTime(waState.lastConnectedAt)}` : 'אין חיבור פעיל'}
          icon={Clock}
          tone={isConnected ? 'emerald' : 'default'}
        />
        <KpiCard
          label="הודעות שהתקבלו (סה״כ)"
          value={receivedMessages}
          sublabel={`אחרונה: ${formatDateTime(waState.lastInboundMessageAt)}`}
          icon={Inbox}
          tone="teal"
        />
        <KpiCard
          label="הודעות שנשלחו (סה״כ)"
          value={sentMessages}
          sublabel={`ממתינות בתור: ${waState.pendingQueueCount}`}
          icon={Send}
        />
        <KpiCard
          label="מצב בוט / שרת"
          value={botActive ? 'פעיל' : 'כבוי'}
          sublabel={`שרת: ${formatUptime(health?.serverUptimeSeconds ?? waState.uptimeSeconds)}`}
          icon={Activity}
          tone={botActive ? 'emerald' : 'amber'}
        />
      </div>

      {/* QR / Connected status + Continuity guide */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <section className="lg:col-span-6 nl-card p-6 flex flex-col items-center justify-center min-h-[340px] text-center">
          {isCheckingStatus ? (
            <div className="space-y-3 max-w-xs">
              <Loader2 className="w-10 h-10 text-teal-700 animate-spin mx-auto" />
              <p className="text-sm font-semibold text-slate-900">
                בודק מצב חיבור מול השרת...
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                ממתין לתשובה עדכנית ומאומתת מהשרת לפני הצגת פעולות חיבור או QR.
              </p>
            </div>
          ) : serverUnreachable ? (
            <div className="space-y-3 max-w-xs">
              <AlertCircle className="w-10 h-10 text-red-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">
                השרת אינו זמין כרגע
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                לא ניתן לאמת את סטטוס החיבור המשותף מול השרת. לחץ על &quot;רענון סטטוס&quot; לניסיון נוסף.
              </p>
            </div>
          ) : isQrRequired && waState.qrCodeDataUrl ? (
            <div className="space-y-4 w-full flex flex-col items-center">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-amber-700">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>ממתין לסריקת QR</span>
              </div>
              <div className="p-4 bg-white border-2 border-slate-200 rounded-2xl shadow-sm inline-block">
                <img
                  src={waState.qrCodeDataUrl}
                  alt="קוד QR אמיתי לחיבור WhatsApp Web"
                  className="w-72 h-72 sm:w-80 sm:h-80 block max-w-full h-auto"
                />
              </div>
              <div className="space-y-1.5 max-w-md">
                <p className="text-sm font-semibold text-slate-900">
                  סרקו דרך WhatsApp &gt; מכשירים מקושרים &gt; קישור מכשיר
                </p>
                <p className="text-xs text-slate-500">
                  הקוד מתעדכן אוטומטית עד להשלמת האימות. אם פג תוקפו, לחצו על רענון.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={onConnect}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>רענן קוד QR</span>
              </button>
            </div>
          ) : isConnected ? (
            <div className="space-y-4 max-w-sm">
              <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8 text-emerald-600" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-lg font-bold text-slate-900">
                  WhatsApp מחובר ומאומת
                </h3>
                <p className="text-sm text-slate-600">
                  חיבור ה-WebSocket פתוח ופעיל. הודעות נכנסות מנותבות ומנוטרות ברציפות.
                </p>
              </div>
              <div className="pt-3 border-t border-slate-200 space-y-1.5 text-sm">
                <p className="text-slate-700">
                  <span className="text-slate-500">שם פרופיל: </span>
                  <span className="font-semibold">{waState.connectedName || 'לא זמין'}</span>
                </p>
                <p className="text-slate-700">
                  <span className="text-slate-500">מספר מחובר: </span>
                  <span className="font-mono tabular-nums font-medium" dir="ltr">
                    {waState.connectedPhone || 'לא זמין'}
                  </span>
                </p>
              </div>
            </div>
          ) : isReconnecting ? (
            <div className="space-y-3 max-w-xs">
              <Loader2 className="w-10 h-10 text-amber-600 animate-spin mx-auto" />
              <p className="text-sm font-semibold text-slate-900">
                {waState.hasSavedSession
                  ? 'מתחבר מחדש לשרתי WhatsApp...'
                  : 'מתחבר לשרתי WhatsApp ומפיק קוד QR...'}
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                {waState.reconnectAttempts > 0
                  ? `ניסיון התחברות חוזר #${waState.reconnectAttempts} (עם השהיה חכמה ושמירה על הסשן).`
                  : waState.hasSavedSession
                    ? 'יוצר חיבור מאובטח ובודק סשן שמור.'
                    : 'המתן מספר שניות — קוד ה-QR יופיע כאן מיד כשיתקבל.'}
              </p>
            </div>
          ) : waState.status === 'manual_disconnect' ? (
            <div className="space-y-4 max-w-sm">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto">
                <Smartphone className="w-7 h-7 text-slate-500" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-base font-bold text-slate-900">
                  החיבור הופסק ידנית
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  פרטי הסשן נשמרו בבטחה. לחיצה על &quot;חיבור WhatsApp מהסשן השמור&quot; תחזיר את הבוט לפעילות ללא צורך בסריקת QR חדשה.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4 max-w-sm">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto">
                <QrCode className="w-7 h-7 text-slate-500" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-base font-bold text-slate-900">
                  אזור חיבור וסריקת QR
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  המערכת מנותקת כרגע. לחץ על &quot;חיבור WhatsApp&quot; למעלה כדי ליזום חיבור אמיתי ולקבל קוד QR לסריקה.
                </p>
              </div>
            </div>
          )}
        </section>

        <section className="lg:col-span-6 nl-card p-6 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <h3 className="font-display text-base font-bold text-slate-900">
              שרידות, ניטור ובטיחות סשן
            </h3>
            <ol className="space-y-4 text-sm text-slate-700">
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs font-bold text-teal-700 mt-0.5 tabular-nums">01</span>
                <div>
                  <p className="font-semibold text-slate-900">ניטור רציף ו-Keep-Alive</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    השרת מריץ בדיקת חיות כל 20 שניות ו-Watchdog כל 15 שניות לזיהוי ניתוקים שקטים.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs font-bold text-teal-700 mt-0.5 tabular-nums">02</span>
                <div>
                  <p className="font-semibold text-slate-900">שחזור אוטומטי ללא מחיקת סשן</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    בניתוק זמני מתבצע ניסיון חוזר עם Exponential Backoff מבלי לדרוש סריקת QR חדשה.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs font-bold text-teal-700 mt-0.5 tabular-nums">03</span>
                <div>
                  <p className="font-semibold text-slate-900">הפרדה מוגנת בין ניתוק לביטול קישור</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    ניתוק זמני שומר את הסשן; רק ביטול קישור מוחק את החיבור ומחייב סריקה מחדש.
                  </p>
                </div>
              </li>
            </ol>
          </div>

          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <span>
                {sseConnected ? 'מסונכרן בזמן אמת מול השרת' : 'מצב סנכרון חלופי (Polling)'}
                {waState.serverInstanceId ? ` · שרת ${waState.serverInstanceId.slice(0, 6)}` : ''}
              </span>
            </div>
            <span className="font-mono tabular-nums">
              עדכון אחרון: {formatDateTime(waState.serverCheckedAt || waState.updatedAt)}
            </span>
          </div>
        </section>
      </div>

      {/* Detailed live diagnostics grid */}
      <section className="nl-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-teal-700 shrink-0" />
            <h3 className="font-display text-base font-bold text-slate-900">
              נתוני חיבור ותשתית
            </h3>
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {waState.hasSavedSession ? 'סשן קיים בדיסק (wa_auth.db)' : 'אין סשן שמור'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            {
              label: 'WebSocket מאומת',
              val: waState.isSocketOpen ? 'פתוח ומאומת' : 'סגור / לא מחובר',
              tone: waState.isSocketOpen ? 'text-emerald-700 font-semibold' : 'text-slate-800 font-semibold',
            },
            {
              label: 'חיבור חוזר מתוזמן',
              val: waState.isReconnectScheduled ? 'כן (פעיל)' : 'לא',
              tone: 'text-slate-900 font-semibold',
            },
            {
              label: 'ניתוקים ב-24 שעות',
              val: String(waState.disconnectsLast24h),
              tone: 'font-mono font-semibold text-slate-900 tabular-nums',
            },
            {
              label: 'ניסיונות התחברות חוזרת',
              val: String(waState.reconnectAttempts),
              tone: 'font-mono font-semibold text-slate-900 tabular-nums',
            },
            {
              label: 'התחברות אחרונה',
              val: formatDateTime(waState.lastConnectedAt),
              tone: 'font-mono text-slate-900 tabular-nums',
            },
            {
              label: 'ניתוק אחרון',
              val: formatDateTime(waState.lastDisconnectedAt),
              tone: 'font-mono text-slate-900 tabular-nums',
            },
            {
              label: 'אירוע WhatsApp אחרון',
              val: formatDateTime(waState.lastEventAt),
              tone: 'font-mono text-slate-900 tabular-nums',
            },
            {
              label: 'זמינות Gemini API',
              val: geminiLabel,
              tone: 'font-semibold text-slate-900',
            },
          ].map((item) => (
            <div key={item.label} className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-3.5 space-y-1">
              <p className="text-slate-500">{item.label}</p>
              <p className={item.tone}>{item.val}</p>
            </div>
          ))}
        </div>

        <div className="text-xs text-slate-600 space-y-1.5 border-t border-slate-200 pt-4">
          <p>
            <span className="font-semibold text-slate-800">סיבת ניתוק אחרונה: </span>
            <span>
              {waState.lastDisconnectReason || 'לא נרשם ניתוק'}
              {waState.lastDisconnectCode != null ? ` (קוד ${waState.lastDisconnectCode})` : ''}
            </span>
          </p>
          {health?.lastErrorMessage && (
            <p className="text-red-700">
              <span className="font-semibold">שגיאה אחרונה ביומן: </span>
              <span>{health.lastErrorMessage}</span>
            </p>
          )}
        </div>
      </section>

      {/* Recent WhatsApp & error logs */}
      {recentErrors.length > 0 && (
        <section className="nl-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200/80">
            <h3 className="font-display text-sm font-bold text-slate-900">
              אירועים ושגיאות חיבור אחרונות
            </h3>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {recentErrors.map((log) => (
              <div key={log.id} className="px-5 py-3 flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <p className={`font-semibold ${log.level === 'error' ? 'text-red-700' : 'text-slate-800'}`}>
                    {log.title}
                  </p>
                  {log.details && <p className="text-slate-500 truncate">{log.details}</p>}
                </div>
                <span className="font-mono text-slate-400 tabular-nums shrink-0">
                  {formatDateTime(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {confirmAction === 'disconnect' && (
        <ConfirmModal
          title="אישור ניתוק זמני מ-WhatsApp"
          description="החיבור יופסק באופן זמני והבוט לא יקבל או ישלח הודעות עד לחיבור מחדש. פרטי הסשן יישמרו כך שלא תידרש סריקת QR חדשה."
          confirmLabel="נתק חיבור"
          confirmTone="amber"
          busy={busy}
          onClose={() => setConfirmAction(null)}
          onConfirm={() => {
            setConfirmAction(null);
            onDisconnect();
          }}
        />
      )}

      {confirmAction === 'unpair' && (
        <ConfirmModal
          title="אישור ביטול קישור ומחיקת סשן"
          description="פעולה זו תנתק את המכשיר המקושר ותמחק את הסשן השמור. כדי לחזור לפעילות תצטרך לסרוק קוד QR חדש מהטלפון של הסטודיו."
          confirmLabel="בטל קישור ונקה סשן"
          confirmTone="danger"
          busy={busy}
          onClose={() => setConfirmAction(null)}
          onConfirm={() => {
            setConfirmAction(null);
            onUnpair();
          }}
        />
      )}
    </div>
  );
}
