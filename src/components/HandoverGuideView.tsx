import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  RefreshCw,
  ShieldCheck,
  Target,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { NavSection } from './Sidebar.tsx';
import { InlineBanner, KpiCard, PageHeader } from './ui.tsx';

interface HandoverGuideViewProps {
  onNavigate: (section: NavSection) => void;
}

type ReadinessData = Awaited<ReturnType<typeof api.getHandoverReadiness>>;
type TabKey = 'integrations' | 'readiness' | 'guide';

const GUIDE_SECTIONS: Array<{
  title: string;
  targetView?: NavSection;
  steps: string[];
}> = [
  {
    title: 'כניסה למערכת והגנה על החשבון',
    steps: [
      'נכנסים עם סיסמת המנהל שהוגדרה לסטודיו (בפעם הראשונה מגדירים סיסמה חזקה של לפחות 4 תווים).',
      'לאחר סיום העבודה במחשב משותף לוחצים על "יציאה" בתחתית סרגל הצד.',
      'מספרי הטלפון של המנהלים המורשים ממוסכים בממשק החדש לצורך הגנה על פרטיות.',
    ],
  },
  {
    title: 'איך רואים שיחות, לידים חדשים ופניות שממתינות לטיפול',
    targetView: 'conversations',
    steps: [
      'במסך "שיחות WhatsApp" מופיעה כל היסטוריית ההודעות, עם חיפוש בתוך השיחה והעתקת סיכום בלחיצה.',
      'פניות שמחכות לתגובה אנושית מסומנות בבירור; לחיצה על העברה למצב נציג משתיקה את הבוט בשיחה הזו.',
      'במסך "לידים ומכירות" רואים כל מתעניין חדש, סטטוס טיפול (כולל ממתין לניסיון/הצטרף), מקור הגעה וכפתור עדכון.',
    ],
  },
  {
    title: 'איך רואים התראות ומנהלים משימות',
    targetView: 'alerts',
    steps: [
      'ב"מרכז ההתראות" אפשר לסנן לפי חומרה ולראות את מצב השליחה לשני המנהלים המורשים.',
      'התראה שנכשלה לא נעלמת — אפשר לבדוק אותה ולבצע ניסיון שליחה חוזר ידני (עם חלון אישור מפורש).',
      'ב"משימות צוות" פותחים משימת מעקב, מגדירים תאריך יעד ואחראי ומסמנים כהושלמה רק אחרי טיפול אמיתי.',
    ],
  },
  {
    title: 'איך בודקים סטטוס WhatsApp, אינטגרציות ותקלות',
    targetView: 'bot_control',
    steps: [
      'ב"מרכז שליטה בבוט" רואים משפט ברור: "מה הבוט עושה כרגע?", את מצב WhatsApp ו-Gemini ואת השגיאות האחרונות.',
      'בלשונית "אינטגרציות (4 שלבים)" כאן רואים בנפרד: האם מפתח מוגדר, האם חיבור אומת, האם מידע נשלף והאם פעולה עסקית אומתה.',
      'במסך "ניטור וגיבויים" אפשר לבדוק את שלמות בסיס הנתונים ואת סטטוס הגיבויים.',
    ],
  },
  {
    title: 'איך מעבירים שיחה לטיפול אנושי וצופים בדוחות',
    targetView: 'analytics',
    steps: [
      'כשהלקוח מבקש אדם אמיתי, "נציג", או "מאיה", או מתלונן/מדווח על כאב חריג — הבוט מציע העברה ושולח התראה למנהלים.',
      'ב"אנליטיקה ודוחות" בוחרים טווח זמן כדי לעקוב אחר נפח פניות, המרות, נושאים חוזרים ויעדי הצטרפות.',
      'אפשר גם לשלוח פקודות עברית קצרות מוואטסאפ של מנהל מורשה בלבד (כמו "פקודות", "סטטוס בוט", "מה דורש טיפול").',
    ],
  },
  {
    title: 'מה דורש אישור מפורש ומה עדיין לא פעיל אוטומטית',
    targetView: 'capabilities',
    steps: [
      'דורש אישור מפורש: השהיה/הפעלה של הבוט, שליחה חוזרת ידנית של התראה, ביצוע הקפאת מנוי, מחיקת מידע ועדכון הצעות ידע.',
      'אישור של מנהל אחד אינו יכול לאשר פעולה שנפתחה על ידי המנהל השני.',
      'עדיין לא מחובר אוטומטית: אימות חיובים חי מול Grow, איתור/הפקת קבלות מול Morning (חשבונית ירוקה), ותנאי הסדר ל-UpApp/Freefit — הבוט מציין זאת בכנות ומפנה לצוות.',
    ],
  },
];

