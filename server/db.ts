import fs from 'node:fs';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { runtimeCache } from './cache.ts';
import {
  ARBOX_DEFAULT_BASE_URL,
  DB_PATH,
  DEFAULT_HANDOFF_ALERT_PHONE,
  DEFAULT_HANDOFF_ALERT_PHONES,
  PERMANENT_SYSTEM_ALERT_PHONES,
  decryptCredentialPayload,
  encryptCredentialPayload,
  ensureDataDirectory,
  getArboxEnvConfig,
} from './config.ts';
import { eventBus } from './eventBus.ts';
import {
  formatInternationalPhoneE164,
  normalizePhoneNumber,
  parsePhoneListE164,
} from './phone.ts';
import type {
  ActivityCategory,
  ActivityLevel,
  ActivityLogEntry,
  ArboxBookingRequestRecord,
  ArboxBookingStatus,
  ArboxConnectionStatus,
  ArboxErrorLogEntry,
  ArboxPaymentProductType,
  ArboxPaymentRecord,
  ArboxPaymentStatus,
  ArboxPaymentWaStatus,
  ArboxBookingSyncStatus,
  ArboxSessionRecord,
  ArboxSyncState,
  BlockedNumberEntry,
  BotSettings,
  ChatMessage,
  ConversationQuestionType,
  ConversationStateRecord,
  ConversationSummary,
  HandoffAlertKind,
  HandoffAlertRecord,
  HandoffAlertStatus,
  MessageDirection,
  MessageProcessingStatus,
  MessageSenderType,
  StudioClassItem,
} from '../shared/types.ts';

ensureDataDirectory();

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

try {
  fs.chmodSync(DB_PATH, 0o600);
} catch {
  // Ignore if filesystem does not support chmod
}

// Safe additive schema migrations (preserves all existing data)
db.exec(`
  CREATE TABLE IF NOT EXISTS bot_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    is_active INTEGER NOT NULL DEFAULT 0,
    bot_name TEXT NOT NULL DEFAULT '',
    personality TEXT NOT NULL DEFAULT '',
    system_instructions TEXT NOT NULL DEFAULT '',
    business_info TEXT NOT NULL DEFAULT '',
    pricing_info TEXT NOT NULL DEFAULT '',
    working_hours TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    phone TEXT NOT NULL,
    contact_name TEXT NOT NULL DEFAULT '',
    manual_takeover INTEGER NOT NULL DEFAULT 0,
    last_message_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    wa_message_id TEXT UNIQUE,
    conversation_id TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
    sender_type TEXT NOT NULL CHECK (sender_type IN ('trainee', 'bot', 'trainer')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
    ON messages(conversation_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL CHECK (category IN ('message', 'error', 'bot_action', 'whatsapp')),
    level TEXT NOT NULL CHECK (level IN ('info', 'warning', 'error')),
    title TEXT NOT NULL,
    details TEXT,
    conversation_id TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_activity_logs_created
    ON activity_logs(created_at DESC, id DESC);

  CREATE TABLE IF NOT EXISTS processed_wa_messages (
    wa_message_id TEXT PRIMARY KEY,
    processed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS blocked_numbers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    normalized_phone TEXT NOT NULL UNIQUE,
    raw_phone TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    added_by TEXT NOT NULL DEFAULT 'admin',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_blocked_numbers_phone
    ON blocked_numbers(normalized_phone);

  CREATE TABLE IF NOT EXISTS conversation_state (
    conversation_id TEXT PRIMARY KEY,
    normalized_phone TEXT NOT NULL,
    greeted INTEGER NOT NULL DEFAULT 0,
    current_topic TEXT NOT NULL DEFAULT 'general',
    active_day TEXT,
    offered_items_json TEXT NOT NULL DEFAULT '[]',
    last_bot_question TEXT,
    pending_handoff_item TEXT,
    awaiting_handoff_confirm INTEGER NOT NULL DEFAULT 0,
    last_bot_reply_at TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS admin_credentials (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    passcode_hash TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS wa_connection_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    manual_disconnect INTEGER NOT NULL DEFAULT 0,
    last_connected_at TEXT,
    last_disconnected_at TEXT,
    last_reconnected_at TEXT,
    last_disconnect_reason TEXT,
    last_disconnect_code INTEGER,
    last_inbound_message_at TEXT,
    disconnect_timestamps_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS handoff_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('handoff', 'test')),
    conversation_id TEXT,
    customer_phone TEXT,
    customer_name TEXT,
    customer_message TEXT NOT NULL,
    target_phone TEXT NOT NULL,
    message_text TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
    wa_message_id TEXT,
    error_message TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    requested_at TEXT NOT NULL,
    last_attempt_at TEXT,
    sent_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_handoff_alerts_created
    ON handoff_alerts(created_at DESC, id DESC);
`);

// Safe additive column migrations for conversation_state
for (const colDef of [
  'ALTER TABLE conversation_state ADD COLUMN last_question_type TEXT',
  "ALTER TABLE conversation_state ADD COLUMN context_json TEXT NOT NULL DEFAULT '{}'",
]) {
  try {
    db.exec(colDef);
  } catch {
    // Column already exists
  }
}

// Safe additive column migrations for bot_settings.handoff_alert_phone & handoff_alert_phones
for (const colDef of [
  "ALTER TABLE bot_settings ADD COLUMN handoff_alert_phone TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE bot_settings ADD COLUMN handoff_alert_phones TEXT NOT NULL DEFAULT ''",
]) {
  try {
    db.exec(colDef);
  } catch {
    // Column already exists
  }
}

// Safe additive column migration for handoff_alerts.resolved_at, next_retry_at, max_attempts
for (const colDef of [
  'ALTER TABLE handoff_alerts ADD COLUMN resolved_at TEXT',
  'ALTER TABLE handoff_alerts ADD COLUMN next_retry_at TEXT',
  'ALTER TABLE handoff_alerts ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 4',
]) {
  try {
    db.exec(colDef);
  } catch {
    // Column already exists
  }
}

// Safe additive column migrations for durable message processing lifecycle
for (const colDef of [
  'ALTER TABLE messages ADD COLUMN processing_status TEXT',
  'ALTER TABLE messages ADD COLUMN processing_error TEXT',
  'ALTER TABLE messages ADD COLUMN processing_attempts INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE messages ADD COLUMN processed_at TEXT',
  'ALTER TABLE messages ADD COLUMN status_updated_at TEXT',
]) {
  try {
    db.exec(colDef);
  } catch {
    // Column already exists
  }
}

for (const idxSql of [
  'CREATE INDEX IF NOT EXISTS idx_messages_processing_status ON messages(processing_status, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_conversations_phone ON conversations(phone)',
  'CREATE INDEX IF NOT EXISTS idx_conversations_last_message ON conversations(last_message_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_handoff_alerts_conv_status ON handoff_alerts(conversation_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_processed_wa_processed_at ON processed_wa_messages(processed_at)',
]) {
  try {
    db.exec(idxSql);
  } catch {
    // Index already exists
  }
}

const DEFAULT_HANDOFF_ALERT_E164 =
  formatInternationalPhoneE164(DEFAULT_HANDOFF_ALERT_PHONE) ?? '';
const DEFAULT_HANDOFF_ALERT_LIST = parsePhoneListE164(DEFAULT_HANDOFF_ALERT_PHONES);

const existingSettings = db
  .prepare('SELECT id, handoff_alert_phone, handoff_alert_phones FROM bot_settings WHERE id = 1')
  .get() as
  | { id: number; handoff_alert_phone?: string; handoff_alert_phones?: string }
  | undefined;

if (!existingSettings) {
  db.prepare(
    `INSERT INTO bot_settings (
      id, is_active, bot_name, personality, system_instructions,
      business_info, pricing_info, working_hours, handoff_alert_phone, handoff_alert_phones, updated_at
    ) VALUES (1, 0, '', '', '', '', '', '', ?, ?, ?)`
  ).run(
    DEFAULT_HANDOFF_ALERT_E164,
    DEFAULT_HANDOFF_ALERT_LIST.join(','),
    new Date().toISOString()
  );
} else {
  const currentPrimary = formatInternationalPhoneE164(existingSettings.handoff_alert_phone);
  const currentListRaw = existingSettings.handoff_alert_phones?.trim() ?? '';
  if (!currentPrimary && DEFAULT_HANDOFF_ALERT_E164) {
    db.prepare(
      'UPDATE bot_settings SET handoff_alert_phone = ?, updated_at = ? WHERE id = 1'
    ).run(DEFAULT_HANDOFF_ALERT_E164, new Date().toISOString());
  }
  if (!currentListRaw) {
    // Additive one-time seed preserving the existing manager number and adding all default managers
    const mergedList = parsePhoneListE164([
      existingSettings.handoff_alert_phone ?? '',
      ...DEFAULT_HANDOFF_ALERT_PHONES,
      ...PERMANENT_SYSTEM_ALERT_PHONES,
    ]);
    if (mergedList.length > 0) {
      db.prepare(
        'UPDATE bot_settings SET handoff_alert_phones = ?, updated_at = ? WHERE id = 1'
      ).run(mergedList.join(','), new Date().toISOString());
    }
  } else {
    // Additive safeguard: ensure permanent system alert recipients are always persisted in DB
    const existingList = parsePhoneListE164(currentListRaw);
    const mergedList = parsePhoneListE164([
      ...existingList,
      ...PERMANENT_SYSTEM_ALERT_PHONES,
    ]);
    if (mergedList.length > existingList.length) {
      db.prepare(
        'UPDATE bot_settings SET handoff_alert_phones = ?, updated_at = ? WHERE id = 1'
      ).run(mergedList.join(','), new Date().toISOString());
    }
  }
}

const existingWaMeta = db
  .prepare('SELECT id FROM wa_connection_meta WHERE id = 1')
  .get() as { id: number } | undefined;

if (!existingWaMeta) {
  db.prepare(
    `INSERT INTO wa_connection_meta (
      id, manual_disconnect, disconnect_timestamps_json, updated_at
    ) VALUES (1, 0, '[]', ?)`
  ).run(new Date().toISOString());
}

// --- Admin Credentials ---

export function getAdminPasscodeHash(): string | null {
  const row = db
    .prepare('SELECT passcode_hash FROM admin_credentials WHERE id = 1')
    .get() as { passcode_hash: string } | undefined;
  return row?.passcode_hash ?? null;
}

export function saveAdminPasscodeHash(passcodeHash: string): boolean {
  const existing = getAdminPasscodeHash();
  if (existing) {
    return false;
  }
  db.prepare(
    `INSERT INTO admin_credentials (id, passcode_hash, updated_at)
     VALUES (1, ?, ?)`
  ).run(passcodeHash, new Date().toISOString());
  return true;
}

// --- Bot Settings ---

interface RawSettingsRow {
  is_active: number;
  bot_name: string;
  personality: string;
  system_instructions: string;
  business_info: string;
  pricing_info: string;
  working_hours: string;
  handoff_alert_phone: string;
  handoff_alert_phones: string;
  updated_at: string;
}

const stmtGetBotSettings = db.prepare(
  `SELECT is_active, bot_name, personality, system_instructions,
          business_info, pricing_info, working_hours, handoff_alert_phone,
          handoff_alert_phones, updated_at
   FROM bot_settings WHERE id = 1`
);
const stmtHasProcessedWa = db.prepare(
  'SELECT 1 FROM processed_wa_messages WHERE wa_message_id = ?'
);
const stmtMarkProcessedWa = db.prepare(
  `INSERT OR IGNORE INTO processed_wa_messages (wa_message_id, processed_at)
   VALUES (?, ?)`
);
const stmtAllNormalizedBlocked = db.prepare(
  'SELECT normalized_phone FROM blocked_numbers'
);
const stmtConvTakeover = db.prepare(
  'SELECT manual_takeover FROM conversations WHERE id = ?'
);
const stmtGetConvState = db.prepare(
  `SELECT conversation_id, normalized_phone, greeted, current_topic, active_day,
          offered_items_json, last_bot_question, last_question_type, pending_handoff_item,
          awaiting_handoff_confirm, last_bot_reply_at, context_json, updated_at
   FROM conversation_state WHERE conversation_id = ?`
);
const stmtSaveConvState = db.prepare(
  `INSERT INTO conversation_state (
    conversation_id, normalized_phone, greeted, current_topic, active_day,
    offered_items_json, last_bot_question, last_question_type, pending_handoff_item,
    awaiting_handoff_confirm, last_bot_reply_at, context_json, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(conversation_id) DO UPDATE SET
    normalized_phone = excluded.normalized_phone,
    greeted = excluded.greeted,
    current_topic = excluded.current_topic,
    active_day = excluded.active_day,
    offered_items_json = excluded.offered_items_json,
    last_bot_question = excluded.last_bot_question,
    last_question_type = excluded.last_question_type,
    pending_handoff_item = excluded.pending_handoff_item,
    awaiting_handoff_confirm = excluded.awaiting_handoff_confirm,
    last_bot_reply_at = excluded.last_bot_reply_at,
    context_json = excluded.context_json,
    updated_at = excluded.updated_at`
);
const stmtRecentMsgs = db.prepare(
  `SELECT id, wa_message_id, conversation_id, direction, sender_type, content, created_at
   FROM messages
   WHERE conversation_id = ?
   ORDER BY created_at DESC, rowid DESC
   LIMIT ?`
);

