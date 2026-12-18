import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { WhatsAppState } from '../../shared/types.ts';
import { formatDateTime, getWhatsAppStatusLabel } from '../lib/formatters.ts';

interface WhatsAppConnectViewProps {
  waState: WhatsAppState;
  busy: boolean;
  actionError: string | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onRefresh: () => void;
}

export function WhatsAppConnectView({
  waState,
  busy,
  actionError,
  onConnect,
  onDisconnect,
  onRefresh,
}: WhatsAppConnectViewProps) {
  const isConnected = waState.status === 'connected';
  const isQrReady = waState.status === 'qr_ready' && Boolean(waState.qrCodeDataUrl);
  const isConnecting = waState.status === 'connecting';
  const isError = waState.status === 'error';

  return (
    <div className="max-w-5xl space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            {isConnected ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : isError ? (
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
            ) : isConnecting ? (
              <Loader2 className="w-5 h-5 text-teal-700 animate-spin shrink-0" />
            ) : (
              <Smartphone className="w-5 h-5 text-slate-500 shrink-0" />
            )}
            <h2 className="font-display text-lg font-bold text-slate-900">
              סטטוס חיבור: {getWhatsAppStatusLabel(waState.status)}
            </h2>
          </div>
          <p className="text-sm text-slate-600">
            חיבור ישיר באמצעות פרוטוקול WhatsApp Web Multi-Device בצד השרת.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={onRefresh}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>רענן סטטוס</span>
          </button>

          {isConnected || isQrReady || isConnecting ? (
            <button
              type="button"
              disabled={busy}
              onClick={onDisconnect}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>נתק חיבור</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onConnect}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>התחבר לוואטסאפ</span>
            </button>
          )}
        </div>
      </div>

      {(actionError || waState.lastError) && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3 text-sm text-red-800">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold">פרטי שגיאה</p>
            <p>{actionError || waState.lastError}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 flex flex-col items-center justify-center min-h-[340px] text-center">
          {isQrReady && waState.qrCodeDataUrl ? (
            <div className="space-y-4">
              <div className="p-3 bg-white border border-slate-200 rounded-xl inline-block">
                <img
                  src={waState.qrCodeDataUrl}
                  alt="קוד QR אמיתי לחיבור WhatsApp Web"
                  className="w-64 h-64 block"
                />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">
                  סרוק את קוד ה-QR באפליקציית WhatsApp
                </p>
                <p className="text-xs text-slate-500">
                  הקוד מתעדכן אוטומטית עד להשלמת האימות מול WhatsApp.
                </p>
              </div>
            </div>
          ) : isConnected ? (
            <div className="space-y-4 max-w-sm">
              <div className="w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7 text-emerald-600" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-lg font-bold text-slate-900">
                  המכשיר מחובר בהצלחה
                </h3>
                <p className="text-sm text-slate-600">
                  חשבון WhatsApp מאומת ופעיל. הודעות נכנסות ממתאמנים מנותבות לשרת בזמן אמת.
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
          ) : isConnecting ? (
            <div className="space-y-3 max-w-xs">
              <Loader2 className="w-10 h-10 text-teal-700 animate-spin mx-auto" />
              <p className="text-sm font-semibold text-slate-900">
                יוצר חיבור מאובטח לשרתי WhatsApp...
              </p>
              <p className="text-xs text-slate-500">
                ממתין לקבלת קוד QR אמיתי או שחזור סשן מאומת מהשרת.
              </p>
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
              תהליך אימות וחיבור המכשיר
            </h3>
            <ol className="space-y-4 text-sm text-slate-700">
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs font-semibold text-teal-700 mt-0.5 tabular-nums">
                  01.
                </span>
                <div>
                  <p className="font-medium text-slate-900">אתחול סשן מול WhatsApp Web</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    בלחיצה על &quot;התחבר לוואטסאפ&quot;, השרת פותח חיבור WebSocket מוצפן ומבקש קוד QR תקף.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs font-semibold text-teal-700 mt-0.5 tabular-nums">
                  02.
                </span>
                <div>
                  <p className="font-medium text-slate-900">סריקה ממכשיר הטלפון העסקי</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    פתח WhatsApp בטלפון ← הגדרות ← מכשירים מקושרים ← קשר מכשיר ← סרוק את ה-QR שמופיע כאן.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono text-xs font-semibold text-teal-700 mt-0.5 tabular-nums">
                  03.
                </span>
                <div>
                  <p className="font-medium text-slate-900">שמירה מאובטחת של פרטי האימות</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    מפתחות החיבור נשמרים בצד השרת בלבד ואינם נחשפים לדפדפן. בעת ניתוק יזום כל פרטי הסשן נמחקים.
                  </p>
                </div>
              </li>
            </ol>
          </div>

          <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-4 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <span>אימות אמיתי בלבד · ללא חיבור מדומה</span>
            </div>
            <span className="font-mono tabular-nums">
              עדכון אחרון: {formatDateTime(waState.updatedAt)}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
