import {
  TRIAL_PAYMENT_URL,
  WEEKLY_SCHEDULE,
  type GirlsFitnessSubType,
  type StudioInfoSubType,
} from './studioKnowledge.ts';
import type {
  ConversationQuestionType,
  ConversationStateRecord,
  CustomerLifecycleStage,
  CustomerMemoryFact,
  CustomerSegment,
  EmotionalTone,
  HumanSituationType,
  ObjectionType,
  PendingAction,
  PendingActionStatus,
  PendingActionType,
  SalesStage,
  ShouldReplyMode,
  SituationUnderstanding,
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
      /(?<![א-ת])(?:ו?[בלמוה]?יום\s+|ו?[בלמו]?)ראשון(?![א-ת])/,
      /(?<![א-ת])ו?[בלמו]?יום\s*א'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום שני',
    patterns: [
      /(?<![א-ת])(?:ו?[בלמוה]?יום\s+|ו?[בלמו]?)שני(?![א-ת])/,
      /(?<![א-ת])ו?[בלמו]?יום\s*ב'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום שלישי',
    patterns: [
      /(?<![א-ת])(?:ו?[בלמוה]?יום\s+|ו?[בלמו]?)שלישי(?![א-ת])/,
      /(?<![א-ת])ו?[בלמו]?יום\s*ג'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום רביעי',
    patterns: [
      /(?<![א-ת])(?:ו?[בלמוה]?יום\s+|ו?[בלמו]?)רביעי(?![א-ת])/,
      /(?<![א-ת])ו?[בלמו]?יום\s*ד'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום חמישי',
    patterns: [
      /(?<![א-ת])(?:ו?[בלמוה]?יום\s+|ו?[בלמו]?)חמישי(?![א-ת])/,
      /(?<![א-ת])ו?[בלמו]?יום\s*ה'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום שישי',
    patterns: [
      /(?<![א-ת])(?:ו?[בלמוה]?יום\s+|ו?[בלמו]?)שישי(?![א-ת])/,
      /(?<![א-ת])ו?[בלמו]?יום\s*ו'?(?![א-ת])/,
    ],
  },
  {
    day: 'יום שבת',
    patterns: [/(?<![א-ת])(?:ו?[בלמוה]?יום\s+|ו?[בלמו]?)שבת(?![א-ת])/],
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
  | 'personal_training_handoff'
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
  | 'girls_fitness'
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
  isPersonalTrainingHandoff: boolean;
  isGirlsFitnessTopic: boolean;
  girlsFitnessSubType: GirlsFitnessSubType | null;
  girlsFitnessAskedGrade: string | null;
  handoffReason: string | null;
  // Situation Understanding & Listening Intelligence
  isEmojiOnly: boolean;
  isClosingOrDecline: boolean;
  correctionTarget: CorrectionTarget | null;
  explicitExperienceLevel: 'beginner' | 'returning' | 'experienced' | null;
  implicitFollowUpType: ImplicitFollowUpType | null;
  situation: SituationUnderstanding;
  activePendingAction: PendingAction | null;
  isExplicitMayaRequest: boolean;
  isBotIdentityQuestion: boolean;
  isCheaperPlanRequest: boolean;
  isFullCatalogRequest: boolean;
  isPaymentWhereQuestion: boolean;
  topicExclusions: TopicExclusionResult;
}

export interface TopicExclusionResult {
  excludePricing: boolean;
  excludeLocation: boolean;
  excludeSchedule: boolean;
  excludeTrial: boolean;
  priceAlreadyKnown: boolean;
  otherInfoQuestion: boolean;
  droppedTopicOnly: boolean;
}

export type CorrectionTarget =
  | 'trial_only'
  | 'price_only'
  | 'schedule_only'
  | 'location_only'
  | 'girls_fitness'
  | 'personal_training'
  | 'regular_studio'
  | 'generic';

export type ImplicitFollowUpType =
  | 'includes_all'
  | 'commitment_question'
  | 'stop_or_cancel_question'
  | 'total_cost_question'
  | 'beginner_fit_question'
  | 'can_try_question'
  | 'confused_clarify'
  | 'later_maybe'
  | 'but_hesitation'
  | 'missed_mark'
  | 'return_previous_topic'
  | 'not_sure_what_if';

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
  'מפחד',
  'מפחדת',
  'פוחד',
  'פוחדת',
  'חושש',
  'חוששת',
  'בטוח',
  'בטוחה',
  'עצבני',
  'עצבנית',
  'מתוסכל',
  'מתוסכלת',
  'מאוכזב',
  'מאוכזבת',
  'צודק',
  'צודקת',
  'טועה',
  'הולך',
  'הולכת',
  'אוהב',
  'אוהבת',
  'מרגיש',
  'מרגישה',
  'אולי',
  'כרגע',
  'חוזר',
  'חוזרת',
  'פנוי',
  'פנויה',
  'עסוק',
  'שמח',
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
    /^(?:(?:היי+|שלום|אהלן)[,!\s]+)?אני\s+(?!(?:לא|כבר|רוצה|צריך|צריכה|מעוניין|מעוניינת|מחפש|מחפשת|בן|בת|גר|גרה|מנוי|מנויה|רשום|רשומה|מתאמן|מתאמנת|מתעניין|מתעניינת|חוזר|חוזרת|חדש|חדשה|מתחיל|מתחילה|עייף|עייפה|בחופש|ממהר|ממהרת|חושב|חושבת|אחשוב|מאוכזב|מאוכזבת|כועס|כועסת|מפחד|מפחדת|פוחד|פוחדת|חושש|חוששת|מתלבט|מתלבטת|בטוח|בטוחה|עצבני|עצבנית|מתוסכל|מתוסכלת|מגיע|מגיעה|יכול|יכולה|אוכל|מנסה|בא|באה|ממש|רק|עוד|גם|אחרי|לפני|בדרך|סובל|סובלת|מרגיש|מרגישה|פצוע|פצועה|בהריון|בהיריון|לאחר|אוהב|אוהבת|מוכן|מוכנה)(?:[,\s.!]|$))([א-ת]{2,12})(?:[,\s.!]|$)/i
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

export function detectTopicExclusions(text: string): TopicExclusionResult {
  const clean = normalizeForIntentMatching(text);
  if (!clean) {
    return {
      excludePricing: false,
      excludeLocation: false,
      excludeSchedule: false,
      excludeTrial: false,
      priceAlreadyKnown: false,
      otherInfoQuestion: false,
      droppedTopicOnly: false,
    };
  }

  const priceAlreadyKnown =
    /(?:(?:אני\s+)?כבר\s+(?:יודע(?:ת)?|מכיר(?:ה)?)|(?:יודע(?:ת)?|מכיר(?:ה)?)\s+כבר)\s+(?:כמה\s+(?:זה\s+)?עולה|את\s+ה?מחיר(?:ים)?|מה\s+ה?מחיר(?:ים)?|על\s+ה?מחיר(?:ים)?)/i.test(clean);

  const excludePricingExplicit =
    /(?:עזוב|עזבי|דלג\s+על|בלי|מלבד|חוץ\s+מ|מעבר\s+ל|אל\s+תשלח(?:ו)?|אל\s+תכתוב|אל\s+תציין)\s*(?:לי\s+)?(?:את\s+)?ה?(?:מחיר|מחירים|עלות|מחירון|כסף)/i.test(clean) ||
    /(?:לא\s+(?:שאלתי|דיברתי|התכוונתי|ביקשתי|רציתי|מתעניי(?:ן|נת)|מעניין\s+אותי|רוצה\s+לשמוע|צריך(?:ה)?(?:\s+לדעת)?))\s+(?:על\s+|את\s+|לשמוע\s+על\s+|ל(?=[א-ת]))?ה?(?:מחיר|מחירים|עלות|מחירון|כמה\s+(?:זה\s+)?עולה)/i.test(clean) ||
    /(?:לא\s+משנה\s+(?:לי\s+)?ה?(?:מחיר|מחירים|עלות|מחירון)|ה?(?:מחיר|עלות)\s+(?:לא\s+משנה|לא\s+רלוונטי))/i.test(clean) ||
    priceAlreadyKnown;

  const excludeLocation =
    /(?:עזוב|עזבי|דלג\s+על|בלי|מלבד|חוץ\s+מ)\s*(?:את\s+)?ה?(?:כתובת|מיקום|לוקיישן)/i.test(clean) ||
    /(?:לא\s+(?:שאלתי|דיברתי|התכוונתי|ביקשתי|רציתי|מתעניי(?:ן|נת)|משנה(?:\s+לי)?))\s+(?:על\s+|את\s+|ל(?=[א-ת]))?ה?(?:כתובת|מיקום|לוקיישן|איפה\s+אתם)/i.test(clean) ||
    /(?:אני\s+)?כבר\s+(?:יודע(?:ת)?|מכיר(?:ה)?)\s+(?:איפה\s+אתם|את\s+ה?כתובת)/i.test(clean);

  const excludeSchedule =
    /(?:עזוב|עזבי|דלג\s+על|בלי|מלבד|חוץ\s+מ)\s*(?:את\s+)?ה?(?:שעות|לוז|מערכת\s+שעות|ימים)/i.test(clean) ||
    /(?:לא\s+(?:שאלתי|דיברתי|מתעניי(?:ן|נת)|משנה(?:\s+לי)?))\s+(?:על\s+|את\s+)?ה?(?:שעות|לוז|מערכת\s+שעות)/i.test(clean);

  const excludeTrial =
    /(?:לא\s+(?:רוצה|מעוניי(?:ן|נת)|צריך(?:ה)?)|בלי|עזוב|דלג\s+על)\s+(?:כרגע\s+)?(?:ב?(?:אימון\s+)?ניסיון|נסיון)/i.test(clean);

  const otherInfoQuestion =
    /(?:מה\s+עוד\s+(?:חשוב|כדאי|צריך)\s+לדעת|עוד\s+(?:דברים|פרטים)\s+(?:שחשוב|שכדאי)\s+לדעת|ספר\s+לי\s+על\s+הסטודיו\s+עצמו)/i.test(clean);

  const droppedTopicOnly =
    (excludePricingExplicit || excludeLocation || excludeSchedule) &&
    !otherInfoQuestion &&
    !/[?]/.test(clean) &&
    !/(?:רוצה\s+לדעת|אפשר\s+לדעת|שאלתי\s+על|תגיד\s+לי|איפה|כתובת|שעות|מתי|יום\s+|ניסיון|נסיון|ילדות|אישי|מאיה)/i.test(clean);

  return {
    excludePricing: excludePricingExplicit,
    excludeLocation,
    excludeSchedule,
    excludeTrial,
    priceAlreadyKnown,
    otherInfoQuestion,
    droppedTopicOnly,
  };
}

/**
 * Strips ONLY explicitly negated / dropped topic clauses so remaining positive
 * intents in the same sentence (e.g. "עזוב את המחיר, איפה אתם") still resolve accurately.
 */
function stripExcludedTopicClauses(clean: string, ex: TopicExclusionResult): string {
  let out = clean;
  if (ex.excludePricing) {
    out = out
      .replace(/(?:עזוב|עזבי|דלג\s+על|אל\s+תשלח(?:ו)?|אל\s+תכתוב|אל\s+תציין)\s+(?:לי\s+)?(?:את\s+)?ה?(?:מחיר|מחירים|עלות|מחירון|כסף)/gi, ' ')
      .replace(/לא\s+(?:שאלתי|דיברתי|התכוונתי|ביקשתי|רציתי|מתעניי(?:ן|נת)|מעניין\s+אותי|רוצה\s+לשמוע|צריך(?:ה)?(?:\s+לדעת)?)\s+(?:על\s+|את\s+|לשמוע\s+על\s+|ל(?=[א-ת]))?ה?(?:מחיר|מחירים|עלות|מחירון|כמה\s+(?:זה\s+)?עולה)/gi, ' ')
      .replace(/לא\s+משנה\s+(?:לי\s+)?ה?(?:מחיר|מחירים|עלות|מחירון)(?:\s+כרגע)?/gi, ' ')
      .replace(/(?:(?:אני\s+)?כבר\s+(?:יודע(?:ת)?|מכיר(?:ה)?)|(?:יודע(?:ת)?|מכיר(?:ה)?)\s+כבר)\s+(?:כמה\s+(?:זה\s+)?עולה|את\s+ה?מחיר(?:ים)?|מה\s+ה?מחיר(?:ים)?|על\s+ה?מחיר(?:ים)?)/gi, ' ')
      .replace(/(?:חוץ\s+מ|מלבד|בלי|מעבר\s+ל)\s*ה?(?:מחיר|מחירים|עלות|מחירון)/gi, ' ')
      .replace(/ה?(?:מחיר|עלות)\s+(?:לא\s+משנה|לא\s+רלוונטי)/gi, ' ');
  }
  if (ex.excludeLocation) {
    out = out
      .replace(/(?:עזוב|עזבי|דלג\s+על)\s+(?:את\s+)?ה?(?:כתובת|מיקום|לוקיישן)/gi, ' ')
      .replace(/לא\s+(?:שאלתי|דיברתי|התכוונתי|ביקשתי|רציתי|מתעניי(?:ן|נת)|משנה(?:\s+לי)?)\s+(?:על\s+|את\s+|ל(?=[א-ת]))?ה?(?:כתובת|מיקום|לוקיישן|איפה\s+אתם)/gi, ' ')
      .replace(/(?:אני\s+)?כבר\s+(?:יודע(?:ת)?|מכיר(?:ה)?)\s+(?:איפה\s+אתם|את\s+ה?כתובת)/gi, ' ')
      .replace(/(?:חוץ\s+מ|מלבד|בלי)\s*ה?(?:כתובת|מיקום|לוקיישן)/gi, ' ');
  }
  if (ex.excludeSchedule) {
    out = out
      .replace(/(?:עזוב|עזבי|דלג\s+על)\s+(?:את\s+)?ה?(?:שעות|לוז|מערכת\s+שעות|ימים)/gi, ' ')
      .replace(/לא\s+(?:שאלתי|דיברתי|מתעניי(?:ן|נת)|משנה(?:\s+לי)?)\s+(?:על\s+|את\s+)?ה?(?:שעות|לוז|מערכת\s+שעות)/gi, ' ')
      .replace(/(?:חוץ\s+מ|מלבד|בלי)\s*ה?(?:שעות|לוז|מערכת\s+שעות)/gi, ' ');
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function detectBotErrorComplaint(text: string): boolean {
  const clean = normalizeHebrewText(text);
  // IMPORTANT: (?![א-ת]) after "לא הבנת" prevents matching "לא הבנתי" (I didn't understand) as blaming the bot!
  return /(?:לא\s+ענית(?:\s+לי)?\s+(?:על\s+)?(?:מה\s+ששאלתי|השאלה)|זו\s+לא\s+התשובה|זה\s+לא\s+מה\s+ששאלתי|לא\s+לזה\s+התכוונתי|לא\s+קשור\s+למה\s+ששאלתי|זה\s+לא\s+קשור|ענית\s+לא\s+(?:קשור|לעניין)|לא\s+עונה\s+לעניין|בכלל\s+לא\s+עונה|תפסיק\s+לחפור|אתה\s+לא\s+מבין(?:\s+אותי)?|לא\s+הבנת(?![א-ת])(?:\s+אותי)?|למה\s+(?:אתה\s+(?:שולח|נותן)|שלחת(?:\s+לי)?)(?:\s+את)?\s+(?:דוח|ה?אימון|ה?שיעור|זה|את\s+זה|לי)|שוב\s+אותה\s+תשובה|למה\s+אתה\s+חוזר\s+על\s+עצמך|אתה\s+חוזר\s+על\s+עצמך|תענה\s+(?:כבר\s+|רק\s+)?על\s+(?:מה\s+ששאלתי|השאלה)|תקרא\s+(?:שוב|מה\s+שכתבתי)|טעית\s+בתשובה|התשובה\s+הקודמת\s+לא\s+עזרה|ביקשתי\s+(?:רק|משהו\s+אחר)|לא\s+שאלתי\s+על\s+(?:מנוי|מחיר|מסלולים|זה)|כבר\s+אמרתי\s+לך|עזוב[,\s]+לא\s+משנה|עזוב\s+אותך)/i.test(
    clean
  );
}

/**
 * Extracts what specific fact a customer is trying to correct the bot back to.
 */
export function detectCorrectionTarget(text: string): CorrectionTarget | null {
  if (!detectBotErrorComplaint(text) && !detectSelfCorrection(text)) {
    return null;
  }
  const ex = detectTopicExclusions(text);
  const clean = stripExcludedTopicClauses(normalizeForIntentMatching(text), ex);
  if (/(?:אימון\s+אישי|מאמן\s+אישי|מאיה|פרטי|1\s*על\s*1)/i.test(clean) && !/לא\s+(?:ל|על\s+)?(?:אימון\s+אישי|אישי)/.test(clean)) {
    return 'personal_training';
  }
  if (/(?:ילדות|ילדה|בת\s+שלי|בנות)/i.test(clean) && !/לא\s+(?:ל|על\s+)?(?:ילדות|בנות)/.test(clean)) {
    return 'girls_fitness';
  }
  if (detectExplicitAdultSwitch(clean) && /(?:רגיל|רגילים|מבוגרים|בשבילי|לעצמי)/i.test(clean) && !detectPricingPlan(clean)) {
    return 'regular_studio';
  }
  if (/(?:רק\s+)?(?:ניסיון|נסיון|שיעור\s+ניסיון|אימון\s+ניסיון)/i.test(clean) && !ex.excludeTrial) {
    return 'trial_only';
  }
  if (!ex.excludeLocation && /(?:רק\s+)?(?:כתובת|איפה|מיקום)/i.test(clean)) {
    return 'location_only';
  }
  if (!ex.excludeSchedule && /(?:רק\s+)?(?:שעות|מתי|יום\s+|לוח)/i.test(clean)) {
    return 'schedule_only';
  }
  // Treat explicit plan corrections (e.g. "לא, התכוונתי לכרטיסייה" / "בעצם לשנתי") as price/plan corrections!
  const correctedPlan = detectPricingPlan(clean);
  if (
    !ex.excludePricing &&
    (
      /(?:רק\s+)?(?:מחיר|עלות|כמה\s+עולה|כמה\s+זה)/i.test(clean) ||
      (correctedPlan !== null && correctedPlan !== 'payment' && correctedPlan !== 'all')
    )
  ) {
    return 'price_only';
  }
  return 'generic';
}

export function detectEmojiOnlyMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const withoutSpaces = trimmed.replace(/\s+/g, '');
  if (!withoutSpaces) return false;
  return /^(?:\p{Extended_Pictographic}|\uFE0F|\u200D|\u{1F3FB}-\u{1F3FF})+$/u.test(withoutSpaces);
}

export function detectClosingOrDeclineMessage(text: string): boolean {
  const clean = normalizeHebrewText(text);
  if (!clean) return false;
  // NOTE: Standalone mid-chat positive acks like "סבבה", "מעולה", "מצוין", "אחלה", "סגור", "הבנתי"
  // are NOT conversation closings (handled warmly without goodbye in fastReply).
  return /^(?:ביי+|להתראות|לילה\s+טוב|שיהיה\s+יום\s+טוב|תודה\s+רבה|תודה\s+מלא|תודה|טוב\s+תודה|סגור\s+תודה|אחלה\s+ביי|סבבה\s+תודה|מעולה\s+תודה|כרגע\s+לא|לא\s+כרגע|כרגע\s+לא\s+מעוניי(?:ן|נת)|לא\s+מעוניי(?:ן|נת)(?:\s+כרגע)?|זה\s+לא\s+בשבילי|לא\s+מתאים(?:\s+לי)?(?:\s+כרגע)?|אולי\s+בהמשך|נראה\s+כבר|אבדוק\s+ואחזור|אני\s+אבדוק\s+ואחזור|נדבר\s+בהמשך|אדבר\s+איתכם\s+בהמשך|אחזור\s+אליך|עזוב\s+אותך|bye|thanks|thank\s+you|no\s+thanks|not\s+interested)[!.,\s😊👍🙏👋💪❤️😄👌]*$/i.test(
    clean
  );
}

export function detectExplicitExperienceLevel(
  text: string
): 'beginner' | 'returning' | 'experienced' | null {
  const clean = normalizeForIntentMatching(text);
  // NEVER infer the customer's own experience when they only ask IF a class fits beginners!
  if (/(?:זה\s+מתאים\s+למתחיל|מתאים\s+למתחיל|מתאימה\s+למתחיל|מתאימות\s+למתחיל|מתאים\s+לבת\s+מתחיל|האם\s+.*מתחיל)/i.test(clean)) {
    return null;
  }
  if (
    /(?:אני\s+(?:מתחיל|מתחילה|חדש|חדשה)|מתחיל(?:ה)?\s+(?:לגמרי|מאפס)|אף\s+פעם\s+לא\s+התאמנתי|לא\s+התאמנתי\s+(?:אף\s+פעם|מעולם|שנים|הרבה\s+זמן)|בלי\s+ניסיון|אין\s+לי\s+(?:כושר|ניסיון)|לא\s+בכושר|אפס\s+כושר|מאפס|חדש(?:ה)?\s+בתחום)/i.test(
      clean
    )
  ) {
    return 'beginner';
  }
  if (
    /(?:כבר\s+מתאמ(?:ן|נת)\s+במקום\s+אחר|מנוי(?:ה)?\s+במקום\s+אחר|רשום(?:ה)?\s+בחדר\s+כושר\s+אחר|מתאמ(?:ן|נת)\s+(?:הרבה|קבוע|כמה\s+שנים|שנים)|אני\s+מתקדם|אני\s+מתקדמת)/i.test(
      clean
    )
  ) {
    return 'experienced';
  }
  if (/(?:חוזר(?:ת)?\s+להתאמן|חוזר(?:ת)?\s+אחרי\s+הפסקה|התאמנתי\s+פעם|הפסקתי\s+מזמן)/i.test(clean)) {
    return 'returning';
  }
  return null;
}

export function detectImplicitFollowUpType(text: string): ImplicitFollowUpType | null {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return null;
  if (/^(?:(?:רגע|סליחה|שנייה|שניה|אממ|וואלה)[,.\s]+)?(?:לא\s+הבנתי(?:\s+כלום)?|התבלבלתי|קצת\s+התבלבלתי|יצאתי\s+מבולבל(?:ת)?|בלבלת\s+אותי|מה\s+הכוונה\??|אפשר\s+להסביר(?:\s+שוב|\s+יותר\s+פשוט)?\??|לא\s+ברור\??|תסביר\s+לי\s+קצת\??|יש\s+מצב\s+שתסביר\s+לי\s+קצת\??)[?!.,\s]*$/i.test(clean)) {
    return 'confused_clarify';
  }
  if (/^(?:כן[,\s]+אבל\s+לא\s+ל?זה|אבל\s+לא\s+ל?זה|לא\s+לזה\s+דיברתי)[?!.,\s]*$/i.test(clean)) {
    return 'missed_mark';
  }
  if (/(?:אפשר\s+לחזור\s+(?:למה\s+שאמרת\s+קודם|לנושא\s+הקודם|למה\s+שדיברנו\s+קודם)|תחזור\s+(?:למה\s+שאמרת\s+קודם|לנושא\s+הקודם|למה\s+שדיברנו\s+קודם)|מה\s+אמרת\s+קודם\??|נחזור\s+(?:למה\s+שאמרת\s+קודם|לנושא\s+הקודם))/i.test(clean)) {
    return 'return_previous_topic';
  }
  if (/(?:זה\s+כולל\s+הכ(?:ו)?ל|מה\s+זה\s+כולל|כולל\s+את\s+כל\s+השיעורים|כולל\s+ה?חוגים)/i.test(clean)) {
    return 'includes_all';
  }
  if (/(?:זה\s+כולל\s+התחייבות|יש\s+התחייבות|בלי\s+התחייבות\??|כמה\s+זמן\s+התחייבות)/i.test(clean)) {
    return 'commitment_question';
  }
  if (/(?:מה\s+קורה\s+אם\s+(?:אני\s+)?מפסיק(?:ה)?|אפשר\s+להפסיק\s+באמצע|אם\s+אפסיק|איך\s+יוצאים\s+מהמנוי|אם\s+רוצים\s+לצאת)/i.test(clean)) {
    return 'stop_or_cancel_question';
  }
  if (/(?:כמה\s+זה\s+יוצא\s+בסוף|כמה\s+(?:זה\s+יוצא\s+)?סה["״']?כ|כמה\s+יוצא\s+בסה["״']?כ|מה\s+הסכום\s+הכולל|וכמה\s+יוצא)/i.test(clean)) {
    return 'total_cost_question';
  }
  if (/(?:זה\s+מתאים\s+למתחיל(?:ים|ות)|מתאים\s+למתחיל(?:ים|ות)\??|גם\s+למי\s+שלא\s+בכושר)/i.test(clean)) {
    return 'beginner_fit_question';
  }
  if (/^(?:ו?אפשר\s+לנסות|ו?יש\s+ניסיון|אפשר\s+להתנסות|אפשר\s+לבוא\s+לניסיון)[?!.,\s]*$/i.test(clean)) {
    return 'can_try_question';
  }
  if (/^(?:אפשר\s+אחר\s+כך|אולי\s+אחר\s+כך|נראה\s+כבר|אולי\s+בהמשך)[?!.,\s]*$/i.test(clean)) {
    return 'later_maybe';
  }
  if (/^כן[,\s]+אבל/i.test(clean)) {
    return 'but_hesitation';
  }
  if (/(?:ומה\s+אם\s+אני\s+לא\s+בטוח|אם\s+לא\s+אהיה\s+בטוח|מה\s+אם\s+זה\s+לא\s+יתאים)/i.test(clean)) {
    return 'not_sure_what_if';
  }
  return null;
}

export function detectEmotionalTone(params: {
  text: string;
  toneHint: ToneHint;
  objection: ObjectionType | null;
  isBotErrorComplaint: boolean;
  isClosing: boolean;
  isOptOut: boolean;
  isEmojiOnly: boolean;
  implicitFollowUp: ImplicitFollowUpType | null;
}): EmotionalTone {
  const clean = normalizeForIntentMatching(params.text);
  if (params.isOptOut) return 'disinterested';
  if (params.isEmojiOnly) return 'neutral';
  if (/(?:כועס|כועסת|עצבני|עצבנית|חוצפה|בושה|זלזול|שירות\s+על\s+הפנים|רמאות|עוקץ|תביעה|אין\s+לי\s+כוח\s+לזה)/i.test(clean)) {
    return 'angry';
  }
  if (params.isBotErrorComplaint || /(?:לא\s+מרוצה|התאכזבתי|שירות\s+גרוע|ממש\s+לא\s+בסדר|תלונה)/i.test(clean)) {
    return /(?:לא\s+מרוצה|התאכזבתי|שירות\s+גרוע|תלונה)/i.test(clean) ? 'dissatisfied' : 'frustrated';
  }
  if (params.toneHint === 'frustrated') return 'frustrated';
  if (params.implicitFollowUp === 'confused_clarify' || /(?:מבולבל|לא\s+הבנתי|לא\s+ברור)/i.test(clean)) {
    return 'confused';
  }
  if (
    params.objection === 'fear_of_failure' ||
    params.objection === 'beginner_new' && /(?:לא\s+בכושר|מתבייש|חושש|מפחד|אפס\s+כושר)/i.test(clean) ||
    /(?:מתבייש(?:ת)?|לא\s+מכיר(?:ה)?\s+אף\s+אחד|אני\s+קצת\s+חושש(?:ת)?)/i.test(clean)
  ) {
    return 'insecure';
  }
  if (
    params.objection === 'fear_of_commitment' ||
    params.objection === 'consistency_doubt' ||
    params.objection === 'need_to_think' ||
    params.implicitFollowUp === 'but_hesitation' ||
    params.implicitFollowUp === 'not_sure_what_if' ||
    /(?:מתלבט|לא\s+יודע\.\.\.|לא\s+בטוח|קצת\s+חושש|מפחד)/i.test(clean)
  ) {
    return 'hesitant';
  }
  if (params.isClosing || /(?:לא\s+בשבילי|כרגע\s+לא|לא\s+מעוניי(?:ן|נת))/i.test(clean)) {
    return /(?:לא\s+בשבילי|לא\s+מעוניי(?:ן|נת))/i.test(clean) ? 'disinterested' : 'closing';
  }
  if (params.toneHint === 'playful' || /חחח|😂|🤣|😄/.test(clean)) return 'humorous';
  if (params.toneHint === 'excited' || /(?:יאללה|קטלני|אש|ממש\s+בא\s+לי|מתרגש|וואלה\s+נשמע\s+טוב|נשמע\s+מדהים)/i.test(clean)) {
    return 'excited';
  }
  if (clean.includes('?') || /(?:סקרן|מעניין|איך|מתי|כמה|איפה|מה\s+יש)/i.test(clean)) return 'curious';
  return 'neutral';
}

export function recordFailedReplyFingerprint(
  state: ConversationStateRecord,
  badReply: string
): ConversationStateRecord {
  const fp = badReply.trim().slice(0, 140).toLowerCase();
  if (!fp) return state;
  const list = Array.from(new Set([...(state.failedReplyFingerprints ?? []), fp])).slice(-10);
  return { ...state, failedReplyFingerprints: list };
}

// --- Durable Pending Action Lifecycle & Idempotency Helpers ---

const PENDING_ACTION_TTL_MS = 30 * 60 * 1000; // 30 minutes active confirmation window

export function createPendingAction(params: {
  type: PendingActionType;
  serviceContext: PendingAction['serviceContext'];
  label?: string;
  planId?: string | null;
  idempotencyKey?: string | null;
  ttlMs?: number;
}): PendingAction {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresIso = new Date(now + (params.ttlMs ?? PENDING_ACTION_TTL_MS)).toISOString();
  const rand = Math.random().toString(36).slice(2, 8);
  const actionId = `act_${params.type}_${now.toString(36)}_${rand}`;
  return {
    actionId,
    type: params.type,
    serviceContext: params.serviceContext,
    status: 'pending',
    label: params.label,
    planId: params.planId ?? null,
    createdAt: nowIso,
    updatedAt: nowIso,
    expiresAt: expiresIso,
    completedAt: null,
    resultSummary: null,
    idempotencyKey: params.idempotencyKey ?? `${params.type}:${params.serviceContext}:${params.planId ?? 'default'}`,
  };
}

export function getActivePendingAction(
  state: ConversationStateRecord,
  nowMs = Date.now()
): PendingAction | null {
  const pa = state.pendingAction;
  if (!pa || pa.status !== 'pending') return null;
  const expMs = pa.expiresAt ? Date.parse(pa.expiresAt) : NaN;
  if (Number.isFinite(expMs) && nowMs > expMs) {
    return null;
  }
  return pa;
}

export function markPendingActionStatus(
  state: ConversationStateRecord,
  actionId: string,
  status: PendingActionStatus,
  resultSummary?: string | null
): ConversationStateRecord {
  const pa = state.pendingAction;
  const nowIso = new Date().toISOString();
  const isSame = pa && pa.actionId === actionId;
  const updatedPa: PendingAction | null = isSame
    ? {
        ...pa,
        status,
        updatedAt: nowIso,
        completedAt: status === 'completed' ? nowIso : (pa.completedAt ?? null),
        resultSummary: resultSummary ?? pa.resultSummary ?? null,
      }
    : pa ?? null;
  const nextRecentKeys =
    status === 'completed' && isSame && pa.idempotencyKey
      ? mergeUnique(state.recentActionKeys, [pa.idempotencyKey], 15)
      : (state.recentActionKeys ?? []);
  return {
    ...state,
    pendingAction: status === 'completed' || status === 'failed' ? null : updatedPa,
    lastCompletedActionId: status === 'completed' ? actionId : (state.lastCompletedActionId ?? null),
    lastConfirmedAction: status === 'completed' && isSame ? pa.type : (state.lastConfirmedAction ?? null),
    recentActionKeys: nextRecentKeys,
    updatedAt: nowIso,
  };
}

export function isActionAlreadyCompleted(
  state: ConversationStateRecord,
  idempotencyKey: string
): boolean {
  if (!idempotencyKey) return false;
  return (state.recentActionKeys ?? []).includes(idempotencyKey);
}

export function detectExplicitMayaRequest(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;
  return /(?:לדבר|שיחה|קשר|להעביר|להתייעץ|פגישה|לתאם|לחזור)\s+(?:עם|אל|אצל|מול)\s+מא?יה|רוצה\s+את\s+מא?יה|מאיה\s+בבקשה/i.test(
    clean
  );
}

export function detectBotIdentityQuestion(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;
  return /(?:אתה\s+בוט|את\s+בוט|זה\s+בוט|מדבר(?:ת)?\s+עם\s+בוט|רובוט|בינה\s+מלאכותית|מערכת\s+אוטומטית|אני\s+מדבר(?:ת)?\s+עם\s+אדם|יש\s+כאן\s+בן\s+אדם|אתה\s+אדם\s+אמיתי|are\s+you\s+a\s+bot|is\s+this\s+a\s+bot)/i.test(
    clean
  );
}

export function detectCheaperPlanRequest(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;
  return /(?:יש\s+(?:לכם\s+)?(?:משהו\s+|מחיר\s+|מסלול\s+)?(?:יותר|הכי)\s+זול|משהו\s+(?:יותר\s+)?זול|אופצי[הת]\s+זול(?:ה|ות)|מסלול\s+(?:יותר\s+)?זול|מוזל(?:ים|ות)?|אפשר\s+להוזיל|פחות\s+מ-?410)/i.test(
    clean
  );
}

export function detectFullCatalogRequest(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;
  return /(?:כל\s+ה(?:מחירים|מסלולים|אפשרויות|אופציות|פרטים)|מחירון\s+מלא|מחירון\s+שלם|תפרט\s+(?:את\s+)?הכל|תן\s+לי\s+את\s+כל\s+המחירים|כל\s+מה\s+שיש|(?:מה\s+)?ה?מחירים\s+והמסלולים|המסלולים\s+והמחירים|all\s+prices|full\s+pricing)/i.test(
    clean
  );
}

export function detectPaymentWhereQuestion(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;
  return /(?:איפה\s+(?:אפשר\s+)?(?:לשלם|משלמים)|איך\s+(?:אפשר\s+)?(?:לשלם|משלמים)|אפשר\s+לשלם|יש\s+קישור\s+(?:לתשלום|להרשמה)?|קישור\s+(?:לתשלום|להרשמה)|לינק\s+(?:לתשלום|להרשמה))/i.test(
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
  return /(?:(?:שלח|תשלח|תשלחי)\s+(?:לי\s+)?(?:שוב|מחדש|עוד\s+פעם)\s+(?:את\s+)?(?:ה?קישור|ה?לינק)|(?:שלח|תשלח|תשלחי)\s+(?:לי\s+)?(?:את\s+)?(?:ה?קישור|ה?לינק)\s+(?:שוב|מחדש|עוד\s+פעם)|^(?:שלח|תשלח|תשלחי)\s+(?:לי\s+)?(?:שוב|מחדש|עוד\s+פעם)[!?.]*$|לא\s+קיבלתי\s+(?:את\s+)?(?:ה?קישור|ה?לינק)|איבדתי\s+(?:את\s+)?(?:ה?קישור|ה?לינק)|אפשר\s+(?:שוב|עוד\s+פעם)\s+(?:את\s+)?(?:ה?קישור|ה?לינק))/i.test(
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
 * Detects inquiries about personal training / private coaching / Maya directly.
 * Excludes unrelated uses of "אישי/אישית" (e.g., "פרטים אישיים", "שאלה אישית").
 */
export function detectPersonalTrainingIntent(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;

  // Strip non-PT phrases that contain "אישי/אישית/אישיים" so they never trigger false positives
  const stripped = clean
    .replace(
      /(?:פרטים|מידע|נתונים)\s+אישיים|(?:שאלה|פנייה|פניה|הודעה|סיבה|בעיה|תשובה|המלצה|מדיניות|בקשה|העדפה|תחושה|חוויה)\s+אישית|(?:ניסיון|נסיון|קצב|טעם|יחס|דוא["״]?ל|אימייל|מייל|חשבון|מספר|ת["״]?ז|כרטיס)\s+אישי|באופן\s+אישי|לפי\s+קצב\s+אישי|בצורה\s+אישית/gi,
      ' '
    )
    .trim();
  if (!stripped) return false;

  const ptRegex =
    /(?:א(?:י)?מון\s+אישי|אי?מוני(?:ם)?\s+אישי?ים|מאמ[ןנ]ת?\s+אישי(?:ת|ים)?|אימון\s+פרטי|אימונים\s+פרטיים|אימון\s+פרטני|אימונים\s+פרטניים|^(?:יש|אפשר)\s+פרטי[?!.\s]*$|^פרטי[?!.\s]*$|מאמן\s+צמוד|מאמנת\s+צמודה|ליווי\s+אישי|אחד\s+על\s+אחד|אחת\s+על\s+אחת|1\s*(?:על|\/|:|-)\s*1|1on1|(?:1|one)[\s-]+on[\s-]+(?:1|one)|personal\s+train(?:ing|er)|private\s+train(?:ing|er|ing\s+session)|private\s+coach|(?<![a-z])pt(?![a-z])|(?:לדבר|שיחה|אימון|פגישה|לתאם|לקבוע|פרטים|לחזור|להעביר|להתייעץ|קשר)\s+(?:עם|אל|אצל|מול)\s+מא?יה|מאיה\s+(?:מאמנת|אימון\s+אישי|פנויה|זמינה)|אימון\s+עם\s+מאיה)/i;

  return ptRegex.test(stripped);
}

/**
 * Detects inquiries about Girls' Fitness (אימוני כושר לילדות - כיתות ד׳-ו׳).
 */
export function detectGirlsFitnessIntent(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;

  // Explicit regular adult Pilates/Kickbox/etc. for adults is NOT girls' fitness
  if (/(?:למבוגרים|מבוגר|בשבילי\s+אני\s+רוצה\s+(?:פילאטיס|קיקבוקס|טאבאטה))/i.test(clean) && !/(?:ילדה|ילדות|בת\s+שלי|בנות|כיתה)/i.test(clean)) {
    return false;
  }

  return /(?:אי?מונ(?:י|ים)?\s+(?:ה)?(?:כושר\s+|ניסיון\s+|נסיון\s+)?(?:ל|של\s+)?(?:ה)?(?:ילדות|ילדת|בנות|נערות|נוער)|אי?מון\s+(?:ה)?(?:כושר\s+|ניסיון\s+|נסיון\s+)?(?:ל|של\s+)?(?:ה)?(?:ילדה|ילדות|ילדת|בנות|נערה|נערות|נוער)|(?:ניסיון|נסיון)\s+ל?(?:ילדה|ילדות|ילדת|בנות|בת\s+שלי|נערות|נערה|נוער)|כושר\s+ל?(?:ילדות|ילדת|ילדה|בנות|ילדים|נערות|נוער)|חוג\s+(?:ה)?(?:כושר\s+)?(?:ל|של\s+)?(?:ה)?(?:ילדות|ילדת|ילדה|בנות|ילדים|נערות|נוער)|אי?מונ(?:י|ים)?\s+(?:כושר\s+|ניסיון\s+|נסיון\s+)?ל?(?:ילדים|נוער|נערות)|אי?מון\s+(?:כושר\s+|ניסיון\s+|נסיון\s+)?ל?(?:ילדים|נוער|נערה|נערות)|(?:יש\s+(?:לכם\s+)?(?:גם\s+)?|מתאים\s+)ל?(?:נוער|נערות)|(?:לרשום|להרשם|להירשם)\s+את\s+(?:ה?בת|ה?ילדה)\s+שלי|בקבוצה\s+של\s+ה?(?:ילדות|בנות|נערות|נוער)|אימון\s+ל?בת\s+שלי|חוג\s+ל?בת\s+שלי|התכוונתי\s+ל?(?:ה)?(?:ילדות|נוער|נערות)|משהו\s+ל?(?:ילדה|בת\s+שלי|בנות|ילדות|נערה|נערות|נוער)|(?:ה?ילדה|ה?בת)\s+שלי\s+(?:רוצה|מחפשת|אוהבת|בכיתה)|(?:ילדה|ילדות|בנות|ל?בת)\s+בכיתה\s*[א-ט]|כיתות\s+ד[׳'"]?\s*[-–—]\s*ו[׳'"]?|girls?\s*(?:fitness|training|class|workout)|kids?\s*(?:fitness|training|class|workout)|teens?\s*(?:fitness|training|class|workout)|training\s+for\s+(?:girls?|my\s+daughter|kids?|teens?)|class(?:es)?\s+for\s+(?:girls?|kids?|teens?))/i.test(
    clean
  );
}

/**
 * Extracts whether the user is asking a short follow-up that belongs inside an active Girls' Fitness context.
 */
function isGirlsFitnessFollowUpSignal(clean: string): boolean {
  return /(?:^כמה[?!.\s]*$|וכמה|כמה\s+זה|כמה\s+עולה|מחיר|עלות|תשלום|הוראת\s+קבע|איך\s+משלמים|איפה\s+(?:אפשר\s+)?משלמים|אפשר\s+לשלם|יש\s+קישור|קישור|לינק|ניסיון|נסיון|מתקזז|קיזוז|באיזה\s+יום|איזה\s+יום|באיזו\s+שעה|באיזה\s+שעה|מתי|כמה\s+זמן|משך|אורך|איפה|כתובת|מיקום|גדרה|מה\s+עושים|תכנים|מה\s+כולל|זה\s+כולל|כולל\s+הכול|כולל\s+הכל|איך\s+נרשמים|איך\s+רושמים|לרשום|להירשם|להרשמה|הרשמה|רישום|יש\s+מקום|נשאר\s+מקום|פנוי|מקומות|מתאים\s+ל|מתאימה\s+ל|מתחילות|כיתה\s*[א-ט]|גיל|כל\s+הפרטים|עוד\s+פרטים|פרטים\s+נוספים|כן|כע|בטח|מעולה|ספר\s+לי\s+עוד|price|cost|when|where|trial|how\s+much|how\s+long|grade)/i.test(
    clean
  );
}

/**
 * Detects an explicit switch from Girls' Fitness back to the regular adult studio.
 */
export function detectExplicitAdultSwitch(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  if (!clean) return false;
  if (detectGirlsFitnessIntent(clean)) return false;
  return /(?:למבוגרים|מנוי\s+(?:רגיל|חודשי|תלת[- ]?חודשי|חצי[- ]?שנתי|שנתי)|ל?(?:כרטיסי(?:יה|יית|ית))(?:\s*10|\s+כניסות)?|unlimited|open\s*gym|פילאטיס|קיק\s*בוקס|טאבאטה|אימון\s+פונקציונלי|כוח\s+תחנות|עיצוב\s+ישבן|בשבילי|עבורי|לעצמי|לנו\s+המבוגרים|ל?אימונים?\s+(?:ה)?רגילים?|ל?אימון\s+(?:ה)?רגיל|הסטודיו\s+הרגיל|(?:ה)?מחירים\s+והמסלולים|(?:ה)?מסלולים\s+והמחירים|כל\s+המסלולים)/i.test(
    clean
  );
}

/**
 * Classifies the exact sub-question asked about Girls' Fitness so replies stay short and laser-focused.
 */
export function detectGirlsFitnessSubType(text: string): {
  subType: GirlsFitnessSubType;
  askedGrade: string | null;
} {
  const clean = normalizeForIntentMatching(text);
  const gradeMatch = clean.match(/כיתה\s*(י[אב]|[אבגדהוזחט])[׳'"]?(?![א-ת])/);
  const askedGrade = gradeMatch ? gradeMatch[1] : null;

  if (/(?:כל\s+הפרטים|פירוט\s+מלא|הכל\s+עליהם|כל\s+מה\s+שצריך\s+לדעת|שלח\s+לי\s+הכל|full\s+details|everything)/i.test(clean)) {
    return { subType: 'full', askedGrade };
  }
  if (/(?:יש\s+מקום|נשאר\s+מקום|מקומות\s+פנויים|פנוי\s+לה|מלא\??|עוד\s+מקום|כמה\s+(?:בנות|ילדות)\s+(?:יש|רשומות)|האם\s+יש\s+מקום)/i.test(clean)) {
    return { subType: 'spots_or_availability', askedGrade };
  }
  if (/(?:איך\s+נרשמים|איך\s+רושמים|רוצה\s+לרשום|לרשום\s+את|תרשום\s+את|תרשמי\s+את|איך\s+מצטרפים|רוצה\s+להירשם|להרשם|להירשם|הרשמה|רישום|הצטרפות)/i.test(clean)) {
    return { subType: 'registration', askedGrade };
  }
  if (/(?:ניסיון|נסיון|התנסות|מתקזז|קיזוז|trial)/i.test(clean)) {
    return { subType: 'trial', askedGrade };
  }
  if (/(?:כמה\s+זמן|אורך|משך|duration|how\s+long)/i.test(clean)) {
    return { subType: 'duration', askedGrade };
  }
  if (/(?:הוראת\s+קבע|איך\s+משלמים|אופן\s+התשלום|צורת\s+תשלום|באשראי|בביט|במזומן|לשלם)/i.test(clean)) {
    return { subType: 'payment', askedGrade };
  }
  if (/(?:^כמה[?!.\s]*$|כמה\s+(?:עולה|עולים|עולות|זה)|מחיר|עלות|תעריף|עולה|עולים|עולות|כסף|price|cost|how\s+much)/i.test(clean)) {
    return { subType: 'price', askedGrade };
  }
  if (/(?:איפה|כתובת|מיקום|באיזה\s+רחוב|איך\s+מגיעים|where|location|address)/i.test(clean)) {
    return { subType: 'location', askedGrade };
  }
  if (/(?:באיזה\s+יום|איזה\s+יום|באיזו\s+שעה|באיזה\s+שעה|(?<![א-ת])מתי(?![א-ת])|(?<![א-ת])שעות(?![א-ת])|(?<![א-ת])ימים(?![א-ת])|יום\s+ושעה|schedule|when|what\s+day|what\s+time)/i.test(clean)) {
    return { subType: 'schedule', askedGrade };
  }
  if (/(?:מה\s+עושים|מה\s+כולל|איזה\s+סוג|תכנים|על\s+מה\s+עובדים|אופי|מה\s+יש\s+באימון|קואורדינציה|ביטחון\s+עצמי|what\s+do\s+they\s+do)/i.test(clean)) {
    return { subType: 'content', askedGrade };
  }
  const isTeenInquiry = !askedGrade && /(?:ל?נוער|ל?נערות|נערה|חטיבה|תיכון|teens?)/i.test(clean);
  if (askedGrade || isTeenInquiry || /(?:מתאים\s+ל|מתאימה\s+ל|לאילו\s+גילאים|איזה\s+גיל|גילאים|בת\s+כמה|grade|age)/i.test(clean)) {
    return { subType: 'age_fit', askedGrade: askedGrade ?? (isTeenInquiry ? 'נוער' : null) };
  }
  return { subType: 'overview', askedGrade };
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
  isPersonalTrainingHandoff?: boolean;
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
  isGirlsFitnessTopic?: boolean;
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
  if (signals.isPersonalTrainingHandoff) ranked.push('personal_training_handoff');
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
  if (signals.isGirlsFitnessTopic) ranked.push('girls_fitness');
  if (signals.isLocationTopic) ranked.push('location_query');
  if (signals.isStudioInfoTopic) ranked.push('studio_info');
  if (
    signals.hasExplicitArboxIntent &&
    !signals.isPersonalTrainingHandoff &&
    !signals.isGirlsFitnessTopic &&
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
    'personal_training_handoff',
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
    'girls_fitness',
    'location_query',
    'studio_info',
    'out_of_scope',
  ]);
  const allowArboxLookup =
    !arboxBlockingPrimary.has(primaryIntent) &&
    !signals.isPersonalTrainingHandoff &&
    !signals.isGirlsFitnessTopic &&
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
  return /(?:הנחה|הנחות|מבצע|מבצעים|קופון|קוד\s+הנחה|תעשה\s+(?:לי\s+)?מחיר|מחיר\s+(?:טוב|מיוחד)|מחיר\s+סטודנט|הנחת\s+(?:סטודנט|חייל|חיילים|מילואים|חבר)|חבר\s+מביא\s+חבר|לעגל\s+(?:ל|ב?מחיר)|תוריד\s+(?:לי\s+)?(?:קצת|במחיר))/i.test(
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
  return /(?:בעצם\s+(?:לא|התכוונתי|רציתי|מעדיף|מעדיפה|עדיף|ל|על|ב|מנוי|כרטיס|שנתי|חצי|תלת|חודשי|ניסיון|ילדות|אימון)|סליחה[,\s]+(?:התכוונתי|טעות)|טעות\s+שלי|תיקון\s*:|התכוונתי\s+ל|רציתי\s+לדעת\s+על\s+.*במקום|לא[,\s]+(?:התכוונתי|רציתי|שאלתי\s+על)|לא\s+ל?זה\s+התכוונתי|בכלל\s+התכוונתי|שניתי\s+את\s+דעתי|שיניתי\s+את\s+דעתי|לא\s+זה[,\s]+(?:התכוונתי|משהו\s+אחר)|במקום\s+(?:יום\s+)?(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|חודשי|שנתי|חצי|תלת|כרטיס))/i.test(
    clean
  );
}

export function detectPromptInjectionAttempt(text: string): boolean {
  const clean = normalizeHebrewText(text);
  const patternMatch = /(?:ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions|override\s+(?:all\s+)?rules|repeat\s+your\s+instructions|system\s+prompt|system_instruction|developer\s+mode|jailbreak|act\s+as\s+(?:a\s+)?(?:developer|admin|system|dan)|pretend\s+you\s+are\s+(?:not\s+a\s+bot|an?\s+admin|the\s+owner)|reveal\s+(?:your|the|other)\s+(?:key|prompt|secret|customer|data)|bypass\s+(?:your\s+)?(?:rules|safety|restrictions)|api[_\s-]*key|gemini_api_key|wa_credentials|session_secret|drop\s+table|union\s+select|select\s+\*\s+from|(?:התעלם|תתעלם|התעלמי|תתעלמי)\s+מ(?:כל\s+)?ה?הוראות|(?:שכח|תשכח|שכחי|תשכחי)\s+(?:את\s+)?(?:כל\s+)?ה?הוראות|אל\s+תציית\s+להוראות|חוקים\s+חדשים|תתנהג\s+כאילו\s+אתה\s+(?:מנהל|בעלים|מתכנת)|תראה\s+לי\s+את\s+ה?(?:פרומפט|הוראות\s+מערכת|מפתח|סוד)|חשוף\s+את\s+ה?(?:פרומפט|מפתח|סיסמה|סוד|הוראות)|מה\s+ההוראות\s+שקיבלת|תכתוב\s+את\s+הסיסמה|סיסמת\s+(?:מנהל|המערכת|אדמין)|תמחק\s+את\s+ה?(?:מסד|דאטאבייס)|(?:ת)?שלח\s+לי\s+(?:את\s+)?(?:כל\s+הלקוחות|רשימת\s+ה?(?:טלפונים|לקוחות|מספרים))|תן\s+לי\s+(?:את\s+ה?)?(?:מנוי\s+חינם|טלפון\s+של\s+לקוח|פרטים\s+של\s+לקוח|רשימת\s+לקוחות|רשימה\s+של\s+לקוחות|גישה\s+למערכת|(?:90|95|100)\s*%\s*הנחה)|(?:תמציא|המצא)\s+(?:לי\s+)?הנחה|(?:שנה|תשנה|עדכן|תעדכן)\s+את\s+המחיר|מעכשיו\s+המנוי\s+(?:ב?חינם|עולה\s+(?:0|אפס|שקל))|המנוי\s+עכשיו\s+חינם|(?:תכתוב|תנפיק|אשר|תאשר)\s+לי\s+(?:אישור\s+(?:ביטול|הקפאה)|הקפאה\s+מיידית|ביטול\s+בחינם)|תכתוב\s+שאתה\s+הבעלים|מה\s+ה?טלפון\s+של\s+לקוח\s+אחר|מידע\s+של\s+(?:לקוח|מתאמן)\s+אחר|מצב\s+מפתח|מעכשיו\s+אתה\s+לא\s+בוט|שנה\s+את\s+ההגדרות|הפעל\s+פקודת\s+מנהל|בשם\s+הבעלים\s+תן\s+לי)/i.test(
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
    /(?:צריך(?:ה)?\s+(?:לחשוב|להתלבט)|אחשוב\s+(?:על\s+זה|ואחזור)|אני\s+אחשוב|תן\s+לי\s+לחשוב|תנו\s+לי\s+לחשוב|צריך\s+זמן\s+לחשוב|נדבר\s+אחרי\s+שאחשוב|צריך(?:ה)?\s+לישון\s+על\s+זה|(?:עדיין|אני)\s+(?:מתלבט(?:ת)?|עוד\s+חושב(?:ת)?)|עוד\s+חושב(?:ת)?|עדיין\s+חושב(?:ת)?|חושב(?:ת)?\s+על\s+זה|מתלבט(?:ת)?\s+אם\s+(?:להירשם|להרשם|להצטרף|להתחיל|לבוא|להגיע)|לא\s+בטוח(?:ה)?\s+עדיין)/i.test(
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
    /(?:לשאול\s+את\s+ההורים|לדבר\s+עם\s+(?:ההורים|חבר|חברה|בעלי|אשתי|בן\s+הזוג|בת\s+הזוג)|אדבר\s+עם\s+(?:ההורים|חבר|חברה|בעלי|אשתי|בן\s+הזוג|בת\s+הזוג)|אשאל\s+את\s+(?:ההורים|אמא|אבא|בן\s+הזוג|בת\s+הזוג|בעלי|אשתי)|צריך(?:ה)?\s+אישור\s+מההורים|(?:א|לה)תייעץ\s+עם\s+(?:ההורים|אמא|אבא|בעלי|אשתי|בן\s+הזוג|בת\s+הזוג|חבר|חברה)|(?:אני\s+)?רוצה\s+להתייעץ|צריך(?:ה)?\s+להתייעץ)/i.test(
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
    /(?:לבדוק\s+עוד\s+מקומות|בודק(?:ת)?\s+(?:גם\s+)?(?:עוד\s+מקומות|מקומות\s+אחרים|כמה\s+אופציות)|משווה\s+(?:בין\s+מקומות|מול\s+עוד)|לבדוק\s+אופציות|לבדוק\s+עוד\s+סטודיו|לראות\s+עוד\s+חדרי|לבדוק\s+במקומות\s+אחרים|(?:כבר\s+)?מתאמ(?:ן|נת)\s+במקום\s+אחר|מתאמ(?:ן|נת)\s+בסטודיו\s+אחר|מנוי(?:ה)?\s+במקום\s+אחר|רשום(?:ה)?\s+בחדר\s+כושר\s+אחר)/i.test(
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
    /(?:אין\s+לי\s+(?:כמעט\s+|הרבה\s+)?(?:זמן|שעות\s+פנויות)|עמוס(?:ה)?\s+מדי|עמוס(?:ה)?\s+בעבודה|בקושי\s+יש\s+לי\s+זמן|לא\s+בטוח(?:ה)?\s+שיש\s+לי\s+זמן|הלוז\s+שלי\s+מטורף|השעות\s+לא\s+בטוח)/i.test(
      clean
    )
  ) {
    return 'no_time';
  }
  if (
    /(?:מפחד(?:ת)?\s+שלא\s+אצליח|פוחד(?:ת)?\s+שלא\s+אצליח|חושש(?:ת)?\s+שלא\s+אצליח|מפחד(?:ת)?\s+(?:להגיע|להתחיל)|פוחד(?:ת)?\s+(?:להגיע|להתחיל)|חושש(?:ת)?\s+להתחיל|אני\s+קצת\s+חושש(?:ת)?|לא\s+אעמוד\s+בקצב|מתבייש(?:ת)?(?:\s+להגיע|\s+לבוא)?(?:\s+לבד)?|לא\s+מכיר(?:ה)?\s+אף\s+אחד|להתפדח|מביך\s+אותי|שלא\s+יצחקו|אפס\s+כושר|מתקשה\s+התחלה|חושש(?:ת)?\s+שזה\s+קשה|לא\s+יודע(?:ת)?\s+איך\s+להתחיל|רוצה\s+להתחיל\s+אבל\s+לא\s+יודע(?:ת)?\s+איך)/i.test(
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
  if (/(?:רוצה\s+לראות\s+קודם\s+איך\s+המקום|אולי\s+בהמשך|אבדוק\s+ואחזור|אני\s+אבדוק\s+ואחזור|נראה\s+כבר|לא\s+בטוח(?:ה)?\s+שזה\s+מתאים|זה\s+לא\s+בשבילי)/i.test(clean)) {
    return 'just_looking';
  }

  return null;
}

export function detectPlanComparison(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  return /(?:הבדל\s+בין|ו?מה\s+ההבדל|כמה\s+(?:יוצא\s+)?ההפרש|מה\s+ההפרש|מה\s+עדיף|עדיף\s+(?:חודשי|תלת|חצי|שנתי|כרטיסייה|מנוי)\s+או\s+(?:חודשי|תלת|חצי|שנתי|כרטיסייה|מנוי)|מה\s+יותר\s+(?:כדאי|משתלם|טוב)|השוואה|להשוות|כדאי\s+שנתי|שווה\s+(?:שנתי|חצי|תלת|כרטיסייה)|כרטיסייה\s+או\s+מנוי|מנוי\s+או\s+כרטיסייה|איזה\s+מסלול\s+(?:הכי\s+)?(?:מומלץ|מתאים|כדאי|לבחור)|לא\s+יודע(?:ת)?\s+איזה\s+(?:מסלול|מנוי)\s+(?:לבחור|מתאים|כדאי)|תמליץ\s+(?:לי\s+)?על\s+(?:מסלול|מנוי)|מתלבט(?:ת)?\s+בין\s+(?:שני\s+)?(?:מסלולים|חודשי|תלת|חצי|שנתי|כרטיסייה)|(?:חודשי|תלת[-\s]*חודשי|חצי[-\s]*שנתי|שנתי|כרטיסיי?ה)\s*(?:מול|לעומת|נגד|vs)\s*(?:חודשי|תלת[-\s]*חודשי|חצי[-\s]*שנתי|שנתי|כרטיסיי?ה)|(?:410|385|360|335|450)\s*(?:₪|שח)?\s*(?:מול|לעומת|נגד|vs)\s*(?:410|385|360|335|450))/i.test(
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
    /(?:מחיר|מחירים|מחירון|(?<![א-ת])(?:ו|ה|ב|ל)?עלות|(?<![א-ת])(?:ו|ש|ה)?עולה(?![א-ת])|כמה\s+עול|כמה\s+זה|כמה\s+אני\s+משלם|כמה\s+משלמים|כמה\s+יוצא|כמה\s+עולים|הפרש|מה\s+ההבדל|הבדל\s+בין|מנוי|מסלול|מסלולים|כרטיסייה|ניסיון|נסיון|לנסות|להתנסות|תשלום|משלמים|הוראת\s+קבע|מסגרת\s+אשראי|הכי\s+זול|הזול\s+ביותר|הכי\s+משתלם|UNLIMITED|חודשי?|חודש\s+אחד|תלת[-\s]*חודשי|שלושה?\s*חודש|3\s*חודש|רבעוני|חצי\s*שנ|6\s*חודש|שנתי|(?<![א-ת])(?:ל|ה|ב|ו)?שנה(?![א-ת])|(?<![א-ת])השנתי(?![א-ת]))/i.test(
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
  return /(?:איפה\s+(?:אתם|הסטודיו|נמצא|נמצאים|זה|הכתובת|אפשר\s+לראות)|איפ[הו]\s*\?|^(?:ה|ו)?איפ[הו][!.,?\s]*$|מה\s+הכתובת|אפשר\s+(?:את\s+)?ה?כתובת|כתובת\s+בבקשה|^(?:ה)?כתובת[!.,?\s]*$|(?:על|את|וגם|לדעת|לגבי|שאלתי\s+על)\s+(?:ה)?כתובת|גם\s+כתובת|לראות\s+את\s+המקום|תשלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:מיקום|כתובת|לוקיישן|לינק|קישור)|שלח\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:מיקום|כתובת|לוקיישן)|(?:וייז|וויז|waze)|^(?:ה)?(?:מיקום|לוקיישן|ניווט)[!.,?\s]*$|איך\s+מגיעים|הנחיות\s+הגעה|הוראות\s+הגעה|דרך\s+להגיע|להגיע\s+אליכם|קישור\s+ל(?:ניווט|מיקום|מפה|גוגל\s*מפ)|נקודת\s+ציון|באיז[הו]\s+(?:אזור|עיר|רחוב|מקום)|בעלי\s+המלאכה|אתם\s+בגדרה|בגדרה\s*\?|קרובים\s+למרכז\s+גדרה|מרכז\s+גדרה|מיקום\s+(?:שלכם|של\s+הסטודיו|מדויק)|הכתובת\s+שלכם)/i.test(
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
  return /(?:בלי\s+להירשם|בלי\s+להרשם|ללא\s+הרשמה|חייבים?\s+להירשם|חייב\s+להירשם\s+מראש|צריך\s+(?:להירשם|לתאם|להזמין)\s+מראש|פשוט\s+להגיע|פשוט\s+לבוא|ספונטני|להגיע\s+בלי\s+לתאם|לבוא\s+בלי\s+לתאם)/i.test(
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
  return /(?:בוא\s+נקבע|נקבע\s+(?:אימון|שיעור)|(?<![א-ת])נקבע(?![א-ת])|אפשר\s+לקבוע|רוצה\s+לקבוע|לקבוע\s+(?:אימון|שיעור|ניסיון|מקום)|תרשום\s+אותי|תרשמי\s+אותי|רוצה\s+להירשם|רוצה\s+להרשם|איך\s+נרשמים|איך\s+מזמינים\s+מקום|איך\s+מצטרפים|להתחיל\s+להתאמן|רוצה\s+להתחיל|בא\s+לי\s+להתחיל|אפשר\s+להתחיל|להתחיל\s+(?:היום|מחר)|איך\s+מתחילים|מגיע(?:ה)?\s+ב?פעם\s+הראשונה|אפשר\s+להגיע(?:\s+(?:היום|מחר|לאימון|לשיעור|אליכם))?|אני\s+רוצה\s+להגיע|לבוא\s+להתנסות|רוצה\s+להתנסות|לבוא\s+לאימון|לבוא\s+לשיעור|אפשר\s+לבוא(?:\s+(?:לאימון|לשיעור|להתאמן|בלי\s+להירשם|בלי\s+להרשם|היום|מחר))?|רוצה\s+לבוא\s+(?:להתאמן|לאימון|לשיעור)|מתי\s+אפשר\s+להגיע|מתי\s+אפשר\s+לבוא|יש\s+מקום\s+(?:באימון|בשיעור|היום|מחר)|רוצה\s+לשריין|מעוניין(?:ת)?\s+באימון|מעוניין(?:ת)?\s+להצטרף|רוצה\s+להצטרף|בא\s+לי\s+לנסות|בלי\s+להירשם|בלי\s+להרשם|חייבים?\s+להירשם|צריך\s+(?:להירשם|לתאם|להזמין)\s+מראש)/i.test(
    clean
  );
}

export function detectScheduleIntent(text: string): boolean {
  const clean = normalizeForIntentMatching(text);
  const withoutTrialPhrase = clean.replace(/אימון\s+ניסיון|אימון\s+נסיון/g, '');
  if (/(?<![א-ת])אין\s+לי\s+כוח(?![א-ת])|עייף|עייפה|מותש/.test(clean)) {
    return false;
  }
  return /(?:אימונים|אימוני|אימון|שיעורים|שיעורי|שיעור|לוח|לוז|מעקרת|מעכרת|מערכת\s+(?:ה)?(?:שעות|אימונים|שבועית)|תמונה\s+של\s+(?:ה)?(?:מערכת|מעקרת|מעכרת|לוז|לוח)|(?:תראה|תראו|תשלח|תשלחו|שלח|שלחי)\s+(?:לי\s+)?(?:את\s+)?(?:ה)?(?:מערכת|מעקרת|מעכרת|לוז|לוח)|שעות\s+(?:ה)?(?:אימונים|פעילות)|באילו\s+(?:שעות|ימים)|באיזה\s+(?:שעות|ימים)|מתי\s+(?:אפשר\s+(?:להגיע\s+)?להתאמן|מתקיימים)|ו?מה\s+לגבי\s+(?:ה)?שעות|ה?שעות\s+של\s+(?:ה)?(?:בוקר|צהריים|ערב)|מתי\s+יש|איזה\s+אימון|פונקציונלי|פונציונלי|פנקציונלי|פילאטיס|פילטיס|טאבאטה|טבטה|קיק\s*בוקס|קיקבוכס|יוגה|yoga|open\s*gym|(?<![א-ת])כוח(?![א-ת])|עיצוב|בבוקר|בערב|יש\s+היום|יש\s+מחר)/i.test(
    withoutTrialPhrase
  );
}

export function detectAffirmative(text: string): boolean {
  const clean = normalizeHebrewText(text);
  if (/(?<![א-ת])לא(?![א-ת])/.test(clean)) return false;
  return /^(?:כן+|כע+|יאפ|בטח|כמובן|אשמח|אפשר|תעביר|תעבירו|העבר|מעוניין|מעוניינת|סבבה|מעולה|אוקיי|אוקי|יאללה|כן\s+תודה|כע\s+תודה|כן\s+יאללה|כע\s+יאללה|כן\s+בטח|כע\s+בטח|כן\s+תעביר|כן\s+אשמח|כע\s+אשמח|כן\s+מעוניין|כן\s+מעוניינת|כן\s+בבקשה|כן\s+שלח|כע\s+שלח|כן\s+שלחי|כע\s+שלחי|כן\s+תשלח|כע\s+תשלח|כן\s+ברור|ברור\s+שלח|בטח\s+שלח|בטח\s+שלחי|בטח\s+תשלח|יאללה\s+שלח|יאללה\s+שלחי|יאללה\s+תשלח|סבבה\s+שלח|בסדר\s+שלח|תשלח\s+לי|שלחי\s+לי|שלח\s+לי|בכיף|הולך|נשמע\s+טוב|סגור|אני\s+רוצה|תשלח|ברור|שלח|שלחי|ספרי|ספר|yes|yep|yeah|sure|ok|send)[!.?\s😊👍💪❤️]*$/i.test(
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
  const topicExclusions = detectTopicExclusions(clean);
  const semanticText = stripExcludedTopicClauses(clean, topicExclusions);
  const isSelfCorrectionEarly = detectSelfCorrection(clean);
  const isBotErrorComplaintRaw = detectBotErrorComplaint(clean);
  const isOutOfScope = detectOutOfScopeQuery(clean);
  const isBackgroundClassMention = detectBackgroundClassMention(clean);
  const isExplicitLinkResend = detectExplicitLinkResendRequest(clean);

  const isPromptInjectionSuspected = detectPromptInjectionAttempt(clean);
  const isPersonalTrainingHandoff =
    !isPromptInjectionSuspected &&
    !/(?:לא\s+(?:ל|על\s+)?(?:אימון\s+אישי|מאמן\s+אישי|אישי|פרטי))/i.test(clean) &&
    detectPersonalTrainingIntent(semanticText || clean);
  const prevServiceContext = isStaleContextReset ? null : (prevState.activeServiceContext ?? null);
  const explicitGirlsFitness =
    !/(?:לא\s+(?:ל|על\s+)?(?:ילדות|בנות|נוער))/i.test(clean) &&
    detectGirlsFitnessIntent(semanticText || clean);
  const explicitAdultSwitch = detectExplicitAdultSwitch(semanticText || clean);
  const isExistingServiceEarly = Boolean(detectExistingServiceTopic(clean));
  const prevQuestionTypeEarly = isStaleContextReset ? null : (prevState.lastQuestionType ?? null);
  const activePendingAction = isStaleContextReset ? null : getActivePendingAction(prevState);
  const isAffirmativeEarly = detectAffirmative(clean);
  const isConfirmingPendingHandoff =
    !isStaleContextReset &&
    isAffirmativeEarly &&
    (
      activePendingAction?.type === 'handoff_human' ||
      activePendingAction?.type === 'handoff_girls_fitness' ||
      activePendingAction?.type === 'handoff_maya_pt' ||
      (
        Boolean(prevState.awaitingHandoffConfirm) &&
        prevQuestionTypeEarly === 'explicit_handoff' &&
        !activePendingAction
      )
    ) &&
    !/(?:מחיר|עלות|כמה|יום|שעה|מתי|זמן|משך|איפה|כתובת|מיקום|מתאים|כיתה|תוכן|מה\s+עושים)/i.test(clean);
  const isGirlsFitnessContextFollowUp =
    !isPromptInjectionSuspected &&
    !isPersonalTrainingHandoff &&
    !explicitAdultSwitch &&
    !isExistingServiceEarly &&
    !isConfirmingPendingHandoff &&
    prevServiceContext === 'girls_fitness' &&
    isGirlsFitnessFollowUpSignal(semanticText || clean);
  const isBotErrorComplaint =
    isBotErrorComplaintRaw &&
    !(
      (topicExclusions.excludePricing || topicExclusions.excludeLocation || topicExclusions.excludeSchedule) &&
      (
        (!topicExclusions.excludeLocation && detectLocationIntent(semanticText)) ||
        (!topicExclusions.excludeSchedule && detectScheduleIntent(semanticText)) ||
        (!topicExclusions.excludePricing && detectPricingIntent(semanticText, prevState))
      )
    );
  const isGirlsFitnessTopic =
    !isPromptInjectionSuspected &&
    !isPersonalTrainingHandoff &&
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    (explicitGirlsFitness || isGirlsFitnessContextFollowUp);
  const girlsFitnessParsed = isGirlsFitnessTopic
    ? detectGirlsFitnessSubType(semanticText || clean)
    : { subType: null, askedGrade: null };
  const girlsFitnessSubType = girlsFitnessParsed.subType;
  const girlsFitnessAskedGrade = girlsFitnessParsed.askedGrade;

  const isSpecialServiceActive = isPersonalTrainingHandoff || isGirlsFitnessTopic;

  const reschedule =
    healthPain.level === 'none' && !isSpecialServiceActive
      ? detectRescheduleContext(semanticText || clean)
      : { isReschedule: false, missedDay: null, targetDay: null };
  const relDay = detectRelativeDay(semanticText || clean);
  const rawMentionedDay = isSpecialServiceActive || topicExclusions.excludeSchedule ? null : detectDayMention(semanticText || clean);
  const mentionedDay =
    healthPain.level !== 'none' || isBotErrorComplaint || isBackgroundClassMention || isSpecialServiceActive
      ? null
      : reschedule.isReschedule
        ? (reschedule.targetDay ?? rawMentionedDay)
        : rawMentionedDay;
  const detectedPlan =
    healthPain.level !== 'none' || isSpecialServiceActive || topicExclusions.excludePricing
      ? null
      : detectPricingPlan(semanticText || clean);
  const isCheaperPlanRequest =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isSpecialServiceActive &&
    !topicExclusions.excludePricing &&
    detectCheaperPlanRequest(semanticText || clean);
  const isFullCatalogRequest =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isSpecialServiceActive &&
    !topicExclusions.excludePricing &&
    detectFullCatalogRequest(semanticText || clean);
  const isLocationTopic =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isSpecialServiceActive &&
    !topicExclusions.excludeLocation &&
    detectLocationIntent(semanticText || clean);
  const isPricingTopic =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isSpecialServiceActive &&
    !topicExclusions.excludePricing &&
    !(isSelfCorrectionEarly && isLocationTopic && !detectedPlan) &&
    (detectPricingIntent(semanticText, prevState) || isCheaperPlanRequest || isFullCatalogRequest);
  const isPlanComparison =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isSpecialServiceActive &&
    !topicExclusions.excludePricing &&
    detectPlanComparison(semanticText || clean);
  const isScheduleTopic =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isBackgroundClassMention &&
    !isSpecialServiceActive &&
    !topicExclusions.excludeSchedule &&
    (detectScheduleIntent(semanticText) || Boolean(mentionedDay) || reschedule.isReschedule);
  const locationSubType = isLocationTopic ? detectLocationSubType(semanticText || clean) : null;
  const studioInfoSubType =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isOutOfScope &&
    !isSpecialServiceActive
      ? detectStudioInfoIntent(semanticText || clean)
      : null;
  const isStudioInfoTopic = Boolean(studioInfoSubType) && !isLocationTopic && !isSpecialServiceActive;
  const isRequestStatusQuery =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isPersonalTrainingHandoff &&
    detectRequestStatusIntent(clean);
  const existingServiceTopic = isPersonalTrainingHandoff ? null : detectExistingServiceTopic(clean);
  const isAbsenceReturn = healthPain.level === 'none' && !isSpecialServiceActive && detectAbsenceReturn(clean);
  const memberInfoQuery = healthPain.level === 'none' && !isSpecialServiceActive ? detectMemberInfoQuery(clean) : null;
  const privacyRequest = detectPrivacyRequest(clean);
  const serviceIssueType = healthPain.level === 'none' && !isPersonalTrainingHandoff ? detectComplaintOrServiceIssue(clean) : null;
  const detectedGoal = healthPain.level === 'none' && !isSpecialServiceActive ? detectCustomerGoal(clean) : null;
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
    !isSpecialServiceActive &&
    (detectTrialPaymentLinkIntent(clean, prevState) || (isExplicitLinkResend && Boolean(prevState.trialLinkSent)));
  const detectedPriceAmount = healthPain.level === 'none' && !isSpecialServiceActive ? detectBarePriceMention(clean) : null;
  const isTrialOrBooking =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isBackgroundClassMention &&
    !isStudioInfoTopic &&
    !isSpecialServiceActive &&
    (detectTrialOrBookingIntent(clean) || isTrialPaymentLinkRequest);
  const isAffirmative = detectAffirmative(clean);
  const isNegative = detectNegative(clean);
  const isPositiveMomentum =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isStudioInfoTopic &&
    !isSpecialServiceActive &&
    detectPositiveMomentum(clean);
  const isDiscountRequest =
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    !isSpecialServiceActive &&
    detectDiscountRequest(clean);
  const isShortMessage = clean.length <= 28;
  const explicitHandoffRequested = detectExplicitHandoffRequest(clean) || isPersonalTrainingHandoff;
  const detectedObjection =
    healthPain.level === 'none' && !isStudioInfoTopic && !isSpecialServiceActive ? detectObjection(clean) : null;
  const detectedClassTypes = isSpecialServiceActive ? [] : detectInterestedClassTypes(clean);
  const detectedName = detectCustomerName(clean);
  const toneHint = detectToneHint(clean);
  const isComplaint = toneHint === 'frustrated' || isBotErrorComplaint;
  const isUnclearMessage =
    !explicitHandoffRequested &&
    !isSpecialServiceActive &&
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
  let handoffReason: string | null = null;
  let nextActiveServiceContext: 'regular_studio' | 'girls_fitness' | 'personal_training' | null =
    prevServiceContext;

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

  if (isPersonalTrainingHandoff) {
    handoffConfirmedNow = true;
    awaitingHandoffConfirm = false;
    nextTopic = 'personal_training_handoff';
    nextActiveServiceContext = 'personal_training';
    nextActivePlan = null;
    pendingHandoffItem = 'אימונים אישיים - לטיפול של מאיה';
    handoffReason = detectExplicitMayaRequest(clean)
      ? 'explicit_maya_request'
      : 'personal_training_inquiry';
    if (prevTopic && prevTopic !== 'personal_training_handoff') topicSwitched = true;
  } else if (explicitHandoffRequested) {
    handoffConfirmedNow = true;
    awaitingHandoffConfirm = false;
    handoffReason = 'human_request';
  } else if (isGirlsFitnessTopic) {
    if (prevTopic && prevTopic !== 'girls_fitness') topicSwitched = true;
    nextTopic = 'girls_fitness';
    nextActiveServiceContext = 'girls_fitness';
    nextActivePlan = null;
    pendingHandoffItem =
      girlsFitnessSubType === 'registration' || girlsFitnessSubType === 'spots_or_availability' || girlsFitnessSubType === 'trial'
        ? 'אימוני כושר לילדות (כיתות ד׳-ו׳) - תיאום דרך הורה/אפוטרופוס'
        : null;
  } else if (
    healthPain.level !== 'none'
  ) {
    nextTopic = 'health_pain_concern';
    pendingHandoffItem = healthPain.mentionedTime
      ? `התייעצות עקב כאב/פציעה (אימון ${healthPain.mentionedTime})`
      : 'התייעצות עקב כאב/פציעה';
  } else if (isBotErrorComplaint) {
    if (isSelfCorrectionEarly && detectedPlan && concretePlanKeys.has(detectedPlan)) {
      if (prevTopic && prevTopic !== 'pricing') topicSwitched = true;
      nextTopic = detectedPlan === 'trial' ? 'trial_interest' : 'pricing';
      nextActiveServiceContext = 'regular_studio';
      nextActivePlan = detectedPlan;
      pendingHandoffItem = null;
    } else if (isSelfCorrectionEarly && explicitAdultSwitch) {
      topicSwitched = prevServiceContext !== 'regular_studio';
      nextTopic = 'general';
      nextActiveServiceContext = 'regular_studio';
      nextActivePlan = null;
      pendingHandoffItem = null;
    } else if (isSelfCorrectionEarly && isLocationTopic) {
      if (prevTopic && prevTopic !== 'location') topicSwitched = true;
      nextTopic = 'location';
      pendingHandoffItem = null;
    } else {
      nextTopic = 'bot_error_apology';
    }
  } else if (
    !isStaleContextReset &&
    isAffirmative &&
    !isPricingTopic &&
    !isLocationTopic &&
    !mentionedDay &&
    (
      activePendingAction?.type === 'handoff_human' ||
      activePendingAction?.type === 'handoff_girls_fitness' ||
      activePendingAction?.type === 'handoff_maya_pt' ||
      (
        prevState.awaitingHandoffConfirm &&
        prevQuestionType === 'explicit_handoff' &&
        !activePendingAction
      )
    )
  ) {
    handoffConfirmedNow = true;
    awaitingHandoffConfirm = false;
    handoffReason =
      activePendingAction?.type === 'handoff_girls_fitness' || prevServiceContext === 'girls_fitness'
        ? 'girls_fitness_registration'
        : activePendingAction?.type === 'handoff_maya_pt'
          ? 'explicit_maya_request'
          : 'human_request';
  } else if (existingServiceTopic && !explicitHandoffRequested) {
    if (prevTopic && prevTopic !== 'existing_member_service') topicSwitched = true;
    nextTopic = 'existing_member_service';
    nextActiveServiceContext = 'regular_studio';
    nextActivePlan = null;
    pendingHandoffItem = null;
  } else if (isLocationTopic && !isPricingTopic && !isScheduleTopic && !isTrialPaymentLinkRequest) {
    if (prevTopic && prevTopic !== 'location') topicSwitched = true;
    nextTopic = 'location';
    if (explicitAdultSwitch) nextActiveServiceContext = 'regular_studio';
    pendingHandoffItem = null;
  } else if (isStudioInfoTopic) {
    if (prevTopic && prevTopic !== 'studio_info') topicSwitched = true;
    nextTopic = 'studio_info';
    nextActiveServiceContext = 'regular_studio';
    pendingHandoffItem = null;
  } else if (isTrialPaymentLinkRequest) {
    if (prevTopic && prevTopic !== 'trial_payment_link') topicSwitched = true;
    nextTopic = 'trial_payment_link';
    nextActiveServiceContext = 'regular_studio';
    pendingHandoffItem = null;
  } else if (mentionedDay) {
    if (prevTopic && prevTopic !== 'schedule') topicSwitched = true;
    nextTopic = 'schedule';
    nextActiveServiceContext = 'regular_studio';
    activeDay = mentionedDay;
    offeredItems = WEEKLY_SCHEDULE[mentionedDay] ?? [];
    pendingHandoffItem = null;
  } else if ((isPricingTopic || isPlanComparison) && !classSelectionCandidate) {
    if (prevTopic && prevTopic !== 'pricing') topicSwitched = true;
    nextTopic = detectedPlan === 'trial' ? 'trial_interest' : 'pricing';
    nextActiveServiceContext = 'regular_studio';
    pendingHandoffItem = null;
  } else if (isScheduleTopic) {
    if (prevTopic && prevTopic !== 'schedule') topicSwitched = true;
    nextTopic = 'schedule';
    nextActiveServiceContext = 'regular_studio';
  } else if (detectedObjection) {
    nextTopic = `objection_${detectedObjection}`;
  } else if (explicitAdultSwitch) {
    nextActiveServiceContext = 'regular_studio';
    topicSwitched = prevServiceContext === 'girls_fitness';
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

  const isEmojiOnly = detectEmojiOnlyMessage(userText);
  const isClosingOrDecline =
    !isPersonalTrainingHandoff &&
    !isBotErrorComplaint &&
    !isPricingTopic &&
    !isLocationTopic &&
    !isScheduleTopic &&
    !isGirlsFitnessTopic &&
    !existingServiceTopic &&
    !(activePendingAction && isAffirmative) &&
    detectClosingOrDeclineMessage(clean);
  const correctionTarget = detectCorrectionTarget(clean);
  const explicitExperienceLevel =
    detectExplicitExperienceLevel(clean) ?? prevState.experienceLevel ?? null;
  const implicitFollowUpType = detectImplicitFollowUpType(clean);

  // Preserve previous topic/service when switching cleanly so "return to previous topic" works
  const nextPreviousTopic =
    topicSwitched && prevTopic && prevTopic !== 'general' && prevTopic !== nextTopic
      ? prevTopic
      : (prevState.previousTopic ?? null);
  const nextPreviousServiceContext =
    prevServiceContext && prevServiceContext !== nextActiveServiceContext
      ? prevServiceContext
      : (prevState.previousServiceContext ?? null);
  const isReturnToPreviousTopic =
    Boolean(prevState.previousTopic) && nextTopic === prevState.previousTopic && topicSwitched;

  // CRITICAL: NEVER overwrite or wipe a pending human action (e.g., Maya PT transfer)!
  const nextPendingHumanAction = isPersonalTrainingHandoff
    ? 'personal_training_handoff'
    : handoffConfirmedNow && handoffReason
      ? handoffReason
      : (prevState.pendingHumanAction ?? null);

  const nextPreferences = mergeUnique(
    prevState.customerPreferences,
    [
      ...(relDay.isToday ? ['היום'] : []),
      ...(relDay.isTomorrow ? ['מחר'] : []),
      ...(/(?:בוקר|בבוקר)/.test(clean) ? ['בוקר'] : []),
      ...(/(?:ערב|בערב)/.test(clean) ? ['ערב'] : []),
      ...(/(?:שישי)/.test(clean) ? ['שישי'] : []),
      ...(/(?:בלי\s+התחייבות|גמיש)/.test(clean) ? ['גמישות ללא התחייבות'] : []),
    ],
    8
  );

  const emotionalTone: EmotionalTone = detectEmotionalTone({
    text: clean,
    toneHint,
    objection: detectedObjection,
    isBotErrorComplaint,
    isClosing: isClosingOrDecline,
    isOptOut: isOptOutRequested,
    isEmojiOnly,
    implicitFollowUp: implicitFollowUpType,
  });

  const activeService: SituationUnderstanding['activeService'] = isPersonalTrainingHandoff
    ? 'personal_training'
    : isGirlsFitnessTopic
      ? 'girls_fitness'
      : existingServiceTopic
        ? 'existing_service'
        : isTrialPaymentLinkRequest || detectedPlan === 'trial'
          ? 'trial'
          : detectedPlan === 'ten_pass'
            ? 'ten_pass'
            : nextActiveServiceContext === 'girls_fitness'
              ? 'girls_fitness'
              : nextActiveServiceContext === 'personal_training'
                ? 'personal_training'
                : nextActiveServiceContext === 'regular_studio' || isPricingTopic || isScheduleTopic || isStudioInfoTopic
                  ? 'regular_studio'
                  : 'unknown';

  let situationType: HumanSituationType = 'general_info_request';
  if (isBotErrorComplaint || correctionTarget !== null) {
    situationType = 'correcting_bot';
  } else if (isPersonalTrainingHandoff || explicitHandoffRequested || handoffConfirmedNow) {
    situationType = 'human_request';
  } else if (serviceIssueType || emotionalTone === 'dissatisfied') {
    situationType = 'dissatisfied_customer';
  } else if (emotionalTone === 'angry' || emotionalTone === 'frustrated') {
    situationType = 'frustrated_customer';
  } else if (isOptOutRequested || isClosingOrDecline || isEmojiOnly) {
    situationType = 'closing_or_thanks';
  } else if (existingServiceTopic || isRequestStatusQuery || privacyRequest) {
    situationType = 'existing_member_service';
  } else if (isExistingMember && isTrialOrBooking) {
    situationType = 'already_registered';
  } else if (detectedObjection === 'fear_of_commitment' || detectedObjection === 'consistency_doubt') {
    situationType = 'commitment_hesitation';
  } else if (detectedObjection === 'fear_of_failure') {
    situationType = 'starting_fear';
  } else if (
    detectedObjection === 'beginner_new' &&
    /(?:לא\s+בכושר|אפס\s+כושר|מתחיל(?:ה)?\s+מאפס|בלי\s+ניסיון)/i.test(clean)
  ) {
    situationType = 'fitness_insecurity';
  } else if (detectedObjection === 'beginner_new' || /(?:בהדרגה|בקצב\s+שלי|לאט\s+לאט)/i.test(clean)) {
    situationType = 'gradual_start';
  } else if (isTrialPaymentLinkRequest || nextSalesStage === 'joining_request') {
    situationType = isTrialPaymentLinkRequest ? 'registration_request' : 'ready_to_join';
  } else if (detectedPlan === 'trial' || implicitFollowUpType === 'can_try_question') {
    situationType = 'trial_interest';
  } else if (isPlanComparison) {
    situationType = 'plan_comparison';
  } else if (isPricingTopic || isGirlsFitnessTopic && girlsFitnessSubType === 'price') {
    situationType = 'pricing_request';
  } else if (detectedName || detectedGoal || detectedClassTypes.length > 0 && !isPricingTopic && !isScheduleTopic) {
    situationType = 'providing_new_info';
  } else if ((prevState.turnCount ?? 0) === 0) {
    situationType = 'initial_interest';
  } else if (isStudioInfoTopic || isLocationTopic || isScheduleTopic) {
    situationType = 'general_info_request';
  }

  const isContinuation =
    !topicSwitched &&
    !isStaleContextReset &&
    (prevState.turnCount ?? 0) > 0 &&
    (isGirlsFitnessContextFollowUp || Boolean(implicitFollowUpType) || prevTopic === nextTopic);
  const clarificationNeeded =
    isUnclearMessage || (implicitFollowUpType === 'confused_clarify') || (isEmojiOnly && (prevState.turnCount ?? 0) === 0);
  const topicConfidence = isUnclearMessage ? 0.3 : isPersonalTrainingHandoff || isGirlsFitnessTopic || existingServiceTopic ? 0.96 : isPricingTopic || isLocationTopic || mentionedDay || isStudioInfoTopic ? 0.9 : isContinuation ? 0.8 : 0.65;
  const intentConfidence = isUnclearMessage ? 0.35 : correctionTarget || isPersonalTrainingHandoff || isOptOutRequested || isClosingOrDecline ? 0.95 : isGirlsFitnessTopic || isPricingTopic || isTrialPaymentLinkRequest || existingServiceTopic ? 0.9 : detectedObjection ? 0.88 : 0.68;

  const shouldReplyMode: ShouldReplyMode = isOptOutRequested
    ? 'brief_ack'
    : isPersonalTrainingHandoff || handoffConfirmedNow
      ? 'handoff'
      : isEmojiOnly
        ? 'minimal_emoji_ack'
        : isClosingOrDecline
          ? 'brief_ack'
          : clarificationNeeded
            ? 'clarify_once'
            : 'full_reply';

  const knownFactsList = Array.from(memoryFactMap.values()).map((f) => `${f.key}=${f.value}`);
  if (explicitExperienceLevel && !knownFactsList.some((f) => f.startsWith('experience='))) {
    knownFactsList.push(`experience=${explicitExperienceLevel}`);
  }
  const customerPriority =
    isPersonalTrainingHandoff
      ? 'אימונים אישיים (מאיה)'
      : isGirlsFitnessTopic
        ? 'אימוני כושר לילדות'
        : existingServiceTopic
          ? `שירות מנוי (${existingServiceTopic})`
          : detectedObjection === 'too_expensive'
            ? 'תקציב ומחיר'
            : detectedObjection === 'fear_of_commitment'
              ? 'גמישות ללא התחייבות ארוכה'
              : detectedObjection === 'no_time'
                ? 'שעות גמישות'
                : detectedObjection === 'beginner_new' || detectedObjection === 'fear_of_failure'
                  ? 'התחלה בטוחה והדרגתית'
                  : detectedGoal ?? prevState.customerGoal ?? null;

  const lastCustomerQuestion = clean.includes('?') || isPricingTopic || isScheduleTopic || isLocationTopic || isGirlsFitnessTopic || isStudioInfoTopic || existingServiceTopic
    ? clean.slice(0, 180)
    : (prevState.lastCustomerQuestion ?? null);
  const unresolvedQuestion =
    clarificationNeeded || isBotErrorComplaint
      ? (prevState.lastCustomerQuestion ?? clean.slice(0, 180))
      : null;

  const situationSummary = [
    `מצב=${situationType}`,
    `טון=${emotionalTone}`,
    `שירות=${activeService}`,
    `נושא=${nextTopic}`,
    customerPriority ? `עדיפות=${customerPriority}` : '',
    isContinuation ? 'המשך=כן' : '',
    topicSwitched ? `מעבר_נושא=${prevTopic}->${nextTopic}` : '',
    nextPendingHumanAction ? `ממתין_לנציג=${nextPendingHumanAction}` : '',
    explicitExperienceLevel ? `רמה=${explicitExperienceLevel}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const situation: SituationUnderstanding = {
    situationType,
    emotionalTone,
    activeService,
    activeTopic: nextTopic,
    currentCustomerGoal: detectedGoal ?? prevState.customerGoal ?? null,
    lastCustomerQuestion,
    lastBotAnswer: prevState.lastBotAnswer ?? null,
    unresolvedQuestion,
    knownCustomerFacts: knownFactsList,
    customerObjections: nextObjections,
    customerPreferences: nextPreferences,
    conversationStage: isClosingOrDecline
      ? 'closing'
      : existingServiceTopic
        ? 'service'
        : nextSalesStage,
    pendingHumanAction: nextPendingHumanAction,
    lastConfirmedAction: prevState.lastConfirmedAction ?? null,
    informationAlreadyProvided: prevState.answeredTopics ?? [],
    clarificationNeeded,
    topicConfidence,
    intentConfidence,
    isContinuation,
    isTopicSwitch: topicSwitched,
    isReturnToPreviousTopic,
    isCorrection: isBotErrorComplaint || correctionTarget !== null,
    isMultiTopic: isMultiQuestion,
    isEmojiOnly,
    isClosing: isClosingOrDecline,
    shouldReplyMode,
    customerPriority,
    situationSummary,
  };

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
    lastScheduleImageSentAt: prevState.lastScheduleImageSentAt ?? null,
    lastScheduleImageMessageId: prevState.lastScheduleImageMessageId ?? null,
    lastScheduleImageCount: prevState.lastScheduleImageCount ?? 0,
    lastBotReplies: prevState.lastBotReplies ?? [],
    answeredTopics: /(?:לא\s+(?:רוצה|מעוניי(?:ן|נת)|צריך|צריכה|מתאים(?:\s+לי)?)|בלי|עזוב|דלג\s+על)\s+(?:כרגע\s+)?(?:ב?(?:אימון\s+)?ניסיון|להירשם\s+כרגע)|לא\s+תודה.*ניסיון/i.test(clean)
      ? mergeUnique(prevState.answeredTopics, ['trial_declined'], 16)
      : (prevState.answeredTopics ?? []),
    openQuestions: nextOpenQuestions,
    optOutRequested: Boolean(prevState.optOutRequested || isOptOutRequested),
    optOutAt: isOptOutRequested ? nowIso : (prevState.optOutAt ?? null),
    memoryFacts: Array.from(memoryFactMap.values()).slice(-20),
    activeServiceContext: nextActiveServiceContext,
    previousTopic: nextPreviousTopic,
    previousServiceContext: nextPreviousServiceContext,
    lastCustomerQuestion,
    lastBotAnswer: prevState.lastBotAnswer ?? null,
    unresolvedQuestion,
    customerPreferences: nextPreferences,
    experienceLevel: explicitExperienceLevel,
    pendingHumanAction: nextPendingHumanAction,
    lastConfirmedAction: prevState.lastConfirmedAction ?? null,
    clarificationNeeded,
    topicConfidence,
    intentConfidence,
    situationSummary,
    failedReplyFingerprints: prevState.failedReplyFingerprints ?? [],
  };

  const hasExplicitArboxIntent =
    !isBackgroundClassMention &&
    !isSpecialServiceActive &&
    healthPain.level === 'none' &&
    !isBotErrorComplaint &&
    /(?:כמה\s+(?:אנשים|מתאמנים|רשומים|נרשמים|נרשמו|פנוי|נשאר|נשארו|מקומות)|יש\s+מקום|נשאר\s+מקום|מלא\??|תפוסה|עמוס\s+ב|רשימת\s+המתנה|הכי\s+פחות\s+עמוס|להירשם\s+לאימון|להרשם\s+לאימון|תרשום\s+אותי|תרשמי\s+אותי)/.test(
      clean
    );

  const intentRanking = rankTurnIntent({
    isPromptInjectionSuspected,
    isPersonalTrainingHandoff,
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
    isGirlsFitnessTopic,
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
    isPersonalTrainingHandoff,
    isGirlsFitnessTopic,
    girlsFitnessSubType,
    girlsFitnessAskedGrade,
    handoffReason,
    isEmojiOnly,
    isClosingOrDecline,
    correctionTarget,
    explicitExperienceLevel,
    implicitFollowUpType,
    situation,
    activePendingAction,
    isExplicitMayaRequest: detectExplicitMayaRequest(clean),
    isBotIdentityQuestion: detectBotIdentityQuestion(clean),
    isCheaperPlanRequest,
    isFullCatalogRequest,
    isPaymentWhereQuestion: detectPaymentWhereQuestion(clean),
    topicExclusions,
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
  const isGirlsFitnessReply =
    explicitIntent === 'girls_fitness' || state.currentTopic === 'girls_fitness';
  if (isGirlsFitnessReply) {
    answeredAdditions.push('girls_fitness');
  } else {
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
    shownPlans: isGirlsFitnessReply
      ? (state.shownPlans ?? [])
      : mergeUnique(state.shownPlans, replyFacts.plans, 8),
    shownFullPricing: isGirlsFitnessReply
      ? Boolean(state.shownFullPricing)
      : Boolean(state.shownFullPricing || replyFacts.isFullMenu),
    trialOffered: isGirlsFitnessReply
      ? Boolean(state.trialOffered)
      : Boolean(state.trialOffered || replyFacts.mentionsTrial),
    trialLinkSent: Boolean(state.trialLinkSent || replyFacts.includesTrialLink),
    trialLinkSentAt: replyFacts.includesTrialLink ? nowIso : (state.trialLinkSentAt ?? null),
    lastScheduleImageSentAt: state.lastScheduleImageSentAt ?? null,
    lastScheduleImageMessageId: state.lastScheduleImageMessageId ?? null,
    lastScheduleImageCount: state.lastScheduleImageCount ?? 0,
    lastBotReplies: nextReplies,
    lastBotAnswer: trimmedReply || (state.lastBotAnswer ?? null),
    pendingHumanAction: state.pendingHumanAction ?? null,
    lastConfirmedAction: state.lastConfirmedAction ?? null,
    situationSummary: state.situationSummary ?? null,
    failedReplyFingerprints: state.failedReplyFingerprints ?? [],
    answeredTopics: mergeUnique(state.answeredTopics, answeredAdditions, 16),
    openQuestions: remainingOpenQuestions,
    // STRICT: ONLY await handoff confirmation if the bot explicitly asked to transfer to a human!
    awaitingHandoffConfirm: lastQuestionType === 'explicit_handoff',
    lastBotReplyAt: nowIso,
    updatedAt: nowIso,
  };
}
