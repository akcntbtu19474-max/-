import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Save } from 'lucide-react';
import type { BotSettings } from '../../shared/types.ts';
import { formatDateTime } from '../lib/formatters.ts';

interface BotSettingsViewProps {
  settings: BotSettings | null;
  geminiConfigured: boolean;
  loading: boolean;
  onSave: (payload: Omit<BotSettings, 'updatedAt'>) => Promise<void>;
}

export function BotSettingsView({
  settings,
  geminiConfigured,
  loading,
  onSave,
}: BotSettingsViewProps) {
  const [isActive, setIsActive] = useState(false);
  const [botName, setBotName] = useState('');
  const [personality, setPersonality] = useState('');
  const [systemInstructions, setSystemInstructions] = useState('');
  const [businessInfo, setBusinessInfo] = useState('');
  const [pricingInfo, setPricingInfo] = useState('');
  const [workingHours, setWorkingHours] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!settings) return;
    setIsActive(settings.isActive);
    setBotName(settings.botName);
    setPersonality(settings.personality);
    setSystemInstructions(settings.systemInstructions);
    setBusinessInfo(settings.businessInfo);
    setPricingInfo(settings.pricingInfo);
    setWorkingHours(settings.workingHours);
  }, [settings]);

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

  if (loading && !settings) {
    return (
      <div className="max-w-3xl space-y-4">
        <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-96 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-3xl space-y-6">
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
  );
}
