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
  '- ימי אימון בלוח השבועי: ראשון עד שישי (בוקר החל מ-06:00/08:30, ערב בין 17:30–20:00, ושישי ב-08:30 ו-13:00). בשבת אין אימונים בלוח.',
  '- אפשרויות הצטרפות: אימון ניסיון חד-פעמי (50 ₪), כרטיסיית 10 כניסות (450 ₪, תוקף 3 חודשים), או מנויי UNLIMITED (חודשי 410 ₪, תלת-חודשי 385 ₪/חודש, חצי-שנתי 360 ₪/חודש, שנתי 335 ₪/חודש — הוראת קבע ללא תפיסת מסגרת אשראי).',
  '- חשוב: אל תמציא פרטים שלא מופיעים כאן (כמו חניה, מקלחות, לוקרים, מזגן, ציוד מפורט, אורך שיעור בדקות, מספר אנשים קבוע בקבוצה או שעות קבלה כלליות).',
].join('\n');

export function buildStudioInfoAnswer(subType: StudioInfoSubType, variantSeed = 0): string {
  switch (subType) {
    case 'classes':
      return variantSeed % 2 === 0
        ? `יש אצלנו מגוון של אימונים בלוח השבועי: אימון פונקציונלי, אימוני כוח וכוח תחנות, פילאטיס, קיקבוקס (ושקי איגרוף / כוח וגומיות), טאבאטה, עיצוב ישבן ובטן וגם OPEN GYM. מעניין אותך יום מסוים או סוג אימון ספציפי?`
        : `בסטודיו יש אימון פונקציונלי, כוח, כוח תחנות, פילאטיס, קיקבוקס, טאבאטה, עיצוב ישבן ובטן ו-OPEN GYM. אם תרצה לבדוק מתי יש שיעור מסוים, תגיד לי.`;
    case 'unique':
      return `ב-No Limits משלבים באותו סטודיו (בעלי המלאכה 4, גדרה) מגוון רחב של סגנונות — מפונקציונלי וכוח, דרך קיקבוקס וטאבאטה ועד פילאטיס, עיצוב ו-OPEN GYM — עם אימוני בוקר, ערב ושישי, ואפשרות לבחור בין מנויי UNLIMITED לכרטיסיית 10 כניסות. איזה סוג אימונים אתה הכי מחפש?`;
    case 'who_fits':
      return `בגלל שיש בלוח שילוב של פילאטיס, עיצוב, פונקציונלי, כוח, טאבאטה, קיקבוקס ו-OPEN GYM — בשעות בוקר, ערב ושישי — הרבה אנשים מוצאים כאן סגנון שמתאים ללו"ז ולמטרה שלהם. מה הסגנון או המטרה שאתה מחפש?`;
    case 'first_workout':
      return `בפעם הראשונה מתחילים באימון ניסיון חד-פעמי בעלות של ${TRIAL_PRICE_NIS} ₪, שההרשמה והתשלום עליו נעשים דרך הקישור הרשמי שלנו. פרטים כמו מה כדאי להביא או כמה זמן נמשך כל שיעור לא מופיעים לי כאן במדויק — אם תרצה לבדוק את זה מול הצוות, פשוט תגיד.`;
    case 'hours':
      return `לפי לוח האימונים השבועי שלנו: יש אימונים מראשון עד שישי — בבוקר (החל מ-06:00 או 08:30), בערב (בין 17:30 ל-20:00), ובשישי ב-08:30 ו-13:00. בשבת אין אימונים בלוח. לגבי שעות פתיחה או מענה מעבר ללוח האימונים, אין לי כאן שעות כלליות מדויקות.`;
    case 'missing_facility':
      return `את הפרט הזה אין לי כאן במדויק, ואני לא רוצה לנחש. אם זה חשוב לך לבדוק לפני שמגיעים, תרצה שאעביר את השאלה לנציג מהצוות?`;
    case 'overview':
    default:
      return variantSeed % 2 === 0
        ? `No Limits הוא סטודיו לאימונים ברחוב בעלי המלאכה 4, גדרה. יש אצלנו פונקציונלי, אימוני כוח, פילאטיס, קיקבוקס, טאבאטה, עיצוב ישבן ובטן ו-OPEN GYM, בימים ראשון עד שישי (בוקר, ערב ושישי). מה הכי מעניין אותך לדעת — סוגי אימונים, שעות או מסלולים?`
        : `אנחנו סטודיו לאימונים בבעלי המלאכה 4, גדרה. הלוח כולל פונקציונלי, כוח, פילאטיס, קיקבוקס, טאבאטה, עיצוב ישבן ובטן ו-OPEN GYM, לאורך ראשון עד שישי. יש משהו ספציפי שבא לך לבדוק על המקום?`;
  }
}

export function buildFocusedBusinessKnowledge(params: {
  topic: string;
  activeDay: string | null;
  settings: BotSettings;
}): string {
  const parts: string[] = [
    `עסק: ${STUDIO_NAME} (סטודיו לאימונים – תמיד התייחס כ"סטודיו" ולעולם לא כ"מועדון כושר" או "חדר כושר").`,
    LOCATION_BLOCK,
    STUDIO_OVERVIEW_BLOCK,
    NEW_CUSTOMER_ONBOARDING_BLOCK,
  ];

  if (params.topic === 'location' || params.topic === 'studio_info') {
    // Location + overview + onboarding blocks already included above
  } else if (params.topic === 'pricing') {
    parts.push(PRICING_BLOCK);
  } else if (params.topic === 'registration_request') {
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
    parts.push('אימון ניסיון חד-פעמי: 50 ₪.');
  } else if (params.topic === 'schedule') {
    parts.push(formatFullScheduleCompact());
  } else {
    parts.push(PRICING_BLOCK);
    if (params.activeDay) {
      parts.push(formatDaySchedule(params.activeDay));
    } else {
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

