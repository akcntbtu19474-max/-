import { useState } from 'react';
import { BarChart3, CheckSquare, Clock, GitFork, MessageSquare, Tag, TrendingUp } from 'lucide-react';
import type {
  AnalyticsDailyPoint,
  AnalyticsFunnelStep,
  AnalyticsHourlyPoint,
  AnalyticsPipelineStageMetric,
  AnalyticsResponseSourceMetric,
  AnalyticsTaskProgress,
  AnalyticsTopicCount,
} from '../../shared/types.ts';

function shortDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

function ChartEmptyState({ icon: Icon, text }: { icon: typeof BarChart3; text: string }) {
  return (
    <div className="min-h-[140px] flex flex-col items-center justify-center gap-2 text-center px-4 py-6 rounded-xl bg-white/[0.015] border border-dashed border-white/[0.08]">
      <Icon className="w-5 h-5 text-slate-500" aria-hidden="true" />
      <p className="text-xs text-slate-400 leading-relaxed max-w-xs">{text}</p>
    </div>
  );
}

export function DailyMessagesChart({ data }: { data: AnalyticsDailyPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.inboundMessages, d.outboundMessages))
  );
  const totalIn = data.reduce((s, d) => s + d.inboundMessages, 0);
  const totalOut = data.reduce((s, d) => s + d.outboundMessages, 0);

  if (data.length === 0 || (totalIn === 0 && totalOut === 0)) {
    return (
      <ChartEmptyState
        icon={BarChart3}
        text="אין נתוני הודעות בטווח הנבחר. גרף יומי יופיע אוטומטית עם תנועה חדשה."
      />
    );
  }

  const activePoint = hovered !== null ? data[hovered] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4 text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-sky-400" />
            נכנסות (<strong className="font-mono tabular-nums text-slate-100">{totalIn}</strong>)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-violet-400" />
            יוצאות (<strong className="font-mono tabular-nums text-slate-100">{totalOut}</strong>)
          </span>
        </div>
        <div className="font-mono text-[11px] text-slate-400 tabular-nums min-h-[16px]">
          {activePoint ? (
            <span className="text-sky-300 font-medium">
              {shortDate(activePoint.date)} · נכנסות {activePoint.inboundMessages} · יוצאות {activePoint.outboundMessages}
            </span>
          ) : (
            <span>רחף מעל עמודה לפירוט יומי</span>
          )}
        </div>
      </div>

      <div className="relative h-48 flex items-end gap-1 pt-5 pb-1 border-b border-white/[0.08] overflow-x-auto">
        <span className="pointer-events-none select-none absolute top-0 left-0 text-[10px] font-mono text-slate-500 tabular-nums">
          מקס׳ {maxVal}
        </span>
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
                isActive ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
              }`}
            >
              <span
                className={`w-1.5 sm:w-2 rounded-t transition-opacity ${
                  pt.inboundMessages > 0 ? 'bg-sky-400' : 'bg-slate-800'
                }`}
                style={{ height: `${inPct}%` }}
              />
              <span
                className={`w-1.5 sm:w-2 rounded-t transition-opacity ${
                  pt.outboundMessages > 0 ? 'bg-violet-400/85' : 'bg-slate-800/70'
                }`}
                style={{ height: `${outPct}%` }}
              />
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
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
      <ChartEmptyState
        icon={TrendingUp}
        text="אין שיחות חדשות בטווח הנבחר להצגת מגמה."
      />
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
        <span className="text-slate-400">
          סה״כ בטווח: <strong className="font-mono tabular-nums text-slate-100">{totalNew}</strong> שיחות חדשות
        </span>
        <span className="font-mono text-[11px] text-teal-300 tabular-nums">
          {active ? `${shortDate(active.pt.date)} · ${active.pt.newConversations} שיחות` : 'מגמה יומית'}
        </span>
      </div>

      <div className="w-full" dir="ltr">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-40 overflow-visible" role="img" aria-label="שיחות חדשות לאורך זמן">
          <defs>
            <linearGradient id="nlConvGradDark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.01" />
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
                stroke="rgba(148,163,184,0.14)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            );
          })}
          <path d={areaPath} fill="url(#nlConvGradDark)" />
          <path d={linePath} fill="none" stroke="#2dd4bf" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, idx) => (
            <g key={p.pt.date}>
              <circle
                cx={p.x}
                cy={p.y}
                r={hovered === idx ? 5 : p.pt.newConversations > 0 ? 2.5 : 0}
                fill={hovered === idx ? '#38bdf8' : '#2dd4bf'}
                stroke="#0c1322"
                strokeWidth="1.5"
              />
              <rect
                x={p.x - Math.max(8, (W - padX * 2) / Math.max(data.length, 1) / 2)}
                y={0}
                width={Math.max(16, (W - padX * 2) / Math.max(data.length, 1))}
                height={H}
                fill="transparent"
                tabIndex={0}
                role="button"
                aria-label={`${shortDate(p.pt.date)}: ${p.pt.newConversations} שיחות חדשות`}
                onMouseEnter={() => setHovered(idx)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(idx)}
                onBlur={() => setHovered(null)}
                className="outline-none focus-visible:stroke-sky-400"
              />
            </g>
          ))}
        </svg>
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums border-t border-white/[0.06] pt-1.5">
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
        <span className="text-slate-400">
          {peak && peak.inboundCount > 0 ? (
            <>
              שעת שיא:{' '}
              <strong className="font-mono tabular-nums text-sky-300">
                {String(peak.hour).padStart(2, '0')}:00
              </strong>{' '}
              ({peak.inboundCount} הודעות)
            </>
          ) : (
            <span>אין פעילות נכנסת בטווח</span>
          )}
        </span>
        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
          {active ? `${String(active.hour).padStart(2, '0')}:00 · ${active.inboundCount}` : '00:00–23:00'}
        </span>
      </div>

      <div className="relative h-36 flex items-end gap-[3px] border-b border-white/[0.08] pt-4 pb-1" dir="ltr">
        {peak && peak.inboundCount > 0 && (
          <span className="pointer-events-none select-none absolute top-0 right-0 text-[10px] font-mono text-slate-500 tabular-nums">
            max {maxCount}
          </span>
        )}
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
              onFocus={() => setHovered(idx)}
              onBlur={() => setHovered(null)}
              aria-label={`שעה ${String(h.hour).padStart(2, '0')}:00 — ${h.inboundCount} פניות`}
              className="flex-1 h-full flex flex-col items-center justify-end gap-1 rounded-t"
            >
              <span
                className={`w-full rounded-t transition-colors ${
                  isHovered
                    ? 'bg-violet-400'
                    : isPeak
                      ? 'bg-sky-400'
                      : h.inboundCount > 0
                        ? 'bg-teal-400/70'
                        : 'bg-slate-800/80'
                }`}
                style={{ height: `${pct}%` }}
              />
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 tabular-nums" dir="ltr">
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
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>התפלגות לפי ימי השבוע</span>
        <span className="font-mono tabular-nums text-slate-200 font-medium">{total} פניות</span>
      </div>
      <div className="space-y-2.5">
        {data.map((d) => {
          const pct = d.inboundCount > 0 ? Math.max(4, (d.inboundCount / maxVal) * 100) : 0;
          return (
            <div key={d.dayOfWeek} className="grid grid-cols-12 items-center gap-2.5 text-xs">
              <span className="col-span-3 sm:col-span-2 text-slate-300 font-medium truncate">
                {d.label}
              </span>
              <div className="col-span-7 sm:col-span-8 h-2.5 rounded-full bg-slate-800/80 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 motion-reduce:transition-none ${
                    d.inboundCount === maxVal && maxVal > 0 ? 'bg-sky-400' : 'bg-teal-400/75'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="col-span-2 font-mono text-[11px] font-semibold text-slate-200 tabular-nums text-left">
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
      <ChartEmptyState
        icon={Tag}
        text="אין מספיק פניות בטווח זה להצגת התפלגות נושאים."
      />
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
              <span className="text-slate-200 font-medium truncate">{t.topic}</span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                <strong className="text-slate-100">{t.count}</strong> · {share}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-800/80 overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  idx === 0 ? 'bg-sky-400' : idx === 1 ? 'bg-violet-400' : 'bg-teal-400/80'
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

export function ComparisonDeltaText({
  current,
  previous,
  higherIsBetter = true,
}: {
  current: number;
  previous: number;
  higherIsBetter?: boolean;
}) {
  const delta = current - previous;
  if (previous === 0 && current === 0) {
    return <span className="font-mono text-[11px] text-slate-500 tabular-nums">ללא שינוי (0)</span>;
  }
  if (previous === 0) {
    return (
      <span className={`font-mono text-[11px] tabular-nums ${higherIsBetter ? 'text-emerald-400' : 'text-amber-400'}`}>
        +{current} (ללא בסיס קודם)
      </span>
    );
  }
  const pct = Math.round((delta / previous) * 100);
  const sign = delta > 0 ? '+' : '';
  const good = delta === 0 ? null : delta > 0 ? higherIsBetter : !higherIsBetter;
  const cls =
    good === null ? 'text-slate-400' : good ? 'text-emerald-400' : 'text-rose-400';
  return (
    <span className={`font-mono text-[11px] tabular-nums ${cls}`}>
      {sign}{pct}% ({sign}{delta})
    </span>
  );
}

export function LeadsAndTrialsChart({ data }: { data: AnalyticsDailyPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  if (data.length === 0) {
    return (
      <ChartEmptyState
        icon={TrendingUp}
        text="אין נתוני לידים או ניסיונות בטווח הנבחר."
      />
    );
  }
  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.leads, d.trials, d.convertedLeads ?? 0))
  );
  const totalLeads = data.reduce((s, d) => s + d.leads, 0);
  const totalTrials = data.reduce((s, d) => s + d.trials, 0);
  const totalConv = data.reduce((s, d) => s + (d.convertedLeads ?? 0), 0);
  const active = hovered !== null ? data[hovered] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-violet-400" />
            לידים ({totalLeads})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-teal-400" />
            ניסיונות ({totalTrials})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" />
            הרשמות ({totalConv})
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
          {active
            ? `${active.date.slice(5)} · לידים ${active.leads} · ניסיון ${active.trials} · הצטרפו ${active.convertedLeads ?? 0}`
            : `${data.length} ימים`}
        </span>
      </div>

      <div className="h-44 flex items-end gap-1 border-b border-white/[0.08] pb-1" dir="ltr">
        {data.map((d, idx) => {
          const conv = d.convertedLeads ?? 0;
          const lh = d.leads > 0 ? Math.max(8, (d.leads / maxVal) * 100) : 2;
          const th = d.trials > 0 ? Math.max(8, (d.trials / maxVal) * 100) : 2;
          const ch = conv > 0 ? Math.max(8, (conv / maxVal) * 100) : 2;
          const isH = hovered === idx;
          return (
            <button
              key={d.date}
              type="button"
              onMouseEnter={() => setHovered(idx)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(idx)}
              onBlur={() => setHovered(null)}
              aria-label={`${d.date}: ${d.leads} לידים, ${d.trials} ניסיונות, ${conv} הצטרפו`}
              className={`flex-1 h-full flex items-end justify-center gap-[1px] rounded-t transition-colors ${
                isH ? 'bg-white/[0.06]' : ''
              }`}
            >
              <span
                className={`w-1.5 sm:w-2 rounded-t ${d.leads > 0 ? 'bg-violet-400' : 'bg-slate-800/70'}`}
                style={{ height: `${lh}%` }}
              />
              <span
                className={`w-1.5 sm:w-2 rounded-t ${d.trials > 0 ? 'bg-teal-400' : 'bg-slate-800/70'}`}
                style={{ height: `${th}%` }}
              />
              <span
                className={`w-1.5 sm:w-2 rounded-t ${conv > 0 ? 'bg-emerald-400' : 'bg-slate-800/70'}`}
                style={{ height: `${ch}%` }}
              />
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 tabular-nums" dir="ltr">
        <span>{data[0]?.date.slice(5)}</span>
        <span>{data[Math.floor(data.length / 2)]?.date.slice(5)}</span>
        <span>{data[data.length - 1]?.date.slice(5)}</span>
      </div>
    </div>
  );
}

export function ConversionFunnelChart({ steps }: { steps: AnalyticsFunnelStep[] }) {
  if (steps.length === 0) {
    return <ChartEmptyState icon={GitFork} text="אין נתוני משפך בטווח הנבחר." />;
  }
  const maxCount = Math.max(1, ...steps.map((s) => s.count));
  const barColors = ['bg-sky-400', 'bg-violet-400', 'bg-teal-400', 'bg-emerald-400'];

  return (
    <div className="space-y-3">
      {steps.map((step, idx) => {
        const pct = step.count > 0 ? Math.max(6, (step.count / maxCount) * 100) : 0;
        return (
          <div key={step.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-200 font-medium truncate">{step.label}</span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                <strong className="text-slate-100">{step.count}</strong>
                {step.rateFromStartPercent !== null ? ` · ${step.rateFromStartPercent}%` : ' · אין בסיס'}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-800/80 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 motion-reduce:transition-none ${barColors[idx % barColors.length]}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function PipelineBreakdownChart({ stages }: { stages: AnalyticsPipelineStageMetric[] }) {
  const maxVal = Math.max(1, ...stages.map((s) => s.count));
  const total = stages.reduce((sum, s) => sum + s.count, 0);
  if (total === 0) {
    return (
      <ChartEmptyState
        icon={Clock}
        text="אין עדיין לידים בפייפליין — הנתונים יוצגו אוטומטית עם פתיחת לידים."
      />
    );
  }
  return (
    <div className="space-y-2.5">
      {stages.map((st) => {
        const pct = st.count > 0 ? Math.max(5, (st.count / maxVal) * 100) : 0;
        const share = Math.round((st.count / total) * 100);
        const color =
          st.stage === 'joined'
            ? 'bg-emerald-400'
            : st.stage === 'not_interested'
              ? 'bg-rose-400/80'
              : st.stage === 'awaiting_reply'
                ? 'bg-amber-400'
                : 'bg-sky-400/85';
        return (
          <div key={st.stage} className="grid grid-cols-12 items-center gap-2 text-xs">
            <span className="col-span-4 text-slate-300 font-medium truncate">{st.label}</span>
            <div className="col-span-6 h-2 rounded-full bg-slate-800/80 overflow-hidden">
              <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
            </div>
            <span className="col-span-2 font-mono text-[11px] text-slate-300 tabular-nums text-left">
              {st.count} · {share}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function TaskProgressBar({ progress }: { progress: AnalyticsTaskProgress }) {
  const total = progress.open + progress.inProgress + progress.completed;
  if (total === 0) {
    return (
      <ChartEmptyState
        icon={CheckSquare}
        text="אין עדיין משימות רשומות במערכת."
      />
    );
  }
  const donePct = Math.round((progress.completed / total) * 100);
  const inProgPct = Math.round((progress.inProgress / total) * 100);
  const openPct = Math.max(0, 100 - donePct - inProgPct);

  return (
    <div className="space-y-3">
      <div className="h-3 w-full rounded-full bg-slate-800/80 overflow-hidden flex">
        {donePct > 0 && <div className="bg-emerald-400 h-full" style={{ width: `${donePct}%` }} />}
        {inProgPct > 0 && <div className="bg-sky-400 h-full" style={{ width: `${inProgPct}%` }} />}
        {openPct > 0 && <div className="bg-slate-500/70 h-full" style={{ width: `${openPct}%` }} />}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg px-3 py-2">
          <p className="text-slate-400">פתוחות</p>
          <p className="font-mono text-base font-bold text-slate-100 tabular-nums">{progress.open}</p>
        </div>
        <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg px-3 py-2">
          <p className="text-slate-400">בביצוע</p>
          <p className="font-mono text-base font-bold text-sky-300 tabular-nums">{progress.inProgress}</p>
        </div>
        <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg px-3 py-2">
          <p className="text-slate-400">הושלמו</p>
          <p className="font-mono text-base font-bold text-emerald-300 tabular-nums">{progress.completed}</p>
        </div>
        <div className="bg-white/[0.03] border border-white/[0.07] rounded-lg px-3 py-2">
          <p className="text-slate-400">באיחור</p>
          <p className={`font-mono text-base font-bold tabular-nums ${progress.overdue > 0 ? 'text-rose-400' : 'text-slate-200'}`}>
            {progress.overdue}
          </p>
        </div>
      </div>
    </div>
  );
}

export function ResponseSourceBreakdownChart({ items }: { items: AnalyticsResponseSourceMetric[] }) {
  if (items.length === 0) {
    return (
      <ChartEmptyState
        icon={MessageSquare}
        text="אין עדיין מדידות מקור מענה בטווח הנבחר."
      />
    );
  }
  const total = Math.max(1, items.reduce((s, i) => s + i.count, 0));
  const maxVal = Math.max(1, ...items.map((i) => i.count));
  return (
    <div className="space-y-2.5">
      {items.map((item) => {
        const pct = Math.max(4, (item.count / maxVal) * 100);
        const share = Math.round((item.count / total) * 100);
        const cls =
          item.source === 'fallback'
            ? 'bg-amber-400'
            : item.source === 'gemini' || item.source === 'ai'
              ? 'bg-violet-400'
              : item.source === 'manual'
                ? 'bg-sky-400'
                : 'bg-teal-400';
        return (
          <div key={item.source} className="space-y-1">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="text-slate-200 font-medium truncate">{item.label}</span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                <strong className="text-slate-100">{item.count}</strong> · {share}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-800/80 overflow-hidden">
              <div className={`h-full rounded-full ${cls}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
