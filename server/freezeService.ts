import { enqueueAlertForAllManagers } from './alertService.ts';
import { addDaysToYmd, formatIsraelDateYmd, getArboxApiCapabilities } from './arboxService.ts';
import { db, logActivity } from './db.ts';
import { formatInternationalPhoneE164, normalizePhoneNumber } from './phone.ts';
import type { ResolvedTurnContext } from './conversationState.ts';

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

export interface FreezeRequestRecord {
  id: number;
  requestCode: string;
  conversationId: string | null;
  customerPhone: string;
  customerName: string | null;
  arboxUserId: string | null;
  membershipLabel: string | null;
  startDate: string | null;
  endDate: string | null;
  durationDays: number | null;
  reason: string | null;
  arboxVerificationStatus: FreezeArboxVerificationStatus;
  status: FreezeRequestStatus;
  approvedByPhone: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  decisionNote: string | null;
  executionNote: string | null;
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

const FREEZE_STATUS_HE: Record<FreezeRequestStatus, string> = {
  collecting: 'באיסוף פרטים',
  pending_approval: 'ממתין לאישור מנהל',
  approved_pending_manual_action: 'אושר — ממתין לביצוע ידני ב-Arbox',
  approved: 'אושר',
  rejected: 'נדחה',
  executed_in_arbox: 'בוצע ב-Arbox',
  failed: 'נכשל בביצוע',
  cancelled: 'בוטל ע״י הלקוח',
  needs_review: 'דורש בדיקת מנהל',
};

export function formatFreezeStatusHebrew(status: FreezeRequestStatus): string {
  return FREEZE_STATUS_HE[status] ?? status;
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

interface RawFreezeRow {
  id: number;
  request_code: string;
  conversation_id: string | null;
  customer_phone: string;
  customer_name: string | null;
  arbox_user_id: string | null;
  membership_label: string | null;
  start_date: string | null;
  end_date: string | null;
  duration_days: number | null;
  reason: string | null;
  arbox_verification_status: FreezeArboxVerificationStatus;
  status: FreezeRequestStatus;
  approved_by_phone: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  decision_note: string | null;
  execution_note: string | null;
  created_at: string;
  updated_at: string;
}

function mapFreezeRow(row: RawFreezeRow): FreezeRequestRecord {
  return {
    id: row.id,
    requestCode: row.request_code,
    conversationId: row.conversation_id,
    customerPhone: row.customer_phone,
    customerName: row.customer_name,
    arboxUserId: row.arbox_user_id,
    membershipLabel: row.membership_label,
    startDate: row.start_date,
    endDate: row.end_date,
    durationDays: row.duration_days,
    reason: row.reason,
    arboxVerificationStatus: row.arbox_verification_status,
    status: row.status,
    approvedByPhone: row.approved_by_phone,
    approvedByName: row.approved_by_name,
    approvedAt: row.approved_at,
    decisionNote: row.decision_note,
    executionNote: row.execution_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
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
    params.details.slice(0, 500),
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

function generateNextFreezeCode(): string {
  const row = db
    .prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM membership_freeze_requests')
    .get() as { max_id: number };
  const nextNum = (row?.max_id ?? 0) + 1;
  return `FREEZE-${String(nextNum).padStart(4, '0')}`;
}

export function normalizeFreezeCode(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase();
  const match = trimmed.match(/^FREEZE-(\d{1,6})$/);
  if (match) {
    return `FREEZE-${match[1]!.padStart(4, '0')}`;
  }
  if (/^\d{1,6}$/.test(trimmed)) {
    return `FREEZE-${trimmed.padStart(4, '0')}`;
  }
  return null;
}

export function getFreezeRequestByCode(rawCode: string): FreezeRequestRecord | null {
  const code = normalizeFreezeCode(rawCode);
  if (!code) return null;
  const row = db
    .prepare('SELECT * FROM membership_freeze_requests WHERE request_code = ?')
    .get(code) as RawFreezeRow | undefined;
  return row ? mapFreezeRow(row) : null;
}

export function findOpenFreezeRequestForPhone(phoneRaw: string): FreezeRequestRecord | null {
  const e164 = formatInternationalPhoneE164(phoneRaw) ?? normalizePhoneNumber(phoneRaw);
  if (!e164) return null;
  const row = db
    .prepare(
      `SELECT * FROM membership_freeze_requests
       WHERE customer_phone = ?
         AND status IN ('collecting', 'pending_approval', 'approved_pending_manual_action')
       ORDER BY id DESC LIMIT 1`
    )
    .get(e164) as RawFreezeRow | undefined;
  return row ? mapFreezeRow(row) : null;
}

export function listFreezeRequests(options?: {
  status?: FreezeRequestStatus | 'open' | 'all';
  limit?: number;
}): FreezeRequestRecord[] {
  const limit = Math.min(Math.max(options?.limit ?? 20, 1), 100);
  if (options?.status === 'open') {
    const rows = db
      .prepare(
        `SELECT * FROM membership_freeze_requests
         WHERE status IN ('pending_approval', 'approved_pending_manual_action', 'needs_review')
         ORDER BY id DESC LIMIT ?`
      )
      .all(limit) as RawFreezeRow[];
    return rows.map(mapFreezeRow);
  }
  if (options?.status && options.status !== 'all') {
    const rows = db
      .prepare(
        `SELECT * FROM membership_freeze_requests
         WHERE status = ?
         ORDER BY id DESC LIMIT ?`
      )
      .all(options.status, limit) as RawFreezeRow[];
    return rows.map(mapFreezeRow);
  }
  const rows = db
    .prepare('SELECT * FROM membership_freeze_requests ORDER BY id DESC LIMIT ?')
    .all(limit) as RawFreezeRow[];
  return rows.map(mapFreezeRow);
}

// --- Natural Hebrew date & duration parsing for freeze collection ---

function formatDateDisplay(ymd: string | null): string {
  if (!ymd) return 'לא צוין';
  const [y, m, d] = ymd.split('-');
  if (!y || !m || !d) return ymd;
  return `${d}/${m}/${y}`;
}

function parseDmyToYmd(day: number, month: number, yearRaw: string | undefined, todayYmd: string): string | null {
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

  // Extract all explicit DD/MM(/YYYY) dates
  const dmyMatches = Array.from(
    clean.matchAll(/(?<!\d)(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?!\d)/g)
  );
  const parsedDates: string[] = [];
  for (const m of dmyMatches) {
    const ymd = parseDmyToYmd(Number(m[1]), Number(m[2]), m[3], todayYmd);
    if (ymd) parsedDates.push(ymd);
  }
  // Extract ISO YYYY-MM-DD dates if any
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

  // Extract duration (days / weeks / months)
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
    const diffMs = Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`);
    if (!Number.isNaN(diffMs) && diffMs >= 0) {
      durationDays = Math.max(1, Math.round(diffMs / 86_400_000));
    }
  }

  // Reason keywords (never swallow pure freeze trigger or date-only answers)
  if (/חו["״׳]?ל|טיסה|נופש|חופשה|נסיעה|מילואים|לימודים|מבחנים|עבודה|משפחתי|ניתוח|החלמה|פציעה|רפואי|מחלה|אישי(?:ת)?|אין\s+סיבה|מעבר\s+דירה/.test(clean)) {
    reason = clean.slice(0, 220);
  }

  return { startDate, endDate, durationDays, reason };
}

function createFreezeDraft(params: {
  conversationId: string;
  customerPhoneE164: string;
  customerName: string | null;
  details: ReturnType<typeof extractFreezeDetailsFromText>;
}): FreezeRequestRecord {
  const now = new Date().toISOString();
  const caps = getArboxApiCapabilities();
  const verificationStatus: FreezeArboxVerificationStatus =
    caps.customerLookupByPhone && caps.membershipRead
      ? 'manual_verification_required'
      : 'not_supported_by_api';

  const tx = db.transaction(() => {
    const code = generateNextFreezeCode();
    db.prepare(`
      INSERT INTO membership_freeze_requests (
        request_code, conversation_id, customer_phone, customer_name,
        arbox_user_id, membership_label, start_date, end_date, duration_days,
        reason, arbox_verification_status, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 'collecting', ?, ?)
    `).run(
      code,
      params.conversationId,
      params.customerPhoneE164,
      params.customerName?.trim() || null,
      params.details.startDate,
      params.details.endDate,
      params.details.durationDays,
      params.details.reason,
      verificationStatus,
      now,
      now
    );
    addAuditLog({
      requestCode: code,
      actorType: 'customer',
      actorId: params.customerPhoneE164,
      action: 'created_draft',
      details: `נפתחה בקשת הקפאה חדשה (${verificationStatus})`,
    });
    return getFreezeRequestByCode(code)!;
  });

  return tx();
}

function updateFreezeDraft(params: {
  requestCode: string;
  customerName?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  durationDays?: number | null;
  reason?: string | null;
  status?: FreezeRequestStatus;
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
        start_date = ?,
        end_date = ?,
        duration_days = ?,
        reason = ?,
        status = ?,
        updated_at = ?
    WHERE request_code = ?
  `).run(
    params.customerName !== undefined ? params.customerName : existing.customerName,
    params.startDate !== undefined ? params.startDate : existing.startDate,
    params.endDate !== undefined ? params.endDate : existing.endDate,
    params.durationDays !== undefined ? params.durationDays : existing.durationDays,
    params.reason !== undefined ? params.reason : existing.reason,
    params.status ?? existing.status,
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

function notifyManagersOfPendingFreeze(req: FreezeRequestRecord): void {
  const msg = [
    `🧊 בקשת הקפאת מנוי חדשה — ${req.requestCode}`,
    `• לקוח: ${req.customerName || 'לא צוין'} (${req.customerPhone})`,
    `• תאריך התחלה: ${formatDateDisplay(req.startDate)}`,
    `• תאריך סיום: ${formatDateDisplay(req.endDate)}${req.durationDays ? ` (${req.durationDays} ימים)` : ''}`,
    `• סיבה: ${req.reason || 'לא צוינה'}`,
    `• בדיקת מנוי ב-Arbox: לא זמינה דרך ה-API הנוכחי (נדרש אימות ידני ב-Arbox)`,
    '',
    'פעולות למנהל:',
    `• פרטים: !הקפאה פרטים ${req.requestCode}`,
    `• אישור: !אשר הקפאה ${req.requestCode}`,
    `• דחייה: !דחה הקפאה ${req.requestCode}`,
  ].join('\n');

  enqueueAlertForAllManagers({
    eventKeyBase: `freeze_pending:${req.requestCode}`,
    alertType: 'handoff_context',
    severity: 'warning',
    conversationId: req.conversationId,
    customerPhone: req.customerPhone,
    customerName: req.customerName,
    title: `בקשת הקפאה ממתינה לאישור (${req.requestCode})`,
    messageText: msg,
    metadata: { requestCode: req.requestCode, freezeStatus: req.status },
  });
}

export function formatFreezeDetailsForManager(requestCode: string): string | null {
  const req = getFreezeRequestByCode(requestCode);
  if (!req) return null;
  const audit = listFreezeAuditLogs(req.requestCode);
  const caps = getArboxApiCapabilities();
  const lines = [
    `🧊 פרטי בקשת הקפאה — ${req.requestCode}`,
    `• סטטוס: ${formatFreezeStatusHebrew(req.status)}`,
    `• לקוח: ${req.customerName || 'לא צוין'} (${req.customerPhone})`,
    `• תאריך התחלה: ${formatDateDisplay(req.startDate)}`,
    `• תאריך סיום: ${formatDateDisplay(req.endDate)}${req.durationDays ? ` (${req.durationDays} ימים)` : ''}`,
    `• סיבה: ${req.reason || 'לא צוינה'}`,
    `• יכולת ביצוע ב-Arbox API: ${caps.membershipFreezeExecution ? 'נתמך' : 'לא נתמך בגרסה זו — נדרש ביצוע ידני ב-Arbox'}`,
  ];
  if (req.approvedByPhone) {
    lines.push(
      `• החלטת מנהל: ${req.approvedByPhone}${req.approvedAt ? ` (${req.approvedAt.slice(0, 16).replace('T', ' ')})` : ''}`
    );
  }
  if (req.decisionNote) lines.push(`• הערת מנהל: ${req.decisionNote}`);
  if (req.executionNote) lines.push(`• הערת ביצוע: ${req.executionNote}`);
  if (audit.length > 0) {
    lines.push('', 'היסטוריה:');
    for (const entry of audit.slice(-5)) {
      lines.push(`• [${entry.createdAt.slice(0, 16).replace('T', ' ')}] ${entry.action}: ${entry.details}`);
    }
  }
  return lines.join('\n');
}

export function formatFreezeListForManager(): string {
  const list = listFreezeRequests({ status: 'all', limit: 10 });
  if (list.length === 0) {
    return 'ℹ️ אין כרגע בקשות הקפאת מנוי במערכת.';
  }
  const lines = [
    '🧊 בקשות הקפאת מנוי (עד 10 אחרונות):',
    ...list.map(
      (r) =>
        `• ${r.requestCode} | ${formatFreezeStatusHebrew(r.status)} | ${r.customerName || r.customerPhone} (${formatDateDisplay(r.startDate)} → ${formatDateDisplay(r.endDate)})`
    ),
    '',
    'לצפייה בפרטים: !הקפאה פרטים FREEZE-XXXX',
    'לאישור: !אשר הקפאה FREEZE-XXXX | לדחייה: !דחה הקפאה FREEZE-XXXX',
  ];
  return lines.join('\n');
}

export interface ManagerFreezeDecisionResult {
  ok: boolean;
  request?: FreezeRequestRecord;
  managerReply: string;
  customerNotification?: { phoneE164: string; text: string } | null;
}

export function executeManagerFreezeDecision(params: {
  requestCode: string;
  decision: 'approve' | 'reject';
  managerPhoneE164: string;
  managerName?: string | null;
  note?: string | null;
}): ManagerFreezeDecisionResult {
  const req = getFreezeRequestByCode(params.requestCode);
  if (!req) {
    return {
      ok: false,
      managerReply: `⚠️ לא נמצאה בקשת הקפאה עם הקוד ${params.requestCode}.`,
    };
  }

  if (req.status !== 'pending_approval') {
    return {
      ok: false,
      request: req,
      managerReply: `⚠️ לא ניתן לעדכן את ${req.requestCode} כי הסטטוס הנוכחי הוא: ${formatFreezeStatusHebrew(req.status)}.`,
    };
  }

  const now = new Date().toISOString();
  const caps = getArboxApiCapabilities();

  if (params.decision === 'approve') {
    // Re-check honest Arbox capability before claiming execution!
    const nextStatus: FreezeRequestStatus = caps.membershipFreezeExecution
      ? 'approved'
      : 'approved_pending_manual_action';
    const executionNote = caps.membershipFreezeExecution
      ? 'מאושר להפעלה מול Arbox.'
      : 'ביצוע הקפאת מנוי דרך Arbox API אינו נתמך בגרסה זו — יש להקפיא ידנית בממשק Arbox.';

    db.prepare(`
      UPDATE membership_freeze_requests
      SET status = ?,
          approved_by_phone = ?,
          approved_by_name = ?,
          approved_at = ?,
          decision_note = ?,
          execution_note = ?,
          updated_at = ?
      WHERE request_code = ? AND status = 'pending_approval'
    `).run(
      nextStatus,
      params.managerPhoneE164,
      params.managerName ?? null,
      now,
      params.note?.slice(0, 300) ?? null,
      executionNote,
      now,
      req.requestCode
    );

    addAuditLog({
      requestCode: req.requestCode,
      actorType: 'manager',
      actorId: params.managerPhoneE164,
      action: 'approved',
      details: `${executionNote}${params.note ? ` | הערה: ${params.note}` : ''}`,
    });

    const updated = getFreezeRequestByCode(req.requestCode)!;

    // Notify both managers honestly that manual Arbox action is required
    enqueueAlertForAllManagers({
      eventKeyBase: `freeze_decision:${updated.requestCode}:approved`,
      alertType: 'handoff_context',
      severity: 'warning',
      conversationId: updated.conversationId,
      customerPhone: updated.customerPhone,
      customerName: updated.customerName,
      title: `בקשת הקפאה אושרה (${updated.requestCode}) — נדרש ביצוע ידני`,
      messageText: [
        `✅ הבקשה ${updated.requestCode} אושרה ע״י ${params.managerPhoneE164}.`,
        `• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})`,
        `• תאריכים: ${formatDateDisplay(updated.startDate)} → ${formatDateDisplay(updated.endDate)}`,
        `• שים לב: ${executionNote}`,
      ].join('\n'),
      metadata: { requestCode: updated.requestCode, freezeStatus: updated.status },
    });

    logActivity({
      category: 'bot_action',
      level: 'info',
      title: `בקשת הקפאה ${updated.requestCode} אושרה (${updated.status})`,
      details: `מנהל מאשר: ${params.managerPhoneE164} | לקוח: ${updated.customerPhone}`,
      conversationId: updated.conversationId,
    });

    return {
      ok: true,
      request: updated,
      managerReply: [
        `✅ הבקשה ${updated.requestCode} אושרה ונשמרה.`,
        `• סטטוס: ${formatFreezeStatusHebrew(updated.status)}`,
        `• שים לב: ${executionNote}`,
      ].join('\n'),
      customerNotification: {
        phoneE164: updated.customerPhone,
        text: `עדכון לגבי בקשת ההקפאה שלך (${updated.requestCode}) — היא אושרה על ידי הנהלת הסטודיו וכעת ממתינה לעדכון וביצוע סופי במערכת 😊 הצוות יעדכן אותך ברגע שההקפאה תופעל בפועל.`,
      },
    };
  }

  // Reject path
  db.prepare(`
    UPDATE membership_freeze_requests
    SET status = 'rejected',
        approved_by_phone = ?,
        approved_by_name = ?,
        approved_at = ?,
        decision_note = ?,
        execution_note = 'הבקשה נדחתה ע״י הנהלת הסטודיו.',
        updated_at = ?
    WHERE request_code = ? AND status = 'pending_approval'
  `).run(
    params.managerPhoneE164,
    params.managerName ?? null,
    now,
    params.note?.slice(0, 300) ?? null,
    now,
    req.requestCode
  );

  addAuditLog({
    requestCode: req.requestCode,
    actorType: 'manager',
    actorId: params.managerPhoneE164,
    action: 'rejected',
    details: params.note ? `נדחה: ${params.note}` : 'נדחה ע״י מנהל',
  });

  const updated = getFreezeRequestByCode(req.requestCode)!;

  enqueueAlertForAllManagers({
    eventKeyBase: `freeze_decision:${updated.requestCode}:rejected`,
    alertType: 'handoff_context',
    severity: 'info',
    conversationId: updated.conversationId,
    customerPhone: updated.customerPhone,
    customerName: updated.customerName,
    title: `בקשת הקפאה נדחתה (${updated.requestCode})`,
    messageText: [
      `❌ הבקשה ${updated.requestCode} נדחתה ע״י ${params.managerPhoneE164}.`,
      `• לקוח: ${updated.customerName || 'לא צוין'} (${updated.customerPhone})`,
      params.note ? `• סיבה: ${params.note}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    metadata: { requestCode: updated.requestCode, freezeStatus: updated.status },
  });

  return {
    ok: true,
    request: updated,
    managerReply: `❎ הבקשה ${updated.requestCode} סומנה כנדחתה ונרשמה בלוג הביקורת.`,
    customerNotification: {
      phoneE164: updated.customerPhone,
      text: `עדכון לגבי בקשת ההקפאה שלך (${updated.requestCode}) — נכון לעכשיו היא לא אושרה.${params.note ? ` סיבה: ${params.note}.` : ''} אם תרצה לבדוק אפשרויות אחרות מול הצוות, אפשר לכתוב לי "נציג".`,
    },
  };
}

/**
 * Handles multi-turn membership freeze collection — strictly ONE concise question at a time,
 * never fakes Arbox verification or execution, and prevents duplicate open requests.
 */
export function tryHandleFreezeConversationTurn(params: {
  conversationId: string;
  customerPhone: string;
  customerName: string | null;
  userText: string;
  resolved: ResolvedTurnContext;
  nowDate?: Date;
}): { reply: string; intent: 'freeze_workflow'; requestCode: string } | null {
  const { resolved } = params;
  const clean = params.userText.trim();
  if (!clean) return null;

  // Never hijack health/pain/red-flag messages, explicit human handoff, or prompt injections
  if (
    resolved.healthPainLevel !== 'none' ||
    resolved.explicitHandoffRequested ||
    resolved.isPromptInjectionSuspected
  ) {
    return null;
  }

  const e164 = formatInternationalPhoneE164(params.customerPhone) ?? normalizePhoneNumber(params.customerPhone);
  if (!e164) return null;

  const existingOpen = findOpenFreezeRequestForPhone(e164);
  const isNewFreezeAsk = resolved.existingServiceTopic === 'freeze';

  // If customer has a non-collecting open request and asks to freeze again -> do NOT duplicate!
  if (
    existingOpen &&
    (existingOpen.status === 'pending_approval' || existingOpen.status === 'approved_pending_manual_action') &&
    isNewFreezeAsk
  ) {
    const statusText =
      existingOpen.status === 'pending_approval'
        ? 'כבר פתוחה וממתינה לאישור מנהל'
        : 'כבר אושרה וממתינה לביצוע סופי במערכת';
    return {
      intent: 'freeze_workflow',
      requestCode: existingOpen.requestCode,
      reply: `כבר יש לך בקשת הקפאה פתוחה (${existingOpen.requestCode}) ש${statusText} 😊 לתאריכים ${formatDateDisplay(existingOpen.startDate)} עד ${formatDateDisplay(existingOpen.endDate)}. לא פתחתי בקשה כפולה — אם תרצה לעדכן או לדבר עם הצוות, כתוב לי "נציג".`,
    };
  }

  // Allow switching away cleanly if customer asks pricing/location/schedule while collecting
  if (
    existingOpen?.status === 'collecting' &&
    !isNewFreezeAsk &&
    (resolved.isPricingTopic || resolved.isLocationTopic || resolved.isStudioInfoTopic)
  ) {
    return null;
  }

  if (!existingOpen && !isNewFreezeAsk) {
    return null;
  }

  if (existingOpen && existingOpen.status !== 'collecting' && !isNewFreezeAsk) {
    return null;
  }

  // Cancel active draft cleanly
  if (
    existingOpen?.status === 'collecting' &&
    /^(?:בטל|ביטול|לבטל|עזוב|לא\s+צריך|לא\s+משנה|התחרטתי)[!.\s]*$/i.test(clean)
  ) {
    updateFreezeDraft({
      requestCode: existingOpen.requestCode,
      status: 'cancelled',
      actorType: 'customer',
      actorId: e164,
      auditAction: 'cancelled_by_customer',
      auditDetails: 'הלקוח ביטל את פתיחת בקשת ההקפאה.',
    });
    return {
      intent: 'freeze_workflow',
      requestCode: existingOpen.requestCode,
      reply: `אין בעיה, ביטלתי את בקשת ההקפאה (${existingOpen.requestCode}). המנוי נשאר ללא שינוי.`,
    };
  }

  const parsed = extractFreezeDetailsFromText(clean, params.nowDate ?? new Date());
  const detectedName = resolved.detectedName ?? params.customerName?.trim() ?? null;

  let req: FreezeRequestRecord;
  if (!existingOpen) {
    req = createFreezeDraft({
      conversationId: params.conversationId,
      customerPhoneE164: e164,
      customerName: detectedName,
      details: parsed,
    });
  } else {
    // If we already have startDate and are awaiting endDate, a single bare date answer fills endDate!
    const awaitingEndDateOnly = Boolean(existingOpen.startDate && !existingOpen.endDate);
    let nextStartDate = existingOpen.startDate;
    let nextEndDate = existingOpen.endDate;
    let nextDurationDays = parsed.durationDays ?? existingOpen.durationDays;

    if (awaitingEndDateOnly && parsed.startDate && !parsed.endDate) {
      nextEndDate = parsed.startDate;
    } else {
      nextStartDate = parsed.startDate ?? existingOpen.startDate;
      nextEndDate = parsed.endDate ?? existingOpen.endDate;
    }

    // If duration was given alongside existing startDate without endDate, compute endDate
    if (nextStartDate && !nextEndDate && nextDurationDays && nextDurationDays > 0) {
      const startMs = Date.parse(`${nextStartDate}T12:00:00Z`);
      if (Number.isFinite(startMs)) {
        nextEndDate = new Date(startMs + nextDurationDays * 86_400_000).toISOString().slice(0, 10);
      }
    }

    // If both dates are now known and endDate < startDate, swap or ask again safely
    if (nextStartDate && nextEndDate && nextEndDate < nextStartDate) {
      return {
        intent: 'freeze_workflow',
        requestCode: existingOpen.requestCode,
        reply: `תאריך הסיום (${formatDateDisplay(nextEndDate)}) מוקדם מתאריך ההתחלה (${formatDateDisplay(nextStartDate)}). עד איזה תאריך אחרי ${formatDateDisplay(nextStartDate)} תרצה להקפיא?`,
      };
    }

    if (nextStartDate && nextEndDate && !nextDurationDays) {
      const diffMs = Date.parse(`${nextEndDate}T12:00:00Z`) - Date.parse(`${nextStartDate}T12:00:00Z`);
      if (Number.isFinite(diffMs) && diffMs >= 0) {
        nextDurationDays = Math.max(1, Math.round(diffMs / 86_400_000));
      }
    }

    // If we already have start & end dates and are only waiting for the reason, accept short free-text answer!
    const awaitingReasonOnly = Boolean(existingOpen.startDate && existingOpen.endDate && !existingOpen.reason);
    const reasonValue =
      parsed.reason ??
      (awaitingReasonOnly && clean.length >= 2 && clean.length <= 200 ? clean : existingOpen.reason);

    req = updateFreezeDraft({
      requestCode: existingOpen.requestCode,
      customerName: existingOpen.customerName || detectedName,
      startDate: nextStartDate,
      endDate: nextEndDate,
      durationDays: nextDurationDays,
      reason: reasonValue,
      actorType: 'customer',
      actorId: e164,
      auditAction: 'details_updated',
      auditDetails: `start=${nextStartDate ?? '-'} end=${nextEndDate ?? '-'}`,
    });
  }

  // Ask ONE missing question at a time
  if (!req.startDate) {
    return {
      intent: 'freeze_workflow',
      requestCode: req.requestCode,
      reply: `בכיף, אפתח עבורך בקשת הקפאה לאישור מנהל (${req.requestCode}). מאיזה תאריך תרצה להתחיל את ההקפאה?`,
    };
  }

  if (!req.endDate) {
    return {
      intent: 'freeze_workflow',
      requestCode: req.requestCode,
      reply: `רשמתי התחלה ב-${formatDateDisplay(req.startDate)}. עד איזה תאריך (או לכמה זמן — שבוע, שבועיים, חודש) תרצה להקפיא?`,
    };
  }

  if (!req.reason) {
    return {
      intent: 'freeze_workflow',
      requestCode: req.requestCode,
      reply: `מעולה (${formatDateDisplay(req.startDate)} עד ${formatDateDisplay(req.endDate)}). מה הסיבה להקפאה? (אפשר גם לכתוב "אישי" או "ללא סיבה").`,
    };
  }

  // All details gathered -> submit for mandatory manager approval (NEVER claim already frozen!)
  const submitted = updateFreezeDraft({
    requestCode: req.requestCode,
    status: 'pending_approval',
    actorType: 'bot',
    actorId: 'system',
    auditAction: 'submitted_for_approval',
    auditDetails: `${req.startDate} → ${req.endDate} | סיבה: ${req.reason}`,
  });

  try {
    notifyManagersOfPendingFreeze(submitted);
  } catch {
    // Non-fatal; request remains durably saved as pending_approval
  }

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `נפתחה בקשת הקפאה ${submitted.requestCode} לאישור מנהל`,
    details: `${submitted.customerPhone} | ${submitted.startDate} → ${submitted.endDate}`,
    conversationId: params.conversationId,
  });

  return {
    intent: 'freeze_workflow',
    requestCode: submitted.requestCode,
    reply: [
      `תודה! פתחתי עבורך בקשת הקפאה שמספרה ${submitted.requestCode} והעברתי אותה לבדיקה ואישור של הנהלת הסטודיו.`,
      `• מתאריך: ${formatDateDisplay(submitted.startDate)}`,
      `• עד תאריך: ${formatDateDisplay(submitted.endDate)}${submitted.durationDays ? ` (${submitted.durationDays} ימים)` : ''}`,
      '',
      'חשוב לדעת: המנוי עדיין לא הוקפא בפועל — נעדכן אותך כאן מיד לאחר אישור המנהל וביצוע העדכון.',
    ].join('\n'),
  };
}
