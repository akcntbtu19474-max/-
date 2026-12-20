import {
  Activity,
  BarChart3,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CheckSquare,
  FileText,
  LayoutDashboard,
  Link2,
  LogOut,
  MessageSquare,
  SlidersHorizontal,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { WhatsAppConnectionStatus } from '../../shared/types.ts';
import { getWhatsAppStatusColorClass, getWhatsAppStatusLabel } from '../lib/formatters.ts';

export type NavSection =
  | 'dashboard'
  | 'conversations'
  | 'customers'
  | 'leads'
  | 'schedule'
  | 'arbox'
  | 'trials'
  | 'tasks'
  | 'templates'
  | 'knowledge'
  | 'analytics'
  | 'monitoring'
  | 'settings';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  botActive: boolean;
  waStatus: WhatsAppConnectionStatus;
  blockedCount?: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onLogout?: () => void;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'לוח בקרה', icon: LayoutDashboard },
  { id: 'conversations', label: 'שיחות WhatsApp', icon: MessageSquare },
  { id: 'customers', label: 'לקוחות', icon: Users },
  { id: 'leads', label: 'לידים', icon: UserPlus },
  { id: 'schedule', label: 'אימונים ומערכת שעות', icon: CalendarDays },
  { id: 'arbox', label: 'Arbox', icon: Link2 },
  { id: 'trials', label: 'אימוני ניסיון', icon: CalendarCheck },
  { id: 'tasks', label: 'משימות', icon: CheckSquare },
  { id: 'templates', label: 'תבניות הודעות', icon: FileText },
  { id: 'knowledge', label: 'ניהול ידע של הבוט', icon: BookOpen },
  { id: 'analytics', label: 'אנליטיקה', icon: BarChart3 },
  { id: 'monitoring', label: 'ניטור מערכת', icon: Activity },
  { id: 'settings', label: 'הגדרות', icon: SlidersHorizontal },
];

export function Sidebar({
  activeSection,
  onSelectSection,
  botActive,
  waStatus,
  blockedCount = 0,
  mobileOpen,
  onCloseMobile,
  onLogout,
}: SidebarProps) {
  const navContent = (
    <div className="flex h-full flex-col justify-between bg-white border-l border-slate-200">
      <div className="flex flex-col min-h-0 flex-1">
        <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 pt-[max(1rem,env(safe-area-inset-top))] border-b border-slate-200 bg-white shrink-0">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            No Limits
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

        <nav className="p-3 space-y-0.5 overflow-y-auto flex-1" aria-label="ניווט ראשי">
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
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-700 ${
                  isActive
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'conversations' && blockedCount > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      isActive ? 'text-teal-100' : 'text-slate-500'
                    }`}
                    title="מספרים חסומים / בטיפול אנושי"
                  >
                    {blockedCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-200 space-y-2 text-xs text-slate-600 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">מענה בוט:</span>
          <span className={botActive ? 'font-semibold text-emerald-700' : 'font-medium text-slate-700'}>
            {botActive ? 'פעיל' : 'כבוי'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">WhatsApp:</span>
          <span className={`font-medium truncate ${getWhatsAppStatusColorClass(waStatus)}`}>
            {getWhatsAppStatusLabel(waStatus)}
          </span>
        </div>
        {onLogout && (
          <button
            type="button"
            onClick={onLogout}
            className="w-full mt-1 pt-2 border-t border-slate-200 flex items-center justify-center gap-2 text-xs font-medium text-slate-600 hover:text-red-700 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>יציאה מאזור הניהול</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">{navContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 h-dvh lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-dvh pr-[env(safe-area-inset-right)] z-10">{navContent}</aside>
        </div>
      )}
    </>
  );
}
