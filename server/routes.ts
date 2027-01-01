import { Router, type Request, type Response } from 'express';
import {
  claimInitialAdminPasscode,
  createRateLimiter,
  isAdminSetupRequired,
  issueAdminToken,
  requireAdminAuth,
  revokeAdminToken,
  verifyAdminPasscode,
  verifyAdminToken,
} from './auth.ts';
import { arboxService, getArboxApiCapabilities } from './arboxService.ts';
import { isAuthorizedManagerPhone } from './adminCommands.ts';
import { runtimeCache } from './cache.ts';
import { isValidIsoDate, toIsraelDateKey } from './studioDb.ts';
import {
  executeManagerFreezeDecision,
  getFreezeRequestByCode,
  listFreezeAuditLogs,
  listFreezeRequests,
  type FreezeActionType,
  type FreezeRequestStatus,
} from './freezeService.ts';
import type { DashboardPeriodBucket, DashboardPeriodComparison } from '../shared/types.ts';

const ALLOWED_FREEZE_STATUS_FILTERS = new Set<string>([
  'all',
  'open',
  'collecting',
  'pending_approval',
  'approved_pending_manual_action',
  'approved',
  'rejected',
  'executed_in_arbox',
  'failed',
  'cancelled',
  'needs_review',
]);
import {
  getArboxPaymentSummary,
  processVerifiedArboxPaymentEvent,
  retryArboxPaymentConfirmation,
  verifyArboxWebhookRequest,
} from './arboxPaymentService.ts';
import {
  acknowledgeManagerAlert,
  countManagerAlertQueueByStatus,
  listAdminCommandLogs,
  listConversationSummaries,
  listManagerAlertQueue,
  resetManagerAlertForManualRetry,
} from './alertsDb.ts';
import { flushPendingManagerAlerts } from './alertService.ts';
import { studioRouter } from './studioRoutes.ts';
import { intelligenceLabRouter } from './intelligenceLabRoutes.ts';
import {
  isGeminiConfigured,
  isWhatsAppAutoStartEnabled,
  isWhatsAppManualConnectAllowed,
} from './config.ts';
import { isExternalWebhookConfigured } from './externalAlert.ts';
import {
  addBlockedNumber,
  db,
  getBotSettings,
  getConversationById,
  getDashboardMetrics,
  getMessagesForConversation,
  listActivityLogs,
  listArboxBookingRequests,
  listArboxSessions,
  listBlockedNumbers,
  listConversations,
  listHandoffAlerts,
  logActivity,
  removeBlockedNumber,
  setConversationManualTakeover,
  updateBlockedNumberNote,
  updateBotSettings,
} from './db.ts';
import {
  generateAndSaveRealConversationSummary,
  getAiInsightsReport,
  getRealStructuredSummaryForConversation,
} from './insightsService.ts';
import {
  listAutomationLogs,
  listAutomationRules,
  runAutomationRule,
  updateAutomationRule,
} from './automationService.ts';
import { eventBus } from './eventBus.ts';
import { formatInternationalPhoneE164, parsePhoneListE164 } from './phone.ts';
import { whatsappManager } from './whatsappService.ts';
import {
  getQualitySummaryReport,
  getSmartFollowUpQueue,
  isWithinIsraelFollowUpHours,
  listEnrichedLeads,
  scoreConversationQuality,
} from './customerIntelligence.ts';
import {
  addStudioHoliday,
  applyCustomerDataCorrection,
  buildSingleCustomerLifecycleProfile,
  createServiceTicket,
  deleteCustomerLifecycleCache,
  getLifecycleAnalyticsReport,
  getLifecycleCenterSnapshot,
  getOnboardingJourneyDrafts,
  isAllowedProactiveSendTime,
  listLifecycleTemplates,
  listRenewalCandidates,
  listServiceTickets,
  previewClassAction,
  removeStudioHoliday,
  updateLifecycleTemplate,
  updateServiceTicket,
} from './customerLifecycle.ts';
import type {
  ActivityCategory,
  AutomationPreviewResult,
  DashboardExtendedStats,
  DashboardSummary,
  GlobalSearchResult,
  LeadPipelineStage,
  LeadStatus,
  ManagerAlertQueueStatus,
  ManagerAlertType,
  ServiceTicketCategory,
  ServiceTicketStatus,
  ServiceTicketUrgency,
} from '../shared/types.ts';

export const apiRouter = Router();

function setNoStoreHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

function asBoundedString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, maxLength);
}

// --- Public Authentication Routes ---

apiRouter.get('/auth/status', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  res.json({
    authenticated: verifyAdminToken(token),
    setupRequired: isAdminSetupRequired(),
    envConfigured: Boolean(process.env.ADMIN_PASSCODE?.trim()),
  });
});

const authRateLimit = createRateLimiter({
  windowMs: 15 * 60_000,
  maxRequests: 25,
  message: 'יותר מדי ניסיונות התחברות. המתן מספר דקות ונסה שוב.',
});

apiRouter.post('/auth/setup', authRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  if (!isAdminSetupRequired()) {
    res.status(409).json({ error: 'סיסמת המנהל כבר הוגדרה במערכת.' });
    return;
  }

  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  if (passcode.length < 4 || passcode.length > 100) {
    res.status(400).json({ error: 'סיסמת המנהל חייבת להכיל לפחות 4 תווים.' });
    return;
  }

  const claimed = claimInitialAdminPasscode(passcode);
  if (!claimed) {
    res.status(409).json({ error: 'סיסמת המנהל כבר הוגדרה במערכת.' });
    return;
  }

  const token = issueAdminToken();
  logActivity({
    category: 'bot_action',
    level: 'info',
    title: 'הוגדרה סיסמת מנהל ראשונית למערכת',
    details: null,
  });

  res.status(201).json({ token });
});

apiRouter.post('/auth/login', authRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  if (isAdminSetupRequired()) {
    res.status(409).json({ error: 'יש להגדיר סיסמת מנהל ראשונית תחילה.' });
    return;
  }

  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  if (!passcode || !verifyAdminPasscode(passcode)) {
    logActivity({
      category: 'bot_action',
      level: 'warning',
      title: 'ניסיון התחברות נכשל ללוח הניהול (סיסמה שגויה)',
      details: req.ip ? `מקור: ${String(req.ip).slice(0, 64)}` : null,
    });
    res.status(401).json({ error: 'סיסמת מנהל שגויה.' });
    return;
  }

  const token = issueAdminToken();
  res.json({ token });
});

apiRouter.post('/auth/logout', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const revoked = revokeAdminToken(token);
  res.json({ ok: true, revoked });
});

apiRouter.get('/health/live', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const wa = whatsappManager.getState();
  const waConnected = wa.status === 'connected' && wa.isSocketOpen;
  res.json({
    ok: true,
    serverActive: true,
    whatsappStatus: wa.status,
    isSocketOpen: wa.isSocketOpen,
    uptimeSeconds: wa.uptimeSeconds,
    connectedSinceAt: wa.connectedSinceAt ?? null,
    connectedDurationSeconds: wa.connectedDurationSeconds ?? null,
    serverStartedAt: wa.serverStartedAt ?? null,
    checkedAt: new Date().toISOString(),
    server: {
      active: true,
      uptimeSeconds: wa.uptimeSeconds,
      startedAt: wa.serverStartedAt ?? null,
    },
    whatsapp: {
      status: wa.status,
      connected: waConnected,
      socketOpen: wa.isSocketOpen,
      connectedSinceAt: wa.connectedSinceAt ?? null,
      connectedDurationSeconds: wa.connectedDurationSeconds ?? null,
      lastDisconnectedAt: wa.lastDisconnectedAt,
      lastReconnectedAt: wa.lastReconnectedAt,
      autoStartEnabled: isWhatsAppAutoStartEnabled(),
      manualConnectAllowed: isWhatsAppManualConnectAllowed(),
      hasSavedSession: wa.hasSavedSession,
    },
    externalAlertsConfigured: isExternalWebhookConfigured(),
  });
});

apiRouter.get('/health/whatsapp', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const wa = whatsappManager.getState();
  const waConnected = wa.status === 'connected' && wa.isSocketOpen;
  res.status(waConnected ? 200 : 503).json({
    ok: waConnected,
    serverActive: true,
    whatsappConnected: waConnected,
    whatsappStatus: wa.status,
    isSocketOpen: wa.isSocketOpen,
    checkedAt: new Date().toISOString(),
  });
});

// --- Verified Arbox Payment Webhook (Public endpoint protected by ARBOX_WEBHOOK_SECRET / HMAC) ---

const webhookRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  message: 'יותר מדי בקשות Webhook בדקה.',
});

apiRouter.post('/webhooks/arbox/payments', webhookRateLimit, async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const rawBody = (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});
  const auth = verifyArboxWebhookRequest({
    secretHeader:
      (typeof req.headers['x-arbox-webhook-secret'] === 'string'
        ? req.headers['x-arbox-webhook-secret']
        : null) ??
      (typeof req.headers['x-webhook-secret'] === 'string'
        ? req.headers['x-webhook-secret']
        : null),
    authHeader:
      typeof req.headers.authorization === 'string' ? req.headers.authorization : null,
    signatureHeader:
      typeof req.headers['x-arbox-signature'] === 'string'
        ? req.headers['x-arbox-signature']
        : null,
    rawBody,
  });

  if (!auth.ok) {
    res.status(auth.httpStatus).json({ ok: false, error: auth.reason ?? 'Unauthorized' });
    return;
  }

  const result = await processVerifiedArboxPaymentEvent(req.body, 'webhook');
  if (!result.ok && !result.payment) {
    res.status(400).json({ ok: false, error: result.error ?? 'Payload לא תקין.' });
    return;
  }

  res.status(200).json({
    ok: result.ok,
    duplicate: result.duplicate,
    waSent: result.waSent,
    needsReview: result.needsReview,
    paymentId: result.payment?.id ?? null,
    paymentStatus: result.payment?.paymentStatus ?? null,
    waConfirmationStatus: result.payment?.waConfirmationStatus ?? null,
    error: result.error ?? null,
  });
});

