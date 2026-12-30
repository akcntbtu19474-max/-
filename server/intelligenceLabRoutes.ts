import crypto from 'node:crypto';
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
import { getMasterIntelligenceCapabilitiesSnapshot } from './masterIntelligence.ts';
import {
  ACTION_PERMISSION_MATRIX,
  buildIntegrationRegistry,
  sanitizeLogText,
} from './decisionEngine.ts';
import {
  DurableAutonomyStore,
  isAutonomyPersistenceMigrated,
} from './persistenceRecovery.ts';
import {
  ATTRIBUTION_LABELS_HE,
  MOTIVATION_GOAL_LABELS_HE,
  assessLostLead,
  buildConversationSummary,
  buildManagerDailyNarrative,
  extractCustomerMotivation,
  extractSalesAttribution,
  hashCustomerRef,
  inspectProductionReadinessReadOnly,
  isBusinessIntelligenceMigrated,
  reconstructCustomerJourney,
  type AttributionCategory,
  type BiMessageInput,
  type DataOrigin,
  type MotivationGoalCategory,
} from './businessIntelligence.ts';
import { buildUnifiedCustomerProfile } from './customerIntelligence.ts';
import {
  analyzeResponseQuality,
  applyUnifiedQualityGate,
  buildWhatsAppPreviewMatrix,
  type ResponseLengthMode,
} from './responseQualityEngine.ts';
import { formatInternationalPhoneE164 } from './phone.ts';
import { arboxService } from './arboxService.ts';
import { getCapabilitiesSummary } from '../shared/capabilitiesCatalog.ts';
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
  isAutomationKillSwitchActive,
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

intelligenceLabRouter.get('/handover-readiness', labRateLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const settings = getBotSettings();
  const wa = whatsappManager.getState();
  const gemini = getGeminiHealthState();
  const arbox = arboxService.getStatusSummary();
  const dbHealth = getDatabaseHealthInfo();
  const alertCounts = countManagerAlertQueueByStatus();
  const recipients = getSystemAlertRecipients();
  const convs = listConversations();
  const waitingCount = convs.filter(
    (c) => c.manualTakeover || Boolean(c.waitingForHuman) || c.lastMessageDirection === 'inbound'
  ).length;

  let leadsTotal = 0;
  let customersTotal = 0;
  let newPayingMonth = 0;
  let openTasks = 0;
  let overdueTasks = 0;

  const now = new Date();
  const monthStartIso = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const todayIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

  if (tableExistsLocal('leads')) {
    const r = db.prepare('SELECT COUNT(*) AS cnt FROM leads').get() as { cnt: number };
    leadsTotal = r.cnt;
    const convCols = db.prepare('PRAGMA table_info(leads)').all() as Array<{ name: string }>;
    const hasPipelineStage = convCols.some((c) => c.name === 'pipeline_stage');
    const convertedRow = hasPipelineStage
      ? (db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM leads WHERE (status = 'converted' OR pipeline_stage = 'joined') AND updated_at >= ?"
          )
          .get(monthStartIso) as { cnt: number })
      : (db
          .prepare("SELECT COUNT(*) AS cnt FROM leads WHERE status = 'converted' AND updated_at >= ?")
          .get(monthStartIso) as { cnt: number });
    newPayingMonth = convertedRow.cnt;
  }

  if (tableExistsLocal('customers')) {
    const c = db.prepare('SELECT COUNT(*) AS cnt FROM customers').get() as { cnt: number };
    customersTotal = c.cnt;
  }

  if (tableExistsLocal('tasks')) {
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

  const arboxKeyConfigured = arbox.config.hasApiKey;
  const arboxConnVerified = arbox.connectionStatus === 'connected';
  const arboxDataFetched = arbox.syncedSessionsCount > 0 && Boolean(arbox.lastSyncAt);
  const arboxActionVerified = Boolean(
    process.env.ARBOX_HOLDS_CREATE_PATH?.trim() && process.env.ARBOX_HOLDS_CANCEL_PATH?.trim() && arboxConnVerified
  );

  const waConnected = wa.status === 'connected' && wa.isSocketOpen;
  const growKeyConfigured = Boolean(process.env.GROW_API_KEY?.trim());
  const morningKeyConfigured = Boolean(
    process.env.MORNING_API_KEY?.trim() || process.env.GREEN_INVOICE_KEY?.trim()
  );

  const integrations = [
    {
      id: 'whatsapp' as const,
      name: 'WhatsApp',
      role: 'ערוץ שיחות מול לקוחות והתראות לשני המנהלים',
      keyConfigured: wa.hasSavedSession || waConnected,
      connectionVerified: waConnected,
      dataFetchedSuccessfully: Boolean(wa.lastInboundMessageAt),
      businessActionVerified: waConnected && alertCounts.sent > 0,
      statusSummary: waConnected
        ? 'מחובר ופעיל'
        : wa.hasSavedSession
          ? 'session שמור — כרגע לא מחובר'
          : 'ממתין לסריקת QR בסביבת הייצור',
      lastVerifiedAt: wa.lastConnectedAt ?? null,
      blocker: waConnected
        ? null
        : 'בסביבת פיתוח/לפני חיבור חי אין פתיחה אוטומטית של session מתחרה כדי לא לנתק את המספר הפעיל.',
    },
    {
      id: 'gemini' as const,
      name: 'Gemini AI',
      role: 'הבנת כוונות, ניסוח תשובות טבעיות ומעבדת איכות',
      keyConfigured: gemini.configured,
      connectionVerified: gemini.configured && !gemini.persistentFailureActive && gemini.totalRequests > 0,
      dataFetchedSuccessfully: gemini.totalRequests > gemini.totalFailures && gemini.totalRequests > 0,
      businessActionVerified: gemini.totalRequests > gemini.totalFailures && gemini.totalRequests > 0,
      statusSummary: !gemini.configured
        ? 'מפתח לא מוגדר'
        : gemini.persistentFailureActive
          ? 'תקלה מתמשכת — מופעל Fallback מהיר'
          : gemini.inCooldown
            ? 'בהמתנת עומס (Cooldown) — מנוע מהיר פעיל'
            : gemini.totalRequests > 0
              ? 'מוגדר ואומת בבקשות חיות'
              : 'מפתח מוגדר (טרם נשלחה בקשה חיה בסשן זה)',
      lastVerifiedAt: null,
      blocker: !gemini.configured
        ? 'נדרשת הגדרת GEMINI_API_KEY בצד השרת.'
        : gemini.persistentFailureActive
          ? 'יש לבדוק את מסך מעבדת AI / לוג השגיאות.'
          : null,
    },
    {
      id: 'arbox' as const,
      name: 'Arbox',
      role: 'לוח אימונים, מנויים ובקשות הקפאה/החזרה',
      keyConfigured: arboxKeyConfigured,
      connectionVerified: arboxConnVerified,
      dataFetchedSuccessfully: arboxDataFetched,
      businessActionVerified: arboxActionVerified,
      statusSummary: !arboxKeyConfigured
        ? 'מפתח API לא מוגדר בסביבה זו'
        : arboxConnVerified && arbox.isDataFresh
          ? 'מחובר ומסונכרן (מידע טרי)'
          : arboxConnVerified
            ? 'מחובר — מידע מהמטמון אינו טרי'
            : 'מוגדר אך לא מחובר/לא אומת כרגע',
      lastVerifiedAt: arbox.lastSyncAt,
      blocker: !arboxKeyConfigured
        ? 'נדרש מפתח Arbox מאושר בסביבת הייצור.'
        : !arboxActionVerified
          ? 'נתיבי הקפאה/הרשמה אוטומטית מלאים דורשים אימות הרשאות מול Arbox — עד אז בקשות מועברות לאישור מנהל.'
          : null,
    },
    {
      id: 'grow' as const,
      name: 'Grow (תשלומים)',
      role: 'בירור סטטוס תשלום וקישורי סליקה',
      keyConfigured: growKeyConfigured,
      connectionVerified: false,
      dataFetchedSuccessfully: false,
      businessActionVerified: false,
      statusSummary: 'לא מחובר — נדרש פיתוח חיבור ומפתחות Grow',
      lastVerifiedAt: null,
      blocker: 'אין כיום אינטגרציית Grow API פעילה. הבוט אינו מאמת חיובים לבד ומפנה בירורי תשלום לנציג.',
    },
    {
      id: 'morning' as const,
      name: 'Morning (חשבונית ירוקה)',
      role: 'איתור ושליחה מאובטחת של קבלות וחשבוניות',
      keyConfigured: morningKeyConfigured,
      connectionVerified: false,
      dataFetchedSuccessfully: false,
      businessActionVerified: false,
      statusSummary: 'לא מחובר — נדרש פיתוח חיבור ומפתחות Morning',
      lastVerifiedAt: null,
      blocker: 'אין כיום אינטגרציית Morning API פעילה. הבוט מציין זאת בכנות ומציע העברה לצוות.',
    },
  ];

  const checklist = [
    {
      id: 'chk_db',
      label: 'בסיס הנתונים (SQLite) תקין ונגיש',
      status: dbHealth.ok ? ('ready' as const) : ('attention' as const),
      detail: dbHealth.ok ? 'בדיקת שלמות עברה בהצלחה' : 'נדרשת בדיקה במסך ניטור וגיבויים',
      linkedView: 'monitoring',
    },
    {
      id: 'chk_pricing',
      label: 'מחירון רשמי מאומת ומדויק (410 / 385 / 360 / 335 / 450 / 50 ₪)',
      status: 'ready' as const,
      detail: 'מאומת אוטומטית בחבילת התרחישים (ללא המצאת הנחות או תנאים)',
      linkedView: 'knowledge',
    },
    {
      id: 'chk_managers',
      label: 'תשתית התראות לשני מנהלים מורשים (מספרים ממוסכים)',
      status: recipients.length >= 2 ? ('ready' as const) : ('attention' as const),
      detail: `מוגדרים ${recipients.length} נמעני מנהל מורשים במערכת`,
      linkedView: 'alerts',
    },
    {
      id: 'chk_bot',
      label: 'מצב הבוט האוטומטי',
      status: settings.isActive ? ('ready' as const) : ('pending' as const),
      detail: settings.isActive ? 'פעיל ומאזין להודעות בעת חיבור WhatsApp' : 'מושהה כרגע — הפעלה עם אישור מפורש',
      linkedView: 'bot_control',
    },
    {
      id: 'chk_wa',
      label: 'חיבור WhatsApp חי בסביבה הנוכחית',
      status: waConnected ? ('ready' as const) : ('pending' as const),
      detail: waConnected ? 'מחובר ומסוגל לקבל ולשלוח הודעות' : 'לא מחובר בסביבה זו (ברירת מחדל בטוחה לפני העלייה לאוויר)',
      linkedView: 'settings',
    },
    {
      id: 'chk_alerts_failed',
      label: 'תור התראות שנכשלו',
      status: alertCounts.failed === 0 ? ('ready' as const) : ('attention' as const),
      detail: alertCounts.failed === 0 ? 'אין התראות כושלות פתוחות' : `${alertCounts.failed} התראות דורשות בדיקה/שליחה חוזרת`,
      linkedView: 'alerts',
    },
    {
      id: 'chk_tasks_overdue',
      label: 'משימות צוות באיחור',
      status: overdueTasks === 0 ? ('ready' as const) : ('attention' as const),
      detail: overdueTasks === 0 ? 'אין משימות באיחור' : `${overdueTasks} משימות באיחור`,
      linkedView: 'tasks',
    },
  ];

  res.json({
    generatedAt: new Date().toISOString(),
    integrations,
    checklist,
    businessGoals: {
      existingMembersTarget: 200,
      existingMembersCurrent: customersTotal,
      newPayingMonthlyTarget: 15,
      newPayingMonthlyCurrent: newPayingMonth,
      note: 'אלה יעדים עסקיים למדידה בלבד — אינם מוצגים כתוצאות שהמערכת כבר השיגה.',
    },
    metrics: {
      activeConversations: convs.length,
      waitingConversations: waitingCount,
      openTasks,
      overdueTasks,
      failedAlerts: alertCounts.failed,
      pendingAlerts: alertCounts.pending,
      configuredManagerRecipients: recipients.length,
      leadsTotal,
      customersTotal,
    },
    capabilitiesSummary: getCapabilitiesSummary(),
  });
});

