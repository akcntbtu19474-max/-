import type {
  AiErrorCategory,
  AiFeedbackRecord,
  AiFeedbackVerdict,
  AiLabOverviewReport,
  ConversationReplayEntry,
  ConversationReplayReport,
  DataQualityIssueItem,
  FailureAnalysisItem,
  FeatureFlagRecord,
  HumanCopilotReport,
  KnowledgeGapItem,
  KnowledgeProposalHistoryRecord,
  KnowledgeProposalRecord,
  KnowledgeProposalStatus,
  PrivacyCenterReport,
  ProactiveIssueItem,
  ReleaseReadinessCheck,
  ReleaseReadinessReport,
  ReviewDecisionStatus,
  SavedSimulationRecord,
  SimulatorEngineVariant,
  SimulatorPresetId,
  SimulationRunResult,
  SmartSearchMatch,
  SmartSearchReport,
  SmartTaskProposal,
  SystemHealthScoreComponent,
  SystemHealthScoreReport,
} from '../shared/types.ts';
import {
  buildIntentGraph,
  computeCustomerJourney,
  planAndTraceTurn,
  runIsolatedSimulation,
} from './agentCore.ts';
import { isGeminiConfigured } from './config.ts';
import { db, getBotSettings, getConversationState, getMessagesForConversation, logActivity } from './db.ts';
import { listBackups } from './backupService.ts';
import { normalizePhoneNumber } from './phone.ts';
import { getGeminiHealthState } from './geminiService.ts';
import { whatsappManager } from './whatsappService.ts';
import { createTask, listCustomers, listLeads, listTasks } from './studioDb.ts';

let schemaInitialized = false;

function tableExists(name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
}

/**
 * Safe additive schema initialization for AI Lab & Control Center tables.
 * NEVER modifies or deletes any existing studio table.
 */
export function ensureIntelligenceLabSchema(): void {
  if (schemaInitialized) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_simulation_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      scenario_group TEXT NOT NULL DEFAULT 'general',
      preset_id TEXT NOT NULL,
      engine_variant TEXT NOT NULL DEFAULT 'standard',
      messages_json TEXT NOT NULL,
      result_json TEXT NOT NULL,
      average_score REAL NOT NULL DEFAULT 0,
      turns_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_feedback_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT,
      customer_message TEXT NOT NULL,
      bot_reply TEXT NOT NULL,
      corrected_reply TEXT,
      verdict TEXT NOT NULL,
      error_category TEXT,
      explanation TEXT NOT NULL DEFAULT '',
      review_status TEXT NOT NULL DEFAULT 'pending',
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_knowledge_proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_key TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      question_pattern TEXT NOT NULL,
      proposed_answer TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manager',
      status TEXT NOT NULL DEFAULT 'draft',
      version INTEGER NOT NULL DEFAULT 1,
      previous_approved_answer TEXT,
      created_by TEXT NOT NULL DEFAULT 'manager',
      approved_by TEXT,
      change_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_knowledge_proposal_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      proposal_id INTEGER NOT NULL,
      version INTEGER NOT NULL,
      status TEXT NOT NULL,
      proposed_answer TEXT NOT NULL,
      actor TEXT NOT NULL,
      change_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (proposal_id) REFERENCES ai_knowledge_proposals(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS system_feature_flags (
      flag_key TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      environment_scope TEXT NOT NULL DEFAULT 'live_safe',
      default_enabled INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT NOT NULL DEFAULT 'system',
      change_note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `);

  const nowIso = new Date().toISOString();
  const seedFlag = db.prepare(`
    INSERT OR IGNORE INTO system_feature_flags
      (flag_key, title, description, enabled, environment_scope, default_enabled, updated_by, change_note, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'system', 'ברירת מחדל בטוחה', ?)
  `);

  seedFlag.run(
    'agent_trace_explainer',
    'הסבר החלטות AI למנהלים',
    'מציג את שלבי ההחלטה, מפת הכוונות ומקור הידע למנהלים מורשים בלבד.',
    1,
    'live_safe',
    1,
    nowIso
  );
  seedFlag.run(
    'isolated_simulator_lab',
    'מעבדת סימולציה מבודדת',
    'מאפשרת הרצת תרחישי WhatsApp בזיכרון ללא שליחה ללקוחות וללא כתיבה לטבלאות חיות.',
    1,
    'live_safe',
    1,
    nowIso
  );
  seedFlag.run(
    'copilot_draft_suggestions',
    'עוזר חכם לנציג (טיוטות בלבד)',
    'מציע טיוטת מענה מאומתת והצעות משימה בתוך מסך השיחות ללא שליחה אוטומטית.',
    1,
    'live_safe',
    1,
    nowIso
  );
  seedFlag.run(
    'experimental_concise_replies',
    'מדיניות תשובות מקוצרות (ניסיוני)',
    'דגל ניסיוני לסביבת סימולציה בלבד — כבוי כברירת מחדל בסביבה החיה.',
    0,
    'test_only',
    0,
    nowIso
  );
  seedFlag.run(
    'experimental_auto_task_proposals',
    'יצירת משימות אוטומטית מתובנות (ניסיוני)',
    'כבוי כברירת מחדל. דורש אישור מנהל מפורש לפני פתיחת משימות אוטומטיות.',
    0,
    'experimental',
    0,
    nowIso
  );
  seedFlag.run(
    'automation_kill_switch',
    'מתג עצירת חירום לאוטומציות (Kill Switch)',
    'כשהמתג מופעל, כל אוטומציה שאינה קריאה בלבד מושבתת מיד עד לביטול ע״י מנהל מורשה.',
    0,
    'live_safe',
    0,
    nowIso
  );

  schemaInitialized = true;
}

export function resetLabSchemaFlagForTest(): void {
  schemaInitialized = false;
}

// --- Saved Simulations ---

interface SimulationRow {
  id: number;
  title: string;
  scenario_group: string;
  preset_id: string;
  engine_variant: string;
  messages_json: string;
  result_json: string;
  average_score: number;
  turns_count: number;
  created_at: string;
}

function mapSimulationRow(row: SimulationRow): SavedSimulationRecord {
  let messages: string[] = [];
  let result: SimulationRunResult;
  try {
    messages = JSON.parse(row.messages_json) as string[];
  } catch {
    messages = [];
  }
  try {
    result = JSON.parse(row.result_json) as SimulationRunResult;
  } catch {
    result = runIsolatedSimulation({
      presetId: row.preset_id as SimulatorPresetId,
      engineVariant: row.engine_variant as SimulatorEngineVariant,
      messages,
    });
  }
  return {
    id: row.id,
    title: row.title,
    scenarioGroup: row.scenario_group,
    presetId: row.preset_id as SimulatorPresetId,
    engineVariant: row.engine_variant as SimulatorEngineVariant,
    messages,
    averageScore: Number(row.average_score ?? 0),
    turnsCount: Number(row.turns_count ?? messages.length),
    result,
    createdAt: row.created_at,
  };
}

export function saveSimulationRun(params: {
  title: string;
  scenarioGroup?: string;
  presetId: SimulatorPresetId;
  engineVariant: SimulatorEngineVariant;
  messages: string[];
  result: SimulationRunResult;
}): SavedSimulationRecord {
  ensureIntelligenceLabSchema();
  const title = params.title.trim().slice(0, 120);
  if (!title) {
    throw new Error('יש להזין שם לסימולציה.');
  }
  const group = (params.scenarioGroup ?? 'general').trim().slice(0, 60) || 'general';
  const nowIso = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO ai_simulation_runs
        (title, scenario_group, preset_id, engine_variant, messages_json, result_json, average_score, turns_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      title,
      group,
      params.presetId,
      params.engineVariant,
      JSON.stringify(params.messages),
      JSON.stringify(params.result),
      params.result.averageQualityScore,
      params.result.turns.length,
      nowIso
    );
  const row = db
    .prepare('SELECT * FROM ai_simulation_runs WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as SimulationRow;
  return mapSimulationRow(row);
}

export function listSavedSimulations(limit = 50): SavedSimulationRecord[] {
  ensureIntelligenceLabSchema();
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const rows = db
    .prepare('SELECT * FROM ai_simulation_runs ORDER BY id DESC LIMIT ?')
    .all(safeLimit) as SimulationRow[];
  return rows.map(mapSimulationRow);
}

export function duplicateSavedSimulation(id: number): SavedSimulationRecord | null {
  ensureIntelligenceLabSchema();
  const existing = db
    .prepare('SELECT * FROM ai_simulation_runs WHERE id = ?')
    .get(id) as SimulationRow | undefined;
  if (!existing) return null;
  const parsed = mapSimulationRow(existing);
  return saveSimulationRun({
    title: `${parsed.title} (עותק)`.slice(0, 120),
    scenarioGroup: parsed.scenarioGroup,
    presetId: parsed.presetId,
    engineVariant: parsed.engineVariant,
    messages: parsed.messages,
    result: parsed.result,
  });
}

export function deleteSavedSimulation(id: number): boolean {
  ensureIntelligenceLabSchema();
  const info = db.prepare('DELETE FROM ai_simulation_runs WHERE id = ?').run(id);
  return info.changes > 0;
}

// --- AI Training Lab Feedback ---

interface FeedbackRow {
  id: number;
  conversation_id: string | null;
  customer_message: string;
  bot_reply: string;
  corrected_reply: string | null;
  verdict: string;
  error_category: string | null;
  explanation: string;
  review_status: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

function mapFeedbackRow(r: FeedbackRow): AiFeedbackRecord {
  return {
    id: r.id,
    conversationId: r.conversation_id,
    customerMessage: r.customer_message,
    botReply: r.bot_reply,
    correctedReply: r.corrected_reply,
    verdict: r.verdict as AiFeedbackVerdict,
    errorCategory: (r.error_category as AiErrorCategory | null) ?? null,
    explanation: r.explanation,
    reviewStatus: r.review_status as ReviewDecisionStatus,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at,
    createdAt: r.created_at,
  };
}

export function createAiFeedback(params: {
  conversationId?: string | null;
  customerMessage: string;
  botReply: string;
  correctedReply?: string | null;
  verdict: AiFeedbackVerdict;
  errorCategory?: AiErrorCategory | null;
  explanation?: string;
}): AiFeedbackRecord {
  ensureIntelligenceLabSchema();
  const customerMessage = params.customerMessage.trim();
  const botReply = params.botReply.trim();
  if (!customerMessage || !botReply) {
    throw new Error('נדרשים טקסט הודעת לקוח ותשובת בוט.');
  }
  const nowIso = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO ai_feedback_entries
        (conversation_id, customer_message, bot_reply, corrected_reply, verdict, error_category, explanation, review_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .run(
      params.conversationId ?? null,
      customerMessage.slice(0, 1500),
      botReply.slice(0, 2000),
      params.correctedReply?.trim() ? params.correctedReply.trim().slice(0, 2000) : null,
      params.verdict,
      params.errorCategory ?? null,
      (params.explanation ?? '').trim().slice(0, 1000),
      nowIso
    );
  const row = db
    .prepare('SELECT * FROM ai_feedback_entries WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as FeedbackRow;
  logActivity({
    category: 'bot_action',
    level: 'info',
    title: 'נרשם משוב אימון AI חדש לבדיקה',
    details: `סיווג: ${params.verdict}${params.errorCategory ? ` · טעות: ${params.errorCategory}` : ''}`,
    conversationId: params.conversationId ?? null,
  });
  return mapFeedbackRow(row);
}

export function listAiFeedback(status?: ReviewDecisionStatus | 'all'): AiFeedbackRecord[] {
  ensureIntelligenceLabSchema();
  const rows =
    status && status !== 'all'
      ? (db
          .prepare('SELECT * FROM ai_feedback_entries WHERE review_status = ? ORDER BY id DESC LIMIT 100')
          .all(status) as FeedbackRow[])
      : (db
          .prepare('SELECT * FROM ai_feedback_entries ORDER BY id DESC LIMIT 100')
          .all() as FeedbackRow[]);
  return rows.map(mapFeedbackRow);
}

export function reviewAiFeedback(
  id: number,
  decision: ReviewDecisionStatus,
  reviewedBy = 'מנהל'
): AiFeedbackRecord | null {
  ensureIntelligenceLabSchema();
  const nowIso = new Date().toISOString();
  const info = db
    .prepare(
      `UPDATE ai_feedback_entries
       SET review_status = ?, reviewed_by = ?, reviewed_at = ?
       WHERE id = ?`
    )
    .run(decision, reviewedBy.slice(0, 80), nowIso, id);
  if (info.changes === 0) return null;
  const row = db.prepare('SELECT * FROM ai_feedback_entries WHERE id = ?').get(id) as FeedbackRow;
  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `משוב אימון AI #${id} עודכן: ${decision === 'approved' ? 'אושר' : decision === 'rejected' ? 'נדחה' : 'ממתין'}`,
    details: `ע״י: ${reviewedBy}`,
  });
  return mapFeedbackRow(row);
}

