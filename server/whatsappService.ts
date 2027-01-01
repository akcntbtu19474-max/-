import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  extractMessageContent,
  fetchLatestBaileysVersion,
  useSqliteAuthState,
  type WASocket,
  type WAMessage,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { tryHandleAdminCommand } from './adminCommands.ts';
import {
  resolvePreTypingDelayMs,
  TypingPresenceController,
  waitUntilPreTypingDelay,
} from './typingPresence.ts';
import {
  detectScheduleImageRequest,
  loadScheduleImageAsset,
  pickScheduleImageCaption,
  SCHEDULE_IMAGE_SEND_FAILURE_NOTICE,
  shouldSkipScheduleImageForDedup,
} from './scheduleImage.ts';
import {
  dispatchToAllManagers,
  flushPendingManagerAlerts,
  formatEnhancedHandoffContext,
  getSystemAlertRecipients,
  handleContactInboundForAlerts,
  reportSystemFault,
  resolveSystemFault,
  setManagerAlertTransportProvider,
} from './alertService.ts';
import { tryHandleArboxQuery } from './arboxQuery.ts';
import {
  getLatestFreezeStatusSummaryForPhone,
  tryHandleFreezeConversationTurn,
} from './freezeService.ts';
import { setArboxPaymentTransportProvider } from './arboxPaymentService.ts';
import { arboxService } from './arboxService.ts';
import { runtimeCache } from './cache.ts';
import {
  DATA_DIR,
  WA_AUTH_DB_PATH as CONFIG_WA_AUTH_DB_PATH,
  ensureDataDirectory,
  isGeminiConfigured,
  isWhatsAppManualConnectAllowed,
} from './config.ts';
import { sendExternalAlertWebhook } from './externalAlert.ts';
import {
  detectExplicitHandoffRequest,
  detectPersonalTrainingIntent,
  markPendingActionStatus,
  recordFailedReplyFingerprint,
  resolveTurnContext,
  type ResolvedTurnContext,
  updateStateFromBotReply,
} from './conversationState.ts';
import {
  PERSONAL_TRAINING_HANDOFF_FAILURE_REPLY,
  PERSONAL_TRAINING_HANDOFF_SUCCESS_REPLY,
  replaceEmDashesPreservingUrls,
} from './studioKnowledge.ts';
import {
  createOrGetHandoffAlert,
  getActiveHandoffAlertsForConversation,
  getBotSettings,
  getConversationById,
  getConversationState,
  getDashboardMetrics,
  getHandoffAlertById,
  getLatestErrorLog,
  getPipelineHealthStats,
  getWaConnectionMeta,
  hasOutboundReplyAfter,
  hasProcessedWaMessage,
  insertMessage,
  isConversationManualTakeover,
  isPhoneBlocked,
  listPendingRetryHandoffAlerts,
  listUnfinishedInboundMessages,
  logActivity,
  markHandoffAlertAttemptStart,
  markHandoffAlertFailed,
  markHandoffAlertSent,
  markWaMessageProcessed,
  recordWaDisconnectEvent,
  saveConversationState,
  scheduleHandoffAlertRetry,
  setConversationManualTakeover,
  updateMessageProcessingStatus,
  updateWaConnectionMeta,
  upsertConversation,
} from './db.ts';
import { eventBus } from './eventBus.ts';
import { tryBuildFastReply } from './fastReply.ts';
import {
  buildSafeContextualFallback,
  enforceBotOutputPolicy,
  generateTrainerBotReply,
  getGeminiHealthState,
  sanitizeCustomerFacingReply,
  setGeminiPersistentFailureListener,
  transcribeVoiceMessage,
} from './geminiService.ts';
import { validateReplyQuality } from './customerIntelligence.ts';
import { applyUnifiedQualityGate } from './responseQualityEngine.ts';
import {
  extractPhoneFromJid,
  formatInternationalPhoneE164,
  maskPhoneForLog,
  maskPhonesInText,
  normalizePhoneNumber,
  phoneToWhatsAppJid,
} from './phone.ts';
import { getDatabaseHealthInfo, listBackups } from './backupService.ts';
import { listActivityLogs } from './db.ts';
import {
  classifyCustomerLifecycleByPhone,
  findTemplateSendLogByKey,
  getFailedOperationalCounts,
  getLastOutboundMessageAt,
  recordBotResponseMetric,
  recordTemplateSendLog,
} from './studioDb.ts';
import type {
  ConversationStateRecord,
  HandoffAlertRecord,
  HealthDimension,
  HealthDimensionStatus,
  HostingEnvironmentInfo,
  MessageProcessingStatus,
  MonitoringSnapshot,
  SystemHealthSummary,
  TemplateSendLogRecord,
  WhatsAppConnectionStatus,
  WhatsAppState,
} from '../shared/types.ts';

const WA_AUTH_DB_PATH = CONFIG_WA_AUTH_DB_PATH;
const WA_LOCK_FILE_PATH = path.join(DATA_DIR, 'wa_instance.lock');
const HANDOFF_RETRY_DELAYS_MS = [10_000, 30_000, 90_000, 240_000];
const WATCHDOG_INTERVAL_MS = 15_000;
const SILENT_DISCONNECT_THRESHOLD_MS = 90_000;
const KEEP_ALIVE_INTERVAL_MS = 20_000;
const WATCHDOG_PROBE_TIMEOUT_MS = 10_000;
const VERSION_FETCH_TIMEOUT_MS = 5_000;
const CONNECT_TIMEOUT_MS = 20_000;
const DEFAULT_QUERY_TIMEOUT_MS = 25_000;
const SEND_MESSAGE_TIMEOUT_MS = 12_000;
const BATCH_STALL_TIMEOUT_MS = 25_000;
const APPEND_CATCHUP_WINDOW_MS = 180_000;
const MAX_RECONNECT_DELAY_MS = 60_000;
const BASE_RECONNECT_DELAY_MS = 1_500;
const DNS_MIN_RECONNECT_DELAY_MS = 2_500;
const RESTART_REQUIRED_FAST_LIMIT = 2;
const HIGH_RECONNECT_ALERT_THRESHOLD = 5;
const CLOCK_JUMP_FACTOR = 2;

const SERVER_STARTED_AT_MS = Date.now();
const SERVER_INSTANCE_ID = crypto.randomUUID();

