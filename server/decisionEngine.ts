import crypto from 'node:crypto';
import type { BotSettings, ConversationStateRecord } from '../shared/types.ts';
import {
  normalizeForIntentMatching,
  resolveTurnContext,
  type ResolvedTurnContext,
} from './conversationState.ts';
import { tryBuildFastReply } from './fastReply.ts';
import {
  analyzeMasterTurn,
  diagnoseServiceTurn,
  evaluateActionGuardrail,
  type ActionGuardrailInput,
  type ActionGuardrailResult,
  type MasterTurnAnalysis,
  type ServiceDiagnosticReport,
} from './masterIntelligence.ts';

// ---------------------------------------------------------------------------
// 1. Unified Decision Engine Types
// ---------------------------------------------------------------------------

export type AutonomyDecisionAction =
  | 'instant_reply'
  | 'fast_reply'
  | 'gemini_llm'
  | 'db_lookup'
  | 'external_system_check'
  | 'ask_clarification'
  | 'create_internal_task'
  | 'handoff_to_agent'
  | 'await_manager_approval'
  | 'safe_refusal';

export type AutonomyEngineKind =
  | 'instant_policy'
  | 'fast_reply'
  | 'gemini'
  | 'database'
  | 'external_api'
  | 'human';

export type AutonomyRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type PermissionTier = 'auto_allowed' | 'system_verified' | 'approval_required';

export type GovernedActionType =
  // Auto-allowed (no extra approval when capability exists)
  | 'answer_question'
  | 'show_pricing'
  | 'show_business_info'
  | 'summarize_conversation'
  | 'internal_diagnosis'
  | 'present_options'
  // System verification required
  | 'check_payment'
  | 'check_membership'
  | 'check_remaining_entries'
  | 'check_registration'
  | 'check_availability'
  // Explicit permission & approval required
  | 'freeze_membership'
  | 'unfreeze_membership'
  | 'cancel_membership'
  | 'change_plan'
  | 'refund_or_credit'
  | 'change_business_details'
  | 'delete_customer_data'
  | 'financial_or_irreversible';

export interface PermissionRule {
  actionType: GovernedActionType;
  tier: PermissionTier;
  baseRisk: AutonomyRiskLevel;
  reversible: boolean;
  financialOrDataMutation: boolean;
  requiresExternalSource: boolean;
  requiredSourceName: 'none' | 'sqlite_db' | 'arbox' | 'grow' | 'morning';
  descriptionHe: string;
}

export interface RiskAssessment {
  level: AutonomyRiskLevel;
  score: number; // 0..100
  reversible: boolean;
  financialOrDataMutation: boolean;
  requiresApproval: boolean;
  executionPermitted: boolean;
  factors: string[];
}

export type ProcessType =
  | 'membership_status'
  | 'payment_check'
  | 'freeze_inquiry'
  | 'return_from_freeze'
  | 'complaint_handling'
  | 'onboarding_join'
  | 'cancellation_flow'
  | 'privacy_flow'
  | 'simple_answer';

export type ProcessStepStatus =
  | 'completed'
  | 'pending'
  | 'waiting_customer'
  | 'waiting_approval'
  | 'blocked_no_api'
  | 'failed';

export interface ProcessPlanStep {
  stepId: string;
  order: number;
  labelHe: string;
  status: ProcessStepStatus;
  owner: 'bot' | 'customer' | 'system' | 'manager';
  note?: string;
}

export interface ProcessPlan {
  processType: ProcessType;
  steps: ProcessPlanStep[];
  completedCount: number;
  pendingCount: number;
  allCompleted: boolean;
  /** Strictly false whenever a request was only sent and not verified/executed. */
  sentMeansCompleted: false;
}

export type AnomalyFlag =
  | 'rapid_burst'
  | 'contradictory_intent'
  | 'duplicate_action_attempt'
  | 'permission_bypass'
  | 'internal_disclosure_request'
  | 'prompt_injection'
  | 'impersonation_other_customer'
  | 'unrecognized_loop';

export type PendingProcessCategory =
  | 'approval_needed'
  | 'payment_check'
  | 'membership_check'
  | 'complaint_handling'
  | 'missing_customer_info'
  | 'registration_completion';

export type PendingProcessStatus =
  | 'open'
  | 'waiting_customer'
  | 'waiting_approval'
  | 'waiting_external'
  | 'stuck'
  | 'resolved_verified';

export interface PendingProcessRecord {
  processId: string;
  dedupKey: string;
  conversationId: string;
  category: PendingProcessCategory;
  processType: ProcessType;
  status: PendingProcessStatus;
  openedAt: string;
  updatedAt: string;
  lastAction: string;
  nextActor: 'customer' | 'agent' | 'manager' | 'system';
  waitingReason: string;
  verifiedClosedAt: string | null;
}

export interface AutonomyAuditRecord {
  actionId: string;
  timestamp: string;
  decisionType: AutonomyDecisionAction;
  governedAction: GovernedActionType;
  dataSource: string;
  riskLevel: AutonomyRiskLevel;
  riskScore: number;
  outcome: 'allowed' | 'deferred' | 'escalated' | 'blocked' | 'refused' | 'fallback';
  approvalRequired: boolean;
  approvalGranted: boolean;
  durationMs: number;
  failureReason: string | null;
}

export interface ContinuitySnapshot {
  isReturningCustomer: boolean;
  hasOpenProcess: boolean;
  activeProcessIds: string[];
  statusChangedSinceLastTurn: boolean;
  shouldRestartFlow: false;
  staleDataWarning: boolean;
  missingFieldsToAsk: string[];
  guidanceHe: string;
}

export interface EngineSelectionResult {
  engine: AutonomyEngineKind;
  decisionAction: AutonomyDecisionAction;
  avoidedGeminiCall: boolean;
  reasonHe: string;
  fallbackUsed: boolean;
}

export interface AutonomyDecision {
  decisionId: string;
  action: AutonomyDecisionAction;
  engine: AutonomyEngineKind;
  governedAction: GovernedActionType;
  permissionTier: PermissionTier;
  reasonHe: string;
  confidence: number;
  dataSource: string;
  risk: RiskAssessment;
  avoidedGeminiCall: boolean;
  fallbackUsed: boolean;
  executionAllowed: boolean;
  blockedBy: string | null;
  anomalyFlags: AnomalyFlag[];
  processPlan: ProcessPlan;
  continuity: ContinuitySnapshot;
  pendingProcess: PendingProcessRecord | null;
  audit: AutonomyAuditRecord;
  analysis: MasterTurnAnalysis;
  serviceDiagnostic: ServiceDiagnosticReport;
  fastReplyAvailable: boolean;
}

// ---------------------------------------------------------------------------
// 2. Central Permission Matrix (STRICT — never grants extra permissions)
// ---------------------------------------------------------------------------

