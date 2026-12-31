import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  KeyRound,
  ListChecks,
  RefreshCw,
  Search,
  ShieldCheck,
  Snowflake,
  Trash2,
  Wifi,
} from 'lucide-react';
import type {
  ArboxConnectionDiagnostics,
  ArboxConnectionStatus,
  ArboxEndpointCheckResult,
  ArboxErrorLogEntry,
  ArboxHoldListItem,
  ArboxPaymentSummary,
  ArboxSessionRecord,
  ArboxStatusSummary,
  FreezeRequestSummaryItem,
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

const STATUS_META: Record<ArboxConnectionStatus, { label: string; color: string }> = {
  connected: { label: 'מחובר', color: 'text-emerald-300' },
  disconnected: { label: 'מנותק', color: 'text-slate-400' },
  pending_setup: { label: 'ממתין להגדרה', color: 'text-amber-300' },
  auth_error: { label: 'שגיאת אימות', color: 'text-rose-300' },
  rate_limited: { label: 'הגבלת קצב זמנית', color: 'text-amber-300' },
  server_error: { label: 'שגיאת שרת', color: 'text-rose-300' },
};

const FREEZE_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  pending_approval: { label: 'ממתין לאישור מנהל (!אישור)', cls: 'text-amber-300' },
  approved_pending_manual_action: { label: 'אושר — נדרשת השלמה ידנית', cls: 'text-sky-300' },
  needs_review: { label: 'דורש בדיקת מנהל', cls: 'text-rose-300' },
  completed: { label: 'בוצע ואומת', cls: 'text-emerald-300' },
  executed: { label: 'בוצע ב-Arbox', cls: 'text-emerald-300' },
  rejected: { label: 'נדחה', cls: 'text-slate-400' },
  failed: { label: 'נכשל', cls: 'text-rose-300' },
  expired: { label: 'פג תוקף', cls: 'text-slate-500' },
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

  // Hold reasons check (GET only)
  const [holdReasonsLoading, setHoldReasonsLoading] = useState(false);
  const [holdReasonsResult, setHoldReasonsResult] = useState<{
    count: number;
    reasons: Array<{ id: string; name: string }>;
  } | null>(null);
  const [holdReasonsError, setHoldReasonsError] = useState<string | null>(null);

  // Membership holds lookup (GET only)
  const [membershipUserIdInput, setMembershipUserIdInput] = useState('');
  const [holdsLoading, setHoldsLoading] = useState(false);
  const [holdsError, setHoldsError] = useState<string | null>(null);
  const [holdsResult, setHoldsResult] = useState<{
    membershipUserId: string;
    count: number;
    holds: ArboxHoldListItem[];
  } | null>(null);

  // Pending freeze & unfreeze queues (read-only view; !אישור stays strictly in WhatsApp admin flow)
  const [freezeRequests, setFreezeRequests] = useState<FreezeRequestSummaryItem[]>([]);
  const [loadingFreezeQueue, setLoadingFreezeQueue] = useState(false);
  const [freezeQueueError, setFreezeQueueError] = useState<string | null>(null);
  const [freezeFilter, setFreezeFilter] = useState<'all' | 'freeze' | 'unfreeze'>('all');

  const loadFreezeQueue = useCallback(async () => {
    setLoadingFreezeQueue(true);
    setFreezeQueueError(null);
    try {
      const res = await api.listFreezeRequests({ limit: 80 });
      setFreezeRequests(res.requests ?? []);
    } catch (err) {
      setFreezeQueueError(err instanceof Error ? err.message : 'שגיאה בטעינת תור בקשות ההקפאה.');
    } finally {
      setLoadingFreezeQueue(false);
    }
  }, []);

  useEffect(() => {
    void loadFreezeQueue();
  }, [loadFreezeQueue]);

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

  async function handleLookupHolds(e: React.FormEvent) {
    e.preventDefault();
    const id = membershipUserIdInput.trim();
    if (!id || holdsLoading) return;
    setHoldsLoading(true);
    setHoldsError(null);
    setHoldsResult(null);
    try {
      const res = await api.getArboxHolds(id);
      if (!res.ok) {
        setHoldsError(res.error || 'שליפת ההקפאות נכשלה.');
      } else {
        setHoldsResult({
          membershipUserId: res.membershipUserId,
          count: res.count,
          holds: Array.isArray(res.holds) ? res.holds : [],
        });
      }
    } catch (err) {
      setHoldsError(err instanceof Error ? err.message : 'שגיאה בשליפת הקפאות מ-Arbox.');
    } finally {
      setHoldsLoading(false);
    }
  }

  async function handleExportFreezes() {
    try {
      await api.exportData('freeze_requests', 'csv');
    } catch (err) {
      setFreezeQueueError(err instanceof Error ? err.message : 'שגיאה בייצוא בקשות הקפאה.');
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

  const filteredFreezeRequests = freezeRequests.filter((r) =>
    freezeFilter === 'all' ? true : r.actionType === freezeFilter
  );
  const pendingFreezes = freezeRequests.filter(
    (r) =>
      r.actionType === 'freeze' &&
      ['pending_approval', 'approved_pending_manual_action', 'needs_review'].includes(r.status)
  ).length;
  const pendingUnfreezes = freezeRequests.filter(
    (r) =>
      r.actionType === 'unfreeze' &&
      ['pending_approval', 'approved_pending_manual_action', 'needs_review'].includes(r.status)
  ).length;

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
        <div className="h-28 nl-skeleton rounded-xl" />
        <div className="h-64 nl-skeleton rounded-xl" />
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
              <CalendarCheck className="w-5 h-5 text-sky-300" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-100">
                אינטגרציית Arbox (API v3)
              </h2>
              <span className={`text-xs font-semibold ${meta.color}`}>· {meta.label}</span>
            </div>
            <p className="text-xs text-slate-400">
              חיבור שרת-לשרת מול{' '}
              <span className="font-mono text-slate-300" dir="ltr">
                arboxserver.arboxapp.com/api/public/v3
              </span>{' '}
              — קריאות בדיקה ושליפת הקפאות בלבד; ביצוע הקפאה/החזרה נשאר מוגן תחת אישור מנהל (!אישור).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void onRefresh();
                void loadFreezeQueue();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-white/[0.08] rounded-lg hover:bg-slate-700 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>רענון</span>
            </button>
            <button
              type="button"
              disabled={busy || !status?.config.hasApiKey}
              onClick={() => void onTestConnection()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-teal-200 bg-teal-500/15 border border-teal-400/30 rounded-lg hover:bg-teal-500/25 transition-colors disabled:opacity-50"
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>בדיקת חיבור</span>
            </button>
            <button
              type="button"
              disabled={busy || holdReasonsLoading}
              onClick={() => void handleCheckHoldReasons()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-violet-200 bg-violet-500/15 border border-violet-400/30 rounded-lg hover:bg-violet-500/25 transition-colors disabled:opacity-50"
            >
              <ListChecks className={`w-3.5 h-3.5 ${holdReasonsLoading ? 'opacity-60' : ''}`} />
              <span>{holdReasonsLoading ? 'בודק...' : 'בדיקת סיבות הקפאה'}</span>
            </button>
            <button
              type="button"
              disabled={busy || !status?.config.hasApiKey}
              onClick={() => void onManualSync()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-sky-400 rounded-lg hover:bg-sky-300 transition-colors disabled:opacity-50"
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
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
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
          <div className="px-4 py-3 rounded-lg border bg-rose-500/10 border-rose-500/30 text-rose-200 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>בדיקת סיבות הקפאה נכשלה: {holdReasonsError}</span>
          </div>
        )}

        {holdReasonsResult && (
          <div className="p-4 bg-[#080d17] border border-white/[0.08] rounded-xl space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <h3 className="font-display text-sm font-bold text-slate-100">
                  סיבות הקפאה מ־Arbox ({holdReasonsResult.count})
                </h3>
              </div>
              <span className="text-[11px] text-slate-400">
                קריאת GET בלבד — ללא שינוי נתונים או ביצוע הקפאה
              </span>
            </div>
            {holdReasonsResult.reasons.length === 0 ? (
              <p className="text-slate-400">לא התקבלו סיבות הקפאה פעילות מ־Arbox.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-white/[0.08]">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#0c1322] text-slate-400 border-b border-white/[0.08]">
                    <tr>
                      <th className="px-3 py-2 font-medium w-28">ID</th>
                      <th className="px-3 py-2 font-medium">שם סיבת ההקפאה</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {holdReasonsResult.reasons.map((reason) => (
                      <tr key={reason.id} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2 font-mono text-sky-300 tabular-nums" dir="ltr">
                          {reason.id}
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-100">{reason.name}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 pt-2">
          <div className="p-3 bg-[#080d17] border border-white/[0.08] rounded-lg">
            <p className="text-[11px] text-slate-400">סנכרון אחרון</p>
            <p className="text-xs font-semibold text-slate-100 mt-1 tabular-nums">
              {status?.lastSyncAt ? formatDateTime(status.lastSyncAt) : 'טרם סונכרן'}
            </p>
          </div>
          <div className="p-3 bg-[#080d17] border border-white/[0.08] rounded-lg">
            <p className="text-[11px] text-slate-400">ניסיון אחרון</p>
            <p className="text-xs font-semibold text-slate-100 mt-1 tabular-nums">
              {status?.lastAttemptAt ? formatDateTime(status.lastAttemptAt) : 'אין'}
            </p>
          </div>
          <div className="p-3 bg-[#080d17] border border-white/[0.08] rounded-lg">
            <p className="text-[11px] text-slate-400">אימונים מסונכרנים</p>
            <p className="text-sm font-bold text-slate-100 mt-1 tabular-nums">
              {status?.syncedSessionsCount ?? 0}
            </p>
          </div>
          <div className="p-3 bg-[#080d17] border border-white/[0.08] rounded-lg">
            <p className="text-[11px] text-slate-400">שגיאות</p>
            <p
              className={`text-sm font-bold mt-1 tabular-nums ${
                (status?.errorCount ?? 0) > 0 ? 'text-rose-300' : 'text-slate-100'
              }`}
            >
              {status?.errorCount ?? 0}
            </p>
          </div>
          <div className="p-3 bg-[#080d17] border border-white/[0.08] rounded-lg col-span-2 lg:col-span-1">
            <p className="text-[11px] text-slate-400">מצב השירות</p>
            <p className="text-xs font-semibold text-slate-100 mt-1">
              {status?.syncInProgress
                ? 'מסנכרן כעת...'
                : status?.serviceActive
                  ? `פעיל (כל ${status.config.syncIntervalMinutes} דק׳)`
                  : 'כבוי'}
            </p>
          </div>
        </div>

        {status?.config.envOverridesDbKey && (
          <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <span>
              משתנה הסביבה <span className="font-mono font-semibold" dir="ltr">ARBOX_API_KEY</span> גובר כעת על המפתח השמור ב־DB.
            </span>
          </div>
        )}

        {status?.authStandbyActive && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-lg text-xs text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <span>
              מצב <span className="font-mono font-semibold" dir="ltr">auth_standby</span> פעיל: הסנכרון האוטומטי הושהה לאחר שגיאת 401/403.
            </span>
          </div>
        )}

        {diagnostics && (
          <div className="p-4 bg-[#080d17] border border-white/[0.08] rounded-xl space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-slate-100">
                תוצאות בדיקת חיבור והרשאות (קריאה בלבד)
              </h3>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {formatDateTime(diagnostics.checkedAt)}
              </span>
            </div>
            <div className="space-y-2">
              {[diagnostics.locations, diagnostics.usersSearch, diagnostics.schedule].map(
                (probe: ArboxEndpointCheckResult) => {
                  const tone =
                    probe.status === 'ok'
                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                      : probe.status === 'auth_error'
                        ? 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                        : probe.status === 'error'
                          ? 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                          : 'bg-[#0c1322] border-white/[0.08] text-slate-300';
                  return (
                    <div
                      key={probe.endpoint}
                      className={`px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${tone}`}
                    >
                      <div className="space-y-0.5">
                        <p className="font-mono font-semibold" dir="ltr">{probe.endpoint}</p>
                        <p className="text-[11px] opacity-90">{probe.message}</p>
                      </div>
                      <span className="font-semibold shrink-0">
                        {probe.status === 'ok' ? 'תקין' : probe.status === 'auth_error' ? 'שגיאת הרשאה' : probe.status === 'error' ? 'שגיאה' : 'דולג'}
                        {probe.httpCode ? ` (${probe.httpCode})` : ''}
                      </span>
                    </div>
                  );
                }
              )}
            </div>
            <div className="p-3 bg-[#0c1322] border border-white/[0.08] rounded-lg text-slate-200">
              <span className="font-semibold text-sky-300">אבחנה: </span>
              {diagnostics.diagnosisHebrew}
            </div>
          </div>
        )}

        {status?.lastErrorMessage && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-lg text-xs text-rose-200">
            <span className="font-semibold">שגיאה אחרונה: </span>
            {status.lastErrorMessage}
            {status.lastErrorCode ? ` (קוד ${status.lastErrorCode})` : ''}
          </div>
        )}

        <div className="p-3 bg-[#080d17] border border-white/[0.06] rounded-lg flex items-start gap-2 text-xs text-slate-400">
          <Clock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <span>{status?.webhookNote}</span>
        </div>
      </section>

      {/* Membership Holds Lookup (GET only) */}
      <section className="nl-card p-5 space-y-4">
        <div className="space-y-1">
          <h3 className="font-display text-sm sm:text-base font-bold text-slate-100 flex items-center gap-2">
            <Search className="w-4 h-4 text-sky-300" />
            <span>שליפת הקפאות לפי מזהה מנוי (GET בלבד)</span>
          </h3>
          <p className="text-xs text-slate-400">
            בדיקה לקריאה בלבד מול <span className="font-mono text-slate-300" dir="ltr">GET /api/public/v3/users/memberships/holds</span> — אינה מבצעת שינוי מנוי.
          </p>
        </div>

        <form onSubmit={(e) => void handleLookupHolds(e)} className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            dir="ltr"
            value={membershipUserIdInput}
            onChange={(e) => setMembershipUserIdInput(e.target.value)}
            placeholder="membership_user_id (לדוגמה: 123456)"
            className="nl-input flex-1 min-w-[220px] px-3.5 py-2 text-xs font-mono"
          />
          <button
            type="submit"
            disabled={holdsLoading || !membershipUserIdInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors disabled:opacity-50"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{holdsLoading ? 'שולף...' : 'שלוף הקפאות'}</span>
          </button>
        </form>

        {holdsError && (
          <div className="p-3 rounded-lg border bg-rose-500/10 border-rose-500/30 text-rose-200 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{holdsError}</span>
          </div>
        )}

        {holdsResult && (
          <div className="space-y-2 text-xs">
            <p className="text-slate-300">
              נמצאו <strong className="font-mono text-sky-300">{holdsResult.count}</strong> הקפאות עבור{' '}
              <span className="font-mono text-slate-100" dir="ltr">{holdsResult.membershipUserId}</span>.
            </p>
            {holdsResult.holds.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-white/[0.08]">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#080d17] text-slate-400 border-b border-white/[0.08]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Hold ID</th>
                      <th className="px-3 py-2 font-medium">תחילה</th>
                      <th className="px-3 py-2 font-medium">סיום</th>
                      <th className="px-3 py-2 font-medium">Reason ID</th>
                      <th className="px-3 py-2 font-medium">סטטוס</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {holdsResult.holds.map((h) => (
                      <tr key={h.membershipHoldId} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2 font-mono text-sky-300 tabular-nums" dir="ltr">{h.membershipHoldId}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-200">{h.holdStartDate ?? '—'}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-200">{h.holdEndDate ?? '—'}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-400">{h.holdReasonId ?? '—'}</td>
                        <td className="px-3 py-2 text-slate-200">{h.status ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Pending Freeze & Unfreeze Requests Queue */}
      <section className="nl-card overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="font-display text-sm sm:text-base font-bold text-slate-100 flex items-center gap-2">
              <Snowflake className="w-4 h-4 text-sky-300" />
              <span>תור בקשות הקפאה והחזרה ({filteredFreezeRequests.length})</span>
            </h3>
            <p className="text-xs text-slate-400">
              ממתינות להשלמה/אישור: <strong className="font-mono text-amber-300">{pendingFreezes}</strong> הקפאות ·{' '}
              <strong className="font-mono text-sky-300">{pendingUnfreezes}</strong> החזרות · אישור סופי מתבצע רק דרך פקודת מנהל (!אישור) ב-WhatsApp.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#080d17] border border-white/[0.08] rounded-lg">
              {([
                { id: 'all', label: 'הכל' },
                { id: 'freeze', label: 'הקפאות' },
                { id: 'unfreeze', label: 'החזרות' },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFreezeFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    freezeFilter === tab.id ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleExportFreezes()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-white/[0.08] rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>ייצוא CSV</span>
            </button>
          </div>
        </div>

        {freezeQueueError && (
          <div className="p-4 text-xs text-rose-300">{freezeQueueError}</div>
        )}

        {loadingFreezeQueue && freezeRequests.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">טוען בקשות הקפאה והחזרה...</div>
        ) : filteredFreezeRequests.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            אין בקשות הקפאה או החזרה להצגה בסינון הנוכחי.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#080d17] text-slate-400 border-b border-white/[0.08]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">קוד</th>
                  <th className="px-4 py-2.5 font-medium">סוג</th>
                  <th className="px-4 py-2.5 font-medium">לקוח</th>
                  <th className="px-4 py-2.5 font-medium">תאריכים</th>
                  <th className="px-4 py-2.5 font-medium">סטטוס</th>
                  <th className="px-4 py-2.5 font-medium">עודכן</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredFreezeRequests.map((req) => {
                  const st = FREEZE_STATUS_LABELS[req.status] ?? {
                    label: req.status,
                    cls: 'text-slate-300',
                  };
                  return (
                    <tr key={req.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-2.5 font-mono text-sky-300" dir="ltr">{req.requestCode}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-200">
                        {req.actionType === 'freeze' ? 'הקפאה' : 'החזרה'}
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-slate-100">{req.customerName || 'לא ידוע'}</p>
                        <p className="font-mono text-[11px] text-slate-400" dir="ltr">{req.customerPhone}</p>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                        {req.startDate || req.endDate
                          ? `${req.startDate ?? '—'} → ${req.endDate ?? '—'}`
                          : '—'}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`font-semibold ${st.cls}`}>{st.label}</span>
                        {req.lastError && (
                          <span className="block text-[10px] text-rose-300/80 truncate max-w-[200px]" title={req.lastError}>
                            {req.lastError}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        {formatDateTime(req.updatedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Connection config form */}
      <form onSubmit={(e) => void handleSave(e)} className="nl-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-sm font-bold text-slate-100 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-300" />
            <span>הגדרת חיבור מאובטחת (מנהל בלבד)</span>
          </h3>
          {status?.config.hasApiKey && (
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                מפתח מוגדר ({status.config.apiKeySource === 'env' ? 'ARBOX_API_KEY' : 'DB מוצפן'})
              </span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 block">
              מפתח Arbox API (לא יוצג שוב לאחר השמירה)
            </label>
            <input
              type="password"
              autoComplete="off"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                status?.config.hasApiKey
                  ? 'הזן מפתח חדש רק להחלפה'
                  : 'הדבק כאן את מפתח ה-API מ-Arbox'
              }
              className="nl-input w-full px-3 py-2 text-sm font-mono"
              dir="ltr"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 block">
              מזהה סניף (<span className="font-mono" dir="ltr">location_id</span>) — אופציונלי
            </label>
            <input
              type="text"
              value={locationIdInput}
              onChange={(e) => setLocationIdInput(e.target.value)}
              placeholder="לדוגמה: 123"
              className="nl-input w-full px-3 py-2 text-sm font-mono"
              dir="ltr"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 block">
              תדירות סנכרון אוטומטי (בדקות, 1–60)
            </label>
            <input
              type="number"
              min={1}
              max={60}
              value={syncInterval}
              onChange={(e) => setSyncInterval(Number(e.target.value))}
              className="nl-input w-full px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 block">
              סף עדכניות (בדקות, 1–120)
            </label>
            <input
              type="number"
              min={1}
              max={120}
              value={freshnessTtl}
              onChange={(e) => setFreshnessTtl(Number(e.target.value))}
              className="nl-input w-full px-3 py-2 text-sm tabular-nums"
            />
          </div>
        </div>

        <div className="space-y-2.5 pt-1 text-xs text-slate-300">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={botLiveEnabled}
              onChange={(e) => setBotLiveEnabled(e.target.checked)}
              className="rounded border-slate-600 bg-[#080d17] text-sky-400 focus:ring-sky-400"
            />
            <span>הפעל שימוש בנתוני Arbox במענה הבוט לשאלות זמינות, תפוסה ומערכת שעות</span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={bookingEnabled}
              onChange={(e) => setBookingEnabled(e.target.checked)}
              className="rounded border-slate-600 bg-[#080d17] text-sky-400 focus:ring-sky-400"
            />
            <span>אפשר הרשמה ישירה עתידית דרך API רק לאחר אישור מפורש של הלקוח ואימות חשבון</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
          {status?.config.apiKeySource === 'db' ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onClearKey()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg hover:bg-rose-500/20 disabled:opacity-50"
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
            className="px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 rounded-lg hover:bg-sky-300 disabled:opacity-50"
          >
            {busy ? 'שומר...' : 'שמור הגדרות'}
          </button>
        </div>
      </form>

      {/* Synced sessions */}
      <section className="nl-card overflow-hidden">
        <div className="p-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-100">
              אימונים שסונכרנו מ-Arbox ({filteredSessions.length})
            </h3>
            <p className="text-xs text-slate-400">
              נתונים מצטברים בלבד (קיבולת, רשומים, פנויים והמתנה).
            </p>
          </div>
          <input
            type="search"
            value={sessionSearch}
            onChange={(e) => setSessionSearch(e.target.value)}
            placeholder="סינון לפי שם, תאריך או מאמן..."
            className="nl-input w-full sm:w-64 px-3 py-1.5 text-xs"
          />
        </div>

        {filteredSessions.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            {status?.connectionStatus === 'pending_setup'
              ? 'טרם סונכרנו אימונים — חיבור Arbox ממתין להגדרת מפתח API.'
              : 'אין אימונים מסונכרנים להצגה.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#080d17] text-slate-400 border-b border-white/[0.08]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">מזהה</th>
                  <th className="px-4 py-2.5 font-medium">אימון</th>
                  <th className="px-4 py-2.5 font-medium">תאריך</th>
                  <th className="px-4 py-2.5 font-medium">שעה</th>
                  <th className="px-4 py-2.5 font-medium">מאמן</th>
                  <th className="px-4 py-2.5 font-medium">רשומים / קיבולת</th>
                  <th className="px-4 py-2.5 font-medium">פנויים</th>
                  <th className="px-4 py-2.5 font-medium">המתנה</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredSessions.map((s) => (
                  <tr key={s.arboxScheduleId} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-mono text-slate-400">{s.arboxScheduleId}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-100">
                      {s.name}
                      {s.classType && <span className="block text-[11px] text-slate-400">{s.classType}</span>}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-300">{s.date}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-300">
                      {s.startTime}{s.endTime ? `–${s.endTime}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">{s.coachName ?? '—'}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-200">
                      {s.registeredCount !== null && s.maxCapacity !== null
                        ? `${s.registeredCount}/${s.maxCapacity}`
                        : '—'}
                    </td>
                    <td
                      className={`px-4 py-2.5 font-mono font-semibold tabular-nums ${
                        s.availableSpots === 0
                          ? 'text-rose-300'
                          : s.availableSpots !== null && s.availableSpots <= 4
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      {s.availableSpots !== null ? s.availableSpots : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-400">
                      {s.waitlistCount !== null ? s.waitlistCount : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Payments */}
      <section className="nl-card overflow-hidden">
        <div className="p-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="font-display text-sm font-bold text-slate-100 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-sky-300" />
              <span>זיהוי ואימות תשלומים מ-Arbox</span>
              <span
                className={`text-[11px] font-semibold ${
                  payments?.setupStatus === 'configured' ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                · {payments?.setupStatus === 'configured' ? 'Webhook מוגדר' : 'ממתין ל-Webhook'}
              </span>
            </h3>
          </div>
          <span className="text-[11px] font-mono text-slate-400" dir="ltr">
            POST /api/webhooks/arbox/payments
          </span>
        </div>

        <div className="p-4 space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/25 rounded-lg">
              <p className="text-[11px] text-emerald-300">תשלומים מאומתים (WA נשלח)</p>
              <p className="text-lg font-bold text-emerald-200 mt-0.5 tabular-nums">
                {payments?.counts.confirmedWaSent ?? 0}
              </p>
            </div>
            <div className="p-3 bg-[#080d17] border border-white/[0.08] rounded-lg">
              <p className="text-[11px] text-slate-400">סה״כ תשלומים</p>
              <p className="text-lg font-bold text-slate-100 mt-0.5 tabular-nums">
                {payments?.counts.total ?? 0}
              </p>
            </div>
            <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-lg">
              <p className="text-[11px] text-amber-300">ממתינים / דורשים בדיקה</p>
              <p className="text-lg font-bold text-amber-200 mt-0.5 tabular-nums">
                {(payments?.counts.pending ?? 0) + (payments?.counts.needsReview ?? 0)}
              </p>
            </div>
            <div className="p-3 bg-rose-500/10 border border-rose-500/25 rounded-lg">
              <p className="text-[11px] text-rose-300">כשלים</p>
              <p className="text-lg font-bold text-rose-200 mt-0.5 tabular-nums">
                {(payments?.counts.failed ?? 0) + (payments?.counts.waErrors ?? 0)}
              </p>
            </div>
          </div>

          {!payments || payments.recentPayments.length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-400">
              {payments?.setupNote ?? 'טרם התקבלו אירועי תשלום מאומתים מ-Arbox.'}
            </div>
          ) : (
            <div className="overflow-x-auto border border-white/[0.08] rounded-lg">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#080d17] text-slate-400 border-b border-white/[0.08]">
                  <tr>
                    <th className="px-3 py-2 font-medium">עסקה</th>
                    <th className="px-3 py-2 font-medium">סכום</th>
                    <th className="px-3 py-2 font-medium">טלפון</th>
                    <th className="px-3 py-2 font-medium">סטטוס</th>
                    <th className="px-3 py-2 font-medium">פעולה</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {payments.recentPayments.map((p) => {
                    const canRetry =
                      p.paymentStatus === 'succeeded' &&
                      p.waConfirmationStatus !== 'sent' &&
                      Boolean(p.customerPhoneE164);
                    return (
                      <tr key={p.id} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2 font-mono text-slate-300" dir="ltr">
                          {p.transactionId ?? p.externalEventId}
                        </td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-100">
                          {p.amountNis !== null ? `${p.amountNis} ₪` : '—'}
                        </td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-300" dir="ltr">
                          {p.customerPhoneE164 ?? p.customerPhoneRaw ?? 'חסר'}
                        </td>
                        <td className="px-3 py-2 text-slate-200">{p.paymentStatus} / {p.waConfirmationStatus}</td>
                        <td className="px-3 py-2">
                          {canRetry ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void onRetryPaymentConfirmation(p.id)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-sky-200 bg-sky-500/15 border border-sky-400/30 rounded hover:bg-sky-500/25"
                            >
                              שלח אישור
                            </button>
                          ) : (
                            <span className="text-slate-500">—</span>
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
      <section className="nl-card overflow-hidden">
        <div className="p-4 border-b border-white/[0.08]">
          <h3 className="font-display text-sm font-bold text-slate-100">
            יומן שגיאות Arbox ({errors.length})
          </h3>
        </div>
        {errors.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">אין שגיאות מתועדות.</div>
        ) : (
          <ul className="divide-y divide-white/[0.06] text-xs">
            {errors.map((err) => (
              <li key={err.id} className="px-4 py-3 flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <p className="font-semibold text-rose-300">
                    {err.operation}
                    {err.statusCode ? ` (HTTP ${err.statusCode})` : ''}
                  </p>
                  <p className="text-slate-400">{err.message}</p>
                </div>
                <span className="font-mono text-slate-500 tabular-nums shrink-0">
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
