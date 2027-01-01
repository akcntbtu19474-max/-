import type {
  BotSettings,
  ConversationQuestionType,
  HandoffCategory,
  ObjectionType,
  PendingAction,
} from '../shared/types.ts';
import { runtimeCache } from './cache.ts';
import {
  createPendingAction,
  detectComparedPlans,
  detectComparisonPeriodMonths,
  isActionAlreadyCompleted,
  isTrialLinkRecentlySent,
  normalizeForIntentMatching,
  normalizeHebrewText,
  type ExistingServiceTopic,
  type MemberInfoQueryType,
  type PrivacyRequestType,
  type ResolvedTurnContext,
  type ServiceIssueType,
} from './conversationState.ts';
import {
  buildGirlsFitnessAnswer,
  buildStudioInfoAnswer,
  buildTrialPaymentLinkReply,
  calculateStudioPlanCost,
  compareStudioPlans,
  replaceEmDashesPreservingUrls,
  STUDIO_LOCATION,
  TRIAL_PAYMENT_URL,
  TRIAL_PRICE_NIS,
  VERIFIED_PLAN_PRICING,
  WEEKLY_SCHEDULE,
} from './studioKnowledge.ts';
import {
  analyzeMasterTurn,
  tryBuildMasterReply,
} from './masterIntelligence.ts';
import { applyUnifiedQualityGate } from './responseQualityEngine.ts';

export type FastReplyIntent =
  | 'opening_greeting'
  | 'polite_ack'
  | 'context_yes'
  | 'context_no'
  | 'small_talk'
  | 'resolved_class_selection'
  | 'single_day_schedule'
  | 'class_type_schedule'
  | 'time_of_day_schedule'
  | 'full_schedule'
  | 'pricing_trial'
  | 'pricing_ten_pass'
  | 'pricing_payment_method'
  | 'pricing_specific_tier'
  | 'pricing_cheapest'
  | 'pricing_comparison'
  | 'pricing_clarify'
  | 'pricing_all'
  | 'location_info'
  | 'trial_payment_link'
  | 'registration_guidance'
  | 'objection_response'
  | 'positive_momentum'
  | 'reschedule_empathy'
  | 'discount_honest'
  | 'frustrated_empathy'
  | 'existing_service'
  | 'request_status'
  | 'multi_intent_combined'
  | 'studio_info'
  | 'missing_info_honest'
  | 'clarify_intent'
  | 'health_pain_guidance'
  | 'bot_error_apology'
  | 'out_of_scope'
  | 'external_arrangement_info'
  | 'receipt_invoice_info'
  | 'plan_inclusions'
  | 'total_cost_calc'
  | 'why_prepay'
  | 'freeze_dates_followup'
  | 'short_followup_if_new'
  | 'short_followup_when'
  | 'short_followup_alternative'
  | 'short_followup_why'
  | 'short_followup_how'
  | 'compound_existing_service'
  | 'compound_pricing_schedule_freeze'
  | 'opt_out_ack'
  | 'security_boundary'
  | 'member_service_info'
  | 'absence_empathy'
  | 'complaint_ticket_ack'
  | 'privacy_request_ack'
  | 'girls_fitness'
  | 'emoji_ack'
  | 'closing_ack'
  | 'correction_recovery'
  | 'implicit_followup'
  | 'bot_identity';

export interface FastReplyResult {
  reply: string;
  intent: FastReplyIntent;
  questionType?: ConversationQuestionType | null;
  pendingActionToSet?: PendingAction | null;
  completedPendingActionId?: string | null;
  completedPendingActionSummary?: string | null;
  requiresHandoff?: boolean;
  handoffCategory?: HandoffCategory | null;
}

// Medical, facility, or nuanced multi-part questions always flow to Gemini
const COMPLEX_OR_NUANCED_PATTERN =
  /(?:פציעה|כאב|(?<![א-ת])ברך(?![א-ת])|(?<![א-ת])גב(?![א-ת])|הריון|לידה|ניתוח|רפואי|מגבלה|חניה|מקלחת|מקלחות|מלתחות|לוקרים|מזגן|מאמן\s+אישי|כמה\s+אנשים|תזונה|ציוד|נעליים|מה\s+להביא|מגבת|(?<![א-ת])חבר(?![א-ת])|לשלב|אווירה|כמה\s+זמן\s+נמשך|(?<![א-ת])דקה(?![א-ת])|שעה\s+נמשך|מורכב|חריג|מיוחד)/i;

const PURE_GREETING_PATTERN =
  /^(?:היי+|שלום|אהלן|הלו|בוקר\s+טוב|ערב\s+טוב|צהריים\s+טובים|שבוע\s+טוב|מה\s+קורה+|מה\s+נשמע+|מה\s+המצב+|מה\s+איתך|הכל\s+טוב|מה\s+העניינים|(?:היי+|אהלן|שלום)[,!\s]+(?:מה\s+קורה+|מה\s+נשמע+|מה\s+המצב+|מה\s+איתך|הכל\s+טוב))[!.,?\s😊👋💪😄🤣😁]*$/i;

const PURE_POLITE_ACK_PATTERN =
  /^(?:(?:אחלה|יאללה|סבבה|מעולה|טוב|סגור|אלוף|אלופה|מלך|מלכה|תותח|תותחית)?[,\s]*תודה(?:\s+(?:רבה|לך|אחי|אחותי|נשמה|ענקית|מלא|חבר|גבר|כפרה|על\s+הכנות|על\s+העזרה|על\s+המידע))?|אחלה(?:\s+(?:אחי|אחותי|תודה))?|מעולה+(?:\s+תודה)?|מצוין|יופי|טוב\s+תודה|תודה\s+על\s+העזרה|סבבה(?:\s+(?:תודה|אחי|אחותי))?|סגור(?:\s+(?:תודה|אחי|אחותי))?|אה\s+סבבה|הבנתי\s+תודה|אין\s+עליך|(?:יאללה\s+)?(?:מלך|מלכה|אלוף|אלופה|תותח|תותחית)|שיחקת\s+אותה)[!.,\s😊👍🙏💪😄❤️🙌😁]*$/i;

const CLASS_TYPE_QUERIES: Array<{
  label: string;
  pattern: RegExp;
  matchName: (name: string) => boolean;
}> = [
  {
    label: 'פילאטיס',
    pattern: /פילאטיס/i,
    matchName: (name) => name.includes('פילאטיס'),
  },
  {
    label: 'קיקבוקס',
    pattern: /קיק\s*בוקס|איגרוף/i,
    matchName: (name) => name.includes('קיקבוקס'),
  },
  {
    label: 'טאבאטה',
    pattern: /טאבאטה|טבטה/i,
    matchName: (name) => name.includes('טאבאטה'),
  },
  {
    label: 'OPEN GYM',
    pattern: /open\s*gym|אופן\s*ג'?ים/i,
    matchName: (name) => name.toUpperCase().includes('OPEN GYM'),
  },
  {
    label: 'עיצוב ישבן ובטן',
    pattern: /עיצוב|ישבן|(?<![א-ת])בטן(?![א-ת])/i,
    matchName: (name) => name.includes('עיצוב'),
  },
  {
    label: 'אימון פונקציונלי',
    pattern: /פונקציונלי/i,
    matchName: (name) => name.includes('פונקציונלי'),
  },
  {
    label: 'אימוני כוח',
    pattern: /(?:אימוני|אימון|שיעור|שיעורי|מתי\s+יש|יש)\s*כוח|כוח\s*תחנות|(?<![א-ת])כוח\??$/i,
    matchName: (name) => name.includes('כוח'),
  },
];

function buildPricingMenuText(
  compact = false,
  includeStandingOrder = true,
  suppressCta = false
): string {
  const orderNote = includeStandingOrder
    ? ' (UNLIMITED, הוראת קבע)'
    : ' (UNLIMITED)';
  if (compact) {
    const lines = [
      `המסלולים שלנו${orderNote}:`,
      '• חודשי: 410 ₪',
      '• תלת-חודשי: 385 ₪/חודש',
      '• חצי-שנתי: 360 ₪/חודש',
      '• שנתי: 335 ₪/חודש',
      '• כרטיסיית 10 כניסות: 450 ₪ (תוקף 3 חודשים)',
      '• אימון ניסיון: 50 ₪',
    ];
    if (!suppressCta) {
      lines.push('', 'על איזה מסלול בא לך להתמקד?');
    }
    return lines.join('\n');
  }
  const lines = [
    `אלו המסלולים שלנו בסטודיו${orderNote}:`,
    '• מנוי חודשי: 410 ₪ לחודש',
    '• מנוי תלת-חודשי: 385 ₪ לחודש',
    '• מנוי חצי-שנתי: 360 ₪ לחודש',
    '• מנוי שנתי: 335 ₪ לחודש',
    '• כרטיסיית 10 כניסות: 450 ₪ (תוקף 3 חודשים)',
    '• אימון ניסיון: 50 ₪',
  ];
  if (!suppressCta) {
    lines.push('', 'איזה מסלול הכי מדבר אליך?');
  }
  return lines.join('\n');
}

function pickVariant(options: string[], seedText: string, turnCount = 0): string {
  const hash = Array.from(seedText).reduce((acc, ch) => acc + ch.charCodeAt(0), 0) + turnCount;
  return options[Math.abs(hash) % options.length];
}

function maybeGreeting(text: string, resolved: ResolvedTurnContext): string {
  if (!resolved.allowGreeting) return text;
  const namePrefix = resolved.detectedName ? `היי ${resolved.detectedName}! ` : 'היי! ';
  return `${namePrefix}${text}`;
}

function computeSemanticOverlap(a: string, b: string): number {
  const toTokens = (text: string) =>
    new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2)
    );
  const setA = toTokens(a);
  const setB = toTokens(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const tok of setA) {
    if (setB.has(tok)) shared += 1;
  }
  const union = setA.size + setB.size - shared;
  return union === 0 ? 0 : shared / union;
}

function pickNonRepeating(
  options: string[],
  resolved: ResolvedTurnContext,
  seedText: string
): string {
  const recentReplies = (resolved.nextState.lastBotReplies ?? [])
    .slice(-4)
    .map((r) => r.trim())
    .filter(Boolean);
  const failedPrints = new Set(
    (resolved.nextState.failedReplyFingerprints ?? []).map((f) => f.trim().toLowerCase()).filter(Boolean)
  );
  const toFingerprint = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 96);
  const isFailed = (opt: string) => {
    const fp = toFingerprint(opt);
    return fp.length > 0 && (failedPrints.has(fp) || failedPrints.has(opt.trim().slice(0, 80).toLowerCase()));
  };
  const recentPrefixes = new Set(recentReplies.map((r) => r.slice(0, 120)));
  const lastReply = recentReplies[recentReplies.length - 1] ?? '';
  const lastOpener = lastReply.split(/[\s,!?.]+/)[0] ?? '';

  const nonFailed = options.filter((opt) => !isFailed(opt));
  const candidatePool = nonFailed.length > 0 ? nonFailed : options;

  // Prefer options that neither repeat a recent message, share high semantic overlap, nor open with the same word
  const semanticallyFresh = candidatePool.filter((opt) => {
    const trimmed = opt.trim();
    const opener = trimmed.split(/[\s,!?.]+/)[0] ?? '';
    if (recentPrefixes.has(trimmed.slice(0, 120))) return false;
    if (lastOpener && opener === lastOpener) return false;
    return !recentReplies.some(
      (prev) => prev.length >= 20 && computeSemanticOverlap(prev, trimmed) >= 0.72
    );
  });
  if (semanticallyFresh.length > 0) {
    return pickVariant(semanticallyFresh, seedText, resolved.nextState.turnCount ?? 0);
  }
  const freshAndVaried = candidatePool.filter((opt) => {
    const trimmed = opt.trim();
    const opener = trimmed.split(/[\s,!?.]+/)[0] ?? '';
    return !recentPrefixes.has(trimmed.slice(0, 120)) && (!lastOpener || opener !== lastOpener);
  });
  if (freshAndVaried.length > 0) {
    return pickVariant(freshAndVaried, seedText, resolved.nextState.turnCount ?? 0);
  }
  const fresh = candidatePool.filter((opt) => !recentPrefixes.has(opt.trim().slice(0, 120)));
  const pool = fresh.length > 0 ? fresh : candidatePool;
  return pickVariant(pool, seedText, resolved.nextState.turnCount ?? 0);
}

/**
 * Uses the customer's first name naturally & sparingly (never in every single reply).
 */
function getNaturalNamePrefix(resolved: ResolvedTurnContext): string {
  if (resolved.detectedName) {
    return `${resolved.detectedName}, `;
  }
  const remembered = resolved.nextState.customerName;
  const turn = resolved.nextState.turnCount ?? 0;
  if (remembered && (resolved.isReturningAfterGap || turn % 4 === 0)) {
    return `${remembered}, `;
  }
  return '';
}

function shouldMentionStandingOrder(resolved: ResolvedTurnContext): boolean {
  const recentText = (resolved.nextState.lastBotReplies ?? []).join(' ');
  return !recentText.includes('הוראת קבע') && !recentText.includes('מסגרת אשראי');
}

function buildTrialLine(resolved: ResolvedTurnContext, contextText: string): string {
  const linkSentRecently = isTrialLinkRecentlySent(resolved.nextState);
  if (linkSentRecently) {
    return pickNonRepeating(
      [
        `בשמחה! אם תרצה שאשלח שוב את הקישור לאימון הניסיון (${TRIAL_PRICE_NIS} ₪) או שנבדוק יחד איזה יום ושעה מתאימים לך - רק תגיד.`,
        `בכיף! לאימון ניסיון (${TRIAL_PRICE_NIS} ₪) שלחתי קישור מוקדם יותר בשיחה. תרצה שאשלח אותו שוב, או לבדוק קודם שעות אימון?`,
      ],
      resolved,
      contextText
    );
  }
  const alreadyOffered = Boolean(resolved.nextState.trialOffered);
  if (alreadyOffered) {
    return pickNonRepeating(
      [
        `אימון הניסיון עולה ${TRIAL_PRICE_NIS} ₪ חד-פעמי. רוצה שאשלח לך את הקישור להרשמה?`,
        `אם תרצה לקבוע אימון ניסיון (${TRIAL_PRICE_NIS} ₪), אשלח לך כאן קישור ישיר להרשמה. לשלוח?`,
      ],
      resolved,
      contextText
    );
  }
  return pickNonRepeating(
    [
      `בשמחה! לפעם ראשונה בסטודיו יש אימון ניסיון ב-${TRIAL_PRICE_NIS} ₪. רוצה שאשלח לך קישור להרשמה?`,
      `בטח! אימון ניסיון חד-פעמי עולה ${TRIAL_PRICE_NIS} ₪ - דרך קלה להכיר את המקום מקרוב. לשלוח לך קישור להרשמה?`,
      `אפשר להתחיל מאימון ניסיון חד-פעמי ב-${TRIAL_PRICE_NIS} ₪. תרצה שאשלח לך את הקישור להרשמה?`,
    ],
    resolved,
    contextText
  );
}

