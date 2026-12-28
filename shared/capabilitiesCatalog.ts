export type CapabilityStatus =
  | 'implemented_verified'
  | 'implemented_unverified'
  | 'in_progress'
  | 'planned';

export type CapabilityCategory =
  | 'מרכז הבקרה ודשבורד'
  | 'שיחות, Copilot והקשר'
  | 'לקוחות, לידים ומשימות'
  | 'שליטה בבוט והגדרות'
  | 'פקודות מנהל בוואטסאפ'
  | 'התראות ושני מנהלים'
  | 'מעבדת AI ואיכות'
  | 'ידע, גרסאות ואוטומציה'
  | 'מפת דרכים והרחבות עתידיות';

export interface CapabilityItem {
  id: string;
  title: string;
  category: CapabilityCategory;
  status: CapabilityStatus;
  description: string;
  dependencies: string;
  complexity: 'נמוכה' | 'בינונית' | 'גבוהה';
  risk: 'נמוך' | 'בינוני' | 'גבוה';
  businessValue: 'גבוה' | 'בינוני' | 'אסטרטגי';
  linkedView?: string;
}

export const CAPABILITY_STATUS_META: Record<
  CapabilityStatus,
  { label: string; badgeClass: string }
> = {
  implemented_verified: {
    label: 'ממומש ונבדק',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  implemented_unverified: {
    label: 'ממומש — ממתין לבדיקה חיה',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  in_progress: {
    label: 'בפיתוח',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  planned: {
    label: 'מתוכנן (Roadmap)',
    badgeClass: 'bg-slate-700/60 text-slate-300 border-slate-600/60',
  },
};

/**
 * Honest, structured catalog of real No Limits Studio Bot capabilities
 * plus planned future roadmap items. Zero fake placeholder items.
 */
export const CAPABILITIES_CATALOG: CapabilityItem[] = [
  // מרכז הבקרה ודשבורד
  {
    id: 'cc_overview',
    title: 'מרכז בקרה מאוחד (Command Center)',
    category: 'מרכז הבקרה ודשבורד',
    status: 'implemented_verified',
    description: 'מבט-על בזמן אמת עם בורר טווח זמן (היום / 7 / 30 / 90 ימים), מדדי בריאות ותעבורה אמיתיים מ-SQLite, קיצורי דרך לכל מודול ומדריך מנהלים.',
    dependencies: 'API /api/lab/command-center, SQLite',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'command_center',
  },
  {
    id: 'cc_sidebar',
    title: 'סרגל צד RTL מתקפל וחכם',
    category: 'מרכז הבקרה ודשבורד',
    status: 'implemented_verified',
    description: 'מצב מורחב ומכווץ הנשמר ב-localStorage, קטגוריות מתקפלות, חיפוש מהיר בתפריט, Tooltips ומונים חיים לשיחות והתראות.',
    dependencies: 'Sidebar.tsx, localStorage',
    complexity: 'נמוכה',
    risk: 'נמוך',
    businessValue: 'גבוה',
  },
  {
    id: 'cc_global_search',
    title: 'חיפוש גלובלי וקיצור מקלדת Ctrl/Cmd+K',
    category: 'מרכז הבקרה ודשבורד',
    status: 'implemented_verified',
    description: 'חיפוש חוצה-מערכת בשיחות, לקוחות, לידים, משימות, בקשות הקפאה, ניווט מהיר והיסטוריית חיפושים מקומית.',
    dependencies: 'GlobalSearchModal.tsx, /api/search',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'גבוה',
  },
  {
    id: 'cc_whats_new',
    title: 'לוח מה חדש ומפת מערכת',
    category: 'מרכז הבקרה ודשבורד',
    status: 'implemented_verified',
    description: 'סקירת כל היכולות שנוספו בגרסה וקשרי המודולים של הפלטפורמה.',
    dependencies: 'CommandCenterView.tsx',
    complexity: 'נמוכה',
    risk: 'נמוך',
    businessValue: 'בינוני',
    linkedView: 'command_center',
  },

  // שיחות, Copilot והקשר
  {
    id: 'conv_inbox',
    title: 'תיבת שיחות WhatsApp עם מצבי בוט/נציג',
    category: 'שיחות, Copilot והקשר',
    status: 'implemented_verified',
    description: 'ניהול שיחות מלא, העברה למצב נציג אנושי, תגיות כשל/חסימה/המתנה, חיפוש פנימי בתוך השיחה והעתקה מהירה של הודעות וסיכומים.',
    dependencies: 'ConversationsView.tsx, /api/conversations',
    complexity: 'גבוהה',
    risk: 'בינוני',
    businessValue: 'אסטרטגי',
    linkedView: 'conversations',
  },
  {
    id: 'conv_copilot',
    title: 'Human Copilot (טיוטות בלבד)',
    category: 'שיחות, Copilot והקשר',
    status: 'implemented_verified',
    description: 'הצעת טיוטת מענה מאומתת, הצעות משימה לאישור מנהל וניתוח הקשר שיחה — לעולם אינו שולח הודעות אוטומטית.',
    dependencies: '/api/lab/conversations/:id/copilot',
    complexity: 'גבוהה',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'conversations',
  },
  {
    id: 'conv_replay',
    title: 'שחזור שיחה (Replay) לקריאה בלבד',
    category: 'שיחות, Copilot והקשר',
    status: 'implemented_verified',
    description: 'צפייה כרונולוגית בכל שלבי ההודעות והכשלים בשיחה לצורכי בקרת איכות ואבחון.',
    dependencies: '/api/lab/conversations/:id/replay',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'גבוה',
    linkedView: 'conversations',
  },
  {
    id: 'conv_lifecycle',
    title: 'אינטליגנציית מחזור חיי לקוח (מתעניינים ומתאמנים)',
    category: 'שיחות, Copilot והקשר',
    status: 'implemented_verified',
    description: 'הבחנה בין לקוח חדש למתאמן קיים, זיכרון הקשר, זיהוי כוונות ושירות מותאם.',
    dependencies: 'customerLifecycle.ts, CustomerLifecycleView.tsx',
    complexity: 'גבוהה',
    risk: 'בינוני',
    businessValue: 'אסטרטגי',
    linkedView: 'lifecycle',
  },

  // לקוחות, לידים ומשימות
  {
    id: 'crm_customers',
    title: 'ניהול לקוחות CRM',
    category: 'לקוחות, לידים ומשימות',
    status: 'implemented_verified',
    description: 'רישום וניהול מתאמנים, פרטי מנוי, סטטוסים וסינון מתקדם.',
    dependencies: 'CustomersView.tsx, studioDb.ts',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'customers',
  },
  {
    id: 'crm_leads',
    title: 'משפך לידים ואימוני ניסיון',
    category: 'לקוחות, לידים ומשימות',
    status: 'implemented_verified',
    description: 'מעקב אחר מתעניינים חדשים, סטטוס טיפול ותיאום אימון ניסיון (50 ₪).',
    dependencies: 'LeadsView.tsx, studioDb.ts',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'leads',
  },
  {
    id: 'crm_tasks',
    title: 'משימות ומעקב צוות',
    category: 'לקוחות, לידים ומשימות',
    status: 'implemented_verified',
    description: 'ניהול משימות פתוחות, בטיפול, באיחור והמרת הצעות Copilot למשימות באישור מנהל.',
    dependencies: 'TasksView.tsx, studioDb.ts',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'גבוה',
    linkedView: 'tasks',
  },

  // שליטה בבוט והגדרות
  {
    id: 'bot_control_center',
    title: 'מרכז שליטה בבוט (Bot Control Center)',
    category: 'שליטה בבוט והגדרות',
    status: 'implemented_verified',
    description: 'מצב חי של הבוט, WhatsApp, Gemini, מענה מהיר, זיכרון, מאגר ידע, שיהוי, שגיאות אחרונות, בלוק "מה הבוט עושה כרגע?" וכיבוי/הדלקה עם אישור מפורש.',
    dependencies: 'BotControlCenterView.tsx, /api/lab/bot-control',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'bot_control',
  },
  {
    id: 'bot_settings',
    title: 'הגדרות בוט, חסימות וחיבור WhatsApp',
    category: 'שליטה בבוט והגדרות',
    status: 'implemented_verified',
    description: 'שליטה מלאה בהודעות פתיחה, פרומפט, שעות, מספרי התראה וניהול רשימת חסימה.',
    dependencies: 'SettingsView.tsx, ConnectionView.tsx, BlockedNumbersView.tsx',
    complexity: 'בינונית',
    risk: 'בינוני',
    businessValue: 'אסטרטגי',
    linkedView: 'settings',
  },
  {
    id: 'bot_feature_flags',
    title: 'Feature Flags בטוחים (ניסיוניים כבויים כברירת מחדל)',
    category: 'שליטה בבוט והגדרות',
    status: 'implemented_verified',
    description: 'מתגים מבוקרים להפעלת או כיבוי יכולות חדשות בסביבת הניהול עם רישום היסטוריית שינויים.',
    dependencies: 'intelligenceLabDb.ts, /api/lab/feature-flags',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'גבוה',
    linkedView: 'ai_lab',
  },

  // פקודות מנהל בוואטסאפ
  {
    id: 'cmd_registry',
    title: 'מרשם פקודות מנהל מרכזי (Command Registry)',
    category: 'פקודות מנהל בוואטסאפ',
    status: 'implemented_verified',
    description: 'מאגר מובנה של כל פקודות הניהול כולל קטגוריות, תיאורים, תחביר, דוגמאות, כינויים, דגלי קריאה/אישור ו-error hints.',
    dependencies: 'adminCommands.ts, /api/lab/commands',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'command_center',
  },
  {
    id: 'cmd_bare_hebrew',
    title: 'פקודות טבעיות בעברית למנהלים מורשים בלבד',
    category: 'פקודות מנהל בוואטסאפ',
    status: 'implemented_verified',
    description: 'תמיכה בפקודות ללא ! (כגון "פקודות", "סטטוס בוט", "מה דורש טיפול", "ציון איכות", "בדיקת שני מנהלים") אך ורק מהטלפונים המורשים — לקוחות רגילים אינם מיורטים.',
    dependencies: 'adminCommands.ts (isAuthorizedManagerPhone)',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
  },
  {
    id: 'cmd_confirm_ttl',
    title: 'מנגנון אישור דו-שלבי לפקודות רגישות (TTL 2 דק׳)',
    category: 'פקודות מנהל בוואטסאפ',
    status: 'implemented_verified',
    description: 'פקודות השהיה, סגירה/החזרה לבוט והחלטות הקפאה דורשות !אישור מאותו מנהל שהתחיל את הפעולה.',
    dependencies: 'adminCommands.ts',
    complexity: 'גבוהה',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
  },

  // התראות ושני מנהלים
  {
    id: 'alerts_dual_manager',
    title: 'מערכת הפצה אטומית לשני מנהלים קבועים',
    category: 'התראות ושני מנהלים',
    status: 'implemented_verified',
    description: 'כל התראת מערכת ולקוח מופצת אטומית לשני המנהלים עם מניעת כפילויות, cooldown מתמשך וניסיונות חוזרים מוגבלים.',
    dependencies: 'alertService.ts, alertsDb.ts',
    complexity: 'גבוהה',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'alerts',
  },
  {
    id: 'alerts_structured_templates',
    title: 'תבניות התראה מובנות (מה בוצע / מה דורש טיפול / צעד מומלץ)',
    category: 'התראות ושני מנהלים',
    status: 'implemented_verified',
    description: 'פורמטים משודרגים ללקוח חדש, לקוח חוזר, סיכום שיחה, בקשת נציג, תקלה, התאוששות, דוח יומי, עניין בהרשמה, תלונה, לקוח ממתין וחריגת איכות.',
    dependencies: 'alertService.ts',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
  },
  {
    id: 'alerts_center_ui',
    title: 'מרכז התראות מסונן עם מיסוך מספרי מנהלים ואישור retry',
    category: 'התראות ושני מנהלים',
    status: 'implemented_verified',
    description: 'חיפוש, סינון לפי חומרה/סוג/סטטוס, תקציר מסירה לפי מנהל מורשה #1/#2 (ללא חשיפת מספרים גולמיים) ואישור מפורש לפני שליחה חוזרת ידנית.',
    dependencies: 'AlertsCenterView.tsx, /api/lab/alerts-summary',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'גבוה',
    linkedView: 'alerts',
  },

  // מעבדת AI ואיכות
  {
    id: 'ai_lab_simulator',
    title: 'מעבדת AI וסימולטור שיחות מבודד + A/B Compare',
    category: 'מעבדת AI ואיכות',
    status: 'implemented_verified',
    description: '10 סוכנים מתמחים, 15 תרחישים מובנים והשוואת גרסאות מענה בזיכרון ללא שליחת WhatsApp וללא כתיבה לטבלאות חיות.',
    dependencies: 'agentCore.ts, AiLabView.tsx',
    complexity: 'גבוהה',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'ai_lab',
  },
  {
    id: 'ai_health_score',
    title: 'ציון בריאות מערכת 0-100 ואבחון כשלים פרואקטיבי',
    category: 'מעבדת AI ואיכות',
    status: 'implemented_verified',
    description: 'שקלול שקוף של WhatsApp, Gemini, תור התראות, שגיאות וגיבויים — מוגבל ל-59 בעת כשל קריטי פעיל.',
    dependencies: 'intelligenceLabDb.ts',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'ai_lab',
  },
  {
    id: 'ai_privacy_readiness',
    title: 'מרכז פרטיות ומוכנות לשחרור',
    category: 'מעבדת AI ואיכות',
    status: 'implemented_verified',
    description: 'דוח מצב פרטיות, חסימות ואיכות נתונים (קריאה בלבד) ובדיקת מוכנות אוטומטית.',
    dependencies: 'intelligenceLabDb.ts, AiLabView.tsx',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'גבוה',
    linkedView: 'ai_lab',
  },

  // ידע, גרסאות ואוטומציה
  {
    id: 'kb_versioning',
    title: 'הצעות ידע מנוהלות עם גרסאות ו-Rollback',
    category: 'ידע, גרסאות ואוטומציה',
    status: 'implemented_verified',
    description: 'טיוטות והצעות עדכון ידע עם אישור מנהל, היסטוריית גרסאות מלאה ויכולת שחזור בטוחה.',
    dependencies: 'intelligenceLabDb.ts, /api/lab/knowledge-proposals',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'ai_lab',
  },
  {
    id: 'kb_arbox_sync',
    title: 'חיבור Arbox v3 (ללא שינוי במסגרת שדרוג זה)',
    category: 'ידע, גרסאות ואוטומציה',
    status: 'implemented_unverified',
    description: 'אינטגרציית לוח אימונים, מנויים ובקשות הקפאה קיימת. נשמרה ללא שינוי במסגרת שדרוג זה.',
    dependencies: 'arboxService.ts, freezeService.ts',
    complexity: 'גבוהה',
    risk: 'גבוה',
    businessValue: 'אסטרטגי',
    linkedView: 'arbox',
  },
  {
    id: 'kb_feedback_loop',
    title: 'לולאת משוב ואימון לבוט',
    category: 'ידע, גרסאות ואוטומציה',
    status: 'implemented_verified',
    description: 'שמירת הערות מנהל על תשובות שגויות, קטגוריזציה ואישור/דחייה של תיקונים.',
    dependencies: 'intelligenceLabDb.ts, /api/lab/feedback',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'גבוה',
    linkedView: 'ai_lab',
  },

  // מפת דרכים והרחבות עתידיות (מתוכנן בלבד — מוצהר בכנות)
  {
    id: 'rm_crm_pipelines',
    title: 'צינורות מכירה מותאמים (Kanban & SLA)',
    category: 'מפת דרכים והרחבות עתידיות',
    status: 'planned',
    description: 'ניהול שלבי מכירה מתקדמים עם זמני תגובה יעד והתראות חריגת SLA מותאמות אישית.',
    dependencies: 'הרחבת Leads DB + UI גרירה',
    complexity: 'בינונית',
    risk: 'בינוני',
    businessValue: 'גבוה',
  },
  {
    id: 'rm_automations_builder',
    title: 'בונה אוטומציות חזותי (Triggers / Conditions / Actions)',
    category: 'מפת דרכים והרחבות עתידיות',
    status: 'planned',
    description: 'בניית זרימות המשך מותאמות אישית עם תצוגה מקדימה ומצב Dry-Run לפני הפעלה.',
    dependencies: 'מנוע חוקים מבוסס DB + Sandbox',
    complexity: 'גבוהה',
    risk: 'גבוה',
    businessValue: 'אסטרטגי',
  },
  {
    id: 'rm_role_permissions',
    title: 'הרשאות RBAC מרובות תפקידים לצוות הסטודיו',
    category: 'מפת דרכים והרחבות עתידיות',
    status: 'planned',
    description: 'הפרדת הרשאות בין בעלים, מנהל קבלה, מאמן ואנליסט קריאה בלבד.',
    dependencies: 'שדרוג מערכת auth.ts ו-audit logs',
    complexity: 'גבוהה',
    risk: 'גבוה',
    businessValue: 'גבוה',
  },
  {
    id: 'rm_scheduled_reports',
    title: 'דוחות מתוזמנים מותאמים (שבועי / חודשי / PDF)',
    category: 'מפת דרכים והרחבות עתידיות',
    status: 'planned',
    description: 'ייצוא דוחות מעוצבים וניתוחי מגמות תקופתיים לפי בחירת מנהל.',
    dependencies: 'מתזמן + מחולל דוחות צד שרת',
    complexity: 'בינונית',
    risk: 'נמוך',
    businessValue: 'בינוני',
  },
  {
    id: 'rm_ab_live_experiments',
    title: 'ניסויי A/B מבוקרים על תבניות תשובה (Opt-In)',
    category: 'מפת דרכים והרחבות עתידיות',
    status: 'planned',
    description: 'השוואה סטטיסטית של ניסוחי מענה ושיעור תיאום אימון ניסיון רק לאחר אישור מנהל.',
    dependencies: 'Feature Flags + מנוע מדידת המרות',
    complexity: 'גבוהה',
    risk: 'בינוני',
    businessValue: 'גבוה',
  },
  {
    id: 'rm_smart_retention',
    title: 'תחזית נטישה ושימור מתאמנים פרואקטיבי',
    category: 'מפת דרכים והרחבות עתידיות',
    status: 'planned',
    description: 'זיהוי מוקדם של ירידה בנוכחות או סימני התלבטות לפני פקיעת מנוי והמלצת פנייה אישית.',
    dependencies: 'היסטוריית נוכחות Arbox + מודל ציונים',
    complexity: 'גבוהה',
    risk: 'בינוני',
    businessValue: 'אסטרטגי',
  },
  {
    id: 'handover_guide_maya',
    title: 'מרכז מוכנות ומדריך הפעלה למאיה',
    category: 'מרכז הבקרה ודשבורד',
    status: 'implemented_verified',
    description: 'טבלת אינטגרציות ב-4 שלבים (מפתח / אימות / שליפה / פעולה), צ׳ק-ליסט מסירה חי, יעדים עסקיים מול נתוני אמת ומדריך שימוש יומיומי בעברית פשוטה.',
    dependencies: 'HandoverGuideView.tsx, /api/lab/handover-readiness',
    complexity: 'נמוכה',
    risk: 'נמוך',
    businessValue: 'אסטרטגי',
    linkedView: 'handover',
  },
  {
    id: 'ext_upapp_freefit_safe_reply',
    title: 'מענה כנה לפניות UpApp ו-Freefit',
    category: 'שיחות, Copilot והקשר',
    status: 'implemented_verified',
    description: 'הבהרה אמינה ללא המצאת תנאי הסדר או זכאות, והצעת העברה לצוות הסטודיו.',
    dependencies: 'fastReply.ts',
    complexity: 'נמוכה',
    risk: 'נמוך',
    businessValue: 'בינוני',
  },
  {
    id: 'ext_grow_payments',
    title: 'חיבור API חי למערכת התשלומים Grow',
    category: 'מפת דרכים והרחבות עתידיות',
    status: 'planned',
    description: 'בירור סטטוס תשלום בזמן אמת ויצירת קישורים ישירים. כרגע אין מפתח/אינטגרציית Grow מחוברת והבוט מעביר בירורי תשלום לנציג.',
    dependencies: 'מפתחות Grow API + הרשאות אבטחה',
    complexity: 'גבוהה',
    risk: 'גבוה',
    businessValue: 'אסטרטגי',
  },
  {
    id: 'ext_morning_receipts',
    title: 'חיבור API חי ל-Morning (חשבונית ירוקה) לקבלות',
    category: 'מפת דרכים והרחבות עתידיות',
    status: 'planned',
    description: 'איתור ושליחה מאובטחת של קבלות/חשבוניות. כרגע הבוט מסביר שאין חיבור אוטומטי ומציע העברה לצוות.',
    dependencies: 'מפתחות Morning / Green Invoice API',
    complexity: 'בינונית',
    risk: 'בינוני',
    businessValue: 'גבוה',
  },
];

export function getCapabilitiesSummary() {
  const counts: Record<CapabilityStatus, number> = {
    implemented_verified: 0,
    implemented_unverified: 0,
    in_progress: 0,
    planned: 0,
  };
  for (const item of CAPABILITIES_CATALOG) {
    counts[item.status] += 1;
  }
  const implementedTotal = counts.implemented_verified + counts.implemented_unverified;
  const total = CAPABILITIES_CATALOG.length;
  return {
    total,
    implementedTotal,
    counts,
    implementedPercent: total > 0 ? Math.round((implementedTotal / total) * 100) : 0,
  };
}