intelligenceLabRouter.get('/master-intelligence-status', labRateLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ...getMasterIntelligenceCapabilitiesSnapshot(),
    generatedAt: new Date().toISOString(),
  });
});

intelligenceLabRouter.get('/sales-intelligence', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawDays = Number(req.query.days ?? 30);
  const days = rawDays === 7 || rawDays === 30 || rawDays === 90 || rawDays === 365 ? rawDays : 30;
  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const staleCutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  let newLeads = 0;
  let verifiedConversions = 0;
  let leadPipelineCounts: Record<string, number> = {};
  const dailyMap = new Map<string, { leads: number; inquiries: number }>();

  if (tableExistsLocal('leads')) {
    const leadCols = db.prepare('PRAGMA table_info(leads)').all() as Array<{ name: string }>;
    const hasPipelineStage = leadCols.some((c) => c.name === 'pipeline_stage');

    const totalRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM leads WHERE created_at >= ?')
      .get(sinceIso) as { cnt: number };
    newLeads = totalRow.cnt;

    const convRow = hasPipelineStage
      ? (db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM leads WHERE (status = 'converted' OR pipeline_stage = 'joined') AND updated_at >= ?"
          )
          .get(sinceIso) as { cnt: number })
      : (db
          .prepare("SELECT COUNT(*) AS cnt FROM leads WHERE status = 'converted' AND updated_at >= ?")
          .get(sinceIso) as { cnt: number });
    verifiedConversions = convRow.cnt;

    const stageRows = (
      hasPipelineStage
        ? db
            .prepare(
              `SELECT COALESCE(NULLIF(pipeline_stage, ''), status) AS stage, COUNT(*) AS cnt
               FROM leads WHERE created_at >= ? GROUP BY stage`
            )
            .all(sinceIso)
        : db
            .prepare('SELECT status AS stage, COUNT(*) AS cnt FROM leads WHERE created_at >= ? GROUP BY status')
            .all(sinceIso)
    ) as Array<{ stage: string; cnt: number }>;
    for (const r of stageRows) {
      leadPipelineCounts[r.stage || 'new'] = r.cnt;
    }

    const leadDays = db
      .prepare(
        `SELECT SUBSTR(created_at, 1, 10) AS d, COUNT(*) AS cnt
         FROM leads WHERE created_at >= ? GROUP BY d ORDER BY d ASC LIMIT 31`
      )
      .all(sinceIso) as Array<{ d: string; cnt: number }>;
    for (const r of leadDays) {
      const cur = dailyMap.get(r.d) ?? { leads: 0, inquiries: 0 };
      cur.leads = r.cnt;
      dailyMap.set(r.d, cur);
    }
  }

  let activeInquiries = 0;
  let awaitingCustomerReplyCount = 0;
  if (tableExistsLocal('messages')) {
    const inqRow = db
      .prepare(
        "SELECT COUNT(DISTINCT conversation_id) AS cnt FROM messages WHERE sender_type = 'trainee' AND created_at >= ?"
      )
      .get(sinceIso) as { cnt: number };
    activeInquiries = inqRow.cnt;

    const inqDays = db
      .prepare(
        `SELECT SUBSTR(created_at, 1, 10) AS d, COUNT(DISTINCT conversation_id) AS cnt
         FROM messages WHERE sender_type = 'trainee' AND created_at >= ? GROUP BY d ORDER BY d ASC LIMIT 31`
      )
      .all(sinceIso) as Array<{ d: string; cnt: number }>;
    for (const r of inqDays) {
      const cur = dailyMap.get(r.d) ?? { leads: 0, inquiries: 0 };
      cur.inquiries = r.cnt;
      dailyMap.set(r.d, cur);
    }

    // Conversations where the last message was from the bot >24h ago with no customer reply since
    const dropRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM (
           SELECT m.conversation_id, m.sender_type, m.created_at
           FROM messages m
           INNER JOIN (
             SELECT conversation_id, MAX(rowid) AS max_rid FROM messages GROUP BY conversation_id
           ) latest ON latest.max_rid = m.rowid
           WHERE m.sender_type = 'bot' AND m.created_at >= ? AND m.created_at <= ?
         )`
      )
      .get(sinceIso, staleCutoffIso) as { cnt: number };
    awaitingCustomerReplyCount = dropRow.cnt;
  }

  let trialSessionsRequested = 0;
  if (tableExistsLocal('trial_sessions')) {
    const tRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM trial_sessions WHERE created_at >= ?')
      .get(sinceIso) as { cnt: number };
    trialSessionsRequested = tRow.cnt;
  }

  let humanHandoffs = 0;
  if (tableExistsLocal('handoff_alerts')) {
    const hRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM handoff_alerts WHERE created_at >= ?')
      .get(sinceIso) as { cnt: number };
    humanHandoffs = hRow.cnt;
  }

  // Strictly aggregated counters from conversation_state (ZERO raw phone numbers or personal text!)
  let trialLinksSent = 0;
  const salesStageCounts: Record<string, number> = {};
  const objectionCounts: Record<string, number> = {};
  let statesScanned = 0;
  let needsAttentionCount = 0;

  if (tableExistsLocal('conversation_state')) {
    const stateRows = db
      .prepare('SELECT context_json, awaiting_handoff_confirm FROM conversation_state WHERE updated_at >= ?')
      .all(sinceIso) as Array<{ context_json: string | null; awaiting_handoff_confirm: number }>;
    statesScanned = stateRows.length;

    for (const row of stateRows) {
      if (row.awaiting_handoff_confirm) needsAttentionCount += 1;
      if (!row.context_json) continue;
      try {
        const ctx = JSON.parse(row.context_json) as {
          trialLinkSent?: boolean;
          salesStage?: string;
          objectionsRaised?: string[];
        };
        if (ctx.trialLinkSent) trialLinksSent += 1;
        const st = ctx.salesStage || 'initial_interest';
        salesStageCounts[st] = (salesStageCounts[st] ?? 0) + 1;
        for (const obj of ctx.objectionsRaised ?? []) {
          if (typeof obj === 'string' && obj.trim()) {
            objectionCounts[obj] = (objectionCounts[obj] ?? 0) + 1;
          }
        }
      } catch {
        // ignore malformed JSON row safely
      }
    }
  }

  const topObjections = Object.entries(objectionCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([key, count]) => ({ key, count }));

  // Controlled read-only improvement suggestions (NEVER mutate prices/policy/KB automatically!)
  const suggestions: Array<{ id: string; title: string; detail: string; kind: 'objection' | 'funnel' | 'integration' }> = [];
  if ((objectionCounts.too_expensive ?? 0) >= 2) {
    suggestions.push({
      id: 'sug_price',
      kind: 'objection',
      title: 'התנגדות מחיר חוזרת',
      detail: `זוהו ${objectionCounts.too_expensive} שיחות עם התנגדות "יקר לי" — שווה לבדוק האם הצגת העלות לכניסה בכרטיסייה (45 ₪) וההפרש בין המסלולים ברורים מספיק.`,
    });
  }
  if ((objectionCounts.consistency_doubt ?? 0) >= 2 || (objectionCounts.fear_of_commitment ?? 0) >= 2) {
    suggestions.push({
      id: 'sug_commit',
      kind: 'objection',
      title: 'חשש מהתחייבות והתמדה',
      detail: 'כדאי לחדד במאגר הידע את ההסבר על המסלול החודשי הגמיש (410 ₪) וכרטיסיית 10 הכניסות (450 ₪, תוקף 3 חודשים).',
    });
  }
  if (awaitingCustomerReplyCount >= 3) {
    suggestions.push({
      id: 'sug_dropoff',
      kind: 'funnel',
      title: 'שיחות ללא תגובה אחרי הודעת הבוט',
      detail: `${awaitingCustomerReplyCount} שיחות נעצרו מעל 24 שעות לאחר תשובת הבוט — מומלץ לעבור עליהן ידנית ולוודא שהמענה לא היה ארוך מדי.`,
    });
  }
  suggestions.push({
    id: 'sug_grow',
    kind: 'integration',
    title: 'חיבור לאימות תשלומים אמיתי (Grow)',
    detail: 'אימות תשלום בפועל אינו מחובר עדיין — ולכן המערכת מפרידה בכנות בין שליחת קישור לבין תשלום מאומת.',
  });

  const dailyTrend = Array.from(dailyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-14)
    .map(([date, vals]) => ({ date, leads: vals.leads, inquiries: vals.inquiries }));

  const growConnected = Boolean(process.env.GROW_API_KEY?.trim());

  // --- Enriched BI Insights (strictly read-only, zero auto-migration, zero raw PII!) ---
  const customFromRaw = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}/.test(req.query.from) ? req.query.from : null;
  const customToRaw = typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}/.test(req.query.to) ? req.query.to : null;
  const sourceFilter = typeof req.query.source === 'string' && req.query.source.trim() ? req.query.source.trim() : 'all';
  const goalFilter = typeof req.query.goal === 'string' && req.query.goal.trim() ? req.query.goal.trim() : 'all';
  const planTypeFilter = typeof req.query.planType === 'string' && req.query.planType.trim() ? req.query.planType.trim() : 'all';
  const dealStatusFilter = typeof req.query.dealStatus === 'string' && req.query.dealStatus.trim() ? req.query.dealStatus.trim() : 'all';
  const rawOrigin = typeof req.query.dataOrigin === 'string' ? req.query.dataOrigin : 'production';
  const dataOrigin: DataOrigin = rawOrigin === 'test' || rawOrigin === 'simulated' ? rawOrigin : 'production';

  const biSinceIso = customFromRaw ? `${customFromRaw.slice(0, 10)}T00:00:00.000Z` : sinceIso;
  const biUntilIso = customToRaw ? `${customToRaw.slice(0, 10)}T23:59:59.999Z` : new Date().toISOString();

  const goalCounts: Record<string, number> = {};
  const sourceCounts: Record<string, number> = {};
  const driverCounts: Record<string, number> = {};
  const chosenPlanCounts: Record<string, number> = {};
  const lostReasonCounts: Record<string, number> = {};
  const weeklyMap = new Map<string, { leads: number; inquiries: number }>();

  let dealsWithoutReasonCount = 0;
  let dealsWithoutSourceCount = 0;
  let incompleteInfoConversationsCount = 0;
  let avgTimeToConversionHours: number | null = null;
  const biMigrated = isBusinessIntelligenceMigrated(db);

  // Aggregate weekly trend from dailyMap
  for (const [dateStr, vals] of dailyMap.entries()) {
    const dt = new Date(`${dateStr}T00:00:00.000Z`);
    if (Number.isFinite(dt.getTime())) {
      const jan1 = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
      const wk = Math.ceil(((dt.getTime() - jan1.getTime()) / 86_400_000 + jan1.getUTCDay() + 1) / 7);
      const key = `${dt.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
      const cur = weeklyMap.get(key) ?? { leads: 0, inquiries: 0 };
      cur.leads += vals.leads;
      cur.inquiries += vals.inquiries;
      weeklyMap.set(key, cur);
    }
  }

  // Strictly read-only scan of up to 80 recent conversations to compute real motivation/attribution/lost-lead aggregates
  if (dataOrigin === 'production' && tableExistsLocal('conversations') && tableExistsLocal('messages')) {
    const convRows = db
      .prepare(
        `SELECT id, created_at, last_message_at FROM conversations
         WHERE COALESCE(last_message_at, created_at) >= ? AND COALESCE(last_message_at, created_at) <= ?
         ORDER BY COALESCE(last_message_at, created_at) DESC LIMIT 80`
      )
      .all(biSinceIso, biUntilIso) as Array<{ id: string; created_at: string; last_message_at: string | null }>;

    const msgStmt = db.prepare(
      `SELECT id, direction, sender_type, content, created_at FROM messages
       WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 40`
    );
    const leadConvStmt = tableExistsLocal('leads')
      ? db.prepare('SELECT source, status, created_at, updated_at FROM leads WHERE conversation_id = ? LIMIT 1')
      : null;

    const convDurationsHours: number[] = [];

    for (const c of convRows) {
      const msgs = (
        msgStmt.all(c.id) as Array<{
          id: string;
          direction: 'inbound' | 'outbound';
          sender_type: 'trainee' | 'bot' | 'trainer';
          content: string;
          created_at: string;
        }>
      ).map((m) => ({
        id: m.id,
        direction: m.direction,
        senderType: m.sender_type,
        content: m.content,
        createdAt: m.created_at,
      }));
      if (msgs.length === 0) continue;

      const leadRow = leadConvStmt
        ? (leadConvStmt.get(c.id) as { source: string; status: string; created_at: string; updated_at: string } | undefined)
        : undefined;
      const converted = leadRow?.status === 'converted';

      const motivation = extractCustomerMotivation(msgs);
      const attribution = extractSalesAttribution({
        messages: msgs,
        motivation,
        knownLeadSource: leadRow?.source ?? null,
      });

      if (sourceFilter !== 'all' && attribution.firstTouch.category !== sourceFilter) continue;
      if (goalFilter !== 'all' && motivation.primaryGoal.category !== goalFilter) continue;
      if (dealStatusFilter === 'verified' && !converted) continue;
      if (dealStatusFilter === 'open' && converted) continue;

      for (const g of motivation.goals) {
        if (g.status !== 'unknown') {
          goalCounts[g.category] = (goalCounts[g.category] ?? 0) + 1;
        }
      }
      sourceCounts[attribution.firstTouch.category] = (sourceCounts[attribution.firstTouch.category] ?? 0) + 1;
      for (const d of attribution.decisionDrivers) {
        if (d.status !== 'unknown') {
          driverCounts[d.category] = (driverCounts[d.category] ?? 0) + 1;
        }
      }
      if (!attribution.reasonKnown || !attribution.sourceKnown) {
        incompleteInfoConversationsCount += 1;
      }
      if (converted) {
        if (!attribution.reasonKnown) dealsWithoutReasonCount += 1;
        if (!attribution.sourceKnown) dealsWithoutSourceCount += 1;
        if (leadRow) {
          const startMs = Date.parse(leadRow.created_at);
          const endMs = Date.parse(leadRow.updated_at);
          if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
            convDurationsHours.push((endMs - startMs) / 3_600_000);
          }
        }
      } else {
        const journey = reconstructCustomerJourney({ messages: msgs });
        const lost = assessLostLead({ messages: msgs, journey, converted: false });
        if (lost.isLost) {
          lostReasonCounts[lost.reason] = (lostReasonCounts[lost.reason] ?? 0) + 1;
        }
      }
    }

    if (convDurationsHours.length > 0) {
      avgTimeToConversionHours = Number(
        (convDurationsHours.reduce((a, b) => a + b, 0) / convDurationsHours.length).toFixed(1)
      );
    }
  }

  // Also include persisted BI deals ONLY when migrated & matching requested dataOrigin
  let verifiedDealsFromBiTable = 0;
  if (biMigrated) {
    const dealRows = db
      .prepare(
        `SELECT plan_name, main_motivation_category, first_touch_category, verification_status
         FROM bi_deal_summaries
         WHERE created_at >= ? AND created_at <= ? AND data_origin = ?`
      )
      .all(biSinceIso, biUntilIso, dataOrigin) as Array<{
      plan_name: string;
      main_motivation_category: string;
      first_touch_category: string;
      verification_status: string;
    }>;
    for (const d of dealRows) {
      if (planTypeFilter !== 'all' && !d.plan_name.toLowerCase().includes(planTypeFilter.toLowerCase())) continue;
      if (sourceFilter !== 'all' && d.first_touch_category !== sourceFilter) continue;
      if (goalFilter !== 'all' && d.main_motivation_category !== goalFilter) continue;
      if (d.verification_status === 'verified') {
        verifiedDealsFromBiTable += 1;
        chosenPlanCounts[d.plan_name] = (chosenPlanCounts[d.plan_name] ?? 0) + 1;
        if (d.main_motivation_category === 'unknown') dealsWithoutReasonCount += 1;
        if (d.first_touch_category === 'unknown') dealsWithoutSourceCount += 1;
      }
    }
  }

  const effectiveLeads = dataOrigin === 'production' ? newLeads : 0;
  const effectiveConversions = dataOrigin === 'production' ? verifiedConversions + verifiedDealsFromBiTable : verifiedDealsFromBiTable;
  const conversionRatePct =
    effectiveLeads > 0 ? Number(((effectiveConversions / effectiveLeads) * 100).toFixed(1)) : null;

  res.json({
    days,
    sinceIso: biSinceIso,
    untilIso: biUntilIso,
    generatedAt: new Date().toISOString(),
    dataOrigin,
    filters: {
      source: sourceFilter,
      goal: goalFilter,
      planType: planTypeFilter,
      dealStatus: dealStatusFilter,
      from: customFromRaw,
      to: customToRaw,
    },
    dataHonestyNote:
      'הנתונים מבוססים על טבלאות קיימות ומאומתות בלבד. לא מוצגים אומדנים או נתוני בדיקה כעסקאות אמת, ואין חשיפה של מספרי טלפון או מידע אישי.',
    funnel: {
      newLeads: effectiveLeads,
      activeInquiries: dataOrigin === 'production' ? activeInquiries : 0,
      trialSessionsRequested: dataOrigin === 'production' ? trialSessionsRequested : 0,
      trialLinksSent: dataOrigin === 'production' ? trialLinksSent : 0,
      verifiedPayments: growConnected ? 0 : null,
      verifiedPaymentsStatus: growConnected ? 'pending_sync' : 'not_connected',
      verifiedConversions: effectiveConversions,
      humanHandoffs: dataOrigin === 'production' ? humanHandoffs : 0,
      awaitingCustomerReplyCount: dataOrigin === 'production' ? awaitingCustomerReplyCount : 0,
      needsAttentionCount: dataOrigin === 'production' ? needsAttentionCount : 0,
    },
    statesScanned,
    leadPipelineCounts,
    salesStageCounts,
    topObjections,
    dailyTrend,
    suggestions,
    biInsights: {
      biMigrated,
      conversionRatePct,
      avgTimeToConversionHours,
      dealsWithoutReasonCount,
      dealsWithoutSourceCount,
      incompleteInfoConversationsCount,
      commonGoals: Object.entries(goalCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([key, count]) => ({
          key,
          labelHe: MOTIVATION_GOAL_LABELS_HE[key as MotivationGoalCategory] ?? key,
          count,
        })),
      arrivalSources: Object.entries(sourceCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([key, count]) => ({
          key,
          labelHe: ATTRIBUTION_LABELS_HE[key as AttributionCategory] ?? key,
          count,
        })),
      decisionDrivers: Object.entries(driverCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([key, count]) => ({
          key,
          labelHe: ATTRIBUTION_LABELS_HE[key as AttributionCategory] ?? key,
          count,
        })),
      chosenPlans: Object.entries(chosenPlanCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([plan, count]) => ({ plan, count })),
      lostLeadReasons: Object.entries(lostReasonCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([reason, count]) => ({ reason, count })),
      weeklyTrend: Array.from(weeklyMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-12)
        .map(([week, vals]) => ({ week, leads: vals.leads, inquiries: vals.inquiries })),
    },
  });
});

