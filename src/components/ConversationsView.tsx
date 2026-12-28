import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpDown,
  Bot,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileText,
  Hand,
  History,
  Loader2,
  MessageSquare,
  PhoneOff,
  Search,
  Send,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ConversationReplayReport,
  ConversationSummary,
  HumanCopilotReport,
  SmartTaskProposal,
  StructuredConversationInsight,
  WhatsAppConnectionStatus,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateTime } from '../lib/formatters.ts';
import { EmptyState, InitialsAvatar, SearchField } from './ui.tsx';

type ConversationFilter = 'all' | 'bot' | 'manual' | 'waiting' | 'blocked';
type ConversationSort = 'recent' | 'messages_desc' | 'waiting_first';

interface ConversationsViewProps {
  conversations: ConversationSummary[];
  selectedId: string | null;
  messages: ChatMessage[];
  loadingList: boolean;
  loadingMessages: boolean;
  waStatus: WhatsAppConnectionStatus;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onSelectConversation: (id: string | null) => void;
  onToggleTakeover: (id: string, manualTakeover: boolean) => Promise<void>;
  onSendManualMessage: (id: string, text: string) => Promise<void>;
  onBlockPhone?: (phone: string, note: string) => Promise<void>;
  onOpenBlockedList?: () => void;
}

