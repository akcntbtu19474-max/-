import type {
  ActivityCategory,
  ActivityLogEntry,
  BotSettings,
  ChatMessage,
  ConversationSummary,
  DashboardSummary,
  ServerEvent,
  WhatsAppState,
} from '../../shared/types.ts';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const data = await response.json().catch(() => ({}));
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

  disconnectWhatsApp(): Promise<WhatsAppState> {
    return requestJson<WhatsAppState>('/api/whatsapp/disconnect', {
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
};

export function subscribeToServerEvents(
  onEvent: (event: ServerEvent) => void
): () => void {
  const source = new EventSource('/api/events');
  source.onmessage = (msgEvent) => {
    try {
      const parsed = JSON.parse(msgEvent.data) as ServerEvent;
      onEvent(parsed);
    } catch {
      // Ignore malformed SSE payload
    }
  };
  return () => {
    source.close();
  };
}
