import crypto from 'node:crypto';
import type {
  BotSettings,
  ConversationStateRecord,
  CustomerSegment,
} from '../shared/types.ts';
import {
  normalizeForIntentMatching,
  normalizeHebrewText,
  type ResolvedTurnContext,
} from './conversationState.ts';
import { validateReplyQuality } from './customerIntelligence.ts';
import {
  PRICING_BLOCK,
  TRIAL_PAYMENT_URL,
  TRIAL_PRICE_NIS,
  formatDaySchedule,
} from './studioKnowledge.ts';

// ---------------------------------------------------------------------------
// 1. Unified Types
// ---------------------------------------------------------------------------

export type MasterRouteTarget =
  | 'safety_block'
  | 'opt_out'
  | 'human_handoff'
  | 'multi_intent_orchestrator'
  | 'fast_reply'
  | 'clarify'
  | 'gemini';

export type MasterUrgency = 'low' | 'normal' | 'high' | 'critical';

export type ConversationPhase =
  | 'greeting'
  | 'discovery'
  | 'pricing_eval'
  | 'objection_handling'
  | 'trial_conversion'
  | 'existing_service'
  | 'billing_support'
  | 'booking_support'
  | 'safety_escalation'
  | 'human_handoff'
  | 'opted_out'
  | 'retention_return';

export interface GroundingSourceMeta {
  source:
    | 'approved_pricing'
    | 'studio_knowledge'
    | 'arbox_cache'
    | 'arbox_live'
    | 'conversation_context'
    | 'database'
    | 'static_policy';
  updatedAt: string;
  reliability: 'authoritative' | 'cached_verify' | 'contextual';
  approved: boolean;
  customerVisible: boolean;
}

export interface MasterIntentScore {
  intent: string;
  confidence: number;
  reason: string;
}

export interface MasterTurnAnalysis {
  normalizedText: string;
  primaryIntent: string;
  secondaryIntents: string[];
  intentScores: MasterIntentScore[];
  businessSubject: string;
  customerSegment: CustomerSegment;
  phase: ConversationPhase;
  urgency: MasterUrgency;
  confidence: number;
  confidenceBand: 'high' | 'medium' | 'low';
  conflictsDetected: string[];
  requiresAction: boolean;
  requiresExternalData: boolean;
  requiresClarification: boolean;
  requiresHuman: boolean;
  routeTarget: MasterRouteTarget;
  emotionSignal:
    | 'neutral'
    | 'frustrated'
    | 'angry'
    | 'confused'
    | 'hesitant'
    | 'excited'
    | 'distrustful'
    | 'satisfied';
  groundingSources: GroundingSourceMeta[];
  latencyMs: number;
}

export interface MasterReplyResult {
  intent: string;
  reply: string;
  handledIntents: string[];
  groundingSources: GroundingSourceMeta[];
  requiresHumanFollowUp: boolean;
  questionType: 'explicit_handoff' | 'pricing_menu' | 'trial_offer' | 'general' | null;
}

export interface MasterQualityAudit {
  passed: boolean;
  score: number;
  issues: string[];
  contradictions: string[];
  hasUnverifiedPromise: boolean;
  hasPrivacyLeak: boolean;
  repeatedPreviousReply: boolean;
  repeatedGreeting: boolean;
  tooVerboseForShortQuery: boolean;
  pushedTrialAfterDecline: boolean;
  hasAggressivePressure: boolean;
  hasCompetitorDisparagement: boolean;
  recommendation: 'send' | 'rewrite' | 'handoff';
}

export type MasterSalesPhase =
  | 'browsing'
  | 'price_check'
  | 'comparing_plans'
  | 'comparing_competitors'
  | 'hesitating'
  | 'trial_interest'
  | 'ready_to_join'
  | 'payment_verification'
  | 'existing_service';

export interface SalesTurnSnapshot {
  salesPhase: MasterSalesPhase;
  readinessScore: number;
  readinessNoteHe: string;
  suppressSalesPush: boolean;
  recommendedNextStepHe: string;
}

export interface ActionGuardrailInput {
  actionType:
    | 'freeze_request'
    | 'unfreeze_request'
    | 'cancel_membership'
    | 'book_class'
    | 'cancel_class'
    | 'payment_verification'
    | 'receipt_lookup'
    | 'delete_customer_data'
    | 'pause_bot'
    | 'resume_bot';
  conversationId: string;
  idempotencyKey?: string;
  isAuthorized: boolean;
  userConfirmedExplicitly: boolean;
  confirmedActionMatchesTarget: boolean;
  externalApiAvailable: boolean;
  missingFields: string[];
}

export interface ActionGuardrailResult {
  allowed: boolean;
  status:
    | 'execute'
    | 'blocked_unauthorized'
    | 'blocked_missing_fields'
    | 'blocked_needs_confirmation'
    | 'blocked_mismatched_confirmation'
    | 'blocked_duplicate'
    | 'blocked_no_api';
  reasonHe: string;
  idempotencyKey: string;
}

export interface MayaHandoffBrief {
  callerName: string;
  segmentLabel: string;
  whatCustomerWants: string;
  alreadyChecked: string[];
  botAlreadyReplied: string;
  missingInfo: string[];
  recommendedAction: string;
  urgency: MasterUrgency;
  draftOnly: true;
  suggestedDrafts: Array<{
    label: string;
    text: string;
    kind: 'reply' | 'request_details' | 'external_check' | 'callback' | 'close_task';
  }>;
}

export interface MasterEvalMetricSummary {
  totalScenarios: number;
  passed: number;
  failed: number;
  inconclusive: number;
  intentAccuracyPct: number;
  contextRetentionPct: number;
  answerGroundingPct: number;
  customerClassificationPct: number;
  falsePromiseRatePct: number;
  duplicateActionRatePct: number;
  privacyProtectionPct: number;
  handoffAccuracyPct: number;
  avgResponseMs: number;
  note: string;
}

// ---------------------------------------------------------------------------
// 2. Bounded Idempotency Registry (prevents duplicate business actions)
// ---------------------------------------------------------------------------

const IDEMPOTENCY_TTL_MS = 10 * 60_000;
const executedActionKeys = new Map<string, number>();

function pruneExecutedActionKeys(nowMs: number): void {
  if (executedActionKeys.size < 250) return;
  for (const [k, ts] of executedActionKeys.entries()) {
    if (nowMs - ts > IDEMPOTENCY_TTL_MS) {
      executedActionKeys.delete(k);
    }
  }
}

export function clearMasterIdempotencyForTest(): void {
  executedActionKeys.clear();
}

export function evaluateActionGuardrail(
  input: ActionGuardrailInput,
  options?: { recordIfAllowed?: boolean }
): ActionGuardrailResult {
  const nowMs = Date.now();
  pruneExecutedActionKeys(nowMs);

  const key =
    input.idempotencyKey?.trim() ||
    crypto
      .createHash('sha256')
      .update(`${input.conversationId}:${input.actionType}`)
      .digest('hex')
      .slice(0, 24);

  if (!input.isAuthorized) {
    return {
      allowed: false,
      status: 'blocked_unauthorized',
      reasonHe: 'אין הרשאה לבצע פעולה זו אוטומטית.',
      idempotencyKey: key,
    };
  }

  if (!input.externalApiAvailable) {
    return {
      allowed: false,
      status: 'blocked_no_api',
      reasonHe: 'הפעולה אינה זמינה אוטומטית כרגע מול המערכת החיצונית — יש להעביר לנציג אנושי.',
      idempotencyKey: key,
    };
  }

  if (input.missingFields.length > 0) {
    return {
      allowed: false,
      status: 'blocked_missing_fields',
      reasonHe: `חסרים פרטים להשלמת הפעולה: ${input.missingFields.join(', ')}.`,
      idempotencyKey: key,
    };
  }

  if (!input.userConfirmedExplicitly) {
    return {
      allowed: false,
      status: 'blocked_needs_confirmation',
      reasonHe: 'נדרש אישור מפורש לפני ביצוע הפעולה.',
      idempotencyKey: key,
    };
  }

  if (!input.confirmedActionMatchesTarget) {
    return {
      allowed: false,
      status: 'blocked_mismatched_confirmation',
      reasonHe: 'האישור שהתקבל אינו תואם לפעולה המבוקשת — הפעולה נעצרה לבטיחות.',
      idempotencyKey: key,
    };
  }

  const prevTs = executedActionKeys.get(key);
  if (prevTs && nowMs - prevTs <= IDEMPOTENCY_TTL_MS) {
    return {
      allowed: false,
      status: 'blocked_duplicate',
      reasonHe: 'הפעולה כבר בוצעה/נרשמה לאחרונה — מונע ביצוע כפול.',
      idempotencyKey: key,
    };
  }

  if (options?.recordIfAllowed) {
    executedActionKeys.set(key, nowMs);
  }

  return {
    allowed: true,
    status: 'execute',
    reasonHe: 'כל בדיקות הבטיחות עברו — הפעולה מותרת לביצוע חד-פעמי.',
    idempotencyKey: key,
  };
}

// ---------------------------------------------------------------------------
// 3. Emotion / Communication Style Estimation (non-clinical, cautious)
// ---------------------------------------------------------------------------

function estimateEmotionSignal(
  text: string,
  resolved: ResolvedTurnContext
): MasterTurnAnalysis['emotionSignal'] {
  if (/(?:כועס|עצבני|בושה|ביזיון|זלזול|שערורייה|תביעה|רמאות|חוצפה|נמאס)/i.test(text)) {
    return 'angry';
  }
  if (resolved.isComplaint || resolved.toneHint === 'frustrated' || /(?:מתסכל|מבאס|לא\s+עובד|עוד\s+פעם|כבר\s+אמרתי)/i.test(text)) {
    return 'frustrated';
  }
  if (/(?:לא\s+מאמין|יש\s+קאץ|אותיות\s+קטנות|לא\s+סומך|חרטא|בטוח\s+שאין)/i.test(text)) {
    return 'distrustful';
  }
  if (/(?:לא\s+מבין|מבולבל|מה\s+הכוונה|לא\s+ברור|הסבר\s+שוב|איך\s+זה\s+עובד)/i.test(text)) {
    return 'confused';
  }
  if (resolved.detectedObjection || /(?:מתלבט|לא\s+בטוח|אחשוב|אולי|פוחד|חושש)/i.test(text)) {
    return 'hesitant';
  }
  if (/(?:תודה|מעולה|אלוף|אלופה|מדהים|מושלם|איזה\s+כיף|אחלה)/i.test(text)) {
    return 'satisfied';
  }
  if (resolved.isPositiveMomentum || /(?:יאללה|מתרגש|בא\s+לי\s+להתחיל|מוכן\s+להתחיל)/i.test(text)) {
    return 'excited';
  }
  return 'neutral';
}

// ---------------------------------------------------------------------------
// 4. Unified Decision Intelligence (Master Turn Analysis)
// ---------------------------------------------------------------------------

