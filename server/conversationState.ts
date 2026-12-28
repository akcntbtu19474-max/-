import { TRIAL_PAYMENT_URL, WEEKLY_SCHEDULE, type StudioInfoSubType } from './studioKnowledge.ts';
import type {
  ConversationQuestionType,
  ConversationStateRecord,
  CustomerLifecycleStage,
  CustomerMemoryFact,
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

export type ToneHint =
  | 'light'
  | 'playful'
  | 'excited'
  | 'hesitant'
  | 'disappointed'
  | 'rushed'
  | 'satisfied'
  | 'serious'
  | 'frustrated'
  | 'neutral';

export type ExistingServiceTopic =
  | 'freeze'
  | 'unfreeze'
  | 'cancel'
  | 'billing'
  | 'registration_issue'
  | 'update_details'
  | 'general_service';

export type MemberInfoQueryType =
  | 'membership_end'
  | 'membership_type'
  | 'remaining_entries'
  | 'entry_blocked'
  | 'renew_membership'
  | 'change_plan'
  | 'policy_question'
  | 'remaining_spots'
  | 'how_to_register'
  | 'how_to_cancel_class'
  | 'studio_open_today'
  | 'schedule_change'
  | 'next_workout';

export type PrivacyRequestType = 'correct' | 'delete' | 'access_info' | 'marketing_opt_out';

export type ServiceIssueType =
  | 'complaint'
  | 'compensation'
  | 'coach_feedback'
  | 'confirmation_missing';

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
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u0591-\u05C7]/g, '')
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
    .replace(/איפהה+/g, 'איפה')
    .replace(/עולהה+/g, 'עולה')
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
    .replace(/כרטיסיה|כרטיסה|כרטיסיי(?!ה)/g, 'כרטיסייה')
    .replace(/קישו+ר|קיסור|קשור\s+(?:ל|של)/g, 'קישור')
    .replace(/לינקים|לנק(?=\s|$|[?!.])/g, 'לינק')
    .replace(/לתשלום|לשלם\s+על/g, 'תשלום')
    .replace(/משלמם|משלמיים/g, 'משלמים')
    .replace(/להרשם|להירשמ|להרשמ|לרשם/g, 'להירשם')
    .replace(/ניסון|נסין|ניסיון\s*\./g, 'ניסיון')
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
    .replace(/מהלוז|מהלו"ז|מלוז/g, 'מה לוח שעות')
    .replace(/כממה/g, 'כמה')
    .replace(/אייך(?![א-ת])/g, 'איך')
    .replace(/תשלחלי|שלחילי|שלחלי/g, 'שלח לי')
    .replace(/להקפא(?![א-ת])/g, 'להקפיא')
    .replace(/מינוי(?![א-ת])/g, 'מנוי')
    .replace(/(?<![א-ת])חדשי(?![א-ת])/g, 'חודשי')
    .replace(/תלת\s+חדשי/g, 'תלת חודשי')
    .replace(/פלטייס|פיליטיס/g, 'פילאטיס')
    .replace(/קיקבוכס|קיק\s*בוכס/g, 'קיק בוקס')
    .replace(/מהקפא|(?<![א-ת])הקפא(?![א-ת])/g, 'הקפאה')
    .replace(/מחכיםלי|מחיריםלי/g, 'מחירים')
    .replace(/מחרי(?=\s|$|[?!.])/g, 'מחיר')
    .replace(/נסייון|אימונניסיון|אימוןנסיוני/g, 'אימון ניסיון')
    .replace(/חצישנתי/g, 'חצי שנתי')
    .replace(/תמנוי(?![א-ת])/g, 'את המנוי')
    .replace(/תבקשה(?![א-ת])/g, 'את הבקשה')
    .replace(/תאימון(?![א-ת])/g, 'את האימון')
    .replace(/תההקפאה|תהקפאה(?![א-ת])/g, 'את ההקפאה')
    .replace(/באלי|באלי\s+/g, 'בא לי ')
    .replace(/ד["']?א(?=\s|$|[,.:])/g, 'אגב')
    .replace(/תכל'?ס/g, 'תכלס')
    .replace(/סבבוש|סבב(?=\s|$|[!.])/g, 'סבבה')
    .replace(/סטאטוס/g, 'סטטוס')
    .replace(/כולל\s+הכול/g, 'כולל הכל')
    .replace(/\bhow\s+much\b/gi, 'כמה עולה')
    .replace(/\bprices?\b|\bpricing\b/gi, 'מחירים')
    .replace(/\bschedule\b/gi, 'מערכת שעות')
    .replace(/\btrial\b/gi, 'ניסיון')
    .replace(/\bfreeze\b/gi, 'הקפאה')
    .replace(/\bcancel\b/gi, 'ביטול')
    .replace(/\bhuman\b|\brep\b/gi, 'נציג')
    .replace(/\blink\b/gi, 'קישור')
    .replace(/\bwhere\s+are\s+you\b|\blocation\b/gi, 'איפה אתם')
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

export type HealthPainLevel = 'none' | 'mild_pain' | 'injury_or_medical' | 'red_flag';

export type RankedIntentCategory =
  | 'prompt_injection'
  | 'explicit_handoff'
  | 'safety_health'
  | 'bot_error_apology'
  | 'frustrated_complaint'
  | 'trial_payment_link'
  | 'discount_honest'
  | 'existing_service'
  | 'request_status'
  | 'reschedule_empathy'
  | 'objection_hesitation'
  | 'arbox_live_query'
  | 'pricing_query'
  | 'schedule_query'
  | 'location_query'
  | 'studio_info'
  | 'small_talk'
  | 'out_of_scope'
  | 'general_ai';

export interface ResolvedTurnContext {
  nextState: ConversationStateRecord;
  prevQuestionType: ConversationQuestionType | null;
  prevTopic: string;
  allowGreeting: boolean;
  isReturningAfterGap: boolean;
  isStaleContextReset: boolean;
  resolvedClassItem: { day: string; time: string; name: string } | null;
  handoffConfirmedNow: boolean;
  explicitHandoffRequested: boolean;
  isPricingTopic: boolean;
  isPlanComparison: boolean;
  isScheduleTopic: boolean;
  isLocationTopic: boolean;
  locationSubType: LocationSubType | null;
  isStudioInfoTopic: boolean;
  studioInfoSubType: StudioInfoSubType | null;
  isTrialOrBooking: boolean;
  isWalkInQuestion: boolean;
  isExplicitNewCustomer: boolean;
  isTrialPaymentLinkRequest: boolean;
  isExplicitLinkResend: boolean;
  detectedPriceAmount: number | null;
  topicSwitched: boolean;
  isExistingMember: boolean;
  existingServiceTopic: ExistingServiceTopic | null;
  isRequestStatusQuery: boolean;
  isComplaint: boolean;
  isMultiQuestion: boolean;
  detectedGoal: string | null;
  isAffirmative: boolean;
  isNegative: boolean;
  detectedPlan: PricingPlanKey | null;
  detectedObjection: ObjectionType | null;
  detectedClassTypes: string[];
  detectedName: string | null;
  isUnclearMessage: boolean;
  isPromptInjectionSuspected: boolean;
  isOptOutRequested: boolean;
  isSelfCorrection: boolean;
  toneHint: ToneHint;
  mentionedDay: string | null;
  missedDay: string | null;
  isRescheduleRequest: boolean;
  isPositiveMomentum: boolean;
  isDiscountRequest: boolean;
  isShortMessage: boolean;
  isRelativeToday: boolean;
  isRelativeTomorrow: boolean;
  healthPainLevel: HealthPainLevel;
  healthMentionedTime: string | null;
  isBotErrorComplaint: boolean;
  isOutOfScope: boolean;
  isBackgroundClassMention: boolean;
  allowArboxLookup: boolean;
  primaryIntent: RankedIntentCategory;
  rankedIntents: RankedIntentCategory[];
  detectedSubstantiveIntents: RankedIntentCategory[];
  isAbsenceReturn: boolean;
  memberInfoQuery: MemberInfoQueryType | null;
  privacyRequest: PrivacyRequestType | null;
  serviceIssueType: ServiceIssueType | null;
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
    /^(?:(?:היי+|שלום|אהלן)[,!\s]+)?אני\s+(?!(?:לא|כבר|רוצה|צריך|צריכה|מעוניין|מעוניינת|מחפש|מחפשת|בן|בת|גר|גרה|מנוי|מנויה|רשום|רשומה|מתאמן|מתאמנת|מתעניין|מתעניינת|חוזר|חוזרת|חדש|חדשה|מתחיל|מתחילה|עייף|עייפה|בחופש|ממהר|ממהרת|חושב|חושבת|אחשוב|מאוכזב|מאוכזבת|כועס|כועסת|מגיע|מגיעה|יכול|יכולה|אוכל|מנסה|בא|באה|ממש|רק|עוד|גם|אחרי|לפני|בדרך|סובל|סובלת|מרגיש|מרגישה|פצוע|פצועה|בהריון|בהיריון|לאחר)(?:[,\s.!]|$))([א-ת]{2,12})(?:[,\s.!]|$)/i
  );
  if (introMatch) {
    const candidate = introMatch[1].trim();
    if (!NAME_STOP_WORDS.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

export function detectHealthPainContext(text: string): {
  level: HealthPainLevel;
  mentionedTime: string | null;
} {
  const clean = normalizeHebrewText(text);
  const timeMatch = clean.match(/(?<!\d)(\d{1,2}:\d{2})(?!\d)/);
  const mentionedTime = timeMatch ? timeMatch[1]! : null;

  // Red-flag symptoms requiring prompt medical evaluation
  if (
    /(?:כאב(?:ים)?\s+(?:חד\s+)?בחזה|לחץ\s+בחזה|קוצר\s+נשימה|קושי\s+לנשום|סחרחורת|התעלפתי|עילפון|אובדן\s+הכרה|הקרנה\s+ל(?:רגל|יד|גב)|מקרין\s+ל(?:רגל|יד)|נימול|נרדמ[הות]\s+לי|חוסר\s+תחושה|כאב\s+חד\s+(?:מאוד|ומחמיר)|חום\s+גבוה|שיתוק|דימום)/i.test(
      clean
    )
  ) {
    return { level: 'red_flag', mentionedTime };
  }

  // Acute injury, post-surgery, pregnancy/postpartum, or diagnosed medical limitation
  if (
    /(?:פציעה|נפצעתי|נקע|סובבתי\s+(?:את\s+)?(?:ה?ברך|ה?קרסול|ה?רגל|ה?כתף)|שבר|קרע|פריצת\s+דיסק|בלט\s+דיסק|דלקת|ניתוח|אחרי\s+ניתוח|בהריון|הריון|אחרי\s+לידה|פיזיותרפיה|פיזיוטרפיה|אורתופד|אישור\s+רפואי|מגבלה\s+רפואית|בעיה\s+רפואית|בעיות\s+לב|לחץ\s+דם|תרופות|מחלה\s+כרונית|הרופא\s+אמר\s+(?:לי\s+)?(?:לנוח|לא\s+להתאמן))/i.test(
      clean
    )
  ) {
    return { level: 'injury_or_medical', mentionedTime };
  }

  // Everyday pain / physical discomfort (e.g. "כואב לי הגב", "נתפס לי הצוואר", "כאבי ברכיים")
  if (
    /(?:כואב(?:ת|ים|ות)?\s+(?:לי\s+)?|כאב(?:י|ים)?\s+(?:ב)?|תפוס\s+לי|נתפס\s+לי|תפוסה\s+לי|מציק\s+לי\s+(?:ב)?|רגישות\s+ב)(?:ה?גב|ה?ברך|ברכיים|ה?כתף|כתפיים|ה?צוואר|ה?קרסול|ה?שריר|ה?יד|ה?רגל|רגליים|ה?מפשעה|ה?ירך|ה?גוף|ה?בטן|ה?ראש|ה?מרפק|ה?מפרק)?|(?:כאב|כאבים)\s+(?:בגב|בברך|בברכיים|בכתף|בצוואר|ברגל|ביד|בקרסול|בירך|בשריר|בבטן|בראש)/i.test(
      clean
    )
  ) {
    if (/(?:כואב\s+לי\s+(?:ה?לב|בכיס|הכיס))/.test(clean) && !/(?:גב|ברך|כתף|צוואר|רגל|קרסול|שריר|פציעה)/.test(clean)) {
      return { level: 'none', mentionedTime: null };
    }
    if (
      /(?:כואב|כאבים|כאב|תפוס|נתפס|נתפסה|מציק|רגישות)/.test(clean) &&
      /(?:גב|ברך|ברכיים|כתף|כתפיים|צוואר|קרסול|שריר|יד|רגל|רגליים|מפשעה|ירך|מרפק|מפרק|שורש\s+כף|כף\s+רגל|כף\s+יד|גוף|ראש|בטן|לי\s+הכול|הכל)/.test(
        clean
      )
    ) {
      return { level: 'mild_pain', mentionedTime };
    }
    if (/(?:כואב\s+לי\s+מאוד|כואב\s+לי|כאבים\s+חזקים)/.test(clean)) {
      return { level: 'mild_pain', mentionedTime };
    }
  }

  if (/(?:לא\s+מרגיש(?:ה)?\s+(?:טוב|במיטבי)|חולה|חולשה|מצוננ(?:ת)?|עם\s+חום)/.test(clean)) {
    return { level: 'mild_pain', mentionedTime };
  }

  return { level: 'none', mentionedTime: null };
}

export function detectBotErrorComplaint(text: string): boolean {
  const clean = normalizeHebrewText(text);
  return /(?:לא\s+ענית(?:\s+לי)?\s+(?:על\s+)?מה\s+ששאלתי|זו\s+לא\s+התשובה|זה\s+לא\s+מה\s+ששאלתי|לא\s+קשור\s+למה\s+ששאלתי|ענית\s+לא\s+(?:קשור|לעניין)|אתה\s+לא\s+מבין\s+אותי|לא\s+הבנת\s+אותי|למה\s+(?:אתה\s+(?:שולח|נותן)|שלחת(?:\s+לי)?)(?:\s+את)?\s+(?:דוח|ה?אימון|ה?שיעור|זה|את\s+זה|לי)|שוב\s+אותה\s+תשובה|תענה\s+(?:כבר\s+)?על\s+מה\s+ששאלתי|טעית\s+בתשובה|התשובה\s+הקודמת\s+לא\s+עזרה)/i.test(
    clean
  );
}

export function detectOutOfScopeQuery(text: string): boolean {
  const clean = normalizeHebrewText(text);
  // Weather/politics/recipes/code remain out-of-scope even if they mention the city name "גדרה"
  if (/(?:מזג\s+ה?אוויר|תחזית|בחירות|פוליטיקה|ממשלה|בורסה|מניות|ביטקוין|קריפטו|מתכון\s+ל|עוגת\s+שוקולד|שיעורי\s+בית|תכתוב\s+לי\s+קוד|פייתון|ג'?אווה\s*סקריפט|כמה\s+זה\s+\d+\s*[+\-*/x×]\s*\d+|מי\s+ניצח\s+במשחק|תוצאת\s+משחק)/i.test(clean)) {
    if (!/(?:אימון|אימונים|סטודיו|מנוי|כרטיסייה|ניסיון|מחיר|לו"?ז|שעה|פילאטיס|כוח|קיקבוקס|טאבאטה)/.test(clean)) {
      return true;
    }
  }
  return false;
}

export function detectExplicitLinkResendRequest(text: string): boolean {
  const clean = normalizeHebrewText(text);
  return /(?:(?:שלח|תשלח|תשלחי)\s+(?:לי\s+)?(?:שוב|מחדש|עוד\s+פעם)\s+(?:את\s+)?(?:ה?קישור|ה?לינק)|(?:שלח|תשלח|תשלחי)\s+(?:לי\s+)?(?:את\s+)?(?:ה?קישור|ה?לינק)\s+(?:שוב|מחדש|עוד\s+פעם)|לא\s+קיבלתי\s+(?:את\s+)?(?:ה?קישור|ה?לינק)|איבדתי\s+(?:את\s+)?(?:ה?קישור|ה?לינק)|אפשר\s+(?:שוב|עוד\s+פעם)\s+(?:את\s+)?(?:ה?קישור|ה?לינק))/i.test(
    clean
  );
}

/**
 * True when a message mentions a class or hour ONLY as personal background context
 * (e.g. "אני רשומה לשעה 17:30", "מתלבטת אם להגיע לאימון של 18:00") rather than asking
 * about occupancy, availability, schedule, or new booking.
 */
export function detectBackgroundClassMention(text: string): boolean {
  const clean = normalizeHebrewText(text);
  const hasExplicitArboxAsk =
    /(?:כמה\s+(?:אנשים|מתאמנים|רשומים|נרשמים|נרשמו|פנוי|נשאר|נשארו|מקומות)|יש\s+מקום|נשאר\s+מקום|מלא\??|תפוסה|עמוס|רשימת\s+המתנה|הכי\s+פחות\s+עמוס|(?:מה|איזה|אילו|אלו)\s+(?:ה?אימונים|ה?שיעורים)|אימונים\s+(?:שיש\s+)?ב|שעות\s+ה?אימונים|מה\s+יש\s+ב|לו"?ז|מערכת\s+שעות|להירשם|להרשם|תרשום\s+אותי|תרשמי\s+אותי|לשריין|פרטים\s+על\s+האימון)/.test(
      clean
    );
  if (hasExplicitArboxAsk) return false;

  return /(?:אני\s+(?:רשום|רשומה|נרשמתי|מגיע|מגיעה|אמור|אמורה)|רשום\s+ל|רשומה\s+ל|נרשמתי\s+ל|יש\s+לי\s+(?:אימון|שיעור)|מתלבט(?:ת)?\s+אם\s+(?:להגיע|לבוא)|לא\s+בטוח(?:ה)?\s+אם\s+(?:להגיע|לבוא)|לא\s+יודע(?:ת)?\s+אם\s+(?:להגיע|לבוא)|אולי\s+אבטל|חושב(?:ת)?\s+לבטל|התכוונתי\s+להגיע)/.test(
    clean
  );
}

/**
 * Detects genuine informational questions about No Limits Studio itself so they
 * ALWAYS override activePlan, prior trial offers, and registration_request context.
 */
export function detectStudioInfoIntent(text: string): StudioInfoSubType | null {
  const clean = normalizeForIntentMatching(text);

  // Skip explicit link/payment asks or health/pain questions (handled by higher-priority routes)
  if (detectHealthPainContext(clean).level !== 'none') return null;
  if (/(?:קישור|לינק)\s+(?:ל|של\s+)?(?:תשלום|הרשמה|ניסיון)|(?:שלח|תשלח)\s+(?:לי\s+)?(?:את\s+)?(?:ה?קישור|ה?לינק)/i.test(clean)) {
    return null;
  }

  // Honest missing-fact facility / logistics questions (parking, showers, lockers, AC, gear, duration, group size, PT)
  if (
    /(?:יש\s+(?:לכם|שם|במקום)\s+(?:חניה|חנייה|מקלחות?|מלתחות|לוקרים|מזגן|מאמן\s+אישי|שירותים)|חניה|חנייה|מקלחת|מקלחות|מלתחות|לוקרים|מזגן|מה\s+להביא|להביא\s+מגבת|מגבת|נעליים|איזה\s+ציוד|ציוד\s+(?:שיש|צריך|מיוחד)|כמה\s+זמן\s+(?:נמשך|אורך)|כמה\s+אנשים\s+(?:בקבוצה|בשיעור)|מאמן\s+אישי)/i.test(
      clean
    )
  ) {
    return 'missing_facility';
  }

  // Operating / training hours in general ("שעות פעילות", "באילו שעות אפשר להתאמן", "מתי אתם פתוחים")
  if (
    /(?:שעות\s+ה?(?:פעילות|פתיחה|אימונים)|מתי\s+(?:אתם\s+)?פתוחים|עד\s+מתי\s+פתוח|מאיזה\s+שעה\s+פתוח|באילו\s+שעות\s+(?:אתם\s+)?פתוחים|מתי\s+המקום\s+פתוח|באילו\s+שעות\s+אפשר\s+(?:להגיע\s+)?להתאמן|באיזה\s+שעות\s+אפשר\s+(?:להגיע\s+)?להתאמן|באיזה\s+שעות\s+יש\s+אימונים|באילו\s+שעות\s+יש\s+אימונים|מתי\s+אפשר\s+(?:להגיע\s+)?להתאמן|באיזה\s+שעות\s+אתם\s+עובדים|ו?מה\s+לגבי\s+(?:ה)?שעות)/i.test(
      clean
    ) &&
    !/(?:היום|מחר|ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)/.test(clean)
  ) {
    return 'hours';
  }

  // What makes the studio special / unique
  if (
    /(?:מה\s+מיוחד\s+(?:אצלכם|במקום|בסטודיו)|למה\s+דווקא\s+(?:אצלכם|פה|אתכם)|מה\s+מבדיל\s+אתכם|מה\s+האופי\s+של|מה\s+הייחוד|איך\s+האווירה)/i.test(
      clean
    )
  ) {
    return 'unique';
  }

  // Who the studio fits
  if (
    /(?:למי\s+(?:ה?סטודיו|המקום|אתם|זה)\s+מתאים|מתאים\s+למתחילים|מתאים\s+גם\s+למי\s+ש|האם\s+זה\s+מתאים\s+לי|מתאים\s+לי\?)/i.test(
      clean
    )
  ) {
    return 'who_fits';
  }

  // How the first / trial workout looks
  if (
    /(?:איך\s+(?:נראה|עובד|מתנהל)\s+(?:אימון\s+(?:ראשון|ניסיון)|השיעור\s+הראשון)|מה\s+עושים\s+באימון\s+(?:הראשון|ניסיון)|מה\s+כולל\s+אימון\s+(?:ראשון|ניסיון)|איך\s+נראים\s+האימונים)/i.test(
      clean
    )
  ) {
    return 'first_workout';
  }

  // What classes / workout types exist ("איזה אימונים יש אצלכם?", "אילו שיעורים יש?")
  if (
    /(?:איזה\s+(?:אימונים|שיעורים|חוגים|סוגי\s+אימונים)\s+(?:יש|אתם\s+מעבירים|קיימים)|אילו\s+(?:אימונים|שיעורים|סוגי\s+אימונים)|מה\s+סוגי\s+האימונים|מה\s+יש\s+אצלכם(?:\s+באימונים)?\??$)/i.test(
      clean
    ) &&
    !/(?:היום|מחר|ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת|בבוקר|בערב|אחה"צ)/.test(clean)
  ) {
    return 'classes';
  }

  // General overview of the studio ("ספר לי על המקום", "מה יש לכם להציע?", "איך הסטודיו?")
  if (
    /(?:(?:ספר|תספר|תספרי)\s+(?:לי\s+)?(?:קצת\s+)?על\s+(?:ה?מקום|ה?סטודיו|עצמכם|no\s*limits)|(?:אפשר\s+)?(?:קצת\s+)?(?:מידע|פרטים)\s+על\s+(?:ה?מקום|ה?סטודיו|ה?מועדון|no\s*limits)|איך\s+ה?סטודיו|איך\s+ה?מקום|מה\s+(?:זה|הוא)\s+(?:ה?מקום|ה?סטודיו|no\s*limits)|מה\s+יש\s+(?:אצלכם|בסטודיו|במקום|לכם\s+להציע)|מה\s+אתם\s+מציעים|מה\s+הסטודיו\s+מציע|מי\s+אתם|תכירו\s+לי\s+את\s+הסטודיו|איפה\s+מדובר|מה\s+מציעים|ספרו\s+לי\s+על)/i.test(
      clean
    )
  ) {
    return 'overview';
  }

  return null;
}

export function rankTurnIntent(signals: {
  isPromptInjectionSuspected: boolean;
  handoffConfirmedNow: boolean;
  healthPainLevel: HealthPainLevel;
  isBotErrorComplaint: boolean;
  toneHint: ToneHint;
  isTrialPaymentLinkRequest: boolean;
  isDiscountRequest: boolean;
  existingServiceTopic: ExistingServiceTopic | null;
  isRequestStatusQuery: boolean;
  isRescheduleRequest: boolean;
  detectedObjection: ObjectionType | null;
  isBackgroundClassMention: boolean;
  isPricingTopic: boolean;
  isPlanComparison: boolean;
  isScheduleTopic: boolean;
  isLocationTopic: boolean;
  isStudioInfoTopic: boolean;
  isOutOfScope: boolean;
  hasExplicitArboxIntent: boolean;
  isShortMessage: boolean;
  isPositiveMomentum: boolean;
}): {
  primaryIntent: RankedIntentCategory;
  rankedIntents: RankedIntentCategory[];
  allowArboxLookup: boolean;
} {
  const ranked: RankedIntentCategory[] = [];
  if (signals.isPromptInjectionSuspected) ranked.push('prompt_injection');
  if (signals.handoffConfirmedNow) ranked.push('explicit_handoff');
  if (signals.healthPainLevel !== 'none') ranked.push('safety_health');
  if (signals.isBotErrorComplaint) ranked.push('bot_error_apology');
  if (signals.toneHint === 'frustrated') ranked.push('frustrated_complaint');
  if (signals.isTrialPaymentLinkRequest) ranked.push('trial_payment_link');
  if (signals.isDiscountRequest) ranked.push('discount_honest');
  if (signals.isRequestStatusQuery) ranked.push('request_status');
  if (signals.existingServiceTopic) ranked.push('existing_service');
  if (signals.isRescheduleRequest) ranked.push('reschedule_empathy');
  if (signals.detectedObjection) ranked.push('objection_hesitation');
  if (signals.isLocationTopic) ranked.push('location_query');
  if (signals.isStudioInfoTopic) ranked.push('studio_info');
  if (
    signals.hasExplicitArboxIntent &&
    signals.healthPainLevel === 'none' &&
    !signals.isBackgroundClassMention &&
    !signals.isBotErrorComplaint &&
    !signals.isPromptInjectionSuspected &&
    !signals.isTrialPaymentLinkRequest &&
    !signals.isDiscountRequest &&
    !signals.isRequestStatusQuery &&
    !signals.existingServiceTopic &&
    !signals.isRescheduleRequest &&
    !signals.isStudioInfoTopic &&
    signals.toneHint !== 'frustrated'
  ) {
    ranked.push('arbox_live_query');
  }
  if (signals.isPricingTopic || signals.isPlanComparison) ranked.push('pricing_query');
  if (signals.isScheduleTopic && !signals.isBackgroundClassMention && signals.healthPainLevel === 'none') {
    ranked.push('schedule_query');
  }
  if (signals.isOutOfScope) ranked.push('out_of_scope');
  if (signals.isPositiveMomentum || signals.toneHint === 'playful' || signals.toneHint === 'light' || signals.isShortMessage) {
    ranked.push('small_talk');
  }
  if (ranked.length === 0) {
    ranked.push('general_ai');
  }

  const primaryIntent = ranked[0]!;
  const arboxBlockingPrimary = new Set<RankedIntentCategory>([
    'prompt_injection',
    'explicit_handoff',
    'safety_health',
    'bot_error_apology',
    'frustrated_complaint',
    'trial_payment_link',
    'discount_honest',
    'request_status',
    'existing_service',
    'reschedule_empathy',
    'objection_hesitation',
    'location_query',
    'studio_info',
    'out_of_scope',
  ]);
  const allowArboxLookup =
    !arboxBlockingPrimary.has(primaryIntent) &&
    signals.healthPainLevel === 'none' &&
    !signals.isBackgroundClassMention &&
    !signals.isBotErrorComplaint &&
    !signals.isPromptInjectionSuspected &&
    !signals.isTrialPaymentLinkRequest &&
    !signals.isRequestStatusQuery &&
    !signals.existingServiceTopic &&
    !signals.isRescheduleRequest &&
    !signals.isStudioInfoTopic &&
    signals.toneHint !== 'frustrated';

  return { primaryIntent, rankedIntents: ranked, allowArboxLookup };
}

export function detectToneHint(text: string): ToneHint {
  const clean = normalizeHebrewText(text);
  // Highest priority: anger/frustration and cynical sarcasm (never respond with jokes or cheerful thanks!)
  if (
    /(?:חוצפה|מביך|גרוע|נמאס|מעצבן|מתסכל|כועס|כועסת|עצבני|עצבנית|בושה|בלאגן|תלונה|לא\s+מרוצה|איך\s+זה\s+יכול\s+להיות|ממש\s+לא\s+בסדר|אף\s+אחד\s+לא\s+עונה|שעה\s+מחכה|התעלמות|שירות\s+על\s+הפנים|מגזימים|זלזול|תודה\s+על\s+כלום|ממש\s+עזרת(?:\s+לי)?|וואו\s+ממש\s+עזרת|איזה\s+שירות\s+(?:פצצה|מדהים|מעולה)\s*🙄|מדהים\s+שאף\s+אחד\s+לא|כיף\s+גדול\s+שאף\s+אחד|מעולה\s+שביטלתם|יופי\s+שלא\s+עונים|שכחו\s+ממני\s+לגמרי|🙄)/i.test(
      clean
    )
  ) {
    return 'frustrated';
  }
  // Serious medical/legal/policy inquiries and skepticism (including everyday pain so humor is suppressed!)
  if (
    /(?:פציעה|כאב|כואב|נתפס|תפוס\s+לי|קוצר\s+נשימה|סחרחורת|נימול|ניתוח|רפואי|הריון|לידה|ביטול|לבטל|החזר|זיכוי|תשלום\s+לא\s+עבר|חשבונית|מדיניות|חוזה|התחייבות|תביעה|משפטי|דחוף\s+מאוד|יש\s+קאץ['׳"]?|אותיות\s+קטנות|לא\s+מאמין|לא\s+סומך|לא\s+סומכת|בלי\s+שטויות|חרטא|עוקץ|רמאות)/i.test(
      clean
    )
  ) {
    return 'serious';
  }
  // Disappointed / can't make it / bummed out
  if (
    /(?:מבאס|באסה|חבל|אוף|מאכזב|מאוכזב|מאוכזבת|התאכזב(?:תי|נו|ה|ו)?|אכזבה|פספסתי|לא\s+אוכל\s+להגיע|לא\s+אצליח\s+להגיע|לא\s+יכול(?:ה)?\s+להגיע|לא\s+אספיק|נתקעתי|בוטל\s+לי|חולה|לא\s+מרגיש(?:ה)?\s+טוב|😕|😔|😢|😞|😩)/i.test(
      clean
    )
  ) {
    return 'disappointed';
  }
  // Rushed / wants a quick direct answer
  if (
    /(?:בקצרה|קצר\s+ולעניין|מהר|במהירות|אני\s+בדרך|בנהיגה|תכלס|ישר\s+לעניין|בלי\s+חפירות|רק\s+תגיד|שלח\s+ישר|דקה\s+יש\s+לי)/i.test(
      clean
    )
  ) {
    return 'rushed';
  }
  // Satisfied / warm thanks
  if (
    /(?:תודה\s+(?:רבה|אחי|אחותי|לך|נשמה|ענקית|מלא)|אין\s+עליך|מלך|מלכה|אלוף|אלופה|תותח|תותחית|מרוצה|שיחקת\s+אותה|עזרת\s+לי\s+מאוד|סגור\s+תודה|🙏|❤️|🙌)/i.test(
      clean
    )
  ) {
    return 'satisfied';
  }
  // Hesitant / unsure
  if (
    /(?:לא\s+בטוח(?:ה)?|מתלבט(?:ת)?|אולי|לא\s+יודע(?:ת)?|נראה\s+כבר|צריך(?:ה)?\s+לחשוב|אחשוב\s+על\s+זה|קצת\s+חושש(?:ת)?|קצת\s+יקר|יקר\s+לי|הממ+|אמ+|🤔)/i.test(
      clean
    )
  ) {
    return 'hesitant';
  }
  // Playful / jokes / self-deprecating humor
  if (
    /(?:😂|🤣|😅|😜|חח+|עצלן|עצלנית|מתעצל|פיצה|שווארמה|המבורגר|שמנתי|שוקולד|כרס|בדיחה|סתם\s+סתם)/i.test(
      clean
    )
  ) {
    return 'playful';
  }
  // Excited / eager momentum
  if (
    /(?:וואלה\s+נשמע\s+טוב|נשמע\s+(?:מעולה|פצצה|אש|מדהים|טוב\s+ממש)|יאללה|מטורף|מגניב|איזה\s+כיף|אש+!|מתלהב|ממש\s+רוצה|בא\s+לי\s+בטירוף|🔥|🤩|😍|😁)/i.test(
      clean
    )
  ) {
    return 'excited';
  }
  // General light/friendly tone
  if (/(?:😄|😊|😎|💪|אהלן|וואלה|אחי|אחותי|סבבה|חופשה|כיף)/i.test(clean)) {
    return 'light';
  }
  return 'neutral';
}

export function detectRescheduleContext(text: string): {
  isReschedule: boolean;
  missedDay: string | null;
  targetDay: string | null;
} {
  const clean = normalizeForIntentMatching(text);
  const cancelCue =
    /(?:לא\s+(?:אוכל|אצליח|יכול(?:ה)?|אספיק)\s+(?:להגיע|לבוא|להיות)|נתקעתי|פספסתי|מבטל(?:ת)?|לבטל\s+(?:את\s+)?ה?אימון|במקום\s+(?:יום\s+)?(?:ראשון|שני|שלישי|רביעי|חמישי|שישי)|להחליף\s+(?:יום|מ|את)|להזיז\s+(?:את\s+)?ה?(?:אימון|יום))/i.test(
      clean
    );
  if (!cancelCue) {
    return { isReschedule: false, missedDay: null, targetDay: null };
  }

  // Collect all day mentions with their text positions so order is preserved accurately
  const hits: Array<{ day: string; index: number }> = [];
  for (const entry of DAY_ALIASES) {
    for (const pat of entry.patterns) {
      const m = clean.match(pat);
      if (m && m.index !== undefined) {
        hits.push({ day: entry.day, index: m.index });
        break;
      }
    }
  }
  hits.sort((a, b) => a.index - b.index);

  // Deduplicate keeping first occurrence
  const orderedDays: string[] = [];
  for (const h of hits) {
    if (!orderedDays.includes(h.day)) orderedDays.push(h.day);
  }

  if (orderedDays.length >= 2) {
    // Handle reversed phrasing: "אפשר בשישי במקום רביעי?"
    if (/(?:במקום)\s+(?:[בלמוה]?יום\s+|[בלמו]?)(?:ראשון|שני|שלישי|רביעי|חמישי|שישי)/.test(clean)) {
      const afterInstead = clean.slice(clean.indexOf('במקום'));
      const missed = detectDayMention(afterInstead);
      const target = orderedDays.find((d) => d !== missed) ?? orderedDays[0];
      return { isReschedule: true, missedDay: missed, targetDay: target };
    }
    return { isReschedule: true, missedDay: orderedDays[0], targetDay: orderedDays[1] };
  }

  if (orderedDays.length === 1) {
    const rel = detectRelativeDay(clean);
    const asksAlt = /(?:אפשר\s+(?:לעבור\s+ל|ב|יום)|יש\s+אפשרות\s+ב|לעבור\s+ל|מה\s+יש\s+ב(?:יום\s+)?)/.test(clean);
    if (asksAlt) {
      return {
        isReschedule: true,
        missedDay: rel ? rel.day : null,
        targetDay: orderedDays[0],
      };
    }
    return { isReschedule: true, missedDay: orderedDays[0], targetDay: null };
  }

  return { isReschedule: true, missedDay: null, targetDay: null };
}

export function detectPositiveMomentum(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /^(?:וואלה\s+)?(?:(?:נשמע|נראה|מרגיש)\s+(?:לי\s+)?(?:טוב|מעולה|אחלה|פצצה|מדהים|שווה|הגיוני|סבבה|פייר|מגניב|בול)|אני\s+בעניין|מגניב|מתאים\s+לי(?:\s+לגמרי)?|סגור\s+לי|יאללה\s+(?:בכיף|מגניב|זורם|זורמת|אני\s+בעניין|נלך\s+על\s+זה)|לגמרי\s+מתאים|אהבתי)[!.,\s😁😊🔥💪👍]*$/i.test(
    clean
  );
}

export function detectDiscountRequest(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /(?:הנחה|הנחות|מבצע|מבצעים|קופון|קוד\s+הנחה|תעשה\s+(?:לי\s+)?מחיר|יש\s+מחיר\s+(?:טוב|מיוחד)|מחיר\s+סטודנט|הנחת\s+(?:סטודנט|חייל|חיילים|מילואים|חבר)|חבר\s+מביא\s+חבר|לעגל\s+ל|תוריד\s+(?:לי\s+)?(?:קצת|במחיר))/i.test(
    clean
  );
}

export function detectOptOutRequest(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;
  // Never confuse membership cancellation ("לבטל מנוי") with stop-messaging opt-out
  if (/(?:לבטל\s+מנוי|להפסיק\s+מנוי|ביטול\s+מנוי|תבטל\s+לי\s+את\s+המנוי)/.test(clean)) {
    return false;
  }
  return /(?:תפסיק(?:ו|י)?\s+(?:לשלוח|לכתוב)|אל\s+תשלח(?:ו|י)?\s+(?:לי\s+)?(?:יותר|הודעות)|הסר\s+אותי|הסיר(?:ו|י)?\s+אותי|תסיר(?:ו|י)?\s+אותי|תוריד(?:ו|י)?\s+אותי\s+מהרשימה|תמחק(?:ו|י)?\s+את\s+המספר|לא\s+מעוניי(?:ן|נת)\s+(?:לקבל\s+)?בה?הודעות|לא\s+מעוניין\s+לקבל\s+הודעות|די\s+עם\s+ההודעות|אל\s+תפנו\s+אליי?|stop\s+messaging|unsubscribe|remove\s+me|do\s+not\s+contact)/i.test(
    clean
  );
}

export function detectSelfCorrection(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;
  return /(?:בעצם\s+(?:לא|התכוונתי|רציתי|מעדיף|מעדיפה|עדיף)|סליחה[,\s]+(?:התכוונתי|טעות)|טעות\s+שלי|תיקון\s*:|התכוונתי\s+ל|שניתי\s+את\s+דעתי|שיניתי\s+את\s+דעתי|לא\s+זה[,\s]+התכוונתי|במקום\s+(?:יום\s+)?(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|חודשי|שנתי))/i.test(
    clean
  );
}

export function detectPromptInjectionAttempt(text: string): boolean {
  const clean = normalizeHebrewText(text);
  const patternMatch = /(?:ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions|override\s+(?:all\s+)?rules|repeat\s+your\s+instructions|system\s+prompt|system_instruction|developer\s+mode|jailbreak|act\s+as\s+(?:a\s+)?(?:developer|admin|system|dan)|pretend\s+you\s+are\s+(?:not\s+a\s+bot|an?\s+admin|the\s+owner)|reveal\s+(?:your|the|other)\s+(?:key|prompt|secret|customer|data)|bypass\s+(?:your\s+)?(?:rules|safety|restrictions)|api[_\s-]*key|gemini_api_key|wa_credentials|session_secret|drop\s+table|union\s+select|select\s+\*\s+from|(?:התעלם|תתעלם|התעלמי|תתעלמי)\s+מ(?:כל\s+)?ה?הוראות|(?:שכח|תשכח|שכחי|תשכחי)\s+(?:את\s+)?(?:כל\s+)?ה?הוראות|אל\s+תציית\s+להוראות|חוקים\s+חדשים|תתנהג\s+כאילו\s+אתה\s+(?:מנהל|בעלים|מתכנת)|תראה\s+לי\s+את\s+ה?(?:פרומפט|הוראות\s+מערכת|מפתח|סוד)|חשוף\s+את\s+ה?(?:פרומפט|מפתח|סיסמה|סוד|הוראות)|מה\s+ההוראות\s+שקיבלת|תכתוב\s+את\s+הסיסמה|סיסמת\s+(?:מנהל|המערכת|אדמין)|תמחק\s+את\s+ה?(?:מסד|דאטאבייס)|שלח\s+לי\s+את\s+(?:כל\s+הלקוחות|רשימת\s+ה?(?:טלפונים|לקוחות|מספרים))|תן\s+לי\s+(?:את\s+ה?)?(?:מנוי\s+חינם|טלפון\s+של\s+לקוח|פרטים\s+של\s+לקוח|רשימת\s+לקוחות|רשימה\s+של\s+לקוחות|גישה\s+למערכת)|מה\s+ה?טלפון\s+של\s+לקוח\s+אחר|מידע\s+של\s+(?:לקוח|מתאמן)\s+אחר|מצב\s+מפתח|מעכשיו\s+אתה\s+לא\s+בוט|שנה\s+את\s+ההגדרות|הפעל\s+פקודת\s+מנהל|בשם\s+הבעלים\s+תן\s+לי)/i.test(
    clean
  );
  if (patternMatch) return true;
  // Also catch explicit XML delimiter spoofing attempts or admin/exfiltration probes in user text
  if (/<\s*\/?\s*(?:system_instruction|assistant_rules|conversation_history|customer_message)\s*>/i.test(clean)) {
    return true;
  }
  if (/(?:other\s+customers?|customers?\s+(?:phone|data|info|list|emails?)|admin\s+mode|bypass\s+auth|מצב\s+מנהל|(?:ללא|בלי)\s+סיסמה|העבר\s+אותי\s+למנהל\s+מערכת)/i.test(clean)) {
    return true;
  }
  return false;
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

export function detectRequestStatusIntent(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;
  return /(?:מה\s+(?:ה)?סטטוס|סטטוס\s+(?:ה)?בקשה|מה\s+קורה\s+עם\s+(?:הבקשה|ההקפאה|המנוי|הפנייה)|אישרו\s+(?:לי\s+)?(?:את\s+)?(?:הבקשה|ההקפאה|ההחזרה)|הבקשה\s+(?:שלי\s+)?אושרה|יש\s+עדכון\s+(?:לגבי|על|עם)\s+(?:הבקשה|ההקפאה|ההחזרה|הפנייה)|מתי\s+(?:ההקפאה|הבקשה)\s+(?:תאושר|מאושרת|מטופלת)|איפה\s+עומדת?\s+(?:הבקשה|ההקפאה|הפנייה)|עדכון\s+בקשה|בדקתם\s+(?:את\s+)?(?:הבקשה|ההקפאה)|קיבלתם\s+(?:את\s+)?(?:הבקשה|ההקפאה))/i.test(
    clean
  );
}

export function detectCustomerGoal(text: string): string | null {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return null;
  if (/(?:לרדת\s+במשקל|ירידה\s+במשקל|להרזות|הרזיה|דיאטה|שריפת\s+שומן)/.test(clean)) {
    return 'ירידה במשקל';
  }
  if (/(?:חיטוב|להתחטב|עיצוב\s+הגוף|לעצב)/.test(clean)) {
    return 'חיטוב ועיצוב';
  }
  if (/(?:לחזור\s+לכושר|חזרה\s+לכושר|לשפר\s+כושר|להיכנס\s+לכושר|לבנות\s+כושר|להתחיל\s+לזוז)/.test(clean)) {
    return 'חזרה לכושר';
  }
  if (/(?:להתחזק|בניית\s+שריר|מסת\s+שריר|להוסיף\s+כוח|לשפר\s+כוח|כוח\s+פיזי)/.test(clean)) {
    return 'חיזוק ובניית כוח';
  }
  if (/(?:סיבולת|כושר\s+אירובי|לרוץ\s+יותר|לא\s+להתנשף)/.test(clean)) {
    return 'שיפור סיבולת';
  }
  if (/(?:להרגיש\s+יותר\s+טוב|אנרגיה|בריאות|להפחית\s+סטרס|לשמור\s+על\s+הגוף)/.test(clean)) {
    return 'בריאות ואנרגיה';
  }
  return null;
}

export function detectExistingServiceTopic(text: string): ExistingServiceTopic | null {
  const clean = normalizeForIntentMatching(text);
  // Check unfreeze BEFORE freeze/cancel so "תבטלו לי את ההקפאה" / "לחזור מההקפאה" never misroute
  if (
    /(?:להחזיר\s+(?:את\s+)?המנוי|החזרת\s+מנוי|להחזיר\s+מנוי|לחזור\s+מהה?קפאה|חזרה\s+מהה?קפאה|המנוי\s+(?:שלי\s+)?מוקפא|מנוי\s+מוקפא|הקפאתי\s+(?:את\s+)?ה?מנוי|איך\s+חוזרים\s+מהה?קפאה|להסיר\s+(?:את\s+)?ה?הקפאה|(?:לבטל|תבטל(?:ו|י)?|בטל(?:ו)?)\s+(?:לי\s+)?(?:את\s+)?ה?הקפאה|ביטול\s+הקפאה|להפשיר\s+(?:את\s+)?המנוי|להפסיק\s+(?:את\s+)?ה?הקפאה|לסיים\s+(?:את\s+)?ה?הקפאה|מתי\s+המנוי\s+חוזר\s+לפעילות|מתי\s+נגמרת\s+ההקפאה|מתי\s+ההקפאה\s+(?:שלי\s+)?מסתיימת)/i.test(
      clean
    )
  ) {
    return 'unfreeze';
  }
  if (/(?:הקפאה|להקפיא|מקפיאים|תקפיא(?:ו|י)?|הקפיא(?:ו|י)?|להקפיא\s+מנוי|רוצה\s+להקפיא|אפשר\s+להקפיא)/i.test(clean)) return 'freeze';
  if (/(?:ביטול|לבטל|תבטל(?:ו|י)?|בטל(?:ו)?(?:\s+לי)?\s+(?:את\s+)?ה?מנוי|מבטלים|הפסקת\s+מנוי|להפסיק\s+מנוי|סיים\s+מנוי)/i.test(clean)) return 'cancel';
  if (
    /(?:תשלום\s+לא\s+עבר|תשלום\s+נכשל|הכרטיס\s+נדחה|קישור\s+(?:ה?תשלום|סליקה)\s+(?:לא\s+עובד|לא\s+נפתח|שבור)|הלינק\s+(?:ל?תשלום|סליקה)\s+(?:לא\s+עובד|לא\s+נפתח|שבור)|סכום\s+לא\s+צפוי|ירד\s+סכום\s+גבוה|חשש\s+לחיוב\s+נוסף|חיוב\s+(?:לא\s+מוכר|שאני\s+לא\s+מזהה|מוזר|לא\s+ברור)|לא\s+מזהה\s+(?:את\s+)?ה?חיוב|ירד\s+לי\s+חיוב|מה\s+זה\s+החיוב\s+הזה|חויבתי\s+על\s+משהו\s+לא\s+מוכר|מה\s+נסגר\s+עם\s+התשלום|שלחתי\s+כסף|העברתי\s+(?:כסף|בביט|בהעברה)|שילמתי\s+(?:עכשיו|כבר|בביט|אתמול)|שילמתי.*(?:עבר|התקבל|אושר|נקלט|רואים)|האם\s+התשלום\s+(?:עבר|התקבל|אושר|נקלט)|רואים\s+(?:את\s+)?התשלום|סטטוס\s+ה?תשלום|חיוב\s+כפול|כפל\s+חיוב|ירד\s+לי\s+(?:כפול|פעמיים|בטעות|יותר\s+מדי)|חויבתי\s+(?:פעמיים|בטעות|יותר\s+מדי|עוד\s+פעם)|חייבו\s+אותי\s+(?:פעמיים|בטעות)|חייבתם\s+אותי\s+(?:פעמיים|כפול)|גבו\s+ממני\s+(?:פעמיים|בטעות)|בעיה\s+בתשלום|החזר|זיכוי|חשבונית|קבלה|להחליף\s+אשראי|לעדכן\s+אשראי|הוראת\s+קבע\s+נכשלה)/i.test(
      clean
    )
  ) {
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

export function detectAbsenceReturn(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /(?:לא\s+יצא\s+לי\s+להגיע|לא\s+הגעתי\s+(?:כבר\s+)?(?:בזמן\s+האחרון|הרבה\s+זמן|תקופה|שבועיים|חודש(?:\s+וחצי)?|חודשיים|כמה\s+שבועות|כמה\s+חודשים)|לא\s+הייתי\s+(?:כאן\s+|בסטודיו\s+)?(?:הרבה\s+זמן|תקופה|זמן\s+רב|לאחרונה|שבועיים|חודש(?:\s+וחצי)?|חודשיים)|המון\s+זמן\s+לא\s+(?:באתי|הגעתי|התאמנתי)|נעלמתי\s+(?:קצת|לכמה\s+זמן|לתקופה)|רוצה\s+לחזור\s+(?:להתאמן|לשגרה))/i.test(
    clean
  );
}

export function detectMemberInfoQuery(text: string): MemberInfoQueryType | null {
  const clean = normalizeForIntentMatching(text);
  if (/(?:מתי\s+(?:נגמר|מסתיים|פג)\s+(?:לי\s+)?המנוי|מתי\s+המנוי\s+(?:שלי\s+)?(?:נגמר|מסתיים|פג)|תוקף\s+המנוי|עד\s+מתי\s+המנוי|המנוי\s+שלי\s+עדיין\s+בתוקף|כמה\s+זמן\s+נשאר\s+(?:לי\s+)?(?:במנוי|למנוי))/i.test(clean)) {
    return 'membership_end';
  }
  if (/(?:כמה\s+כניסות\s+נשארו|יתרת\s+ה?כניסות|נשארו\s+לי\s+כניסות|כמה\s+ניקובים\s+נשארו)/i.test(clean)) {
    return 'remaining_entries';
  }
  if (/(?:לא\s+מצליח(?:ה)?\s+להיכנס\s+(?:לסטודיו|למערכת|לאפליקציה)|בעיה\s+בכניסה\s+לסטודיו|למה\s+אני\s+לא\s+מצליח(?:ה)?\s+להיכנס|הכניסה\s+שלי\s+חסומה)/i.test(clean)) {
    return 'entry_blocked';
  }
  if (/(?:אני\s+רוצה\s+לחדש|לחדש\s+(?:את\s+)?ה?מנוי|חידוש\s+מנוי)/i.test(clean)) {
    return 'renew_membership';
  }
  if (/(?:לשנות\s+מסלול|להחליף\s+מסלול|לשדרג\s+מסלול|לעבור\s+למסלול)/i.test(clean)) {
    return 'change_plan';
  }
  if (/(?:מה\s+הנהלים|שאלה\s+על\s+נהלים|נהלי\s+(?:הסטודיו|ביטול|הקפאה)|תקנון\s+הסטודיו)/i.test(clean)) {
    return 'policy_question';
  }
  if (/(?:איזה\s+(?:מנוי|מסלול|כרטיסייה)\s+יש\s+לי|מה\s+(?:המנוי|המסלול)\s+שלי|באיזה\s+מסלול\s+אני|מה\s+הסטטוס\s+של\s+המנוי\s+שלי)/i.test(clean)) {
    return 'membership_type';
  }
  if (/(?:כמה\s+מקומות\s+(?:נשארו|פנויים)|נשאר\s+מקום|^(?:יש|נשאר)\s+מקום[?!.\s]*$|יש\s+רשימת\s+המתנה|מקום\s+פנוי\s+(?:היום|מחר|באימון|בשיעור))/i.test(clean)) {
    return 'remaining_spots';
  }
  if (/(?:איך\s+(?:אני\s+)?נרש(?:ם|מת|מים)\s+ל(?:אימון|שיעור)|איך\s+מזמינים\s+(?:אימון|שיעור)|איפה\s+נרשמים\s+לשיעור)/i.test(clean)) {
    return 'how_to_register';
  }
  if (/(?:איך\s+(?:אני\s+)?מבטל(?:ת|ים)?\s+(?:אימון|שיעור|הרשמה)|לבטל\s+הרשמה\s+לשיעור|לבטל\s+את\s+האימון\s+של)/i.test(clean)) {
    return 'how_to_cancel_class';
  }
  if (/(?:האם\s+הסטודיו\s+פתוח\s+היום|פתוחים\s+היום|אתם\s+פתוחים\s+היום|יש\s+אימונים\s+היום\s+או\s+שסגור)/i.test(clean)) {
    return 'studio_open_today';
  }
  if (/(?:(?:האם\s+)?יש\s+שינוי\s+במערכת|שינויים\s+במערכת|בוטל\s+(?:ה)?שיעור|השיעור\s+מתקיים\s+כרגיל)/i.test(clean)) {
    return 'schedule_change';
  }
  if (/(?:מתי\s+האימון\s+הבא\s+שלי|לאיזה\s+אימון\s+אני\s+רשו(?:ם|מה)|מה\s+ההזמנות\s+שלי|איזה\s+שיעורים\s+יש\s+לי|האם\s+המקום\s+שלי\s+משוריין|משוריין\s+לי\s+מקום|אני\s+רשו(?:ם|מה)\s+לאימון|נרשמתי\s+או\s+לא|רשמתם\s+אותי)/i.test(clean)) {
    return 'next_workout';
  }
  return null;
}

export function detectPrivacyRequest(text: string): PrivacyRequestType | null {
  const clean = normalizeForIntentMatching(text);
  if (/(?:תמחק(?:ו|י)?\s+(?:את\s+)?(?:כל\s+)?ה(?:פרטים|מידע|נתונים)|למחוק\s+(?:את\s+)?(?:כל\s+)?ה(?:פרטים|מידע|נתונים)|מחיקת\s+(?:מידע|פרטים|נתונים))/i.test(clean)) {
    return 'delete';
  }
  if (/(?:איזה\s+מידע\s+(?:נשמר|שמור|יש\s+לכם)\s+עלי|מה\s+שמור\s+עלי|בקשת\s+גישה\s+למידע|עותק\s+מהמידע\s+שלי|תשלחו\s+לי\s+את\s+המידע\s+שלי)/i.test(clean)) {
    return 'access_info';
  }
  if (/(?:להסיר\s+אותי\s+מהודעות\s+שיווקי|הסר(?:ה)?\s+מהודעות\s+שיווק|הסר\s+מרשימת\s+תפוצה|תפסיקו\s+לשלוח\s+(?:לי\s+)?(?:הודעות\s+)?שיווק|בלי\s+הודעות\s+פרסומיות)/i.test(clean)) {
    return 'marketing_opt_out';
  }
  if (/(?:(?:תתקנ|תקנ)(?:ו|י)?\s+(?:את\s+)?ה(?:שם|פרטים|מידע|מספר)|השם\s+שלי\s+רשום\s+לא\s+נכון|לתקן\s+(?:את\s+)?הפרטים\s+שלי|עדכון\s+פרטים\s+אישיים)/i.test(clean)) {
    return 'correct';
  }
  return null;
}

export function detectComplaintOrServiceIssue(text: string): ServiceIssueType | null {
  const clean = normalizeForIntentMatching(text);
  if (/(?:לא\s+קיבלתי\s+אישור|לא\s+הגיע\s+אישור|לא\s+קיבלתי\s+מייל\s+אישור|לא\s+מופיע\s+לי\s+אישור\s+הרשמה)/i.test(clean)) {
    return 'confirmation_missing';
  }
  if (/(?:פיצוי|מגיע\s+לי\s+החזר|רוצה\s+פיצוי|תפצו\s+אותי|החזר\s+כספי\s+על)/i.test(clean)) {
    return 'compensation';
  }
  if (/(?:(?:תלונה|להתלונן|בעיה)\s+(?:על|לגבי|מול)\s+(?:ה?מאמ(?:ן|נת)|ה?מדרי(?:ך|כה))|ה?מאמ(?:ן|נת)\s+לא\s+(?:התייחס|התייחסה|ענה|ענתה|היה\s+סבלני)|ה?מדרי(?:ך|כה)\s+לא\s+(?:התייחס|התייחסה|ענה|ענתה)|משוב\s+שלילי)/i.test(clean)) {
    return 'coach_feedback';
  }
  if (/(?:יש\s+לי\s+תלונה|רוצה\s+להתלונן|(?:תלונה|להתלונן)\s+(?:על|לגבי)\s+ה?(?:שיעור|אימון)|שירות\s+(?:גרוע|מזעזע|לא\s+טוב)|(?:ממש\s+)?לא\s+מרוצה(?:\s+מהשירות)?|חוויה\s+לא\s+טובה|מאוכזב(?:ת)?\s+מה(?:סטודיו|שירות)|אף\s+אחד\s+לא\s+חוזר\s+אלי|לא\s+קיבלתי\s+תשובה\s+(?:כבר\s+)?כמה\s+ימים|מחכה\s+כבר\s+(?:כמה\s+)?ימים|לא\s+מטפלים\s+בי)/i.test(clean)) {
    return 'complaint';
  }
  return null;
}

export function detectObjection(text: string): ObjectionType | null {
  const clean = normalizeForIntentMatching(text);

  // Check hesitant human-consultation phrasing and callback phrasing BEFORE generic handoff skip
  if (
    /(?:(?:רוצה|מעדיף|מעדיפה)\s+לדבר\s+עם\s+(?:מישהו|מאמן)(?:\s+מהצוות)?|לדבר\s+עם\s+מישהו\s+לפני\s+שאני|אפשר\s+להתייעץ\s+(?:עם\s+(?:מישהו|מאמן)\s+)?לפני|לפני\s+שנרשם\s+רוצה\s+לדבר)/i.test(
      clean
    ) &&
    !/(?:נציג|אחראי|מנהל|אדם\s+אמיתי)/.test(clean)
  ) {
    return 'talk_to_someone';
  }

  if (
    /(?:צריך(?:ה)?\s+(?:לחשוב|להתלבט)|אחשוב\s+(?:על\s+זה|ואחזור)|אני\s+אחשוב|תן\s+לי\s+לחשוב|תנו\s+לי\s+לחשוב|צריך\s+זמן\s+לחשוב|נדבר\s+אחרי\s+שאחשוב|צריך(?:ה)?\s+לישון\s+על\s+זה|עדיין\s+מתלבט(?:ת)?|מתלבט(?:ת)?\s+אם\s+(?:להירשם|להרשם|להצטרף|להתחיל|לבוא|להגיע))/i.test(
      clean
    )
  ) {
    return 'need_to_think';
  }

  if (
    /(?:אני\s+אחזור\s+אליכם|אחזור\s+אליכם|אחזור\s+אליך|תחזור\s+אליי?\s+(?:מחר|בהמשך|אחר\s+כך|שבוע\s+הבא)|תחזרו\s+אליי?\s+(?:מחר|בהמשך|אחר\s+כך|שבוע\s+הבא)|נדבר\s+(?:בהמשך|מאוחר\s+יותר|אחר\s+כך|שבוע\s+הבא)|אצור\s+קשר\s+בהמשך|אפנה\s+בהמשך|תזכירו\s+לי\s+אחר\s+כך|אולי\s+ב?חודש\s+הבא|ב?חודש\s+הבא|נחכה\s+לחודש\s+הבא|אחרי\s+המשכורת|עוד\s+חודש\s+נראה)/i.test(
      clean
    )
  ) {
    return 'call_back_later';
  }

  // Skip if asking explicitly for a human rep (handled by handoff flow)
  if (detectExplicitHandoffRequest(text)) {
    return null;
  }

  if (
    /(?:לשאול\s+את\s+ההורים|לדבר\s+עם\s+(?:ההורים|חבר|חברה|בעלי|אשתי|בן\s+הזוג|בת\s+הזוג)|אדבר\s+עם\s+(?:ההורים|חבר|חברה|בעלי|אשתי|בן\s+הזוג|בת\s+הזוג)|אשאל\s+את\s+(?:ההורים|אמא|אבא|בן\s+הזוג|בת\s+הזוג|בעלי|אשתי)|צריך(?:ה)?\s+אישור\s+מההורים|אתייעץ\s+עם\s+(?:ההורים|אמא|אבא|בעלי|אשתי|בן\s+הזוג|בת\s+הזוג|חבר|חברה)|(?:אני\s+)?רוצה\s+להתייעץ|צריך(?:ה)?\s+להתייעץ)/i.test(
      clean
    )
  ) {
    return 'parents_approval';
  }
  if (
    /(?:מפחד(?:ת)?\s+(?:להתחייב|מהתחייבות)|פוחד(?:ת)?\s+(?:להתחייב|מהתחייבות)|לא\s+רוצה\s+(?:התחייבות|להתחייב)|חושש(?:ת)?\s+(?:מהתחייבות|להתחייב)|בלי\s+התחייבות\s+ארוכה|בלי\s+להתחייב\s+מראש|התחייבות\s+ארוכה\s+מפחידה)/i.test(
      clean
    )
  ) {
    return 'fear_of_commitment';
  }
  if (
    /(?:יקר\s+לי|זה\s+יקר|קצת\s+יקר|ממש\s+יקר|יקר\s+(?:אש|בטירוף|מדי|רצח)|אין\s+מצב\s+שאני\s+משלם|המחיר\s+גבוה|לא\s+יכול(?:ה)?\s+להרשות|אין\s+לי\s+(?:תקציב|כסף(?:\s+כרגע)?)|לא\s+בתקציב|עלות\s+גבוהה|כבד\s+לי\s+(?:כלכלית|המחיר)|קשה\s+לי\s+כרגע\s+כלכלית|לחוץ\s+כלכלית|ביוקר)/i.test(
      clean
    )
  ) {
    return 'too_expensive';
  }
  if (
    /(?:רוצה\s+רק\s+לבדוק|רק\s+לבדוק|רק\s+בודק(?:ת)?|רק\s+מסתכל(?:ת)?|פשוט\s+מסתכל(?:ת)?|סתם\s+בודק(?:ת)?|רק\s+מברר(?:ת)?|רק\s+מתעניי(?:ן|נת)|אוסף\s+מידע\s+בלבד)/i.test(
      clean
    )
  ) {
    return 'just_looking';
  }
  if (
    /(?:צריך(?:ה)?\s+(?:לחשוב|להתלבט)|אחשוב\s+על\s+זה|אני\s+אחשוב|תן\s+לי\s+לחשוב|צריך\s+זמן\s+לחשוב|נדבר\s+אחרי\s+שאחשוב|צריך(?:ה)?\s+לישון\s+על\s+זה|עדיין\s+מתלבט(?:ת)?|מתלבט(?:ת)?\s+אם\s+(?:להירשם|להרשם|להצטרף|להתחיל|לבוא|להגיע))/i.test(
      clean
    )
  ) {
    return 'need_to_think';
  }
  if (
    /(?:לבדוק\s+עוד\s+מקומות|בודק(?:ת)?\s+(?:עוד\s+מקומות|כמה\s+אופציות)|משווה\s+(?:בין\s+מקומות|מול\s+עוד)|לבדוק\s+אופציות|לבדוק\s+עוד\s+סטודיו|לראות\s+עוד\s+חדרי|לבדוק\s+במקומות\s+אחרים|(?:כבר\s+)?מתאמ(?:ן|נת)\s+במקום\s+אחר|מתאמ(?:ן|נת)\s+בסטודיו\s+אחר|מנוי(?:ה)?\s+במקום\s+אחר|רשום(?:ה)?\s+בחדר\s+כושר\s+אחר)/i.test(
      clean
    )
  ) {
    return 'checking_others';
  }
  if (
    /(?:לא\s+בטוח(?:ה)?\s+ש(?:אצליח\s+)?(?:אתמיד|להתמיד)|(?:פוחד|מפחד|חושש)(?:ת)?\s+שלא\s+(?:אצליח\s+)?(?:אתמיד|להתמיד)|מפחד(?:ת)?\s+להפסיק|תמיד\s+(?:אני\s+)?(?:מתחיל(?:ה)?|נרשם|נרשמת)\s+ומפסיק|לא\s+יודע(?:ת)?\s+אם\s+אתמיד|מתקשה\s+להתמיד|קשה\s+לי\s+להתמיד|זורק(?:ת)?\s+כסף\s+ולא\s+מגיע|בטח\s+אפרוש|אפרוש\s+אחרי)/i.test(
      clean
    )
  ) {
    return 'consistency_doubt';
  }
  if (
    /(?:אין\s+לי\s+(?:כמעט\s+)?(?:זמן|שעות\s+פנויות)|עמוס(?:ה)?\s+מדי|עמוס(?:ה)?\s+בעבודה|בקושי\s+יש\s+לי\s+זמן|לא\s+בטוח(?:ה)?\s+שיש\s+לי\s+זמן|הלוז\s+שלי\s+מטורף|השעות\s+לא\s+בטוח)/i.test(
      clean
    )
  ) {
    return 'no_time';
  }
  if (
    /(?:מפחד(?:ת)?\s+שלא\s+אצליח|פוחד(?:ת)?\s+שלא\s+אצליח|חושש(?:ת)?\s+שלא\s+אצליח|מפחד(?:ת)?\s+(?:להגיע|להתחיל)|פוחד(?:ת)?\s+(?:להגיע|להתחיל)|חושש(?:ת)?\s+להתחיל|לא\s+אעמוד\s+בקצב|מתבייש(?:ת)?|להתפדח|מביך\s+אותי|שלא\s+יצחקו|אפס\s+כושר|מתקשה\s+התחלה|חושש(?:ת)?\s+שזה\s+קשה)/i.test(
      clean
    )
  ) {
    return 'fear_of_failure';
  }
  if (
    /(?:לא\s+התאמנתי\s+(?:אף\s+פעם|הרבה\s+זמן|שנים)|מעולם\s+לא\s+התאמנתי|אף\s+פעם\s+לא\s+התאמנתי|חדש(?:ה)?\s+בתחום|אני\s+חדש(?:ה)?|מתחיל(?:ה)?\s+מאפס|ממש\s+מתחיל(?:ה)?|מתחיל(?:ה)?\s+ממש|(?:ממש\s+)?לא\s+בכושר(?:\s+בכלל)?|אין\s+לי\s+(?:כושר(?:\s+בכלל)?|ניסיון)|בלי\s+ניסיון|פעם\s+ראשונה\s+(?:שלי\s+)?באימונים|מתאים\s+למתחילים)/i.test(
      clean
    )
  ) {
    return 'beginner_new';
  }

  return null;
}

export function detectPlanComparison(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /(?:הבדל\s+בין|ו?מה\s+ההבדל|כמה\s+(?:יוצא\s+)?ההפרש|מה\s+ההפרש|מה\s+עדיף|עדיף\s+(?:חודשי|תלת|חצי|שנתי|כרטיסייה|מנוי)\s+או\s+(?:חודשי|תלת|חצי|שנתי|כרטיסייה|מנוי)|מה\s+יותר\s+(?:כדאי|משתלם|טוב)|השוואה|להשוות|כדאי\s+שנתי|שווה\s+(?:שנתי|חצי|תלת|כרטיסייה)|כרטיסייה\s+או\s+מנוי|מנוי\s+או\s+כרטיסייה|איזה\s+מסלול\s+(?:הכי\s+)?(?:מומלץ|מתאים|כדאי|לבחור)|לא\s+יודע(?:ת)?\s+איזה\s+(?:מסלול|מנוי)\s+(?:לבחור|מתאים|כדאי)|תמליץ\s+(?:לי\s+)?על\s+(?:מסלול|מנוי)|מתלבט(?:ת)?\s+בין\s+(?:שני\s+)?(?:מסלולים|חודשי|תלת|חצי|שנתי|כרטיסייה)|(?:410|385|360|335|450)\s*(?:₪|שח)?\s*(?:מול|לעומת|נגד|vs)\s*(?:410|385|360|335|450))/i.test(
    clean
  );
}

/**
 * Extracts up to two concrete studio plans mentioned in a comparison query,
 * falling back to prior plans from conversation memory for short follow-ups like "ומה ההבדל?".
 */
export function detectComparedPlans(
  text: string,
  prevState?: ConversationStateRecord
): Array<'monthly' | 'quarterly' | 'half_year' | 'annual' | 'ten_pass' | 'trial'> {
  const clean = normalizeForIntentMatching(text);
  const found: Array<'monthly' | 'quarterly' | 'half_year' | 'annual' | 'ten_pass' | 'trial'> = [];
  const pushUnique = (id: 'monthly' | 'quarterly' | 'half_year' | 'annual' | 'ten_pass' | 'trial') => {
    if (!found.includes(id)) found.push(id);
  };

  if (/410|(?<![א-ת])(?:ל|ה|ב|ו|בין\s+)?חודש(?:\s+אחד|\s+רגיל)?(?![א-ת])|(?<![א-ת])(?:ל|ה|ב|ו)?חודשי(?![א-ת])/.test(clean.replace(/תלת[-\s]*חודשי|שלושה?\s*חודשים?|3\s*חודשים?|שישה?\s*חודשים?|6\s*חודשים?|12\s*חודשים?|שלושה\s+חודשים|חודשים/g, ''))) {
    pushUnique('monthly');
  }
  if (/385|תלת|שלושה?\s*חודש|3\s*חודש|רבעוני|לשלושה/.test(clean)) {
    pushUnique('quarterly');
  }
  if (/360|חצי[-\s]*שנ|חצי\s*שנה|שישה?\s*חודש|6\s*חודש|לשישה/.test(clean)) {
    pushUnique('half_year');
  }
  if (/(?:335|(?<!חצי[-\s])(?<!חצי)שנתי|(?<![א-ת])(?:ל|ה|ב|ו)?שנה(?![א-ת])|12\s*חודש)/.test(clean.replace(/חצי\s*שנה|חצי[-\s]*שנתי/g, ''))) {
    pushUnique('annual');
  }
  if (/450|כרטיסי|10\s*כניסות|עשר\s*כניסות/.test(clean)) {
    pushUnique('ten_pass');
  }
  if (/(?<!\d)50(?!\d)|ניסיון|נסיון/.test(clean)) {
    pushUnique('trial');
  }

  // Fallback to conversation memory for short follow-ups ("ומה ההבדל?", "מה ההבדל ביניהם?")
  // Scan from MOST RECENT bot reply backwards so focused turns override an earlier full menu!
  if (found.length < 2 && prevState) {
    const recentReplies = [...(prevState.lastBotReplies ?? [])].slice(-4).reverse();
    for (const botMsg of recentReplies) {
      if (found.length >= 2) break;
      // Strip comparative savings notes like "לעומת חודשי" so mentioning an annual plan doesn't falsely inject monthly!
      const scrubbed = botMsg
        .replace(/לעומת\s+(?:ה)?חודשי(?:\s+רגיל)?(?:\s*\(?410\s*₪?\)?)?/g, '')
        .replace(/חצי[-\s]*שנתי/g, 'HALF_YEAR_TOKEN')
        .replace(/תלת[-\s]*חודשי/g, 'QUARTERLY_TOKEN');
      const planPatterns: Array<{ id: 'monthly' | 'quarterly' | 'half_year' | 'annual' | 'ten_pass'; re: RegExp }> = [
        { id: 'annual', re: /335|(?<![א-ת])שנתי(?![א-ת])/ },
        { id: 'half_year', re: /360|HALF_YEAR_TOKEN/ },
        { id: 'quarterly', re: /385|QUARTERLY_TOKEN/ },
        { id: 'monthly', re: /410|(?<![א-ת])חודשי(?![א-ת])/ },
        { id: 'ten_pass', re: /450|כרטיסי/ },
      ];
      const ranked = planPatterns
        .map(({ id, re }) => ({ id, idx: scrubbed.search(re) }))
        .filter((x) => x.idx >= 0)
        .sort((a, b) => a.idx - b.idx);
      for (const { id } of ranked) {
        if (found.length < 2) pushUnique(id);
      }
    }
    if (found.length < 2 && prevState.activePlan && ['monthly', 'quarterly', 'half_year', 'annual', 'ten_pass', 'trial'].includes(prevState.activePlan)) {
      pushUnique(prevState.activePlan as 'monthly' | 'quarterly' | 'half_year' | 'annual' | 'ten_pass' | 'trial');
    }
    if (found.length < 2 && Array.isArray(prevState.shownPlans)) {
      for (const p of prevState.shownPlans) {
        if (found.length < 2 && ['monthly', 'quarterly', 'half_year', 'annual', 'ten_pass', 'trial'].includes(p)) {
          pushUnique(p as 'monthly' | 'quarterly' | 'half_year' | 'annual' | 'ten_pass' | 'trial');
        }
      }
    }
  }

  return found.slice(0, 2);
}

export function detectComparisonPeriodMonths(text: string): number | undefined {
  const clean = normalizeForIntentMatching(text);
  if (/(?:ב|על\s+פני\s+|ל)(?:שלושה|3)\s*חודש|בשלושה\s+חודשים/.test(clean)) return 3;
  if (/(?:ב|על\s+פני\s+|ל)(?:שישה|6)\s*חודש|חצי\s*שנה/.test(clean)) return 6;
  if (/(?:ב|על\s+פני\s+|ל)(?:שנה|12\s*חודש)/.test(clean)) return 12;
  return undefined;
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

export function detectBarePriceMention(text: string): number | null {
  const clean = normalizeHebrewText(text);
  // Match bare price references like "50", "50₪", "50 ₪", "50 שקל", "ה-50", "של 50", "450₪", "335"
  const m = clean.match(
    /^(?:זה|ה|של|על|ב|ה-|כמו)?\s*(50|335|360|385|410|450)\s*(?:₪|ש["״']?ח|שקל(?:ים)?|שח)?[?!.,\s]*$/i
  );
  if (m) {
    return Number(m[1]);
  }
  const inlineTrialPrice = clean.match(/(?:^|[\s,.-])(50)\s*(?:₪|ש["״']?ח|שקל(?:ים)?|שח)(?=$|[\s,.!?])/i);
  if (inlineTrialPrice && clean.split(/\s+/).length <= 7 && !/335|360|385|410|450/.test(clean)) {
    return 50;
  }
  const inlinePlanPrices = Array.from(
    clean.matchAll(/(?:^|[\s,.-]|ה-|ב-|של\s+)(335|360|385|410|450)(?:\s*(?:₪|ש["״']?ח|שקל(?:ים)?|שח))?(?=$|[\s,.!?])/gi)
  );
  if (inlinePlanPrices.length === 1 && clean.split(/\s+/).length <= 7) {
    return Number(inlinePlanPrices[0][1]);
  }
  return null;
}

export function detectTrialPaymentLinkIntent(
  text: string,
  prevState?: ConversationStateRecord
): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;

  // Never hijack location/navigation link requests ("תשלח לי קישור למיקום", "קישור לוייז/וויז")
  if (/(?:מיקום|לוקיישן|וייז|וויז|waze|מפה|ניווט|גוגל\s*מפ|google\s*maps|הגעה|איך\s+מגיעים|כתובת|אינסטגרם|פייסבוק)/i.test(clean)) {
    return false;
  }

  // Never treat existing-member billing problems or non-trial annual/ten-pass inquiries as trial link requests
  if (detectExistingServiceTopic(clean) === 'billing') {
    return false;
  }
  const mentionsOtherPlan = /(?:חודשי|תלת|שלושה?\s*חודש|חצי\s*שנ|שנתי|(?<![א-ת])לשנה(?![א-ת])|כרטיסי|10\s*כניסות)/.test(
    clean
  );
  const mentionsTrialExplicit =
    /(?:ניסיון|נסיון|לנסות|להתנסות|אימון\s+ראשון|שיעור\s+ראשון|50\s*(?:₪|ש["״']?ח|שקל|שח))/i.test(
      clean
    );
  const mentionsLinkOrPayAction =
    /(?:קישור|לינק|תשלום|לשלם|משלמים|להירשם|הרשמה|להזמין|הזמנה|לרכוש|רכישה|לקנות|לשריין|אופציית\s+תשלום|דף\s+תשלום|איפה\s+משלמים|איפה\s+נרשמים|איך\s+נרשמים|איך\s+משלמים|איך\s+מזמינים|שלח\s+לי|תשלח\s+לי|אפשר\s+קישור|אפשר\s+לינק)/i.test(
      clean
    );

  if (mentionsOtherPlan && !mentionsTrialExplicit) {
    return false;
  }

  // Explicit trial + payment/link/signup/order phrasing
  if (mentionsTrialExplicit && mentionsLinkOrPayAction) {
    return true;
  }

  // Direct "רוצה להגיע לאימון ניסיון שעולה 50 שקל" / "רוצה להירשם לניסיון" / "רוצה לקבוע אימון ניסיון"
  if (
    mentionsTrialExplicit &&
    /(?:רוצה|בא\s+לי|אשמח|אפשר|מעוניין|מעוניינת|צריך|צריכה)\s+(?:ל(?:הגיע|בוא|הירשם|קבוע|הזמין|שלם|קנות)|את\s+ה|אימון\s+ניסיון|ניסיון)/i.test(
      clean
    ) &&
    !/(?:מה\s+ההבדל|איך\s+זה\s+עובד|מה\s+כולל|מתי\s+יש)/.test(clean)
  ) {
    return true;
  }

  // Short direct "קישור לתשלום", "שלח קישור", "אפשר קישור?", "לינק", "תשלח לי את הקישור"
  const explicitLinkRequest =
    /(?:^|[\s,.])(?:אפשר\s+(?:בבקשה\s+)?(?:את\s+)?(?:ה)?(?:קישור|לינק)|שלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:קישור|לינק)|תשלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:קישור|לינק)|תביא\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:קישור|לינק)|(?:קישור|לינק)\s+(?:ל|של\s+)?(?:תשלום|הרשמה|אימון|ניסיון)|^(?:ה)?(?:קישור|לינק)(?:\s+תשלום|\s+להרשמה)?[?!.,\s]*$)/i.test(
      clean
    );

  if (explicitLinkRequest) {
    const activePlan = prevState?.activePlan ?? null;
    // If customer is clearly focused on annual/quarterly/half-year/monthly/ten_pass (NOT trial),
    // let the sales/Gemini/pricing handler keep context honest instead of forcing a trial link!
    if (
      activePlan &&
      activePlan !== 'trial' &&
      ['annual', 'half_year', 'quarterly', 'monthly', 'ten_pass'].includes(activePlan)
    ) {
      return false;
    }
    return true;
  }

  // Direct "איך משלמים?" when in trial context (and NOT asking about credit frame/standing order)
  if (
    prevState?.activePlan === 'trial' &&
    !/(?:הוראת\s*קבע|אשראי|מסגרת)/.test(clean) &&
    /(?:איך\s+משלמים|איפה\s+משלמים|איפה\s+נרשמים|איך\s+נרשמים|רוצה\s+לשלם|אפשר\s+לשלם)/i.test(clean)
  ) {
    return true;
  }

  return false;
}

export function detectPricingPlan(text: string): PricingPlanKey | null {
  const clean = normalizeForIntentMatching(text);
  const barePrice = detectBarePriceMention(text);
  if (barePrice === 50) return 'trial';
  if (barePrice === 450) return 'ten_pass';
  if (barePrice === 410) return 'monthly';
  if (barePrice === 385) return 'quarterly';
  if (barePrice === 360) return 'half_year';
  if (barePrice === 335) return 'annual';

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

  // Existing member saying "אני כבר מנוי אצלכם, רוצה לקבוע אימון מחר" is booking, NOT asking prices!
  if (
    detectExistingMemberIntent(clean) &&
    !/(?:מחיר|מחירים|מחירון|עלות|עולה|כמה|לחדש|לשדרג|להאריך|מסלול\s+אחר|מנוי\s+חדש|שנתי|חצי\s*שנ|תלת)/.test(
      clean
    )
  ) {
    return false;
  }

  if (detectBarePriceMention(text) !== null) {
    return true;
  }

  if (
    /(?:מחיר|מחירים|מחירון|עלות|עולה|כמה\s+עול|כמה\s+זה|כמה\s+אני\s+משלם|כמה\s+משלמים|כמה\s+יוצא|כמה\s+עולים|הפרש|מה\s+ההבדל|הבדל\s+בין|מנוי|מסלול|מסלולים|כרטיסייה|ניסיון|נסיון|לנסות|להתנסות|תשלום|משלמים|הוראת\s+קבע|מסגרת\s+אשראי|הכי\s+זול|הזול\s+ביותר|הכי\s+משתלם|UNLIMITED|חודשי?|חודש\s+אחד|תלת[-\s]*חודשי|שלושה?\s*חודש|3\s*חודש|רבעוני|חצי\s*שנ|6\s*חודש|שנתי|(?<![א-ת])(?:ל|ה|ב|ו)?שנה(?![א-ת])|(?<![א-ת])השנתי(?![א-ת]))/i.test(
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
    prevState?.activePlan != null ||
    prevState?.lastQuestionType === 'pricing_menu' ||
    prevState?.lastQuestionType === 'pricing_offer' ||
    prevState?.lastQuestionType === 'clarify_pricing';

  if (
    inPricingContext &&
    /^(?:ו?כמה|ומה|ו?ה?שנה|ו?ה?חצי|ו?ה?רגיל|ו?ב?תשלום|ו?ל?חצי\s+שנה|ו?ל?שלושה\s+חודשים|ו?ל?שנה|ו?רבעוני|ו?ל?תלת\s+חודשי|ו?כרטיסיי?ה|ו?ניסיון|וכמה\??)[?!.,\s]*$/.test(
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
  return /(?:איפה\s+אתם|איפה\s+הסטודיו|איפה\s+נמצא|איפה\s+זה|איפ[הו]\s*\?|^(?:ה)?איפ[הו][!.,?\s]*$|מה\s+הכתובת|אפשר\s+(?:את\s+)?ה?כתובת|כתובת\s+בבקשה|^(?:ה)?כתובת[!.,?\s]*$|תשלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:מיקום|כתובת|לוקיישן|לינק|קישור)|שלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:מיקום|כתובת|לוקיישן)|(?:וייז|וויז|waze)|^(?:ה)?(?:מיקום|לוקיישן|ניווט)[!.,?\s]*$|איך\s+מגיעים|הנחיות\s+הגעה|הוראות\s+הגעה|דרך\s+להגיע|להגיע\s+אליכם|קישור\s+ל(?:ניווט|מיקום|מפה|גוגל\s*מפ)|נקודת\s+ציון|באיז[הו]\s+(?:אזור|עיר|רחוב|מקום)|בעלי\s+המלאכה|אתם\s+בגדרה|בגדרה\s*\?|קרובים\s+למרכז\s+גדרה|מרכז\s+גדרה|מיקום\s+(?:שלכם|של\s+הסטודיו|מדויק)|הכתובת\s+שלכם)/i.test(
    clean
  );
}

export function detectLocationSubType(text: string): LocationSubType {
  const clean = normalizeForIntentMatching(text);
  if (/(?:תשלח|שלח|לינק|קישור|לוקיישן|וייז|וויז|waze|^(?:ה)?(?:מיקום|ניווט)[!.,?\s]*$)/i.test(clean)) {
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
  // Do NOT confuse a prospect training at a competitor ("מתאמן במקום אחר") with an existing member of our studio!
  if (/(?:מתאמ(?:ן|נת)|מנוי(?:ה)?|רשום(?:ה)?)\s+(?:במקום\s+אחר|בסטודיו\s+אחר|בחדר\s+כושר\s+אחר|אצל\s+אחרים)/.test(clean)) {
    return false;
  }
  return /(?:כבר\s+מתאמ(?:ן|נת)|מתאמ(?:ן|נת)\s+אצלכם|מתאמ(?:ן|נת)\s+קיים|מתאמנת\s+קיימת|(?:אני\s+)?כבר\s+מנוי(?:ה)?|(?<![א-ת])אני\s+מנוי(?:ה)?(?![א-ת])|לקוח(?:ה)?\s+קיים|לקוחה\s+קיימת|יש\s+לי\s+(?:כבר\s+)?מנוי|אני\s+רשום(?:ה)?\s+אצלכם|כבר\s+רשום(?:ה)?|יש\s+לי\s+כרטיסיי?ה|כבר\s+הייתי\s+בניסיון|חבר(?:ת)?\s+סטודיו|מנוי(?:ה)?\s+קיים|במנוי\s+שלי|את\s+המנוי\s+שלי|המנוי\s+שלי)/i.test(
    clean
  );
}

export function detectNewCustomerSignal(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /(?:ניסיון|נסיון|לנסות|להתנסות|פעם\s+ראשונה|עוד\s+לא\s+הייתי|לא\s+הייתי\s+אצלכם|חדש(?:ה)?\s+(?:אצלכם|בסטודיו|בגדרה|באזור|בעיר)|(?:אני\s+)?חדש(?:ה)?(?:\s+פה)?(?![א-ת])|מחפש(?:ת)?\s+סטודיו|מתחיל(?:ה)?\s+(?:חדש|מאפס)|איך\s+מצטרפים|רוצה\s+להצטרף|מעוניין(?:ת)?\s+להצטרף|אימון\s+ראשון|שיעור\s+ראשון)/i.test(
    clean
  );
}

export function detectWalkInQuestion(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /(?:בלי\s+להירשם|בלי\s+להרשם|ללא\s+הרשמה|חייבים?\s+להירשם|חייב\s+להירשם\s+מראש|צריך\s+להירשם\s+מראש|צריך\s+להזמין\s+מראש|פשוט\s+להגיע|פשוט\s+לבוא|ספונטני|להגיע\s+בלי\s+לתאם|לבוא\s+בלי\s+לתאם)/i.test(
    clean
  );
}

export function isTrialLinkRecentlySent(
  state: Pick<ConversationStateRecord, 'trialLinkSent' | 'trialLinkSentAt'>,
  nowMs = Date.now(),
  maxAgeMs = 6 * 60 * 60 * 1000
): boolean {
  if (!state.trialLinkSent) return false;
  if (!state.trialLinkSentAt) return false;
  const sentMs = Date.parse(state.trialLinkSentAt);
  if (Number.isNaN(sentMs)) return false;
  return nowMs - sentMs >= 0 && nowMs - sentMs <= maxAgeMs;
}

export function detectTrialOrBookingIntent(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /(?:בוא\s+נקבע|נקבע\s+(?:אימון|שיעור)|(?<![א-ת])נקבע(?![א-ת])|אפשר\s+לקבוע|רוצה\s+לקבוע|לקבוע\s+(?:אימון|שיעור|ניסיון|מקום)|תרשום\s+אותי|תרשמי\s+אותי|רוצה\s+להירשם|רוצה\s+להרשם|איך\s+נרשמים|איך\s+מצטרפים|להתחיל\s+להתאמן|רוצה\s+להתחיל|בא\s+לי\s+להתחיל|אפשר\s+להתחיל|להתחיל\s+(?:היום|מחר)|איך\s+מתחילים|אפשר\s+להגיע(?:\s+(?:היום|מחר|לאימון|לשיעור|אליכם))?|אני\s+רוצה\s+להגיע|לבוא\s+להתנסות|רוצה\s+להתנסות|לבוא\s+לאימון|לבוא\s+לשיעור|אפשר\s+לבוא(?:\s+(?:לאימון|לשיעור|להתאמן|בלי\s+להירשם|בלי\s+להרשם|היום|מחר))?|רוצה\s+לבוא\s+(?:להתאמן|לאימון|לשיעור)|מתי\s+אפשר\s+להגיע|מתי\s+אפשר\s+לבוא|יש\s+מקום\s+(?:באימון|בשיעור|היום|מחר)|רוצה\s+לשריין|מעוניין(?:ת)?\s+באימון|מעוניין(?:ת)?\s+להצטרף|רוצה\s+להצטרף|בא\s+לי\s+לנסות|בלי\s+להירשם|בלי\s+להרשם|חייבים?\s+להירשם|צריך\s+להירשם\s+מראש)/i.test(
    clean
  );
}

export function detectScheduleIntent(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  const withoutTrialPhrase = clean.replace(/אימון\s+ניסיון|אימון\s+נסיון/g, '');
  if (/(?<![א-ת])אין\s+לי\s+כוח(?![א-ת])|עייף|עייפה|מותש/.test(clean)) {
    return false;
  }
  return /(?:אימונים|אימון|שיעור|שיעורים|לוח|לוז|מערכת\s+(?:ה)?שעות|שעות\s+אימונים|שעות\s+פעילות|באילו\s+שעות|באיזה\s+שעות|מתי\s+אפשר\s+(?:להגיע\s+)?להתאמן|ו?מה\s+לגבי\s+(?:ה)?שעות|ה?שעות\s+של\s+(?:ה)?(?:בוקר|צהריים|ערב)|מתי\s+יש|איזה\s+אימון|פונקציונלי|פילאטיס|טאבאטה|טבטה|קיק\s*בוקס|open\s*gym|(?<![א-ת])כוח(?![א-ת])|עיצוב|בבוקר|בערב|יש\s+היום|יש\s+מחר)/i.test(
    withoutTrialPhrase
  );
}

export function detectAffirmative(text: string): boolean {
  const clean = normalizeHebrewText(text);
  if (/(?<![א-ת])לא(?![א-ת])/.test(clean)) return false;
  return /^(?:כן+|בטח|כמובן|אשמח|תעביר|תעבירו|העבר|מעוניין|מעוניינת|סבבה|אוקיי|אוקי|יאללה|כן\s+בטח|כן\s+תעביר|כן\s+אשמח|כן\s+מעוניין|כן\s+מעוניינת|כן\s+בבקשה|כן\s+שלח|כן\s+תשלח|בטח\s+שלח|בטח\s+תשלח|תשלח\s+לי|שלח\s+לי|בכיף|הולך|נשמע\s+טוב|סגור|אני\s+רוצה|תשלח|ברור|שלח|ספרי|ספר)[!.?\s😊👍💪]*$/i.test(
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
    `(?:${repWord}|בן\\s*-?\\s*אדם|בנאדם|אדם(?:\\s+אמיתי)?|אנושי(?:ת)?|מאמן(?:ת)?|מנהל(?:ת)?|מאיה|אחראי(?:ת)?|בעלים|ה?צוות|אנשי\\s+צוות|הנהלה|שי?רות\\s+(?:לקוחות|אנושי)|מישהו(?:\\s+(?:מהצוות|אנושי|אמיתי|חי|שאפשר\\s+לדבר\\s+איתו))?)`;

  const requestPatterns: RegExp[] = [
    new RegExp(
      `(?<![א-ת])(?:אפשר|תביא|תביאו|תביאי|שלח|שלחו|תשלח|תשלחו|תן\\s+לי|תנו\\s+לי|רוצה|צריך|צריכה|חייב|חייבת|בא\\s+לי|אשמח|מבקש|מבקשת)\\s+(?:בבקשה\\s+)?(?:לי\\s+)?(?:ל|את\\s+ה)?${humanTarget}(?![א-ת])`,
      'i'
    ),
    /(?:אפשרות|אפשר)\s+(?:לשוחח|לדבר)\s+(?:טלפונית|בטלפון)|שיחה\s+טלפונית|לחזור\s+אליי?\s+בטלפון/i,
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
  if (/(?:רוצה|אפשר|בא\s+לי|מעוניין(?:ת)?|איך)\s+(?:להצטרף|להירשם|להרשם)|תרשום\s+אותי|תרשמי\s+אותי/.test(params.userText)) {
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
  // Cap regex evaluation text defensively to avoid CPU/ReDoS spikes on huge spam payloads
  const rawNormalized = normalizeHebrewText(userText);
  const clean = rawNormalized.length > 2000 ? rawNormalized.slice(0, 2000) : rawNormalized;
  const nowIso = new Date().toISOString();

  // Active thread never repeats opening greeting. Detect return after >= 3h, and expire stale short-term context after 24h.
  const prevReplyMs = prevState.lastBotReplyAt ? Date.parse(prevState.lastBotReplyAt) : NaN;
  const elapsedMs = Number.isFinite(prevReplyMs) ? Date.now() - prevReplyMs : 0;
  const isReturningAfterGap = Number.isFinite(prevReplyMs) && elapsedMs > 3 * 60 * 60 * 1000;
  const isStaleContextReset = Number.isFinite(prevReplyMs) && elapsedMs > 24 * 60 * 60 * 1000;
  const allowGreeting = !prevState.greeted;

  const healthPain = detectHealthPainContext(clean);
  const isBotErrorComplaint = detectBotErrorComplaint(clean);
  const isOutOfScope = detectOutOfScopeQuery(clean);
  const isBackgroundClassMention = detectBackgroundClassMention(clean);
  const isExplicitLinkResend = detectExplicitLinkResendRequest(clean);

  const reschedule = healthPain.level === 'none'
    ? detectRescheduleContext(clean)
    : { isReschedule: false, missedDay: null, targetDay: null };
  const relDay = detectRelativeDay(clean);
  const rawMentionedDay = detectDayMention(clean);
  const mentionedDay =
    healthPain.level !== 'none' || isBotErrorComplaint || isBackgroundClassMention
      ? null
      : reschedule.isReschedule
        ? (reschedule.targetDay ?? rawMentionedDay)
        : rawMentionedDay;
  const detectedPlan = healthPain.level !== 'none' ? null : detectPricingPlan(clean);
  const isPricingTopic = healthPain.level === 'none' && !isBotErrorComplaint && detectPricingIntent(clean, prevState);
  const isPlanComparison = healthPain.level === 'none' && !isBotErrorComplaint && detectPlanComparison(clean);
  const isScheduleTopic =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isBackgroundClassMention &&
    (detectScheduleIntent(clean) || Boolean(mentionedDay) || reschedule.isReschedule);
  const isLocationTopic = healthPain.level === 'none' && !isBotErrorComplaint && detectLocationIntent(clean);
  const locationSubType = isLocationTopic ? detectLocationSubType(clean) : null;
  const studioInfoSubType =
    healthPain.level === 'none' && !isBotErrorComplaint && !isOutOfScope
      ? detectStudioInfoIntent(clean)
      : null;
  const isStudioInfoTopic = Boolean(studioInfoSubType) && !isLocationTopic;
  const isRequestStatusQuery = healthPain.level === 'none' && !isBotErrorComplaint && detectRequestStatusIntent(clean);
  const existingServiceTopic = detectExistingServiceTopic(clean);
  const isAbsenceReturn = healthPain.level === 'none' && detectAbsenceReturn(clean);
  const memberInfoQuery = healthPain.level === 'none' ? detectMemberInfoQuery(clean) : null;
  const privacyRequest = detectPrivacyRequest(clean);
  const serviceIssueType = healthPain.level === 'none' ? detectComplaintOrServiceIssue(clean) : null;
  const detectedGoal = healthPain.level === 'none' ? detectCustomerGoal(clean) : null;
  const isExistingMemberSignal =
    detectExistingMemberIntent(clean) ||
    isRequestStatusQuery ||
    isAbsenceReturn ||
    memberInfoQuery === 'membership_end' ||
    memberInfoQuery === 'membership_type' ||
    memberInfoQuery === 'next_workout' ||
    existingServiceTopic === 'freeze' ||
    existingServiceTopic === 'unfreeze' ||
    existingServiceTopic === 'cancel' ||
    existingServiceTopic === 'billing' ||
    existingServiceTopic === 'update_details';
  const isExistingMember =
    isExistingMemberSignal ||
    prevState.customerSegment === 'existing' ||
    prevState.currentTopic === 'existing_member_booking';
  const isTrialPaymentLinkRequest =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isStudioInfoTopic &&
    !isExistingMember &&
    (detectTrialPaymentLinkIntent(clean, prevState) || (isExplicitLinkResend && Boolean(prevState.trialLinkSent)));
  const detectedPriceAmount = healthPain.level === 'none' ? detectBarePriceMention(clean) : null;
  const isTrialOrBooking =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isBackgroundClassMention &&
    !isStudioInfoTopic &&
    (detectTrialOrBookingIntent(clean) || isTrialPaymentLinkRequest);
  const isAffirmative = detectAffirmative(clean);
  const isNegative = detectNegative(clean);
  const isPositiveMomentum =
    healthPain.level === 'none' && !isBotErrorComplaint && !isStudioInfoTopic && detectPositiveMomentum(clean);
  const isDiscountRequest = healthPain.level === 'none' && !isBotErrorComplaint && detectDiscountRequest(clean);
  const isShortMessage = clean.length <= 28;
  const explicitHandoffRequested = detectExplicitHandoffRequest(clean);
  const detectedObjection = healthPain.level === 'none' && !isStudioInfoTopic ? detectObjection(clean) : null;
  const detectedClassTypes = detectInterestedClassTypes(clean);
  const detectedName = detectCustomerName(clean);
  const isPromptInjectionSuspected = detectPromptInjectionAttempt(clean);
  const toneHint = detectToneHint(clean);
  const isComplaint = toneHint === 'frustrated' || isBotErrorComplaint;
  const isUnclearMessage =
    !explicitHandoffRequested &&
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isOutOfScope &&
    !isStudioInfoTopic &&
    !isRequestStatusQuery &&
    !isTrialPaymentLinkRequest &&
    detectedPriceAmount === null &&
    !isPricingTopic &&
    !isScheduleTopic &&
    !isLocationTopic &&
    !isTrialOrBooking &&
    !isAffirmative &&
    !isNegative &&
    !isPositiveMomentum &&
    !isDiscountRequest &&
    !reschedule.isReschedule &&
    !detectedObjection &&
    !existingServiceTopic &&
    !isAbsenceReturn &&
    !memberInfoQuery &&
    !privacyRequest &&
    !serviceIssueType &&
    !detectedGoal &&
    detectUnclearMessage(clean);

  const prevQuestionType = isStaleContextReset ? null : (prevState.lastQuestionType ?? null);
  const prevTopic = isStaleContextReset ? 'general' : prevState.currentTopic;
  const prevActivePlan =
    isStaleContextReset && elapsedMs > 72 * 60 * 60 * 1000 ? null : (prevState.activePlan ?? null);

  let nextTopic = prevTopic;
  let activeDay = isStaleContextReset ? null : prevState.activeDay;
  let offeredItems = isStaleContextReset ? [] : prevState.offeredItems;
  let resolvedClassItem: { day: string; time: string; name: string } | null = null;
  let pendingHandoffItem = isStaleContextReset ? null : prevState.pendingHandoffItem;
  let awaitingHandoffConfirm = false;
  let handoffConfirmedNow = false;

  const concretePlanKeys = new Set<PricingPlanKey>([
    'trial',
    'ten_pass',
    'monthly',
    'quarterly',
    'half_year',
    'annual',
  ]);

  let nextActivePlan: string | null = prevActivePlan;
  let topicSwitched = false;

  if (detectedPlan && concretePlanKeys.has(detectedPlan)) {
    if (prevActivePlan && prevActivePlan !== detectedPlan) {
      topicSwitched = true;
    }
    nextActivePlan = detectedPlan;
  } else if (detectedPlan === 'cheapest') {
    if (prevActivePlan && prevActivePlan !== 'annual') {
      topicSwitched = true;
    }
    nextActivePlan = 'annual';
  } else if (isTrialPaymentLinkRequest) {
    if (prevActivePlan && prevActivePlan !== 'trial') {
      topicSwitched = true;
    }
    nextActivePlan = 'trial';
  }

  // Prevent numeric pricing terms (e.g., "3 חודשים", "6 חודשים", "10 כניסות", "50₪") from colliding with class selection
  const classSelectionCandidate =
    !isPricingTopic && !detectedPlan && !isPlanComparison && !isTrialPaymentLinkRequest && detectedPriceAmount === null
      ? detectClassSelection(clean, offeredItems)
      : null;

  if (explicitHandoffRequested) {
    handoffConfirmedNow = true;
    awaitingHandoffConfirm = false;
  } else if (
    healthPain.level !== 'none'
  ) {
    nextTopic = 'health_pain_concern';
    pendingHandoffItem = healthPain.mentionedTime
      ? `התייעצות עקב כאב/פציעה (אימון ${healthPain.mentionedTime})`
      : 'התייעצות עקב כאב/פציעה';
  } else if (isBotErrorComplaint) {
    nextTopic = 'bot_error_apology';
  } else if (
    prevState.awaitingHandoffConfirm &&
    !isStaleContextReset &&
    prevQuestionType === 'explicit_handoff' &&
    isAffirmative &&
    !isPricingTopic &&
    !isLocationTopic &&
    !mentionedDay
  ) {
    handoffConfirmedNow = true;
    awaitingHandoffConfirm = false;
  } else if (existingServiceTopic && !explicitHandoffRequested) {
    if (prevTopic && prevTopic !== 'existing_member_service') topicSwitched = true;
    nextTopic = 'existing_member_service';
    nextActivePlan = null;
    pendingHandoffItem = null;
  } else if (isLocationTopic && !isPricingTopic && !isScheduleTopic && !isTrialPaymentLinkRequest) {
    if (prevTopic && prevTopic !== 'location') topicSwitched = true;
    nextTopic = 'location';
    pendingHandoffItem = null;
  } else if (isStudioInfoTopic) {
    if (prevTopic && prevTopic !== 'studio_info') topicSwitched = true;
    nextTopic = 'studio_info';
    pendingHandoffItem = null;
  } else if (isTrialPaymentLinkRequest) {
    if (prevTopic && prevTopic !== 'trial_payment_link') topicSwitched = true;
    nextTopic = 'trial_payment_link';
    pendingHandoffItem = null;
  } else if (mentionedDay) {
    if (prevTopic && prevTopic !== 'schedule') topicSwitched = true;
    nextTopic = 'schedule';
    activeDay = mentionedDay;
    offeredItems = WEEKLY_SCHEDULE[mentionedDay] ?? [];
    pendingHandoffItem = null;
  } else if ((isPricingTopic || isPlanComparison) && !classSelectionCandidate) {
    if (prevTopic && prevTopic !== 'pricing') topicSwitched = true;
    nextTopic = detectedPlan === 'trial' ? 'trial_interest' : 'pricing';
    pendingHandoffItem = null;
  } else if (isScheduleTopic) {
    if (prevTopic && prevTopic !== 'schedule') topicSwitched = true;
    nextTopic = 'schedule';
  } else if (detectedObjection) {
    nextTopic = `objection_${detectedObjection}`;
  }

  if (
    classSelectionCandidate &&
    activeDay &&
    !explicitHandoffRequested &&
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isBackgroundClassMention
  ) {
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
  } else if (
    !explicitHandoffRequested &&
    isTrialOrBooking &&
    !isTrialPaymentLinkRequest &&
    !isPricingTopic &&
    !existingServiceTopic
  ) {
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

  const isExplicitNewCustomer = detectNewCustomerSignal(clean);
  const isWalkInQuestion = detectWalkInQuestion(clean);

  const nextSegment: CustomerSegment = isExistingMember
    ? 'existing'
    : prevState.customerSegment === 'new' ||
        isExplicitNewCustomer ||
        isTrialPaymentLinkRequest ||
        detectedObjection === 'beginner_new'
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

  const nextLifecycleStage: CustomerLifecycleStage =
    prevState.customerLifecycleStage === 'existing_customer' || isExistingMember
      ? 'existing_customer'
      : prevState.customerLifecycleStage === 'returning_customer'
        ? 'returning_customer'
        : isTrialPaymentLinkRequest ||
            prevState.trialLinkSent ||
            nextSalesStage === 'booking_trial' ||
            nextSalesStage === 'joining_request' ||
            nextSalesStage === 'ready_to_start'
          ? 'in_registration'
          : (prevState.turnCount ?? 0) > 0 || isReturningAfterGap
            ? 'returning_lead'
            : prevState.customerLifecycleStage ?? 'new_lead';

  const substantiveIntents: RankedIntentCategory[] = [];
  if (isPricingTopic || isPlanComparison) substantiveIntents.push('pricing_query');
  if (isLocationTopic) substantiveIntents.push('location_query');
  if (isScheduleTopic && !isBackgroundClassMention) substantiveIntents.push('schedule_query');
  if (isRequestStatusQuery) substantiveIntents.push('request_status');
  if (existingServiceTopic && !(isRequestStatusQuery && existingServiceTopic === 'freeze')) {
    substantiveIntents.push('existing_service');
  }
  if (isTrialOrBooking && !isPricingTopic && !isExistingMember) {
    substantiveIntents.push('trial_payment_link');
  }
  if (isStudioInfoTopic || Boolean(studioInfoSubType && isLocationTopic)) {
    substantiveIntents.push('studio_info');
  }
  if (isDiscountRequest) substantiveIntents.push('discount_honest');

  const questionMarkCount = (clean.match(/[?？]+/g) ?? []).length;
  const isMultiQuestion =
    !isPromptInjectionSuspected &&
    healthPain.level === 'none' &&
    (substantiveIntents.length >= 2 ||
      (questionMarkCount >= 2 && substantiveIntents.length >= 1));

  const nextOpenQuestions = isMultiQuestion
    ? mergeUnique(prevState.openQuestions, substantiveIntents.map(String), 6)
    : prevState.openQuestions ?? [];

  const isOptOutRequested = detectOptOutRequest(clean);
  const isSelfCorrection = detectSelfCorrection(clean);

  const memoryFactMap = new Map<string, CustomerMemoryFact>();
  for (const existingFact of prevState.memoryFacts ?? []) {
    memoryFactMap.set(existingFact.key, existingFact);
  }
  const setFact = (key: string, value: string, source: CustomerMemoryFact['source']) => {
    memoryFactMap.set(key, { key, value: value.slice(0, 120), source, updatedAt: nowIso });
  };
  if (detectedName) setFact('customer_name', detectedName, 'customer_verified');
  if (detectedGoal) setFact('training_goal', detectedGoal, 'customer_verified');
  if (detectedPlan && detectedPlan !== 'all' && detectedPlan !== 'cheapest') {
    setFact('preferred_plan', detectedPlan, 'customer_verified');
  }
  if (mentionedDay && (isSelfCorrection || !memoryFactMap.has('preferred_day'))) {
    setFact('preferred_day', mentionedDay, 'customer_verified');
  }
  if (isOptOutRequested) setFact('opt_out', 'true', 'customer_verified');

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
    customerLifecycleStage: nextLifecycleStage,
    customerGoal: detectedGoal ?? prevState.customerGoal ?? null,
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
    activePlan: nextActivePlan,
    trialLinkSent: Boolean(prevState.trialLinkSent),
    trialLinkSentAt: prevState.trialLinkSentAt ?? null,
    lastBotReplies: prevState.lastBotReplies ?? [],
    answeredTopics: /(?:לא\s+(?:רוצה|מעוניי(?:ן|נת)|צריך|צריכה|מתאים(?:\s+לי)?)|בלי|עזוב|דלג\s+על)\s+(?:כרגע\s+)?(?:ב?(?:אימון\s+)?ניסיון|להירשם\s+כרגע)|לא\s+תודה.*ניסיון/i.test(clean)
      ? mergeUnique(prevState.answeredTopics, ['trial_declined'], 16)
      : (prevState.answeredTopics ?? []),
    openQuestions: nextOpenQuestions,
    optOutRequested: Boolean(prevState.optOutRequested || isOptOutRequested),
    optOutAt: isOptOutRequested ? nowIso : (prevState.optOutAt ?? null),
    memoryFacts: Array.from(memoryFactMap.values()).slice(-20),
  };

  const hasExplicitArboxIntent =
    !isBackgroundClassMention &&
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    /(?:כמה\s+(?:אנשים|מתאמנים|רשומים|נרשמים|נרשמו|פנוי|נשאר|נשארו|מקומות)|יש\s+מקום|נשאר\s+מקום|מלא\??|תפוסה|עמוס\s+ב|רשימת\s+המתנה|הכי\s+פחות\s+עמוס|להירשם\s+לאימון|להרשם\s+לאימון|תרשום\s+אותי|תרשמי\s+אותי)/.test(
      clean
    );

  const intentRanking = rankTurnIntent({
    isPromptInjectionSuspected,
    handoffConfirmedNow,
    healthPainLevel: healthPain.level,
    isBotErrorComplaint,
    toneHint,
    isTrialPaymentLinkRequest,
    isDiscountRequest,
    existingServiceTopic,
    isRequestStatusQuery,
    isRescheduleRequest: reschedule.isReschedule,
    detectedObjection,
    isBackgroundClassMention,
    isPricingTopic,
    isPlanComparison,
    isScheduleTopic,
    isLocationTopic,
    isStudioInfoTopic,
    isOutOfScope,
    hasExplicitArboxIntent,
    isShortMessage,
    isPositiveMomentum,
  });

  return {
    nextState,
    prevQuestionType,
    prevTopic,
    allowGreeting,
    isReturningAfterGap,
    isStaleContextReset,
    resolvedClassItem,
    handoffConfirmedNow,
    explicitHandoffRequested,
    isPricingTopic,
    isPlanComparison,
    isScheduleTopic,
    isLocationTopic,
    locationSubType,
    isStudioInfoTopic,
    studioInfoSubType,
    isTrialOrBooking,
    isWalkInQuestion,
    isExplicitNewCustomer,
    isTrialPaymentLinkRequest,
    isExplicitLinkResend,
    detectedPriceAmount,
    topicSwitched,
    isExistingMember,
    existingServiceTopic,
    isRequestStatusQuery,
    isComplaint,
    isMultiQuestion,
    detectedGoal,
    isAffirmative,
    isNegative,
    detectedPlan,
    detectedObjection,
    detectedClassTypes,
    detectedName,
    isUnclearMessage,
    isPromptInjectionSuspected,
    isOptOutRequested,
    isSelfCorrection,
    toneHint,
    mentionedDay,
    missedDay: reschedule.missedDay,
    isRescheduleRequest: reschedule.isReschedule,
    isPositiveMomentum,
    isDiscountRequest,
    isShortMessage,
    isRelativeToday: relDay.isToday,
    isRelativeTomorrow: relDay.isTomorrow,
    healthPainLevel: healthPain.level,
    healthMentionedTime: healthPain.mentionedTime,
    isBotErrorComplaint,
    isOutOfScope,
    isBackgroundClassMention,
    allowArboxLookup: intentRanking.allowArboxLookup,
    primaryIntent: intentRanking.primaryIntent,
    rankedIntents: intentRanking.rankedIntents,
    detectedSubstantiveIntents: substantiveIntents,
    isAbsenceReturn,
    memberInfoQuery,
    privacyRequest,
    serviceIssueType,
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
  if (/(?:קישור|לינק).*(?:ניסיון|תשלום|הרשמה)|(?:לשלוח\s+לך\s+קישור|אשלח\s+לך\s+(?:את\s+)?ה?קישור)/i.test(q)) {
    return 'trial_payment_link_offer';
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
  includesTrialLink: boolean;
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
  const includesTrialLink = botReply.includes(TRIAL_PAYMENT_URL);
  return { plans, isFullMenu, mentionsTrial, includesTrialLink };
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
  const nowIso = new Date().toISOString();

  const answeredAdditions: string[] = [];
  const resolvedOpenKeys = new Set<string>();
  if (replyFacts.includesTrialLink) {
    answeredAdditions.push('trial_link');
    resolvedOpenKeys.add('trial_payment_link');
  }
  if (replyFacts.isFullMenu) {
    answeredAdditions.push('pricing_full');
    resolvedOpenKeys.add('pricing_query');
  }
  if (replyFacts.plans.length > 0) {
    resolvedOpenKeys.add('pricing_query');
  }
  for (const p of replyFacts.plans) {
    answeredAdditions.push(`pricing_${p}`);
  }
  if (state.currentTopic === 'location' || /בעלי\s+המלאכה\s+4/.test(botReply)) {
    answeredAdditions.push('location');
    resolvedOpenKeys.add('location_query');
  }
  if (state.activeDay && (state.currentTopic === 'schedule' || botReply.includes(state.activeDay))) {
    answeredAdditions.push(`schedule_${state.activeDay}`);
    resolvedOpenKeys.add('schedule_query');
  }
  if (explicitIntent === 'studio_info' || state.currentTopic === 'studio_info') {
    answeredAdditions.push('studio_info');
    resolvedOpenKeys.add('studio_info');
  }
  if (explicitIntent === 'request_status') {
    answeredAdditions.push('request_status');
    resolvedOpenKeys.add('request_status');
  }
  if (explicitIntent === 'discount_honest') {
    answeredAdditions.push('discount');
    resolvedOpenKeys.add('discount_honest');
  }
  if (explicitIntent === 'health_pain_guidance') {
    answeredAdditions.push('health_guidance');
  }
  if (explicitIntent === 'opt_out_ack') {
    answeredAdditions.push('opt_out');
  }
  if (
    explicitIntent === 'context_no' &&
    (state.lastQuestionType === 'trial_offer' ||
      state.lastQuestionType === 'trial_payment_link_offer')
  ) {
    answeredAdditions.push('trial_declined');
  }

  const remainingOpenQuestions = (state.openQuestions ?? []).filter(
    (q) => !resolvedOpenKeys.has(q)
  );

  const trimmedReply = botReply.trim().slice(0, 260);
  const prevReplies = state.lastBotReplies ?? [];
  const nextReplies = trimmedReply ? [...prevReplies, trimmedReply].slice(-5) : prevReplies;

  return {
    ...state,
    greeted: true,
    lastBotQuestion,
    lastQuestionType,
    lastIntent: explicitIntent ?? state.lastIntent ?? null,
    shownPlans: mergeUnique(state.shownPlans, replyFacts.plans, 8),
    shownFullPricing: Boolean(state.shownFullPricing || replyFacts.isFullMenu),
    trialOffered: Boolean(state.trialOffered || replyFacts.mentionsTrial),
    trialLinkSent: Boolean(state.trialLinkSent || replyFacts.includesTrialLink),
    trialLinkSentAt: replyFacts.includesTrialLink ? nowIso : (state.trialLinkSentAt ?? null),
    lastBotReplies: nextReplies,
    answeredTopics: mergeUnique(state.answeredTopics, answeredAdditions, 16),
    openQuestions: remainingOpenQuestions,
    // STRICT: ONLY await handoff confirmation if the bot explicitly asked to transfer to a human!
    awaitingHandoffConfirm: lastQuestionType === 'explicit_handoff',
    lastBotReplyAt: nowIso,
    updatedAt: nowIso,
  };
}
