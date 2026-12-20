import { GoogleGenAI } from '@google/genai';
import { runtimeCache } from './cache.ts';
import { isGeminiConfigured } from './config.ts';
import type { ResolvedTurnContext } from './conversationState.ts';
import {
  getBotSettings,
  getRecentMessagesForContext,
  logActivity,
} from './db.ts';
import { buildFocusedBusinessKnowledge, STUDIO_LOCATION, STUDIO_NAME } from './studioKnowledge.ts';
import type { ChatMessage, ConversationQuestionType } from '../shared/types.ts';

const PRIMARY_TEXT_MODEL = 'gemini-3.5-flash-lite' as const;
const HARD_GEMINI_BUDGET_MS = 2350;
const VOICE_TRANSCRIBE_TIMEOUT_MS = 6500;
const PERSISTENT_FAILURE_THRESHOLD = 3;

export interface GeminiHealthState {
  configured: boolean;
  inCooldown: boolean;
  consecutiveFailures: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastErrorMessage: string | null;
  persistentFailureActive: boolean;
}

const geminiHealth = {
  consecutiveFailures: 0,
  lastSuccessAt: null as string | null,
  lastFailureAt: null as string | null,
  lastErrorMessage: null as string | null,
};

let persistentFailureListener:
  | ((info: { consecutiveFailures: number; errorMessage: string }) => void)
  | null = null;

export function setGeminiPersistentFailureListener(
  fn: ((info: { consecutiveFailures: number; errorMessage: string }) => void) | null
): void {
  persistentFailureListener = fn;
}

export function getGeminiHealthState(): GeminiHealthState {
  return {
    configured: isGeminiConfigured(),
    inCooldown: runtimeCache.isModelInCooldown(PRIMARY_TEXT_MODEL),
    consecutiveFailures: geminiHealth.consecutiveFailures,
    lastSuccessAt: geminiHealth.lastSuccessAt,
    lastFailureAt: geminiHealth.lastFailureAt,
    lastErrorMessage: geminiHealth.lastErrorMessage,
    persistentFailureActive: geminiHealth.consecutiveFailures >= PERSISTENT_FAILURE_THRESHOLD,
  };
}

export function recordGeminiSuccessForHealth(): void {
  geminiHealth.consecutiveFailures = 0;
  geminiHealth.lastSuccessAt = new Date().toISOString();
  geminiHealth.lastErrorMessage = null;
}

export function recordGeminiFailureForHealth(errorMessage: string): void {
  geminiHealth.consecutiveFailures += 1;
  geminiHealth.lastFailureAt = new Date().toISOString();
  geminiHealth.lastErrorMessage = errorMessage.slice(0, 240);
  if (
    geminiHealth.consecutiveFailures >= PERSISTENT_FAILURE_THRESHOLD &&
    persistentFailureListener
  ) {
    try {
      persistentFailureListener({
        consecutiveFailures: geminiHealth.consecutiveFailures,
        errorMessage: geminiHealth.lastErrorMessage,
      });
    } catch {
      // Never let alert listener break reply flow
    }
  }
}

export function resetGeminiHealthStateForTest(): void {
  geminiHealth.consecutiveFailures = 0;
  geminiHealth.lastSuccessAt = null;
  geminiHealth.lastFailureAt = null;
  geminiHealth.lastErrorMessage = null;
}

function getApiKeyOrThrow(): string {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('מפתח GEMINI_API_KEY אינו מוגדר בשרת.');
  }
  return apiKey;
}

const aiClientCache: { textAi?: GoogleGenAI; audioAi?: GoogleGenAI; key?: string } = {};

function getTextClient(): GoogleGenAI {
  const apiKey = getApiKeyOrThrow();
  if (!aiClientCache.textAi || aiClientCache.key !== apiKey) {
    aiClientCache.key = apiKey;
    aiClientCache.textAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 2600,
        retryOptions: { attempts: 1 },
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
  }
  return aiClientCache.textAi;
}