intelligenceLabRouter.get('/service-intelligence', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawDays = Number(req.query.days ?? 30);
  const days = rawDays === 7 || rawDays === 30 || rawDays === 90 || rawDays === 365 ? rawDays : 30;
  const categoryFilter = typeof req.query.category === 'string' && req.query.category.trim() ? req.query.category.trim() : 'all';
  const statusFilter = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim() : 'all';
  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const nowMs = Date.now();

  let openTickets = 0;
  let urgentTickets = 0;
  let escalatedToManager = 0;
  let waitingHandling = 0;
  let waitingCustomer = 0;
  let verifiedResolved = 0;
  let unclosedEscalations = 0;
  let repeatCustomerCount = 0;
  let avgWaitHours: number | null = null;
  let freezePending = 0;
  let privacyOpen = 0;
  let dbWarning: string | null = null;

  const categoryCounts: Record<string, number> = {};
  const statusCounts: Record<string, number> = {};
  const urgencyCounts: Record<string, number> = {};
  const handoffReasons: Record<string, number> = {};
  const customerTicketMap = new Map<string, number>();
  const ticketSummaries: Array<{
    ticketCode: string;
    customerRef: string;
    category: string;
    urgency: string;
    status: string;
    subject: string;
    waitHours: number;
    hasVerifiedResolution: boolean;
    needsManager: boolean;
    updatedAt: string;
  }> = [];

  try {
    if (tableExistsLocal('service_tickets')) {
      const clauses: string[] = ['created_at >= ?'];
      const args: unknown[] = [sinceIso];
      if (categoryFilter !== 'all') {
        clauses.push('category = ?');
        args.push(categoryFilter);
      }
      if (statusFilter !== 'all') {
        clauses.push('status = ?');
        args.push(statusFilter);
      }

      const rows = db
        .prepare(
          `SELECT ticket_code, customer_phone, category, subject, urgency, status, resolved_at, created_at, updated_at
           FROM service_tickets
           WHERE ${clauses.join(' AND ')}
           ORDER BY updated_at DESC, id DESC
           LIMIT 300`
        )
        .all(...args) as Array<{
        ticket_code: string;
        customer_phone: string;
        category: string;
        subject: string;
        urgency: string;
        status: string;
        resolved_at: string | null;
        created_at: string;
        updated_at: string;
      }>;

      const waitSamples: number[] = [];
      for (const r of rows) {
        const isClosedVerified = Boolean(r.resolved_at) && (r.status === 'resolved' || r.status === 'closed');
        const isOpen = r.status !== 'resolved' && r.status !== 'closed';

        categoryCounts[r.category || 'general'] = (categoryCounts[r.category || 'general'] ?? 0) + 1;
        statusCounts[r.status || 'new'] = (statusCounts[r.status || 'new'] ?? 0) + 1;
        urgencyCounts[r.urgency || 'medium'] = (urgencyCounts[r.urgency || 'medium'] ?? 0) + 1;

        const phoneHash = `לקוח-${crypto.createHash('sha256').update(String(r.customer_phone || '')).digest('hex').slice(0, 6)}`;
        customerTicketMap.set(phoneHash, (customerTicketMap.get(phoneHash) ?? 0) + 1);

        const createdMs = Date.parse(r.created_at);
        const endMs = isClosedVerified && r.resolved_at ? Date.parse(r.resolved_at) : nowMs;
        const waitHrs = Number.isFinite(createdMs) && Number.isFinite(endMs)
          ? Math.max(0, Number(((endMs - createdMs) / 3_600_000).toFixed(1)))
          : 0;
        waitSamples.push(waitHrs);

        if (isClosedVerified) {
          verifiedResolved += 1;
        } else {
          openTickets += 1;
          if (r.urgency === 'critical' || r.urgency === 'high') urgentTickets += 1;
          if (r.status === 'waiting_manager') {
            escalatedToManager += 1;
            unclosedEscalations += 1;
          }
          if (r.status === 'new' || r.status === 'in_progress') waitingHandling += 1;
          if (r.status === 'waiting_customer') waitingCustomer += 1;
          if (r.category === 'privacy_request') privacyOpen += 1;
          if (r.urgency === 'critical' || r.status === 'waiting_manager' || r.category === 'manager_request') {
            handoffReasons[r.category] = (handoffReasons[r.category] ?? 0) + 1;
          }
        }

        if (isOpen && ticketSummaries.length < 15) {
          ticketSummaries.push({
            ticketCode: r.ticket_code,
            customerRef: phoneHash,
            category: r.category,
            urgency: r.urgency,
            status: r.status,
            subject: String(r.subject || '').slice(0, 90),
            waitHours: waitHrs,
            hasVerifiedResolution: isClosedVerified,
            needsManager: r.status === 'waiting_manager' || r.urgency === 'critical' || r.category === 'manager_request',
            updatedAt: r.updated_at,
          });
        }
      }

      if (waitSamples.length > 0) {
        avgWaitHours = Number((waitSamples.reduce((a, b) => a + b, 0) / waitSamples.length).toFixed(1));
      }
      for (const cnt of customerTicketMap.values()) {
        if (cnt >= 2) repeatCustomerCount += 1;
      }
    }

    if (tableExistsLocal('handoff_alerts')) {
      const hRow = db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN resolved_at IS NULL THEN 1 ELSE 0 END), 0) AS unresolved_cnt,
             COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_cnt
           FROM handoff_alerts
           WHERE created_at >= ?`
        )
        .get(sinceIso) as { unresolved_cnt: number; failed_cnt: number };
      unclosedEscalations += hRow.unresolved_cnt;
      if (hRow.failed_cnt > 0) {
        handoffReasons.alert_delivery_failed = hRow.failed_cnt;
      }
    }

    if (tableExistsLocal('membership_freeze_requests')) {
      const fRow = db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM membership_freeze_requests WHERE status IN ('pending', 'pending_approval', 'draft')"
        )
        .get() as { cnt: number };
      freezePending = fRow.cnt;
    }
  } catch (err) {
    dbWarning = 'חלק מנתוני השירות לא נטענו במלואם עקב תקלת קריאה זמנית.';
  }

  const topRecurringIssues = Object.entries(categoryCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([key, count]) => ({ key, count }));

  const commonHandoffReasons = Object.entries(handoffReasons)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([key, count]) => ({ key, count }));

  const suggestions: Array<{
    id: string;
    kind: 'recurring' | 'sla' | 'integration' | 'privacy';
    title: string;
    detail: string;
  }> = [];

  if ((categoryCounts.payment_issue ?? 0) >= 2) {
    suggestions.push({
      id: 'srv_pay',
      kind: 'recurring',
      title: 'פניות תשלום חוזרות',
      detail: `נרשמו ${categoryCounts.payment_issue} פניות תשלום בטווח זה — חיבור מאומת ל-Grow יאפשר להפחית בדיקות ידניות.`,
    });
  }
  if (unclosedEscalations >= 2) {
    suggestions.push({
      id: 'srv_loop',
      kind: 'sla',
      title: 'פניות שהועברו וטרם נסגרו',
      detail: `${unclosedEscalations} פניות/התראות העברה פתוחות ללא סגירה מאומתת — מומלץ לוודא סגירת מעגל מול הלקוחות.`,
    });
  }
  if (privacyOpen > 0) {
    suggestions.push({
      id: 'srv_privacy',
      kind: 'privacy',
      title: 'בקשות פרטיות פתוחות',
      detail: `יש ${privacyOpen} בקשות פרטיות שממתינות לאימות זהות וטיפול אנושי מאושר.`,
    });
  }
  suggestions.push({
    id: 'srv_readonly',
    kind: 'integration',
    title: 'סטטוס חיבורים חיצוניים',
    detail: 'אימות תשלום חי (Grow), הפקת קבלות (Morning) ופעולות כתיבה ב-Arbox אינם מחוברים כרגע — ולכן פניות אלו מועברות בבטחה לנציג.',
  });

  res.json({
    days,
    categoryFilter,
    statusFilter,
    sinceIso,
    generatedAt: new Date().toISOString(),
    dbWarning,
    dataHonestyNote:
      'פנייה נחשבת פתורה אך ורק אם קיים עבורה אירוע סגירה מאומת (resolved_at). העברה לנציג אינה מוצגת כפתרון, ואין חשיפה של מספרי טלפון גולמיים.',
    summary: {
      openTickets,
      urgentTickets,
      escalatedToManager,
      waitingHandling,
      waitingCustomer,
      verifiedResolved,
      unclosedEscalations,
      repeatCustomerCount,
      avgWaitHours,
      freezePending,
      privacyOpen,
    },
    categoryCounts,
    statusCounts,
    urgencyCounts,
    topRecurringIssues,
    commonHandoffReasons,
    ticketSummaries,
    suggestions,
  });
});

// --- Read-Only Decision Center (Master Autonomy & Decision Engine) ---

intelligenceLabRouter.get('/decision-center', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawDays = Number(req.query.days ?? 30);
  const days = rawDays === 7 || rawDays === 30 || rawDays === 90 || rawDays === 365 ? rawDays : 30;
  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const stuckCutoffMs = Date.now() - 24 * 60 * 60 * 1000;

  let dbWarning: string | null = null;
  const pendingApprovals: Array<{
    id: string;
    kind: 'freeze_request' | 'service_ticket';
    customerRef: string;
    reasonHe: string;
    riskLevel: 'high' | 'critical';
    status: string;
    createdAt: string;
  }> = [];
  const stuckProcesses: Array<{
    id: string;
    customerRef: string;
    category: string;
    waitHours: number;
    status: string;
    nextActor: string;
  }> = [];
  const failedActions: Array<{
    id: string;
    source: string;
    detail: string;
    createdAt: string;
  }> = [];
  const handoffDecisions: Array<{
    id: string;
    kind: string;
    status: string;
    hasVerifiedResolution: boolean;
    reasonHe: string;
    createdAt: string;
  }> = [];
  const anomalySummary = {
    blockedDuplicates: 0,
    blockedUnauthorized: 0,
    unusualRequests: 0,
  };

  const wa = whatsappManager.getState();
  const gemini = getGeminiHealthState();
  const arbox = arboxService.getStatusSummary();
  const dbHealth = getDatabaseHealthInfo();
  const alertCounts = countManagerAlertQueueByStatus();

  try {
    if (tableExistsLocal('membership_freeze_requests')) {
      const fRows = db
        .prepare(
          `SELECT request_code, customer_phone, status, reason, created_at
           FROM membership_freeze_requests
           WHERE status IN ('pending', 'pending_approval', 'approved_pending_manual_action', 'needs_review')
           ORDER BY created_at DESC LIMIT 20`
        )
        .all() as Array<{
        request_code: string;
        customer_phone: string;
        status: string;
        reason: string | null;
        created_at: string;
      }>;
      for (const f of fRows) {
        const ref = `לקוח-${crypto.createHash('sha256').update(String(f.customer_phone || '')).digest('hex').slice(0, 6)}`;
        pendingApprovals.push({
          id: f.request_code,
          kind: 'freeze_request',
          customerRef: ref,
          reasonHe: sanitizeLogText(f.reason || 'בקשת הקפאה/שינוי מנוי ממתינה לאישור מנהל'),
          riskLevel: 'high',
          status: f.status,
          createdAt: f.created_at,
        });
        const createdMs = Date.parse(f.created_at);
        if (Number.isFinite(createdMs) && createdMs < stuckCutoffMs) {
          stuckProcesses.push({
            id: f.request_code,
            customerRef: ref,
            category: 'freeze_request',
            waitHours: Math.max(1, Number(((Date.now() - createdMs) / 3_600_000).toFixed(1))),
            status: f.status,
            nextActor: 'manager',
          });
        }
      }
    }

    if (tableExistsLocal('service_tickets')) {
      const tRows = db
        .prepare(
          `SELECT ticket_code, customer_phone, category, urgency, status, subject, resolved_at, created_at
           FROM service_tickets
           WHERE created_at >= ? AND status NOT IN ('resolved', 'closed')
           ORDER BY created_at DESC LIMIT 30`
        )
        .all(sinceIso) as Array<{
        ticket_code: string;
        customer_phone: string;
        category: string;
        urgency: string;
        status: string;
        subject: string | null;
        resolved_at: string | null;
        created_at: string;
      }>;
      for (const t of tRows) {
        const ref = `לקוח-${crypto.createHash('sha256').update(String(t.customer_phone || '')).digest('hex').slice(0, 6)}`;
        if (t.status === 'waiting_manager' || t.category === 'cancellation_request' || t.category === 'privacy_request') {
          pendingApprovals.push({
            id: t.ticket_code,
            kind: 'service_ticket',
            customerRef: ref,
            reasonHe: sanitizeLogText(t.subject || t.category),
            riskLevel: t.category === 'privacy_request' || t.category === 'cancellation_request' ? 'critical' : 'high',
            status: t.status,
            createdAt: t.created_at,
          });
        }
        const createdMs = Date.parse(t.created_at);
        if (Number.isFinite(createdMs) && createdMs < stuckCutoffMs) {
          stuckProcesses.push({
            id: t.ticket_code,
            customerRef: ref,
            category: t.category,
            waitHours: Math.max(1, Number(((Date.now() - createdMs) / 3_600_000).toFixed(1))),
            status: t.status,
            nextActor: t.status === 'waiting_customer' ? 'customer' : 'manager',
          });
        }
      }
    }

    if (tableExistsLocal('handoff_alerts')) {
      const hRows = db
        .prepare(
          `SELECT request_key, kind, status, resolved_at, created_at
           FROM handoff_alerts
           WHERE created_at >= ?
           ORDER BY created_at DESC LIMIT 20`
        )
        .all(sinceIso) as Array<{
        request_key: string;
        kind: string;
        status: string;
        resolved_at: string | null;
        created_at: string;
      }>;
      for (const h of hRows) {
        handoffDecisions.push({
          id: h.request_key,
          kind: h.kind,
          status: h.status,
          hasVerifiedResolution: Boolean(h.resolved_at),
          reasonHe: h.resolved_at
            ? 'נסגר באופן מאומת לאחר טיפול.'
            : 'הועבר לנציג/מנהל — טרם נסגר באופן מאומת.',
          createdAt: h.created_at,
        });
        if (h.status === 'failed') {
          failedActions.push({
            id: h.request_key,
            source: 'handoff_alerts',
            detail: 'שליחת התראת העברה נכשלה ונדרש מעקב ידני.',
            createdAt: h.created_at,
          });
        }
      }
    }

    if (tableExistsLocal('activity_logs')) {
      const aRows = db
        .prepare(
          `SELECT id, category, title, level, created_at
           FROM activity_logs
           WHERE created_at >= ? AND (level IN ('error', 'warning') OR category = 'error')
           ORDER BY created_at DESC LIMIT 25`
        )
        .all(sinceIso) as Array<{
        id: number;
        category: string;
        title: string;
        level: string;
        created_at: string;
      }>;
      for (const a of aRows) {
        const cleanTitle = sanitizeLogText(a.title || '');
        if (/כפול|duplicate|idempot/i.test(cleanTitle)) anomalySummary.blockedDuplicates += 1;
        if (/הרשאה|unauthorized|injection|blocked/i.test(cleanTitle)) anomalySummary.blockedUnauthorized += 1;
        if (/חריג|anomaly|הזרק|הרשאה|כפול/i.test(cleanTitle)) anomalySummary.unusualRequests += 1;
        if (a.level === 'error') {
          failedActions.push({
            id: `log-${a.id}`,
            source: a.category || 'system',
            detail: cleanTitle,
            createdAt: a.created_at,
          });
        }
      }
    }
  } catch {
    dbWarning = 'חלק מנתוני מרכז ההחלטות לא נטענו במלואם עקב תקלת קריאה זמנית.';
  }

  const integrations = buildIntegrationRegistry({
    whatsapp: {
      hasSavedSession: wa.hasSavedSession,
      connected: wa.status === 'connected' && wa.isSocketOpen,
      lastEventAt: wa.lastEventAt ?? null,
      lastError: wa.lastError ?? null,
      hasSentAlert: alertCounts.sent > 0,
    },
    gemini: {
      configured: gemini.configured,
      inCooldown: gemini.inCooldown,
      persistentFailureActive: gemini.persistentFailureActive,
      totalRequests: gemini.totalRequests,
      totalFailures: gemini.totalFailures,
      lastError: gemini.lastErrorMessage ?? null,
    },
    arbox: {
      hasApiKey: arbox.config.hasApiKey,
      connected: arbox.connectionStatus === 'connected',
      isDataFresh: arbox.isDataFresh,
      syncedSessionsCount: arbox.syncedSessionsCount,
      lastSyncAt: arbox.lastSyncAt ?? null,
      holdsWriteEnabled: Boolean(
        process.env.ARBOX_HOLDS_CREATE_PATH?.trim() &&
          process.env.ARBOX_HOLDS_CANCEL_PATH?.trim() &&
          arbox.connectionStatus === 'connected'
      ),
    },
    growConfigured: Boolean(process.env.GROW_API_KEY?.trim()),
    morningConfigured: Boolean(
      process.env.MORNING_API_KEY?.trim() || process.env.GREEN_INVOICE_KEY?.trim()
    ),
    dbOk: dbHealth.ok,
  });

  const disconnectedCount = integrations.filter((i) => !i.connected).length;
  const recommendations: Array<{ id: string; priority: 'high' | 'medium' | 'info'; titleHe: string; detailHe: string }> = [];

  if (pendingApprovals.length > 0) {
    recommendations.push({
      id: 'dc_approvals',
      priority: 'high',
      titleHe: 'אישורים ממתינים למנהל',
      detailHe: `יש ${pendingApprovals.length} בקשות רגישות שממתינות לאישור אנושי מפורש — לא בוצע שום שינוי אוטומטי.`,
    });
  }
  if (stuckProcesses.length > 0) {
    recommendations.push({
      id: 'dc_stuck',
      priority: 'high',
      titleHe: 'תהליכים פתוחים מעל 24 שעות',
      detailHe: `${stuckProcesses.length} תהליכים ממתינים ללא סגירה מאומתת — מומלץ לבדוק סטטוס ולסגור מעגל.`,
    });
  }
  if (failedActions.length > 0) {
    recommendations.push({
      id: 'dc_failed',
      priority: 'medium',
      titleHe: 'פעולות שנכשלו בטווח הנבחר',
      detailHe: `אותרו ${failedActions.length} תקלות/שגיאות — מומלץ לבדוק לפני ניסיון ביצוע חוזר (reconcile-first).`,
    });
  }
  if (disconnectedCount > 0) {
    recommendations.push({
      id: 'dc_integrations',
      priority: 'info',
      titleHe: 'אינטגרציות שלא אומתו בחיבור חי',
      detailHe: `${disconnectedCount} אינטגרציות אינן מחוברות בסביבה זו (למשל Grow/Morning). החלטות התלויות בהן נעצרות או מועברות לנציג.`,
    });
  }

  const permissionSummary = {
    autoAllowed: Object.values(ACTION_PERMISSION_MATRIX).filter((r) => r.tier === 'auto_allowed').length,
    systemVerified: Object.values(ACTION_PERMISSION_MATRIX).filter((r) => r.tier === 'system_verified').length,
    approvalRequired: Object.values(ACTION_PERMISSION_MATRIX).filter((r) => r.tier === 'approval_required').length,
  };

  // Read-only persistence snapshot (NEVER auto-migrates or writes to live DB!)
  const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
  const processTypeFilter = typeof req.query.processType === 'string' ? req.query.processType : 'all';
  const riskLevelFilter = typeof req.query.riskLevel === 'string' ? req.query.riskLevel : 'all';
  const persistenceMigrated = isAutonomyPersistenceMigrated(db);
  let persistence: ReturnType<DurableAutonomyStore['getDecisionCenterPersistenceSnapshot']> | null = null;
  if (persistenceMigrated) {
    try {
      const store = new DurableAutonomyStore(db);
      persistence = store.getDecisionCenterPersistenceSnapshot({
        days,
        status: statusFilter,
        processType: processTypeFilter,
        riskLevel: riskLevelFilter,
        limit: 30,
      });
    } catch {
      dbWarning = dbWarning || 'חלק מנתוני ההתמדה (Persistence) לא נטענו במלואם.';
    }
  }

  res.json({
    days,
    sinceIso,
    generatedAt: new Date().toISOString(),
    dbWarning,
    readOnlyGuardNote:
      'מרכז ההחלטות הוא לקריאה בלבד — אין ביצוע פעולות רגישות, כספיות או שינויי מדיניות ללא הרשאה ואישור מנהל מפורש. אין חשיפת טלפונים או סודות.',
    filters: {
      status: statusFilter,
      processType: processTypeFilter,
      riskLevel: riskLevelFilter,
    },
    persistenceMigrated,
    persistence,
    automationKillSwitchActive: isAutomationKillSwitchActive(),
    summary: {
      pendingApprovalsCount: pendingApprovals.length,
      stuckProcessesCount: stuckProcesses.length,
      failedActionsCount: failedActions.length,
      disconnectedIntegrationsCount: disconnectedCount,
      unclosedHandoffsCount: handoffDecisions.filter((h) => !h.hasVerifiedResolution).length,
      blockedDuplicates: anomalySummary.blockedDuplicates,
      blockedUnauthorized: anomalySummary.blockedUnauthorized,
      unusualRequests: anomalySummary.unusualRequests,
    },
    permissionSummary,
    integrations,
    pendingApprovals: pendingApprovals.slice(0, 15),
    stuckProcesses: stuckProcesses.slice(0, 15),
    failedActions: failedActions.slice(0, 12),
    handoffDecisions: handoffDecisions.slice(0, 12),
    recommendations,
  });
});

// --- Read-Only Manager Daily Intelligence (Part 9) ---

intelligenceLabRouter.get('/daily-intelligence', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawOrigin = typeof req.query.dataOrigin === 'string' ? req.query.dataOrigin : 'production';
  const dataOrigin: DataOrigin = rawOrigin === 'test' || rawOrigin === 'simulated' ? rawOrigin : 'production';
  const dateIso =
    typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : new Date().toISOString().slice(0, 10);
  const dayStart = `${dateIso}T00:00:00.000Z`;
  const dayEnd = `${dateIso}T23:59:59.999Z`;

  let verifiedDealsToday = 0;
  let dealsPendingVerificationCount = 0;
  let newLeadsToday = 0;
  let waitingReplyCount = 0;
  let openServiceProcessesCount = 0;
  let managerCallbackRequests = 0;
  let openFaultsCount = 0;
  let interruptedConversationsCount = 0;
  const reasonMap = new Map<string, number>();
  const goalMap = new Map<MotivationGoalCategory, number>();
  const objectionMap = new Map<string, number>();

  if (dataOrigin === 'production') {
    if (tableExistsLocal('leads')) {
      newLeadsToday = (
        db.prepare('SELECT COUNT(*) AS cnt FROM leads WHERE created_at >= ? AND created_at <= ?').get(dayStart, dayEnd) as { cnt: number }
      ).cnt;
      verifiedDealsToday = (
        db.prepare("SELECT COUNT(*) AS cnt FROM leads WHERE status = 'converted' AND updated_at >= ? AND updated_at <= ?").get(dayStart, dayEnd) as { cnt: number }
      ).cnt;
    }

    if (tableExistsLocal('membership_freeze_requests')) {
      openServiceProcessesCount += (
        db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM membership_freeze_requests WHERE status IN ('pending','pending_approval','approved_pending_manual_action','needs_review')"
          )
          .get() as { cnt: number }
      ).cnt;
    }
    if (tableExistsLocal('service_tickets')) {
      openServiceProcessesCount += (
        db
          .prepare("SELECT COUNT(*) AS cnt FROM service_tickets WHERE status NOT IN ('resolved','closed','cancelled')")
          .get() as { cnt: number }
      ).cnt;
    }

    if (tableExistsLocal('messages')) {
      const waitingRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM (
             SELECT m.conversation_id, m.direction
             FROM messages m
             INNER JOIN (SELECT conversation_id, MAX(rowid) AS max_rid FROM messages GROUP BY conversation_id) l
               ON l.max_rid = m.rowid
             WHERE m.direction = 'inbound'
           )`
        )
        .get() as { cnt: number };
      waitingReplyCount = waitingRow.cnt;
    }

    if (tableExistsLocal('conversation_state')) {
      const stRows = db
        .prepare('SELECT context_json, awaiting_handoff_confirm FROM conversation_state WHERE updated_at >= ?')
        .all(dayStart) as Array<{ context_json: string | null; awaiting_handoff_confirm: number }>;
      for (const r of stRows) {
        if (r.awaiting_handoff_confirm) managerCallbackRequests += 1;
        if (!r.context_json) continue;
        try {
          const ctx = JSON.parse(r.context_json) as { objectionsRaised?: string[] };
          for (const o of ctx.objectionsRaised ?? []) {
            objectionMap.set(o, (objectionMap.get(o) ?? 0) + 1);
          }
        } catch {
          // skip malformed row
        }
      }
    }

    if (tableExistsLocal('conversations') && tableExistsLocal('messages')) {
      const dayConvs = db
        .prepare(
          `SELECT id FROM conversations WHERE COALESCE(last_message_at, created_at) >= ? AND COALESCE(last_message_at, created_at) <= ? LIMIT 50`
        )
        .all(dayStart, dayEnd) as Array<{ id: string }>;
      const mStmt = db.prepare(
        'SELECT id, direction, sender_type, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 30'
      );
      for (const c of dayConvs) {
        const msgs = (
          mStmt.all(c.id) as Array<{
            id: string;
            direction: 'inbound' | 'outbound';
            sender_type: 'trainee' | 'bot' | 'trainer';
            content: string;
            created_at: string;
          }>
        ).map((m) => ({
          id: m.id,
          direction: m.direction,
          senderType: m.sender_type,
          content: m.content,
          createdAt: m.created_at,
        }));
        if (msgs.length === 0) continue;
        const mot = extractCustomerMotivation(msgs);
        if (mot.primaryGoal.status !== 'unknown') {
          goalMap.set(mot.primaryGoal.category, (goalMap.get(mot.primaryGoal.category) ?? 0) + 1);
        }
        const attr = extractSalesAttribution({ messages: msgs, motivation: mot });
        for (const d of attr.decisionDrivers) {
          if (d.status !== 'unknown') reasonMap.set(d.category, (reasonMap.get(d.category) ?? 0) + 1);
        }
        const journey = reconstructCustomerJourney({ messages: msgs });
        if (journey.isInterrupted) interruptedConversationsCount += 1;
      }
    }

    if (tableExistsLocal('activity_logs')) {
      openFaultsCount = (
        db.prepare("SELECT COUNT(*) AS cnt FROM activity_logs WHERE level = 'error' AND created_at >= ?").get(dayStart) as { cnt: number }
      ).cnt;
    }
  }

  if (isBusinessIntelligenceMigrated(db)) {
    verifiedDealsToday += (
      db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM bi_deal_summaries WHERE verification_status = 'verified' AND data_origin = ? AND created_at >= ? AND created_at <= ?"
        )
        .get(dataOrigin, dayStart, dayEnd) as { cnt: number }
    ).cnt;
    dealsPendingVerificationCount = (
      db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM bi_deal_summaries WHERE verification_status = 'pending_verification' AND data_origin = ?"
        )
        .get(dataOrigin) as { cnt: number }
    ).cnt;
  }

  const commonJoiningReasons = Array.from(reasonMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([key, count]) => ({
      key,
      labelHe: ATTRIBUTION_LABELS_HE[key as AttributionCategory] ?? key,
      count,
    }));

  const customerGoals = Array.from(goalMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([key, count]) => ({
      key,
      labelHe: MOTIVATION_GOAL_LABELS_HE[key] ?? key,
      count,
    }));

  const recurringObjections = Array.from(objectionMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([key, count]) => ({ key, count }));

  const narrativeSummaryHe = buildManagerDailyNarrative({
    verifiedDealsToday,
    topReasonLabelHe: commonJoiningReasons[0]?.labelHe ?? customerGoals[0]?.labelHe ?? null,
    newLeadsToday,
    nonProgressedCount: interruptedConversationsCount,
    openServiceProcessesCount,
  });

  res.json({
    dateIso,
    dataOrigin,
    verifiedDealsToday,
    newLeadsToday,
    waitingReplyCount,
    openServiceProcessesCount,
    dealsPendingVerificationCount,
    commonJoiningReasons,
    customerGoals,
    recurringObjections,
    managerCallbackRequests,
    openFaultsCount,
    interruptedConversationsCount,
    narrativeSummaryHe,
    honestyNoteHe: 'כל המספרים מחושבים בזמן אמת ממקור הנתונים המאומת בלבד — אין הצגת תחזיות או נתוני בדיקה כתוצאות בפועל.',
  });
});

