import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Hand,
  MessageSquare,
  PhoneOff,
  Search,
  Send,
  User,
} from 'lucide-react';
import type {
  ChatMessage,
  ConversationSummary,
  WhatsAppConnectionStatus,
} from '../../shared/types.ts';
import { formatDateTime } from '../lib/formatters.ts';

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
  const [filterMode, setFilterMode] = useState<'all' | 'bot' | 'manual'>('all');
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [togglingTakeover, setTogglingTakeover] = useState(false);
  const [blockingPhone, setBlockingPhone] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const selectedConversation =
    conversations.find((c) => c.id === selectedId) ?? null;

  const filteredConversations = conversations.filter((conv) => {
    const isHuman = conv.manualTakeover || conv.isBlocked;
    if (filterMode === 'bot' && isHuman) return false;
    if (filterMode === 'manual' && !isHuman) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return (
      conv.contactName.toLowerCase().includes(q) ||
      conv.phone.toLowerCase().includes(q)
    );
  });

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedId]);

  useEffect(() => {
    setSendError(null);
  }, [selectedId]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || !draftText.trim() || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await onSendManualMessage(selectedId, draftText.trim());
      setDraftText('');
    } catch (err: unknown) {
      setSendError(
        err instanceof Error ? err.message : 'שגיאה בשליחת ההודעה'
      );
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
      setSendError(
        err instanceof Error ? err.message : 'שגיאה בעדכון מצב השיחה'
      );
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
      setSendError(
        err instanceof Error ? err.message : 'שגיאה בהעברה לרשימת החסומים'
      );
    } finally {
      setBlockingPhone(false);
    }
  }

  const waConnected = waStatus === 'connected';

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[580px] lg:h-[calc(100vh-11rem)]">
      {/* Conversations list */}
      <section
        className={`lg:col-span-4 border-l border-slate-200 flex flex-col min-h-0 ${
          selectedId ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="חיפוש לפי שם או טלפון..."
              className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                filterMode === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              הכל ({conversations.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('bot')}
              className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                filterMode === 'bot'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              בוט
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('manual')}
              className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                filterMode === 'manual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              טיפול אנושי
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
          {loadingList && conversations.length === 0 ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-16 bg-slate-100 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <MessageSquare className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-900">אין שיחות להצגה</p>
              <p className="text-xs text-slate-500">
                {conversations.length === 0
                  ? 'כאשר מתאמנים ישלחו הודעות ל-WhatsApp המחובר, השיחות יופיעו כאן.'
                  : 'לא נמצאו שיחות התואמות לחיפוש או לסינון שנבחר.'}
              </p>
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const isSelected = conv.id === selectedId;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className={`w-full text-right p-4 transition-colors cursor-pointer space-y-1.5 ${
                    isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900 truncate">
                      {conv.contactName}
                    </span>
                    <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                      {formatDateTime(conv.lastMessageAt)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-slate-500 tabular-nums" dir="ltr">
                      {conv.phone}
                    </span>
                    <span
                      className={`font-medium shrink-0 ${
                        conv.isBlocked
                          ? 'text-red-700'
                          : conv.waitingForHuman && conv.handoffAlertStatus === 'failed'
                            ? 'text-red-700'
                            : conv.waitingForHuman
                              ? 'text-amber-700'
                              : conv.manualTakeover
                                ? 'text-amber-700'
                                : 'text-teal-700'
                      }`}
                    >
                      {conv.isBlocked
                        ? 'חסום לבוט'
                        : conv.waitingForHuman && conv.handoffAlertStatus === 'failed'
                          ? 'ממתין לנציג (כשל בהתראה)'
                          : conv.waitingForHuman
                            ? 'ממתין לנציג אנושי'
                            : conv.manualTakeover
                              ? 'טיפול אנושי'
                              : 'מענה אוטומטי'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 truncate">
                    {conv.lastMessageText || 'ללא תוכן טקסט'}
                  </p>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Active thread */}
      <section
        className={`lg:col-span-8 flex flex-col min-h-0 bg-slate-50/50 ${
          selectedId ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {!selectedConversation ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
            <MessageSquare className="w-9 h-9 text-slate-300" />
            <p className="text-sm font-semibold text-slate-900">
              בחר שיחה לצפייה בהודעות
            </p>
            <p className="text-xs text-slate-500 max-w-sm">
              תוכל לראות את היסטוריית ההודעות הנכנסות והיוצאות ולהשתלט ידנית על המענה בכל רגע.
            </p>
          </div>
        ) : (
          <>
            <header className="bg-white px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectConversation(null)}
                  className="lg:hidden p-2 -mr-2 text-slate-600 hover:text-slate-900 rounded-lg"
                  aria-label="חזרה לרשימת השיחות"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-base font-bold text-slate-900 truncate">
                      {selectedConversation.contactName}
                    </h2>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-xs text-slate-500 tabular-nums" dir="ltr">
                      {selectedConversation.phone}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    מצב נוכחי:{' '}
                    <span
                      className={`font-medium ${
                        selectedConversation.isBlocked
                          ? 'text-red-700'
                          : selectedConversation.waitingForHuman &&
                              selectedConversation.handoffAlertStatus === 'failed'
                            ? 'text-red-700'
                            : selectedConversation.manualTakeover
                              ? 'text-amber-700'
                              : 'text-teal-700'
                      }`}
                    >
                      {selectedConversation.isBlocked
                        ? 'חסום ברשימת טיפול אנושי (הבוט לא יענה עד הסרה מהרשימה)'
                        : selectedConversation.waitingForHuman &&
                            selectedConversation.handoffAlertStatus === 'failed'
                          ? 'ממתין לנציג אנושי (שליחת התראת WhatsApp למנהל נכשלה)'
                          : selectedConversation.waitingForHuman
                            ? 'ממתין לנציג אנושי (הבוט מושהה בשיחה זו)'
                            : selectedConversation.manualTakeover
                              ? 'טיפול אנושי (הבוט מושהה בשיחה זו)'
                              : 'בוט AI אוטומטי פעיל'}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {selectedConversation.isBlocked ? (
                  onOpenBlockedList && (
                    <button
                      type="button"
                      onClick={onOpenBlockedList}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <PhoneOff className="w-3.5 h-3.5" />
                      <span>מנוהל ברשימת החסומים</span>
                    </button>
                  )
                ) : (
                  onBlockPhone && (
                    <button
                      type="button"
                      disabled={blockingPhone}
                      onClick={() => void handleBlockCurrentPhone()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      <PhoneOff className="w-3.5 h-3.5" />
                      <span>{blockingPhone ? 'חוסם...' : 'חסום בוט לצמיתות'}</span>
                    </button>
                  )
                )}

                <button
                  type="button"
                  disabled={togglingTakeover}
                  onClick={handleToggleTakeover}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                    selectedConversation.manualTakeover
                      ? 'bg-teal-700 text-white hover:bg-teal-800'
                      : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  {selectedConversation.manualTakeover ? (
                    <>
                      <Bot className="w-3.5 h-3.5" />
                      <span>החזר למענה אוטומטי</span>
                    </>
                  ) : (
                    <>
                      <Hand className="w-3.5 h-3.5" />
                      <span>העבר לטיפול אנושי</span>
                    </>
                  )}
                </button>
              </div>
            </header>

            {selectedConversation.waitingForHuman &&
              selectedConversation.handoffAlertStatus === 'failed' && (
                <div className="bg-red-50 border-b border-red-200 px-5 py-3 flex items-start gap-2.5 text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">
                      השיחה ממתינה לנציג אנושי, אך שליחת התראת WhatsApp למנהל נכשלה.
                    </p>
                    <p className="text-red-700">
                      {selectedConversation.handoffAlertError
                        ? `סיבת הכשל: ${selectedConversation.handoffAlertError}`
                        : 'יש לבדוק את חיבור WhatsApp וללחוץ על "נסה שוב" במסך ההגדרות.'}
                    </p>
                  </div>
                </div>
              )}

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {loadingMessages ? (
                <div className="space-y-3">
                  <div className="h-14 w-2/3 bg-white border border-slate-200 rounded-xl animate-pulse" />
                  <div className="h-14 w-2/3 mr-auto bg-white border border-slate-200 rounded-xl animate-pulse" />
                </div>
              ) : messages.length === 0 ? (
                <div className="text-center py-12 text-xs text-slate-500">
                  אין הודעות מתועדות בשיחה זו.
                </div>
              ) : (
                messages.map((msg) => {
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
                      className={`flex flex-col max-w-[82%] sm:max-w-[72%] ${
                        isOutbound ? 'mr-auto items-end' : 'ml-auto items-start'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1 px-1">
                        {msg.senderType === 'bot' ? (
                          <Bot className="w-3.5 h-3.5 text-teal-700" />
                        ) : (
                          <User className="w-3.5 h-3.5 text-slate-500" />
                        )}
                        <span className="font-medium">{senderLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDateTime(msg.createdAt)}
                        </span>
                      </div>
                      <div
                        className={`px-4 py-2.5 rounded-xl text-sm leading-relaxed whitespace-pre-wrap break-words ${
                          isOutbound
                            ? msg.senderType === 'trainer'
                              ? 'bg-slate-900 text-white'
                              : 'bg-teal-700 text-white'
                            : 'bg-white border border-slate-200 text-slate-900'
                        }`}
                      >
                        {msg.content}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            <footer className="bg-white p-4 border-t border-slate-200 space-y-2">
              {sendError && (
                <div className="flex items-center gap-2 text-xs text-red-600">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{sendError}</span>
                </div>
              )}

              {!waConnected && (
                <p className="text-xs text-amber-700">
                  WhatsApp אינו מחובר כרגע — יש לחבר את החשבון כדי לשלוח הודעות ידניות למתאמן.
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
                      ? 'כתוב הודעה ידנית למתאמן (מפעיל טיפול אנושי ומבטל מענה בוט)...'
                      : 'חבר את WhatsApp כדי לשלוח הודעות...'
                  }
                  className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 focus:bg-white disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={!waConnected || sending || !draftText.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Send className="w-4 h-4" />
                  <span>{sending ? 'שולח...' : 'שלח'}</span>
                </button>
              </form>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
