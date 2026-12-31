import type { BotSettings, StudioClassItem } from '../shared/types.ts';

export const STUDIO_NAME = 'No Limits Fitness Club';

export function replaceEmDashesPreservingUrls(text: string): string {
  if (!text || !text.includes('—')) return text;
  return text.replace(/(https?:\/\/\S+)|—/g, (_m, url) => (url ? url : '-'));
}

export const STUDIO_MAPS_URL =
  'https://www.google.com/maps/search/?api=1&query=%D7%91%D7%A2%D7%9C%D7%99+%D7%94%D7%9E%D7%9C%D7%90%D7%9B%D7%94+4%2C+%D7%92%D7%93%D7%A8%D7%94';

export const STUDIO_LOCATION = {
  businessName: STUDIO_NAME,
  address: 'בעלי המלאכה 4, גדרה, ישראל',
  streetAndNumber: 'בעלי המלאכה 4',
  city: 'גדרה',
  country: 'ישראל',
  googleMapsUrl: STUDIO_MAPS_URL,
} as const;

export const LOCATION_BLOCK = [
  `מיקום וכתובת ${STUDIO_NAME}:`,
  `- שם העסק: ${STUDIO_LOCATION.businessName}`,
  `- כתובת: ${STUDIO_LOCATION.address}`,
  `- עיר: ${STUDIO_LOCATION.city}`,
  `- מדינה: ${STUDIO_LOCATION.country}`,
  `- קישור ניווט (Google Maps): ${STUDIO_LOCATION.googleMapsUrl}`,
].join('\n');

export const TRIAL_PRICE_NIS = 50;

export const TRIAL_PAYMENT_URL =
  'https://nolimitsfitnessclub.web.arboxapp.com/group?whitelabel=Arbox&lang=he&location=712&referrer=SITE&filters=%7B%22trial%22%3A%22trial%22%2C%22pageName%22%3A%22group%22%7D';

export function buildTrialPaymentLinkReply(seed = 0, alreadySent = false): string {
  if (alreadySent) {
    const resends = [
      `בכיף, שולח לך שוב את הקישור לאימון הניסיון (${TRIAL_PRICE_NIS} ₪):\n${TRIAL_PAYMENT_URL}`,
      `אין בעיה, הנה הקישור להרשמה ולתשלום על הניסיון (${TRIAL_PRICE_NIS} ₪) פעם נוספת:\n${TRIAL_PAYMENT_URL}`,
    ];
    return resends[Math.abs(seed) % resends.length];
  }
  const intros = [
    `בכיף, הנה הקישור להרשמה ולתשלום על אימון הניסיון (${TRIAL_PRICE_NIS} ₪):`,
    `בשמחה, אפשר להירשם ולשלם על אימון הניסיון (${TRIAL_PRICE_NIS} ₪) מכאן:`,
    `בטח. הנה הקישור לאימון הניסיון (${TRIAL_PRICE_NIS} ₪):`,
  ];
  return `${intros[Math.abs(seed) % intros.length]}\n${TRIAL_PAYMENT_URL}`;
}

export const NEW_CUSTOMER_ONBOARDING_BLOCK = [
  `מדיניות קליטת לקוחות חדשים וקביעת אימונים ב-${STUDIO_NAME}:`,
  '- ברירת מחדל: כל פנייה לגבי התחלת אימונים, קביעת אימון, הגעה או התנסות היא מלקוח חדש שעדיין לא התאמן בסטודיו, אלא אם ברור במפורש מהשיחה שהוא כבר מתאמן קיים.',
  `- מול לקוח חדש: אימון ניסיון עולה ${TRIAL_PRICE_NIS} ₪ (לעולם לא בחינם). כשמבקשים קישור תשלום/הרשמה לאימון ניסיון - שלח מיד את הקישור הרשמי בלי שאלות מקדימות ובלי תפריט מסלולים:`,
  `  ${TRIAL_PAYMENT_URL}`,
  '- איסור מוחלט: לעולם אל תאמר ללקוח חדש "פשוט תגיע", אל תמציא קישורי תשלום אחרים, ואל תטען שהתשלום התקבל או ששריינת מקום לפני אישור אמיתי מ-Arbox.',
  '- מול לקוח קיים (שמציין במפורש שכבר מתאמן/מנוי אצלנו): אל תציע שוב אימון ניסיון; ציין בחום שהבוט לא משריין מקומות בפועל והסבר שתיאום אימון נעשה מול צוות הסטודיו.',
].join('\n');

