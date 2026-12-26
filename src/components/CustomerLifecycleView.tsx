import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarOff,
  CheckCircle2,
  Clock,
  FileText,
  LifeBuoy,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  ChurnRiskLevel,
  ClassActionPreviewResult,
  CustomerLifecycle360Profile,
  DataProvenanceSource,
  LifecycleCenterSnapshot,
  OnboardingJourneyStep,
  ServiceTicketCategory,
  ServiceTicketStatus,
  ServiceTicketUrgency,
  UnifiedLifecycleIdentity,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';

type LifecycleTab = 'profiles' | 'tickets' | 'renewals' | 'templates';

const IDENTITY_LABELS: Record<UnifiedLifecycleIdentity, string> = {
  new_prospect: 'מתעניין חדש',
  returning_lead_in_chat: 'ליד בשיחה פעילה',
  returning_prospect_after_gap: 'מתעניין חוזר',
  active_member: 'מנוי פעיל',
  expiring_member: 'מנוי לקראת סיום',
  expired_member: 'מנוי שפג תוקפו',
  frozen_member: 'מנוי בהקפאה',
  punch_card_member: 'מחזיק כרטיסייה',
  payment_issue_member: 'בעיית תשלום',
  former_customer: 'לקוח לשעבר',
  cancellation_request: 'בקשת ביטול',
  manager_attention_required: 'דורש טיפול מנהל',
  unverified_identity: 'זהות לא מאומתת',
};

const PROVENANCE_LABELS: Record<DataProvenanceSource, string> = {
  verified_arbox: 'מאומת מ-Arbox',
  customer_provided: 'נמסר ע״י הלקוח',
  system_inferred: 'הסקת מערכת',
  unverified: 'לא מאומת',
};

const PROVENANCE_COLORS: Record<DataProvenanceSource, string> = {
  verified_arbox: 'text-emerald-300',
  customer_provided: 'text-sky-300',
  system_inferred: 'text-amber-300',
  unverified: 'text-slate-500',
};

const RISK_LABELS: Record<ChurnRiskLevel, string> = {
  low: 'נמוך',
  medium: 'בינוני',
  high: 'גבוה',
  manager_required: 'טיפול מנהל',
};

const RISK_COLORS: Record<ChurnRiskLevel, string> = {
  low: 'text-emerald-300',
  medium: 'text-amber-300',
  high: 'text-orange-300',
  manager_required: 'text-rose-300',
};

const TICKET_STATUS_LABELS: Record<ServiceTicketStatus, string> = {
  new: 'חדש',
  in_progress: 'בטיפול',
  waiting_customer: 'ממתין ללקוח',
  waiting_manager: 'ממתין למנהל',
  resolved: 'נפתר',
  closed: 'סגור',
};

const TICKET_CATEGORY_LABELS: Record<ServiceTicketCategory, string> = {
  complaint: 'תלונה',
  service_issue: 'בעיית שירות',
  payment_issue: 'בעיית תשלום',
  system_issue: 'בעיית מערכת',
  registration_issue: 'בעיית הרשמה',
  coach_or_class_feedback: 'משוב על מאמן / אימון',
  compensation_request: 'בקשת פיצוי',
  cancellation_request: 'בקשת ביטול',
  freeze_request: 'בקשת הקפאה / הפשרה',
  manager_request: 'בקשת מנהל',
  privacy_request: 'בקשת פרטיות / תיקון מידע',
  general: 'כללי',
};

const URGENCY_LABELS: Record<ServiceTicketUrgency, string> = {
  low: 'נמוכה',
  medium: 'בינונית',
  high: 'גבוהה',
  critical: 'קריטית',
};

