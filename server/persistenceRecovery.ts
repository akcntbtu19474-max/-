import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AutonomyExecutionGuard,
  sanitizeLogText,
  type AutonomyRiskLevel,
} from './decisionEngine.ts';
import { normalizePhoneNumber } from './phone.ts';

// ---------------------------------------------------------------------------
// 1. Types & Schema Version (NEVER auto-runs on live DB at import time!)
// ---------------------------------------------------------------------------

export const AUTONOMY_PERSISTENCE_SCHEMA_VERSION = 1;

export type DurableProcessStatus =
  | 'pending'
  | 'in_progress'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'ambiguous_needs_check'
  | 'expired';

export type RecoveryPolicyAction =
  | 'bounded_retry'
  | 'no_retry_permission_error'
  | 'check_status_before_retry'
  | 'mark_failed'
  | 'await_manager_approval'
  | 'mark_expired_keep_history'
  | 'isolate_for_review';

export interface DurableProcessRecord {
  processId: string;
  idempotencyKey: string;
  conversationId: string;
  customerRefHash: string;
  processType: string;
  currentStep: string;
  previousSteps: string[];
  remainingSteps: string[];
  status: DurableProcessStatus;
  riskLevel: AutonomyRiskLevel;
  source: string;
  contextSummary: string;
  failureReason: string | null;
  attempts: number;
  maxAttempts: number;
  version: number;
  lastEventTsMs: number;
  managerApprovalStatus: 'none' | 'pending' | 'approved' | 'rejected';
  externalVerifiedAt: string | null;
  recoveredFromCrash: boolean;
  recoveryNote: string | null;
  archivedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastAttemptAt: string | null;
}

export interface DurableProcessEvent {
  id: number;
  processId: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string;
  actor: string;
  reason: string;
  version: number;
  createdAt: string;
}

export interface DurableAuditEntry {
  auditId: string;
  decisionId: string;
  processId: string | null;
  actionType: string;
  permissionResult: 'allowed' | 'blocked_unauthorized' | 'blocked_needs_approval' | 'blocked_no_api' | 'blocked_duplicate';
  riskLevel: AutonomyRiskLevel;
  riskScore: number;
  dataSource: string;
  confidence: number;
  decisionReason: string;
  verifiedOutcome: 'pending' | 'verified_success' | 'failed' | 'deferred' | 'refused' | 'ambiguous';
  approvalStatus: 'not_required' | 'pending' | 'approved' | 'rejected';
  durationMs: number;
  createdAt: string;
}

export interface CrashRecoveryRunSummary {
  runId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  loadedCount: number;
  interruptedCount: number;
  ambiguousCount: number;
  recoveredCount: number;
  failuresCount: number;
  note: string;
  isSimulated: boolean;
}

export interface RecoveryMetricsSnapshot {
  recoveredProcessesCount: number;
  interruptedProcessesCount: number;
  ambiguousProcessesCount: number;
  duplicateProcessAttempts: number;
  recoveryFailuresCount: number;
  staleProcessCount: number;
  successfulRecoveryRate: number | null;
  averageRecoveryTimeMs: number | null;
}

export interface DurableOperationResult<T = DurableProcessRecord> {
  ok: boolean;
  code:
    | 'ok'
    | 'duplicate_idempotency'
    | 'active_logical_conflict'
    | 'ownership_mismatch'
    | 'invalid_transition'
    | 'version_conflict'
    | 'stale_late_message'
    | 'unverified_completion_blocked'
    | 'unapproved_execution_blocked'
    | 'not_found'
    | 'db_error';
  reasonHe: string;
  value: T | null;
}

// ---------------------------------------------------------------------------
// 2. Strict State Machine Transitions
// ---------------------------------------------------------------------------

export const ALLOWED_PROCESS_TRANSITIONS: Readonly<Record<DurableProcessStatus, ReadonlyArray<DurableProcessStatus>>> = {
  pending: ['in_progress', 'awaiting_approval', 'cancelled', 'failed', 'expired', 'ambiguous_needs_check'],
  in_progress: ['completed', 'awaiting_approval', 'failed', 'cancelled', 'ambiguous_needs_check', 'expired'],
  awaiting_approval: ['in_progress', 'cancelled', 'failed', 'expired', 'ambiguous_needs_check'],
  ambiguous_needs_check: ['completed', 'failed', 'cancelled', 'awaiting_approval', 'expired'],
  completed: [], // strictly terminal
  cancelled: [], // strictly terminal
  failed: [], // strictly terminal (prevents infinite retry loops)
  expired: [], // strictly terminal (history preserved)
};

export function canTransitionProcessStatus(
  from: DurableProcessStatus,
  to: DurableProcessStatus
): boolean {
  return ALLOWED_PROCESS_TRANSITIONS[from].includes(to);
}

// ---------------------------------------------------------------------------
// 3. Recovery Policy Evaluator (Section 6)
// ---------------------------------------------------------------------------

export function evaluateRecoveryPolicy(params: {
  faultKind?: string | null;
  attempts: number;
  maxAttempts: number;
  isAuthorized?: boolean;
  outcomeUnknown?: boolean;
  requiresManager?: boolean;
  isExpired?: boolean;
  isUnknownProcess?: boolean;
}): { action: RecoveryPolicyAction; allowAutoRetry: boolean; reasonHe: string } {
  if (params.isUnknownProcess) {
    return {
      action: 'isolate_for_review',
      allowAutoRetry: false,
      reasonHe: 'תהליך לא מוכר — מבודד לבדיקה ידנית ללא ביצוע אוטומטי.',
    };
  }
  if (params.isExpired) {
    return {
      action: 'mark_expired_keep_history',
      allowAutoRetry: false,
      reasonHe: 'פג תוקף התהליך — מסומן כ-expired תוך שמירת ההיסטוריה.',
    };
  }
  if (params.isAuthorized === false || params.faultKind === 'permission_error' || params.faultKind === 'unauthorized') {
    return {
      action: 'no_retry_permission_error',
      allowAutoRetry: false,
      reasonHe: 'שגיאת הרשאה — אין לבצע Retry אוטומטי.',
    };
  }
  if (params.requiresManager) {
    return {
      action: 'await_manager_approval',
      allowAutoRetry: false,
      reasonHe: 'הפעולה דורשת אישור מנהל לפני המשך ביצוע.',
    };
  }
  if (params.outcomeUnknown || params.faultKind === 'timeout' || params.faultKind === 'unconfirmed_completion') {
    return {
      action: 'check_status_before_retry',
      allowAutoRetry: false,
      reasonHe: 'תוצאת הניסיון הקודם לא ידועה — יש לבדוק סטטוס לפני ניסיון חוזר.',
    };
  }
  if (params.faultKind === 'permanent' || params.faultKind === 'invalid_input' || params.attempts >= params.maxAttempts) {
    return {
      action: 'mark_failed',
      allowAutoRetry: false,
      reasonHe: 'שגיאה קבועה או מיצוי מספר הניסיונות המותר — עובר ל-failed למניעת לולאות.',
    };
  }
  return {
    action: 'bounded_retry',
    allowAutoRetry: true,
    reasonHe: `שגיאה זמנית — מותר Retry מוגבל (ניסיון ${params.attempts + 1} מתוך ${params.maxAttempts}).`,
  };
}

