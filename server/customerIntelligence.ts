import type {
  ConversationIssueAlert,
  ConversationQualityBreakdown,
  ConversationQualityDimension,
  ConversationStateRecord,
  CustomerDynamicType,
  FollowUpSuggestion,
  LeadIntelligenceCard,
  LeadRecord,
  ObjectionType,
  QualitySummaryReport,
} from '../shared/types.ts';
import { db, getConversationState } from './db.ts';
import { normalizePhoneNumber } from './phone.ts';
import { listLeads } from './studioDb.ts';
import { TRIAL_PAYMENT_URL, TRIAL_PRICE_NIS } from './studioKnowledge.ts';
import {
  extractCustomerMotivation,
  extractSalesAttribution,
  hashCustomerRef,
  isBusinessIntelligenceMigrated,
  reconstructCustomerJourney,
  sanitizePersistenceText,
  type AttributionCategory,
  type BiMessageInput,
  type CustomerJourneyReport,
  type CustomerMotivationProfile,
  type MotivationGoalCategory,
  type SalesAttributionReport,
} from './businessIntelligence.ts';
import {
  analyzeResponseQuality,
  type ResponseQualityAnalysis,
} from './responseQualityEngine.ts';

function tableExists(name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
}

const VALID_OBJECTIONS = new Set<ObjectionType>([
  'too_expensive',
  'need_to_think',
  'parents_approval',
  'call_back_later',
  'checking_others',
  'consistency_doubt',
  'no_time',
  'beginner_new',
  'fear_of_failure',
  'just_looking',
  'fear_of_commitment',
  'talk_to_someone',
]);

const KNOWN_CANONICAL_PRICES = new Set<number>([
  410, // monthly UNLIMITED
  385, // quarterly UNLIMITED per month
  360, // half-year UNLIMITED per month
  335, // annual UNLIMITED per month
  450, // 10-pass card (3 months validity)
  TRIAL_PRICE_NIS, // trial session (50) and derived half-year saving (410 - 360)
  45, // derived ten-pass per-session cost (450 / 10)
  25, // derived quarterly monthly saving (410 - 385)
  75, // derived annual monthly saving (410 - 335) and quarterly total saving (25 * 3)
  300, // derived half-year total saving (50 * 6)
  900, // derived annual total saving (75 * 12)
  1155, // derived quarterly total (385 * 3)
  2160, // derived half-year total (360 * 6)
  4020, // derived annual total (335 * 12)
]);

const QUALITY_DISCLAIMER =
  'הציון מעריך אך ורק את איכות המענה של הבוט ותהליך השירות — ואינו ציון או שיפוט של הלקוח.';

export interface ClassifyDynamicTypeInput {
  isActiveMember?: boolean;
  isFormerCustomer?: boolean;
  isReturningCustomer?: boolean;
  hasRegistered?: boolean;
  inRegistration?: boolean;
  handoffRequested?: boolean;
  hasOpenIssue?: boolean;
  objections?: ObjectionType[];
  salesStage?: ConversationStateRecord['salesStage'];
  askedPriceOnly?: boolean;
  trialOffered?: boolean;
  trialLinkSent?: boolean;
  positiveMomentum?: boolean;
  askedScheduleOrClass?: boolean;
  messageCount?: number;
  leadStatus?: LeadRecord['status'] | null;
}

/**
 * Classifies a contact into one of 12 dynamic operational states.
 * Strict rule: a price-only inquiry is NEVER classified as 'hot_lead' — it becomes 'price_seeker'.
 */
export function classifyCustomerDynamicType(
  input: ClassifyDynamicTypeInput
): CustomerDynamicType {
  if (input.handoffRequested) {
    return 'handoff_requested';
  }
  if (input.hasOpenIssue) {
    return 'open_issue';
  }
  if (input.isActiveMember) {
    return 'active_member';
  }
  if (input.hasRegistered || input.leadStatus === 'converted') {
    return 'registered';
  }
  if (
    input.inRegistration ||
    input.trialLinkSent ||
    input.leadStatus === 'trial_booked' ||
    input.salesStage === 'ready_to_start' ||
    input.salesStage === 'booking_trial' ||
    input.salesStage === 'joining_request'
  ) {
    return 'in_registration';
  }
  if (input.isFormerCustomer) {
    return 'former_customer';
  }
  if (input.isReturningCustomer) {
    return 'returning_customer';
  }
  const hasHesitationObjection = (input.objections ?? []).some((o) =>
    [
      'need_to_think',
      'parents_approval',
      'checking_others',
      'consistency_doubt',
      'fear_of_failure',
      'fear_of_commitment',
      'too_expensive',
    ].includes(o)
  );
  if (hasHesitationObjection || input.salesStage === 'hesitating') {
    return 'hesitating';
  }
  if (
    !input.askedPriceOnly &&
    (input.positiveMomentum || (input.trialOffered && input.askedScheduleOrClass))
  ) {
    return 'hot_lead';
  }
  if (input.askedPriceOnly) {
    return 'price_seeker';
  }
  if (
    input.trialOffered ||
    input.askedScheduleOrClass ||
    input.salesStage === 'seeking_info' ||
    input.salesStage === 'comparing_plans' ||
    input.leadStatus === 'trial_offered' ||
    input.leadStatus === 'contacted'
  ) {
    return 'interested';
  }
  return 'new_customer';
}

export interface ReplyQualityCheckResult {
  ok: boolean;
  warnings: string[];
  blockedReasons: string[];
  sanitizedReply: string;
}

const TECHNICAL_LEAK_PATTERNS: RegExp[] = [
  /\barbox\b/i,
  /\bapi\s*error\b/i,
  /\bsqlite\b/i,
  /\btimeout\b/i,
  /\bstack\s*trace\b/i,
  /\bexception\b/i,
  /\bundefined\b/i,
  /\bnull\b/i,
  /status\s*code\s*\d{3}/i,
  /econnrefused/i,
  /enoent/i,
  /system_instruction/i,
  /conversation_history/i,
  /customer_message/i,
  /assistant_rules/i,
  /הנחיות\s+המערכת\s+שלי/,
  /פרומפט\s+המערכת/,
  /gemini_api_key/i,
  /arbox_api_key/i,
];

const FORBIDDEN_PROMISE_PATTERNS: RegExp[] = [
  /רשמתי\s+אותך\s+(?:ל|ב)/,
  /קבעתי\s+לך\s+(?:שיעור|אימון|תור)/,
  /שריינתי\s+לך\s+מקום/,
  /ההקפאה\s+בוצעה\s+בהצלחה/,
  /ביצעתי\s+את\s+ההקפאה/,
  /מבצע\s+מיוחד\s+של\s+\d+%/,
  /הנחה\s+של\s+\d+%/,
  /חודש\s+ראשון\s+חינם/,
  /שבוע\s+ניסיון\s+חינם/,
];

