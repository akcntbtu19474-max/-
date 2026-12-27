import { Router, type Request, type Response } from 'express';
import {
  SIMULATOR_PRESETS,
  SPECIALIST_AGENT_REGISTRY,
  compareSimulationVariants,
  runIsolatedSimulation,
} from './agentCore.ts';
import { getAdminCommandCatalogData } from './adminCommands.ts';
import {
  countManagerAlertQueueByStatus,
  getIsraelDailyActivityStats,
  listActiveFaults,
  listManagerAlertQueue,
} from './alertsDb.ts';
import { getSystemAlertRecipients } from './alertService.ts';
import { createRateLimiter } from './auth.ts';
import { getDatabaseHealthInfo } from './backupService.ts';
import {
  db,
  getBotSettings,
  listActivityLogs,
  listConversations,
} from './db.ts';
import { getGeminiHealthState } from './geminiService.ts';
import { formatInternationalPhoneE164 } from './phone.ts';
import { whatsappManager } from './whatsappService.ts';
import {
  approveTaskProposal,
  buildConversationReplay,
  buildHumanCopilotReport,
  computeSystemHealthScore,
  createAiFeedback,
  createKnowledgeProposal,
  decideKnowledgeProposal,
  deleteSavedSimulation,
  detectProactiveIssuesAndFailures,
  duplicateSavedSimulation,
  getAiLabOverview,
  getReleaseReadinessReport,
  listAiFeedback,
  listFeatureFlags,
  listKnowledgeProposalHistory,
  listKnowledgeProposals,
  listSavedSimulations,
  reviewAiFeedback,
  rollbackKnowledgeProposal,
  runSmartSearch,
  saveSimulationRun,
  updateFeatureFlag,
} from './intelligenceLabDb.ts';
import type {
  AiErrorCategory,
  AiFeedbackVerdict,
  KnowledgeProposalStatus,
  ReviewDecisionStatus,
  SimulatorEngineVariant,
  SimulatorPresetId,
  TaskPriority,
} from '../shared/types.ts';

export const intelligenceLabRouter = Router();

const labRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  message: 'חרגת ממגבלת הבקשות למעבדת AI (עד 60 לדקה). המתן מעט ונסה שוב.',
});

const VALID_PRESETS = new Set<SimulatorPresetId>(SIMULATOR_PRESETS.map((p) => p.id));
const VALID_VARIANTS = new Set<SimulatorEngineVariant>(['standard', 'concise', 'warm']);
const VALID_SEGMENTS = new Set(['unknown', 'new', 'existing']);
const VALID_VERDICTS = new Set<AiFeedbackVerdict>(['approved', 'rejected', 'needs_fix']);
const VALID_ERROR_CATS = new Set<AiErrorCategory>([
  'wrong_info',
  'irrelevant',
  'too_long',
  'too_short',
  'context_loss',
  'wrong_segment',
  'repetition',
  'bad_sales_push',
  'unverified_promise',
  'unnecessary_handoff',
  'missed_handoff',
]);
const VALID_REVIEW_STATUS = new Set<ReviewDecisionStatus>(['pending', 'approved', 'rejected']);
const VALID_PROPOSAL_STATUS = new Set<KnowledgeProposalStatus>([
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'archived',
]);
const VALID_PRIORITIES = new Set<TaskPriority>(['low', 'medium', 'high', 'urgent']);

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function asErrMsg(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

// --- Overview & Health & Release Readiness ---

intelligenceLabRouter.get('/overview', labRateLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getAiLabOverview());
});

intelligenceLabRouter.get('/release-readiness', labRateLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getReleaseReadinessReport());
});

intelligenceLabRouter.get('/agents', (_req: Request, res: Response) => {
  res.json({
    agents: SPECIALIST_AGENT_REGISTRY,
    presets: SIMULATOR_PRESETS,
  });
});

// --- Isolated Conversation Simulator 2.0 ---

