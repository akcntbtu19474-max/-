import crypto from 'node:crypto';
import { db } from './db.ts';
import { eventBus } from './eventBus.ts';
import { formatInternationalPhoneE164, normalizePhoneNumber } from './phone.ts';
import type {
  AdminCommandLogRecord,
  ContactProfileRecord,
  ConversationSummaryRecord,
  ManagerAlertQueueRecord,
  ManagerAlertQueueStatus,
  ManagerAlertSeverity,
  ManagerAlertType,
} from '../shared/types.ts';

// Strictly additive, idempotent migrations — NEVER drops, resets, or alters existing tables.
db.exec(`
  CREATE TABLE IF NOT EXISTS contact_profiles (
    normalized_phone TEXT PRIMARY KEY,
    display_name TEXT,
    first_conversation_id TEXT,
    first_message_text TEXT,
    first_contact_at TEXT NOT NULL,
    last_contact_at TEXT NOT NULL,
    new_customer_alert_sent INTEGER NOT NULL DEFAULT 0,
    last_summary_at TEXT,
    last_summary_inbound_count INTEGER NOT NULL DEFAULT 0,
    last_summary_text TEXT,
    last_pricing_inquiry_at TEXT,
    last_returning_alert_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS manager_alert_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_key TEXT NOT NULL UNIQUE,
    alert_type TEXT NOT NULL CHECK (alert_type IN (
      'new_customer',
      'returning_customer',
      'conversation_summary',
      'handoff_context',
      'system_fault',
      'system_recovery',
      'daily_report'
    )),
    severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
    target_phone TEXT NOT NULL,
    conversation_id TEXT,
    customer_phone TEXT,
    customer_name TEXT,
    title TEXT NOT NULL,
    message_text TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'expired')),
    wa_message_id TEXT,
    error_message TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    next_retry_at TEXT,
    expires_at TEXT,
    acknowledged_at TEXT,
    sent_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_manager_alert_queue_status_retry
    ON manager_alert_queue(status, next_retry_at, created_at);
  CREATE INDEX IF NOT EXISTS idx_manager_alert_queue_created
    ON manager_alert_queue(created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_manager_alert_queue_type
    ON manager_alert_queue(alert_type, created_at DESC);

  CREATE TABLE IF NOT EXISTS alert_cooldowns (
    alert_key TEXT PRIMARY KEY,
    severity TEXT NOT NULL DEFAULT 'warning',
    active INTEGER NOT NULL DEFAULT 0,
    occurrences INTEGER NOT NULL DEFAULT 0,
    first_triggered_at TEXT,
    last_alert_sent_at TEXT,
    last_resolved_at TEXT,
    last_detail TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS conversation_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    customer_name TEXT,
    inbound_count INTEGER NOT NULL DEFAULT 0,
    topic TEXT NOT NULL DEFAULT '',
    goal TEXT NOT NULL DEFAULT '',
    interest_level TEXT NOT NULL DEFAULT 'לא ברור',
    summary_text TEXT NOT NULL,
    used_gemini INTEGER NOT NULL DEFAULT 0,
    alert_event_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_conv_summaries_conv
    ON conversation_summaries(conversation_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS admin_command_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_phone TEXT NOT NULL,
    command TEXT NOT NULL,
    raw_args TEXT NOT NULL DEFAULT '',
    requires_confirm INTEGER NOT NULL DEFAULT 0,
    confirmed INTEGER NOT NULL DEFAULT 0,
    ok INTEGER NOT NULL DEFAULT 1,
    result_summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_admin_cmd_logs_created
    ON admin_command_logs(created_at DESC, id DESC);
`);

/**
 * Safe one-time/idempotent seed: mark all pre-existing conversations and CRM customers
 * in contact_profiles with new_customer_alert_sent = 1 so existing studio contacts
 * are NEVER falsely flagged as brand-new customers after upgrading or restarting.
 */
function seedExistingContactsSafely(): void {
  const now = new Date().toISOString();
  const convRows = db
    .prepare(
      'SELECT id, phone, contact_name, created_at, last_message_at FROM conversations'
    )
    .all() as Array<{
    id: string;
    phone: string;
    contact_name: string | null;
    created_at: string;
    last_message_at: string | null;
  }>;

  const insertSeed = db.prepare(`
    INSERT OR IGNORE INTO contact_profiles (
      normalized_phone, display_name, first_conversation_id, first_message_text,
      first_contact_at, last_contact_at, new_customer_alert_sent,
      last_summary_at, last_summary_inbound_count, last_summary_text,
      last_pricing_inquiry_at, last_returning_alert_at, updated_at
    ) VALUES (?, ?, ?, NULL, ?, ?, 1, NULL, 0, NULL, NULL, NULL, ?)
  `);

  const tx = db.transaction(() => {
    for (const row of convRows) {
      const norm = normalizePhoneNumber(row.phone) ?? row.phone.trim();
      if (!norm) continue;
      insertSeed.run(
        norm,
        row.contact_name?.trim() || null,
        row.id,
        row.created_at || now,
        row.last_message_at || row.created_at || now,
        now
      );
    }

    const hasCustomersTable = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'customers'")
      .get();
    if (hasCustomersTable) {
      const custRows = db
        .prepare('SELECT phone, full_name, conversation_id, created_at, updated_at FROM customers')
        .all() as Array<{
        phone: string;
        full_name: string | null;
        conversation_id: string | null;
        created_at: string;
        updated_at: string;
      }>;
      for (const c of custRows) {
        const norm = normalizePhoneNumber(c.phone) ?? c.phone.trim();
        if (!norm) continue;
        insertSeed.run(
          norm,
          c.full_name?.trim() || null,
          c.conversation_id || null,
          c.created_at || now,
          c.updated_at || c.created_at || now,
          now
        );
      }
    }
  });
  tx();
}

