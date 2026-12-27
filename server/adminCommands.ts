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
  getSystemAlertRecipients,
} from './alertService.ts';
import {
  computeSystemHealthScore,
  detectKnowledgeGaps,
  detectProactiveIssuesAndFailures,
} from './intelligenceLabDb.ts';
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

export type AdminCommandCategory =
  | 'עזרה ומדריך'
  | 'מערכת ובריאות'
  | 'דוחות וסטטיסטיקות'
  | 'לקוחות, שיחות ולידים'
  | 'בינה מלאכותית ואיכות'
  | 'שליטה בבוט ובשיחות'
  | 'התראות ושני מנהלים'
  | 'מידע רשמי'
  | 'הקפאות והחזרות';

export interface AdminCommandDefinition {
  id: string;
  name: string;
  aliases: string[];
  category: AdminCommandCategory;
  description: string;
  syntax: string;
  example: string;
  readOnly: boolean;
  requiresConfirm: boolean;
  hasParams: boolean;
  supportsBareHebrew: boolean;
  errorHint?: string;
}

export const ADMIN_COMMAND_REGISTRY: AdminCommandDefinition[] = [
  {
    id: 'help_menu',
    name: '!פקודות',
    aliases: ['!פקדות', '!עזרה', 'פקודות', 'פקודות עזרה'],
    category: 'עזרה ומדריך',
    description: 'מציג את קטלוג פקודות המנהל המלא לפי קטגוריות.',
    syntax: '!פקודות | פקודות | פקודות עזרה',
    example: 'פקודות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'help_search',
    name: 'פקודות חיפוש',
    aliases: ['!פקודות חיפוש'],
    category: 'עזרה ומדריך',
    description: 'מחפש פקודות ניהול לפי מילה חופשית או נושא.',
    syntax: 'פקודות חיפוש [מילה]',
    example: 'פקודות חיפוש התראות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: true,
    supportsBareHebrew: true,
    errorHint: '⚠️ שימוש תקין: פקודות חיפוש [מילה]. לדוגמה: פקודות חיפוש סטטוס',
  },
  {
    id: 'help_category',
    name: 'פקודות קטגוריה',
    aliases: ['!פקודות קטגוריה'],
    category: 'עזרה ומדריך',
    description: 'מציג פקודות בקטגוריה מסוימת (מערכת, דוחות, שיחות, AI, התראות, הקפאות).',
    syntax: 'פקודות קטגוריה [שם]',
    example: 'פקודות קטגוריה התראות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: true,
    supportsBareHebrew: true,
    errorHint: '⚠️ שימוש תקין: פקודות קטגוריה [שם]. לדוגמה: פקודות קטגוריה מערכת',
  },
  {
    id: 'help_command',
    name: 'פקודה',
    aliases: ['!פקודה'],
    category: 'עזרה ומדריך',
    description: 'מציג הסבר מפורט, תחביר, דוגמה והרשאות עבור פקודה מסוימת.',
    syntax: 'פקודה [שם]',
    example: 'פקודה !השהה',
    readOnly: true,
    requiresConfirm: false,
    hasParams: true,
    supportsBareHebrew: true,
    errorHint: '⚠️ שימוש תקין: פקודה [שם]. לדוגמה: פקודה סטטוס',
  },
  {
    id: 'status_main',
    name: '!סטטוס',
    aliases: ['!סטוטס', '!סטטס', 'סטטוס בוט'],
    category: 'מערכת ובריאות',
    description: 'מצב כללי של הבוט, WhatsApp, Gemini, תקלות והתראות ממתינות.',
    syntax: '!סטטוס | סטטוס בוט',
    example: 'סטטוס בוט',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'status_whatsapp',
    name: '!חיבור',
    aliases: ['!חיבר', 'סטטוס וואטסאפ'],
    category: 'מערכת ובריאות',
    description: 'פרטי חיבור WhatsApp, מצב סשן ושגיאה אחרונה מסוננת.',
    syntax: '!חיבור | סטטוס וואטסאפ',
    example: 'סטטוס וואטסאפ',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'status_arbox',
    name: '!ארבוקס',
    aliases: ['!ארבקס', '!ארבקוס', '!arbox'],
    category: 'מערכת ובריאות',
    description: 'סטטוס סנכרון, אימונים, עדכניות נתונים ויכולות הקפאה מול Arbox.',
    syntax: '!ארבוקס',
    example: '!ארבוקס',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'system_health',
    name: '!בריאות',
    aliases: ['!בריות', 'בריאות מערכת'],
    category: 'מערכת ובריאות',
    description: 'בריאות שרת, SQLite, זיכרון, זמן פעילות, ציון בריאות 0-100 ותור התראות.',
    syntax: '!בריאות | בריאות מערכת',
    example: 'בריאות מערכת',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'system_faults',
    name: '!תקלות',
    aliases: ['!תקלה', 'מה נכשל לאחרונה'],
    category: 'מערכת ובריאות',
    description: 'תקלות פעילות ושגיאות אחרונות מסוננות מסודות.',
    syntax: '!תקלות | מה נכשל לאחרונה',
    example: 'מה נכשל לאחרונה',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'system_anomalies',
    name: 'הצג חריגות',
    aliases: ['!חריגות', 'מה דורש טיפול'],
    category: 'מערכת ובריאות',
    description: 'מציג חריגות פרואקטיביות, פריטים ממתינים והתראות הדורשים תשומת לב מנהל.',
    syntax: 'מה דורש טיפול | הצג חריגות',
    example: 'מה דורש טיפול',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'system_logs',
    name: '!לוגים',
    aliases: ['!לוג'],
    category: 'מערכת ובריאות',
    description: '10 לוגי פעילות אחרונים מסוננים ממפתחות וסודות.',
    syntax: '!לוגים',
    example: '!לוגים',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'system_backup',
    name: '!גיבוי',
    aliases: ['!בקאפ', '!גיבויים'],
    category: 'מערכת ובריאות',
    description: 'מצב קבצי גיבוי ותקינות DB (קריאה בלבד).',
    syntax: '!גיבוי',
    example: '!גיבוי',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'report_today',
    name: '!היום',
    aliases: ['מה קרה היום'],
    category: 'דוחות וסטטיסטיקות',
    description: 'סיכום פעילות להיום לפי שעון ישראל (לקוחות, הודעות, בקשות נציג ושגיאות).',
    syntax: '!היום | מה קרה היום',
    example: 'מה קרה היום',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'report_daily',
    name: '!דוח',
    aliases: ['!דוחיומי', '!דו״ח', "!דו'ח", 'דוח יומי'],
    category: 'דוחות וסטטיסטיקות',
    description: 'דוח פעילות יומי מלא עם לקוחות חדשים ונושאים מובילים.',
    syntax: '!דוח | דוח יומי',
    example: 'דוח יומי',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'queues_status',
    name: '!תורים',
    aliases: ['!תור'],
    category: 'דוחות וסטטיסטיקות',
    description: 'עומס שיחות, הודעות ותורי התראות מנהל.',
    syntax: '!תורים',
    example: '!תורים',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'customers_summary',
    name: '!לקוחות',
    aliases: ['!לקוח'],
    category: 'לקוחות, שיחות ולידים',
    description: 'סיכום מספרי של אנשי קשר, לקוחות CRM, לידים, שיחות והודעות.',
    syntax: '!לקוחות',
    example: '!לקוחות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'customers_new',
    name: '!חדשים',
    aliases: ['!חדש'],
    category: 'לקוחות, שיחות ולידים',
    description: '8 אנשי הקשר החדשים האחרונים במערכת.',
    syntax: '!חדשים',
    example: '!חדשים',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'conversations_recent',
    name: '!שיחות',
    aliases: ['!שיח'],
    category: 'לקוחות, שיחות ולידים',
    description: 'השיחות הפעילות האחרונות ומצב בוט/נציג לכל שיחה.',
    syntax: '!שיחות',
    example: '!שיחות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'conversations_waiting',
    name: 'שיחות ממתינות',
    aliases: ['!ממתינות'],
    category: 'לקוחות, שיחות ולידים',
    description: 'מציג שיחות שהודעתן האחרונה מלקוח טרם נענתה או ממתינות לנציג.',
    syntax: 'שיחות ממתינות',
    example: 'שיחות ממתינות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'conversation_summary',
    name: '!סיכום',
    aliases: ['סיכום שיחות'],
    category: 'לקוחות, שיחות ולידים',
    description: 'מציג סיכום מובנה של השיחה הפעילה האחרונה.',
    syntax: '!סיכום | סיכום שיחות',
    example: 'סיכום שיחות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'leads_recent',
    name: '!לידים',
    aliases: ['!ליד', 'לידים חדשים'],
    category: 'לקוחות, שיחות ולידים',
    description: 'מציג את 8 הלידים האחרונים במערכת וסטטוס כל ליד.',
    syntax: '!לידים | לידים חדשים',
    example: 'לידים חדשים',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'tasks_summary',
    name: '!משימות',
    aliases: ['!משימה'],
    category: 'לקוחות, שיחות ולידים',
    description: 'סיכום משימות פתוחות, בטיפול ובאיחור.',
    syntax: '!משימות',
    example: '!משימות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'search_phone',
    name: '!חיפוש',
    aliases: ['!חיפוס'],
    category: 'לקוחות, שיחות ולידים',
    description: 'חיפוש לקוח ושיחה לפי מספר טלפון.',
    syntax: '!חיפוש 05XXXXXXXX',
    example: '!חיפוש 0501234567',
    readOnly: true,
    requiresConfirm: false,
    hasParams: true,
    supportsBareHebrew: false,
    errorHint: '⚠️ שימוש תקין: !חיפוש 05XXXXXXXX',
  },
  {
    id: 'view_conversation',
    name: '!שיחה',
    aliases: [],
    category: 'לקוחות, שיחות ולידים',
    description: 'צפייה ב-8 ההודעות האחרונות של שיחה לפי מספר טלפון.',
    syntax: '!שיחה 05XXXXXXXX',
    example: '!שיחה 0501234567',
    readOnly: true,
    requiresConfirm: false,
    hasParams: true,
    supportsBareHebrew: false,
    errorHint: '⚠️ שימוש תקין: !שיחה 05XXXXXXXX',
  },
  {
    id: 'ai_status',
    name: '!גמיני',
    aliases: ['!גמינ', 'סטטוס AI', 'סטטוס ai'],
    category: 'בינה מלאכותית ואיכות',
    description: 'סטטוס Gemini AI, שיהוי, Timeouts ו-Fallbacks.',
    syntax: '!גמיני | סטטוס AI',
    example: 'סטטוס AI',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'ai_ping',
    name: '!בדיקתAI',
    aliases: ['!בדיקתai', '!בדיקהai'],
    category: 'בינה מלאכותית ואיכות',
    description: 'מבצע בדיקת זמינות חיה של Gemini AI.',
    syntax: '!בדיקתAI',
    example: '!בדיקתAI',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'quality_score',
    name: 'ציון איכות',
    aliases: ['!איכות'],
    category: 'בינה מלאכותית ואיכות',
    description: 'מציג את ציון בריאות ואיכות המערכת (0-100) והמרכיבים המרכזיים.',
    syntax: 'ציון איכות',
    example: 'ציון איכות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'knowledge_gaps',
    name: 'פערי ידע',
    aliases: ['!פערים'],
    category: 'בינה מלאכותית ואיכות',
    description: 'מזהה שאלות חוזרות או פערים שדורשים הרחבת מאגר הידע (קריאה בלבד).',
    syntax: 'פערי ידע',
    example: 'פערי ידע',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'alerts_queue',
    name: '!התראות',
    aliases: ['!התראה'],
    category: 'התראות ושני מנהלים',
    description: 'מצב תור התראות המנהל ו-5 ההתראות האחרונות.',
    syntax: '!התראות',
    example: '!התראות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'alerts_failed',
    name: 'התראות שנכשלו',
    aliases: ['!התראותנכשלו'],
    category: 'התראות ושני מנהלים',
    description: 'מציג התראות מנהל שנכשלו סופית או פג תוקפן (ללא חשיפת מספרי מנהלים).',
    syntax: 'התראות שנכשלו',
    example: 'התראות שנכשלו',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'alerts_pending',
    name: 'התראות ממתינות',
    aliases: ['!התראותממתינות'],
    category: 'התראות ושני מנהלים',
    description: 'מציג התראות מנהל הממתינות לשליחה או לניסיון חוזר.',
    syntax: 'התראות ממתינות',
    example: 'התראות ממתינות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'alerts_two_managers_check',
    name: 'בדיקת שני מנהלים',
    aliases: ['!בדיקתמנהלים'],
    category: 'התראות ושני מנהלים',
    description: 'בדיקת מוכנות תפעולית לשליחה לשני המנהלים (קריאה בלבד, ללא שליחת הודעה).',
    syntax: 'בדיקת שני מנהלים',
    example: 'בדיקת שני מנהלים',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: true,
  },
  {
    id: 'bot_mode',
    name: '!מצבבוט',
    aliases: ['!מצב'],
    category: 'שליטה בבוט ובשיחות',
    description: 'מציג אם המענה האוטומטי פעיל או מושהה וכמה שיחות במצב נציג.',
    syntax: '!מצבבוט',
    example: '!מצבבוט',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'bot_enable',
    name: '!הפעל',
    aliases: ['!הפעלה'],
    category: 'שליטה בבוט ובשיחות',
    description: 'מפעיל מחדש את המענה האוטומטי הגלובלי של הבוט.',
    syntax: '!הפעל',
    example: '!הפעל',
    readOnly: false,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'bot_pause',
    name: '!השהה',
    aliases: ['!השה'],
    category: 'שליטה בבוט ובשיחות',
    description: 'משהה את המענה האוטומטי של הבוט (דורש !אישור).',
    syntax: '!השהה',
    example: '!השהה',
    readOnly: false,
    requiresConfirm: true,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'agents_info',
    name: '!נציגים',
    aliases: ['!נציג'],
    category: 'שליטה בבוט ובשיחות',
    description: 'מציג שיחות במצב נציג אנושי ומצב מנהלים מורשים.',
    syntax: '!נציגים',
    example: '!נציגים',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'conv_takeover',
    name: '!סגירה',
    aliases: ['!סגרה'],
    category: 'שליטה בבוט ובשיחות',
    description: 'מעביר שיחה למצב נציג אנושי (סגירה למענה בוט, דורש !אישור).',
    syntax: '!סגירה 05XXXXXXXX',
    example: '!סגירה 0501234567',
    readOnly: false,
    requiresConfirm: true,
    hasParams: true,
    supportsBareHebrew: false,
    errorHint: '⚠️ שימוש תקין: !סגירה 05XXXXXXXX',
  },
  {
    id: 'conv_return_bot',
    name: '!חזרהלבוט',
    aliases: ['!חזרה'],
    category: 'שליטה בבוט ובשיחות',
    description: 'מחזיר שיחה לטיפול הבוט האוטומטי (דורש !אישור).',
    syntax: '!חזרהלבוט 05XXXXXXXX',
    example: '!חזרהלבוט 0501234567',
    readOnly: false,
    requiresConfirm: true,
    hasParams: true,
    supportsBareHebrew: false,
    errorHint: '⚠️ שימוש תקין: !חזרהלבוט 05XXXXXXXX',
  },
  {
    id: 'confirm_cancel',
    name: '!אישור / !ביטול',
    aliases: ['!אישור', '!ביטול'],
    category: 'שליטה בבוט ובשיחות',
    description: 'מאשר או מבטל פעולה רגישה ממתינה שהותחלה על ידי אותו מנהל (תוקף 2 דק׳).',
    syntax: '!אישור | !ביטול',
    example: '!אישור',
    readOnly: false,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'studio_knowledge',
    name: '!ידע',
    aliases: [],
    category: 'מידע רשמי',
    description: 'תקציר המידע הרשמי של No Limits Studio.',
    syntax: '!ידע',
    example: '!ידע',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'studio_prices',
    name: '!מחירים',
    aliases: ['!מחיר'],
    category: 'מידע רשמי',
    description: 'מחירון No Limits הרשמי.',
    syntax: '!מחירים',
    example: '!מחירים',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'studio_location',
    name: '!מיקום',
    aliases: ['!מיקם', '!כתובת'],
    category: 'מידע רשמי',
    description: 'כתובת הסטודיו וקישור ניווט Google Maps.',
    syntax: '!מיקום',
    example: '!מיקום',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'studio_schedule',
    name: '!שעות',
    aliases: ['!שעה'],
    category: 'מידע רשמי',
    description: 'לוח האימונים השבועי הרשמי.',
    syntax: '!שעות',
    example: '!שעות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'freeze_list',
    name: '!הקפאות',
    aliases: ['!החזרות'],
    category: 'הקפאות והחזרות',
    description: 'רשימת בקשות הקפאה או החזרה מהקפאה.',
    syntax: '!הקפאות | !החזרות',
    example: '!הקפאות',
    readOnly: true,
    requiresConfirm: false,
    hasParams: false,
    supportsBareHebrew: false,
  },
  {
    id: 'freeze_details',
    name: '!הקפאה / !החזרה',
    aliases: ['!הקפאה', '!החזרה'],
    category: 'הקפאות והחזרות',
    description: 'צפייה בפרטי בקשת הקפאה או החזרה לפי קוד.',
    syntax: '!הקפאה פרטים FREEZE-XXXX',
    example: '!הקפאה פרטים FREEZE-0001',
    readOnly: true,
    requiresConfirm: false,
    hasParams: true,
    supportsBareHebrew: false,
    errorHint: '⚠️ שימוש תקין: !הקפאה פרטים FREEZE-0001 | !החזרה פרטים UNFREEZE-0001',
  },
  {
    id: 'freeze_decision',
    name: '!אשר / !דחה',
    aliases: ['!אשר', '!דחה'],
    category: 'הקפאות והחזרות',
    description: 'אישור או דחיית בקשת הקפאה/החזרה (דורש !אישור).',
    syntax: '!אשר הקפאה FREEZE-XXXX | !דחה הקפאה FREEZE-XXXX [סיבה]',
    example: '!אשר הקפאה FREEZE-0001',
    readOnly: false,
    requiresConfirm: true,
    hasParams: true,
    supportsBareHebrew: false,
    errorHint: '⚠️ שימוש תקין: !אשר הקפאה FREEZE-0001 | !דחה הקפאה FREEZE-0001 [סיבה]',
  },
];