function loadBotSettingsFromDb(): BotSettings {
  const row = stmtGetBotSettings.get() as RawSettingsRow;
  const rawList = parsePhoneListE164(
    row.handoff_alert_phones?.trim()
      ? row.handoff_alert_phones
      : row.handoff_alert_phone
  );
  const parsedList = parsePhoneListE164([
    ...rawList,
    ...PERMANENT_SYSTEM_ALERT_PHONES,
  ]);
  const primary =
    formatInternationalPhoneE164(row.handoff_alert_phone) ??
    parsedList[0] ??
    row.handoff_alert_phone ??
    '';

  return {
    isActive: row.is_active === 1,
    botName: row.bot_name,
    personality: row.personality,
    systemInstructions: row.system_instructions,
    businessInfo: row.business_info,
    pricingInfo: row.pricing_info,
    workingHours: row.working_hours,
    handoffAlertPhone: primary,
    handoffAlertPhones: parsedList.length > 0 ? parsedList : primary ? [primary] : [],
    updatedAt: row.updated_at,
  };
}

export function getBotSettings(): BotSettings {
  return runtimeCache.getBotSettings(loadBotSettingsFromDb);
}

export function getConfiguredHandoffAlertPhones(settings?: BotSettings): string[] {
  const s = settings ?? getBotSettings();
  const baseList =
    s.handoffAlertPhones && s.handoffAlertPhones.length > 0
      ? s.handoffAlertPhones
      : [s.handoffAlertPhone];
  return parsePhoneListE164([...baseList, ...PERMANENT_SYSTEM_ALERT_PHONES]);
}

export function updateBotSettings(
  input: Omit<BotSettings, 'updatedAt'>
): BotSettings {
  const updatedAt = new Date().toISOString();
  const normalizedList = Array.isArray(input.handoffAlertPhones)
    ? parsePhoneListE164(input.handoffAlertPhones)
    : parsePhoneListE164([
        input.handoffAlertPhone,
      ]);
  const normalizedAlertPhone = input.handoffAlertPhone.trim()
    ? (formatInternationalPhoneE164(input.handoffAlertPhone) ?? normalizedList[0] ?? '')
    : (normalizedList[0] ?? '');
  const rawFinal =
    normalizedList.length > 0
      ? normalizedList
      : normalizedAlertPhone
        ? [normalizedAlertPhone]
        : [];
  const finalList = parsePhoneListE164([...rawFinal, ...PERMANENT_SYSTEM_ALERT_PHONES]);
  const finalPrimary = normalizedAlertPhone || finalList[0] || '';
  db.prepare(
    `UPDATE bot_settings
     SET is_active = ?,
         bot_name = ?,
         personality = ?,
         system_instructions = ?,
         business_info = ?,
         pricing_info = ?,
         working_hours = ?,
         handoff_alert_phone = ?,
         handoff_alert_phones = ?,
         updated_at = ?
     WHERE id = 1`
  ).run(
    input.isActive ? 1 : 0,
    input.botName,
    input.personality,
    input.systemInstructions,
    input.businessInfo,
    input.pricingInfo,
    input.workingHours,
    finalPrimary,
    finalList.join(','),
    updatedAt
  );

  runtimeCache.invalidateBotSettings();
  const saved = loadBotSettingsFromDb();
  runtimeCache.setBotSettings(saved);
  eventBus.publish({ type: 'settings_updated', payload: saved });
  return saved;
}

// --- Deduplication ---

export function hasProcessedWaMessage(waMessageId: string): boolean {
  const row = stmtHasProcessedWa.get(waMessageId);
  return Boolean(row);
}

export function markWaMessageProcessed(waMessageId: string): boolean {
  const result = stmtMarkProcessedWa.run(waMessageId, new Date().toISOString());
  return result.changes > 0;
}

// --- Blocked Numbers (Human Handling List) ---

interface RawBlockedRow {
  id: number;
  normalized_phone: string;
  raw_phone: string;
  note: string;
  added_by: string;
  created_at: string;
}

function mapBlockedRow(row: RawBlockedRow): BlockedNumberEntry {
  return {
    id: row.id,
    normalizedPhone: row.normalized_phone,
    rawPhone: row.raw_phone,
    note: row.note,
    addedBy: row.added_by,
    createdAt: row.created_at,
  };
}

export function listBlockedNumbers(search?: string): BlockedNumberEntry[] {
  const trimmed = search?.trim();
  if (trimmed) {
    const normalizedSearch = normalizePhoneNumber(trimmed) ?? trimmed;
    const rows = db
      .prepare(
        `SELECT id, normalized_phone, raw_phone, note, added_by, created_at
         FROM blocked_numbers
         WHERE normalized_phone LIKE ? OR raw_phone LIKE ? OR note LIKE ?
         ORDER BY created_at DESC, id DESC`
      )
      .all(`%${normalizedSearch}%`, `%${trimmed}%`, `%${trimmed}%`) as RawBlockedRow[];
    return rows.map(mapBlockedRow);
  }

  const rows = db
    .prepare(
      `SELECT id, normalized_phone, raw_phone, note, added_by, created_at
       FROM blocked_numbers
       ORDER BY created_at DESC, id DESC`
    )
    .all() as RawBlockedRow[];
  return rows.map(mapBlockedRow);
}

function loadAllNormalizedBlockedPhones(): string[] {
  const rows = stmtAllNormalizedBlocked.all() as Array<{ normalized_phone: string }>;
  return rows.map((r) => r.normalized_phone);
}

export function isPhoneBlocked(phoneOrJid: string): boolean {
  return runtimeCache.isPhoneBlocked(phoneOrJid, loadAllNormalizedBlockedPhones);
}

