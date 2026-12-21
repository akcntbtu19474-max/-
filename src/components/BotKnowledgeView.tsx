import { useEffect, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  Phone,
  SlidersHorizontal,
  Tag,
} from 'lucide-react';
import type { BotKnowledgeSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { InlineBanner, PageHeader, SkeletonRows } from './ui.tsx';

interface BotKnowledgeViewProps {
  onOpenSettings: () => void;
}

export function BotKnowledgeView({ onOpenSettings }: BotKnowledgeViewProps) {
  const [data, setData] = useState<BotKnowledgeSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .getKnowledge()
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'שגיאה בטעינת בסיס הידע.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="nl-card">
        <SkeletonRows rows={6} />
      </div>
    );
  }

  if (error || !data) {
    return <InlineBanner type="error" text={error || 'לא נטענו נתונים.'} />;
  }

  const alertPhones =
    data.handoffAlertPhones && data.handoffAlertPhones.length > 0
      ? data.handoffAlertPhones
      : data.handoffAlertPhone
        ? [data.handoffAlertPhone]
        : [];
  const scheduleDays = Object.keys(data.schedule ?? {});

  return (
    <div className="space-y-5 nl-fade-up">
      <PageHeader
        title={`מרכז הידע של הסטודיו · ${data.studioName}`}
        description="מקור אמת יחיד המוזן ישירות מתוך השרת (server/studioKnowledge.ts) ומשמש את המענה המהיר ו-Gemini."
        icon={BookOpen}
        actions={
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>ערוך הגדרות והתראות</span>
          </button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="nl-card p-5 space-y-3">
          <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-teal-700" />
            <span>כתובת ומיקום הסטודיו</span>
          </h3>
          <div className="space-y-1 text-sm text-slate-800">
            <p className="font-semibold">{data.location.businessName}</p>
            <p>{data.location.address}</p>
            <p className="text-xs text-slate-500">
              {data.location.city} · {data.location.country}
            </p>
          </div>
          <a
            href={data.location.googleMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline pt-1"
          >
            <span>פתיחה ב-Google Maps</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </section>

        <section className="nl-card p-5 space-y-3">
          <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
            <Phone className="w-4 h-4 text-teal-700" />
            <span>התראות נציג אנושי ואימון ניסיון</span>
          </h3>
          <div className="space-y-2 text-sm text-slate-800">
            <div>
              <p className="text-xs text-slate-500">מספרי מנהלים פעילים להתראות העברה:</p>
              <p className="font-mono text-xs font-semibold text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                {alertPhones.length > 0 ? alertPhones.join('  ·  ') : 'לא מוגדרים מספרים'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs pt-1 border-t border-slate-100">
              <span>
                מחיר אימון ניסיון: <strong className="font-mono text-slate-900">{data.trialPriceNis} ₪</strong>
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {data.geminiConfigured ? 'Gemini מוכן לפעולה' : 'חסר מפתח GEMINI_API_KEY'}
              </span>
            </div>
          </div>
        </section>
      </div>

      <section className="nl-card p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
          <Tag className="w-4 h-4 text-teal-700" />
          <span>מחירון, מסלולים וכרטיסייה</span>
        </h3>
        <pre className="text-xs text-slate-700 bg-slate-50/80 border border-slate-200/80 rounded-xl p-4 whitespace-pre-wrap font-sans leading-relaxed">
          {data.pricingBlock}
        </pre>
      </section>

      <section className="nl-card p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-teal-700" />
          <span>מדיניות קליטת לקוחות חדשים, שאלות נפוצות ואימונים</span>
        </h3>
        <pre className="text-xs text-slate-700 bg-slate-50/80 border border-slate-200/80 rounded-xl p-4 whitespace-pre-wrap font-sans leading-relaxed">
          {data.onboardingBlock}
        </pre>
      </section>

      {scheduleDays.length > 0 && (
        <section className="nl-card p-5 space-y-4">
          <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-teal-700" />
            <span>מערכת שעות קבועה (מסונכרנת לבוט)</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {scheduleDays.map((day) => {
              const items = data.schedule[day] ?? [];
              return (
                <div key={day} className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-200/70 pb-1.5">
                    <span className="font-display text-xs font-bold text-slate-900">{day}</span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {items.length} אימונים
                    </span>
                  </div>
                  {items.length === 0 ? (
                    <p className="text-xs text-slate-400">אין אימונים קבועים</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs">
                      {items.map((cls, idx) => (
                        <li key={`${day}-${cls.time}-${idx}`} className="flex items-center justify-between gap-2">
                          <span className="text-slate-800 truncate">{cls.name}</span>
                          <span className="font-mono text-[11px] text-teal-700 tabular-nums inline-flex items-center gap-1 shrink-0">
                            <Clock className="w-3 h-3" />
                            {cls.time}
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
      )}
    </div>
  );
}
