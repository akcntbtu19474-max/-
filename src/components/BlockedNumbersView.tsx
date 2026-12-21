import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Pencil,
  PhoneOff,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { BlockedNumberEntry } from '../../shared/types.ts';
import { formatDateTime } from '../lib/formatters.ts';

interface BlockedNumbersViewProps {
  items: BlockedNumberEntry[];
  loading: boolean;
  onAdd: (phone: string, note: string) => Promise<void>;
  onUpdateNote: (id: number, note: string) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
}

export function BlockedNumbersView({
  items,
  loading,
  onAdd,
  onUpdateNote,
  onRemove,
}: BlockedNumbersViewProps) {
  const [phoneInput, setPhoneInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingNote, setEditingNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const filteredItems = items.filter((item) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      item.normalizedPhone.toLowerCase().includes(q) ||
      item.rawPhone.toLowerCase().includes(q) ||
      item.note.toLowerCase().includes(q)
    );
  });

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!phoneInput.trim()) {
      setErrorMsg('יש להזין מספר טלפון להוספה לרשימה.');
      return;
    }

    setSubmitting(true);
    try {
      await onAdd(phoneInput.trim(), noteInput.trim());
      setSuccessMsg(`המספר ${phoneInput.trim()} נוסף לרשימה – הבוט לא יענה למספר זה.`);
      setPhoneInput('');
      setNoteInput('');
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'שגיאה בהוספת המספר לרשימה'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemove(item: BlockedNumberEntry) {
    if (removingId !== null) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setRemovingId(item.id);
    try {
      await onRemove(item.id);
      setSuccessMsg(`המספר ${item.normalizedPhone} הוסר מהרשימה בהצלחה.`);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'שגיאה בהסרת המספר מהרשימה'
      );
    } finally {
      setRemovingId(null);
    }
  }

  async function handleSaveNote(id: number) {
    if (savingNote) return;
    setErrorMsg(null);
    setSavingNote(true);
    try {
      await onUpdateNote(id, editingNote.trim());
      setEditingId(null);
      setEditingNote('');
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'שגיאה בעדכון ההערה'
      );
    } finally {
      setSavingNote(false);
    }
  }

  return (
    <div className="space-y-6 nl-fade-up">
      <section className="nl-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <PhoneOff className="w-5 h-5 text-red-600 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                מספרים בטיפול אנושי · הבוט מושבת
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 max-w-2xl leading-relaxed">
              מספרים ברשימה זו חסומים לחלוטין למענה אוטומטי: הבוט לא ישלח להם הודעת פתיחה, תשובת AI או הודעות המשך. רק נציג אנושי יכול להסיר מספר מהרשימה.
            </p>
          </div>
          <div className="text-xs font-medium text-slate-600 tabular-nums bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2 shrink-0">
            סה״כ ברשימה: <span className="font-mono font-bold text-slate-900">{items.length}</span>
          </div>
        </div>

        {errorMsg && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-sm text-red-700 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-sm text-emerald-800 flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleAdd} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-4 space-y-1.5">
            <label htmlFor="blocked-phone" className="block text-xs font-medium text-slate-700">
              מספר טלפון (לדוגמה: 050-1234567 או 972501234567)
            </label>
            <input
              id="blocked-phone"
              type="text"
              dir="ltr"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="050-1234567"
              className="w-full px-3.5 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
            />
          </div>

          <div className="md:col-span-5 space-y-1.5">
            <label htmlFor="blocked-note" className="block text-xs font-medium text-slate-700">
              הערה פנימית (אופציונלי)
            </label>
            <input
              id="blocked-note"
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="לדוגמה: בטיפול של נציג / שיחת מכירה פתוחה"
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
            />
          </div>

          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={submitting || !phoneInput.trim()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{submitting ? 'מוסיף...' : 'הוסף לרשימה'}</span>
            </button>
          </div>
        </form>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-base font-semibold text-slate-900">
            רשימת מספרים חסומים למענה אוטומטי
          </h3>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="חיפוש מספר או הערה..."
              className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
            />
          </div>
        </div>

        {loading && items.length === 0 ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-14 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <PhoneOff className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-900">
              {items.length === 0
                ? 'אין כרגע מספרים ברשימת הטיפול האנושי'
                : 'לא נמצאו מספרים התואמים לחיפוש'}
            </p>
            <p className="text-xs text-slate-500">
              {items.length === 0
                ? 'הוסף מספר טלפון למעלה כדי למנוע מהבוט לענות לו אוטומטית.'
                : 'נסה לחפש מספר אחר או לנקות את שדה החיפוש.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredItems.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <div
                  key={item.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        className="font-mono text-sm font-semibold text-slate-900 tabular-nums"
                        dir="ltr"
                      >
                        {item.normalizedPhone}
                      </span>
                      {item.rawPhone && item.rawPhone !== item.normalizedPhone && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-xs text-slate-500 tabular-nums" dir="ltr">
                            קלט: {item.rawPhone}
                          </span>
                        </>
                      )}
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs font-medium text-red-700">
                        טיפול אנושי – הבוט מושבת
                      </span>
                    </div>

                    {isEditing ? (
                      <div className="flex items-center gap-2 pt-1 max-w-lg">
                        <input
                          type="text"
                          value={editingNote}
                          onChange={(e) => setEditingNote(e.target.value)}
                          placeholder="הזן הערה..."
                          className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
                        />
                        <button
                          type="button"
                          disabled={savingNote}
                          onClick={() => void handleSaveNote(item.id)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
                        >
                          {savingNote ? 'שומר...' : 'שמור'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setEditingNote('');
                          }}
                          className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
                          aria-label="ביטול עריכה"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-slate-600">
                        <span>{item.note || 'ללא הערה'}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(item.id);
                            setEditingNote(item.note);
                          }}
                          className="text-slate-400 hover:text-teal-700 p-1 rounded cursor-pointer"
                          aria-label="ערוך הערה"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      נוסף: {formatDateTime(item.createdAt)}
                    </span>
                    <button
                      type="button"
                      disabled={removingId === item.id}
                      onClick={() => void handleRemove(item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{removingId === item.id ? 'מסיר...' : 'הסר'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
