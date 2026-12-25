import { Router, type Request, type Response } from 'express';
import { createRateLimiter } from './auth.ts';
import { arboxService } from './arboxService.ts';
import {
  createDatabaseBackup,
  deleteDatabaseBackup,
  listBackups,
  resolveSafeBackupPath,
  restoreDatabaseFromBackup,
} from './backupService.ts';
import { isGeminiConfigured } from './config.ts';
import { getBotSettings, listArboxSessions, logActivity } from './db.ts';
import {
  addTaskNote,
  convertLeadToCustomer,
  createCustomer,
  createLead,
  createTask,
  createTemplate,
  createTrialSession,
  deleteCustomer,
  deleteLead,
  deleteTask,
  deleteTemplate,
  deleteTrialSession,
  duplicateTemplate,
  AnalyticsRangeError,
  getAnalyticsSummary,
  getCustomer360Timeline,
  getDatabaseHealthDiagnostics,
  getTemplateById,
  importCustomersFromConversations,
  listCustomers,
  listLeads,
  listTasks,
  listTemplateSendLogs,
  listTemplates,
  listTrialSessions,
  renderTemplateContent,
  updateCustomer,
  updateLead,
  updateTask,
  updateTemplate,
  updateTrialSession,
} from './studioDb.ts';
import {
  NEW_CUSTOMER_ONBOARDING_BLOCK,
  PRICING_BLOCK,
  STUDIO_LOCATION,
  STUDIO_NAME,
  WEEKLY_SCHEDULE,
} from './studioKnowledge.ts';
import { whatsappManager } from './whatsappService.ts';
import type {
  BotKnowledgeSummary,
  CustomerStatus,
  LeadPipelineStage,
  LeadStatus,
  MonitoringServerMetrics,
  TaskPriority,
  TaskStatus,
  TemplateCategory,
  TrialPaymentStatus,
  TrialStatus,
} from '../shared/types.ts';
import { db } from './db.ts';

export const studioRouter = Router();

const VALID_CUSTOMER_STATUSES = new Set<CustomerStatus>(['active', 'inactive', 'trial', 'vip', 'paused']);
const VALID_LEAD_STATUSES = new Set<LeadStatus>(['new', 'contacted', 'trial_offered', 'trial_booked', 'converted', 'lost']);
const VALID_PIPELINE_STAGES = new Set<LeadPipelineStage>([
  'new',
  'in_conversation',
  'interested',
  'awaiting_reply',
  'trial',
  'awaiting_decision',
  'joined',
  'not_interested',
]);
const VALID_TRIAL_STATUSES = new Set<TrialStatus>(['requested', 'scheduled', 'completed', 'no_show', 'cancelled']);
const VALID_TRIAL_PAYMENTS = new Set<TrialPaymentStatus>(['unpaid', 'paid', 'waived', 'refunded']);
const VALID_TASK_PRIORITIES = new Set<TaskPriority>(['low', 'medium', 'high', 'urgent']);
const VALID_TASK_STATUSES = new Set<TaskStatus>(['open', 'in_progress', 'completed']);
const VALID_TEMPLATE_CATEGORIES = new Set<TemplateCategory>([
  'initial_inquiry',
  'trial_workout',
  'pricing',
  'schedule',
  'location',
  'class_reminder',
  'lead_followup',
  'post_trial_thanks',
  'welcome_member',
  'class_change',
]);

const templateSendRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  message: 'חרגת ממגבלת שליחת תבניות (עד 20 לדקה). המתן מעט ונסה שוב.',
});

const backupRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  message: 'חרגת ממגבלת פעולות הגיבוי (עד 10 לדקה). המתן מעט ונסה שוב.',
});