export function addBlockedNumber(params: {
  rawPhone: string;
  note?: string;
  addedBy?: string;
}): { ok: true; entry: BlockedNumberEntry } | { ok: false; code: 'INVALID' | 'DUPLICATE'; error: string } {
  const normalized = normalizePhoneNumber(params.rawPhone);
  if (!normalized) {
    return {
      ok: false,
      code: 'INVALID',
      error: 'מספר הטלפון אינו תקין. יש להזין מספר ישראלי או בינלאומי תקני (לדוגמה: 050-1234567).',
    };
  }

  const existing = db
    .prepare('SELECT id FROM blocked_numbers WHERE normalized_phone = ?')
    .get(normalized);
  if (existing) {
    return {
      ok: false,
      code: 'DUPLICATE',
      error: `המספר ${normalized} כבר נמצא ברשימת הטיפול האנושי.`,
    };
  }

  const createdAt = new Date().toISOString();
  const note = (params.note ?? '').trim().slice(0, 300);
  const addedBy = (params.addedBy ?? 'admin').trim().slice(0, 80) || 'admin';

  const result = db
    .prepare(
      `INSERT INTO blocked_numbers (normalized_phone, raw_phone, note, added_by, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(normalized, params.rawPhone.trim().slice(0, 40), note, addedBy, createdAt);

  const row = db
    .prepare(
      `SELECT id, normalized_phone, raw_phone, note, added_by, created_at
       FROM blocked_numbers WHERE id = ?`
    )
    .get(Number(result.lastInsertRowid)) as RawBlockedRow;

  const entry = mapBlockedRow(row);
  runtimeCache.invalidateBlockedPhones();
  eventBus.publish({ type: 'blocked_numbers_updated', payload: listBlockedNumbers() });
  return { ok: true, entry };
}

export function updateBlockedNumberNote(id: number, note: string): BlockedNumberEntry | null {
  const trimmedNote = note.trim().slice(0, 300);
  const res = db
    .prepare('UPDATE blocked_numbers SET note = ? WHERE id = ?')
    .run(trimmedNote, id);
  if (res.changes === 0) return null;

  const row = db
    .prepare(
      `SELECT id, normalized_phone, raw_phone, note, added_by, created_at
       FROM blocked_numbers WHERE id = ?`
    )
    .get(id) as RawBlockedRow | undefined;

  if (!row) return null;
  const entry = mapBlockedRow(row);
  runtimeCache.invalidateBlockedPhones();
  eventBus.publish({ type: 'blocked_numbers_updated', payload: listBlockedNumbers() });
  return entry;
}

export function removeBlockedNumber(id: number): BlockedNumberEntry | null {
  const row = db
    .prepare(
      `SELECT id, normalized_phone, raw_phone, note, added_by, created_at
       FROM blocked_numbers WHERE id = ?`
    )
    .get(id) as RawBlockedRow | undefined;
  if (!row) return null;

  db.prepare('DELETE FROM blocked_numbers WHERE id = ?').run(id);
  runtimeCache.invalidateBlockedPhones();
  eventBus.publish({ type: 'blocked_numbers_updated', payload: listBlockedNumbers() });
  return mapBlockedRow(row);
}

// --- Conversations & Messages ---

export function upsertConversation(params: {
  id: string;
  phone: string;
  contactName: string;
  lastMessageAt?: string;
}): ConversationSummary {
  const now = params.lastMessageAt || new Date().toISOString();
  const normalizedPhone = normalizePhoneNumber(params.phone) ?? params.phone;
  const existing = db
    .prepare('SELECT id, contact_name FROM conversations WHERE id = ?')
    .get(params.id) as { id: string; contact_name: string } | undefined;

  if (!existing) {
    db.prepare(
      `INSERT INTO conversations (id, phone, contact_name, manual_takeover, last_message_at, created_at)
       VALUES (?, ?, ?, 0, ?, ?)`
    ).run(params.id, normalizedPhone, params.contactName, now, now);
    runtimeCache.setManualTakeover(params.id, false);
  } else {
    const resolvedName =
      params.contactName && params.contactName !== params.phone
        ? params.contactName
        : existing.contact_name;
    db.prepare(
      `UPDATE conversations
       SET phone = ?,
           contact_name = ?,
           last_message_at = ?
       WHERE id = ?`
    ).run(normalizedPhone, resolvedName, now, params.id);
    runtimeCache.invalidateConversationTakeover(params.id);
  }

  const summary = getConversationById(params.id)!;
  eventBus.publish({ type: 'conversation_updated', payload: summary });
  return summary;
}

export function isConversationManualTakeover(conversationId: string): boolean {
  return runtimeCache.getManualTakeover(conversationId, (id) => {
    const row = stmtConvTakeover.get(id) as { manual_takeover: number } | undefined;
    return row ? row.manual_takeover === 1 : false;
  });
}

export function setConversationManualTakeover(
  conversationId: string,
  manualTakeover: boolean
): ConversationSummary | null {
  const result = db
    .prepare('UPDATE conversations SET manual_takeover = ? WHERE id = ?')
    .run(manualTakeover ? 1 : 0, conversationId);

  if (result.changes === 0) {
    return null;
  }

  runtimeCache.setManualTakeover(conversationId, manualTakeover);
  if (!manualTakeover) {
    resolveHandoffAlertsForConversation(conversationId);
  }
  const summary = getConversationById(conversationId);
  if (summary) {
    eventBus.publish({ type: 'conversation_updated', payload: summary });
  }
  return summary;
}

export function getConversationById(id: string): ConversationSummary | null {
  const row = db
    .prepare(
      `SELECT
        c.id,
        c.phone,
        c.contact_name,
        c.manual_takeover,
        c.last_message_at,
        c.created_at,
        (SELECT content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_message_text,
        (SELECT direction FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_message_direction,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
      FROM conversations c
      WHERE c.id = ?`
    )
    .get(id) as
    | {
        id: string;
        phone: string;
        contact_name: string;
        manual_takeover: number;
        last_message_at: string | null;
        created_at: string;
        last_message_text: string | null;
        last_message_direction: MessageDirection | null;
        message_count: number;
      }
    | undefined;

  if (!row) {
    return null;
  }

  const activeAlert = getActiveHandoffAlertForConversation(row.id);
  const manualTakeover = row.manual_takeover === 1;

  return {
    id: row.id,
    phone: row.phone,
    contactName: row.contact_name || row.phone,
    manualTakeover,
    isBlocked: isPhoneBlocked(row.phone),
    waitingForHuman: manualTakeover && Boolean(activeAlert),
    handoffAlertStatus: manualTakeover ? (activeAlert?.status ?? null) : null,
    handoffAlertError: manualTakeover ? (activeAlert?.errorMessage ?? null) : null,
    lastMessageAt: row.last_message_at,
    lastMessageText: row.last_message_text,
    lastMessageDirection: row.last_message_direction,
    messageCount: row.message_count,
    createdAt: row.created_at,
  };
}

export function listConversations(search?: string): ConversationSummary[] {
  const trimmed = search?.trim();
  const baseQuery = `
    SELECT
      c.id,
      c.phone,
      c.contact_name,
      c.manual_takeover,
      c.last_message_at,
      c.created_at,
      (SELECT content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_message_text,
      (SELECT direction FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_message_direction,
      (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
    FROM conversations c
  `;

  const rows = trimmed
    ? (db
        .prepare(
          `${baseQuery}
           WHERE c.phone LIKE ? OR c.contact_name LIKE ?
           ORDER BY COALESCE(c.last_message_at, c.created_at) DESC`
        )
        .all(`%${trimmed}%`, `%${trimmed}%`) as Array<{
        id: string;
        phone: string;
        contact_name: string;
        manual_takeover: number;
        last_message_at: string | null;
        created_at: string;
        last_message_text: string | null;
        last_message_direction: MessageDirection | null;
        message_count: number;
      }>)
    : (db
        .prepare(
          `${baseQuery}
           ORDER BY COALESCE(c.last_message_at, c.created_at) DESC`
        )
        .all() as Array<{
        id: string;
        phone: string;
        contact_name: string;
        manual_takeover: number;
        last_message_at: string | null;
        created_at: string;
        last_message_text: string | null;
        last_message_direction: MessageDirection | null;
        message_count: number;
      }>);

  const blockedSet = new Set(listBlockedNumbers().map((b) => b.normalizedPhone));
  const activeAlertRows = db
    .prepare(
      `SELECT id, conversation_id, status, error_message
       FROM handoff_alerts
       WHERE kind = 'handoff' AND resolved_at IS NULL AND conversation_id IS NOT NULL
       ORDER BY created_at DESC, id DESC`
    )
    .all() as Array<{
    id: number;
    conversation_id: string;
    status: HandoffAlertStatus;
    error_message: string | null;
  }>;
  const activeAlertsByConv = new Map<
    string,
    { status: HandoffAlertStatus; errorMessage: string | null }
  >();
  for (const a of activeAlertRows) {
    if (!activeAlertsByConv.has(a.conversation_id)) {
      activeAlertsByConv.set(a.conversation_id, {
        status: a.status,
        errorMessage: a.error_message,
      });
    }
  }

  return rows.map((row) => {
    const normalized = normalizePhoneNumber(row.phone) ?? row.phone;
    const manualTakeover = row.manual_takeover === 1;
    const activeAlert = activeAlertsByConv.get(row.id) ?? null;
    return {
      id: row.id,
      phone: row.phone,
      contactName: row.contact_name || row.phone,
      manualTakeover,
      isBlocked: blockedSet.has(normalized),
      waitingForHuman: manualTakeover && Boolean(activeAlert),
      handoffAlertStatus: manualTakeover ? (activeAlert?.status ?? null) : null,
      handoffAlertError: manualTakeover ? (activeAlert?.errorMessage ?? null) : null,
      lastMessageAt: row.last_message_at,
      lastMessageText: row.last_message_text,
      lastMessageDirection: row.last_message_direction,
      messageCount: row.message_count,
      createdAt: row.created_at,
    };
  });
}

export function insertMessage(params: {
  waMessageId?: string | null;
  conversationId: string;
  direction: MessageDirection;
  senderType: MessageSenderType;
  content: string;
  processingStatus?: MessageProcessingStatus | null;
  processingError?: string | null;
  createdAt?: string;
}): ChatMessage | null {
  const id = crypto.randomUUID();
  const createdAt = params.createdAt || new Date().toISOString();
  const nowIso = new Date().toISOString();
  const waMsgId = params.waMessageId || null;
  const processingStatus: MessageProcessingStatus | null =
    params.processingStatus ?? (params.direction === 'outbound' ? 'sent' : null);
  const processingError = params.processingError ? params.processingError.slice(0, 400) : null;

  try {
    db.prepare(
      `INSERT INTO messages (
         id, wa_message_id, conversation_id, direction, sender_type, content,
         processing_status, processing_error, status_updated_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      waMsgId,
      params.conversationId,
      params.direction,
      params.senderType,
      params.content,
      processingStatus,
      processingError,
      processingStatus ? nowIso : null,
      createdAt
    );
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      err.message.includes('UNIQUE constraint failed: messages.wa_message_id')
    ) {
      return null;
    }
    throw err;
  }

  db.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?').run(
    createdAt,
    params.conversationId
  );

  const msg: ChatMessage = {
    id,
    waMessageId: waMsgId,
    conversationId: params.conversationId,
    direction: params.direction,
    senderType: params.senderType,
    content: params.content,
    processingStatus,
    processingError,
    createdAt,
  };

  eventBus.publish({ type: 'message_created', payload: msg });
  const updatedConv = getConversationById(params.conversationId);
  if (updatedConv) {
    eventBus.publish({ type: 'conversation_updated', payload: updatedConv });
  }
  return msg;
}

export function getMessagesForConversation(
  conversationId: string,
  limit = 100
): ChatMessage[] {
  const rows = db
    .prepare(
      `SELECT id, wa_message_id, conversation_id, direction, sender_type, content, created_at
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`
    )
    .all(conversationId, limit) as Array<{
    id: string;
    wa_message_id: string | null;
    conversation_id: string;
    direction: MessageDirection;
    sender_type: MessageSenderType;
    content: string;
    created_at: string;
  }>;

  return rows.reverse().map((row) => ({
    id: row.id,
    waMessageId: row.wa_message_id,
    conversationId: row.conversation_id,
    direction: row.direction,
    senderType: row.sender_type,
    content: row.content,
    createdAt: row.created_at,
  }));
}

export function getRecentMessagesForContext(
  conversationId: string,
  limit = 12
): ChatMessage[] {
  const rows = stmtRecentMsgs.all(conversationId, limit) as Array<{
    id: string;
    wa_message_id: string | null;
    conversation_id: string;
    direction: MessageDirection;
    sender_type: MessageSenderType;
    content: string;
    created_at: string;
  }>;

  return rows.reverse().map((row) => ({
    id: row.id,
    waMessageId: row.wa_message_id,
    conversationId: row.conversation_id,
    direction: row.direction,
    senderType: row.sender_type,
    content: row.content,
    createdAt: row.created_at,
  }));
}

export function countBotMessagesInConversation(conversationId: string): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count FROM messages WHERE conversation_id = ? AND sender_type = 'bot'"
    )
    .get(conversationId) as { count: number };
  return row.count;
}

// --- Structured Conversation State ---

interface RawConvStateRow {
  conversation_id: string;
  normalized_phone: string;
  greeted: number;
  current_topic: string;
  active_day: string | null;
  offered_items_json: string;
  last_bot_question: string | null;
  last_question_type: string | null;
  pending_handoff_item: string | null;
  awaiting_handoff_confirm: number;
  last_bot_reply_at: string | null;
  context_json: string | null;
  updated_at: string;
}

interface StoredConvContextJson {
  customerName?: string | null;
  customerSegment?: ConversationStateRecord['customerSegment'];
  salesStage?: ConversationStateRecord['salesStage'];
  interestedClassTypes?: string[];
  shownPlans?: string[];
  shownFullPricing?: boolean;
  trialOffered?: boolean;
  humanRequestedBefore?: boolean;
  objectionsRaised?: ConversationStateRecord['objectionsRaised'];
  lastObjection?: ConversationStateRecord['lastObjection'];
  lastIntent?: string | null;
  turnCount?: number;
  clarificationCount?: number;
  lastUserMessageAt?: string | null;
  activePlan?: string | null;
  trialLinkSent?: boolean;
  trialLinkSentAt?: string | null;
  lastScheduleImageSentAt?: string | null;
  lastScheduleImageMessageId?: string | null;
  lastScheduleImageCount?: number;
  lastBotReplies?: string[];
  answeredTopics?: string[];
  optOutRequested?: boolean;
  optOutAt?: string | null;
  memoryFacts?: ConversationStateRecord['memoryFacts'];
  customerGoal?: string | null;
  customerLifecycleStage?: ConversationStateRecord['customerLifecycleStage'];
  openQuestions?: string[];
  activeServiceContext?: ConversationStateRecord['activeServiceContext'];
  previousTopic?: string | null;
  previousServiceContext?: ConversationStateRecord['previousServiceContext'];
  lastCustomerQuestion?: string | null;
  lastBotAnswer?: string | null;
  unresolvedQuestion?: string | null;
  customerPreferences?: string[];
  experienceLevel?: ConversationStateRecord['experienceLevel'];
  pendingHumanAction?: string | null;
  lastConfirmedAction?: string | null;
  clarificationNeeded?: boolean;
  topicConfidence?: number;
  intentConfidence?: number;
  situationSummary?: string | null;
  failedReplyFingerprints?: string[];
  pendingAction?: ConversationStateRecord['pendingAction'];
  lastCompletedActionId?: string | null;
  recentActionKeys?: string[];
}

export function getConversationState(
  conversationId: string,
  phone: string
): ConversationStateRecord {
  const normalizedPhone = normalizePhoneNumber(phone) ?? phone;
  const row = stmtGetConvState.get(conversationId) as RawConvStateRow | undefined;

  if (!row) {
    const existingBotMsgs = countBotMessagesInConversation(conversationId);
    const now = new Date().toISOString();
    return {
      conversationId,
      normalizedPhone,
      greeted: existingBotMsgs > 0,
      currentTopic: 'general',
      activeDay: null,
      offeredItems: [],
      lastBotQuestion: null,
      lastQuestionType: null,
      pendingHandoffItem: null,
      awaitingHandoffConfirm: false,
      lastBotReplyAt: null,
      updatedAt: now,
      customerName: null,
      customerSegment: 'unknown',
      salesStage: 'initial_interest',
      interestedClassTypes: [],
      shownPlans: [],
      shownFullPricing: false,
      trialOffered: false,
      humanRequestedBefore: false,
      objectionsRaised: [],
      lastObjection: null,
      lastIntent: null,
      turnCount: 0,
      clarificationCount: 0,
      lastUserMessageAt: null,
      activePlan: null,
      trialLinkSent: false,
      trialLinkSentAt: null,
      lastBotReplies: [],
      answeredTopics: [],
      customerGoal: null,
      openQuestions: [],
    };
  }

  let offeredItems: StudioClassItem[] = [];
  try {
    const parsed = JSON.parse(row.offered_items_json);
    if (Array.isArray(parsed)) {
      offeredItems = parsed;
    }
  } catch {
    offeredItems = [];
  }

  let ctx: StoredConvContextJson = {};
  if (row.context_json) {
    try {
      const parsed = JSON.parse(row.context_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        ctx = parsed as StoredConvContextJson;
      }
    } catch {
      ctx = {};
    }
  }

  return {
    conversationId: row.conversation_id,
    normalizedPhone: row.normalized_phone,
    greeted: row.greeted === 1,
    currentTopic: row.current_topic,
    activeDay: row.active_day,
    offeredItems,
    lastBotQuestion: row.last_bot_question,
    lastQuestionType: (row.last_question_type as ConversationQuestionType | null) ?? null,
    pendingHandoffItem: row.pending_handoff_item,
    awaitingHandoffConfirm: row.awaiting_handoff_confirm === 1,
    lastBotReplyAt: row.last_bot_reply_at,
    updatedAt: row.updated_at,
    customerName: typeof ctx.customerName === 'string' ? ctx.customerName : null,
    customerSegment: ctx.customerSegment ?? 'unknown',
    salesStage: ctx.salesStage ?? 'initial_interest',
    interestedClassTypes: Array.isArray(ctx.interestedClassTypes)
      ? ctx.interestedClassTypes.slice(0, 12)
      : [],
    shownPlans: Array.isArray(ctx.shownPlans) ? ctx.shownPlans.slice(0, 12) : [],
    shownFullPricing: Boolean(ctx.shownFullPricing),
    trialOffered: Boolean(ctx.trialOffered),
    humanRequestedBefore: Boolean(ctx.humanRequestedBefore),
    objectionsRaised: Array.isArray(ctx.objectionsRaised)
      ? ctx.objectionsRaised.slice(0, 12)
      : [],
    lastObjection: ctx.lastObjection ?? null,
    lastIntent: typeof ctx.lastIntent === 'string' ? ctx.lastIntent : null,
    turnCount: typeof ctx.turnCount === 'number' ? ctx.turnCount : 0,
    clarificationCount: typeof ctx.clarificationCount === 'number' ? ctx.clarificationCount : 0,
    lastUserMessageAt: typeof ctx.lastUserMessageAt === 'string' ? ctx.lastUserMessageAt : null,
    activePlan: typeof ctx.activePlan === 'string' ? ctx.activePlan : null,
    trialLinkSent: Boolean(ctx.trialLinkSent),
    trialLinkSentAt: typeof ctx.trialLinkSentAt === 'string' ? ctx.trialLinkSentAt : null,
    lastBotReplies: Array.isArray(ctx.lastBotReplies)
      ? ctx.lastBotReplies.filter((r): r is string => typeof r === 'string').slice(-5)
      : [],
    answeredTopics: Array.isArray(ctx.answeredTopics)
      ? ctx.answeredTopics.filter((t): t is string => typeof t === 'string').slice(-20)
      : [],
    optOutRequested: Boolean(ctx.optOutRequested),
    optOutAt: typeof ctx.optOutAt === 'string' ? ctx.optOutAt : null,
    memoryFacts: Array.isArray(ctx.memoryFacts) ? ctx.memoryFacts.slice(-20) : [],
    customerGoal: typeof ctx.customerGoal === 'string' ? ctx.customerGoal : null,
    customerLifecycleStage: ctx.customerLifecycleStage,
    openQuestions: Array.isArray(ctx.openQuestions)
      ? ctx.openQuestions.filter((q): q is string => typeof q === 'string').slice(-10)
      : [],
    activeServiceContext:
      ctx.activeServiceContext === 'regular_studio' ||
      ctx.activeServiceContext === 'girls_fitness' ||
      ctx.activeServiceContext === 'personal_training'
        ? ctx.activeServiceContext
        : null,
    previousTopic: typeof ctx.previousTopic === 'string' ? ctx.previousTopic : null,
    previousServiceContext:
      ctx.previousServiceContext === 'regular_studio' ||
      ctx.previousServiceContext === 'girls_fitness' ||
      ctx.previousServiceContext === 'personal_training'
        ? ctx.previousServiceContext
        : null,
    lastCustomerQuestion:
      typeof ctx.lastCustomerQuestion === 'string' ? ctx.lastCustomerQuestion : null,
    lastBotAnswer: typeof ctx.lastBotAnswer === 'string' ? ctx.lastBotAnswer : null,
    unresolvedQuestion: typeof ctx.unresolvedQuestion === 'string' ? ctx.unresolvedQuestion : null,
    customerPreferences: Array.isArray(ctx.customerPreferences)
      ? ctx.customerPreferences.filter((p): p is string => typeof p === 'string').slice(-10)
      : [],
    experienceLevel:
      ctx.experienceLevel === 'beginner' ||
      ctx.experienceLevel === 'returning' ||
      ctx.experienceLevel === 'experienced'
        ? ctx.experienceLevel
        : null,
    pendingHumanAction: typeof ctx.pendingHumanAction === 'string' ? ctx.pendingHumanAction : null,
    lastConfirmedAction:
      typeof ctx.lastConfirmedAction === 'string' ? ctx.lastConfirmedAction : null,
    clarificationNeeded: Boolean(ctx.clarificationNeeded),
    topicConfidence: typeof ctx.topicConfidence === 'number' ? ctx.topicConfidence : undefined,
    intentConfidence: typeof ctx.intentConfidence === 'number' ? ctx.intentConfidence : undefined,
    situationSummary: typeof ctx.situationSummary === 'string' ? ctx.situationSummary : null,
    failedReplyFingerprints: Array.isArray(ctx.failedReplyFingerprints)
      ? ctx.failedReplyFingerprints.filter((f): f is string => typeof f === 'string').slice(-10)
      : [],
    pendingAction:
      ctx.pendingAction && typeof ctx.pendingAction === 'object' && typeof ctx.pendingAction.actionId === 'string'
        ? ctx.pendingAction
        : null,
    lastCompletedActionId:
      typeof ctx.lastCompletedActionId === 'string' ? ctx.lastCompletedActionId : null,
    recentActionKeys: Array.isArray(ctx.recentActionKeys)
      ? ctx.recentActionKeys.filter((k): k is string => typeof k === 'string').slice(-15)
      : [],
    lastScheduleImageSentAt:
      typeof ctx.lastScheduleImageSentAt === 'string' ? ctx.lastScheduleImageSentAt : null,
    lastScheduleImageMessageId:
      typeof ctx.lastScheduleImageMessageId === 'string' ? ctx.lastScheduleImageMessageId : null,
    lastScheduleImageCount:
      typeof ctx.lastScheduleImageCount === 'number' ? ctx.lastScheduleImageCount : 0,
  };
}

export function saveConversationState(state: ConversationStateRecord): void {
  const updatedAt = new Date().toISOString();
  const contextPayload: StoredConvContextJson = {
    customerName: state.customerName ?? null,
    customerSegment: state.customerSegment ?? 'unknown',
    salesStage: state.salesStage ?? 'initial_interest',
    interestedClassTypes: (state.interestedClassTypes ?? []).slice(0, 12),
    shownPlans: (state.shownPlans ?? []).slice(0, 12),
    shownFullPricing: Boolean(state.shownFullPricing),
    trialOffered: Boolean(state.trialOffered),
    humanRequestedBefore: Boolean(state.humanRequestedBefore),
    objectionsRaised: (state.objectionsRaised ?? []).slice(0, 12),
    lastObjection: state.lastObjection ?? null,
    lastIntent: state.lastIntent ?? null,
    turnCount: state.turnCount ?? 0,
    clarificationCount: state.clarificationCount ?? 0,
    lastUserMessageAt: state.lastUserMessageAt ?? null,
    activePlan: state.activePlan ?? null,
    trialLinkSent: Boolean(state.trialLinkSent),
    trialLinkSentAt: state.trialLinkSentAt ?? null,
    lastScheduleImageSentAt: state.lastScheduleImageSentAt ?? null,
    lastScheduleImageMessageId: state.lastScheduleImageMessageId ?? null,
    lastScheduleImageCount: state.lastScheduleImageCount ?? 0,
    lastBotReplies: (state.lastBotReplies ?? []).slice(-5),
    answeredTopics: (state.answeredTopics ?? []).slice(-20),
    optOutRequested: Boolean(state.optOutRequested),
    optOutAt: state.optOutAt ?? null,
    memoryFacts: (state.memoryFacts ?? []).slice(-20),
    customerGoal: state.customerGoal ?? null,
    customerLifecycleStage: state.customerLifecycleStage,
    openQuestions: (state.openQuestions ?? []).slice(-10),
    activeServiceContext: state.activeServiceContext ?? null,
    previousTopic: state.previousTopic ?? null,
    previousServiceContext: state.previousServiceContext ?? null,
    lastCustomerQuestion: state.lastCustomerQuestion ?? null,
    lastBotAnswer: state.lastBotAnswer ?? null,
    unresolvedQuestion: state.unresolvedQuestion ?? null,
    customerPreferences: (state.customerPreferences ?? []).slice(-10),
    experienceLevel: state.experienceLevel ?? null,
    pendingHumanAction: state.pendingHumanAction ?? null,
    lastConfirmedAction: state.lastConfirmedAction ?? null,
    clarificationNeeded: Boolean(state.clarificationNeeded),
    topicConfidence: state.topicConfidence,
    intentConfidence: state.intentConfidence,
    situationSummary: state.situationSummary ?? null,
    failedReplyFingerprints: (state.failedReplyFingerprints ?? []).slice(-10),
    pendingAction: state.pendingAction ?? null,
    lastCompletedActionId: state.lastCompletedActionId ?? null,
    recentActionKeys: (state.recentActionKeys ?? []).slice(-15),
  };
  stmtSaveConvState.run(
    state.conversationId,
    state.normalizedPhone,
    state.greeted ? 1 : 0,
    state.currentTopic,
    state.activeDay,
    JSON.stringify(state.offeredItems),
    state.lastBotQuestion,
    state.lastQuestionType ?? null,
    state.pendingHandoffItem,
    state.awaitingHandoffConfirm ? 1 : 0,
    state.lastBotReplyAt,
    JSON.stringify(contextPayload),
    updatedAt
  );
}

// --- Activity Logs & Metrics ---

export function logActivity(params: {
  category: ActivityCategory;
  level: ActivityLevel;
  title: string;
  details?: string | null;
  conversationId?: string | null;
}): ActivityLogEntry {
  const createdAt = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO activity_logs (category, level, title, details, conversation_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.category,
      params.level,
      params.title,
      params.details ?? null,
      params.conversationId ?? null,
      createdAt
    );

  const entry: ActivityLogEntry = {
    id: Number(result.lastInsertRowid),
    category: params.category,
    level: params.level,
    title: params.title,
    details: params.details ?? null,
    conversationId: params.conversationId ?? null,
    createdAt,
  };

  eventBus.publish({ type: 'activity_logged', payload: entry });
  return entry;
}

export function listActivityLogs(options?: {
  category?: ActivityCategory | 'all';
  search?: string;
  limit?: number;
}): ActivityLogEntry[] {
  const category = options?.category;
  const search = options?.search?.trim();
  const limit = Math.min(Math.max(options?.limit ?? 150, 1), 500);

  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (category && category !== 'all') {
    clauses.push('category = ?');
    params.push(category);
  }

  if (search) {
    clauses.push('(title LIKE ? OR COALESCE(details, \'\') LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT id, category, level, title, details, conversation_id, created_at
       FROM activity_logs
       ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
    .all(...params) as Array<{
    id: number;
    category: ActivityCategory;
    level: ActivityLevel;
    title: string;
    details: string | null;
    conversation_id: string | null;
    created_at: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    category: row.category,
    level: row.level,
    title: row.title,
    details: row.details,
    conversationId: row.conversation_id,
    createdAt: row.created_at,
  }));
}

export function getDashboardMetrics() {
  const receivedRow = db
    .prepare("SELECT COUNT(*) AS count FROM messages WHERE direction = 'inbound'")
    .get() as { count: number };
  const sentRow = db
    .prepare("SELECT COUNT(*) AS count FROM messages WHERE direction = 'outbound'")
    .get() as { count: number };
  const convRow = db
    .prepare('SELECT COUNT(*) AS count FROM conversations')
    .get() as { count: number };
  const manualRow = db
    .prepare('SELECT COUNT(*) AS count FROM conversations WHERE manual_takeover = 1')
    .get() as { count: number };
  const blockedRow = db
    .prepare('SELECT COUNT(*) AS count FROM blocked_numbers')
    .get() as { count: number };
  const errorRow = db
    .prepare("SELECT COUNT(*) AS count FROM activity_logs WHERE level = 'error'")
    .get() as { count: number };

  return {
    receivedMessages: receivedRow.count,
    sentMessages: sentRow.count,
    activeConversations: convRow.count,
    manualTakeoverCount: manualRow.count,
    blockedNumbersCount: blockedRow.count,
    errorCount: errorRow.count,
  };
}

// --- Persistent WhatsApp Connection Metadata ---

export interface WaConnectionMetaRecord {
  manualDisconnect: boolean;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastReconnectedAt: string | null;
  lastDisconnectReason: string | null;
  lastDisconnectCode: number | null;
  lastInboundMessageAt: string | null;
  disconnectTimestamps: string[];
  updatedAt: string;
}

interface RawWaMetaRow {
  manual_disconnect: number;
  last_connected_at: string | null;
  last_disconnected_at: string | null;
  last_reconnected_at: string | null;
  last_disconnect_reason: string | null;
  last_disconnect_code: number | null;
  last_inbound_message_at: string | null;
  disconnect_timestamps_json: string;
  updated_at: string;
}

const stmtGetWaMeta = db.prepare(
  `SELECT manual_disconnect, last_connected_at, last_disconnected_at, last_reconnected_at,
          last_disconnect_reason, last_disconnect_code, last_inbound_message_at,
          disconnect_timestamps_json, updated_at
   FROM wa_connection_meta WHERE id = 1`
);

function parseDisconnectTimestamps(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      return parsed
        .filter((x): x is string => typeof x === 'string')
        .filter((iso) => {
          const ts = Date.parse(iso);
          return Number.isFinite(ts) && ts >= cutoff;
        })
        .slice(-200);
    }
  } catch {
    // Ignore invalid JSON
  }
  return [];
}