export const WEEKLY_SCHEDULE: Record<string, StudioClassItem[]> = {
  'יום ראשון': [
    { time: '06:00', name: 'אימון פונקציונלי' },
    { time: '08:30', name: 'אימון פונקציונלי' },
    { time: '17:30', name: 'אימון כוח' },
    { time: '18:30', name: 'OPEN GYM' },
    { time: '19:00', name: 'אימון פונקציונלי' },
    { time: '20:00', name: 'אימון כוח' },
  ],
  'יום שני': [
    { time: '08:30', name: 'אימון פונקציונלי' },
    { time: '18:00', name: 'טאבאטה' },
    { time: '19:00', name: 'אימון פונקציונלי' },
  ],
  'יום שלישי': [
    { time: '06:00', name: 'אימון פונקציונלי' },
    { time: '08:30', name: 'אימון פונקציונלי' },
    { time: '17:30', name: 'אימון פונקציונלי' },
    { time: '18:30', name: 'OPEN GYM' },
    { time: '19:00', name: 'קיקבוקס / כוח וגומיות' },
    { time: '20:00', name: 'אימון כוח' },
  ],
  'יום רביעי': [
    { time: '06:00', name: 'פילאטיס' },
    { time: '07:00', name: 'פילאטיס' },
    { time: '08:30', name: 'אימון פונקציונלי' },
    { time: '18:00', name: 'עיצוב ישבן ובטן' },
    { time: '19:30', name: 'כוח תחנות' },
  ],
  'יום חמישי': [
    { time: '06:00', name: 'אימון כוח' },
    { time: '08:30', name: 'אימון פונקציונלי' },
    { time: '18:00', name: 'קיקבוקס ושקי איגרוף' },
    { time: '19:30', name: 'אימון כוח' },
  ],
  'יום שישי': [
    { time: '08:30', name: 'אימון פונקציונלי' },
    { time: '13:00', name: 'אימון כוח' },
  ],
  'יום שבת': [],
};

export const PRICING_BLOCK = [
  `מחירון ${STUDIO_NAME} (סטודיו לאימונים):`,
  '- מנוי חודשי: 410 ₪ לחודש (UNLIMITED)',
  '- מנוי תלת-חודשי: 385 ₪ לחודש (UNLIMITED)',
  '- מנוי חצי-שנתי: 360 ₪ לחודש (UNLIMITED)',
  '- מנוי שנתי: 335 ₪ לחודש (UNLIMITED)',
  '- כרטיסיית 10 כניסות: 450 ₪ (תוקף 3 חודשים)',
  '- אימון ניסיון: 50 ₪',
  '- כל המנויים מתבצעים בהוראת קבע מתחדשת שאינה תופסת מסגרת אשראי.',
].join('\n');

export function formatDaySchedule(dayName: string): string {
  const items = WEEKLY_SCHEDULE[dayName];
  if (!items) return '';
  if (items.length === 0) {
    return `${dayName}: אין אימונים בלוח השבועי.`;
  }
  const lines = items.map((item) => `${item.time} – ${item.name}`);
  return `${dayName}:\n${lines.join('\n')}`;
}

export function formatFullScheduleCompact(): string {
  return Object.keys(WEEKLY_SCHEDULE)
    .map((day) => formatDaySchedule(day))
    .join('\n\n');
}

export type StudioInfoSubType =
  | 'overview'
  | 'classes'
  | 'unique'
  | 'who_fits'
  | 'first_workout'
  | 'hours'
  | 'missing_facility';

export const STUDIO_CLASS_TYPES = [
  'אימון פונקציונלי',
  'אימוני כוח וכוח תחנות',
  'פילאטיס',
  'קיקבוקס ושקי איגרוף / כוח וגומיות',
  'טאבאטה',
  'עיצוב ישבן ובטן',
  'OPEN GYM',
] as const;

export const STUDIO_OVERVIEW_BLOCK = [
  `מידע מאומת על ${STUDIO_NAME} (סטודיו לאימונים - לא חדר כושר):`,
  `- כתובת: ${STUDIO_LOCATION.address}`,
  `- סוגי אימונים בלוח השבועי: ${STUDIO_CLASS_TYPES.join(', ')}.`,
  '- ימי אימון בלוח השבועי: ראשון עד שישי (בוקר, ערב ושישי). בשבת אין אימונים בלוח.',
  '- חשוב: אל תציג מחירים או פירוט שעות אם הלקוח לא שאל עליהם, ואל תמציא פרטים שלא מופיעים כאן (כמו חניה, מקלחות, לוקרים, מזגן, ציוד מפורט, אורך שיעור בדקות, מספר אנשים קבוע בקבוצה או שעות קבלה כלליות).',
].join('\n');

export type StudioPlanId =
  | 'monthly'
  | 'quarterly'
  | 'half_year'
  | 'annual'
  | 'ten_pass'
  | 'trial';

export interface VerifiedPlanMeta {
  id: StudioPlanId;
  labelHe: string;
  shortLabelHe: string;
  priceNis: number;
  commitmentMonths: number | null;
  isRecurringUnlimited: boolean;
  validityNoteHe?: string;
}

