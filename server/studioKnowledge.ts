import type { BotSettings, StudioClassItem } from '../shared/types.ts';

export const STUDIO_NAME = 'No Limits Fitness Club';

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
  `- מול לקוח חדש: אימון ניסיון עולה ${TRIAL_PRICE_NIS} ₪ (לעולם לא בחינם). כשמבקשים קישור תשלום/הרשמה לאימון ניסיון — שלח מיד את הקישור הרשמי בלי שאלות מקדימות ובלי תפריט מסלולים:`,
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
  `מידע מאומת על ${STUDIO_NAME} (סטודיו לאימונים — לא חדר כושר):`,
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
        ? ' (חישוב תיאורטי לפי המחירים החודשיים — המסלולים שונים באורך ההתחייבות)'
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
      formattedReply: `${shorter.labelHe} עולה ${formatNis(shorter.priceNis)} לחודש, ו${longer.labelHe} ${formatNis(longer.priceNis)} לחודש — הפרש של ${formatNis(monthlyDiff)} לחודש.${periodText}${assumptionNote}${commitmentNote}`,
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
      formattedReply: `${pass.labelHe} עולה ${formatNis(pass.priceNis)} (${formatNis(perClassPass)} לאימון, תוקף 3 חודשים), לעומת ${sub.labelHe} (UNLIMITED) ב-${formatNis(sub.priceNis)} לחודש. אם מגיעים בערך פעם בשבוע ומעדיפים גמישות בלי הוראת קבע — הכרטיסייה משתלמת; לפעמיים בשבוע ויותר המנוי החודשי נותן עלות נמוכה יותר לאימון.`,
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
        'ב-No Limits בגדרה יש הכל במקום אחד — מאימוני כוח ופונקציונלי ועד פילאטיס, קיקבוקס וטאבאטה.',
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
        'פרטים כמו ציוד או משך מדויק של שיעור אין לי כאן במדויק — אפשר לבדוק מול הצוות אם תרצה.',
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
            'אנחנו No Limits — סטודיו לאימונים בגדרה במגוון סגנונות:',
            '• אימון פונקציונלי וכוח',
            '• פילאטיס',
            '• קיקבוקס וטאבאטה',
            '',
            'מה הכי מעניין אותך לבדוק קודם — שעות, מחירים או מיקום?',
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

  if (params.topic === 'location') {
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

export const HEALTH_DISCLAIMER_NATURAL =
  'רק חשוב לנו להבהיר שאנחנו סטודיו לאימון ולא גורם רפואי, ולכן לא יכולים לאבחן או לתת ייעוץ רפואי. אם מדובר בכאב חריג או במשהו שמדאיג אותך, מומלץ לפנות לרופא.';

export const HEALTH_POLICY_PROMPT_BLOCK = [
  'הנחיות חובה להודעות בנושא כאבים, פציעות ובריאות:',
  '1. הסטודיו אינו מוסד רפואי, אינו מרפאה ואינו מספק אבחון, טיפול או ייעוץ רפואי.',
  '2. אינך רופא — אסור לך לאבחן בעיות רפואיות או לקבוע אם אדם כשיר להתאמן.',
  '3. כשלקוח מדווח על כאב, פציעה או תסמין חריג — המלץ לפנות לרופא או לגורם רפואי מוסמך בהתאם למצב.',
  '4. בכאב חריג, חזק, מחמיר או תסמינים מדאיגים — המלץ שלא להסתמך על תשובת הסטודיו ולפנות לבדיקה רפואית בהקדם. במקרה חירום יש לפנות לשירותי החירום.',
  '5. נסח את ההבהרה בטבעיות ובתמציתיות — לא להדביק בכל הודעה אזהרה משפטית ארוכה. דוגמה טבעית: "' +
    HEALTH_DISCLAIMER_NATURAL +
    '"',
  '6. אל תציג דוח טכני/תפוסת שיעור בתגובה להודעת כאב או פציעה ואל תמליץ להתאמן דרך כאב.',
].join('\n');

