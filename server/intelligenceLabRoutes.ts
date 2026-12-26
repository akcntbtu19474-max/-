import { Router, type Request, type Response } from 'express';
import {
  SIMULATOR_PRESETS,
  SPECIALIST_AGENT_REGISTRY,
  compareSimulationVariants,
  runIsolatedSimulation,
} from './agentCore.ts';
import { createRateLimiter } from './auth.ts';
import {
  approveTaskProposal,
  buildConversationReplay,
  buildHumanCopilotReport,
  createAiFeedback,
  createKnowledgeProposal,
  decideKnowledgeProposal,
  deleteSavedSimulation,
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
