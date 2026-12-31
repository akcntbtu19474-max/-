/**
 * Redacts secrets, bearer tokens, Israeli phone numbers, and long hex strings
 * from operational log lines and persisted error messages.
 */
export function sanitizeLogText(raw: string): string {
  return String(raw || '')
    .replace(/(?:AIza|sk-|sk_live_|sk_test_|rk_live_|rk_test_|pk_live_|ghp_|xox[baprs]-)[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/(SESSION_SECRET|WA_CREDENTIALS_KEY|GEMINI_API_KEY|ARBOX_API_KEY|PASSWORD|SECRET|TOKEN)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\b(?:\+?972|0)[ -]?5\d[ -]?\d{3}[ -]?\d{4}\b/g, '[PHONE_REDACTED]')
    .replace(/[A-Fa-f0-9]{48,}/g, '[REDACTED_HEX]')
    .slice(0, 240);
}
