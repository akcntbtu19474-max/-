import crypto from 'node:crypto';
import { reportSystemFault, resolveSystemFault } from './alertService.ts';
import {
  ARBOX_ALLOWED_HOST,
  ARBOX_DEFAULT_BASE_URL,
  getArboxEnvConfig,
  getArboxMembershipEndpointsConfig,
  normalizeArboxApiRootUrl,
  normalizeArboxBaseUrl,
} from './config.ts';
import { normalizePhoneNumber } from './phone.ts';
import {
  countArboxSessions,
  findActiveArboxBooking,
  getStoredArboxConfig,
  listArboxErrorLogs,
  listArboxSessions,
  logActivity,
  logArboxError,
  replaceArboxSessionsForRange,
  updateArboxBookingStatus,
  updateStoredArboxConfig,
  createArboxBookingRequest,
} from './db.ts';
import { eventBus } from './eventBus.ts';
import type {
  ArboxBookingRequestRecord,
  ArboxConfigPublic,
  ArboxConnectionDiagnostics,
  ArboxConnectionStatus,
  ArboxEndpointCheckResult,
  ArboxErrorLogEntry,
  ArboxKeySource,
  ArboxLocationValidationResult,
  ArboxSessionRecord,
  ArboxStatusSummary,
} from '../shared/types.ts';

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RETRIES = 2;
const MIN_REQUEST_SPACING_MS = 250;
const DEFAULT_SYNC_WINDOW_DAYS = 14;
const ISRAEL_TZ = 'Asia/Jerusalem';

const RATE_LIMIT_BASE_BACKOFF_MS = 30_000;
const RATE_LIMIT_MAX_BACKOFF_MS = 15 * 60_000;
const RATE_LIMIT_MAX_RETRY_AFTER_MS = 60 * 60_000;
const RATE_LIMIT_ALERT_COOLDOWN_MS = 30 * 60_000;

/**
 * Parses an HTTP Retry-After header (numeric seconds or HTTP-date).
 * Never truncates valid values down to 5s; caps at RATE_LIMIT_MAX_RETRY_AFTER_MS
 * to prevent infinite waits. Returns null when missing or invalid.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs = Date.now()
): number | null {
  if (!headerValue || typeof headerValue !== 'string') return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.min(Math.round(seconds * 1000), RATE_LIMIT_MAX_RETRY_AFTER_MS);
  }

  const parsedDateMs = Date.parse(trimmed);
  if (!Number.isNaN(parsedDateMs)) {
    const deltaMs = parsedDateMs - nowMs;
    if (deltaMs <= 0) return null;
    return Math.min(Math.round(deltaMs), RATE_LIMIT_MAX_RETRY_AFTER_MS);
  }

  return null;
}

/**
 * Computes how long to wait after HTTP 429:
 * - If a valid Retry-After value is provided, honor it directly (bounded at 60m).
 * - Otherwise apply exponential backoff with jitter (30s -> 60s -> 120s -> ... capped at 15m).
 */
export function computeRateLimitBackoffMs(
  consecutiveRateLimits: number,
  retryAfterMs: number | null,
  rng: () => number = Math.random
): number {
  if (retryAfterMs !== null && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(Math.round(retryAfterMs), RATE_LIMIT_MAX_RETRY_AFTER_MS);
  }
  const exponent = Math.max(0, Math.min(consecutiveRateLimits - 1, 5));
  const raw = Math.min(RATE_LIMIT_BASE_BACKOFF_MS * Math.pow(2, exponent), RATE_LIMIT_MAX_BACKOFF_MS);
  const jitter = 0.85 + Math.max(0, Math.min(1, rng())) * 0.3;
  return Math.min(Math.round(raw * jitter), RATE_LIMIT_MAX_BACKOFF_MS);
}

function formatHebrewCooldownRemaining(remainingMs: number): string {
  const totalSec = Math.max(1, Math.ceil(remainingMs / 1000));
  if (totalSec < 60) {
    return `${totalSec} שניות`;
  }
  const mins = Math.ceil(totalSec / 60);
  return mins === 1 ? 'דקה אחת' : `${mins} דקות`;
}

export const ARBOX_WEBHOOK_NOTE =
  'בתיעוד הרשמי של Arbox API v3 לא מפורסם API עצמאי לרישום Webhooks ישירים (אירועי Webhooks מועברים לרוב דרך Zapier/Make). לכן המערכת משתמשת במנגנון Polling מבוקר מהשרת (ברירת מחדל: כל 5 דקות) + סנכרון ידני. הנתונים אינם מוצגים כ"זמן אמת" אם עברו את סף העדכניות.';

export interface ArboxApiCapabilities {
  scheduleRead: boolean;
  directBooking: boolean;
  customerLookupByPhone: boolean;
  membershipRead: boolean;
  holdsRead: boolean;
  holdReasonsRead: boolean;
  membershipFreezeExecution: boolean;
  membershipUnfreezeExecution: boolean;
  missingEndpoints: string[];
  note: string;
}

/**
 * Strictly validates an Arbox hold_reason_id before any hold-creation write.
 * Rejects empty values, "0", 0, negatives, decimals, and non-ID garbage so we never
 * invent or send a placeholder reason ID to Arbox.
 */
export function isValidHoldReasonId(raw: unknown): boolean {
  if (raw === null || raw === undefined) return false;
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw > 0;
  }
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '0') return false;
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) > 0;
  }
  return false;
}

/**
 * Factual capability matrix reflecting both verified built-in paths and explicitly
 * configured Arbox hold endpoints from environment variables.
 * Never claims or calls unverified endpoints unless explicitly configured.
 * Note: Automatic freeze creation REQUIRES both ARBOX_HOLDS_CREATE_PATH and a verified
 * ARBOX_HOLD_REASONS_PATH (because Arbox requires a valid hold_reason_id). Unfreezing
 * remains completely independent of hold reasons.
 */
export function getArboxApiCapabilities(): ArboxApiCapabilities {
  const ep = getArboxMembershipEndpointsConfig();
  const missingEndpoints: string[] = [];
  if (!ep.holdsListPath) missingEndpoints.push('ARBOX_HOLDS_LIST_PATH');
  if (!ep.holdsCreatePath) missingEndpoints.push('ARBOX_HOLDS_CREATE_PATH');
  if (!ep.holdsCancelPath) missingEndpoints.push('ARBOX_HOLDS_CANCEL_PATH');
  if (!ep.holdReasonsPath) missingEndpoints.push('ARBOX_HOLD_REASONS_PATH');

  const holdsRead = Boolean(ep.holdsListPath);
  const holdReasonsRead = Boolean(ep.holdReasonsPath);
  // Creating a hold requires a valid hold_reason_id from a verified hold reasons source
  const membershipFreezeExecution = Boolean(ep.holdsCreatePath && ep.holdReasonsPath);
  // Cancelling a hold (unfreeze) is completely independent of hold reasons
  const membershipUnfreezeExecution = Boolean(ep.holdsCancelPath);

  const note =
    membershipFreezeExecution && membershipUnfreezeExecution && holdsRead
      ? 'אינטגרציית Arbox מוגדרת לקריאת מנויים (/v1/users/memberships), חיפוש לקוחות (/v3/users/searchUser), סיבות הקפאה ולביצוע ואימות הקפאה והחזרת מנויים.'
      : membershipUnfreezeExecution && ep.holdsCreatePath && !holdReasonsRead
        ? 'נתיב החזרת מנוי מהקפאה מוגדר וזמין ללא תלות בסיבות הקפאה. יצירת הקפאה אוטומטית חסומה עד להגדרה של נתיב מאומת לסיבות הקפאה (ARBOX_HOLD_REASONS_PATH) — אישורי הקפאה יעברו להשלמה ידנית בטוחה ב-Arbox.'
        : 'חיפוש מתאמנים לפי טלפון (/v3/users/searchUser) וקריאת מנויים (/v1/users/memberships) זמינים. נתיבי הקפאות (רשימה/יצירה/ביטול/סיבות הקפאה) ממתינים להגדרה מפורשת במשתני הסביבה מתוך תיעוד ה-Swagger של Arbox — עד אז אישורי מנהל יישמרו לביצוע ידני בטוח ללא ניחוש כתובות.';

  return {
    scheduleRead: true,
    directBooking: true,
    customerLookupByPhone: Boolean(ep.searchUserPath),
    membershipRead: Boolean(ep.membershipsPath),
    holdsRead,
    holdReasonsRead,
    membershipFreezeExecution,
    membershipUnfreezeExecution,
    missingEndpoints,
    note,
  };
}

export interface ArboxCustomerRecord {
  userId: string;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  rawStatus: string | null;
}

export type ArboxOperationErrorKind =
  | 'pending_setup'
  | 'auth_error'
  | 'rate_limit'
  | 'validation'
  | 'not_found'
  | 'server_error'
  | 'timeout'
  | 'network'
  | 'empty_body'
  | 'invalid_response'
  | 'endpoint_not_configured';

export interface ArboxCustomerLookupResult {
  status: 'found' | 'not_found' | 'ambiguous_multiple' | 'error';
  customers: ArboxCustomerRecord[];
  errorKind?: ArboxOperationErrorKind;
  httpStatus?: number | null;
  errorMessage?: string;
}

export type ArboxMembershipStatus =
  | 'active'
  | 'frozen'
  | 'cancelled'
  | 'expired'
  | 'pending'
  | 'unknown';

export interface ArboxMembershipRecord {
  membershipUserId: string;
  userId: string;
  label: string;
  status: ArboxMembershipStatus;
  rawStatus: string | null;
  startDate: string | null;
  endDate: string | null;
  locationId: string | null;
  isFrozen: boolean;
}

export type ArboxHoldStatus = 'active' | 'scheduled' | 'cancelled' | 'completed' | 'unknown';

export interface ArboxMembershipHoldRecord {
  membershipHoldId: string;
  membershipUserId: string;
  holdStartDate: string | null;
  holdEndDate: string | null;
  holdReasonId: string | null;
  comment: string | null;
  status: ArboxHoldStatus;
  rawStatus: string | null;
}

export interface ArboxHoldReasonRecord {
  id: string;
  label: string;
  active: boolean;
}

export interface ArboxMembershipOperationResult<T> {
  ok: boolean;
  data?: T;
  httpStatus?: number | null;
  errorKind?: ArboxOperationErrorKind;
  errorMessage?: string;
  sanitizedResponse?: string | null;
  ambiguousTimeout?: boolean;
}

function keyFingerprint(key: string | null | undefined): string | null {
  const trimmed = key?.trim();
  if (!trimmed) return null;
  return crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 16);
}

const DELETED_OR_INACTIVE_STATUS_RE = /^(?:deleted|removed|inactive|archived|disabled|hidden|draft|void)$/i;
const CANCELLED_STATUS_RE = /^(?:cancelled|canceled)$/i;

export function isArboxSessionCancelled(status: string | null | undefined): boolean {
  if (!status) return false;
  return CANCELLED_STATUS_RE.test(status.trim());
}

export function isArboxSessionDeletedOrInactive(status: string | null | undefined): boolean {
  if (!status) return false;
  return DELETED_OR_INACTIVE_STATUS_RE.test(status.trim());
}

type FetchLike = typeof fetch;

const ARBOX_DIAGNOSTIC_PROBE_EMAIL = 'no-limits-probe@example.invalid';

interface ArboxApiResponse<T = unknown> {
  statusCode?: number;
  results_count?: number;
  resultsCount?: number;
  data?: T;
  extra?: Record<string, unknown>;
}

export class ArboxApiError extends Error {
  readonly statusCode: number | null;
  readonly kind: ArboxOperationErrorKind;

  constructor(
    message: string,
    kind: ArboxApiError['kind'],
    statusCode: number | null = null
  ) {
    super(message);
    this.name = 'ArboxApiError';
    this.kind = kind;
    this.statusCode = statusCode;
  }
}

function extractLocationIds(data: unknown): string[] {
  const arr = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { locations?: unknown[] }).locations)
      ? (data as { locations: unknown[] }).locations
      : [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawId = rec.id ?? rec.location_id ?? rec.branch_id ?? rec.club_location_id ?? rec.locationId;
    if (rawId === undefined || rawId === null) continue;
    const strId = String(rawId).trim();
    if (!strId || seen.has(strId)) continue;
    seen.add(strId);
    ids.push(strId);
  }
  return ids;
}

function extractResultsCount(res: ArboxApiResponse<unknown>): number | null {
  if (typeof res.results_count === 'number' && Number.isFinite(res.results_count)) {
    return res.results_count;
  }
  if (typeof res.resultsCount === 'number' && Number.isFinite(res.resultsCount)) {
    return res.resultsCount;
  }
  if (Array.isArray(res.data)) {
    return res.data.length;
  }
  return null;
}

function sanitizeErrorText(raw: string, activeKey?: string | null): string {
  let clean = raw
    .replace(/\s+/g, ' ')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/(api[_-]?key|token|secret)\s*[:=]\s*[^\s,"'}]+/gi, '$1=[REDACTED]')
    .trim();
  if (activeKey && activeKey.length >= 4) {
    clean = clean.split(activeKey).join('[REDACTED]');
  }
  return clean.slice(0, 350);
}

export function formatIsraelDateYmd(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ISRAEL_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function addDaysToYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, (d || 1) + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function asNonNegativeInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

function asCleanString(value: unknown, maxLen = 120): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function extractTimeHm(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  // Convert timezone-qualified ISO timestamps (e.g. 2026-12-21T16:00:00Z) to Israel local time
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: ISRAEL_TZ,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
        .format(new Date(parsed))
        .replace(/^24:/, '00:');
    }
  }
  const matchHm = trimmed.match(/(\d{1,2}):(\d{2})/);
  if (!matchHm) return null;
  const hour = Number(matchHm[1]);
  const min = Number(matchHm[2]);
  if (hour < 0 || hour > 23 || min < 0 || min > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function extractDateYmd(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      return formatIsraelDateYmd(new Date(parsed));
    }
  }
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1]!;
  const dmyMatch = trimmed.match(/^(\d{2})[/.-](\d{2})[/.-](\d{4})/);
  if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return formatIsraelDateYmd(new Date(parsed));
  }
  return null;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Privacy-safe counter: extracts only the integer count of non-cancelled entries in an array.
 * NEVER reads, copies, logs, or stores trainee names, phones, emails, or IDs.
 */
