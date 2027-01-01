export function normalizePhoneNumber(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') {
    return null;
  }

  let trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  // Reject inputs containing alphabetic characters (other than WhatsApp JID suffix if passed)
  const jidPart = trimmed.includes('@') ? trimmed.split('@')[0] : trimmed;
  const deviceClean = jidPart.includes(':') ? jidPart.split(':')[0] : jidPart;

  if (/[a-zA-Z\u0590-\u05FF]/.test(deviceClean)) {
    return null;
  }

  // Strip allowed formatting characters
  let digits = deviceClean.replace(/[\s\-().+]/g, '');
  if (!/^\d+$/.test(digits)) {
    return null;
  }

  // Handle international 00 prefix (e.g. 00972501234567)
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  // Handle Israeli local & international variants
  if (digits.startsWith('9720') && digits.length >= 12) {
    // Fix common mistake: +972-050... -> 97250...
    digits = `972${digits.slice(4)}`;
  } else if (digits.startsWith('05') && digits.length === 10) {
    digits = `972${digits.slice(1)}`;
  } else if (/^0[23489]\d{7}$/.test(digits)) {
    digits = `972${digits.slice(1)}`;
  } else if (/^5\d{8}$/.test(digits)) {
    digits = `972${digits}`;
  }

  // Validate E.164 digit length bounds (9 to 15 digits; Israeli 972XXXXXXXXX is 11-12)
  if (digits.length < 9 || digits.length > 15) {
    return null;
  }

  if (digits.startsWith('972') && (digits.length < 11 || digits.length > 12)) {
    return null;
  }

  return digits;
}

export function extractPhoneFromJid(jid: string | undefined | null): string {
  if (!jid) return '';
  const base = jid.split('@')[0] || '';
  const clean = base.split(':')[0] || '';
  return normalizePhoneNumber(clean) ?? clean;
}

export function formatInternationalPhoneE164(
  raw: string | null | undefined
): string | null {
  const digits = normalizePhoneNumber(raw);
  return digits ? `+${digits}` : null;
}

export function phoneToWhatsAppJid(
  raw: string | null | undefined
): string | null {
  const digits = normalizePhoneNumber(raw);
  return digits ? `${digits}@s.whatsapp.net` : null;
}

export function parsePhoneListE164(
  input: string | readonly string[] | null | undefined
): string[] {
  const parts: string[] = Array.isArray(input)
    ? input.flatMap((item) => (typeof item === 'string' ? item.split(/[,;\n]+/) : []))
    : typeof input === 'string'
      ? input.split(/[,;\n]+/)
      : [];

  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const e164 = formatInternationalPhoneE164(trimmed);
    if (e164 && !seen.has(e164)) {
      seen.add(e164);
      result.push(e164);
    }
  }
  return result;
}

/**
 * Masks a phone number for logs and admin-facing error strings (e.g. +972502792572 -> +972******572).
 * NEVER use this value for sending, DB storage, lookups, or deduplication keys.
 */
export function maskPhoneForLog(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '***';
  const trimmed = raw.trim();
  if (!trimmed) return '***';
  const clean = trimmed.split('@')[0]?.split(':')[0]?.replace(/[\s\-().]/g, '') ?? '';
  const hasPlus = clean.startsWith('+');
  const digits = clean.replace(/\D/g, '');
  if (digits.length <= 4) return '***';
  if (digits.length <= 6) {
    return `${hasPlus ? '+' : ''}${digits.slice(0, 1)}***${digits.slice(-2)}`;
  }
  const prefixLen = digits.startsWith('972') ? 3 : 3;
  const suffixLen = 3;
  const maskedCount = Math.max(3, digits.length - prefixLen - suffixLen);
  return `${hasPlus ? '+' : ''}${digits.slice(0, prefixLen)}${'*'.repeat(maskedCount)}${digits.slice(-suffixLen)}`;
}

/**
 * Redacts E.164 and Israeli mobile/landline phone numbers inside free-form log/error text.
 */
export function maskPhonesInText(text: string): string {
  if (!text) return '';
  return text.replace(
    /(?:\+972|00972|972)[-\s]?\d{1,2}[-\s]?\d{3}[-\s]?\d{4}|05\d[-\s]?\d{3}[-\s]?\d{4}|\+\d{9,15}/g,
    (match) => maskPhoneForLog(match)
  );
}