// --- Read-Only Conversation Journey + Attribution + Internal Summary ---

intelligenceLabRouter.get('/conversations/:id/journey', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const convId = String(req.params.id || '').trim();
  if (!convId || !tableExistsLocal('conversations')) {
    res.status(404).json({ error: 'שיחה לא נמצאה' });
    return;
  }

  const conv = db
    .prepare('SELECT id, phone, last_message_at FROM conversations WHERE id = ? LIMIT 1')
    .get(convId) as { id: string; phone: string; last_message_at: string | null } | undefined;
  if (!conv) {
    res.status(404).json({ error: 'שיחה לא נמצאה' });
    return;
  }

  const rawMsgs = (
    db
      .prepare(
        'SELECT id, direction, sender_type, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 120'
      )
      .all(convId) as Array<{
      id: string;
      direction: 'inbound' | 'outbound';
      sender_type: 'trainee' | 'bot' | 'trainer';
      content: string;
      created_at: string;
    }>
  ).map(
    (m): BiMessageInput => ({
      id: m.id,
      direction: m.direction,
      senderType: m.sender_type,
      content: m.content,
      createdAt: m.created_at,
    })
  );

  const motivation = extractCustomerMotivation(rawMsgs);
  const attribution = extractSalesAttribution({ messages: rawMsgs, motivation });
  const journey = reconstructCustomerJourney({ messages: rawMsgs });
  const lostAssessment = assessLostLead({ messages: rawMsgs, journey });
  const summary = buildConversationSummary({
    conversationId: convId,
    messages: rawMsgs,
    motivation,
    attribution,
    journey,
  });

  res.json({
    conversationId: convId,
    customerRefHash: hashCustomerRef(conv.phone),
    motivation,
    attribution,
    journey,
    lostAssessment,
    summary,
  });
});