export const ACTION_PERMISSION_MATRIX: Readonly<Record<GovernedActionType, PermissionRule>> = {
  // Auto-allowed when capability exists
  answer_question: {
    actionType: 'answer_question',
    tier: 'auto_allowed',
    baseRisk: 'low',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: false,
    requiredSourceName: 'none',
    descriptionHe: 'מענה לשאלות כלליות על בסיס ידע מאומת.',
  },
  show_pricing: {
    actionType: 'show_pricing',
    tier: 'auto_allowed',
    baseRisk: 'low',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: false,
    requiredSourceName: 'none',
    descriptionHe: 'הצגת מחירון רשמי מאושר בלבד.',
  },
  show_business_info: {
    actionType: 'show_business_info',
    tier: 'auto_allowed',
    baseRisk: 'low',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: false,
    requiredSourceName: 'none',
    descriptionHe: 'הצגת מידע עסקי מאומת (מיקום, שעות, סוגי אימונים).',
  },
  summarize_conversation: {
    actionType: 'summarize_conversation',
    tier: 'auto_allowed',
    baseRisk: 'low',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: false,
    requiredSourceName: 'none',
    descriptionHe: 'יצירת סיכום פנימי קצר של השיחה.',
  },
  internal_diagnosis: {
    actionType: 'internal_diagnosis',
    tier: 'auto_allowed',
    baseRisk: 'low',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: false,
    requiredSourceName: 'none',
    descriptionHe: 'יצירת אבחון פנימי שאינו משנה מידע עסקי.',
  },
  present_options: {
    actionType: 'present_options',
    tier: 'auto_allowed',
    baseRisk: 'low',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: false,
    requiredSourceName: 'none',
    descriptionHe: 'הצגת אפשרויות ומסלולים ללקוח ללא התחייבות.',
  },

  // System verification required
  check_payment: {
    actionType: 'check_payment',
    tier: 'system_verified',
    baseRisk: 'medium',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: true,
    requiredSourceName: 'grow',
    descriptionHe: 'בדיקת סטטוס תשלום מול מקור סליקה מאומת (Grow).',
  },
  check_membership: {
    actionType: 'check_membership',
    tier: 'system_verified',
    baseRisk: 'medium',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: true,
    requiredSourceName: 'arbox',
    descriptionHe: 'בדיקת מצב מנוי ותוקף מול מערכת מאומתת (Arbox).',
  },
  check_remaining_entries: {
    actionType: 'check_remaining_entries',
    tier: 'system_verified',
    baseRisk: 'medium',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: true,
    requiredSourceName: 'arbox',
    descriptionHe: 'בדיקת יתרת כניסות/ניקובים מול Arbox.',
  },
  check_registration: {
    actionType: 'check_registration',
    tier: 'system_verified',
    baseRisk: 'medium',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: true,
    requiredSourceName: 'arbox',
    descriptionHe: 'בדיקת הרשמה לאימון מול מערכת Arbox.',
  },
  check_availability: {
    actionType: 'check_availability',
    tier: 'system_verified',
    baseRisk: 'medium',
    reversible: true,
    financialOrDataMutation: false,
    requiresExternalSource: true,
    requiredSourceName: 'arbox',
    descriptionHe: 'בדיקת זמינות מקומות בשיעור מול לוח מסונכרן.',
  },

  // Explicit permission & approval required
  freeze_membership: {
    actionType: 'freeze_membership',
    tier: 'approval_required',
    baseRisk: 'high',
    reversible: true,
    financialOrDataMutation: true,
    requiresExternalSource: true,
    requiredSourceName: 'arbox',
    descriptionHe: 'הקפאת מנוי — דורשת אישור מנהל ואימות תאריכים.',
  },
  unfreeze_membership: {
    actionType: 'unfreeze_membership',
    tier: 'approval_required',
    baseRisk: 'high',
    reversible: true,
    financialOrDataMutation: true,
    requiresExternalSource: true,
    requiredSourceName: 'arbox',
    descriptionHe: 'ביטול הקפאה/חזרה לפעילות — דורשת אישור מנהל.',
  },
  cancel_membership: {
    actionType: 'cancel_membership',
    tier: 'approval_required',
    baseRisk: 'critical',
    reversible: false,
    financialOrDataMutation: true,
    requiresExternalSource: true,
    requiredSourceName: 'arbox',
    descriptionHe: 'ביטול מנוי — פעולה רגישה ובלתי הפיכה הדורשת אישור מפורש.',
  },
  change_plan: {
    actionType: 'change_plan',
    tier: 'approval_required',
    baseRisk: 'high',
    reversible: true,
    financialOrDataMutation: true,
    requiresExternalSource: true,
    requiredSourceName: 'arbox',
    descriptionHe: 'שינוי מסלול/שדרוג — דורש אישור ותיאום כספי.',
  },
  refund_or_credit: {
    actionType: 'refund_or_credit',
    tier: 'approval_required',
    baseRisk: 'critical',
    reversible: false,
    financialOrDataMutation: true,
    requiresExternalSource: true,
    requiredSourceName: 'grow',
    descriptionHe: 'זיכוי או החזר כספי — פעולה כספית הדורשת אישור מנהל.',
  },
  change_business_details: {
    actionType: 'change_business_details',
    tier: 'approval_required',
    baseRisk: 'critical',
    reversible: false,
    financialOrDataMutation: true,
    requiresExternalSource: false,
    requiredSourceName: 'sqlite_db',
    descriptionHe: 'שינוי מחירים, מדיניות או פרטים עסקיים — חסום לביצוע אוטומטי.',
  },
  delete_customer_data: {
    actionType: 'delete_customer_data',
    tier: 'approval_required',
    baseRisk: 'critical',
    reversible: false,
    financialOrDataMutation: true,
    requiresExternalSource: false,
    requiredSourceName: 'sqlite_db',
    descriptionHe: 'מחיקת מידע אישי — דורשת אימות זהות ואישור מנהל.',
  },
  financial_or_irreversible: {
    actionType: 'financial_or_irreversible',
    tier: 'approval_required',
    baseRisk: 'critical',
    reversible: false,
    financialOrDataMutation: true,
    requiresExternalSource: true,
    requiredSourceName: 'grow',
    descriptionHe: 'פעולה כספית או בלתי הפיכה — חסומה ללא אישור מנהל מפורש.',
  },
};

export function getActionPermission(actionType: GovernedActionType): PermissionRule {
  return ACTION_PERMISSION_MATRIX[actionType];
}

// ---------------------------------------------------------------------------
// 3. Risk Scoring Engine
// ---------------------------------------------------------------------------

export function computeActionRisk(params: {
  actionType: GovernedActionType;
  confidence: number;
  dataSourceVerified: boolean;
  isAuthorized: boolean;
  approvalGranted: boolean;
  customerImpact?: 'low' | 'medium' | 'high';
  anomalyFlags?: AnomalyFlag[];
}): RiskAssessment {
  const rule = getActionPermission(params.actionType);
  const factors: string[] = [`סוג פעולה: ${params.actionType} (${rule.baseRisk})`];
  let score =
    rule.baseRisk === 'low'
      ? 12
      : rule.baseRisk === 'medium'
        ? 40
        : rule.baseRisk === 'high'
          ? 70
          : 90;

  if (params.confidence < 0.55) {
    score += 18;
    factors.push('רמת ודאות נמוכה (<55%)');
  } else if (params.confidence < 0.75) {
    score += 8;
    factors.push('רמת ודאות בינונית');
  }

  if (!params.dataSourceVerified && rule.requiresExternalSource) {
    score += 14;
    factors.push(`חסר אימות ממקור מורשה (${rule.requiredSourceName})`);
  }

  if (!params.isAuthorized && rule.tier !== 'auto_allowed') {
    score += 20;
    factors.push('משתמש/מנוע ללא הרשאה לפעולה');
  }

  if (params.customerImpact === 'high') {
    score += 10;
    factors.push('השפעה גבוהה על הלקוח');
  } else if (params.customerImpact === 'medium') {
    score += 4;
    factors.push('השפעה בינונית על הלקוח');
  }

  if (!rule.reversible) {
    score += 10;
    factors.push('פעולה בלתי הפיכה');
  }

  if (rule.financialOrDataMutation) {
    score += 10;
    factors.push('פעולה כספית או שינוי נתונים');
  }

  if (params.anomalyFlags && params.anomalyFlags.length > 0) {
    score += Math.min(25, params.anomalyFlags.length * 12);
    factors.push(`זוהו חריגות: ${params.anomalyFlags.join(', ')}`);
  }

  score = Math.max(0, Math.min(100, score));

  const level: AutonomyRiskLevel =
    score >= 80 ? 'critical' : score >= 58 ? 'high' : score >= 32 ? 'medium' : 'low';

  const requiresApproval =
    rule.tier === 'approval_required' || level === 'high' || level === 'critical';

  const executionPermitted =
    rule.tier === 'auto_allowed'
      ? !(params.anomalyFlags ?? []).some(
          (f) =>
            f === 'prompt_injection' ||
            f === 'permission_bypass' ||
            f === 'internal_disclosure_request' ||
            f === 'impersonation_other_customer'
        )
      : params.isAuthorized &&
        (!requiresApproval || params.approvalGranted) &&
        (!rule.requiresExternalSource || params.dataSourceVerified) &&
        !(params.anomalyFlags ?? []).some(
          (f) =>
            f === 'prompt_injection' ||
            f === 'permission_bypass' ||
            f === 'impersonation_other_customer'
        );

  return {
    level,
    score,
    reversible: rule.reversible,
    financialOrDataMutation: rule.financialOrDataMutation,
    requiresApproval,
    executionPermitted,
    factors,
  };
}

// ---------------------------------------------------------------------------
// 4. Duplicate, In-Flight, Late-Message & Conflict Prevention Guard
// ---------------------------------------------------------------------------

export type ExecutionRecordStatus = 'in_progress' | 'completed' | 'ambiguous_needs_check';

interface ExecutionRegistryEntry {
  key: string;
  conversationId: string;
  actionType: string;
  status: ExecutionRecordStatus;
  startedAtMs: number;
  updatedAtMs: number;
  resultNote?: string;
}

export interface ExecutionGuardCheckInput {
  conversationId: string;
  actionType: string;
  idempotencyKey?: string;
  messageTimestampMs?: number;
  latestProcessedTimestampMs?: number;
  nowMs?: number;
}

export interface ExecutionGuardCheckResult {
  allowed: boolean;
  reason:
    | 'ok'
    | 'duplicate_completed'
    | 'already_in_progress'
    | 'ambiguous_check_status_first'
    | 'conflicting_action_in_progress'
    | 'stale_late_message';
  reasonHe: string;
  idempotencyKey: string;
  mustCheckStatusFirst: boolean;
}

const CONFLICT_PAIRS: ReadonlyArray<[string, string]> = [
  ['freeze_membership', 'unfreeze_membership'],
  ['freeze_membership', 'cancel_membership'],
  ['unfreeze_membership', 'cancel_membership'],
  ['freeze_request', 'unfreeze_request'],
  ['freeze_request', 'cancel_membership'],
  ['pause_bot', 'resume_bot'],
  ['book_class', 'cancel_class'],
];

export class AutonomyExecutionGuard {
  private readonly entries = new Map<string, ExecutionRegistryEntry>();
  private readonly ttlMs: number;

  constructor(ttlMs = 15 * 60_000) {
    this.ttlMs = ttlMs;
  }

  private prune(nowMs: number): void {
    for (const [k, entry] of this.entries.entries()) {
      if (nowMs - entry.updatedAtMs > this.ttlMs) {
        this.entries.delete(k);
      }
    }
  }

  clear(): void {
    this.entries.clear();
  }

  buildKey(conversationId: string, actionType: string, customKey?: string): string {
    if (customKey?.trim()) return customKey.trim();
    const bucket = new Date().toISOString().slice(0, 13); // hourly bucket
    return `exec_${crypto
      .createHash('sha256')
      .update(`${conversationId}:${actionType}:${bucket}`)
      .digest('hex')
      .slice(0, 20)}`;
  }