function parseIdParam(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function asErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

// --- Customers (CRM) ---

studioRouter.get('/customers', (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
  const status =
    rawStatus !== 'all' && VALID_CUSTOMER_STATUSES.has(rawStatus as CustomerStatus)
      ? (rawStatus as CustomerStatus)
      : 'all';
  res.json({ customers: listCustomers({ search, status }) });
});

studioRouter.post('/customers', (req: Request, res: Response) => {
  try {
    const rawStatus = String(req.body?.status || 'active') as CustomerStatus;
    const customer = createCustomer({
      fullName: String(req.body?.fullName || ''),
      phone: String(req.body?.phone || ''),
      email: typeof req.body?.email === 'string' ? req.body.email : null,
      status: VALID_CUSTOMER_STATUSES.has(rawStatus) ? rawStatus : 'active',
      notes: typeof req.body?.notes === 'string' ? req.body.notes : '',
      tags: Array.isArray(req.body?.tags) ? req.body.tags.filter((x: unknown): x is string => typeof x === 'string') : [],
      conversationId: typeof req.body?.conversationId === 'string' ? req.body.conversationId : null,
    });
    res.status(201).json({ customer });
  } catch (err: unknown) {
    const msg = asErrorMessage(err, 'שגיאה ביצירת לקוח.');
    res.status(msg.includes('UNIQUE') ? 409 : 400).json({
      error: msg.includes('UNIQUE') ? 'לקוח עם מספר טלפון זה כבר קיים במערכת.' : msg,
    });
  }
});

studioRouter.post('/customers/import-from-conversations', (_req: Request, res: Response) => {
  try {
    const result = importCustomersFromConversations();
    logActivity({
      category: 'bot_action',
      level: 'info',
      title: 'בוצע ייבוא אנשי קשר משיחות WhatsApp למאגר הלקוחות',
      details: `יובאו: ${result.imported} · דולגו (כבר קיימים): ${result.skipped}`,
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(500).json({ error: asErrorMessage(err, 'שגיאה בייבוא אנשי קשר.') });
  }
});

studioRouter.patch('/customers/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה לקוח לא תקין.' });
    return;
  }
  try {
    const rawStatus = req.body?.status;
    const customer = updateCustomer(id, {
      ...(req.body?.fullName !== undefined ? { fullName: String(req.body.fullName) } : {}),
      ...(req.body?.phone !== undefined ? { phone: String(req.body.phone) } : {}),
      ...(req.body?.email !== undefined ? { email: req.body.email ? String(req.body.email) : null } : {}),
      ...(typeof rawStatus === 'string' && VALID_CUSTOMER_STATUSES.has(rawStatus as CustomerStatus)
        ? { status: rawStatus as CustomerStatus }
        : {}),
      ...(req.body?.notes !== undefined ? { notes: String(req.body.notes) } : {}),
      ...(Array.isArray(req.body?.tags)
        ? { tags: req.body.tags.filter((x: unknown): x is string => typeof x === 'string') }
        : {}),
    });
    if (!customer) {
      res.status(404).json({ error: 'הלקוח לא נמצא.' });
      return;
    }
    res.json({ customer });
  } catch (err: unknown) {
    const msg = asErrorMessage(err, 'שגיאה בעדכון לקוח.');
    res.status(msg.includes('UNIQUE') ? 409 : 400).json({
      error: msg.includes('UNIQUE') ? 'מספר הטלפון כבר משויך ללקוח אחר.' : msg,
    });
  }
});

studioRouter.get('/customers/:id/timeline', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה לקוח לא תקין.' });
    return;
  }
  const summary = getCustomer360Timeline(id);
  if (!summary) {
    res.status(404).json({ error: 'הלקוח לא נמצא.' });
    return;
  }
  res.json(summary);
});

studioRouter.delete('/customers/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה לקוח לא תקין.' });
    return;
  }
  const deleted = deleteCustomer(id);
  if (!deleted) {
    res.status(404).json({ error: 'הלקוח לא נמצא.' });
    return;
  }
  res.json({ ok: true });
});

// --- Leads & Sales Pipeline ---

studioRouter.get('/leads', (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
  const status =
    rawStatus !== 'all' && VALID_LEAD_STATUSES.has(rawStatus as LeadStatus)
      ? (rawStatus as LeadStatus)
      : 'all';
  res.json({ leads: listLeads({ search, status }) });
});

