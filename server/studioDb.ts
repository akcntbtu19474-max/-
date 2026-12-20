import { db } from './db.ts';
import { formatInternationalPhoneE164, normalizePhoneNumber } from './phone.ts';
import { STUDIO_LOCATION, STUDIO_MAPS_URL, STUDIO_NAME } from './studioKnowledge.ts';
import type {
  AnalyticsDailyPoint,
  AnalyticsHourlyPoint,
  AnalyticsSummary,
  AnalyticsTopicCount,
  BotResponseMetricRecord,
  CustomerRecord,
  CustomerStatus,
  LeadRecord,
  LeadStatus,
  MessageTemplateRecord,
  TaskNoteRecord,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  TemplateCategory,
  TemplateSendLogRecord,
  TrialPaymentStatus,
  TrialSessionRecord,
  TrialStatus,
} from '../shared/types.ts';

// Additive schema migrations — never touches existing conversations, messages, handoff_alerts, or wa_auth.db
db.exec(`
  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    email TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'trial', 'vip', 'paused')),
    notes TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    conversation_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
  CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'WhatsApp',
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'trial_offered', 'trial_booked', 'converted', 'lost')),
    interest_note TEXT NOT NULL DEFAULT '',
    assigned_to TEXT NOT NULL DEFAULT '',
    follow_up_at TEXT,
    conversation_id TEXT,
    converted_customer_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
  CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);

  CREATE TABLE IF NOT EXISTS trial_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER,
    customer_id INTEGER,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    class_name TEXT NOT NULL DEFAULT '',
    session_date TEXT NOT NULL,
    session_time TEXT NOT NULL,
    price_nis INTEGER NOT NULL DEFAULT 50,
    status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'scheduled', 'completed', 'no_show', 'cancelled')),
    payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'paid', 'waived', 'refunded')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_trials_date ON trial_sessions(session_date DESC);
  CREATE INDEX IF NOT EXISTS idx_trials_status ON trial_sessions(status);

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    assignee TEXT NOT NULL DEFAULT '',
    due_date TEXT,
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed')),
    related_conversation_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_tasks_status_due ON tasks(status, due_date);

  CREATE TABLE IF NOT EXISTS task_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL,
    author TEXT NOT NULL DEFAULT 'צוות הסטודיו',
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS message_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN (
      'initial_inquiry', 'trial_workout', 'pricing', 'schedule', 'location',
      'class_reminder', 'lead_followup', 'post_trial_thanks', 'welcome_member', 'class_change'
    )),
    content TEXT NOT NULL,
    variables_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS template_send_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id INTEGER,
    template_name TEXT,
    conversation_id TEXT NOT NULL,
    target_phone TEXT NOT NULL,
    rendered_content TEXT NOT NULL,
    wa_message_id TEXT,
    status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
    error_message TEXT,
    request_key TEXT NOT NULL UNIQUE,
    sent_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_template_logs_sent ON template_send_logs(sent_at DESC);

  CREATE TABLE IF NOT EXISTS bot_response_metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL,
    response_source TEXT NOT NULL,
    intent TEXT NOT NULL DEFAULT '',
    model_used TEXT NOT NULL DEFAULT '',
    end_to_end_ms INTEGER NOT NULL DEFAULT 0,
    gemini_ms INTEGER NOT NULL DEFAULT 0,
    fallback_used INTEGER NOT NULL DEFAULT 0,
    unanswered_flag INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_bot_metrics_created ON bot_response_metrics(created_at DESC);
`);

export const ALLOWED_TEMPLATE_VARIABLES = ['name', 'date', 'time', 'className', 'link'] as const;

export function extractTemplateVariables(content: string): string[] {
  const found = new Set<string>();
  const re = /\{(name|date|time|className|link)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    found.add(match[1]);
  }
  return Array.from(found);
}

export function renderTemplateContent(
  content: string,
  vars: Record<string, string | undefined>
): string {
  return content.replace(/\{(name|date|time|className|link)\}/g, (full, key: string) => {
    const val = vars[key];
    return typeof val === 'string' && val.trim() ? val.trim() : full;
  });
}

