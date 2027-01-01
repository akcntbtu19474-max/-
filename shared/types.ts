export type WhatsAppConnectionStatus =
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'qr_required'
  | 'error'
  | 'manual_disconnect'
  | 'unknown';

export type ConversationQuestionType =
  | 'pricing_menu'
  | 'pricing_offer'
  | 'clarify_pricing'
  | 'trial_offer'
  | 'trial_payment_link_offer'
  | 'schedule_day'
  | 'class_confirm'
  | 'explicit_handoff'
  | 'objection_followup'
  | 'clarify_intent'
  | 'existing_service'
  | 'sales_discovery'
  | 'girls_fitness_followup'
  | 'personal_training_handoff'
  | 'small_talk'
  | 'general';

export type CustomerSegment = 'unknown' | 'new' | 'existing';

export type CustomerLifecycleStage =
  | 'new_lead'
  | 'returning_lead'
  | 'existing_customer'
  | 'returning_customer'
  | 'in_registration';

export type SalesStage =
  | 'initial_interest'
  | 'seeking_info'
  | 'checking_pricing'
  | 'comparing_plans'
  | 'hesitating'
  | 'ready_to_start'
  | 'booking_trial'
  | 'joining_request'
  | 'existing_member';

export type ObjectionType =
  | 'too_expensive'
  | 'need_to_think'
  | 'parents_approval'
  | 'call_back_later'
  | 'checking_others'
  | 'consistency_doubt'
  | 'no_time'
  | 'beginner_new'
  | 'fear_of_failure'
  | 'just_looking'
  | 'fear_of_commitment'
  | 'talk_to_someone';

export type MessageDirection = 'inbound' | 'outbound';

export type MessageSenderType = 'trainee' | 'bot' | 'trainer';

export type MessageProcessingStatus =
  | 'received'
  | 'processing'
  | 'processed'
  | 'send_pending'
  | 'sent'
  | 'failed'
  | 'skipped_manual'
  | 'skipped_blocked'
  | 'skipped_inactive'
  | 'skipped_unsupported';

export type HealthDimensionStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';

export interface HealthDimension {
  key:
    | 'whatsapp_connection'
    | 'websocket_health'
    | 'incoming_messages'
    | 'outgoing_messages'
    | 'bot_processing'
    | 'gemini_health'
    | 'database_health';
  label: string;
  status: HealthDimensionStatus;
  detail: string;
}

export type ActivityCategory = 'message' | 'error' | 'bot_action' | 'whatsapp';

export type ActivityLevel = 'info' | 'warning' | 'error';

export interface StudioClassItem {
  time: string;
  name: string;
}

export interface ConversationStateRecord {
  conversationId: string;
  normalizedPhone: string;
  greeted: boolean;
  currentTopic: string;
  activeDay: string | null;
  offeredItems: StudioClassItem[];
  lastBotQuestion: string | null;
  lastQuestionType?: ConversationQuestionType | null;
  pendingHandoffItem: string | null;
  awaitingHandoffConfirm: boolean;
  lastBotReplyAt: string | null;
  updatedAt: string;
  // Additive smart conversation memory fields (persisted safely in context_json)
  customerName?: string | null;
  customerSegment?: CustomerSegment;
  salesStage?: SalesStage;
  interestedClassTypes?: string[];
  shownPlans?: string[];
  shownFullPricing?: boolean;
  trialOffered?: boolean;
  humanRequestedBefore?: boolean;
  objectionsRaised?: ObjectionType[];
  lastObjection?: ObjectionType | null;
  lastIntent?: string | null;
  turnCount?: number;
  clarificationCount?: number;
  lastUserMessageAt?: string | null;
  activePlan?: string | null;
  trialLinkSent?: boolean;
  trialLinkSentAt?: string | null;
  lastScheduleImageSentAt?: string | null;
  lastScheduleImageMessageId?: string | null;
  lastScheduleImageCount?: number;
  lastBotReplies?: string[];
  answeredTopics?: string[];
  customerGoal?: string | null;
  customerLifecycleStage?: CustomerLifecycleStage;
  openQuestions?: string[];
  optOutRequested?: boolean;
  optOutAt?: string | null;
  memoryFacts?: CustomerMemoryFact[];
  activeServiceContext?: 'regular_studio' | 'girls_fitness' | 'personal_training' | null;
  // Additive situation-understanding & listening memory fields (zero DB migrations)
  previousTopic?: string | null;
  previousServiceContext?: 'regular_studio' | 'girls_fitness' | 'personal_training' | null;
  lastCustomerQuestion?: string | null;
  lastBotAnswer?: string | null;
  unresolvedQuestion?: string | null;
  customerPreferences?: string[];
  experienceLevel?: 'beginner' | 'returning' | 'experienced' | null;
  pendingHumanAction?: string | null;
  lastConfirmedAction?: string | null;
  clarificationNeeded?: boolean;
  topicConfidence?: number;
  intentConfidence?: number;
  situationSummary?: string | null;
  failedReplyFingerprints?: string[];
  // Durable Pending Action & idempotency guard (persisted safely in context_json)
  pendingAction?: PendingAction | null;
  lastCompletedActionId?: string | null;
  recentActionKeys?: string[];
}

export type PendingActionType =
  | 'send_trial_payment_link'
  | 'send_girls_fitness_registration_info'
  | 'send_plan_details'
  | 'send_pricing_menu'
  | 'send_discounted_plans'
  | 'handoff_maya_pt'
  | 'handoff_girls_fitness'
  | 'handoff_human'
  | 'check_availability'
  | 'send_more_info';

export type PendingActionStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface PendingAction {
  actionId: string;
  type: PendingActionType;
  serviceContext: 'regular_studio' | 'girls_fitness' | 'personal_training' | 'trial' | 'unknown';
  status: PendingActionStatus;
  label?: string;
  planId?: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  completedAt?: string | null;
  resultSummary?: string | null;
  idempotencyKey?: string | null;
}

export type HandoffCategory =
  | 'human_request'
  | 'personal_training_inquiry'
  | 'explicit_maya_request'
  | 'girls_fitness_registration'
  | 'manager_action_needed'
  | 'payment_issue'
  | 'out_of_scope_help';

export type HumanSituationType =
  | 'initial_interest'
  | 'general_info_request'
  | 'pricing_request'
  | 'plan_comparison'
  | 'commitment_hesitation'
  | 'starting_fear'
  | 'fitness_insecurity'
  | 'gradual_start'
  | 'trial_interest'
  | 'ready_to_join'
  | 'registration_request'
  | 'already_registered'
  | 'existing_member_service'
  | 'dissatisfied_customer'
  | 'frustrated_customer'
  | 'correcting_bot'
  | 'human_request'
  | 'business_action_request'
  | 'providing_new_info'
  | 'closing_or_thanks';

export type EmotionalTone =
  | 'excited'
  | 'curious'
  | 'hesitant'
  | 'insecure'
  | 'frustrated'
  | 'angry'
  | 'confused'
  | 'dissatisfied'
  | 'disinterested'
  | 'humorous'
  | 'closing'
  | 'neutral';

export type ShouldReplyMode =
  | 'full_reply'
  | 'brief_ack'
  | 'clarify_once'
  | 'handoff'
  | 'minimal_emoji_ack'
  | 'pause_silent';

