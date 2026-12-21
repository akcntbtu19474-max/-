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
  flushPendingManagerAlerts,
  formatEnhancedHandoffContext,
  handleContactInboundForAlerts,
  reportSystemFault,
  resolveSystemFault,
  setManagerAlertTransportProvider,
} from './alertService.ts';
import { tryHandleArboxQuery } from './arboxQuery.ts';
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
  resolveTurnContext,
  updateStateFromBotReply,
} from './conversationState.ts';
import {
  createOrGetHandoffAlert,
  getActiveHandoffAlertsForConversation,
  getBotSettings,
  getConfiguredHandoffAlertPhones,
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
  enforceBotOutputPolicy,
  generateTrainerBotReply,
  getGeminiHealthState,
  setGeminiPersistentFailureListener,
  transcribeVoiceMessage,
} from './geminiService.ts';
import {
  extractPhoneFromJid,
  formatInternationalPhoneE164,
  normalizePhoneNumber,
  phoneToWhatsAppJid,
} from './phone.ts';
import { getDatabaseHealthInfo, listBackups } from './backupService.ts';
import { listActivityLogs } from './db.ts';
import {
  findTemplateSendLogByKey,
  getFailedOperationalCounts,
  getLastOutboundMessageAt,
  recordBotResponseMetric,
  recordTemplateSendLog,
} from './studioDb.ts';
import type {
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
const SILENT_DISCONNECT_THRESHOLD_MS = 75_000;
const KEEP_ALIVE_INTERVAL_MS = 20_000;
const CONNECT_TIMEOUT_MS = 20_000;
const DEFAULT_QUERY_TIMEOUT_MS = 25_000;
const SEND_MESSAGE_TIMEOUT_MS = 12_000;
const BATCH_STALL_TIMEOUT_MS = 25_000;
const APPEND_CATCHUP_WINDOW_MS = 180_000;
const MAX_RECONNECT_DELAY_MS = 60_000;
const BASE_RECONNECT_DELAY_MS = 1_500;

const SERVER_STARTED_AT_MS = Date.now();
const SERVER_INSTANCE_ID = crypto.randomUUID();

function sanitizeLogText(raw: string): string {
  return raw
    .replace(/(?:AIza|sk-)[A-Za-z0-9_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/(?:token|secret|password|auth|cred|noiseKey|signedIdentityKey|advSecretKey)["']?\s*[:=]\s*["']?[^\s,"'}]+/gi, '$&'.split(/[:=]/)[0] + '=[REDACTED]')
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

export function computeReconnectDelayMs(attempt: number, immediate = false): number {
  if (immediate) return 800;
  const exp = Math.min(BASE_RECONNECT_DELAY_MS * Math.pow(2, Math.max(0, attempt - 1)), MAX_RECONNECT_DELAY_MS);
  const jitterFactor = 0.8 + Math.random() * 0.4; // ±20% jitter
  return Math.round(Math.min(exp * jitterFactor, MAX_RECONNECT_DELAY_MS));
}

function describeDisconnectReason(code: number | undefined, rawMessage: string): string {
  switch (code) {
    case DisconnectReason.loggedOut:
      return 'המכשיר נותק מחשבון הוואטסאפ בטלפון (401 Logged Out)';
    case DisconnectReason.forbidden:
      return 'הגישה נדחתה על ידי שרתי WhatsApp (403 Forbidden)';
    case DisconnectReason.multideviceMismatch:
      return 'אי-התאמה בגרסת מכשירים מקושרים (411 Multidevice Mismatch)';
    case DisconnectReason.connectionReplaced:
      return 'חיבור אחר החליף את הסשן הזה (440 Connection Replaced)';
    case DisconnectReason.badSession:
      return 'קובץ סשן לא תקין (500 Bad Session)';
    case DisconnectReason.restartRequired:
      return 'נדרש אתחול קצר של החיבור (515 Restart Required)';
    case DisconnectReason.connectionClosed:
      return 'החיבור נסגר על ידי השרת (428 Connection Closed)';
    case DisconnectReason.connectionLost:
      return 'אבד קשר רשת מול שרתי WhatsApp (408 Connection Lost/Timed Out)';
    case DisconnectReason.unavailableService:
      return 'שירות WhatsApp אינו זמין זמנית (503 Unavailable)';
    default:
      return sanitizeLogText(rawMessage || 'החיבור לשרתי WhatsApp נסגר');
  }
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
  sendTimeoutMs?: number;
  batchStallTimeoutMs?: number;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  enableConsoleLogs?: boolean;
}

export class WhatsAppManager {
  private readonly authDbPath: string;
  private readonly deps: SocketFactoryDeps;
  private readonly watchdogIntervalMs: number;
  private readonly silentThresholdMs: number;
  private readonly sendTimeoutMs: number;
  private readonly batchStallTimeoutMs: number;
  private readonly baseReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private readonly enableConsoleLogs: boolean;

  private sock: WASocket | null = null;
  private authClose: (() => void) | null = null;
  private wsDetachers: Array<() => void> = [];
  private credsWriteChain: Promise<void> = Promise.resolve();

  private manualDisconnect = false;
  private shuttingDown = false;
  private everConnectedThisRun = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private connectInFlight: Promise<WhatsAppState> | null = null;
  private lastEventAtMs = 0;
  private lastInboundMessageAtMs = 0;
  private connectedSinceMs = 0;

  private conversationQueues = new Map<string, Promise<void>>();
  private queueActiveSinceMs = new Map<string, number>();
  private pendingBatches = new Map<string, PendingBatchState>();
  private conversationEpochs = new Map<string, number>();
  private activeAbortControllers = new Map<string, AbortController>();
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
    this.sendTimeoutMs = options?.sendTimeoutMs ?? SEND_MESSAGE_TIMEOUT_MS;
    this.batchStallTimeoutMs = options?.batchStallTimeoutMs ?? BATCH_STALL_TIMEOUT_MS;
    this.baseReconnectDelayMs = options?.baseReconnectDelayMs ?? BASE_RECONNECT_DELAY_MS;
    this.maxReconnectDelayMs = options?.maxReconnectDelayMs ?? MAX_RECONNECT_DELAY_MS;
    this.enableConsoleLogs = options?.enableConsoleLogs ?? true;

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

  private computeDelay(attempt: number, immediate = false): number {
    if (immediate) return Math.min(800, this.baseReconnectDelayMs);
    const exp = Math.min(
      this.baseReconnectDelayMs * Math.pow(2, Math.max(0, attempt - 1)),
      this.maxReconnectDelayMs
    );
    const jitter = 0.8 + Math.random() * 0.4;
    return Math.round(Math.min(exp * jitter, this.maxReconnectDelayMs));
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
      this.status === 'connected' &&
      (!isWsOpen || (this.lastEventAtMs > 0 && lastEventAgeMs > SILENT_DISCONNECT_THRESHOLD_MS * 2));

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
        ? `פתוח ופעיל · אירוע אחרון לפני ${Math.round(lastEventAgeMs / 1000)} שנ׳`
        : silentDisconnectSuspected
          ? `חשד לניתוק שקט (אין אירוע WS כבר ${Math.round(lastEventAgeMs / 1000)} שנ׳)`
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
    this.watchdogTimer = setInterval(() => {
      void this.runWatchdogCheck();
    }, this.watchdogIntervalMs);
    this.watchdogTimer.unref?.();
  }

  async runWatchdogCheck(): Promise<void> {
    if (this.shuttingDown || this.manualDisconnect || this.watchdogInFlight) return;
    this.watchdogInFlight = true;

    try {
      const sock = this.sock;
      const now = Date.now();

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
        const sinceLastEventMs = this.lastEventAtMs > 0 ? now - this.lastEventAtMs : 0;

        if (!wsOpen) {
          this.logLine('warn', 'watchdog_ws_closed', 'WebSocket reported closed while status=connected');
          logActivity({
            category: 'whatsapp',
            level: 'warning',
            title: 'זוהה ניתוק שקט (WebSocket סגור) — יוזם התחברות מחדש',
            details: 'הסשן השמור נשמר ללא מחיקה.',
          });
          await this.triggerControlledReconnect(sock, 'זוהה ניתוק שקט — ה-WebSocket נסגר', null, false);
          return;
        }

        if (this.lastEventAtMs > 0 && sinceLastEventMs > this.silentThresholdMs) {
          this.logLine(
            'warn',
            'watchdog_silent_timeout',
            `No WS activity for ${Math.round(sinceLastEventMs / 1000)}s (threshold ${Math.round(this.silentThresholdMs / 1000)}s)`
          );
          logActivity({
            category: 'whatsapp',
            level: 'warning',
            title: 'זוהה קיפאון / חוסר תגובה בחיבור WhatsApp — מרענן חיבור אוטומטית',
            details: `לא התקבל אירוע או Pong במשך ${Math.round(sinceLastEventMs / 1000)} שניות.`,
          });
          await this.triggerControlledReconnect(
            sock,
            `ניתוק שקט: אין פעילות WS במשך ${Math.round(sinceLastEventMs / 1000)} שניות`,
            null,
            false
          );
          return;
        }

        // Process any due durable handoff & manager alert retries while connection is healthy
        void this.retryPendingHandoffAlerts();
        void flushPendingManagerAlerts();
        return;
      }

      // If disconnected unexpectedly (not manual, not qr_required, not already reconnecting) with saved session
      if (
        !this.connectInFlight &&
        !this.reconnectTimer &&
        this.status === 'error' &&
        this.hasSavedAuthFile() &&
        !this.lastError?.includes('440') &&
        !this.lastError?.includes('500')
      ) {
        this.scheduleReconnect('התאוששות אוטומטית ממצב שגיאה', null, false);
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

  private attachWsListeners(sock: WASocket): void {
    this.detachWsListeners();
    const ws = getRawWs(sock);
    if (!ws?.on) return;

    const markAlive = () => {
      if (this.sock !== sock) return;
      this.lastEventAtMs = Date.now();
    };

    const onWsError = (err: unknown) => {
      if (this.sock !== sock) return;
      const msg = err instanceof Error ? err.message : String(err ?? 'ws error');
      this.logLine('warn', 'ws_error', msg);
    };

    const onWsClose = () => {
      if (this.sock !== sock) return;
      this.logLine('warn', 'ws_close', 'Raw WebSocket close event received');
    };

    const events: Array<[string, (...args: unknown[]) => void]> = [
      ['open', markAlive],
      ['pong', markAlive],
      ['message', markAlive],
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

    this.detachWsListeners();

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
    immediate: boolean
  ): Promise<void> {
    if (sourceSock && this.sock !== sourceSock) return;
    if (this.manualDisconnect || this.shuttingDown) return;

    recordWaDisconnectEvent(reason, code, true);
    await this.cleanupSocket(sourceSock);
    this.scheduleReconnect(reason, code, immediate);
  }

  private scheduleReconnect(reason: string, code: number | null, immediate: boolean): void {
    if (this.manualDisconnect || this.shuttingDown) {
      this.logLine('info', 'reconnect_skipped', 'manual disconnect or shutdown active');
      return;
    }
    if (this.reconnectTimer) {
      return; // Already scheduled (single timer guarantee)
    }

    this.reconnectAttempts += 1;
    const delayMs = this.computeDelay(this.reconnectAttempts, immediate);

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
      `attempt=${this.reconnectAttempts} delay=${delayMs}ms code=${code ?? 'none'} reason=${reason}`
    );

    logActivity({
      category: 'whatsapp',
      level: 'warning',
      title: `החיבור נסגר — מתוזמן חיבור מחדש אוטומטי (ניסיון ${this.reconnectAttempts})`,
      details: `${reason} · בעוד ${(delayMs / 1000).toFixed(1)} שניות (הסשן השמור נשמר).`,
    });

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect || this.shuttingDown) return;
      void this.connect();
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
      }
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

    try {
      const auth = await this.deps.createAuth(this.authDbPath);
      const isPaired = Boolean(auth.state.creds?.me?.id);
      auth.close();
      if (isPaired) {
        this.logLine('info', 'restore_paired_session', 'Starting automatic reconnect from saved session');
        logActivity({
          category: 'whatsapp',
          level: 'info',
          title: 'נמצאו פרטי חיבור שמורים — משחזר חיבור WhatsApp',
          details: null,
        });
        await this.connect();
      } else {
        this.setState({ status: 'disconnected' });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'שגיאה בבדיקת סשן שמור';
      this.logLine('error', 'restore_failed', msg);
      this.setState({ status: 'error', lastError: sanitizeLogText(msg) });
      logActivity({
        category: 'error',
        level: 'error',
        title: 'כשל בשחזור חיבור WhatsApp שמור',
        details: sanitizeLogText(msg),
      });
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
    updateWaConnectionMeta({ manualDisconnect: false });

    this.connectInFlight = this.performConnect().finally(() => {
      this.connectInFlight = null;
    });
    return this.connectInFlight;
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
      const auth = await this.deps.createAuth(this.authDbPath);
      this.authClose = auth.close;

      try {
        if (fs.existsSync(this.authDbPath)) {
          fs.chmodSync(this.authDbPath, 0o600);
        }
      } catch {
        // Ignore unsupported chmod
      }

      const version = await this.deps.getVersion();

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
      this.attachWsListeners(sock);
      this.startWatchdog();

      sock.ev.on('creds.update', () => {
        if (this.sock !== sock) return;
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
        if (this.sock !== sock) {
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
            if (this.sock !== sock) return;
            if (this.status === 'connected' && isSocketTransportOpen(sock)) return;
            this.reconnectAttempts = 0;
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
          if (this.sock !== sock) return;
          const nowIso = new Date().toISOString();
          const wasReconnect = this.everConnectedThisRun || this.reconnectAttempts > 0;
          this.everConnectedThisRun = true;
          this.connectedSinceMs = Date.now();
          this.reconnectAttempts = 0;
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

          this.logLine('info', wasReconnect ? 'connection_reopened' : 'connection_open', 'Authenticated and open');
          logActivity({
            category: 'whatsapp',
            level: 'info',
            title: wasReconnect
              ? 'חיבור WhatsApp שוחזר ואומת בהצלחה'
              : 'WhatsApp מחובר ומאומת בהצלחה',
            details: phone ? `מספר מחובר: ${phone}` : null,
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
          void flushPendingManagerAlerts(undefined, { ignoreBackoff: true });
        }

        if (connection === 'close') {
          if (this.sock !== sock) return;

          const boomError = lastDisconnect?.error as
            | { output?: { statusCode?: number }; message?: string }
            | undefined;
          const statusCode = boomError?.output?.statusCode;
          const reasonText = describeDisconnectReason(statusCode, boomError?.message || '');

          this.logLine('warn', 'connection_close', `code=${statusCode ?? 'none'} reason=${reasonText}`);

          await this.cleanupSocket(sock);

          if (this.shuttingDown) {
            return;
          }

          if (this.manualDisconnect) {
            recordWaDisconnectEvent('ניתוק ידני על ידי המנהל', statusCode ?? null, false);
            this.setState({
              status: 'manual_disconnect',
              qrCodeDataUrl: null,
              connectedPhone: null,
              connectedName: null,
              lastError: null,
            });
            return;
          }

          recordWaDisconnectEvent(reasonText, statusCode ?? null, true);

          // Non-recoverable auth logout / mismatch -> require fresh QR, DO NOT auto-reconnect loop!
          if (
            statusCode === DisconnectReason.loggedOut ||
            statusCode === DisconnectReason.forbidden ||
            statusCode === DisconnectReason.multideviceMismatch
          ) {
            this.reconnectAttempts = 0;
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
              details: reasonText,
            });
            void this.dispatchOperationalAlert(
              'wa_qr_required',
              'נדרשת סריקת QR חדשה לחיבור WhatsApp',
              `${reasonText} — לא ניתן לחדש חיבור אוטומטית.`
            );
            return;
          }

          // Another WhatsApp session replaced this one -> DO NOT fight in a reconnect loop!
          if (statusCode === DisconnectReason.connectionReplaced) {
            this.reconnectAttempts = 0;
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
          if (statusCode === DisconnectReason.badSession) {
            this.reconnectAttempts = 0;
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
              details: reasonText,
            });
            void this.dispatchOperationalAlert(
              'wa_bad_session',
              'תקלה בקובץ סשן WhatsApp (500)',
              'נדרשת התערבות מנהל וניקוי/חיבור מחדש.'
            );
            return;
          }

          // All transient disconnects (408, 428, 503, 515, network drop, unknown):
          // Persistent Exponential Backoff + Jitter keeping saved session intact!
          reportSystemFault({
            alertKey: 'wa_disconnected',
            title: 'ניתוק מחיבור WhatsApp',
            detail: reasonText,
            severity: 'warning',
          });
          const immediate = statusCode === DisconnectReason.restartRequired;
          this.scheduleReconnect(reasonText, statusCode ?? null, immediate);
        }
      });

      sock.ev.on('messages.upsert', async (event) => {
        if (this.sock !== sock) return;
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
      const message = sanitizeLogText(
        err instanceof Error ? err.message : 'שגיאה באתחול חיבור WhatsApp Web'
      );
      this.logLine('error', 'connect_failed', message);
      if (!this.manualDisconnect && !this.shuttingDown && this.hasSavedAuthFile()) {
        this.scheduleReconnect(message, null, false);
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
    this.clearReconnectTimer();
    this.stopWatchdog();
    this.reconnectAttempts = 0;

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
    this.clearReconnectTimer();
    this.stopWatchdog();
    this.reconnectAttempts = 0;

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
    if (!remoteJid) return;

    const inFlightController = this.activeAbortControllers.get(remoteJid);
    if (inFlightController) {
      this.bumpEpoch(remoteJid);
      inFlightController.abort();
      this.activeAbortControllers.delete(remoteJid);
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
    const timestampMs = msg.messageTimestamp
      ? Number(msg.messageTimestamp) * 1000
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
      if (detectExplicitHandoffRequest(messageTextForDb)) {
        const targetPhones = getConfiguredHandoffAlertPhones();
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
            title: `לקוח ביקש נציג שוב בשיחה שכבר בטיפול אנושי (${conversation.contactName})`,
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
      if (windowMs <= 0) {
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

    const makeSkipped = (reason: string): AutoReplyPerformanceMetrics => {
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
    dbReadMs = Date.now() - dbReadT0;

    const ctxT0 = Date.now();
    const resolved = resolveTurnContext(prevState, combinedText);
    contextBuildMs = Date.now() - ctxT0;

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

      if (abortCheck) return makeSkipped('cancelled_before_handoff');

      // 1) Persist handoff state FIRST so auto-replies stop immediately even if follow-up messages arrive mid-send
      const alertRequestKey = lastSavedMsgId
        ? `handoff:${batch.conversationId}:${lastSavedMsgId}`
        : `handoff:${batch.conversationId}:${earliestReceivedMs}`;
      const requestedAtIso = new Date(earliestReceivedMs).toISOString();

      const wT0 = Date.now();
      setConversationManualTakeover(batch.conversationId, true);
      dbWriteMs += Date.now() - wT0;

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
      const handoffReply = alertResult.ok
        ? 'העברתי את הבקשה שלך לנציג מהצוות שלנו. הוא יוכל להמשיך איתך מכאן 🙂'
        : 'רשמתי את הבקשה שלך לעבור לנציג אנושי והפסקתי את המענה האוטומטי. ההתראה ממתינה לשליחה/טיפול הצוות במערכת ויחזרו אליך בהקדם 😊';

      this.setBatchMessagesStatus(batch.items, 'send_pending');
      const sendStartMs = Date.now();
      const sent = await transport.sendText(batch.conversationId, handoffReply);
      whatsappSendMs = Date.now() - sendStartMs;
      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      const wT1 = Date.now();
      saveConversationState(updateStateFromBotReply(resolved.nextState, handoffReply, 'general'));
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
        : `alert_failed:${alertResult.error ?? 'unknown'}`;
      this.logLine('info', 'handoff_sent', `ms=${endToEndMs} ${alertStatusLabel}`);
      logActivity({
        category: !alertResult.ok || hasPartialFailure ? 'error' : 'bot_action',
        level: !alertResult.ok ? 'error' : hasPartialFailure ? 'warning' : 'info',
        title: alertResult.ok
          ? hasPartialFailure
            ? `השיחה עם ${batch.contactName} הועברה לנציג — התראה נשלחה ל-${alertResult.sentCount ?? 0}/${totalTargets} מנהלים (כשל/ניסיון חוזר ליתר)`
            : `השיחה עם ${batch.contactName} הועברה לטיפול נציג אנושי לבקשת הלקוח`
          : `השיחה עם ${batch.contactName} עברה לטיפול אנושי אך שליחת ההתראה ב-WhatsApp נכשלה`,
        details: alertResult.ok
          ? hasPartialFailure
            ? `תוך ${endToEndMs}ms | ${alertStatusLabel} | שגיאה: ${alertResult.error ?? 'ממתין לניסיון חוזר'}`
            : `תוך ${endToEndMs}ms | ${alertStatusLabel}`
          : `תוך ${endToEndMs}ms | שגיאה: ${alertResult.error ?? 'לא ידועה'}`,
        conversationId: batch.conversationId,
      });

      recordBotResponseMetric({
        conversationId: batch.conversationId,
        responseSource: 'handoff_policy',
        intent: 'explicit_handoff',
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
    // (Leaves static schedule & 50 ₪ new-lead trial flow untouched while Arbox is pending_setup)
    const arboxMatch = await tryHandleArboxQuery({
      conversationId: batch.conversationId,
      customerPhone: batch.phone,
      userText: combinedText,
    });

    if (arboxMatch) {
      const currentEpoch = this.conversationEpochs.get(batch.conversationId) ?? 0;
      if (
        currentEpoch !== epochAtStart ||
        isPhoneBlocked(batch.phone) ||
        isConversationManualTakeover(batch.conversationId) ||
        !getBotSettings().isActive
      ) {
        return makeSkipped('cancelled_before_arbox_reply');
      }

      const reply = enforceBotOutputPolicy(arboxMatch.reply, resolved);
      this.setBatchMessagesStatus(batch.items, 'send_pending');
      const sendStartMs = Date.now();
      const sent = await transport.sendText(batch.conversationId, reply);
      whatsappSendMs = Date.now() - sendStartMs;

      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      const wT1 = Date.now();
      saveConversationState(updateStateFromBotReply(resolved.nextState, reply, 'general'));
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

    // 2. Smart Context-Aware Fast Reply (natural Hebrew NLU + small talk + canonical studio facts)
    const fastMatch = tryBuildFastReply({
      userText: combinedText,
      resolved,
      settings: settingsBefore,
    });

    if (fastMatch) {
      const currentEpoch = this.conversationEpochs.get(batch.conversationId) ?? 0;
      if (
        currentEpoch !== epochAtStart ||
        isPhoneBlocked(batch.phone) ||
        isConversationManualTakeover(batch.conversationId) ||
        !getBotSettings().isActive
      ) {
        return makeSkipped('cancelled_before_fast_reply');
      }

      const reply = enforceBotOutputPolicy(fastMatch.reply, resolved);

      this.setBatchMessagesStatus(batch.items, 'send_pending');
      const sendStartMs = Date.now();
      const sent = await transport.sendText(batch.conversationId, reply);
      whatsappSendMs = Date.now() - sendStartMs;

      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      const wT1 = Date.now();
      const nextState = updateStateFromBotReply(
        resolved.nextState,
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
      const geminiStartMs = Date.now();
      const genResult = await generateTrainerBotReply({
        conversationId: batch.conversationId,
        latestIncomingText: combinedText,
        resolved,
        currentMessageId: lastSavedMsgId,
        signal: abortController.signal,
      });
      geminiMs = Date.now() - geminiStartMs;

      const currentEpoch = this.conversationEpochs.get(batch.conversationId) ?? 0;
      if (abortController.signal.aborted || currentEpoch !== epochAtStart) {
        return makeSkipped('superseded_or_aborted');
      }
      if (isPhoneBlocked(batch.phone)) return makeSkipped('blocked_during_generation');
      if (isConversationManualTakeover(batch.conversationId)) {
        return makeSkipped('manual_takeover_during_generation');
      }
      if (!getBotSettings().isActive) return makeSkipped('bot_disabled_during_generation');

      this.setBatchMessagesStatus(batch.items, 'send_pending');
      const sendStartMs = Date.now();
      const sent = await transport.sendText(batch.conversationId, genResult.reply);
      whatsappSendMs = Date.now() - sendStartMs;

      const sentWaId = sent?.key?.id || null;
      if (sentWaId) markWaMessageProcessed(sentWaId);

      const wT1 = Date.now();
      const nextState = updateStateFromBotReply(
        resolved.nextState,
        genResult.reply,
        genResult.questionType ?? null
      );
      saveConversationState(nextState);
      insertMessage({
        waMessageId: sentWaId,
        conversationId: batch.conversationId,
        direction: 'outbound',
        senderType: 'bot',
        content: genResult.reply,
        processingStatus: 'sent',
      });
      this.setBatchMessagesStatus(batch.items, 'sent');
      dbWriteMs += Date.now() - wT1;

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
      if (this.activeAbortControllers.get(batch.conversationId) === abortController) {
        this.activeAbortControllers.delete(batch.conversationId);
      }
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
  }): string {
    const formattedCustomerPhone =
      formatInternationalPhoneE164(params.customerPhone) ??
      params.customerPhone?.trim() ??
      'לא ידוע';
    const rawName = params.customerName?.trim() || '';
    const normName = normalizePhoneNumber(rawName);
    const normCust = normalizePhoneNumber(params.customerPhone);
    const hasDistinctName = Boolean(rawName) && (!normName || normName !== normCust);
    const { time } = this.formatIsraelDateTime(params.requestedAt);

    const lines = [
      '🚨 בקשה לנציג אנושי',
      'לקוח ביקש לדבר עם נציג אנושי.',
      `👤 שם: ${hasDistinctName ? rawName : 'לא ידוע'}`,
      `📱 מספר: ${formattedCustomerPhone}`,
      `💬 הודעה: ${params.customerMessage.trim()}`,
      params.contextBlock ? `\n${params.contextBlock}` : '',
      `🕒 שעה: ${time}`,
      'השיחה הועברה למצב מענה אנושי.',
      'יש להיכנס למערכת הניהול ולטפל בשיחה.',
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
          `id=${queued.id} target=${targetE164} attempt=${queued.attempts}/${maxAttempts} nextRetry=${nextRetryIso} err=${errorMsg}`
        );
        logActivity({
          category: 'error',
          level: 'warning',
          title: `התראת נציג אנושי נכשלה (ניסיון ${queued.attempts}/${maxAttempts}) — נשמרה לניסיון חוזר`,
          details: `יעד: ${targetE164} | שגיאה: ${errorMsg} | ניסיון הבא בעוד ${Math.round(delayMs / 1000)} שנ'`,
          conversationId: alert.conversationId,
        });
        return { ok: false as const, alert: queued, error: errorMsg };
      }

      const failed = markHandoffAlertFailed(started.id, errorMsg) ?? started;
      this.logLine(
        'error',
        reasonTag,
        `id=${failed.id} target=${targetE164} attempt=${failed.attempts}/${maxAttempts} exhausted=true err=${errorMsg}`
      );
      logActivity({
        category: 'error',
        level: 'error',
        title:
          alert.kind === 'test'
            ? `כשל בשליחת הודעת בדיקת התראה ל-${targetE164}`
            : `כשל סופי בשליחת התראת נציג אנושי ל-${targetE164} (${failed.attempts}/${maxAttempts})`,
        details: errorMsg,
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
      this.logLine(
        'info',
        alert.kind === 'test' ? 'handoff_test_alert_sent' : 'handoff_alert_sent',
        `id=${confirmed.id} target=${targetE164} attempt=${confirmed.attempts} waId=${waMessageId}`
      );
      logActivity({
        category: 'whatsapp',
        level: 'info',
        title: alert.kind === 'test'
          ? `הודעת בדיקת התראה נשלחה ל-${targetE164}`
          : `התראת העברה לנציג אנושי נשלחה ל-${targetE164}`,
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
    const settings = getBotSettings();
    const targets = getConfiguredHandoffAlertPhones(settings);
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
    const contextBlock = formatEnhancedHandoffContext({
      conversationId: params.conversationId,
      reason: params.customerMessage,
      explicitRequest: detectExplicitHandoffRequest(params.customerMessage),
    });
    const messageText = this.formatHandoffAlertMessage({
      customerPhone: formattedCustomerPhone,
      customerName: params.customerName,
      customerMessage: params.customerMessage,
      requestedAt: params.requestedAt,
      contextBlock,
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

    for (const targetE164 of targets) {
      try {
        const existingActive = activeByTarget.get(targetE164);
        if (existingActive) {
          if (existingActive.status === 'sent' && existingActive.waMessageId) {
            duplicateCount += 1;
            alerts.push(existingActive);
            continue;
          }
          if (existingActive.status === 'pending') {
            const lastAttemptMs = existingActive.lastAttemptAt
              ? Date.parse(existingActive.lastAttemptAt)
              : Date.parse(existingActive.createdAt);
            if (!Number.isNaN(lastAttemptMs) && Date.now() - lastAttemptMs < 30_000) {
              duplicateCount += 1;
              if (!firstPending) firstPending = existingActive;
              alerts.push(existingActive);
              continue;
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
          } else {
            failedCount += 1;
            errors.push(`${targetE164}: ${retryResult.error}`);
            if (retryResult.alert.status === 'failed' && !firstFailed) {
              firstFailed = retryResult.alert;
            } else if (!firstPending) {
              firstPending = retryResult.alert;
            }
          }
          continue;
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
          continue;
        }

        const sendResult = await this.sendAlertRecord(record, targetE164, overrideTransport);
        alerts.push(sendResult.alert);
        if (sendResult.ok) {
          sentCount += 1;
        } else {
          failedCount += 1;
          errors.push(`${targetE164}: ${sendResult.error}`);
          if (sendResult.alert.status === 'failed' && !firstFailed) {
            firstFailed = sendResult.alert;
          } else if (!firstPending) {
            firstPending = sendResult.alert;
          }
        }
      } catch (err: unknown) {
        failedCount += 1;
        const msg = sanitizeLogText(
          err instanceof Error ? err.message : 'שגיאה לא צפויה בשליחת התראה לנמען'
        );
        errors.push(`${targetE164}: ${msg}`);
        this.logLine('error', 'handoff_alert_recipient_error', `target=${targetE164} err=${msg}`);
      }
    }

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
  ): Promise<{ ok: true; alert: HandoffAlertRecord } | { ok: false; alert: HandoffAlertRecord; error: string }> {
    const settings = getBotSettings();
    const candidate =
      typeof overridePhoneRaw === 'string' && overridePhoneRaw.trim()
        ? overridePhoneRaw.trim()
        : settings.handoffAlertPhone;
    const targetE164 = formatInternationalPhoneE164(candidate);

    if (!targetE164) {
      throw new Error('מספר ההתראות אינו תקין. יש להזין מספר ישראלי או בינלאומי תקין (לדוגמה: 050-1234567).');
    }

    const requestedAt = new Date().toISOString();
    const requestKey = `test:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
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

    const settings = getBotSettings();
    const targetPhones = getConfiguredHandoffAlertPhones(settings)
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

    for (const { targetE164, targetJid } of targetPhones) {
      try {
        const sent = await transport.sendText(targetJid, text);
        const waMessageId = sent?.key?.id?.trim();
        if (!waMessageId) {
          throw new Error('לא התקבל מזהה הודעה מ-WhatsApp');
        }
        markWaMessageProcessed(waMessageId);
        sentIds.push(waMessageId);
        sentTargets.push(targetE164);
        this.logLine('info', 'operational_alert_sent', `key=${key} target=${targetE164} waId=${waMessageId}`);
        logActivity({
          category: 'whatsapp',
          level: 'info',
          title: `נשלחה התראת תקינות מערכת למנהל (${title})`,
          details: `יעד: ${targetE164} | אישור: ${waMessageId}`,
        });
      } catch (err: unknown) {
        const msg = sanitizeLogText(err instanceof Error ? err.message : 'שגיאה בשליחת התראת מערכת');
        failedErrors.push(`${targetE164}: ${msg}`);
        this.logLine('error', 'operational_alert_failed', `key=${key} target=${targetE164} err=${msg}`);
        logActivity({
          category: 'error',
          level: 'error',
          title: `כשל בשליחת התראת מערכת ל-${targetE164} (${title})`,
          details: msg,
        });
      }
    }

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
        await this.executeAutoReplyBatch(batch, Date.now());
        recovered += 1;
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

setGeminiPersistentFailureListener(({ consecutiveFailures, errorMessage }) => {
  void whatsappManager.dispatchOperationalAlert(
    'gemini_persistent_failure',
    'כשל מתמשך במנוע Gemini AI',
    `זוהו ${consecutiveFailures} כשלים רצופים ב-Gemini. שגיאה אחרונה: ${errorMessage}`
  );
});