intelligenceLabRouter.post('/simulate', labRateLimit, (req: Request, res: Response) => {
  const rawPreset = typeof req.body?.presetId === 'string' ? req.body.presetId : 'new_customer';
  const presetId: SimulatorPresetId = VALID_PRESETS.has(rawPreset as SimulatorPresetId)
    ? (rawPreset as SimulatorPresetId)
    : 'new_customer';
  const rawVariant = typeof req.body?.engineVariant === 'string' ? req.body.engineVariant : 'standard';
  const engineVariant: SimulatorEngineVariant = VALID_VARIANTS.has(rawVariant as SimulatorEngineVariant)
    ? (rawVariant as SimulatorEngineVariant)
    : 'standard';
  const rawSegment = typeof req.body?.customerSegment === 'string' ? req.body.customerSegment : undefined;
  const customerSegment =
    rawSegment && VALID_SEGMENTS.has(rawSegment)
      ? (rawSegment as 'unknown' | 'new' | 'existing')
      : undefined;
  const messages = Array.isArray(req.body?.messages)
    ? req.body.messages.filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
    : [];
  if (messages.length === 0) {
    res.status(400).json({ error: 'יש להזין לפחות הודעה אחת להרצת הסימולציה.' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json(runIsolatedSimulation({ presetId, customerSegment, engineVariant, messages }));
});

intelligenceLabRouter.post('/simulate/compare', labRateLimit, (req: Request, res: Response) => {
  const rawPreset = typeof req.body?.presetId === 'string' ? req.body.presetId : 'new_customer';
  const presetId: SimulatorPresetId = VALID_PRESETS.has(rawPreset as SimulatorPresetId)
    ? (rawPreset as SimulatorPresetId)
    : 'new_customer';
  const rawA = typeof req.body?.variantA === 'string' ? req.body.variantA : 'standard';
  const rawB = typeof req.body?.variantB === 'string' ? req.body.variantB : 'concise';
  const variantA: SimulatorEngineVariant = VALID_VARIANTS.has(rawA as SimulatorEngineVariant)
    ? (rawA as SimulatorEngineVariant)
    : 'standard';
  const variantB: SimulatorEngineVariant = VALID_VARIANTS.has(rawB as SimulatorEngineVariant)
    ? (rawB as SimulatorEngineVariant)
    : 'concise';
  const rawSegment = typeof req.body?.customerSegment === 'string' ? req.body.customerSegment : undefined;
  const customerSegment =
    rawSegment && VALID_SEGMENTS.has(rawSegment)
      ? (rawSegment as 'unknown' | 'new' | 'existing')
      : undefined;
  const messages = Array.isArray(req.body?.messages)
    ? req.body.messages.filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
    : [];
  if (messages.length === 0) {
    res.status(400).json({ error: 'יש להזין לפחות הודעה אחת להשוואת גרסאות.' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json(compareSimulationVariants({ presetId, customerSegment, messages, variantA, variantB }));
});

intelligenceLabRouter.get('/simulations', (_req: Request, res: Response) => {
  res.json({ simulations: listSavedSimulations(50) });
});

intelligenceLabRouter.post('/simulations', labRateLimit, (req: Request, res: Response) => {
  try {
    const title = String(req.body?.title || '').trim();
    const scenarioGroup = typeof req.body?.scenarioGroup === 'string' ? req.body.scenarioGroup : 'general';
    const rawPreset = typeof req.body?.presetId === 'string' ? req.body.presetId : 'new_customer';
    const presetId: SimulatorPresetId = VALID_PRESETS.has(rawPreset as SimulatorPresetId)
      ? (rawPreset as SimulatorPresetId)
      : 'new_customer';
    const rawVariant = typeof req.body?.engineVariant === 'string' ? req.body.engineVariant : 'standard';
    const engineVariant: SimulatorEngineVariant = VALID_VARIANTS.has(rawVariant as SimulatorEngineVariant)
      ? (rawVariant as SimulatorEngineVariant)
      : 'standard';
    const messages = Array.isArray(req.body?.messages)
      ? req.body.messages.filter((m: unknown): m is string => typeof m === 'string' && m.trim().length > 0)
      : [];
    if (messages.length === 0) {
      res.status(400).json({ error: 'לא ניתן לשמור סימולציה ללא הודעות.' });
      return;
    }
    const result = runIsolatedSimulation({ presetId, engineVariant, messages });
    const saved = saveSimulationRun({
      title,
      scenarioGroup,
      presetId,
      engineVariant,
      messages,
      result,
    });
    res.status(201).json({ simulation: saved });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrMsg(err, 'שגיאה בשמירת הסימולציה.') });
  }
});

intelligenceLabRouter.post('/simulations/:id/duplicate', labRateLimit, (req: Request, res: Response) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה סימולציה לא תקין.' });
    return;
  }
  const duplicated = duplicateSavedSimulation(id);
  if (!duplicated) {
    res.status(404).json({ error: 'הסימולציה לא נמצאה.' });
    return;
  }
  res.status(201).json({ simulation: duplicated });
});

intelligenceLabRouter.delete('/simulations/:id', labRateLimit, (req: Request, res: Response) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה סימולציה לא תקין.' });
    return;
  }
  const deleted = deleteSavedSimulation(id);
  if (!deleted) {
    res.status(404).json({ error: 'הסימולציה לא נמצאה.' });
    return;
  }
  res.json({ ok: true });
});