function sanitizeLogText(raw: string): string {
  return raw
    .replace(/(?:AIza|sk-)[A-Za-z0-9_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(
      /(api[_-]?key|token|secret|password|auth|cred|noiseKey|signedIdentityKey|advSecretKey)["']?\s*[:=]\s*["']?[^\s,"'}]+/gi,
      (match) => `${match.split(/[:=]/)[0]}=[REDACTED]`
    )
    .slice(0, 320);
}

function waConsoleLog(level: 'info' | 'warn' | 'error', event: string, detail?: string): void {
  const ts = new Date().toISOString();
  const suffix = detail ? ` | ${sanitizeLogText(detail)}` : '';
  const line = `[WA] ${ts} | ${level.toUpperCase()} | ${event}${suffix}`;
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

let lastBaileysWarnLoggedAt = 0;
const baileysLogger = pino(
  { level: 'warn' },
  {
    write(chunk: string) {
      try {
        const parsed = JSON.parse(chunk) as {
          level?: number;
          msg?: string;
          err?: { message?: string };
        };
        const lvl = Number(parsed.level ?? 30);
        if (lvl < 40) return;
        const msg = sanitizeLogText(String(parsed.msg || parsed.err?.message || 'baileys event'));
        const isErr = lvl >= 50;
        waConsoleLog(isErr ? 'error' : 'warn', 'baileys', msg);

        const now = Date.now();
        if (now - lastBaileysWarnLoggedAt > 15_000) {
          lastBaileysWarnLoggedAt = now;
          logActivity({
            category: isErr ? 'error' : 'whatsapp',
            level: isErr ? 'error' : 'warning',
            title: isErr ? 'שגיאת פרוטוקול ב-WhatsApp' : 'אזהרת חיבור ב-WhatsApp',
            details: msg,
          });
        }
      } catch {
        // Ignore unparseable pino chunks
      }
    },
  }
);

const silentMediaLogger = pino({ level: 'silent' });

type RawWsLike = {
  isOpen?: boolean;
  isClosed?: boolean;
  isClosing?: boolean;
  isConnecting?: boolean;
  ping?: (data?: unknown, mask?: boolean, cb?: (err?: Error) => void) => void;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  off?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

function getRawWs(sock: WASocket | null): RawWsLike | null {
  if (!sock) return null;
  return ((sock as unknown as { ws?: RawWsLike }).ws) ?? null;
}

function isSocketTransportOpen(sock: WASocket | null): boolean {
  if (!sock) return false;
  if (!sock.user?.id) return false;
  const ws = getRawWs(sock);
  if (ws && typeof ws.isOpen === 'boolean') {
    return ws.isOpen;
  }
  return false;
}

export type DisconnectCategory =
  | 'logged_out'
  | 'forbidden'
  | 'multidevice_mismatch'
  | 'connection_replaced'
  | 'bad_session'
  | 'restart_required'
  | 'timeout_408'
  | 'dns_error'
  | 'stream_error'
  | 'network_error'
  | 'connection_closed'
  | 'unavailable'
  | 'unknown_transient';

export interface ClassifiedDisconnect {
  category: DisconnectCategory;
  code: number | null;
  recoverable: boolean;
  requiresQr: boolean;
  stopAutoReconnect: boolean;
  immediateEligible: boolean;
  delayFloorMs: number;
  reportImmediateFault: boolean;
  reasonHebrew: string;
}

export function classifyDisconnectError(
  code: number | undefined | null,
  rawMessage: string
): ClassifiedDisconnect {
  const msg = rawMessage || '';
  const lower = msg.toLowerCase();
  const numericCode = typeof code === 'number' && Number.isFinite(code) ? code : null;

  if (numericCode === DisconnectReason.loggedOut) {
    return {
      category: 'logged_out',
      code: numericCode,
      recoverable: false,
      requiresQr: true,
      stopAutoReconnect: true,
      immediateEligible: false,
      delayFloorMs: 0,
      reportImmediateFault: true,
      reasonHebrew: 'המכשיר נותק מחשבון הוואטסאפ בטלפון (401 Logged Out)',
    };
  }
  if (numericCode === DisconnectReason.forbidden) {
    return {
      category: 'forbidden',
      code: numericCode,
      recoverable: false,
      requiresQr: true,
      stopAutoReconnect: true,
      immediateEligible: false,
      delayFloorMs: 0,
      reportImmediateFault: true,
      reasonHebrew: 'הגישה נדחתה על ידי שרתי WhatsApp (403 Forbidden)',
    };
  }
  if (numericCode === DisconnectReason.multideviceMismatch) {
    return {
      category: 'multidevice_mismatch',
      code: numericCode,
      recoverable: false,
      requiresQr: true,
      stopAutoReconnect: true,
      immediateEligible: false,
      delayFloorMs: 0,
      reportImmediateFault: true,
      reasonHebrew: 'אי-התאמה בגרסת מכשירים מקושרים (411 Multidevice Mismatch)',
    };
  }
  if (numericCode === DisconnectReason.connectionReplaced) {
    return {
      category: 'connection_replaced',
      code: numericCode,
      recoverable: false,
      requiresQr: false,
      stopAutoReconnect: true,
      immediateEligible: false,
      delayFloorMs: 0,
      reportImmediateFault: true,
      reasonHebrew: 'חיבור אחר החליף את הסשן הזה (440 Connection Replaced)',
    };
  }
  if (numericCode === DisconnectReason.badSession) {
    return {
      category: 'bad_session',
      code: numericCode,
      recoverable: false,
      requiresQr: false,
      stopAutoReconnect: true,
      immediateEligible: false,
      delayFloorMs: 0,
      reportImmediateFault: true,
      reasonHebrew: 'קובץ סשן לא תקין (500 Bad Session)',
    };
  }
  if (numericCode === DisconnectReason.restartRequired) {
    return {
      category: 'restart_required',
      code: numericCode,
      recoverable: true,
      requiresQr: false,
      stopAutoReconnect: false,
      immediateEligible: true,
      delayFloorMs: 600,
      reportImmediateFault: false,
      reasonHebrew: 'נדרש אתחול קצר של החיבור (515 Restart Required)',
    };
  }
  if (
    numericCode === DisconnectReason.connectionLost ||
    /\b408\b|timed\s*out|connection\s+was\s+lost|connection\s+lost/i.test(lower)
  ) {
    return {
      category: 'timeout_408',
      code: numericCode ?? DisconnectReason.connectionLost,
      recoverable: true,
      requiresQr: false,
      stopAutoReconnect: false,
      immediateEligible: false,
      delayFloorMs: BASE_RECONNECT_DELAY_MS,
      reportImmediateFault: false,
      reasonHebrew: 'אבד קשר רשת / חריגת זמן מול שרתי WhatsApp (408 Connection Lost/Timed Out)',
    };
  }
  if (
    /enotfound|eai_again|getaddrinfo|enodata|dns|ehostunreach|enetunreach/i.test(lower)
  ) {
    return {
      category: 'dns_error',
      code: numericCode,
      recoverable: true,
      requiresQr: false,
      stopAutoReconnect: false,
      immediateEligible: false,
      delayFloorMs: DNS_MIN_RECONNECT_DELAY_MS,
      reportImmediateFault: false,
      reasonHebrew: `שגיאת DNS / זמינות רשת זמנית (${sanitizeLogText(msg || 'ENOTFOUND')})`,
    };
  }
  if (
    /stream\s+errored|stream:error|xmlstreamend|stream\s+error/i.test(lower)
  ) {
    return {
      category: 'stream_error',
      code: numericCode,
      recoverable: true,
      requiresQr: false,
      stopAutoReconnect: false,
      immediateEligible: false,
      delayFloorMs: BASE_RECONNECT_DELAY_MS,
      reportImmediateFault: false,
      reasonHebrew: `תקלת זרם זמנית ב-WhatsApp (${sanitizeLogText(msg || 'stream errored out')})`,
    };
  }
  if (
    /econnreset|econnrefused|epipe|etimedout|socket\s+hang\s+up|network|websocket\s+error|closed\s+before/i.test(lower)
  ) {
    return {
      category: 'network_error',
      code: numericCode,
      recoverable: true,
      requiresQr: false,
      stopAutoReconnect: false,
      immediateEligible: false,
      delayFloorMs: BASE_RECONNECT_DELAY_MS,
      reportImmediateFault: false,
      reasonHebrew: `שגיאת רשת זמנית (${sanitizeLogText(msg)})`,
    };
  }
  if (numericCode === DisconnectReason.connectionClosed) {
    return {
      category: 'connection_closed',
      code: numericCode,
      recoverable: true,
      requiresQr: false,
      stopAutoReconnect: false,
      immediateEligible: false,
      delayFloorMs: BASE_RECONNECT_DELAY_MS,
      reportImmediateFault: false,
      reasonHebrew: 'החיבור נסגר על ידי השרת (428 Connection Closed)',
    };
  }
  if (numericCode === DisconnectReason.unavailableService) {
    return {
      category: 'unavailable',
      code: numericCode,
      recoverable: true,
      requiresQr: false,
      stopAutoReconnect: false,
      immediateEligible: false,
      delayFloorMs: DNS_MIN_RECONNECT_DELAY_MS,
      reportImmediateFault: false,
      reasonHebrew: 'שירות WhatsApp אינו זמין זמנית (503 Unavailable)',
    };
  }

  return {
    category: 'unknown_transient',
    code: numericCode,
    recoverable: true,
    requiresQr: false,
    stopAutoReconnect: false,
    immediateEligible: false,
    delayFloorMs: BASE_RECONNECT_DELAY_MS,
    reportImmediateFault: false,
    reasonHebrew: sanitizeLogText(msg || 'החיבור לשרתי WhatsApp נסגר'),
  };
}

export function computeReconnectDelayMs(
  attempt: number,
  immediate = false,
  options?: { baseDelayMs?: number; maxDelayMs?: number; floorMs?: number }
): number {
  const base = options?.baseDelayMs ?? BASE_RECONNECT_DELAY_MS;
  const max = options?.maxDelayMs ?? MAX_RECONNECT_DELAY_MS;
  if (immediate) {
    const fastBase = Math.min(900, base);
    const jitter = 0.75 + Math.random() * 0.5; // random jitter to avoid hammering
    return Math.round(Math.min(fastBase * jitter, max));
  }
  const exp = Math.min(base * Math.pow(2, Math.max(0, attempt - 1)), max);
  const withFloor = options?.floorMs ? Math.max(exp, Math.min(options.floorMs, max)) : exp;
  const jitterFactor = 0.8 + Math.random() * 0.4; // ±20% jitter
  return Math.round(Math.min(withFloor * jitterFactor, max));
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      reject(new Error(`${label}_TIMEOUT_${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

type ClassifiedIncomingMessage =
  | { kind: 'ignore' }
  | { kind: 'text'; text: string }
  | { kind: 'voice'; mimeType: string }
  | { kind: 'unsupported'; label: string };

export function classifyIncomingMessage(msg: WAMessage): ClassifiedIncomingMessage {
  const m = extractMessageContent(msg.message) ?? msg.message;
  if (!m) {
    return { kind: 'ignore' };
  }

  if (m.protocolMessage || m.reactionMessage || m.senderKeyDistributionMessage) {
    const hasRealBody = Boolean(
      m.conversation ||
        m.extendedTextMessage ||
        m.audioMessage ||
        m.imageMessage ||
        m.videoMessage ||
        m.documentMessage ||
        m.stickerMessage ||
        m.locationMessage ||
        m.contactMessage
    );
    if (!hasRealBody) {
      return { kind: 'ignore' };
    }
  }

  const textCandidates = [
    m.conversation,
    m.extendedTextMessage?.text,
    m.imageMessage?.caption,
    m.videoMessage?.caption,
    m.documentMessage?.caption,
    m.buttonsResponseMessage?.selectedDisplayText,
    m.listResponseMessage?.title,
  ];

  for (const candidate of textCandidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return { kind: 'text', text: candidate.trim() };
    }
  }

  if (m.audioMessage) {
    return {
      kind: 'voice',
      mimeType: m.audioMessage.mimetype || 'audio/ogg',
    };
  }

  if (m.imageMessage) return { kind: 'unsupported', label: 'תמונה ללא טקסט' };
  if (m.videoMessage) return { kind: 'unsupported', label: 'וידאו ללא טקסט' };
  if (m.documentMessage) return { kind: 'unsupported', label: 'מסמך' };
  if (m.stickerMessage) return { kind: 'unsupported', label: 'מדבקה (Sticker)' };
  if (m.locationMessage || m.liveLocationMessage) {
    return { kind: 'unsupported', label: 'מיקום' };
  }
  if (m.contactMessage || m.contactsArrayMessage) {
    return { kind: 'unsupported', label: 'איש קשר' };
  }
  if (m.pollCreationMessage) {
    return { kind: 'unsupported', label: 'סקר' };
  }

  return { kind: 'unsupported', label: 'פורמט הודעה שאינו נתמך' };
}

function isIncompleteOpeningFragment(text: string): boolean {
  const clean = text.trim();
  if (clean.includes('?') || clean.length >= 20) {
    return false;
  }
  if (
    /^(?:כן|לא|בטח|תעביר|תודה|אוקיי|סבבה|הראשון|השני|השלישי|האחרון|שלישי|ראשון|שני|רביעי|חמישי|שישי|שבת|חודש|חודשי|שנה|שנתי|ניסיון|נסיון|כמה|מחיר|חח+)\b/i.test(
      clean
    )
  ) {
    return false;
  }
  if (/^(?:היי+|שלום|אהלן|הלו|בוקר\s+טוב|ערב\s+טוב|מה\s+נשמע|מה\s+המצב)[!.,?\s😊👋]*$/i.test(clean)) {
    return true;
  }
  if (
    /^(?:רציתי\s+לשאול|יש\s+לי\s+שאלה|אפשר\s+לשאול|עוד\s+שאלה|שנייה|רגע|אגב|תגיד|תגידי|שומע|שומעת)[!.,\s]*$/i.test(
      clean
    )
  ) {
    return true;
  }
  if (
    /\d/.test(clean) ||
    /(?:מחיר|עלות|עולה|מנוי|אימון|אימונים|לוח|שעות|כרטיסי|ניסיון|נציג|פילאטיס|קיקבוקס|טאבאטה|כוח|חודש|שנה|פיצה|עייף)/.test(
      clean
    )
  ) {
    return false;
  }
  return false;
}

function computeBatchWindowMs(text: string): number {
  return isIncompleteOpeningFragment(text) ? 150 : 0;
}

function removeAuthDatabaseFiles(authDbPath = WA_AUTH_DB_PATH): void {
  const suffixes = ['', '-wal', '-shm'];
  for (const suffix of suffixes) {
    const filePath = `${authDbPath}${suffix}`;
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore cleanup failures
      }
    }
  }
}

export interface WhatsAppTransport {
  ownJid?: string | null;
  sendText: (jid: string, text: string) => Promise<{ key?: { id?: string | null } } | undefined>;
  sendImage?: (
    jid: string,
    image: Buffer,
    options: { mimetype: 'image/jpeg' | 'image/png' | 'image/webp'; caption?: string; fileName?: string }
  ) => Promise<{ key?: { id?: string | null } } | undefined>;
  sendPresence?: (jid: string, presence: 'composing' | 'paused') => Promise<void>;
  downloadAudio: (msg: WAMessage) => Promise<Buffer>;
}

export interface AutoReplyPerformanceMetrics {
  receivedAtMs: number;
  batchWaitMs: number;
  queueWaitMs: number;
  dbReadMs: number;
  contextBuildMs: number;
  geminiMs: number;
  dbWriteMs: number;
  whatsappSendMs: number;
  totalProcessMs: number;
  endToEndMs: number;
  withinTarget3s: boolean;
  responseSource: 'fast_reply' | 'gemini' | 'gemini_fallback' | 'handoff_policy' | 'skipped';
  modelUsed: string;
  retryCount: number;
  skippedReason?: string;
}

interface PendingBatchItem {
  promptText: string;
  savedMessageId: string;
  receivedAtMs: number;
}

interface PendingBatchState {
  conversationId: string;
  phone: string;
  contactName: string;
  items: PendingBatchItem[];
  timer: NodeJS.Timeout | null;
  transport?: WhatsAppTransport;
  completionResolvers: Array<(metrics: AutoReplyPerformanceMetrics) => void>;
}

export interface SocketFactoryDeps {
  createAuth: (dbPath: string) => Promise<{
    state: Awaited<ReturnType<typeof useSqliteAuthState>>['state'];
    saveCreds: () => Promise<void>;
    close: () => void;
  }>;
  createSocket: (opts: Parameters<typeof makeWASocket>[0]) => WASocket;
  getVersion: () => Promise<[number, number, number] | undefined>;
  renderQr: (qr: string) => Promise<string>;
}

const defaultSocketFactory: SocketFactoryDeps = {
  createAuth: async (dbPath: string) =>
    useSqliteAuthState({ dbPath, driver: 'better-sqlite3' }),
  createSocket: (opts) => makeWASocket(opts),
  getVersion: async () => {
    try {
      const latest = await fetchLatestBaileysVersion();
      return latest.version;
    } catch {
      return undefined;
    }
  },
  renderQr: (qr: string) =>
    QRCode.toDataURL(qr, {
      width: 320,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    }),
};

export interface WhatsAppManagerOptions {
  authDbPath?: string;
  deps?: Partial<SocketFactoryDeps>;
  watchdogIntervalMs?: number;
  silentThresholdMs?: number;
  probeTimeoutMs?: number;
  versionTimeoutMs?: number;
  sendTimeoutMs?: number;
  batchStallTimeoutMs?: number;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  highReconnectAlertThreshold?: number;
  enableConsoleLogs?: boolean;
  probeSocket?: (sock: WASocket, timeoutMs: number) => Promise<boolean>;
}

export class WhatsAppManager {
  private readonly authDbPath: string;
  private readonly deps: SocketFactoryDeps;
  private readonly watchdogIntervalMs: number;
  private readonly silentThresholdMs: number;
  private readonly probeTimeoutMs: number;
  private readonly versionTimeoutMs: number;
  private readonly sendTimeoutMs: number;
  private readonly batchStallTimeoutMs: number;
  private readonly baseReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private readonly highReconnectAlertThreshold: number;
  private readonly enableConsoleLogs: boolean;
  private readonly probeSocketOverride?: (sock: WASocket, timeoutMs: number) => Promise<boolean>;

  private sock: WASocket | null = null;
  private socketGeneration = 0;
  private cachedWaVersion: [number, number, number] | undefined = undefined;
  private authClose: (() => void) | null = null;
  private wsDetachers: Array<() => void> = [];
  private credsWriteChain: Promise<void> = Promise.resolve();

  private manualDisconnect = false;
  private nonRecoverableStop = false;
  private shuttingDown = false;
  private everConnectedThisRun = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private consecutiveRestartRequiredCount = 0;
  private consecutiveProbeFailures = 0;
  private lastReconnectDelayMs: number | null = null;
  private disconnectedSinceMs = 0;
  private connectInFlight: Promise<WhatsAppState> | null = null;
  private reconnectInFlight: Promise<void> | null = null;
  private lastEventAtMs = 0;
  private lastWatchdogTickMs = 0;
  private lastInboundMessageAtMs = 0;
  private connectedSinceMs = 0;

  private conversationQueues = new Map<string, Promise<void>>();
  private queueActiveSinceMs = new Map<string, number>();
  private pendingBatches = new Map<string, PendingBatchState>();
  private conversationEpochs = new Map<string, number>();
  private activeAbortControllers = new Map<string, AbortController>();
  private inFlightMessageIds = new Set<string>();
  private inFlightScheduleImages = new Set<string>();
  private typingPresence = new TypingPresenceController({
    onEvent: (event, meta) => {
      if (event === 'composing_failed') {
        this.logLine('warn', event, `jidType=${meta.jidType} reason=${meta.errorKind ?? 'send_failed'}`);
      } else {
        this.logLine('info', event, `jidType=${meta.jidType}`);
      }
    },
  });

  private async waitPreTypingDelay(
    earliestReceivedMs: number,
    signal?: AbortSignal
  ): Promise<{ waitedMs: number; aborted: boolean }> {
    return waitUntilPreTypingDelay(earliestReceivedMs, resolvePreTypingDelayMs(), signal);
  }
  private watchdogInFlight = false;
  private recoveryInFlight = false;
  private handoffRetryInFlight = false;
  private operationalAlertSentAt = new Map<string, number>();

  private status: WhatsAppConnectionStatus = 'unknown';
  private qrCodeDataUrl: string | null = null;
  private connectedPhone: string | null = null;
  private connectedName: string | null = null;
  private lastError: string | null = null;
  private updatedAt: string = new Date().toISOString();

  constructor(options?: WhatsAppManagerOptions) {
    this.authDbPath = options?.authDbPath ?? WA_AUTH_DB_PATH;
    this.deps = { ...defaultSocketFactory, ...(options?.deps ?? {}) };
    this.watchdogIntervalMs = options?.watchdogIntervalMs ?? WATCHDOG_INTERVAL_MS;
    this.silentThresholdMs = options?.silentThresholdMs ?? SILENT_DISCONNECT_THRESHOLD_MS;
    this.probeTimeoutMs = options?.probeTimeoutMs ?? WATCHDOG_PROBE_TIMEOUT_MS;
    this.versionTimeoutMs = options?.versionTimeoutMs ?? VERSION_FETCH_TIMEOUT_MS;
    this.sendTimeoutMs = options?.sendTimeoutMs ?? SEND_MESSAGE_TIMEOUT_MS;
    this.batchStallTimeoutMs = options?.batchStallTimeoutMs ?? BATCH_STALL_TIMEOUT_MS;
    this.baseReconnectDelayMs = options?.baseReconnectDelayMs ?? BASE_RECONNECT_DELAY_MS;
    this.maxReconnectDelayMs = options?.maxReconnectDelayMs ?? MAX_RECONNECT_DELAY_MS;
    this.highReconnectAlertThreshold =
      options?.highReconnectAlertThreshold ?? HIGH_RECONNECT_ALERT_THRESHOLD;
    this.enableConsoleLogs = options?.enableConsoleLogs ?? true;
    this.probeSocketOverride = options?.probeSocket;

    const meta = getWaConnectionMeta();
    this.manualDisconnect = meta.manualDisconnect;
    this.lastInboundMessageAtMs = meta.lastInboundMessageAt
      ? Date.parse(meta.lastInboundMessageAt) || 0
      : 0;
    this.status = meta.manualDisconnect ? 'manual_disconnect' : 'disconnected';
  }

  private logLine(level: 'info' | 'warn' | 'error', event: string, detail?: string): void {
    if (!this.enableConsoleLogs) return;
    waConsoleLog(level, event, detail);
  }

  private computeDelay(attempt: number, immediate = false, floorMs?: number): number {
    return computeReconnectDelayMs(attempt, immediate, {
      baseDelayMs: this.baseReconnectDelayMs,
      maxDelayMs: this.maxReconnectDelayMs,
      floorMs,
    });
  }

  getPendingQueueCount(): number {
    return this.pendingBatches.size + this.conversationQueues.size;
  }

  private hasSavedAuthFile(): boolean {
    return fs.existsSync(this.authDbPath);
  }

  private getEffectiveStatus(): WhatsAppConnectionStatus {
    if (this.status === 'connected' && !isSocketTransportOpen(this.sock)) {
      return this.manualDisconnect
        ? 'manual_disconnect'
        : this.reconnectTimer
          ? 'reconnecting'
          : 'disconnected';
    }
    return this.status;
  }

  getState(): WhatsAppState {
    const meta = getWaConnectionMeta();
    const isSocketOpen = isSocketTransportOpen(this.sock);
    const effectiveStatus = this.getEffectiveStatus();

    return {
      status: effectiveStatus,
      qrCodeDataUrl:
        effectiveStatus === 'qr_required' && !isSocketOpen && !this.manualDisconnect
          ? this.qrCodeDataUrl
          : null,
      connectedPhone: effectiveStatus === 'connected' ? this.connectedPhone : null,
      connectedName: effectiveStatus === 'connected' ? this.connectedName : null,
      lastError: this.lastError,
      updatedAt: this.updatedAt,
      isSocketOpen,
      isReconnectScheduled: Boolean(this.reconnectTimer),
      manualDisconnect: this.manualDisconnect,
      hasSavedSession: this.hasSavedAuthFile(),
      reconnectAttempts: this.reconnectAttempts,
      disconnectsLast24h: meta.disconnectTimestamps.length,
      lastConnectedAt: meta.lastConnectedAt,
      lastDisconnectedAt: meta.lastDisconnectedAt,
      lastReconnectedAt: meta.lastReconnectedAt,
      lastDisconnectReason: meta.lastDisconnectReason,
      lastDisconnectCode: meta.lastDisconnectCode,
      lastEventAt: this.lastEventAtMs ? new Date(this.lastEventAtMs).toISOString() : null,
      lastInboundMessageAt: meta.lastInboundMessageAt,
      pendingQueueCount: this.getPendingQueueCount(),
      uptimeSeconds: Math.floor((Date.now() - SERVER_STARTED_AT_MS) / 1000),
      connectedSinceAt:
        effectiveStatus === 'connected' && isSocketOpen && this.connectedSinceMs > 0
          ? new Date(this.connectedSinceMs).toISOString()
          : null,
      connectedDurationSeconds:
        effectiveStatus === 'connected' && isSocketOpen && this.connectedSinceMs > 0
          ? Math.max(0, Math.floor((Date.now() - this.connectedSinceMs) / 1000))
          : null,
      serverStartedAt: new Date(SERVER_STARTED_AT_MS).toISOString(),
      serverInstanceId: SERVER_INSTANCE_ID,
      serverCheckedAt: new Date().toISOString(),
    };
  }

  private detectHostingEnvironment(): HostingEnvironmentInfo {
    const kService = process.env.K_SERVICE?.trim() || null;
    const kRevision = process.env.K_REVISION?.trim() || null;
    if (kService) {
      return {
        runtime: 'cloud_run_serverless',
        serviceDetected: kRevision ? `${kService} (${kRevision})` : kService,
        alwaysOnGuaranteed: false,
        recommendation:
          'השרת רץ כרגע על סביבת Cloud Run Serverless שעשויה לעצור CPU, לישון או לאתחל קונטיינר בעת חוסר פעילות. לזמינות 24/7 אמיתית יש לעבור לשרת Node.js Always-On (VPS / Docker קבוע) או להגדיר Cloud Run עם min-instances=1 + Always-allocated CPU ואחסון קבוע.',
      };
    }
    return {
      runtime: 'standard_node',
      serviceDetected: null,
      alwaysOnGuaranteed: true,
      recommendation:
        'לא זוהתה סביבת Serverless (K_SERVICE). ודא שהתהליך מנוהל על ידי PM2 / systemd / Docker restart policy לשרידות 24/7.',
    };
  }

  private getStuckQueueCount(): number {
    const now = Date.now();
    const thresholdMs = this.batchStallTimeoutMs + 10_000;
    let count = 0;
    for (const startedAt of this.queueActiveSinceMs.values()) {
      if (now - startedAt > thresholdMs) count += 1;
    }
    return count;
  }

  private setBatchMessagesStatus(
    items: PendingBatchItem[],
    status: MessageProcessingStatus,
    options?: { error?: string | null; incrementAttempt?: boolean }
  ): void {
    for (const item of items) {
      if (item.savedMessageId) {
        updateMessageProcessingStatus(item.savedMessageId, status, options);
      }
    }
  }

  getHealthSnapshot(): SystemHealthSummary {
    const settings = getBotSettings();
    const metrics = getDashboardMetrics();
    const latestError = getLatestErrorLog();
    const geminiState = getGeminiHealthState();
    const geminiStatus: SystemHealthSummary['geminiStatus'] = !geminiState.configured
      ? 'missing_key'
      : geminiState.persistentFailureActive
        ? 'persistent_failure'
        : geminiState.inCooldown
          ? 'cooldown'
          : 'available';

    const waState = this.getState();
    const hosting = this.detectHostingEnvironment();

    return {
      serverActive: true,
      serverUptimeSeconds: Math.floor((Date.now() - SERVER_STARTED_AT_MS) / 1000),
      checkedAt: new Date().toISOString(),
      botActive: settings.isActive,
      whatsapp: waState,
      geminiConfigured: geminiState.configured,
      geminiStatus,
      pendingQueueCount: waState.pendingQueueCount,
      lastInboundMessageAt: waState.lastInboundMessageAt,
      errorCount: metrics.errorCount,
      lastErrorAt: latestError?.createdAt ?? null,
      lastErrorMessage: latestError ? `${latestError.title}${latestError.details ? `: ${latestError.details}` : ''}` : null,
      hostingNote: hosting.recommendation,
    };
  }

  getMonitoringSnapshot(): MonitoringSnapshot {
    const health = this.getHealthSnapshot();
    const dbInfo = getDatabaseHealthInfo();
    const backups = listBackups();
    const lastOutboundMessageAt = getLastOutboundMessageAt();
    const { failedAlertsCount, failedTemplateSendsCount } = getFailedOperationalCounts();
    const recentErrors = listActivityLogs({ category: 'error', limit: 20 });
    const pipeline = getPipelineHealthStats();
    const geminiState = getGeminiHealthState();
    const hostingEnvironment = this.detectHostingEnvironment();
    const stuckQueueCount = this.getStuckQueueCount() + pipeline.stuckProcessingCount;

    const nowMs = Date.now();
    const lastEventAgeMs = this.lastEventAtMs ? nowMs - this.lastEventAtMs : 0;
    const isWsOpen = isSocketTransportOpen(this.sock);
    const silentDisconnectSuspected =
      this.status === 'connected' && (!isWsOpen || this.consecutiveProbeFailures > 0);

    const effectiveInboundIso = health.lastInboundMessageAt ?? pipeline.lastInboundCreatedAt;
    const effectiveOutboundIso = lastOutboundMessageAt ?? pipeline.lastOutboundCreatedAt;
    const timeSinceLastInboundSeconds = effectiveInboundIso
      ? Math.max(0, Math.floor((nowMs - (Date.parse(effectiveInboundIso) || nowMs)) / 1000))
      : null;
    const timeSinceLastOutboundSeconds = effectiveOutboundIso
      ? Math.max(0, Math.floor((nowMs - (Date.parse(effectiveOutboundIso) || nowMs)) / 1000))
      : null;

    const waStatus = health.whatsapp.status;
    const waDimStatus: HealthDimensionStatus =
      waStatus === 'connected' && isWsOpen
        ? 'healthy'
        : waStatus === 'reconnecting'
          ? 'degraded'
          : 'unhealthy';
    const waDimDetail =
      waStatus === 'connected' && isWsOpen
        ? `מחובר (${health.whatsapp.connectedPhone ?? 'ללא מספר'}) · ניסיונות חיבור חוזר: ${health.whatsapp.reconnectAttempts}`
        : waStatus === 'qr_required'
          ? 'נדרשת סריקת קוד QR מחדש לחיבור'
          : waStatus === 'manual_disconnect'
            ? 'נותק ידנית על ידי המנהל'
            : waStatus === 'reconnecting'
              ? `מתחבר מחדש אוטומטית (ניסיון ${health.whatsapp.reconnectAttempts})`
              : health.whatsapp.lastError || `מנותק (${waStatus})`;

    const wsDimStatus: HealthDimensionStatus =
      this.status === 'connected' && isWsOpen && !silentDisconnectSuspected
        ? 'healthy'
        : this.status === 'reconnecting' || silentDisconnectSuspected
          ? 'degraded'
          : 'unhealthy';
    const wsDimDetail =
      this.status === 'connected' && isWsOpen && !silentDisconnectSuspected
        ? `פתוח ומגיב · אות פרוטוקול אחרון לפני ${Math.round(lastEventAgeMs / 1000)} שנ׳`
        : silentDisconnectSuspected
          ? !isWsOpen
            ? 'חיבור WebSocket נסגר בפועל'
            : `בדיקת זמינות (Ping) נכשלה (${this.consecutiveProbeFailures} ברצף)`
          : 'חיבור WebSocket אינו פתוח כרגע';

    const incomingDimStatus: HealthDimensionStatus =
      waStatus === 'connected' && isWsOpen && !silentDisconnectSuspected
        ? timeSinceLastInboundSeconds === null
          ? 'unknown'
          : 'healthy'
        : 'unhealthy';
    const incomingDimDetail =
      timeSinceLastInboundSeconds === null
        ? 'עדיין לא תועדה הודעה נכנסת'
        : `הודעה נכנסת אחרונה לפני ${Math.floor(timeSinceLastInboundSeconds / 60)} דק׳`;

    const outgoingDimStatus: HealthDimensionStatus =
      waStatus !== 'connected' || !isWsOpen
        ? 'unhealthy'
        : failedAlertsCount > 0 || failedTemplateSendsCount > 0 || pipeline.failedMessagesCount > 0
          ? 'degraded'
          : timeSinceLastOutboundSeconds === null
            ? 'unknown'
            : 'healthy';
    const outgoingDimDetail =
      waStatus !== 'connected' || !isWsOpen
        ? 'לא ניתן לשלוח — WhatsApp מנותק'
        : `הודעה יוצאת אחרונה: ${timeSinceLastOutboundSeconds === null ? 'אין' : `לפני ${Math.floor(timeSinceLastOutboundSeconds / 60)} דק׳`} · כשלים: התראות ${failedAlertsCount}, תבניות ${failedTemplateSendsCount}, מענה ${pipeline.failedMessagesCount}`;

    const botDimStatus: HealthDimensionStatus =
      !health.botActive
        ? 'unhealthy'
        : stuckQueueCount > 0 || pipeline.failedMessagesCount > 0
          ? 'unhealthy'
          : pipeline.unfinishedMessagesCount > 0 || pipeline.skippedManualInboundLast24h > 0
            ? 'degraded'
            : 'healthy';
    const botDimReasons: string[] = [];
    if (!health.botActive) botDimReasons.push('הבוט כבוי בהגדרות (isActive=false)');
    if (stuckQueueCount > 0) botDimReasons.push(`תור תקוע (${stuckQueueCount})`);
    if (pipeline.unfinishedMessagesCount > 0) {
      botDimReasons.push(`ממתינות לעיבוד/שליחה (${pipeline.unfinishedMessagesCount})`);
    }
    if (pipeline.failedMessagesCount > 0) {
      botDimReasons.push(`כשלי עיבוד ב-24 ש׳ (${pipeline.failedMessagesCount})`);
    }
    if (pipeline.skippedManualInboundLast24h > 0) {
      botDimReasons.push(
        `${pipeline.skippedManualInboundLast24h} הודעות נכנסות דולגו כי השיחות בטיפול אנושי (manual_takeover)`
      );
    }
    const botDimDetail =
      botDimReasons.length > 0
        ? botDimReasons.join(' · ')
        : `פעיל ותקין · ${pipeline.activeManualTakeoverCount}/${pipeline.totalConversationsCount} שיחות בטיפול אנושי`;

    const geminiDimStatus: HealthDimensionStatus = !geminiState.configured
      ? 'unhealthy'
      : geminiState.persistentFailureActive
        ? 'unhealthy'
        : geminiState.inCooldown || geminiState.consecutiveFailures > 0
          ? 'degraded'
          : 'healthy';
    const geminiDimDetail = !geminiState.configured
      ? 'מפתח GEMINI_API_KEY חסר'
      : geminiState.persistentFailureActive
        ? `כשל מתמשך ב-Gemini (${geminiState.consecutiveFailures} שגיאות רצופות): ${geminiState.lastErrorMessage ?? ''}`
        : geminiState.inCooldown
          ? 'מגבלת קצב זמנית (429 Cooldown)'
          : geminiState.consecutiveFailures > 0
            ? `${geminiState.consecutiveFailures} כשלים רצופים אחרונים`
            : 'זמין ומוכן';

    const dbDimStatus: HealthDimensionStatus = dbInfo.ok ? 'healthy' : 'unhealthy';
    const dbDimDetail = dbInfo.ok
      ? `תקין · גיבויים שמורים: ${backups.length}`
      : 'כשל בבדיקת תקינות מסד הנתונים SQLite';

    const dimensions: HealthDimension[] = [
      { key: 'whatsapp_connection', label: 'חיבור WhatsApp', status: waDimStatus, detail: waDimDetail },
      { key: 'websocket_health', label: 'תקינות WebSocket', status: wsDimStatus, detail: wsDimDetail },
      { key: 'incoming_messages', label: 'קבלת הודעות נכנסות', status: incomingDimStatus, detail: incomingDimDetail },
      { key: 'outgoing_messages', label: 'שליחת הודעות יוצאות', status: outgoingDimStatus, detail: outgoingDimDetail },
      { key: 'bot_processing', label: 'עיבוד הבוט והתור', status: botDimStatus, detail: botDimDetail },
      { key: 'gemini_health', label: 'מנוע Gemini AI', status: geminiDimStatus, detail: geminiDimDetail },
      { key: 'database_health', label: 'מסד נתונים SQLite', status: dbDimStatus, detail: dbDimDetail },
    ];

    const overallStatus: HealthDimensionStatus = dimensions.some((d) => d.status === 'unhealthy')
      ? 'unhealthy'
      : dimensions.some((d) => d.status === 'degraded')
        ? 'degraded'
        : 'healthy';

    return {
      health,
      overallStatus,
      dimensions,
      dbOk: dbInfo.ok,
      dbSizeBytes: dbInfo.sizeBytes,
      backupsCount: backups.length,
      lastBackupAt: backups[0]?.createdAt ?? null,
      lastOutboundMessageAt: effectiveOutboundIso,
      failedAlertsCount,
      failedTemplateSendsCount,
      silentDisconnectSuspected,
      activeManualTakeoverCount: pipeline.activeManualTakeoverCount,
      totalConversationsCount: pipeline.totalConversationsCount,
      timeSinceLastInboundSeconds,
      timeSinceLastOutboundSeconds,
      unfinishedMessagesCount: pipeline.unfinishedMessagesCount,
      failedMessagesCount: pipeline.failedMessagesCount,
      skippedManualInboundLast24h: pipeline.skippedManualInboundLast24h,
      stuckQueueCount,
      geminiConsecutiveFailures: geminiState.consecutiveFailures,
      geminiLastSuccessAt: geminiState.lastSuccessAt,
      geminiLastErrorAt: geminiState.lastFailureAt,
      geminiLastErrorMessage: geminiState.lastErrorMessage,
      hostingEnvironment,
      recentErrors,
    };
  }

  private setState(partial: {
    status?: WhatsAppConnectionStatus;
    qrCodeDataUrl?: string | null;
    connectedPhone?: string | null;
    connectedName?: string | null;
    lastError?: string | null;
  }): void {
    if (partial.status !== undefined) this.status = partial.status;
    if (partial.qrCodeDataUrl !== undefined) this.qrCodeDataUrl = partial.qrCodeDataUrl;
    if (partial.connectedPhone !== undefined) this.connectedPhone = partial.connectedPhone;
    if (partial.connectedName !== undefined) this.connectedName = partial.connectedName;
    if (partial.lastError !== undefined) this.lastError = partial.lastError;
    this.updatedAt = new Date().toISOString();
    eventBus.publish({ type: 'whatsapp_state', payload: this.getState() });
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private startWatchdog(): void {
    if (this.watchdogTimer || this.shuttingDown) return;
    this.lastWatchdogTickMs = Date.now();
    this.watchdogTimer = setInterval(() => {
      void this.runWatchdogCheck();
    }, this.watchdogIntervalMs);
    this.watchdogTimer.unref?.();
  }

  /**
   * Active transport-level liveness probe.
   * Uses Baileys IQ w:p <ping/> query (the same mechanism WhatsApp Web keepalive relies on)
   * so quiet chats with zero customer messages are NEVER mistaken for a dead socket.
   */
  private async probeSocketLiveness(sock: WASocket): Promise<boolean> {
    if (this.probeSocketOverride) {
      try {
        return await withTimeout(
          this.probeSocketOverride(sock, this.probeTimeoutMs),
          this.probeTimeoutMs + 1000,
          'WA_PING_PROBE'
        );
      } catch {
        return false;
      }
    }

    const queryFn = (sock as unknown as { query?: (node: unknown, timeoutMs?: number) => Promise<unknown> }).query;
    if (typeof queryFn === 'function') {
      const id = `wd_ping_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      try {
        await withTimeout(
          queryFn(
            {
              tag: 'iq',
              attrs: { id, to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' },
              content: [{ tag: 'ping', attrs: {} }],
            },
            this.probeTimeoutMs
          ),
          this.probeTimeoutMs + 500,
          'WA_IQ_PING_PROBE'
        );
        return true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err ?? '');
        this.logLine('warn', 'watchdog_iq_probe_failed', sanitizeLogText(msg));
        return false;
      }
    }

    const rawWs = getRawWs(sock);
    const wsPing = rawWs?.ping;
    const wsOn = rawWs?.on;
    if (rawWs && typeof wsPing === 'function' && typeof wsOn === 'function') {
      return await new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (rawWs.off) rawWs.off('pong', onPong);
          else if (rawWs.removeListener) rawWs.removeListener('pong', onPong);
          resolve(ok);
        };
        const onPong = () => finish(true);
        const timer = setTimeout(() => finish(false), this.probeTimeoutMs);
        timer.unref?.();
        wsOn.call(rawWs, 'pong', onPong);
        try {
          wsPing.call(rawWs);
        } catch {
          finish(false);
        }
      });
    }

    // Fallback when mock/minimal socket exposes no ping mechanism: trust socket.isOpen
    return isSocketTransportOpen(sock);
  }

  async runWatchdogCheck(): Promise<void> {
    if (
      this.shuttingDown ||
      this.manualDisconnect ||
      this.watchdogInFlight ||
      this.connectInFlight ||
      this.reconnectInFlight
    ) {
      return;
    }
    this.watchdogInFlight = true;

    try {
      const sock = this.sock;
      const sockGen = this.socketGeneration;
      const now = Date.now();
      const prevTick = this.lastWatchdogTickMs;
      this.lastWatchdogTickMs = now;
      const clockJumpThresholdMs = this.watchdogIntervalMs * CLOCK_JUMP_FACTOR + 5_000;
      const detectedClockJump = prevTick > 0 && now - prevTick > clockJumpThresholdMs;

      if (detectedClockJump) {
        const jumpSec = Math.round((now - prevTick) / 1000);
        this.logLine(
          'warn',
          'watchdog_clock_jump',
          `Process/OS wake gap detected (${jumpSec}s). Probing socket before reconnecting.`
        );
        logActivity({
          category: 'whatsapp',
          level: 'warning',
          title: 'זוהתה השהיית מערכת / התעוררות משינה',
          details: `חלפו ${jumpSec} שנ׳ מאז הבדיקה הקודמת — מריץ בדיקת זמינות (Ping) לחיבור הקיים לפני כל החלטה על ניתוק.`,
        });
      }

      // Detect any genuinely stuck conversation queue regardless of socket state
      const stuckCount = this.getStuckQueueCount();
      if (stuckCount > 0) {
        this.logLine('error', 'watchdog_queue_stuck', `stuckQueues=${stuckCount}`);
        logActivity({
          category: 'error',
          level: 'error',
          title: `זוהתה חריגת זמן / תקיעה בתור הודעות (${stuckCount})`,
          details: 'מנגנון ה-Watchdog מזהה עיבוד שחרג מחלון הזמן המוגדר.',
        });
        void this.dispatchOperationalAlert(
          'queue_stuck',
          'תור עיבוד ההודעות תקוע',
          `זוהו ${stuckCount} שיחות שבהן עיבוד ההודעה חרג מזמן הסף המוגדר.`
        );
      }

      if (this.status === 'connected') {
        const wsOpen = isSocketTransportOpen(sock);

        if (!wsOpen) {
          this.logLine('warn', 'watchdog_ws_closed', 'WebSocket reported closed while status=connected');
          logActivity({
            category: 'whatsapp',
            level: 'warning',
            title: 'זוהה ניתוק שקט (WebSocket סגור) — יוזם התחברות מחדש',
            details: 'הסשן השמור נשמר ללא מחיקה.',
          });
          await this.triggerControlledReconnect(
            sock,
            'זוהה ניתוק שקט — ה-WebSocket נסגר',
            DisconnectReason.connectionLost,
            false,
            'timeout_408'
          );
          return;
        }

        // Only consider silence when NO transport/protocol frame arrived (NEVER customer messages!)
        const sinceLastTransportMs = this.lastEventAtMs > 0 ? now - this.lastEventAtMs : 0;
        const needsProbe =
          detectedClockJump || (this.lastEventAtMs > 0 && sinceLastTransportMs > this.silentThresholdMs);

        if (needsProbe && sock) {
          const silenceSec = Math.round(sinceLastTransportMs / 1000);
          this.logLine(
            'info',
            'watchdog_probe_start',
            `reason=${detectedClockJump ? 'clock_jump' : 'transport_idle'} idleSec=${silenceSec} thresholdSec=${Math.round(this.silentThresholdMs / 1000)}`
          );

          const alive = await this.probeSocketLiveness(sock);

          // Ignore probe result if socket changed or we started disconnecting/reconnecting meanwhile
          if (this.sock !== sock || this.socketGeneration !== sockGen || this.shuttingDown || this.manualDisconnect) {
            return;
          }

          if (alive) {
            this.lastEventAtMs = Date.now();
            this.consecutiveProbeFailures = 0;
            this.logLine(
              'info',
              'watchdog_probe_ok',
              `Socket is alive after ${silenceSec}s without frames (quiet connection preserved)`
            );
          } else {
            this.consecutiveProbeFailures += 1;
            const stillOpen = isSocketTransportOpen(sock);
            this.logLine(
              'warn',
              'watchdog_probe_failed',
              `failures=${this.consecutiveProbeFailures} wsOpen=${stillOpen} idleSec=${silenceSec} clockJump=${detectedClockJump}`
            );
            logActivity({
              category: 'whatsapp',
              level: 'warning',
              title: 'בדיקת זמינות (Ping) נכשלה — מרענן חיבור WhatsApp',
              details: detectedClockJump
                ? `לאחר התעוררות מערכת (${silenceSec} שנ׳), בדיקת החיבור לא נענתה. הסשן השמור נשמר.`
                : `לא התקבל אות פרוטוקול במשך ${silenceSec} שנ׳ ובדיקת Ping נכשלה. הסשן השמור נשמר.`,
            });
            await this.triggerControlledReconnect(
              sock,
              detectedClockJump
                ? `החיבור לא הגיב לאחר השהיית מערכת (${silenceSec} שנ׳)`
                : `ניתוק שקט מאומת: בדיקת Ping נכשלה לאחר ${silenceSec} שנ׳`,
              DisconnectReason.connectionLost,
              false,
              'timeout_408'
            );
            return;
          }
        }

        // Process any due durable handoff & manager alert retries while connection is healthy
        void this.retryPendingHandoffAlerts();
        void flushPendingManagerAlerts();
        return;
      }

      // Recover automatically if stranded in error/disconnected with a saved session
      // (never auto-reconnect on manual_disconnect, qr_required, 440, 500, or 401/403/411)
      if (
        !this.nonRecoverableStop &&
        !this.reconnectTimer &&
        (this.status === 'error' || this.status === 'disconnected') &&
        this.hasSavedAuthFile() &&
        isWhatsAppManualConnectAllowed()
      ) {
        this.logLine(
          'warn',
          'watchdog_stranded_recovery',
          `status=${this.status} scheduling automatic reconnect`
        );
        this.scheduleReconnect(
          'התאוששות אוטומטית ממצב מנותק',
          null,
          false,
          'unknown_transient',
          this.baseReconnectDelayMs
        );
      }
    } catch (err: unknown) {
      const msg = sanitizeLogText(err instanceof Error ? err.message : 'watchdog error');
      this.logLine('error', 'watchdog_check_failed', msg);
    } finally {
      this.watchdogInFlight = false;
    }
  }

  private detachWsListeners(): void {
    for (const detach of this.wsDetachers) {
      try {
        detach();
      } catch {
        // Ignore
      }
    }
    this.wsDetachers = [];
  }

  private attachWsListeners(sock: WASocket, generation: number): void {
    this.detachWsListeners();
    const ws = getRawWs(sock);
    if (!ws?.on) return;

    const markAlive = () => {
      if (this.sock !== sock || this.socketGeneration !== generation) return;
      this.lastEventAtMs = Date.now();
      if (this.consecutiveProbeFailures > 0) {
        this.consecutiveProbeFailures = 0;
      }
    };

    const onWsError = (err: unknown) => {
      if (this.sock !== sock || this.socketGeneration !== generation) return;
      const msg = err instanceof Error ? err.message : String(err ?? 'ws error');
      const classified = classifyDisconnectError(null, msg);
      this.logLine('warn', 'ws_error', `category=${classified.category} msg=${msg}`);
    };

    const onWsClose = () => {
      if (this.sock !== sock || this.socketGeneration !== generation) return;
      this.logLine('warn', 'ws_close', 'Raw WebSocket close event received');
    };

    // Listen to 'frame' as well — Baileys emits 'frame' on EVERY decoded binary/IQ keepalive frame!
    const events: Array<[string, (...args: unknown[]) => void]> = [
      ['open', markAlive],
      ['ping', markAlive],
      ['pong', markAlive],
      ['message', markAlive],
      ['frame', markAlive],
      ['error', onWsError],
      ['close', onWsClose],
    ];

    for (const [ev, fn] of events) {
      ws.on(ev, fn);
      this.wsDetachers.push(() => {
        if (ws.off) ws.off(ev, fn);
        else if (ws.removeListener) ws.removeListener(ev, fn);
      });
    }
  }

  private async cleanupSocket(targetSock?: WASocket | null): Promise<void> {
    if (targetSock && this.sock && this.sock !== targetSock) {
      return;
    }

    // Bump generation immediately so any in-flight events/probes for the dying socket become no-ops
    this.socketGeneration += 1;
    this.detachWsListeners();
    void this.typingPresence.clearAll();

    const sockToClose = this.sock;
    this.sock = null;

    if (sockToClose) {
      try {
        sockToClose.ev.removeAllListeners('connection.update');
        sockToClose.ev.removeAllListeners('creds.update');
        sockToClose.ev.removeAllListeners('messages.upsert');
        sockToClose.end(undefined);
      } catch {
        // Ignore teardown errors
      }
    }

    // Always wait for any in-flight creds write before closing SQLite auth DB!
    try {
      await this.credsWriteChain;
    } catch {
      // Already logged
    }

    const closeFn = this.authClose;
    this.authClose = null;
    if (closeFn) {
      try {
        closeFn();
      } catch {
        // Ignore close errors
      }
    }
  }

  private async triggerControlledReconnect(
    sourceSock: WASocket | null,
    reason: string,
    code: number | null,
    immediate: boolean,
    category: DisconnectCategory = 'unknown_transient'
  ): Promise<void> {
    if (sourceSock && this.sock !== sourceSock) return;
    if (this.manualDisconnect || this.shuttingDown || this.nonRecoverableStop) return;
    if (this.reconnectInFlight) {
      return this.reconnectInFlight;
    }

    const task = (async () => {
      if (!this.disconnectedSinceMs) {
        this.disconnectedSinceMs = Date.now();
      }
      recordWaDisconnectEvent(reason, code, true);
      await this.cleanupSocket(sourceSock);
      if (this.manualDisconnect || this.shuttingDown || this.nonRecoverableStop) return;
      this.scheduleReconnect(reason, code, immediate, category);
    })().finally(() => {
      this.reconnectInFlight = null;
    });

    this.reconnectInFlight = task;
    return task;
  }

  private scheduleReconnect(
    reason: string,
    code: number | null,
    immediate: boolean,
    category: DisconnectCategory = 'unknown_transient',
    floorMs?: number
  ): void {
    if (this.manualDisconnect || this.shuttingDown || this.nonRecoverableStop) {
      this.logLine('info', 'reconnect_skipped', 'manual disconnect, shutdown, or non-recoverable stop active');
      return;
    }
    if (this.reconnectTimer) {
      this.logLine(
        'info',
        'reconnect_already_scheduled',
        `attempt=${this.reconnectAttempts} nextDelay=${this.lastReconnectDelayMs ?? 'unknown'}ms`
      );
      return; // Single timer guarantee — no competing reconnect timers
    }

    if (!this.disconnectedSinceMs) {
      this.disconnectedSinceMs = Date.now();
    }

    // Dampen repeated 515 Restart Required loops into exponential backoff
    let useImmediate = immediate;
    if (category === 'restart_required') {
      this.consecutiveRestartRequiredCount += 1;
      if (this.consecutiveRestartRequiredCount > RESTART_REQUIRED_FAST_LIMIT) {
        useImmediate = false;
        this.logLine(
          'warn',
          'restart_required_loop_dampened',
          `consecutive515=${this.consecutiveRestartRequiredCount} switching to exponential backoff`
        );
      }
    } else {
      this.consecutiveRestartRequiredCount = 0;
    }

    this.reconnectAttempts += 1;
    const delayMs = this.computeDelay(this.reconnectAttempts, useImmediate, floorMs);
    this.lastReconnectDelayMs = delayMs;

    this.setState({
      status: 'reconnecting',
      qrCodeDataUrl: null,
      connectedPhone: null,
      connectedName: null,
      lastError: null,
    });

    this.logLine(
      'warn',
      'reconnect_scheduled',
      `attempt=${this.reconnectAttempts} category=${category} code=${code ?? 'none'} delay=${delayMs}ms immediate=${useImmediate} reason=${reason}`
    );

    logActivity({
      category: 'whatsapp',
      level: 'warning',
      title: `החיבור נסגר — מתוזמן חיבור מחדש אוטומטי (ניסיון ${this.reconnectAttempts})`,
      details: `[${category}] ${reason} · ממתין ${(delayMs / 1000).toFixed(1)} שנ׳ (הסשן השמור נשמר).`,
    });

    // Alert managers on persistent outage (downtime >= 90s or >= 3 consecutive retries)
    // instead of spamming on every brief self-healing transient Stream/network drop.
    const downtimeSecNow = this.disconnectedSinceMs
      ? Math.max(0, Math.round((Date.now() - this.disconnectedSinceMs) / 1000))
      : 0;
    if (this.reconnectAttempts >= 3 || downtimeSecNow >= 90) {
      reportSystemFault({
        alertKey: 'wa_disconnected',
        title: 'ניתוק מתמשך מחיבור WhatsApp',
        detail: `${reason} (ניסיון ${this.reconnectAttempts}, משך ניתוק: ${downtimeSecNow} שנ׳). המערכת ממשיכה לנסות להתחבר אוטומטית עם הסשן השמור.`,
        severity: downtimeSecNow >= 300 || this.reconnectAttempts >= this.highReconnectAlertThreshold ? 'critical' : 'warning',
      });
    }

    // Escalate to managers after threshold failures while continuing controlled retries
    if (
      this.reconnectAttempts === this.highReconnectAlertThreshold ||
      (this.reconnectAttempts > this.highReconnectAlertThreshold &&
        (this.reconnectAttempts - this.highReconnectAlertThreshold) % 10 === 0)
    ) {
      const downtimeSec = this.disconnectedSinceMs
        ? Math.max(0, Math.round((Date.now() - this.disconnectedSinceMs) / 1000))
        : 0;
      const alertDetail = `כשל ב-${this.reconnectAttempts} ניסיונות חיבור חוזר ברצף (${downtimeSec} שנ׳). סיבה אחרונה: [${category}] ${reason}. המערכת ממשיכה לנסות להתחבר אוטומטית עם הסשן השמור.`;
      void this.dispatchOperationalAlert(
        'wa_reconnect_repeated_failures',
        `קושי בחיבור מחדש ל-WhatsApp (${this.reconnectAttempts} ניסיונות)`,
        alertDetail
      );
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (
        this.manualDisconnect ||
        this.shuttingDown ||
        this.nonRecoverableStop ||
        this.connectInFlight ||
        this.reconnectInFlight
      ) {
        return;
      }
      void this.connect().catch((err: unknown) => {
        const msg = sanitizeLogText(err instanceof Error ? err.message : 'reconnect failed');
        this.logLine('error', 'reconnect_connect_error', msg);
      });
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private bumpEpoch(conversationId: string): number {
    const next = (this.conversationEpochs.get(conversationId) ?? 0) + 1;
    this.conversationEpochs.set(conversationId, next);
    return next;
  }

  cancelPendingBotWork(conversationIdOrPhone: string, reason = 'בוטל על ידי נציג אנושי'): void {
    const targetNorm = normalizePhoneNumber(conversationIdOrPhone);

    for (const [convId, batch] of this.pendingBatches.entries()) {
      const matches =
        convId === conversationIdOrPhone ||
        (targetNorm && normalizePhoneNumber(batch.phone) === targetNorm);
      if (matches) {
        if (batch.timer) clearTimeout(batch.timer);
        this.pendingBatches.delete(convId);
        this.bumpEpoch(convId);
        const terminalStatus: 'skipped_manual' | 'skipped_blocked' | 'skipped_inactive' | 'processed' =
          /אנושי|נציג|השתלטות/.test(reason)
            ? 'skipped_manual'
            : /חסום|חסימה/.test(reason)
              ? 'skipped_blocked'
              : /כבוי/.test(reason)
                ? 'skipped_inactive'
                : 'processed';
        this.setBatchMessagesStatus(batch.items, terminalStatus, { error: reason });
        const cancelledMetrics: AutoReplyPerformanceMetrics = {
          receivedAtMs: batch.items[0]?.receivedAtMs ?? Date.now(),
          batchWaitMs: 0,
          queueWaitMs: 0,
          dbReadMs: 0,
          contextBuildMs: 0,
          geminiMs: 0,
          dbWriteMs: 0,
          whatsappSendMs: 0,
          totalProcessMs: 0,
          endToEndMs: Date.now() - (batch.items[0]?.receivedAtMs ?? Date.now()),
          withinTarget3s: true,
          responseSource: 'skipped',
          modelUsed: 'none',
          retryCount: 0,
          skippedReason: reason,
        };
        for (const resolveFn of batch.completionResolvers) {
          resolveFn(cancelledMetrics);
        }
      }
    }

    for (const [convId, controller] of this.activeAbortControllers.entries()) {
      const matches =
        convId === conversationIdOrPhone ||
        (targetNorm && extractPhoneFromJid(convId) === targetNorm);
      if (matches) {
        this.bumpEpoch(convId);
        controller.abort(); // No args so AbortError detection always works
        this.activeAbortControllers.delete(convId);
        if (this.typingPresence.isActive(convId)) {
          void this.typingPresence.stop(convId);
        }
      }
    }

    if (this.typingPresence.isActive(conversationIdOrPhone)) {
      void this.typingPresence.stop(conversationIdOrPhone);
    }

    this.bumpEpoch(conversationIdOrPhone);
  }

  async restoreIfPaired(): Promise<void> {
    if (this.shuttingDown) return;

    const meta = getWaConnectionMeta();
    if (meta.manualDisconnect) {
      this.manualDisconnect = true;
      this.setState({
        status: 'manual_disconnect',
        qrCodeDataUrl: null,
        connectedPhone: null,
        connectedName: null,
        lastError: null,
      });
      this.logLine('info', 'restore_skipped_manual_disconnect', 'Persisted manual_disconnect=true');
      return;
    }

    if (!this.hasSavedAuthFile()) {
      this.setState({ status: 'disconnected' });
      return;
    }

    let authToClose: (() => void) | null = null;
    try {
      const auth = await this.deps.createAuth(this.authDbPath);
      authToClose = auth.close;
      const isPaired = Boolean(auth.state.creds?.me?.id);
      auth.close();
      authToClose = null;
      if (isPaired) {
        this.logLine('info', 'restore_paired_session', 'Starting automatic reconnect from saved session');
        logActivity({
          category: 'whatsapp',
          level: 'info',
          title: 'נמצאו פרטי חיבור שמורים — משחזר חיבור WhatsApp',
          details: 'הסשן השמור נשמר במלואו (ללא צורך בסריקת QR).',
        });
        await this.connect();
      } else {
        this.setState({ status: 'disconnected' });
      }
    } catch (err: unknown) {
      if (authToClose) {
        try {
          authToClose();
        } catch {
          // Ignore close errors
        }
      }
      const rawMsg = err instanceof Error ? err.message : 'שגיאה בבדיקת סשן שמור';
      const errCode = (err as NodeJS.ErrnoException | undefined)?.code;
      const classified = classifyDisconnectError(null, [errCode, rawMsg].filter(Boolean).join(' '));
      const msg = sanitizeLogText(rawMsg);
      this.logLine('error', 'restore_failed', `category=${classified.category} msg=${msg}`);
      this.setState({ status: 'error', lastError: msg });
      logActivity({
        category: 'error',
        level: 'error',
        title: 'כשל בשחזור חיבור WhatsApp שמור',
        details: msg,
      });
      // If a transient error or fast PM2 restart blocked boot restore, keep trying safely with saved session
      if (
        !this.manualDisconnect &&
        !this.shuttingDown &&
        !this.nonRecoverableStop &&
        this.hasSavedAuthFile() &&
        isWhatsAppManualConnectAllowed()
      ) {
        this.startWatchdog();
        this.scheduleReconnect(
          classified.reasonHebrew,
          classified.code,
          false,
          classified.category,
          classified.delayFloorMs
        );
      }
    }
  }

  private isPidAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (err: unknown) {
      return (err as NodeJS.ErrnoException)?.code === 'EPERM';
    }
  }

  private acquireInstanceLock(): void {
    ensureDataDirectory();
    const lockPath = this.authDbPath === WA_AUTH_DB_PATH
      ? WA_LOCK_FILE_PATH
      : path.join(path.dirname(this.authDbPath), 'wa_instance.lock');

    if (fs.existsSync(lockPath)) {
      try {
        const raw = fs.readFileSync(lockPath, 'utf8');
        const existing = JSON.parse(raw) as { pid?: number; startedAt?: string };
        if (existing.pid && existing.pid !== process.pid && this.isPidAlive(existing.pid)) {
          throw new Error(
            `קיים כבר תהליך WhatsApp פעיל (PID ${existing.pid}) על אותה תיקיית DATA_DIR. כדי למנוע התנגשות וניתוק, חיבור כפול נחסם.`
          );
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.message.includes('חיבור כפול נחסם')) {
          throw err;
        }
        // Corrupted/stale lock file — safe to overwrite
      }
    }

    fs.writeFileSync(
      lockPath,
      JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
      { encoding: 'utf8', mode: 0o600 }
    );
  }

  private releaseInstanceLock(): void {
    const lockPath = this.authDbPath === WA_AUTH_DB_PATH
      ? WA_LOCK_FILE_PATH
      : path.join(path.dirname(this.authDbPath), 'wa_instance.lock');
    try {
      if (!fs.existsSync(lockPath)) return;
      const raw = fs.readFileSync(lockPath, 'utf8');
      const existing = JSON.parse(raw) as { pid?: number };
      if (!existing.pid || existing.pid === process.pid) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      // Ignore lock cleanup errors
    }
  }

  async connect(): Promise<WhatsAppState> {
    if (this.shuttingDown) {
      return this.getState();
    }
    if (!isWhatsAppManualConnectAllowed()) {
      throw new Error(
        'חיבור WhatsApp מושבת בסביבה זו (WHATSAPP_AUTO_START=false). כדי למנוע שני חיבורים במקביל, יש להפעיל WhatsApp רק בשרת הייצור או להגדיר WHATSAPP_ALLOW_MANUAL_CONNECT=true במפורש.'
      );
    }
    if (this.connectInFlight) {
      return this.connectInFlight;
    }
    if (this.status === 'connected' && isSocketTransportOpen(this.sock)) {
      return this.getState();
    }
    if (this.status === 'qr_required' && this.qrCodeDataUrl && this.sock && !this.manualDisconnect) {
      return this.getState();
    }

    this.acquireInstanceLock();
    this.manualDisconnect = false;
    this.nonRecoverableStop = false;
    updateWaConnectionMeta({ manualDisconnect: false });

    this.connectInFlight = this.performConnect().finally(() => {
      this.connectInFlight = null;
    });
    return this.connectInFlight;
  }

  private async resolveWaVersionSafely(): Promise<[number, number, number] | undefined> {
    try {
      const fetched = await withTimeout(
        this.deps.getVersion(),
        this.versionTimeoutMs,
        'WA_FETCH_VERSION'
      );
      if (fetched) {
        this.cachedWaVersion = fetched;
      }
      return fetched ?? this.cachedWaVersion;
    } catch (err: unknown) {
      const msg = sanitizeLogText(err instanceof Error ? err.message : 'version lookup failed');
      this.logLine(
        'warn',
        'version_fetch_skipped',
        `using=${this.cachedWaVersion ? this.cachedWaVersion.join('.') : 'bundled'} err=${msg}`
      );
      return this.cachedWaVersion;
    }
  }

  private async performConnect(): Promise<WhatsAppState> {
    ensureDataDirectory();
    this.clearReconnectTimer();
    await this.cleanupSocket();

    this.setState({
      status: 'reconnecting',
      qrCodeDataUrl: null,
      lastError: null,
    });

    this.logLine('info', 'connect_start', `attempt=${this.reconnectAttempts}`);
    logActivity({
      category: 'whatsapp',
      level: 'info',
      title: 'מאתחל חיבור WhatsApp Web',
      details: this.reconnectAttempts > 0 ? `ניסיון התחברות מחדש ${this.reconnectAttempts}` : null,
    });

    try {
      // Fetch/cache WA version BEFORE opening SQLite auth DB so DNS outages never stall with open DB handles
      const version = await this.resolveWaVersionSafely();

      const auth = await this.deps.createAuth(this.authDbPath);
      this.authClose = auth.close;

      try {
        if (fs.existsSync(this.authDbPath)) {
          fs.chmodSync(this.authDbPath, 0o600);
        }
      } catch {
        // Ignore unsupported chmod
      }

      const generation = ++this.socketGeneration;
      const sock = this.deps.createSocket({
        ...(version ? { version } : {}),
        auth: auth.state,
        logger: baileysLogger,
        browser: Browsers.ubuntu('Chrome'),
        keepAliveIntervalMs: KEEP_ALIVE_INTERVAL_MS,
        connectTimeoutMs: CONNECT_TIMEOUT_MS,
        defaultQueryTimeoutMs: DEFAULT_QUERY_TIMEOUT_MS,
        retryRequestDelayMs: 1500,
        markOnlineOnConnect: false,
        syncFullHistory: false,
        generateHighQualityLinkPreview: false,
      });

      this.sock = sock;
      this.lastEventAtMs = Date.now();
      this.consecutiveProbeFailures = 0;
      this.attachWsListeners(sock, generation);
      this.startWatchdog();

      sock.ev.on('creds.update', () => {
        if (this.sock !== sock || this.socketGeneration !== generation) return;
        this.lastEventAtMs = Date.now();
        this.credsWriteChain = this.credsWriteChain
          .then(async () => {
            await auth.saveCreds();
            this.logLine('info', 'creds_updated', 'Session credentials persisted');
          })
          .catch((err: unknown) => {
            const msg = sanitizeLogText(
              err instanceof Error ? err.message : 'שגיאה בשמירת פרטי חיבור'
            );
            this.logLine('error', 'creds_update_failed', msg);
            logActivity({
              category: 'error',
              level: 'error',
              title: 'שגיאה בשמירת פרטי אימות WhatsApp',
              details: msg,
            });
          });
      });

      sock.ev.on('connection.update', async (update) => {
        if (this.sock !== sock || this.socketGeneration !== generation) {
          this.logLine('info', 'stale_socket_event_ignored', 'Ignoring connection.update from old socket');
          return;
        }
        this.lastEventAtMs = Date.now();
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          // Never allow a late QR update to overwrite an already open authenticated socket
          if (this.status === 'connected' && isSocketTransportOpen(sock)) {
            this.logLine('info', 'late_qr_ignored', 'Ignoring QR update while socket is already connected');
            return;
          }
          try {
            const qrCodeDataUrl = await this.deps.renderQr(qr);
            if (this.sock !== sock || this.socketGeneration !== generation) return;
            if (this.status === 'connected' && isSocketTransportOpen(sock)) return;
            this.reconnectAttempts = 0;
            this.consecutiveRestartRequiredCount = 0;
            this.setState({
              status: 'qr_required',
              qrCodeDataUrl,
              connectedPhone: null,
              connectedName: null,
              lastError: null,
            });
            this.logLine('info', 'qr_generated', 'Waiting for phone QR scan');
            logActivity({
              category: 'whatsapp',
              level: 'info',
              title: 'נוצר קוד QR חדש לחיבור WhatsApp',
              details: 'ממתין לסריקה ממכשיר הטלפון.',
            });
          } catch (err: unknown) {
            const msg = sanitizeLogText(
              err instanceof Error ? err.message : 'שגיאה ביצירת תמונת QR'
            );
            this.setState({
              status: 'error',
              qrCodeDataUrl: null,
              lastError: msg,
            });
          }
        }

        if (connection === 'open') {
          if (this.sock !== sock || this.socketGeneration !== generation) return;
          // Verify actual open socket state before claiming Connected!
          if (!isSocketTransportOpen(sock)) {
            this.logLine(
              'warn',
              'connection_open_not_verified',
              'Received connection=open while socket transport is not open yet; deferring connected state'
            );
            return;
          }

          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          const attemptsBeforeOpen = this.reconnectAttempts;
          const downtimeSec = this.disconnectedSinceMs
            ? Math.max(0, Math.round((nowMs - this.disconnectedSinceMs) / 1000))
            : 0;
          const wasReconnect = this.everConnectedThisRun || attemptsBeforeOpen > 0;
          this.everConnectedThisRun = true;
          this.connectedSinceMs = nowMs;
          this.disconnectedSinceMs = 0;
          this.reconnectAttempts = 0;
          this.consecutiveRestartRequiredCount = 0;
          this.consecutiveProbeFailures = 0;
          this.nonRecoverableStop = false;
          this.lastReconnectDelayMs = null;
          this.clearReconnectTimer();

          const phone = extractPhoneFromJid(sock.user?.id);
          const name = sock.user?.name || null;

          updateWaConnectionMeta({
            manualDisconnect: false,
            lastConnectedAt: nowIso,
            ...(wasReconnect ? { lastReconnectedAt: nowIso } : {}),
          });

          this.setState({
            status: 'connected',
            qrCodeDataUrl: null,
            connectedPhone: phone || null,
            connectedName: name,
            lastError: null,
          });

          this.logLine(
            'info',
            wasReconnect ? 'connection_reopened' : 'connection_open',
            `Authenticated and verified open | attempts=${attemptsBeforeOpen} downtimeSec=${downtimeSec}`
          );
          logActivity({
            category: 'whatsapp',
            level: 'info',
            title: wasReconnect
              ? 'חיבור WhatsApp שוחזר ואומת בהצלחה'
              : 'WhatsApp מחובר ומאומת בהצלחה',
            details: [
              phone ? `מספר מחובר: ${phone}` : null,
              wasReconnect ? `לאחר ${attemptsBeforeOpen} ניסיונות (${downtimeSec} שנ׳)` : null,
            ]
              .filter(Boolean)
              .join(' · ') || null,
          });

          // Recover any fresh unfinished messages saved before a crash or transient disconnect
          void this.recoverUnfinishedMessages();
          // Flush any pending human handoff & manager alerts immediately upon reconnect
          void this.retryPendingHandoffAlerts(undefined, { ignoreBackoff: true });
          resolveSystemFault({
            alertKey: 'wa_disconnected',
            title: 'חיבור WhatsApp',
            detail: phone ? `החיבור חזר ופועל (${phone}).` : 'החיבור חזר ופועל.',
          });
          resolveSystemFault({
            alertKey: 'wa_reconnect_repeated_failures',
            title: 'התאוששות מחיבור חוזר',
            detail: phone
              ? `החיבור שוחזר בהצלחה (${phone}) לאחר ${attemptsBeforeOpen} ניסיונות.`
              : `החיבור שוחזר בהצלחה לאחר ${attemptsBeforeOpen} ניסיונות.`,
          });
          void flushPendingManagerAlerts(undefined, { ignoreBackoff: true });
        }

        if (connection === 'close') {
          if (this.sock !== sock || this.socketGeneration !== generation) return;
          if (this.reconnectInFlight) return;

          const closeTask = (async () => {
            const boomError = lastDisconnect?.error as
              | { output?: { statusCode?: number }; message?: string; code?: string }
              | undefined;
            const statusCode = boomError?.output?.statusCode;
            const rawMessage = [boomError?.code, boomError?.message].filter(Boolean).join(' ');
            const classified = classifyDisconnectError(statusCode, rawMessage);

            this.logLine(
              'warn',
              'connection_close',
              `category=${classified.category} code=${classified.code ?? 'none'} recoverable=${classified.recoverable} reason=${classified.reasonHebrew}`
            );

            await this.cleanupSocket(sock);

            if (this.shuttingDown) {
              return;
            }

            if (this.manualDisconnect) {
              this.connectedSinceMs = 0;
              recordWaDisconnectEvent('ניתוק ידני על ידי המנהל', classified.code, false);
              this.setState({
                status: 'manual_disconnect',
                qrCodeDataUrl: null,
                connectedPhone: null,
                connectedName: null,
                lastError: null,
              });
              return;
            }

            this.connectedSinceMs = 0;
            if (!this.disconnectedSinceMs) {
              this.disconnectedSinceMs = Date.now();
            }
            recordWaDisconnectEvent(classified.reasonHebrew, classified.code, true);

            // Non-recoverable auth logout / mismatch -> require fresh QR, DO NOT auto-reconnect loop or wipe wa_auth.db!
            if (classified.requiresQr) {
              this.nonRecoverableStop = true;
              this.reconnectAttempts = 0;
              this.consecutiveRestartRequiredCount = 0;
              this.setState({
                status: 'qr_required',
                qrCodeDataUrl: null,
                connectedPhone: null,
                connectedName: null,
                lastError:
                  'המכשיר נותק מחשבון הוואטסאפ או דורש אימות מחדש. יש לבטל קישור/להתחבר ולסרוק QR מחדש.',
              });
              logActivity({
                category: 'whatsapp',
                level: 'warning',
                title: 'נדרשת סריקת QR מחדש ל-WhatsApp',
                details: classified.reasonHebrew,
              });
              void this.dispatchOperationalAlert(
                'wa_qr_required',
                'נדרשת סריקת QR חדשה לחיבור WhatsApp',
                `${classified.reasonHebrew} — לא ניתן לחדש חיבור אוטומטית.`
              );
              return;
            }

            // Another WhatsApp session replaced this one -> DO NOT fight in a reconnect loop!
            if (classified.category === 'connection_replaced') {
              this.nonRecoverableStop = true;
              this.reconnectAttempts = 0;
              this.consecutiveRestartRequiredCount = 0;
              this.setState({
                status: 'disconnected',
                qrCodeDataUrl: null,
                connectedPhone: null,
                connectedName: null,
                lastError:
                  'חיבור WhatsApp אחר החליף את הסשן הפעיל (440). כדי למנוע התנגשות, החיבור האוטומטי הופסק.',
              });
              logActivity({
                category: 'whatsapp',
                level: 'warning',
                title: 'חיבור WhatsApp הוחלף על ידי סשן אחר (440)',
                details: 'החיבור האוטומטי הושהה למניעת לולאת ניתוקים.',
              });
              void this.dispatchOperationalAlert(
                'wa_connection_replaced',
                'החיבור הוחלף על ידי סשן WhatsApp אחר (440)',
                'החיבור האוטומטי נעצר למניעת התנגשות.'
              );
              return;
            }

            // Corrupted session -> stop loop and surface explicit diagnostic (never auto-wipe silently)
            if (classified.category === 'bad_session') {
              this.nonRecoverableStop = true;
              this.reconnectAttempts = 0;
              this.consecutiveRestartRequiredCount = 0;
              this.setState({
                status: 'error',
                qrCodeDataUrl: null,
                connectedPhone: null,
                connectedName: null,
                lastError:
                  'זוהתה תקלה בקובץ הסשן (500). לחץ על "בטל קישור ונקה סשן" ואז סרוק QR מחדש.',
              });
              logActivity({
                category: 'error',
                level: 'error',
                title: 'שגיאת סשן WhatsApp (500)',
                details: classified.reasonHebrew,
              });
              void this.dispatchOperationalAlert(
                'wa_bad_session',
                'תקלה בקובץ סשן WhatsApp (500)',
                'נדרשת התערבות מנהל וניקוי/חיבור מחדש.'
              );
              return;
            }

            // All transient disconnects (408, 515, DNS/ENOTFOUND, stream errored out, 428, 503, network drop):
            // Persistent Exponential Backoff + Jitter keeping saved session intact!
            if (classified.reportImmediateFault) {
              reportSystemFault({
                alertKey: 'wa_disconnected',
                title: 'ניתוק מחיבור WhatsApp',
                detail: classified.reasonHebrew,
                severity: 'warning',
              });
            }
            this.scheduleReconnect(
              classified.reasonHebrew,
              classified.code,
              classified.immediateEligible,
              classified.category,
              classified.delayFloorMs
            );
          })().finally(() => {
            this.reconnectInFlight = null;
          });

          this.reconnectInFlight = closeTask;
          await closeTask;
        }
      });

      sock.ev.on('messages.upsert', async (event) => {
        if (this.sock !== sock || this.socketGeneration !== generation) return;
        this.lastEventAtMs = Date.now();

        const isNotify = event.type === 'notify';
        const isAppend = event.type === 'append';
        if (!isNotify && !isAppend) return;

        const nowMs = Date.now();
        for (const msg of event.messages) {
          try {
            if (isAppend) {
              // Catch-up only for very fresh inbound messages delivered during brief reconnects
              const msgTsMs = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : 0;
              if (!msgTsMs || nowMs - msgTsMs > APPEND_CATCHUP_WINDOW_MS) {
                continue;
              }
              if (msg.key.fromMe) {
                continue;
              }
            }
            this.enqueueIncomingMessage(msg, nowMs);
          } catch (err: unknown) {
            const msgErr = sanitizeLogText(
              err instanceof Error ? err.message : 'שגיאה בקליטת הודעה'
            );
            this.logLine('error', 'messages_upsert_item_error', msgErr);
            logActivity({
              category: 'error',
              level: 'error',
              title: 'שגיאה בעיבוד הודעה נכנסת (המאזין ממשיך לפעול)',
              details: msgErr,
            });
          }
        }
      });

      return this.getState();
    } catch (err: unknown) {
      await this.cleanupSocket();
      const rawErr = err instanceof Error ? err.message : 'שגיאה באתחול חיבור WhatsApp Web';
      const errCode = (err as NodeJS.ErrnoException | undefined)?.code;
      const classified = classifyDisconnectError(null, [errCode, rawErr].filter(Boolean).join(' '));
      const message = sanitizeLogText(rawErr);
      this.logLine('error', 'connect_failed', `category=${classified.category} msg=${message}`);
      this.connectedSinceMs = 0;
      if (!this.manualDisconnect && !this.shuttingDown && !this.nonRecoverableStop && this.hasSavedAuthFile()) {
        if (!this.disconnectedSinceMs) {
          this.disconnectedSinceMs = Date.now();
        }
        if (classified.reportImmediateFault) {
          reportSystemFault({
            alertKey: 'wa_disconnected',
            title: 'כשל באתחול חיבור WhatsApp',
            detail: classified.reasonHebrew,
            severity: 'warning',
          });
        }
        this.scheduleReconnect(
          classified.reasonHebrew,
          classified.code,
          false,
          classified.category,
          classified.delayFloorMs
        );
        return this.getState();
      }
      this.releaseInstanceLock();
      this.setState({
        status: 'error',
        qrCodeDataUrl: null,
        connectedPhone: null,
        connectedName: null,
        lastError: message,
      });
      logActivity({
        category: 'error',
        level: 'error',
        title: 'שגיאה באתחול חיבור WhatsApp',
        details: message,
      });
      return this.getState();
    }
  }

  /**
   * Intentional admin disconnect:
   * - Stops auto-reconnect & watchdog
   * - Persists manual_disconnect=1 so restarts respect admin choice
   * - PRESERVES wa_auth.db so clicking Connect later resumes without QR scan!
   */
  async disconnect(): Promise<WhatsAppState> {
    this.manualDisconnect = true;
    this.nonRecoverableStop = false;
    this.clearReconnectTimer();
    this.stopWatchdog();
    this.reconnectAttempts = 0;
    this.consecutiveRestartRequiredCount = 0;
    this.consecutiveProbeFailures = 0;
    this.connectedSinceMs = 0;
    this.disconnectedSinceMs = 0;

    updateWaConnectionMeta({
      manualDisconnect: true,
      lastDisconnectedAt: new Date().toISOString(),
      lastDisconnectReason: 'ניתוק ידני על ידי המנהל (הסשן נשמר)',
      lastDisconnectCode: null,
    });

    await this.cleanupSocket();
    this.releaseInstanceLock();

    this.setState({
      status: 'manual_disconnect',
      qrCodeDataUrl: null,
      connectedPhone: null,
      connectedName: null,
      lastError: null,
    });

    this.logLine('info', 'manual_disconnect', 'Disconnected cleanly; saved session preserved');
    logActivity({
      category: 'whatsapp',
      level: 'info',
      title: 'חיבור WhatsApp נותק ידנית (הסשן נשמר לחיבור מהיר חוזר)',
      details: 'לא יבוצע חיבור מחדש אוטומטי עד ללחיצה על "התחבר לוואטסאפ".',
    });

    return this.getState();
  }

  /**
   * Explicit destructive unpair: logs out from WhatsApp and removes wa_auth.db
   * so admin can pair a completely new phone/QR.
   */
  async logoutAndResetSession(): Promise<WhatsAppState> {
    this.manualDisconnect = true;
    this.nonRecoverableStop = false;
    this.clearReconnectTimer();
    this.stopWatchdog();
    this.reconnectAttempts = 0;
    this.consecutiveRestartRequiredCount = 0;
    this.consecutiveProbeFailures = 0;
    this.connectedSinceMs = 0;
    this.disconnectedSinceMs = 0;

    updateWaConnectionMeta({
      manualDisconnect: true,
      lastDisconnectedAt: new Date().toISOString(),
      lastDisconnectReason: 'ביטול קישור ומחיקת סשן על ידי המנהל',
      lastDisconnectCode: DisconnectReason.loggedOut,
    });

    const activeSock = this.sock;
    if (activeSock) {
      try {
        await withTimeout(activeSock.logout(), 5000, 'WA_LOGOUT');
      } catch {
        // Proceed with cleanup even if logout network call fails
      }
    }

    await this.cleanupSocket();
    removeAuthDatabaseFiles(this.authDbPath);

    this.setState({
      status: 'disconnected',
      qrCodeDataUrl: null,
      connectedPhone: null,
      connectedName: null,
      lastError: null,
    });

    this.logLine('info', 'explicit_unpair', 'Logged out and auth DB cleared by admin');
    logActivity({
      category: 'whatsapp',
      level: 'info',
      title: 'קישור WhatsApp בוטל ופרטי הסשן נוקו',
      details: 'כדי להתחבר מחדש יש לסרוק קוד QR חדש.',
    });

    return this.getState();
  }

  /**
   * Graceful shutdown on SIGTERM/SIGINT: clears timers & closes socket cleanly
   * WITHOUT wiping wa_auth.db or setting manual_disconnect=true.
   */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.clearReconnectTimer();
    this.stopWatchdog();
    for (const [convId, batch] of this.pendingBatches.entries()) {
      if (batch.timer) clearTimeout(batch.timer);
      this.pendingBatches.delete(convId);
    }
    this.logLine('info', 'server_shutdown', 'Closing WhatsApp socket gracefully');
    await this.cleanupSocket();
    this.releaseInstanceLock();
  }

  private getLiveTransport(): WhatsAppTransport | null {
    const sock = this.sock;
    if (!sock || this.status !== 'connected' || !isSocketTransportOpen(sock)) {
      return null;
    }
    return {
      ownJid: sock.user?.id,
      sendText: async (jid: string, text: string) => {
        return withTimeout(
          sock.sendMessage(jid, { text }),
          this.sendTimeoutMs,
          'WA_SEND_MESSAGE'
        );
      },
      sendImage: async (jid, image, options) => {
        return withTimeout(
          sock.sendMessage(jid, {
            image,
            mimetype: options.mimetype,
            ...(options.caption ? { caption: options.caption } : {}),
            ...(options.fileName ? { fileName: options.fileName } : {}),
          }),
          Math.max(this.sendTimeoutMs, 15_000),
          'WA_SEND_IMAGE'
        );
      },
      sendPresence: async (jid: string, presence: 'composing' | 'paused') => {
        if (typeof sock.sendPresenceUpdate !== 'function') return;
        await withTimeout(
          sock.sendPresenceUpdate(presence, jid),
          2500,
          'WA_SEND_PRESENCE'
        );
      },
      downloadAudio: async (msg: WAMessage) => {
        const result = await withTimeout(
          downloadMediaMessage(
            msg,
            'buffer',
            {},
            {
              reuploadRequest: sock.updateMediaMessage,
              logger: silentMediaLogger,
            }
          ),
          12_000,
          'WA_DOWNLOAD_AUDIO'
        );
        return Buffer.isBuffer(result) ? result : Buffer.from(result);
      },
    };
  }

  private enqueueIncomingMessage(msg: WAMessage, receivedAtMs = Date.now()): void {
    const remoteJid = msg.key.remoteJid;
    const waMessageId = msg.key.id;
    if (!remoteJid || !waMessageId) return;

    // Pre-check BEFORE aborting any in-flight reply so duplicates, fromMe echoes,
    // groups, broadcasts, or ignored events never cancel a legitimate bot response!
    if (
      msg.key.fromMe ||
      remoteJid === 'status@broadcast' ||
      remoteJid.endsWith('@g.us') ||
      remoteJid.endsWith('@newsletter')
    ) {
      return;
    }

    if (this.inFlightMessageIds.has(waMessageId) || hasProcessedWaMessage(waMessageId)) {
      return;
    }

    const preClassified = classifyIncomingMessage(msg);
    if (preClassified.kind === 'ignore') return;

    const isPotentialAdminCommand =
      preClassified.kind === 'text' && preClassified.text.trim().startsWith('!');
    if (!isPotentialAdminCommand) {
      const inFlightController = this.activeAbortControllers.get(remoteJid);
      if (inFlightController) {
        this.bumpEpoch(remoteJid);
        inFlightController.abort();
        this.activeAbortControllers.delete(remoteJid);
      }
    }

    void this.ingestAndBatchMessage(msg, receivedAtMs).catch((err: unknown) => {
      const message = sanitizeLogText(
        err instanceof Error ? err.message : 'שגיאה בקליטת הודעה נכנסת'
      );
      this.logLine('error', 'ingest_error', message);
      logActivity({
        category: 'error',
        level: 'error',
        title: 'שגיאה בקליטת הודעה נכנסת',
        details: message,
        conversationId: remoteJid,
      });
    });
  }

  private async ingestAndBatchMessage(
    msg: WAMessage,
    receivedAtMs: number,
    overrideTransport?: WhatsAppTransport
  ): Promise<AutoReplyPerformanceMetrics | void> {
    const remoteJid = msg.key.remoteJid;
    const waMessageId = msg.key.id;
    if (!remoteJid || !waMessageId) return;

    if (this.inFlightMessageIds.has(waMessageId) || hasProcessedWaMessage(waMessageId)) {
      return;
    }
    this.inFlightMessageIds.add(waMessageId);
    try {
      return await this.ingestAndBatchMessageInner(msg, receivedAtMs, overrideTransport);
    } finally {
      this.inFlightMessageIds.delete(waMessageId);
    }
  }

  private async ingestAndBatchMessageInner(
    msg: WAMessage,
    receivedAtMs: number,
    overrideTransport?: WhatsAppTransport
  ): Promise<AutoReplyPerformanceMetrics | void> {
    const remoteJid = msg.key.remoteJid;
    const waMessageId = msg.key.id;
    if (!remoteJid || !waMessageId) return;

    const transport = overrideTransport ?? this.getLiveTransport();
    const ownPhone = extractPhoneFromJid(transport?.ownJid ?? this.sock?.user?.id);
    const phoneJid =
      remoteJid.endsWith('@lid') && msg.key.remoteJidAlt
        ? msg.key.remoteJidAlt
        : remoteJid;
    const phone = extractPhoneFromJid(phoneJid);

    if (
      msg.key.fromMe ||
      (ownPhone && phone && phone === ownPhone) ||
      remoteJid === 'status@broadcast' ||
      remoteJid.endsWith('@g.us') ||
      remoteJid.endsWith('@newsletter')
    ) {
      return;
    }

    const classified = classifyIncomingMessage(msg);
    if (classified.kind === 'ignore') return;

    if (hasProcessedWaMessage(waMessageId)) {
      return;
    }

    // Intercept authorized manager WhatsApp commands (!פקודות, !סטטוס, etc.)
    // BEFORE conversation upsert, new-customer alerts, or Gemini!
    // Regular customers fall through completely untouched.
    if (classified.kind === 'text' && classified.text.trim().startsWith('!')) {
      const cmdResult = await tryHandleAdminCommand(
        {
          rawText: classified.text,
          senderPhone: phone,
          remoteJid,
          fromMe: Boolean(msg.key.fromMe),
        },
        {
          getWaState: () => this.getState(),
          getStartedAtMs: () => SERVER_STARTED_AT_MS,
          getArboxStatus: () => {
            const s = arboxService.getStatusSummary();
            return {
              configured: s.config.hasApiKey,
              connectionStatus: s.connectionStatus,
              lastSyncAt: s.lastSyncAt,
              syncedSessionsCount: s.syncedSessionsCount,
              isDataFresh: s.isDataFresh,
              errorCount: s.errorCount,
              error: s.lastErrorMessage,
            };
          },
          getQueueCount: () => this.getPendingQueueCount(),
          onSettingsChanged: () => {
            eventBus.publish({ type: 'settings_updated', payload: getBotSettings() });
          },
          onConversationChanged: (convId) => {
            const refreshed = getConversationById(convId);
            if (refreshed) {
              eventBus.publish({ type: 'conversation_updated', payload: refreshed });
            }
          },
          onFreezeCustomerNotify: async (phoneE164, notifyText) => {
            if (!transport) {
              return { ok: false, error: 'WhatsApp אינו מחובר' };
            }
            const jid = phoneToWhatsAppJid(phoneE164);
            if (!jid) return { ok: false, error: 'מספר לקוח לא תקין' };
            const sent = await transport.sendText(jid, sanitizeCustomerFacingReply(notifyText));
            const sentId = sent?.key?.id?.trim();
            if (sentId) markWaMessageProcessed(sentId);
            return { ok: true };
          },
          sendReply: async (toE164, replyText) => {
            if (!transport) {
              return { ok: false, error: 'WhatsApp אינו מחובר' };
            }
            const jid = phoneToWhatsAppJid(toE164);
            if (!jid) return { ok: false, error: 'מספר יעד לא תקין' };
            const sent = await transport.sendText(jid, replyText);
            const sentId = sent?.key?.id?.trim();
            if (sentId) markWaMessageProcessed(sentId);
            return { ok: true };
          },
        }
      );
      if (cmdResult.handled) {
        markWaMessageProcessed(waMessageId);
        return;
      }
    }

    this.lastInboundMessageAtMs = receivedAtMs;
    const inboundIso = new Date(receivedAtMs).toISOString();
    updateWaConnectionMeta({ lastInboundMessageAt: inboundIso });
    this.logLine('info', 'message_received', `type=${classified.kind} id=${waMessageId.slice(0, 12)}`);

    const contactName = msg.pushName?.trim() || phone;
    const rawTimestampMs = msg.messageTimestamp
      ? Number(msg.messageTimestamp) * 1000
      : NaN;
    const timestampMs =
      Number.isFinite(rawTimestampMs) && rawTimestampMs > 0
        ? rawTimestampMs
        : receivedAtMs;
    const createdAt = new Date(timestampMs).toISOString();

    const preExistingConversationBeforeUpsert = Boolean(getConversationById(remoteJid));

    const conversation = upsertConversation({
      id: remoteJid,
      phone,
      contactName,
      lastMessageAt: createdAt,
    });

    if (classified.kind === 'unsupported') {
      const inserted = insertMessage({
        waMessageId,
        conversationId: remoteJid,
        direction: 'inbound',
        senderType: 'trainee',
        content: `[הודעה מסוג שאינו נתמך למענה אוטומטי: ${classified.label}]`,
        processingStatus: 'skipped_unsupported',
        createdAt,
      });
      if (!inserted) return;
      markWaMessageProcessed(waMessageId);
      logActivity({
        category: 'bot_action',
        level: 'info',
        title: `התקבלה הודעה שאינה נתמכת מ-${conversation.contactName}`,
        details: `${classified.label} — נשמרה ללא מענה אוטומטי.`,
        conversationId: remoteJid,
      });
      return;
    }

    let messageTextForDb = '';
    let promptTextForGemini = '';

    if (classified.kind === 'text') {
      messageTextForDb = classified.text;
      promptTextForGemini = classified.text;
    } else if (classified.kind === 'voice') {
      if (!transport) {
        const inserted = insertMessage({
          waMessageId,
          conversationId: remoteJid,
          direction: 'inbound',
          senderType: 'trainee',
          content: '[הודעה קולית — חיבור השמע אינו זמין לתמלול]',
          processingStatus: 'failed',
          processingError: 'חיבור השמע אינו זמין לתמלול',
          createdAt,
        });
        if (inserted) markWaMessageProcessed(waMessageId);
        return;
      }

      if (isPhoneBlocked(phone)) {
        const inserted = insertMessage({
          waMessageId,
          conversationId: remoteJid,
          direction: 'inbound',
          senderType: 'trainee',
          content: '[הודעה קולית — הלקוח בטיפול אנושי]',
          processingStatus: 'skipped_blocked',
          createdAt,
        });
        if (inserted) markWaMessageProcessed(waMessageId);
        return;
      }

      try {
        const audioBuffer = await transport.downloadAudio(msg);
        const transcript = await transcribeVoiceMessage(
          audioBuffer,
          classified.mimeType,
          remoteJid
        );
        messageTextForDb = `[הודעה קולית]: ${transcript}`;
        promptTextForGemini = transcript;
      } catch (err: unknown) {
        const detail = sanitizeLogText(
          err instanceof Error ? err.message : 'שגיאה בהורדה או תמלול שמע'
        );
        const inserted = insertMessage({
          waMessageId,
          conversationId: remoteJid,
          direction: 'inbound',
          senderType: 'trainee',
          content: '[הודעה קולית — לא ניתן היה לתמלל את השמע]',
          processingStatus: 'failed',
          processingError: detail,
          createdAt,
        });
        if (inserted) markWaMessageProcessed(waMessageId);
        logActivity({
          category: 'error',
          level: 'error',
          title: `כשל בטיפול בהודעה קולית מ-${conversation.contactName}`,
          details: detail,
          conversationId: remoteJid,
        });
        return;
      }
    }

    // DURABILITY GUARANTEE: Persist inbound message with status 'received' BEFORE marking processed
    const savedInbound = insertMessage({
      waMessageId,
      conversationId: remoteJid,
      direction: 'inbound',
      senderType: 'trainee',
      content: messageTextForDb,
      processingStatus: 'received',
      createdAt,
    });

    if (!savedInbound) return;
    markWaMessageProcessed(waMessageId);

    // Non-blocking manager alert tracking (new customer / returning gap / idle 5+ msg summary)
    try {
      handleContactInboundForAlerts({
        conversationId: remoteJid,
        phone,
        displayName: msg.pushName?.trim() || null,
        messageText: messageTextForDb,
        touchedAtIso: createdAt,
        preExistingConversationBeforeUpsert,
      });
    } catch (alertErr) {
      this.logLine(
        'warn',
        'manager_alert_hook_error',
        alertErr instanceof Error ? alertErr.message : String(alertErr)
      );
    }

    this.logLine('info', 'message_saved', `id=${waMessageId.slice(0, 12)}`);
    logActivity({
      category: 'message',
      level: 'info',
      title:
        classified.kind === 'voice'
          ? `התקבלה ותומללה הודעה קולית מ-${conversation.contactName}`
          : `הודעה נכנסת מ-${conversation.contactName}`,
      details: messageTextForDb.slice(0, 140),
      conversationId: remoteJid,
    });

    if (isPhoneBlocked(phone)) {
      updateMessageProcessingStatus(savedInbound.id, 'skipped_blocked', {
        error: 'מספר נמצא ברשימת חסימה/טיפול אנושי',
      });
      logActivity({
        category: 'bot_action',
        level: 'warning',
        title: `הבוט לא השיב ל-${conversation.contactName} (מספר בטיפול אנושי/חסום)`,
        details: 'ההודעה נשמרה במסד הנתונים בלבד.',
        conversationId: remoteJid,
      });
      this.cancelPendingBotWork(remoteJid, 'המספר ברשימת הטיפול האנושי');
      return;
    }

    if (isConversationManualTakeover(remoteJid)) {
      updateMessageProcessingStatus(savedInbound.id, 'skipped_manual', {
        error: 'השיחה נמצאת במצב טיפול אנושי (manual_takeover)',
      });
      this.cancelPendingBotWork(remoteJid, 'שיחה בטיפול אנושי');

      // Even if already in manual_takeover, check explicit rep requests so an unresolved/missing
      // alert is NOT silently swallowed while still preventing duplicates for already-sent alerts.
      const isPtManualMsg = detectPersonalTrainingIntent(messageTextForDb);
      if (detectExplicitHandoffRequest(messageTextForDb) || isPtManualMsg) {
        const targetPhones = getSystemAlertRecipients();
        const activeAlerts = getActiveHandoffAlertsForConversation(remoteJid);
        const allTargetsAlreadySent =
          targetPhones.length > 0 &&
          targetPhones.every((t) =>
            activeAlerts.some(
              (a) =>
                (formatInternationalPhoneE164(a.targetPhone) ?? a.targetPhone) === t &&
                a.status === 'sent' &&
                Boolean(a.waMessageId)
            )
          );
        if (allTargetsAlreadySent) {
          logActivity({
            category: 'bot_action',
            level: 'info',
            title: isPtManualMsg
              ? `פנייה נוספת לאימונים אישיים בשיחה שכבר בטיפול אנושי (${conversation.contactName})`
              : `לקוח ביקש נציג שוב בשיחה שכבר בטיפול אנושי (${conversation.contactName})`,
            details: `קיימות התראות פעילות שכבר נשלחו לכל המנהלים (${targetPhones.join(', ')}) — לא נשלחה התראה כפולה.`,
            conversationId: remoteJid,
          });
          return;
        }

        const alertRequestKey = `handoff:${remoteJid}:${savedInbound.id}`;
        try {
          const alertResult = await this.dispatchHandoffAlert(
            {
              requestKey: alertRequestKey,
              conversationId: remoteJid,
              customerPhone: phone,
              customerName: conversation.contactName,
              customerMessage: messageTextForDb,
              requestedAt: new Date(receivedAtMs).toISOString(),
              handoffType: isPtManualMsg ? 'personal_training' : 'general',
              reasonLabel: isPtManualMsg
                ? 'אימונים אישיים - לטיפול של מאיה'
                : undefined,
            },
            overrideTransport
          );
          const refreshedSummary = getConversationById(remoteJid);
          if (refreshedSummary) {
            eventBus.publish({ type: 'conversation_updated', payload: refreshedSummary });
          }
          const summaryDetails = alertResult.ok
            ? alertResult.duplicate
              ? 'לא נשלחה התראה כפולה.'
              : `נשלח ל-${alertResult.sentCount ?? 0} מנהלים${
                  (alertResult.duplicateCount ?? 0) > 0
                    ? ` | דולגו כפולים: ${alertResult.duplicateCount}`
                    : ''
                }${
                  (alertResult.failedCount ?? 0) > 0
                    ? ` | כשל/ממתין לניסיון חוזר: ${alertResult.failedCount} (${alertResult.error ?? ''})`
                    : ''
                } | אישור: ${alertResult.alert?.waMessageId ?? 'ok'}`
            : alertResult.error ?? 'ממתין לחיבור WhatsApp';
          logActivity({
            category: alertResult.ok ? 'bot_action' : 'error',
            level:
              alertResult.ok && (alertResult.failedCount ?? 0) === 0 ? 'info' : 'warning',
            title: alertResult.ok
              ? (alertResult.failedCount ?? 0) > 0
                ? `התראת נציג נשלחה חלקית לשיחה שכבר במצב מענה אנושי (${conversation.contactName})`
                : `נשלחה/נשמרה התראת נציג לשיחה שכבר במצב מענה אנושי (${conversation.contactName})`
              : `בקשת נציג בשיחה שבטיפול אנושי נכשלה/ממתינה לניסיון חוזר (${conversation.contactName})`,
            details: summaryDetails,
            conversationId: remoteJid,
          });
        } catch (err: unknown) {
          const msg = sanitizeLogText(err instanceof Error ? err.message : 'שגיאה בטיפול בבקשת נציג');
          this.logLine('error', 'manual_takeover_handoff_alert_error', msg);
        }
        return;
      }

      logActivity({
        category: 'bot_action',
        level: 'warning',
        title: `הבוט לא השיב ל-${conversation.contactName} — השיחה במצב טיפול אנושי`,
        details: 'כדי להחזיר מענה אוטומטי, לחץ על "החזר למענה אוטומטי" במסך השיחות.',
        conversationId: remoteJid,
      });
      return;
    }

    const settings = getBotSettings();
    if (!settings.isActive) {
      updateMessageProcessingStatus(savedInbound.id, 'skipped_inactive', {
        error: 'הבוט כבוי בהגדרות המערכת',
      });
      logActivity({
        category: 'bot_action',
        level: 'warning',
        title: `הבוט לא השיב ל-${conversation.contactName} — הבוט כבוי בהגדרות`,
        details: 'ניתן להפעיל את הבוט דרך לוח הבקרה או מסך ההגדרות.',
        conversationId: remoteJid,
      });
      return;
    }

    const existingBatch = this.pendingBatches.get(remoteJid);
    const batchItem: PendingBatchItem = {
      promptText: promptTextForGemini,
      savedMessageId: savedInbound.id,
      receivedAtMs,
    };
    const windowMs = computeBatchWindowMs(promptTextForGemini);

    if (existingBatch) {
      if (existingBatch.timer) {
        clearTimeout(existingBatch.timer);
        existingBatch.timer = null;
      }
      existingBatch.items.push(batchItem);
      existingBatch.contactName = conversation.contactName;
      existingBatch.phone = phone;
      if (overrideTransport) existingBatch.transport = overrideTransport;
      const MAX_BATCH_ITEMS = 8;
      if (windowMs <= 0 || existingBatch.items.length >= MAX_BATCH_ITEMS) {
        return this.scheduleBatchExecution(remoteJid);
      }
      const completionPromise = new Promise<AutoReplyPerformanceMetrics>((resolve) => {
        existingBatch.completionResolvers.push(resolve);
      });
      existingBatch.timer = setTimeout(() => {
        void this.scheduleBatchExecution(remoteJid);
      }, windowMs);
      return completionPromise;
    }

    const batch: PendingBatchState = {
      conversationId: remoteJid,
      phone,
      contactName: conversation.contactName,
      items: [batchItem],
      timer: null,
      transport: overrideTransport,
      completionResolvers: [],
    };
    this.pendingBatches.set(remoteJid, batch);

    if (windowMs <= 0) {
      return this.scheduleBatchExecution(remoteJid);
    }

    const completionPromise = new Promise<AutoReplyPerformanceMetrics>((resolve) => {
      batch.completionResolvers.push(resolve);
    });
    batch.timer = setTimeout(() => {
      void this.scheduleBatchExecution(remoteJid);
    }, windowMs);
    return completionPromise;
  }

  private scheduleBatchExecution(
    conversationId: string
  ): Promise<AutoReplyPerformanceMetrics | undefined> {
    const batch = this.pendingBatches.get(conversationId);
    if (!batch) return Promise.resolve(undefined);
    this.pendingBatches.delete(conversationId);
    if (batch.timer) {
      clearTimeout(batch.timer);
      batch.timer = null;
    }

    const queuedAtMs = Date.now();
    const previous = this.conversationQueues.get(conversationId) || Promise.resolve();

    let resolvedMetrics: AutoReplyPerformanceMetrics | undefined;
    const next = previous
      .then(async () => {
        this.queueActiveSinceMs.set(conversationId, Date.now());
        // Bounded per-batch watchdog so a half-dead socket can never block this conversation queue forever
        resolvedMetrics = await withTimeout(
          this.executeAutoReplyBatch(batch, queuedAtMs),
          this.batchStallTimeoutMs,
          'QUEUE_BATCH'
        );
      })
      .catch((err: unknown) => {
        const message = sanitizeLogText(
          err instanceof Error ? err.message : 'שגיאה בעיבוד קבוצת הודעות'
        );
        this.setBatchMessagesStatus(batch.items, 'failed', { error: message });
        this.logLine('error', 'queue_batch_error', message);
        logActivity({
          category: 'error',
          level: 'error',
          title: 'שגיאה או חריגת זמן בעיבוד מענה אוטומטי (התור שוחרר)',
          details: message,
          conversationId,
        });
      })
      .finally(() => {
        this.queueActiveSinceMs.delete(conversationId);
        if (this.conversationQueues.get(conversationId) === next) {
          this.conversationQueues.delete(conversationId);
        }
        const finalMetric: AutoReplyPerformanceMetrics = resolvedMetrics ?? {
          receivedAtMs: batch.items[0]?.receivedAtMs ?? queuedAtMs,
          batchWaitMs: Math.max(0, queuedAtMs - (batch.items[0]?.receivedAtMs ?? queuedAtMs)),
          queueWaitMs: 0,
          dbReadMs: 0,
          contextBuildMs: 0,
          geminiMs: 0,
          dbWriteMs: 0,
          whatsappSendMs: 0,
          totalProcessMs: Date.now() - queuedAtMs,
          endToEndMs: Date.now() - (batch.items[0]?.receivedAtMs ?? queuedAtMs),
          withinTarget3s: true,
          responseSource: 'skipped',
          modelUsed: 'none',
          retryCount: 0,
          skippedReason: 'error_or_timeout',
        };
        for (const resolveFn of batch.completionResolvers) {
          resolveFn(finalMetric);
        }
      });

    this.conversationQueues.set(conversationId, next);
    return next.then(() => resolvedMetrics);
  }

  async processIncomingMessage(
    msg: WAMessage,
    overrideTransport?: WhatsAppTransport,
    options?: { skipBatchDelay?: boolean }
  ): Promise<AutoReplyPerformanceMetrics | undefined> {
    const receivedAtMs = Date.now();
    if (!options?.skipBatchDelay) {
      const metrics = await this.ingestAndBatchMessage(msg, receivedAtMs, overrideTransport);
      if (metrics) return metrics;
      const remoteJid = msg.key.remoteJid;
      if (remoteJid && this.conversationQueues.has(remoteJid)) {
        await this.conversationQueues.get(remoteJid);
      }
      return {
        receivedAtMs,
        batchWaitMs: 0,
        queueWaitMs: 0,
        dbReadMs: 0,
        contextBuildMs: 0,
        geminiMs: 0,
        dbWriteMs: 0,
        whatsappSendMs: 0,
        totalProcessMs: Date.now() - receivedAtMs,
        endToEndMs: Date.now() - receivedAtMs,
        withinTarget3s: Date.now() - receivedAtMs <= 3000,
        responseSource: 'skipped',
        modelUsed: 'none',
        retryCount: 0,
        skippedReason: 'skipped_by_policy',
      };
    }

    const remoteJid = msg.key.remoteJid;
    const pendingPromise = this.ingestAndBatchMessage(msg, receivedAtMs, overrideTransport);
    if (remoteJid && this.pendingBatches.has(remoteJid)) {
      return this.scheduleBatchExecution(remoteJid);
    }
    const awaited = await pendingPromise;
    if (awaited) return awaited;
    return {
      receivedAtMs,
      batchWaitMs: 0,
      queueWaitMs: 0,
      dbReadMs: 0,
      contextBuildMs: 0,
      geminiMs: 0,
      dbWriteMs: 0,
      whatsappSendMs: 0,
      totalProcessMs: Date.now() - receivedAtMs,
      endToEndMs: Date.now() - receivedAtMs,
      withinTarget3s: Date.now() - receivedAtMs <= 3000,
      responseSource: 'skipped',
      modelUsed: 'none',
      retryCount: 0,
      skippedReason: 'skipped_by_policy',
    };
  }

  private async executeAutoReplyBatch(
    batch: PendingBatchState,
    queuedAtMs = Date.now()
  ): Promise<AutoReplyPerformanceMetrics> {
    const processingStartMs = Date.now();
    const earliestReceivedMs = batch.items[0]?.receivedAtMs ?? processingStartMs;
    const batchWaitMs = Math.max(0, queuedAtMs - earliestReceivedMs);
    const queueWaitMs = Math.max(0, processingStartMs - queuedAtMs);

    const epochAtStart = this.conversationEpochs.get(batch.conversationId) ?? 0;
    const transport = batch.transport ?? this.getLiveTransport();

    let dbReadMs = 0;
    let contextBuildMs = 0;
    let geminiMs = 0;
    let dbWriteMs = 0;
    let whatsappSendMs = 0;

    const makeSkipped = (
      reason: string,
      terminalStatus?: MessageProcessingStatus
    ): AutoReplyPerformanceMetrics => {
      if (terminalStatus) {
        this.setBatchMessagesStatus(batch.items, terminalStatus, { error: reason });
      }
      const now = Date.now();
      return {
        receivedAtMs: earliestReceivedMs,
        batchWaitMs,
        queueWaitMs,
        dbReadMs,
        contextBuildMs,
        geminiMs,
        dbWriteMs,
        whatsappSendMs,
        totalProcessMs: now - processingStartMs,
        endToEndMs: now - earliestReceivedMs,
        withinTarget3s: now - earliestReceivedMs <= 3000,
        responseSource: 'skipped',
        modelUsed: 'none',
        retryCount: 0,
        skippedReason: reason,
      };
    };

    const dbReadT0 = Date.now();
    if (isPhoneBlocked(batch.phone)) {
      this.setBatchMessagesStatus(batch.items, 'skipped_blocked', {
        error: 'מספר נמצא בטיפול אנושי/חסימה',
      });
      return makeSkipped('blocked_number');
    }
    if (isConversationManualTakeover(batch.conversationId)) {
      this.setBatchMessagesStatus(batch.items, 'skipped_manual', {
        error: 'השיחה נמצאת במצב טיפול אנושי',
      });
      return makeSkipped('manual_takeover');
    }

    const settingsBefore = getBotSettings();
    if (!settingsBefore.isActive) {
      this.setBatchMessagesStatus(batch.items, 'skipped_inactive', {
        error: 'הבוט כבוי בהגדרות',
      });
      return makeSkipped('bot_inactive');
    }

    if (!transport) {
      this.setBatchMessagesStatus(batch.items, 'send_pending', {
        error: 'חיבור WhatsApp אינו פעיל — ממתין לחיבור מחדש',
      });
      logActivity({
        category: 'error',
        level: 'error',
        title: 'לא ניתן לשלוח מענה אוטומטי — חיבור WhatsApp אינו פעיל (נשמר להשלמה)',
        details: `שיחה עם ${batch.contactName}`,
        conversationId: batch.conversationId,
      });
      void this.dispatchOperationalAlert(
        'unprocessed_inbound_alert',
        'הודעה נכנסת ממתינה — WhatsApp לא מחובר',
        `הודעה מ-${batch.contactName} נשמרה במצב send_pending עד לשחזור החיבור.`
      );
      return makeSkipped('whatsapp_disconnected');
    }

    this.setBatchMessagesStatus(batch.items, 'processing', { incrementAttempt: true });

    const combinedText = batch.items.map((item) => item.promptText).join('\n');
    const lastSavedMsgId = batch.items[batch.items.length - 1]?.savedMessageId;

    const prevState = getConversationState(batch.conversationId, batch.phone);
    // Read-only customer lifecycle & scoped request status lookup (strictly isolated to this phone!)
    let lifecycleInfo: ReturnType<typeof classifyCustomerLifecycleByPhone> | null = null;
    try {
      lifecycleInfo = classifyCustomerLifecycleByPhone({
        phone: batch.phone,
        conversationId: batch.conversationId,
        priorTurnCount: prevState.turnCount ?? 0,
      });
    } catch {
      lifecycleInfo = null;
    }
    const enrichedPrevState = lifecycleInfo
      ? {
          ...prevState,
          customerSegment: lifecycleInfo.isExistingMemberFromDb
            ? ('existing' as const)
            : prevState.customerSegment,
          customerLifecycleStage: lifecycleInfo.lifecycleStage,
          customerName: prevState.customerName ?? lifecycleInfo.crmCustomerName ?? null,
        }
      : prevState;
    dbReadMs = Date.now() - dbReadT0;

    const ctxT0 = Date.now();
    const resolved = resolveTurnContext(enrichedPrevState, combinedText);
    contextBuildMs = Date.now() - ctxT0;

    let freezeStatusSummary: string | null = null;
    if (resolved.isRequestStatusQuery) {
      try {
        freezeStatusSummary = getLatestFreezeStatusSummaryForPhone(batch.phone);
      } catch {
        freezeStatusSummary = null;
      }
    }

    const writeStateT0 = Date.now();
    saveConversationState(resolved.nextState);
    dbWriteMs += Date.now() - writeStateT0;

    // 1. Explicit customer request for human rep (or confirmed explicit handoff question)
    if (resolved.handoffConfirmedNow) {
      const abortCheck =
        epochAtStart !== (this.conversationEpochs.get(batch.conversationId) ?? 0) ||
        isPhoneBlocked(batch.phone) ||
        isConversationManualTakeover(batch.conversationId) ||
        !getBotSettings().isActive;

      if (abortCheck) return makeSkipped('cancelled_before_handoff', 'processed');

      // 1) Persist handoff state FIRST so auto-replies stop immediately even if follow-up messages arrive mid-send
      const alertRequestKey = lastSavedMsgId
        ? `handoff:${batch.conversationId}:${lastSavedMsgId}`
        : `handoff:${batch.conversationId}:${earliestReceivedMs}`;
      const requestedAtIso = new Date(earliestReceivedMs).toISOString();

      const wT0 = Date.now();
      setConversationManualTakeover(batch.conversationId, true);
      dbWriteMs += Date.now() - wT0;

      const isExplicitMayaHandoff = Boolean(resolved.isExplicitMayaRequest);
      const isPersonalTrainingHandoff = Boolean(resolved.isPersonalTrainingHandoff) && !isExplicitMayaHandoff;
      const isGirlsFitnessHandoff =
        resolved.handoffReason === 'girls_fitness_registration' ||
        resolved.activePendingAction?.type === 'handoff_girls_fitness';
      const handoffType:
        | 'general'
        | 'personal_training'
        | 'explicit_maya_request'
        | 'girls_fitness_registration' = isExplicitMayaHandoff
        ? 'explicit_maya_request'
        : isPersonalTrainingHandoff
          ? 'personal_training'
          : isGirlsFitnessHandoff
            ? 'girls_fitness_registration'
            : 'general';
      const reasonLabel = isExplicitMayaHandoff
        ? 'בקשה מפורשת לדבר עם מאיה'
        : isPersonalTrainingHandoff
          ? 'פנייה בנושא אימונים אישיים - לטיפול של מאיה'
          : isGirlsFitnessHandoff
            ? 'אימוני כושר לילדות (כיתות ד׳–ו׳) - תיאום דרך הורה או אפוטרופוס'
            : undefined;

      // 2) Dispatch and AWAIT real WhatsApp alerts to ALL configured manager numbers independently
      let alertResult: {
        ok: boolean;
        duplicate?: boolean;
        alert?: HandoffAlertRecord;
        alerts?: HandoffAlertRecord[];
        sentCount?: number;
        failedCount?: number;
        duplicateCount?: number;
        error?: string;
      };
      try {
        alertResult = await this.dispatchHandoffAlert(
          {
            requestKey: alertRequestKey,
            conversationId: batch.conversationId,
            customerPhone: batch.phone,
            customerName: batch.contactName,
            customerMessage: combinedText,
            requestedAt: requestedAtIso,
            handoffType,
            reasonLabel,
          },
          batch.transport
        );
      } catch (err: unknown) {
        const msg = sanitizeLogText(
          err instanceof Error ? err.message : 'שגיאה בשליחת התראה לנציג אנושי'
        );
        this.logLine('error', 'handoff_alert_dispatch_error', msg);
        alertResult = { ok: false, error: msg };
      }

      // 3) Truthful customer reply: exact requested text when transfer alert succeeded;
      // honest queued/pending message when manager alert could not be delivered yet
      const handoffReply = isPersonalTrainingHandoff
        ? alertResult.ok
          ? PERSONAL_TRAINING_HANDOFF_SUCCESS_REPLY
          : PERSONAL_TRAINING_HANDOFF_FAILURE_REPLY
        : alertResult.ok
          ? 'העברתי את הבקשה שלך לנציג מהצוות שלנו. הוא יוכל להמשיך איתך מכאן 🙂'
          : 'רשמתי את הבקשה שלך לעבור לנציג אנושי והפסקתי את המענה האוטומטי. ההתראה ממתינה לשליחה/טיפול הצוות במערכת ויחזרו אליך בהקדם 😊';

      this.setBatchMessagesStatus(batch.items, 'send_pending');
      const sendStartMs = Date.now();
      const sent = await transport.sendText(batch.conversationId, handoffReply);
      whatsappSendMs = Date.now() - sendStartMs;
      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      const wT1 = Date.now();
      const handoffStateAfter =
        resolved.activePendingAction &&
        (resolved.activePendingAction.type === 'handoff_girls_fitness' ||
          resolved.activePendingAction.type === 'handoff_human')
          ? markPendingActionStatus(
              resolved.nextState,
              resolved.activePendingAction.actionId,
              alertResult.ok ? 'completed' : 'failed',
              alertResult.ok ? 'הועבר למענה אנושי' : 'כשל בשליחת התראה'
            )
          : resolved.nextState;
      saveConversationState(
        updateStateFromBotReply(
          handoffStateAfter,
          handoffReply,
          isPersonalTrainingHandoff || isExplicitMayaHandoff ? 'explicit_handoff' : 'general',
          handoffType
        )
      );
      insertMessage({
        waMessageId: sentWaId,
        conversationId: batch.conversationId,
        direction: 'outbound',
        senderType: 'bot',
        content: handoffReply,
        processingStatus: 'sent',
      });
      this.setBatchMessagesStatus(batch.items, 'sent');
      // Re-publish conversation summary so UI reflects updated active alert status (sent/failed)
      const refreshedSummary = getConversationById(batch.conversationId);
      if (refreshedSummary) {
        eventBus.publish({ type: 'conversation_updated', payload: refreshedSummary });
      }
      dbWriteMs += Date.now() - wT1;

      const endMs = Date.now();
      const endToEndMs = endMs - earliestReceivedMs;
      const hasPartialFailure = alertResult.ok && (alertResult.failedCount ?? 0) > 0;
      const totalTargets =
        (alertResult.sentCount ?? 0) +
        (alertResult.duplicateCount ?? 0) +
        (alertResult.failedCount ?? 0);
      const alertStatusLabel = alertResult.ok
        ? alertResult.duplicate
          ? 'duplicate_skipped'
          : hasPartialFailure
            ? `partial_sent:${alertResult.sentCount ?? 0}/${totalTargets} failed:${alertResult.failedCount ?? 0}`
            : `alert_sent:${alertResult.sentCount ?? 1}/${totalTargets || 1} (${alertResult.alert?.waMessageId ?? 'ok'})`
        : `alert_failed:${maskPhonesInText(alertResult.error ?? 'unknown')}`;
      this.logLine(
        'info',
        isPersonalTrainingHandoff ? 'personal_training_handoff' : isExplicitMayaHandoff ? 'explicit_maya_handoff' : 'handoff_sent',
        `ms=${endToEndMs} type=${handoffType} ${alertStatusLabel}`
      );
      logActivity({
        category: !alertResult.ok || hasPartialFailure ? 'error' : 'bot_action',
        level: !alertResult.ok ? 'error' : hasPartialFailure ? 'warning' : 'info',
        title: alertResult.ok
          ? isExplicitMayaHandoff
            ? `השיחה עם ${batch.contactName} הועברה למאיה לבקשת הלקוח`
            : isPersonalTrainingHandoff
              ? `השיחה עם ${batch.contactName} הועברה למאיה - אימון אישי`
              : hasPartialFailure
                ? `השיחה עם ${batch.contactName} הועברה לנציג - התראה נשלחה ל-${alertResult.sentCount ?? 0}/${totalTargets} מנהלים`
                : `השיחה עם ${batch.contactName} הועברה למענה אנושי`
          : isPersonalTrainingHandoff || isExplicitMayaHandoff
            ? `הפנייה למאיה (${batch.contactName}) נעצרה למענה אנושי אך ההתראה נכשלה`
            : `השיחה עם ${batch.contactName} עברה לטיפול אנושי אך שליחת ההתראה נכשלה`,
        details: alertResult.ok
          ? hasPartialFailure
            ? `תוך ${endToEndMs}ms | ${reasonLabel ? `${reasonLabel} | ` : ''}${alertStatusLabel} | שגיאה: ${alertResult.error ?? 'ממתין לניסיון חוזר'}`
            : `תוך ${endToEndMs}ms | ${reasonLabel ? `${reasonLabel} | ` : ''}${alertStatusLabel}`
          : `תוך ${endToEndMs}ms | ${reasonLabel ? `${reasonLabel} | ` : ''}שגיאה: ${alertResult.error ?? 'לא ידועה'}`,
        conversationId: batch.conversationId,
      });

      recordBotResponseMetric({
        conversationId: batch.conversationId,
        responseSource: 'handoff_policy',
        intent: handoffType,
        modelUsed: 'handoff_policy',
        endToEndMs,
        geminiMs: 0,
        fallbackUsed: false,
        unansweredFlag: false,
      });

      return {
        receivedAtMs: earliestReceivedMs,
        batchWaitMs,
        queueWaitMs,
        dbReadMs,
        contextBuildMs,
        geminiMs: 0,
        dbWriteMs,
        whatsappSendMs,
        totalProcessMs: endMs - processingStartMs,
        endToEndMs,
        withinTarget3s: endToEndMs <= 3000,
        responseSource: 'handoff_policy',
        modelUsed: 'handoff_policy',
        retryCount: 0,
      };
    }

    // 1.5. Live Arbox occupancy, natural date/time queries, and explicit booking flow
    // Strictly gated by centralized intent priority ranking — NEVER hijacks pain/injury,
    // complaints, background time mentions, discounts, or trial payment link requests.
    const arboxMatch = resolved.allowArboxLookup
      ? await tryHandleArboxQuery({
          conversationId: batch.conversationId,
          customerPhone: batch.phone,
          userText: combinedText,
          resolved,
        })
      : null;

    if (arboxMatch) {
      const currentEpoch = this.conversationEpochs.get(batch.conversationId) ?? 0;
      if (
        currentEpoch !== epochAtStart ||
        isPhoneBlocked(batch.phone) ||
        isConversationManualTakeover(batch.conversationId) ||
        !getBotSettings().isActive
      ) {
        return makeSkipped('cancelled_before_arbox_reply', 'processed');
      }

      // Sanitize outbound Arbox replies so no internal technical error text can ever leak to customers.
      const reply = sanitizeCustomerFacingReply(arboxMatch.reply);
      this.setBatchMessagesStatus(batch.items, 'send_pending');
      const sendStartMs = Date.now();
      const sent = await transport.sendText(batch.conversationId, reply);
      whatsappSendMs = Date.now() - sendStartMs;

      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      const wT1 = Date.now();
      saveConversationState(
        updateStateFromBotReply(resolved.nextState, reply, 'general', arboxMatch.intent)
      );
      insertMessage({
        waMessageId: sentWaId,
        conversationId: batch.conversationId,
        direction: 'outbound',
        senderType: 'bot',
        content: reply,
        processingStatus: 'sent',
      });
      this.setBatchMessagesStatus(batch.items, 'sent');
      dbWriteMs += Date.now() - wT1;

      const endMs = Date.now();
      const endToEndMs = endMs - earliestReceivedMs;
      this.logLine('info', 'reply_sent', `source=arbox intent=${arboxMatch.intent} ms=${endToEndMs}`);
      logActivity({
        category: 'bot_action',
        level: 'info',
        title: `הבוט השיב מנתוני Arbox ל-${batch.contactName}`,
        details: `${reply.slice(0, 85)} | כוונה: ${arboxMatch.intent} · כולל: ${endToEndMs}ms`,
        conversationId: batch.conversationId,
      });

      recordBotResponseMetric({
        conversationId: batch.conversationId,
        responseSource: 'arbox',
        intent: arboxMatch.intent,
        modelUsed: `arbox:${arboxMatch.intent}`,
        endToEndMs,
        geminiMs: 0,
        fallbackUsed: false,
        unansweredFlag: false,
      });

      return {
        receivedAtMs: earliestReceivedMs,
        batchWaitMs,
        queueWaitMs,
        dbReadMs,
        contextBuildMs,
        geminiMs: 0,
        dbWriteMs,
        whatsappSendMs,
        totalProcessMs: endMs - processingStartMs,
        endToEndMs,
        withinTarget3s: endToEndMs <= 3000,
        responseSource: 'fast_reply',
        modelUsed: `arbox:${arboxMatch.intent}`,
        retryCount: 0,
      };
    }

    // 1.75. Multi-turn membership freeze & unfreeze request workflow (Arbox lookup, confirmation, manager approval)
    let freezeMatch: Awaited<ReturnType<typeof tryHandleFreezeConversationTurn>> = null;
    try {
      freezeMatch = await tryHandleFreezeConversationTurn({
        conversationId: batch.conversationId,
        customerPhone: batch.phone,
        customerName: batch.contactName && batch.contactName !== batch.phone ? batch.contactName : null,
        userText: combinedText,
        resolved,
      });
    } catch (err: unknown) {
      const errMsg = sanitizeLogText(err instanceof Error ? err.message : 'freeze workflow error');
      this.logLine('error', 'freeze_workflow_error', errMsg);
      logActivity({
        category: 'error',
        level: 'error',
        title: `שגיאה בתהליך הקפאה/החזרת מנוי עבור ${batch.contactName}`,
        details: errMsg,
        conversationId: batch.conversationId,
      });
      this.setBatchMessagesStatus(batch.items, 'failed', { error: errMsg });
      return makeSkipped('freeze_workflow_error');
    }

    if (freezeMatch) {
      const currentEpoch = this.conversationEpochs.get(batch.conversationId) ?? 0;
      if (
        currentEpoch !== epochAtStart ||
        isPhoneBlocked(batch.phone) ||
        isConversationManualTakeover(batch.conversationId) ||
        !getBotSettings().isActive
      ) {
        return makeSkipped('cancelled_before_freeze_reply', 'processed');
      }

      const reply = sanitizeCustomerFacingReply(freezeMatch.reply);
      this.setBatchMessagesStatus(batch.items, 'send_pending');
      const sendStartMs = Date.now();
      const sent = await transport.sendText(batch.conversationId, reply);
      whatsappSendMs = Date.now() - sendStartMs;

      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      const wT1 = Date.now();
      saveConversationState(
        updateStateFromBotReply(resolved.nextState, reply, 'general', freezeMatch.intent)
      );
      insertMessage({
        waMessageId: sentWaId,
        conversationId: batch.conversationId,
        direction: 'outbound',
        senderType: 'bot',
        content: reply,
        processingStatus: 'sent',
      });
      this.setBatchMessagesStatus(batch.items, 'sent');
      dbWriteMs += Date.now() - wT1;

      const endMs = Date.now();
      const endToEndMs = endMs - earliestReceivedMs;
      const isUnfreezeTurn = freezeMatch.intent === 'unfreeze_workflow';
      this.logLine('info', 'reply_sent', `source=${freezeMatch.intent} code=${freezeMatch.requestCode} ms=${endToEndMs}`);
      logActivity({
        category: 'bot_action',
        level: 'info',
        title: `הבוט טיפל בבקשת ${isUnfreezeTurn ? 'החזרה מהקפאה' : 'הקפאה'} ${freezeMatch.requestCode} עבור ${batch.contactName}`,
        details: `${reply.slice(0, 85)} · כולל: ${endToEndMs}ms`,
        conversationId: batch.conversationId,
      });

      recordBotResponseMetric({
        conversationId: batch.conversationId,
        responseSource: 'fast_reply',
        intent: freezeMatch.intent,
        modelUsed: freezeMatch.intent,
        endToEndMs,
        geminiMs: 0,
        fallbackUsed: false,
        unansweredFlag: false,
      });

      return {
        receivedAtMs: earliestReceivedMs,
        batchWaitMs,
        queueWaitMs,
        dbReadMs,
        contextBuildMs,
        geminiMs: 0,
        dbWriteMs,
        whatsappSendMs,
        totalProcessMs: endMs - processingStartMs,
        endToEndMs,
        withinTarget3s: endToEndMs <= 3000,
        responseSource: 'fast_reply',
        modelUsed: 'freeze_workflow',
        retryCount: 0,
      };
    }

    // 2. Smart Context-Aware Fast Reply (natural Hebrew NLU + small talk + canonical studio facts)
    const fastMatch = tryBuildFastReply({
      userText: combinedText,
      resolved,
      settings: settingsBefore,
      freezeStatusSummary,
    });

    if (fastMatch) {
      const currentEpoch = this.conversationEpochs.get(batch.conversationId) ?? 0;
      if (
        currentEpoch !== epochAtStart ||
        isPhoneBlocked(batch.phone) ||
        isConversationManualTakeover(batch.conversationId) ||
        !getBotSettings().isActive
      ) {
        return makeSkipped('cancelled_before_fast_reply', 'processed');
      }

      let reply = enforceBotOutputPolicy(fastMatch.reply, resolved);
      const gateResult = applyUnifiedQualityGate(reply, {
        userMessage: combinedText,
        engine: 'fast_reply',
        resolved,
        previousBotReplies: resolved.nextState.lastBotReplies,
        answeredTopics: resolved.nextState.answeredTopics,
        shownFullPricing: resolved.nextState.shownFullPricing,
        preserveExactSafetyText:
          fastMatch.intent === 'health_pain_guidance' ||
          fastMatch.intent === 'security_boundary' ||
          fastMatch.intent === 'opt_out_ack' ||
          fastMatch.intent === 'privacy_request_ack',
      });
      reply = replaceEmDashesPreservingUrls(gateResult.text);
      if (resolved.situation?.isCorrection) {
        logActivity({
          category: 'bot_action',
          level: 'info',
          title: 'אירוע איכות: תיקון לקוח (customer_correction)',
          details: `correctionTarget=${resolved.correctionTarget ?? 'generic'} | situation=${resolved.situation.situationType}`,
          conversationId: batch.conversationId,
        });
      }
      const fastQa = validateReplyQuality({
        reply,
        previousBotReplies: resolved.nextState.lastBotReplies,
        optOutRequested: Boolean(resolved.nextState.optOutRequested || resolved.isOptOutRequested),
        userMessage: combinedText,
      });
      if (!fastQa.ok || !gateResult.relevanceGate.ok) {
        const blockDetails = [
          ...fastQa.blockedReasons,
          ...gateResult.relevanceGate.issues,
        ]
          .filter(Boolean)
          .join('; ');
        this.logLine('warn', 'fast_reply_qa_blocked', blockDetails);
        logActivity({
          category: 'bot_action',
          level: 'warning',
          title: 'אירוע איכות: relevance_failed (fast_reply)',
          details: blockDetails || 'quality_gate_blocked',
          conversationId: batch.conversationId,
        });
        resolved.nextState = recordFailedReplyFingerprint(resolved.nextState, reply);
        reply = replaceEmDashesPreservingUrls(
          buildSafeContextualFallback(resolved, combinedText, {
            freezeStatusSummary,
          }).reply
        );
      }

      // If executing a durable pendingAction, transition to 'processing' BEFORE sending to prevent duplicate execution
      let workingState = resolved.nextState;
      const completingActionId = fastMatch.completedPendingActionId ?? null;
      if (completingActionId) {
        workingState = markPendingActionStatus(workingState, completingActionId, 'processing');
        saveConversationState(workingState);
      }

      this.setBatchMessagesStatus(batch.items, 'send_pending');
      const sendStartMs = Date.now();
      let sent: { key?: { id?: string | null } } | undefined;
      const fastAbortController = new AbortController();
      this.activeAbortControllers.set(batch.conversationId, fastAbortController);
      try {
        // Re-verify eligibility right before emitting `composing`
        const epochBeforeComposing = this.conversationEpochs.get(batch.conversationId) ?? 0;
        if (fastAbortController.signal.aborted || epochBeforeComposing !== epochAtStart) {
          if (completingActionId) {
            saveConversationState(markPendingActionStatus(workingState, completingActionId, 'failed', 'aborted_before_composing'));
          }
          return makeSkipped('superseded_before_fast_typing', 'processed');
        }
        if (isPhoneBlocked(batch.phone)) {
          return makeSkipped('blocked_before_fast_typing', 'skipped_blocked');
        }
        if (isConversationManualTakeover(batch.conversationId)) {
          return makeSkipped('manual_takeover_before_fast_typing', 'skipped_manual');
        }
        if (!getBotSettings().isActive) {
          return makeSkipped('bot_disabled_before_fast_typing', 'skipped_inactive');
        }

        // Send `composing` IMMEDIATELY, then keep existing delay from inbound receipt (no extra +3s)
        await this.typingPresence.start(batch.conversationId, transport.sendPresence);

        const preWait = await this.waitPreTypingDelay(
          earliestReceivedMs,
          fastAbortController.signal
        );
        if (preWait.aborted) {
          if (completingActionId) {
            saveConversationState(markPendingActionStatus(workingState, completingActionId, 'failed', 'aborted_before_send'));
          }
          return makeSkipped('superseded_during_typing_delay', 'processed');
        }
        if (isPhoneBlocked(batch.phone)) {
          return makeSkipped('blocked_after_fast_typing_delay', 'skipped_blocked');
        }
        if (isConversationManualTakeover(batch.conversationId)) {
          return makeSkipped('manual_takeover_after_fast_typing_delay', 'skipped_manual');
        }
        if (!getBotSettings().isActive) {
          return makeSkipped('bot_disabled_after_fast_typing_delay', 'skipped_inactive');
        }
        const epochAfterDelay = this.conversationEpochs.get(batch.conversationId) ?? 0;
        if (fastAbortController.signal.aborted || epochAfterDelay !== epochAtStart) {
          return makeSkipped('superseded_after_fast_typing_delay', 'processed');
        }

        sent = await transport.sendText(batch.conversationId, reply);
      } catch (sendErr: unknown) {
        if (completingActionId) {
          saveConversationState(
            markPendingActionStatus(workingState, completingActionId, 'failed', 'send_error')
          );
        }
        throw sendErr;
      } finally {
        if (this.activeAbortControllers.get(batch.conversationId) === fastAbortController) {
          this.activeAbortControllers.delete(batch.conversationId);
        }
        await this.typingPresence.stop(batch.conversationId, transport.sendPresence);
      }
      whatsappSendMs = Date.now() - sendStartMs;

      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      const wT1 = Date.now();
      if (completingActionId) {
        workingState = markPendingActionStatus(
          workingState,
          completingActionId,
          'completed',
          fastMatch.completedPendingActionSummary ?? 'הושלם בהצלחה'
        );
      }
      if (fastMatch.pendingActionToSet !== undefined) {
        workingState = {
          ...workingState,
          pendingAction: fastMatch.pendingActionToSet,
        };
      }
      let nextState = updateStateFromBotReply(
        workingState,
        reply,
        fastMatch.questionType ?? null,
        fastMatch.intent
      );
      saveConversationState(nextState);
      insertMessage({
        waMessageId: sentWaId,
        conversationId: batch.conversationId,
        direction: 'outbound',
        senderType: 'bot',
        content: reply,
        processingStatus: 'sent',
      });
      this.setBatchMessagesStatus(batch.items, 'sent');
      dbWriteMs += Date.now() - wT1;

      // Send untouched original weekly schedule image when customer asks about schedule/classes/days
      const schedImgRes = await this.trySendScheduleImage({
        batch,
        transport,
        userText: combinedText,
        resolved,
        state: nextState,
        fastReplyIntent: fastMatch.intent,
        accompanyingTextReply: true,
        epochAtStart,
        signal: fastAbortController.signal,
        inboundMessageId: lastSavedMsgId,
      });
      if (schedImgRes.updatedState) {
        nextState = schedImgRes.updatedState;
        saveConversationState(nextState);
      }

      const endMs = Date.now();
      const totalProcessMs = endMs - processingStartMs;
      const endToEndMs = endMs - earliestReceivedMs;
      this.logLine('info', 'reply_sent', `source=fast_reply intent=${fastMatch.intent} ms=${endToEndMs}`);

      logActivity({
        category: 'bot_action',
        level: 'info',
        title: `הבוט שלח מענה מהיר ל-${batch.contactName}`,
        details: `${reply.slice(0, 85)} | כוונה: ${fastMatch.intent} · שליחה: ${whatsappSendMs}ms · כולל: ${endToEndMs}ms`,
        conversationId: batch.conversationId,
      });

      recordBotResponseMetric({
        conversationId: batch.conversationId,
        responseSource: 'fast_reply',
        intent: fastMatch.intent,
        modelUsed: `fast_reply:${fastMatch.intent}`,
        endToEndMs,
        geminiMs: 0,
        fallbackUsed: false,
        unansweredFlag: false,
      });

      return {
        receivedAtMs: earliestReceivedMs,
        batchWaitMs,
        queueWaitMs,
        dbReadMs,
        contextBuildMs,
        geminiMs: 0,
        dbWriteMs,
        whatsappSendMs,
        totalProcessMs,
        endToEndMs,
        withinTarget3s: endToEndMs <= 3000,
        responseSource: 'fast_reply',
        modelUsed: `fast_reply:${fastMatch.intent}`,
        retryCount: 0,
      };
    }

    // 3. Gemini AI pipeline for open-ended, creative, complex, or nuanced conversations
    const abortController = new AbortController();
    this.activeAbortControllers.set(batch.conversationId, abortController);

    try {
      if (isPhoneBlocked(batch.phone)) {
        return makeSkipped('blocked_before_gemini_typing', 'skipped_blocked');
      }
      if (isConversationManualTakeover(batch.conversationId)) {
        return makeSkipped('manual_takeover_before_gemini_typing', 'skipped_manual');
      }
      if (!getBotSettings().isActive) {
        return makeSkipped('bot_disabled_before_gemini_typing', 'skipped_inactive');
      }
      const epochBeforeTyping = this.conversationEpochs.get(batch.conversationId) ?? 0;
      if (abortController.signal.aborted || epochBeforeTyping !== epochAtStart) {
        return makeSkipped('superseded_before_gemini_typing', 'processed');
      }

      // Send `composing` IMMEDIATELY so user sees typing while Gemini generates the reply
      await this.typingPresence.start(batch.conversationId, transport.sendPresence);
      const geminiStartMs = Date.now();
      const genResult = await generateTrainerBotReply({
        conversationId: batch.conversationId,
        latestIncomingText: combinedText,
        resolved,
        currentMessageId: lastSavedMsgId,
        excludeMessageIds: batch.items.map((item) => item.savedMessageId),
        signal: abortController.signal,
        freezeStatusSummary,
      });
      geminiMs = Date.now() - geminiStartMs;

      const currentEpoch = this.conversationEpochs.get(batch.conversationId) ?? 0;
      if (abortController.signal.aborted || currentEpoch !== epochAtStart) {
        return makeSkipped('superseded_or_aborted', 'processed');
      }
      if (isPhoneBlocked(batch.phone)) {
        return makeSkipped('blocked_during_generation', 'skipped_blocked');
      }
      if (isConversationManualTakeover(batch.conversationId)) {
        return makeSkipped('manual_takeover_during_generation', 'skipped_manual');
      }
      if (!getBotSettings().isActive) {
        return makeSkipped('bot_disabled_during_generation', 'skipped_inactive');
      }

      // Wait only the remaining portion of the existing delay from inbound receipt (0ms if Gemini already took >= delay)
      const remainingWait = await this.waitPreTypingDelay(
        earliestReceivedMs,
        abortController.signal
      );
      if (remainingWait.aborted) {
        return makeSkipped('superseded_during_typing_delay', 'processed');
      }

      let safeAiReply = sanitizeCustomerFacingReply(genResult.reply);
      const geminiGateResult = applyUnifiedQualityGate(safeAiReply, {
        userMessage: combinedText,
        engine: genResult.isFallback ? 'fallback' : 'gemini',
        resolved,
        previousBotReplies: resolved.nextState.lastBotReplies,
        answeredTopics: resolved.nextState.answeredTopics,
        shownFullPricing: resolved.nextState.shownFullPricing,
      });
      safeAiReply = replaceEmDashesPreservingUrls(geminiGateResult.text);
      const aiQa = validateReplyQuality({
        reply: safeAiReply,
        previousBotReplies: resolved.nextState.lastBotReplies,
        optOutRequested: Boolean(resolved.nextState.optOutRequested || resolved.isOptOutRequested),
        userMessage: combinedText,
      });
      if (!aiQa.ok || !geminiGateResult.relevanceGate.ok) {
        const blockDetails = [
          ...aiQa.blockedReasons,
          ...geminiGateResult.relevanceGate.issues,
        ]
          .filter(Boolean)
          .join('; ');
        this.logLine('warn', 'gemini_reply_qa_blocked', blockDetails);
        logActivity({
          category: 'bot_action',
          level: 'warning',
          title: 'אירוע איכות: relevance_failed (gemini)',
          details: blockDetails || 'quality_gate_blocked',
          conversationId: batch.conversationId,
        });
        resolved.nextState = recordFailedReplyFingerprint(resolved.nextState, safeAiReply);
        safeAiReply = replaceEmDashesPreservingUrls(
          buildSafeContextualFallback(resolved, combinedText, {
            freezeStatusSummary,
          }).reply
        );
      }
      // NO extra 3-second artificial wait after Gemini finishes thinking — send immediately!
      if (isPhoneBlocked(batch.phone)) {
        return makeSkipped('blocked_before_send', 'skipped_blocked');
      }
      if (isConversationManualTakeover(batch.conversationId)) {
        return makeSkipped('manual_takeover_before_send', 'skipped_manual');
      }
      if (!getBotSettings().isActive) {
        return makeSkipped('bot_disabled_before_send', 'skipped_inactive');
      }
      const epochBeforeSend = this.conversationEpochs.get(batch.conversationId) ?? 0;
      if (abortController.signal.aborted || epochBeforeSend !== epochAtStart) {
        return makeSkipped('aborted_before_send', 'processed');
      }
      this.setBatchMessagesStatus(batch.items, 'send_pending');
      const sendStartMs = Date.now();
      const sent = await transport.sendText(batch.conversationId, safeAiReply);
      whatsappSendMs = Date.now() - sendStartMs;

      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      const wT1 = Date.now();
      let nextState = updateStateFromBotReply(
        resolved.nextState,
        safeAiReply,
        genResult.questionType ?? null
      );
      saveConversationState(nextState);
      insertMessage({
        waMessageId: sentWaId,
        conversationId: batch.conversationId,
        direction: 'outbound',
        senderType: 'bot',
        content: safeAiReply,
        processingStatus: 'sent',
      });
      this.setBatchMessagesStatus(batch.items, 'sent');
      dbWriteMs += Date.now() - wT1;

      const schedImgRes = await this.trySendScheduleImage({
        batch,
        transport,
        userText: combinedText,
        resolved,
        state: nextState,
        fastReplyIntent: null,
        accompanyingTextReply: true,
        epochAtStart,
        signal: abortController.signal,
        inboundMessageId: lastSavedMsgId,
      });
      if (schedImgRes.updatedState) {
        nextState = schedImgRes.updatedState;
        saveConversationState(nextState);
      }

      const endMs = Date.now();
      const totalProcessMs = endMs - processingStartMs;
      const endToEndMs = endMs - earliestReceivedMs;
      const responseSource = genResult.isFallback ? 'gemini_fallback' : 'gemini';
      this.logLine('info', 'reply_sent', `source=${responseSource} gemini=${geminiMs}ms total=${endToEndMs}ms`);

      logActivity({
        category: 'bot_action',
        level: genResult.isFallback ? 'warning' : 'info',
        title: genResult.isFallback
          ? `נשלחה תשובת גיבוי שיחתית ל-${batch.contactName}`
          : `הבוט שלח מענה אוטומטי ל-${batch.contactName}`,
        details: `${genResult.reply.slice(0, 85)} | מודל: ${genResult.modelUsed} · תור: ${queueWaitMs}ms · Gemini: ${geminiMs}ms · שליחה: ${whatsappSendMs}ms · כולל: ${endToEndMs}ms`,
        conversationId: batch.conversationId,
      });

      recordBotResponseMetric({
        conversationId: batch.conversationId,
        responseSource,
        intent: resolved.nextState.currentTopic || 'general',
        modelUsed: genResult.modelUsed,
        endToEndMs,
        geminiMs,
        fallbackUsed: Boolean(genResult.isFallback),
        unansweredFlag: Boolean(genResult.isFallback),
      });

      return {
        receivedAtMs: earliestReceivedMs,
        batchWaitMs,
        queueWaitMs,
        dbReadMs,
        contextBuildMs,
        geminiMs,
        dbWriteMs,
        whatsappSendMs,
        totalProcessMs,
        endToEndMs,
        withinTarget3s: endToEndMs <= 3000,
        responseSource,
        modelUsed: genResult.modelUsed,
        retryCount: genResult.retryCount,
      };
    } catch (err: unknown) {
      const message = sanitizeLogText(
        err instanceof Error ? err.message : 'שגיאה בשליחת מענה אוטומטי'
      );
      if (!abortController.signal.aborted) {
        this.setBatchMessagesStatus(batch.items, 'failed', { error: message });
        this.logLine('error', 'reply_send_failed', message);
        logActivity({
          category: 'error',
          level: 'error',
          title: `כשל במענה אוטומטי ל-${batch.contactName} (לא נשלחה הודעת שגיאה ללקוח)`,
          details: message,
          conversationId: batch.conversationId,
        });
      } else {
        this.setBatchMessagesStatus(batch.items, 'processed', { error: 'בוטל/הוחלף בהודעה חדשה' });
      }
      return makeSkipped(abortController.signal.aborted ? 'superseded_or_aborted' : 'error');
    } finally {
      await this.typingPresence.stop(batch.conversationId, transport.sendPresence);
      if (this.activeAbortControllers.get(batch.conversationId) === abortController) {
        this.activeAbortControllers.delete(batch.conversationId);
      }
    }
  }

  /**
   * Sends the untouched original weekly training schedule image when requested,
   * with strict deduplication (in-flight lock + message ID + cooldown window),
   * full takeover/block/botActive/abort guards, and honest failure reporting.
   */
  private async trySendScheduleImage(params: {
    batch: PendingBatchState;
    transport: WhatsAppTransport;
    userText: string;
    resolved: ResolvedTurnContext;
    state: ConversationStateRecord;
    fastReplyIntent: string | null;
    accompanyingTextReply: boolean;
    epochAtStart: number;
    signal: AbortSignal;
    inboundMessageId: string | null;
  }): Promise<{
    attempted: boolean;
    sent: boolean;
    skippedReason?: string;
    error?: string;
    updatedState?: ConversationStateRecord;
  }> {
    const decision = detectScheduleImageRequest({
      userText: params.userText,
      resolved: params.resolved,
      fastReplyIntent: params.fastReplyIntent,
    });
    if (!decision.shouldSend) {
      return { attempted: false, sent: false, skippedReason: decision.reason };
    }

    const convId = params.batch.conversationId;
    if (isPhoneBlocked(params.batch.phone)) {
      return { attempted: false, sent: false, skippedReason: 'blocked' };
    }
    if (isConversationManualTakeover(convId)) {
      return { attempted: false, sent: false, skippedReason: 'manual_takeover' };
    }
    if (!getBotSettings().isActive) {
      return { attempted: false, sent: false, skippedReason: 'bot_inactive' };
    }
    const epochNow = this.conversationEpochs.get(convId) ?? 0;
    if (params.signal.aborted || epochNow !== params.epochAtStart) {
      return { attempted: false, sent: false, skippedReason: 'aborted_or_superseded' };
    }
    if (this.inFlightScheduleImages.has(convId)) {
      return { attempted: false, sent: false, skippedReason: 'in_flight_duplicate' };
    }

    // Re-read durable state so parallel fastReply/Gemini paths observe any prior send immediately
    const latestState = getConversationState(convId, params.batch.phone);
    const dedupState = {
      lastScheduleImageSentAt:
        latestState.lastScheduleImageSentAt ?? params.state.lastScheduleImageSentAt ?? null,
      lastScheduleImageMessageId:
        latestState.lastScheduleImageMessageId ?? params.state.lastScheduleImageMessageId ?? null,
    };
    const dedup = shouldSkipScheduleImageForDedup({
      state: dedupState,
      inboundMessageId: params.inboundMessageId,
      isExplicitRepeatRequest: decision.isExplicitRepeatRequest,
      isExplicitImageRequest: decision.isExplicitImageRequest,
    });
    if (dedup.skip) {
      this.logLine('info', 'schedule_image_skipped_dedup', `reason=${dedup.reason} conv=${maskPhoneForLog(params.batch.phone)}`);
      return { attempted: false, sent: false, skippedReason: dedup.reason ?? 'dedup' };
    }

    if (typeof params.transport.sendImage !== 'function') {
      this.logLine('warn', 'schedule_image_transport_missing', `conv=${maskPhoneForLog(params.batch.phone)}`);
      return { attempted: false, sent: false, skippedReason: 'transport_no_send_image' };
    }

    this.inFlightScheduleImages.add(convId);
    try {
      const asset = loadScheduleImageAsset();
      const caption = pickScheduleImageCaption({
        seed: (params.state.lastScheduleImageCount ?? 0) + (params.state.turnCount ?? 0),
        accompanyingTextReply: params.accompanyingTextReply,
        lastBotReplies: params.state.lastBotReplies,
      });

      // Final eligibility check right before sending image bytes
      if (isPhoneBlocked(params.batch.phone) || isConversationManualTakeover(convId) || !getBotSettings().isActive || params.signal.aborted) {
        return { attempted: false, sent: false, skippedReason: 'ineligible_before_image_send' };
      }

      const imgStartMs = Date.now();
      const sentImg = await params.transport.sendImage(convId, asset.buffer, {
        mimetype: asset.mimetype,
        caption,
        fileName: asset.fileName,
      });
      const imgSendMs = Date.now() - imgStartMs;
      const sentImgId = sentImg?.key?.id || null;
      if (sentImgId) markWaMessageProcessed(sentImgId);

      const sentAtIso = new Date().toISOString();
      const updatedState: ConversationStateRecord = {
        ...params.state,
        lastScheduleImageSentAt: sentAtIso,
        lastScheduleImageMessageId: params.inboundMessageId ?? params.state.lastScheduleImageMessageId ?? null,
        lastScheduleImageCount: (latestState.lastScheduleImageCount ?? params.state.lastScheduleImageCount ?? 0) + 1,
      };
      saveConversationState(updatedState);
      insertMessage({
        waMessageId: sentImgId,
        conversationId: convId,
        direction: 'outbound',
        senderType: 'bot',
        content: `[תמונת מערכת אימונים] ${caption}`,
        processingStatus: 'sent',
      });

      this.logLine(
        'info',
        'schedule_image_sent',
        `reason=${decision.reason} mime=${asset.mimetype} bytes=${asset.sizeBytes} sha256=${asset.sha256.slice(0, 12)} ms=${imgSendMs}`
      );
      logActivity({
        category: 'bot_action',
        level: 'info',
        title: `נשלחה תמונת מערכת האימונים ל-${params.batch.contactName}`,
        details: `${caption} | סיבה: ${decision.reason} · ${Math.round(asset.sizeBytes / 1024)}KB`,
        conversationId: convId,
      });

      return { attempted: true, sent: true, updatedState };
    } catch (err: unknown) {
      const errMsg = sanitizeLogText(err instanceof Error ? err.message : String(err));
      this.logLine('error', 'schedule_image_send_failed', `conv=${maskPhoneForLog(params.batch.phone)} err=${errMsg}`);
      logActivity({
        category: 'error',
        level: 'error',
        title: `כשל בשליחת תמונת מערכת האימונים ל-${params.batch.contactName}`,
        details: errMsg,
        conversationId: convId,
      });

      // Be 100% honest with the customer: NEVER claim the image was sent!
      if (!isConversationManualTakeover(convId) && !isPhoneBlocked(params.batch.phone) && !params.signal.aborted) {
        try {
          const fallbackSent = await params.transport.sendText(convId, SCHEDULE_IMAGE_SEND_FAILURE_NOTICE);
          const fbWaId = fallbackSent?.key?.id || null;
          if (fbWaId) markWaMessageProcessed(fbWaId);
          insertMessage({
            waMessageId: fbWaId,
            conversationId: convId,
            direction: 'outbound',
            senderType: 'bot',
            content: SCHEDULE_IMAGE_SEND_FAILURE_NOTICE,
            processingStatus: 'sent',
          });
        } catch (fbErr: unknown) {
          this.logLine(
            'error',
            'schedule_image_failure_notice_failed',
            sanitizeLogText(fbErr instanceof Error ? fbErr.message : String(fbErr))
          );
        }
      }
      return { attempted: true, sent: false, error: errMsg };
    } finally {
      this.inFlightScheduleImages.delete(convId);
    }
  }

  async sendManualMessage(conversationId: string, text: string) {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('לא ניתן לשלוח הודעה ריקה.');

    const conversation = getConversationById(conversationId);
    if (!conversation) throw new Error('השיחה המבוקשת לא נמצאה.');

    if (!this.sock || this.status !== 'connected' || !isSocketTransportOpen(this.sock)) {
      throw new Error('לא ניתן לשלוח הודעה — WhatsApp אינו מחובר כרגע.');
    }

    this.cancelPendingBotWork(conversationId, 'נציג אנושי שלח הודעה ידנית');

    const sent = await withTimeout(
      this.sock.sendMessage(conversationId, { text: trimmed }),
      this.sendTimeoutMs,
      'WA_MANUAL_SEND'
    );
    const sentWaId = sent?.key?.id || null;
    if (sentWaId) markWaMessageProcessed(sentWaId);

    if (!conversation.manualTakeover) {
      setConversationManualTakeover(conversationId, true);
    }

    const saved = insertMessage({
      waMessageId: sentWaId,
      conversationId,
      direction: 'outbound',
      senderType: 'trainer',
      content: trimmed,
    });

    logActivity({
      category: 'message',
      level: 'info',
      title: `הודעה ידנית נשלחה ל-${conversation.contactName}`,
      details: trimmed.slice(0, 140),
      conversationId,
    });

    return saved;
  }

  async sendTemplateMessage(params: {
    conversationId: string;
    templateId: number | null;
    templateName: string | null;
    renderedContent: string;
    requestKey: string;
  }): Promise<{ log: TemplateSendLogRecord; duplicate: boolean }> {
    const trimmed = params.renderedContent.trim();
    if (!trimmed) throw new Error('תוכן ההודעה ריק.');
    if (!params.requestKey.trim()) throw new Error('מזהה בקשה (requestKey) חסר.');

    const existing = findTemplateSendLogByKey(params.requestKey.trim());
    if (existing) {
      return { log: existing, duplicate: true };
    }

    const conversation = getConversationById(params.conversationId);
    if (!conversation) throw new Error('השיחה המבוקשת לא נמצאה.');

    if (!this.sock || this.status !== 'connected' || !isSocketTransportOpen(this.sock)) {
      const failedLog = recordTemplateSendLog({
        templateId: params.templateId,
        templateName: params.templateName,
        conversationId: params.conversationId,
        targetPhone: conversation.phone,
        renderedContent: trimmed,
        waMessageId: null,
        status: 'failed',
        errorMessage: 'WhatsApp אינו מחובר כרגע.',
        requestKey: params.requestKey.trim(),
      });
      throw new Error(`לא ניתן לשלוח תבנית — WhatsApp אינו מחובר כרגע. (#${failedLog.id})`);
    }

    this.cancelPendingBotWork(params.conversationId, 'נשלחה תבנית הודעה ידנית');

    try {
      const sent = await withTimeout(
        this.sock.sendMessage(params.conversationId, { text: trimmed }),
        this.sendTimeoutMs,
        'WA_TEMPLATE_SEND'
      );
      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      insertMessage({
        waMessageId: sentWaId,
        conversationId: params.conversationId,
        direction: 'outbound',
        senderType: 'trainer',
        content: trimmed,
      });

      const log = recordTemplateSendLog({
        templateId: params.templateId,
        templateName: params.templateName,
        conversationId: params.conversationId,
        targetPhone: conversation.phone,
        renderedContent: trimmed,
        waMessageId: sentWaId,
        status: 'sent',
        errorMessage: null,
        requestKey: params.requestKey.trim(),
      });

      logActivity({
        category: 'message',
        level: 'info',
        title: `נשלחה תבנית הודעה ל-${conversation.contactName}`,
        details: params.templateName ? `תבנית: ${params.templateName}` : trimmed.slice(0, 120),
        conversationId: params.conversationId,
      });

      return { log, duplicate: false };
    } catch (err: unknown) {
      const message = sanitizeLogText(
        err instanceof Error ? err.message : 'שגיאה בשליחת תבנית ב-WhatsApp'
      );
      recordTemplateSendLog({
        templateId: params.templateId,
        templateName: params.templateName,
        conversationId: params.conversationId,
        targetPhone: conversation.phone,
        renderedContent: trimmed,
        waMessageId: null,
        status: 'failed',
        errorMessage: message,
        requestKey: params.requestKey.trim(),
      });
      throw new Error(message);
    }
  }

  private formatIsraelDateTime(iso: string): { date: string; time: string } {
    const dt = new Date(iso);
    const date = new Intl.DateTimeFormat('he-IL', {
      timeZone: 'Asia/Jerusalem',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(dt);
    const time = new Intl.DateTimeFormat('he-IL', {
      timeZone: 'Asia/Jerusalem',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(dt);
    return { date, time };
  }

  formatHandoffAlertMessage(params: {
    customerPhone: string | null;
    customerName: string | null;
    customerMessage: string;
    requestedAt: string;
    contextBlock?: string | null;
    handoffType?:
      | 'general'
      | 'personal_training'
      | 'explicit_maya_request'
      | 'girls_fitness_registration';
    reasonLabel?: string | null;
  }): string {
    const formattedCustomerPhone =
      formatInternationalPhoneE164(params.customerPhone) ??
      params.customerPhone?.trim() ??
      'לא ידוע';
    const rawName = params.customerName?.trim() || '';
    const normName = normalizePhoneNumber(rawName);
    const normCust = normalizePhoneNumber(params.customerPhone);
    const hasDistinctName = Boolean(rawName) && (!normName || normName !== normCust);
    const displayName = hasDistinctName ? rawName : 'לא צוין';
    const cleanMsg = params.customerMessage.trim().replace(/—/g, '-');

    if (params.handoffType === 'personal_training') {
      return [
        '🚨 פנייה חדשה - אימון אישי',
        'הפנייה מיועדת לטיפול ישיר של מאיה.',
        `👤 שם: ${displayName}`,
        `📱 טלפון: ${formattedCustomerPhone}`,
        '💬 הודעת לקוח:',
        `"${cleanMsg}"`,
        '📌 נדרש טיפול:',
        'יצירת קשר עם הלקוח בנוגע לאימונים אישיים.',
        'סטטוס: השיחה הועברה למענה אנושי.',
      ].join('\n');
    }

    if (params.handoffType === 'explicit_maya_request') {
      return [
        '🚨 בקשה לדבר עם מאיה',
        `👤 שם: ${displayName}`,
        `📱 טלפון: ${formattedCustomerPhone}`,
        '💬 הודעת לקוח:',
        `"${cleanMsg}"`,
        '📌 נדרש טיפול:',
        'יצירת קשר עם הלקוח לבקשתו לדבר עם מאיה.',
        'סטטוס: השיחה הועברה למענה אנושי.',
      ].join('\n');
    }

    if (params.handoffType === 'girls_fitness_registration') {
      return [
        '🚨 פנייה חדשה - אימוני כושר לילדות',
        'כיתות ד׳–ו׳ | תיאום דרך הורה או אפוטרופוס',
        `👤 שם: ${displayName}`,
        `📱 טלפון: ${formattedCustomerPhone}`,
        '💬 הודעת לקוח:',
        `"${cleanMsg}"`,
        '📌 נדרש טיפול:',
        'המשך רישום ובדיקת מקום דרך הורה או אפוטרופוס.',
        'סטטוס: השיחה הועברה למענה אנושי.',
      ].join('\n');
    }

    const { time } = this.formatIsraelDateTime(params.requestedAt);
    const lines = [
      '🚨 בקשה לנציג אנושי',
      `👤 שם: ${displayName}`,
      `📱 טלפון: ${formattedCustomerPhone}`,
      '💬 הודעת לקוח:',
      `"${cleanMsg}"`,
      params.contextBlock ? `\n${params.contextBlock.replace(/—/g, '-')}` : '',
      `🕒 שעה: ${time}`,
      '📌 נדרש טיפול:',
      'מענה אנושי ללקוח.',
      'סטטוס: השיחה הועברה למענה אנושי.',
    ].filter(Boolean);
    return lines.join('\n');
  }

  formatTestAlertMessage(targetPhoneE164: string, requestedAt: string): string {
    const { date, time } = this.formatIsraelDateTime(requestedAt);
    return [
      '🔔 הודעת בדיקה – התראות נציג אנושי (No Limits Fitness Club)',
      '',
      `מספר יעד מוגדר: ${targetPhoneE164}`,
      `תאריך: ${date}`,
      `שעה: ${time}`,
      '',
      'אם ההודעה הזו התקבלה, מנגנון ההתראות מ-WhatsApp פעיל ומחובר בהצלחה.',
    ].join('\n');
  }

  private async sendAlertRecord(
    alert: HandoffAlertRecord,
    overrideTargetPhone?: string,
    overrideTransport?: WhatsAppTransport
  ): Promise<{ ok: true; alert: HandoffAlertRecord } | { ok: false; alert: HandoffAlertRecord; error: string }> {
    if (alert.status === 'sent' && alert.waMessageId) {
      return { ok: true, alert };
    }

    const rawTarget = (overrideTargetPhone ?? alert.targetPhone).trim();
    const targetE164 = formatInternationalPhoneE164(rawTarget);
    const targetJid = phoneToWhatsAppJid(rawTarget);

    if (!targetE164 || !targetJid) {
      const errorMsg = 'מספר ההתראות אינו מוגדר או אינו תקין. יש להגדיר מספר WhatsApp תקין במסך ההגדרות.';
      const failed = markHandoffAlertFailed(alert.id, errorMsg) ?? alert;
      logActivity({
        category: 'error',
        level: 'error',
        title: alert.kind === 'test'
          ? 'כשל בשליחת הודעת בדיקת התראה'
          : 'כשל בשליחת התראת נציג אנושי',
        details: errorMsg,
        conversationId: alert.conversationId,
      });
      return { ok: false, alert: failed, error: errorMsg };
    }

    const started = markHandoffAlertAttemptStart(alert.id, targetE164) ?? alert;
    const transport = overrideTransport ?? this.getLiveTransport();

    const recordRetryOrFail = (errorMsg: string, reasonTag: string) => {
      const maxAttempts = started.maxAttempts ?? 4;
      const shouldScheduleRetry =
        started.kind === 'handoff' && started.attempts < maxAttempts;

      const maskedTarget = maskPhoneForLog(targetE164);
      if (shouldScheduleRetry) {
        const delayMs =
          HANDOFF_RETRY_DELAYS_MS[
            Math.min(Math.max(started.attempts - 1, 0), HANDOFF_RETRY_DELAYS_MS.length - 1)
          ];
        const nextRetryIso = new Date(Date.now() + delayMs).toISOString();
        const queued = scheduleHandoffAlertRetry(started.id, nextRetryIso, errorMsg) ?? started;
        this.logLine(
          'warn',
          reasonTag,
          `id=${queued.id} target=${maskedTarget} attempt=${queued.attempts}/${maxAttempts} nextRetry=${nextRetryIso} err=${maskPhonesInText(errorMsg)}`
        );
        logActivity({
          category: 'error',
          level: 'warning',
          title: `התראת נציג אנושי נכשלה (ניסיון ${queued.attempts}/${maxAttempts}) — נשמרה לניסיון חוזר`,
          details: `יעד: ${maskedTarget} | שגיאה: ${maskPhonesInText(errorMsg)} | ניסיון הבא בעוד ${Math.round(delayMs / 1000)} שנ'`,
          conversationId: alert.conversationId,
        });
        return { ok: false as const, alert: queued, error: errorMsg };
      }

      const failed = markHandoffAlertFailed(started.id, errorMsg) ?? started;
      this.logLine(
        'error',
        reasonTag,
        `id=${failed.id} target=${maskedTarget} attempt=${failed.attempts}/${maxAttempts} exhausted=true err=${maskPhonesInText(errorMsg)}`
      );
      logActivity({
        category: 'error',
        level: 'error',
        title:
          alert.kind === 'test'
            ? `כשל בשליחת הודעת בדיקת התראה ל-${maskedTarget}`
            : `כשל סופי בשליחת התראת נציג אנושי ל-${maskedTarget} (${failed.attempts}/${maxAttempts})`,
        details: maskPhonesInText(errorMsg),
        conversationId: alert.conversationId,
      });
      return { ok: false as const, alert: failed, error: errorMsg };
    };

    if (!transport) {
      const errorMsg = 'לא ניתן לשלוח התראה — חיבור WhatsApp אינו פעיל או אינו מחובר כרגע.';
      return recordRetryOrFail(errorMsg, 'handoff_alert_failed_disconnected');
    }

    try {
      const sent = await transport.sendText(targetJid, started.messageText);
      const waMessageId = sent?.key?.id?.trim();
      if (!waMessageId) {
        throw new Error('לא התקבל אישור שליחה (מזהה הודעה) מתשתית WhatsApp.');
      }

      markWaMessageProcessed(waMessageId);
      const confirmed = markHandoffAlertSent(started.id, waMessageId) ?? started;
      const maskedTarget = maskPhoneForLog(targetE164);
      this.logLine(
        'info',
        alert.kind === 'test' ? 'handoff_test_alert_sent' : 'handoff_alert_sent',
        `id=${confirmed.id} target=${maskedTarget} attempt=${confirmed.attempts} waId=${waMessageId}`
      );
      logActivity({
        category: 'whatsapp',
        level: 'info',
        title: alert.kind === 'test'
          ? `הודעת בדיקת התראה נשלחה ל-${maskedTarget}`
          : `התראת העברה לנציג אנושי נשלחה ל-${maskedTarget}`,
        details: `ניסיון ${confirmed.attempts} | אישור שליחה WhatsApp: ${waMessageId}`,
        conversationId: alert.conversationId,
      });
      return { ok: true, alert: confirmed };
    } catch (err: unknown) {
      const errorMsg = sanitizeLogText(
        err instanceof Error ? err.message : 'שגיאה לא צפויה בשליחת ההתראה ב-WhatsApp'
      );
      return recordRetryOrFail(
        errorMsg,
        alert.kind === 'test' ? 'handoff_test_alert_failed' : 'handoff_alert_failed'
      );
    }
  }

  /**
   * Bounded background retry queue for pending human handoff alerts.
   * Safe against re-entrancy and never duplicates already-sent alerts.
   */
  async retryPendingHandoffAlerts(
    overrideTransport?: WhatsAppTransport,
    options?: { ignoreBackoff?: boolean; limit?: number }
  ): Promise<{ checked: number; sent: number; failed: number; stillPending: number }> {
    if (this.handoffRetryInFlight) {
      return { checked: 0, sent: 0, failed: 0, stillPending: 0 };
    }
    const transport = overrideTransport ?? this.getLiveTransport();
    if (!transport) {
      return { checked: 0, sent: 0, failed: 0, stillPending: 0 };
    }

    this.handoffRetryInFlight = true;
    let checked = 0;
    let sent = 0;
    let failed = 0;
    let stillPending = 0;

    try {
      const maxBatch = options?.limit ?? 10;
      const candidates = listPendingRetryHandoffAlerts(
        maxBatch,
        Boolean(options?.ignoreBackoff)
      );

      if (candidates.length === 0) {
        return { checked: 0, sent: 0, failed: 0, stillPending: 0 };
      }

      for (const alert of candidates) {
        checked += 1;
        // Always retry against the alert's own recipient phone so one manager's retry
        // never gets redirected to a different manager number.
        const targetPhone = formatInternationalPhoneE164(alert.targetPhone) ?? alert.targetPhone;
        const result = await this.sendAlertRecord(
          alert,
          targetPhone,
          transport
        );
        if (result.ok) {
          sent += 1;
        } else if (result.alert.status === 'failed') {
          failed += 1;
        } else {
          stillPending += 1;
        }
        if (result.alert.conversationId) {
          const refreshedSummary = getConversationById(result.alert.conversationId);
          if (refreshedSummary) {
            eventBus.publish({ type: 'conversation_updated', payload: refreshedSummary });
          }
        }
      }
      return { checked, sent, failed, stillPending };
    } finally {
      this.handoffRetryInFlight = false;
    }
  }

  async dispatchHandoffAlert(
    params: {
      requestKey: string;
      conversationId: string;
      customerPhone: string;
      customerName: string;
      customerMessage: string;
      requestedAt: string;
      handoffType?:
        | 'general'
        | 'personal_training'
        | 'explicit_maya_request'
        | 'girls_fitness_registration';
      reasonLabel?: string | null;
    },
    overrideTransport?: WhatsAppTransport
  ): Promise<{
    ok: boolean;
    duplicate?: boolean;
    alert?: HandoffAlertRecord;
    alerts: HandoffAlertRecord[];
    sentCount: number;
    failedCount: number;
    duplicateCount: number;
    error?: string;
  }> {
    const targets = getSystemAlertRecipients();
    if (targets.length === 0) {
      return {
        ok: false,
        alerts: [],
        sentCount: 0,
        failedCount: 0,
        duplicateCount: 0,
        error: 'לא הוגדרו מספרי WhatsApp להתראות מנהל.',
      };
    }

    const formattedCustomerPhone =
      formatInternationalPhoneE164(params.customerPhone) ?? params.customerPhone;
    const contextBlock =
      params.handoffType === 'personal_training' || params.handoffType === 'explicit_maya_request'
        ? null
        : formatEnhancedHandoffContext({
            conversationId: params.conversationId,
            reason: params.reasonLabel ?? params.customerMessage,
            explicitRequest: detectExplicitHandoffRequest(params.customerMessage),
          });
    const messageText = this.formatHandoffAlertMessage({
      customerPhone: formattedCustomerPhone,
      customerName: params.customerName,
      customerMessage: params.customerMessage,
      requestedAt: params.requestedAt,
      contextBlock,
      handoffType: params.handoffType,
      reasonLabel: params.reasonLabel,
    });

    // Strict per-recipient deduplication: index active unresolved alerts by normalized targetPhone
    const activeAlerts = getActiveHandoffAlertsForConversation(params.conversationId);
    const activeByTarget = new Map<string, HandoffAlertRecord>();
    for (const row of activeAlerts) {
      const normTarget = formatInternationalPhoneE164(row.targetPhone) ?? row.targetPhone.trim();
      const prev = activeByTarget.get(normTarget);
      if (!prev) {
        activeByTarget.set(normTarget, row);
        continue;
      }
      // Prefer a confirmed sent alert (to prevent duplicate sends), then active pending, then latest
      const rowIsSent = row.status === 'sent' && Boolean(row.waMessageId);
      const prevIsSent = prev.status === 'sent' && Boolean(prev.waMessageId);
      if (rowIsSent && !prevIsSent) {
        activeByTarget.set(normTarget, row);
      } else if (!prevIsSent && row.status === 'pending' && prev.status !== 'pending') {
        activeByTarget.set(normTarget, row);
      }
    }

    const alerts: HandoffAlertRecord[] = [];
    const errors: string[] = [];
    let sentCount = 0;
    let failedCount = 0;
    let duplicateCount = 0;
    let firstFailed: HandoffAlertRecord | undefined;
    let firstPending: HandoffAlertRecord | undefined;

    await dispatchToAllManagers({
      sendToPhone: async (targetE164) => {
        try {
          const existingActive = activeByTarget.get(targetE164);
          if (existingActive) {
            if (existingActive.status === 'sent' && existingActive.waMessageId) {
              duplicateCount += 1;
              alerts.push(existingActive);
              return { ok: true, waMessageId: existingActive.waMessageId };
            }
            if (existingActive.status === 'pending') {
              const lastAttemptMs = existingActive.lastAttemptAt
                ? Date.parse(existingActive.lastAttemptAt)
                : Date.parse(existingActive.createdAt);
              if (!Number.isNaN(lastAttemptMs) && Date.now() - lastAttemptMs < 30_000) {
                duplicateCount += 1;
                if (!firstPending) firstPending = existingActive;
                alerts.push(existingActive);
                return { ok: true, waMessageId: existingActive.waMessageId ?? undefined };
              }
            }
            const retryResult = await this.sendAlertRecord(
              existingActive,
              targetE164,
              overrideTransport
            );
            alerts.push(retryResult.alert);
            if (retryResult.ok) {
              sentCount += 1;
              return { ok: true, waMessageId: retryResult.alert.waMessageId ?? undefined };
            }
            failedCount += 1;
            errors.push(`${targetE164}: ${retryResult.error}`);
            if (retryResult.alert.status === 'failed' && !firstFailed) {
              firstFailed = retryResult.alert;
            } else if (!firstPending) {
              firstPending = retryResult.alert;
            }
            return { ok: false, error: retryResult.error };
          }

          const recipientRequestKey = `${params.requestKey}:${targetE164}`;
          const { record, created } = createOrGetHandoffAlert({
            requestKey: recipientRequestKey,
            kind: 'handoff',
            conversationId: params.conversationId,
            customerPhone: formattedCustomerPhone,
            customerName: params.customerName || null,
            customerMessage: params.customerMessage,
            targetPhone: targetE164,
            messageText,
            requestedAt: params.requestedAt,
          });

          if (!created && record.status === 'sent' && record.waMessageId) {
            duplicateCount += 1;
            alerts.push(record);
            return { ok: true, waMessageId: record.waMessageId };
          }

          const sendResult = await this.sendAlertRecord(record, targetE164, overrideTransport);
          alerts.push(sendResult.alert);
          if (sendResult.ok) {
            sentCount += 1;
            return { ok: true, waMessageId: sendResult.alert.waMessageId ?? undefined };
          }
          failedCount += 1;
          errors.push(`${maskPhoneForLog(targetE164)}: ${maskPhonesInText(sendResult.error)}`);
          if (sendResult.alert.status === 'failed' && !firstFailed) {
            firstFailed = sendResult.alert;
          } else if (!firstPending) {
            firstPending = sendResult.alert;
          }
          return { ok: false, error: sendResult.error };
        } catch (err: unknown) {
          failedCount += 1;
          const msg = sanitizeLogText(
            err instanceof Error ? err.message : 'שגיאה לא צפויה בשליחת התראה לנמען'
          );
          errors.push(`${maskPhoneForLog(targetE164)}: ${maskPhonesInText(msg)}`);
          this.logLine('error', 'handoff_alert_recipient_error', `target=${maskPhoneForLog(targetE164)} err=${maskPhonesInText(msg)}`);
          return { ok: false, error: msg };
        }
      },
    });

    const allDuplicate =
      duplicateCount === targets.length && sentCount === 0 && failedCount === 0;
    const ok = sentCount > 0 || allDuplicate;
    const primaryAlert = firstFailed ?? firstPending ?? alerts[alerts.length - 1];

    return {
      ok,
      duplicate: allDuplicate,
      alert: primaryAlert,
      alerts,
      sentCount,
      failedCount,
      duplicateCount,
      error: errors.length > 0 ? errors.join(' | ') : undefined,
    };
  }

  async sendTestHandoffAlert(
    overridePhoneRaw?: string
  ): Promise<{ ok: true; alert: HandoffAlertRecord } | { ok: false; alert?: HandoffAlertRecord; error: string }> {
    const hasExplicitPhone = typeof overridePhoneRaw === 'string' && overridePhoneRaw.trim().length > 0;
    const settings = getBotSettings();
    if (hasExplicitPhone) {
      const targetE164 = formatInternationalPhoneE164(overridePhoneRaw!.trim());
      if (!targetE164) {
        throw new Error('מספר ההתראות אינו תקין. יש להזין מספר ישראלי או בינלאומי תקין (לדוגמה: 050-1234567).');
      }
      const requestedAt = new Date().toISOString();
      const requestKey = `test:${Date.now()}:${Math.random().toString(36).slice(2, 8)}:${targetE164}`;
      const messageText = this.formatTestAlertMessage(targetE164, requestedAt);
      const { record } = createOrGetHandoffAlert({
        requestKey,
        kind: 'test',
        conversationId: null,
        customerPhone: null,
        customerName: null,
        customerMessage: 'שליחת הודעת בדיקה ממסך ההגדרות',
        targetPhone: targetE164,
        messageText,
        requestedAt,
      });
      return this.sendAlertRecord(record, targetE164);
    }

    // No explicit phone override -> send test alert to ALL configured manager numbers simultaneously
    const targets = getSystemAlertRecipients(settings.handoffAlertPhone || undefined);
    if (targets.length === 0) {
      throw new Error('מספר ההתראות אינו תקין. יש להזין מספר ישראלי או בינלאומי תקין (לדוגמה: 050-1234567).');
    }
    const requestedAt = new Date().toISOString();
    const batchKey = `test:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const sentRecords: HandoffAlertRecord[] = [];
    const failedRecords: Array<{ alert: HandoffAlertRecord; error: string }> = [];

    await dispatchToAllManagers({
      sendToPhone: async (targetE164) => {
        const messageText = this.formatTestAlertMessage(targetE164, requestedAt);
        const { record } = createOrGetHandoffAlert({
          requestKey: `${batchKey}:${targetE164}`,
          kind: 'test',
          conversationId: null,
          customerPhone: null,
          customerName: null,
          customerMessage: 'שליחת הודעת בדיקה לכל המנהלים',
          targetPhone: targetE164,
          messageText,
          requestedAt,
        });
        const res = await this.sendAlertRecord(record, targetE164);
        if (res.ok) {
          sentRecords.push(res.alert);
          return { ok: true, waMessageId: res.alert.waMessageId ?? undefined };
        }
        failedRecords.push({ alert: res.alert, error: res.error });
        return { ok: false, error: res.error };
      },
    });

    if (failedRecords.length === 0 && sentRecords.length > 0) {
      return { ok: true, alert: sentRecords[0] };
    }
    const firstFail = failedRecords[0];
    if (!firstFail) {
      return {
        ok: false,
        error: 'לא ניתן היה לשלוח התראת בדיקה — לא הוגדר יעד תקין.',
      };
    }
    return {
      ok: false,
      alert: firstFail.alert,
      error: failedRecords.map((f) => `${maskPhoneForLog(f.alert.targetPhone)}: ${maskPhonesInText(f.error)}`).join(' | '),
    };
  }

  async retryHandoffAlert(
    alertId: number
  ): Promise<{ ok: true; alert: HandoffAlertRecord } | { ok: false; alert: HandoffAlertRecord; error: string } | { ok: false; code: 'NOT_FOUND' | 'ALREADY_SENT'; error: string }> {
    const alert = getHandoffAlertById(alertId);
    if (!alert) {
      return { ok: false, code: 'NOT_FOUND', error: 'התראה זו לא נמצאה במערכת.' };
    }
    if (alert.status === 'sent' && alert.waMessageId) {
      return { ok: false, code: 'ALREADY_SENT', error: 'ההתראה כבר נשלחה בהצלחה — אין צורך לשלוח שוב.' };
    }

    // Retry against the alert's own recorded recipient so retrying manager B never sends to manager A
    const targetToUse = formatInternationalPhoneE164(alert.targetPhone) ?? alert.targetPhone;
    return this.sendAlertRecord(alert, targetToUse);
  }

  /**
   * Deduplicated system operational alert dispatcher using the existing WhatsApp alert channel.
   * Never sends more than once per cooldown window per alert key.
   */
  async dispatchOperationalAlert(
    key: string,
    title: string,
    details: string,
    options?: { cooldownMs?: number; overrideTransport?: WhatsAppTransport }
  ): Promise<{ sent: boolean; skippedReason?: string; waMessageId?: string }> {
    const cooldownMs = options?.cooldownMs ?? 30 * 60_000;
    const now = Date.now();
    const lastSentAt = this.operationalAlertSentAt.get(key) ?? 0;
    if (lastSentAt > 0 && now - lastSentAt < cooldownMs) {
      return { sent: false, skippedReason: 'cooldown_active' };
    }

    this.operationalAlertSentAt.set(key, now);

    // Always try optional out-of-band external webhook (works even when WhatsApp itself is down!)
    const severity: 'warning' | 'critical' =
      key === 'server_uncaught_exception' || key === 'wa_bad_session' || key === 'queue_stuck'
        ? 'critical'
        : 'warning';
    // Persist fault in durable manager_alert_queue for visibility in admin alerts center
    try {
      reportSystemFault({
        alertKey: key,
        title,
        detail: sanitizeLogText(details),
        severity,
        cooldownMs,
      });
    } catch {
      // Never break operational alert dispatch
    }
    const webhookRes = await sendExternalAlertWebhook({
      event: key,
      severity,
      title,
      details: sanitizeLogText(details),
      timestamp: new Date(now).toISOString(),
    });
    if (webhookRes.sent) {
      this.logLine('info', 'external_webhook_alert_sent', `key=${key} status=${webhookRes.statusCode}`);
    } else if (webhookRes.skippedReason && webhookRes.skippedReason !== 'disabled') {
      this.logLine(
        'warn',
        'external_webhook_alert_failed',
        `key=${key} reason=${webhookRes.skippedReason} err=${webhookRes.error ?? ''}`
      );
    }

    const targetPhones = getSystemAlertRecipients()
      .map((raw) => ({
        targetE164: formatInternationalPhoneE164(raw),
        targetJid: phoneToWhatsAppJid(raw),
      }))
      .filter((t): t is { targetE164: string; targetJid: string } => Boolean(t.targetE164 && t.targetJid));

    if (targetPhones.length === 0) {
      logActivity({
        category: 'error',
        level: 'warning',
        title: `התראת מערכת לא נשלחה ב-WhatsApp (${key}) — מספר יעד לא מוגדר`,
        details: `${title} | ${details}`,
      });
      return {
        sent: webhookRes.sent,
        skippedReason: webhookRes.sent ? undefined : 'missing_target_phone',
      };
    }

    const transport = options?.overrideTransport ?? this.getLiveTransport();
    if (!transport) {
      this.logLine('warn', 'operational_alert_deferred', `key=${key} (WA disconnected)`);
      return {
        sent: webhookRes.sent,
        skippedReason: webhookRes.sent ? undefined : 'whatsapp_disconnected',
      };
    }

    const { date, time } = this.formatIsraelDateTime(new Date(now).toISOString());
    const text = [
      '⚠️ התראת תקינות מערכת – No Limits Fitness Club',
      `נושא: ${title}`,
      `פרטים: ${sanitizeLogText(details)}`,
      `תאריך: ${date}`,
      `שעה: ${time}`,
      `מזהה התראה: ${key}`,
    ].join('\n');

    const sentIds: string[] = [];
    const sentTargets: string[] = [];
    const failedErrors: string[] = [];

    const dispatchRes = await dispatchToAllManagers({
      sendToPhone: async (targetE164, targetJid) => {
        try {
          const sent = await transport.sendText(targetJid, text);
          const waMessageId = sent?.key?.id?.trim();
          if (!waMessageId) {
            throw new Error('לא התקבל מזהה הודעה מ-WhatsApp');
          }
          markWaMessageProcessed(waMessageId);
          sentIds.push(waMessageId);
          sentTargets.push(targetE164);
          this.logLine('info', 'operational_alert_sent', `key=${key} target=${maskPhoneForLog(targetE164)} waId=${waMessageId}`);
          logActivity({
            category: 'whatsapp',
            level: 'info',
            title: `נשלחה התראת תקינות מערכת למנהל (${title})`,
            details: `יעד: ${maskPhoneForLog(targetE164)} | אישור: ${waMessageId}`,
          });
          return { ok: true, waMessageId };
        } catch (err: unknown) {
          const msg = sanitizeLogText(err instanceof Error ? err.message : 'שגיאה בשליחת התראת מערכת');
          failedErrors.push(`${maskPhoneForLog(targetE164)}: ${maskPhonesInText(msg)}`);
          this.logLine('error', 'operational_alert_failed', `key=${key} target=${maskPhoneForLog(targetE164)} err=${maskPhonesInText(msg)}`);
          logActivity({
            category: 'error',
            level: 'error',
            title: `כשל בשליחת התראת מערכת ל-${maskPhoneForLog(targetE164)} (${title})`,
            details: maskPhonesInText(msg),
          });
          return { ok: false, error: msg };
        }
      },
    });
    void dispatchRes;

    if (sentIds.length === 0) {
      // Only clear cooldown when NO WhatsApp recipient received the alert
      this.operationalAlertSentAt.delete(key);
      return {
        sent: webhookRes.sent,
        skippedReason: webhookRes.sent ? undefined : 'send_failed',
      };
    }

    return { sent: true, waMessageId: sentIds[0] };
  }

  /**
   * Safely recover fresh unfinished inbound messages after a restart or transient disconnect.
   * Respects manual_takeover, blocked numbers, bot active toggle, and avoids duplicate replies.
   */
  async recoverUnfinishedMessages(
    maxAgeMinutes = 10,
    overrideTransport?: WhatsAppTransport
  ): Promise<{ recovered: number; skippedAlreadyReplied: number }> {
    if (this.recoveryInFlight || this.shuttingDown) {
      return { recovered: 0, skippedAlreadyReplied: 0 };
    }
    if (!overrideTransport && !this.getLiveTransport()) {
      return { recovered: 0, skippedAlreadyReplied: 0 };
    }

    const settings = getBotSettings();
    if (!settings.isActive) {
      return { recovered: 0, skippedAlreadyReplied: 0 };
    }

    this.recoveryInFlight = true;
    let recovered = 0;
    let skippedAlreadyReplied = 0;

    try {
      const pending = listUnfinishedInboundMessages(maxAgeMinutes, 20);
      for (const row of pending) {
        if (
          (row.waMessageId && this.inFlightMessageIds.has(row.waMessageId)) ||
          this.conversationQueues.has(row.conversationId) ||
          this.pendingBatches.has(row.conversationId)
        ) {
          continue;
        }
        if (hasOutboundReplyAfter(row.conversationId, row.createdAt)) {
          updateMessageProcessingStatus(row.id, 'sent');
          skippedAlreadyReplied += 1;
          continue;
        }
        if (isPhoneBlocked(row.phone)) {
          updateMessageProcessingStatus(row.id, 'skipped_blocked', { error: 'מספר בטיפול אנושי/חסום' });
          continue;
        }
        if (isConversationManualTakeover(row.conversationId)) {
          updateMessageProcessingStatus(row.id, 'skipped_manual', { error: 'שיחה בטיפול אנושי' });
          continue;
        }

        const cleanContent = row.content.replace(/^\[הודעה קולית\]:\s*/, '').trim();
        if (!cleanContent || cleanContent.startsWith('[הודעה')) {
          updateMessageProcessingStatus(row.id, 'failed', { error: 'לא ניתן לשחזר תוכן ריק/מדיה' });
          continue;
        }

        this.logLine('info', 'recovering_unfinished_message', `id=${row.id.slice(0, 8)} status=${row.processingStatus}`);
        const batch: PendingBatchState = {
          conversationId: row.conversationId,
          phone: row.phone,
          contactName: row.contactName,
          items: [
            {
              promptText: cleanContent,
              savedMessageId: row.id,
              receivedAtMs: Date.parse(row.createdAt) || Date.now(),
            },
          ],
          timer: null,
          transport: overrideTransport,
          completionResolvers: [],
        };
        const result = await this.executeAutoReplyBatch(batch, Date.now());
        if (result.responseSource !== 'skipped') {
          recovered += 1;
        }
      }

      if (recovered > 0 || skippedAlreadyReplied > 0) {
        logActivity({
          category: 'whatsapp',
          level: 'info',
          title: `השלמת שחזור הודעות לאחר חיבור (${recovered} שוחזרו, ${skippedAlreadyReplied} כבר נענו)`,
          details: `חלון התאוששות: ${maxAgeMinutes} דקות.`,
        });
      }
      return { recovered, skippedAlreadyReplied };
    } catch (err: unknown) {
      const msg = sanitizeLogText(err instanceof Error ? err.message : 'שגיאה בשחזור הודעות');
      this.logLine('error', 'recovery_failed', msg);
      return { recovered, skippedAlreadyReplied };
    } finally {
      this.recoveryInFlight = false;
    }
  }
}

export const whatsappManager = new WhatsAppManager();

// Wire persistent manager alert service to reuse the single live Baileys socket (never a 2nd socket)
setManagerAlertTransportProvider(() => ({
  isConnected: () => {
    const state = whatsappManager.getState();
    return state.status === 'connected' && state.isSocketOpen;
  },
  sendTextToPhone: async (e164Phone: string, text: string) => {
    const jid = phoneToWhatsAppJid(e164Phone);
    if (!jid) {
      return { ok: false, error: 'מספר טלפון יעד אינו תקין' };
    }
    const transport = (whatsappManager as unknown as {
      getLiveTransport: () => WhatsAppTransport | null;
    }).getLiveTransport();
    if (!transport) {
      return { ok: false, error: 'WhatsApp אינו מחובר כרגע' };
    }
    try {
      const sent = await transport.sendText(jid, text);
      const waId = sent?.key?.id?.trim();
      if (!waId) {
        return { ok: false, error: 'לא התקבל אישור שליחה (waMessageId) מ-WhatsApp' };
      }
      markWaMessageProcessed(waId);
      return { ok: true, waMessageId: waId };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'שגיאה בשליחת הודעת התראה',
      };
    }
  },
}));

// Reuse the single live Baileys socket for verified Arbox payment confirmations (never a 2nd socket)
setArboxPaymentTransportProvider(() => ({
  isConnected: () => {
    const state = whatsappManager.getState();
    return state.status === 'connected' && state.isSocketOpen;
  },
  sendTextToPhone: async (e164Phone: string, text: string) => {
    const jid = phoneToWhatsAppJid(e164Phone);
    if (!jid) {
      return { ok: false, error: 'מספר טלפון יעד אינו תקין' };
    }
    const transport = (whatsappManager as unknown as {
      getLiveTransport: () => WhatsAppTransport | null;
    }).getLiveTransport();
    if (!transport) {
      return { ok: false, error: 'WhatsApp אינו מחובר כרגע' };
    }
    try {
      const sent = await transport.sendText(jid, text);
      const waId = sent?.key?.id?.trim();
      if (!waId) {
        return { ok: false, error: 'לא התקבל אישור שליחה (waMessageId) מ-WhatsApp' };
      }
      markWaMessageProcessed(waId);
      return { ok: true, waMessageId: waId };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'שגיאה בשליחת אישור תשלום',
      };
    }
  },
}));

setGeminiPersistentFailureListener(({ consecutiveFailures, errorMessage }) => {
  void whatsappManager.dispatchOperationalAlert(
    'gemini_persistent_failure',
    'כשל מתמשך במנוע Gemini AI',
    `זוהו ${consecutiveFailures} כשלים רצופים ב-Gemini. שגיאה אחרונה: ${errorMessage}`
  );
});