studioRouter.post('/leads', (req: Request, res: Response) => {
  try {
    const rawStatus = String(req.body?.status || 'new') as LeadStatus;
    const rawStage = typeof req.body?.pipelineStage === 'string' ? req.body.pipelineStage.trim() : '';
    const lead = createLead({
      fullName: String(req.body?.fullName || ''),
      phone: String(req.body?.phone || ''),
      source: typeof req.body?.source === 'string' ? req.body.source : 'WhatsApp',
      status: VALID_LEAD_STATUSES.has(rawStatus) ? rawStatus : 'new',
      ...(VALID_PIPELINE_STAGES.has(rawStage as LeadPipelineStage)
        ? { pipelineStage: rawStage as LeadPipelineStage }
        : {}),
      interestNote: typeof req.body?.interestNote === 'string' ? req.body.interestNote : '',
      assignedTo: typeof req.body?.assignedTo === 'string' ? req.body.assignedTo : '',
      followUpAt: typeof req.body?.followUpAt === 'string' ? req.body.followUpAt : null,
      conversationId: typeof req.body?.conversationId === 'string' ? req.body.conversationId : null,
    });
    res.status(201).json({ lead });
  } catch (err: unknown) {
    const msg = asErrorMessage(err, 'שגיאה ביצירת ליד.');
    res.status(msg.includes('כבר קיים') ? 409 : 400).json({ error: msg });
  }
});

studioRouter.patch('/leads/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה ליד לא תקין.' });
    return;
  }
  try {
    const rawStatus = req.body?.status;
    const rawStage = typeof req.body?.pipelineStage === 'string' ? req.body.pipelineStage.trim() : '';
    const lead = updateLead(id, {
      ...(req.body?.fullName !== undefined ? { fullName: String(req.body.fullName) } : {}),
      ...(req.body?.phone !== undefined ? { phone: String(req.body.phone) } : {}),
      ...(req.body?.source !== undefined ? { source: String(req.body.source) } : {}),
      ...(typeof rawStatus === 'string' && VALID_LEAD_STATUSES.has(rawStatus as LeadStatus)
        ? { status: rawStatus as LeadStatus }
        : {}),
      ...(VALID_PIPELINE_STAGES.has(rawStage as LeadPipelineStage)
        ? { pipelineStage: rawStage as LeadPipelineStage }
        : {}),
      ...(req.body?.interestNote !== undefined ? { interestNote: String(req.body.interestNote) } : {}),
      ...(req.body?.assignedTo !== undefined ? { assignedTo: String(req.body.assignedTo) } : {}),
      ...(req.body?.followUpAt !== undefined
        ? { followUpAt: req.body.followUpAt ? String(req.body.followUpAt) : null }
        : {}),
    });
    if (!lead) {
      res.status(404).json({ error: 'הליד לא נמצא.' });
      return;
    }
    res.json({ lead });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה בעדכון ליד.') });
  }
});

studioRouter.post('/leads/:id/convert', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה ליד לא תקין.' });
    return;
  }
  try {
    const result = convertLeadToCustomer(id);
    logActivity({
      category: 'bot_action',
      level: 'info',
      title: `ליד הומר ללקוח פעיל: ${result.customer.fullName}`,
      details: `טלפון: ${result.customer.phone}`,
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה בהמרת הליד ללקוח.') });
  }
});

studioRouter.delete('/leads/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה ליד לא תקין.' });
    return;
  }
  const deleted = deleteLead(id);
  if (!deleted) {
    res.status(404).json({ error: 'הליד לא נמצא.' });
    return;
  }
  res.json({ ok: true });
});

// --- Trial Sessions ---

studioRouter.get('/trials', (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
  const status =
    rawStatus !== 'all' && VALID_TRIAL_STATUSES.has(rawStatus as TrialStatus)
      ? (rawStatus as TrialStatus)
      : 'all';
  res.json({ trials: listTrialSessions({ search, status }) });
});

studioRouter.post('/trials', (req: Request, res: Response) => {
  try {
    const rawStatus = String(req.body?.status || 'scheduled') as TrialStatus;
    const rawPay = String(req.body?.paymentStatus || 'unpaid') as TrialPaymentStatus;
    const trial = createTrialSession({
      leadId: typeof req.body?.leadId === 'number' ? req.body.leadId : null,
      customerId: typeof req.body?.customerId === 'number' ? req.body.customerId : null,
      fullName: String(req.body?.fullName || ''),
      phone: String(req.body?.phone || ''),
      className: String(req.body?.className || 'אימון פונקציונלי'),
      sessionDate: String(req.body?.sessionDate || ''),
      sessionTime: String(req.body?.sessionTime || ''),
      priceNis: typeof req.body?.priceNis === 'number' ? req.body.priceNis : 50,
      status: VALID_TRIAL_STATUSES.has(rawStatus) ? rawStatus : 'scheduled',
      paymentStatus: VALID_TRIAL_PAYMENTS.has(rawPay) ? rawPay : 'unpaid',
      notes: typeof req.body?.notes === 'string' ? req.body.notes : '',
    });
    res.status(201).json({ trial });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה ברישום אימון ניסיון.') });
  }
});