// --- AI Training Feedback ---

intelligenceLabRouter.get('/feedback', (req: Request, res: Response) => {
  const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
  const status =
    rawStatus !== 'all' && VALID_REVIEW_STATUS.has(rawStatus as ReviewDecisionStatus)
      ? (rawStatus as ReviewDecisionStatus)
      : 'all';
  res.json({ feedback: listAiFeedback(status) });
});

intelligenceLabRouter.post('/feedback', labRateLimit, (req: Request, res: Response) => {
  try {
    const rawVerdict = String(req.body?.verdict || 'needs_fix') as AiFeedbackVerdict;
    if (!VALID_VERDICTS.has(rawVerdict)) {
      res.status(400).json({ error: 'סוג משוב לא תקין.' });
      return;
    }
    const rawErrCat = typeof req.body?.errorCategory === 'string' ? req.body.errorCategory : '';
    const entry = createAiFeedback({
      conversationId: typeof req.body?.conversationId === 'string' ? req.body.conversationId : null,
      customerMessage: String(req.body?.customerMessage || ''),
      botReply: String(req.body?.botReply || ''),
      correctedReply: typeof req.body?.correctedReply === 'string' ? req.body.correctedReply : null,
      verdict: rawVerdict,
      errorCategory: VALID_ERROR_CATS.has(rawErrCat as AiErrorCategory)
        ? (rawErrCat as AiErrorCategory)
        : null,
      explanation: typeof req.body?.explanation === 'string' ? req.body.explanation : '',
    });
    res.status(201).json({ feedback: entry });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrMsg(err, 'שגיאה בשמירת משוב AI.') });
  }
});

intelligenceLabRouter.patch('/feedback/:id/review', labRateLimit, (req: Request, res: Response) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה משוב לא תקין.' });
    return;
  }
  const decision = String(req.body?.decision || '') as ReviewDecisionStatus;
  if (!VALID_REVIEW_STATUS.has(decision)) {
    res.status(400).json({ error: 'החלטת סקירה לא תקינה.' });
    return;
  }
  const updated = reviewAiFeedback(
    id,
    decision,
    typeof req.body?.reviewedBy === 'string' ? req.body.reviewedBy : 'מנהל'
  );
  if (!updated) {
    res.status(404).json({ error: 'רשומת המשוב לא נמצאה.' });
    return;
  }
  res.json({ feedback: updated });
});

// --- Versioned Knowledge Proposals ---