export const VERIFIED_PLAN_PRICING: Record<StudioPlanId, VerifiedPlanMeta> = {
  monthly: {
    id: 'monthly',
    labelHe: 'מנוי חודשי',
    shortLabelHe: 'חודשי',
    priceNis: 410,
    commitmentMonths: 1,
    isRecurringUnlimited: true,
  },
  quarterly: {
    id: 'quarterly',
    labelHe: 'מנוי תלת-חודשי',
    shortLabelHe: 'תלת-חודשי',
    priceNis: 385,
    commitmentMonths: 3,
    isRecurringUnlimited: true,
  },
  half_year: {
    id: 'half_year',
    labelHe: 'מנוי חצי-שנתי',
    shortLabelHe: 'חצי-שנתי',
    priceNis: 360,
    commitmentMonths: 6,
    isRecurringUnlimited: true,
  },
  annual: {
    id: 'annual',
    labelHe: 'מנוי שנתי',
    shortLabelHe: 'שנתי',
    priceNis: 335,
    commitmentMonths: 12,
    isRecurringUnlimited: true,
  },
  ten_pass: {
    id: 'ten_pass',
    labelHe: 'כרטיסיית 10 כניסות',
    shortLabelHe: 'כרטיסיית 10 כניסות',
    priceNis: 450,
    commitmentMonths: null,
    isRecurringUnlimited: false,
    validityNoteHe: 'תוקף 3 חודשים',
  },
  trial: {
    id: 'trial',
    labelHe: 'אימון ניסיון',
    shortLabelHe: 'אימון ניסיון',
    priceNis: 50,
    commitmentMonths: null,
    isRecurringUnlimited: false,
    validityNoteHe: 'חד-פעמי',
  },
};

function formatNis(amount: number): string {
  return `${Math.round(amount).toLocaleString('en-US')} ₪`;
}

export interface PlanCostCalculation {
  planId: StudioPlanId;
  monthlyPriceNis: number;
  months: number;
  totalNis: number;
  monthlySavingsVsMonthlyNis: number;
  periodSavingsVsMonthlyNis: number;
  formattedReply: string;
}

export function calculateStudioPlanCost(
  planId: StudioPlanId,
  customMonths?: number
): PlanCostCalculation | null {
  const meta = VERIFIED_PLAN_PRICING[planId];
  if (!meta) return null;
  if (planId === 'trial') {
    return {
      planId,
      monthlyPriceNis: meta.priceNis,
      months: 1,
      totalNis: meta.priceNis,
      monthlySavingsVsMonthlyNis: 0,
      periodSavingsVsMonthlyNis: 0,
      formattedReply: `אימון ניסיון חד-פעמי עולה ${formatNis(meta.priceNis)}.`,
    };
  }
  if (planId === 'ten_pass') {
    return {
      planId,
      monthlyPriceNis: meta.priceNis,
      months: 3,
      totalNis: meta.priceNis,
      monthlySavingsVsMonthlyNis: 0,
      periodSavingsVsMonthlyNis: 0,
      formattedReply: `כרטיסיית 10 כניסות עולה ${formatNis(meta.priceNis)} (${formatNis(meta.priceNis / 10)} לאימון, תוקף 3 חודשים).`,
    };
  }
  const months = customMonths ?? meta.commitmentMonths ?? 1;
  const totalNis = meta.priceNis * months;
  const baseMonthly = VERIFIED_PLAN_PRICING.monthly.priceNis;
  const monthlySavings = baseMonthly - meta.priceNis;
  const periodSavings = monthlySavings * months;
  const mathExpr =
    months > 1 ? `${meta.priceNis} × ${months} = ${formatNis(totalNis)}` : formatNis(totalNis);
  const savingsNote =
    monthlySavings > 0
      ? ` (חיסכון של ${formatNis(monthlySavings)} לחודש / ${formatNis(periodSavings)} ל-${months} חודשים לעומת חודשי רגיל ב-${formatNis(baseMonthly)})`
      : '';
  return {
    planId,
    monthlyPriceNis: meta.priceNis,
    months,
    totalNis,
    monthlySavingsVsMonthlyNis: monthlySavings,
    periodSavingsVsMonthlyNis: periodSavings,
    formattedReply: `${meta.labelHe} (UNLIMITED): ${mathExpr}${savingsNote}.`,
  };
}

export interface PlanComparisonResult {
  planA: StudioPlanId;
  planB: StudioPlanId;
  monthlyDiffNis: number;
  equalPeriodMonths: number | null;
  equalPeriodDiffNis: number | null;
  formattedReply: string;
}

