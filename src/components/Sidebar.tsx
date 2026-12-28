import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  CalendarCheck,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Compass,
  FileText,
  GitBranch,
  Headphones,
  HeartHandshake,
  LayoutDashboard,
  Lightbulb,
  Link2,
  LogOut,
  Map,
  MessageSquare,
  Search,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  UserPlus,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import type { WhatsAppConnectionStatus } from '../../shared/types.ts';
import { getWhatsAppStatusLabel } from '../lib/formatters.ts';

export type NavSection =
  | 'command_center'
  | 'dashboard'
  | 'bot_control'
  | 'handover'
  | 'capabilities'
  | 'conversations'
  | 'customers'
  | 'lifecycle'
  | 'leads'
  | 'sales_intelligence'
  | 'service_intelligence'
  | 'decision_center'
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
  id: string;
  title: string;
  items: Array<{
    id: NavSection;
    label: string;
    icon: typeof LayoutDashboard;
    keywords?: string;
  }>;
}> = [
  {
    id: 'control',
    title: 'מרכז הבקרה',
    items: [
      { id: 'command_center', label: 'מרכז בקרה מאוחד', icon: Compass, keywords: 'command center home בית מדריך' },
      { id: 'dashboard', label: 'לוח בקרה', icon: LayoutDashboard, keywords: 'overview סטטוס דשבורד' },
      { id: 'alerts', label: 'מרכז התראות', icon: Bell, keywords: 'alerts מנהלים כשל' },
      { id: 'handover', label: 'מוכנות ומדריך למאיה', icon: ClipboardCheck, keywords: 'handover מסירה מדריך מאיה אינטגרציות' },
      { id: 'capabilities', label: 'מפת יכולות', icon: Map, keywords: 'roadmap features מפה קטלוג' },
    ],
  },
  {
    id: 'customers',
    title: 'ניהול לקוחות ושיחות',
    items: [
      { id: 'conversations', label: 'שיחות WhatsApp', icon: MessageSquare, keywords: 'inbox chat הודעות copilot' },
      { id: 'customers', label: 'לקוחות', icon: Users, keywords: 'crm מתאמנים' },
      { id: 'lifecycle', label: 'מרכז מחזור לקוח', icon: HeartHandshake, keywords: 'retention שימור' },
      { id: 'leads', label: 'לידים ומכירות', icon: UserPlus, keywords: 'sales פייפליין' },
      { id: 'sales_intelligence', label: 'מודיעין מכירות', icon: TrendingUp, keywords: 'משפך המרה התנגדויות funnel objections' },
      { id: 'service_intelligence', label: 'שירות ותקלות', icon: Headphones, keywords: 'פניות תלונות פרטיות הקפאות service tickets' },
      { id: 'decision_center', label: 'מרכז החלטות', icon: GitBranch, keywords: 'אוטונומיה אישורים סיכון אינטגרציות decision center' },
      { id: 'trials', label: 'אימוני ניסיון', icon: CalendarCheck, keywords: 'trial' },
      { id: 'tasks', label: 'משימות צוות', icon: CheckSquare, keywords: 'follow up משימה' },
      { id: 'templates', label: 'תבניות הודעות', icon: FileText, keywords: 'templates' },
    ],
  },
  {
    id: 'bot',
    title: 'ניהול הבוט',
    items: [
      { id: 'bot_control', label: 'מרכז שליטה בבוט', icon: Bot, keywords: 'control bot בריאות השהיה' },
      { id: 'automations', label: 'אוטומציות', icon: Workflow, keywords: 'automation זרימות' },
      { id: 'knowledge', label: 'ידע של הסטודיו', icon: BookOpen, keywords: 'kb מחירים שעות' },
      { id: 'schedule', label: 'אימונים ומערכת שעות', icon: CalendarDays, keywords: 'schedule לוז' },
      { id: 'arbox', label: 'אינטגרציית Arbox', icon: Link2, keywords: 'arbox סנכרון' },
    ],
  },
  {
    id: 'ai',
    title: 'בינה מלאכותית',
    items: [
      { id: 'ai_lab', label: 'מעבדת AI ובקרה', icon: Sparkles, keywords: 'simulator flags replay' },
      { id: 'insights', label: 'תובנות AI', icon: Lightbulb, keywords: 'insights' },
    ],
  },
  {
    id: 'system',
    title: 'מערכת',
    items: [
      { id: 'analytics', label: 'אנליטיקה ודוחות', icon: BarChart3, keywords: 'reports דוחות' },
      { id: 'monitoring', label: 'ניטור וגיבויים', icon: Activity, keywords: 'logs health backup' },
      { id: 'settings', label: 'הגדרות מערכת', icon: SlidersHorizontal, keywords: 'settings הגדרות' },
    ],
  },
];