intelligenceLabRouter.get('/knowledge-proposals', (req: Request, res: Response) => {
  const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
  const status =
    rawStatus !== 'all' && VALID_PROPOSAL_STATUS.has(rawStatus as KnowledgeProposalStatus)
      ? (rawStatus as KnowledgeProposalStatus)
      : 'all';
  res.json({ proposals: listKnowledgeProposals(status) });
});

intelligenceLabRouter.post('/knowledge-proposals', labRateLimit, (req: Request, res: Response) => {
  try {
    const rawStatus = typeof req.body?.status === 'string' ? req.body.status : 'pending_approval';
    const proposal = createKnowledgeProposal({
      topicKey: String(req.body?.topicKey || ''),
      category: typeof req.body?.category === 'string' ? req.body.category : 'faq',
      questionPattern: String(req.body?.questionPattern || ''),
      proposedAnswer: String(req.body?.proposedAnswer || ''),
      source: typeof req.body?.source === 'string' ? req.body.source : 'manager',
      status: rawStatus === 'draft' ? 'draft' : 'pending_approval',
      createdBy: typeof req.body?.createdBy === 'string' ? req.body.createdBy : 'מנהל',
      changeNote: typeof req.body?.changeNote === 'string' ? req.body.changeNote : '',
    });
    res.status(201).json({ proposal });
  } catch (err: unknown) {
    res.status(400).json({ error: asErrMsg(err, 'שגיאה ביצירת הצעת ידע.') });
  }
});

intelligenceLabRouter.patch(
  '/knowledge-proposals/:id/decision',
  labRateLimit,
  (req: Request, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'מזהה הצעת ידע לא תקין.' });
      return;
    }
    const decision = String(req.body?.decision || '');
    if (
      decision !== 'approved' &&
      decision !== 'rejected' &&
      decision !== 'pending_approval' &&
      decision !== 'archived'
    ) {
      res.status(400).json({ error: 'החלטה לא תקינה להצעת ידע.' });
      return;
    }
    const updated = decideKnowledgeProposal({
      id,
      decision,
      proposedAnswer: typeof req.body?.proposedAnswer === 'string' ? req.body.proposedAnswer : undefined,
      actor: typeof req.body?.actor === 'string' ? req.body.actor : 'מנהל',
      changeNote: typeof req.body?.changeNote === 'string' ? req.body.changeNote : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'הצעת הידע לא נמצאה.' });
      return;
    }
    res.json({ proposal: updated });
  }
);

intelligenceLabRouter.get('/knowledge-proposals/:id/history', (req: Request, res: Response) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'מזהה הצעת ידע לא תקין.' });
    return;
  }
  res.json({ history: listKnowledgeProposalHistory(id) });
});

intelligenceLabRouter.post(
  '/knowledge-proposals/:id/rollback',
  labRateLimit,
  (req: Request, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    const targetVersion = parsePositiveInt(req.body?.targetVersion);
    if (!id || !targetVersion) {
      res.status(400).json({ error: 'נדרשים מזהה הצעה ומספר גרסת יעד תקינים.' });
      return;
    }
    try {
      const updated = rollbackKnowledgeProposal({
        id,
        targetVersion,
        actor: typeof req.body?.actor === 'string' ? req.body.actor : 'מנהל',
      });
      if (!updated) {
        res.status(404).json({ error: 'הצעת הידע לא נמצאה.' });
        return;
      }
      res.json({ proposal: updated });
    } catch (err: unknown) {
      res.status(400).json({ error: asErrMsg(err, 'שגיאה בשחזור הגרסה.') });
    }
  }
);

// --- Feature Flags ---

intelligenceLabRouter.get('/feature-flags', (_req: Request, res: Response) => {
  res.json({ flags: listFeatureFlags() });
});

