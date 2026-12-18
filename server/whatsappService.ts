import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  extractMessageContent,
  fetchLatestBaileysVersion,
  useSqliteAuthState,
  type WASocket,
  type WAMessage,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { DATA_DIR, ensureDataDirectory } from './config.ts';
import {
  getBotSettings,
  getConversationById,
  hasProcessedWaMessage,
  insertMessage,
  logActivity,
  markWaMessageProcessed,
  setConversationManualTakeover,
  upsertConversation,
} from './db.ts';
import { eventBus } from './eventBus.ts';
import {
  generateTrainerBotReply,
  transcribeVoiceMessage,
} from './geminiService.ts';
import type { WhatsAppState } from '../shared/types.ts';

const WA_AUTH_DB_PATH = path.join(DATA_DIR, 'wa_auth.db');
const silentLogger = pino({ level: 'silent' });

export function extractPhoneFromJid(jid: string | undefined | null): string {
  if (!jid) return '';
  const base = jid.split('@')[0] || '';
  return base.split(':')[0] || '';
}

type ClassifiedIncomingMessage =
  | { kind: 'ignore' }
  | { kind: 'text'; text: string }
  | { kind: 'voice'; mimeType: string }
  | { kind: 'unsupported'; label: string };

export function classifyIncomingMessage(msg: WAMessage): ClassifiedIncomingMessage {
  const m = extractMessageContent(msg.message) ?? msg.message;
  if (!m) {
    return { kind: 'ignore' };
  }

  // Ignore protocol/reaction/system notifications so they don't create noisy threads
  if (m.protocolMessage || m.reactionMessage || m.senderKeyDistributionMessage) {
    const hasRealBody = Boolean(
      m.conversation ||
        m.extendedTextMessage ||
        m.audioMessage ||
        m.imageMessage ||
        m.videoMessage ||
        m.documentMessage ||
        m.stickerMessage ||
        m.locationMessage ||
        m.contactMessage
    );
    if (!hasRealBody) {
      return { kind: 'ignore' };
    }
  }

  const textCandidates = [
    m.conversation,
    m.extendedTextMessage?.text,
    m.imageMessage?.caption,
    m.videoMessage?.caption,
    m.documentMessage?.caption,
    m.buttonsResponseMessage?.selectedDisplayText,
    m.listResponseMessage?.title,
  ];

  for (const candidate of textCandidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return { kind: 'text', text: candidate.trim() };
    }
  }

  if (m.audioMessage) {
    return {
      kind: 'voice',
      mimeType: m.audioMessage.mimetype || 'audio/ogg',
    };
  }

  if (m.imageMessage) return { kind: 'unsupported', label: 'תמונה ללא טקסט' };
  if (m.videoMessage) return { kind: 'unsupported', label: 'וידאו ללא טקסט' };
  if (m.documentMessage) return { kind: 'unsupported', label: 'מסמך' };
  if (m.stickerMessage) return { kind: 'unsupported', label: 'מדבקה (Sticker)' };
  if (m.locationMessage || m.liveLocationMessage) {
    return { kind: 'unsupported', label: 'מיקום' };
  }
  if (m.contactMessage || m.contactsArrayMessage) {
    return { kind: 'unsupported', label: 'איש קשר' };
  }
  if (m.pollCreationMessage) {
    return { kind: 'unsupported', label: 'סקר' };
  }

  return { kind: 'unsupported', label: 'פורמט הודעה שאינו נתמך' };
}

function removeAuthDatabaseFiles(): void {
  const suffixes = ['', '-wal', '-shm'];
  for (const suffix of suffixes) {
    const filePath = `${WA_AUTH_DB_PATH}${suffix}`;
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore cleanup failures
      }
    }
  }
}

export interface WhatsAppTransport {
  ownJid?: string | null;
  sendText: (jid: string, text: string) => Promise<{ key?: { id?: string | null } } | undefined>;
  downloadAudio: (msg: WAMessage) => Promise<Buffer>;
}

class WhatsAppManager {
  private sock: WASocket | null = null;
  private authClose: (() => void) | null = null;
  private manualDisconnect = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private connectInFlight: Promise<WhatsAppState> | null = null;
  private conversationQueues = new Map<string, Promise<void>>();

  private state: WhatsAppState = {
    status: 'disconnected',
    qrCodeDataUrl: null,
    connectedPhone: null,
    connectedName: null,
    lastError: null,
    updatedAt: new Date().toISOString(),
  };

