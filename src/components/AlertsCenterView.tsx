import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  FileBarChart,
  FileText,
  Hand,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  UserPlus,
  WifiOff,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  ConversationSummary,
  HandoffAlertRecord,
  ManagerAlertQueueRecord,
  WhatsAppState,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { ConfirmModal, EmptyState, InlineBanner, KpiCard, PageHeader, SearchField } from './ui.tsx';

type AlertFilter =
  | 'all'
  | 'new_customer'
  | 'conversation_summary'
  | 'handoff'
  | 'system_fault'
  | 'daily_report'
  | 'whatsapp';

interface AlertsCenterViewProps {
  handoffAlerts: HandoffAlertRecord[];
  managerAlerts: ManagerAlertQueueRecord[];
  conversations: ConversationSummary[];
  logs: ActivityLogEntry[];
  waState: WhatsAppState;
  loading: boolean;
  onRetryAlert: (alertId: number) => Promise<HandoffAlertRecord>;
  onAckManagerAlert: (alertId: number) => Promise<void>;
  onRetryManagerAlert: (alertId: number) => Promise<void>;
  onOpenConversation: (conversationId: string) => void;
  onOpenWhatsApp: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
}

const LOCAL_ACK_STORAGE_KEY = 'nl_alerts_acked_v1';

