import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  KeyRound,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wifi,
} from 'lucide-react';
import type {
  ArboxConnectionDiagnostics,
  ArboxConnectionStatus,
  ArboxEndpointCheckResult,
  ArboxErrorLogEntry,
  ArboxPaymentSummary,
  ArboxSessionRecord,
  ArboxStatusSummary,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';

interface ArboxViewProps {
  status: ArboxStatusSummary | null;
  sessions: ArboxSessionRecord[];
  errors: ArboxErrorLogEntry[];
  payments: ArboxPaymentSummary | null;
  diagnostics: ArboxConnectionDiagnostics | null;
  loading: boolean;
  busy: boolean;
  actionMessage: { type: 'success' | 'error'; text: string } | null;
  onRefresh: () => Promise<void>;
  onSaveConfig: (payload: {
    apiKey?: string;
    locationId?: string | null;
    syncIntervalMinutes?: number;
    freshnessTtlMinutes?: number;
    botLiveScheduleEnabled?: boolean;
    bookingApiEnabled?: boolean;
  }) => Promise<void>;
  onClearKey: () => Promise<void>;
  onTestConnection: () => Promise<void>;
  onManualSync: () => Promise<void>;
  onRetryPaymentConfirmation: (paymentId: number) => Promise<void>;
}

const STATUS_META: Record<
  ArboxConnectionStatus,
  { label: string; color: string; bg: string; border: string }
> = {
  connected: {
    label: 'מחובר',
    color: 'text-emerald-700',
    bg: 'bg-emerald-50',
    border: 'border-emerald-200',
  },
  disconnected: {
    label: 'מנותק',
    color: 'text-slate-700',
    bg: 'bg-slate-100',
    border: 'border-slate-200',
  },
  pending_setup: {
    label: 'ממתין להגדרה',
    color: 'text-amber-800',
    bg: 'bg-amber-50',
    border: 'border-amber-200',
  },
  auth_error: {
    label: 'שגיאת אימות',
    color: 'text-red-700',
    bg: 'bg-red-50',
    border: 'border-red-200',
  },
  server_error: {
    label: 'שגיאת שרת',
    color: 'text-red-700',
    bg: 'bg-red-50',
    border: 'border-red-200',
  },
};

export function ArboxView({
  status,
  sessions,
  errors,
  payments,
  diagnostics,
  loading,
  busy,
  actionMessage,
  onRefresh,
  onSaveConfig,
  onClearKey,
  onTestConnection,
  onManualSync,
  onRetryPaymentConfirmation,
}: ArboxViewProps) {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [locationIdInput, setLocationIdInput] = useState('');
  const [syncInterval, setSyncInterval] = useState(5);
  const [freshnessTtl, setFreshnessTtl] = useState(10);
  const [botLiveEnabled, setBotLiveEnabled] = useState(true);
  const [bookingEnabled, setBookingEnabled] = useState(false);
  const [sessionSearch, setSessionSearch] = useState('');
  const [holdReasonsLoading, setHoldReasonsLoading] = useState(false);
  const [holdReasonsResult, setHoldReasonsResult] = useState<{
    count: number;
    reasons: Array<{ id: string; name: string }>;
  } | null>(null);
  const [holdReasonsError, setHoldReasonsError] = useState<string | null>(null);

  async function handleCheckHoldReasons() {
    if (holdReasonsLoading) return;
    setHoldReasonsLoading(true);
    setHoldReasonsError(null);
    setHoldReasonsResult(null);
    try {
      const res = await api.getArboxHoldReasons();
      setHoldReasonsResult({
        count: res.count,
        reasons: Array.isArray(res.reasons) ? res.reasons : [],
      });
    } catch (err: unknown) {
      setHoldReasonsError(
        err instanceof Error && err.message
          ? err.message
          : 'לא ניתן היה לשלוף את סיבות ההקפאה מ־Arbox.'
      );
    } finally {
      setHoldReasonsLoading(false);
    }
  }

  useEffect(() => {
    if (!status) return;
    setLocationIdInput(status.config.locationId ?? '');
    setSyncInterval(status.config.syncIntervalMinutes);
    setFreshnessTtl(status.config.freshnessTtlMinutes);
    setBotLiveEnabled(status.config.botLiveScheduleEnabled);
    setBookingEnabled(status.config.bookingApiEnabled);
  }, [status]);

  const currentStatus: ArboxConnectionStatus = status?.connectionStatus ?? 'pending_setup';
  const meta = STATUS_META[currentStatus];

  const filteredSessions = sessions.filter((s) => {
    if (!sessionSearch.trim()) return true;
    const q = sessionSearch.trim().toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      s.date.includes(q) ||
      s.startTime.includes(q) ||
      (s.coachName?.toLowerCase().includes(q) ?? false) ||
      (s.classType?.toLowerCase().includes(q) ?? false)
    );
  });

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await onSaveConfig({
      apiKey: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
      locationId: locationIdInput.trim() || null,
      syncIntervalMinutes: Number(syncInterval) || 5,
      freshnessTtlMinutes: Number(freshnessTtl) || 10,
      botLiveScheduleEnabled: botLiveEnabled,
      bookingApiEnabled: bookingEnabled,
    });
    setApiKeyInput('');
  }

  if (loading && !status) {
    return (
      <div className="space-y-4">
        <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6 nl-fade-up">
      {/* Status overview */}
      <section className="nl-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <CalendarCheck className="w-5 h-5 text-teal-700" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                אינטגרציית Arbox (API v3)
              </h2>
              <span
                className={`text-xs font-semibold ${meta.color}`}
              >
                · {meta.label}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              חיבור שרת-לשרת מול ה-API הרשמי של Arbox (
              <span className="font-mono" dir="ltr">
                arboxserver.arboxapp.com/api/public/v3
              </span>
              ) לנתוני לוח אימונים ותפוסה מצטברים בלבד — ללא חשיפת פרטים אישיים של מתאמנים.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onRefresh()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>רענון</span>
            </button>
            <button
              type="button"
              disabled={busy || !status?.config.hasApiKey}
              onClick={() => void onTestConnection()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>בדיקת חיבור</span>
            </button>
            <button
              type="button"
              disabled={busy || holdReasonsLoading}
              onClick={() => void handleCheckHoldReasons()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
            >
              <ListChecks className={`w-3.5 h-3.5 text-teal-700 ${holdReasonsLoading ? 'animate-pulse' : ''}`} />
              <span>{holdReasonsLoading ? 'בודק...' : 'בדיקת סיבות הקפאה'}</span>
            </button>
            <button
              type="button"
              disabled={busy || !status?.config.hasApiKey}
              onClick={() => void onManualSync()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${status?.syncInProgress ? 'animate-spin' : ''}`} />
              <span>סנכרון ידני</span>
            </button>
          </div>
        </div>

        {actionMessage && (
          <div
            className={`px-4 py-3 rounded-lg border text-xs flex items-center gap-2 ${
              actionMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {actionMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{actionMessage.text}</span>
          </div>
        )}

        {holdReasonsError && (
          <div className="px-4 py-3 rounded-lg border bg-red-50 border-red-200 text-red-800 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>בדיקת סיבות הקפאה נכשלה: {holdReasonsError}</span>
          </div>
        )}

        {holdReasonsResult && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <h3 className="font-display text-sm font-bold text-slate-900">
                  סיבות הקפאה מ־Arbox ({holdReasonsResult.count})
                </h3>
              </div>
              <span className="text-[11px] text-slate-500">
                קריאת GET בלבד — ללא שינוי נתונים או ביצוע הקפאה
              </span>
            </div>
            {holdReasonsResult.reasons.length === 0 ? (
              <p className="text-slate-600">לא התקבלו סיבות הקפאה פעילות מ־Arbox.</p>
            ) : (
              <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 font-medium w-28">ID</th>
                      <th className="px-3 py-2 font-medium">שם סיבת ההקפאה</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {holdReasonsResult.reasons.map((reason) => (
                      <tr key={reason.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-slate-700 tabular-nums" dir="ltr">
                          {reason.id}
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-900">{reason.name}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 pt-2">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-[11px] text-slate-500">סנכרון אחרון</p>
            <p className="text-xs font-semibold text-slate-900 mt-1 tabular-nums">
              {status?.lastSyncAt ? formatDateTime(status.lastSyncAt) : 'טרם סונכרן'}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-[11px] text-slate-500">ניסיון אחרון</p>
            <p className="text-xs font-semibold text-slate-900 mt-1 tabular-nums">
              {status?.lastAttemptAt ? formatDateTime(status.lastAttemptAt) : 'אין'}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-[11px] text-slate-500">אימונים מסונכרנים</p>
            <p className="text-sm font-bold text-slate-900 mt-1 tabular-nums">
              {status?.syncedSessionsCount ?? 0}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-[11px] text-slate-500">שגיאות</p>
            <p
              className={`text-sm font-bold mt-1 tabular-nums ${
                (status?.errorCount ?? 0) > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {status?.errorCount ?? 0}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg col-span-2 lg:col-span-1">
            <p className="text-[11px] text-slate-500">מצב השירות</p>
            <p className="text-xs font-semibold text-slate-900 mt-1">
              {status?.syncInProgress
                ? 'מסנכרן כעת...'
                : status?.serviceActive
                  ? `פעיל (Polling כל ${status.config.syncIntervalMinutes} דק׳)`
                  : 'כבוי'}
            </p>
          </div>
        </div>

        {status?.config.envOverridesDbKey && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              שים לב: קיימים שני מקורות מפתח במקביל — משתנה הסביבה{' '}
              <span className="font-mono font-semibold" dir="ltr">ARBOX_API_KEY</span>{' '}
              גובר כעת על המפתח השמור ב־DB. עדכון המפתח בטופס למטה לא ייכנס לתוקף כל עוד משתנה הסביבה מוגדר בשרת.
            </span>
          </div>
        )}

        {status?.authStandbyActive && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span>
              מצב <span className="font-mono font-semibold" dir="ltr">auth_standby</span> פעיל: הסנכרון האוטומטי מול Arbox הושהה לאחר שגיאת 401/403 כדי למנוע הצפת בקשות. המצב ישוחרר רק לאחר שבדיקת קריאת <span className="font-mono" dir="ltr">GET /v3/schedule</span> תחזור תקינה.
            </span>
          </div>
        )}

        {diagnostics && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-slate-900">
                תוצאות בדיקת חיבור והרשאות (קריאה בלבד)
              </h3>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {formatDateTime(diagnostics.checkedAt)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-slate-600 bg-white border border-slate-200 rounded-lg p-2.5">
              <div>
                <span className="text-slate-400">כתובת בסיס: </span>
                <span className="font-mono text-slate-800 break-all" dir="ltr">
                  {diagnostics.baseUrl}
                </span>
              </div>
              <div>
                <span className="text-slate-400">כותרת אימות: </span>
                <span className="font-mono text-slate-800" dir="ltr">
                  {diagnostics.authHeaderName}
                </span>
              </div>
              <div>
                <span className="text-slate-400">מקור מפתח פעיל: </span>
                <span className="font-semibold text-slate-800">
                  {diagnostics.apiKeySource === 'env'
                    ? 'משתנה סביבה (ARBOX_API_KEY)'
                    : diagnostics.apiKeySource === 'db'
                      ? 'DB שמור בשרת'
                      : 'לא מוגדר'}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              {[diagnostics.locations, diagnostics.usersSearch, diagnostics.schedule].map(
                (probe: ArboxEndpointCheckResult) => {
                  const tone =
                    probe.status === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : probe.status === 'auth_error'
                        ? 'bg-red-50 border-red-200 text-red-900'
                        : probe.status === 'error'
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-white border-slate-200 text-slate-600';
                  const label =
                    probe.status === 'ok'
                      ? 'תקין'
                      : probe.status === 'auth_error'
                        ? 'שגיאת הרשאה'
                        : probe.status === 'error'
                          ? 'שגיאה'
                          : 'דולג';
                  return (
                    <div
                      key={probe.endpoint}
                      className={`px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${tone}`}
                    >
                      <div className="space-y-0.5">
                        <p className="font-mono font-semibold" dir="ltr">
                          {probe.endpoint}
                        </p>
                        <p className="text-[11px]">{probe.message}</p>
                      </div>
                      <span className="font-semibold shrink-0">
                        {label}
                        {probe.httpCode ? ` (${probe.httpCode})` : ''}
                      </span>
                    </div>
                  );
                }
              )}

              <div
                className={`px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
                  diagnostics.locationValidation.status === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : diagnostics.locationValidation.status === 'mismatch'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                <div className="space-y-0.5">
                  <p className="font-mono font-semibold" dir="ltr">
                    location_id
                  </p>
                  <p className="text-[11px]">{diagnostics.locationValidation.message}</p>
                </div>
                <span className="font-semibold shrink-0">
                  {diagnostics.locationValidation.status === 'ok'
                    ? 'תואם'
                    : diagnostics.locationValidation.status === 'mismatch'
                      ? 'אי-התאמה'
                      : diagnostics.locationValidation.status === 'not_configured'
                        ? 'לא הוגדר'
                        : 'לא נבדק'}
                </span>
              </div>
            </div>

            <div className="p-3 bg-white border border-slate-200 rounded-lg text-slate-800">
              <span className="font-semibold">אבחנה: </span>
              {diagnostics.diagnosisHebrew}
            </div>
          </div>
        )}

        {status?.lastErrorMessage && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
            <span className="font-semibold">שגיאה אחרונה: </span>
            {status.lastErrorMessage}
            {status.lastErrorCode ? ` (קוד ${status.lastErrorCode})` : ''}
          </div>
        )}

        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-start gap-2 text-xs text-slate-600">
          <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
          <span>{status?.webhookNote}</span>
        </div>
      </section>

      {/* Setup instructions when pending */}
      {!status?.config.hasApiKey && (
        <section className="bg-amber-50/70 border border-amber-200 rounded-xl p-5 space-y-2 text-xs text-amber-900">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700" />
            <span>מה חסר כדי להפעיל חיבור אמיתי ל-Arbox?</span>
          </h3>
          <ol className="list-decimal list-inside space-y-1 text-amber-800">
            <li>היכנס לחשבון הניהול של Arbox בסטודיו.</li>
            <li>נווט אל הגדרות → פרטי המועדון / הגדרות בית העסק → אינטגרציות.</li>
            <li>העתק את מפתח ה-API (API Key) של הסטודיו.</li>
            <li>
              הגדר אותו בטופס למטה (או במשתנה הסביבה{' '}
              <span className="font-mono font-semibold" dir="ltr">
                ARBOX_API_KEY
              </span>{' '}
              בשרת) ולחץ על &quot;בדיקת חיבור&quot; ולאחר מכן &quot;סנכרון ידני&quot;.
            </li>
            <li>אם יש יותר מסניף אחד, הזן גם את מזהה הסניף (<span className="font-mono" dir="ltr">location_id</span>).</li>
          </ol>
        </section>
      )}

      {/* Connection config form */}
      <form
        onSubmit={(e) => void handleSave(e)}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-teal-700" />
            <span>הגדרת חיבור מאובטחת (מנהל בלבד)</span>
          </h3>
          {status?.config.hasApiKey && (
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                מפתח מוגדר בשרת (מקור:{' '}
                {status.config.apiKeySource === 'env' ? 'משתנה סביבה ARBOX_API_KEY' : 'DB מוצפן/שרת'})
              </span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 block">
              מפתח Arbox API (לא יוצג שוב לאחר השמירה)
            </label>
            <input
              type="password"
              autoComplete="off"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                status?.config.hasApiKey
                  ? 'הזן מפתח חדש רק אם ברצונך להחליף את הקיים'
                  : 'הדבק כאן את מפתח ה-API מ-Arbox'
              }
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white font-mono"
              dir="ltr"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 block">
              מזהה סניף (<span className="font-mono" dir="ltr">location_id</span>) — אופציונלי
            </label>
            <input
              type="text"
              value={locationIdInput}
              onChange={(e) => setLocationIdInput(e.target.value)}
              placeholder="לדוגמה: 123"
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white font-mono"
              dir="ltr"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 block">
              תדירות סנכרון אוטומטי (בדקות, 1–60)
            </label>
            <input
              type="number"
              min={1}
              max={60}
              value={syncInterval}
              onChange={(e) => setSyncInterval(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white tabular-nums"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 block">
              סף עדכניות להצגה כנתון עדכני (בדקות, 1–120)
            </label>
            <input
              type="number"
              min={1}
              max={120}
              value={freshnessTtl}
              onChange={(e) => setFreshnessTtl(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white tabular-nums"
            />
          </div>
        </div>

        <div className="space-y-2.5 pt-1">
          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={botLiveEnabled}
              onChange={(e) => setBotLiveEnabled(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
            />
            <span>הפעל שימוש בנתוני Arbox במענה הבוט לשאלות זמינות, תפוסה ומערכת שעות (לאחר חיבור מאומת)</span>
          </label>
          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={bookingEnabled}
              onChange={(e) => setBookingEnabled(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
            />
            <span>אפשר הרשמה ישירה עתידית דרך API (POST /schedule/bookSession) רק לאחר אישור מפורש של הלקוח ואימות חשבון מתאמן</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          {status?.config.apiKeySource === 'db' ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onClearKey()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>הסר מפתח שמור</span>
            </button>
          ) : (
            <span className="text-[11px] text-slate-400">
              {status?.config.encryptionEnabled
                ? 'הצפנת AES-256-GCM פעילה למפתח השמור.'
                : 'להצפנה נוספת ב-DB ניתן להגדיר WA_CREDENTIALS_KEY בשרת.'}
            </span>
          )}

          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            {busy ? 'שומר...' : 'שמור הגדרות'}
          </button>
        </div>
      </form>

      {/* Synced sessions */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">
              אימונים שסונכרנו מ-Arbox ({filteredSessions.length})
            </h3>
            <p className="text-xs text-slate-500">
              מוצגים רק נתונים מצטברים (קיבולת, רשומים, מקומות פנויים ורשימת המתנה אם זמינה).
            </p>
          </div>
          <input
            type="search"
            value={sessionSearch}
            onChange={(e) => setSessionSearch(e.target.value)}
            placeholder="סינון לפי שם, תאריך, שעה או מאמן..."
            className="w-full sm:w-64 px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
          />
        </div>

        {filteredSessions.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {status?.connectionStatus === 'pending_setup'
              ? 'טרם סונכרנו אימונים — חיבור Arbox ממתין להגדרת מפתח API.'
              : 'אין אימונים מסונכרנים להצגה.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">מזהה</th>
                  <th className="px-4 py-2.5 font-medium">אימון</th>
                  <th className="px-4 py-2.5 font-medium">תאריך</th>
                  <th className="px-4 py-2.5 font-medium">שעה</th>
                  <th className="px-4 py-2.5 font-medium">מאמן</th>
                  <th className="px-4 py-2.5 font-medium">רשומים / קיבולת</th>
                  <th className="px-4 py-2.5 font-medium">פנויים</th>
                  <th className="px-4 py-2.5 font-medium">המתנה</th>
                  <th className="px-4 py-2.5 font-medium">סנכרון</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSessions.map((s) => (
                  <tr key={s.arboxScheduleId} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-slate-500">{s.arboxScheduleId}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {s.name}
                      {s.classType && <span className="block text-[11px] text-slate-500">{s.classType}</span>}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{s.date}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      {s.startTime}
                      {s.endTime ? `–${s.endTime}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{s.coachName ?? '—'}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      {s.registeredCount !== null && s.maxCapacity !== null
                        ? `${s.registeredCount}/${s.maxCapacity}`
                        : '—'}
                    </td>
                    <td
                      className={`px-4 py-2.5 font-mono font-semibold tabular-nums ${
                        s.availableSpots === 0
                          ? 'text-red-700'
                          : s.availableSpots !== null && s.availableSpots <= 4
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {s.availableSpots !== null ? s.availableSpots : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      {s.waitlistCount !== null ? s.waitlistCount : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 tabular-nums">
                      {formatDateTime(s.syncedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Verified Arbox payments */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-teal-700" />
              <span>זיהוי ואימות תשלומים מ-Arbox</span>
              <span
                className={`text-[11px] font-semibold ${
                  payments?.setupStatus === 'configured' ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                · {payments?.setupStatus === 'configured' ? 'Webhook מוגדר' : 'ממתין להגדרת Webhook'}
              </span>
            </h3>
            <p className="text-xs text-slate-500">
              אישור תשלום ב-WhatsApp נשלח רק לאחר אימות סטטוס <span className="font-mono" dir="ltr">succeeded</span> והתאמת טלפון חד-משמעית.
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-500" dir="ltr">
            POST /api/webhooks/arbox/payments
          </span>
        </div>

        <div className="p-4 space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-lg">
              <p className="text-[11px] text-emerald-800">תשלומים מאומתים (WA נשלח)</p>
              <p className="text-lg font-bold text-emerald-900 mt-0.5 tabular-nums">
                {payments?.counts.confirmedWaSent ?? 0}
              </p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <p className="text-[11px] text-slate-600">סה״כ תשלומים שזוהו</p>
              <p className="text-lg font-bold text-slate-900 mt-0.5 tabular-nums">
                {payments?.counts.total ?? 0}
              </p>
            </div>
            <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg">
              <p className="text-[11px] text-amber-800">ממתינים / דורשים בדיקה</p>
              <p className="text-lg font-bold text-amber-900 mt-0.5 tabular-nums">
                {(payments?.counts.pending ?? 0) + (payments?.counts.needsReview ?? 0)}
              </p>
            </div>
            <div className="p-3 bg-red-50/70 border border-red-200 rounded-lg">
              <p className="text-[11px] text-red-800">כשלי תשלום / שליחה</p>
              <p className="text-lg font-bold text-red-900 mt-0.5 tabular-nums">
                {(payments?.counts.failed ?? 0) + (payments?.counts.waErrors ?? 0)}
              </p>
            </div>
          </div>

          <div
            className={`p-3 rounded-lg border text-xs ${
              payments?.setupStatus === 'configured'
                ? 'bg-emerald-50/50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50/70 border-amber-200 text-amber-900'
            }`}
          >
            {payments?.setupNote ??
              'ממתין להגדרה: לא הוגדר ARBOX_WEBHOOK_SECRET בשרת. כתובת ה-Webhook חסומה בברירת מחדל (HTTP 503).'}
          </div>

          {!payments || payments.recentPayments.length === 0 ? (
            <div className="py-5 text-center text-xs text-slate-500">
              טרם התקבלו אירועי תשלום מאומתים מ-Arbox.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 font-medium">עסקה</th>
                    <th className="px-3 py-2 font-medium">סוג</th>
                    <th className="px-3 py-2 font-medium">סכום</th>
                    <th className="px-3 py-2 font-medium">טלפון</th>
                    <th className="px-3 py-2 font-medium">סטטוס תשלום</th>
                    <th className="px-3 py-2 font-medium">אישור WhatsApp</th>
                    <th className="px-3 py-2 font-medium">מועד</th>
                    <th className="px-3 py-2 font-medium">פעולה</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payments.recentPayments.map((p) => {
                    const typeLabel =
                      p.productType === 'trial'
                        ? 'אימון ניסיון'
                        : p.productType === 'ten_pass'
                          ? 'כרטיסייה'
                          : p.productType === 'membership'
                            ? 'מנוי'
                            : 'כללי';
                    const payStatusLabel =
                      p.paymentStatus === 'succeeded'
                        ? 'שולם'
                        : p.paymentStatus === 'pending'
                          ? 'ממתין'
                          : p.paymentStatus === 'refunded'
                            ? 'זוכה'
                            : 'נכשל';
                    const waLabel =
                      p.waConfirmationStatus === 'sent'
                        ? 'נשלח'
                        : p.waConfirmationStatus === 'needs_review'
                          ? 'דורש בדיקה'
                          : p.waConfirmationStatus === 'failed'
                            ? 'נכשל'
                            : p.waConfirmationStatus === 'pending'
                              ? 'ממתין'
                              : 'לא רלוונטי';
                    const canRetry =
                      p.paymentStatus === 'succeeded' &&
                      p.waConfirmationStatus !== 'sent' &&
                      Boolean(p.customerPhoneE164);

                    return (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-slate-600" dir="ltr">
                          {p.transactionId ?? p.externalEventId}
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-900">{typeLabel}</td>
                        <td className="px-3 py-2 font-mono tabular-nums">
                          {p.amountNis !== null ? `${p.amountNis} ₪` : '—'}
                        </td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-600" dir="ltr">
                          {p.customerPhoneE164 ?? p.customerPhoneRaw ?? 'חסר'}
                        </td>
                        <td
                          className={`px-3 py-2 font-semibold ${
                            p.paymentStatus === 'succeeded'
                              ? 'text-emerald-700'
                              : p.paymentStatus === 'pending'
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {payStatusLabel}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`font-medium ${
                              p.waConfirmationStatus === 'sent'
                                ? 'text-emerald-700'
                                : p.waConfirmationStatus === 'needs_review' ||
                                    p.waConfirmationStatus === 'failed'
                                  ? 'text-amber-800'
                                  : 'text-slate-500'
                            }`}
                          >
                            {waLabel}
                          </span>
                          {p.errorMessage && (
                            <span className="block text-[10px] text-slate-500 mt-0.5 max-w-[200px] truncate" title={p.errorMessage}>
                              {p.errorMessage}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-500 tabular-nums">
                          {formatDateTime(p.paidAt ?? p.createdAt)}
                        </td>
                        <td className="px-3 py-2">
                          {canRetry ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void onRetryPaymentConfirmation(p.id)}
                              className="px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer disabled:opacity-50"
                            >
                              שלח אישור
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Error log */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200">
          <h3 className="font-display text-sm font-bold text-slate-900">
            יומן שגיאות Arbox ({errors.length})
          </h3>
        </div>
        {errors.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            אין שגיאות מתועדות.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 text-xs">
            {errors.map((err) => (
              <li key={err.id} className="px-4 py-3 flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <p className="font-medium text-red-800">
                    {err.operation}
                    {err.statusCode ? ` (HTTP ${err.statusCode})` : ''}
                  </p>
                  <p className="text-slate-600">{err.message}</p>
                </div>
                <span className="font-mono text-slate-400 tabular-nums shrink-0">
                  {formatDateTime(err.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
