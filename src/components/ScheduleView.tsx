import { useEffect, useState } from 'react';
import { CalendarDays, Clock, RefreshCw } from 'lucide-react';
import type { ArboxSessionRecord, ArboxStatusSummary, StudioClassItem } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { InlineBanner, PageHeader, SkeletonRows } from './ui.tsx';

interface ScheduleViewProps {
  onOpenArbox: () => void;
}

export function ScheduleView({ onOpenArbox }: ScheduleViewProps) {
  const [staticSchedule, setStaticSchedule] = useState<Record<string, StudioClassItem[]>>({});
  const [arboxStatus, setArboxStatus] = useState<ArboxStatusSummary | null>(null);
  const [arboxSessions, setArboxSessions] = useState<ArboxSessionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getSchedule();
      setStaticSchedule(res.staticWeeklySchedule);
      setArboxStatus(res.arboxStatus);
      setArboxSessions(res.arboxSessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת מערכת השעות.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return (
      <div className="nl-card">
        <SkeletonRows rows={6} />
      </div>
    );
  }

  if (error) {
    return <InlineBanner type="error" text={error} />;
  }

  const days = Object.keys(staticSchedule);

  return (
    <div className="space-y-6 nl-fade-up">
      <PageHeader
        title="מערכת שעות ואימונים · No Limits Studio"
        description="מערכת השעות הקבועה נטענת ישירות ממקור האמת של השרת. נתוני תפוסה בזמן אמת מוצגים בנפרד כאשר Arbox מחובר."
        icon={CalendarDays}
        actions={
          <>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-xl transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>רענן</span>
            </button>
            <button
              type="button"
              onClick={onOpenArbox}
              className="px-3.5 py-2 text-xs font-semibold text-[#060a12] bg-sky-400 hover:bg-sky-300 rounded-xl transition-colors"
            >
              הגדרות Arbox
            </button>
          </>
        }
      />

      <section className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <CalendarDays className="w-4 h-4 text-teal-400" />
          <span>מערכת שעות שבועית קבועה</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {days.map((day) => {
            const items = staticSchedule[day] ?? [];
            return (
              <div key={day} className="nl-card p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">{day}</h3>
                  <span className="text-xs font-mono text-slate-400 tabular-nums">{items.length} אימונים</span>
                </div>
                {items.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">אין אימונים קבועים ביום זה.</p>
                ) : (
                  <ul className="space-y-2">
                    {items.map((item, idx) => (
                      <li key={`${day}-${item.time}-${idx}`} className="flex items-center justify-between gap-2 text-sm">
                        <span className="text-slate-200">{item.name}</span>
                        <span className="font-mono text-xs text-teal-400 tabular-nums inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {item.time}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="nl-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-100">נתוני תפוסה חיים מ-Arbox</h3>
            <p className="text-xs text-slate-400">
              סטטוס חיבור: {arboxStatus?.connectionStatus === 'connected' ? 'מחובר' : 'ממתין להגדרת מפתח API'}
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">{arboxSessions.length} אימונים מסונכרנים</span>
        </div>
        {arboxSessions.length === 0 ? (
          <p className="text-xs text-slate-400 bg-white/[0.03] border border-white/[0.08] rounded-xl p-4">
            אין כרגע נתוני תפוסה מסונכרנים מ-Arbox. לא מוצגים מספרי רשומים משוערים כדי לשמור על אמינות מלאה.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/[0.03] border-b border-white/[0.08] text-xs text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-semibold">תאריך</th>
                  <th className="px-3 py-2 font-semibold">שעה</th>
                  <th className="px-3 py-2 font-semibold">אימון</th>
                  <th className="px-3 py-2 font-semibold">רשומים</th>
                  <th className="px-3 py-2 font-semibold">פנויים</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {arboxSessions.map((s) => (
                  <tr key={s.arboxScheduleId} className="hover:bg-white/[0.03]">
                    <td className="px-3 py-2 font-mono text-xs text-slate-300 tabular-nums">{s.date}</td>
                    <td className="px-3 py-2 font-mono text-xs text-teal-400 tabular-nums">{s.startTime}</td>
                    <td className="px-3 py-2 text-slate-100">{s.name}</td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-300 tabular-nums">{s.registeredCount ?? 'לא זמין'}</td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-300 tabular-nums">{s.availableSpots ?? 'לא זמין'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