seedExistingContactsSafely();

// --- Contact Profiles ---

interface RawContactProfileRow {
  normalized_phone: string;
  display_name: string | null;
  first_conversation_id: string | null;
  first_message_text: string | null;
  first_contact_at: string;
  last_contact_at: string;
  new_customer_alert_sent: number;
  last_summary_at: string | null;
  last_summary_inbound_count: number;
  last_summary_text: string | null;
  last_pricing_inquiry_at: string | null;
  last_returning_alert_at: string | null;
  updated_at: string;
}

function mapContactProfile(row: RawContactProfileRow): ContactProfileRecord {
  return {
    normalizedPhone: row.normalized_phone,
    displayName: row.display_name,
    firstConversationId: row.first_conversation_id,
    firstMessageText: row.first_message_text,
    firstContactAt: row.first_contact_at,
    lastContactAt: row.last_contact_at,
    newCustomerAlertSent: row.new_customer_alert_sent === 1,
    lastSummaryAt: row.last_summary_at,
    lastSummaryInboundCount: row.last_summary_inbound_count,
    lastSummaryText: row.last_summary_text,
    lastPricingInquiryAt: row.last_pricing_inquiry_at,
    lastReturningAlertAt: row.last_returning_alert_at,
    updatedAt: row.updated_at,
  };
}

export function getContactProfile(phoneOrRaw: string): ContactProfileRecord | null {
  const norm = normalizePhoneNumber(phoneOrRaw) ?? phoneOrRaw.trim();
  if (!norm) return null;
  const row = db
    .prepare('SELECT * FROM contact_profiles WHERE normalized_phone = ?')
    .get(norm) as RawContactProfileRow | undefined;
  return row ? mapContactProfile(row) : null;
}

export function hasCustomerInCrm(phoneOrRaw: string): boolean {
  const norm = normalizePhoneNumber(phoneOrRaw);
  const e164 = formatInternationalPhoneE164(phoneOrRaw);
  const hasTable = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'customers'")
    .get();
  if (!hasTable) return false;
  const row = db
    .prepare('SELECT 1 FROM customers WHERE phone = ? OR phone = ? OR phone = ? LIMIT 1')
    .get(phoneOrRaw.trim(), norm ?? '', e164 ?? '') as { 1?: number } | undefined;
  return Boolean(row);
}

export function countExistingInboundMessagesForPhone(phoneOrRaw: string): number {
  const norm = normalizePhoneNumber(phoneOrRaw) ?? phoneOrRaw.trim();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.phone = ? AND m.direction = 'inbound'`
    )
    .get(norm) as { cnt: number };
  return row.cnt;
}

export function countInboundMessagesInConversation(conversationId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM messages
       WHERE conversation_id = ? AND direction = 'inbound' AND sender_type = 'trainee'`
    )
    .get(conversationId) as { cnt: number };
  return row.cnt;
}

/**
 * Atomically registers a contact on first contact and classifies whether this is:
 * - isBrandNew: NEVER existed in contact_profiles, conversations, or customers before this exact message
 * - isReturningAfterGap: existed before, and last contact was >= gapHours ago
 */
