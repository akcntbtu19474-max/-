import {
  ARBOX_ALLOWED_HOST,
  ARBOX_DEFAULT_BASE_URL,
  getArboxEnvConfig,
} from './config.ts';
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
  ArboxConnectionStatus,
  ArboxErrorLogEntry,
  ArboxKeySource,
  ArboxSessionRecord,
  ArboxStatusSummary,
} from '../shared/types.ts';

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RETRIES = 2;
const MIN_REQUEST_SPACING_MS = 250;
const DEFAULT_SYNC_WINDOW_DAYS = 14;
const ISRAEL_TZ = 'Asia/Jerusalem';

export const ARBOX_WEBHOOK_NOTE =
  'בתיעוד הרשמי של Arbox API v3 לא מפורסם API עצמאי לרישום Webhooks ישירים (אירועי Webhooks מועברים לרוב דרך Zapier/Make). לכן המערכת משתמשת במנגנון Polling מבוקר מהשרת (ברירת מחדל: כל 5 דקות) + סנכרון ידני. הנתונים אינם מוצגים כ"זמן אמת" אם עברו את סף העדכניות.';

type FetchLike = typeof fetch;

interface ArboxApiResponse<T = unknown> {
  statusCode?: number;
  data?: T;
  extra?: Record<string, unknown>;
}