studioRouter.patch('/trials/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה אימון ניסיון לא תקין.' });
    return;
  }
  try {
    const rawStatus = req.body?.status;
    const rawPay = req.body?.paymentStatus;
    const trial = updateTrialSession(id, {
      ...(req.body?.fullName !== undefined ? { fullName: String(req.body.fullName) } : {}),
      ...(req.body?.phone !== undefined ? { phone: String(req.body.phone) } : {}),
      ...(req.body?.className !== undefined ? { className: String(req.body.className) } : {}),
      ...(req.body?.sessionDate !== undefined ? { sessionDate: String(req.body.sessionDate) } : {}),
      ...(req.body?.sessionTime !== undefined ? { sessionTime: String(req.body.sessionTime) } : {}),
      ...(typeof req.body?.priceNis === 'number' ? { priceNis: req.body.priceNis } : {}),
      ...(typeof rawStatus === 'string' && VALID_TRIAL_STATUSES.has(rawStatus as TrialStatus)
        ? { status: rawStatus as TrialStatus }
        : {}),
      ...(typeof rawPay === 'string' && VALID_TRIAL_PAYMENTS.has(rawPay as TrialPaymentStatus)
        ? { paymentStatus: rawPay as TrialPaymentStatus }
        : {}),
      ...(req.body?.notes !== undefined ? { notes: String(req.body.notes) } : {}),
    });
    if (!trial) {
      res.status(404).json({ error: 'אימון הניסיון לא נמצא.' });
      return;
    }
    res.json({ trial });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה בעדכון אימון ניסיון.') });
  }
});

studioRouter.delete('/trials/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה אימון ניסיון לא תקין.' });
    return;
  }
  const deleted = deleteTrialSession(id);
  if (!deleted) {
    res.status(404).json({ error: 'אימון הניסיון לא נמצא.' });
    return;
  }
  res.json({ ok: true });
});

// --- Unified Studio Schedule (Static canonical vs Arbox live clearly separated) ---

studioRouter.get('/schedule', (_req: Request, res: Response) => {
  const arboxStatus = arboxService.getStatusSummary();
  const arboxSessions = listArboxSessions({ limit: 100 });
  res.json({
    studioName: STUDIO_NAME,
    staticWeeklySchedule: WEEKLY_SCHEDULE,
    arboxStatus,
    arboxSessions,
  });
});

// --- Tasks & Team Management ---

studioRouter.get('/tasks', (req: Request, res: Response) => {
  const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
  const status =
    rawStatus !== 'all' && VALID_TASK_STATUSES.has(rawStatus as TaskStatus)
      ? (rawStatus as TaskStatus)
      : 'all';
  const assignee = typeof req.query.assignee === 'string' ? req.query.assignee : undefined;
  const dueDate = typeof req.query.dueDate === 'string' ? req.query.dueDate : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;

  const tasks = listTasks({ status, assignee, dueDate, search });
  res.json({
    tasks,
    summary: {
      total: tasks.length,
      open: tasks.filter((t) => t.status === 'open').length,
      inProgress: tasks.filter((t) => t.status === 'in_progress').length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      overdue: tasks.filter((t) => t.isOverdue).length,
      dueSoon: tasks.filter((t) => t.isDueSoon).length,
    },
  });
});

