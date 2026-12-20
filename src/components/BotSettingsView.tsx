import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
} from 'lucide-react';
import type { BotSettings, HandoffAlertRecord } from '../../shared/types.ts';
import { formatDateTime } from '../lib/formatters.ts';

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
  const [handoffAlertPhonesInput, setHandoffAlertPhonesInput] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [testingAlert, setTestingAlert] = useState(false);
  const [testAlertSuccess, setTestAlertSuccess] = useState<string | null>(null);
  const [testAlertError, setTestAlertError] = useState<string | null>(null);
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
    setHandoffAlertPhonesInput(list.join(', '));
  }, [settings]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    const parsedPhones = handoffAlertPhonesInput
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await onSave({
        isActive,
        botName,
        personality,
        systemInstructions,
        businessInfo,
        pricingInfo,
        workingHours,
        handoffAlertPhone: parsedPhones[0] ?? '',
        handoffAlertPhones: parsedPhones,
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

  async function handleSendTest(targetPhone?: string) {
    if (testingAlert) return;
    const phoneToTest = (
      targetPhone ??
      handoffAlertPhonesInput
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .find(Boolean) ??
      ''
    ).trim();
    if (!phoneToTest) return;
    setTestingAlert(true);
    setTestAlertSuccess(null);
    setTestAlertError(null);
    try {
      const alert = await onSendTestAlert(phoneToTest);
      if (alert.status === 'sent' && alert.waMessageId) {
        setTestAlertSuccess(
          `הודעת הבדיקה נשלחה בהצלחה ל-${alert.targetPhone} (אישור WhatsApp: ${alert.waMessageId}).`
        );
      } else {
        setTestAlertError(
          alert.errorMessage || 'לא התקבל אישור שליחה מתשתית WhatsApp.'
        );
      }
    } catch (err: unknown) {
      setTestAlertError(
        err instanceof Error ? err.message : 'כשל בשליחת הודעת בדיקה להתראה'
      );
    } finally {
      setTestingAlert(false);
    }
  }

  async function handleRetry(alertId: number) {
    if (retryingId !== null) return;
    setRetryingId(alertId);
    setTestAlertSuccess(null);
    setTestAlertError(null);
    try {
      const updated = await onRetryAlert(alertId);
      if (updated.status === 'sent' && updated.waMessageId) {
        setTestAlertSuccess(
          `ההתראה נשלחה מחדש בהצלחה ל-${updated.targetPhone} (אישור WhatsApp: ${updated.waMessageId}).`
        );
      } else {
        setTestAlertError(updated.errorMessage || 'הניסיון החוזר נכשל.');
      }
    } catch (err: unknown) {
      setTestAlertError(
        err instanceof Error ? err.message : 'שגיאה בניסיון חוזר לשליחת ההתראה'
      );
    } finally {
      setRetryingId(null);
    }
  }

  const failedAlertsCount = handoffAlerts.filter((a) => a.status === 'failed').length;

  if (loading && !settings) {
    return (
      <div className="max-w-3xl space-y-4">
        <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-96 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-6">
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold text-slate-900">
              הפעלה וכיבוי של המענה האוטומטי
            </h2>
            <p className="text-xs text-slate-500">
              כאשר הבוט פעיל, הודעות נכנסות ממתאמנים שאינן במצב השתלטות ידנית ייענו אוטומטית דרך Gemini API.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={isActive}
            onClick={() => setIsActive((prev) => !prev)}
            className={`inline-flex items-center gap-2.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isActive
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
            }`}
          >
            <span>{isActive ? 'הבוט פעיל' : 'הבוט כבוי'}</span>
          </button>
        </div>

        {/* Human handoff WhatsApp alerts configuration */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-teal-700 shrink-0" />
                <h2 className="font-display text-base font-bold text-slate-900">
                  התראות WhatsApp לנציג אנושי
                </h2>
              </div>
              <p className="text-xs text-slate-500">
                בכל פעם שלקוח מבקש לעבור לנציג אנושי, תישלח התראת WhatsApp עצמאית לכל אחד ממספרי המנהלים המוגדרים כאן (מופרדים בפסיק), עם פרטי הלקוח, ההודעה והשעה.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="handoffAlertPhones"
              className="block text-sm font-medium text-slate-900"
            >
              מספרי WhatsApp לקבלת התראות (מופרדים בפסיק)
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="handoffAlertPhones"
                type="text"
                dir="ltr"
                maxLength={240}
                value={handoffAlertPhonesInput}
                onChange={(e) => setHandoffAlertPhonesInput(e.target.value)}
                placeholder="+972502792572, +972543936319"
                className="flex-1 px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 text-right sm:text-left"
              />
              <button
                type="button"
                onClick={() => handleSendTest()}
                disabled={testingAlert || !handoffAlertPhonesInput.trim()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span>{testingAlert ? 'שולח בדיקה...' : 'בדיקה למספר הראשון'}</span>
              </button>
            </div>
            {settings &&
              ((settings.handoffAlertPhones && settings.handoffAlertPhones.length > 0) ||
                settings.handoffAlertPhone) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {(settings.handoffAlertPhones && settings.handoffAlertPhones.length > 0
                    ? settings.handoffAlertPhones
                    : [settings.handoffAlertPhone]
                  ).map((phone) => (
                    <button
                      key={phone}
                      type="button"
                      onClick={() => handleSendTest(phone)}
                      disabled={testingAlert}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono bg-slate-50 border border-slate-200 text-slate-700 rounded-md hover:border-teal-300 hover:text-teal-800 cursor-pointer disabled:opacity-50"
                      dir="ltr"
                      title={`שלח הודעת בדיקה ל-${phone}`}
                    >
                      <Send className="w-3 h-3 shrink-0" />
                      <span>{phone}</span>
                    </button>
                  ))}
                </div>
              )}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>
                שמור במסד הנתונים בפורמט בינלאומי ({
                  settings?.handoffAlertPhones && settings.handoffAlertPhones.length > 0
                    ? settings.handoffAlertPhones.join(', ')
                    : settings?.handoffAlertPhone || 'לא מוגדר'
                }).
              </span>
              {!waConnected && (
                <span className="text-amber-700 font-medium">
                  חיבור WhatsApp אינו מחובר כרגע — לא ניתן לשלוח התראות עד לחיבור.
                </span>
              )}
            </div>
          </div>

          {testAlertSuccess && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 flex items-start gap-2 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span className="break-all">{testAlertSuccess}</span>
            </div>
          )}

          {testAlertError && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2 text-xs text-red-900">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{testAlertError}</span>
            </div>
          )}
        </div>

        {!geminiConfigured && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3 text-sm text-amber-900">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">מפתח Gemini API אינו מוגדר בסביבת השרת</p>
              <p className="text-xs text-amber-800 mt-0.5">
                ניתן לשמור את הגדרות הבוט כבר עכשיו, אך הפקת תשובות אוטומטיות דורשת הגדרת GEMINI_API_KEY בצד השרת.
              </p>
            </div>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="space-y-1.5">
            <label htmlFor="botName" className="block text-sm font-medium text-slate-900">
              שם הבוט
            </label>
            <input
              id="botName"
              type="text"
              maxLength={120}
              value={botName}
              onChange={(e) => setBotName(e.target.value)}
              placeholder="לדוגמה: עוזר האימונים של סטודיו איתן"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="personality" className="block text-sm font-medium text-slate-900">
              אישיות וסגנון דיבור
            </label>
            <textarea
              id="personality"
              rows={3}
              maxLength={1500}
              value={personality}
              onChange={(e) => setPersonality(e.target.value)}
              placeholder="לדוגמה: אנרגטי, מקצועי, מדבר בגובה העיניים, שואל שאלות קצרות להבנת מטרות המתאמן ומניע לקביעת אימון היכרות."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="systemInstructions"
              className="block text-sm font-medium text-slate-900"
            >
              הוראות קבועות לבוט
            </label>
            <textarea
              id="systemInstructions"
              rows={4}
              maxLength={4000}
              value={systemInstructions}
              onChange={(e) => setSystemInstructions(e.target.value)}
              placeholder="לדוגמה: לעולם לא לתת אבחנה רפואית. אם מתאמן מציין פציעה, להפנות לשיחה טלפונית עם המאמן. לשאול תמיד מה הניסיון הקודם באימונים ומה הזמינות השבועית."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="businessInfo" className="block text-sm font-medium text-slate-900">
              מידע עסקי
            </label>
            <textarea
              id="businessInfo"
              rows={4}
              maxLength={4000}
              value={businessInfo}
              onChange={(e) => setBusinessInfo(e.target.value)}
              placeholder="לדוגמה: סטודיו לאימונים פונקציונליים ואימונים אישיים בתל אביב. סוגי אימונים: אימון אישי 1 על 1, זוגות, וקבוצות קטנות עד 6 מתאמנים."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label htmlFor="pricingInfo" className="block text-sm font-medium text-slate-900">
                מחירים וחבילות
              </label>
              <textarea
                id="pricingInfo"
                rows={4}
                maxLength={3000}
                value={pricingInfo}
                onChange={(e) => setPricingInfo(e.target.value)}
                placeholder="פירוט מסלולים, מחירי אימוני ניסיון, כרטיסיות או מנויים חודשיים."
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="workingHours" className="block text-sm font-medium text-slate-900">
                שעות פעילות
              </label>
              <textarea
                id="workingHours"
                rows={4}
                maxLength={1500}
                value={workingHours}
                onChange={(e) => setWorkingHours(e.target.value)}
                placeholder="לדוגמה: א׳–ה׳ 06:30–21:30 · יום ו׳ 07:00–14:00 · שבת סגור."
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
          </div>
        </div>

        {saveMessage && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center gap-2.5 text-sm text-emerald-800">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{saveMessage}</span>
          </div>
        )}

        {saveError && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 flex items-center gap-2.5 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{saveError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {settings?.updatedAt ? `נשמר לאחרונה: ${formatDateTime(settings.updatedAt)}` : ''}
          </span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'שומר...' : 'שמור הגדרות'}</span>
          </button>
        </div>
      </form>

      {/* Delivery history & retry queue for human handoff alerts */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>רענן</span>
          </button>
        </div>

        {handoffAlerts.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            עדיין לא נשלחו התראות העברה לנציג או הודעות בדיקה.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4 whitespace-nowrap">תאריך ושעה</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">סוג</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">יעד</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">סטטוס</th>
                  <th className="py-2.5 px-4">פרטים / שגיאה</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">פעולה</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {handoffAlerts.map((alert) => (
                  <tr key={alert.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(alert.requestedAt)}
                    </td>
                    <td className="py-3 px-4 text-slate-800 font-medium whitespace-nowrap">
                      {alert.kind === 'test' ? 'בדיקה' : 'בקשת נציג'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap" dir="ltr">
                      {alert.targetPhone}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {alert.status === 'sent' && alert.waMessageId ? (
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>נשלחה באישור</span>
                        </span>
                      ) : alert.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-red-600">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>
                            נכשלה ({alert.attempts}/{alert.maxAttempts ?? 4})
                          </span>
                        </span>
                      ) : alert.nextRetryAt ? (
                        <span className="text-amber-700 font-medium">
                          ממתין לניסיון חוזר ({alert.attempts}/{alert.maxAttempts ?? 4})
                        </span>
                      ) : (
                        <span className="text-amber-700 font-medium">בתהליך</span>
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
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-50"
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
      </div>
    </div>
  );
}
