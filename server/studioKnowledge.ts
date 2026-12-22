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
    `בכיף! 😁 הנה הקישור להרשמה ולתשלום על אימון הניסיון (${TRIAL_PRICE_NIS} ₪):`,
    `בשמחה! 😊 אפשר להירשם ולשלם על אימון הניסיון (${TRIAL_PRICE_NIS} ₪) ישירות מכאן:`,
    `בטח! הנה הקישור לתשלום והרשמה לאימון הניסיון ב-${TRIAL_PRICE_NIS} ₪:`,
    `סגור, שולח לך ישירות — מכאן נרשמים ומשלמים על אימון הניסיון (${TRIAL_PRICE_NIS} ₪):`,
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

export function buildFocusedBusinessKnowledge(params: {
  topic: string;
  activeDay: string | null;
  settings: BotSettings;
}): string {
  const parts: string[] = [
    `עסק: ${STUDIO_NAME} (סטודיו לאימונים – תמיד התייחס כ"סטודיו" ולעולם לא כ"מועדון כושר" או "חדר כושר").`,
    LOCATION_BLOCK,
    NEW_CUSTOMER_ONBOARDING_BLOCK,
  ];

  if (params.topic === 'location') {
    // Location + onboarding blocks already included above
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
