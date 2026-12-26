import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  CheckCircle2,
  Copy,
  Download,
  FlaskConical,
  GitCompareArrows,
  History,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AiErrorCategory,
  AiFeedbackRecord,
  AiFeedbackVerdict,
  AiLabOverviewReport,
  FeatureFlagRecord,
  KnowledgeProposalHistoryRecord,
  KnowledgeProposalRecord,
  KnowledgeProposalStatus,
  ReviewDecisionStatus,
  SavedSimulationRecord,
  SimulationComparisonResult,
  SimulationRunResult,
  SimulatorEngineVariant,
  SimulatorPresetId,
  SmartSearchReport,
  SpecialistAgentDefinition,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { EmptyState, InlineBanner, KpiCard, PageHeader, SkeletonRows } from './ui.tsx';
import type { NavSection } from './Sidebar.tsx';

type LabTab = 'simulator' | 'training' | 'health' | 'search';

interface SimulatorPresetMeta {
  id: SimulatorPresetId;
  label: string;
  customerSegment: 'unknown' | 'new' | 'existing';
  messages: string[];
  description: string;
}

const ERROR_CATEGORY_LABELS: Record<AiErrorCategory, string> = {
  wrong_info: 'מידע שגוי',
  irrelevant: 'לא רלוונטי',
  too_long: 'ארוך מדי',
  too_short: 'קצר מדי',
  context_loss: 'אובדן הקשר',
  wrong_segment: 'סיווג לקוח שגוי',
  repetition: 'חזרה מיותרת',
  bad_sales_push: 'דחיפה מכירתית מיותרת',
  unverified_promise: 'הבטחה לא מאומתת',
  unnecessary_handoff: 'העברה מיותרת לנציג',
  missed_handoff: 'פספוס העברה לנציג',
};

const PROPOSAL_STATUS_LABELS: Record<KnowledgeProposalStatus, string> = {
  draft: 'טיוטה',
  pending_approval: 'ממתין לאישור',
  approved: 'מאושר',
  rejected: 'נדחה',
  archived: 'בארכיון',
};

const VARIANT_LABELS: Record<SimulatorEngineVariant, string> = {
  standard: 'סטנדרטי',
  concise: 'תמציתי',
  warm: 'חם ואישי',
};

const ENGINE_LABELS: Record<string, string> = {
  fast_reply: 'מענה מהיר',
  gemini_required: 'דורש Gemini',
  handoff: 'העברה לנציג',
  safety_block: 'חסימת אבטחה',
  clarify: 'בקשת הבהרה',
};

const PERMISSION_LABELS: Record<string, string> = {
  read_only: 'קריאה בלבד',
  data_mutation: 'כתיבה מבוקרת',
  requires_approval: 'דורש אישור',
  forbidden: 'אסור',
};