// --- Protected Admin Routes ---

apiRouter.use(requireAdminAuth);

apiRouter.use('/', studioRouter);
apiRouter.use('/lab', intelligenceLabRouter);

apiRouter.get('/health', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  res.json(whatsappManager.getHealthSnapshot());
});

apiRouter.get('/dashboard', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const settings = getBotSettings();
  const metrics = getDashboardMetrics();
  const recentLogs = listActivityLogs({ limit: 8 });
  const recentConversations = listConversations().slice(0, 6);
  const arboxStatus = arboxService.getStatusSummary();

  const tableExists = (name: string): boolean =>
    Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

  let customersContactedCount = metrics.activeConversations;
  let existingCustomersCount = 0;
  let newLeadsCount = 0;
  let openLeadsCount = 0;
  let interestedCount = 0;
  let completedRegistrationsCount = 0;
  let trialsBookedCount = 0;
  let openTasksCount = 0;
  let overdueTasksCount = 0;
  let pendingFreezeCount = 0;
  let pendingUnfreezeCount = 0;
  let failedMessagesCount = 0;

  const todayYmd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  try {
    const convTotal = db.prepare('SELECT COUNT(*) AS cnt FROM conversations').get() as { cnt: number };
    customersContactedCount = convTotal?.cnt ?? metrics.activeConversations;
    if (tableExists('customers')) {
      const r = db.prepare('SELECT COUNT(*) AS cnt FROM customers').get() as { cnt: number };
      existingCustomersCount = r?.cnt ?? 0;
    }
    if (tableExists('leads')) {
      const newR = db.prepare("SELECT COUNT(*) AS cnt FROM leads WHERE status = 'new'").get() as { cnt: number };
      const openR = db
        .prepare("SELECT COUNT(*) AS cnt FROM leads WHERE status NOT IN ('converted', 'lost')")
        .get() as { cnt: number };
      const convR = db.prepare("SELECT COUNT(*) AS cnt FROM leads WHERE status = 'converted'").get() as { cnt: number };
      const leadCols = db.prepare('PRAGMA table_info(leads)').all() as Array<{ name: string }>;
      const hasPipelineStage = leadCols.some((c) => c.name === 'pipeline_stage');
      const intR = hasPipelineStage
        ? (db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM leads
               WHERE status IN ('contacted', 'trial_offered')
                  OR pipeline_stage IN ('interested', 'in_conversation', 'awaiting_decision')`
            )
            .get() as { cnt: number })
        : (db
            .prepare("SELECT COUNT(*) AS cnt FROM leads WHERE status IN ('contacted', 'trial_offered')")
            .get() as { cnt: number });
      newLeadsCount = newR?.cnt ?? 0;
      openLeadsCount = openR?.cnt ?? 0;
      interestedCount = intR?.cnt ?? 0;
      completedRegistrationsCount = convR?.cnt ?? 0;
    }
    if (tableExists('trial_sessions')) {
      const tr = db
        .prepare("SELECT COUNT(*) AS cnt FROM trial_sessions WHERE status IN ('requested', 'scheduled', 'completed')")
        .get() as { cnt: number };
      trialsBookedCount = tr?.cnt ?? 0;
    }
    if (tableExists('tasks')) {
      const ot = db
        .prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE status != 'completed'")
        .get() as { cnt: number };
      const od = db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM tasks WHERE status != 'completed' AND due_date IS NOT NULL AND substr(due_date, 1, 10) < ?"
        )
        .get(todayYmd) as { cnt: number };
      openTasksCount = ot?.cnt ?? 0;
      overdueTasksCount = od?.cnt ?? 0;
    }
    if (tableExists('membership_freeze_requests')) {
      const fr = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM membership_freeze_requests
           WHERE action_type = 'freeze' AND status IN ('pending_approval', 'approved_pending_manual_action', 'needs_review')`
        )
        .get() as { cnt: number };
      const ufr = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM membership_freeze_requests
           WHERE action_type = 'unfreeze' AND status IN ('pending_approval', 'approved_pending_manual_action', 'needs_review')`
        )
        .get() as { cnt: number };
      pendingFreezeCount = fr?.cnt ?? 0;
      pendingUnfreezeCount = ufr?.cnt ?? 0;
    }
    const msgCols = db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
    if (msgCols.some((c) => c.name === 'processing_status')) {
      const fm = db
        .prepare("SELECT COUNT(*) AS cnt FROM messages WHERE processing_status = 'failed'")
        .get() as { cnt: number };
      failedMessagesCount = fm?.cnt ?? 0;
    }
  } catch {
    // Keep safe zero defaults if optional table missing
  }

  // Real Today vs Week vs Month comparison (cached 15s for lightweight polling)
  const periodComparison: DashboardPeriodComparison = runtimeCache.getTimed(
    `dashboard-periods:${todayYmd}`,
    15_000,
    () => {
      const shiftYmd = (ymd: string, delta: number): string => {
        const dt = new Date(`${ymd}T00:00:00Z`);
        dt.setUTCDate(dt.getUTCDate() + delta);
        return dt.toISOString().slice(0, 10);
      };
      const weekFrom = shiftYmd(todayYmd, -6);
      const monthFrom = `${todayYmd.slice(0, 7)}-01`;
      const earliest = weekFrom < monthFrom ? weekFrom : monthFrom;
      const sinceIso = `${shiftYmd(earliest, -1)}T00:00:00.000Z`;

      const emptyBucket = (label: string, fromDate: string): DashboardPeriodBucket => ({
        label,
        fromDate,
        toDate: todayYmd,
        newLeads: 0,
        conversions: 0,
        trials: 0,
        inboundMessages: 0,
        outboundMessages: 0,
        newConversations: 0,
      });

      const todayB = emptyBucket('היום', todayYmd);
      const weekB = emptyBucket('7 ימים אחרונים', weekFrom);
      const monthB = emptyBucket('החודש הנוכחי', monthFrom);

      const bump = (dateKey: string, field: keyof Omit<DashboardPeriodBucket, 'label' | 'fromDate' | 'toDate'>) => {
        if (!dateKey) return;
        if (dateKey === todayYmd) todayB[field] += 1;
        if (dateKey >= weekFrom && dateKey <= todayYmd) weekB[field] += 1;
        if (dateKey >= monthFrom && dateKey <= todayYmd) monthB[field] += 1;
      };

      try {
        const msgs = db
          .prepare('SELECT direction, created_at FROM messages WHERE created_at >= ?')
          .all(sinceIso) as Array<{ direction: string; created_at: string }>;
        for (const m of msgs) {
          bump(toIsraelDateKey(m.created_at), m.direction === 'inbound' ? 'inboundMessages' : 'outboundMessages');
        }
        const convs = db
          .prepare('SELECT created_at FROM conversations WHERE created_at >= ?')
          .all(sinceIso) as Array<{ created_at: string }>;
        for (const c of convs) {
          bump(toIsraelDateKey(c.created_at), 'newConversations');
        }
        if (tableExists('leads')) {
          const lds = db
            .prepare('SELECT status, created_at FROM leads WHERE created_at >= ?')
            .all(sinceIso) as Array<{ status: string; created_at: string }>;
          for (const l of lds) {
            const dk = toIsraelDateKey(l.created_at);
            bump(dk, 'newLeads');
            if (l.status === 'converted') bump(dk, 'conversions');
          }
        }
        if (tableExists('trial_sessions')) {
          const trs = db
            .prepare('SELECT created_at FROM trial_sessions WHERE created_at >= ?')
            .all(sinceIso) as Array<{ created_at: string }>;
          for (const t of trs) {
            bump(toIsraelDateKey(t.created_at), 'trials');
          }
        }
      } catch {
        // Keep honest zeros if optional table missing
      }

      return { today: todayB, week: weekB, month: monthB };
    }
  );

  const extendedStats: DashboardExtendedStats = {
    customersContactedCount,
    newLeadsCount,
    openLeadsCount,
    interestedCount,
    completedRegistrationsCount,
    existingCustomersCount,
    trialsBookedCount,
    openTasksCount,
    overdueTasksCount,
    activeMembershipsCount: null, // Never fabricate; Arbox bulk active membership count is not verified
    pendingFreezeCount,
    pendingUnfreezeCount,
    sentMessagesCount: metrics.sentMessages,
    failedMessagesCount,
    handoffConversationsCount: metrics.manualTakeoverCount,
    arboxStatus: arboxStatus.connectionStatus,
    arboxLastSyncAt: arboxStatus.lastSyncAt,
    arboxIsDataFresh: arboxStatus.isDataFresh,
    arboxDataAgeSeconds: arboxStatus.dataAgeSeconds,
    arboxLastErrorMessage: arboxStatus.lastErrorMessage,
    arboxSyncedSessionsCount: arboxStatus.syncedSessionsCount,
    arboxErrorCount: arboxStatus.errorCount,
    serverUptimeSeconds: Math.floor(process.uptime()),
    memoryHeapUsedMb: Math.round((process.memoryUsage().heapUsed / (1024 * 1024)) * 10) / 10,
    periodComparison,
  };

  const summary: DashboardSummary = {
    botActive: settings.isActive,
    botName: settings.botName,
    whatsapp: whatsappManager.getState(),
    geminiConfigured: isGeminiConfigured(),
    health: whatsappManager.getHealthSnapshot(),
    metrics,
    extendedStats,
    recentLogs,
    recentConversations,
  };

  res.json(summary);
});

apiRouter.get('/whatsapp/status', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  res.json(whatsappManager.getState());
});

apiRouter.post('/whatsapp/connect', async (_req: Request, res: Response) => {
  try {
    const state = await whatsappManager.connect();
    res.json(state);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'שגיאה בהפעלת חיבור WhatsApp';
    const isBlocked =
      message.includes('WHATSAPP_AUTO_START') || message.includes('חיבור כפול נחסם');
    res.status(isBlocked ? 409 : 500).json({ error: message });
  }
});

apiRouter.post('/whatsapp/disconnect', async (_req: Request, res: Response) => {
  try {
    const state = await whatsappManager.disconnect();
    res.json(state);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'שגיאה בניתוק חיבור WhatsApp';
    res.status(500).json({ error: message });
  }
});

apiRouter.post('/whatsapp/unpair', async (_req: Request, res: Response) => {
  try {
    const state = await whatsappManager.logoutAndResetSession();
    res.json(state);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'שגיאה בביטול קישור WhatsApp';
    res.status(500).json({ error: message });
  }
});

apiRouter.get('/conversations', (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const conversations = listConversations(search);
  res.json({ conversations });
});

function safeDecodeId(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw);
    if (!decoded || decoded.length > 200) return null;
    return decoded;
  } catch {
    return null;
  }
}

apiRouter.get('/conversations/:id/messages', (req: Request, res: Response) => {
  const id = safeDecodeId(String(req.params.id || ''));
  if (!id) {
    res.status(400).json({ error: 'מזהה שיחה אינו תקין.' });
    return;
  }
  const conversation = getConversationById(id);
  if (!conversation) {
    res.status(404).json({ error: 'השיחה המבוקשת לא נמצאה.' });
    return;
  }
  const messages = getMessagesForConversation(id, 200);
  res.json({ conversation, messages });
});

apiRouter.patch('/conversations/:id/takeover', (req: Request, res: Response) => {
  const id = safeDecodeId(String(req.params.id || ''));
  if (!id) {
    res.status(400).json({ error: 'מזהה שיחה אינו תקין.' });
    return;
  }
  const manualTakeover = Boolean(req.body?.manualTakeover);

  if (manualTakeover) {
    whatsappManager.cancelPendingBotWork(id, 'נציג אנושי השתלט על השיחה');
  }

  const updated = setConversationManualTakeover(id, manualTakeover);
  if (!updated) {
    res.status(404).json({ error: 'השיחה המבוקשת לא נמצאה.' });
    return;
  }

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: manualTakeover
      ? `הופעל טיפול אנושי בשיחה עם ${updated.contactName}`
      : `השיחה עם ${updated.contactName} הוחזרה למענה אוטומטי של הבוט`,
    details: `טלפון: ${updated.phone}`,
    conversationId: id,
  });

  res.json({ conversation: updated });
});

apiRouter.post('/conversations/:id/messages', async (req: Request, res: Response) => {
  const id = safeDecodeId(String(req.params.id || ''));
  if (!id) {
    res.status(400).json({ error: 'מזהה שיחה אינו תקין.' });
    return;
  }
  const text = asBoundedString(req.body?.text, 4000);
  if (!text) {
    res.status(400).json({ error: 'יש להזין תוכן הודעה לפני השליחה.' });
    return;
  }

  try {
    const saved = await whatsappManager.sendManualMessage(id, text);
    res.status(201).json({ message: saved });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'שגיאה בשליחת ההודעה ב-WhatsApp';
    const status = message.includes('אינו מחובר') ? 409 : 400;
    logActivity({
      category: 'error',
      level: 'error',
      title: 'כשל בשליחת הודעה ידנית',
      details: message,
      conversationId: id,
    });
    res.status(status).json({ error: message });
  }
});

// --- Blocked Numbers (Human Handling List) ---

apiRouter.get('/blocked-numbers', (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  res.json({ items: listBlockedNumbers(search) });
});

apiRouter.post('/blocked-numbers', (req: Request, res: Response) => {
  const rawPhone = asBoundedString(req.body?.phone, 40);
  const note = asBoundedString(req.body?.note, 300);

  const result = addBlockedNumber({
    rawPhone,
    note,
    addedBy: 'admin',
  });

  if (!result.ok) {
    const status = result.code === 'DUPLICATE' ? 409 : 400;
    res.status(status).json({ error: result.error });
    return;
  }

  // Cancel any in-flight bot replies for this phone immediately
  whatsappManager.cancelPendingBotWork(
    result.entry.normalizedPhone,
    'המספר הוסף לרשימת טיפול אנושי'
  );

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `המספר ${result.entry.normalizedPhone} נוסף לרשימת טיפול אנושי`,
    details: result.entry.note ? `הערה: ${result.entry.note}` : null,
  });

  res.status(201).json({ item: result.entry });
});

apiRouter.patch('/blocked-numbers/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'מזהה רשומה אינו תקין.' });
    return;
  }
  const note = asBoundedString(req.body?.note, 300);
  const updated = updateBlockedNumberNote(id, note);
  if (!updated) {
    res.status(404).json({ error: 'המספר לא נמצא ברשימה.' });
    return;
  }
  res.json({ item: updated });
});

apiRouter.delete('/blocked-numbers/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'מזהה רשומה אינו תקין.' });
    return;
  }

  const removed = removeBlockedNumber(id);
  if (!removed) {
    res.status(404).json({ error: 'המספר לא נמצא ברשימה.' });
    return;
  }

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `המספר ${removed.normalizedPhone} הוסר מרשימת טיפול אנושי`,
    details: null,
  });

  res.json({ removed });
});

// --- Bot Settings ---

apiRouter.get('/settings', (_req: Request, res: Response) => {
  res.json({
    settings: getBotSettings(),
    geminiConfigured: isGeminiConfigured(),
  });
});

apiRouter.put('/settings', (req: Request, res: Response) => {
  const body = req.body ?? {};
  const previous = getBotSettings();
  const nextActive =
    typeof body.isActive === 'boolean' ? body.isActive : previous.isActive;

  let nextHandoffAlertPhone = previous.handoffAlertPhone;
  let nextHandoffAlertPhones = parsePhoneListE164(
    previous.handoffAlertPhones && previous.handoffAlertPhones.length > 0
      ? previous.handoffAlertPhones
      : previous.handoffAlertPhone
  );

  if (Array.isArray(body.handoffAlertPhones) || typeof body.handoffAlertPhones === 'string') {
    const rawItems = Array.isArray(body.handoffAlertPhones)
      ? body.handoffAlertPhones
      : body.handoffAlertPhones.split(/[,;\n]+/);
    const validated: string[] = [];
    for (const item of rawItems) {
      const trimmed = typeof item === 'string' ? item.trim() : '';
      if (!trimmed) continue;
      const normalized = formatInternationalPhoneE164(trimmed);
      if (!normalized) {
        res.status(400).json({
          error: `מספר ה-WhatsApp "${trimmed}" אינו תקין. יש להזין מספר ישראלי או בינלאומי תקין.`,
        });
        return;
      }
      if (!validated.includes(normalized)) {
        validated.push(normalized);
      }
    }
    nextHandoffAlertPhones = validated;
    nextHandoffAlertPhone = validated[0] ?? '';
  } else if (typeof body.handoffAlertPhone === 'string') {
    const rawAlert = body.handoffAlertPhone.trim();
    if (!rawAlert) {
      nextHandoffAlertPhone = '';
      nextHandoffAlertPhones = nextHandoffAlertPhones.filter((p) => p !== previous.handoffAlertPhone);
    } else {
      const normalized = formatInternationalPhoneE164(rawAlert);
      if (!normalized) {
        res.status(400).json({
          error: 'מספר ה-WhatsApp להתראות אינו תקין. יש להזין מספר ישראלי או בינלאומי תקין (לדוגמה: 050-1234567 או +972501234567).',
        });
        return;
      }
      nextHandoffAlertPhone = normalized;
      // Preserve additional configured managers when a legacy client updates only the primary phone
      const rest = nextHandoffAlertPhones.filter(
        (p) => p !== previous.handoffAlertPhone && p !== normalized
      );
      nextHandoffAlertPhones = [normalized, ...rest];
    }
  }

  const updated = updateBotSettings({
    isActive: nextActive,
    botName: typeof body.botName === 'string' ? asBoundedString(body.botName, 120) : previous.botName,
    personality:
      typeof body.personality === 'string'
        ? asBoundedString(body.personality, 1500)
        : previous.personality,
    systemInstructions:
      typeof body.systemInstructions === 'string'
        ? asBoundedString(body.systemInstructions, 4000)
        : previous.systemInstructions,
    businessInfo:
      typeof body.businessInfo === 'string'
        ? asBoundedString(body.businessInfo, 8000)
        : previous.businessInfo,
    pricingInfo:
      typeof body.pricingInfo === 'string'
        ? asBoundedString(body.pricingInfo, 4000)
        : previous.pricingInfo,
    workingHours:
      typeof body.workingHours === 'string'
        ? asBoundedString(body.workingHours, 4000)
        : previous.workingHours,
    handoffAlertPhone: nextHandoffAlertPhone,
    handoffAlertPhones: nextHandoffAlertPhones,
  });

  const statusChanged = previous.isActive !== updated.isActive;
  logActivity({
    category: 'bot_action',
    level: 'info',
    title: statusChanged
      ? updated.isActive
        ? 'הבוט הופעל למענה אוטומטי'
        : 'הבוט כובה והושהה'
      : 'הגדרות הבוט עודכנו ונשמרו',
    details:
      updated.handoffAlertPhones && updated.handoffAlertPhones.length > 0
        ? `מספרי התראות נציג: ${updated.handoffAlertPhones.join(', ')}`
        : updated.handoffAlertPhone
          ? `מספר התראות נציג: ${updated.handoffAlertPhone}`
          : updated.botName
            ? `שם הבוט: ${updated.botName}`
            : null,
  });

  res.json({
    settings: updated,
    geminiConfigured: isGeminiConfigured(),
  });
});

// --- Human Handoff WhatsApp Alerts ---

apiRouter.get('/handoff-alerts', (req: Request, res: Response) => {
  const limit = Number(req.query.limit) || 50;
  res.json({ alerts: listHandoffAlerts(limit) });
});

apiRouter.post('/handoff-alerts/test', async (req: Request, res: Response) => {
  try {
    const rawPhone =
      typeof req.body?.phone === 'string' ? req.body.phone.trim() : undefined;
    const result = await whatsappManager.sendTestHandoffAlert(rawPhone);
    if (!result.ok) {
      const status = result.error.includes('אינו מחובר') ? 409 : 502;
      res.status(status).json({
        ok: false,
        error: result.error,
        alert: result.alert,
      });
      return;
    }
    res.json({
      ok: true,
      alert: result.alert,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'שגיאה בשליחת הודעת בדיקה להתראה';
    res.status(400).json({ ok: false, error: message });
  }
});

apiRouter.post('/handoff-alerts/:id/retry', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ ok: false, error: 'מזהה התראה אינו תקין.' });
    return;
  }

  const result = await whatsappManager.retryHandoffAlert(id);
  if (!result.ok) {
    if ('code' in result) {
      res.status(result.code === 'NOT_FOUND' ? 404 : 409).json({
        ok: false,
        error: result.error,
      });
      return;
    }
    const status = result.error.includes('אינו מחובר') ? 409 : 502;
    res.status(status).json({
      ok: false,
      error: result.error,
      alert: result.alert,
    });
    return;
  }

  res.json({ ok: true, alert: result.alert });
});

// --- Persistent Manager Alerts Queue, Summaries & Admin Command Logs ---

apiRouter.get('/alerts/queue', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
  const validStatuses = new Set(['all', 'pending', 'sent', 'failed', 'expired']);
  const status = (validStatuses.has(rawStatus) ? rawStatus : 'all') as
    | ManagerAlertQueueStatus
    | 'all';

  const rawType = typeof req.query.alertType === 'string' ? req.query.alertType : 'all';
  const validTypes = new Set([
    'all',
    'new_customer',
    'returning_customer',
    'conversation_summary',
    'handoff_context',
    'system_fault',
    'system_recovery',
    'daily_report',
  ]);
  const alertType = (validTypes.has(rawType) ? rawType : 'all') as
    | ManagerAlertType
    | 'all';

  const limit = Number(req.query.limit) || 100;
  res.json({
    alerts: listManagerAlertQueue({ status, alertType, limit }),
    counts: countManagerAlertQueueByStatus(),
  });
});

apiRouter.post('/alerts/queue/:id/ack', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'מזהה התראה אינו תקין.' });
    return;
  }
  const updated = acknowledgeManagerAlert(id);
  if (!updated) {
    res.status(404).json({ error: 'ההתראה לא נמצאה.' });
    return;
  }
  res.json({ alert: updated, counts: countManagerAlertQueueByStatus() });
});

apiRouter.post('/alerts/queue/:id/retry', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'מזהה התראה אינו תקין.' });
    return;
  }
  const reset = resetManagerAlertForManualRetry(id);
  if (!reset) {
    res.status(404).json({ error: 'ההתראה לא נמצאה או שכבר נשלחה.' });
    return;
  }
  const flushResult = await flushPendingManagerAlerts(undefined, { ignoreBackoff: true, limit: 10 });
  res.json({
    alert: reset,
    flushResult,
    alerts: listManagerAlertQueue({ limit: 100 }),
    counts: countManagerAlertQueueByStatus(),
  });
});

apiRouter.get('/alerts/command-logs', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const limit = Number(req.query.limit) || 50;
  res.json({ logs: listAdminCommandLogs(limit) });
});

apiRouter.get('/alerts/summaries', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const limit = Number(req.query.limit) || 40;
  res.json({ summaries: listConversationSummaries(limit) });
});

apiRouter.patch('/settings/toggle', (req: Request, res: Response) => {
  const current = getBotSettings();
  const nextActive =
    typeof req.body?.isActive === 'boolean' ? req.body.isActive : !current.isActive;

  const updated = updateBotSettings({
    ...current,
    isActive: nextActive,
  });

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: updated.isActive
      ? 'הבוט הופעל למענה אוטומטי'
      : 'הבוט כובה והושהה',
    details: null,
  });

  res.json({ settings: updated });
});

apiRouter.get('/logs', (req: Request, res: Response) => {
  const rawCat = typeof req.query.category === 'string' ? req.query.category : 'all';
  const validCategories = new Set(['all', 'message', 'error', 'bot_action', 'whatsapp']);
  const category = validCategories.has(rawCat)
    ? (rawCat as ActivityCategory | 'all')
    : 'all';
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const limit = Number(req.query.limit) || 150;

  const logs = listActivityLogs({ category, search, limit });
  res.json({ logs });
});

// --- Arbox Integration (Protected Admin Only — never exposes raw API key or trainee PII) ---

apiRouter.get('/arbox/status', (_req: Request, res: Response) => {
  res.json({ status: arboxService.getStatusSummary() });
});

apiRouter.put('/arbox/config', (req: Request, res: Response) => {
  const body = req.body ?? {};
  const patch: Parameters<typeof arboxService.updateConfig>[0] = {};

  if (typeof body.apiKey === 'string') {
    const trimmed = body.apiKey.trim();
    if (trimmed) {
      if (trimmed.length < 6 || trimmed.length > 300) {
        res.status(400).json({ error: 'מפתח ה-API של Arbox אינו תקין.' });
        return;
      }
      patch.apiKey = trimmed;
    }
  }
  if (typeof body.locationId === 'string') {
    patch.locationId = body.locationId.trim().slice(0, 64) || null;
  } else if (body.locationId === null) {
    patch.locationId = null;
  }
  if (typeof body.syncIntervalMinutes === 'number' && Number.isFinite(body.syncIntervalMinutes)) {
    patch.syncIntervalMinutes = body.syncIntervalMinutes;
  }
  if (typeof body.freshnessTtlMinutes === 'number' && Number.isFinite(body.freshnessTtlMinutes)) {
    patch.freshnessTtlMinutes = body.freshnessTtlMinutes;
  }
  if (typeof body.botLiveScheduleEnabled === 'boolean') {
    patch.botLiveScheduleEnabled = body.botLiveScheduleEnabled;
  }
  if (typeof body.bookingApiEnabled === 'boolean') {
    patch.bookingApiEnabled = body.bookingApiEnabled;
  }

  const status = arboxService.updateConfig(patch);
  logActivity({
    category: 'bot_action',
    level: 'info',
    title: 'הגדרות אינטגרציית Arbox עודכנו',
    details: patch.apiKey ? 'מפתח API עודכן (נשמר בצד השרת בלבד)' : `תדירות סנכרון: ${status.config.syncIntervalMinutes} דק׳`,
  });
  res.json({ status });
});

apiRouter.delete('/arbox/config/key', (_req: Request, res: Response) => {
  const status = arboxService.clearStoredApiKey();
  logActivity({
    category: 'bot_action',
    level: 'info',
    title: 'מפתח ה-API של Arbox הוסר מהמערכת',
    details: null,
  });
  res.json({ status });
});

apiRouter.post('/arbox/test', async (_req: Request, res: Response) => {
  const result = await arboxService.testConnection();
  const httpCode = result.status.connectionStatus === 'pending_setup' ? 400 : 200;
  res.status(httpCode).json(result);
});

apiRouter.post('/arbox/sync', async (req: Request, res: Response) => {
  const fromDate =
    typeof req.body?.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.fromDate)
      ? req.body.fromDate
      : undefined;
  const toDate =
    typeof req.body?.toDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.toDate)
      ? req.body.toDate
      : undefined;

  const result = await arboxService.syncSchedule({
    fromDate,
    toDate,
    reason: 'manual',
  });
  // Never return HTTP 401 for upstream Arbox auth errors (401 is reserved for admin session auth)
  const httpCode = result.ok
    ? 200
    : result.status.connectionStatus === 'pending_setup'
      ? 400
      : 502;
  res.status(httpCode).json(result);
});

apiRouter.get('/arbox/sessions', (req: Request, res: Response) => {
  const fromDate =
    typeof req.query.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.fromDate)
      ? req.query.fromDate
      : undefined;
  const toDate =
    typeof req.query.toDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.toDate)
      ? req.query.toDate
      : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const limit = Number(req.query.limit) || 200;

  const sessions = listArboxSessions({ fromDate, toDate, search, limit });
  res.json({ sessions, status: arboxService.getStatusSummary() });
});

apiRouter.get('/arbox/errors', (req: Request, res: Response) => {
  const limit = Number(req.query.limit) || 50;
  res.json({ errors: arboxService.listErrors(limit) });
});

apiRouter.get('/arbox/bookings', (req: Request, res: Response) => {
  const limit = Number(req.query.limit) || 50;
  res.json({ bookings: listArboxBookingRequests(limit) });
});

apiRouter.get('/arbox/capabilities', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  res.json({ capabilities: getArboxApiCapabilities() });
});

function mapSafeArboxError(
  errorKind: string | undefined,
  resourceLabel: string,
  notConfiguredMessage: string
): { status: number; errorKind: string; message: string } {
  const kind = errorKind ?? 'server_error';
  const safeErrorMap: Record<string, { status: number; message: string }> = {
    endpoint_not_configured: {
      status: 503,
      message: notConfiguredMessage,
    },
    pending_setup: {
      status: 503,
      message: 'החיבור ל־Arbox אינו מוגדר עדיין בשרת.',
    },
    auth_error: {
      status: 502,
      message: `שגיאת אימות מול Arbox בעת ${resourceLabel}.`,
    },
    rate_limit: {
      status: 429,
      message: 'חרגנו ממגבלת הבקשות של Arbox. נסה שוב בעוד מספר רגעים.',
    },
    not_found: {
      status: 404,
      message: `המשאב עבור ${resourceLabel} לא נמצא ב־Arbox.`,
    },
    timeout: {
      status: 504,
      message: `פג הזמן הקצוב לקבלת תשובה מ־Arbox בעת ${resourceLabel}.`,
    },
    network: {
      status: 502,
      message: 'שגיאת רשת בעת תקשורת מול Arbox.',
    },
    empty_body: {
      status: 502,
      message: `התקבלה תשובה ריקה מ־Arbox בעת ${resourceLabel}.`,
    },
    invalid_response: {
      status: 502,
      message: `התקבלה תשובה לא תקינה מ־Arbox בעת ${resourceLabel}.`,
    },
    validation: {
      status: 400,
      message: 'פרמטרים לא תקינים בקריאה ל־Arbox.',
    },
  };
  const mapped = safeErrorMap[kind] ?? {
    status: 502,
    message: `לא ניתן היה להשלים את ${resourceLabel} מול Arbox כרגע.`,
  };
  return { status: mapped.status, errorKind: kind, message: mapped.message };
}

apiRouter.get('/arbox/hold-reasons', async (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    const result = await arboxService.getHoldReasons();
    if (!result.ok) {
      const mapped = mapSafeArboxError(
        result.errorKind,
        'שליפת סיבות ההקפאה',
        'נתיב סיבות ההקפאה (ARBOX_HOLD_REASONS_PATH) לא הוגדר בשרת.'
      );
      res.status(mapped.status).json({
        ok: false,
        errorKind: mapped.errorKind,
        error: mapped.message,
      });
      return;
    }

    const reasons = (result.data ?? []).map((item) => ({
      id: item.id,
      name: item.label,
    }));
    res.json({
      ok: true,
      count: reasons.length,
      reasons,
    });
  } catch {
    res.status(500).json({
      ok: false,
      errorKind: 'server_error',
      error: 'אירעה שגיאת שרת בעת שליפת סיבות ההקפאה מ־Arbox.',
    });
  }
});

apiRouter.get('/arbox/holds', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);

  const rawMembershipUserId =
    typeof req.query.membership_user_id === 'string'
      ? req.query.membership_user_id.trim()
      : '';
  if (!/^[1-9]\d{0,19}$/.test(rawMembershipUserId)) {
    res.status(400).json({
      ok: false,
      errorKind: 'validation',
      error: 'יש לספק מזהה מנוי תקין (membership_user_id מספרי וחיובי).',
    });
    return;
  }

  try {
    const result = await arboxService.getMembershipHolds(rawMembershipUserId);
    if (!result.ok) {
      const mapped = mapSafeArboxError(
        result.errorKind,
        'שליפת ההקפאות',
        'נתיב שליפת ההקפאות (ARBOX_HOLDS_LIST_PATH) לא הוגדר בשרת.'
      );
      res.status(mapped.status).json({
        ok: false,
        errorKind: mapped.errorKind,
        error: mapped.message,
      });
      return;
    }

    const holds = (result.data ?? []).map((h) => ({
      membershipHoldId: h.membershipHoldId,
      membershipUserId: h.membershipUserId,
      holdStartDate: h.holdStartDate,
      holdEndDate: h.holdEndDate,
      holdReasonId: h.holdReasonId,
      status: h.status,
    }));
    res.json({
      ok: true,
      membershipUserId: rawMembershipUserId,
      count: holds.length,
      holds,
    });
  } catch {
    res.status(500).json({
      ok: false,
      errorKind: 'server_error',
      error: 'אירעה שגיאת שרת בעת שליפת ההקפאות מ־Arbox.',
    });
  }
});

apiRouter.get('/freeze/requests', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const rawAction = typeof req.query.actionType === 'string' ? req.query.actionType : undefined;
  const actionType: FreezeActionType | undefined =
    rawAction === 'freeze' || rawAction === 'unfreeze' ? rawAction : undefined;
  const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
  const status = (ALLOWED_FREEZE_STATUS_FILTERS.has(rawStatus) ? rawStatus : 'all') as
    | FreezeRequestStatus
    | 'open'
    | 'all';
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
  res.json({
    requests: listFreezeRequests({ actionType, status, limit }),
    capabilities: getArboxApiCapabilities(),
  });
});

apiRouter.get('/freeze/requests/:code', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const code = String(req.params.code || '').trim();
  const record = getFreezeRequestByCode(code);
  if (!record) {
    res.status(404).json({ error: 'הבקשה לא נמצאה.' });
    return;
  }
  res.json({
    request: record,
    auditLogs: listFreezeAuditLogs(record.requestCode),
  });
});

apiRouter.post('/freeze/requests/:code/decision', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const code = String(req.params.code || '').trim();
  const body = (req.body ?? {}) as {
    decision?: unknown;
    managerPhone?: unknown;
    managerName?: unknown;
    note?: unknown;
  };
  const decision = body.decision === 'approve' || body.decision === 'reject' ? body.decision : null;
  if (!decision) {
    res.status(400).json({ ok: false, error: 'יש לציין החלטה תקינה (approve או reject).' });
    return;
  }
  const rawManagerPhone = typeof body.managerPhone === 'string' ? body.managerPhone.trim() : '';
  if (!rawManagerPhone || !isAuthorizedManagerPhone(rawManagerPhone)) {
    res.status(403).json({ ok: false, error: 'מספר מנהל אינו מורשה לביצוע פעולה זו.' });
    return;
  }
  const managerPhoneE164 = formatInternationalPhoneE164(rawManagerPhone) ?? rawManagerPhone;
  const result = await executeManagerFreezeDecision({
    requestCode: code,
    decision,
    managerPhoneE164,
    managerName: typeof body.managerName === 'string' ? body.managerName.trim().slice(0, 80) : null,
    note: typeof body.note === 'string' ? body.note.trim().slice(0, 300) : null,
  });
  res.status(result.ok ? 200 : 409).json({
    ok: result.ok,
    request: result.request ?? null,
    managerReply: result.managerReply,
    customerNotificationPending: Boolean(result.customerNotification),
  });
});

apiRouter.get('/arbox/payments', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 200);
  res.json({ payments: getArboxPaymentSummary(limit) });
});

apiRouter.post('/arbox/payments/:id/retry-confirmation', async (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ ok: false, error: 'מזהה תשלום אינו תקין.' });
    return;
  }
  const result = await retryArboxPaymentConfirmation(id);
  res.status(result.ok ? 200 : 400).json({
    ok: result.ok,
    duplicate: result.duplicate,
    waSent: result.waSent,
    needsReview: result.needsReview,
    payment: result.payment,
    error: result.error ?? null,
    summary: getArboxPaymentSummary(40),
  });
});

// --- AI Insights, Smart Automations, Global Search, Summaries & Export ---

const utilityRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
  message: 'יותר מדי בקשות בדקה. המתן מעט ונסה שוב.',
});

apiRouter.get('/insights', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const days = Number(req.query.days) || 30;
  try {
    const report = getAiInsightsReport(days);
    res.json(report);
  } catch {
    res.status(500).json({ error: 'שגיאה בהפקת תובנות מבוססות נתונים.' });
  }
});

apiRouter.get('/automations', (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  res.json({
    rules: listAutomationRules(),
    logs: listAutomationLogs(60),
  });
});

apiRouter.get('/automations/logs', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const limit = Number(req.query.limit) || 60;
  res.json({ logs: listAutomationLogs(limit) });
});

apiRouter.patch('/automations/:key', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const key = String(req.params.key || '').trim();
  const updated = updateAutomationRule(key, {
    ...(typeof req.body?.enabled === 'boolean' ? { enabled: req.body.enabled } : {}),
    ...(typeof req.body?.thresholdValue === 'number' ? { thresholdValue: req.body.thresholdValue } : {}),
    ...(typeof req.body?.cooldownHours === 'number' ? { cooldownHours: req.body.cooldownHours } : {}),
  });
  if (!updated) {
    res.status(404).json({ error: 'חוק האוטומציה לא נמצא.' });
    return;
  }
  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `עודכנה אוטומציה: ${updated.title}`,
    details: `מצב: ${updated.enabled ? 'פעיל' : 'מושבת'} · סף: ${updated.thresholdValue} ${updated.thresholdUnit}`,
  });
  res.json({ rule: updated });
});

apiRouter.get('/automations/:key/preview', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const key = String(req.params.key || '').trim();
  const result = runAutomationRule(key, {
    enqueueAlerts: false,
    allowDisabled: true,
  });
  if (!result) {
    res.status(404).json({ error: 'חוק האוטומציה לא נמצא.' });
    return;
  }
  const severity: AutomationPreviewResult['severity'] =
    result.rule.ruleKey === 'recurring_system_faults' && result.matchedCount > 0
      ? 'critical'
      : result.matchedCount > 0 && result.rule.ruleKey !== 'returning_customer_alert' && result.rule.ruleKey !== 'daily_studio_summary'
        ? 'warning'
        : 'info';
  const payload: AutomationPreviewResult = {
    rule: result.rule,
    matchedCount: result.matchedCount,
    severity,
    summary: result.summary,
    wouldEnqueueAlert: result.matchedCount > 0 && result.rule.enabled,
    previewOnly: true,
    wouldPerformAction:
      result.matchedCount > 0
        ? result.rule.actionLabel
        : 'לא תישלח התראה — אין התאמות מעבר לסף.',
  };
  res.json(payload);
});

apiRouter.post('/automations/:key/run', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const key = String(req.params.key || '').trim();
  const dryRun = req.body?.dryRun === true;
  const result = runAutomationRule(key, {
    enqueueAlerts: !dryRun,
    allowDisabled: true,
  });
  if (!result) {
    res.status(404).json({ error: 'חוק האוטומציה לא נמצא.' });
    return;
  }
  res.json(result);
});

apiRouter.get('/intelligence/leads', utilityRateLimit, (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    res.json({ leads: listEnrichedLeads() });
  } catch {
    res.status(500).json({ error: 'שגיאה בטעינת ניתוח הלידים.' });
  }
});

apiRouter.get('/intelligence/follow-ups', utilityRateLimit, (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    const withinAllowedHours = isWithinIsraelFollowUpHours();
    res.json({
      suggestions: getSmartFollowUpQueue(),
      withinAllowedHours,
    });
  } catch {
    res.status(500).json({ error: 'שגיאה בטעינת תור הצעות המעקב.' });
  }
});

apiRouter.get('/intelligence/quality', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const limit = Number(req.query.limit) || 20;
  try {
    res.json(getQualitySummaryReport(limit));
  } catch {
    res.status(500).json({ error: 'שגיאה בהפקת דוח איכות השיחות.' });
  }
});

apiRouter.get(
  '/intelligence/conversations/:id/score',
  utilityRateLimit,
  (req: Request, res: Response) => {
    setNoStoreHeaders(res);
    const id = safeDecodeId(String(req.params.id || ''));
    if (!id) {
      res.status(400).json({ error: 'מזהה שיחה אינו תקין.' });
      return;
    }
    try {
      const score = scoreConversationQuality(id);
      if (!score) {
        res.status(404).json({ error: 'השיחה לא נמצאה.' });
        return;
      }
      res.json(score);
    } catch {
      res.status(500).json({ error: 'שגיאה בדירוג איכות השיחה.' });
    }
  }
);

const ALLOWED_TICKET_STATUSES = new Set<string>([
  'new',
  'in_progress',
  'waiting_customer',
  'waiting_manager',
  'resolved',
  'closed',
]);

const ALLOWED_TICKET_URGENCY = new Set<string>(['low', 'medium', 'high', 'critical']);

const ALLOWED_TICKET_CATEGORIES = new Set<string>([
  'complaint',
  'service_issue',
  'payment_issue',
  'system_issue',
  'registration_issue',
  'coach_or_class_feedback',
  'compensation_request',
  'cancellation_request',
  'freeze_request',
  'manager_request',
  'privacy_request',
  'general',
]);

apiRouter.get('/lifecycle', utilityRateLimit, (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    res.json(getLifecycleCenterSnapshot());
  } catch {
    res.status(500).json({ error: 'שגיאה בטעינת מרכז מחזור הלקוח.' });
  }
});

apiRouter.get('/lifecycle/profiles/:phone', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const phone = safeDecodeId(String(req.params.phone || ''));
  if (!phone || phone.length < 7) {
    res.status(400).json({ error: 'מספר טלפון אינו תקין.' });
    return;
  }
  try {
    const profile = buildSingleCustomerLifecycleProfile(phone);
    if (!profile) {
      res.status(404).json({ error: 'הפרופיל לא נמצא.' });
      return;
    }
    res.json({
      profile,
      onboardingDrafts: getOnboardingJourneyDrafts(profile.verifiedName.value),
    });
  } catch {
    res.status(500).json({ error: 'שגיאה בטעינת פרופיל 360.' });
  }
});

apiRouter.patch('/lifecycle/profiles/:phone/correct', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const phone = safeDecodeId(String(req.params.phone || ''));
  if (!phone || phone.length < 7) {
    res.status(400).json({ error: 'מספר טלפון אינו תקין.' });
    return;
  }
  const verifiedName =
    typeof req.body?.verifiedName === 'string' ? asBoundedString(req.body.verifiedName, 80) : undefined;
  const communicationPrefs = Array.isArray(req.body?.communicationPrefs)
    ? req.body.communicationPrefs
        .filter((x: unknown): x is string => typeof x === 'string')
        .map((x: string) => x.trim().slice(0, 60))
        .filter(Boolean)
        .slice(0, 10)
    : undefined;
  try {
    const result = applyCustomerDataCorrection({
      phone,
      verifiedName,
      communicationPrefs,
    });
    res.json(result);
  } catch {
    res.status(500).json({ error: 'שגיאה בעדכון פרטי הלקוח.' });
  }
});

apiRouter.delete('/lifecycle/profiles/:phone/cache', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const phone = safeDecodeId(String(req.params.phone || ''));
  if (!phone || phone.length < 7) {
    res.status(400).json({ error: 'מספר טלפון אינו תקין.' });
    return;
  }
  try {
    res.json(deleteCustomerLifecycleCache(phone));
  } catch {
    res.status(500).json({ error: 'שגיאה במחיקת מטמון הפרופיל.' });
  }
});

apiRouter.get('/lifecycle/tickets', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
  const status =
    rawStatus === 'all' || rawStatus === 'open' || ALLOWED_TICKET_STATUSES.has(rawStatus)
      ? (rawStatus as ServiceTicketStatus | 'all' | 'open')
      : 'all';
  const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : undefined;
  const limit = Number(req.query.limit) || 100;
  try {
    res.json({ tickets: listServiceTickets({ status, phone, limit, includeEvents: true }) });
  } catch {
    res.status(500).json({ error: 'שגיאה בטעינת פניות השירות.' });
  }
});

apiRouter.post('/lifecycle/tickets', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const customerPhone = asBoundedString(req.body?.customerPhone, 32);
  const subject = asBoundedString(req.body?.subject, 140);
  const rawCategory = asBoundedString(req.body?.category, 40) || 'general';
  if (!customerPhone || customerPhone.length < 7 || !subject) {
    res.status(400).json({ error: 'חובה להזין טלפון תקין ונושא פנייה.' });
    return;
  }
  const category = ALLOWED_TICKET_CATEGORIES.has(rawCategory)
    ? (rawCategory as ServiceTicketCategory)
    : 'general';
  const rawUrgency = asBoundedString(req.body?.urgency, 20);
  const urgency = ALLOWED_TICKET_URGENCY.has(rawUrgency)
    ? (rawUrgency as ServiceTicketUrgency)
    : undefined;
  try {
    const result = createServiceTicket({
      customerPhone,
      customerName: typeof req.body?.customerName === 'string' ? asBoundedString(req.body.customerName, 80) : null,
      conversationId: typeof req.body?.conversationId === 'string' ? asBoundedString(req.body.conversationId, 80) : null,
      category,
      subject,
      description: typeof req.body?.description === 'string' ? asBoundedString(req.body.description, 1500) : '',
      urgency,
      assignee: typeof req.body?.assignee === 'string' ? asBoundedString(req.body.assignee, 80) : '',
      dedupKey: typeof req.body?.dedupKey === 'string' ? asBoundedString(req.body.dedupKey, 120) : null,
      linkTask: req.body?.linkTask !== false,
      notifyManagers: Boolean(req.body?.notifyManagers),
      actor: 'admin',
    });
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch {
    res.status(500).json({ error: 'שגיאה ביצירת פניית השירות.' });
  }
});

apiRouter.patch('/lifecycle/tickets/:id', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'מזהה פנייה אינו תקין.' });
    return;
  }
  const patch: Parameters<typeof updateServiceTicket>[1] = { actor: 'admin' };
  if (typeof req.body?.status === 'string') {
    if (!ALLOWED_TICKET_STATUSES.has(req.body.status)) {
      res.status(400).json({ error: 'סטטוס פנייה אינו תקין.' });
      return;
    }
    patch.status = req.body.status as ServiceTicketStatus;
  }
  if (typeof req.body?.urgency === 'string') {
    if (!ALLOWED_TICKET_URGENCY.has(req.body.urgency)) {
      res.status(400).json({ error: 'רמת דחיפות אינה תקינה.' });
      return;
    }
    patch.urgency = req.body.urgency as ServiceTicketUrgency;
  }
  if (typeof req.body?.assignee === 'string') {
    patch.assignee = asBoundedString(req.body.assignee, 80);
  }
  if (typeof req.body?.note === 'string') {
    patch.note = asBoundedString(req.body.note, 500);
  }
  try {
    const updated = updateServiceTicket(id, patch);
    if (!updated) {
      res.status(404).json({ error: 'פניית השירות לא נמצאה.' });
      return;
    }
    res.json({ ticket: updated });
  } catch {
    res.status(500).json({ error: 'שגיאה בעדכון פניית השירות.' });
  }
});

apiRouter.get('/lifecycle/renewals', utilityRateLimit, (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    res.json({ renewals: listRenewalCandidates() });
  } catch {
    res.status(500).json({ error: 'שגיאה בטעינת תור החידושים.' });
  }
});

apiRouter.get('/lifecycle/analytics', utilityRateLimit, (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    res.json(getLifecycleAnalyticsReport());
  } catch {
    res.status(500).json({ error: 'שגיאה בטעינת אנליטיקת מחזור הלקוח.' });
  }
});

apiRouter.get('/lifecycle/templates', utilityRateLimit, (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  try {
    res.json({ templates: listLifecycleTemplates() });
  } catch {
    res.status(500).json({ error: 'שגיאה בטעינת תבניות התקשורת.' });
  }
});

apiRouter.patch('/lifecycle/templates/:key', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const key = safeDecodeId(String(req.params.key || ''));
  if (!key) {
    res.status(400).json({ error: 'מפתח תבנית אינו תקין.' });
    return;
  }
  const patch: Parameters<typeof updateLifecycleTemplate>[1] = {};
  if (typeof req.body?.enabled === 'boolean') patch.enabled = req.body.enabled;
  if (typeof req.body?.previewOnly === 'boolean') patch.previewOnly = req.body.previewOnly;
  if (typeof req.body?.cooldownDays === 'number') patch.cooldownDays = req.body.cooldownDays;
  if (typeof req.body?.defaultDraft === 'string') {
    patch.defaultDraft = asBoundedString(req.body.defaultDraft, 600);
  }
  try {
    const updated = updateLifecycleTemplate(key, patch);
    if (!updated) {
      res.status(404).json({ error: 'התבנית לא נמצאה.' });
      return;
    }
    res.json({ template: updated });
  } catch {
    res.status(500).json({ error: 'שגיאה בעדכון התבנית.' });
  }
});

apiRouter.post('/lifecycle/holidays', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const dateYmd = asBoundedString(req.body?.dateYmd, 16);
  const label = asBoundedString(req.body?.label, 80) || 'חג / סגירת סטודיו';
  const saved = addStudioHoliday(dateYmd, label);
  if (!saved) {
    res.status(400).json({ error: 'פורמט תאריך לא תקין (נדרש YYYY-MM-DD).' });
    return;
  }
  res.status(201).json(saved);
});

apiRouter.delete('/lifecycle/holidays/:date', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const dateYmd = safeDecodeId(String(req.params.date || ''));
  if (!dateYmd || !/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) {
    res.status(400).json({ error: 'פורמט תאריך לא תקין.' });
    return;
  }
  res.json({ deleted: removeStudioHoliday(dateYmd), dateYmd });
});

apiRouter.post('/lifecycle/class-preview', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const action = asBoundedString(req.body?.action, 20);
  const verifiedPhone = asBoundedString(req.body?.verifiedPhone, 32);
  if (!['register', 'cancel', 'waitlist'].includes(action) || verifiedPhone.length < 7) {
    res.status(400).json({ error: 'נתוני תצוגה מקדימה לא תקינים.' });
    return;
  }
  const sessionTitleOrId =
    typeof req.body?.sessionTitleOrId === 'string'
      ? asBoundedString(req.body.sessionTitleOrId, 80)
      : undefined;
  try {
    res.json(
      previewClassAction({
        action: action as 'register' | 'cancel' | 'waitlist',
        verifiedPhone,
        sessionTitleOrId,
      })
    );
  } catch {
    res.status(500).json({ error: 'שגיאה בבדיקת תצוגה מקדימה לשיעור.' });
  }
});

apiRouter.get('/lifecycle/send-time-check', utilityRateLimit, (_req: Request, res: Response) => {
  setNoStoreHeaders(res);
  res.json(isAllowedProactiveSendTime());
});

apiRouter.get('/conversations/:id/summary', (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const id = safeDecodeId(String(req.params.id || ''));
  if (!id) {
    res.status(400).json({ error: 'מזהה שיחה אינו תקין.' });
    return;
  }
  const conv = getConversationById(id);
  if (!conv) {
    res.status(404).json({ error: 'השיחה לא נמצאה.' });
    return;
  }
  res.json({ insight: getRealStructuredSummaryForConversation(id) });
});

apiRouter.post('/conversations/:id/summary', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const id = safeDecodeId(String(req.params.id || ''));
  if (!id) {
    res.status(400).json({ error: 'מזהה שיחה אינו תקין.' });
    return;
  }
  const insight = generateAndSaveRealConversationSummary(id);
  if (!insight) {
    res.status(404).json({ error: 'אין מספיק הודעות בשיחה זו להפקת סיכום.' });
    return;
  }
  res.status(201).json({ insight });
});

apiRouter.get('/search', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  const empty: GlobalSearchResult = {
    query: q,
    conversations: [],
    customers: [],
    leads: [],
    freezeRequests: [],
    tasks: [],
    activityLogs: [],
  };
  if (q.length < 2) {
    res.json(empty);
    return;
  }

  const like = `%${q}%`;
  const hasTable = (name: string) =>
    Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

  const conversations = db
    .prepare(
      `SELECT c.id, c.contact_name, c.phone, c.manual_takeover,
              (SELECT content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_message_text
       FROM conversations c
       WHERE c.contact_name LIKE ? OR c.phone LIKE ?
       ORDER BY c.last_message_at DESC
       LIMIT 8`
    )
    .all(like, like) as Array<{
    id: string;
    contact_name: string;
    phone: string;
    manual_takeover: number;
    last_message_text: string | null;
  }>;

  const customers = hasTable('customers')
    ? (db
        .prepare(
          `SELECT id, full_name, phone, status FROM customers
           WHERE full_name LIKE ? OR phone LIKE ? OR COALESCE(notes, '') LIKE ?
           ORDER BY updated_at DESC LIMIT 8`
        )
        .all(like, like, like) as Array<{
        id: number;
        full_name: string;
        phone: string;
        status: GlobalSearchResult['customers'][number]['status'];
      }>)
    : [];

  const leads = hasTable('leads')
    ? (db
        .prepare(
          `SELECT id, full_name, phone, status, pipeline_stage FROM leads
           WHERE full_name LIKE ? OR phone LIKE ? OR COALESCE(interest_note, '') LIKE ?
           ORDER BY updated_at DESC LIMIT 8`
        )
        .all(like, like, like) as Array<{
        id: number;
        full_name: string;
        phone: string;
        status: LeadStatus;
        pipeline_stage: string | null;
      }>)
    : [];

  const freezeRequests = hasTable('membership_freeze_requests')
    ? (db
        .prepare(
          `SELECT request_code, action_type, customer_name, customer_phone, status, start_date, end_date
           FROM membership_freeze_requests
           WHERE request_code LIKE ? OR COALESCE(customer_name, '') LIKE ? OR customer_phone LIKE ?
           ORDER BY updated_at DESC LIMIT 8`
        )
        .all(like, like, like) as Array<{
        request_code: string;
        action_type: 'freeze' | 'unfreeze';
        customer_name: string | null;
        customer_phone: string;
        status: string;
        start_date: string | null;
        end_date: string | null;
      }>)
    : [];

  const tasks = hasTable('tasks')
    ? (db
        .prepare(
          `SELECT id, title, status, priority, assignee, due_date FROM tasks
           WHERE title LIKE ? OR COALESCE(description, '') LIKE ? OR COALESCE(assignee, '') LIKE ?
           ORDER BY updated_at DESC LIMIT 8`
        )
        .all(like, like, like) as Array<{
        id: number;
        title: string;
        status: NonNullable<GlobalSearchResult['tasks']>[number]['status'];
        priority: NonNullable<GlobalSearchResult['tasks']>[number]['priority'];
        assignee: string;
        due_date: string | null;
      }>)
    : [];

  const activityLogs = hasTable('activity_logs')
    ? (db
        .prepare(
          `SELECT id, category, level, title, created_at FROM activity_logs
           WHERE title LIKE ? OR COALESCE(details, '') LIKE ?
           ORDER BY created_at DESC, id DESC LIMIT 8`
        )
        .all(like, like) as Array<{
        id: number;
        category: NonNullable<GlobalSearchResult['activityLogs']>[number]['category'];
        level: NonNullable<GlobalSearchResult['activityLogs']>[number]['level'];
        title: string;
        created_at: string;
      }>)
    : [];

  const result: GlobalSearchResult = {
    query: q,
    conversations: conversations.map((c) => ({
      id: c.id,
      contactName: c.contact_name || c.phone,
      phone: formatInternationalPhoneE164(c.phone) ?? c.phone,
      lastMessageText: c.last_message_text,
      manualTakeover: c.manual_takeover === 1,
    })),
    customers: customers.map((c) => ({
      id: c.id,
      fullName: c.full_name,
      phone: c.phone,
      status: c.status,
    })),
    leads: leads.map((l) => ({
      id: l.id,
      fullName: l.full_name,
      phone: l.phone,
      status: l.status,
      pipelineStage: (l.pipeline_stage as LeadPipelineStage) || (l.status as LeadPipelineStage) || 'new',
    })),
    freezeRequests: freezeRequests.map((f) => ({
      requestCode: f.request_code,
      actionType: f.action_type,
      customerName: f.customer_name,
      customerPhone: f.customer_phone,
      status: f.status,
      startDate: f.start_date,
      endDate: f.end_date,
    })),
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      assignee: t.assignee,
      dueDate: t.due_date,
    })),
    activityLogs: activityLogs.map((a) => ({
      id: a.id,
      category: a.category,
      level: a.level,
      title: a.title,
      createdAt: a.created_at,
    })),
  };

  res.json(result);
});

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function maskPhoneTail(phone: unknown): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `***-${digits.slice(-4)}`;
}

function tableExistsForExport(name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
}

apiRouter.get('/export/:type', utilityRateLimit, (req: Request, res: Response) => {
  setNoStoreHeaders(res);
  const rawType = String(req.params.type || '').trim();
  const exportType = rawType === 'activity' ? 'logs' : rawType;
  const format = req.query.format === 'json' ? 'json' : 'csv';

  const fromDateParam =
    typeof req.query.fromDate === 'string' && req.query.fromDate.trim()
      ? req.query.fromDate.trim()
      : undefined;
  const toDateParam =
    typeof req.query.toDate === 'string' && req.query.toDate.trim()
      ? req.query.toDate.trim()
      : undefined;

  if (fromDateParam !== undefined && !isValidIsoDate(fromDateParam)) {
    res.status(400).json({ error: 'תאריך ההתחלה אינו תקין (נדרש פורמט YYYY-MM-DD).' });
    return;
  }
  if (toDateParam !== undefined && !isValidIsoDate(toDateParam)) {
    res.status(400).json({ error: 'תאריך הסיום אינו תקין (נדרש פורמט YYYY-MM-DD).' });
    return;
  }
  if (fromDateParam && toDateParam && fromDateParam > toDateParam) {
    res.status(400).json({ error: 'תאריך ההתחלה חייב להיות מוקדם או שווה לתאריך הסיום.' });
    return;
  }

  const inExportRange = (iso: unknown): boolean => {
    if (!fromDateParam && !toDateParam) return true;
    const dk = toIsraelDateKey(String(iso ?? ''));
    if (!dk) return false;
    if (fromDateParam && dk < fromDateParam) return false;
    if (toDateParam && dk > toDateParam) return false;
    return true;
  };

  let rows: Array<Record<string, unknown>> = [];
  let fileBase = rawType;

  if (exportType === 'leads') {
    const rawRows = tableExistsForExport('leads')
      ? (db
          .prepare(
            `SELECT id, full_name, phone, source, status, COALESCE(pipeline_stage, status) AS pipeline_stage, assigned_to, follow_up_at, interest_note, created_at, updated_at
             FROM leads ORDER BY updated_at DESC LIMIT 2000`
          )
          .all() as Array<Record<string, unknown>>)
      : [];
    rows = rawRows.filter((r) => inExportRange(r.created_at));
    fileBase = 'no-limits-leads';
  } else if (exportType === 'conversions') {
    const rawRows = tableExistsForExport('leads')
      ? (db
          .prepare(
            `SELECT id, full_name, phone, source, status, COALESCE(pipeline_stage, status) AS pipeline_stage, converted_customer_id, created_at, updated_at
             FROM leads WHERE status = 'converted' ORDER BY updated_at DESC LIMIT 2000`
          )
          .all() as Array<Record<string, unknown>>)
      : [];
    rows = rawRows.filter((r) => inExportRange(r.created_at));
    fileBase = 'no-limits-conversions';
  } else if (exportType === 'customers') {
    const rawRows = tableExistsForExport('customers')
      ? (db
          .prepare(
            `SELECT id, full_name, phone, email, status, notes, tags_json, created_at, updated_at
             FROM customers ORDER BY updated_at DESC LIMIT 2000`
          )
          .all() as Array<Record<string, unknown>>)
      : [];
    rows = rawRows.filter((r) => inExportRange(r.created_at));
    fileBase = 'no-limits-customers';
  } else if (exportType === 'tasks') {
    const rawRows = tableExistsForExport('tasks')
      ? (db
          .prepare(
            `SELECT id, title, description, assignee, due_date, priority, status, related_conversation_id, created_at, updated_at
             FROM tasks ORDER BY created_at DESC LIMIT 2000`
          )
          .all() as Array<Record<string, unknown>>)
      : [];
    rows = rawRows.filter((r) => inExportRange(r.created_at));
    fileBase = 'no-limits-tasks';
  } else if (exportType === 'conversations') {
    // Privacy-preserving summary export (masked phone tail, NO raw message transcript dumps)
    const rawRows = db
      .prepare(
        `SELECT c.id,
                c.phone,
                c.manual_takeover,
                c.created_at,
                c.last_message_at,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.direction = 'inbound') AS inbound_count,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.direction = 'outbound') AS outbound_count,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_type = 'bot') AS bot_replies,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_type = 'trainer') AS manual_replies
         FROM conversations c
         ORDER BY c.last_message_at DESC
         LIMIT 2000`
      )
      .all() as Array<Record<string, unknown>>;
    rows = rawRows
      .filter((r) => inExportRange(r.last_message_at || r.created_at))
      .map((r) => ({
        conversation_id: r.id,
        phone_masked: maskPhoneTail(r.phone),
        manual_takeover: Number(r.manual_takeover) === 1 ? 'כן' : 'לא',
        inbound_count: r.inbound_count,
        outbound_count: r.outbound_count,
        bot_replies: r.bot_replies,
        manual_replies: r.manual_replies,
        created_at: r.created_at,
        last_message_at: r.last_message_at,
      }));
    fileBase = 'no-limits-conversations-summary';
  } else if (exportType === 'automations') {
    const ruleRows = tableExistsForExport('automation_rules')
      ? (db
          .prepare(
            `SELECT rule_key, title, enabled, threshold_value, threshold_unit, last_run_at, last_triggered_count, total_triggered_count, updated_at
             FROM automation_rules ORDER BY rule_key ASC`
          )
          .all() as Array<Record<string, unknown>>)
      : [];
    const logRows = tableExistsForExport('automation_logs')
      ? (db
          .prepare(
            `SELECT rule_key, severity, summary, matched_count, alert_enqueued, created_at
             FROM automation_logs ORDER BY created_at DESC LIMIT 1000`
          )
          .all() as Array<Record<string, unknown>>)
      : [];
    const filteredLogs = logRows.filter((l) => inExportRange(l.created_at));
    rows = [
      ...ruleRows.map((r) => ({
        record_type: 'rule',
        rule_key: r.rule_key,
        title_or_summary: r.title,
        status_or_severity: Number(r.enabled) === 1 ? 'enabled' : 'disabled',
        count: r.total_triggered_count,
        alert_enqueued: '',
        timestamp: r.last_run_at || r.updated_at,
      })),
      ...filteredLogs.map((l) => ({
        record_type: 'log',
        rule_key: l.rule_key,
        title_or_summary: l.summary,
        status_or_severity: l.severity,
        count: l.matched_count,
        alert_enqueued: Number(l.alert_enqueued) === 1 ? 'כן' : 'לא',
        timestamp: l.created_at,
      })),
    ];
    fileBase = 'no-limits-automations';
  } else if (exportType === 'freeze_requests') {
    const rawRows = tableExistsForExport('membership_freeze_requests')
      ? (db
          .prepare(
            `SELECT request_code, action_type, customer_name, customer_phone, status, start_date, end_date, duration_days, hold_reason_id, approved_by_name, executed_at, created_at
             FROM membership_freeze_requests ORDER BY created_at DESC LIMIT 1000`
          )
          .all() as Array<Record<string, unknown>>)
      : [];
    rows = rawRows.filter((r) => inExportRange(r.created_at));
    fileBase = 'no-limits-freeze-requests';
  } else if (exportType === 'logs') {
    const rawRows = db
      .prepare(
        `SELECT id, category, level, title, details, created_at
         FROM activity_logs ORDER BY created_at DESC LIMIT 1000`
      )
      .all() as Array<Record<string, unknown>>;
    rows = rawRows.filter((r) => inExportRange(r.created_at));
    fileBase = rawType === 'activity' ? 'no-limits-activity-report' : 'no-limits-activity-logs';
  } else {
    res.status(400).json({ error: 'סוג ייצוא אינו נתמך.' });
    return;
  }

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `בוצע ייצוא נתונים מורשה (${rawType})`,
    details: `פורמט: ${format.toUpperCase()} · שורות: ${rows.length}${fromDateParam || toDateParam ? ` · טווח: ${fromDateParam ?? 'התחלה'}–${toDateParam ?? 'היום'}` : ''}`,
  });

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.json"`);
    res.send(
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          reportType: rawType,
          range: { fromDate: fromDateParam ?? null, toDate: toDateParam ?? null },
          count: rows.length,
          rows,
        },
        null,
        2
      )
    );
    return;
  }

  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(',')),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.csv"`);
  res.send(`\uFEFF${csvLines.join('\n')}`);
});

