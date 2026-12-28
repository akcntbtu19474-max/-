import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  CalendarClock,
  CheckSquare,
  Download,
  Dumbbell,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  Mail,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Snowflake,
  Tag,
  Terminal,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import type {
  ChatMessage,
  Customer360Summary,
  CustomerLifecycleStage,
  CustomerRecord,
  CustomerStatus,
  CustomerTimelineEventType,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { Modal } from './Modal.tsx';
import {
  ConfirmModal,
  EmptyState,
  ErrorState,
  InitialsAvatar,
  InlineBanner,
  KpiCard,
  PageHeader,
  SearchField,
  SkeletonRows,
} from './ui.tsx';

interface CustomersViewProps {
  onOpenConversation?: (conversationId: string) => void;
}

const STATUS_LABELS: Record<CustomerStatus, string> = {
  active: 'פעיל',
  trial: 'ניסיון',
  vip: 'VIP',
  paused: 'מוקפא',
  inactive: 'לא פעיל',
};

const STATUS_TEXT_TONES: Record<CustomerStatus, string> = {
  active: 'text-emerald-400',
  trial: 'text-teal-400',
  vip: 'text-violet-300',
  paused: 'text-amber-400',
  inactive: 'text-slate-400',
};

const LIFECYCLE_LABELS: Record<CustomerLifecycleStage, string> = {
  new_lead: 'ליד חדש',
  returning_lead: 'ליד חוזר',
  existing_customer: 'לקוח קיים',
  returning_customer: 'לקוח חוזר',
  in_registration: 'בתהליך ניסיון / הרשמה',
};

const TIMELINE_META: Record<
  CustomerTimelineEventType,
  { label: string; tone: string; Icon: typeof MessageSquare }
> = {
  message_inbound: { label: 'הודעה נכנסת', tone: 'text-slate-300', Icon: MessageSquare },
  message_outbound: { label: 'הודעה יוצאת', tone: 'text-sky-300', Icon: Bot },
  summary: { label: 'סיכום שיחה', tone: 'text-violet-300', Icon: FileText },
  trial: { label: 'אימון ניסיון', tone: 'text-teal-300', Icon: Dumbbell },
  freeze_request: { label: 'הקפאה / החזרה', tone: 'text-amber-300', Icon: Snowflake },
  task: { label: 'משימת צוות', tone: 'text-emerald-300', Icon: CheckSquare },
  admin_command: { label: 'פקודת ניהול', tone: 'text-slate-300', Icon: Terminal },
  activity: { label: 'אירוע מערכת', tone: 'text-slate-400', Icon: Activity },
};

export function CustomersView({ onOpenConversation }: CustomersViewProps) {
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerStatus | 'all'>('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [editing, setEditing] = useState<CustomerRecord | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<CustomerStatus>('active');
  const [tagsText, setTagsText] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<CustomerRecord | null>(null);

  const [detailCustomer, setDetailCustomer] = useState<CustomerRecord | null>(null);
  const [detailTab, setDetailTab] = useState<'timeline' | 'messages'>('timeline');
  const [detailTimeline, setDetailTimeline] = useState<Customer360Summary | null>(null);
  const [loadingTimeline, setLoadingTimeline] = useState(false);
  const [detailMessages, setDetailMessages] = useState<ChatMessage[]>([]);
  const [loadingDetailMessages, setLoadingDetailMessages] = useState(false);
  const detailCustomerIdRef = useRef<number | null>(null);
  detailCustomerIdRef.current = detailCustomer?.id ?? null;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.listCustomers({ search, status: statusFilter });
      setCustomers(res.customers);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שגיאה בטעינת לקוחות.';
      setLoadError(msg);
      setFeedback({ type: 'error', text: msg });
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  function openDetail(c: CustomerRecord) {
    const reqId = c.id;
    detailCustomerIdRef.current = reqId;
    setDetailCustomer(c);
    setDetailTab('timeline');
    setDetailTimeline(null);
    setDetailMessages([]);
    setLoadingTimeline(true);
    setLoadingDetailMessages(false);
    api
      .getCustomerTimeline(reqId)
      .then((res) => {
        if (detailCustomerIdRef.current !== reqId) return;
        setDetailTimeline(res);
      })
      .catch(() => {
        if (detailCustomerIdRef.current !== reqId) return;
        setDetailTimeline(null);
      })
      .finally(() => {
        if (detailCustomerIdRef.current === reqId) {
          setLoadingTimeline(false);
        }
      });

    if (!c.conversationId) return;
    setLoadingDetailMessages(true);
    api
      .getConversationMessages(c.conversationId)
      .then((res) => {
        if (detailCustomerIdRef.current !== reqId) return;
        setDetailMessages(res.messages);
      })
      .catch(() => {
        if (detailCustomerIdRef.current !== reqId) return;
        setDetailMessages([]);
      })
      .finally(() => {
        if (detailCustomerIdRef.current === reqId) {
          setLoadingDetailMessages(false);
        }
      });
  }

  function openCreate() {
    setEditing(null);
    setFullName('');
    setPhone('');
    setEmail('');
    setStatus('active');
    setTagsText('');
    setNotes('');
    setShowForm(true);
  }

  function openEdit(c: CustomerRecord) {
    setEditing(c);
    setFullName(c.fullName);
    setPhone(c.phone);
    setEmail(c.email ?? '');
    setStatus(c.status);
    setTagsText(c.tags.join(', '));
    setNotes(c.notes);
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const tags = tagsText.split(',').map((t) => t.trim()).filter(Boolean);
    try {
      if (editing) {
        await api.updateCustomer(editing.id, { fullName, phone, email: email || null, status, tags, notes });
        setFeedback({ type: 'success', text: 'פרטי הלקוח עודכנו בהצלחה.' });
      } else {
        await api.createCustomer({ fullName, phone, email: email || null, status, tags, notes });
        setFeedback({ type: 'success', text: 'הלקוח נוסף למערכת בהצלחה.' });
      }
      setShowForm(false);
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשמירת לקוח.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleImport() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.importCustomersFromConversations();
      setFeedback({
        type: 'success',
        text: `הייבוא הושלם: נוספו ${res.imported} לקוחות משיחות WhatsApp (דולגו ${res.skipped} שכבר קיימים).`,
      });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בייבוא משיחות.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleExport(format: 'csv' | 'json') {
    setBusy(true);
    setFeedback(null);
    try {
      await api.exportData('customers', format);
      setFeedback({ type: 'success', text: `קובץ לקוחות (${format.toUpperCase()}) הורד בהצלחה.` });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בייצוא הנתונים.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteConfirmed() {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      await api.deleteCustomer(confirmDelete.id);
      setConfirmDelete(null);
      if (detailCustomer?.id === confirmDelete.id) setDetailCustomer(null);
      setFeedback({ type: 'success', text: 'הלקוח נמחק מהמאגר.' });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה במחיקת לקוח.' });
    } finally {
      setBusy(false);
    }
  }

  const activeCount = customers.filter((c) => c.status === 'active').length;
  const trialCount = customers.filter((c) => c.status === 'trial').length;
  const linkedCount = customers.filter((c) => Boolean(c.conversationId)).length;

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title="לקוחות (CRM)"
        description="מאגר המתאמנים של No Limits Studio עם קישור ישיר להיסטוריית שיחות WhatsApp."
        icon={Users}
        actions={
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleExport('csv')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-xl transition-colors disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-teal-400" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleExport('json')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-xl transition-colors disabled:opacity-50"
            >
              <FileJson className="w-3.5 h-3.5 text-sky-400" />
              <span>JSON</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleImport}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-xl transition-colors disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>ייבא משיחות</span>
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>לקוח חדש</span>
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
        <KpiCard label="סה״כ ברשימה" value={customers.length} icon={Users} tone="teal" />
        <KpiCard label="לקוחות פעילים" value={activeCount} icon={User} tone="emerald" />
        <KpiCard label="בתהליך ניסיון" value={trialCount} icon={Tag} tone="amber" />
        <KpiCard label="מקושרים ל-WhatsApp" value={linkedCount} icon={MessageSquare} tone="blue" />
      </div>

      <div className="nl-card p-4 flex flex-wrap items-center gap-3">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="חיפוש לפי שם, טלפון, מייל או תגית..."
          className="flex-1 min-w-[200px]"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as CustomerStatus | 'all')}
          aria-label="סינון לפי סטטוס לקוח"
          className="nl-input px-3 py-2 text-sm"
        >
          <option value="all">כל הסטטוסים</option>
          {(Object.keys(STATUS_LABELS) as CustomerStatus[]).map((key) => (
            <option key={key} value={key}>
              {STATUS_LABELS[key]}
            </option>
          ))}
        </select>
      </div>

      {loadError && customers.length === 0 && !loading ? (
        <ErrorState
          title="שגיאה בטעינת רשימת הלקוחות"
          description={loadError}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : (
      <div className="nl-card overflow-hidden">
        {loading ? (
          <SkeletonRows rows={5} />
        ) : customers.length === 0 ? (
          <EmptyState
            icon={Users}
            title="אין לקוחות להצגה"
            description={
              search.trim() || statusFilter !== 'all'
                ? 'לא נמצאו לקוחות התואמים לסינון או לחיפוש שנבחרו.'
                : 'ניתן להוסיף לקוח חדש ידנית או לייבא אנשי קשר משיחות WhatsApp הקיימות.'
            }
            action={
              search.trim() || statusFilter !== 'all' ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('all');
                  }}
                  className="nl-btn-secondary"
                >
                  אפס סינון וחיפוש
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openCreate}
                  className="nl-btn-primary"
                >
                  הוסף לקוח ראשון
                </button>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/[0.03] border-b border-white/[0.08] text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">לקוח</th>
                  <th className="px-4 py-3 font-semibold">טלפון</th>
                  <th className="px-4 py-3 font-semibold">סטטוס</th>
                  <th className="px-4 py-3 font-semibold">תגיות</th>
                  <th className="px-4 py-3 font-semibold">עדכון אחרון</th>
                  <th className="px-4 py-3 font-semibold">פעולות</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {customers.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-white/[0.04] transition-colors cursor-pointer"
                    onClick={() => openDetail(c)}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3 min-w-[160px]">
                        <InitialsAvatar name={c.fullName} seed={c.phone} size="sm" />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-100 truncate">{c.fullName}</p>
                          {c.notes && (
                            <p className="text-xs text-slate-400 truncate max-w-[220px]">{c.notes}</p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap" dir="ltr">
                      {c.phone}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`text-xs font-semibold ${STATUS_TEXT_TONES[c.status]}`}>
                        {STATUS_LABELS[c.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-400 max-w-[180px] truncate">
                      {c.tags.length > 0 ? c.tags.join(' · ') : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(c.updatedAt)}
                    </td>
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openDetail(c)}
                          className="p-1.5 text-slate-300 hover:bg-white/[0.08] rounded-lg transition-colors"
                          title="צפה בפרטים והיסטוריית שיחה"
                          aria-label={`צפה בפרטים של ${c.fullName}`}
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {c.conversationId && onOpenConversation && (
                          <button
                            type="button"
                            onClick={() => onOpenConversation(c.conversationId!)}
                            className="p-1.5 text-teal-400 hover:bg-teal-500/15 rounded-lg transition-colors"
                            title="פתח שיחת WhatsApp"
                            aria-label={`פתח שיחת WhatsApp עם ${c.fullName}`}
                          >
                            <MessageSquare className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          className="p-1.5 text-slate-300 hover:bg-white/[0.08] rounded-lg transition-colors"
                          title="ערוך"
                          aria-label={`ערוך את ${c.fullName}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(c)}
                          className="p-1.5 text-red-400 hover:bg-red-500/15 rounded-lg transition-colors"
                          title="מחק"
                          aria-label={`מחק את ${c.fullName}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {/* Customer Detail Modal with real linked WhatsApp history */}
      {detailCustomer && (
        <Modal
          title={detailCustomer.fullName}
          size="lg"
          onClose={() => setDetailCustomer(null)}
          footer={
            <>
              <button
                type="button"
                onClick={() => {
                  const target = detailCustomer;
                  setDetailCustomer(null);
                  openEdit(target);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-xl transition-colors"
              >
                ערוך פרטים
              </button>
              {detailCustomer.conversationId && onOpenConversation && (
                <button
                  type="button"
                  onClick={() => {
                    const convId = detailCustomer.conversationId!;
                    setDetailCustomer(null);
                    onOpenConversation(convId);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>פתח שיחה מלאה</span>
                </button>
              )}
            </>
          }
        >
          <div className="flex items-center gap-3.5 pb-4 border-b border-white/[0.08]">
            <InitialsAvatar name={detailCustomer.fullName} seed={detailCustomer.phone} size="lg" />
            <div className="space-y-0.5 min-w-0">
              <p className={`text-xs font-semibold ${STATUS_TEXT_TONES[detailCustomer.status]}`}>
                סטטוס: {STATUS_LABELS[detailCustomer.status]}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
                <span className="inline-flex items-center gap-1 font-mono" dir="ltr">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  {detailCustomer.phone}
                </span>
                {detailCustomer.email && (
                  <span className="inline-flex items-center gap-1 font-mono" dir="ltr">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    {detailCustomer.email}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5 space-y-1">
              <p className="font-semibold text-slate-200">תגיות</p>
              <p className="text-slate-400">
                {detailCustomer.tags.length > 0 ? detailCustomer.tags.join(' · ') : 'ללא תגיות'}
              </p>
            </div>
            <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5 space-y-1">
              <p className="font-semibold text-slate-200">מועד הצטרפות / עדכון</p>
              <p className="font-mono text-slate-400 tabular-nums">
                {formatDateTime(detailCustomer.createdAt)} · {formatDateTime(detailCustomer.updatedAt)}
              </p>
            </div>
          </div>

          {detailCustomer.notes && (
            <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-3.5 text-xs space-y-1">
              <p className="font-semibold text-slate-200">הערות פנימיות</p>
              <p className="text-slate-300 whitespace-pre-wrap leading-relaxed">
                {detailCustomer.notes}
              </p>
            </div>
          )}

          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setDetailTab('timeline')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                    detailTab === 'timeline'
                      ? 'bg-sky-400/15 text-sky-300 border border-sky-400/30'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                  }`}
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  <span>ציר זמן 360°</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDetailTab('messages')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                    detailTab === 'messages'
                      ? 'bg-sky-400/15 text-sky-300 border border-sky-400/30'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>הודעות WhatsApp</span>
                </button>
              </div>
              {detailTimeline?.lifecycleStage && (
                <span className="text-[11px] font-semibold text-slate-300 whitespace-nowrap">
                  שלב מחזור חיים: {LIFECYCLE_LABELS[detailTimeline.lifecycleStage]}
                </span>
              )}
            </div>

            {detailTab === 'timeline' ? (
              loadingTimeline ? (
                <div className="space-y-2">
                  <div className="h-12 rounded-lg nl-skeleton" />
                  <div className="h-12 rounded-lg nl-skeleton" />
                  <div className="h-12 rounded-lg nl-skeleton" />
                </div>
              ) : !detailTimeline ? (
                <p className="text-xs text-slate-400 bg-white/[0.03] border border-white/[0.08] rounded-xl p-4">
                  לא ניתן לטעון את ציר הזמן עבור לקוח זה כרגע.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                    <div className="bg-white/[0.03] border border-white/[0.08] rounded-lg px-3 py-2">
                      <p className="text-[11px] text-slate-400">הודעות</p>
                      <p className="font-mono font-bold tabular-nums text-slate-100">{detailTimeline.counts.messages}</p>
                    </div>
                    <div className="bg-white/[0.03] border border-white/[0.08] rounded-lg px-3 py-2">
                      <p className="text-[11px] text-slate-400">סיכומים</p>
                      <p className="font-mono font-bold tabular-nums text-slate-100">{detailTimeline.counts.summaries}</p>
                    </div>
                    <div className="bg-white/[0.03] border border-white/[0.08] rounded-lg px-3 py-2">
                      <p className="text-[11px] text-slate-400">אימוני ניסיון</p>
                      <p className="font-mono font-bold tabular-nums text-slate-100">{detailTimeline.counts.trials}</p>
                    </div>
                    <div className="bg-white/[0.03] border border-white/[0.08] rounded-lg px-3 py-2">
                      <p className="text-[11px] text-slate-400">הקפאות</p>
                      <p className="font-mono font-bold tabular-nums text-slate-100">{detailTimeline.counts.freezeRequests}</p>
                    </div>
                    <div className="bg-white/[0.03] border border-white/[0.08] rounded-lg px-3 py-2">
                      <p className="text-[11px] text-slate-400">משימות פתוחות</p>
                      <p className="font-mono font-bold tabular-nums text-slate-100">
                        {detailTimeline.counts.openTasks} / {detailTimeline.counts.tasks}
                      </p>
                    </div>
                  </div>

                  {detailTimeline.timeline.length === 0 ? (
                    <p className="text-xs text-slate-400 bg-white/[0.03] border border-white/[0.08] rounded-xl p-4">
                      אין עדיין אירועים מתועדים עבור לקוח זה.
                    </p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.06] bg-[#080d17] border border-white/[0.08] rounded-xl">
                      {detailTimeline.timeline.map((ev) => {
                        const meta = TIMELINE_META[ev.type] ?? TIMELINE_META.activity;
                        const EvIcon = meta.Icon;
                        return (
                          <div key={ev.id} className="px-3.5 py-2.5 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`inline-flex items-center gap-1.5 font-semibold ${meta.tone}`}>
                                <EvIcon className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{ev.title}</span>
                              </span>
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                                {formatDateTime(ev.occurredAt)}
                              </span>
                            </div>
                            {ev.detail && (
                              <p className="text-slate-400 break-words leading-relaxed">{ev.detail}</p>
                            )}
                            <p className="text-[10px] text-slate-500">
                              {meta.label}
                              {ev.status ? ` · ${ev.status}` : ''}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )
            ) : !detailCustomer.conversationId ? (
              <p className="text-xs text-slate-400 bg-white/[0.03] border border-white/[0.08] rounded-xl p-4">
                ללקוח זה אין כרגע שיחת WhatsApp מקושרת במערכת.
              </p>
            ) : loadingDetailMessages ? (
              <div className="space-y-2">
                <div className="h-10 rounded-lg nl-skeleton" />
                <div className="h-10 rounded-lg nl-skeleton" />
              </div>
            ) : detailMessages.length === 0 ? (
              <p className="text-xs text-slate-400 bg-white/[0.03] border border-white/[0.08] rounded-xl p-4">
                לא נמצאו הודעות מתועדות בשיחה המקושרת.
              </p>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-2 bg-[#080d17] border border-white/[0.08] rounded-xl p-3">
                {detailMessages.slice(-20).map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl px-3 py-2 text-xs max-w-[88%] ${
                      m.direction === 'outbound'
                        ? 'mr-auto bg-sky-500/20 border border-sky-400/25 text-sky-50'
                        : 'ml-auto bg-white/[0.06] border border-white/[0.08] text-slate-200'
                    }`}
                  >
                    <div className={`flex items-center gap-1.5 text-[10px] mb-0.5 ${m.direction === 'outbound' ? 'text-sky-300' : 'text-slate-400'}`}>
                      {m.senderType === 'bot' && <Bot className="w-3 h-3" />}
                      <span>
                        {m.senderType === 'trainee' ? 'לקוח' : m.senderType === 'bot' ? 'בוט' : 'מאמן'}
                      </span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{formatDateTime(m.createdAt)}</span>
                    </div>
                    <p className="whitespace-pre-wrap break-words leading-relaxed">{m.content}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}

      {showForm && (
        <Modal
          title={editing ? 'עריכת פרטי לקוח' : 'הוספת לקוח חדש'}
          onClose={() => setShowForm(false)}
          onSubmit={handleSubmit}
          footer={
            <>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-xl"
              >
                ביטול
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-xl disabled:opacity-50"
              >
                {busy ? 'שומר...' : 'שמור לקוח'}
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">שם מלא *</label>
              <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">טלפון *</label>
              <input required dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="050-0000000" className="nl-input w-full px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">אימייל</label>
              <input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">סטטוס</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus)} className="nl-input w-full px-3 py-2 text-sm">
                {(Object.keys(STATUS_LABELS) as CustomerStatus[]).map((k) => (
                  <option key={k} value={k}>{STATUS_LABELS[k]}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">תגיות (מופרדות בפסיק)</label>
            <input value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="בוקר, קיקבוקס, מנוי שנתי" className="nl-input w-full px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">הערות</label>
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <ConfirmModal
          title="אישור מחיקת לקוח"
          description={`האם למחוק את הלקוח ${confirmDelete.fullName} (${confirmDelete.phone})? היסטוריית שיחות WhatsApp לא תימחק.`}
          confirmLabel="מחק לקוח"
          confirmTone="danger"
          busy={busy}
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => void handleDeleteConfirmed()}
        />
      )}
    </div>
  );
}