const SCOPE_LABELS: Record<FeatureFlagRecord['environmentScope'], { label: string; cls: string }> = {
  live_safe: { label: 'בטוח לייצור', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  test_only: { label: 'בדיקות בלבד', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  experimental: { label: 'ניסיוני', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
};

const SEARCH_PRESETS = [
  'שיחות שמחכות לנציג',
  'פניות בנושא מחיר',
  'משימות באיחור',
  'כשלים בעיבוד',
  'לקוחות עם הקפאה',
];

interface AiLabViewProps {
  onOpenConversation?: (conversationId: string) => void;
  onNavigate?: (section: NavSection) => void;
}

export function AiLabView({ onOpenConversation, onNavigate }: AiLabViewProps) {
  const [activeTab, setActiveTab] = useState<LabTab>('simulator');
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);

  // Core overview / registry
  const [overview, setOverview] = useState<AiLabOverviewReport | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [agents, setAgents] = useState<SpecialistAgentDefinition[]>([]);
  const [presets, setPresets] = useState<SimulatorPresetMeta[]>([]);
  const [flags, setFlags] = useState<FeatureFlagRecord[]>([]);
  const [updatingFlagKey, setUpdatingFlagKey] = useState<string | null>(null);

  // Simulator 2.0 state
  const [presetId, setPresetId] = useState<SimulatorPresetId>('new_customer');
  const [engineVariant, setEngineVariant] = useState<SimulatorEngineVariant>('standard');
  const [customerSegment, setCustomerSegment] = useState<'unknown' | 'new' | 'existing'>('new');
  const [simMessages, setSimMessages] = useState<string[]>(['היי, כמה עולה מנוי חודשי אצלכם?', 'ואיך נרשמים לאימון ניסיון?']);
  const [newTurnDraft, setNewTurnDraft] = useState('');
  const [saveTitle, setSaveTitle] = useState('');
  const [simRunning, setSimRunning] = useState(false);
  const [simComparing, setSimComparing] = useState(false);
  const [simResult, setSimResult] = useState<SimulationRunResult | null>(null);
  const [simComparison, setSimComparison] = useState<SimulationComparisonResult | null>(null);
  const [savedSims, setSavedSims] = useState<SavedSimulationRecord[]>([]);
  const [expandedTurn, setExpandedTurn] = useState<number | null>(null);

  // Training & Knowledge state
  const [feedbackList, setFeedbackList] = useState<AiFeedbackRecord[]>([]);
  const [feedbackFilter, setFeedbackFilter] = useState<ReviewDecisionStatus | 'all'>('all');
  const [fbCustomerMsg, setFbCustomerMsg] = useState('');
  const [fbBotReply, setFbBotReply] = useState('');
  const [fbCorrected, setFbCorrected] = useState('');
  const [fbVerdict, setFbVerdict] = useState<AiFeedbackVerdict>('needs_fix');
  const [fbErrorCat, setFbErrorCat] = useState<AiErrorCategory>('wrong_info');
  const [fbExplanation, setFbExplanation] = useState('');
  const [fbSubmitting, setFbSubmitting] = useState(false);

  const [proposals, setProposals] = useState<KnowledgeProposalRecord[]>([]);
  const [proposalFilter, setProposalFilter] = useState<KnowledgeProposalStatus | 'all'>('all');
  const [propTopic, setPropTopic] = useState('');
  const [propQuestion, setPropQuestion] = useState('');
  const [propAnswer, setPropAnswer] = useState('');
  const [propCategory, setPropCategory] = useState('faq');
  const [propChangeNote, setPropChangeNote] = useState('');
  const [propSubmitting, setPropSubmitting] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState<number | null>(null);
  const [proposalHistory, setProposalHistory] = useState<Record<number, KnowledgeProposalHistoryRecord[]>>({});

  // Smart Search 2.0 state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchReport, setSearchReport] = useState<SmartSearchReport | null>(null);

  const loadAllBase = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const [ov, ag, fl, ss] = await Promise.all([
        api.getAiLabOverview(),
        api.getAiLabAgents(),
        api.listFeatureFlags(),
        api.listSavedSimulations(),
      ]);
      setOverview(ov);
      setAgents(ag.agents);
      setPresets(ag.presets);
      setFlags(fl.flags);
      setSavedSims(ss.simulations);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת נתוני מעבדת AI.' });
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadTrainingData = useCallback(async () => {
    try {
      const [fb, kp] = await Promise.all([
        api.listAiFeedback(feedbackFilter),
        api.listKnowledgeProposals(proposalFilter),
      ]);
      setFeedbackList(fb.feedback);
      setProposals(kp.proposals);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת נתוני האימון והידע.' });
    }
  }, [feedbackFilter, proposalFilter]);

  useEffect(() => {
    void loadAllBase();
  }, [loadAllBase]);

  useEffect(() => {
    if (activeTab === 'training') {
      void loadTrainingData();
    }
  }, [activeTab, loadTrainingData]);

  function handleSelectPreset(preset: SimulatorPresetMeta) {
    setPresetId(preset.id);
    setCustomerSegment(preset.customerSegment);
    setSimMessages([...preset.messages]);
    setSaveTitle(preset.label);
    setSimComparison(null);
  }

  function handleAddTurn() {
    const trimmed = newTurnDraft.trim();
    if (!trimmed) return;
    setSimMessages((prev) => [...prev, trimmed]);
    setNewTurnDraft('');
  }

  async function handleRunSimulation() {
    if (simMessages.length === 0 || simRunning) return;
    setSimRunning(true);
    setSimComparison(null);
    setBanner(null);
    try {
      const res = await api.runSimulation({
        presetId,
        customerSegment,
        engineVariant,
        messages: simMessages,
      });
      setSimResult(res);
      setExpandedTurn(0);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בהרצת הסימולציה.' });
    } finally {
      setSimRunning(false);
    }
  }

  async function handleCompareAB() {
    if (simMessages.length === 0 || simComparing) return;
    setSimComparing(true);
    setBanner(null);
    try {
      const comp = await api.compareSimulations({
        presetId,
        customerSegment,
        messages: simMessages,
        variantA: 'standard',
        variantB: 'concise',
      });
      setSimComparison(comp);
      setSimResult(comp.variantA);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בהשוואת הגרסאות.' });
    } finally {
      setSimComparing(false);
    }
  }

  async function handleSaveSimulation() {
    const title = saveTitle.trim() || `תרחיש ${presetId}`;
    if (simMessages.length === 0) return;
    try {
      const res = await api.saveSimulation({
        title,
        scenarioGroup: presetId,
        presetId,
        engineVariant,
        messages: simMessages,
      });
      setSavedSims((prev) => [res.simulation, ...prev]);
      setBanner({ type: 'success', text: `התרחיש "${res.simulation.title}" נשמר בסביבה מבודדת.` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשמירת הסימולציה.' });
    }
  }

  async function handleDuplicateSim(id: number) {
    try {
      const res = await api.duplicateSimulation(id);
      setSavedSims((prev) => [res.simulation, ...prev]);
      setBanner({ type: 'success', text: 'התרחיש שוכפל בהצלחה.' });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשכפול התרחיש.' });
    }
  }

  async function handleDeleteSim(id: number) {
    try {
      await api.deleteSimulation(id);
      setSavedSims((prev) => prev.filter((s) => s.id !== id));
      setBanner({ type: 'info', text: 'התרחיש הוסר.' });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה במחיקת התרחיש.' });
    }
  }

  function handleExportSimulationJson() {
    if (!simResult) return;
    const blob = new Blob([JSON.stringify(simResult, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nolimits-simulation-${presetId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleSubmitFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (!fbCustomerMsg.trim() || !fbBotReply.trim() || fbSubmitting) return;
    setFbSubmitting(true);
    setBanner(null);
    try {
      await api.createAiFeedback({
        customerMessage: fbCustomerMsg.trim(),
        botReply: fbBotReply.trim(),
        correctedReply: fbCorrected.trim() || null,
        verdict: fbVerdict,
        errorCategory: fbVerdict === 'approved' ? null : fbErrorCat,
        explanation: fbExplanation.trim(),
      });
      setFbCustomerMsg('');
      setFbBotReply('');
      setFbCorrected('');
      setFbExplanation('');
      setBanner({ type: 'success', text: 'המשוב נשמר והועבר לסקירת מנהל.' });
      await loadTrainingData();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשמירת המשוב.' });
    } finally {
      setFbSubmitting(false);
    }
  }

  async function handleReviewFeedback(id: number, decision: ReviewDecisionStatus) {
    try {
      await api.reviewAiFeedback(id, decision);
      setBanner({ type: 'success', text: decision === 'approved' ? 'המשוב אושר.' : 'המשוב נדחה.' });
      await loadTrainingData();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בעדכון המשוב.' });
    }
  }

  async function handleCreateProposal(e: React.FormEvent) {
    e.preventDefault();
    if (!propTopic.trim() || !propQuestion.trim() || !propAnswer.trim() || propSubmitting) return;
    setPropSubmitting(true);
    setBanner(null);
    try {
      await api.createKnowledgeProposal({
        topicKey: propTopic.trim(),
        category: propCategory,
        questionPattern: propQuestion.trim(),
        proposedAnswer: propAnswer.trim(),
        status: 'pending_approval',
        changeNote: propChangeNote.trim() || 'הצעה חדשה ממעבדת האימון',
      });
      setPropTopic('');
      setPropQuestion('');
      setPropAnswer('');
      setPropChangeNote('');
      setBanner({ type: 'success', text: 'הצעת הידע נוצרה בסטטוס "ממתין לאישור" (לעולם לא מאושרת אוטומטית).' });
      await loadTrainingData();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה ביצירת הצעת הידע.' });
    } finally {
      setPropSubmitting(false);
    }
  }

  async function handleDecideProposal(
    id: number,
    decision: 'approved' | 'rejected' | 'pending_approval' | 'archived'
  ) {
    try {
      await api.decideKnowledgeProposal(id, { decision });
      setBanner({ type: 'success', text: `סטטוס ההצעה עודכן ל-${PROPOSAL_STATUS_LABELS[decision]}.` });
      await loadTrainingData();
      if (expandedHistoryId === id) {
        const hist = await api.getKnowledgeProposalHistory(id);
        setProposalHistory((prev) => ({ ...prev, [id]: hist.history }));
      }
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בעדכון ההצעה.' });
    }
  }

  async function handleToggleHistory(id: number) {
    if (expandedHistoryId === id) {
      setExpandedHistoryId(null);
      return;
    }
    setExpandedHistoryId(id);
    try {
      const hist = await api.getKnowledgeProposalHistory(id);
      setProposalHistory((prev) => ({ ...prev, [id]: hist.history }));
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בטעינת היסטוריית גרסאות.' });
    }
  }

  async function handleRollback(id: number, targetVersion: number) {
    try {
      await api.rollbackKnowledgeProposal(id, targetVersion);
      setBanner({ type: 'success', text: `שוחזרה גרסה ${targetVersion} והועברה לממתין לאישור.` });
      const hist = await api.getKnowledgeProposalHistory(id);
      setProposalHistory((prev) => ({ ...prev, [id]: hist.history }));
      await loadTrainingData();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בשחזור הגרסה.' });
    }
  }

  async function handleToggleFlag(flag: FeatureFlagRecord) {
    setUpdatingFlagKey(flag.flagKey);
    try {
      const res = await api.updateFeatureFlag(flag.flagKey, {
        enabled: !flag.enabled,
        changeNote: !flag.enabled ? 'הופעל ידנית על ידי מנהל' : 'כובה ידנית על ידי מנהל',
      });
      setFlags((prev) => prev.map((f) => (f.flagKey === flag.flagKey ? res.flag : f)));
      setBanner({
        type: 'info',
        text: `הדגל "${res.flag.title}" ${res.flag.enabled ? 'הופעל' : 'כובה'}.`,
      });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בעדכון Feature Flag.' });
    } finally {
      setUpdatingFlagKey(null);
    }
  }

  async function handleSmartSearch(customQuery?: string) {
    const q = (customQuery ?? searchQuery).trim();
    if (!q) return;
    if (customQuery !== undefined) setSearchQuery(customQuery);
    setSearchLoading(true);
    setBanner(null);
    try {
      const res = await api.runSmartSearch(q);
      setSearchReport(res);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'שגיאה בחיפוש החכם.' });
    } finally {
      setSearchLoading(false);
    }
  }

  const tabs: Array<{ id: LabTab; label: string; icon: typeof Sparkles }> = [
    { id: 'simulator', label: 'מעבדת סימולציה 2.0', icon: FlaskConical },
    { id: 'training', label: 'אימון ובסיס ידע', icon: BookOpen },
    { id: 'health', label: 'בריאות, בקרה וסוכנים', icon: ShieldCheck },
    { id: 'search', label: 'חיפוש חכם 2.0', icon: Search },
  ];

  const healthScore = overview?.healthScore;
  const readiness = overview?.releaseReadiness;

  return (
    <div className="space-y-5 nl-fade-in">
      <PageHeader
        title="מעבדת AI ובקרה חכמה"
        description="סימולציה מבודדת ללא שליחת הודעות חיות, ניהול איכות וגרסאות ידע, בריאות מערכת וחיפוש טבעי בעברית."
        icon={Sparkles}
        actions={
          <button
            type="button"
            onClick={() => {
              void loadAllBase();
              if (activeTab === 'training') void loadTrainingData();
            }}
            disabled={loadingOverview}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 border border-white/[0.08] rounded-xl hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
            <span>רענן נתונים</span>
          </button>
        }
      />

      {banner && (
        <InlineBanner
          type={banner.type}
          text={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      {/* Top KPI summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label="ציון בריאות מערכת"
          value={healthScore ? `${healthScore.overallScore}/100` : '—'}
          sublabel={healthScore?.cappedByCritical ? 'מוגבל עקב רכיב קריטי' : 'מבוסס 5 מדדים אמיתיים'}
          icon={Activity}
          tone={
            !healthScore
              ? 'default'
              : healthScore.overallScore >= 80
                ? 'emerald'
                : healthScore.overallScore >= 60
                  ? 'amber'
                  : 'red'
          }
          onClick={() => setActiveTab('health')}
        />
        <KpiCard
          label="סימולציות שמורות"
          value={overview?.counts.savedSimulations ?? savedSims.length}
          sublabel="ריצה מבודדת בלבד"
          icon={FlaskConical}
          tone="blue"
          onClick={() => setActiveTab('simulator')}
        />
        <KpiCard
          label="הצעות ידע ממתינות"
          value={overview?.counts.pendingKnowledgeProposals ?? 0}
          sublabel={`${overview?.counts.approvedKnowledgeProposals ?? 0} מאושרות · ללא אישור אוטומטי`}
          icon={BookOpen}
          tone="violet"
          onClick={() => setActiveTab('training')}
        />
        <KpiCard
          label="מוכנות שחרור"
          value={readiness ? (readiness.readyForRelease ? 'תקין' : 'נחסם') : '—'}
          sublabel={readiness ? `${readiness.blockers.length} חסמים קריטיים` : 'טוען...'}
          icon={ShieldCheck}
          tone={!readiness ? 'default' : readiness.readyForRelease ? 'emerald' : 'amber'}
          onClick={() => setActiveTab('health')}
        />
      </div>

      {/* Internal Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-white/[0.08] pb-3">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap ${
                active
                  ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                  : 'bg-slate-800/60 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ==================== TAB 1: SIMULATOR 2.0 ==================== */}
      {activeTab === 'simulator' && (
        <div className="space-y-5">
          <div className="nl-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-100">
                  תרחישי בדיקה מובנים (15 תרחישים)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  כל סימולציה רצה בזיכרון בלבד — אפס כתיבות למסד החי, אפס הודעות WhatsApp ואפס קריאות API בתשלום.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-lg">
                <Lock className="w-3 h-3" />
                סביבה מבודדת
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p)}
                  className={`px-2.5 py-1.5 text-[11px] font-medium rounded-lg border transition-colors ${
                    presetId === p.id
                      ? 'bg-sky-500/20 text-sky-200 border-sky-400/40'
                      : 'bg-slate-800/70 text-slate-300 border-white/[0.06] hover:bg-slate-700'
                  }`}
                  title={p.description}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-white/[0.06]">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">סגנון מנוע</label>
                <select
                  value={engineVariant}
                  onChange={(e) => setEngineVariant(e.target.value as SimulatorEngineVariant)}
                  className="w-full bg-slate-900/90 border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-slate-100"
                >
                  <option value="standard">סטנדרטי</option>
                  <option value="concise">תמציתי</option>
                  <option value="warm">חם ואישי</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">סוג לקוח</label>
                <select
                  value={customerSegment}
                  onChange={(e) => setCustomerSegment(e.target.value as 'unknown' | 'new' | 'existing')}
                  className="w-full bg-slate-900/90 border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-slate-100"
                >
                  <option value="new">לקוח חדש</option>
                  <option value="existing">מתאמן קיים</option>
                  <option value="unknown">לא ידוע</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">שם לשמירת התרחיש</label>
                <input
                  type="text"
                  value={saveTitle}
                  onChange={(e) => setSaveTitle(e.target.value)}
                  placeholder="לדוגמה: בדיקת שאלת מחיר והתלבטות"
                  className="w-full bg-slate-900/90 border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
                />
              </div>
            </div>

            {/* Editable turns */}
            <div className="space-y-2">
              <p className="text-[11px] font-semibold text-slate-400">הודעות לקוח לסימולציה ({simMessages.length}):</p>
              {simMessages.map((msg, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="text-[11px] font-mono text-slate-500 w-5 shrink-0">{idx + 1}.</span>
                  <input
                    type="text"
                    value={msg}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSimMessages((prev) => prev.map((m, i) => (i === idx ? val : m)));
                    }}
                    className="flex-1 bg-slate-900/80 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setSimMessages((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-slate-400 hover:text-rose-300 rounded-lg"
                    aria-label="הסר הודעה"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={newTurnDraft}
                  onChange={(e) => setNewTurnDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTurn();
                    }
                  }}
                  placeholder="הוסף הודעת לקוח נוספת..."
                  className="flex-1 bg-slate-900/80 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={handleAddTurn}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/[0.08] rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  הוסף
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
              <button
                type="button"
                disabled={simRunning || simMessages.length === 0}
                onClick={() => void handleRunSimulation()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-xl disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{simRunning ? 'מריץ...' : 'הרץ סימולציה'}</span>
              </button>
              <button
                type="button"
                disabled={simComparing || simMessages.length === 0}
                onClick={() => void handleCompareAB()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-violet-200 bg-violet-500/15 border border-violet-400/30 hover:bg-violet-500/25 rounded-xl disabled:opacity-50"
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                <span>{simComparing ? 'משווה...' : 'השוואת A/B (סטנדרטי מול תמציתי)'}</span>
              </button>
              <button
                type="button"
                disabled={simMessages.length === 0}
                onClick={() => void handleSaveSimulation()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 border border-white/[0.08] hover:bg-slate-700 rounded-xl disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>שמור תרחיש</span>
              </button>
              {simResult && (
                <button
                  type="button"
                  onClick={handleExportSimulationJson}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-300 bg-slate-800/70 border border-white/[0.08] hover:bg-slate-700 rounded-xl"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>ייצוא JSON</span>
                </button>
              )}
            </div>
          </div>

          {/* Simulation Result */}
          {simResult && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <KpiCard label="ציון איכות ממוצע" value={`${simResult.averageQualityScore}/100`} tone={simResult.averageQualityScore >= 75 ? 'emerald' : 'amber'} />
                <KpiCard label="סבבי שיחה" value={simResult.turns.length} tone="blue" />
                <KpiCard label="חסימות שער איכות" value={simResult.blockedTurnsCount} tone={simResult.blockedTurnsCount > 0 ? 'red' : 'emerald'} />
                <KpiCard label="העברות לנציג" value={simResult.handoffTurnsCount} tone={simResult.handoffTurnsCount > 0 ? 'amber' : 'default'} />
              </div>

              {/* Intent Graph & 12-stage Customer Journey */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="nl-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display text-sm font-bold text-slate-100">גרף כוונות (Intent Graph)</h4>
                    <span className="text-[11px] font-mono text-sky-300">{simResult.intentGraph.processStatus}</span>
                  </div>
                  <p className="text-xs text-slate-400">
                    מטרה מרכזית: <span className="text-slate-200 font-semibold">{simResult.intentGraph.primaryGoal ?? 'לא זוהתה'}</span>
                  </p>
                  <div className="space-y-1.5">
                    {simResult.intentGraph.nodes.map((node) => (
                      <div key={node.id} className="flex items-center justify-between gap-2 bg-slate-900/70 border border-white/[0.06] rounded-lg px-3 py-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[10px] text-slate-500">#{node.turnIndex + 1}</span>
                          <span className="font-semibold text-slate-100 truncate">{node.label}</span>
                          {node.topicSwitched && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25">מעבר נושא</span>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 shrink-0">{node.type}</span>
                      </div>
                    ))}
                  </div>
                  {simResult.intentGraph.edges.length > 0 && (
                    <p className="text-[11px] text-slate-400 pt-1 border-t border-white/[0.06]">
                      קשרים שזוהו: {simResult.intentGraph.edges.map((e) => `${e.from}→${e.to} (${e.relation})`).join(' · ')}
                    </p>
                  )}
                </div>

                <div className="nl-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display text-sm font-bold text-slate-100">מסע לקוח (12 שלבים)</h4>
                    <span className="text-[11px] font-semibold text-teal-300">{simResult.journey.currentStageLabel}</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {simResult.journey.stages.map((st) => (
                      <div
                        key={st.key}
                        className={`rounded-lg px-2.5 py-1.5 border text-[11px] ${
                          st.status === 'current'
                            ? 'bg-sky-500/15 border-sky-400/40 text-sky-200 font-semibold'
                            : st.status === 'completed'
                              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                              : st.status === 'blocked'
                                ? 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                                : 'bg-slate-900/50 border-white/[0.05] text-slate-500'
                        }`}
                      >
                        <span className="font-mono text-[10px] opacity-70 ml-1">{st.order}.</span>
                        {st.label}
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-400 pt-1 border-t border-white/[0.06]">
                    השלב הבא האפשרי: <span className="text-slate-200">{simResult.journey.nextPossibleStep}</span>
                  </p>
                </div>
              </div>

              {/* 10-point explainer trace per turn */}
              <div className="nl-card p-4 space-y-3">
                <h4 className="font-display text-sm font-bold text-slate-100">מעקב החלטה מפורט (10 נקודות לכל סבב)</h4>
                {simResult.turns.map((turn) => {
                  const isExp = expandedTurn === turn.turnIndex;
                  return (
                    <div key={turn.turnIndex} className="rounded-xl border border-white/[0.08] bg-slate-900/60 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setExpandedTurn(isExp ? null : turn.turnIndex)}
                        className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-right hover:bg-slate-800/40"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[11px] text-sky-300">#{turn.turnIndex + 1}</span>
                          <span className="text-xs font-semibold text-slate-100 truncate">{turn.customerMessage}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] shrink-0">
                          <span className="text-slate-400">{ENGINE_LABELS[turn.selectedEngine] ?? turn.selectedEngine}</span>
                          <span className="text-violet-300">{turn.selectedAgent}</span>
                          <span className={`font-mono font-bold ${turn.qualityScore >= 75 ? 'text-emerald-300' : turn.qualityScore >= 50 ? 'text-amber-300' : 'text-rose-300'}`}>
                            {turn.qualityScore}
                          </span>
                        </div>
                      </button>
                      {isExp && (
                        <div className="px-4 pb-4 pt-2 border-t border-white/[0.06] space-y-3 text-xs">
                          <div className="bg-slate-950/70 rounded-lg p-3 border border-white/[0.06]">
                            <span className="text-[11px] text-slate-400 block mb-1">תשובת הסימולציה:</span>
                            <p className="text-slate-100 whitespace-pre-wrap leading-relaxed">{turn.reply}</p>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[11px]">
                            <div className="bg-slate-950/50 rounded-lg p-2.5">
                              <span className="text-slate-500 block">1. כוונה שזוהתה</span>
                              <span className="text-slate-100 font-semibold">{turn.detectedIntent}</span>
                            </div>
                            <div className="bg-slate-950/50 rounded-lg p-2.5">
                              <span className="text-slate-500 block">2. סיווג לקוח</span>
                              <span className="text-slate-100 font-semibold">{turn.customerSegment} · {turn.dynamicType}</span>
                            </div>
                            <div className="bg-slate-950/50 rounded-lg p-2.5">
                              <span className="text-slate-500 block">3. סוכן / מנוע</span>
                              <span className="text-slate-100 font-semibold">{turn.selectedAgent} · {ENGINE_LABELS[turn.selectedEngine] ?? turn.selectedEngine}</span>
                            </div>
                            <div className="bg-slate-950/50 rounded-lg p-2.5">
                              <span className="text-slate-500 block">4. הקשר שנבחר</span>
                              <span className="text-slate-200">{turn.selectedContext.join(', ') || 'ללא'}</span>
                            </div>
                            <div className="bg-slate-950/50 rounded-lg p-2.5">
                              <span className="text-slate-500 block">5. שער איכות</span>
                              <span className={turn.qualityCheck.ok ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                                {turn.qualityCheck.ok ? 'עבר' : `נחסם (${turn.qualityCheck.blockedReasons.join(', ')})`}
                              </span>
                            </div>
                            <div className="bg-slate-950/50 rounded-lg p-2.5">
                              <span className="text-slate-500 block">6. מידע חסר</span>
                              <span className="text-slate-200">{turn.missingInfo.join(', ') || 'אין'}</span>
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-300">
                            <span className="text-slate-500">נימוק ההחלטה:</span> {turn.decisionRationale}
                          </p>
                          <div className="space-y-1">
                            <span className="text-[11px] text-slate-500">צעדי תכנון וכלים ({turn.agentTrace.steps.length}):</span>
                            {turn.agentTrace.steps.map((s) => (
                              <div key={s.stepNumber} className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/60 px-2.5 py-1.5 rounded text-[11px]">
                                <span className="text-slate-200">
                                  {s.stepNumber}. <strong className="font-mono">{s.toolName}</strong> — {s.purpose}
                                </span>
                                <span className={`font-mono ${s.status === 'blocked' ? 'text-rose-300' : s.status === 'executed' ? 'text-emerald-300' : 'text-slate-400'}`}>
                                  {s.status} ({PERMISSION_LABELS[s.permission] ?? s.permission})
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* A/B Comparison */}
          {simComparison && (
            <div className="nl-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-display text-sm font-bold text-slate-100">השוואת A/B</h4>
                <span className="text-xs font-mono text-violet-300">
                  פער ציון: {simComparison.scoreDelta > 0 ? `+${simComparison.scoreDelta}` : simComparison.scoreDelta}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="text-slate-400 border-b border-white/[0.08]">
                    <tr>
                      <th className="py-2 pl-3">הודעת לקוח</th>
                      <th className="py-2 px-3">{VARIANT_LABELS[simComparison.variantA.engineVariant]} (A)</th>
                      <th className="py-2 px-3">{VARIANT_LABELS[simComparison.variantB.engineVariant]} (B)</th>
                      <th className="py-2 pr-3">הערה</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {simComparison.differences.map((d) => (
                      <tr key={d.turnIndex}>
                        <td className="py-2.5 pl-3 text-slate-200 align-top max-w-[180px]">{d.customerMessage}</td>
                        <td className="py-2.5 px-3 text-slate-300 align-top">
                          <span className="font-mono text-[10px] text-sky-300 block mb-1">ציון: {d.scoreA}</span>
                          {d.replyA}
                        </td>
                        <td className="py-2.5 px-3 text-slate-300 align-top">
                          <span className="font-mono text-[10px] text-violet-300 block mb-1">ציון: {d.scoreB}</span>
                          {d.replyB}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-400 align-top">{d.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Saved simulations */}
          <div className="nl-card p-4 space-y-3">
            <h4 className="font-display text-sm font-bold text-slate-100">תרחישים שמורים ({savedSims.length})</h4>
            {savedSims.length === 0 ? (
              <p className="text-xs text-slate-400">עדיין לא נשמרו תרחישים. הרץ תרחיש ולחץ על &quot;שמור תרחיש&quot;.</p>
            ) : (
              <div className="space-y-2">
                {savedSims.map((s) => (
                  <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-white/[0.06] rounded-xl px-3.5 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-100 truncate">{s.title}</p>
                      <p className="text-[11px] text-slate-400">
                        {s.turnsCount} סבבים · ציון {s.averageScore} · {VARIANT_LABELS[s.engineVariant]} · {formatDateTime(s.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setPresetId(s.presetId);
                          setEngineVariant(s.engineVariant);
                          setSimMessages([...s.messages]);
                          setSimResult(s.result);
                          setExpandedTurn(0);
                        }}
                        className="px-2.5 py-1 text-[11px] font-semibold text-sky-200 bg-sky-500/15 rounded-lg hover:bg-sky-500/25"
                      >
                        טען
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDuplicateSim(s.id)}
                        className="p-1.5 text-slate-300 hover:text-white bg-slate-800 rounded-lg"
                        aria-label="שכפל תרחיש"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSim(s.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-300 bg-slate-800 rounded-lg"
                        aria-label="מחק תרחיש"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: TRAINING & KNOWLEDGE ==================== */}
      {activeTab === 'training' && (
        <div className="space-y-5">
          {/* Knowledge Gap Detector */}
          <div className="nl-card p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-100">
              איתור פערי ידע מהודעות אמיתיות ({overview?.knowledgeGaps.length ?? 0})
            </h3>
            {!overview || overview.knowledgeGaps.length === 0 ? (
              <p className="text-xs text-slate-400">לא זוהו פערי ידע פתוחים בהודעות הגיבוי של מסד הנתונים.</p>
            ) : (
              <div className="space-y-2">
                {overview.knowledgeGaps.map((gap) => (
                  <div key={gap.id} className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-white/[0.06] rounded-xl p-3 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold text-slate-100">&quot;{gap.questionSample}&quot;</p>
                      <p className="text-[11px] text-slate-400">
                        תדירות: {gap.frequency} · נושא: {gap.topic} · {gap.suggestedAction}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPropTopic(gap.topic);
                        setPropQuestion(gap.questionSample);
                        setPropChangeNote('נוצר מפער ידע אמיתי שזוהה במערכת');
                      }}
                      className="px-3 py-1.5 text-[11px] font-semibold bg-violet-500/20 text-violet-200 border border-violet-400/30 rounded-lg hover:bg-violet-500/30 shrink-0"
                    >
                      צור הצעת ידע
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Versioned Knowledge Proposals */}
            <div className="nl-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-100">הצעות ידע עם גרסאות ואישור מנהל</h3>
                <select
                  value={proposalFilter}
                  onChange={(e) => setProposalFilter(e.target.value as KnowledgeProposalStatus | 'all')}
                  className="bg-slate-900 border border-white/[0.1] rounded-lg px-2.5 py-1 text-[11px] text-slate-200"
                >
                  <option value="all">הכל</option>
                  <option value="pending_approval">ממתין לאישור</option>
                  <option value="draft">טיוטה</option>
                  <option value="approved">מאושר</option>
                  <option value="rejected">נדחה</option>
                  <option value="archived">בארכיון</option>
                </select>
              </div>

              <form onSubmit={(e) => void handleCreateProposal(e)} className="space-y-2.5 bg-slate-900/60 p-3.5 rounded-xl border border-white/[0.06]">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={propTopic}
                    onChange={(e) => setPropTopic(e.target.value)}
                    placeholder="מפתח נושא (למשל parking)"
                    className="bg-slate-950 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                  <select
                    value={propCategory}
                    onChange={(e) => setPropCategory(e.target.value)}
                    className="bg-slate-950 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  >
                    <option value="faq">שאלות נפוצות</option>
                    <option value="policy">מדיניות</option>
                    <option value="schedule">שעות ואימונים</option>
                    <option value="pricing">מחירים ומסלולים</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={propQuestion}
                  onChange={(e) => setPropQuestion(e.target.value)}
                  placeholder="דוגמת שאלת לקוח..."
                  className="w-full bg-slate-950 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <textarea
                  rows={2}
                  value={propAnswer}
                  onChange={(e) => setPropAnswer(e.target.value)}
                  placeholder="תשובה מוצעת לאישור מנהל..."
                  className="w-full bg-slate-950 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100 resize-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={propChangeNote}
                    onChange={(e) => setPropChangeNote(e.target.value)}
                    placeholder="הערת שינוי (אופציונלי)"
                    className="flex-1 bg-slate-950 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={propSubmitting}
                    className="px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg disabled:opacity-50 shrink-0"
                  >
                    {propSubmitting ? 'שומר...' : 'שמור הצעה'}
                  </button>
                </div>
              </form>

              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pl-1">
                {proposals.length === 0 ? (
                  <p className="text-xs text-slate-400">אין הצעות ידע בסינון הנוכחי.</p>
                ) : (
                  proposals.map((p) => (
                    <div key={p.id} className="rounded-xl border border-white/[0.08] bg-slate-900/70 p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100">
                          {p.questionPattern}{' '}
                          <span className="font-mono text-[10px] text-slate-500">v{p.version}</span>
                        </span>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                          p.status === 'approved'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'
                            : p.status === 'rejected'
                              ? 'bg-rose-500/15 text-rose-300 border-rose-500/25'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/25'
                        }`}>
                          {PROPOSAL_STATUS_LABELS[p.status]}
                        </span>
                      </div>
                      <p className="text-slate-300 leading-relaxed">{p.proposedAnswer}</p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {p.status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => void handleDecideProposal(p.id, 'approved')}
                            className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 rounded-lg hover:bg-emerald-500/25"
                          >
                            אשר
                          </button>
                        )}
                        {p.status !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => void handleDecideProposal(p.id, 'rejected')}
                            className="px-2.5 py-1 text-[11px] font-semibold bg-rose-500/15 text-rose-300 rounded-lg hover:bg-rose-500/25"
                          >
                            דחה
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleToggleHistory(p.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] bg-slate-800 text-slate-300 rounded-lg hover:bg-slate-700"
                        >
                          <History className="w-3 h-3" />
                          היסטוריית גרסאות
                        </button>
                      </div>
                      {expandedHistoryId === p.id && (
                        <div className="mt-2 pt-2 border-t border-white/[0.06] space-y-1.5">
                          {(proposalHistory[p.id] ?? []).map((h) => (
                            <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/70 rounded-lg px-2.5 py-1.5 text-[11px]">
                              <div className="min-w-0">
                                <span className="font-mono text-sky-300 ml-1">v{h.version}</span>
                                <span className="text-slate-300">{PROPOSAL_STATUS_LABELS[h.status]} · {h.changeNote || h.actor}</span>
                              </div>
                              {h.version !== p.version && (
                                <button
                                  type="button"
                                  onClick={() => void handleRollback(p.id, h.version)}
                                  className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 font-semibold"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  שחזר לגרסה זו
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* AI Feedback Loop */}
            <div className="nl-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-100">משוב איכות וסיווג שגיאות AI</h3>
                <select
                  value={feedbackFilter}
                  onChange={(e) => setFeedbackFilter(e.target.value as ReviewDecisionStatus | 'all')}
                  className="bg-slate-900 border border-white/[0.1] rounded-lg px-2.5 py-1 text-[11px] text-slate-200"
                >
                  <option value="all">הכל</option>
                  <option value="pending">ממתין לסקירה</option>
                  <option value="approved">אושר</option>
                  <option value="rejected">נדחה</option>
                </select>
              </div>

              <form onSubmit={(e) => void handleSubmitFeedback(e)} className="space-y-2.5 bg-slate-900/60 p-3.5 rounded-xl border border-white/[0.06]">
                <input
                  type="text"
                  value={fbCustomerMsg}
                  onChange={(e) => setFbCustomerMsg(e.target.value)}
                  placeholder="הודעת הלקוח..."
                  className="w-full bg-slate-950 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <textarea
                  rows={2}
                  value={fbBotReply}
                  onChange={(e) => setFbBotReply(e.target.value)}
                  placeholder="תשובת הבוט שנבדקה..."
                  className="w-full bg-slate-950 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100 resize-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={fbVerdict}
                    onChange={(e) => setFbVerdict(e.target.value as AiFeedbackVerdict)}
                    className="bg-slate-950 border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    <option value="needs_fix">דורש תיקון</option>
                    <option value="rejected">שגוי / נדחה</option>
                    <option value="approved">תשובה טובה</option>
                  </select>
                  {fbVerdict !== 'approved' && (
                    <select
                      value={fbErrorCat}
                      onChange={(e) => setFbErrorCat(e.target.value as AiErrorCategory)}
                      className="bg-slate-950 border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-slate-100"
                    >
                      {Object.entries(ERROR_CATEGORY_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>{lbl}</option>
                      ))}
                    </select>
                  )}
                </div>
                <input
                  type="text"
                  value={fbCorrected}
                  onChange={(e) => setFbCorrected(e.target.value)}
                  placeholder="נוסח מומלץ מתוקן (אופציונלי)"
                  className="w-full bg-slate-950 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={fbExplanation}
                    onChange={(e) => setFbExplanation(e.target.value)}
                    placeholder="הסבר קצר..."
                    className="flex-1 bg-slate-950 border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={fbSubmitting}
                    className="px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-lg disabled:opacity-50 shrink-0"
                  >
                    {fbSubmitting ? 'שומר...' : 'שלח משוב'}
                  </button>
                </div>
              </form>

              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pl-1">
                {feedbackList.length === 0 ? (
                  <p className="text-xs text-slate-400">אין רשומות משוב בסינון הנוכחי.</p>
                ) : (
                  feedbackList.map((fb) => (
                    <div key={fb.id} className="rounded-xl border border-white/[0.08] bg-slate-900/70 p-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100 truncate">לקוח: {fb.customerMessage}</span>
                        {fb.errorCategory && (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/25 shrink-0">
                            {ERROR_CATEGORY_LABELS[fb.errorCategory]}
                          </span>
                        )}
                      </div>
                      <p className="text-slate-400">בוט: {fb.botReply}</p>
                      {fb.correctedReply && (
                        <p className="text-emerald-300">תיקון: {fb.correctedReply}</p>
                      )}
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] text-slate-500">סטטוס סקירה: {fb.reviewStatus}</span>
                        {fb.reviewStatus === 'pending' && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleReviewFeedback(fb.id, 'approved')}
                              className="px-2.5 py-1 text-[11px] bg-emerald-500/15 text-emerald-300 rounded-lg hover:bg-emerald-500/25"
                            >
                              אשר
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReviewFeedback(fb.id, 'rejected')}
                              className="px-2.5 py-1 text-[11px] bg-rose-500/15 text-rose-300 rounded-lg hover:bg-rose-500/25"
                            >
                              דחה
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: HEALTH, GOVERNANCE & AGENTS ==================== */}
      {activeTab === 'health' && (
        loadingOverview && !overview ? (
          <SkeletonRows rows={6} />
        ) : (
          <div className="space-y-5">
            {/* System Health Score */}
            {healthScore && (
              <div className="nl-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-100">
                      ציון בריאות מערכת (0–100)
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">{healthScore.explanation}</p>
                  </div>
                  <span className={`font-display text-2xl font-bold tabular-nums ${
                    healthScore.overallScore >= 80 ? 'text-emerald-300' : healthScore.overallScore >= 60 ? 'text-amber-300' : 'text-rose-300'
                  }`}>
                    {healthScore.overallScore}/100
                  </span>
                </div>

                {healthScore.cappedByCritical && (
                  <InlineBanner
                    type="warning"
                    text={`הציון הוגבל אוטומטית ל-59 עקב רכיב קריטי לא זמין: ${healthScore.criticalReasons.join(' · ')}`}
                  />
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {healthScore.components.map((c) => {
                    const pct = Math.round((c.score / Math.max(1, c.maxScore)) * 100);
                    return (
                      <div key={c.key} className="bg-slate-900/70 border border-white/[0.06] rounded-xl p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-100">{c.label}</span>
                          <span className="font-mono text-slate-300">{c.score}/{c.maxScore}</span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              pct >= 95
                                ? 'w-full'
                                : pct >= 80
                                  ? 'w-4/5'
                                  : pct >= 65
                                    ? 'w-2/3'
                                    : pct >= 45
                                      ? 'w-1/2'
                                      : pct >= 25
                                        ? 'w-1/3'
                                        : pct > 0
                                          ? 'w-1/6'
                                          : 'w-0'
                            } ${
                              c.status === 'healthy' ? 'bg-emerald-400' : c.status === 'degraded' ? 'bg-amber-400' : 'bg-rose-400'
                            }`}
                          />
                        </div>
                        <p className="text-[11px] text-slate-400">{c.detail}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Release Readiness Gate + Proactive Issues */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {readiness && (
                <div className="nl-card p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold text-slate-100">שער מוכנות לשחרור</h3>
                    <span className={`text-xs font-semibold ${readiness.readyForRelease ? 'text-emerald-300' : 'text-amber-300'}`}>
                      {readiness.readyForRelease ? 'מוכן לבקרה' : 'קיימים חסמים'}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {readiness.checks.map((ch) => (
                      <div key={ch.key} className="flex items-start justify-between gap-2 bg-slate-900/70 border border-white/[0.06] rounded-lg px-3 py-2 text-xs">
                        <div>
                          <p className="font-semibold text-slate-100">{ch.label}</p>
                          <p className="text-[11px] text-slate-400">{ch.detail}</p>
                        </div>
                        {ch.status === 'pass' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        ) : ch.status === 'warn' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="nl-card p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-slate-100">
                  זיהוי תקלות יזום ({overview?.proactiveIssues.length ?? 0})
                </h3>
                {!overview || overview.proactiveIssues.length === 0 ? (
                  <p className="text-xs text-emerald-300">לא זוהו תקלות יזומות פעילות כרגע.</p>
                ) : (
                  <div className="space-y-2">
                    {overview.proactiveIssues.map((issue) => (
                      <div key={issue.id} className="bg-slate-900/70 border border-amber-500/20 rounded-lg p-3 space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-amber-200">{issue.component}: {issue.signal}</span>
                          <span className="text-[10px] font-mono text-slate-400">{issue.severity}</span>
                        </div>
                        <p className="text-[11px] text-slate-300">השפעה אפשרית: {issue.possibleImpact}</p>
                        <p className="text-[11px] text-slate-400">בדיקה מומלצת: {issue.suggestedCheck}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Failure Analysis (Facts vs Hypotheses) & Data Quality Monitor */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="nl-card p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-slate-100">
                  ניתוח כשלים: עובדות מול השערות ({overview?.failureAnalysis.length ?? 0})
                </h3>
                {!overview || overview.failureAnalysis.length === 0 ? (
                  <p className="text-xs text-slate-400">אין כשלי עיבוד פתוחים לניתוח.</p>
                ) : (
                  <div className="space-y-2.5 max-h-[300px] overflow-y-auto pl-1">
                    {overview.failureAnalysis.map((fa) => (
                      <div key={fa.id} className="bg-slate-900/70 border border-rose-500/20 rounded-lg p-3 space-y-1.5 text-xs">
                        <p className="font-semibold text-rose-200">{fa.whatHappened}</p>
                        <p className="text-[11px] text-slate-300">
                          <strong>עובדות ידועות:</strong> {fa.knownFacts.join(' · ')}
                        </p>
                        <p className="text-[11px] text-amber-200/90">
                          <strong>השערות לבדיקה:</strong> {fa.hypotheses.join(' · ')}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="nl-card p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-slate-100">
                  ניטור איכות נתונים (קריאה בלבד · {overview?.dataQualityIssues.length ?? 0})
                </h3>
                {!overview || overview.dataQualityIssues.length === 0 ? (
                  <p className="text-xs text-emerald-300">לא זוהו כפילויות או התנגשויות סטטוס קריטיות.</p>
                ) : (
                  <div className="space-y-2 max-h-[300px] overflow-y-auto pl-1">
                    {overview.dataQualityIssues.map((dq) => (
                      <div key={dq.id} className="bg-slate-900/70 border border-white/[0.06] rounded-lg p-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-100">{dq.title}</span>
                          <span className="text-[10px] text-slate-400">{dq.entityType}</span>
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">{dq.detail}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Privacy Center */}
            {overview?.privacyCenter && (
              <div className="nl-card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-slate-100">מרכז פרטיות ושמירת מידע</h3>
                  <div className="flex items-center gap-3 text-xs text-slate-300">
                    <span>בקשות הסרה/חסימה: <strong>{overview.privacyCenter.optOutCount}</strong></span>
                    <span>פניות פרטיות פתוחות: <strong>{overview.privacyCenter.pendingPrivacyTicketsCount}</strong></span>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {overview.privacyCenter.storedCategories.map((cat) => (
                    <div key={cat.tableName} className="bg-slate-900/70 border border-white/[0.06] rounded-lg p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-100">{cat.category}</span>
                        <span className="font-mono text-sky-300">{cat.rowCount}</span>
                      </div>
                      <p className="text-[11px] text-slate-400">{cat.purpose}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Feature Flags */}
            <div className="nl-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-100">דגלי פיצ&apos;רים (Feature Flags)</h3>
                <span className="text-[11px] text-slate-400">דגלים ניסיוניים כבויים כברירת מחדל</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {flags.map((flag) => {
                  const scope = SCOPE_LABELS[flag.environmentScope];
                  return (
                    <div key={flag.flagKey} className="flex items-start justify-between gap-3 bg-slate-900/70 border border-white/[0.06] rounded-xl p-3.5 text-xs">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-100">{flag.title}</span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border ${scope.cls}`}>{scope.label}</span>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-relaxed">{flag.description}</p>
                      </div>
                      <button
                        type="button"
                        disabled={updatingFlagKey === flag.flagKey}
                        onClick={() => void handleToggleFlag(flag)}
                        className={`px-3 py-1.5 text-[11px] font-bold rounded-lg shrink-0 transition-colors disabled:opacity-50 ${
                          flag.enabled
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                            : 'bg-slate-800 text-slate-400 border border-white/[0.08]'
                        }`}
                      >
                        {flag.enabled ? 'פעיל' : 'כבוי'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Multi-Agent Registry */}
            <div className="nl-card p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-sky-300" />
                <h3 className="font-display text-sm font-bold text-slate-100">
                  רישום סוכנים מתמחים ({agents.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {agents.map((ag) => (
                  <div key={ag.id} className="bg-slate-900/70 border border-white/[0.06] rounded-xl p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{ag.hebrewTitle}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 border border-white/[0.06]">
                        {PERMISSION_LABELS[ag.permissionLevel] ?? ag.permissionLevel}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">{ag.responsibility}</p>
                    <p className="text-[10px] text-slate-500 font-mono">
                      maxSteps: {ag.maxSteps} · timeout: {ag.timeoutMs}ms
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )
      )}

      {/* ==================== TAB 4: SMART SEARCH 2.0 ==================== */}
      {activeTab === 'search' && (
        <div className="space-y-4">
          <div className="nl-card p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-slate-100">חיפוש חכם 2.0 בעברית טבעית</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSmartSearch();
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder='נסה למשל: "שיחות שמחכות לנציג" או "פניות בנושא מחיר"'
                className="flex-1 bg-slate-900/90 border border-white/[0.1] rounded-xl px-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500"
              />
              <button
                type="submit"
                disabled={searchLoading || !searchQuery.trim()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-xl disabled:opacity-50 shrink-0"
              >
                <Search className="w-4 h-4" />
                <span>{searchLoading ? 'מחפש...' : 'חפש'}</span>
              </button>
            </form>
            <div className="flex flex-wrap gap-1.5">
              {SEARCH_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void handleSmartSearch(preset)}
                  className="px-2.5 py-1 text-[11px] bg-slate-800/70 text-slate-300 hover:text-white hover:bg-slate-700 border border-white/[0.06] rounded-lg"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {searchReport && (
            <div className="nl-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-200">
                  פירוש השאילתה: <strong className="text-sky-300">{searchReport.interpretedIntent}</strong>
                </span>
                <span className="font-mono text-slate-400">
                  {searchReport.appliedFilterLabel} · {searchReport.totalMatches} תוצאות
                </span>
              </div>
              <p className="text-[11px] text-slate-400">{searchReport.note}</p>

              {searchReport.matches.length === 0 ? (
                <EmptyState
                  icon={ShieldAlert}
                  title="לא נמצאו תוצאות תואמות"
                  description="נסה ניסוח אחר בעברית או אחת מהשאילתות המומלצות למעלה."
                />
              ) : (
                <div className="space-y-2">
                  {searchReport.matches.map((m) => (
                    <div
                      key={`${m.entityType}:${m.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-white/[0.06] rounded-xl px-4 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-100">{m.title}</p>
                        <p className="text-[11px] text-slate-400 truncate">{m.subtitle}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-white/[0.06]">
                          {m.badge}
                        </span>
                        {m.entityType === 'conversation' && onOpenConversation && (
                          <button
                            type="button"
                            onClick={() => onOpenConversation(m.id)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-sky-200 bg-sky-500/15 rounded-lg hover:bg-sky-500/25"
                          >
                            פתח שיחה
                          </button>
                        )}
                        {m.entityType === 'task' && onNavigate && (
                          <button
                            type="button"
                            onClick={() => onNavigate('tasks')}
                            className="px-2.5 py-1 text-[11px] font-semibold text-teal-200 bg-teal-500/15 rounded-lg hover:bg-teal-500/25"
                          >
                            למשימות
                          </button>
                        )}
                        {m.entityType === 'lead' && onNavigate && (
                          <button
                            type="button"
                            onClick={() => onNavigate('leads')}
                            className="px-2.5 py-1 text-[11px] font-semibold text-violet-200 bg-violet-500/15 rounded-lg hover:bg-violet-500/25"
                          >
                            ללידים
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
