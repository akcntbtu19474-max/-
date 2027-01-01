import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ConversationStateRecord } from '../shared/types.ts';
import type { ResolvedTurnContext } from './conversationState.ts';

export const SCHEDULE_IMAGE_RELATIVE_PATH = 'public/assets/aistudio/58241_7ad08cc9.jpg';
export const SCHEDULE_IMAGE_FALLBACK_DIST_PATH = 'dist/assets/aistudio/58241_7ad08cc9.jpg';
export const SCHEDULE_IMAGE_DEDUP_WINDOW_MS = 90_000;

export interface ScheduleImageAsset {
  buffer: Buffer;
  mimetype: 'image/jpeg' | 'image/png' | 'image/webp';
  fileName: string;
  filePath: string;
  sizeBytes: number;
  sha256: string;
}

let cachedAsset: ScheduleImageAsset | null = null;

/**
 * Detects actual image MIME type from binary magic bytes so the original
 * untouched attachment is always sent with accurate metadata.
 */
export function detectImageMimeType(buffer: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  return 'image/jpeg';
}

export function resolveScheduleImagePath(cwd: string = process.cwd()): string {
  const primary = path.resolve(cwd, SCHEDULE_IMAGE_RELATIVE_PATH);
  if (fs.existsSync(primary)) return primary;
  const distFallback = path.resolve(cwd, SCHEDULE_IMAGE_FALLBACK_DIST_PATH);
  if (fs.existsSync(distFallback)) return distFallback;
  return primary;
}

export function loadScheduleImageAsset(options?: { bypassCache?: boolean }): ScheduleImageAsset {
  if (cachedAsset && !options?.bypassCache) {
    return cachedAsset;
  }
  const filePath = resolveScheduleImagePath();
  if (!fs.existsSync(filePath)) {
    throw new Error(`Schedule image asset not found at ${filePath}`);
  }
  const buffer = fs.readFileSync(filePath);
  if (buffer.length === 0) {
    throw new Error(`Schedule image asset is empty at ${filePath}`);
  }
  const mimetype = detectImageMimeType(buffer);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const asset: ScheduleImageAsset = {
    buffer,
    mimetype,
    fileName: path.basename(filePath),
    filePath,
    sizeBytes: buffer.length,
    sha256,
  };
  if (!options?.bypassCache) {
    cachedAsset = asset;
  }
  return asset;
}

export const SCHEDULE_IMAGE_GENERAL_CAPTIONS = [
  'בטח! 😊 הנה מערכת האימונים השבועית שלנו.',
  'הנה המערכת השבועית של No Limits 💪',
  'מצרף לך את מערכת האימונים כדי שתוכל לראות את כל הימים והשעות.',
  'בכיף! הנה הלו״ז השבועי המלא של הסטודיו.',
] as const;

export const SCHEDULE_IMAGE_ACCOMPANY_CAPTIONS = [
  'מצרף גם את התמונה של מערכת האימונים המלאה לשבוע.',
  'כדי שיהיה לך נוח לראות את כל השבוע, הנה גם תמונת הלו״ז המלא.',
  'הנה גם מערכת האימונים השבועית המלאה שלנו 💪',
] as const;

export function pickScheduleImageCaption(params: {
  seed: number;
  accompanyingTextReply: boolean;
  lastBotReplies?: string[];
}): string {
  const pool = params.accompanyingTextReply
    ? SCHEDULE_IMAGE_ACCOMPANY_CAPTIONS
    : SCHEDULE_IMAGE_GENERAL_CAPTIONS;
  const recent = (params.lastBotReplies ?? []).slice(-3);
  const startIdx = Math.abs(Math.floor(params.seed)) % pool.length;
  for (let i = 0; i < pool.length; i += 1) {
    const candidate = pool[(startIdx + i) % pool.length];
    if (!recent.some((r) => r.includes(candidate))) {
      return candidate;
    }
  }
  return pool[startIdx];
}

export interface ScheduleImageDecision {
  shouldSend: boolean;
  isExplicitImageRequest: boolean;
  isExplicitRepeatRequest: boolean;
  reason: string;
}