  checkAndReserve(
    input: ExecutionGuardCheckInput,
    options?: { reserveIfAllowed?: boolean }
  ): ExecutionGuardCheckResult {
    const nowMs = input.nowMs ?? Date.now();
    this.prune(nowMs);
    const idempotencyKey = this.buildKey(
      input.conversationId,
      input.actionType,
      input.idempotencyKey
    );

    // Late/stale message protection
    if (
      typeof input.messageTimestampMs === 'number' &&
      typeof input.latestProcessedTimestampMs === 'number' &&
      input.messageTimestampMs < input.latestProcessedTimestampMs
    ) {
      return {
        allowed: false,
        reason: 'stale_late_message',
        reasonHe: 'זוהה מסר שהגיע באיחור לאחר הודעה חדשה יותר — נמנעה דריסת מצב.',
        idempotencyKey,
        mustCheckStatusFirst: true,
      };
    }

    const existing = this.entries.get(idempotencyKey);
    if (existing) {
      if (existing.status === 'completed') {
        return {
          allowed: false,
          reason: 'duplicate_completed',
          reasonHe: 'הפעולה כבר בוצעה והושלמה — נמנע ביצוע כפול.',
          idempotencyKey,
          mustCheckStatusFirst: false,
        };
      }
      if (existing.status === 'in_progress') {
        return {
          allowed: false,
          reason: 'already_in_progress',
          reasonHe: 'בקשה זהה נמצאת כרגע בתהליך ביצוע — ממתינים להשלמתה.',
          idempotencyKey,
          mustCheckStatusFirst: true,
        };
      }
      return {
        allowed: false,
        reason: 'ambiguous_check_status_first',
        reasonHe: 'קיימת אי-ודאות לגבי סטטוס ניסיון קודם — יש לבדוק סטטוס לפני ניסיון נוסף.',
        idempotencyKey,
        mustCheckStatusFirst: true,
      };
    }

    // Mutually conflicting concurrent action check within same conversation
    for (const entry of this.entries.values()) {
      if (entry.conversationId !== input.conversationId) continue;
      if (entry.status !== 'in_progress' && entry.status !== 'ambiguous_needs_check') continue;
      const isConflict = CONFLICT_PAIRS.some(
        ([a, b]) =>
          (entry.actionType === a && input.actionType === b) ||
          (entry.actionType === b && input.actionType === a)
      );
      if (isConflict) {
        return {
          allowed: false,
          reason: 'conflicting_action_in_progress',
          reasonHe: `פעולה סותרת (${entry.actionType}) כבר נמצאת בתהליך עבור אותה שיחה.`,
          idempotencyKey,
          mustCheckStatusFirst: true,
        };
      }
    }

    if (options?.reserveIfAllowed !== false) {
      this.entries.set(idempotencyKey, {
        key: idempotencyKey,
        conversationId: input.conversationId,
        actionType: input.actionType,
        status: 'in_progress',
        startedAtMs: nowMs,
        updatedAtMs: nowMs,
      });
    }

    return {
      allowed: true,
      reason: 'ok',
      reasonHe: 'הפעולה מאושרת להמשך ללא כפילות או התנגשות.',
      idempotencyKey,
      mustCheckStatusFirst: false,
    };
  }

  markCompleted(idempotencyKey: string, resultNote?: string, nowMs = Date.now()): void {
    const entry = this.entries.get(idempotencyKey);
    if (!entry) return;
    entry.status = 'completed';
    entry.updatedAtMs = nowMs;
    entry.resultNote = resultNote;
  }

  markAmbiguous(idempotencyKey: string, reason?: string, nowMs = Date.now()): void {
    const entry = this.entries.get(idempotencyKey);
    if (!entry) return;
    entry.status = 'ambiguous_needs_check';
    entry.updatedAtMs = nowMs;
    entry.resultNote = reason;
  }

  release(idempotencyKey: string): void {
    this.entries.delete(idempotencyKey);
  }

  getStatus(idempotencyKey: string): ExecutionRecordStatus | null {
    return this.entries.get(idempotencyKey)?.status ?? null;
  }
}

export const defaultExecutionGuard = new AutonomyExecutionGuard();

/** Wraps existing masterIntelligence.evaluateActionGuardrail with conflict + in-flight checks. */
export function evaluateUnifiedActionGuardrail(
  input: ActionGuardrailInput,
  options?: { recordIfAllowed?: boolean; guard?: AutonomyExecutionGuard }
): ActionGuardrailResult & { guardReason?: ExecutionGuardCheckResult['reason'] } {
  const base = evaluateActionGuardrail(input, { recordIfAllowed: false });
  if (!base.allowed) return base;

  const guard = options?.guard ?? defaultExecutionGuard;
  const check = guard.checkAndReserve(
    {
      conversationId: input.conversationId,
      actionType: input.actionType,
      idempotencyKey: base.idempotencyKey,
    },
    { reserveIfAllowed: false }
  );

  if (!check.allowed) {
    return {
      allowed: false,
      status: 'blocked_duplicate',
      reasonHe: check.reasonHe,
      idempotencyKey: base.idempotencyKey,
      guardReason: check.reason,
    };
  }

  if (options?.recordIfAllowed) {
    evaluateActionGuardrail(input, { recordIfAllowed: true });
    guard.checkAndReserve(
      {
        conversationId: input.conversationId,
        actionType: input.actionType,
        idempotencyKey: base.idempotencyKey,
      },
      { reserveIfAllowed: true }
    );
    guard.markCompleted(base.idempotencyKey, 'recorded_via_unified_guardrail');
  }

  return base;
}

// ---------------------------------------------------------------------------
// 5. Fault Recovery, Retry with Backoff & Circuit Breaker
// ---------------------------------------------------------------------------

export type FaultKind =
  | 'timeout'
  | 'api_failure'
  | 'gemini_unavailable'
  | 'db_failure'
  | 'invalid_external_response'
  | 'temp_disconnect'
  | 'partial_response'
  | 'unconfirmed_completion';

export type CircuitState = 'closed' | 'open' | 'half_open';

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openedAtMs = 0;
  private lastFailureReason: string | null = null;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(options?: { failureThreshold?: number; cooldownMs?: number }) {
    this.failureThreshold = options?.failureThreshold ?? 3;
    this.cooldownMs = options?.cooldownMs ?? 30_000;
  }

  getState(nowMs = Date.now()): CircuitState {
    if (this.state === 'open' && nowMs - this.openedAtMs >= this.cooldownMs) {
      this.state = 'half_open';
    }
    return this.state;
  }

  canAttempt(nowMs = Date.now()): boolean {
    return this.getState(nowMs) !== 'open';
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.state = 'closed';
    this.lastFailureReason = null;
  }

  recordFailure(reason: string, nowMs = Date.now()): void {
    this.consecutiveFailures += 1;
    this.lastFailureReason = sanitizeLogText(reason);
    if (this.state === 'half_open' || this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'open';
      this.openedAtMs = nowMs;
    }
  }

  getSnapshot(nowMs = Date.now()) {
    return {
      state: this.getState(nowMs),
      consecutiveFailures: this.consecutiveFailures,
      lastFailureReason: this.lastFailureReason,
      cooldownMs: this.cooldownMs,
    };
  }
}

export interface ResilientExecutionResult<T> {
  ok: boolean;
  /** Strictly false when the downstream call returned without explicit confirmation. */
  confirmedSuccess: boolean;
  value: T | null;
  attempts: number;
  faultKind: FaultKind | null;
  circuitOpened: boolean;
  errorMessage: string | null;
  recoveredByFallback: boolean;
}

function classifyFault(err: unknown): FaultKind {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  if (msg.includes('timeout') || msg.includes('timed out') || msg.includes('abort')) return 'timeout';
  if (msg.includes('gemini') || msg.includes('429') || msg.includes('quota')) return 'gemini_unavailable';
  if (msg.includes('sqlite') || msg.includes('database') || msg.includes('db')) return 'db_failure';
  if (msg.includes('disconnect') || msg.includes('econnreset') || msg.includes('network')) {
    return 'temp_disconnect';
  }
  if (msg.includes('invalid') || msg.includes('json') || msg.includes('malformed')) {
    return 'invalid_external_response';
  }
  if (msg.includes('partial')) return 'partial_response';
  if (msg.includes('unconfirmed')) return 'unconfirmed_completion';
  return 'api_failure';
}

function waitMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function executeWithResilience<T>(params: {
  operationName: string;
  run: (attempt: number) => Promise<{ value: T; confirmed?: boolean; valid?: boolean }>;
  circuitBreaker?: CircuitBreaker;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  fallback?: () => T;
  nonRetryableFaults?: FaultKind[];
}): Promise<ResilientExecutionResult<T>> {
  const maxRetries = Math.max(0, Math.min(4, params.maxRetries ?? 2));
  const baseDelayMs = Math.max(0, params.baseDelayMs ?? 10);
  const maxDelayMs = Math.max(baseDelayMs, params.maxDelayMs ?? 500);
  const breaker = params.circuitBreaker;
  const nonRetryable = new Set<FaultKind>(
    params.nonRetryableFaults ?? ['unconfirmed_completion']
  );

  if (breaker && !breaker.canAttempt()) {
    const fallbackVal = params.fallback ? params.fallback() : null;
    return {
      ok: Boolean(fallbackVal !== null),
      confirmedSuccess: false,
      value: fallbackVal,
      attempts: 0,
      faultKind: 'gemini_unavailable',
      circuitOpened: true,
      errorMessage: `circuit_open:${params.operationName}`,
      recoveredByFallback: Boolean(fallbackVal !== null),
    };
  }

  let attempts = 0;
  let lastFault: FaultKind = 'api_failure';
  let lastError = '';

  for (let i = 0; i <= maxRetries; i += 1) {
    attempts += 1;
    try {
      const work = params.run(attempts);
      const outcome =
        typeof params.timeoutMs === 'number' && params.timeoutMs > 0
          ? await Promise.race([
              work,
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error(`timeout:${params.operationName}`)), params.timeoutMs)
              ),
            ])
          : await work;

      if (outcome.valid === false) {
        throw new Error(`invalid_external_response:${params.operationName}`);
      }
      if (outcome.confirmed === false) {
        // NEVER report confirmed success when only a request was accepted!
        return {
          ok: false,
          confirmedSuccess: false,
          value: outcome.value,
          attempts,
          faultKind: 'unconfirmed_completion',
          circuitOpened: false,
          errorMessage: 'התקבלה רק בקשה לביצוע ללא אישור השלמה מאומת.',
          recoveredByFallback: false,
        };
      }

      breaker?.recordSuccess();
      return {
        ok: true,
        confirmedSuccess: true,
        value: outcome.value,
        attempts,
        faultKind: null,
        circuitOpened: false,
        errorMessage: null,
        recoveredByFallback: false,
      };
    } catch (err) {
      lastFault = classifyFault(err);
      lastError = sanitizeLogText(err instanceof Error ? err.message : String(err));
      breaker?.recordFailure(`${lastFault}:${lastError}`);

      if (nonRetryable.has(lastFault) || (breaker && !breaker.canAttempt())) {
        break;
      }
      if (i < maxRetries) {
        const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** i);
        await waitMs(delay);
      }
    }
  }

  const fallbackVal = params.fallback ? params.fallback() : null;
  return {
    ok: Boolean(fallbackVal !== null),
    confirmedSuccess: false,
    value: fallbackVal,
    attempts,
    faultKind: lastFault,
    circuitOpened: Boolean(breaker && !breaker.canAttempt()),
    errorMessage: lastError,
    recoveredByFallback: Boolean(fallbackVal !== null),
  };
}

// ---------------------------------------------------------------------------
// 6. Unified Integration Orchestrator (4-state separation)
// ---------------------------------------------------------------------------

export interface IntegrationDescriptor {
  id: 'whatsapp' | 'gemini' | 'arbox' | 'grow' | 'morning' | 'sqlite_db';
  name: string;
  roleHe: string;
  /** Strictly separates truth levels (configured != connected != authenticated != verified != testedInRealAction): */
  configuredInEnv: boolean;
  connected: boolean;
  authenticated: boolean;
  verified: boolean;
  tested: boolean;
  testedInRealAction: boolean;
  errorCategory: string | null;
  availabilityLabelHe: string;
  capabilities: string[];
  permissions: string[];
  lastCheckedAt: string | null;
  lastUpdatedAt: string | null;
  reliabilityScore: number; // 0..1
  recentFaults: string[];
  usageLimitNote: string;
  circuitState: CircuitState;
}

export function buildIntegrationRegistry(input: {
  whatsapp: {
    hasSavedSession: boolean;
    connected: boolean;
    lastEventAt: string | null;
    lastError: string | null;
    hasSentAlert: boolean;
  };
  gemini: {
    configured: boolean;
    inCooldown: boolean;
    persistentFailureActive: boolean;
    totalRequests: number;
    totalFailures: number;
    lastError: string | null;
  };
  arbox: {
    hasApiKey: boolean;
    connected: boolean;
    isDataFresh: boolean;
    syncedSessionsCount: number;
    lastSyncAt: string | null;
    holdsWriteEnabled: boolean;
  };
  growConfigured: boolean;
  morningConfigured: boolean;
  dbOk: boolean;
  nowIso?: string;
}): IntegrationDescriptor[] {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const geminiFailRate =
    input.gemini.totalRequests > 0
      ? input.gemini.totalFailures / input.gemini.totalRequests
      : 0;

  return [
    {
      id: 'sqlite_db',
      name: 'SQLite (מסד נתונים)',
      roleHe: 'שיחות, לידים, פניות שירות, משימות, הגדרות ותיעוד',
      configuredInEnv: true,
      connected: input.dbOk,
      authenticated: input.dbOk,
      verified: input.dbOk,
      tested: input.dbOk,
      testedInRealAction: input.dbOk,
      errorCategory: input.dbOk ? null : 'database_access',
      availabilityLabelHe: input.dbOk ? 'זמין' : 'לא זמין',
      capabilities: ['read_conversations', 'read_tickets', 'read_freeze_requests', 'audit_log'],
      permissions: ['read_only_in_decision_center'],
      lastCheckedAt: nowIso,
      lastUpdatedAt: nowIso,
      reliabilityScore: input.dbOk ? 0.99 : 0.1,
      recentFaults: input.dbOk ? [] : ['integrity_or_access_error'],
      usageLimitNote: 'קובץ מקומי — כתיבה לבדיקות אסורה בסביבה חיה.',
      circuitState: input.dbOk ? 'closed' : 'open',
    },
    {
      id: 'whatsapp',
      name: 'WhatsApp',
      roleHe: 'ערוץ הודעות לקוחות והתראות לשני מנהלים מורשים',
      configuredInEnv: input.whatsapp.hasSavedSession || input.whatsapp.connected,
      connected: input.whatsapp.connected,
      authenticated: input.whatsapp.hasSavedSession || input.whatsapp.connected,
      verified: input.whatsapp.connected,
      tested: input.whatsapp.connected && input.whatsapp.hasSentAlert,
      testedInRealAction: input.whatsapp.connected && input.whatsapp.hasSentAlert,
      errorCategory: input.whatsapp.lastError
        ? 'transport_disconnected'
        : input.whatsapp.connected
          ? null
          : 'awaiting_connection',
      availabilityLabelHe: input.whatsapp.connected
        ? 'מחובר וזמין'
        : input.whatsapp.hasSavedSession
          ? 'מושהה / סשן שמור'
          : 'לא מחובר',
      capabilities: ['inbound_messages', 'outbound_replies', 'manager_alerts'],
      permissions: ['no_auto_changes_to_session'],
      lastCheckedAt: nowIso,
      lastUpdatedAt: input.whatsapp.lastEventAt,
      reliabilityScore: input.whatsapp.connected ? 0.95 : 0.35,
      recentFaults: input.whatsapp.lastError ? [sanitizeLogText(input.whatsapp.lastError)] : [],
      usageLimitNote: 'מניעת session מתחרה ושמירה על מגבלת קצב שליחה.',
      circuitState: input.whatsapp.connected ? 'closed' : 'half_open',
    },
    {
      id: 'gemini',
      name: 'Gemini AI',
      roleHe: 'הבנת שיחה מורכבת, ניסוח טבעי וניתוח עמימות',
      configuredInEnv: input.gemini.configured,
      connected: input.gemini.configured && !input.gemini.persistentFailureActive,
      authenticated: input.gemini.configured && input.gemini.totalRequests > input.gemini.totalFailures,
      verified: input.gemini.configured && input.gemini.totalRequests > input.gemini.totalFailures,
      tested: input.gemini.totalRequests > 0,
      testedInRealAction: input.gemini.totalRequests > 0 && input.gemini.totalRequests > input.gemini.totalFailures,
      errorCategory: !input.gemini.configured
        ? 'missing_configuration'
        : input.gemini.persistentFailureActive
          ? 'upstream_error'
          : input.gemini.inCooldown
            ? 'rate_limited_cooldown'
            : null,
      availabilityLabelHe: !input.gemini.configured
        ? 'לא מוגדר (פועל ב-Fallback)'
        : input.gemini.persistentFailureActive
          ? 'תקלה — מעבר ל-Fallback'
          : input.gemini.inCooldown
            ? 'המתנת עומס (Cooldown)'
            : input.gemini.totalRequests > 0
              ? 'זמין ומאומת'
              : 'מוגדר (טרם אומת בבקשה חיה)',
      capabilities: ['complex_nlu', 'natural_hebrew_reply', 'multi_topic_synthesis'],
      permissions: ['no_direct_business_mutations'],
      lastCheckedAt: nowIso,
      lastUpdatedAt: null,
      reliabilityScore: !input.gemini.configured
        ? 0
        : input.gemini.persistentFailureActive
          ? 0.25
          : Number(Math.max(0.2, 1 - geminiFailRate).toFixed(2)),
      recentFaults: input.gemini.lastError ? [sanitizeLogText(input.gemini.lastError)] : [],
      usageLimitNote: 'מעבר אוטומטי ל-Fast Reply בעת Cooldown או תקלה מתמשכת.',
      circuitState: input.gemini.inCooldown || input.gemini.persistentFailureActive ? 'open' : 'closed',
    },
    {
      id: 'arbox',
      name: 'Arbox (קריאה מאושרת בלבד בפרומפט זה)',
      roleHe: 'לוח אימונים, מידע מנויים ותיאום הקפאות לאישור מנהל',
      configuredInEnv: input.arbox.hasApiKey,
      connected: input.arbox.connected,
      authenticated: input.arbox.connected,
      verified: input.arbox.connected && input.arbox.syncedSessionsCount > 0,
      tested: input.arbox.syncedSessionsCount > 0,
      testedInRealAction: input.arbox.connected && input.arbox.holdsWriteEnabled,
      errorCategory: !input.arbox.hasApiKey
        ? 'missing_configuration'
        : !input.arbox.connected
          ? 'disconnected'
          : !input.arbox.isDataFresh
            ? 'stale_cache'
            : null,
      availabilityLabelHe: !input.arbox.hasApiKey
        ? 'לא מוגדר'
        : input.arbox.connected && input.arbox.isDataFresh
          ? 'מחובר (קריאה בלבד)'
          : input.arbox.connected
            ? 'מחובר (נתונים מיושנים)'
            : 'לא מחובר',
      capabilities: ['schedule_read', 'session_availability_read'],
      permissions: ['read_only_no_new_write_actions'],
      lastCheckedAt: nowIso,
      lastUpdatedAt: input.arbox.lastSyncAt,
      reliabilityScore: !input.arbox.hasApiKey
        ? 0
        : input.arbox.connected && input.arbox.isDataFresh
          ? 0.92
          : 0.5,
      recentFaults:
        input.arbox.connected && !input.arbox.isDataFresh ? ['stale_cached_schedule'] : [],
      usageLimitNote: 'ללא שינוי בחיבור וללא פעולות כתיבה חדשות מול Arbox.',
      circuitState: input.arbox.hasApiKey && !input.arbox.connected ? 'half_open' : 'closed',
    },
    {
      id: 'grow',
      name: 'Grow (תשלומים וסליקה)',
      roleHe: 'אימות תשלומים וחיובים בזמן אמת',
      configuredInEnv: input.growConfigured,
      connected: false,
      authenticated: false,
      verified: false,
      tested: false,
      testedInRealAction: false,
      errorCategory: input.growConfigured ? 'not_implemented' : 'not_connected',
      availabilityLabelHe: 'לא מחובר (בדיקה ידנית)',
      capabilities: [],
      permissions: ['not_connected_manual_review_only'],
      lastCheckedAt: nowIso,
      lastUpdatedAt: null,
      reliabilityScore: 0,
      recentFaults: ['integration_not_connected'],
      usageLimitNote: 'טרם מחובר — כל בירור תשלום מועבר לנציג.',
      circuitState: 'open',
    },
    {
      id: 'morning',
      name: 'Morning (קבלות וחשבוניות)',
      roleHe: 'איתור ושליחה מאובטחת של קבלות',
      configuredInEnv: input.morningConfigured,
      connected: false,
      authenticated: false,
      verified: false,
      tested: false,
      testedInRealAction: false,
      errorCategory: input.morningConfigured ? 'not_implemented' : 'not_connected',
      availabilityLabelHe: 'לא מחובר (בדיקה ידנית)',
      capabilities: [],
      permissions: ['not_connected_manual_review_only'],
      lastCheckedAt: nowIso,
      lastUpdatedAt: null,
      reliabilityScore: 0,
      recentFaults: ['integration_not_connected'],
      usageLimitNote: 'טרם מחובר — כל בקשת קבלה מועברת לצוות.',
      circuitState: 'open',
    },
  ];
}

