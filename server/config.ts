import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PORT = Number(process.env.PORT) || 3000;

const rawDataDir = process.env.DATA_DIR?.trim();
export const DATA_DIR = rawDataDir ? path.resolve(rawDataDir) : path.resolve(process.cwd(), 'data');
export const DATA_DIR_IS_EXTERNAL = Boolean(rawDataDir);
export const DB_PATH = path.join(DATA_DIR, 'trainer_bot.db');
export const WA_AUTH_DB_PATH = path.join(DATA_DIR, 'wa_auth.db');
export const DEFAULT_HANDOFF_ALERT_PHONE = '0502792572';
export const DEFAULT_HANDOFF_ALERT_PHONES: readonly string[] = [
  '0502792572',
  '+972543936319',
];
export const PERMANENT_SYSTEM_ALERT_PHONES: readonly string[] = [
  '+972502792572',
  '+972543936319',
];

function parseEnvBoolean(value: string | undefined): boolean | null {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return null;
}

/**
 * Safe default: FALSE unless explicitly set to WHATSAPP_AUTO_START=true.
 * Prevents dev/preview environments (like AI Studio) from opening a competing live WhatsApp session.
 */
export function isWhatsAppAutoStartEnabled(): boolean {
  return parseEnvBoolean(process.env.WHATSAPP_AUTO_START) === true;
}

/**
 * Manual connect / QR pairing is permitted ONLY when WHATSAPP_AUTO_START=true (primary runtime)
 * OR WHATSAPP_ALLOW_MANUAL_CONNECT=true is explicitly set.
 */
export function isWhatsAppManualConnectAllowed(): boolean {
  if (isWhatsAppAutoStartEnabled()) return true;
  return parseEnvBoolean(process.env.WHATSAPP_ALLOW_MANUAL_CONNECT) === true;
}

export function isExternalAlertWebhookEnabled(): boolean {
  return (
    parseEnvBoolean(process.env.ALERT_WEBHOOK_ENABLED) === true &&
    Boolean(process.env.ALERT_WEBHOOK_URL?.trim())
  );
}

export const ARBOX_ALLOWED_HOST = 'arboxserver.arboxapp.com';
export const ARBOX_DEFAULT_API_ROOT_URL = `https://${ARBOX_ALLOWED_HOST}/api/public`;
export const ARBOX_DEFAULT_BASE_URL = `${ARBOX_DEFAULT_API_ROOT_URL}/v3`;

/**
 * Normalizes an Arbox API root URL to the official HTTPS host and /api/public prefix
 * (without a trailing /v3 or /v1) so both /v1/... and /v3/... paths resolve safely.
 */
export function normalizeArboxApiRootUrl(rawUrl: string | undefined): string {
  const candidate = rawUrl?.trim();
  if (!candidate) return ARBOX_DEFAULT_API_ROOT_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || parsed.hostname !== ARBOX_ALLOWED_HOST) {
      return ARBOX_DEFAULT_API_ROOT_URL;
    }
    const cleanPath = parsed.pathname
      .replace(/\/+$/, '')
      .replace(/\/v\d+$/i, '');
    if (!cleanPath || cleanPath === '/api') {
      return ARBOX_DEFAULT_API_ROOT_URL;
    }
    return `https://${ARBOX_ALLOWED_HOST}${cleanPath}`;
  } catch {
    return ARBOX_DEFAULT_API_ROOT_URL;
  }
}

/**
 * Normalizes an Arbox API v3 base URL to the official HTTPS host and /api/public/v3 prefix.
 * Handles common .env mistakes such as bare host or https://arboxserver.arboxapp.com/api/public (missing /v3).
 * Never throws and falls back to ARBOX_DEFAULT_BASE_URL on invalid/disallowed URLs.
 */
export function normalizeArboxBaseUrl(rawUrl: string | undefined): string {
  const candidate = rawUrl?.trim();
  if (!candidate) return ARBOX_DEFAULT_BASE_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || parsed.hostname !== ARBOX_ALLOWED_HOST) {
      return ARBOX_DEFAULT_BASE_URL;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (!cleanPath || cleanPath === '') {
      return ARBOX_DEFAULT_BASE_URL;
    }
    if (cleanPath === '/api/public') {
      return `https://${ARBOX_ALLOWED_HOST}/api/public/v3`;
    }
    if (cleanPath === '/api/public/v3' || cleanPath.endsWith('/v3')) {
      return `https://${ARBOX_ALLOWED_HOST}${cleanPath}`;
    }
    if (cleanPath === '/api') {
      return `https://${ARBOX_ALLOWED_HOST}/api/public/v3`;
    }
    return `https://${ARBOX_ALLOWED_HOST}${cleanPath}`;
  } catch {
    return ARBOX_DEFAULT_BASE_URL;
  }
}

