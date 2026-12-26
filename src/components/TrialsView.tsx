import { useCallback, useEffect, useState } from 'react';
import { CalendarCheck, Pencil, Plus, Trash2 } from 'lucide-react';
import type { TrialPaymentStatus, TrialSessionRecord, TrialStatus } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { Modal } from './Modal.tsx';
import { EmptyState, InlineBanner, PageHeader, SkeletonRows } from './ui.tsx';

const STATUS_LABELS: Record<TrialStatus, string> = {
  requested: 'התבקש',
  scheduled: 'נקבע',
  completed: 'הושלם',
  no_show: 'לא הגיע',
  cancelled: 'בוטל',
};

const PAY_LABELS: Record<TrialPaymentStatus, string> = {
  unpaid: 'טרם שולם',
  paid: 'שולם',
  waived: 'פטור',
  refunded: 'זוכה',
};

function getTodayLocalDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function TrialsView() {
  const [trials, setTrials] = useState<TrialSessionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<TrialStatus | 'all'>('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<TrialSessionRecord | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [className, setClassName] = useState('אימון פונקציונלי');
  const [sessionDate, setSessionDate] = useState(getTodayLocalDate);
  const [sessionTime, setSessionTime] = useState('19:00');
  const [priceNis, setPriceNis] = useState(50);
  const [status, setStatus] = useState<TrialStatus>('scheduled');
  const [paymentStatus, setPaymentStatus] = useState<TrialPaymentStatus>('unpaid');
  const [notes, setNotes] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<TrialSessionRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listTrials({ status: statusFilter });
      setTrials(res.trials);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת אימוני ניסיון.' });
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setFullName('');
    setPhone('');
    setClassName('אימון פונקציונלי');
    setSessionDate(getTodayLocalDate());
    setSessionTime('19:00');
    setPriceNis(50);
    setStatus('scheduled');
    setPaymentStatus('unpaid');
    setNotes('');
    setShowForm(true);
  }

  function openEdit(t: TrialSessionRecord) {
    setEditing(t);
    setFullName(t.fullName);
    setPhone(t.phone);
    setClassName(t.className);
    setSessionDate(t.sessionDate);
    setSessionTime(t.sessionTime);
    setPriceNis(t.priceNis);
    setStatus(t.status);
    setPaymentStatus(t.paymentStatus);
    setNotes(t.notes);
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      if (editing) {
        await api.updateTrial(editing.id, {
          fullName,
          phone,
          className,
          sessionDate,
          sessionTime,
          priceNis,
          status,
          paymentStatus,
          notes,
        });
        setFeedback({ type: 'success', text: 'אימון הניסיון עודכן.' });
      } else {
        await api.createTrial({
          fullName,
          phone,
          className,
          sessionDate,
          sessionTime,
          priceNis,
          status,
          paymentStatus,
          notes,
        });
        setFeedback({ type: 'success', text: 'אימון הניסיון נרשם בהצלחה.' });
      }
      setShowForm(false);
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשמירת אימון ניסיון.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      await api.deleteTrial(confirmDelete.id);
      setConfirmDelete(null);
      setFeedback({ type: 'success', text: 'רשומת אימון הניסיון נמחקה.' });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה במחיקה.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title="מעקב אימוני ניסיון (ברירת מחדל: 50 ₪)"
        description="רישום מתאמנים חדשים לאימון ניסיון, מעקב תשלום וסטטוס הגעה."
        icon={CalendarCheck}
        actions={
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>אימון ניסיון חדש</span>
          </button>
        }
      />

      {feedback && (
        <InlineBanner
          type={feedback.type}
          text={feedback.text}
          onDismiss={() => setFeedback(null)}
        />
      )}

      <div className="flex flex-wrap gap-1.5">
        {(['all', 'requested', 'scheduled', 'completed', 'no_show', 'cancelled'] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setStatusFilter(k)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors border ${
              statusFilter === k
                ? 'bg-sky-500/20 text-sky-300 border-sky-400/30'
                : 'bg-white/[0.04] text-slate-300 border-white/[0.06] hover:bg-white/[0.08]'
            }`}
          >
            {k === 'all' ? 'הכול' : STATUS_LABELS[k]}
          </button>
        ))}
      </div>

      <div className="nl-card overflow-hidden">
        {loading ? (
          <SkeletonRows rows={5} />
        ) : trials.length === 0 ? (
          <EmptyState
            icon={CalendarCheck}
            title="אין אימוני ניסיון רשומים כרגע"
            description="רשום כאן מתאמנים חדשים שהגיעו או קבעו אימון ניסיון בעלות 50 ₪."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/[0.03] border-b border-white/[0.08] text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">מתאמן</th>
                  <th className="px-4 py-3 font-semibold">טלפון</th>
                  <th className="px-4 py-3 font-semibold">אימון</th>
                  <th className="px-4 py-3 font-semibold">תאריך ושעה</th>
                  <th className="px-4 py-3 font-semibold">עלות</th>
                  <th className="px-4 py-3 font-semibold">סטטוס</th>
                  <th className="px-4 py-3 font-semibold">תשלום</th>
                  <th className="px-4 py-3 font-semibold">פעולות</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {trials.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.03]">
                    <td className="px-4 py-3 font-medium text-slate-100">{t.fullName}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-300 tabular-nums" dir="ltr">{t.phone}</td>
                    <td className="px-4 py-3 text-slate-300">{t.className}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-300 tabular-nums">{t.sessionDate} · {t.sessionTime}</td>
                    <td className="px-4 py-3 font-mono text-xs text-teal-400 tabular-nums">{t.priceNis} ₪</td>
                    <td className="px-4 py-3 text-xs text-slate-200">{STATUS_LABELS[t.status]}</td>
                    <td className="px-4 py-3 text-xs text-slate-300">{PAY_LABELS[t.paymentStatus]}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => openEdit(t)} className="p-1.5 text-slate-300 hover:bg-white/[0.08] rounded-lg cursor-pointer"><Pencil className="w-4 h-4" /></button>
                        <button type="button" onClick={() => setConfirmDelete(t)} className="p-1.5 text-red-400 hover:bg-red-500/15 rounded-lg cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showForm && (
        <Modal
          title={editing ? 'עריכת אימון ניסיון' : 'רישום אימון ניסיון'}
          onClose={() => setShowForm(false)}
          onSubmit={handleSubmit}
          footer={
            <>
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg cursor-pointer">ביטול</button>
              <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-lg cursor-pointer disabled:opacity-50">שמור</button>
            </>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">שם מלא *</label>
              <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">טלפון *</label>
              <input required dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} className="nl-input w-full px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">סוג אימון</label>
              <input required value={className} onChange={(e) => setClassName(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">עלות (₪)</label>
              <input type="number" min={0} value={priceNis} onChange={(e) => setPriceNis(Number(e.target.value))} className="nl-input w-full px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">תאריך *</label>
              <input required type="date" value={sessionDate} onChange={(e) => setSessionDate(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">שעה *</label>
              <input required type="time" value={sessionTime} onChange={(e) => setSessionTime(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">סטטוס</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as TrialStatus)} className="nl-input w-full px-3 py-2 text-sm">
                {(Object.keys(STATUS_LABELS) as TrialStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">תשלום</label>
              <select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value as TrialPaymentStatus)} className="nl-input w-full px-3 py-2 text-sm">
                {(Object.keys(PAY_LABELS) as TrialPaymentStatus[]).map((k) => <option key={k} value={k}>{PAY_LABELS[k]}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">הערות</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title="מחיקת אימון ניסיון"
          size="sm"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmDelete(null)} className="px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg cursor-pointer">ביטול</button>
              <button type="button" disabled={busy} onClick={handleDelete} className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 rounded-lg cursor-pointer disabled:opacity-50">מחק</button>
            </>
          }
        >
          <p className="text-sm text-slate-300 break-words">למחוק את הרשומה של <strong className="text-white">{confirmDelete.fullName}</strong>?</p>
        </Modal>
      )}
    </div>
  );
}
