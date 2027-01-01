import type { ReactNode } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Info,
  RefreshCw,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react';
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
    <div className="nl-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 min-w-0">
      <div className="flex items-start gap-3.5 min-w-0 flex-1">
        {Icon && (
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-400/20 text-sky-300 flex items-center justify-center shrink-0">
            <Icon className="w-5 h-5" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-100 leading-snug break-words">
            {title}
          </h2>
          {description && (
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5 leading-relaxed">
              {description}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">{actions}</div>
      )}
    </div>
  );
}

export function SectionCard({
  title,
  subtitle,
  icon: Icon,
  actions,
  children,
  className = '',
  noPadding = false,
}: {
  title?: string;
  subtitle?: string;
  icon?: LucideIcon;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  noPadding?: boolean;
}) {
  return (
    <section className={`nl-card overflow-hidden min-w-0 ${className}`}>
      {(title || actions) && (
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {Icon && <Icon className="w-4 h-4 text-sky-400 shrink-0" />}
            <div className="min-w-0">
              {title && (
                <h3 className="font-display text-sm sm:text-base font-bold text-slate-100 leading-snug truncate">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="text-xs text-slate-400 mt-0.5 leading-snug">{subtitle}</p>
              )}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      <div className={noPadding ? '' : 'p-4 sm:p-5'}>{children}</div>
    </section>
  );
}

export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className = '',
}: {
  items: Array<{ id: T; label: string; count?: number; icon?: LucideIcon }>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center gap-1 p-1 bg-[#080d17] border border-white/[0.08] rounded-xl max-w-full ${className}`}
    >
      {items.map((item) => {
        const active = item.id === value;
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              active
                ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span
                className={`font-mono text-[10px] tabular-nums ${
                  active ? 'text-sky-300' : 'text-slate-500'
                }`}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className = '',
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <Search className="w-4 h-4 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        className="nl-input w-full pr-9 pl-8 py-2 text-xs sm:text-sm"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="נקה חיפוש"
          className="absolute left-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export function StatusLabel({
  tone = 'neutral',
  label,
  icon: Icon,
}: {
  tone?: 'ok' | 'warn' | 'error' | 'info' | 'violet' | 'neutral';
  label: string;
  icon?: LucideIcon;
}) {
  const toneClass =
    tone === 'ok'
      ? 'text-emerald-300'
      : tone === 'warn'
        ? 'text-amber-300'
        : tone === 'error'
          ? 'text-rose-300'
          : tone === 'info'
            ? 'text-sky-300'
            : tone === 'violet'
              ? 'text-violet-300'
              : 'text-slate-400';

  const dotClass =
    tone === 'ok'
      ? 'bg-emerald-400'
      : tone === 'warn'
        ? 'bg-amber-400'
        : tone === 'error'
          ? 'bg-rose-400'
          : tone === 'info'
            ? 'bg-sky-400'
            : tone === 'violet'
              ? 'bg-violet-400'
              : 'bg-slate-500';

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${toneClass}`}>
      {Icon ? (
        <Icon className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
      )}
      <span>{label}</span>
    </span>
  );
}

export function ErrorState({
  title = 'לא ניתן לטעון את הנתונים',
  description,
  onRetry,
  retrying = false,
}: {
  title?: string;
  description: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <div
      role="alert"
      className="nl-card p-6 sm:p-8 text-center flex flex-col items-center justify-center gap-3"
    >
      <div className="w-11 h-11 rounded-2xl bg-rose-500/12 border border-rose-500/25 text-rose-300 flex items-center justify-center">
        <AlertCircle className="w-5 h-5" />
      </div>
      <div className="space-y-1 max-w-md">
        <p className="font-display text-sm sm:text-base font-bold text-slate-100">{title}</p>
        <p className="text-xs sm:text-sm text-rose-200/90 leading-relaxed break-words">{description}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="nl-btn-secondary mt-1"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
          <span>{retrying ? 'טוען מחדש...' : 'נסה שוב'}</span>
        </button>
      )}
    </div>
  );
}

export function DataTableShell({
  children,
  minWidthClass = 'min-w-[600px]',
}: {
  children: ReactNode;
  minWidthClass?: string;
}) {
  return (
    <div className="overflow-x-auto max-w-full">
      <div className={minWidthClass}>{children}</div>
    </div>
  );
}

export function KpiCard({
  label,
  value,
  sublabel,
  icon: Icon,
  tone = 'default',
  size = 'md',
  onClick,
}: {
  label: string;
  value: ReactNode;
  sublabel?: ReactNode;
  icon?: LucideIcon;
  tone?: 'default' | 'teal' | 'emerald' | 'amber' | 'red' | 'blue' | 'violet';
  size?: 'sm' | 'md';
  onClick?: () => void;
}) {
  const valueTone =
    tone === 'emerald'
      ? 'text-emerald-300'
      : tone === 'amber'
        ? 'text-amber-300'
        : tone === 'red'
          ? 'text-rose-300'
          : tone === 'teal'
            ? 'text-teal-300'
            : tone === 'blue'
              ? 'text-sky-300'
              : tone === 'violet'
                ? 'text-violet-300'
                : 'text-slate-100';

  const iconTone =
    tone === 'emerald'
      ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/20'
      : tone === 'amber'
        ? 'bg-amber-500/12 text-amber-300 border border-amber-500/20'
        : tone === 'red'
          ? 'bg-rose-500/12 text-rose-300 border border-rose-500/20'
          : tone === 'teal'
            ? 'bg-teal-500/12 text-teal-300 border border-teal-500/20'
            : tone === 'blue'
              ? 'bg-sky-500/12 text-sky-300 border border-sky-500/20'
              : tone === 'violet'
                ? 'bg-violet-500/12 text-violet-300 border border-violet-500/20'
                : 'bg-slate-800/80 text-slate-300 border border-white/[0.06]';

  const isCompact = size === 'sm';

  const inner = (
    <div className={`flex flex-col justify-between ${isCompact ? 'gap-2' : 'gap-3'} h-full text-right min-w-0`}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-slate-400 leading-snug">{label}</span>
        {Icon && (
          <span
            className={`${isCompact ? 'w-7 h-7' : 'w-8 h-8'} rounded-lg flex items-center justify-center shrink-0 ${iconTone}`}
          >
            <Icon className={isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
          </span>
        )}
      </div>
      <div className="min-w-0">
        <div
          className={`font-display ${
            isCompact ? 'text-xl sm:text-[22px]' : 'text-2xl sm:text-[26px]'
          } font-bold tracking-tight tabular-nums leading-none break-words ${valueTone}`}
        >
          {value}
        </div>
        {sublabel && (
          <div className="text-[11px] text-slate-400 mt-1.5 leading-snug truncate">{sublabel}</div>
        )}
      </div>
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`nl-card-interactive ${isCompact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'} w-full text-right min-w-0`}
      >
        {inner}
      </button>
    );
  }

  return <div className={`nl-card ${isCompact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'} min-w-0`}>{inner}</div>;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact = false,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={`${
        compact ? 'py-6 px-4' : 'p-10 sm:p-12'
      } text-center flex flex-col items-center justify-center gap-2.5`}
    >
      <div
        className={`${
          compact ? 'w-10 h-10 rounded-xl' : 'w-12 h-12 rounded-2xl'
        } bg-slate-800/70 border border-white/[0.08] text-slate-400 flex items-center justify-center`}
      >
        <Icon className={compact ? 'w-5 h-5' : 'w-6 h-6'} />
      </div>
      <div className="space-y-1 max-w-sm">
        <p className={`font-display ${compact ? 'text-xs sm:text-sm' : 'text-sm'} font-bold text-slate-100`}>
          {title}
        </p>
        {description && <p className="text-xs text-slate-400 leading-relaxed">{description}</p>}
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
  'bg-teal-500/20 text-teal-200 border border-teal-400/25',
  'bg-sky-500/20 text-sky-200 border border-sky-400/25',
  'bg-violet-500/20 text-violet-200 border border-violet-400/25',
  'bg-emerald-500/20 text-emerald-200 border border-emerald-400/25',
  'bg-slate-700/70 text-slate-200 border border-slate-600/40',
  'bg-amber-500/20 text-amber-200 border border-amber-400/25',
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
  action,
  onDismiss,
}: {
  type: 'success' | 'error' | 'info' | 'warning';
  text: string;
  action?: ReactNode;
  onDismiss?: () => void;
}) {
  const style =
    type === 'success'
      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
      : type === 'error'
        ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
        : type === 'warning'
          ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
          : 'bg-sky-500/10 border-sky-500/30 text-sky-200';

  const Icon =
    type === 'success' ? CheckCircle2 : type === 'info' ? Info : AlertCircle;

  return (
    <div
      role={type === 'error' ? 'alert' : 'status'}
      className={`nl-fade-in rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-start justify-between gap-3 ${style}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <Icon className="w-4 h-4 shrink-0 mt-0.5" />
        <span className="leading-relaxed break-words">{text}</span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {action}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="p-0.5 opacity-70 hover:opacity-100 rounded transition-opacity shrink-0"
            aria-label="סגור הודעה"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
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
      ? 'bg-rose-600 hover:bg-rose-500 text-white'
      : confirmTone === 'amber'
        ? 'bg-amber-600 hover:bg-amber-500 text-white'
        : 'bg-teal-600 hover:bg-teal-500 text-white';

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
            className="nl-btn-secondary"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`px-4 py-2 text-xs font-semibold rounded-xl transition-colors disabled:opacity-50 ${btnClass}`}
          >
            {busy ? 'מבצע...' : confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm text-slate-300 leading-relaxed break-words">{description}</p>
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
            ? 'bg-[#0b1324] text-slate-100 border-emerald-500/40'
            : t.type === 'error'
              ? 'bg-[#1c0d16] text-rose-100 border-rose-500/40'
              : 'bg-[#0b1324] text-slate-100 border-sky-500/40';
        const Icon =
          t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertCircle : Info;
        const iconColor =
          t.type === 'success'
            ? 'text-emerald-400'
            : t.type === 'error'
              ? 'text-rose-400'
              : 'text-sky-400';

        return (
          <div
            key={t.id}
            className={`nl-toast-in pointer-events-auto rounded-xl border shadow-2xl px-4 py-3 text-xs sm:text-sm flex items-start justify-between gap-3 ${cls}`}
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