export function ConversationsView({
  conversations,
  selectedId,
  messages,
  loadingList,
  loadingMessages,
  waStatus,
  searchQuery,
  onSearchChange,
  onSelectConversation,
  onToggleTakeover,
  onSendManualMessage,
  onBlockPhone,
  onOpenBlockedList,
}: ConversationsViewProps) {
  const [filterMode, setFilterMode] = useState<ConversationFilter>('all');
  const [sortMode, setSortMode] = useState<ConversationSort>('recent');
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [togglingTakeover, setTogglingTakeover] = useState(false);
  const [blockingPhone, setBlockingPhone] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Real stored AI Conversation Summary state
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryGenerating, setSummaryGenerating] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryData, setSummaryData] = useState<StructuredConversationInsight | null>(null);

  // Human Copilot & Read-Only Replay state
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotTab, setCopilotTab] = useState<'copilot' | 'replay'>('copilot');
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [copilotError, setCopilotError] = useState<string | null>(null);
  const [copilotData, setCopilotData] = useState<HumanCopilotReport | null>(null);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replayData, setReplayData] = useState<ConversationReplayReport | null>(null);
  const [approvingTaskId, setApprovingTaskId] = useState<string | null>(null);
  const [approvedTaskIds, setApprovedTaskIds] = useState<Record<string, boolean>>({});
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [threadSearch, setThreadSearch] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;

  const selectedConversation =
    conversations.find((c) => c.id === selectedId) ?? null;

  const counts = {
    all: conversations.length,
    bot: conversations.filter((c) => !c.manualTakeover && !c.isBlocked).length,
    manual: conversations.filter((c) => c.manualTakeover && !c.isBlocked).length,
    waiting: conversations.filter((c) => Boolean(c.waitingForHuman)).length,
    blocked: conversations.filter((c) => c.isBlocked).length,
  };

  const filteredConversations = conversations
    .filter((conv) => {
      if (filterMode === 'bot' && (conv.manualTakeover || conv.isBlocked)) return false;
      if (filterMode === 'manual' && !(conv.manualTakeover && !conv.isBlocked)) return false;
      if (filterMode === 'waiting' && !conv.waitingForHuman) return false;
      if (filterMode === 'blocked' && !conv.isBlocked) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.trim().toLowerCase();
      return (
        conv.contactName.toLowerCase().includes(q) ||
        conv.phone.toLowerCase().includes(q) ||
        (conv.lastMessageText?.toLowerCase().includes(q) ?? false)
      );
    })
    .sort((a, b) => {
      if (sortMode === 'messages_desc') {
        return b.messageCount - a.messageCount;
      }
      if (sortMode === 'waiting_first') {
        const wa = a.waitingForHuman ? 1 : 0;
        const wb = b.waitingForHuman ? 1 : 0;
        if (wa !== wb) return wb - wa;
      }
      const ta = a.lastMessageAt ?? a.createdAt ?? '';
      const tb = b.lastMessageAt ?? b.createdAt ?? '';
      return tb.localeCompare(ta);
    });

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (summaryOpen) {
        setSummaryOpen(false);
      } else if (copilotOpen) {
        setCopilotOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [summaryOpen, copilotOpen]);

  useEffect(() => {
    setSendError(null);
    setSummaryData(null);
    setSummaryError(null);
    setSummaryLoading(false);
    setSummaryGenerating(false);
    setSummaryOpen(false);
    setCopilotOpen(false);
    setCopilotData(null);
    setCopilotError(null);
    setCopilotLoading(false);
    setReplayData(null);
    setReplayLoading(false);
    setApprovingTaskId(null);
    setApprovedTaskIds({});
    setCopiedDraft(false);
  }, [selectedId]);

  async function handleToggleCopilotPanel() {
    const reqConvId = selectedId;
    const nextOpen = !copilotOpen;
    setCopilotOpen(nextOpen);
    if (!nextOpen || !reqConvId) return;
    if (copilotTab === 'copilot' && !copilotData && !copilotLoading) {
      setCopilotLoading(true);
      setCopilotError(null);
      try {
        const res = await api.getConversationCopilot(reqConvId);
        if (selectedIdRef.current !== reqConvId) return;
        setCopilotData(res);
      } catch (err) {
        if (selectedIdRef.current !== reqConvId) return;
        setCopilotError(err instanceof Error ? err.message : 'שגיאה בטעינת Copilot.');
      } finally {
        if (selectedIdRef.current === reqConvId) setCopilotLoading(false);
      }
    } else if (copilotTab === 'replay' && !replayData && !replayLoading) {
      setReplayLoading(true);
      setCopilotError(null);
      try {
        const res = await api.getConversationReplay(reqConvId);
        if (selectedIdRef.current !== reqConvId) return;
        setReplayData(res);
      } catch (err) {
        if (selectedIdRef.current !== reqConvId) return;
        setCopilotError(err instanceof Error ? err.message : 'שגיאה בטעינת שחזור השיחה.');
      } finally {
        if (selectedIdRef.current === reqConvId) setReplayLoading(false);
      }
    }
  }

  async function handleSwitchCopilotTab(tab: 'copilot' | 'replay') {
    const reqConvId = selectedId;
    setCopilotTab(tab);
    setCopilotError(null);
    if (!reqConvId) return;
    if (tab === 'copilot' && !copilotData && !copilotLoading) {
      setCopilotLoading(true);
      try {
        const res = await api.getConversationCopilot(reqConvId);
        if (selectedIdRef.current !== reqConvId) return;
        setCopilotData(res);
      } catch (err) {
        if (selectedIdRef.current !== reqConvId) return;
        setCopilotError(err instanceof Error ? err.message : 'שגיאה בטעינת Copilot.');
      } finally {
        if (selectedIdRef.current === reqConvId) setCopilotLoading(false);
      }
    } else if (tab === 'replay' && !replayData && !replayLoading) {
      setReplayLoading(true);
      try {
        const res = await api.getConversationReplay(reqConvId);
        if (selectedIdRef.current !== reqConvId) return;
        setReplayData(res);
      } catch (err) {
        if (selectedIdRef.current !== reqConvId) return;
        setCopilotError(err instanceof Error ? err.message : 'שגיאה בטעינת שחזור השיחה.');
      } finally {
        if (selectedIdRef.current === reqConvId) setReplayLoading(false);
      }
    }
  }

  async function handleApproveTaskProposal(proposal: SmartTaskProposal) {
    const reqConvId = selectedId;
    if (!reqConvId || approvingTaskId) return;
    setApprovingTaskId(proposal.id);
    setCopilotError(null);
    try {
      await api.approveConversationTask(reqConvId, {
        title: proposal.title,
        description: proposal.description,
        priority: proposal.priority,
        dueDate: proposal.dueDateSuggested || null,
        assignee: proposal.assigneeSuggested || '',
      });
      if (selectedIdRef.current !== reqConvId) return;
      setApprovedTaskIds((prev) => ({ ...prev, [proposal.id]: true }));
    } catch (err) {
      if (selectedIdRef.current !== reqConvId) return;
      setCopilotError(err instanceof Error ? err.message : 'שגיאה באישור ויצירת המשימה.');
    } finally {
      if (selectedIdRef.current === reqConvId) setApprovingTaskId(null);
    }
  }

  async function handleToggleSummaryPanel() {
    const reqConvId = selectedId;
    const nextOpen = !summaryOpen;
    setSummaryOpen(nextOpen);
    if (nextOpen && reqConvId && !summaryData && !summaryLoading) {
      setSummaryLoading(true);
      setSummaryError(null);
      try {
        const res = await api.getConversationSummary(reqConvId);
        if (selectedIdRef.current !== reqConvId) return;
        setSummaryData(res.exists ? res.insight : null);
      } catch (err) {
        if (selectedIdRef.current !== reqConvId) return;
        setSummaryError(err instanceof Error ? err.message : 'שגיאה בטעינת סיכום השיחה.');
      } finally {
        if (selectedIdRef.current === reqConvId) {
          setSummaryLoading(false);
        }
      }
    }
  }

  async function handleGenerateSummary() {
    const reqConvId = selectedId;
    if (!reqConvId || summaryGenerating) return;
    setSummaryGenerating(true);
    setSummaryError(null);
    try {
      const res = await api.generateConversationSummary(reqConvId);
      if (selectedIdRef.current !== reqConvId) return;
      if (res.exists && res.insight) {
        setSummaryData(res.insight);
      } else {
        setSummaryError(res.message || 'אין עדיין מספיק הודעות להפקת סיכום אמיתי.');
      }
    } catch (err) {
      if (selectedIdRef.current !== reqConvId) return;
      setSummaryError(err instanceof Error ? err.message : 'שגיאה בהפקת סיכום.');
    } finally {
      if (selectedIdRef.current === reqConvId) {
        setSummaryGenerating(false);
      }
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || !draftText.trim() || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await onSendManualMessage(selectedId, draftText.trim());
      setDraftText('');
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : 'שגיאה בשליחת ההודעה');
    } finally {
      setSending(false);
    }
  }

  async function handleToggleTakeover() {
    if (!selectedConversation || togglingTakeover) return;
    setTogglingTakeover(true);
    setSendError(null);
    try {
      await onToggleTakeover(
        selectedConversation.id,
        !selectedConversation.manualTakeover
      );
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : 'שגיאה בעדכון מצב השיחה');
    } finally {
      setTogglingTakeover(false);
    }
  }

  async function handleBlockCurrentPhone() {
    if (!selectedConversation || !onBlockPhone || blockingPhone) return;
    setBlockingPhone(true);
    setSendError(null);
    try {
      await onBlockPhone(
        selectedConversation.phone,
        `הועבר לטיפול אנושי משיחה (${selectedConversation.contactName})`
      );
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : 'שגיאה בהעברה לרשימת החסומים');
    } finally {
      setBlockingPhone(false);
    }
  }

  const waConnected = waStatus === 'connected';

  const FILTER_ITEMS: Array<{ id: ConversationFilter; label: string; count: number }> = [
    { id: 'all', label: 'הכל', count: counts.all },
    { id: 'bot', label: 'בוט', count: counts.bot },
    { id: 'manual', label: 'אנושי', count: counts.manual },
    { id: 'waiting', label: 'ממתינים לנציג', count: counts.waiting },
    { id: 'blocked', label: 'חסומים', count: counts.blocked },
  ];

  return (
    <div className="nl-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[600px] lg:h-[calc(100vh-12rem)] nl-fade-up">
      {/* Conversations list */}
      <section
        className={`lg:col-span-4 border-l border-white/[0.08] flex flex-col min-h-0 bg-[#0b1120] ${
          selectedId ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="p-3.5 sm:p-4 border-b border-white/[0.08] space-y-2.5">
          <div className="flex items-center gap-2">
            <SearchField
              value={searchQuery}
              onChange={onSearchChange}
              placeholder="חיפוש לפי שם, טלפון או תוכן..."
              className="flex-1"
            />
            <div className="relative shrink-0" title="מיון שיחות">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as ConversationSort)}
                aria-label="מיון רשימת שיחות"
                className="nl-input pr-7 pl-2 py-2 text-[11px] font-medium"
              >
                <option value="recent">אחרונות</option>
                <option value="waiting_first">ממתינות קודם</option>
                <option value="messages_desc">הכי פעילות</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="סינון שיחות">
            {FILTER_ITEMS.map((item) => {
              const active = filterMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilterMode(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                      : 'bg-slate-800/70 text-slate-400 hover:text-white'
                  }`}
                >
                  <span>{item.label}</span>
                  <span className={`font-mono text-[10px] tabular-nums ${active ? 'text-sky-300' : 'text-slate-500'}`}>
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
          {loadingList && conversations.length === 0 ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-16 rounded-xl nl-skeleton" />
              ))}
            </div>
          ) : filteredConversations.length === 0 ? (
            <EmptyState
              compact
              icon={MessageSquare}
              title="אין שיחות להצגה"
              description={
                conversations.length === 0
                  ? 'כאשר מתאמנים ישלחו הודעות ל-WhatsApp המחובר, השיחות יופיעו כאן.'
                  : 'לא נמצאו שיחות התואמות לחיפוש או לסינון שנבחר.'
              }
              action={
                conversations.length > 0 && (filterMode !== 'all' || searchQuery.trim()) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterMode('all');
                      onSearchChange('');
                    }}
                    className="nl-btn-secondary"
                  >
                    אפס סינון וחיפוש
                  </button>
                ) : undefined
              }
            />
          ) : (
            filteredConversations.map((conv) => {
              const isSelected = conv.id === selectedId;
              const statusLabel = conv.isBlocked
                ? 'חסום לבוט'
                : conv.waitingForHuman && conv.handoffAlertStatus === 'failed'
                  ? 'ממתין לנציג · כשל בהתראה'
                  : conv.waitingForHuman
                    ? 'ממתין לנציג אנושי'
                    : conv.manualTakeover
                      ? 'טיפול אנושי'
                      : 'בוט פעיל';
              const statusTone = conv.isBlocked
                ? 'text-rose-300'
                : conv.waitingForHuman && conv.handoffAlertStatus === 'failed'
                  ? 'text-rose-300'
                  : conv.waitingForHuman || conv.manualTakeover
                    ? 'text-amber-300'
                    : 'text-teal-300';

              return (
                <button
                  key={conv.id}
                  type="button"
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => onSelectConversation(conv.id)}
                  className={`w-full text-right px-4 py-3.5 transition-colors flex items-start gap-3 ${
                    isSelected
                      ? 'bg-sky-500/12 ring-1 ring-inset ring-sky-400/25'
                      : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <InitialsAvatar name={conv.contactName} seed={conv.phone} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-slate-100 truncate">
                        {conv.contactName}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                        {formatDateTime(conv.lastMessageAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-slate-400 tabular-nums truncate" dir="ltr">
                        {conv.phone}
                      </span>
                      <span className={`font-semibold shrink-0 ${statusTone}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 truncate">
                      {conv.lastMessageText || 'ללא תוכן טקסט'}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Active thread */}
      <section
        className={`lg:col-span-8 flex flex-col min-h-0 bg-[#070c16] ${
          selectedId ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {!selectedConversation ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8">
            <EmptyState
              icon={MessageSquare}
              title="בחר שיחה לצפייה והמשך טיפול"
              description="תוכל לקרוא את כל היסטוריית ההודעות, לצפות בסיכום AI אמיתי ולהשתלט ידנית בכל רגע."
            />
          </div>
        ) : (
          <>
            <header className="bg-[#0c1322] px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectConversation(null)}
                  className="lg:hidden p-2 -mr-2 text-slate-400 hover:text-white hover:bg-white/[0.06] rounded-lg"
                  aria-label="חזרה לרשימת השיחות"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
                <InitialsAvatar
                  name={selectedConversation.contactName}
                  seed={selectedConversation.phone}
                  size="lg"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <h2 className="font-display text-base font-bold text-slate-100 truncate">
                      {selectedConversation.contactName}
                    </h2>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="font-mono text-xs text-slate-400 tabular-nums" dir="ltr">
                      {selectedConversation.phone}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    <span
                      className={`font-semibold ${
                        selectedConversation.isBlocked
                          ? 'text-rose-300'
                          : selectedConversation.manualTakeover || selectedConversation.waitingForHuman
                            ? 'text-amber-300'
                            : 'text-teal-300'
                      }`}
                    >
                      {selectedConversation.isBlocked
                        ? 'חסום ברשימת טיפול אנושי'
                        : selectedConversation.waitingForHuman
                          ? 'ממתין לנציג אנושי (הבוט מושהה)'
                          : selectedConversation.manualTakeover
                            ? 'טיפול אנושי פעיל (הבוט מושהה)'
                            : 'מענה אוטומטי פעיל'}
                    </span>
                    <span className="text-slate-600 mx-1.5" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{selectedConversation.messageCount} הודעות</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0 max-w-full">
                <button
                  type="button"
                  aria-expanded={summaryOpen}
                  onClick={() => void handleToggleSummaryPanel()}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap ${
                    summaryOpen
                      ? 'bg-violet-500/20 text-violet-200 border-violet-400/35'
                      : 'bg-slate-800/80 text-slate-200 border-white/[0.08] hover:bg-slate-700'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>סיכום AI</span>
                  {summaryOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  aria-expanded={copilotOpen}
                  onClick={() => void handleToggleCopilotPanel()}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap ${
                    copilotOpen
                      ? 'bg-sky-500/20 text-sky-200 border-sky-400/35'
                      : 'bg-slate-800/80 text-slate-200 border-white/[0.08] hover:bg-slate-700'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Copilot / שחזור</span>
                  {copilotOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {selectedConversation.isBlocked ? (
                  onOpenBlockedList && (
                    <button
                      type="button"
                      onClick={onOpenBlockedList}
                      className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-semibold text-rose-200 bg-rose-500/15 border border-rose-500/30 rounded-xl hover:bg-rose-500/25 whitespace-nowrap"
                    >
                      <PhoneOff className="w-3.5 h-3.5" />
                      <span>רשימת החסומים</span>
                    </button>
                  )
                ) : (
                  onBlockPhone && (
                    <button
                      type="button"
                      disabled={blockingPhone}
                      onClick={() => void handleBlockCurrentPhone()}
                      className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-white/[0.08] rounded-xl hover:bg-slate-700 whitespace-nowrap disabled:opacity-50"
                    >
                      <PhoneOff className="w-3.5 h-3.5" />
                      <span>{blockingPhone ? 'חוסם...' : 'חסום בוט'}</span>
                    </button>
                  )
                )}

                <button
                  type="button"
                  disabled={togglingTakeover}
                  onClick={handleToggleTakeover}
                  className={`inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    selectedConversation.manualTakeover
                      ? 'bg-teal-400 text-slate-950 hover:bg-teal-300'
                      : 'bg-amber-500/15 text-amber-200 border border-amber-400/30 hover:bg-amber-500/25'
                  }`}
                >
                  {selectedConversation.manualTakeover ? (
                    <>
                      <Bot className="w-3.5 h-3.5" />
                      <span>החזר לבוט</span>
                    </>
                  ) : (
                    <>
                      <Hand className="w-3.5 h-3.5" />
                      <span>טיפול אנושי</span>
                    </>
                  )}
                </button>
              </div>
            </header>

            {/* Collapsible Real AI Summary Panel */}
            {summaryOpen && (
              <div className="bg-[#0b1222] border-b border-violet-500/20 px-4 sm:px-5 py-4 space-y-3 text-xs nl-fade-in">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <span className="font-display font-bold text-violet-200 block">
                      סיכום שיחה מבוסס הודעות אמיתיות
                    </span>
                    <span className="text-[11px] text-slate-400">
                      הפרדה בין עובדות מהשיחה · הסקת AI · פעולה ממתינה לאישור
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {summaryData && (
                      <button
                        type="button"
                        onClick={() => {
                          const txt = [
                            `בקשת הלקוח: ${summaryData.structured.customerRequest}`,
                            `מענה הבוט: ${summaryData.structured.botResponse}`,
                            `פרטים שנמסרו: ${summaryData.structured.detailsShared}`,
                            `מה חסר: ${summaryData.structured.stillNeeded}`,
                            `פעולה מומלצת: ${summaryData.structured.nextAction}`,
                          ].join('\n');
                          void navigator.clipboard?.writeText(txt);
                          setCopiedSummary(true);
                          window.setTimeout(() => setCopiedSummary(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 rounded-lg transition-colors"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedSummary ? 'הועתק' : 'העתק סיכום'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={summaryGenerating}
                      onClick={() => void handleGenerateSummary()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-slate-950 bg-violet-400 hover:bg-violet-300 rounded-lg transition-colors disabled:opacity-50"
                    >
                      {summaryGenerating && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{summaryData ? 'רענן סיכום מהודעות' : 'הפק סיכום שיחה'}</span>
                    </button>
                  </div>
                </div>

                {summaryError && (
                  <p className="text-rose-300">{summaryError}</p>
                )}

                {summaryLoading ? (
                  <div className="h-16 rounded-lg nl-skeleton" />
                ) : !summaryData ? (
                  <p className="text-slate-400">
                    עדיין לא נשמר סיכום לשיחה זו. לחץ על &quot;הפק סיכום שיחה&quot; לניתוח ההודעות האמיתיות בלבד.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-300">
                    <div>
                      <span className="text-emerald-300/90 font-semibold block mb-0.5">עובדה · מה הלקוח ביקש</span>
                      <p className="text-slate-100 leading-relaxed">{summaryData.structured.customerRequest}</p>
                    </div>
                    <div>
                      <span className="text-emerald-300/90 font-semibold block mb-0.5">עובדה · מה הבוט ענה</span>
                      <p className="text-slate-100 leading-relaxed">{summaryData.structured.botResponse}</p>
                    </div>
                    <div>
                      <span className="text-slate-400 font-medium block mb-0.5">פרטים שכבר נמסרו</span>
                      <p>{summaryData.structured.detailsShared}</p>
                    </div>
                    <div>
                      <span className="text-amber-300/90 font-semibold block mb-0.5">הסקת AI · מה עדיין חסר</span>
                      <p>{summaryData.structured.stillNeeded}</p>
                    </div>
                    <div className="sm:col-span-2 pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                      <span>
                        צורך בנציג אנושי:{' '}
                        <strong className={summaryData.structured.humanNeeded ? 'text-amber-300' : 'text-emerald-300'}>
                          {summaryData.structured.humanNeeded ? 'כן' : 'לא כרגע'}
                        </strong>
                        {' · '}
                        המלצה (ללא ביצוע אוטומטי): <strong className="text-sky-300">{summaryData.structured.nextAction}</strong>
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {formatDateTime(summaryData.summary.createdAt)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Collapsible Human Copilot & Read-Only Replay Panel */}
            {copilotOpen && (
              <div className="bg-[#0a1324] border-b border-sky-500/25 px-4 sm:px-5 py-4 space-y-3 text-xs nl-fade-in">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSwitchCopilotTab('copilot')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                        copilotTab === 'copilot'
                          ? 'bg-sky-500/20 text-sky-200 border border-sky-400/30'
                          : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <Sparkles className="w-3 h-3" />
                      Copilot לנציג
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSwitchCopilotTab('replay')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                        copilotTab === 'replay'
                          ? 'bg-teal-500/20 text-teal-200 border border-teal-400/30'
                          : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <History className="w-3 h-3" />
                      שחזור לקריאה בלבד
                    </button>
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {copilotTab === 'copilot' ? 'טיוטה בלבד — לעולם לא שולח אוטומטית' : 'מצב קריאה בלבד — ללא שליחה חוזרת'}
                  </span>
                </div>

                {copilotError && <p className="text-rose-300">{copilotError}</p>}

                {copilotTab === 'copilot' && (
                  copilotLoading ? (
                    <div className="h-20 rounded-lg nl-skeleton" />
                  ) : copilotData ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="bg-slate-900/70 border border-white/[0.06] rounded-lg p-2.5">
                          <span className="text-violet-300/90 font-semibold block mb-0.5">הסקת AI · שלב וכוונה מזוהה</span>
                          <p className="text-slate-100 font-semibold">
                            {copilotData.journey.currentStageLabel} · {copilotData.decisionTrace.primaryIntent}
                          </p>
                        </div>
                        <div className="bg-slate-900/70 border border-white/[0.06] rounded-lg p-2.5">
                          <span className="text-sky-300/90 font-semibold block mb-0.5">המלצה · לא בוצע אוטומטית</span>
                          <p className="text-sky-200 font-semibold">{copilotData.nextAction}</p>
                        </div>
                      </div>

                      {copilotData.contradictionAlerts.length > 0 && (
                        <div className="bg-amber-500/10 border border-amber-500/25 rounded-lg p-2.5 text-amber-200">
                          <strong>סתירות / דגשים לבדיקה:</strong> {copilotData.contradictionAlerts.join(' · ')}
                        </div>
                      )}

                      {copilotData.suggestedReply && (
                        <div className="bg-slate-950/70 border border-sky-500/20 rounded-lg p-3 space-y-2">
                          <span className="text-[11px] text-slate-400 block">טיוטת תגובה מוצעת לנציג:</span>
                          <p className="text-slate-100 whitespace-pre-wrap leading-relaxed">{copilotData.suggestedReply}</p>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                if (copilotData.suggestedReply) {
                                  void navigator.clipboard?.writeText(copilotData.suggestedReply);
                                  setCopiedDraft(true);
                                  setTimeout(() => setCopiedDraft(false), 1800);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-slate-800 text-slate-200 hover:bg-slate-700 rounded-lg"
                            >
                              <Copy className="w-3 h-3" />
                              {copiedDraft ? 'הועתק' : 'העתק'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (copilotData.suggestedReply) {
                                  setDraftText(copilotData.suggestedReply);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-sky-400 text-slate-950 hover:bg-sky-300 rounded-lg"
                            >
                              הכנס לתיבת המענה
                            </button>
                          </div>
                        </div>
                      )}

                      {copilotData.taskProposals.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="text-[11px] text-slate-400 block">הצעות משימה (דורשות אישור מנהל):</span>
                          {copilotData.taskProposals.map((tp) => {
                            const done = tp.alreadyExists || Boolean(approvedTaskIds[tp.id]);
                            return (
                              <div key={tp.id} className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-white/[0.06] rounded-lg px-3 py-2">
                                <div className="min-w-0">
                                  <p className="font-semibold text-slate-100">{tp.title}</p>
                                  <p className="text-[10px] text-slate-400">{tp.reason}</p>
                                </div>
                                <button
                                  type="button"
                                  disabled={done || approvingTaskId === tp.id}
                                  onClick={() => void handleApproveTaskProposal(tp)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg shrink-0 ${
                                    done
                                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 cursor-default'
                                      : 'bg-teal-400 text-slate-950 hover:bg-teal-300'
                                  }`}
                                >
                                  <CheckSquare className="w-3 h-3" />
                                  {done ? 'קיים / אושר' : approvingTaskId === tp.id ? 'יוצר...' : 'אשר וצור משימה'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : null
                )}

                {copilotTab === 'replay' && (
                  replayLoading ? (
                    <div className="h-20 rounded-lg nl-skeleton" />
                  ) : replayData ? (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                        <span>סה&quot;כ הודעות: <strong>{replayData.totalMessages}</strong></span>
                        <span className={replayData.duplicatesCount > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                          כפילויות: <strong>{replayData.duplicatesCount}</strong>
                        </span>
                        <span className={replayData.failuresCount > 0 ? 'text-rose-300' : 'text-emerald-300'}>
                          כשלים: <strong>{replayData.failuresCount}</strong>
                        </span>
                        <span>פער מרבי: <strong>{replayData.maxGapSeconds} שנ&apos;</strong></span>
                      </div>
                      <div className="max-h-48 overflow-y-auto space-y-1.5 pl-1">
                        {replayData.entries.map((entry) => (
                          <div key={entry.id} className={`rounded-lg px-3 py-2 border text-[11px] ${
                            entry.isFailure
                              ? 'bg-rose-500/10 border-rose-500/25'
                              : entry.isDuplicate
                                ? 'bg-amber-500/10 border-amber-500/25'
                                : 'bg-slate-900/60 border-white/[0.06]'
                          }`}>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400 mb-0.5">
                              <span>
                                #{entry.order} · {entry.senderType} ({entry.direction})
                                {entry.isDuplicate && <strong className="text-amber-300 mr-1.5">כפילות</strong>}
                                {entry.isFailure && <strong className="text-rose-300 mr-1.5">כשל</strong>}
                              </span>
                              <span className="font-mono text-[10px]">
                                {formatDateTime(entry.createdAt)}
                                {entry.gapSecondsFromPrevious !== null ? ` (+${entry.gapSecondsFromPrevious}s)` : ''}
                              </span>
                            </div>
                            <p className="text-slate-200 truncate">{entry.content}</p>
                            {entry.processingError && (
                              <p className="text-rose-300 text-[10px] mt-0.5">{entry.processingError}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null
                )}
              </div>
            )}

            {selectedConversation.waitingForHuman &&
              selectedConversation.handoffAlertStatus === 'failed' && (
                <div className="bg-rose-500/10 border-b border-rose-500/30 px-5 py-3 flex items-start gap-2.5 text-xs text-rose-200">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">
                      השיחה ממתינה לנציג אנושי, אך שליחת התראת WhatsApp למנהל נכשלה.
                    </p>
                    <p className="text-rose-300/90">
                      {selectedConversation.handoffAlertError
                        ? `סיבת הכשל: ${selectedConversation.handoffAlertError}`
                        : 'בדקו את חיבור WhatsApp או לחצו "נסה שוב" במרכז ההתראות.'}
                    </p>
                  </div>
                </div>
              )}

            {messages.length > 0 && (
              <div className="bg-[#0a101d] border-b border-white/[0.06] px-4 py-2 flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <input
                  type="search"
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                  placeholder="חיפוש בתוך הודעות השיחה..."
                  aria-label="חיפוש בתוך השיחה"
                  className="bg-transparent text-xs text-slate-200 placeholder:text-slate-500 flex-1 focus:outline-none"
                />
                {threadSearch.trim() && (
                  <>
                    <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                      {messages.filter((m) => m.content.toLowerCase().includes(threadSearch.trim().toLowerCase())).length} / {messages.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setThreadSearch('')}
                      aria-label="נקה חיפוש בשיחה"
                      className="p-0.5 text-slate-400 hover:text-white rounded"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {loadingMessages ? (
                <div className="space-y-3">
                  <div className="h-14 w-2/3 rounded-2xl nl-skeleton" />
                  <div className="h-14 w-2/3 mr-auto rounded-2xl nl-skeleton" />
                </div>
              ) : messages.length === 0 ? (
                <div className="text-center py-12 text-xs text-slate-400">
                  אין הודעות מתועדות בשיחה זו.
                </div>
              ) : (
                messages
                  .filter((m) =>
                    !threadSearch.trim()
                      ? true
                      : m.content.toLowerCase().includes(threadSearch.trim().toLowerCase())
                  )
                  .map((msg) => {
                  const isOutbound = msg.direction === 'outbound';
                  const senderLabel =
                    msg.senderType === 'trainee'
                      ? 'מתאמן'
                      : msg.senderType === 'trainer'
                        ? 'מאמן (ידני)'
                        : 'בוט AI';

                  return (
                    <div
                      key={msg.id}
                      className={`group flex flex-col max-w-[85%] sm:max-w-[74%] nl-fade-in ${
                        isOutbound ? 'mr-auto items-end' : 'ml-auto items-start'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-1 px-1">
                        {msg.senderType === 'bot' ? (
                          <Bot className="w-3.5 h-3.5 text-sky-400" />
                        ) : (
                          <User className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        <span className="font-semibold">{senderLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {formatDateTime(msg.createdAt)}
                        </span>
                        {msg.processingStatus === 'failed' && (
                          <span className="inline-flex items-center gap-1 text-rose-300 text-[10px] font-semibold">
                            <AlertCircle className="w-3 h-3" />
                            <span>כשל</span>
                          </span>
                        )}
                        {(msg.processingStatus === 'processing' ||
                          msg.processingStatus === 'send_pending' ||
                          msg.processingStatus === 'received') && (
                          <span className="inline-flex items-center gap-1 text-amber-300 text-[10px] font-semibold">
                            <Clock className="w-3 h-3" />
                            <span>{msg.processingStatus === 'processing' ? 'בעיבוד' : 'ממתין'}</span>
                          </span>
                        )}
                        <button
                          type="button"
                          title="העתק הודעה"
                          aria-label="העתק הודעה"
                          onClick={() => {
                            void navigator.clipboard?.writeText(msg.content);
                            setCopiedMsgId(msg.id);
                            window.setTimeout(() => setCopiedMsgId((cur) => (cur === msg.id ? null : cur)), 1400);
                          }}
                          className="p-0.5 text-slate-500 hover:text-sky-300 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        {copiedMsgId === msg.id && (
                          <span className="text-[10px] text-emerald-300">הועתק</span>
                        )}
                      </div>
                      <div
                        className={`px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                          isOutbound
                            ? msg.senderType === 'trainer'
                              ? 'bg-violet-600/85 text-white rounded-2xl rounded-tl-sm border border-violet-400/25'
                              : 'bg-sky-600/80 text-white rounded-2xl rounded-tl-sm border border-sky-400/25'
                            : 'bg-[#111a2e] border border-white/[0.08] text-slate-100 rounded-2xl rounded-tr-sm'
                        }`}
                      >
                        {msg.content}
                      </div>
                      {msg.processingStatus === 'failed' && msg.processingError && (
                        <p className="text-[10px] text-rose-300 mt-1 px-1">{msg.processingError}</p>
                      )}
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            <footer className="bg-[#0c1322] p-3.5 sm:p-4 border-t border-white/[0.08] space-y-2">
              {sendError && (
                <div className="flex items-center gap-2 text-xs text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{sendError}</span>
                </div>
              )}

              {!waConnected && (
                <p className="text-xs text-amber-300 font-medium">
                  WhatsApp אינו מחובר כרגע — יש לחבר את החשבון כדי לשלוח הודעות ידניות.
                </p>
              )}

              <form onSubmit={handleSend} className="flex items-center gap-2">
                <input
                  type="text"
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  disabled={!waConnected || sending}
                  placeholder={
                    waConnected
                      ? 'כתוב הודעה ידנית למתאמן (מעביר לטיפול אנושי)...'
                      : 'חבר את WhatsApp כדי לשלוח הודעות...'
                  }
                  className="nl-input flex-1 px-3.5 py-2.5 text-sm disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!waConnected || sending || !draftText.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-950 bg-sky-400 rounded-xl hover:bg-sky-300 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">{sending ? 'שולח...' : 'שלח'}</span>
                </button>
              </form>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