studioRouter.post('/tasks', (req: Request, res: Response) => {
  try {
    const rawPriority = String(req.body?.priority || 'medium') as TaskPriority;
    const rawStatus = String(req.body?.status || 'open') as TaskStatus;
    const task = createTask({
      title: String(req.body?.title || ''),
      description: typeof req.body?.description === 'string' ? req.body.description : '',
      assignee: typeof req.body?.assignee === 'string' ? req.body.assignee : '',
      dueDate: typeof req.body?.dueDate === 'string' ? req.body.dueDate : null,
      priority: VALID_TASK_PRIORITIES.has(rawPriority) ? rawPriority : 'medium',
      status: VALID_TASK_STATUSES.has(rawStatus) ? rawStatus : 'open',
      relatedConversationId:
        typeof req.body?.relatedConversationId === 'string' ? req.body.relatedConversationId : null,
    });
    res.status(201).json({ task });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה ביצירת משימה.') });
  }
});

studioRouter.patch('/tasks/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה משימה לא תקין.' });
    return;
  }
  try {
    const rawPriority = req.body?.priority;
    const rawStatus = req.body?.status;
    const task = updateTask(id, {
      ...(req.body?.title !== undefined ? { title: String(req.body.title) } : {}),
      ...(req.body?.description !== undefined ? { description: String(req.body.description) } : {}),
      ...(req.body?.assignee !== undefined ? { assignee: String(req.body.assignee) } : {}),
      ...(req.body?.dueDate !== undefined
        ? { dueDate: req.body.dueDate ? String(req.body.dueDate) : null }
        : {}),
      ...(typeof rawPriority === 'string' && VALID_TASK_PRIORITIES.has(rawPriority as TaskPriority)
        ? { priority: rawPriority as TaskPriority }
        : {}),
      ...(typeof rawStatus === 'string' && VALID_TASK_STATUSES.has(rawStatus as TaskStatus)
        ? { status: rawStatus as TaskStatus }
        : {}),
    });
    if (!task) {
      res.status(404).json({ error: 'המשימה לא נמצאה.' });
      return;
    }
    res.json({ task });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה בעדכון משימה.') });
  }
});

studioRouter.post('/tasks/:id/notes', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה משימה לא תקין.' });
    return;
  }
  try {
    const note = addTaskNote(
      id,
      typeof req.body?.author === 'string' ? req.body.author : 'צוות הסטודיו',
      String(req.body?.content || '')
    );
    res.status(201).json({ note });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה בהוספת הערה למשימה.') });
  }
});

studioRouter.delete('/tasks/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה משימה לא תקין.' });
    return;
  }
  const deleted = deleteTask(id);
  if (!deleted) {
    res.status(404).json({ error: 'המשימה לא נמצאה.' });
    return;
  }
  res.json({ ok: true });
});

// --- Message Templates & Send History ---

studioRouter.get('/templates', (req: Request, res: Response) => {
  const rawCategory = typeof req.query.category === 'string' ? req.query.category : 'all';
  const category =
    rawCategory !== 'all' && VALID_TEMPLATE_CATEGORIES.has(rawCategory as TemplateCategory)
      ? (rawCategory as TemplateCategory)
      : 'all';
  res.json({ templates: listTemplates(category) });
});

studioRouter.get('/templates/history', (req: Request, res: Response) => {
  const limit = Number(req.query.limit) || 100;
  res.json({ history: listTemplateSendLogs(limit) });
});

studioRouter.post('/templates', (req: Request, res: Response) => {
  try {
    const rawCat = String(req.body?.category || 'initial_inquiry') as TemplateCategory;
    if (!VALID_TEMPLATE_CATEGORIES.has(rawCat)) {
      res.status(400).json({ error: 'קטגוריית תבנית לא תקינה.' });
      return;
    }
    const template = createTemplate({
      name: String(req.body?.name || ''),
      category: rawCat,
      content: String(req.body?.content || ''),
    });
    res.status(201).json({ template });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה ביצירת תבנית.') });
  }
});

studioRouter.put('/templates/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה תבנית לא תקין.' });
    return;
  }
  try {
    const rawCat = req.body?.category;
    const template = updateTemplate(id, {
      ...(req.body?.name !== undefined ? { name: String(req.body.name) } : {}),
      ...(typeof rawCat === 'string' && VALID_TEMPLATE_CATEGORIES.has(rawCat as TemplateCategory)
        ? { category: rawCat as TemplateCategory }
        : {}),
      ...(req.body?.content !== undefined ? { content: String(req.body.content) } : {}),
    });
    if (!template) {
      res.status(404).json({ error: 'התבנית לא נמצאה.' });
      return;
    }
    res.json({ template });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה בעדכון תבנית.') });
  }
});