export function getWaConnectionMeta(): WaConnectionMetaRecord {
  const row = stmtGetWaMeta.get() as RawWaMetaRow | undefined;
  if (!row) {
    return {
      manualDisconnect: false,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastReconnectedAt: null,
      lastDisconnectReason: null,
      lastDisconnectCode: null,
      lastInboundMessageAt: null,
      disconnectTimestamps: [],
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    manualDisconnect: row.manual_disconnect === 1,
    lastConnectedAt: row.last_connected_at,
    lastDisconnectedAt: row.last_disconnected_at,
    lastReconnectedAt: row.last_reconnected_at,
    lastDisconnectReason: row.last_disconnect_reason,
    lastDisconnectCode: row.last_disconnect_code,
    lastInboundMessageAt: row.last_inbound_message_at,
    disconnectTimestamps: parseDisconnectTimestamps(row.disconnect_timestamps_json),
    updatedAt: row.updated_at,
  };
}

export function updateWaConnectionMeta(
  patch: Partial<{
    manualDisconnect: boolean;
    lastConnectedAt: string | null;
    lastDisconnectedAt: string | null;
    lastReconnectedAt: string | null;
    lastDisconnectReason: string | null;
    lastDisconnectCode: number | null;
    lastInboundMessageAt: string | null;
    disconnectTimestamps: string[];
  }>
): WaConnectionMetaRecord {
  const current = getWaConnectionMeta();
  const next: WaConnectionMetaRecord = {
    manualDisconnect: patch.manualDisconnect ?? current.manualDisconnect,
    lastConnectedAt:
      patch.lastConnectedAt !== undefined ? patch.lastConnectedAt : current.lastConnectedAt,
    lastDisconnectedAt:
      patch.lastDisconnectedAt !== undefined
        ? patch.lastDisconnectedAt
        : current.lastDisconnectedAt,
    lastReconnectedAt:
      patch.lastReconnectedAt !== undefined
        ? patch.lastReconnectedAt
        : current.lastReconnectedAt,
    lastDisconnectReason:
      patch.lastDisconnectReason !== undefined
        ? patch.lastDisconnectReason
        : current.lastDisconnectReason,
    lastDisconnectCode:
      patch.lastDisconnectCode !== undefined
        ? patch.lastDisconnectCode
        : current.lastDisconnectCode,
    lastInboundMessageAt:
      patch.lastInboundMessageAt !== undefined
        ? patch.lastInboundMessageAt
        : current.lastInboundMessageAt,
    disconnectTimestamps: patch.disconnectTimestamps ?? current.disconnectTimestamps,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(
    `UPDATE wa_connection_meta
     SET manual_disconnect = ?,
         last_connected_at = ?,
         last_disconnected_at = ?,
         last_reconnected_at = ?,
         last_disconnect_reason = ?,
         last_disconnect_code = ?,
         last_inbound_message_at = ?,
         disconnect_timestamps_json = ?,
         updated_at = ?
     WHERE id = 1`
  ).run(
    next.manualDisconnect ? 1 : 0,
    next.lastConnectedAt,
    next.lastDisconnectedAt,
    next.lastReconnectedAt,
    next.lastDisconnectReason,
    next.lastDisconnectCode,
    next.lastInboundMessageAt,
    JSON.stringify(next.disconnectTimestamps),
    next.updatedAt
  );

  return next;
}

export function recordWaDisconnectEvent(
  reason: string,
  code: number | null,
  countIn24h = true
): WaConnectionMetaRecord {
  const now = new Date().toISOString();
  const current = getWaConnectionMeta();
  const nextTimestamps = countIn24h
    ? [...current.disconnectTimestamps, now].slice(-200)
    : current.disconnectTimestamps;

  return updateWaConnectionMeta({
    lastDisconnectedAt: now,
    lastDisconnectReason: reason.slice(0, 300),
    lastDisconnectCode: code,
    disconnectTimestamps: nextTimestamps,
  });
}

export function getLatestErrorLog(): { createdAt: string; title: string; details: string | null } | null {
  const row = db
    .prepare(
      `SELECT title, details, created_at
       FROM activity_logs
       WHERE level = 'error'
       ORDER BY created_at DESC, id DESC
       LIMIT 1`
    )
    .get() as { title: string; details: string | null; created_at: string } | undefined;

  if (!row) return null;
  return {
    createdAt: row.created_at,
    title: row.title,
    details: row.details,
  };
}

// --- Human Handoff WhatsApp Alerts ---

interface RawHandoffAlertRow {
  id: number;
  request_key: string;
  kind: HandoffAlertKind;
  conversation_id: string | null;
  customer_phone: string | null;
  customer_name: string | null;
  customer_message: string;
  target_phone: string;
  message_text: string;
  status: HandoffAlertStatus;
  wa_message_id: string | null;
  error_message: string | null;
  attempts: number;
  max_attempts: number | null;
  next_retry_at: string | null;
  requested_at: string;
  last_attempt_at: string | null;
  sent_at: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapHandoffAlertRow(row: RawHandoffAlertRow): HandoffAlertRecord {
  return {
    id: row.id,
    requestKey: row.request_key,
    kind: row.kind,
    conversationId: row.conversation_id,
    customerPhone: row.customer_phone,
    customerName: row.customer_name,
    customerMessage: row.customer_message,
    targetPhone: row.target_phone,
    messageText: row.message_text,
    status: row.status,
    waMessageId: row.wa_message_id,
    errorMessage: row.error_message,
    attempts: row.attempts,
    maxAttempts: row.max_attempts ?? 4,
    nextRetryAt: row.next_retry_at ?? null,
    requestedAt: row.requested_at,
    lastAttemptAt: row.last_attempt_at,
    sentAt: row.sent_at,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const HANDOFF_ALERT_SELECT_COLS = `id, request_key, kind, conversation_id, customer_phone, customer_name,
              customer_message, target_phone, message_text, status, wa_message_id,
              error_message, attempts, max_attempts, next_retry_at, requested_at,
              last_attempt_at, sent_at, resolved_at, created_at, updated_at`;

export function listHandoffAlerts(limit = 50): HandoffAlertRecord[] {
  const safeLimit = Math.min(Math.max(limit, 1), 200);
  const rows = db
    .prepare(
      `SELECT ${HANDOFF_ALERT_SELECT_COLS}
       FROM handoff_alerts
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
    .all(safeLimit) as RawHandoffAlertRow[];
  return rows.map(mapHandoffAlertRow);
}

export function getHandoffAlertById(id: number): HandoffAlertRecord | null {
  const row = db
    .prepare(
      `SELECT ${HANDOFF_ALERT_SELECT_COLS}
       FROM handoff_alerts
       WHERE id = ?`
    )
    .get(id) as RawHandoffAlertRow | undefined;
  return row ? mapHandoffAlertRow(row) : null;
}

export function getActiveHandoffAlertsForConversation(
  conversationId: string
): HandoffAlertRecord[] {
  const rows = db
    .prepare(
      `SELECT ${HANDOFF_ALERT_SELECT_COLS}
       FROM handoff_alerts
       WHERE conversation_id = ? AND kind = 'handoff' AND resolved_at IS NULL
       ORDER BY created_at DESC, id DESC`
    )
    .all(conversationId) as RawHandoffAlertRow[];
  return rows.map(mapHandoffAlertRow);
}

export function getActiveHandoffAlertForConversation(
  conversationId: string
): HandoffAlertRecord | null {
  const all = getActiveHandoffAlertsForConversation(conversationId);
  if (all.length === 0) return null;
  // Surface failed/pending recipient rows first so the UI never hides a partial delivery failure
  return (
    all.find((a) => a.status === 'failed') ??
    all.find((a) => a.status === 'pending') ??
    all[0]
  );
}

export function listPendingRetryHandoffAlerts(
  limit = 20,
  ignoreBackoff = false
): HandoffAlertRecord[] {
  const safeLimit = Math.min(Math.max(limit, 1), 100);
  if (ignoreBackoff) {
    const rows = db
      .prepare(
        `SELECT ${HANDOFF_ALERT_SELECT_COLS}
         FROM handoff_alerts
         WHERE kind = 'handoff'
           AND status = 'pending'
           AND resolved_at IS NULL
           AND attempts < COALESCE(max_attempts, 4)
         ORDER BY created_at ASC, id ASC
         LIMIT ?`
      )
      .all(safeLimit) as RawHandoffAlertRow[];
    return rows.map(mapHandoffAlertRow);
  }
  const nowIso = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT ${HANDOFF_ALERT_SELECT_COLS}
       FROM handoff_alerts
       WHERE kind = 'handoff'
         AND status = 'pending'
         AND resolved_at IS NULL
         AND attempts < COALESCE(max_attempts, 4)
         AND (next_retry_at IS NULL OR next_retry_at <= ?)
       ORDER BY created_at ASC, id ASC
       LIMIT ?`
    )
    .all(nowIso, safeLimit) as RawHandoffAlertRow[];
  return rows.map(mapHandoffAlertRow);
}

export function resolveHandoffAlertsForConversation(conversationId: string): number {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE handoff_alerts
       SET resolved_at = ?, updated_at = ?
       WHERE conversation_id = ? AND kind = 'handoff' AND resolved_at IS NULL`
    )
    .run(now, now, conversationId);
  if (result.changes > 0) {
    publishHandoffAlerts();
  }
  return result.changes;
}

function publishHandoffAlerts(): void {
  eventBus.publish({ type: 'handoff_alerts_updated', payload: listHandoffAlerts(50) });
}

export function createOrGetHandoffAlert(params: {
  requestKey: string;
  kind: HandoffAlertKind;
  conversationId: string | null;
  customerPhone: string | null;
  customerName: string | null;
  customerMessage: string;
  targetPhone: string;
  messageText: string;
  requestedAt: string;
}): { record: HandoffAlertRecord; created: boolean } {
  const now = new Date().toISOString();
  const insertRes = db
    .prepare(
      `INSERT OR IGNORE INTO handoff_alerts (
        request_key, kind, conversation_id, customer_phone, customer_name,
        customer_message, target_phone, message_text, status, wa_message_id,
        error_message, attempts, max_attempts, next_retry_at, requested_at,
        last_attempt_at, sent_at, resolved_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, 0, 4, NULL, ?, NULL, NULL, NULL, ?, ?)`
    )
    .run(
      params.requestKey,
      params.kind,
      params.conversationId,
      params.customerPhone,
      params.customerName,
      params.customerMessage,
      params.targetPhone,
      params.messageText,
      params.requestedAt,
      now,
      now
    );

  const row = db
    .prepare(
      `SELECT ${HANDOFF_ALERT_SELECT_COLS}
       FROM handoff_alerts
       WHERE request_key = ?`
    )
    .get(params.requestKey) as RawHandoffAlertRow;

  const created = insertRes.changes > 0;
  if (created) {
    publishHandoffAlerts();
  }
  return { record: mapHandoffAlertRow(row), created };
}

export function markHandoffAlertAttemptStart(
  id: number,
  targetPhone?: string
): HandoffAlertRecord | null {
  const now = new Date().toISOString();
  if (targetPhone !== undefined) {
    db.prepare(
      `UPDATE handoff_alerts
       SET status = 'pending',
           target_phone = ?,
           attempts = attempts + 1,
           last_attempt_at = ?,
           error_message = NULL,
           updated_at = ?
       WHERE id = ? AND status != 'sent'`
    ).run(targetPhone, now, now, id);
  } else {
    db.prepare(
      `UPDATE handoff_alerts
       SET status = 'pending',
           attempts = attempts + 1,
           last_attempt_at = ?,
           error_message = NULL,
           updated_at = ?
       WHERE id = ? AND status != 'sent'`
    ).run(now, now, id);
  }

  const updated = getHandoffAlertById(id);
  publishHandoffAlerts();
  return updated;
}

export function markHandoffAlertSent(
  id: number,
  waMessageId: string
): HandoffAlertRecord | null {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE handoff_alerts
     SET status = 'sent',
         wa_message_id = ?,
         error_message = NULL,
         next_retry_at = NULL,
         sent_at = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(waMessageId, now, now, id);

  const updated = getHandoffAlertById(id);
  publishHandoffAlerts();
  return updated;
}

export function scheduleHandoffAlertRetry(
  id: number,
  nextRetryAt: string,
  errorMessage: string
): HandoffAlertRecord | null {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE handoff_alerts
     SET status = 'pending',
         next_retry_at = ?,
         error_message = ?,
         updated_at = ?
     WHERE id = ? AND status != 'sent'`
  ).run(nextRetryAt, errorMessage.slice(0, 500), now, id);

  const updated = getHandoffAlertById(id);
  publishHandoffAlerts();
  return updated;
}

export function markHandoffAlertFailed(
  id: number,
  errorMessage: string
): HandoffAlertRecord | null {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE handoff_alerts
     SET status = 'failed',
         next_retry_at = NULL,
         error_message = ?,
         updated_at = ?
     WHERE id = ? AND status != 'sent'`
  ).run(errorMessage.slice(0, 500), now, id);

  const updated = getHandoffAlertById(id);
  publishHandoffAlerts();
  return updated;
}

// --- Arbox Integration Storage (additive, strictly aggregate data — zero trainee PII) ---

db.exec(`
  CREATE TABLE IF NOT EXISTS arbox_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    api_key_encrypted TEXT,
    location_id TEXT,
    sync_interval_minutes INTEGER NOT NULL DEFAULT 5,
    freshness_ttl_minutes INTEGER NOT NULL DEFAULT 10,
    bot_live_schedule_enabled INTEGER NOT NULL DEFAULT 1,
    booking_api_enabled INTEGER NOT NULL DEFAULT 0,
    connection_status TEXT NOT NULL DEFAULT 'pending_setup',
    last_sync_at TEXT,
    last_attempt_at TEXT,
    last_error_message TEXT,
    last_error_code INTEGER,
    error_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS arbox_sessions (
    arbox_schedule_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    session_date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT,
    class_type TEXT,
    coach_name TEXT,
    max_capacity INTEGER,
    registered_count INTEGER,
    available_spots INTEGER,
    waitlist_count INTEGER,
    session_status TEXT,
    sync_status TEXT NOT NULL DEFAULT 'synced',
    synced_at TEXT NOT NULL,
    location_id TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_arbox_sessions_date
    ON arbox_sessions(session_date ASC, start_time ASC);

  CREATE TABLE IF NOT EXISTS arbox_error_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    operation TEXT NOT NULL,
    status_code INTEGER,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_arbox_error_logs_created
    ON arbox_error_logs(created_at DESC, id DESC);

  CREATE TABLE IF NOT EXISTS arbox_booking_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    arbox_schedule_id TEXT NOT NULL,
    session_name TEXT NOT NULL,
    session_date TEXT NOT NULL,
    session_time TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('awaiting_confirmation', 'confirmed', 'cancelled', 'failed', 'unsupported')),
    arbox_booking_id TEXT,
    error_message TEXT,
    requested_at TEXT NOT NULL,
    confirmed_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_arbox_booking_conv
    ON arbox_booking_requests(conversation_id, status);

  CREATE TABLE IF NOT EXISTS arbox_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    external_event_id TEXT NOT NULL UNIQUE,
    transaction_id TEXT UNIQUE,
    source TEXT NOT NULL CHECK (source IN ('webhook', 'polling')),
    payment_status TEXT NOT NULL CHECK (payment_status IN ('pending', 'succeeded', 'failed', 'refunded')),
    booking_status TEXT NOT NULL DEFAULT 'none' CHECK (booking_status IN ('none', 'pending', 'completed')),
    product_type TEXT NOT NULL DEFAULT 'unknown' CHECK (product_type IN ('trial', 'membership', 'ten_pass', 'unknown')),
    product_name TEXT,
    amount_nis REAL,
    currency TEXT NOT NULL DEFAULT 'ILS',
    customer_phone_raw TEXT,
    customer_phone_e164 TEXT,
    customer_name TEXT,
    conversation_id TEXT,
    paid_at TEXT,
    confirmed_at TEXT,
    wa_confirmation_status TEXT NOT NULL DEFAULT 'not_applicable' CHECK (wa_confirmation_status IN ('not_applicable', 'pending', 'sent', 'failed', 'needs_review')),
    wa_message_id TEXT,
    error_message TEXT,
    raw_summary_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_arbox_payments_status
    ON arbox_payments(payment_status, wa_confirmation_status, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_arbox_payments_phone
    ON arbox_payments(customer_phone_e164);
`);

const existingArboxConfig = db
  .prepare('SELECT id FROM arbox_config WHERE id = 1')
  .get() as { id: number } | undefined;

if (!existingArboxConfig) {
  const envCfg = getArboxEnvConfig();
  const initialStatus: ArboxConnectionStatus = envCfg.apiKey ? 'disconnected' : 'pending_setup';
  db.prepare(
    `INSERT INTO arbox_config (
      id, api_key_encrypted, location_id, sync_interval_minutes,
      freshness_ttl_minutes, bot_live_schedule_enabled, booking_api_enabled,
      connection_status, last_sync_at, last_attempt_at, last_error_message,
      last_error_code, error_count, updated_at
    ) VALUES (1, NULL, ?, ?, 10, 1, 0, ?, NULL, NULL, NULL, NULL, 0, ?)`
  ).run(
    envCfg.locationId,
    envCfg.syncIntervalMinutes,
    initialStatus,
    new Date().toISOString()
  );
}

// Safe additive migration: persist Arbox auth-standby key fingerprint across restarts
try {
  const arboxCols = db.prepare('PRAGMA table_info(arbox_config)').all() as Array<{ name: string }>;
  if (!arboxCols.some((c) => c.name === 'auth_standby_key_fingerprint')) {
    db.exec('ALTER TABLE arbox_config ADD COLUMN auth_standby_key_fingerprint TEXT');
  }
} catch {
  // Ignore if already migrated concurrently
}

export interface StoredArboxConfigRow {
  apiKeyEncrypted: string | null;
  apiKeyPlaintext: string | null;
  locationId: string | null;
  syncIntervalMinutes: number;
  freshnessTtlMinutes: number;
  botLiveScheduleEnabled: boolean;
  bookingApiEnabled: boolean;
  connectionStatus: ArboxConnectionStatus;
  lastSyncAt: string | null;
  lastAttemptAt: string | null;
  lastErrorMessage: string | null;
  lastErrorCode: number | null;
  errorCount: number;
  authStandbyKeyFingerprint: string | null;
  updatedAt: string;
}

export function getStoredArboxConfig(): StoredArboxConfigRow {
  const row = db
    .prepare(
      `SELECT api_key_encrypted, location_id, sync_interval_minutes,
              freshness_ttl_minutes, bot_live_schedule_enabled, booking_api_enabled,
              connection_status, last_sync_at, last_attempt_at, last_error_message,
              last_error_code, error_count, auth_standby_key_fingerprint, updated_at
       FROM arbox_config WHERE id = 1`
    )
    .get() as {
    api_key_encrypted: string | null;
    location_id: string | null;
    sync_interval_minutes: number;
    freshness_ttl_minutes: number;
    bot_live_schedule_enabled: number;
    booking_api_enabled: number;
    connection_status: ArboxConnectionStatus;
    last_sync_at: string | null;
    last_attempt_at: string | null;
    last_error_message: string | null;
    last_error_code: number | null;
    error_count: number;
    auth_standby_key_fingerprint: string | null;
    updated_at: string;
  };

  let decrypted: string | null = null;
  if (row.api_key_encrypted) {
    try {
      decrypted = decryptCredentialPayload(row.api_key_encrypted);
    } catch {
      decrypted = null;
    }
  }

  return {
    apiKeyEncrypted: row.api_key_encrypted,
    apiKeyPlaintext: decrypted,
    locationId: row.location_id,
    syncIntervalMinutes: row.sync_interval_minutes,
    freshnessTtlMinutes: row.freshness_ttl_minutes,
    botLiveScheduleEnabled: row.bot_live_schedule_enabled === 1,
    bookingApiEnabled: row.booking_api_enabled === 1,
    connectionStatus: row.connection_status,
    lastSyncAt: row.last_sync_at,
    lastAttemptAt: row.last_attempt_at,
    lastErrorMessage: row.last_error_message,
    lastErrorCode: row.last_error_code,
    errorCount: row.error_count,
    authStandbyKeyFingerprint: row.auth_standby_key_fingerprint ?? null,
    updatedAt: row.updated_at,
  };
}

export function updateStoredArboxConfig(patch: {
  apiKey?: string | null; // undefined = leave unchanged; null = clear
  locationId?: string | null;
  syncIntervalMinutes?: number;
  freshnessTtlMinutes?: number;
  botLiveScheduleEnabled?: boolean;
  bookingApiEnabled?: boolean;
  connectionStatus?: ArboxConnectionStatus;
  lastSyncAt?: string | null;
  lastAttemptAt?: string | null;
  lastErrorMessage?: string | null;
  lastErrorCode?: number | null;
  incrementErrorCount?: boolean;
  resetErrorCount?: boolean;
  authStandbyKeyFingerprint?: string | null;
}): StoredArboxConfigRow {
  const current = getStoredArboxConfig();
  const now = new Date().toISOString();

  let nextEncrypted = current.apiKeyEncrypted;
  if (patch.apiKey !== undefined) {
    if (patch.apiKey === null || !patch.apiKey.trim()) {
      nextEncrypted = null;
    } else {
      nextEncrypted = encryptCredentialPayload(patch.apiKey.trim());
    }
  }

  const nextLocationId =
    patch.locationId !== undefined
      ? patch.locationId?.trim() || null
      : current.locationId;
  const nextInterval =
    patch.syncIntervalMinutes !== undefined
      ? Math.min(Math.max(Math.round(patch.syncIntervalMinutes), 1), 60)
      : current.syncIntervalMinutes;
  const nextFreshness =
    patch.freshnessTtlMinutes !== undefined
      ? Math.min(Math.max(Math.round(patch.freshnessTtlMinutes), 1), 120)
      : current.freshnessTtlMinutes;
  const nextLiveEnabled =
    patch.botLiveScheduleEnabled !== undefined
      ? patch.botLiveScheduleEnabled
      : current.botLiveScheduleEnabled;
  const nextBookingEnabled =
    patch.bookingApiEnabled !== undefined
      ? patch.bookingApiEnabled
      : current.bookingApiEnabled;
  const nextStatus = patch.connectionStatus ?? current.connectionStatus;
  const nextLastSync =
    patch.lastSyncAt !== undefined ? patch.lastSyncAt : current.lastSyncAt;
  const nextLastAttempt =
    patch.lastAttemptAt !== undefined ? patch.lastAttemptAt : current.lastAttemptAt;
  const nextLastErrMsg =
    patch.lastErrorMessage !== undefined
      ? patch.lastErrorMessage
      : current.lastErrorMessage;
  const nextLastErrCode =
    patch.lastErrorCode !== undefined ? patch.lastErrorCode : current.lastErrorCode;
  const nextErrCount = patch.resetErrorCount
    ? 0
    : patch.incrementErrorCount
      ? current.errorCount + 1
      : current.errorCount;
  const nextStandbyFp =
    patch.authStandbyKeyFingerprint !== undefined
      ? patch.authStandbyKeyFingerprint
      : current.authStandbyKeyFingerprint;

  db.prepare(
    `UPDATE arbox_config
     SET api_key_encrypted = ?,
         location_id = ?,
         sync_interval_minutes = ?,
         freshness_ttl_minutes = ?,
         bot_live_schedule_enabled = ?,
         booking_api_enabled = ?,
         connection_status = ?,
         last_sync_at = ?,
         last_attempt_at = ?,
         last_error_message = ?,
         last_error_code = ?,
         error_count = ?,
         auth_standby_key_fingerprint = ?,
         updated_at = ?
     WHERE id = 1`
  ).run(
    nextEncrypted,
    nextLocationId,
    nextInterval,
    nextFreshness,
    nextLiveEnabled ? 1 : 0,
    nextBookingEnabled ? 1 : 0,
    nextStatus,
    nextLastSync,
    nextLastAttempt,
    nextLastErrMsg ? nextLastErrMsg.slice(0, 500) : null,
    nextLastErrCode,
    nextErrCount,
    nextStandbyFp,
    now
  );

  return getStoredArboxConfig();
}

export function replaceArboxSessionsForRange(
  fromDate: string,
  toDate: string,
  sessions: ArboxSessionRecord[]
): void {
  const tx = db.transaction(() => {
    db.prepare(
      `DELETE FROM arbox_sessions WHERE session_date >= ? AND session_date <= ?`
    ).run(fromDate, toDate);

    const stmt = db.prepare(
      `INSERT OR REPLACE INTO arbox_sessions (
        arbox_schedule_id, name, session_date, start_time, end_time,
        class_type, coach_name, max_capacity, registered_count, available_spots,
        waitlist_count, session_status, sync_status, synced_at, location_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const s of sessions) {
      stmt.run(
        s.arboxScheduleId,
        s.name,
        s.date,
        s.startTime,
        s.endTime,
        s.classType,
        s.coachName,
        s.maxCapacity,
        s.registeredCount,
        s.availableSpots,
        s.waitlistCount,
        s.sessionStatus,
        s.syncStatus,
        s.syncedAt,
        s.locationId
      );
    }
  });
  tx();
}

export function countArboxSessions(): number {
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM arbox_sessions').get() as {
    cnt: number;
  };
  return row.cnt;
}

interface RawArboxSessionRow {
  arbox_schedule_id: string;
  name: string;
  session_date: string;
  start_time: string;
  end_time: string | null;
  class_type: string | null;
  coach_name: string | null;
  max_capacity: number | null;
  registered_count: number | null;
  available_spots: number | null;
  waitlist_count: number | null;
  session_status: string | null;
  sync_status: ArboxSyncState;
  synced_at: string;
  location_id: string | null;
}

function mapArboxSessionRow(row: RawArboxSessionRow): ArboxSessionRecord {
  return {
    arboxScheduleId: row.arbox_schedule_id,
    name: row.name,
    date: row.session_date,
    startTime: row.start_time,
    endTime: row.end_time,
    classType: row.class_type,
    coachName: row.coach_name,
    maxCapacity: row.max_capacity,
    registeredCount: row.registered_count,
    availableSpots: row.available_spots,
    waitlistCount: row.waitlist_count,
    sessionStatus: row.session_status,
    syncStatus: row.sync_status,
    syncedAt: row.synced_at,
    locationId: row.location_id,
  };
}

export function listArboxSessions(params?: {
  fromDate?: string;
  toDate?: string;
  search?: string;
  limit?: number;
}): ArboxSessionRecord[] {
  const clauses: string[] = [];
  const args: unknown[] = [];

  if (params?.fromDate) {
    clauses.push('session_date >= ?');
    args.push(params.fromDate);
  }
  if (params?.toDate) {
    clauses.push('session_date <= ?');
    args.push(params.toDate);
  }
  if (params?.search?.trim()) {
    const q = `%${params.search.trim()}%`;
    clauses.push('(name LIKE ? OR COALESCE(class_type, \'\') LIKE ? OR COALESCE(coach_name, \'\') LIKE ?)');
    args.push(q, q, q);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.min(Math.max(params?.limit ?? 200, 1), 500);
  args.push(safeLimit);

  const rows = db
    .prepare(
      `SELECT arbox_schedule_id, name, session_date, start_time, end_time,
              class_type, coach_name, max_capacity, registered_count, available_spots,
              waitlist_count, session_status, sync_status, synced_at, location_id
       FROM arbox_sessions
       ${whereSql}
       ORDER BY session_date ASC, start_time ASC
       LIMIT ?`
    )
    .all(...args) as RawArboxSessionRow[];

  return rows.map(mapArboxSessionRow);
}

export function getArboxSessionById(scheduleId: string): ArboxSessionRecord | null {
  const row = db
    .prepare(
      `SELECT arbox_schedule_id, name, session_date, start_time, end_time,
              class_type, coach_name, max_capacity, registered_count, available_spots,
              waitlist_count, session_status, sync_status, synced_at, location_id
       FROM arbox_sessions
       WHERE arbox_schedule_id = ?`
    )
    .get(scheduleId) as RawArboxSessionRow | undefined;
  return row ? mapArboxSessionRow(row) : null;
}

export function logArboxError(params: {
  operation: string;
  statusCode?: number | null;
  message: string;
}): ArboxErrorLogEntry {
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO arbox_error_logs (operation, status_code, message, created_at)
       VALUES (?, ?, ?, ?)`
    )
    .run(
      params.operation.slice(0, 80),
      params.statusCode ?? null,
      params.message.slice(0, 500),
      now
    );

  // Keep table bounded
  db.prepare(
    `DELETE FROM arbox_error_logs
     WHERE id NOT IN (SELECT id FROM arbox_error_logs ORDER BY id DESC LIMIT 200)`
  ).run();

  return {
    id: Number(res.lastInsertRowid),
    operation: params.operation.slice(0, 80),
    statusCode: params.statusCode ?? null,
    message: params.message.slice(0, 500),
    createdAt: now,
  };
}

export function listArboxErrorLogs(limit = 50): ArboxErrorLogEntry[] {
  const safeLimit = Math.min(Math.max(limit, 1), 200);
  const rows = db
    .prepare(
      `SELECT id, operation, status_code, message, created_at
       FROM arbox_error_logs
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
    .all(safeLimit) as Array<{
    id: number;
    operation: string;
    status_code: number | null;
    message: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    operation: r.operation,
    statusCode: r.status_code,
    message: r.message,
    createdAt: r.created_at,
  }));
}

interface RawArboxBookingRow {
  id: number;
  conversation_id: string;
  customer_phone: string;
  arbox_schedule_id: string;
  session_name: string;
  session_date: string;
  session_time: string;
  status: ArboxBookingStatus;
  arbox_booking_id: string | null;
  error_message: string | null;
  requested_at: string;
  confirmed_at: string | null;
  updated_at: string;
}

function mapArboxBookingRow(row: RawArboxBookingRow): ArboxBookingRequestRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    customerPhone: row.customer_phone,
    arboxScheduleId: row.arbox_schedule_id,
    sessionName: row.session_name,
    sessionDate: row.session_date,
    sessionTime: row.session_time,
    status: row.status,
    arboxBookingId: row.arbox_booking_id,
    errorMessage: row.error_message,
    requestedAt: row.requested_at,
    confirmedAt: row.confirmed_at,
    updatedAt: row.updated_at,
  };
}

