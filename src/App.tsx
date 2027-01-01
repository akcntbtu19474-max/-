import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Menu, QrCode, Search } from 'lucide-react';
import type {
  ActivityCategory,
  ActivityLogEntry,
  ArboxConnectionDiagnostics,
  ArboxErrorLogEntry,
  ArboxPaymentSummary,
  ArboxSessionRecord,
  ArboxStatusSummary,
  AuthStatus,
  BlockedNumberEntry,
  BotSettings,
  ChatMessage,
  ConversationSummary,
  DashboardSummary,
  HandoffAlertRecord,
  ManagerAlertQueueRecord,
  SystemHealthSummary,
  WhatsAppState,
} from '../shared/types.ts';
import {
  api,
  onUnauthorized,
  setAuthToken,
  subscribeToServerEvents,
} from './lib/api.ts';
import { getNavGroupTitle, Sidebar, type NavSection } from './components/Sidebar.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { WhatsAppConnectView } from './components/WhatsAppConnectView.tsx';
import { ConversationsView } from './components/ConversationsView.tsx';
import { BlockedNumbersView } from './components/BlockedNumbersView.tsx';
import { BotSettingsView } from './components/BotSettingsView.tsx';
import { ActivityLogsView } from './components/ActivityLogsView.tsx';
import { ArboxView } from './components/ArboxView.tsx';
import { CustomersView } from './components/CustomersView.tsx';
import { LeadsView } from './components/LeadsView.tsx';
import { ScheduleView } from './components/ScheduleView.tsx';
import { TrialsView } from './components/TrialsView.tsx';
import { TasksView } from './components/TasksView.tsx';
import { TemplatesView } from './components/TemplatesView.tsx';
import { BotKnowledgeView } from './components/BotKnowledgeView.tsx';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import { MonitoringView } from './components/MonitoringView.tsx';
import { AlertsCenterView } from './components/AlertsCenterView.tsx';
import { AiInsightsView } from './components/AiInsightsView.tsx';
import { AiLabView } from './components/AiLabView.tsx';
import { CommandCenterView } from './components/CommandCenterView.tsx';
import { BotControlCenterView } from './components/BotControlCenterView.tsx';
import { CapabilitiesMapView } from './components/CapabilitiesMapView.tsx';
import { HandoverGuideView } from './components/HandoverGuideView.tsx';
import { SalesIntelligenceView } from './components/SalesIntelligenceView.tsx';
import { ServiceIntelligenceView } from './components/ServiceIntelligenceView.tsx';
import { DecisionCenterView } from './components/DecisionCenterView.tsx';
import { AutomationsView } from './components/AutomationsView.tsx';
import { CustomerLifecycleView } from './components/CustomerLifecycleView.tsx';
import { GlobalSearchModal } from './components/GlobalSearchModal.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { ToastContainer, type ToastItem } from './components/ui.tsx';

const SECTION_TITLES: Record<NavSection, string> = {
  command_center: 'מרכז בקרה מאוחד',
  dashboard: 'לוח בקרה',
  bot_control: 'מרכז שליטה בבוט',
  handover: 'מוכנות ומדריך מסירה למאיה',
  capabilities: 'מפת יכולות ומפת דרכים',
  alerts: 'מרכז התראות',
  insights: 'תובנות AI',
  conversations: 'שיחות WhatsApp',
  customers: 'לקוחות (CRM)',
  lifecycle: 'מרכז מחזור לקוח',
  leads: 'לידים ומשפך מכירות',
  sales_intelligence: 'מודיעין מכירות ומשפך',
  service_intelligence: 'שירות לקוחות ותקלות',
  decision_center: 'מרכז החלטות ואוטונומיה',
  schedule: 'אימונים ומערכת שעות',
  arbox: 'אינטגרציית Arbox',
  trials: 'אימוני ניסיון',
  tasks: 'משימות צוות',
  templates: 'תבניות הודעות',
  automations: 'אוטומציות חכמות',
  knowledge: 'ידע של הסטודיו',
  ai_lab: 'מעבדת AI ובקרה',
  analytics: 'אנליטיקה ודוחות',
  monitoring: 'ניטור וגיבויים',
  settings: 'הגדרות מערכת',
};

