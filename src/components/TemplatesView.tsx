import { useCallback, useEffect, useState } from 'react';
import { Copy, FileText, History, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import type {
  ConversationSummary,
  MessageTemplateRecord,
  TemplateCategory,
  TemplateSendLogRecord,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { Modal } from './Modal.tsx';
import { EmptyState, InlineBanner, PageHeader, SkeletonRows } from './ui.tsx';

interface TemplatesViewProps {
  conversations: ConversationSummary[];
  waConnected: boolean;
}

const CATEGORY_LABELS: Record<TemplateCategory, string> = {
  initial_inquiry: 'פנייה ראשונית',
  trial_workout: 'אימון ניסיון',
  pricing: 'מחירון',
  schedule: 'מערכת שעות',
  location: 'כתובת וניווט',
  class_reminder: 'תזכורת לאימון',
  lead_followup: 'מעקב ליד',
  post_trial_thanks: 'תודה אחרי ניסיון',
  welcome_member: 'ברוכים הבאים',
  class_change: 'שינוי / ביטול אימון',
};

const VARIABLES = ['name', 'date', 'time', 'className', 'link'] as const;

export function TemplatesView({ conversations, waConnected }: TemplatesViewProps) {
  const [templates, setTemplates] = useState<MessageTemplateRecord[]>([]);
  const [history, setHistory] = useState<TemplateSendLogRecord[]>([]);
  const [activeTab, setActiveTab] = useState<'templates' | 'history'>('templates');
  const [categoryFilter, setCategoryFilter] = useState<TemplateCategory | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<MessageTemplateRecord | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<TemplateCategory>('initial_inquiry');
  const [content, setContent] = useState('');

  const [sendTarget, setSendTarget] = useState<MessageTemplateRecord | null>(null);
  const [conversationId, setConversationId] = useState('');
  const [vars, setVars] = useState<Record<string, string>>({ name: '', date: '', time: '', className: '', link: '' });
  const [autoFilledName, setAutoFilledName] = useState('');
  const [sendRequestKey, setSendRequestKey] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<MessageTemplateRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [tRes, hRes] = await Promise.all([
        api.listTemplates(categoryFilter),
        api.listTemplateHistory(100),
      ]);
      setTemplates(tRes.templates);
      setHistory(hRes.history);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת תבניות.' });
    } finally {
      setLoading(false);
    }
  }, [categoryFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setName('');
    setCategory('initial_inquiry');
    setContent('');
    setShowForm(true);
  }

  function openEdit(t: MessageTemplateRecord) {
    setEditing(t);
    setName(t.name);
    setCategory(t.category);
    setContent(t.content);
    setShowForm(true);
  }

  function openSendModal(t: MessageTemplateRecord) {
    setSendTarget(t);
    const firstConv = conversations[0];
    const initialName = firstConv?.contactName ?? '';
    setConversationId(firstConv?.id ?? '');
    setAutoFilledName(initialName);
    setVars({ name: initialName, date: '', time: '', className: '', link: '' });
    setSendRequestKey(`tmpl_${t.id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      if (editing) {
        await api.updateTemplate(editing.id, { name, category, content });
        setFeedback({ type: 'success', text: 'התבנית עודכנה.' });
      } else {
        await api.createTemplate({ name, category, content });
        setFeedback({ type: 'success', text: 'התבנית נוצרה.' });
      }
      setShowForm(false);
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשמירת תבנית.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDuplicate(t: MessageTemplateRecord) {
    setBusy(true);
    try {
      await api.duplicateTemplate(t.id);
      setFeedback({ type: 'success', text: `נוצר עותק של "${t.name}".` });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשכפול.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback({ type: 'success', text: 'תוכן התבנית הועתק ללוח.' });
    } catch {
      setFeedback({ type: 'error', text: 'לא ניתן להעתיק ללוח בדפדפן זה.' });
    }
  }

  async function handleSendConfirmed(e: React.FormEvent) {
    e.preventDefault();
    if (!sendTarget || !conversationId) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.sendTemplate(sendTarget.id, {
        conversationId,
        variables: vars,
        requestKey: sendRequestKey,
      });
      setSendTarget(null);
      setFeedback({
        type: 'success',
        text: res.duplicate ? 'זוהתה בקשה כפולה — ההודעה כבר נשלחה ולא נשלחה שוב.' : 'התבנית נשלחה דרך WhatsApp ותועדה בהיסטוריה.',
      });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שליחת התבנית נכשלה.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      await api.deleteTemplate(confirmDelete.id);
      setConfirmDelete(null);
      setFeedback({ type: 'success', text: 'התבנית נמחקה.' });
      await load();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה במחיקה.' });
    } finally {
      setBusy(false);
    }
  }

  const previewText = sendTarget
    ? sendTarget.content.replace(/\{(name|date|time|className|link)\}/g, (full, k: string) =>
        vars[k]?.trim() ? vars[k].trim() : full
      )
    : '';

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title="תבניות הודעות ויומן שליחות"
        description="תומך במשתנים דינמיים ({name}, {date}, {time}, {className}, {link}) ומניעת שליחה כפולה."
        icon={FileText}
        actions={
          <>
            <div className="flex p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl">
              <button
                type="button"
                onClick={() => setActiveTab('templates')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${activeTab === 'templates' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'}`}
              >
                תבניות ({templates.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${activeTab === 'history' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <History className="w-3.5 h-3.5" />
                <span>היסטוריה ({history.length})</span>
              </button>
            </div>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>תבנית חדשה</span>
            </button>
          </>
        }
      />

      {feedback && (
        <InlineBanner type={feedback.type} text={feedback.text} onDismiss={() => setFeedback(null)} />
      )}

      {activeTab === 'templates' ? (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${categoryFilter === 'all' ? 'bg-sky-500/20 text-sky-300 border-sky-400/30' : 'bg-white/[0.04] text-slate-300 border-white/[0.06] hover:bg-white/[0.08]'}`}
            >
              הכול
            </button>
            {(Object.keys(CATEGORY_LABELS) as TemplateCategory[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setCategoryFilter(k)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${categoryFilter === k ? 'bg-sky-500/20 text-sky-300 border-sky-400/30' : 'bg-white/[0.04] text-slate-300 border-white/[0.06] hover:bg-white/[0.08]'}`}
              >
                {CATEGORY_LABELS[k]}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="nl-card">
              <SkeletonRows rows={5} />
            </div>
          ) : templates.length === 0 ? (
            <div className="nl-card">
              <EmptyState icon={FileText} title="אין תבניות בקטגוריה זו" description="ניתן ליצור תבנית חדשה עם משתנים דינמיים." />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {templates.map((t) => (
                <div key={t.id} className="nl-card p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-display text-sm font-bold text-slate-100">{t.name}</h3>
                        <p className="text-xs text-teal-400">{CATEGORY_LABELS[t.category]}</p>
                      </div>
                      {t.variables.length > 0 && (
                        <span className="text-[11px] font-mono text-slate-400" dir="ltr">
                          {t.variables.map((v) => `{${v}}`).join(' ')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-300 whitespace-pre-wrap bg-white/[0.03] border border-white/[0.08] rounded-lg p-3 leading-relaxed">
                      {t.content}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openSendModal(t)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#060a12] bg-teal-400 hover:bg-teal-300 rounded-lg cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>שלח ב-WhatsApp</span>
                    </button>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => void handleCopy(t.content)} className="p-1.5 text-slate-300 hover:bg-white/[0.08] rounded cursor-pointer" title="העתק"><Copy className="w-4 h-4" /></button>
                      <button type="button" onClick={() => void handleDuplicate(t)} className="px-2 py-1 text-[11px] text-slate-300 hover:bg-white/[0.08] rounded cursor-pointer">שכפל</button>
                      <button type="button" onClick={() => openEdit(t)} className="p-1.5 text-slate-300 hover:bg-white/[0.08] rounded cursor-pointer" title="ערוך"><Pencil className="w-4 h-4" /></button>
                      <button type="button" onClick={() => setConfirmDelete(t)} className="p-1.5 text-red-400 hover:bg-red-500/15 rounded cursor-pointer" title="מחק"><Trash2 className="w-4 h-4" /></button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="nl-card overflow-hidden">
          {history.length === 0 ? (
            <EmptyState icon={History} title="טרם נשלחו הודעות מתוך התבניות" description="כל שליחה מתבנית תתועד כאן כולל אישור או שגיאה." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-white/[0.03] border-b border-white/[0.08] text-xs text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-semibold">מועד</th>
                    <th className="px-4 py-3 font-semibold">תבנית</th>
                    <th className="px-4 py-3 font-semibold">יעד</th>
                    <th className="px-4 py-3 font-semibold">סטטוס</th>
                    <th className="px-4 py-3 font-semibold">תוכן שנשלח</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {history.map((h) => (
                    <tr key={h.id} className="hover:bg-white/[0.03]">
                      <td className="px-4 py-3 font-mono text-xs text-slate-400 tabular-nums">{formatDateTime(h.sentAt)}</td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-100">{h.templateName || '—'}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-300 tabular-nums" dir="ltr">{h.targetPhone}</td>
                      <td className="px-4 py-3 text-xs">
                        <span className={h.status === 'sent' ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                          {h.status === 'sent' ? 'נשלח' : 'נכשל'}
                        </span>
                        {h.errorMessage && <p className="text-[11px] text-red-400">{h.errorMessage}</p>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400 max-w-md truncate">{h.renderedContent}</td>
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
          title={editing ? 'עריכת תבנית' : 'תבנית חדשה'}
          onClose={() => setShowForm(false)}
          onSubmit={handleSave}
          footer={
            <>
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg cursor-pointer">ביטול</button>
              <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-lg cursor-pointer disabled:opacity-50">שמור תבנית</button>
            </>
          }
        >
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">שם התבנית *</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">קטגוריה</label>
            <select value={category} onChange={(e) => setCategory(e.target.value as TemplateCategory)} className="nl-input w-full px-3 py-2 text-sm">
              {(Object.keys(CATEGORY_LABELS) as TemplateCategory[]).map((k) => <option key={k} value={k}>{CATEGORY_LABELS[k]}</option>)}
            </select>
          </div>
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="text-xs font-medium text-slate-300">תוכן *</label>
              <div className="flex flex-wrap gap-1">
                {VARIABLES.map((v) => (
                  <button key={v} type="button" onClick={() => setContent((prev) => `${prev}{${v}}`)} className="px-1.5 py-0.5 text-[11px] font-mono text-sky-300 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/20 rounded cursor-pointer" dir="ltr">
                    {`{${v}}`}
                  </button>
                ))}
              </div>
            </div>
            <textarea required rows={5} value={content} onChange={(e) => setContent(e.target.value)} className="nl-input w-full px-3 py-2 text-sm" />
          </div>
        </Modal>
      )}

      {sendTarget && (
        <Modal
          title={`שליחת תבנית: ${sendTarget.name}`}
          onClose={() => setSendTarget(null)}
          onSubmit={handleSendConfirmed}
          footer={
            <>
              <button type="button" onClick={() => setSendTarget(null)} className="px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg cursor-pointer">ביטול</button>
              <button type="submit" disabled={busy || !conversationId} className="px-4 py-2 text-xs font-semibold text-[#060a12] bg-teal-400 hover:bg-teal-300 rounded-lg cursor-pointer disabled:opacity-50">אשר ושלח</button>
            </>
          }
        >
          {!waConnected && (
            <div className="px-3 py-2 text-xs bg-amber-500/15 border border-amber-400/30 text-amber-200 rounded-lg">
              שים לב: חיבור WhatsApp אינו מחובר כרגע. ניסיון שליחה יתועד ככשל.
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">בחר שיחת יעד *</label>
            <select
              required
              value={conversationId}
              onChange={(e) => {
                const id = e.target.value;
                setConversationId(id);
                const conv = conversations.find((c) => c.id === id);
                const nextName = conv?.contactName ?? '';
                setVars((prev) => ({
                  ...prev,
                  name: !prev.name || prev.name === autoFilledName ? nextName : prev.name,
                }));
                setAutoFilledName(nextName);
              }}
              className="nl-input w-full px-3 py-2 text-sm"
            >
              <option value="">בחר שיחה...</option>
              {conversations.map((c) => (
                <option key={c.id} value={c.id}>{c.contactName} ({c.phone})</option>
              ))}
            </select>
          </div>
          {sendTarget.variables.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {sendTarget.variables.map((v) => (
                <div key={v}>
                  <label className="block text-[11px] font-mono text-slate-400 mb-0.5" dir="ltr">{`{${v}}`}</label>
                  <input
                    value={vars[v] ?? ''}
                    onChange={(e) => setVars((prev) => ({ ...prev, [v]: e.target.value }))}
                    className="nl-input w-full px-2.5 py-1.5 text-xs"
                  />
                </div>
              ))}
            </div>
          )}
          <div>
            <p className="text-xs font-medium text-slate-300 mb-1">תצוגה מקדימה לפני שליחה</p>
            <div className="text-xs bg-white/[0.03] border border-white/[0.08] rounded-lg p-3 whitespace-pre-wrap break-words text-slate-200">{previewText}</div>
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title="מחיקת תבנית"
          size="sm"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmDelete(null)} className="px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg cursor-pointer">ביטול</button>
              <button type="button" disabled={busy} onClick={handleDelete} className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 rounded-lg cursor-pointer disabled:opacity-50">מחק</button>
            </>
          }
        >
          <p className="text-sm text-slate-300 break-words">למחוק את התבנית <strong className="text-white">{confirmDelete.name}</strong>?</p>
        </Modal>
      )}
    </div>
  );
}