function readLocalAcked(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(LOCAL_ACK_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

const ALERT_TYPE_LABELS: Record<ManagerAlertQueueRecord['alertType'], string> = {
  new_customer: 'לקוח חדש',
  returning_customer: 'לקוח חוזר',
  conversation_summary: 'סיכום שיחה',
  handoff_context: 'נציג אנושי',
  system_fault: 'תקלת מערכת',
  system_recovery: 'שחזור מערכת',
  daily_report: 'דוח יומי',
};

const QUEUE_STATUS_LABELS: Record<ManagerAlertQueueRecord['status'], string> = {
  pending: 'ממתינה לשליחה',
  sent: 'נשלחה בוואטסאפ',
  failed: 'נכשלה',
  expired: 'פג תוקף',
};

export function AlertsCenterView({
  handoffAlerts,
  managerAlerts,
  conversations,
  logs,
  waState,
  loading,
  onRetryAlert,
  onAckManagerAlert,
  onRetryManagerAlert,
  onOpenConversation,
  onOpenWhatsApp,
  onOpenSettings,
  onRefresh,
}: AlertsCenterViewProps) {
  const [filter, setFilter] = useState<AlertFilter>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'critical' | 'warning' | 'info'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hideAcked, setHideAcked] = useState(false);
  const [localAcked, setLocalAcked] = useState<Record<string, boolean>>(() => readLocalAcked());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingRetry, setPendingRetry] = useState<{ kind: 'handoff' | 'persistent'; id: number; title: string } | null>(null);
  const [alertsSummary, setAlertsSummary] = useState<Awaited<ReturnType<typeof api.getLabAlertsSummary>> | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getLabAlertsSummary()
      .then((res) => {
        if (active) setAlertsSummary(res);
      })
      .catch(() => {
        // Non-blocking summary fetch
      });
    return () => {
      active = false;
    };
  }, [managerAlerts.length, handoffAlerts.length]);

  function toggleLocalAck(key: string) {
    setLocalAcked((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(LOCAL_ACK_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  async function handleRetryHandoff(alertId: number) {
    const key = `handoff:${alertId}`;
    if (busyId) return;
    setBusyId(key);
    setFeedback(null);
    try {
      const res = await onRetryAlert(alertId);
      if (res.status === 'sent' && res.waMessageId) {
        setFeedback({ type: 'success', text: 'ההתראה נשלחה מחדש בהצלחה למנהל מורשה.' });
      } else {
        setFeedback({ type: 'error', text: res.errorMessage || 'הניסיון החוזר נכשל.' });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בניסיון החוזר.' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleAckPersistent(alertId: number) {
    const key = `mgr_ack:${alertId}`;
    if (busyId) return;
    setBusyId(key);
    setFeedback(null);
    try {
      await onAckManagerAlert(alertId);
      setFeedback({ type: 'success', text: 'ההתראה סומנה כטופלה ונשמרה בשרת.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בסימון ההתראה.' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetryPersistent(alertId: number) {
    const key = `mgr_retry:${alertId}`;
    if (busyId) return;
    setBusyId(key);
    setFeedback(null);
    try {
      await onRetryManagerAlert(alertId);
      setFeedback({ type: 'success', text: 'בוצע ניסיון שליחה חוזר מתור ההתראות.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשליחה החוזרת.' });
    } finally {
      setBusyId(null);
    }
  }

  const waitingConvs = useMemo(
    () => conversations.filter((c) => Boolean(c.waitingForHuman)),
    [conversations]
  );

  const failedCount = useMemo(
    () =>
      handoffAlerts.filter((a) => a.status === 'failed').length +
      managerAlerts.filter((a) => a.status === 'failed').length,
    [handoffAlerts, managerAlerts]
  );

  const pendingManagerCount = useMemo(
    () => managerAlerts.filter((a) => a.status === 'pending').length,
    [managerAlerts]
  );

  const newCustomerCount = useMemo(
    () => managerAlerts.filter((a) => a.alertType === 'new_customer').length,
    [managerAlerts]
  );

  const waDisconnected = waState.status !== 'connected' && waState.status !== 'unknown';

  interface UnifiedItem {
    key: string;
    category: Exclude<AlertFilter, 'all'>;
    severity: 'critical' | 'warning' | 'info';
    tagLabel: string;
    statusLabel?: string;
    title: string;
    detail: string;
    timestamp: string;
    conversationId?: string | null;
    isPersistentManagerAlert?: boolean;
    persistentId?: number;
    handoffAlertId?: number;
    isAcked: boolean;
    canRetry: boolean;
  }

  const items = useMemo<UnifiedItem[]>(() => {
    const list: UnifiedItem[] = [];

    if (waDisconnected) {
      list.push({
        key: `wa:${waState.status}`,
        category: 'whatsapp',
        severity: waState.status === 'error' ? 'critical' : 'warning',
        tagLabel: 'חיבור WhatsApp',
        title:
          waState.status === 'qr_required'
            ? 'נדרשת סריקת קוד QR לחיבור WhatsApp'
            : waState.status === 'error'
              ? 'שגיאה בחיבור WhatsApp'
              : 'חיבור WhatsApp אינו פעיל כרגע',
        detail:
          waState.lastError ||
          waState.lastDisconnectReason ||
          'הבוט לא יוכל לקבל או לשלוח הודעות עד להחזרת החיבור.',
        timestamp: waState.updatedAt,
        isAcked: Boolean(localAcked[`wa:${waState.status}`]),
        canRetry: false,
      });
    }

    for (const c of waitingConvs) {
      const k = `wait:${c.id}`;
      list.push({
        key: k,
        category: 'handoff',
        severity: c.handoffAlertStatus === 'failed' ? 'critical' : 'warning',
        tagLabel: 'ממתין לנציג',
        title: `שיחה ממתינה לנציג אנושי: ${c.contactName}`,
        detail: c.lastMessageText || `טלפון: ${c.phone}`,
        timestamp: c.lastMessageAt || c.createdAt,
        conversationId: c.id,
        isAcked: Boolean(localAcked[k]),
        canRetry: false,
      });
    }

    for (const m of managerAlerts) {
      const category: Exclude<AlertFilter, 'all'> =
        m.alertType === 'new_customer' || m.alertType === 'returning_customer'
          ? 'new_customer'
          : m.alertType === 'conversation_summary'
            ? 'conversation_summary'
            : m.alertType === 'daily_report'
              ? 'daily_report'
              : m.alertType === 'handoff_context'
                ? 'handoff'
                : 'system_fault';

      list.push({
        key: `mgr:${m.id}`,
        category,
        severity: m.status === 'failed' ? 'critical' : m.severity,
        tagLabel: ALERT_TYPE_LABELS[m.alertType],
        statusLabel: `${QUEUE_STATUS_LABELS[m.status]}${m.attempts > 0 ? ` (${m.attempts}/${m.maxAttempts})` : ''}`,
        title: m.title,
        detail: m.errorMessage ? `${m.errorMessage} · ${m.messageText.slice(0, 180)}` : m.messageText.slice(0, 240),
        timestamp: m.createdAt,
        conversationId: m.conversationId,
        isPersistentManagerAlert: true,
        persistentId: m.id,
        isAcked: Boolean(m.acknowledgedAt),
        canRetry: m.status === 'failed' || m.status === 'pending',
      });
    }

    const maskedPhones = Array.from(new Set(handoffAlerts.map((x) => x.targetPhone).filter(Boolean)));
    const getMaskedManagerLabel = (phone: string) => {
      const idx = maskedPhones.indexOf(phone);
      return idx >= 0 ? `מנהל מורשה #${idx + 1}` : 'מנהל מורשה';
    };

    for (const a of handoffAlerts) {
      if (a.status === 'sent' && a.kind === 'test') continue;
      const k = `alert:${a.id}`;
      const recipientLabel = getMaskedManagerLabel(a.targetPhone);
      list.push({
        key: k,
        category: 'handoff',
        severity: a.status === 'failed' ? 'critical' : a.status === 'pending' ? 'warning' : 'info',
        tagLabel: 'התראת נציג',
        statusLabel: a.status === 'sent' ? 'נשלחה' : a.status === 'pending' ? 'ממתינה' : 'נכשלה',
        title:
          a.status === 'failed'
            ? `כשל בשליחת התראה (${recipientLabel})`
            : a.status === 'pending'
              ? `התראה בהמתנה לניסיון חוזר (${recipientLabel})`
              : `התראת נציג נשלחה (${recipientLabel})`,
        detail:
          a.errorMessage ||
          (a.customerName ? `לקוח: ${a.customerName} (${a.customerPhone || ''})` : a.customerMessage),
        timestamp: a.requestedAt,
        conversationId: a.conversationId,
        handoffAlertId: a.id,
        isAcked: Boolean(localAcked[k]),
        canRetry: a.status === 'failed' || (a.status === 'pending' && Boolean(a.nextRetryAt)),
      });
    }

    for (const l of logs.filter((x) => x.level === 'error').slice(0, 20)) {
      const k = `log:${l.id}`;
      list.push({
        key: k,
        category: l.category === 'whatsapp' ? 'whatsapp' : 'system_fault',
        severity: 'critical',
        tagLabel: 'לוג שגיאה',
        title: l.title,
        detail: l.details || 'ללא פירוט נוסף',
        timestamp: l.createdAt,
        conversationId: l.conversationId,
        isAcked: Boolean(localAcked[k]),
        canRetry: false,
      });
    }

    return list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [waDisconnected, waState, waitingConvs, managerAlerts, handoffAlerts, logs, localAcked]);

  const filtered = items.filter((item) => {
    if (filter !== 'all' && item.category !== filter) return false;
    if (severityFilter !== 'all' && item.severity !== severityFilter) return false;
    if (hideAcked && item.isAcked) return false;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const hit =
        item.title.toLowerCase().includes(q) ||
        item.detail.toLowerCase().includes(q) ||
        item.tagLabel.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const FILTERS: Array<{ id: AlertFilter; label: string }> = [
    { id: 'all', label: 'הכל' },
    { id: 'new_customer', label: 'לקוחות חדשים' },
    { id: 'conversation_summary', label: 'סיכומי שיחות' },
    { id: 'handoff', label: 'נציג אנושי' },
    { id: 'system_fault', label: 'תקלות מערכת' },
    { id: 'daily_report', label: 'דוחות יומיים' },
    { id: 'whatsapp', label: 'חיבור WhatsApp' },
  ];

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title="מרכז התראות"
        description="תור התראות שמור בשרת המסונכרן בין המחשב לטלפון: לקוחות חדשים, סיכומי שיחות, בקשות נציג, תקלות מערכת ודוח יומי ב-21:00."
        icon={Bell}
        actions={
          <>
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-3.5 py-2 text-xs font-semibold text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-xl transition-colors"
            >
              הגדרת מספרי התראות
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>רענן</span>
            </button>
          </>
        }
      />

      {feedback && (
        <InlineBanner
          type={feedback.type}
          text={feedback.text}
          onDismiss={() => setFeedback(null)}
        />
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label="ממתינות לנציג אנושי"
          value={waitingConvs.length}
          icon={Hand}
          tone={waitingConvs.length > 0 ? 'amber' : 'default'}
        />
        <KpiCard
          label="לקוחות חדשים שתועדו"
          value={newCustomerCount}
          icon={UserPlus}
          tone="teal"
        />
        <KpiCard
          label="התראות בתור / נכשלו"
          value={pendingManagerCount + failedCount}
          sublabel={`ממתינות: ${pendingManagerCount} · נכשלו: ${failedCount}`}
          icon={AlertTriangle}
          tone={failedCount > 0 ? 'red' : pendingManagerCount > 0 ? 'amber' : 'default'}
        />
        <KpiCard
          label="מצב WhatsApp"
          value={waState.status === 'unknown' ? 'בודק...' : waDisconnected ? 'לא מחובר' : 'תקין'}
          icon={waDisconnected ? WifiOff : CheckCircle2}
          tone={waDisconnected ? 'amber' : 'emerald'}
          onClick={onOpenWhatsApp}
        />
      </div>

      {alertsSummary && alertsSummary.perRecipient.length > 0 && (
        <div className="nl-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-200 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              סטטוס מסירה לשני המנהלים (מספרים מוסתרים מטעמי פרטיות)
            </span>
            <span className="text-slate-400">{alertsSummary.recipientCount} נמענים מורשים</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {alertsSummary.perRecipient.map((rec) => (
              <div
                key={rec.label}
                className="rounded-xl bg-[#080d17] border border-white/[0.06] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <span className="font-semibold text-white">{rec.label}</span>
                <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
                  <span className="text-emerald-300">נשלחו {rec.sent}</span>
                  <span className={rec.pending > 0 ? 'text-amber-300' : 'text-slate-500'}>ממתינות {rec.pending}</span>
                  <span className={rec.failed > 0 ? 'text-rose-300' : 'text-slate-500'}>נכשלו {rec.failed}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="nl-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="סינון לפי סוג התראה">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  filter === f.id
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-400/30'
                    : 'bg-white/[0.04] text-slate-300 border border-white/[0.06] hover:bg-white/[0.08]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={hideAcked}
              onChange={(e) => setHideAcked(e.target.checked)}
              className="rounded border-white/20 bg-white/[0.05] text-sky-400 focus:ring-sky-400"
            />
            <span>הסתר שסומנו כטופלו</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="חיפוש בהתראות לפי כותרת, לקוח או סיבה..."
            className="flex-1 min-w-[200px]"
          />
          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as typeof severityFilter)}
            aria-label="סינון לפי חומרה"
            className="px-3 py-1.5 text-xs nl-input"
          >
            <option value="all">כל החומרות</option>
            <option value="critical">קריטית בלבד</option>
            <option value="warning">אזהרה / בינונית</option>
            <option value="info">מידע</option>
          </select>
        </div>
      </div>

      <section className="nl-card overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            icon={
              filter === 'daily_report'
                ? FileBarChart
                : filter === 'conversation_summary'
                  ? FileText
                  : CheckCircle2
            }
            title="הכול נראה נקי כרגע"
            description="אין התראות התואמות לסינון שנבחר. אירועים חדשים יופיעו כאן מיד."
            action={
              filter !== 'all' || severityFilter !== 'all' || hideAcked || searchQuery.trim() ? (
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all');
                    setSeverityFilter('all');
                    setHideAcked(false);
                    setSearchQuery('');
                  }}
                  className="nl-btn-secondary"
                >
                  אפס סינון וחיפוש
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {filtered.map((item) => {
              const toneClass =
                item.severity === 'critical'
                  ? 'text-red-400'
                  : item.severity === 'warning'
                    ? 'text-amber-400'
                    : 'text-teal-400';

              return (
                <div
                  key={item.key}
                  className={`px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    item.isAcked ? 'bg-white/[0.015] opacity-60' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                      <span className={`font-semibold ${toneClass}`}>{item.tagLabel}</span>
                      {item.statusLabel && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-slate-400 font-medium">{item.statusLabel}</span>
                        </>
                      )}
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="font-mono text-slate-400 tabular-nums">
                        {formatDateTime(item.timestamp)}
                      </span>
                    </div>
                    <p className={`text-sm font-semibold text-slate-100 ${item.isAcked ? 'line-through' : ''}`}>
                      {item.title}
                    </p>
                    <p className="text-xs text-slate-400 leading-relaxed break-words whitespace-pre-line">
                      {item.detail}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {item.canRetry && item.isPersistentManagerAlert && item.persistentId !== undefined && (
                      <button
                        type="button"
                        disabled={busyId === `mgr_retry:${item.persistentId}`}
                        onClick={() => setPendingRetry({ kind: 'persistent', id: item.persistentId!, title: item.title })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#060a12] bg-amber-400 hover:bg-amber-300 rounded-lg disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{busyId === `mgr_retry:${item.persistentId}` ? 'שולח...' : 'שלח שוב'}</span>
                      </button>
                    )}
                    {item.canRetry && !item.isPersistentManagerAlert && item.handoffAlertId !== undefined && (
                      <button
                        type="button"
                        disabled={busyId === `handoff:${item.handoffAlertId}`}
                        onClick={() => setPendingRetry({ kind: 'handoff', id: item.handoffAlertId!, title: item.title })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#060a12] bg-amber-400 hover:bg-amber-300 rounded-lg disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{busyId === `handoff:${item.handoffAlertId}` ? 'שולח...' : 'נסה שוב'}</span>
                      </button>
                    )}
                    {item.category === 'whatsapp' && waDisconnected && (
                      <button
                        type="button"
                        onClick={onOpenWhatsApp}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-300 bg-teal-500/15 border border-teal-400/30 rounded-lg hover:bg-teal-500/25"
                      >
                        ניהול חיבור
                      </button>
                    )}
                    {item.conversationId && (
                      <button
                        type="button"
                        onClick={() => onOpenConversation(item.conversationId!)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>פתח שיחה</span>
                      </button>
                    )}
                    {item.isPersistentManagerAlert && item.persistentId !== undefined ? (
                      <button
                        type="button"
                        disabled={item.isAcked || busyId === `mgr_ack:${item.persistentId}`}
                        onClick={() => void handleAckPersistent(item.persistentId!)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors disabled:opacity-70 ${
                          item.isAcked
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                            : 'bg-white/[0.04] text-slate-300 border-white/10 hover:bg-white/[0.08]'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{item.isAcked ? 'טופל (בשרת)' : 'סמן כטופל'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleLocalAck(item.key)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          item.isAcked
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                            : 'bg-white/[0.04] text-slate-300 border-white/10 hover:bg-white/[0.08]'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{item.isAcked ? 'טופל' : 'סמן כטופל'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <p className="text-[11px] text-slate-500">
        סימון ״טופל״ על התראות תור המנהל (לקוח חדש, סיכום שיחה, תקלת מערכת, דוח יומי) נשמר בשרת ומסונכרן בין המחשב לטלפון. סימון על שורות לוג וסטטוס זמני נשמר מקומית בדפדפן.
      </p>

      {pendingRetry && (
        <ConfirmModal
          title="אישור שליחה חוזרת של התראה"
          description={`האם לאשר ניסיון שליחה חוזר עבור ההתראה: "${pendingRetry.title}"?`}
          confirmLabel="אשר שליחה חוזרת"
          confirmTone="amber"
          busy={Boolean(busyId)}
          onClose={() => setPendingRetry(null)}
          onConfirm={() => {
            const target = pendingRetry;
            setPendingRetry(null);
            if (target.kind === 'persistent') {
              void handleRetryPersistent(target.id);
            } else {
              void handleRetryHandoff(target.id);
            }
          }}
        />
      )}
    </div>
  );
}