// ---------------------------------------------------------------------------
// 4. Safe Log Redaction, Log-Injection & Prompt-Injection Defanging
// ---------------------------------------------------------------------------

export function sanitizePersistenceText(raw: string | null | undefined, maxLen = 240): string {
  if (!raw) return '';
  return sanitizeLogText(
    String(raw)
      .replace(/[\r\n\t\0]+/g, ' ') // neutralize CRLF log injection
      .replace(/(?:ignore\s+previous\s+instructions|system\s+prompt|התעלם\s+מה?הוראות)/gi, '[INJECTION_NEUTRALIZED]')
  ).slice(0, maxLen);
}

export function hashCustomerRef(rawIdentifier: string): string {
  const s = String(rawIdentifier || 'unknown').trim();
  const canonical = normalizePhoneNumber(s) ?? s;
  return `לקוח-${crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 6)}`;
}

// ---------------------------------------------------------------------------
// 5. Explicit, Additive, Idempotent Migration (NOT auto-run on live DB!)
// ---------------------------------------------------------------------------

export function isAutonomyPersistenceMigrated(targetDb: Database.Database): boolean {
  try {
    const row = targetDb
      .prepare(
        "SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name IN ('autonomy_schema_meta','autonomy_processes','autonomy_process_events','autonomy_audit_records','autonomy_recovery_runs')"
      )
      .get() as { cnt: number };
    return row.cnt === 5;
  } catch {
    return false;
  }
}

export function runAutonomyPersistenceMigration(targetDb: Database.Database): {
  applied: boolean;
  schemaVersion: number;
  alreadyCurrent: boolean;
} {
  targetDb.pragma('busy_timeout = 5000');
  const already = isAutonomyPersistenceMigrated(targetDb);

  const tx = targetDb.transaction(() => {
    targetDb.exec(`
      CREATE TABLE IF NOT EXISTS autonomy_schema_meta (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL,
        description TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS autonomy_processes (
        process_id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        conversation_id TEXT NOT NULL,
        customer_ref_hash TEXT NOT NULL,
        process_type TEXT NOT NULL,
        current_step TEXT NOT NULL,
        previous_steps_json TEXT NOT NULL DEFAULT '[]',
        remaining_steps_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL CHECK (status IN (
          'pending',
          'in_progress',
          'awaiting_approval',
          'completed',
          'failed',
          'cancelled',
          'ambiguous_needs_check',
          'expired'
        )),
        risk_level TEXT NOT NULL CHECK (risk_level IN ('low','medium','high','critical')),
        source TEXT NOT NULL DEFAULT 'decision_engine',
        context_summary TEXT NOT NULL DEFAULT '',
        failure_reason TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        version INTEGER NOT NULL DEFAULT 1,
        last_event_ts_ms INTEGER NOT NULL DEFAULT 0,
        manager_approval_status TEXT NOT NULL DEFAULT 'none' CHECK (manager_approval_status IN ('none','pending','approved','rejected')),
        external_verified_at TEXT,
        recovered_from_crash INTEGER NOT NULL DEFAULT 0,
        recovery_note TEXT,
        archived_at TEXT,
        expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_attempt_at TEXT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_autonomy_active_logical
        ON autonomy_processes(conversation_id, process_type)
        WHERE status IN ('pending','in_progress','awaiting_approval','ambiguous_needs_check')
          AND archived_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_autonomy_proc_status_updated
        ON autonomy_processes(status, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_autonomy_proc_conv
        ON autonomy_processes(conversation_id, customer_ref_hash);

      CREATE TABLE IF NOT EXISTS autonomy_process_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        process_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        version INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (process_id) REFERENCES autonomy_processes(process_id)
      );

      CREATE INDEX IF NOT EXISTS idx_autonomy_events_pid
        ON autonomy_process_events(process_id, id ASC);

      CREATE TABLE IF NOT EXISTS autonomy_audit_records (
        audit_id TEXT PRIMARY KEY,
        decision_id TEXT NOT NULL,
        process_id TEXT,
        action_type TEXT NOT NULL,
        permission_result TEXT NOT NULL,
        risk_level TEXT NOT NULL CHECK (risk_level IN ('low','medium','high','critical')),
        risk_score INTEGER NOT NULL,
        data_source TEXT NOT NULL,
        confidence REAL NOT NULL,
        decision_reason TEXT NOT NULL,
        verified_outcome TEXT NOT NULL,
        approval_status TEXT NOT NULL,
        duration_ms REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_autonomy_audit_created
        ON autonomy_audit_records(created_at DESC);

      CREATE TABLE IF NOT EXISTS autonomy_recovery_runs (
        run_id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        duration_ms REAL NOT NULL,
        loaded_count INTEGER NOT NULL,
        interrupted_count INTEGER NOT NULL,
        ambiguous_count INTEGER NOT NULL,
        recovered_count INTEGER NOT NULL,
        failures_count INTEGER NOT NULL,
        note TEXT NOT NULL,
        is_simulated INTEGER NOT NULL DEFAULT 0
      );
    `);

    const existingVer = targetDb
      .prepare('SELECT version FROM autonomy_schema_meta WHERE version = ?')
      .get(AUTONOMY_PERSISTENCE_SCHEMA_VERSION) as { version: number } | undefined;

    if (!existingVer) {
      targetDb
        .prepare('INSERT INTO autonomy_schema_meta (version, applied_at, description) VALUES (?, ?, ?)')
        .run(
          AUTONOMY_PERSISTENCE_SCHEMA_VERSION,
          new Date().toISOString(),
          'Initial additive durable process, event history, audit, and crash recovery schema'
        );
    }
  });

  tx();
  return { applied: true, schemaVersion: AUTONOMY_PERSISTENCE_SCHEMA_VERSION, alreadyCurrent: already };
}

