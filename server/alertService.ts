import crypto from 'node:crypto';
import {
  countInboundMessagesInConversation,
  enqueueManagerAlert,
  getAlertCooldown,
  getContactProfile,
  getIsraelDailyActivityStats,
  getIsraelDateString,
  getIsraelHour,
  getManagerAlertByEventKey,
  listDuePendingManagerAlerts,
  markContactPricingInquiry,
  markContactReturningAlertSent,
  markContactSummarySent,
  markManagerAlertAttemptStart,
  markManagerAlertFailed,
  markManagerAlertSent,
  markNewCustomerAlertFlag,
  registerContactTouch,
  saveConversationSummaryRecord,
  scheduleManagerAlertRetry,
  upsertAlertCooldown,
  type IsraelDailyStats,
} from './alertsDb.ts';
import {
  DEFAULT_HANDOFF_ALERT_PHONE,
  PERMANENT_SYSTEM_ALERT_PHONES,
} from './config.ts';
import { getDatabaseHealthInfo } from './backupService.ts';
import {
  db,
  getConfiguredHandoffAlertPhones,
  getConversationById,
  getRecentMessagesForContext,
  logActivity,
  pruneOldTransientRecords,
} from './db.ts';
import { generateConversationSummaryWithGemini } from './geminiService.ts';
import {
  formatInternationalPhoneE164,
  normalizePhoneNumber,
  phoneToWhatsAppJid,
} from './phone.ts';
import type {
  ManagerAlertQueueRecord,
  ManagerAlertSeverity,
  ManagerAlertType,
} from '../shared/types.ts';

export const PRIMARY_MANAGER_ALERT_PHONE =
  formatInternationalPhoneE164(DEFAULT_HANDOFF_ALERT_PHONE) ?? '+972502792572';

const RETRY_DELAYS_MS = [15_000, 45_000, 120_000, 300_000];
const SUMMARY_MIN_INBOUND = 5;
const SUMMARY_FOLLOWUP_DELTA = 5;
const SUMMARY_IDLE_MS = 2 * 60 * 1000;
const RETURNING_GAP_HOURS = 72; // 3 days
const FAULT_COOLDOWN_MS = 10 * 60 * 1000;
const CRITICAL_FAULT_COOLDOWN_MS = 5 * 60 * 1000;
const SCHEDULER_INTERVAL_MS = 60_000;

const EXPIRY_NEW_CUSTOMER_MS = 48 * 60 * 60 * 1000;
const EXPIRY_RETURNING_MS = 24 * 60 * 60 * 1000;
const EXPIRY_SUMMARY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_FAULT_MS = 6 * 60 * 60 * 1000;
const EXPIRY_DAILY_REPORT_MS = 24 * 60 * 60 * 1000;

export interface ManagerAlertTransport {
  isConnected: () => boolean;
  sendTextToPhone: (
    e164Phone: string,
    text: string
  ) => Promise<{ ok: boolean; waMessageId?: string; error?: string }>;
}

const pendingSummaryTimers = new Map<string, { timer: NodeJS.Timeout; gen: number }>();
const summaryGenerationMap = new Map<string, number>();

let flushInFlight = false;
let flushPendingAgain = false;
let flushIgnoreBackoffAgain = false;
let flushLimitAgain = 0;
let schedulerTimer: NodeJS.Timeout | null = null;
let transportGetter: (() => ManagerAlertTransport) | null = null;
let activeAlertTransport: ManagerAlertTransport | null = null;

export function setManagerAlertTransportProvider(
  provider: (() => ManagerAlertTransport) | null
): void {
  transportGetter = provider;
}

function resolveTransport(explicit?: ManagerAlertTransport): ManagerAlertTransport | null {
  if (explicit) return explicit;
  if (transportGetter) return transportGetter();
  return activeAlertTransport;
}

export function setDirectManagerAlertTransport(transport: ManagerAlertTransport | null): void {
  activeAlertTransport = transport;
}

