import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, X, type LucideIcon } from 'lucide-react';
import { Modal } from './Modal.tsx';

export interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

export function PageHeader({
  title,
  description,
  icon: Icon,
  actions,
}: {
  title: string;
  description?: string;
  icon?: LucideIcon;
  actions?: ReactNode;
}) {
  return (
    <div className="nl-card p-5 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-start gap-3.5 min-w-0">
        {Icon && (
          <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center shrink-0">
            <Icon className="w-5 h-5" />
          </div>
        )}
        <div className="min-w-0">
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 leading-snug">
            {title}
          </h2>
          {description && (
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-relaxed">
              {description}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  sublabel,
  icon: Icon,
  tone = 'default',
  onClick,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: LucideIcon;
  tone?: 'default' | 'teal' | 'emerald' | 'amber' | 'red';
  onClick?: () => void;
}) {
  const valueTone =
    tone === 'emerald'
      ? 'text-emerald-700'
      : tone === 'amber'
        ? 'text-amber-700'
        : tone === 'red'
          ? 'text-red-700'
          : tone === 'teal'
            ? 'text-teal-800'
            : 'text-slate-900';

  const iconTone =
    tone === 'emerald'
      ? 'bg-emerald-50 text-emerald-700'
      : tone === 'amber'
        ? 'bg-amber-50 text-amber-700'
        : tone === 'red'
          ? 'bg-red-50 text-red-700'
          : tone === 'teal'
            ? 'bg-teal-50 text-teal-700'
            : 'bg-slate-100 text-slate-600';

  const inner = (
    <div className="flex flex-col justify-between gap-3 h-full text-right">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-slate-500 leading-snug">{label}</span>
        {Icon && (
          <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${iconTone}`}>
            <Icon className="w-4 h-4" />
          </span>
        )}
      </div>
      <div>
        <div className={`font-display text-2xl sm:text-[28px] font-bold tracking-tight tabular-nums leading-none ${valueTone}`}>
          {value}
        </div>
        {sublabel && (
          <p className="text-[11px] text-slate-500 mt-1.5 leading-snug truncate">{sublabel}</p>
        )}
      </div>
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="nl-card-interactive p-4 sm:p-5 w-full text-right focus-visible:outline-2 focus-visible:outline-teal-700"
      >
        {inner}
      </button>
    );
  }

  return <div className="nl-card p-4 sm:p-5">{inner}</div>;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="p-10 sm:p-12 text-center flex flex-col items-center justify-center gap-3">
      <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200/80 text-slate-400 flex items-center justify-center">
        <Icon className="w-6 h-6" />
      </div>
      <div className="space-y-1 max-w-sm">
        <p className="font-display text-sm font-bold text-slate-900">{title}</p>
        {description && <p className="text-xs text-slate-500 leading-relaxed">{description}</p>}
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="p-5 space-y-3" aria-busy="true" aria-label="טוען נתונים...">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-11 rounded-lg nl-skeleton" />
      ))}
    </div>
  );
}

const AVATAR_TONES = [
  'bg-teal-100 text-teal-800',
  'bg-slate-200 text-slate-800',
  'bg-emerald-100 text-emerald-800',
  'bg-cyan-100 text-cyan-900',
  'bg-stone-200 text-stone-800',
  'bg-amber-100 text-amber-900',
];

function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return '??';
  if (/^[\d+\-\s()]+$/.test(cleaned)) {
    const digits = cleaned.replace(/\D/g, '');
    return digits.slice(-2) || '#';
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0]}${parts[1][0]}`;
}

export function InitialsAvatar({
  name,
  seed,
  size = 'md',
}: {
  name: string;
  seed?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const hashSource = seed || name || 'nl';
  let hash = 0;
  for (let i = 0; i < hashSource.length; i += 1) {
    hash = (hash * 31 + hashSource.charCodeAt(i)) | 0;
  }
  const tone = AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
  const sizeClass =
    size === 'sm'
      ? 'w-8 h-8 text-[11px]'
      : size === 'lg'
        ? 'w-11 h-11 text-sm'
        : 'w-9 h-9 text-xs';

  return (
    <span
      className={`${sizeClass} ${tone} rounded-full inline-flex items-center justify-center font-display font-bold shrink-0 select-none`}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
}

export function InlineBanner({
  type,
  text,
  onDismiss,
}: {
  type: 'success' | 'error' | 'info' | 'warning';
  text: string;
  onDismiss?: () => void;
}) {
  const style =
    type === 'success'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : type === 'error'
        ? 'bg-red-50 border-red-200 text-red-800'
        : type === 'warning'
          ? 'bg-amber-50 border-amber-200 text-amber-900'
          : 'bg-teal-50 border-teal-200 text-teal-900';

  const Icon =
    type === 'success' ? CheckCircle2 : type === 'info' ? Info : AlertCircle;

  return (
    <div className={`nl-fade-in rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-start justify-between gap-3 ${style}`}>
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="w-4 h-4 shrink-0 mt-0.5" />
        <span className="leading-relaxed break-words">{text}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="p-0.5 opacity-60 hover:opacity-100 rounded transition-opacity shrink-0"
          aria-label="סגור הודעה"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export function ConfirmModal({
  title,
  description,
  confirmLabel,
  confirmTone = 'danger',
  busy = false,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  confirmTone?: 'danger' | 'amber' | 'teal';
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const btnClass =
    confirmTone === 'danger'
      ? 'bg-red-600 hover:bg-red-700 text-white'
      : confirmTone === 'amber'
        ? 'bg-amber-600 hover:bg-amber-700 text-white'
        : 'bg-teal-700 hover:bg-teal-800 text-white';

  return (
    <Modal
      title={title}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-50"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors disabled:opacity-50 ${btnClass}`}
          >
            {busy ? 'מבצע...' : confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm text-slate-600 leading-relaxed break-words">{description}</p>
    </Modal>
  );
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      className="fixed bottom-4 left-4 right-4 sm:right-auto sm:left-5 sm:w-96 z-[60] flex flex-col gap-2 pointer-events-none pb-[env(safe-area-inset-bottom)]"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const cls =
          t.type === 'success'
            ? 'bg-obsidian text-white border-emerald-500/40'
            : t.type === 'error'
              ? 'bg-red-950 text-white border-red-500/40'
              : 'bg-slate-900 text-white border-teal-500/40';
        const Icon =
          t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertCircle : Info;
        const iconColor =
          t.type === 'success'
            ? 'text-emerald-400'
            : t.type === 'error'
              ? 'text-red-400'
              : 'text-teal-400';

        return (
          <div
            key={t.id}
            className={`nl-toast-in pointer-events-auto rounded-xl border shadow-lg px-4 py-3 text-xs sm:text-sm flex items-start justify-between gap-3 ${cls}`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
              <span className="leading-snug break-words">{t.text}</span>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="text-slate-400 hover:text-white shrink-0"
              aria-label="סגור"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