const EXPLICIT_IMAGE_REQUEST_RE =
  /(?:תמונה|צילום|תצלום|פלייר|פוסטר|קובץ|תראה\s+לי|תראו\s+לי|לראות)\s+(?:של\s+|את\s+)?(?:ה)?(?:מערכת|מעקרת|מעכרת|לו["״']?ז|לוח|אימונים)|(?:תשלח(?:ו|י)?|שלח(?:ו|י)?)\s+(?:לי\s+)?(?:תמונה\s+של\s+|את\s+)?(?:ה)?(?:מערכת|מעקרת|מעכרת|לו["״']?ז|לוח\s+(?:ה?שעות|ה?אימונים|שבועי))/i;

const EXPLICIT_REPEAT_REQUEST_RE =
  /(?:שוב|עוד\s+פעם|מחדש|לא\s+קיבלתי|לא\s+נשלח|לא\s+עלה|לא\s+נפתח|לא\s+רואה|תמונה\s+שוב|שלח(?:ו|י)?\s+שוב|תשלח(?:ו|י)?\s+שוב)/i;

const STRONG_SCHEDULE_PHRASE_RE =
  /(?:מערכת\s+(?:ה)?(?:שעות|אימונים|שבועית)|מעקרת\s+(?:ה)?(?:שעות|אימונים)|מעכרת\s+(?:ה)?(?:שעות|אימונים)|(?:יש\s+)?לו["״']?ז(?:\s+(?:אימונים|שבועי|של\s+השבוע))?|לוח\s+(?:ה)?(?:אימונים|שעות|שבועי)|מתי\s+יש\s+(?:אימונים|שיעורים|כוח|פונקציונלי|פונציונלי|פילאטיס|פילטיס|טאבאטה|טבטה|קיק\s*בוקס|יוגה|עיצוב|open\s*gym)|איז[הו]\s+אימונים\s+יש(?:\s+השבוע|\s+ביום|\s+היום|\s+מחר)?|באילו\s+ימים\s+יש\s+(?:אימונים|שיעורים)|מתי\s+מתקיימים\s+ה?(?:שיעורים|אימונים)|שעות\s+(?:ה)?פעילות\s+(?:של\s+)?(?:ה)?אימונים|תראה\s+לי\s+את\s+(?:ה)?(?:מערכת|לו["״']?ז)|מה\s+יש\s+ביום\s+(?:ראשון|שני|שלישי|רביעי|חמישי|שישי))/i;

const YOGA_OR_CLASS_TYPO_RE =
  /(?:יוגה|yoga|פונציונלי|פנקציונלי|פילטיס|קיקבוכס|קיק\s*בוקס|טבטה|טאבאטה|כוח\s+תחנות|עיצוב\s+ישבן|open\s*gym)/i;

/**
 * Decides whether the weekly training schedule image should be attached/sent for this turn.
 * Strictly avoids sending for pricing-only, location-only, girls' fitness, personal training,
 * health/injury, existing-member admin actions, opt-out, or excluded schedule topics.
 */
export function detectScheduleImageRequest(params: {
  userText: string;
  resolved: ResolvedTurnContext;
  fastReplyIntent?: string | null;
}): ScheduleImageDecision {
  const { userText, resolved, fastReplyIntent } = params;
  const clean = userText.replace(/[״"]/g, '"').trim();
  if (!clean) {
    return { shouldSend: false, isExplicitImageRequest: false, isExplicitRepeatRequest: false, reason: 'empty' };
  }

  // Hard exclusions: never interrupt safety, handoff, girls' fitness, PT, existing member admin, or exclusions
  if (
    resolved.isOptOutRequested ||
    resolved.nextState.optOutRequested ||
    resolved.isPersonalTrainingHandoff ||
    resolved.explicitHandoffRequested ||
    resolved.handoffConfirmedNow ||
    resolved.isGirlsFitnessTopic ||
    resolved.nextState.activeServiceContext === 'girls_fitness' ||
    resolved.nextState.activeServiceContext === 'personal_training' ||
    resolved.healthPainLevel !== 'none' ||
    resolved.isPromptInjectionSuspected ||
    resolved.isClosingOrDecline ||
    resolved.existingServiceTopic ||
    resolved.privacyRequest ||
    resolved.topicExclusions.excludeSchedule
  ) {
    return { shouldSend: false, isExplicitImageRequest: false, isExplicitRepeatRequest: false, reason: 'excluded_context' };
  }

  const isExplicitImageRequest = EXPLICIT_IMAGE_REQUEST_RE.test(clean);
  const isExplicitRepeatRequest =
    isExplicitImageRequest && EXPLICIT_REPEAT_REQUEST_RE.test(clean) ||
    (EXPLICIT_REPEAT_REQUEST_RE.test(clean) && /(?:מערכת|לו["״']?ז|לוח|תמונה)/i.test(clean));

  const isScheduleIntent =
    fastReplyIntent === 'full_schedule' ||
    fastReplyIntent === 'single_day_schedule' ||
    fastReplyIntent === 'class_type_schedule' ||
    fastReplyIntent === 'time_of_day_schedule' ||
    resolved.isScheduleTopic;

  const isStrongPhrase = STRONG_SCHEDULE_PHRASE_RE.test(clean);
  const isClassQuestion =
    YOGA_OR_CLASS_TYPO_RE.test(clean) &&
    !/(?:מה\s+המחיר|כמה\s+עולה|איפה\s+אתם|מה\s+הכתובת)/i.test(clean);

  // Follow-up asking specifically for the image/schedule right after a schedule turn
  const isScheduleFollowUpImage =
    resolved.prevTopic === 'schedule' &&
    /(?:יש\s+תמונה|אפשר\s+תמונה|שלח\s+תמונה|תשלח\s+תמונה|תראה\s+לי|שלח\s+לי)/i.test(clean);

  // Pure price or location-only guard
  const isPurePricingOrLocation =
    (resolved.isPricingTopic || resolved.isLocationTopic) &&
    !isExplicitImageRequest &&
    !isStrongPhrase &&
    !resolved.isScheduleTopic;

  if (isPurePricingOrLocation) {
    return { shouldSend: false, isExplicitImageRequest: false, isExplicitRepeatRequest: false, reason: 'pricing_or_location_only' };
  }

  if (isExplicitImageRequest || isStrongPhrase || isScheduleIntent || isClassQuestion || isScheduleFollowUpImage) {
    return {
      shouldSend: true,
      isExplicitImageRequest,
      isExplicitRepeatRequest,
      reason: isExplicitImageRequest
        ? 'explicit_image_request'
        : isStrongPhrase
          ? 'strong_schedule_phrase'
          : isScheduleFollowUpImage
            ? 'schedule_followup_image'
            : isClassQuestion
              ? 'class_type_query'
              : 'schedule_intent',
    };
  }

  return { shouldSend: false, isExplicitImageRequest: false, isExplicitRepeatRequest: false, reason: 'not_schedule' };
}

/**
 * Checks durable conversation state to prevent duplicate sends from retries,
 * parallel processing, or rapid consecutive schedule messages.
 * Allows re-sending whenever the customer explicitly requests the image again.
 */
export function shouldSkipScheduleImageForDedup(params: {
  state: Pick<ConversationStateRecord, 'lastScheduleImageSentAt' | 'lastScheduleImageMessageId'>;
  inboundMessageId: string | null;
  isExplicitRepeatRequest: boolean;
  isExplicitImageRequest: boolean;
  nowMs?: number;
  windowMs?: number;
}): { skip: boolean; reason: string | null } {
  const nowMs = params.nowMs ?? Date.now();
  const windowMs = params.windowMs ?? SCHEDULE_IMAGE_DEDUP_WINDOW_MS;

  // Same exact inbound message ID NEVER sends twice (retry / duplicate event protection)
  if (
    params.inboundMessageId &&
    params.state.lastScheduleImageMessageId &&
    params.state.lastScheduleImageMessageId === params.inboundMessageId
  ) {
    return { skip: true, reason: 'duplicate_message_id' };
  }

  // Explicit repeat request ("תשלח שוב את התמונה") overrides time-window cooldown
  if (params.isExplicitRepeatRequest) {
    return { skip: false, reason: null };
  }

  if (params.state.lastScheduleImageSentAt) {
    const sentMs = Date.parse(params.state.lastScheduleImageSentAt);
    if (!Number.isNaN(sentMs) && nowMs - sentMs < windowMs) {
      // Allow immediate re-send ONLY if customer explicitly asked for the image AND it wasn't sent within 10s
      if (params.isExplicitImageRequest && nowMs - sentMs >= 10_000) {
        return { skip: false, reason: null };
      }
      return { skip: true, reason: 'recent_duplicate_window' };
    }
  }

  return { skip: false, reason: null };
}

export const SCHEDULE_IMAGE_SEND_FAILURE_NOTICE =
  'לא הצלחתי לשלוח כרגע את תמונת מערכת האימונים בגלל תקלה טכנית זמנית. אפשר לנסות שוב בעוד רגע או לבקש נציג שיעביר לך אותה ישירות.';