  getState(): WhatsAppState {
    return { ...this.state };
  }

  private setState(partial: Partial<WhatsAppState>): void {
    this.state = {
      ...this.state,
      ...partial,
      updatedAt: new Date().toISOString(),
    };
    eventBus.publish({ type: 'whatsapp_state', payload: this.getState() });
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private cleanupSocket(): void {
    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners('connection.update');
        this.sock.ev.removeAllListeners('creds.update');
        this.sock.ev.removeAllListeners('messages.upsert');
        this.sock.end(undefined);
      } catch {
        // Ignore socket teardown errors
      }
      this.sock = null;
    }
    if (this.authClose) {
      try {
        this.authClose();
      } catch {
        // Ignore auth close errors
      }
      this.authClose = null;
    }
  }

  async restoreIfPaired(): Promise<void> {
    if (!fs.existsSync(WA_AUTH_DB_PATH)) {
      return;
    }
    try {
      const auth = await useSqliteAuthState({
        dbPath: WA_AUTH_DB_PATH,
        driver: 'better-sqlite3',
      });
      const isPaired = Boolean(auth.state.creds?.me?.id);
      auth.close();
      if (isPaired) {
        logActivity({
          category: 'whatsapp',
          level: 'info',
          title: 'נמצאו פרטי חיבור שמורים — משחזר חיבור WhatsApp',
          details: null,
        });
        await this.connect();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'שגיאה בבדיקת סשן שמור';
      logActivity({
        category: 'error',
        level: 'error',
        title: 'כשל בשחזור חיבור WhatsApp שמור',
        details: msg,
      });
    }
  }

  async connect(): Promise<WhatsAppState> {
    if (this.connectInFlight) {
      return this.connectInFlight;
    }
    if (this.state.status === 'connected' && this.sock) {
      return this.getState();
    }

    this.connectInFlight = this.performConnect().finally(() => {
      this.connectInFlight = null;
    });
    return this.connectInFlight;
  }

  private async performConnect(): Promise<WhatsAppState> {
    ensureDataDirectory();
    this.clearReconnectTimer();
    this.cleanupSocket();
    this.manualDisconnect = false;

    this.setState({
      status: 'connecting',
      qrCodeDataUrl: null,
      lastError: null,
    });

    logActivity({
      category: 'whatsapp',
      level: 'info',
      title: 'מאתחל חיבור WhatsApp Web',
      details: null,
    });

    try {
      const auth = await useSqliteAuthState({
        dbPath: WA_AUTH_DB_PATH,
        driver: 'better-sqlite3',
      });
      this.authClose = auth.close;

      try {
        fs.chmodSync(WA_AUTH_DB_PATH, 0o600);
      } catch {
        // Ignore if chmod unsupported
      }

      let version: [number, number, number] | undefined;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch {
        version = undefined;
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: auth.state,
        logger: silentLogger,
        browser: Browsers.ubuntu('Chrome'),
        markOnlineOnConnect: false,
        syncFullHistory: false,
        generateHighQualityLinkPreview: false,
      });

      this.sock = sock;

      sock.ev.on('creds.update', async () => {
        try {
          await auth.saveCreds();
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'שגיאה בשמירת פרטי חיבור';
          logActivity({
            category: 'error',
            level: 'error',
            title: 'שגיאה בשמירת פרטי אימות WhatsApp',
            details: msg,
          });
        }
      });

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            const qrCodeDataUrl = await QRCode.toDataURL(qr, {
              width: 320,
              margin: 2,
              color: {
                dark: '#0f172a',
                light: '#ffffff',
              },
            });
            this.setState({
              status: 'qr_ready',
              qrCodeDataUrl,
              connectedPhone: null,
              connectedName: null,
              lastError: null,
            });
            logActivity({
              category: 'whatsapp',
              level: 'info',
              title: 'נוצר קוד QR חדש לחיבור WhatsApp',
              details: 'ממתין לסריקה ממכשיר הטלפון.',
            });
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'שגיאה ביצירת תמונת QR';
            this.setState({
              status: 'error',
              qrCodeDataUrl: null,
              lastError: msg,
            });
          }
        }

        if (connection === 'open') {
          this.reconnectAttempts = 0;
          const phone = extractPhoneFromJid(sock.user?.id);
          const name = sock.user?.name || null;

          this.setState({
            status: 'connected',
            qrCodeDataUrl: null,
            connectedPhone: phone || null,
            connectedName: name,
            lastError: null,
          });

          logActivity({
            category: 'whatsapp',
            level: 'info',
            title: 'WhatsApp מחובר ומאומת בהצלחה',
            details: phone ? `מספר מחובר: ${phone}` : null,
          });
        }

        if (connection === 'close') {
          const boomError = lastDisconnect?.error as
            | { output?: { statusCode?: number }; message?: string }
            | undefined;
          const statusCode = boomError?.output?.statusCode;
          const errorMessage = boomError?.message || 'החיבור לשרתי WhatsApp נסגר';

          this.cleanupSocket();

          if (this.manualDisconnect) {
            this.setState({
              status: 'disconnected',
              qrCodeDataUrl: null,
              connectedPhone: null,
              connectedName: null,
              lastError: null,
            });
            return;
          }

          if (statusCode === DisconnectReason.loggedOut) {
            removeAuthDatabaseFiles();
            this.reconnectAttempts = 0;
            this.setState({
              status: 'disconnected',
              qrCodeDataUrl: null,
              connectedPhone: null,
              connectedName: null,
              lastError: 'המכשיר נותק מחשבון הוואטסאפ. יש להתחבר ולסרוק QR מחדש.',
            });
            logActivity({
              category: 'whatsapp',
              level: 'warning',
              title: 'החיבור ל-WhatsApp בוטל מהטלפון (Logged Out)',
              details: 'פרטי הסשן נוקו מהשרת.',
            });
            return;
          }

          const shouldReconnect =
            statusCode === DisconnectReason.restartRequired ||
            statusCode === DisconnectReason.connectionLost ||
            statusCode === DisconnectReason.timedOut ||
            statusCode === DisconnectReason.connectionClosed ||
            this.reconnectAttempts < 4;

          if (shouldReconnect && this.reconnectAttempts < 5) {
            this.reconnectAttempts += 1;
            const delayMs = Math.min(1500 * this.reconnectAttempts, 8000);
            this.setState({
              status: 'connecting',
              qrCodeDataUrl: null,
              lastError: null,
            });
            logActivity({
              category: 'whatsapp',
              level: 'warning',
              title: `החיבור נסגר — מנסה להתחבר מחדש (ניסיון ${this.reconnectAttempts})`,
              details: errorMessage,
            });
            this.reconnectTimer = setTimeout(() => {
              void this.connect();
            }, delayMs);
          } else {
            this.setState({
              status: 'error',
              qrCodeDataUrl: null,
              connectedPhone: null,
              connectedName: null,
              lastError: errorMessage,
            });
            logActivity({
              category: 'error',
              level: 'error',
              title: 'כשל בחיבור ל-WhatsApp Web',
              details: errorMessage,
            });
          }
        }
      });

      sock.ev.on('messages.upsert', async (event) => {
        if (event.type !== 'notify') {
          return;
        }
        for (const msg of event.messages) {
          this.enqueueIncomingMessage(msg);
        }
      });

      return this.getState();
    } catch (err: unknown) {
      this.cleanupSocket();
      const message =
        err instanceof Error ? err.message : 'שגיאה באתחול חיבור WhatsApp Web';
      this.setState({
        status: 'error',
        qrCodeDataUrl: null,
        connectedPhone: null,
        connectedName: null,
        lastError: message,
      });
      logActivity({
        category: 'error',
        level: 'error',
        title: 'שגיאה באתחול חיבור WhatsApp',
        details: message,
      });
      return this.getState();
    }
  }

  async disconnect(): Promise<WhatsAppState> {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;

    if (this.sock) {
      try {
        await this.sock.logout();
      } catch {
        // Fallback to cleanupSocket below
      }
    }

    this.cleanupSocket();
    removeAuthDatabaseFiles();

    this.setState({
      status: 'disconnected',
      qrCodeDataUrl: null,
      connectedPhone: null,
      connectedName: null,
      lastError: null,
    });

    logActivity({
      category: 'whatsapp',
      level: 'info',
      title: 'חיבור WhatsApp נותק ידנית ופרטי הסשן הוסרו',
      details: null,
    });

    return this.getState();
  }

  private getLiveTransport(): WhatsAppTransport | null {
    const sock = this.sock;
    if (!sock || this.state.status !== 'connected') {
      return null;
    }
    return {
      ownJid: sock.user?.id,
      sendText: async (jid: string, text: string) => {
        return sock.sendMessage(jid, { text });
      },
      downloadAudio: async (msg: WAMessage) => {
        const result = await downloadMediaMessage(
          msg,
          'buffer',
          {},
          {
            reuploadRequest: sock.updateMediaMessage,
            logger: silentLogger,
          }
        );
        return Buffer.isBuffer(result) ? result : Buffer.from(result);
      },
    };
  }

  private enqueueIncomingMessage(msg: WAMessage): void {
    const remoteJid = msg.key.remoteJid;
    if (!remoteJid) return;

    const previous = this.conversationQueues.get(remoteJid) || Promise.resolve();
    const next = previous
      .then(() => this.processIncomingMessage(msg))
      .catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : 'שגיאה בעיבוד הודעה נכנסת';
        logActivity({
          category: 'error',
          level: 'error',
          title: 'שגיאה בתור עיבוד הודעות',
          details: message,
          conversationId: remoteJid,
        });
      })
      .finally(() => {
        if (this.conversationQueues.get(remoteJid) === next) {
          this.conversationQueues.delete(remoteJid);
        }
      });

    this.conversationQueues.set(remoteJid, next);
  }

  async processIncomingMessage(
    msg: WAMessage,
    overrideTransport?: WhatsAppTransport
  ): Promise<void> {
    const remoteJid = msg.key.remoteJid;
    const waMessageId = msg.key.id;
    if (!remoteJid || !waMessageId) {
      return;
    }

    const transport = overrideTransport ?? this.getLiveTransport();
    const ownPhone = extractPhoneFromJid(transport?.ownJid ?? this.sock?.user?.id);
    const phoneJid =
      remoteJid.endsWith('@lid') && msg.key.remoteJidAlt
        ? msg.key.remoteJidAlt
        : remoteJid;
    const phone = extractPhoneFromJid(phoneJid);

    // Ignore outgoing messages from ourselves, self-chat echoes, broadcasts, groups, channels
    if (
      msg.key.fromMe ||
      (ownPhone && phone && phone === ownPhone) ||
      remoteJid === 'status@broadcast' ||
      remoteJid.endsWith('@g.us') ||
      remoteJid.endsWith('@newsletter')
    ) {
      return;
    }

    const classified = classifyIncomingMessage(msg);
    if (classified.kind === 'ignore') {
      return;
    }

    // Atomic deduplication check
    if (hasProcessedWaMessage(waMessageId) || !markWaMessageProcessed(waMessageId)) {
      return;
    }

    const contactName = msg.pushName?.trim() || phone;
    const timestampMs = msg.messageTimestamp
      ? Number(msg.messageTimestamp) * 1000
      : Date.now();
    const createdAt = new Date(timestampMs).toISOString();

    const conversation = upsertConversation({
      id: remoteJid,
      phone,
      contactName,
      lastMessageAt: createdAt,
    });

    if (classified.kind === 'unsupported') {
      insertMessage({
        waMessageId,
        conversationId: remoteJid,
        direction: 'inbound',
        senderType: 'trainee',
        content: `[הודעה מסוג שאינו נתמך למענה אוטומטי: ${classified.label}]`,
        createdAt,
      });

      logActivity({
        category: 'bot_action',
        level: 'info',
        title: `התקבלה הודעה שאינה נתמכת מ-${conversation.contactName}`,
        details: `${classified.label} — נשמרה ללא מענה אוטומטי.`,
        conversationId: remoteJid,
      });
      return;
    }

    let messageTextForDb = '';
    let promptTextForGemini = '';

    if (classified.kind === 'text') {
      messageTextForDb = classified.text;
      promptTextForGemini = classified.text;
    } else if (classified.kind === 'voice') {
      if (!transport) {
        insertMessage({
          waMessageId,
          conversationId: remoteJid,
          direction: 'inbound',
          senderType: 'trainee',
          content: '[הודעה קולית — חיבור השמע אינו זמין לתמלול]',
          createdAt,
        });
        return;
      }

      try {
        const audioBuffer = await transport.downloadAudio(msg);
        const transcript = await transcribeVoiceMessage(
          audioBuffer,
          classified.mimeType,
          remoteJid
        );
        messageTextForDb = `[הודעה קולית]: ${transcript}`;
        promptTextForGemini = transcript;
      } catch (err: unknown) {
        const detail =
          err instanceof Error ? err.message : 'שגיאה בהורדה או תמלול שמע';
        insertMessage({
          waMessageId,
          conversationId: remoteJid,
          direction: 'inbound',
          senderType: 'trainee',
          content: '[הודעה קולית — לא ניתן היה לתמלל את השמע]',
          createdAt,
        });
        logActivity({
          category: 'error',
          level: 'error',
          title: `כשל בטיפול בהודעה קולית מ-${conversation.contactName}`,
          details: detail,
          conversationId: remoteJid,
        });
        return;
      }
    }

    const savedInbound = insertMessage({
      waMessageId,
      conversationId: remoteJid,
      direction: 'inbound',
      senderType: 'trainee',
      content: messageTextForDb,
      createdAt,
    });

    if (!savedInbound) {
      return;
    }

    logActivity({
      category: 'message',
      level: 'info',
      title:
        classified.kind === 'voice'
          ? `התקבלה ותומללה הודעה קולית מ-${conversation.contactName}`
          : `הודעה נכנסת מ-${conversation.contactName}`,
      details: messageTextForDb.slice(0, 140),
      conversationId: remoteJid,
    });

    const settings = getBotSettings();
    const freshConv = getConversationById(remoteJid);

    if (freshConv?.manualTakeover) {
      logActivity({
        category: 'bot_action',
        level: 'info',
        title: 'מענה אוטומטי דולג (מצב השתלטות ידנית פעיל)',
        details: `שיחה עם ${freshConv.contactName}`,
        conversationId: remoteJid,
      });
      return;
    }

    if (!settings.isActive) {
      logActivity({
        category: 'bot_action',
        level: 'info',
        title: 'מענה אוטומטי דולג (הבוט כבוי בהגדרות)',
        details: `שיחה עם ${conversation.contactName}`,
        conversationId: remoteJid,
      });
      return;
    }

    if (!transport) {
      logActivity({
        category: 'error',
        level: 'error',
        title: 'לא ניתן לשלוח מענה אוטומטי — חיבור WhatsApp אינו פעיל',
        details: `שיחה עם ${conversation.contactName}`,
        conversationId: remoteJid,
      });
      return;
    }

    try {
      const reply = await generateTrainerBotReply(
        remoteJid,
        promptTextForGemini,
        savedInbound.id
      );
      const sent = await transport.sendText(remoteJid, reply);
      const sentWaId = sent?.key?.id || null;
      if (sentWaId) {
        markWaMessageProcessed(sentWaId);
      }

      insertMessage({
        waMessageId: sentWaId,
        conversationId: remoteJid,
        direction: 'outbound',
        senderType: 'bot',
        content: reply,
      });

      logActivity({
        category: 'bot_action',
        level: 'info',
        title: `הבוט שלח מענה אוטומטי ל-${conversation.contactName}`,
        details: reply.slice(0, 140),
        conversationId: remoteJid,
      });
    } catch (err: unknown) {
      // Never send technical errors to the trainee — log strictly for the admin
      const message =
        err instanceof Error ? err.message : 'שגיאה בשליחת מענה אוטומטי';
      logActivity({
        category: 'error',
        level: 'error',
        title: `כשל במענה אוטומטי ל-${conversation.contactName} (לא נשלחה הודעת שגיאה למתאמן)`,
        details: message,
        conversationId: remoteJid,
      });
    }
  }

  async sendManualMessage(conversationId: string, text: string) {
    const trimmed = text.trim();
    if (!trimmed) {
      throw new Error('לא ניתן לשלוח הודעה ריקה.');
    }

    const conversation = getConversationById(conversationId);
    if (!conversation) {
      throw new Error('השיחה המבוקשת לא נמצאה.');
    }

    if (!this.sock || this.state.status !== 'connected') {
      throw new Error('לא ניתן לשלוח הודעה — WhatsApp אינו מחובר כרגע.');
    }

    const sent = await this.sock.sendMessage(conversationId, { text: trimmed });
    const sentWaId = sent?.key?.id || null;
    if (sentWaId) {
      markWaMessageProcessed(sentWaId);
    }

    if (!conversation.manualTakeover) {
      setConversationManualTakeover(conversationId, true);
    }

    const saved = insertMessage({
      waMessageId: sentWaId,
      conversationId,
      direction: 'outbound',
      senderType: 'trainer',
      content: trimmed,
    });

    logActivity({
      category: 'message',
      level: 'info',
      title: `הודעה ידנית נשלחה ל-${conversation.contactName}`,
      details: trimmed.slice(0, 140),
      conversationId,
    });

    return saved;
  }
}

export const whatsappManager = new WhatsAppManager();