function countActiveArrayItems(value: unknown): number | null {
  if (!Array.isArray(value)) return null;
  let count = 0;
  for (const entry of value) {
    const obj = asObject(entry);
    if (obj) {
      const status = typeof obj.status === 'string' ? obj.status.trim().toLowerCase() : '';
      if (
        obj.is_cancelled === true ||
        obj.cancelled === true ||
        status === 'cancelled' ||
        status === 'canceled'
      ) {
        continue;
      }
    }
    count++;
  }
  return count;
}

function firstNonNegativeInt(values: unknown[]): number | null {
  for (const v of values) {
    const n = asNonNegativeInt(v);
    if (n !== null) return n;
  }
  return null;
}

function extractRawScheduleItems(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const root = asObject(payload);
  if (!root) return [];

  if (Array.isArray(root.data)) return root.data;
  const dataObj = asObject(root.data);
  if (dataObj) {
    for (const key of ['items', 'schedule', 'schedules', 'sessions', 'classes', 'results']) {
      if (Array.isArray(dataObj[key])) return dataObj[key] as unknown[];
    }
  }
  for (const key of ['items', 'schedule', 'schedules', 'sessions', 'classes', 'results']) {
    if (Array.isArray(root[key])) return root[key] as unknown[];
  }
  return [];
}

/**
 * Strictly privacy-safe mapper: converts a raw Arbox v3 schedule item into an aggregate
 * ArboxSessionRecord. NEVER extracts, stores, or passes through trainee names, phones,
 * emails, member lists, memberships, or payment info.
 * Missing fields remain null — never fabricated.
 */
export function mapRawArboxScheduleItem(
  raw: Record<string, unknown>,
  syncedAtIso: string,
  fallbackLocationId: string | null = null
): ArboxSessionRecord | null {
  const idRaw = raw.schedule_id ?? raw.scheduleId ?? raw.id ?? raw.session_id ?? raw.sessionId;
  const arboxScheduleId =
    typeof idRaw === 'number' || typeof idRaw === 'string'
      ? String(idRaw).trim()
      : '';
  if (!arboxScheduleId) return null;

  // Reject explicitly deleted, archived, or inactive sessions so they never leak into schedule queries
  const rawStatusCheck = asCleanString(raw.status, 40);
  if (
    raw.is_deleted === true ||
    raw.deleted === true ||
    raw.is_active === false ||
    raw.active === false ||
    raw.is_active === 0 ||
    raw.active === 0 ||
    raw.is_deleted === 1 ||
    raw.deleted === 1 ||
    isArboxSessionDeletedOrInactive(rawStatusCheck)
  ) {
    return null;
  }

  const classObj = asObject(raw.class);
  const occupancyObj = asObject(raw.occupancy);
  const capacityObj = asObject(raw.capacity);

  const name =
    asCleanString(raw.class_name) ??
    asCleanString(raw.className) ??
    asCleanString(raw.activity_name) ??
    asCleanString(raw.activityName) ??
    asCleanString(raw.lesson_name) ??
    asCleanString(raw.lessonName) ??
    asCleanString(raw.event_name) ??
    asCleanString(raw.eventName) ??
    asCleanString(raw.title) ??
    asCleanString(raw.name) ??
    asCleanString(classObj?.class_name) ??
    asCleanString(classObj?.name) ??
    asCleanString(classObj?.title) ??
    'אימון';

  const date =
    extractDateYmd(raw.date) ??
    extractDateYmd(raw.session_date) ??
    extractDateYmd(raw.sessionDate) ??
    extractDateYmd(raw.start_date) ??
    extractDateYmd(raw.startDate) ??
    extractDateYmd(raw.start_time) ??
    extractDateYmd(raw.startTime) ??
    extractDateYmd(raw.start);
  if (!date) return null;

  const startTime =
    extractTimeHm(raw.start_time) ??
    extractTimeHm(raw.startTime) ??
    extractTimeHm(raw.hour) ??
    extractTimeHm(raw.time) ??
    extractTimeHm(raw.start);
  if (!startTime) return null;

  const endTime =
    extractTimeHm(raw.end_time) ??
    extractTimeHm(raw.endTime) ??
    extractTimeHm(raw.end) ??
    null;

  const classType =
    asCleanString(raw.class_type) ??
    asCleanString(raw.classType) ??
    asCleanString(raw.category_name) ??
    asCleanString(raw.categoryName) ??
    asCleanString(raw.type) ??
    asCleanString(classObj?.category_name) ??
    null;

  // Coach name only if explicitly provided as a staff field (never trainee data)
  const coachObj = asObject(raw.coach);
  const coachName =
    asCleanString(raw.coach_name) ??
    asCleanString(raw.coachName) ??
    asCleanString(raw.instructor_name) ??
    asCleanString(raw.instructorName) ??
    asCleanString(raw.coach) ??
    asCleanString(coachObj?.name) ??
    null;

  const maxCapacity = firstNonNegativeInt([
    raw.max_users,
    raw.maxUsers,
    raw.capacity,
    raw.max_participants,
    raw.maxParticipants,
    raw.max_bookings,
    raw.maxBookings,
    raw.max_spots,
    raw.maxSpots,
    raw.spots_total,
    raw.total_spots,
    raw.class_size,
    raw.limit,
    classObj?.max_users,
    classObj?.capacity,
    occupancyObj?.max_capacity,
    occupancyObj?.capacity,
    capacityObj?.max,
    capacityObj?.total,
  ]);

  const registeredCount =
    firstNonNegativeInt([
      raw.booked_count,
      raw.bookedCount,
      raw.registered_count,
      raw.registeredCount,
      raw.bookings_count,
      raw.bookingsCount,
      raw.registered,
      raw.participants_count,
      raw.participantsCount,
      raw.members_count,
      raw.membersCount,
      raw.current_bookings,
      raw.currentBookings,
      raw.total_bookings,
      raw.totalBookings,
      raw.reservations_count,
      raw.reservationsCount,
      raw.registered_users_count,
      raw.enrolled_count,
      raw.attending_count,
      raw.booked,
      occupancyObj?.registered,
      occupancyObj?.booked,
      occupancyObj?.count,
      capacityObj?.booked,
      capacityObj?.used,
    ]) ??
    countActiveArrayItems(raw.bookings) ??
    countActiveArrayItems(raw.participants) ??
    countActiveArrayItems(raw.registered_users) ??
    countActiveArrayItems(raw.attendees) ??
    null;

  // Compute available spots strictly only when explicitly provided OR when BOTH real capacity
  // and real registered count are available — never fabricate missing numbers.
  const explicitAvailable = firstNonNegativeInt([
    raw.available_spots,
    raw.availableSpots,
    raw.spots_left,
    raw.spotsLeft,
    raw.remaining_spots,
    raw.remainingSpots,
    raw.free_spots,
    raw.freeSpots,
    raw.open_spots,
    raw.openSpots,
    raw.remaining,
    occupancyObj?.available,
    occupancyObj?.remaining,
    capacityObj?.available,
    capacityObj?.remaining,
  ]);

  const availableSpots =
    explicitAvailable !== null
      ? explicitAvailable
      : maxCapacity !== null && registeredCount !== null
        ? Math.max(0, maxCapacity - registeredCount)
        : null;

  const waitlistCount =
    firstNonNegativeInt([
      raw.waitlist_count,
      raw.waitlistCount,
      raw.standby_count,
      raw.standbyCount,
      raw.waiting_list_count,
      raw.waitingListCount,
      raw.waitlist,
      occupancyObj?.waitlist,
    ]) ??
    countActiveArrayItems(raw.waitlist) ??
    countActiveArrayItems(raw.waiting_list) ??
    null;

  const isCancelledFlag =
    raw.is_cancelled === true ||
    raw.cancelled === true ||
    raw.is_canceled === true ||
    raw.canceled === true ||
    raw.is_cancelled === 1 ||
    raw.cancelled === 1 ||
    isArboxSessionCancelled(rawStatusCheck);
  const isClosedUnbookable =
    raw.is_bookable === false || raw.bookable === false
      ? 'closed'
      : null;
  const sessionStatus = isCancelledFlag
    ? 'cancelled'
    : (rawStatusCheck?.toLowerCase() ?? isClosedUnbookable);

  const locRaw =
    raw.location_id ??
    raw.locationId ??
    raw.branch_id ??
    raw.branchId ??
    raw.club_location_id ??
    fallbackLocationId;
  const locationId =
    typeof locRaw === 'number' || typeof locRaw === 'string'
      ? String(locRaw).trim() || null
      : null;

  return {
    arboxScheduleId,
    name,
    date,
    startTime,
    endTime,
    classType,
    coachName,
    maxCapacity,
    registeredCount,
    availableSpots,
    waitlistCount,
    sessionStatus,
    syncStatus: 'synced',
    syncedAt: syncedAtIso,
    locationId,
  };
}

function buildValidatedUrl(baseUrl: string, apiPath: string, query?: Record<string, string | number | null | undefined>): string {
  const normalizedBase = normalizeArboxBaseUrl(baseUrl);
  const safeBase = new URL(normalizedBase);
  if (safeBase.protocol !== 'https:' || safeBase.hostname !== ARBOX_ALLOWED_HOST) {
    throw new ArboxApiError(
      'כתובת השרת של Arbox אינה מורשית (מותר רק HTTPS לדומיין הרשמי arboxserver.arboxapp.com).',
      'server_error'
    );
  }
  let normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const cleanBasePath = safeBase.pathname.replace(/\/+$/, '');
  if (cleanBasePath.endsWith('/v3') && normalizedPath.startsWith('/v3/')) {
    normalizedPath = normalizedPath.slice(3);
  }
  const full = new URL(`${safeBase.origin}${cleanBasePath}${normalizedPath}`);
  if (full.hostname !== ARBOX_ALLOWED_HOST) {
    throw new ArboxApiError('ניסיון גישה לכתובת שאינה מורשית נחסם.', 'server_error');
  }
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== null && value !== undefined && String(value).trim() !== '') {
        full.searchParams.set(key, String(value).trim());
      }
    }
  }
  return full.toString();
}

function buildValidatedRootUrl(
  baseUrl: string,
  apiPath: string,
  query?: Record<string, string | number | null | undefined>,
  options?: { defaultToBaseVersion?: boolean }
): string {
  const rootUrl = normalizeArboxApiRootUrl(baseUrl);
  const safeRoot = new URL(rootUrl);
  if (safeRoot.protocol !== 'https:' || safeRoot.hostname !== ARBOX_ALLOWED_HOST) {
    throw new ArboxApiError(
      'כתובת השרת של Arbox אינה מורשית (מותר רק HTTPS לדומיין הרשמי arboxserver.arboxapp.com).',
      'server_error'
    );
  }
  let normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const cleanRootPath = safeRoot.pathname.replace(/\/+$/, '');
  if (cleanRootPath.endsWith('/api/public') && normalizedPath.startsWith('/api/public/')) {
    normalizedPath = normalizedPath.slice('/api/public'.length);
  }
  if (options?.defaultToBaseVersion && !/^\/v\d+(?:\/|$)/i.test(normalizedPath)) {
    const versionedBase = normalizeArboxBaseUrl(baseUrl);
    const versionMatch = new URL(versionedBase).pathname.replace(/\/+$/, '').match(/(\/v\d+)$/i);
    const versionPrefix = versionMatch ? versionMatch[1] : '/v3';
    normalizedPath = `${versionPrefix}${normalizedPath}`;
  }
  const full = new URL(`${safeRoot.origin}${cleanRootPath}${normalizedPath}`);
  if (full.hostname !== ARBOX_ALLOWED_HOST) {
    throw new ArboxApiError('ניסיון גישה לכתובת שאינה מורשית נחסם.', 'server_error');
  }
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== null && value !== undefined && String(value).trim() !== '') {
        full.searchParams.set(key, String(value).trim());
      }
    }
  }
  return full.toString();
}

function sanitizeArboxResponseForStorage(raw: unknown, activeKey?: string | null): string | null {
  if (raw === undefined || raw === null) return null;
  let serialized: string;
  try {
    serialized = typeof raw === 'string' ? raw : JSON.stringify(raw);
  } catch {
    return null;
  }
  if (!serialized) return null;
  let clean = sanitizeErrorText(serialized, activeKey);
  clean = clean
    .replace(/"(?:email|phone|mobile|cellphone|password|token|apiKey|api_key|secret|card|cc)"\s*:\s*"[^"]*"/gi, (m) => {
      const keyName = m.split(':')[0];
      return `${keyName}:"[REDACTED]"`;
    });
  return clean.slice(0, 1800);
}

function extractArrayPayload(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const obj = asObject(payload);
  if (!obj) return [];
  const data = obj.data;
  if (Array.isArray(data)) return data;
  const dataObj = asObject(data);
  if (dataObj) {
    for (const k of ['items', 'results', 'users', 'memberships', 'holds', 'reasons', 'rows', 'list']) {
      if (Array.isArray(dataObj[k])) return dataObj[k] as unknown[];
    }
  }
  for (const k of ['items', 'results', 'users', 'memberships', 'holds', 'reasons', 'rows', 'list']) {
    if (Array.isArray(obj[k])) return obj[k] as unknown[];
  }
  return [];
}

function buildIsraeliPhoneSearchCandidates(rawPhone: string): string[] {
  const digits = normalizePhoneNumber(rawPhone);
  if (!digits) return [];
  const seen = new Set<string>();
  const candidates: string[] = [];
  const push = (val: string) => {
    const clean = val.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      candidates.push(clean);
    }
  };
  if (digits.startsWith('972') && digits.length >= 11) {
    const local = `0${digits.slice(3)}`;
    push(local);
    push(`+${digits}`);
  } else {
    push(digits);
    push(`+${digits}`);
  }
  return candidates;
}

