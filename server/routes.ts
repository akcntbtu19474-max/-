import { Router, type Request, type Response } from 'express';
import {
  claimInitialAdminPasscode,
  createRateLimiter,
  isAdminSetupRequired,
  issueAdminToken,
  requireAdminAuth,
  verifyAdminPasscode,
  verifyAdminToken,
} from './auth.ts';
import { arboxService, getArboxApiCapabilities } from './arboxService.ts';
import { isAuthorizedManagerPhone } from './adminCommands.ts';
import {
  executeManagerFreezeDecision,
  getFreezeRequestByCode,
  listFreezeAuditLogs,
  listFreezeRequests,
  type FreezeActionType,
  type FreezeRequestStatus,
} from './freezeService.ts';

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
import {
  isGeminiConfigured,
  isWhatsAppAutoStartEnabled,
  isWhatsAppManualConnectAllowed,
} from './config.ts';
import { isExternalWebhookConfigured } from './externalAlert.ts';
import {
  addBlockedNumber,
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
import { eventBus } from './eventBus.ts';
import { formatInternationalPhoneE164, parsePhoneListE164 } from './phone.ts';
import { whatsappManager } from './whatsappService.ts';
import type {
  ActivityCategory,
  DashboardSummary,
  ManagerAlertQueueStatus,
  ManagerAlertType,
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
  if (isAdminSetupRequired()) {
    res.status(409).json({ error: 'יש להגדיר סיסמת מנהל ראשונית תחילה.' });
    return;
  }

  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  if (!passcode || !verifyAdminPasscode(passcode)) {
    res.status(401).json({ error: 'סיסמת מנהל שגויה.' });
    return;
  }

  const token = issueAdminToken();
  res.json({ token });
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
    checkedAt: new Date().toISOString(),
    server: {
      active: true,
      uptimeSeconds: wa.uptimeSeconds,
    },
    whatsapp: {
      status: wa.status,
      connected: waConnected,
      socketOpen: wa.isSocketOpen,
      autoStartEnabled: isWhatsAppAutoStartEnabled(),
      manualConnectAllowed: isWhatsAppManualConnectAllowed(),
      hasSavedSession: wa.hasSavedSession,
    },
    externalAlertsConfigured: isExternalWebhookConfigured(),
  });
});

apiRouter.get('/health/whatsapp', (_req: Request, res: Response) => {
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

  const summary: DashboardSummary = {
    botActive: settings.isActive,
    botName: settings.botName,
    whatsapp: whatsappManager.getState(),
    geminiConfigured: isGeminiConfigured(),
    health: whatsappManager.getHealthSnapshot(),
    metrics,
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
    botName: asBoundedString(body.botName, 120),
    personality: asBoundedString(body.personality, 1500),
    systemInstructions: asBoundedString(body.systemInstructions, 4000),
    businessInfo: asBoundedString(body.businessInfo, 8000),
    pricingInfo: asBoundedString(body.pricingInfo, 4000),
    workingHours: asBoundedString(body.workingHours, 4000),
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
  res.setHeader('Cache-Control', 'no-store');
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
  res.setHeader('Cache-Control', 'no-store');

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
});