export function registerContactTouch(params: {
  phone: string;
  displayName: string | null;
  conversationId: string;
  messageText: string;
  touchedAtIso: string;
  preExistingConversationBeforeUpsert: boolean;
  gapHoursForReturning?: number;
}): {
  profile: ContactProfileRecord;
  isBrandNew: boolean;
  isReturningAfterGap: boolean;
  previousLastContactAt: string | null;
} {
  const norm = normalizePhoneNumber(params.phone) ?? params.phone.trim();
  const now = new Date().toISOString();
  const touchedAt = params.touchedAtIso || now;
  const gapMs = (params.gapHoursForReturning ?? 24 * 3) * 60 * 60 * 1000;

  const cleanName =
    params.displayName &&
    params.displayName.trim() &&
    (normalizePhoneNumber(params.displayName) !== norm)
      ? params.displayName.trim().slice(0, 120)
      : null;

  const tx = db.transaction(() => {
    const existing = getContactProfile(norm);
    const inCrm = hasCustomerInCrm(norm);

    if (!existing) {
      const priorInbound = countExistingInboundMessagesForPhone(norm);
      const actuallyNew =
        !params.preExistingConversationBeforeUpsert && !inCrm && priorInbound <= 1;

      db.prepare(`
        INSERT INTO contact_profiles (
          normalized_phone, display_name, first_conversation_id, first_message_text,
          first_contact_at, last_contact_at, new_customer_alert_sent,
          last_summary_at, last_summary_inbound_count, last_summary_text,
          last_pricing_inquiry_at, last_returning_alert_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL, NULL, NULL, ?)
      `).run(
        norm,
        cleanName,
        params.conversationId,
        params.messageText.slice(0, 500),
        touchedAt,
        touchedAt,
        actuallyNew ? 0 : 1,
        now
      );
      const created = getContactProfile(norm)!;
      return {
        profile: created,
        isBrandNew: actuallyNew,
        isReturningAfterGap: false,
        previousLastContactAt: null,
      };
    }

    const prevLast = existing.lastContactAt;
    const prevMs = Date.parse(prevLast);
    const currMs = Date.parse(touchedAt);
    const isReturningAfterGap =
      Number.isFinite(prevMs) &&
      Number.isFinite(currMs) &&
      currMs - prevMs >= gapMs;

    const nextName = cleanName || existing.displayName;
    db.prepare(`
      UPDATE contact_profiles
      SET display_name = ?,
          last_contact_at = ?,
          updated_at = ?
      WHERE normalized_phone = ?
    `).run(nextName, touchedAt, now, norm);

    return {
      profile: getContactProfile(norm)!,
      isBrandNew: false,
      isReturningAfterGap,
      previousLastContactAt: prevLast,
    };
  });

  return tx();
}

export function markNewCustomerAlertFlag(phoneOrRaw: string): void {
  const norm = normalizePhoneNumber(phoneOrRaw) ?? phoneOrRaw.trim();
  if (!norm) return;
  db.prepare(
    'UPDATE contact_profiles SET new_customer_alert_sent = 1, updated_at = ? WHERE normalized_phone = ?'
  ).run(new Date().toISOString(), norm);
}

export function markContactPricingInquiry(phoneOrRaw: string, atIso = new Date().toISOString()): void {
  const norm = normalizePhoneNumber(phoneOrRaw) ?? phoneOrRaw.trim();
  if (!norm) return;
  db.prepare(
    'UPDATE contact_profiles SET last_pricing_inquiry_at = ?, updated_at = ? WHERE normalized_phone = ?'
  ).run(atIso, new Date().toISOString(), norm);
}

export function markContactReturningAlertSent(phoneOrRaw: string, atIso = new Date().toISOString()): void {
  const norm = normalizePhoneNumber(phoneOrRaw) ?? phoneOrRaw.trim();
  if (!norm) return;
  db.prepare(
    'UPDATE contact_profiles SET last_returning_alert_at = ?, updated_at = ? WHERE normalized_phone = ?'
  ).run(atIso, new Date().toISOString(), norm);
}

export function markContactSummarySent(
  phoneOrRaw: string,
  inboundCount: number,
  summaryText: string,
  atIso = new Date().toISOString()
): void {
  const norm = normalizePhoneNumber(phoneOrRaw) ?? phoneOrRaw.trim();
  if (!norm) return;
  db.prepare(`
    UPDATE contact_profiles
    SET last_summary_at = ?,
        last_summary_inbound_count = ?,
        last_summary_text = ?,
        updated_at = ?
    WHERE normalized_phone = ?
  `).run(atIso, inboundCount, summaryText.slice(0, 2000), new Date().toISOString(), norm);
}

// --- Persistent Manager Alert Queue ---