studioRouter.post('/templates/:id/duplicate', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה תבנית לא תקין.' });
    return;
  }
  try {
    const template = duplicateTemplate(id);
    res.status(201).json({ template });
  } catch (err: unknown) {
    res.status(404).json({ error: asErrorMessage(err, 'שגיאה בשכפול התבנית.') });
  }
});

studioRouter.post('/templates/:id/send', templateSendRateLimit, async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה תבנית לא תקין.' });
    return;
  }
  const template = getTemplateById(id);
  if (!template) {
    res.status(404).json({ error: 'התבנית לא נמצאה.' });
    return;
  }
  const conversationId = String(req.body?.conversationId || '').trim();
  const requestKey = String(req.body?.requestKey || '').trim();
  if (!conversationId) {
    res.status(400).json({ error: 'יש לבחור שיחה לשליחה.' });
    return;
  }
  if (!requestKey) {
    res.status(400).json({ error: 'חסר מזהה ייחודי למניעת שליחה כפולה.' });
    return;
  }

  const rawVars = (req.body?.variables && typeof req.body.variables === 'object'
    ? req.body.variables
    : {}) as Record<string, string | undefined>;
  const renderedContent = renderTemplateContent(template.content, rawVars);

  try {
    const result = await whatsappManager.sendTemplateMessage({
      conversationId,
      templateId: template.id,
      templateName: template.name,
      renderedContent,
      requestKey,
    });
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err: unknown) {
    const message = asErrorMessage(err, 'שגיאה בשליחת התבנית.');
    res.status(message.includes('אינו מחובר') ? 409 : 400).json({ error: message });
  }
});

studioRouter.delete('/templates/:id', (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה תבנית לא תקין.' });
    return;
  }
  const deleted = deleteTemplate(id);
  if (!deleted) {
    res.status(404).json({ error: 'התבנית לא נמצאה.' });
    return;
  }
  res.json({ ok: true });
});

// --- Bot Knowledge (Single Source of Truth from server/studioKnowledge.ts) ---

studioRouter.get('/knowledge', (_req: Request, res: Response) => {
  const settings = getBotSettings();
  const payload: BotKnowledgeSummary = {
    studioName: STUDIO_NAME,
    location: { ...STUDIO_LOCATION },
    pricingBlock: PRICING_BLOCK,
    onboardingBlock: NEW_CUSTOMER_ONBOARDING_BLOCK,
    trialPriceNis: 50,
    schedule: WEEKLY_SCHEDULE,
    handoffAlertPhone: settings.handoffAlertPhone,
    handoffAlertPhones: settings.handoffAlertPhones,
    settings,
    geminiConfigured: isGeminiConfigured(),
  };
  res.json(payload);
});

// --- Analytics & Reports (Real DB aggregations only) ---

studioRouter.get('/analytics', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const fromDate = typeof req.query.fromDate === 'string' && req.query.fromDate.trim() ? req.query.fromDate.trim() : undefined;
  const toDate = typeof req.query.toDate === 'string' && req.query.toDate.trim() ? req.query.toDate.trim() : undefined;
  try {
    res.json(getAnalyticsSummary({ fromDate, toDate, strictValidation: true }));
  } catch (err) {
    if (err instanceof AnalyticsRangeError) {
      res.status(400).json({ error: err.message });
      return;
    }
    throw err;
  }
});

// --- Monitoring & Reliability ---