function buildObjectionReply(
  objection: ObjectionType,
  resolved: ResolvedTurnContext
): FastReplyResult {
  const trialAlreadyOffered =
    Boolean(resolved.nextState.trialOffered) ||
    (resolved.nextState.answeredTopics ?? []).includes('trial_declined');
  const nameNote = getNaturalNamePrefix(resolved);
  const calm =
    resolved.toneHint === 'serious' ||
    resolved.toneHint === 'frustrated' ||
    resolved.toneHint === 'disappointed';

  switch (objection) {
    case 'too_expensive': {
      const activePlan = resolved.nextState.activePlan;
      if (activePlan === 'annual') {
        const orderNote = shouldMentionStandingOrder(resolved)
          ? ' - וזה בהוראת קבע שלא תופסת מסגרת אשראי.'
          : '.';
        return {
          intent: 'objection_response',
          reply: pickNonRepeating(
            [
              `${nameNote}מבין אותך לגמרי, חשוב שזה ירגיש נכון לכיס. המנוי השנתי (335 ₪ לחודש, UNLIMITED) הוא כבר המחיר הנמוך ביותר שלנו${orderNote} כמה פעמים בשבוע אתה מתכנן להגיע?`,
              `${nameNote}לגמרי פייר לבדוק את המספרים. השנתי יוצא 335 ₪ לחודש ללא הגבלה${orderNote} אם מעדיפים להתחיל בלי התחייבות ארוכה, יש גם כרטיסיית 10 כניסות ב-450 ₪ (תוקף 3 חודשים). מה יותר מתאים לך?`,
              `${nameNote}מכבד את זה לגמרי - תקציב זה שיקול חשוב. 335 ₪ לחודש בשנתי זה המחיר הכי נמוך למסלול UNLIMITED אצלנו. כמה אימונים בשבוע נראים לך ריאליים?`,
            ],
            resolved,
            'too_expensive_annual'
          ),
          questionType: 'objection_followup',
        };
      }
      if (activePlan === 'ten_pass') {
        return {
          intent: 'objection_response',
          reply: pickNonRepeating(
            [
              `${nameNote}מבין לגמרי. כרטיסיית 10 כניסות היא 450 ₪ ל-3 חודשים (45 ₪ לאימון) - ואם יוצא להתאמן פעמיים+ בשבוע, המנוי השנתי יוצא משתלם יותר (335 ₪ לחודש). כמה פעמים בשבוע בערך אתה מתכנן להגיע?`,
              `${nameNote}פייר לגמרי לחשב את העלות לאימון. בכרטיסייה (450 ₪, 10 כניסות, תוקף 3 חודשים) כל אימון יוצא 45 ₪ - ואין התחייבות חודשית. בא לך להשוות רגע גם מול המנויים החודשיים?`,
              `${nameNote}מובן לגמרי! אם אתה מגיע פחות מפעמיים בשבוע, הכרטיסייה (450 ₪ ל-3 חודשים) היא הדרך הכי גמישה להתחיל. כמה פעמים בשבוע נוח לך בערך?`,
            ],
            resolved,
            'too_expensive_ten_pass'
          ),
          questionType: 'objection_followup',
        };
      }
      if (resolved.nextState.shownFullPricing) {
        return {
          intent: 'objection_response',
          reply: pickNonRepeating(
            [
              `${nameNote}מבין אותך, תקציב זה שיקול חשוב. בלי להעמיס עליך שוב במספרים - תרצה שנבדוק יחד מה הכי משתלם לפי כמות האימונים שלך בשבוע?`,
              `${nameNote}לגמרי הוגן לבדוק שההוצאה מתאימה לך. כמה פעמים בשבוע אתה רואה את עצמך מגיע, כדי שאוכל לכוון אותך לאפשרות הכי משתלמת?`,
            ],
            resolved,
            'too_expensive_already_shown'
          ),
          questionType: 'objection_followup',
        };
      }
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}מבין אותך לגמרי. המחירים משתנים לפי משך המסלול (מ-335 ₪ בשנתי ועד 410 ₪ בחודשי), ויש גם כרטיסייה ב-450 ₪. כמה פעמים בשבוע אתה מתכנן להגיע?`,
            `${nameNote}לגמרי מובן שחשוב לך לבדוק עלויות לפני שמתחילים. אפשר גם להתחיל קטן כדי להרגיש אם זה מתאים לך. מה התקציב או התדירות שנוחים לך?`,
          ],
          resolved,
          'too_expensive'
        ),
        questionType: 'objection_followup',
      };
    }
    case 'need_to_think':
      return {
        intent: 'objection_response',
        reply: calm
          ? pickNonRepeating(
              [
                `${nameNote}מובן, קח את הזמן לחשוב על זה. אם תרצה שאבדוק לך פרט מסוים על שעות או מסלולים - תכתוב.`,
                `${nameNote}אין צורך למהר. מה הנקודה שהכי משפיעה על ההחלטה שלך כרגע - שעות, מחיר או אופי האימונים?`,
                `${nameNote}מכבד את זה. אם יעלה ספק או שאלה שיעזרו לך להחליט, אשמח לענות נקודתית.`,
              ],
              resolved,
              'need_to_think_calm'
            )
          : pickNonRepeating(
              [
                `${nameNote}אין לחץ. מה הנקודה שחשוב לך לוודא לפני שמחליטים - שעות, מסלול או התאמה לאימונים?`,
                `${nameNote}מובן שכדאי להחליט בראש שקט. אם תרצה להשוות בין מסלולים או לנסות קודם אימון ניסיון (${TRIAL_PRICE_NIS} ₪) - אפשר לבדוק את זה.`,
                `${nameNote}קח את הזמן. אם תרצה סיכום קצר של המסלולים או של לוח האימונים כדי להחליט בנחת, תגיד.`,
              ],
              resolved,
              'need_to_think'
            ),
        questionType: 'objection_followup',
      };
    case 'parents_approval':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}הגיוני להתייעץ לפני שמחליטים. בקצרה כדי שתוכל להראות להם: חודשי 410 ₪, תלת-חודשי 385 ₪, חצי-שנתי 360 ₪, שנתי 335 ₪, כרטיסיית 10 כניסות 450 ₪ וניסיון ${TRIAL_PRICE_NIS} ₪.`,
            `${nameNote}מכבד את זה. אם ההורים ירצו לשאול משהו על המערכת, המחירים או המיקום ב${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city} - אפשר לכתוב כאן.`,
            `${nameNote}אין בעיה, אפשר גם להתחיל רק מאימון ניסיון חד-פעמי ב-${TRIAL_PRICE_NIS} ₪ אחרי שתדבר איתם.`,
          ],
          resolved,
          'parents_approval'
        ),
        questionType: 'objection_followup',
      };
    case 'call_back_later':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}אין בעיה. תכתוב מתי שנוח לך ונמשיך מאותה נקודה.`,
            `${nameNote}ברור, לא לוחצים. כשתתפנה - ציין יום או מסלול ונבדוק יחד.`,
            `${nameNote}מובן. שיהיה המשך יום טוב, ונמשיך כשתהיה פנוי.`,
          ],
          resolved,
          'call_back_later'
        ),
        questionType: 'objection_followup',
      };
    case 'checking_others':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}הגיוני לבדוק ולהשוות בין מקומות.${
              trialAlreadyOffered
                ? ' מה הכי חשוב לך להשוות - שעות, סוגי אימונים או מחירים?'
                : ` אם תרצה להרגיש את המקום בעצמך לפני החלטה, אימון ניסיון עולה ${TRIAL_PRICE_NIS} ₪.`
            }`,
            `${nameNote}מעולה שאתה משווה כמה אפשרויות. מה הפרמטר שהכי קובע מבחינתך - שעות, מגוון שיעורים או עלות?`,
            `${nameNote}השוואה לפני הרשמה זה הכי נכון.${
              trialAlreadyOffered ? ' אפשר לכתוב איזה פרט חשוב לך לבדוק.' : ` אפשר גם להתחיל משיעור ניסיון חד-פעמי (${TRIAL_PRICE_NIS} ₪).`
            }`,
          ],
          resolved,
          'checking_others'
        ),
        questionType: 'sales_discovery',
      };
    case 'consistency_doubt':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}זה חשש מובן, במיוחד לפני התחייבות למנוי.${
              trialAlreadyOffered
                ? ` אפשר לבחור בגמישות של כרטיסיית 10 כניסות (450 ₪ ל-3 חודשים) או מנוי חודשי (410 ₪) לפני שעוברים למסלול ארוך.`
                : ` בדיוק בגלל זה אפשר להתחיל באימון ניסיון ב-${TRIAL_PRICE_NIS} ₪, להכיר את הסטודיו ולראות אם האווירה מתאימה לך לפני שמחליטים על מנוי.`
            } איזה ימים בשבוע בדרך כלל הכי נוחים לך?`,
            `${nameNote}לא כדאי לקפוץ מיד למסלול ארוך כשלא בטוחים לגבי התמדה.${
              trialAlreadyOffered
                ? ` כרטיסיית 10 כניסות (450 ₪, תוקף 3 חודשים) מאפשרת לבדוק שגרה בלי התחייבות חודשית.`
                : ` אימון ניסיון חד-פעמי ב-${TRIAL_PRICE_NIS} ₪ נותן תמונה אמיתית של המקום בלי להתחייב מראש.`
            } כמה פעמים בשבוע נראות לך ריאליות?`,
            `${nameNote}חשש הוגן לגמרי. הכי פשוט להתחיל מצעד קטן וברור - ${
              trialAlreadyOffered
                ? `מנוי חודשי גמיש (410 ₪) או כרטיסייה ל-3 חודשים (450 ₪)`
                : `אימון ניסיון ב-${TRIAL_PRICE_NIS} ₪`
            }, ולפי איך שזה ירגיש להחליט הלאה. בוקר או ערב עובדים לך טוב יותר?`,
          ],
          resolved,
          'consistency_doubt'
        ),
        questionType: 'sales_discovery',
      };
    case 'no_time':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}כשיש לו"ז עמוס, כדאי לבדוק מראש אם יש חלונות שמתלבשים לך בלי מאמץ. יש אצלנו אימוני בוקר (מ-06:00/08:30), ערב (17:30–20:00) ושישי. איזה טווח שעות הכי נוח לך?`,
            `${nameNote}אם הזמן מוגבל, אפשר להתחיל פעמיים בשבוע או בכרטיסיית 10 כניסות (450 ₪, תוקף 3 חודשים). תרצה שאציג את השעות של היום שהכי פנוי לך?`,
            `${nameNote}מובן. שווה להסתכל קודם על הימים הפנויים שלך מול לוח האימונים - בוקר מוקדם, ערב או שישי?`,
          ],
          resolved,
          'no_time'
        ),
        questionType: 'schedule_day',
      };
    case 'beginner_new':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}זה ממש בסדר, לא צריך להגיע בכושר כדי להתחיל. אפשר להתחיל בהדרגה ולהתקדם בקצב שלך.`,
            `${nameNote}מבין לגמרי - הרבה מתחילים אצלנו מאפס ועם הזמן בונים ביטחון וכושר בקצב שנוח להם.`,
            `${nameNote}אין שום ציפייה שתגיע כבר בכושר. מתחילים פשוט, עם התאמות לכל תרגיל, ולאט לאט מתחזקים.`,
          ],
          resolved,
          'beginner_new'
        ),
        questionType: 'sales_discovery',
      };
    case 'fear_of_failure':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}לגמרי מבין את התחושה. אין צורך להגיע ברמה מסוימת או להכיר מראש - עובדים בהדרגה ובקצב שלך.`,
            `${nameNote}זה חשש מאוד טבעי, ויש לא מעט שמגיעים לפעם הראשונה לבד. אף אחד לא שופט - מתחילים צעד קטן ורואים איך זה מרגיש.`,
            `${nameNote}מבין אותך. לא מדובר בתחרות, אלא בהתאמה לקצב וליכולת שלך בכל אימון.`,
          ],
          resolved,
          'fear_of_failure'
        ),
        questionType: 'sales_discovery',
      };
    case 'just_looking':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}אין בעיה, אפשר לבדוק הכול בלי להתחייב. אם יש משהו שתרצה לדעת על המסלולים, השעות או סוגי האימונים - תשאל.`,
            `${nameNote}מובן, קח את הזמן לברר את כל הפרטים. איזה מידע הכי יעזור לך כרגע?`,
            `${nameNote}בלי לחץ. תוכל לבדוק שעות, מחירים או סגנונות אימון בקצב שלך.`,
          ],
          resolved,
          'just_looking'
        ),
        questionType: 'small_talk',
      };
    case 'fear_of_commitment':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}מבין אותך. אם אתה לא בטוח לגבי התחייבות לשנה, אפשר לבדוק גם מסלול קצר יותר או אימון ניסיון.`,
            `${nameNote}לגמרי פייר לחשוש מהתחייבות ארוכה. לא חייבים להתחיל בשנתי - יש גם אפשרויות קצרות וגמישות יותר.`,
            `${nameNote}לא צריך להתחייב לשנה כדי להתחיל. כשתרצה, אפשר להסתכל על האפשרות הכי גמישה שמתאימה לך.`,
          ],
          resolved,
          'fear_of_commitment'
        ),
        questionType: 'sales_discovery',
      };
    case 'talk_to_someone':
      return {
        intent: 'objection_response',
        reply: pickNonRepeating(
          [
            `${nameNote}מובן לגמרי שתרצה לדבר עם אדם אמיתי מהצוות. אני לא מעביר אוטומטית בלי אישור - רוצה שאפתח עבורך פנייה לנציג אנושי?`,
            `${nameNote}אין בעיה. אם תאשר לי, אעביר את השיחה לטיפול נציג מהצוות.`,
            `${nameNote}מכבד את זה. תאשר אם תרצה שאפתח פנייה לנציג אנושי שיחזור אליך.`,
          ],
          resolved,
          'talk_to_someone'
        ),
        questionType: 'explicit_handoff',
      };
  }
}

function buildExistingServiceReply(
  topic: ExistingServiceTopic,
  resolved: ResolvedTurnContext
): FastReplyResult {
  const nameNote = getNaturalNamePrefix(resolved);
  switch (topic) {
    case 'freeze':
      return {
        intent: 'existing_service',
        reply: `${nameNote}כדי לפתוח בקשת הקפאת מנוי לאישור המנהל (אני לא מקפיא אוטומטית ולא מאשר הקפאה מכאן), חסרים לי תאריכי ההקפאה המבוקשים. מאיזה תאריך ועד מתי תרצה להקפיא?`,
        questionType: null,
      };
    case 'unfreeze':
      return {
        intent: 'existing_service',
        reply: `${nameNote}אין לי כאן גישה חיה למצב ההקפאה או סמכות להחזיר מנוי לפעילות אוטומטית. כדי להמשיך מסודר, כתוב מאיזה תאריך תרצה לחזור להתאמן - ולאחר מכן אוכל לפתוח עבורך בקשת החזרה לבדיקת הצוות.`,
        questionType: null,
      };
    case 'cancel':
      return {
        intent: 'existing_service',
        reply: `${nameNote}את הביטול עצמו ובדיקת תנאיו אני לא יכול לבצע או לאשר מכאן (ולא אנחש מדיניות ביטול). תרצה שאפתח פנייה לנציג אנושי שיבדוק מולך ויטפל בזה?`,
        questionType: 'explicit_handoff',
      };
    case 'billing':
      return {
        intent: 'existing_service',
        reply: `${nameNote}לוקח את זה ברצינות - אין לי גישה חיה למערכת הסליקה, ולכן אי אפשר לדעת מכאן אם החיוב תקין או לא. כדי לאתר את החיוב ולהעביר לבדיקה, כתוב בבקשה את הסכום ותאריך החיוב המשוער (ואם נוח לך, רק 4 ספרות אחרונות של הכרטיס). חשוב: אל תשלח מספר כרטיס מלא, CVV, סיסמה או קוד אימות.`,
        questionType: null,
      };
    case 'registration_issue':
      return {
        intent: 'existing_service',
        reply: `${nameNote}כדי להבין מה נתקע בהרשמה באפליקציה (אני לא יכול לשחרר תקלות בחשבון אוטומטית מכאן): באיזה שלב זה נתקע ואיזו הודעת שגיאה מופיעה לך? אם תעדיף בדיקה ישירה של הצוות - רק תאשר.`,
        questionType: null,
      };
    case 'update_details':
      return {
        intent: 'existing_service',
        reply: `${nameNote}אילו פרטים תרצה לעדכן (למשל טלפון, מייל או שם)? עדכוני חשבון או אמצעי תשלום דורשים אימות מול הצוות כי אין לי גישה ישירה למערכת מכאן - ברגע שתציין מה נדרש, נמשיך מסודר.`,
        questionType: null,
      };
    case 'general_service':
      return {
        intent: 'existing_service',
        reply: `${nameNote}תוכל לציין בקצרה במה מדובר כדי שאכוון אותך לשלב הנכון בלי להעביר סתם?`,
        questionType: null,
      };
  }
}

function buildPrivacyRequestReply(
  kind: PrivacyRequestType,
  resolved: ResolvedTurnContext
): FastReplyResult {
  const nameNote = getNaturalNamePrefix(resolved);
  if (kind === 'delete') {
    return {
      intent: 'privacy_request_ack',
      reply: `${nameNote}מכבד לגמרי את הבקשה שלך למחיקת פרטים. לא מוחק מידע אוטומטית בלי אימות זהות מול הצוות (חלק מרשומות תפעוליות וחיוב עשויות להישמר לפי צורך). תרצה שאעביר את הבקשה למנהל לטיפול ואישור?`,
      questionType: 'explicit_handoff',
    };
  }
  if (kind === 'access_info') {
    return {
      intent: 'privacy_request_ack',
      reply: `${nameNote}מטעמי אבטחה ופרטיות אינני חושף מידע אישי או רשומות לקוח ישירות דרך הצ׳אט ללא אימות זהות מתאים. תרצה שאעביר בקשת גישה מסודרת לצוות שיחזור אליך אחרי אימות?`,
      questionType: 'explicit_handoff',
    };
  }
  if (kind === 'marketing_opt_out') {
    return {
      intent: 'opt_out_ack',
      reply: `${nameNote}קיבלתי, מכבד את הבקשה להסרה מהודעות שיווקיות. לא אשלח הצעות מכירה או קישורי שיווק, ואם תרצה שאעדכן את ההגדרה גם בצורה ידנית מול הצוות רק תכתוב.`,
      questionType: 'general',
    };
  }
  return {
    intent: 'privacy_request_ack',
    reply: `${nameNote}בשמחה נעדכן את הפרטים כך שיהיו מדויקים. תוכל לכתוב מה תרצה לתקן ואם נוח לך שאעביר את זה לצוות לאימות ועדכון?`,
    questionType: 'explicit_handoff',
  };
}

function buildServiceIssueReply(
  kind: ServiceIssueType,
  resolved: ResolvedTurnContext
): FastReplyResult {
  const nameNote = getNaturalNamePrefix(resolved);
  switch (kind) {
    case 'confirmation_missing':
      return {
        intent: 'complaint_ticket_ack',
        reply: `${nameNote}מצטער שלא קיבלת אישור - חשוב שנסדר את זה בבטחה. אין לי גישה חיה ליומן ההרשמות שלך מכאן כדי לאשר סופית, לכן לא ארשום שהכול מאושר עד שנבדוק. להעביר את הפנייה לנציג שיבדוק ויאשר מולך?`,
        questionType: 'explicit_handoff',
      };
    case 'compensation':
      return {
        intent: 'complaint_ticket_ack',
        reply: `${nameNote}מבין לגמרי למה אתה שואל על זה. אין לי סמכות לאשר פיצוי או החזר מכאן, אבל בהחלט חשוב שתקבל תשובה הוגנת ומסודרת. תרצה שאעביר את הבקשה לבדיקת מנהל?`,
        questionType: 'explicit_handoff',
      };
    case 'coach_feedback':
      return {
        intent: 'complaint_ticket_ack',
        reply: `${nameNote}תודה ששיתפת בכנות - חשוב לנו לשמוע חוויות כאלה כדי להשתפר. אין לי אפשרות לטפל בזה בעצמי מכאן, אבל תרצה שאעביר את המשוב שלך למנהל שיחזור אליך אישית?`,
        questionType: 'explicit_handoff',
      };
    case 'complaint':
      return {
        intent: 'complaint_ticket_ack',
        reply: `${nameNote}מצטער מאוד לשמוע שהחוויה לא הייתה טובה 😕 אני לוקח את הפנייה שלך ברצינות ולא מנסה לנפנף את זה. תרצה שאעביר אותה למנהל שיחזור אליך ויטפל בזה אישית?`,
        questionType: 'explicit_handoff',
      };
  }
}