export function compareStudioPlans(
  planA: StudioPlanId,
  planB: StudioPlanId,
  requestedPeriodMonths?: number
): PlanComparisonResult | null {
  if (planA === planB) return null;
  const metaA = VERIFIED_PLAN_PRICING[planA];
  const metaB = VERIFIED_PLAN_PRICING[planB];
  if (!metaA || !metaB) return null;

  // Order recurring plans from shorter commitment (higher price) to longer commitment (lower price)
  if (metaA.isRecurringUnlimited && metaB.isRecurringUnlimited) {
    const shorter =
      (metaA.commitmentMonths ?? 0) <= (metaB.commitmentMonths ?? 0) ? metaA : metaB;
    const longer = shorter.id === metaA.id ? metaB : metaA;
    const monthlyDiff = Math.abs(shorter.priceNis - longer.priceNis);
    const shortMonths = shorter.commitmentMonths ?? 1;
    const periodMonths = requestedPeriodMonths && requestedPeriodMonths > 0
      ? requestedPeriodMonths
      : shortMonths > 1
        ? shortMonths
        : null;
    const periodDiff = periodMonths ? monthlyDiff * periodMonths : null;
    const periodText =
      periodMonths && periodDiff !== null
        ? requestedPeriodMonths
          ? ` בהשוואת ${periodMonths} חודשים לפי המחירים החודשיים, ההפרש הוא ${formatNis(periodDiff)}.`
          : ` על פני ${periodMonths} חודשים לפי המחירים החודשיים, מדובר בהפרש של ${formatNis(periodDiff)}.`
        : '';

    const assumptionNote =
      periodMonths && shortMonths < periodMonths
        ? ' (חישוב תיאורטי לפי המחירים החודשיים - המסלולים שונים באורך ההתחייבות)'
        : '';

    const commitmentNote =
      longer.commitmentMonths !== shorter.commitmentMonths
        ? ` ב${longer.labelHe} המחיר החודשי נמוך יותר, אבל תקופת ההתחייבות ארוכה יותר (${longer.commitmentMonths} חודשים לעומת ${shorter.commitmentMonths === 1 ? 'חודש' : `${shorter.commitmentMonths} חודשים`}).`
        : '';

    return {
      planA: shorter.id,
      planB: longer.id,
      monthlyDiffNis: monthlyDiff,
      equalPeriodMonths: periodMonths,
      equalPeriodDiffNis: periodDiff,
      formattedReply: `${shorter.labelHe} עולה ${formatNis(shorter.priceNis)} לחודש, ו${longer.labelHe} ${formatNis(longer.priceNis)} לחודש - הפרש של ${formatNis(monthlyDiff)} לחודש.${periodText}${assumptionNote}${commitmentNote}`,
    };
  }

  // Punch card vs recurring unlimited plan
  if (metaA.id === 'ten_pass' || metaB.id === 'ten_pass') {
    const pass = metaA.id === 'ten_pass' ? metaA : metaB;
    const sub = metaA.id === 'ten_pass' ? metaB : metaA;
    const perClassPass = pass.priceNis / 10;
    return {
      planA: pass.id,
      planB: sub.id,
      monthlyDiffNis: Math.abs(pass.priceNis - sub.priceNis),
      equalPeriodMonths: null,
      equalPeriodDiffNis: null,
      formattedReply: `${pass.labelHe} עולה ${formatNis(pass.priceNis)} (${formatNis(perClassPass)} לאימון, תוקף 3 חודשים), לעומת ${sub.labelHe} (UNLIMITED) ב-${formatNis(sub.priceNis)} לחודש. אם מגיעים בערך פעם בשבוע ומעדיפים גמישות בלי הוראת קבע - הכרטיסייה משתלמת; לפעמיים בשבוע ויותר המנוי החודשי נותן עלות נמוכה יותר לאימון.`,
    };
  }

  // Trial vs any plan
  const trial = metaA.id === 'trial' ? metaA : metaB;
  const other = trial.id === metaA.id ? metaB : metaA;
  return {
    planA: trial.id,
    planB: other.id,
    monthlyDiffNis: Math.abs(other.priceNis - trial.priceNis),
    equalPeriodMonths: null,
    equalPeriodDiffNis: null,
    formattedReply: `אימון ניסיון הוא חד-פעמי ב-${formatNis(trial.priceNis)} כדי להכיר את הסטודיו לפני בחירת מסלול. ${other.labelHe} עולה ${formatNis(other.priceNis)}${other.isRecurringUnlimited ? ' לחודש (UNLIMITED)' : other.validityNoteHe ? ` (${other.validityNoteHe})` : ''}.`,
  };
}