export function getArboxEnvConfig(): {
  apiKey: string | null;
  baseUrl: string;
  locationId: string | null;
  syncIntervalMinutes: number;
} {
  const rawKey = process.env.ARBOX_API_KEY?.trim() || null;
  const baseUrl = normalizeArboxBaseUrl(process.env.ARBOX_BASE_URL);
  const rawLocation = process.env.ARBOX_LOCATION_ID?.trim() || null;
  const rawInterval = Number(process.env.ARBOX_SYNC_INTERVAL_MINUTES);
  const syncIntervalMinutes =
    Number.isFinite(rawInterval) && rawInterval >= 1 && rawInterval <= 60
      ? Math.round(rawInterval)
      : 5;

  return {
    apiKey: rawKey,
    baseUrl,
    locationId: rawLocation,
    syncIntervalMinutes,
  };
}

export interface ArboxMembershipEndpointsConfig {
  searchUserPath: string;
  membershipsPath: string;
  holdsListPath: string | null;
  holdsListMethod: 'GET' | 'POST';
  holdsCreatePath: string | null;
  holdsCreateMethod: 'POST' | 'PATCH';
  holdsCancelPath: string | null;
  holdsCancelMethod: 'POST' | 'DELETE' | 'PATCH';
  holdReasonsPath: string | null;
}

function normalizeOptionalApiPath(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  // Reject absolute URLs or traversal attempts — only relative paths under /api/public
  if (/^https?:/i.test(trimmed) || trimmed.includes('..') || /\s/.test(trimmed)) {
    return null;
  }
  const stripped = trimmed.startsWith('/api/public/')
    ? trimmed.slice('/api/public'.length)
    : trimmed;
  return stripped.startsWith('/') ? stripped : `/${stripped}`;
}

function normalizeHttpMethod<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  fallback: T
): T {
  const upper = raw?.trim().toUpperCase();
  if (upper && (allowed as readonly string[]).includes(upper)) {
    return upper as T;
  }
  return fallback;
}

/**
 * Resolves Arbox membership & hold endpoints.
 * Verified defaults:
 * - /v3/users/searchUser (verified HTTP 200 in production docs check)
 * - /v1/users/memberships (provided directly from Arbox internal API documentation)
 * Unverified endpoints MUST be explicitly supplied via environment variables;
 * when unset they remain null so the server fails closed instead of guessing URLs.
 */
export function getArboxMembershipEndpointsConfig(): ArboxMembershipEndpointsConfig {
  return {
    searchUserPath: normalizeOptionalApiPath(process.env.ARBOX_SEARCH_USER_PATH) ?? '/v3/users/searchUser',
    membershipsPath: normalizeOptionalApiPath(process.env.ARBOX_MEMBERSHIPS_PATH) ?? '/v1/users/memberships',
    holdsListPath: normalizeOptionalApiPath(process.env.ARBOX_HOLDS_LIST_PATH),
    holdsListMethod: normalizeHttpMethod(process.env.ARBOX_HOLDS_LIST_METHOD, ['GET', 'POST'] as const, 'GET'),
    holdsCreatePath: normalizeOptionalApiPath(process.env.ARBOX_HOLDS_CREATE_PATH),
    holdsCreateMethod: normalizeHttpMethod(process.env.ARBOX_HOLDS_CREATE_METHOD, ['POST', 'PATCH'] as const, 'POST'),
    holdsCancelPath: normalizeOptionalApiPath(process.env.ARBOX_HOLDS_CANCEL_PATH),
    holdsCancelMethod: normalizeHttpMethod(
      process.env.ARBOX_HOLDS_CANCEL_METHOD,
      ['POST', 'DELETE', 'PATCH'] as const,
      'POST'
    ),
    holdReasonsPath: normalizeOptionalApiPath(process.env.ARBOX_HOLD_REASONS_PATH),
  };
}

export function ensureDataDirectory(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function deriveEncryptionKey(): Buffer | null {
  const raw = process.env.WA_CREDENTIALS_KEY?.trim();
  if (!raw) {
    return null;
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function encryptCredentialPayload(plaintext: string): string {
  const key = deriveEncryptionKey();
  if (!key) {
    return plaintext;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptCredentialPayload(stored: string): string {
  if (!stored.startsWith('enc:v1:')) {
    return stored;
  }
  const key = deriveEncryptionKey();
  if (!key) {
    throw new Error('WA_CREDENTIALS_KEY is required to decrypt stored WhatsApp credentials.');
  }
  const parts = stored.split(':');
  if (parts.length !== 5) {
    throw new Error('Invalid encrypted credential format.');
  }
  const iv = Buffer.from(parts[2], 'base64');
  const tag = Buffer.from(parts[3], 'base64');
  const encrypted = Buffer.from(parts[4], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}