interface RawManagerAlertRow {
  id: number;
  event_key: string;
  alert_type: ManagerAlertType;
  severity: ManagerAlertSeverity;
  target_phone: string;
  conversation_id: string | null;
  customer_phone: string | null;
  customer_name: string | null;
  title: string;
  message_text: string;
  status: ManagerAlertQueueStatus;
  wa_message_id: string | null;
  error_message: string | null;
  attempts: number;
  max_attempts: number;
  next_retry_at: string | null;
  expires_at: string | null;
  acknowledged_at: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapManagerAlertRow(row: RawManagerAlertRow): ManagerAlertQueueRecord {
  return {
    id: row.id,
    eventKey: row.event_key,
    alertType: row.alert_type,
    severity: row.severity,
    targetPhone: row.target_phone,
    conversationId: row.conversation_id,
    customerPhone: row.customer_phone,
    customerName: row.customer_name,
    title: row.title,
    messageText: row.message_text,
    status: row.status,
    waMessageId: row.wa_message_id,
    errorMessage: row.error_message,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    nextRetryAt: row.next_retry_at,
    expiresAt: row.expires_at,
    acknowledgedAt: row.acknowledged_at,
    sentAt: row.sent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function publishManagerAlerts(): void {
  eventBus.publish({
    type: 'manager_alerts_updated',
    payload: listManagerAlertQueue({ limit: 100 }),
  });
}

function normalizeEventKeySafely(rawKey: string, maxLen = 180): string {
  if (rawKey.length <= maxLen) return rawKey;
  const phoneSuffixMatch = rawKey.match(/:\+\d{8,15}$/);
  const suffix = phoneSuffixMatch ? phoneSuffixMatch[0] : '';
  const base = suffix ? rawKey.slice(0, rawKey.length - suffix.length) : rawKey;
  const hash = crypto.createHash('sha256').update(base).digest('hex').slice(0, 12);
  const keepBase = Math.max(16, maxLen - suffix.length - hash.length - 1);
  return `${base.slice(0, keepBase)}#${hash}${suffix}`;
}

export function enqueueManagerAlert(params: {
  eventKey: string;
  alertType: ManagerAlertType;
  severity: ManagerAlertSeverity;
  targetPhone: string;
  conversationId?: string | null;
  customerPhone?: string | null;
  customerName?: string | null;
  title: string;
  messageText: string;
  metadata?: Record<string, unknown>;
  maxAttempts?: number;
  expiresInMs?: number | null;
}): { record: ManagerAlertQueueRecord; created: boolean } {
  const now = new Date().toISOString();
  const expiresAt =
    params.expiresInMs && params.expiresInMs > 0
      ? new Date(Date.now() + params.expiresInMs).toISOString()
      : null;

  const targetE164 = formatInternationalPhoneE164(params.targetPhone) ?? params.targetPhone.trim();
  const safeEventKey = normalizeEventKeySafely(params.eventKey);

  const res = db
    .prepare(`
      INSERT OR IGNORE INTO manager_alert_queue (
        event_key, alert_type, severity, target_phone, conversation_id,
        customer_phone, customer_name, title, message_text, metadata_json,
        status, wa_message_id, error_message, attempts, max_attempts,
        next_retry_at, expires_at, acknowledged_at, sent_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, 0, ?, NULL, ?, NULL, NULL, ?, ?)
    `)
    .run(
      safeEventKey,
      params.alertType,
      params.severity,
      targetE164,
      params.conversationId ?? null,
      params.customerPhone ?? null,
      params.customerName ?? null,
      params.title.slice(0, 200),
      params.messageText.slice(0, 4000),
      JSON.stringify(params.metadata ?? {}),
      params.maxAttempts ?? 5,
      expiresAt,
      now,
      now
    );

  const row = db
    .prepare('SELECT * FROM manager_alert_queue WHERE event_key = ?')
    .get(safeEventKey) as RawManagerAlertRow;

  const created = res.changes > 0;
  if (created) publishManagerAlerts();
  return { record: mapManagerAlertRow(row), created };
}

export function getManagerAlertById(id: number): ManagerAlertQueueRecord | null {
  const row = db
    .prepare('SELECT * FROM manager_alert_queue WHERE id = ?')
    .get(id) as RawManagerAlertRow | undefined;
  return row ? mapManagerAlertRow(row) : null;
}

export function getManagerAlertByEventKey(eventKey: string): ManagerAlertQueueRecord | null {
  const row = db
    .prepare('SELECT * FROM manager_alert_queue WHERE event_key = ?')
    .get(eventKey) as RawManagerAlertRow | undefined;
  return row ? mapManagerAlertRow(row) : null;
}

export function listManagerAlertQueue(options?: {
  status?: ManagerAlertQueueStatus | 'all';
  alertType?: ManagerAlertType | 'all';
  limit?: number;
}): ManagerAlertQueueRecord[] {
  const clauses: string[] = [];
  const args: unknown[] = [];
  if (options?.status && options.status !== 'all') {
    clauses.push('status = ?');
    args.push(options.status);
  }
  if (options?.alertType && options.alertType !== 'all') {
    clauses.push('alert_type = ?');
    args.push(options.alertType);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 300);
  args.push(limit);

  const rows = db
    .prepare(`SELECT * FROM manager_alert_queue ${where} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(...args) as RawManagerAlertRow[];
  return rows.map(mapManagerAlertRow);
}

export function listDuePendingManagerAlerts(
  limit = 15,
  ignoreBackoff = false
): ManagerAlertQueueRecord[] {
  const nowIso = new Date().toISOString();
  // Expire stale pending alerts before selecting
  db.prepare(`
    UPDATE manager_alert_queue
    SET status = 'expired', updated_at = ?
    WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= ?
  `).run(nowIso, nowIso);

  const safeLimit = Math.min(Math.max(limit, 1), 50);
  // Prioritize critical > warning > info, then oldest first
  const priorityOrder = `CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END ASC, created_at ASC, id ASC`;

  const rows = ignoreBackoff
    ? (db
        .prepare(`
          SELECT * FROM manager_alert_queue
          WHERE status = 'pending'
            AND attempts < max_attempts
          ORDER BY ${priorityOrder}
          LIMIT ?
        `)
        .all(safeLimit) as RawManagerAlertRow[])
    : (db
        .prepare(`
          SELECT * FROM manager_alert_queue
          WHERE status = 'pending'
            AND attempts < max_attempts
            AND (next_retry_at IS NULL OR next_retry_at <= ?)
          ORDER BY ${priorityOrder}
          LIMIT ?
        `)
        .all(nowIso, safeLimit) as RawManagerAlertRow[]);
  return rows.map(mapManagerAlertRow);
}

export function markManagerAlertAttemptStart(id: number): ManagerAlertQueueRecord | null {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE manager_alert_queue
    SET attempts = attempts + 1,
        error_message = NULL,
        updated_at = ?
    WHERE id = ? AND status != 'sent'
  `).run(now, id);
  const row = getManagerAlertById(id);
  publishManagerAlerts();
  return row;
}

export function markManagerAlertSent(id: number, waMessageId: string): ManagerAlertQueueRecord | null {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE manager_alert_queue
    SET status = 'sent',
        wa_message_id = ?,
        error_message = NULL,
        next_retry_at = NULL,
        sent_at = ?,
        updated_at = ?
    WHERE id = ?
  `).run(waMessageId, now, now, id);
  const row = getManagerAlertById(id);
  publishManagerAlerts();
  return row;
}

export function scheduleManagerAlertRetry(
  id: number,
  nextRetryAt: string,
  errorMessage: string
): ManagerAlertQueueRecord | null {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE manager_alert_queue
    SET status = 'pending',
        next_retry_at = ?,
        error_message = ?,
        updated_at = ?
    WHERE id = ? AND status != 'sent'
  `).run(nextRetryAt, errorMessage.slice(0, 500), now, id);
  const row = getManagerAlertById(id);
  publishManagerAlerts();
  return row;
}

export function markManagerAlertFailed(id: number, errorMessage: string): ManagerAlertQueueRecord | null {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE manager_alert_queue
    SET status = 'failed',
        next_retry_at = NULL,
        error_message = ?,
        updated_at = ?
    WHERE id = ? AND status != 'sent'
  `).run(errorMessage.slice(0, 500), now, id);
  const row = getManagerAlertById(id);
  publishManagerAlerts();
  return row;
}

export function acknowledgeManagerAlert(id: number): ManagerAlertQueueRecord | null {
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE manager_alert_queue SET acknowledged_at = ?, updated_at = ? WHERE id = ?'
  ).run(now, now, id);
  const row = getManagerAlertById(id);
  publishManagerAlerts();
  return row;
}

export function resetManagerAlertForManualRetry(id: number): ManagerAlertQueueRecord | null {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE manager_alert_queue
    SET status = 'pending',
        max_attempts = CASE WHEN attempts >= max_attempts THEN attempts + 1 ELSE max_attempts END,
        next_retry_at = NULL,
        error_message = NULL,
        updated_at = ?
    WHERE id = ? AND status != 'sent'
  `).run(now, id);
  const row = getManagerAlertById(id);
  publishManagerAlerts();
  return row;
}

export function countManagerAlertQueueByStatus(): {
  pending: number;
  sent: number;
  failed: number;
  expired: number;
  unacknowledged: number;
} {
  const row = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
        COALESCE(SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END), 0) AS sent,
        COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
        COALESCE(SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END), 0) AS expired,
        COALESCE(SUM(CASE WHEN acknowledged_at IS NULL AND alert_type IN ('new_customer', 'handoff_context', 'system_fault', 'conversation_summary') THEN 1 ELSE 0 END), 0) AS unacknowledged
      FROM manager_alert_queue
    `)
    .get() as {
    pending: number;
    sent: number;
    failed: number;
    expired: number;
    unacknowledged: number;
  };
  return row;
}

// --- Persistent Alert Cooldowns & Active Fault Tracking ---

export interface AlertCooldownRow {
  alertKey: string;
  severity: ManagerAlertSeverity;
  active: boolean;
  occurrences: number;
  firstTriggeredAt: string | null;
  lastAlertSentAt: string | null;
  lastResolvedAt: string | null;
  lastDetail: string | null;
  updatedAt: string;
}

export function getAlertCooldown(alertKey: string): AlertCooldownRow | null {
  const row = db
    .prepare('SELECT * FROM alert_cooldowns WHERE alert_key = ?')
    .get(alertKey) as
    | {
        alert_key: string;
        severity: ManagerAlertSeverity;
        active: number;
        occurrences: number;
        first_triggered_at: string | null;
        last_alert_sent_at: string | null;
        last_resolved_at: string | null;
        last_detail: string | null;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    alertKey: row.alert_key,
    severity: row.severity,
    active: row.active === 1,
    occurrences: row.occurrences,
    firstTriggeredAt: row.first_triggered_at,
    lastAlertSentAt: row.last_alert_sent_at,
    lastResolvedAt: row.last_resolved_at,
    lastDetail: row.last_detail,
    updatedAt: row.updated_at,
  };
}

export function listActiveFaults(): AlertCooldownRow[] {
  const rows = db
    .prepare('SELECT * FROM alert_cooldowns WHERE active = 1 ORDER BY updated_at DESC')
    .all() as Array<{
    alert_key: string;
    severity: ManagerAlertSeverity;
    active: number;
    occurrences: number;
    first_triggered_at: string | null;
    last_alert_sent_at: string | null;
    last_resolved_at: string | null;
    last_detail: string | null;
    updated_at: string;
  }>;
  return rows.map((row) => ({
    alertKey: row.alert_key,
    severity: row.severity,
    active: true,
    occurrences: row.occurrences,
    firstTriggeredAt: row.first_triggered_at,
    lastAlertSentAt: row.last_alert_sent_at,
    lastResolvedAt: row.last_resolved_at,
    lastDetail: row.last_detail,
    updatedAt: row.updated_at,
  }));
}

export function upsertAlertCooldown(params: {
  alertKey: string;
  severity: ManagerAlertSeverity;
  active: boolean;
  lastAlertSentAt?: string | null;
  lastResolvedAt?: string | null;
  lastDetail?: string | null;
  incrementOccurrence?: boolean;
  resetOccurrences?: boolean;
}): AlertCooldownRow {
  const now = new Date().toISOString();
  const existing = getAlertCooldown(params.alertKey);
  const occurrences = params.resetOccurrences
    ? 0
    : params.incrementOccurrence
      ? (existing?.occurrences ?? 0) + 1
      : (existing?.occurrences ?? 0);

  const firstTriggeredAt = params.active
    ? existing?.active && existing.firstTriggeredAt
      ? existing.firstTriggeredAt
      : now
    : null;

  db.prepare(`
    INSERT INTO alert_cooldowns (
      alert_key, severity, active, occurrences, first_triggered_at,
      last_alert_sent_at, last_resolved_at, last_detail, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(alert_key) DO UPDATE SET
      severity = excluded.severity,
      active = excluded.active,
      occurrences = excluded.occurrences,
      first_triggered_at = excluded.first_triggered_at,
      last_alert_sent_at = excluded.last_alert_sent_at,
      last_resolved_at = excluded.last_resolved_at,
      last_detail = excluded.last_detail,
      updated_at = excluded.updated_at
  `).run(
    params.alertKey,
    params.severity,
    params.active ? 1 : 0,
    occurrences,
    firstTriggeredAt,
    params.lastAlertSentAt !== undefined
      ? params.lastAlertSentAt
      : (existing?.lastAlertSentAt ?? null),
    params.lastResolvedAt !== undefined
      ? params.lastResolvedAt
      : (existing?.lastResolvedAt ?? null),
    params.lastDetail !== undefined
      ? params.lastDetail?.slice(0, 400) ?? null
      : (existing?.lastDetail ?? null),
    now
  );

  return getAlertCooldown(params.alertKey)!;
}

// --- Conversation Summaries ---

export function saveConversationSummaryRecord(params: {
  conversationId: string;
  customerPhone: string;
  customerName: string | null;
  inboundCount: number;
  topic: string;
  goal: string;
  interestLevel: string;
  summaryText: string;
  usedGemini: boolean;
  alertEventKey: string;
}): ConversationSummaryRecord | null {
  const now = new Date().toISOString();
  const res = db
    .prepare(`
      INSERT OR IGNORE INTO conversation_summaries (
        conversation_id, customer_phone, customer_name, inbound_count,
        topic, goal, interest_level, summary_text, used_gemini, alert_event_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      params.conversationId,
      params.customerPhone,
      params.customerName,
      params.inboundCount,
      params.topic.slice(0, 200),
      params.goal.slice(0, 200),
      params.interestLevel.slice(0, 60),
      params.summaryText.slice(0, 4000),
      params.usedGemini ? 1 : 0,
      params.alertEventKey,
      now
    );

  if (res.changes === 0) return null;
  const row = db
    .prepare('SELECT * FROM conversation_summaries WHERE alert_event_key = ?')
    .get(params.alertEventKey) as {
    id: number;
    conversation_id: string;
    customer_phone: string;
    customer_name: string | null;
    inbound_count: number;
    topic: string;
    goal: string;
    interest_level: string;
    summary_text: string;
    used_gemini: number;
    alert_event_key: string;
    created_at: string;
  };
  return {
    id: row.id,
    conversationId: row.conversation_id,
    customerPhone: row.customer_phone,
    customerName: row.customer_name,
    inboundCount: row.inbound_count,
    topic: row.topic,
    goal: row.goal,
    interestLevel: row.interest_level,
    summaryText: row.summary_text,
    usedGemini: row.used_gemini === 1,
    alertEventKey: row.alert_event_key,
    createdAt: row.created_at,
  };
}

