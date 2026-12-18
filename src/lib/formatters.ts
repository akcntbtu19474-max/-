import type {
  ActivityCategory,
  ActivityLevel,
  WhatsAppConnectionStatus,
} from '../../shared/types.ts';

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('he-IL', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('he-IL', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function getWhatsAppStatusLabel(status: WhatsAppConnectionStatus): string {
  switch (status) {
    case 'connected':
      return 'מחובר ומאומת';
    case 'qr_ready':
      return 'ממתין לסריקת QR';
    case 'connecting':
      return 'מתחבר לשרתי WhatsApp...';
    case 'error':
      return 'שגיאת חיבור';
    case 'disconnected':
    default:
      return 'מנותק';
  }
}

export function getCategoryLabel(category: ActivityCategory): string {
  switch (category) {
    case 'message':
      return 'הודעה';
    case 'error':
      return 'שגיאה';
    case 'bot_action':
      return 'פעולת בוט';
    case 'whatsapp':
      return 'חיבור WhatsApp';
  }
}

export function getLevelLabel(level: ActivityLevel): string {
  switch (level) {
    case 'error':
      return 'שגיאה';
    case 'warning':
      return 'אזהרה';
    case 'info':
    default:
      return 'תקין';
  }
}
