import type { ResolvedTurnContext } from './conversationState.ts';
import { STUDIO_LOCATION, TRIAL_PAYMENT_URL } from './studioKnowledge.ts';

export type ResponseLengthMode = 'SHORT' | 'NORMAL' | 'DETAILED' | 'COMPLETE';

export type ResponseSourceEngine = 'fast_reply' | 'gemini' | 'fallback' | 'simulator';

export type QualityTopicTag =
  | 'location'
  | 'classes'
  | 'hours'
  | 'pricing'
  | 'trial'
  | 'ten_pass'
  | 'membership'
  | 'open_gym'
  | 'overview'
  | 'schedule'
  | 'service'
  | 'health'
  | 'small_talk'
  | 'comparison'
  | 'registration';

export interface RelevanceFilterResult {
  requestedTopics: QualityTopicTag[];
  allowedTopics: QualityTopicTag[];
  blockedTopics: QualityTopicTag[];
  alreadySharedTopics: QualityTopicTag[];
  explicitFullCatalog: boolean;
  reason: string;
}

export interface WhatsAppWrapSimulation {
  widthPx: number;
  charsPerLine: number;
  wrappedLines: number;
  maxVisualLinesInParagraph: number;
  hasDenseWall: boolean;
  averageLineFill: number;
}

export interface ResponseQualityMetrics {
  charCount: number;
  wordCount: number;
  lineCount: number;
  paragraphCount: number;
  maxParagraphChars: number;
  maxLineChars: number;
  listItemCount: number;
  emojiCount: number;
  questionCount: number;
  priceMentions: number;
  topicCount: number;
  unrequestedTopicHits: QualityTopicTag[];
  hasHeaderSpam: boolean;
  hasCrammedPipeLine: boolean;
  hasMultiTopicParagraph: boolean;
  hasEmojiPerBullet: boolean;
  hasDuplicateListItems: boolean;
  hasRoboticCloser: boolean;
  wallRiskAt320: boolean;
  wallRiskAt360: boolean;
  overlapWithLastReply: number;
}

export interface ResponseQualityAnalysis {
  lengthMode: ResponseLengthMode;
  relevance_score: number;
  readability_score: number;
  information_density_score: number;
  response_density_score: number;
  redundancy_score: number;
  response_length_score: number;
  topic_consistency_score: number;
  overall_score: number;
  passed: boolean;
  recommendedAction: 'pass' | 'trim' | 'reformat' | 'fallback_safe';
  issues: string[];
  metrics: ResponseQualityMetrics;
}

export interface MultiPartDecision {
  shouldSplit: boolean;
  parts: string[];
  reason: string;
}

export interface QualityGateContext {
  userMessage: string;
  engine?: ResponseSourceEngine;
  resolved?: Partial<ResolvedTurnContext> & {
    toneHint?: ResolvedTurnContext['toneHint'];
    healthPainLevel?: ResolvedTurnContext['healthPainLevel'];
    isPromptInjectionSuspected?: boolean;
    isOptOutRequested?: boolean;
    isPricingTopic?: boolean;
    isLocationTopic?: boolean;
    isScheduleTopic?: boolean;
    isStudioInfoTopic?: boolean;
    isMultiQuestion?: boolean;
    isPlanComparison?: boolean;
    isTrialPaymentLinkRequest?: boolean;
    isTrialOrBooking?: boolean;
    isExistingMember?: boolean;
    isBotErrorComplaint?: boolean;
    isOutOfScope?: boolean;
    isRequestStatusQuery?: boolean;
    studioInfoSubType?: ResolvedTurnContext['studioInfoSubType'];
    detectedPlan?: ResolvedTurnContext['detectedPlan'];
    existingServiceTopic?: ResolvedTurnContext['existingServiceTopic'];
    privacyRequest?: ResolvedTurnContext['privacyRequest'];
    serviceIssueType?: ResolvedTurnContext['serviceIssueType'];
    mentionedDay?: string | null;
    nextState?: Partial<NonNullable<ResolvedTurnContext['nextState']>>;
  };
  previousBotReplies?: string[];
  answeredTopics?: string[];
  shownFullPricing?: boolean;
  lengthModeOverride?: ResponseLengthMode;
  preserveExactSafetyText?: boolean;
}

export interface RelevanceGateResult {
  ok: boolean;
  score: number;
  issues: string[];
  blockedReason: string | null;
}

export interface HumanToneGateResult {
  ok: boolean;
  score: number;
  issues: string[];
  cleanedText: string;
}

export interface QualityEventRecord {
  type:
    | 'relevance_failed'
    | 'tone_adjusted'
    | 'customer_correction'
    | 'repeated_reply_avoided'
    | 'handoff_preserved';
  conversationId?: string;
  detail: string;
  timestamp: string;
}

export interface UnifiedQualityGateResult {
  text: string;
  originalText: string;
  changed: boolean;
  transformations: string[];
  lengthMode: ResponseLengthMode;
  relevance: RelevanceFilterResult;
  analysis: ResponseQualityAnalysis;
  multiPartDecision: MultiPartDecision;
  relevanceGate: RelevanceGateResult;
  humanToneGate: HumanToneGateResult;
}

export const WHATSAPP_VIEWPORT_WIDTHS = [320, 360, 375, 390, 412, 430] as const;

const FULL_CATALOG_REQUEST_RE =
  /(?:כל\s+ה(?:מחירים|מסלולים|פרטים|אימונים|שיעורים|שעות|מידע)|מחירון\s+מלא|לוח\s+(?:שבועי\s+)?מלא|תפרט\s+(?:לי\s+)?(?:הכל|את\s+הכל|בהרחבה)|הסבר\s+מלא|הסבר\s+מפורט|את\s+כל\s+האופציות|רשימה\s+מלאה|כל\s+מה\s+שצריך\s+לדעת|פירוט\s+מלא|all\s+(?:prices|details|classes|info)|full\s+(?:price|pricing|schedule|catalog|list))/i;

const DETAILED_REQUEST_RE =
  /(?:מה\s+ההבדל|תשווה|להשוות|השוואה|איך\s+(?:זה\s+)?עובד|תסביר\s+לי|פירוט\s+על|מה\s+כולל|בוקר\s+וערב|גם\s+.{1,20}\s+וגם|לפרט\s+על)/i;

const JUST_CHECKING_RE =
  /(?:רק\s+בודק|סתם\s+בודק|בודק\s+בינתיים|רק\s+מתעניין|עדיין\s+חושב|אחשוב\s+על\s+זה|לא\s+ממהר|רק\s+רציתי\s+לראות|בינתיים\s+לא|אולי\s+בהמשך)/i;

const MORNING_ONLY_RE = /(?:שעות\s+ה?בוקר|אימוני?\s*בוקר|בבוקר)(?!.*(?:ערב|שישי))/i;
const EVENING_ONLY_RE = /(?:שעות\s+ה?ערב|אימוני?\s*ערב|בערב)(?!.*(?:בוקר|שישי))/i;

const REASK_EXPLICIT_RE = /(?:תזכיר|שוב|פעם\s+נוספת|עוד\s+פעם|תחזור\s+על|שכחתי)/i;

const ROBOTIC_HEADER_PATTERNS: RegExp[] = [
  /^[\s*•\-–]*(?:פרטים\s+נוספים|מידע\s+נוסף|כל\s+מה\s+שצריך\s+לדעת|סקירה\s+מלאה|סקירה\s+כללית|להלן\s+הפרטים|חשוב\s+לדעת|פירוט\s+מלא)\s*[:\-–—]?\s*$/gm,
];

const ROBOTIC_HEADER_INLINE_RE =
  /(?:^|\n)\s*\*?(?:פרטים\s+נוספים|מידע\s+נוסף|כל\s+מה\s+שצריך\s+לדעת|סקירה\s+מלאה|להלן\s+הפרטים)\*?\s*[:\-–—]/;

const ROBOTIC_CLOSER_RE =
  /(?:\s*(?:אשמח\s+לעמוד\s+לרשותך(?:\s+בכל\s+שאלה)?|נשמח\s+לעמוד\s+לשירותך(?:\s+בכל\s+שאלה)?|אני\s+כאן\s+לכל\s+שאלה(?:\s+נוספת)?|רוצה\s+שאעזור\s+לך\s+בעוד\s+משהו\??|תודה\s+שפנית\s+אלינו|פנייתך\s+חשובה\s+לנו|כדי\s+שאענה\s+לך\s+בצורה\s+הכי\s+מדויקת|סגור\s+לגמרי)[.!😊👍]*)\s*$/;

const EMOJI_RE = /[\p{Extended_Pictographic}\uFE0F]/gu;
const EMOJI_CLUSTER_RE = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;

