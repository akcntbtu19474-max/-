import {
  countManagerAlertQueueByStatus,
  getIsraelDailyActivityStats,
  getLatestSummaryForConversation,
  listActiveFaults,
  listAdminCommandLogs,
  listManagerAlertQueue,
  logAdminCommand,
} from './alertsDb.ts';
import {
  formatDailyReportMessage,
  getManagerConversationSummaryPreview,
} from './alertService.ts';
import {
  getDatabaseHealthInfo,
  listBackups,
  verifyBackupIntegrity,
} from './backupService.ts';
import {
  db,
  getBotSettings,
  getConfiguredHandoffAlertPhones,
  getConversationById,
  getMessagesForConversation,
  listActivityLogs,
  listConversations,
  listHandoffAlerts,
  setConversationManualTakeover,
  updateBotSettings,
} from './db.ts';
import { getArboxApiCapabilities, isValidHoldReasonId } from './arboxService.ts';
import {
  executeManagerFreezeDecision,
  formatFreezeDetailsForManager,
  formatFreezeListForManager,
  formatFreezeStatusHebrew,
  getFreezeRequestByCode,
  normalizeFreezeCode,
} from './freezeService.ts';
import { getGeminiHealthState, pingGeminiHealth } from './geminiService.ts';
import { formatInternationalPhoneE164, normalizePhoneNumber } from './phone.ts';
import {
  formatFullScheduleCompact,
  PRICING_BLOCK,
  STUDIO_LOCATION,
  STUDIO_NAME,
} from './studioKnowledge.ts';
import type { WhatsAppState } from '../shared/types.ts';

const CONFIRM_TTL_MS = 2 * 60 * 1000;
const COMMAND_DEBOUNCE_MS = 2500;
const WA_MAX_CHUNK_CHARS = 3000;

const COMMAND_ALIASES: Record<string, string> = {
  '!סטוטס': '!סטטוס',
  '!סטטס': '!סטטוס',
  '!פקדות': '!פקודות',
  '!עזרה': '!פקודות',
  '!בריות': '!בריאות',
  '!חיבר': '!חיבור',
  '!תקלה': '!תקלות',
  '!לוג': '!לוגים',
  '!בקאפ': '!גיבוי',
  '!גיבויים': '!גיבוי',
  '!דוחיומי': '!דוח',
  '!דו״ח': '!דוח',
  "!דו'ח": '!דוח',
  '!התראה': '!התראות',
  '!תור': '!תורים',
  '!לקוח': '!לקוחות',
  '!חדש': '!חדשים',
  '!שיח': '!שיחות',
  '!ליד': '!לידים',
  '!משימה': '!משימות',
  '!חיפוס': '!חיפוש',
  '!גמינ': '!גמיני',
  '!בדיקהai': '!בדיקתAI',
  '!בדיקתai': '!בדיקתAI',
  '!מצב': '!מצבבוט',
  '!הפעלה': '!הפעל',
  '!השה': '!השהה',
  '!נציג': '!נציגים',
  '!סגרה': '!סגירה',
  '!חזרה': '!חזרהלבוט',
  '!מחיר': '!מחירים',
  '!מיקם': '!מיקום',
  '!כתובת': '!מיקום',
  '!שעה': '!שעות',
  '!ארבקס': '!ארבוקס',
  '!ארבקוס': '!ארבוקס',
  '!arbox': '!ארבוקס',
  '!הקפאה': '!הקפאה',
  '!הקפאות': '!הקפאות',
  '!החזרה': '!החזרה',
  '!החזרות': '!החזרות',
  '!אשר': '!אשר',
  '!דחה': '!דחה',
};

const recentCommandTimestamps = new Map<string, number>();

interface PendingConfirmation {
  command: '!השהה' | '!סגירה' | '!חזרהלבוט' | '!אשר_הקפאה' | '!דחה_הקפאה';
  targetPhone?: string;
  targetConvId?: string;
  freezeRequestCode?: string;
  decisionNote?: string | null;
  description: string;
  initiatedByPhone: string;
  expiresAtMs: number;
}

const pendingConfirmations = new Map<string, PendingConfirmation>();

export interface AdminCommandDeps {
  getWaState: () => WhatsAppState;
  getStartedAtMs: () => number;
  getArboxStatus?: () => {
    configured: boolean;
    connectionStatus?: string;
    lastSyncAt?: string | null;
    syncedSessionsCount?: number;
    isDataFresh?: boolean;
    errorCount?: number;
    error?: string | null;
  };
  getQueueCount?: () => number;
  onSettingsChanged?: () => void;
  onConversationChanged?: (convId: string) => void;
  onFreezeCustomerNotify?: (phoneE164: string, text: string) => Promise<{ ok: boolean; error?: string }>;
  sendReply: (toE164: string, text: string) => Promise<{ ok: boolean; error?: string }>;
}

export function isAuthorizedManagerPhone(senderPhoneRaw: string | null | undefined): boolean {
  if (!senderPhoneRaw) return false;
  const senderNorm = normalizePhoneNumber(senderPhoneRaw);
  if (!senderNorm) return false;
  const configured = getConfiguredHandoffAlertPhones();
  return configured.some((p) => normalizePhoneNumber(p) === senderNorm);
}