export function getAdminCommandCatalogData(): {
  total: number;
  readOnlyCount: number;
  requiresConfirmCount: number;
  categories: AdminCommandCategory[];
  commands: AdminCommandDefinition[];
} {
  const categories = Array.from(new Set(ADMIN_COMMAND_REGISTRY.map((c) => c.category)));
  return {
    total: ADMIN_COMMAND_REGISTRY.length,
    readOnlyCount: ADMIN_COMMAND_REGISTRY.filter((c) => c.readOnly).length,
    requiresConfirmCount: ADMIN_COMMAND_REGISTRY.filter((c) => c.requiresConfirm).length,
    categories,
    commands: ADMIN_COMMAND_REGISTRY,
  };
}

function formatCommandsCatalog(): string {
  const byCategory = new Map<AdminCommandCategory, AdminCommandDefinition[]>();
  for (const def of ADMIN_COMMAND_REGISTRY) {
    const arr = byCategory.get(def.category) ?? [];
    arr.push(def);
    byCategory.set(def.category, arr);
  }
  const lines: string[] = [
    `📋 מרכז פקודות ניהול — No Limits Bot (${ADMIN_COMMAND_REGISTRY.length} פקודות)`,
    'זמינות למנהלים מורשים בלבד. ניתן לשלוח עם ! או בעברית חופשית לפקודות קריאה.',
    '',
  ];
  for (const [cat, defs] of byCategory) {
    lines.push(`▸ ${cat}:`);
    for (const d of defs) {
      const flag = d.requiresConfirm ? ' [דורש !אישור]' : '';
      lines.push(`• ${d.name} — ${d.description}${flag}`);
    }
    lines.push('');
  }
  lines.push('💡 חיפוש ופירוט: "פקודות חיפוש [מילה]" | "פקודות קטגוריה [שם]" | "פקודה [שם]"');
  return lines.join('\n');
}