export class ArboxApiError extends Error {
  readonly statusCode: number | null;
  readonly kind: 'pending_setup' | 'auth_error' | 'rate_limit' | 'validation' | 'server_error' | 'timeout' | 'network';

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

function maskApiKey(key: string | null): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

function sanitizeErrorText(raw: string, activeKey?: string | null): string {
  let clean = raw.replace(/\s+/g, ' ').trim();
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
  const matchHm = trimmed.match(/(\d{1,2}):(\d{2})/);
  if (!matchHm) return null;
  const hh = matchHm[1]!.padStart(2, '0');
  const mm = matchHm[2]!;
  return `${hh}:${mm}`;
}

function extractDateYmd(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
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
  const idRaw = raw.schedule_id ?? raw.id ?? raw.session_id;
  const arboxScheduleId =
    typeof idRaw === 'number' || typeof idRaw === 'string'
      ? String(idRaw).trim()
      : '';
  if (!arboxScheduleId) return null;

  const name =
    asCleanString(raw.class_name) ??
    asCleanString(raw.title) ??
    asCleanString(raw.name) ??
    asCleanString(
      (raw.class as Record<string, unknown> | undefined)?.name
    ) ??
    'אימון';

  const date =
    extractDateYmd(raw.date) ??
    extractDateYmd(raw.session_date) ??
    extractDateYmd(raw.start_date) ??
    extractDateYmd(raw.start_time) ??
    extractDateYmd(raw.start);
  if (!date) return null;

  const startTime =
    extractTimeHm(raw.start_time) ??
    extractTimeHm(raw.hour) ??
    extractTimeHm(raw.time) ??
    extractTimeHm(raw.start);
  if (!startTime) return null;

  const endTime =
    extractTimeHm(raw.end_time) ?? extractTimeHm(raw.end) ?? null;

  const classType =
    asCleanString(raw.class_type) ??
    asCleanString(raw.category_name) ??
    asCleanString(raw.type) ??
    null;

  // Coach name only if explicitly provided as a staff field (never trainee data)
  const coachName =
    asCleanString(raw.coach_name) ??
    asCleanString(raw.instructor_name) ??
    asCleanString(raw.coach) ??
    null;

  const maxCapacity =
    asNonNegativeInt(raw.max_users) ??
    asNonNegativeInt(raw.capacity) ??
    asNonNegativeInt(raw.max_participants) ??
    asNonNegativeInt(raw.limit) ??
    null;

  const registeredCount =
    asNonNegativeInt(raw.booked_count) ??
    asNonNegativeInt(raw.registered_count) ??
    asNonNegativeInt(raw.bookings_count) ??
    asNonNegativeInt(raw.registered) ??
    asNonNegativeInt(raw.participants_count) ??
    null;

  // Compute available spots strictly only when BOTH real capacity and real registered count are available
  // (or when Arbox explicitly provides available_spots)
  const explicitAvailable =
    asNonNegativeInt(raw.available_spots) ??
    asNonNegativeInt(raw.spots_left) ??
    asNonNegativeInt(raw.remaining_spots);

  const availableSpots =
    explicitAvailable !== null
      ? explicitAvailable
      : maxCapacity !== null && registeredCount !== null
        ? Math.max(0, maxCapacity - registeredCount)
        : null;

  const waitlistCount =
    asNonNegativeInt(raw.waitlist_count) ??
    asNonNegativeInt(raw.standby_count) ??
    asNonNegativeInt(raw.waiting_list_count) ??
    null;

  const sessionStatus =
    asCleanString(raw.status, 40) ??
    (raw.is_cancelled === true || raw.cancelled === true ? 'cancelled' : null);

  const locRaw = raw.location_id ?? raw.branch_id ?? fallbackLocationId;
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
  const safeBase = new URL(baseUrl);
  if (safeBase.protocol !== 'https:' || safeBase.hostname !== ARBOX_ALLOWED_HOST) {
    throw new ArboxApiError(
      'כתובת השרת של Arbox אינה מורשית (מותר רק HTTPS לדומיין הרשמי arboxserver.arboxapp.com).',
      'server_error'
    );
  }
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const full = new URL(`${safeBase.toString().replace(/\/+$/, '')}${normalizedPath}`);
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

export class ArboxService {
  private pollTimer: NodeJS.Timeout | null = null;
  private syncInFlight: Promise<{ ok: boolean; syncedCount: number; error?: string; status: ArboxStatusSummary }> | null = null;
  private inFlightGets = new Map<string, Promise<unknown>>();
  private lastRequestAtMs = 0;
  private fetchImpl: FetchLike = fetch;
  private serviceActive = false;

  /** Strictly for automated tests with mock fetch — never used in production */
  setFetchForTesting(customFetch: FetchLike | null): void {
    this.fetchImpl = customFetch ?? fetch;
  }

  private resolveCredentials(): {
    apiKey: string | null;
    apiKeySource: ArboxKeySource;
    baseUrl: string;
    locationId: string | null;
  } {
    const envCfg = getArboxEnvConfig();
    const dbCfg = getStoredArboxConfig();

    const apiKey = envCfg.apiKey || dbCfg.apiKeyPlaintext || null;
    const apiKeySource: ArboxKeySource = envCfg.apiKey
      ? 'env'
      : dbCfg.apiKeyPlaintext
        ? 'db'
        : 'none';

    return {
      apiKey,
      apiKeySource,
      baseUrl: envCfg.baseUrl || ARBOX_DEFAULT_BASE_URL,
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
      apiKeyMasked: maskApiKey(creds.apiKey),
      encryptionEnabled: Boolean(process.env.WA_CREDENTIALS_KEY?.trim()),
      updatedAt: dbCfg.updatedAt,
    };
  }

  getStatusSummary(): ArboxStatusSummary {
    const dbCfg = getStoredArboxConfig();
    const config = this.getPublicConfig();

    let connectionStatus: ArboxConnectionStatus = dbCfg.connectionStatus;
    if (!config.hasApiKey) {
      connectionStatus = 'pending_setup';
    } else if (connectionStatus === 'pending_setup') {
      connectionStatus = 'disconnected';
    }

    const lastSyncMs = dbCfg.lastSyncAt ? Date.parse(dbCfg.lastSyncAt) : NaN;
    const dataAgeSeconds = !Number.isNaN(lastSyncMs)
      ? Math.max(0, Math.round((Date.now() - lastSyncMs) / 1000))
      : null;
    const isDataFresh =
      connectionStatus === 'connected' &&
      dataAgeSeconds !== null &&
      dataAgeSeconds <= config.freshnessTtlMinutes * 60;

    return {
      connectionStatus,
      serviceActive: this.serviceActive,
      syncInProgress: Boolean(this.syncInFlight),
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
  }): Promise<ArboxApiResponse<T>> {
    const creds = this.resolveCredentials();
    if (!creds.apiKey) {
      throw new ArboxApiError(
        'חיבור Arbox ממתין להגדרה — לא הוגדר ARBOX_API_KEY בשרת.',
        'pending_setup'
      );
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
            const retryAfterSec = Number(res.headers.get('retry-after'));
            const waitMs =
              Number.isFinite(retryAfterSec) && retryAfterSec > 0
                ? Math.min(retryAfterSec * 1000, 5000)
                : 800 * (attempt + 1);
            lastError = new ArboxApiError(
              'חריגה ממגבלת קצב הבקשות של Arbox (429).',
              'rate_limit',
              429
            );
            if (attempt < MAX_RETRIES) {
              await new Promise((r) => setTimeout(r, waitMs));
              continue;
            }
            throw lastError;
          }

          if (res.status >= 500) {
            lastError = new ArboxApiError(
              `שגיאת שרת ב-Arbox (HTTP ${res.status}).`,
              'server_error',
              res.status
            );
            if (attempt < MAX_RETRIES) {
              await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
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
          : 'server_error';

    updateStoredArboxConfig({
      connectionStatus: status,
      lastAttemptAt: new Date().toISOString(),
      lastErrorMessage: err.message,
      lastErrorCode: err.statusCode,
      incrementErrorCount: err.kind !== 'pending_setup',
    });

    if (err.kind !== 'pending_setup') {
      logArboxError({
        operation,
        statusCode: err.statusCode,
        message: err.message,
      });
      this.logLine('error', operation, `code=${err.statusCode ?? 'none'} ${err.message}`);
      logActivity({
        category: 'error',
        level: 'error',
        title: `שגיאה בחיבור ל-Arbox (${operation})`,
        details: err.message,
      });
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
      // Reset connection status when API key changes
      const envKey = getArboxEnvConfig().apiKey;
      const hasNewKey = Boolean(envKey || (input.apiKey && input.apiKey.trim()));
      patch.connectionStatus = hasNewKey ? 'disconnected' : 'pending_setup';
      patch.lastErrorMessage = null;
      patch.lastErrorCode = null;
    }

    updateStoredArboxConfig(patch);
    this.restartPollingIfActive();
    return this.emitStatus();
  }

  clearStoredApiKey(): ArboxStatusSummary {
    const envKey = getArboxEnvConfig().apiKey;
    updateStoredArboxConfig({
      apiKey: null,
      connectionStatus: envKey ? 'disconnected' : 'pending_setup',
      lastErrorMessage: null,
      lastErrorCode: null,
    });
    if (!envKey) {
      this.stopPolling();
    }
    return this.emitStatus();
  }

  async testConnection(): Promise<{
    ok: boolean;
    message: string;
    locationsCount?: number;
    status: ArboxStatusSummary;
  }> {
    const now = new Date().toISOString();
    updateStoredArboxConfig({ lastAttemptAt: now });

    try {
      const creds = this.resolveCredentials();
      const res = await this.requestJson<unknown>({
        method: 'GET',
        path: '/locations',
        query: creds.locationId ? { location_id: creds.locationId } : undefined,
        operation: 'test_connection',
      });

      const list = Array.isArray(res.data) ? res.data : [];
      updateStoredArboxConfig({
        connectionStatus: 'connected',
        lastErrorMessage: null,
        lastErrorCode: null,
      });
      const status = this.emitStatus();
      this.logLine('info', 'test_connection_ok', `locations=${list.length}`);
      logActivity({
        category: 'bot_action',
        level: 'info',
        title: 'בדיקת חיבור ל-Arbox הצליחה',
        details: `סניפים שזוהו: ${list.length}`,
      });
      return {
        ok: true,
        message: `החיבור ל-Arbox תקין (זוהו ${list.length} סניפים).`,
        locationsCount: list.length,
        status,
      };
    } catch (err: unknown) {
      const apiErr =
        err instanceof ArboxApiError
          ? err
          : new ArboxApiError('שגיאה לא צפויה בבדיקת החיבור.', 'server_error');
      const status = this.recordFailure('test_connection', apiErr);
      return {
        ok: false,
        message: apiErr.message,
        status,
      };
    }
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
        const limit = 200;
        const maxPages = 5;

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
          });

          const rawItems = Array.isArray(res.data) ? res.data : [];
          for (const item of rawItems) {
            if (!item || typeof item !== 'object') continue;
            const mapped = mapRawArboxScheduleItem(
              item as Record<string, unknown>,
              attemptAt,
              creds.locationId
            );
            if (!mapped) continue;
            if (mapped.date < fromDate || mapped.date > toDate) continue;
            if (seenIds.has(mapped.arboxScheduleId)) continue;
            seenIds.add(mapped.arboxScheduleId);
            allSessions.push(mapped);
          }

          if (rawItems.length < limit) {
            break;
          }
        }

        replaceArboxSessionsForRange(fromDate, toDate, allSessions);
        updateStoredArboxConfig({
          connectionStatus: 'connected',
          lastSyncAt: attemptAt,
          lastErrorMessage: null,
          lastErrorCode: null,
          resetErrorCount: false,
        });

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
    this.emitStatus();
    promise.finally(() => {
      if (this.syncInFlight === promise) {
        this.syncInFlight = null;
        this.emitStatus();
      }
    });
    return promise;
  }

  async getSessionsForDateRange(params: {
    fromDate: string;
    toDate: string;
    allowRefresh?: boolean;
  }): Promise<{
    sessions: ArboxSessionRecord[];
    status: ArboxStatusSummary;
    freshness: 'fresh' | 'stale' | 'unavailable' | 'pending_setup';
  }> {
    let status = this.getStatusSummary();
    if (status.connectionStatus === 'pending_setup') {
      return { sessions: [], status, freshness: 'pending_setup' };
    }

    if (params.allowRefresh && !status.isDataFresh && !this.syncInFlight) {
      const synced = await this.syncSchedule({
        fromDate: params.fromDate,
        toDate: params.toDate,
        reason: 'on_demand',
      });
      status = synced.status;
    }

    const sessions = listArboxSessions({
      fromDate: params.fromDate,
      toDate: params.toDate,
      limit: 200,
    });

    if (status.isDataFresh) {
      return { sessions, status, freshness: 'fresh' };
    }

    if (sessions.length > 0 && status.lastSyncAt) {
      return {
        sessions: sessions.map((s) => ({ ...s, syncStatus: 'stale' })),
        status,
        freshness: 'stale',
      };
    }

    return { sessions: [], status, freshness: 'unavailable' };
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

    const intervalMs = Math.max(config.syncIntervalMinutes, 1) * 60_000;
    this.pollTimer = setInterval(() => {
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

  listErrors(limit = 50): ArboxErrorLogEntry[] {
    return listArboxErrorLogs(limit);
  }
}

export const arboxService = new ArboxService();