export function sanitizeSecretText(input: string): string {
  return input
    .replace(/(?:AIza|sk-|ghp_|xox[baprs]-)[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/(SESSION_SECRET|WA_CREDENTIALS_KEY|GEMINI_API_KEY|ARBOX_API_KEY|PASSWORD|SECRET|TOKEN)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/[A-Fa-f0-9]{48,}/g, '[REDACTED_HEX]');
}

export function splitWhatsAppMessageChunks(text: string, maxChars = WA_MAX_CHUNK_CHARS): string[] {
  if (text.length <= maxChars) return [text];
  const lines = text.split('\n');
  const chunks: string[] = [];
  let current = '';

  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxChars) {
      if (current) chunks.push(current);
      if (line.length > maxChars) {
        for (let i = 0; i < line.length; i += maxChars) {
          chunks.push(line.slice(i, i + maxChars));
        }
        current = '';
      } else {
        current = line;
      }
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function formatUptimeHe(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ימים`);
  if (hours > 0) parts.push(`${hours} שעות`);
  parts.push(`${mins} דק׳`);
  return parts.join(' ');
}

function formatCommandsCatalog(): string {
  return [
    '📋 פקודות ניהול — No Limits Bot',
    '',
    '1️⃣ מערכת ובריאות:',
    '• !פקודות — רשימת כל הפקודות',
    '• !סטטוס — מצב כללי של הבוט, השרת והחיבור',
    '• !חיבור — פרטי חיבור WhatsApp והמספר המחובר',
    '• !ארבוקס — סטטוס סנכרון, אימונים ושגיאות מול Arbox',
    '• !בריאות — בריאות DB, זיכרון, זמן פעילות ותור',
    '• !תקלות — תקלות פעילות ואחרונות במערכת',
    '• !לוגים — לוגים אחרונים (מסוננים מסודות)',
    '• !גיבוי — מצב גיבויים ותקינות (קריאה בלבד)',
    '',
    '2️⃣ דוחות וסטטיסטיקות:',
    '• !היום — סיכום פעילות להיום (שעון ישראל)',
    '• !דוח — דוח פעילות יומי מלא',
    '• !התראות — מצב תור התראות המנהל',
    '• !תורים — עומס שיחות, הודעות ותורי התראות',
    '',
    '3️⃣ לקוחות, שיחות ולידים:',
    '• !לקוחות — סיכום לקוחות ואנשי קשר במערכת',
    '• !חדשים — הלקוחות החדשים האחרונים',
    '• !שיחות — השיחות הפעילות האחרונות',
    '• !סיכום — סיכום השיחה הפעילה האחרונה',
    '• !לידים — לידים אחרונים מהמערכת',
    '• !משימות — סיכום משימות פתוחות, בטיפול ובאיחור',
    '• !חיפוש 05XXXXXXXX — חיפוש לקוח/שיחה לפי מספר',
    '• !שיחה 05XXXXXXXX — צפייה בהודעות אחרונות בשיחה',
    '',
    '4️⃣ Gemini / AI:',
    '• !גמיני — סטטוס Gemini, שיהוי ו-Timeouts',
    '• !בדיקתAI — בדיקת זמינות חיה של Gemini',
    '',
    '5️⃣ שליטה בבוט ובשיחות (פעולות רגישות דורשות אישור):',
    '• !מצבבוט — האם הבוט פעיל או מושהה',
    '• !הפעל — הפעלת מענה אוטומטי של הבוט',
    '• !השהה — השהיית הבוט (דורש !אישור)',
    '• !נציגים — שיחות במצב נציג אנושי ומספרי התרעה',
    '• !סגירה 05XXXXXXXX — העברת שיחה למצב נציג/סגירה למענה בוט (דורש !אישור)',
    '• !חזרהלבוט 05XXXXXXXX — החזרת שיחה לטיפול הבוט (דורש !אישור)',
    '• !אישור / !ביטול — אישור או ביטול פעולה ממתינה (תוקף 2 דק׳)',
    '',
    '6️⃣ מידע רשמי של הסטודיו:',
    '• !ידע — תקציר המידע הרשמי בבוט',
    '• !מחירים — מחירון No Limits הרשמי',
    '• !מיקום — כתובת וניווט Google Maps',
    '• !שעות — לוח האימונים השבועי',
    '',
    '7️⃣ בקשות הקפאה והחזרת מנוי (מנהלים מורשים בלבד):',
    '• !הקפאות — רשימת בקשות הקפאה | !החזרות — רשימת בקשות החזרה מהקפאה',
    '• !הקפאה פרטים FREEZE-XXXX | !החזרה פרטים UNFREEZE-XXXX',
    '• !אשר הקפאה FREEZE-XXXX | !דחה הקפאה FREEZE-XXXX [סיבה] (דורש !אישור)',
    '• !אשר החזרה UNFREEZE-XXXX | !דחה החזרה UNFREEZE-XXXX [סיבה] (דורש !אישור)',
    '',
    '💡 טיפ: הפקודות תומכות גם בשגיאות הקלדה נפוצות (למשל !סטוטס, !פקדות, !ארבקס).',
  ].join('\n');
}

export function clearPendingConfirmationsForTest(): void {
  pendingConfirmations.clear();
  recentCommandTimestamps.clear();
}

export function resolveAdminCommandAlias(rawCmd: string): string {
  const lowered = rawCmd.trim().toLowerCase();
  return COMMAND_ALIASES[lowered] ?? COMMAND_ALIASES[rawCmd.trim()] ?? rawCmd.trim();
}

export function parseAdminCommandText(rawText: string): {
  isCommand: boolean;
  command: string;
  args: string;
} {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('!')) {
    return { isCommand: false, command: '', args: '' };
  }
  const firstSpace = trimmed.search(/\s/);
  if (firstSpace === -1) {
    return { isCommand: true, command: trimmed, args: '' };
  }
  return {
    isCommand: true,
    command: trimmed.slice(0, firstSpace),
    args: trimmed.slice(firstSpace + 1).trim(),
  };
}

function getValidatedPhoneArg(args: string): string | null {
  const candidate = args.replace(/[^\d+]/g, '');
  if (!candidate) return null;
  const norm = normalizePhoneNumber(candidate);
  if (!norm || norm.length < 9 || norm.length > 13) return null;
  return norm;
}

function safeTableCount(tableName: string): number {
  const allowed = new Set(['customers', 'leads', 'trial_sessions', 'contact_profiles', 'conversations', 'messages']);
  if (!allowed.has(tableName)) return 0;
  const exists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
  if (!exists) return 0;
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM "${tableName}"`).get() as { cnt: number };
  return row.cnt;
}

function findConversationByPhone(phoneNorm: string) {
  return (
    listConversations().find(
      (c) => (normalizePhoneNumber(c.phone) ?? c.phone.trim()) === phoneNorm
    ) ?? null
  );
}

async function executeConfirmedAction(
  pending: PendingConfirmation,
  deps: AdminCommandDeps
): Promise<string> {
  if (pending.command === '!השהה') {
    const current = getBotSettings();
    updateBotSettings({ ...current, isActive: false });
    deps.onSettingsChanged?.();
    return '⏸️ הבוט הושהה בהצלחה. הוא לא ישלח מענה אוטומטי עד להרצת !הפעל.';
  }
  if (pending.command === '!סגירה' && pending.targetConvId) {
    setConversationManualTakeover(pending.targetConvId, true);
    deps.onConversationChanged?.(pending.targetConvId);
    return `✅ השיחה עם ${formatInternationalPhoneE164(pending.targetPhone || '') ?? pending.targetPhone} הועברה למצב נציג אנושי (מענה בוט מושבת עבורה).`;
  }
  if (pending.command === '!חזרהלבוט' && pending.targetConvId) {
    setConversationManualTakeover(pending.targetConvId, false);
    deps.onConversationChanged?.(pending.targetConvId);
    return `🤖 השיחה עם ${formatInternationalPhoneE164(pending.targetPhone || '') ?? pending.targetPhone} הוחזרה לטיפול הבוט האוטומטי.`;
  }
  if ((pending.command === '!אשר_הקפאה' || pending.command === '!דחה_הקפאה') && pending.freezeRequestCode) {
    const decision = pending.command === '!אשר_הקפאה' ? 'approve' : 'reject';
    const result = await executeManagerFreezeDecision({
      requestCode: pending.freezeRequestCode,
      decision,
      managerPhoneE164: formatInternationalPhoneE164(pending.initiatedByPhone) ?? pending.initiatedByPhone,
      note: pending.decisionNote ?? null,
    });
    if (result.customerNotification && deps.onFreezeCustomerNotify) {
      try {
        await deps.onFreezeCustomerNotify(
          result.customerNotification.phoneE164,
          result.customerNotification.text
        );
      } catch {
        // Non-fatal: decision is already persisted and managers notified
      }
    }
    return result.managerReply;
  }
  return '⚠️ הפעולה לא הושלמה — נתונים חסרים.';
}

export interface HandleAdminCommandInput {
  rawText: string;
  senderPhone: string | null | undefined;
  remoteJid: string;
  fromMe?: boolean;
}

export interface HandleAdminCommandResult {
  handled: boolean;
  command?: string;
  ok?: boolean;
  replyChunks?: string[];
  reason?: string;
}

export async function tryHandleAdminCommand(
  input: HandleAdminCommandInput,
  deps: AdminCommandDeps
): Promise<HandleAdminCommandResult> {
  // Never process commands from groups, newsletters, status broadcasts, or self-sent messages
  if (
    input.fromMe ||
    !input.remoteJid ||
    input.remoteJid.endsWith('@g.us') ||
    input.remoteJid.endsWith('@newsletter') ||
    input.remoteJid === 'status@broadcast'
  ) {
    return { handled: false };
  }

  const parsed = parseAdminCommandText(input.rawText);
  if (!parsed.isCommand) {
    return { handled: false };
  }

  // Strictly authorize by real sender phone vs configured manager phones (NO pushName checks)
  if (!isAuthorizedManagerPhone(input.senderPhone)) {
    return { handled: false, reason: 'unauthorized' };
  }

  const senderNorm = normalizePhoneNumber(input.senderPhone!)!;
  const senderE164 = formatInternationalPhoneE164(senderNorm) ?? senderNorm;
  const cmd = resolveAdminCommandAlias(parsed.command);
  const args = parsed.args;

  // Short duplicate-command debounce (never blocks !אישור / !ביטול)
  if (cmd !== '!אישור' && cmd !== '!ביטול') {
    const nowMs = Date.now();
    if (recentCommandTimestamps.size > 200) {
      for (const [k, ts] of recentCommandTimestamps) {
        if (nowMs - ts > COMMAND_DEBOUNCE_MS * 4) {
          recentCommandTimestamps.delete(k);
        }
      }
    }
    const dedupKey = `${senderNorm}|${cmd}|${args.toLowerCase()}`;
    const lastRunMs = recentCommandTimestamps.get(dedupKey);
    if (lastRunMs !== undefined && nowMs - lastRunMs < COMMAND_DEBOUNCE_MS) {
      return { handled: true, command: cmd, ok: true, reason: 'debounced_duplicate' };
    }
    recentCommandTimestamps.set(dedupKey, nowMs);
  }

  let replyText = '';
  let ok = true;
  let requiresConfirm = false;
  let confirmed = false;

  try {
    // Handle confirmation / cancellation bound to the initiating manager phone
    if (cmd === '!אישור' || cmd === '!ביטול') {
      const pending = pendingConfirmations.get(senderNorm);
      if (!pending) {
        // Check if another manager holds a pending confirmation to verify cross-manager rejection
        const anyOther = Array.from(pendingConfirmations.values()).find(
          (p) => p.initiatedByPhone !== senderNorm && p.expiresAtMs > Date.now()
        );
        ok = false;
        replyText = anyOther
          ? '⛔ אין לך פעולה ממתינה לאישור (לא ניתן לאשר פעולה שהתחיל מנהל אחר).'
          : 'ℹ️ אין פעולה ממתינה לאישור כרגע.';
      } else if (Date.now() > pending.expiresAtMs) {
        pendingConfirmations.delete(senderNorm);
        ok = false;
        replyText = '⏱️ פג תוקף הבקשה לאישור (מעל 2 דקות). יש להריץ את הפקודה מחדש.';
      } else if (pending.initiatedByPhone !== senderNorm) {
        ok = false;
        replyText = '⛔ רק המנהל שהפעיל את הפקודה יכול לאשר או לבטל אותה.';
      } else if (cmd === '!ביטול') {
        pendingConfirmations.delete(senderNorm);
        replyText = `❎ הפעולה "${pending.description}" בוטלה.`;
      } else {
        // One-time use: delete before executing
        pendingConfirmations.delete(senderNorm);
        confirmed = true;
        requiresConfirm = true;
        replyText = await executeConfirmedAction(pending, deps);
      }
    } else if (cmd === '!פקודות') {
      replyText = formatCommandsCatalog();
    } else if (cmd === '!סטטוס') {
      const wa = deps.getWaState();
      const settings = getBotSettings();
      const gemini = getGeminiHealthState();
      const activeFaults = listActiveFaults();
      const alertCounts = countManagerAlertQueueByStatus();
      replyText = [
        `📡 סטטוס מערכת — ${STUDIO_NAME}`,
        `• WhatsApp: ${wa.status}${wa.connectedPhone ? ` (${wa.connectedPhone})` : ''}`,
        `• בוט אוטומטי: ${settings.isActive ? 'פעיל ✅' : 'מושהה ⏸️'}`,
        `• Gemini AI: ${!gemini.configured ? 'לא מוגדר' : gemini.inCooldown ? 'Cooldown (429)' : gemini.persistentFailureActive ? 'תקלה פעילה ⚠️' : 'תקין ✅'}`,
        `• תקלות פעילות: ${activeFaults.length}`,
        `• התראות ממתינות בתור: ${alertCounts.pending}`,
        `• זמן פעילות שרת: ${formatUptimeHe(Date.now() - deps.getStartedAtMs())}`,
      ].join('\n');
    } else if (cmd === '!חיבור') {
      const wa = deps.getWaState();
      replyText = [
        '🔌 פרטי חיבור WhatsApp',
        `• מצב: ${wa.status}`,
        `• מספר מחובר: ${wa.connectedPhone || 'לא מחובר'}`,
        `• שם פרופיל: ${wa.connectedName || 'לא זמין'}`,
        `• מזהה שרת: ${wa.serverInstanceId ? wa.serverInstanceId.slice(0, 8) : 'לא זמין'}`,
        `• עדכון אחרון: ${wa.lastEventAt || 'לא זמין'}`,
        wa.lastError ? `• שגיאה אחרונה: ${sanitizeSecretText(wa.lastError).slice(0, 180)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    } else if (cmd === '!ארבוקס') {
      const arbox = deps.getArboxStatus?.();
      if (!arbox) {
        replyText = 'ℹ️ מידע סטטוס Arbox אינו זמין כרגע.';
      } else {
        const statusLabel =
          arbox.connectionStatus === 'connected'
            ? 'מחובר ✅'
            : arbox.connectionStatus === 'auth_error'
              ? 'שגיאת הרשאה (401/403) ❌'
              : arbox.connectionStatus === 'server_error'
                ? 'שגיאת שרת/רשת ⚠️'
                : arbox.connectionStatus === 'pending_setup'
                  ? 'ממתין להגדרת API Key ⏳'
                  : arbox.connectionStatus || (arbox.configured ? 'מוגדר' : 'לא מוגדר');
        replyText = [
          '🏋️ סטטוס חיבור Arbox',
          `• מצב: ${statusLabel}`,
          `• מפתח API מוגדר: ${arbox.configured ? 'כן ✅' : 'לא ❌'}`,
          `• אימונים מסונכרנים: ${typeof arbox.syncedSessionsCount === 'number' ? arbox.syncedSessionsCount : 'לא זמין'}`,
          `• סנכרון אחרון: ${arbox.lastSyncAt ? arbox.lastSyncAt.slice(0, 16).replace('T', ' ') : 'אין סנכרון עדיין'}`,
          typeof arbox.isDataFresh === 'boolean'
            ? `• עדכניות נתונים: ${arbox.isDataFresh ? 'עדכני ✅' : 'מיושן / לא מסונכרן ⚠️'}`
            : '',
          typeof arbox.errorCount === 'number' && arbox.errorCount > 0
            ? `• רצף שגיאות: ${arbox.errorCount}`
            : '',
          `• יכולת הקפאה/החזרה ב-API: הקפאה=${getArboxApiCapabilities().membershipFreezeExecution ? 'מוגדר' : 'ידני'} | החזרה=${getArboxApiCapabilities().membershipUnfreezeExecution ? 'מוגדר' : 'ידני'}`,
          arbox.error ? `• שגיאה אחרונה: ${sanitizeSecretText(arbox.error).slice(0, 180)}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      }
    } else if (cmd === '!בריאות') {
      const dbHealth = getDatabaseHealthInfo();
      const mem = process.memoryUsage();
      const alertCounts = countManagerAlertQueueByStatus();
      const activeFaults = listActiveFaults();
      replyText = [
        '🩺 בדיקת בריאות שרת',
        `• מסד נתונים SQLite: ${dbHealth.ok ? 'תקין ✅' : 'שגיאה ❌'} (${Math.round(dbHealth.sizeBytes / 1024)} KB)`,
        `• זיכרון RSS: ${Math.round(mem.rss / 1024 / 1024)} MB`,
        `• זיכרון Heap: ${Math.round(mem.heapUsed / 1024 / 1024)} MB`,
        `• זמן פעילות: ${formatUptimeHe(Date.now() - deps.getStartedAtMs())}`,
        `• תקלות פעילות: ${activeFaults.length}`,
        `• תור התראות: ממתינות=${alertCounts.pending} | נכשלו=${alertCounts.failed} | נשלחו=${alertCounts.sent}`,
        deps.getQueueCount ? `• תור עיבוד הודעות: ${deps.getQueueCount()}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    } else if (cmd === '!היום') {
      const stats = getIsraelDailyActivityStats();
      replyText = [
        `📅 סיכום היום (${stats.dateStr})`,
        `• לקוחות חדשים: ${stats.newContactsCount}`,
        `• שיחות פעילות: ${stats.activeConversationsCount}`,
        `• הודעות נכנסות: ${stats.inboundMessagesCount}`,
        `• מענה בוט: ${stats.outboundBotMessagesCount}`,
        `• מענה ידני: ${stats.outboundManualMessagesCount}`,
        `• בקשות נציג אנושי: ${stats.handoffRequestsCount}`,
        `• שגיאות מערכת: ${stats.errorsCount}`,
      ].join('\n');
    } else if (cmd === '!דוח') {
      const stats = getIsraelDailyActivityStats();
      replyText = formatDailyReportMessage(stats);
    } else if (cmd === '!לקוחות') {
      replyText = [
        '👥 סיכום לקוחות ואנשי קשר',
        `• אנשי קשר מוכרים (contact_profiles): ${safeTableCount('contact_profiles')}`,
        `• לקוחות CRM: ${safeTableCount('customers')}`,
        `• לידים: ${safeTableCount('leads')}`,
        `• שיחות שמורות: ${safeTableCount('conversations')}`,
        `• הודעות שמורות: ${safeTableCount('messages')}`,
      ].join('\n');
    } else if (cmd === '!חדשים') {
      const rows = db
        .prepare(
          'SELECT normalized_phone, display_name, first_contact_at FROM contact_profiles ORDER BY first_contact_at DESC LIMIT 8'
        )
        .all() as Array<{
        normalized_phone: string;
        display_name: string | null;
        first_contact_at: string;
      }>;
      if (rows.length === 0) {
        replyText = 'ℹ️ עדיין לא נרשמו אנשי קשר.';
      } else {
        replyText = [
          '🆕 אנשי קשר אחרונים במערכת:',
          ...rows.map(
            (r, i) =>
              `${i + 1}. ${r.display_name || 'ללא שם'} — ${formatInternationalPhoneE164(r.normalized_phone) ?? r.normalized_phone} (${r.first_contact_at.slice(0, 16).replace('T', ' ')})`
          ),
        ].join('\n');
      }
    } else if (cmd === '!שיחות') {
      const convs = listConversations().slice(0, 8);
      if (convs.length === 0) {
        replyText = 'ℹ️ אין שיחות שמורות כרגע.';
      } else {
        replyText = [
          '💬 שיחות אחרונות:',
          ...convs.map((c, i) => {
            const mode = c.manualTakeover ? 'נציג' : 'בוט';
            const preview = (c.lastMessageText || '').replace(/\s+/g, ' ').slice(0, 45);
            return `${i + 1}. ${c.contactName || c.phone} (${formatInternationalPhoneE164(c.phone) ?? c.phone}) [${mode}] — ${preview}`;
          }),
        ].join('\n');
      }
    } else if (cmd === '!סיכום') {
      const convs = listConversations();
      if (convs.length === 0) {
        replyText = 'ℹ️ אין שיחות זמינות לסיכום.';
      } else {
        const latest = convs[0];
        const saved = getLatestSummaryForConversation(latest.id);
        const preview = saved
          ? [
              `📋 סיכום שיחה אחרון — ${saved.customerName || saved.customerPhone}`,
              `🎯 נושא: ${saved.topic}`,
              `🧭 מטרה: ${saved.goal}`,
              `🔥 עניין: ${saved.interestLevel}`,
              `📝 ${saved.summaryText}`,
            ].join('\n')
          : getManagerConversationSummaryPreview(latest.id);
        replyText = preview || 'ℹ️ אין מספיק הודעות בשיחה האחרונה לסיכום.';
      }
    } else if (cmd === '!לידים') {
      const hasLeads = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'leads'")
        .get();
      if (!hasLeads) {
        replyText = 'ℹ️ טבלת לידים לא זמינה.';
      } else {
        const leads = db
          .prepare('SELECT full_name, phone, status, interest_note FROM leads ORDER BY created_at DESC LIMIT 8')
          .all() as Array<{ full_name: string; phone: string; status: string; interest_note: string }>;
        if (leads.length === 0) {
          replyText = 'ℹ️ אין לידים רשומים כרגע.';
        } else {
          replyText = [
            '🎯 לידים אחרונים:',
            ...leads.map(
              (l, i) =>
                `${i + 1}. ${l.full_name} (${formatInternationalPhoneE164(l.phone) ?? l.phone}) [${l.status}]${l.interest_note ? ` — ${l.interest_note.slice(0, 40)}` : ''}`
            ),
          ].join('\n');
        }
      }
    } else if (cmd === '!משימות') {
      const hasTasks = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tasks'")
        .get();
      if (!hasTasks) {
        replyText = 'ℹ️ טבלת משימות לא זמינה.';
      } else {
        const todayIso = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Jerusalem',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date());
        const counts = db
          .prepare(
            `SELECT
               COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) AS open_cnt,
               COALESCE(SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END), 0) AS prog_cnt,
               COALESCE(SUM(CASE WHEN status != 'completed' AND due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue_cnt
             FROM tasks`
          )
          .get(todayIso) as { open_cnt: number; prog_cnt: number; overdue_cnt: number };
        const openTasks = db
          .prepare(
            `SELECT title, status, priority, assignee, due_date
             FROM tasks
             WHERE status != 'completed'
             ORDER BY
               CASE WHEN due_date IS NOT NULL AND due_date < ? THEN 0 ELSE 1 END,
               COALESCE(due_date, '9999-12-31') ASC,
               id DESC
             LIMIT 8`
          )
          .all(todayIso) as Array<{
          title: string;
          status: string;
          priority: string;
          assignee: string;
          due_date: string | null;
        }>;
        const lines = [
          '✅ מצב משימות צוות',
          `• פתוחות: ${counts.open_cnt} | בטיפול: ${counts.prog_cnt} | באיחור: ${counts.overdue_cnt}`,
        ];
        if (openTasks.length === 0) {
          lines.push('• אין משימות פתוחות כרגע.');
        } else {
          lines.push('');
          openTasks.forEach((t, i) => {
            const overdueMark = t.due_date && t.due_date < todayIso ? ' [באיחור]' : '';
            const statusHe = t.status === 'in_progress' ? 'בטיפול' : 'פתוחה';
            const meta = [t.assignee || null, t.due_date ? `יעד ${t.due_date}` : null]
              .filter(Boolean)
              .join(' · ');
            lines.push(`${i + 1}. ${t.title} [${statusHe}]${overdueMark}${meta ? ` — ${meta}` : ''}`);
          });
        }
        replyText = lines.join('\n');
      }
    } else if (cmd === '!תקלות') {
      const activeFaults = listActiveFaults();
      const recentErrors = listActivityLogs({ category: 'error', limit: 6 });
      const lines = ['⚠️ מצב תקלות במערכת'];
      lines.push(`• תקלות פעילות כרגע: ${activeFaults.length}`);
      for (const f of activeFaults.slice(0, 5)) {
        lines.push(`  - [${f.severity}] ${f.alertKey} (${f.occurrences}x): ${sanitizeSecretText(f.lastDetail || '').slice(0, 100)}`);
      }
      if (recentErrors.length > 0) {
        lines.push('', 'שגיאות אחרונות:');
        for (const e of recentErrors.slice(0, 4)) {
          lines.push(`• ${sanitizeSecretText(e.title).slice(0, 90)}`);
        }
      } else {
        lines.push('• לא נמצאו שגיאות אחרונות בלוג הפעילות.');
      }
      replyText = lines.join('\n');
    } else if (cmd === '!לוגים') {
      const logs = listActivityLogs({ limit: 10 });
      if (logs.length === 0) {
        replyText = 'ℹ️ אין רשומות לוג זמינות.';
      } else {
        replyText = [
          '🧾 10 לוגים אחרונים (מסוננים מסודות):',
          ...logs.map((l) => {
            const ts = l.createdAt.slice(11, 16);
            return `• [${ts}] [${l.level}] ${sanitizeSecretText(l.title).slice(0, 100)}`;
          }),
        ].join('\n');
      }
    } else if (cmd === '!גמיני') {
      const g = getGeminiHealthState();
      replyText = [
        '🧠 סטטוס Gemini AI',
        `• מוגדר: ${g.configured ? 'כן ✅' : 'לא ❌'}`,
        `• מודל: ${g.model}`,
        `• מצב: ${g.inCooldown ? 'Cooldown (429)' : g.persistentFailureActive ? 'תקלה פעילה ⚠️' : 'תקין ✅'}`,
        `• תקציב Timeout: ${g.budgetMs}ms`,
        `• בקשות: ${g.totalRequests} | הצלחות: ${g.totalSuccesses} | כשלים: ${g.totalFailures} | Timeouts: ${g.totalTimeouts} | Fallbacks: ${g.totalFallbacks}`,
        `• שיהוי אחרון: ${g.lastLatencyMs !== null ? `${g.lastLatencyMs}ms` : 'לא נמדד'} | ממוצע: ${g.avgLatencyMs !== null ? `${g.avgLatencyMs}ms` : 'לא נמדד'}`,
        g.lastErrorMessage ? `• שגיאה אחרונה: ${sanitizeSecretText(g.lastErrorMessage).slice(0, 140)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    } else if (cmd === '!בדיקתAI') {
      const res = await pingGeminiHealth();
      if (res.ok) {
        replyText = `✅ בדיקת Gemini הצליחה! מודל: ${res.model} | זמן תגובה: ${res.latencyMs}ms`;
      } else {
        ok = false;
        replyText = `❌ בדיקת Gemini נכשלה (${res.latencyMs}ms): ${sanitizeSecretText(res.error || 'שגיאה לא ידועה').slice(0, 200)}`;
      }
    } else if (cmd === '!השהה') {
      requiresConfirm = true;
      pendingConfirmations.set(senderNorm, {
        command: '!השהה',
        description: 'השהיית הבוט האוטומטי',
        initiatedByPhone: senderNorm,
        expiresAtMs: Date.now() + CONFIRM_TTL_MS,
      });
      replyText = '⚠️ פעולה רגישה: השהיית הבוט תפסיק את כל המענה האוטומטי ללקוחות.\nלאישור שלח: !אישור\nלביטול שלח: !ביטול\n(תוקף: 2 דקות)';
    } else if (cmd === '!הפעל') {
      const current = getBotSettings();
      updateBotSettings({ ...current, isActive: true });
      deps.onSettingsChanged?.();
      replyText = '▶️ הבוט הופעל בהצלחה וחזר לענות אוטומטית.';
    } else if (cmd === '!מצבבוט') {
      const settings = getBotSettings();
      const convs = listConversations();
      const manualCount = convs.filter((c) => c.manualTakeover).length;
      replyText = [
        '🤖 מצב הבוט כרגע',
        `• מענה אוטומטי גלובלי: ${settings.isActive ? 'פעיל ✅' : 'מושהה ⏸️'}`,
        `• שיחות במצב נציג אנושי: ${manualCount}`,
        `• סה״כ שיחות: ${convs.length}`,
      ].join('\n');
    } else if (cmd === '!נציגים') {
      const manualConvs = listConversations().filter((c) => c.manualTakeover);
      const alertPhones = getConfiguredHandoffAlertPhones();
      const handoffs = listHandoffAlerts(10).filter((h) => h.kind === 'handoff').slice(0, 5);
      replyText = [
        '🙋 נציגים ומספרי התראה',
        `• מספרי מנהלים מורשים: ${alertPhones.join(', ')}`,
        `• שיחות במצב נציג כרגע: ${manualConvs.length}`,
        ...manualConvs
          .slice(0, 5)
          .map((c) => `  - ${c.contactName || c.phone} (${formatInternationalPhoneE164(c.phone) ?? c.phone})`),
        handoffs.length > 0 ? `• בקשות נציג אחרונות: ${handoffs.length}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    } else if (cmd === '!תורים') {
      const alertCounts = countManagerAlertQueueByStatus();
      const convs = listConversations();
      replyText = [
        '📬 מצב תורים ועומס',
        `• התראות מנהל ממתינות: ${alertCounts.pending}`,
        `• התראות שנכשלו סופית: ${alertCounts.failed}`,
        `• התראות שפג תוקפן: ${alertCounts.expired}`,
        `• התראות לא מאושרות: ${alertCounts.unacknowledged}`,
        `• שיחות פתוחות במערכת: ${convs.length}`,
        deps.getQueueCount ? `• הודעות בעיבוד כרגע: ${deps.getQueueCount()}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    } else if (cmd === '!ידע') {
      replyText = [
        `📚 תקציר ידע רשמי — ${STUDIO_NAME}`,
        `• כתובת: ${STUDIO_LOCATION.address}`,
        '• ניסיון: 50 ₪ (חד-פעמי, לא חינם)',
        '• כרטיסיית 10 כניסות: 450 ₪ (תוקף 3 חודשים)',
        '• מנויים: חודשי 410 ₪ | תלת-חודשי 385 ₪ | חצי-שנתי 360 ₪ | שנתי 335 ₪',
        '• הוראת קבע מתחדשת ללא תפיסת מסגרת אשראי.',
        'לפירוט מלא: !מחירים | !שעות | !מיקום',
      ].join('\n');
    } else if (cmd === '!מחירים') {
      replyText = PRICING_BLOCK;
    } else if (cmd === '!מיקום') {
      replyText = [
        `📍 מיקום ${STUDIO_NAME}`,
        `כתובת: ${STUDIO_LOCATION.address}`,
        `ניווט ב-Google Maps:\n${STUDIO_LOCATION.googleMapsUrl}`,
      ].join('\n');
    } else if (cmd === '!שעות') {
      replyText = `🗓️ לוח אימונים שבועי — ${STUDIO_NAME}\n\n${formatFullScheduleCompact()}`;
    } else if (cmd === '!חיפוש') {
      const phone = getValidatedPhoneArg(args);
      if (!phone) {
        ok = false;
        replyText = '⚠️ שימוש תקין: !חיפוש 05XXXXXXXX';
      } else {
        const conv = findConversationByPhone(phone);
        if (!conv) {
          replyText = `ℹ️ לא נמצאה שיחה עבור ${formatInternationalPhoneE164(phone) ?? phone}.`;
        } else {
          const msgs = getMessagesForConversation(conv.id, 1);
          const last = msgs[msgs.length - 1];
          replyText = [
            '🔎 תוצאת חיפוש',
            `• שם: ${conv.contactName || 'לא זמין'}`,
            `• טלפון: ${formatInternationalPhoneE164(conv.phone) ?? conv.phone}`,
            `• מצב: ${conv.manualTakeover ? 'נציג אנושי' : 'בוט אוטומטי'}`,
            `• סה״כ הודעות: ${conv.messageCount}`,
            last ? `• הודעה אחרונה: ${last.content.replace(/\s+/g, ' ').slice(0, 120)}` : '',
          ]
            .filter(Boolean)
            .join('\n');
        }
      }
    } else if (cmd === '!שיחה') {
      const phone = getValidatedPhoneArg(args);
      if (!phone) {
        ok = false;
        replyText = '⚠️ שימוש תקין: !שיחה 05XXXXXXXX';
      } else {
        const conv = findConversationByPhone(phone);
        if (!conv) {
          replyText = `ℹ️ לא נמצאה שיחה עבור ${formatInternationalPhoneE164(phone) ?? phone}.`;
        } else {
          const msgs = getMessagesForConversation(conv.id, 8);
          replyText = [
            `💬 שיחה אחרונה עם ${conv.contactName || conv.phone} (${formatInternationalPhoneE164(conv.phone) ?? conv.phone}) [${conv.manualTakeover ? 'נציג' : 'בוט'}]`,
            ...msgs.map((m) => {
              const role = m.senderType === 'trainee' ? 'לקוח' : m.senderType === 'trainer' ? 'נציג' : 'בוט';
              return `• ${role}: ${m.content.replace(/\s+/g, ' ').slice(0, 140)}`;
            }),
          ].join('\n');
        }
      }
    } else if (cmd === '!סגירה') {
      const phone = getValidatedPhoneArg(args);
      if (!phone) {
        ok = false;
        replyText = '⚠️ שימוש תקין: !סגירה 05XXXXXXXX';
      } else {
        const conv = findConversationByPhone(phone);
        if (!conv) {
          ok = false;
          replyText = `ℹ️ לא נמצאה שיחה עבור ${formatInternationalPhoneE164(phone) ?? phone}.`;
        } else {
          requiresConfirm = true;
          pendingConfirmations.set(senderNorm, {
            command: '!סגירה',
            targetPhone: phone,
            targetConvId: conv.id,
            description: `העברת השיחה עם ${formatInternationalPhoneE164(phone) ?? phone} למצב נציג/סגירה לבוט`,
            initiatedByPhone: senderNorm,
            expiresAtMs: Date.now() + CONFIRM_TTL_MS,
          });
          replyText = `⚠️ פעולה רגישה: להעביר את השיחה עם ${formatInternationalPhoneE164(phone) ?? phone} למצב נציג (סגירה למענה בוט)?\nלאישור שלח: !אישור\nלביטול שלח: !ביטול\n(תוקף: 2 דקות)`;
        }
      }
    } else if (cmd === '!חזרהלבוט') {
      const phone = getValidatedPhoneArg(args);
      if (!phone) {
        ok = false;
        replyText = '⚠️ שימוש תקין: !חזרהלבוט 05XXXXXXXX';
      } else {
        const conv = findConversationByPhone(phone);
        if (!conv) {
          ok = false;
          replyText = `ℹ️ לא נמצאה שיחה עבור ${formatInternationalPhoneE164(phone) ?? phone}.`;
        } else {
          requiresConfirm = true;
          pendingConfirmations.set(senderNorm, {
            command: '!חזרהלבוט',
            targetPhone: phone,
            targetConvId: conv.id,
            description: `החזרת השיחה עם ${formatInternationalPhoneE164(phone) ?? phone} לבוט`,
            initiatedByPhone: senderNorm,
            expiresAtMs: Date.now() + CONFIRM_TTL_MS,
          });
          replyText = `⚠️ פעולה רגישה: להחזיר את השיחה עם ${formatInternationalPhoneE164(phone) ?? phone} לטיפול אוטומטי של הבוט?\nלאישור שלח: !אישור\nלביטול שלח: !ביטול\n(תוקף: 2 דקות)`;
        }
      }
    } else if (cmd === '!גיבוי') {
      const backups = listBackups();
      const dbHealth = getDatabaseHealthInfo();
      let latestIntegrity = 'לא נבדק';
      if (backups.length > 0) {
        try {
          const check = verifyBackupIntegrity(backups[0].fileName);
          latestIntegrity = check.ok ? 'תקין ✅' : 'נכשל ❌';
        } catch {
          latestIntegrity = 'שגיאה בבדיקה';
        }
      }
      replyText = [
        '💾 מצב גיבויים (קריאה בלבד)',
        `• מסד נתונים חי: ${dbHealth.ok ? 'תקין ✅' : 'שגיאה ❌'} (${Math.round(dbHealth.sizeBytes / 1024)} KB)`,
        `• כמות גיבויים: ${backups.length}`,
        backups.length > 0
          ? `• גיבוי אחרון: ${backups[0].fileName} (${Math.round(backups[0].sizeBytes / 1024)} KB)\n• תאריך: ${backups[0].createdAt.slice(0, 16).replace('T', ' ')}\n• תקינות: ${latestIntegrity}`
          : '• עדיין לא נוצרו קבצי גיבוי.',
      ].join('\n');
    } else if (cmd === '!הקפאות') {
      replyText = formatFreezeListForManager('freeze');
    } else if (cmd === '!החזרות') {
      replyText = formatFreezeListForManager('unfreeze');
    } else if (cmd === '!הקפאה' || cmd === '!החזרה') {
      const preferredAction = cmd === '!החזרה' ? 'unfreeze' : 'freeze';
      const cleanedArgs = args.replace(/^פרטים\s+/i, '').trim();
      const code = normalizeFreezeCode(cleanedArgs, preferredAction);
      if (!code) {
        ok = false;
        replyText =
          cmd === '!החזרה'
            ? '⚠️ שימוש תקין: !החזרה פרטים UNFREEZE-0001'
            : '⚠️ שימוש תקין: !הקפאה פרטים FREEZE-0001';
      } else {
        const details = formatFreezeDetailsForManager(code);
        if (!details) {
          ok = false;
          replyText = `ℹ️ לא נמצאה בקשה עם הקוד ${code}.`;
        } else {
          replyText = details;
        }
      }
    } else if (cmd === '!אשר' || cmd === '!דחה') {
      const match = args.match(/^(הקפאה|החזרה)\s+(\S+)(?:\s+(.+))?$/i);
      if (!match) {
        ok = false;
        replyText =
          cmd === '!אשר'
            ? '⚠️ שימוש תקין: !אשר הקפאה FREEZE-0001 | !אשר החזרה UNFREEZE-0001'
            : '⚠️ שימוש תקין: !דחה הקפאה FREEZE-0001 [סיבה] | !דחה החזרה UNFREEZE-0001 [סיבה]';
      } else {
        const kindHe = match[1]!;
        const preferredAction = kindHe === 'החזרה' ? 'unfreeze' : 'freeze';
        const code = normalizeFreezeCode(match[2]!, preferredAction);
        const note = match[3]?.trim() || null;
        const req = code ? getFreezeRequestByCode(code, preferredAction) : null;
        if (!code || !req) {
          ok = false;
          replyText = `ℹ️ לא נמצאה בקשת ${kindHe} עם הקוד ${match[2]}.`;
        } else if (req.status !== 'pending_approval') {
          ok = false;
          replyText = `⚠️ הבקשה ${req.requestCode} אינה ממתינה לאישור (סטטוס נוכחי: ${formatFreezeStatusHebrew(req.status, req.actionType)}).`;
        } else if (req.expiresAt && Date.parse(req.expiresAt) < Date.now()) {
          ok = false;
          replyText = `⏱️ פג תוקף הבקשה ${req.requestCode}. יש לבקש מהלקוח לפתוח בקשה חדשה.`;
        } else {
          requiresConfirm = true;
          const isApprove = cmd === '!אשר';
          const isUnfreeze = req.actionType === 'unfreeze';
          const caps = getArboxApiCapabilities();
          const hasValidReason = isValidHoldReasonId(req.holdReasonId);
          const canAuto = isUnfreeze
            ? caps.membershipUnfreezeExecution
            : caps.membershipFreezeExecution && hasValidReason;
          pendingConfirmations.set(senderNorm, {
            command: isApprove ? '!אשר_הקפאה' : '!דחה_הקפאה',
            freezeRequestCode: req.requestCode,
            decisionNote: note,
            description: `${isApprove ? 'אישור' : 'דחיית'} בקשת ${isUnfreeze ? 'החזרת מנוי' : 'הקפאה'} ${req.requestCode} (${req.customerName || req.customerPhone})`,
            initiatedByPhone: senderNorm,
            expiresAtMs: Date.now() + CONFIRM_TTL_MS,
          });
          const modeNote = canAuto
            ? 'לאחר !אישור המערכת תבצע ותאמת את הפעולה ישירות מול Arbox.'
            : !isUnfreeze && !hasValidReason
              ? 'שימו לב: חסר hold_reason_id מאומת — לאחר !אישור הבקשה תסומן להשלמה ידנית ב-Arbox (ולא תישלח הקפאה אוטומטית).'
              : 'שימו לב: נתיב ה-API אינו מוגדר עדיין, ולכן הבקשה תסומן כממתינה לביצוע ידני.';
          replyText = isApprove
            ? `⚠️ אישור מנהל נדרש: לאשר את בקשת ${isUnfreeze ? 'ההחזרה מהקפאה' : 'ההקפאה'} ${req.requestCode} עבור ${req.customerName || req.customerPhone}${!isUnfreeze ? ` (${req.startDate ?? '?'} → ${req.endDate ?? '?'})` : ''}?\n${modeNote}\nלאישור שלח: !אישור\nלביטול שלח: !ביטול\n(תוקף: 2 דקות)`
            : `⚠️ אישור מנהל נדרש: לדחות את בקשת ${isUnfreeze ? 'ההחזרה מהקפאה' : 'ההקפאה'} ${req.requestCode} עבור ${req.customerName || req.customerPhone}?${note ? `\nסיבה: ${note}` : ''}\nלאישור שלח: !אישור\nלביטול שלח: !ביטול\n(תוקף: 2 דקות)`;
        }
      }
    } else if (cmd === '!התראות') {
      const counts = countManagerAlertQueueByStatus();
      const recent = listManagerAlertQueue({ limit: 5 });
      replyText = [
        '🔔 תור התראות מנהל',
        `• ממתינות: ${counts.pending} | נשלחו: ${counts.sent} | נכשלו: ${counts.failed} | פג תוקף: ${counts.expired}`,
        `• לא סומנו כטופלו: ${counts.unacknowledged}`,
        ...recent.map((a) => `• [${a.status}] ${a.title.slice(0, 60)}`),
      ].join('\n');
    } else {
      // Unknown !command from authorized manager — helpful safe hint
      ok = false;
      replyText = `ℹ️ פקודה לא מוכרת: ${cmd.slice(0, 40)}. שלח !פקודות כדי לראות את כל הפקודות הזמינות.`;
    }
  } catch (err) {
    ok = false;
    replyText = `❌ שגיאה בהרצת הפקודה ${cmd}: ${sanitizeSecretText(err instanceof Error ? err.message : String(err)).slice(0, 180)}`;
  }

  const sanitizedReply = sanitizeSecretText(replyText);
  const chunks = splitWhatsAppMessageChunks(sanitizedReply);

  logAdminCommand({
    senderPhone: senderE164,
    command: cmd,
    rawArgs: args,
    requiresConfirm,
    confirmed,
    ok,
    resultSummary: sanitizedReply.replace(/\s+/g, ' ').slice(0, 260),
  });

  // Also ensure audit history shows up concisely in admin logs API without any secrets
  void listAdminCommandLogs;

  for (const chunk of chunks) {
    try {
      await deps.sendReply(senderE164, chunk);
    } catch {
      // Non-fatal: still audited above
    }
  }

  // Keep conversation lookup reference clean
  void getConversationById;

  return {
    handled: true,
    command: cmd,
    ok,
    replyChunks: chunks,
  };
}