function formatCommandDetail(def: AdminCommandDefinition): string {
  return [
    `📌 פירוט פקודה: ${def.name}`,
    `• קטגוריה: ${def.category}`,
    `• תיאור: ${def.description}`,
    `• תחביר: ${def.syntax}`,
    `• דוגמה: ${def.example}`,
    def.aliases.length > 0 ? `• כינויים: ${def.aliases.join(' | ')}` : '',
    `• סוג: ${def.readOnly ? 'קריאה בלבד (בטוחה)' : 'פעולת שליטה'}`,
    `• דורש אישור (!אישור): ${def.requiresConfirm ? 'כן ⚠️' : 'לא'}`,
    def.supportsBareHebrew ? '• עובד גם ללא הסימן ! (למנהלים מורשים בלבד)' : '• דורש קידומת !',
  ]
    .filter(Boolean)
    .join('\n');
}

export function clearPendingConfirmationsForTest(): void {
  pendingConfirmations.clear();
  recentCommandTimestamps.clear();
}

export function resolveAdminCommandAlias(rawCmd: string): string {
  const lowered = rawCmd.trim().toLowerCase();
  return COMMAND_ALIASES[lowered] ?? COMMAND_ALIASES[rawCmd.trim()] ?? rawCmd.trim();
}

const BARE_EXACT_COMMAND_MAP: Record<string, { command: string; args?: string }> = {
  'פקודות': { command: '!פקודות' },
  'פקודות עזרה': { command: '!פקודות' },
  'סטטוס בוט': { command: '!סטטוס' },
  'סטטוס וואטסאפ': { command: '!חיבור' },
  'סטטוס ai': { command: '!גמיני' },
  'בריאות מערכת': { command: '!בריאות' },
  'שיחות ממתינות': { command: '!ממתינות' },
  'סיכום שיחות': { command: '!סיכום' },
  'לידים חדשים': { command: '!לידים' },
  'ציון איכות': { command: '!איכות' },
  'פערי ידע': { command: '!פערים' },
  'התראות שנכשלו': { command: '!התראותנכשלו' },
  'התראות ממתינות': { command: '!התראותממתינות' },
  'בדיקת שני מנהלים': { command: '!בדיקתמנהלים' },
  'דוח יומי': { command: '!דוח' },
  'מה דורש טיפול': { command: '!חריגות' },
  'מה קרה היום': { command: '!היום' },
  'מה נכשל לאחרונה': { command: '!תקלות' },
  'הצג חריגות': { command: '!חריגות' },
};

