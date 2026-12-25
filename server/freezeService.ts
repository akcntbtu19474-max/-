import { enqueueAlertForAllManagers } from './alertService.ts';
import {
  addDaysToYmd,
  arboxService,
  formatIsraelDateYmd,
  getArboxApiCapabilities,
  isValidHoldReasonId,
  type ArboxHoldReasonRecord,
  type ArboxMembershipHoldRecord,
  type ArboxMembershipRecord,
} from './arboxService.ts';
import { db, logActivity } from './db.ts';
import { formatInternationalPhoneE164, normalizePhoneNumber } from './phone.ts';
import type { ResolvedTurnContext } from './conversationState.ts';

export type FreezeActionType = 'freeze' | 'unfreeze';

export type FreezeRequestStatus =
  | 'collecting'
  | 'pending_approval'
  | 'approved_pending_manual_action'
  | 'approved'
  | 'rejected'
  | 'executed_in_arbox'
  | 'failed'
  | 'cancelled'
  | 'needs_review';

export type FreezeArboxVerificationStatus =
  | 'verified'
  | 'manual_verification_required'
  | 'not_supported_by_api';

export type FreezeDraftStage =
  | 'awaiting_membership'
  | 'awaiting_hold'
  | 'awaiting_dates'
  | 'awaiting_reason'
  | 'awaiting_confirmation'
  | null;

export interface FreezeCandidateOption {
  index: number;
  kind: 'membership' | 'hold' | 'reason';
  id: string;
  membershipUserId?: string;
  label: string;
  startDate?: string | null;
  endDate?: string | null;
}

export interface FreezeRequestRecord {
  id: number;
  requestCode: string;
  actionType: FreezeActionType;
  conversationId: string | null;
  customerPhone: string;
  customerName: string | null;
  arboxUserId: string | null;
  membershipUserId: string | null;
  membershipHoldId: string | null;
  membershipLabel: string | null;
  startDate: string | null;
  endDate: string | null;
  durationDays: number | null;
  reason: string | null;
  holdReasonId: string | null;
  notes: string | null;
  arboxVerificationStatus: FreezeArboxVerificationStatus;
  arboxResponseJson: string | null;
  status: FreezeRequestStatus;
  draftStage: FreezeDraftStage;
  candidates: FreezeCandidateOption[];
  approvedByPhone: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  decisionNote: string | null;
  executionNote: string | null;
  executedAt: string | null;
  attemptCount: number;
  lastError: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FreezeAuditLogRecord {
  id: number;
  requestCode: string;
  actorType: 'customer' | 'bot' | 'manager' | 'system';
  actorId: string | null;
  action: string;
  details: string;
  createdAt: string;
}

const REQUEST_EXPIRY_HOURS = 72;

const FREEZE_STATUS_HE: Record<FreezeRequestStatus, string> = {
  collecting: 'באיסוף פרטי הקפאה',
  pending_approval: 'ממתינה לאישור מנהל (הקפאה)',
  approved_pending_manual_action: 'אושרה — ממתינה להקפאה ידנית ב-Arbox',
  approved: 'אושרה — בביצוע הקפאה ב-Arbox',
  rejected: 'נדחתה (הקפאה)',
  executed_in_arbox: 'בוצעה ואומתה הקפאה ב-Arbox',
  failed: 'נכשלה בהקפאה',
  cancelled: 'בוטלה ע״י הלקוח',
  needs_review: 'דורשת בדיקת מנהל (הקפאה)',
};

const UNFREEZE_STATUS_HE: Record<FreezeRequestStatus, string> = {
  collecting: 'באיסוף פרטי החזרה מהקפאה',
  pending_approval: 'ממתינה לאישור מנהל (החזרה)',
  approved_pending_manual_action: 'אושרה — ממתינה להחזרה ידנית ב-Arbox',
  approved: 'אושרה — בביצוע ביטול הקפאה ב-Arbox',
  rejected: 'נדחתה (החזרה מהקפאה)',
  executed_in_arbox: 'בוצעה ואומתה החזרת המנוי ב-Arbox',
  failed: 'נכשלה בהחזרה מהקפאה',
  cancelled: 'בוטלה ע״י הלקוח',
  needs_review: 'דורשת בדיקת מנהל (החזרה)',
};

export function formatFreezeStatusHebrew(
  status: FreezeRequestStatus,
  actionType: FreezeActionType = 'freeze'
): string {
  const map = actionType === 'unfreeze' ? UNFREEZE_STATUS_HE : FREEZE_STATUS_HE;
  return map[status] ?? status;
}

function getActionLabelHebrew(actionType: FreezeActionType): string {
  return actionType === 'unfreeze' ? 'החזרת מנוי מהקפאה' : 'הקפאת מנוי';
}

// Strictly additive, idempotent SQLite migrations — NEVER modifies or drops existing tables.
db.exec(`
  CREATE TABLE IF NOT EXISTS membership_freeze_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_code TEXT NOT NULL UNIQUE,
    conversation_id TEXT,
    customer_phone TEXT NOT NULL,
    customer_name TEXT,
    arbox_user_id TEXT,
    membership_label TEXT,
    start_date TEXT,
    end_date TEXT,
    duration_days INTEGER,
    reason TEXT,
    arbox_verification_status TEXT NOT NULL DEFAULT 'not_supported_by_api',
    status TEXT NOT NULL CHECK (status IN (
      'collecting',
      'pending_approval',
      'approved_pending_manual_action',
      'approved',
      'rejected',
      'executed_in_arbox',
      'failed',
      'cancelled',
      'needs_review'
    )),
    approved_by_phone TEXT,
    approved_by_name TEXT,
    approved_at TEXT,
    decision_note TEXT,
    execution_note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_freeze_req_phone_status
    ON membership_freeze_requests(customer_phone, status);
  CREATE INDEX IF NOT EXISTS idx_freeze_req_status_created
    ON membership_freeze_requests(status, created_at DESC);

  CREATE TABLE IF NOT EXISTS membership_freeze_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_code TEXT NOT NULL,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('customer', 'bot', 'manager', 'system')),
    actor_id TEXT,
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_freeze_audit_code
    ON membership_freeze_audit_logs(request_code, id ASC);
`);

function ensureColumnExists(tableName: string, columnName: string, sqlDef: string): void {
  const rows = db.prepare(`PRAGMA table_info("${tableName}")`).all() as Array<{ name: string }>;
  if (rows.some((r) => r.name === columnName)) return;
  db.exec(`ALTER TABLE "${tableName}" ADD COLUMN ${columnName} ${sqlDef}`);
}

ensureColumnExists('membership_freeze_requests', 'action_type', "TEXT NOT NULL DEFAULT 'freeze'");
ensureColumnExists('membership_freeze_requests', 'membership_user_id', 'TEXT');
ensureColumnExists('membership_freeze_requests', 'membership_hold_id', 'TEXT');
ensureColumnExists('membership_freeze_requests', 'hold_reason_id', 'TEXT');
ensureColumnExists('membership_freeze_requests', 'notes', 'TEXT');
ensureColumnExists('membership_freeze_requests', 'arbox_response_json', 'TEXT');
ensureColumnExists('membership_freeze_requests', 'executed_at', 'TEXT');
ensureColumnExists('membership_freeze_requests', 'attempt_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumnExists('membership_freeze_requests', 'last_error', 'TEXT');
ensureColumnExists('membership_freeze_requests', 'expires_at', 'TEXT');
ensureColumnExists('membership_freeze_requests', 'draft_stage', 'TEXT');
ensureColumnExists('membership_freeze_requests', 'candidates_json', 'TEXT');

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_freeze_req_action_status
    ON membership_freeze_requests(action_type, status, created_at DESC);
`);

interface RawFreezeRow {
  id: number;
  request_code: string;
  action_type?: string | null;
  conversation_id: string | null;
  customer_phone: string;
  customer_name: string | null;
  arbox_user_id: string | null;
  membership_user_id?: string | null;
  membership_hold_id?: string | null;
  membership_label: string | null;
  start_date: string | null;
  end_date: string | null;
  duration_days: number | null;
  reason: string | null;
  hold_reason_id?: string | null;
  notes?: string | null;
  arbox_verification_status: FreezeArboxVerificationStatus;
  arbox_response_json?: string | null;
  status: FreezeRequestStatus;
  draft_stage?: string | null;
  candidates_json?: string | null;
  approved_by_phone: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  decision_note: string | null;
  execution_note: string | null;
  executed_at?: string | null;
  attempt_count?: number | null;
  last_error?: string | null;
  expires_at?: string | null;
  created_at: string;
  updated_at: string;
}

function parseCandidatesJson(raw: string | null | undefined): FreezeCandidateOption[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FreezeCandidateOption[]) : [];
  } catch {
    return [];
  }
}

function mapFreezeRow(row: RawFreezeRow): FreezeRequestRecord {
  const actionType: FreezeActionType = row.action_type === 'unfreeze' ? 'unfreeze' : 'freeze';
  const stage = row.draft_stage as FreezeDraftStage | undefined;
  return {
    id: row.id,
    requestCode: row.request_code,
    actionType,
    conversationId: row.conversation_id,
    customerPhone: row.customer_phone,
    customerName: row.customer_name,
    arboxUserId: row.arbox_user_id,
    membershipUserId: row.membership_user_id ?? null,
    membershipHoldId: row.membership_hold_id ?? null,
    membershipLabel: row.membership_label,
    startDate: row.start_date,
    endDate: row.end_date,
    durationDays: row.duration_days,
    reason: row.reason,
    holdReasonId: row.hold_reason_id ?? null,
    notes: row.notes ?? null,
    arboxVerificationStatus: row.arbox_verification_status,
    arboxResponseJson: row.arbox_response_json ?? null,
    status: row.status,
    draftStage: stage ?? null,
    candidates: parseCandidatesJson(row.candidates_json),
    approvedByPhone: row.approved_by_phone,
    approvedByName: row.approved_by_name,
    approvedAt: row.approved_at,
    decisionNote: row.decision_note,
    executionNote: row.execution_note,
    executedAt: row.executed_at ?? null,
    attemptCount: typeof row.attempt_count === 'number' ? row.attempt_count : 0,
    lastError: row.last_error ?? null,
    expiresAt: row.expires_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function sanitizeAuditText(raw: string): string {
  return raw
    .replace(/(?:AIza|sk-|ghp_|xox[baprs]-)[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/(api[_-]?key|token|secret|password)\s*[:=]\s*[^\s,"'}]+/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .slice(0, 500);
}

function addAuditLog(params: {
  requestCode: string;
  actorType: 'customer' | 'bot' | 'manager' | 'system';
  actorId?: string | null;
  action: string;
  details: string;
}): void {
  db.prepare(`
    INSERT INTO membership_freeze_audit_logs (
      request_code, actor_type, actor_id, action, details, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    params.requestCode,
    params.actorType,
    params.actorId ?? null,
    params.action.slice(0, 80),
    sanitizeAuditText(params.details),
    new Date().toISOString()
  );
}

export function listFreezeAuditLogs(requestCode: string): FreezeAuditLogRecord[] {
  const rows = db
    .prepare(
      'SELECT * FROM membership_freeze_audit_logs WHERE request_code = ? ORDER BY id ASC'
    )
    .all(requestCode.trim().toUpperCase()) as Array<{
    id: number;
    request_code: string;
    actor_type: 'customer' | 'bot' | 'manager' | 'system';
    actor_id: string | null;
    action: string;
    details: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    requestCode: r.request_code,
    actorType: r.actor_type,
    actorId: r.actor_id,
    action: r.action,
    details: r.details,
    createdAt: r.created_at,
  }));
}

function generateNextRequestCode(actionType: FreezeActionType): string {
  const row = db
    .prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM membership_freeze_requests')
    .get() as { max_id: number };
  const nextNum = (row?.max_id ?? 0) + 1;
  const prefix = actionType === 'unfreeze' ? 'UNFREEZE' : 'FREEZE';
  return `${prefix}-${String(nextNum).padStart(4, '0')}`;
}

export function normalizeFreezeCode(
  raw: string,
  preferredActionType?: FreezeActionType
): string | null {
  const trimmed = raw.trim().toUpperCase();
  const freezeMatch = trimmed.match(/^FREEZE-(\d{1,6})$/);
  if (freezeMatch) {
    return `FREEZE-${freezeMatch[1]!.padStart(4, '0')}`;
  }
  const unfreezeMatch = trimmed.match(/^UNFREEZE-(\d{1,6})$/);
  if (unfreezeMatch) {
    return `UNFREEZE-${unfreezeMatch[1]!.padStart(4, '0')}`;
  }
  if (/^\d{1,6}$/.test(trimmed)) {
    const padded = trimmed.padStart(4, '0');
    const prefix = preferredActionType === 'unfreeze' ? 'UNFREEZE' : 'FREEZE';
    return `${prefix}-${padded}`;
  }
  return null;
}

export function getFreezeRequestByCode(
  rawCode: string,
  preferredActionType?: FreezeActionType
): FreezeRequestRecord | null {
  const code = normalizeFreezeCode(rawCode, preferredActionType);
  if (!code) return null;
  let row = db
    .prepare('SELECT * FROM membership_freeze_requests WHERE request_code = ?')
    .get(code) as RawFreezeRow | undefined;
  if (!row && /^\d{1,6}$/.test(rawCode.trim())) {
    const altPrefix = code.startsWith('FREEZE-') ? 'UNFREEZE' : 'FREEZE';
    const altCode = `${altPrefix}-${rawCode.trim().padStart(4, '0')}`;
    row = db
      .prepare('SELECT * FROM membership_freeze_requests WHERE request_code = ?')
      .get(altCode) as RawFreezeRow | undefined;
  }
  return row ? mapFreezeRow(row) : null;
}

