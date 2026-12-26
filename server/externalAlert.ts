import crypto from 'node:crypto';
import net from 'node:net';
import { isExternalAlertWebhookEnabled } from './config.ts';

export interface ExternalAlertPayload {
  event: string;
  severity: 'warning' | 'critical';
  title: string;
  details: string;
  timestamp: string;
  source: 'nolimits-whatsapp-bot';
}

export interface ExternalAlertSendResult {
  sent: boolean;
  skippedReason?: 'disabled' | 'invalid_url' | 'timeout' | 'http_error' | 'network_error';
  statusCode?: number;
  error?: string;
}

function isBlockedIpv4Parts(parts: number[]): boolean {
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIpAddress(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    clean === 'localhost' ||
    clean === 'localhost.localdomain' ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    return isBlockedIpv4Parts(clean.split('.').map(Number));
  }

  if (ipVersion === 6) {
    if (clean === '::1' || clean === '::') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) return true;
    // Unwrap IPv4-mapped IPv6 addresses in dotted-quad (::ffff:127.0.0.1) or hex (::ffff:7f00:1) form
    const mappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(clean);
    if (mappedDotted) {
      return isBlockedIpv4Parts(mappedDotted[1].split('.').map(Number));
    }
    const mappedHex = /^(?:0{0,4}:){0,5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(clean);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return isBlockedIpv4Parts([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
    }
    if (clean.startsWith('::ffff:')) {
      const rest = clean.slice('::ffff:'.length);
      if (net.isIP(rest) === 4) {
        return isBlockedIpv4Parts(rest.split('.').map(Number));
      }
      return true;
    }
    return false;
  }

  return false;
}

export function validateExternalWebhookUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || isBlockedIpAddress(parsed.hostname)) return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isExternalWebhookConfigured(): boolean {
  if (!isExternalAlertWebhookEnabled()) return false;
  const rawUrl = process.env.ALERT_WEBHOOK_URL?.trim() || '';
  return Boolean(validateExternalWebhookUrl(rawUrl));
}

/**
 * Out-of-band external webhook alert sender (Slack/Discord/Make/Zapier/custom HTTPS endpoint).
 * Designed specifically to notify the operator even when WhatsApp itself is disconnected.
 * Never throws, never sends when disabled, and never exposes URLs or secrets in logs/errors.
 */
export async function sendExternalAlertWebhook(
  payload: Omit<ExternalAlertPayload, 'source' | 'timestamp'> & { timestamp?: string }
): Promise<ExternalAlertSendResult> {
  if (!isExternalAlertWebhookEnabled()) {
    return { sent: false, skippedReason: 'disabled' };
  }

  const rawUrl = process.env.ALERT_WEBHOOK_URL?.trim() || '';
  const targetUrl = validateExternalWebhookUrl(rawUrl);
  if (!targetUrl) {
    return {
      sent: false,
      skippedReason: 'invalid_url',
      error: 'ALERT_WEBHOOK_URL חייב להיות כתובת HTTPS ציבורית ותקינה.',
    };
  }

  const body: ExternalAlertPayload = {
    event: payload.event.slice(0, 80),
    severity: payload.severity,
    title: payload.title.slice(0, 200),
    details: payload.details.slice(0, 1000),
    timestamp: payload.timestamp ?? new Date().toISOString(),
    source: 'nolimits-whatsapp-bot',
  };
  const bodyJson = JSON.stringify(body);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'NoLimitsBot-Monitor/1.0',
  };

  const secret = process.env.ALERT_WEBHOOK_SECRET?.trim();
  if (secret) {
    const signature = crypto.createHmac('sha256', secret).update(bodyJson, 'utf8').digest('hex');
    headers['X-NoLimits-Signature'] = `sha256=${signature}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  timer.unref?.();

  try {
    const response = await fetch(targetUrl.toString(), {
      method: 'POST',
      headers,
      body: bodyJson,
      signal: controller.signal,
      redirect: 'error',
    });
    if (!response.ok) {
      return {
        sent: false,
        skippedReason: 'http_error',
        statusCode: response.status,
        error: `Webhook החזיר סטטוס HTTP ${response.status}`,
      };
    }
    return { sent: true, statusCode: response.status };
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      sent: false,
      skippedReason: isAbort ? 'timeout' : 'network_error',
      error: isAbort
        ? 'פג זמן ההמתנה לשליחת Webhook (5 שניות)'
        : 'שגיאת רשת בשליחת Webhook חיצוני',
    };
  } finally {
    clearTimeout(timer);
  }
}
