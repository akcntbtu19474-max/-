import {
  AlertCircle,
  ArrowUpLeft,
  CheckCircle2,
  MessageSquare,
  Power,
  QrCode,
  Send,
  Inbox,
  Users,
} from 'lucide-react';
import type { DashboardSummary } from '../../shared/types.ts';
import {
  formatDateTime,
  formatUptime,
  getCategoryLabel,
  getWhatsAppStatusColorClass,
  getWhatsAppStatusLabel,
} from '../lib/formatters.ts';
import type { NavSection } from './Sidebar.tsx';

interface DashboardViewProps {
  summary: DashboardSummary | null;
  loading: boolean;
  error: string | null;
  togglingBot: boolean;
  onToggleBot: (nextActive: boolean) => void;
  onNavigate: (section: NavSection | 'whatsapp' | 'blocked' | 'logs', conversationId?: string) => void;
}

export function DashboardView({
  summary,
  loading,
  error,
  togglingBot,
  onToggleBot,
  onNavigate,
}: DashboardViewProps) {
  if (loading && !summary) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-28 bg-white border border-slate-200 rounded-xl p-5 animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
          <div className="lg:col-span-5 h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error && !summary) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-red-700 flex items-center gap-3">
        <AlertCircle className="w-5 h-5 shrink-0" />
        <div>
          <p className="font-semibold">לא ניתן לטעון את נתוני לוח הבקרה</p>
          <p className="text-sm text-red-600 mt-0.5">{error}</p>
        </div>
      </div>
    );
  }

  if (!summary) return null;

  const waConnected = summary.whatsapp.status === 'connected';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>סטטוס הבוט</span>
            <Power className="w-4 h-4 text-slate-400" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span
              className={`font-display text-xl font-bold ${
                summary.botActive ? 'text-emerald-700' : 'text-slate-700'
              }`}
            >
              {summary.botActive ? 'פעיל' : 'כבוי'}
            </span>
            <button
              type="button"
              disabled={togglingBot}
              onClick={() => onToggleBot(!summary.botActive)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                summary.botActive
                  ? 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                  : 'bg-teal-700 text-white hover:bg-teal-800'
              }`}
            >
              {summary.botActive ? 'השהה בוט' : 'הפעל בוט'}
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>חיבור WhatsApp</span>
            <QrCode className="w-4 h-4 text-slate-400" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span
              className={`font-display text-base font-bold truncate ${getWhatsAppStatusColorClass(
                summary.whatsapp.status
              )}`}
            >
              {getWhatsAppStatusLabel(summary.whatsapp.status)}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('whatsapp')}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              ניהול חיבור
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>הודעות שהתקבלו</span>
            <Inbox className="w-4 h-4 text-slate-400" />
          </div>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.metrics.receivedMessages}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>הודעות שנשלחו</span>
            <Send className="w-4 h-4 text-slate-400" />
          </div>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.metrics.sentMessages}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>שיחות פעילות</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.metrics.activeConversations}
          </p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 text-sm">
          {summary.geminiConfigured ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
          )}
          <div>
            <span className="font-medium text-slate-900">תשתית Gemini AI: </span>
            <span className={summary.geminiConfigured ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
              {summary.geminiConfigured
                ? 'מחובר ומוכן להפקת תשובות אוטומטיות'
                : 'מפתח GEMINI_API_KEY אינו מוגדר בסביבת השרת'}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 tabular-nums">
          <span>שם הבוט: {summary.botName || 'לא הוגדר'}</span>
          <span aria-hidden="true">·</span>
          <span>שיחות בטיפול אנושי: {summary.metrics.manualTakeoverCount}</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onNavigate('blocked')}
            className="hover:text-teal-700 hover:underline cursor-pointer"
          >
            מספרים חסומים לבוט: {summary.metrics.blockedNumbersCount}
          </button>
          <span aria-hidden="true">·</span>
          <span>שגיאות מתועדות: {summary.metrics.errorCount}</span>
          <span aria-hidden="true">·</span>
          <span>ניתוקים (24 ש׳): {summary.whatsapp.disconnectsLast24h}</span>
          <span aria-hidden="true">·</span>
          <span>ניסיונות חיבור חוזר: {summary.whatsapp.reconnectAttempts}</span>
          <span aria-hidden="true">·</span>
          <span>זמן פעילות שרת: {formatUptime(summary.whatsapp.uptimeSeconds)}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              שיחות אחרונות עם מתאמנים
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('conversations')}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>לכל השיחות</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          {summary.recentConversations.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900">
                  עדיין לא התקבלו שיחות ממתאמנים
                </p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  ברגע שתחבר את WhatsApp ותתקבל הודעה ראשונה ממתאמן, השיחה תישמר ותופיע כאן בזמן אמת.
                </p>
              </div>
              {!waConnected && (
                <button
                  type="button"
                  onClick={() => onNavigate('whatsapp')}
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors cursor-pointer"
                >
                  עבור לחיבור WhatsApp
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {summary.recentConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onNavigate('conversations', conv.id)}
                  className="w-full text-right px-5 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-4 cursor-pointer"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-semibold text-slate-900 truncate">
                        {conv.contactName}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-xs text-slate-500 tabular-nums" dir="ltr">
                        {conv.phone}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          conv.isBlocked
                            ? 'text-red-700'
                            : conv.manualTakeover
                              ? 'text-amber-700'
                              : 'text-teal-700'
                        }`}
                      >
                        {conv.isBlocked
                          ? 'חסום לבוט (טיפול אנושי)'
                          : conv.manualTakeover
                            ? 'טיפול אנושי'
                            : 'מענה אוטומטי'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 truncate">
                      {conv.lastMessageText || 'ללא הודעות טקסט'}
                    </p>
                  </div>
                  <div className="text-left shrink-0 space-y-1">
                    <p className="font-mono text-xs text-slate-500 tabular-nums">
                      {formatDateTime(conv.lastMessageAt)}
                    </p>
                    <p className="text-xs text-slate-400 tabular-nums">
                      {conv.messageCount} הודעות
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              יומן פעילות אחרון
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>היסטוריה מלאה</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          {summary.recentLogs.length === 0 ? (
            <div className="p-8 text-center space-y-1">
              <p className="text-sm font-medium text-slate-900">אין עדיין תיעוד פעילות</p>
              <p className="text-xs text-slate-500">
                פעולות חיבור, הודעות נכנסות/יוצאות ושגיאות יתועדו כאן אוטומטית.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {summary.recentLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span
                      className={`font-medium ${
                        log.level === 'error'
                          ? 'text-red-600'
                          : log.level === 'warning'
                            ? 'text-amber-700'
                            : 'text-slate-600'
                      }`}
                    >
                      {getCategoryLabel(log.category)}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-900">{log.title}</p>
                  {log.details && (
                    <p className="text-xs text-slate-600 truncate">{log.details}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