// Seed the 10 starter Hebrew studio message templates ONLY if table is empty
function seedStarterTemplatesIfEmpty(): void {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM message_templates').get() as { cnt: number };
  if (row.cnt > 0) return;

  const now = new Date().toISOString();
  const starters: Array<{ name: string; category: TemplateCategory; content: string }> = [
    {
      name: 'פנייה ראשונית ללקוח חדש',
      category: 'initial_inquiry',
      content: `היי {name}! איזה כיף שפנית ל-${STUDIO_NAME} 💪 נשמח לעזור לך להתחיל להתאמן בסטודיו שלנו (${STUDIO_LOCATION.address}). רוצה לשמוע על אימון ניסיון או לקבל את מערכת השעות?`,
    },
    {
      name: 'הזמנה לאימון ניסיון (50 ₪)',
      category: 'trial_workout',
      content: `היי {name}, אפשר להתחיל באימון ניסיון חד-פעמי ב-${STUDIO_NAME} בעלות 50 ₪ בלבד! האימונים שלנו כוללים פונקציונלי, כוח, פילאטיס וקיקבוקס. איזה יום ואימון הכי מתאימים לך?`,
    },
    {
      name: 'מחירון הסטודיו',
      category: 'pricing',
      content: `היי {name}, הנה מחירון ${STUDIO_NAME}:\n• מנוי חודשי: 410 ₪ לחודש\n• מנוי תלת-חודשי: 385 ₪ לחודש\n• מנוי חצי-שנתי: 360 ₪ לחודש\n• מנוי שנתי: 335 ₪ לחודש\n• כרטיסיית 10 כניסות: 450 ₪ (תוקף 3 חודשים)\n• אימון ניסיון: 50 ₪\nכל המנויים ללא הגבלה (UNLIMITED) בהוראת קבע שאינה תופסת מסגרת.`,
    },
    {
      name: 'קישור למערכת שעות',
      category: 'schedule',
      content: `היי {name}, אימון הקרוב שנשמח להציע לך: {className} בתאריך {date} בשעה {time}. לפרטים נוספים או שריון מול הצוות פשוט השיבו להודעה!`,
    },
    {
      name: 'כתובת וניווט לסטודיו',
      category: 'location',
      content: `מחכים לך ב-${STUDIO_NAME}! 📍\nכתובת: ${STUDIO_LOCATION.address}\nקישור לניווט: ${STUDIO_MAPS_URL}`,
    },
    {
      name: 'תזכורת לאימון',
      category: 'class_reminder',
      content: `היי {name}, תזכורת חמה לאימון {className} ב-${STUDIO_NAME} בתאריך {date} בשעה {time}. כדאי להגיע כ-10 דקות לפני ולהביא בקבוק מים ומגבת 💪`,
    },
    {
      name: 'מעקב אחרי ליד',
      category: 'lead_followup',
      content: `היי {name}, רצינו לבדוק אם עדיין רלוונטי לך להתנסות ב-${STUDIO_NAME}? נשמח לתאם עבורך אימון ניסיון בעלות 50 ₪ בשעה שנוחה לך 😊`,
    },
    {
      name: 'תודה אחרי אימון ניסיון',
      category: 'post_trial_thanks',
      content: `היי {name}, היה לנו כיף לארח אותך היום באימון {className} ב-${STUDIO_NAME}! איך היה לך? אם תרצה שנמשיך יחד במסלול שמתאים לך, אנחנו כאן לכל שאלה 🙌`,
    },
    {
      name: 'ברוכים הבאים למתאמן חדש',
      category: 'welcome_member',
      content: `ברוכים הבאים למשפחת ${STUDIO_NAME}, {name}! 🎉 שמחים שהצטרפת אלינו ב${STUDIO_LOCATION.address}. לפרטים והשלמת פרטים: {link}`,
    },
    {
      name: 'עדכון על שינוי או ביטול אימון',
      category: 'class_change',
      content: `היי {name}, עדכון חשוב מ-${STUDIO_NAME}: חל שינוי באימון {className} שתוכנן לתאריך {date} בשעה {time}. {link} נשמח לעזור בתיאום מועד חלופי.`,
    },
  ];

  const stmt = db.prepare(`
    INSERT INTO message_templates (name, category, content, variables_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const item of starters) {
      stmt.run(
        item.name,
        item.category,
        item.content,
        JSON.stringify(extractTemplateVariables(item.content)),
        now,
        now
      );
    }
  });
  tx();
}

seedStarterTemplatesIfEmpty();

function safeNormalizePhone(raw: string): string {
  const norm = normalizePhoneNumber(raw);
  if (norm) return formatInternationalPhoneE164(norm) ?? norm;
  return raw.trim();
}

function safeJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function getIsraelTodayDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

// --- Customers (CRM) ---

function mapCustomerRow(row: Record<string, unknown>): CustomerRecord {
  return {
    id: Number(row.id),
    fullName: String(row.full_name || ''),
    phone: String(row.phone || ''),
    email: row.email ? String(row.email) : null,
    status: String(row.status || 'active') as CustomerStatus,
    notes: String(row.notes || ''),
    tags: safeJsonArray(row.tags_json as string),
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listCustomers(params?: {
  search?: string;
  status?: CustomerStatus | 'all';
}): CustomerRecord[] {
  const conditions: string[] = [];
  const args: unknown[] = [];

  if (params?.status && params.status !== 'all') {
    conditions.push('status = ?');
    args.push(params.status);
  }
  if (params?.search?.trim()) {
    const like = `%${params.search.trim()}%`;
    conditions.push('(full_name LIKE ? OR phone LIKE ? OR email LIKE ? OR notes LIKE ? OR tags_json LIKE ?)');
    args.push(like, like, like, like, like);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM customers ${where} ORDER BY updated_at DESC, id DESC LIMIT 500`)
    .all(...args) as Array<Record<string, unknown>>;
  return rows.map(mapCustomerRow);
}

export function getCustomerById(id: number): CustomerRecord | null {
  const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapCustomerRow(row) : null;
}

export function createCustomer(input: {
  fullName: string;
  phone: string;
  email?: string | null;
  status?: CustomerStatus;
  notes?: string;
  tags?: string[];
  conversationId?: string | null;
}): CustomerRecord {
  const now = new Date().toISOString();
  const phone = safeNormalizePhone(input.phone);
  if (!phone) throw new Error('מספר טלפון הוא שדה חובה.');
  const fullName = input.fullName.trim();
  if (!fullName) throw new Error('שם מלא הוא שדה חובה.');

  const status: CustomerStatus = input.status ?? 'active';
  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => t.trim()).filter(Boolean).slice(0, 12)
    : [];

  const result = db
    .prepare(
      `INSERT INTO customers (full_name, phone, email, status, notes, tags_json, conversation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      fullName.slice(0, 120),
      phone,
      input.email?.trim() ? input.email.trim().slice(0, 160) : null,
      status,
      (input.notes ?? '').trim().slice(0, 2000),
      JSON.stringify(tags),
      input.conversationId?.trim() || null,
      now,
      now
    );

  return getCustomerById(Number(result.lastInsertRowid))!;
}

export function updateCustomer(
  id: number,
  input: Partial<{
    fullName: string;
    phone: string;
    email: string | null;
    status: CustomerStatus;
    notes: string;
    tags: string[];
    conversationId: string | null;
  }>
): CustomerRecord | null {
  const existing = getCustomerById(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextPhone = input.phone !== undefined ? safeNormalizePhone(input.phone) : existing.phone;
  const nextName = input.fullName !== undefined ? input.fullName.trim().slice(0, 120) : existing.fullName;
  if (!nextName) throw new Error('שם מלא אינו יכול להיות ריק.');
  if (!nextPhone) throw new Error('מספר טלפון אינו יכול להיות ריק.');

  const nextTags =
    input.tags !== undefined
      ? input.tags.map((t) => t.trim()).filter(Boolean).slice(0, 12)
      : existing.tags;

  db.prepare(
    `UPDATE customers
     SET full_name = ?, phone = ?, email = ?, status = ?, notes = ?, tags_json = ?, conversation_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextName,
    nextPhone,
    input.email !== undefined ? (input.email?.trim() || null) : existing.email,
    input.status ?? existing.status,
    input.notes !== undefined ? input.notes.trim().slice(0, 2000) : existing.notes,
    JSON.stringify(nextTags),
    input.conversationId !== undefined ? (input.conversationId?.trim() || null) : existing.conversationId,
    now,
    id
  );

  return getCustomerById(id);
}

