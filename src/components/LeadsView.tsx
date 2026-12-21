import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Calendar,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { LeadRecord, LeadStatus } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { Modal } from './Modal.tsx';
import {
  ConfirmModal,
  EmptyState,
  InitialsAvatar,
  InlineBanner,
  KpiCard,
  PageHeader,
  SkeletonRows,
} from './ui.tsx';

const LEAD_STATUS_ORDER: LeadStatus[] = [
  'new',
  'contacted',
  'trial_offered',
  'trial_booked',
  'converted',
  'lost',
];

const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: 'חדש',
  contacted: 'נוצר קשר',
  trial_offered: 'הוצע ניסיון',
  trial_booked: 'נקבע ניסיון',
  converted: 'נסגר / לקוח',
  lost: 'לא רלוונטי',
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
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<LeadStatus | 'all'>('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<LeadStatus | null>(null);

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
      const res = await api.listLeads({
        search,
        status: viewMode === 'kanban' ? 'all' : statusFilter,
      });
      setLeads(res.leads);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת לידים.' });
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, viewMode]);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate(defaultStatus: LeadStatus = 'new') {
    setEditing(null);
    setFullName('');
    setPhone('');
    setSource('WhatsApp');
    setStatus(defaultStatus);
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
      setFeedback({ type: 'success', text: `הליד ${res.customer.fullName} הומר ללקוח פעיל ב-CRM.` });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בהמרת ליד.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleMoveStatus(leadId: number, next: LeadStatus) {
    const existing = leads.find((l) => l.id === leadId);
    if (!existing || existing.status === next) return;
    setLeads((prev) => prev.map((l) => (l.id === leadId ? { ...l, status: next } : l)));
    try {
      await api.updateLead(leadId, { status: next });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בעדכון שלב.' });
      await load();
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

  const newCount = leads.filter((l) => l.status === 'new').length;
  const trialCount = leads.filter((l) => l.status === 'trial_offered' || l.status === 'trial_booked').length;
  const convertedCount = leads.filter((l) => l.status === 'converted').length;

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title="לידים ומשפך מכירות"
        description="מעקב חזותי (Kanban או טבלה) אחר פניות חדשות, אימוני ניסיון והמרה ללקוחות."
        icon={UserPlus}
        actions={
          <>
            <div className="flex items-center p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  viewMode === 'kanban' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Kanban</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  viewMode === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>טבלה</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => openCreate('new')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>ליד חדש</span>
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
        <KpiCard label="סה״כ לידים" value={leads.length} icon={UserPlus} tone="teal" />
        <KpiCard label="חדשים לטיפול" value={newCount} icon={Calendar} tone={newCount > 0 ? 'amber' : 'default'} />
        <KpiCard label="בתהליך ניסיון" value={trialCount} icon={ArrowRightLeft} />
        <KpiCard label="נסגרו / הפכו ללקוח" value={convertedCount} icon={UserPlus} tone="emerald" />
      </div>

      {/* Filters */}
      <div className="nl-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="חיפוש ליד לפי שם, טלפון או מקור..."
            className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700 focus:bg-white transition-colors"
          />
        </div>
        {viewMode === 'list' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', ...LEAD_STATUS_ORDER] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-obsidian text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                {st === 'all' ? 'הכול' : LEAD_STATUS_LABELS[st]}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <div className="nl-card">
          <SkeletonRows rows={5} />
        </div>
      ) : viewMode === 'kanban' ? (
        <div className="overflow-x-auto pb-2 -mx-1 px-1">
          <div className="grid grid-flow-col auto-cols-[268px] lg:auto-cols-[minmax(240px,1fr)] gap-3.5 min-w-max lg:min-w-0">
            {LEAD_STATUS_ORDER.map((colStatus) => {
              const colLeads = leads.filter((l) => l.status === colStatus);
              const isOver = dragOverCol === colStatus;
              return (
                <section
                  key={colStatus}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverCol(colStatus);
                  }}
                  onDragLeave={() => {
                    if (dragOverCol === colStatus) setDragOverCol(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverCol(null);
                    const idStr = e.dataTransfer.getData('text/plain');
                    const parsed = Number(idStr) || draggingId;
                    setDraggingId(null);
                    if (parsed) void handleMoveStatus(parsed, colStatus);
                  }}
                  className={`rounded-2xl border p-3 flex flex-col gap-2.5 min-h-[300px] transition-colors ${
                    isOver
                      ? 'bg-teal-50/70 border-teal-400'
                      : 'bg-slate-100/80 border-slate-200/80'
                  }`}
                >
                  <div className="flex items-center justify-between px-1 pb-1">
                    <h3 className="font-display text-xs font-bold text-slate-800">
                      {LEAD_STATUS_LABELS[colStatus]}
                    </h3>
                    <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                      {colLeads.length}
                    </span>
                  </div>

                  {colLeads.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center border border-dashed border-slate-300/80 rounded-xl p-4 text-center text-[11px] text-slate-400 gap-2">
                      <span>גרור לכאן ליד</span>
                      {colStatus === 'new' && (
                        <button
                          type="button"
                          onClick={() => openCreate('new')}
                          className="text-teal-700 font-semibold hover:underline"
                        >
                          + הוסף ליד
                        </button>
                      )}
                    </div>
                  ) : (
                    colLeads.map((l) => (
                      <article
                        key={l.id}
                        draggable
                        onDragStart={(e) => {
                          setDraggingId(l.id);
                          e.dataTransfer.setData('text/plain', String(l.id));
                        }}
                        onDragEnd={() => {
                          setDraggingId(null);
                          setDragOverCol(null);
                        }}
                        className="bg-white border border-slate-200/90 rounded-xl p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] cursor-grab active:cursor-grabbing hover:border-teal-300 transition-colors"
                      >
                        <div className="flex items-start gap-2.5">
                          <InitialsAvatar name={l.fullName} seed={l.phone} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-slate-900 truncate">{l.fullName}</p>
                            <p className="font-mono text-[11px] text-slate-500 tabular-nums" dir="ltr">
                              {l.phone}
                            </p>
                          </div>
                        </div>

                        {l.interestNote && (
                          <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                            {l.interestNote}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                          <span>{l.source || '—'}</span>
                          <span className="font-mono tabular-nums">
                            {l.followUpAt || formatDateTime(l.createdAt).split(',')[0]}
                          </span>
                        </div>

                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-1.5">
                          <select
                            aria-label="העבר שלב"
                            value={l.status}
                            onChange={(e) => void handleMoveStatus(l.id, e.target.value as LeadStatus)}
                            className="text-[11px] font-medium bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 focus:outline-none focus:border-teal-700 max-w-[125px]"
                          >
                            {LEAD_STATUS_ORDER.map((k) => (
                              <option key={k} value={k}>
                                {LEAD_STATUS_LABELS[k]}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {l.status !== 'converted' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleConvert(l)}
                                className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-lg"
                                title="המר ללקוח"
                              >
                                <ArrowRightLeft className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEdit(l)}
                              className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
                              title="ערוך"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(l)}
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                              title="מחק"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </article>
                    ))
                  )}
                </section>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="nl-card overflow-hidden">
          {leads.length === 0 ? (
            <EmptyState
              icon={UserPlus}
              title="אין לידים להצגה בסטטוס הנבחר"
              description="הוסף ליד חדש כדי לעקוב אחרי שלבי המכירה, אימוני ניסיון והמרה ללקוחות."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50/80 border-b border-slate-200/80 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">ליד</th>
                    <th className="px-4 py-3 font-semibold">טלפון</th>
                    <th className="px-4 py-3 font-semibold">מקור</th>
                    <th className="px-4 py-3 font-semibold">סטטוס</th>
                    <th className="px-4 py-3 font-semibold">אחראי</th>
                    <th className="px-4 py-3 font-semibold">מעקב הבא</th>
                    <th className="px-4 py-3 font-semibold">פעולות</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leads.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 min-w-[150px]">
                          <InitialsAvatar name={l.fullName} seed={l.phone} size="sm" />
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900">{l.fullName}</p>
                            {l.interestNote && (
                              <p className="text-xs text-slate-500 truncate max-w-xs">{l.interestNote}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap" dir="ltr">
                        {l.phone}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{l.source}</td>
                      <td className="px-4 py-3">
                        <select
                          value={l.status}
                          onChange={(e) => void handleMoveStatus(l.id, e.target.value as LeadStatus)}
                          className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${LEAD_STATUS_COLORS[l.status]}`}
                        >
                          {LEAD_STATUS_ORDER.map((k) => (
                            <option key={k} value={k}>
                              {LEAD_STATUS_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{l.assignedTo || '—'}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {l.followUpAt ? l.followUpAt : formatDateTime(l.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          {l.status !== 'converted' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConvert(l)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
                              title="המר ללקוח"
                            >
                              <ArrowRightLeft className="w-3 h-3" />
                              <span>המר</span>
                            </button>
                          )}
                          <button type="button" onClick={() => openEdit(l)} className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg" title="ערוך">
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button type="button" onClick={() => setConfirmDelete(l)} className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg" title="מחק">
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

      {showForm && (
        <Modal
          title={editing ? 'עריכת ליד' : 'הוספת ליד חדש'}
          onClose={() => setShowForm(false)}
          onSubmit={handleSubmit}
          footer={
            <>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl"
              >
                ביטול
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl disabled:opacity-50"
              >
                שמור ליד
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">שם מלא *</label>
              <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">טלפון *</label>
              <input required dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">מקור פנייה</label>
              <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="WhatsApp / Instagram / המלצה" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">סטטוס</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as LeadStatus)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-teal-700">
                {LEAD_STATUS_ORDER.map((k) => (
                  <option key={k} value={k}>{LEAD_STATUS_LABELS[k]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">אחראי טיפול</label>
              <input value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} placeholder="שם המאמן/הנציג" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">תאריך מעקב</label>
              <input type="date" value={followUpAt} onChange={(e) => setFollowUpAt(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">הערות / תחום עניין</label>
            <textarea rows={3} value={interestNote} onChange={(e) => setInterestNote(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-teal-700" />
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <ConfirmModal
          title="מחיקת ליד"
          description={`האם למחוק את הליד ${confirmDelete.fullName}?`}
          confirmLabel="מחק ליד"
          confirmTone="danger"
          busy={busy}
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => void handleDelete()}
        />
      )}
    </div>
  );
}
