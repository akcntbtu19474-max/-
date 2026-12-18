import { Router, type Request, type Response } from 'express';
import { isGeminiConfigured } from './config.ts';
import {
  getBotSettings,
  getConversationById,
  getDashboardMetrics,
  getMessagesForConversation,
  listActivityLogs,
  listConversations,
  logActivity,
  setConversationManualTakeover,
  updateBotSettings,
} from './db.ts';
import { eventBus } from './eventBus.ts';
import { whatsappManager } from './whatsappService.ts';
import type { ActivityCategory, DashboardSummary } from '../shared/types.ts';

export const apiRouter = Router();

function asBoundedString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, maxLength);
}

apiRouter.get('/dashboard', (_req: Request, res: Response) => {
  const settings = getBotSettings();
  const metrics = getDashboardMetrics();
  const recentLogs = listActivityLogs({ limit: 8 });
  const recentConversations = listConversations().slice(0, 6);

  const summary: DashboardSummary = {
    botActive: settings.isActive,
    botName: settings.botName,
    whatsapp: whatsappManager.getState(),
    geminiConfigured: isGeminiConfigured(),
    metrics,
    recentLogs,
    recentConversations,
  };

  res.json(summary);
});

apiRouter.get('/whatsapp/status', (_req: Request, res: Response) => {
  res.json(whatsappManager.getState());
});

apiRouter.post('/whatsapp/connect', async (_req: Request, res: Response) => {
  try {
    const state = await whatsappManager.connect();
    res.json(state);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'שגיאה בהפעלת חיבור WhatsApp';
    res.status(500).json({ error: message });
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

apiRouter.get('/conversations', (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const conversations = listConversations(search);
  res.json({ conversations });
});

apiRouter.get('/conversations/:id/messages', (req: Request, res: Response) => {
  const id = decodeURIComponent(String(req.params.id || ''));
  const conversation = getConversationById(id);
  if (!conversation) {
    res.status(404).json({ error: 'השיחה המבוקשת לא נמצאה.' });
    return;
  }
  const messages = getMessagesForConversation(id, 200);
  res.json({ conversation, messages });
});

apiRouter.patch('/conversations/:id/takeover', (req: Request, res: Response) => {
  const id = decodeURIComponent(String(req.params.id || ''));
  const manualTakeover = Boolean(req.body?.manualTakeover);

  const updated = setConversationManualTakeover(id, manualTakeover);
  if (!updated) {
    res.status(404).json({ error: 'השיחה המבוקשת לא נמצאה.' });
    return;
  }

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: manualTakeover
      ? `הופעלה השתלטות ידנית בשיחה עם ${updated.contactName}`
      : `השיחה עם ${updated.contactName} הוחזרה למענה אוטומטי`,
    details: `טלפון: ${updated.phone}`,
    conversationId: id,
  });

  res.json({ conversation: updated });
});

apiRouter.post('/conversations/:id/messages', async (req: Request, res: Response) => {
  const id = decodeURIComponent(String(req.params.id || ''));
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

  const updated = updateBotSettings({
    isActive: nextActive,
    botName: asBoundedString(body.botName, 120),
    personality: asBoundedString(body.personality, 1500),
    systemInstructions: asBoundedString(body.systemInstructions, 4000),
    businessInfo: asBoundedString(body.businessInfo, 4000),
    pricingInfo: asBoundedString(body.pricingInfo, 3000),
    workingHours: asBoundedString(body.workingHours, 1500),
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
    details: updated.botName ? `שם הבוט: ${updated.botName}` : null,
  });

  res.json({
    settings: updated,
    geminiConfigured: isGeminiConfigured(),
  });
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

apiRouter.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify({ type: 'whatsapp_state', payload: whatsappManager.getState() })}\n\n`);

  const unsubscribe = eventBus.subscribe((event) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  });

  const heartbeat = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    res.end();
  });
});