intelligenceLabRouter.patch('/feature-flags/:key', labRateLimit, (req: Request, res: Response) => {
  const flagKey = String(req.params.key || '').trim();
  if (!flagKey || typeof req.body?.enabled !== 'boolean') {
    res.status(400).json({ error: 'נדרש מפתח דגל וערך enabled בוליאני.' });
    return;
  }
  const updated = updateFeatureFlag({
    flagKey,
    enabled: req.body.enabled,
    updatedBy: typeof req.body?.updatedBy === 'string' ? req.body.updatedBy : 'מנהל',
    changeNote: typeof req.body?.changeNote === 'string' ? req.body.changeNote : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'Feature Flag לא נמצא.' });
    return;
  }
  res.json({ flag: updated });
});

// --- Human Copilot, Task Proposals & Read-Only Conversation Replay ---

intelligenceLabRouter.get('/conversations/:id/copilot', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.params.id || '').trim();
  if (!id) {
    res.status(400).json({ error: 'חסר מזהה שיחה.' });
    return;
  }
  const report = buildHumanCopilotReport(id);
  if (!report) {
    res.status(404).json({ error: 'השיחה לא נמצאה.' });
    return;
  }
  res.json(report);
});

intelligenceLabRouter.post(
  '/conversations/:id/tasks/approve',
  labRateLimit,
  (req: Request, res: Response) => {
    const conversationId = String(req.params.id || '').trim();
    const title = String(req.body?.title || '').trim();
    const description = typeof req.body?.description === 'string' ? req.body.description : '';
    const rawPrio = String(req.body?.priority || 'medium') as TaskPriority;
    if (!conversationId || !title) {
      res.status(400).json({ error: 'נדרשים מזהה שיחה וכותרת משימה.' });
      return;
    }
    try {
      const result = approveTaskProposal({
        conversationId,
        title,
        description,
        priority: VALID_PRIORITIES.has(rawPrio) ? rawPrio : 'medium',
        dueDate: typeof req.body?.dueDate === 'string' ? req.body.dueDate : null,
        assignee: typeof req.body?.assignee === 'string' ? req.body.assignee : '',
      });
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: asErrMsg(err, 'שגיאה ביצירת המשימה.') });
    }
  }
);

intelligenceLabRouter.get('/conversations/:id/replay', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.params.id || '').trim();
  if (!id) {
    res.status(400).json({ error: 'חסר מזהה שיחה.' });
    return;
  }
  const replay = buildConversationReplay(id);
  if (!replay) {
    res.status(404).json({ error: 'השיחה לא נמצאה.' });
    return;
  }
  res.json(replay);
});

// --- Smart Search 2.0 ---

intelligenceLabRouter.get('/smart-search', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.json(runSmartSearch(q));
});

// --- Mega Upgrade: Command Catalog, Bot Control, Masked Alerts Summary & Command Center ---

function sanitizePublicError(input: string | null | undefined): string | null {
  if (!input) return null;
  return input
    .replace(/(?:AIza|sk-|ghp_|xox[baprs]-)[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/(SESSION_SECRET|WA_CREDENTIALS_KEY|GEMINI_API_KEY|ARBOX_API_KEY|PASSWORD|SECRET|TOKEN)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/[A-Fa-f0-9]{48,}/g, '[REDACTED_HEX]')
    .slice(0, 220);
}

function tableExistsLocal(name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
}

intelligenceLabRouter.get('/commands', labRateLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getAdminCommandCatalogData());
});

