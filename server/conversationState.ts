import { WEEKLY_SCHEDULE } from './studioKnowledge.ts';
import type {
  ConversationQuestionType,
  ConversationStateRecord,
  StudioClassItem,
} from '../shared/types.ts';

export type PricingPlanKey =
  | 'monthly'
  | 'quarterly'
  | 'half_year'
  | 'annual'
  | 'ten_pass'
  | 'trial'
  | 'payment'
  | 'cheapest'
  | 'all';

const WEEKDAY_MAP: Record<string, string> = {
  Sun: 'יום ראשון',
  Mon: 'יום שני',
  Tue: 'יום שלישי',
  Wed: 'יום רביעי',
  Thu: 'יום חמישי',
  Fri: 'יום שישי',
  Sat: 'יום שבת',
};

const WEEKDAY_ORDER = [
  'יום ראשון',
  'יום שני',
  'יום שלישי',
  'יום רביעי',
  'יום חמישי',
  'יום שישי',
  'יום שבת',
];

export function getIsraelWeekdayName(date = new Date()): string {
  try {
    const short = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jerusalem',
      weekday: 'short',
    }).format(date);
    return WEEKDAY_MAP[short] ?? 'יום ראשון';
  } catch {
    return WEEKDAY_ORDER[date.getDay()] ?? 'יום ראשון';
  }
}

export function getIsraelOffsetWeekdayName(offsetDays: number, date = new Date()): string {
  const todayName = getIsraelWeekdayName(date);
  const idx = WEEKDAY_ORDER.indexOf(todayName);
  const baseIdx = idx >= 0 ? idx : date.getDay();
  return WEEKDAY_ORDER[(baseIdx + offsetDays + 7) % 7];
}