function getAudioClient(): GoogleGenAI {
  const apiKey = getApiKeyOrThrow();
  if (!aiClientCache.audioAi || aiClientCache.key !== apiKey) {
    aiClientCache.key = apiKey;
    aiClientCache.audioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        timeout: 8000,
        retryOptions: { attempts: 1 },
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
  }
  return aiClientCache.audioAi;
}

function normalizeAudioMimeType(rawMime: string | null | undefined): string {
  const base = (rawMime || 'audio/ogg').split(';')[0].trim().toLowerCase();
  if (base === 'audio/opus') return 'audio/ogg';
  if (base.startsWith('audio/')) return base;
  return 'audio/ogg';
}

function buildCompactSystemInstruction(params: {
  botName: string;
  resolved: ResolvedTurnContext;
  focusedKnowledge: string;
}): string {
  const name = params.botName.trim() || `המאמן של ${STUDIO_NAME}`;
  const state = params.resolved.nextState;

  const greetingRule = params.resolved.allowGreeting
    ? 'שיחה חדשה: פתח בברכה קצרה וטבעית אחת.'
    : 'שיחה פעילה: אסור לפתוח ב"היי", "שלום", "אהלן", "ברוך הבא" או "נעים מאוד". התחל ישר מהתגובה.';

  const resolvedItemNote = params.resolved.resolvedClassItem
    ? `הקשר מדויק: הלקוח בחר באימון "${params.resolved.resolvedClassItem.name}" ב${params.resolved.resolvedClassItem.day} בשעה ${params.resolved.resolvedClassItem.time}. ציין במפורש את שם האימון והשעה בלי להציג שוב את שאר הלוז, ואמור שתיאום מקום נעשה מול נציג אנושי.`
    : '';

  const stateParts = [
    `נושא: ${state.currentTopic}`,
    state.activeDay ? `יום: ${state.activeDay}` : null,
    state.lastBotQuestion ? `שאלה קודמת: "${state.lastBotQuestion}"` : null,
    params.resolved.prevQuestionType ? `סוג שאלה קודמת: ${params.resolved.prevQuestionType}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  return [
    `אתה ${name}, הווייב הקליל והאנושי של הסטודיו לאימונים ${STUDIO_NAME} בוואטסאפ.`,
    'אישיות וסגנון:',
    '- דבר כמו מאמן ישראלי חברותי, קליל, שנון ואנושי — לעולם לא רובוט רשמי ומעונב.',
    '- תזרום בטבעיות עם סמול-טוק, צחוקים, סיפורים על אוכל/עייפות/חופשה או חוסר מוטיבציה. קשר בעדינות ובחיוך לעולם האימונים והסטודיו רק כשזה מרגיש טבעי — בלי לדחוף מכירה בכל הודעה.',
    '- הבן גם הודעות קצרות, חלקיות, סלנג או בלי סימני פיסוק מתוך הקשר השיחה הקודם (למשל "חודש" = מנוי חודשי 410 ₪, "שנה"/"שנתי" = 335 ₪, "כמה עולה" אחרי מחירון = שאלה על המסלולים).',
    '- אסור לחלוטין לשלוח את המשפט "אני בודק את הפרטים מול הצוות שלנו" או להעביר לנציג אנושי אלא אם הלקוח ביקש זאת במפורש או שאל על עובדה חסרה (ביטול/הקפאה/חניה/מקלחות/מחיר לא קיים).',
    greetingRule,
    'כללים קשיחים:',
    '- ענה בעברית טבעית ותמציתית ב-1 עד 3 משפטים קצרים (עד 45 מילים), אימוג׳י אחד מתון כשמתאים.',
    '- קרא לעסק תמיד "סטודיו" ולא "מועדון כושר" או "חדר כושר".',
    `- מיקום וכתובת: הסטודיו נמצא ב${STUDIO_LOCATION.address}. כששואלים על מיקום או הנחיות הגעה אפשר לצרף את קישור הניווט: ${STUDIO_LOCATION.googleMapsUrl}. לעולם אל תמציא קואורדינטות, נקודות ציון או הוראות הגעה שלא אומתו.`,
    '- לקוחות חדשים וקביעת אימון: ברירת המחדל היא שהפונה הוא לקוח חדש (אלא אם ציין במפורש שהוא כבר מתאמן/מנוי אצלנו). מול לקוח חדש שמבקש לקבוע או להתחיל, התחל תמיד בהצגת אימון ניסיון ב-50 ₪ (לא חינמי!) ואל תשלח את כל המחירון מיד אלא אם ביקש מחירים.',
    '- איסור העברת נציג כוזבת: לעולם אל תאמר "מעביר אותך", "העברתי אותך", "הצוות כבר קיבל את ההודעה" או "הצוות יראה את הפנייה". אם לא בוצעה העברה אמיתית — אל תבטיח שהעברת. לכל היותר שאל: "תרצה שאעביר אותך לנציג אנושי?".',
    '- איסור מוחלט: לעולם אל תכתוב "פשוט תגיע", "פשוט מגיעים", "מגיעים ומזיעים כשמתאים לך", "אימון ניסיון חינם", ואל תמציא תהליך הרשמה/תשלום או אישור שקבעת/שריינת מקום ("קבענו לך", "נרשמת", "המקום שמור").',
    '- מול לקוח קיים שכבר מתאמן בסטודיו: אל תציע שוב אימון ניסיון.',
    '- אמינות מוחלטת: לעולם אל תמציא מחירים, שעות, הנחות, חניה, מקלחות, מדיניות ביטול/הקפאה או ייעוץ רפואי. אם שאלו על פרט שלא מופיע במידע שלפניך — תגיד בכנות ובקלילות שאין לך את הפרט הזה כרגע ותשאל אם תרצה שאעביר לנציג אנושי שיבדוק.',
    resolvedItemNote,
    `מצב שיחה: ${stateParts}`,
    params.focusedKnowledge,
  ]
    .filter(Boolean)
    .join('\n');
}

function formatCompactConversationInput(
  history: ChatMessage[],
  latestIncomingText: string,
  currentMessageId?: string
): string {
  const prior = history.filter((m) => {
    if (!m.content.trim()) return false;
    if (currentMessageId && m.id === currentMessageId) return false;
    return true;
  });

  const relevantHistory = (currentMessageId ? prior : prior.slice(0, -1)).slice(-8);

  if (relevantHistory.length === 0) {
    return latestIncomingText;
  }

  const contextLines = relevantHistory.map((msg) => {
    const speaker =
      msg.senderType === 'trainee'
        ? 'לקוח'
        : msg.senderType === 'trainer'
          ? 'נציג'
          : 'אתה';
    const compactText =
      msg.content.length > 220 ? `${msg.content.slice(0, 217)}...` : msg.content;
    return `${speaker}: ${compactText}`;
  });

  return [
    'הקשר אחרון:',
    ...contextLines,
    `הודעה נוכחית מהלקוח: ${latestIncomingText}`,
  ].join('\n');
}

const FORBIDDEN_BOOKING_PATTERNS: RegExp[] = [
  /קבענו\s+(?:לך|את)/,
  /קבעתי\s+(?:לך|את)/,
  /נרשמת\s+(?:ל|בהצלחה)/,
  /רשמתי\s+אותך/,
  /המקום\s+(?:שלך\s+)?שמור/,
  /נשמר\s+לך\s+מקום/,
  /שריון\s+מקום/,
  /(?:אשריין|שריינתי|לשריין)\s*(?:לך|עבורך|מקום)?/,
  /ההרשמה\s+הושלמה/,
  /שמרתי\s+לך\s+מקום/,
  /יש\s+מקום\s+פנוי\s+(?:באימון|לשעה)/,
];

export function enforceBotOutputPolicy(
  rawReply: string,
  resolved: ResolvedTurnContext
): string {
  let reply = rawReply.trim();

  reply = reply
    .replace(/מועדון\s+ה?כושר/g, 'הסטודיו')
    .replace(/חדר\s+ה?כושר/g, 'הסטודיו')
    .replace(/במועדון/g, 'בסטודיו')
    .replace(/למועדון/g, 'לסטודיו');

  if (!resolved.allowGreeting) {
    reply = reply
      .replace(
        /^(?:היי+|שלום|אהלן|הלו|ברוך\s+הבא|נעים\s+מאוד)[!.,\s😊👋💪🏋️‍♂️😄]*\s*/u,
        ''
      )
      .trim();
    if (!reply) {
      reply = rawReply.trim();
    }
  }

  const FORBIDDEN_WALK_IN_PATTERNS: RegExp[] = [
    /פשוט\s+מגיעים/,
    /פשוט\s+תגיע(?:י|ו)?/,
    /פשוט\s+לבוא/,
    /מגיעים\s+ומזיעים/,
    /אימון\s+ניסיון\s+(?:ב)?חינם/,
    /הניסיון\s+(?:הוא\s+)?חינם/,
    /ניסיון\s+ללא\s+עלות/,
  ];

  if (FORBIDDEN_WALK_IN_PATTERNS.some((re) => re.test(reply))) {
    if (resolved.isExistingMember) {
      return 'מהודעה כאן אני לא משריין מקום בפועל — תיאום אימון נעשה מול צוות הסטודיו. רוצה לבדוק איזה אימונים יש ביום שנוח לך?';
    }
    return 'בשמחה! 😊 אם זו הפעם הראשונה שלך אצלנו, אפשר להתחיל עם אימון ניסיון בעלות של 50 ₪. רוצה שאסביר לך קצת איך זה עובד?';
  }

  // HARD GUARDRAIL: Never let Gemini claim a human transfer happened if real handoff was NOT executed!
  const FORBIDDEN_FALSE_HANDOFF_PATTERNS: RegExp[] = [
    /(?<!שא|תרצה\s+ש)מעביר(?:ה)?\s+(?:אותך|את\s+הפנייה)/,
    /(?<!שא|אם\s+)העברתי\s+(?:אותך|את\s+הפנייה|את\s+הבקשה)/,
    /הועברת\s+(?:ל|אל)/,
    /הצוות\s+(?:שלנו\s+)?כבר\s+(?:קיבל|ראה|יראה|מטפל)/,
    /כבר\s+קיבל\s+את\s+ההודעה/,
    /הפנייה\s+(?:שלך\s+)?הועברה/,
  ];

  if (FORBIDDEN_FALSE_HANDOFF_PATTERNS.some((re) => re.test(reply))) {
    return 'כדי שאעביר אותך באמת לנציג אנושי מהצוות שלנו, פשוט כתוב לי "נציג" ואטפל בהעברה מיד 😊';
  }

  const violatesBookingBan = FORBIDDEN_BOOKING_PATTERNS.some((re) => re.test(reply));
  if (violatesBookingBan) {
    if (resolved.resolvedClassItem) {
      const { name, day, time } = resolved.resolvedClassItem;
      return `מדובר ב${name} ב${day} בשעה ${time}. כדי לתאם הגעה ולבדוק מקום, צריך לדבר עם נציג שלנו — תרצה שאעביר אליו את הבקשה?`;
    }
    if (resolved.isExistingMember) {
      return 'תיאום אימון ובדיקת מקום נעשים מול נציג אנושי של הסטודיו. תרצה שאעביר אליו את הפנייה שלך?';
    }
    return 'בשמחה! 😊 אם זו הפעם הראשונה שלך אצלנו, אפשר להתחיל עם אימון ניסיון בעלות של 50 ₪ (תיאום מקום בפועל נעשה מול נציג אנושי). רוצה שאסביר לך קצת איך זה עובד?';
  }

  if (resolved.resolvedClassItem) {
    const { name, day, time } = resolved.resolvedClassItem;
    const hourNoZero = String(Number(time.split(':')[0]));
    const mentionsTime =
      reply.includes(time) ||
      new RegExp(`(?:^|\\D)${hourNoZero}(?::\\d{2}|\\D|$)`).test(reply);
    if (!mentionsTime) {
      return `מדובר ב${name} ב${day} בשעה ${time}. תיאום הגעה ובדיקת מקום מתבצעים מול נציג שלנו — תרצה שאעביר אליו את הבקשה?`;
    }
  }

  return reply;
}

const MISSING_FACT_PATTERN =
  /(?:חניה|מקלחת|מקלחות|מלתחות|לוקרים|מזגן|ביטול|לבטל|הקפאה|להקפיא|החזר|זיכוי|חשבונית|הנחה|הנחות|סטודנט|חייל|מילואים|מאמן\s+אישי|פציעה|כאב|הריון|לידה|ניתוח|רפואי)/i;

/**
 * Natural, context-aware fallback used ONLY if Gemini is unreachable / 429 / missing key.
 * NEVER sends the old robotic "אני בודק את הפרטים מול הצוות שלנו..." line on general chat!
 */
export function buildSafeContextualFallback(
  resolved: ResolvedTurnContext,
  latestIncomingText = ''
): { reply: string; questionType: ConversationQuestionType | null } {
  const clean = latestIncomingText.trim();

  if (resolved.resolvedClassItem) {
    const { name, day, time } = resolved.resolvedClassItem;
    return {
      reply: `מדובר ב${name} ב${day} בשעה ${time}. תיאום מקום נעשה מול נציג אנושי של הסטודיו — תרצה שאעביר אליו את הבקשה שלך?`,
      questionType: 'explicit_handoff',
    };
  }

  if (resolved.isLocationTopic) {
    return {
      reply: `אנחנו ב${STUDIO_LOCATION.streetAndNumber}, ${STUDIO_LOCATION.city} 📍 הנה קישור לניווט: ${STUDIO_LOCATION.googleMapsUrl}`,
      questionType: 'general',
    };
  }

  if (resolved.isExistingMember && resolved.isTrialOrBooking) {
    return {
      reply:
        'איזה כיף שאתה ממשיך להתאמן אצלנו! מהודעה כאן אני לא משריין מקום בפועל — אם תרצה לבדוק לוח אימונים אני כאן, ואם צריך תיאום מול צוות הסטודיו רק תגיד ואעביר לנציג אנושי.',
      questionType: 'schedule_day',
    };
  }

  if (resolved.isTrialOrBooking && !resolved.isExistingMember && !resolved.isPricingTopic) {
    const msg =
      'בשמחה! 😊 אם זו הפעם הראשונה שלך אצלנו, אפשר להתחיל עם אימון ניסיון בעלות של 50 ₪. רוצה שאסביר לך קצת איך זה עובד?';
    return {
      reply: resolved.allowGreeting ? msg : msg,
      questionType: 'trial_offer',
    };
  }

  // Only offer a human rep when the customer genuinely asked about missing factual studio info
  if (MISSING_FACT_PATTERN.test(clean)) {
    const msg =
      'את הפרט הזה אין לי כאן מולי במדויק ואני לא רוצה להמציא לך 😄 תרצה שאעביר את השאלה לנציג אנושי שלנו שייתן לך תשובה מדויקת?';
    return {
      reply: resolved.allowGreeting ? `היי! ${msg}` : msg,
      questionType: 'explicit_handoff',
    };
  }

  if (resolved.isPricingTopic) {
    const msg =
      'כדי שאענה לך מדויק — אתה מתעניין במנוי חודשי (410 ₪), תלת-חודשי (385 ₪), חצי-שנתי (360 ₪), שנתי (335 ₪), כרטיסיית 10 כניסות (450 ₪) או אימון ניסיון (50 ₪)?';
    return {
      reply: resolved.allowGreeting ? `היי! ${msg}` : msg,
      questionType: 'pricing_menu',
    };
  }

  if (resolved.isScheduleTopic) {
    const msg =
      'על איזה יום או סוג אימון בא לך לבדוק (למשל כוח, פונקציונלי, פילאטיס או קיקבוקס)? ואשלח לך את השעות המדויקות!';
    return {
      reply: resolved.allowGreeting ? `היי! ${msg}` : msg,
      questionType: 'schedule_day',
    };
  }

  // Warm, conversational fallback for small talk / general unmatched messages (NO auto-takeover!)
  const generic =
    'קלטתי אותך לגמרי 😄 תן לי עוד רגע של הקשר — בא לך לדבר על אימון שמתאים לך, לשמוע על המסלולים, או סתם לשאול משהו על הסטודיו?';
  return {
    reply: resolved.allowGreeting ? `היי! ${generic}` : generic,
    questionType: 'small_talk',
  };
}

function isRateLimitError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Rate limit')
  );
}

function isNonRetryableError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    msg.includes('400') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('404') ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('AbortError') ||
    isRateLimitError(error)
  );
}

function raceWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  controller: AbortController
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('AbortError: aborted'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      controller.signal.removeEventListener('abort', onAbort);
      controller.abort();
      reject(new Error(`GEMINI_TIMEOUT_${timeoutMs}ms`));
    }, timeoutMs);

    if (controller.signal.aborted) {
      onAbort();
      return;
    }
    controller.signal.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

export async function transcribeVoiceMessage(
  audioBuffer: Buffer,
  rawMimeType: string | null | undefined,
  conversationId: string
): Promise<string> {
  if (!isGeminiConfigured()) {
    throw new Error('חיבור Gemini API אינו מוגדר (GEMINI_API_KEY חסר).');
  }
  if (!audioBuffer || audioBuffer.length === 0) {
    throw new Error('קובץ השמע שהתקבל ריק.');
  }

  const mimeType = normalizeAudioMimeType(rawMimeType);
  const audioAi = getAudioClient();
  let lastError: unknown;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    try {
      const interaction = await raceWithTimeout(
        audioAi.interactions.create(
          {
            model: 'gemini-3.5-transcribe',
            input: [
              {
                type: 'audio',
                data: audioBuffer.toString('base64'),
                mime_type: mimeType,
              },
              {
                type: 'text',
                text: 'Transcribe this WhatsApp voice note accurately in its spoken language (Hebrew or English). Output only the spoken words without commentary.',
              },
            ],
            stream: false,
            store: false,
          },
          {
            signal: controller.signal,
            retries: { strategy: 'none' },
            timeout_ms: VOICE_TRANSCRIBE_TIMEOUT_MS,
          }
        ),
        VOICE_TRANSCRIBE_TIMEOUT_MS,
        controller
      );

      const transcript = interaction.output_text?.trim();
      if (!transcript) {
        throw new Error('התמלול החזיר טקסט ריק.');
      }
      return transcript;
    } catch (error: unknown) {
      lastError = error;
      if (isNonRetryableError(error) || attempt >= 2) {
        break;
      }
    }
  }

  const message =
    lastError instanceof Error ? lastError.message : 'שגיאה בתמלול ההודעה הקולית';
  logActivity({
    category: 'error',
    level: 'error',
    title: 'כשל בתמלול הודעה קולית ב-Gemini',
    details: message,
    conversationId,
  });
  throw new Error(message);
}

export interface GenerateReplyResult {
  reply: string;
  modelUsed: string;
  isFallback: boolean;
  retryCount: number;
  questionType?: ConversationQuestionType | null;
  errorDetail?: string;
}

export async function generateTrainerBotReply(params: {
  conversationId: string;
  latestIncomingText: string;
  resolved: ResolvedTurnContext;
  currentMessageId?: string;
  signal?: AbortSignal;
}): Promise<GenerateReplyResult> {
  if (!isGeminiConfigured()) {
    const errMsg = 'חיבור Gemini API אינו מוגדר (GEMINI_API_KEY חסר).';
    recordGeminiFailureForHealth(errMsg);
    logActivity({
      category: 'error',
      level: 'error',
      title: 'שגיאה ביצירת תגובת AI',
      details: errMsg,
      conversationId: params.conversationId,
    });
    const fb = buildSafeContextualFallback(params.resolved, params.latestIncomingText);
    return {
      reply: fb.reply,
      questionType: fb.questionType,
      modelUsed: 'contextual_fallback',
      isFallback: true,
      retryCount: 0,
      errorDetail: errMsg,
    };
  }

  if (runtimeCache.isModelInCooldown(PRIMARY_TEXT_MODEL)) {
    const errMsg = `מגבלת קצב/מכסה זמנית פעילה במודל ${PRIMARY_TEXT_MODEL} (429 Cooldown).`;
    logActivity({
      category: 'error',
      level: 'warning',
      title: 'מעבר לתשובת גיבוי שיחתית זמנית עקב מגבלת API ב-Gemini',
      details: errMsg,
      conversationId: params.conversationId,
    });
    const fb = buildSafeContextualFallback(params.resolved, params.latestIncomingText);
    return {
      reply: fb.reply,
      questionType: fb.questionType,
      modelUsed: 'contextual_fallback_429_cache',
      isFallback: true,
      retryCount: 0,
      errorDetail: errMsg,
    };
  }

  const settings = getBotSettings();
  const focusedKnowledge = buildFocusedBusinessKnowledge({
    topic: params.resolved.nextState.currentTopic,
    activeDay: params.resolved.nextState.activeDay,
    settings,
  });

  const systemInstruction = buildCompactSystemInstruction({
    botName: settings.botName,
    resolved: params.resolved,
    focusedKnowledge,
  });

  const history = getRecentMessagesForContext(params.conversationId, 10);
  const promptInput = formatCompactConversationInput(
    history,
    params.latestIncomingText,
    params.currentMessageId
  );

  const ai = getTextClient();
  const deadlineAt = Date.now() + HARD_GEMINI_BUDGET_MS;
  let lastError: unknown;
  let retryCount = 0;

  for (let attempt = 1; attempt <= 2; attempt++) {
    if (params.signal?.aborted) {
      throw new Error('הפנייה בוטלה עקב הודעה חדשה או השתלטות נציג.');
    }

    const remainingMs = deadlineAt - Date.now();
    if (remainingMs < 500) {
      break;
    }

    const attemptController = new AbortController();
    const onExternalAbort = () => attemptController.abort();
    if (params.signal) {
      params.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const interaction = await raceWithTimeout(
        ai.interactions.create(
          {
            model: PRIMARY_TEXT_MODEL,
            input: promptInput,
            system_instruction: systemInstruction,
            generation_config: {
              thinking_level: 'minimal',
              max_output_tokens: 180,
              temperature: 0.6,
            },
            stream: false,
            store: false,
          },
          {
            signal: attemptController.signal,
            retries: { strategy: 'none' },
            timeout_ms: remainingMs,
          }
        ),
        remainingMs,
        attemptController
      );

      const rawReply = interaction.output_text?.trim();
      if (!rawReply) {
        throw new Error('המודל החזיר תגובה ריקה.');
      }

      recordGeminiSuccessForHealth();
      const reply = enforceBotOutputPolicy(rawReply, params.resolved);
      return {
        reply,
        modelUsed: PRIMARY_TEXT_MODEL,
        isFallback: false,
        retryCount,
      };
    } catch (error: unknown) {
      lastError = error;
      if (params.signal?.aborted) {
        throw new Error('הפנייה בוטלה עקב הודעה חדשה או השתלטות נציג.');
      }

      if (isRateLimitError(error)) {
        runtimeCache.markModelRateLimited(PRIMARY_TEXT_MODEL, 20000);
        break;
      }

      if (isNonRetryableError(error)) {
        break;
      }

      const timeLeft = deadlineAt - Date.now();
      if (attempt === 1 && timeLeft >= 1100 && !String(error).includes('GEMINI_TIMEOUT')) {
        retryCount += 1;
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }
      break;
    } finally {
      params.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  const message =
    lastError instanceof Error ? lastError.message : 'שגיאה לא צפויה מול Gemini API';

  recordGeminiFailureForHealth(message);

  logActivity({
    category: 'error',
    level: 'error',
    title: 'כשל או חריגת זמן בקריאה ל-Gemini API — הופעלה תשובת גיבוי שיחתית',
    details: message,
    conversationId: params.conversationId,
  });

  const fb = buildSafeContextualFallback(params.resolved, params.latestIncomingText);
  return {
    reply: fb.reply,
    questionType: fb.questionType,
    modelUsed: PRIMARY_TEXT_MODEL,
    isFallback: true,
    retryCount,
    errorDetail: message,
  };
}
