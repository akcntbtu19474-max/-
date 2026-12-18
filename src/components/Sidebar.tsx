import {
  Activity,
  LayoutDashboard,
  MessageSquare,
  QrCode,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { WhatsAppConnectionStatus } from '../../shared/types.ts';
import { getWhatsAppStatusLabel } from '../lib/formatters.ts';

export type NavSection =
  | 'dashboard'
  | 'whatsapp'
  | 'conversations'
  | 'settings'
  | 'logs';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  botActive: boolean;
  waStatus: WhatsAppConnectionStatus;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'לוח בקרה', icon: LayoutDashboard },
  { id: 'whatsapp', label: 'חיבור WhatsApp', icon: QrCode },
  { id: 'conversations', label: 'שיחות מתאמנים', icon: MessageSquare },
  { id: 'settings', label: 'הגדרות הבוט', icon: SlidersHorizontal },
  { id: 'logs', label: 'היסטוריית פעילות', icon: Activity },
];

export function Sidebar({
  activeSection,
  onSelectSection,
  botActive,
  waStatus,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const navContent = (
    <div className="flex h-full flex-col justify-between bg-white border-l border-slate-200">
      <div>
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-200">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            CoachBot IL
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-2 -ml-2 text-slate-500 hover:text-slate-900 rounded-lg focus-visible:outline-2 focus-visible:outline-teal-700"
            aria-label="סגור תפריט"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="p-4 space-y-1" aria-label="ניווט ראשי">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-teal-700 ${
                  isActive
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-slate-200 space-y-2 text-xs text-slate-600">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">מענה בוט:</span>
          <span className={botActive ? 'font-semibold text-emerald-700' : 'font-medium text-slate-700'}>
            {botActive ? 'פעיל' : 'כבוי'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">WhatsApp:</span>
          <span
            className={`font-medium truncate ${
              waStatus === 'connected'
                ? 'text-emerald-700'
                : waStatus === 'error'
                  ? 'text-red-600'
                  : 'text-slate-700'
            }`}
          >
            {getWhatsAppStatusLabel(waStatus)}
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0">{navContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-full z-10">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
