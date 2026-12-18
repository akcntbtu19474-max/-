import fs from 'node:fs';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { DB_PATH, ensureDataDirectory } from './config.ts';
import { eventBus } from './eventBus.ts';
import type {
  ActivityCategory,
  ActivityLevel,
  ActivityLogEntry,
  BotSettings,
  ChatMessage,
  ConversationSummary,
  MessageDirection,
  MessageSenderType,
} from '../shared/types.ts';

ensureDataDirectory();

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

try {
  fs.chmodSync(DB_PATH, 0o600);
} catch {
  // Ignore if filesystem does not support chmod
}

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
`);

const existingSettings = db
  .prepare('SELECT id FROM bot_settings WHERE id = 1')
  .get() as { id: number } | undefined;

if (!existingSettings) {
  db.prepare(
    `INSERT INTO bot_settings (
      id, is_active, bot_name, personality, system_instructions,
      business_info, pricing_info, working_hours, updated_at
    ) VALUES (1, 0, '', '', '', '', '', '', ?)`
  ).run(new Date().toISOString());
}

interface RawSettingsRow {
  is_active: number;
  bot_name: string;
  personality: string;
  system_instructions: string;
  business_info: string;
  pricing_info: string;
  working_hours: string;
  updated_at: string;
}

export function getBotSettings(): BotSettings {
  const row = db
    .prepare(
      `SELECT is_active, bot_name, personality, system_instructions,
              business_info, pricing_info, working_hours, updated_at
       FROM bot_settings WHERE id = 1`
    )
    .get() as RawSettingsRow;

  return {
    isActive: row.is_active === 1,
    botName: row.bot_name,
    personality: row.personality,
    systemInstructions: row.system_instructions,
    businessInfo: row.business_info,
    pricingInfo: row.pricing_info,
    workingHours: row.working_hours,
    updatedAt: row.updated_at,
  };
}

export function updateBotSettings(
  input: Omit<BotSettings, 'updatedAt'>
): BotSettings {
  const updatedAt = new Date().toISOString();
  db.prepare(
    `UPDATE bot_settings
     SET is_active = ?,
         bot_name = ?,
         personality = ?,
         system_instructions = ?,
         business_info = ?,
         pricing_info = ?,
         working_hours = ?,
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
    updatedAt
  );

  const saved = getBotSettings();
  eventBus.publish({ type: 'settings_updated', payload: saved });
  return saved;
}

export function hasProcessedWaMessage(waMessageId: string): boolean {
  const row = db
    .prepare('SELECT 1 FROM processed_wa_messages WHERE wa_message_id = ?')
    .get(waMessageId);
  return Boolean(row);
}

export function markWaMessageProcessed(waMessageId: string): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO processed_wa_messages (wa_message_id, processed_at)
       VALUES (?, ?)`
    )
    .run(waMessageId, new Date().toISOString());
  return result.changes > 0;
}

export function upsertConversation(params: {
  id: string;
  phone: string;
  contactName: string;
  lastMessageAt?: string;
}): ConversationSummary {
  const now = params.lastMessageAt || new Date().toISOString();
  const existing = db
    .prepare('SELECT id, contact_name FROM conversations WHERE id = ?')
    .get(params.id) as { id: string; contact_name: string } | undefined;

  if (!existing) {
    db.prepare(
      `INSERT INTO conversations (id, phone, contact_name, manual_takeover, last_message_at, created_at)
       VALUES (?, ?, ?, 0, ?, ?)`
    ).run(params.id, params.phone, params.contactName, now, now);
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
    ).run(params.phone, resolvedName, now, params.id);
  }

  const summary = getConversationById(params.id)!;
  eventBus.publish({ type: 'conversation_updated', payload: summary });
  return summary;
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
        (SELECT content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_text,
        (SELECT direction FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_direction,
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

  return {
    id: row.id,
    phone: row.phone,
    contactName: row.contact_name || row.phone,
    manualTakeover: row.manual_takeover === 1,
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
      (SELECT content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_text,
      (SELECT direction FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_direction,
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

  return rows.map((row) => ({
    id: row.id,
    phone: row.phone,
    contactName: row.contact_name || row.phone,
    manualTakeover: row.manual_takeover === 1,
    lastMessageAt: row.last_message_at,
    lastMessageText: row.last_message_text,
    lastMessageDirection: row.last_message_direction,
    messageCount: row.message_count,
    createdAt: row.created_at,
  }));
}

export function insertMessage(params: {
  waMessageId?: string | null;
  conversationId: string;
  direction: MessageDirection;
  senderType: MessageSenderType;
  content: string;
  createdAt?: string;
}): ChatMessage | null {
  const id = crypto.randomUUID();
  const createdAt = params.createdAt || new Date().toISOString();
  const waMsgId = params.waMessageId || null;

  try {
    db.prepare(
      `INSERT INTO messages (id, wa_message_id, conversation_id, direction, sender_type, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      waMsgId,
      params.conversationId,
      params.direction,
      params.senderType,
      params.content,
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
       ORDER BY created_at ASC, rowid ASC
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

  return rows.map((row) => ({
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
  limit = 16
): ChatMessage[] {
  const rows = db
    .prepare(
      `SELECT id, wa_message_id, conversation_id, direction, sender_type, content, created_at
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at DESC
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
  const errorRow = db
    .prepare("SELECT COUNT(*) AS count FROM activity_logs WHERE level = 'error'")
    .get() as { count: number };

  return {
    receivedMessages: receivedRow.count,
    sentMessages: sentRow.count,
    activeConversations: convRow.count,
    manualTakeoverCount: manualRow.count,
    errorCount: errorRow.count,
  };
}