export function deleteCustomer(id: number): boolean {
  const info = db.prepare('DELETE FROM customers WHERE id = ?').run(id);
  return info.changes > 0;
}

export function importCustomersFromConversations(): { imported: number; skipped: number } {
  const convRows = db
    .prepare('SELECT id, phone, contact_name, created_at FROM conversations')
    .all() as Array<{ id: string; phone: string; contact_name: string; created_at: string }>;

  let imported = 0;
  let skipped = 0;
  const now = new Date().toISOString();

  const checkStmt = db.prepare('SELECT id FROM customers WHERE phone = ? OR conversation_id = ?');
  const insertStmt = db.prepare(
    `INSERT INTO customers (full_name, phone, email, status, notes, tags_json, conversation_id, created_at, updated_at)
     VALUES (?, ?, NULL, 'trial', 'יובא אוטומטית משיחת WhatsApp קיימת', '["WhatsApp"]', ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    for (const c of convRows) {
      const normalized = safeNormalizePhone(c.phone);
      if (!normalized) {
        skipped += 1;
        continue;
      }
      const existing = checkStmt.get(normalized, c.id);
      if (existing) {
        skipped += 1;
        continue;
      }
      const displayName = c.contact_name?.trim() || normalized;
      insertStmt.run(displayName, normalized, c.id, c.created_at || now, now);
      imported += 1;
    }
  });
  tx();
  return { imported, skipped };
}

// --- Leads & Sales Pipeline ---

function mapLeadRow(row: Record<string, unknown>): LeadRecord {
  return {
    id: Number(row.id),
    fullName: String(row.full_name || ''),
    phone: String(row.phone || ''),
    source: String(row.source || 'WhatsApp'),
    status: String(row.status || 'new') as LeadStatus,
    interestNote: String(row.interest_note || ''),
    assignedTo: String(row.assigned_to || ''),
    followUpAt: row.follow_up_at ? String(row.follow_up_at) : null,
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    convertedCustomerId: row.converted_customer_id ? Number(row.converted_customer_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listLeads(params?: {
  search?: string;
  status?: LeadStatus | 'all';
}): LeadRecord[] {
  const conditions: string[] = [];
  const args: unknown[] = [];

  if (params?.status && params.status !== 'all') {
    conditions.push('status = ?');
    args.push(params.status);
  }
  if (params?.search?.trim()) {
    const like = `%${params.search.trim()}%`;
    conditions.push('(full_name LIKE ? OR phone LIKE ? OR source LIKE ? OR interest_note LIKE ? OR assigned_to LIKE ?)');
    args.push(like, like, like, like, like);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM leads ${where} ORDER BY updated_at DESC, id DESC LIMIT 500`)
    .all(...args) as Array<Record<string, unknown>>;
  return rows.map(mapLeadRow);
}

export function getLeadById(id: number): LeadRecord | null {
  const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapLeadRow(row) : null;
}

export function createLead(input: {
  fullName: string;
  phone: string;
  source?: string;
  status?: LeadStatus;
  interestNote?: string;
  assignedTo?: string;
  followUpAt?: string | null;
  conversationId?: string | null;
}): LeadRecord {
  const now = new Date().toISOString();
  const fullName = input.fullName.trim();
  const phone = safeNormalizePhone(input.phone);
  if (!fullName) throw new Error('שם הליד הוא שדה חובה.');
  if (!phone) throw new Error('מספר טלפון הוא שדה חובה.');

  const result = db
    .prepare(
      `INSERT INTO leads (full_name, phone, source, status, interest_note, assigned_to, follow_up_at, conversation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      fullName.slice(0, 120),
      phone,
      (input.source?.trim() || 'WhatsApp').slice(0, 60),
      input.status ?? 'new',
      (input.interestNote ?? '').trim().slice(0, 1500),
      (input.assignedTo ?? '').trim().slice(0, 80),
      input.followUpAt?.trim() || null,
      input.conversationId?.trim() || null,
      now,
      now
    );

  return getLeadById(Number(result.lastInsertRowid))!;
}

export function updateLead(
  id: number,
  input: Partial<{
    fullName: string;
    phone: string;
    source: string;
    status: LeadStatus;
    interestNote: string;
    assignedTo: string;
    followUpAt: string | null;
    conversationId: string | null;
  }>
): LeadRecord | null {
  const existing = getLeadById(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextName = input.fullName !== undefined ? input.fullName.trim().slice(0, 120) : existing.fullName;
  const nextPhone = input.phone !== undefined ? safeNormalizePhone(input.phone) : existing.phone;
  if (!nextName || !nextPhone) throw new Error('שם וטלפון הם שדות חובה.');

  db.prepare(
    `UPDATE leads
     SET full_name = ?, phone = ?, source = ?, status = ?, interest_note = ?, assigned_to = ?, follow_up_at = ?, conversation_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextName,
    nextPhone,
    input.source !== undefined ? (input.source.trim() || 'WhatsApp').slice(0, 60) : existing.source,
    input.status ?? existing.status,
    input.interestNote !== undefined ? input.interestNote.trim().slice(0, 1500) : existing.interestNote,
    input.assignedTo !== undefined ? input.assignedTo.trim().slice(0, 80) : existing.assignedTo,
    input.followUpAt !== undefined ? (input.followUpAt?.trim() || null) : existing.followUpAt,
    input.conversationId !== undefined ? (input.conversationId?.trim() || null) : existing.conversationId,
    now,
    id
  );

  return getLeadById(id);
}

export function deleteLead(id: number): boolean {
  const info = db.prepare('DELETE FROM leads WHERE id = ?').run(id);
  return info.changes > 0;
}

