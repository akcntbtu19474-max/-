import crypto from 'node:crypto';
import type {
  ChurnRiskLevel,
  ClassActionPreviewResult,
  CustomerLifecycle360Profile,
  DataProvenanceSource,
  LifecycleAnalyticsReport,
  LifecycleCenterSnapshot,
  LifecycleProactiveTemplate,
  OnboardingJourneyStep,
  ProactiveTemplateKey,
  RenewalCandidateRecord,
  ServiceTicketCategory,
  ServiceTicketEventRecord,
  ServiceTicketRecord,
  ServiceTicketStatus,
  ServiceTicketUrgency,
  UnifiedLifecycleIdentity,
} from '../shared/types.ts';
import { enqueueAlertForAllManagers } from './alertService.ts';
import { getArboxApiCapabilities } from './arboxService.ts';
import { isWithinIsraelFollowUpHours } from './customerIntelligence.ts';
import { db, getConversationState } from './db.ts';
import { formatInternationalPhoneE164, normalizePhoneNumber } from './phone.ts';
import { createTask, updateTask } from './studioDb.ts';

// Strictly additive, idempotent schema migrations — NEVER alters existing tables or customer data.
db.exec(`
  CREATE TABLE IF NOT EXISTS customer_lifecycle_cache (
    normalized_phone TEXT PRIMARY KEY,
    arbox_user_id TEXT,
    verified_name TEXT,
    membership_type TEXT,
    membership_status TEXT,
    joined_at TEXT,
    membership_end_date TEXT,
    remaining_entries INTEGER,
    freeze_status TEXT NOT NULL DEFAULT 'unknown',
    payment_issue INTEGER NOT NULL DEFAULT 0,
    already_renewed INTEGER NOT NULL DEFAULT 0,
    attendance_last_date TEXT,
    communication_prefs_json TEXT NOT NULL DEFAULT '[]',
    last_renewal_outreach_at TEXT,
    source TEXT NOT NULL DEFAULT 'unverified',
    synced_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS service_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_code TEXT NOT NULL UNIQUE,
    dedup_key TEXT UNIQUE,
    customer_phone TEXT NOT NULL,
    customer_name TEXT,
    conversation_id TEXT,
    category TEXT NOT NULL DEFAULT 'general',
    subject TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    urgency TEXT NOT NULL DEFAULT 'medium' CHECK (urgency IN ('low', 'medium', 'high', 'critical')),
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'waiting_customer', 'waiting_manager', 'resolved', 'closed')),
    assignee TEXT NOT NULL DEFAULT '',
    linked_task_id INTEGER,
    last_handled_at TEXT,
    resolved_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_service_tickets_phone ON service_tickets(customer_phone);
  CREATE INDEX IF NOT EXISTS idx_service_tickets_status ON service_tickets(status, updated_at DESC);

  CREATE TABLE IF NOT EXISTS service_ticket_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL,
    actor TEXT NOT NULL DEFAULT 'system',
    event_type TEXT NOT NULL,
    note TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (ticket_id) REFERENCES service_tickets(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_ticket_events_ticket ON service_ticket_events(ticket_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS lifecycle_proactive_templates (
    template_key TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,
    preview_only INTEGER NOT NULL DEFAULT 1,
    requires_live_arbox_field TEXT,
    cooldown_days INTEGER NOT NULL DEFAULT 14,
    default_draft TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS lifecycle_holidays (
    date_ymd TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

const DEFAULT_TEMPLATES: Array<{
  templateKey: ProactiveTemplateKey;
  title: string;
  description: string;
  requiresLiveArboxField: string | null;
  cooldownDays: number;
  defaultDraft: string;
}> = [
  {
    templateKey: 'birthday_greeting',
    title: 'ברכת יום הולדת',
    description: 'ברכה אישית ליום הולדת — ברירת מחדל Preview בלבד (דורש תאריך לידה מאומת).',
    requiresLiveArboxField: 'date_of_birth',
    cooldownDays: 360,
    defaultDraft: 'היי {{name}}, מזל טוב מכל צוות No Limits Studio! מאחלים לך שנה של בריאות, אנרגיה והצלחה.',
  },
  {
    templateKey: 'welcome_onboarding',
    title: 'ברכת הצטרפות למתאמן חדש',
    description: 'ברכת פתיחה קצרה והסבר נעים על תחילת הדרך בסטודיו — רק לאחר אישור מנהל.',
    requiresLiveArboxField: null,
    cooldownDays: 365,
    defaultDraft: 'היי {{name}}, איזה כיף שהצטרפת ל-No Limits Studio! אם תרצה עזרה לבחור אימונים מתאימים להתחלה או שאלות על ההתנהלות — אני כאן.',
  },
  {
    templateKey: 'expiring_membership_reminder',
    title: 'תזכורת לסיום מנוי',
    description: 'תזכורת שירותית ולא מלחיצה לפני סיום מנוי מאומת.',
    requiresLiveArboxField: 'membership_end_date',
    cooldownDays: 14,
    defaultDraft: 'היי {{name}}, רק עדכון שירותי שהמנוי שלך מתקרב למועד הסיום ({{endDate}}). אם תרצה שנעזור לבדוק חידוש או מסלול אחר — תכתוב חופשי.',
  },
  {
    templateKey: 'satisfaction_check',
    title: 'בדיקת שביעות רצון',
    description: 'שאלה קצרה לאחר התקופה הראשונה כדי לאתר פערים ולשפר שירות.',
    requiresLiveArboxField: null,
    cooldownDays: 60,
    defaultDraft: 'היי {{name}}, עברו כמה ימים מאז שהתחלת — איך מרגיש לך עד כה בסטודיו? אם יש משהו שאפשר לשפר או לעזור בו, אשמח לשמוע.',
  },
  {
    templateKey: 'return_after_absence',
    title: 'חזרה נעימה לאחר היעדרות',
    description: 'הודעה תומכת וללא אשמה למתאמן שלא הגיע תקופה (רק אם קיים נתון נוכחות מאומת).',
    requiresLiveArboxField: 'attendance_last_date',
    cooldownDays: 30,
    defaultDraft: 'היי {{name}}, הכול בסדר! לפעמים התקופה עמוסה. אם תרצה שנעזור למצוא שעות שמתלבשות לך נוח כדי לחזור לשגרה בקצב שלך — אנחנו כאן.',
  },
  {
    templateKey: 'post_resolution_service',
    title: 'בדיקה לאחר פתרון בעיה',
    description: 'פולואו-אפ קצר רק לאחר שפניית שירות אושרה כפתורה בפועל.',
    requiresLiveArboxField: null,
    cooldownDays: 7,
    defaultDraft: 'היי {{name}}, רצינו לוודא שהנושא שטיפלנו בו הסתדר לך לגמרי ושלא נשאר משהו פתוח.',
  },
  {
    templateKey: 'schedule_change_notice',
    title: 'עדכון שינוי מערכת שעות',
    description: 'עדכון ממוקד על שינוי בשיעור — לאישור מנהל בלבד לפני שליחה.',
    requiresLiveArboxField: null,
    cooldownDays: 1,
    defaultDraft: 'היי {{name}}, עדכון קצר מהסטודיו: חל שינוי במערכת השעות ({{detail}}). אם יש שאלה — תכתוב כאן.',
  },
  {
    templateKey: 'class_reminder',
    title: 'תזכורת לאימון',
    description: 'תזכורת קצרה לפני אימון — דורש חיבור נתוני הרשמה מאומתים מ-Arbox.',
    requiresLiveArboxField: 'user_class_bookings',
    cooldownDays: 1,
    defaultDraft: 'היי {{name}}, תזכורת לאימון שלך היום ({{time}}). נתראה בסטודיו!',
  },
  {
    templateKey: 'renewal_invitation',
    title: 'הודעת חידוש מנוי',
    description: 'טיוטת חידוש מותאמת למחירון הקנוני בלבד — ללא חיוב אוטומטי.',
    requiresLiveArboxField: 'membership_end_date',
    cooldownDays: 21,
    defaultDraft: 'היי {{name}}, לקראת סיום המנוי ({{endDate}}) נשמח לעזור לך להמשיך במסלול שהכי מתאים לך: חודשי 410 ₪, תלת-חודשי 385 ₪, חצי-שנתי 360 ₪, שנתי 335 ₪ או כרטיסיית 10 כניסות 450 ₪.',
  },
  {
    templateKey: 'post_freeze_welcome',
    title: 'הודעה לאחר תקופת הקפאה',
    description: 'קבלת פנים חמה לאחר סיום הקפאה מאושרת.',
    requiresLiveArboxField: 'membership_holds',
    cooldownDays: 30,
    defaultDraft: 'היי {{name}}, ברוך שובך מהקפאה! אם תרצה עזרה לבחור אימונים לחזרה נעימה והדרגתית — רק תכתוב.',
  },
];

function seedTemplates(): void {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO lifecycle_proactive_templates (
      template_key, title, description, enabled, preview_only,
      requires_live_arbox_field, cooldown_days, default_draft, updated_at
    ) VALUES (?, ?, ?, 0, 1, ?, ?, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const t of DEFAULT_TEMPLATES) {
      stmt.run(
        t.templateKey,
        t.title,
        t.description,
        t.requiresLiveArboxField,
        t.cooldownDays,
        t.defaultDraft,
        now
      );
    }
  });
  tx();
}

seedTemplates();

function tableExists(name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
}

const CANONICAL_MONTHLY_SUMMARY =
  'חודשי 410 ₪ · תלת-חודשי 385 ₪/חודש · חצי-שנתי 360 ₪/חודש · שנתי 335 ₪/חודש · כרטיסיית 10 כניסות 450 ₪ (תוקף 3 חודשים)';

const TICKET_CATEGORY_LABELS: Record<ServiceTicketCategory, string> = {
  complaint: 'תלונה',
  service_issue: 'בעיית שירות',
  payment_issue: 'בעיית תשלום',
  system_issue: 'בעיית מערכת',
  registration_issue: 'בעיית הרשמה',
  coach_or_class_feedback: 'משוב על מאמן / אימון',
  compensation_request: 'בקשת פיצוי',
  cancellation_request: 'בקשת ביטול',
  freeze_request: 'בקשת הקפאה / הפשרה',
  manager_request: 'בקשת מנהל',
  privacy_request: 'בקשת תיקון / מחיקת מידע',
  general: 'כללי',
};

const HOLIDAY_SET_CACHE_TTL_MS = 30_000;
let holidayCache: { ts: number; dates: Set<string> } | null = null;

function getIsraelDateYmd(date: Date): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

export function listStudioHolidays(): string[] {
  const rows = db
    .prepare('SELECT date_ymd FROM lifecycle_holidays ORDER BY date_ymd ASC')
    .all() as Array<{ date_ymd: string }>;
  return rows.map((r) => r.date_ymd);
}

export function addStudioHoliday(dateYmd: string, label: string): { dateYmd: string; label: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd.trim())) return null;
  const cleanLabel = label.trim().slice(0, 80) || 'חג / סגירת סטודיו';
  db.prepare(
    `INSERT INTO lifecycle_holidays (date_ymd, label, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(date_ymd) DO UPDATE SET label = excluded.label`
  ).run(dateYmd.trim(), cleanLabel, new Date().toISOString());
  holidayCache = null;
  return { dateYmd: dateYmd.trim(), label: cleanLabel };
}

export function removeStudioHoliday(dateYmd: string): boolean {
  const res = db.prepare('DELETE FROM lifecycle_holidays WHERE date_ymd = ?').run(dateYmd.trim());
  holidayCache = null;
  return res.changes > 0;
}

function getHolidaySet(): Set<string> {
  const now = Date.now();
  if (holidayCache && now - holidayCache.ts < HOLIDAY_SET_CACHE_TTL_MS) {
    return holidayCache.dates;
  }
  const set = new Set(listStudioHolidays());
  holidayCache = { ts: now, dates: set };
  return set;
}

/**
 * Checks whether proactive messages are allowed right now:
 * Sun–Fri 09:00–20:00 IST, NOT Shabbat, and NOT a configured studio holiday.
 */
export function isAllowedProactiveSendTime(date: Date = new Date()): {
  allowed: boolean;
  reason: string | null;
} {
  if (!isWithinIsraelFollowUpHours(date)) {
    return {
      allowed: false,
      reason: 'מחוץ לשעות השליחה המותרות בישראל (א׳–ו׳, 09:00–20:00) או שבת',
    };
  }
  const ymd = getIsraelDateYmd(date);
  if (getHolidaySet().has(ymd)) {
    return {
      allowed: false,
      reason: `תאריך מוגדר כחג / יום סגירה של הסטודיו (${ymd})`,
    };
  }
  return { allowed: true, reason: null };
}

/**
 * Upserts non-sensitive lifecycle cache metadata (e.g. from verified Arbox read syncs or admin updates).
 * NEVER stores medical/sensitive info.
 */
export function upsertLifecycleCache(input: {
  phone: string;
  arboxUserId?: string | null;
  verifiedName?: string | null;
  membershipType?: string | null;
  membershipStatus?: string | null;
  joinedAt?: string | null;
  membershipEndDate?: string | null;
  remainingEntries?: number | null;
  freezeStatus?: 'none' | 'pending' | 'frozen' | 'unfreeze_pending' | 'unknown';
  paymentIssue?: boolean;
  alreadyRenewed?: boolean;
  attendanceLastDate?: string | null;
  communicationPrefs?: string[];
  lastRenewalOutreachAt?: string | null;
  source?: DataProvenanceSource;
}): string {
  const norm = normalizePhoneNumber(input.phone) ?? input.phone.trim();
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT * FROM customer_lifecycle_cache WHERE normalized_phone = ?')
    .get(norm) as Record<string, unknown> | undefined;

  const nextPrefs = input.communicationPrefs
    ? JSON.stringify(input.communicationPrefs.slice(0, 10))
    : String(existing?.communication_prefs_json ?? '[]');

  const overwritesMembershipFields =
    input.arboxUserId !== undefined ||
    input.membershipType !== undefined ||
    input.membershipStatus !== undefined ||
    input.membershipEndDate !== undefined ||
    input.remainingEntries !== undefined ||
    input.freezeStatus !== undefined ||
    input.paymentIssue !== undefined ||
    input.alreadyRenewed !== undefined;
  const nextSource: DataProvenanceSource =
    existing?.source === 'verified_arbox' &&
    input.source !== 'verified_arbox' &&
    !overwritesMembershipFields
      ? 'verified_arbox'
      : input.source ?? (existing ? (String(existing.source) as DataProvenanceSource) : 'unverified');

  db.prepare(`
    INSERT INTO customer_lifecycle_cache (
      normalized_phone, arbox_user_id, verified_name, membership_type, membership_status,
      joined_at, membership_end_date, remaining_entries, freeze_status, payment_issue,
      already_renewed, attendance_last_date, communication_prefs_json, last_renewal_outreach_at,
      source, synced_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(normalized_phone) DO UPDATE SET
      arbox_user_id = COALESCE(excluded.arbox_user_id, customer_lifecycle_cache.arbox_user_id),
      verified_name = COALESCE(excluded.verified_name, customer_lifecycle_cache.verified_name),
      membership_type = COALESCE(excluded.membership_type, customer_lifecycle_cache.membership_type),
      membership_status = COALESCE(excluded.membership_status, customer_lifecycle_cache.membership_status),
      joined_at = COALESCE(excluded.joined_at, customer_lifecycle_cache.joined_at),
      membership_end_date = COALESCE(excluded.membership_end_date, customer_lifecycle_cache.membership_end_date),
      remaining_entries = COALESCE(excluded.remaining_entries, customer_lifecycle_cache.remaining_entries),
      freeze_status = excluded.freeze_status,
      payment_issue = excluded.payment_issue,
      already_renewed = excluded.already_renewed,
      attendance_last_date = COALESCE(excluded.attendance_last_date, customer_lifecycle_cache.attendance_last_date),
      communication_prefs_json = excluded.communication_prefs_json,
      last_renewal_outreach_at = COALESCE(excluded.last_renewal_outreach_at, customer_lifecycle_cache.last_renewal_outreach_at),
      source = excluded.source,
      synced_at = excluded.synced_at,
      updated_at = excluded.updated_at
  `).run(
    norm,
    input.arboxUserId ?? null,
    input.verifiedName ?? null,
    input.membershipType ?? null,
    input.membershipStatus ?? null,
    input.joinedAt ?? null,
    input.membershipEndDate ?? null,
    typeof input.remainingEntries === 'number' ? input.remainingEntries : null,
    input.freezeStatus ?? String(existing?.freeze_status ?? 'unknown'),
    input.paymentIssue !== undefined ? (input.paymentIssue ? 1 : 0) : Number(existing?.payment_issue ?? 0),
    input.alreadyRenewed !== undefined ? (input.alreadyRenewed ? 1 : 0) : Number(existing?.already_renewed ?? 0),
    input.attendanceLastDate ?? null,
    nextPrefs,
    input.lastRenewalOutreachAt ?? null,
    nextSource,
    input.source === 'verified_arbox' ? now : (existing?.synced_at ? String(existing.synced_at) : null),
    now
  );

  return norm;
}

/**
 * Privacy support: allows customer-requested correction of verified non-sensitive fields.
 */
export function applyCustomerDataCorrection(params: {
  phone: string;
  verifiedName?: string;
  communicationPrefs?: string[];
  optOut?: boolean;
}): { ok: boolean; normalizedPhone: string } {
  const norm = normalizePhoneNumber(params.phone) ?? params.phone.trim();
  upsertLifecycleCache({
    phone: norm,
    verifiedName: params.verifiedName?.trim().slice(0, 80),
    communicationPrefs: params.communicationPrefs,
    source: 'customer_provided',
  });
  return { ok: true, normalizedPhone: norm };
}

/**
 * Privacy support: clears cached non-audit lifecycle profile fields for a phone number.
 * Preserves legal/operational freeze audit trails and closed ticket logs.
 */
export function deleteCustomerLifecycleCache(phone: string): { deleted: boolean; normalizedPhone: string } {
  const norm = normalizePhoneNumber(phone) ?? phone.trim();
  const res = db
    .prepare('DELETE FROM customer_lifecycle_cache WHERE normalized_phone = ?')
    .run(norm);
  return { deleted: res.changes > 0, normalizedPhone: norm };
}

export function classifyChurnRisk(params: {
  hasCancellationRequest: boolean;
  hasPaymentIssue: boolean;
  hasCriticalOrRepeatedComplaints: boolean;
  hasUnresolvedServiceIssue: boolean;
  daysUntilMembershipEnd: number | null;
  membershipExpired: boolean;
  daysSinceLastAttendance: number | null;
  expressedDesireToLeave: boolean;
  openTicketsCount: number;
}): { level: ChurnRiskLevel; reasons: string[] } {
  const reasons: string[] = [];

  if (params.hasCancellationRequest) {
    reasons.push('הוגשה בקשת ביטול פתוחה');
  }
  if (params.hasPaymentIssue) {
    reasons.push('זוהתה בעיית תשלום / חיוב פתוחה');
  }
  if (params.expressedDesireToLeave) {
    reasons.push('הלקוח הביע רצון להפסיק או לעזוב');
  }
  if (params.hasCriticalOrRepeatedComplaints) {
    reasons.push('זוהו תלונות חמורות או חוזרות');
  }
  if (params.membershipExpired) {
    reasons.push('תוקף המנוי פג ללא חידוש מאומת');
  } else if (params.daysUntilMembershipEnd !== null && params.daysUntilMembershipEnd <= 14) {
    reasons.push(`המנוי מסתיים בעוד ${Math.max(0, Math.round(params.daysUntilMembershipEnd))} ימים`);
  }
  if (params.daysSinceLastAttendance !== null && params.daysSinceLastAttendance >= 21) {
    reasons.push(`לא נרשמה נוכחות מאומתת כבר ${Math.round(params.daysSinceLastAttendance)} ימים`);
  }
  if (params.hasUnresolvedServiceIssue || params.openTicketsCount >= 2) {
    reasons.push(`קיימות ${params.openTicketsCount} פניות שירות פתוחות שטרם נסגרו`);
  }

  if (params.hasCancellationRequest || params.hasCriticalOrRepeatedComplaints || params.expressedDesireToLeave) {
    return { level: 'manager_required', reasons };
  }
  if (
    params.hasPaymentIssue ||
    params.membershipExpired ||
    (params.daysSinceLastAttendance !== null && params.daysSinceLastAttendance >= 30) ||
    reasons.length >= 2
  ) {
    return { level: 'high', reasons };
  }
  if (reasons.length === 1) {
    return { level: 'medium', reasons };
  }
  return { level: 'low', reasons: [] };
}

function phoneVariants(raw: string): string[] {
  const trimmed = raw.trim();
  const norm = normalizePhoneNumber(trimmed) ?? trimmed;
  const e164 = formatInternationalPhoneE164(trimmed) ?? norm;
  const digits = trimmed.replace(/\D/g, '');
  return Array.from(new Set([trimmed, norm, e164, digits].filter(Boolean)));
}

function daysBetween(fromIso: string | null | undefined, nowMs: number): number | null {
  if (!fromIso) return null;
  const ms = Date.parse(fromIso);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((nowMs - ms) / 86400000));
}

function daysUntilYmd(ymd: string | null | undefined, nowMs: number): number | null {
  if (!ymd) return null;
  const ms = Date.parse(`${ymd}T23:59:59Z`);
  if (!Number.isFinite(ms)) return null;
  return Math.ceil((ms - nowMs) / 86400000);
}

/**
 * Pure, unified 13-state identity resolver enforcing strict anti-confusion checks.
 * Never classifies an ambiguous/multi-profile contact as an active member.
 */
export function resolveUnifiedLifecycleIdentity(input: {
  hasAmbiguousProfiles?: boolean;
  isIdentifiedPhone?: boolean;
  hasManagerEscalation?: boolean;
  hasCancellationRequest?: boolean;
  hasPaymentIssue?: boolean;
  freezeStatus?: 'none' | 'pending' | 'frozen' | 'unfreeze_pending' | 'unknown';
  membershipType?: string | null;
  membershipStatus?: string | null;
  daysUntilExpiry?: number | null;
  crmCustomerStatus?: string | null;
  hasPriorConversation?: boolean;
  daysSinceLastMessage?: number | null;
}): { identity: UnifiedLifecycleIdentity; reason: string } {
  if (!input.isIdentifiedPhone || input.hasAmbiguousProfiles) {
    return {
      identity: 'unverified_identity',
      reason: input.hasAmbiguousProfiles
        ? 'אותרו מספר פרופילים תואמים — נדרשת הבהרה לפני חשיפת מידע פרטי'
        : 'לא ניתן לאמת את זהות הפונה בוודאות',
    };
  }
  if (input.hasManagerEscalation) {
    return {
      identity: 'manager_attention_required',
      reason: 'קיימת פנייה פתוחה או בקשה מפורשת לטיפול מנהל',
    };
  }
  if (input.hasCancellationRequest) {
    return {
      identity: 'cancellation_request',
      reason: 'קיימת בקשת ביטול פתוחה בטיפול',
    };
  }
  if (input.hasPaymentIssue) {
    return {
      identity: 'payment_issue_member',
      reason: 'זוהתה בעיית תשלום/חיוב הדורשת בירור',
    };
  }
  if (input.freezeStatus === 'frozen' || input.membershipStatus === 'frozen') {
    return {
      identity: 'frozen_member',
      reason: 'המנוי נמצא בסטטוס הקפאה מאומת',
    };
  }
  if (
    input.membershipStatus === 'expired' ||
    (input.daysUntilExpiry !== null && input.daysUntilExpiry !== undefined && input.daysUntilExpiry < 0)
  ) {
    return {
      identity: 'expired_member',
      reason: 'תאריך סיום המנוי עבר ללא חידוש מאומת',
    };
  }
  if (
    input.membershipStatus === 'active' &&
    input.daysUntilExpiry !== null &&
    input.daysUntilExpiry !== undefined &&
    input.daysUntilExpiry >= 0 &&
    input.daysUntilExpiry <= 14
  ) {
    return {
      identity: 'expiring_member',
      reason: `מנוי פעיל המסתיים בעוד ${input.daysUntilExpiry} ימים`,
    };
  }
  if (
    input.membershipType &&
    /כרטיסי|10\s*כניסות|punch|card/i.test(input.membershipType) &&
    (input.membershipStatus === 'active' || input.crmCustomerStatus === 'active')
  ) {
    return {
      identity: 'punch_card_member',
      reason: 'מתאמן פעיל עם כרטיסייה',
    };
  }
  if (
    input.membershipStatus === 'active' ||
    input.crmCustomerStatus === 'active' ||
    input.crmCustomerStatus === 'vip'
  ) {
    return {
      identity: 'active_member',
      reason: input.membershipStatus === 'active' ? 'מנוי פעיל מאומת' : 'לקוח פעיל רשום ב-CRM',
    };
  }
  if (input.crmCustomerStatus === 'paused') {
    return {
      identity: 'frozen_member',
      reason: 'סטטוס לקוח מושהה ב-CRM',
    };
  }
  if (input.crmCustomerStatus === 'inactive') {
    return {
      identity: 'former_customer',
      reason: 'לקוח לשעבר (סטטוס לא פעיל ב-CRM)',
    };
  }
  if (
    input.hasPriorConversation &&
    input.daysSinceLastMessage !== null &&
    input.daysSinceLastMessage !== undefined &&
    input.daysSinceLastMessage >= 14
  ) {
    return {
      identity: 'returning_prospect_after_gap',
      reason: `מתעניין שחזר לאחר הפסקה של ${input.daysSinceLastMessage} ימים`,
    };
  }
  if (input.hasPriorConversation) {
    return {
      identity: 'returning_lead_in_chat',
      reason: 'ליד שכבר קיים בשיחה עם הבוט',
    };
  }
  return {
    identity: 'new_prospect',
    reason: 'מתעניין חדש ללא היסטוריית מנוי קודמת',
  };
}

function mapTicketRow(row: Record<string, unknown>, nowMs = Date.now()): ServiceTicketRecord {
  const createdMs = Date.parse(String(row.created_at));
  const endRefMs = row.resolved_at ? Date.parse(String(row.resolved_at)) : nowMs;
  const hoursOpen =
    Number.isFinite(createdMs) && Number.isFinite(endRefMs)
      ? Math.max(0, Math.round(((endRefMs - createdMs) / 3600000) * 10) / 10)
      : 0;

  return {
    id: Number(row.id),
    ticketCode: String(row.ticket_code),
    customerPhone: String(row.customer_phone),
    customerName: row.customer_name ? String(row.customer_name) : null,
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    category: String(row.category) as ServiceTicketCategory,
    subject: String(row.subject),
    description: String(row.description ?? ''),
    urgency: String(row.urgency) as ServiceTicketUrgency,
    status: String(row.status) as ServiceTicketStatus,
    assignee: String(row.assignee ?? ''),
    linkedTaskId: row.linked_task_id !== null && row.linked_task_id !== undefined ? Number(row.linked_task_id) : null,
    lastHandledAt: row.last_handled_at ? String(row.last_handled_at) : null,
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    hoursOpen,
  };
}

export function listServiceTickets(params?: {
  status?: ServiceTicketStatus | 'all' | 'open';
  phone?: string;
  limit?: number;
  includeEvents?: boolean;
}): ServiceTicketRecord[] {
  const clauses: string[] = [];
  const args: unknown[] = [];

  if (params?.status === 'open') {
    clauses.push("status NOT IN ('resolved', 'closed')");
  } else if (params?.status && params.status !== 'all') {
    clauses.push('status = ?');
    args.push(params.status);
  }
  if (params?.phone?.trim()) {
    const vars = phoneVariants(params.phone);
    clauses.push(`customer_phone IN (${vars.map(() => '?').join(', ')})`);
    args.push(...vars);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(params?.limit) || 100, 1), 300);

  const rows = db
    .prepare(`SELECT * FROM service_tickets ${where} ORDER BY updated_at DESC, id DESC LIMIT ?`)
    .all(...args, limit) as Array<Record<string, unknown>>;

  const tickets = rows.map((r) => mapTicketRow(r));
  if (params?.includeEvents && tickets.length > 0) {
    const evStmt = db.prepare(
      'SELECT * FROM service_ticket_events WHERE ticket_id = ? ORDER BY created_at ASC, id ASC'
    );
    for (const t of tickets) {
      const evRows = evStmt.all(t.id) as Array<Record<string, unknown>>;
      t.events = evRows.map((e) => ({
        id: Number(e.id),
        ticketId: Number(e.ticket_id),
        actor: String(e.actor),
        eventType: String(e.event_type),
        note: String(e.note),
        createdAt: String(e.created_at),
      }));
    }
  }
  return tickets;
}

export function getServiceTicketById(id: number): ServiceTicketRecord | null {
  const row = db
    .prepare('SELECT * FROM service_tickets WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const ticket = mapTicketRow(row);
  const evRows = db
    .prepare('SELECT * FROM service_ticket_events WHERE ticket_id = ? ORDER BY created_at ASC, id ASC')
    .all(ticket.id) as Array<Record<string, unknown>>;
  ticket.events = evRows.map((e) => ({
    id: Number(e.id),
    ticketId: Number(e.ticket_id),
    actor: String(e.actor),
    eventType: String(e.event_type),
    note: String(e.note),
    createdAt: String(e.created_at),
  }));
  return ticket;
}

export function createServiceTicket(input: {
  customerPhone: string;
  customerName?: string | null;
  conversationId?: string | null;
  category: ServiceTicketCategory;
  subject: string;
  description?: string;
  urgency?: ServiceTicketUrgency;
  assignee?: string;
  dedupKey?: string | null;
  linkTask?: boolean;
  notifyManagers?: boolean;
  actor?: string;
}): { ticket: ServiceTicketRecord; duplicate: boolean } {
  const normPhone = normalizePhoneNumber(input.customerPhone) ?? input.customerPhone.trim();
  if (input.dedupKey) {
    const existing = db
      .prepare('SELECT * FROM service_tickets WHERE dedup_key = ?')
      .get(input.dedupKey) as Record<string, unknown> | undefined;
    if (existing) {
      return { ticket: mapTicketRow(existing), duplicate: true };
    }
  }

  const now = new Date().toISOString();
  const shortId = crypto.randomBytes(3).toString('hex').toUpperCase();
  const ticketCode = `SRV-${shortId}`;
  const urgency: ServiceTicketUrgency = input.urgency ?? (
    ['complaint', 'payment_issue', 'cancellation_request', 'compensation_request'].includes(input.category)
      ? 'high'
      : 'medium'
  );
  const status: ServiceTicketStatus =
    ['cancellation_request', 'compensation_request', 'manager_request'].includes(input.category)
      ? 'waiting_manager'
      : 'new';

  let linkedTaskId: number | null = null;
  if (input.linkTask !== false) {
    try {
      const taskPriority = urgency === 'critical' ? 'urgent' : urgency;
      const task = createTask({
        title: `[${ticketCode}] ${input.subject.slice(0, 80)}`,
        description: `${input.customerName ?? normPhone}: ${input.description ?? input.subject}`.slice(0, 500),
        assignee: input.assignee ?? '',
        priority: taskPriority,
        status: 'open',
      });
      linkedTaskId = task.id;
    } catch {
      linkedTaskId = null;
    }
  }

  const res = db.prepare(`
    INSERT INTO service_tickets (
      ticket_code, dedup_key, customer_phone, customer_name, conversation_id,
      category, subject, description, urgency, status, assignee, linked_task_id,
      last_handled_at, resolved_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)
  `).run(
    ticketCode,
    input.dedupKey ?? null,
    normPhone,
    input.customerName ?? null,
    input.conversationId ?? null,
    input.category,
    input.subject.trim().slice(0, 140),
    (input.description ?? '').trim().slice(0, 1500),
    urgency,
    status,
    (input.assignee ?? '').trim().slice(0, 80),
    linkedTaskId,
    now,
    now
  );

  const ticketId = Number(res.lastInsertRowid);
  db.prepare(`
    INSERT INTO service_ticket_events (ticket_id, actor, event_type, note, created_at)
    VALUES (?, ?, 'created', ?, ?)
  `).run(ticketId, input.actor ?? 'system', `נפתחה פניית שירות (${TICKET_CATEGORY_LABELS[input.category]})`, now);

  if (
    input.notifyManagers &&
    (urgency === 'high' || urgency === 'critical' || status === 'waiting_manager')
  ) {
    try {
      enqueueAlertForAllManagers({
        eventKeyBase: `ticket:${ticketCode}`,
        alertType: 'handoff_context',
        severity: urgency === 'critical' ? 'critical' : 'warning',
        customerPhone: normPhone,
        customerName: input.customerName ?? null,
        conversationId: input.conversationId ?? null,
        title: `פניית שירות ${ticketCode}: ${input.subject.slice(0, 60)}`,
        messageText: `נפתחה פניית שירות ${ticketCode}\nלקוח: ${input.customerName ?? normPhone}\nנושא: ${input.subject}\nדחיפות: ${urgency}`,
      });
    } catch {
      // Never block ticket creation if alert queue fails
    }
  }

  return { ticket: getServiceTicketById(ticketId)!, duplicate: false };
}

export function updateServiceTicket(
  id: number,
  patch: Partial<{
    status: ServiceTicketStatus;
    urgency: ServiceTicketUrgency;
    assignee: string;
    note: string;
    actor: string;
  }>
): ServiceTicketRecord | null {
  const existing = getServiceTicketById(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextStatus = patch.status ?? existing.status;
  const nextUrgency = patch.urgency ?? existing.urgency;
  const nextAssignee = patch.assignee !== undefined ? patch.assignee.trim().slice(0, 80) : existing.assignee;
  const resolvedAt =
    (nextStatus === 'resolved' || nextStatus === 'closed') && !existing.resolvedAt
      ? now
      : nextStatus !== 'resolved' && nextStatus !== 'closed'
        ? null
        : existing.resolvedAt;

  db.prepare(`
    UPDATE service_tickets
    SET status = ?, urgency = ?, assignee = ?, last_handled_at = ?, resolved_at = ?, updated_at = ?
    WHERE id = ?
  `).run(nextStatus, nextUrgency, nextAssignee, now, resolvedAt, now, id);

  if (patch.note?.trim() || patch.status !== undefined || patch.assignee !== undefined) {
    const noteText =
      patch.note?.trim() ||
      `עודכן סטטוס ל-${nextStatus}${patch.assignee !== undefined ? ` · אחראי: ${nextAssignee || 'ללא'}` : ''}`;
    db.prepare(`
      INSERT INTO service_ticket_events (ticket_id, actor, event_type, note, created_at)
      VALUES (?, ?, 'updated', ?, ?)
    `).run(id, patch.actor ?? 'admin', noteText.slice(0, 500), now);
  }

  if (existing.linkedTaskId) {
    try {
      const taskStatus =
        nextStatus === 'resolved' || nextStatus === 'closed'
          ? 'completed'
          : nextStatus === 'in_progress' || nextStatus === 'waiting_customer' || nextStatus === 'waiting_manager'
            ? 'in_progress'
            : 'open';
      updateTask(existing.linkedTaskId, {
        status: taskStatus,
        ...(patch.assignee !== undefined ? { assignee: nextAssignee } : {}),
      });
    } catch {
      // ignore if task was deleted manually
    }
  }

  return getServiceTicketById(id);
}

/**
 * Lists the 10 preview-by-default proactive communication templates.
 */
export function listLifecycleTemplates(): LifecycleProactiveTemplate[] {
  const rows = db
    .prepare('SELECT * FROM lifecycle_proactive_templates ORDER BY rowid ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    templateKey: String(r.template_key) as ProactiveTemplateKey,
    title: String(r.title),
    description: String(r.description),
    enabled: Number(r.enabled) === 1,
    previewOnly: Number(r.preview_only) === 1,
    requiresLiveArboxField: r.requires_live_arbox_field ? String(r.requires_live_arbox_field) : null,
    cooldownDays: Number(r.cooldown_days ?? 14),
    defaultDraft: String(r.default_draft),
    updatedAt: String(r.updated_at),
  }));
}

export function updateLifecycleTemplate(
  templateKey: string,
  patch: Partial<{ enabled: boolean; previewOnly: boolean; cooldownDays: number; defaultDraft: string }>
): LifecycleProactiveTemplate | null {
  const row = db
    .prepare('SELECT * FROM lifecycle_proactive_templates WHERE template_key = ?')
    .get(templateKey) as Record<string, unknown> | undefined;
  if (!row) return null;

  const nextEnabled = typeof patch.enabled === 'boolean' ? patch.enabled : Number(row.enabled) === 1;
  const nextPreview = typeof patch.previewOnly === 'boolean' ? patch.previewOnly : Number(row.preview_only) === 1;
  const nextCooldown =
    typeof patch.cooldownDays === 'number' && Number.isFinite(patch.cooldownDays)
      ? Math.min(Math.max(Math.round(patch.cooldownDays), 1), 365)
      : Number(row.cooldown_days ?? 14);
  const nextDraft =
    typeof patch.defaultDraft === 'string' && patch.defaultDraft.trim()
      ? patch.defaultDraft.trim().slice(0, 600)
      : String(row.default_draft);

  db.prepare(`
    UPDATE lifecycle_proactive_templates
    SET enabled = ?, preview_only = ?, cooldown_days = ?, default_draft = ?, updated_at = ?
    WHERE template_key = ?
  `).run(nextEnabled ? 1 : 0, nextPreview ? 1 : 0, nextCooldown, nextDraft, new Date().toISOString(), templateKey);

  return listLifecycleTemplates().find((t) => t.templateKey === templateKey) ?? null;
}

export function getOnboardingJourneyDrafts(customerName?: string | null): OnboardingJourneyStep[] {
  const first = customerName && !/^\+?\d/.test(customerName) ? ` ${customerName.split(/\s+/)[0]}` : '';
  return [
    {
      stepKey: 'immediate_welcome',
      label: 'מיד לאחר הצטרפות',
      delayDays: 0,
      previewOnly: true,
      requiresManagerApproval: true,
      draftMessage: `היי${first}! איזה כיף שהצטרפת ל-No Limits Studio. תרגיש חופשי לכתוב כאן בכל שאלה על שעות, אימונים או ההרשמה.`,
    },
    {
      stepKey: 'day_3_checkin',
      label: 'לאחר 3 ימים',
      delayDays: 3,
      previewOnly: true,
      requiresManagerApproval: true,
      draftMessage: `היי${first}, עברו כמה ימים מאז שהצטרפת — הסתדרת עם ההתנהלות וההרשמה לאימונים? אם משהו לא ברור, אני כאן.`,
    },
    {
      stepKey: 'day_14_satisfaction',
      label: 'לאחר שבועיים',
      delayDays: 14,
      previewOnly: true,
      requiresManagerApproval: true,
      draftMessage: `היי${first}, איך מרגיש לך עד כה בסטודיו? נשמח לשמוע אם יש משהו שאפשר לשפר או לעזור בו.`,
    },
  ];
}

/**
 * Strictly READ-ONLY / PREVIEW class registration/cancellation/waitlist check.
 * ZERO live Arbox write calls are made — liveWriteSupported is always false.
 */
export function previewClassAction(params: {
  action: 'register' | 'cancel' | 'waitlist';
  verifiedPhone: string;
  sessionTitleOrId?: string;
}): ClassActionPreviewResult {
  const identityInfo = buildSingleCustomerLifecycleProfile(params.verifiedPhone);
  const isVerifiedMember =
    identityInfo &&
    ['active_member', 'expiring_member', 'punch_card_member'].includes(identityInfo.identity);

  let matchedSession: {
    name: string;
    session_date: string;
    start_time: string;
    available_spots: number | null;
    waitlist_count: number | null;
  } | undefined;

  if (tableExists('arbox_sessions') && params.sessionTitleOrId?.trim()) {
    const q = `%${params.sessionTitleOrId.trim()}%`;
    matchedSession = db
      .prepare(
        `SELECT name, session_date, start_time, available_spots, waitlist_count
         FROM arbox_sessions
         WHERE arbox_schedule_id = ? OR name LIKE ?
         ORDER BY session_date ASC, start_time ASC
         LIMIT 1`
      )
      .get(params.sessionTitleOrId.trim(), q) as typeof matchedSession;
  }

  const requiredChecks = [
    'אימות זהות בעל המנוי ומניעת פעולה על משתמש אחר',
    'בדיקת זמינות עדכנית ישירות מול Arbox (לא רק Cache)',
    'מניעת הרשמה/ביטול כפול באמצעות Idempotency Key',
    'אימות הצלחת הפעולה מול Arbox לפני הודעת אישור ללקוח',
  ];

  let blockedReason: string | null = null;
  if (!identityInfo || identityInfo.hasAmbiguousProfiles || !isVerifiedMember) {
    blockedReason = 'זהות המנוי אינה מאומתת כפעילה — פעולה חסומה ונדרשת העברה למנהל.';
  } else if (
    params.action === 'register' &&
    matchedSession &&
    matchedSession.available_spots !== null &&
    matchedSession.available_spots <= 0
  ) {
    blockedReason = 'אין מקומות פנויים באימון — יש להציע רשימת המתנה.';
  }

  return {
    action: params.action,
    allowedInPreview: blockedReason === null,
    liveWriteSupported: false,
    blockedReason,
    sessionTitle: matchedSession?.name ?? null,
    sessionTime: matchedSession ? `${matchedSession.session_date} ${matchedSession.start_time}` : null,
    spotsLeft: matchedSession?.available_spots ?? null,
    waitlistCount: matchedSession?.waitlist_count ?? null,
    requiredChecks,
    summary:
      blockedReason ??
      'תצוגה מקדימה בלבד: כתיבת הרשמה/ביטול אימון ישירה ל-Arbox אינה מחוברת לנתיב כתיבה מאומת ולכן לא בוצעה פעולה אמיתית.',
  };
}

/**
 * Builds Customer 360° Lifecycle profiles strictly from real SQLite data (4-tier provenance).
 */
export function listCustomerLifecycleProfiles(nowMs = Date.now()): CustomerLifecycle360Profile[] {
  const hasCustomers = tableExists('customers');
  const hasFreeze = tableExists('membership_freeze_requests');
  const hasTasks = tableExists('tasks');

  const customers = hasCustomers
    ? (db.prepare('SELECT id, full_name, phone, status, conversation_id, created_at, updated_at FROM customers').all() as Array<{
        id: number;
        full_name: string;
        phone: string;
        status: string;
        conversation_id: string | null;
        created_at: string;
        updated_at: string;
      }>)
    : [];

  const conversations = db
    .prepare('SELECT id, phone, contact_name, manual_takeover, last_message_at, created_at FROM conversations ORDER BY COALESCE(last_message_at, created_at) DESC LIMIT 400')
    .all() as Array<{
      id: string;
      phone: string;
      contact_name: string;
      manual_takeover: number;
      last_message_at: string | null;
      created_at: string;
    }>;

  const cacheRows = db
    .prepare('SELECT * FROM customer_lifecycle_cache')
    .all() as Array<Record<string, unknown>>;
  const cacheByPhone = new Map<string, Record<string, unknown>>();
  for (const row of cacheRows) {
    cacheByPhone.set(String(row.normalized_phone), row);
  }

  // Group CRM customers by normalized phone to detect ambiguous duplicates
  const crmByPhone = new Map<string, typeof customers>();
  for (const c of customers) {
    const norm = normalizePhoneNumber(c.phone) ?? c.phone.trim();
    const list = crmByPhone.get(norm) ?? [];
    list.push(c);
    crmByPhone.set(norm, list);
  }

  const convByPhone = new Map<string, (typeof conversations)[number]>();
  for (const cv of conversations) {
    const norm = normalizePhoneNumber(cv.phone) ?? cv.phone.trim();
    if (!convByPhone.has(norm)) convByPhone.set(norm, cv);
  }

  const tickets = listServiceTickets({ limit: 300 });
  const ticketsByPhone = new Map<string, ServiceTicketRecord[]>();
  for (const t of tickets) {
    const norm = normalizePhoneNumber(t.customerPhone) ?? t.customerPhone;
    const list = ticketsByPhone.get(norm) ?? [];
    list.push(t);
    ticketsByPhone.set(norm, list);
  }

  const freezeByPhone = new Map<string, string[]>();
  if (hasFreeze) {
    const fRows = db
      .prepare('SELECT customer_phone, status FROM membership_freeze_requests ORDER BY updated_at DESC LIMIT 300')
      .all() as Array<{ customer_phone: string; status: string }>;
    for (const f of fRows) {
      const norm = normalizePhoneNumber(f.customer_phone) ?? f.customer_phone;
      const list = freezeByPhone.get(norm) ?? [];
      list.push(f.status);
      freezeByPhone.set(norm, list);
    }
  }

  const openTaskCountByConv = new Map<string, number>();
  if (hasTasks) {
    const tRows = db
      .prepare("SELECT related_conversation_id, COUNT(*) AS cnt FROM tasks WHERE status != 'completed' AND related_conversation_id IS NOT NULL GROUP BY related_conversation_id")
      .all() as Array<{ related_conversation_id: string; cnt: number }>;
    for (const tr of tRows) {
      openTaskCountByConv.set(tr.related_conversation_id, Number(tr.cnt));
    }
  }

  const allPhones = new Set<string>([
    ...crmByPhone.keys(),
    ...convByPhone.keys(),
    ...cacheByPhone.keys(),
    ...ticketsByPhone.keys(),
  ]);

  const profiles: CustomerLifecycle360Profile[] = [];

  for (const normPhone of allPhones) {
    const crmList = crmByPhone.get(normPhone) ?? [];
    const hasAmbiguousProfiles = crmList.length > 1;
    const crm = crmList.length === 1 ? crmList[0] : null;
    const conv = convByPhone.get(normPhone) ?? null;
    const cache = cacheByPhone.get(normPhone) ?? null;
    const phoneTickets = ticketsByPhone.get(normPhone) ?? [];
    const freezeStatuses = freezeByPhone.get(normPhone) ?? [];
    const state = conv ? getConversationState(conv.id, normPhone) : null;

    const openTickets = phoneTickets.filter((t) => t.status !== 'resolved' && t.status !== 'closed');
    const hasCancellationRequest = openTickets.some((t) => t.category === 'cancellation_request');
    const hasPaymentIssue =
      Boolean(cache && Number(cache.payment_issue) === 1) ||
      openTickets.some((t) => t.category === 'payment_issue');
    const hasCriticalComplaint = openTickets.some(
      (t) =>
        (t.category === 'complaint' || t.category === 'compensation_request') &&
        (t.urgency === 'high' || t.urgency === 'critical')
    );
    const hasManagerEscalation =
      openTickets.some((t) => t.status === 'waiting_manager' || t.category === 'manager_request') ||
      Boolean(state?.awaitingHandoffConfirm);

    let freezeStatusVal: CustomerLifecycle360Profile['freezeStatus']['value'] = 'unknown';
    let freezeSource: DataProvenanceSource = 'unverified';
    if (cache && cache.freeze_status && cache.freeze_status !== 'unknown') {
      freezeStatusVal = String(cache.freeze_status) as CustomerLifecycle360Profile['freezeStatus']['value'];
      freezeSource = String(cache.source) as DataProvenanceSource;
    } else if (freezeStatuses.includes('executed_in_arbox')) {
      freezeStatusVal = 'frozen';
      freezeSource = 'verified_arbox';
    } else if (freezeStatuses.some((s) => ['pending_approval', 'approved_pending_manual_action', 'needs_review'].includes(s))) {
      freezeStatusVal = 'pending';
      freezeSource = 'system_inferred';
    } else if (crm || conv) {
      freezeStatusVal = 'none';
      freezeSource = 'system_inferred';
    }

    const membershipEndDateVal = cache?.membership_end_date ? String(cache.membership_end_date) : null;
    const daysUntilExpiry = daysUntilYmd(membershipEndDateVal, nowMs);
    const cacheSource = cache ? (String(cache.source) as DataProvenanceSource) : 'unverified';
    const membershipStatus = cache?.membership_status ? String(cache.membership_status) : null;
    const lastActivityAt = conv?.last_message_at ?? crm?.updated_at ?? (cache?.updated_at ? String(cache.updated_at) : null);
    const daysSinceLastActivity = daysBetween(lastActivityAt, nowMs);
    const daysSinceAttendance = cache?.attendance_last_date
      ? daysBetween(String(cache.attendance_last_date), nowMs)
      : null;

    const { identity, reason } = resolveUnifiedLifecycleIdentity({
      hasAmbiguousProfiles,
      isIdentifiedPhone: Boolean(normPhone && normPhone.replace(/\D/g, '').length >= 7),
      hasManagerEscalation,
      hasCancellationRequest,
      hasPaymentIssue,
      freezeStatus: freezeStatusVal,
      membershipType: cache?.membership_type ? String(cache.membership_type) : null,
      membershipStatus,
      daysUntilExpiry,
      crmCustomerStatus: crm?.status ?? null,
      hasPriorConversation: Boolean(conv && (state?.turnCount ?? 0) > 1),
      daysSinceLastMessage: daysSinceLastActivity,
    });

    const churnRisk = classifyChurnRisk({
      hasCancellationRequest,
      hasPaymentIssue,
      hasCriticalOrRepeatedComplaints: hasCriticalComplaint,
      hasUnresolvedServiceIssue: openTickets.some((t) => ['service_issue', 'system_issue', 'registration_issue'].includes(t.category)),
      daysUntilMembershipEnd: daysUntilExpiry,
      membershipExpired: identity === 'expired_member',
      daysSinceLastAttendance: daysSinceAttendance,
      expressedDesireToLeave: hasCancellationRequest,
      openTicketsCount: openTickets.length,
    });

    let prefs: string[] = [];
    try {
      prefs = JSON.parse(String(cache?.communication_prefs_json ?? '[]'));
      if (!Array.isArray(prefs)) prefs = [];
    } catch {
      prefs = [];
    }

    const nameVal = hasAmbiguousProfiles
      ? null
      : (cache?.verified_name ? String(cache.verified_name) : null) ??
        crm?.full_name ??
        state?.customerName ??
        conv?.contact_name ??
        null;
    const nameSource: DataProvenanceSource = cache?.verified_name
      ? cacheSource
      : state?.customerName
        ? 'customer_provided'
        : crm?.full_name
          ? 'system_inferred'
          : 'unverified';

    const confirmedFacts = (state?.memoryFacts ?? []).map((f) => ({
      key: f.key,
      value: f.value,
      source: (f.source === 'customer_verified' ? 'customer_provided' : 'system_inferred') as DataProvenanceSource,
      updatedAt: f.updatedAt,
    }));

    const optedOut = Boolean(state?.optOutRequested);
    const marketingConsentVal = optedOut ? 'opted_out' : crm || conv ? 'unknown' : 'unknown';

    profiles.push({
      key: `cust:${normPhone}`,
      phone: crm?.phone ?? conv?.phone ?? normPhone,
      normalizedPhone: normPhone,
      conversationId: conv?.id ?? crm?.conversation_id ?? null,
      identity,
      identityConfidence: hasAmbiguousProfiles
        ? 'ambiguous'
        : cache?.source === 'verified_arbox'
          ? 'verified'
          : crm
            ? 'crm_matched'
            : 'unverified',
      identityReason: reason,
      verifiedName: { value: nameVal, source: nameSource, updatedAt: lastActivityAt },
      customerStatus: {
        value: identity,
        source: cache?.source === 'verified_arbox' ? 'verified_arbox' : 'system_inferred',
        updatedAt: lastActivityAt,
      },
      membershipType: {
        value: hasAmbiguousProfiles ? null : cache?.membership_type ? String(cache.membership_type) : null,
        source: cache?.membership_type ? cacheSource : 'unverified',
        updatedAt: cache?.synced_at ? String(cache.synced_at) : null,
      },
      joinedAt: {
        value: hasAmbiguousProfiles ? null : cache?.joined_at ? String(cache.joined_at) : crm?.created_at ?? null,
        source: cache?.joined_at ? cacheSource : crm?.created_at ? 'system_inferred' : 'unverified',
        updatedAt: crm?.created_at ?? null,
      },
      membershipEndDate: {
        value: hasAmbiguousProfiles ? null : membershipEndDateVal,
        source: membershipEndDateVal ? cacheSource : 'unverified',
        updatedAt: cache?.synced_at ? String(cache.synced_at) : null,
      },
      remainingEntries: {
        value:
          hasAmbiguousProfiles || cache?.remaining_entries === null || cache?.remaining_entries === undefined
            ? null
            : Number(cache.remaining_entries),
        source:
          cache?.remaining_entries !== null && cache?.remaining_entries !== undefined
            ? cacheSource
            : 'unverified',
        updatedAt: cache?.synced_at ? String(cache.synced_at) : null,
      },
      freezeStatus: {
        value: hasAmbiguousProfiles ? 'unknown' : freezeStatusVal,
        source: hasAmbiguousProfiles ? 'unverified' : freezeSource,
        updatedAt: lastActivityAt,
      },
      communicationPreferences: {
        value: prefs,
        source: prefs.length > 0 ? 'customer_provided' : 'unverified',
        updatedAt: cache?.updated_at ? String(cache.updated_at) : null,
      },
      marketingConsent: {
        value: marketingConsentVal,
        source: optedOut ? 'customer_provided' : 'unverified',
        updatedAt: state?.optOutAt ?? null,
      },
      confirmedFacts,
      previousQuestionsCount: state?.turnCount ?? 0,
      openTicketsCount: openTickets.length,
      openTasksCount: conv ? openTaskCountByConv.get(conv.id) ?? 0 : 0,
      managerEscalationsCount: phoneTickets.filter((t) => t.status === 'waiting_manager').length,
      daysSinceLastActivity,
      churnRisk,
      assignee: openTickets[0]?.assignee ?? '',
      lastActivityAt,
      hasAmbiguousProfiles,
      dataPrivacyNote: 'לא נשמר מידע רפואי או רגיש שאינו נדרש לשירות. הלקוח רשאי לבקש תיקון או מחיקה של פרטים שמורים.',
    });
  }

  return profiles.sort((a, b) => {
    const score = (p: CustomerLifecycle360Profile) =>
      p.churnRisk.level === 'manager_required'
        ? 4
        : p.churnRisk.level === 'high'
          ? 3
          : p.churnRisk.level === 'medium'
            ? 2
            : 1;
    return score(b) - score(a);
  });
}

export function buildSingleCustomerLifecycleProfile(phone: string): CustomerLifecycle360Profile | null {
  const norm = normalizePhoneNumber(phone) ?? phone.trim();
  return listCustomerLifecycleProfiles().find((p) => p.normalizedPhone === norm) ?? null;
}

/**
 * Generates READ-ONLY renewal draft queue for expiring/expired memberships.
 * Never charges, renews, or sends messages automatically.
 */
export function listRenewalCandidates(now: Date = new Date()): RenewalCandidateRecord[] {
  const nowMs = now.getTime();
  const sendCheck = isAllowedProactiveSendTime(now);
  const rows = db
    .prepare(
      `SELECT * FROM customer_lifecycle_cache
       WHERE membership_end_date IS NOT NULL
       ORDER BY membership_end_date ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const convs = db
    .prepare('SELECT id, phone, contact_name, manual_takeover FROM conversations')
    .all() as Array<{ id: string; phone: string; contact_name: string; manual_takeover: number }>;
  const convByPhone = new Map<string, (typeof convs)[number]>();
  for (const cv of convs) {
    convByPhone.set(normalizePhoneNumber(cv.phone) ?? cv.phone, cv);
  }

  const out: RenewalCandidateRecord[] = [];
  for (const row of rows) {
    const normPhone = String(row.normalized_phone);
    const endDate = String(row.membership_end_date);
    const daysUntilExpiry = daysUntilYmd(endDate, nowMs);
    if (daysUntilExpiry === null || daysUntilExpiry > 30) continue;

    const conv = convByPhone.get(normPhone);
    const state = conv ? getConversationState(conv.id, normPhone) : null;
    const optedOut = Boolean(state?.optOutRequested);
    const alreadyRenewed = Number(row.already_renewed) === 1;
    const lastOutreachAt = row.last_renewal_outreach_at ? String(row.last_renewal_outreach_at) : null;
    const daysSinceOutreach = daysBetween(lastOutreachAt, nowMs);

    let blockedReason: string | null = null;
    if (alreadyRenewed) {
      blockedReason = 'הלקוח כבר חידש מנוי — ללא פנייה כפולה';
    } else if (optedOut) {
      blockedReason = 'הלקוח ביקש להפסיק הודעות (Opt-out)';
    } else if (conv?.manual_takeover) {
      blockedReason = 'השיחה נמצאת במצב השתלטות ידנית של מנהל';
    } else if (daysSinceOutreach !== null && daysSinceOutreach < 14) {
      blockedReason = `נשלחה/נוצרה פניית חידוש לפני ${daysSinceOutreach} ימים בלבד`;
    } else if (!sendCheck.allowed) {
      blockedReason = sendCheck.reason;
    }

    const trimmedVerifiedName =
      typeof row.verified_name === 'string' ? row.verified_name.trim() : '';
    const name = trimmedVerifiedName || conv?.contact_name?.trim() || normPhone;
    const membershipType = row.membership_type ? String(row.membership_type) : 'מנוי';

    out.push({
      phone: normPhone,
      customerName: name,
      membershipType,
      membershipEndDate: endDate,
      daysUntilExpiry,
      alreadyRenewed,
      optOutRequested: optedOut,
      eligibleForDraft: blockedReason === null,
      blockedReason,
      draftMessage: `היי ${name.split(/\s+/)[0]}, עדכון שירותי לקראת סיום המנוי (${endDate}). אם תרצה לבדוק חידוש — אלו המחירים הרשמיים: ${CANONICAL_MONTHLY_SUMMARY}.`,
      lastOutreachAt,
      canonicalMonthlyOptions: CANONICAL_MONTHLY_SUMMARY,
    });
  }
  return out;
}

/**
 * Honest retention & service BI metrics derived strictly from SQLite.
 * Missing data is returned as null (displayed as "אין מספיק נתונים").
 */
export function getLifecycleAnalyticsReport(): LifecycleAnalyticsReport {
  const profiles = listCustomerLifecycleProfiles();
  const tickets = listServiceTickets({ limit: 500 });
  const freezeCount = tableExists('membership_freeze_requests')
    ? Number((db.prepare('SELECT COUNT(*) AS cnt FROM membership_freeze_requests').get() as { cnt: number }).cnt ?? 0)
    : 0;

  const expiringMembersCount = profiles.filter((p) => p.identity === 'expiring_member').length;
  const expiredMembersCount = profiles.filter((p) => p.identity === 'expired_member').length;
  const cancellationRequestsCount = tickets.filter((t) => t.category === 'cancellation_request').length;
  const openServiceIssuesCount = tickets.filter((t) => t.status !== 'resolved' && t.status !== 'closed').length;
  const resolvedTickets = tickets.filter((t) => t.resolvedAt !== null);

  const avgTicketResolutionHours =
    resolvedTickets.length > 0
      ? Math.round((resolvedTickets.reduce((sum, t) => sum + t.hoursOpen, 0) / resolvedTickets.length) * 10) / 10
      : null;

  const ticketResolutionRatePercent =
    tickets.length > 0
      ? Math.round((resolvedTickets.length / tickets.length) * 1000) / 10
      : null;

  const renewalBaseRows = db
    .prepare('SELECT already_renewed, membership_end_date FROM customer_lifecycle_cache WHERE membership_end_date IS NOT NULL')
    .all() as Array<{ already_renewed: number; membership_end_date: string }>;
  const renewalRatePercent =
    renewalBaseRows.length > 0
      ? Math.round((renewalBaseRows.filter((r) => Number(r.already_renewed) === 1).length / renewalBaseRows.length) * 1000) / 10
      : null;

  const categoryCounts = new Map<ServiceTicketCategory, number>();
  for (const t of tickets) {
    categoryCounts.set(t.category, (categoryCounts.get(t.category) ?? 0) + 1);
  }
  const commonIssueCategories = Array.from(categoryCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([category, count]) => ({
      category,
      label: TICKET_CATEGORY_LABELS[category],
      count,
    }));

  const dataNotes: string[] = [];
  if (renewalRatePercent === null) {
    dataNotes.push('שיעור חידוש מנויים: אין מספיק נתוני תאריך סיום מנוי מסונכרנים מ-Arbox.');
  }
  dataNotes.push('לקוחות שחזרו לאחר היעדרות: דורש סנכרון היסטוריית נוכחות מלאה מ-Arbox (אינו זמין כרגע ב-API הפעיל).');
  dataNotes.push('המדדים המוצגים מחושבים אך ורק מנתונים אמיתיים במסד הנתונים המקומי.');

  return {
    generatedAt: new Date().toISOString(),
    renewalRatePercent,
    expiringMembersCount,
    expiredMembersCount,
    cancellationRequestsCount,
    freezeRequestsCount: freezeCount,
    openServiceIssuesCount,
    totalServiceTicketsCount: tickets.length,
    avgTicketResolutionHours,
    ticketResolutionRatePercent,
    returnedAfterAbsenceCount: null, // honest null until attendance history API is verified
    managerEscalationsCount: tickets.filter((t) => t.status === 'waiting_manager').length,
    commonIssueCategories,
    dataNotes,
  };
}

export function getLifecycleCenterSnapshot(): LifecycleCenterSnapshot {
  const profiles = listCustomerLifecycleProfiles();
  const renewals = listRenewalCandidates();
  const tickets = listServiceTickets({ limit: 150, includeEvents: true });
  const templates = listLifecycleTemplates();
  const analytics = getLifecycleAnalyticsReport();
  const caps = getArboxApiCapabilities();
  const openManagerTasks = tableExists('tasks')
    ? Number((db.prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE status != 'completed'").get() as { cnt: number }).cnt ?? 0)
    : 0;

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      totalIdentifiedCustomers: profiles.filter((p) => p.identity !== 'unverified_identity').length,
      activeMembers: profiles.filter((p) => ['active_member', 'expiring_member', 'punch_card_member'].includes(p.identity)).length,
      expiringMembers: profiles.filter((p) => p.identity === 'expiring_member').length,
      expiredMembers: profiles.filter((p) => p.identity === 'expired_member').length,
      frozenMembers: profiles.filter((p) => p.identity === 'frozen_member').length,
      atRiskMembers: profiles.filter((p) => ['medium', 'high', 'manager_required'].includes(p.churnRisk.level)).length,
      openServiceTickets: tickets.filter((t) => t.status !== 'resolved' && t.status !== 'closed').length,
      pendingComplaints: tickets.filter((t) => t.category === 'complaint' && t.status !== 'resolved' && t.status !== 'closed').length,
      openManagerTasks,
      upcomingRenewals: renewals.length,
      needsAttention: profiles.filter(
        (p) =>
          p.identity === 'manager_attention_required' ||
          p.identity === 'payment_issue_member' ||
          p.identity === 'cancellation_request' ||
          p.churnRisk.level === 'manager_required' ||
          p.openTicketsCount > 0
      ).length,
      unverifiedOrAmbiguous: profiles.filter((p) => p.identity === 'unverified_identity').length,
    },
    profiles,
    renewals,
    tickets,
    templates,
    analytics,
    studioHolidays: listStudioHolidays(),
    arboxCapabilities: {
      scheduleRead: caps.scheduleRead,
      membershipRead: caps.membershipRead,
      holdsRead: caps.holdsRead,
      freezeWriteRequiresApproval: true,
      classBookingWriteLive: false,
      attendanceHistoryLive: false,
      billingRenewalWriteLive: false,
    },
  };
}
