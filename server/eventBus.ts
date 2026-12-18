import { EventEmitter } from 'node:events';
import type { ServerEvent } from '../shared/types.ts';

class AppEventBus extends EventEmitter {
  publish(event: ServerEvent): void {
    this.emit('app_event', event);
  }

  subscribe(listener: (event: ServerEvent) => void): () => void {
    this.on('app_event', listener);
    return () => {
      this.off('app_event', listener);
    };
  }
}

export const eventBus = new AppEventBus();
eventBus.setMaxListeners(100);