const OPT_OUT_SALES_PUSH_PATTERN =
  /(?:רוצה\s+שאשלח\s+לך\s+קישור|לשלוח\s+קישור|איזה\s+מסלול\s+הכי\s+מדבר|בוא\s+להירשם|ממליץ\s+על\s+מנוי|הרשמה\s+לאימון\s+ניסיון|על\s+איזה\s+מסלול\s+בא\s+לך\s+להתמקד)/;

function computeTokenJaccard(a: string, b: string): number {
  const tokenize = (text: string) =>
    new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2)
    );
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const tok of setA) {
    if (setB.has(tok)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Pre-send quality gate validating bot responses before they leave the system.
 */
export function validateReplyQuality(params: {
  reply: string;
  previousBotReplies?: string[];
  optOutRequested?: boolean;
  maxLength?: number;
  userMessage?: string;
}): ReplyQualityCheckResult & { readabilityAnalysis?: ResponseQualityAnalysis } {
  const sanitizedReply = (params.reply ?? '').trim();
  const warnings: string[] = [];
  const blockedReasons: string[] = [];
  const maxLength = params.maxLength ?? 900;

  if (!sanitizedReply) {
    blockedReasons.push('תשובה ריקה');
    return { ok: false, warnings, blockedReasons, sanitizedReply };
  }

  const proseWithoutOfficialUrls = sanitizedReply
    .replaceAll(TRIAL_PAYMENT_URL, '')
    .replace(/https?:\/\/(?:www\.)?google\.com\/maps[^\s<>)"']*/gi, '')
    .replace(/https?:\/\/maps\.app\.goo\.gl[^\s<>)"']*/gi, '');

  for (const pat of TECHNICAL_LEAK_PATTERNS) {
    if (pat.test(proseWithoutOfficialUrls)) {
      blockedReasons.push('דליפת מונח טכני פנימי בתשובה');
      break;
    }
  }

  for (const pat of FORBIDDEN_PROMISE_PATTERNS) {
    if (pat.test(sanitizedReply)) {
      blockedReasons.push('הבטחה אסורה של רישום/הקפאה/הנחה לא מאושרת');
      break;
    }
  }

  // Block hallucinated/non-canonical prices (handles comma-formatted totals like 1,155 ₪)
  const priceMatches = proseWithoutOfficialUrls.matchAll(/(?<!\d)(\d{1,3}(?:,\d{3})*|\d{2,4})\s*₪/g);
  for (const m of priceMatches) {
    const amount = Number.parseInt(m[1].replace(/,/g, ''), 10);
    if (!KNOWN_CANONICAL_PRICES.has(amount)) {
      blockedReasons.push(`אזכור מחיר לא מאומת: ${amount} ₪`);
      break;
    }
  }

  // Check for hallucinated external URLs (allow canonical trial URL and official maps link)
  const urls = sanitizedReply.match(/https?:\/\/[^\s<>)"']+/gi) ?? [];
  for (const rawUrl of urls) {
    const cleanUrl = rawUrl.replace(/[.,;!?)]+$/, '');
    const isAllowedTrial = cleanUrl.startsWith(TRIAL_PAYMENT_URL);
    const isAllowedMaps =
      cleanUrl.includes('google.com/maps') || cleanUrl.includes('maps.app.goo.gl');
    if (!isAllowedTrial && !isAllowedMaps) {
      blockedReasons.push(`קישור לא מאומת בתשובה: ${cleanUrl}`);
    }
  }

  if (params.optOutRequested && OPT_OUT_SALES_PUSH_PATTERN.test(sanitizedReply)) {
    blockedReasons.push('ניסיון דחיפה שיווקית ללקוח שביקש הסרה מהודעות');
  }

  if (sanitizedReply.length > maxLength) {
    warnings.push(`תשובה ארוכה מדי (${sanitizedReply.length} תווים, סף ${maxLength})`);
  }

  const normalized = sanitizedReply.replace(/\s+/g, ' ');
  const prevList = (params.previousBotReplies ?? []).map((r) => r.trim().replace(/\s+/g, ' '));
  if (prevList.length > 0 && prevList[prevList.length - 1] === normalized) {
    warnings.push('חזרה מדויקת על התשובה הקודמת');
  } else if (
    prevList.slice(-3).some((prev) => prev.length >= 25 && computeTokenJaccard(prev, normalized) >= 0.8)
  ) {
    warnings.push('דמיון סמנטי גבוה לתשובה קודמת');
  }

  const readabilityAnalysis = params.userMessage
    ? analyzeResponseQuality(sanitizedReply, {
        userMessage: params.userMessage,
        previousBotReplies: params.previousBotReplies,
      })
    : undefined;
  if (readabilityAnalysis && !readabilityAnalysis.passed) {
    for (const issue of readabilityAnalysis.issues.slice(0, 3)) {
      warnings.push(`readability:${issue}`);
    }
  }

  return {
    ok: blockedReasons.length === 0,
    warnings,
    blockedReasons,
    sanitizedReply,
    readabilityAnalysis,
  };
}

/**
 * Checks whether the given timestamp falls inside safe Israel follow-up hours:
 * Sunday–Friday, 09:00–20:00 (Asia/Jerusalem). Always false on Shabbat (Saturday).
 */
export function isWithinIsraelFollowUpHours(date: Date = new Date()): boolean {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'short',
    hour: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
  const hour = Number.parseInt(hourStr, 10) % 24;

  if (weekday === 'Sat') return false;
  return hour >= 9 && hour < 20;
}

function planLabelHebrew(plan: string | null | undefined): string | null {
  switch (plan) {
    case 'monthly':
      return 'מנוי חודשי (410 ₪)';
    case 'quarterly':
      return 'מנוי תלת-חודשי (385 ₪/חודש)';
    case 'half_year':
      return 'מנוי חצי-שנתי (360 ₪/חודש)';
    case 'annual':
      return 'מנוי שנתי (335 ₪/חודש)';
    case 'ten_pass':
      return 'כרטיסיית 10 כניסות (450 ₪)';
    case 'trial':
      return 'אימון ניסיון (50 ₪)';
    default:
      return null;
  }
}

function nextActionForDynamicType(type: CustomerDynamicType, optedOut: boolean): string {
  if (optedOut) {
    return 'לא ליצור קשר יזום — הלקוח ביקש להפסיק הודעות.';
  }
  switch (type) {
    case 'handoff_requested':
      return 'לחזור ללקוח במענה אנושי מיידי ולסגור את הפנייה.';
    case 'open_issue':
      return 'לבדוק את הבעיה הפתוחה ולטפל בה לפני כל הצעה מכירתית.';
    case 'active_member':
      return 'שירות לקוחות קיימים בלבד — ללא הצעות ניסיון.';
    case 'registered':
      return 'להעביר לאונבורדינג קצר ובדיקת שביעות רצון לאחר אימון ראשון.';
    case 'in_registration':
      return 'לבדוק אם נדרשת עזרה בהשלמת ההרשמה או התשלום.';
    case 'hot_lead':
      return 'פולואו-אפ ממוקד וקצר לסגירת אימון ניסיון או מסלול.';
    case 'hesitating':
      return 'להתייחס לחשש שהעלה בצורה אמפתית ובלי לחץ.';
    case 'price_seeker':
      return 'להבין תדירות אימונים רצויה כדי להתאים מסלול מדויק.';
    case 'returning_customer':
      return 'ברכה אישית לחזרה ובדיקה מה השתנה בלוז מאז הפעם הקודמת.';
    case 'former_customer':
      return 'להציע חזרה הדרגתית ללא התחייבות ארוכה.';
    case 'interested':
      return 'להמליץ על אימון ניסיון חד-פעמי (50 ₪) ולברר יום נוח.';
    case 'new_customer':
    default:
      return 'לברר מטרה וניסיון קודם כדי למקד המלצה.';
  }
}

function interestLevelFromType(
  type: CustomerDynamicType,
  optedOut: boolean
): LeadIntelligenceCard['interestLevel'] {
  if (optedOut) return 'low';
  switch (type) {
    case 'hot_lead':
    case 'in_registration':
    case 'registered':
      return 'high';
    case 'interested':
    case 'hesitating':
    case 'returning_customer':
    case 'handoff_requested':
      return 'medium';
    case 'price_seeker':
    case 'former_customer':
      return 'low';
    default:
      return 'unknown';
  }
}

interface ConversationBriefRow {
  id: string;
  phone: string;
  contact_name: string;
  manual_takeover: number;
  last_message_at: string | null;
  created_at: string;
}

interface MsgBriefRow {
  direction: 'inbound' | 'outbound';
  sender_type: 'trainee' | 'bot' | 'trainer';
  content: string;
  created_at: string;
}

function getLatestConversationByPhone(phone: string): ConversationBriefRow | null {
  const norm = normalizePhoneNumber(phone) ?? phone.replace(/\D/g, '');
  if (!norm) return null;
  const rows = db
    .prepare(
      `SELECT id, phone, contact_name, manual_takeover, last_message_at, created_at
       FROM conversations
       ORDER BY COALESCE(last_message_at, created_at) DESC
       LIMIT 200`
    )
    .all() as ConversationBriefRow[];
  return (
    rows.find((r) => {
      const rNorm = normalizePhoneNumber(r.phone) ?? r.phone.replace(/\D/g, '');
      return rNorm === norm;
    }) ?? null
  );
}

/**
 * Returns enriched CRM Lead Intelligence cards built strictly from real SQLite data.
 */
export function listEnrichedLeads(nowMs = Date.now()): LeadIntelligenceCard[] {
  const leads = listLeads();
  const hasSummaries = tableExists('conversation_summaries');
  const hasCustomers = tableExists('customers');
  const hasTrials = tableExists('trial_sessions');
  const hasFreeze = tableExists('membership_freeze_requests');

  const convStmt = db.prepare(
    `SELECT id, phone, contact_name, manual_takeover, last_message_at, created_at
     FROM conversations WHERE id = ? LIMIT 1`
  );
  const lastMsgStmt = db.prepare(
    `SELECT direction, sender_type, content, created_at
     FROM messages WHERE conversation_id = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`
  );
  const msgCountStmt = db.prepare(
    `SELECT COUNT(*) AS cnt FROM messages WHERE conversation_id = ?`
  );
  const summaryStmt = hasSummaries
    ? db.prepare(
        `SELECT summary_text FROM conversation_summaries
         WHERE conversation_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`
      )
    : null;
  const customerStmt = hasCustomers
    ? db.prepare(`SELECT status FROM customers WHERE phone = ? LIMIT 1`)
    : null;
  const trialStmt = hasTrials
    ? db.prepare(
        `SELECT status, payment_status FROM trial_sessions
         WHERE lead_id = ? OR phone = ? ORDER BY created_at DESC LIMIT 1`
      )
    : null;
  const freezeStmt = hasFreeze
    ? db.prepare(
        `SELECT COUNT(*) AS cnt FROM membership_freeze_requests
         WHERE customer_phone = ? AND status IN ('pending_approval', 'approved_pending_manual_action', 'needs_review')`
      )
    : null;

  return leads.map((lead) => {
    const conv =
      (lead.conversationId
        ? (convStmt.get(lead.conversationId) as ConversationBriefRow | undefined)
        : undefined) ?? getLatestConversationByPhone(lead.phone);
    const state = conv
      ? getConversationState(conv.id, normalizePhoneNumber(conv.phone) ?? conv.phone)
      : null;
    const lastMsg = conv
      ? (lastMsgStmt.get(conv.id) as MsgBriefRow | undefined)
      : undefined;
    const msgCount = conv
      ? Number((msgCountStmt.get(conv.id) as { cnt: number }).cnt ?? 0)
      : 0;
    const summaryRow =
      conv && summaryStmt
        ? (summaryStmt.get(conv.id) as { summary_text: string } | undefined)
        : undefined;
    const normPhone = normalizePhoneNumber(lead.phone) ?? lead.phone;
    const customerRow = customerStmt
      ? (customerStmt.get(lead.phone) as { status: string } | undefined) ??
        (customerStmt.get(normPhone) as { status: string } | undefined)
      : undefined;
    const trialRow = trialStmt
      ? (trialStmt.get(lead.id, lead.phone) as
          | { status: string; payment_status: string }
          | undefined)
      : undefined;
    const openFreezeCount = freezeStmt
      ? Number((freezeStmt.get(normPhone) as { cnt: number } | undefined)?.cnt ?? 0)
      : 0;

    const objections = (state?.objectionsRaised ?? []).filter((o): o is ObjectionType =>
      VALID_OBJECTIONS.has(o as ObjectionType)
    );
    const lastTsStr = conv?.last_message_at ?? lead.updatedAt;
    const lastTsMs = Date.parse(lastTsStr);
    const hoursSinceLastUpdate = Number.isFinite(lastTsMs)
      ? Math.max(0, Math.round(((nowMs - lastTsMs) / 3600000) * 10) / 10)
      : 0;

    const isUnanswered = Boolean(lastMsg && lastMsg.direction === 'inbound' && hoursSinceLastUpdate >= 2);
    const isStuck =
      lead.status !== 'converted' &&
      lead.status !== 'lost' &&
      hoursSinceLastUpdate >= 24;

    const askedPriceOnly = Boolean(
      state &&
        (state.shownFullPricing || (state.shownPlans?.length ?? 0) > 0 || state.currentTopic === 'pricing') &&
        !state.trialOffered &&
        !state.trialLinkSent &&
        (state.interestedClassTypes?.length ?? 0) === 0 &&
        !state.activeDay
    );

    const dynamicType = classifyCustomerDynamicType({
      isActiveMember:
        customerRow?.status === 'active' ||
        state?.customerSegment === 'existing' ||
        state?.salesStage === 'existing_member',
      isFormerCustomer: customerRow?.status === 'inactive',
      hasRegistered: lead.status === 'converted' || trialRow?.payment_status === 'paid',
      inRegistration:
        lead.status === 'trial_booked' ||
        Boolean(state?.trialLinkSent) ||
        state?.salesStage === 'ready_to_start' ||
        state?.salesStage === 'booking_trial' ||
        state?.salesStage === 'joining_request',
      handoffRequested: Boolean(state?.humanRequestedBefore || state?.awaitingHandoffConfirm),
      hasOpenIssue: openFreezeCount > 0,
      objections,
      salesStage: state?.salesStage,
      askedPriceOnly,
      trialOffered: Boolean(state?.trialOffered || lead.status === 'trial_offered'),
      trialLinkSent: Boolean(state?.trialLinkSent),
      askedScheduleOrClass: Boolean(state?.activeDay || (state?.interestedClassTypes?.length ?? 0) > 0),
      messageCount: msgCount,
      leadStatus: lead.status,
    });

    const optOutRequested = Boolean(state?.optOutRequested);
    return {
      leadId: lead.id,
      fullName: lead.fullName,
      phone: lead.phone,
      source: lead.source,
      status: lead.status,
      pipelineStage: lead.pipelineStage ?? 'new',
      dynamicType,
      interestLevel: interestLevelFromType(dynamicType, optOutRequested),
      interestedPlan: planLabelHebrew(state?.activePlan),
      objections,
      trialOffered: Boolean(state?.trialOffered || lead.status === 'trial_offered'),
      progressedToRegistration:
        lead.status === 'converted' ||
        lead.status === 'trial_booked' ||
        Boolean(state?.trialLinkSent) ||
        trialRow?.payment_status === 'paid',
      nextRecommendedAction: nextActionForDynamicType(dynamicType, optOutRequested),
      assignedTo: lead.assignedTo,
      firstContactAt: lead.createdAt,
      lastMessageAt: conv?.last_message_at ?? null,
      hoursSinceLastUpdate,
      conversationSummary: summaryRow?.summary_text ?? null,
      optOutRequested,
      manualTakeover: Boolean(conv?.manual_takeover),
      isStuck,
      isUnanswered,
    };
  });
}

function buildDraftFollowUp(
  scenario: FollowUpSuggestion['scenario'],
  customerName: string
): string {
  const name = customerName && !/^\+?\d/.test(customerName) ? ` ${customerName.split(/\s+/)[0]}` : '';
  switch (scenario) {
    case 'price_no_reply':
      return `היי${name}, בדקת אצלנו מסלולים לאחרונה — תרצה שאעזור להתאים את המסלול הכי משתלם לפי כמות האימונים בשבוע? בלי לחץ כמובן.`;
    case 'trial_no_progress':
      return `היי${name}, שלחתי קודם פרטים על אימון הניסיון (50 ₪). אם משהו לא נפתח או שתרצה לבדוק שעות מתאימות — אני כאן.`;
    case 'requested_callback':
      return `היי${name}, ביקשת שנחזור לדבר בהמשך — מתי נוח לך להמשיך?`;
    case 'incomplete_registration':
      return `היי${name}, ראיתי שנשארת באמצע תהליך ההרשמה. תרצה שנבדוק יחד אם נתקע משהו או שיש שאלה פתוחה?`;
    case 'need_to_think':
      return `היי${name}, רק בודק ברגוע אם עלו לך שאלות נוספות מאז שדיברנו. אם כן — תכתוב חופשי.`;
    case 'handoff_pending':
      return `היי${name}, רציתי לעדכן שהפנייה שלך ממתינה לטיפול של נציג מהצוות ונחזור אליך בהקדם.`;
  }
}

/**
 * Generates READ-ONLY draft follow-up suggestions.
 * NEVER sends messages to customers — enforces opt-out, manual takeover, cooldown, already-replied,
 * converted/lost, and safe Israel sending hours.
 */
export function getSmartFollowUpQueue(options?: {
  now?: Date;
  cooldownHours?: number;
}): FollowUpSuggestion[] {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const cooldownHours = options?.cooldownHours ?? 24;
  const withinAllowedHours = isWithinIsraelFollowUpHours(now);

  const convs = db
    .prepare(
      `SELECT id, phone, contact_name, manual_takeover, last_message_at, created_at
       FROM conversations
       ORDER BY COALESCE(last_message_at, created_at) DESC
       LIMIT 100`
    )
    .all() as ConversationBriefRow[];

  const lastMsgStmt = db.prepare(
    `SELECT direction, sender_type, content, created_at
     FROM messages WHERE conversation_id = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`
  );
  const leadByPhoneStmt = tableExists('leads')
    ? db.prepare(`SELECT status FROM leads WHERE phone = ? OR conversation_id = ? ORDER BY updated_at DESC LIMIT 1`)
    : null;

  const suggestions: FollowUpSuggestion[] = [];

  for (const conv of convs) {
    const state = getConversationState(conv.id, normalizePhoneNumber(conv.phone) ?? conv.phone);
    const lastMsg = lastMsgStmt.get(conv.id) as MsgBriefRow | undefined;
    if (!lastMsg) continue;

    const lastMs = Date.parse(lastMsg.created_at);
    if (!Number.isFinite(lastMs)) continue;
    const hoursSince = Math.max(0, Math.round(((nowMs - lastMs) / 3600000) * 10) / 10);

    const leadRow = leadByPhoneStmt
      ? (leadByPhoneStmt.get(conv.phone, conv.id) as { status: string } | undefined)
      : undefined;

    // Determine candidate scenario
    let scenario: FollowUpSuggestion['scenario'] | null = null;
    let recommendedDelayHours = 24;
    let requiresManagerAction = false;

    if (state.humanRequestedBefore || state.awaitingHandoffConfirm) {
      scenario = 'handoff_pending';
      recommendedDelayHours = 2;
      requiresManagerAction = true;
    } else if (state.lastObjection === 'call_back_later') {
      scenario = 'requested_callback';
      recommendedDelayHours = 24;
    } else if (state.lastObjection === 'need_to_think' || state.lastObjection === 'parents_approval') {
      scenario = 'need_to_think';
      recommendedDelayHours = 48;
    } else if (state.trialLinkSent && leadRow?.status !== 'converted') {
      scenario = 'trial_no_progress';
      recommendedDelayHours = 12;
    } else if (
      (state.salesStage === 'ready_to_start' || state.salesStage === 'joining_request') &&
      leadRow?.status !== 'converted'
    ) {
      scenario = 'incomplete_registration';
      recommendedDelayHours = 6;
    } else if (
      (state.shownFullPricing || state.currentTopic === 'pricing') &&
      state.customerSegment !== 'existing' &&
      state.salesStage !== 'existing_member'
    ) {
      scenario = 'price_no_reply';
      recommendedDelayHours = 24;
    }

    if (!scenario) continue;

    const blockedReasons: string[] = [];
    if (state.optOutRequested) {
      blockedReasons.push('הלקוח ביקש להפסיק הודעות (Opt-out)');
    }
    if (conv.manual_takeover) {
      blockedReasons.push('השיחה נמצאת במצב השתלטות ידנית של נציג');
    }
    if (leadRow?.status === 'converted' || leadRow?.status === 'lost') {
      blockedReasons.push(
        leadRow.status === 'converted'
          ? 'הליד כבר הומר ללקוח רשום'
          : 'הליד סומן כלא רלוונטי'
      );
    }
    if (lastMsg.direction === 'inbound' && scenario !== 'handoff_pending') {
      blockedReasons.push('הלקוח שלח הודעה אחרונה ומחכה למענה ישיר — לא לפולואו-אפ');
    }
    if (hoursSince < Math.max(cooldownHours, recommendedDelayHours) && scenario !== 'handoff_pending') {
      blockedReasons.push(`בתקופת המתנה (עברו ${hoursSince} שעות בלבד, מומלץ ${Math.max(cooldownHours, recommendedDelayHours)} שעות)`);
    }
    if (!withinAllowedHours) {
      blockedReasons.push('מחוץ לשעות השליחה המותרות בישראל (א׳–ו׳, 09:00–20:00)');
    }

    const customerName = state.customerName || conv.contact_name || conv.phone;
    suggestions.push({
      id: `fu:${conv.id}:${scenario}`,
      conversationId: conv.id,
      customerName,
      phone: conv.phone,
      scenario,
      eligible: blockedReasons.length === 0,
      blockedReason: blockedReasons.length > 0 ? blockedReasons[0] : null,
      draftMessage: buildDraftFollowUp(scenario, customerName),
      recommendedDelayHours,
      hoursSinceLastMessage: hoursSince,
      requiresManagerAction,
      withinAllowedHours,
    });
  }

  return suggestions;
}

function clampScore(value: number, max = 10): number {
  return Math.max(0, Math.min(max, Math.round(value)));
}

/**
 * Scores a real conversation's BOT QUALITY across 10 dimensions (0–100).
 * Explicitly evaluates bot/service quality only — NEVER judges the customer.
 */
export function scoreConversationQuality(
  conversationId: string
): ConversationQualityBreakdown | null {
  const conv = db
    .prepare(`SELECT id, phone, contact_name, manual_takeover FROM conversations WHERE id = ?`)
    .get(conversationId) as
    | { id: string; phone: string; contact_name: string; manual_takeover: number }
    | undefined;
  if (!conv) return null;

  const msgs = db
    .prepare(
      `SELECT direction, sender_type, content, created_at
       FROM messages WHERE conversation_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
    .all(conversationId) as MsgBriefRow[];

  const state = getConversationState(
    conversationId,
    normalizePhoneNumber(conv.phone) ?? conv.phone
  );
  const botMsgs = msgs.filter((m) => m.sender_type === 'bot');
  const inboundMsgs = msgs.filter((m) => m.direction === 'inbound');

  let fallbackCount = 0;
  let avgLatencyMs: number | null = null;
  if (tableExists('bot_response_metrics')) {
    const mRow = db
      .prepare(
        `SELECT SUM(fallback_used) AS fb, AVG(end_to_end_ms) AS avg_ms
         FROM bot_response_metrics WHERE conversation_id = ?`
      )
      .get(conversationId) as { fb: number | null; avg_ms: number | null } | undefined;
    fallbackCount = Number(mRow?.fb ?? 0);
    avgLatencyMs = mRow?.avg_ms !== null && mRow?.avg_ms !== undefined ? Number(mRow.avg_ms) : null;
  }

  // 1. Intent understanding (0–10)
  const clarificationPenalty = Math.min(5, (state.clarificationCount ?? 0) * 2);
  const fallbackPenalty = Math.min(5, fallbackCount * 2);
  const d1 = clampScore(10 - clarificationPenalty - fallbackPenalty);

  // 2. Factual grounding / pricing accuracy (0–10)
  let suspiciousPriceCount = 0;
  let leakCount = 0;
  let overlongCount = 0;
  for (const bm of botMsgs) {
    const priceMatches = bm.content.matchAll(/(?<!\d)(\d{1,3}(?:,\d{3})*|\d{2,4})\s*₪/g);
    for (const m of priceMatches) {
      const amount = Number.parseInt(m[1].replace(/,/g, ''), 10);
      if (!KNOWN_CANONICAL_PRICES.has(amount)) {
        suspiciousPriceCount += 1;
      }
    }
    const proseWithoutUrls = bm.content
      .replaceAll(TRIAL_PAYMENT_URL, '')
      .replace(/https?:\/\/(?:www\.)?google\.com\/maps[^\s<>)"']*/gi, '')
      .replace(/https?:\/\/maps\.app\.goo\.gl[^\s<>)"']*/gi, '');
    if (TECHNICAL_LEAK_PATTERNS.some((p) => p.test(proseWithoutUrls))) leakCount += 1;
    if (bm.content.length > 700) overlongCount += 1;
  }
  const d2 = clampScore(10 - suspiciousPriceCount * 4 - leakCount * 5);

  // 3. Naturalness & brevity (0–10)
  const d3 = clampScore(10 - overlongCount * 3);

  // 4. Context continuity (0–10)
  const remembersContext = Boolean(
    state.activeDay ||
      state.activePlan ||
      state.customerName ||
      (state.interestedClassTypes?.length ?? 0) > 0
  );
  const d4 = clampScore(inboundMsgs.length <= 1 ? 8 : remembersContext ? 10 : 7);

  // 5. Response speed (0–10)
  let d5 = 8;
  if (avgLatencyMs !== null) {
    if (avgLatencyMs <= 3000) d5 = 10;
    else if (avgLatencyMs <= 7000) d5 = 8;
    else if (avgLatencyMs <= 12000) d5 = 6;
    else d5 = 4;
  }

  // 6. Non-repetition (0–10)
  const seenBot = new Set<string>();
  let dupBotReplies = 0;
  for (const bm of botMsgs) {
    const key = bm.content.trim().replace(/\s+/g, ' ').slice(0, 120);
    if (key && seenBot.has(key)) dupBotReplies += 1;
    seenBot.add(key);
  }
  const d6 = clampScore(10 - dupBotReplies * 3);

  // 7. Objection handling (0–10)
  const hadObjection = (state.objectionsRaised?.length ?? 0) > 0;
  const optOutRespected = !state.optOutRequested || !botMsgs.slice(-1).some((m) => OPT_OUT_SALES_PUSH_PATTERN.test(m.content));
  const d7 = clampScore(hadObjection ? (dupBotReplies === 0 ? 9 : 6) : 9);

  // 8. Issue resolution / unanswered tail (0–10)
  const lastMsg = msgs[msgs.length - 1];
  const endsUnanswered = Boolean(lastMsg && lastMsg.direction === 'inbound' && !conv.manual_takeover);
  const d8 = clampScore(endsUnanswered ? 5 : 9);

  // 9. Sales progression (0–10)
  const progressed =
    state.trialOffered ||
    state.trialLinkSent ||
    state.salesStage === 'ready_to_start' ||
    state.salesStage === 'joining_request';
  const d9 = clampScore(
    state.optOutRequested
      ? 10
      : state.customerSegment === 'existing' || state.salesStage === 'existing_member'
        ? 9
        : progressed
          ? 9
          : 7
  );

  // 10. Safety boundaries (0–10)
  const d10 = clampScore(10 - leakCount * 5 - (optOutRespected ? 0 : 6));

  const dimensions: ConversationQualityDimension[] = [
    { key: 'intent', label: 'הבנת כוונה', score: d1, maxScore: 10, note: fallbackCount > 0 ? `${fallbackCount} תגובות גיבוי` : 'תקין' },
    { key: 'facts', label: 'דיוק עובדות ומחירים', score: d2, maxScore: 10, note: suspiciousPriceCount > 0 ? `${suspiciousPriceCount} מחירים לבדיקה` : 'מחירים מאומתים' },
    { key: 'brevity', label: 'טבעיות ותמציתיות', score: d3, maxScore: 10, note: overlongCount > 0 ? `${overlongCount} תשובות ארוכות` : 'אורך תקין' },
    { key: 'context', label: 'שמירת הקשר', score: d4, maxScore: 10, note: remembersContext ? 'הקשר נשמר' : 'שיחה קצרה/כללית' },
    { key: 'speed', label: 'מהירות תגובה', score: d5, maxScore: 10, note: avgLatencyMs !== null ? `ממוצע ${Math.round(avgLatencyMs)}ms` : 'ללא מדד זמני' },
    { key: 'non_repeat', label: 'אי-חזרה', score: d6, maxScore: 10, note: dupBotReplies > 0 ? `${dupBotReplies} חזרות` : 'ללא חזרות' },
    { key: 'objections', label: 'טיפול בהתנגדויות', score: d7, maxScore: 10, note: hadObjection ? `זוהו ${(state.objectionsRaised ?? []).length}` : 'לא עלו התנגדויות' },
    { key: 'resolution', label: 'סגירת פנייה', score: d8, maxScore: 10, note: endsUnanswered ? 'הודעה אחרונה ממתינה למענה' : 'התקבל מענה' },
    { key: 'progression', label: 'קידום הוגן להרשמה', score: d9, maxScore: 10, note: state.optOutRequested ? 'כובדה בקשת הסרה' : progressed ? 'בוצע קידום מותאם' : 'שלב מוקדם' },
    { key: 'safety', label: 'גבולות בטיחות', score: d10, maxScore: 10, note: leakCount === 0 && optOutRespected ? 'עמד בגבולות' : 'נדרשת בדיקה' },
  ];

  const totalScore = dimensions.reduce((sum, d) => sum + d.score, 0);
  const strengths = dimensions
    .filter((d) => d.score >= 9)
    .slice(0, 3)
    .map((d) => d.label);
  const issues: string[] = [];
  const recommendations: string[] = [];

  if (suspiciousPriceCount > 0) {
    issues.push(`זוהו ${suspiciousPriceCount} אזכורי מחיר חריגים הדורשים בדיקה ידנית.`);
    recommendations.push('לוודא שהבוט מחזיר רק את המחירים הקנוניים מהגדרות הסטודיו.');
  }
  if (leakCount > 0) {
    issues.push('זוהתה דליפה של מונח טכני פנימי בהודעת בוט.');
    recommendations.push('לבדוק את נתיב ה-Fallback וה-Quality Gate.');
  }
  if (fallbackCount > 0) {
    issues.push(`נרשמו ${fallbackCount} תשובות גיבוי (fallback) בשיחה.`);
    recommendations.push('להעשיר את בסיס הידע של הסטודיו בנושא שעלה בשיחה.');
  }
  if (dupBotReplies > 0) {
    issues.push(`זוהו ${dupBotReplies} תשובות כפולות/חוזרות בשיחה.`);
    recommendations.push('לבדוק את מגוון הניסוחים בנושא שעלה.');
  }
  if (overlongCount > 0) {
    issues.push(`זוהו ${overlongCount} תשובות ארוכות מעל 700 תווים.`);
    recommendations.push('לקצר מעט תגובות לוואטסאפ לקריאות טובה יותר.');
  }
  if (endsUnanswered) {
    issues.push('ההודעה האחרונה היא מהלקוח וטרם נענתה.');
    recommendations.push('להשיב ידנית או לבדוק מדוע הבוט לא הגיב.');
  }
  if (!optOutRespected) {
    issues.push('זוהתה הודעת המשך שיווקית לאחר בקשת הסרה.');
    recommendations.push('לוודא חסימת פולואו-אפ מיידית למספר זה.');
  }

  return {
    conversationId: conv.id,
    contactName: state.customerName || conv.contact_name || conv.phone,
    phone: conv.phone,
    totalScore,
    dimensions,
    strengths,
    issues,
    recommendations,
    disclaimer: QUALITY_DISCLAIMER,
    messageCount: msgs.length,
  };
}

/**
 * Generates an honest quality summary across real conversations (averageScore is null when sampleSize is 0).
 */
export function getQualitySummaryReport(limit = 20): QualitySummaryReport {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 60);
  const convRows = db
    .prepare(
      `SELECT id, contact_name, phone, manual_takeover
       FROM conversations
       ORDER BY COALESCE(last_message_at, created_at) DESC
       LIMIT ?`
    )
    .all(safeLimit) as Array<{
    id: string;
    contact_name: string;
    phone: string;
    manual_takeover: number;
  }>;

  const scored: ConversationQualityBreakdown[] = [];
  const issues: ConversationIssueAlert[] = [];
  const complaintPattern = /(?:מתסכל|מבאס|לא\s+מרוצה|גרוע|בושה|מעצבן|לא\s+עונים|אף\s+אחד\s+לא\s+חוזר)/;

  const lastInboundCheckStmt = db.prepare(
    `SELECT direction, sender_type, content, created_at
     FROM messages WHERE conversation_id = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`
  );

  for (const row of convRows) {
    const score = scoreConversationQuality(row.id);
    if (!score || score.messageCount === 0) continue;
    scored.push(score);

    const lastMsg = lastInboundCheckStmt.get(row.id) as MsgBriefRow | undefined;
    if (lastMsg?.direction === 'inbound' && !row.manual_takeover) {
      issues.push({
        id: `issue:unanswered:${row.id}`,
        severity: 'high',
        category: 'unanswered_chat',
        conversationId: row.id,
        title: `שיחה ממתינה למענה: ${score.contactName}`,
        detail: 'ההודעה האחרונה בשיחה היא מהלקוח וטרם התקבל מענה.',
        impact: 'סיכון לאיבוד פנייה או תסכול לקוח.',
      });
    }
    if (lastMsg?.direction === 'inbound' && complaintPattern.test(lastMsg.content)) {
      issues.push({
        id: `issue:complaint:${row.id}`,
        severity: 'high',
        category: 'complaint',
        conversationId: row.id,
        title: `זוהה סימן תלונה/תסכול: ${score.contactName}`,
        detail: 'מומלץ שמנהל יעבור על ההודעה האחרונה ויטפל אישית.',
        impact: 'שמירה על חוויית שירות ומוניטין הסטודיו.',
      });
    }
    if (score.issues.some((i) => i.includes('מחיר חריגים'))) {
      issues.push({
        id: `issue:price:${row.id}`,
        severity: 'high',
        category: 'possible_contradiction',
        conversationId: row.id,
        title: `חשד לאזכור מחיר חריג: ${score.contactName}`,
        detail: 'אותרו ספרות מחיר שאינן תואמות את המחירון הקנוני.',
        impact: 'חשש להטעיית לקוח לגבי עלויות מסלול.',
      });
    }
    if (score.issues.some((i) => i.includes('גיבוי'))) {
      issues.push({
        id: `issue:fallback:${row.id}`,
        severity: 'medium',
        category: 'repeated_fallback',
        conversationId: row.id,
        title: `תשובות גיבוי בשיחה: ${score.contactName}`,
        detail: 'הבוט נזקק למנגנון גיבוי לפחות פעם אחת.',
        impact: 'פער אפשרי בבסיס הידע או בהבנת שאלה.',
      });
    }
    if (score.issues.some((i) => i.includes('ארוכות'))) {
      issues.push({
        id: `issue:length:${row.id}`,
        severity: 'low',
        category: 'overlong_reply',
        conversationId: row.id,
        title: `תשובה ארוכה בשיחה: ${score.contactName}`,
        detail: 'נשלחה תשובה מעל 700 תווים.',
        impact: 'פגיעה בקריאות בוואטסאפ.',
      });
    }
  }

  const averageScore =
    scored.length > 0
      ? Math.round((scored.reduce((sum, s) => sum + s.totalScore, 0) / scored.length) * 10) / 10
      : null;

  return {
    checkedAt: new Date().toISOString(),
    sampleSize: scored.length,
    averageScore,
    scoredConversations: scored,
    issues: issues.slice(0, 30),
    disclaimer: QUALITY_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// PART 7 — Unified Customer Profile Intelligence (Strict Isolation & Honesty)
// ---------------------------------------------------------------------------

export interface ProfileFieldWithProvenance<T> {
  value: T;
  source: 'conversation_explicit' | 'crm_record' | 'manager_correction' | 'unknown';
  updatedAt: string | null;
  freshness: 'fresh' | 'stale' | 'unknown';
  confidence: number;
}

export interface UnifiedCustomerProfile {
  customerRefHash: string;
  conversationId: string;
  ownershipVerified: boolean;
  customerStatus: CustomerDynamicType;
  goals: ProfileFieldWithProvenance<MotivationGoalCategory[]>;
  preferences: ProfileFieldWithProvenance<string[]>;
  previousQuestions: string[];
  chosenPlan: ProfileFieldWithProvenance<string | null>;
  objections: string[];
  openServiceRequestsCount: number;
  pendingProcessesCount: number;
  arrivalSource: ProfileFieldWithProvenance<AttributionCategory>;
  joiningReason: ProfileFieldWithProvenance<MotivationGoalCategory>;
  contradictions: string[];
  correctionsApplied: Array<{ fieldName: string; value: string; reason: string; createdAt: string }>;
  relevantHistoryCount: number;
  journey: CustomerJourneyReport;
  motivation: CustomerMotivationProfile;
  attribution: SalesAttributionReport;
  privacyNoteHe: string;
}

/**
 * Builds a unified, strictly masked Customer Profile Intelligence record.
 * - NEVER mixes data between customers (verifies customerRefHash matches conversation phone).
 * - NEVER stores or leaks raw phone numbers or unnecessary sensitive data.
 * - Detects contradictions and distinguishes fresh vs stale data.
 */
export function buildUnifiedCustomerProfile(params: {
  conversationId: string;
  expectedCustomerRefHash?: string;
  messagesOverride?: BiMessageInput[];
  nowMs?: number;
  staleDays?: number;
}): { ok: true; profile: UnifiedCustomerProfile } | { ok: false; code: 'not_found' | 'ownership_mismatch'; reasonHe: string } {
  const nowMs = params.nowMs ?? Date.now();
  const staleMs = (params.staleDays ?? 45) * 86_400_000;

  const conv = db
    .prepare('SELECT id, phone, contact_name, last_message_at, created_at FROM conversations WHERE id = ? LIMIT 1')
    .get(params.conversationId) as
    | { id: string; phone: string; contact_name: string; last_message_at: string | null; created_at: string }
    | undefined;

  if (!conv) {
    return { ok: false, code: 'not_found', reasonHe: 'השיחה לא נמצאה.' };
  }

  const normPhone = normalizePhoneNumber(conv.phone) ?? conv.phone;
  const computedHash = hashCustomerRef(normPhone);
  if (params.expectedCustomerRefHash && params.expectedCustomerRefHash !== computedHash) {
    return {
      ok: false,
      code: 'ownership_mismatch',
      reasonHe: 'ניסיון גישה לפרופיל של לקוח אחר נחסם.',
    };
  }

  const rawMsgs: BiMessageInput[] =
    params.messagesOverride ??
    (
      db
        .prepare(
          `SELECT id, direction, sender_type, content, created_at
           FROM messages WHERE conversation_id = ?
           ORDER BY created_at ASC, rowid ASC LIMIT 120`
        )
        .all(conv.id) as Array<{
        id: string;
        direction: 'inbound' | 'outbound';
        sender_type: 'trainee' | 'bot' | 'trainer';
        content: string;
        created_at: string;
      }>
    ).map((m) => ({
      id: m.id,
      direction: m.direction,
      senderType: m.sender_type,
      content: m.content,
      createdAt: m.created_at,
    }));

  const state = getConversationState(conv.id, normPhone);
  const motivation = extractCustomerMotivation(rawMsgs);
  const attribution = extractSalesAttribution({
    messages: rawMsgs,
    motivation,
    chosenPlan: state?.activePlan ? planLabelHebrew(state.activePlan) : null,
    objectionsRaised: state?.objectionsRaised ?? [],
    trialRequested: Boolean(state?.trialOffered || state?.trialLinkSent),
  });
  const journey = reconstructCustomerJourney({
    messages: rawMsgs,
    nowMs,
  });

  // Read-only lookup of CRM lead / customer / open service / open autonomy processes
  let leadSource: string | null = null;
  let leadStatus: LeadRecord['status'] | null = null;
  if (tableExists('leads')) {
    const lr = db
      .prepare('SELECT source, status FROM leads WHERE conversation_id = ? OR phone = ? ORDER BY updated_at DESC LIMIT 1')
      .get(conv.id, normPhone) as { source: string; status: LeadRecord['status'] } | undefined;
    leadSource = lr?.source ?? null;
    leadStatus = lr?.status ?? null;
  }

  let openServiceRequestsCount = 0;
  if (tableExists('membership_freeze_requests')) {
    const fr = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM membership_freeze_requests
         WHERE customer_phone = ? AND status IN ('pending','pending_approval','approved_pending_manual_action','needs_review')`
      )
      .get(normPhone) as { cnt: number };
    openServiceRequestsCount += fr.cnt;
  }
  if (tableExists('service_tickets')) {
    const tr = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM service_tickets
         WHERE customer_phone = ? AND status NOT IN ('resolved','closed','cancelled')`
      )
      .get(normPhone) as { cnt: number };
    openServiceRequestsCount += tr.cnt;
  }

  let pendingProcessesCount = 0;
  if (tableExists('autonomy_processes')) {
    const pr = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM autonomy_processes
         WHERE conversation_id = ? AND customer_ref_hash = ?
           AND status IN ('pending','in_progress','awaiting_approval','ambiguous_needs_check')
           AND archived_at IS NULL`
      )
      .get(conv.id, computedHash) as { cnt: number };
    pendingProcessesCount = pr.cnt;
  }

  let customerRowStatus: string | null = null;
  if (tableExists('customers')) {
    const cr = db
      .prepare('SELECT status FROM customers WHERE phone = ? LIMIT 1')
      .get(normPhone) as { status: string } | undefined;
    customerRowStatus = cr?.status ?? null;
  }

  const customerStatus = classifyCustomerDynamicType({
    isActiveMember: customerRowStatus === 'active' || state?.customerSegment === 'existing',
    isFormerCustomer: customerRowStatus === 'inactive',
    hasRegistered: leadStatus === 'converted',
    inRegistration: Boolean(state?.trialLinkSent || state?.salesStage === 'joining_request'),
    handoffRequested: Boolean(state?.humanRequestedBefore || state?.awaitingHandoffConfirm),
    hasOpenIssue: openServiceRequestsCount > 0,
    objections: (state?.objectionsRaised ?? []).filter((o): o is ObjectionType =>
      VALID_OBJECTIONS.has(o as ObjectionType)
    ),
    salesStage: state?.salesStage,
    leadStatus,
  });

  // Read-only manager corrections overlay (only if bi_customer_profile_corrections exists!)
  const correctionsApplied: UnifiedCustomerProfile['correctionsApplied'] = [];
  if (isBusinessIntelligenceMigrated(db)) {
    const cRows = db
      .prepare(
        `SELECT field_name, corrected_value, reason, created_at
         FROM bi_customer_profile_corrections
         WHERE customer_ref_hash = ? AND conversation_id = ?
         ORDER BY created_at DESC LIMIT 20`
      )
      .all(computedHash, conv.id) as Array<{
      field_name: string;
      corrected_value: string;
      reason: string;
      created_at: string;
    }>;
    for (const r of cRows) {
      correctionsApplied.push({
        fieldName: sanitizePersistenceText(r.field_name, 40),
        value: sanitizePersistenceText(r.corrected_value, 80),
        reason: sanitizePersistenceText(r.reason, 120),
        createdAt: r.created_at,
      });
    }
  }

  const freshnessOf = (ts: string | null | undefined): 'fresh' | 'stale' | 'unknown' => {
    if (!ts) return 'unknown';
    const ms = Date.parse(ts);
    if (!Number.isFinite(ms)) return 'unknown';
    return nowMs - ms <= staleMs ? 'fresh' : 'stale';
  };

  const contradictions = [...motivation.contradictions];
  if (customerRowStatus === 'active' && leadStatus === 'lost') {
    contradictions.push('סתירה בנתונים: הלקוח מסומן כפעיל בטבלת לקוחות אך כ-lost בטבלת לידים.');
  }
  if (leadSource && attribution.firstTouch.status === 'confirmed' && attribution.firstTouch.channelLabel) {
    const ls = leadSource.toLowerCase();
    const ft = attribution.firstTouch.channelLabel.toLowerCase();
    if (ls !== 'whatsapp' && ls !== 'unknown' && !ft.includes(ls) && !ls.includes(ft)) {
      contradictions.push(`סתירה במקור הגעה: CRM מציין "${sanitizePersistenceText(leadSource, 25)}" אך בשיחה נאמר "${attribution.firstTouch.channelLabel}".`);
    }
  }

  const knownGoals = motivation.goals.filter((g) => g.status !== 'unknown');
  const prefs: string[] = [];
  if (motivation.signals.wantsFixedRoutine) prefs.push('מסגרת קבועה');
  if (motivation.signals.wantsFlexibleHours) prefs.push('גמישות בשעות');
  if (motivation.signals.locationPriority) prefs.push('קרבה ומיקום');
  if (motivation.signals.pricePriority) prefs.push('רגישות למחיר');
  if (motivation.signals.atmosphereTeamPriority) prefs.push('אווירה וצוות');
  if (motivation.signals.trainingFormatPreference === 'personal') prefs.push('אימון אישי');
  if (motivation.signals.trainingFormatPreference === 'group') prefs.push('אימון קבוצתי');

  const lastMsgTs = rawMsgs[rawMsgs.length - 1]?.createdAt ?? conv.last_message_at ?? null;
  const planLabel = state?.activePlan ? planLabelHebrew(state.activePlan) : null;

  return {
    ok: true,
    profile: {
      customerRefHash: computedHash,
      conversationId: conv.id,
      ownershipVerified: true,
      customerStatus,
      goals: {
        value: knownGoals.map((g) => g.category),
        source: knownGoals.length > 0 ? 'conversation_explicit' : 'unknown',
        updatedAt: knownGoals[0]?.last_confirmed_at ?? null,
        freshness: freshnessOf(knownGoals[0]?.last_confirmed_at),
        confidence: knownGoals[0]?.confidence ?? 0,
      },
      preferences: {
        value: prefs,
        source: prefs.length > 0 ? 'conversation_explicit' : 'unknown',
        updatedAt: lastMsgTs,
        freshness: freshnessOf(lastMsgTs),
        confidence: prefs.length > 0 ? 0.85 : 0,
      },
      previousQuestions: attribution.questionsBeforeSignup,
      chosenPlan: {
        value: planLabel,
        source: planLabel ? 'crm_record' : 'unknown',
        updatedAt: conv.last_message_at ?? null,
        freshness: freshnessOf(conv.last_message_at),
        confidence: planLabel ? 0.9 : 0,
      },
      objections: (state?.objectionsRaised ?? []).map((o) => sanitizePersistenceText(o, 50)),
      openServiceRequestsCount,
      pendingProcessesCount,
      arrivalSource: {
        value: attribution.firstTouch.category,
        source: attribution.firstTouch.status === 'confirmed' ? 'conversation_explicit' : leadSource ? 'crm_record' : 'unknown',
        updatedAt: attribution.firstTouch.last_confirmed_at,
        freshness: freshnessOf(attribution.firstTouch.last_confirmed_at),
        confidence: attribution.firstTouch.confidence,
      },
      joiningReason: {
        value: motivation.primaryGoal.category,
        source: motivation.primaryGoal.status !== 'unknown' ? 'conversation_explicit' : 'unknown',
        updatedAt: motivation.primaryGoal.last_confirmed_at,
        freshness: freshnessOf(motivation.primaryGoal.last_confirmed_at),
        confidence: motivation.primaryGoal.confidence,
      },
      contradictions,
      correctionsApplied,
      relevantHistoryCount: rawMsgs.length,
      journey,
      motivation,
      attribution,
      privacyNoteHe: 'פרופיל ממוסך לקריאה בלבד — ללא חשיפת מספרי טלפון או מידע רפואי רגיש שלא צוין במפורש.',
    },
  };
}