intelligenceLabRouter.get('/bot-control', labRateLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const settings = getBotSettings();
  const wa = whatsappManager.getState();
  const gemini = getGeminiHealthState();
  const dbHealth = getDatabaseHealthInfo();
  const activeFaults = listActiveFaults();
  const alertCounts = countManagerAlertQueueByStatus();
  const health = computeSystemHealthScore();
  const convs = listConversations();
  const manualCount = convs.filter((c) => c.manualTakeover).length;
  const waitingCount = convs.filter(
    (c) => c.manualTakeover || Boolean(c.waitingForHuman) || c.lastMessageDirection === 'inbound'
  ).length;

  let processedCount = 0;
  let failedMessagesCount = 0;
  let fallbackCount = 0;
  if (tableExistsLocal('messages')) {
    const msgStats = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN sender_type = 'trainee' THEN 1 ELSE 0 END), 0) AS inbound_cnt,
           COALESCE(SUM(CASE WHEN processing_status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_cnt
         FROM messages`
      )
      .get() as { inbound_cnt: number; failed_cnt: number };
    processedCount = msgStats.inbound_cnt;
    failedMessagesCount = msgStats.failed_cnt;
  }
  fallbackCount = gemini.totalFallbacks;

  let pendingProposalsCount = 0;
  if (tableExistsLocal('ai_knowledge_proposals')) {
    const pRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM ai_knowledge_proposals WHERE status = 'pending_approval'")
      .get() as { cnt: number };
    pendingProposalsCount = pRow.cnt;
  }
  let pendingFeedbackCount = 0;
  if (tableExistsLocal('ai_feedback_entries')) {
    const fRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM ai_feedback_entries WHERE review_status = 'pending'")
      .get() as { cnt: number };
    pendingFeedbackCount = fRow.cnt;
  }

  const recentErrors = listActivityLogs({ category: 'error', limit: 6 }).map((e) => ({
    id: e.id,
    title: sanitizePublicError(e.title) ?? e.title,
    level: e.level,
    createdAt: e.createdAt,
  }));

  const whatBotIsDoing = !settings.isActive
    ? 'הבוט מושהה כרגע — הודעות נכנסות נשמרות במערכת אך לא נשלח מענה אוטומטי עד להפעלה מחדש.'
    : wa.status !== 'connected'
      ? `הבוט מוגדר כפעיל, אך WhatsApp במצב "${wa.status}" ולכן ממתין לחיבור פעיל כדי לענות.`
      : gemini.inCooldown
        ? 'הבוט פעיל ומשתמש במנוע התשובות המהירות והמידע הרשמי בזמן ש-Gemini בהמתנת עומס (Cooldown).'
        : waitingCount > 0
          ? `הבוט פעיל ומטפל בשיחות חדשות. יש כרגע ${waitingCount} שיחות שממתינות למעקב או לנציג אנושי.`
          : 'הבוט פעיל ומחובר — מאזין להודעות WhatsApp, משיב לפי מאגר הידע הרשמי ומעביר חריגות לשני המנהלים.';

  const healthLabel =
    health.overallScore >= 80 ? 'תקין' : health.overallScore >= 60 ? 'דורש תשומת לב' : 'קריטי';

  res.json({
    botActive: settings.isActive,
    uptimeSeconds: Math.floor(process.uptime()),
    healthScore: health.overallScore,
    healthLabel,
    whatBotIsDoing,
    modules: {
      whatsapp: {
        status: wa.status,
        healthy: wa.status === 'connected',
        lastEventAt: wa.lastEventAt,
        lastError: sanitizePublicError(wa.lastError),
      },
      gemini: {
        configured: gemini.configured,
        model: gemini.model,
        inCooldown: gemini.inCooldown,
        persistentFailureActive: gemini.persistentFailureActive,
        avgLatencyMs: gemini.avgLatencyMs,
        lastLatencyMs: gemini.lastLatencyMs,
        totalRequests: gemini.totalRequests,
        totalFailures: gemini.totalFailures,
        totalTimeouts: gemini.totalTimeouts,
        totalFallbacks: gemini.totalFallbacks,
        lastError: sanitizePublicError(gemini.lastErrorMessage),
      },
      fastReply: {
        active: true,
        label: 'פעיל (מענה מהיר לשאלות נפוצות)',
      },
      memory: {
        active: true,
        rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
        heapMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      },
      knowledge: {
        active: true,
        pendingProposals: pendingProposalsCount,
      },
      database: {
        healthy: dbHealth.ok,
        sizeKb: Math.round(dbHealth.sizeBytes / 1024),
      },
    },
    counts: {
      totalConversations: convs.length,
      manualTakeover: manualCount,
      waitingConversations: waitingCount,
      processedInbound: processedCount,
      failedMessages: failedMessagesCount,
      fallbacks: fallbackCount,
      activeFaults: activeFaults.length,
      pendingAlerts: alertCounts.pending,
      failedAlerts: alertCounts.failed,
      unacknowledgedAlerts: alertCounts.unacknowledged,
      pendingKnowledgeProposals: pendingProposalsCount,
      pendingFeedback: pendingFeedbackCount,
    },
    activeFaults: activeFaults.slice(0, 8).map((f) => ({
      alertKey: f.alertKey,
      severity: f.severity,
      occurrences: f.occurrences,
      lastDetail: sanitizePublicError(f.lastDetail),
    })),
    recentErrors,
    generatedAt: new Date().toISOString(),
  });
});

intelligenceLabRouter.get('/alerts-summary', labRateLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const counts = countManagerAlertQueueByStatus();
  const recipients = getSystemAlertRecipients();
  const queue = listManagerAlertQueue({ limit: 500 });

  // Strictly mask manager phone numbers — never expose raw numbers to the frontend UI
  const perRecipient = recipients.map((phone, index) => {
    const norm = formatInternationalPhoneE164(phone) ?? phone;
    const rows = queue.filter((q) => (formatInternationalPhoneE164(q.targetPhone) ?? q.targetPhone) === norm);
    return {
      label: `מנהל מורשה #${index + 1}`,
      total: rows.length,
      sent: rows.filter((r) => r.status === 'sent').length,
      pending: rows.filter((r) => r.status === 'pending').length,
      failed: rows.filter((r) => r.status === 'failed').length,
      expired: rows.filter((r) => r.status === 'expired').length,
      unacknowledged: rows.filter((r) => !r.acknowledgedAt).length,
      lastSentAt: rows.find((r) => r.sentAt)?.sentAt ?? null,
    };
  });

  res.json({
    counts,
    recipientCount: recipients.length,
    perRecipient,
    generatedAt: new Date().toISOString(),
  });
});