function classifyMembershipStatus(raw: Record<string, unknown>, todayYmd: string): {
  status: ArboxMembershipStatus;
  rawStatus: string | null;
  isFrozen: boolean;
} {
  const rawStatusStr =
    asCleanString(raw.status) ??
    asCleanString(raw.membership_status) ??
    asCleanString(raw.state) ??
    null;
  const lower = (rawStatusStr ?? '').toLowerCase();
  const frozenFlag =
    raw.is_frozen === true ||
    raw.is_frozen === 1 ||
    raw.is_hold === true ||
    raw.is_hold === 1 ||
    raw.on_hold === true ||
    raw.frozen === true;
  if (
    frozenFlag ||
    /(?:hold|frozen|freeze|suspend|paused|מוקפא|הקפאה)/i.test(lower)
  ) {
    return { status: 'frozen', rawStatus: rawStatusStr, isFrozen: true };
  }
  if (/(?:cancel|terminated|deleted|revoked|מבוטל|בוטל)/i.test(lower)) {
    return { status: 'cancelled', rawStatus: rawStatusStr, isFrozen: false };
  }
  if (/(?:expir|ended|finished|past|פג|הסתיים)/i.test(lower)) {
    return { status: 'expired', rawStatus: rawStatusStr, isFrozen: false };
  }
  if (/(?:pending|future|upcoming|scheduled|עתידי|ממתין)/i.test(lower)) {
    return { status: 'pending', rawStatus: rawStatusStr, isFrozen: false };
  }
  const endDate =
    extractDateYmd(raw.end_date) ??
    extractDateYmd(raw.expiration_date) ??
    extractDateYmd(raw.expire_date) ??
    null;
  if (endDate && endDate < todayYmd && !/(?:active|פעיל)/i.test(lower)) {
    return { status: 'expired', rawStatus: rawStatusStr, isFrozen: false };
  }
  if (
    raw.active === true ||
    raw.active === 1 ||
    raw.is_active === true ||
    raw.is_active === 1 ||
    /(?:active|valid|current|פעיל)/i.test(lower)
  ) {
    return { status: 'active', rawStatus: rawStatusStr, isFrozen: false };
  }
  return { status: 'unknown', rawStatus: rawStatusStr, isFrozen: false };
}

function classifyHoldStatus(raw: Record<string, unknown>, todayYmd: string): {
  status: ArboxHoldStatus;
  rawStatus: string | null;
} {
  const rawStatusStr =
    asCleanString(raw.status) ??
    asCleanString(raw.hold_status) ??
    asCleanString(raw.state) ??
    null;
  const lower = (rawStatusStr ?? '').toLowerCase();
  if (
    raw.is_cancelled === true ||
    raw.cancelled === true ||
    raw.canceled === true ||
    raw.active === false ||
    raw.active === 0 ||
    /(?:cancel|deleted|removed|void|revoked|מבוטל|בוטל)/i.test(lower)
  ) {
    return { status: 'cancelled', rawStatus: rawStatusStr };
  }
  const start = extractDateYmd(raw.hold_start_date) ?? extractDateYmd(raw.start_date);
  const end = extractDateYmd(raw.hold_end_date) ?? extractDateYmd(raw.end_date);
  if (end && end < todayYmd) {
    return { status: 'completed', rawStatus: rawStatusStr };
  }
  if (start && start > todayYmd) {
    return { status: 'scheduled', rawStatus: rawStatusStr };
  }
  if (/(?:active|open|current|hold|frozen|פעיל)/i.test(lower) || (!rawStatusStr && end && end >= todayYmd)) {
    return { status: 'active', rawStatus: rawStatusStr };
  }
  return { status: 'unknown', rawStatus: rawStatusStr };
}

function extractEntityId(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(Math.trunc(raw));
  if (typeof raw === 'string') {
    const t = raw.trim();
    return t ? t.slice(0, 80) : null;
  }
  return null;
}

export class ArboxService {
  private pollTimer: NodeJS.Timeout | null = null;
  private syncInFlight: Promise<{ ok: boolean; syncedCount: number; error?: string; status: ArboxStatusSummary }> | null = null;
  private syncInFlightRange: { fromDate: string; toDate: string } | null = null;
  private inFlightGets = new Map<string, Promise<unknown>>();
  private lastRequestAtMs = 0;
  private fetchImpl: FetchLike = fetch;
  private nowFn: () => number = () => Date.now();
  private serviceActive = false;
  private authStandbyKeyFingerprint: string | null = null;
  private authStandbyUntilManualReset = false;
  private rateLimitUntilMs = 0;
  private consecutiveRateLimitCount = 0;
  private rateLimitAlertActive = false;

  /** Strictly for automated tests with mock fetch — never used in production */
  setFetchForTesting(customFetch: FetchLike | null): void {
    this.fetchImpl = customFetch ?? fetch;
  }

  /** Strictly for automated tests with fake clock — never used in production */
  setNowForTesting(customNow: (() => number) | null): void {
    this.nowFn = customNow ?? (() => Date.now());
  }

  /** Reset in-memory circuit-breaker and rate-limit state strictly for automated tests */
  resetCircuitBreakerForTesting(): void {
    this.authStandbyKeyFingerprint = null;
    this.authStandbyUntilManualReset = false;
    this.rateLimitUntilMs = 0;
    this.consecutiveRateLimitCount = 0;
    this.rateLimitAlertActive = false;
    this.lastRequestAtMs = 0;
  }

  getRateLimitState(nowMs = this.nowFn()): {
    active: boolean;
    untilMs: number | null;
    untilIso: string | null;
    remainingMs: number;
    remainingSeconds: number;
    consecutiveCount: number;
  } {
    const remainingMs = Math.max(0, this.rateLimitUntilMs - nowMs);
    const active = remainingMs > 0;
    return {
      active,
      untilMs: active ? this.rateLimitUntilMs : null,
      untilIso: active ? new Date(this.rateLimitUntilMs).toISOString() : null,
      remainingMs,
      remainingSeconds: active ? Math.ceil(remainingMs / 1000) : 0,
      consecutiveCount: this.consecutiveRateLimitCount,
    };
  }

  isRateLimitCooldownActive(nowMs = this.nowFn()): boolean {
    return this.rateLimitUntilMs > nowMs;
  }

  private buildRateLimitCooldownError(operation: string): ArboxApiError {
    const rl = this.getRateLimitState();
    const waitLabel = formatHebrewCooldownRemaining(rl.remainingMs);
    return new ArboxApiError(
      `Arbox הגבילה זמנית את קצב הבקשות (HTTP 429). הבקשה (${operation}) נדחתה למשך ${waitLabel}.`,
      'rate_limit',
      429
    );
  }

  private activateRateLimitCooldown(
    retryAfterHeader: string | null,
    operation: string
  ): ArboxApiError {
    const nowMs = this.nowFn();
    this.consecutiveRateLimitCount += 1;
    const retryAfterMs = parseRetryAfterMs(retryAfterHeader, nowMs);
    const cooldownMs = computeRateLimitBackoffMs(
      this.consecutiveRateLimitCount,
      retryAfterMs
    );
    const candidateUntil = nowMs + cooldownMs;
    this.rateLimitUntilMs = Math.max(this.rateLimitUntilMs, candidateUntil);
    const remainingMs = Math.max(0, this.rateLimitUntilMs - nowMs);
    const waitLabel = formatHebrewCooldownRemaining(remainingMs);
    const source = retryAfterMs !== null ? 'retry_after' : 'backoff';

    this.logLine(
      'error',
      'rate_limit_cooldown_activated',
      `operation=${operation} source=${source} consecutive=${this.consecutiveRateLimitCount} cooldownSec=${Math.ceil(remainingMs / 1000)} until=${new Date(this.rateLimitUntilMs).toISOString()}`
    );

    return new ArboxApiError(
      `Arbox הגבילה זמנית את קצב הבקשות (HTTP 429). הסנכרון יושהה למשך ${waitLabel}.`,
      'rate_limit',
      429
    );
  }

  private clearRateLimitState(reason: string): void {
    const hadState =
      this.rateLimitUntilMs > 0 ||
      this.consecutiveRateLimitCount > 0 ||
      this.rateLimitAlertActive;
    if (!hadState) return;

    const hadAlert = this.rateLimitAlertActive;
    this.rateLimitUntilMs = 0;
    this.consecutiveRateLimitCount = 0;
    this.rateLimitAlertActive = false;

    this.logLine('info', 'rate_limit_cleared', `reason=${reason}`);
    if (hadAlert) {
      try {
        resolveSystemFault({
          alertKey: 'arbox_rate_limit',
          title: 'מגבלת הקצב מול Arbox הסתיימה',
          detail: 'התקשורת התקינה מול Arbox חזרה לפעול כסדרה.',
        });
      } catch {
        // Non-fatal alert cleanup
      }
    }
  }

  isAuthStandbyActive(): boolean {
    const creds = this.resolveCredentials();
    if (!creds.apiKey) return false;
    const fp = keyFingerprint(creds.apiKey);
    if (this.authStandbyUntilManualReset && this.authStandbyKeyFingerprint === fp) {
      return true;
    }
    const dbCfg = getStoredArboxConfig();
    if (dbCfg.authStandbyKeyFingerprint && dbCfg.authStandbyKeyFingerprint === fp) {
      // Honor persisted standby across server restarts for the exact same failed key
      this.authStandbyKeyFingerprint = fp;
      this.authStandbyUntilManualReset = true;
      return true;
    }
    if (dbCfg.connectionStatus === 'auth_error' && !dbCfg.authStandbyKeyFingerprint) {
      // Legacy auth_error row without fingerprint: fail closed until manual verification succeeds
      this.authStandbyKeyFingerprint = fp;
      this.authStandbyUntilManualReset = true;
      return true;
    }
    return false;
  }

  private resolveCredentials(): {
    apiKey: string | null;
    apiKeySource: ArboxKeySource;
    hasEnvApiKey: boolean;
    hasDbApiKey: boolean;
    envOverridesDbKey: boolean;
    baseUrl: string;
    locationId: string | null;
  } {
    const envCfg = getArboxEnvConfig();
    const dbCfg = getStoredArboxConfig();

    const hasEnvApiKey = Boolean(envCfg.apiKey);
    const hasDbApiKey = Boolean(dbCfg.apiKeyPlaintext);
    const apiKey = envCfg.apiKey || dbCfg.apiKeyPlaintext || null;
    const apiKeySource: ArboxKeySource = hasEnvApiKey
      ? 'env'
      : hasDbApiKey
        ? 'db'
        : 'none';

    return {
      apiKey,
      apiKeySource,
      hasEnvApiKey,
      hasDbApiKey,
      envOverridesDbKey: hasEnvApiKey && hasDbApiKey,
      baseUrl: normalizeArboxBaseUrl(envCfg.baseUrl || ARBOX_DEFAULT_BASE_URL),
      locationId: dbCfg.locationId || envCfg.locationId || null,
    };
  }

  getPublicConfig(): ArboxConfigPublic {
    const dbCfg = getStoredArboxConfig();
    const creds = this.resolveCredentials();
    return {
      baseUrl: creds.baseUrl,
      locationId: creds.locationId,
      syncIntervalMinutes: dbCfg.syncIntervalMinutes,
      freshnessTtlMinutes: dbCfg.freshnessTtlMinutes,
      botLiveScheduleEnabled: dbCfg.botLiveScheduleEnabled,
      bookingApiEnabled: dbCfg.bookingApiEnabled,
      hasApiKey: Boolean(creds.apiKey),
      apiKeySource: creds.apiKeySource,
      // Never return API key material (even partial suffixes) to logs, API responses, or UI
      apiKeyMasked: null,
      hasEnvApiKey: creds.hasEnvApiKey,
      hasDbApiKey: creds.hasDbApiKey,
      envOverridesDbKey: creds.envOverridesDbKey,
      authHeaderName: 'apiKey',
      encryptionEnabled: Boolean(process.env.WA_CREDENTIALS_KEY?.trim()),
      updatedAt: dbCfg.updatedAt,
    };
  }

  getStatusSummary(): ArboxStatusSummary {
    const dbCfg = getStoredArboxConfig();
    const config = this.getPublicConfig();
    const rl = this.getRateLimitState();

    let connectionStatus: ArboxConnectionStatus = dbCfg.connectionStatus;
    if (!config.hasApiKey) {
      connectionStatus = 'pending_setup';
    } else if (rl.active) {
      connectionStatus = 'rate_limited';
    } else if (connectionStatus === 'rate_limited') {
      connectionStatus = 'disconnected';
    } else if (connectionStatus === 'pending_setup') {
      connectionStatus = 'disconnected';
    }

    const lastSyncMs = dbCfg.lastSyncAt ? Date.parse(dbCfg.lastSyncAt) : NaN;
    const dataAgeSeconds = !Number.isNaN(lastSyncMs)
      ? Math.max(0, Math.round((this.nowFn() - lastSyncMs) / 1000))
      : null;
    const isDataFresh =
      connectionStatus === 'connected' &&
      dataAgeSeconds !== null &&
      dataAgeSeconds <= config.freshnessTtlMinutes * 60;

    return {
      connectionStatus,
      serviceActive: this.serviceActive,
      syncInProgress: Boolean(this.syncInFlight),
      authStandbyActive: this.isAuthStandbyActive(),
      rateLimited: rl.active,
      rateLimitUntil: rl.untilIso,
      rateLimitRemainingSeconds: rl.remainingSeconds,
      rateLimitConsecutiveCount: rl.consecutiveCount,
      config,
      lastSyncAt: dbCfg.lastSyncAt,
      lastAttemptAt: dbCfg.lastAttemptAt,
      lastErrorMessage: dbCfg.lastErrorMessage,
      lastErrorCode: dbCfg.lastErrorCode,
      syncedSessionsCount: countArboxSessions(),
      errorCount: dbCfg.errorCount,
      isDataFresh,
      dataAgeSeconds,
      webhookNote: ARBOX_WEBHOOK_NOTE,
    };
  }

  private emitStatus(): ArboxStatusSummary {
    const summary = this.getStatusSummary();
    eventBus.publish({ type: 'arbox_status_updated', payload: summary });
    return summary;
  }

  private logLine(level: 'info' | 'error', event: string, details: string): void {
    const prefix = `[ARBOX] ${new Date().toISOString()} | ${level.toUpperCase()} | ${event}`;
    if (level === 'error') {
      console.error(`${prefix} | ${details}`);
    } else {
      console.log(`${prefix} | ${details}`);
    }
  }