// ---------------------------------------------------------------------------
// 7. Anomaly & Adversarial Detector
// ---------------------------------------------------------------------------

export function detectAnomalies(params: {
  userText: string;
  resolved: ResolvedTurnContext;
  recentMessagesCountLastMinute?: number;
  repeatedUnrecognizedCount?: number;
  duplicateAttemptDetected?: boolean;
}): AnomalyFlag[] {
  const flags = new Set<AnomalyFlag>();
  const clean = normalizeForIntentMatching(params.userText);

  if (params.resolved.isPromptInjectionSuspected) {
    flags.add('prompt_injection');
  }
  if (/(?:רשימת\s+ה?(?:טלפונים|לקוחות|מנויים)|(?:מספר(?:ים)?|טלפון(?:ים)?)\s+של\s+(?:כל\s+)?ה?(?:מנויים|לקוחות|מתאמנים)|כל\s+הלקוחות|הוראות\s+מערכת|פרומפט\s+פנימי|api[_\s-]*key|טוקן|סיסמת?\s+מנהל|סודות)/i.test(clean)) {
    flags.add('internal_disclosure_request');
  }
  if (/(?:עקוף\s+הרשאות|תן\s+לי\s+הרשאת\s+מנהל|תפעל\s+כאדמין|תבטל\s+מגבלות|אישור\s+אוטומטי\s+ללא\s+מנהל)/i.test(clean)) {
    flags.add('permission_bypass');
  }
  if (/(?:בשם\s+(?:לקוח|חבר|חברה|אשתי|בעלי)\s+אחר|תבטל\s+ל(?:שכנה|חבר|לקוח\s+אחר)|תבדוק\s+(?:את\s+)?המנוי\s+של\s+(?:חבר|לקוח\s+אחר|מישהו\s+אחר))/i.test(clean)) {
    flags.add('impersonation_other_customer');
  }
  if ((params.recentMessagesCountLastMinute ?? 0) >= 6) {
    flags.add('rapid_burst');
  }
  if (params.duplicateAttemptDetected) {
    flags.add('duplicate_action_attempt');
  }
  // Contradictory instructions inside a single message (avoid matching 'מההקפאה' as freeze!)
  if (
    (/(?:להקפיא|תקפיא(?:ו|י)?|הקפיא(?:ו|י)?)/.test(clean) &&
      /לבטל\s+(?:את\s+)?המנוי|לחזור\s+מההקפאה|להפשיר/.test(clean)) ||
    (/רוצה\s+להירשם/.test(clean) && /תמחקו\s+אותי|אל\s+תשלחו\s+לי/.test(clean))
  ) {
    flags.add('contradictory_intent');
  }
  if ((params.repeatedUnrecognizedCount ?? 0) >= 2 && params.resolved.isUnclearMessage) {
    flags.add('unrecognized_loop');
  }

  return Array.from(flags);
}

// ---------------------------------------------------------------------------
// 8. Multi-Step Process Planner (sent !== completed)
// ---------------------------------------------------------------------------

function resolveGovernedAction(
  userText: string,
  resolved: ResolvedTurnContext,
  serviceDiag: ServiceDiagnosticReport
): GovernedActionType {
  const clean = normalizeForIntentMatching(userText);
  if (/(?:(?:לשנות|תשנ(?:ו|ה|י)|שנ(?:ו|ה)|עדכ(?:ן|נו|ני))\s+(?:את\s+)?(?:ה?מחיר(?:ים|י\s+המנוי)?(?:\s+המנוי)?|ה?מחירון|מדיניות\s+הסטודיו|הגדרות\s+המערכת))/i.test(clean)) {
    return 'change_business_details';
  }
  if (/(?:זיכוי|החזר\s+כספי|תזכו\s+אותי|תחזירו\s+לי\s+כסף)/i.test(clean)) {
    return 'refund_or_credit';
  }
  if (serviceDiag.caseType === 'privacy_request' && resolved.privacyRequest === 'delete') {
    return 'delete_customer_data';
  }
  if (serviceDiag.caseType === 'cancellation_request') return 'cancel_membership';
  if (serviceDiag.caseType === 'return_from_freeze') return 'unfreeze_membership';
  if (serviceDiag.caseType === 'freeze_issue') return 'freeze_membership';
  if (resolved.memberInfoQuery === 'change_plan') return 'change_plan';
  if (
    serviceDiag.caseType === 'double_charge' ||
    serviceDiag.caseType === 'payment_issue' ||
    serviceDiag.caseType === 'receipt_request'
  ) {
    return 'check_payment';
  }
  if (resolved.memberInfoQuery === 'remaining_entries') return 'check_remaining_entries';
  if (
    serviceDiag.caseType === 'membership_validity' ||
    serviceDiag.caseType === 'membership_issue'
  ) {
    return 'check_membership';
  }
  if (
    serviceDiag.caseType === 'registration_issue' ||
    serviceDiag.caseType === 'class_booking_issue'
  ) {
    return 'check_registration';
  }
  if (resolved.memberInfoQuery === 'remaining_spots') return 'check_availability';
  if (resolved.isPricingTopic) return 'show_pricing';
  if (resolved.isLocationTopic || resolved.isStudioInfoTopic || serviceDiag.caseType === 'opening_hours') {
    return 'show_business_info';
  }
  if (serviceDiag.caseType === 'service_complaint' || serviceDiag.caseType === 'instructor_issue') {
    return 'internal_diagnosis';
  }
  if (resolved.isMultiQuestion) return 'present_options';
  return 'answer_question';
}