export function buildStudioInfoAnswer(subType: StudioInfoSubType, variantSeed = 0): string {
  switch (subType) {
    case 'classes':
      return variantSeed % 2 === 0
        ? [
            'אלו האימונים המרכזיים אצלנו בסטודיו:',
            '• אימון פונקציונלי',
            '• אימוני כוח ותחנות',
            '• פילאטיס',
            '• קיקבוקס וטאבאטה',
            '',
            'יש סגנון או יום שתרצה לבדוק?',
          ].join('\n')
        : [
            'יש אצלנו מגוון סגנונות בקבוצות:',
            '• כוח ופונקציונלי',
            '• פילאטיס ועיצוב',
            '• קיקבוקס וטאבאטה',
            '• OPEN GYM',
            '',
            'מה הכי מעניין אותך?',
          ].join('\n');
    case 'unique':
      return [
        'ב-No Limits בגדרה יש הכל במקום אחד - מאימוני כוח ופונקציונלי ועד פילאטיס, קיקבוקס וטאבאטה.',
        '',
        'הלוח מגוון לאורך השבוע כדי שתוכל לבחור את הסגנון שמתאים לך.',
        '',
        'מה הסגנון שאתה מחפש?',
      ].join('\n');
    case 'who_fits':
      return [
        'הסטודיו מתאים גם למתחילים וגם למתאמנים מנוסים.',
        '',
        'יש שילוב של שיעורים רגועים יותר כמו פילאטיס ועיצוב, לצד אימוני כוח, פונקציונלי וקיקבוקס.',
      ].join('\n');
    case 'first_workout':
      return [
        `פעם ראשונה מתחילים באימון ניסיון חד-פעמי (${TRIAL_PRICE_NIS} ₪).`,
        '',
        'פרטים כמו ציוד או משך מדויק של שיעור אין לי כאן במדויק - אפשר לבדוק מול הצוות אם תרצה.',
      ].join('\n');
    case 'hours':
      return [
        'האימונים מתקיימים בימים ראשון עד שישי:',
        '• בוקר: מ-06:00 או 08:30 (תלוי ביום)',
        '• ערב: 17:30–20:00 (א׳–ה׳)',
        '• שישי: 08:30 ו-13:00',
        '',
        'אין לי כאן שעות קבלה כלליות מעבר ללוח האימונים. איזה יום או טווח שעות נוח לך?',
      ].join('\n');
    case 'missing_facility':
      return 'את הפרט הזה אין לי כאן במדויק, ואני לא רוצה לנחש. אפשר לברר מול צוות הסטודיו אם תרצה.';
    case 'overview':
    default:
      return variantSeed % 2 === 0
        ? [
            'No Limits הוא סטודיו לאימונים בגדרה עם שילוב של סגנונות בקבוצות:',
            '• כוח ופונקציונלי',
            '• פילאטיס ועיצוב',
            '• קיקבוקס וטאבאטה',
            '',
            'רוצה לשמוע על השעות, המחירים או אימון ספציפי?',
          ].join('\n')
        : [
            'אנחנו No Limits - סטודיו לאימונים בגדרה במגוון סגנונות:',
            '• אימון פונקציונלי וכוח',
            '• פילאטיס',
            '• קיקבוקס וטאבאטה',
            '',
            'מה הכי מעניין אותך לבדוק קודם - שעות, מחירים או מיקום?',
          ].join('\n');
  }
}

export function buildFocusedBusinessKnowledge(params: {
  topic: string;
  activeDay: string | null;
  settings: BotSettings;
  explicitFullCatalog?: boolean;
}): string {
  const parts: string[] = [
    `עסק: ${STUDIO_NAME} (סטודיו לאימונים – תמיד התייחס כ"סטודיו" ולעולם לא כ"מועדון כושר" או "חדר כושר").`,
  ];

  const includeFull = Boolean(params.explicitFullCatalog);

  if (params.topic === 'girls_fitness') {
    parts.push(GIRLS_FITNESS_BLOCK);
    parts.push(LOCATION_BLOCK);
  } else if (params.topic === 'personal_training') {
    parts.push(PERSONAL_TRAINING_POLICY_BLOCK);
  } else if (params.topic === 'location') {
    parts.push(LOCATION_BLOCK);
  } else if (params.topic === 'studio_info') {
    parts.push(`מיקום בקצרה: ${STUDIO_LOCATION.city} (${STUDIO_LOCATION.streetAndNumber}).`);
    parts.push(STUDIO_OVERVIEW_BLOCK);
    if (includeFull) {
      parts.push(PRICING_BLOCK);
      parts.push(NEW_CUSTOMER_ONBOARDING_BLOCK);
      parts.push(formatFullScheduleCompact());
    }
  } else if (params.topic === 'pricing') {
    parts.push(PRICING_BLOCK);
    parts.push(NEW_CUSTOMER_ONBOARDING_BLOCK);
  } else if (params.topic === 'registration_request') {
    parts.push(NEW_CUSTOMER_ONBOARDING_BLOCK);
    parts.push('אימון ניסיון חד-פעמי: 50 ₪.');
    if (params.activeDay) {
      parts.push(formatDaySchedule(params.activeDay));
    }
  } else if (params.topic === 'existing_member_booking') {
    if (params.activeDay) {
      parts.push(formatDaySchedule(params.activeDay));
    } else {
      parts.push(formatFullScheduleCompact());
    }
  } else if (params.topic === 'schedule' && params.activeDay) {
    parts.push(formatDaySchedule(params.activeDay));
  } else if (params.topic === 'schedule') {
    parts.push(formatFullScheduleCompact());
  } else {
    parts.push(STUDIO_OVERVIEW_BLOCK);
    parts.push(LOCATION_BLOCK);
    if (includeFull) {
      parts.push(PRICING_BLOCK);
      parts.push(NEW_CUSTOMER_ONBOARDING_BLOCK);
    }
    if (params.activeDay) {
      parts.push(formatDaySchedule(params.activeDay));
    } else if (includeFull) {
      parts.push(formatFullScheduleCompact());
    }
  }

  // Include compact unique lines from custom settings if trainer added extra rules/hours not already covered
  if (params.settings.personality.trim()) {
    parts.push(`סגנון דיבור: ${params.settings.personality.trim().slice(0, 400)}`);
  }

  return parts.join('\n\n');
}