export function findActiveArboxBooking(
  conversationId: string,
  arboxScheduleId: string
): ArboxBookingRequestRecord | null {
  const row = db
    .prepare(
      `SELECT * FROM arbox_booking_requests
       WHERE conversation_id = ? AND arbox_schedule_id = ?
         AND status IN ('awaiting_confirmation', 'confirmed')
       ORDER BY id DESC LIMIT 1`
    )
    .get(conversationId, arboxScheduleId) as RawArboxBookingRow | undefined;
  return row ? mapArboxBookingRow(row) : null;
}

export function getLatestAwaitingArboxBooking(
  conversationId: string
): ArboxBookingRequestRecord | null {
  const row = db
    .prepare(
      `SELECT * FROM arbox_booking_requests
       WHERE conversation_id = ? AND status = 'awaiting_confirmation'
       ORDER BY id DESC LIMIT 1`
    )
    .get(conversationId) as RawArboxBookingRow | undefined;
  return row ? mapArboxBookingRow(row) : null;
}

export function createArboxBookingRequest(params: {
  conversationId: string;
  customerPhone: string;
  arboxScheduleId: string;
  sessionName: string;
  sessionDate: string;
  sessionTime: string;
  status?: ArboxBookingStatus;
}): ArboxBookingRequestRecord {
  const now = new Date().toISOString();
  const status = params.status ?? 'awaiting_confirmation';
  const res = db
    .prepare(
      `INSERT INTO arbox_booking_requests (
        conversation_id, customer_phone, arbox_schedule_id, session_name,
        session_date, session_time, status, arbox_booking_id, error_message,
        requested_at, confirmed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?)`
    )
    .run(
      params.conversationId,
      params.customerPhone,
      params.arboxScheduleId,
      params.sessionName,
      params.sessionDate,
      params.sessionTime,
      status,
      now,
      now
    );

  const row = db
    .prepare('SELECT * FROM arbox_booking_requests WHERE id = ?')
    .get(Number(res.lastInsertRowid)) as RawArboxBookingRow;
  return mapArboxBookingRow(row);
}

