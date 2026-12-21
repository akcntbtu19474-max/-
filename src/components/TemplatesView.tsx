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
    setConversationId(firstConv?.id ?? '');
    setVars({ name: firstConv?.contactName ?? '', date: '', time: '', className: '', link: '' });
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
      <div className="nl-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">תבניות הודעות ויומן שליחות</h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            תומך במשתנים דינמיים ({'{name}'}, {'{date}'}, {'{time}'}, {'{className}'}, {'{link}'}) ומניעת שליחה כפולה.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex p-1 bg-slate-100 rounded-xl">
            <button type="button" onClick={() => setActiveTab('templates')} className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${activeTab === 'templates' ? 'bg-obsidian text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}>
              תבניות ({templates.length})
            </button>
            <button type="button" onClick={() => setActiveTab('history')} className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${activeTab === 'history' ? 'bg-obsidian text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}>
              <History className="w-3.5 h-3.5" />
              <span>היסטוריה ({history.length})</span>
            </button>
          </div>
          <button type="button" onClick={openCreate} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors">
            <Plus className="w-3.5 h-3.5" />
            <span>תבנית חדשה</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className={`px-4 py-3 rounded-lg border text-sm ${feedback.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {feedback.text}
        </div>
      )}

      {activeTab === 'templates' ? (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setCategoryFilter('all')} className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${categoryFilter === 'all' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'}`}>הכול</button>
            {(Object.keys(CATEGORY_LABELS) as TemplateCategory[]).map((k) => (
              <button key={k} type="button" onClick={() => setCategoryFilter(k)} className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${categoryFilter === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'}`}>
                {CATEGORY_LABELS[k]}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">טוען תבניות...</div>
          ) : templates.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
              <FileText className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-900">אין תבניות בקטגוריה זו</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {templates.map((t) => (
                <div key={t.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-display text-sm font-bold text-slate-900">{t.name}</h3>
                        <p className="text-xs text-teal-700">{CATEGORY_LABELS[t.category]}</p>
                      </div>
                      {t.variables.length > 0 && (
                        <span className="text-[11px] font-mono text-slate-500" dir="ltr">
                          {t.variables.map((v) => `{${v}}`).join(' ')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-700 whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
                      {t.content}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" onClick={() => openSendModal(t)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer">
                      <Send className="w-3.5 h-3.5" />
                      <span>שלח ב-WhatsApp</span>
                    </button>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => void handleCopy(t.content)} className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer" title="העתק"><Copy className="w-4 h-4" /></button>
                      <button type="button" onClick={() => void handleDuplicate(t)} className="px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 rounded cursor-pointer">שכפל</button>
                      <button type="button" onClick={() => openEdit(t)} className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer" title="ערוך"><Pencil className="w-4 h-4" /></button>
                      <button type="button" onClick={() => setConfirmDelete(t)} className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer" title="מחק"><Trash2 className="w-4 h-4" /></button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {history.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">טרם נשלחו הודעות מתוך התבניות.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">מועד</th>
                    <th className="px-4 py-3 font-semibold">תבנית</th>
                    <th className="px-4 py-3 font-semibold">יעד</th>
                    <th className="px-4 py-3 font-semibold">סטטוס</th>
                    <th className="px-4 py-3 font-semibold">תוכן שנשלח</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatDateTime(h.sentAt)}</td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-900">{h.templateName || '—'}</td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums" dir="ltr">{h.targetPhone}</td>
                      <td className="px-4 py-3 text-xs">
                        <span className={h.status === 'sent' ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                          {h.status === 'sent' ? 'נשלח' : 'נכשל'}
                        </span>
                        {h.errorMessage && <p className="text-[11px] text-red-600">{h.errorMessage}</p>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 max-w-md truncate">{h.renderedContent}</td>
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
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">ביטול</button>
              <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50">שמור תבנית</button>
            </>
          }
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">שם התבנית *</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">קטגוריה</label>
            <select value={category} onChange={(e) => setCategory(e.target.value as TemplateCategory)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
              {(Object.keys(CATEGORY_LABELS) as TemplateCategory[]).map((k) => <option key={k} value={k}>{CATEGORY_LABELS[k]}</option>)}
            </select>
          </div>
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="text-xs font-medium text-slate-700">תוכן *</label>
              <div className="flex flex-wrap gap-1">
                {VARIABLES.map((v) => (
                  <button key={v} type="button" onClick={() => setContent((prev) => `${prev}{${v}}`)} className="px-1.5 py-0.5 text-[11px] font-mono bg-slate-100 hover:bg-slate-200 rounded cursor-pointer" dir="ltr">
                    {`{${v}}`}
                  </button>
                ))}
              </div>
            </div>
            <textarea required rows={5} value={content} onChange={(e) => setContent(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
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
              <button type="button" onClick={() => setSendTarget(null)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">ביטול</button>
              <button type="submit" disabled={busy || !conversationId} className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50">אשר ושלח</button>
            </>
          }
        >
          {!waConnected && (
            <div className="px-3 py-2 text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg">
              שים לב: חיבור WhatsApp אינו מחובר כרגע. ניסיון שליחה יתועד ככשל.
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">בחר שיחת יעד *</label>
            <select
              required
              value={conversationId}
              onChange={(e) => {
                const id = e.target.value;
                setConversationId(id);
                const conv = conversations.find((c) => c.id === id);
                if (conv) setVars((prev) => ({ ...prev, name: prev.name || conv.contactName }));
              }}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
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
                  <label className="block text-[11px] font-mono text-slate-600 mb-0.5" dir="ltr">{`{${v}}`}</label>
                  <input
                    value={vars[v] ?? ''}
                    onChange={(e) => setVars((prev) => ({ ...prev, [v]: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
              ))}
            </div>
          )}
          <div>
            <p className="text-xs font-medium text-slate-700 mb-1">תצוגה מקדימה לפני שליחה</p>
            <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 whitespace-pre-wrap break-words text-slate-800">{previewText}</div>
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
              <button type="button" onClick={() => setConfirmDelete(null)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">ביטול</button>
              <button type="button" disabled={busy} onClick={handleDelete} className="px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer disabled:opacity-50">מחק</button>
            </>
          }
        >
          <p className="text-sm text-slate-600 break-words">למחוק את התבנית <strong>{confirmDelete.name}</strong>?</p>
        </Modal>
      )}
    </div>
  );
}