export const GIRLS_FITNESS_PRICE_NIS = 250;
export const GIRLS_FITNESS_TRIAL_PRICE_NIS = 50;

export const GIRLS_FITNESS_SERVICE = {
  name: 'אימוני כושר לילדות',
  audience: 'ילדות בכיתות ד׳–ו׳',
  day: 'יום שני',
  time: '17:00',
  duration: '50 דקות',
  monthlyPriceNis: GIRLS_FITNESS_PRICE_NIS,
  paymentMethod: 'הוראת קבע',
  trialPriceNis: GIRLS_FITNESS_TRIAL_PRICE_NIS,
  locationShort: 'NO LIMITS, גדרה',
  address: `${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city}`,
  character: 'קבוצה קטנה, מהנה, מקצועית ומעצימה',
  highlights: [
    'אימוני כוח המותאמים לגיל',
    'שיפור קואורדינציה ושיווי משקל',
    'פעילות גופנית מותאמת גיל',
    'חיזוק הביטחון העצמי ותחושת המסוגלות',
    'יצירת חברויות ואהבה לתנועה ולספורט',
  ],
  trialNote:
    'אם הילדה מצטרפת לאחר אימון הניסיון, עלות אימון הניסיון (50 ₪) מתקזזת ממחיר המנוי בהתאם לתנאים שנמסרו.',
  parentPrivacyNote:
    'לצורך הרשמה, השארת פרטי קשר או בדיקת מקום פנוי יש לפנות דרך הורה או אפוטרופוס מול צוות הסטודיו.',
} as const;

export const GIRLS_FITNESS_BLOCK = [
  `שירות: ${GIRLS_FITNESS_SERVICE.name} (נפרד לחלוטין ממסלולי המבוגרים!).`,
  `קהל יעד: ${GIRLS_FITNESS_SERVICE.audience}.`,
  `יום ושעה: ${GIRLS_FITNESS_SERVICE.day} בשעה ${GIRLS_FITNESS_SERVICE.time} (משך: ${GIRLS_FITNESS_SERVICE.duration}).`,
  `מחיר: ${GIRLS_FITNESS_SERVICE.monthlyPriceNis} ₪ לחודש (${GIRLS_FITNESS_SERVICE.paymentMethod}).`,
  `אימון ניסיון: ${GIRLS_FITNESS_SERVICE.trialPriceNis} ₪. ${GIRLS_FITNESS_SERVICE.trialNote}`,
  `מיקום: ${GIRLS_FITNESS_SERVICE.address}.`,
  `אופי האימון: ${GIRLS_FITNESS_SERVICE.character}.`,
  `תכנים: ${GIRLS_FITNESS_SERVICE.highlights.join(', ')}.`,
  'חוקי בטיחות ופרטיות חובה:',
  '- אסור לעולם לערבב מחירי מבוגרים (410/385/360/335/450 ₪) בתשובה על אימוני כושר לילדות!',
  '- אסור להמציא ימים, שעות, גילאים נוספים, הנחות, מספר מקומות פנויים או תנאי רישום שלא אומתו.',
  '- אסור לבקש מילדות פרטים אישיים רגישים. כל רישום, בדיקת מקום או פרטי קשר עוברים דרך הורה או אפוטרופוס וצוות הסטודיו.',
].join('\n');

export const PERSONAL_TRAINING_HANDOFF_SUCCESS_REPLY =
  'בשמחה! בנושא אימונים אישיים מאיה מטפלת ישירות בפניות, כדי שתוכלו לקבל את כל הפרטים ולהבין מה הכי מתאים לכם. העברתי את הפנייה שלך אליה.';