intelligenceLabRouter.get('/command-center', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawDays = Number(req.query.days ?? 7);
  const days = rawDays === 1 || rawDays === 7 || rawDays === 30 || rawDays === 90 ? rawDays : 7;
  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();

  const settings = getBotSettings();
  const wa = whatsappManager.getState();
  const gemini = getGeminiHealthState();
  const health = computeSystemHealthScore();
  const diag = detectProactiveIssuesAndFailures();
  const alertCounts = countManagerAlertQueueByStatus();
  const daily = getIsraelDailyActivityStats();
  const convs = listConversations();

  let inboundMessages = 0;
  let outboundBotMessages = 0;
  let outboundManualMessages = 0;
  let failedMessages = 0;
  let dailyTrend: Array<{ date: string; inbound: number; outbound: number }> = [];

  if (tableExistsLocal('messages')) {
    const totals = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN sender_type = 'trainee' THEN 1 ELSE 0 END), 0) AS inbound_cnt,
           COALESCE(SUM(CASE WHEN sender_type = 'bot' THEN 1 ELSE 0 END), 0) AS bot_cnt,
           COALESCE(SUM(CASE WHEN sender_type = 'trainer' THEN 1 ELSE 0 END), 0) AS manual_cnt,
           COALESCE(SUM(CASE WHEN processing_status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_cnt
         FROM messages
         WHERE created_at >= ?`
      )
      .get(sinceIso) as {
      inbound_cnt: number;
      bot_cnt: number;
      manual_cnt: number;
      failed_cnt: number;
    };
    inboundMessages = totals.inbound_cnt;
    outboundBotMessages = totals.bot_cnt;
    outboundManualMessages = totals.manual_cnt;
    failedMessages = totals.failed_cnt;

    const trendRows = db
      .prepare(
        `SELECT
           SUBSTR(created_at, 1, 10) AS day_str,
           COALESCE(SUM(CASE WHEN sender_type = 'trainee' THEN 1 ELSE 0 END), 0) AS inbound_cnt,
           COALESCE(SUM(CASE WHEN sender_type IN ('bot','trainer') THEN 1 ELSE 0 END), 0) AS outbound_cnt
         FROM messages
         WHERE created_at >= ?
         GROUP BY SUBSTR(created_at, 1, 10)
         ORDER BY day_str ASC
         LIMIT 30`
      )
      .all(sinceIso) as Array<{ day_str: string; inbound_cnt: number; outbound_cnt: number }>;

    dailyTrend = trendRows.map((r) => ({
      date: r.day_str,
      inbound: r.inbound_cnt,
      outbound: r.outbound_cnt,
    }));
  }

  let newContactsInRange = 0;
  if (tableExistsLocal('contact_profiles')) {
    const r = db
      .prepare('SELECT COUNT(*) AS cnt FROM contact_profiles WHERE first_contact_at >= ?')
      .get(sinceIso) as { cnt: number };
    newContactsInRange = r.cnt;
  }

  let errorsInRange = 0;
  if (tableExistsLocal('activity_logs')) {
    const r = db
      .prepare("SELECT COUNT(*) AS cnt FROM activity_logs WHERE level = 'error' AND created_at >= ?")
      .get(sinceIso) as { cnt: number };
    errorsInRange = r.cnt;
  }

  let overdueTasks = 0;
  let openTasks = 0;
  if (tableExistsLocal('tasks')) {
    const todayIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jerusalem',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const t = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status != 'completed' THEN 1 ELSE 0 END), 0) AS open_cnt,
           COALESCE(SUM(CASE WHEN status != 'completed' AND due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue_cnt
         FROM tasks`
      )
      .get(todayIso) as { open_cnt: number; overdue_cnt: number };
    openTasks = t.open_cnt;
    overdueTasks = t.overdue_cnt;
  }

  const commandCenterHealthLabel =
    health.overallScore >= 80 ? 'תקין' : health.overallScore >= 60 ? 'דורש תשומת לב' : 'קריטי';

  res.json({
    days,
    sinceIso,
    botActive: settings.isActive,
    whatsappStatus: wa.status,
    aiStatus: !gemini.configured
      ? 'not_configured'
      : gemini.inCooldown
        ? 'cooldown'
        : gemini.persistentFailureActive
          ? 'fault'
          : 'healthy',
    avgLatencyMs: gemini.avgLatencyMs,
    uptimeSeconds: Math.floor(process.uptime()),
    healthScore: health.overallScore,
    healthLabel: commandCenterHealthLabel,
    metrics: {
      inboundMessages,
      outboundBotMessages,
      outboundManualMessages,
      failedMessages,
      fallbacks: gemini.totalFallbacks,
      newContacts: newContactsInRange,
      activeConversations: convs.length,
      waitingConversations: convs.filter(
        (c) => c.manualTakeover || Boolean(c.waitingForHuman) || c.lastMessageDirection === 'inbound'
      ).length,
      manualTakeoverConversations: convs.filter((c) => c.manualTakeover).length,
      errors: errorsInRange,
      openTasks,
      overdueTasks,
      pendingAlerts: alertCounts.pending,
      failedAlerts: alertCounts.failed,
      unacknowledgedAlerts: alertCounts.unacknowledged,
    },
    topTopics: daily.topTopics.slice(0, 6),
    proactiveIssues: diag.proactiveIssues.slice(0, 6).map((issue) => ({
      id: issue.id,
      severity: issue.severity,
      title: `${issue.component}: ${issue.signal}`,
      recommendation: issue.safeFixSuggestion || issue.suggestedCheck,
    })),
    dailyTrend,
    generatedAt: new Date().toISOString(),
  });
});