export interface SituationUnderstanding {
  situationType: HumanSituationType;
  emotionalTone: EmotionalTone;
  activeService: 'regular_studio' | 'girls_fitness' | 'personal_training' | 'ten_pass' | 'trial' | 'existing_service' | 'unknown';
  activeTopic: string;
  currentCustomerGoal: string | null;
  lastCustomerQuestion: string | null;
  lastBotAnswer: string | null;
  unresolvedQuestion: string | null;
  knownCustomerFacts: string[];
  customerObjections: ObjectionType[];
  customerPreferences: string[];
  conversationStage: SalesStage | 'existing_member' | 'closing' | 'service';
  pendingHumanAction: string | null;
  lastConfirmedAction: string | null;
  informationAlreadyProvided: string[];
  clarificationNeeded: boolean;
  topicConfidence: number;
  intentConfidence: number;
  isContinuation: boolean;
  isTopicSwitch: boolean;
  isReturnToPreviousTopic: boolean;
  isCorrection: boolean;
  isMultiTopic: boolean;
  isEmojiOnly: boolean;
  isClosing: boolean;
  shouldReplyMode: ShouldReplyMode;
  customerPriority: string | null;
  situationSummary: string;
}

export interface CustomerMemoryFact {
  key: string;
  value: string;
  source: 'customer_verified' | 'ai_inferred';
  updatedAt: string;
}

export interface BlockedNumberEntry {
  id: number;
  normalizedPhone: string;
  rawPhone: string;
  note: string;
  addedBy: string;
  createdAt: string;
}

export interface AuthStatus {
  authenticated: boolean;
  setupRequired: boolean;
  envConfigured: boolean;
}

export interface BotSettings {
  isActive: boolean;
  botName: string;
  personality: string;
  systemInstructions: string;
  businessInfo: string;
  pricingInfo: string;
  workingHours: string;
  handoffAlertPhone: string;
  handoffAlertPhones?: string[];
  updatedAt: string;
}

export type HandoffAlertStatus = 'pending' | 'sent' | 'failed';

export type HandoffAlertKind = 'handoff' | 'test';

