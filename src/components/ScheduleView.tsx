import { useEffect, useState } from 'react';
import { CalendarDays, Clock, RefreshCw } from 'lucide-react';
import type { ArboxSessionRecord, ArboxStatusSummary, StudioClassItem } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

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
    return <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">טוען מערכת שעות...</div>;
  }

  if (error) {
    return <div className="bg-red-50 border border-red-200 rounded-xl p-5 text-sm text-red-700">{error}</div>;
  }

  const days = Object.keys(staticSchedule);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">מערכת שעות ואימונים – No Limits Fitness Club</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            מערכת השעות הקבועה נטענת ישירות ממקור האמת של השרת. נתוני תפוסה בזמן אמת מוצגים בנפרד כאשר Arbox מחובר.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>רענן</span>
          </button>
          <button
            type="button"
            onClick={onOpenArbox}
            className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            הגדרות Arbox
          </button>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <CalendarDays className="w-4 h-4 text-teal-700" />
          <span>מערכת שעות שבועית קבועה</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {days.map((day) => {
            const items = staticSchedule[day] ?? [];
            return (
              <div key={day} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <h3 className="font-display text-sm font-bold text-slate-900">{day}</h3>
                  <span className="text-xs text-slate-500 tabular-nums">{items.length} אימונים</span>
                </div>
                {items.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">אין אימונים קבועים ביום זה.</p>
                ) : (
                  <ul className="space-y-2">
                    {items.map((item, idx) => (
                      <li key={`${day}-${item.time}-${idx}`} className="flex items-center justify-between gap-2 text-sm">
                        <span className="text-slate-800">{item.name}</span>
                        <span className="font-mono text-xs text-teal-700 tabular-nums inline-flex items-center gap-1">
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

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">נתוני תפוסה חיים מ-Arbox</h3>
            <p className="text-xs text-slate-500">
              סטטוס חיבור: {arboxStatus?.connectionStatus === 'connected' ? 'מחובר' : 'ממתין להגדרת מפתח API'}
            </p>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">{arboxSessions.length} אימונים מסונכרנים</span>
        </div>
        {arboxSessions.length === 0 ? (
          <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-4">
            אין כרגע נתוני תפוסה מסונכרנים מ-Arbox. לא מוצגים מספרי רשומים משוערים כדי לשמור על אמינות מלאה.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-semibold">תאריך</th>
                  <th className="px-3 py-2 font-semibold">שעה</th>
                  <th className="px-3 py-2 font-semibold">אימון</th>
                  <th className="px-3 py-2 font-semibold">רשומים</th>
                  <th className="px-3 py-2 font-semibold">פנויים</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {arboxSessions.map((s) => (
                  <tr key={s.arboxScheduleId}>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">{s.date}</td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">{s.startTime}</td>
                    <td className="px-3 py-2">{s.name}</td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">{s.registeredCount ?? 'לא זמין'}</td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">{s.availableSpots ?? 'לא זמין'}</td>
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