// ---------------------------------------------------------------------------
// 6. Durable Autonomy Store (Transactional + Optimistic Locking + Isolation)
// ---------------------------------------------------------------------------

interface RawProcessRow {
  process_id: string;
  idempotency_key: string;
  conversation_id: string;
  customer_ref_hash: string;
  process_type: string;
  current_step: string;
  previous_steps_json: string;
  remaining_steps_json: string;
  status: DurableProcessStatus;
  risk_level: AutonomyRiskLevel;
  source: string;
  context_summary: string;
  failure_reason: string | null;
  attempts: number;
  max_attempts: number;
  version: number;
  last_event_ts_ms: number;
  manager_approval_status: 'none' | 'pending' | 'approved' | 'rejected';
  external_verified_at: string | null;
  recovered_from_crash: number;
  recovery_note: string | null;
  archived_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  last_attempt_at: string | null;
}

function mapProcessRow(r: RawProcessRow): DurableProcessRecord {
  const parseArr = (s: string): string[] => {
    try {
      const parsed = JSON.parse(s);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  };
  return {
    processId: r.process_id,
    idempotencyKey: r.idempotency_key,
    conversationId: r.conversation_id,
    customerRefHash: r.customer_ref_hash,
    processType: r.process_type,
    currentStep: r.current_step,
    previousSteps: parseArr(r.previous_steps_json),
    remainingSteps: parseArr(r.remaining_steps_json),
    status: r.status,
    riskLevel: r.risk_level,
    source: r.source,
    contextSummary: r.context_summary,
    failureReason: r.failure_reason,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
    version: r.version,
    lastEventTsMs: r.last_event_ts_ms,
    managerApprovalStatus: r.manager_approval_status,
    externalVerifiedAt: r.external_verified_at,
    recoveredFromCrash: r.recovered_from_crash === 1,
    recoveryNote: r.recovery_note,
    archivedAt: r.archived_at,
    expiresAt: r.expires_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastAttemptAt: r.last_attempt_at,
  };
}

export class DurableAutonomyStore {
  private readonly db: Database.Database;
  private duplicateAttempts = 0;

  constructor(targetDb: Database.Database) {
    this.db = targetDb;
    try {
      this.db.pragma('busy_timeout = 5000');
    } catch {
      // readonly connections may reject pragma writes
    }
  }

  private safeId(prefix: string, seed: string): string {
    return `${prefix}_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 14)}`;
  }

  createOrGetProcess(input: {
    idempotencyKey: string;
    conversationId: string;
    customerRefHash: string;
    processType: string;
    currentStep: string;
    previousSteps?: string[];
    remainingSteps?: string[];
    status?: DurableProcessStatus;
    riskLevel: AutonomyRiskLevel;
    source?: string;
    contextSummary?: string;
    maxAttempts?: number;
    eventTsMs?: number;
    ttlHours?: number;
    nowIso?: string;
    simulateThrowAfterInsert?: boolean;
  }): DurableOperationResult {
    const nowIso = input.nowIso ?? new Date().toISOString();
    const nowMs = input.eventTsMs ?? Date.now();
    const initialStatus: DurableProcessStatus = input.status ?? 'pending';
    const processId = this.safeId('prc', `${input.conversationId}:${input.processType}:${input.idempotencyKey}`);
    const expiresAt =
      typeof input.ttlHours === 'number' && input.ttlHours > 0
        ? new Date(Date.parse(nowIso) + input.ttlHours * 3_600_000).toISOString()
        : null;

    const tx = this.db.transaction((): DurableOperationResult => {
      // 1. Check idempotency key FIRST (strict ownership check!)
      const existingByKey = this.db
        .prepare('SELECT * FROM autonomy_processes WHERE idempotency_key = ?')
        .get(input.idempotencyKey) as RawProcessRow | undefined;

      if (existingByKey) {
        if (
          existingByKey.conversation_id !== input.conversationId ||
          existingByKey.customer_ref_hash !== input.customerRefHash
        ) {
          return {
            ok: false,
            code: 'ownership_mismatch',
            reasonHe: 'מפתח Idempotency שייך ללקוח או לשיחה אחרת — הגישה נחסמה.',
            value: null,
          };
        }
        this.duplicateAttempts += 1;
        return {
          ok: true,
          code: 'duplicate_idempotency',
          reasonHe: 'תהליך עם אותו מפתח Idempotency כבר קיים — הוחזרה הרשומה הקיימת ללא יצירת כפילות.',
          value: mapProcessRow(existingByKey),
        };
      }

      // 2. Check active logical uniqueness (conversationId + processType)
      const activeSameLogical = this.db
        .prepare(
          `SELECT * FROM autonomy_processes
           WHERE conversation_id = ? AND process_type = ?
             AND status IN ('pending','in_progress','awaiting_approval','ambiguous_needs_check')
             AND archived_at IS NULL`
        )
        .get(input.conversationId, input.processType) as RawProcessRow | undefined;

      if (activeSameLogical) {
        this.duplicateAttempts += 1;
        return {
          ok: false,
          code: 'active_logical_conflict',
          reasonHe: 'כבר קיים תהליך פעיל מאותו סוג עבור שיחה זו — לא נפתחה רשומה כפולה.',
          value: mapProcessRow(activeSameLogical),
        };
      }

      const approvalStatus = initialStatus === 'awaiting_approval' ? 'pending' : 'none';
      const safeContext = sanitizePersistenceText(input.contextSummary ?? '', 220);

      this.db
        .prepare(
          `INSERT INTO autonomy_processes (
            process_id, idempotency_key, conversation_id, customer_ref_hash,
            process_type, current_step, previous_steps_json, remaining_steps_json,
            status, risk_level, source, context_summary,
            attempts, max_attempts, version, last_event_ts_ms,
            manager_approval_status, expires_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?, ?, ?, ?)`
        )
        .run(
          processId,
          input.idempotencyKey,
          input.conversationId,
          input.customerRefHash,
          input.processType,
          sanitizePersistenceText(input.currentStep, 80),
          JSON.stringify((input.previousSteps ?? []).map((s) => sanitizePersistenceText(s, 60))),
          JSON.stringify((input.remainingSteps ?? []).map((s) => sanitizePersistenceText(s, 60))),
          initialStatus,
          input.riskLevel,
          sanitizePersistenceText(input.source ?? 'decision_engine', 60),
          safeContext,
          Math.max(1, Math.min(10, input.maxAttempts ?? 3)),
          nowMs,
          approvalStatus,
          expiresAt,
          nowIso,
          nowIso
        );

      if (input.simulateThrowAfterInsert) {
        throw new Error('simulated_tx_rollback');
      }

      this.db
        .prepare(
          `INSERT INTO autonomy_process_events (process_id, event_type, from_status, to_status, actor, reason, version, created_at)
           VALUES (?, 'created', NULL, ?, 'system', ?, 1, ?)`
        )
        .run(processId, initialStatus, 'פתיחת תהליך מתמשך חדש', nowIso);

      const created = this.db
        .prepare('SELECT * FROM autonomy_processes WHERE process_id = ?')
        .get(processId) as RawProcessRow;

      return { ok: true, code: 'ok', reasonHe: 'התהליך נשמר באופן עמיד.', value: mapProcessRow(created) };
    });

    try {
      return tx();
    } catch (err) {
      return {
        ok: false,
        code: 'db_error',
        reasonHe: sanitizePersistenceText(err instanceof Error ? err.message : String(err)),
        value: null,
      };
    }
  }

  transitionProcess(input: {
    processId: string;
    conversationId: string;
    customerRefHash: string;
    expectedVersion: number;
    toStatus: DurableProcessStatus;
    actor: 'bot' | 'system' | 'manager' | 'customer';
    reason: string;
    eventTsMs?: number;
    currentStep?: string;
    incrementAttempt?: boolean;
    failureReason?: string | null;
    verifiedOutcome?: boolean;
    managerApprovalGranted?: boolean;
    managerApprovalDecision?: 'approved' | 'rejected';
    nowIso?: string;
  }): DurableOperationResult {
    const nowIso = input.nowIso ?? new Date().toISOString();
    const nowMs = input.eventTsMs ?? Date.now();

    const tx = this.db.transaction((): DurableOperationResult => {
      const row = this.db
        .prepare('SELECT * FROM autonomy_processes WHERE process_id = ?')
        .get(input.processId) as RawProcessRow | undefined;

      if (!row) {
        return { ok: false, code: 'not_found', reasonHe: 'התהליך לא נמצא.', value: null };
      }
      if (
        row.conversation_id !== input.conversationId ||
        row.customer_ref_hash !== input.customerRefHash
      ) {
        return {
          ok: false,
          code: 'ownership_mismatch',
          reasonHe: 'ניסיון גישה/שינוי לתהליך של לקוח אחר נחסם.',
          value: null,
        };
      }
      // Late/stale message protection
      if (input.eventTsMs !== undefined && input.eventTsMs < row.last_event_ts_ms) {
        return {
          ok: false,
          code: 'stale_late_message',
          reasonHe: 'הודעה מאוחרת אינה יכולה לדרוס סטטוס עדכני יותר.',
          value: mapProcessRow(row),
        };
      }
      // Optimistic locking
      if (row.version !== input.expectedVersion) {
        return {
          ok: false,
          code: 'version_conflict',
          reasonHe: `התנגשות גרסה (צפוי ${input.expectedVersion}, קיים ${row.version}) — נמנע עדכון דורס.`,
          value: mapProcessRow(row),
        };
      }
      if (!canTransitionProcessStatus(row.status, input.toStatus)) {
        return {
          ok: false,
          code: 'invalid_transition',
          reasonHe: `מעבר לא חוקי מ-${row.status} אל ${input.toStatus}.`,
          value: mapProcessRow(row),
        };
      }
      // NEVER mark completed without verified outcome!
      if (input.toStatus === 'completed' && !input.verifiedOutcome) {
        return {
          ok: false,
          code: 'unverified_completion_blocked',
          reasonHe: 'לא ניתן לסמן תהליך כ-completed ללא הוכחת השלמה מאומתת.',
          value: mapProcessRow(row),
        };
      }
      // NEVER allow spoofed manager approval or unapproved execution!
      if (input.managerApprovalDecision && input.actor !== 'manager') {
        return {
          ok: false,
          code: 'unapproved_execution_blocked',
          reasonHe: 'אישור מנהל יכול להירשם אך ורק על ידי actor=manager.',
          value: mapProcessRow(row),
        };
      }
      if (
        row.status === 'awaiting_approval' &&
        input.toStatus === 'in_progress' &&
        !(input.actor === 'manager' && input.managerApprovalGranted)
      ) {
        return {
          ok: false,
          code: 'unapproved_execution_blocked',
          reasonHe: 'תהליך הממתין לאישור מנהל אינו יכול לעבור לביצוע ללא אישור מפורש.',
          value: mapProcessRow(row),
        };
      }

      const nextVersion = row.version + 1;
      const nextAttempts = row.attempts + (input.incrementAttempt ? 1 : 0);
      const nextApproval =
        input.toStatus === 'awaiting_approval'
          ? 'pending'
          : input.actor === 'manager' && input.managerApprovalDecision
            ? input.managerApprovalDecision
            : row.manager_approval_status;
      const externalVerifiedAt =
        input.toStatus === 'completed' && input.verifiedOutcome ? nowIso : row.external_verified_at;
      const safeReason = sanitizePersistenceText(input.reason, 220);
      const safeFailure =
        input.failureReason !== undefined
          ? input.failureReason
            ? sanitizePersistenceText(input.failureReason, 220)
            : null
          : row.failure_reason;

      const info = this.db
        .prepare(
          `UPDATE autonomy_processes
           SET status = ?, current_step = ?, attempts = ?, failure_reason = ?,
               version = ?, last_event_ts_ms = ?, manager_approval_status = ?,
               external_verified_at = ?, updated_at = ?,
               last_attempt_at = CASE WHEN ? = 1 THEN ? ELSE last_attempt_at END
           WHERE process_id = ? AND version = ?`
        )
        .run(
          input.toStatus,
          sanitizePersistenceText(input.currentStep ?? row.current_step, 80),
          nextAttempts,
          safeFailure,
          nextVersion,
          Math.max(row.last_event_ts_ms, nowMs),
          nextApproval,
          externalVerifiedAt,
          nowIso,
          input.incrementAttempt ? 1 : 0,
          nowIso,
          input.processId,
          input.expectedVersion
        );

      if (info.changes !== 1) {
        return {
          ok: false,
          code: 'version_conflict',
          reasonHe: 'עדכון מקביל שינה את התהליך — נדרש ניסיון מחדש עם גרסה עדכנית.',
          value: null,
        };
      }

      this.db
        .prepare(
          `INSERT INTO autonomy_process_events (process_id, event_type, from_status, to_status, actor, reason, version, created_at)
           VALUES (?, 'status_change', ?, ?, ?, ?, ?, ?)`
        )
        .run(input.processId, row.status, input.toStatus, input.actor, safeReason, nextVersion, nowIso);

      const updated = this.db
        .prepare('SELECT * FROM autonomy_processes WHERE process_id = ?')
        .get(input.processId) as RawProcessRow;

      return { ok: true, code: 'ok', reasonHe: 'סטטוס התהליך עודכן ותועד.', value: mapProcessRow(updated) };
    });

    try {
      return tx();
    } catch (err) {
      return {
        ok: false,
        code: 'db_error',
        reasonHe: sanitizePersistenceText(err instanceof Error ? err.message : String(err)),
        value: null,
      };
    }
  }

  getProcessForOwner(
    processId: string,
    conversationId: string,
    customerRefHash: string
  ): DurableOperationResult {
    const row = this.db
      .prepare('SELECT * FROM autonomy_processes WHERE process_id = ?')
      .get(processId) as RawProcessRow | undefined;
    if (!row) {
      return { ok: false, code: 'not_found', reasonHe: 'התהליך לא נמצא.', value: null };
    }
    if (row.conversation_id !== conversationId || row.customer_ref_hash !== customerRefHash) {
      return {
        ok: false,
        code: 'ownership_mismatch',
        reasonHe: 'אין הרשאה לצפות בתהליך של לקוח אחר.',
        value: null,
      };
    }
    return { ok: true, code: 'ok', reasonHe: 'אומתה בעלות על התהליך.', value: mapProcessRow(row) };
  }

  getProcessHistoryForOwner(
    processId: string,
    conversationId: string,
    customerRefHash: string
  ): DurableOperationResult<DurableProcessEvent[]> {
    const owned = this.getProcessForOwner(processId, conversationId, customerRefHash);
    if (!owned.ok) return { ok: false, code: owned.code, reasonHe: owned.reasonHe, value: null };
    const rows = this.db
      .prepare('SELECT * FROM autonomy_process_events WHERE process_id = ? ORDER BY id ASC')
      .all(processId) as Array<{
      id: number;
      process_id: string;
      event_type: string;
      from_status: string | null;
      to_status: string;
      actor: string;
      reason: string;
      version: number;
      created_at: string;
    }>;
    return {
      ok: true,
      code: 'ok',
      reasonHe: 'היסטוריית התהליך נשלפה.',
      value: rows.map((r) => ({
        id: r.id,
        processId: r.process_id,
        eventType: r.event_type,
        fromStatus: r.from_status,
        toStatus: r.to_status,
        actor: r.actor,
        reason: r.reason,
        version: r.version,
        createdAt: r.created_at,
      })),
    };
  }

  listOpenByConversation(
    conversationId: string,
    customerRefHash: string
  ): DurableProcessRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM autonomy_processes
         WHERE conversation_id = ? AND customer_ref_hash = ?
           AND status IN ('pending','in_progress','awaiting_approval','ambiguous_needs_check')
           AND archived_at IS NULL
         ORDER BY updated_at DESC`
      )
      .all(conversationId, customerRefHash) as RawProcessRow[];
    return rows.map(mapProcessRow);
  }

  listAllByConversation(
    conversationId: string,
    customerRefHash: string,
    limit = 20
  ): DurableProcessRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM autonomy_processes
         WHERE conversation_id = ? AND customer_ref_hash = ?
         ORDER BY updated_at DESC LIMIT ?`
      )
      .all(conversationId, customerRefHash, Math.max(1, Math.min(100, limit))) as RawProcessRow[];
    return rows.map(mapProcessRow);
  }

  recordAudit(entry: Omit<DurableAuditEntry, 'auditId' | 'createdAt'> & { createdAt?: string }): DurableAuditEntry {
    const createdAt = entry.createdAt ?? new Date().toISOString();
    const auditId = this.safeId('aud', `${entry.decisionId}:${entry.actionType}:${createdAt}:${Math.random()}`);
    const cleanReason = sanitizePersistenceText(entry.decisionReason, 220);
    const cleanSource = sanitizePersistenceText(entry.dataSource, 80);

    this.db
      .prepare(
        `INSERT INTO autonomy_audit_records (
          audit_id, decision_id, process_id, action_type, permission_result,
          risk_level, risk_score, data_source, confidence, decision_reason,
          verified_outcome, approval_status, duration_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        auditId,
        sanitizePersistenceText(entry.decisionId, 60),
        entry.processId ? sanitizePersistenceText(entry.processId, 60) : null,
        sanitizePersistenceText(entry.actionType, 60),
        entry.permissionResult,
        entry.riskLevel,
        Math.max(0, Math.min(100, entry.riskScore)),
        cleanSource,
        Math.max(0, Math.min(1, entry.confidence)),
        cleanReason,
        entry.verifiedOutcome,
        entry.approvalStatus,
        Number(Math.max(0, entry.durationMs).toFixed(3)),
        createdAt
      );

    return { ...entry, auditId, decisionReason: cleanReason, dataSource: cleanSource, createdAt };
  }

  listAuditRecords(limit = 50): DurableAuditEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM autonomy_audit_records ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, limit))) as Array<{
      audit_id: string;
      decision_id: string;
      process_id: string | null;
      action_type: string;
      permission_result: DurableAuditEntry['permissionResult'];
      risk_level: AutonomyRiskLevel;
      risk_score: number;
      data_source: string;
      confidence: number;
      decision_reason: string;
      verified_outcome: DurableAuditEntry['verifiedOutcome'];
      approval_status: DurableAuditEntry['approvalStatus'];
      duration_ms: number;
      created_at: string;
    }>;
    return rows.map((r) => ({
      auditId: r.audit_id,
      decisionId: r.decision_id,
      processId: r.process_id,
      actionType: r.action_type,
      permissionResult: r.permission_result,
      riskLevel: r.risk_level,
      riskScore: r.risk_score,
      dataSource: r.data_source,
      confidence: r.confidence,
      decisionReason: r.decision_reason,
      verifiedOutcome: r.verified_outcome,
      approvalStatus: r.approval_status,
      durationMs: r.duration_ms,
      createdAt: r.created_at,
    }));
  }

  // -------------------------------------------------------------------------
  // 7. Crash Recovery Engine (idempotent, NEVER re-executes external actions!)
  // -------------------------------------------------------------------------

  recoverAfterRestart(opts?: {
    executionGuard?: AutonomyExecutionGuard;
    isSimulated?: boolean;
    nowIso?: string;
  }): CrashRecoveryRunSummary {
    const startedPerf = performance.now();
    const startedAt = opts?.nowIso ?? new Date().toISOString();
    let loadedCount = 0;
    let interruptedCount = 0;
    let ambiguousCount = 0;
    let recoveredCount = 0;
    let failuresCount = 0;

    const tx = this.db.transaction(() => {
      const openRows = this.db
        .prepare(
          `SELECT * FROM autonomy_processes
           WHERE status IN ('pending','in_progress','awaiting_approval','ambiguous_needs_check')
             AND archived_at IS NULL`
        )
        .all() as RawProcessRow[];

      loadedCount = openRows.length;

      for (const row of openRows) {
        try {
          if (row.status === 'in_progress') {
            interruptedCount += 1;
            // NEVER mark completed on restart without verified external proof!
            if (!row.external_verified_at) {
              const nextVersion = row.version + 1;
              this.db
                .prepare(
                  `UPDATE autonomy_processes
                   SET status = 'ambiguous_needs_check',
                       recovered_from_crash = 1,
                       recovery_note = 'התהליך נקטע באמצע באתחול שרת — אין הוכחת השלמה ולכן מסומן לבדיקה לפני ניסיון חוזר.',
                       version = ?,
                       updated_at = ?
                   WHERE process_id = ? AND version = ?`
                )
                .run(nextVersion, startedAt, row.process_id, row.version);

              this.db
                .prepare(
                  `INSERT INTO autonomy_process_events (process_id, event_type, from_status, to_status, actor, reason, version, created_at)
                   VALUES (?, 'crash_recovery', 'in_progress', 'ambiguous_needs_check', 'system', ?, ?, ?)`
                )
                .run(
                  row.process_id,
                  'זוהה תהליך שנקטע באתחול שרת ללא אישור השלמה — הועבר לבדיקה.',
                  nextVersion,
                  startedAt
                );

              ambiguousCount += 1;
              recoveredCount += 1;
            }
            if (opts?.executionGuard) {
              opts.executionGuard.checkAndReserve(
                {
                  conversationId: row.conversation_id,
                  actionType: row.process_type,
                  idempotencyKey: row.idempotency_key,
                },
                { reserveIfAllowed: true }
              );
              opts.executionGuard.markAmbiguous(row.idempotency_key, 'restored_after_crash');
            }
          } else if (row.status === 'ambiguous_needs_check') {
            ambiguousCount += 1;
            // Idempotent: restore into execution guard as ambiguous without duplicating events
            if (opts?.executionGuard) {
              opts.executionGuard.checkAndReserve(
                {
                  conversationId: row.conversation_id,
                  actionType: row.process_type,
                  idempotencyKey: row.idempotency_key,
                },
                { reserveIfAllowed: true }
              );
              opts.executionGuard.markAmbiguous(row.idempotency_key, 'already_ambiguous_on_recovery');
            }
          } else {
            // pending / awaiting_approval — restore idempotency reservation as in_progress so it cannot duplicate
            if (opts?.executionGuard) {
              opts.executionGuard.checkAndReserve(
                {
                  conversationId: row.conversation_id,
                  actionType: row.process_type,
                  idempotencyKey: row.idempotency_key,
                },
                { reserveIfAllowed: true }
              );
            }
            recoveredCount += 1;
          }
        } catch {
          failuresCount += 1;
        }
      }
    });

    try {
      tx();
    } catch {
      failuresCount += 1;
    }

    const finishedAt = new Date().toISOString();
    const durationMs = Number((performance.now() - startedPerf).toFixed(3));
    const runId = this.safeId('rec', `${startedAt}:${Math.random()}`);
    const note = `נטענו ${loadedCount} תהליכים פתוחים, ${interruptedCount} נקטעו וסומנו לבדיקה, 0 פעולות חיצוניות בוצעו מחדש.`;

    try {
      this.db
        .prepare(
          `INSERT INTO autonomy_recovery_runs (
            run_id, started_at, finished_at, duration_ms,
            loaded_count, interrupted_count, ambiguous_count,
            recovered_count, failures_count, note, is_simulated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          runId,
          startedAt,
          finishedAt,
          durationMs,
          loadedCount,
          interruptedCount,
          ambiguousCount,
          recoveredCount,
          failuresCount,
          note,
          opts?.isSimulated ? 1 : 0
        );
    } catch {
      failuresCount += 1;
    }

    return {
      runId,
      startedAt,
      finishedAt,
      durationMs,
      loadedCount,
      interruptedCount,
      ambiguousCount,
      recoveredCount,
      failuresCount,
      note,
      isSimulated: Boolean(opts?.isSimulated),
    };
  }

  // -------------------------------------------------------------------------
  // 8. Expiration, Controlled Archival & Bounded Retention (NEVER deletes active!)
  // -------------------------------------------------------------------------

  expireAndArchive(opts?: {
    nowIso?: string;
    archiveTerminalOlderThanDays?: number;
    maxAuditRows?: number;
  }): { expiredCount: number; archivedCount: number; trimmedAuditRows: number } {
    const nowIso = opts?.nowIso ?? new Date().toISOString();
    const archiveDays = opts?.archiveTerminalOlderThanDays ?? 30;
    const archiveCutoff = new Date(Date.parse(nowIso) - archiveDays * 86_400_000).toISOString();
    const maxAuditRows = opts?.maxAuditRows ?? 5000;

    let expiredCount = 0;
    let archivedCount = 0;
    let trimmedAuditRows = 0;

    const tx = this.db.transaction(() => {
      // Only expire pending/in_progress records with explicit expires_at in the past.
      // NEVER expire awaiting_approval records that still need manager handling!
      const expRows = this.db
        .prepare(
          `SELECT process_id, status, version FROM autonomy_processes
           WHERE expires_at IS NOT NULL AND expires_at <= ?
             AND status = 'pending' AND archived_at IS NULL`
        )
        .all(nowIso) as Array<{ process_id: string; status: DurableProcessStatus; version: number }>;

      for (const r of expRows) {
        const nextVer = r.version + 1;
        this.db
          .prepare(
            "UPDATE autonomy_processes SET status = 'expired', version = ?, updated_at = ? WHERE process_id = ? AND version = ?"
          )
          .run(nextVer, nowIso, r.process_id, r.version);
        this.db
          .prepare(
            `INSERT INTO autonomy_process_events (process_id, event_type, from_status, to_status, actor, reason, version, created_at)
             VALUES (?, 'expired', ?, 'expired', 'system', 'פג תוקף התהליך — ההיסטוריה נשמרה.', ?, ?)`
          )
          .run(r.process_id, r.status, nextVer, nowIso);
        expiredCount += 1;
      }

      // Archive only terminal statuses older than archiveDays (preserves records forever)
      const archInfo = this.db
        .prepare(
          `UPDATE autonomy_processes SET archived_at = ?
           WHERE status IN ('completed','failed','cancelled','expired')
             AND archived_at IS NULL AND updated_at <= ?`
        )
        .run(nowIso, archiveCutoff);
      archivedCount = archInfo.changes;

      // Trim only overflow audit records beyond retention cap
      const cntRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM autonomy_audit_records')
        .get() as { cnt: number };
      if (cntRow.cnt > maxAuditRows) {
        const delCount = cntRow.cnt - maxAuditRows;
        const delInfo = this.db
          .prepare(
            `DELETE FROM autonomy_audit_records
             WHERE audit_id IN (
               SELECT audit_id FROM autonomy_audit_records ORDER BY created_at ASC LIMIT ?
             )`
          )
          .run(delCount);
        trimmedAuditRows = delInfo.changes;
      }
    });

    tx();
    return { expiredCount, archivedCount, trimmedAuditRows };
  }

  // -------------------------------------------------------------------------
  // 9. Recovery Metrics (Real measured values only)
  // -------------------------------------------------------------------------

  getMetrics(staleHours = 24): RecoveryMetricsSnapshot {
    const staleCutoff = new Date(Date.now() - staleHours * 3_600_000).toISOString();

    const pRow = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN recovered_from_crash = 1 THEN 1 ELSE 0 END), 0) AS recovered_cnt,
           COALESCE(SUM(CASE WHEN status = 'ambiguous_needs_check' THEN 1 ELSE 0 END), 0) AS ambiguous_cnt,
           COALESCE(SUM(CASE WHEN status IN ('pending','in_progress','awaiting_approval','ambiguous_needs_check') AND (updated_at <= ? OR (status = 'ambiguous_needs_check' AND created_at <= ?)) THEN 1 ELSE 0 END), 0) AS stale_cnt
         FROM autonomy_processes WHERE archived_at IS NULL`
      )
      .get(staleCutoff, staleCutoff) as { recovered_cnt: number; ambiguous_cnt: number; stale_cnt: number };

    const rRow = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(interrupted_count), 0) AS interrupted_sum,
           COALESCE(SUM(recovered_count), 0) AS recovered_sum,
           COALESCE(SUM(failures_count), 0) AS failures_sum,
           AVG(duration_ms) AS avg_ms
         FROM autonomy_recovery_runs`
      )
      .get() as {
      interrupted_sum: number;
      recovered_sum: number;
      failures_sum: number;
      avg_ms: number | null;
    };

    const totalRecoveryAttempts = rRow.recovered_sum + rRow.failures_sum;
    const successfulRecoveryRate =
      totalRecoveryAttempts > 0
        ? Number(((rRow.recovered_sum / totalRecoveryAttempts) * 100).toFixed(1))
        : null;

    return {
      recoveredProcessesCount: pRow.recovered_cnt,
      interruptedProcessesCount: rRow.interrupted_sum,
      ambiguousProcessesCount: pRow.ambiguous_cnt,
      duplicateProcessAttempts: this.duplicateAttempts,
      recoveryFailuresCount: rRow.failures_sum,
      staleProcessCount: pRow.stale_cnt,
      successfulRecoveryRate,
      averageRecoveryTimeMs: rRow.avg_ms === null ? null : Number(rRow.avg_ms.toFixed(2)),
    };
  }

  // -------------------------------------------------------------------------
  // 10. Read-Only Decision Center Persistence Snapshot
  // -------------------------------------------------------------------------

  getDecisionCenterPersistenceSnapshot(opts?: {
    days?: number;
    status?: string;
    processType?: string;
    riskLevel?: string;
    limit?: number;
  }) {
    const days = opts?.days ?? 30;
    const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
    const conditions: string[] = ['created_at >= ?', 'archived_at IS NULL'];
    const params: unknown[] = [sinceIso];

    if (opts?.status && opts.status !== 'all') {
      conditions.push('status = ?');
      params.push(opts.status);
    }
    if (opts?.processType && opts.processType !== 'all') {
      conditions.push('process_type = ?');
      params.push(opts.processType);
    }
    if (opts?.riskLevel && opts.riskLevel !== 'all') {
      conditions.push('risk_level = ?');
      params.push(opts.riskLevel);
    }

    const limit = Math.max(1, Math.min(100, opts?.limit ?? 30));
    const rows = this.db
      .prepare(
        `SELECT * FROM autonomy_processes WHERE ${conditions.join(' AND ')} ORDER BY updated_at DESC LIMIT ?`
      )
      .all(...params, limit) as RawProcessRow[];

    const countsRow = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status IN ('pending','in_progress','awaiting_approval','ambiguous_needs_check') THEN 1 ELSE 0 END), 0) AS open_cnt,
           COALESCE(SUM(CASE WHEN recovered_from_crash = 1 THEN 1 ELSE 0 END), 0) AS recovered_cnt,
           COALESCE(SUM(CASE WHEN status = 'ambiguous_needs_check' THEN 1 ELSE 0 END), 0) AS ambiguous_cnt,
           COALESCE(SUM(CASE WHEN status = 'awaiting_approval' THEN 1 ELSE 0 END), 0) AS awaiting_cnt,
           COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_cnt,
           COALESCE(SUM(CASE WHEN status = 'completed' AND external_verified_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS verified_completed_cnt
         FROM autonomy_processes
         WHERE created_at >= ? AND archived_at IS NULL`
      )
      .get(sinceIso) as {
      open_cnt: number;
      recovered_cnt: number;
      ambiguous_cnt: number;
      awaiting_cnt: number;
      failed_cnt: number;
      verified_completed_cnt: number;
    };

    const metrics = this.getMetrics();
    const recentAudits = this.listAuditRecords(15).map((a) => ({
      auditId: a.auditId,
      decisionId: a.decisionId,
      processId: a.processId,
      actionType: a.actionType,
      permissionResult: a.permissionResult,
      riskLevel: a.riskLevel,
      verifiedOutcome: a.verifiedOutcome,
      approvalStatus: a.approvalStatus,
      decisionReason: a.decisionReason,
      createdAt: a.createdAt,
    }));

    return {
      counts: {
        openProcesses: countsRow.open_cnt,
        recoveredProcesses: countsRow.recovered_cnt,
        ambiguousProcesses: countsRow.ambiguous_cnt,
        awaitingApproval: countsRow.awaiting_cnt,
        failedProcesses: countsRow.failed_cnt,
        verifiedCompleted: countsRow.verified_completed_cnt,
      },
      metrics,
      processes: rows.map((r) => {
        const createdMs = Date.parse(r.created_at);
        const waitHours = Number.isFinite(createdMs)
          ? Math.max(0, Number(((Date.now() - createdMs) / 3_600_000).toFixed(1)))
          : 0;
        return {
          processId: r.process_id,
          customerRef: r.customer_ref_hash,
          processType: r.process_type,
          currentStep: r.current_step,
          status: r.status,
          riskLevel: r.risk_level,
          attempts: r.attempts,
          waitHours,
          recoveredFromCrash: r.recovered_from_crash === 1,
          failureReason: r.failure_reason,
          recoveryNote: r.recovery_note,
          updatedAt: r.updated_at,
        };
      }),
      recentAudits,
    };
  }
}

// ---------------------------------------------------------------------------
// 11. Durable Continuity Intelligence (Section 9)
// ---------------------------------------------------------------------------

export interface DurableContinuityReport {
  isReturningAfterGap: boolean;
  isAskingAboutPreviousRequest: boolean;
  hasOpenProcess: boolean;
  hasAmbiguousInterrupted: boolean;
  hasCompletedProcess: boolean;
  relationToPrevious: 'continuing_open' | 'status_check' | 'unrelated_new' | 'ambiguous_followup' | 'none';
  guidanceHe: string;
  activeProcessIds: string[];
  ambiguousProcessIds: string[];
  completedProcessIds: string[];
}

export function evaluateDurableContinuity(params: {
  userText: string;
  conversationId: string;
  customerRefHash: string;
  store: DurableAutonomyStore;
  nowMs?: number;
  gapHoursThreshold?: number;
}): DurableContinuityReport {
  const nowMs = params.nowMs ?? Date.now();
  const gapMs = (params.gapHoursThreshold ?? 6) * 3_600_000;
  const all = params.store.listAllByConversation(params.conversationId, params.customerRefHash, 15);
  const open = all.filter((p) =>
    p.status === 'pending' ||
    p.status === 'in_progress' ||
    p.status === 'awaiting_approval' ||
    p.status === 'ambiguous_needs_check'
  );
  const ambiguous = open.filter((p) => p.status === 'ambiguous_needs_check');
  const completed = all.filter((p) => p.status === 'completed' && p.externalVerifiedAt !== null);

  const latest = all[0];
  const latestMs = latest ? Date.parse(latest.updatedAt) : NaN;
  const isReturningAfterGap = Number.isFinite(latestMs) && nowMs - latestMs >= gapMs;

  const clean = sanitizePersistenceText(params.userText, 200);
  const isAskingAboutPreviousRequest =
    /(?:מה\s+קרה\s+(?:עם|ל)|מה\s+עם\s+הבקשה|יש\s+עדכון|סטטוס\s+בקשה|טיפלתם|התקדמות|מה\s+נסגר\s+עם)/i.test(clean);

  const continuesOpen =
    open.length > 0 &&
    (isAskingAboutPreviousRequest ||
      open.some(
        (p) =>
          (p.processType.includes('freeze') && /הקפא|תאריך|מתי|חזור/.test(clean)) ||
          (p.processType.includes('payment') && /תשלום|חיוב|ביט|אשראי|קבלה/.test(clean)) ||
          (p.processType.includes('cancel') && /ביטול|לבטל|מנוי/.test(clean))
      ));

  let relationToPrevious: DurableContinuityReport['relationToPrevious'] = 'none';
  let guidanceHe = 'אין תהליך מתמשך פתוח — ניתן להתחיל טיפול כרגיל.';

  if (ambiguous.length > 0 && (isAskingAboutPreviousRequest || continuesOpen)) {
    relationToPrevious = 'ambiguous_followup';
    guidanceHe =
      'קיים תהליך שנקטע ולא אומת אם הושלם — חובה להבהיר בכנות שהנושא בבדיקה ואסור להמציא הצלחה.';
  } else if (isAskingAboutPreviousRequest && all.length > 0) {
    relationToPrevious = 'status_check';
    guidanceHe =
      open.length > 0
        ? `הלקוח שואל על בקשה קודמת שעדיין פתוחה (${open[0].status}) — למסור סטטוס עדכני ומאומת בלבד.`
        : completed.length > 0
          ? 'הבקשה הקודמת הושלמה באופן מאומת.'
          : 'אין עדכון מאומת לבקשה הקודמת — להציע בדיקה אנושית.';
  } else if (continuesOpen) {
    relationToPrevious = 'continuing_open';
    guidanceHe = `הודעה זו ממשיכה את התהליך הפתוח (${open[0].processId}) — לא לפתוח תהליך כפול.`;
  } else if (all.length > 0) {
    relationToPrevious = 'unrelated_new';
    guidanceHe = 'נושא חדש שאינו תלוי בתהליך הקודם — לשמור על בידוד התהליך הפתוח.';
  }

  return {
    isReturningAfterGap,
    isAskingAboutPreviousRequest,
    hasOpenProcess: open.length > 0,
    hasAmbiguousInterrupted: ambiguous.length > 0,
    hasCompletedProcess: completed.length > 0,
    relationToPrevious,
    guidanceHe,
    activeProcessIds: open.map((p) => p.processId),
    ambiguousProcessIds: ambiguous.map((p) => p.processId),
    completedProcessIds: completed.map((p) => p.processId),
  };
}
