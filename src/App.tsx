import { useCallback, useEffect, useState } from 'react';
import { Menu, QrCode } from 'lucide-react';
import type {
  ActivityCategory,
  ActivityLogEntry,
  BotSettings,
  ChatMessage,
  ConversationSummary,
  DashboardSummary,
  WhatsAppState,
} from '../shared/types.ts';
import { api, subscribeToServerEvents } from './lib/api.ts';
import { Sidebar, type NavSection } from './components/Sidebar.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { WhatsAppConnectView } from './components/WhatsAppConnectView.tsx';
import { ConversationsView } from './components/ConversationsView.tsx';
import { BotSettingsView } from './components/BotSettingsView.tsx';
import { ActivityLogsView } from './components/ActivityLogsView.tsx';

const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: 'לוח בקרה ראשי',
  whatsapp: 'חיבור WhatsApp',
  conversations: 'ניהול שיחות מתאמנים',
  settings: 'הגדרות הבוט',
  logs: 'היסטוריית פעילות',
};

const DEFAULT_WA_STATE: WhatsAppState = {
  status: 'disconnected',
  qrCodeDataUrl: null,
  connectedPhone: null,
  connectedName: null,
  lastError: null,
  updatedAt: new Date().toISOString(),
};

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [togglingBot, setTogglingBot] = useState(false);

  const [waState, setWaState] = useState<WhatsAppState>(DEFAULT_WA_STATE);
  const [waBusy, setWaBusy] = useState(false);
  const [waActionError, setWaActionError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [conversationSearch, setConversationSearch] = useState('');

  const [settings, setSettings] = useState<BotSettings | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(false);

  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logCategory, setLogCategory] = useState<ActivityCategory | 'all'>('all');
  const [logSearch, setLogSearch] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      setDashboardError(null);
      const data = await api.getDashboard();
      setDashboard(data);
      setWaState(data.whatsapp);
      setGeminiConfigured(data.geminiConfigured);
    } catch (err: unknown) {
      setDashboardError(
        err instanceof Error ? err.message : 'שגיאה בטעינת לוח הבקרה'
      );
    } finally {
      setLoadingDashboard(false);
    }
  }, []);

  const loadConversations = useCallback(async () => {
    setLoadingConversations(true);
    try {
      const data = await api.listConversations();
      setConversations(data.conversations);
    } catch {
      // Handled gracefully in UI
    } finally {
      setLoadingConversations(false);
    }
  }, []);

  const loadMessages = useCallback(async (conversationId: string) => {
    setLoadingMessages(true);
    try {
      const data = await api.getConversationMessages(conversationId);
      setMessages(data.messages);
    } catch {
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setLoadingSettings(true);
    try {
      const data = await api.getSettings();
      setSettings(data.settings);
      setGeminiConfigured(data.geminiConfigured);
    } finally {
      setLoadingSettings(false);
    }
  }, []);

  const loadLogs = useCallback(
    async (category = logCategory, search = logSearch) => {
      setLoadingLogs(true);
      try {
        const data = await api.listLogs({ category, search, limit: 150 });
        setLogs(data.logs);
      } finally {
        setLoadingLogs(false);
      }
    },
    [logCategory, logSearch]
  );

  useEffect(() => {
    void loadDashboard();
    void loadConversations();
    void loadSettings();
  }, [loadDashboard, loadConversations, loadSettings]);

  useEffect(() => {
    if (activeSection === 'logs') {
      void loadLogs(logCategory, logSearch);
    }
  }, [activeSection, logCategory, logSearch, loadLogs]);

  useEffect(() => {
    if (selectedConversationId) {
      void loadMessages(selectedConversationId);
    } else {
      setMessages([]);
    }
  }, [selectedConversationId, loadMessages]);

  // Real-time SSE updates from server
  useEffect(() => {
    const unsubscribe = subscribeToServerEvents((event) => {
      if (event.type === 'whatsapp_state') {
        setWaState(event.payload);
        setDashboard((prev) =>
          prev ? { ...prev, whatsapp: event.payload } : prev
        );
      } else if (event.type === 'settings_updated') {
        setSettings(event.payload);
        setDashboard((prev) =>
          prev
            ? {
                ...prev,
                botActive: event.payload.isActive,
                botName: event.payload.botName,
              }
            : prev
        );
      } else if (event.type === 'conversation_updated') {
        const updated = event.payload;
        setConversations((prev) => {
          const without = prev.filter((c) => c.id !== updated.id);
          return [updated, ...without].sort((a, b) => {
            const ta = a.lastMessageAt || a.createdAt;
            const tb = b.lastMessageAt || b.createdAt;
            return tb.localeCompare(ta);
          });
        });
        void loadDashboard();
      } else if (event.type === 'message_created') {
        const created = event.payload;
        if (created.conversationId === selectedConversationId) {
          setMessages((prev) => {
            if (prev.some((m) => m.id === created.id)) return prev;
            return [...prev, created];
          });
        }
        void loadDashboard();
      } else if (event.type === 'activity_logged') {
        const entry = event.payload;
        setLogs((prev) => [entry, ...prev.filter((l) => l.id !== entry.id)].slice(0, 150));
        setDashboard((prev) =>
          prev
            ? {
                ...prev,
                recentLogs: [entry, ...prev.recentLogs.filter((l) => l.id !== entry.id)].slice(
                  0,
                  8
                ),
              }
            : prev
        );
        void loadDashboard();
      }
    });

    return unsubscribe;
  }, [selectedConversationId, loadDashboard]);

  async function handleToggleBot(nextActive: boolean) {
    setTogglingBot(true);
    try {
      setDashboardError(null);
      const res = await api.toggleBotActive(nextActive);
      setSettings(res.settings);
      await loadDashboard();
    } catch (err: unknown) {
      setDashboardError(
        err instanceof Error ? err.message : 'שגיאה בשינוי מצב הבוט'
      );
    } finally {
      setTogglingBot(false);
    }
  }

  async function handleConnectWhatsApp() {
    setWaBusy(true);
    setWaActionError(null);
    try {
      const next = await api.connectWhatsApp();
      setWaState(next);
    } catch (err: unknown) {
      setWaActionError(
        err instanceof Error ? err.message : 'שגיאה בפתיחת חיבור WhatsApp'
      );
    } finally {
      setWaBusy(false);
    }
  }

  async function handleDisconnectWhatsApp() {
    setWaBusy(true);
    setWaActionError(null);
    try {
      const next = await api.disconnectWhatsApp();
      setWaState(next);
    } catch (err: unknown) {
      setWaActionError(
        err instanceof Error ? err.message : 'שגיאה בניתוק WhatsApp'
      );
    } finally {
      setWaBusy(false);
    }
  }

  async function handleRefreshWhatsApp() {
    setWaBusy(true);
    setWaActionError(null);
    try {
      const next = await api.getWhatsAppStatus();
      setWaState(next);
    } catch (err: unknown) {
      setWaActionError(
        err instanceof Error ? err.message : 'שגיאה בקבלת סטטוס WhatsApp'
      );
    } finally {
      setWaBusy(false);
    }
  }

  async function handleToggleTakeover(id: string, manualTakeover: boolean) {
    const res = await api.setConversationTakeover(id, manualTakeover);
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? res.conversation : c))
    );
  }

  async function handleSendManualMessage(id: string, text: string) {
    const res = await api.sendManualMessage(id, text);
    setMessages((prev) => {
      if (prev.some((m) => m.id === res.message.id)) return prev;
      return [...prev, res.message];
    });
    await loadConversations();
  }

  async function handleSaveSettings(payload: Omit<BotSettings, 'updatedAt'>) {
    const res = await api.updateSettings(payload);
    setSettings(res.settings);
    setGeminiConfigured(res.geminiConfigured);
    await loadDashboard();
  }

  function handleNavigate(section: NavSection, conversationId?: string) {
    setActiveSection(section);
    if (conversationId) {
      setSelectedConversationId(conversationId);
    }
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={(sec) => setActiveSection(sec)}
        botActive={settings?.isActive ?? dashboard?.botActive ?? false}
        waStatus={waState.status}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-4 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -mr-2 text-slate-600 hover:text-slate-900 rounded-lg focus-visible:outline-2 focus-visible:outline-teal-700"
              aria-label="פתח תפריט ניווט"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-lg font-bold text-slate-900 truncate">
              {SECTION_TITLES[activeSection]}
            </h1>
          </div>

          <div className="hidden md:flex items-center gap-6 text-sm text-slate-600">
            <button
              type="button"
              onClick={() => setActiveSection('dashboard')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              לוח בקרה
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('conversations')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              שיחות
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('settings')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              הגדרות
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('logs')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              יומן פעילות
            </button>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setActiveSection('whatsapp')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>{waState.status === 'connected' ? 'WhatsApp מחובר' : 'חבר WhatsApp'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeSection === 'dashboard' && (
            <DashboardView
              summary={dashboard}
              loading={loadingDashboard}
              error={dashboardError}
              togglingBot={togglingBot}
              onToggleBot={handleToggleBot}
              onNavigate={handleNavigate}
            />
          )}

          {activeSection === 'whatsapp' && (
            <WhatsAppConnectView
              waState={waState}
              busy={waBusy}
              actionError={waActionError}
              onConnect={handleConnectWhatsApp}
              onDisconnect={handleDisconnectWhatsApp}
              onRefresh={handleRefreshWhatsApp}
            />
          )}

          {activeSection === 'conversations' && (
            <ConversationsView
              conversations={conversations}
              selectedId={selectedConversationId}
              messages={messages}
              loadingList={loadingConversations}
              loadingMessages={loadingMessages}
              waStatus={waState.status}
              searchQuery={conversationSearch}
              onSearchChange={setConversationSearch}
              onSelectConversation={setSelectedConversationId}
              onToggleTakeover={handleToggleTakeover}
              onSendManualMessage={handleSendManualMessage}
            />
          )}

          {activeSection === 'settings' && (
            <BotSettingsView
              settings={settings}
              geminiConfigured={geminiConfigured}
              loading={loadingSettings}
              onSave={handleSaveSettings}
            />
          )}

          {activeSection === 'logs' && (
            <ActivityLogsView
              logs={logs}
              loading={loadingLogs}
              category={logCategory}
              search={logSearch}
              onCategoryChange={setLogCategory}
              onSearchChange={setLogSearch}
              onRefresh={() => void loadLogs(logCategory, logSearch)}
            />
          )}
        </main>
      </div>
    </div>
  );
}
