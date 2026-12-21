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

/**
 * Lightweight client-side normalizer matching server E.164 rules for instant UX feedback.
 * The server remains the authoritative validator on save.
 */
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
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-teal-700 shrink-0" />
            <h2 className="font-display text-base font-bold text-slate-900">
              ניהול מספרי WhatsApp להתראות נציג אנושי
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            בכל בקשת לקוח לדבר עם נציג אנושי, תישלח התראת WhatsApp עצמאית לכל מספר ברשימה. הוספה או הסרה נשמרות מיד.
          </p>
        </div>
        <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0">
          {phones.length} פעילים
        </span>
      </div>

      {/* Existing alert recipient numbers */}
      {phones.length === 0 ? (
        <div className="bg-slate-50 border border-dashed border-slate-300 rounded-lg p-4 text-xs text-slate-500 text-center">
          אין כרגע מספרי WhatsApp מוגדרים לקבלת התראות נציג. הוסף מספר למטה.
        </div>
      ) : (
        <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
          {phones.map((phone, index) => {
            const isTesting = busyAction === `test:${phone}`;
            const isRemoving = busyAction === `remove:${phone}`;
            return (
              <li
                key={phone}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-white hover:bg-slate-50/70"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    dir="ltr"
                    className="font-mono text-sm font-medium text-slate-900 tabular-nums"
                  >
                    {phone}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    {index === 0 ? 'ראשי' : 'נוסף'}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleSendTest(phone)}
                    disabled={isBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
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
                    className="inline-flex items-center justify-center p-1.5 text-slate-500 bg-white border border-slate-200 rounded-lg hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className={`w-3.5 h-3.5 ${isRemoving ? 'opacity-40' : ''}`} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Add additional WhatsApp number */}
      <div className="space-y-1.5 pt-1">
        <label
          htmlFor="newHandoffAlertPhone"
          className="block text-sm font-medium text-slate-900"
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
            className="flex-1 px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 text-right sm:text-left disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => void handleAddPhone()}
            disabled={isBusy || !newPhone.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>{busyAction === 'add' ? 'מוסיף...' : 'הוסף מספר'}</span>
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>ניתן להזין מספר ישראלי (05X-XXXXXXX) או בינלאומי (+972...).</span>
          {!waConnected && (
            <span className="text-amber-700 font-medium">
              חיבור WhatsApp אינו מחובר כרגע — לא ניתן לשלוח התראות עד לחיבור.
            </span>
          )}
        </div>
      </div>

      {statusMessage && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 flex items-start gap-2 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span className="break-all">{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2 text-xs text-red-900">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}
    </div>
  );
}