export function findOpenFreezeRequestForPhone(
  phoneRaw: string,
  actionType?: FreezeActionType
): FreezeRequestRecord | null {
  const e164 = formatInternationalPhoneE164(phoneRaw) ?? normalizePhoneNumber(phoneRaw);
  if (!e164) return null;
  if (actionType) {
    const row = db
      .prepare(
        `SELECT * FROM membership_freeze_requests
         WHERE customer_phone = ?
           AND action_type = ?
           AND status IN ('collecting', 'pending_approval', 'approved_pending_manual_action', 'approved')
         ORDER BY id DESC LIMIT 1`
      )
      .get(e164, actionType) as RawFreezeRow | undefined;
    return row ? mapFreezeRow(row) : null;
  }
  const row = db
    .prepare(
      `SELECT * FROM membership_freeze_requests
       WHERE customer_phone = ?
         AND status IN ('collecting', 'pending_approval', 'approved_pending_manual_action', 'approved')
       ORDER BY id DESC LIMIT 1`
    )
    .get(e164) as RawFreezeRow | undefined;
  return row ? mapFreezeRow(row) : null;
}

/**
 * Returns a concise Hebrew status line for the latest freeze/unfreeze request belonging
 * strictly to the provided customer phone. Never leaks data across customers.
 */
export function getLatestFreezeStatusSummaryForPhone(phoneRaw: string): string | null {
  const e164 = formatInternationalPhoneE164(phoneRaw) ?? normalizePhoneNumber(phoneRaw);
  if (!e164) return null;
  const row = db
    .prepare(
      `SELECT * FROM membership_freeze_requests
       WHERE customer_phone = ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(e164) as RawFreezeRow | undefined;
  if (!row) return null;
  const req = mapFreezeRow(row);
  const actionLabel = req.actionType === 'unfreeze' ? 'החזרה מהקפאה' : 'הקפאת מנוי';
  const statusLabel = formatFreezeStatusHebrew(req.status);
  const dateRange =
    req.startDate && req.endDate
      ? ` (${req.startDate} עד ${req.endDate})`
      : req.startDate
        ? ` (מ-${req.startDate})`
        : '';
  return `לגבי בקשת ה${actionLabel} שלך (${req.requestCode})${dateRange} — הסטטוס כרגע הוא: ${statusLabel}.`;
}

export function listFreezeRequests(options?: {
  status?: FreezeRequestStatus | 'open' | 'all';
  actionType?: FreezeActionType;
  limit?: number;
}): FreezeRequestRecord[] {
  const limit = Math.min(Math.max(options?.limit ?? 20, 1), 100);
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options?.actionType) {
    clauses.push('action_type = ?');
    params.push(options.actionType);
  }
  if (options?.status === 'open') {
    clauses.push("status IN ('pending_approval', 'approved_pending_manual_action', 'approved', 'needs_review')");
  } else if (options?.status && options.status !== 'all') {
    clauses.push('status = ?');
    params.push(options.status);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM membership_freeze_requests ${where} ORDER BY id DESC LIMIT ?`)
    .all(...params, limit) as RawFreezeRow[];
  return rows.map(mapFreezeRow);
}

// --- Natural Hebrew date, duration & confirmation parsing ---

function formatDateDisplay(ymd: string | null): string {
  if (!ymd) return 'לא צוין';
  const [y, m, d] = ymd.split('-');
  if (!y || !m || !d) return ymd;
  return `${d}/${m}/${y}`;
}

function parseDmyToYmd(
  day: number,
  month: number,
  yearRaw: string | undefined,
  todayYmd: string
): string | null {
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  const currentYear = Number(todayYmd.slice(0, 4));
  let year = yearRaw
    ? yearRaw.length === 2
      ? 2000 + Number(yearRaw)
      : Number(yearRaw)
    : currentYear;
  let ymd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (!yearRaw && ymd < todayYmd) {
    year += 1;
    ymd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return ymd;
}

export function extractFreezeDetailsFromText(
  text: string,
  nowDate = new Date()
): {
  startDate: string | null;
  endDate: string | null;
  durationDays: number | null;
  reason: string | null;
} {
  const clean = text.trim();
  const todayYmd = formatIsraelDateYmd(nowDate);
  let startDate: string | null = null;
  let endDate: string | null = null;
  let durationDays: number | null = null;
  let reason: string | null = null;

  const dmyMatches = Array.from(
    clean.matchAll(/(?<!\d)(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?!\d)/g)
  );
  const parsedDates: string[] = [];
  for (const m of dmyMatches) {
    const ymd = parseDmyToYmd(Number(m[1]), Number(m[2]), m[3], todayYmd);
    if (ymd) parsedDates.push(ymd);
  }
  const isoMatches = Array.from(clean.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g));
  for (const m of isoMatches) {
    parsedDates.push(m[1]!);
  }

  if (parsedDates.length >= 2) {
    startDate = parsedDates[0]!;
    endDate = parsedDates[1]!;
    if (endDate < startDate) {
      const tmp = startDate;
      startDate = endDate;
      endDate = tmp;
    }
  } else if (parsedDates.length === 1) {
    if (/(?:עד\s+(?:ל-?|ה-?)?\d)/.test(clean)) {
      endDate = parsedDates[0]!;
    } else {
      startDate = parsedDates[0]!;
    }
  } else {
    if (/(?<![א-ת])ממחר(?![א-ת])|(?<![א-ת])מחר(?![א-ת])/.test(clean)) {
      startDate = addDaysToYmd(todayYmd, 1);
    } else if (/(?<![א-ת])מהיום(?![א-ת])|(?<![א-ת])היום(?![א-ת])/.test(clean)) {
      startDate = todayYmd;
    }
  }

  if (/שבועיים|לשבועיים/.test(clean)) {
    durationDays = 14;
  } else if (/חודשיים|לחודשיים/.test(clean)) {
    durationDays = 60;
  } else if (/חודש\s+אחד|לחודש(?![א-ת])/.test(clean) && !/לחודשים/.test(clean)) {
    durationDays = 30;
  } else if (/שבוע(?![א-ת])|לשבוע(?![א-ת])/.test(clean) && !/שבועיים/.test(clean)) {
    durationDays = 7;
  } else {
    const daysMatch = clean.match(/(\d{1,3})\s*(?:ימים|יום)/);
    const weeksMatch = clean.match(/(\d{1,2})\s*(?:שבועות|שבוע)/);
    const monthsMatch = clean.match(/(\d{1,2})\s*(?:חודשים|חודש)/);
    if (daysMatch) durationDays = Math.min(365, Math.max(1, Number(daysMatch[1])));
    else if (weeksMatch) durationDays = Math.min(365, Math.max(1, Number(weeksMatch[1]) * 7));
    else if (monthsMatch) durationDays = Math.min(365, Math.max(1, Number(monthsMatch[1]) * 30));
  }

  if (startDate && durationDays && !endDate) {
    endDate = addDaysToYmd(startDate, durationDays);
  }
  if (startDate && endDate && !durationDays) {
    const diffMs = Date.parse(`${endDate}T12:00:00Z`) - Date.parse(`${startDate}T12:00:00Z`);
    if (!Number.isNaN(diffMs) && diffMs >= 0) {
      durationDays = Math.max(1, Math.round(diffMs / 86_400_000));
    }
  }

  if (
    /חו["״׳]?ל|טיסה|נופש|חופשה|נסיעה|מילואים|לימודים|מבחנים|עבודה|משפחתי|ניתוח|החלמה|פציעה|רפואי|מחלה|אישי(?:ת)?|אין\s+סיבה|ללא\s+סיבה|מעבר\s+דירה/.test(
      clean
    )
  ) {
    reason = clean.slice(0, 220);
  }

  return { startDate, endDate, durationDays, reason };
}

function isCustomerConfirmMessage(text: string): boolean {
  return /^(?:כן|כן[,\s]+בטח|מאשר(?:ת)?|מאושר|אשר|בסדר|נכון|סבבה|אחלה|תשלח|שלח|מעולה|יאללה|בטח|100%|👍|✅)[!.\s]*$/i.test(
    text.trim()
  );
}

function isCustomerCancelMessage(text: string): boolean {
  return /^(?:לא|בטל|ביטול|לבטל|עזוב|לא\s+צריך|לא\s+משנה|התחרטתי|אל\s+תשלח|עצור)[!.\s]*$/i.test(
    text.trim()
  );
}

function isHoldReturnDateQuestion(text: string): boolean {
  return /(?:מתי\s+המנוי\s+חוזר\s+לפעילות|מתי\s+נגמרת\s+ההקפאה|מתי\s+ההקפאה\s+מסתיימת|עד\s+מתי\s+המנוי\s+מוקפא)/i.test(
    text.trim()
  );
}

