import { useEffect, useState } from 'react';
import {
  computeElapsedSeconds,
  formatDurationHeDetailed,
  getDurationParts,
} from '../../shared/uptimeFormat.ts';

/**
 * Lightweight wall-clock hook ticking once per second WITHOUT any server requests.
 * Re-syncs immediately whenever the tab returns to visibility or window regains focus,
 * so elapsed time stays exact even after hours in a background tab.
 */
export function useLiveNowMs(active: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;

    const syncNow = () => setNowMs(Date.now());
    syncNow();

    let intervalId: number | null = null;
    const startInterval = () => {
      if (intervalId !== null) return;
      intervalId = window.setInterval(() => {
        if (!document.hidden) {
          setNowMs(Date.now());
        }
      }, 1000);
    };
    const stopInterval = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        stopInterval();
      } else {
        syncNow();
        startInterval();
      }
    };

    if (!document.hidden) {
      startInterval();
    }
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', syncNow);

    return () => {
      stopInterval();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', syncNow);
    };
  }, [active]);

  return nowMs;
}

interface LiveUptimeDisplayProps {
  /** Verified ISO start timestamp from the server (null stops the counter immediately). */
  startIso: string | null | undefined;
  /** Whether the underlying service (e.g. WhatsApp socket) is currently verified open. */
  isActive: boolean;
  /** Label shown when inactive / disconnected. */
  inactiveLabel?: string;
  /** Visual variant fitting existing dark cards seamlessly. */
  variant?: 'card' | 'inline';
  /** Optional tone override. */
  tone?: 'emerald' | 'sky';
}

/**
 * Renders a live second-by-second Hebrew uptime display calculated purely client-side
 * from a verified server ISO timestamp. Highlights seconds with a subtle CSS tick.
 */
export function LiveUptimeDisplay({
  startIso,
  isActive,
  inactiveLabel = 'מנותק',
  variant = 'card',
  tone = 'emerald',
}: LiveUptimeDisplayProps) {
  const canTick = Boolean(isActive && startIso);
  const nowMs = useLiveNowMs(canTick);
  const elapsedSec = canTick ? computeElapsedSeconds(startIso, nowMs) : null;

  if (!canTick || elapsedSec === null) {
    if (variant === 'inline') {
      return (
        <span className="inline-flex items-center gap-1.5 text-slate-400">
          <span className="w-2 h-2 rounded-full bg-slate-500/80 shrink-0" aria-hidden="true" />
          <span>{inactiveLabel}</span>
        </span>
      );
    }
    return (
      <div className="flex items-center gap-2 text-slate-400">
        <span className="w-2.5 h-2.5 rounded-full bg-red-500/75 shrink-0" aria-hidden="true" />
        <span className="font-display text-lg font-bold text-slate-300">{inactiveLabel}</span>
      </div>
    );
  }

  const parts = getDurationParts(elapsedSec)!;
  const secondsText = parts.seconds === 1 ? 'שנייה אחת' : `${parts.seconds} שניות`;

  const prefixParts: string[] = [];
  if (parts.months > 0) prefixParts.push(parts.months === 1 ? 'חודש' : parts.months === 2 ? 'חודשיים' : `${parts.months} חודשים`);
  if (parts.weeks > 0) prefixParts.push(parts.weeks === 1 ? 'שבוע' : parts.weeks === 2 ? 'שבועיים' : `${parts.weeks} שבועות`);
  if (parts.days > 0) prefixParts.push(parts.days === 1 ? 'יום' : parts.days === 2 ? 'יומיים' : `${parts.days} ימים`);
  if (parts.hours > 0) prefixParts.push(parts.hours === 1 ? 'שעה' : parts.hours === 2 ? 'שעתיים' : `${parts.hours} שעות`);
  if (parts.minutes > 0) prefixParts.push(parts.minutes === 1 ? 'דקה' : `${parts.minutes} דקות`);

  const dotClass =
    tone === 'emerald'
      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]'
      : 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.65)]';
  const secClass = tone === 'emerald' ? 'text-emerald-300' : 'text-sky-300';

  if (variant === 'inline') {
    return (
      <span
        dir="rtl"
        className="inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap"
        title={formatDurationHeDetailed(elapsedSec, { alwaysIncludeSeconds: true })}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
        <span className="text-slate-200">
          {prefixParts.length > 0 ? `${prefixParts.join(', ')} ו־` : ''}
          <span key={parts.seconds} className={`nl-tick font-mono font-semibold ${secClass}`}>
            {secondsText}
          </span>
        </span>
      </span>
    );
  }

  return (
    <div dir="rtl" className="space-y-1">
      <div className="flex items-start gap-2">
        <span className={`w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${dotClass}`} aria-hidden="true" />
        <div className="leading-snug tabular-nums min-w-0">
          {prefixParts.length > 0 && (
            <span className="font-display text-sm sm:text-base font-bold text-white ml-1">
              {prefixParts.join(', ')} ו־
            </span>
          )}
          <span
            key={parts.seconds}
            className={`nl-tick font-mono text-base sm:text-lg font-extrabold ${secClass}`}
          >
            {parts.seconds}
          </span>
          <span className={`text-xs sm:text-sm font-semibold mr-1 ${secClass}`}>
            {parts.seconds === 1 ? 'שנייה' : 'שניות'}
          </span>
        </div>
      </div>
    </div>
  );
}