function formatIsraelDateTime(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return new Date().toLocaleString('he-IL');
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function truncateText(text: string, maxLen = 400): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function getSystemAlertRecipients(explicitTargetPhone?: string): string[] {
  const seen = new Set<string>();
  const recipients: string[] = [];

  const pushNormalized = (raw: string | null | undefined) => {
    if (!raw?.trim()) return;
    const e164 = formatInternationalPhoneE164(raw);
    if (e164 && !seen.has(e164)) {
      seen.add(e164);
      recipients.push(e164);
    }
  };

  if (explicitTargetPhone?.trim()) {
    pushNormalized(explicitTargetPhone);
  } else {
    for (const raw of getConfiguredHandoffAlertPhones()) {
      pushNormalized(raw);
    }
  }

  // Always include permanent system alert recipients on every manager alert path
  for (const permanentRaw of PERMANENT_SYSTEM_ALERT_PHONES) {
    pushNormalized(permanentRaw);
  }

  if (recipients.length === 0) {
    return [PRIMARY_MANAGER_ALERT_PHONE];
  }
  return recipients;
}

function buildRecipientAlertEventKey(eventKeyBase: string, targetPhone: string): string {
  const normalizedTarget = formatInternationalPhoneE164(targetPhone) ?? targetPhone.trim();
  const suffix = normalizedTarget === PRIMARY_MANAGER_ALERT_PHONE ? '' : `:${normalizedTarget}`;
  const maxLen = 180;
  const raw = `${eventKeyBase}${suffix}`;
  if (raw.length <= maxLen) return raw;
  const hash = crypto.createHash('sha256').update(eventKeyBase).digest('hex').slice(0, 12);
  const keepBase = Math.max(16, maxLen - suffix.length - hash.length - 1);
  return `${eventKeyBase.slice(0, keepBase)}#${hash}${suffix}`;
}

export interface ManagerDispatchRecipientResult {
  targetPhone: string;
  targetJid: string | null;
  ok: boolean;
  waMessageId?: string;
  error?: string;
}

/**
 * Single centralized immediate concurrent fan-out dispatcher for ALL manager/system alerts.
 * Guarantees every configured manager and every permanent recipient (+972502792572, +972543936319)
 * is sent the alert simultaneously via Promise.allSettled with complete per-recipient error isolation.
 */
export async function dispatchToAllManagers(params: {
  sendToPhone: (
    targetE164: string,
    targetJid: string
  ) => Promise<{ ok: boolean; waMessageId?: string; error?: string }>;
  explicitTargetPhone?: string;
  onlyExplicitPhone?: boolean;
}): Promise<{
  recipients: string[];
  results: ManagerDispatchRecipientResult[];
  sentCount: number;
  failedCount: number;
  ok: boolean;
  errors: string[];
}> {
  const recipients = params.onlyExplicitPhone && params.explicitTargetPhone?.trim()
    ? (() => {
        const e164 = formatInternationalPhoneE164(params.explicitTargetPhone);
        return e164 ? [e164] : [];
      })()
    : getSystemAlertRecipients(params.explicitTargetPhone);

  if (recipients.length === 0) {
    return {
      recipients: [],
      results: [],
      sentCount: 0,
      failedCount: 0,
      ok: false,
      errors: ['לא הוגדרו מספרי WhatsApp תקינים להתראות מנהל.'],
    };
  }

  const settled = await Promise.allSettled(
    recipients.map(async (targetE164): Promise<ManagerDispatchRecipientResult> => {
      const targetJid = phoneToWhatsAppJid(targetE164);
      if (!targetJid) {
        return {
          targetPhone: targetE164,
          targetJid: null,
          ok: false,
          error: `מספר יעד לא תקין (${targetE164})`,
        };
      }
      const res = await params.sendToPhone(targetE164, targetJid);
      return {
        targetPhone: targetE164,
        targetJid,
        ok: res.ok,
        waMessageId: res.waMessageId,
        error: res.error,
      };
    })
  );

  const results: ManagerDispatchRecipientResult[] = settled.map((s, idx) => {
    if (s.status === 'fulfilled') return s.value;
    const targetE164 = recipients[idx];
    return {
      targetPhone: targetE164,
      targetJid: phoneToWhatsAppJid(targetE164),
      ok: false,
      error: s.reason instanceof Error ? s.reason.message : String(s.reason ?? 'שגיאה בשליחת התראה'),
    };
  });

  const sentCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - sentCount;
  const errors = results
    .filter((r) => !r.ok)
    .map((r) => `${r.targetPhone}: ${r.error || 'כשל בשליחה'}`);

  return {
    recipients,
    results,
    sentCount,
    failedCount,
    ok: sentCount > 0,
    errors,
  };
}

/**
 * Single centralized durable queue fan-out dispatcher for ALL manager/system alerts.
 * Wraps inserts in a SQLite transaction so every configured manager AND every permanent recipient
 * (+972502792572, +972543936319) atomically receives a dedicated row with independent retry tracking.
 */
export function enqueueAlertForAllManagers(params: {
  eventKeyBase: string;
  alertType: ManagerAlertType;
  severity: ManagerAlertSeverity;
  conversationId?: string | null;
  customerPhone?: string | null;
  customerName?: string | null;
  title: string;
  messageText: string;
  metadata?: Record<string, unknown>;
  maxAttempts?: number;
  expiresInMs?: number | null;
  targetPhone?: string;
}): {
  anyCreated: boolean;
  createdCount: number;
  allRecipientsQueued: boolean;
  recipients: string[];
  primaryRecord?: ManagerAlertQueueRecord;
  records: ManagerAlertQueueRecord[];
} {
  const recipients = getSystemAlertRecipients(params.targetPhone);
  const records: ManagerAlertQueueRecord[] = [];
  let anyCreated = false;
  let createdCount = 0;

  const enqueueAllTx = db.transaction(() => {
    for (const targetPhone of recipients) {
      const eventKey = buildRecipientAlertEventKey(params.eventKeyBase, targetPhone);
      const { record, created } = enqueueManagerAlert({
        eventKey,
        alertType: params.alertType,
        severity: params.severity,
        targetPhone,
        conversationId: params.conversationId,
        customerPhone: params.customerPhone,
        customerName: params.customerName,
        title: params.title,
        messageText: params.messageText,
        metadata: params.metadata,
        maxAttempts: params.maxAttempts,
        expiresInMs: params.expiresInMs,
      });
      records.push(record);
      if (created) {
        anyCreated = true;
        createdCount += 1;
      }
    }
  });
  enqueueAllTx();

  const allRecipientsQueued =
    recipients.length > 0 &&
    recipients.every((r) =>
      records.some((rec) => (formatInternationalPhoneE164(rec.targetPhone) ?? rec.targetPhone) === r)
    );

  return {
    anyCreated,
    createdCount,
    allRecipientsQueued,
    recipients,
    primaryRecord: records[0],
    records,
  };
}

export function isManagerAlertMessageTarget(phoneOrRaw: string): boolean {
  const norm = normalizePhoneNumber(phoneOrRaw);
  if (!norm) return false;
  const targets = getSystemAlertRecipients();
  return targets.some((t) => normalizePhoneNumber(t) === norm);
}

// --- Formatters ---

function sanitizeAlertDetail(input: string): string {
  return input
    .replace(/(?:AIza|sk-|ghp_|xox[baprs]-)[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/(SESSION_SECRET|WA_CREDENTIALS_KEY|GEMINI_API_KEY|ARBOX_API_KEY|PASSWORD|SECRET|TOKEN)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/[A-Fa-f0-9]{48,}/g, '[REDACTED_HEX]');
}

function severityLabelHe(severity: ManagerAlertSeverity): string {
  return severity === 'critical' ? 'קריטית 🔴' : severity === 'warning' ? 'בינונית/גבוהה 🟡' : 'מידע 🔵';
}

export function formatNewCustomerAlertMessage(params: {
  displayName: string | null;
  phone: string;
  firstMessage: string;
  atIso: string;
}): string {
  const e164 = formatInternationalPhoneE164(params.phone) ?? params.phone;
  const nameLine = params.displayName?.trim() || 'לא זמין';
  return [
    '🆕 לקוח חדש פנה ל-No Limits!',
    '• סוג אירוע: לקוח חדש',
    `• חשיבות: ${severityLabelHe('info')}`,
    '',
    `👤 שם איש הקשר: ${nameLine}`,
    `📱 מספר טלפון: ${e164}`,
    '💬 הודעה ראשונה:',
    truncateText(sanitizeAlertDetail(params.firstMessage), 500),
    '',
    '🤖 מה הבוט כבר עשה: זיהה פנייה ראשונית והחל לטפל בשיחה לפי המידע הרשמי.',
    '📌 מה עדיין דורש טיפול: מעקב פסיבי בלבד (או התערבות אם הלקוח יבקש נציג).',
    '➡️ צעד מומלץ: לעקוב אחרי סיכום השיחה האוטומטי או להיכנס לשיחה במקרה של עניין גבוה.',
    `🕒 זמן האירוע: ${formatIsraelDateTime(params.atIso)}`,
  ].join('\n');
}

export function formatReturningCustomerAlertMessage(params: {
  displayName: string | null;
  phone: string;
  messageText: string;
  previousLastContactAt: string | null;
  atIso: string;
}): string {
  const e164 = formatInternationalPhoneE164(params.phone) ?? params.phone;
  const nameLine = params.displayName?.trim() || 'לא זמין';
  const prevLine = params.previousLastContactAt
    ? formatIsraelDateTime(params.previousLastContactAt)
    : 'לא ידוע';
  return [
    '🔁 שיחה חדשה מלקוח קיים — No Limits',
    '• סוג אירוע: לקוח חוזר',
    `• חשיבות: ${severityLabelHe('info')}`,
    '',
    `👤 שם איש הקשר: ${nameLine}`,
    `📱 מספר טלפון: ${e164}`,
    `🗓️ פנייה קודמת: ${prevLine}`,
    `💬 הודעה: ${truncateText(sanitizeAlertDetail(params.messageText), 350)}`,
    '',
    '🤖 מה הבוט כבר עשה: זיהה לקוח חוזר ושמר על רצף השיחה.',
    '➡️ צעד מומלץ: לבדוק אם מדובר במתאמן קיים שזקוק לליווי אישי.',
    `🕒 זמן האירוע: ${formatIsraelDateTime(params.atIso)}`,
  ].join('\n');
}

export function formatRegistrationInterestAlertMessage(params: {
  displayName: string | null;
  phone: string;
  messageText: string;
  reason?: string;
  botAction?: string;
  atIso: string;
}): string {
  const e164 = formatInternationalPhoneE164(params.phone) ?? params.phone;
  const nameLine = params.displayName?.trim() || 'לא זמין';
  return [
    '🔥 עניין גבוה בהרשמה / אימון ניסיון — No Limits',
    '• סוג אירוע: מתעניין חם בהרשמה',
    `• חשיבות: ${severityLabelHe('warning')}`,
    '',
    `👤 לקוח: ${nameLine}`,
    `📱 טלפון: ${e164}`,
    `💬 תקציר הודעה: ${truncateText(sanitizeAlertDetail(params.messageText), 320)}`,
    `🔎 סיבה: ${params.reason?.trim() || 'זיהוי כוונת הרשמה או אימון ניסיון'}`,
    `🤖 מה הבוט כבר עשה: ${params.botAction?.trim() || 'הציג מידע רשמי על אימון ניסיון (50 ₪) והמסלולים.'}`,
    '📌 מה עדיין דורש טיפול: יצירת קשר מהירה להשלמת תיאום/הרשמה.',
    '➡️ צעד מומלץ: לחזור ללקוח בהקדם ולסגור מועד לאימון ניסיון.',
    `🕒 זמן האירוע: ${formatIsraelDateTime(params.atIso)}`,
  ].join('\n');
}

export function formatComplaintAlertMessage(params: {
  displayName: string | null;
  phone: string;
  messageText: string;
  reason?: string;
  botAction?: string;
  atIso: string;
}): string {
  const e164 = formatInternationalPhoneE164(params.phone) ?? params.phone;
  const nameLine = params.displayName?.trim() || 'לא זמין';
  return [
    '⚠️ תלונה או אי-שביעות רצון — No Limits',
    '• סוג אירוע: תלונת לקוח',
    `• חשיבות: ${severityLabelHe('critical')}`,
    '',
    `👤 לקוח: ${nameLine}`,
    `📱 טלפון: ${e164}`,
    `💬 תקציר: ${truncateText(sanitizeAlertDetail(params.messageText), 320)}`,
    `🔎 סיבה: ${params.reason?.trim() || 'זוהתה שפה של תלונה או אכזבה'}`,
    `🤖 מה הבוט כבר עשה: ${params.botAction?.trim() || 'השיב באמפתיה והפנה את הפנייה לתשומת לב מנהל.'}`,
    '📌 מה עדיין דורש טיפול: בדיקה אנושית ומענה אישי מרגיע.',
    '➡️ צעד מומלץ: להיכנס לשיחה, לבדוק היסטוריה וליצור קשר אישי עם הלקוח.',
    `🕒 זמן האירוע: ${formatIsraelDateTime(params.atIso)}`,
  ].join('\n');
}

export function formatUnansweredCustomerAlertMessage(params: {
  displayName: string | null;
  phone: string;
  waitingMinutes: number;
  lastMessage: string;
  atIso: string;
}): string {
  const e164 = formatInternationalPhoneE164(params.phone) ?? params.phone;
  const nameLine = params.displayName?.trim() || 'לא זמין';
  return [
    '⏳ לקוח ממתין למענה — No Limits',
    '• סוג אירוע: לקוח שלא קיבל מענה',
    `• חשיבות: ${severityLabelHe(params.waitingMinutes >= 60 ? 'critical' : 'warning')}`,
    '',
    `👤 לקוח: ${nameLine}`,
    `📱 טלפון: ${e164}`,
    `⏱️ זמן המתנה משוער: ${params.waitingMinutes} דק׳`,
    `💬 הודעה אחרונה: ${truncateText(sanitizeAlertDetail(params.lastMessage), 260)}`,
    '🤖 מה הבוט כבר עשה: השיחה זוהתה כממתינה ללא מענה יוצא אחרון.',
    '📌 מה עדיין דורש טיפול: מענה ידני או החזרת השיחה לבוט.',
    '➡️ צעד מומלץ: לפתוח את השיחה במערכת הניהול ולהשיב ללקוח.',
    `🕒 זמן האירוע: ${formatIsraelDateTime(params.atIso)}`,
  ].join('\n');
}

export function formatQualityIssueAlertMessage(params: {
  title: string;
  summary: string;
  reason: string;
  severity?: ManagerAlertSeverity;
  recommendedStep: string;
  atIso: string;
}): string {
  const sev = params.severity ?? 'warning';
  return [
    `🧪 חריגת איכות בוט — ${params.title}`,
    '• סוג אירוע: בקרת איכות',
    `• חשיבות: ${severityLabelHe(sev)}`,
    '',
    `📝 תקציר: ${truncateText(sanitizeAlertDetail(params.summary), 300)}`,
    `🔎 סיבה: ${truncateText(sanitizeAlertDetail(params.reason), 240)}`,
    '🤖 מה הבוט כבר עשה: המערכת רשמה את החריגה למעקב במעבדת AI.',
    '📌 מה עדיין דורש טיפול: בדיקת תרחישים או הצעות ידע במרכז הניהול.',
    `➡️ צעד מומלץ: ${truncateText(params.recommendedStep, 220)}`,
    `🕒 זמן האירוע: ${formatIsraelDateTime(params.atIso)}`,
  ].join('\n');
}

export interface StructuredConversationSummary {
  topic: string;
  goal: string;
  interestLevel: string;
  summaryText: string;
  nextStep: string;
  usedGemini: boolean;
}

export function buildRuleBasedSummary(
  messages: Array<{ senderType: string; content: string }>
): StructuredConversationSummary {
  const inbound = messages
    .filter((m) => m.senderType === 'trainee' && m.content.trim())
    .map((m) => m.content.trim());
  const joined = inbound.join(' ');

  const topics: string[] = [];
  if (/מחיר|עלות|מנוי|כרטיסיי|כמה עולה|עולה|תשלום/i.test(joined)) topics.push('מחירים ומסלולים');
  if (/ניסיון|להתנסות|לבדוק|פעם ראשונה/i.test(joined)) topics.push('אימון ניסיון');
  if (/לוז|לוח|שעות|מתי|יום|ראשון|שני|שלישי|רביעי|חמישי|שישי/i.test(joined)) topics.push('שעות ומערכת אימונים');
  if (/כוח|פונקציונל|פילאטיס|קיקבוקס|טאבאטה|עיצוב|open gym/i.test(joined)) topics.push('סוגי אימונים');
  if (/מיקום|כתובת|איפה|ניווט|גדרה|הגעה/i.test(joined)) topics.push('מיקום והגעה');
  if (/נציג|אנושי|להתקשר|טלפון|שיחה|מאמן/i.test(joined)) topics.push('בקשת נציג אנושי');
  if (/הקפא|ביטול|חיוב|מנוי קיים|להאריך/i.test(joined)) topics.push('שירות ללקוח קיים');

  const topic = topics.length > 0 ? topics.slice(0, 3).join(', ') : 'פנייה כללית על הסטודיו';

  let goal = 'קבלת מידע על הסטודיו והאימונים';
  if (/להירשם|להצטרף|רוצה להתחיל|מתאים לי|בוא נקבע|לקבוע|לתאם/i.test(joined)) {
    goal = 'תיאום אימון ניסיון או הצטרפות';
  } else if (/נציג|לחזור אלי|אנושי|לדבר עם/i.test(joined)) {
    goal = 'מענה מנציג אנושי';
  } else if (/הקפא|ביטול|חיוב/i.test(joined)) {
    goal = 'טיפול בשירות/מנוי קיים';
  } else if (/מחיר|עלות|מנוי|כרטיסיי/i.test(joined)) {
    goal = 'בדיקת מחירים והתאמת מסלול';
  }

  let interestLevel = 'בינונית';
  if (/להירשם|להצטרף|רוצה להתחיל|לקבוע|לתאם|אימון ניסיון|נציג|תחזרו/i.test(joined)) {
    interestLevel = 'גבוהה';
  } else if (inbound.length <= 2) {
    interestLevel = 'לא ברור';
  } else if (/יקר|לא מתאים|אולי|אחשוב/i.test(joined)) {
    interestLevel = 'בינונית';
  }

  const recentSnippets = inbound
    .slice(-3)
    .map((t) => `"${truncateText(t, 90)}"`)
    .join(' | ');

  const summaryText = `הלקוח שלח ${inbound.length} הודעות בנושא ${topic}. הודעות אחרונות: ${recentSnippets || 'אין תוכן טקסטואלי'}.`;
  const nextStep =
    interestLevel === 'גבוהה'
      ? 'מומלץ לחזור ללקוח בהקדם לתיאום אימון ניסיון (50 ₪) או השלמת פרטים.'
      : 'אין חובה דחופה — ניתן לעבור על השיחה במערכת הניהול לפי הצורך.';

  return { topic, goal, interestLevel, summaryText, nextStep, usedGemini: false };
}

export function formatConversationSummaryMessage(params: {
  displayName: string | null;
  phone: string;
  inboundCount: number;
  summary: StructuredConversationSummary;
  atIso: string;
}): string {
  const e164 = formatInternationalPhoneE164(params.phone) ?? params.phone;
  const nameLine = params.displayName?.trim() || 'לא זמין';
  return [
    '📋 סיכום שיחה — No Limits',
    '• סוג אירוע: סיכום שיחה',
    `• חשיבות: ${severityLabelHe(params.summary.interestLevel === 'גבוהה' ? 'warning' : 'info')}`,
    '',
    `👤 לקוח: ${nameLine}`,
    `📱 טלפון: ${e164}`,
    `💬 הודעות מהלקוח: ${params.inboundCount}`,
    `🎯 נושא: ${params.summary.topic}`,
    `🧭 מטרה: ${params.summary.goal}`,
    `🔥 רמת עניין: ${params.summary.interestLevel}`,
    '',
    `📝 תקציר: ${params.summary.summaryText}`,
    '🤖 מה הבוט כבר עשה: טיפל בשאלות הלקוח והפיק סיכום אוטומטי.',
    `➡️ צעד מומלץ: ${params.summary.nextStep}`,
    `🕒 זמן האירוע: ${formatIsraelDateTime(params.atIso)}`,
  ].join('\n');
}

export function formatEnhancedHandoffContext(params: {
  conversationId: string;
  reason: string;
  explicitRequest: boolean;
  maxMessages?: number;
}): string {
  const history = getRecentMessagesForContext(params.conversationId, params.maxMessages ?? 6);
  const lines = history
    .filter((m) => m.content && m.content.trim())
    .slice(-5)
    .map((m) => {
      const role =
        m.senderType === 'trainee' ? 'לקוח' : m.senderType === 'trainer' ? 'נציג' : 'בוט';
      return `• ${role}: ${truncateText(sanitizeAlertDetail(m.content), 160)}`;
    });

  const reasonKind = params.explicitRequest
    ? 'בקשה מפורשת של הלקוח לנציג אנושי'
    : 'זיהוי אוטומטי מהקשר השיחה';

  return [
    `סוג אירוע: בקשת נציג אנושי`,
    `סיבה: ${reasonKind}`,
    params.reason.trim() ? `פירוט: ${truncateText(sanitizeAlertDetail(params.reason), 180)}` : '',
    'מה הבוט כבר עשה: שמר את הקשר השיחה והתריע לשני המנהלים.',
    'מה עדיין דורש טיפול: מענה אנושי ללקוח.',
    lines.length > 0 ? 'הקשר אחרון מהשיחה:' : '',
    ...lines,
  ]
    .filter(Boolean)
    .join('\n');
}

export function formatSystemFaultAlertMessage(params: {
  alertKey: string;
  title: string;
  detail: string;
  severity: ManagerAlertSeverity;
  occurrences: number;
  atIso: string;
}): string {
  return [
    '⚠️ התראת תקלה במערכת — No Limits',
    '• סוג אירוע: תקלת מערכת',
    `• חשיבות: ${severityLabelHe(params.severity)}`,
    '',
    `🚨 תקלה: ${params.title}`,
    `🔢 מופעים: ${params.occurrences}`,
    `📋 פירוט: ${truncateText(sanitizeAlertDetail(params.detail), 400)}`,
    '🤖 מה הבוט כבר עשה: תיעד את התקלה והפעיל מנגנון מניעת הצפות וניסיונות חוזרים.',
    '📌 מה עדיין דורש טיפול: בדיקת הרכיב במרכז השליטה או פקודת "בריאות מערכת".',
    '➡️ צעד מומלץ: לשלוח "מה נכשל לאחרונה" או לבדוק את סטטוס החיבור בממשק.',
    `🕒 זמן האירוע: ${formatIsraelDateTime(params.atIso)}`,
    `🆔 מפתח: ${params.alertKey}`,
  ].join('\n');
}

export function formatSystemRecoveryAlertMessage(params: {
  alertKey: string;
  title: string;
  detail: string;
  atIso: string;
}): string {
  return [
    '✅ התקלה נפתרה — No Limits',
    '• סוג אירוע: התאוששות מערכת',
    `• חשיבות: ${severityLabelHe('info')}`,
    '',
    `🔧 רכיב: ${params.title}`,
    `📋 סטטוס: ${truncateText(sanitizeAlertDetail(params.detail), 300)}`,
    '🤖 מה הבוט כבר עשה: אימת חזרה לפעילות תקינה וסגר את מצב התקלה.',
    '📌 מה עדיין דורש טיפול: אין פעולה דחופה נדרשת.',
    `🕒 זמן האירוע: ${formatIsraelDateTime(params.atIso)}`,
    `🆔 מפתח: ${params.alertKey}`,
  ].join('\n');
}

export function formatDailyReportMessage(stats: IsraelDailyStats): string {
  const topicsBlock =
    stats.topTopics.length > 0
      ? stats.topTopics
          .slice(0, 4)
          .map((t, i) => `${i + 1}. ${t.topic} (${t.count})`)
          .join('\n')
      : 'אין מספיק נתוני נושאים להיום';

  const newContactsPreview =
    stats.newContactsList.length > 0
      ? stats.newContactsList
          .slice(0, 5)
          .map((c) => `• ${c.displayName || 'ללא שם'} (${c.phone})`)
          .join('\n')
      : 'לא פנו לקוחות חדשים היום';

  const attentionItems: string[] = [];
  if (stats.manualTakeoverConversationsCount > 0) {
    attentionItems.push(`${stats.manualTakeoverConversationsCount} שיחות במצב נציג`);
  }
  if (stats.pendingManagerAlertsCount > 0) {
    attentionItems.push(`${stats.pendingManagerAlertsCount} התראות ממתינות`);
  }
  if (stats.errorsCount > 0) {
    attentionItems.push(`${stats.errorsCount} שגיאות מערכת`);
  }

  return [
    '📊 דוח פעילות יומי – No Limits Studio',
    '• סוג אירוע: סיכום יומי',
    `📅 תאריך: ${stats.dateStr}`,
    '',
    `🆕 לקוחות חדשים: ${stats.newContactsCount}`,
    `💬 שיחות פעילות: ${stats.activeConversationsCount}`,
    `📥 הודעות נכנסות: ${stats.inboundMessagesCount}`,
    `🤖 מענה בוט: ${stats.outboundBotMessagesCount}`,
    `👤 מענה ידני: ${stats.outboundManualMessagesCount}`,
    `🙋 בקשות נציג אנושי: ${stats.handoffRequestsCount}`,
    `⏸️ שיחות במצב נציג כרגע: ${stats.manualTakeoverConversationsCount}`,
    `⚠️ שגיאות מערכת: ${stats.errorsCount}`,
    `🔌 אירועי ניתוק/שחזור: ${stats.disconnectsCount}`,
    `⏳ התראות ממתינות בתור: ${stats.pendingManagerAlertsCount}`,
    '',
    '👤 לקוחות חדשים היום (עד 5):',
    newContactsPreview,
    '',
    '🏷️ נושאים מובילים:',
    topicsBlock,
    '',
    attentionItems.length > 0
      ? `📌 דורש תשומת לב: ${attentionItems.join(' | ')}`
      : '✅ אין פריטים חריגים הפתוחים כרגע.',
  ].join('\n');
}

// --- Fault & Recovery Alerts with Persistent Anti-Flood, Escalation & Recovery ---

const SEVERITY_RANK: Record<ManagerAlertSeverity, number> = {
  info: 0,
  warning: 1,
  critical: 2,
};

const ONGOING_FAULT_REMINDER_MS = 6 * 60 * 60 * 1000; // 6 hours for unchanged ongoing faults

export function reportSystemFault(params: {
  alertKey: string;
  title: string;
  detail: string;
  severity?: ManagerAlertSeverity;
  cooldownMs?: number;
  escalationReminderMs?: number;
  suppressUnchangedRepeats?: boolean;
  targetPhone?: string;
}): {
  queued: boolean;
  suppressedByCooldown: boolean;
  escalated?: boolean;
  occurrences: number;
  record?: ManagerAlertQueueRecord;
} {
  const severity: ManagerAlertSeverity = params.severity ?? 'warning';
  const defaultCooldown =
    severity === 'critical' ? CRITICAL_FAULT_COOLDOWN_MS : FAULT_COOLDOWN_MS;
  const cooldownMs = params.cooldownMs ?? defaultCooldown;
  const reminderMs = Math.max(params.escalationReminderMs ?? ONGOING_FAULT_REMINDER_MS, cooldownMs);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const existing = getAlertCooldown(params.alertKey);
  const wasActive = Boolean(existing?.active);
  const prevRank = existing ? (SEVERITY_RANK[existing.severity] ?? 0) : -1;
  const nextRank = SEVERITY_RANK[severity] ?? 0;
  const escalated = wasActive && nextRank > prevRank;

  const lastSentMs = existing?.lastAlertSentAt ? Date.parse(existing.lastAlertSentAt) : 0;
  const elapsedSinceLastAlertMs = lastSentMs > 0 ? nowMs - lastSentMs : Infinity;

  // Anti-flood rules:
  // - If fault is NEW (!wasActive): alert immediately unless still inside short post-recovery flap cooldown
  // - If fault is ALREADY ACTIVE (wasActive):
  //   - When suppressUnchangedRepeats is true: NEVER re-alert unless severity escalated (even across 6h/restarts)
  //   - Otherwise: suppress repeats until severity escalates OR long reminder threshold elapsed
  const suppressed = wasActive
    ? !escalated && (Boolean(params.suppressUnchangedRepeats) || elapsedSinceLastAlertMs < reminderMs)
    : elapsedSinceLastAlertMs < cooldownMs;

  const effectiveSeverity: ManagerAlertSeverity =
    wasActive && prevRank > nextRank ? existing!.severity : severity;

  const updated = upsertAlertCooldown({
    alertKey: params.alertKey,
    severity: effectiveSeverity,
    active: true,
    lastDetail: params.detail,
    incrementOccurrence: true,
  });

  if (suppressed) {
    return { queued: false, suppressedByCooldown: true, escalated: false, occurrences: updated.occurrences };
  }

  // Bind event_key to the active incident timestamp when suppressUnchangedRepeats is enabled
  // so server restarts never queue duplicate fault alerts for the same ongoing incident.
  const bucketSize = wasActive && !escalated ? Math.max(reminderMs, 60_000) : Math.max(cooldownMs, 60_000);
  const windowBucket = Math.floor(nowMs / bucketSize);
  const incidentKey = params.suppressUnchangedRepeats
    ? `incident:${updated.firstTriggeredAt ?? nowIso}`
    : String(windowBucket);
  const titlePrefix = escalated
    ? 'הסלמת תקלת מערכת'
    : wasActive
      ? 'עדכון תקלת מערכת מתמשכת'
      : 'תקלת מערכת';

  const messageText = formatSystemFaultAlertMessage({
    alertKey: params.alertKey,
    title: params.title,
    detail: params.detail,
    severity: effectiveSeverity,
    occurrences: updated.occurrences,
    atIso: nowIso,
  });

  const { anyCreated, primaryRecord } = enqueueAlertForAllManagers({
    eventKeyBase: `fault:${params.alertKey}:${escalated ? `esc:${effectiveSeverity}:` : ''}${incidentKey}`,
    alertType: 'system_fault',
    severity: effectiveSeverity,
    targetPhone: params.targetPhone,
    title: `${titlePrefix}: ${params.title}`,
    messageText,
    metadata: {
      alertKey: params.alertKey,
      occurrences: updated.occurrences,
      firstTriggeredAt: updated.firstTriggeredAt,
      escalated,
    },
    expiresInMs: EXPIRY_FAULT_MS,
  });

  if (anyCreated) {
    upsertAlertCooldown({
      alertKey: params.alertKey,
      severity: effectiveSeverity,
      active: true,
      lastAlertSentAt: nowIso,
      lastDetail: params.detail,
    });
    void flushPendingManagerAlerts();
  }

  return {
    queued: anyCreated,
    suppressedByCooldown: false,
    escalated,
    occurrences: updated.occurrences,
    record: primaryRecord,
  };
}

export function resolveSystemFault(params: {
  alertKey: string;
  title: string;
  detail: string;
  targetPhone?: string;
}): { resolved: boolean; recoveryQueued: boolean } {
  const existing = getAlertCooldown(params.alertKey);
  if (!existing || !existing.active) {
    return { resolved: false, recoveryQueued: false };
  }

  const nowIso = new Date().toISOString();
  const firstMs = existing.firstTriggeredAt ? Date.parse(existing.firstTriggeredAt) : 0;
  const lastSentMs = existing.lastAlertSentAt ? Date.parse(existing.lastAlertSentAt) : 0;
  const hadAlertForThisIncident = lastSentMs > 0 && (firstMs === 0 || lastSentMs >= firstMs - 1000);
  const previousOccurrences = existing.occurrences;

  upsertAlertCooldown({
    alertKey: params.alertKey,
    severity: existing.severity,
    active: false,
    lastResolvedAt: nowIso,
    lastDetail: params.detail,
    resetOccurrences: true,
  });

  // Never send a recovery alert if the incident healed quietly before alerting managers
  if (!hadAlertForThisIncident) {
    return { resolved: true, recoveryQueued: false };
  }

  const messageText = formatSystemRecoveryAlertMessage({
    alertKey: params.alertKey,
    title: params.title,
    detail: previousOccurrences > 1 ? `${params.detail} (סה״כ ${previousOccurrences} אירועים)` : params.detail,
    atIso: nowIso,
  });

  const { anyCreated } = enqueueAlertForAllManagers({
    eventKeyBase: `recovery:${params.alertKey}:${existing.firstTriggeredAt ?? nowIso}`,
    alertType: 'system_recovery',
    severity: 'info',
    targetPhone: params.targetPhone,
    title: `שחזור מערכת: ${params.title}`,
    messageText,
    metadata: { alertKey: params.alertKey, previousOccurrences },
    expiresInMs: EXPIRY_FAULT_MS,
  });

  if (anyCreated) {
    void flushPendingManagerAlerts();
  }
  return { resolved: true, recoveryQueued: anyCreated };
}

// --- Inbound Contact Hook (New Customer / Returning / Idle Summary) ---

export async function generateAndQueueConversationSummary(params: {
  conversationId: string;
  phone: string;
  displayName: string | null;
  force?: boolean;
}): Promise<{ queued: boolean; reason?: string }> {
  const norm = normalizePhoneNumber(params.phone) ?? params.phone.trim();
  if (!norm) return { queued: false, reason: 'invalid_phone' };

  const profile = getContactProfile(norm);
  const inboundCount = countInboundMessagesInConversation(params.conversationId);
  if (inboundCount === 0) {
    return { queued: false, reason: 'no_inbound_messages' };
  }

  // Deterministic event key prevents duplicate summary alert for the same milestone
  const milestone = params.force
    ? `manual:${Date.now()}`
    : `auto:${inboundCount}`;
  const eventKey = `summary:${params.conversationId}:${milestone}`;

  const recipients = getSystemAlertRecipients();
  const existingForMilestone = params.force
    ? []
    : recipients.filter((r) => Boolean(getManagerAlertByEventKey(buildRecipientAlertEventKey(eventKey, r))));
  const missingBeforeSummary = params.force
    ? recipients
    : recipients.filter((r) => !getManagerAlertByEventKey(buildRecipientAlertEventKey(eventKey, r)));

  if (!params.force && missingBeforeSummary.length === 0) {
    return { queued: false, reason: 'already_exists' };
  }

  // Only enforce min/delta thresholds when this milestone has NOT been generated for any manager yet
  if (!params.force && existingForMilestone.length === 0) {
    if (inboundCount < SUMMARY_MIN_INBOUND) {
      return { queued: false, reason: 'below_min_inbound' };
    }
    const lastSentCount = profile?.lastSummaryInboundCount ?? 0;
    if (lastSentCount > 0 && inboundCount - lastSentCount < SUMMARY_FOLLOWUP_DELTA) {
      return { queued: false, reason: 'below_followup_delta' };
    }
  }

  const history = getRecentMessagesForContext(params.conversationId, 24);
  if (history.length === 0) {
    return { queued: false, reason: 'empty_history' };
  }

  const geminiSummary = await generateConversationSummaryWithGemini(history);
  const summary: StructuredConversationSummary = geminiSummary
    ? { ...geminiSummary, usedGemini: true }
    : buildRuleBasedSummary(history);

  const nowIso = new Date().toISOString();
  const saved = saveConversationSummaryRecord({
    conversationId: params.conversationId,
    customerPhone: formatInternationalPhoneE164(norm) ?? norm,
    customerName: params.displayName,
    inboundCount,
    topic: summary.topic,
    goal: summary.goal,
    interestLevel: summary.interestLevel,
    summaryText: summary.summaryText,
    usedGemini: summary.usedGemini,
    alertEventKey: eventKey,
  });

  if (!saved && !params.force && missingBeforeSummary.length === 0) {
    return { queued: false, reason: 'duplicate_summary_record' };
  }

  const messageText = formatConversationSummaryMessage({
    displayName: params.displayName,
    phone: norm,
    inboundCount,
    summary,
    atIso: nowIso,
  });

  const { anyCreated } = enqueueAlertForAllManagers({
    eventKeyBase: eventKey,
    alertType: 'conversation_summary',
    severity: summary.interestLevel === 'גבוהה' ? 'warning' : 'info',
    conversationId: params.conversationId,
    customerPhone: formatInternationalPhoneE164(norm) ?? norm,
    customerName: params.displayName,
    title: `סיכום שיחה: ${params.displayName?.trim() || formatInternationalPhoneE164(norm) || norm}`,
    messageText,
    metadata: {
      inboundCount,
      topic: summary.topic,
      interestLevel: summary.interestLevel,
      usedGemini: summary.usedGemini,
    },
    expiresInMs: EXPIRY_SUMMARY_MS,
  });

  if (anyCreated) {
    markContactSummarySent(norm, inboundCount, summary.summaryText, nowIso);
    void flushPendingManagerAlerts();
  }
  return { queued: anyCreated };
}

function scheduleIdleSummaryTimer(params: {
  conversationId: string;
  phone: string;
  displayName: string | null;
  idleMs?: number;
}): void {
  const prev = pendingSummaryTimers.get(params.conversationId);
  if (prev) {
    clearTimeout(prev.timer);
  }
  const nextGen = (summaryGenerationMap.get(params.conversationId) ?? 0) + 1;
  summaryGenerationMap.set(params.conversationId, nextGen);

  const timer = setTimeout(() => {
    const active = pendingSummaryTimers.get(params.conversationId);
    if (!active || active.gen !== nextGen) return;
    pendingSummaryTimers.delete(params.conversationId);

    void generateAndQueueConversationSummary({
      conversationId: params.conversationId,
      phone: params.phone,
      displayName: params.displayName,
    }).catch((err) => {
      logActivity({
        category: 'error',
        level: 'warning',
        title: 'כשל ביצירת סיכום שיחה אוטומטי',
        details: err instanceof Error ? err.message : String(err),
        conversationId: params.conversationId,
      });
    });
  }, params.idleMs ?? SUMMARY_IDLE_MS);

  timer.unref?.();
  pendingSummaryTimers.set(params.conversationId, { timer, gen: nextGen });
}

export function handleContactInboundForAlerts(params: {
  conversationId: string;
  phone: string;
  displayName: string | null;
  messageText: string;
  touchedAtIso: string;
  preExistingConversationBeforeUpsert: boolean;
  summaryIdleMs?: number;
}): {
  isBrandNew: boolean;
  isReturningAfterGap: boolean;
  newCustomerAlertQueued: boolean;
  returningAlertQueued: boolean;
  summaryScheduled: boolean;
} {
  const norm = normalizePhoneNumber(params.phone) ?? params.phone.trim();
  const cleanDisplayName =
    params.displayName &&
    params.displayName.trim() &&
    normalizePhoneNumber(params.displayName) !== norm
      ? params.displayName.trim()
      : null;

  // Never send self-referential new-customer alerts when the alert target phone itself messages
  if (isManagerAlertMessageTarget(norm)) {
    return {
      isBrandNew: false,
      isReturningAfterGap: false,
      newCustomerAlertQueued: false,
      returningAlertQueued: false,
      summaryScheduled: false,
    };
  }

  const touch = registerContactTouch({
    phone: norm,
    displayName: cleanDisplayName,
    conversationId: params.conversationId,
    messageText: params.messageText,
    touchedAtIso: params.touchedAtIso,
    preExistingConversationBeforeUpsert: params.preExistingConversationBeforeUpsert,
    gapHoursForReturning: RETURNING_GAP_HOURS,
  });

  if (/מחיר|עלות|מנוי|כרטיסיי|כמה עולה/i.test(params.messageText)) {
    markContactPricingInquiry(norm, params.touchedAtIso);
  }

  let newCustomerAlertQueued = false;
  let returningAlertQueued = false;

  if (touch.isBrandNew && !touch.profile.newCustomerAlertSent) {
    const eventKey = `new_customer:${norm}`;
    const messageText = formatNewCustomerAlertMessage({
      displayName: touch.profile.displayName || cleanDisplayName,
      phone: norm,
      firstMessage: params.messageText,
      atIso: params.touchedAtIso,
    });
    const { anyCreated, allRecipientsQueued } = enqueueAlertForAllManagers({
      eventKeyBase: eventKey,
      alertType: 'new_customer',
      severity: 'info',
      conversationId: params.conversationId,
      customerPhone: formatInternationalPhoneE164(norm) ?? norm,
      customerName: touch.profile.displayName || cleanDisplayName,
      title: `לקוח חדש: ${touch.profile.displayName || cleanDisplayName || formatInternationalPhoneE164(norm) || norm}`,
      messageText,
      metadata: { firstMessage: truncateText(params.messageText, 200) },
      expiresInMs: EXPIRY_NEW_CUSTOMER_MS,
    });
    if (allRecipientsQueued) {
      markNewCustomerAlertFlag(norm);
    }
    newCustomerAlertQueued = anyCreated;
  } else if (touch.isReturningAfterGap) {
    const lastReturningMs = touch.profile.lastReturningAlertAt
      ? Date.parse(touch.profile.lastReturningAlertAt)
      : 0;
    const nowMs = Date.parse(params.touchedAtIso) || Date.now();
    if (!lastReturningMs || nowMs - lastReturningMs >= 12 * 60 * 60 * 1000) {
      const dateBucket = getIsraelDateString(new Date(nowMs));
      const eventKey = `returning:${norm}:${dateBucket}`;
      const messageText = formatReturningCustomerAlertMessage({
        displayName: touch.profile.displayName || cleanDisplayName,
        phone: norm,
        messageText: params.messageText,
        previousLastContactAt: touch.previousLastContactAt,
        atIso: params.touchedAtIso,
      });
      const { anyCreated } = enqueueAlertForAllManagers({
        eventKeyBase: eventKey,
        alertType: 'returning_customer',
        severity: 'info',
        conversationId: params.conversationId,
        customerPhone: formatInternationalPhoneE164(norm) ?? norm,
        customerName: touch.profile.displayName || cleanDisplayName,
        title: `לקוח חוזר: ${touch.profile.displayName || cleanDisplayName || formatInternationalPhoneE164(norm) || norm}`,
        messageText,
        expiresInMs: EXPIRY_RETURNING_MS,
      });
      markContactReturningAlertSent(norm, params.touchedAtIso);
      returningAlertQueued = anyCreated;
    }
  }

  // Schedule or reset idle conversation summary timer when inbound threshold is met
  const inboundCount = countInboundMessagesInConversation(params.conversationId);
  const lastSummaryCount = touch.profile.lastSummaryInboundCount ?? 0;
  let summaryScheduled = false;
  if (
    inboundCount >= SUMMARY_MIN_INBOUND &&
    (lastSummaryCount === 0 || inboundCount - lastSummaryCount >= SUMMARY_FOLLOWUP_DELTA)
  ) {
    scheduleIdleSummaryTimer({
      conversationId: params.conversationId,
      phone: norm,
      displayName: touch.profile.displayName || cleanDisplayName,
      idleMs: params.summaryIdleMs,
    });
    summaryScheduled = true;
  } else if (pendingSummaryTimers.has(params.conversationId)) {
    // Bump generation & clear stale timer if conversation became active again
    const prev = pendingSummaryTimers.get(params.conversationId);
    if (prev) clearTimeout(prev.timer);
    pendingSummaryTimers.delete(params.conversationId);
  }

  if (newCustomerAlertQueued || returningAlertQueued) {
    void flushPendingManagerAlerts();
  }

  return {
    isBrandNew: touch.isBrandNew,
    isReturningAfterGap: touch.isReturningAfterGap,
    newCustomerAlertQueued,
    returningAlertQueued,
    summaryScheduled,
  };
}

// --- Daily 21:00 Asia/Jerusalem Report ---

export function queueDailyReportIfDue(options?: {
  now?: Date;
  force?: boolean;
  targetPhone?: string;
}): { queued: boolean; dateStr: string; reason?: string } {
  const now = options?.now ?? new Date();
  const dateStr = getIsraelDateString(now);
  const hour = getIsraelHour(now);

  if (!options?.force && hour < 21) {
    return { queued: false, dateStr, reason: 'before_21_00' };
  }

  const eventKey = options?.force
    ? `daily_report:manual:${dateStr}:${Date.now()}`
    : `daily_report:${dateStr}`;

  const recipients = getSystemAlertRecipients(options?.targetPhone);
  if (
    !options?.force &&
    recipients.every((r) => Boolean(getManagerAlertByEventKey(buildRecipientAlertEventKey(eventKey, r))))
  ) {
    return { queued: false, dateStr, reason: 'already_queued_for_day' };
  }

  const stats = getIsraelDailyActivityStats(dateStr);
  const messageText = formatDailyReportMessage(stats);

  const { anyCreated } = enqueueAlertForAllManagers({
    eventKeyBase: eventKey,
    alertType: 'daily_report',
    severity: 'info',
    targetPhone: options?.targetPhone,
    title: `דוח פעילות יומי (${dateStr})`,
    messageText,
    metadata: { dateStr, newContactsCount: stats.newContactsCount },
    expiresInMs: EXPIRY_DAILY_REPORT_MS,
  });

  if (anyCreated) {
    void flushPendingManagerAlerts();
  }
  return { queued: anyCreated, dateStr };
}

// --- Persistent Queue Dispatcher (with bounded retry & backoff) ---

export async function flushPendingManagerAlerts(
  explicitTransport?: ManagerAlertTransport,
  options?: { ignoreBackoff?: boolean; limit?: number }
): Promise<{ attempted: number; sent: number; retried: number; failed: number }> {
  const transport = resolveTransport(explicitTransport);
  if (!transport || !transport.isConnected()) {
    return { attempted: 0, sent: 0, retried: 0, failed: 0 };
  }
  if (flushInFlight) {
    flushPendingAgain = true;
    if (options?.ignoreBackoff) flushIgnoreBackoffAgain = true;
    if (options?.limit && options.limit > flushLimitAgain) {
      flushLimitAgain = options.limit;
    }
    return { attempted: 0, sent: 0, retried: 0, failed: 0 };
  }

  flushInFlight = true;
  let nextIgnoreBackoff = options?.ignoreBackoff ?? false;
  let nextLimit = options?.limit ?? 30;
  let attempted = 0;
  let sent = 0;
  let retried = 0;
  let failed = 0;

  try {
    do {
      flushPendingAgain = false;
      const runIgnoreBackoff = nextIgnoreBackoff;
      const runLimit = nextLimit;
      nextIgnoreBackoff = false;
      nextLimit = 30;
      const due = listDuePendingManagerAlerts(runLimit, runIgnoreBackoff);
      if (due.length === 0 || !transport.isConnected()) break;

      // Deliver alerts across recipients concurrently in bounded waves so a failure or slow send
      // on one manager number never blocks or delays the other manager number.
      const waveSize = 6;
      for (let i = 0; i < due.length; i += waveSize) {
        if (!transport.isConnected()) break;
        const wave = due.slice(i, i + waveSize);
        const results = await Promise.allSettled(
          wave.map(async (item) => {
            const started = markManagerAlertAttemptStart(item.id);
            const attemptNum = started?.attempts ?? item.attempts + 1;
            try {
              const res = await transport.sendTextToPhone(item.targetPhone, item.messageText);
              if (res.ok) {
                markManagerAlertSent(item.id, res.waMessageId || `mgr_${item.id}_${Date.now()}`);
                return 'sent' as const;
              }
              const errMsg = res.error || 'כשל בשליחת התראת מנהל בוואטסאפ';
              if (attemptNum >= item.maxAttempts) {
                markManagerAlertFailed(item.id, errMsg);
                logActivity({
                  category: 'error',
                  level: 'error',
                  title: `התראת מנהל נכשלה סופית ל-${item.targetPhone}`,
                  details: `${item.title} | ${errMsg}`,
                  conversationId: item.conversationId ?? undefined,
                });
                return 'failed' as const;
              }
              const delay = RETRY_DELAYS_MS[Math.min(attemptNum - 1, RETRY_DELAYS_MS.length - 1)];
              const nextRetryAt = new Date(Date.now() + delay).toISOString();
              scheduleManagerAlertRetry(item.id, nextRetryAt, errMsg);
              logActivity({
                category: 'error',
                level: 'warning',
                title: `כשל זמני בשליחת התראה ל-${item.targetPhone} (ניסיון ${attemptNum}/${item.maxAttempts})`,
                details: `${item.title} | ${errMsg}`,
                conversationId: item.conversationId ?? undefined,
              });
              return 'retried' as const;
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err ?? 'Unknown send error');
              if (attemptNum >= item.maxAttempts) {
                markManagerAlertFailed(item.id, errMsg);
                logActivity({
                  category: 'error',
                  level: 'error',
                  title: `התראת מנהל נכשלה סופית ל-${item.targetPhone}`,
                  details: `${item.title} | ${errMsg}`,
                  conversationId: item.conversationId ?? undefined,
                });
                return 'failed' as const;
              }
              const delay = RETRY_DELAYS_MS[Math.min(attemptNum - 1, RETRY_DELAYS_MS.length - 1)];
              const nextRetryAt = new Date(Date.now() + delay).toISOString();
              scheduleManagerAlertRetry(item.id, nextRetryAt, errMsg);
              return 'retried' as const;
            }
          })
        );

        for (const r of results) {
          attempted += 1;
          if (r.status === 'fulfilled') {
            if (r.value === 'sent') sent += 1;
            else if (r.value === 'failed') failed += 1;
            else retried += 1;
          } else {
            retried += 1;
          }
        }
      }
      if (flushPendingAgain) {
        if (flushIgnoreBackoffAgain) {
          nextIgnoreBackoff = true;
          flushIgnoreBackoffAgain = false;
        }
        if (flushLimitAgain > 0) {
          nextLimit = Math.max(nextLimit, flushLimitAgain);
          flushLimitAgain = 0;
        }
      }
    } while (flushPendingAgain && transport.isConnected());
  } finally {
    flushIgnoreBackoffAgain = false;
    flushLimitAgain = 0;
    flushInFlight = false;
  }

  return { attempted, sent, retried, failed };
}

export function clearPendingSummaryTimersForTest(): void {
  for (const entry of pendingSummaryTimers.values()) {
    clearTimeout(entry.timer);
  }
  pendingSummaryTimers.clear();
  summaryGenerationMap.clear();
}

export function getManagerConversationSummaryPreview(conversationId: string): string | null {
  const conv = getConversationById(conversationId);
  if (!conv) return null;
  const history = getRecentMessagesForContext(conversationId, 20);
  if (history.length === 0) return null;
  const s = buildRuleBasedSummary(history);
  return formatConversationSummaryMessage({
    displayName: conv.contactName,
    phone: conv.phone,
    inboundCount: history.filter((m) => m.senderType === 'trainee').length,
    summary: s,
    atIso: new Date().toISOString(),
  });
}

// --- Single-Owner Background Scheduler ---

const DB_MAINTENANCE_INTERVAL_MS = 6 * 60 * 60 * 1000;
let lastDbMaintenanceAtMs = 0;

function runPeriodicDbMaintenance(): void {
  const nowMs = Date.now();
  if (lastDbMaintenanceAtMs > 0 && nowMs - lastDbMaintenanceAtMs < DB_MAINTENANCE_INTERVAL_MS) {
    return;
  }
  lastDbMaintenanceAtMs = nowMs;

  try {
    const health = getDatabaseHealthInfo();
    if (!health.ok) {
      reportSystemFault({
        alertKey: 'sqlite_health_error',
        title: 'תקלה בבדיקת תקינות מסד הנתונים (SQLite)',
        detail: 'בדיקת quick_check/health החזירה שגיאה. מומלץ לבדוק את בריאות השרת ואת קבצי הגיבוי.',
        severity: 'critical',
        cooldownMs: 30 * 60_000,
      });
    } else {
      resolveSystemFault({
        alertKey: 'sqlite_health_error',
        title: 'מסד הנתונים SQLite חזר למצב תקין',
        detail: `גודל מסד הנתונים: ${Math.round(health.sizeBytes / 1024)} KB.`,
      });
    }
  } catch {
    // Non-fatal
  }

  try {
    const pruned = pruneOldTransientRecords();
    const total = pruned.processedWaDeleted + pruned.activityLogsDeleted + pruned.metricsDeleted;
    if (total > 0) {
      logActivity({
        category: 'bot_action',
        level: 'info',
        title: `תחזוקת DB אוטומטית: נוקו ${total} רשומות תפעוליות ישנות`,
        details: `wa_dedup=${pruned.processedWaDeleted}, logs=${pruned.activityLogsDeleted}, metrics=${pruned.metricsDeleted} (נתוני לקוחות, שיחות והגדרות לא שונו).`,
      });
    }
  } catch {
    // Non-fatal
  }
}

export function startAlertBackgroundSchedulers(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    try {
      queueDailyReportIfDue();
      runPeriodicDbMaintenance();
      void flushPendingManagerAlerts();
    } catch (err) {
      logActivity({
        category: 'error',
        level: 'warning',
        title: 'שגיאה במחזור מתזמן התראות המנהל',
        details: err instanceof Error ? err.message : String(err),
      });
    }
  }, SCHEDULER_INTERVAL_MS);
  schedulerTimer.unref?.();

  // Catch up immediately on boot (e.g., if server restarted right after 21:00)
  try {
    queueDailyReportIfDue();
    runPeriodicDbMaintenance();
  } catch {
    // Non-fatal on startup
  }
}

export function stopAlertBackgroundSchedulers(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  for (const entry of pendingSummaryTimers.values()) {
    clearTimeout(entry.timer);
  }
  pendingSummaryTimers.clear();
}
