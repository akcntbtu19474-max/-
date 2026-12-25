import { db } from './db.ts';
import { getIsraelDailyActivityStats } from './alertsDb.ts';
import { enqueueAlertForAllManagers } from './alertService.ts';
import type {
  AutomationLogRecord,
  AutomationRuleKey,
  AutomationRuleRecord,
} from '../shared/types.ts';

// Strictly additive, idempotent migrations — NEVER alters existing tables or sends marketing to customers.
db.exec(`
  CREATE TABLE IF NOT EXISTS automation_rules (
    rule_key TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    trigger_label TEXT NOT NULL,
    action_label TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    threshold_value INTEGER NOT NULL DEFAULT 24,
    threshold_unit TEXT NOT NULL DEFAULT 'hours',
    cooldown_hours INTEGER NOT NULL DEFAULT 12,
    last_run_at TEXT,
    last_triggered_count INTEGER NOT NULL DEFAULT 0,
    total_triggered_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS automation_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_key TEXT NOT NULL,
    event_key TEXT NOT NULL UNIQUE,
    severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
    summary TEXT NOT NULL,
    matched_count INTEGER NOT NULL DEFAULT 0,
    alert_enqueued INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_automation_logs_created
    ON automation_logs(created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_automation_logs_rule
    ON automation_logs(rule_key, created_at DESC);
`);

const DEFAULT_RULES: Array<{
  ruleKey: AutomationRuleKey;
  title: string;
  description: string;
  triggerLabel: string;
  actionLabel: string;
  enabled: boolean;
  thresholdValue: number;
  thresholdUnit: string;
  cooldownHours: number;
}> = [
  {
    ruleKey: 'unanswered_lead_reminder',
    title: 'תזכורת לליד שלא נענה',
    description: 'מזהה לידים פתוחים שלא עודכנו או לא טופלו מעבר לסף השעות ומתריע למנהלים בלבד.',
    triggerLabel: 'ליד פתוח ללא עדכון',
    actionLabel: 'התראת מנהלים ב-WhatsApp',
    enabled: true,
    thresholdValue: 24,
    thresholdUnit: 'שעות',
    cooldownHours: 12,
  },
  {
    ruleKey: 'stalled_conversation',
    title: 'איתור שיחות תקועות',
    description: 'מאתר שיחות שבהן ההודעה האחרונה היא מהלקוח ולא התקבל מענה מעבר לסף הזמן.',
    triggerLabel: 'שיחה ממתינה למענה',
    actionLabel: 'התראה למנהלים לבדיקת שיחה',
    enabled: true,
    thresholdValue: 6,
    thresholdUnit: 'שעות',
    cooldownHours: 6,
  },
  {
    ruleKey: 'returning_customer_alert',
    title: 'זיהוי לקוח חוזר',
    description: 'מזהה לקוחות קיימים שחזרו לפנות לאחר הפסקה ממושכת ומעדכן את הצוות.',
    triggerLabel: 'חזרה לאחר נתק ממושך',
    actionLabel: 'התראת מנהלים + תיעוד ביומן',
    enabled: true,
    thresholdValue: 72,
    thresholdUnit: 'שעות',
    cooldownHours: 24,
  },
  {
    ruleKey: 'aged_pending_approval',
    title: 'בקשות הקפאה/החזרה ממתינות',
    description: 'מתריע כאשר בקשת הקפאה או החזרה ממתינה לאישור מנהל (!אישור) מעל לסף שנקבע.',
    triggerLabel: 'בקשה פתוחה לאישור מנהל',
    actionLabel: 'תזכורת ממוקדת למנהלים',
    enabled: true,
    thresholdValue: 4,
    thresholdUnit: 'שעות',
    cooldownHours: 4,
  },
  {
    ruleKey: 'recurring_system_faults',
    title: 'ניטור תקלות חוזרות',
    description: 'מזהה ריבוי שגיאות ביומן המערכת או ב-Arbox ב-6 השעות האחרונות.',
    triggerLabel: 'ריבוי שגיאות מערכת',
    actionLabel: 'התראת תקלה קריטית למנהלים',
    enabled: true,
    thresholdValue: 3,
    thresholdUnit: 'שגיאות',
    cooldownHours: 3,
  },
  {
    ruleKey: 'recurring_new_questions',
    title: 'זיהוי שאלות חדשות שחוזרות',
    description: 'מאתר נושאים שבהם הבוט נדרש לתשובת גיבוי (fallback) מספר פעמים בשבוע האחרון.',
    triggerLabel: 'שאלות ללא מענה מלא (7 ימים)',
    actionLabel: 'המלצה פנימית לעדכון בסיס ידע',
    enabled: true,
    thresholdValue: 3,
    thresholdUnit: 'מופעים',
    cooldownHours: 24,
  },
  {
    ruleKey: 'daily_studio_summary',
    title: 'סיכום יומי למנהלים',
    description: 'מפיק סיכום נתונים יומי אמיתי (שיחות, פניות חדשות, שגיאות ובקשות) לצוות הניהול.',
    triggerLabel: 'סגירת יום פעילות',
    actionLabel: 'שליחת דוח מסכם למנהלים',
    enabled: false,
    thresholdValue: 24,
    thresholdUnit: 'שעות',
    cooldownHours: 20,
  },
];