export function convertLeadToCustomer(leadId: number): { lead: LeadRecord; customer: CustomerRecord } {
  const lead = getLeadById(leadId);
  if (!lead) throw new Error('הליד לא נמצא.');

  const existingCustomerRow = db
    .prepare('SELECT * FROM customers WHERE phone = ?')
    .get(lead.phone) as Record<string, unknown> | undefined;

  let customer: CustomerRecord;
  if (existingCustomerRow) {
    customer = updateCustomer(Number(existingCustomerRow.id), {
      status: 'active',
      conversationId: lead.conversationId ?? (existingCustomerRow.conversation_id ? String(existingCustomerRow.conversation_id) : null),
    })!;
  } else {
    customer = createCustomer({
      fullName: lead.fullName,
      phone: lead.phone,
      status: 'active',
      notes: lead.interestNote ? `הומר מליד (${lead.source}): ${lead.interestNote}` : `הומר מליד (${lead.source})`,
      tags: ['הומר מליד', lead.source],
      conversationId: lead.conversationId,
    });
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE leads SET status = 'converted', converted_customer_id = ?, updated_at = ? WHERE id = ?`
  ).run(customer.id, now, leadId);

  return { lead: getLeadById(leadId)!, customer };
}

// --- Trial Sessions ---

function mapTrialRow(row: Record<string, unknown>): TrialSessionRecord {
  return {
    id: Number(row.id),
    leadId: row.lead_id ? Number(row.lead_id) : null,
    customerId: row.customer_id ? Number(row.customer_id) : null,
    fullName: String(row.full_name || ''),
    phone: String(row.phone || ''),
    className: String(row.class_name || ''),
    sessionDate: String(row.session_date || ''),
    sessionTime: String(row.session_time || ''),
    priceNis: Number(row.price_nis ?? 50),
    status: String(row.status || 'requested') as TrialStatus,
    paymentStatus: String(row.payment_status || 'unpaid') as TrialPaymentStatus,
    notes: String(row.notes || ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listTrialSessions(params?: {
  status?: TrialStatus | 'all';
  search?: string;
}): TrialSessionRecord[] {
  const conditions: string[] = [];
  const args: unknown[] = [];

  if (params?.status && params.status !== 'all') {
    conditions.push('status = ?');
    args.push(params.status);
  }
  if (params?.search?.trim()) {
    const like = `%${params.search.trim()}%`;
    conditions.push('(full_name LIKE ? OR phone LIKE ? OR class_name LIKE ? OR notes LIKE ?)');
    args.push(like, like, like, like);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM trial_sessions ${where} ORDER BY session_date DESC, session_time DESC, id DESC LIMIT 500`)
    .all(...args) as Array<Record<string, unknown>>;
  return rows.map(mapTrialRow);
}

export function getTrialSessionById(id: number): TrialSessionRecord | null {
  const row = db.prepare('SELECT * FROM trial_sessions WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapTrialRow(row) : null;
}

export function createTrialSession(input: {
  leadId?: number | null;
  customerId?: number | null;
  fullName: string;
  phone: string;
  className: string;
  sessionDate: string;
  sessionTime: string;
  priceNis?: number;
  status?: TrialStatus;
  paymentStatus?: TrialPaymentStatus;
  notes?: string;
}): TrialSessionRecord {
  const now = new Date().toISOString();
  const fullName = input.fullName.trim();
  const phone = safeNormalizePhone(input.phone);
  if (!fullName || !phone) throw new Error('שם מלא וטלפון הם שדות חובה.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.sessionDate)) throw new Error('תאריך אימון ניסיון אינו תקין.');
  if (!/^\d{2}:\d{2}$/.test(input.sessionTime)) throw new Error('שעת אימון ניסיון אינה תקינה.');

  const priceNis =
    typeof input.priceNis === 'number' && Number.isFinite(input.priceNis) && input.priceNis >= 0
      ? Math.round(input.priceNis)
      : 50;

  const result = db
    .prepare(
      `INSERT INTO trial_sessions (lead_id, customer_id, full_name, phone, class_name, session_date, session_time, price_nis, status, payment_status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.leadId ?? null,
      input.customerId ?? null,
      fullName.slice(0, 120),
      phone,
      (input.className || 'אימון פונקציונלי').trim().slice(0, 120),
      input.sessionDate,
      input.sessionTime,
      priceNis,
      input.status ?? 'scheduled',
      input.paymentStatus ?? 'unpaid',
      (input.notes ?? '').trim().slice(0, 1500),
      now,
      now
    );

  return getTrialSessionById(Number(result.lastInsertRowid))!;
}

export function updateTrialSession(
  id: number,
  input: Partial<{
    fullName: string;
    phone: string;
    className: string;
    sessionDate: string;
    sessionTime: string;
    priceNis: number;
    status: TrialStatus;
    paymentStatus: TrialPaymentStatus;
    notes: string;
  }>
): TrialSessionRecord | null {
  const existing = getTrialSessionById(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextDate = input.sessionDate ?? existing.sessionDate;
  const nextTime = input.sessionTime ?? existing.sessionTime;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) throw new Error('תאריך אינו תקין.');
  if (!/^\d{2}:\d{2}$/.test(nextTime)) throw new Error('שעה אינה תקינה.');

  db.prepare(
    `UPDATE trial_sessions
     SET full_name = ?, phone = ?, class_name = ?, session_date = ?, session_time = ?, price_nis = ?, status = ?, payment_status = ?, notes = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    input.fullName !== undefined ? input.fullName.trim().slice(0, 120) : existing.fullName,
    input.phone !== undefined ? safeNormalizePhone(input.phone) : existing.phone,
    input.className !== undefined ? input.className.trim().slice(0, 120) : existing.className,
    nextDate,
    nextTime,
    input.priceNis !== undefined && Number.isFinite(input.priceNis) && input.priceNis >= 0
      ? Math.round(input.priceNis)
      : existing.priceNis,
    input.status ?? existing.status,
    input.paymentStatus ?? existing.paymentStatus,
    input.notes !== undefined ? input.notes.trim().slice(0, 1500) : existing.notes,
    now,
    id
  );

  return getTrialSessionById(id);
}

export function deleteTrialSession(id: number): boolean {
  const info = db.prepare('DELETE FROM trial_sessions WHERE id = ?').run(id);
  return info.changes > 0;
}

// --- Tasks & Team Management ---

function computeTaskDueFlags(dueDate: string | null, status: TaskStatus): {
  isOverdue: boolean;
  isDueSoon: boolean;
} {
  if (!dueDate || status === 'completed') {
    return { isOverdue: false, isDueSoon: false };
  }
  const today = getIsraelTodayDate();
  const isOverdue = dueDate < today;
  const dueDt = new Date(`${dueDate}T00:00:00Z`).getTime();
  const todayDt = new Date(`${today}T00:00:00Z`).getTime();
  const diffDays = (dueDt - todayDt) / (1000 * 60 * 60 * 24);
  const isDueSoon = !isOverdue && diffDays >= 0 && diffDays <= 2;
  return { isOverdue, isDueSoon };
}

function getTaskNotes(taskId: number): TaskNoteRecord[] {
  const rows = db
    .prepare('SELECT id, task_id, author, content, created_at FROM task_notes WHERE task_id = ? ORDER BY created_at ASC, id ASC')
    .all(taskId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    taskId: Number(r.task_id),
    author: String(r.author || ''),
    content: String(r.content || ''),
    createdAt: String(r.created_at),
  }));
}

