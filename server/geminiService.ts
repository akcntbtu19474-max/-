import { GoogleGenAI } from '@google/genai';
import { isGeminiConfigured } from './config.ts';
import {
  getBotSettings,
  getRecentMessagesForContext,
  logActivity,
} from './db.ts';
import type { BotSettings, ChatMessage } from '../shared/types.ts';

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
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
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
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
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

function buildSystemInstruction(settings: BotSettings): string {
  const botName = settings.botName.trim() || 'עוזר הכושר של הסטודיו';
  const sections: string[] = [
    `אתה ${botName}, עוזר WhatsApp אוטומטי של עסק בתחום הכושר והאימונים.`,
    'ענה תמיד בעברית טבעית, ברורה, תמציתית ומותאמת להודעת WhatsApp (ללא כותרות מסורבלות או טקסט ארוך מדי).',
    'אל תמציא מחירים, שעות פעילות או שירותים שלא הופיעו במידע העסקי. אם פרט חסר, הצע למתאמן להשאיר פרטים או להמתין למענה מאמן אנושי.',
  ];

  if (settings.personality.trim()) {
    sections.push(`אישיות וסגנון דיבור:\n${settings.personality.trim()}`);
  }
  if (settings.systemInstructions.trim()) {
    sections.push(`הוראות קבועות מהמאמן:\n${settings.systemInstructions.trim()}`);
  }
  if (settings.businessInfo.trim()) {
    sections.push(`מידע עסקי על הסטודיו / האימונים:\n${settings.businessInfo.trim()}`);
  }
  if (settings.pricingInfo.trim()) {
    sections.push(`מחירון וחבילות אימון:\n${settings.pricingInfo.trim()}`);
  }
  if (settings.workingHours.trim()) {
    sections.push(`שעות פעילות:\n${settings.workingHours.trim()}`);
  }

  return sections.join('\n\n');
}

function formatConversationInput(
  history: ChatMessage[],
  latestIncomingText: string,
  currentMessageId?: string
): string {
  const prior = history.filter((m) => {
    if (!m.content.trim()) return false;
    if (currentMessageId && m.id === currentMessageId) return false;
    return true;
  });

  const relevantHistory = currentMessageId ? prior : prior.slice(0, -1);

  if (relevantHistory.length === 0) {
    return latestIncomingText;
  }

  const contextLines = relevantHistory.map((msg) => {
    const speaker =
      msg.senderType === 'trainee'
        ? 'מתאמן'
        : msg.senderType === 'trainer'
          ? 'מאמן (ידני)'
          : 'בוט';
    return `${speaker}: ${msg.content}`;
  });

  return [
    'היסטוריית השיחה האחרונה:',
    ...contextLines,
    '',
    `הודעה חדשה מהמתאמן: ${latestIncomingText}`,
  ].join('\n');
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Rate limit');
}

function isNonRetryableClientError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    msg.includes('400') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('404') ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    isRateLimitError(error)
  );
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
  const maxAttempts = 2;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const interaction = await audioAi.interactions.create({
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
        store: false,
      });

      const transcript = interaction.output_text?.trim();
      if (!transcript) {
        throw new Error('התמלול החזיר טקסט ריק.');
      }
      return transcript;
    } catch (error: unknown) {
      lastError = error;
      if (isNonRetryableClientError(error) || attempt >= maxAttempts) {
        break;
      }
      await sleep(500);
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

export async function generateTrainerBotReply(
  conversationId: string,
  latestIncomingText: string,
  currentMessageId?: string
): Promise<string> {
  if (!isGeminiConfigured()) {
    const err = new Error('חיבור Gemini API אינו מוגדר (GEMINI_API_KEY חסר).');
    logActivity({
      category: 'error',
      level: 'error',
      title: 'שגיאה ביצירת תגובת AI',
      details: err.message,
      conversationId,
    });
    throw err;
  }

  const settings = getBotSettings();
  const systemInstruction = buildSystemInstruction(settings);
  const history = getRecentMessagesForContext(conversationId, 16);
  const promptInput = formatConversationInput(
    history,
    latestIncomingText,
    currentMessageId
  );

  const ai = getTextClient();
  const candidateModels = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
  let lastError: unknown;

  for (const model of candidateModels) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const interaction = await ai.interactions.create({
          model,
          input: promptInput,
          system_instruction: systemInstruction,
          ...(model === 'gemini-4-hydrogen'
            ? { generation_config: { thinking_level: 'low' as const } }
            : {}),
          store: false,
        });

        const reply = interaction.output_text?.trim();
        if (!reply) {
          throw new Error('המודל החזיר תגובה ריקה.');
        }
        return reply;
      } catch (error: unknown) {
        lastError = error;
        if (isRateLimitError(error)) {
          // Move immediately to fallback model if primary model hits quota/rate limit
          break;
        }
        if (isNonRetryableClientError(error) || attempt >= 2) {
          const message =
            error instanceof Error ? error.message : 'שגיאה לא צפויה מול Gemini API';
          logActivity({
            category: 'error',
            level: 'error',
            title: 'כשל בקריאה ל-Gemini API',
            details: message,
            conversationId,
          });
          throw new Error(message);
        }
        await sleep(500);
      }
    }
  }

  const message =
    lastError instanceof Error ? lastError.message : 'שגיאה לא צפויה מול Gemini API';
  logActivity({
    category: 'error',
    level: 'error',
    title: 'כשל בקריאה ל-Gemini API',
    details: message,
    conversationId,
  });
  throw new Error(message);
}
