import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CheckSquare,
  FileText,
  HeartHandshake,
  LayoutDashboard,
  Lightbulb,
  Link2,
  LogOut,
  MessageSquare,
  SlidersHorizontal,
  Sparkles,
  UserPlus,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import type { WhatsAppConnectionStatus } from '../../shared/types.ts';
import { getWhatsAppStatusLabel } from '../lib/formatters.ts';

export type NavSection =
  | 'dashboard'
  | 'conversations'
  | 'customers'
  | 'lifecycle'
  | 'leads'
  | 'alerts'
  | 'schedule'
  | 'arbox'
  | 'trials'
  | 'tasks'
  | 'templates'
  | 'knowledge'
  | 'insights'
  | 'ai_lab'
  | 'automations'
  | 'analytics'
  | 'monitoring'
  | 'settings';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  botActive: boolean;
  waStatus: WhatsAppConnectionStatus;
  blockedCount?: number;
  alertsCount?: number;
  waitingHumanCount?: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onLogout?: () => void;
}

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{
    id: NavSection;
    label: string;
    icon: typeof LayoutDashboard;
  }>;
}> = [
  {
    title: 'ראשי',
    items: [
      { id: 'dashboard', label: 'לוח בקרה', icon: LayoutDashboard },
      { id: 'alerts', label: 'מרכז התראות', icon: Bell },
      { id: 'insights', label: 'תובנות AI', icon: Lightbulb },
    ],
  },
  {
    title: 'תקשורת ומכירות',
    items: [
      { id: 'conversations', label: 'שיחות WhatsApp', icon: MessageSquare },
      { id: 'customers', label: 'לקוחות', icon: Users },
      { id: 'lifecycle', label: 'מרכז מחזור לקוח', icon: HeartHandshake },
      { id: 'leads', label: 'לידים ומכירות', icon: UserPlus },
      { id: 'templates', label: 'תבניות הודעות', icon: FileText },
    ],
  },
  {
    title: 'ניהול סטודיו',
    items: [
      { id: 'schedule', label: 'אימונים ומערכת שעות', icon: CalendarDays },
      { id: 'trials', label: 'אימוני ניסיון', icon: CalendarCheck },
      { id: 'tasks', label: 'משימות צוות', icon: CheckSquare },
      { id: 'arbox', label: 'אינטגרציית Arbox', icon: Link2 },
    ],
  },
  {
    title: 'בוט ומערכת',
    items: [
      { id: 'automations', label: 'אוטומציות', icon: Workflow },
      { id: 'knowledge', label: 'ידע של הסטודיו', icon: BookOpen },
      { id: 'ai_lab', label: 'מעבדת AI ובקרה', icon: Sparkles },
      { id: 'analytics', label: 'אנליטיקה ודוחות', icon: BarChart3 },
      { id: 'monitoring', label: 'ניטור וגיבויים', icon: Activity },
      { id: 'settings', label: 'הגדרות מערכת', icon: SlidersHorizontal },
    ],
  },
];

export function Sidebar({
  activeSection,
  onSelectSection,
  botActive,
  waStatus,
  blockedCount = 0,
  alertsCount = 0,
  waitingHumanCount = 0,
  mobileOpen,
  onCloseMobile,
  onLogout,
}: SidebarProps) {
  const waColorClass =
    waStatus === 'connected'
      ? 'text-emerald-400'
      : waStatus === 'reconnecting' || waStatus === 'qr_required'
        ? 'text-amber-400'
        : waStatus === 'error'
          ? 'text-rose-400'
          : 'text-slate-400';

  const navContent = (
    <div className="flex h-full flex-col justify-between bg-[#080d17] text-slate-200 border-l border-white/[0.08]">
      <div className="flex flex-col min-h-0 flex-1">
        {/* Brand header */}
        <div className="flex items-center justify-between px-5 py-4 pt-[max(1rem,env(safe-area-inset-top))] border-b border-white/[0.08] shrink-0">
          <button
            type="button"
            onClick={() => {
              onSelectSection('dashboard');
              onCloseMobile();
            }}
            className="flex items-center gap-3 text-right min-w-0 group"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 via-teal-500 to-violet-600 flex items-center justify-center shadow-sm shrink-0">
              <span className="font-display text-sm font-extrabold tracking-tight text-white">
                NL
              </span>
            </div>
            <div className="min-w-0">
              <span className="block font-display text-[15px] font-bold tracking-tight text-white leading-none truncate">
                No Limits
              </span>
              <span className="block text-[10px] font-medium text-sky-300/80 mt-1 truncate">
                Studio Admin
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-2 -ml-2 text-slate-400 hover:text-white rounded-lg focus-visible:outline-2 focus-visible:outline-sky-400"
            aria-label="סגור תפריט"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Grouped navigation */}
        <nav
          className="nl-sidebar-scroll p-3 space-y-5 overflow-y-auto flex-1"
          aria-label="ניווט ראשי"
        >
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <p className="px-3 text-[11px] font-semibold text-slate-500">
                {group.title}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  const counter =
                    item.id === 'alerts'
                      ? alertsCount
                      : item.id === 'conversations'
                        ? waitingHumanCount > 0
                          ? waitingHumanCount
                          : blockedCount
                        : 0;
                  const counterTone =
                    item.id === 'alerts' && alertsCount > 0
                      ? 'text-rose-300 font-bold'
                      : item.id === 'conversations' && waitingHumanCount > 0
                        ? 'text-amber-300 font-bold'
                        : isActive
                          ? 'text-sky-300'
                          : 'text-slate-500';

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectSection(item.id);
                        onCloseMobile();
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-400 ${
                        isActive
                          ? 'bg-sky-500/15 text-white ring-1 ring-sky-400/30'
                          : 'text-slate-300/85 hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-sky-300' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {counter > 0 && (
                        <span className={`font-mono text-[11px] tabular-nums ${counterTone}`}>
                          {counter}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Live system status footer */}
      <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-white/[0.08] bg-[#060a12] space-y-2.5 shrink-0">
        <div className="space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">מענה בוט</span>
            <span className={`font-semibold ${botActive ? 'text-emerald-400' : 'text-slate-400'}`}>
              {botActive ? 'פעיל' : 'כבוי'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">WhatsApp</span>
            <span className={`font-medium truncate max-w-[140px] ${waColorClass}`}>
              {getWhatsAppStatusLabel(waStatus)}
            </span>
          </div>
        </div>
        {onLogout && (
          <button
            type="button"
            onClick={onLogout}
            className="w-full pt-2.5 border-t border-white/[0.08] flex items-center justify-center gap-2 text-xs font-medium text-slate-400 hover:text-rose-300 transition-colors"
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
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {navContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 h-dvh lg:hidden flex nl-fade-in">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-dvh pr-[env(safe-area-inset-right)] z-10 shadow-2xl">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