export function updateArboxBookingStatus(params: {
  id: number;
  status: ArboxBookingStatus;
  arboxBookingId?: string | null;
  errorMessage?: string | null;
}): ArboxBookingRequestRecord | null {
  const now = new Date().toISOString();
  const confirmedAt = params.status === 'confirmed' ? now : null;
  db.prepare(
    `UPDATE arbox_booking_requests
     SET status = ?,
         arbox_booking_id = COALESCE(?, arbox_booking_id),
         error_message = ?,
         confirmed_at = COALESCE(?, confirmed_at),
         updated_at = ?
     WHERE id = ?`
  ).run(
    params.status,
    params.arboxBookingId ?? null,
    params.errorMessage ? params.errorMessage.slice(0, 500) : null,
    confirmedAt,
    now,
    params.id
  );
  const row = db
    .prepare('SELECT * FROM arbox_booking_requests WHERE id = ?')
    .get(params.id) as RawArboxBookingRow | undefined;
  return row ? mapArboxBookingRow(row) : null;
}

export function listArboxBookingRequests(limit = 50): ArboxBookingRequestRecord[] {
  const safeLimit = Math.min(Math.max(limit, 1), 200);
  const rows = db
    .prepare(
      `SELECT * FROM arbox_booking_requests
       ORDER BY id DESC LIMIT ?`
    )
    .all(safeLimit) as RawArboxBookingRow[];
  return rows.map(mapArboxBookingRow);
}

