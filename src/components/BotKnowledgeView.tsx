import { useEffect, useState } from 'react';
import { BookOpen, MapPin, Phone, SlidersHorizontal } from 'lucide-react';
import type { BotKnowledgeSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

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
    return <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">טוען בסיס ידע...</div>;
  }
  if (error || !data) {
    return <div className="bg-red-50 border border-red-200 rounded-xl p-5 text-sm text-red-700">{error || 'לא נטענו נתונים.'}</div>;
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <BookOpen className="w-5 h-5 text-teal-700 mt-0.5 shrink-0" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">בסיס הידע המרכזי של הבוט – {data.studioName}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              מוצג ישירות מתוך מקור האמת בשרת (server/studioKnowledge.ts) כדי להבטיח אחידות בין מענה מהיר, זיהוי כוונות ו-Gemini.
            </p>
          </div>
        </div>
        <button type="button" onClick={onOpenSettings} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer">
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>ערוך הגדרות והתראות</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-teal-700" />
            <span>כתובת ומיקום הסטודיו</span>
          </h3>
          <p className="text-sm text-slate-800">{data.location.address}</p>
          <p className="text-xs text-slate-500">עיר: {data.location.city} · מדינה: {data.location.country}</p>
          <a href={data.location.googleMapsUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-xs font-medium text-teal-700 hover:underline pt-1">
            פתיחה ב-Google Maps
          </a>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
            <Phone className="w-4 h-4 text-teal-700" />
            <span>התראות נציג אנושי ואימון ניסיון</span>
          </h3>
          <p className="text-sm text-slate-800">מספרי מנהלים להתראות העברה לנציג: <span className="font-mono" dir="ltr">{data.handoffAlertPhones && data.handoffAlertPhones.length > 0 ? data.handoffAlertPhones.join(', ') : data.handoffAlertPhone}</span></p>
          <p className="text-sm text-slate-800">מחיר אימון ניסיון קבוע ללקוח חדש: <strong>{data.trialPriceNis} ₪</strong></p>
          <p className="text-xs text-slate-500">סטטוס מנוע AI: {data.geminiConfigured ? 'Gemini מוגדר ומוכן' : 'חסר מפתח GEMINI_API_KEY'}</p>
        </section>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
        <h3 className="font-display text-sm font-bold text-slate-900">מחירון ומנויים</h3>
        <pre className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-4 whitespace-pre-wrap font-sans leading-relaxed">{data.pricingBlock}</pre>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
        <h3 className="font-display text-sm font-bold text-slate-900">מדיניות קליטת לקוחות חדשים וקביעת אימונים</h3>
        <pre className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-4 whitespace-pre-wrap font-sans leading-relaxed">{data.onboardingBlock}</pre>
      </section>
    </div>
  );
}