export const PERSONAL_TRAINING_HANDOFF_FAILURE_REPLY =
  'קיבלתי את הפנייה שלך בנושא אימונים אישיים - מאיה מטפלת בפניות האלו ישירות. כרגע יש תקלה זמנית בהעברת ההודעה אליה ולכן ההעברה עדיין לא הושלמה בפועל. עצרתי את המענה האוטומטי כדי שלא תקבל מידע חלקי, והמערכת תנסה להעביר את ההתראה אליה שוב.';

export const PERSONAL_TRAINING_POLICY_BLOCK = [
  'כלל חובה - אימונים אישיים:',
  '- מאיה (בעלת הסטודיו) מטפלת ישירות בכל פנייה בנושא אימונים אישיים / מאמן אישי / אימון פרטי / 1 על 1.',
  '- אסור לבוט למכור, לתמחר או לתאם אימון אישי בעצמו.',
  '- אסור להמציא מחירים, חבילות, זמינות של מאיה, שעות פעילות, מספר מפגשים או זמני חזרה.',
  '- אסור לטעון שההעברה בוצעה אם לא בוצעה בפועל שליחת התראה מאומתת.',
].join('\n');

export type GirlsFitnessSubType =
  | 'price'
  | 'schedule'
  | 'duration'
  | 'trial'
  | 'content'
  | 'age_fit'
  | 'location'
  | 'payment'
  | 'registration'
  | 'spots_or_availability'
  | 'overview'
  | 'full';

export function buildGirlsFitnessAnswer(
  subType: GirlsFitnessSubType,
  options?: { askedGrade?: string | null; seed?: number }
): string {
  const s = GIRLS_FITNESS_SERVICE;
  const askedGrade = options?.askedGrade ?? null;
  const seed = options?.seed ?? 0;

  switch (subType) {
    case 'price':
      return `אימוני כושר לילדות עולים ${s.monthlyPriceNis} ₪ לחודש (${s.paymentMethod}).\nרוצה לשמוע גם על אימון הניסיון או על היום והשעה?`;
    case 'payment':
      return `כרגע אין כאן קישור תשלום ישיר לאימוני כושר לילדות.\nהמחיר הוא ${s.monthlyPriceNis} ₪ לחודש ב${s.paymentMethod} (אימון ניסיון ${s.trialPriceNis} ₪ שמתקזז בהצטרפות).\nלתיאום ותשלום דרך הורה או אפוטרופוס - תרצה שאעביר את הפנייה לנציג אנושי?`;
    case 'schedule':
      return `אימוני כושר לילדות מתקיימים ב${s.day} בשעה ${s.time} (משך האימון: ${s.duration}).\nרוצה שאספר גם על המחיר או על מה עושים באימון?`;
    case 'duration':
      return `כל אימון כושר לילדות נמשך ${s.duration}, ומתקיים ב${s.day} בשעה ${s.time}.`;
    case 'trial':
      return `אימון ניסיון לילדות עולה ${s.trialPriceNis} ₪.\nאם הילדה מצטרפת לאחר אימון הניסיון, עלות אימון הניסיון מתקזזת ממחיר המנוי בהתאם לתנאים שנמסרו.\nלתיאום אימון ניסיון דרך הורה או אפוטרופוס - תרצה שאעביר את הפנייה לנציג אנושי?`;
    case 'content':
      return [
        `אימוני הכושר לילדות מתקיימים ב${s.character} וכוללים:`,
        '• אימוני כוח מותאמים לגיל',
        '• שיפור קואורדינציה ושיווי משקל',
        '• חיזוק הביטחון העצמי ותחושת המסוגלות',
        '• יצירת חברויות ואהבה לתנועה ולספורט',
        '',
        'רוצה לשמוע על המחיר או על אימון הניסיון?',
      ].join('\n');
    case 'age_fit': {
      if (askedGrade === 'ד' || askedGrade === 'ה' || askedGrade === 'ו') {
        return `כן! אימוני הכושר לילדות מיועדים במיוחד ל${s.audience}, כך שכיתה ${askedGrade}׳ מתאימה בדיוק לקבוצה.\nהאימון מתקיים ב${s.day} בשעה ${s.time} (${s.duration}). רוצה לשמוע על המחיר או על אימון הניסיון?`;
      }
      if (askedGrade === 'נוער') {
        return `כרגע הקבוצה שיש לי עליה מידע מאומת היא ${s.name} ל${s.audience} בלבד (${s.day} ב-${s.time}, ${s.duration}, ${s.monthlyPriceNis} ₪ לחודש).\nלגבי התאמה לנוער או לנערות בגילאים מבוגרים יותר - אין לי מידע מאומת כאן, והכי בטוח לבדוק מול הצוות. תרצה שאעביר אליהם את הפנייה?`;
      }
      if (askedGrade) {
        return `הקבוצה שיש לי עליה מידע מאומת כרגע היא ל${s.audience} בלבד.\nלגבי התאמה לכיתה ${askedGrade}׳ או קבוצות אחרות, אין לי מידע מאומת כאן - הכי בטוח לבדוק מול צוות הסטודיו (דרך הורה או אפוטרופוס). תרצה שאעביר אליהם את הפנייה?`;
      }
      return `אימוני הכושר לילדות מיועדים ל${s.audience}, ב${s.character}.\nרוצה לבדוק גם את היום, השעה או המחיר?`;
    }
    case 'location':
      return `אימוני הכושר לילדות מתקיימים ב-${s.locationShort}, כתובת: ${s.address}.\n${STUDIO_LOCATION.googleMapsUrl}`;
    case 'registration':
      return [
        `שמחים על ההתעניינות באימוני כושר לילדות (${s.audience})!`,
        'כדי לשמור על פרטיות ובטיחות, הרישום ותיאום אימון הניסיון מתבצעים דרך הורה או אפוטרופוס מול צוות הסטודיו - אנא אל תשלחו כאן פרטים אישיים של ילדות.',
        'תרצה שאעביר את הפנייה לנציג אנושי להמשך רישום ובדיקת מקום?',
      ].join('\n');
    case 'spots_or_availability':
      return `אין לי כאן מידע בזמן אמת על מספר המקומות הפנויים בקבוצת אימוני כושר לילדות, ואני לא רוצה לנחש.\nבדיקת מקום מתבצעת מול צוות הסטודיו דרך הורה או אפוטרופוס - תרצה שאעביר אליהם את הבקשה?`;
    case 'full':
      return [
        `${s.name} - ${s.audience}`,
        `• יום ושעה: ${s.day}, ${s.time} (${s.duration})`,
        `• מחיר: ${s.monthlyPriceNis} ₪ לחודש (${s.paymentMethod})`,
        `• אימון ניסיון: ${s.trialPriceNis} ₪ (מתקזז ממחיר המנוי בהצטרפות לאחר הניסיון, בהתאם לתנאים שנמסרו)`,
        `• מיקום: ${s.address}`,
        `• אופי האימון: ${s.character} - כוח מותאם גיל, קואורדינציה, שיווי משקל, ביטחון עצמי וחברויות`,
        '',
        'הרשמה ובדיקת מקום נעשות דרך הורה או אפוטרופוס מול צוות הסטודיו. תרצה שאעביר את הפנייה לנציג?',
      ].join('\n');
    case 'overview':
    default:
      return seed % 2 === 0
        ? [
            `כן! יש לנו ${s.name} (${s.audience}) - ${s.character}.`,
            `• מתי: ${s.day} בשעה ${s.time} (${s.duration})`,
            `• איפה: ${s.locationShort}`,
            '',
            'רוצה לשמוע על המחיר, אימון הניסיון או מה עושים באימון?',
          ].join('\n')
        : [
            `ב-No Limits בגדרה יש ${s.name} (${s.audience}).`,
            `האימונים מתקיימים ב${s.day} בשעה ${s.time} (${s.duration}), בקבוצה קטנה, מהנה ומעצימה.`,
            '',
            'מעניין אותך המחיר, אימון הניסיון או תכני האימון?',
          ].join('\n');
  }
}

