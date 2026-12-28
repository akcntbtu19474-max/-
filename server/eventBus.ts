import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ServerEvent } from '../shared/types.ts';

export interface EventEnvelope<T extends ServerEvent = ServerEvent> {
  eventId: string;
  correlationId: string;
  traceId: string;
  source: string;
  timestamp: string;
  event: T;
}

export function createEventEnvelope<T extends ServerEvent>(
  event: T,
  meta?: {
    correlationId?: string;
    traceId?: string;
    source?: string;
    eventId?: string;
  }
): EventEnvelope<T> {
  const correlationId = meta?.correlationId?.trim() || `cor_${crypto.randomBytes(6).toString('hex')}`;
  return {
    eventId: meta?.eventId?.trim() || `evt_${crypto.randomBytes(8).toString('hex')}`,
    correlationId,
    traceId: meta?.traceId?.trim() || correlationId,
    source: meta?.source?.trim() || 'server',
    timestamp: new Date().toISOString(),
    event,
  };
}

class AppEventBus extends EventEmitter {
  publish(event: ServerEvent, meta?: { correlationId?: string; traceId?: string; source?: string }): void {
    const envelope = createEventEnvelope(event, meta);
    this.emit('app_event', event);
    this.emit('app_envelope', envelope);
  }

  publishWithTrace(
    event: ServerEvent,
    meta?: { correlationId?: string; traceId?: string; source?: string; eventId?: string }
  ): EventEnvelope {
    const envelope = createEventEnvelope(event, meta);
    this.emit('app_event', event);
    this.emit('app_envelope', envelope);
    return envelope;
  }

  subscribe(listener: (event: ServerEvent) => void): () => void {
    this.on('app_event', listener);
    return () => {
      this.off('app_event', listener);
    };
  }

  subscribeEnvelopes(listener: (envelope: EventEnvelope) => void): () => void {
    this.on('app_envelope', listener);
    return () => {
      this.off('app_envelope', listener);
    };
  }
}

export const eventBus = new AppEventBus();
eventBus.setMaxListeners(100);