export interface HandoffAlertRecord {
  id: number;
  requestKey: string;
  kind: HandoffAlertKind;
  conversationId: string | null;
  customerPhone: string | null;
  customerName: string | null;
  customerMessage: string;
  targetPhone: string;
  messageText: string;
  status: HandoffAlertStatus;
  waMessageId: string | null;
  errorMessage: string | null;
  attempts: number;
  maxAttempts?: number;
  nextRetryAt?: string | null;
  requestedAt: string;
  lastAttemptAt: string | null;
  sentAt: string | null;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WhatsAppState {
  status: WhatsAppConnectionStatus;
  qrCodeDataUrl: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  updatedAt: string;
  isSocketOpen: boolean;
  isReconnectScheduled: boolean;
  manualDisconnect: boolean;
  hasSavedSession: boolean;
  reconnectAttempts: number;
  disconnectsLast24h: number;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastReconnectedAt: string | null;
  lastDisconnectReason: string | null;
  lastDisconnectCode: number | null;
  lastEventAt: string | null;
  lastInboundMessageAt: string | null;
  pendingQueueCount: number;
  uptimeSeconds: number;
  connectedSinceAt?: string | null;
  connectedDurationSeconds?: number | null;
  serverStartedAt?: string | null;
  serverInstanceId?: string;
  serverCheckedAt?: string;
}

export interface SystemHealthSummary {
  serverActive: boolean;
  serverUptimeSeconds: number;
  checkedAt: string;
  botActive: boolean;
  whatsapp: WhatsAppState;
  geminiConfigured: boolean;
  geminiStatus: 'available' | 'cooldown' | 'persistent_failure' | 'missing_key';
  pendingQueueCount: number;
  lastInboundMessageAt: string | null;
  errorCount: number;
  lastErrorAt: string | null;
  lastErrorMessage: string | null;
  hostingNote: string;
}

export interface ConversationSummary {
  id: string;
  phone: string;
  contactName: string;
  manualTakeover: boolean;
  isBlocked: boolean;
  waitingForHuman?: boolean;
  handoffAlertStatus?: HandoffAlertStatus | null;
  handoffAlertError?: string | null;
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
  processingStatus?: MessageProcessingStatus | null;
  processingError?: string | null;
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
  health?: SystemHealthSummary;
  metrics: {
    receivedMessages: number;
    sentMessages: number;
    activeConversations: number;
    manualTakeoverCount: number;
    blockedNumbersCount: number;
    errorCount: number;
  };
  extendedStats?: DashboardExtendedStats;
  recentLogs: ActivityLogEntry[];
  recentConversations: ConversationSummary[];
}

export type ArboxConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'pending_setup'
  | 'auth_error'
  | 'rate_limited'
  | 'server_error';

export type ArboxKeySource = 'env' | 'db' | 'none';

export interface ArboxConfigPublic {
  baseUrl: string;
  locationId: string | null;
  syncIntervalMinutes: number;
  freshnessTtlMinutes: number;
  botLiveScheduleEnabled: boolean;
  bookingApiEnabled: boolean;
  hasApiKey: boolean;
  apiKeySource: ArboxKeySource;
  apiKeyMasked: string | null;
  hasEnvApiKey?: boolean;
  hasDbApiKey?: boolean;
  envOverridesDbKey?: boolean;
  authHeaderName?: 'apiKey';
  encryptionEnabled: boolean;
  updatedAt: string;
}

export type ArboxSyncState = 'synced' | 'stale' | 'error' | 'not_synced';

export interface ArboxSessionRecord {
  arboxScheduleId: string;
  name: string;
  date: string; // YYYY-MM-DD (Asia/Jerusalem)
  startTime: string; // HH:mm
  endTime: string | null;
  classType: string | null;
  coachName: string | null;
  maxCapacity: number | null;
  registeredCount: number | null;
  availableSpots: number | null;
  waitlistCount: number | null;
  sessionStatus: string | null;
  syncStatus: ArboxSyncState;
  syncedAt: string;
  locationId: string | null;
}

export interface ArboxErrorLogEntry {
  id: number;
  operation: string;
  statusCode: number | null;
  message: string;
  createdAt: string;
}

export type ArboxBookingStatus =
  | 'awaiting_confirmation'
  | 'confirmed'
  | 'cancelled'
  | 'failed'
  | 'unsupported';

export interface ArboxBookingRequestRecord {
  id: number;
  conversationId: string;
  customerPhone: string;
  arboxScheduleId: string;
  sessionName: string;
  sessionDate: string;
  sessionTime: string;
  status: ArboxBookingStatus;
  arboxBookingId: string | null;
  errorMessage: string | null;
  requestedAt: string;
  confirmedAt: string | null;
  updatedAt: string;
}

export interface ArboxEndpointCheckResult {
  status: 'ok' | 'auth_error' | 'error' | 'skipped';
  httpCode: number | null;
  apiStatusCode?: number | null;
  endpoint: string;
  resultsCount?: number | null;
  message: string;
}

export interface ArboxLocationValidationResult {
  status: 'ok' | 'mismatch' | 'not_configured' | 'skipped';
  configuredLocationId: string | null;
  availableLocationIds: string[];
  message: string;
}

export interface ArboxConnectionDiagnostics {
  checkedAt: string;
  baseUrl: string;
  apiKeySource: ArboxKeySource;
  hasEnvApiKey: boolean;
  hasDbApiKey: boolean;
  envOverridesDbKey: boolean;
  authHeaderName: 'apiKey';
  authStandbyActive: boolean;
  locations: ArboxEndpointCheckResult;
  usersSearch: ArboxEndpointCheckResult;
  schedule: ArboxEndpointCheckResult;
  locationValidation: ArboxLocationValidationResult;
  diagnosisHebrew: string;
}

export interface ArboxStatusSummary {
  connectionStatus: ArboxConnectionStatus;
  serviceActive: boolean;
  syncInProgress: boolean;
  authStandbyActive?: boolean;
  rateLimited?: boolean;
  rateLimitUntil?: string | null;
  rateLimitRemainingSeconds?: number;
  rateLimitConsecutiveCount?: number;
  config: ArboxConfigPublic;
  lastSyncAt: string | null;
  lastAttemptAt: string | null;
  lastErrorMessage: string | null;
  lastErrorCode: number | null;
  syncedSessionsCount: number;
  errorCount: number;
  isDataFresh: boolean;
  dataAgeSeconds: number | null;
  webhookNote: string;
}

export type ArboxPaymentStatus = 'pending' | 'succeeded' | 'failed' | 'refunded';

export type ArboxBookingSyncStatus = 'none' | 'pending' | 'completed';

export type ArboxPaymentProductType = 'trial' | 'membership' | 'ten_pass' | 'unknown';

export type ArboxPaymentWaStatus =
  | 'not_applicable'
  | 'pending'
  | 'sent'
  | 'failed'
  | 'needs_review';

export interface ArboxPaymentRecord {
  id: number;
  externalEventId: string;
  transactionId: string | null;
  source: 'webhook' | 'polling';
  paymentStatus: ArboxPaymentStatus;
  bookingStatus: ArboxBookingSyncStatus;
  productType: ArboxPaymentProductType;
  productName: string | null;
  amountNis: number | null;
  currency: string;
  customerPhoneRaw: string | null;
  customerPhoneE164: string | null;
  customerName: string | null;
  conversationId: string | null;
  paidAt: string | null;
  confirmedAt: string | null;
  waConfirmationStatus: ArboxPaymentWaStatus;
  waMessageId: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArboxPaymentSummary {
  webhookConfigured: boolean;
  pollingConfigured: boolean;
  setupStatus: 'configured' | 'pending_setup';
  setupNote: string;
  counts: {
    total: number;
    succeeded: number;
    pending: number;
    failed: number;
    confirmedWaSent: number;
    needsReview: number;
    waErrors: number;
  };
  recentPayments: ArboxPaymentRecord[];
  lastPaymentAt: string | null;
}

export type CustomerStatus = 'active' | 'inactive' | 'trial' | 'vip' | 'paused';

export interface CustomerRecord {
  id: number;
  fullName: string;
  phone: string;
  email: string | null;
  status: CustomerStatus;
  notes: string;
  tags: string[];
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type LeadStatus =
  | 'new'
  | 'contacted'
  | 'trial_offered'
  | 'trial_booked'
  | 'converted'
  | 'lost';

export interface LeadRecord {
  id: number;
  fullName: string;
  phone: string;
  source: string;
  status: LeadStatus;
  pipelineStage?: LeadPipelineStage;
  stale?: boolean;
  hoursSinceUpdate?: number;
  interestNote: string;
  assignedTo: string;
  followUpAt: string | null;
  conversationId: string | null;
  convertedCustomerId: number | null;
  createdAt: string;
  updatedAt: string;
}

export type TrialStatus =
  | 'requested'
  | 'scheduled'
  | 'completed'
  | 'no_show'
  | 'cancelled';

export type TrialPaymentStatus = 'unpaid' | 'paid' | 'waived' | 'refunded';

export interface TrialSessionRecord {
  id: number;
  leadId: number | null;
  customerId: number | null;
  fullName: string;
  phone: string;
  className: string;
  sessionDate: string;
  sessionTime: string;
  priceNis: number;
  status: TrialStatus;
  paymentStatus: TrialPaymentStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export type TaskStatus = 'open' | 'in_progress' | 'completed';

export interface TaskNoteRecord {
  id: number;
  taskId: number;
  author: string;
  content: string;
  createdAt: string;
}

export interface TaskRecord {
  id: number;
  title: string;
  description: string;
  assignee: string;
  dueDate: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  relatedConversationId: string | null;
  isOverdue: boolean;
  isDueSoon: boolean;
  notes: TaskNoteRecord[];
  createdAt: string;
  updatedAt: string;
}

export type TemplateCategory =
  | 'initial_inquiry'
  | 'trial_workout'
  | 'pricing'
  | 'schedule'
  | 'location'
  | 'class_reminder'
  | 'lead_followup'
  | 'post_trial_thanks'
  | 'welcome_member'
  | 'class_change';

export interface MessageTemplateRecord {
  id: number;
  name: string;
  category: TemplateCategory;
  content: string;
  variables: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TemplateSendLogRecord {
  id: number;
  templateId: number | null;
  templateName: string | null;
  conversationId: string;
  targetPhone: string;
  renderedContent: string;
  waMessageId: string | null;
  status: 'sent' | 'failed';
  errorMessage: string | null;
  requestKey: string;
  sentAt: string;
}

export interface BotResponseMetricRecord {
  id: number;
  conversationId: string;
  responseSource: string;
  intent: string;
  modelUsed: string;
  endToEndMs: number;
  geminiMs: number;
  fallbackUsed: boolean;
  unansweredFlag: boolean;
  createdAt: string;
}

export interface AnalyticsDailyPoint {
  date: string;
  inboundMessages: number;
  outboundMessages: number;
  newConversations: number;
  leads: number;
  trials: number;
  convertedLeads?: number;
}

export interface AnalyticsHourlyPoint {
  hour: number;
  inboundCount: number;
}

export interface AnalyticsTopicCount {
  topic: string;
  count: number;
}

export interface AnalyticsPeriodTotals {
  newConversations: number;
  inboundMessages: number;
  outboundMessages: number;
  newLeads: number;
  trialRequests: number;
  convertedLeads: number;
  systemErrors: number;
}

export interface AnalyticsTaskProgress {
  open: number;
  inProgress: number;
  completed: number;
  overdue: number;
}

export interface AnalyticsPipelineStageMetric {
  stage: LeadPipelineStage;
  label: string;
  count: number;
}

export interface AnalyticsFunnelStep {
  id: string;
  label: string;
  count: number;
  rateFromStartPercent: number | null;
}

export interface AnalyticsResponseSourceMetric {
  source: string;
  label: string;
  count: number;
}

export interface AnalyticsSummary {
  range: {
    fromDate: string;
    toDate: string;
  };
  kpis: {
    newConversations: number;
    totalConversations: number;
    inboundMessages: number;
    outboundMessages: number;
    botReplies: number;
    manualReplies: number;
    handoffConversations: number;
    botManagedConversations: number;
    newCustomers: number;
    newLeads: number;
    whatsappLeads: number;
    trialRequests: number;
    scheduledTrials: number;
    convertedLeads: number;
    conversionRatePercent: number | null;
    avgResponseMs: number | null;
    medianResponseMs: number | null;
    responseSamplesCount: number;
    within3sPercent: number | null;
    systemErrors: number;
    fallbackRepliesCount: number;
  };
  previousPeriod?: {
    fromDate: string;
    toDate: string;
    totals: AnalyticsPeriodTotals;
  };
  taskProgress?: AnalyticsTaskProgress;
  pipelineBreakdown?: AnalyticsPipelineStageMetric[];
  conversionFunnel?: AnalyticsFunnelStep[];
  responseBreakdown?: AnalyticsResponseSourceMetric[];
  dailySeries: AnalyticsDailyPoint[];
  peakHours: AnalyticsHourlyPoint[];
  peakDays: Array<{ dayOfWeek: number; label: string; inboundCount: number }>;
  topTopics: AnalyticsTopicCount[];
  unansweredTopics: AnalyticsTopicCount[];
  dataNotes: string[];
}

export interface BackupFileInfo {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
}

export interface HostingEnvironmentInfo {
  runtime: 'cloud_run_serverless' | 'standard_node';
  serviceDetected: string | null;
  alwaysOnGuaranteed: boolean;
  recommendation: string;
}

export interface MonitoringSnapshot {
  health: SystemHealthSummary;
  overallStatus: HealthDimensionStatus;
  dimensions: HealthDimension[];
  dbOk: boolean;
  dbSizeBytes: number;
  backupsCount: number;
  lastBackupAt: string | null;
  lastOutboundMessageAt: string | null;
  failedAlertsCount: number;
  failedTemplateSendsCount: number;
  silentDisconnectSuspected: boolean;
  activeManualTakeoverCount: number;
  totalConversationsCount: number;
  timeSinceLastInboundSeconds: number | null;
  timeSinceLastOutboundSeconds: number | null;
  unfinishedMessagesCount: number;
  failedMessagesCount: number;
  skippedManualInboundLast24h: number;
  stuckQueueCount: number;
  geminiConsecutiveFailures: number;
  geminiLastSuccessAt: string | null;
  geminiLastErrorAt: string | null;
  geminiLastErrorMessage: string | null;
  hostingEnvironment: HostingEnvironmentInfo;
  serverMetrics?: MonitoringServerMetrics;
  recentErrors: ActivityLogEntry[];
}

export interface BotKnowledgeSummary {
  studioName: string;
  location: {
    businessName: string;
    address: string;
    streetAndNumber: string;
    city: string;
    country: string;
    googleMapsUrl: string;
  };
  pricingBlock: string;
  onboardingBlock: string;
  trialPriceNis: number;
  schedule: Record<string, StudioClassItem[]>;
  handoffAlertPhone: string;
  handoffAlertPhones?: string[];
  settings: BotSettings;
  geminiConfigured: boolean;
}

export type ServerEvent =
  | { type: 'whatsapp_state'; payload: WhatsAppState }
  | { type: 'settings_updated'; payload: BotSettings }
  | { type: 'conversation_updated'; payload: ConversationSummary }
  | { type: 'message_created'; payload: ChatMessage }
  | { type: 'activity_logged'; payload: ActivityLogEntry }
  | { type: 'blocked_numbers_updated'; payload: BlockedNumberEntry[] }
  | { type: 'handoff_alerts_updated'; payload: HandoffAlertRecord[] }
  | { type: 'manager_alerts_updated'; payload: ManagerAlertQueueRecord[] }
  | { type: 'arbox_status_updated'; payload: ArboxStatusSummary }
  | { type: 'arbox_payments_updated'; payload: ArboxPaymentSummary };

export type ManagerAlertType =
  | 'new_customer'
  | 'returning_customer'
  | 'conversation_summary'
  | 'handoff_context'
  | 'system_fault'
  | 'system_recovery'
  | 'daily_report';

export type ManagerAlertSeverity = 'info' | 'warning' | 'critical';

export type ManagerAlertQueueStatus = 'pending' | 'sent' | 'failed' | 'expired';

export interface ManagerAlertQueueRecord {
  id: number;
  eventKey: string;
  alertType: ManagerAlertType;
  severity: ManagerAlertSeverity;
  targetPhone: string;
  conversationId: string | null;
  customerPhone: string | null;
  customerName: string | null;
  title: string;
  messageText: string;
  status: ManagerAlertQueueStatus;
  waMessageId: string | null;
  errorMessage: string | null;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  expiresAt: string | null;
  acknowledgedAt: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContactProfileRecord {
  normalizedPhone: string;
  displayName: string | null;
  firstConversationId: string | null;
  firstMessageText: string | null;
  firstContactAt: string;
  lastContactAt: string;
  newCustomerAlertSent: boolean;
  lastSummaryAt: string | null;
  lastSummaryInboundCount: number;
  lastSummaryText: string | null;
  lastPricingInquiryAt: string | null;
  lastReturningAlertAt: string | null;
  updatedAt: string;
}

export interface ConversationSummaryRecord {
  id: number;
  conversationId: string;
  customerPhone: string;
  customerName: string | null;
  inboundCount: number;
  topic: string;
  goal: string;
  interestLevel: string;
  summaryText: string;
  usedGemini: boolean;
  alertEventKey: string;
  createdAt: string;
}

export interface AdminCommandLogRecord {
  id: number;
  senderPhone: string;
  command: string;
  rawArgs: string;
  requiresConfirm: boolean;
  confirmed: boolean;
  ok: boolean;
  resultSummary: string;
  createdAt: string;
}

// --- Full Platform Transformation Additive Types ---

export type LeadPipelineStage =
  | 'new'
  | 'in_conversation'
  | 'interested'
  | 'awaiting_reply'
  | 'trial'
  | 'awaiting_decision'
  | 'joined'
  | 'not_interested';

export interface AiInsightsTopicMetric {
  topic: string;
  count: number;
  sharePercent: number;
}

export interface AiInsightsLeadAlert {
  id: number;
  fullName: string;
  phone: string;
  status: LeadStatus;
  pipelineStage: LeadPipelineStage;
  hoursSinceUpdate: number;
  reason: string;
}

export interface AiInsightsErrorGroup {
  title: string;
  category: string;
  count: number;
  lastOccurredAt: string;
  sampleDetail: string | null;
}

export interface AiInsightsConversationFlag {
  conversationId: string;
  contactName: string;
  phone: string;
  messageCount: number;
  manualTakeover: boolean;
  reason: string;
  lastMessageAt: string | null;
}

export interface AiInsightsRecommendation {
  id: string;
  priority: 'high' | 'medium' | 'low';
  area: 'bot' | 'sales' | 'operations' | 'knowledge' | 'arbox';
  title: string;
  description: string;
  evidence: string;
}

export interface AiInsightTrend {
  metric: string;
  label: string;
  current: number;
  previous: number;
  delta: number;
  deltaPercent: number | null;
  sentiment: 'positive' | 'negative' | 'neutral';
  evidence: string;
}

export interface AiInsightAnomaly {
  id: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  evidence: string;
}

export interface AiInsightDropOffPoint {
  stage: LeadPipelineStage;
  label: string;
  count: number;
  shareOfOpenPercent: number;
}

export interface AiInsightAggregatedPattern {
  label: string;
  count: number;
  note?: string;
}

export interface AiInsightsReport {
  generatedAt: string;
  rangeDays: number;
  totals: {
    conversations: number;
    inboundMessages: number;
    outboundMessages: number;
    leads: number;
    staleLeads: number;
    handoffCount: number;
    fallbackCount: number;
    errorsCount: number;
    pendingFreezeCount: number;
    overdueTasksCount?: number;
  };
  trends?: AiInsightTrend[];
  anomalies?: AiInsightAnomaly[];
  dropOffPoints?: AiInsightDropOffPoint[];
  overdueTasksCount?: number;
  objectionsBreakdown?: AiInsightAggregatedPattern[];
  nonJoinReasons?: AiInsightAggregatedPattern[];
  recurringQuestions?: AiInsightAggregatedPattern[];
  topTopics: AiInsightsTopicMetric[];
  weakTopics: Array<{ topic: string; count: number; note: string }>;
  leadsNeedingAttention: AiInsightsLeadAlert[];
  peakHours: AnalyticsHourlyPoint[];
  peakHour: { hour: number; count: number } | null;
  peakDay: { label: string; count: number } | null;
  recurringErrors: AiInsightsErrorGroup[];
  conversationsToImprove: AiInsightsConversationFlag[];
  knowledgeSuggestions: string[];
  recommendations: AiInsightsRecommendation[];
  dataNotes: string[];
}

export type AutomationRuleKey =
  | 'unanswered_lead_reminder'
  | 'stalled_conversation'
  | 'returning_customer_alert'
  | 'aged_pending_approval'
  | 'recurring_system_faults'
  | 'recurring_new_questions'
  | 'daily_studio_summary';

export interface AutomationRuleRecord {
  ruleKey: AutomationRuleKey;
  title: string;
  description: string;
  triggerLabel: string;
  actionLabel: string;
  enabled: boolean;
  thresholdValue: number;
  thresholdUnit: string;
  cooldownHours: number;
  lastRunAt: string | null;
  lastTriggeredCount: number;
  totalTriggeredCount: number;
  updatedAt: string;
}

export interface AutomationLogRecord {
  id: number;
  ruleKey: AutomationRuleKey;
  eventKey: string;
  severity: 'info' | 'warning' | 'critical';
  summary: string;
  matchedCount: number;
  alertEnqueued: boolean;
  createdAt: string;
}

export interface GlobalSearchResult {
  query: string;
  conversations: Array<{
    id: string;
    contactName: string;
    phone: string;
    lastMessageText: string | null;
    manualTakeover: boolean;
  }>;
  customers: Array<{
    id: number;
    fullName: string;
    phone: string;
    status: CustomerStatus;
  }>;
  leads: Array<{
    id: number;
    fullName: string;
    phone: string;
    status: LeadStatus;
    pipelineStage: LeadPipelineStage;
  }>;
  freezeRequests: Array<{
    requestCode: string;
    actionType: 'freeze' | 'unfreeze';
    customerName: string | null;
    customerPhone: string;
    status: string;
    startDate: string | null;
    endDate: string | null;
  }>;
  tasks?: Array<{
    id: number;
    title: string;
    status: TaskStatus;
    priority: TaskPriority;
    assignee: string;
    dueDate: string | null;
  }>;
  activityLogs?: Array<{
    id: number;
    category: ActivityCategory;
    level: ActivityLevel;
    title: string;
    createdAt: string;
  }>;
}

export interface DashboardPeriodBucket {
  label: string;
  fromDate: string;
  toDate: string;
  newLeads: number;
  conversions: number;
  trials: number;
  inboundMessages: number;
  outboundMessages: number;
  newConversations: number;
}

export interface DashboardPeriodComparison {
  today: DashboardPeriodBucket;
  week: DashboardPeriodBucket;
  month: DashboardPeriodBucket;
}

export type ExportReportType =
  | 'leads'
  | 'customers'
  | 'freeze_requests'
  | 'logs'
  | 'activity'
  | 'tasks'
  | 'conversations'
  | 'conversions'
  | 'automations';

export interface DashboardExtendedStats {
  customersContactedCount: number;
  newLeadsCount: number;
  openLeadsCount: number;
  interestedCount?: number;
  completedRegistrationsCount?: number;
  existingCustomersCount: number;
  trialsBookedCount: number;
  openTasksCount?: number;
  overdueTasksCount?: number;
  activeMembershipsCount: number | null;
  pendingFreezeCount: number;
  pendingUnfreezeCount: number;
  sentMessagesCount: number;
  failedMessagesCount: number;
  handoffConversationsCount: number;
  arboxStatus: ArboxConnectionStatus;
  arboxLastSyncAt: string | null;
  arboxIsDataFresh?: boolean;
  arboxDataAgeSeconds?: number | null;
  arboxLastErrorMessage?: string | null;
  arboxSyncedSessionsCount?: number;
  arboxErrorCount: number;
  serverUptimeSeconds: number;
  memoryHeapUsedMb: number;
  periodComparison?: DashboardPeriodComparison;
}

export interface MonitoringServerMetrics {
  uptimeSeconds: number;
  memoryRssMb: number;
  memoryHeapUsedMb: number;
  memoryHeapTotalMb: number;
  nodeVersion: string;
  geminiTotalRequests: number;
  geminiAvgLatencyMs: number | null;
  geminiFallbackCount: number;
  arboxConnectionStatus: ArboxConnectionStatus;
  arboxLastSyncAt: string | null;
  arboxErrorCount: number;
  arboxPendingFreezeCount: number;
  arboxSyncedSessionsCount: number;
  waLastConnectedAt: string | null;
  waReconnectAttemptsRecent: number;
}

export interface ArboxHoldListItem {
  membershipHoldId: string;
  membershipUserId: string;
  holdStartDate: string | null;
  holdEndDate: string | null;
  holdReasonId: string | null;
  status: string | null;
}

export interface FreezeRequestSummaryItem {
  id: number;
  requestCode: string;
  actionType: 'freeze' | 'unfreeze';
  customerPhone: string;
  customerName: string | null;
  membershipUserId: string | null;
  membershipHoldId: string | null;
  membershipLabel: string | null;
  startDate: string | null;
  endDate: string | null;
  durationDays: number | null;
  reason: string | null;
  holdReasonId: string | null;
  status: string;
  arboxVerificationStatus: string;
  approvedByName: string | null;
  approvedAt: string | null;
  executedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StructuredConversationInsight {
  summary: ConversationSummaryRecord;
  structured: {
    customerRequest: string;
    botResponse: string;
    detailsShared: string;
    stillNeeded: string;
    humanNeeded: boolean;
    nextAction: string;
  };
}

export type CustomerTimelineEventType =
  | 'message_inbound'
  | 'message_outbound'
  | 'summary'
  | 'trial'
  | 'freeze_request'
  | 'task'
  | 'admin_command'
  | 'activity';

export interface CustomerTimelineEvent {
  id: string;
  type: CustomerTimelineEventType;
  title: string;
  detail: string | null;
  status: string | null;
  occurredAt: string;
}

export interface Customer360Summary {
  customer: CustomerRecord;
  lifecycleStage: CustomerLifecycleStage | null;
  conversation: {
    id: string;
    contactName: string;
    manualTakeover: boolean;
    lastMessageAt: string | null;
    messageCount: number;
    inboundCount: number;
    outboundCount: number;
  } | null;
  counts: {
    messages: number;
    summaries: number;
    trials: number;
    freezeRequests: number;
    tasks: number;
    openTasks: number;
    adminCommands: number;
  };
  timeline: CustomerTimelineEvent[];
}

export interface DatabaseHealthDiagnostics {
  integrityCheck: string;
  journalMode: string;
  fileSizeBytes: number;
  indexCount: number;
  checkedAt: string;
  tableCounts: Record<string, number>;
}

// --- Ultra Customer Intelligence & Sales Automation Types ---

export type CustomerDynamicType =
  | 'new_customer'
  | 'interested'
  | 'hot_lead'
  | 'price_seeker'
  | 'hesitating'
  | 'in_registration'
  | 'registered'
  | 'active_member'
  | 'former_customer'
  | 'returning_customer'
  | 'open_issue'
  | 'handoff_requested';

export interface LeadIntelligenceCard {
  leadId: number;
  fullName: string;
  phone: string;
  source: string;
  status: LeadStatus;
  pipelineStage: LeadPipelineStage;
  dynamicType: CustomerDynamicType;
  interestLevel: 'high' | 'medium' | 'low' | 'unknown';
  interestedPlan: string | null;
  objections: ObjectionType[];
  trialOffered: boolean;
  progressedToRegistration: boolean;
  nextRecommendedAction: string;
  assignedTo: string;
  firstContactAt: string;
  lastMessageAt: string | null;
  hoursSinceLastUpdate: number;
  conversationSummary: string | null;
  optOutRequested: boolean;
  manualTakeover: boolean;
  isStuck: boolean;
  isUnanswered: boolean;
}

export interface FollowUpSuggestion {
  id: string;
  conversationId: string;
  customerName: string;
  phone: string;
  scenario:
    | 'price_no_reply'
    | 'trial_no_progress'
    | 'requested_callback'
    | 'incomplete_registration'
    | 'need_to_think'
    | 'handoff_pending';
  eligible: boolean;
  blockedReason: string | null;
  draftMessage: string;
  recommendedDelayHours: number;
  hoursSinceLastMessage: number;
  requiresManagerAction: boolean;
  withinAllowedHours: boolean;
}

export interface ConversationQualityDimension {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  note: string;
}

export interface ConversationQualityBreakdown {
  conversationId: string;
  contactName: string;
  phone: string;
  totalScore: number;
  dimensions: ConversationQualityDimension[];
  strengths: string[];
  issues: string[];
  recommendations: string[];
  disclaimer: string;
  messageCount: number;
}

export interface ConversationIssueAlert {
  id: string;
  severity: 'high' | 'medium' | 'low';
  category:
    | 'unanswered_chat'
    | 'repeated_fallback'
    | 'overlong_reply'
    | 'complaint'
    | 'missing_info'
    | 'possible_contradiction';
  conversationId: string | null;
  title: string;
  detail: string;
  impact: string;
}

export interface QualitySummaryReport {
  checkedAt: string;
  sampleSize: number;
  averageScore: number | null;
  scoredConversations: ConversationQualityBreakdown[];
  issues: ConversationIssueAlert[];
  disclaimer: string;
}

export interface AutomationPreviewResult {
  rule: AutomationRuleRecord;
  matchedCount: number;
  severity: 'info' | 'warning' | 'critical';
  summary: string;
  wouldEnqueueAlert: boolean;
  previewOnly: true;
  wouldPerformAction: string;
}

// --- Customer Lifecycle Intelligence & Existing Members Transformation Types ---

export type UnifiedLifecycleIdentity =
  | 'new_prospect'
  | 'returning_lead_in_chat'
  | 'returning_prospect_after_gap'
  | 'active_member'
  | 'expiring_member'
  | 'expired_member'
  | 'punch_card_member'
  | 'frozen_member'
  | 'payment_issue_member'
  | 'cancellation_request'
  | 'former_customer'
  | 'manager_attention_required'
  | 'unverified_identity';

export type DataProvenanceSource =
  | 'verified_arbox'
  | 'customer_provided'
  | 'system_inferred'
  | 'unverified';

export interface ProvenanceField<T> {
  value: T;
  source: DataProvenanceSource;
  updatedAt: string | null;
}

export type ChurnRiskLevel = 'low' | 'medium' | 'high' | 'manager_required';

export type ServiceTicketStatus =
  | 'new'
  | 'in_progress'
  | 'waiting_customer'
  | 'waiting_manager'
  | 'resolved'
  | 'closed';

export type ServiceTicketUrgency = 'low' | 'medium' | 'high' | 'critical';

export type ServiceTicketCategory =
  | 'complaint'
  | 'service_issue'
  | 'payment_issue'
  | 'system_issue'
  | 'registration_issue'
  | 'coach_or_class_feedback'
  | 'compensation_request'
  | 'cancellation_request'
  | 'freeze_request'
  | 'manager_request'
  | 'privacy_request'
  | 'general';

export interface ServiceTicketEventRecord {
  id: number;
  ticketId: number;
  actor: string;
  eventType: string;
  note: string;
  createdAt: string;
}

export interface ServiceTicketRecord {
  id: number;
  ticketCode: string;
  customerPhone: string;
  customerName: string | null;
  conversationId: string | null;
  category: ServiceTicketCategory;
  subject: string;
  description: string;
  urgency: ServiceTicketUrgency;
  status: ServiceTicketStatus;
  assignee: string;
  linkedTaskId: number | null;
  lastHandledAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  hoursOpen: number;
  events?: ServiceTicketEventRecord[];
}

export interface CustomerLifecycle360Profile {
  key: string;
  phone: string;
  normalizedPhone: string;
  conversationId: string | null;
  identity: UnifiedLifecycleIdentity;
  identityConfidence: 'verified' | 'crm_matched' | 'ambiguous' | 'unverified';
  identityReason: string;
  verifiedName: ProvenanceField<string | null>;
  customerStatus: ProvenanceField<string>;
  membershipType: ProvenanceField<string | null>;
  joinedAt: ProvenanceField<string | null>;
  membershipEndDate: ProvenanceField<string | null>;
  remainingEntries: ProvenanceField<number | null>;
  freezeStatus: ProvenanceField<'none' | 'pending' | 'frozen' | 'unfreeze_pending' | 'unknown'>;
  communicationPreferences: ProvenanceField<string[]>;
  marketingConsent: ProvenanceField<'allowed' | 'opted_out' | 'unknown'>;
  confirmedFacts: Array<{ key: string; value: string; source: DataProvenanceSource; updatedAt: string }>;
  previousQuestionsCount: number;
  openTicketsCount: number;
  openTasksCount: number;
  managerEscalationsCount: number;
  daysSinceLastActivity: number | null;
  churnRisk: {
    level: ChurnRiskLevel;
    reasons: string[];
  };
  assignee: string;
  lastActivityAt: string | null;
  hasAmbiguousProfiles: boolean;
  dataPrivacyNote: string;
}

export interface RenewalCandidateRecord {
  phone: string;
  customerName: string;
  membershipType: string;
  membershipEndDate: string;
  daysUntilExpiry: number;
  alreadyRenewed: boolean;
  optOutRequested: boolean;
  eligibleForDraft: boolean;
  blockedReason: string | null;
  draftMessage: string;
  lastOutreachAt: string | null;
  canonicalMonthlyOptions: string;
}

export type ProactiveTemplateKey =
  | 'birthday_greeting'
  | 'welcome_onboarding'
  | 'expiring_membership_reminder'
  | 'satisfaction_check'
  | 'return_after_absence'
  | 'post_resolution_service'
  | 'schedule_change_notice'
  | 'class_reminder'
  | 'renewal_invitation'
  | 'post_freeze_welcome';

export interface LifecycleProactiveTemplate {
  templateKey: ProactiveTemplateKey;
  title: string;
  description: string;
  enabled: boolean;
  previewOnly: boolean;
  requiresLiveArboxField: string | null;
  cooldownDays: number;
  defaultDraft: string;
  updatedAt: string;
}

export interface LifecycleAnalyticsReport {
  generatedAt: string;
  renewalRatePercent: number | null;
  expiringMembersCount: number;
  expiredMembersCount: number;
  cancellationRequestsCount: number;
  freezeRequestsCount: number;
  openServiceIssuesCount: number;
  totalServiceTicketsCount: number;
  avgTicketResolutionHours: number | null;
  ticketResolutionRatePercent: number | null;
  returnedAfterAbsenceCount: number | null;
  managerEscalationsCount: number;
  commonIssueCategories: Array<{ category: ServiceTicketCategory; label: string; count: number }>;
  dataNotes: string[];
}

export interface LifecycleCenterSnapshot {
  generatedAt: string;
  summary: {
    totalIdentifiedCustomers: number;
    activeMembers: number;
    expiringMembers: number;
    expiredMembers: number;
    frozenMembers: number;
    atRiskMembers: number;
    openServiceTickets: number;
    pendingComplaints: number;
    openManagerTasks: number;
    upcomingRenewals: number;
    needsAttention: number;
    unverifiedOrAmbiguous: number;
  };
  profiles: CustomerLifecycle360Profile[];
  renewals: RenewalCandidateRecord[];
  tickets: ServiceTicketRecord[];
  templates: LifecycleProactiveTemplate[];
  analytics: LifecycleAnalyticsReport;
  studioHolidays: string[];
  arboxCapabilities: {
    scheduleRead: boolean;
    membershipRead: boolean;
    holdsRead: boolean;
    freezeWriteRequiresApproval: boolean;
    classBookingWriteLive: boolean;
    attendanceHistoryLive: boolean;
    billingRenewalWriteLive: boolean;
  };
}

export interface ClassActionPreviewResult {
  action: 'register' | 'cancel' | 'waitlist';
  allowedInPreview: boolean;
  liveWriteSupported: false;
  blockedReason: string | null;
  sessionTitle: string | null;
  sessionTime: string | null;
  spotsLeft: number | null;
  waitlistCount: number | null;
  requiredChecks: string[];
  summary: string;
}

export interface OnboardingJourneyStep {
  stepKey: 'immediate_welcome' | 'day_3_checkin' | 'day_14_satisfaction';
  label: string;
  delayDays: number;
  previewOnly: true;
  requiresManagerApproval: true;
  draftMessage: string;
}

// --- Autonomous Intelligence, Agent Core & Control Center Expansion Types ---

export type AgentToolPermission =
  | 'read_only'
  | 'data_mutation'
  | 'requires_approval'
  | 'forbidden';

export type SpecialistAgentId =
  | 'conversation'
  | 'sales'
  | 'customer_support'
  | 'knowledge'
  | 'quality'
  | 'task'
  | 'analytics'
  | 'system_health'
  | 'manager_copilot'
  | 'recovery';

export interface SpecialistAgentDefinition {
  id: SpecialistAgentId;
  name: string;
  hebrewTitle: string;
  responsibility: string;
  inputDescription: string;
  outputDescription: string;
  permissionLevel: AgentToolPermission;
  allowedTools: string[];
  maxSteps: number;
  timeoutMs: number;
  fallbackBehavior: string;
  limits: string[];
}

export interface AgentPlanStep {
  stepNumber: number;
  toolName: string;
  permission: AgentToolPermission;
  purpose: string;
  status: 'planned' | 'executed' | 'skipped' | 'blocked' | 'failed';
  detail: string;
  durationMs: number;
}

export interface AgentDecisionTrace {
  goal: string;
  selectedAgent: SpecialistAgentId;
  selectedEngine: 'fast_reply' | 'gemini_required' | 'handoff' | 'safety_block' | 'clarify';
  primaryIntent: string;
  rankedIntents: string[];
  customerSegment: CustomerSegment;
  dynamicType: CustomerDynamicType;
  confidence: 'high' | 'medium' | 'low';
  confidenceScore: number;
  requiresClarification: boolean;
  requiresHuman: boolean;
  isSensitiveAction: boolean;
  dataSource: string;
  missingInfo: string[];
  rationale: string;
  steps: AgentPlanStep[];
  loopPrevented: boolean;
  stepLimitReached: boolean;
  totalDurationMs: number;
}

export interface IntentGraphNode {
  id: string;
  turnIndex: number;
  intent: string;
  label: string;
  type: 'primary' | 'secondary' | 'objection' | 'handoff' | 'correction' | 'resolution';
  topicSwitched: boolean;
  missingInfo: string[];
  status: 'completed' | 'active' | 'pending' | 'abandoned';
}

export interface IntentGraphEdge {
  from: string;
  to: string;
  relation: 'follow_up' | 'topic_switch' | 'objection' | 'returned_to' | 'escalation';
}

export interface IntentGraph {
  processStatus: 'active' | 'completed' | 'stalled' | 'abandoned' | 'escalated';
  primaryGoal: string | null;
  knownFacts: string[];
  missingInfo: string[];
  openQuestions: string[];
  nodes: IntentGraphNode[];
  edges: IntentGraphEdge[];
}

export type CustomerJourneyStageKey =
  | 'first_contact'
  | 'need_discovery'
  | 'info_provided'
  | 'clarifying_questions'
  | 'hesitation'
  | 'decision'
  | 'registration'
  | 'payment_verification'
  | 'onboarding_active'
  | 'ongoing_service'
  | 'retention'
  | 'returning_after_gap';

export interface CustomerJourneyStageItem {
  key: CustomerJourneyStageKey;
  order: number;
  label: string;
  status: 'completed' | 'current' | 'upcoming' | 'blocked';
  evidence: string | null;
}

export interface CustomerJourneyState {
  currentStage: CustomerJourneyStageKey;
  currentStageLabel: string;
  stages: CustomerJourneyStageItem[];
  completedActions: string[];
  openQuestions: string[];
  stuckReason: string | null;
  nextPossibleStep: string;
  requiresVerifiedData: boolean;
}

export type SimulatorPresetId =
  | 'new_customer'
  | 'price_seeker'
  | 'trial_interested'
  | 'hesitating'
  | 'existing_member'
  | 'angry_customer'
  | 'confused_customer'
  | 'complaint'
  | 'returning_after_gap'
  | 'multi_question'
  | 'short_replies'
  | 'self_correction'
  | 'handoff_request'
  | 'sensitive_action'
  | 'prompt_injection';

export type SimulatorEngineVariant = 'standard' | 'concise' | 'warm';

export interface SimulationTurnResult {
  turnIndex: number;
  customerMessage: string;
  detectedIntent: string;
  rankedIntents: string[];
  customerSegment: CustomerSegment;
  dynamicType: CustomerDynamicType;
  selectedContext: string[];
  retrievedKnowledge: string;
  selectedEngine: AgentDecisionTrace['selectedEngine'];
  selectedAgent: SpecialistAgentId;
  reply: string;
  replyBlocked: boolean;
  qualityCheck: {
    ok: boolean;
    warnings: string[];
    blockedReasons: string[];
  };
  qualityScore: number;
  decisionRationale: string;
  agentTrace: AgentDecisionTrace;
  missingInfo: string[];
}

export interface SimulationRunResult {
  presetId: SimulatorPresetId;
  engineVariant: SimulatorEngineVariant;
  turns: SimulationTurnResult[];
  intentGraph: IntentGraph;
  journey: CustomerJourneyState;
  averageQualityScore: number;
  blockedTurnsCount: number;
  handoffTurnsCount: number;
  isolated: true;
  simulatedAt: string;
}

export interface SimulationComparisonResult {
  presetId: SimulatorPresetId;
  messages: string[];
  variantA: SimulationRunResult;
  variantB: SimulationRunResult;
  scoreDelta: number;
  differences: Array<{
    turnIndex: number;
    customerMessage: string;
    replyA: string;
    replyB: string;
    scoreA: number;
    scoreB: number;
    note: string;
  }>;
}

export interface SavedSimulationRecord {
  id: number;
  title: string;
  scenarioGroup: string;
  presetId: SimulatorPresetId;
  engineVariant: SimulatorEngineVariant;
  messages: string[];
  averageScore: number;
  turnsCount: number;
  result: SimulationRunResult;
  createdAt: string;
}

export type AiErrorCategory =
  | 'wrong_info'
  | 'irrelevant'
  | 'too_long'
  | 'too_short'
  | 'context_loss'
  | 'wrong_segment'
  | 'repetition'
  | 'bad_sales_push'
  | 'unverified_promise'
  | 'unnecessary_handoff'
  | 'missed_handoff';

export type AiFeedbackVerdict = 'approved' | 'rejected' | 'needs_fix';

export type ReviewDecisionStatus = 'pending' | 'approved' | 'rejected';

export interface AiFeedbackRecord {
  id: number;
  conversationId: string | null;
  customerMessage: string;
  botReply: string;
  correctedReply: string | null;
  verdict: AiFeedbackVerdict;
  errorCategory: AiErrorCategory | null;
  explanation: string;
  reviewStatus: ReviewDecisionStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export type KnowledgeProposalStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'archived';

export interface KnowledgeProposalRecord {
  id: number;
  topicKey: string;
  category: string;
  questionPattern: string;
  proposedAnswer: string;
  source: string;
  status: KnowledgeProposalStatus;
  version: number;
  previousApprovedAnswer: string | null;
  createdBy: string;
  approvedBy: string | null;
  changeNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeProposalHistoryRecord {
  id: number;
  proposalId: number;
  version: number;
  status: KnowledgeProposalStatus;
  proposedAnswer: string;
  actor: string;
  changeNote: string;
  createdAt: string;
}

export interface KnowledgeGapItem {
  id: string;
  questionSample: string;
  frequency: number;
  topic: string;
  previousFallbackReply: string | null;
  suggestedAction: string;
  hasExistingProposal: boolean;
}

export interface FeatureFlagRecord {
  flagKey: string;
  title: string;
  description: string;
  enabled: boolean;
  environmentScope: 'test_only' | 'live_safe' | 'experimental';
  defaultEnabled: boolean;
  updatedBy: string;
  changeNote: string;
  updatedAt: string;
}

export interface SystemHealthScoreComponent {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  status: 'healthy' | 'degraded' | 'critical' | 'unknown';
  critical: boolean;
  detail: string;
}

export interface SystemHealthScoreReport {
  overallScore: number;
  cappedByCritical: boolean;
  criticalReasons: string[];
  components: SystemHealthScoreComponent[];
  explanation: string;
  computedAt: string;
}

export interface ProactiveIssueItem {
  id: string;
  component: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  signal: string;
  startedAt: string;
  possibleImpact: string;
  suggestedCheck: string;
  safeFixSuggestion: string;
  requiresApproval: boolean;
}

export interface FailureAnalysisItem {
  id: string;
  whatHappened: string;
  where: string;
  when: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  knownFacts: string[];
  hypotheses: string[];
  recoveryOption: string;
  suggestedTest: string;
}

export interface DataQualityIssueItem {
  id: string;
  category:
    | 'missing_name'
    | 'invalid_phone'
    | 'duplicate_record'
    | 'status_conflict'
    | 'overdue_unassigned_task'
    | 'unlinked_conversation';
  severity: 'low' | 'medium' | 'high';
  entityType: 'customer' | 'lead' | 'task' | 'conversation';
  entityId: string;
  title: string;
  detail: string;
  autoFixAllowed: false;
}

export interface PrivacyCenterReport {
  storedCategories: Array<{
    category: string;
    tableName: string;
    rowCount: number;
    purpose: string;
    retentionPolicy: string;
    containsPersonalData: boolean;
  }>;
  optOutCount: number;
  pendingPrivacyTicketsCount: number;
  sensitiveDataSafeguards: string[];
}

export interface ReleaseReadinessCheck {
  key: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  critical: boolean;
  detail: string;
}

export interface ReleaseReadinessReport {
  readyForRelease: boolean;
  blockers: string[];
  checks: ReleaseReadinessCheck[];
  checkedAt: string;
}

export interface SmartTaskProposal {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  dueDateSuggested: string;
  assigneeSuggested: string;
  reason: string;
  alreadyExists: boolean;
}

export interface HumanCopilotReport {
  conversationId: string;
  customerSummary: string;
  whatCustomerWants: string;
  suggestedReply: string | null;
  suggestedReplyQuality: {
    ok: boolean;
    warnings: string[];
    blockedReasons: string[];
  };
  missingInfo: string[];
  openQuestions: string[];
  contradictionAlerts: string[];
  nextAction: string;
  decisionTrace: AgentDecisionTrace;
  intentGraph: IntentGraph;
  journey: CustomerJourneyState;
  taskProposals: SmartTaskProposal[];
  neverAutoSends: true;
}

export interface ConversationReplayEntry {
  id: string;
  order: number;
  direction: MessageDirection;
  senderType: MessageSenderType;
  content: string;
  processingStatus: MessageProcessingStatus | null;
  processingError: string | null;
  createdAt: string;
  isDuplicate: boolean;
  isFailure: boolean;
  gapSecondsFromPrevious: number | null;
}

export interface ConversationReplayReport {
  conversationId: string;
  totalMessages: number;
  duplicatesCount: number;
  failuresCount: number;
  maxGapSeconds: number;
  entries: ConversationReplayEntry[];
  readOnly: true;
}

export interface SmartSearchMatch {
  entityType: 'conversation' | 'lead' | 'task' | 'customer' | 'ticket';
  id: string;
  title: string;
  subtitle: string;
  source: string;
  badge: string;
}

export interface SmartSearchReport {
  query: string;
  interpretedIntent: string;
  appliedFilterLabel: string;
  totalMatches: number;
  matches: SmartSearchMatch[];
  note: string;
}

export interface AiLabOverviewReport {
  generatedAt: string;
  healthScore: SystemHealthScoreReport;
  proactiveIssues: ProactiveIssueItem[];
  failureAnalysis: FailureAnalysisItem[];
  dataQualityIssues: DataQualityIssueItem[];
  knowledgeGaps: KnowledgeGapItem[];
  privacyCenter: PrivacyCenterReport;
  releaseReadiness: ReleaseReadinessReport;
  counts: {
    savedSimulations: number;
    pendingFeedback: number;
    pendingKnowledgeProposals: number;
    approvedKnowledgeProposals: number;
    enabledFeatureFlags: number;
  };
}



