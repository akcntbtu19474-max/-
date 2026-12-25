export type PresenceState = 'composing' | 'paused';

export type SendPresenceFn = (jid: string, presence: PresenceState) => Promise<void>;

export function isPrivateCustomerJid(jid: string | null | undefined): boolean {
  if (!jid || typeof jid !== 'string') return false;
  const trimmed = jid.trim();
  if (!trimmed) return false;
  if (
    trimmed.endsWith('@g.us') ||
    trimmed.endsWith('@broadcast') ||
    trimmed.endsWith('@newsletter') ||
    trimmed === 'status@broadcast'
  ) {
    return false;
  }
  return trimmed.includes('@s.whatsapp.net') || trimmed.includes('@lid');
}

/**
 * Computes how long to keep the native WhatsApp "composing" typing indicator visible
 * before dispatching a reply.
 * - Urgent replies (errors, safety handoffs, admin commands) get 0ms extra delay.
 * - Normal replies aim for ~3000ms total composing visibility, scaled slightly by length
 *   (capped at 5000ms). If processing already took >= target, returns 0ms immediately.
 */
export function computeTypingDelayMs(params: {
  replyLength: number;
  elapsedMs: number;
  urgent?: boolean;
  minNormalMs?: number;
  maxNormalMs?: number;
}): number {
  if (params.urgent) return 0;
  const minMs = Math.max(0, params.minNormalMs ?? 3000);
  const maxMs = Math.max(minMs, params.maxNormalMs ?? 5000);
  const lengthBoost = Math.min(2000, Math.max(0, Math.floor((params.replyLength - 80) * 6)));
  const targetMs = Math.min(maxMs, minMs + lengthBoost);
  const elapsed = Math.max(0, params.elapsedMs);
  return Math.max(0, targetMs - elapsed);
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function withPresenceTimeout<T>(promise: Promise<T>, timeoutMs = 2500): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('presence_timeout')), timeoutMs);
    timer.unref?.();
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Reference-counted, race-safe controller for WhatsApp native typing presence.
 * - Never sends duplicate `composing` events for the same JID while already active.
 * - Only operates on private customer chats (rejects groups/broadcasts/newsletters).
 * - Guarantees `paused` cleanup on completion, error, timeout, abort, or disconnect.
 */
export class TypingPresenceController {
  private activeCounts = new Map<string, number>();
  private startedAtMs = new Map<string, number>();
  private lastSender = new Map<string, SendPresenceFn>();

  isActive(jid: string): boolean {
    return (this.activeCounts.get(jid) ?? 0) > 0;
  }

  getActiveCount(): number {
    return this.activeCounts.size;
  }

  async start(jid: string, sendPresence: SendPresenceFn | undefined): Promise<boolean> {
    if (!sendPresence || !isPrivateCustomerJid(jid)) return false;
    const prev = this.activeCounts.get(jid) ?? 0;
    this.activeCounts.set(jid, prev + 1);
    this.lastSender.set(jid, sendPresence);
    if (prev > 0) {
      // Already composing for this JID — avoid duplicate presence collision
      return true;
    }
    this.startedAtMs.set(jid, Date.now());
    try {
      await withPresenceTimeout(sendPresence(jid, 'composing'), 2500);
      return true;
    } catch {
      // Presence is best-effort UX — never fail a customer reply if socket rejects it
      return false;
    }
  }

  async stop(jid: string, sendPresence?: SendPresenceFn): Promise<void> {
    const prev = this.activeCounts.get(jid) ?? 0;
    if (prev <= 0) return;
    if (prev > 1) {
      this.activeCounts.set(jid, prev - 1);
      return;
    }
    this.activeCounts.delete(jid);
    this.startedAtMs.delete(jid);
    const fn = sendPresence ?? this.lastSender.get(jid);
    this.lastSender.delete(jid);
    if (!fn) return;
    try {
      await withPresenceTimeout(fn(jid, 'paused'), 2000);
    } catch {
      // Ignore cleanup errors on closing/disconnected sockets
    }
  }

  async waitRemainingTypingTime(params: {
    jid: string;
    replyLength: number;
    urgent?: boolean;
    signal?: AbortSignal;
    minNormalMs?: number;
    maxNormalMs?: number;
  }): Promise<number> {
    const started = this.startedAtMs.get(params.jid) ?? Date.now();
    const delayMs = computeTypingDelayMs({
      replyLength: params.replyLength,
      elapsedMs: Date.now() - started,
      urgent: params.urgent,
      minNormalMs: params.minNormalMs,
      maxNormalMs: params.maxNormalMs,
    });
    if (delayMs > 0) {
      await waitAbortable(delayMs, params.signal);
    }
    return delayMs;
  }

  async clearAll(): Promise<void> {
    const entries = Array.from(this.lastSender.entries());
    this.activeCounts.clear();
    this.startedAtMs.clear();
    this.lastSender.clear();
    await Promise.allSettled(
      entries.map(([jid, fn]) => withPresenceTimeout(fn(jid, 'paused'), 1500))
    );
  }
}