export function normalizeHebrewText(raw: string): string {
  return raw
    .replace(/[\u200E\u200F\u202A-\u202E\u0591-\u05C7]/g, '')
    .replace(/[״""׳']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const DAY_ALIASES: Array<{ day: string; patterns: RegExp[] }> = [
  {
    day: 'יום ראשון',
    patterns: [
      /(?<![א-ת])(?:[בלמוה]?יום\s+|[בלמו]?)ראשון(?![א-ת])/,
      /(?<![א-ת])[בלמו]?יום\s*א'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום שני',
    patterns: [
      /(?<![א-ת])(?:[בלמוה]?יום\s+|[בלמו]?)שני(?![א-ת])/,
      /(?<![א-ת])[בלמו]?יום\s*ב'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום שלישי',
    patterns: [
      /(?<![א-ת])(?:[בלמוה]?יום\s+|[בלמו]?)שלישי(?![א-ת])/,
      /(?<![א-ת])[בלמו]?יום\s*ג'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום רביעי',
    patterns: [
      /(?<![א-ת])(?:[בלמוה]?יום\s+|[בלמו]?)רביעי(?![א-ת])/,
      /(?<![א-ת])[בלמו]?יום\s*ד'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום חמישי',
    patterns: [
      /(?<![א-ת])(?:[בלמוה]?יום\s+|[בלמו]?)חמישי(?![א-ת])/,
      /(?<![א-ת])[בלמו]?יום\s*ה'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום שישי',
    patterns: [
      /(?<![א-ת])(?:[בלמוה]?יום\s+|[בלמו]?)שישי(?![א-ת])/,
      /(?<![א-ת])[בלמו]?יום\s*ו'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום שבת',
    patterns: [/(?<![א-ת])(?:[בלמוה]?יום\s+|[בלמו]?)שבת(?![א-ת])/],
  },
];

export type LocationSubType =
  | 'send_pin'
  | 'directions'
  | 'gedera_confirm'
  | 'landmark_or_area'
  | 'address_only'
  | 'where_general';

export interface ResolvedTurnContext {
  nextState: ConversationStateRecord;
  prevQuestionType: ConversationQuestionType | null;
  prevTopic: string;
  allowGreeting: boolean;
  resolvedClassItem: { day: string; time: string; name: string } | null;
  handoffConfirmedNow: boolean;
  explicitHandoffRequested: boolean;
  isPricingTopic: boolean;
  isScheduleTopic: boolean;
  isLocationTopic: boolean;
  locationSubType: LocationSubType | null;
  isTrialOrBooking: boolean;
  isExistingMember: boolean;
  isAffirmative: boolean;
  isNegative: boolean;
  detectedPlan: PricingPlanKey | null;
  mentionedDay: string | null;
  isRelativeToday: boolean;
  isRelativeTomorrow: boolean;
}

export function detectRelativeDay(text: string): {
  day: string | null;
  isToday: boolean;
  isTomorrow: boolean;
} {
  const clean = normalizeHebrewText(text);
  // Exclude casual small-talk like "היום בערב אני הולך לאכול פיצה" unless asking about training/studio
  const mentionsWorkoutContext =
    /(?:אימון|אימונים|שיעור|שיעורים|סטודיו|פתוח|פתוחים|יש\s+היום|יש\s+מחר|לוז|לוח|להגיע|לבוא|להתחיל|להתאמן|לקבוע|נקבע|להירשם|להרשם|להתנסות|פילאטיס|קיקבוקס|טאבאטה|כוח|פונקציונלי|OPEN\s*GYM)/i.test(
      clean
    );

  if (!mentionsWorkoutContext) {
    return { day: null, isToday: false, isTomorrow: false };
  }

  if (/(?<![א-ת])מחרתיים(?![א-ת])/.test(clean)) {
    return { day: getIsraelOffsetWeekdayName(2), isToday: false, isTomorrow: false };
  }
  if (/(?<![א-ת])[ול]?מחר(?![א-ת])/.test(clean)) {
    return { day: getIsraelOffsetWeekdayName(1), isToday: false, isTomorrow: true };
  }
  if (/(?<![א-ת])[ול]?היום(?![א-ת])/.test(clean)) {
    return { day: getIsraelOffsetWeekdayName(0), isToday: true, isTomorrow: false };
  }
  return { day: null, isToday: false, isTomorrow: false };
}

export function detectDayMention(text: string): string | null {
  const clean = normalizeHebrewText(text);
  for (const entry of DAY_ALIASES) {
    if (entry.patterns.some((p) => p.test(clean))) {
      return entry.day;
    }
  }
  return detectRelativeDay(clean).day;
}

export function detectPricingPlan(text: string): PricingPlanKey | null {
  const clean = normalizeHebrewText(text);

  const hasTrial = /(?:ניסיון|נסיון|לנסות|להתנסות|אימון\s+ראשון|שיעור\s+ראשון)/.test(clean);
  const hasPass = /(?:כרטיסי|10\s*כניסות|עשר\s*כניסות)/.test(clean);
  const has3Mo = /(?:תלת|שלושה?\s*חודש|3\s*חודש|רבעוני|לשלושה)/.test(clean);
  const has6Mo = /(?:חצי[-\s]*שנ|חצי\s*שנה|שישה?\s*חודש|6\s*חודש)/.test(clean);
  const hasAnnual =
    /(?:(?<!חצי[-\s])(?<!חצי)שנתי|(?<![א-ת])(?:ל|ה|ב)?שנה(?![א-ת])|12\s*חודש|שניים\s*עשר\s*חודש)/.test(
      clean
    ) && !/חצי\s*שנה|חצי[-\s]*שנתי/.test(clean);
  const hasCheapest = /(?:הכי\s*זול|הזול\s*ביותר|הכי\s*משתלם|הכי\s*זולה|המסלול\s*הזול)/.test(
    clean
  );
  const hasMonthly =
    (/(?<![א-ת])(?:ל|ה|ב|ו|של)?חודשי?(?![א-ת])/.test(clean) ||
      /(?:כל\s+חודש|המנוי\s+הרגיל|מנוי\s+רגיל|מסלול\s+רגיל|חודשי\s*\?)/.test(clean)) &&
    !has3Mo &&
    !has6Mo &&
    !hasAnnual &&
    !hasPass;
  const hasPayment =
    /(?:הוראת\s*קבע|אשראי|מסגרת|איך\s+משלמים|אמצעי\s+תשלום|משלמים\s+ב)/.test(clean);
  const hasAll =
    /(?:מחירון|מסלולים|כמה\s+עולים|המחירים|כל\s+המחירים|מה\s+המחירים|איזה\s+מנויים|כמה\s+עולה\s+מנוי|כמה\s+עולה\s+אצלכם)/.test(
      clean
    );

  // If asking explicitly about "3 חודשים" or "חצי שנה", don't accidentally match "חודשים"
  if (has3Mo && !has6Mo && !hasAnnual) return 'quarterly';
  if (has6Mo && !has3Mo && !hasAnnual) return 'half_year';
  if (hasCheapest && !hasMonthly && !has3Mo && !has6Mo && !hasTrial && !hasPass) return 'cheapest';
  if (hasAnnual && !has3Mo && !has6Mo && !hasTrial && !hasPass) return 'annual';
  if (hasTrial && !has3Mo && !has6Mo && !hasAnnual && !hasPass && !hasMonthly) return 'trial';
  if (hasPass && !has3Mo && !has6Mo && !hasAnnual && !hasMonthly) return 'ten_pass';
  if (hasMonthly && !has3Mo && !has6Mo && !hasAnnual && !hasTrial && !hasPass) return 'monthly';
  if (hasPayment && !has3Mo && !has6Mo && !hasAnnual && !hasMonthly && !hasTrial && !hasPass) {
    return 'payment';
  }
  if (hasAll) return 'all';

  return null;
}

export function detectPricingIntent(
  text: string,
  prevState?: ConversationStateRecord
): boolean {
  const clean = normalizeHebrewText(text);
  if (
    /(?:מחיר|מחירון|עלות|עולה|כמה\s+עול|כמה\s+זה|כמה\s+אני\s+משלם|כמה\s+משלמים|כמה\s+יוצא|כמה\s+עולים|מנוי|מסלול|מסלולים|כרטיסייה|כרטיסיה|ניסיון|נסיון|לנסות|להתנסות|תשלום|משלמים|הוראת\s+קבע|מסגרת\s+אשראי|הכי\s+זול|הזול\s+ביותר|הכי\s+משתלם|UNLIMITED|חודשי?|תלת[-\s]*חודשי|שלושה?\s*חודש|3\s*חודש|חצי\s*שנ|6\s*חודש|שנתי|(?<![א-ת])(?:ל|ה|ב|ו)?שנה(?![א-ת])|(?<![א-ת])השנתי(?![א-ת]))/i.test(
      clean
    )
  ) {
    // Avoid catching "שנה" in "לא משנה" / "שנה טובה"
    if (/לא\s+משנה|שנה\s+טובה/.test(clean) && clean.split(' ').length <= 4) {
      return false;
    }
    return true;
  }

  // Standalone short "כמה" or "שנה" when already in pricing context
  const inPricingContext =
    prevState?.currentTopic === 'pricing' ||
    prevState?.lastQuestionType === 'pricing_menu' ||
    prevState?.lastQuestionType === 'pricing_offer' ||
    prevState?.lastQuestionType === 'clarify_pricing';

  if (inPricingContext && /^(?:כמה|ומה|ו?ה?שנה|ו?ה?רגיל|ו?ב?תשלום)[?!.,\s]*$/.test(clean)) {
    return true;
  }

  return false;
}

export function detectLocationIntent(text: string): boolean {
  const clean = normalizeHebrewText(text);
  // Exclude conversational phrases unrelated to studio location
  if (/לא\s+משנה\s+איפה|איפה\s+היית/.test(clean)) {
    return false;
  }
  return /(?:איפה\s+אתם|איפה\s+הסטודיו|איפה\s+נמצא|איפה\s+זה|איפ[הו]\s*\?|^(?:ה)?איפ[הו][!.,?\s]*$|מה\s+הכתובת|אפשר\s+(?:את\s+)?ה?כתובת|כתובת\s+בבקשה|^(?:ה)?כתובת[!.,?\s]*$|תשלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:מיקום|כתובת|לוקיישן|לינק|קישור)|שלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:מיקום|כתובת|לוקיישן)|^(?:ה)?(?:מיקום|לוקיישן|ניווט|וייז|waze)[!.,?\s]*$|איך\s+מגיעים|הנחיות\s+הגעה|הוראות\s+הגעה|דרך\s+להגיע|להגיע\s+אליכם|קישור\s+ל(?:ניווט|מיקום|מפה|גוגל\s*מפ)|נקודת\s+ציון|באיז[הו]\s+(?:אזור|עיר|רחוב|מקום)|בעלי\s+המלאכה|אתם\s+בגדרה|בגדרה\s*\?|קרובים\s+למרכז\s+גדרה|מרכז\s+גדרה|מיקום\s+(?:שלכם|של\s+הסטודיו|מדויק)|הכתובת\s+שלכם)/i.test(
    clean
  );
}

export function detectLocationSubType(text: string): LocationSubType {
  const clean = normalizeHebrewText(text);
  if (/(?:תשלח|שלח|לינק|קישור|לוקיישן|וייז|waze|^(?:ה)?(?:מיקום|ניווט)[!.,?\s]*$)/i.test(clean)) {
    return 'send_pin';
  }
  if (/(?:איך\s+מגיעים|הנחיות\s+הגעה|הוראות\s+הגעה|דרך\s+להגיע|להגיע\s+אליכם)/i.test(clean)) {
    return 'directions';
  }
  if (/(?:אתם\s+בגדרה|בגדרה\s*\?)/i.test(clean) && !/מרכז\s+גדרה|קרובים/.test(clean)) {
    return 'gedera_confirm';
  }
  if (/(?:נקודת\s+ציון|קרובים\s+למרכז|מרכז\s+גדרה|איפה\s+זה\s+בעלי\s+המלאכה|באיז[הו]\s+אזור)/i.test(clean)) {
    return 'landmark_or_area';
  }
  if (/(?:מה\s+הכתובת|אפשר\s+(?:את\s+)?ה?כתובת|כתובת\s+בבקשה|^(?:ה)?כתובת[!.,?\s]*$|הכתובת\s+שלכם)/i.test(clean)) {
    return 'address_only';
  }
  return 'where_general';
}

export function detectExistingMemberIntent(text: string): boolean {
  const clean = normalizeHebrewText(text);
  return /(?:כבר\s+מתאמן(?:ת)?|מתאמן(?:ת)?\s+אצלכם|מתאמן(?:ת)?\s+קיים|מתאמנת\s+קיימת|אני\s+מנוי(?:ה)?\s+אצלכם|יש\s+לי\s+(?:כבר\s+)?מנוי|אני\s+רשום(?:ה)?\s+אצלכם|כבר\s+רשום(?:ה)?|יש\s+לי\s+כרטיסיי?ה|כבר\s+הייתי\s+בניסיון|חבר(?:ת)?\s+סטודיו|מנוי(?:ה)?\s+קיים)/i.test(
    clean
  );
}

export function detectTrialOrBookingIntent(text: string): boolean {
  const clean = normalizeHebrewText(text);
  return /(?:בוא\s+נקבע|נקבע\s+אימון|(?<![א-ת])נקבע(?![א-ת])|אפשר\s+לקבוע|רוצה\s+לקבוע|לקבוע\s+אימון|לקבוע\s+ניסיון|תרשום\s+אותי|רוצה\s+להירשם|רוצה\s+להרשם|איך\s+נרשמים|איך\s+מצטרפים|להתחיל\s+להתאמן|רוצה\s+להתחיל|בא\s+לי\s+להתחיל|אפשר\s+להתחיל|להתחיל\s+(?:היום|מחר)|איך\s+מתחילים|אפשר\s+להגיע\s+(?:היום|מחר|לאימון|אליכם)?|אני\s+רוצה\s+להגיע|לבוא\s+להתנסות|רוצה\s+להתנסות|לבוא\s+לאימון|אפשר\s+לבוא\s+לאימון|אפשר\s+לבוא\s+להתאמן|רוצה\s+לבוא\s+להתאמן|מתי\s+אפשר\s+להגיע|מתי\s+אפשר\s+לבוא|רוצה\s+לשריין|מעוניין(?:ת)?\s+באימון|מעוניין(?:ת)?\s+להצטרף|רוצה\s+להצטרף)/i.test(
    clean
  );
}

export function detectScheduleIntent(text: string): boolean {
  const clean = normalizeHebrewText(text);
  const withoutTrialPhrase = clean.replace(/אימון\s+ניסיון|אימון\s+נסיון/g, '');
  if (/(?<![א-ת])אין\s+לי\s+כוח(?![א-ת])|עייף|עייפה|מותש/.test(clean)) {
    return false;
  }
  return /(?:אימונים|אימון|שיעור|שיעורים|לוח|לוז|מערכת\s+שעות|שעות\s+אימונים|שעות\s+פעילות|מתי\s+יש|איזה\s+אימון|פונקציונלי|פילאטיס|טאבאטה|טבטה|קיק\s*בוקס|OPEN\s*GYM|(?<![א-ת])כוח(?![א-ת])|עיצוב|בבוקר|בערב|יש\s+היום|יש\s+מחר)/i.test(
    withoutTrialPhrase
  );
}

export function detectAffirmative(text: string): boolean {
  const clean = normalizeHebrewText(text);
  if (/(?<![א-ת])לא(?![א-ת])/.test(clean)) return false;
  return /^(?:כן+|בטח|כמובן|אשמח|תעביר|תעבירו|העבר|מעוניין|מעוניינת|סבבה|אוקיי|אוקי|יאללה|כן\s+בטח|כן\s+תעביר|כן\s+אשמח|כן\s+מעוניין|כן\s+מעוניינת|כן\s+בבקשה|בכיף|הולך|נשמע\s+טוב|סגור|אני\s+רוצה|תשלח)[!.?\s😊👍💪]*$/i.test(
    clean
  );
}

export function detectNegative(text: string): boolean {
  const clean = normalizeHebrewText(text);
  return /^(?:לא+|לא\s+תודה|לא\s+צריך|לא\s+רוצה|לא\s+מעוניין|לא\s+מעוניינת|עזוב|לא\s+כרגע|בינתיים\s+לא|פעם\s+אחרת|מוותר|מוותרת|סבבה\s+לא|אין\s+צורך)[!.?\s😊👍]*$/i.test(
    clean
  );
}

/**
 * STRICT rule: ONLY matches EXPLICIT customer requests to speak with a human rep/trainer/staff
 * or explicit rejections of the bot.
 * General questions about staff/coaches ("מי בצוות?", "כמה מאמנים יש?") NEVER match here.
 */
export function detectExplicitHandoffRequest(text: string): boolean {
  const clean = normalizeHebrewText(text);
  if (!clean) return false;

  // Explicit rejection of speaking with the bot IS a handoff request
  const rejectsBot =
    /(?:לא\s+(?:רוצה|בא\s+לי|מעוניין|מעוניינת)\s+(?:לדבר\s+עם\s+)?(?:ה?בוט|רובוט|מענה\s+אוטומטי|ai)|די\s+עם\s+ה?בוט|נמאס\s+מ?ה?בוט|בלי\s+בוט)/i.test(
      clean
    );
  if (rejectsBot) {
    return true;
  }

  // Explicit negation of human handoff ("לא צריך נציג", "לא רוצה נציג", "אל תעביר לנציג", "בלי נציג")
  if (
    /(?:^|[\s,.!?])(?:לא\s+(?:צריך|צריכה|רוצה|מעוניין|מעוניינת|בא\s+לי|להעביר)|אל\s+(?:תעביר|תעבירו|תחבר|תפנה|תקשר)|בלי\s+(?:נציג|נצייג|נצג|נאציג|מאמן|מנהל))(?:\s|$|[\s,.!?])/i.test(
      clean
    ) &&
    !/(?:רוצה\s+לדבר\s+עם\s+(?:נציג|נצייג|נצג|נאציג|בן\s*-?\s*אדם|בנאדם|אדם|אנושי|מאמן|מנהל|צוות|מישהו))/.test(clean)
  ) {
    return false;
  }

  // Guard against accidental/past/quoted mentions of "נציג" ("אמרתם שנציג יבדוק?", "הנציג אמר לי", "כבר דיברתי עם נציג")
  if (
    /(?:אמרתם\s+ש(?:ה)?נציג|אמרת\s+ש(?:ה)?נציג|הנציג\s+(?:אמר|הבטיח|כתב|ענה|חזר|יבדוק|דיבר)|נציג\s+(?:כבר\s+)?(?:חזר|דיבר|ענה|אמר)\s+אלי|כבר\s+דיברתי\s+עם\s+(?:נציג|מנהל|מישהו|הצוות)|יש\s+לי\s+שאלה\s+שנציג)/i.test(
      clean
    )
  ) {
    return false;
  }

  // Guard against pure informational questions about staff without requesting contact
  if (
    /^(?:מי\s+(?:בצוות|הצוות|המאמן|המאמנים|הנציג|מנהל|המנהל)|כמה\s+(?:מאמנים|נציגים|אנשי\s+צוות)|איך\s+הצוות|האם\s+המאמנים)/i.test(
      clean
    )
  ) {
    return false;
  }

  // Normalize common Hebrew rep typos inside standalone/request matching
  const repWord = '(?:נציג(?:ה|ים|י)?|נציי+ג|נציגג+|נצג|נאציג|נציך)';

  // Standalone short requests ("נציג", "נצייג", "נצג", "נציג!", "נציג בבקשה", "בן אדם", "מענה אנושי", "שירות לקוחות", "מנהל")
  if (
    new RegExp(
      `^(?:${repWord}|${repWord}\\s+(?:אנושי(?:ת)?|שירות|בבקשה|דחוף)|דחוף\\s+${repWord}|מענה\\s+אנושי|שי?רות\\s+לקוחות|בן\\s*-?\\s*אדם|בנאדם|אדם\\s+אמיתי|מנהל(?:ת)?\\s+בבקשה|הנהלה\\s+בבקשה)[!.,?\\s🙏😊🤝]*$`,
      'i'
    ).test(clean)
  ) {
    return true;
  }

  // Natural explicit handoff phrasing (Unicode-safe — NO ASCII \b on Hebrew letters!)
  const humanTarget =
    `(?:${repWord}|בן\\s*-?\\s*אדם|בנאדם|אדם(?:\\s+אמיתי)?|אנושי(?:ת)?|מאמן(?:ת)?|מנהל(?:ת)?|אחראי(?:ת)?|בעלים|ה?צוות|אנשי\\s+צוות|הנהלה|שי?רות\\s+לקוחות|מישהו(?:\\s+(?:מהצוות|אנושי|אמיתי|חי|שאפשר\\s+לדבר\\s+איתו))?)`;

  const requestPatterns: RegExp[] = [
    // "אפשר נציג", "תביא נציג", "תביא לי נציג אנושי", "רוצה נציג", "צריך נציג", "תן לי נציג", "אשמח לנציג"
    new RegExp(
      `(?<![א-ת])(?:אפשר|תביא|תביאו|תביאי|תן\\s+לי|תנו\\s+לי|רוצה|צריך|צריכה|חייב|חייבת|בא\\s+לי|אשמח|מבקש|מבקשת)\\s+(?:בבקשה\\s+)?(?:לי\\s+)?(?:ל|את\\s+ה)?${humanTarget}(?![א-ת])`,
      'i'
    ),
    // "תעביר לנציג", "תעביר אותי למנהל", "תעביר אותי למישהו מהצוות", "תחבר אותי לבן אדם", "להעביר לצוות"
    new RegExp(
      `(?<![א-ת])(?:תעביר|תעבירו|תעבירי|תחבר|תחברו|תחברי|להעביר|לחבר|הפנה|תפנה|תקשר)(?:\\s+(?:אותי|אלי|לפנייה|את\\s+הפנייה))?\\s+(?:ל|אל\\s+ה?|עבור\\s+ה?)?${humanTarget}(?![א-ת])`,
      'i'
    ),
    // "רוצה לדבר עם ...", "אפשר לדבר עם מישהו מהצוות?", "לדבר אם בן אדם" (typo עם/אם)
    new RegExp(
      `(?<![א-ת])(?:לדבר|לשוחח|להתכתב)\\s+(?:עם|אם)\\s+(?:ה)?${humanTarget}(?![א-ת])`,
      'i'
    ),
    // "יש מישהו שאפשר לדבר איתו?", "יש כאן מישהו מהצוות?"
    /(?<![א-ת])יש\s+(?:כאן\s+|פה\s+)?(?:מישהו|נציג|בן\s*-?\s*אדם|מנהל)\s+(?:שאפשר\s+לדבר\s+איתו|מהצוות|אמיתי|זמין)(?![א-ת])/i,
    // "דבר איתי נציג", "שנציג יחזור אליי", "אפשר שמישהו יחזור אליי?"
    new RegExp(
      `(?<![א-ת])(?:ש|אפשר\\s+ש|רוצה\\s+ש|אשמח\\s+ש)(?:ה)?${humanTarget}\\s+(?:יחזור|תחזור|יחזרו|יצור|תיצור|יתקשר|תתקשר|ידבר|תדבר)\\s+(?:אליי?|איתי|עמי)(?![א-ת])`,
      'i'
    ),
    // Generic direct callback request: "תחזרו אליי", "תחזור אליי", "תתקשרו אליי"
    /(?<![א-ת])(?:תחזרו|תחזור|תתקשרו|תתקשר)\s+אלי(?:י)?(?![א-ת])/i,
    // "מענה אנושי", "נציג אנושי", "שירות לקוחות", "תעביר אותי" (standalone request to transfer)
    new RegExp(
      `(?<![א-ת])(?:מענה\\s+אנושי|${repWord}\\s+אנושי(?:ת)?|שי?רות\\s+לקוחות|תעביר\\s+אותי|תעבירו\\s+אותי)(?![א-ת])`,
      'i'
    ),
  ];

  return requestPatterns.some((re) => re.test(clean));
}

export function detectClassSelection(
  text: string,
  offeredItems: StudioClassItem[]
): StudioClassItem | null {
  if (!offeredItems || offeredItems.length === 0) {
    return null;
  }

  const normalized = normalizeHebrewText(text);

  if (/(?:הראשון|ראשון\s+ברשימה|מספר\s*1)/.test(normalized)) {
    return offeredItems[0] ?? null;
  }
  if (/(?:השני|מספר\s*2)/.test(normalized) && offeredItems.length >= 2) {
    return offeredItems[1] ?? null;
  }
  if (/(?:השלישי|מספר\s*3)/.test(normalized) && offeredItems.length >= 3) {
    return offeredItems[2] ?? null;
  }
  if (/האחרון/.test(normalized)) {
    return offeredItems[offeredItems.length - 1] ?? null;
  }

  const hhmmMatch = normalized.match(/\b(\d{1,2})[:.](\d{2})\b/);
  if (hhmmMatch) {
    const hh = hhmmMatch[1].padStart(2, '0');
    const mm = hhmmMatch[2];
    const target = `${hh}:${mm}`;
    const found = offeredItems.find((item) => item.time === target);
    if (found) return found;
  }

  const halfMatch = normalized.match(/\b(\d{1,2})\s+וחצי(?![א-ת])/);
  if (halfMatch) {
    const hourNum = Number(halfMatch[1]);
    const candidates = [
      `${String(hourNum).padStart(2, '0')}:30`,
      hourNum < 12 ? `${String(hourNum + 12).padStart(2, '0')}:30` : '',
    ].filter(Boolean);
    const found = offeredItems.find((item) => candidates.includes(item.time));
    if (found) return found;
  }

  const hourDigitMatch =
    normalized.match(/(?:של|בשעה|ל-|ב-|ב|שעה)\s*(\d{1,2})\b/) ||
    normalized.match(/^\s*(\d{1,2})\s*$/);
  if (hourDigitMatch) {
    const h = Number(hourDigitMatch[1]);
    const prefixCandidates = [
      `${String(h).padStart(2, '0')}:`,
      h < 12 ? `${String(h + 12).padStart(2, '0')}:` : '',
    ].filter(Boolean);
    const found = offeredItems.find((item) =>
      prefixCandidates.some((prefix) => item.time.startsWith(prefix))
    );
    if (found) return found;
  }

  const wordHourMap: Array<{ re: RegExp; prefixes: string[] }> = [
    { re: /שמונה\s+וחצי(?![א-ת])/, prefixes: ['08:30', '20:30'] },
    { re: /שש\s+וחצי(?![א-ת])/, prefixes: ['06:30', '18:30'] },
    { re: /שבע\s+וחצי(?![א-ת])/, prefixes: ['07:30', '19:30'] },
    { re: /(?:של|בשעה|ב)\s*שש(?![א-ת])/, prefixes: ['06:00', '18:00'] },
    { re: /(?:של|בשעה|ב)\s*שבע(?![א-ת])/, prefixes: ['07:00', '19:00'] },
    { re: /(?:של|בשעה|ב)\s*שמונה(?![א-ת])/, prefixes: ['08:00', '20:00'] },
  ];
  for (const w of wordHourMap) {
    if (w.re.test(normalized)) {
      const found = offeredItems.find((item) => w.prefixes.includes(item.time));
      if (found) return found;
    }
  }

  return null;
}

export function resolveTurnContext(
  prevState: ConversationStateRecord,
  userText: string
): ResolvedTurnContext {
  const clean = normalizeHebrewText(userText);
  const allowGreeting = !prevState.greeted;
  const relDay = detectRelativeDay(clean);
  const mentionedDay = detectDayMention(clean);
  const detectedPlan = detectPricingPlan(clean);
  const isPricingTopic = detectPricingIntent(clean, prevState);
  const isScheduleTopic = detectScheduleIntent(clean) || Boolean(mentionedDay);
  const isLocationTopic = detectLocationIntent(clean);
  const locationSubType = isLocationTopic ? detectLocationSubType(clean) : null;
  const isExistingMember =
    detectExistingMemberIntent(clean) || prevState.currentTopic === 'existing_member_booking';
  const isTrialOrBooking = detectTrialOrBookingIntent(clean);
  const isAffirmative = detectAffirmative(clean);
  const isNegative = detectNegative(clean);
  const explicitHandoffRequested = detectExplicitHandoffRequest(clean);

  const prevQuestionType = prevState.lastQuestionType ?? null;
  const prevTopic = prevState.currentTopic;

  let nextTopic = prevState.currentTopic;
  let activeDay = prevState.activeDay;
  let offeredItems = prevState.offeredItems;
  let resolvedClassItem: { day: string; time: string; name: string } | null = null;
  let pendingHandoffItem = prevState.pendingHandoffItem;
  let awaitingHandoffConfirm = false;
  let handoffConfirmedNow = false;

  // STRICT handoff policy:
  // ONLY trigger handoff when customer EXPLICITLY asks for a human rep/trainer,
  // OR says "yes" immediately after the bot explicitly asked "להעביר אותך לנציג אנושי?".
  if (explicitHandoffRequested) {
    handoffConfirmedNow = true;
    awaitingHandoffConfirm = false;
  } else if (
    prevState.awaitingHandoffConfirm &&
    prevQuestionType === 'explicit_handoff' &&
    isAffirmative &&
    !isPricingTopic &&
    !isLocationTopic &&
    !mentionedDay
  ) {
    handoffConfirmedNow = true;
    awaitingHandoffConfirm = false;
  } else if (isLocationTopic && !isPricingTopic && !isScheduleTopic) {
    nextTopic = 'location';
    pendingHandoffItem = null;
  } else if (mentionedDay) {
    nextTopic = 'schedule';
    activeDay = mentionedDay;
    offeredItems = WEEKLY_SCHEDULE[mentionedDay] ?? [];
    pendingHandoffItem = null;
  } else if (isPricingTopic && !detectClassSelection(clean, offeredItems)) {
    nextTopic = 'pricing';
    pendingHandoffItem = null;
  } else if (isScheduleTopic) {
    nextTopic = 'schedule';
  }

  // Class selection follow-up (keeps context smoothly WITHOUT forcing automatic handoff!)
  const selected = detectClassSelection(clean, offeredItems);
  if (selected && activeDay && !explicitHandoffRequested) {
    resolvedClassItem = {
      day: activeDay,
      time: selected.time,
      name: selected.name,
    };
    nextTopic = 'class_interest';
    pendingHandoffItem = `${selected.name} ב${activeDay} בשעה ${selected.time}`;
  } else if (!explicitHandoffRequested && isExistingMember && isTrialOrBooking) {
    nextTopic = 'existing_member_booking';
    if (mentionedDay) {
      activeDay = mentionedDay;
      offeredItems = WEEKLY_SCHEDULE[mentionedDay] ?? [];
    }
    pendingHandoffItem = activeDay ? `אימון ב${activeDay} (לקוח קיים)` : 'תיאום אימון (לקוח קיים)';
  } else if (!explicitHandoffRequested && isTrialOrBooking && !isPricingTopic) {
    nextTopic = 'registration_request';
    if (mentionedDay) {
      activeDay = mentionedDay;
      offeredItems = WEEKLY_SCHEDULE[mentionedDay] ?? [];
    }
    if (!pendingHandoffItem && activeDay) {
      pendingHandoffItem = `אימון ניסיון ב${activeDay}`;
    }
  } else if (!explicitHandoffRequested && detectExistingMemberIntent(clean)) {
    nextTopic = 'existing_member_booking';
  }

  // Clear pending handoff on explicit negative
  if (isNegative && prevQuestionType === 'explicit_handoff') {
    pendingHandoffItem = null;
    awaitingHandoffConfirm = false;
  }

  const nextState: ConversationStateRecord = {
    ...prevState,
    greeted: true,
    currentTopic: nextTopic,
    activeDay,
    offeredItems,
    pendingHandoffItem,
    awaitingHandoffConfirm,
    updatedAt: new Date().toISOString(),
  };

  return {
    nextState,
    prevQuestionType,
    prevTopic,
    allowGreeting,
    resolvedClassItem,
    handoffConfirmedNow,
    explicitHandoffRequested,
    isPricingTopic,
    isScheduleTopic,
    isLocationTopic,
    locationSubType,
    isTrialOrBooking,
    isExistingMember,
    isAffirmative,
    isNegative,
    detectedPlan,
    mentionedDay,
    isRelativeToday: relDay.isToday,
    isRelativeTomorrow: relDay.isTomorrow,
  };
}

export function classifyBotQuestionType(
  botReply: string,
  explicitHint?: ConversationQuestionType | null
): ConversationQuestionType | null {
  if (explicitHint) return explicitHint;

  const qMatch = botReply.match(/([^.!?\n]+\?)\s*$/);
  if (!qMatch) return null;
  const q = qMatch[1];

  // ONLY mark explicit_handoff when the bot genuinely asks whether to transfer to a human rep
  if (
    /(?:להעביר\s+אותך\s+לנציג|שאעביר\s+(?:אותך|אליו|את\s+הפנייה)\s+ל?נציג|תרצה\s+שאעביר\s+(?:אותך|לנציג|אליו)|לחבר\s+אותך\s+לנציג|שנציג\s+אנושי\s+יחזור\s+אליך)/i.test(
      q
    )
  ) {
    return 'explicit_handoff';
  }
  if (/(?:מתעניין\s+במנוי\s+חודשי|איזה\s+מסלול\s+(?:מעניין|הכי\s+מתאים|בא\s+לך)|על\s+איזה\s+מסלול)/i.test(q)) {
    return 'clarify_pricing';
  }
  if (/(?:לשמוע\s+על\s+ה?(?:מסלולים|מחירים|מחירון)|לשלוח\s+לך\s+את\s+ה?(?:מחירים|מחירון))/i.test(q)) {
    return 'pricing_offer';
  }
  if (/(?:איך\s+זה\s+עובד|איך\s+מתקדמים\s+עם\s+אימון\s+ה?ניסיון)/i.test(q)) {
    return 'trial_offer';
  }
  if (/(?:איזה\s+יום|איזה\s+אימון|איזו\s+שעה)/i.test(q)) {
    return 'schedule_day';
  }
  return 'general';
}

export function updateStateFromBotReply(
  state: ConversationStateRecord,
  botReply: string,
  explicitQuestionType?: ConversationQuestionType | null
): ConversationStateRecord {
  const questionMatch = botReply.match(/([^.!?\n]+\?)\s*$/);
  const lastBotQuestion = questionMatch ? questionMatch[1].trim() : null;
  const lastQuestionType = classifyBotQuestionType(botReply, explicitQuestionType);

  return {
    ...state,
    greeted: true,
    lastBotQuestion,
    lastQuestionType,
    // STRICT: ONLY await handoff confirmation if the bot explicitly asked to transfer to a human!
    awaitingHandoffConfirm: lastQuestionType === 'explicit_handoff',
    lastBotReplyAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
