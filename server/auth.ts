import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getAdminPasscodeHash, saveAdminPasscodeHash } from './db.ts';

const IN_MEMORY_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET?.trim() || IN_MEMORY_SESSION_SECRET;
}

function getEnvAdminPasscode(): string | null {
  const val = process.env.ADMIN_PASSCODE?.trim();
  return val ? val : null;
}

export function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasscodeHash(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(passcode, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

export function verifyAdminPasscode(passcode: string): boolean {
  const envPasscode = getEnvAdminPasscode();
  if (envPasscode !== null) {
    const a = Buffer.from(passcode, 'utf8');
    const b = Buffer.from(envPasscode, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
  const storedHash = getAdminPasscodeHash();
  if (!storedHash) {
    return false;
  }
  return verifyPasscodeHash(passcode, storedHash);
}

export function isAdminSetupRequired(): boolean {
  if (getEnvAdminPasscode() !== null) {
    return false;
  }
  return !getAdminPasscodeHash();
}

export function claimInitialAdminPasscode(passcode: string): boolean {
  if (getEnvAdminPasscode() !== null) {
    return false;
  }
  if (getAdminPasscodeHash()) {
    return false;
  }
  const hashed = hashPasscode(passcode);
  return saveAdminPasscodeHash(hashed);
}

interface TokenPayload {
  sub: 'admin';
  jti?: string;
  iat: number;
  exp: number;
}

const revokedTokenHashes = new Map<string, number>();

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function pruneRevokedTokens(nowSec: number): void {
  if (revokedTokenHashes.size < 200) return;
  for (const [hash, exp] of revokedTokenHashes.entries()) {
    if (exp <= nowSec) revokedTokenHashes.delete(hash);
  }
}

export function issueAdminToken(): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = {
    sub: 'admin',
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + 60 * 60 * 24, // 24 hours
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function revokeAdminToken(token: string | undefined | null): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded] = parts;
  const now = Math.floor(Date.now() / 1000);
  let exp = now + 60 * 60 * 24;
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<TokenPayload>;
    if (typeof parsed.exp === 'number' && Number.isFinite(parsed.exp)) {
      if (parsed.exp <= now) return false;
      exp = parsed.exp;
    }
  } catch {
    return false;
  }
  pruneRevokedTokens(now);
  revokedTokenHashes.set(hashToken(token), exp);
  return true;
}

export function verifyAdminToken(token: string | undefined | null): boolean {
  if (!token || typeof token !== 'string') {
    return false;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return false;
  }
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<TokenPayload>;
    const now = Math.floor(Date.now() / 1000);
    if (parsed.sub !== 'admin' || typeof parsed.exp !== 'number' || parsed.exp <= now) {
      return false;
    }
    const revokedExp = revokedTokenHashes.get(hashToken(token));
    if (revokedExp !== undefined) {
      if (revokedExp <= now) revokedTokenHashes.delete(hashToken(token));
      else return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!verifyAdminToken(token)) {
    res.status(401).json({
      error: 'נדרשת הזדהות מנהל לגישה לאזור הניהול.',
      code: 'UNAUTHORIZED',
    });
    return;
  }
  next();
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message: string;
}) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - options.windowMs;

    const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= options.maxRequests) {
      res.status(429).json({
        error: options.message,
        code: 'RATE_LIMITED',
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);

    // Periodic pruning so memory stays bounded
    if (hits.size > 500) {
      for (const [ip, timestamps] of hits.entries()) {
        const alive = timestamps.filter((t) => t > cutoff);
        if (alive.length === 0) hits.delete(ip);
        else hits.set(ip, alive);
      }
    }

    next();
  };
}

