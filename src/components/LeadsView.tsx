import { useCallback, useEffect, useState } from 'react';
import { ArrowRightLeft, Pencil, Plus, Search, Trash2, UserPlus } from 'lucide-react';
import type { LeadRecord, LeadStatus } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { Modal } from './Modal.tsx';

const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: 'חדש',
  contacted: 'נוצר קשר',
  trial_offered: 'הוצע ניסיון',
  trial_booked: 'נקבע ניסיון',
  converted: 'הפך ללקוח',
  lost: 'אבוד',
};

const LEAD_STATUS_COLORS: Record<LeadStatus, string> = {
  new: 'bg-sky-50 text-sky-800 border-sky-200',
  contacted: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  trial_offered: 'bg-teal-50 text-teal-800 border-teal-200',
  trial_booked: 'bg-amber-50 text-amber-800 border-amber-200',
  converted: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  lost: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function LeadsView() {
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<LeadStatus | 'all'>('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<LeadRecord | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [source, setSource] = useState('WhatsApp');
  const [status, setStatus] = useState<LeadStatus>('new');
  const [assignedTo, setAssignedTo] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const [interestNote, setInterestNote] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<LeadRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listLeads({ search, status: statusFilter });
      setLeads(res.leads);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת לידים.' });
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
    setSource('WhatsApp');
    setStatus('new');
    setAssignedTo('');
    setFollowUpAt('');
    setInterestNote('');
    setShowForm(true);
  }

  function openEdit(l: LeadRecord) {
    setEditing(l);
    setFullName(l.fullName);
    setPhone(l.phone);
    setSource(l.source);
    setStatus(l.status);
    setAssignedTo(l.assignedTo);
    setFollowUpAt(l.followUpAt ?? '');
    setInterestNote(l.interestNote);
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      if (editing) {
        await api.updateLead(editing.id, {
          fullName,
          phone,
          source,
          status,
          assignedTo,
          followUpAt: followUpAt || null,
          interestNote,
        });
        setFeedback({ type: 'success', text: 'פרטי הליד עודכנו.' });
      } else {
        await api.createLead({
          fullName,
          phone,
          source,
          status,
          assignedTo,
          followUpAt: followUpAt || null,
          interestNote,
        });
        setFeedback({ type: 'success', text: 'הליד נוסף למשפך המכירות.' });
      }
      setShowForm(false);
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשמירת ליד.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleConvert(l: LeadRecord) {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.convertLead(l.id);
      setFeedback({ type: 'success', text: `הליד ${res.customer.fullName} הומר ללקוח פעיל במאגר ה-CRM.` });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בהמרת ליד.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickStatus(l: LeadRecord, next: LeadStatus) {
    try {
      await api.updateLead(l.id, { status: next });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בעדכון סטטוס.' });
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      await api.deleteLead(confirmDelete.id);
      setConfirmDelete(null);
      setFeedback({ type: 'success', text: 'הליד נמחק.' });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה במחיקה.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">לידים ומשפך מכירות</h2>
          <p className="text-xs text-slate-500 mt-0.5">מעקב אחר מתעניינים חדשים, אימוני ניסיון והמרה ללקוחות פעילים.</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>ליד חדש</span>
        </button>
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

      <div className="flex flex-wrap items-center gap-2">
        {(['all', 'new', 'contacted', 'trial_offered', 'trial_booked', 'converted', 'lost'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              statusFilter === st
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {st === 'all' ? 'הכול' : LEAD_STATUS_LABELS[st]}
          </button>
        ))}
        <div className="relative flex-1 min-w-[200px] mr-auto">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="חיפוש ליד לפי שם, טלפון או מקור..."
            className="w-full pr-9 pl-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">טוען לידים...</div>
        ) : leads.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <UserPlus className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-900">אין לידים להצגה בסטטוס הנבחר</p>
            <p className="text-xs text-slate-500">הוסף ליד חדש כדי לעקוב אחרי שלבי המכירה, אימוני ניסיון והמרה ללקוחות.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">שם</th>
                  <th className="px-4 py-3 font-semibold">טלפון</th>
                  <th className="px-4 py-3 font-semibold">מקור</th>
                  <th className="px-4 py-3 font-semibold">סטטוס</th>
                  <th className="px-4 py-3 font-semibold">אחראי</th>
                  <th className="px-4 py-3 font-semibold">מעקב הבא</th>
                  <th className="px-4 py-3 font-semibold">פעולות</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {leads.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{l.fullName}</p>
                      {l.interestNote && <p className="text-xs text-slate-500 truncate max-w-xs">{l.interestNote}</p>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums" dir="ltr">{l.phone}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{l.source}</td>
                    <td className="px-4 py-3">
                      <select
                        value={l.status}
                        onChange={(e) => void handleQuickStatus(l, e.target.value as LeadStatus)}
                        className={`text-xs font-medium px-2 py-1 rounded border ${LEAD_STATUS_COLORS[l.status]}`}
                      >
                        {(Object.keys(LEAD_STATUS_LABELS) as LeadStatus[]).map((k) => (
                          <option key={k} value={k}>{LEAD_STATUS_LABELS[k]}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{l.assignedTo || '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums">
                      {l.followUpAt ? l.followUpAt : formatDateTime(l.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        {l.status !== 'converted' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleConvert(l)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded cursor-pointer"
                            title="המר ללקוח"
                          >
                            <ArrowRightLeft className="w-3 h-3" />
                            <span>המר</span>
                          </button>
                        )}
                        <button type="button" onClick={() => openEdit(l)} className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer" title="ערוך">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button type="button" onClick={() => setConfirmDelete(l)} className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer" title="מחק">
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
          title={editing ? 'עריכת ליד' : 'הוספת ליד חדש'}
          onClose={() => setShowForm(false)}
          onSubmit={handleSubmit}
          footer={
            <>
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">ביטול</button>
              <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50">שמור ליד</button>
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
              <input required dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">מקור פנייה</label>
              <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="WhatsApp / Instagram / המלצה" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">סטטוס</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as LeadStatus)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
                {(Object.keys(LEAD_STATUS_LABELS) as LeadStatus[]).map((k) => (
                  <option key={k} value={k}>{LEAD_STATUS_LABELS[k]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">אחראי טיפול</label>
              <input value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} placeholder="שם המאמן/הנציג" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">תאריך מעקב</label>
              <input type="date" value={followUpAt} onChange={(e) => setFollowUpAt(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">הערות / תחום עניין</label>
            <textarea rows={3} value={interestNote} onChange={(e) => setInterestNote(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title="מחיקת ליד"
          size="sm"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmDelete(null)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">ביטול</button>
              <button type="button" disabled={busy} onClick={handleDelete} className="px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer disabled:opacity-50">מחק</button>
            </>
          }
        >
          <p className="text-sm text-slate-600 break-words">האם למחוק את הליד <strong>{confirmDelete.fullName}</strong>?</p>
        </Modal>
      )}
    </div>
  );
}
