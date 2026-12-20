import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type { SystemHealthSummary, WhatsAppState } from '../../shared/types.ts';
import {
  formatDateTime,
  formatUptime,
  getWhatsAppStatusColorClass,
  getWhatsAppStatusLabel,
} from '../lib/formatters.ts';

interface WhatsAppConnectViewProps {
  waState: WhatsAppState;
  health: SystemHealthSummary | null;
  busy: boolean;
  actionError: string | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onUnpair: () => void;
  onRefresh: () => void;
}

export function WhatsAppConnectView({
  waState,
  health,
  busy,
  actionError,
  onConnect,
  onDisconnect,
  onUnpair,
  onRefresh,
}: WhatsAppConnectViewProps) {
  const isConnected = waState.status === 'connected' && waState.isSocketOpen;
  const isQrRequired = waState.status === 'qr_required' && Boolean(waState.qrCodeDataUrl);
  const isReconnecting = waState.status === 'reconnecting';
  const isError = waState.status === 'error';

  const geminiLabel =
    health?.geminiStatus === 'available'
      ? 'זמין ומוכן'
      : health?.geminiStatus === 'cooldown'
        ? 'מגבלת קצב זמנית (429)'
        : 'חסר מפתח API';

  return (
    <div className="max-w-5xl space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            {isConnected ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : isError ? (
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
            ) : isReconnecting ? (
              <Loader2 className="w-5 h-5 text-amber-600 animate-spin shrink-0" />
            ) : (
              <Smartphone className="w-5 h-5 text-slate-500 shrink-0" />
            )}
            <h2 className={`font-display text-lg font-bold ${getWhatsAppStatusColorClass(waState.status)}`}>
              סטטוס חיבור: {getWhatsAppStatusLabel(waState.status)}
            </h2>
          </div>
          <p className="text-sm text-slate-600">
            חיבור רציף באמצעות פרוטוקול WhatsApp Web Multi-Device בצד השרת, כולל ניטור ושחזור אוטומטי.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={onRefresh}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>רענן סטטוס</span>
          </button>

          {isConnected || isQrRequired || isReconnecting ? (
            <button
              type="button"
              disabled={busy}
              onClick={onDisconnect}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-900 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>נתק חיבור (שמור סשן)</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onConnect}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>{waState.hasSavedSession ? 'חבר מחדש מהסשן השמור' : 'התחבר לוואטסאפ'}</span>
            </button>
          )}

          {waState.hasSavedSession && (
            <button
              type="button"
              disabled={busy}
              onClick={onUnpair}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>בטל קישור ונקה סשן</span>
            </button>
          )}
        </div>
      </div>

      {(actionError || waState.lastError) && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3 text-sm text-red-800">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold">פרטי שגיאה / התראה</p>
            <p>{actionError || waState.lastError}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 flex flex-col items-center justify-center min-h-[340px] text-center">
          {isQrRequired && waState.qrCodeDataUrl ? (
            <div className="space-y-4 w-full flex flex-col items-center">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-amber-700">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>ממתין לסריקת QR</span>
              </div>
              <div className="p-4 bg-white border-2 border-slate-200 rounded-xl shadow-xs inline-block">
                <img
                  src={waState.qrCodeDataUrl}
                  alt="קוד QR אמיתי לחיבור WhatsApp Web"
                  className="w-72 h-72 sm:w-80 sm:h-80 block max-w-full h-auto"
                />
              </div>
              <div className="space-y-1.5 max-w-md">
                <p className="text-sm font-semibold text-slate-900">
                  סרקו את הקוד באמצעות WhatsApp &gt; מכשירים מקושרים &gt; קישור מכשיר
                </p>
                <p className="text-xs text-slate-500">
                  הקוד מתעדכן אוטומטית עד להשלמת האימות. אם פג תוקפו, לחצו על רענון קוד QR.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={onConnect}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>רענן קוד QR</span>
              </button>
            </div>
          ) : isConnected ? (
            <div className="space-y-4 max-w-sm">
              <div className="w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7 text-emerald-600" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-lg font-bold text-slate-900">
                  WhatsApp מחובר בהצלחה
                </h3>
                <p className="text-sm text-slate-600">
                  חיבור ה-WebSocket פתוח ופעיל. הודעות נכנסות מנותבות לשרת ומנוטרות ברציפות.
                </p>
              </div>
              <div className="pt-2 border-t border-slate-200 space-y-1 text-sm">
                <p className="text-slate-700">
                  <span className="text-slate-500">שם פרופיל: </span>
                  <span className="font-medium">{waState.connectedName || 'לא זמין'}</span>
                </p>
                <p className="text-slate-700">
                  <span className="text-slate-500">מספר מחובר: </span>
                  <span className="font-mono tabular-nums" dir="ltr">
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
              <p className="text-xs text-slate-500">
                {waState.reconnectAttempts > 0
                  ? `ניסיון התחברות חוזר #${waState.reconnectAttempts} (עם השהיה חכמה ושמירה על הסשן).`
                  : waState.hasSavedSession
                    ? 'יוצר חיבור מאובטח ובודק סשן שמור.'
                    : 'המתן מספר שניות — קוד ה-QR האמיתי יופיע כאן מיד כשיתקבל מ-Baileys.'}
              </p>
            </div>
          ) : waState.status === 'manual_disconnect' ? (
            <div className="space-y-4 max-w-sm">
              <div className="w-14 h-14 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto">
                <Smartphone className="w-7 h-7 text-slate-500" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-base font-semibold text-slate-900">
                  החיבור הופסק ידנית
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  הבחירה שלך נשמרה גם אחרי הפעלה מחדש של השרת. פרטי הסשן נשמרו, כך שלחיצה על &quot;חבר מחדש מהסשן השמור&quot; תחזיר את הבוט לפעילות ללא סריקת QR.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4 max-w-sm">
              <div className="w-14 h-14 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto">
                <QrCode className="w-7 h-7 text-slate-500" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-base font-semibold text-slate-900">
                  אזור הצגת QR Code
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  המערכת מנותקת כרגע. לחץ על &quot;התחבר לוואטסאפ&quot; כדי ליזום חיבור אמיתי ולקבל קוד QR לסריקה מהטלפון.
                </p>
              </div>
            </div>
          )}
        </section>

        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <h3 className="font-display text-base font-semibold text-slate-900">
              תהליך אימות ושמירה על רציפות
            </h3>
            <ol className="space-y-4 text-sm text-slate-700">
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs font-semibold text-teal-700 mt-0.5 tabular-nums">
                  01.
                </span>
                <div>
                  <p className="font-medium text-slate-900">חיבור מאומת עם ניטור חי</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    השרת מריץ Keep-Alive כל 20 שניות ו-Watchdog כל 15 שניות לזיהוי ניתוקים שקטים וקיפאון.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs font-semibold text-teal-700 mt-0.5 tabular-nums">
                  02.
                </span>
                <div>
                  <p className="font-medium text-slate-900">התחברות חוזרת חכמה ללא מחיקת סשן</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    בניתוק זמני מתבצע ניסיון חוזר עם Exponential Backoff + Jitter מבלי לדרוש QR חדש.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs font-semibold text-teal-700 mt-0.5 tabular-nums">
                  03.
                </span>
                <div>
                  <p className="font-medium text-slate-900">הפרדה בין ניתוק ידני לביטול קישור</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    &quot;נתק חיבור&quot; עוצר זמנית ושומר את הסשן; רק &quot;בטל קישור ונקה סשן&quot; מוחק את החיבור ומבקש QR חדש.
                  </p>
                </div>
              </li>
            </ol>
          </div>

          <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-4 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <span>חיבור אמיתי ומאומת בלבד</span>
            </div>
            <span className="font-mono tabular-nums">
              עדכון אחרון: {formatDateTime(waState.updatedAt)}
            </span>
          </div>
        </section>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-teal-700 shrink-0" />
            <h3 className="font-display text-base font-semibold text-slate-900">
              בריאות החיבור והתשתית (ניטור חי)
            </h3>
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            זמן פעילות שרת: {formatUptime(health?.serverUptimeSeconds ?? waState.uptimeSeconds)}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">מצב WebSocket מאומת</p>
            <p className={`font-semibold ${waState.isSocketOpen ? 'text-emerald-700' : 'text-slate-800'}`}>
              {waState.isSocketOpen ? 'פתוח ומאומת' : 'סגור / לא מחובר'}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">חיבור מחדש אוטומטי פעיל</p>
            <p className="font-semibold text-slate-900">
              {waState.isReconnectScheduled ? 'כן (מתוזמן)' : 'לא'}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">ניתוקים ב-24 שעות אחרונות</p>
            <p className="font-mono font-semibold text-slate-900 tabular-nums">
              {waState.disconnectsLast24h}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">ניסיונות התחברות חוזרת</p>
            <p className="font-mono font-semibold text-slate-900 tabular-nums">
              {waState.reconnectAttempts}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">זמן התחברות אחרון</p>
            <p className="font-mono text-slate-900 tabular-nums">
              {formatDateTime(waState.lastConnectedAt)}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">זמן ניתוק אחרון</p>
            <p className="font-mono text-slate-900 tabular-nums">
              {formatDateTime(waState.lastDisconnectedAt)}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">זמן אירוע WhatsApp אחרון</p>
            <p className="font-mono text-slate-900 tabular-nums">
              {formatDateTime(waState.lastEventAt)}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">הודעת לקוח אחרונה שהתקבלה</p>
            <p className="font-mono text-slate-900 tabular-nums">
              {formatDateTime(waState.lastInboundMessageAt)}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">הודעות ממתינות בתור</p>
            <p className="font-mono font-semibold text-slate-900 tabular-nums">
              {waState.pendingQueueCount}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">שחזור חיבור אחרון</p>
            <p className="font-mono text-slate-900 tabular-nums">
              {formatDateTime(waState.lastReconnectedAt)}
            </p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">זמינות Gemini API</p>
            <p className="font-semibold text-slate-900">{geminiLabel}</p>
          </div>
          <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
            <p className="text-slate-500">שמירת סשן בדיסק</p>
            <p className="font-semibold text-slate-900">
              {waState.hasSavedSession ? 'קיים (wa_auth.db)' : 'לא קיים'}
            </p>
          </div>
        </div>

        <div className="text-xs text-slate-600 space-y-1.5 border-t border-slate-200 pt-4">
          <p>
            <span className="font-medium text-slate-800">סיבת ניתוק אחרונה: </span>
            <span>
              {waState.lastDisconnectReason || 'לא נרשם ניתוק'}
              {waState.lastDisconnectCode != null ? ` (קוד ${waState.lastDisconnectCode})` : ''}
            </span>
          </p>
          {health?.lastErrorMessage && (
            <p className="text-red-700">
              <span className="font-medium">שגיאה אחרונה ביומן: </span>
              <span>{health.lastErrorMessage}</span>
            </p>
          )}
          <p className="text-slate-500">
            {health?.hostingNote ||
              'בסביבת אירוח שעשויה לישון או לאתחל קונטיינרים בעת חוסר פעילות, חיבור ה-WebSocket ייעצר עד שהשרת יתעורר. לפעילות רציפה 24/7 מומלץ שרת Always-On.'}
          </p>
        </div>
      </section>
    </div>
  );
}