export function listConversationSummaries(limit = 40): ConversationSummaryRecord[] {
  const safeLimit = Math.min(Math.max(limit, 1), 150);
  const rows = db
    .prepare('SELECT * FROM conversation_summaries ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(safeLimit) as Array<{
    id: number;
    conversation_id: string;
    customer_phone: string;
    customer_name: string | null;
    inbound_count: number;
    topic: string;
    goal: string;
    interest_level: string;
    summary_text: string;
    used_gemini: number;
    alert_event_key: string;
    created_at: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    conversationId: row.conversation_id,
    customerPhone: row.customer_phone,
    customerName: row.customer_name,
    inboundCount: row.inbound_count,
    topic: row.topic,
    goal: row.goal,
    interestLevel: row.interest_level,
    summaryText: row.summary_text,
    usedGemini: row.used_gemini === 1,
    alertEventKey: row.alert_event_key,
    createdAt: row.created_at,
  }));
}

export function getLatestSummaryForConversation(
  conversationId: string
): ConversationSummaryRecord | null {
  const row = db
    .prepare(
      'SELECT * FROM conversation_summaries WHERE conversation_id = ? ORDER BY created_at DESC, id DESC LIMIT 1'
    )
    .get(conversationId) as
    | {
        id: number;
        conversation_id: string;
        customer_phone: string;
        customer_name: string | null;
        inbound_count: number;
        topic: string;
        goal: string;
        interest_level: string;
        summary_text: string;
        used_gemini: number;
        alert_event_key: string;
        created_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    customerPhone: row.customer_phone,
    customerName: row.customer_name,
    inboundCount: row.inbound_count,
    topic: row.topic,
    goal: row.goal,
    interestLevel: row.interest_level,
    summaryText: row.summary_text,
    usedGemini: row.used_gemini === 1,
    alertEventKey: row.alert_event_key,
    createdAt: row.created_at,
  };
}