const TOPIC_SIGNAL_REGEXES: Record<QualityTopicTag, RegExp> = {
  location: /(?:בעלי\s+המלאכה\s+4|google\.com\/maps|maps\.app\.goo\.gl|כתובת\s*:\s*|ניווט\s*:)/i,
  classes: /(?:אימון\s+פונקציונלי|כוח\s+תחנות|טאבאטה|עיצוב\s+ישבן|קיקבוקס|פילאטיס)/i,
  hours: /(?:06:00|08:30|17:30|20:00|13:00|שעות\s+פעילות|ראשון\s+עד\s+שישי|א[׳']\s*[–-]\s*ו[׳']|אימוני\s+בוקר|אימוני\s+ערב)/i,
  pricing: /(?:410\s*₪|385\s*₪|360\s*₪|335\s*₪|450\s*₪|250\s*₪|50\s*₪|מחירון|מחיר(?:ים)?|לחודש)/i,
  trial: /(?:אימון\s+(?:ה)?ניסיון|ניסיון\s+חד[- ]?פעמי|50\s*₪)/i,
  ten_pass: /(?:כרטיסיית\s+10|כרטיסיית\s+כניסות|450\s*₪)/i,
  membership: /(?:UNLIMITED|מנוי\s+(?:חודשי|תלת[- ]?חודשי|חצי[- ]?שנתי|שנתי)|הוראת\s+קבע|335[–-]410|410\s*₪)/i,
  open_gym: /OPEN\s*GYM/i,
  overview: /(?:No\s+Limits\s+(?:הוא\s+)?סטודיו|סטודיו\s+לאימונים)/i,
  schedule: /(?:לוח\s+(?:ה)?אימונים|לוח\s+שבועי|מערכת\s+שעות|ראשון|שני|שלישי|רביעי|חמישי|שישי)/i,
  service: /(?:הקפאה|להקפיא|ביטול|חיוב|החזר|חשבונית|קבלה|נציג\s+אנושי)/i,
  health: /(?:רופא|גורם\s+רפואי|לא\s+לאבחן|כשירות\s+לאימון|הבריאות\s+שלך)/i,
  small_talk: /(?:בכיף|שמח\s+לעזור|בלי\s+לחץ|קח\s+את\s+הזמן|תמיד\s+כאן)/i,
  comparison: /(?:הפרש\s+של|חוסך\s+\d+|לעומת\s+ה)/i,
  registration: /(?:קישור\s+(?:ישיר\s+)?(?:להרשמה|לתשלום)|arboxapp\.com)/i,
};

const LENGTH_BUDGETS: Record<
  ResponseLengthMode,
  { idealMaxChars: number; hardMaxChars: number; maxParagraphs: number; maxListItems: number; maxQuestions: number }
> = {
  SHORT: { idealMaxChars: 190, hardMaxChars: 310, maxParagraphs: 3, maxListItems: 4, maxQuestions: 1 },
  NORMAL: { idealMaxChars: 320, hardMaxChars: 480, maxParagraphs: 4, maxListItems: 5, maxQuestions: 1 },
  DETAILED: { idealMaxChars: 540, hardMaxChars: 740, maxParagraphs: 6, maxListItems: 7, maxQuestions: 1 },
  COMPLETE: { idealMaxChars: 860, hardMaxChars: 1200, maxParagraphs: 9, maxListItems: 12, maxQuestions: 1 },
};

function normalizeWhitespace(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
}

export function countEmojis(text: string): number {
  const matches = text.match(EMOJI_CLUSTER_RE);
  return matches ? matches.length : 0;
}

function stripEmojis(text: string): string {
  return text.replace(EMOJI_RE, '').replace(/  +/g, ' ').trim();
}

function tokenizeHebrew(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );
}

function computeJaccardOverlap(a: string, b: string): number {
  const setA = tokenizeHebrew(a);
  const setB = tokenizeHebrew(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const tok of setA) {
    if (setB.has(tok)) shared += 1;
  }
  const union = setA.size + setB.size - shared;
  return union === 0 ? 0 : shared / union;
}

export function isFullCatalogExplicitlyRequested(userMessage: string): boolean {
  return FULL_CATALOG_REQUEST_RE.test(userMessage.trim());
}

/**
 * Single source of truth determining the target WhatsApp response length mode.
 * Defaults strictly to SHORT or NORMAL. NEVER returns COMPLETE unless explicitly asked.
 */
export function determineResponseLengthMode(
  userMessage: string,
  context?: QualityGateContext
): ResponseLengthMode {
  if (context?.lengthModeOverride) {
    return context.lengthModeOverride;
  }
  const clean = userMessage.trim();
  const resolved = context?.resolved;

  if (resolved?.healthPainLevel && resolved.healthPainLevel !== 'none') {
    return 'NORMAL';
  }
  if (resolved?.isPromptInjectionSuspected || resolved?.isOptOutRequested || resolved?.isBotErrorComplaint) {
    return 'SHORT';
  }
  if (isFullCatalogExplicitlyRequested(clean)) {
    return 'COMPLETE';
  }
  if (JUST_CHECKING_RE.test(clean)) {
    return 'SHORT';
  }
  if (
    resolved?.isMultiQuestion ||
    resolved?.isPlanComparison ||
    DETAILED_REQUEST_RE.test(clean)
  ) {
    return 'DETAILED';
  }
  if (resolved?.toneHint === 'rushed') {
    return 'SHORT';
  }
  if (
    resolved?.isTrialPaymentLinkRequest ||
    resolved?.isLocationTopic ||
    resolved?.isRequestStatusQuery ||
    resolved?.isOutOfScope ||
    /(?:מה\s+הכתובת|איפה\s+אתם|מיקום|שלח\s+קישור|אחשוב\s+על\s+זה|אולי\s+בהמשך)/i.test(clean)
  ) {
    return 'SHORT';
  }
  // Single specific class check (e.g. "יש פילאטיס?") or single plan price ("כמה עולה מנוי חודשי?")
  if (
    (resolved?.detectedPlan && resolved.detectedPlan !== 'cheapest' && clean.length <= 60) ||
    /כמה\s+עולה\s+(?:מנוי\s+(?:חודשי|תלת[- ]?חודשי|חצי[- ]?שנתי|שנתי)|(?:אימון\s+)?ניסיון|כרטיס(?:ייה|יית))/i.test(clean)
  ) {
    return 'SHORT';
  }
  if (
    /(?:^|\s)(?:יש|קיים|עושים|מעבירים)\s+(?:פילאטיס|קיק\s*בוקס|טאבאטה|עיצוב|כוח|פונקציונלי|open\s*gym)/i.test(clean)
  ) {
    return 'SHORT';
  }
  if (MORNING_ONLY_RE.test(clean) || EVENING_ONLY_RE.test(clean)) {
    return 'SHORT';
  }
  if (
    /(?:^|[\s,?!.])(?:כן|לא|סבבה|אחלה|מעולה|תודה|היי|שלום|אהלן|כמה|מתי|איפה)(?:$|[\s,?!.])/i.test(clean) &&
    clean.length <= 28
  ) {
    return 'SHORT';
  }
  if (
    resolved?.isStudioInfoTopic ||
    /(?:פרטים\s+על\s+המקום|ספר\s+לי\s+על|על\s+הסטודיו|איזה\s+אימונים\s+יש|לשמוע\s+(?:קצת\s+)?על|על\s+האימונים)/i.test(clean)
  ) {
    return 'NORMAL';
  }
  if (resolved?.isPricingTopic) {
    // Generic "כמה עולה?" without "כל המחירים" stays NORMAL (concise menu / clarifying)
    return 'NORMAL';
  }
  if (clean.length <= 35 && !clean.includes('?')) {
    return 'SHORT';
  }
  return 'NORMAL';
}

function mapAnsweredTopicsToTags(answered: string[]): QualityTopicTag[] {
  const tags = new Set<QualityTopicTag>();
  for (const raw of answered) {
    const t = raw.toLowerCase();
    if (t.includes('location') || t.includes('address')) tags.add('location');
    if (t.includes('pricing') || t.includes('price')) tags.add('pricing');
    if (t.includes('trial')) tags.add('trial');
    if (t.includes('ten_pass') || t.includes('punch')) tags.add('ten_pass');
    if (t.includes('hour') || t.includes('schedule')) tags.add('hours');
    if (t.includes('class') || t.includes('studio_info')) tags.add('classes');
  }
  return Array.from(tags);
}

/**
 * Computes which topics are allowed, blocked, or already shared for this turn.
 */