const DEFAULT_WA_STATE: WhatsAppState = {
  status: 'unknown',
  qrCodeDataUrl: null,
  connectedPhone: null,
  connectedName: null,
  lastError: null,
  updatedAt: new Date().toISOString(),
  isSocketOpen: false,
  isReconnectScheduled: false,
  manualDisconnect: false,
  hasSavedSession: false,
  reconnectAttempts: 0,
  disconnectsLast24h: 0,
  lastConnectedAt: null,
  lastDisconnectedAt: null,
  lastReconnectedAt: null,
  lastDisconnectReason: null,
  lastDisconnectCode: null,
  lastEventAt: null,
  lastInboundMessageAt: null,
  pendingQueueCount: 0,
  uptimeSeconds: 0,
  connectedSinceAt: null,
  connectedDurationSeconds: null,
  serverStartedAt: null,
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authenticated, setAuthenticated] = useState(false);

  const [activeSection, setActiveSection] = useState<NavSection>(() => {
    try {
      const saved = localStorage.getItem('nl_active_section') as NavSection | null;
      if (saved && saved in SECTION_TITLES) return saved;
    } catch {
      // ignore storage errors
    }
    return 'dashboard';
  });
  const [waSubTab, setWaSubTab] = useState<'inbox' | 'connect' | 'blocked'>('inbox');
  const [monitoringSubTab, setMonitoringSubTab] = useState<'overview' | 'logs'>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [togglingBot, setTogglingBot] = useState(false);

  const [waState, setWaState] = useState<WhatsAppState>(DEFAULT_WA_STATE);
  const [health, setHealth] = useState<SystemHealthSummary | null>(null);
  const [waBusy, setWaBusy] = useState(false);
  const [waActionError, setWaActionError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const selectedConversationIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedConversationIdRef.current = selectedConversationId;
  }, [selectedConversationId]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [conversationSearch, setConversationSearch] = useState('');

  const [blockedNumbers, setBlockedNumbers] = useState<BlockedNumberEntry[]>([]);
  const [loadingBlocked, setLoadingBlocked] = useState(false);

  const [settings, setSettings] = useState<BotSettings | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(false);

  const [handoffAlerts, setHandoffAlerts] = useState<HandoffAlertRecord[]>([]);
  const [managerAlerts, setManagerAlerts] = useState<ManagerAlertQueueRecord[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);

  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logCategory, setLogCategory] = useState<ActivityCategory | 'all'>('all');
  const [logSearch, setLogSearch] = useState('');

  const [arboxStatus, setArboxStatus] = useState<ArboxStatusSummary | null>(null);
  const [arboxSessions, setArboxSessions] = useState<ArboxSessionRecord[]>([]);
  const [arboxErrors, setArboxErrors] = useState<ArboxErrorLogEntry[]>([]);
  const [arboxPayments, setArboxPayments] = useState<ArboxPaymentSummary | null>(null);
  const [arboxDiagnostics, setArboxDiagnostics] = useState<ArboxConnectionDiagnostics | null>(null);
  const [loadingArbox, setLoadingArbox] = useState(false);
  const [arboxBusy, setArboxBusy] = useState(false);
  const [arboxActionMessage, setArboxActionMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((type: ToastItem['type'], text: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setAuthStatus(status);
      setAuthenticated(status.authenticated);
    } catch {
      setAuthStatus({
        authenticated: false,
        setupRequired: false,
        envConfigured: false,
      });
      setAuthenticated(false);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('nl_active_section', activeSection);
    } catch {
      // ignore storage errors
    }
  }, [activeSection]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (authenticated) setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authenticated]);

  useEffect(() => {
    void refreshAuthStatus();
    const unsub = onUnauthorized(() => {
      setAuthenticated(false);
      void refreshAuthStatus();
    });
    return unsub;
  }, [refreshAuthStatus]);

  function handleAuthenticated(token: string) {
    setAuthToken(token);
    setAuthenticated(true);
    setAuthStatus((prev) =>
      prev
        ? { ...prev, authenticated: true, setupRequired: false }
        : { authenticated: true, setupRequired: false, envConfigured: false }
    );
  }

  function handleLogout() {
    void api.logoutAdmin().finally(() => {
      void refreshAuthStatus();
    });
    setAuthToken(null);
    setAuthenticated(false);
    setDashboard(null);
    setConversations([]);
    setMessages([]);
    setBlockedNumbers([]);
    setHandoffAlerts([]);
  }

  const loadDashboard = useCallback(async () => {
    if (!authenticated) return;
    try {
      setDashboardError(null);
      const data = await api.getDashboard();
      setDashboard(data);
      setWaState(data.whatsapp);
      if (data.health) setHealth(data.health);
      setGeminiConfigured(data.geminiConfigured);
    } catch (err: unknown) {
      setDashboardError(
        err instanceof Error ? err.message : 'שגיאה בטעינת לוח הבקרה'
      );
    } finally {
      setLoadingDashboard(false);
    }
  }, [authenticated]);

  const loadConversations = useCallback(async () => {
    if (!authenticated) return;
    setLoadingConversations(true);
    try {
      const data = await api.listConversations();
      setConversations(data.conversations);
    } catch {
      // Handled gracefully in UI
    } finally {
      setLoadingConversations(false);
    }
  }, [authenticated]);

  const loadBlockedNumbers = useCallback(async () => {
    if (!authenticated) return;
    setLoadingBlocked(true);
    try {
      const data = await api.listBlockedNumbers();
      setBlockedNumbers(data.items);
    } catch {
      // Handled gracefully in UI
    } finally {
      setLoadingBlocked(false);
    }
  }, [authenticated]);

  const loadMessages = useCallback(
    async (conversationId: string) => {
      if (!authenticated) return;
      setLoadingMessages(true);
      try {
        const data = await api.getConversationMessages(conversationId);
        if (selectedConversationIdRef.current !== conversationId) return;
        setMessages(data.messages);
      } catch {
        if (selectedConversationIdRef.current !== conversationId) return;
        setMessages([]);
      } finally {
        if (selectedConversationIdRef.current === conversationId) {
          setLoadingMessages(false);
        }
      }
    },
    [authenticated]
  );

  const loadSettings = useCallback(async () => {
    if (!authenticated) return;
    setLoadingSettings(true);
    try {
      const data = await api.getSettings();
      setSettings(data.settings);
      setGeminiConfigured(data.geminiConfigured);
    } catch {
      // Handled gracefully in UI
    } finally {
      setLoadingSettings(false);
    }
  }, [authenticated]);

  const loadHandoffAlerts = useCallback(async () => {
    if (!authenticated) return;
    setLoadingAlerts(true);
    try {
      const [handoffRes, managerRes] = await Promise.all([
        api.listHandoffAlerts(50),
        api.listManagerAlerts({ limit: 100 }),
      ]);
      setHandoffAlerts(handoffRes.alerts);
      setManagerAlerts(managerRes.alerts);
    } catch {
      // Handled gracefully in UI
    } finally {
      setLoadingAlerts(false);
    }
  }, [authenticated]);

  const loadLogs = useCallback(
    async (category = logCategory, search = logSearch) => {
      if (!authenticated) return;
      setLoadingLogs(true);
      try {
        const data = await api.listLogs({ category, search, limit: 150 });
        setLogs(data.logs);
      } catch {
        // Handled gracefully in UI
      } finally {
        setLoadingLogs(false);
      }
    },
    [authenticated, logCategory, logSearch]
  );

  const loadArbox = useCallback(async () => {
    if (!authenticated) return;
    setLoadingArbox(true);
    try {
      const [statusRes, sessionsRes, errorsRes, paymentsRes] = await Promise.all([
        api.getArboxStatus(),
        api.listArboxSessions(),
        api.listArboxErrors(),
        api.getArboxPayments(),
      ]);
      setArboxStatus(statusRes.status);
      setArboxSessions(sessionsRes.sessions);
      setArboxErrors(errorsRes.errors);
      setArboxPayments(paymentsRes.payments);
    } catch {
      // Handled gracefully in UI
    } finally {
      setLoadingArbox(false);
    }
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated) return;
    setLoadingDashboard(true);
    void loadDashboard();
    void loadConversations();
    void loadBlockedNumbers();
    void loadSettings();
    void loadHandoffAlerts();
    void loadArbox();
  }, [
    authenticated,
    loadDashboard,
    loadConversations,
    loadBlockedNumbers,
    loadSettings,
    loadHandoffAlerts,
    loadArbox,
  ]);

  useEffect(() => {
    if (!authenticated) return;
    if ((activeSection === 'monitoring' && monitoringSubTab === 'logs') || activeSection === 'alerts') {
      void loadLogs(logCategory, logSearch);
    } else if (activeSection === 'conversations' && waSubTab === 'blocked') {
      void loadBlockedNumbers();
    } else if (activeSection === 'settings') {
      void loadHandoffAlerts();
    } else if (activeSection === 'arbox') {
      void loadArbox();
    }
  }, [
    authenticated,
    activeSection,
    waSubTab,
    monitoringSubTab,
    logCategory,
    logSearch,
    loadLogs,
    loadBlockedNumbers,
    loadHandoffAlerts,
    loadArbox,
  ]);

  useEffect(() => {
    if (!authenticated) return;
    if (selectedConversationId) {
      void loadMessages(selectedConversationId);
    } else {
      setMessages([]);
    }
  }, [authenticated, selectedConversationId, loadMessages]);

  // Real-time SSE updates from server + automatic reconnect resync
  useEffect(() => {
    if (!authenticated) return;
    const unsubscribe = subscribeToServerEvents(
      (event) => {
        if (event.type === 'whatsapp_state') {
          setWaState(event.payload);
          setDashboardError(null);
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
        } else if (event.type === 'blocked_numbers_updated') {
          setBlockedNumbers(event.payload);
          void loadConversations();
          void loadDashboard();
        } else if (event.type === 'handoff_alerts_updated') {
          setHandoffAlerts(event.payload);
        } else if (event.type === 'manager_alerts_updated') {
          setManagerAlerts(event.payload);
        } else if (event.type === 'arbox_status_updated') {
          setArboxStatus(event.payload);
        } else if (event.type === 'arbox_payments_updated') {
          setArboxPayments(event.payload);
        }
      },
      (connected) => {
        setSseConnected(connected);
        if (connected) {
          void loadDashboard();
          void api
            .getWhatsAppStatus()
            .then((latest) => {
              setWaState(latest);
              setDashboardError(null);
            })
            .catch(() => {
              // Handled gracefully by dashboardError
            });
        }
      }
    );

    return unsubscribe;
  }, [authenticated, selectedConversationId, loadDashboard, loadConversations]);

  // Immediate resync when returning to tab/app on mobile or desktop
  useEffect(() => {
    if (!authenticated) return;
    const resyncNow = () => {
      if (document.visibilityState === 'hidden') return;
      void loadDashboard();
      void api
        .getWhatsAppStatus()
        .then((latest) => {
          setWaState(latest);
          setDashboardError(null);
        })
        .catch(() => {
          // Handled via dashboardError banner
        });
    };
    window.addEventListener('focus', resyncNow);
    window.addEventListener('online', resyncNow);
    window.addEventListener('pageshow', resyncNow);
    document.addEventListener('visibilitychange', resyncNow);
    return () => {
      window.removeEventListener('focus', resyncNow);
      window.removeEventListener('online', resyncNow);
      window.removeEventListener('pageshow', resyncNow);
      document.removeEventListener('visibilitychange', resyncNow);
    };
  }, [authenticated, loadDashboard]);

  // Adaptive fallback polling: fast (1.5s) during QR/reconnect, medium (8s) if SSE drops, gentle (30s) safety refresh otherwise
  useEffect(() => {
    if (!authenticated) return;
    const isTransitioning =
      waState.status === 'reconnecting' ||
      waState.status === 'qr_required' ||
      waState.status === 'unknown';
    const intervalMs = isTransitioning ? 1500 : !sseConnected ? 8000 : 30000;

    let cancelled = false;
    const poll = async () => {
      try {
        const latest = await api.getWhatsAppStatus();
        if (cancelled) return;
        setWaState(latest);
        setDashboardError(null);
        if (latest.status === 'qr_required' || latest.status === 'connected') {
          setWaActionError(null);
        }
      } catch (err) {
        if (!cancelled && !sseConnected) {
          setDashboardError(
            err instanceof Error ? err.message : 'אין תקשורת עם השרת כרגע'
          );
        }
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authenticated, waState.status, sseConnected]);

  async function handleToggleBot(nextActive: boolean) {
    setTogglingBot(true);
    try {
      setDashboardError(null);
      const res = await api.toggleBotActive(nextActive);
      setSettings(res.settings);
      await loadDashboard();
      pushToast('success', nextActive ? 'הבוט הופעל ועונה אוטומטית.' : 'הבוט הושהה זמנית.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'שגיאה בשינוי מצב הבוט';
      setDashboardError(msg);
      pushToast('error', msg);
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
      const nextHealth = await api.getHealth().catch(() => null);
      if (nextHealth) setHealth(nextHealth);
    } catch (err: unknown) {
      setWaActionError(
        err instanceof Error ? err.message : 'שגיאה בניתוק WhatsApp'
      );
    } finally {
      setWaBusy(false);
    }
  }

  async function handleUnpairWhatsApp() {
    setWaBusy(true);
    setWaActionError(null);
    try {
      const next = await api.unpairWhatsApp();
      setWaState(next);
      const nextHealth = await api.getHealth().catch(() => null);
      if (nextHealth) setHealth(nextHealth);
    } catch (err: unknown) {
      setWaActionError(
        err instanceof Error ? err.message : 'שגיאה בביטול קישור WhatsApp'
      );
    } finally {
      setWaBusy(false);
    }
  }

  async function handleRefreshWhatsApp() {
    setWaBusy(true);
    setWaActionError(null);
    try {
      const nextHealth = await api.getHealth();
      setHealth(nextHealth);
      setWaState(nextHealth.whatsapp);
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

  async function handleAddBlockedNumber(phone: string, note: string) {
    await api.addBlockedNumber(phone, note);
    await loadBlockedNumbers();
    await loadConversations();
    await loadDashboard();
  }

  async function handleUpdateBlockedNote(id: number, note: string) {
    await api.updateBlockedNumberNote(id, note);
    await loadBlockedNumbers();
  }

  async function handleRemoveBlockedNumber(id: number) {
    await api.removeBlockedNumber(id);
    await loadBlockedNumbers();
    await loadConversations();
    await loadDashboard();
  }

  async function handleSaveSettings(payload: Omit<BotSettings, 'updatedAt'>) {
    const res = await api.updateSettings(payload);
    setSettings(res.settings);
    setGeminiConfigured(res.geminiConfigured);
    await loadDashboard();
    pushToast('success', 'הגדרות המערכת נשמרו בהצלחה.');
  }

  async function handleSendTestAlert(phone: string): Promise<HandoffAlertRecord> {
    const res = await api.sendTestHandoffAlert(phone || undefined);
    await loadHandoffAlerts();
    return res.alert;
  }

  async function handleRetryAlert(alertId: number): Promise<HandoffAlertRecord> {
    const res = await api.retryHandoffAlert(alertId);
    await loadHandoffAlerts();
    return res.alert;
  }

  async function handleAckManagerAlert(alertId: number): Promise<void> {
    await api.acknowledgeManagerAlert(alertId);
    await loadHandoffAlerts();
  }

  async function handleRetryManagerAlert(alertId: number): Promise<void> {
    await api.retryManagerAlert(alertId);
    await loadHandoffAlerts();
  }

  async function handleSaveArboxConfig(payload: {
    apiKey?: string;
    locationId?: string | null;
    syncIntervalMinutes?: number;
    freshnessTtlMinutes?: number;
    botLiveScheduleEnabled?: boolean;
    bookingApiEnabled?: boolean;
  }) {
    setArboxBusy(true);
    setArboxActionMessage(null);
    try {
      const res = await api.updateArboxConfig(payload);
      setArboxStatus(res.status);
      setArboxActionMessage({ type: 'success', text: 'הגדרות Arbox נשמרו בשרת בהצלחה.' });
      await loadArbox();
    } catch (err: unknown) {
      setArboxActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'שגיאה בשמירת הגדרות Arbox',
      });
    } finally {
      setArboxBusy(false);
    }
  }

  async function handleClearArboxKey() {
    setArboxBusy(true);
    setArboxActionMessage(null);
    try {
      const res = await api.clearArboxApiKey();
      setArboxStatus(res.status);
      setArboxActionMessage({ type: 'success', text: 'מפתח ה-API של Arbox הוסר.' });
    } catch (err: unknown) {
      setArboxActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'שגיאה בהסרת מפתח Arbox',
      });
    } finally {
      setArboxBusy(false);
    }
  }

  async function handleTestArboxConnection() {
    setArboxBusy(true);
    setArboxActionMessage(null);
    try {
      const res = await api.testArboxConnection();
      setArboxStatus(res.status);
      setArboxDiagnostics(res.diagnostics ?? null);
      setArboxActionMessage({ type: res.ok ? 'success' : 'error', text: res.message });
      await loadArbox();
    } catch (err: unknown) {
      setArboxActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'בדיקת החיבור ל-Arbox נכשלה',
      });
      await loadArbox();
    } finally {
      setArboxBusy(false);
    }
  }

  async function handleManualArboxSync() {
    setArboxBusy(true);
    setArboxActionMessage(null);
    try {
      const res = await api.syncArboxSchedule();
      setArboxStatus(res.status);
      setArboxActionMessage({
        type: res.ok ? 'success' : 'error',
        text: res.ok
          ? `הסנכרון הושלם — סונכרנו ${res.syncedCount} אימונים מ-Arbox.`
          : res.error || 'סנכרון Arbox נכשל',
      });
      await loadArbox();
    } catch (err: unknown) {
      setArboxActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'שגיאה בסנכרון מול Arbox',
      });
      await loadArbox();
    } finally {
      setArboxBusy(false);
    }
  }

  async function handleRetryArboxPaymentConfirmation(paymentId: number) {
    setArboxBusy(true);
    setArboxActionMessage(null);
    try {
      const res = await api.retryArboxPaymentConfirmation(paymentId);
      setArboxPayments(res.summary);
      setArboxActionMessage({
        type: res.ok ? 'success' : 'error',
        text: res.duplicate
          ? 'אישור התשלום כבר נשלח בעבר ללקוח (מניעת כפילות).'
          : res.waSent
            ? 'אישור התשלום נשלח בהצלחה ללקוח ב-WhatsApp.'
            : res.needsReview
              ? 'התשלום מסומן לבדיקה ידנית (אין התאמת טלפון חד-משמעית).'
              : res.error || 'לא ניתן היה לשלוח אישור תשלום כרגע.',
      });
    } catch (err: unknown) {
      setArboxActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'שגיאה בניסיון שליחת אישור תשלום',
      });
    } finally {
      setArboxBusy(false);
    }
  }

  function handleNavigate(section: NavSection | 'whatsapp' | 'blocked' | 'logs', conversationId?: string) {
    if (section === 'whatsapp') {
      setWaSubTab('connect');
      setActiveSection('conversations');
      return;
    }
    if (section === 'blocked') {
      setWaSubTab('blocked');
      setActiveSection('conversations');
      return;
    }
    if (section === 'logs') {
      setMonitoringSubTab('logs');
      setActiveSection('monitoring');
      return;
    }
    setActiveSection(section);
    if (section === 'conversations') {
      setWaSubTab('inbox');
    }
    if (conversationId) {
      setSelectedConversationId(conversationId);
    }
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#060a12] flex items-center justify-center p-4">
        <div className="text-sm text-slate-400">טוען מערכת...</div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <AuthGate
        authStatus={authStatus}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const waitingHumanCount = conversations.filter((c) => Boolean(c.waitingForHuman)).length;
  const failedAlertsCount = handoffAlerts.filter((a) => a.status === 'failed').length;
  const unackManagerAlertsCount = managerAlerts.filter(
    (a) => !a.acknowledgedAt && (a.severity === 'critical' || a.severity === 'warning' || a.alertType === 'new_customer')
  ).length;
  const totalAlertsBadge = waitingHumanCount + failedAlertsCount + unackManagerAlertsCount;

  return (
    <div className="min-h-screen flex bg-[#060a12] text-slate-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={(sec) => setActiveSection(sec)}
        botActive={settings?.isActive ?? dashboard?.botActive ?? false}
        waStatus={waState.status}
        blockedCount={blockedNumbers.length}
        alertsCount={totalAlertsBadge}
        waitingHumanCount={waitingHumanCount}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onLogout={handleLogout}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 nl-glass border-b border-white/[0.08] px-3 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -mr-1.5 text-slate-400 hover:text-white hover:bg-white/[0.06] rounded-xl shrink-0"
              aria-label="פתח תפריט ניווט"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex items-baseline gap-2">
              {(() => {
                const groupTitle = getNavGroupTitle(activeSection);
                return groupTitle ? (
                  <span className="hidden xl:inline text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
                    {groupTitle}
                    <span className="mx-1.5 text-slate-700" aria-hidden="true">/</span>
                  </span>
                ) : null;
              })()}
              <h1 className="font-display text-sm sm:text-base lg:text-lg font-bold text-slate-100 truncate">
                {SECTION_TITLES[activeSection]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-300 bg-[#0c1322] hover:bg-[#131d33] border border-white/[0.08] rounded-xl transition-colors whitespace-nowrap"
              aria-label="חיפוש גלובלי"
            >
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden md:inline">חיפוש מהיר</span>
              <span className="hidden md:inline font-mono text-[10px] text-slate-500">Ctrl+K</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('alerts')}
              className="relative inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-200 bg-[#0c1322] hover:bg-[#131d33] border border-white/[0.08] rounded-xl transition-colors whitespace-nowrap"
              aria-label={`מרכז התראות${totalAlertsBadge > 0 ? ` (${totalAlertsBadge})` : ''}`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">התראות</span>
              {totalAlertsBadge > 0 && (
                <span className="font-mono text-[10px] font-bold bg-rose-500 text-white px-1.5 py-0.5 rounded-md tabular-nums leading-none">
                  {totalAlertsBadge}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setWaSubTab('connect');
                setActiveSection('conversations');
              }}
              aria-label={waState.status === 'connected' ? 'WhatsApp מחובר' : 'חבר WhatsApp'}
              className={`inline-flex items-center gap-2 px-2.5 sm:px-4 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 ${
                waState.status === 'connected'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                  : 'bg-sky-400 text-slate-950 hover:bg-sky-300'
              }`}
            >
              <QrCode className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{waState.status === 'connected' ? 'WhatsApp מחובר' : 'חבר WhatsApp'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto min-w-0">
          <div key={activeSection} className="nl-fade-up min-w-0">
          {activeSection === 'command_center' && (
            <CommandCenterView onNavigate={handleNavigate} />
          )}

          {activeSection === 'bot_control' && (
            <BotControlCenterView
              togglingBot={togglingBot}
              onToggleBot={handleToggleBot}
              onNavigate={handleNavigate}
            />
          )}

          {activeSection === 'handover' && (
            <HandoverGuideView onNavigate={handleNavigate} />
          )}

          {activeSection === 'capabilities' && (
            <CapabilitiesMapView onNavigate={handleNavigate} />
          )}

          {activeSection === 'dashboard' && (
            <DashboardView
              summary={dashboard}
              loading={loadingDashboard}
              error={dashboardError}
              togglingBot={togglingBot}
              waitingHumanCount={waitingHumanCount}
              failedAlertsCount={failedAlertsCount}
              onToggleBot={handleToggleBot}
              onNavigate={handleNavigate}
            />
          )}

          {activeSection === 'alerts' && (
            <AlertsCenterView
              handoffAlerts={handoffAlerts}
              managerAlerts={managerAlerts}
              conversations={conversations}
              logs={logs}
              waState={waState}
              loading={loadingAlerts || loadingLogs}
              onRetryAlert={handleRetryAlert}
              onAckManagerAlert={handleAckManagerAlert}
              onRetryManagerAlert={handleRetryManagerAlert}
              onOpenConversation={(convId) => {
                setSelectedConversationId(convId);
                setWaSubTab('inbox');
                setActiveSection('conversations');
              }}
              onOpenWhatsApp={() => {
                setWaSubTab('connect');
                setActiveSection('conversations');
              }}
              onOpenSettings={() => setActiveSection('settings')}
              onRefresh={() => {
                void loadHandoffAlerts();
                void loadConversations();
                void loadLogs(logCategory, logSearch);
              }}
            />
          )}

          {activeSection === 'insights' && (
            <AiInsightsView
              onOpenConversation={(convId) => {
                setSelectedConversationId(convId);
                setWaSubTab('inbox');
                setActiveSection('conversations');
              }}
              onOpenLeads={() => setActiveSection('leads')}
              onOpenKnowledge={() => setActiveSection('knowledge')}
              onOpenMonitoringLogs={() => {
                setMonitoringSubTab('logs');
                setActiveSection('monitoring');
              }}
            />
          )}

          {activeSection === 'automations' && <AutomationsView />}
          {activeSection === 'lifecycle' && <CustomerLifecycleView />}

          {activeSection === 'conversations' && (
            <div className="space-y-4">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#0c1322] border border-white/[0.08] rounded-xl">
                <button
                  type="button"
                  onClick={() => setWaSubTab('inbox')}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    waSubTab === 'inbox' ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  שיחות מתאמנים ({conversations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setWaSubTab('connect')}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    waSubTab === 'connect' ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  מרכז WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => setWaSubTab('blocked')}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    waSubTab === 'blocked' ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  חסומים / אנושי ({blockedNumbers.length})
                </button>
              </div>

              {waSubTab === 'inbox' && (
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
                  onBlockPhone={handleAddBlockedNumber}
                  onOpenBlockedList={() => setWaSubTab('blocked')}
                />
              )}

              {waSubTab === 'connect' && (
                <WhatsAppConnectView
                  waState={waState}
                  health={health}
                  botActive={settings?.isActive ?? dashboard?.botActive ?? false}
                  togglingBot={togglingBot}
                  receivedMessages={dashboard?.metrics.receivedMessages ?? 0}
                  sentMessages={dashboard?.metrics.sentMessages ?? 0}
                  recentLogs={dashboard?.recentLogs ?? []}
                  busy={waBusy}
                  actionError={waActionError}
                  loadingInitial={loadingDashboard && waState.status === 'unknown'}
                  serverUnreachable={Boolean(dashboardError)}
                  serverErrorMessage={dashboardError}
                  sseConnected={sseConnected}
                  onToggleBot={handleToggleBot}
                  onConnect={handleConnectWhatsApp}
                  onDisconnect={handleDisconnectWhatsApp}
                  onUnpair={handleUnpairWhatsApp}
                  onRefresh={handleRefreshWhatsApp}
                />
              )}

              {waSubTab === 'blocked' && (
                <BlockedNumbersView
                  items={blockedNumbers}
                  loading={loadingBlocked}
                  onAdd={handleAddBlockedNumber}
                  onUpdateNote={handleUpdateBlockedNote}
                  onRemove={handleRemoveBlockedNumber}
                />
              )}
            </div>
          )}

          {activeSection === 'customers' && (
            <CustomersView
              onOpenConversation={(convId) => {
                setSelectedConversationId(convId);
                setWaSubTab('inbox');
                setActiveSection('conversations');
              }}
            />
          )}

          {activeSection === 'leads' && <LeadsView />}

          {activeSection === 'sales_intelligence' && (
            <SalesIntelligenceView onNavigate={setActiveSection} />
          )}

          {activeSection === 'service_intelligence' && (
            <ServiceIntelligenceView onNavigate={setActiveSection} />
          )}
          {activeSection === 'decision_center' && (
            <DecisionCenterView onNavigate={setActiveSection} />
          )}

          {activeSection === 'schedule' && (
            <ScheduleView onOpenArbox={() => setActiveSection('arbox')} />
          )}

          {activeSection === 'arbox' && (
            <ArboxView
              status={arboxStatus}
              sessions={arboxSessions}
              errors={arboxErrors}
              payments={arboxPayments}
              diagnostics={arboxDiagnostics}
              loading={loadingArbox}
              busy={arboxBusy}
              actionMessage={arboxActionMessage}
              onRefresh={loadArbox}
              onSaveConfig={handleSaveArboxConfig}
              onClearKey={handleClearArboxKey}
              onTestConnection={handleTestArboxConnection}
              onManualSync={handleManualArboxSync}
              onRetryPaymentConfirmation={handleRetryArboxPaymentConfirmation}
            />
          )}

          {activeSection === 'trials' && <TrialsView />}

          {activeSection === 'tasks' && <TasksView />}

          {activeSection === 'templates' && (
            <TemplatesView
              conversations={conversations}
              waConnected={waState.status === 'connected'}
            />
          )}

          {activeSection === 'knowledge' && (
            <BotKnowledgeView onOpenSettings={() => setActiveSection('settings')} />
          )}

          {activeSection === 'analytics' && <AnalyticsView />}

          {activeSection === 'monitoring' && (
            <div className="space-y-4">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#0c1322] border border-white/[0.08] rounded-xl">
                <button
                  type="button"
                  onClick={() => setMonitoringSubTab('overview')}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    monitoringSubTab === 'overview' ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  סטטוס אמינות וגיבויים
                </button>
                <button
                  type="button"
                  onClick={() => setMonitoringSubTab('logs')}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    monitoringSubTab === 'logs' ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  היסטוריית פעילות מלאה
                </button>
              </div>

              {monitoringSubTab === 'overview' ? (
                <MonitoringView
                  onOpenLogs={() => setMonitoringSubTab('logs')}
                  onOpenWhatsApp={() => {
                    setWaSubTab('connect');
                    setActiveSection('conversations');
                  }}
                  onOpenConversations={() => {
                    setWaSubTab('inbox');
                    setActiveSection('conversations');
                  }}
                />
              ) : (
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
            </div>
          )}

          {activeSection === 'ai_lab' && (
            <AiLabView
              onOpenConversation={(convId) => {
                setSelectedConversationId(convId);
                setWaSubTab('inbox');
                setActiveSection('conversations');
              }}
              onNavigate={(section) => {
                if (section === 'monitoring') setMonitoringSubTab('overview');
                setActiveSection(section);
              }}
            />
          )}

          {activeSection === 'settings' && (
            <BotSettingsView
              settings={settings}
              geminiConfigured={geminiConfigured}
              loading={loadingSettings}
              waConnected={waState.status === 'connected'}
              handoffAlerts={handoffAlerts}
              loadingAlerts={loadingAlerts}
              onSave={handleSaveSettings}
              onSendTestAlert={handleSendTestAlert}
              onRetryAlert={handleRetryAlert}
              onRefreshAlerts={() => void loadHandoffAlerts()}
            />
          )}
          </div>
        </main>
      </div>
      {searchOpen && (
        <GlobalSearchModal
          onClose={() => setSearchOpen(false)}
          onOpenConversation={(convId) => {
            setSelectedConversationId(convId);
            setWaSubTab('inbox');
            setActiveSection('conversations');
          }}
          onOpenCustomers={() => setActiveSection('customers')}
          onOpenLeads={() => setActiveSection('leads')}
          onOpenArbox={() => setActiveSection('arbox')}
          onNavigate={(section) => {
            if (section === 'monitoring') setMonitoringSubTab('overview');
            setActiveSection(section);
          }}
          onOpenLogs={() => {
            setMonitoringSubTab('logs');
            setActiveSection('monitoring');
          }}
        />
      )}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