export function parseAdminCommandText(rawText: string): {
  isCommand: boolean;
  command: string;
  args: string;
  isBareHebrew?: boolean;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { isCommand: false, command: '', args: '' };
  }
  const cleanNormalized = trimmed.replace(/\s+/g, ' ');
  const lower = cleanNormalized.toLowerCase();

  // Bare Hebrew command guide prefix queries (strictly checked against isAuthorizedManagerPhone in tryHandleAdminCommand)
  if (/^!?(?:פקודות)\s+חיפוש(?:\s+(.*))?$/.test(cleanNormalized)) {
    const match = cleanNormalized.match(/^!?(?:פקודות)\s+חיפוש(?:\s+(.*))?$/);
    return {
      isCommand: true,
      command: '!פקודות_חיפוש',
      args: (match?.[1] ?? '').trim(),
      isBareHebrew: !cleanNormalized.startsWith('!'),
    };
  }
  if (/^!?(?:פקודות)\s+קטגוריה(?:\s+(.*))?$/.test(cleanNormalized)) {
    const match = cleanNormalized.match(/^!?(?:פקודות)\s+קטגוריה(?:\s+(.*))?$/);
    return {
      isCommand: true,
      command: '!פקודות_קטגוריה',
      args: (match?.[1] ?? '').trim(),
      isBareHebrew: !cleanNormalized.startsWith('!'),
    };
  }
  if (/^!?פקודה(?:\s+(.*))?$/.test(cleanNormalized)) {
    const match = cleanNormalized.match(/^!?פקודה(?:\s+(.*))?$/);
    return {
      isCommand: true,
      command: '!פקודה_פירוט',
      args: (match?.[1] ?? '').trim(),
      isBareHebrew: !cleanNormalized.startsWith('!'),
    };
  }

  const bareExact = BARE_EXACT_COMMAND_MAP[lower];
  if (bareExact) {
    return {
      isCommand: true,
      command: bareExact.command,
      args: bareExact.args ?? '',
      isBareHebrew: true,
    };
  }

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
    } else if (cmd === '!פקודות_חיפוש') {
      const q = args.trim().toLowerCase();
      if (!q) {
        ok = false;
        replyText = '⚠️ שימוש תקין: פקודות חיפוש [מילה]. לדוגמה: פקודות חיפוש התראות';
      } else {
        const matches = ADMIN_COMMAND_REGISTRY.filter(
          (d) =>
            d.name.toLowerCase().includes(q) ||
            d.description.toLowerCase().includes(q) ||
            d.category.toLowerCase().includes(q) ||
            d.aliases.some((a) => a.toLowerCase().includes(q))
        );
        if (matches.length === 0) {
          replyText = `ℹ️ לא נמצאו פקודות התואמות לחיפוש "${args.trim()}". שלח "פקודות" לרשימה המלאה.`;
        } else {
          replyText = [
            `🔎 תוצאות חיפוש פקודות עבור "${args.trim()}" (${matches.length}):`,
            ...matches.slice(0, 12).map((d) => `• ${d.name} (${d.category}) — ${d.description}`),
          ].join('\n');
        }
      }
    } else if (cmd === '!פקודות_קטגוריה') {
      const q = args.trim().toLowerCase();
      if (!q) {
        ok = false;
        replyText = '⚠️ שימוש תקין: פקודות קטגוריה [שם]. לדוגמה: פקודות קטגוריה התראות';
      } else {
        const matches = ADMIN_COMMAND_REGISTRY.filter((d) => d.category.toLowerCase().includes(q));
        if (matches.length === 0) {
          const cats = Array.from(new Set(ADMIN_COMMAND_REGISTRY.map((d) => d.category))).join(' | ');
          replyText = `ℹ️ לא נמצאה קטגוריה "${args.trim()}".\nקטגוריות זמינות: ${cats}`;
        } else {
          replyText = [
            `📂 פקודות בקטגוריה (${matches[0].category}):`,
            ...matches.map((d) => `• ${d.name} — ${d.description}${d.requiresConfirm ? ' [דורש !אישור]' : ''}`),
          ].join('\n');
        }
      }
    } else if (cmd === '!פקודה_פירוט') {
      const q = args.trim().toLowerCase();
      if (!q) {
        ok = false;
        replyText = '⚠️ שימוש תקין: פקודה [שם]. לדוגמה: פקודה סטטוס';
      } else {
        const exact =
          ADMIN_COMMAND_REGISTRY.find(
            (d) =>
              d.name.toLowerCase() === q ||
              d.name.replace(/^!/, '').toLowerCase() === q ||
              d.aliases.some((a) => a.toLowerCase() === q || a.replace(/^!/, '').toLowerCase() === q)
          ) ??
          ADMIN_COMMAND_REGISTRY.find(
            (d) =>
              d.name.toLowerCase().includes(q) ||
              d.aliases.some((a) => a.toLowerCase().includes(q)) ||
              d.description.toLowerCase().includes(q)
          );
        if (!exact) {
          ok = false;
          replyText = `ℹ️ לא נמצאה פקודה בשם "${args.trim()}". שלח "פקודות חיפוש ${args.trim()}" לחיפוש רחב.`;
        } else {
          replyText = formatCommandDetail(exact);
        }
      }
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
    } else if (cmd === '!התראותנכשלו') {
      const failed = listManagerAlertQueue({ status: 'failed', limit: 8 });
      const expired = listManagerAlertQueue({ status: 'expired', limit: 4 });
      if (failed.length === 0 && expired.length === 0) {
        replyText = '✅ אין התראות שנכשלו סופית או שפג תוקפן.';
      } else {
        const recipients = getSystemAlertRecipients();
        const maskTarget = (p: string) => {
          const idx = recipients.indexOf(formatInternationalPhoneE164(p) ?? p);
          return idx >= 0 ? `מנהל מורשה #${idx + 1}` : 'מנהל מורשה';
        };
        replyText = [
          `🚨 התראות שנכשלו (${failed.length}) / פג תוקף (${expired.length}):`,
          ...failed.map(
            (a) =>
              `• [נכשלה] #${a.id} ${a.title.slice(0, 45)} → ${maskTarget(a.targetPhone)} (${a.attempts}/${a.maxAttempts})`
          ),
          ...expired.map((a) => `• [פג תוקף] #${a.id} ${a.title.slice(0, 45)} → ${maskTarget(a.targetPhone)}`),
        ].join('\n');
      }
    } else if (cmd === '!התראותממתינות') {
      const pending = listManagerAlertQueue({ status: 'pending', limit: 10 });
      if (pending.length === 0) {
        replyText = '✅ אין התראות מנהל ממתינות בתור.';
      } else {
        replyText = [
          `⏳ התראות ממתינות (${pending.length}):`,
          ...pending.map((a) => `• #${a.id} [${a.severity}] ${a.title.slice(0, 55)} (ניסיון ${a.attempts}/${a.maxAttempts})`),
        ].join('\n');
      }
    } else if (cmd === '!בדיקתמנהלים') {
      const recipients = getSystemAlertRecipients();
      const wa = deps.getWaState();
      const queue = listManagerAlertQueue({ limit: 200 });
      const lines = [
        '🛡️ בדיקת מוכנות שני מנהלים (קריאה בלבד — ללא שליחה):',
        `• מספר נמעני מערכת מוגדרים: ${recipients.length}`,
        `• סטטוס WhatsApp: ${wa.status === 'connected' ? 'מחובר ✅' : wa.status}`,
      ];
      recipients.forEach((phone, idx) => {
        const forRec = queue.filter((a) => (formatInternationalPhoneE164(a.targetPhone) ?? a.targetPhone) === phone);
        const sent = forRec.filter((a) => a.status === 'sent').length;
        const failed = forRec.filter((a) => a.status === 'failed').length;
        const pending = forRec.filter((a) => a.status === 'pending').length;
        lines.push(`• מנהל מורשה #${idx + 1}: נשלחו=${sent} | ממתינות=${pending} | נכשלו=${failed}`);
      });
      replyText = lines.join('\n');
    } else if (cmd === '!ממתינות') {
      const convs = listConversations();
      const waiting = convs.filter(
        (c) => c.manualTakeover || Boolean(c.waitingForHuman) || c.lastMessageDirection === 'inbound'
      );
      if (waiting.length === 0) {
        replyText = '✅ אין שיחות ממתינות כרגע.';
      } else {
        replyText = [
          `⏳ שיחות ממתינות לטיפול (${waiting.length}):`,
          ...waiting.slice(0, 10).map((c, i) => {
            const flag = c.manualTakeover ? 'נציג' : 'הודעת לקוח אחרונה';
            return `${i + 1}. ${c.contactName || c.phone} [${flag}] — ${(c.lastMessageText || '').replace(/\s+/g, ' ').slice(0, 45)}`;
          }),
        ].join('\n');
      }
    } else if (cmd === '!איכות') {
      const health = computeSystemHealthScore();
      const healthLabel =
        health.overallScore >= 80 ? 'תקין' : health.overallScore >= 60 ? 'דורש תשומת לב' : 'קריטי';
      replyText = [
        `🏆 ציון בריאות ואיכות מערכת: ${health.overallScore}/100 (${healthLabel})`,
        health.cappedByCritical ? '⚠️ הציון הוגבל בגלל כשל קריטי פעיל.' : '',
        ...health.components.slice(0, 6).map((c) => `• ${c.label}: ${c.score}/${c.maxScore} (${c.status})`),
        health.criticalReasons.length > 0
          ? `• גורמים קריטיים: ${health.criticalReasons.slice(0, 3).join(' | ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
    } else if (cmd === '!פערים') {
      const gaps = detectKnowledgeGaps();
      if (gaps.length === 0) {
        replyText = '✅ לא זוהו פערי ידע חוזרים כרגע.';
      } else {
        replyText = [
          `🧩 פערי ידע שזוהו (${gaps.length}, קריאה בלבד):`,
          ...gaps
            .slice(0, 8)
            .map((g, i) => `${i + 1}. ${g.topic} (${g.frequency}x) — ${g.suggestedAction.slice(0, 65)}`),
        ].join('\n');
      }
    } else if (cmd === '!חריגות') {
      const diag = detectProactiveIssuesAndFailures();
      const alertCounts = countManagerAlertQueueByStatus();
      const manualCount = listConversations().filter((c) => c.manualTakeover).length;
      const lines = [
        '🧭 מה דורש טיפול כרגע:',
        `• שיחות במצב נציג אנושי: ${manualCount}`,
        `• התראות שנכשלו: ${alertCounts.failed} | ממתינות: ${alertCounts.pending}`,
        `• חריגות פרואקטיביות: ${diag.proactiveIssues.length}`,
      ];
      for (const issue of diag.proactiveIssues.slice(0, 5)) {
        const rec = issue.safeFixSuggestion || issue.suggestedCheck;
        lines.push(`  - [${issue.severity}] ${issue.component}: ${issue.signal} — ${rec.slice(0, 70)}`);
      }
      if (diag.proactiveIssues.length === 0 && alertCounts.failed === 0 && manualCount === 0) {
        lines.push('✅ הכל נראה תקין כרגע — אין חריגות דחופות.');
      }
      replyText = lines.join('\n');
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