export function getNavGroupTitle(section: NavSection): string | null {
  for (const group of NAV_GROUPS) {
    if (group.items.some((item) => item.id === section)) {
      return group.title;
    }
  }
  return null;
}

const COLLAPSED_STORAGE_KEY = 'nl_sidebar_collapsed';
const COLLAPSED_GROUPS_KEY = 'nl_sidebar_collapsed_groups';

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
  const [compact, setCompact] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(COLLAPSED_GROUPS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseMobile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const toggleCompact = () => {
    setCompact((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      try {
        localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const filteredGroups = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    if (!q) return NAV_GROUPS;
    return NAV_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          g.title.toLowerCase().includes(q) ||
          (item.keywords ?? '').toLowerCase().includes(q)
      ),
    })).filter((g) => g.items.length > 0);
  }, [sidebarQuery]);

  const waColorClass =
    waStatus === 'connected'
      ? 'text-emerald-400'
      : waStatus === 'reconnecting' || waStatus === 'qr_required'
        ? 'text-amber-400'
        : waStatus === 'error'
          ? 'text-rose-400'
          : 'text-slate-400';

  const renderNavContent = (isCompactDesktop: boolean) => (
    <div className="flex h-full flex-col justify-between bg-[#080d17] text-slate-200 border-l border-white/[0.08]">
      <div className="flex flex-col min-h-0 flex-1">
        {/* Brand header */}
        <div
          className={`flex items-center ${isCompactDesktop ? 'justify-center px-2' : 'justify-between px-4'} py-4 pt-[max(1rem,env(safe-area-inset-top))] border-b border-white/[0.08] shrink-0`}
        >
          <button
            type="button"
            title="מרכז בקרה מאוחד"
            onClick={() => {
              onSelectSection('command_center');
              onCloseMobile();
            }}
            className={`flex items-center gap-3 text-right min-w-0 group ${isCompactDesktop ? 'justify-center' : ''}`}
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 via-teal-500 to-violet-600 flex items-center justify-center shadow-sm shrink-0">
              <span className="font-display text-sm font-extrabold tracking-tight text-white">
                NL
              </span>
            </div>
            {!isCompactDesktop && (
              <div className="min-w-0">
                <span className="block font-display text-[15px] font-bold tracking-tight text-white leading-none truncate">
                  No Limits
                </span>
                <span className="block text-[10px] font-medium text-sky-300/80 mt-1 truncate">
                  Command Center
                </span>
              </div>
            )}
          </button>

          {!isCompactDesktop && (
            <button
              type="button"
              onClick={toggleCompact}
              title="כווץ תפריט צד"
              aria-label="כווץ תפריט צד"
              className="hidden lg:inline-flex p-1.5 text-slate-400 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-2 -ml-2 text-slate-400 hover:text-white rounded-lg focus-visible:outline-2 focus-visible:outline-sky-400"
            aria-label="סגור תפריט"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isCompactDesktop && (
          <div className="hidden lg:flex justify-center pt-2">
            <button
              type="button"
              onClick={toggleCompact}
              title="הרחב תפריט צד"
              aria-label="הרחב תפריט צד"
              className="p-1.5 text-slate-400 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Quick sidebar search (expanded mode) */}
        {!isCompactDesktop && (
          <div className="px-3 pt-3 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={sidebarQuery}
                onChange={(e) => setSidebarQuery(e.target.value)}
                placeholder="סינון מסכים..."
                aria-label="סינון מסכים בסרגל הצד"
                className="w-full pr-8 pl-7 py-1.5 text-xs nl-input rounded-lg"
              />
              {sidebarQuery && (
                <button
                  type="button"
                  onClick={() => setSidebarQuery('')}
                  aria-label="נקה סינון מסכים"
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-500 hover:text-white rounded"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Grouped navigation */}
        <nav
          className={`nl-sidebar-scroll ${isCompactDesktop ? 'px-2' : 'px-3'} py-3 space-y-3 overflow-y-auto flex-1`}
          aria-label="ניווט ראשי"
        >
          {filteredGroups.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-4">לא נמצאו מסכים תואמים</p>
          ) : (
            filteredGroups.map((group) => {
              const isCollapsed = !isCompactDesktop && !sidebarQuery.trim() && Boolean(collapsedGroups[group.id]);
              return (
                <div key={group.id} className="space-y-1">
                  {!isCompactDesktop && (
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroup(group.id)}
                      className="w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-slate-500 hover:text-slate-300 transition-colors"
                    >
                      <span>{group.title}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${isCollapsed ? '-rotate-90' : ''}`}
                      />
                    </button>
                  )}
                  {!isCollapsed && (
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
                            title={isCompactDesktop ? item.label : undefined}
                            aria-label={item.label}
                            aria-current={isActive ? 'page' : undefined}
                            onClick={() => {
                              onSelectSection(item.id);
                              onCloseMobile();
                            }}
                            className={`relative w-full flex items-center ${isCompactDesktop ? 'justify-center px-2 py-2.5' : 'justify-between gap-2 px-3 py-2'} text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-400 ${
                              isActive
                                ? 'bg-sky-500/15 text-white ring-1 ring-sky-400/30'
                                : 'text-slate-300/85 hover:bg-white/[0.05] hover:text-white'
                            }`}
                          >
                            <span className={`flex items-center gap-2.5 min-w-0 ${isCompactDesktop ? 'justify-center' : ''}`}>
                              <Icon
                                className={`w-4 h-4 shrink-0 ${
                                  isActive ? 'text-sky-300' : 'text-slate-400'
                                }`}
                              />
                              {!isCompactDesktop && <span className="truncate">{item.label}</span>}
                            </span>
                            {counter > 0 && !isCompactDesktop && (
                              <span className={`font-mono text-[11px] tabular-nums ${counterTone}`}>
                                {counter}
                              </span>
                            )}
                            {counter > 0 && isCompactDesktop && (
                              <span
                                className={`absolute top-1 left-1 w-2 h-2 rounded-full ${
                                  item.id === 'alerts' && alertsCount > 0
                                    ? 'bg-rose-400'
                                    : waitingHumanCount > 0
                                      ? 'bg-amber-400'
                                      : 'bg-sky-400'
                                }`}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </nav>
      </div>

      {/* Live system status footer */}
      <div
        className={`${isCompactDesktop ? 'p-2' : 'p-4'} pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-white/[0.08] bg-[#060a12] space-y-2.5 shrink-0`}
      >
        {isCompactDesktop ? (
          <div className="flex flex-col items-center gap-2 text-[10px]">
            <span
              title={`מענה בוט: ${botActive ? 'פעיל' : 'כבוי'}`}
              className={`w-2.5 h-2.5 rounded-full ${botActive ? 'bg-emerald-400' : 'bg-slate-500'}`}
            />
            <span
              title={`WhatsApp: ${getWhatsAppStatusLabel(waStatus)}`}
              className={`w-2.5 h-2.5 rounded-full ${
                waStatus === 'connected'
                  ? 'bg-emerald-400'
                  : waStatus === 'reconnecting' || waStatus === 'qr_required'
                    ? 'bg-amber-400'
                    : waStatus === 'error'
                      ? 'bg-rose-400'
                      : 'bg-slate-500'
              }`}
            />
          </div>
        ) : (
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
        )}
        {onLogout && (
          <button
            type="button"
            title={isCompactDesktop ? 'יציאה מאזור הניהול' : undefined}
            aria-label="יציאה מאזור הניהול"
            onClick={onLogout}
            className={`w-full pt-2.5 border-t border-white/[0.08] flex items-center justify-center gap-2 text-xs font-medium text-slate-400 hover:text-rose-300 transition-colors`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!isCompactDesktop && <span>יציאה מאזור הניהול</span>}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-200 ${
          compact ? 'w-[72px]' : 'w-64'
        }`}
      >
        {renderNavContent(compact)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 h-dvh lg:hidden flex nl-fade-in">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-dvh pr-[env(safe-area-inset-right)] z-10 shadow-2xl">
            {renderNavContent(false)}
          </aside>
        </div>
      )}
    </>
  );
}