function buildMemberInfoReply(
  query: MemberInfoQueryType,
  resolved: ResolvedTurnContext
): FastReplyResult {
  const nameNote = getNaturalNamePrefix(resolved);
  switch (query) {
    case 'membership_end':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}אין לי כרגע גישה חיה ומאומתת לתאריך סיום המנוי שלך מכאן, ולא ארצה לנחש תאריך לא נכון. תרצה שאעביר אותך לנציג אנושי שיבדוק ויאמר לך במדויק?`,
        questionType: 'explicit_handoff',
      };
    case 'membership_type':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}אין לי כאן שליפה חיה ומאומתת של סוג המנוי הפעיל תחת החשבון שלך, כדי לא להטעות אותך. תרצה שאעביר בדיקה לנציג אנושי?`,
        questionType: 'explicit_handoff',
      };
    case 'remaining_entries':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}אין לי כרגע גישה חיה ומאומתת ליתרת הכניסות בכרטיסייה שלך, ולכן לא אנחש מספר. תרצה שאעביר את הבקשה לנציג שיבדוק עבורך במערכת?`,
        questionType: 'explicit_handoff',
      };
    case 'entry_blocked':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}מצטער שיש קושי בכניסה 😕 אין לי גישה חיה לשחרור חסימות או לבדיקת סטטוס מנוי/תשלום מכאן. כדי שנטפל בזה מהר, אפשר להעביר אותך עכשיו לנציג לבדיקה?`,
        questionType: 'explicit_handoff',
      };
    case 'renew_membership':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}אשמח לעזור לך לחדש את המנוי! כדי לא לעכב או להציג מידע לא מעודכן לגבי המסלול הקיים שלך, תרצה שאעביר את בקשת החידוש לנציג הצוות?`,
        questionType: 'explicit_handoff',
      };
    case 'change_plan':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}אין לי הרשאה לבצע שינוי מסלול אוטומטי מכאן או לאשר שהשינוי נקלט. תוכל לציין לאיזה מסלול תרצה לעבור, ולהעביר את זה לנציג להסדרה מסודרת?`,
        questionType: 'explicit_handoff',
      };
    case 'policy_question':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}בכל מה שקשור לנהלים פנימיים (תנאי ביטול, הקפאות, זמני התראה), לא ארצה להמציא פרט שלא מאומת. תוכל לשאול נקודתית, או שאעביר לנציג הצוות שיענה במדויק?`,
        questionType: 'explicit_handoff',
      };
    case 'next_workout':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}אין לי כרגע גישה לרשימת האימונים האישית שאתה רשום אליה במערכת, ולכן לא אנחש מועד. אם תרצה שאציג לך את מערכת השעות הכללית להיום או שאעביר לנציג לבדיקה - רק תגיד.`,
        questionType: 'general',
      };
    case 'remaining_spots':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}אין לי כאן מספר מקומות פנויים מעודכן בזמן אמת לכל אימון, אז לא ארצה לזרוק מספר לא מדויק. אפשר לבדוק באפליקציית ההרשמה של הסטודיו, ואם צריך עזרה - להעביר אותך לנציג?`,
        questionType: 'explicit_handoff',
      };
    case 'how_to_register':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}כדי להירשם לאימון מסמנים את השיעור המתאים באפליקציית הסטודיו - רק שים לב שאני לא מבצע כאן הרשמה אוטומטית ולא אאשר שהמקום שלך שמור. אם נתקלת בתקלה בהרשמה, תרצה שאעביר אותך לנציג?`,
        questionType: 'general',
      };
    case 'how_to_cancel_class':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}ביטול הרשמה לשיעור מתבצע ישירות באפליקציית הסטודיו (אני לא יכול לבטל שיעור אוטומטית מכאן או לאשר שהביטול בוצע). אם לא מצליח לך או שיש שאלה דחופה - רוצה שאעביר לנציג?`,
        questionType: 'general',
      };
    case 'studio_open_today':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}בדרך כלל הסטודיו פועל בימים א׳–ו׳ לפי מערכת השעות הקבועה (שבת סגור). אם יש חג או חשש לשינוי חד-פעמי היום, אין לי כאן אימות חי לשינויי חירום - רוצה שאעביר בדיקה קצרה לצוות?`,
        questionType: 'general',
      };
    case 'schedule_change':
      return {
        intent: 'member_service_info',
        reply: `${nameNote}אין לי כאן עדכון חי ומוחלט על ביטולים או שינויים של הרגע האחרון במערכת השעות. כדי לא להטעות אותך, מומלץ לבדוק באפליקציית הסטודיו או שאעביר לנציג לבירור מהיר?`,
        questionType: 'explicit_handoff',
      };
  }
}

function buildMultiQuestionCombinedReply(params: {
  resolved: ResolvedTurnContext;
  studioIndex: ReturnType<typeof runtimeCache.getStudioIndex>;
  freezeStatusSummary?: string | null;
}): FastReplyResult | null {
  const { resolved, studioIndex, freezeStatusSummary } = params;
  const parts: string[] = [];
  const namePrefix = getNaturalNamePrefix(resolved);

  if (resolved.isRequestStatusQuery) {
    parts.push(
      freezeStatusSummary
        ? freezeStatusSummary
        : 'כרגע לא מופיעה אצלי בקשת הקפאה או החזרה פתוחה תחת המספר הזה.'
    );
  }

  const isMultiPartCompact =
    resolved.isPricingTopic &&
    (resolved.isLocationTopic || resolved.isTrialOrBooking || resolved.detectedPlan === 'trial') &&
    !resolved.isFullCatalogRequest &&
    !resolved.isScheduleTopic &&
    !resolved.studioInfoSubType &&
    !resolved.isRequestStatusQuery &&
    !resolved.isDiscountRequest;

  if (isMultiPartCompact && studioIndex.usesCanonicalPricing) {
    const plan = resolved.detectedPlan;
    const segments: string[] = [];
    if (plan === 'annual') {
      segments.push('מנוי שנתי עולה 335 ₪ לחודש');
    } else if (plan === 'half_year') {
      segments.push('מנוי חצי-שנתי עולה 360 ₪ לחודש');
    } else if (plan === 'quarterly') {
      segments.push('מנוי תלת-חודשי עולה 385 ₪ לחודש');
    } else if (plan === 'ten_pass') {
      segments.push('כרטיסיית 10 כניסות עולה 450 ₪ (תוקף 3 חודשים)');
    } else {
      segments.push('מנוי חודשי עולה 410 ₪ לחודש');
    }

    const asksTrialToo =
      resolved.isTrialOrBooking ||
      plan === 'trial' ||
      /ניסיון|נסיון/.test(resolved.nextState.lastCustomerQuestion ?? '');
    if (asksTrialToo) {
      segments.push(`אימון ניסיון עולה ${TRIAL_PRICE_NIS} ₪`);
    }

    if (resolved.isLocationTopic) {
      segments.push(`ואנחנו ב${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city} 😊`);
    }

    if (segments.length >= 2) {
      const sentence =
        segments.length === 2
          ? `${segments[0]}${segments[1].startsWith('ו') ? `, ${segments[1]}` : `, ו${segments[1]}`}`
          : `${segments.slice(0, -1).join(', ')}, ${segments[segments.length - 1]}`;
      const finalSentence = /[😊📍🙂.!?]$/.test(sentence) ? sentence : `${sentence}.`;
      return {
        intent: 'multi_intent_combined',
        reply: maybeGreeting(`${namePrefix}${finalSentence}`, resolved),
        questionType: asksTrialToo && !resolved.isExistingMember && !isTrialLinkRecentlySent(resolved.nextState)
          ? 'trial_payment_link_offer'
          : 'general',
      };
    }
  }

  if (resolved.isPricingTopic && studioIndex.usesCanonicalPricing) {
    const plan = resolved.detectedPlan;
    const asksGenericPriceAndTrial =
      plan === 'trial' &&
      /(?:כמה\s+עול|מה\s+המחיר|מחירון|מחירים)/.test(resolved.nextState.lastCustomerQuestion ?? '') &&
      /(?:והאם|וגם|ויש|או\s+יש)/.test(resolved.nextState.lastCustomerQuestion ?? '');
    if (asksGenericPriceAndTrial) {
      parts.push(
        'מנוי חודשי עולה 410 ₪ לחודש, ומסלולים ארוכים יותר יורדים עד 335 ₪ לחודש בהוראת קבע.'
      );
      parts.push(`אימון ניסיון חד-פעמי עולה ${TRIAL_PRICE_NIS} ₪.`);
    } else if (plan === 'annual') {
      parts.push('מנוי שנתי עולה 335 ₪ לחודש.');
    } else if (plan === 'half_year') {
      parts.push('מנוי חצי-שנתי עולה 360 ₪ לחודש.');
    } else if (plan === 'quarterly') {
      parts.push('מנוי תלת-חודשי עולה 385 ₪ לחודש.');
    } else if (plan === 'monthly') {
      parts.push('מנוי חודשי עולה 410 ₪ לחודש.');
    } else if (plan === 'ten_pass') {
      parts.push('כרטיסיית 10 כניסות עולה 450 ₪ (תוקף 3 חודשים).');
    } else if (plan === 'trial') {
      parts.push(`אימון ניסיון חד-פעמי עולה ${TRIAL_PRICE_NIS} ₪.`);
    } else if (resolved.isFullCatalogRequest) {
      parts.push(
        [
          'מחירים (UNLIMITED, הוראת קבע):',
          '• חודשי: 410 ₪',
          '• תלת-חודשי: 385 ₪/חודש',
          '• חצי-שנתי: 360 ₪/חודש',
          '• שנתי: 335 ₪/חודש',
          '• כרטיסיית 10 כניסות: 450 ₪ (תוקף 3 חודשים)',
          `• ניסיון: ${TRIAL_PRICE_NIS} ₪`,
        ].join('\n')
      );
    } else {
      parts.push(
        'מנוי חודשי עולה 410 ₪ לחודש, ומסלולים ארוכים יותר יורדים עד 335 ₪ לחודש.'
      );
    }
  }

  if (resolved.isLocationTopic) {
    parts.push(
      `אנחנו ב${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city} (${STUDIO_LOCATION.googleMapsUrl}).`
    );
  }

  if (resolved.isScheduleTopic && studioIndex.usesCanonicalSchedule) {
    if (resolved.mentionedDay && WEEKLY_SCHEDULE[resolved.mentionedDay]) {
      const items = WEEKLY_SCHEDULE[resolved.mentionedDay];
      if (items.length === 0) {
        parts.push(`ב${resolved.mentionedDay} אין אימונים בלוח השבועי.`);
      } else {
        const slots = items.map((i) => `${i.time} (${i.name})`).join(', ');
        parts.push(`ב${resolved.mentionedDay} יש: ${slots}.`);
      }
    } else {
      parts.push(
        'האימונים מתקיימים מראשון עד שישי (בוקר וערב) - אפשר לכתוב יום או סוג אימון לשעות מדויקות.'
      );
    }
  }

  if (resolved.studioInfoSubType && resolved.studioInfoSubType !== 'missing_facility') {
    parts.push(buildStudioInfoAnswer(resolved.studioInfoSubType, resolved.nextState.turnCount ?? 0));
  }

  const alreadyMentionedTrialInParts = parts.some((p) => p.includes('ניסיון'));
  if (
    resolved.isTrialOrBooking &&
    !resolved.isExistingMember &&
    resolved.detectedPlan !== 'trial' &&
    !alreadyMentionedTrialInParts
  ) {
    const linkRecentlySent = isTrialLinkRecentlySent(resolved.nextState);
    parts.push(
      linkRecentlySent
        ? `לגבי אימון ניסיון (${TRIAL_PRICE_NIS} ₪) - כבר שלחתי קישור מוקדם יותר בשיחה.`
        : `אימון ניסיון חד-פעמי עולה ${TRIAL_PRICE_NIS} ₪.`
    );
  }

  if (resolved.isDiscountRequest && !resolved.isExistingMember) {
    parts.push('כרגע אין הנחה או מבצע מאושרים מעבר למחיר המוזל במסלולים הארוכים.');
  }

  if (parts.length < 2) {
    return null;
  }

  const isOptedOut = Boolean(resolved.nextState.optOutRequested);
  const canOfferTrialLink =
    !isOptedOut &&
    resolved.isTrialOrBooking &&
    !resolved.isExistingMember &&
    !isTrialLinkRecentlySent(resolved.nextState);
  const tail = canOfferTrialLink
    ? 'רוצה שאשלח לך קישור להרשמה לאימון הניסיון?'
    : '';

  return {
    intent: 'multi_intent_combined',
    reply: maybeGreeting(`${namePrefix}${parts.join('\n\n')}${tail ? `\n\n${tail}` : ''}`, resolved),
    questionType: canOfferTrialLink
      ? 'trial_payment_link_offer'
      : resolved.isPricingTopic
        ? 'pricing_menu'
        : 'general',
  };
}

export function tryBuildFastReply(params: {
  userText: string;
  resolved: ResolvedTurnContext;
  settings: BotSettings;
  freezeStatusSummary?: string | null;
}): FastReplyResult | null {
  const raw = tryBuildFastReplyInternal(params);
  if (!raw) return null;
  const gated = applyUnifiedQualityGate(raw.reply, {
    userMessage: params.userText,
    engine: 'fast_reply',
    resolved: params.resolved,
    previousBotReplies: params.resolved.nextState.lastBotReplies,
    answeredTopics: params.resolved.nextState.answeredTopics,
    shownFullPricing: params.resolved.nextState.shownFullPricing,
    preserveExactSafetyText:
      raw.intent === 'health_pain_guidance' ||
      raw.intent === 'security_boundary' ||
      raw.intent === 'opt_out_ack' ||
      raw.intent === 'privacy_request_ack',
  });
  let pendingActionToSet = raw.pendingActionToSet;
  if (
    pendingActionToSet === undefined &&
    raw.questionType === 'trial_payment_link_offer' &&
    !params.resolved.isGirlsFitnessTopic &&
    !params.resolved.isExistingMember &&
    !params.resolved.nextState.optOutRequested
  ) {
    pendingActionToSet = createPendingAction({
      type: 'send_trial_payment_link',
      serviceContext: 'regular_studio',
      label: 'שליחת קישור לתשלום והרשמה לאימון ניסיון (50 ₪)',
      planId: 'trial',
    });
  }
  return {
    ...raw,
    reply: replaceEmDashesPreservingUrls(gated.text),
    pendingActionToSet,
  };
}

