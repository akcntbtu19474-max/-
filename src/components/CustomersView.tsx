import { useCallback, useEffect, useState } from 'react';
import { Download, MessageSquare, Pencil, Plus, Search, Trash2, Users } from 'lucide-react';
import type { CustomerRecord, CustomerStatus } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { Modal } from './Modal.tsx';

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

const STATUS_CLASSES: Record<CustomerStatus, string> = {
  active: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  trial: 'text-teal-700 bg-teal-50 border-teal-200',
  vip: 'text-indigo-700 bg-indigo-50 border-indigo-200',
  paused: 'text-amber-700 bg-amber-50 border-amber-200',
  inactive: 'text-slate-600 bg-slate-100 border-slate-200',
};

export function CustomersView({ onOpenConversation }: CustomersViewProps) {
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [loading, setLoading] = useState(true);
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listCustomers({ search, status: statusFilter });
      setCustomers(res.customers);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת לקוחות.' });
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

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

  async function handleDeleteConfirmed() {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      await api.deleteCustomer(confirmDelete.id);
      setConfirmDelete(null);
      setFeedback({ type: 'success', text: 'הלקוח נמחק מהמאגר.' });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה במחיקת לקוח.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">ניהול לקוחות (CRM)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            מאגר לקוחות הסטודיו מקושר ישירות לשיחות WhatsApp, הערות ותגיות.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleImport}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>ייבא משיחות WhatsApp</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>לקוח חדש</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="חיפוש לפי שם, טלפון, מייל או תגית..."
            className="w-full pr-9 pl-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/30"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as CustomerStatus | 'all')}
          className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
        >
          <option value="all">כל הסטטוסים</option>
          {(Object.keys(STATUS_LABELS) as CustomerStatus[]).map((key) => (
            <option key={key} value={key}>
              {STATUS_LABELS[key]}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-500 tabular-nums">סה״כ: {customers.length}</span>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">טוען לקוחות...</div>
        ) : customers.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Users className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-900">אין עדיין לקוחות להצגה</p>
            <p className="text-xs text-slate-500">
              ניתן להוסיף לקוח חדש ידנית או לייבא אנשי קשר משיחות WhatsApp הקיימות בלחיצה על הכפתור למעלה.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">שם מלא</th>
                  <th className="px-4 py-3 font-semibold">טלפון</th>
                  <th className="px-4 py-3 font-semibold">סטטוס</th>
                  <th className="px-4 py-3 font-semibold">תגיות</th>
                  <th className="px-4 py-3 font-semibold">עדכון אחרון</th>
                  <th className="px-4 py-3 font-semibold">פעולות</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{c.fullName}</p>
                      {c.notes && <p className="text-xs text-slate-500 truncate max-w-xs">{c.notes}</p>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums" dir="ltr">
                      {c.phone}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-block px-2 py-0.5 text-xs font-medium rounded border ${STATUS_CLASSES[c.status]}`}>
                        {STATUS_LABELS[c.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {c.tags.length > 0 ? c.tags.join(', ') : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums">
                      {formatDateTime(c.updatedAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        {c.conversationId && onOpenConversation && (
                          <button
                            type="button"
                            onClick={() => onOpenConversation(c.conversationId!)}
                            className="p-1.5 text-teal-700 hover:bg-teal-50 rounded cursor-pointer"
                            title="פתח שיחת WhatsApp"
                          >
                            <MessageSquare className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                          title="ערוך"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(c)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                          title="מחק"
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

      {showForm && (
        <Modal
          title={editing ? 'עריכת פרטי לקוח' : 'הוספת לקוח חדש'}
          onClose={() => setShowForm(false)}
          onSubmit={handleSubmit}
          footer={
            <>
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">ביטול</button>
              <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50">
                {busy ? 'שומר...' : 'שמור לקוח'}
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">שם מלא *</label>
              <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">טלפון *</label>
              <input required dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="050-0000000" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">אימייל</label>
              <input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">סטטוס</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
                {(Object.keys(STATUS_LABELS) as CustomerStatus[]).map((k) => (
                  <option key={k} value={k}>{STATUS_LABELS[k]}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">תגיות (מופרדות בפסיק)</label>
            <input value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="בוקר, קיקבוקס, מנוי שנתי" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">הערות</label>
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title="אישור מחיקת לקוח"
          size="sm"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmDelete(null)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">ביטול</button>
              <button type="button" disabled={busy} onClick={handleDeleteConfirmed} className="px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer disabled:opacity-50">מחק</button>
            </>
          }
        >
          <p className="text-sm text-slate-600 break-words">
            האם למחוק את הלקוח <strong>{confirmDelete.fullName}</strong> ({confirmDelete.phone})? היסטוריית שיחות WhatsApp לא תימחק.
          </p>
        </Modal>
      )}
    </div>
  );
}