studioRouter.get('/monitoring', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const snapshot = whatsappManager.getMonitoringSnapshot();
  const waState = whatsappManager.getState();
  const arboxStatus = arboxService.getStatusSummary();
  const mem = process.memoryUsage();

  let geminiTotalRequests = 0;
  let geminiAvgLatencyMs: number | null = null;
  let geminiFallbackCount = 0;
  try {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS cnt,
                AVG(CASE WHEN gemini_ms > 0 THEN gemini_ms ELSE NULL END) AS avg_ms,
                COALESCE(SUM(CASE WHEN fallback_used = 1 THEN 1 ELSE 0 END), 0) AS fb
         FROM bot_response_metrics`
      )
      .get() as { cnt: number; avg_ms: number | null; fb: number } | undefined;
    geminiTotalRequests = row?.cnt ?? 0;
    geminiAvgLatencyMs = row?.avg_ms ? Math.round(row.avg_ms) : null;
    geminiFallbackCount = row?.fb ?? 0;
  } catch {
    // Non-fatal
  }

  let arboxPendingFreezeCount = 0;
  try {
    const hasFreeze = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'membership_freeze_requests'")
      .get();
    if (hasFreeze) {
      const fRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM membership_freeze_requests
           WHERE status IN ('pending_approval', 'approved_pending_manual_action', 'needs_review')`
        )
        .get() as { cnt: number };
      arboxPendingFreezeCount = fRow?.cnt ?? 0;
    }
  } catch {
    // Non-fatal
  }

  const serverMetrics: MonitoringServerMetrics = {
    uptimeSeconds: Math.floor(process.uptime()),
    memoryRssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
    memoryHeapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    memoryHeapTotalMb: Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10,
    nodeVersion: process.version,
    geminiTotalRequests,
    geminiAvgLatencyMs,
    geminiFallbackCount,
    arboxConnectionStatus: arboxStatus.connectionStatus,
    arboxLastSyncAt: arboxStatus.lastSyncAt,
    arboxErrorCount: arboxStatus.errorCount,
    arboxPendingFreezeCount,
    arboxSyncedSessionsCount: arboxStatus.syncedSessionsCount,
    waLastConnectedAt: waState.lastConnectedAt,
    waReconnectAttemptsRecent: waState.reconnectAttempts,
  };

  res.json({ ...snapshot, serverMetrics });
});

studioRouter.get('/monitoring/db-health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json(getDatabaseHealthDiagnostics());
  } catch (err: unknown) {
    res.status(500).json({ error: asErrorMessage(err, 'שגיאה בבדיקת תקינות מסד הנתונים.') });
  }
});

// --- Secure SQLite Database Backup & Restore ---

studioRouter.get('/backups', (_req: Request, res: Response) => {
  res.json({ backups: listBackups() });
});

studioRouter.post('/backups', backupRateLimit, (req: Request, res: Response) => {
  try {
    const label = typeof req.body?.label === 'string' ? req.body.label : 'manual';
    const backup = createDatabaseBackup(label);
    logActivity({
      category: 'bot_action',
      level: 'info',
      title: 'נוצר גיבוי מאובטח של מסד הנתונים',
      details: `${backup.fileName} (${Math.round(backup.sizeBytes / 1024)} KB)`,
    });
    res.status(201).json({ backup, backups: listBackups() });
  } catch (err: unknown) {
    res.status(500).json({ error: asErrorMessage(err, 'שגיאה ביצירת גיבוי מסד נתונים.') });
  }
});

studioRouter.get('/backups/:name/download', (req: Request, res: Response) => {
  try {
    const name = String(req.params.name || '');
    const fullPath = resolveSafeBackupPath(name);
    res.download(fullPath, name);
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שם קובץ גיבוי לא תקין.') });
  }
});

studioRouter.post('/backups/:name/restore', backupRateLimit, (req: Request, res: Response) => {
  try {
    const name = String(req.params.name || '');
    const result = restoreDatabaseFromBackup(name);
    logActivity({
      category: 'bot_action',
      level: 'warning',
      title: `בוצע שחזור מסד נתונים מהגיבוי ${result.restoredFrom}`,
      details: `גיבוי בטיחות קדם-שחזור: ${result.safetyBackup.fileName} · טבלאות: ${result.copiedTables.length}`,
    });
    res.json({ ok: true, ...result, backups: listBackups() });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה בשחזור הגיבוי.') });
  }
});

studioRouter.delete('/backups/:name', backupRateLimit, (req: Request, res: Response) => {
  try {
    const name = String(req.params.name || '');
    const deleted = deleteDatabaseBackup(name);
    if (!deleted) {
      res.status(404).json({ error: 'קובץ הגיבוי לא נמצא.' });
      return;
    }
    res.json({ ok: true, backups: listBackups() });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrorMessage(err, 'שגיאה במחיקת הגיבוי.') });
  }
});