function mapTaskRow(row: Record<string, unknown>): TaskRecord {
  const id = Number(row.id);
  const status = String(row.status || 'open') as TaskStatus;
  const dueDate = row.due_date ? String(row.due_date) : null;
  const flags = computeTaskDueFlags(dueDate, status);

  return {
    id,
    title: String(row.title || ''),
    description: String(row.description || ''),
    assignee: String(row.assignee || ''),
    dueDate,
    priority: String(row.priority || 'medium') as TaskPriority,
    status,
    relatedConversationId: row.related_conversation_id ? String(row.related_conversation_id) : null,
    isOverdue: flags.isOverdue,
    isDueSoon: flags.isDueSoon,
    notes: getTaskNotes(id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listTasks(params?: {
  status?: TaskStatus | 'all';
  assignee?: string;
  dueDate?: string;
  search?: string;
}): TaskRecord[] {
  const conditions: string[] = [];
  const args: unknown[] = [];

  if (params?.status && params.status !== 'all') {
    conditions.push('status = ?');
    args.push(params.status);
  }
  if (params?.assignee?.trim()) {
    conditions.push('assignee LIKE ?');
    args.push(`%${params.assignee.trim()}%`);
  }
  if (params?.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(params.dueDate)) {
    conditions.push('due_date = ?');
    args.push(params.dueDate);
  }
  if (params?.search?.trim()) {
    const like = `%${params.search.trim()}%`;
    conditions.push('(title LIKE ? OR description LIKE ? OR assignee LIKE ?)');
    args.push(like, like, like);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT * FROM tasks ${where}
       ORDER BY
         CASE status WHEN 'open' THEN 1 WHEN 'in_progress' THEN 2 ELSE 3 END ASC,
         CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
         due_date ASC,
         id DESC
       LIMIT 300`
    )
    .all(...args) as Array<Record<string, unknown>>;
  return rows.map(mapTaskRow);
}

export function getTaskById(id: number): TaskRecord | null {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapTaskRow(row) : null;
}

export function createTask(input: {
  title: string;
  description?: string;
  assignee?: string;
  dueDate?: string | null;
  priority?: TaskPriority;
  status?: TaskStatus;
  relatedConversationId?: string | null;
}): TaskRecord {
  const now = new Date().toISOString();
  const title = input.title.trim();
  if (!title) throw new Error('כותרת המשימה היא שדה חובה.');
  const dueDate =
    input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate.trim())
      ? input.dueDate.trim()
      : null;

  const result = db
    .prepare(
      `INSERT INTO tasks (title, description, assignee, due_date, priority, status, related_conversation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      title.slice(0, 160),
      (input.description ?? '').trim().slice(0, 2000),
      (input.assignee ?? '').trim().slice(0, 80),
      dueDate,
      input.priority ?? 'medium',
      input.status ?? 'open',
      input.relatedConversationId?.trim() || null,
      now,
      now
    );

  return getTaskById(Number(result.lastInsertRowid))!;
}

export function updateTask(
  id: number,
  input: Partial<{
    title: string;
    description: string;
    assignee: string;
    dueDate: string | null;
    priority: TaskPriority;
    status: TaskStatus;
    relatedConversationId: string | null;
  }>
): TaskRecord | null {
  const existing = getTaskById(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextTitle = input.title !== undefined ? input.title.trim().slice(0, 160) : existing.title;
  if (!nextTitle) throw new Error('כותרת המשימה אינה יכולה להיות ריקה.');

  let nextDue = existing.dueDate;
  if (input.dueDate !== undefined) {
    nextDue =
      input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate.trim())
        ? input.dueDate.trim()
        : null;
  }

  db.prepare(
    `UPDATE tasks
     SET title = ?, description = ?, assignee = ?, due_date = ?, priority = ?, status = ?, related_conversation_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextTitle,
    input.description !== undefined ? input.description.trim().slice(0, 2000) : existing.description,
    input.assignee !== undefined ? input.assignee.trim().slice(0, 80) : existing.assignee,
    nextDue,
    input.priority ?? existing.priority,
    input.status ?? existing.status,
    input.relatedConversationId !== undefined
      ? (input.relatedConversationId?.trim() || null)
      : existing.relatedConversationId,
    now,
    id
  );

  return getTaskById(id);
}

export function addTaskNote(taskId: number, author: string, content: string): TaskNoteRecord {
  const task = getTaskById(taskId);
  if (!task) throw new Error('המשימה לא נמצאה.');
  const trimmed = content.trim();
  if (!trimmed) throw new Error('יש להזין תוכן הערה.');

  const now = new Date().toISOString();
  const info = db
    .prepare('INSERT INTO task_notes (task_id, author, content, created_at) VALUES (?, ?, ?, ?)')
    .run(taskId, (author.trim() || 'צוות הסטודיו').slice(0, 80), trimmed.slice(0, 1500), now);

  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now, taskId);

  return {
    id: Number(info.lastInsertRowid),
    taskId,
    author: (author.trim() || 'צוות הסטודיו').slice(0, 80),
    content: trimmed.slice(0, 1500),
    createdAt: now,
  };
}

export function deleteTask(id: number): boolean {
  const info = db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
  return info.changes > 0;
}

// --- Message Templates & Send History ---

function mapTemplateRow(row: Record<string, unknown>): MessageTemplateRecord {
  return {
    id: Number(row.id),
    name: String(row.name || ''),
    category: String(row.category || 'initial_inquiry') as TemplateCategory,
    content: String(row.content || ''),
    variables: safeJsonArray(row.variables_json as string),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listTemplates(category?: TemplateCategory | 'all'): MessageTemplateRecord[] {
  const rows =
    category && category !== 'all'
      ? (db
          .prepare('SELECT * FROM message_templates WHERE category = ? ORDER BY updated_at DESC, id DESC')
          .all(category) as Array<Record<string, unknown>>)
      : (db
          .prepare('SELECT * FROM message_templates ORDER BY category ASC, id ASC')
          .all() as Array<Record<string, unknown>>);
  return rows.map(mapTemplateRow);
}

export function getTemplateById(id: number): MessageTemplateRecord | null {
  const row = db.prepare('SELECT * FROM message_templates WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapTemplateRow(row) : null;
}

export function createTemplate(input: {
  name: string;
  category: TemplateCategory;
  content: string;
}): MessageTemplateRecord {
  const now = new Date().toISOString();
  const name = input.name.trim();
  const content = input.content.trim();
  if (!name || !content) throw new Error('שם התבנית ותוכן ההודעה הם שדות חובה.');

  const vars = extractTemplateVariables(content);
  const info = db
    .prepare(
      `INSERT INTO message_templates (name, category, content, variables_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(name.slice(0, 120), input.category, content.slice(0, 3000), JSON.stringify(vars), now, now);

  return getTemplateById(Number(info.lastInsertRowid))!;
}

export function updateTemplate(
  id: number,
  input: Partial<{ name: string; category: TemplateCategory; content: string }>
): MessageTemplateRecord | null {
  const existing = getTemplateById(id);
  if (!existing) return null;

  const nextName = input.name !== undefined ? input.name.trim().slice(0, 120) : existing.name;
  const nextContent =
    input.content !== undefined ? input.content.trim().slice(0, 3000) : existing.content;
  if (!nextName || !nextContent) throw new Error('שם ותוכן תבנית הם שדות חובה.');

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE message_templates SET name = ?, category = ?, content = ?, variables_json = ?, updated_at = ? WHERE id = ?`
  ).run(
    nextName,
    input.category ?? existing.category,
    nextContent,
    JSON.stringify(extractTemplateVariables(nextContent)),
    now,
    id
  );

  return getTemplateById(id);
}

export function duplicateTemplate(id: number): MessageTemplateRecord {
  const existing = getTemplateById(id);
  if (!existing) throw new Error('התבנית לא נמצאה.');
  return createTemplate({
    name: `${existing.name} (עותק)`,
    category: existing.category,
    content: existing.content,
  });
}

export function deleteTemplate(id: number): boolean {
  const info = db.prepare('DELETE FROM message_templates WHERE id = ?').run(id);
  return info.changes > 0;
}

export function findTemplateSendLogByKey(requestKey: string): TemplateSendLogRecord | null {
  const row = db
    .prepare('SELECT * FROM template_send_logs WHERE request_key = ?')
    .get(requestKey) as Record<string, unknown> | undefined;
  return row ? mapTemplateSendLogRow(row) : null;
}

function mapTemplateSendLogRow(row: Record<string, unknown>): TemplateSendLogRecord {
  return {
    id: Number(row.id),
    templateId: row.template_id ? Number(row.template_id) : null,
    templateName: row.template_name ? String(row.template_name) : null,
    conversationId: String(row.conversation_id || ''),
    targetPhone: String(row.target_phone || ''),
    renderedContent: String(row.rendered_content || ''),
    waMessageId: row.wa_message_id ? String(row.wa_message_id) : null,
    status: String(row.status) === 'sent' ? 'sent' : 'failed',
    errorMessage: row.error_message ? String(row.error_message) : null,
    requestKey: String(row.request_key || ''),
    sentAt: String(row.sent_at || ''),
  };
}

export function recordTemplateSendLog(input: {
  templateId: number | null;
  templateName: string | null;
  conversationId: string;
  targetPhone: string;
  renderedContent: string;
  waMessageId: string | null;
  status: 'sent' | 'failed';
  errorMessage: string | null;
  requestKey: string;
}): TemplateSendLogRecord {
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO template_send_logs (
        template_id, template_name, conversation_id, target_phone, rendered_content,
        wa_message_id, status, error_message, request_key, sent_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.templateId,
      input.templateName,
      input.conversationId,
      input.targetPhone,
      input.renderedContent.slice(0, 4000),
      input.waMessageId,
      input.status,
      input.errorMessage ? input.errorMessage.slice(0, 400) : null,
      input.requestKey,
      now
    );

  const row = db
    .prepare('SELECT * FROM template_send_logs WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as Record<string, unknown>;
  return mapTemplateSendLogRow(row);
}

export function listTemplateSendLogs(limit = 100): TemplateSendLogRecord[] {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 300);
  const rows = db
    .prepare('SELECT * FROM template_send_logs ORDER BY sent_at DESC, id DESC LIMIT ?')
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapTemplateSendLogRow);
}

// --- Bot Response Metrics (real measurements logged going forward) ---

export function recordBotResponseMetric(input: {
  conversationId: string;
  responseSource: string;
  intent: string;
  modelUsed: string;
  endToEndMs: number;
  geminiMs: number;
  fallbackUsed: boolean;
  unansweredFlag: boolean;
}): void {
  try {
    db.prepare(
      `INSERT INTO bot_response_metrics (
        conversation_id, response_source, intent, model_used, end_to_end_ms,
        gemini_ms, fallback_used, unanswered_flag, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.conversationId,
      input.responseSource.slice(0, 60),
      input.intent.slice(0, 100),
      input.modelUsed.slice(0, 100),
      Math.max(0, Math.round(input.endToEndMs)),
      Math.max(0, Math.round(input.geminiMs)),
      input.fallbackUsed ? 1 : 0,
      input.unansweredFlag ? 1 : 0,
      new Date().toISOString()
    );
  } catch {
    // Non-blocking telemetry write
  }
}

export function listRecentBotResponseMetrics(limit = 20): BotResponseMetricRecord[] {
  const rows = db
    .prepare('SELECT * FROM bot_response_metrics ORDER BY id DESC LIMIT ?')
    .all(Math.min(Math.max(limit, 1), 100)) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    conversationId: String(r.conversation_id),
    responseSource: String(r.response_source),
    intent: String(r.intent),
    modelUsed: String(r.model_used),
    endToEndMs: Number(r.end_to_end_ms),
    geminiMs: Number(r.gemini_ms),
    fallbackUsed: Number(r.fallback_used) === 1,
    unansweredFlag: Number(r.unanswered_flag) === 1,
    createdAt: String(r.created_at),
  }));
}

// --- Monitoring Helpers ---

export function getLastOutboundMessageAt(): string | null {
  const row = db
    .prepare("SELECT MAX(created_at) as dt FROM messages WHERE direction = 'outbound'")
    .get() as { dt: string | null } | undefined;
  return row?.dt ?? null;
}

export function getFailedOperationalCounts(): {
  failedAlertsCount: number;
  failedTemplateSendsCount: number;
} {
  const alertsRow = db
    .prepare("SELECT COUNT(*) as cnt FROM handoff_alerts WHERE status = 'failed' AND resolved_at IS NULL")
    .get() as { cnt: number };
  const tmplRow = db
    .prepare("SELECT COUNT(*) as cnt FROM template_send_logs WHERE status = 'failed'")
    .get() as { cnt: number };
  return {
    failedAlertsCount: alertsRow?.cnt ?? 0,
    failedTemplateSendsCount: tmplRow?.cnt ?? 0,
  };
}

// --- Analytics & Reports (100% real DB aggregations — ZERO fabricated data) ---

function classifyMessageTopic(content: string): string {
  const text = content.trim();
  if (/מחיר|עלות|מנוי|כרטיסיי|חודשי|תלת|שנתי|כמה\s*עולה|₪/.test(text)) return 'מחירים ומנויים';
  if (/ניסיון|נסיון|להתנסות|בוא\s*נקבע|רוצה\s*להתחיל|להירשם/.test(text)) return 'אימון ניסיון והרשמה';
  if (/מערכת|שעות|לוז|לו״ז|איזה\s*אימון|מתי\s*יש|יום\s*(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)/.test(text)) {
    return 'מערכת שעות ואימונים';
  }
  if (/כתובת|איפה|מיקום|ניווט|איך\s*מגיעים|גדרה|חניה/.test(text)) return 'מיקום וניווט';
  if (/נציג|אנושי|מאמן|מנהל|לדבר\s*עם/.test(text)) return 'בקשה לנציג אנושי';
  if (/מקומות|פנויים|רשומים|עמוס|תפוסה|arbox/i.test(text)) return 'תפוסה ומקומות פנויים';
  if (/^(היי|שלום|אהלן|בוקר\s*טוב|ערב\s*טוב|תודה|אוקיי|סבבה)/.test(text)) return 'פתיחת שיחה / ברכה';
  return 'שאלות כלליות';
}

const HEBREW_DAY_LABELS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

function toIsraelDateKey(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
}

function getIsraelHourAndDay(iso: string): { hour: number; dayOfWeek: number } | null {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'short',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(dt);
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    hour: Number(hourStr) % 24,
    dayOfWeek: weekdayMap[weekdayStr] ?? 0,
  };
}

export function getAnalyticsSummary(params?: {
  fromDate?: string;
  toDate?: string;
}): AnalyticsSummary {
  const today = getIsraelTodayDate();
  const defaultFromDt = new Date(`${today}T00:00:00Z`);
  defaultFromDt.setUTCDate(defaultFromDt.getUTCDate() - 29);
  const defaultFrom = defaultFromDt.toISOString().slice(0, 10);

  const fromDate =
    params?.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(params.fromDate)
      ? params.fromDate
      : defaultFrom;
  const toDate =
    params?.toDate && /^\d{4}-\d{2}-\d{2}$/.test(params.toDate)
      ? params.toDate
      : today;

  // Query generous UTC buffer and filter accurately by Asia/Jerusalem calendar date
  const fromIsoBuf = new Date(`${fromDate}T00:00:00Z`);
  fromIsoBuf.setUTCDate(fromIsoBuf.getUTCDate() - 1);
  const toIsoBuf = new Date(`${toDate}T23:59:59Z`);
  toIsoBuf.setUTCDate(toIsoBuf.getUTCDate() + 1);
  const fromIso = fromIsoBuf.toISOString();
  const toIso = toIsoBuf.toISOString();

  const inRange = (iso: string): boolean => {
    const d = toIsraelDateKey(iso);
    return Boolean(d && d >= fromDate && d <= toDate);
  };

  const convRows = db
    .prepare('SELECT id, manual_takeover, created_at FROM conversations')
    .all() as Array<{ id: string; manual_takeover: number; created_at: string }>;

  const msgRows = db
    .prepare(
      'SELECT conversation_id, direction, sender_type, content, created_at FROM messages WHERE created_at >= ? AND created_at <= ?'
    )
    .all(fromIso, toIso) as Array<{
    conversation_id: string;
    direction: 'inbound' | 'outbound';
    sender_type: 'trainee' | 'bot' | 'trainer';
    content: string;
    created_at: string;
  }>;

  const customerRows = db
    .prepare('SELECT created_at FROM customers WHERE created_at >= ? AND created_at <= ?')
    .all(fromIso, toIso) as Array<{ created_at: string }>;

  const leadRows = db
    .prepare('SELECT source, status, created_at FROM leads WHERE created_at >= ? AND created_at <= ?')
    .all(fromIso, toIso) as Array<{ source: string; status: string; created_at: string }>;

  const trialRows = db
    .prepare('SELECT status, session_date, created_at FROM trial_sessions WHERE created_at >= ? AND created_at <= ?')
    .all(fromIso, toIso) as Array<{ status: string; session_date: string; created_at: string }>;

  const errRow = db
    .prepare("SELECT COUNT(*) as cnt FROM activity_logs WHERE level = 'error' AND created_at >= ? AND created_at <= ?")
    .get(fromIso, toIso) as { cnt: number };

  const metricRows = db
    .prepare(
      'SELECT response_source, intent, end_to_end_ms, fallback_used, unanswered_flag, created_at FROM bot_response_metrics WHERE created_at >= ? AND created_at <= ?'
    )
    .all(fromIso, toIso) as Array<{
    response_source: string;
    intent: string;
    end_to_end_ms: number;
    fallback_used: number;
    unanswered_flag: number;
    created_at: string;
  }>;

  // Build daily map
  const dailyMap = new Map<string, AnalyticsDailyPoint>();
  const cursor = new Date(`${fromDate}T00:00:00Z`);
  const endCursor = new Date(`${toDate}T00:00:00Z`);
  let dayGuard = 0;
  while (cursor <= endCursor && dayGuard < 366) {
    const key = cursor.toISOString().slice(0, 10);
    dailyMap.set(key, {
      date: key,
      inboundMessages: 0,
      outboundMessages: 0,
      newConversations: 0,
      leads: 0,
      trials: 0,
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    dayGuard += 1;
  }

  let newConversations = 0;
  let handoffConversations = 0;
  let botManagedConversations = 0;
  for (const c of convRows) {
    if (c.manual_takeover === 1) handoffConversations += 1;
    else botManagedConversations += 1;
    if (inRange(c.created_at)) {
      newConversations += 1;
      const d = dailyMap.get(toIsraelDateKey(c.created_at));
      if (d) d.newConversations += 1;
    }
  }

  const hourlyCounts = new Array<number>(24).fill(0);
  const weekdayCounts = new Array<number>(7).fill(0);
  const topicCounts = new Map<string, number>();

  let inboundMessages = 0;
  let outboundMessages = 0;
  let botReplies = 0;
  let manualReplies = 0;

  for (const m of msgRows) {
    if (!inRange(m.created_at)) continue;
    const dateKey = toIsraelDateKey(m.created_at);
    const point = dailyMap.get(dateKey);

    if (m.direction === 'inbound') {
      inboundMessages += 1;
      if (point) point.inboundMessages += 1;
      const hd = getIsraelHourAndDay(m.created_at);
      if (hd) {
        hourlyCounts[hd.hour] += 1;
        weekdayCounts[hd.dayOfWeek] += 1;
      }
      const topic = classifyMessageTopic(m.content || '');
      topicCounts.set(topic, (topicCounts.get(topic) ?? 0) + 1);
    } else {
      outboundMessages += 1;
      if (point) point.outboundMessages += 1;
      if (m.sender_type === 'bot') botReplies += 1;
      else if (m.sender_type === 'trainer') manualReplies += 1;
    }
  }

  const newCustomers = customerRows.filter((r) => inRange(r.created_at)).length;

  let newLeads = 0;
  let whatsappLeads = 0;
  let convertedLeads = 0;
  for (const l of leadRows) {
    if (!inRange(l.created_at)) continue;
    newLeads += 1;
    if (/whatsapp|וואטסאפ/i.test(l.source)) whatsappLeads += 1;
    if (l.status === 'converted') convertedLeads += 1;
    const point = dailyMap.get(toIsraelDateKey(l.created_at));
    if (point) point.leads += 1;
  }

  let trialRequests = 0;
  let scheduledTrials = 0;
  for (const t of trialRows) {
    if (!inRange(t.created_at)) continue;
    trialRequests += 1;
    if (t.status === 'scheduled' || t.status === 'completed') scheduledTrials += 1;
    const point = dailyMap.get(toIsraelDateKey(t.created_at));
    if (point) point.trials += 1;
  }

  const filteredMetrics = metricRows.filter((r) => inRange(r.created_at));
  const responseTimes = filteredMetrics
    .map((m) => m.end_to_end_ms)
    .filter((ms) => ms > 0)
    .sort((a, b) => a - b);

  const avgResponseMs =
    responseTimes.length > 0
      ? Math.round(responseTimes.reduce((sum, n) => sum + n, 0) / responseTimes.length)
      : null;
  const medianResponseMs =
    responseTimes.length > 0
      ? responseTimes[Math.floor(responseTimes.length / 2)]
      : null;
  const within3sPercent =
    responseTimes.length > 0
      ? Math.round((responseTimes.filter((ms) => ms <= 3000).length / responseTimes.length) * 100)
      : null;

  let fallbackRepliesCount = 0;
  const unansweredMap = new Map<string, number>();
  for (const m of filteredMetrics) {
    if (m.fallback_used === 1 || m.unanswered_flag === 1) {
      fallbackRepliesCount += 1;
      const label = m.intent?.trim() || m.response_source || 'ללא סיווג';
      unansweredMap.set(label, (unansweredMap.get(label) ?? 0) + 1);
    }
  }

  const conversionRatePercent =
    newLeads > 0 ? Math.round((convertedLeads / newLeads) * 1000) / 10 : null;

  const topTopics: AnalyticsTopicCount[] = Array.from(topicCounts.entries())
    .map(([topic, count]) => ({ topic, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const unansweredTopics: AnalyticsTopicCount[] = Array.from(unansweredMap.entries())
    .map(([topic, count]) => ({ topic, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const peakHours: AnalyticsHourlyPoint[] = hourlyCounts.map((inboundCount, hour) => ({
    hour,
    inboundCount,
  }));

  const peakDays = HEBREW_DAY_LABELS.map((label, dayOfWeek) => ({
    dayOfWeek,
    label,
    inboundCount: weekdayCounts[dayOfWeek],
  }));

  const dataNotes: string[] = [
    'כל הנתונים בדוח זה נשלפים ישירות ממסד הנתונים הפעיל (ללא נתוני דמה או סימולציה).',
  ];
  if (filteredMetrics.length === 0) {
    dataNotes.push(
      'זמני תגובה ממוצעים של הבוט ונושאים ללא מענה נרשמים אוטומטית החל מהשדרוג הנוכחי — ברגע שיתקבלו תשובות בוט חדשות יופיעו כאן מדידות אמת.'
    );
  }
  if (newLeads === 0) {
    dataNotes.push('לא הוזנו עדיין לידים בטווח התאריכים הנבחר, ולכן שיעור המרה מוצג כ-"אין נתונים".');
  }

  return {
    range: { fromDate, toDate },
    kpis: {
      newConversations,
      totalConversations: convRows.length,
      inboundMessages,
      outboundMessages,
      botReplies,
      manualReplies,
      handoffConversations,
      botManagedConversations,
      newCustomers,
      newLeads,
      whatsappLeads,
      trialRequests,
      scheduledTrials,
      convertedLeads,
      conversionRatePercent,
      avgResponseMs,
      medianResponseMs,
      responseSamplesCount: responseTimes.length,
      within3sPercent,
      systemErrors: errRow?.cnt ?? 0,
      fallbackRepliesCount,
    },
    dailySeries: Array.from(dailyMap.values()),
    peakHours,
    peakDays,
    topTopics,
    unansweredTopics,
    dataNotes,
  };
}
