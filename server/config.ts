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
export const ARBOX_DEFAULT_BASE_URL = `https://${ARBOX_ALLOWED_HOST}/api/public/v3`;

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