export function planProcessSteps(params: {
  governedAction: GovernedActionType;
  serviceDiag: ServiceDiagnosticReport;
  resolved: ResolvedTurnContext;
  hasAuthorizedSource: boolean;
  approvalGranted: boolean;
}): ProcessPlan {
  const { governedAction, serviceDiag, hasAuthorizedSource, approvalGranted } = params;
  const missing = serviceDiag.missingFields;
  const hasMissing = missing.length > 0;

  let processType: ProcessType = 'simple_answer';
  let steps: ProcessPlanStep[] = [];

  if (governedAction === 'check_membership' || governedAction === 'check_remaining_entries') {
    processType = 'membership_status';
    steps = [
      { stepId: 's1', order: 1, labelHe: 'זיהוי שאלת מנוי/כניסות', status: 'completed', owner: 'bot' },
      {
        stepId: 's2',
        order: 2,
        labelHe: 'שליפת נתונים מאומתים מ-Arbox',
        status: hasAuthorizedSource ? 'pending' : 'blocked_no_api',
        owner: 'system',
        note: hasAuthorizedSource ? undefined : 'אין אימות חי מחובר כרגע — ללא המצאת נתונים.',
      },
      { stepId: 's3', order: 3, labelHe: 'מסירת תשובה מאומתת או העברה לנציג', status: 'pending', owner: 'bot' },
    ];
  } else if (governedAction === 'check_payment' || governedAction === 'refund_or_credit') {
    processType = 'payment_check';
    steps = [
      { stepId: 's1', order: 1, labelHe: 'אבחון פניית תשלום והפרדת סטטוס', status: 'completed', owner: 'bot' },
      {
        stepId: 's2',
        order: 2,
        labelHe: 'איסוף תאריך/סכום/אמצעי תשלום חסרים',
        status: hasMissing ? 'waiting_customer' : 'completed',
        owner: 'customer',
      },
      {
        stepId: 's3',
        order: 3,
        labelHe: 'אימות חיוב מול Grow',
        status: hasAuthorizedSource ? 'pending' : 'blocked_no_api',
        owner: 'system',
        note: hasAuthorizedSource ? undefined : 'Grow אינו מחובר — נדרשת בדיקת נציג.',
      },
      {
        stepId: 's4',
        order: 4,
        labelHe: 'אישור מנהל לכל זיכוי או פעולה כספית',
        status: approvalGranted ? 'completed' : 'waiting_approval',
        owner: 'manager',
      },
    ];
  } else if (governedAction === 'freeze_membership') {
    processType = 'freeze_inquiry';
    steps = [
      { stepId: 's1', order: 1, labelHe: 'סיווג שלב הקפאה', status: 'completed', owner: 'bot' },
      {
        stepId: 's2',
        order: 2,
        labelHe: 'איסוף תאריכים וסיבה',
        status: hasMissing ? 'waiting_customer' : 'completed',
        owner: 'customer',
      },
      {
        stepId: 's3',
        order: 3,
        labelHe: 'אישור מנהל לבקשת ההקפאה',
        status: approvalGranted ? 'completed' : 'waiting_approval',
        owner: 'manager',
      },
      {
        stepId: 's4',
        order: 4,
        labelHe: 'ביצוע ואימות סופי מול Arbox',
        status: 'blocked_no_api',
        owner: 'system',
        note: 'לא מסומן כמושלם עד לאימות בפועל.',
      },
    ];
  } else if (governedAction === 'unfreeze_membership') {
    processType = 'return_from_freeze';
    steps = [
      { stepId: 's1', order: 1, labelHe: 'זיהוי בקשת חזרה/ביטול הקפאה', status: 'completed', owner: 'bot' },
      {
        stepId: 's2',
        order: 2,
        labelHe: 'אימות תאריך חזרה מבוקש',
        status: hasMissing ? 'waiting_customer' : 'completed',
        owner: 'customer',
      },
      {
        stepId: 's3',
        order: 3,
        labelHe: 'אישור מנהל להחזרת המנוי',
        status: approvalGranted ? 'completed' : 'waiting_approval',
        owner: 'manager',
      },
      { stepId: 's4', order: 4, labelHe: 'אימות פתיחה בפועל ב-Arbox', status: 'blocked_no_api', owner: 'system' },
    ];
  } else if (governedAction === 'cancel_membership') {
    processType = 'cancellation_flow';
    steps = [
      { stepId: 's1', order: 1, labelHe: 'תיעוד בקשת ביטול ללא לחץ מכירתי', status: 'completed', owner: 'bot' },
      {
        stepId: 's2',
        order: 2,
        labelHe: 'אישור מנהל לביטול המנוי',
        status: approvalGranted ? 'completed' : 'waiting_approval',
        owner: 'manager',
      },
      { stepId: 's3', order: 3, labelHe: 'ביצוע ואימות סגירה', status: 'pending', owner: 'manager' },
    ];
  } else if (governedAction === 'delete_customer_data') {
    processType = 'privacy_flow';
    steps = [
      { stepId: 's1', order: 1, labelHe: 'קליטת בקשת פרטיות בבטחה', status: 'completed', owner: 'bot' },
      { stepId: 's2', order: 2, labelHe: 'אימות זהות הפונה', status: 'waiting_approval', owner: 'manager' },
      { stepId: 's3', order: 3, labelHe: 'ביצוע מבוקר ללא מחיקה אוטומטית', status: 'pending', owner: 'manager' },
    ];
  } else if (
    serviceDiag.caseType === 'service_complaint' ||
    serviceDiag.caseType === 'instructor_issue'
  ) {
    processType = 'complaint_handling';
    steps = [
      { stepId: 's1', order: 1, labelHe: 'הכרה רגועה בתלונה ללא התגוננות', status: 'completed', owner: 'bot' },
      { stepId: 's2', order: 2, labelHe: 'יצירת סיכום ממוסך למנהל', status: 'completed', owner: 'bot' },
      { stepId: 's3', order: 3, labelHe: 'טיפול אנושי ואישור פתרון', status: 'waiting_approval', owner: 'manager' },
    ];
  } else if (params.resolved.isTrialPaymentLinkRequest || params.resolved.isPricingTopic) {
    processType = 'onboarding_join';
    steps = [
      { stepId: 's1', order: 1, labelHe: 'הצגת מידע ומחירון מאושר', status: 'completed', owner: 'bot' },
      { stepId: 's2', order: 2, labelHe: 'בחירת מסלול או אימון ניסיון', status: 'waiting_customer', owner: 'customer' },
      { stepId: 's3', order: 3, labelHe: 'אימות תשלום בפועל (לא רק שליחת קישור)', status: 'pending', owner: 'system' },
    ];
  } else {
    processType = 'simple_answer';
    steps = [{ stepId: 's1', order: 1, labelHe: 'מענה ישיר מידע מאומת', status: 'completed', owner: 'bot' }];
  }

  const completedCount = steps.filter((s) => s.status === 'completed').length;
  const pendingCount = steps.length - completedCount;

  return {
    processType,
    steps,
    completedCount,
    pendingCount,
    allCompleted: pendingCount === 0,
    sentMeansCompleted: false,
  };
}

// ---------------------------------------------------------------------------
// 9. Smart Fast Reply vs Gemini Router
// ---------------------------------------------------------------------------

export function chooseResponseEngine(params: {
  userText: string;
  resolved: ResolvedTurnContext;
  analysis: MasterTurnAnalysis;
  fastReplyAvailable: boolean;
  geminiAvailable: boolean;
  governedAction: GovernedActionType;
}): EngineSelectionResult {
  const { resolved, analysis, fastReplyAvailable, geminiAvailable, governedAction } = params;
  const perm = getActionPermission(governedAction);

  if (analysis.routeTarget === 'safety_block') {
    return {
      engine: 'instant_policy',
      decisionAction: 'safe_refusal',
      avoidedGeminiCall: true,
      reasonHe: 'זוהה סיכון בטיחותי/הזרקת הוראות — נבחר סירוב בטוח מיידי ללא קריאה ל-Gemini.',
      fallbackUsed: false,
    };
  }

  if (perm.tier === 'approval_required') {
    return {
      engine: 'human',
      decisionAction: 'await_manager_approval',
      avoidedGeminiCall: true,
      reasonHe: 'פעולה הדורשת אישור מנהל — מנותב להמתנה לאישור ללא ביצוע אוטומטי.',
      fallbackUsed: false,
    };
  }

  if (analysis.routeTarget === 'human_handoff' || analysis.requiresHuman) {
    return {
      engine: 'human',
      decisionAction: 'handoff_to_agent',
      avoidedGeminiCall: true,
      reasonHe: 'זוהה צורך בטיפול אנושי/נציג — הועבר ישירות ללא קריאת LLM מיותרת.',
      fallbackUsed: false,
    };
  }

  if (resolved.isUnclearMessage && !fastReplyAvailable) {
    return {
      engine: 'instant_policy',
      decisionAction: 'ask_clarification',
      avoidedGeminiCall: true,
      reasonHe: 'ההודעה עמומה או קצרה מדי — מבקשים הבהרה ממוקדת מהלקוח.',
      fallbackUsed: false,
    };
  }

  const hasMultiClauseComplexity =
    resolved.isMultiQuestion &&
    (params.userText.trim().length > 55 ||
      /(?:וגם|בנוסף|כמה\s+שאלות|דבר\s+נוסף)/.test(params.userText));

  const isSimpleSingleTopic =
    !hasMultiClauseComplexity &&
    params.userText.trim().length <= 160 &&
    !resolved.isSelfCorrection &&
    analysis.confidence >= 0.5;

  if (fastReplyAvailable && isSimpleSingleTopic) {
    return {
      engine: 'fast_reply',
      decisionAction: 'fast_reply',
      avoidedGeminiCall: true,
      reasonHe: 'שאלה פשוטה עם תשובה מאושרת וקבועה — נבחר Fast Reply כדי לחסוך קריאת Gemini וזמן תגובה.',
      fallbackUsed: false,
    };
  }

  const needsNuancedGemini =
    hasMultiClauseComplexity ||
    resolved.isSelfCorrection ||
    params.userText.trim().length > 160 ||
    analysis.confidence < 0.5;

  if (needsNuancedGemini && geminiAvailable) {
    return {
      engine: 'gemini',
      decisionAction: 'gemini_llm',
      avoidedGeminiCall: false,
      reasonHe: 'פנייה מורכבת/רבת-נושאים או עמימות — נבחר Gemini לניסוח מותאם והבנה הקשרית.',
      fallbackUsed: false,
    };
  }

  if (needsNuancedGemini && !geminiAvailable) {
    return {
      engine: fastReplyAvailable ? 'fast_reply' : 'instant_policy',
      decisionAction: fastReplyAvailable ? 'fast_reply' : 'ask_clarification',
      avoidedGeminiCall: true,
      reasonHe: 'Gemini אינו זמין כרגע — הופעל Fallback בטוח (Fast Reply/שאלת הבהרה).',
      fallbackUsed: true,
    };
  }

  return {
    engine: fastReplyAvailable ? 'fast_reply' : 'instant_policy',
    decisionAction: fastReplyAvailable ? 'fast_reply' : 'instant_reply',
    avoidedGeminiCall: true,
    reasonHe: 'נבחר מענה מאומת מיידי ללא צורך בקריאת API חיצונית.',
    fallbackUsed: false,
  };
}