// --- Arbox Payment Verification Storage (idempotent, parameterized, zero card secrets) ---

interface RawArboxPaymentRow {
  id: number;
  external_event_id: string;
  transaction_id: string | null;
  source: 'webhook' | 'polling';
  payment_status: ArboxPaymentStatus;
  booking_status: ArboxBookingSyncStatus;
  product_type: ArboxPaymentProductType;
  product_name: string | null;
  amount_nis: number | null;
  currency: string;
  customer_phone_raw: string | null;
  customer_phone_e164: string | null;
  customer_name: string | null;
  conversation_id: string | null;
  paid_at: string | null;
  confirmed_at: string | null;
  wa_confirmation_status: ArboxPaymentWaStatus;
  wa_message_id: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

function mapArboxPaymentRow(row: RawArboxPaymentRow): ArboxPaymentRecord {
  return {
    id: row.id,
    externalEventId: row.external_event_id,
    transactionId: row.transaction_id,
    source: row.source,
    paymentStatus: row.payment_status,
    bookingStatus: row.booking_status,
    productType: row.product_type,
    productName: row.product_name,
    amountNis: row.amount_nis,
    currency: row.currency,
    customerPhoneRaw: row.customer_phone_raw,
    customerPhoneE164: row.customer_phone_e164,
    customerName: row.customer_name,
    conversationId: row.conversation_id,
    paidAt: row.paid_at,
    confirmedAt: row.confirmed_at,
    waConfirmationStatus: row.wa_confirmation_status,
    waMessageId: row.wa_message_id,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getArboxPaymentById(id: number): ArboxPaymentRecord | null {
  const row = db
    .prepare('SELECT * FROM arbox_payments WHERE id = ?')
    .get(id) as RawArboxPaymentRow | undefined;
  return row ? mapArboxPaymentRow(row) : null;
}

export function findArboxPaymentByKeys(params: {
  externalEventId: string;
  transactionId?: string | null;
}): ArboxPaymentRecord | null {
  const byEvent = db
    .prepare('SELECT * FROM arbox_payments WHERE external_event_id = ? LIMIT 1')
    .get(params.externalEventId) as RawArboxPaymentRow | undefined;
  if (byEvent) return mapArboxPaymentRow(byEvent);

  if (params.transactionId) {
    const byTx = db
      .prepare('SELECT * FROM arbox_payments WHERE transaction_id = ? LIMIT 1')
      .get(params.transactionId) as RawArboxPaymentRow | undefined;
    if (byTx) return mapArboxPaymentRow(byTx);
  }
  return null;
}

export function insertArboxPayment(params: {
  externalEventId: string;
  transactionId: string | null;
  source: 'webhook' | 'polling';
  paymentStatus: ArboxPaymentStatus;
  bookingStatus: ArboxBookingSyncStatus;
  productType: ArboxPaymentProductType;
  productName: string | null;
  amountNis: number | null;
  currency: string;
  customerPhoneRaw: string | null;
  customerPhoneE164: string | null;
  customerName: string | null;
  conversationId: string | null;
  paidAt: string | null;
  confirmedAt: string | null;
  waConfirmationStatus: ArboxPaymentWaStatus;
  rawSummaryJson: string | null;
}): { inserted: boolean; record: ArboxPaymentRecord } {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO arbox_payments (
        external_event_id, transaction_id, source, payment_status, booking_status,
        product_type, product_name, amount_nis, currency,
        customer_phone_raw, customer_phone_e164, customer_name, conversation_id,
        paid_at, confirmed_at, wa_confirmation_status, raw_summary_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.externalEventId.slice(0, 180),
      params.transactionId ? params.transactionId.slice(0, 180) : null,
      params.source,
      params.paymentStatus,
      params.bookingStatus,
      params.productType,
      params.productName ? params.productName.slice(0, 200) : null,
      params.amountNis,
      (params.currency || 'ILS').slice(0, 10).toUpperCase(),
      params.customerPhoneRaw ? params.customerPhoneRaw.slice(0, 64) : null,
      params.customerPhoneE164 ? params.customerPhoneE164.slice(0, 24) : null,
      params.customerName ? params.customerName.slice(0, 120) : null,
      params.conversationId ? params.conversationId.slice(0, 160) : null,
      params.paidAt,
      params.confirmedAt,
      params.waConfirmationStatus,
      params.rawSummaryJson ? params.rawSummaryJson.slice(0, 1500) : null,
      now,
      now
    );

  const existing = findArboxPaymentByKeys({
    externalEventId: params.externalEventId,
    transactionId: params.transactionId,
  });
  if (!existing) {
    throw new Error('Failed to load inserted arbox_payments record');
  }
  return { inserted: result.changes > 0, record: existing };
}

export function updateArboxPaymentStatusFromEvent(params: {
  id: number;
  paymentStatus: ArboxPaymentStatus;
  bookingStatus: ArboxBookingSyncStatus;
  productType?: ArboxPaymentProductType;
  productName?: string | null;
  amountNis?: number | null;
  customerPhoneE164?: string | null;
  customerName?: string | null;
  conversationId?: string | null;
  paidAt?: string | null;
  confirmedAt?: string | null;
}): ArboxPaymentRecord | null {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE arbox_payments
     SET payment_status = ?,
         booking_status = CASE WHEN ? != 'none' THEN ? ELSE booking_status END,
         product_type = CASE WHEN ? IS NOT NULL AND ? != 'unknown' THEN ? ELSE product_type END,
         product_name = COALESCE(?, product_name),
         amount_nis = COALESCE(?, amount_nis),
         customer_phone_e164 = COALESCE(customer_phone_e164, ?),
         customer_name = COALESCE(customer_name, ?),
         conversation_id = COALESCE(conversation_id, ?),
         paid_at = COALESCE(paid_at, ?),
         confirmed_at = COALESCE(confirmed_at, ?),
         updated_at = ?
     WHERE id = ?`
  ).run(
    params.paymentStatus,
    params.bookingStatus,
    params.bookingStatus,
    params.productType ?? null,
    params.productType ?? null,
    params.productType ?? null,
    params.productName ? params.productName.slice(0, 200) : null,
    params.amountNis ?? null,
    params.customerPhoneE164 ?? null,
    params.customerName ? params.customerName.slice(0, 120) : null,
    params.conversationId ?? null,
    params.paidAt ?? null,
    params.confirmedAt ?? null,
    now,
    params.id
  );
  return getArboxPaymentById(params.id);
}

export function updateArboxPaymentWaStatus(params: {
  id: number;
  waConfirmationStatus: ArboxPaymentWaStatus;
  waMessageId?: string | null;
  errorMessage?: string | null;
  conversationId?: string | null;
}): ArboxPaymentRecord | null {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE arbox_payments
     SET wa_confirmation_status = ?,
         wa_message_id = COALESCE(?, wa_message_id),
         error_message = ?,
         conversation_id = COALESCE(conversation_id, ?),
         updated_at = ?
     WHERE id = ?`
  ).run(
    params.waConfirmationStatus,
    params.waMessageId ?? null,
    params.errorMessage ? params.errorMessage.slice(0, 400) : null,
    params.conversationId ?? null,
    now,
    params.id
  );
  return getArboxPaymentById(params.id);
}

export function listArboxPayments(limit = 50): ArboxPaymentRecord[] {
  const safeLimit = Math.min(Math.max(limit, 1), 200);
  const rows = db
    .prepare('SELECT * FROM arbox_payments ORDER BY id DESC LIMIT ?')
    .all(safeLimit) as RawArboxPaymentRow[];
  return rows.map(mapArboxPaymentRow);
}

export function getArboxPaymentCounts(): {
  total: number;
  succeeded: number;
  pending: number;
  failed: number;
  confirmedWaSent: number;
  needsReview: number;
  waErrors: number;
  lastPaymentAt: string | null;
} {
  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN payment_status = 'succeeded' THEN 1 ELSE 0 END) AS succeeded,
         SUM(CASE WHEN payment_status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN payment_status = 'failed' THEN 1 ELSE 0 END) AS failed,
         SUM(CASE WHEN wa_confirmation_status = 'sent' THEN 1 ELSE 0 END) AS confirmed_wa_sent,
         SUM(CASE WHEN wa_confirmation_status = 'needs_review' THEN 1 ELSE 0 END) AS needs_review,
         SUM(CASE WHEN wa_confirmation_status = 'failed' THEN 1 ELSE 0 END) AS wa_errors,
         MAX(COALESCE(paid_at, created_at)) AS last_payment_at
       FROM arbox_payments`
    )
    .get() as {
    total: number;
    succeeded: number | null;
    pending: number | null;
    failed: number | null;
    confirmed_wa_sent: number | null;
    needs_review: number | null;
    wa_errors: number | null;
    last_payment_at: string | null;
  };
  return {
    total: row.total ?? 0,
    succeeded: row.succeeded ?? 0,
    pending: row.pending ?? 0,
    failed: row.failed ?? 0,
    confirmedWaSent: row.confirmed_wa_sent ?? 0,
    needsReview: row.needs_review ?? 0,
    waErrors: row.wa_errors ?? 0,
    lastPaymentAt: row.last_payment_at ?? null,
  };
}

/**
 * Deterministic phone match ONLY — never guesses!
 * Matches conversations strictly by normalized E.164 digits (`+972...` / `972...`).
 * Returns `ambiguous: true` if more than one distinct conversation matches.
 */
export function findDeterministicCustomerByPhone(e164Phone: string): {
  matched: boolean;
  ambiguous: boolean;
  conversationId: string | null;
  customerName: string | null;
  source: 'conversation' | 'customer' | null;
} {
  const digits = normalizePhoneNumber(e164Phone);
  if (!digits) {
    return { matched: false, ambiguous: false, conversationId: null, customerName: null, source: null };
  }

  const convRows = db
    .prepare('SELECT id, phone, contact_name FROM conversations')
    .all() as Array<{ id: string; phone: string; contact_name: string }>;

  const matchingConvs = convRows.filter((r) => normalizePhoneNumber(r.phone) === digits);
  if (matchingConvs.length === 1) {
    return {
      matched: true,
      ambiguous: false,
      conversationId: matchingConvs[0].id,
      customerName: matchingConvs[0].contact_name || null,
      source: 'conversation',
    };
  }
  if (matchingConvs.length > 1) {
    return {
      matched: false,
      ambiguous: true,
      conversationId: null,
      customerName: null,
      source: null,
    };
  }

  const bookingRows = db
    .prepare('SELECT DISTINCT conversation_id, customer_phone FROM arbox_booking_requests')
    .all() as Array<{ conversation_id: string; customer_phone: string }>;
  const matchingBookings = bookingRows.filter(
    (b) => normalizePhoneNumber(b.customer_phone) === digits
  );
  if (matchingBookings.length === 1) {
    return {
      matched: true,
      ambiguous: false,
      conversationId: matchingBookings[0].conversation_id,
      customerName: null,
      source: 'customer',
    };
  }
  if (matchingBookings.length > 1) {
    return {
      matched: false,
      ambiguous: true,
      conversationId: null,
      customerName: null,
      source: null,
    };
  }

  return { matched: false, ambiguous: false, conversationId: null, customerName: null, source: null };
}

export { ARBOX_DEFAULT_BASE_URL };

// --- Durable Message Lifecycle & Pipeline Health ---

export function updateMessageProcessingStatus(
  messageId: string,
  status: MessageProcessingStatus,
  options?: { error?: string | null; incrementAttempt?: boolean }
): void {
  if (!messageId) return;
  const now = new Date().toISOString();
  const isTerminal =
    status === 'processed' ||
    status === 'sent' ||
    status === 'failed' ||
    status === 'skipped_manual' ||
    status === 'skipped_blocked' ||
    status === 'skipped_inactive' ||
    status === 'skipped_unsupported';
  const errText = options?.error ? options.error.slice(0, 400) : null;
  const inc = options?.incrementAttempt ? 1 : 0;

  db.prepare(
    `UPDATE messages
     SET processing_status = ?,
         processing_error = ?,
         processing_attempts = processing_attempts + ?,
         processed_at = CASE WHEN ? = 1 THEN COALESCE(processed_at, ?) ELSE processed_at END,
         status_updated_at = ?
     WHERE id = ?`
  ).run(status, errText, inc, isTerminal ? 1 : 0, now, now, messageId);
}

export function getMessageProcessingStatus(messageId: string): MessageProcessingStatus | null {
  const row = db
    .prepare('SELECT processing_status FROM messages WHERE id = ?')
    .get(messageId) as { processing_status: MessageProcessingStatus | null } | undefined;
  return row?.processing_status ?? null;
}

export function hasOutboundReplyAfter(conversationId: string, afterCreatedAt: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 FROM messages
       WHERE conversation_id = ? AND direction = 'outbound' AND created_at >= ?
       LIMIT 1`
    )
    .get(conversationId, afterCreatedAt);
  return Boolean(row);
}

