import { useEffect, useId, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export type ModalSize = 'sm' | 'md' | 'lg';

interface ModalProps {
  title: string;
  onClose: () => void;
  size?: ModalSize;
  children: ReactNode;
  footer?: ReactNode;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  closeLabel?: string;
}

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
};

let openModalCount = 0;
let previousBodyOverflow = '';

function lockBodyScroll(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  if (openModalCount === 0) {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  openModalCount += 1;

  return () => {
    openModalCount = Math.max(0, openModalCount - 1);
    if (openModalCount === 0) {
      document.body.style.overflow = previousBodyOverflow;
    }
  };
}

export function Modal({
  title,
  onClose,
  size = 'md',
  children,
  footer,
  onSubmit,
  closeLabel = 'סגור חלון',
}: ModalProps) {
  const titleId = useId();

  useEffect(() => {
    const unlock = lockBodyScroll();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      unlock();
    };
  }, [onClose]);

  const panelClassName = [
    'nl-scale-in relative w-full min-w-0 flex flex-col bg-[#0c1322] text-slate-100 rounded-2xl border border-slate-700/60 shadow-2xl overflow-hidden',
    'max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))]',
    'sm:max-h-[calc(100dvh-3rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))]',
    SIZE_CLASSES[size],
  ].join(' ');

  const innerContent = (
    <>
      <div className="shrink-0 sticky top-0 z-10 flex items-start justify-between gap-3 bg-[#0c1322] border-b border-white/[0.08] px-4 py-3.5 sm:px-6 sm:py-4">
        <h3
          id={titleId}
          className="font-display text-base font-bold text-slate-100 leading-snug min-w-0 flex-1 break-words pt-1"
        >
          {title}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="shrink-0 inline-flex items-center justify-center w-9 h-9 -ml-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6 sm:py-5 space-y-4">
        {children}
      </div>

      {footer && (
        <div className="shrink-0 sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 bg-[#080d17] border-t border-white/[0.08] px-4 py-3 sm:px-6 sm:py-3.5">
          {footer}
        </div>
      )}
    </>
  );

  const modalNode = (
    <div
      className="nl-fade-in fixed inset-0 z-50 h-dvh w-full bg-black/70 backdrop-blur-xs flex items-center justify-center overflow-hidden pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:pt-[max(1.5rem,env(safe-area-inset-top))] sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))]"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      {onSubmit ? (
        <form
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onSubmit={onSubmit}
          className={panelClassName}
        >
          {innerContent}
        </form>
      ) : (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className={panelClassName}
        >
          {innerContent}
        </div>
      )}
    </div>
  );

  if (typeof document === 'undefined') return modalNode;
  return createPortal(modalNode, document.body);
}