apiRouter.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const safeWrite = (chunk: string) => {
    try {
      if (!res.writableEnded && !res.destroyed) {
        res.write(chunk);
      }
    } catch {
      // Ignore write errors on closing sockets
    }
  };

  safeWrite(
    `data: ${JSON.stringify({ type: 'whatsapp_state', payload: whatsappManager.getState() })}\n\n`
  );
  safeWrite(
    `data: ${JSON.stringify({ type: 'settings_updated', payload: getBotSettings() })}\n\n`
  );
  safeWrite(
    `data: ${JSON.stringify({ type: 'manager_alerts_updated', payload: listManagerAlertQueue({ limit: 100 }) })}\n\n`
  );
  safeWrite(
    `data: ${JSON.stringify({ type: 'arbox_status_updated', payload: arboxService.getStatusSummary() })}\n\n`
  );
  safeWrite(
    `data: ${JSON.stringify({ type: 'arbox_payments_updated', payload: getArboxPaymentSummary(40) })}\n\n`
  );

  const unsubscribe = eventBus.subscribe((event) => {
    safeWrite(`data: ${JSON.stringify(event)}\n\n`);
  });

  const heartbeat = setInterval(() => {
    safeWrite(': keepalive\n\n');
  }, 20000);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    unsubscribe();
    try {
      if (!res.writableEnded) res.end();
    } catch {
      // Ignore
    }
  };

  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('close', cleanup);
});

// Return JSON 404 for unknown API endpoints instead of falling through to SPA index.html
apiRouter.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'נתיב API לא נמצא.' });
});