function seedRulesIfMissing(): void {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO automation_rules (
      rule_key, title, description, trigger_label, action_label,
      enabled, threshold_value, threshold_unit, cooldown_hours,
      last_run_at, last_triggered_count, total_triggered_count, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, ?)
  `);
  const tx = db.transaction(() => {
    for (const r of DEFAULT_RULES) {
      stmt.run(
        r.ruleKey,
        r.title,
        r.description,
        r.triggerLabel,
        r.actionLabel,
        r.enabled ? 1 : 0,
        r.thresholdValue,
        r.thresholdUnit,
        r.cooldownHours,
        now
      );
    }
  });
  tx();
}

seedRulesIfMissing();

function tableExists(name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
}

function mapRuleRow(row: Record<string, unknown>): AutomationRuleRecord {
  return {
    ruleKey: String(row.rule_key) as AutomationRuleKey,
    title: String(row.title),
    description: String(row.description),
    triggerLabel: String(row.trigger_label),
    actionLabel: String(row.action_label),
    enabled: Number(row.enabled) === 1,
    thresholdValue: Number(row.threshold_value),
    thresholdUnit: String(row.threshold_unit),
    cooldownHours: Number(row.cooldown_hours),
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
    lastTriggeredCount: Number(row.last_triggered_count ?? 0),
    totalTriggeredCount: Number(row.total_triggered_count ?? 0),
    updatedAt: String(row.updated_at),
  };
}

function mapLogRow(row: Record<string, unknown>): AutomationLogRecord {
  return {
    id: Number(row.id),
    ruleKey: String(row.rule_key) as AutomationRuleKey,
    eventKey: String(row.event_key),
    severity: String(row.severity) as AutomationLogRecord['severity'],
    summary: String(row.summary),
    matchedCount: Number(row.matched_count ?? 0),
    alertEnqueued: Number(row.alert_enqueued) === 1,
    createdAt: String(row.created_at),
  };
}

export function listAutomationRules(): AutomationRuleRecord[] {
  const rows = db
    .prepare('SELECT * FROM automation_rules ORDER BY rowid ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapRuleRow);
}

export function getAutomationRule(ruleKey: string): AutomationRuleRecord | null {
  const row = db
    .prepare('SELECT * FROM automation_rules WHERE rule_key = ?')
    .get(ruleKey) as Record<string, unknown> | undefined;
  return row ? mapRuleRow(row) : null;
}

export function updateAutomationRule(
  ruleKey: string,
  patch: Partial<{ enabled: boolean; thresholdValue: number; cooldownHours: number }>
): AutomationRuleRecord | null {
  const existing = getAutomationRule(ruleKey);
  if (!existing) return null;

  const nextEnabled = typeof patch.enabled === 'boolean' ? patch.enabled : existing.enabled;
  const nextThreshold =
    typeof patch.thresholdValue === 'number' && Number.isFinite(patch.thresholdValue)
      ? Math.min(Math.max(Math.round(patch.thresholdValue), 1), 720)
      : existing.thresholdValue;
  const nextCooldown =
    typeof patch.cooldownHours === 'number' && Number.isFinite(patch.cooldownHours)
      ? Math.min(Math.max(Math.round(patch.cooldownHours), 1), 168)
      : existing.cooldownHours;

  db.prepare(
    `UPDATE automation_rules
     SET enabled = ?, threshold_value = ?, cooldown_hours = ?, updated_at = ?
     WHERE rule_key = ?`
  ).run(nextEnabled ? 1 : 0, nextThreshold, nextCooldown, new Date().toISOString(), ruleKey);

  return getAutomationRule(ruleKey);
}

export function listAutomationLogs(limit = 60): AutomationLogRecord[] {
  const safeLimit = Math.min(Math.max(Number(limit) || 60, 1), 200);
  const rows = db
    .prepare('SELECT * FROM automation_logs ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapLogRow);
}

function recordAutomationExecution(params: {
  rule: AutomationRuleRecord;
  severity: 'info' | 'warning' | 'critical';
  matchedCount: number;
  summary: string;
  alertTitle: string;
  enqueueAlert: boolean;
}): { log: AutomationLogRecord | null; duplicate: boolean; alertEnqueued: boolean } {
  const now = new Date().toISOString();
  const bucketMs = Math.max(1, params.rule.cooldownHours) * 3600 * 1000;
  const bucket = Math.floor(Date.now() / bucketMs);
  const eventKey = `auto:${params.rule.ruleKey}:${bucket}:${params.matchedCount}`;

  // Dry-run must remain strictly side-effect-free and never consume the live dedup event_key.
  if (!params.enqueueAlert) {
    return {
      log: null,
      duplicate: false,
      alertEnqueued: false,
    };
  }

  let alertEnqueued = false;
  if (params.matchedCount > 0) {
    try {
      const enqueueResult = enqueueAlertForAllManagers({
        eventKeyBase: `automation:${params.rule.ruleKey}:${bucket}`,
        alertType: params.severity === 'critical' ? 'system_fault' : 'daily_report',
        severity: params.severity,
        title: params.alertTitle,
        messageText: `${params.alertTitle}\n${params.summary}\n(התראה פנימית למנהלים בלבד — לא נשלחה הודעה ללקוחות)`,
      });
      alertEnqueued = enqueueResult.createdCount > 0;
    } catch {
      alertEnqueued = false;
    }
  }

  const res = db
    .prepare(
      `INSERT OR IGNORE INTO automation_logs (rule_key, event_key, severity, summary, matched_count, alert_enqueued, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.rule.ruleKey,
      eventKey,
      params.severity,
      params.summary.slice(0, 600),
      params.matchedCount,
      alertEnqueued ? 1 : 0,
      now
    );

  // Keep bounded retention
  db.prepare(
    `DELETE FROM automation_logs WHERE id NOT IN (SELECT id FROM automation_logs ORDER BY id DESC LIMIT 400)`
  ).run();

  db.prepare(
    `UPDATE automation_rules
     SET last_run_at = ?,
         last_triggered_count = ?,
         total_triggered_count = total_triggered_count + ?,
         updated_at = ?
     WHERE rule_key = ?`
  ).run(now, params.matchedCount, res.changes > 0 && params.matchedCount > 0 ? 1 : 0, now, params.rule.ruleKey);

  const row = db
    .prepare('SELECT * FROM automation_logs WHERE event_key = ?')
    .get(eventKey) as Record<string, unknown> | undefined;

  return {
    log: row ? mapLogRow(row) : null,
    duplicate: res.changes === 0,
    alertEnqueued,
  };
}

