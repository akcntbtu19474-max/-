import { useState } from 'react';
import { AlertCircle, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type { AuthStatus } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

interface AuthGateProps {
  authStatus: AuthStatus;
  onAuthenticated: (token: string) => void;
}

export function AuthGate({ authStatus, onAuthenticated }: AuthGateProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetup = authStatus.setupRequired;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);

    const trimmed = passcode.trim();
    if (trimmed.length < 4) {
      setError('יש להזין סיסמה באורך של לפחות 4 תווים.');
      return;
    }

    if (isSetup && trimmed !== confirmPasscode.trim()) {
      setError('הסיסמאות שהוזנו אינן תואמות.');
      return;
    }

    setBusy(true);
    try {
      const result = isSetup
        ? await api.setupAdminPasscode(trimmed)
        : await api.loginAdmin(trimmed);
      onAuthenticated(result.token);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'שגיאה באימות הגישה למערכת'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="space-y-2 text-center">
          <div className="w-12 h-12 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center mx-auto">
            {isSetup ? <KeyRound className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
          </div>
          <h1 className="font-display text-xl font-bold text-slate-900">
            No Limits Fitness Club
          </h1>
          <p className="text-sm text-slate-600">
            {isSetup
              ? 'הגדרת סיסמת מנהל ראשונית לאבטחת מערכת הבוט'
              : 'כניסה לאזור ניהול הבוט ושיחות WhatsApp'}
          </p>
        </div>

        {isSetup && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-600 flex items-start gap-2.5 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <span>
              בחר סיסמת מנהל שתישמר בצורה מוצפנת בשרת כדי להגן על השיחות, ההגדרות ורשימת המספרים החסומים. ניתן גם להגדיר משתנה סביבה <code className="font-mono text-slate-800" dir="ltr">ADMIN_PASSCODE</code>.
            </span>
          </div>
        )}

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="admin-passcode" className="block text-sm font-medium text-slate-800">
              {isSetup ? 'סיסמת מנהל חדשה' : 'סיסמת מנהל'}
            </label>
            <input
              id="admin-passcode"
              type="password"
              autoFocus
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="הזן לפחות 4 תווים..."
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
            />
          </div>

          {isSetup && (
            <div className="space-y-1.5">
              <label htmlFor="admin-passcode-confirm" className="block text-sm font-medium text-slate-800">
                אימות סיסמת מנהל
              </label>
              <input
                id="admin-passcode-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                placeholder="הזן שוב לאימות..."
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={busy || !passcode.trim()}
            className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busy
              ? 'מאמת...'
              : isSetup
                ? 'שמור סיסמה והיכנס למערכת'
                : 'התחבר ללוח הניהול'}
          </button>
        </form>
      </div>
    </div>
  );
}
