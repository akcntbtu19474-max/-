import type {
  ActivityCategory,
  ActivityLogEntry,
  AnalyticsSummary,
  ArboxBookingRequestRecord,
  ArboxConnectionDiagnostics,
  ArboxErrorLogEntry,
  ArboxSessionRecord,
  ArboxStatusSummary,
  AuthStatus,
  BackupFileInfo,
  BlockedNumberEntry,
  BotKnowledgeSummary,
  BotSettings,
  ChatMessage,
  ConversationSummary,
  Customer360Summary,
  CustomerRecord,
  CustomerStatus,
  DashboardSummary,
  DatabaseHealthDiagnostics,
  HandoffAlertRecord,
  LeadRecord,
  LeadStatus,
  MessageTemplateRecord,
  MonitoringSnapshot,
  ServerEvent,
  StudioClassItem,
  SystemHealthSummary,
  TaskNoteRecord,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  TemplateCategory,
  TemplateSendLogRecord,
  TrialPaymentStatus,
  TrialSessionRecord,
  TrialStatus,
  AdminCommandLogRecord,
  AiInsightsReport,
  ClassActionPreviewResult,
  CustomerLifecycle360Profile,
  LifecycleAnalyticsReport,
  LifecycleCenterSnapshot,
  LifecycleProactiveTemplate,
  OnboardingJourneyStep,
  RenewalCandidateRecord,
  ServiceTicketCategory,
  ServiceTicketRecord,
  ServiceTicketStatus,
  ServiceTicketUrgency,
  ArboxHoldListItem,
  AutomationLogRecord,
  AutomationRuleRecord,
  ConversationSummaryRecord,
  FreezeRequestSummaryItem,
  GlobalSearchResult,
  LeadPipelineStage,
  ManagerAlertQueueRecord,
  ManagerAlertQueueStatus,
  ManagerAlertType,
  StructuredConversationInsight,
  WhatsAppState,
  AiErrorCategory,
  AiFeedbackRecord,
  AiFeedbackVerdict,
  AiLabOverviewReport,
  ConversationReplayReport,
  FeatureFlagRecord,
  HumanCopilotReport,
  KnowledgeProposalHistoryRecord,
  KnowledgeProposalRecord,
  KnowledgeProposalStatus,
  ReleaseReadinessReport,
  ReviewDecisionStatus,
  SavedSimulationRecord,
  SimulationComparisonResult,
  SimulationRunResult,
  SimulatorEngineVariant,
  SimulatorPresetId,
  SmartSearchReport,
  SpecialistAgentDefinition,
} from '../../shared/types.ts';

// Token lives strictly in memory (never localStorage/URLs)
let authToken: string | null = null;
const unauthorizedListeners = new Set<() => void>();

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  authToken = null;
  for (const listener of unauthorizedListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };

  if (authToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const isGet = !init?.method || init.method.toUpperCase() === 'GET';
  const response = await fetch(url, {
    ...init,
    cache: isGet ? 'no-store' : init?.cache,
    headers,
  });

  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && !url.startsWith('/api/auth/')) {
    notifyUnauthorized();
  }

  if (!response.ok) {
    const message =
      typeof data?.error === 'string' && data.error
        ? data.error
        : `שגיאת שרת (${response.status})`;
    throw new Error(message);
  }
  return data as T;
}