export const HEALTH_DISCLAIMER_NATURAL =
  'רק חשוב לנו להבהיר שאנחנו סטודיו לאימון ולא גורם רפואי, ולכן לא יכולים לאבחן או לתת ייעוץ רפואי. אם מדובר בכאב חריג או במשהו שמדאיג אותך, מומלץ לפנות לרופא.';

export const HEALTH_POLICY_PROMPT_BLOCK = [
  'הנחיות חובה להודעות בנושא כאבים, פציעות ובריאות:',
  '1. הסטודיו אינו מוסד רפואי, אינו מרפאה ואינו מספק אבחון, טיפול או ייעוץ רפואי.',
  '2. אינך רופא - אסור לך לאבחן בעיות רפואיות או לקבוע אם אדם כשיר להתאמן.',
  '3. כשלקוח מדווח על כאב, פציעה או תסמין חריג - המלץ לפנות לרופא או לגורם רפואי מוסמך בהתאם למצב.',
  '4. בכאב חריג, חזק, מחמיר או תסמינים מדאיגים - המלץ שלא להסתמך על תשובת הסטודיו ולפנות לבדיקה רפואית בהקדם. במקרה חירום יש לפנות לשירותי החירום.',
  '5. נסח את ההבהרה בטבעיות ובתמציתיות - לא להדביק בכל הודעה אזהרה משפטית ארוכה. דוגמה טבעית: "' +
    HEALTH_DISCLAIMER_NATURAL +
    '"',
  '6. אל תציג דוח טכני/תפוסת שיעור בתגובה להודעת כאב או פציעה ואל תמליץ להתאמן דרך כאב.',
].join('\n');