export function filterRelevantTopics(
  userMessage: string,
  context?: QualityGateContext
): RelevanceFilterResult {
  const clean = userMessage.trim();
  const resolved = context?.resolved;
  const explicitFullCatalog = isFullCatalogExplicitlyRequested(clean);
  const reask = REASK_EXPLICIT_RE.test(clean);
  const answeredRaw = context?.answeredTopics ?? resolved?.nextState?.answeredTopics ?? [];
  const alreadySharedTopics = reask ? [] : mapAnsweredTopicsToTags(answeredRaw);

  if (context?.shownFullPricing && !reask) {
    if (!alreadySharedTopics.includes('pricing')) alreadySharedTopics.push('pricing');
  }

  const requested = new Set<QualityTopicTag>();
  const blocked = new Set<QualityTopicTag>();

  if (resolved?.healthPainLevel && resolved.healthPainLevel !== 'none') {
    return {
      requestedTopics: ['health'],
      allowedTopics: ['health', 'service'],
      blockedTopics: ['pricing', 'trial', 'membership', 'ten_pass'],
      alreadySharedTopics,
      explicitFullCatalog: false,
      reason: 'health_safety_priority',
    };
  }

  if (resolved?.isPersonalTrainingHandoff) {
    return {
      requestedTopics: ['service'],
      allowedTopics: ['service'],
      blockedTopics: ['pricing', 'trial', 'membership', 'ten_pass', 'hours', 'open_gym'],
      alreadySharedTopics,
      explicitFullCatalog: false,
      reason: 'personal_training_handoff_priority',
    };
  }

  if (resolved?.isGirlsFitnessTopic) {
    return {
      requestedTopics: ['overview', 'pricing', 'schedule', 'trial', 'location'],
      allowedTopics: ['overview', 'pricing', 'schedule', 'trial', 'location', 'service', 'membership'],
      blockedTopics: ['ten_pass', 'open_gym'],
      alreadySharedTopics,
      explicitFullCatalog: false,
      reason: 'girls_fitness_isolated_context',
    };
  }

  if (JUST_CHECKING_RE.test(clean) && !resolved?.isPricingTopic && !resolved?.isLocationTopic) {
    return {
      requestedTopics: ['small_talk'],
      allowedTopics: ['small_talk', 'overview'],
      blockedTopics: ['pricing', 'trial', 'membership', 'ten_pass', 'hours', 'location', 'open_gym'],
      alreadySharedTopics,
      explicitFullCatalog: false,
      reason: 'low_pressure_just_checking',
    };
  }

  if (explicitFullCatalog) {
    return {
      requestedTopics: ['overview', 'classes', 'hours', 'pricing', 'membership', 'ten_pass', 'trial', 'location', 'open_gym'],
      allowedTopics: ['overview', 'classes', 'hours', 'pricing', 'membership', 'ten_pass', 'trial', 'location', 'open_gym', 'schedule', 'comparison', 'registration'],
      blockedTopics: [],
      alreadySharedTopics: [],
      explicitFullCatalog: true,
      reason: 'explicit_full_catalog_requested',
    };
  }

  if (
    resolved?.isAffirmative &&
    (resolved.activePendingAction?.type === 'send_discounted_plans' ||
      resolved.activePendingAction?.type === 'send_pricing_menu')
  ) {
    return {
      requestedTopics: ['pricing', 'membership'],
      allowedTopics: ['pricing', 'membership', 'ten_pass', 'trial', 'comparison'],
      blockedTopics: ['hours', 'location', 'open_gym'],
      alreadySharedTopics: [],
      explicitFullCatalog: resolved.activePendingAction.type === 'send_pricing_menu',
      reason: 'confirmed_pending_pricing_action',
    };
  }

  const asksPricing =
    Boolean(resolved?.isPricingTopic || resolved?.isCheaperPlanRequest || resolved?.isFullCatalogRequest) ||
    /(?:כמה\s+עולה|מחיר|עלות|מחירון|כמה\s+זה|כסף|תשלום|יותר\s+זול|מוזל)/i.test(clean);
  const asksLocation =
    Boolean(resolved?.isLocationTopic) ||
    /(?:איפה|כתובת|מיקום|להגיע|איך\s+מגיעים|גדרה)/i.test(clean);
  const asksHours =
    Boolean(resolved?.isScheduleTopic) ||
    /(?:שעות|מתי|לו["״׳']?ז|לוח|בוקר|ערב|שישי|פתוח)/i.test(clean);
  const asksClasses =
    /(?:אימונים|שיעורים|פילאטיס|קיק\s*בוקס|טאבאטה|עיצוב|פונקציונלי|כוח|open\s*gym)/i.test(clean);
  const asksTrial =
    Boolean(resolved?.isTrialPaymentLinkRequest || resolved?.isTrialOrBooking) ||
    /(?:ניסיון|להירשם|קישור|להתחיל)/i.test(clean);
  const asksOverview =
    /(?:פרטים\s+על\s+המקום|ספר\s+לי\s+על|על\s+הסטודיו|מה\s+זה\s+no\s*limits|מי\s+אתם)/i.test(clean) ||
    resolved?.studioInfoSubType === 'overview' ||
    resolved?.studioInfoSubType === 'unique';
  const asksService =
    Boolean(resolved?.existingServiceTopic || resolved?.serviceIssueType || resolved?.privacyRequest || resolved?.isRequestStatusQuery);

  if (asksService) requested.add('service');
  if (asksPricing) requested.add('pricing');
  if (asksLocation) requested.add('location');
  if (asksHours) {
    requested.add('hours');
    requested.add('schedule');
  }
  if (asksClasses) requested.add('classes');
  if (asksTrial) {
    requested.add('trial');
    requested.add('registration');
  }
  if (asksOverview) requested.add('overview');
  if (resolved?.detectedPlan === 'ten_pass') requested.add('ten_pass');
  if (resolved?.detectedPlan && ['monthly', 'quarterly', 'half_year', 'annual'].includes(resolved.detectedPlan)) {
    requested.add('membership');
  }
  if (resolved?.isPlanComparison) requested.add('comparison');
  if (/open\s*gym|אופן\s*ג'?ים/i.test(clean)) requested.add('open_gym');

  if (requested.size === 0) {
    requested.add('small_talk');
    requested.add('overview');
  }

  const allowed = new Set<QualityTopicTag>(requested);
  if (requested.has('overview')) {
    allowed.add('classes');
    // Crucial: "אשמח לפרטים על המקום והאימונים" must NOT dump pricing, trial, ten_pass, or full hours!
    if (!asksPricing) {
      blocked.add('pricing');
      blocked.add('ten_pass');
      blocked.add('membership');
    }
    if (!asksTrial) blocked.add('trial');
    if (!asksHours) blocked.add('hours');
    if (!/open\s*gym|אופן\s*ג'?ים/i.test(clean)) blocked.add('open_gym');
  }

  if (asksPricing && !asksHours && !asksClasses && !asksLocation) {
    blocked.add('hours');
    blocked.add('location');
    if (
      !resolved?.isPlanComparison &&
      resolved?.detectedPlan &&
      resolved.detectedPlan !== 'all' &&
      resolved.detectedPlan !== 'cheapest'
    ) {
      if (resolved.detectedPlan !== 'ten_pass') blocked.add('ten_pass');
      if (resolved.detectedPlan !== 'trial') blocked.add('trial');
    }
  }

  if (asksClasses && !asksPricing && !asksLocation && !asksTrial) {
    blocked.add('pricing');
    blocked.add('ten_pass');
    blocked.add('membership');
    blocked.add('trial');
    blocked.add('location');
  }

  if (asksHours && !asksPricing && !asksLocation && !asksTrial) {
    blocked.add('pricing');
    blocked.add('ten_pass');
    blocked.add('membership');
    blocked.add('trial');
    blocked.add('location');
  }

  if (asksLocation && !asksPricing && !asksHours && !asksClasses) {
    blocked.add('pricing');
    blocked.add('hours');
    blocked.add('classes');
    blocked.add('ten_pass');
    blocked.add('membership');
  }

  if (asksService && !asksPricing) {
    blocked.add('pricing');
    blocked.add('trial');
    blocked.add('membership');
  }

  return {
    requestedTopics: Array.from(requested),
    allowedTopics: Array.from(allowed),
    blockedTopics: Array.from(blocked),
    alreadySharedTopics,
    explicitFullCatalog: false,
    reason: requested.has('overview') && !asksPricing
      ? 'progressive_disclosure_overview_no_catalog_dump'
      : 'focused_topic_filter',
  };
}

/**
 * Simulates WhatsApp mobile bubble wrapping at narrow screen widths (320–430px).
 * Hebrew chars at ~14.5px inside an ~82% width bubble fit roughly widthPx * 0.105 chars/line.
 */
export function simulateWhatsAppNarrowWrap(
  text: string,
  widthPx: number = 360
): WhatsAppWrapSimulation {
  const safeWidth = Math.max(280, Math.min(480, Math.round(widthPx)));
  // Typical WhatsApp chat bubble holds ~78–82% of viewport width minus 20px padding
  const innerBubblePx = Math.max(180, safeWidth * 0.8 - 20);
  const charsPerLine = Math.max(22, Math.floor(innerBubblePx / 7.2));

  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  let totalWrappedLines = 0;
  let maxVisualLinesInParagraph = 0;
  let fillSum = 0;
  let lineCountForFill = 0;

  for (const para of paragraphs) {
    let paraLines = 0;
    const rawLines = para.split('\n');
    for (const rawLine of rawLines) {
      const line = rawLine.trim();
      if (!line) continue;
      // Ignore long URL length distortion when calculating readable prose fill
      const proseLine = line.replace(/https?:\/\/\S+/g, '[קישור]').trim();
      const visualCount = Math.max(1, Math.ceil(proseLine.length / charsPerLine));
      paraLines += visualCount;
      const lastLineLen = proseLine.length % charsPerLine || proseLine.length;
      fillSum += Math.min(1, lastLineLen / charsPerLine);
      lineCountForFill += 1;
    }
    totalWrappedLines += paraLines;
    if (paraLines > maxVisualLinesInParagraph) maxVisualLinesInParagraph = paraLines;
  }

  return {
    widthPx: safeWidth,
    charsPerLine,
    wrappedLines: totalWrappedLines,
    maxVisualLinesInParagraph,
    hasDenseWall: maxVisualLinesInParagraph >= 6,
    averageLineFill: lineCountForFill > 0 ? Number((fillSum / lineCountForFill).toFixed(2)) : 0,
  };
}

function detectTopicsInText(text: string): QualityTopicTag[] {
  const found: QualityTopicTag[] = [];
  const withoutTrailingOfferQuestion = text
    .replace(/\n{1,2}(?:רוצה\s+לשמוע\s+על|מה\s+הכי\s+מעניין\s+אותך|במה\s+תרצה\s+להתמקד)[^?\n]{0,90}\?\s*$/u, '')
    .trim();
  const prose = withoutTrailingOfferQuestion
    .replaceAll(TRIAL_PAYMENT_URL, '')
    .replace(/https?:\/\/(?:www\.)?google\.com\/maps[^\s<>)"']*/gi, '');
  for (const [tag, re] of Object.entries(TOPIC_SIGNAL_REGEXES) as Array<[QualityTopicTag, RegExp]>) {
    if (re.test(prose)) {
      found.push(tag);
    }
  }
  return found;
}

function isBulletLine(line: string): boolean {
  return /^(?:[•\-–*]|\d+[.)])\s+/.test(line.trim());
}

function splitCrammedPipeLine(line: string): string[] {
  if (!line.includes('|')) return [line];
  const segments = line.split(/\s*\|\s*/).map((s) => s.trim()).filter(Boolean);
  if (segments.length < 3) return [line];
  const firstRaw = segments[0];
  const colonIdx = firstRaw.indexOf(':');
  // Preserve leading label like "מחירים:" on its own header line
  const out: string[] = [];
  if (firstRaw.startsWith('•')) {
    out.push(...segments.map((s) => `• ${s.replace(/^[•\-–*]\s*/, '').trim()}`));
    return out;
  }
  if (colonIdx > 0 && colonIdx < 40 && segments.slice(1).some((s) => s.includes('₪') || s.includes(':'))) {
    const label = firstRaw.slice(0, colonIdx).trim();
    const restFirst = firstRaw.slice(colonIdx + 1).trim();
    out.push(`${label}:`);
    if (restFirst) out.push(`• ${restFirst}`);
    for (const seg of segments.slice(1)) {
      out.push(`• ${seg.replace(/^[•\-–*]\s*/, '').trim()}`);
    }
    return out;
  }
  return segments.map((s) => `• ${s.replace(/^[•\-–*]\s*/, '').trim()}`);
}

function splitLongProseParagraph(para: string, maxChars: number): string {
  if (para.length <= maxChars || para.includes('\n')) return para;
  // Don't split URLs or single short lines
  if (/https?:\/\//.test(para) && para.replace(/https?:\/\/\S+/g, '').trim().length < maxChars) {
    return para;
  }
  const sentences = para.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [para];
  if (sentences.length < 2) return para;

  const chunks: string[] = [];
  let current = '';
  for (const sent of sentences) {
    if (!current) {
      current = sent;
    } else if ((current + ' ' + sent).length <= maxChars) {
      current += ' ' + sent;
    } else {
      chunks.push(current);
      current = sent;
    }
  }
  if (current) chunks.push(current);
  return chunks.join('\n\n');
}

function extractBulletDedupeKey(line: string): string {
  return line
    .replace(/^[•\-–*]\s*/, '')
    .replace(EMOJI_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isSentenceMatchingBlockedTopic(
  text: string,
  blockedTopics: QualityTopicTag[],
  explicitFullCatalog: boolean
): boolean {
  if (explicitFullCatalog || blockedTopics.length === 0) return false;
  // Never strip safety/health/URL-critical lines
  if (/רופא|גורם\s+רפואי|חירום|arboxapp\.com/.test(text)) return false;

  for (const topic of blockedTopics) {
    if (topic === 'pricing' && /(?:410|385|360|335|450)\s*₪|אפשרויות\s+הצטרפות|מחירון|מחירים/.test(text)) {
      return true;
    }
    if (topic === 'ten_pass' && /כרטיסיית\s+10|450\s*₪/.test(text)) {
      return true;
    }
    if (topic === 'trial' && /אימון\s+(?:ה)?ניסיון.*50\s*₪|50\s*₪/.test(text)) {
      return true;
    }
    if (topic === 'membership' && /UNLIMITED.*(?:335|360|385|410)|מנויי\s+UNLIMITED/.test(text)) {
      return true;
    }
    if (topic === 'open_gym' && /^\s*•?\s*OPEN\s*GYM\b/i.test(text)) {
      return true;
    }
    if (topic === 'hours' && /(?:06:00|08:30|17:30|20:00|13:00)/.test(text) && !/ביום|ב(?:ראשון|שני|שלישי|רביעי|חמישי|שישי)/.test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * Formats text cleanly for mobile WhatsApp reading:
 * - Short airy paragraphs (1 idea per paragraph)
 * - No crammed pipe-delimited price lines
 * - No redundant robotic headers ("פרטים נוספים:")
 * - Caps emojis (0–2 max; 0 for serious/frustrated/rushed/opt-out) and removes emoji spam on bullets
 * - Deduplicates repeated list items
 * - Preserves official URLs, verified prices, and health/safety disclaimers intact
 */
export function formatForWhatsAppMobile(
  rawText: string,
  options?: {
    lengthMode?: ResponseLengthMode;
    maxEmojis?: number;
    maxListItems?: number;
    blockedTopics?: QualityTopicTag[];
    explicitFullCatalog?: boolean;
    preserveExactSafetyText?: boolean;
  }
): { text: string; transformations: string[] } {
  const transformations: string[] = [];
  let text = rawText.replace(/\r\n/g, '\n').trim();
  if (!text) return { text: '', transformations };

  const lengthMode = options?.lengthMode ?? 'NORMAL';
  const maxEmojis = options?.maxEmojis ?? (lengthMode === 'SHORT' ? 1 : 2);
  const maxListItems = options?.maxListItems ?? LENGTH_BUDGETS[lengthMode].maxListItems;
  const blockedTopics = options?.blockedTopics ?? [];
  const explicitFullCatalog = Boolean(options?.explicitFullCatalog);
  const preserveSafety = Boolean(options?.preserveExactSafetyText);

  // 1. Strip robotic headers like "פרטים נוספים:" or "כל מה שצריך לדעת:"
  for (const headerRe of ROBOTIC_HEADER_PATTERNS) {
    const next = text.replace(headerRe, '').trim();
    if (next !== text) {
      text = next;
      transformations.push('removed_robotic_header');
    }
  }

  // 2. Strip robotic closing filler
  if (!preserveSafety) {
    const strippedCloser = text.replace(ROBOTIC_CLOSER_RE, '').trim();
    if (strippedCloser && strippedCloser !== text) {
      text = strippedCloser;
      transformations.push('removed_robotic_closer');
    }
  }

  // 3. Expand crammed pipe-delimited lines into readable vertical bullets
  const rawLines = text.split('\n');
  const expandedLines: string[] = [];
  for (const line of rawLines) {
    const split = splitCrammedPipeLine(line);
    if (split.length > 1) {
      transformations.push('expanded_crammed_pipe_line');
    }
    expandedLines.push(...split);
  }
  text = expandedLines.join('\n');

  // 4. Clean list items: normalize bullet prefix, remove trailing emoji-after-every-bullet, dedupe, and enforce list cap
  const linesAfterPipe = text.split('\n');
  const cleanedLines: string[] = [];
  const seenBullets = new Set<string>();
  let bulletCount = 0;
  let emojiBulletCount = 0;
  for (const ln of linesAfterPipe) {
    if (isBulletLine(ln) && countEmojis(ln) > 0) emojiBulletCount += 1;
  }
  const stripBulletEmojis = emojiBulletCount >= 2;

  for (const rawLine of linesAfterPipe) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      cleanedLines.push('');
      continue;
    }
    if (isBulletLine(trimmed)) {
      let body = trimmed.replace(/^[•\-–*]\s*/, '');
      if (stripBulletEmojis) {
        const noEmoji = stripEmojis(body);
        if (noEmoji !== body) {
          body = noEmoji;
          transformations.push('stripped_bullet_emoji_spam');
        }
      }
      // Drop blocked-topic bullets unless full catalog requested
      if (!preserveSafety && isSentenceMatchingBlockedTopic(body, blockedTopics, explicitFullCatalog)) {
        transformations.push('filtered_blocked_topic_bullet');
        continue;
      }
      const dedupeKey = extractBulletDedupeKey(body);
      if (dedupeKey && seenBullets.has(dedupeKey)) {
        transformations.push('deduped_list_item');
        continue;
      }
      seenBullets.add(dedupeKey);
      bulletCount += 1;
      if (!explicitFullCatalog && !preserveSafety && bulletCount > maxListItems) {
        transformations.push('trimmed_excess_list_items');
        continue;
      }
      cleanedLines.push(`• ${body}`);
    } else {
      cleanedLines.push(trimmed);
    }
  }
  text = cleanedLines.join('\n');

  // 5. Remove trailing orphaned heading if all its bullets got filtered
  text = text.replace(/\n{0,2}[^\n]*:\s*$/u, (match) => {
    if (/https?:/.test(match)) return match;
    if (match.trim().length <= 45) {
      transformations.push('removed_orphaned_list_header');
      return '';
    }
    return match;
  }).trim();

  // 6. Break dense prose paragraphs into short airy WhatsApp chunks
  if (!preserveSafety) {
    const maxParaLen = lengthMode === 'SHORT' ? 190 : 210;
    const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    const brokenParas = paras.map((p) => {
      if (isBulletLine(p) || p.split('\n').some((ln) => isBulletLine(ln))) return p;
      const broken = splitLongProseParagraph(p, maxParaLen);
      if (broken !== p) transformations.push('split_dense_paragraph');
      return broken;
    });
    text = brokenParas.join('\n\n');
  }

  // 7. Enforce separate spacing before a final standalone follow-up question when preceded by bullets
  text = text.replace(/((?:^|\n)• [^\n]+)\n([^•\n][^?\n]{6,90}\?)\s*$/u, '$1\n\n$2');

  // 8. Cap total emoji count across entire message (never leave 4+ emojis)
  if (!preserveSafety) {
    let seenEmojis = 0;
    const beforeEmojiCap = text;
    text = text.replace(EMOJI_CLUSTER_RE, (m) => {
      seenEmojis += 1;
      return seenEmojis <= maxEmojis ? m : '';
    });
    if (text !== beforeEmojiCap) {
      text = text.replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').trim();
      transformations.push('capped_emojis');
    }
  }

  // 9. Normalize multiple blank lines and trailing spaces
  const normalized = text
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    text: normalized,
    transformations: Array.from(new Set(transformations)),
  };
}

/**
 * Computes all 6 real, numeric WhatsApp communication quality scores (0–100).
 */
export function analyzeResponseQuality(
  reply: string,
  context?: QualityGateContext
): ResponseQualityAnalysis {
  const clean = reply.trim();
  const userMessage = context?.userMessage ?? '';
  const lengthMode = determineResponseLengthMode(userMessage, context);
  const relevance = filterRelevantTopics(userMessage, context);
  const budget = LENGTH_BUDGETS[lengthMode];
  const prevReplies = (context?.previousBotReplies ?? context?.resolved?.nextState?.lastBotReplies ?? [])
    .map((r) => r.trim())
    .filter(Boolean);

  const lines = clean ? clean.split('\n').map((l) => l.trim()).filter(Boolean) : [];
  const paragraphs = clean ? clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean) : [];
  const bulletLines = lines.filter(isBulletLine);
  const dedupeSet = new Set(bulletLines.map(extractBulletDedupeKey));
  const hasDuplicateListItems = bulletLines.length > dedupeSet.size;
  const emojiCount = countEmojis(clean);
  const emojiBulletLines = bulletLines.filter((l) => countEmojis(l) > 0).length;
  const hasEmojiPerBullet = bulletLines.length >= 2 && emojiBulletLines >= Math.ceil(bulletLines.length * 0.7);
  const hasHeaderSpam = ROBOTIC_HEADER_INLINE_RE.test(clean);
  const hasCrammedPipeLine = lines.some((l) => (l.match(/\|/g) ?? []).length >= 2);
  const hasRoboticCloser = ROBOTIC_CLOSER_RE.test(clean);

  const proseWithoutUrls = clean
    .replaceAll(TRIAL_PAYMENT_URL, '')
    .replace(/https?:\/\/(?:www\.)?google\.com\/maps[^\s<>)"']*/gi, '');
  const priceMentions = (proseWithoutUrls.match(/\d{2,4}\s*₪/g) ?? []).length;
  const questionCount = (proseWithoutUrls.match(/\?/g) ?? []).length;
  const maxParagraphChars = paragraphs.reduce((m, p) => Math.max(m, p.replace(/https?:\/\/\S+/g, '[קישור]').length), 0);
  const maxLineChars = lines.reduce((m, l) => Math.max(m, l.replace(/https?:\/\/\S+/g, '[קישור]').length), 0);

  const topicsFound = detectTopicsInText(clean);
  const distinctCoreTopics = topicsFound.filter((t) =>
    ['location', 'classes', 'hours', 'pricing', 'trial', 'ten_pass', 'membership', 'open_gym', 'service'].includes(t)
  );
  const hasMultiTopicParagraph = paragraphs.some((p) => {
    const t = detectTopicsInText(p).filter((x) => ['location', 'classes', 'hours', 'pricing', 'ten_pass', 'membership'].includes(x));
    return t.length >= 3 && !p.includes('\n•');
  });

  const unrequestedTopicHits = relevance.explicitFullCatalog
    ? []
    : distinctCoreTopics.filter((t) => relevance.blockedTopics.includes(t));

  const wrap320 = simulateWhatsAppNarrowWrap(clean, 320);
  const wrap360 = simulateWhatsAppNarrowWrap(clean, 360);

  const overlapWithLastReply =
    prevReplies.length > 0 ? computeJaccardOverlap(prevReplies[prevReplies.length - 1], clean) : 0;
  const maxRecentOverlap = prevReplies
    .slice(-3)
    .reduce((mx, r) => Math.max(mx, computeJaccardOverlap(r, clean)), 0);

  const wordCount = proseWithoutUrls.split(/\s+/).filter(Boolean).length;
  const issues: string[] = [];

  // 1. Response Length Score (0–100)
  let response_length_score = 100;
  if (!clean) {
    response_length_score = 0;
    issues.push('empty_response');
  } else if (clean.length > budget.hardMaxChars) {
    response_length_score -= Math.min(60, 28 + Math.round((clean.length - budget.hardMaxChars) / 14));
    issues.push(`too_long_for_${lengthMode.toLowerCase()}`);
  } else if (clean.length > budget.idealMaxChars) {
    const excessRatio = (clean.length - budget.idealMaxChars) / Math.max(1, budget.hardMaxChars - budget.idealMaxChars);
    response_length_score -= Math.round(excessRatio * 20);
  }
  if (paragraphs.length > budget.maxParagraphs + 1) {
    response_length_score -= 10;
    issues.push('too_many_paragraphs');
  }
  response_length_score = Math.max(0, Math.min(100, response_length_score));

  // 2. Relevance Score (0–100)
  let relevance_score = 100;
  if (!clean) {
    relevance_score = 0;
  } else {
    if (unrequestedTopicHits.length > 0) {
      relevance_score -= Math.min(65, unrequestedTopicHits.length * 18);
      issues.push(`unrequested_topics:${unrequestedTopicHits.join(',')}`);
    }
    if (!relevance.explicitFullCatalog && priceMentions >= 4 && !relevance.requestedTopics.includes('pricing')) {
      relevance_score -= 25;
      issues.push('unrequested_full_pricing_dump');
    }
    if (
      !relevance.explicitFullCatalog &&
      relevance.requestedTopics.includes('overview') &&
      !relevance.requestedTopics.includes('pricing') &&
      /410|385|360|335/.test(proseWithoutUrls)
    ) {
      relevance_score -= 20;
      issues.push('overview_leaked_membership_prices');
    }
  }
  relevance_score = Math.max(0, Math.min(100, relevance_score));

  // 3. Readability Score (0–100)
  let readability_score = 100;
  if (!clean) {
    readability_score = 0;
  } else {
    if (maxParagraphChars > 260) {
      readability_score -= Math.min(35, 16 + Math.round((maxParagraphChars - 260) / 25));
      issues.push('dense_paragraph');
    }
    if (wrap360.hasDenseWall) {
      readability_score -= 20;
      issues.push('mobile_wall_at_360px');
    } else if (wrap320.hasDenseWall) {
      readability_score -= 8;
      issues.push('tight_paragraph_at_320px');
    }
    if (hasCrammedPipeLine) {
      readability_score -= 18;
      issues.push('crammed_pipe_line');
    }
    if (hasHeaderSpam) {
      readability_score -= 12;
      issues.push('robotic_header_spam');
    }
    if (hasEmojiPerBullet) {
      readability_score -= 14;
      issues.push('emoji_after_every_bullet');
    }
    if (emojiCount > 3) {
      readability_score -= Math.min(20, (emojiCount - 2) * 7);
      issues.push('too_many_emojis');
    }
    if (hasDuplicateListItems) {
      readability_score -= 15;
      issues.push('duplicate_list_items');
    }
    if (!relevance.explicitFullCatalog && bulletLines.length > budget.maxListItems + 1) {
      readability_score -= 12;
      issues.push('list_too_long');
    }
    if (hasRoboticCloser) {
      readability_score -= 8;
      issues.push('robotic_closer');
    }
  }
  readability_score = Math.max(0, Math.min(100, readability_score));

  // 4. Information Density Score (100 = ideal airy balance; lower = overloaded)
  let information_density_score = 100;
  if (!clean) {
    information_density_score = 0;
  } else {
    if (!relevance.explicitFullCatalog && distinctCoreTopics.length >= 4 && paragraphs.length <= 2) {
      information_density_score -= 38;
      issues.push('overloaded_single_message_topics');
    } else if (!relevance.explicitFullCatalog && distinctCoreTopics.length >= 5) {
      information_density_score -= 28;
      issues.push('too_many_topics_at_once');
    }
    if (hasMultiTopicParagraph) {
      information_density_score -= 26;
      issues.push('mixed_topics_in_one_paragraph');
    }
    if (questionCount >= 2 && lengthMode !== 'COMPLETE') {
      information_density_score -= 14;
      issues.push('multiple_followup_questions');
    }
    if (!relevance.explicitFullCatalog && priceMentions >= 5 && lengthMode === 'SHORT') {
      information_density_score -= 28;
      issues.push('price_overload_in_short_mode');
    }
    if (maxLineChars > 180 && bulletLines.length === 0) {
      information_density_score -= 15;
      issues.push('overlong_unbroken_line');
    }
  }
  information_density_score = Math.max(0, Math.min(100, information_density_score));

  // 5. Redundancy Score (100 = fresh / non-repetitive)
  let redundancy_score = 100;
  if (maxRecentOverlap >= 0.85) {
    redundancy_score -= 55;
    issues.push('verbatim_or_near_duplicate_reply');
  } else if (maxRecentOverlap >= 0.65) {
    redundancy_score -= 28;
    issues.push('high_overlap_with_recent_reply');
  }
  const repeatedAlreadyShared = relevance.alreadySharedTopics.filter((t) =>
    distinctCoreTopics.includes(t) && t !== 'overview' && t !== 'small_talk'
  );
  if (repeatedAlreadyShared.length >= 2) {
    redundancy_score -= 22;
    issues.push(`repeated_already_shared:${repeatedAlreadyShared.join(',')}`);
  }
  if (hasDuplicateListItems) {
    redundancy_score -= 15;
  }
  redundancy_score = Math.max(0, Math.min(100, redundancy_score));

  // 6. Topic Consistency Score (0–100)
  let topic_consistency_score = 100;
  if (unrequestedTopicHits.length >= 2) {
    topic_consistency_score -= Math.min(60, unrequestedTopicHits.length * 16);
  } else if (unrequestedTopicHits.length === 1) {
    topic_consistency_score -= 14;
  }
  if (hasMultiTopicParagraph) {
    topic_consistency_score -= 16;
  }
  if (
    relevance.requestedTopics.includes('small_talk') &&
    !relevance.requestedTopics.includes('pricing') &&
    /410|385|360|335|450/.test(proseWithoutUrls)
  ) {
    topic_consistency_score -= 30;
    issues.push('sales_dump_on_casual_message');
  }
  topic_consistency_score = Math.max(0, Math.min(100, topic_consistency_score));

  const overall_score = Math.round(
    relevance_score * 0.22 +
      readability_score * 0.24 +
      information_density_score * 0.2 +
      response_length_score * 0.14 +
      redundancy_score * 0.1 +
      topic_consistency_score * 0.1
  );

  const passed =
    overall_score >= 72 &&
    relevance_score >= 65 &&
    readability_score >= 65 &&
    information_density_score >= 60 &&
    !issues.includes('empty_response');

  let recommendedAction: ResponseQualityAnalysis['recommendedAction'] = 'pass';
  if (!clean) {
    recommendedAction = 'fallback_safe';
  } else if (!passed) {
    if (issues.some((i) => i.startsWith('too_long') || i.includes('unrequested') || i.includes('overload'))) {
      recommendedAction = 'trim';
    } else if (issues.some((i) => i.includes('wall') || i.includes('pipe') || i.includes('paragraph') || i.includes('emoji'))) {
      recommendedAction = 'reformat';
    } else {
      recommendedAction = 'trim';
    }
  }

  return {
    lengthMode,
    relevance_score,
    readability_score,
    information_density_score,
    response_density_score: information_density_score,
    redundancy_score,
    response_length_score,
    topic_consistency_score,
    overall_score,
    passed,
    recommendedAction,
    issues: Array.from(new Set(issues)),
    metrics: {
      charCount: clean.length,
      wordCount,
      lineCount: lines.length,
      paragraphCount: paragraphs.length,
      maxParagraphChars,
      maxLineChars,
      listItemCount: bulletLines.length,
      emojiCount,
      questionCount,
      priceMentions,
      topicCount: distinctCoreTopics.length,
      unrequestedTopicHits,
      hasHeaderSpam,
      hasCrammedPipeLine,
      hasMultiTopicParagraph,
      hasEmojiPerBullet,
      hasDuplicateListItems,
      hasRoboticCloser,
      wallRiskAt320: wrap320.hasDenseWall,
      wallRiskAt360: wrap360.hasDenseWall,
      overlapWithLastReply: Number(overlapWithLastReply.toFixed(2)),
    },
  };
}

/**
 * Decides whether a response should be split into 2 WhatsApp messages.
 * Default is strictly 1 crisp message; splits ONLY for long multi-topic COMPLETE/DETAILED replies.
 */
export function decideMultiPartSplit(
  text: string,
  lengthMode: ResponseLengthMode
): MultiPartDecision {
  const clean = text.trim();
  if (!clean || lengthMode === 'SHORT' || lengthMode === 'NORMAL' || clean.length <= 560) {
    return {
      shouldSplit: false,
      parts: clean ? [clean] : [],
      reason: 'single_crisp_message_default',
    };
  }
  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (paragraphs.length < 3) {
    return {
      shouldSplit: false,
      parts: [clean],
      reason: 'insufficient_topic_boundaries',
    };
  }
  const targetHalf = Math.floor(clean.length / 2);
  let acc = 0;
  let splitIdx = 1;
  for (let i = 0; i < paragraphs.length - 1; i++) {
    acc += paragraphs[i].length + 2;
    if (acc >= targetHalf) {
      splitIdx = i + 1;
      break;
    }
  }
  const part1 = paragraphs.slice(0, splitIdx).join('\n\n').trim();
  const part2 = paragraphs.slice(splitIdx).join('\n\n').trim();
  if (!part1 || !part2 || part1.length < 100 || part2.length < 80) {
    return {
      shouldSplit: false,
      parts: [clean],
      reason: 'unbalanced_split_avoided',
    };
  }
  return {
    shouldSplit: true,
    parts: [part1, part2],
    reason: 'long_complete_or_detailed_multi_topic_split',
  };
}

const ROBOTIC_OPENERS_RE =
  /^(?:(?:שלום\s+רב|שלום\s+וברוכים\s+הבאים|ברוכים\s+הבאים|בהחלט|כמובן|אני\s+שמח\s+לעזור|שמח\s+מאוד\s+לעזור|מעולה\s+שפנית\s+אלינו|תודה\s+רבה\s+שפנית\s+אלינו|תודה\s+שפנית\s+אלינו|איזה\s+כיף\s+שפנית\s+אלינו|ברוך\s+הבא\s+למערכת)[!.,—\-:\s😊👋💪😄]*)+/u;

const OVERUSED_OPENER_TOKEN_RE = /^(בטח|בשמחה|מעולה|כמובן|בהחלט)[!.,—\-:\s😊🙂👋💪😄]+/u;

const ROBOTIC_CLOSERS_SOFT_RE =
  /(?:\s*(?:אני\s+כאן\s+לכל\s+שאלה(?:\s+נוספת)?|אשמח\s+לעמוד\s+לרשותך(?:\s+בכל\s+שאלה)?|נשמח\s+לעמוד\s+לשירותך(?:\s+בכל\s+שאלה)?|תמיד\s+כאן\s+לשירותך|רוצה\s+שאעזור\s+לך\s+בעוד\s+משהו\??|במה\s+עוד\s+אפשר\s+לעזור\??|פנייתך\s+חשובה\s+לנו|נשמח\s+לראות\s+אותך\s+בסטודיו)[.!😊👍📍]*)\s*$/u;

const INTERNAL_TECH_LEAK_RE =
  /\b(?:Arbox|SQLite|API\s+Error|Fetch\s+Failed|Timeout|Stack\s*Trace|system_instruction|GEMINI_API_KEY|prompt\s+injection)\b/i;

const CANONICAL_NIS_VALUES = new Set([45, 50, 75, 25, 250, 335, 360, 385, 410, 450, 1155, 2160, 4020, 4920, 150, 300, 900]);

export interface ResponseStrategyPlan {
  lengthMode: ResponseLengthMode;
  targetSentences: '1' | '1-2' | '2-3' | 'structured';
  maxEmojis: number;
  allowOpener: boolean;
  allowFollowUpQuestion: boolean;
  toneDirective: string;
  relevantTopics: QualityTopicTag[];
  blockedTopics: QualityTopicTag[];
  alreadySharedTopics: QualityTopicTag[];
}

/**
 * Separates understanding, fact relevance, length selection, tone calibration,
 * and opener/closer discipline BEFORE phrasing is generated or sent.
 */
export function planResponseStrategy(
  userMessage: string,
  context?: QualityGateContext
): ResponseStrategyPlan {
  const lengthMode = determineResponseLengthMode(userMessage, context);
  const relevance = filterRelevantTopics(userMessage, context);
  const tone = context?.resolved?.toneHint ?? 'neutral';
  const emotionalTone = context?.resolved?.situation?.emotionalTone;

  const isSensitiveOrNegative =
    tone === 'frustrated' ||
    tone === 'disappointed' ||
    tone === 'serious' ||
    tone === 'rushed' ||
    emotionalTone === 'angry' ||
    emotionalTone === 'frustrated' ||
    emotionalTone === 'dissatisfied' ||
    Boolean(context?.resolved?.isOptOutRequested) ||
    Boolean(context?.resolved?.isClosingOrDecline);

  const isCasualOrClosing =
    Boolean(context?.resolved?.isClosingOrDecline) ||
    Boolean(context?.resolved?.isOptOutRequested) ||
    Boolean(context?.resolved?.isEmojiOnly) ||
    JUST_CHECKING_RE.test(userMessage.trim());

  const isSimpleFact =
    lengthMode === 'SHORT' &&
    !context?.resolved?.isMultiQuestion &&
    (relevance.requestedTopics.includes('location') ||
      relevance.requestedTopics.includes('pricing') ||
      relevance.requestedTopics.includes('ten_pass'));

  const maxEmojis = isSensitiveOrNegative ? 0 : lengthMode === 'SHORT' ? 1 : 2;
  const targetSentences: ResponseStrategyPlan['targetSentences'] =
    lengthMode === 'SHORT'
      ? isSimpleFact
        ? '1'
        : '1-2'
      : lengthMode === 'NORMAL'
        ? '2-3'
        : 'structured';

  const toneDirective =
    tone === 'frustrated' || emotionalTone === 'angry' || emotionalTone === 'frustrated'
      ? 'רגוע, מכבד ואמפתי - בלי ויכוח, בלי ציניות ובלי אימוג׳ים'
      : tone === 'disappointed' || emotionalTone === 'dissatisfied'
        ? 'מכיל וכנה - בלי ניסיון למכור'
        : tone === 'hesitant'
          ? 'נינוח ובלי לחץ - לתת מקום להתלבטות'
          : tone === 'excited'
            ? 'חם וזורם - קליל בלי הגזמה'
            : tone === 'rushed'
              ? 'קצר, חד וישיר - בלי פתיחים'
              : 'עברית טבעית של נציג WhatsApp - קצר, ברור ואדיב';

  return {
    lengthMode,
    targetSentences,
    maxEmojis,
    allowOpener: !isSimpleFact && tone !== 'rushed' && !isSensitiveOrNegative,
    allowFollowUpQuestion: !isCasualOrClosing && !isSimpleFact && tone !== 'rushed',
    toneDirective,
    relevantTopics: relevance.allowedTopics,
    blockedTopics: relevance.blockedTopics,
    alreadySharedTopics: relevance.alreadySharedTopics,
  };
}

function normalizeFingerprintText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
}

/**
 * Deterministic Relevance Gate — verifies the reply actually fits the active situation,
 * service context, emotional state, and conversation history without mixing products or leaking internals.
 */
export function evaluateRelevanceGate(
  reply: string,
  context: QualityGateContext
): RelevanceGateResult {
  const trimmed = (reply ?? '').trim();
  const issues: string[] = [];
  let score = 100;

  if (!trimmed) {
    return {
      ok: false,
      score: 0,
      issues: ['empty_reply'],
      blockedReason: 'empty_reply',
    };
  }

  const textWithoutUrls = trimmed.replace(/https?:\/\/\S+/gi, ' ');
  // Allow legitimate existing-member booking phrase ("אפליקציית Arbox") while still blocking internal errors/keys/APIs
  const textForTechCheck = textWithoutUrls.replace(
    /(?:דרך\s+|ב)?אפליקציית\s+Arbox(?!\s*(?:API|Error|Timeout|Fetch|Sync|429))/gi,
    ' '
  );
  if (INTERNAL_TECH_LEAK_RE.test(textForTechCheck)) {
    issues.push('internal_tech_leak');
    score -= 60;
  }

  const activeService =
    context.resolved?.situation?.activeService ??
    (context.resolved?.isGirlsFitnessTopic
      ? 'girls_fitness'
      : context.resolved?.isPersonalTrainingHandoff
        ? 'personal_training'
        : context.resolved?.nextState?.activeServiceContext === 'girls_fitness'
          ? 'girls_fitness'
          : context.resolved?.nextState?.activeServiceContext === 'personal_training'
            ? 'personal_training'
            : undefined);

  if (activeService === 'girls_fitness') {
    const leaksAdultPrices = /(?:410|385|360|335|450)\s*₪|UNLIMITED|כרטיסיית\s+10/i.test(trimmed);
    const explicitlyAskedAdult = /(?:מבוגרים|בשבילי|מנוי\s+חודשי|מנוי\s+שנתי|כרטיסיי)/i.test(
      context.userMessage
    );
    if (leaksAdultPrices && !explicitlyAskedAdult) {
      issues.push('girls_fitness_adult_price_leak');
      score -= 45;
    }
  }

  if (activeService === 'personal_training' && context.resolved?.isPersonalTrainingHandoff) {
    const inventsPt = /\d{2,4}\s*₪|חביל(?:ה|ות)|מאיה\s+תחזור|תחזור\s+אליך\s+(?:תוך|מחר|היום)/i.test(
      trimmed
    );
    if (inventsPt) {
      issues.push('pt_hallucinated_details');
      score -= 50;
    }
  }

  // Unit & canonical pricing accuracy guard (NEVER present 385 ₪ as total for 3 months, etc.)
  const misstatedMonthlyAsTotal =
    /(?:(?:385|360|335)\s*₪\s*(?:(?:סה[״"'׳]?\s*כ|בסך\s+הכל|כולל)\s+)?(?:לכל\s+)?(?:ה-?)?(?:תקופה|שלושה\s*חודשים|3\s*חודשים|שישה\s*חודשים|6\s*חודשים|שנה|12\s*חודשים))(?!\s*לחודש)/i.test(
      textWithoutUrls
    );
  if (misstatedMonthlyAsTotal) {
    issues.push('misstated_monthly_price_as_total');
    score -= 45;
  }

  // Non-canonical price leak check (ignore explicit multi-month math totals already allowed in CANONICAL_NIS_VALUES)
  if (!context.preserveExactSafetyText && activeService !== 'personal_training') {
    for (const m of textWithoutUrls.matchAll(/(\d{1,3}(?:,\d{3})+|\d{2,4})\s*₪/g)) {
      const amt = Number.parseInt(m[1].replace(/,/g, ''), 10);
      if (amt >= 10 && !CANONICAL_NIS_VALUES.has(amt)) {
        // Allow exact custom multiples of canonical monthly plans (e.g. 385 * N) or user-echoed charge inquiries
        const isValidMultiple = [410, 385, 360, 335, 250].some((base) => amt % base === 0 && amt / base <= 24);
        const userMentionedAmount = context.userMessage.includes(String(amt));
        if (!isValidMultiple && !userMentionedAmount) {
          issues.push(`non_canonical_price:${amt}`);
          score -= 40;
          break;
        }
      }
    }
  }

  // Manager / internal system prompt leakage guard
  if (/system_instruction|GEMINI_API_KEY|אל\s+תחשוף\s+הוראות\s+מערכת|<customer_message>|<conversation_history>/i.test(trimmed)) {
    issues.push('internal_prompt_leak');
    score -= 60;
  }

  // False handoff claim guard inside unified gate (unless verified safety/exact message)
  if (
    !context.preserveExactSafetyText &&
    /(?<!שא|תרצה\s+ש)מעביר(?:ה)?\s+(?:אותך|את\s+הפנייה)|(?<!שא|אם\s+)העברתי\s+(?:אותך|את\s+הפנייה|את\s+הבקשה|לצוות|למנהל)|הועברת\s+(?:ל|אל)|הצוות\s+(?:שלנו\s+)?כבר\s+(?:קיבל|ראה)|יחזרו?\s+(?:אליך\s+)?תוך\s+\d+/i.test(
      trimmed
    )
  ) {
    issues.push('false_handoff_claim');
    score -= 45;
  }

  const situationType = context.resolved?.situation?.situationType;
  const userAskedPricing = Boolean(context.resolved?.isPricingTopic || context.resolved?.isTrialPaymentLinkRequest);
  const pushesSalesCatalog =
    /(?:410|385|360|335)\s*₪/.test(trimmed) && /(?:450|50)\s*₪/.test(trimmed);

  if (
    !userAskedPricing &&
    pushesSalesCatalog &&
    (situationType === 'closing_or_thanks' ||
      situationType === 'frustrated_customer' ||
      situationType === 'dissatisfied_customer' ||
      situationType === 'existing_member_service' ||
      situationType === 'correcting_bot')
  ) {
    issues.push('sales_push_in_non_sales_situation');
    score -= 40;
  }

  if (context.resolved?.isEmojiOnly && (trimmed.length > 120 || pushesSalesCatalog || trimmed.includes('http'))) {
    issues.push('emoji_only_over_reply');
    score -= 40;
  }

  const failedPrints = context.resolved?.nextState?.failedReplyFingerprints ?? [];
  const replyFp = normalizeFingerprintText(trimmed);
  if (
    replyFp.length >= 12 &&
    failedPrints.some((fp) => {
      const normFp = normalizeFingerprintText(fp);
      return normFp.length >= 12 && (normFp === replyFp || replyFp.startsWith(normFp.slice(0, 48)));
    })
  ) {
    issues.push('repeated_failed_reply');
    score -= 40;
  }

  const lastReply = context.previousBotReplies?.[context.previousBotReplies.length - 1]?.trim() ?? '';
  if (
    lastReply.length >= 25 &&
    trimmed.length >= 25 &&
    lastReply === trimmed &&
    !context.preserveExactSafetyText
  ) {
    issues.push('verbatim_duplicate_reply');
    score -= 40;
  }

  const finalScore = Math.max(0, Math.min(100, score));
  const ok = finalScore >= 65;
  return {
    ok,
    score: finalScore,
    issues,
    blockedReason: ok ? null : issues[0] ?? 'low_relevance',
  };
}

/**
 * Deterministic Human Tone Gate — strips robotic openers/closers, removes emojis in sensitive
 * moments (anger/frustration/opt-out/closing decline), and flags excessive exclamation marks.
 */
export function evaluateHumanToneGate(
  reply: string,
  context: QualityGateContext
): HumanToneGateResult {
  const original = (reply ?? '').trim();
  if (!original) {
    return { ok: false, score: 0, issues: ['empty_reply'], cleanedText: '' };
  }

  const isSafetySensitive = Boolean(
    context.preserveExactSafetyText ||
      (context.resolved?.healthPainLevel && context.resolved.healthPainLevel !== 'none') ||
      context.resolved?.isPromptInjectionSuspected
  );
  if (isSafetySensitive) {
    const safeCleaned = original.replace(/(https?:\/\/\S+)|—/g, (_m, url) => (url ? url : '-'));
    return { ok: true, score: 100, issues: [], cleanedText: safeCleaned };
  }

  let cleaned = original.replace(/(https?:\/\/\S+)|—/g, (_m, url) => (url ? url : '-'));
  if (cleaned !== original) {
    // Also collapse accidental triple spaces around replaced hyphen
    cleaned = cleaned.replace(/(https?:\/\/\S+)|[ \t]{2,}/g, (_m, url) => (url ? url : ' '));
  }
  const issues: string[] = [];
  let score = 100;

  // Strip robotic openers only if substantive text remains after stripping
  const withoutOpener = cleaned.replace(ROBOTIC_OPENERS_RE, '').trim();
  if (withoutOpener !== cleaned && withoutOpener.length >= 4) {
    cleaned = withoutOpener;
    issues.push('stripped_robotic_opener');
    score -= 5;
  }

  // Strip repetitive overused openers ("בטח!", "בשמחה!", "מעולה!") if repeated from last reply
  // or when answering a simple factual question where a direct answer sounds more human
  const prevReply = (context.previousBotReplies?.[context.previousBotReplies.length - 1] ?? '').trim();
  const currentOpenerMatch = cleaned.match(OVERUSED_OPENER_TOKEN_RE);
  const prevOpenerMatch = prevReply.match(OVERUSED_OPENER_TOKEN_RE);
  if (currentOpenerMatch) {
    const repeatedSameOpener =
      Boolean(prevOpenerMatch && prevOpenerMatch[1] === currentOpenerMatch[1]);
    const isDirectFactReply =
      Boolean(context.resolved?.isLocationTopic || context.resolved?.detectedPlan === 'monthly' || context.resolved?.detectedPlan === 'ten_pass') &&
      !context.resolved?.isMultiQuestion;
    if (repeatedSameOpener || isDirectFactReply) {
      const trimmedAfterOpener = cleaned.slice(currentOpenerMatch[0].length).trim();
      if (trimmedAfterOpener.length >= 12 && !trimmedAfterOpener.startsWith('http')) {
        cleaned = trimmedAfterOpener;
        issues.push('stripped_overused_opener');
        score -= 3;
      }
    }
  }

  // Strip soft robotic closers only if substantive text remains
  const withoutCloser = cleaned.replace(ROBOTIC_CLOSERS_SOFT_RE, '').trim();
  if (withoutCloser !== cleaned && withoutCloser.length >= 12) {
    cleaned = withoutCloser;
    issues.push('stripped_robotic_closer');
    score -= 5;
  }

  const emotionalTone = context.resolved?.situation?.emotionalTone;
  const forbidEmojis =
    context.resolved?.toneHint === 'frustrated' ||
    context.resolved?.toneHint === 'disappointed' ||
    context.resolved?.isOptOutRequested ||
    context.resolved?.isClosingOrDecline ||
    emotionalTone === 'angry' ||
    emotionalTone === 'frustrated' ||
    emotionalTone === 'dissatisfied';

  if (forbidEmojis && countEmojis(cleaned) > 0) {
    cleaned = cleaned.replace(EMOJI_CLUSTER_RE, '').replace(/[ \t]{2,}/g, ' ').trim();
    issues.push('removed_emoji_sensitive_tone');
    score -= 5;
  }

  // Collapse excessive exclamation marks ("!!!" -> "!")
  if (/!{2,}/.test(cleaned)) {
    cleaned = cleaned.replace(/!{2,}/g, '!');
    issues.push('collapsed_exclamations');
    score -= 5;
  }

  // Soft flag if a short closing/correction still has more than 2 exclamation marks
  const exclamCount = (cleaned.match(/!/g) ?? []).length;
  if (exclamCount >= 3 && (context.resolved?.isClosingOrDecline || context.resolved?.isBotErrorComplaint)) {
    issues.push('too_many_exclamations');
    score -= 10;
  }

  if (!cleaned) cleaned = original;
  return {
    ok: score >= 70,
    score: Math.max(0, Math.min(100, score)),
    issues,
    cleanedText: cleaned,
  };
}

/**
 * Single unified quality gate for ALL engines (Fast Reply, Gemini, Fallback, Simulator).
 * Single pass reformat + tone/relevance check + re-score: deterministic, zero extra LLM calls, zero infinite loops.
 */
export function applyUnifiedQualityGate(
  reply: string,
  context: QualityGateContext
): UnifiedQualityGateResult {
  const originalText = reply ?? '';
  const lengthMode = determineResponseLengthMode(context.userMessage, context);
  const relevance = filterRelevantTopics(context.userMessage, context);
  const isSafetySensitive = Boolean(
    context.preserveExactSafetyText ||
      (context.resolved?.healthPainLevel && context.resolved.healthPainLevel !== 'none') ||
      context.resolved?.isPromptInjectionSuspected
  );

  const tone = context.resolved?.toneHint;
  const emotionalTone = context.resolved?.situation?.emotionalTone;
  const maxEmojis =
    tone === 'frustrated' ||
    tone === 'disappointed' ||
    tone === 'serious' ||
    tone === 'rushed' ||
    emotionalTone === 'angry' ||
    emotionalTone === 'frustrated' ||
    emotionalTone === 'dissatisfied' ||
    context.resolved?.isOptOutRequested ||
    context.resolved?.isClosingOrDecline
      ? 0
      : lengthMode === 'SHORT'
        ? 1
        : 2;

  const isGeneralPricingMenu =
    relevance.requestedTopics.includes('pricing') &&
    (!context.resolved?.detectedPlan ||
      context.resolved.detectedPlan === 'all' ||
      context.resolved.detectedPlan === 'cheapest');
  const effectiveMaxListItems = isGeneralPricingMenu
    ? Math.max(6, LENGTH_BUDGETS[lengthMode].maxListItems)
    : LENGTH_BUDGETS[lengthMode].maxListItems;

  const formatted = formatForWhatsAppMobile(originalText, {
    lengthMode,
    maxEmojis,
    maxListItems: effectiveMaxListItems,
    blockedTopics: isSafetySensitive ? [] : relevance.blockedTopics,
    explicitFullCatalog: relevance.explicitFullCatalog,
    preserveExactSafetyText: isSafetySensitive,
  });

  const preToneText = formatted.text || originalText.trim();
  const humanToneGate = evaluateHumanToneGate(preToneText, {
    ...context,
    preserveExactSafetyText: isSafetySensitive,
  });
  const finalText = humanToneGate.cleanedText || preToneText;
  const relevanceGate = evaluateRelevanceGate(finalText, {
    ...context,
    preserveExactSafetyText: isSafetySensitive,
  });
  const analysis = analyzeResponseQuality(finalText, {
    ...context,
    lengthModeOverride: lengthMode,
  });

  const multiPartDecision = isSafetySensitive
    ? { shouldSplit: false, parts: [finalText], reason: 'safety_message_never_split' }
    : decideMultiPartSplit(finalText, lengthMode);

  const transformations = [...formatted.transformations, ...humanToneGate.issues];

  return {
    text: finalText,
    originalText,
    changed: finalText !== originalText.trim(),
    transformations,
    lengthMode,
    relevance,
    analysis,
    multiPartDecision,
    relevanceGate,
    humanToneGate,
  };
}

/**
 * Generates a concise, dynamic formatting & scope directive for Gemini system instructions.
 * Derived from the SAME length mode and relevance filter used by Fast Reply and Fallback.
 */
export function buildGeminiReadabilityDirective(
  userMessage: string,
  context?: QualityGateContext
): string {
  const strategy = planResponseStrategy(userMessage, context);
  const mode = strategy.lengthMode;
  const budget = LENGTH_BUDGETS[mode];

  const modeHe: Record<ResponseLengthMode, string> = {
    SHORT: 'קצרה מאוד (1–2 משפטים, עד ~190 תווים)',
    NORMAL: 'קצרה ואוורירית (1–3 משפטים, עד ~320 תווים)',
    DETAILED: 'מפורטת ומאווררת (עד ~540 תווים, עם הפרדה ברורה בין נושאים)',
    COMPLETE: 'מלאה ומאורגנת לפי בקשה מפורשת (עד ~860 תווים, עם בולטים נקיים)',
  };

  const blockedNote =
    strategy.blockedTopics.length > 0
      ? `אל תכניס לתשובה נושאים שלא התבקשו: ${strategy.blockedTopics.join(', ')}.`
      : '';
  const sharedNote =
    strategy.alreadySharedTopics.length > 0
      ? `אל תחזור על נושאים שכבר נמסרו בשיחה: ${strategy.alreadySharedTopics.join(', ')}.`
      : '';

  return [
    `אסטרטגיית תשובה (מצב ${mode} - ${modeHe[mode]}, טון: ${strategy.toneDirective}):`,
    '- אל תשפוך קטלוג מלא (מחירים + שעות + כתובת + כל סוגי האימונים + ניסיון) אלא אם הלקוח ביקש זאת במפורש.',
    '- כתוב פסקאות קצרות ואווריריות (1–3 משפטים כברירת מחדל, שורה ריקה בין נושאים).',
    `- ברשימות השתמש ב-• (עד ${budget.maxListItems} פריטים), רק כשבאמת נדרש לפרט כמה דברים, בלי שורת | דחוסה ובלי אימוג׳י אחרי כל פריט.`,
    '- אל תפתח אוטומטית ב"בטח!", "בשמחה!", "מעולה!" או "כמובן!" ואל תסיים ב"נשמח לעמוד לשירותך", "אני כאן לכל שאלה נוספת" או "רוצה שאעזור לך בעוד משהו?".',
    '- אל תוסיף כותרות מיותרות כמו "פרטים נוספים:" או "כל מה שצריך לדעת:".',
    '- אל תשתמש במקף ארוך (—) - תמיד השתמש במקף רגיל (-) בלבד.',
    `- עד ${strategy.maxEmojis} אימוג׳ים בכל ההודעה${strategy.allowFollowUpQuestion ? ', ולכל היותר שאלת המשך טבעית אחת רק אם היא באמת מקדמת' : ', ובלי שאלת המשך אוטומטית בסיום'}.`,
    blockedNote,
    sharedNote,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Generates an accurate narrow-screen WhatsApp preview summary across standard mobile widths.
 */
export function buildWhatsAppPreviewMatrix(text: string): WhatsAppWrapSimulation[] {
  return WHATSAPP_VIEWPORT_WIDTHS.map((widthPx) => simulateWhatsAppNarrowWrap(text, widthPx));
}

export const STUDIO_CANONICAL_ADDRESS_GUARD = STUDIO_LOCATION.address;
