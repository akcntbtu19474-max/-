import { useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import type { HandoffAlertRecord } from '../../shared/types.ts';

interface HandoffAlertPhonesManagerProps {
  phones: string[];
  waConnected: boolean;
  disabled?: boolean;
  onPersistPhones: (nextPhones: string[]) => Promise<void>;
  onSendTestAlert: (phone: string) => Promise<HandoffAlertRecord>;
}

function normalizePhonePreview(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return null;
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) return cleaned;
  if (/^00[1-9]\d{7,14}$/.test(cleaned)) return `+${cleaned.slice(2)}`;
  if (/^05\d{8}$/.test(cleaned)) return `+972${cleaned.slice(1)}`;
  if (/^9725\d{8}$/.test(cleaned)) return `+${cleaned}`;
  if (/^0[2-489]\d{7}$/.test(cleaned)) return `+972${cleaned.slice(1)}`;
  if (/^972[2-489]\d{7}$/.test(cleaned)) return `+${cleaned}`;
  return null;
}

export function HandoffAlertPhonesManager({
  phones,
  waConnected,
  disabled = false,
  onPersistPhones,
  onSendTestAlert,
}: HandoffAlertPhonesManagerProps) {
  const [newPhone, setNewPhone] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isBusy = disabled || busyAction !== null;

  async function handleAddPhone() {
    if (isBusy) return;
    setStatusMessage(null);
    setErrorMessage(null);

    const trimmed = newPhone.trim();
    if (!trimmed) {
      setErrorMessage('יש להזין מספר WhatsApp להוספה (לדוגמה: 054-3936319 או +972543936319).');
      return;
    }

    const preview = normalizePhonePreview(trimmed);
    if (!preview) {
      setErrorMessage('המספר שהוזן אינו תקין. יש להזין מספר ישראלי או בינלאומי תקין.');
      return;
    }

    if (phones.includes(preview)) {
      setErrorMessage(`המספר ${preview} כבר מוגדר ברשימת ההתראות.`);
      return;
    }

    setBusyAction('add');
    try {
      await onPersistPhones([...phones, preview]);
      setNewPhone('');
      setStatusMessage(`המספר ${preview} נוסף ונשמר בהצלחה לקבלת התראות על בקשות נציג.`);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'שגיאה בהוספת המספר להתראות.'
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRemovePhone(phoneToRemove: string) {
    if (isBusy) return;
    setStatusMessage(null);
    setErrorMessage(null);
    setBusyAction(`remove:${phoneToRemove}`);
    try {
      const next = phones.filter((p) => p !== phoneToRemove);
      await onPersistPhones(next);
      setStatusMessage(`המספר ${phoneToRemove} הוסר מרשימת ההתראות ונשמר.`);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'שגיאה בהסרת המספר מרשימת ההתראות.'
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendTest(targetPhone: string) {
    if (isBusy) return;
    setStatusMessage(null);
    setErrorMessage(null);
    setBusyAction(`test:${targetPhone}`);
    try {
      const alert = await onSendTestAlert(targetPhone);
      if (alert.status === 'sent' && alert.waMessageId) {
        setStatusMessage(
          `הודעת הבדיקה נשלחה בהצלחה ל-${alert.targetPhone} (אישור WhatsApp: ${alert.waMessageId}).`
        );
      } else {
        setErrorMessage(
          alert.errorMessage || 'לא התקבל אישור שליחה מתשתית WhatsApp.'
        );
      }
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'כשל בשליחת הודעת בדיקה להתראה.'
      );
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="nl-card p-6 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-teal-400 shrink-0" />
            <h2 className="font-display text-base font-bold text-slate-100">
              ניהול מספרי WhatsApp להתראות נציג אנושי
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            בכל בקשת לקוח לדבר עם נציג אנושי, תישלח התראת WhatsApp עצמאית לכל מספר ברשימה. הוספה או הסרה נשמרות מיד.
          </p>
        </div>
        <span className="font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap shrink-0">
          {phones.length} פעילים
        </span>
      </div>

      {phones.length === 0 ? (
        <div className="bg-white/[0.03] border border-dashed border-white/15 rounded-lg p-4 text-xs text-slate-400 text-center">
          אין כרגע מספרי WhatsApp מוגדרים לקבלת התראות נציג. הוסף מספר למטה.
        </div>
      ) : (
        <ul className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden">
          {phones.map((phone, index) => {
            const isTesting = busyAction === `test:${phone}`;
            const isRemoving = busyAction === `remove:${phone}`;
            return (
              <li
                key={phone}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-white/[0.02] hover:bg-white/[0.05] transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    dir="ltr"
                    className="font-mono text-sm font-medium text-slate-100 tabular-nums"
                  >
                    {phone}
                  </span>
                  <span className="text-[11px] font-medium text-slate-400">
                    {index === 0 ? 'ראשי' : 'נוסף'}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleSendTest(phone)}
                    disabled={isBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-300 bg-teal-500/15 border border-teal-400/30 rounded-lg hover:bg-teal-500/25 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5 shrink-0" />
                    <span>{isTesting ? 'שולח...' : 'שלח בדיקה'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRemovePhone(phone)}
                    disabled={isBusy}
                    title={`הסר את ${phone} מרשימת ההתראות`}
                    aria-label={`הסר את ${phone}`}
                    className="inline-flex items-center justify-center p-1.5 text-slate-400 bg-white/[0.04] border border-white/10 rounded-lg hover:text-red-300 hover:border-red-400/30 hover:bg-red-500/15 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className={`w-3.5 h-3.5 ${isRemoving ? 'opacity-40' : ''}`} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="space-y-1.5 pt-1">
        <label
          htmlFor="newHandoffAlertPhone"
          className="block text-sm font-medium text-slate-200"
        >
          הוספת מספר WhatsApp נוסף להתראות
        </label>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            id="newHandoffAlertPhone"
            type="tel"
            dir="ltr"
            maxLength={32}
            value={newPhone}
            onChange={(e) => setNewPhone(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleAddPhone();
              }
            }}
            placeholder="054-3936319 או +972543936319"
            disabled={isBusy}
            className="nl-input flex-1 px-3.5 py-2.5 text-sm font-mono text-right sm:text-left disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => void handleAddPhone()}
            disabled={isBusy || !newPhone.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#060a12] bg-sky-400 rounded-xl hover:bg-sky-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>{busyAction === 'add' ? 'מוסיף...' : 'הוסף מספר'}</span>
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>ניתן להזין מספר ישראלי (05X-XXXXXXX) או בינלאומי (+972...).</span>
          {!waConnected && (
            <span className="text-amber-400 font-medium">
              חיבור WhatsApp אינו מחובר כרגע — לא ניתן לשלוח התראות עד לחיבור.
            </span>
          )}
        </div>
      </div>

      {statusMessage && (
        <div className="bg-emerald-500/15 border border-emerald-400/30 rounded-lg p-3 flex items-start gap-2 text-xs text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span className="break-all">{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="bg-red-500/15 border border-red-400/30 rounded-lg p-3 flex items-start gap-2 text-xs text-red-200">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}
    </div>
  );
}