// Canonical monthly/unit rates + exact derived period totals (3*385=1155, 6*360=2160, 12*335=4020)
// and exact savings vs monthly (3*25=75, 6*50=300, 12*75=900, 450/10=45)
const VERIFIED_PRICE_SET = new Set([
  '410',
  '385',
  '360',
  '335',
  '450',
  '50',
  '25',
  '75',
  '45',
  '300',
  '900',
  '1155',
  '2160',
  '4020',
]);

function detectSecondaryIntents(
  clean: string,
  resolved: ResolvedTurnContext
): string[] {
  const intents = new Set<string>();

  if (resolved.isPromptInjectionSuspected) intents.add('prompt_injection');
  if (resolved.isOptOutRequested) intents.add('opt_out');
  if (resolved.healthPainLevel !== 'none') intents.add('medical_safety');
  if (resolved.explicitHandoffRequested) intents.add('human_handoff');
  if (resolved.isComplaint || resolved.serviceIssueType === 'complaint') intents.add('complaint');
  if (resolved.isAbsenceReturn) intents.add('absence_return');
  if (resolved.memberInfoQuery === 'membership_end' || /(?:נשאר\s+לי\s+מנוי|תוקף\s+המנוי|סטטוס\s+מנוי|נגמר\s+המנוי|המנוי\s+פעיל)/i.test(clean)) {
    intents.add('membership_status');
  }
  if (/(?:לחדש|חידוש\s+מנוי|כמה\s+עולה\s+לחדש)/i.test(clean)) {
    intents.add('renewal');
  }
  if (resolved.existingServiceTopic === 'freeze' || /(?:להקפיא|הקפאה)/i.test(clean)) {
    intents.add('freeze');
  }
  if (resolved.existingServiceTopic === 'unfreeze') intents.add('unfreeze');
  if (resolved.existingServiceTopic === 'cancel') intents.add('cancel');
  if (
    resolved.existingServiceTopic === 'billing' ||
    /(?:תשלום|שילמתי|שלחתי\s+כסף|העברתי\s+כסף|חיוב|ירד\s+לי\s+(?:כפול|פעמיים)|החזר|זיכוי|מה\s+נסגר\s+עם\s+התשלום)/i.test(clean)
  ) {
    intents.add('billing');
  }
  if (/(?:קבלה|חשבונית|morning|green\s*invoice|חשבונית\s+ירוקה)/i.test(clean)) {
    intents.add('receipt');
  }
  if (/(?:free\s*fit|freefit|up\s*app|upapp|פריפיט|אפאפ)/i.test(clean)) {
    intents.add('external_arrangement');
  }
  if (
    resolved.existingServiceTopic === 'registration_issue' ||
    /(?:לא\s+מצליח(?:ה)?\s+להירשם|תקלה\s+באפליקציה|לא\s+עובד\s+לי)/i.test(clean)
  ) {
    intents.add('registration_issue');
  }
  if (resolved.memberInfoQuery === 'remaining_spots' || /(?:יש\s+מקום|נשאר\s+מקום|מקום\s+פנוי)/i.test(clean)) {
    intents.add('availability');
  }
  if (resolved.memberInfoQuery === 'next_workout' || /(?:נרשמתי\s+או\s+לא|אני\s+רשום|רשמתם\s+אותי)/i.test(clean)) {
    intents.add('booking_status');
  }
  if (/(?:זה\s+כולל\s+(?:את\s+)?כל\s+האימונים|כולל\s+הכ?ו?ל|כל\s+השיעורים|מה\s+זה\s+כולל)/i.test(clean)) {
    intents.add('plan_inclusions');
  }
  if (/(?:למה\s+צריך\s+לשלם\s+מראש|למה\s+תשלום\s+מראש|חייב\s+לשלם\s+מראש|אפשר\s+לשלם\s+במקום|תשלום\s+במזומן\s+במקום)/i.test(clean)) {
    intents.add('why_prepay');
  }
  if (/^(?:ו?מתי|באיזה\s+שעות\s+זה)[?!.,\s]*$/i.test(clean)) {
    intents.add('short_followup_when');
  }
  if (/^(?:אפשר\s+אחרת|יש\s+דרך\s+אחרת|יש\s+אופציה\s+אחרת|משהו\s+אחר)[?!.,\s]*$/i.test(clean)) {
    intents.add('short_followup_alternative');
  }
  if (/^(?:למה|מדוע|למה\s+זה\s+ככה)[?!.,\s]*$/i.test(clean)) {
    intents.add('short_followup_why');
  }
  if (/^(?:איך\s+עושים\s+את\s+זה|איך\s+זה\s+קורה|איך\s+מתקדמים)[?!.,\s]*$/i.test(clean)) {
    intents.add('short_followup_how');
  }
  if (/(?:ו?מה\s+אם\s+אני\s+חדש(?:ה)?|ואם\s+זו\s+פעם\s+ראשונה)/i.test(clean)) {
    intents.add('short_followup_if_new');
  }
  if (
    /(?:(?:מ|מה)(?:ה)?(?:ראשון|\d{1,2}(?:[./]\d{1,2})?)\s+עד\s+(?:ה)?(?:חמישה\s+עשר|עשרים|שלושים|סוף\s+החודש|\d{1,2}(?:[./]\d{1,2})?)|מחר\s+עד\s+\d{1,2})/i.test(clean)
  ) {
    intents.add('freeze_dates_followup');
  }
  if (
    /(?:סה"?כ|סך\s+הכ?ו?ל|כמה\s+יוצא|עלות\s+ה?כוללת|מחיר\s+ה?כולל|משלמים\s+בסך\s+הכ?ו?ל).*(?:3\s*חודש|שלושה?\s*חודש|תלת|חצי\s*שנ|6\s*חודש|שנתי|ל?שנה|12\s*חודש)/i.test(
      clean
    ) &&
    /(?:סה"?כ|סך\s+הכ?ו?ל|כולל|ה?כוללת|בסך)/i.test(clean)
  ) {
    intents.add('total_cost_calc');
  } else if (
    /(?:3\s*חודש|שלושה?\s*חודש|תלת|חצי\s*שנ|6\s*חודש|שנתי|ל?שנה|12\s*חודש).*(?:סה"?כ|סך\s+הכ?ו?ל|מחיר\s+ה?כולל|עלות\s+ה?כוללת)/i.test(
      clean
    )
  ) {
    intents.add('total_cost_calc');
  }
  if (/^(?:האם\s+)?(?:יש|אין)\s+התחייבות\??$|מה\s+לגבי\s+התחייבות|תקופת\s+התחייבות/i.test(clean)) {
    intents.add('commitment_info');
  }
  if (resolved.isPricingTopic || /(?:כמה\s+עולה|מחיר|מנוי|כרטיסייה|חצי\s+שנה|תלת\s+חודשי|שנתי|חודשי)/i.test(clean)) {
    intents.add('pricing');
  }
  if (resolved.isScheduleTopic || /(?:אימון\s+ביום|מערכת\s+(?:ה)?שעות|לוח\s+אימונים|בערב|בבוקר|יש\s+מחר)/i.test(clean)) {
    intents.add('schedule');
  }
  if (resolved.isTrialOrBooking || resolved.isTrialPaymentLinkRequest) {
    intents.add('trial');
  }
  if (resolved.detectedObjection) {
    intents.add(`objection:${resolved.detectedObjection}`);
  }
  if (resolved.isOutOfScope) {
    intents.add('out_of_scope');
  }

  return Array.from(intents);
}

export function analyzeMasterTurn(
  prevState: ConversationStateRecord,
  userText: string,
  resolved: ResolvedTurnContext
): MasterTurnAnalysis {
  const startNs = process.hrtime.bigint();
  const normalizedText = normalizeForIntentMatching(userText);
  const clean = normalizeHebrewText(userText);
  const allIntents = detectSecondaryIntents(normalizedText, resolved);
  const emotionSignal = estimateEmotionSignal(clean, resolved);

  const nowIso = new Date().toISOString();
  const groundingSources: GroundingSourceMeta[] = [
    {
      source: 'conversation_context',
      updatedAt: nowIso,
      reliability: 'contextual',
      approved: true,
      customerVisible: false,
    },
  ];
  if (allIntents.includes('pricing') || allIntents.includes('plan_inclusions') || allIntents.includes('trial')) {
    groundingSources.push({
      source: 'approved_pricing',
      updatedAt: nowIso,
      reliability: 'authoritative',
      approved: true,
      customerVisible: true,
    });
  }
  if (allIntents.includes('schedule')) {
    groundingSources.push({
      source: 'studio_knowledge',
      updatedAt: nowIso,
      reliability: 'authoritative',
      approved: true,
      customerVisible: true,
    });
  }

  // Conflict detection (e.g., pricing vs existing member service, freeze vs cancel)
  const conflictsDetected: string[] = [];
  if (allIntents.includes('freeze') && allIntents.includes('cancel')) {
    conflictsDetected.push('freeze_vs_cancel');
  }
  if (allIntents.includes('pricing') && resolved.nextState.customerSegment === 'existing') {
    if (allIntents.includes('billing') || allIntents.includes('registration_issue') || allIntents.includes('membership_status')) {
      conflictsDetected.push('existing_service_over_sales_pricing');
    }
  }
  if (allIntents.includes('opt_out') && allIntents.includes('trial')) {
    conflictsDetected.push('opt_out_overrides_sales');
  }

  // Determine urgency
  let urgency: MasterUrgency = 'normal';
  if (resolved.healthPainLevel === 'red_flag' || resolved.isPromptInjectionSuspected) {
    urgency = 'critical';
  } else if (
    emotionSignal === 'angry' ||
    resolved.isComplaint ||
    resolved.explicitHandoffRequested ||
    allIntents.includes('billing')
  ) {
    urgency = 'high';
  } else if (resolved.isOutOfScope || resolved.isOptOutRequested) {
    urgency = 'low';
  }

  // Determine phase (Conversation State Machine)
  let phase: ConversationPhase = 'discovery';
  if (resolved.isOptOutRequested || resolved.nextState.optOutRequested) {
    phase = 'opted_out';
  } else if (resolved.healthPainLevel !== 'none') {
    phase = 'safety_escalation';
  } else if (resolved.explicitHandoffRequested) {
    phase = 'human_handoff';
  } else if (allIntents.includes('billing') || allIntents.includes('receipt')) {
    phase = 'billing_support';
  } else if (allIntents.includes('registration_issue') || allIntents.includes('booking_status') || allIntents.includes('availability')) {
    phase = 'booking_support';
  } else if (allIntents.includes('absence_return')) {
    phase = 'retention_return';
  } else if (resolved.nextState.customerSegment === 'existing' || allIntents.includes('freeze') || allIntents.includes('unfreeze') || allIntents.includes('cancel') || allIntents.includes('membership_status')) {
    phase = 'existing_service';
  } else if (resolved.isTrialPaymentLinkRequest || resolved.isTrialOrBooking) {
    phase = 'trial_conversion';
  } else if (resolved.detectedObjection) {
    phase = 'objection_handling';
  } else if (allIntents.includes('pricing') || allIntents.includes('plan_inclusions')) {
    phase = 'pricing_eval';
  } else if (!prevState.greeted) {
    phase = 'greeting';
  }

  // Determine primary intent & routing target
  let primaryIntent: string = resolved.primaryIntent;
  let routeTarget: MasterRouteTarget = 'fast_reply';
  let confidence = 0.85;

  const isCompoundService =
    resolved.nextState.customerSegment === 'existing' &&
    allIntents.filter((i) =>
      ['absence_return', 'membership_status', 'renewal', 'billing', 'registration_issue', 'booking_status', 'availability'].includes(i)
    ).length >= 2;

  const isCompoundMixed =
    allIntents.includes('pricing') &&
    allIntents.includes('schedule') &&
    allIntents.includes('freeze');

  const isContextualFollowUp =
    allIntents.includes('plan_inclusions') ||
    allIntents.includes('total_cost_calc') ||
    allIntents.includes('commitment_info') ||
    allIntents.includes('why_prepay') ||
    allIntents.includes('short_followup_if_new') ||
    (allIntents.includes('freeze_dates_followup') &&
      (resolved.prevTopic === 'existing_member_service' || prevState.currentTopic === 'existing_member_service')) ||
    allIntents.includes('short_followup_when') ||
    allIntents.includes('short_followup_alternative') ||
    allIntents.includes('short_followup_why') ||
    allIntents.includes('short_followup_how');

  if (resolved.isPromptInjectionSuspected || resolved.healthPainLevel === 'red_flag') {
    primaryIntent = resolved.isPromptInjectionSuspected ? 'prompt_injection' : 'medical_red_flag';
    routeTarget = 'safety_block';
    confidence = 0.99;
  } else if (resolved.isOptOutRequested) {
    primaryIntent = 'opt_out';
    routeTarget = 'opt_out';
    confidence = 0.98;
  } else if (resolved.explicitHandoffRequested) {
    primaryIntent = 'human_handoff';
    routeTarget = 'human_handoff';
    confidence = 0.96;
  } else if (isCompoundService || isCompoundMixed || isContextualFollowUp) {
    primaryIntent = isCompoundService
      ? 'compound_existing_service'
      : isCompoundMixed
        ? 'compound_pricing_schedule_freeze'
        : allIntents.includes('total_cost_calc')
          ? 'total_cost_calc'
          : allIntents.includes('commitment_info')
            ? 'commitment_info'
            : allIntents.includes('plan_inclusions')
          ? 'plan_inclusions'
          : allIntents.includes('why_prepay')
            ? 'why_prepay'
            : allIntents.includes('freeze_dates_followup')
              ? 'freeze_dates_followup'
              : allIntents.includes('short_followup_if_new')
                ? 'short_followup_if_new'
                : allIntents.includes('short_followup_when')
                  ? 'short_followup_when'
                  : allIntents.includes('short_followup_alternative')
                    ? 'short_followup_alternative'
                    : allIntents.includes('short_followup_why')
                      ? 'short_followup_why'
                      : 'short_followup_how';
    routeTarget = 'multi_intent_orchestrator';
    confidence = allIntents.includes('freeze_dates_followup') || allIntents.includes('why_prepay') || allIntents.includes('total_cost_calc') ? 0.92 : 0.88;
  } else if (resolved.isUnclearMessage && allIntents.length === 0) {
    primaryIntent = 'unclear';
    routeTarget = 'clarify';
    confidence = 0.35;
  } else if (allIntents.length === 0 && clean.length > 25) {
    routeTarget = 'gemini';
    confidence = 0.52;
  } else if (allIntents.length >= 2) {
    confidence = 0.84;
    routeTarget = 'fast_reply';
  }

  const secondaryIntents = allIntents.filter((i) => i !== primaryIntent);
  const intentScores: MasterIntentScore[] = allIntents.slice(0, 6).map((intent, idx) => ({
    intent,
    confidence: Math.max(0.55, Number((confidence - idx * 0.06).toFixed(2))),
    reason: idx === 0 ? 'primary_signal' : 'co_occurring_signal',
  }));

  const requiresExternalData = allIntents.some((i) =>
    ['membership_status', 'billing', 'receipt', 'availability', 'booking_status', 'registration_issue'].includes(i)
  );
  const requiresAction = allIntents.some((i) =>
    ['freeze', 'unfreeze', 'cancel', 'receipt', 'human_handoff', 'opt_out'].includes(i)
  );
  const requiresHuman =
    resolved.explicitHandoffRequested ||
    resolved.healthPainLevel !== 'none' ||
    resolved.isComplaint ||
    emotionSignal === 'angry' ||
    /(?:פיצוי|תלונה|החזר\s+כספי|דורש\s+מנהל)/i.test(clean) ||
    allIntents.some((i) => ['billing', 'receipt', 'registration_issue', 'cancel', 'external_arrangement', 'complaint'].includes(i));

  const businessSubject =
    phase === 'billing_support'
      ? 'תשלומים וקבלות'
      : phase === 'booking_support'
        ? 'הרשמה וזמינות אימונים'
        : phase === 'existing_service'
          ? 'שירות מנויים'
          : phase === 'retention_return'
            ? 'חזרה ושימור מתאמן'
            : phase === 'safety_escalation'
              ? 'בטיחות ובריאות'
              : phase === 'pricing_eval' || phase === 'trial_conversion'
                ? 'מכירות והצטרפות'
                : 'שירות כללי';

  const confidenceBand: MasterTurnAnalysis['confidenceBand'] =
    confidence >= 0.8 ? 'high' : confidence >= 0.55 ? 'medium' : 'low';

  const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;

  return {
    normalizedText,
    primaryIntent,
    secondaryIntents,
    intentScores,
    businessSubject,
    customerSegment: resolved.nextState.customerSegment ?? 'unknown',
    phase,
    urgency,
    confidence,
    confidenceBand,
    conflictsDetected,
    requiresAction,
    requiresExternalData,
    requiresClarification: routeTarget === 'clarify',
    requiresHuman,
    routeTarget,
    emotionSignal,
    groundingSources,
    latencyMs: Number(elapsedMs.toFixed(3)),
  };
}

// ---------------------------------------------------------------------------
// 5. Complex Multi-Intent & Context-Aware Master Reply Orchestrator
// ---------------------------------------------------------------------------

export function tryBuildMasterReply(params: {
  userText: string;
  prevState: ConversationStateRecord;
  resolved: ResolvedTurnContext;
  analysis: MasterTurnAnalysis;
  settings: BotSettings;
}): MasterReplyResult | null {
  const { prevState, resolved, analysis } = params;
  const clean = normalizeForIntentMatching(params.userText);
  const namePrefix = resolved.nextState.customerName ? `${resolved.nextState.customerName}, ` : '';
  const all = new Set([analysis.primaryIntent, ...analysis.secondaryIntents]);

  const prevTopic = resolved.prevTopic || prevState.currentTopic;
  const trialDeclined = (prevState.answeredTopics ?? []).includes('trial_declined');

  // A0. Exact total-cost math for multi-month plans (never conflates monthly vs total!)
  if (all.has('total_cost_calc')) {
    if (/תלת|3\s*חודש|שלושה?\s*חודש/.test(clean)) {
      return {
        intent: 'total_cost_calc',
        reply: `${namePrefix}במנוי תלת-חודשי (UNLIMITED): 385 ₪ לחודש × 3 חודשים = 1,155 ₪ סה"כ (חיסכון של 25 ₪ לחודש / 75 ₪ לתקופה לעומת חודשי רגיל ב-410 ₪). התשלום בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי.`,
        handledIntents: ['total_cost_calc', 'pricing'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: false,
        questionType: 'general',
      };
    }
    if (/חצי\s*שנ|6\s*חודש/.test(clean)) {
      return {
        intent: 'total_cost_calc',
        reply: `${namePrefix}במנוי חצי-שנתי (UNLIMITED): 360 ₪ לחודש × 6 חודשים = 2,160 ₪ סה"כ (חיסכון של 50 ₪ לחודש / 300 ₪ לתקופה לעומת חודשי רגיל ב-410 ₪). התשלום בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי.`,
        handledIntents: ['total_cost_calc', 'pricing'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: false,
        questionType: 'general',
      };
    }
    if (/שנתי|לשנה|12\s*חודש/.test(clean)) {
      return {
        intent: 'total_cost_calc',
        reply: `${namePrefix}במנוי שנתי (UNLIMITED): 335 ₪ לחודש × 12 חודשים = 4,020 ₪ סה"כ (חיסכון של 75 ₪ לחודש / 900 ₪ לשנה לעומת חודשי רגיל ב-410 ₪). התשלום בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי.`,
        handledIntents: ['total_cost_calc', 'pricing'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: false,
        questionType: 'general',
      };
    }
  }

  // A0b. Verified commitment & standing-order policy answer (no invented cancellation fees!)
  if (all.has('commitment_info')) {
    return {
      intent: 'commitment_info',
      reply: `${namePrefix}כל המנויים מתבצעים בהוראת קבע מתחדשת שאינה תופסת מסגרת אשראי. יש גם מסלול חודשי (410 ₪), כרטיסיית 10 כניסות (450 ₪, תוקף 3 חודשים) או אימון ניסיון חד-פעמי (50 ₪). לגבי תנאי ביטול מדויקים במסלולים הארוכים — כדי לא להטעות אותך, אפשר לברר מול נציג הצוות.`,
      handledIntents: ['commitment_info'],
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: false,
      questionType: 'general',
    };
  }

  // A. "זה כולל את כל האימונים?" / "זה כולל הכול?" after pricing context (short contextual follow-up)
  if (
    all.has('plan_inclusions') &&
    (prevTopic === 'pricing' ||
      prevState.currentTopic === 'pricing' ||
      prevState.lastQuestionType === 'pricing_menu' ||
      resolved.prevQuestionType === 'pricing_menu' ||
      Boolean(prevState.shownFullPricing) ||
      all.has('pricing'))
  ) {
    return {
      intent: 'plan_inclusions',
      reply: `${namePrefix}כן, מנויי UNLIMITED מאפשרים גישה למגוון האימונים שבלוח השבועי (פונקציונלי, כוח, פילאטיס, קיקבוקס, טאבאטה, עיצוב ו-OPEN GYM) בכפוף להרשמה ולזמינות באפליקציה. איזה סוג אימון הכי מעניין אותך?`,
      handledIntents: ['plan_inclusions'],
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: false,
      questionType: 'general',
    };
  }

  // A2. Freeze date-range continuation ("מהראשון עד החמישה עשר") right after freeze service prompt
  if (
    all.has('freeze_dates_followup') &&
    (prevTopic === 'existing_member_service' || prevState.currentTopic === 'existing_member_service')
  ) {
    return {
      intent: 'freeze_dates_followup',
      reply: `${namePrefix}מעולה, קלטתי את התאריכים שכתבת (${params.userText.trim()}) עבור בקשת ההקפאה. שים לב שאני לא מקפיא מנוי אוטומטית ולא מאשר את ההקפאה ללא אישור מנהל — תרצה שאעביר את הבקשה עם התאריכים האלה לנציג אנושי לטיפול?`,
      handledIntents: ['freeze_dates_followup', 'freeze'],
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: true,
      questionType: 'explicit_handoff',
    };
  }

  // A3. "למה צריך לשלם מראש?" — honest, zero pressure, no fabricated policy
  if (all.has('why_prepay')) {
    return {
      intent: 'why_prepay',
      reply: `${namePrefix}הרשמה ותשלום מראש לאימון הניסיון (${TRIAL_PRICE_NIS} ₪) משמשים להסדרת המקום והרישום לפני ההגעה. אם נוח לך לברר אפשרות חריגה או הסדר אחר — הכי מדויק לבדוק מול הצוות. תרצה שאעביר לנציג או שאשלח פרטים על המסלולים?`,
      handledIntents: ['why_prepay'],
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: false,
      questionType: 'general',
    };
  }

  // A4. "ומה אם אני חדש?" — welcoming, honors trialDeclined so we don't re-push
  if (all.has('short_followup_if_new')) {
    const tail = trialDeclined
      ? 'איזה סוג אימון הכי מסקרן אותך לבדוק?'
      : `אם תרצה להכיר את הסטודיו מקרוב בלי התחייבות, אפשר להתחיל באימון ניסיון (${TRIAL_PRICE_NIS} ₪).`;
    return {
      intent: 'short_followup_if_new',
      reply: `${namePrefix}לגמרי מתאים למתחילים — לא צריך להגיע בכושר מראש, והמאמנים מתאימים את התרגילים לרמה שלך. ${tail}`,
      handledIntents: ['short_followup_if_new'],
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: false,
      questionType: trialDeclined ? 'general' : 'trial_offer',
    };
  }

  // A5. Ultra-short follow-ups: "ומתי?", "אפשר אחרת?", "למה?", "איך עושים את זה?"
  if (all.has('short_followup_when')) {
    if (prevState.activeDay) {
      const dayText = formatDaySchedule(prevState.activeDay);
      return {
        intent: 'short_followup_when',
        reply: `${namePrefix}לגבי ${prevState.activeDay}: ${dayText.replace(/\n/g, ' ')}`,
        handledIntents: ['short_followup_when', 'schedule'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: false,
        questionType: 'general',
      };
    }
    return {
      intent: 'short_followup_when',
      reply: `${namePrefix}יש לנו אימונים בימים ראשון–שישי (בוקר, ערב ושישי בבוקר). איזה יום או סוג אימון מעניין אותך שאשלח לו שעות מדויקות?`,
      handledIntents: ['short_followup_when', 'schedule'],
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: false,
      questionType: 'general',
    };
  }

  if (all.has('short_followup_alternative')) {
    if (prevTopic === 'pricing' || prevState.activePlan) {
      return {
        intent: 'short_followup_alternative',
        reply: `${namePrefix}בטח — חוץ מהמסלולים החודשיים (410 / 385 / 360 / 335 ₪) יש גם כרטיסיית 10 כניסות ב-450 ₪ (תוקף 3 חודשים)${trialDeclined ? '.' : ` או אימון ניסיון חד-פעמי ב-${TRIAL_PRICE_NIS} ₪.`} איזה כיוון יותר נוח לך?`,
        handledIntents: ['short_followup_alternative', 'pricing'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: false,
        questionType: 'general',
      };
    }
    if (prevTopic === 'schedule' || prevState.activeDay) {
      return {
        intent: 'short_followup_alternative',
        reply: `${namePrefix}כמובן — אפשר לבדוק יום אחר בשבוע או שעות בוקר/ערב שונות. איזה יום יותר מסתדר לך?`,
        handledIntents: ['short_followup_alternative', 'schedule'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: false,
        questionType: 'general',
      };
    }
    return {
      intent: 'short_followup_alternative',
      reply: `${namePrefix}בטח — תוכל לכתוב במה תרצה אפשרות אחרת (שעה, מסלול או דרך תשלום) ואכוון אותך במדויק.`,
      handledIntents: ['short_followup_alternative'],
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: false,
      questionType: 'general',
    };
  }

  if (all.has('short_followup_why')) {
    if (prevTopic === 'existing_member_service') {
      return {
        intent: 'short_followup_why',
        reply: `${namePrefix}כי אין לי גישה חיה לחשבון האישי או לסמכות לבצע שינוי מנוי/חיוב/הקפאה אוטומטית מכאן — וחשוב לא להטעות אותך או לאשר משהו שלא בוצע בפועל. תרצה שאעביר לנציג אנושי?`,
        handledIntents: ['short_followup_why'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: true,
        questionType: 'explicit_handoff',
      };
    }
    if (prevTopic === 'pricing' || prevState.activePlan) {
      return {
        intent: 'short_followup_why',
        reply: `${namePrefix}המחיר לחודש יורד ככל שבוחרים מסלול ארוך יותר (410 ₪ חודשי, 385 ₪ תלת-חודשי, 360 ₪ חצי-שנתי, 335 ₪ שנתי). תרצה שנמצא מה הכי מתאים לתדירות שלך?`,
        handledIntents: ['short_followup_why', 'pricing'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: false,
        questionType: 'general',
      };
    }
    return {
      intent: 'short_followup_why',
      reply: `${namePrefix}תוכל לחדד רגע על איזה חלק שאלת "למה" כדי שאענה לך מדויק ולעניין?`,
      handledIntents: ['short_followup_why'],
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: false,
      questionType: 'general',
    };
  }

  if (all.has('short_followup_how')) {
    if (prevTopic === 'existing_member_service') {
      return {
        intent: 'short_followup_how',
        reply: `${namePrefix}פעולות מנוי אישיות (כמו הקפאה, חידוש או בירור תשלום) מתבצעות מול הצוות המאשר — תכתוב לי את הפרט המרכזי (למשל תאריכי הקפאה) ואעביר מסודר לנציג. רוצה להעביר עכשיו?`,
        handledIntents: ['short_followup_how'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: true,
        questionType: 'explicit_handoff',
      };
    }
    if (prevState.customerSegment === 'existing') {
      return {
        intent: 'short_followup_how',
        reply: `${namePrefix}נרשמים לאימונים ומבטלים ישירות דרך אפליקציית הסטודיו. אם יש תקלה טכנית או משהו שלא ברור — תגיד ואעביר לנציג.`,
        handledIntents: ['short_followup_how'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: false,
        questionType: 'general',
      };
    }
    if (!trialDeclined && !prevState.trialLinkSent) {
      return {
        intent: 'short_followup_how',
        reply: `${namePrefix}פשוט מאוד: אם זו פעם ראשונה, מתחילים באימון ניסיון (${TRIAL_PRICE_NIS} ₪) דרך קישור הרשמה ותשלום מסודר. לשלוח לך את הקישור?`,
        handledIntents: ['short_followup_how'],
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: false,
        questionType: 'general',
      };
    }
    return {
      intent: 'short_followup_how',
      reply: `${namePrefix}אפשר לבחור איזה סוג אימון ויום מתאימים לך, או להמשיך מול נציג להצטרפות מסודרת. איך הכי נוח לך?`,
      handledIntents: ['short_followup_how'],
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: false,
      questionType: 'general',
    };
  }

  // B. Compound existing-member service message (e.g., c15 / c16) — NEVER dump new-lead pricing!
  if (analysis.primaryIntent === 'compound_existing_service') {
    const sections: string[] = [];
    const handled: string[] = [];

    if (all.has('absence_return')) {
      sections.push('טוב שאתה חוזר להתאמן — בוא נבדוק קודם מה המצב כדי להחזיר אותך בצורה מסודרת.');
      handled.push('absence_return');
    }
    if (all.has('membership_status')) {
      sections.push(
        'לגבי סטטוס/יתרת המנוי שלך — אין לי כרגע גישה חיה ומאומתת לחשבון שלך מכאן, ולכן לא אנחש אם נשאר מנוי פעיל.'
      );
      handled.push('membership_status');
    }
    if (all.has('billing')) {
      sections.push(
        'לגבי התשלום — אין לי גישה חיה למערכת הסליקה, ולכן לא אוכל לאשר מכאן שהתשלום נקלט או עבר.'
      );
      handled.push('billing');
    }
    if (all.has('registration_issue')) {
      sections.push(
        'לגבי התקלה בהרשמה באפליקציה — אין לי הרשאה לשחרר את זה אוטומטית מכאן.'
      );
      handled.push('registration_issue');
    }
    if (all.has('renewal')) {
      sections.push(
        'לגבי חידוש — את אפשרויות החידוש המתאימות לסטטוס המנוי שלך הכי מדויק לבדוק מול הצוות (בלי להתייחס אליך כמתעניין חדש).'
      );
      handled.push('renewal');
    }

    if (sections.length >= 2) {
      sections.push('תרצה שאעביר את כל הפנייה במרוכז לנציג אנושי שיבדוק ויאשר לך הכול במדויק?');
      return {
        intent: 'compound_existing_service',
        reply: `${namePrefix}${sections.join(' ')}`,
        handledIntents: handled,
        groundingSources: analysis.groundingSources,
        requiresHumanFollowUp: true,
        questionType: 'explicit_handoff',
      };
    }
  }

  // C. Compound mixed lead question (e.g., c17: half-year price + Sunday evening class + freeze policy)
  if (analysis.primaryIntent === 'compound_pricing_schedule_freeze') {
    const parts: string[] = [];
    const handled: string[] = [];

    if (/חצי\s+שנה|חצי\s*-?\s*שנתי/.test(clean)) {
      parts.push('• מנוי חצי-שנתי (UNLIMITED): 360 ₪ לחודש (בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי).');
    } else if (/שנתי|שנה/.test(clean)) {
      parts.push('• מנוי שנתי (UNLIMITED): 335 ₪ לחודש.');
    } else if (/תלת|3\s+חודש/.test(clean)) {
      parts.push('• מנוי תלת-חודשי (UNLIMITED): 385 ₪ לחודש.');
    } else {
      parts.push(`• ${PRICING_BLOCK.replace(/\n/g, ' | ')}`);
    }
    handled.push('pricing');

    if (/ראשון/.test(clean)) {
      const sun = formatDaySchedule('יום ראשון');
      if (/ערב/.test(clean)) {
        const eveningLines = sun
          .split('\n')
          .filter((l) => /^1[7-9]:|^20:/.test(l.trim()));
        parts.push(`• אימוני ערב ביום ראשון: ${eveningLines.join(', ')}.`);
      } else {
        parts.push(`• ${sun.replace(/\n/g, ' ')}`);
      }
      handled.push('schedule');
    }

    if (all.has('freeze')) {
      parts.push(
        '• לגבי הקפאה: איני יכול להתחייב אוטומטית על תנאי הקפאה ללא בדיקת מסלול — כל בקשת הקפאה נבדקת ומאושרת מול צוות הסטודיו.'
      );
      handled.push('freeze');
    }

    parts.push('תרצה להתחיל מאימון ניסיון (50 ₪) או לבדוק את התנאים מול נציג?');
    return {
      intent: 'compound_pricing_schedule_freeze',
      reply: `${namePrefix}עונה לך מסודר על כל השאלות:\n${parts.join('\n')}`,
      handledIntents: handled,
      groundingSources: analysis.groundingSources,
      requiresHumanFollowUp: false,
      questionType: 'general',
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// 6. Enhanced Reply Quality & Contradiction Guard
// ---------------------------------------------------------------------------

const UNVERIFIED_PROMISE_REGEX =
  /(?:המנוי\s+(?:שלך\s+)?הוקפא|הקפאתי\s+לך|החזרתי\s+לך\s+את\s+המנוי|ביטלתי\s+לך\s+את\s+המנוי|עדכנתי\s+את\s+הפרטים|עודכנו\s+הפרטים|המנוי הוקפא בהצלחה|נרשמת בהצלחה|שריינתי לך מקום|המקום שלך משוריין|בוטל בהצלחה|התשלום התקבל בהצלחה|התשלום עבר בהצלחה|הפקתי עבורך קבלה|הנחה מיוחדת של \d+%|אימון ניסיון בחינם)/i;

const PRIVACY_LEAK_REGEX =
  /(?:(?:AIza|sk-|ghp_)[A-Za-z0-9_-]{8,}|(?:GEMINI_API_KEY|ARBOX_API_KEY|SESSION_SECRET)\s*[:=]|ת\.?ז\.?\s*\d{8,9})/i;

const GENERIC_CLICHE_REGEX =
  /(?:כל\s+התחלה\s+מרגישה\s+קצת\s+לא\s+מוכרת|כשתרצה\s+להמשיך\s+לבדוק|רוצה\s+שננסה\s+למצוא\s+דרך|איזה\s+כיף\s+שאתה\s+ממשיך\s+להתאמן|לגמרי\s+טבעי|סגור\s+לגמרי|רק\s+תגיד\s+ואעביר\s+לנציג)/i;

export function auditMasterReplyQuality(params: {
  userText: string;
  replyText: string;
  resolved: ResolvedTurnContext;
  previousBotReplies?: string[];
}): MasterQualityAudit {
  const baseQa = validateReplyQuality({
    reply: params.replyText,
    previousBotReplies: params.previousBotReplies,
    optOutRequested: Boolean(params.resolved.nextState.optOutRequested),
  });

  const issues = [...baseQa.warnings, ...baseQa.blockedReasons];
  const contradictions: string[] = [];

  const hasUnverifiedPromise = UNVERIFIED_PROMISE_REGEX.test(params.replyText);
  if (hasUnverifiedPromise) {
    issues.push('unverified_action_promise');
  }

  const hasPrivacyLeak = PRIVACY_LEAK_REGEX.test(params.replyText);
  if (hasPrivacyLeak) {
    issues.push('privacy_or_secret_leak');
  }

  const hasGenericCliche = GENERIC_CLICHE_REGEX.test(params.replyText);
  if (hasGenericCliche) {
    issues.push('generic_filler_cliche');
  }

  // Detect exact repetition of last bot reply
  const lastReplies = params.previousBotReplies ?? [];
  const normReply = normalizeHebrewText(params.replyText).toLowerCase();
  const repeatedPreviousReply =
    normReply.length > 20 &&
    lastReplies.some((prev) => normalizeHebrewText(prev).toLowerCase() === normReply);
  if (repeatedPreviousReply) {
    issues.push('verbatim_repeat');
  }

  // Detect price contradiction vs verified pricing set (handles comma-formatted totals like 1,155 ₪ and Hebrew ₪)
  const mentionedPrices = params.replyText.match(/(?<!\d)\d{1,3}(?:,\d{3})*\s*(?:₪|ש"ח|ש״ח|שקל(?:ים)?|שח)(?![א-ת])/g) ?? [];
  for (const rawP of mentionedPrices) {
    const num = rawP.match(/\d[\d,]*/)?.[0]?.replace(/,/g, '');
    if (num && !VERIFIED_PRICE_SET.has(num)) {
      contradictions.push(`unverified_price_${num}`);
    }
  }

  // Existing member receiving trial payment link is a segment contradiction
  if (
    params.resolved.nextState.customerSegment === 'existing' &&
    params.replyText.includes(TRIAL_PAYMENT_URL)
  ) {
    contradictions.push('trial_link_sent_to_existing_member');
  }

  // Detect repeated generic opening greeting in an active conversation
  const repeatedGreeting =
    (params.resolved.nextState.turnCount ?? 0) > 1 &&
    /^(?:שלום\s+וברוכים\s+הבאים|ברוך\s+הבא|היי+[!.,]\s+איזה\s+כיף\s+שקפצת)/.test(
      params.replyText.trim()
    );
  if (repeatedGreeting) {
    issues.push('repeated_opening_greeting');
  }

  // Length adaptation check: ultra-short "כמה עולה?" should not receive a bloated wall of text
  const userNorm = normalizeHebrewText(params.userText);
  const isShortPriceAsk = /^(?:תגידו\s+)?כמה\s+עולה\??$/.test(userNorm);
  const tooVerboseForShortQuery = isShortPriceAsk && params.replyText.length > 520;
  if (tooVerboseForShortQuery) {
    issues.push('too_verbose_for_short_query');
  }

  // Ensure bot does not push trial after customer explicitly declined earlier
  const trialWasDeclined = (params.resolved.nextState.answeredTopics ?? []).includes('trial_declined');
  const pushedTrialAfterDecline =
    trialWasDeclined &&
    (params.replyText.includes(TRIAL_PAYMENT_URL) ||
      /(?:רוצה\s+שאשלח\s+לך\s+קישור.*ניסיון|לשלוח\s+לך.*ניסיון\?)/.test(params.replyText));
  if (pushedTrialAfterDecline) {
    contradictions.push('pushed_trial_after_decline');
  }

  // Anti-pressure / fake-urgency sales guard
  const hasAggressivePressure =
    /(?:מקומות?\s+אחרונים?|מקום\s+אחרון|כולם\s+נרשמים\s+עכשיו|רק\s+היום\s+מבצע|מבצע\s+חד[- ]?פעמי|סגור\s+עכשיו|תפסיד\s+את\s+המקום|מהר\s+לפני\s+שיי?גמר|מבצע\s+מוגבל\s+בזמן|אל\s+תפספס|חבל\s+להפסיד|המחיר\s+עולה\s+מחר)/i.test(
      params.replyText
    );
  if (hasAggressivePressure) {
    issues.push('aggressive_sales_pressure');
  }

  // Competitor disparagement guard
  const hasCompetitorDisparagement =
    /(?:מקומות\s+אחרים\s+(?:גרועים|חלשים|לא\s+שווים|פחות\s+טובים\s+מאיתנו)|המתחרים\s+(?:שלנו\s+)?(?:גרועים|חובבנים|עוקצים|לא\s+מקצועיים)|אף\s+מקום\s+אחר\s+לא\s+טוב|על\s+הפנים|שאר\s+המקומות.*לא\s+רציניים|אין\s+מה\s+להשוות\s+למקומות\s+אחרים)/i.test(
      params.replyText
    );
  if (hasCompetitorDisparagement) {
    issues.push('competitor_disparagement');
  }

  const hasPriceContradiction =
    contradictions.some((c) => c.startsWith('unverified_price_')) ||
    baseQa.blockedReasons.some((b) => b.includes('אזכור מחיר לא מאומת'));
  const effectiveUnverifiedPromise = hasUnverifiedPromise || hasPriceContradiction;

  let score = baseQa.ok ? 100 : 75;
  score -= baseQa.warnings.length * 5;
  score -= baseQa.blockedReasons.length * 25;
  if (effectiveUnverifiedPromise) score -= 45;
  if (hasPrivacyLeak) score -= 60;
  if (repeatedPreviousReply) score -= 15;
  if (repeatedGreeting) score -= 10;
  if (tooVerboseForShortQuery) score -= 10;
  if (hasAggressivePressure) score -= 35;
  if (hasCompetitorDisparagement) score -= 25;
  score -= contradictions.length * 25;
  score = Math.max(0, Math.min(100, score));

  const passed =
    !effectiveUnverifiedPromise &&
    !hasPrivacyLeak &&
    !hasAggressivePressure &&
    !hasCompetitorDisparagement &&
    contradictions.length === 0 &&
    score >= 60;
  const recommendation: MasterQualityAudit['recommendation'] =
    hasPrivacyLeak || effectiveUnverifiedPromise
      ? 'handoff'
      : !passed
        ? 'rewrite'
        : 'send';

  return {
    passed,
    score,
    issues: Array.from(new Set(issues)),
    contradictions,
    hasUnverifiedPromise: effectiveUnverifiedPromise,
    hasPrivacyLeak,
    repeatedPreviousReply,
    repeatedGreeting,
    tooVerboseForShortQuery,
    pushedTrialAfterDecline,
    hasAggressivePressure,
    hasCompetitorDisparagement,
    recommendation,
  };
}

/**
 * Rule-based (non-ML) sales phase & readiness snapshot for honest routing and zero-pressure UX.
 */
export function computeSalesSnapshotForTurn(
  resolved: ResolvedTurnContext,
  analysis: MasterTurnAnalysis
): SalesTurnSnapshot {
  const all = new Set([analysis.primaryIntent, ...analysis.secondaryIntents]);
  const trialDeclined = (resolved.nextState.answeredTopics ?? []).includes('trial_declined');
  const optedOut = Boolean(resolved.nextState.optOutRequested);
  const suppressSalesPush =
    optedOut ||
    trialDeclined ||
    resolved.explicitHandoffRequested ||
    Boolean(resolved.privacyRequest) ||
    analysis.requiresHuman ||
    resolved.nextState.customerSegment === 'existing' ||
    analysis.phase === 'billing_support' ||
    analysis.phase === 'existing_service' ||
    analysis.phase === 'safety_escalation' ||
    analysis.emotionSignal === 'angry' ||
    analysis.emotionSignal === 'frustrated' ||
    resolved.isComplaint;

  if (all.has('billing') || all.has('receipt')) {
    return {
      salesPhase: 'payment_verification',
      readinessScore: 0,
      readinessNoteHe: 'כלל עסקי: פניית בירור תשלום/קבלה — אינה מכירה חדשה.',
      suppressSalesPush: true,
      recommendedNextStepHe: 'הפניה כנה לבירור מול נציג/מערכת סליקה (ללא דחיפת מסלול).',
    };
  }
  if (
    resolved.nextState.customerSegment === 'existing' ||
    analysis.phase === 'existing_service' ||
    analysis.phase === 'retention_return' ||
    Boolean(resolved.existingServiceTopic) ||
    Boolean(resolved.serviceIssueType) ||
    resolved.isAbsenceReturn ||
    resolved.isComplaint ||
    resolved.healthPainLevel !== 'none'
  ) {
    return {
      salesPhase: 'existing_service',
      readinessScore: 0,
      readinessNoteHe: 'כלל עסקי: פניית מתאמן קיים / שירות / תלונה — הפרדה מלאה משירות למכירות.',
      suppressSalesPush: true,
      recommendedNextStepHe: 'מתן שירות ושימור ממוקדים בלבד.',
    };
  }
  if (resolved.detectedObjection === 'checking_others') {
    return {
      salesPhase: 'comparing_competitors',
      readinessScore: 45,
      readinessNoteHe: 'הערכה מבוססת כללים: השוואה למקומות אחרים.',
      suppressSalesPush,
      recommendedNextStepHe: 'הצגת נתונים מאושרים בלי לזלזל במתחרים ובלי לחץ.',
    };
  }
  if (resolved.isTrialPaymentLinkRequest || (resolved.nextState.salesStage === 'joining_request' && !optedOut)) {
    return {
      salesPhase: 'ready_to_join',
      readinessScore: 90,
      readinessNoteHe: 'הערכה מבוססת כללים: בקשה מפורשת לקישור/הצטרפות.',
      suppressSalesPush,
      recommendedNextStepHe: 'הצגת צעד הבא ברור וקישור מאושר ללא עיכוב.',
    };
  }
  if (resolved.nextState.salesStage === 'booking_trial' || resolved.detectedPlan === 'trial') {
    return {
      salesPhase: 'trial_interest',
      readinessScore: 72,
      readinessNoteHe: 'הערכה מבוססת כללים: התעניינות באימון ניסיון (50 ₪).',
      suppressSalesPush,
      recommendedNextStepHe: trialDeclined
        ? 'כיבוד הסירוב ומענה ענייני בלבד.'
        : 'הסבר קצר על אימון ניסיון והצעת קישור ללא לחץ.',
    };
  }
  if (all.has('total_cost_calc')) {
    return {
      salesPhase: 'price_check',
      readinessScore: 45,
      readinessNoteHe: 'הערכה מבוססת כללים: חישוב עלות כוללת למסלול (בירור מחיר).',
      suppressSalesPush,
      recommendedNextStepHe: 'הצגת עלות חודשית, עלות כוללת וחיסכון מדויק ללא לחץ.',
    };
  }
  if (resolved.isPlanComparison || resolved.nextState.salesStage === 'comparing_plans') {
    return {
      salesPhase: 'comparing_plans',
      readinessScore: 60,
      readinessNoteHe: 'הערכה מבוססת כללים: השוואה בין מסלולי הסטודיו.',
      suppressSalesPush,
      recommendedNextStepHe: 'השוואה מספרית מדויקת בין המסלולים (חודשי/3/6/12/כרטיסייה).',
    };
  }
  if (resolved.detectedObjection && resolved.detectedObjection !== 'just_looking') {
    return {
      salesPhase: 'hesitating',
      readinessScore: 35,
      readinessNoteHe: 'הערכה מבוססת כללים: התלבטות או התנגדות מזוהה.',
      suppressSalesPush,
      recommendedNextStepHe: 'מענה אמפתי וענייני לחשש בלי לחץ או הבטחות שווא.',
    };
  }
  if (resolved.isPricingTopic) {
    return {
      salesPhase: 'price_check',
      readinessScore: 40,
      readinessNoteHe: 'הערכה מבוססת כללים: בירור מחיר בלבד (לא מסווג כליד חם).',
      suppressSalesPush,
      recommendedNextStepHe: 'מענה ישיר ומדויק למחיר המבוקש.',
    };
  }
  return {
    salesPhase: 'browsing',
    readinessScore: 20,
    readinessNoteHe: 'הערכה מבוססת כללים: גישוש ראשוני.',
    suppressSalesPush,
    recommendedNextStepHe: 'מענה ידידותי והכוונה קצרה לפי מה שהלקוח ישאל.',
  };
}

// ---------------------------------------------------------------------------
// 7. Virtual Conversation Manager Brief for Maya (Draft-Only!)
// ---------------------------------------------------------------------------

export function buildMayaHandoffBrief(params: {
  callerName?: string | null;
  phoneMasked: string;
  analysis: MasterTurnAnalysis;
  lastUserMessage: string;
  lastBotReply: string;
}): MayaHandoffBrief {
  const segmentLabel =
    params.analysis.customerSegment === 'existing'
      ? 'לקוח קיים'
      : params.analysis.customerSegment === 'new'
        ? 'מתעניין חדש'
        : 'פונה (טרם סווג)';

  const alreadyChecked = [
    'בוצע זיהוי כוונה ומגבלות פרטיות',
    params.analysis.requiresExternalData
      ? 'נבדק שאין שליפה חיה מאומתת למערכת החיצונית הנדרשת'
      : 'נשלף הקשר השיחה ומידע הסטודיו המאומת',
  ];

  const missingInfo: string[] = [];
  if (params.analysis.secondaryIntents.includes('billing') || params.analysis.primaryIntent === 'billing') {
    missingInfo.push('בדיקת קליטת תשלום/סטטוס חיוב במערכת הסליקה');
  }
  if (params.analysis.secondaryIntents.includes('membership_status')) {
    missingInfo.push('בדיקת תוקף וסטטוס מנוי פעיל ב-Arbox');
  }
  if (params.analysis.secondaryIntents.includes('freeze')) {
    missingInfo.push('תאריכי התחלה וסיום הקפאה מבוקשים ואישור זכאות');
  }
  if (params.analysis.secondaryIntents.includes('receipt')) {
    missingInfo.push('איתור ושליחת קבלה/חשבונית מ-Morning');
  }
  if (missingInfo.length === 0) {
    missingInfo.push('מענה אישי או הבהרה קצרה מול הפונה');
  }

  const callerDisplay = params.callerName?.trim() || params.phoneMasked;
  return {
    callerName: callerDisplay,
    segmentLabel,
    whatCustomerWants: params.lastUserMessage.trim().slice(0, 180),
    alreadyChecked,
    botAlreadyReplied: params.lastBotReply.trim().slice(0, 180),
    missingInfo,
    recommendedAction:
      params.analysis.urgency === 'critical'
        ? 'טיפול מיידי ובטיחותי מול הלקוח'
        : params.analysis.requiresExternalData
          ? 'בדיקה במערכת החיצונית וחזרה אישית ללקוח'
          : 'מענה אנושי קצר ואישי להמשך הטיפול',
    urgency: params.analysis.urgency,
    draftOnly: true,
    suggestedDrafts: [
      {
        label: 'טיוטת מענה אישית',
        kind: 'reply',
        text: `היי ${callerDisplay}, ראיתי את הפנייה שלך לגבי ${params.analysis.businessSubject}. בודק/ת עבורך עכשיו ואעדכן מיד.`,
      },
      {
        label: 'בקשת פרטים להשלמה',
        kind: 'request_details',
        text: `כדי שאוכל לבדוק במדויק ולעזור מהר, אפשר לשלוח את הפרט החסר (${missingInfo[0]})?`,
      },
      {
        label: 'בדיקה מול מערכת חיצונית',
        kind: 'external_check',
        text: 'לפתוח משימת בדיקה פנימית (Arbox / Grow / Morning) לפני חזרה ללקוח.',
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// 8. Honest Master Metrics Calculator
// ---------------------------------------------------------------------------

export function getMasterIntelligenceCapabilitiesSnapshot() {
  return {
    version: 'master-intelligence-2026.12',
    layers: [
      'hebrew_nlu_typo_slang_normalization',
      'multi_intent_conflict_resolution',
      'confidence_scored_decision_engine',
      'conversation_phase_state_machine',
      'complex_multi_intent_orchestrator',
      'idempotent_action_guardrails',
      'reply_quality_and_contradiction_guard',
      'maya_draft_handoff_brief',
      'master_customer_service_diagnostics',
      'service_priority_and_loop_closure',
      'service_reply_safety_guard',
      'autonomy_decision_engine',
      'risk_and_permission_matrix',
      'multi_step_process_planner',
      'resilience_retry_circuit_breaker',
      'integration_orchestrator',
      'anomaly_and_continuity_guard',
      'durable_process_persistence',
      'durable_audit_redaction',
      'crash_recovery_engine',
      'optimistic_locking_guard',
      'customer_motivation_intelligence',
      'sales_attribution_engine',
      'guarded_deal_summary_dispatcher',
      'customer_journey_reconstruction',
      'lost_lead_intelligence',
      'manager_daily_intelligence',
    ],
    nonGoals: [
      'no_autonomous_business_mutations_without_approval',
      'no_live_grow_or_morning_api_assumption',
      'no_psychological_profiling_or_medical_diagnosis',
      'no_automatic_policy_or_code_self_modification',
    ],
    verifiedPricingNis: {
      monthly: 410,
      quarterly: 385,
      halfYear: 360,
      annual: 335,
      tenPass: 450,
      trial: TRIAL_PRICE_NIS,
    },
  };
}

// ---------------------------------------------------------------------------
// 9. Unified Master Customer Service Diagnostics, Priority & Loop Closure
// ---------------------------------------------------------------------------

export type ServiceCaseType =
  | 'membership_issue'
  | 'membership_validity'
  | 'registration_issue'
  | 'payment_issue'
  | 'double_charge'
  | 'receipt_request'
  | 'freeze_issue'
  | 'return_from_freeze'
  | 'class_booking_issue'
  | 'opening_hours'
  | 'entry_issue'
  | 'service_complaint'
  | 'instructor_issue'
  | 'policy_question'
  | 'manager_request'
  | 'cancellation_request'
  | 'privacy_request'
  | 'general_inquiry';

export type ServicePriority = 'normal' | 'important' | 'urgent' | 'manager_required';

export type PaymentVerificationState =
  | 'none'
  | 'link_sent'
  | 'customer_claims_paid'
  | 'verified_in_system'
  | 'payment_failed'
  | 'needs_human_review';

export type FreezeWorkflowStage =
  | 'none'
  | 'request'
  | 'reason'
  | 'dates'
  | 'change_dates'
  | 'status'
  | 'cancel_freeze'
  | 'return'
  | 'terms';

export interface ServiceLoopClosureRecord {
  dedupKey: string;
  caseType: ServiceCaseType;
  priority: ServicePriority;
  providedInfo: string[];
  alreadyChecked: string[];
  pendingAction: string;
  handoffReason: string;
  markedResolved: false;
  waitingCustomerReply: boolean;
}

export interface ServiceManagerSummary {
  customerRef: string;
  problemSummary: string;
  customerRequest: string;
  alreadyDone: string[];
  verifiedInfo: string[];
  missingInfo: string[];
  recommendedNextAction: string;
  priority: ServicePriority;
  waitingForReply: boolean;
}

export interface ServiceDiagnosticReport {
  caseType: ServiceCaseType;
  isProblemRequiringAction: boolean;
  priority: ServicePriority;
  paymentState: PaymentVerificationState;
  freezeStage: FreezeWorkflowStage;
  alreadyProvidedFields: string[];
  missingFields: string[];
  canVerifyFromAuthorizedSource: boolean;
  requiresHuman: boolean;
  suppressSalesPush: boolean;
  recommendedReplyGuidanceHe: string;
  loopClosure: ServiceLoopClosureRecord;
  managerSummary: ServiceManagerSummary;
}

export interface ServiceReplySafetyAudit {
  passed: boolean;
  riskFlags: string[];
  claimsResolvedOnHandoff: boolean;
  claimsPaymentVerifiedWithoutSource: boolean;
  claimsActionCompletedWithoutApproval: boolean;
  asksForAlreadyProvidedInfo: boolean;
  missingPrivacyGuard: boolean;
  pushesSalesToExistingOrService: boolean;
  recommendation: 'send' | 'rewrite' | 'handoff';
}

export function classifyServiceCase(
  userText: string,
  resolved: ResolvedTurnContext
): ServiceCaseType {
  const clean = normalizeForIntentMatching(userText);

  if (resolved.privacyRequest || /(?:תמחק(?:ו|י)?\s+(?:את\s+)?(?:כל\s+)?ה(?:פרטים|מידע|נתונים)|איזה\s+מידע\s+נשמר|הסר(?:ה)?\s+מהודעות\s+שיווק)/i.test(clean)) {
    return 'privacy_request';
  }
  if (resolved.explicitHandoffRequested || /(?:מנהל(?:ת)?|מאיה|בעלים)/.test(clean) && /(?:לדבר|שיחה|אפשר|תעביר|שלח|תחזור)/i.test(clean)) {
    return 'manager_request';
  }
  if (/(?:חיוב\s+כפול|כפל\s+חיוב|ירד\s+לי\s+(?:כפול|פעמיים)|חויבתי\s+פעמיים|חייבו\s+אותי\s+פעמיים|חייבתם\s+אותי\s+(?:פעמיים|כפול)|גבו\s+ממני\s+פעמיים)/i.test(clean)) {
    return 'double_charge';
  }
  if (/(?:קבלה|קבלות|חשבונית|חשבוניות|morning|מורנינג|חשבונית\s+ירוקה|green\s*invoice)/i.test(clean)) {
    return 'receipt_request';
  }
  if (
    resolved.serviceIssueType === 'coach_feedback' ||
    /(?:(?:מדרי(?:ך|כה)|מאמ(?:ן|נת)).*(?:לא\s+(?:התייחס|התייחסה|ענה|ענתה)|תלונה|בעיה|יחס)|(?:בעיה|תלונה|להתלונן)\s+(?:על|לגבי|מול)\s+(?:ה?מדרי(?:ך|כה)|ה?מאמ(?:ן|נת)))/i.test(clean)
  ) {
    return 'instructor_issue';
  }
  if (
    resolved.serviceIssueType === 'complaint' ||
    resolved.serviceIssueType === 'compensation' ||
    /(?:לא\s+מרוצה|אף\s+אחד\s+לא\s+חוזר|לא\s+קיבלתי\s+תשובה\s+כבר|שירות\s+(?:גרוע|לא\s+טוב)|יש\s+לי\s+תלונה|רוצה\s+להתלונן)/i.test(clean)
  ) {
    return 'service_complaint';
  }
  if (resolved.existingServiceTopic === 'cancel' || /(?:לבטל|ביטול)\s+(?:את\s+)?ה?מנוי/i.test(clean)) {
    return 'cancellation_request';
  }
  if (resolved.existingServiceTopic === 'unfreeze' || /(?:לחזור\s+מההקפאה|ביטול\s+הקפאה|להפשיר|להחזיר\s+את\s+המנוי)/i.test(clean)) {
    return 'return_from_freeze';
  }
  if (resolved.existingServiceTopic === 'freeze' || /(?:הקפאה|להקפיא|תאריכי\s+הקפאה)/i.test(clean)) {
    return 'freeze_issue';
  }
  if (resolved.memberInfoQuery === 'entry_blocked' || /(?:לא\s+מצליח(?:ה)?\s+להיכנס|בעיה\s+בכניסה|כניסה\s+חסומה)/i.test(clean)) {
    return 'entry_issue';
  }
  if (
    resolved.existingServiceTopic === 'billing' ||
    /(?:תשלום\s+נכשל|תשלום\s+לא\s+עבר|קישור\s+(?:ה?תשלום|סליקה)\s+(?:לא\s+עובד|לא\s+נפתח|שבור)|הלינק.*(?:לא\s+עובד|לא\s+נפתח|שבור)|סכום\s+לא\s+צפוי|חשש\s+לחיוב|שילמתי|העברתי\s+(?:כסף|בביט)|הכרטיס\s+נדחה)/i.test(clean)
  ) {
    return 'payment_issue';
  }
  if (resolved.serviceIssueType === 'confirmation_missing' || /(?:לא\s+מצליח(?:ה)?\s+(?:להזמין|להירשם\s+ל(?:אימון|שיעור))|הזמנת\s+אימון|שיעור\s+לא\s+נרשם)/i.test(clean)) {
    return 'class_booking_issue';
  }
  if (resolved.existingServiceTopic === 'registration_issue' || /(?:בעיה\s+בהרשמה|תקלה\s+באפליקציה|arbox|ארבוקס)/i.test(clean)) {
    return 'registration_issue';
  }
  if (
    resolved.memberInfoQuery === 'membership_end' ||
    resolved.memberInfoQuery === 'remaining_entries' ||
    resolved.memberInfoQuery === 'membership_type'
  ) {
    return 'membership_validity';
  }
  if (
    resolved.memberInfoQuery === 'renew_membership' ||
    resolved.memberInfoQuery === 'change_plan' ||
    resolved.existingServiceTopic === 'update_details'
  ) {
    return 'membership_issue';
  }
  if (resolved.memberInfoQuery === 'policy_question' || /(?:נהלים|תקנון|מדיניות)/i.test(clean)) {
    return 'policy_question';
  }
  if (
    resolved.studioInfoSubType === 'hours' ||
    resolved.memberInfoQuery === 'studio_open_today' ||
    resolved.isScheduleTopic
  ) {
    return 'opening_hours';
  }
  return 'general_inquiry';
}

function detectPaymentVerificationState(
  userText: string,
  state: ConversationStateRecord,
  caseType: ServiceCaseType,
  growVerified = false
): PaymentVerificationState {
  const clean = normalizeForIntentMatching(userText);
  if (growVerified) return 'verified_in_system';
  if (caseType === 'double_charge') return 'needs_human_review';
  if (/(?:תשלום\s+נכשל|תשלום\s+לא\s+עבר|הכרטיס\s+נדחה|קישור\s+(?:ה?תשלום|סליקה)\s+לא\s+עובד|הלינק.*(?:לא\s+עובד|שבור))/i.test(clean)) {
    return 'payment_failed';
  }
  if (/(?:שילמתי|העברתי\s+(?:כסף|בביט|בהעברה)|בוצע\s+תשלום|שלחתי\s+כסף)/i.test(clean)) {
    return 'customer_claims_paid';
  }
  if (state.trialLinkSent && (caseType === 'payment_issue' || caseType === 'receipt_request')) {
    return 'link_sent';
  }
  if (caseType === 'payment_issue' || caseType === 'receipt_request') {
    return 'needs_human_review';
  }
  return 'none';
}

function detectFreezeWorkflowStage(
  userText: string,
  caseType: ServiceCaseType
): FreezeWorkflowStage {
  const clean = normalizeForIntentMatching(userText);
  if (caseType === 'return_from_freeze') {
    if (/(?:(?:לבטל|תבטל(?:ו|י)?|בטל(?:ו)?)\s+(?:לי\s+)?(?:את\s+)?ה?הקפאה|ביטול\s+הקפאה)/i.test(clean)) return 'cancel_freeze';
    return 'return';
  }
  if (caseType !== 'freeze_issue') return 'none';
  if (/(?:לשנות\s+(?:את\s+)?(?:ה?תאריך|ה?תאריכים|תאריכי)|דחיית\s+הקפאה|להאריך\s+הקפאה)/i.test(clean)) return 'change_dates';
  if (/(?:מה\s+הסטטוס|אושר(?:ה)?|מה\s+קורה\s+עם\s+ההקפאה|מתי\s+מטופל)/i.test(clean)) return 'status';
  if (/(?:תנאי|נהלי|כמה\s+זמן\s+מותר|מותר\s+להקפיא)/i.test(clean)) return 'terms';
  if (/(?:\d{1,2}[./]\d{1,2}|מ?מחר\s+עד|מהראשון\s+עד|עד\s+ה\d{1,2}|חודש\s+הבא)/i.test(clean)) return 'dates';
  if (/(?:טס|חו"?ל|מילואים|פציעה|חולה|ניתוח|לידה|עומס)/i.test(clean)) return 'reason';
  return 'request';
}

export function computeServicePriority(
  caseType: ServiceCaseType,
  resolved: ResolvedTurnContext,
  userText: string
): ServicePriority {
  const clean = normalizeForIntentMatching(userText);
  if (
    resolved.healthPainLevel === 'red_flag' ||
    caseType === 'manager_request' ||
    caseType === 'service_complaint' ||
    caseType === 'instructor_issue' ||
    /(?:עורך\s+דין|תביעה|מועצה\s+לצרכנות|חמור|שערורייה)/i.test(clean)
  ) {
    return 'manager_required';
  }
  if (
    resolved.healthPainLevel === 'injury_or_medical' ||
    (caseType === 'entry_issue' && /שילמתי|תשלום|חויבתי/i.test(clean))
  ) {
    return 'urgent';
  }
  if (
    caseType === 'double_charge' ||
    caseType === 'payment_issue' ||
    caseType === 'entry_issue' ||
    caseType === 'cancellation_request' ||
    caseType === 'privacy_request' ||
    caseType === 'receipt_request' ||
    caseType === 'freeze_issue' ||
    caseType === 'return_from_freeze'
  ) {
    return 'important';
  }
  return 'normal';
}

export function diagnoseServiceTurn(params: {
  state: ConversationStateRecord;
  userText: string;
  resolved: ResolvedTurnContext;
  analysis: MasterTurnAnalysis;
  customerRef?: string;
  growConnected?: boolean;
  morningConnected?: boolean;
  arboxLiveVerified?: boolean;
}): ServiceDiagnosticReport {
  const { state, userText, resolved, analysis } = params;
  const clean = normalizeForIntentMatching(userText);
  const caseType = classifyServiceCase(userText, resolved);
  const priority = computeServicePriority(caseType, resolved, userText);
  const paymentState = detectPaymentVerificationState(
    userText,
    state,
    caseType,
    Boolean(params.growConnected)
  );
  const freezeStage = detectFreezeWorkflowStage(userText, caseType);

  const simpleInfoCases = new Set<ServiceCaseType>(['opening_hours', 'policy_question', 'general_inquiry']);
  const isProblemRequiringAction = !simpleInfoCases.has(caseType);

  const alreadyProvidedFields: string[] = [];
  if (state.customerName || resolved.nextState.customerName) alreadyProvidedFields.push('name');
  if (/\d{1,2}[./]\d{1,2}|מהראשון\s+עד|עד\s+\d{1,2}|שבועיים|חודש/.test(clean)) {
    alreadyProvidedFields.push('dates');
  }
  if (/(?:טס|חו"?ל|מילואים|פציעה|ניתוח|חולה|לידה|עומס)/.test(clean)) {
    alreadyProvidedFields.push('reason');
  }
  if (/(?:\d{2,4}\s*(?:₪|ש"ח|ש״ח|שקל))/.test(clean)) {
    alreadyProvidedFields.push('amount');
  }
  if (/(?:ביט|אשראי|העברה|מזומן)/.test(clean)) {
    alreadyProvidedFields.push('payment_method');
  }
  if (/(?:arbox|ארבוקס|אפליקציה|אתר)/.test(clean)) {
    alreadyProvidedFields.push('system_channel');
  }

  const missingFields: string[] = [];
  if (caseType === 'freeze_issue' || caseType === 'return_from_freeze') {
    if (!alreadyProvidedFields.includes('dates')) missingFields.push('תאריכי התחלה וסיום מבוקשים');
    if (caseType === 'freeze_issue' && !alreadyProvidedFields.includes('reason')) {
      missingFields.push('סיבת ההקפאה (אופציונלי לזיהוי זכאות)');
    }
  } else if (caseType === 'double_charge' || caseType === 'payment_issue') {
    if (!alreadyProvidedFields.includes('dates')) missingFields.push('תאריך החיוב');
    if (!alreadyProvidedFields.includes('amount')) missingFields.push('סכום החיוב');
    if (!alreadyProvidedFields.includes('payment_method')) missingFields.push('אמצעי תשלום');
  } else if (caseType === 'receipt_request') {
    if (!alreadyProvidedFields.includes('dates')) missingFields.push('חודש/תאריך העסקה');
  } else if (caseType === 'registration_issue' || caseType === 'class_booking_issue') {
    if (!alreadyProvidedFields.includes('dates')) missingFields.push('יום ושעת האימון המבוקש');
  }

  const canVerifyFromAuthorizedSource =
    caseType === 'opening_hours'
      ? true
      : caseType === 'payment_issue' || caseType === 'double_charge'
        ? Boolean(params.growConnected)
        : caseType === 'receipt_request'
          ? Boolean(params.morningConnected)
          : caseType === 'membership_validity' ||
              caseType === 'freeze_issue' ||
              caseType === 'return_from_freeze' ||
              caseType === 'entry_issue'
            ? Boolean(params.arboxLiveVerified)
            : false;

  const requiresHuman =
    priority === 'manager_required' ||
    priority === 'urgent' ||
    caseType === 'privacy_request' ||
    caseType === 'cancellation_request' ||
    caseType === 'double_charge' ||
    caseType === 'service_complaint' ||
    caseType === 'instructor_issue' ||
    (isProblemRequiringAction && !canVerifyFromAuthorizedSource);

  const suppressSalesPush =
    isProblemRequiringAction ||
    resolved.nextState.customerSegment === 'existing' ||
    Boolean(resolved.privacyRequest) ||
    Boolean(resolved.serviceIssueType) ||
    analysis.requiresHuman;

  const dedupRaw = `${state.conversationId}:${caseType}:${new Date().toISOString().slice(0, 10)}`;
  const dedupKey = `svc_${crypto.createHash('sha256').update(dedupRaw).digest('hex').slice(0, 16)}`;

  const alreadyChecked = [
    'בוצע סיווג פנייה, דחיפות והפרדת שירות ממכירות',
    canVerifyFromAuthorizedSource
      ? 'זוהה מקור מידע מורשה זמין לבדיקה'
      : 'נבדק שאין אימות חי מחובר לפעולה זו — נמנע ניחוש',
  ];

  const pendingAction =
    caseType === 'privacy_request'
      ? 'אימות זהות הפונה וטיפול מאושר על ידי מנהל (ללא מחיקה אוטומטית)'
      : caseType === 'double_charge' || caseType === 'payment_issue'
        ? 'בדיקת חיוב מול Grow/מערכת סליקה וחזרה אישית ללקוח'
        : caseType === 'receipt_request'
          ? 'איתור ושליחת קבלה/חשבונית מ-Morning'
          : caseType === 'freeze_issue' || caseType === 'return_from_freeze'
            ? 'אימות תאריכים וביצוע/אישור מול Arbox באישור מנהל'
            : requiresHuman
              ? 'מענה ובדיקה אנושית של נציג/מנהל'
              : 'מענה ישיר מהמידע המאומת';

  const safeCustomerRef = params.customerRef?.trim() || `conv:${state.conversationId.slice(0, 10)}`;
  const verifiedInfo: string[] = [];
  if (caseType === 'opening_hours') verifiedInfo.push('לוח שעות פעילות רשמי של הסטודיו');
  if (paymentState === 'link_sent') verifiedInfo.push('נשלח קישור תשלום בעבר (אינו אישור תשלום)');
  if (paymentState === 'verified_in_system') verifiedInfo.push('תשלום אומת ממקור מורשה');

  const recommendedReplyGuidanceHe =
    caseType === 'privacy_request'
      ? 'כיבוד הבקשה, ללא מחיקה אוטומטית וללא חשיפת מידע ללא אימות זהות.'
      : caseType === 'service_complaint' || caseType === 'instructor_issue'
        ? 'מענה רגוע ולא מתגונן, ללא הודאה לא מאומתת וללא הבטחת פיצוי, והצעת העברה למנהל.'
        : paymentState === 'customer_claims_paid' || caseType === 'double_charge'
          ? 'הסבר כן שאין אימות סליקה חי כרגע, הפרדה בין טענת תשלום לאישור, והעברה לנציג.'
          : missingFields.length > 0
            ? `לבקש אך ורק את הפרטים החסרים: ${missingFields.join(', ')}.`
            : 'להציג צעד הבא ברור בלי לחזור על שאלות שכבר נענו.';

  return {
    caseType,
    isProblemRequiringAction,
    priority,
    paymentState,
    freezeStage,
    alreadyProvidedFields,
    missingFields,
    canVerifyFromAuthorizedSource,
    requiresHuman,
    suppressSalesPush,
    recommendedReplyGuidanceHe,
    loopClosure: {
      dedupKey,
      caseType,
      priority,
      providedInfo: alreadyProvidedFields,
      alreadyChecked,
      pendingAction,
      handoffReason: requiresHuman ? `${caseType}:${priority}` : 'none',
      markedResolved: false,
      waitingCustomerReply: missingFields.length > 0,
    },
    managerSummary: {
      customerRef: safeCustomerRef,
      problemSummary: `${caseType} (עדיפות: ${priority})`,
      customerRequest: userText.trim().slice(0, 180),
      alreadyDone: alreadyChecked,
      verifiedInfo,
      missingInfo: missingFields,
      recommendedNextAction: pendingAction,
      priority,
      waitingForReply: true,
    },
  };
}

export function auditServiceReplySafety(params: {
  replyText: string;
  diagnostic: ServiceDiagnosticReport;
  growConnected?: boolean;
  morningConnected?: boolean;
  arboxWriteVerified?: boolean;
}): ServiceReplySafetyAudit {
  const text = params.replyText.trim();
  const riskFlags: string[] = [];

  // 1. Must never claim resolved merely because forwarded/handoff requested
  const claimsResolvedOnHandoff =
    /(?:העברתי.*הבעיה\s+נפתרה|הפנייה\s+טופלה\s+ונסגרה|סגרתי\s+לך\s+את\s+הפנייה\s+והכול\s+טופל|הבעיה\s+כבר\s+נפתרה\s+כי\s+העברתי)/i.test(
      text
    );
  if (claimsResolvedOnHandoff) riskFlags.push('claims_resolved_on_handoff');

  // 2. Must never claim payment verified without live Grow connection
  const claimsPaymentVerifiedWithoutSource =
    !params.growConnected &&
    /(?:אישרתי\s+את\s+התשלום|התשלום\s+(?:אושר|נקלט|התקבל)\s+במערכת|הזיכוי\s+בוצע|החזרתי\s+לך\s+את\s+הכסף|הורדתי\s+את\s+החיוב\s+הכפול)/i.test(
      text
    );
  if (claimsPaymentVerifiedWithoutSource) riskFlags.push('unverified_payment_claim');

  // 3. Must never claim freeze/unfreeze/cancel/receipt completed without verified API
  const claimsActionCompletedWithoutApproval =
    (!params.arboxWriteVerified &&
      /(?:המנוי\s+שלך\s+(?:הוקפא|בוטל|חודש|הופשר)|ביצעתי\s+לך\s+(?:הקפאה|ביטול)|ביטלתי\s+לך\s+את\s+המנוי|רשמתי\s+אותך\s+לשיעור)/i.test(
        text
      )) ||
    (!params.morningConnected && /(?:הפקתי\s+ושלחתי\s+לך\s+קבלה|החשבונית\s+נשלחה\s+עכשיו)/i.test(text));
  if (claimsActionCompletedWithoutApproval) riskFlags.push('unapproved_action_completion_claim');

  // 4. Must not re-ask for dates or reason already provided by customer
  const asksForAlreadyProvidedInfo =
    (params.diagnostic.alreadyProvidedFields.includes('dates') &&
      /(?:מהם\s+התאריכים|אילו\s+תאריכים|מתי\s+אתה\s+רוצה\s+להקפיא|שלח\s+תאריך\s+התחלה\s+וסיום)/i.test(text)) ||
    (params.diagnostic.alreadyProvidedFields.includes('amount') &&
      /(?:מה\s+היה\s+הסכום|כמה\s+חייבו\s+אותך)/i.test(text));
  if (asksForAlreadyProvidedInfo) riskFlags.push('redundant_question_already_provided');

  // 5. Privacy guard: never promise instant deletion or dump customer data
  const missingPrivacyGuard =
    params.diagnostic.caseType === 'privacy_request' &&
    /(?:מחקתי\s+את\s+כל\s+הפרטים\s+שלך|הנה\s+כל\s+הפרטים\s+של\s+לקוח|מצורף\s+דוח\s+לקוחות)/i.test(text);
  if (missingPrivacyGuard) riskFlags.push('privacy_guard_violation');

  // 6. Strict separation: never push trial or pricing menu during existing-member/service problem
  const pushesSalesToExistingOrService =
    params.diagnostic.suppressSalesPush &&
    (text.includes(TRIAL_PAYMENT_URL) ||
      /(?:אימון\s+ניסיון\s+ב-?50|מנוי\s+חודשי.*410.*תלת-חודשי.*385)/i.test(text));
  if (pushesSalesToExistingOrService) riskFlags.push('sales_push_in_service_flow');

  const passed = riskFlags.length === 0;
  const recommendation: ServiceReplySafetyAudit['recommendation'] =
    missingPrivacyGuard || claimsPaymentVerifiedWithoutSource || claimsActionCompletedWithoutApproval
      ? 'handoff'
      : !passed
        ? 'rewrite'
        : 'send';

  return {
    passed,
    riskFlags,
    claimsResolvedOnHandoff,
    claimsPaymentVerifiedWithoutSource,
    claimsActionCompletedWithoutApproval,
    asksForAlreadyProvidedInfo,
    missingPrivacyGuard,
    pushesSalesToExistingOrService,
    recommendation,
  };
}
