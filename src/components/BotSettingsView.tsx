import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Eye,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import type { BotSettings, HandoffAlertRecord } from '../../shared/types.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { HandoffAlertPhonesManager } from './HandoffAlertPhonesManager.tsx';
import { InlineBanner, PageHeader, SkeletonRows } from './ui.tsx';

interface BotSettingsViewProps {
  settings: BotSettings | null;
  geminiConfigured: boolean;
  loading: boolean;
  waConnected: boolean;
  handoffAlerts: HandoffAlertRecord[];
  loadingAlerts: boolean;
  onSave: (payload: Omit<BotSettings, 'updatedAt'>) => Promise<void>;
  onSendTestAlert: (phone: string) => Promise<HandoffAlertRecord>;
  onRetryAlert: (alertId: number) => Promise<HandoffAlertRecord>;
  onRefreshAlerts: () => void;
}

export function BotSettingsView({
  settings,
  geminiConfigured,
  loading,
  waConnected,
  handoffAlerts,
  loadingAlerts,
  onSave,
  onSendTestAlert,
  onRetryAlert,
  onRefreshAlerts,
}: BotSettingsViewProps) {
  const [isActive, setIsActive] = useState(false);
  const [botName, setBotName] = useState('');
  const [personality, setPersonality] = useState('');
  const [systemInstructions, setSystemInstructions] = useState('');
  const [businessInfo, setBusinessInfo] = useState('');
  const [pricingInfo, setPricingInfo] = useState('');
  const [workingHours, setWorkingHours] = useState('');
  const [handoffAlertPhones, setHandoffAlertPhones] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [historyMessage, setHistoryMessage] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<number | null>(null);

  useEffect(() => {
    if (!settings) return;
    setIsActive(settings.isActive);
    setBotName(settings.botName);
    setPersonality(settings.personality);
    setSystemInstructions(settings.systemInstructions);
    setBusinessInfo(settings.businessInfo);
    setPricingInfo(settings.pricingInfo);
    setWorkingHours(settings.workingHours);
    const list =
      settings.handoffAlertPhones && settings.handoffAlertPhones.length > 0
        ? settings.handoffAlertPhones
        : settings.handoffAlertPhone
          ? [settings.handoffAlertPhone]
          : [];
    setHandoffAlertPhones(list);
  }, [settings]);

  async function handlePersistAlertPhones(nextPhones: string[]) {
    const base = settings ?? {
      isActive,
      botName,
      personality,
      systemInstructions,
      businessInfo,
      pricingInfo,
      workingHours,
      handoffAlertPhone: '',
      handoffAlertPhones: [],
    };
    await onSave({
      isActive: base.isActive,
      botName: base.botName,
      personality: base.personality,
      systemInstructions: base.systemInstructions,
      businessInfo: base.businessInfo,
      pricingInfo: base.pricingInfo,
      workingHours: base.workingHours,
      handoffAlertPhone: nextPhones[0] ?? '',
      handoffAlertPhones: nextPhones,
    });
    setHandoffAlertPhones(nextPhones);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      await onSave({
        isActive,
        botName,
        personality,
        systemInstructions,
        businessInfo,
        pricingInfo,
        workingHours,
        handoffAlertPhone: handoffAlertPhones[0] ?? '',
        handoffAlertPhones,
      });
      setSaveMessage('ההגדרות נשמרו בהצלחה במסד הנתונים.');
    } catch (err: unknown) {
      setSaveError(
        err instanceof Error ? err.message : 'שגיאה בשמירת הגדרות הבוט'
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleRetry(alertId: number) {
    if (retryingId !== null) return;
    setRetryingId(alertId);
    setHistoryMessage(null);
    setHistoryError(null);
    try {
      const updated = await onRetryAlert(alertId);
      if (updated.status === 'sent' && updated.waMessageId) {
        setHistoryMessage(
          `ההתראה נשלחה מחדש בהצלחה ל-${updated.targetPhone} (אישור WhatsApp: ${updated.waMessageId}).`
        );
      } else {
        setHistoryError(updated.errorMessage || 'הניסיון החוזר נכשל.');
      }
    } catch (err: unknown) {
      setHistoryError(
        err instanceof Error ? err.message : 'שגיאה בניסיון חוזר לשליחת ההתראה'
      );
    } finally {
      setRetryingId(null);
    }
  }

  const failedAlertsCount = handoffAlerts.filter((a) => a.status === 'failed').length;
  const displayBotName = botName.trim() || 'העוזר הדיגיטלי של No Limits';

  if (loading && !settings) {
    return (
      <div className="nl-card">
        <SkeletonRows rows={6} />
      </div>
    );
  }

  return (
    <div className="space-y-6 nl-fade-up">
      <PageHeader
        title="הגדרות בוט ומערכת"
        description="שליטה בהפעלת המענה האוטומטי, אישיות הבוט, מספרי התראות WhatsApp והנחיות קבועות."
        icon={SlidersHorizontal}
        actions={
          <button
            type="button"
            role="switch"
            aria-checked={isActive}
            onClick={() => setIsActive((prev) => !prev)}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap ${
              isActive
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>{isActive ? 'מענה אוטומטי פעיל' : 'מענה אוטומטי כבוי'}</span>
          </button>
        }
      />

      {!geminiConfigured && (
        <InlineBanner
          type="warning"
          text="מפתח Gemini API אינו מוגדר בסביבת השרת. ניתן לשמור הגדרות כבר עכשיו, אך הפקת תשובות חכמות דורשת הגדרת GEMINI_API_KEY."
        />
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleSubmit} className="xl:col-span-8 space-y-6">
          {/* Dedicated multi-recipient WhatsApp handoff alert numbers manager */}
          <HandoffAlertPhonesManager
            phones={handoffAlertPhones}
            waConnected={waConnected}
            disabled={saving}
            onPersistPhones={handlePersistAlertPhones}
            onSendTestAlert={onSendTestAlert}
          />

          {/* Identity & Personality */}
          <section className="nl-card p-5 sm:p-6 space-y-5">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                זהות, טון והנחיות שיחה
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                משפיעים ישירות על הסגנון והכללים של תשובות ה-AI בשיחות מול לקוחות.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="botName" className="block text-xs font-semibold text-slate-700">
                שם הבוט
              </label>
              <input
                id="botName"
                type="text"
                maxLength={120}
                value={botName}
                onChange={(e) => setBotName(e.target.value)}
                placeholder="לדוגמה: עוזר האימונים של No Limits Studio"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700 focus:bg-white transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personality" className="block text-xs font-semibold text-slate-700">
                אישיות וסגנון דיבור
              </label>
              <textarea
                id="personality"
                rows={3}
                maxLength={1500}
                value={personality}
                onChange={(e) => setPersonality(e.target.value)}
                placeholder="לדוגמה: אנרגטי, מקצועי, מדבר בגובה העיניים, שואל שאלות קצרות ומניע לקביעת אימון ניסיון."
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700 focus:bg-white transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="systemInstructions" className="block text-xs font-semibold text-slate-700">
                הוראות קבועות לבוט
              </label>
              <textarea
                id="systemInstructions"
                rows={4}
                maxLength={4000}
                value={systemInstructions}
                onChange={(e) => setSystemInstructions(e.target.value)}
                placeholder="לדוגמה: לעולם לא לתת אבחנה רפואית. במקרה של פציעה, להציע שיחה עם נציג אנושי."
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700 focus:bg-white transition-colors"
              />
            </div>
          </section>

          {/* Studio info synced to Gemini */}
          <section className="nl-card p-5 sm:p-6 space-y-5">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                מידע עסקי, מחירון ושעות פעילות
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                מידע משלים המשולב יחד עם מקור האמת המרכזי של הסטודיו.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="businessInfo" className="block text-xs font-semibold text-slate-700">
                מידע עסקי
              </label>
              <textarea
                id="businessInfo"
                rows={4}
                maxLength={4000}
                value={businessInfo}
                onChange={(e) => setBusinessInfo(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700 focus:bg-white transition-colors"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="pricingInfo" className="block text-xs font-semibold text-slate-700">
                  מחירים וחבילות
                </label>
                <textarea
                  id="pricingInfo"
                  rows={4}
                  maxLength={3000}
                  value={pricingInfo}
                  onChange={(e) => setPricingInfo(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700 focus:bg-white transition-colors"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="workingHours" className="block text-xs font-semibold text-slate-700">
                  שעות פעילות
                </label>
                <textarea
                  id="workingHours"
                  rows={4}
                  maxLength={1500}
                  value={workingHours}
                  onChange={(e) => setWorkingHours(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700 focus:bg-white transition-colors"
                />
              </div>
            </div>
          </section>

          {saveMessage && (
            <InlineBanner type="success" text={saveMessage} onDismiss={() => setSaveMessage(null)} />
          )}
          {saveError && (
            <InlineBanner type="error" text={saveError} onDismiss={() => setSaveError(null)} />
          )}

          <div className="flex flex-wrap items-center justify-between gap-4">
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {settings?.updatedAt ? `נשמר לאחרונה: ${formatDateTime(settings.updatedAt)}` : ''}
            </span>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-xl hover:bg-teal-800 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'שומר...' : 'שמור הגדרות'}</span>
            </button>
          </div>
        </form>

        {/* Live Bot Message Preview sidebar */}
        <aside className="xl:col-span-4 xl:sticky xl:top-20 space-y-4">
          <section className="nl-card overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0B1215] text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-teal-400" />
                <h3 className="font-display text-sm font-bold">תצוגה מקדימה לשיחה</h3>
              </div>
              <span className={`text-[11px] font-semibold ${isActive ? 'text-emerald-300' : 'text-slate-400'}`}>
                {isActive ? 'פעיל' : 'מושהה'}
              </span>
            </div>

            <div className="p-4 bg-[#F4F6F5] space-y-3 text-xs">
              <div className="ml-auto max-w-[85%] bg-white border border-slate-200 rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-slate-800">
                <p className="text-[10px] text-slate-400 mb-0.5 font-medium">מתאמן (דוגמה)</p>
                <p>היי, אשמח לשמוע על אימון ניסיון אצלכם</p>
              </div>

              <div className="mr-auto max-w-[90%] bg-teal-700 text-white rounded-2xl rounded-tl-sm px-3.5 py-2.5 space-y-1.5 shadow-xs">
                <div className="flex items-center gap-1 text-[10px] text-teal-100">
                  <Bot className="w-3 h-3" />
                  <span className="font-semibold">{displayBotName}</span>
                </div>
                <p className="leading-relaxed">
                  היי! איזה כיף שפנית ל-No Limits Studio! נשמח לקבוע לך אימון ניסיון ב-50 ₪ ולהכיר אותך. באיזה יום ושעה הכי נוח לך להגיע?
                </p>
              </div>

              {!isActive && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-center">
                  שים לב: כשהבוט כבוי, הודעות נכנסות לא ייענו אוטומטית עד להפעלה מחדש.
                </p>
              )}
            </div>

            <div className="p-4 bg-white border-t border-slate-200/80 space-y-2 text-[11px] text-slate-500">
              <p className="font-semibold text-slate-700">סיכום הגדרות נוכחי (לפני שמירה):</p>
              <p className="leading-relaxed">
                <span className="text-slate-400">סגנון: </span>
                <span className="text-slate-700">
                  {personality.trim()
                    ? `${personality.trim().slice(0, 90)}${personality.trim().length > 90 ? '…' : ''}`
                    : 'ברירת מחדל — טבעי, מקצועי ואדיב'}
                </span>
              </p>
              <p>
                <span className="text-slate-400">מספרי התראה לנציג: </span>
                <span className="font-mono font-semibold text-slate-800 tabular-nums">
                  {handoffAlertPhones.length}
                </span>
              </p>
            </div>
          </section>
        </aside>
      </div>

      {/* Delivery history & retry queue for human handoff alerts */}
      <section className="nl-card overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
              מעקב שליחת התראות לנציג אנושי
              {failedAlertsCount > 0 ? ` (${failedAlertsCount} נכשלו)` : ''}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              התראה מוצגת כ״נשלחה באישור״ רק לאחר שהתקבל מזהה אישור מתשתית WhatsApp.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshAlerts}
            disabled={loadingAlerts}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingAlerts ? 'animate-spin' : ''}`} />
            <span>רענן</span>
          </button>
        </div>

        {(historyMessage || historyError) && (
          <div className="px-5 sm:px-6 pt-3">
            {historyMessage && (
              <InlineBanner type="success" text={historyMessage} onDismiss={() => setHistoryMessage(null)} />
            )}
            {historyError && (
              <InlineBanner type="error" text={historyError} onDismiss={() => setHistoryError(null)} />
            )}
          </div>
        )}

        {handoffAlerts.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            עדיין לא נשלחו התראות העברה לנציג או הודעות בדיקה.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/80 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 px-4 whitespace-nowrap">תאריך ושעה</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">סוג</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">יעד</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">סטטוס</th>
                  <th className="py-2.5 px-4">פרטים / שגיאה</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">פעולה</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {handoffAlerts.map((alert) => (
                  <tr key={alert.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(alert.requestedAt)}
                    </td>
                    <td className="py-3 px-4 text-slate-800 font-semibold whitespace-nowrap">
                      {alert.kind === 'test' ? 'בדיקה' : 'בקשת נציג'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap" dir="ltr">
                      {alert.targetPhone}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {alert.status === 'sent' && alert.waMessageId ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>נשלחה באישור</span>
                        </span>
                      ) : alert.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-red-600">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>נכשלה ({alert.attempts}/{alert.maxAttempts ?? 4})</span>
                        </span>
                      ) : alert.nextRetryAt ? (
                        <span className="text-amber-700 font-semibold">
                          ממתין לניסיון חוזר ({alert.attempts}/{alert.maxAttempts ?? 4})
                        </span>
                      ) : (
                        <span className="text-amber-700 font-semibold">בתהליך</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs">
                      {alert.status === 'sent' && alert.waMessageId ? (
                        <div className="space-y-0.5">
                          {alert.customerPhone && (
                            <div className="text-slate-800">
                              {alert.customerName && alert.customerName !== alert.customerPhone
                                ? `${alert.customerName} (${alert.customerPhone})`
                                : alert.customerPhone}
                            </div>
                          )}
                          <div className="font-mono text-[11px] text-slate-500 truncate" dir="ltr">
                            ID: {alert.waMessageId}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <div className={alert.status === 'failed' ? 'text-red-700' : 'text-amber-800'}>
                            {alert.errorMessage || 'ממתין לאישור שליחה מתשתית WhatsApp'}
                          </div>
                          {alert.nextRetryAt && alert.status === 'pending' && (
                            <div className="text-[11px] text-slate-500">
                              ניסיון חוזר מתוכנן: {formatDateTime(alert.nextRetryAt)}
                            </div>
                          )}
                          {alert.customerPhone && (
                            <div className="text-slate-500">{alert.customerPhone}</div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {alert.status === 'failed' || (alert.status === 'pending' && alert.nextRetryAt) ? (
                        <button
                          type="button"
                          onClick={() => handleRetry(alert.id)}
                          disabled={retryingId === alert.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{retryingId === alert.id ? 'שולח...' : 'נסה שוב'}</span>
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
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