// --- Read-Only Unified Customer Profile Intelligence (Part 7) ---

intelligenceLabRouter.get('/customers/:id/profile-intelligence', labRateLimit, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const convId = String(req.params.id || '').trim();
  const expectedRef = typeof req.query.ref === 'string' && req.query.ref.trim() ? req.query.ref.trim() : undefined;
  const result = buildUnifiedCustomerProfile({
    conversationId: convId,
    expectedCustomerRefHash: expectedRef,
  });
  if (!result.ok) {
    res.status(result.code === 'ownership_mismatch' ? 403 : 404).json({ error: result.reasonHe, code: result.code });
    return;
  }
  res.json(result.profile);
});

// --- Read-Only Production Readiness Inspector (Part 10) ---

intelligenceLabRouter.get('/production-readiness', labRateLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const report = inspectProductionReadinessReadOnly(db);
  res.json(report);
});

// --- Read-Only Alert Preview Center (ZERO WhatsApp sends, masked recipients) ---

intelligenceLabRouter.get('/alerts-preview', labRateLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const recipients = getSystemAlertRecipients();
  const maskedRecipients = recipients.map((_, idx) => `מנהל מורשה #${idx + 1}`);
  const killSwitchActive = isAutomationKillSwitchActive();

  const categories = [
    {
      category: 'new_customer',
      labelHe: 'לקוח חדש',
      severity: 'info',
      reasonRequired: true,
      samplePreviewHe: 'פנייה חדשה זוהתה (מזהה ממוסך). סיבה: התעניינות במחירים/מסלולים. נדרש מעקב צוות לפי תור.',
    },
    {
      category: 'returning_customer',
      labelHe: 'לקוח חוזר',
      severity: 'info',
      reasonRequired: true,
      samplePreviewHe: 'לקוח חוזר פתח שיחה מחדש לאחר הפסקה. סיבה: המשך תהליך קיים ללא איפוס היסטוריה.',
    },
    {
      category: 'verified_deal',
      labelHe: 'עסקה מאומתת',
      severity: 'info',
      reasonRequired: true,
      samplePreviewHe: 'עסקה מאומתת ממקור אמין בלבד (arbox_verified / grow_verified / manual_manager_verified). שליחה חיה מושבתת עד אישור.',
    },
    {
      category: 'fault',
      labelHe: 'תקלה',
      severity: 'high',
      reasonRequired: true,
      samplePreviewHe: 'זוהתה תקלה ברכיב מערכת. סיבה: שגיאת תקשורת או timeout. יש לבדוק לוגים לפני הפעלה מחדש.',
    },
    {
      category: 'recovery',
      labelHe: 'Recovery',
      severity: 'medium',
      reasonRequired: true,
      samplePreviewHe: 'תהליך שנקטע סומן להתאוששות מבוקרת. פעולות חיצוניות לא ברורות עוברות למצב ambiguous_needs_check.',
    },
    {
      category: 'human_rep_request',
      labelHe: 'בקשת נציג',
      severity: 'medium',
      reasonRequired: true,
      samplePreviewHe: 'לקוח ביקש שיחה עם נציג אנושי. הבוט עצר דחיפת מכירה וממתין למענה צוות.',
    },
    {
      category: 'sensitive_inquiry',
      labelHe: 'פנייה רגישה',
      severity: 'critical',
      reasonRequired: true,
      samplePreviewHe: 'פנייה רגישה (רפואי/פרטיות/ביטול/תלונה). סיבה: דורשת אישור וטיפול אנושי מלא.',
    },
    {
      category: 'daily_report',
      labelHe: 'דוח יומי',
      severity: 'info',
      reasonRequired: true,
      samplePreviewHe: 'סיכום יומי מאומת: עסקאות מאומתות, לידים חדשים ופניות שירות פתוחות (נתוני production בלבד).',
    },
    {
      category: 'security_anomaly',
      labelHe: 'חריגת אבטחה',
      severity: 'critical',
      reasonRequired: true,
      samplePreviewHe: 'נחסם ניסיון חריג (הזרקת הוראות / עקיפת הרשאות / פקודת מנהל מלקוח). אין חשיפת סודות.',
    },
  ];

  res.json({
    previewOnly: true,
    liveSendingEnabled: false,
    automationKillSwitchActive: killSwitchActive,
    authorizedRecipientCount: maskedRecipients.length,
    maskedRecipients,
    categories,
    disclaimerHe: 'תצוגה מקדימה בלבד — לא נשלחות הודעות WhatsApp אמיתיות ממסלול זה.',
    generatedAt: new Date().toISOString(),
  });
});