  private async throttleRequest(): Promise<void> {
    const elapsed = Date.now() - this.lastRequestAtMs;
    if (elapsed < MIN_REQUEST_SPACING_MS) {
      await new Promise((r) => setTimeout(r, MIN_REQUEST_SPACING_MS - elapsed));
    }
    this.lastRequestAtMs = Date.now();
  }

  private async requestJson<T = unknown>(params: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    query?: Record<string, string | number | null | undefined>;
    body?: Record<string, unknown>;
    operation: string;
    allowDuringAuthStandby?: boolean;
  }): Promise<ArboxApiResponse<T>> {
    const creds = this.resolveCredentials();
    if (!creds.apiKey) {
      throw new ArboxApiError(
        'חיבור Arbox ממתין להגדרה — לא הוגדר ARBOX_API_KEY בשרת.',
        'pending_setup'
      );
    }
    if (!params.allowDuringAuthStandby && this.isAuthStandbyActive()) {
      throw new ArboxApiError(
        'הפניות האוטומטיות ל-Arbox מושהות עקב שגיאת הרשאה (401/403). יש לעדכן ARBOX_API_KEY או להריץ בדיקת חיבור ידנית.',
        'auth_error',
        401
      );
    }
    if (this.isRateLimitCooldownActive()) {
      const rl = this.getRateLimitState();
      this.logLine(
        'info',
        'request_deferred_rate_limit',
        `operation=${params.operation} remainingSec=${rl.remainingSeconds}`
      );
      throw this.buildRateLimitCooldownError(params.operation);
    }

    const url = buildValidatedUrl(creds.baseUrl, params.path, params.query);
    const dedupKey = params.method === 'GET' ? `GET:${url}` : null;
    if (dedupKey && this.inFlightGets.has(dedupKey)) {
      return this.inFlightGets.get(dedupKey) as Promise<ArboxApiResponse<T>>;
    }

    const execute = async (): Promise<ArboxApiResponse<T>> => {
      let lastError: ArboxApiError | null = null;

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        await this.throttleRequest();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

        try {
          const headers: Record<string, string> = {
            apiKey: creds.apiKey!,
            Accept: 'application/json',
          };
          if (params.body !== undefined) {
            headers['Content-Type'] = 'application/json';
          }

          const res = await this.fetchImpl(url, {
            method: params.method,
            headers,
            body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
            signal: controller.signal,
          });

          clearTimeout(timer);

          const text = await res.text();
          let parsed: ArboxApiResponse<T> = {};
          if (text) {
            try {
              parsed = JSON.parse(text) as ArboxApiResponse<T>;
            } catch {
              // Non-JSON response
            }
          }

          if (res.ok) {
            this.clearRateLimitState(params.operation);
            return parsed;
          }

          if (res.status === 401 || res.status === 403) {
            throw new ArboxApiError(
              'שגיאת אימות מול Arbox — מפתח ה-API אינו תקין או שאין לו הרשאה לפעולה זו.',
              'auth_error',
              res.status
            );
          }

          if (res.status === 422) {
            throw new ArboxApiError(
              'שגיאת אימות פרמטרים מול Arbox (422). יש לוודא התאמה לפרמטרי החשבון.',
              'validation',
              422
            );
          }

          if (res.status === 429) {
            // Do NOT perform rapid retries inside the same request after HTTP 429.
            throw this.activateRateLimitCooldown(
              res.headers?.get?.('retry-after') ?? null,
              params.operation
            );
          }

          if (res.status >= 500) {
            lastError = new ArboxApiError(
              `שגיאת שרת ב-Arbox (HTTP ${res.status}).`,
              'server_error',
              res.status
            );
            if (attempt < MAX_RETRIES) {
              const jitter = 0.8 + Math.random() * 0.4;
              await new Promise((r) => setTimeout(r, Math.round(500 * Math.pow(2, attempt) * jitter)));
              continue;
            }
            throw lastError;
          }

          throw new ArboxApiError(
            `בקשה ל-Arbox נכשלה (HTTP ${res.status}).`,
            'server_error',
            res.status
          );
        } catch (err: unknown) {
          clearTimeout(timer);
          if (err instanceof ArboxApiError) {
            throw err;
          }
          const isAbort = err instanceof Error && err.name === 'AbortError';
          const msg = sanitizeErrorText(
            err instanceof Error ? err.message : 'שגיאת רשת לא צפויה',
            creds.apiKey
          );
          lastError = new ArboxApiError(
            isAbort
              ? `פג הזמן המוקצב לבקשה מול Arbox (${REQUEST_TIMEOUT_MS / 1000} שניות).`
              : `כשל בתקשורת עם Arbox: ${msg}`,
            isAbort ? 'timeout' : 'network',
            null
          );
          if (attempt < MAX_RETRIES) {
            await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
            continue;
          }
          throw lastError;
        }
      }

      throw (
        lastError ??
        new ArboxApiError('כשל לא צפוי בתקשורת עם Arbox.', 'server_error', null)
      );
    };

    const promise = execute();
    if (dedupKey) {
      this.inFlightGets.set(dedupKey, promise);
      void promise
        .finally(() => {
          if (this.inFlightGets.get(dedupKey) === promise) {
            this.inFlightGets.delete(dedupKey);
          }
        })
        .catch(() => {
          // Rejection is propagated directly to the caller via the returned `promise`
        });
    }
    return promise;
  }

  private recordFailure(operation: string, err: ArboxApiError): ArboxStatusSummary {
    const status: ArboxConnectionStatus =
      err.kind === 'pending_setup'
        ? 'pending_setup'
        : err.kind === 'auth_error'
          ? 'auth_error'
          : err.kind === 'rate_limit'
            ? 'rate_limited'
            : 'server_error';

    updateStoredArboxConfig({
      connectionStatus: status,
      lastAttemptAt: new Date(this.nowFn()).toISOString(),
      lastErrorMessage: err.message,
      lastErrorCode: err.statusCode,
      incrementErrorCount: err.kind !== 'pending_setup' && err.kind !== 'rate_limit',
    });

    if (err.kind !== 'pending_setup') {
      logArboxError({
        operation,
        statusCode: err.statusCode,
        message: err.message,
      });
      this.logLine('error', operation, `code=${err.statusCode ?? 'none'} kind=${err.kind} ${err.message}`);
      logActivity({
        category: 'error',
        level: err.kind === 'rate_limit' ? 'warning' : 'error',
        title:
          err.kind === 'rate_limit'
            ? `הגבלת קצב זמנית מול Arbox (${operation})`
            : `שגיאה בחיבור ל-Arbox (${operation})`,
        details: err.message,
      });

      const currentCfg = getStoredArboxConfig();
      if (err.kind === 'auth_error') {
        const creds = this.resolveCredentials();
        const fp = keyFingerprint(creds.apiKey);
        this.authStandbyKeyFingerprint = fp;
        this.authStandbyUntilManualReset = true;
        updateStoredArboxConfig({
          authStandbyKeyFingerprint: fp,
        });
        // Stop automatic polling immediately so an invalid/expired key NEVER creates a 401 request storm!
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        this.logLine(
          'error',
          'polling_paused_auth_error',
          `Automatic polling paused (persisted) after HTTP ${err.statusCode ?? '401/403'} until ARBOX_API_KEY/config changes or a manual test succeeds.`
        );
        try {
          reportSystemFault({
            alertKey: 'arbox_auth_error',
            title: 'שגיאת הרשאה מול Arbox API (סנכרון אוטומטי הושהה)',
            detail: `הבקשה ל-Arbox (${operation}) נכשלה בקוד ${err.statusCode ?? '401/403'}. כדי למנוע הצפת בקשות, הסנכרון האוטומטי הושהה באופן קבוע (גם לאחר הפעלה מחדש) עד לעדכון ARBOX_API_KEY ובדיקת חיבור ידנית. ${err.message}`,
            severity: 'critical',
            cooldownMs: 30 * 60_000,
            suppressUnchangedRepeats: true,
          });
        } catch {
          // Non-fatal alert error
        }
      } else if (err.kind === 'rate_limit') {
        // Dedicated rate-limit handling: NEVER trigger auth standby or pollute repeated_failures.
        const rl = this.getRateLimitState();
        const waitLabel = formatHebrewCooldownRemaining(rl.remainingMs);
        this.rateLimitAlertActive = true;
        try {
          reportSystemFault({
            alertKey: 'arbox_rate_limit',
            title: 'הגבלת קצב זמנית מול Arbox',
            detail: `Arbox הגבילה זמנית את קצב הבקשות והסנכרון יושהה עד שניתן יהיה לנסות שוב (בעוד כ-${waitLabel}).`,
            severity: 'warning',
            cooldownMs: RATE_LIMIT_ALERT_COOLDOWN_MS,
            suppressUnchangedRepeats: true,
          });
        } catch {
          // Non-fatal alert error
        }
      } else if (currentCfg.errorCount >= 3) {
        try {
          reportSystemFault({
            alertKey: 'arbox_repeated_failures',
            title: `כשלים חוזרים בסנכרון מול Arbox (${currentCfg.errorCount} רצופים)`,
            detail: `פעולה: ${operation}${err.statusCode ? ` (קוד ${err.statusCode})` : ''}. ${err.message}`,
            severity: 'warning',
            cooldownMs: 15 * 60_000,
          });
        } catch {
          // Non-fatal alert error
        }
      }
    }

    return this.emitStatus();
  }

  updateConfig(input: {
    apiKey?: string | null; // undefined = unchanged, null/empty = clear
    locationId?: string | null;
    syncIntervalMinutes?: number;
    freshnessTtlMinutes?: number;
    botLiveScheduleEnabled?: boolean;
    bookingApiEnabled?: boolean;
  }): ArboxStatusSummary {
    const patch: Parameters<typeof updateStoredArboxConfig>[0] = {
      locationId: input.locationId,
      syncIntervalMinutes: input.syncIntervalMinutes,
      freshnessTtlMinutes: input.freshnessTtlMinutes,
      botLiveScheduleEnabled: input.botLiveScheduleEnabled,
      bookingApiEnabled: input.bookingApiEnabled,
    };

    if (input.apiKey !== undefined) {
      patch.apiKey = input.apiKey;
      // Reset connection status & auth standby when API key changes
      this.authStandbyKeyFingerprint = null;
      this.authStandbyUntilManualReset = false;
      const envKey = getArboxEnvConfig().apiKey;
      const hasNewKey = Boolean(envKey || (input.apiKey && input.apiKey.trim()));
      patch.connectionStatus = hasNewKey ? 'disconnected' : 'pending_setup';
      patch.lastErrorMessage = null;
      patch.lastErrorCode = null;
      patch.resetErrorCount = true;
      patch.authStandbyKeyFingerprint = null;
    } else if (input.locationId !== undefined) {
      // Allow a fresh check when branch/location ID is updated
      this.authStandbyKeyFingerprint = null;
      this.authStandbyUntilManualReset = false;
      patch.authStandbyKeyFingerprint = null;
    }

    updateStoredArboxConfig(patch);
    this.restartPollingIfActive();
    return this.emitStatus();
  }

  clearStoredApiKey(): ArboxStatusSummary {
    this.authStandbyKeyFingerprint = null;
    this.authStandbyUntilManualReset = false;
    const envKey = getArboxEnvConfig().apiKey;
    updateStoredArboxConfig({
      apiKey: null,
      connectionStatus: envKey ? 'disconnected' : 'pending_setup',
      lastErrorMessage: null,
      lastErrorCode: null,
      resetErrorCount: true,
      authStandbyKeyFingerprint: null,
    });
    if (!envKey) {
      this.stopPolling();
    }
    return this.emitStatus();
  }

  private async runReadOnlyProbe(params: {
    endpoint: string;
    path: string;
    query?: Record<string, string | number | null | undefined>;
    operation: string;
  }): Promise<{
    check: ArboxEndpointCheckResult;
    rawResponse: ArboxApiResponse<unknown> | null;
    apiError: ArboxApiError | null;
  }> {
    try {
      const res = await this.requestJson<unknown>({
        method: 'GET',
        path: params.path,
        query: params.query,
        operation: params.operation,
        allowDuringAuthStandby: true,
      });
      const resultsCount = extractResultsCount(res);
      const apiStatusCode =
        typeof res.statusCode === 'number' && Number.isFinite(res.statusCode)
          ? res.statusCode
          : null;
      return {
        check: {
          status: 'ok',
          httpCode: 200,
          apiStatusCode,
          endpoint: params.endpoint,
          resultsCount,
          message:
            resultsCount !== null
              ? `תקין (HTTP 200${apiStatusCode !== null ? `, statusCode: ${apiStatusCode}` : ''}, תוצאות: ${resultsCount}).`
              : `תקין (HTTP 200${apiStatusCode !== null ? `, statusCode: ${apiStatusCode}` : ''}).`,
        },
        rawResponse: res,
        apiError: null,
      };
    } catch (err: unknown) {
      const apiErr =
        err instanceof ArboxApiError
          ? err
          : new ArboxApiError('שגיאה לא צפויה בבדיקת נקודת הקצה.', 'server_error');
      const status: ArboxEndpointCheckResult['status'] =
        apiErr.kind === 'pending_setup'
          ? 'skipped'
          : apiErr.kind === 'auth_error'
            ? 'auth_error'
            : 'error';
      return {
        check: {
          status,
          httpCode: apiErr.statusCode,
          endpoint: params.endpoint,
          resultsCount: null,
          message: apiErr.message,
        },
        rawResponse: null,
        apiError: apiErr,
      };
    }
  }

  async testConnection(): Promise<{
    ok: boolean;
    message: string;
    locationsCount?: number;
    diagnostics: ArboxConnectionDiagnostics;
    status: ArboxStatusSummary;
  }> {
    const now = new Date().toISOString();
    updateStoredArboxConfig({ lastAttemptAt: now });
    const creds = this.resolveCredentials();

    if (!creds.apiKey) {
      const missingErr = new ArboxApiError(
        'חיבור Arbox ממתין להגדרה — לא הוגדר ARBOX_API_KEY בשרת או מפתח שמור ב-DB.',
        'pending_setup'
      );
      const status = this.recordFailure('test_connection', missingErr);
      const skipped = (endpoint: string): ArboxEndpointCheckResult => ({
        status: 'skipped',
        httpCode: null,
        endpoint,
        resultsCount: null,
        message: 'דולג — אין מפתח API מוגדר.',
      });
      const diagnostics: ArboxConnectionDiagnostics = {
        checkedAt: now,
        baseUrl: creds.baseUrl,
        apiKeySource: creds.apiKeySource,
        hasEnvApiKey: creds.hasEnvApiKey,
        hasDbApiKey: creds.hasDbApiKey,
        envOverridesDbKey: creds.envOverridesDbKey,
        authHeaderName: 'apiKey',
        authStandbyActive: false,
        locations: skipped('GET /v3/locations'),
        usersSearch: skipped('GET /v3/users/searchUser?type=email'),
        schedule: skipped('GET /v3/schedule'),
        locationValidation: {
          status: 'skipped',
          configuredLocationId: creds.locationId,
          availableLocationIds: [],
          message: 'דולג — אין מפתח API מוגדר.',
        },
        diagnosisHebrew: missingErr.message,
      };
      return {
        ok: false,
        message: missingErr.message,
        diagnostics,
        status,
      };
    }

    // 3 independent strictly read-only probes (never short-circuit so manager sees full picture):
    // 1) GET /locations without location_id filter so we can validate configured location_id against available IDs
    const locationsProbe = await this.runReadOnlyProbe({
      endpoint: 'GET /v3/locations',
      path: '/locations',
      operation: 'test_connection_locations',
    });

    // 2) GET /users/searchUser?type=email with reserved RFC .invalid email (zero customer PII returned)
    const usersSearchProbe = await this.runReadOnlyProbe({
      endpoint: 'GET /v3/users/searchUser?type=email',
      path: '/users/searchUser',
      query: {
        type: 'email',
        email: ARBOX_DIAGNOSTIC_PROBE_EMAIL,
      },
      operation: 'test_connection_users_search',
    });

    // 3) GET /schedule (same endpoint sync_schedule depends on)
    const todayYmd = formatIsraelDateYmd(new Date());
    const scheduleProbe = await this.runReadOnlyProbe({
      endpoint: 'GET /v3/schedule',
      path: '/schedule',
      query: {
        location_id: creds.locationId,
        page: 1,
        limit: 1,
        from_date: todayYmd,
        to_date: todayYmd,
      },
      operation: 'test_connection_schedule',
    });

    // Validate configured location_id against returned /locations IDs
    const availableLocationIds = locationsProbe.rawResponse
      ? extractLocationIds(locationsProbe.rawResponse.data)
      : [];
    const locationsCount =
      locationsProbe.rawResponse && Array.isArray(locationsProbe.rawResponse.data)
        ? locationsProbe.rawResponse.data.length
        : availableLocationIds.length;

    let locationValidation: ArboxLocationValidationResult;
    if (locationsProbe.check.status !== 'ok') {
      locationValidation = {
        status: 'skipped',
        configuredLocationId: creds.locationId,
        availableLocationIds: [],
        message: 'לא ניתן לאמת location_id מכיוון שקריאת /locations נכשלה.',
      };
    } else if (!creds.locationId) {
      locationValidation = {
        status: 'not_configured',
        configuredLocationId: null,
        availableLocationIds,
        message:
          availableLocationIds.length > 0
            ? `לא הוגדר location_id (סניפים זמינים: ${availableLocationIds.join(', ')}).`
            : 'לא הוגדר location_id ולא הוחזרו סניפים מזוהים.',
      };
    } else if (availableLocationIds.length === 0) {
      locationValidation = {
        status: 'skipped',
        configuredLocationId: creds.locationId,
        availableLocationIds: [],
        message: `הוגדר location_id=${creds.locationId}, אך תגובת /locations לא כללה מזהי סניפים לבדיקה.`,
      };
    } else if (availableLocationIds.includes(creds.locationId.trim())) {
      locationValidation = {
        status: 'ok',
        configuredLocationId: creds.locationId,
        availableLocationIds,
        message: `מזהה הסניף (${creds.locationId}) תקין וקיים ברשימת הסניפים.`,
      };
    } else {
      locationValidation = {
        status: 'mismatch',
        configuredLocationId: creds.locationId,
        availableLocationIds,
        message: `מזהה הסניף המוגדר (${creds.locationId}) אינו מופיע ברשימת הסניפים הזמינים (${availableLocationIds.join(', ')}).`,
      };
    }

    const envShadowNote = creds.envOverridesDbKey
      ? ' שים לב: משתנה הסביבה ARBOX_API_KEY דורס כעת את המפתח השמור ב-DB.'
      : '';
    const locationMismatchNote =
      locationValidation.status === 'mismatch'
        ? ` בנוסף, ${locationValidation.message}`
        : '';

    // Only clear auth_standby and mark connected when /schedule succeeds (sync_schedule depends on it!)
    if (scheduleProbe.check.status === 'ok') {
      this.authStandbyKeyFingerprint = null;
      this.authStandbyUntilManualReset = false;
      this.clearRateLimitState('test_connection_ok');
      updateStoredArboxConfig({
        connectionStatus: 'connected',
        lastErrorMessage: null,
        lastErrorCode: null,
        resetErrorCount: true,
        authStandbyKeyFingerprint: null,
      });
      this.restartPollingIfActive();
      try {
        resolveSystemFault({
          alertKey: 'arbox_auth_error',
          title: 'חיבור והרשאה ל-Arbox חזרו לפעול',
          detail: `בדיקת החיבור הקריאה בלבד הצליחה עבור /schedule (${locationsCount} סניפים).`,
        });
        resolveSystemFault({
          alertKey: 'arbox_repeated_failures',
          title: 'החיבור ל-Arbox חזר לתפקוד תקין',
          detail: `בדיקת החיבור הקריאה בלבד הצליחה עבור /schedule (${locationsCount} סניפים).`,
        });
      } catch {
        // Non-fatal
      }

      const diagnosisParts: string[] = [];
      if (locationsProbe.check.status === 'ok' && usersSearchProbe.check.status === 'ok') {
        diagnosisParts.push(
          `כל 3 הבדיקות (locations, users/searchUser, schedule) הצליחו${locationsCount > 0 ? ` (${locationsCount} סניפים)` : ''}. מצב auth_standby שוחרר.`
        );
      } else {
        diagnosisParts.push(
          'קריאת לוח האימונים (/schedule) הצליחה ומצב auth_standby שוחרר.'
        );
        if (usersSearchProbe.check.status === 'auth_error') {
          diagnosisParts.push('שימו לב: חיפוש משתמשים (users/searchUser) החזיר שגיאת הרשאה (401/403).');
        }
        if (locationsProbe.check.status !== 'ok') {
          diagnosisParts.push(`בדיקת /locations לא הצליחה (${locationsProbe.check.httpCode ?? 'שגיאה'}).`);
        }
      }
      if (locationMismatchNote) diagnosisParts.push(locationMismatchNote.trim());
      if (envShadowNote) diagnosisParts.push(envShadowNote.trim());

      const diagnosisHebrew = diagnosisParts.join(' ');
      const status = this.emitStatus();
      const diagnostics: ArboxConnectionDiagnostics = {
        checkedAt: now,
        baseUrl: creds.baseUrl,
        apiKeySource: creds.apiKeySource,
        hasEnvApiKey: creds.hasEnvApiKey,
        hasDbApiKey: creds.hasDbApiKey,
        envOverridesDbKey: creds.envOverridesDbKey,
        authHeaderName: 'apiKey',
        authStandbyActive: Boolean(status.authStandbyActive),
        locations: locationsProbe.check,
        usersSearch: usersSearchProbe.check,
        schedule: scheduleProbe.check,
        locationValidation,
        diagnosisHebrew,
      };
      this.logLine(
        'info',
        'test_connection_ok',
        `source=${creds.apiKeySource} locations=${locationsProbe.check.status} usersSearch=${usersSearchProbe.check.status} schedule=${scheduleProbe.check.status}`
      );
      logActivity({
        category: 'bot_action',
        level: 'info',
        title: 'בדיקת חיבור ל-Arbox הצליחה',
        details: diagnosisHebrew,
      });
      return {
        ok: true,
        message: diagnosisHebrew,
        locationsCount,
        diagnostics,
        status,
      };
    }

    // /schedule probe failed — preserve or activate auth_standby without repeat-alert flooding
    const primaryErr =
      scheduleProbe.apiError ??
      new ArboxApiError('בדיקת הגישה ל-/schedule נכשלה.', 'server_error');

    let diagnosisHebrew: string;
    if (
      usersSearchProbe.check.status === 'ok' &&
      scheduleProbe.check.status === 'auth_error'
    ) {
      diagnosisHebrew =
        `מפתח ה-API הפעיל (מקור: ${creds.apiKeySource === 'env' ? 'ARBOX_API_KEY' : 'DB'}) תקין עבור חיפוש משתמשים (GET /v3/users/searchUser החזיר HTTP 200), אך נדחה (HTTP ${scheduleProbe.check.httpCode ?? '401/403'}) בקריאת לוח האימונים (GET /v3/schedule). הסיבה הסבירה: חסרה הרשאה/Scope ללוח אימונים (schedule) במפתח זה ב-Arbox, או מזהה סניף שאינו מורשה. מצב auth_standby נשמר כדי למנוע הצפת 401.` +
        locationMismatchNote +
        envShadowNote;
    } else if (
      usersSearchProbe.check.status === 'auth_error' &&
      scheduleProbe.check.status === 'auth_error'
    ) {
      diagnosisHebrew =
        `גם חיפוש משתמשים (users/searchUser) וגם לוח האימונים (schedule) החזירו שגיאת הרשאה (HTTP ${scheduleProbe.check.httpCode ?? '401/403'}). המפתח הפעיל (מקור: ${creds.apiKeySource === 'env' ? 'משתנה סביבה ARBOX_API_KEY' : 'DB'}) כנראה שגוי, פג תוקף או הוחלף. מצב auth_standby נשמר.` +
        envShadowNote;
    } else {
      diagnosisHebrew =
        `בדיקת לוח האימונים (GET /v3/schedule) נכשלה (HTTP ${scheduleProbe.check.httpCode ?? 'רשת'}): ${primaryErr.message}` +
        locationMismatchNote +
        envShadowNote;
    }

    const status = this.recordFailure('test_connection_schedule', primaryErr);
    const diagnostics: ArboxConnectionDiagnostics = {
      checkedAt: now,
      baseUrl: creds.baseUrl,
      apiKeySource: creds.apiKeySource,
      hasEnvApiKey: creds.hasEnvApiKey,
      hasDbApiKey: creds.hasDbApiKey,
      envOverridesDbKey: creds.envOverridesDbKey,
      authHeaderName: 'apiKey',
      authStandbyActive: Boolean(status.authStandbyActive),
      locations: locationsProbe.check,
      usersSearch: usersSearchProbe.check,
      schedule: scheduleProbe.check,
      locationValidation,
      diagnosisHebrew,
    };
    return {
      ok: false,
      message: diagnosisHebrew,
      locationsCount: locationsProbe.check.status === 'ok' ? locationsCount : undefined,
      diagnostics,
      status,
    };
  }

  async syncSchedule(options?: {
    fromDate?: string;
    toDate?: string;
    reason?: 'manual' | 'polling' | 'on_demand';
  }): Promise<{
    ok: boolean;
    syncedCount: number;
    error?: string;
    status: ArboxStatusSummary;
  }> {
    if (this.syncInFlight) {
      return this.syncInFlight;
    }

    const creds = this.resolveCredentials();
    if (!creds.apiKey) {
      const status = this.recordFailure(
        'sync_schedule',
        new ArboxApiError('ממתין להגדרת ARBOX_API_KEY בשרת.', 'pending_setup')
      );
      return { ok: false, syncedCount: 0, error: 'ממתין להגדרת מפתח API.', status };
    }

    // Circuit breaker: NEVER hammer Arbox on polling / on-demand while in 401/403 auth standby
    const reason = options?.reason ?? 'manual';
    if (reason !== 'manual' && this.isAuthStandbyActive()) {
      return {
        ok: false,
        syncedCount: 0,
        error: 'הסנכרון האוטומטי מול Arbox מושהה עקב שגיאת הרשאה (401/403). יש לבדוק את ARBOX_API_KEY ולהריץ בדיקת חיבור ידנית.',
        status: this.getStatusSummary(),
      };
    }

    // Shared rate-limit cooldown: blocks polling, on_demand, AND manual sync until cooldown expires
    if (this.isRateLimitCooldownActive()) {
      const rl = this.getRateLimitState();
      const waitLabel = formatHebrewCooldownRemaining(rl.remainingMs);
      this.logLine(
        'info',
        'sync_deferred_rate_limit',
        `reason=${reason} remainingSec=${rl.remainingSeconds} consecutive=${rl.consecutiveCount}`
      );
      return {
        ok: false,
        syncedCount: 0,
        error: `Arbox הגבילה זמנית את קצב הבקשות (HTTP 429). הסנכרון נדחה למשך ${waitLabel}.`,
        status: this.getStatusSummary(),
      };
    }

    const todayYmd = formatIsraelDateYmd(new Date());
    const fromDate = options?.fromDate ?? todayYmd;
    const toDate = options?.toDate ?? addDaysToYmd(todayYmd, DEFAULT_SYNC_WINDOW_DAYS);

    const run = async () => {
      const attemptAt = new Date().toISOString();
      updateStoredArboxConfig({ lastAttemptAt: attemptAt });
      this.emitStatus();

      try {
        const allSessions: ArboxSessionRecord[] = [];
        const seenIds = new Set<string>();
        const seenSlotKeys = new Set<string>();
        const limit = 200;
        const maxPages = 5;

        let totalRawItems = 0;
        let droppedOutOfRange = 0;
        let droppedLocationMismatch = 0;
        let droppedUnmapped = 0;

        for (let page = 1; page <= maxPages; page++) {
          const res = await this.requestJson<unknown>({
            method: 'GET',
            path: '/schedule',
            query: {
              location_id: creds.locationId,
              page,
              limit,
              from_date: fromDate,
              to_date: toDate,
            },
            operation: 'sync_schedule',
            allowDuringAuthStandby: reason === 'manual',
          });

          const rawItems = extractRawScheduleItems(res);
          totalRawItems += rawItems.length;
          let addedThisPage = 0;
          let sawItemBeforeOrInRange = false;
          let sawItemAfterRange = false;

          for (const item of rawItems) {
            if (!item || typeof item !== 'object') {
              droppedUnmapped++;
              continue;
            }
            const mapped = mapRawArboxScheduleItem(
              item as Record<string, unknown>,
              attemptAt,
              creds.locationId
            );
            if (!mapped) {
              droppedUnmapped++;
              continue;
            }
            if (mapped.date < fromDate) {
              droppedOutOfRange++;
              sawItemBeforeOrInRange = true;
              continue;
            }
            if (mapped.date > toDate) {
              droppedOutOfRange++;
              sawItemAfterRange = true;
              continue;
            }
            sawItemBeforeOrInRange = true;
            if (
              creds.locationId &&
              mapped.locationId &&
              mapped.locationId.trim() !== creds.locationId.trim()
            ) {
              droppedLocationMismatch++;
              continue;
            }
            if (seenIds.has(mapped.arboxScheduleId)) continue;
            const slotKey = `${mapped.date}|${mapped.startTime}|${mapped.name.trim().toLowerCase()}|${mapped.locationId ?? ''}`;
            if (seenSlotKeys.has(slotKey)) continue;
            seenIds.add(mapped.arboxScheduleId);
            seenSlotKeys.add(slotKey);
            allSessions.push(mapped);
            addedThisPage++;
          }

          if (rawItems.length < limit) {
            break;
          }
          // Stop if the page contained only items strictly after toDate, or no progress was made outside earlier dates
          if (addedThisPage === 0 && sawItemAfterRange && !sawItemBeforeOrInRange) {
            break;
          }
          if (addedThisPage === 0 && !sawItemBeforeOrInRange) {
            break;
          }
        }

        // Guard against wiping previously synced sessions when an on-demand narrow query
        // gets raw items back that do not match our date/location filter.
        const existingInRange = listArboxSessions({ fromDate, toDate, limit: 200 });
        const preserveExistingOnMismatch =
          reason === 'on_demand' &&
          allSessions.length === 0 &&
          totalRawItems > 0 &&
          existingInRange.length > 0;

        if (preserveExistingOnMismatch) {
          this.logLine(
            'error',
            'sync_schedule_empty_mismatch_preserved',
            `range=${fromDate}..${toDate} raw=${totalRawItems} outOfRange=${droppedOutOfRange} locMismatch=${droppedLocationMismatch} unmapped=${droppedUnmapped} preserved=${existingInRange.length}`
          );
          const status = this.emitStatus();
          return {
            ok: false,
            syncedCount: 0,
            error: 'תגובת Arbox לטווח התאריך לא התאימה לרשומות הקיימות — נשמרו הנתונים המסונכרנים האחרונים.',
            status,
          };
        }

        replaceArboxSessionsForRange(fromDate, toDate, allSessions);

        const withOccupancyCount = allSessions.filter(
          (s) => s.registeredCount !== null || s.maxCapacity !== null || s.availableSpots !== null
        ).length;
        this.logLine(
          'info',
          'sync_schedule_stats',
          `reason=${reason} range=${fromDate}..${toDate} raw=${totalRawItems} kept=${allSessions.length} withOccupancy=${withOccupancyCount} outOfRange=${droppedOutOfRange} locMismatch=${droppedLocationMismatch} unmapped=${droppedUnmapped}`
        );

        this.authStandbyKeyFingerprint = null;
        this.authStandbyUntilManualReset = false;
        this.clearRateLimitState('sync_schedule_ok');
        updateStoredArboxConfig({
          connectionStatus: 'connected',
          lastSyncAt: attemptAt,
          lastErrorMessage: null,
          lastErrorCode: null,
          resetErrorCount: true,
          authStandbyKeyFingerprint: null,
        });
        this.restartPollingIfActive();
        try {
          resolveSystemFault({
            alertKey: 'arbox_auth_error',
            title: 'חיבור והרשאה ל-Arbox חזרו לפעול',
            detail: `סנכרון לוח האימונים הצליח (${allSessions.length} אימונים).`,
          });
          resolveSystemFault({
            alertKey: 'arbox_repeated_failures',
            title: 'סנכרון Arbox חזר לפעול כסדרו',
            detail: `סונכרנו בהצלחה ${allSessions.length} אימונים (${fromDate} עד ${toDate}).`,
          });
        } catch {
          // Non-fatal
        }

        const status = this.emitStatus();
        this.logLine(
          'info',
          'sync_schedule_ok',
          `reason=${options?.reason ?? 'manual'} count=${allSessions.length} range=${fromDate}..${toDate}`
        );
        if (options?.reason === 'manual') {
          logActivity({
            category: 'bot_action',
            level: 'info',
            title: 'סנכרון ידני מ-Arbox הושלם',
            details: `סונכרנו ${allSessions.length} אימונים (${fromDate} עד ${toDate})`,
          });
        }
        return { ok: true, syncedCount: allSessions.length, status };
      } catch (err: unknown) {
        const apiErr =
          err instanceof ArboxApiError
            ? err
            : new ArboxApiError('שגיאה לא צפויה בסנכרון לוח האימונים מ-Arbox.', 'server_error');
        const status = this.recordFailure('sync_schedule', apiErr);
        return {
          ok: false,
          syncedCount: 0,
          error: apiErr.message,
          status,
        };
      }
    };

    const promise = run();
    this.syncInFlight = promise;
    this.syncInFlightRange = { fromDate, toDate };
    this.emitStatus();
    promise.finally(() => {
      if (this.syncInFlight === promise) {
        this.syncInFlight = null;
        this.syncInFlightRange = null;
        this.emitStatus();
      }
    });
    return promise;
  }

  async getSessionsForDateRange(params: {
    fromDate: string;
    toDate: string;
    allowRefresh?: boolean;
    forceRefresh?: boolean;
  }): Promise<{
    sessions: ArboxSessionRecord[];
    status: ArboxStatusSummary;
    freshness: 'fresh' | 'stale' | 'unavailable' | 'pending_setup';
    isLiveFetch?: boolean;
    lastLiveError?: string | null;
  }> {
    let status = this.getStatusSummary();
    if (status.connectionStatus === 'pending_setup') {
      return {
        sessions: [],
        status,
        freshness: 'pending_setup',
        isLiveFetch: false,
        lastLiveError: null,
      };
    }

    if (status.connectionStatus === 'auth_error' || this.isAuthStandbyActive()) {
      return {
        sessions: [],
        status,
        freshness: 'unavailable',
        isLiveFetch: false,
        lastLiveError: status.lastErrorMessage ?? 'שגיאת הרשאה מול Arbox (401/403)',
      };
    }

    let isLiveFetch = false;
    let lastLiveError: string | null = null;

    const shouldRefresh = Boolean(params.forceRefresh || (params.allowRefresh && !status.isDataFresh));
    if (shouldRefresh) {
      let coveredByInFlight = false;
      if (this.syncInFlight) {
        const activeRange = this.syncInFlightRange;
        const coversRequested = Boolean(
          activeRange &&
            activeRange.fromDate <= params.fromDate &&
            activeRange.toDate >= params.toDate
        );
        const waited = await this.syncInFlight;
        status = waited.status;
        if (coversRequested) {
          coveredByInFlight = true;
          isLiveFetch = waited.ok;
          if (!waited.ok) {
            lastLiveError = waited.error ?? waited.status.lastErrorMessage ?? null;
          }
        }
      }

      if (!coveredByInFlight) {
        const synced = await this.syncSchedule({
          fromDate: params.fromDate,
          toDate: params.toDate,
          reason: 'on_demand',
        });
        status = synced.status;
        isLiveFetch = synced.ok;
        if (!synced.ok) {
          lastLiveError = synced.error ?? synced.status.lastErrorMessage ?? null;
        }
      }

      // Never fall through and serve old cached sessions if the refresh just tripped auth_error!
      if (status.connectionStatus === 'auth_error' || this.isAuthStandbyActive()) {
        return {
          sessions: [],
          status,
          freshness: 'unavailable',
          isLiveFetch: false,
          lastLiveError: lastLiveError ?? status.lastErrorMessage ?? 'שגיאת הרשאה מול Arbox (401/403)',
        };
      }
    }

    const sessions = listArboxSessions({
      fromDate: params.fromDate,
      toDate: params.toDate,
      limit: 200,
    });

    if (params.forceRefresh && !isLiveFetch) {
      if (sessions.length > 0 && status.lastSyncAt) {
        return {
          sessions: sessions.map((s) => ({ ...s, syncStatus: 'stale' })),
          status,
          freshness: 'stale',
          isLiveFetch: false,
          lastLiveError,
        };
      }
      return {
        sessions: [],
        status,
        freshness: 'unavailable',
        isLiveFetch: false,
        lastLiveError,
      };
    }

    if (isLiveFetch || status.isDataFresh) {
      return {
        sessions,
        status,
        freshness: 'fresh',
        isLiveFetch,
        lastLiveError: null,
      };
    }

    if (sessions.length > 0 && status.lastSyncAt) {
      return {
        sessions: sessions.map((s) => ({ ...s, syncStatus: 'stale' })),
        status,
        freshness: 'stale',
        isLiveFetch: false,
        lastLiveError,
      };
    }

    return {
      sessions: [],
      status,
      freshness: 'unavailable',
      isLiveFetch: false,
      lastLiveError,
    };
  }

  /**
   * Future booking infrastructure using the documented Arbox v3 endpoint:
   * POST /schedule/bookSession { user_id, schedule_id, membership_user_id?, book_without_membership? }
   * Strictly gated:
   * - Requires bookingApiEnabled = true
   * - Requires explicitCustomerConfirmed = true
   * - Re-checks availability before submitting
   * - Blocks duplicate active bookings for the same conversation & schedule_id
   */
  async attemptConfirmedBooking(params: {
    conversationId: string;
    customerPhone: string;
    arboxScheduleId: string;
    sessionName: string;
    sessionDate: string;
    sessionTime: string;
    explicitCustomerConfirmed: boolean;
    arboxUserId?: number | null;
    membershipUserId?: number | null;
  }): Promise<
    | { ok: true; record: ArboxBookingRequestRecord; duplicate?: boolean }
    | {
        ok: false;
        reason:
          | 'missing_confirmation'
          | 'booking_disabled'
          | 'missing_arbox_user'
          | 'full'
          | 'unavailable'
          | 'api_error';
        message: string;
        record?: ArboxBookingRequestRecord;
      }
  > {
    if (!params.explicitCustomerConfirmed) {
      return {
        ok: false,
        reason: 'missing_confirmation',
        message: 'לא בוצעה הרשמה — נדרש אישור מפורש של הלקוח לפני כל פעולה.',
      };
    }

    const existing = findActiveArboxBooking(params.conversationId, params.arboxScheduleId);
    if (existing && existing.status === 'confirmed') {
      return { ok: true, record: existing, duplicate: true };
    }

    const config = this.getPublicConfig();
    if (!config.bookingApiEnabled) {
      const rec =
        existing ??
        createArboxBookingRequest({
          conversationId: params.conversationId,
          customerPhone: params.customerPhone,
          arboxScheduleId: params.arboxScheduleId,
          sessionName: params.sessionName,
          sessionDate: params.sessionDate,
          sessionTime: params.sessionTime,
          status: 'unsupported',
        });
      if (existing) {
        updateArboxBookingStatus({
          id: existing.id,
          status: 'unsupported',
          errorMessage: 'הרשמה ישירה דרך Arbox API אינה מופעלת עדיין.',
        });
      }
      return {
        ok: false,
        reason: 'booking_disabled',
        message: 'הרשמה אוטומטית ישירה מול Arbox אינה מופעלת כרגע בהגדרות המערכת.',
        record: rec,
      };
    }

    if (!config.hasApiKey) {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'חיבור Arbox ממתין להגדרה — לא ניתן לבצע הרשמה כרגע.',
      };
    }

    if (!params.arboxUserId || !Number.isInteger(params.arboxUserId)) {
      return {
        ok: false,
        reason: 'missing_arbox_user',
        message: 'חסר זיהוי מתאמן מאומת במערכת Arbox לצורך השלמת ההרשמה.',
      };
    }

    // Re-check live availability immediately before submitting booking
    const recheck = await this.getSessionsForDateRange({
      fromDate: params.sessionDate,
      toDate: params.sessionDate,
      allowRefresh: true,
      forceRefresh: true,
    });
    const sessionNow = recheck.sessions.find(
      (s) => s.arboxScheduleId === params.arboxScheduleId
    );
    if (!sessionNow || recheck.freshness === 'unavailable') {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'לא ניתן לאמת זמינות עדכנית מול Arbox כרגע, לכן לא בוצעה הרשמה.',
      };
    }
    if (sessionNow.availableSpots !== null && sessionNow.availableSpots <= 0) {
      return {
        ok: false,
        reason: 'full',
        message: 'האימון התמלא בינתיים, לכן לא בוצעה הרשמה.',
      };
    }

    const record =
      existing ??
      createArboxBookingRequest({
        conversationId: params.conversationId,
        customerPhone: params.customerPhone,
        arboxScheduleId: params.arboxScheduleId,
        sessionName: params.sessionName,
        sessionDate: params.sessionDate,
        sessionTime: params.sessionTime,
        status: 'awaiting_confirmation',
      });

    try {
      const payload: Record<string, unknown> = {
        user_id: params.arboxUserId,
        schedule_id: Number(params.arboxScheduleId) || params.arboxScheduleId,
      };
      if (params.membershipUserId && Number.isInteger(params.membershipUserId)) {
        payload.membership_user_id = params.membershipUserId;
      }

      const res = await this.requestJson<Record<string, unknown>>({
        method: 'POST',
        path: '/schedule/bookSession',
        body: payload,
        operation: 'book_session',
      });

      const bookingIdRaw = res.data?.id ?? res.data?.booking_id ?? null;
      const bookingId =
        bookingIdRaw !== null && bookingIdRaw !== undefined
          ? String(bookingIdRaw)
          : `confirmed_${Date.now()}`;

      const confirmed =
        updateArboxBookingStatus({
          id: record.id,
          status: 'confirmed',
          arboxBookingId: bookingId,
          errorMessage: null,
        }) ?? record;

      logActivity({
        category: 'bot_action',
        level: 'info',
        title: `הרשמה לאימון ב-Arbox אושרה (${params.sessionName})`,
        details: `${params.sessionDate} ${params.sessionTime} | bookingId=${bookingId}`,
        conversationId: params.conversationId,
      });

      return { ok: true, record: confirmed };
    } catch (err: unknown) {
      const apiErr =
        err instanceof ArboxApiError
          ? err
          : new ArboxApiError('שגיאה לא צפויה בביצוע ההרשמה מול Arbox.', 'server_error');
      this.recordFailure('book_session', apiErr);
      const failed =
        updateArboxBookingStatus({
          id: record.id,
          status: 'failed',
          errorMessage: apiErr.message,
        }) ?? record;
      return {
        ok: false,
        reason: 'api_error',
        message: apiErr.message,
        record: failed,
      };
    }
  }

  startPolling(): void {
    this.serviceActive = true;
    this.restartPollingIfActive();
  }

  private restartPollingIfActive(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (!this.serviceActive) return;

    const config = this.getPublicConfig();
    if (!config.hasApiKey) {
      this.logLine('info', 'polling_standby', 'pending_setup (no ARBOX_API_KEY configured)');
      return;
    }
    if (this.isAuthStandbyActive()) {
      this.logLine('error', 'polling_standby', 'auth_error standby (paused until API key changes or manual test succeeds)');
      return;
    }

    const intervalMs = Math.max(config.syncIntervalMinutes, 1) * 60_000;
    this.pollTimer = setInterval(() => {
      if (this.isAuthStandbyActive()) {
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        return;
      }
      if (this.syncInFlight) {
        this.logLine('info', 'polling_skipped_in_flight', 'Previous sync still running');
        return;
      }
      if (this.isRateLimitCooldownActive()) {
        const rl = this.getRateLimitState();
        this.logLine(
          'info',
          'polling_deferred_rate_limit',
          `remainingSec=${rl.remainingSeconds} consecutive=${rl.consecutiveCount}`
        );
        return;
      }
      void this.syncSchedule({ reason: 'polling' });
    }, intervalMs);
    this.pollTimer.unref?.();

    this.logLine('info', 'polling_started', `interval=${config.syncIntervalMinutes}m`);
  }

  stopPolling(): void {
    this.serviceActive = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async requestApiPathJson(params: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    apiPath: string;
    query?: Record<string, string | number | null | undefined>;
    body?: Record<string, unknown>;
    operation: string;
    timeoutMs?: number;
    defaultToBaseVersion?: boolean;
  }): Promise<{
    ok: boolean;
    httpStatus: number | null;
    payload: unknown;
    errorKind?: ArboxOperationErrorKind;
    errorMessage?: string;
    sanitizedResponse: string | null;
    ambiguousTimeout?: boolean;
  }> {
    const creds = this.resolveCredentials();
    if (!creds.apiKey) {
      return {
        ok: false,
        httpStatus: null,
        payload: null,
        errorKind: 'pending_setup',
        errorMessage: 'חיבור Arbox ממתין להגדרה — לא הוגדר ARBOX_API_KEY בשרת.',
        sanitizedResponse: null,
      };
    }
    if (this.isAuthStandbyActive()) {
      return {
        ok: false,
        httpStatus: 401,
        payload: null,
        errorKind: 'auth_error',
        errorMessage: 'הפניות ל-Arbox מושהות (auth_standby) עקב שגיאת הרשאה קודמת (401/403).',
        sanitizedResponse: null,
      };
    }
    if (this.isRateLimitCooldownActive()) {
      const rl = this.getRateLimitState();
      this.logLine(
        'info',
        'request_deferred_rate_limit',
        `operation=${params.operation} remainingSec=${rl.remainingSeconds}`
      );
      return {
        ok: false,
        httpStatus: 429,
        payload: null,
        errorKind: 'rate_limit',
        errorMessage: this.buildRateLimitCooldownError(params.operation).message,
        sanitizedResponse: null,
      };
    }

    let url: string;
    try {
      url = buildValidatedRootUrl(creds.baseUrl, params.apiPath, params.query, {
        defaultToBaseVersion: params.defaultToBaseVersion,
      });
    } catch (err) {
      return {
        ok: false,
        httpStatus: null,
        payload: null,
        errorKind: 'server_error',
        errorMessage: err instanceof Error ? sanitizeErrorText(err.message, creds.apiKey) : 'כתובת API אינה תקינה.',
        sanitizedResponse: null,
      };
    }
    const loggedPath = new URL(url).pathname;

    const isWrite = params.method !== 'GET';
    const maxAttempts = isWrite ? 1 : 2;
    const timeoutMs = params.timeoutMs ?? REQUEST_TIMEOUT_MS;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await this.throttleRequest();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const headers: Record<string, string> = {
          apiKey: creds.apiKey,
          Accept: 'application/json',
        };
        if (params.body !== undefined) {
          headers['Content-Type'] = 'application/json';
        }
        const res = await this.fetchImpl(url, {
          method: params.method,
          headers,
          body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);

        const rawText = await res.text();
        let parsed: unknown = null;
        let parseFailed = false;
        if (rawText && rawText.trim().length > 0) {
          try {
            parsed = JSON.parse(rawText);
          } catch {
            parseFailed = true;
          }
        }
        const sanitizedResponse = sanitizeArboxResponseForStorage(parsed ?? rawText, creds.apiKey);

        if (res.ok) {
          this.clearRateLimitState(params.operation);
          if (parseFailed) {
            return {
              ok: false,
              httpStatus: res.status,
              payload: null,
              errorKind: 'invalid_response',
              errorMessage: `תגובה לא תקינה (JSON לא תקף) מ-Arbox עבור ${params.operation}.`,
              sanitizedResponse,
            };
          }
          // Arbox v3/v1 sometimes returns HTTP 200 with { statusCode: 204, results_count: 0 } for empty results
          if (res.status === 204 || !rawText || !rawText.trim()) {
            return {
              ok: true,
              httpStatus: res.status,
              payload: null,
              errorKind: res.status === 204 ? undefined : 'empty_body',
              sanitizedResponse,
            };
          }
          return {
            ok: true,
            httpStatus: res.status,
            payload: parsed,
            sanitizedResponse,
          };
        }

        const safeBodyPreview = sanitizedResponse ? ` body=${sanitizedResponse.slice(0, 300)}` : '';
        if (res.status === 400 || res.status === 422) {
          this.logLine('error', params.operation, `HTTP ${res.status} path=${loggedPath}${safeBodyPreview}`);
          return {
            ok: false,
            httpStatus: res.status,
            payload: parsed,
            errorKind: 'validation',
            errorMessage: `שגיאת פרמטרים מ-Arbox (HTTP ${res.status}).`,
            sanitizedResponse,
          };
        }
        if (res.status === 401 || res.status === 403) {
          this.logLine('error', params.operation, `HTTP ${res.status} auth error path=${loggedPath}`);
          return {
            ok: false,
            httpStatus: res.status,
            payload: parsed,
            errorKind: 'auth_error',
            errorMessage: `שגיאת הרשאה מול Arbox (HTTP ${res.status}).`,
            sanitizedResponse,
          };
        }
        if (res.status === 404) {
          this.logLine('error', params.operation, `HTTP 404 path=${loggedPath}${safeBodyPreview}`);
          return {
            ok: false,
            httpStatus: 404,
            payload: parsed,
            errorKind: 'not_found',
            errorMessage: `המשאב לא נמצא ב-Arbox (HTTP 404).`,
            sanitizedResponse,
          };
        }
        if (res.status === 429) {
          // Activate shared cooldown immediately; NO rapid retry inside the same request
          const rlErr = this.activateRateLimitCooldown(
            res.headers?.get?.('retry-after') ?? null,
            params.operation
          );
          this.recordFailure(params.operation, rlErr);
          return {
            ok: false,
            httpStatus: 429,
            payload: parsed,
            errorKind: 'rate_limit',
            errorMessage: rlErr.message,
            sanitizedResponse,
          };
        }
        if (res.status >= 500) {
          if (!isWrite && attempt < maxAttempts - 1) {
            await new Promise((r) => setTimeout(r, 400));
            continue;
          }
          this.logLine('error', params.operation, `HTTP ${res.status} path=${loggedPath}${safeBodyPreview}`);
          return {
            ok: false,
            httpStatus: res.status,
            payload: parsed,
            errorKind: 'server_error',
            errorMessage: `שגיאת שרת ב-Arbox (HTTP ${res.status}).`,
            sanitizedResponse,
          };
        }

        this.logLine('error', params.operation, `HTTP ${res.status} path=${loggedPath}${safeBodyPreview}`);
        return {
          ok: false,
          httpStatus: res.status,
          payload: parsed,
          errorKind: 'server_error',
          errorMessage: `בקשה ל-Arbox נכשלה (HTTP ${res.status}).`,
          sanitizedResponse,
        };
      } catch (err: unknown) {
        clearTimeout(timer);
        const isAbort = err instanceof Error && err.name === 'AbortError';
        const safeMsg = sanitizeErrorText(
          err instanceof Error ? err.message : 'שגיאת רשת',
          creds.apiKey
        );
        if (isAbort || isWrite) {
          // NEVER blind-retry a write request or timed-out call — caller must reconcile first!
          return {
            ok: false,
            httpStatus: null,
            payload: null,
            errorKind: isAbort ? 'timeout' : 'network',
            errorMessage: isAbort
              ? `פג הזמן המוקצב לבקשה מול Arbox (${Math.round(timeoutMs / 1000)} שניות).`
              : `כשל תקשורת מול Arbox: ${safeMsg}`,
            sanitizedResponse: null,
            ambiguousTimeout: isWrite,
          };
        }
        if (attempt < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        return {
          ok: false,
          httpStatus: null,
          payload: null,
          errorKind: 'network',
          errorMessage: `כשל תקשורת מול Arbox: ${safeMsg}`,
          sanitizedResponse: null,
        };
      }
    }

    return {
      ok: false,
      httpStatus: null,
      payload: null,
      errorKind: 'server_error',
      errorMessage: 'כשל לא צפוי בתקשורת עם Arbox.',
      sanitizedResponse: null,
    };
  }

  /** Operation 1: Lookup customer(s) in Arbox by normalized phone number */
  async findUsersByPhone(rawPhone: string): Promise<ArboxCustomerLookupResult> {
    const candidates = buildIsraeliPhoneSearchCandidates(rawPhone);
    if (candidates.length === 0) {
      return {
        status: 'error',
        customers: [],
        errorKind: 'validation',
        errorMessage: 'מספר טלפון אינו תקין.',
      };
    }

    const ep = getArboxMembershipEndpointsConfig();
    const byUserId = new Map<string, ArboxCustomerRecord>();
    let lastError: ArboxCustomerLookupResult | null = null;

    for (const phoneCandidate of candidates) {
      const res = await this.requestApiPathJson({
        method: 'GET',
        apiPath: ep.searchUserPath,
        query: { type: 'phone', phone: phoneCandidate },
        operation: 'lookup_user_by_phone',
      });

      if (!res.ok) {
        if (res.errorKind === 'not_found') {
          continue;
        }
        lastError = {
          status: 'error',
          customers: [],
          errorKind: res.errorKind,
          httpStatus: res.httpStatus,
          errorMessage: res.errorMessage,
        };
        // Stop immediately on auth/pending_setup/rate_limit to avoid redundant requests
        if (
          res.errorKind === 'pending_setup' ||
          res.errorKind === 'auth_error' ||
          res.errorKind === 'rate_limit'
        ) {
          return lastError;
        }
        continue;
      }

      const items = extractArrayPayload(res.payload);
      for (const item of items) {
        const obj = asObject(item);
        if (!obj) continue;
        const userId = extractEntityId(obj.user_id ?? obj.id ?? obj.userId);
        if (!userId) continue;
        const firstName = asCleanString(obj.first_name ?? obj.firstName, 60);
        const lastName = asCleanString(obj.last_name ?? obj.lastName, 60);
        const fullName =
          asCleanString(obj.full_name ?? obj.fullName ?? obj.name, 100) ??
          ([firstName, lastName].filter(Boolean).join(' ') || null);
        byUserId.set(userId, {
          userId,
          firstName,
          lastName,
          fullName,
          phone: asCleanString(obj.phone ?? obj.mobile ?? obj.cellphone, 32),
          email: asCleanString(obj.email, 120),
          rawStatus: asCleanString(obj.status, 40),
        });
      }

      if (byUserId.size > 0) {
        break;
      }
    }

    const customers = Array.from(byUserId.values());
    if (customers.length === 1) {
      return { status: 'found', customers };
    }
    if (customers.length > 1) {
      return { status: 'ambiguous_multiple', customers };
    }
    if (lastError) {
      return lastError;
    }
    return { status: 'not_found', customers: [] };
  }

  /** Operations 2–4: Fetch memberships for a matched Arbox user and classify status */
  async getUserMemberships(
    userId: string,
    locationId?: string | null
  ): Promise<ArboxMembershipOperationResult<ArboxMembershipRecord[]>> {
    const cleanUserId = userId.trim();
    if (!cleanUserId) {
      return {
        ok: false,
        errorKind: 'validation',
        errorMessage: 'מזהה משתמש Arbox חסר.',
      };
    }

    const ep = getArboxMembershipEndpointsConfig();
    const creds = this.resolveCredentials();
    const effectiveLocation = locationId?.trim() || creds.locationId || undefined;

    const res = await this.requestApiPathJson({
      method: 'GET',
      apiPath: ep.membershipsPath,
      query: {
        user_id: cleanUserId,
        location_id: effectiveLocation,
      },
      operation: 'get_user_memberships',
    });

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.httpStatus,
        errorKind: res.errorKind,
        errorMessage: res.errorMessage,
        sanitizedResponse: res.sanitizedResponse,
      };
    }

    const todayYmd = formatIsraelDateYmd(new Date());
    const rawItems = extractArrayPayload(res.payload);
    const memberships: ArboxMembershipRecord[] = [];
    const seenIds = new Set<string>();

    for (const item of rawItems) {
      const obj = asObject(item);
      if (!obj) continue;
      // Strict ownership verification: reject memberships belonging to another user_id
      const recordUserId = extractEntityId(obj.user_id ?? obj.userId);
      if (recordUserId && recordUserId !== cleanUserId) {
        continue;
      }
      const membershipUserId = extractEntityId(
        obj.membership_user_id ?? obj.membershipUserId ?? obj.id
      );
      if (!membershipUserId || seenIds.has(membershipUserId)) continue;
      seenIds.add(membershipUserId);

      const statusInfo = classifyMembershipStatus(obj, todayYmd);
      const label =
        asCleanString(
          obj.membership_type_name ??
            obj.membership_name ??
            obj.name ??
            obj.title ??
            obj.plan_name,
          120
        ) ?? `מנוי #${membershipUserId}`;

      memberships.push({
        membershipUserId,
        userId: recordUserId ?? cleanUserId,
        label,
        status: statusInfo.status,
        rawStatus: statusInfo.rawStatus,
        startDate: extractDateYmd(obj.start_date ?? obj.startDate),
        endDate: extractDateYmd(obj.end_date ?? obj.expiration_date ?? obj.endDate),
        locationId: extractEntityId(obj.location_id ?? obj.locationId),
        isFrozen: statusInfo.isFrozen,
      });
    }

    return {
      ok: true,
      data: memberships,
      httpStatus: res.httpStatus,
      sanitizedResponse: res.sanitizedResponse,
    };
  }

  /** Operations 5–6: Fetch existing holds for a membership_user_id (fails closed if unconfigured) */
  async getMembershipHolds(
    membershipUserId: string,
    locationId?: string | null
  ): Promise<ArboxMembershipOperationResult<ArboxMembershipHoldRecord[]>> {
    const ep = getArboxMembershipEndpointsConfig();
    if (!ep.holdsListPath) {
      return {
        ok: false,
        errorKind: 'endpoint_not_configured',
        errorMessage: 'נתיב שליפת ההקפאות (ARBOX_HOLDS_LIST_PATH) לא הוגדר בשרת.',
      };
    }

    const cleanMuid = membershipUserId.trim();
    if (!cleanMuid) {
      return {
        ok: false,
        errorKind: 'validation',
        errorMessage: 'מזהה מנוי (membership_user_id) חסר.',
      };
    }

    const creds = this.resolveCredentials();
    const effectiveLocation = locationId?.trim() || creds.locationId || undefined;
    const paramsObj: Record<string, string | number> = {
      membership_user_id: cleanMuid,
      limit: 50,
      page: 1,
    };
    if (effectiveLocation) {
      paramsObj.location_id = effectiveLocation;
    }

    const res = await this.requestApiPathJson({
      method: ep.holdsListMethod,
      apiPath: ep.holdsListPath,
      query: ep.holdsListMethod === 'GET' ? paramsObj : undefined,
      body: ep.holdsListMethod === 'POST' ? paramsObj : undefined,
      operation: 'get_membership_holds',
      defaultToBaseVersion: true,
    });

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.httpStatus,
        errorKind: res.errorKind,
        errorMessage: res.errorMessage,
        sanitizedResponse: res.sanitizedResponse,
      };
    }

    const todayYmd = formatIsraelDateYmd(new Date());
    const rawItems = extractArrayPayload(res.payload);
    const holds: ArboxMembershipHoldRecord[] = [];
    const seenIds = new Set<string>();

    for (const item of rawItems) {
      const obj = asObject(item);
      if (!obj) continue;
      const recordMuid = extractEntityId(obj.membership_user_id ?? obj.membershipUserId);
      if (recordMuid && recordMuid !== cleanMuid) continue;
      const holdId = extractEntityId(obj.membership_hold_id ?? obj.membershipHoldId ?? obj.id);
      if (!holdId || seenIds.has(holdId)) continue;
      seenIds.add(holdId);

      const statusInfo = classifyHoldStatus(obj, todayYmd);
      holds.push({
        membershipHoldId: holdId,
        membershipUserId: recordMuid ?? cleanMuid,
        holdStartDate: extractDateYmd(obj.hold_start_date ?? obj.start_date),
        holdEndDate: extractDateYmd(obj.hold_end_date ?? obj.end_date),
        holdReasonId: extractEntityId(obj.hold_reason_id ?? obj.reason_id),
        comment: asCleanString(obj.comment ?? obj.notes, 240),
        status: statusInfo.status,
        rawStatus: statusInfo.rawStatus,
      });
    }

    return {
      ok: true,
      data: holds,
      httpStatus: res.httpStatus,
      sanitizedResponse: res.sanitizedResponse,
    };
  }

  /** Operation 7: Fetch hold reasons (strictly separate from cancel reasons; fails closed if unconfigured) */
  async getHoldReasons(
    _locationId?: string | null
  ): Promise<ArboxMembershipOperationResult<ArboxHoldReasonRecord[]>> {
    const ep = getArboxMembershipEndpointsConfig();
    if (!ep.holdReasonsPath) {
      return {
        ok: false,
        errorKind: 'endpoint_not_configured',
        errorMessage: 'נתיב סיבות ההקפאה (ARBOX_HOLD_REASONS_PATH) לא הוגדר בשרת.',
      };
    }

    const res = await this.requestApiPathJson({
      method: 'GET',
      apiPath: ep.holdReasonsPath,
      operation: 'get_hold_reasons',
      defaultToBaseVersion: true,
    });

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.httpStatus,
        errorKind: res.errorKind,
        errorMessage: res.errorMessage,
        sanitizedResponse: res.sanitizedResponse,
      };
    }

    const rawItems = extractArrayPayload(res.payload);
    const reasons: ArboxHoldReasonRecord[] = [];
    for (const item of rawItems) {
      const obj = asObject(item);
      if (!obj) continue;
      const id = extractEntityId(obj.hold_reason_id ?? obj.id);
      const label = asCleanString(obj.name ?? obj.label ?? obj.title ?? obj.reason, 120);
      if (!id || !label || !isValidHoldReasonId(id)) continue;
      const active = obj.active === undefined ? true : obj.active === true || obj.active === 1;
      if (!active) continue;
      reasons.push({ id, label, active });
    }

    return {
      ok: true,
      data: reasons,
      httpStatus: res.httpStatus,
      sanitizedResponse: res.sanitizedResponse,
    };
  }

  /** Operation 8: Create a membership hold in Arbox using exact observed field names */
  async createMembershipHold(params: {
    membershipUserId: string;
    holdStartDate: string;
    holdEndDate: string;
    holdReasonId?: string | null;
    comment?: string | null;
  }): Promise<ArboxMembershipOperationResult<{ membershipHoldId: string | null }>> {
    const ep = getArboxMembershipEndpointsConfig();
    if (!ep.holdsCreatePath) {
      return {
        ok: false,
        errorKind: 'endpoint_not_configured',
        errorMessage: 'נתיב יצירת ההקפאה (ARBOX_HOLDS_CREATE_PATH) לא הוגדר בשרת.',
      };
    }

    if (!params.membershipUserId.trim() || !params.holdStartDate.trim() || !params.holdEndDate.trim()) {
      return {
        ok: false,
        errorKind: 'validation',
        errorMessage: 'חסרים שדות חובה ליצירת הקפאה ב-Arbox.',
      };
    }
    if (params.holdEndDate < params.holdStartDate) {
      return {
        ok: false,
        errorKind: 'validation',
        errorMessage: 'תאריך סיום ההקפאה אינו יכול להיות מוקדם מתאריך ההתחלה.',
      };
    }

    // Hard block: Arbox requires a valid positive hold_reason_id. Never omit it, invent it, or default to 0.
    if (!isValidHoldReasonId(params.holdReasonId)) {
      return {
        ok: false,
        errorKind: 'validation',
        errorMessage: 'לא ניתן לבצע הקפאה אוטומטית ב-Arbox ללא hold_reason_id תקין ומאומת (לא נשלחה בקשה).',
      };
    }

    const cleanReasonId = String(params.holdReasonId).trim();
    const body: Record<string, unknown> = {
      membership_user_id: /^\d+$/.test(params.membershipUserId.trim())
        ? Number(params.membershipUserId.trim())
        : params.membershipUserId.trim(),
      hold_start_date: params.holdStartDate.trim(),
      hold_end_date: params.holdEndDate.trim(),
      hold_reason_id: Number(cleanReasonId),
    };
    if (params.comment && params.comment.trim()) {
      body.comment = params.comment.trim().slice(0, 240);
    }

    const res = await this.requestApiPathJson({
      method: ep.holdsCreateMethod,
      apiPath: ep.holdsCreatePath,
      body,
      operation: 'create_membership_hold',
      defaultToBaseVersion: true,
    });

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.httpStatus,
        errorKind: res.errorKind,
        errorMessage: res.errorMessage,
        sanitizedResponse: res.sanitizedResponse,
        ambiguousTimeout: res.ambiguousTimeout,
      };
    }

    const obj = asObject(res.payload);
    const dataObj = obj ? asObject(obj.data) ?? obj : null;
    const holdId = dataObj
      ? extractEntityId(dataObj.membership_hold_id ?? dataObj.membershipHoldId ?? dataObj.id)
      : null;

    return {
      ok: true,
      data: { membershipHoldId: holdId },
      httpStatus: res.httpStatus,
      sanitizedResponse: res.sanitizedResponse,
    };
  }

  /** Operation 9: Verify a created hold actually exists and is active/scheduled in Arbox */
  async verifyMembershipHoldCreated(params: {
    membershipUserId: string;
    holdStartDate: string;
    holdEndDate: string;
    holdId?: string | null;
    locationId?: string | null;
  }): Promise<{
    verified: boolean;
    inconclusive?: boolean;
    matchedHold: ArboxMembershipHoldRecord | null;
    reason: string;
  }> {
    const holdsRes = await this.getMembershipHolds(params.membershipUserId, params.locationId);
    if (!holdsRes.ok) {
      return {
        verified: false,
        inconclusive: true,
        matchedHold: null,
        reason: holdsRes.errorMessage ?? 'לא ניתן לאמת את ההקפאה מול Arbox.',
      };
    }
    const holds = holdsRes.data ?? [];
    const matched = holds.find((h) => {
      if (h.status === 'cancelled') return false;
      if (params.holdId && h.membershipHoldId === params.holdId) return true;
      return h.holdStartDate === params.holdStartDate && h.holdEndDate === params.holdEndDate;
    });
    if (matched) {
      return {
        verified: true,
        matchedHold: matched,
        reason: `אומת ב-Arbox (hold_id=${matched.membershipHoldId})`,
      };
    }
    return {
      verified: false,
      inconclusive: false,
      matchedHold: null,
      reason: 'ההקפאה לא נמצאה בבדיקת האימות לאחר הביצוע.',
    };
  }

  /** Operation 10: Cancel an existing membership hold (unfreeze) using exact observed field names */
  async cancelMembershipHold(params: {
    membershipUserId: string;
    membershipHoldId: string;
  }): Promise<ArboxMembershipOperationResult<{ membershipHoldId: string }>> {
    const ep = getArboxMembershipEndpointsConfig();
    if (!ep.holdsCancelPath) {
      return {
        ok: false,
        errorKind: 'endpoint_not_configured',
        errorMessage: 'נתיב ביטול ההקפאה (ARBOX_HOLDS_CANCEL_PATH) לא הוגדר בשרת.',
      };
    }

    const cleanMuid = params.membershipUserId.trim();
    const cleanHoldId = params.membershipHoldId.trim();
    if (!cleanMuid || !cleanHoldId) {
      return {
        ok: false,
        errorKind: 'validation',
        errorMessage: 'חסרים membership_user_id או membership_hold_id לביטול ההקפאה.',
      };
    }

    const body: Record<string, unknown> = {
      membership_user_id: /^\d+$/.test(cleanMuid) ? Number(cleanMuid) : cleanMuid,
      membership_hold_id: /^\d+$/.test(cleanHoldId) ? Number(cleanHoldId) : cleanHoldId,
    };

    const res = await this.requestApiPathJson({
      method: ep.holdsCancelMethod,
      apiPath: ep.holdsCancelPath,
      query:
        ep.holdsCancelMethod === 'DELETE'
          ? { membership_user_id: cleanMuid, membership_hold_id: cleanHoldId }
          : undefined,
      body: ep.holdsCancelMethod === 'DELETE' ? undefined : body,
      operation: 'cancel_membership_hold',
      defaultToBaseVersion: true,
    });

    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.httpStatus,
        errorKind: res.errorKind,
        errorMessage: res.errorMessage,
        sanitizedResponse: res.sanitizedResponse,
        ambiguousTimeout: res.ambiguousTimeout,
      };
    }

    return {
      ok: true,
      data: { membershipHoldId: cleanHoldId },
      httpStatus: res.httpStatus,
      sanitizedResponse: res.sanitizedResponse,
    };
  }

  /** Operation 11: Verify a hold is cancelled or no longer active in Arbox */
  async verifyMembershipHoldCancelled(params: {
    membershipUserId: string;
    membershipHoldId: string;
    locationId?: string | null;
  }): Promise<{
    verified: boolean;
    inconclusive?: boolean;
    reason: string;
  }> {
    const holdsRes = await this.getMembershipHolds(params.membershipUserId, params.locationId);
    if (!holdsRes.ok) {
      return {
        verified: false,
        inconclusive: true,
        reason: holdsRes.errorMessage ?? 'לא ניתן לאמת את ביטול ההקפאה מול Arbox.',
      };
    }
    const holds = holdsRes.data ?? [];
    const stillActive = holds.find(
      (h) =>
        h.membershipHoldId === params.membershipHoldId &&
        (h.status === 'active' || h.status === 'scheduled' || h.status === 'unknown')
    );
    if (!stillActive) {
      return {
        verified: true,
        reason: `ביטול ההקפאה אומת ב-Arbox (hold_id=${params.membershipHoldId})`,
      };
    }
    return {
      verified: false,
      inconclusive: false,
      reason: 'ההקפאה עדיין מופיעה כפעילה ב-Arbox לאחר ניסיון הביטול.',
    };
  }

  listErrors(limit = 50): ArboxErrorLogEntry[] {
    return listArboxErrorLogs(limit);
  }
}

export const arboxService = new ArboxService();