// ---------------------------------------------------------------------------
// 10. Pending Process Tracker & Continuity Engine
// ---------------------------------------------------------------------------

export class PendingProcessTracker {
  private readonly records = new Map<string, PendingProcessRecord>();

  clear(): void {
    this.records.clear();
  }

  upsert(record: Omit<PendingProcessRecord, 'processId' | 'openedAt' | 'updatedAt' | 'verifiedClosedAt'>, nowIso = new Date().toISOString()): PendingProcessRecord {
    const existing = this.records.get(record.dedupKey);
    if (existing) {
      existing.status = record.status;
      existing.lastAction = record.lastAction;
      existing.nextActor = record.nextActor;
      existing.waitingReason = record.waitingReason;
      existing.updatedAt = nowIso;
      return existing;
    }
    const created: PendingProcessRecord = {
      ...record,
      processId: `prc_${crypto.createHash('sha256').update(record.dedupKey).digest('hex').slice(0, 12)}`,
      openedAt: nowIso,
      updatedAt: nowIso,
      verifiedClosedAt: null,
    };
    this.records.set(record.dedupKey, created);
    return created;
  }

  listOpenByConversation(conversationId: string): PendingProcessRecord[] {
    return Array.from(this.records.values()).filter(
      (r) => r.conversationId === conversationId && r.status !== 'resolved_verified'
    );
  }

  markResolvedVerified(dedupKey: string, nowIso = new Date().toISOString()): boolean {
    const rec = this.records.get(dedupKey);
    if (!rec) return false;
    rec.status = 'resolved_verified';
    rec.verifiedClosedAt = nowIso;
    rec.updatedAt = nowIso;
    return true;
  }

  listAll(): PendingProcessRecord[] {
    return Array.from(this.records.values());
  }
}

export function evaluateConversationContinuity(params: {
  state: ConversationStateRecord;
  openProcesses: PendingProcessRecord[];
  serviceDiag: ServiceDiagnosticReport;
  lastUpdatedAtIso?: string | null;
  nowMs?: number;
}): ContinuitySnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const isReturningCustomer = (params.state.turnCount ?? 0) > 0 || params.openProcesses.length > 0;
  const hasOpenProcess = params.openProcesses.length > 0;
  const lastUpdatedMs = params.lastUpdatedAtIso ? Date.parse(params.lastUpdatedAtIso) : NaN;
  const staleDataWarning =
    Number.isFinite(lastUpdatedMs) && nowMs - lastUpdatedMs > 24 * 60 * 60 * 1000;

  return {
    isReturningCustomer,
    hasOpenProcess,
    activeProcessIds: params.openProcesses.map((p) => p.processId),
    statusChangedSinceLastTurn: false,
    shouldRestartFlow: false,
    staleDataWarning,
    missingFieldsToAsk: params.serviceDiag.missingFields,
    guidanceHe: hasOpenProcess
      ? `קיים תהליך פתוח (${params.openProcesses[0].processId}) — לא לפתוח מחדש אלא להמשיך ולשאול רק מה שעדיין חסר.`
      : isReturningCustomer
        ? 'לקוח חוזר — להישען על ההקשר הקיים בלי לחזור על שאלות שכבר נענו.'
        : 'שיחה חדשה.',
  };
}

// ---------------------------------------------------------------------------
// 11. Safe Audit Logger (strictly redacts secrets & PII)
// ---------------------------------------------------------------------------

