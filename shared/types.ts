export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'connected'
  | 'error';

export type MessageDirection = 'inbound' | 'outbound';

export type MessageSenderType = 'trainee' | 'bot' | 'trainer';

export type ActivityCategory = 'message' | 'error' | 'bot_action' | 'whatsapp';

export type ActivityLevel = 'info' | 'warning' | 'error';

export interface BotSettings {
  isActive: boolean;
  botName: string;
  personality: string;
  systemInstructions: string;
  businessInfo: string;
  pricingInfo: string;
  workingHours: string;
  updatedAt: string;
}

export interface WhatsAppState {
  status: WhatsAppConnectionStatus;
  qrCodeDataUrl: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface ConversationSummary {
  id: string;
  phone: string;
  contactName: string;
  manualTakeover: boolean;
  lastMessageAt: string | null;
  lastMessageText: string | null;
  lastMessageDirection: MessageDirection | null;
  messageCount: number;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  waMessageId: string | null;
  conversationId: string;
  direction: MessageDirection;
  senderType: MessageSenderType;
  content: string;
  createdAt: string;
}

export interface ActivityLogEntry {
  id: number;
  category: ActivityCategory;
  level: ActivityLevel;
  title: string;
  details: string | null;
  conversationId: string | null;
  createdAt: string;
}

export interface DashboardSummary {
  botActive: boolean;
  botName: string;
  whatsapp: WhatsAppState;
  geminiConfigured: boolean;
  metrics: {
    receivedMessages: number;
    sentMessages: number;
    activeConversations: number;
    manualTakeoverCount: number;
    errorCount: number;
  };
  recentLogs: ActivityLogEntry[];
  recentConversations: ConversationSummary[];
}

export type ServerEvent =
  | { type: 'whatsapp_state'; payload: WhatsAppState }
  | { type: 'settings_updated'; payload: BotSettings }
  | { type: 'conversation_updated'; payload: ConversationSummary }
  | { type: 'message_created'; payload: ChatMessage }
  | { type: 'activity_logged'; payload: ActivityLogEntry };
