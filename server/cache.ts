import type { BotSettings, StudioClassItem } from '../shared/types.ts';
import { normalizePhoneNumber } from './phone.ts';
import {
  formatDaySchedule,
  formatFullScheduleCompact,
  PRICING_BLOCK,
  WEEKLY_SCHEDULE,
} from './studioKnowledge.ts';

export interface ClassTypeOccurrence {
  day: string;
  time: string;
  name: string;
}

export interface StudioKnowledgeIndex {
  pricingBlock: string;
  fullScheduleCompact: string;
  dayScheduleText: Map<string, string>;
  usesCanonicalPricing: boolean;
  usesCanonicalSchedule: boolean;
  classOccurrences: ClassTypeOccurrence[];
}

class RuntimeCacheStore {
  private botSettings: BotSettings | null = null;
  private blockedPhones: Set<string> | null = null;
  private manualTakeovers = new Map<string, boolean>();
  private studioIndex: StudioKnowledgeIndex | null = null;
  private geminiQuotaCooldownUntil = new Map<string, number>();
  private timedEntries = new Map<string, { value: unknown; expiresAt: number }>();

  getBotSettings(loader: () => BotSettings): BotSettings {
    if (!this.botSettings) {
      this.botSettings = loader();
    }
    return this.botSettings;
  }

  setBotSettings(settings: BotSettings): void {
    this.botSettings = settings;
    // Rebuild compiled studio index if custom settings changed
    this.studioIndex = null;
  }

  invalidateBotSettings(): void {
    this.botSettings = null;
    this.studioIndex = null;
  }

  getBlockedPhones(loader: () => string[]): Set<string> {
    if (!this.blockedPhones) {
      const list = loader();
      const set = new Set<string>();
      for (const p of list) {
        const norm = normalizePhoneNumber(p) ?? p;
        if (norm) set.add(norm);
      }
      this.blockedPhones = set;
    }
    return this.blockedPhones;
  }

  isPhoneBlocked(phoneOrJid: string, loader: () => string[]): boolean {
    const normalized = normalizePhoneNumber(phoneOrJid);
    if (!normalized) return false;
    return this.getBlockedPhones(loader).has(normalized);
  }

  invalidateBlockedPhones(): void {
    this.blockedPhones = null;
  }

  getManualTakeover(
    conversationId: string,
    loader: (id: string) => boolean
  ): boolean {
    const cached = this.manualTakeovers.get(conversationId);
    if (cached !== undefined) {
      return cached;
    }
    const fresh = loader(conversationId);
    this.manualTakeovers.set(conversationId, fresh);
    return fresh;
  }

  setManualTakeover(conversationId: string, manualTakeover: boolean): void {
    this.manualTakeovers.set(conversationId, manualTakeover);
  }

  invalidateConversationTakeover(conversationId: string): void {
    this.manualTakeovers.delete(conversationId);
  }

  getStudioIndex(settings: BotSettings): StudioKnowledgeIndex {
    if (this.studioIndex) {
      return this.studioIndex;
    }

    const dayScheduleText = new Map<string, string>();
    const classOccurrences: ClassTypeOccurrence[] = [];

    for (const [day, items] of Object.entries(WEEKLY_SCHEDULE)) {
      dayScheduleText.set(day, formatDaySchedule(day));
      for (const item of items as StudioClassItem[]) {
        classOccurrences.push({ day, time: item.time, name: item.name });
      }
    }

    const pricingText = settings.pricingInfo.trim();
    const usesCanonicalPricing =
      !pricingText ||
      (pricingText.includes('410') &&
        pricingText.includes('50') &&
        pricingText.includes('450'));

    const scheduleSource = `${settings.businessInfo}\n${settings.workingHours}`.trim();
    const usesCanonicalSchedule =
      !scheduleSource ||
      (scheduleSource.includes('08:30') && scheduleSource.includes('פונקציונלי'));

    this.studioIndex = {
      pricingBlock: PRICING_BLOCK,
      fullScheduleCompact: formatFullScheduleCompact(),
      dayScheduleText,
      usesCanonicalPricing,
      usesCanonicalSchedule,
      classOccurrences,
    };

    return this.studioIndex;
  }

  markModelRateLimited(model: string, cooldownMs = 20000): void {
    this.geminiQuotaCooldownUntil.set(model, Date.now() + cooldownMs);
  }

  isModelInCooldown(model: string): boolean {
    const until = this.geminiQuotaCooldownUntil.get(model);
    if (!until) return false;
    if (Date.now() >= until) {
      this.geminiQuotaCooldownUntil.delete(model);
      return false;
    }
    return true;
  }

  getTimed<T>(key: string, ttlMs: number, loader: () => T): T {
    const now = Date.now();
    const existing = this.timedEntries.get(key);
    if (existing && existing.expiresAt > now) {
      return existing.value as T;
    }
    const fresh = loader();
    // Cap map growth defensively
    if (this.timedEntries.size > 100) {
      for (const [k, v] of this.timedEntries.entries()) {
        if (v.expiresAt <= now) this.timedEntries.delete(k);
      }
    }
    this.timedEntries.set(key, { value: fresh, expiresAt: now + ttlMs });
    return fresh;
  }

  invalidatePrefix(prefix: string): void {
    for (const k of this.timedEntries.keys()) {
      if (k.startsWith(prefix)) this.timedEntries.delete(k);
    }
  }

  clearAll(): void {
    this.botSettings = null;
    this.blockedPhones = null;
    this.manualTakeovers.clear();
    this.studioIndex = null;
    this.geminiQuotaCooldownUntil.clear();
    this.timedEntries.clear();
  }
}

export const runtimeCache = new RuntimeCacheStore();