function parseCandidateSelection(text: string, candidates: FreezeCandidateOption[]): FreezeCandidateOption | null {
  if (candidates.length === 0) return null;
  const clean = text.trim();
  const numMatch = clean.match(/^(?:אפשרות\s*|מספר\s*|#)?(\d{1,2})[.!)\s]*$/);
  if (numMatch) {
    const idx = Number(numMatch[1]);
    return candidates.find((c) => c.index === idx) ?? null;
  }
  const lower = clean.toLowerCase();
  const exact = candidates.find(
    (c) => c.label.toLowerCase() === lower || c.id.toLowerCase() === lower
  );
  if (exact) return exact;
  const partial = candidates.filter((c) => lower.length >= 2 && c.label.toLowerCase().includes(lower));
  return partial.length === 1 ? partial[0]! : null;
}

function createDraft(params: {
  actionType: FreezeActionType;
  conversationId: string;
  customerPhoneE164: string;
  customerName: string | null;
  arboxUserId?: string | null;
  membershipUserId?: string | null;
  membershipHoldId?: string | null;
  membershipLabel?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  durationDays?: number | null;
  reason?: string | null;
  holdReasonId?: string | null;
  notes?: string | null;
  verificationStatus?: FreezeArboxVerificationStatus;
  draftStage?: FreezeDraftStage;
  candidates?: FreezeCandidateOption[];
}): FreezeRequestRecord {
  const now = new Date().toISOString();
  const caps = getArboxApiCapabilities();
  const defaultVerification: FreezeArboxVerificationStatus =
    params.actionType === 'freeze'
      ? caps.membershipFreezeExecution
        ? 'manual_verification_required'
        : 'not_supported_by_api'
      : caps.membershipUnfreezeExecution
        ? 'manual_verification_required'
        : 'not_supported_by_api';

  const tx = db.transaction(() => {
    const code = generateNextRequestCode(params.actionType);
    db.prepare(`
      INSERT INTO membership_freeze_requests (
        request_code, action_type, conversation_id, customer_phone, customer_name,
        arbox_user_id, membership_user_id, membership_hold_id, membership_label,
        start_date, end_date, duration_days, reason, hold_reason_id, notes,
        arbox_verification_status, status, draft_stage, candidates_json,
        attempt_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'collecting', ?, ?, 0, ?, ?)
    `).run(
      code,
      params.actionType,
      params.conversationId,
      params.customerPhoneE164,
      params.customerName?.trim() || null,
      params.arboxUserId ?? null,
      params.membershipUserId ?? null,
      params.membershipHoldId ?? null,
      params.membershipLabel ?? null,
      params.startDate ?? null,
      params.endDate ?? null,
      params.durationDays ?? null,
      params.reason ?? null,
      params.holdReasonId ?? null,
      params.notes ?? null,
      params.verificationStatus ?? defaultVerification,
      params.draftStage ?? null,
      params.candidates && params.candidates.length > 0 ? JSON.stringify(params.candidates) : null,
      now,
      now
    );
    addAuditLog({
      requestCode: code,
      actorType: 'customer',
      actorId: params.customerPhoneE164,
      action: 'created_draft',
      details: `נפתחה בקשת ${getActionLabelHebrew(params.actionType)} (${params.verificationStatus ?? defaultVerification})`,
    });
    return getFreezeRequestByCode(code)!;
  });

  return tx();
}

function updateDraft(params: {
  requestCode: string;
  customerName?: string | null;
  arboxUserId?: string | null;
  membershipUserId?: string | null;
  membershipHoldId?: string | null;
  membershipLabel?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  durationDays?: number | null;
  reason?: string | null;
  holdReasonId?: string | null;
  notes?: string | null;
  arboxVerificationStatus?: FreezeArboxVerificationStatus;
  status?: FreezeRequestStatus;
  draftStage?: FreezeDraftStage;
  candidates?: FreezeCandidateOption[] | null;
  expiresAt?: string | null;
  actorType?: 'customer' | 'bot' | 'manager' | 'system';
  actorId?: string | null;
  auditAction?: string;
  auditDetails?: string;
}): FreezeRequestRecord {
  const now = new Date().toISOString();
  const existing = getFreezeRequestByCode(params.requestCode)!;

  db.prepare(`
    UPDATE membership_freeze_requests
    SET customer_name = ?,
        arbox_user_id = ?,
        membership_user_id = ?,
        membership_hold_id = ?,
        membership_label = ?,
        start_date = ?,
        end_date = ?,
        duration_days = ?,
        reason = ?,
        hold_reason_id = ?,
        notes = ?,
        arbox_verification_status = ?,
        status = ?,
        draft_stage = ?,
        candidates_json = ?,
        expires_at = ?,
        updated_at = ?
    WHERE request_code = ?
  `).run(
    params.customerName !== undefined ? params.customerName : existing.customerName,
    params.arboxUserId !== undefined ? params.arboxUserId : existing.arboxUserId,
    params.membershipUserId !== undefined ? params.membershipUserId : existing.membershipUserId,
    params.membershipHoldId !== undefined ? params.membershipHoldId : existing.membershipHoldId,
    params.membershipLabel !== undefined ? params.membershipLabel : existing.membershipLabel,
    params.startDate !== undefined ? params.startDate : existing.startDate,
    params.endDate !== undefined ? params.endDate : existing.endDate,
    params.durationDays !== undefined ? params.durationDays : existing.durationDays,
    params.reason !== undefined ? params.reason : existing.reason,
    params.holdReasonId !== undefined ? params.holdReasonId : existing.holdReasonId,
    params.notes !== undefined ? params.notes : existing.notes,
    params.arboxVerificationStatus ?? existing.arboxVerificationStatus,
    params.status ?? existing.status,
    params.draftStage !== undefined ? params.draftStage : existing.draftStage,
    params.candidates !== undefined
      ? params.candidates && params.candidates.length > 0
        ? JSON.stringify(params.candidates)
        : null
      : existing.candidates.length > 0
        ? JSON.stringify(existing.candidates)
        : null,
    params.expiresAt !== undefined ? params.expiresAt : existing.expiresAt,
    now,
    existing.requestCode
  );

  if (params.auditAction) {
    addAuditLog({
      requestCode: existing.requestCode,
      actorType: params.actorType ?? 'system',
      actorId: params.actorId ?? null,
      action: params.auditAction,
      details: params.auditDetails ?? '',
    });
  }

  return getFreezeRequestByCode(existing.requestCode)!;
}

function buildPendingManagerAlertMessage(req: FreezeRequestRecord): string {
  const isUnfreeze = req.actionType === 'unfreeze';
  const caps = getArboxApiCapabilities();
  const hasValidReasonId = isValidHoldReasonId(req.holdReasonId);
  const canAutoExecute = isUnfreeze
    ? caps.membershipUnfreezeExecution
    : caps.membershipFreezeExecution && hasValidReasonId;
  const autoExecuteNote = canAutoExecute
    ? 'זמין לאחר אישור מנהל'
    : !isUnfreeze && !hasValidReasonId
      ? 'נדרשת השלמה ידנית ב-Arbox (חסר hold_reason_id מאומת)'
      : 'ממתין להגדרת נתיב API (יטופל ידנית)';
  const verb = isUnfreeze ? 'החזרה' : 'הקפאה';
  const header = isUnfreeze
    ? `▶️ בקשת החזרת מנוי מהקפאה — ${req.requestCode}`
    : `🧊 בקשת הקפאת מנוי חדשה — ${req.requestCode}`;

  const lines = [
    header,
    `• לקוח: ${req.customerName || 'לא צוין'} (${req.customerPhone})`,
    req.membershipLabel
      ? `• מנוי: ${req.membershipLabel}${req.membershipUserId ? ` (ID: ${req.membershipUserId})` : ''}`
      : req.membershipUserId
        ? `• מזהה מנוי: ${req.membershipUserId}`
        : '• מנוי: ממתין לאימות ב-Arbox',
  ];
  if (isUnfreeze) {
    if (req.membershipHoldId) {
      lines.push(`• מזהה הקפאה: ${req.membershipHoldId}`);
    }
    if (req.endDate) {
      lines.push(`• סיום הקפאה מתוכנן: ${formatDateDisplay(req.endDate)}`);
    }
  } else {
    lines.push(`• תאריך התחלה: ${formatDateDisplay(req.startDate)}`);
    lines.push(
      `• תאריך סיום: ${formatDateDisplay(req.endDate)}${req.durationDays ? ` (${req.durationDays} ימים)` : ''}`
    );
    lines.push(`• סיבה: ${req.reason || 'לא צוינה'}`);
    if (hasValidReasonId) {
      lines.push(`• מזהה סיבה ב-Arbox (hold_reason_id): ${req.holdReasonId}`);
    }
  }
  lines.push(`• ביצוע אוטומטי ב-Arbox: ${autoExecuteNote}`);
  lines.push(
    '',
    'פעולות למנהל:',
    `• פרטים: !${verb} פרטים ${req.requestCode}`,
    `• אישור: !אשר ${verb} ${req.requestCode}`,
    `• דחייה: !דחה ${verb} ${req.requestCode}`
  );
  return lines.join('\n');
}

function notifyManagersOfPendingRequest(req: FreezeRequestRecord): void {
  const isUnfreeze = req.actionType === 'unfreeze';
  enqueueAlertForAllManagers({
    eventKeyBase: `${isUnfreeze ? 'unfreeze' : 'freeze'}_pending:${req.requestCode}`,
    alertType: 'handoff_context',
    severity: 'warning',
    conversationId: req.conversationId,
    customerPhone: req.customerPhone,
    customerName: req.customerName,
    title: isUnfreeze
      ? `בקשת החזרת מנוי ממתינה לאישור (${req.requestCode})`
      : `בקשת הקפאה ממתינה לאישור (${req.requestCode})`,
    messageText: buildPendingManagerAlertMessage(req),
    metadata: {
      requestCode: req.requestCode,
      actionType: req.actionType,
      freezeStatus: req.status,
    },
  });
}

function alertManagersInterventionNeeded(params: {
  eventKey: string;
  conversationId: string;
  customerPhone: string;
  customerName: string | null;
  title: string;
  messageText: string;
}): void {
  try {
    enqueueAlertForAllManagers({
      eventKeyBase: params.eventKey,
      alertType: 'handoff_context',
      severity: 'warning',
      conversationId: params.conversationId,
      customerPhone: params.customerPhone,
      customerName: params.customerName,
      title: params.title,
      messageText: params.messageText,
    });
  } catch {
    // Non-fatal
  }
}

export function formatFreezeDetailsForManager(requestCode: string): string | null {
  const req = getFreezeRequestByCode(requestCode);
  if (!req) return null;
  const audit = listFreezeAuditLogs(req.requestCode);
  const caps = getArboxApiCapabilities();
  const isUnfreeze = req.actionType === 'unfreeze';
  const hasValidReasonId = isValidHoldReasonId(req.holdReasonId);
  const canAutoExecute = isUnfreeze
    ? caps.membershipUnfreezeExecution
    : caps.membershipFreezeExecution && hasValidReasonId;

  const lines = [
    `${isUnfreeze ? '▶️' : '🧊'} פרטי בקשת ${getActionLabelHebrew(req.actionType)} — ${req.requestCode}`,
    `• סטטוס: ${formatFreezeStatusHebrew(req.status, req.actionType)}`,
    `• לקוח: ${req.customerName || 'לא צוין'} (${req.customerPhone})`,
    req.arboxUserId ? `• מזהה משתמש Arbox: ${req.arboxUserId}` : '',
    req.membershipLabel ? `• מנוי: ${req.membershipLabel}` : '',
    req.membershipUserId ? `• membership_user_id: ${req.membershipUserId}` : '',
    req.membershipHoldId ? `• membership_hold_id: ${req.membershipHoldId}` : '',
    !isUnfreeze ? `• תאריך התחלה: ${formatDateDisplay(req.startDate)}` : '',
    `• תאריך סיום${isUnfreeze ? ' הקפאה מתוכנן' : ''}: ${formatDateDisplay(req.endDate)}${!isUnfreeze && req.durationDays ? ` (${req.durationDays} ימים)` : ''}`,
    !isUnfreeze ? `• סיבה: ${req.reason || 'לא צוינה'}` : '',
    req.holdReasonId ? `• hold_reason_id: ${req.holdReasonId}${hasValidReasonId ? '' : ' (לא תקין)'}` : '',
    `• סטטוס אימות Arbox: ${req.arboxVerificationStatus}`,
    `• יכולת ביצוע אוטומטי ב-Arbox API: ${
      canAutoExecute
        ? 'נתמך ומוגדר'
        : !isUnfreeze && !hasValidReasonId
          ? 'חסום — חסרה סיבת הקפאה מאומתת (hold_reason_id), נדרשת השלמה ידנית ב-Arbox'
          : 'לא מוגדר — נדרש ביצוע ידני ב-Arbox'
    }`,
    req.expiresAt ? `• תוקף בקשה: ${req.expiresAt.slice(0, 16).replace('T', ' ')}` : '',
    req.attemptCount > 0 ? `• ניסיונות ביצוע: ${req.attemptCount}` : '',
    req.approvedByPhone
      ? `• החלטת מנהל: ${req.approvedByPhone}${req.approvedAt ? ` (${req.approvedAt.slice(0, 16).replace('T', ' ')})` : ''}`
      : '',
    req.executedAt ? `• בוצע בתאריך: ${req.executedAt.slice(0, 16).replace('T', ' ')}` : '',
    req.decisionNote ? `• הערת מנהל: ${req.decisionNote}` : '',
    req.executionNote ? `• הערת ביצוע: ${req.executionNote}` : '',
    req.lastError ? `• שגיאה אחרונה: ${sanitizeAuditText(req.lastError).slice(0, 220)}` : '',
  ].filter(Boolean);

  if (audit.length > 0) {
    lines.push('', 'היסטוריה:');
    for (const entry of audit.slice(-6)) {
      lines.push(`• [${entry.createdAt.slice(0, 16).replace('T', ' ')}] ${entry.action}: ${entry.details}`);
    }
  }
  return lines.join('\n');
}

export function formatFreezeListForManager(actionType?: FreezeActionType): string {
  const list = listFreezeRequests({ status: 'all', actionType, limit: 10 });
  if (list.length === 0) {
    return actionType === 'unfreeze'
      ? 'ℹ️ אין כרגע בקשות החזרת מנוי מהקפאה במערכת.'
      : 'ℹ️ אין כרגע בקשות הקפאת מנוי במערכת.';
  }
  const header =
    actionType === 'unfreeze'
      ? '▶️ בקשות החזרת מנוי מהקפאה (עד 10 אחרונות):'
      : actionType === 'freeze'
        ? '🧊 בקשות הקפאת מנוי (עד 10 אחרונות):'
        : '🧊▶️ בקשות הקפאה והחזרת מנוי (עד 10 אחרונות):';

  const lines = [
    header,
    ...list.map((r) => {
      const dateSummary =
        r.actionType === 'unfreeze'
          ? r.endDate
            ? `עד ${formatDateDisplay(r.endDate)}`
            : 'החזרה מהקפאה'
          : `${formatDateDisplay(r.startDate)} → ${formatDateDisplay(r.endDate)}`;
      return `• ${r.requestCode} | ${formatFreezeStatusHebrew(r.status, r.actionType)} | ${r.customerName || r.customerPhone} (${dateSummary})`;
    }),
    '',
    'לצפייה בפרטים: !הקפאה פרטים FREEZE-XXXX | !החזרה פרטים UNFREEZE-XXXX',
    'לאישור: !אשר הקפאה FREEZE-XXXX | !אשר החזרה UNFREEZE-XXXX',
    'לדחייה: !דחה הקפאה FREEZE-XXXX | !דחה החזרה UNFREEZE-XXXX',
  ];
  return lines.join('\n');
}

export interface ManagerFreezeDecisionResult {
  ok: boolean;
  request?: FreezeRequestRecord;
  managerReply: string;
  customerNotification?: { phoneE164: string; text: string } | null;
}

/**
 * Atomically claims a pending freeze/unfreeze request inside a SQLite IMMEDIATE transaction.
 * Guarantees two managers approving at the same moment can NEVER double-execute.
 */
const atomicClaimPendingRequest = db.transaction(
  (params: {
    requestCode: string;
    nextStatus: FreezeRequestStatus;
    managerPhoneE164: string;
    managerName: string | null;
    note: string | null;
    executionNote: string;
    incrementAttempt: boolean;
  }): { claimed: boolean; reason?: 'not_found' | 'already_handled' | 'expired' } => {
    const row = db
      .prepare('SELECT status, expires_at FROM membership_freeze_requests WHERE request_code = ?')
      .get(params.requestCode) as { status: FreezeRequestStatus; expires_at: string | null } | undefined;

    if (!row) return { claimed: false, reason: 'not_found' };
    if (row.status !== 'pending_approval') return { claimed: false, reason: 'already_handled' };
    if (row.expires_at && Date.parse(row.expires_at) < Date.now()) {
      return { claimed: false, reason: 'expired' };
    }

    const now = new Date().toISOString();
    const res = db
      .prepare(`
        UPDATE membership_freeze_requests
        SET status = ?,
            approved_by_phone = ?,
            approved_by_name = ?,
            approved_at = ?,
            decision_note = ?,
            execution_note = ?,
            attempt_count = attempt_count + ?,
            updated_at = ?
        WHERE request_code = ? AND status = 'pending_approval'
      `)
      .run(
        params.nextStatus,
        params.managerPhoneE164,
        params.managerName,
        now,
        params.note,
        params.executionNote,
        params.incrementAttempt ? 1 : 0,
        now,
        params.requestCode
      );

    if (res.changes !== 1) return { claimed: false, reason: 'already_handled' };
    return { claimed: true };
  }
);

function finalizeExecutionUpdate(params: {
  requestCode: string;
  status: FreezeRequestStatus;
  verificationStatus?: FreezeArboxVerificationStatus;
  membershipHoldId?: string | null;
  arboxResponseJson?: string | null;
  executionNote: string;
  lastError?: string | null;
  executedAt?: string | null;
}): FreezeRequestRecord {
  const now = new Date().toISOString();
  const existing = getFreezeRequestByCode(params.requestCode)!;
  db.prepare(`
    UPDATE membership_freeze_requests
    SET status = ?,
        arbox_verification_status = ?,
        membership_hold_id = ?,
        arbox_response_json = ?,
        execution_note = ?,
        last_error = ?,
        executed_at = ?,
        updated_at = ?
    WHERE request_code = ?
  `).run(
    params.status,
    params.verificationStatus ?? existing.arboxVerificationStatus,
    params.membershipHoldId !== undefined ? params.membershipHoldId : existing.membershipHoldId,
    params.arboxResponseJson !== undefined ? params.arboxResponseJson : existing.arboxResponseJson,
    params.executionNote.slice(0, 500),
    params.lastError ? sanitizeAuditText(params.lastError).slice(0, 400) : null,
    params.executedAt !== undefined ? params.executedAt : existing.executedAt,
    now,
    params.requestCode
  );
  return getFreezeRequestByCode(params.requestCode)!;
}

export async function executeManagerFreezeDecision(params: {
  requestCode: string;
  decision: 'approve' | 'reject';
  managerPhoneE164: string;
  managerName?: string | null;
  note?: string | null;
}): Promise<ManagerFreezeDecisionResult> {
  const req = getFreezeRequestByCode(params.requestCode);
  if (!req) {
    return {
      ok: false,
      managerReply: `⚠️ לא נמצאה בקשה עם הקוד ${params.requestCode}.`,
    };
  }

  const isUnfreeze = req.actionType === 'unfreeze';
  const actionHe = getActionLabelHebrew(req.actionType);
  const safeNote = params.note?.trim().slice(0, 300) ?? null;

  if (req.status !== 'pending_approval') {
    return {
      ok: false,
      request: req,
      managerReply: `⚠️ לא ניתן לעדכן את ${req.requestCode} כי הסטטוס הנוכחי הוא: ${formatFreezeStatusHebrew(req.status, req.actionType)}.`,
    };
  }

  if (params.decision === 'reject') {
    const claim = atomicClaimPendingRequest.immediate({
      requestCode: req.requestCode,
      nextStatus: 'rejected',
      managerPhoneE164: params.managerPhoneE164,
      managerName: params.managerName ?? null,
      note: safeNote,
      executionNote: 'הבקשה נדחתה ע״י הנהלת הסטודיו.',
      incrementAttempt: false,
    });
    if (!claim.claimed) {
      const latest = getFreezeRequestByCode(req.requestCode) ?? req;
      return {
        ok: false,
        request: latest,
        managerReply:
          claim.reason === 'expired'
            ? `⏱️ פג תוקף הבקשה ${req.requestCode}.`
            : `⚠️ הבקשה ${req.requestCode} כבר טופלה (${formatFreezeStatusHebrew(latest.status, latest.actionType)}).`,
      };
    }

    addAuditLog({
      requestCode: req.requestCode,
      actorType: 'manager',
      actorId: params.managerPhoneE164,
      action: 'rejected',
      details: safeNote ? `נדחה: ${safeNote}` : 'נדחה ע״י מנהל',
    });

    const updated = getFreezeRequestByCode(req.requestCode)!;
    enqueueAlertForAllManagers({
      eventKeyBase: `${req.actionType}_decision:${updated.requestCode}:rejected`,
      alertType: 'handoff_context',
      severity: 'info',
      conversationId: updated.conversationId,
      customerPhone: updated.customerPhone,
      customerName: updated.customerName,
      title: `בקשת ${actionHe} נדחתה (${updated.requestCode})`,
      messageText: [
        `❌ הבקשה ${updated.requestCode} (${actionHe}) נדחתה ע״י ${params.managerPhoneE164}.`,
        `• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})`,
        safeNote ? `• סיבה: ${safeNote}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      metadata: { requestCode: updated.requestCode, actionType: updated.actionType, freezeStatus: updated.status },
    });

    return {
      ok: true,
      request: updated,
      managerReply: `❎ הבקשה ${updated.requestCode} (${actionHe}) סומנה כנדחתה ונרשמה בלוג הביקורת.`,
      customerNotification: {
        phoneE164: updated.customerPhone,
        text: `עדכון לגבי בקשת ${actionHe} שלך (${updated.requestCode}) — נכון לעכשיו היא לא אושרה.${safeNote ? ` סיבה: ${safeNote}.` : ''} אם תרצה לבדוק אפשרויות אחרות מול הצוות, אפשר לכתוב לי "נציג".`,
      },
    };
  }

  // Approve path
  const caps = getArboxApiCapabilities();
  const hasValidHoldReason = isValidHoldReasonId(req.holdReasonId);
  // Creating a freeze in Arbox requires BOTH configured endpoints (holdsCreatePath + holdReasonsPath)
  // AND a valid positive hold_reason_id on the request itself. Unfreezing is completely independent.
  const canAutoExecute = isUnfreeze
    ? caps.membershipUnfreezeExecution
    : caps.membershipFreezeExecution && hasValidHoldReason;

  if (!canAutoExecute) {
    const executionNote = isUnfreeze
      ? 'נתיב ביטול ההקפאה ב-Arbox API אינו מוגדר עדיין (ARBOX_HOLDS_CANCEL_PATH) — יש לבטל את ההקפאה ידנית ב-Arbox.'
      : !caps.holdReasonsRead
        ? 'לא הוגדר נתיב מאומת לרשימת סיבות הקפאה (ARBOX_HOLD_REASONS_PATH) ולכן אין hold_reason_id תקין — הבקשה אושרה אך נדרשת השלמה ידנית ב-Arbox.'
        : !caps.membershipFreezeExecution
          ? 'נתיב יצירת ההקפאה ב-Arbox API אינו מוגדר עדיין (ARBOX_HOLDS_CREATE_PATH) — יש להקפיא ידנית בממשק Arbox.'
          : 'חסר hold_reason_id תקין ומאומת (לא נשלחה בקשה ל-Arbox ולא נעשה שימוש בערך ברירת מחדל) — הבקשה אושרה אך נדרשת השלמה ידנית ב-Arbox.';

    const claim = atomicClaimPendingRequest.immediate({
      requestCode: req.requestCode,
      nextStatus: 'approved_pending_manual_action',
      managerPhoneE164: params.managerPhoneE164,
      managerName: params.managerName ?? null,
      note: safeNote,
      executionNote,
      incrementAttempt: false,
    });
    if (!claim.claimed) {
      const latest = getFreezeRequestByCode(req.requestCode) ?? req;
      return {
        ok: false,
        request: latest,
        managerReply:
          claim.reason === 'expired'
            ? `⏱️ פג תוקף הבקשה ${req.requestCode}.`
            : `⚠️ הבקשה ${req.requestCode} כבר טופלה (${formatFreezeStatusHebrew(latest.status, latest.actionType)}).`,
      };
    }

    addAuditLog({
      requestCode: req.requestCode,
      actorType: 'manager',
      actorId: params.managerPhoneE164,
      action: !isUnfreeze && !hasValidHoldReason ? 'approved_manual_missing_hold_reason' : 'approved_manual_required',
      details: `${executionNote}${safeNote ? ` | הערה: ${safeNote}` : ''}`,
    });

    const updated = getFreezeRequestByCode(req.requestCode)!;
    enqueueAlertForAllManagers({
      eventKeyBase: `${req.actionType}_decision:${updated.requestCode}:approved_manual`,
      alertType: 'handoff_context',
      severity: 'warning',
      conversationId: updated.conversationId,
      customerPhone: updated.customerPhone,
      customerName: updated.customerName,
      title: `בקשת ${actionHe} אושרה (${updated.requestCode}) — נדרשת השלמה ידנית ב-Arbox`,
      messageText: [
        `✅ הבקשה ${updated.requestCode} (${actionHe}) אושרה ע״י ${params.managerPhoneE164}.`,
        `• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})`,
        !isUnfreeze ? `• תאריכים: ${formatDateDisplay(updated.startDate)} → ${formatDateDisplay(updated.endDate)}` : '',
        !isUnfreeze ? `• סיבת הלקוח: ${updated.reason || 'לא צוינה'}` : '',
        `• שים לב (נדרשת השלמה ידנית ב-Arbox): ${executionNote}`,
      ]
        .filter(Boolean)
        .join('\n'),
      metadata: { requestCode: updated.requestCode, actionType: updated.actionType, freezeStatus: updated.status },
    });

    logActivity({
      category: 'bot_action',
      level: 'info',
      title: `בקשת ${actionHe} ${updated.requestCode} אושרה — נדרשת השלמה ידנית ב-Arbox`,
      details: `מנהל: ${params.managerPhoneE164} | לקוח: ${updated.customerPhone} | סיבה: ${executionNote.slice(0, 120)}`,
      conversationId: updated.conversationId,
    });

    return {
      ok: true,
      request: updated,
      managerReply: [
        `✅ הבקשה ${updated.requestCode} (${actionHe}) אושרה אך נדרשת השלמה ידנית ב-Arbox.`,
        `• סטטוס: ${formatFreezeStatusHebrew(updated.status, updated.actionType)}`,
        `• סיבה: ${executionNote}`,
        '• הלקוח לא קיבל הודעה שהפעולה הושלמה ב-Arbox.',
      ].join('\n'),
      // Manager approval is NOT Arbox success — explicitly tell customer it has NOT executed yet!
      customerNotification: {
        phoneE164: updated.customerPhone,
        text: `עדכון לגבי בקשת ${actionHe} שלך (${updated.requestCode}) — הבקשה אושרה ע״י צוות הסטודיו, אך העדכון עדיין לא בוצע בפועל במערכת. הצוות ישלים את הפעולה ידנית ויעדכן אותך לאחר מכן.`,
      },
    };
  }

  // Live Arbox execution path — atomically claim FIRST so concurrent managers cannot double-run!
  const claim = atomicClaimPendingRequest.immediate({
    requestCode: req.requestCode,
    nextStatus: 'approved',
    managerPhoneE164: params.managerPhoneE164,
    managerName: params.managerName ?? null,
    note: safeNote,
    executionNote: `מאושר ומבוצע מול Arbox (${actionHe}).`,
    incrementAttempt: true,
  });
  if (!claim.claimed) {
    const latest = getFreezeRequestByCode(req.requestCode) ?? req;
    return {
      ok: false,
      request: latest,
      managerReply:
        claim.reason === 'expired'
          ? `⏱️ פג תוקף הבקשה ${req.requestCode}. יש לפתוח בקשה חדשה.`
          : `⚠️ הבקשה ${req.requestCode} כבר טופלה או נמצאת בביצוע (${formatFreezeStatusHebrew(latest.status, latest.actionType)}).`,
    };
  }

  addAuditLog({
    requestCode: req.requestCode,
    actorType: 'manager',
    actorId: params.managerPhoneE164,
    action: 'approved_executing',
    details: `מתחיל ביצוע מול Arbox (${actionHe})${safeNote ? ` | הערה: ${safeNote}` : ''}`,
  });

  // Validate required Arbox IDs exist before calling write endpoints
  if (!req.membershipUserId || (!isUnfreeze && (!req.startDate || !req.endDate)) || (isUnfreeze && !req.membershipHoldId)) {
    const missingMsg = isUnfreeze
      ? 'חסרים membership_user_id או membership_hold_id לביצוע ביטול ההקפאה ב-Arbox.'
      : 'חסרים membership_user_id או תאריכי הקפאה לביצוע ב-Arbox.';
    const updated = finalizeExecutionUpdate({
      requestCode: req.requestCode,
      status: 'needs_review',
      executionNote: missingMsg,
      lastError: missingMsg,
    });
    addAuditLog({
      requestCode: req.requestCode,
      actorType: 'system',
      action: 'execution_blocked_missing_ids',
      details: missingMsg,
    });
    enqueueAlertForAllManagers({
      eventKeyBase: `${req.actionType}_needs_review:${updated.requestCode}:missing_ids`,
      alertType: 'handoff_context',
      severity: 'warning',
      conversationId: updated.conversationId,
      customerPhone: updated.customerPhone,
      customerName: updated.customerName,
      title: `בקשת ${actionHe} דורשת בדיקת מנהל (${updated.requestCode})`,
      messageText: `⚠️ הבקשה ${updated.requestCode} אושרה אך חסרים מזהי Arbox לביצוע אוטומטי.\n• ${missingMsg}`,
    });
    return {
      ok: false,
      request: updated,
      managerReply: `⚠️ הבקשה ${updated.requestCode} אושרה אך הועברה לבדיקת מנהל: ${missingMsg}`,
      customerNotification: null,
    };
  }

  // Pre-execution eligibility check right before writing to Arbox
  if (req.arboxUserId) {
    const memCheck = await arboxService.getUserMemberships(req.arboxUserId);
    if (memCheck.ok && memCheck.data) {
      const targetMem = memCheck.data.find((m) => m.membershipUserId === req.membershipUserId);
      if (targetMem) {
        if (!isUnfreeze && targetMem.status === 'frozen') {
          const msg = 'המנוי כבר נמצא במצב מוקפא ב-Arbox — לא בוצעה הקפאה כפולה.';
          const updated = finalizeExecutionUpdate({
            requestCode: req.requestCode,
            status: 'needs_review',
            verificationStatus: 'verified',
            executionNote: msg,
            lastError: 'already_frozen',
          });
          addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'already_frozen', details: msg });
          return { ok: false, request: updated, managerReply: `⚠️ ${updated.requestCode}: ${msg}`, customerNotification: null };
        }
        if (!isUnfreeze && (targetMem.status === 'cancelled' || targetMem.status === 'expired')) {
          const msg = `המנוי במצב "${targetMem.status}" ב-Arbox ואינו זכאי להקפאה.`;
          const updated = finalizeExecutionUpdate({
            requestCode: req.requestCode,
            status: 'failed',
            verificationStatus: 'verified',
            executionNote: msg,
            lastError: `ineligible_status:${targetMem.status}`,
          });
          addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'ineligible_membership', details: msg });
          return { ok: false, request: updated, managerReply: `❌ ${updated.requestCode}: ${msg}`, customerNotification: null };
        }
      }
    }
  }

  // Pre-execution overlap check for freezes: never create a duplicate overlapping hold
  if (!isUnfreeze && caps.holdsRead && req.startDate && req.endDate) {
    const existingHolds = await arboxService.getMembershipHolds(req.membershipUserId);
    if (existingHolds.ok && existingHolds.data) {
      const overlap = existingHolds.data.find((h) => {
        if (h.status !== 'active' && h.status !== 'scheduled') return false;
        if (!h.holdStartDate || !h.holdEndDate) return false;
        return h.holdStartDate <= req.endDate! && h.holdEndDate >= req.startDate!;
      });
      if (overlap) {
        const msg = `קיימת כבר הקפאה חופפת ב-Arbox (hold_id=${overlap.membershipHoldId}, ${formatDateDisplay(overlap.holdStartDate)} → ${formatDateDisplay(overlap.holdEndDate)}) — לא בוצעה הקפאה כפולה.`;
        const updated = finalizeExecutionUpdate({
          requestCode: req.requestCode,
          status: 'needs_review',
          verificationStatus: 'verified',
          membershipHoldId: overlap.membershipHoldId,
          executionNote: msg,
          lastError: 'overlapping_hold_exists',
        });
        addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'overlapping_hold_exists', details: msg });
        enqueueAlertForAllManagers({
          eventKeyBase: `freeze_overlap:${updated.requestCode}`,
          alertType: 'handoff_context',
          severity: 'warning',
          conversationId: updated.conversationId,
          customerPhone: updated.customerPhone,
          customerName: updated.customerName,
          title: `זוהתה הקפאה חופפת ב-Arbox (${updated.requestCode})`,
          messageText: `⚠️ ${msg}\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})`,
        });
        return { ok: false, request: updated, managerReply: `⚠️ ${updated.requestCode}: ${msg}`, customerNotification: null };
      }
    }
  }

  if (isUnfreeze) {
    if (caps.holdsRead) {
      const holdsPre = await arboxService.getMembershipHolds(req.membershipUserId);
      if (holdsPre.ok && holdsPre.data) {
        const targetHold = holdsPre.data.find((h) => h.membershipHoldId === req.membershipHoldId);
        if (!targetHold || targetHold.status === 'cancelled') {
          const msg = 'ההקפאה כבר אינה פעילה או שבוטלה קודם ב-Arbox — לא בוצעה פעולה כפולה.';
          const updated = finalizeExecutionUpdate({
            requestCode: req.requestCode,
            status: 'needs_review',
            verificationStatus: 'verified',
            executionNote: msg,
            lastError: 'hold_already_cancelled',
          });
          addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'hold_already_cancelled', details: msg });
          return { ok: false, request: updated, managerReply: `⚠️ ${updated.requestCode}: ${msg}`, customerNotification: null };
        }
      }
    }

    const cancelRes = await arboxService.cancelMembershipHold({
      membershipUserId: req.membershipUserId,
      membershipHoldId: req.membershipHoldId!,
    });

    // Timeout / ambiguous network failure -> RECONCILE before marking failed/needs_review (NEVER blind-retry!)
    if (!cancelRes.ok && cancelRes.ambiguousTimeout) {
      if (caps.holdsRead) {
        const recon = await arboxService.verifyMembershipHoldCancelled({
          membershipUserId: req.membershipUserId,
          membershipHoldId: req.membershipHoldId!,
        });
        if (recon.verified) {
          const nowIso = new Date().toISOString();
          const updated = finalizeExecutionUpdate({
            requestCode: req.requestCode,
            status: 'executed_in_arbox',
            verificationStatus: 'verified',
            executionNote: `אומת לאחר Timeout (reconciliation): ${recon.reason}`,
            executedAt: nowIso,
          });
          addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'reconciled_after_timeout', details: recon.reason });
          enqueueAlertForAllManagers({
            eventKeyBase: `unfreeze_executed:${updated.requestCode}`,
            alertType: 'handoff_context',
            severity: 'info',
            conversationId: updated.conversationId,
            customerPhone: updated.customerPhone,
            customerName: updated.customerName,
            title: `החזרת מנוי הושלמה ואומתה (${updated.requestCode})`,
            messageText: `✅ ביטול ההקפאה ${updated.requestCode} אומת ב-Arbox לאחר עיכוב תקשורת.\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})\n• מנוי: ${updated.membershipLabel || updated.membershipUserId}`,
          });
          return {
            ok: true,
            request: updated,
            managerReply: `✅ ביטול ההקפאה ${updated.requestCode} הושלם ואומת ב-Arbox (לאחר בדיקת סנכרון בעקבות Timeout).`,
            customerNotification: {
              phoneE164: updated.customerPhone,
              text: `עדכון משמח! המנוי שלך${updated.membershipLabel ? ` (${updated.membershipLabel})` : ''} הוחזר לפעילות ב-Arbox ✅ (${updated.requestCode}). נתראה באימון!`,
            },
          };
        }
      }

      const msg = 'פג הזמן בבקשת ביטול ההקפאה מול Arbox ולא ניתן לאמת את התוצאה — לא בוצע ניסיון חוזר אוטומטי. יש לבדוק ידנית ב-Arbox.';
      const updated = finalizeExecutionUpdate({
        requestCode: req.requestCode,
        status: 'needs_review',
        executionNote: msg,
        lastError: cancelRes.errorMessage ?? 'timeout',
      });
      addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'timeout_needs_review', details: msg });
      enqueueAlertForAllManagers({
        eventKeyBase: `unfreeze_timeout:${updated.requestCode}`,
        alertType: 'handoff_context',
        severity: 'critical',
        conversationId: updated.conversationId,
        customerPhone: updated.customerPhone,
        customerName: updated.customerName,
        title: `נדרשת בדיקה דחופה — Timeout בביטול הקפאה (${updated.requestCode})`,
        messageText: `🚨 ${msg}\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})\n• membership_user_id: ${updated.membershipUserId} | membership_hold_id: ${updated.membershipHoldId}`,
      });
      return { ok: false, request: updated, managerReply: `⚠️ ${updated.requestCode}: ${msg}`, customerNotification: null };
    }

    if (!cancelRes.ok) {
      const nextStatus: FreezeRequestStatus =
        cancelRes.errorKind === 'auth_error' || cancelRes.errorKind === 'server_error'
          ? 'needs_review'
          : 'failed';
      const updated = finalizeExecutionUpdate({
        requestCode: req.requestCode,
        status: nextStatus,
        arboxResponseJson: cancelRes.sanitizedResponse ?? null,
        executionNote: cancelRes.errorMessage ?? 'שגיאה בביטול ההקפאה ב-Arbox.',
        lastError: `${cancelRes.errorKind ?? 'error'}:${cancelRes.httpStatus ?? '-'} ${cancelRes.errorMessage ?? ''}`,
      });
      addAuditLog({
        requestCode: req.requestCode,
        actorType: 'system',
        action: 'arbox_cancel_hold_failed',
        details: updated.lastError ?? 'failed',
      });
      enqueueAlertForAllManagers({
        eventKeyBase: `unfreeze_failed:${updated.requestCode}`,
        alertType: 'handoff_context',
        severity: 'critical',
        conversationId: updated.conversationId,
        customerPhone: updated.customerPhone,
        customerName: updated.customerName,
        title: `כשל בביטול הקפאה ב-Arbox (${updated.requestCode})`,
        messageText: `❌ לא הצלחנו לבטל את ההקפאה ${updated.requestCode} ב-Arbox.\n• שגיאה: ${updated.executionNote}\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})`,
      });
      return { ok: false, request: updated, managerReply: `❌ כשל בביטול ההקפאה ${updated.requestCode}: ${updated.executionNote}`, customerNotification: null };
    }

    // Post-write verification GET
    const verify = caps.holdsRead
      ? await arboxService.verifyMembershipHoldCancelled({
          membershipUserId: req.membershipUserId,
          membershipHoldId: req.membershipHoldId!,
        })
      : { verified: false, inconclusive: true, reason: 'ARBOX_HOLDS_LIST_PATH לא מוגדר לאימות אחרי ביצוע.' };

    if (!verify.verified) {
      const updated = finalizeExecutionUpdate({
        requestCode: req.requestCode,
        status: 'needs_review',
        arboxResponseJson: cancelRes.sanitizedResponse ?? null,
        executionNote: `הבקשה נשלחה ל-Arbox אך האימות נכשל/לא הושלם: ${verify.reason}`,
        lastError: verify.reason,
      });
      addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'post_verify_failed', details: verify.reason });
      enqueueAlertForAllManagers({
        eventKeyBase: `unfreeze_verify_fail:${updated.requestCode}`,
        alertType: 'handoff_context',
        severity: 'warning',
        conversationId: updated.conversationId,
        customerPhone: updated.customerPhone,
        customerName: updated.customerName,
        title: `אימות ביטול הקפאה לא הושלם (${updated.requestCode})`,
        messageText: `⚠️ ${updated.executionNote}\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})`,
      });
      return { ok: false, request: updated, managerReply: `⚠️ ${updated.requestCode}: ${updated.executionNote}`, customerNotification: null };
    }

    const nowIso = new Date().toISOString();
    const updated = finalizeExecutionUpdate({
      requestCode: req.requestCode,
      status: 'executed_in_arbox',
      verificationStatus: 'verified',
      arboxResponseJson: cancelRes.sanitizedResponse ?? null,
      executionNote: verify.reason,
      executedAt: nowIso,
    });
    addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'executed_and_verified', details: verify.reason });
    enqueueAlertForAllManagers({
      eventKeyBase: `unfreeze_executed:${updated.requestCode}`,
      alertType: 'handoff_context',
      severity: 'info',
      conversationId: updated.conversationId,
      customerPhone: updated.customerPhone,
      customerName: updated.customerName,
      title: `החזרת מנוי הושלמה ואומתה (${updated.requestCode})`,
      messageText: `✅ המנוי הוחזר לפעילות ואומת ב-Arbox (${updated.requestCode}).\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})\n• מנוי: ${updated.membershipLabel || updated.membershipUserId}`,
    });

    return {
      ok: true,
      request: updated,
      managerReply: `✅ הבקשה ${updated.requestCode} בוצעה ואומתה ב-Arbox — המנוי פעיל שוב והלקוח עודכן.`,
      customerNotification: {
        phoneE164: updated.customerPhone,
        text: `עדכון משמח! המנוי שלך${updated.membershipLabel ? ` (${updated.membershipLabel})` : ''} הוחזר לפעילות ב-Arbox ✅ (${updated.requestCode}). נתראה באימון!`,
      },
    };
  }

  // Freeze execution path
  const createRes = await arboxService.createMembershipHold({
    membershipUserId: req.membershipUserId,
    holdStartDate: req.startDate!,
    holdEndDate: req.endDate!,
    holdReasonId: req.holdReasonId,
    comment: req.reason ?? undefined,
  });

  // Timeout / ambiguous network failure -> RECONCILE before marking failed/needs_review (NEVER blind-retry!)
  if (!createRes.ok && createRes.ambiguousTimeout) {
    if (caps.holdsRead) {
      const recon = await arboxService.verifyMembershipHoldCreated({
        membershipUserId: req.membershipUserId,
        holdStartDate: req.startDate!,
        holdEndDate: req.endDate!,
      });
      if (recon.verified && recon.matchedHold) {
        const nowIso = new Date().toISOString();
        const updated = finalizeExecutionUpdate({
          requestCode: req.requestCode,
          status: 'executed_in_arbox',
          verificationStatus: 'verified',
          membershipHoldId: recon.matchedHold.membershipHoldId,
          executionNote: `אומת לאחר Timeout (reconciliation): ${recon.reason}`,
          executedAt: nowIso,
        });
        addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'reconciled_after_timeout', details: recon.reason });
        enqueueAlertForAllManagers({
          eventKeyBase: `freeze_executed:${updated.requestCode}`,
          alertType: 'handoff_context',
          severity: 'info',
          conversationId: updated.conversationId,
          customerPhone: updated.customerPhone,
          customerName: updated.customerName,
          title: `הקפאת מנוי הושלמה ואומתה (${updated.requestCode})`,
          messageText: `✅ ההקפאה ${updated.requestCode} אומתה ב-Arbox לאחר עיכוב תקשורת.\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})\n• תאריכים: ${formatDateDisplay(updated.startDate)} → ${formatDateDisplay(updated.endDate)}`,
        });
        return {
          ok: true,
          request: updated,
          managerReply: `✅ ההקפאה ${updated.requestCode} הושלמה ואומתה ב-Arbox (לאחר בדיקת סנכרון בעקבות Timeout).`,
          customerNotification: {
            phoneE164: updated.customerPhone,
            text: `ההקפאה של המנוי שלך${updated.membershipLabel ? ` (${updated.membershipLabel})` : ''} בוצעה ואומתה ב-Arbox ✅ (${updated.requestCode})\n• מתאריך: ${formatDateDisplay(updated.startDate)}\n• עד תאריך: ${formatDateDisplay(updated.endDate)}`,
          },
        };
      }
    }

    const msg = 'פג הזמן בבקשת יצירת ההקפאה מול Arbox ולא ניתן לאמת את התוצאה — לא בוצע ניסיון חוזר אוטומטי. יש לבדוק ידנית ב-Arbox.';
    const updated = finalizeExecutionUpdate({
      requestCode: req.requestCode,
      status: 'needs_review',
      executionNote: msg,
      lastError: createRes.errorMessage ?? 'timeout',
    });
    addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'timeout_needs_review', details: msg });
    enqueueAlertForAllManagers({
      eventKeyBase: `freeze_timeout:${updated.requestCode}`,
      alertType: 'handoff_context',
      severity: 'critical',
      conversationId: updated.conversationId,
      customerPhone: updated.customerPhone,
      customerName: updated.customerName,
      title: `נדרשת בדיקה דחופה — Timeout בהקפאה (${updated.requestCode})`,
      messageText: `🚨 ${msg}\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})\n• תאריכים: ${formatDateDisplay(updated.startDate)} → ${formatDateDisplay(updated.endDate)}`,
    });
    return { ok: false, request: updated, managerReply: `⚠️ ${updated.requestCode}: ${msg}`, customerNotification: null };
  }

  if (!createRes.ok) {
    const nextStatus: FreezeRequestStatus =
      createRes.errorKind === 'auth_error' || createRes.errorKind === 'server_error'
        ? 'needs_review'
        : 'failed';
    const updated = finalizeExecutionUpdate({
      requestCode: req.requestCode,
      status: nextStatus,
      arboxResponseJson: createRes.sanitizedResponse ?? null,
      executionNote: createRes.errorMessage ?? 'שגיאה ביצירת ההקפאה ב-Arbox.',
      lastError: `${createRes.errorKind ?? 'error'}:${createRes.httpStatus ?? '-'} ${createRes.errorMessage ?? ''}`,
    });
    addAuditLog({
      requestCode: req.requestCode,
      actorType: 'system',
      action: 'arbox_create_hold_failed',
      details: updated.lastError ?? 'failed',
    });
    enqueueAlertForAllManagers({
      eventKeyBase: `freeze_failed:${updated.requestCode}`,
      alertType: 'handoff_context',
      severity: 'critical',
      conversationId: updated.conversationId,
      customerPhone: updated.customerPhone,
      customerName: updated.customerName,
      title: `כשל בהקפאת מנוי ב-Arbox (${updated.requestCode})`,
      messageText: `❌ לא הצלחנו להקפיא את המנוי ב-Arbox (${updated.requestCode}).\n• שגיאה: ${updated.executionNote}\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})`,
    });
    return { ok: false, request: updated, managerReply: `❌ כשל ביצירת ההקפאה ${updated.requestCode}: ${updated.executionNote}`, customerNotification: null };
  }

  const createdHoldId = createRes.data?.membershipHoldId ?? null;
  const verify = caps.holdsRead
    ? await arboxService.verifyMembershipHoldCreated({
        membershipUserId: req.membershipUserId,
        holdStartDate: req.startDate!,
        holdEndDate: req.endDate!,
        holdId: createdHoldId,
      })
    : {
        verified: false,
        inconclusive: true,
        matchedHold: null,
        reason: 'ARBOX_HOLDS_LIST_PATH לא מוגדר לאימות אחרי ביצוע.',
      };

  if (!verify.verified) {
    const updated = finalizeExecutionUpdate({
      requestCode: req.requestCode,
      status: 'needs_review',
      membershipHoldId: createdHoldId,
      arboxResponseJson: createRes.sanitizedResponse ?? null,
      executionNote: `הבקשה נשלחה ל-Arbox אך האימות נכשל/לא הושלם: ${verify.reason}`,
      lastError: verify.reason,
    });
    addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'post_verify_failed', details: verify.reason });
    enqueueAlertForAllManagers({
      eventKeyBase: `freeze_verify_fail:${updated.requestCode}`,
      alertType: 'handoff_context',
      severity: 'warning',
      conversationId: updated.conversationId,
      customerPhone: updated.customerPhone,
      customerName: updated.customerName,
      title: `אימות הקפאה לא הושלם (${updated.requestCode})`,
      messageText: `⚠️ ${updated.executionNote}\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})`,
    });
    return { ok: false, request: updated, managerReply: `⚠️ ${updated.requestCode}: ${updated.executionNote}`, customerNotification: null };
  }

  const nowIso = new Date().toISOString();
  const updated = finalizeExecutionUpdate({
    requestCode: req.requestCode,
    status: 'executed_in_arbox',
    verificationStatus: 'verified',
    membershipHoldId: verify.matchedHold?.membershipHoldId ?? createdHoldId,
    arboxResponseJson: createRes.sanitizedResponse ?? null,
    executionNote: verify.reason,
    executedAt: nowIso,
  });
  addAuditLog({ requestCode: req.requestCode, actorType: 'system', action: 'executed_and_verified', details: verify.reason });
  enqueueAlertForAllManagers({
    eventKeyBase: `freeze_executed:${updated.requestCode}`,
    alertType: 'handoff_context',
    severity: 'info',
    conversationId: updated.conversationId,
    customerPhone: updated.customerPhone,
    customerName: updated.customerName,
    title: `הקפאת מנוי הושלמה ואומתה (${updated.requestCode})`,
    messageText: `✅ ההקפאה ${updated.requestCode} בוצעה ואומתה ב-Arbox.\n• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})\n• תאריכים: ${formatDateDisplay(updated.startDate)} → ${formatDateDisplay(updated.endDate)}`,
  });

  return {
    ok: true,
    request: updated,
    managerReply: `✅ הבקשה ${updated.requestCode} בוצעה ואומתה ב-Arbox — הלקוח עודכן.`,
    customerNotification: {
      phoneE164: updated.customerPhone,
      text: `ההקפאה של המנוי שלך${updated.membershipLabel ? ` (${updated.membershipLabel})` : ''} בוצעה ואומתה ב-Arbox ✅ (${updated.requestCode})\n• מתאריך: ${formatDateDisplay(updated.startDate)}\n• עד תאריך: ${formatDateDisplay(updated.endDate)}`,
    },
  };
}

function formatMembershipOptionsHebrew(options: FreezeCandidateOption[], action: FreezeActionType): string {
  const title = action === 'unfreeze' ? 'איזה מנוי תרצה להחזיר מהקפאה?' : 'איזה מנוי תרצה להקפיא?';
  return [
    `מצאתי כמה מנויים תחת החשבון שלך. ${title}`,
    ...options.map((o) => `${o.index}. ${o.label}${o.endDate ? ` (עד ${formatDateDisplay(o.endDate)})` : ''}`),
    '',
    'שלח לי את המספר של המנוי הרצוי (למשל: 1).',
  ].join('\n');
}

function formatHoldOptionsHebrew(options: FreezeCandidateOption[]): string {
  return [
    'מצאתי כמה הקפאות פעילות/מתוכננות במנוי שלך. איזו הקפאה תרצה לבטל?',
    ...options.map(
      (o) =>
        `${o.index}. ${o.label}${o.startDate || o.endDate ? ` (${formatDateDisplay(o.startDate ?? null)} → ${formatDateDisplay(o.endDate ?? null)})` : ''}`
    ),
    '',
    'שלח לי את המספר של ההקפאה הרצויה (למשל: 1).',
  ].join('\n');
}

function formatConfirmationSummary(req: FreezeRequestRecord): string {
  if (req.actionType === 'unfreeze') {
    return [
      'לפני שאני מעביר את הבקשה לאישור הצוות, אפשר לאשר שהפרטים נכונים?',
      `• סוג בקשה: החזרת מנוי מהקפאה`,
      req.membershipLabel ? `• מנוי: ${req.membershipLabel}` : '',
      req.endDate ? `• סיום הקפאה מתוכנן: ${formatDateDisplay(req.endDate)}` : '',
      '',
      'כתוב "כן" לאישור ושליחה לצוות, או "לא" לביטול.',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return [
    'לפני שאני מעביר את הבקשה לאישור הצוות, אפשר לאשר שהפרטים נכונים?',
    `• סוג בקשה: הקפאת מנוי`,
    req.membershipLabel ? `• מנוי: ${req.membershipLabel}` : '',
    `• מתאריך: ${formatDateDisplay(req.startDate)}`,
    `• עד תאריך: ${formatDateDisplay(req.endDate)}${req.durationDays ? ` (${req.durationDays} ימים)` : ''}`,
    `• סיבה: ${req.reason || 'לא צוינה'}`,
    '',
    'כתוב "כן" לאישור ושליחה לצוות, או "לא" לביטול.',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildSubmittedCustomerReply(req: FreezeRequestRecord): string {
  if (req.actionType === 'unfreeze') {
    return `הבקשה שלך להחזרת המנוי הועברה לאישור הצוות. נעדכן אותך לאחר הטיפול. (${req.requestCode})`;
  }
  return `הבקשה שלך להקפאת המנוי הועברה לאישור הצוות. נעדכן אותך לאחר הטיפול. (${req.requestCode})`;
}

async function resolveArboxCustomerAndMemberships(phoneE164: string): Promise<{
  mode: 'ready' | 'unconfigured' | 'not_found' | 'ambiguous' | 'error';
  customerName?: string | null;
  arboxUserId?: string | null;
  memberships?: ArboxMembershipRecord[];
  errorMessage?: string;
  errorKind?: string;
}> {
  const lookup = await arboxService.findUsersByPhone(phoneE164);
  if (lookup.status === 'error') {
    if (lookup.errorKind === 'pending_setup' || lookup.errorKind === 'endpoint_not_configured') {
      return { mode: 'unconfigured', errorKind: lookup.errorKind };
    }
    return {
      mode: 'error',
      errorKind: lookup.errorKind,
      errorMessage: lookup.errorMessage ?? 'שגיאה בחיפוש הלקוח ב-Arbox.',
    };
  }
  if (lookup.status === 'not_found') {
    return { mode: 'not_found' };
  }
  if (lookup.status === 'ambiguous_multiple') {
    return { mode: 'ambiguous' };
  }

  const matched = lookup.customers[0]!;
  const memRes = await arboxService.getUserMemberships(matched.userId);
  if (!memRes.ok) {
    if (memRes.errorKind === 'pending_setup' || memRes.errorKind === 'endpoint_not_configured') {
      return {
        mode: 'unconfigured',
        arboxUserId: matched.userId,
        customerName: matched.fullName,
        errorKind: memRes.errorKind,
      };
    }
    return {
      mode: 'error',
      arboxUserId: matched.userId,
      customerName: matched.fullName,
      errorKind: memRes.errorKind,
      errorMessage: memRes.errorMessage ?? 'שגיאה בשליפת המנויים מ-Arbox.',
    };
  }

  return {
    mode: 'ready',
    arboxUserId: matched.userId,
    customerName: matched.fullName,
    memberships: memRes.data ?? [],
  };
}

function submitForManagerApproval(req: FreezeRequestRecord, conversationId: string): FreezeRequestRecord {
  const expiresAt = new Date(Date.now() + REQUEST_EXPIRY_HOURS * 3_600_000).toISOString();
  const submitted = updateDraft({
    requestCode: req.requestCode,
    status: 'pending_approval',
    draftStage: null,
    candidates: null,
    expiresAt,
    actorType: 'customer',
    actorId: req.customerPhone,
    auditAction: 'submitted_for_approval',
    auditDetails:
      req.actionType === 'unfreeze'
        ? `החזרה מהקפאה | muid=${req.membershipUserId ?? '-'} hold=${req.membershipHoldId ?? '-'}`
        : `${req.startDate} → ${req.endDate} | סיבה: ${req.reason ?? '-'} | hold_reason_id=${req.holdReasonId ?? '-'} | muid=${req.membershipUserId ?? '-'}`,
  });

  try {
    notifyManagersOfPendingRequest(submitted);
  } catch {
    // Non-fatal; request remains durably saved as pending_approval
  }

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `נפתחה בקשת ${getActionLabelHebrew(submitted.actionType)} ${submitted.requestCode} לאישור מנהל`,
    details: `${submitted.customerPhone}${submitted.startDate ? ` | ${submitted.startDate} → ${submitted.endDate}` : ''}`,
    conversationId,
  });

  return submitted;
}

/**
 * Handles multi-turn membership freeze & unfreeze collection with real Arbox lookups,
 * disambiguation, summary confirmation, duplicate prevention, and honest error handling.
 */
export async function tryHandleFreezeConversationTurn(params: {
  conversationId: string;
  customerPhone: string;
  customerName: string | null;
  userText: string;
  resolved: ResolvedTurnContext;
  nowDate?: Date;
}): Promise<{ reply: string; intent: 'freeze_workflow' | 'unfreeze_workflow'; requestCode: string } | null> {
  const { resolved } = params;
  const clean = params.userText.trim();
  if (!clean) return null;

  if (
    resolved.healthPainLevel !== 'none' ||
    resolved.explicitHandoffRequested ||
    resolved.isPromptInjectionSuspected
  ) {
    return null;
  }

  const e164 = formatInternationalPhoneE164(params.customerPhone) ?? normalizePhoneNumber(params.customerPhone);
  if (!e164) return null;

  const isNewFreezeAsk = resolved.existingServiceTopic === 'freeze';
  const isNewUnfreezeAsk = resolved.existingServiceTopic === 'unfreeze';
  const existingOpen = findOpenFreezeRequestForPhone(e164);

  // Informative question: "מתי המנוי חוזר לפעילות?" — answer from real holds if available
  if (isHoldReturnDateQuestion(clean) && !existingOpen) {
    const arboxCheck = await resolveArboxCustomerAndMemberships(e164);
    const caps = getArboxApiCapabilities();
    if (arboxCheck.mode === 'ready' && arboxCheck.memberships?.length && caps.holdsRead) {
      for (const m of arboxCheck.memberships) {
        const holdsRes = await arboxService.getMembershipHolds(m.membershipUserId);
        if (holdsRes.ok && holdsRes.data) {
          const active = holdsRes.data.find((h) => h.status === 'active' || h.status === 'scheduled');
          if (active && active.holdEndDate) {
            return {
              intent: 'unfreeze_workflow',
              requestCode: `INFO-${m.membershipUserId}`,
              reply: `לפי המערכת ב-Arbox, ההקפאה במנוי שלך (${m.label}) מסתיימת ב-${formatDateDisplay(active.holdEndDate)}. אם תרצה להחזיר את המנוי לפעילות לפני כן, כתוב לי ואפתח בקשה לאישור הצוות.`,
            };
          }
        }
      }
      return {
        intent: 'unfreeze_workflow',
        requestCode: 'INFO-NO-HOLD',
        reply: 'לא מצאתי כרגע הקפאה פעילה על המנוי שלך ב-Arbox. אם משהו לא נראה מדויק, תרצה שאעביר את זה לבדיקת הצוות?',
      };
    }
    return {
      intent: 'unfreeze_workflow',
      requestCode: 'INFO-CHECK',
      reply: 'אין לי כרגע גישה מלאה לתאריך סיום ההקפאה שלך במערכת, כדי שלא אטעה אותך — הצוות שלנו יכול לבדוק את זה מיד. תרצה שאעביר להם בקשה או שתכתוב "נציג"?',
    };
  }

  // Prevent duplicate open requests
  if (
    existingOpen &&
    existingOpen.status !== 'collecting' &&
    (isNewFreezeAsk || isNewUnfreezeAsk)
  ) {
    const requestedType: FreezeActionType = isNewUnfreezeAsk ? 'unfreeze' : 'freeze';
    if (existingOpen.actionType === requestedType) {
      const statusText = formatFreezeStatusHebrew(existingOpen.status, existingOpen.actionType);
      return {
        intent: existingOpen.actionType === 'unfreeze' ? 'unfreeze_workflow' : 'freeze_workflow',
        requestCode: existingOpen.requestCode,
        reply: `כבר יש לך בקשה פתוחה (${existingOpen.requestCode}) בסטטוס: ${statusText}. לא פתחתי בקשה כפולה — אם תרצה לעדכן או לדבר עם הצוות, כתוב לי "נציג".`,
      };
    }
    return {
      intent: requestedType === 'unfreeze' ? 'unfreeze_workflow' : 'freeze_workflow',
      requestCode: existingOpen.requestCode,
      reply: `כבר יש לך בקשה פתוחה (${existingOpen.requestCode} — ${getActionLabelHebrew(existingOpen.actionType)}) בסטטוס: ${formatFreezeStatusHebrew(existingOpen.status, existingOpen.actionType)}. כדי לא ליצור התנגשות בין הבקשות, אפשר לכתוב "נציג" כדי שהצוות יטפל בזה מולך.`,
    };
  }

  // Allow switching cleanly to pricing/location/studio info while collecting
  if (
    existingOpen?.status === 'collecting' &&
    !isNewFreezeAsk &&
    !isNewUnfreezeAsk &&
    (resolved.isPricingTopic || resolved.isLocationTopic || resolved.isStudioInfoTopic)
  ) {
    return null;
  }

  if (!existingOpen && !isNewFreezeAsk && !isNewUnfreezeAsk) {
    return null;
  }
  if (existingOpen && existingOpen.status !== 'collecting') {
    return null;
  }

  // Cancel active draft cleanly
  if (existingOpen?.status === 'collecting' && isCustomerCancelMessage(clean)) {
    updateDraft({
      requestCode: existingOpen.requestCode,
      status: 'cancelled',
      draftStage: null,
      candidates: null,
      actorType: 'customer',
      actorId: e164,
      auditAction: 'cancelled_by_customer',
      auditDetails: `הלקוח ביטל את פתיחת בקשת ${getActionLabelHebrew(existingOpen.actionType)}.`,
    });
    return {
      intent: existingOpen.actionType === 'unfreeze' ? 'unfreeze_workflow' : 'freeze_workflow',
      requestCode: existingOpen.requestCode,
      reply: `אין בעיה, ביטלתי את פתיחת הבקשה (${existingOpen.requestCode}). המנוי נשאר ללא שינוי.`,
    };
  }

  // Confirmation stage handling (for both freeze & unfreeze)
  if (existingOpen?.status === 'collecting' && existingOpen.draftStage === 'awaiting_confirmation') {
    if (isCustomerConfirmMessage(clean)) {
      const submitted = submitForManagerApproval(existingOpen, params.conversationId);
      return {
        intent: submitted.actionType === 'unfreeze' ? 'unfreeze_workflow' : 'freeze_workflow',
        requestCode: submitted.requestCode,
        reply: buildSubmittedCustomerReply(submitted),
      };
    }
    return {
      intent: existingOpen.actionType === 'unfreeze' ? 'unfreeze_workflow' : 'freeze_workflow',
      requestCode: existingOpen.requestCode,
      reply: formatConfirmationSummary(existingOpen),
    };
  }

  const detectedName = resolved.detectedName ?? params.customerName?.trim() ?? null;
  const activeActionType: FreezeActionType =
    existingOpen?.actionType ?? (isNewUnfreezeAsk ? 'unfreeze' : 'freeze');

  // --- UNFREEZE FLOW ---
  if (activeActionType === 'unfreeze') {
    let req = existingOpen;

    if (!req) {
      const arboxCheck = await resolveArboxCustomerAndMemberships(e164);
      if (arboxCheck.mode === 'not_found') {
        alertManagersInterventionNeeded({
          eventKey: `unfreeze_user_not_found:${e164}`,
          conversationId: params.conversationId,
          customerPhone: e164,
          customerName: detectedName,
          title: 'לקוח ביקש החזרת מנוי אך לא אותר ב-Arbox',
          messageText: `ℹ️ לקוח (${detectedName || e164}) ביקש להחזיר מנוי מהקפאה אך לא נמצא לפי טלפון ב-Arbox.`,
        });
        return {
          intent: 'unfreeze_workflow',
          requestCode: 'NOT-FOUND',
          reply: 'לא הצלחתי לאתר את המנוי שלך לפי מספר הטלפון הזה במערכת שלנו. אפשר לכתוב "נציג" כדי שהצוות יבדוק ויאתר את החשבון שלך ידנית?',
        };
      }
      if (arboxCheck.mode === 'ambiguous') {
        alertManagersInterventionNeeded({
          eventKey: `unfreeze_ambiguous_user:${e164}`,
          conversationId: params.conversationId,
          customerPhone: e164,
          customerName: detectedName,
          title: 'נמצאו מספר חשבונות Arbox לאותו טלפון (החזרת מנוי)',
          messageText: `⚠️ לקוח (${detectedName || e164}) ביקש להחזיר מנוי אך נמצאו מספר משתמשים תואמים ב-Arbox. לא בוצע שיוך אוטומטי.`,
        });
        return {
          intent: 'unfreeze_workflow',
          requestCode: 'AMBIGUOUS',
          reply: 'מצאתי יותר מחשבון אחד שמשויך למספר הזה, אז כדי למנוע טעות לא פתחתי פעולה אוטומטית. הצוות שלנו קיבל עדכון ויחזור אליך לטפל בזה בצורה מסודרת.',
        };
      }
      if (arboxCheck.mode === 'error') {
        alertManagersInterventionNeeded({
          eventKey: `unfreeze_lookup_err:${e164}`,
          conversationId: params.conversationId,
          customerPhone: e164,
          customerName: detectedName,
          title: 'תקלת Arbox בבקשת החזרת מנוי',
          messageText: `⚠️ שגיאה בשליפת נתוני הלקוח מ-Arbox (${detectedName || e164}): ${arboxCheck.errorMessage}`,
        });
        return {
          intent: 'unfreeze_workflow',
          requestCode: 'LOOKUP-ERROR',
          reply: 'כרגע יש קושי זמני בגישה למערכת המנויים. העברתי את הפנייה לתשומת לב הצוות שלנו ונעדכן אותך בהקדם.',
        };
      }

      if (arboxCheck.mode === 'unconfigured') {
        req = createDraft({
          actionType: 'unfreeze',
          conversationId: params.conversationId,
          customerPhoneE164: e164,
          customerName: arboxCheck.customerName || detectedName,
          arboxUserId: arboxCheck.arboxUserId ?? null,
          verificationStatus: 'not_supported_by_api',
          draftStage: 'awaiting_confirmation',
        });
        return {
          intent: 'unfreeze_workflow',
          requestCode: req.requestCode,
          reply: formatConfirmationSummary(req),
        };
      }

      // arboxCheck.mode === 'ready'
      const memberships = arboxCheck.memberships ?? [];
      if (memberships.length === 0) {
        return {
          intent: 'unfreeze_workflow',
          requestCode: 'NO-MEMBERSHIP',
          reply: 'לא מצאתי מנוי משויך לחשבון שלך ב-Arbox. אם זה נראה לך שגוי, כתוב "נציג" והצוות יבדוק איתך.',
        };
      }

      const caps = getArboxApiCapabilities();
      if (!caps.holdsRead) {
        // Without holds list endpoint, still support customer choosing membership (if multiple) and creating manual request
        if (memberships.length > 1) {
          const candidates: FreezeCandidateOption[] = memberships.map((m, i) => ({
            index: i + 1,
            kind: 'membership',
            id: m.membershipUserId,
            membershipUserId: m.membershipUserId,
            label: m.label,
            endDate: m.endDate,
          }));
          req = createDraft({
            actionType: 'unfreeze',
            conversationId: params.conversationId,
            customerPhoneE164: e164,
            customerName: arboxCheck.customerName || detectedName,
            arboxUserId: arboxCheck.arboxUserId ?? null,
            verificationStatus: 'not_supported_by_api',
            draftStage: 'awaiting_membership',
            candidates,
          });
          return {
            intent: 'unfreeze_workflow',
            requestCode: req.requestCode,
            reply: formatMembershipOptionsHebrew(candidates, 'unfreeze'),
          };
        }
        const onlyMem = memberships[0]!;
        req = createDraft({
          actionType: 'unfreeze',
          conversationId: params.conversationId,
          customerPhoneE164: e164,
          customerName: arboxCheck.customerName || detectedName,
          arboxUserId: arboxCheck.arboxUserId ?? null,
          membershipUserId: onlyMem.membershipUserId,
          membershipLabel: onlyMem.label,
          verificationStatus: 'not_supported_by_api',
          draftStage: 'awaiting_confirmation',
        });
        return {
          intent: 'unfreeze_workflow',
          requestCode: req.requestCode,
          reply: formatConfirmationSummary(req),
        };
      }

      // Query holds across candidate memberships (prefer frozen memberships if any)
      const activeHolds: Array<{ mem: ArboxMembershipRecord; hold: ArboxMembershipHoldRecord }> = [];
      for (const mem of memberships) {
        const holdsRes = await arboxService.getMembershipHolds(mem.membershipUserId);
        if (!holdsRes.ok) {
          alertManagersInterventionNeeded({
            eventKey: `unfreeze_holds_err:${e164}`,
            conversationId: params.conversationId,
            customerPhone: e164,
            customerName: arboxCheck.customerName || detectedName,
            title: 'שגיאה בשליפת הקפאות מ-Arbox',
            messageText: `⚠️ שגיאה בשליפת הקפאות למנוי ${mem.membershipUserId} (${e164}): ${holdsRes.errorMessage}`,
          });
          return {
            intent: 'unfreeze_workflow',
            requestCode: 'HOLDS-ERROR',
            reply: 'לא הצלחתי לשלוף כרגע את רשימת ההקפאות מהמערכת. עדכנתי את הצוות שלנו והם יבדקו עבורך.',
          };
        }
        for (const h of holdsRes.data ?? []) {
          if (h.status === 'active' || h.status === 'scheduled') {
            activeHolds.push({ mem, hold: h });
          }
        }
      }

      if (activeHolds.length === 0) {
        return {
          intent: 'unfreeze_workflow',
          requestCode: 'NO-ACTIVE-HOLD',
          reply: 'לא מצאתי הקפאה פעילה או מתוכננת שניתן לבטל במנוי שלך ב-Arbox. אם לדעתך המנוי עדיין מוקפא, כתוב "נציג" והצוות יבדוק מיד.',
        };
      }

      if (activeHolds.length > 1) {
        const candidates: FreezeCandidateOption[] = activeHolds.map((item, i) => ({
          index: i + 1,
          kind: 'hold',
          id: item.hold.membershipHoldId,
          membershipUserId: item.mem.membershipUserId,
          label: item.mem.label,
          startDate: item.hold.holdStartDate,
          endDate: item.hold.holdEndDate,
        }));
        req = createDraft({
          actionType: 'unfreeze',
          conversationId: params.conversationId,
          customerPhoneE164: e164,
          customerName: arboxCheck.customerName || detectedName,
          arboxUserId: arboxCheck.arboxUserId ?? null,
          verificationStatus: 'verified',
          draftStage: 'awaiting_hold',
          candidates,
        });
        return {
          intent: 'unfreeze_workflow',
          requestCode: req.requestCode,
          reply: formatHoldOptionsHebrew(candidates),
        };
      }

      const single = activeHolds[0]!;
      req = createDraft({
        actionType: 'unfreeze',
        conversationId: params.conversationId,
        customerPhoneE164: e164,
        customerName: arboxCheck.customerName || detectedName,
        arboxUserId: arboxCheck.arboxUserId ?? null,
        membershipUserId: single.mem.membershipUserId,
        membershipHoldId: single.hold.membershipHoldId,
        membershipLabel: single.mem.label,
        startDate: single.hold.holdStartDate,
        endDate: single.hold.holdEndDate,
        verificationStatus: 'verified',
        draftStage: 'awaiting_confirmation',
      });
      return {
        intent: 'unfreeze_workflow',
        requestCode: req.requestCode,
        reply: formatConfirmationSummary(req),
      };
    }

    // Continuing an existing unfreeze draft (awaiting_membership or awaiting_hold)
    if (req.draftStage === 'awaiting_membership') {
      const picked = parseCandidateSelection(clean, req.candidates);
      if (!picked) {
        return {
          intent: 'unfreeze_workflow',
          requestCode: req.requestCode,
          reply: formatMembershipOptionsHebrew(req.candidates, 'unfreeze'),
        };
      }
      req = updateDraft({
        requestCode: req.requestCode,
        membershipUserId: picked.membershipUserId ?? picked.id,
        membershipLabel: picked.label,
        draftStage: 'awaiting_confirmation',
        candidates: null,
        actorType: 'customer',
        actorId: e164,
        auditAction: 'membership_selected',
        auditDetails: `נבחר מנוי ${picked.id}`,
      });
      return {
        intent: 'unfreeze_workflow',
        requestCode: req.requestCode,
        reply: formatConfirmationSummary(req),
      };
    }

    if (req.draftStage === 'awaiting_hold') {
      const picked = parseCandidateSelection(clean, req.candidates);
      if (!picked) {
        return {
          intent: 'unfreeze_workflow',
          requestCode: req.requestCode,
          reply: formatHoldOptionsHebrew(req.candidates),
        };
      }
      req = updateDraft({
        requestCode: req.requestCode,
        membershipUserId: picked.membershipUserId ?? req.membershipUserId,
        membershipHoldId: picked.id,
        membershipLabel: picked.label,
        startDate: picked.startDate ?? null,
        endDate: picked.endDate ?? null,
        draftStage: 'awaiting_confirmation',
        candidates: null,
        actorType: 'customer',
        actorId: e164,
        auditAction: 'hold_selected',
        auditDetails: `נבחרה הקפאה ${picked.id}`,
      });
      return {
        intent: 'unfreeze_workflow',
        requestCode: req.requestCode,
        reply: formatConfirmationSummary(req),
      };
    }

    return {
      intent: 'unfreeze_workflow',
      requestCode: req.requestCode,
      reply: formatConfirmationSummary(req),
    };
  }

  // --- FREEZE FLOW ---
  const parsed = extractFreezeDetailsFromText(clean, params.nowDate ?? new Date());
  let req = existingOpen;

  if (!req) {
    const arboxCheck = await resolveArboxCustomerAndMemberships(e164);
    if (arboxCheck.mode === 'not_found') {
      alertManagersInterventionNeeded({
        eventKey: `freeze_user_not_found:${e164}`,
        conversationId: params.conversationId,
        customerPhone: e164,
        customerName: detectedName,
        title: 'לקוח ביקש הקפאה אך לא אותר ב-Arbox',
        messageText: `ℹ️ לקוח (${detectedName || e164}) ביקש להקפיא מנוי אך לא נמצא לפי טלפון ב-Arbox.`,
      });
      return {
        intent: 'freeze_workflow',
        requestCode: 'NOT-FOUND',
        reply: 'לא הצלחתי לאתר את המנוי שלך לפי מספר הטלפון הזה במערכת שלנו. אפשר לכתוב "נציג" כדי שהצוות יאתר את החשבון ויטפל בהקפאה?',
      };
    }
    if (arboxCheck.mode === 'ambiguous') {
      alertManagersInterventionNeeded({
        eventKey: `freeze_ambiguous_user:${e164}`,
        conversationId: params.conversationId,
        customerPhone: e164,
        customerName: detectedName,
        title: 'נמצאו מספר חשבונות Arbox לאותו טלפון (הקפאה)',
        messageText: `⚠️ לקוח (${detectedName || e164}) ביקש להקפיא מנוי אך נמצאו מספר משתמשים תואמים ב-Arbox. לא בוצע שיוך אוטומטי.`,
      });
      return {
        intent: 'freeze_workflow',
        requestCode: 'AMBIGUOUS',
        reply: 'מצאתי יותר מחשבון אחד שמשויך למספר הזה, אז כדי למנוע טעות לא פתחתי פעולה אוטומטית. הצוות שלנו קיבל עדכון ויחזור אליך לטפל בזה.',
      };
    }
    if (arboxCheck.mode === 'error') {
      alertManagersInterventionNeeded({
        eventKey: `freeze_lookup_err:${e164}`,
        conversationId: params.conversationId,
        customerPhone: e164,
        customerName: detectedName,
        title: 'תקלת Arbox בבקשת הקפאה',
        messageText: `⚠️ שגיאה בשליפת נתוני הלקוח מ-Arbox (${detectedName || e164}): ${arboxCheck.errorMessage}`,
      });
      return {
        intent: 'freeze_workflow',
        requestCode: 'LOOKUP-ERROR',
        reply: 'כרגע יש קושי זמני בגישה למערכת המנויים. העברתי את הפנייה לתשומת לב הצוות שלנו ונעדכן אותך בהקדם.',
      };
    }

    let arboxUserId: string | null = arboxCheck.arboxUserId ?? null;
    let membershipUserId: string | null = null;
    let membershipLabel: string | null = null;
    let verificationStatus: FreezeArboxVerificationStatus = 'not_supported_by_api';
    let candidates: FreezeCandidateOption[] = [];
    let draftStage: FreezeDraftStage = 'awaiting_dates';

    if (arboxCheck.mode === 'ready') {
      const memberships = arboxCheck.memberships ?? [];
      if (memberships.length === 0) {
        return {
          intent: 'freeze_workflow',
          requestCode: 'NO-MEMBERSHIP',
          reply: 'לא מצאתי מנוי פעיל שמשויך לחשבון שלך ב-Arbox. אם לדעתך יש טעות, כתוב "נציג" והצוות יבדוק איתך.',
        };
      }
      const eligible = memberships.filter((m) => m.status === 'active' || m.status === 'unknown' || m.status === 'pending');
      if (eligible.length === 0) {
        const allFrozen = memberships.every((m) => m.status === 'frozen');
        return {
          intent: 'freeze_workflow',
          requestCode: allFrozen ? 'ALREADY-FROZEN' : 'INELIGIBLE',
          reply: allFrozen
            ? 'נראה שהמנוי שלך כבר נמצא בהקפאה במערכת 🙂 אם תרצה להחזיר אותו לפעילות או לבדוק את התאריכים, כתוב לי.'
            : 'לא מצאתי מנוי פעיל שניתן להקפיא כרגע. אפשר לכתוב "נציג" כדי שהצוות יבדוק מולך את מצב המנוי.',
        };
      }
      verificationStatus = 'verified';
      if (eligible.length === 1) {
        membershipUserId = eligible[0]!.membershipUserId;
        membershipLabel = eligible[0]!.label;
      } else {
        candidates = eligible.map((m, i) => ({
          index: i + 1,
          kind: 'membership',
          id: m.membershipUserId,
          membershipUserId: m.membershipUserId,
          label: m.label,
          endDate: m.endDate,
        }));
        draftStage = 'awaiting_membership';
      }
    }

    req = createDraft({
      actionType: 'freeze',
      conversationId: params.conversationId,
      customerPhoneE164: e164,
      customerName: arboxCheck.customerName || detectedName,
      arboxUserId,
      membershipUserId,
      membershipLabel,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      durationDays: parsed.durationDays,
      reason: parsed.reason,
      verificationStatus,
      draftStage,
      candidates,
    });

    if (draftStage === 'awaiting_membership') {
      return {
        intent: 'freeze_workflow',
        requestCode: req.requestCode,
        reply: formatMembershipOptionsHebrew(candidates, 'freeze'),
      };
    }
  } else if (req.draftStage === 'awaiting_membership') {
    const picked = parseCandidateSelection(clean, req.candidates);
    if (!picked) {
      return {
        intent: 'freeze_workflow',
        requestCode: req.requestCode,
        reply: formatMembershipOptionsHebrew(req.candidates, 'freeze'),
      };
    }
    req = updateDraft({
      requestCode: req.requestCode,
      membershipUserId: picked.membershipUserId ?? picked.id,
      membershipLabel: picked.label,
      draftStage: 'awaiting_dates',
      candidates: null,
      actorType: 'customer',
      actorId: e164,
      auditAction: 'membership_selected',
      auditDetails: `נבחר מנוי ${picked.id}`,
    });
  } else {
    // Handle selection of an Arbox hold reason when numbered options were presented
    let selectedReasonId = req.holdReasonId;
    let selectedReasonText = req.reason;
    const isSelectingFromArboxReasons =
      req.draftStage === 'awaiting_reason' &&
      req.candidates.length > 0 &&
      req.candidates[0]?.kind === 'reason';

    if (isSelectingFromArboxReasons) {
      const pickedReason = parseCandidateSelection(clean, req.candidates);
      if (!pickedReason || !isValidHoldReasonId(pickedReason.id)) {
        return {
          intent: 'freeze_workflow',
          requestCode: req.requestCode,
          reply: [
            'כדי לשמור את הסיבה המדויקת במערכת, אנא בחר את המספר המתאים מתוך הרשימה:',
            ...req.candidates.map((c) => `${c.index}. ${c.label}`),
            '(או כתוב "לא" לביטול הבקשה)',
          ].join('\n'),
        };
      }
      selectedReasonId = pickedReason.id;
      selectedReasonText =
        req.reason && req.reason.trim().toLowerCase() !== pickedReason.label.trim().toLowerCase()
          ? `${pickedReason.label} (${req.reason.trim().slice(0, 100)})`
          : pickedReason.label;
    }

    const awaitingEndDateOnly = Boolean(req.startDate && !req.endDate);
    let nextStartDate = req.startDate;
    let nextEndDate = req.endDate;
    let nextDurationDays = parsed.durationDays ?? req.durationDays;

    if (awaitingEndDateOnly && parsed.startDate && !parsed.endDate) {
      nextEndDate = parsed.startDate;
    } else if (!isSelectingFromArboxReasons) {
      nextStartDate = parsed.startDate ?? req.startDate;
      nextEndDate = parsed.endDate ?? req.endDate;
    }

    if (nextStartDate && !nextEndDate && nextDurationDays && nextDurationDays > 0) {
      nextEndDate = addDaysToYmd(nextStartDate, nextDurationDays);
    }

    if (nextStartDate && nextEndDate && nextEndDate < nextStartDate) {
      return {
        intent: 'freeze_workflow',
        requestCode: req.requestCode,
        reply: `תאריך הסיום (${formatDateDisplay(nextEndDate)}) מוקדם מתאריך ההתחלה (${formatDateDisplay(nextStartDate)}). עד איזה תאריך אחרי ${formatDateDisplay(nextStartDate)} תרצה להקפיא?`,
      };
    }

    if (nextStartDate && nextEndDate && !nextDurationDays) {
      const diffMs = Date.parse(`${nextEndDate}T12:00:00Z`) - Date.parse(`${nextStartDate}T12:00:00Z`);
      if (Number.isFinite(diffMs) && diffMs >= 0) {
        nextDurationDays = Math.max(1, Math.round(diffMs / 86_400_000));
      }
    }

    const awaitingReasonOnly = Boolean(req.startDate && req.endDate && !req.reason);
    const reasonValue = isSelectingFromArboxReasons
      ? selectedReasonText
      : parsed.reason ??
        (awaitingReasonOnly && clean.length >= 2 && clean.length <= 200 ? clean : req.reason);

    req = updateDraft({
      requestCode: req.requestCode,
      customerName: req.customerName || detectedName,
      startDate: nextStartDate,
      endDate: nextEndDate,
      durationDays: nextDurationDays,
      reason: reasonValue,
      holdReasonId: selectedReasonId,
      candidates: isSelectingFromArboxReasons || awaitingReasonOnly ? null : undefined,
      actorType: 'customer',
      actorId: e164,
      auditAction: isSelectingFromArboxReasons ? 'hold_reason_selected' : 'details_updated',
      auditDetails: isSelectingFromArboxReasons
        ? `hold_reason_id=${selectedReasonId ?? '-'}`
        : `start=${nextStartDate ?? '-'} end=${nextEndDate ?? '-'}`,
    });
  }

  // Ask ONE missing detail at a time
  if (!req.startDate) {
    return {
      intent: 'freeze_workflow',
      requestCode: req.requestCode,
      reply: `בכיף, אפתח עבורך בקשת הקפאת מנוי לאישור הצוות (${req.requestCode}). מאיזה תאריך תרצה להתחיל את ההקפאה?`,
    };
  }

  if (!req.endDate) {
    return {
      intent: 'freeze_workflow',
      requestCode: req.requestCode,
      reply: `רשמתי התחלה ב-${formatDateDisplay(req.startDate)}. עד איזה תאריך (או לכמה זמן — שבוע, שבועיים, חודש) תרצה להקפיא?`,
    };
  }

  const capsForReason = getArboxApiCapabilities();
  const needsHoldReasonFromArbox =
    capsForReason.holdReasonsRead && !isValidHoldReasonId(req.holdReasonId) && req.draftStage !== 'awaiting_reason';

  if (!req.reason || needsHoldReasonFromArbox) {
    // Offer verified Arbox hold reasons ONLY when explicitly configured (never cancel reasons!)
    let holdReasons: ArboxHoldReasonRecord[] = [];
    if (capsForReason.holdReasonsRead) {
      const reasonsRes = await arboxService.getHoldReasons();
      if (reasonsRes.ok && reasonsRes.data && reasonsRes.data.length > 0) {
        holdReasons = reasonsRes.data;
      }
    }
    if (holdReasons.length > 0) {
      const candidates: FreezeCandidateOption[] = holdReasons.map((r, i) => ({
        index: i + 1,
        kind: 'reason',
        id: r.id,
        label: r.label,
      }));
      updateDraft({
        requestCode: req.requestCode,
        draftStage: 'awaiting_reason',
        candidates,
      });
      return {
        intent: 'freeze_workflow',
        requestCode: req.requestCode,
        reply: [
          req.reason
            ? `מעולה (${formatDateDisplay(req.startDate)} עד ${formatDateDisplay(req.endDate)}). כדי לשייך את הסיבה ב-Arbox, בחר מספר מתוך הרשימה:`
            : `מעולה (${formatDateDisplay(req.startDate)} עד ${formatDateDisplay(req.endDate)}). מה הסיבה להקפאה? בחר מספר מתוך הרשימה:`,
          ...candidates.map((c) => `${c.index}. ${c.label}`),
        ].join('\n'),
      };
    }

    if (!req.reason) {
      updateDraft({ requestCode: req.requestCode, draftStage: 'awaiting_reason' });
      return {
        intent: 'freeze_workflow',
        requestCode: req.requestCode,
        reply: `מעולה (${formatDateDisplay(req.startDate)} עד ${formatDateDisplay(req.endDate)}). מה הסיבה להקפאה? (אפשר גם לכתוב "אישי" או "ללא סיבה").`,
      };
    }
  }

  // All fields collected -> show short summary and wait for explicit customer confirmation before alerting managers
  const awaitingConfirm = updateDraft({
    requestCode: req.requestCode,
    draftStage: 'awaiting_confirmation',
    candidates: null,
  });

  return {
    intent: 'freeze_workflow',
    requestCode: awaitingConfirm.requestCode,
    reply: formatConfirmationSummary(awaitingConfirm),
  };
}