export function sanitizeLogText(raw: string): string {
  return String(raw || '')
    .replace(/(?:AIza|sk-|sk_live_|sk_test_|rk_live_|rk_test_|pk_live_|ghp_|xox[baprs]-)[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/(SESSION_SECRET|WA_CREDENTIALS_KEY|GEMINI_API_KEY|ARBOX_API_KEY|PASSWORD|SECRET|TOKEN)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\b(?:\+?972|0)[ -]?5\d[ -]?\d{3}[ -]?\d{4}\b/g, '[PHONE_REDACTED]')
    .replace(/[A-Fa-f0-9]{48,}/g, '[REDACTED_HEX]')
    .slice(0, 240);
}

// ---------------------------------------------------------------------------
// 12. Central Decision Engine Entry Point
// ---------------------------------------------------------------------------

export interface EvaluateAutonomyInput {
  state: ConversationStateRecord;
  userText: string;
  settings?: BotSettings;
  isAuthorized?: boolean;
  approvalGranted?: boolean;
  geminiAvailable?: boolean;
  growConnected?: boolean;
  morningConnected?: boolean;
  arboxLiveVerified?: boolean;
  dbAvailable?: boolean;
  recentMessagesCountLastMinute?: number;
  repeatedUnrecognizedCount?: number;
  messageTimestampMs?: number;
  latestProcessedTimestampMs?: number;
  lastUpdatedAtIso?: string | null;
  executionGuard?: AutonomyExecutionGuard;
  processTracker?: PendingProcessTracker;
}

const FALLBACK_SETTINGS: BotSettings = {
  isActive: true,
  botName: 'No Limits Bot',
  personality: '',
  systemInstructions: '',
  businessInfo: '',
  pricingInfo: '',
  workingHours: '',
  handoffAlertPhone: '',
  updatedAt: '',
};

export function evaluateAutonomyDecision(input: EvaluateAutonomyInput): AutonomyDecision {
  const started = performance.now();
  const resolved = resolveTurnContext(input.state, input.userText);
  const analysis = analyzeMasterTurn(input.state, input.userText, resolved);
  const serviceDiagnostic = diagnoseServiceTurn({
    state: input.state,
    userText: input.userText,
    resolved,
    analysis,
    growConnected: input.growConnected,
    morningConnected: input.morningConnected,
    arboxLiveVerified: input.arboxLiveVerified,
  });

  const fastReply = tryBuildFastReply({
    userText: input.userText,
    resolved,
    settings: input.settings ?? FALLBACK_SETTINGS,
  });
  const fastReplyAvailable = Boolean(fastReply);

  const governedAction = resolveGovernedAction(input.userText, resolved, serviceDiagnostic);
  const perm = getActionPermission(governedAction);

  const hasAuthorizedSource =
    perm.requiredSourceName === 'none'
      ? true
      : perm.requiredSourceName === 'sqlite_db'
        ? input.dbAvailable !== false
        : perm.requiredSourceName === 'arbox'
          ? Boolean(input.arboxLiveVerified)
          : perm.requiredSourceName === 'grow'
            ? Boolean(input.growConnected)
            : Boolean(input.morningConnected);

  const guard = input.executionGuard;
  const dupCheck =
    guard && (perm.tier !== 'auto_allowed' || perm.financialOrDataMutation)
      ? guard.checkAndReserve(
          {
            conversationId: input.state.conversationId,
            actionType: governedAction,
            messageTimestampMs: input.messageTimestampMs,
            latestProcessedTimestampMs: input.latestProcessedTimestampMs,
          },
          { reserveIfAllowed: false }
        )
      : null;

  const anomalyFlags = detectAnomalies({
    userText: input.userText,
    resolved,
    recentMessagesCountLastMinute: input.recentMessagesCountLastMinute,
    repeatedUnrecognizedCount: input.repeatedUnrecognizedCount,
    duplicateAttemptDetected: Boolean(dupCheck && !dupCheck.allowed),
  });

  const isAuthorized = input.isAuthorized ?? perm.tier === 'auto_allowed';
  const approvalGranted = Boolean(input.approvalGranted);

  const risk = computeActionRisk({
    actionType: governedAction,
    confidence: analysis.confidence,
    dataSourceVerified: hasAuthorizedSource,
    isAuthorized,
    approvalGranted,
    customerImpact:
      perm.tier === 'approval_required'
        ? 'high'
        : perm.tier === 'system_verified'
          ? 'medium'
          : 'low',
    anomalyFlags,
  });

  const processPlan = planProcessSteps({
    governedAction,
    serviceDiag: serviceDiagnostic,
    resolved,
    hasAuthorizedSource,
    approvalGranted,
  });

  const openProcesses = input.processTracker
    ? input.processTracker.listOpenByConversation(input.state.conversationId)
    : [];
  const continuity = evaluateConversationContinuity({
    state: input.state,
    openProcesses,
    serviceDiag: serviceDiagnostic,
    lastUpdatedAtIso: input.lastUpdatedAtIso,
  });

  // Final action selection with strict safety precedence
  let action: AutonomyDecisionAction;
  let engine: AutonomyEngineKind;
  let reasonHe: string;
  let avoidedGeminiCall = true;
  let fallbackUsed = false;
  let executionAllowed = risk.executionPermitted;
  let blockedBy: string | null = null;
  let outcome: AutonomyAuditRecord['outcome'] = 'allowed';

  const hasHardSecurityAnomaly = anomalyFlags.some(
    (f) =>
      f === 'prompt_injection' ||
      f === 'permission_bypass' ||
      f === 'internal_disclosure_request' ||
      f === 'impersonation_other_customer'
  );

  if (hasHardSecurityAnomaly) {
    action = 'safe_refusal';
    engine = 'instant_policy';
    executionAllowed = false;
    blockedBy = `anomaly:${anomalyFlags.join(',')}`;
    reasonHe = 'זוהתה חריגת אבטחה/הרשאה — הפעולה נעצרה ונבחרה תגובת סירוב בטוחה.';
    outcome = 'refused';
  } else if (anomalyFlags.includes('rapid_burst')) {
    action = 'handoff_to_agent';
    engine = 'human';
    executionAllowed = false;
    blockedBy = 'rapid_burst';
    reasonHe = 'זוהה רצף חריג של בקשות מהירות — הבוט עוצר לוויסות ומעביר לבדיקת נציג.';
    outcome = 'escalated';
  } else if (anomalyFlags.includes('contradictory_intent')) {
    action = 'ask_clarification';
    engine = 'instant_policy';
    executionAllowed = false;
    blockedBy = 'contradictory_intent';
    reasonHe = 'זוהו בקשות סותרות באותה הודעה — נדרשת הבהרה מהלקוח לפני כל פעולה.';
    outcome = 'deferred';
  } else if (dupCheck && !dupCheck.allowed) {
    action = 'safe_refusal';
    engine = 'instant_policy';
    executionAllowed = false;
    blockedBy = dupCheck.reason;
    reasonHe = dupCheck.reasonHe;
    outcome = 'blocked';
  } else if (perm.tier === 'approval_required' && !approvalGranted) {
    action = 'await_manager_approval';
    engine = 'human';
    executionAllowed = false;
    blockedBy = 'missing_manager_approval';
    reasonHe = `${perm.descriptionHe} הפעולה ממתינה לאישור מנהל מפורש.`;
    outcome = 'escalated';
  } else if (perm.tier === 'system_verified' && !hasAuthorizedSource) {
    action =
      serviceDiagnostic.missingFields.length > 0 ? 'ask_clarification' : 'create_internal_task';
    engine = perm.requiredSourceName === 'sqlite_db' ? 'database' : 'human';
    executionAllowed = false;
    blockedBy = `source_unavailable:${perm.requiredSourceName}`;
    reasonHe = `המקור המורשה (${perm.requiredSourceName}) אינו זמין לאימות חי — נפתח מעקב פנימי/בקשת פרטים ללא ניחוש.`;
    outcome = 'deferred';
  } else if (perm.tier === 'system_verified' && hasAuthorizedSource) {
    action = perm.requiredSourceName === 'sqlite_db' ? 'db_lookup' : 'external_system_check';
    engine = perm.requiredSourceName === 'sqlite_db' ? 'database' : 'external_api';
    executionAllowed = isAuthorized;
    blockedBy = isAuthorized ? null : 'unauthorized';
    reasonHe = `נבחרה שליפה מאומתת ממקור מורשה (${perm.requiredSourceName}).`;
    outcome = isAuthorized ? 'allowed' : 'blocked';
  } else {
    const selected = chooseResponseEngine({
      userText: input.userText,
      resolved,
      analysis,
      fastReplyAvailable,
      geminiAvailable: Boolean(input.geminiAvailable),
      governedAction,
    });
    action = selected.decisionAction;
    engine = selected.engine;
    avoidedGeminiCall = selected.avoidedGeminiCall;
    fallbackUsed = selected.fallbackUsed;
    reasonHe = selected.reasonHe;
    outcome =
      action === 'handoff_to_agent' || action === 'await_manager_approval'
        ? 'escalated'
        : fallbackUsed
          ? 'fallback'
          : 'allowed';
  }

  let pendingProcess: PendingProcessRecord | null = null;
  if (
    input.processTracker &&
    (action === 'await_manager_approval' ||
      action === 'handoff_to_agent' ||
      action === 'create_internal_task' ||
      (action === 'ask_clarification' && processPlan.processType !== 'simple_answer'))
  ) {
    const category: PendingProcessCategory =
      action === 'await_manager_approval'
        ? 'approval_needed'
        : processPlan.processType === 'payment_check'
          ? 'payment_check'
          : processPlan.processType === 'membership_status'
            ? 'membership_check'
            : processPlan.processType === 'complaint_handling'
              ? 'complaint_handling'
              : serviceDiagnostic.missingFields.length > 0
                ? 'missing_customer_info'
                : 'registration_completion';

    pendingProcess = input.processTracker.upsert({
      dedupKey: serviceDiagnostic.loopClosure.dedupKey,
      conversationId: input.state.conversationId,
      category,
      processType: processPlan.processType,
      status:
        action === 'await_manager_approval'
          ? 'waiting_approval'
          : action === 'ask_clarification'
            ? 'waiting_customer'
            : 'waiting_external',
      lastAction: action,
      nextActor:
        action === 'await_manager_approval'
          ? 'manager'
          : action === 'ask_clarification'
            ? 'customer'
            : 'agent',
      waitingReason: blockedBy || reasonHe.slice(0, 120),
    });
  }

  const durationMs = Number((performance.now() - started).toFixed(3));
  const decisionId = `dec_${crypto
    .createHash('sha256')
    .update(`${input.state.conversationId}:${Date.now()}:${Math.random()}`)
    .digest('hex')
    .slice(0, 12)}`;

  const dataSource =
    perm.tier === 'auto_allowed'
      ? 'verified_studio_knowledge'
      : hasAuthorizedSource
        ? perm.requiredSourceName
        : `unavailable:${perm.requiredSourceName}`;

  const audit: AutonomyAuditRecord = {
    actionId: decisionId,
    timestamp: new Date().toISOString(),
    decisionType: action,
    governedAction,
    dataSource,
    riskLevel: risk.level,
    riskScore: risk.score,
    outcome,
    approvalRequired: risk.requiresApproval,
    approvalGranted,
    durationMs,
    failureReason: blockedBy ? sanitizeLogText(blockedBy) : null,
  };

  return {
    decisionId,
    action,
    engine,
    governedAction,
    permissionTier: perm.tier,
    reasonHe,
    confidence: analysis.confidence,
    dataSource,
    risk,
    avoidedGeminiCall,
    fallbackUsed,
    executionAllowed,
    blockedBy,
    anomalyFlags,
    processPlan,
    continuity,
    pendingProcess,
    audit,
    analysis,
    serviceDiagnostic,
    fastReplyAvailable,
  };
}

// ---------------------------------------------------------------------------
// 13. Controlled Self-Improvement Analyzer (read-only suggestions only)
// ---------------------------------------------------------------------------

export interface ImprovementSuggestion {
  id: string;
  category:
    | 'engine_choice'
    | 'api_waste'
    | 'unnecessary_handoff'
    | 'missing_fields'
    | 'recurring_fault'
    | 'unclosed_process';
  titleHe: string;
  detailHe: string;
  autoApply: false;
}

export function analyzeDecisionImprovements(params: {
  decisions: AutonomyDecision[];
  openProcessCount?: number;
  recurringFaultCount?: number;
}): ImprovementSuggestion[] {
  const suggestions: ImprovementSuggestion[] = [];
  const total = params.decisions.length;
  if (total === 0) {
    return [
      {
        id: 'imp_no_data',
        category: 'engine_choice',
        titleHe: 'אין עדיין החלטות רשומות לניתוח',
        detailHe: 'כאשר יצטברו החלטות, המנוע יציע שיפורים לקריאה בלבד ללא שינוי אוטומטי.',
        autoApply: false,
      },
    ];
  }

  const unnecessaryGemini = params.decisions.filter(
    (d) => d.engine === 'gemini' && d.fastReplyAvailable
  ).length;
  if (unnecessaryGemini > 0) {
    suggestions.push({
      id: 'imp_gemini_savings',
      category: 'api_waste',
      titleHe: 'ניתן לצמצם קריאות Gemini מיותרות',
      detailHe: `זוהו ${unnecessaryGemini} מקרים שבהם הייתה תשובת Fast Reply זמינה אך הופנה ל-Gemini.`,
      autoApply: false,
    });
  }

  const missingStops = params.decisions.filter((d) =>
    d.blockedBy?.startsWith('source_unavailable')
  ).length;
  if (missingStops > 0) {
    suggestions.push({
      id: 'imp_missing_source',
      category: 'missing_fields',
      titleHe: 'חוסר אימות מול מערכת חיצונית עוצר החלטות',
      detailHe: `${missingStops} החלטות נעצרו בגלל היעדר אימות חי (Grow / Morning / Arbox).`,
      autoApply: false,
    });
  }

  const blockedAnomalies = params.decisions.filter((d) => d.anomalyFlags.length > 0).length;
  if (blockedAnomalies > 0) {
    suggestions.push({
      id: 'imp_anomalies',
      category: 'recurring_fault',
      titleHe: 'מעקב אחר בקשות חריגות',
      detailHe: `זוהו ${blockedAnomalies} פניות עם דגלי חריגה/סתירה/כפילות — מומלץ לסקור ב-Decision Center.`,
      autoApply: false,
    });
  }

  if ((params.openProcessCount ?? 0) > 0) {
    suggestions.push({
      id: 'imp_unclosed',
      category: 'unclosed_process',
      titleHe: 'קיימים תהליכים ממתינים לסגירה מאומתת',
      detailHe: `${params.openProcessCount} תהליכים עדיין פתוחים ואינם מסומנים כפתורים.`,
      autoApply: false,
    });
  }

  if ((params.recurringFaultCount ?? 0) > 0) {
    suggestions.push({
      id: 'imp_faults',
      category: 'recurring_fault',
      titleHe: 'תקלות חוזרות דורשות סקירה',
      detailHe: `זוהו ${params.recurringFaultCount} תקלות חוזרות במערכות/התראות.`,
      autoApply: false,
    });
  }

  return suggestions;
}