function FourStepDot({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1 min-w-[78px]">
      {ok ? (
        <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-label={`${label}: כן`} />
      ) : (
        <XCircle className="w-4 h-4 text-slate-600" aria-label={`${label}: לא`} />
      )}
      <span className={`text-[11px] text-center leading-tight ${ok ? 'text-emerald-300' : 'text-slate-500'}`}>
        {label}
      </span>
    </div>
  );
}

export function HandoverGuideView({ onNavigate }: HandoverGuideViewProps) {
  const [data, setData] = useState<ReadinessData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('integrations');

  const loadReadiness = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getHandoverReadiness();
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת נתוני המוכנות למסירה');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReadiness();
  }, [loadReadiness]);

  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title="מוכנות ומדריך מסירה למאיה"
        description="תמונת מצב אמינה של כל החיבורים (בארבעה שלבים נפרדים), בדיקת מוכנות חיה, יעדים עסקיים ומדריך הפעלה פשוט בעברית."
        icon={ClipboardCheck}
        actions={
          <button
            type="button"
            onClick={() => void loadReadiness()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800/80 border border-slate-700/80 text-slate-200 text-xs font-semibold hover:bg-slate-700/80 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            רענן מצב
          </button>
        }
      />

      {error && <InlineBanner type="error" text={error} onDismiss={() => setError(null)} />}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/80 pb-3">
        {(
          [
            { key: 'integrations', label: 'אינטגרציות (4 שלבים)', icon: ShieldCheck },
            { key: 'readiness', label: 'מוכנות ויעדים עסקיים', icon: Target },
            { key: 'guide', label: 'מדריך הפעלה למאיה', icon: BookOpenCheck },
          ] as Array<{ key: TabKey; label: string; icon: typeof ShieldCheck }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                active
                  ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                  : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: 4-Stage Integrations Matrix */}
      {activeTab === 'integrations' && (
        <div className="space-y-4">
          <InlineBanner
            type="info"
            text='חשוב: קיום מפתח API אינו מעיד שהחיבור אומת. הטבלה מפרידה בין ארבעה מצבים שונים: מפתח מוגדר, חיבור אומת, מידע נשלף בהצלחה ופעולה עסקית בוצעה בהצלחה.'
          />

          <div className="grid grid-cols-1 gap-3">
            {(data?.integrations ?? []).map((item) => (
              <div
                key={item.id}
                className="rounded-2xl bg-slate-900/70 border border-slate-800/80 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-sm font-bold text-white">{item.name}</h3>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                        item.businessActionVerified
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : item.connectionVerified
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            : item.keyConfigured
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {item.statusSummary}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">{item.role}</p>
                  {item.blocker && (
                    <p className="text-xs text-amber-300/90 flex items-start gap-1.5 pt-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{item.blocker}</span>
                    </p>
                  )}
                  {item.lastVerifiedAt && (
                    <p className="text-[11px] text-slate-500 font-mono">
                      אימות/סנכרון אחרון: {new Date(item.lastVerifiedAt).toLocaleString('he-IL')}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-start lg:justify-end gap-3 bg-slate-950/50 border border-slate-800/70 rounded-xl px-3 py-2.5 shrink-0">
                  <FourStepDot ok={item.keyConfigured} label="מפתח מוגדר" />
                  <FourStepDot ok={item.connectionVerified} label="חיבור אומת" />
                  <FourStepDot ok={item.dataFetchedSuccessfully} label="מידע נשלף" />
                  <FourStepDot ok={item.businessActionVerified} label="פעולה אומתה" />
                </div>
              </div>
            ))}

            {!loading && !data && !error && (
              <p className="text-sm text-slate-400">לא נמצאו נתוני מוכנות.</p>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Readiness Checklist & Business Goals */}
      {activeTab === 'readiness' && data && (
        <div className="space-y-6">
          {/* KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label="יכולות ממומשות (מפת יכולות)"
              value={`${data.capabilitiesSummary.implementedTotal}/${data.capabilitiesSummary.total}`}
              sublabel={`${data.capabilitiesSummary.counts.planned} פריטים עדיין מתוכננים`}
              tone="teal"
              onClick={() => onNavigate('capabilities')}
            />
            <KpiCard
              label="שיחות ממתינות לטיפול"
              value={data.metrics.waitingConversations}
              sublabel={`מתוך ${data.metrics.activeConversations} שיחות פעילות`}
              tone={data.metrics.waitingConversations > 0 ? 'amber' : 'emerald'}
              onClick={() => onNavigate('conversations')}
            />
            <KpiCard
              label="התראות כושלות פתוחות"
              value={data.metrics.failedAlerts}
              sublabel={`${data.metrics.configuredManagerRecipients} מנהלים מורשים מוגדרים`}
              tone={data.metrics.failedAlerts > 0 ? 'red' : 'emerald'}
              onClick={() => onNavigate('alerts')}
            />
            <KpiCard
              label="משימות פתוחות"
              value={data.metrics.openTasks}
              sublabel={`${data.metrics.overdueTasks} באיחור`}
              tone={data.metrics.overdueTasks > 0 ? 'amber' : 'default'}
              onClick={() => onNavigate('tasks')}
            />
          </div>

          {/* Business Goals — strictly framed as targets, never achieved results */}
          <div className="rounded-2xl bg-slate-900/70 border border-slate-800/80 p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="font-display text-sm font-bold text-white">יעדים עסקיים למדידה (אינם תוצאות שהושגו)</h2>
              <p className="text-xs text-slate-400">{data.businessGoals.note}</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-1">
                <p className="text-xs text-slate-400">יעד תמיכה במנויים קיימים</p>
                <p className="font-display text-2xl font-bold text-white tabular-nums">
                  {data.businessGoals.existingMembersCurrent ?? 0} / {data.businessGoals.existingMembersTarget}
                </p>
                <p className="text-[11px] text-slate-500">
                  מספר הלקוחות המתועד כרגע בבסיס הנתונים המקומי (עד סנכרון מלא מול Arbox).
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-1">
                <p className="text-xs text-slate-400">יעד מנויים חדשים משלמים בחודש</p>
                <p className="font-display text-2xl font-bold text-white tabular-nums">
                  {data.businessGoals.newPayingMonthlyCurrent ?? 0} / {data.businessGoals.newPayingMonthlyTarget}
                </p>
                <p className="text-[11px] text-slate-500">
                  מחושב אך ורק מלידים שסומנו כהצטרפו החודש במערכת — ללא ניחושים או הערכות.
                </p>
              </div>
            </div>
          </div>

          {/* Checklist */}
          <div className="rounded-2xl bg-slate-900/70 border border-slate-800/80 p-5 space-y-3">
            <h2 className="font-display text-sm font-bold text-white">בדיקות מוכנות חיות לפני מסירה</h2>
            <div className="divide-y divide-slate-800/80">
              {data.checklist.map((item) => (
                <div key={item.id} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    {item.status === 'ready' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : item.status === 'pending' ? (
                      <Clock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="text-sm font-medium text-slate-100">{item.label}</p>
                      <p className="text-xs text-slate-400">{item.detail}</p>
                    </div>
                  </div>
                  {item.linkedView && (
                    <button
                      type="button"
                      onClick={() => onNavigate(item.linkedView as NavSection)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-sky-200 cursor-pointer shrink-0 self-start sm:self-center"
                    >
                      פתח מסך
                      <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Maya's Plain-Language Operational Guide */}
      {activeTab === 'guide' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {GUIDE_SECTIONS.map((sec) => (
            <div
              key={sec.title}
              className="rounded-2xl bg-slate-900/70 border border-slate-800/80 p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <h3 className="font-display text-sm font-bold text-white">{sec.title}</h3>
                <ul className="space-y-2 text-xs text-slate-300 leading-relaxed">
                  {sec.steps.map((step, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-md bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {i + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </div>
              {sec.targetView && (
                <button
                  type="button"
                  onClick={() => onNavigate(sec.targetView!)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 hover:text-sky-200 self-start cursor-pointer"
                >
                  עבור למסך המתאים
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {data && (
        <p className="text-[11px] text-slate-500 font-mono">
          עודכן לאחרונה: {new Date(data.generatedAt).toLocaleString('he-IL')}
        </p>
      )}
    </div>
  );
}