// --- Admin Command Audit Logs ---

export function logAdminCommand(params: {
  senderPhone: string;
  command: string;
  rawArgs?: string;
  requiresConfirm: boolean;
  confirmed: boolean;
  ok: boolean;
  resultSummary: string;
}): AdminCommandLogRecord {
  const now = new Date().toISOString();
  const cleanArgs = (params.rawArgs ?? '')
    .replace(/(?:AIza|sk-)[A-Za-z0-9_-]{10,}/g, '[REDACTED]')
    .slice(0, 160);
  const res = db
    .prepare(`
      INSERT INTO admin_command_logs (
        sender_phone, command, raw_args, requires_confirm, confirmed, ok, result_summary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      params.senderPhone,
      params.command.slice(0, 60),
      cleanArgs,
      params.requiresConfirm ? 1 : 0,
      params.confirmed ? 1 : 0,
      params.ok ? 1 : 0,
      params.resultSummary.slice(0, 300),
      now
    );

  // Keep audit table bounded
  db.prepare(`
    DELETE FROM admin_command_logs
    WHERE id NOT IN (SELECT id FROM admin_command_logs ORDER BY id DESC LIMIT 500)
  `).run();

  return {
    id: Number(res.lastInsertRowid),
    senderPhone: params.senderPhone,
    command: params.command.slice(0, 60),
    rawArgs: cleanArgs,
    requiresConfirm: params.requiresConfirm,
    confirmed: params.confirmed,
    ok: params.ok,
    resultSummary: params.resultSummary.slice(0, 300),
    createdAt: now,
  };
}

export function listAdminCommandLogs(limit = 50): AdminCommandLogRecord[] {
  const safeLimit = Math.min(Math.max(limit, 1), 200);
  const rows = db
    .prepare('SELECT * FROM admin_command_logs ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(safeLimit) as Array<{
    id: number;
    sender_phone: string;
    command: string;
    raw_args: string;
    requires_confirm: number;
    confirmed: number;
    ok: number;
    result_summary: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    senderPhone: r.sender_phone,
    command: r.command,
    rawArgs: r.raw_args,
    requiresConfirm: r.requires_confirm === 1,
    confirmed: r.confirmed === 1,
    ok: r.ok === 1,
    resultSummary: r.result_summary,
    createdAt: r.created_at,
  }));
}

// --- Real-Data Daily Activity Stats (Asia/Jerusalem) ---

export interface IsraelDailyStats {
  dateStr: string;
  newContactsCount: number;
  newContactsList: Array<{ phone: string; displayName: string | null; firstContactAt: string }>;
  activeConversationsCount: number;
  inboundMessagesCount: number;
  outboundBotMessagesCount: number;
  outboundManualMessagesCount: number;
  handoffRequestsCount: number;
  manualTakeoverConversationsCount: number;
  errorsCount: number;
  disconnectsCount: number;
  pendingManagerAlertsCount: number;
  topTopics: Array<{ topic: string; count: number }>;
}

export function getIsraelDateString(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getIsraelHour(date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
  return Number(hourStr) % 24;
}

function getIsraelDayBoundsUtcIso(targetDateStr: string): { startIso: string; endIso: string } {
  // Compute exact UTC start/end for a calendar date in Asia/Jerusalem (DST-safe!)
  const probeUtc = new Date(`${targetDateStr}T12:00:00.000Z`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(probeUtc);
  const getP = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const localAsUtcMs = Date.UTC(
    getP('year'),
    getP('month') - 1,
    getP('day'),
    getP('hour') % 24,
    getP('minute'),
    getP('second')
  );
  const offsetMs = localAsUtcMs - probeUtc.getTime();
  const [y, m, d] = targetDateStr.split('-').map(Number);
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - offsetMs;
  const endMs = startMs + 24 * 60 * 60 * 1000;
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}

export function getIsraelDailyActivityStats(dateStr = getIsraelDateString()): IsraelDailyStats {
  const { startIso, endIso } = getIsraelDayBoundsUtcIso(dateStr);

  const newContactsRows = db
    .prepare(
      `SELECT normalized_phone, display_name, first_contact_at
       FROM contact_profiles
       WHERE first_contact_at >= ? AND first_contact_at < ?
       ORDER BY first_contact_at DESC`
    )
    .all(startIso, endIso) as Array<{
    normalized_phone: string;
    display_name: string | null;
    first_contact_at: string;
  }>;

  const activeConvsRow = db
    .prepare(
      `SELECT COUNT(DISTINCT conversation_id) AS cnt
       FROM messages
       WHERE created_at >= ? AND created_at < ?`
    )
    .get(startIso, endIso) as { cnt: number };

  const msgCounts = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'inbound' AND sender_type = 'trainee' THEN 1 ELSE 0 END), 0) AS inbound,
         COALESCE(SUM(CASE WHEN direction = 'outbound' AND sender_type = 'bot' THEN 1 ELSE 0 END), 0) AS bot_out,
         COALESCE(SUM(CASE WHEN direction = 'outbound' AND sender_type = 'trainer' THEN 1 ELSE 0 END), 0) AS manual_out
       FROM messages
       WHERE created_at >= ? AND created_at < ?`
    )
    .get(startIso, endIso) as { inbound: number; bot_out: number; manual_out: number };

  const handoffRow = db
    .prepare(
      `SELECT COUNT(DISTINCT COALESCE(conversation_id, request_key)) AS cnt
       FROM handoff_alerts
       WHERE kind = 'handoff' AND requested_at >= ? AND requested_at < ?`
    )
    .get(startIso, endIso) as { cnt: number };

  const manualNowRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM conversations WHERE manual_takeover = 1')
    .get() as { cnt: number };

  const errorsRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM activity_logs
       WHERE level = 'error' AND created_at >= ? AND created_at < ?`
    )
    .get(startIso, endIso) as { cnt: number };

  const disconnectsRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM activity_logs
       WHERE category = 'whatsapp' AND (title LIKE '%נסגר%' OR title LIKE '%ניתוק%' OR title LIKE '%שוחזר%')
         AND created_at >= ? AND created_at < ?`
    )
    .get(startIso, endIso) as { cnt: number };

  const pendingAlertsRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM manager_alert_queue WHERE status = 'pending'")
    .get() as { cnt: number };

  let topTopics: Array<{ topic: string; count: number }> = [];
  const hasMetricsTable = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bot_response_metrics'")
    .get();
  if (hasMetricsTable) {
    topTopics = db
      .prepare(
        `SELECT intent AS topic, COUNT(*) AS count
         FROM bot_response_metrics
         WHERE created_at >= ? AND created_at < ? AND intent != ''
         GROUP BY intent
         ORDER BY count DESC
         LIMIT 5`
      )
      .all(startIso, endIso) as Array<{ topic: string; count: number }>;
  }

  return {
    dateStr,
    newContactsCount: newContactsRows.length,
    newContactsList: newContactsRows.map((r) => ({
      phone: formatInternationalPhoneE164(r.normalized_phone) ?? r.normalized_phone,
      displayName: r.display_name,
      firstContactAt: r.first_contact_at,
    })),
    activeConversationsCount: activeConvsRow.cnt,
    inboundMessagesCount: msgCounts.inbound,
    outboundBotMessagesCount: msgCounts.bot_out,
    outboundManualMessagesCount: msgCounts.manual_out,
    handoffRequestsCount: handoffRow.cnt,
    manualTakeoverConversationsCount: manualNowRow.cnt,
    errorsCount: errorsRow.cnt,
    disconnectsCount: disconnectsRow.cnt,
    pendingManagerAlertsCount: pendingAlertsRow.cnt,
    topTopics,
  };
}