export const api = {
  getAuthStatus(): Promise<AuthStatus> {
    return requestJson<AuthStatus>('/api/auth/status');
  },

  setupAdminPasscode(passcode: string): Promise<{ token: string }> {
    return requestJson<{ token: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
  },

  loginAdmin(passcode: string): Promise<{ token: string }> {
    return requestJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
  },

  async logoutAdmin(): Promise<void> {
    if (!authToken) return;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    } catch {
      // Best-effort revocation; local memory token is always cleared by caller
    }
  },

  getDashboard(): Promise<DashboardSummary> {
    return requestJson<DashboardSummary>('/api/dashboard');
  },

  getWhatsAppStatus(): Promise<WhatsAppState> {
    return requestJson<WhatsAppState>('/api/whatsapp/status');
  },

  connectWhatsApp(): Promise<WhatsAppState> {
    return requestJson<WhatsAppState>('/api/whatsapp/connect', {
      method: 'POST',
    });
  },

  getHealth(): Promise<SystemHealthSummary> {
    return requestJson<SystemHealthSummary>('/api/health');
  },

  disconnectWhatsApp(): Promise<WhatsAppState> {
    return requestJson<WhatsAppState>('/api/whatsapp/disconnect', {
      method: 'POST',
    });
  },

  unpairWhatsApp(): Promise<WhatsAppState> {
    return requestJson<WhatsAppState>('/api/whatsapp/unpair', {
      method: 'POST',
    });
  },

  listConversations(search?: string): Promise<{ conversations: ConversationSummary[] }> {
    const query = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    return requestJson<{ conversations: ConversationSummary[] }>(`/api/conversations${query}`);
  },

  getConversationMessages(
    conversationId: string
  ): Promise<{ conversation: ConversationSummary; messages: ChatMessage[] }> {
    return requestJson<{ conversation: ConversationSummary; messages: ChatMessage[] }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`
    );
  },

  setConversationTakeover(
    conversationId: string,
    manualTakeover: boolean
  ): Promise<{ conversation: ConversationSummary }> {
    return requestJson<{ conversation: ConversationSummary }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/takeover`,
      {
        method: 'PATCH',
        body: JSON.stringify({ manualTakeover }),
      }
    );
  },

  sendManualMessage(
    conversationId: string,
    text: string
  ): Promise<{ message: ChatMessage }> {
    return requestJson<{ message: ChatMessage }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    );
  },

  listBlockedNumbers(search?: string): Promise<{ items: BlockedNumberEntry[] }> {
    const query = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    return requestJson<{ items: BlockedNumberEntry[] }>(`/api/blocked-numbers${query}`);
  },

  addBlockedNumber(
    phone: string,
    note: string
  ): Promise<{ item: BlockedNumberEntry }> {
    return requestJson<{ item: BlockedNumberEntry }>('/api/blocked-numbers', {
      method: 'POST',
      body: JSON.stringify({ phone, note }),
    });
  },

  updateBlockedNumberNote(
    id: number,
    note: string
  ): Promise<{ item: BlockedNumberEntry }> {
    return requestJson<{ item: BlockedNumberEntry }>(`/api/blocked-numbers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ note }),
    });
  },

  removeBlockedNumber(id: number): Promise<{ removed: BlockedNumberEntry }> {
    return requestJson<{ removed: BlockedNumberEntry }>(`/api/blocked-numbers/${id}`, {
      method: 'DELETE',
    });
  },

  getSettings(): Promise<{ settings: BotSettings; geminiConfigured: boolean }> {
    return requestJson<{ settings: BotSettings; geminiConfigured: boolean }>('/api/settings');
  },

  updateSettings(
    payload: Omit<BotSettings, 'updatedAt'>
  ): Promise<{ settings: BotSettings; geminiConfigured: boolean }> {
    return requestJson<{ settings: BotSettings; geminiConfigured: boolean }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  toggleBotActive(isActive: boolean): Promise<{ settings: BotSettings }> {
    return requestJson<{ settings: BotSettings }>('/api/settings/toggle', {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    });
  },

  listHandoffAlerts(limit = 50): Promise<{ alerts: HandoffAlertRecord[] }> {
    return requestJson<{ alerts: HandoffAlertRecord[] }>(`/api/handoff-alerts?limit=${limit}`);
  },

  sendTestHandoffAlert(
    phone?: string
  ): Promise<{ ok: true; alert: HandoffAlertRecord }> {
    return requestJson<{ ok: true; alert: HandoffAlertRecord }>('/api/handoff-alerts/test', {
      method: 'POST',
      body: JSON.stringify(phone ? { phone } : {}),
    });
  },

  retryHandoffAlert(
    id: number
  ): Promise<{ ok: true; alert: HandoffAlertRecord }> {
    return requestJson<{ ok: true; alert: HandoffAlertRecord }>(`/api/handoff-alerts/${id}/retry`, {
      method: 'POST',
    });
  },

  listManagerAlerts(params?: {
    status?: ManagerAlertQueueStatus | 'all';
    alertType?: ManagerAlertType | 'all';
    limit?: number;
  }): Promise<{
    alerts: ManagerAlertQueueRecord[];
    counts: {
      pending: number;
      sent: number;
      failed: number;
      expired: number;
      unacknowledged: number;
    };
  }> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.alertType) qs.set('alertType', params.alertType);
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/api/alerts/queue${query}`);
  },

  acknowledgeManagerAlert(id: number): Promise<{
    alert: ManagerAlertQueueRecord;
    counts: {
      pending: number;
      sent: number;
      failed: number;
      expired: number;
      unacknowledged: number;
    };
  }> {
    return requestJson(`/api/alerts/queue/${id}/ack`, { method: 'POST' });
  },

  retryManagerAlert(id: number): Promise<{
    alert: ManagerAlertQueueRecord;
    alerts: ManagerAlertQueueRecord[];
    counts: {
      pending: number;
      sent: number;
      failed: number;
      expired: number;
      unacknowledged: number;
    };
  }> {
    return requestJson(`/api/alerts/queue/${id}/retry`, { method: 'POST' });
  },

  listAdminCommandLogs(limit = 50): Promise<{ logs: AdminCommandLogRecord[] }> {
    return requestJson(`/api/alerts/command-logs?limit=${limit}`);
  },

  listConversationSummaries(limit = 40): Promise<{ summaries: ConversationSummaryRecord[] }> {
    return requestJson(`/api/alerts/summaries?limit=${limit}`);
  },

  listLogs(params?: {
    category?: ActivityCategory | 'all';
    search?: string;
    limit?: number;
  }): Promise<{ logs: ActivityLogEntry[] }> {
    const qs = new URLSearchParams();
    if (params?.category) qs.set('category', params.category);
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ logs: ActivityLogEntry[] }>(`/api/logs${query}`);
  },

  getArboxStatus(): Promise<{ status: ArboxStatusSummary }> {
    return requestJson<{ status: ArboxStatusSummary }>('/api/arbox/status');
  },

  updateArboxConfig(payload: {
    apiKey?: string;
    locationId?: string | null;
    syncIntervalMinutes?: number;
    freshnessTtlMinutes?: number;
    botLiveScheduleEnabled?: boolean;
    bookingApiEnabled?: boolean;
  }): Promise<{ status: ArboxStatusSummary }> {
    return requestJson<{ status: ArboxStatusSummary }>('/api/arbox/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  clearArboxApiKey(): Promise<{ status: ArboxStatusSummary }> {
    return requestJson<{ status: ArboxStatusSummary }>('/api/arbox/config/key', {
      method: 'DELETE',
    });
  },

  testArboxConnection(): Promise<{
    ok: boolean;
    message: string;
    locationsCount?: number;
    diagnostics?: ArboxConnectionDiagnostics;
    status: ArboxStatusSummary;
  }> {
    return requestJson('/api/arbox/test', { method: 'POST' });
  },

  syncArboxSchedule(params?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<{
    ok: boolean;
    syncedCount: number;
    error?: string;
    status: ArboxStatusSummary;
  }> {
    return requestJson('/api/arbox/sync', {
      method: 'POST',
      body: JSON.stringify(params ?? {}),
    });
  },

  listArboxSessions(params?: {
    fromDate?: string;
    toDate?: string;
    search?: string;
  }): Promise<{ sessions: ArboxSessionRecord[]; status: ArboxStatusSummary }> {
    const qs = new URLSearchParams();
    if (params?.fromDate) qs.set('fromDate', params.fromDate);
    if (params?.toDate) qs.set('toDate', params.toDate);
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ sessions: ArboxSessionRecord[]; status: ArboxStatusSummary }>(
      `/api/arbox/sessions${query}`
    );
  },

  listArboxErrors(): Promise<{ errors: ArboxErrorLogEntry[] }> {
    return requestJson<{ errors: ArboxErrorLogEntry[] }>('/api/arbox/errors');
  },

  listArboxBookings(): Promise<{ bookings: ArboxBookingRequestRecord[] }> {
    return requestJson<{ bookings: ArboxBookingRequestRecord[] }>('/api/arbox/bookings');
  },

  getArboxPayments(): Promise<{ payments: import('../../shared/types.ts').ArboxPaymentSummary }> {
    return requestJson<{ payments: import('../../shared/types.ts').ArboxPaymentSummary }>(
      '/api/arbox/payments'
    );
  },

  getArboxHoldReasons(): Promise<{
    ok: true;
    count: number;
    reasons: Array<{ id: string; name: string }>;
  }> {
    return requestJson('/api/arbox/hold-reasons');
  },

  getArboxHolds(membershipUserId: string): Promise<{
    ok: boolean;
    membershipUserId: string;
    count: number;
    holds: ArboxHoldListItem[];
    error?: string;
  }> {
    const qs = `?membership_user_id=${encodeURIComponent(membershipUserId.trim())}`;
    return requestJson(`/api/arbox/holds${qs}`);
  },

  listFreezeRequests(params?: {
    actionType?: 'freeze' | 'unfreeze' | 'all';
    status?: string;
    limit?: number;
  }): Promise<{ requests: FreezeRequestSummaryItem[] }> {
    const qs = new URLSearchParams();
    if (params?.actionType && params.actionType !== 'all') {
      qs.set('actionType', params.actionType);
    }
    if (params?.status && params.status !== 'all') {
      qs.set('status', params.status);
    }
    if (params?.limit) {
      qs.set('limit', String(params.limit));
    }
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/api/freeze/requests${query}`);
  },

  retryArboxPaymentConfirmation(paymentId: number): Promise<{
    ok: boolean;
    duplicate: boolean;
    waSent: boolean;
    needsReview: boolean;
    error: string | null;
    summary: import('../../shared/types.ts').ArboxPaymentSummary;
  }> {
    return requestJson(`/api/arbox/payments/${paymentId}/retry-confirmation`, {
      method: 'POST',
    });
  },

  // --- Customers (CRM) ---
  listCustomers(params?: { search?: string; status?: CustomerStatus | 'all' }): Promise<{ customers: CustomerRecord[] }> {
    const qs = new URLSearchParams();
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    if (params?.status) qs.set('status', params.status);
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/api/customers${query}`);
  },

  createCustomer(payload: {
    fullName: string;
    phone: string;
    email?: string | null;
    status?: CustomerStatus;
    notes?: string;
    tags?: string[];
  }): Promise<{ customer: CustomerRecord }> {
    return requestJson('/api/customers', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateCustomer(
    id: number,
    payload: Partial<{
      fullName: string;
      phone: string;
      email: string | null;
      status: CustomerStatus;
      notes: string;
      tags: string[];
    }>
  ): Promise<{ customer: CustomerRecord }> {
    return requestJson(`/api/customers/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  deleteCustomer(id: number): Promise<{ ok: true }> {
    return requestJson(`/api/customers/${id}`, { method: 'DELETE' });
  },

  importCustomersFromConversations(): Promise<{ imported: number; skipped: number }> {
    return requestJson('/api/customers/import-from-conversations', { method: 'POST' });
  },

  getCustomerTimeline(customerId: number): Promise<Customer360Summary> {
    return requestJson<Customer360Summary>(`/api/customers/${customerId}/timeline`);
  },

  // --- Leads ---
  listLeads(params?: { search?: string; status?: LeadStatus | 'all' }): Promise<{ leads: LeadRecord[] }> {
    const qs = new URLSearchParams();
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    if (params?.status) qs.set('status', params.status);
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/api/leads${query}`);
  },

  createLead(payload: {
    fullName: string;
    phone: string;
    source?: string;
    status?: LeadStatus;
    pipelineStage?: LeadPipelineStage;
    interestNote?: string;
    assignedTo?: string;
    followUpAt?: string | null;
  }): Promise<{ lead: LeadRecord }> {
    return requestJson('/api/leads', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateLead(
    id: number,
    payload: Partial<{
      fullName: string;
      phone: string;
      source: string;
      status: LeadStatus;
      pipelineStage: LeadPipelineStage;
      interestNote: string;
      assignedTo: string;
      followUpAt: string | null;
    }>
  ): Promise<{ lead: LeadRecord }> {
    return requestJson(`/api/leads/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  convertLead(id: number): Promise<{ lead: LeadRecord; customer: CustomerRecord }> {
    return requestJson(`/api/leads/${id}/convert`, { method: 'POST' });
  },

  deleteLead(id: number): Promise<{ ok: true }> {
    return requestJson(`/api/leads/${id}`, { method: 'DELETE' });
  },

  // --- Trial Sessions ---
  listTrials(params?: { search?: string; status?: TrialStatus | 'all' }): Promise<{ trials: TrialSessionRecord[] }> {
    const qs = new URLSearchParams();
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    if (params?.status) qs.set('status', params.status);
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/api/trials${query}`);
  },

  createTrial(payload: {
    fullName: string;
    phone: string;
    className: string;
    sessionDate: string;
    sessionTime: string;
    priceNis?: number;
    status?: TrialStatus;
    paymentStatus?: TrialPaymentStatus;
    notes?: string;
  }): Promise<{ trial: TrialSessionRecord }> {
    return requestJson('/api/trials', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateTrial(
    id: number,
    payload: Partial<{
      fullName: string;
      phone: string;
      className: string;
      sessionDate: string;
      sessionTime: string;
      priceNis: number;
      status: TrialStatus;
      paymentStatus: TrialPaymentStatus;
      notes: string;
    }>
  ): Promise<{ trial: TrialSessionRecord }> {
    return requestJson(`/api/trials/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  deleteTrial(id: number): Promise<{ ok: true }> {
    return requestJson(`/api/trials/${id}`, { method: 'DELETE' });
  },

  // --- Schedule ---
  getSchedule(): Promise<{
    studioName: string;
    staticWeeklySchedule: Record<string, StudioClassItem[]>;
    arboxStatus: ArboxStatusSummary;
    arboxSessions: ArboxSessionRecord[];
  }> {
    return requestJson('/api/schedule');
  },

  // --- Tasks ---
  listTasks(params?: {
    status?: TaskStatus | 'all';
    assignee?: string;
    dueDate?: string;
    search?: string;
  }): Promise<{
    tasks: TaskRecord[];
    summary: {
      total: number;
      open: number;
      inProgress: number;
      completed: number;
      overdue: number;
      dueSoon: number;
    };
  }> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.assignee?.trim()) qs.set('assignee', params.assignee.trim());
    if (params?.dueDate?.trim()) qs.set('dueDate', params.dueDate.trim());
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/api/tasks${query}`);
  },

  createTask(payload: {
    title: string;
    description?: string;
    assignee?: string;
    dueDate?: string | null;
    priority?: TaskPriority;
    status?: TaskStatus;
  }): Promise<{ task: TaskRecord }> {
    return requestJson('/api/tasks', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateTask(
    id: number,
    payload: Partial<{
      title: string;
      description: string;
      assignee: string;
      dueDate: string | null;
      priority: TaskPriority;
      status: TaskStatus;
    }>
  ): Promise<{ task: TaskRecord }> {
    return requestJson(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  addTaskNote(taskId: number, author: string, content: string): Promise<{ note: TaskNoteRecord }> {
    return requestJson(`/api/tasks/${taskId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ author, content }),
    });
  },

  deleteTask(id: number): Promise<{ ok: true }> {
    return requestJson(`/api/tasks/${id}`, { method: 'DELETE' });
  },

  // --- Message Templates ---
  listTemplates(category?: TemplateCategory | 'all'): Promise<{ templates: MessageTemplateRecord[] }> {
    const query = category && category !== 'all' ? `?category=${encodeURIComponent(category)}` : '';
    return requestJson(`/api/templates${query}`);
  },

  listTemplateHistory(limit = 100): Promise<{ history: TemplateSendLogRecord[] }> {
    return requestJson(`/api/templates/history?limit=${limit}`);
  },

  createTemplate(payload: {
    name: string;
    category: TemplateCategory;
    content: string;
  }): Promise<{ template: MessageTemplateRecord }> {
    return requestJson('/api/templates', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateTemplate(
    id: number,
    payload: Partial<{ name: string; category: TemplateCategory; content: string }>
  ): Promise<{ template: MessageTemplateRecord }> {
    return requestJson(`/api/templates/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
  },

  duplicateTemplate(id: number): Promise<{ template: MessageTemplateRecord }> {
    return requestJson(`/api/templates/${id}/duplicate`, { method: 'POST' });
  },

  sendTemplate(
    id: number,
    payload: {
      conversationId: string;
      variables: Record<string, string>;
      requestKey: string;
    }
  ): Promise<{ log: TemplateSendLogRecord; duplicate: boolean }> {
    return requestJson(`/api/templates/${id}/send`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteTemplate(id: number): Promise<{ ok: true }> {
    return requestJson(`/api/templates/${id}`, { method: 'DELETE' });
  },

  // --- Knowledge, Analytics, Monitoring & Backups ---
  getKnowledge(): Promise<BotKnowledgeSummary> {
    return requestJson('/api/knowledge');
  },

  getAnalytics(params?: { fromDate?: string; toDate?: string }): Promise<AnalyticsSummary> {
    const qs = new URLSearchParams();
    if (params?.fromDate) qs.set('fromDate', params.fromDate);
    if (params?.toDate) qs.set('toDate', params.toDate);
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/api/analytics${query}`);
  },

  getMonitoring(): Promise<MonitoringSnapshot> {
    return requestJson('/api/monitoring');
  },

  listBackups(): Promise<{ backups: BackupFileInfo[] }> {
    return requestJson('/api/backups');
  },

  createBackup(label = 'manual'): Promise<{ backup: BackupFileInfo; backups: BackupFileInfo[] }> {
    return requestJson('/api/backups', {
      method: 'POST',
      body: JSON.stringify({ label }),
    });
  },

  restoreBackup(
    fileName: string
  ): Promise<{ ok: true; restoredFrom: string; safetyBackup: BackupFileInfo; backups: BackupFileInfo[] }> {
    return requestJson(`/api/backups/${encodeURIComponent(fileName)}/restore`, {
      method: 'POST',
    });
  },

  deleteBackup(fileName: string): Promise<{ ok: true; backups: BackupFileInfo[] }> {
    return requestJson(`/api/backups/${encodeURIComponent(fileName)}`, {
      method: 'DELETE',
    });
  },

  async downloadBackup(fileName: string): Promise<void> {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/backups/${encodeURIComponent(fileName)}/download`, {
      headers,
    });
    if (res.status === 401) {
      notifyUnauthorized();
      throw new Error('נדרשת הזדהות מחדש להורדת גיבוי.');
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(typeof data?.error === 'string' ? data.error : 'שגיאה בהורדת קובץ הגיבוי.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // --- AI Insights, Automations, Conversation Summaries, Global Search & Export ---
  getInsights(days = 30): Promise<AiInsightsReport> {
    return requestJson<AiInsightsReport>(`/api/insights?days=${encodeURIComponent(String(days))}`);
  },

  listAutomations(): Promise<{ rules: AutomationRuleRecord[] }> {
    return requestJson<{ rules: AutomationRuleRecord[] }>('/api/automations');
  },

  listAutomationLogs(limit = 60): Promise<{ logs: AutomationLogRecord[] }> {
    return requestJson<{ logs: AutomationLogRecord[] }>(
      `/api/automations/logs?limit=${encodeURIComponent(String(limit))}`
    );
  },

  updateAutomation(
    ruleKey: string,
    patch: Partial<{ enabled: boolean; thresholdValue: number; cooldownHours: number }>
  ): Promise<{ rule: AutomationRuleRecord }> {
    return requestJson<{ rule: AutomationRuleRecord }>(
      `/api/automations/${encodeURIComponent(ruleKey)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  runAutomation(
    ruleKey: string,
    dryRun = false
  ): Promise<{
    ok: boolean;
    rule: AutomationRuleRecord;
    matchedCount: number;
    summary: string;
    duplicate: boolean;
    alertEnqueued: boolean;
    log: AutomationLogRecord | null;
  }> {
    return requestJson(`/api/automations/${encodeURIComponent(ruleKey)}/run`, {
      method: 'POST',
      body: JSON.stringify({ dryRun }),
    });
  },

  getConversationSummary(
    conversationId: string
  ): Promise<{ exists: boolean; insight: StructuredConversationInsight | null }> {
    return requestJson(`/api/conversations/${encodeURIComponent(conversationId)}/summary`);
  },

  generateConversationSummary(
    conversationId: string
  ): Promise<{ exists: boolean; insight: StructuredConversationInsight | null; message?: string }> {
    return requestJson(`/api/conversations/${encodeURIComponent(conversationId)}/summary`, {
      method: 'POST',
    });
  },

  globalSearch(query: string): Promise<GlobalSearchResult> {
    return requestJson<GlobalSearchResult>(`/api/search?q=${encodeURIComponent(query.trim())}`);
  },

  getDbHealth(): Promise<DatabaseHealthDiagnostics> {
    return requestJson<DatabaseHealthDiagnostics>('/api/monitoring/db-health');
  },

  previewAutomation(
    ruleKey: string
  ): Promise<import('../../shared/types.ts').AutomationPreviewResult> {
    return requestJson(`/api/automations/${encodeURIComponent(ruleKey)}/preview`);
  },

  getIntelligenceLeads(): Promise<{
    leads: import('../../shared/types.ts').LeadIntelligenceCard[];
  }> {
    return requestJson('/api/intelligence/leads');
  },

  getFollowUpSuggestions(): Promise<{
    suggestions: import('../../shared/types.ts').FollowUpSuggestion[];
    withinAllowedHours: boolean;
  }> {
    return requestJson('/api/intelligence/follow-ups');
  },

  getQualityReport(limit = 20): Promise<import('../../shared/types.ts').QualitySummaryReport> {
    return requestJson(`/api/intelligence/quality?limit=${encodeURIComponent(String(limit))}`);
  },

  getConversationQualityScore(
    conversationId: string
  ): Promise<import('../../shared/types.ts').ConversationQualityBreakdown> {
    return requestJson(`/api/intelligence/conversations/${encodeURIComponent(conversationId)}/score`);
  },

  async exportData(
    type:
      | 'leads'
      | 'customers'
      | 'freeze_requests'
      | 'logs'
      | 'activity'
      | 'tasks'
      | 'conversations'
      | 'conversions'
      | 'automations',
    format: 'csv' | 'json' = 'csv',
    range?: { fromDate?: string; toDate?: string }
  ): Promise<void> {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const qs = new URLSearchParams({ format });
    if (range?.fromDate) qs.set('fromDate', range.fromDate);
    if (range?.toDate) qs.set('toDate', range.toDate);
    const res = await fetch(
      `/api/export/${encodeURIComponent(type)}?${qs.toString()}`,
      { headers, cache: 'no-store' }
    );
    if (res.status === 401) {
      notifyUnauthorized();
      throw new Error('נדרשת הזדהות מחדש לייצוא נתונים.');
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(typeof data?.error === 'string' ? data.error : 'שגיאה בייצוא הנתונים.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const ext = format === 'json' ? 'json' : 'csv';
    a.download = `no-limits-${type}-${new Date().toISOString().slice(0, 10)}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // --- Customer Lifecycle Intelligence ---
  getLifecycleSnapshot(): Promise<LifecycleCenterSnapshot> {
    return requestJson<LifecycleCenterSnapshot>('/api/lifecycle');
  },

  getLifecycleProfile(phone: string): Promise<{
    profile: CustomerLifecycle360Profile;
    onboardingDrafts: OnboardingJourneyStep[];
  }> {
    return requestJson(`/api/lifecycle/profiles/${encodeURIComponent(phone)}`);
  },

  correctLifecycleProfile(
    phone: string,
    payload: { verifiedName?: string; communicationPrefs?: string[] }
  ): Promise<{ ok: boolean; normalizedPhone: string }> {
    return requestJson(`/api/lifecycle/profiles/${encodeURIComponent(phone)}/correct`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteLifecycleProfileCache(phone: string): Promise<{ deleted: boolean; normalizedPhone: string }> {
    return requestJson(`/api/lifecycle/profiles/${encodeURIComponent(phone)}/cache`, {
      method: 'DELETE',
    });
  },

  listServiceTickets(params?: {
    status?: ServiceTicketStatus | 'all' | 'open';
    phone?: string;
    limit?: number;
  }): Promise<{ tickets: ServiceTicketRecord[] }> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.phone?.trim()) qs.set('phone', params.phone.trim());
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/api/lifecycle/tickets${query}`);
  },

  createServiceTicket(payload: {
    customerPhone: string;
    customerName?: string | null;
    category: ServiceTicketCategory;
    subject: string;
    description?: string;
    urgency?: ServiceTicketUrgency;
    assignee?: string;
    notifyManagers?: boolean;
  }): Promise<{ ticket: ServiceTicketRecord; duplicate: boolean }> {
    return requestJson('/api/lifecycle/tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateServiceTicket(
    id: number,
    payload: Partial<{
      status: ServiceTicketStatus;
      urgency: ServiceTicketUrgency;
      assignee: string;
      note: string;
    }>
  ): Promise<{ ticket: ServiceTicketRecord }> {
    return requestJson(`/api/lifecycle/tickets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getLifecycleRenewals(): Promise<{ renewals: RenewalCandidateRecord[] }> {
    return requestJson('/api/lifecycle/renewals');
  },

  getLifecycleAnalytics(): Promise<LifecycleAnalyticsReport> {
    return requestJson('/api/lifecycle/analytics');
  },

  updateLifecycleTemplate(
    key: string,
    payload: Partial<{
      enabled: boolean;
      previewOnly: boolean;
      cooldownDays: number;
      defaultDraft: string;
    }>
  ): Promise<{ template: LifecycleProactiveTemplate }> {
    return requestJson(`/api/lifecycle/templates/${encodeURIComponent(key)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  addStudioHoliday(dateYmd: string, label: string): Promise<{ dateYmd: string; label: string }> {
    return requestJson('/api/lifecycle/holidays', {
      method: 'POST',
      body: JSON.stringify({ dateYmd, label }),
    });
  },

  removeStudioHoliday(dateYmd: string): Promise<{ deleted: boolean; dateYmd: string }> {
    return requestJson(`/api/lifecycle/holidays/${encodeURIComponent(dateYmd)}`, {
      method: 'DELETE',
    });
  },

  previewClassAction(payload: {
    action: 'register' | 'cancel' | 'waitlist';
    verifiedPhone: string;
    sessionTitleOrId?: string;
  }): Promise<ClassActionPreviewResult> {
    return requestJson('/api/lifecycle/class-preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  checkLifecycleSendTime(): Promise<{ allowed: boolean; reason: string | null }> {
    return requestJson('/api/lifecycle/send-time-check');
  },

  // --- AI Lab, Autonomous Intelligence & Control Center ---
  getAiLabOverview(): Promise<AiLabOverviewReport> {
    return requestJson('/api/lab/overview');
  },

  getReleaseReadiness(): Promise<ReleaseReadinessReport> {
    return requestJson('/api/lab/release-readiness');
  },

  getAiLabAgents(): Promise<{
    agents: SpecialistAgentDefinition[];
    presets: Array<{
      id: SimulatorPresetId;
      label: string;
      customerSegment: 'unknown' | 'new' | 'existing';
      messages: string[];
      description: string;
    }>;
  }> {
    return requestJson('/api/lab/agents');
  },

  runSimulation(payload: {
    presetId: SimulatorPresetId;
    customerSegment?: 'unknown' | 'new' | 'existing';
    engineVariant?: SimulatorEngineVariant;
    messages: string[];
  }): Promise<SimulationRunResult> {
    return requestJson('/api/lab/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  compareSimulations(payload: {
    presetId: SimulatorPresetId;
    customerSegment?: 'unknown' | 'new' | 'existing';
    messages: string[];
    variantA?: SimulatorEngineVariant;
    variantB?: SimulatorEngineVariant;
  }): Promise<SimulationComparisonResult> {
    return requestJson('/api/lab/simulate/compare', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listSavedSimulations(): Promise<{ simulations: SavedSimulationRecord[] }> {
    return requestJson('/api/lab/simulations');
  },

  saveSimulation(payload: {
    title: string;
    scenarioGroup?: string;
    presetId: SimulatorPresetId;
    engineVariant?: SimulatorEngineVariant;
    messages: string[];
  }): Promise<{ simulation: SavedSimulationRecord }> {
    return requestJson('/api/lab/simulations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  duplicateSimulation(id: number): Promise<{ simulation: SavedSimulationRecord }> {
    return requestJson(`/api/lab/simulations/${id}/duplicate`, { method: 'POST' });
  },

  deleteSimulation(id: number): Promise<{ ok: true }> {
    return requestJson(`/api/lab/simulations/${id}`, { method: 'DELETE' });
  },

  listAiFeedback(status: ReviewDecisionStatus | 'all' = 'all'): Promise<{ feedback: AiFeedbackRecord[] }> {
    return requestJson(`/api/lab/feedback?status=${encodeURIComponent(status)}`);
  },

  createAiFeedback(payload: {
    conversationId?: string | null;
    customerMessage: string;
    botReply: string;
    correctedReply?: string | null;
    verdict: AiFeedbackVerdict;
    errorCategory?: AiErrorCategory | null;
    explanation?: string;
  }): Promise<{ feedback: AiFeedbackRecord }> {
    return requestJson('/api/lab/feedback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  reviewAiFeedback(
    id: number,
    decision: ReviewDecisionStatus,
    reviewedBy?: string
  ): Promise<{ feedback: AiFeedbackRecord }> {
    return requestJson(`/api/lab/feedback/${id}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ decision, reviewedBy }),
    });
  },

  listKnowledgeProposals(
    status: KnowledgeProposalStatus | 'all' = 'all'
  ): Promise<{ proposals: KnowledgeProposalRecord[] }> {
    return requestJson(`/api/lab/knowledge-proposals?status=${encodeURIComponent(status)}`);
  },

  createKnowledgeProposal(payload: {
    topicKey: string;
    category?: string;
    questionPattern: string;
    proposedAnswer: string;
    source?: string;
    status?: 'draft' | 'pending_approval';
    createdBy?: string;
    changeNote?: string;
  }): Promise<{ proposal: KnowledgeProposalRecord }> {
    return requestJson('/api/lab/knowledge-proposals', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  decideKnowledgeProposal(
    id: number,
    payload: {
      decision: 'approved' | 'rejected' | 'pending_approval' | 'archived';
      proposedAnswer?: string;
      actor?: string;
      changeNote?: string;
    }
  ): Promise<{ proposal: KnowledgeProposalRecord }> {
    return requestJson(`/api/lab/knowledge-proposals/${id}/decision`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getKnowledgeProposalHistory(
    id: number
  ): Promise<{ history: KnowledgeProposalHistoryRecord[] }> {
    return requestJson(`/api/lab/knowledge-proposals/${id}/history`);
  },

  rollbackKnowledgeProposal(
    id: number,
    targetVersion: number,
    actor?: string
  ): Promise<{ proposal: KnowledgeProposalRecord }> {
    return requestJson(`/api/lab/knowledge-proposals/${id}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ targetVersion, actor }),
    });
  },

  listFeatureFlags(): Promise<{ flags: FeatureFlagRecord[] }> {
    return requestJson('/api/lab/feature-flags');
  },

  updateFeatureFlag(
    flagKey: string,
    payload: { enabled: boolean; updatedBy?: string; changeNote?: string }
  ): Promise<{ flag: FeatureFlagRecord }> {
    return requestJson(`/api/lab/feature-flags/${encodeURIComponent(flagKey)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getConversationCopilot(conversationId: string): Promise<HumanCopilotReport> {
    return requestJson(`/api/lab/conversations/${encodeURIComponent(conversationId)}/copilot`);
  },

  approveConversationTask(
    conversationId: string,
    payload: {
      title: string;
      description?: string;
      priority?: TaskPriority;
      dueDate?: string | null;
      assignee?: string;
    }
  ): Promise<{ created: boolean; duplicate: boolean; taskId: number | null; title: string }> {
    return requestJson(`/api/lab/conversations/${encodeURIComponent(conversationId)}/tasks/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getConversationReplay(conversationId: string): Promise<ConversationReplayReport> {
    return requestJson(`/api/lab/conversations/${encodeURIComponent(conversationId)}/replay`);
  },

  runSmartSearch(query: string): Promise<SmartSearchReport> {
    return requestJson(`/api/lab/smart-search?q=${encodeURIComponent(query)}`);
  },

  // --- Mega Upgrade: Commands Catalog, Bot Control, Masked Alerts Summary & Command Center ---
  getLabCommands(): Promise<{
    total: number;
    readOnlyCount: number;
    requiresConfirmCount: number;
    categories: string[];
    commands: Array<{
      id: string;
      name: string;
      aliases: string[];
      category: string;
      description: string;
      syntax: string;
      example: string;
      readOnly: boolean;
      requiresConfirm: boolean;
      hasParams: boolean;
      supportsBareHebrew: boolean;
      errorHint?: string;
    }>;
  }> {
    return requestJson('/api/lab/commands');
  },

  getBotControlSnapshot(): Promise<{
    botActive: boolean;
    uptimeSeconds: number;
    healthScore: number;
    healthLabel: string;
    whatBotIsDoing: string;
    modules: {
      whatsapp: { status: string; healthy: boolean; lastEventAt: string | null; lastError: string | null };
      gemini: {
        configured: boolean;
        model: string;
        inCooldown: boolean;
        persistentFailureActive: boolean;
        avgLatencyMs: number | null;
        lastLatencyMs: number | null;
        totalRequests: number;
        totalFailures: number;
        totalTimeouts: number;
        totalFallbacks: number;
        lastError: string | null;
      };
      fastReply: { active: boolean; label: string };
      memory: { active: boolean; rssMb: number; heapMb: number };
      knowledge: { active: boolean; pendingProposals: number };
      database: { healthy: boolean; sizeKb: number };
    };
    counts: {
      totalConversations: number;
      manualTakeover: number;
      waitingConversations: number;
      processedInbound: number;
      failedMessages: number;
      fallbacks: number;
      activeFaults: number;
      pendingAlerts: number;
      failedAlerts: number;
      unacknowledgedAlerts: number;
      pendingKnowledgeProposals: number;
      pendingFeedback: number;
    };
    activeFaults: Array<{ alertKey: string; severity: string; occurrences: number; lastDetail: string | null }>;
    recentErrors: Array<{ id: number; title: string; level: string; createdAt: string }>;
    generatedAt: string;
  }> {
    return requestJson('/api/lab/bot-control');
  },

  getLabAlertsSummary(): Promise<{
    counts: { pending: number; sent: number; failed: number; expired: number; unacknowledged: number };
    recipientCount: number;
    perRecipient: Array<{
      label: string;
      total: number;
      sent: number;
      pending: number;
      failed: number;
      expired: number;
      unacknowledged: number;
      lastSentAt: string | null;
    }>;
    generatedAt: string;
  }> {
    return requestJson('/api/lab/alerts-summary');
  },

  getCommandCenterSnapshot(days: 1 | 7 | 30 | 90 = 7): Promise<{
    days: number;
    sinceIso: string;
    botActive: boolean;
    whatsappStatus: string;
    aiStatus: 'not_configured' | 'cooldown' | 'fault' | 'healthy';
    avgLatencyMs: number | null;
    uptimeSeconds: number;
    healthScore: number;
    healthLabel: string;
    metrics: {
      inboundMessages: number;
      outboundBotMessages: number;
      outboundManualMessages: number;
      failedMessages: number;
      fallbacks: number;
      newContacts: number;
      activeConversations: number;
      waitingConversations: number;
      manualTakeoverConversations: number;
      errors: number;
      openTasks: number;
      overdueTasks: number;
      pendingAlerts: number;
      failedAlerts: number;
      unacknowledgedAlerts: number;
    };
    topTopics: Array<{ topic: string; count: number }>;
    proactiveIssues: Array<{
      id: string;
      severity: string;
      title: string;
      recommendation: string;
    }>;
    dailyTrend: Array<{ date: string; inbound: number; outbound: number }>;
    generatedAt: string;
  }> {
    return requestJson(`/api/lab/command-center?days=${days}`);
  },

  getReadabilityQuality(limit = 30): Promise<{
    source: string;
    dataFreshness: 'measured_from_db' | 'no_data';
    sampleSize: number;
    passRate: number | null;
    averages: {
      relevance_score: number | null;
      readability_score: number | null;
      information_density_score: number | null;
      response_density_score: number | null;
      redundancy_score: number | null;
      response_length_score: number | null;
      topic_consistency_score: number | null;
      overall_score: number | null;
    };
    lengthModeDistribution: Record<'SHORT' | 'NORMAL' | 'DETAILED' | 'COMPLETE', number>;
    issuesBreakdown: Array<{ issue: string; count: number }>;
    samples: Array<{
      messageId: string;
      conversationId: string;
      createdAt: string;
      userPreview: string;
      replyPreview: string;
      lengthMode: 'SHORT' | 'NORMAL' | 'DETAILED' | 'COMPLETE';
      overallScore: number;
      readabilityScore: number;
      relevanceScore: number;
      densityScore: number;
      passed: boolean;
      issues: string[];
      charCount: number;
      wallRiskAt360: boolean;
    }>;
    checkedAt: string;
  }> {
    return requestJson(`/api/lab/readability-quality?limit=${limit}`);
  },

  previewReadability(payload: { userMessage: string; draftReply: string }): Promise<{
    previewOnly: boolean;
    lengthMode: 'SHORT' | 'NORMAL' | 'DETAILED' | 'COMPLETE';
    changed: boolean;
    transformations: string[];
    before: {
      overall_score: number;
      relevance_score: number;
      readability_score: number;
      information_density_score: number;
      response_length_score: number;
      redundancy_score: number;
      topic_consistency_score: number;
      issues: string[];
    };
    after: {
      overall_score: number;
      relevance_score: number;
      readability_score: number;
      information_density_score: number;
      response_length_score: number;
      redundancy_score: number;
      topic_consistency_score: number;
      issues: string[];
    };
    formattedReply: string;
    multiPartDecision: { shouldSplit: boolean; parts: string[]; reason: string };
    wrapMatrix: Array<{
      widthPx: number;
      charsPerLine: number;
      wrappedLines: number;
      maxVisualLinesInParagraph: number;
      hasDenseWall: boolean;
      averageLineFill: number;
    }>;
    checkedAt: string;
  }> {
    return requestJson('/api/lab/readability-preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getHandoverReadiness(): Promise<{
    generatedAt: string;
    integrations: Array<{
      id: 'arbox' | 'whatsapp' | 'gemini' | 'grow' | 'morning';
      name: string;
      role: string;
      keyConfigured: boolean;
      connectionVerified: boolean;
      dataFetchedSuccessfully: boolean;
      businessActionVerified: boolean;
      statusSummary: string;
      lastVerifiedAt: string | null;
      blocker: string | null;
    }>;
    checklist: Array<{
      id: string;
      label: string;
      status: 'ready' | 'attention' | 'pending';
      detail: string;
      linkedView?: string;
    }>;
    businessGoals: {
      existingMembersTarget: number;
      existingMembersCurrent: number;
      newPayingMonthlyTarget: number;
      newPayingMonthlyCurrent: number;
      note: string;
    };
    metrics: {
      activeConversations: number;
      waitingConversations: number;
      openTasks: number;
      overdueTasks: number;
      failedAlerts: number;
      pendingAlerts: number;
      configuredManagerRecipients: number;
      leadsTotal: number;
      customersTotal: number;
    };
    capabilitiesSummary: {
      total: number;
      implementedTotal: number;
      counts: {
        implemented_verified: number;
        implemented_unverified: number;
        in_progress: number;
        planned: number;
      };
      implementedPercent: number;
    };
  }> {
    return requestJson('/api/lab/handover-readiness');
  },

  async getSalesIntelligence(
    daysOrParams:
      | (7 | 30 | 90 | 365)
      | {
          days?: 7 | 30 | 90 | 365;
          from?: string;
          to?: string;
          source?: string;
          goal?: string;
          planType?: string;
          dealStatus?: string;
          dataOrigin?: 'production' | 'test' | 'simulated';
        } = 30
  ): Promise<{
    days: 7 | 30 | 90 | 365;
    sinceIso: string;
    untilIso?: string;
    generatedAt: string;
    dataOrigin?: 'production' | 'test' | 'simulated';
    filters?: {
      source: string;
      goal: string;
      planType: string;
      dealStatus: string;
      from: string | null;
      to: string | null;
    };
    dataHonestyNote: string;
    funnel: {
      newLeads: number;
      activeInquiries: number;
      trialSessionsRequested: number;
      trialLinksSent: number;
      verifiedPayments: number | null;
      verifiedPaymentsStatus: 'pending_sync' | 'not_connected';
      verifiedConversions: number;
      humanHandoffs: number;
      awaitingCustomerReplyCount: number;
      needsAttentionCount: number;
    };
    statesScanned: number;
    leadPipelineCounts: Record<string, number>;
    salesStageCounts: Record<string, number>;
    topObjections: Array<{ key: string; count: number }>;
    dailyTrend: Array<{ date: string; leads: number; inquiries: number }>;
    suggestions: Array<{
      id: string;
      title: string;
      detail: string;
      kind: 'objection' | 'funnel' | 'integration';
    }>;
    biInsights?: {
      biMigrated: boolean;
      conversionRatePct: number | null;
      avgTimeToConversionHours: number | null;
      dealsWithoutReasonCount: number;
      dealsWithoutSourceCount: number;
      incompleteInfoConversationsCount: number;
      commonGoals: Array<{ key: string; labelHe: string; count: number }>;
      arrivalSources: Array<{ key: string; labelHe: string; count: number }>;
      decisionDrivers: Array<{ key: string; labelHe: string; count: number }>;
      chosenPlans: Array<{ plan: string; count: number }>;
      lostLeadReasons: Array<{ reason: string; count: number }>;
      weeklyTrend: Array<{ week: string; leads: number; inquiries: number }>;
    };
  }> {
    const qs = new URLSearchParams();
    if (typeof daysOrParams === 'number') {
      qs.set('days', String(daysOrParams));
    } else {
      qs.set('days', String(daysOrParams.days ?? 30));
      if (daysOrParams.from) qs.set('from', daysOrParams.from);
      if (daysOrParams.to) qs.set('to', daysOrParams.to);
      if (daysOrParams.source && daysOrParams.source !== 'all') qs.set('source', daysOrParams.source);
      if (daysOrParams.goal && daysOrParams.goal !== 'all') qs.set('goal', daysOrParams.goal);
      if (daysOrParams.planType && daysOrParams.planType !== 'all') qs.set('planType', daysOrParams.planType);
      if (daysOrParams.dealStatus && daysOrParams.dealStatus !== 'all') qs.set('dealStatus', daysOrParams.dealStatus);
      if (daysOrParams.dataOrigin) qs.set('dataOrigin', daysOrParams.dataOrigin);
    }
    return requestJson(`/api/lab/sales-intelligence?${qs.toString()}`);
  },

  async getDailyIntelligence(params?: {
    date?: string;
    dataOrigin?: 'production' | 'test' | 'simulated';
  }): Promise<{
    dateIso: string;
    dataOrigin: 'production' | 'test' | 'simulated';
    verifiedDealsToday: number;
    newLeadsToday: number;
    waitingReplyCount: number;
    openServiceProcessesCount: number;
    dealsPendingVerificationCount: number;
    commonJoiningReasons: Array<{ key: string; labelHe: string; count: number }>;
    customerGoals: Array<{ key: string; labelHe: string; count: number }>;
    recurringObjections: Array<{ key: string; count: number }>;
    managerCallbackRequests: number;
    openFaultsCount: number;
    interruptedConversationsCount: number;
    narrativeSummaryHe: string;
    honestyNoteHe: string;
  }> {
    const qs = new URLSearchParams();
    if (params?.date) qs.set('date', params.date);
    if (params?.dataOrigin) qs.set('dataOrigin', params.dataOrigin);
    return requestJson(`/api/lab/daily-intelligence?${qs.toString()}`);
  },

  async getConversationJourney(conversationId: string): Promise<{
    conversationId: string;
    customerRefHash: string;
    motivation: {
      primaryGoal: { category: string; status: string; confidence: number; evidence: string };
      goals: Array<{ category: string; status: string; confidence: number; evidence: string }>;
      contradictions: string[];
      disclaimerHe: string;
    };
    attribution: {
      firstTouch: { category: string; channelLabel: string | null; status: string; evidence: string };
      mainMotivation: { category: string; status: string };
      decisionDrivers: Array<{ category: string; status: string; evidence: string }>;
      finalConversionTrigger: { category: string; status: string; evidence: string };
      reasonKnown: boolean;
      sourceKnown: boolean;
    };
    journey: {
      timeline: Array<{
        stage: string;
        labelHe: string;
        timestamp: string;
        sourceMessageId: string | null;
        evidence: string;
        isBacktrack: boolean;
      }>;
      completedStages: string[];
      currentStage: string | null;
      hasBacktracking: boolean;
      joinedWithoutTrial: boolean;
      isInterrupted: boolean;
      returnedAfterGap: boolean;
      changedMind: boolean;
      stoppedReplying: boolean;
    };
    lostAssessment: {
      isLost: boolean;
      reason: string;
      confidence: number;
      hoursSinceLastMessage: number;
      requiresManagerIntervention: boolean;
      hasFollowUpConsent: boolean;
      explanationHe: string;
    };
    summary: {
      formattedSummaryHe: string;
      stillMissing: string[];
      whatCustomerWanted: string;
    };
  }> {
    return requestJson(`/api/lab/conversations/${encodeURIComponent(conversationId)}/journey`);
  },

  async getProductionReadiness(): Promise<{
    checkedAt: string;
    integrityCheckOk: boolean;
    integrityDetail: string;
    messagesTableExists: boolean;
    messagesIdTypeIsText: boolean;
    foreignKeysEnabled: boolean;
    journalMode: string;
    persistenceMigrated: boolean;
    biMigrated: boolean;
    existingIndexesCount: number;
    requiredCoreTablesPresent: string[];
    missingCoreTables: string[];
    manualApprovalRequiredItems: string[];
    overallStatus: 'ready_with_pending_migrations' | 'ready' | 'needs_attention';
    disclaimerHe: string;
  }> {
    return requestJson('/api/lab/production-readiness');
  },

  async getServiceIntelligence(params?: {
    days?: 7 | 30 | 90 | 365;
    category?: string;
    status?: string;
  }): Promise<{
    days: 7 | 30 | 90 | 365;
    categoryFilter: string;
    statusFilter: string;
    sinceIso: string;
    generatedAt: string;
    dbWarning: string | null;
    dataHonestyNote: string;
    summary: {
      openTickets: number;
      urgentTickets: number;
      escalatedToManager: number;
      waitingHandling: number;
      waitingCustomer: number;
      verifiedResolved: number;
      unclosedEscalations: number;
      repeatCustomerCount: number;
      avgWaitHours: number | null;
      freezePending: number;
      privacyOpen: number;
    };
    categoryCounts: Record<string, number>;
    statusCounts: Record<string, number>;
    urgencyCounts: Record<string, number>;
    topRecurringIssues: Array<{ key: string; count: number }>;
    commonHandoffReasons: Array<{ key: string; count: number }>;
    ticketSummaries: Array<{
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
    }>;
    suggestions: Array<{
      id: string;
      kind: 'recurring' | 'sla' | 'integration' | 'privacy';
      title: string;
      detail: string;
    }>;
  }> {
    const qs = new URLSearchParams();
    qs.set('days', String(params?.days ?? 30));
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    return requestJson(`/api/lab/service-intelligence?${qs.toString()}`);
  },

  async getDecisionCenter(params?: {
    days?: 7 | 30 | 90 | 365;
    status?: string;
    processType?: string;
    riskLevel?: string;
  }): Promise<{
    days: 7 | 30 | 90 | 365;
    sinceIso: string;
    generatedAt: string;
    dbWarning: string | null;
    readOnlyGuardNote: string;
    filters: { status: string; processType: string; riskLevel: string };
    persistenceMigrated: boolean;
    automationKillSwitchActive?: boolean;
    persistence: {
      counts: {
        openProcesses: number;
        recoveredProcesses: number;
        ambiguousProcesses: number;
        awaitingApproval: number;
        failedProcesses: number;
        verifiedCompleted: number;
      };
      metrics: {
        recoveredProcessesCount: number;
        interruptedProcessesCount: number;
        ambiguousProcessesCount: number;
        duplicateProcessAttempts: number;
        recoveryFailuresCount: number;
        staleProcessCount: number;
        successfulRecoveryRate: number | null;
        averageRecoveryTimeMs: number | null;
      };
      processes: Array<{
        processId: string;
        customerRef: string;
        processType: string;
        currentStep: string;
        status: string;
        riskLevel: string;
        attempts: number;
        waitHours: number;
        recoveredFromCrash: boolean;
        failureReason: string | null;
        recoveryNote: string | null;
        updatedAt: string;
      }>;
      recentAudits: Array<{
        auditId: string;
        decisionId: string;
        processId: string | null;
        actionType: string;
        permissionResult: string;
        riskLevel: string;
        verifiedOutcome: string;
        approvalStatus: string;
        decisionReason: string;
        createdAt: string;
      }>;
    } | null;
    summary: {
      pendingApprovalsCount: number;
      stuckProcessesCount: number;
      failedActionsCount: number;
      disconnectedIntegrationsCount: number;
      unclosedHandoffsCount: number;
      blockedDuplicates: number;
      blockedUnauthorized: number;
      unusualRequests: number;
    };
    permissionSummary: {
      autoAllowed: number;
      systemVerified: number;
      approvalRequired: number;
    };
    integrations: Array<{
      id: 'whatsapp' | 'gemini' | 'arbox' | 'grow' | 'morning' | 'sqlite_db';
      name: string;
      roleHe: string;
      configuredInEnv: boolean;
      connected: boolean;
      authenticated?: boolean;
      verified: boolean;
      tested?: boolean;
      testedInRealAction: boolean;
      errorCategory?: string | null;
      availabilityLabelHe?: string;
      capabilities: string[];
      permissions: string[];
      lastCheckedAt: string | null;
      lastUpdatedAt: string | null;
      reliabilityScore: number;
      recentFaults: string[];
      usageLimitNote: string;
      circuitState: 'closed' | 'open' | 'half_open';
    }>;
    pendingApprovals: Array<{
      id: string;
      kind: 'freeze_request' | 'service_ticket';
      customerRef: string;
      reasonHe: string;
      riskLevel: 'high' | 'critical';
      status: string;
      createdAt: string;
    }>;
    stuckProcesses: Array<{
      id: string;
      customerRef: string;
      category: string;
      waitHours: number;
      status: string;
      nextActor: string;
    }>;
    failedActions: Array<{
      id: string;
      source: string;
      detail: string;
      createdAt: string;
    }>;
    handoffDecisions: Array<{
      id: string;
      kind: string;
      status: string;
      hasVerifiedResolution: boolean;
      reasonHe: string;
      createdAt: string;
    }>;
    recommendations: Array<{
      id: string;
      priority: 'high' | 'medium' | 'info';
      titleHe: string;
      detailHe: string;
    }>;
  }> {
    const qs = new URLSearchParams();
    qs.set('days', String(params?.days ?? 30));
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.processType && params.processType !== 'all') qs.set('processType', params.processType);
    if (params?.riskLevel && params.riskLevel !== 'all') qs.set('riskLevel', params.riskLevel);
    return requestJson(`/api/lab/decision-center?${qs.toString()}`);
  },
};

export function subscribeToServerEvents(
  onEvent: (event: ServerEvent) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  const controller = new AbortController();
  let stopped = false;

  async function connectStream() {
    let backoffMs = 1000;

    while (!stopped && !controller.signal.aborted) {
      const token = authToken;
      if (!token) {
        onStatusChange?.(false);
        return;
      }

      try {
        const res = await fetch('/api/events', {
          cache: 'no-store',
          headers: {
            Accept: 'text/event-stream',
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        });

        if (res.status === 401) {
          onStatusChange?.(false);
          notifyUnauthorized();
          return;
        }

        if (!res.ok || !res.body) {
          throw new Error(`SSE status ${res.status}`);
        }

        backoffMs = 1000;
        onStatusChange?.(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        while (!stopped && !controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIndex = buffer.indexOf('\n\n');
          while (sepIndex !== -1) {
            const rawChunk = buffer.slice(0, sepIndex);
            buffer = buffer.slice(sepIndex + 2);
            sepIndex = buffer.indexOf('\n\n');

            const dataLines = rawChunk
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trim());

            if (dataLines.length > 0) {
              try {
                const parsed = JSON.parse(dataLines.join('\n')) as ServerEvent;
                onEvent(parsed);
              } catch {
                // Ignore malformed SSE payload
              }
            }
          }
        }
        onStatusChange?.(false);
      } catch {
        onStatusChange?.(false);
        if (stopped || controller.signal.aborted) {
          return;
        }
      }

      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      backoffMs = Math.min(backoffMs * 2, 10000);
    }
  }

  void connectStream();

  return () => {
    stopped = true;
    onStatusChange?.(false);
    controller.abort();
  };
}
