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

export {
  computeElapsedSeconds,
  formatDurationHeDetailed,
  getDurationParts,
} from '../../shared/uptimeFormat.ts';

export function formatUptime(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0) return '—';
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days} ימים, ${hours} שע'`;
  if (hours > 0) return `${hours} שע', ${minutes} דק'`;
  if (minutes > 0) return `${minutes} דק', ${secs} שנ'`;
  return `${secs} שניות`;
}

export function getWhatsAppStatusLabel(status: WhatsAppConnectionStatus): string {
  switch (status) {
    case 'connected':
      return 'מחובר ומאומת';
    case 'reconnecting':
      return 'מתחבר מחדש...';
    case 'qr_required':
      return 'ממתין לסריקת QR';
    case 'manual_disconnect':
      return 'נותק ידנית (סשן שמור)';
    case 'error':
      return 'שגיאת חיבור';
    case 'unknown':
      return 'מצב לא ידוע';
    case 'disconnected':
    default:
      return 'מנותק';
  }
}

export function getWhatsAppStatusColorClass(status: WhatsAppConnectionStatus): string {
  switch (status) {
    case 'connected':
      return 'text-emerald-700';
    case 'reconnecting':
    case 'qr_required':
      return 'text-amber-700';
    case 'error':
      return 'text-red-600';
    case 'manual_disconnect':
    case 'disconnected':
    case 'unknown':
    default:
      return 'text-slate-700';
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