function formatDateHe(iso: string | null | undefined): string {
  if (!iso) return 'לא זמין';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('he-IL', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

export function CustomerLifecycleView() {
  const [snapshot, setSnapshot] = useState<LifecycleCenterSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<LifecycleTab>('profiles');

  // Profile filters
  const [searchQuery, setSearchQuery] = useState('');
  const [identityFilter, setIdentityFilter] = useState<UnifiedLifecycleIdentity | 'all'>('all');
  const [riskFilter, setRiskFilter] = useState<ChurnRiskLevel | 'all'>('all');
  const [openIssuesOnly, setOpenIssuesOnly] = useState(false);
  const [subscriptionFilter, setSubscriptionFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');

  // Selected 360 profile
  const [selectedProfile, setSelectedProfile] = useState<CustomerLifecycle360Profile | null>(null);
  const [onboardingDrafts, setOnboardingDrafts] = useState<OnboardingJourneyStep[]>([]);
  const [classPreviewResult, setClassPreviewResult] = useState<ClassActionPreviewResult | null>(null);
  const [classPreviewQuery, setClassPreviewQuery] = useState('');
  const [correctNameInput, setCorrectNameInput] = useState('');

  // Ticket creation form
  const [ticketPhone, setTicketPhone] = useState('');
  const [ticketName, setTicketName] = useState('');
  const [ticketCategory, setTicketCategory] = useState<ServiceTicketCategory>('service_issue');
  const [ticketUrgency, setTicketUrgency] = useState<ServiceTicketUrgency>('medium');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketDesc, setTicketDesc] = useState('');
  const [ticketAssignee, setTicketAssignee] = useState('');
  const [ticketStatusFilter, setTicketStatusFilter] = useState<ServiceTicketStatus | 'all' | 'open'>('all');
  const [submittingTicket, setSubmittingTicket] = useState(false);

  // Holiday form
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayLabel, setHolidayLabel] = useState('');

  // Send time guard check
  const [sendTimeStatus, setSendTimeStatus] = useState<{ allowed: boolean; reason: string | null } | null>(null);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, sendCheck] = await Promise.all([
        api.getLifecycleSnapshot(),
        api.checkLifecycleSendTime(),
      ]);
      setSnapshot(data);
      setSendTimeStatus(sendCheck);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בטעינת מרכז מחזור הלקוח.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const noticeTimerRef = useRef<number | null>(null);
  const selectedProfilePhoneRef = useRef<string | null>(null);
  selectedProfilePhoneRef.current = selectedProfile?.normalizedPhone ?? null;

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  const handleSelectProfile = async (profile: CustomerLifecycle360Profile) => {
    const reqPhone = profile.normalizedPhone;
    selectedProfilePhoneRef.current = reqPhone;
    setSelectedProfile(profile);
    setCorrectNameInput(profile.verifiedName.value ?? '');
    setClassPreviewResult(null);
    try {
      const detail = await api.getLifecycleProfile(reqPhone);
      if (selectedProfilePhoneRef.current !== reqPhone) return;
      setSelectedProfile(detail.profile);
      setOnboardingDrafts(detail.onboardingDrafts);
    } catch {
      if (selectedProfilePhoneRef.current !== reqPhone) return;
      setOnboardingDrafts([]);
    }
  };

  const handleCorrectProfile = async () => {
    if (!selectedProfile || !correctNameInput.trim()) return;
    const reqPhone = selectedProfile.normalizedPhone;
    try {
      await api.correctLifecycleProfile(reqPhone, {
        verifiedName: correctNameInput.trim(),
      });
      showNotice('השם עודכן ונשמר עם מקור "נמסר ע״י הלקוח".');
      const [_, detail] = await Promise.all([
        loadSnapshot(),
        api.getLifecycleProfile(reqPhone).catch(() => null),
      ]);
      if (detail && selectedProfilePhoneRef.current === reqPhone) {
        setSelectedProfile(detail.profile);
        setCorrectNameInput(detail.profile.verifiedName.value ?? '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בעדכון פרטים.');
    }
  };

  const handleClearProfileCache = async () => {
    if (!selectedProfile) return;
    try {
      await api.deleteLifecycleProfileCache(selectedProfile.normalizedPhone);
      showNotice('מטמון הפרופיל נוקה (רשומות ביקורת והקפאות נשמרו).');
      setSelectedProfile(null);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בניקוי מטמון.');
    }
  };

  const handleClassPreview = async (action: 'register' | 'cancel' | 'waitlist') => {
    if (!selectedProfile) return;
    try {
      const res = await api.previewClassAction({
        action,
        verifiedPhone: selectedProfile.normalizedPhone,
        sessionTitleOrId: classPreviewQuery.trim() || undefined,
      });
      setClassPreviewResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בבדיקת תצוגה מקדימה לשיעור.');
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketPhone.trim() || !ticketSubject.trim()) return;
    setSubmittingTicket(true);
    setError(null);
    try {
      const res = await api.createServiceTicket({
        customerPhone: ticketPhone.trim(),
        customerName: ticketName.trim() || null,
        category: ticketCategory,
        subject: ticketSubject.trim(),
        description: ticketDesc.trim(),
        urgency: ticketUrgency,
        assignee: ticketAssignee.trim(),
        notifyManagers: ticketUrgency === 'high' || ticketUrgency === 'critical',
      });
      setTicketPhone('');
      setTicketName('');
      setTicketSubject('');
      setTicketDesc('');
      setTicketAssignee('');
      showNotice(
        res.duplicate
          ? `פנייה כפולה זוהתה — הוחזרה פנייה קיימת (${res.ticket.ticketCode}).`
          : `נפתחה פניית שירות ${res.ticket.ticketCode} וקושרו משימת צוות.`
      );
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה ביצירת פניית שירות.');
    } finally {
      setSubmittingTicket(false);
    }
  };

  const handleTicketUpdate = async (
    ticketId: number,
    patch: { status?: ServiceTicketStatus; assignee?: string; note?: string }
  ) => {
    try {
      await api.updateServiceTicket(ticketId, patch);
      showNotice('פניית השירות והמשימה המקושרת עודכנו.');
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בעדכון פניית שירות.');
    }
  };

  const handleTemplateToggle = async (
    key: string,
    patch: { enabled?: boolean; previewOnly?: boolean; defaultDraft?: string }
  ) => {
    try {
      await api.updateLifecycleTemplate(key, patch);
      showNotice('הגדרות התבנית נשמרו.');
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה בעדכון תבנית.');
    }
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holidayDate.trim()) return;
    try {
      await api.addStudioHoliday(holidayDate.trim(), holidayLabel.trim() || 'חג / סגירת סטודיו');
      setHolidayDate('');
      setHolidayLabel('');
      showNotice('תאריך חג / סגירה נוסף לחסימת שליחה יזומה.');
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'פורמט תאריך לא תקין (YYYY-MM-DD).');
    }
  };

  const handleRemoveHoliday = async (dateYmd: string) => {
    try {
      await api.removeStudioHoliday(dateYmd);
      showNotice(`תאריך ${dateYmd} הוסר מרשימת החגים.`);
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שגיאה במחיקת תאריך.');
    }
  };

  const filteredProfiles = useMemo(() => {
    if (!snapshot) return [];
    const q = searchQuery.trim().toLowerCase();
    const subQ = subscriptionFilter.trim().toLowerCase();
    const assQ = assigneeFilter.trim().toLowerCase();
    return snapshot.profiles.filter((p) => {
      if (identityFilter !== 'all' && p.identity !== identityFilter) return false;
      if (riskFilter !== 'all' && p.churnRisk.level !== riskFilter) return false;
      if (openIssuesOnly && p.openTicketsCount === 0 && p.openTasksCount === 0) return false;
      if (subQ && !(p.membershipType.value ?? '').toLowerCase().includes(subQ)) return false;
      if (assQ && !p.assignee.toLowerCase().includes(assQ)) return false;
      if (q) {
        const hay = `${p.verifiedName.value ?? ''} ${p.phone} ${p.normalizedPhone} ${IDENTITY_LABELS[p.identity]}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot, searchQuery, identityFilter, riskFilter, openIssuesOnly, subscriptionFilter, assigneeFilter]);

  const filteredTickets = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.tickets.filter((t) => {
      if (ticketStatusFilter === 'all') return true;
      if (ticketStatusFilter === 'open') return t.status !== 'resolved' && t.status !== 'closed';
      return t.status === ticketStatusFilter;
    });
  }, [snapshot, ticketStatusFilter]);

  if (loading && !snapshot) {
    return (
      <div className="p-6 text-slate-300 text-sm">טוען נתוני מרכז מחזור לקוח...</div>
    );
  }

  if (error && !snapshot) {
    return (
      <div className="p-6 space-y-3">
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 text-rose-200 text-sm">
          {error}
        </div>
        <button
          type="button"
          onClick={() => void loadSnapshot()}
          className="px-4 py-2 rounded-lg bg-sky-500/20 text-sky-200 border border-sky-400/30 text-sm hover:bg-sky-500/30"
        >
          נסה שוב
        </button>
      </div>
    );
  }

  if (!snapshot) return null;

  const s = snapshot.summary;
  const kpiCards: Array<{ label: string; value: number; tone: string }> = [
    { label: 'לקוחות מזוהים', value: s.totalIdentifiedCustomers, tone: 'text-white' },
    { label: 'מנויים פעילים', value: s.activeMembers, tone: 'text-emerald-300' },
    { label: 'לקראת סיום', value: s.expiringMembers, tone: 'text-amber-300' },
    { label: 'פג תוקף', value: s.expiredMembers, tone: 'text-orange-300' },
    { label: 'בהקפאה', value: s.frozenMembers, tone: 'text-sky-300' },
    { label: 'סיכון נטישה', value: s.atRiskMembers, tone: 'text-rose-300' },
    { label: 'פניות שירות פתוחות', value: s.openServiceTickets, tone: 'text-amber-200' },
    { label: 'תלונות פתוחות', value: s.pendingComplaints, tone: 'text-rose-300' },
    { label: 'משימות פתוחות', value: s.openManagerTasks, tone: 'text-sky-200' },
    { label: 'חידושים קרובים', value: s.upcomingRenewals, tone: 'text-teal-300' },
    { label: 'דורשים תשומת לב', value: s.needsAttention, tone: 'text-rose-200' },
    { label: 'לא מאומת / כפול', value: s.unverifiedOrAmbiguous, tone: 'text-slate-300' },
  ];

  const tabs: Array<{ id: LifecycleTab; label: string; icon: typeof Users }> = [
    { id: 'profiles', label: 'פרופילים 360°', icon: Users },
    { id: 'tickets', label: 'פניות שירות ותלונות', icon: LifeBuoy },
    { id: 'renewals', label: 'חידושים ושימור', icon: RefreshCw },
    { id: 'templates', label: 'תבניות תקשורת (Preview)', icon: FileText },
  ];

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight">מרכז מחזור לקוח ושירות</h2>
          <p className="text-xs text-slate-400 mt-1">
            פרופיל 360° עם מקור נתונים מאומת, פניות שירות מקושרות למשימות, טיוטות חידוש ותבניות Preview בלבד.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {sendTimeStatus && (
            <div className="text-xs text-slate-300 border border-white/[0.08] bg-[#0C1322] rounded-lg px-3 py-1.5 flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span className={sendTimeStatus.allowed ? 'text-emerald-300' : 'text-amber-300'}>
                {sendTimeStatus.allowed ? 'חלון שליחה יזומה פתוח (א׳–ו׳)' : (sendTimeStatus.reason ?? 'חלון שליחה חסום')}
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="px-3 py-1.5 rounded-lg bg-[#0C1322] border border-white/[0.1] text-slate-200 hover:bg-white/[0.06] text-xs font-medium flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>רענון</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-lg px-4 py-2.5 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 12 KPI summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-3.5"
          >
            <p className="text-[11px] text-slate-400 truncate">{card.label}</p>
            <p className={`text-2xl font-bold tabular-nums mt-1 ${card.tone}`}>{card.value}</p>
          </div>
        ))}
      </div>

      {/* Honest Arbox Capability Strip */}
      <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
        <span className="text-slate-400 font-semibold">יכולות Arbox בפועל:</span>
        <span className={snapshot.arboxCapabilities.scheduleRead ? 'text-emerald-300' : 'text-slate-500'}>
          קריאת לו״ז: {snapshot.arboxCapabilities.scheduleRead ? 'זמין' : 'כבוי'}
        </span>
        <span className={snapshot.arboxCapabilities.membershipRead ? 'text-emerald-300' : 'text-slate-500'}>
          קריאת מנויים: {snapshot.arboxCapabilities.membershipRead ? 'זמין' : 'כבוי'}
        </span>
        <span className={snapshot.arboxCapabilities.holdsRead ? 'text-emerald-300' : 'text-slate-500'}>
          קריאת הקפאות: {snapshot.arboxCapabilities.holdsRead ? 'זמין' : 'כבוי'}
        </span>
        <span className="text-sky-300">הקפאה/הפשרה: באישור מנהל (!אישור)</span>
        <span className="text-amber-300">הרשמה/ביטול אימון אוטומטי: Preview בלבד</span>
        <span className="text-amber-300">היסטוריית נוכחות וחיוב אוטומטי: לא מחובר</span>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-white/[0.08]">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 text-xs font-semibold flex items-center gap-2 border-b-2 transition-colors ${
                active
                  ? 'border-sky-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Profiles 360° */}
      {activeTab === 'profiles' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-7 space-y-4">
            {/* Filters */}
            <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute right-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="חיפוש שם / טלפון..."
                  className="w-full bg-[#060A12] border border-white/[0.1] rounded-lg pr-8 pl-3 py-1.5 text-xs text-white placeholder:text-slate-500"
                />
              </div>
              <select
                value={identityFilter}
                onChange={(e) => setIdentityFilter(e.target.value as UnifiedLifecycleIdentity | 'all')}
                className="bg-[#060A12] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="all">כל הסטטוסים (13 מצבים)</option>
                {Object.entries(IDENTITY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <select
                value={riskFilter}
                onChange={(e) => setRiskFilter(e.target.value as ChurnRiskLevel | 'all')}
                className="bg-[#060A12] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="all">כל רמות הסיכון</option>
                {Object.entries(RISK_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <input
                type="text"
                value={subscriptionFilter}
                onChange={(e) => setSubscriptionFilter(e.target.value)}
                placeholder="סינון סוג מנוי..."
                className="bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="text"
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
                placeholder="סינון אחראי טיפול..."
                className="bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer px-1">
                <input
                  type="checkbox"
                  checked={openIssuesOnly}
                  onChange={(e) => setOpenIssuesOnly(e.target.checked)}
                  className="rounded border-white/20"
                />
                <span>רק עם תקלות / משימות פתוחות</span>
              </label>
            </div>

            {/* Table */}
            <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="border-b border-white/[0.08] text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">לקוח</th>
                    <th className="px-3 py-2.5 font-medium">זהות / סטטוס</th>
                    <th className="px-3 py-2.5 font-medium">מנוי וסיום</th>
                    <th className="px-3 py-2.5 font-medium">סיכון</th>
                    <th className="px-3 py-2.5 font-medium">פניות פתוחות</th>
                    <th className="px-3 py-2.5 font-medium">פעילות אחרונה</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredProfiles.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        אין פרופילים התואמים לסינון הנבחר.
                      </td>
                    </tr>
                  ) : (
                    filteredProfiles.slice(0, 80).map((p) => {
                      const isSel = selectedProfile?.normalizedPhone === p.normalizedPhone;
                      return (
                        <tr
                          key={p.key}
                          onClick={() => void handleSelectProfile(p)}
                          className={`cursor-pointer transition-colors ${
                            isSel ? 'bg-sky-500/10' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-white">
                              {p.verifiedName.value ?? 'ללא שם מאומת'}
                            </div>
                            <div className="text-[11px] font-mono text-slate-400 tabular-nums" dir="ltr">
                              {p.phone}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="text-slate-200">{IDENTITY_LABELS[p.identity]}</div>
                            {p.hasAmbiguousProfiles && (
                              <div className="text-[11px] text-rose-300">כפילות CRM — לא מאומת</div>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="text-slate-200">{p.membershipType.value ?? 'לא מאומת'}</div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {p.membershipEndDate.value ?? 'ללא תאריך סיום'}
                            </div>
                          </td>
                          <td className={`px-3 py-2.5 font-semibold ${RISK_COLORS[p.churnRisk.level]}`}>
                            {RISK_LABELS[p.churnRisk.level]}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums text-slate-200">
                            {p.openTicketsCount}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums text-slate-400">
                            {formatDateHe(p.lastActivityAt)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* 360° Detail Panel */}
          <div className="xl:col-span-5 space-y-4">
            {!selectedProfile ? (
              <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-8 text-center text-xs text-slate-400">
                בחר לקוח מהטבלה כדי לראות פרופיל 360°, מקור כל שדה (4 רמות אמינות), טיוטות קליטה ובדיקת שיעור.
              </div>
            ) : (
              <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-2 border-b border-white/[0.08] pb-3">
                  <div>
                    <h3 className="text-base font-bold text-white">
                      {selectedProfile.verifiedName.value ?? 'זהות ללא שם מאומת'}
                    </h3>
                    <p className="text-xs font-mono text-slate-400 mt-0.5" dir="ltr">
                      {selectedProfile.phone}
                    </p>
                  </div>
                  <span className={`text-xs font-semibold ${RISK_COLORS[selectedProfile.churnRisk.level]}`}>
                    סיכון: {RISK_LABELS[selectedProfile.churnRisk.level]}
                  </span>
                </div>

                {/* Identity reason */}
                <div className="text-xs text-slate-300 bg-[#060A12] border border-white/[0.06] rounded-lg p-3 space-y-1">
                  <div className="flex items-center gap-2 font-semibold text-white">
                    {selectedProfile.hasAmbiguousProfiles ? (
                      <ShieldAlert className="w-4 h-4 text-rose-400" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    )}
                    <span>{IDENTITY_LABELS[selectedProfile.identity]}</span>
                  </div>
                  <p className="text-slate-400">{selectedProfile.identityReason}</p>
                </div>

                {/* 4-tier Provenance fields */}
                <div className="space-y-2 text-xs">
                  <p className="font-semibold text-slate-300">פרטי פרופיל ומקור אמינות</p>
                  {[
                    { label: 'שם', field: selectedProfile.verifiedName },
                    { label: 'סוג מנוי', field: selectedProfile.membershipType },
                    { label: 'תאריך הצטרפות', field: selectedProfile.joinedAt },
                    { label: 'תאריך סיום מנוי', field: selectedProfile.membershipEndDate },
                    { label: 'יתרת כניסות', field: selectedProfile.remainingEntries },
                    { label: 'סטטוס הקפאה', field: selectedProfile.freezeStatus },
                    { label: 'הסכמת דיוור', field: selectedProfile.marketingConsent },
                  ].map((row) => (
                    <div
                      key={row.label}
                      className="flex items-center justify-between gap-2 border-b border-white/[0.05] pb-1.5"
                    >
                      <span className="text-slate-400">{row.label}</span>
                      <div className="text-left">
                        <span className="text-white tabular-nums">
                          {row.field.value !== null && row.field.value !== undefined && row.field.value !== ''
                            ? String(row.field.value)
                            : 'לא זמין'}
                        </span>
                        <span className={`block text-[10px] ${PROVENANCE_COLORS[row.field.source]}`}>
                          {PROVENANCE_LABELS[row.field.source]}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Churn reasons */}
                {selectedProfile.churnRisk.reasons.length > 0 && (
                  <div className="bg-rose-500/10 border border-rose-500/20 rounded-lg p-3 text-xs space-y-1">
                    <p className="font-semibold text-rose-200">סיבות לזיהוי סיכון:</p>
                    <ul className="list-disc list-inside text-rose-200/80 space-y-0.5">
                      {selectedProfile.churnRisk.reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Onboarding journey drafts */}
                {onboardingDrafts.length > 0 && (
                  <div className="space-y-2 border-t border-white/[0.08] pt-3">
                    <p className="text-xs font-semibold text-slate-300">טיוטות קליטה (Preview — לאישור מנהל)</p>
                    {onboardingDrafts.map((step) => (
                      <div key={step.stepKey} className="bg-[#060A12] border border-white/[0.06] rounded-lg p-2.5 text-xs">
                        <div className="font-semibold text-sky-300">{step.label}</div>
                        <p className="text-slate-300 mt-1">{step.draftMessage}</p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Read-only class action preview */}
                <div className="space-y-2 border-t border-white/[0.08] pt-3">
                  <p className="text-xs font-semibold text-slate-300">בדיקת הרשמה/ביטול אימון (Preview בלבד)</p>
                  <input
                    type="text"
                    value={classPreviewQuery}
                    onChange={(e) => setClassPreviewQuery(e.target.value)}
                    placeholder="שם שיעור או מזהה Arbox..."
                    className="w-full bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-white"
                  />
                  <div className="flex flex-wrap gap-2">
                    {(['register', 'cancel', 'waitlist'] as const).map((act) => (
                      <button
                        key={act}
                        type="button"
                        onClick={() => void handleClassPreview(act)}
                        className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-slate-200 border border-white/[0.1]"
                      >
                        {act === 'register' ? 'בדיקת הרשמה' : act === 'cancel' ? 'בדיקת ביטול' : 'בדיקת המתנה'}
                      </button>
                    ))}
                  </div>
                  {classPreviewResult && (
                    <div className="bg-[#060A12] border border-amber-500/30 rounded-lg p-2.5 text-xs space-y-1">
                      <p className="text-amber-200 font-semibold">
                        כתיבה חיה ל-Arbox: כבויה (Preview בלבד)
                      </p>
                      <p className="text-slate-300">{classPreviewResult.summary}</p>
                      {classPreviewResult.sessionTitle && (
                        <p className="text-slate-400">
                          שיעור תואם: {classPreviewResult.sessionTitle} ({classPreviewResult.sessionTime}) · מקומות פנויים:{' '}
                          {classPreviewResult.spotsLeft ?? 'לא זמין'}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Privacy correction / cache cleanup */}
                <div className="space-y-2 border-t border-white/[0.08] pt-3">
                  <p className="text-[11px] text-slate-400">{selectedProfile.dataPrivacyNote}</p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={correctNameInput}
                      onChange={(e) => setCorrectNameInput(e.target.value)}
                      placeholder="תיקון שם..."
                      className="flex-1 bg-[#060A12] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCorrectProfile()}
                      className="px-3 py-1.5 rounded-lg bg-sky-500/20 text-sky-200 border border-sky-400/30 text-xs flex items-center gap-1"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>תקן</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleClearProfileCache()}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 text-rose-200 border border-rose-500/30 text-xs"
                      title="ניקוי מטמון פרופיל (שומר רשומות ביקורת)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Service Tickets */}
      {activeTab === 'tickets' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form
            onSubmit={(e) => void handleCreateTicket(e)}
            className="xl:col-span-4 bg-[#0C1322] border border-white/[0.08] rounded-xl p-5 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-white">פתיחת פניית שירות חדשה</h3>
            <input
              type="text"
              required
              value={ticketPhone}
              onChange={(e) => setTicketPhone(e.target.value)}
              placeholder="מספר טלפון לקוח *"
              className="w-full bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              value={ticketName}
              onChange={(e) => setTicketName(e.target.value)}
              placeholder="שם לקוח"
              className="w-full bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={ticketCategory}
                onChange={(e) => setTicketCategory(e.target.value as ServiceTicketCategory)}
                className="bg-[#060A12] border border-white/[0.1] rounded-lg px-2 py-2 text-xs text-white"
              >
                {Object.entries(TICKET_CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <select
                value={ticketUrgency}
                onChange={(e) => setTicketUrgency(e.target.value as ServiceTicketUrgency)}
                className="bg-[#060A12] border border-white/[0.1] rounded-lg px-2 py-2 text-xs text-white"
              >
                {Object.entries(URGENCY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <input
              type="text"
              required
              value={ticketSubject}
              onChange={(e) => setTicketSubject(e.target.value)}
              placeholder="נושא הפנייה *"
              className="w-full bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white"
            />
            <textarea
              value={ticketDesc}
              onChange={(e) => setTicketDesc(e.target.value)}
              rows={3}
              placeholder="תיאור הפנייה..."
              className="w-full bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              value={ticketAssignee}
              onChange={(e) => setTicketAssignee(e.target.value)}
              placeholder="אחראי טיפול"
              className="w-full bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              disabled={submittingTicket}
              className="w-full py-2 rounded-lg bg-sky-500/25 border border-sky-400/40 text-white text-xs font-semibold hover:bg-sky-500/35 disabled:opacity-50"
            >
              {submittingTicket ? 'פותח פנייה...' : 'פתח פנייה וקשר משימת צוות'}
            </button>
          </form>

          <div className="xl:col-span-8 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-400">מציג {filteredTickets.length} פניות</p>
              <select
                value={ticketStatusFilter}
                onChange={(e) => setTicketStatusFilter(e.target.value as ServiceTicketStatus | 'all' | 'open')}
                className="bg-[#0C1322] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-white"
              >
                <option value="all">כל הסטטוסים</option>
                <option value="open">פתוחות בלבד</option>
                {Object.entries(TICKET_STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>

            {filteredTickets.length === 0 ? (
              <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-8 text-center text-xs text-slate-500">
                אין פניות שירות להצגה.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredTickets.map((t) => (
                  <div key={t.id} className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[11px] text-sky-300 ml-2">{t.ticketCode}</span>
                        <span className="text-sm font-semibold text-white">{t.subject}</span>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {t.customerName ?? t.customerPhone} · {TICKET_CATEGORY_LABELS[t.category]} · דחיפות: {URGENCY_LABELS[t.urgency]} · פתוחה {t.hoursOpen} ש׳
                          {t.linkedTaskId ? ` · משימה #${t.linkedTaskId}` : ''}
                        </div>
                      </div>
                      <select
                        value={t.status}
                        onChange={(e) =>
                          void handleTicketUpdate(t.id, { status: e.target.value as ServiceTicketStatus })
                        }
                        className="bg-[#060A12] border border-white/[0.12] rounded-lg px-2.5 py-1 text-xs text-white"
                      >
                        {Object.entries(TICKET_STATUS_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                    </div>
                    {t.description && <p className="text-xs text-slate-300">{t.description}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Renewals & Retention BI */}
      {activeTab === 'renewals' && (
        <div className="space-y-5">
          {/* Honest BI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-4">
              <p className="text-[11px] text-slate-400">שיעור חידוש מנויים</p>
              <p className="text-2xl font-bold text-white tabular-nums mt-1">
                {snapshot.analytics.renewalRatePercent !== null
                  ? `${snapshot.analytics.renewalRatePercent}%`
                  : 'אין מספיק נתונים'}
              </p>
            </div>
            <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-4">
              <p className="text-[11px] text-slate-400">זמן טיפול ממוצע בפנייה</p>
              <p className="text-2xl font-bold text-white tabular-nums mt-1">
                {snapshot.analytics.avgTicketResolutionHours !== null
                  ? `${snapshot.analytics.avgTicketResolutionHours} ש׳`
                  : 'אין מספיק נתונים'}
              </p>
            </div>
            <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-4">
              <p className="text-[11px] text-slate-400">שיעור סגירת פניות</p>
              <p className="text-2xl font-bold text-emerald-300 tabular-nums mt-1">
                {snapshot.analytics.ticketResolutionRatePercent !== null
                  ? `${snapshot.analytics.ticketResolutionRatePercent}%`
                  : 'אין מספיק נתונים'}
              </p>
            </div>
            <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-4">
              <p className="text-[11px] text-slate-400">חזרו לאחר היעדרות</p>
              <p className="text-sm font-semibold text-slate-400 mt-2">
                {snapshot.analytics.returnedAfterAbsenceCount ?? 'אין מספיק נתונים (דורש סנכרון נוכחות)'}
              </p>
            </div>
          </div>

          <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-4 space-y-1.5 text-xs text-slate-400">
            {snapshot.analytics.dataNotes.map((n) => (
              <p key={n}>• {n}</p>
            ))}
          </div>

          {/* Renewal queue */}
          <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">תור טיוטות חידוש (ללא חיוב אוטומטי)</h3>
              <span className="text-xs text-slate-400 tabular-nums">{snapshot.renewals.length} מועמדים</span>
            </div>
            <table className="w-full text-right text-xs">
              <thead className="border-b border-white/[0.08] text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">לקוח</th>
                  <th className="px-3 py-2.5">מסלול</th>
                  <th className="px-3 py-2.5">תאריך סיום</th>
                  <th className="px-3 py-2.5">סטטוס טיוטה</th>
                  <th className="px-3 py-2.5">הודעה מוצעת (Preview)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {snapshot.renewals.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      אין מנויים מסונכרנים המסתיימים ב-30 הימים הקרובים.
                    </td>
                  </tr>
                ) : (
                  snapshot.renewals.map((r) => (
                    <tr key={r.phone}>
                      <td className="px-3 py-2.5 text-white font-medium">
                        {r.customerName}
                        <span className="block font-mono text-[11px] text-slate-400" dir="ltr">{r.phone}</span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-300">{r.membershipType}</td>
                      <td className="px-3 py-2.5 tabular-nums text-slate-200">{r.membershipEndDate}</td>
                      <td className="px-3 py-2.5">
                        {r.eligibleForDraft ? (
                          <span className="text-emerald-300 font-medium">מותר כטיוטה</span>
                        ) : (
                          <span className="text-amber-300">{r.blockedReason}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-400 max-w-sm">{r.draftMessage}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: 10 Proactive Preview Templates + Holiday Guard */}
      {activeTab === 'templates' && (
        <div className="space-y-5">
          {/* Studio holiday manager */}
          <div className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <CalendarOff className="w-4 h-4 text-amber-300" />
              <span>חסימת שליחה יזומה בשבת ובחגי ישראל</span>
            </div>
            <p className="text-xs text-slate-400">
              מנוע השליחה חוסם אוטומטית כל שליחה יזומה בשבת ומחוץ לשעות א׳–ו׳ 09:00–20:00 (שעון ישראל), וכן בתאריכים המוגדרים כאן:
            </p>
            <form onSubmit={(e) => void handleAddHoliday(e)} className="flex flex-wrap gap-2">
              <input
                type="date"
                value={holidayDate}
                onChange={(e) => setHolidayDate(e.target.value)}
                className="bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-white"
              />
              <input
                type="text"
                value={holidayLabel}
                onChange={(e) => setHolidayLabel(e.target.value)}
                placeholder="תיאור (למשל: ערב פסח)"
                className="bg-[#060A12] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/30 text-sky-200 text-xs"
              >
                הוסף חג / סגירה
              </button>
            </form>
            <div className="flex flex-wrap gap-2 pt-1">
              {snapshot.studioHolidays.length === 0 ? (
                <span className="text-xs text-slate-500">לא הוגדרו תאריכי חג מותאמים אישית.</span>
              ) : (
                snapshot.studioHolidays.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => void handleRemoveHoliday(d)}
                    className="px-2.5 py-1 rounded-lg bg-[#060A12] border border-white/[0.1] text-xs text-slate-200 font-mono hover:border-rose-400/40"
                    title="לחץ להסרה"
                  >
                    {d} ×
                  </button>
                ))
              )}
            </div>
          </div>

          {/* 10 templates */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {snapshot.templates.map((tpl) => (
              <div key={tpl.templateKey} className="bg-[#0C1322] border border-white/[0.08] rounded-xl p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-white">{tpl.title}</h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">{tpl.description}</p>
                  </div>
                  <span className="text-[11px] text-amber-300 font-semibold shrink-0">
                    {tpl.previewOnly ? 'Preview' : 'פעיל'}
                  </span>
                </div>
                {tpl.requiresLiveArboxField && (
                  <p className="text-[11px] text-slate-500">
                    דורש שדה מאומת מ-Arbox: <span className="font-mono text-slate-300">{tpl.requiresLiveArboxField}</span>
                  </p>
                )}
                <div className="bg-[#060A12] border border-white/[0.06] rounded-lg p-2.5 text-xs text-slate-300">
                  {tpl.defaultDraft}
                </div>
                <div className="flex items-center justify-between pt-1 text-xs">
                  <span className="text-slate-500 tabular-nums">צינון: {tpl.cooldownDays} ימים</span>
                  <button
                    type="button"
                    onClick={() => void handleTemplateToggle(tpl.templateKey, { enabled: !tpl.enabled })}
                    className={`px-3 py-1 rounded-lg border text-xs font-medium ${
                      tpl.enabled
                        ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
                        : 'bg-white/[0.04] border-white/[0.1] text-slate-300'
                    }`}
                  >
                    {tpl.enabled ? 'מוכן לטיוטה' : 'כבוי'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
