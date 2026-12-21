import { useState } from 'react';
import type {
  AnalyticsDailyPoint,
  AnalyticsHourlyPoint,
  AnalyticsTopicCount,
} from '../../shared/types.ts';

function shortDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

export function DailyMessagesChart({ data }: { data: AnalyticsDailyPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.inboundMessages, d.outboundMessages))
  );
  const totalIn = data.reduce((s, d) => s + d.inboundMessages, 0);
  const totalOut = data.reduce((s, d) => s + d.outboundMessages, 0);

  if (data.length === 0) {
    return (
      <div className="h-48 flex items-center justify-center text-xs text-slate-400">
        אין נתוני הודעות בטווח הנבחר.
      </div>
    );
  }

  const activePoint = hovered !== null ? data[hovered] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4 text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-teal-700" />
            נכנסות (<strong className="font-mono tabular-nums text-slate-900">{totalIn}</strong>)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" />
            יוצאות (<strong className="font-mono tabular-nums text-slate-900">{totalOut}</strong>)
          </span>
        </div>
        <div className="font-mono text-[11px] text-slate-500 tabular-nums min-h-[16px]">
          {activePoint ? (
            <span className="text-slate-900 font-medium">
              {shortDate(activePoint.date)} · נכנסות {activePoint.inboundMessages} · יוצאות {activePoint.outboundMessages}
            </span>
          ) : (
            <span>רחף מעל עמודה לפירוט יומי</span>
          )}
        </div>
      </div>

      <div className="relative h-48 flex items-end gap-1 pt-4 pb-1 border-b border-slate-200 overflow-x-auto">
        {data.map((pt, idx) => {
          const inPct = pt.inboundMessages > 0 ? Math.max(6, (pt.inboundMessages / maxVal) * 100) : 2;
          const outPct = pt.outboundMessages > 0 ? Math.max(6, (pt.outboundMessages / maxVal) * 100) : 2;
          const isActive = hovered === idx;
          return (
            <button
              key={pt.date}
              type="button"
              onMouseEnter={() => setHovered(idx)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(idx)}
              onBlur={() => setHovered(null)}
              aria-label={`${pt.date}: ${pt.inboundMessages} נכנסות, ${pt.outboundMessages} יוצאות`}
              className={`flex-1 min-w-[10px] h-full flex items-end justify-center gap-[2px] rounded-t-md px-[1px] transition-colors ${
                isActive ? 'bg-slate-100' : 'hover:bg-slate-50'
              }`}
            >
              <span
                className={`w-1.5 sm:w-2 rounded-t transition-opacity ${
                  pt.inboundMessages > 0 ? 'bg-teal-700' : 'bg-slate-200/70'
                }`}
                style={{ height: `${inPct}%` }}
              />
              <span
                className={`w-1.5 sm:w-2 rounded-t transition-opacity ${
                  pt.outboundMessages > 0 ? 'bg-slate-400' : 'bg-slate-200/50'
                }`}
                style={{ height: `${outPct}%` }}
              />
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
        <span>{shortDate(data[0].date)}</span>
        {data.length > 2 && <span>{shortDate(data[Math.floor(data.length / 2)].date)}</span>}
        <span>{shortDate(data[data.length - 1].date)}</span>
      </div>
    </div>
  );
}

export function NewConversationsChart({ data }: { data: AnalyticsDailyPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  if (data.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-slate-400">
        אין שיחות חדשות בטווח הנבחר.
      </div>
    );
  }

  const W = 560;
  const H = 160;
  const padX = 12;
  const padY = 14;
  const maxVal = Math.max(1, ...data.map((d) => d.newConversations));

  const points = data.map((d, i) => {
    const x =
      data.length === 1
        ? W / 2
        : padX + (i / (data.length - 1)) * (W - padX * 2);
    const y = H - padY - (d.newConversations / maxVal) * (H - padY * 2);
    return { x, y, pt: d };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(H - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(H - padY).toFixed(1)} Z`;

  const totalNew = data.reduce((s, d) => s + d.newConversations, 0);
  const active = hovered !== null ? points[hovered] : null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-600">
          סה״כ בטווח: <strong className="font-mono tabular-nums text-slate-900">{totalNew}</strong> שיחות חדשות
        </span>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
          {active ? `${shortDate(active.pt.date)} · ${active.pt.newConversations} שיחות` : 'מגמה יומית'}
        </span>
      </div>

      <div className="w-full" dir="ltr">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-40 overflow-visible" role="img" aria-label="שיחות חדשות לאורך זמן">
          <defs>
            <linearGradient id="nlConvGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0f766e" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#0f766e" stopOpacity="0.01" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75, 1].map((t) => {
            const gy = H - padY - t * (H - padY * 2);
            return (
              <line
                key={t}
                x1={padX}
                x2={W - padX}
                y1={gy}
                y2={gy}
                stroke="#e2e8f0"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            );
          })}
          <path d={areaPath} fill="url(#nlConvGrad)" />
          <path d={linePath} fill="none" stroke="#0f766e" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, idx) => (
            <g key={p.pt.date}>
              <circle
                cx={p.x}
                cy={p.y}
                r={hovered === idx ? 5 : p.pt.newConversations > 0 ? 2.5 : 0}
                fill={hovered === idx ? '#0b1215' : '#0f766e'}
                stroke="#ffffff"
                strokeWidth="1.5"
              />
              <rect
                x={p.x - Math.max(8, (W - padX * 2) / Math.max(data.length, 1) / 2)}
                y={0}
                width={Math.max(16, (W - padX * 2) / Math.max(data.length, 1))}
                height={H}
                fill="transparent"
                onMouseEnter={() => setHovered(idx)}
                onMouseLeave={() => setHovered(null)}
              />
            </g>
          ))}
        </svg>
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums border-t border-slate-100 pt-1.5">
        <span>{shortDate(data[0].date)}</span>
        <span>{shortDate(data[data.length - 1].date)}</span>
      </div>
    </div>
  );
}

export function HourlyActivityChart({ data }: { data: AnalyticsHourlyPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const maxCount = Math.max(1, ...data.map((h) => h.inboundCount));
  const peak = data.reduce<AnalyticsHourlyPoint | null>(
    (best, cur) => (!best || cur.inboundCount > best.inboundCount ? cur : best),
    null
  );
  const active = hovered !== null ? data[hovered] : null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-600">
          {peak && peak.inboundCount > 0 ? (
            <>
              שעת שיא:{' '}
              <strong className="font-mono tabular-nums text-teal-800">
                {String(peak.hour).padStart(2, '0')}:00
              </strong>{' '}
              ({peak.inboundCount} הודעות)
            </>
          ) : (
            <span>אין פעילות נכנסת בטווח</span>
          )}
        </span>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
          {active ? `${String(active.hour).padStart(2, '0')}:00 · ${active.inboundCount}` : '00:00–23:00'}
        </span>
      </div>

      <div className="h-36 flex items-end gap-[3px] border-b border-slate-200 pb-1" dir="ltr">
        {data.map((h, idx) => {
          const pct = h.inboundCount > 0 ? Math.max(10, (h.inboundCount / maxCount) * 100) : 4;
          const isPeak = peak && peak.inboundCount > 0 && h.hour === peak.hour;
          const isHovered = hovered === idx;
          return (
            <button
              key={h.hour}
              type="button"
              onMouseEnter={() => setHovered(idx)}
              onMouseLeave={() => setHovered(null)}
              aria-label={`שעה ${String(h.hour).padStart(2, '0')}:00 — ${h.inboundCount} פניות`}
              className="flex-1 h-full flex flex-col items-center justify-end gap-1"
            >
              <span
                className={`w-full rounded-t transition-colors ${
                  isHovered
                    ? 'bg-obsidian'
                    : isPeak
                      ? 'bg-teal-700'
                      : h.inboundCount > 0
                        ? 'bg-teal-500/75'
                        : 'bg-slate-200/70'
                }`}
                style={{ height: `${pct}%` }}
              />
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums" dir="ltr">
        <span>00</span>
        <span>04</span>
        <span>08</span>
        <span>12</span>
        <span>16</span>
        <span>20</span>
        <span>23</span>
      </div>
    </div>
  );
}

export function WeeklyActivityChart({
  data,
}: {
  data: Array<{ dayOfWeek: number; label: string; inboundCount: number }>;
}) {
  const maxVal = Math.max(1, ...data.map((d) => d.inboundCount));
  const total = data.reduce((s, d) => s + d.inboundCount, 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>התפלגות לפי ימי השבוע</span>
        <span className="font-mono tabular-nums text-slate-800 font-medium">{total} פניות</span>
      </div>
      <div className="space-y-2.5">
        {data.map((d) => {
          const pct = d.inboundCount > 0 ? Math.max(4, (d.inboundCount / maxVal) * 100) : 0;
          return (
            <div key={d.dayOfWeek} className="grid grid-cols-12 items-center gap-2.5 text-xs">
              <span className="col-span-3 sm:col-span-2 text-slate-700 font-medium truncate">
                {d.label}
              </span>
              <div className="col-span-7 sm:col-span-8 h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    d.inboundCount === maxVal && maxVal > 0 ? 'bg-teal-700' : 'bg-teal-500/75'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="col-span-2 font-mono text-[11px] font-semibold text-slate-700 tabular-nums text-left">
                {d.inboundCount}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TopicsBreakdownChart({ data }: { data: AnalyticsTopicCount[] }) {
  if (data.length === 0) {
    return (
      <p className="text-xs text-slate-400 py-6 text-center">
        אין מספיק פניות בטווח זה להצגת התפלגות נושאים.
      </p>
    );
  }

  const maxCount = Math.max(1, ...data.map((t) => t.count));
  const total = Math.max(
    1,
    data.reduce((s, t) => s + t.count, 0)
  );

  return (
    <div className="space-y-3">
      {data.slice(0, 7).map((t, idx) => {
        const pct = Math.max(4, (t.count / maxCount) * 100);
        const share = Math.round((t.count / total) * 100);
        return (
          <div key={t.topic} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-800 font-medium truncate">{t.topic}</span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                <strong className="text-slate-900">{t.count}</strong> · {share}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  idx === 0 ? 'bg-obsidian' : idx === 1 ? 'bg-teal-700' : 'bg-teal-500/70'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
