import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckSquare, LayoutGrid, List, MessageSquarePlus, Pencil, Plus, Trash2 } from 'lucide-react';
import type { TaskPriority, TaskRecord, TaskStatus } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { Modal } from './Modal.tsx';
import { EmptyState, InlineBanner, PageHeader, SkeletonRows } from './ui.tsx';

const STATUS_LABELS: Record<TaskStatus, string> = {
  open: 'פתוח',
  in_progress: 'בטיפול',
  completed: 'הושלם',
};

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'נמוכה',
  medium: 'בינונית',
  high: 'גבוהה',
  urgent: 'דחוף',
};

const PRIORITY_CLASSES: Record<TaskPriority, string> = {
  low: 'text-slate-300 bg-white/[0.06] border-white/10',
  medium: 'text-teal-300 bg-teal-500/15 border-teal-400/25',
  high: 'text-amber-300 bg-amber-500/15 border-amber-400/25',
  urgent: 'text-red-300 bg-red-500/15 border-red-400/25',
};

export function TasksView() {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [summary, setSummary] = useState({ total: 0, open: 0, inProgress: 0, completed: 0, overdue: 0, dueSoon: 0 });
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'all'>('all');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<TaskRecord | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignee, setAssignee] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>('open');

  const [notesTask, setNotesTask] = useState<TaskRecord | null>(null);
  const [noteAuthor, setNoteAuthor] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<TaskRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listTasks({
        status: statusFilter,
        assignee: assigneeFilter,
        dueDate: dateFilter,
      });
      setTasks(res.tasks);
      setSummary(res.summary);
      if (notesTask) {
        const refreshed = res.tasks.find((t) => t.id === notesTask.id) ?? null;
        setNotesTask(refreshed);
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת משימות.' });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, assigneeFilter, dateFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setTitle('');
    setDescription('');
    setAssignee('');
    setDueDate('');
    setPriority('medium');
    setStatus('open');
    setShowForm(true);
  }

  function openEdit(t: TaskRecord) {
    setEditing(t);
    setTitle(t.title);
    setDescription(t.description);
    setAssignee(t.assignee);
    setDueDate(t.dueDate ?? '');
    setPriority(t.priority);
    setStatus(t.status);
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      if (editing) {
        await api.updateTask(editing.id, { title, description, assignee, dueDate: dueDate || null, priority, status });
        setFeedback({ type: 'success', text: 'המשימה עודכנה.' });
      } else {
        await api.createTask({ title, description, assignee, dueDate: dueDate || null, priority, status });
        setFeedback({ type: 'success', text: 'המשימה נוצרה.' });
      }
      setShowForm(false);
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשמירת משימה.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickStatus(t: TaskRecord, next: TaskStatus) {
    try {
      await api.updateTask(t.id, { status: next });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בעדכון סטטוס.' });
    }
  }

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!notesTask || !noteContent.trim()) return;
    setBusy(true);
    try {
      await api.addTaskNote(notesTask.id, noteAuthor || 'צוות הסטודיו', noteContent.trim());
      setNoteContent('');
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בהוספת הערה.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      await api.deleteTask(confirmDelete.id);
      setConfirmDelete(null);
      setFeedback({ type: 'success', text: 'המשימה נמחקה.' });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה במחיקת משימה.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title="משימות וניהול צוות"
        description="הקצאת משימות, עדיפויות, זיהוי איחורים ומעקב הערות פנימיות."
        icon={CheckSquare}
        actions={
          <>
            <div className="flex p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`px-2.5 py-1.5 text-xs rounded-lg transition-colors ${viewMode === 'list' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'}`}
                title="רשימה"
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={`px-2.5 py-1.5 text-xs rounded-lg transition-colors ${viewMode === 'board' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'}`}
                title="לוח סטטוסים"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>משימה חדשה</span>
            </button>
          </>
        }
      />

      {(summary.overdue > 0 || summary.dueSoon > 0) && (
        <div className="bg-amber-500/10 border border-amber-400/25 rounded-xl px-4 py-3 text-sm text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>
            התראה: {summary.overdue > 0 ? `${summary.overdue} משימות באיחור` : ''}
            {summary.overdue > 0 && summary.dueSoon > 0 ? ' · ' : ''}
            {summary.dueSoon > 0 ? `${summary.dueSoon} משימות קרובות ליעד (עד יומיים)` : ''}
          </span>
        </div>
      )}

      {feedback && (
        <InlineBanner type={feedback.type} text={feedback.text} onDismiss={() => setFeedback(null)} />
      )}

      <div className="nl-card p-4 flex flex-wrap items-center gap-3">
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as TaskStatus | 'all')} className="nl-input px-3 py-2 text-sm">
          <option value="all">כל הסטטוסים</option>
          {(Object.keys(STATUS_LABELS) as TaskStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
        </select>
        <input value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)} placeholder="סנן לפי אחראי..." className="nl-input px-3 py-2 text-sm" />
        <input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} className="nl-input px-3 py-2 text-sm" />
        {dateFilter && (
          <button type="button" onClick={() => setDateFilter('')} className="text-xs text-sky-400 hover:underline cursor-pointer">נקה תאריך</button>
        )}
      </div>

      {loading ? (
        <div className="nl-card">
          <SkeletonRows rows={5} />
        </div>
      ) : tasks.length === 0 ? (
        <div className="nl-card">
          <EmptyState
            icon={CheckSquare}
            title="אין משימות פתוחות בהתאם למסננים"
            description="צור משימה חדשה לתיאום חזרות ללידים, ציוד או שיווק."
          />
        </div>
      ) : viewMode === 'board' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(['open', 'in_progress', 'completed'] as TaskStatus[]).map((col) => {
            const colTasks = tasks.filter((t) => t.status === col);
            return (
              <div key={col} className="bg-white/[0.02] border border-white/[0.08] rounded-xl p-3 space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-sm font-bold text-slate-100">{STATUS_LABELS[col]}</h3>
                  <span className="text-xs font-mono text-slate-400 tabular-nums">{colTasks.length}</span>
                </div>
                {colTasks.map((t) => (
                  <div key={t.id} className="nl-card p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-100">{t.title}</p>
                      <span className={`text-[11px] px-1.5 py-0.5 border rounded shrink-0 ${PRIORITY_CLASSES[t.priority]}`}>{PRIORITY_LABELS[t.priority]}</span>
                    </div>
                    {t.description && <p className="text-xs text-slate-400 line-clamp-2">{t.description}</p>}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span>{t.assignee || 'ללא אחראי'}</span>
                      <span className={t.isOverdue ? 'text-red-400 font-semibold' : ''}>{t.dueDate || 'ללא יעד'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                      <select value={t.status} onChange={(e) => void handleQuickStatus(t, e.target.value as TaskStatus)} className="nl-input text-[11px] px-1.5 py-1">
                        {(Object.keys(STATUS_LABELS) as TaskStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
                      </select>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => setNotesTask(t)} className="p-1 text-teal-400 hover:bg-teal-500/15 rounded cursor-pointer" title="הערות"><MessageSquarePlus className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={() => openEdit(t)} className="p-1 text-slate-300 hover:bg-white/[0.08] rounded cursor-pointer" title="ערוך"><Pencil className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={() => setConfirmDelete(t)} className="p-1 text-red-400 hover:bg-red-500/15 rounded cursor-pointer" title="מחק"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="nl-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/[0.03] border-b border-white/[0.08] text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">משימה</th>
                  <th className="px-4 py-3 font-semibold">אחראי</th>
                  <th className="px-4 py-3 font-semibold">יעד</th>
                  <th className="px-4 py-3 font-semibold">עדיפות</th>
                  <th className="px-4 py-3 font-semibold">סטטוס</th>
                  <th className="px-4 py-3 font-semibold">פעולות</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {tasks.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.03]">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-100">{t.title}</p>
                      {t.description && <p className="text-xs text-slate-400 truncate max-w-sm">{t.description}</p>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-300">{t.assignee || '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">
                      <span className={t.isOverdue ? 'text-red-400 font-semibold' : t.isDueSoon ? 'text-amber-400 font-semibold' : 'text-slate-400'}>
                        {t.dueDate || '—'}{t.isOverdue ? ' (באיחור)' : ''}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-block text-xs px-2 py-0.5 rounded border ${PRIORITY_CLASSES[t.priority]}`}>{PRIORITY_LABELS[t.priority]}</span>
                    </td>
                    <td className="px-4 py-3">
                      <select value={t.status} onChange={(e) => void handleQuickStatus(t, e.target.value as TaskStatus)} className="nl-input text-xs px-2 py-1">
                        {(Object.keys(STATUS_LABELS) as TaskStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => setNotesTask(t)} className="p-1.5 text-teal-400 hover:bg-teal-500/15 rounded cursor-pointer" title="הערות ועדכונים"><MessageSquarePlus className="w-4 h-4" /></button>
                        <button type="button" onClick={() => openEdit(t)} className="p-1.5 text-slate-300 hover:bg-white/[0.08] rounded cursor-pointer" title="ערוך"><Pencil className="w-4 h-4" /></button>
                        <button type="button" onClick={() => setConfirmDelete(t)} className="p-1.5 text-red-400 hover:bg-red-500/15 rounded cursor-pointer" title="מחק"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showForm && (
        <Modal
          title={editing ? 'עריכת משימה' : 'משימה חדשה'}
          onClose={() => setShowForm(false)}
          onSubmit={handleSubmit}
          footer={
            <>
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg cursor-pointer">ביטול</button>
              <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-lg cursor-pointer disabled:opacity-50">שמור משימה</button>
            </>
          }
        >
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">כותרת *</label>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">תיאור</label>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">אחראי</label>
              <input value={assignee} onChange={(e) => setAssignee(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">תאריך יעד</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">עדיפות</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)} className="nl-input w-full px-3 py-2 text-sm">
                {(Object.keys(PRIORITY_LABELS) as TaskPriority[]).map((k) => <option key={k} value={k}>{PRIORITY_LABELS[k]}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">סטטוס</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)} className="nl-input w-full px-3 py-2 text-sm">
                {(Object.keys(STATUS_LABELS) as TaskStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
              </select>
            </div>
          </div>
        </Modal>
      )}

      {notesTask && (
        <Modal
          title={`הערות למשימה: ${notesTask.title}`}
          onClose={() => setNotesTask(null)}
        >
          <div className="space-y-2">
            {notesTask.notes.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">אין עדיין עדכונים או הערות למשימה זו.</p>
            ) : (
              notesTask.notes.map((n) => (
                <div key={n.id} className="bg-white/[0.03] border border-white/[0.08] rounded-lg p-3 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                    <span className="font-semibold text-slate-200 break-words">{n.author}</span>
                    <span className="font-mono tabular-nums">{formatDateTime(n.createdAt)}</span>
                  </div>
                  <p className="text-slate-200 whitespace-pre-wrap break-words">{n.content}</p>
                </div>
              ))
            )}
          </div>
          <form onSubmit={handleAddNote} className="space-y-2 pt-3 border-t border-white/[0.08]">
            <input value={noteAuthor} onChange={(e) => setNoteAuthor(e.target.value)} placeholder="שם הכותב (אופציונלי)" className="nl-input w-full px-3 py-1.5 text-xs" />
            <textarea required rows={2} value={noteContent} onChange={(e) => setNoteContent(e.target.value)} placeholder="הוסף עדכון או הערה..." className="nl-input w-full px-3 py-2 text-sm" />
            <div className="flex justify-end">
              <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-lg cursor-pointer disabled:opacity-50">הוסף הערה</button>
            </div>
          </form>
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title="מחיקת משימה"
          size="sm"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmDelete(null)} className="px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg cursor-pointer">ביטול</button>
              <button type="button" disabled={busy} onClick={handleDelete} className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 rounded-lg cursor-pointer disabled:opacity-50">מחק</button>
            </>
          }
        >
          <p className="text-sm text-slate-300 break-words">למחוק את המשימה <strong className="text-white">{confirmDelete.title}</strong>?</p>
        </Modal>
      )}
    </div>
  );
}