// --- Versioned Knowledge Proposals ---

interface KnowledgeProposalRow {
  id: number;
  topic_key: string;
  category: string;
  question_pattern: string;
  proposed_answer: string;
  source: string;
  status: string;
  version: number;
  previous_approved_answer: string | null;
  created_by: string;
  approved_by: string | null;
  change_note: string;
  created_at: string;
  updated_at: string;
}

function mapKnowledgeProposalRow(r: KnowledgeProposalRow): KnowledgeProposalRecord {
  return {
    id: r.id,
    topicKey: r.topic_key,
    category: r.category,
    questionPattern: r.question_pattern,
    proposedAnswer: r.proposed_answer,
    source: r.source,
    status: r.status as KnowledgeProposalStatus,
    version: Number(r.version ?? 1),
    previousApprovedAnswer: r.previous_approved_answer,
    createdBy: r.created_by,
    approvedBy: r.approved_by,
    changeNote: r.change_note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function recordKnowledgeHistory(params: {
  proposalId: number;
  version: number;
  status: KnowledgeProposalStatus;
  proposedAnswer: string;
  actor: string;
  changeNote: string;
}): void {
  db.prepare(
    `INSERT INTO ai_knowledge_proposal_history
      (proposal_id, version, status, proposed_answer, actor, change_note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.proposalId,
    params.version,
    params.status,
    params.proposedAnswer,
    params.actor.slice(0, 80),
    params.changeNote.slice(0, 400),
    new Date().toISOString()
  );
}

export function createKnowledgeProposal(params: {
  topicKey: string;
  category?: string;
  questionPattern: string;
  proposedAnswer: string;
  source?: string;
  status?: KnowledgeProposalStatus;
  createdBy?: string;
  changeNote?: string;
}): KnowledgeProposalRecord {
  ensureIntelligenceLabSchema();
  const topicKey = params.topicKey.trim().slice(0, 80);
  const questionPattern = params.questionPattern.trim().slice(0, 400);
  const proposedAnswer = params.proposedAnswer.trim().slice(0, 2000);
  if (!topicKey || !questionPattern || !proposedAnswer) {
    throw new Error('נדרשים מזהה נושא, דפוס שאלה ותשובה מוצעת.');
  }
  // Never allow automatic 'approved' status on creation — requires explicit manager review
  const initialStatus: KnowledgeProposalStatus =
    params.status === 'draft' ? 'draft' : 'pending_approval';
  const nowIso = new Date().toISOString();
  const actor = (params.createdBy ?? 'מנהל').trim().slice(0, 80) || 'מנהל';
  const note = (params.changeNote ?? 'יצירת הצעת ידע חדשה').trim().slice(0, 400);

  const info = db
    .prepare(
      `INSERT INTO ai_knowledge_proposals
        (topic_key, category, question_pattern, proposed_answer, source, status, version, created_by, change_note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    )
    .run(
      topicKey,
      (params.category ?? 'faq').trim().slice(0, 60) || 'faq',
      questionPattern,
      proposedAnswer,
      (params.source ?? 'conversation_gap').trim().slice(0, 80) || 'conversation_gap',
      initialStatus,
      actor,
      note,
      nowIso,
      nowIso
    );
  const id = Number(info.lastInsertRowid);
  recordKnowledgeHistory({
    proposalId: id,
    version: 1,
    status: initialStatus,
    proposedAnswer,
    actor,
    changeNote: note,
  });
  const row = db
    .prepare('SELECT * FROM ai_knowledge_proposals WHERE id = ?')
    .get(id) as KnowledgeProposalRow;
  return mapKnowledgeProposalRow(row);
}

export function listKnowledgeProposals(
  status?: KnowledgeProposalStatus | 'all'
): KnowledgeProposalRecord[] {
  ensureIntelligenceLabSchema();
  const rows =
    status && status !== 'all'
      ? (db
          .prepare('SELECT * FROM ai_knowledge_proposals WHERE status = ? ORDER BY updated_at DESC, id DESC LIMIT 100')
          .all(status) as KnowledgeProposalRow[])
      : (db
          .prepare('SELECT * FROM ai_knowledge_proposals ORDER BY updated_at DESC, id DESC LIMIT 100')
          .all() as KnowledgeProposalRow[]);
  return rows.map(mapKnowledgeProposalRow);
}

export function decideKnowledgeProposal(params: {
  id: number;
  decision: 'approved' | 'rejected' | 'pending_approval' | 'archived';
  proposedAnswer?: string;
  actor?: string;
  changeNote?: string;
}): KnowledgeProposalRecord | null {
  ensureIntelligenceLabSchema();
  const existing = db
    .prepare('SELECT * FROM ai_knowledge_proposals WHERE id = ?')
    .get(params.id) as KnowledgeProposalRow | undefined;
  if (!existing) return null;

  const nextAnswer = params.proposedAnswer?.trim()
    ? params.proposedAnswer.trim().slice(0, 2000)
    : existing.proposed_answer;
  const nextVersion = existing.version + 1;
  const prevApproved =
    params.decision === 'approved' && existing.status === 'approved'
      ? existing.proposed_answer
      : params.decision === 'approved'
        ? existing.previous_approved_answer ?? existing.proposed_answer
        : existing.previous_approved_answer;
  const actor = (params.actor ?? 'מנהל').trim().slice(0, 80) || 'מנהל';
  const note = (params.changeNote ?? `עדכון סטטוס ל-${params.decision}`).trim().slice(0, 400);
  const nowIso = new Date().toISOString();

  db.prepare(
    `UPDATE ai_knowledge_proposals
     SET proposed_answer = ?,
         status = ?,
         version = ?,
         previous_approved_answer = ?,
         approved_by = ?,
         change_note = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    nextAnswer,
    params.decision,
    nextVersion,
    prevApproved,
    params.decision === 'approved' ? actor : existing.approved_by,
    note,
    nowIso,
    params.id
  );

  recordKnowledgeHistory({
    proposalId: params.id,
    version: nextVersion,
    status: params.decision,
    proposedAnswer: nextAnswer,
    actor,
    changeNote: note,
  });

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `הצעת ידע "${existing.topic_key}" עברה לסטטוס ${params.decision} (v${nextVersion})`,
    details: `מאושר/מעדכן: ${actor} · הערה: ${note}`,
  });

  const updated = db
    .prepare('SELECT * FROM ai_knowledge_proposals WHERE id = ?')
    .get(params.id) as KnowledgeProposalRow;
  return mapKnowledgeProposalRow(updated);
}

export function listKnowledgeProposalHistory(id: number): KnowledgeProposalHistoryRecord[] {
  ensureIntelligenceLabSchema();
  const rows = db
    .prepare(
      'SELECT * FROM ai_knowledge_proposal_history WHERE proposal_id = ? ORDER BY version DESC, id DESC LIMIT 50'
    )
    .all(id) as Array<{
    id: number;
    proposal_id: number;
    version: number;
    status: string;
    proposed_answer: string;
    actor: string;
    change_note: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    proposalId: r.proposal_id,
    version: r.version,
    status: r.status as KnowledgeProposalStatus,
    proposedAnswer: r.proposed_answer,
    actor: r.actor,
    changeNote: r.change_note,
    createdAt: r.created_at,
  }));
}

export function rollbackKnowledgeProposal(params: {
  id: number;
  targetVersion: number;
  actor?: string;
}): KnowledgeProposalRecord | null {
  ensureIntelligenceLabSchema();
  const existing = db
    .prepare('SELECT * FROM ai_knowledge_proposals WHERE id = ?')
    .get(params.id) as KnowledgeProposalRow | undefined;
  if (!existing) return null;

  const targetRow = db
    .prepare(
      `SELECT proposed_answer, version FROM ai_knowledge_proposal_history
       WHERE proposal_id = ? AND version = ? LIMIT 1`
    )
    .get(params.id, params.targetVersion) as
    | { proposed_answer: string; version: number }
    | undefined;
  if (!targetRow) {
    throw new Error(`גרסה ${params.targetVersion} לא נמצאה בהיסטוריית ההצעה.`);
  }

  return decideKnowledgeProposal({
    id: params.id,
    decision: 'pending_approval',
    proposedAnswer: targetRow.proposed_answer,
    actor: params.actor ?? 'מנהל',
    changeNote: `שחזור (Rollback) מגרסה v${existing.version} לגרסה v${targetRow.version} — ממתין לאישור מחדש`,
  });
}

// --- Feature Flags ---

interface FeatureFlagRow {
  flag_key: string;
  title: string;
  description: string;
  enabled: number;
  environment_scope: string;
  default_enabled: number;
  updated_by: string;
  change_note: string;
  updated_at: string;
}

function mapFeatureFlagRow(r: FeatureFlagRow): FeatureFlagRecord {
  return {
    flagKey: r.flag_key,
    title: r.title,
    description: r.description,
    enabled: Number(r.enabled) === 1,
    environmentScope: r.environment_scope as FeatureFlagRecord['environmentScope'],
    defaultEnabled: Number(r.default_enabled) === 1,
    updatedBy: r.updated_by,
    changeNote: r.change_note,
    updatedAt: r.updated_at,
  };
}

export function listFeatureFlags(): FeatureFlagRecord[] {
  ensureIntelligenceLabSchema();
  const rows = db
    .prepare('SELECT * FROM system_feature_flags ORDER BY environment_scope ASC, flag_key ASC')
    .all() as FeatureFlagRow[];
  return rows.map(mapFeatureFlagRow);
}

export function updateFeatureFlag(params: {
  flagKey: string;
  enabled: boolean;
  updatedBy?: string;
  changeNote?: string;
}): FeatureFlagRecord | null {
  ensureIntelligenceLabSchema();
  const existing = db
    .prepare('SELECT * FROM system_feature_flags WHERE flag_key = ?')
    .get(params.flagKey) as FeatureFlagRow | undefined;
  if (!existing) return null;

  const actor = (params.updatedBy ?? 'מנהל').trim().slice(0, 80) || 'מנהל';
  const note = (params.changeNote ?? (params.enabled ? 'הפעלה ע״י מנהל' : 'השבתה ע״י מנהל'))
    .trim()
    .slice(0, 300);
  const nowIso = new Date().toISOString();

  db.prepare(
    `UPDATE system_feature_flags
     SET enabled = ?, updated_by = ?, change_note = ?, updated_at = ?
     WHERE flag_key = ?`
  ).run(params.enabled ? 1 : 0, actor, note, nowIso, params.flagKey);

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `Feature Flag "${existing.flag_key}" ${params.enabled ? 'הופעל' : 'הושבת'}`,
    details: `ע״י: ${actor} · הערה: ${note}`,
  });

  const updated = db
    .prepare('SELECT * FROM system_feature_flags WHERE flag_key = ?')
    .get(params.flagKey) as FeatureFlagRow;
  return mapFeatureFlagRow(updated);
}

export function getFeatureFlagEnabled(flagKey: string): boolean {
  try {
    ensureIntelligenceLabSchema();
    const row = db
      .prepare('SELECT enabled FROM system_feature_flags WHERE flag_key = ? LIMIT 1')
      .get(flagKey) as { enabled: number } | undefined;
    return Number(row?.enabled) === 1;
  } catch {
    return false;
  }
}

export function isAutomationKillSwitchActive(): boolean {
  return getFeatureFlagEnabled('automation_kill_switch');
}

// --- Knowledge Gap Detector (Read-Only mining of real fallback/unanswered metrics) ---

export function detectKnowledgeGaps(): KnowledgeGapItem[] {
  ensureIntelligenceLabSchema();
  const existingProposals = new Set(
    (db.prepare('SELECT question_pattern FROM ai_knowledge_proposals').all() as Array<{ question_pattern: string }>)
      .map((r) => r.question_pattern.trim().toLowerCase())
  );

  const gaps: KnowledgeGapItem[] = [];
  if (tableExists('bot_response_metrics')) {
    const rows = db
      .prepare(
        `SELECT intent, COUNT(*) AS cnt
         FROM bot_response_metrics
         WHERE fallback_used = 1 OR unanswered_flag = 1
         GROUP BY intent
         ORDER BY cnt DESC
         LIMIT 15`
      )
      .all() as Array<{ intent: string; cnt: number }>;

    for (const r of rows) {
      const topic = r.intent || 'general';
      const label = `שאלות בנושא "${topic}" שהגיעו לגיבוי או לא נענו`;
      gaps.push({
        id: `gap:${topic}`,
        questionSample: label,
        frequency: Number(r.cnt ?? 0),
        topic,
        previousFallbackReply: null,
        suggestedAction: 'צור הצעת ידע מאושרת למענה ישיר וברור לנושא זה.',
        hasExistingProposal: existingProposals.has(label.toLowerCase()),
      });
    }
  }
  return gaps;
}

// --- System Health Score (NEVER high if a critical component is down!) ---

export function computeSystemHealthScore(): SystemHealthScoreReport {
  const waState = whatsappManager.getState();
  const geminiConfigured = isGeminiConfigured();
  const geminiHealth = getGeminiHealthState();
  const botSettings = getBotSettings();

  let dbOk = false;
  try {
    const check = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    dbOk = check?.ok === 1;
  } catch {
    dbOk = false;
  }

  let failedMessages = 0;
  let unfinishedMessages = 0;
  let avgLatencyMs: number | null = null;
  let failedAlerts = 0;
  let overdueTasks = 0;

  if (dbOk) {
    try {
      failedMessages = Number(
        (db.prepare("SELECT COUNT(*) AS c FROM messages WHERE processing_status = 'failed'").get() as { c: number }).c ?? 0
      );
      unfinishedMessages = Number(
        (db.prepare("SELECT COUNT(*) AS c FROM messages WHERE processing_status IN ('received','processing','send_pending')").get() as { c: number }).c ?? 0
      );
    } catch {
      // Non-fatal
    }
    if (tableExists('bot_response_metrics')) {
      try {
        const m = db
          .prepare('SELECT AVG(end_to_end_ms) AS avg_ms FROM bot_response_metrics WHERE end_to_end_ms > 0')
          .get() as { avg_ms: number | null } | undefined;
        avgLatencyMs = m?.avg_ms !== null && m?.avg_ms !== undefined ? Math.round(Number(m.avg_ms)) : null;
      } catch {
        // Non-fatal
      }
    }
    if (tableExists('handoff_alerts')) {
      try {
        failedAlerts = Number(
          (db.prepare("SELECT COUNT(*) AS c FROM handoff_alerts WHERE status = 'failed'").get() as { c: number }).c ?? 0
        );
      } catch {
        // Non-fatal
      }
    }
    try {
      overdueTasks = listTasks({ status: 'open' }).filter((t) => t.isOverdue).length;
    } catch {
      // Non-fatal
    }
  }

  const components: SystemHealthScoreComponent[] = [];
  const criticalReasons: string[] = [];

  // 1. Database (critical, 25 pts)
  components.push({
    key: 'database',
    label: 'מסד נתונים SQLite',
    score: dbOk ? 25 : 0,
    maxScore: 25,
    status: dbOk ? 'healthy' : 'critical',
    critical: true,
    detail: dbOk ? 'זמין ומגיב לשאילתות' : 'כשל גישה למסד הנתונים',
  });
  if (!dbOk) criticalReasons.push('מסד הנתונים אינו זמין');

  // 2. WhatsApp connection (critical, 25 pts)
  const waScore =
    waState.status === 'connected'
      ? 25
      : waState.status === 'reconnecting'
        ? 12
        : waState.status === 'qr_required'
          ? 8
          : 0;
  const waStatus: SystemHealthScoreComponent['status'] =
    waState.status === 'connected'
      ? 'healthy'
      : waState.status === 'reconnecting' || waState.status === 'qr_required'
        ? 'degraded'
        : 'critical';
  components.push({
    key: 'whatsapp',
    label: 'חיבור WhatsApp',
    score: waScore,
    maxScore: 25,
    status: waStatus,
    critical: true,
    detail: `מצב נוכחי: ${waState.status} · בתור: ${waState.pendingQueueCount}`,
  });
  if (waStatus === 'critical') criticalReasons.push(`WhatsApp במצב ${waState.status}`);

  // 3. Gemini AI (critical if bot relies on it, 20 pts)
  const geminiStatusLabel = !geminiConfigured
    ? 'unconfigured'
    : geminiHealth.persistentFailureActive
      ? 'error'
      : geminiHealth.inCooldown
        ? 'cooldown'
        : 'available';
  const geminiScore = !geminiConfigured
    ? 6
    : geminiStatusLabel === 'available'
      ? 20
      : geminiStatusLabel === 'cooldown'
        ? 10
        : 0;
  const geminiStatus: SystemHealthScoreComponent['status'] = !geminiConfigured
    ? 'degraded'
    : geminiStatusLabel === 'available'
      ? 'healthy'
      : geminiStatusLabel === 'cooldown'
        ? 'degraded'
        : 'critical';
  components.push({
    key: 'gemini',
    label: 'מנוע AI (Gemini)',
    score: geminiScore,
    maxScore: 20,
    status: geminiStatus,
    critical: false,
    detail: !geminiConfigured
      ? 'לא מוגדר GEMINI_API_KEY (פועל במענה מהיר וגיבוי)'
      : `סטטוס: ${geminiStatusLabel} · כשלים רצופים: ${geminiHealth.consecutiveFailures}`,
  });

  // 4. Queue & Processing (15 pts)
  const qPenalty = Math.min(15, failedMessages * 3 + Math.max(0, unfinishedMessages - 3) * 2 + waState.pendingQueueCount * 2);
  components.push({
    key: 'queue',
    label: 'תורים ועיבוד הודעות',
    score: Math.max(0, 15 - qPenalty),
    maxScore: 15,
    status: qPenalty >= 10 ? 'critical' : qPenalty > 0 ? 'degraded' : 'healthy',
    critical: false,
    detail: `כשלים: ${failedMessages} · לא הושלמו: ${unfinishedMessages} · ממתינות בתור: ${waState.pendingQueueCount}`,
  });

  // 5. Latency & Alerts & Tasks (15 pts)
  const latPenalty = avgLatencyMs && avgLatencyMs > 10000 ? 6 : avgLatencyMs && avgLatencyMs > 5000 ? 3 : 0;
  const alertPenalty = Math.min(6, failedAlerts * 2);
  const taskPenalty = Math.min(3, overdueTasks);
  const opsScore = Math.max(0, 15 - latPenalty - alertPenalty - taskPenalty);
  components.push({
    key: 'operations',
    label: 'זמני תגובה, התראות ומשימות',
    score: opsScore,
    maxScore: 15,
    status: opsScore < 8 ? 'degraded' : 'healthy',
    critical: false,
    detail: `ממוצע: ${avgLatencyMs !== null ? `${avgLatencyMs}ms` : 'ללא מדד'} · התראות שנכשלו: ${failedAlerts} · משימות באיחור: ${overdueTasks}`,
  });

  const rawTotal = components.reduce((sum, c) => sum + c.score, 0);
  const cappedByCritical = criticalReasons.length > 0 && rawTotal > 59;
  const overallScore = cappedByCritical ? 59 : rawTotal;

  return {
    overallScore,
    cappedByCritical,
    criticalReasons,
    components,
    explanation: cappedByCritical
      ? `הציון הוגבל ל-59 מכיוון שרכיב קריטי אינו זמין: ${criticalReasons.join(' · ')}. בוט פעיל: ${botSettings.isActive ? 'כן' : 'לא'}.`
      : `סכום משוקלל של 5 רכיבי מערכת אמיתיים מתוך 100 נקודות. בוט פעיל: ${botSettings.isActive ? 'כן' : 'לא'}.`,
    computedAt: new Date().toISOString(),
  };
}

// --- Proactive Issue Detection & Failure Analysis (Facts vs Hypotheses) ---

export function detectProactiveIssuesAndFailures(): {
  proactiveIssues: ProactiveIssueItem[];
  failureAnalysis: FailureAnalysisItem[];
} {
  const proactiveIssues: ProactiveIssueItem[] = [];
  const failureAnalysis: FailureAnalysisItem[] = [];
  const nowIso = new Date().toISOString();
  const waState = whatsappManager.getState();
  const geminiHealth = getGeminiHealthState();

  if (waState.status !== 'connected') {
    proactiveIssues.push({
      id: 'proactive:wa-disconnected',
      component: 'WhatsApp',
      severity: waState.status === 'manual_disconnect' ? 'medium' : 'critical',
      signal: `חיבור WhatsApp במצב ${waState.status}`,
      startedAt: waState.lastDisconnectedAt ?? waState.updatedAt ?? nowIso,
      possibleImpact: 'הודעות נכנסות ויוצאות אינן עוברות עד לחיבור מחדש.',
      suggestedCheck: 'לבדוק סטטוס סשן במסך ניטור וחיבור WhatsApp.',
      safeFixSuggestion: 'בדיקת חיבור מחדש מבוקרת (אין לבצע Restart אוטומטי ללא אישור).',
      requiresApproval: true,
    });
  }

  if (geminiHealth.consecutiveFailures >= 2) {
    proactiveIssues.push({
      id: 'proactive:gemini-errors',
      component: 'Gemini AI',
      severity: geminiHealth.consecutiveFailures >= 4 ? 'high' : 'medium',
      signal: `${geminiHealth.consecutiveFailures} כשלים רצופים בשירות Gemini`,
      startedAt: geminiHealth.lastFailureAt ?? nowIso,
      possibleImpact: 'פניות מורכבות עוברות לגיבוי מקומי במקום ניסוח מלא.',
      suggestedCheck: 'לבדוק זמינות API ומכסות שימוש.',
      safeFixSuggestion: 'להשאיר את המענה המהיר והגיבוי הבטוח פעילים ולבדוק לוגים.',
      requiresApproval: false,
    });
  }

  if (waState.pendingQueueCount >= 5) {
    proactiveIssues.push({
      id: 'proactive:queue-backlog',
      component: 'תור הודעות',
      severity: 'high',
      signal: `${waState.pendingQueueCount} הודעות ממתינות בתור העיבוד`,
      startedAt: nowIso,
      possibleImpact: 'עיכוב במענה ללקוחות.',
      suggestedCheck: 'לבדוק עומס מעבד והודעות תקועות.',
      safeFixSuggestion: 'לאמת שאין תקיעות בתהליכים לפני התערבות ידנית.',
      requiresApproval: true,
    });
  }

  // Pull real failed messages for structured Failure Analysis (separating facts vs hypotheses!)
  try {
    const failedMsgs = db
      .prepare(
        `SELECT id, conversation_id, processing_error, created_at
         FROM messages
         WHERE processing_status = 'failed'
         ORDER BY created_at DESC
         LIMIT 10`
      )
      .all() as Array<{
      id: string;
      conversation_id: string;
      processing_error: string | null;
      created_at: string;
    }>;

    for (const fm of failedMsgs) {
      failureAnalysis.push({
        id: `fail:msg:${fm.id}`,
        whatHappened: 'עיבוד או שליחת הודעה הסתיימו בכישלון',
        where: `שיחה ${fm.conversation_id} (הודעה ${fm.id})`,
        when: fm.created_at,
        severity: 'high',
        knownFacts: [
          `סטטוס שמור ב-DB: failed`,
          fm.processing_error
            ? `שגיאה מדווחת: ${fm.processing_error.slice(0, 180)}`
            : 'לא נשמרה מחרוזת שגיאה מפורטת',
        ],
        hypotheses: [
          'ייתכן ניתוק רגעי ב-WhatsApp או timeout בזמן השליחה (יש לאמת מול לוג הפעילות).',
        ],
        recoveryOption: 'בדיקה ידנית של השיחה לפני כל שליחה חוזרת כדי למנוע כפילות.',
        suggestedTest: 'הרצת סימולציה מבודדת לאותו תרחיש שיחה.',
      });
    }
  } catch {
    // Non-fatal
  }

  return { proactiveIssues, failureAnalysis };
}

// --- Data Quality Monitor (READ-ONLY — never auto-mutates sensitive data!) ---

export function runDataQualityMonitor(): DataQualityIssueItem[] {
  const issues: DataQualityIssueItem[] = [];

  try {
    const customers = listCustomers();
    const seenPhones = new Map<string, number>();
    for (const c of customers) {
      const norm = normalizePhoneNumber(c.phone) ?? '';
      if (!c.fullName.trim()) {
        issues.push({
          id: `dq:cust-name:${c.id}`,
          category: 'missing_name',
          severity: 'low',
          entityType: 'customer',
          entityId: String(c.id),
          title: 'לקוח ללא שם מלא',
          detail: `טלפון ${c.phone} חסר שם תצוגה.`,
          autoFixAllowed: false,
        });
      }
      if (!norm) {
        issues.push({
          id: `dq:cust-phone:${c.id}`,
          category: 'invalid_phone',
          severity: 'high',
          entityType: 'customer',
          entityId: String(c.id),
          title: 'מספר טלפון לא תקין בכרטיס לקוח',
          detail: `הערך "${c.phone}" לא ניתן לנרמול.`,
          autoFixAllowed: false,
        });
      } else {
        const count = (seenPhones.get(norm) ?? 0) + 1;
        seenPhones.set(norm, count);
        if (count > 1) {
          issues.push({
            id: `dq:cust-dup:${c.id}`,
            category: 'duplicate_record',
            severity: 'medium',
            entityType: 'customer',
            entityId: String(c.id),
            title: 'חשד לכפילות לקוחות לפי טלפון',
            detail: `המספר ${norm} מופיע יותר מפעם אחת במאגר הלקוחות.`,
            autoFixAllowed: false,
          });
        }
      }
    }
  } catch {
    // Non-fatal
  }

  try {
    const leads = listLeads();
    const leadPhones = new Map<string, number>();
    for (const l of leads) {
      const norm = normalizePhoneNumber(l.phone) ?? '';
      if (l.status === 'converted' && l.pipelineStage !== 'joined') {
        issues.push({
          id: `dq:lead-conflict:${l.id}`,
          category: 'status_conflict',
          severity: 'medium',
          entityType: 'lead',
          entityId: String(l.id),
          title: `סתירת סטטוס ליד: ${l.fullName || l.phone}`,
          detail: `status='converted' אך pipelineStage='${l.pipelineStage ?? 'לא הוגדר'}'.`,
          autoFixAllowed: false,
        });
      }
      if (norm) {
        const cnt = (leadPhones.get(norm) ?? 0) + 1;
        leadPhones.set(norm, cnt);
        if (cnt > 1) {
          issues.push({
            id: `dq:lead-dup:${l.id}`,
            category: 'duplicate_record',
            severity: 'medium',
            entityType: 'lead',
            entityId: String(l.id),
            title: 'חשד לכפילות לידים לפי טלפון',
            detail: `המספר ${norm} מופיע בכמה רשומות ליד.`,
            autoFixAllowed: false,
          });
        }
      }
    }
  } catch {
    // Non-fatal
  }

  try {
    const tasks = listTasks({ status: 'open' });
    for (const t of tasks) {
      if (t.isOverdue && !t.assignee.trim()) {
        issues.push({
          id: `dq:task-unassigned:${t.id}`,
          category: 'overdue_unassigned_task',
          severity: 'high',
          entityType: 'task',
          entityId: String(t.id),
          title: `משימה באיחור ללא אחראי: ${t.title}`,
          detail: 'מומלץ לשייך אחראי ולעדכן תאריך יעד.',
          autoFixAllowed: false,
        });
      }
    }
  } catch {
    // Non-fatal
  }

  return issues.slice(0, 60);
}

// --- Customer Privacy Center ---

export function getPrivacyCenterReport(): PrivacyCenterReport {
  const specs = [
    { category: 'שיחות WhatsApp', tableName: 'conversations', purpose: 'ניהול שירות ומעקב פניות', retentionPolicy: 'לפי מדיניות שמירת שירות העסק', containsPersonalData: true },
    { category: 'הודעות', tableName: 'messages', purpose: 'הקשר שיחה, איכות ובקרת אמינות', retentionPolicy: 'שמירה מצומצמת להיסטוריה פעילה', containsPersonalData: true },
    { category: 'זיכרון שיחה מובנה', tableName: 'conversation_state', purpose: 'שמירת העדפות והקשר לאורך השיחה', retentionPolicy: 'ניתן לאיפוס לפי בקשת פרטיות', containsPersonalData: true },
    { category: 'לידים ומכירות', tableName: 'leads', purpose: 'ניהול תהליכי התעניינות והרשמה', retentionPolicy: 'נשמר עד להסרה/סגירת טיפול', containsPersonalData: true },
    { category: 'לקוחות', tableName: 'customers', purpose: 'כרטיס לקוח ושירות שוטף', retentionPolicy: 'לפי מדיניות העסק והדין החל', containsPersonalData: true },
    { category: 'משוב והצעות ידע', tableName: 'ai_feedback_entries', purpose: 'שיפור איכות הבוט באישור מנהל בלבד', retentionPolicy: 'ללא סיסמאות או מפתחות API', containsPersonalData: false },
  ];

  const storedCategories = specs.map((s) => {
    let rowCount = 0;
    if (tableExists(s.tableName)) {
      try {
        rowCount = Number(
          (db.prepare(`SELECT COUNT(*) AS c FROM ${s.tableName}`).get() as { c: number }).c ?? 0
        );
      } catch {
        rowCount = 0;
      }
    }
    return { ...s, rowCount };
  });

  let optOutCount = 0;
  if (tableExists('conversation_state')) {
    try {
      const rows = db.prepare('SELECT context_json FROM conversation_state').all() as Array<{ context_json: string | null }>;
      optOutCount += rows.filter((r) => {
        if (!r.context_json) return false;
        return r.context_json.includes('"optOutRequested":true');
      }).length;
    } catch {
      // ignore
    }
  }
  if (tableExists('blocked_numbers')) {
    try {
      optOutCount += Number(
        (db.prepare('SELECT COUNT(*) AS c FROM blocked_numbers').get() as { c: number }).c ?? 0
      );
    } catch {
      // ignore
    }
  }

  let pendingPrivacyTicketsCount = 0;
  if (tableExists('service_tickets')) {
    try {
      pendingPrivacyTicketsCount = Number(
        (
          db
            .prepare(
              "SELECT COUNT(*) AS c FROM service_tickets WHERE category = 'privacy_request' AND status NOT IN ('resolved','closed')"
            )
            .get() as { c: number }
        ).c ?? 0
      );
    } catch {
      pendingPrivacyTicketsCount = 0;
    }
  }

  return {
    storedCategories,
    optOutCount,
    pendingPrivacyTicketsCount,
    sensitiveDataSafeguards: [
      'אין חשיפת מפתחות API או סיסמאות בלוגים או לממשק הלקוח.',
      'הודעות לקוחות מסומנות כמידע בלתי מהימן להגנה מפני הזרקת הוראות.',
      'ייצוא שיחות מסתיר טלפון מלא ואינו מייצא תמלולים מלאים.',
      'בקשות הסרה מהודעות (Opt-out) חוסמות הצעות מכירה ופולואו-אפ.',
    ],
  };
}

// --- Release Readiness Gate ---

export function getReleaseReadinessReport(): ReleaseReadinessReport {
  const health = computeSystemHealthScore();
  const backups = listBackups();
  const flags = listFeatureFlags();
  const experimentalLive = flags.filter((f) => f.environmentScope === 'experimental' && f.enabled);

  const checks: ReleaseReadinessCheck[] = [
    {
      key: 'db_access',
      label: 'גישה ותקינות SQLite',
      status: health.components.find((c) => c.key === 'database')?.status === 'healthy' ? 'pass' : 'fail',
      critical: true,
      detail: health.components.find((c) => c.key === 'database')?.detail ?? '',
    },
    {
      key: 'wa_connection',
      label: 'זמינות WhatsApp',
      status:
        health.components.find((c) => c.key === 'whatsapp')?.status === 'healthy'
          ? 'pass'
          : health.components.find((c) => c.key === 'whatsapp')?.status === 'degraded'
            ? 'warn'
            : 'fail',
      critical: true,
      detail: health.components.find((c) => c.key === 'whatsapp')?.detail ?? '',
    },
    {
      key: 'gemini_config',
      label: 'תצורת AI וגיבוי מקומי',
      status: isGeminiConfigured() ? 'pass' : 'warn',
      critical: false,
      detail: isGeminiConfigured()
        ? 'GEMINI_API_KEY מוגדר בשרת'
        : 'חסר מפתח GEMINI_API_KEY — המענה פועל דרך fastReply וגיבוי בטוח בלבד',
    },
    {
      key: 'backups',
      label: 'זמינות גיבויים',
      status: backups.length > 0 ? 'pass' : 'warn',
      critical: false,
      detail: backups.length > 0 ? `נמצאו ${backups.length} גיבויים זמינים` : 'מומלץ ליצור גיבוי לפני עלייה לאוויר',
    },
    {
      key: 'experimental_flags',
      label: 'דגלי פיצ׳רים ניסיוניים',
      status: experimentalLive.length === 0 ? 'pass' : 'warn',
      critical: false,
      detail:
        experimentalLive.length === 0
          ? 'אין פיצ׳רים ניסיוניים מופעלים אוטומטית'
          : `${experimentalLive.length} דגלים ניסיוניים פעילים: ${experimentalLive.map((f) => f.flagKey).join(', ')}`,
    },
  ];

  const blockers = checks
    .filter((c) => c.critical && c.status === 'fail')
    .map((c) => `${c.label}: ${c.detail}`);

  return {
    readyForRelease: blockers.length === 0,
    blockers,
    checks,
    checkedAt: new Date().toISOString(),
  };
}

// --- Human Copilot & Smart Task Proposals ---

function detectTaskProposals(params: {
  conversationId: string;
  contactName: string;
  lastInbound: string;
  requiresHuman: boolean;
  isComplaint: boolean;
  existingServiceTopic: string | null;
}): SmartTaskProposal[] {
  const proposals: SmartTaskProposal[] = [];
  const openTasks = listTasks({ status: 'open' }).filter(
    (t) => t.relatedConversationId === params.conversationId
  );
  const hasSimilar = (keyword: string) =>
    openTasks.some((t) => t.title.includes(keyword) || t.description.includes(keyword));

  const todayPlusOne = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  if (params.isComplaint || params.existingServiceTopic === 'billing') {
    proposals.push({
      id: `task-prop:complaint:${params.conversationId}`,
      title: `טיפול דחוף בפנייה/תלונה: ${params.contactName}`,
      description: `תוכן אחרון מהלקוח: "${params.lastInbound.slice(0, 180)}"`,
      priority: 'urgent',
      dueDateSuggested: new Date().toISOString().slice(0, 10),
      assigneeSuggested: 'מנהל סטודיו',
      reason: 'זוהתה תלונה או בעיית חיוב הדורשת טיפול אנושי מיידי.',
      alreadyExists: hasSimilar('תלונה') || hasSimilar('טיפול דחוף'),
    });
  } else if (params.requiresHuman) {
    proposals.push({
      id: `task-prop:handoff:${params.conversationId}`,
      title: `חזרה ללקוח שביקש נציג: ${params.contactName}`,
      description: `בקשה אחרונה: "${params.lastInbound.slice(0, 180)}"`,
      priority: 'high',
      dueDateSuggested: todayPlusOne,
      assigneeSuggested: 'צוות קבלה',
      reason: 'השיחה סומנה כדורשת מענה אנושי.',
      alreadyExists: hasSimilar('נציג') || hasSimilar('חזרה ללקוח'),
    });
  } else if (/לחזור\s+אליי|תחזור\s+אליי|תתקשרו/.test(params.lastInbound)) {
    proposals.push({
      id: `task-prop:callback:${params.conversationId}`,
      title: `תיאום שיחה חוזרת: ${params.contactName}`,
      description: `הלקוח ביקש שיחזרו אליו: "${params.lastInbound.slice(0, 180)}"`,
      priority: 'medium',
      dueDateSuggested: todayPlusOne,
      assigneeSuggested: 'צוות מכירות',
      reason: 'בקשה מפורשת לחזרה טלפונית/הודעת המשך.',
      alreadyExists: hasSimilar('שיחה חוזרת'),
    });
  }

  return proposals;
}

export function buildHumanCopilotReport(conversationId: string): HumanCopilotReport | null {
  const conv = db
    .prepare('SELECT id, phone, contact_name, manual_takeover FROM conversations WHERE id = ? LIMIT 1')
    .get(conversationId) as
    | { id: string; phone: string; contact_name: string; manual_takeover: number }
    | undefined;
  if (!conv) return null;

  const messages = getMessagesForConversation(conversationId, 60);
  const normPhone = normalizePhoneNumber(conv.phone) ?? conv.phone;
  const state = getConversationState(conversationId, normPhone);
  const inboundMsgs = messages.filter((m) => m.direction === 'inbound');
  const lastInbound = inboundMsgs[inboundMsgs.length - 1]?.content ?? '';

  const leadRow = tableExists('leads')
    ? (db
        .prepare('SELECT status FROM leads WHERE conversation_id = ? OR phone = ? ORDER BY updated_at DESC LIMIT 1')
        .get(conversationId, conv.phone) as { status: string } | undefined)
    : undefined;
  const custRow = tableExists('customers')
    ? (db
        .prepare('SELECT status FROM customers WHERE conversation_id = ? OR phone = ? LIMIT 1')
        .get(conversationId, conv.phone) as { status: string } | undefined)
    : undefined;

  const outcome = planAndTraceTurn({
    userText: lastInbound || 'היי',
    prevState: state,
    settings: getBotSettings(),
  });

  const graphTurns = inboundMsgs.slice(-8).map((m, idx) => ({
    turnIndex: idx + 1,
    intent: idx === inboundMsgs.length - 1 ? outcome.resolved.primaryIntent : (state.lastIntent ?? 'general_ai'),
    topicSwitched: idx > 0 && idx === inboundMsgs.slice(-8).length - 1 ? outcome.resolved.topicSwitched : false,
    objection: idx === inboundMsgs.slice(-8).length - 1 ? outcome.resolved.detectedObjection : null,
    isSelfCorrection: idx === inboundMsgs.slice(-8).length - 1 ? outcome.resolved.isSelfCorrection : false,
    handoffRequested: idx === inboundMsgs.slice(-8).length - 1 ? outcome.resolved.handoffConfirmedNow : false,
    missingInfo: idx === inboundMsgs.slice(-8).length - 1 ? outcome.trace.missingInfo : [],
  }));

  const intentGraph = buildIntentGraph(graphTurns, outcome.resolved.nextState);
  const journey = computeCustomerJourney({
    state: outcome.resolved.nextState,
    leadStatus: leadRow?.status ?? null,
    customerStatus: custRow?.status ?? null,
  });

  const contradictionAlerts: string[] = [];
  if (leadRow?.status === 'converted' && state.customerSegment === 'new') {
    contradictionAlerts.push('הליד מסומן כמומר ללקוח, אך זיכרון השיחה עדיין מסווג כלקוח חדש.');
  }
  if (state.optOutRequested) {
    contradictionAlerts.push('הלקוח ביקש להפסיק הודעות יזומות — אין לשלוח פולואו-אפ שיווקי.');
  }

  const taskProposals = detectTaskProposals({
    conversationId,
    contactName: conv.contact_name || conv.phone,
    lastInbound,
    requiresHuman: outcome.trace.requiresHuman,
    isComplaint: outcome.resolved.isComplaint || outcome.resolved.toneHint === 'frustrated',
    existingServiceTopic: outcome.resolved.existingServiceTopic,
  });

  return {
    conversationId,
    customerSummary: `${conv.contact_name || conv.phone} · ${inboundMsgs.length} הודעות נכנסות · שלב: ${journey.currentStageLabel}`,
    whatCustomerWants: outcome.trace.goal,
    suggestedReply: lastInbound ? outcome.reply : null,
    suggestedReplyQuality: outcome.qualityCheck,
    missingInfo: outcome.trace.missingInfo,
    openQuestions: state.openQuestions ?? [],
    contradictionAlerts,
    nextAction: journey.nextPossibleStep,
    decisionTrace: outcome.trace,
    intentGraph,
    journey,
    taskProposals,
    neverAutoSends: true,
  };
}

export function approveTaskProposal(params: {
  conversationId: string;
  title: string;
  description: string;
  priority: SmartTaskProposal['priority'];
  dueDate?: string | null;
  assignee?: string;
}): { created: boolean; duplicate: boolean; taskId: number | null; title: string } {
  const existing = listTasks({ status: 'open' }).find(
    (t) =>
      t.relatedConversationId === params.conversationId &&
      t.title.trim() === params.title.trim()
  );
  if (existing) {
    return { created: false, duplicate: true, taskId: existing.id, title: existing.title };
  }
  const task = createTask({
    title: params.title,
    description: params.description,
    assignee: params.assignee ?? '',
    dueDate: params.dueDate ?? null,
    priority: params.priority,
    status: 'open',
    relatedConversationId: params.conversationId,
  });
  logActivity({
    category: 'bot_action',
    level: 'info',
    title: `נוצרה משימה מאושרת מ-Copilot: ${task.title}`,
    conversationId: params.conversationId,
  });
  return { created: true, duplicate: false, taskId: task.id, title: task.title };
}

// --- Read-Only Conversation Replay ---

export function buildConversationReplay(conversationId: string): ConversationReplayReport | null {
  const exists = db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(conversationId);
  if (!exists) return null;

  const messages = db
    .prepare(
      `SELECT id, direction, sender_type, content, processing_status, processing_error, created_at
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC
       LIMIT 150`
    )
    .all(conversationId) as Array<{
    id: string;
    direction: ConversationReplayEntry['direction'];
    sender_type: ConversationReplayEntry['senderType'];
    content: string;
    processing_status: ConversationReplayEntry['processingStatus'];
    processing_error: string | null;
    created_at: string;
  }>;
  const seenKey = new Set<string>();
  let duplicatesCount = 0;
  let failuresCount = 0;
  let maxGapSeconds = 0;
  let prevMs: number | null = null;

  const entries: ConversationReplayEntry[] = messages.map((m, idx) => {
    const key = `${m.direction}:${m.sender_type}:${m.content.trim().slice(0, 120)}`;
    const isDuplicate = m.content.trim().length > 0 && seenKey.has(key);
    if (isDuplicate) duplicatesCount += 1;
    seenKey.add(key);

    const isFailure = m.processing_status === 'failed';
    if (isFailure) failuresCount += 1;

    const curMs = Date.parse(m.created_at);
    const gapSeconds =
      prevMs !== null && Number.isFinite(curMs) && curMs >= prevMs
        ? Math.round((curMs - prevMs) / 1000)
        : null;
    if (gapSeconds !== null && gapSeconds > maxGapSeconds) {
      maxGapSeconds = gapSeconds;
    }
    if (Number.isFinite(curMs)) prevMs = curMs;

    return {
      id: m.id,
      order: idx + 1,
      direction: m.direction,
      senderType: m.sender_type,
      content: m.content,
      processingStatus: m.processing_status ?? null,
      processingError: m.processing_error ?? null,
      createdAt: m.created_at,
      isDuplicate,
      isFailure,
      gapSecondsFromPrevious: gapSeconds,
    };
  });

  return {
    conversationId,
    totalMessages: entries.length,
    duplicatesCount,
    failuresCount,
    maxGapSeconds,
    entries,
    readOnly: true,
  };
}

// --- Smart Search 2.0 (Natural-Language Hebrew Query Parser) ---

export function runSmartSearch(rawQuery: string): SmartSearchReport {
  const query = rawQuery.trim().slice(0, 160);
  const matches: SmartSearchMatch[] = [];

  if (!query) {
    return {
      query: '',
      interpretedIntent: 'חיפוש ריק',
      appliedFilterLabel: 'יש להקליד מונח או בקשה בשפה טבעית',
      totalMatches: 0,
      matches: [],
      note: 'דוגמאות: "מצא שיחות שמחכות לנציג", "פניות בנושא מחיר", "משימות באיחור".',
    };
  }

  let interpretedIntent = 'חיפוש טקסט חופשי';
  let appliedFilterLabel = `התאמה ל-"${query}"`;

  if (/(?:מחכות|ממתינות|ביקשו).*(?:נציג|מנהל|אדם)|טיפול\s+אנושי/.test(query)) {
    interpretedIntent = 'איתור שיחות הממתינות לנציג אנושי';
    appliedFilterLabel = 'manual_takeover = 1';
    const rows = db
      .prepare(
        `SELECT c.id, c.contact_name, c.phone,
                (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_text
         FROM conversations c WHERE c.manual_takeover = 1
         ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 25`
      )
      .all() as Array<{ id: string; contact_name: string; phone: string; last_message_text: string | null }>;
    for (const r of rows) {
      matches.push({
        entityType: 'conversation',
        id: r.id,
        title: r.contact_name || r.phone,
        subtitle: r.last_message_text ?? r.phone,
        source: 'conversations',
        badge: 'ממתין לנציג',
      });
    }
  } else if (/(?:משימות|משימה).*(?:איחור|עבר|פתוחות|דחופות)|באיחור/.test(query)) {
    interpretedIntent = 'איתור משימות באיחור או פתוחות';
    appliedFilterLabel = 'משימות באיחור (isOverdue)';
    const overdue = listTasks({ status: 'open' }).filter((t) => t.isOverdue || query.includes('פתוחות'));
    for (const t of overdue.slice(0, 25)) {
      matches.push({
        entityType: 'task',
        id: String(t.id),
        title: t.title,
        subtitle: t.dueDate ? `יעד: ${t.dueDate} · ${t.assignee || 'ללא אחראי'}` : t.assignee || 'ללא אחראי',
        source: 'studio_tasks',
        badge: t.isOverdue ? 'באיחור' : t.status,
      });
    }
  } else if (/(?:מחיר|מחירים|כמה\s+עולה|עלות|מנוי)/.test(query)) {
    interpretedIntent = 'איתור פניות בנושא מחיר ומסלולים';
    appliedFilterLabel = 'הודעות המכילות מונחי תמחור';
    const rows = db
      .prepare(
        `SELECT DISTINCT c.id, c.contact_name, c.phone, m.content
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE m.direction = 'inbound' AND (m.content LIKE '%מחיר%' OR m.content LIKE '%כמה עולה%' OR m.content LIKE '%מנוי%')
         ORDER BY m.created_at DESC
         LIMIT 25`
      )
      .all() as Array<{ id: string; contact_name: string; phone: string; content: string }>;
    for (const r of rows) {
      matches.push({
        entityType: 'conversation',
        id: r.id,
        title: r.contact_name || r.phone,
        subtitle: r.content.slice(0, 120),
        source: 'messages',
        badge: 'נושא מחיר',
      });
    }
  } else if (/(?:לא\s+הבין|כשל|נכשל|שגיאה|גיבוי)/.test(query)) {
    interpretedIntent = 'איתור שיחות עם כשלים או חוסר הבנה';
    appliedFilterLabel = 'processing_status = failed';
    const rows = db
      .prepare(
        `SELECT DISTINCT c.id, c.contact_name, c.phone, m.content
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE m.processing_status = 'failed'
         ORDER BY m.created_at DESC
         LIMIT 25`
      )
      .all() as Array<{ id: string; contact_name: string; phone: string; content: string }>;
    for (const r of rows) {
      matches.push({
        entityType: 'conversation',
        id: r.id,
        title: r.contact_name || r.phone,
        subtitle: r.content.slice(0, 120),
        source: 'messages',
        badge: 'כשל עיבוד',
      });
    }
  } else {
    const like = `%${query}%`;
    const convs = db
      .prepare(
        `SELECT c.id, c.contact_name, c.phone,
                (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_text
         FROM conversations c
         WHERE c.contact_name LIKE ? OR c.phone LIKE ?
            OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ?)
         ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 15`
      )
      .all(like, like, like) as Array<{ id: string; contact_name: string; phone: string; last_message_text: string | null }>;
    for (const r of convs) {
      matches.push({
        entityType: 'conversation',
        id: r.id,
        title: r.contact_name || r.phone,
        subtitle: r.last_message_text ?? r.phone,
        source: 'conversations',
        badge: 'שיחה',
      });
    }
    const leads = listLeads({ search: query }).slice(0, 10);
    for (const l of leads) {
      matches.push({
        entityType: 'lead',
        id: String(l.id),
        title: l.fullName || l.phone,
        subtitle: `${l.phone} · ${l.status}`,
        source: 'leads',
        badge: 'ליד',
      });
    }
    const tasks = listTasks({ search: query }).slice(0, 10);
    for (const t of tasks) {
      matches.push({
        entityType: 'task',
        id: String(t.id),
        title: t.title,
        subtitle: t.description.slice(0, 100),
        source: 'studio_tasks',
        badge: 'משימה',
      });
    }
  }

  return {
    query,
    interpretedIntent,
    appliedFilterLabel,
    totalMatches: matches.length,
    matches,
    note: 'כל התוצאות נלקחו ישירות ממסד הנתונים המורשה ללא המצאת נתונים.',
  };
}

// --- Overview Aggregator ---

export function getAiLabOverview(): AiLabOverviewReport {
  ensureIntelligenceLabSchema();
  const healthScore = computeSystemHealthScore();
  const { proactiveIssues, failureAnalysis } = detectProactiveIssuesAndFailures();
  const dataQualityIssues = runDataQualityMonitor();
  const knowledgeGaps = detectKnowledgeGaps();
  const privacyCenter = getPrivacyCenterReport();
  const releaseReadiness = getReleaseReadinessReport();

  const savedSimulations = Number(
    (db.prepare('SELECT COUNT(*) AS c FROM ai_simulation_runs').get() as { c: number }).c ?? 0
  );
  const pendingFeedback = Number(
    (db.prepare("SELECT COUNT(*) AS c FROM ai_feedback_entries WHERE review_status = 'pending'").get() as { c: number }).c ?? 0
  );
  const pendingKnowledgeProposals = Number(
    (db.prepare("SELECT COUNT(*) AS c FROM ai_knowledge_proposals WHERE status IN ('draft','pending_approval')").get() as { c: number }).c ?? 0
  );
  const approvedKnowledgeProposals = Number(
    (db.prepare("SELECT COUNT(*) AS c FROM ai_knowledge_proposals WHERE status = 'approved'").get() as { c: number }).c ?? 0
  );
  const enabledFeatureFlags = Number(
    (db.prepare('SELECT COUNT(*) AS c FROM system_feature_flags WHERE enabled = 1').get() as { c: number }).c ?? 0
  );

  return {
    generatedAt: new Date().toISOString(),
    healthScore,
    proactiveIssues,
    failureAnalysis,
    dataQualityIssues,
    knowledgeGaps,
    privacyCenter,
    releaseReadiness,
    counts: {
      savedSimulations,
      pendingFeedback,
      pendingKnowledgeProposals,
      approvedKnowledgeProposals,
      enabledFeatureFlags,
    },
  };
}
