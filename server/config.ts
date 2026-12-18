import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PORT = Number(process.env.PORT) || 3000;
export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const DB_PATH = path.join(DATA_DIR, 'trainer_bot.db');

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
