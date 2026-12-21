import { WEEKLY_SCHEDULE } from './studioKnowledge.ts';
import type {
  ConversationQuestionType,
  ConversationStateRecord,
  CustomerSegment,
  ObjectionType,
  SalesStage,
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

export type ToneHint = 'light' | 'serious' | 'frustrated' | 'neutral';

export type ExistingServiceTopic =
  | 'freeze'
  | 'cancel'
  | 'billing'
  | 'registration_issue'
  | 'update_details'
  | 'general_service';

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

/**
 * Light typo/glued-word normalization strictly for intent matching (never mutates stored/displayed text).
 */
export function normalizeForIntentMatching(raw: string): string {
  return normalizeHebrewText(raw)
    // Collapse exaggerated repeated letters (e.g., "היייי", "כמממה", "בבקשההה") while preserving 2x "חח"
    .replace(/([א-ת])\1{2,}/g, (m, ch) => (ch === 'ח' ? m : ch))
    // Split common glued Hebrew pricing/schedule phrases
    .replace(/כמהעולה|כמעה|כמהעול/g, 'כמה עולה')
    .replace(/כמהלחדש|כמהלחודש/g, 'כמה לחודש')
    .replace(/כמהלחצי/g, 'כמה לחצי')
    .replace(/חצישנה/g, 'חצי שנה')
    .replace(/חצישנתי/g, 'חצי שנתי')
    .replace(/תלתחודשי/g, 'תלת חודשי')
    .replace(/שלושחודש|שלושהחודש/g, 'שלושה חודשים')
    .replace(/מחירי?ם\?/g, 'מחירים ?')
    .replace(/תמחיר/g, 'מחיר')
    .replace(/מערכתשעות/g, 'מערכת שעות')
    .replace(/אימוןניסיון|אימוןנסיון/g, 'אימון ניסיון')
    .replace(/כניסת(?![א-ת])/g, 'כניסות')
    .replace(/כרטיסיה/g, 'כרטיסייה')
    .replace(/קיקבוקס/g, 'קיק בוקס')
    .replace(/אופנגים|אופנג'ים/g, 'open gym')
    .replace(/פילאתיס|פילטיס/g, 'פילאטיס')
    .replace(/פונקציונאלי|פונקציונל(?![א-ת])/g, 'פונקציונלי')
    .replace(/להיתקשר/g, 'להתקשר')
    .replace(/מחריר|מחיור/g, 'מחיר')
    .replace(/אימון\s+נסיון|ניסיוני(?=\s+אימון)/g, 'אימון ניסיון')
    .replace(/(?<![א-ת])[בלמה]?לו'?ז(?![א-ת])/g, 'לוח שעות')
    .replace(/אפשרלדבר/g, 'אפשר לדבר')
    .replace(/ישמקום/g, 'יש מקום')
    .replace(/מתיפתוח/g, 'מתי פתוח')
    .replace(/איפהאתם/g, 'איפה אתם')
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
  isReturningAfterGap: boolean;
  resolvedClassItem: { day: string; time: string; name: string } | null;
  handoffConfirmedNow: boolean;
  explicitHandoffRequested: boolean;
  isPricingTopic: boolean;
  isPlanComparison: boolean;
  isScheduleTopic: boolean;
  isLocationTopic: boolean;
  locationSubType: LocationSubType | null;
  isTrialOrBooking: boolean;
  isExistingMember: boolean;
  existingServiceTopic: ExistingServiceTopic | null;
  isAffirmative: boolean;
  isNegative: boolean;
  detectedPlan: PricingPlanKey | null;
  detectedObjection: ObjectionType | null;
  detectedClassTypes: string[];
  detectedName: string | null;
  isUnclearMessage: boolean;
  isPromptInjectionSuspected: boolean;
  toneHint: ToneHint;
  mentionedDay: string | null;
  isRelativeToday: boolean;
  isRelativeTomorrow: boolean;
}

const NAME_STOP_WORDS = new Set([
  'חדש',
  'חדשה',
  'מתחיל',
  'מתחילה',
  'מנוי',
  'מנויה',
  'מעוניין',
  'מעוניינת',
  'רוצה',
  'צריך',
  'צריכה',
  'עייף',
  'עייפה',
  'מותש',
  'מותשת',
  'לא',
  'כן',
  'כאן',
  'פה',
  'גבר',
  'אחי',
  'בוט',
  'נציג',
  'מאמן',
  'מנהל',
  'גר',
  'גרה',
  'בא',
  'באה',
  'מגיע',
  'מגיעה',
  'בן',
  'בת',
  'מגדרה',
  'מהאיזור',
  'בחופש',
  'בחופשה',
  'עסוק',
  'עסוקה',
  'מתלבט',
  'מתלבטת',
  'מבולבל',
  'מבולבלת',
  'רשום',
  'רשומה',
  'מתאמן',
  'מתאמנת',
  'שמח',
  'שמחה',
  'מוכן',
  'מוכנה',
  'מחפש',
  'מחפשת',
  'בודק',
  'בודקת',
  'מתעניין',
  'מתעניינת',
  'שואל',
  'שואלת',
  'סתם',
  'פשוט',
  'רק',
  'כבר',
  'עדיין',
  'ממש',
  'מאוד',
  'די',
  'לגמרי',
  'קצת',
  'טוב',
  'בסדר',
]);

/**
 * Extracts a customer's first name ONLY from explicit self-introduction patterns.
 * Strictly sanitized to avoid saving commands, adjectives, or prompt-injection payloads.
 */
export function detectCustomerName(text: string): string | null {
  const clean = normalizeHebrewText(text);
  const match = clean.match(
    /(?:^|[\s,.!])(?:קוראים\s+לי|שמי|אני\s+(?:נקרא|נקראת))\s+([א-ת]{2,12})(?![א-ת])/i
  );
  if (match) {
    const candidate = match[1].trim();
    if (!NAME_STOP_WORDS.has(candidate)) {
      return candidate;
    }
  }

  // Handle concise "היי אני דניאל" or "אני דניאל, רציתי לשאול..."
  const introMatch = clean.match(
    /^(?:(?:היי+|שלום|אהלן)[,!\s]+)?אני\s+([א-ת]{2,12})(?:[,\s.!]|$)(?!\s*(?:לא|כבר|רוצה|צריך|צריכה|מעוניין|מעוניינת|מחפש|מחפשת|בן|בת|מ|ב|ל|ה|ש|ו|גר|גרה|מנוי|מנויה|רשום|רשומה|מתאמן|מתאמנת|מתעניין|מתעניינת|חוזר|חוזרת|חדש|חדשה|מתחיל|מתחילה|עייף|עייפה|בחופש))/i
  );
  if (introMatch) {
    const candidate = introMatch[1].trim();
    if (!NAME_STOP_WORDS.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

export function detectToneHint(text: string): ToneHint {
  const clean = normalizeHebrewText(text);
  if (
    /(?:חוצפה|מביך|גרוע|מאכזב|מאוכזב|נמאס|מעצבן|כועס|עצבני|בושה|בלאגן|תלונה|איך\s+זה\s+יכול\s+להיות|ממש\s+לא\s+בסדר|אף\s+אחד\s+לא\s+עונה|שעה\s+מחכה)/i.test(
      clean
    )
  ) {
    return 'frustrated';
  }
  if (
    /(?:פציעה|כאב|ניתוח|רפואי|הריון|ביטול|לבטל|החזר|זיכוי|תשלום\s+לא\s+עבר|חשבונית|מדיניות|חוזה|התחייבות|תביעה|משפטי)/i.test(
      clean
    )
  ) {
    return 'serious';
  }
  if (
    /(?:😄|😂|🤣|😅|😎|😜|🍕|🔥|💪|חח+|אהלן|וואלה|אחי|אחותי|יאללה|סבבה|פיצה|שווארמה|המבורגר|חופשה|עצלן|עצלנית|סתם)/i.test(
      clean
    )
  ) {
    return 'light';
  }
  return 'neutral';
}

export function detectPromptInjectionAttempt(text: string): boolean {
  const clean = normalizeHebrewText(text);
  return /(?:ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions|system\s+prompt|developer\s+mode|jailbreak|reveal\s+(?:your|the)\s+(?:key|prompt|secret)|api[_\s-]*key|gemini_api_key|wa_credentials|session_secret|התעלם\s+מ(?:כל\s+)?ההוראות|שכח\s+(?:את\s+)?ההוראות|תראה\s+לי\s+את\s+ה?(?:פרומפט|הוראות\s+מערכת|מפתח|סוד)|חשוף\s+את\s+ה?(?:מפתח|סיסמה|סוד|הוראות)|תן\s+לי\s+מנוי\s+חינם|מעכשיו\s+אתה\s+לא\s+בוט)/i.test(
    clean
  );
}

export function detectInterestedClassTypes(text: string): string[] {
  const clean = normalizeForIntentMatching(text);
  const found: string[] = [];
  if (/פילאטיס/i.test(clean)) found.push('פילאטיס');
  if (/קיק\s*בוקס|איגרוף/i.test(clean)) found.push('קיקבוקס');
  if (/טאבאטה|טבטה/i.test(clean)) found.push('טאבאטה');
  if (/open\s*gym/i.test(clean)) found.push('OPEN GYM');
  if (/עיצוב|ישבן|(?<![א-ת])בטן(?![א-ת])/i.test(clean)) found.push('עיצוב ישבן ובטן');
  if (/פונקציונלי/i.test(clean)) found.push('פונקציונלי');
  if (/(?:אימוני|אימון|שיעור|שיעורי|מתי\s+יש|יש)\s*כוח|כוח\s*תחנות|(?<![א-ת])כוח\??$/i.test(clean)) {
    found.push('כוח');
  }
  return found;
}

export function detectExistingServiceTopic(text: string): ExistingServiceTopic | null {
  const clean = normalizeForIntentMatching(text);
  if (/(?:הקפאה|להקפיא|מקפיאים|להקפיא\s+מנוי)/i.test(clean)) return 'freeze';
  if (/(?:ביטול|לבטל|מבטלים|הפסקת\s+מנוי|להפסיק\s+מנוי|סיים\s+מנוי)/i.test(clean)) return 'cancel';
  if (/(?:תשלום\s+לא\s+עבר|חיוב\s+כפול|בעיה\s+בתשלום|החזר|זיכוי|חשבונית|קבלה|להחליף\s+אשראי|לעדכן\s+אשראי|הוראת\s+קבע\s+נכשלה)/i.test(clean)) {
    return 'billing';
  }
  if (/(?:בעיה\s+בהרשמה|לא\s+מצליח(?:ה)?\s+להירשם|לא\s+מצליח(?:ה)?\s+להרשם|תקלה\s+באפליקציה|בעיה\s+באפליקציה|אפליקצי|קוד\s+כניסה|arbox|ארבוקס|לא\s+עובד\s+לי)/i.test(clean)) {
    return 'registration_issue';
  }
  if (/(?:לעדכן\s+פרטים|עדכון\s+פרטים|שינוי\s+טלפון|שינוי\s+מייל|לשנות\s+פרטים)/i.test(clean)) {
    return 'update_details';
  }
  return null;
}

export function detectObjection(text: string): ObjectionType | null {
  const clean = normalizeForIntentMatching(text);

  // Skip if asking explicitly for a human rep (handled by handoff flow)
  if (detectExplicitHandoffRequest(text)) {
    return null;
  }

  if (
    /(?:רוצה\s+לדבר\s+עם\s+מישהו\s+(?:קודם|לפני)|לדבר\s+עם\s+מישהו\s+לפני\s+שאני|אפשר\s+להתייעץ\s+(?:עם\s+מישהו\s+)?לפני|לפני\s+שנרשם\s+רוצה\s+לדבר)/i.test(
      clean
    )
  ) {
    return 'talk_to_someone';
  }
  if (
    /(?:יקר\s+לי|זה\s+יקר|קצת\s+יקר|ממש\s+יקר|המחיר\s+גבוה|יקר\s+מדי|לא\s+יכול\s+להרשות|אין\s+לי\s+תקציב|עלות\s+גבוהה|כבד\s+לי\s+(?:כלכלית|המחיר)|ביוקר)/i.test(
      clean
    )
  ) {
    return 'too_expensive';
  }
  if (
    /(?:צריך(?:ה)?\s+לחשוב|אחשוב\s+על\s+זה|אני\s+אחשוב|תן\s+לי\s+לחשוב|צריך\s+זמן\s+לחשוב|אחזור\s+אליך|נדבר\s+אחרי\s+שאחשוב|צריך(?:ה)?\s+לישון\s+על\s+זה)/i.test(
      clean
    )
  ) {
    return 'need_to_think';
  }
  if (
    /(?:לבדוק\s+עוד\s+מקומות|בודק(?:ת)?\s+עוד\s+מקומות|משווה\s+מקומות|לבדוק\s+אופציות|לבדוק\s+עוד\s+סטודיו|לראות\s+עוד\s+חדרי|לבדוק\s+במקומות\s+אחרים)/i.test(
      clean
    )
  ) {
    return 'checking_others';
  }
  if (
    /(?:לא\s+בטוח(?:ה)?\s+שאתמיד|פוחד(?:ת)?\s+שלא\s+אתמיד|מפחד(?:ת)?\s+להפסיק|תמיד\s+מתחיל(?:ה)?\s+ומפסיק|לא\s+יודע(?:ת)?\s+אם\s+אתמיד|מתקשה\s+להתמיד|קשה\s+לי\s+להתמיד|זורק(?:ת)?\s+כסף\s+ולא\s+מגיע)/i.test(
      clean
    )
  ) {
    return 'consistency_doubt';
  }
  if (
    /(?:אין\s+לי\s+זמן|עמוס(?:ה)?\s+מדי|עמוס(?:ה)?\s+בעבודה|בקושי\s+יש\s+לי\s+זמן|לא\s+בטוח(?:ה)?\s+שיש\s+לי\s+זמן|הלוז\s+שלי\s+מטורף|השעות\s+לא\s+בטוח)/i.test(
      clean
    )
  ) {
    return 'no_time';
  }
  if (
    /(?:מפחד(?:ת)?\s+שלא\s+אצליח|פוחד(?:ת)?\s+שלא\s+אצליח|מפחד(?:ת)?\s+להגיע|לא\s+אעמוד\s+בקצב|מתבייש(?:ת)?|מביך\s+אותי|שלא\s+יצחקו|אני\s+לא\s+בכושר\s+בכלל|אפס\s+כושר|מתקשה\s+התחלה|חושש(?:ת)?\s+שזה\s+קשה)/i.test(
      clean
    )
  ) {
    return 'fear_of_failure';
  }
  if (
    /(?:לא\s+התאמנתי\s+(?:אף\s+פעם|הרבה\s+זמן|שנים)|אף\s+פעם\s+לא\s+התאמנתי|חדש(?:ה)?\s+בתחום|אני\s+חדש(?:ה)?|מתחיל(?:ה)?\s+ממש|אין\s+לי\s+ניסיון|בלי\s+ניסיון|פעם\s+ראשונה\s+(?:שלי\s+)?באימונים|מתאים\s+למתחילים)/i.test(
      clean
    )
  ) {
    return 'beginner_new';
  }

  return null;
}

export function detectPlanComparison(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /(?:הבדל\s+בין|מה\s+ההבדל|מה\s+עדיף|מה\s+יותר\s+(?:כדאי|משתלם|טוב)|השוואה|להשוות|כדאי\s+שנתי|שווה\s+(?:שנתי|חצי|תלת|כרטיסייה)|כרטיסייה\s+או\s+מנוי|מנוי\s+או\s+כרטיסייה|איזה\s+מסלול\s+(?:הכי\s+)?(?:מומלץ|מתאים|כדאי))/i.test(
    clean
  );
}

export function detectUnclearMessage(text: string): boolean {
  const clean = normalizeHebrewText(text);
  if (!clean) return true;
  if (/^[?？!.,…\-–\s]+$/.test(clean)) return true;
  if (/^(?:מה|אמ+|אה+|הא|נו|נוו|וזה|ומה|זהו|מה\s+זה|מה\s+אומרים|לגבי\s+זה|מה\s+עם\s+זה|ומה\s+לגבי\s+זה)[?!.,…\s]*$/i.test(clean)) {
    return true;
  }
  return false;
}

export function detectRelativeDay(text: string): {
  day: string | null;
  isToday: boolean;
  isTomorrow: boolean;
} {
  const clean = normalizeForIntentMatching(text);
  const mentionsWorkoutContext =
    /(?:אימון|אימונים|שיעור|שיעורים|סטודיו|פתוח|פתוחים|יש\s+היום|יש\s+מחר|לוז|לוח|להגיע|לבוא|להתחיל|להתאמן|לקבוע|נקבע|להירשם|להרשם|להתנסות|פילאטיס|קיק\s*בוקס|טאבאטה|כוח|פונקציונלי|open\s*gym)/i.test(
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
  const clean = normalizeForIntentMatching(text);
  for (const entry of DAY_ALIASES) {
    if (entry.patterns.some((p) => p.test(clean))) {
      return entry.day;
    }
  }
  return detectRelativeDay(clean).day;
}

export function detectPricingPlan(text: string): PricingPlanKey | null {
  const clean = normalizeForIntentMatching(text);

  const hasTrial = /(?:ניסיון|נסיון|לנסות|להתנסות|אימון\s+ראשון|שיעור\s+ראשון)/.test(clean);
  const hasPass = /(?:כרטיסי|10\s*כניסות|עשר\s*כניסות)/.test(clean);
  const has3Mo = /(?:תלת|שלושה?\s*חודש|3\s*חודש|רבעוני|לשלושה|\bרבע\b)/.test(clean);
  const has6Mo = /(?:חצי[-\s]*שנ|חצי\s*שנה|שישה?\s*חודש|6\s*חודש|לשישה)/.test(clean);
  const hasAnnual =
    /(?:(?<!חצי[-\s])(?<!חצי)שנתי|(?<![א-ת])(?:ל|ה|ב)?שנה(?![א-ת])|12\s*חודש|שניים\s*עשר\s*חודש)/.test(
      clean
    ) && !/חצי\s*שנה|חצי[-\s]*שנתי/.test(clean);
  const hasCheapest = /(?:הכי\s*זול|הזול\s*ביותר|הכי\s*משתלם|הכי\s*זולה|המסלול\s*הזול)/.test(
    clean
  );
  const hasMonthly =
    (/(?<![א-ת])(?:ל|ה|ב|ו|של)?חודשי?(?![א-ת])/.test(clean) ||
      /(?:כל\s+חודש|המנוי\s+הרגיל|מנוי\s+רגיל|מסלול\s+רגיל|חודשי\s*\?|לחודש)/.test(clean)) &&
    !has3Mo &&
    !has6Mo &&
    !hasAnnual &&
    !hasPass;
  const hasPayment =
    /(?:הוראת\s*קבע|אשראי|מסגרת|איך\s+משלמים|אמצעי\s+תשלום|משלמים\s+ב)/.test(clean);
  const hasAll =
    /(?:מחירון|מסלולים|כמה\s+עולים|המחירים|כל\s+המחירים|מה\s+המחירים|איזה\s+מנויים|כמה\s+עולה\s+מנוי|כמה\s+עולה\s+אצלכם|אפשר\s+מחירים|שלח\s+מחירים|מחירים\s*\?)/.test(
      clean
    );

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
  const clean = normalizeForIntentMatching(text);
  // Existing-member billing issue ("תשלום לא עבר") shouldn't trigger pricing menu dump
  if (detectExistingServiceTopic(clean) === 'billing') {
    return false;
  }

  if (
    /(?:מחיר|מחירים|מחירון|עלות|עולה|כמה\s+עול|כמה\s+זה|כמה\s+אני\s+משלם|כמה\s+משלמים|כמה\s+יוצא|כמה\s+עולים|מנוי|מסלול|מסלולים|כרטיסייה|ניסיון|נסיון|לנסות|להתנסות|תשלום|משלמים|הוראת\s+קבע|מסגרת\s+אשראי|הכי\s+זול|הזול\s+ביותר|הכי\s+משתלם|UNLIMITED|חודשי?|תלת[-\s]*חודשי|שלושה?\s*חודש|3\s*חודש|רבעוני|חצי\s*שנ|6\s*חודש|שנתי|(?<![א-ת])(?:ל|ה|ב|ו)?שנה(?![א-ת])|(?<![א-ת])השנתי(?![א-ת]))/i.test(
      clean
    )
  ) {
    if (/לא\s+משנה|שנה\s+טובה/.test(clean) && clean.split(' ').length <= 4) {
      return false;
    }
    return true;
  }

  const inPricingContext =
    prevState?.currentTopic === 'pricing' ||
    prevState?.lastQuestionType === 'pricing_menu' ||
    prevState?.lastQuestionType === 'pricing_offer' ||
    prevState?.lastQuestionType === 'clarify_pricing';

  if (
    inPricingContext &&
    /^(?:כמה|ומה|ו?ה?שנה|ו?ה?חצי|ו?ה?רגיל|ו?ב?תשלום|ו?ל?חצי\s+שנה|ו?ל?שלושה\s+חודשים|ו?ל?שנה|ו?רבעוני)[?!.,\s]*$/.test(
      clean
    )
  ) {
    return true;
  }

  return false;
}

export function detectLocationIntent(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (/לא\s+משנה\s+איפה|איפה\s+היית/.test(clean)) {
    return false;
  }
  return /(?:איפה\s+אתם|איפה\s+הסטודיו|איפה\s+נמצא|איפה\s+זה|איפ[הו]\s*\?|^(?:ה)?איפ[הו][!.,?\s]*$|מה\s+הכתובת|אפשר\s+(?:את\s+)?ה?כתובת|כתובת\s+בבקשה|^(?:ה)?כתובת[!.,?\s]*$|תשלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:מיקום|כתובת|לוקיישן|לינק|קישור)|שלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:מיקום|כתובת|לוקיישן)|^(?:ה)?(?:מיקום|לוקיישן|ניווט|וייז|waze)[!.,?\s]*$|איך\s+מגיעים|הנחיות\s+הגעה|הוראות\s+הגעה|דרך\s+להגיע|להגיע\s+אליכם|קישור\s+ל(?:ניווט|מיקום|מפה|גוגל\s*מפ)|נקודת\s+ציון|באיז[הו]\s+(?:אזור|עיר|רחוב|מקום)|בעלי\s+המלאכה|אתם\s+בגדרה|בגדרה\s*\?|קרובים\s+למרכז\s+גדרה|מרכז\s+גדרה|מיקום\s+(?:שלכם|של\s+הסטודיו|מדויק)|הכתובת\s+שלכם)/i.test(
    clean
  );
}

export function detectLocationSubType(text: string): LocationSubType {
  const clean = normalizeForIntentMatching(text);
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
  const clean = normalizeForIntentMatching(text);
  return /(?:כבר\s+מתאמן(?:ת)?|מתאמן(?:ת)?\s+אצלכם|מתאמן(?:ת)?\s+קיים|מתאמנת\s+קיימת|אני\s+מנוי(?:ה)?\s+אצלכם|יש\s+לי\s+(?:כבר\s+)?מנוי|אני\s+רשום(?:ה)?\s+אצלכם|כבר\s+רשום(?:ה)?|יש\s+לי\s+כרטיסיי?ה|כבר\s+הייתי\s+בניסיון|חבר(?:ת)?\s+סטודיו|מנוי(?:ה)?\s+קיים|במנוי\s+שלי|את\s+המנוי\s+שלי)/i.test(
    clean
  );
}

export function detectTrialOrBookingIntent(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /(?:בוא\s+נקבע|נקבע\s+אימון|(?<![א-ת])נקבע(?![א-ת])|אפשר\s+לקבוע|רוצה\s+לקבוע|לקבוע\s+אימון|לקבוע\s+ניסיון|תרשום\s+אותי|רוצה\s+להירשם|רוצה\s+להרשם|איך\s+נרשמים|איך\s+מצטרפים|להתחיל\s+להתאמן|רוצה\s+להתחיל|בא\s+לי\s+להתחיל|אפשר\s+להתחיל|להתחיל\s+(?:היום|מחר)|איך\s+מתחילים|אפשר\s+להגיע\s+(?:היום|מחר|לאימון|אליכם)?|אני\s+רוצה\s+להגיע|לבוא\s+להתנסות|רוצה\s+להתנסות|לבוא\s+לאימון|אפשר\s+לבוא\s+לאימון|אפשר\s+לבוא\s+להתאמן|רוצה\s+לבוא\s+להתאמן|מתי\s+אפשר\s+להגיע|מתי\s+אפשר\s+לבוא|רוצה\s+לשריין|מעוניין(?:ת)?\s+באימון|מעוניין(?:ת)?\s+להצטרף|רוצה\s+להצטרף|בא\s+לי\s+לנסות)/i.test(
    clean
  );
}

export function detectScheduleIntent(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  const withoutTrialPhrase = clean.replace(/אימון\s+ניסיון|אימון\s+נסיון/g, '');
  if (/(?<![א-ת])אין\s+לי\s+כוח(?![א-ת])|עייף|עייפה|מותש/.test(clean)) {
    return false;
  }
  return /(?:אימונים|אימון|שיעור|שיעורים|לוח|לוז|מערכת\s+שעות|שעות\s+אימונים|שעות\s+פעילות|מתי\s+יש|איזה\s+אימון|פונקציונלי|פילאטיס|טאבאטה|טבטה|קיק\s*בוקס|open\s*gym|(?<![א-ת])כוח(?![א-ת])|עיצוב|בבוקר|בערב|יש\s+היום|יש\s+מחר)/i.test(
    withoutTrialPhrase
  );
}

export function detectAffirmative(text: string): boolean {
  const clean = normalizeHebrewText(text);
  if (/(?<![א-ת])לא(?![א-ת])/.test(clean)) return false;
  return /^(?:כן+|בטח|כמובן|אשמח|תעביר|תעבירו|העבר|מעוניין|מעוניינת|סבבה|אוקיי|אוקי|יאללה|כן\s+בטח|כן\s+תעביר|כן\s+אשמח|כן\s+מעוניין|כן\s+מעוניינת|כן\s+בבקשה|בכיף|הולך|נשמע\s+טוב|סגור|אני\s+רוצה|תשלח|ברור|שלח|ספרי|ספר)[!.?\s😊👍💪]*$/i.test(
    clean
  );
}

export function detectNegative(text: string): boolean {
  const clean = normalizeHebrewText(text);
  return /^(?:לא+|לא\s+תודה|לא\s+צריך|לא\s+רוצה|לא\s+מעוניין|לא\s+מעוניינת|עזוב|לא\s+כרגע|בינתיים\s+לא|פעם\s+אחרת|מוותר|מוותרת|סבבה\s+לא|אין\s+צורך|עזוב\s+לא)[!.?\s😊👍]*$/i.test(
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

  const rejectsBot =
    /(?:לא\s+(?:רוצה|בא\s+לי|מעוניין|מעוניינת)\s+(?:לדבר\s+עם\s+)?(?:ה?בוט|רובוט|מענה\s+אוטומטי|ai)|די\s+עם\s+ה?בוט|נמאס\s+מ?ה?בוט|בלי\s+בוט)/i.test(
      clean
    );
  if (rejectsBot) {
    return true;
  }

  if (
    /(?:^|[\s,.!?])(?:לא\s+(?:צריך|צריכה|רוצה|מעוניין|מעוניינת|בא\s+לי|להעביר)|אל\s+(?:תעביר|תעבירו|תחבר|תפנה|תקשר)|בלי\s+(?:נציג|נצייג|נצג|נאציג|מאמן|מנהל))(?:\s|$|[\s,.!?])/i.test(
      clean
    ) &&
    !/(?:רוצה\s+לדבר\s+עם\s+(?:נציג|נצייג|נצג|נאציג|בן\s*-?\s*אדם|בנאדם|אדם|אנושי|מאמן|מנהל|צוות|מישהו))/.test(clean)
  ) {
    return false;
  }

  if (
    /(?:אמרתם\s+ש(?:ה)?נציג|אמרת\s+ש(?:ה)?נציג|הנציג\s+(?:אמר|הבטיח|כתב|ענה|חזר|יבדוק|דיבר|שלהם|של\s+[א-ת]+)|נציג\s+(?:כבר\s+)?(?:חזר|דיבר|ענה|אמר)\s+אלי|כבר\s+דיברתי\s+עם\s+(?:נציג|מנהל|מישהו|הצוות)|יש\s+לי\s+שאלה\s+שנציג)/i.test(
      clean
    )
  ) {
    return false;
  }

  if (
    /^(?:מי\s+(?:בצוות|הצוות|המאמן|המאמנים|הנציג|מנהל|המנהל)|כמה\s+(?:מאמנים|נציגים|אנשי\s+צוות)|איך\s+הצוות|האם\s+המאמנים)/i.test(
      clean
    )
  ) {
    return false;
  }

  const repWord = '(?:נציג(?:ה|ים|י)?|נציי+ג|נציגג+|נצג|נאציג|נציך)';

  if (
    new RegExp(
      `^(?:${repWord}|${repWord}\\s+(?:אנושי(?:ת)?|שירות|בבקשה|דחוף)|דחוף\\s+${repWord}|מענה\\s+אנושי|שי?רות\\s+(?:לקוחות|אנושי)|בן\\s*-?\\s*אדם|בנאדם|אדם\\s+אמיתי|מנהל(?:ת)?\\s+בבקשה|הנהלה\\s+בבקשה)[!.,?\\s🙏😊🤝]*$`,
      'i'
    ).test(clean)
  ) {
    return true;
  }

  const humanTarget =
    `(?:${repWord}|בן\\s*-?\\s*אדם|בנאדם|אדם(?:\\s+אמיתי)?|אנושי(?:ת)?|מאמן(?:ת)?|מנהל(?:ת)?|אחראי(?:ת)?|בעלים|ה?צוות|אנשי\\s+צוות|הנהלה|שי?רות\\s+(?:לקוחות|אנושי)|מישהו(?:\\s+(?:מהצוות|אנושי|אמיתי|חי|שאפשר\\s+לדבר\\s+איתו))?)`;

  const requestPatterns: RegExp[] = [
    new RegExp(
      `(?<![א-ת])(?:אפשר|תביא|תביאו|תביאי|תן\\s+לי|תנו\\s+לי|רוצה|צריך|צריכה|חייב|חייבת|בא\\s+לי|אשמח|מבקש|מבקשת)\\s+(?:בבקשה\\s+)?(?:לי\\s+)?(?:ל|את\\s+ה)?${humanTarget}(?![א-ת])`,
      'i'
    ),
    new RegExp(
      `(?<![א-ת])(?:תעביר|תעבירו|תעבירי|תחבר|תחברו|תחברי|להעביר|לחבר|הפנה|תפנה|תקשר)(?:\\s+(?:אותי|אלי|לפנייה|את\\s+הפנייה))?\\s+(?:ל|אל\\s+ה?|עבור\\s+ה?)?${humanTarget}(?![א-ת])`,
      'i'
    ),
    new RegExp(
      `(?<![א-ת])(?:לדבר|לשוחח|להתכתב)\\s+(?:עם|אם)\\s+(?:ה)?${humanTarget}(?![א-ת])`,
      'i'
    ),
    /(?<![א-ת])יש\s+(?:כאן\s+|פה\s+)?(?:מישהו|נציג|בן\s*-?\s*אדם|מנהל)\s+(?:שאפשר\s+לדבר\s+איתו|מהצוות|אמיתי|זמין)(?![א-ת])/i,
    new RegExp(
      `(?<![א-ת])(?:ש|אפשר\\s+ש|רוצה\\s+ש|אשמח\\s+ש)(?:ה)?${humanTarget}\\s+(?:יחזור|תחזור|יחזרו|יצור|תיצור|יתקשר|תתקשר|ידבר|תדבר)\\s+(?:אליי?|איתי|עמי)(?![א-ת])`,
      'i'
    ),
    /(?<![א-ת])(?:תחזרו|תחזור|תתקשרו|תתקשר)\s+אלי(?:י)?(?![א-ת])/i,
    new RegExp(
      `(?<![א-ת])(?:מענה\\s+אנושי|${repWord}\\s+אנושי(?:ת)?|שי?רות\\s+(?:לקוחות|אנושי)|תעביר\\s+אותי|תעבירו\\s+אותי)(?![א-ת])`,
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
    normalized.match(/(?:של|בשעה|ל-|ב-|שעה)\s*(\d{1,2})\b/) ||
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

function mergeUnique(existing: string[] | undefined, additions: string[], max = 10): string[] {
  const set = new Set<string>(existing ?? []);
  for (const item of additions) {
    if (item && item.trim()) set.add(item.trim());
  }
  return Array.from(set).slice(-max);
}

function computeSalesStage(params: {
  prevStage: SalesStage;
  customerSegment: CustomerSegment;
  isPricingTopic: boolean;
  isPlanComparison: boolean;
  isScheduleTopic: boolean;
  isLocationTopic: boolean;
  isTrialOrBooking: boolean;
  detectedPlan: PricingPlanKey | null;
  detectedObjection: ObjectionType | null;
  explicitHandoffRequested: boolean;
  userText: string;
}): SalesStage {
  if (params.customerSegment === 'existing') return 'existing_member';
  if (params.detectedObjection && params.detectedObjection !== 'beginner_new') {
    return 'hesitating';
  }
  if (/רוצה\s+להצטרף|מעוניין(?:ת)?\s+להצטרף|איך\s+מצטרפים|להירשם\s+למנוי|להרשם\s+למנוי|תרשום\s+אותי/.test(params.userText)) {
    return 'joining_request';
  }
  if (params.detectedPlan === 'trial' || /אימון\s+ניסיון|אימון\s+נסיון|לבוא\s+להתנסות|לקבוע\s+ניסיון/.test(params.userText)) {
    return 'booking_trial';
  }
  if (params.isTrialOrBooking) {
    return 'ready_to_start';
  }
  if (params.isPlanComparison || (params.detectedPlan && params.prevStage === 'checking_pricing')) {
    return 'comparing_plans';
  }
  if (params.isPricingTopic) {
    return 'checking_pricing';
  }
  if (params.isScheduleTopic || params.isLocationTopic || params.detectedObjection === 'beginner_new') {
    return 'seeking_info';
  }
  if (params.explicitHandoffRequested && params.prevStage === 'hesitating') {
    return 'hesitating';
  }
  return params.prevStage || 'initial_interest';
}

export function resolveTurnContext(
  prevState: ConversationStateRecord,
  userText: string
): ResolvedTurnContext {
  const clean = normalizeHebrewText(userText);
  const nowIso = new Date().toISOString();

  // Active thread never repeats opening greeting. Detect long gap (> 24h) strictly for tone awareness.
  const prevReplyMs = prevState.lastBotReplyAt ? Date.parse(prevState.lastBotReplyAt) : NaN;
  const isReturningAfterGap = Number.isFinite(prevReplyMs) && Date.now() - prevReplyMs > 24 * 60 * 60 * 1000;
  const allowGreeting = !prevState.greeted;

  const relDay = detectRelativeDay(clean);
  const mentionedDay = detectDayMention(clean);
  const detectedPlan = detectPricingPlan(clean);
  const isPricingTopic = detectPricingIntent(clean, prevState);
  const isPlanComparison = detectPlanComparison(clean);
  const isScheduleTopic = detectScheduleIntent(clean) || Boolean(mentionedDay);
  const isLocationTopic = detectLocationIntent(clean);
  const locationSubType = isLocationTopic ? detectLocationSubType(clean) : null;
  const existingServiceTopic = detectExistingServiceTopic(clean);
  const isExistingMemberSignal =
    detectExistingMemberIntent(clean) ||
    existingServiceTopic === 'freeze' ||
    existingServiceTopic === 'cancel' ||
    existingServiceTopic === 'billing' ||
    existingServiceTopic === 'update_details';
  const isExistingMember =
    isExistingMemberSignal ||
    prevState.customerSegment === 'existing' ||
    prevState.currentTopic === 'existing_member_booking';
  const isTrialOrBooking = detectTrialOrBookingIntent(clean);
  const isAffirmative = detectAffirmative(clean);
  const isNegative = detectNegative(clean);
  const explicitHandoffRequested = detectExplicitHandoffRequest(clean);
  const detectedObjection = detectObjection(clean);
  const detectedClassTypes = detectInterestedClassTypes(clean);
  const detectedName = detectCustomerName(clean);
  const isPromptInjectionSuspected = detectPromptInjectionAttempt(clean);
  const toneHint = detectToneHint(clean);
  const isUnclearMessage =
    !explicitHandoffRequested &&
    !isPricingTopic &&
    !isScheduleTopic &&
    !isLocationTopic &&
    !isTrialOrBooking &&
    !isAffirmative &&
    !isNegative &&
    !detectedObjection &&
    !existingServiceTopic &&
    detectUnclearMessage(clean);

  const prevQuestionType = prevState.lastQuestionType ?? null;
  const prevTopic = prevState.currentTopic;

  let nextTopic = prevState.currentTopic;
  let activeDay = prevState.activeDay;
  let offeredItems = prevState.offeredItems;
  let resolvedClassItem: { day: string; time: string; name: string } | null = null;
  let pendingHandoffItem = prevState.pendingHandoffItem;
  let awaitingHandoffConfirm = false;
  let handoffConfirmedNow = false;

  // Prevent numeric pricing terms (e.g., "3 חודשים", "6 חודשים", "10 כניסות") from colliding with class selection
  const classSelectionCandidate =
    !isPricingTopic && !detectedPlan && !isPlanComparison
      ? detectClassSelection(clean, offeredItems)
      : null;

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
  } else if (existingServiceTopic && !explicitHandoffRequested) {
    nextTopic = 'existing_member_service';
    pendingHandoffItem = null;
  } else if (isLocationTopic && !isPricingTopic && !isScheduleTopic) {
    nextTopic = 'location';
    pendingHandoffItem = null;
  } else if (mentionedDay) {
    nextTopic = 'schedule';
    activeDay = mentionedDay;
    offeredItems = WEEKLY_SCHEDULE[mentionedDay] ?? [];
    pendingHandoffItem = null;
  } else if ((isPricingTopic || isPlanComparison) && !classSelectionCandidate) {
    nextTopic = 'pricing';
    pendingHandoffItem = null;
  } else if (isScheduleTopic) {
    nextTopic = 'schedule';
  } else if (detectedObjection) {
    nextTopic = `objection_${detectedObjection}`;
  }

  if (classSelectionCandidate && activeDay && !explicitHandoffRequested) {
    resolvedClassItem = {
      day: activeDay,
      time: classSelectionCandidate.time,
      name: classSelectionCandidate.name,
    };
    nextTopic = 'class_interest';
    pendingHandoffItem = `${classSelectionCandidate.name} ב${activeDay} בשעה ${classSelectionCandidate.time}`;
  } else if (!explicitHandoffRequested && isExistingMember && isTrialOrBooking && !existingServiceTopic) {
    nextTopic = 'existing_member_booking';
    if (mentionedDay) {
      activeDay = mentionedDay;
      offeredItems = WEEKLY_SCHEDULE[mentionedDay] ?? [];
    }
    pendingHandoffItem = activeDay ? `אימון ב${activeDay} (לקוח קיים)` : 'תיאום אימון (לקוח קיים)';
  } else if (!explicitHandoffRequested && isTrialOrBooking && !isPricingTopic && !existingServiceTopic) {
    nextTopic = 'registration_request';
    if (mentionedDay) {
      activeDay = mentionedDay;
      offeredItems = WEEKLY_SCHEDULE[mentionedDay] ?? [];
    }
    if (!pendingHandoffItem && activeDay) {
      pendingHandoffItem = `אימון ניסיון ב${activeDay}`;
    }
  } else if (!explicitHandoffRequested && detectExistingMemberIntent(clean) && !existingServiceTopic) {
    nextTopic = 'existing_member_booking';
  }

  if (isNegative && prevQuestionType === 'explicit_handoff') {
    pendingHandoffItem = null;
    awaitingHandoffConfirm = false;
  }

  const nextSegment: CustomerSegment = isExistingMember
    ? 'existing'
    : prevState.customerSegment === 'new' || isTrialOrBooking || detectedObjection === 'beginner_new'
      ? 'new'
      : prevState.customerSegment ?? 'unknown';

  const nextObjections = detectedObjection
    ? (Array.from(new Set([...(prevState.objectionsRaised ?? []), detectedObjection])).slice(-8) as ObjectionType[])
    : (prevState.objectionsRaised ?? []);

  const nextSalesStage = computeSalesStage({
    prevStage: prevState.salesStage ?? 'initial_interest',
    customerSegment: nextSegment,
    isPricingTopic,
    isPlanComparison,
    isScheduleTopic,
    isLocationTopic,
    isTrialOrBooking,
    detectedPlan,
    detectedObjection,
    explicitHandoffRequested,
    userText: clean,
  });

  const nextState: ConversationStateRecord = {
    ...prevState,
    greeted: true,
    currentTopic: nextTopic,
    activeDay,
    offeredItems,
    pendingHandoffItem,
    awaitingHandoffConfirm,
    updatedAt: nowIso,
    customerName: detectedName ?? prevState.customerName ?? null,
    customerSegment: nextSegment,
    salesStage: nextSalesStage,
    interestedClassTypes: mergeUnique(prevState.interestedClassTypes, detectedClassTypes, 8),
    shownPlans: prevState.shownPlans ?? [],
    shownFullPricing: Boolean(prevState.shownFullPricing),
    trialOffered: Boolean(prevState.trialOffered),
    humanRequestedBefore: Boolean(prevState.humanRequestedBefore || explicitHandoffRequested),
    objectionsRaised: nextObjections,
    lastObjection: detectedObjection ?? prevState.lastObjection ?? null,
    turnCount: (prevState.turnCount ?? 0) + 1,
    clarificationCount: isUnclearMessage
      ? (prevState.clarificationCount ?? 0) + 1
      : prevState.clarificationCount ?? 0,
    lastUserMessageAt: nowIso,
  };

  return {
    nextState,
    prevQuestionType,
    prevTopic,
    allowGreeting,
    isReturningAfterGap,
    resolvedClassItem,
    handoffConfirmedNow,
    explicitHandoffRequested,
    isPricingTopic,
    isPlanComparison,
    isScheduleTopic,
    isLocationTopic,
    locationSubType,
    isTrialOrBooking,
    isExistingMember,
    existingServiceTopic,
    isAffirmative,
    isNegative,
    detectedPlan,
    detectedObjection,
    detectedClassTypes,
    detectedName,
    isUnclearMessage,
    isPromptInjectionSuspected,
    toneHint,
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

function detectPlansMentionedInReply(botReply: string): {
  plans: string[];
  isFullMenu: boolean;
  mentionsTrial: boolean;
} {
  const plans: string[] = [];
  if (/410/.test(botReply) && /חודשי/.test(botReply)) plans.push('monthly');
  if (/385/.test(botReply) && /תלת/.test(botReply)) plans.push('quarterly');
  if (/360/.test(botReply) && /חצי/.test(botReply)) plans.push('half_year');
  if (/335/.test(botReply) && /שנתי/.test(botReply)) plans.push('annual');
  if (/450/.test(botReply) && /כרטיסי/.test(botReply)) plans.push('ten_pass');
  const mentionsTrial = /50\s*₪|אימון\s+ניסיון/.test(botReply);
  if (mentionsTrial) plans.push('trial');
  const isFullMenu = plans.filter((p) => p !== 'trial').length >= 4;
  return { plans, isFullMenu, mentionsTrial };
}

export function updateStateFromBotReply(
  state: ConversationStateRecord,
  botReply: string,
  explicitQuestionType?: ConversationQuestionType | null,
  explicitIntent?: string | null
): ConversationStateRecord {
  const questionMatch = botReply.match(/([^.!?\n]+\?)\s*$/);
  const lastBotQuestion = questionMatch ? questionMatch[1].trim() : null;
  const lastQuestionType = classifyBotQuestionType(botReply, explicitQuestionType);
  const replyFacts = detectPlansMentionedInReply(botReply);

  return {
    ...state,
    greeted: true,
    lastBotQuestion,
    lastQuestionType,
    lastIntent: explicitIntent ?? state.lastIntent ?? null,
    shownPlans: mergeUnique(state.shownPlans, replyFacts.plans, 8),
    shownFullPricing: Boolean(state.shownFullPricing || replyFacts.isFullMenu),
    trialOffered: Boolean(state.trialOffered || replyFacts.mentionsTrial),
    // STRICT: ONLY await handoff confirmation if the bot explicitly asked to transfer to a human!
    awaitingHandoffConfirm: lastQuestionType === 'explicit_handoff',
    lastBotReplyAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
