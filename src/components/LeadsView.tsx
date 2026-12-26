import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  Download,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { LeadPipelineStage, LeadRecord } from '../../shared/types.ts';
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

const PIPELINE_ORDER: LeadPipelineStage[] = [
  'new',
  'in_conversation',
  'interested',
  'awaiting_reply',
  'trial',
  'awaiting_decision',
  'joined',
  'not_interested',
];

const PIPELINE_LABELS: Record<LeadPipelineStage, string> = {
  new: 'חדש',
  in_conversation: 'בשיחה',
  interested: 'מתעניין',
  awaiting_reply: 'ממתין למענה',
  trial: 'אימון ניסיון',
  awaiting_decision: 'ממתין להחלטה',
  joined: 'הצטרף',
  not_interested: 'לא מעוניין',
};

function getLeadStage(l: LeadRecord): LeadPipelineStage {
  if (l.pipelineStage && PIPELINE_ORDER.includes(l.pipelineStage)) {
    return l.pipelineStage;
  }
  switch (l.status) {
    case 'contacted':
      return 'in_conversation';
    case 'trial_offered':
    case 'trial_booked':
      return 'trial';
    case 'converted':
      return 'joined';
    case 'lost':
      return 'not_interested';
    default:
      return 'new';
  }
}

export function LeadsView() {
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>(() => {
    try {
      return localStorage.getItem('nl_leads_view') === 'list' ? 'list' : 'kanban';
    } catch {
      return 'kanban';
    }
  });
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<LeadPipelineStage | 'all' | 'stale'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name'>('newest');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<LeadPipelineStage | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<LeadRecord | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [source, setSource] = useState('WhatsApp');
  const [pipelineStage, setPipelineStage] = useState<LeadPipelineStage>('new');
  const [assignedTo, setAssignedTo] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const [interestNote, setInterestNote] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<LeadRecord | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('nl_leads_view', viewMode);
    } catch {
      // ignore storage errors
    }
  }, [viewMode]);

  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const res = await api.listLeads({ search });
      if (seq !== loadSeqRef.current) return;
      setLeads(res.leads);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת לידים.' });
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate(defaultStage: LeadPipelineStage = 'new') {
    setEditing(null);
    setFullName('');
    setPhone('');
    setSource('WhatsApp');
    setPipelineStage(defaultStage);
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
    setPipelineStage(getLeadStage(l));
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
          pipelineStage,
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
          pipelineStage,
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

  async function handleMoveStage(leadId: number, next: LeadPipelineStage) {
    const existing = leads.find((l) => l.id === leadId);
    if (!existing || getLeadStage(existing) === next) return;
    setLeads((prev) => prev.map((l) => (l.id === leadId ? { ...l, pipelineStage: next } : l)));
    try {
      await api.updateLead(leadId, { pipelineStage: next });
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

  async function handleExport(format: 'csv' | 'json') {
    try {
      await api.exportData('leads', format);
      setFeedback({ type: 'success', text: `קובץ ${format.toUpperCase()} יוצא בהצלחה.` });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בייצוא.' });
    }
  }

  const visibleLeads = leads
    .filter((l) => {
      if (stageFilter === 'all') return true;
      if (stageFilter === 'stale') return Boolean(l.stale);
      return getLeadStage(l) === stageFilter;
    })
    .slice()
    .sort((a, b) => {
      if (sortBy === 'name') return a.fullName.localeCompare(b.fullName, 'he');
      if (sortBy === 'oldest') return a.updatedAt.localeCompare(b.updatedAt);
      return b.updatedAt.localeCompare(a.updatedAt);
    });

  const newCount = leads.filter((l) => getLeadStage(l) === 'new').length;
  const staleCount = leads.filter((l) => Boolean(l.stale)).length;
  const trialCount = leads.filter((l) => getLeadStage(l) === 'trial').length;
  const joinedCount = leads.filter((l) => getLeadStage(l) === 'joined').length;

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title="לידים ומשפך מכירות (8 שלבים)"
        description="ניהול CRM מתקדם עם מניעת כפילויות טלפון, זיהוי לידים ללא מענה (48+ שעות) וייצוא מורשה."
        icon={UserPlus}
        actions={
          <>
            <button
              type="button"
              onClick={() => void handleExport('csv')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-white/[0.08] rounded-xl"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExport('json')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-white/[0.08] rounded-xl"
            >
              <Download className="w-3.5 h-3.5" />
              <span>JSON</span>
            </button>
            <div className="flex items-center p-1 bg-[#080d17] border border-white/[0.08] rounded-xl">
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  viewMode === 'kanban' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Kanban</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  viewMode === 'list' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>טבלה</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => openCreate('new')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors"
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
        <KpiCard label="סה״כ לידים" value={leads.length} icon={UserPlus} tone="blue" />
        <KpiCard label="חדשים / דורשי טיפול" value={newCount} sublabel={`${staleCount} מעל 48 ש׳ ללא עדכון`} icon={AlertTriangle} tone={staleCount > 0 ? 'amber' : 'default'} onClick={() => setStageFilter(stageFilter === 'stale' ? 'all' : 'stale')} />
        <KpiCard label="אימון ניסיון" value={trialCount} icon={Calendar} tone="violet" />
        <KpiCard label="הצטרפו / הפכו ללקוח" value={joinedCount} icon={ArrowRightLeft} tone="emerald" />
      </div>

      {/* Filters */}
      <div className="nl-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="חיפוש ליד לפי שם, טלפון או מקור..."
            className="nl-input w-full pr-9 pl-3 py-2 text-sm"
          />
        </div>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'newest' | 'oldest' | 'name')}
          className="nl-input px-3 py-2 text-xs"
          aria-label="מיון לידים"
        >
          <option value="newest">חדשים / עודכנו לאחרונה</option>
          <option value="oldest">ממתינים הכי הרבה זמן</option>
          <option value="name">שם (א-ת)</option>
        </select>
        {viewMode === 'list' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'stale', ...PIPELINE_ORDER] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStageFilter(st)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  stageFilter === st
                    ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                    : 'bg-slate-800/80 text-slate-400 hover:text-white'
                }`}
              >
                {st === 'all' ? 'הכול' : st === 'stale' ? `ממתינים 48+ ש׳ (${staleCount})` : PIPELINE_LABELS[st]}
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
          <div className="grid grid-flow-col auto-cols-[256px] gap-3.5 min-w-max">
            {PIPELINE_ORDER.map((colStage) => {
              const colLeads = visibleLeads.filter((l) => getLeadStage(l) === colStage);
              const isOver = dragOverCol === colStage;
              return (
                <section
                  key={colStage}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverCol(colStage);
                  }}
                  onDragLeave={() => {
                    if (dragOverCol === colStage) setDragOverCol(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverCol(null);
                    const idStr = e.dataTransfer.getData('text/plain');
                    const parsed = Number(idStr) || draggingId;
                    setDraggingId(null);
                    if (parsed) void handleMoveStage(parsed, colStage);
                  }}
                  className={`rounded-2xl border p-3 flex flex-col gap-2.5 min-h-[300px] transition-colors ${
                    isOver
                      ? 'bg-sky-500/10 border-sky-400/50'
                      : 'bg-[#080d17] border-white/[0.08]'
                  }`}
                >
                  <div className="flex items-center justify-between px-1 pb-1">
                    <h3 className="font-display text-xs font-bold text-slate-200">
                      {PIPELINE_LABELS[colStage]}
                    </h3>
                    <span className="font-mono text-[11px] font-semibold text-slate-400 tabular-nums">
                      {colLeads.length}
                    </span>
                  </div>

                  {colLeads.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center border border-dashed border-white/[0.1] rounded-xl p-4 text-center text-[11px] text-slate-500 gap-2">
                      <span>גרור לכאן ליד</span>
                      {colStage === 'new' && (
                        <button
                          type="button"
                          onClick={() => openCreate('new')}
                          className="text-sky-300 font-semibold hover:underline"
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
                        className="bg-[#0c1322] border border-white/[0.08] rounded-xl p-3.5 space-y-2.5 cursor-grab active:cursor-grabbing hover:border-sky-400/40 transition-colors"
                      >
                        <div className="flex items-start gap-2.5">
                          <InitialsAvatar name={l.fullName} seed={l.phone} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-slate-100 truncate">{l.fullName}</p>
                            <p className="font-mono text-[11px] text-slate-400 tabular-nums" dir="ltr">
                              {l.phone}
                            </p>
                          </div>
                        </div>

                        {l.stale && (
                          <p className="text-[11px] font-semibold text-amber-300">
                            ללא עדכון {l.hoursSinceUpdate ?? 48}+ שעות
                          </p>
                        )}

                        {l.interestNote && (
                          <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                            {l.interestNote}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                          <span>{l.source || '—'}</span>
                          <span className="font-mono tabular-nums">
                            {l.followUpAt || formatDateTime(l.createdAt).split(',')[0]}
                          </span>
                        </div>

                        <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-1.5">
                          <select
                            aria-label="העבר שלב"
                            value={getLeadStage(l)}
                            onChange={(e) => void handleMoveStage(l.id, e.target.value as LeadPipelineStage)}
                            className="nl-input text-[11px] px-2 py-1 max-w-[125px]"
                          >
                            {PIPELINE_ORDER.map((k) => (
                              <option key={k} value={k}>
                                {PIPELINE_LABELS[k]}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {getLeadStage(l) !== 'joined' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleConvert(l)}
                                className="p-1.5 text-emerald-300 hover:bg-emerald-500/15 rounded-lg"
                                title="המר ללקוח"
                              >
                                <ArrowRightLeft className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEdit(l)}
                              className="p-1.5 text-slate-400 hover:text-white hover:bg-white/[0.08] rounded-lg"
                              title="ערוך"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(l)}
                              className="p-1.5 text-rose-300 hover:bg-rose-500/15 rounded-lg"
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
          {visibleLeads.length === 0 ? (
            <EmptyState
              icon={UserPlus}
              title="אין לידים להצגה בסטטוס הנבחר"
              description="הוסף ליד חדש כדי לעקוב אחרי שלבי המכירה, אימוני ניסיון והמרה ללקוחות."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-[#080d17] border-b border-white/[0.08] text-xs text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-semibold">ליד</th>
                    <th className="px-4 py-3 font-semibold">טלפון</th>
                    <th className="px-4 py-3 font-semibold">מקור</th>
                    <th className="px-4 py-3 font-semibold">שלב במשפך</th>
                    <th className="px-4 py-3 font-semibold">אחראי</th>
                    <th className="px-4 py-3 font-semibold">עודכן</th>
                    <th className="px-4 py-3 font-semibold">פעולות</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {visibleLeads.map((l) => (
                    <tr key={l.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 min-w-[150px]">
                          <InitialsAvatar name={l.fullName} seed={l.phone} size="sm" />
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-100">{l.fullName}</p>
                            {l.stale && (
                              <p className="text-[11px] text-amber-300 font-medium">
                                ממתין {l.hoursSinceUpdate ?? 48}+ שעות
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap" dir="ltr">
                        {l.phone}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">{l.source}</td>
                      <td className="px-4 py-3">
                        <select
                          value={getLeadStage(l)}
                          onChange={(e) => void handleMoveStage(l.id, e.target.value as LeadPipelineStage)}
                          className="nl-input text-xs font-medium px-2.5 py-1"
                        >
                          {PIPELINE_ORDER.map((k) => (
                            <option key={k} value={k}>
                              {PIPELINE_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">{l.assignedTo || '—'}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {l.followUpAt ? l.followUpAt : formatDateTime(l.updatedAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          {getLeadStage(l) !== 'joined' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConvert(l)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 rounded-lg"
                            >
                              <ArrowRightLeft className="w-3 h-3" />
                              <span>המר</span>
                            </button>
                          )}
                          <button type="button" onClick={() => openEdit(l)} className="p-1.5 text-slate-400 hover:text-white hover:bg-white/[0.08] rounded-lg" title="ערוך">
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button type="button" onClick={() => setConfirmDelete(l)} className="p-1.5 text-rose-300 hover:bg-rose-500/15 rounded-lg" title="מחק">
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
                className="px-4 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-white/[0.08] rounded-xl"
              >
                ביטול
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-xl disabled:opacity-50"
              >
                שמור ליד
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
              <input required dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} className="nl-input w-full px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">מקור פנייה</label>
              <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="WhatsApp / Instagram / המלצה" className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">שלב במשפך</label>
              <select value={pipelineStage} onChange={(e) => setPipelineStage(e.target.value as LeadPipelineStage)} className="nl-input w-full px-3 py-2 text-sm">
                {PIPELINE_ORDER.map((k) => (
                  <option key={k} value={k}>{PIPELINE_LABELS[k]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">אחראי טיפול</label>
              <input value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} placeholder="שם המאמן/הנציג" className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">תאריך מעקב</label>
              <input type="date" value={followUpAt} onChange={(e) => setFollowUpAt(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">הערות / תחום עניין</label>
            <textarea rows={3} value={interestNote} onChange={(e) => setInterestNote(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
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