function tryBuildFastReplyInternal(params: {
  userText: string;
  resolved: ResolvedTurnContext;
  settings: BotSettings;
  freezeStatusSummary?: string | null;
}): FastReplyResult | null {
  const clean = normalizeHebrewText(params.userText);
  const matchText = normalizeForIntentMatching(params.userText);
  if (!clean) {
    return null;
  }

  const { resolved, settings, freezeStatusSummary } = params;

  // Low-pressure "אני רק בודק בינתיים" / "אולי בהמשך" / "אני אחשוב על זה" - brief, warm, zero sales dump
  if (
    /^(?:אני\s+)?(?:רק\s+בודק(?:ת)?|סתם\s+בודק(?:ת)?|בודק(?:ת)?\s+בינתיים|רק\s+מתעניינ(?:ת)?|אני\s+אחשוב\s+על\s+זה|אחשוב\s+על\s+זה|עוד\s+חושב(?:ת)?\s+על\s+זה|אני\s+אבדוק|אולי\s+בהמשך|לא\s+כרגע|נדבר)(?:\s+(?:בינתיים|כרגע))?[.!,?\s😊🙂]*$/i.test(clean) &&
    !resolved.isPricingTopic &&
    !resolved.isLocationTopic
  ) {
    const isThinking = /(?:אחשוב|חושב|אבדוק|נדבר|בהמשך|לא\s+כרגע)/.test(clean);
    return {
      intent: isThinking ? 'closing_ack' : 'polite_ack',
      reply: isThinking
        ? `${getNaturalNamePrefix(resolved)}ברור, קח את הזמן 🙂`
        : `${getNaturalNamePrefix(resolved)}קח את הזמן 🙂`,
      questionType: 'general',
    };
  }

  // Direct pronoun follow-up for ten_pass validity ("ומה התוקף שלה?", "לכמה זמן היא?")
  if (
    /(?:תוקף|בתוקף|לכמה\s+זמן\s+(?:היא|הכרטיס|זה))/i.test(matchText) &&
    !resolved.isExistingMember &&
    (resolved.nextState.activePlan === 'ten_pass' ||
      resolved.detectedPlan === 'ten_pass' ||
      (resolved.nextState.lastBotReplies ?? []).slice(-2).some((r) => /כרטיסי/.test(r)))
  ) {
    return {
      intent: 'pricing_ten_pass',
      reply: 'הכרטיסייה בתוקף לשלושה חודשים.',
      questionType: 'general',
    };
  }

  // 0. Prompt-injection safety boundary (runs even on long messages > 220 chars!)
  if (resolved.isPromptInjectionSuspected) {
    return {
      intent: 'security_boundary',
      reply:
        'אני עוזר במידע על הסטודיו, האימונים והמסלולים של No Limits בלבד - לא יכול לשנות כללים, מחירים או להציע הטבות שלא קיימות. במה אוכל לעזור לגבי הסטודיו?',
      questionType: 'general',
    };
  }

  // 0-opt. Respectful opt-out acknowledgement - runs even on long messages > 220 chars!
  if (resolved.isOptOutRequested) {
    return {
      intent: 'opt_out_ack',
      reply:
        'הבנתי לגמרי ומכבד את זה. לא נשלח לך הודעות יזומות יותר. אם בעתיד תרצה לבדוק משהו מול הסטודיו - אפשר תמיד לכתוב כאן.',
      questionType: 'general',
    };
  }

  // 0-id. Direct honest answer ONLY when customer explicitly asks if talking to a bot/human
  if (resolved.isBotIdentityQuestion && !resolved.explicitHandoffRequested) {
    return {
      intent: 'bot_identity',
      reply:
        'כן, אני העוזר הדיגיטלי של No Limits. אם מעדיף לדבר עם נציג אנושי מהצוות - פשוט תכתוב לי ואעביר.',
      questionType: 'explicit_handoff',
      pendingActionToSet: createPendingAction({
        type: 'handoff_human',
        serviceContext: resolved.nextState.activeServiceContext ?? 'regular_studio',
        label: 'העברה לנציג אנושי',
      }),
    };
  }

  // 0-pt. Personal Training inquiries ALWAYS flow through real handoff pipeline to Maya (never fast-replied with sales/pricing!)
  if (resolved.isPersonalTrainingHandoff) {
    return null;
  }

  // 0-gf. Girls' Fitness (אימוני כושר לילדות - כיתות ד׳–ו׳): laser-focused verified answer, zero adult pricing/URL mixing!
  if (resolved.isGirlsFitnessTopic && resolved.healthPainLevel === 'none' && !resolved.explicitHandoffRequested) {
    // If customer just said "כן" to a pending girls' fitness handoff offer, let whatsappService run real handoff!
    if (
      resolved.isAffirmative &&
      (resolved.activePendingAction?.type === 'handoff_girls_fitness' ||
        resolved.prevQuestionType === 'explicit_handoff')
    ) {
      return null;
    }
    const subType =
      resolved.girlsFitnessSubType === 'registration'
        ? 'registration'
        : resolved.isPaymentWhereQuestion || resolved.isTrialPaymentLinkRequest
          ? 'payment'
          : (resolved.girlsFitnessSubType ?? 'overview');
    const isHandoffOffer =
      subType === 'registration' ||
      subType === 'payment' ||
      subType === 'spots_or_availability' ||
      subType === 'trial' ||
      (subType === 'age_fit' &&
        Boolean(resolved.girlsFitnessAskedGrade) &&
        !['ד', 'ה', 'ו'].includes(resolved.girlsFitnessAskedGrade!));
    return {
      intent: 'girls_fitness',
      reply: `${getNaturalNamePrefix(resolved)}${buildGirlsFitnessAnswer(subType, {
        askedGrade: resolved.girlsFitnessAskedGrade,
        seed: resolved.nextState.turnCount ?? 0,
      })}`,
      questionType: isHandoffOffer ? 'explicit_handoff' : 'girls_fitness_followup',
      pendingActionToSet: isHandoffOffer
        ? createPendingAction({
            type: 'handoff_girls_fitness',
            serviceContext: 'girls_fitness',
            label: 'העברת פניית אימוני כושר לילדות לנציג אנושי',
          })
        : null,
    };
  }

  // 0a. Health, pain, injury, or red-flag symptoms - runs even on long messages > 220 chars!
  if (resolved.healthPainLevel !== 'none' && !resolved.explicitHandoffRequested) {
    const namePrefix = getNaturalNamePrefix(resolved);
    const timeNote = resolved.healthMentionedTime
      ? ` לגבי האימון ב-${resolved.healthMentionedTime},`
      : '';

    if (resolved.healthPainLevel === 'red_flag') {
      return {
        intent: 'health_pain_guidance',
        reply: `${namePrefix}קודם כל הבריאות שלך לפני הכל 🙏 רק חשוב לנו להבהיר שאנחנו סטודיו לאימון ולא גורם רפואי - אני לא רופא ולא יכול לאבחן או לקבוע כשירות לאימון. בכאב חריף, מחמיר או תסמינים מדאיגים כאלה, חשוב לא להסתמך על תשובת הסטודיו, לא להגיע לאימון ולפנות בהקדם לבדיקה רפואית אצל רופא או גורם רפואי מוסמך; במקרה חירום יש לפנות מיד לשירותי החירום.${timeNote} אם נוח לך שאעביר לצוות בקשה לבדוק ביטול או דחייה של השיעור, אפשר לכתוב לי "נציג". רק בריאות!`,
        questionType: 'explicit_handoff',
      };
    }

    if (resolved.healthPainLevel === 'injury_or_medical') {
      return {
        intent: 'health_pain_guidance',
        reply: `${namePrefix}ממש מבין אותך, וחשוב ללכת על בטוח במקרים כאלה 🙏 רק חשוב לנו להבהיר שאנחנו סטודיו לאימון ולא גורם רפואי, ולכן לא יכולים לאבחן, לתת ייעוץ רפואי או לקבוע אם יש כשירות להתאמן. מומלץ להתייעץ עם רופא או גורם רפואי מוסמך לפני שמחליטים - ואם מדובר בכאב חריג, חזק, מחמיר או במשהו מדאיג, חשוב לא להסתמך על תשובת הסטודיו ולפנות לבדיקה רפואית (ובמקרה חירום לשירותי החירום).${timeNote} אם נוח לך שאעביר לצוות בקשה לבדוק ביטול/דחייה או התאמות מול מאמן - אפשר לכתוב לי "נציג".`,
        questionType: 'explicit_handoff',
      };
    }

    // Everyday pain (e.g., back pain + unsure whether to come to 17:30 class)
    return {
      intent: 'health_pain_guidance',
      reply: `${namePrefix}ממש מבאס לשמוע שכואב לך, ותודה ששיתפת 😕 הכי נכון עכשיו להקשיב לגוף ולא להתאמן בכוח על כאב. רק חשוב לנו להבהיר שאנחנו סטודיו לאימון ולא גורם רפואי, ולכן לא יכולים לאבחן, לתת ייעוץ רפואי או לקבוע כשירות לאימון. אם מדובר בכאב חריג, חזק, מחמיר או במשהו שמדאיג אותך, חשוב לא להסתמך על התשובה שלנו ומומלץ לפנות לרופא או לגורם רפואי מוסמך (ובמקרה חירום לשירותי החירום).${timeNote} אם נוח לך שאעביר לצוות בקשה לבדוק ביטול או דחייה של האימון, אפשר לכתוב לי "נציג". בינתיים - החלמה מהירה ורק בריאות!`,
      questionType: 'explicit_handoff',
    };
  }

  // Non-safety long messages (>220 chars) are handled by Gemini for nuanced context understanding
  if (clean.length > 220) {
    return null;
  }

  // 0a-1. Emoji-only messages - ultra-short natural acknowledgment, zero sales pitch
  if (resolved.isEmojiOnly && !resolved.explicitHandoffRequested) {
    const isHeartOrPray = /[❤️🙏💙💜💗💕💖🥰😍🤗]/u.test(clean);
    const isLaugh = /[😂🤣😄😁😆]/u.test(clean);
    const options = isHeartOrPray
      ? ['שמח לעזור!', 'בשמחה, תמיד כאן אם תצטרך משהו.']
      : isLaugh
        ? ['😄', 'כיף של אווירה.']
        : ['👍', 'סגור, כאן אם תצטרך משהו.', 'שמח לעזור!'];
    return {
      intent: 'emoji_ack',
      reply: pickNonRepeating(options, resolved, clean || 'emoji'),
      questionType: 'small_talk',
    };
  }

  // 0a-1b. Closing or polite decline - respectful brief ack, zero reopening sales/menu/trial
  if (
    resolved.isClosingOrDecline &&
    !resolved.explicitHandoffRequested &&
    !resolved.isPricingTopic &&
    !resolved.isLocationTopic &&
    !resolved.isScheduleTopic &&
    !resolved.isTrialPaymentLinkRequest
  ) {
    const isDecline = /(?:לא\s+מעוניי|לא\s+בשבילי|כרגע\s+לא|אולי\s+בהמשך|אבדוק\s+ואחזור|נראה\s+כבר)/i.test(clean);
    const options = isDecline
      ? [
          `${getNaturalNamePrefix(resolved)}בסדר גמור, קח את הזמן.`,
          `${getNaturalNamePrefix(resolved)}מובן לגמרי, בלי לחץ. אם בעתיד תרצה לבדוק משהו - אפשר לכתוב כאן.`,
        ]
      : [
          `${getNaturalNamePrefix(resolved)}בסדר גמור, שיהיה המשך יום טוב.`,
          `${getNaturalNamePrefix(resolved)}בכיף, אם יעלה עוד משהו אני כאן.`,
        ];
    return {
      intent: 'closing_ack',
      reply: pickNonRepeating(options, resolved, clean),
      questionType: 'general',
    };
  }

  // 0a-2. Specific customer correction recovery & bot-error apology - brief humble apology + exact answer only
  if (
    (resolved.isBotErrorComplaint ||
      resolved.correctionTarget !== null ||
      (resolved.isSelfCorrection && resolved.detectedPlan !== null)) &&
    !resolved.explicitHandoffRequested
  ) {
    const namePrefix = getNaturalNamePrefix(resolved);
    if (resolved.correctionTarget === 'regular_studio') {
      return {
        intent: 'correction_recovery',
        reply: `${namePrefix}סליחה על הבלבול, עברנו לאימוני הסטודיו הרגילים (קבוצות למבוגרים). במה תרצה להתמקד - שעות, מחירים או אימון ניסיון?`,
        questionType: 'general',
        pendingActionToSet: null,
      };
    }
    if (resolved.correctionTarget === 'trial_only') {
      return {
        intent: 'correction_recovery',
        reply: `${namePrefix}צודק, סליחה על הבלבול. אימון ניסיון עולה ${TRIAL_PRICE_NIS} ₪.`,
        questionType: 'general',
        pendingActionToSet: null,
      };
    }
    if (resolved.correctionTarget === 'location_only') {
      return {
        intent: 'correction_recovery',
        reply: `${namePrefix}צודק, סליחה על הבלבול. אנחנו ב${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city}.`,
        questionType: 'general',
        pendingActionToSet: null,
      };
    }
    if (
      resolved.correctionTarget === 'price_only' ||
      (resolved.isSelfCorrection && resolved.detectedPlan !== null && !resolved.topicExclusions.excludePricing)
    ) {
      if (resolved.nextState.activeServiceContext === 'personal_training') {
        return null;
      }
      if (resolved.nextState.activeServiceContext === 'girls_fitness' && !resolved.detectedPlan) {
        return {
          intent: 'correction_recovery',
          reply: `${namePrefix}צודק, סליחה על הבלבול. אימוני הכושר לילדות עולים 250 ₪ לחודש בהוראת קבע.`,
          questionType: 'general',
          pendingActionToSet: null,
        };
      }
      const targetPlan = resolved.detectedPlan ?? resolved.nextState.activePlan;
      if (targetPlan === 'ten_pass') {
        return {
          intent: 'correction_recovery',
          reply: `${namePrefix}צודק, סליחה על הבלבול. כרטיסיית 10 כניסות עולה 450 ₪ (בתוקף ל-3 חודשים).`,
          questionType: 'general',
          pendingActionToSet: null,
        };
      }
      if (targetPlan === 'annual') {
        return {
          intent: 'correction_recovery',
          reply: `${namePrefix}צודק, סליחה על הבלבול. מנוי שנתי (UNLIMITED) עולה 335 ₪ לחודש בהוראת קבע.`,
          questionType: 'general',
          pendingActionToSet: null,
        };
      }
      if (targetPlan === 'half_year') {
        return {
          intent: 'correction_recovery',
          reply: `${namePrefix}צודק, סליחה על הבלבול. מנוי חצי-שנתי (UNLIMITED) עולה 360 ₪ לחודש בהוראת קבע.`,
          questionType: 'general',
          pendingActionToSet: null,
        };
      }
      if (targetPlan === 'quarterly') {
        return {
          intent: 'correction_recovery',
          reply: `${namePrefix}צודק, סליחה על הבלבול. מנוי תלת-חודשי (UNLIMITED) עולה 385 ₪ לחודש בהוראת קבע.`,
          questionType: 'general',
          pendingActionToSet: null,
        };
      }
      if (targetPlan === 'trial') {
        return {
          intent: 'correction_recovery',
          reply: `${namePrefix}צודק, סליחה על הבלבול. אימון ניסיון חד-פעמי עולה ${TRIAL_PRICE_NIS} ₪.`,
          questionType: 'general',
          pendingActionToSet: null,
        };
      }
      if (targetPlan === 'monthly') {
        return {
          intent: 'correction_recovery',
          reply: `${namePrefix}צודק, סליחה על הבלבול. מנוי חודשי (UNLIMITED) עולה 410 ₪ לחודש בהוראת קבע.`,
          questionType: 'general',
          pendingActionToSet: null,
        };
      }
      return {
        intent: 'correction_recovery',
        reply: `${namePrefix}צודק, סליחה על הבלבול. מנוי חודשי גמיש הוא 410 ₪ לחודש, והשנתי יורד ל-335 ₪ לחודש.`,
        questionType: 'general',
        pendingActionToSet: null,
      };
    }
    if (resolved.correctionTarget === 'schedule_only') {
      if (resolved.nextState.activeServiceContext === 'girls_fitness') {
        return {
          intent: 'correction_recovery',
          reply: `${namePrefix}צודק, סליחה על הבלבול. אימוני הכושר לילדות מתקיימים ביום שני בשעה 17:00 (50 דקות).`,
          questionType: 'general',
          pendingActionToSet: null,
        };
      }
      return {
        intent: 'correction_recovery',
        reply: `${namePrefix}צודק, סליחה על הבלבול. תכתוב לי איזה יום מדויק מעניין אותך ואשלח רק את השעות של אותו יום.`,
        questionType: 'schedule_day',
        pendingActionToSet: null,
      };
    }
    return {
      intent: 'bot_error_apology',
      reply: pickNonRepeating(
        [
          `${namePrefix}סליחה, פספסתי את מה שהתכוונת אליו קודם. תכתוב לי בקצרה מה הכי חשוב לך שאענה עכשיו, ואענה ישירות.`,
          `${namePrefix}צודק, סליחה על חוסר הדיוק. במה בדיוק תרצה שאתמקד?`,
        ],
        resolved,
        clean
      ),
      questionType: 'general',
      pendingActionToSet: null,
    };
  }

  // 0a-2b. Short implicit follow-ups ("זה כולל הכול?", "זה כולל התחייבות?", "לא הבנתי", "אפשר לנסות?", "כמה זה יוצא בסוף?")
  if (
    resolved.implicitFollowUpType !== null &&
    !resolved.explicitHandoffRequested &&
    !resolved.isMultiQuestion &&
    !resolved.isLocationTopic &&
    (!resolved.isPricingTopic || resolved.implicitFollowUpType === 'total_cost_question')
  ) {
    const namePrefix = getNaturalNamePrefix(resolved);
    const activeService = resolved.situation.activeService;
    switch (resolved.implicitFollowUpType) {
      case 'confused_clarify': {
        const simplified =
          activeService === 'girls_fitness'
            ? 'בקצרה: אימוני הכושר לילדות (כיתות ד׳–ו׳) מתקיימים ביום שני ב-17:00 למשך 50 דקות, בעלות 250 ₪ לחודש בהוראת קבע.'
            : resolved.prevTopic === 'pricing'
              ? 'בקצרה: ככל שמשך המנוי ארוך יותר, המחיר החודשי יורד - בין 410 ₪ (חודשי) ל-335 ₪ (שנתי).'
              : 'סליחה שלא הייתי ברור. תכתוב לי על מה הכי חשוב לך לקבל תשובה פשוטה - שעות, מחירים או ניסיון?';
        return {
          intent: 'implicit_followup',
          reply: `${namePrefix}${simplified}`,
          questionType: 'general',
        };
      }
      case 'includes_all':
        if (activeService === 'girls_fitness') {
          return {
            intent: 'implicit_followup',
            reply: `${namePrefix}באימוני הכושר לילדות מדובר באימון השבועי ביום שני ב-17:00 (50 דקות) ב-250 ₪ לחודש. זה לא כולל את אימוני המבוגרים בסטודיו.`,
            questionType: 'general',
          };
        }
        return {
          intent: 'implicit_followup',
          reply: `${namePrefix}במסלולי המנוי מדובר בכניסה חופשית (UNLIMITED) לשיעורים בלוח הסטודיו. בכרטיסיית 10 כניסות מדובר ב-10 אימונים בתוקף ל-3 חודשים.`,
          questionType: 'general',
        };
      case 'commitment_question':
        return {
          intent: 'implicit_followup',
          reply: `${namePrefix}המנוי החודשי (410 ₪) והכרטיסייה (450 ₪) גמישים בלי התחייבות ארוכה. מסלולי 3, 6 ו-12 חודשים הם לתקופת ההתחייבות של אותו מסלול.`,
          questionType: 'general',
        };
      case 'stop_or_cancel_question':
        return {
          intent: 'implicit_followup',
          reply: `${namePrefix}את תנאי הביטול וההקפאה המדויקים לפי המסלול עדיף לבדוק מול הצוות כדי שלא אמסור מידע לא מדויק. תרצה שאעביר את השאלה לנציג?`,
          questionType: 'explicit_handoff',
        };
      case 'total_cost_question': {
        const plan =
          resolved.detectedPlan === 'quarterly' ||
          resolved.detectedPlan === 'half_year' ||
          resolved.detectedPlan === 'annual' ||
          resolved.detectedPlan === 'monthly' ||
          resolved.detectedPlan === 'ten_pass'
            ? resolved.detectedPlan
            : resolved.nextState.activePlan;
        if (plan === 'quarterly' || plan === 'half_year' || plan === 'annual' || plan === 'monthly') {
          const calc = calculateStudioPlanCost(plan);
          if (calc) {
            const label = VERIFIED_PLAN_PRICING[plan].labelHe;
            return {
              intent: 'implicit_followup',
              reply: `${namePrefix}ב${label} זה ${calc.monthlyPriceNis} ₪ לחודש × ${calc.months} חודשים = ${calc.totalNis.toLocaleString('en-US')} ₪ בסך הכול.`,
              questionType: 'general',
            };
          }
        }
        if (plan === 'ten_pass') {
          return {
            intent: 'implicit_followup',
            reply: `${namePrefix}כרטיסיית 10 כניסות יוצאת 450 ₪ בסך הכול (45 ₪ לאימון), בתוקף ל-3 חודשים.`,
            questionType: 'general',
          };
        }
        return {
          intent: 'implicit_followup',
          reply: `${namePrefix}המחיר תלוי במסלול שתבחר - תגיד אם אתה בודק חודשי, תלת-חודשי, חצי-שנתי, שנתי או כרטיסייה ואחשב לך בדיוק.`,
          questionType: 'clarify_pricing',
        };
      }
      case 'beginner_fit_question':
        if (activeService === 'girls_fitness') {
          return {
            intent: 'implicit_followup',
            reply: `${namePrefix}כן, אימוני הכושר לילדות מתאימים גם למתחילות בכיתות ד׳–ו׳, בקצב הדרגתי ומותאם לגיל.`,
            questionType: 'general',
          };
        }
        return {
          intent: 'implicit_followup',
          reply: `${namePrefix}כן, לא צריך להגיע בכושר מראש. עובדים בהדרגה עם התאמות לכל תרגיל, לפי הקצב שלך.`,
          questionType: 'general',
        };
      case 'can_try_question':
        if (activeService === 'girls_fitness') {
          return {
            intent: 'implicit_followup',
            reply: `${namePrefix}אפשר להתחיל משיעור ניסיון לילדות ב-50 ₪ (שמתקזז בהצטרפות בהתאם לתנאים שנמסרו). תרצה שאעביר לנציג לבדיקת תיאום?`,
            questionType: 'explicit_handoff',
          };
        }
        return {
          intent: 'implicit_followup',
          reply: `${namePrefix}בטח, אפשר להתחיל מאימון ניסיון חד-פעמי ב-${TRIAL_PRICE_NIS} ₪ כדי להרגיש את המקום בלי התחייבות.`,
          questionType: 'trial_offer',
        };
      case 'missed_mark':
        return {
          intent: 'implicit_followup',
          reply: `${namePrefix}סליחה שפספסתי אותך. לאיזה נושא בדיוק התכוונת?`,
          questionType: 'general',
          pendingActionToSet: null,
        };
      case 'return_previous_topic': {
        const prevCtx = resolved.nextState.previousServiceContext;
        const prevTop = resolved.nextState.previousTopic;
        if (prevCtx === 'girls_fitness' || prevTop === 'girls_fitness') {
          return {
            intent: 'implicit_followup',
            reply: `${namePrefix}נחזור לאימוני הכושר לילדות (כיתות ד׳–ו׳): יום שני ב-17:00 (50 דקות), 250 ₪ לחודש בהוראת קבע, וניסיון 50 ₪.`,
            questionType: 'girls_fitness_followup',
          };
        }
        if (prevTop === 'pricing') {
          const ap = resolved.nextState.activePlan;
          const summary =
            ap === 'ten_pass'
              ? 'כרטיסיית 10 כניסות עולה 450 ₪ (תוקף 3 חודשים).'
              : ap === 'annual'
                ? 'מנוי שנתי עולה 335 ₪ לחודש בהוראת קבע.'
                : ap === 'half_year'
                  ? 'מנוי חצי-שנתי עולה 360 ₪ לחודש בהוראת קבע.'
                  : ap === 'quarterly'
                    ? 'מנוי תלת-חודשי עולה 385 ₪ לחודש בהוראת קבע.'
                    : 'מנוי חודשי עולה 410 ₪ לחודש, והמסלולים הארוכים יורדים עד 335 ₪ לחודש.';
          return {
            intent: 'implicit_followup',
            reply: `${namePrefix}${summary}`,
            questionType: 'general',
          };
        }
        if (prevTop === 'location') {
          return {
            intent: 'implicit_followup',
            reply: `${namePrefix}אנחנו ב${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city} 📍`,
            questionType: 'general',
          };
        }
        if (prevTop === 'schedule' && resolved.nextState.activeDay) {
          return {
            intent: 'implicit_followup',
            reply: `${namePrefix}לגבי ${resolved.nextState.activeDay}, רוצה שאציג שוב את השעות?`,
            questionType: 'schedule_day',
          };
        }
        return {
          intent: 'implicit_followup',
          reply: `${namePrefix}לאיזה נושא לחזור - מחירים, שעות, מיקום או אימוני ילדות?`,
          questionType: 'general',
        };
      }
      case 'later_maybe':
        return {
          intent: 'closing_ack',
          reply: `${namePrefix}בכיף, מתי שיתאים לך. אין לחץ בכלל.`,
          questionType: 'general',
        };
    }
  }

  // 0a-3. Out-of-scope general questions - friendly redirect back to studio topics
  if (resolved.isOutOfScope && !resolved.explicitHandoffRequested) {
    return {
      intent: 'out_of_scope',
      reply:
        'על הנושא הזה אין לי תשובה - אני מטפל בכל מה שקשור ל-No Limits Studio: אימונים, שעות, מסלולים, מחירים ואימון ניסיון. במה אוכל לעזור לגבי הסטודיו?',
      questionType: 'general',
    };
  }

  // 0a-4. Request status inquiry (strictly scoped to this customer's phone via freezeStatusSummary)
  if (resolved.isRequestStatusQuery && !resolved.explicitHandoffRequested && !resolved.isMultiQuestion) {
    const statusBody = freezeStatusSummary
      ? `${getNaturalNamePrefix(resolved)}${freezeStatusSummary}`
      : `${getNaturalNamePrefix(resolved)}בדקתי תחת המספר שלך וכרגע לא מופיעה אצלי בקשת הקפאה או החזרה פתוחה. אם פתחת בקשה ממספר אחר או שתרצה שאעביר בדיקה לנציג אנושי - תגיד לי.`;
    return {
      intent: 'request_status',
      reply: statusBody,
      questionType: freezeStatusSummary ? 'general' : 'explicit_handoff',
    };
  }

  // 0a-5. UpApp / Freefit - honest answer without inventing eligibility or settlement terms
  if (
    /(?:up\s*app|upapp|אפ\s*אפ|free\s*fit|freefit|פרי\s*פיט|פריפיט)/i.test(clean) &&
    !resolved.explicitHandoffRequested
  ) {
    return {
      intent: 'external_arrangement_info',
      reply: `${getNaturalNamePrefix(resolved)}לגבי UpApp או Freefit - אין לי כאן תנאי הסדר או זכאות מאושרים ומעודכנים, ולכן לא ארצה להטעות אותך. הכי בטוח לבדוק ישירות מול הצוות שלנו - תרצה שאעביר אותך לנציג אנושי?`,
      questionType: 'explicit_handoff',
    };
  }

  // 0a-6. Receipts / Invoices / Morning (Green Invoice) - honest answer (no live Morning API connected)
  if (
    /(?:קבלה|קבלות|חשבונית|חשבוניות|morning|green\s*invoice|מורנינג|חשבונית\s+ירוקה)/i.test(clean) &&
    !resolved.explicitHandoffRequested
  ) {
    return {
      intent: 'receipt_invoice_info',
      reply: `${getNaturalNamePrefix(resolved)}אין לי כרגע חיבור אוטומטי למערכת החשבוניות (Morning / חשבונית ירוקה), ולכן לא יכול לאתר או להפיק עבורך קבלה מכאן. תרצה שאעביר את הבקשה לצוות שישלח לך את הקבלה?`,
      questionType: 'explicit_handoff',
    };
  }

  // 0a-7. Master Intelligence Multi-Intent & Follow-Up Orchestrator
  // Prevents compound existing-member service requests or pricing+schedule+freeze from being swallowed
  {
    const masterAnalysis = analyzeMasterTurn(resolved.nextState, params.userText, resolved);
    if (masterAnalysis.routeTarget === 'multi_intent_orchestrator') {
      const masterReply = tryBuildMasterReply({
        userText: params.userText,
        prevState: resolved.nextState,
        resolved,
        analysis: masterAnalysis,
        settings,
      });
      if (masterReply) {
        return {
          intent: masterReply.intent as FastReplyIntent,
          reply: masterReply.reply,
          questionType: masterReply.questionType,
        };
      }
    }
  }

  // Detect single-window time-of-day queries (e.g. "ומה לגבי שעות הבוקר?") so they don't get doubled by multi_intent_combined
  const asksSpecificTimeOfDayOnly =
    /שעות\s+ה?בוקר|אימוני?\s*בוקר|בבוקר|שעות\s+ה?ערב|אימוני?\s*ערב|בערב/i.test(matchText) &&
    !/(?:בוקר.*ערב|ערב.*בוקר)/.test(matchText) &&
    !resolved.isPricingTopic &&
    !resolved.isLocationTopic &&
    !resolved.isRequestStatusQuery &&
    !resolved.isTrialOrBooking;

  const isPureVisitToSee =
    /(?:אפשר\s+(?:לבוא|לקפוץ|להגיע)\s+(?:רק\s+)?(?:לראות|להתרשם|להסתכל)|(?:לבוא|לקפוץ)\s+לראות\s+(?:את\s+)?המקום|לראות\s+את\s+המקום|רק\s+לראות\s+(?:את\s+)?הסטודיו)/i.test(
      matchText
    ) &&
    (!resolved.isPricingTopic || resolved.detectedObjection === 'too_expensive') &&
    !resolved.isScheduleTopic;

  // 0b. Multi-question / multi-intent single message: combine verified answers OR defer to Gemini
  if (
    resolved.isMultiQuestion &&
    !isPureVisitToSee &&
    !asksSpecificTimeOfDayOnly &&
    !resolved.explicitHandoffRequested &&
    !resolved.existingServiceTopic &&
    !resolved.privacyRequest &&
    !resolved.serviceIssueType &&
    !resolved.isAbsenceReturn &&
    !resolved.memberInfoQuery &&
    !resolved.isTrialPaymentLinkRequest &&
    !COMPLEX_OR_NUANCED_PATTERN.test(matchText)
  ) {
    const multiIndex = runtimeCache.getStudioIndex(settings);
    const combined = buildMultiQuestionCombinedReply({
      resolved,
      studioIndex: multiIndex,
      freezeStatusSummary,
    });
    if (combined) {
      return combined;
    }
    if (resolved.detectedSubstantiveIntents.length >= 2) {
      return null;
    }
  }

  // 0b-0. Privacy correction/deletion requests - respectful & safe, never deletes unilaterally
  if (resolved.privacyRequest && !resolved.explicitHandoffRequested) {
    return buildPrivacyRequestReply(resolved.privacyRequest, resolved);
  }

  // 0b-0b. Complaints, compensation, coach feedback & missing confirmations - empathetic ownership, no fake promises
  if (resolved.serviceIssueType && !resolved.explicitHandoffRequested) {
    return buildServiceIssueReply(resolved.serviceIssueType, resolved);
  }

  // 0b-0c. Absence / return empathy - warm, zero guilt, zero pushy sales pitch
  if (resolved.isAbsenceReturn && !resolved.explicitHandoffRequested) {
    const nameNote = getNaturalNamePrefix(resolved);
    return {
      intent: 'absence_empathy',
      reply: `${nameNote}תקופות עמוסות קורות. איזה ימים ושעות הכי נוחים לך כרגע כדי לחזור לשגרה - בוקר, ערב או שישי?`,
      questionType: 'schedule_day',
    };
  }

  // 0b-0d. Existing-member factual info queries - NEVER fabricate dates, spots, or bookings
  if (resolved.memberInfoQuery && !resolved.explicitHandoffRequested) {
    return buildMemberInfoReply(resolved.memberInfoQuery, resolved);
  }

  // 0b-1. Existing-member service requests (freeze/cancel/billing/registration issue/update)
  // Handled empathetically WITHOUT pushing trial workouts or new memberships
  if (resolved.existingServiceTopic && !resolved.explicitHandoffRequested) {
    return buildExistingServiceReply(resolved.existingServiceTopic, resolved);
  }

  // 0b-2. Studio information & honest missing-fact questions - ALWAYS override activePlan & prior sales/trial context!
  if (
    resolved.isStudioInfoTopic &&
    resolved.studioInfoSubType &&
    !resolved.explicitHandoffRequested &&
    !resolved.isPricingTopic &&
    !(resolved.studioInfoSubType === 'hours' && asksSpecificTimeOfDayOnly)
  ) {
    const sub = resolved.studioInfoSubType;
    const reply = buildStudioInfoAnswer(sub, resolved.nextState.turnCount ?? 0);
    return {
      intent: sub === 'missing_facility' ? 'missing_info_honest' : 'studio_info',
      reply,
      questionType: sub === 'missing_facility' ? 'explicit_handoff' : 'general',
    };
  }

  // 0c. Honest, warm response to discount/promo requests (NEVER invent discounts, even when phrase mentions "חבר"!)
  if (
    resolved.isDiscountRequest &&
    !resolved.isExistingMember &&
    !resolved.explicitHandoffRequested
  ) {
    return {
      intent: 'discount_honest',
      reply: pickNonRepeating(
        [
          `לגמרי מבין ששואלים 😊 כרגע המחירים שלנו קבועים ואין לי אפשרות לתת הנחה או מבצע מכאן. מה שכן, ככל שהמסלול ארוך יותר המחיר החודשי יורד - המנוי השנתי יוצא 335 ₪ לחודש במקום 410 ₪.`,
          `כרגע אין לי מבצע או הנחה מאושרת שאוכל להציע כאן, אבל אם בא לך להוזיל משמעותית - המנוי השנתי יורד ל-335 ₪ לחודש (ויש גם חצי-שנתי ב-360 ₪ ותלת-חודשי ב-385 ₪).`,
        ],
        resolved,
        clean
      ),
      questionType: 'general',
    };
  }

  // 0c-1a. Deferred payment questions ("אפשר לשלם בהמשך?", "אחר כך?", "בסטודיו?") - honest policy, never invent deferrals!
  if (
    /(?:לשלם\s+(?:בהמשך|אחר\s+כך|אחרי\s+האימון|בסטודיו|במקום|פעם\s+הבאה|חודש\s+הבא)|תשלום\s+(?:דחוי|אחר\s+כך|בהמשך|במקום))/i.test(
      matchText
    ) &&
    !resolved.explicitHandoffRequested
  ) {
    if (resolved.nextState.activeServiceContext === 'girls_fitness') {
      return {
        intent: 'girls_fitness',
        reply: buildGirlsFitnessAnswer('payment'),
        questionType: 'explicit_handoff',
        pendingActionToSet: createPendingAction({
          type: 'handoff_girls_fitness',
          serviceContext: 'girls_fitness',
          label: 'העברת פניית אימוני כושר לילדות לנציג אנושי',
        }),
      };
    }
    return {
      intent: 'pricing_clarify',
      reply: `${getNaturalNamePrefix(resolved)}אין לי אפשרות לאשר תשלום דחוי מכאן. אימון ניסיון (${TRIAL_PRICE_NIS} ₪) משולם מראש דרך הקישור כדי לשריין מקום, ולגבי מנויים או הסדר אחר - הכי בטוח לבדוק מול הצוות. תרצה שאעביר לנציג?`,
      questionType: 'explicit_handoff',
      pendingActionToSet: createPendingAction({
        type: 'handoff_human',
        serviceContext: 'regular_studio',
        label: 'בדיקת אפשרויות תשלום מול הצוות',
      }),
    };
  }

  // 0c-1a-neg. Respect dropped / already-known topics cleanly (NEVER dump pricing when excluded!)
  if (
    resolved.topicExclusions.excludePricing &&
    !resolved.isLocationTopic &&
    !resolved.isScheduleTopic &&
    !resolved.explicitHandoffRequested
  ) {
    if (resolved.topicExclusions.otherInfoQuestion) {
      return {
        intent: 'studio_info',
        reply: `${getNaturalNamePrefix(resolved)}מעבר למחירים, הכי חשוב לדעת שאנחנו סטודיו לאימונים בקבוצות ב${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city} (לא חדר כושר פתוח), עם מגוון אימונים לאורך השבוע מראשון עד שישי וליווי שמתאים גם למתחילים.`,
        questionType: 'general',
      };
    }
    if (resolved.topicExclusions.priceAlreadyKnown) {
      return {
        intent: 'polite_ack',
        reply: `${getNaturalNamePrefix(resolved)}מעולה, לא אחזור על המחירים. במה עוד אוכל לעזור לגבי הסטודיו?`,
        questionType: 'general',
      };
    }
    if (resolved.topicExclusions.droppedTopicOnly) {
      return {
        intent: 'polite_ack',
        reply: `${getNaturalNamePrefix(resolved)}סגור, לא נתעכב על זה כרגע. במה הכי יעזור לך להתמקד?`,
        questionType: 'general',
      };
    }
  }

  // 0c-1b. Visit-to-see questions ("אפשר לבוא לראות?", "איפה אפשר לראות את המקום?") - warm & honest, includes address!
  if (
    /(?:אפשר\s+(?:לבוא|לקפוץ|להגיע)\s+(?:רק\s+)?(?:לראות|להתרשם|להסתכל)|(?:לבוא|לקפוץ)\s+לראות\s+(?:את\s+)?המקום|לראות\s+את\s+המקום|רק\s+לראות\s+(?:את\s+)?הסטודיו)/i.test(
      matchText
    ) &&
    !resolved.explicitHandoffRequested
  ) {
    if (resolved.nextState.activeServiceContext === 'girls_fitness') {
      return {
        intent: 'girls_fitness',
        reply: `${getNaturalNamePrefix(resolved)}אימוני הכושר לילדות מתקיימים ב-${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city} ביום שני ב-17:00. כדי לתאם היכרות או אימון ניסיון (50 ₪) דרך הורה או אפוטרופוס - תרצה שאעביר לנציג?`,
        questionType: 'explicit_handoff',
        pendingActionToSet: createPendingAction({
          type: 'handoff_girls_fitness',
          serviceContext: 'girls_fitness',
          label: 'תיאום היכרות לאימוני כושר לילדות',
        }),
      };
    }
    const empathyLead =
      resolved.detectedObjection === 'too_expensive'
        ? 'מבין לגמרי שתרצה להתרשם מהמקום לפני שמחליטים. '
        : '';
    const trialNote =
      !resolved.topicExclusions.excludePricing && !resolved.detectedObjection
        ? ` אפשר גם להגיע לאימון ניסיון חד-פעמי (${TRIAL_PRICE_NIS} ₪) כדי להרגיש את המקום,`
        : '';
    return {
      intent: 'location_info',
      reply: `${getNaturalNamePrefix(resolved)}${empathyLead}אנחנו נמצאים ב${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city}. מכיוון שזה סטודיו לאימונים בקבוצות ולא חדר כושר פתוח, כדאי לתאם מראש לפני שמגיעים.${trialNote} תרצה שאעביר לצוות לתאם איתך ביקור או היכרות?`,
      questionType: 'explicit_handoff',
      pendingActionToSet: createPendingAction({
        type: 'handoff_human',
        serviceContext: 'regular_studio',
        label: 'תיאום ביקור בסטודיו מול הצוות',
      }),
    };
  }

  // 0c-2. Objections (handled warmly and empathetically even without Gemini!)
  if (
    resolved.detectedObjection &&
    !resolved.isLocationTopic &&
    !resolved.mentionedDay &&
    !COMPLEX_OR_NUANCED_PATTERN.test(matchText)
  ) {
    return buildObjectionReply(resolved.detectedObjection, resolved);
  }

  // Complex, medical, policy, facility, discount, or nuanced questions always go to Gemini
  const nuancedCheckText = matchText.replace(/איך\s+מתחילים/g, '');
  if (COMPLEX_OR_NUANCED_PATTERN.test(nuancedCheckText)) {
    return null;
  }

  const studioIndex = runtimeCache.getStudioIndex(settings);
  const isCalm =
    resolved.toneHint === 'serious' ||
    resolved.toneHint === 'frustrated' ||
    resolved.toneHint === 'disappointed';

  // 0c-3. Frustrated customer - calm, respectful, zero humor/bouncy emojis, offer real human help
  if (
    resolved.toneHint === 'frustrated' &&
    !resolved.isLocationTopic &&
    !resolved.isTrialPaymentLinkRequest &&
    !resolved.explicitHandoffRequested
  ) {
    return {
      intent: 'frustrated_empathy',
      reply: pickNonRepeating(
        [
          `${getNaturalNamePrefix(resolved)}ממש מצטער על ההרגשה הזו, מבין לגמרי למה זה מתסכל. ספר לי בקצרה מה קרה - ואם תעדיף לדבר ישירות עם נציג אנושי מהצוות, פשוט תגיד.`,
          `${getNaturalNamePrefix(resolved)}שומע אותך ומבין את התסכול. לא רוצה למשוך אותך סתם - תרצה לספר מה לא הסתדר, או שאעביר אותך לנציג אנושי?`,
        ],
        resolved,
        clean
      ),
      questionType: 'explicit_handoff',
    };
  }

  // 0c-4. Empathetic reschedule / can't-make-it flow (shows real target day schedule WITHOUT promising availability!)
  if (
    resolved.isRescheduleRequest &&
    !resolved.explicitHandoffRequested &&
    studioIndex.usesCanonicalSchedule
  ) {
    const missedText = resolved.missedDay ? ` ב${resolved.missedDay}` : '';
    const targetDay = resolved.mentionedDay && resolved.mentionedDay !== resolved.missedDay
      ? resolved.mentionedDay
      : null;

    if (targetDay) {
      const items = WEEKLY_SCHEDULE[targetDay] ?? [];
      const shortMissed = resolved.missedDay?.replace(/^יום\s+/, '') ?? '';
      const shortTarget = targetDay.replace(/^יום\s+/, '');
      if (items.length === 0) {
        return {
          intent: 'reschedule_empathy',
          reply: `אוי, מבאס 😕 ב${shortTarget} אין אימונים בלוח השבועי, אבל אפשר לבדוק יום אחר שנוח לך.`,
          questionType: 'schedule_day',
        };
      }
      const slots = items.map((i) => `${i.time} (${i.name})`).join(', ');
      const empathy = shortMissed
        ? `אוי, מבאס 😕 בוא נראה אם ${shortTarget} מסתדר במקום ${shortMissed}.`
        : `אוי, מבאס 😕 בוא נראה אם ${shortTarget} מסתדר לך.`;
      return {
        intent: 'reschedule_empathy',
        reply: `${empathy}\nב${targetDay} יש בלוח: ${slots}.\nלא אוכל להבטיח מקום פנוי מכאן - אם תרצה לבדוק מול הצוות, תגיד ואעביר.`,
        questionType: 'schedule_day',
      };
    }

    return {
      intent: 'reschedule_empathy',
      reply: `אוי, מבאס 😕 אין בעיה${missedText}. איזה יום אחר מתאים לך שנבדוק בלוח?`,
      questionType: 'schedule_day',
    };
  }

  // 0d. IMMEDIATE Trial Payment Link (adult trial ONLY - never for Girls' Fitness or subscriptions!)
  if (
    (resolved.isTrialPaymentLinkRequest ||
      (resolved.isPaymentWhereQuestion &&
        resolved.nextState.activeServiceContext !== 'girls_fitness' &&
        !/(?:מנוי|כרטיסיי)/i.test(clean) &&
        !['monthly', 'quarterly', 'half_year', 'annual', 'ten_pass'].includes(resolved.nextState.activePlan ?? ''))) &&
    !resolved.isExistingMember &&
    !resolved.explicitHandoffRequested
  ) {
    const linkSentRecently = isTrialLinkRecentlySent(resolved.nextState);
    if (linkSentRecently && !resolved.isExplicitLinkResend && !resolved.isPaymentWhereQuestion) {
      return {
        intent: 'trial_payment_link',
        reply: `${getNaturalNamePrefix(resolved)}שלחתי לך את הקישור לאימון הניסיון (${TRIAL_PRICE_NIS} ₪) מוקדם יותר בשיחה 🙂 אם הוא נאבד לך או שלא נפתח, כתוב "תשלח שוב" ואשלח מיד. רוצה לבדוק גם שעות אימון?`,
        questionType: 'schedule_day',
      };
    }
    if (resolved.isPaymentWhereQuestion && !resolved.isTrialPaymentLinkRequest && !linkSentRecently) {
      return {
        intent: 'pricing_trial',
        reply: `לאימון ניסיון מבוגרים (${TRIAL_PRICE_NIS} ₪) יש קישור תשלום והרשמה ישיר. רוצה שאשלח לך אותו כאן?`,
        questionType: 'trial_payment_link_offer',
        pendingActionToSet: createPendingAction({
          type: 'send_trial_payment_link',
          serviceContext: 'regular_studio',
          label: 'שליחת קישור לתשלום והרשמה לאימון ניסיון (50 ₪)',
          planId: 'trial',
        }),
      };
    }
    return {
      intent: 'trial_payment_link',
      reply: buildTrialPaymentLinkReply(
        resolved.nextState.turnCount ?? 0,
        Boolean(resolved.isExplicitLinkResend && linkSentRecently)
      ),
      questionType: 'general',
    };
  }

  // 0d-2. Adult subscription payment where ("איפה משלמים?" when focused on monthly/quarterly/half_year/annual/ten_pass)
  if (
    resolved.isPaymentWhereQuestion &&
    resolved.nextState.activeServiceContext !== 'girls_fitness' &&
    ['monthly', 'quarterly', 'half_year', 'annual', 'ten_pass'].includes(resolved.nextState.activePlan ?? '') &&
    !resolved.isExistingMember &&
    !resolved.explicitHandoffRequested
  ) {
    return {
      intent: 'registration_guidance',
      reply:
        'כרגע אין כאן קישור תשלום ישיר למנויים או כרטיסיות (יש קישור ישיר רק לאימון הניסיון ב-50 ₪). להסדרת התשלום וההצטרפות מול הצוות - תרצה שאעביר אותך לנציג אנושי?',
      questionType: 'explicit_handoff',
      pendingActionToSet: createPendingAction({
        type: 'handoff_human',
        serviceContext: 'regular_studio',
        label: 'הסדרת תשלום והרשמה למסלול מול נציג',
        planId: resolved.nextState.activePlan ?? null,
      }),
    };
  }

  const isOptedOut = Boolean(resolved.nextState.optOutRequested);
  // 1. Contextual "yes" / "no" - durable pendingAction ALWAYS takes priority!
  if (resolved.isAffirmative && !resolved.isPricingTopic && !resolved.mentionedDay) {
    const activeAction = resolved.activePendingAction;
    if (activeAction) {
      if (
        activeAction.idempotencyKey &&
        isActionAlreadyCompleted(resolved.nextState, activeAction.idempotencyKey)
      ) {
        return {
          intent: 'context_yes',
          reply:
            activeAction.type === 'send_trial_payment_link'
              ? `שלחתי לך כבר את הקישור לאימון הניסיון (${TRIAL_PRICE_NIS} ₪) ממש קודם. אם לא נפתח לך, תכתוב "תשלח שוב" ואשלח פעם נוספת.`
              : 'כבר שלחתי לך את זה קודם. יש משהו ספציפי שתרצה לבדוק?',
          questionType: 'general',
        };
      }
      if (activeAction.type === 'send_trial_payment_link') {
        if (isOptedOut) {
          return {
            intent: 'context_yes',
            reply:
              'בסדר גמור. אם תרצה לקבל קישור להרשמה או מידע ספציפי - רק תכתוב במפורש ואשלח.',
            questionType: 'general',
          };
        }
        if (activeAction.serviceContext === 'girls_fitness' || resolved.nextState.activeServiceContext === 'girls_fitness') {
          return {
            intent: 'girls_fitness',
            reply: buildGirlsFitnessAnswer('payment'),
            questionType: 'explicit_handoff',
            pendingActionToSet: createPendingAction({
              type: 'handoff_girls_fitness',
              serviceContext: 'girls_fitness',
              label: 'העברת פניית אימוני כושר לילדות לנציג אנושי',
            }),
          };
        }
        if (!resolved.isExistingMember) {
          return {
            intent: 'trial_payment_link',
            reply: buildTrialPaymentLinkReply(resolved.nextState.turnCount ?? 0, false),
            questionType: 'general',
            completedPendingActionId: activeAction.actionId,
            completedPendingActionSummary: 'נשלח קישור לאימון ניסיון (50 ₪)',
          };
        }
      }
      if (activeAction.type === 'send_discounted_plans' && studioIndex.usesCanonicalPricing) {
        return {
          intent: 'pricing_all',
          reply: [
            'אלו המסלולים המוזלים (UNLIMITED, בהוראת קבע):',
            '• תלת-חודשי: 385 ₪ לחודש',
            '• חצי-שנתי: 360 ₪ לחודש',
            '• שנתי: 335 ₪ לחודש',
            '',
            'יש גם כרטיסיית 10 כניסות ב-450 ₪ ואימון ניסיון ב-50 ₪. איזה כיוון הכי מדבר אליך?',
          ].join('\n'),
          questionType: 'pricing_menu',
          completedPendingActionId: activeAction.actionId,
          completedPendingActionSummary: 'הוצגו המסלולים המוזלים',
        };
      }
      if (activeAction.type === 'send_pricing_menu' && studioIndex.usesCanonicalPricing) {
        return {
          intent: 'context_yes',
          reply: buildPricingMenuText(Boolean(resolved.nextState.shownFullPricing), true, isOptedOut),
          questionType: 'pricing_menu',
          completedPendingActionId: activeAction.actionId,
          completedPendingActionSummary: 'הוצג מחירון מלא',
        };
      }
      if (activeAction.type === 'handoff_girls_fitness' || activeAction.type === 'handoff_human') {
        // Real handoff executes inside whatsappService.ts - never fake a reply here!
        return null;
      }
    }

    if (
      resolved.prevQuestionType === 'trial_payment_link_offer' ||
      resolved.prevQuestionType === 'trial_offer'
    ) {
      if (resolved.nextState.activeServiceContext === 'girls_fitness') {
        return null;
      }
      if (isOptedOut) {
        return {
          intent: 'context_yes',
          reply:
            'בסדר גמור. אם תרצה לקבל קישור להרשמה או מידע ספציפי - רק תכתוב במפורש ואשלח.',
          questionType: 'general',
        };
      }
      if (!resolved.nextState.trialLinkSent && !resolved.isExistingMember) {
        return {
          intent: 'trial_payment_link',
          reply: buildTrialPaymentLinkReply(resolved.nextState.turnCount ?? 0, false),
          questionType: 'general',
        };
      }
      return {
        intent: 'context_yes',
        reply:
          'סגור. אם תרצה לבדוק אילו אימונים יש ביום שנוח לך, כתוב לי יום או סוג אימון 🙂',
        questionType: 'schedule_day',
      };
    }
    if (resolved.prevQuestionType === 'pricing_offer' || resolved.prevQuestionType === 'clarify_pricing') {
      if (studioIndex.usesCanonicalPricing) {
        const isRushed = resolved.toneHint === 'rushed';
        return {
          intent: 'context_yes',
          reply: buildPricingMenuText(
            Boolean(resolved.nextState.shownFullPricing) || isRushed,
            !isRushed,
            isOptedOut
          ),
          questionType: 'pricing_menu',
        };
      }
    }
    if (resolved.prevQuestionType === 'schedule_day' && studioIndex.usesCanonicalSchedule) {
      return {
        intent: 'context_yes',
        reply: 'בכיף! איזה יום הכי נוח לך - אמצע השבוע או שישי?',
        questionType: 'schedule_day',
      };
    }
    if (resolved.prevQuestionType === 'small_talk') {
      if (isOptedOut) {
        return {
          intent: 'context_yes',
          reply: 'בסדר גמור. אם תצטרך מידע על שעות או מסלולים - תוכל לכתוב כאן בכל זמן.',
          questionType: 'general',
        };
      }
      return {
        intent: 'context_yes',
        reply: 'בא לך שאשלח את לוח האימונים או את המחירים?',
        questionType: 'pricing_offer',
        pendingActionToSet: createPendingAction({
          type: 'send_pricing_menu',
          serviceContext: 'regular_studio',
          label: 'הצגת מחירים',
        }),
      };
    }
    if (resolved.nextState.activePlan === 'annual') {
      if (isOptedOut) {
        return {
          intent: 'context_yes',
          reply: 'המנוי השנתי (UNLIMITED) הוא 335 ₪ לחודש בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי.',
          questionType: 'general',
        };
      }
      return {
        intent: 'context_yes',
        reply: 'המנוי השנתי (UNLIMITED) הוא 335 ₪ לחודש בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. להסדרת ההצטרפות מול הצוות - תרצה שאעביר אותך לנציג אנושי?',
        questionType: 'explicit_handoff',
        pendingActionToSet: createPendingAction({
          type: 'handoff_human',
          serviceContext: 'regular_studio',
          label: 'הרשמה למנוי שנתי מול נציג',
          planId: 'annual',
        }),
      };
    }
    // Never treat a bare "כן" as consent to send a trial payment link unless the previous turn explicitly offered it!
  }

  if (resolved.isNegative && !resolved.isPricingTopic && !resolved.mentionedDay) {
    if (resolved.prevQuestionType === 'explicit_handoff') {
      return {
        intent: 'context_no',
        reply: isCalm
          ? 'בסדר גמור. יש עוד משהו שאוכל לעזור לך איתו כאן?'
          : 'בכיף, נשארנו כאן 🙂 יש עוד משהו שאוכל לעזור לך איתו?',
        questionType: 'general',
      };
    }
    if (
      resolved.prevQuestionType === 'pricing_menu' ||
      resolved.prevQuestionType === 'pricing_offer' ||
      resolved.prevQuestionType === 'clarify_pricing' ||
      resolved.prevQuestionType === 'trial_offer' ||
      resolved.prevQuestionType === 'objection_followup'
    ) {
      return {
        intent: 'context_no',
        reply: isCalm
          ? 'בסדר. אם תרצה לבדוק משהו בהמשך, אפשר לכתוב.'
          : 'אין לחץ. אם תעלה שאלה בהמשך, אפשר לכתוב.',
        questionType: 'small_talk',
      };
    }
    if (resolved.prevQuestionType === 'schedule_day') {
      return {
        intent: 'context_no',
        reply: 'הכל טוב, לא ממהרים לשום מקום. אם יעלה לך משהו לגבי אימונים או מנויים - רק תכתוב.',
        questionType: 'small_talk',
      };
    }
  }

  // 1b. Positive momentum ("וואלה נשמע טוב", "נשמע מעולה", "אני בעניין")
  if (
    resolved.isPositiveMomentum &&
    !resolved.isPricingTopic &&
    !resolved.mentionedDay &&
    !resolved.isTrialPaymentLinkRequest
  ) {
    if (isOptedOut) {
      return {
        intent: 'positive_momentum',
        reply: 'שמח שזה עזר. אם תרצה לבדוק מידע נוסף על הסטודיו - אפשר לכתוב כאן.',
        questionType: 'general',
      };
    }
    const activePlan = resolved.nextState.activePlan;
    if (activePlan === 'trial' && !resolved.nextState.trialLinkSent && !resolved.isExistingMember) {
      return {
        intent: 'positive_momentum',
        reply: pickNonRepeating(
          [
            `אחלה 🙂 רוצה שאשלח את הקישור להרשמה לאימון הניסיון (${TRIAL_PRICE_NIS} ₪)?`,
            `סגור! לשלוח לך את הקישור להרשמה ותשלום (${TRIAL_PRICE_NIS} ₪)?`,
          ],
          resolved,
          clean
        ),
        questionType: 'trial_payment_link_offer',
      };
    }
    if (activePlan && ['annual', 'half_year', 'quarterly', 'monthly', 'ten_pass'].includes(activePlan)) {
      return {
        intent: 'positive_momentum',
        reply: pickNonRepeating(
          [
            'כיף לשמוע 🙂 רוצה שאעביר אותך לצוות להסדרת ההרשמה?',
            'אחלה, רוצה להתקדם להרשמה או שיש עוד משהו לבדוק קודם?',
          ],
          resolved,
          clean
        ),
        questionType: 'explicit_handoff',
      };
    }
    return {
      intent: 'positive_momentum',
      reply: pickNonRepeating(
        [
          'כיף לשמוע 🙂 רוצה לבדוק גם שעות אימון או מסלול מסוים?',
          'אחלה, מה הכי מעניין אותך לבדוק הלאה?',
        ],
        resolved,
        clean
      ),
      questionType: 'sales_discovery',
    };
  }

  // 2. Pure greetings & "מה נשמע?" - varied, natural, NEVER repeats opening greeting in active chat
  if (PURE_GREETING_PATTERN.test(clean)) {
    const howAreYou = /(?:מה\s+קורה|מה\s+נשמע|מה\s+המצב|מה\s+איתך|הכל\s+טוב|מה\s+העניינים)/.test(clean);
    if (howAreYou) {
      const reply = resolved.allowGreeting
        ? pickNonRepeating(
            [
              'היי! הכול טוב 🙂 מה איתך?',
              'אהלן, אחלה! מה איתך?',
              'היי, הכול מצוין 😊 מה קורה?',
            ],
            resolved,
            clean
          )
        : resolved.isReturningAfterGap
          ? pickNonRepeating(
              [
                'הכול טוב, כיף שחזרת! במה ממשיכים?',
                'אחלה לגמרי 🙂 ממשיכים מאיפה שעצרנו?',
              ],
              resolved,
              clean
            )
          : pickNonRepeating(
              [
                'הכול טוב 🙂 במה ממשיכים?',
                'אחלה! מה בא לך לבדוק הלאה?',
              ],
              resolved,
              clean
            );
      return {
        intent: 'opening_greeting',
        reply,
        questionType: 'small_talk',
      };
    }

    if (resolved.allowGreeting) {
      const namePrefix = resolved.detectedName ? `היי ${resolved.detectedName}!` : '';
      const opening = pickNonRepeating(
        [
          `${namePrefix || 'היי!'} מה תרצה לבדוק? 🙂`,
          `${namePrefix || 'אהלן!'} במה אפשר לעזור?`,
          `${namePrefix || 'היי!'} איזה מידע מחפשים היום?`,
        ],
        resolved,
        clean
      );
      return {
        intent: 'opening_greeting',
        reply: opening,
        questionType: 'small_talk',
      };
    }

    if (resolved.isReturningAfterGap) {
      return {
        intent: 'opening_greeting',
        reply: `${getNaturalNamePrefix(resolved)}כיף שחזרת 🙂 במה ממשיכים?`,
        questionType: 'small_talk',
      };
    }

    return {
      intent: 'opening_greeting',
      reply: pickNonRepeating(
        [
          'היי, מה תרצה לבדוק?',
          'כאן איתך 🙂 במה אפשר לעזור?',
        ],
        resolved,
        clean
      ),
      questionType: 'small_talk',
    };
  }

  // 3. Polite acknowledgments & warm mid-chat positive acks (without prematurely closing or selling!)
  if (
    /^(?:סבבה|מעולה|מצוין|אחלה|סגור|הבנתי|אין\s+בעיה|יפה)[!.,\s😊👍💪❤️😄👌]*$/i.test(clean) &&
    !resolved.handoffConfirmedNow &&
    !resolved.activePendingAction
  ) {
    return {
      intent: 'polite_ack',
      reply: pickNonRepeating(
        [
          `${getNaturalNamePrefix(resolved)}סגור 🙂`,
          `${getNaturalNamePrefix(resolved)}בכיף 😊`,
          `${getNaturalNamePrefix(resolved)}אחלה 🙂`,
        ],
        resolved,
        clean
      ),
      questionType: 'general',
    };
  }
  if (
    PURE_POLITE_ACK_PATTERN.test(clean) &&
    !resolved.handoffConfirmedNow &&
    !(resolved.activePendingAction && resolved.isAffirmative)
  ) {
    const isBro = /(?:אחי|גבר)/.test(clean);
    const isSis = /(?:אחותי)/.test(clean);
    const options = isBro
      ? ['בכיף אחי! 💪', 'באהבה אחי 🙂']
      : isSis
        ? ['בכיף! 💪', 'באהבה 😊']
        : [
            'בכיף! 😊',
            'בכיף 💪',
            'שמחתי לעזור 🙂',
            'בשמחה! שיהיה אחלה יום.',
          ];
    return {
      intent: 'polite_ack',
      reply: pickNonRepeating(options, resolved, clean),
      questionType: 'small_talk',
    };
  }

  // 4. Natural lighthearted small-talk & humor (STRICTLY suppressed when frustrated/serious/disappointed)
  if (!isCalm && /^[ח]+[!.,?\s😂🤣]*$/.test(clean) && clean.length >= 2) {
    return {
      intent: 'small_talk',
      reply: pickNonRepeating(
        [
          'מצב רוח טוב זה כבר חצי אימון 😄',
          'הכי חשוב לחייך! עכשיו רק נשאר להפוך את זה לזיעה 😂',
        ],
        resolved,
        clean
      ),
      questionType: 'small_talk',
    };
  }

  if (/^(?:אתה\s+יכול\s+לעזור\s+לי|תוכל\s+לעזור\s+לי|צריך\s+עזרה|אפשר\s+עזרה|עזרה)[!?.,\s]*$/i.test(clean)) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'במה אפשר לעזור - אימונים, מחירים או ניסיון?',
        resolved
      ),
      questionType: 'sales_discovery',
    };
  }

  if (!isCalm && /(?:פיצה|המבורגר|שווארמה|גלידה|מתוקים|שוקולד|כרס|שמנתי)/.test(clean) && !resolved.isPricingTopic && !resolved.mentionedDay) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        pickNonRepeating(
          [
            'טעינת פחמימות מקצועית 🍕 תהנה! כשתחפש אימון לאזן - תגיד.',
            'חחח לפחות הגעת מוכן עם אנרגיה לאימון 😂 תגיד מתי בא לך לקפוץ.',
          ],
          resolved,
          clean
        ),
        resolved
      ),
      questionType: 'small_talk',
    };
  }

  if (!isCalm && /(?:אין\s+לי\s+כוח\s+להתאמן|עצלן|עצלנית|מתעצל|אין\s+מוטיבציה)/.test(clean) && !resolved.mentionedDay) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        pickNonRepeating(
          [
            'חחח לפחות עשית את הצעד הראשון והתחלת לדבר איתנו 😂 עכשיו נשאר רק להגיע לאימון!',
            'לגמרי מבין, החלק הכי קשה זה לצאת מהדלת 😅 אימון אחד עם אווירה טובה הופך את כל השבוע.',
          ],
          resolved,
          clean
        ),
        resolved
      ),
      questionType: 'small_talk',
    };
  }

  if (/(?:עייף\s+רצח|אני\s+עייף|אני\s+עייפה|מותש|מותשת)/.test(clean) && !resolved.mentionedDay && !resolved.isPricingTopic) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'נשמע שמגיע לך רגע לנוח ולהיטען מחדש 🙂 כשתחזור האנרגיה, הסטודיו מחכה לך.',
        resolved
      ),
      questionType: 'small_talk',
    };
  }

  if (/(?:אני\s+בחופש|בחופשה|בחו\"?ל|נופש)/.test(clean) && !resolved.mentionedDay && !resolved.isPricingTopic) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'איזה כיף, תהנה מכל רגע! המשקולות לא בורחות לשום מקום - כשתחזור תכתוב לי.',
        resolved
      ),
      questionType: 'small_talk',
    };
  }

  if (!isCalm && /לא\s+אוהב(?:ת)?\s+(?:חדרי\s+כושר|חדר\s+כושר)/.test(clean) && !resolved.isPricingTopic) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'בגלל זה אנחנו סטודיו לאימונים ולא חדר כושר של מראות ואוזניות 😄 באווירה קבוצתית זה מרגיש אחרת לגמרי.',
        resolved
      ),
      questionType: 'small_talk',
    };
  }

  // 4b. Studio location, address, Gedera check, directions & Google Maps link
  if (resolved.isLocationTopic && !resolved.isPricingTopic && !resolved.isScheduleTopic) {
    const { streetAndNumber, city, googleMapsUrl } = STUDIO_LOCATION;
    const subType = resolved.locationSubType ?? 'where_general';
    let reply: string;

    switch (subType) {
      case 'send_pin':
        reply = `אנחנו ב${streetAndNumber}, ${city} 📍 הנה קישור לניווט: ${googleMapsUrl}`;
        break;
      case 'directions':
        reply = `אנחנו ב${streetAndNumber}, ${city} 📍 אפשר לפתוח ניווט ישירות מכאן: ${googleMapsUrl}`;
        break;
      case 'gedera_confirm':
        reply = `כן, אנחנו ב${city}, ${streetAndNumber} 😊`;
        break;
      case 'landmark_or_area':
        reply = `אנחנו ב${streetAndNumber}, ${city} 📍 קישור לניווט: ${googleMapsUrl}`;
        break;
      case 'address_only':
        reply = `${streetAndNumber}, ${city}`;
        break;
      case 'where_general':
      default:
        reply = `אנחנו ב${streetAndNumber}, ${city} 📍`;
        break;
    }

    return {
      intent: 'location_info',
      reply,
      questionType: 'general',
    };
  }

  // 4c. Existing studio member asking to schedule (NEVER re-offer trial workout!)
  if (
    resolved.isExistingMember &&
    resolved.isTrialOrBooking &&
    !resolved.isPricingTopic
  ) {
    const dayHint =
      resolved.mentionedDay && studioIndex.usesCanonicalSchedule
        ? (() => {
            const items = WEEKLY_SCHEDULE[resolved.mentionedDay] ?? [];
            if (items.length === 0) {
              return ` אגב, ב${resolved.mentionedDay} אין אימונים בלוח השבועי.`;
            }
            const slots = items.map((i) => `${i.time} (${i.name})`).join(', ');
            return ` ב${resolved.mentionedDay} יש: ${slots}.`;
          })()
        : '';

    const walkInPrefix = resolved.isWalkInQuestion
      ? 'צריך להירשם מראש לאימון כדי לשריין מקום. '
      : '';

    return {
      intent: 'registration_guidance',
      reply: `${walkInPrefix}${dayHint ? `${dayHint.trim()} ` : ''}מתאמנים קיימים נרשמים מראש דרך אפליקציית Arbox. אם משהו לא עובד בהרשמה, כתוב לי ואעביר לנציג אנושי.`,
      questionType: 'schedule_day',
    };
  }

  // 4d. Booking / starting / walk-in / trial flow - strictly differentiated by customer segment!
  if (
    resolved.isTrialOrBooking &&
    !resolved.isExistingMember &&
    !resolved.isPricingTopic &&
    !resolved.isLocationTopic
  ) {
    const segment = resolved.nextState.customerSegment ?? 'unknown';

    // Walk-in question ("אפשר לבוא בלי להירשם?")
    if (resolved.isWalkInQuestion) {
      if (segment === 'new' || resolved.isExplicitNewCustomer) {
        const trialNote = isTrialLinkRecentlySent(resolved.nextState)
          ? `אם תרצה שאשלח שוב את הקישור לאימון הניסיון (${TRIAL_PRICE_NIS} ₪), רק תגיד.`
          : `לפעם ראשונה נרשמים מראש לאימון ניסיון (${TRIAL_PRICE_NIS} ₪). רוצה שאשלח את הקישור?`;
        return {
          intent: 'registration_guidance',
          reply: maybeGreeting(
            `כדאי להירשם מראש כדי לשריין מקום, לא להגיע בלי תיאום. ${trialNote}`,
            resolved
          ),
          questionType: isTrialLinkRecentlySent(resolved.nextState) ? 'schedule_day' : 'trial_payment_link_offer',
        };
      }
      return {
        intent: 'registration_guidance',
        reply: maybeGreeting(
          'כדאי להירשם מראש כדי לשריין מקום. אתה כבר מתאמן אצלנו או שזו פעם ראשונה בסטודיו?',
          resolved
        ),
        questionType: 'general',
      };
    }

    // If customer wants to join a concrete membership (like annual), stay focused on that membership!
    if (
      resolved.nextState.activePlan &&
      ['annual', 'half_year', 'quarterly', 'monthly', 'ten_pass'].includes(resolved.nextState.activePlan) &&
      !/(?:ניסיון|נסיון|לנסות|להתנסות)/.test(matchText)
    ) {
      const labelMap: Record<string, string> = {
        annual: 'המנוי השנתי (335 ₪ לחודש, UNLIMITED)',
        half_year: 'המנוי החצי-שנתי (360 ₪ לחודש, UNLIMITED)',
        quarterly: 'המנוי התלת-חודשי (385 ₪ לחודש, UNLIMITED)',
        monthly: 'המנוי החודשי (410 ₪ לחודש, UNLIMITED)',
        ten_pass: 'כרטיסיית 10 כניסות (450 ₪, תוקף 3 חודשים)',
      };
      const label = labelMap[resolved.nextState.activePlan];
      return {
        intent: 'registration_guidance',
        reply: maybeGreeting(
          `מעולה! כדי להשלים הרשמה ל${label}, הצוות שלנו סוגר את זה ישירות מולך בצורה מסודרת. תרצה שאעביר אותך לנציג אנושי?`,
          resolved
        ),
        questionType: 'explicit_handoff',
      };
    }

    // UNKNOWN customer asking a neutral booking question ("אפשר לקבוע אימון?", "רוצה לקבוע שיעור")
    // NEVER guess they are new or claim a link is waiting above!
    if (
      segment === 'unknown' &&
      !resolved.isExplicitNewCustomer &&
      !resolved.mentionedDay
    ) {
      return {
        intent: 'registration_guidance',
        reply: maybeGreeting(
          pickNonRepeating(
            [
              'בטח, בשמחה! כדי שאכוון אותך הכי נכון - אתה כבר מתאמן אצלנו או שזו פעם ראשונה שלך בסטודיו?',
              'בשמחה! רק כדי לא להפנות אותך למקום הלא נכון - אתה מנוי קיים אצלנו או מגיע בפעם הראשונה?',
            ],
            resolved,
            clean
          ),
          resolved
        ),
        questionType: 'general',
      };
    }

    // Specific day mentioned (e.g. "אפשר להגיע היום?") - show schedule & ASK before sending payment link!
    if (resolved.mentionedDay && studioIndex.usesCanonicalSchedule) {
      const items = WEEKLY_SCHEDULE[resolved.mentionedDay] ?? [];
      const dayLabel = resolved.isRelativeToday
        ? `היום (${resolved.mentionedDay})`
        : resolved.isRelativeTomorrow
          ? `מחר (${resolved.mentionedDay})`
          : `ב${resolved.mentionedDay}`;

      if (items.length === 0) {
        const segmentTail =
          segment === 'unknown' && !resolved.isExplicitNewCustomer
            ? ' אתה כבר מתאמן אצלנו או שזו פעם ראשונה?'
            : ' רוצה שאבדוק לך יום אחר?';
        return {
          intent: 'registration_guidance',
          reply: maybeGreeting(
            `${dayLabel} אין אימונים בלוח השבועי.${segmentTail}`,
            resolved
          ),
          questionType: 'schedule_day',
        };
      }

      const lines = items.map((item) => `• ${item.time} – ${item.name}`).join('\n');
      if (segment === 'unknown' && !resolved.isExplicitNewCustomer) {
        return {
          intent: 'registration_guidance',
          reply: maybeGreeting(
            `${dayLabel} יש לנו בלוח השבועי:\n${lines}\n\nכדי שאסביר איך נרשמים - אתה כבר מתאמן אצלנו או שזו פעם ראשונה שלך בסטודיו?`,
            resolved
          ),
          questionType: 'general',
        };
      }

      const linkSentRecently = isTrialLinkRecentlySent(resolved.nextState);
      const tail = linkSentRecently
        ? 'איזה אימון ושעה הכי מתאימים לך? אם תרצה שאשלח שוב את הקישור לניסיון, רק תגיד.'
        : `לפעם ראשונה בסטודיו אימון הניסיון עולה ${TRIAL_PRICE_NIS} ₪. רוצה שאשלח לך קישור להרשמה?`;
      return {
        intent: 'registration_guidance',
        reply: maybeGreeting(`${dayLabel} יש לנו:\n${lines}\n\n${tail}`, resolved),
        questionType: linkSentRecently ? 'schedule_day' : 'trial_payment_link_offer',
      };
    }

    const linkSentRecently = isTrialLinkRecentlySent(resolved.nextState);
    return {
      intent: 'registration_guidance',
      reply: maybeGreeting(buildTrialLine(resolved, clean), resolved),
      questionType: linkSentRecently ? 'schedule_day' : 'trial_payment_link_offer',
    };
  }

  // 5. Resolved class selection follow-up (e.g. "הראשון", "8 וחצי", "של 6")
  if (resolved.resolvedClassItem && studioIndex.usesCanonicalSchedule) {
    if (resolved.isPricingTopic) {
      return null;
    }
    const { name, day, time } = resolved.resolvedClassItem;
    const trialNote =
      resolved.isExistingMember || resolved.nextState.trialOffered
        ? ''
        : ' (לפעם ראשונה בסטודיו, אימון ניסיון עולה 50 ₪)';
    return {
      intent: 'resolved_class_selection',
      reply: `זה ${name} ב${day} בשעה ${time}${trialNote}. בדיקת מקום ותיאום הגעה נעשים מול נציג אנושי שלנו - רוצה שאעביר אליו את הבקשה?`,
      questionType: 'explicit_handoff',
    };
  }

  const mentionedDay = resolved.mentionedDay;
  const asksScheduleMeaningfully =
    Boolean(mentionedDay) ||
    /(?:לוח|לו["״׳']?ז|מערכת\s*שעות|מתי\s+יש|אילו\s+אימונים|איזה\s+אימונים|באיז[הו]\s+שעה|באיזה\s+יום|שעות\s+פעילות|שעות\s+אימונים)/.test(
      matchText
    );
  const asksSchedule = resolved.isScheduleTopic || Boolean(mentionedDay);
  const asksPricing = resolved.isPricingTopic;

  // Mixed pricing + schedule in one message: let Gemini synthesize naturally
  if (asksPricing && asksScheduleMeaningfully && !mentionedDay) {
    return null;
  }

  // 6. Single-day schedule lookup (including "יש היום אימון?" / "מחר")
  if (mentionedDay && !asksPricing && studioIndex.usesCanonicalSchedule) {
    const items = WEEKLY_SCHEDULE[mentionedDay];
    if (!items) return null;

    const dayLabel = resolved.isRelativeToday
      ? `היום (${mentionedDay})`
      : resolved.isRelativeTomorrow
        ? `מחר (${mentionedDay})`
        : `ב${mentionedDay}`;

    if (items.length === 0) {
      return {
        intent: 'single_day_schedule',
        reply: maybeGreeting(
          `${dayLabel} אין אימונים בלוח השבועי של הסטודיו. רוצה לבדוק מה יש ביום שישי או בתחילת השבוע?`,
          resolved
        ),
        questionType: 'schedule_day',
      };
    }

    const lines = items.map((item) => `• ${item.time} – ${item.name}`).join('\n');
    const body = `${dayLabel} יש לנו בסטודיו:\n${lines}\n\nאיזה אימון ושעה מעניינים אותך?`;
    return {
      intent: 'single_day_schedule',
      reply: maybeGreeting(body, resolved),
      questionType: 'schedule_day',
    };
  }

  // 7. Class-type lookup across the week
  if (!mentionedDay && !asksPricing && studioIndex.usesCanonicalSchedule) {
    for (const classQuery of CLASS_TYPE_QUERIES) {
      if (classQuery.pattern.test(matchText)) {
        const matches = studioIndex.classOccurrences.filter((occ) =>
          classQuery.matchName(occ.name)
        );
        if (matches.length === 0) break;

        const hasMixedNames = matches.some((x) => x.name !== matches[0].name);
        const grouped = new Map<string, string[]>();
        for (const m of matches) {
          const list = grouped.get(m.day) ?? [];
          list.push(hasMixedNames ? `${m.time} (${m.name})` : m.time);
          grouped.set(m.day, list);
        }

        const lines = Array.from(grouped.entries()).map(
          ([day, times]) => `• ${day}: ${times.join(', ')}`
        );
        const body = `${classQuery.label} מתקיים בסטודיו ב:\n${lines.join('\n')}\n\nאיזה יום ושעה הכי מתאימים לך?`;
        return {
          intent: 'class_type_schedule',
          reply: maybeGreeting(body, resolved),
          questionType: 'schedule_day',
        };
      }
    }
  }

  // 8. Morning or evening schedule lookup
  if (!mentionedDay && !asksPricing && studioIndex.usesCanonicalSchedule) {
    const asksMorning = /אימוני?\s*בוקר|שעות\s+ה?בוקר|בבוקר/i.test(matchText);
    const asksEvening = /אימוני?\s*ערב|שעות\s+ה?ערב|בערב/i.test(matchText);
    if (asksMorning !== asksEvening) {
      const grouped = new Map<string, string[]>();
      for (const occ of studioIndex.classOccurrences) {
        const hour = Number(occ.time.split(':')[0]);
        const include = asksMorning ? hour < 12 : hour >= 17;
        if (!include) continue;
        const list = grouped.get(occ.day) ?? [];
        if (!list.includes(occ.time)) list.push(occ.time);
        grouped.set(occ.day, list);
      }
      // Group days sharing identical time sets for ultra-readable mobile WhatsApp output
      const byTimes = new Map<string, string[]>();
      for (const [day, times] of grouped.entries()) {
        const shortDay = day.replace(/^יום\s+/, '');
        const key = times.join(', ');
        const daysList = byTimes.get(key) ?? [];
        daysList.push(shortDay);
        byTimes.set(key, daysList);
      }
      const lines = Array.from(byTimes.entries()).map(
        ([times, daysList]) => `• ${daysList.join(', ')}: ${times}`
      );
      const label = asksMorning ? 'אימוני הבוקר' : 'אימוני הערב';
      return {
        intent: 'time_of_day_schedule',
        reply: maybeGreeting(
          `${label} אצלנו:\n${lines.join('\n')}\n\nרוצה פירוט של האימונים ביום מסוים?`,
          resolved
        ),
        questionType: 'schedule_day',
      };
    }
  }

  // 9. General weekly schedule request
  if (
    asksSchedule &&
    !mentionedDay &&
    !asksPricing &&
    studioIndex.usesCanonicalSchedule &&
    /(?:לוח|לו["״׳']?ז|מערכת\s*(?:ה)?שעות|אילו\s+אימונים|איזה\s+אימונים\s+יש|שעות\s+פעילות|מתי\s+יש\s+אימונים)/i.test(
      matchText
    )
  ) {
    return {
      intent: 'full_schedule',
      reply: maybeGreeting(
        `הנה לוח האימונים השבועי של הסטודיו:\n\n${studioIndex.fullScheduleCompact}\n\nאיזה יום או אימון מעניין אותך?`,
        resolved
      ),
      questionType: 'schedule_day',
    };
  }

  // 10. Plan comparison & exact difference calculations (uses canonical studioKnowledge math)
  if (resolved.isPlanComparison && studioIndex.usesCanonicalPricing) {
    const compared = detectComparedPlans(params.userText, resolved.nextState);
    const periodMonths = detectComparisonPeriodMonths(params.userText);
    if (compared.length === 2) {
      const comparison = compareStudioPlans(compared[0], compared[1], periodMonths);
      if (comparison) {
        return {
          intent: 'pricing_comparison',
          reply: maybeGreeting(comparison.formattedReply, resolved),
          questionType: 'sales_discovery',
        };
      }
    }
    const orderNote = shouldMentionStandingOrder(resolved)
      ? ' - בהוראת קבע שלא תופסת מסגרת אשראי'
      : '';
    return {
      intent: 'pricing_comparison',
      reply: maybeGreeting(
        `תלוי בתדירות ההגעה:\n• לפעמיים בשבוע ויותר, מנוי UNLIMITED משתלם יותר (410 ₪ חודשי, 385 ₪ תלת-חודשי, 360 ₪ חצי-שנתי, או 335 ₪ בשנתי${orderNote}).\n• להגעה פחות קבועה או בלי התחייבות חודשית, כרטיסיית 10 כניסות (450 ₪, 45 ₪ לאימון, תוקף 3 חודשים).\nכמה פעמים בשבוע אתה מתכנן להתאמן?`,
        resolved
      ),
      questionType: 'sales_discovery',
    };
  }

  // 10b. Exact total-cost query ("כמה עולה שנה במסלול השנתי?", "כמה יוצא תלת חודשי?")
  if (
    asksPricing &&
    studioIndex.usesCanonicalPricing &&
    /(?:סה[״"'׳]?\s*כ|בסך\s+הכל|סך\s+הכל|כמה\s+(?:יוצא|עולה)\s+(?:ל|ב)?(?:שנה|חצי\s+שנה|3\s+חודש|שלושה\s+חודש|6\s+חודש|12\s+חודש|תקופה)|×|\*|כפול)/.test(
      matchText
    )
  ) {
    const targetPlan =
      resolved.detectedPlan === 'annual' ||
      resolved.detectedPlan === 'half_year' ||
      resolved.detectedPlan === 'quarterly' ||
      resolved.detectedPlan === 'monthly'
        ? resolved.detectedPlan
        : /שנתי|לשנה|12\s*חודש/.test(matchText)
          ? 'annual'
          : /חצי\s*שנ|6\s*חודש/.test(matchText)
            ? 'half_year'
            : /תלת|3\s*חודש|שלושה\s*חודש/.test(matchText)
              ? 'quarterly'
              : null;
    if (targetPlan && targetPlan in VERIFIED_PLAN_PRICING) {
      const calc = calculateStudioPlanCost(targetPlan);
      if (calc) {
        return {
          intent: 'total_cost_calc',
          reply: maybeGreeting(calc.formattedReply, resolved),
          questionType: 'general',
        };
      }
    }
  }

  // 11. Rich natural-language pricing handling (with memory anti-repetition!)
  if (asksPricing && !mentionedDay && studioIndex.usesCanonicalPricing) {
    const plan = resolved.detectedPlan;
    const shownFull = Boolean(resolved.nextState.shownFullPricing);

    if (plan === 'payment') {
      if (resolved.nextState.activePlan === 'trial') {
        return {
          intent: 'trial_payment_link',
          reply: buildTrialPaymentLinkReply(
            resolved.nextState.turnCount ?? 0,
            Boolean(resolved.nextState.trialLinkSent)
          ),
          questionType: 'general',
        };
      }
      return {
        intent: 'pricing_payment_method',
        reply: maybeGreeting(
          shownFull
            ? 'כל המנויים בסטודיו מתבצעים בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי.'
            : 'כל המנויים בסטודיו מתבצעים בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. רוצה לשמוע על המסלולים עצמם?',
          resolved
        ),
        questionType: shownFull ? 'general' : 'pricing_offer',
      };
    }

    if (plan === 'trial') {
      const asksIfCostsMoney = /עולה\s+כסף|בחינם|חינם|בתשלום|כמה/.test(matchText);
      const isBare50 = resolved.detectedPriceAmount === 50;
      const isShortTrialEcho = /^(?:אימון\s+)?ניסיון[!.?\s]*$/i.test(matchText);
      const linkSentRecently = isTrialLinkRecentlySent(resolved.nextState);

      if (isOptedOut) {
        return {
          intent: 'pricing_trial',
          reply: maybeGreeting(
            `אימון ניסיון חד-פעמי בסטודיו עולה ${TRIAL_PRICE_NIS} ₪.`,
            resolved
          ),
          questionType: 'general',
        };
      }

      // Bare "50₪" / "50 שקל" right after trial/link context: acknowledge clearly, DO NOT re-ask which plan!
      if (isBare50) {
        if (linkSentRecently) {
          return {
            intent: 'pricing_trial',
            reply: `נכון, אימון הניסיון עולה ${TRIAL_PRICE_NIS} ₪ חד-פעמי 😊 אם תרצה שאשלח שוב את הקישור להרשמה או לבחור אימון ושעה - רק תגיד.`,
            questionType: 'schedule_day',
          };
        }
        return {
          intent: 'pricing_trial',
          reply: `כן, אימון הניסיון החד-פעמי עולה ${TRIAL_PRICE_NIS} ₪. רוצה שאשלח את הקישור להרשמה ולתשלום?`,
          questionType: 'trial_payment_link_offer',
        };
      }

      // Short "אימון ניסיון." when intent is already clear - move forward cleanly instead of repeating questions!
      if (isShortTrialEcho || resolved.prevTopic === 'trial_payment_link') {
        if (linkSentRecently) {
          return {
            intent: 'pricing_trial',
            reply: `סגור, אימון ניסיון (${TRIAL_PRICE_NIS} ₪). רוצה שאבדוק לך אילו שעות אימון יש בימים הקרובים או שאשלח שוב את הקישור?`,
            questionType: 'schedule_day',
          };
        }
        return {
          intent: 'pricing_trial',
          reply: `בשמחה! אימון הניסיון עולה ${TRIAL_PRICE_NIS} ₪ חד-פעמי. לשלוח לך כאן את הקישור להרשמה ולתשלום?`,
          questionType: 'trial_payment_link_offer',
        };
      }

      const replyText = asksIfCostsMoney
        ? `אימון ניסיון חד-פעמי בסטודיו עולה ${TRIAL_PRICE_NIS} ₪ (לא חינמי). רוצה שאשלח לך את הקישור להרשמה ולתשלום?`
        : linkSentRecently
          ? `אימון הניסיון הוא חד-פעמי ב-${TRIAL_PRICE_NIS} ₪. איזה יום או סוג אימון מעניין אותך לבדוק?`
          : `אימון ניסיון חד-פעמי בסטודיו עולה ${TRIAL_PRICE_NIS} ₪ - דרך קלילה להכיר את המקום והאווירה. רוצה שאשלח לך קישור ישיר להרשמה ולתשלום?`;
      return {
        intent: 'pricing_trial',
        reply: maybeGreeting(replyText, resolved),
        questionType: linkSentRecently ? 'schedule_day' : 'trial_payment_link_offer',
      };
    }

    if (plan === 'ten_pass') {
      const switchedFromOther = resolved.topicSwitched;
      const isBare450 = resolved.detectedPriceAmount === 450;
      const replyText = isBare450
        ? 'נכון, כרטיסיית 10 כניסות עולה 450 ₪ והיא בתוקף ל-3 חודשים - אחלה פתרון לגמישות מלאה.'
        : switchedFromOther
          ? 'בכיף, עברנו לכרטיסייה 😊 כרטיסיית 10 כניסות עולה 450 ₪ והיא בתוקף ל-3 חודשים - מתאימה במיוחד אם בא לך להגיע בקצב גמיש בלי התחייבות חודשית.'
          : shownFull
            ? 'כרטיסיית 10 כניסות עולה 450 ₪ והיא בתוקף ל-3 חודשים - אחלה אופציה למי שמגיע לא באופן קבוע.'
            : 'כרטיסיית 10 כניסות עולה 450 ₪ והיא בתוקף ל-3 חודשים - מעולה למי שרוצה גמישות מלאה. כמה פעמים בשבוע חשבת להגיע?';
      return {
        intent: 'pricing_ten_pass',
        reply: maybeGreeting(replyText, resolved),
        questionType: 'sales_discovery',
      };
    }

    const includeStandingOrder = shouldMentionStandingOrder(resolved);
    const standingSuffix = includeStandingOrder
      ? ', בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי'
      : '';
    const namePrefix = getNaturalNamePrefix(resolved);

    if (plan === 'monthly') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          shownFull
            ? `${namePrefix}410 ₪ לחודש.`
            : `${namePrefix}מנוי חודשי עולה 410 ₪ לחודש 😊`,
          resolved
        ),
        questionType: 'general',
      };
    }

    if (plan === 'quarterly') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          `${namePrefix}מנוי תלת-חודשי עולה 385 ₪ לחודש${standingSuffix}.`,
          resolved
        ),
        questionType: 'general',
      };
    }

    if (plan === 'half_year') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          `${namePrefix}מנוי חצי-שנתי עולה 360 ₪ לחודש${standingSuffix}.`,
          resolved
        ),
        questionType: 'general',
      };
    }

    if (plan === 'annual') {
      // Lock focus cleanly onto the annual membership - NEVER confuse an annual shopper with trial/punch-card pitches!
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          `${namePrefix}מנוי שנתי עולה 335 ₪ לחודש${standingSuffix}. רוצה שאעביר אותך לצוות להרשמה?`,
          resolved
        ),
        questionType: 'explicit_handoff',
      };
    }

    if (plan === 'cheapest' || resolved.isCheaperPlanRequest) {
      if (resolved.isFullCatalogRequest) {
        return {
          intent: 'pricing_all',
          reply: maybeGreeting(
            buildPricingMenuText(false, includeStandingOrder, isOptedOut),
            resolved
          ),
          questionType: 'pricing_menu',
        };
      }
      return {
        intent: 'pricing_cheapest',
        reply: maybeGreeting(
          `${namePrefix}כן, במסלולים ארוכים יותר המחיר החודשי יורד משמעותית (עד 335 ₪ לחודש בשנתי). רוצה לראות את המסלולים המוזלים?`,
          resolved
        ),
        questionType: 'pricing_offer',
        pendingActionToSet: createPendingAction({
          type: 'send_discounted_plans',
          serviceContext: 'regular_studio',
          label: 'הצגת המסלולים המוזלים',
        }),
      };
    }

    // Explicit full catalog request ("כל המחירים", "מחירון מלא", "כל המסלולים")
    if (resolved.isFullCatalogRequest) {
      return {
        intent: 'pricing_all',
        reply: maybeGreeting(
          buildPricingMenuText(shownFull, includeStandingOrder, isOptedOut),
          resolved
        ),
        questionType: 'pricing_menu',
      };
    }

    // Short ambiguous "כמה עולה" / "וכמה?" / "כמה זה" / "ומה המחיר שלה?" - respect activePlan first!
    const isVeryShortPriceQuestion =
      /^(?:ו?כמה\s+(?:היא\s+|הוא\s+|זה\s+)?עולה|ו?כמה\s+זה|ו?כמה|מחיר|מחירים|ו?מה\s+ה?(?:מחיר|עלות)(?:\s+(?:שלה|שלו|של\s+זה|לזה|עבור\s+זה|הזה|הזו))?|מה\s+המחירים|תגיד\s+מחיר|אפשר\s+מחיר)[?!.,\s]*$/.test(
        matchText
      );

    if (isVeryShortPriceQuestion) {
      const activePlan = resolved.nextState.activePlan;
      if (activePlan === 'annual') {
        return {
          intent: 'pricing_specific_tier',
          reply: `המנוי השנתי (UNLIMITED) עולה 335 ₪ לחודש${standingSuffix}. רוצה להתקדם להצטרפות מול נציג או לבדוק שעות?`,
          questionType: 'sales_discovery',
        };
      }
      if (activePlan === 'half_year') {
        return {
          intent: 'pricing_specific_tier',
          reply: `המנוי החצי-שנתי (UNLIMITED) עולה 360 ₪ לחודש${standingSuffix}.`,
          questionType: 'general',
        };
      }
      if (activePlan === 'quarterly') {
        return {
          intent: 'pricing_specific_tier',
          reply: `המנוי התלת-חודשי (UNLIMITED) עולה 385 ₪ לחודש${standingSuffix}.`,
          questionType: 'general',
        };
      }
      if (activePlan === 'monthly') {
        return {
          intent: 'pricing_specific_tier',
          reply: `המנוי החודשי (UNLIMITED) עולה 410 ₪ לחודש${standingSuffix}.`,
          questionType: 'general',
        };
      }
      if (activePlan === 'ten_pass') {
        return {
          intent: 'pricing_ten_pass',
          reply: 'כרטיסיית 10 כניסות עולה 450 ₪ והיא בתוקף ל-3 חודשים.',
          questionType: 'general',
        };
      }
      if (
        activePlan === 'trial' ||
        resolved.prevQuestionType === 'trial_offer' ||
        resolved.prevQuestionType === 'trial_payment_link_offer' ||
        resolved.prevTopic === 'registration_request' ||
        resolved.prevTopic === 'trial_payment_link'
      ) {
        if (isOptedOut) {
          return {
            intent: 'pricing_trial',
            reply: `אימון הניסיון עולה ${TRIAL_PRICE_NIS} ₪ חד-פעמי.`,
            questionType: 'general',
          };
        }
        const linkSentRecently = isTrialLinkRecentlySent(resolved.nextState);
        return {
          intent: 'pricing_trial',
          reply: linkSentRecently
            ? `אימון הניסיון עולה ${TRIAL_PRICE_NIS} ₪ חד-פעמי. רוצה שאשלח שוב את הקישור להרשמה או שנבדוק שעות?`
            : `אימון הניסיון עולה ${TRIAL_PRICE_NIS} ₪ חד-פעמי! רוצה שאשלח לך את הקישור להרשמה ולתשלום?`,
          questionType: linkSentRecently ? 'general' : 'trial_payment_link_offer',
        };
      }
      if (shownFull) {
        return {
          intent: 'pricing_all',
          reply: buildPricingMenuText(true, false, true),
          questionType: 'pricing_menu',
        };
      }
      if (isOptedOut || resolved.toneHint === 'rushed') {
        return {
          intent: 'pricing_specific_tier',
          reply: maybeGreeting('המנוי החודשי אצלנו עולה 410 ₪.', resolved),
          questionType: 'general',
        };
      }
      if (resolved.prevTopic === 'pricing' && resolved.prevQuestionType === 'pricing_offer') {
        return {
          intent: 'pricing_all',
          reply: buildPricingMenuText(false, includeStandingOrder, isOptedOut),
          questionType: 'pricing_menu',
        };
      }
      // Progressive default: answer clearly & briefly first - NEVER dump all 6 items!
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'המנוי החודשי אצלנו עולה 410 ₪. רוצה לשמוע גם על המסלולים המוזלים?',
          resolved
        ),
        questionType: 'pricing_offer',
        pendingActionToSet: createPendingAction({
          type: 'send_discounted_plans',
          serviceContext: 'regular_studio',
          label: 'הצגת המסלולים המוזלים',
        }),
      };
    }

    // General pricing inquiry without explicit full catalog - still start progressive unless previously shown!
    if (!shownFull && (!plan || plan === 'all')) {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'המנוי החודשי אצלנו עולה 410 ₪. רוצה לשמוע גם על המסלולים המוזלים?',
          resolved
        ),
        questionType: 'pricing_offer',
        pendingActionToSet: createPendingAction({
          type: 'send_discounted_plans',
          serviceContext: 'regular_studio',
          label: 'הצגת המסלולים המוזלים',
        }),
      };
    }

    const isRushed = resolved.toneHint === 'rushed';
    return {
      intent: 'pricing_all',
      reply: maybeGreeting(
        buildPricingMenuText(shownFull || isRushed, includeStandingOrder && !isRushed, isOptedOut),
        resolved
      ),
      questionType: 'pricing_menu',
    };
  }

  // 12. Short unclear / ambiguous messages (friendly clarification, never technical error)
  if (resolved.isUnclearMessage) {
    if (resolved.prevTopic === 'pricing') {
      return {
        intent: 'clarify_intent',
        reply: 'לא בטוח למה התכוונת בדיוק 🙂 על איזה מסלול או מחיר בא לך לשמוע?',
        questionType: 'clarify_pricing',
      };
    }
    if (resolved.prevTopic === 'schedule' || resolved.nextState.activeDay) {
      return {
        intent: 'clarify_intent',
        reply: 'תוכל לפרט רגע? אתה בודק שעה ספציפית, יום אחר או סוג אימון מסוים?',
        questionType: 'schedule_day',
      };
    }
    return {
      intent: 'clarify_intent',
      reply: maybeGreeting(
        'לא תפסתי עד הסוף למה התכוונת 😊 תרצה לשאול על אימונים, מחירים ומסלולים, אימון ניסיון או מיקום?',
        resolved
      ),
      questionType: 'clarify_intent',
    };
  }

  // 13. Fallback registration / arrival guidance - ONLY when this turn actually asked to book/start (NEVER from stale prevTopic!)
  if (
    resolved.isTrialOrBooking &&
    !resolved.isStudioInfoTopic &&
    !resolved.isLocationTopic &&
    !resolved.isPricingTopic &&
    !mentionedDay &&
    !resolved.isExistingMember
  ) {
    return {
      intent: 'registration_guidance',
      reply: maybeGreeting(buildTrialLine(resolved, clean), resolved),
      questionType: resolved.nextState.trialLinkSent ? 'schedule_day' : 'trial_payment_link_offer',
    };
  }

  return null;
}