// Read-only WhatsApp Readability & Response Quality Monitor
intelligenceLabRouter.get('/readability-quality', labRateLimit, (req: Request, res: Response) => {
  const rawLimit = Number(req.query.limit ?? 30);
  const safeLimit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.round(rawLimit), 5), 100) : 30;

  const botRows = db
    .prepare(
      `SELECT m.id, m.conversation_id, m.content, m.created_at, m.rowid AS rid
       FROM messages m
       WHERE m.sender_type = 'bot' AND TRIM(COALESCE(m.content, '')) <> ''
       ORDER BY m.created_at DESC, m.rowid DESC
       LIMIT ?`
    )
    .all(safeLimit) as Array<{
    id: string;
    conversation_id: string;
    content: string;
    created_at: string;
    rid: number;
  }>;

  const prevInboundStmt = db.prepare(
    `SELECT content FROM messages
     WHERE conversation_id = ? AND direction = 'inbound' AND rowid < ?
     ORDER BY rowid DESC LIMIT 1`
  );
  const prevBotStmt = db.prepare(
    `SELECT content FROM messages
     WHERE conversation_id = ? AND sender_type = 'bot' AND rowid < ?
     ORDER BY rowid DESC LIMIT 3`
  );

  const lengthModeDistribution: Record<ResponseLengthMode, number> = {
    SHORT: 0,
    NORMAL: 0,
    DETAILED: 0,
    COMPLETE: 0,
  };
  const issuesBreakdown: Record<string, number> = {};
  const sums = {
    relevance_score: 0,
    readability_score: 0,
    information_density_score: 0,
    redundancy_score: 0,
    response_length_score: 0,
    topic_consistency_score: 0,
    overall_score: 0,
  };
  let passedCount = 0;

  const samples = botRows.map((row) => {
    const prevIn = prevInboundStmt.get(row.conversation_id, row.rid) as { content: string } | undefined;
    const prevBots = (prevBotStmt.all(row.conversation_id, row.rid) as Array<{ content: string }>)
      .map((b) => b.content)
      .reverse();
    const userMessage = prevIn?.content ?? '';
    const analysis = analyzeResponseQuality(row.content, {
      userMessage,
      previousBotReplies: prevBots,
    });
    lengthModeDistribution[analysis.lengthMode] += 1;
    if (analysis.passed) passedCount += 1;
    sums.relevance_score += analysis.relevance_score;
    sums.readability_score += analysis.readability_score;
    sums.information_density_score += analysis.information_density_score;
    sums.redundancy_score += analysis.redundancy_score;
    sums.response_length_score += analysis.response_length_score;
    sums.topic_consistency_score += analysis.topic_consistency_score;
    sums.overall_score += analysis.overall_score;
    for (const issue of analysis.issues) {
      const bucket = issue.split(':')[0];
      issuesBreakdown[bucket] = (issuesBreakdown[bucket] ?? 0) + 1;
    }
    return {
      messageId: row.id,
      conversationId: row.conversation_id,
      createdAt: row.created_at,
      userPreview: sanitizeLogText(userMessage).slice(0, 100),
      replyPreview: sanitizeLogText(row.content).slice(0, 180),
      lengthMode: analysis.lengthMode,
      overallScore: analysis.overall_score,
      readabilityScore: analysis.readability_score,
      relevanceScore: analysis.relevance_score,
      densityScore: analysis.information_density_score,
      passed: analysis.passed,
      issues: analysis.issues,
      charCount: analysis.metrics.charCount,
      wallRiskAt360: analysis.metrics.wallRiskAt360,
    };
  });

  const n = samples.length;
  const avg = (total: number) => (n > 0 ? Math.round(total / n) : null);

  res.json({
    source: 'sqlite_messages_read_only',
    dataFreshness: n > 0 ? 'measured_from_db' : 'no_data',
    sampleSize: n,
    passRate: n > 0 ? Math.round((passedCount / n) * 100) : null,
    averages: {
      relevance_score: avg(sums.relevance_score),
      readability_score: avg(sums.readability_score),
      information_density_score: avg(sums.information_density_score),
      response_density_score: avg(sums.information_density_score),
      redundancy_score: avg(sums.redundancy_score),
      response_length_score: avg(sums.response_length_score),
      topic_consistency_score: avg(sums.topic_consistency_score),
      overall_score: avg(sums.overall_score),
    },
    lengthModeDistribution,
    issuesBreakdown: Object.entries(issuesBreakdown)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([issue, count]) => ({ issue, count })),
    samples: samples.slice(0, 12),
    checkedAt: new Date().toISOString(),
  });
});

// Sandbox-only WhatsApp readability & narrow-screen wrap preview (ZERO sends, ZERO DB writes)
intelligenceLabRouter.post('/readability-preview', labRateLimit, (req: Request, res: Response) => {
  const userMessage =
    typeof req.body?.userMessage === 'string' ? req.body.userMessage.trim().slice(0, 600) : '';
  const draftReply =
    typeof req.body?.draftReply === 'string' ? req.body.draftReply.trim().slice(0, 2000) : '';

  if (!draftReply) {
    res.status(400).json({ error: 'יש להזין טקסט תשובה לתצוגה מקדימה.' });
    return;
  }

  const before = analyzeResponseQuality(draftReply, { userMessage });
  const gated = applyUnifiedQualityGate(draftReply, { userMessage, engine: 'simulator' });
  const wrapMatrix = buildWhatsAppPreviewMatrix(gated.text);

  res.json({
    previewOnly: true,
    lengthMode: gated.lengthMode,
    changed: gated.changed,
    transformations: gated.transformations,
    before,
    after: gated.analysis,
    formattedReply: gated.text,
    multiPartDecision: gated.multiPartDecision,
    wrapMatrix,
    checkedAt: new Date().toISOString(),
  });
});