/**
 * Evaluates a single automation rule against real SQLite data.
 * Strictly manager-facing — NEVER sends unsolicited messages to customers.
 */
export function runAutomationRule(
  ruleKey: string,
  options?: { enqueueAlerts?: boolean; allowDisabled?: boolean }
): {
  ok: boolean;
  rule: AutomationRuleRecord;
  matchedCount: number;
  summary: string;
  duplicate: boolean;
  alertEnqueued: boolean;
  log: AutomationLogRecord | null;
} | null {
  const rule = getAutomationRule(ruleKey);
  if (!rule) return null;
  if (!rule.enabled && !options?.allowDisabled) {
    return {
      ok: false,
      rule,
      matchedCount: 0,
      summary: 'האוטומציה מושבתת כרגע.',
      duplicate: false,
      alertEnqueued: false,
      log: null,
    };
  }

  const enqueueAlerts = options?.enqueueAlerts ?? true;
  let matchedCount = 0;
  let severity: 'info' | 'warning' | 'critical' = 'info';
  let summary = '';
  let alertTitle = `אוטומציה: ${rule.title}`;

  if (rule.ruleKey === 'unanswered_lead_reminder') {
    if (tableExists('leads')) {
      const cutoffIso = new Date(Date.now() - rule.thresholdValue * 3600 * 1000).toISOString();
      const row = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM leads
           WHERE status NOT IN ('converted', 'lost') AND updated_at <= ?`
        )
        .get(cutoffIso) as { cnt: number };
      matchedCount = row?.cnt ?? 0;
    }
    severity = matchedCount > 0 ? 'warning' : 'info';
    summary =
      matchedCount > 0
        ? `נמצאו ${matchedCount} לידים פתוחים ללא עדכון מעל ${rule.thresholdValue} שעות.`
        : `אין לידים פתוחים הממתינים מעל ${rule.thresholdValue} שעות.`;
  } else if (rule.ruleKey === 'stalled_conversation') {
    const cutoffIso = new Date(Date.now() - rule.thresholdValue * 3600 * 1000).toISOString();
    const row = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM conversations c
         WHERE c.last_message_at <= ?
           AND (
             SELECT m.direction FROM messages m
             WHERE m.conversation_id = c.id
             ORDER BY m.created_at DESC, m.rowid DESC
             LIMIT 1
           ) = 'inbound'`
      )
      .get(cutoffIso) as { cnt: number };
    matchedCount = row?.cnt ?? 0;
    severity = matchedCount > 0 ? 'warning' : 'info';
    summary =
      matchedCount > 0
        ? `זוהו ${matchedCount} שיחות שבהן הודעה נכנסת אחרונה ממתינה למענה מעל ${rule.thresholdValue} שעות.`
        : 'אין שיחות תקועות מעל הסף שהוגדר.';
  } else if (rule.ruleKey === 'returning_customer_alert') {
    if (tableExists('contact_profiles')) {
      const recentCutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const row = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM contact_profiles
           WHERE last_contact_at >= ?
             AND first_contact_at < datetime(last_contact_at, ?)`
        )
        .get(recentCutoff, `-${rule.thresholdValue} hours`) as { cnt: number };
      matchedCount = row?.cnt ?? 0;
    }
    severity = 'info';
    summary =
      matchedCount > 0
        ? `זוהו ${matchedCount} לקוחות חוזרים שפנו ביממה האחרונה לאחר הפסקה של ${rule.thresholdValue}+ שעות.`
        : 'לא זוהו פניות חוזרות חדשות בטווח הזמן שהוגדר.';
  } else if (rule.ruleKey === 'aged_pending_approval') {
    if (tableExists('membership_freeze_requests')) {
      const cutoffIso = new Date(Date.now() - rule.thresholdValue * 3600 * 1000).toISOString();
      const row = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM membership_freeze_requests
           WHERE status IN ('pending_approval', 'approved_pending_manual_action', 'needs_review')
             AND updated_at <= ?`
        )
        .get(cutoffIso) as { cnt: number };
      matchedCount = row?.cnt ?? 0;
    }
    severity = matchedCount > 0 ? 'warning' : 'info';
    alertTitle = `תזכורת בקשות הקפאה/החזרה ממתינות (${matchedCount})`;
    summary =
      matchedCount > 0
        ? `קיימות ${matchedCount} בקשות הקפאה/החזרה הממתינות לטיפול מנהל מעל ${rule.thresholdValue} שעות.`
        : 'כל בקשות ההקפאה וההחזרה מעודכנות — אין המתנה חריגה.';
  } else if (rule.ruleKey === 'recurring_system_faults') {
    const cutoffIso = new Date(Date.now() - 6 * 3600 * 1000).toISOString();
    const row = db
      .prepare(`SELECT COUNT(*) AS cnt FROM activity_logs WHERE level = 'error' AND created_at >= ?`)
      .get(cutoffIso) as { cnt: number };
    const errCount = row?.cnt ?? 0;
    matchedCount = errCount >= rule.thresholdValue ? errCount : 0;
    severity = matchedCount > 0 ? 'critical' : 'info';
    alertTitle = `זיהוי תקלות חוזרות (${errCount} שגיאות)`;
    summary =
      matchedCount > 0
        ? `נרשמו ${errCount} שגיאות ב-6 השעות האחרונות (סף: ${rule.thresholdValue}).`
        : `תקין — נרשמו ${errCount} שגיאות בלבד ב-6 השעות האחרונות.`;
  } else if (rule.ruleKey === 'recurring_new_questions') {
    let topTopic = '';
    if (tableExists('bot_response_metrics')) {
      const cutoffIso = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
      const rows = db
        .prepare(
          `SELECT intent, COUNT(*) AS cnt FROM bot_response_metrics
           WHERE created_at >= ? AND (fallback_used = 1 OR unanswered_flag = 1)
           GROUP BY intent
           HAVING cnt >= ?
           ORDER BY cnt DESC
           LIMIT 3`
        )
        .all(cutoffIso, rule.thresholdValue) as Array<{ intent: string; cnt: number }>;
      matchedCount = rows.length;
      topTopic = rows.map((r) => `${r.intent || 'כללי'} (${r.cnt})`).join(', ');
    }
    severity = matchedCount > 0 ? 'warning' : 'info';
    summary =
      matchedCount > 0
        ? `נמצאו ${matchedCount} נושאים חוזרים ללא מענה מלא בשבוע האחרון: ${topTopic}.`
        : 'אין שאלות חוזרות שדרשו מענה גיבוי מעבר לסף.';
  } else if (rule.ruleKey === 'daily_studio_summary') {
    const stats = getIsraelDailyActivityStats();
    matchedCount = stats.activeConversationsCount > 0 || stats.newContactsCount > 0 || stats.errorsCount > 0 ? 1 : 0;
    severity = stats.errorsCount > 0 ? 'warning' : 'info';
    alertTitle = `סיכום יומי No Limits (${stats.dateStr})`;
    summary = `פניות חדשות: ${stats.newContactsCount} · שיחות פעילות: ${stats.activeConversationsCount} · הודעות נכנסות: ${stats.inboundMessagesCount} · בוט: ${stats.outboundBotMessagesCount} · ידני: ${stats.outboundManualMessagesCount} · שגיאות: ${stats.errorsCount}`;
  }

  const saved = recordAutomationExecution({
    rule,
    severity,
    matchedCount,
    summary,
    alertTitle,
    enqueueAlert: enqueueAlerts && matchedCount > 0,
  });

  const updatedRule = getAutomationRule(rule.ruleKey) ?? rule;
  return {
    ok: true,
    rule: updatedRule,
    matchedCount,
    summary,
    duplicate: saved.duplicate,
    alertEnqueued: saved.alertEnqueued,
    log: saved.log,
  };
}
