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
    <div className="min-h-screen nl-obsidian-mesh flex items-center justify-center p-4 sm:p-6">
      <div className="nl-scale-in w-full max-w-md bg-[#0c1322]/95 border border-white/[0.1] rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-6 sm:px-8 pt-8 pb-6 text-center space-y-3 border-b border-white/[0.08]">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-sky-500 via-teal-500 to-violet-600 flex items-center justify-center mx-auto shadow-lg">
            <span className="font-display text-lg font-extrabold tracking-tight text-white">
              NL
            </span>
          </div>
          <div className="space-y-1">
            <h1 className="font-display text-xl font-bold tracking-tight text-white">
              No Limits Studio
            </h1>
            <p className="text-xs text-slate-400">
              {isSetup
                ? 'הגדרת סיסמת מנהל ראשונית לאבטחת המערכת'
                : 'מרכז הניהול המאובטח · AI, WhatsApp ולקוחות'}
            </p>
          </div>
        </div>

        <div className="p-6 sm:p-8 space-y-5">
          {isSetup && (
            <div className="bg-sky-500/10 border border-sky-400/25 rounded-xl p-3.5 text-xs text-sky-200 flex items-start gap-2.5 leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
              <span>
                בחר סיסמת מנהל שתישמר בצורה מוצפנת בשרת כדי להגן על השיחות, ההגדרות ופרטי הסטודיו. ניתן גם להגדיר משתנה סביבה{' '}
                <code className="font-mono text-white font-semibold" dir="ltr">
                  ADMIN_PASSCODE
                </code>
                .
              </span>
            </div>
          )}

          {error && (
            <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-3 text-xs text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="admin-passcode" className="block text-xs font-semibold text-slate-300">
                {isSetup ? 'סיסמת מנהל חדשה' : 'סיסמת מנהל'}
              </label>
              <div className="relative">
                {isSetup ? (
                  <KeyRound className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                ) : (
                  <Lock className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                )}
                <input
                  id="admin-passcode"
                  type="password"
                  autoFocus
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="הזן לפחות 4 תווים..."
                  className="nl-input w-full pr-10 pl-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            {isSetup && (
              <div className="space-y-1.5">
                <label htmlFor="admin-passcode-confirm" className="block text-xs font-semibold text-slate-300">
                  אימות סיסמת מנהל
                </label>
                <input
                  id="admin-passcode-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="הזן שוב לאימות..."
                  className="nl-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy || !passcode.trim()}
              className="w-full py-3 px-4 text-sm font-semibold text-slate-950 bg-sky-400 rounded-xl hover:bg-sky-300 active:scale-[0.99] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy
                ? 'מאמת גישה...'
                : isSetup
                  ? 'שמור סיסמה והיכנס למערכת'
                  : 'כניסה ללוח הניהול'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