export interface UnfinishedInboundMessageRow {
  id: string;
  waMessageId: string | null;
  conversationId: string;
  phone: string;
  contactName: string;
  content: string;
  processingStatus: MessageProcessingStatus;
  processingAttempts: number;
  createdAt: string;
}

export function listUnfinishedInboundMessages(
  maxAgeMinutes = 10,
  limit = 20
): UnfinishedInboundMessageRow[] {
  const cutoffIso = new Date(Date.now() - Math.max(1, maxAgeMinutes) * 60_000).toISOString();
  const rows = db
    .prepare(
      `SELECT
         m.id,
         m.wa_message_id,
         m.conversation_id,
         c.phone,
         c.contact_name,
         m.content,
         m.processing_status,
         m.processing_attempts,
         m.created_at
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.direction = 'inbound'
         AND m.sender_type = 'trainee'
         AND m.processing_status IN ('received', 'processing', 'send_pending')
         AND m.processing_attempts < 3
         AND m.created_at >= ?
         AND c.manual_takeover = 0
       ORDER BY m.created_at ASC, m.rowid ASC
       LIMIT ?`
    )
    .all(cutoffIso, Math.min(Math.max(1, limit), 100)) as Array<{
    id: string;
    wa_message_id: string | null;
    conversation_id: string;
    phone: string;
    contact_name: string;
    content: string;
    processing_status: MessageProcessingStatus;
    processing_attempts: number;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    waMessageId: r.wa_message_id,
    conversationId: r.conversation_id,
    phone: r.phone,
    contactName: r.contact_name || r.phone,
    content: r.content,
    processingStatus: r.processing_status,
    processingAttempts: r.processing_attempts,
    createdAt: r.created_at,
  }));
}

export interface PipelineHealthStats {
  activeManualTakeoverCount: number;
  totalConversationsCount: number;
  unfinishedMessagesCount: number;
  failedMessagesCount: number;
  skippedManualInboundLast24h: number;
  stuckProcessingCount: number;
  lastInboundCreatedAt: string | null;
  lastOutboundCreatedAt: string | null;
}

export function getPipelineHealthStats(): PipelineHealthStats {
  const dayAgoIso = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const stuckCutoffIso = new Date(Date.now() - 60_000).toISOString();

  const convCounts = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN manual_takeover = 1 THEN 1 ELSE 0 END), 0) AS manual
       FROM conversations`
    )
    .get() as { total: number; manual: number };

  const msgCounts = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'inbound' AND processing_status IN ('received', 'processing', 'send_pending') THEN 1 ELSE 0 END), 0) AS unfinished,
         COALESCE(SUM(CASE WHEN processing_status = 'failed' AND created_at >= ? THEN 1 ELSE 0 END), 0) AS failed_24h,
         COALESCE(SUM(CASE WHEN direction = 'inbound' AND processing_status = 'skipped_manual' AND created_at >= ? THEN 1 ELSE 0 END), 0) AS skipped_manual_24h,
         COALESCE(SUM(CASE WHEN direction = 'inbound' AND processing_status = 'processing' AND COALESCE(status_updated_at, created_at) < ? THEN 1 ELSE 0 END), 0) AS stuck_processing
       FROM messages`
    )
    .get(dayAgoIso, dayAgoIso, stuckCutoffIso) as {
    unfinished: number;
    failed_24h: number;
    skipped_manual_24h: number;
    stuck_processing: number;
  };

  const lastIn = db
    .prepare(
      `SELECT created_at FROM messages WHERE direction = 'inbound' ORDER BY created_at DESC, rowid DESC LIMIT 1`
    )
    .get() as { created_at: string } | undefined;

  const lastOut = db
    .prepare(
      `SELECT created_at FROM messages WHERE direction = 'outbound' ORDER BY created_at DESC, rowid DESC LIMIT 1`
    )
    .get() as { created_at: string } | undefined;

  return {
    activeManualTakeoverCount: convCounts.manual,
    totalConversationsCount: convCounts.total,
    unfinishedMessagesCount: msgCounts.unfinished,
    failedMessagesCount: msgCounts.failed_24h,
    skippedManualInboundLast24h: msgCounts.skipped_manual_24h,
    stuckProcessingCount: msgCounts.stuck_processing,
    lastInboundCreatedAt: lastIn?.created_at ?? null,
    lastOutboundCreatedAt: lastOut?.created_at ?? null,
  };
}

/**
 * Safely prunes old transient/operational telemetry rows to keep SQLite compact and fast.
 * NEVER touches customers, leads, conversations, messages, settings, or backups.
 */
export function pruneOldTransientRecords(options?: {
  processedWaDays?: number;
  activityLogsDays?: number;
  metricsDays?: number;
}): {
  processedWaDeleted: number;
  activityLogsDeleted: number;
  metricsDeleted: number;
} {
  const processedWaDays = Math.max(7, options?.processedWaDays ?? 14);
  const activityLogsDays = Math.max(14, options?.activityLogsDays ?? 45);
  const metricsDays = Math.max(14, options?.metricsDays ?? 45);

  const now = Date.now();
  const waCutoff = new Date(now - processedWaDays * 86_400_000).toISOString();
  const logsCutoff = new Date(now - activityLogsDays * 86_400_000).toISOString();
  const metricsCutoff = new Date(now - metricsDays * 86_400_000).toISOString();

  let processedWaDeleted = 0;
  let activityLogsDeleted = 0;
  let metricsDeleted = 0;

  try {
    processedWaDeleted = db
      .prepare('DELETE FROM processed_wa_messages WHERE processed_at < ?')
      .run(waCutoff).changes;
  } catch {
    // Non-fatal
  }
  try {
    activityLogsDeleted = db
      .prepare('DELETE FROM activity_logs WHERE created_at < ?')
      .run(logsCutoff).changes;
  } catch {
    // Non-fatal
  }
  try {
    metricsDeleted = db
      .prepare('DELETE FROM bot_response_metrics WHERE created_at < ?')
      .run(metricsCutoff).changes;
  } catch {
    // Non-fatal
  }

  return { processedWaDeleted, activityLogsDeleted, metricsDeleted };
}

/**
 * Safely checkpoints WAL and closes the main SQLite database handle during graceful shutdown.
 * Idempotent and never throws if the handle is already closed.
 */
export function closeDatabaseSafely(): void {
  try {
    if (db.open) {
      db.pragma('wal_checkpoint(PASSIVE)');
      db.close();
    }
  } catch {
    // Non-fatal during shutdown
  }
}

