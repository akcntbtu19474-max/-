# ארכיטקטורת המערכת המאוחדת — No Limits Studio Bot

**תאריך:** 2026-12-28  
**ממדי הפרויקט המאומתים:**
- `server/`: **35 מודולי TypeScript**
- `src/components/`: **35 קומפוננטות React**
- `scripts/`: **26 סקריפטים (כולל 12 חבילות בדיקה פעילות)**
- DB חי (`data/trainer_bot.db`, קריאה בלבד): **38 טבלאות**, **65 אינדקסים**, `integrity_check=ok`
- DB מבודד לאחר מיגרציות תוספתיות: **38 טבלאות בסיס + 9 טבלאות תוספתיות** (`autonomy_*`, `bi_*`)

## שכבות ליבה (ללא מנועים כפולים)
1. **כניסת תעבורה ו-HTTP (`server.ts`, `server/routes.ts`)**
   - `x-powered-by` כבוי, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy`, מגבלת JSON של `64kb`.
   - `apiRouter.use(requireAdminAuth)` מוגדר בשורה 305 של `server/routes.ts` ומגן על `studioRouter` ועל `intelligenceLabRouter` (`/api/lab/*`).
2. **אירועים ותצפית (`server/eventBus.ts`)**
   - `EventEnvelope` מוסיף `eventId`, `correlationId`, `traceId`, `source`, `timestamp` תוך תאימות מלאה לאחור ל-`publish`/`subscribe`.
3. **שיחה והבנת עברית (`server/conversationState.ts`, `server/fastReply.ts`, `server/customerIntelligence.ts`)**
   - נורמליזציה עברית, שגיאות כתיב/סלנג, זיכרון רב-תורי, החלפת נושא, ו-fastReply אופליין ללא תלות ב-Gemini.
4. **מוח מרכזי ושירות/מכירות (`server/masterIntelligence.ts`)**
   - אבחון 17 קטגוריות שירות, ניתוח מכירות, בקרת איכות (`auditMasterReplyQuality`), ובקרת בטיחות (`auditServiceReplySafety`).
5. **אוטונומיה, הרשאות ואינטגרציות (`server/decisionEngine.ts`, `server/adminCommands.ts`)**
   - מטריצת הרשאות דטרמיניסטית, חסימת Prompt Injection, `AutonomyExecutionGuard`, `CircuitBreaker`, `PendingProcessTracker`.
   - רישום אינטגרציות ב-**6 רמות אמת נפרדות** (`configuredInEnv`, `connected`, `authenticated`, `verified`, `tested`, `testedInRealAction`).
6. **שימור והתאוששות (`server/persistenceRecovery.ts`)**
   - `DurableAutonomyStore` עם idempotency, בעלות קשיחה, נעילה אופטימיסטית (`version_conflict`), והתאוששות אידמפוטנטית אחרי קריסה/אתחול.
   - טבלאות תוספתיות (טרם הורצו על ה-DB החי): `autonomy_schema_meta`, `autonomy_processes`, `autonomy_process_events`, `autonomy_audit_records`, `autonomy_recovery_runs`.
7. **בינה עסקית וייחוס (`server/businessIntelligence.ts`)**
   - `extractCustomerMotivation`, `extractSalesAttribution`, `reconstructCustomerJourney`, `buildConversationSummary`, `verifyDealFromTrustedSource`.
   - `DealSummaryDispatcher` מגובה SQLite (אופציונלי, ללא מיגרציה אוטומטית) עם `previewOnly`, סטטוס `failed` כן, וחסימת כפילות חוצת-ריסטארט כולל `sent_unconfirmed`.
   - טבלאות תוספתיות (טרם הורצו על ה-DB החי): `bi_schema_meta`, `bi_deal_summaries`, `bi_conversation_summaries`, `bi_customer_profile_corrections`.
8. **מעבדת ניהול ומתג חירום (`server/intelligenceLabDb.ts`, `server/intelligenceLabRoutes.ts`)**
   - דגל `automation_kill_switch` (`enabled: 0`) בתוך `system_feature_flags` הקיימת.
   - נתיב `GET /api/lab/alerts-preview` (קריאה בלבד, 9 קטגוריות ממוסכות, 0 שליחות).
9. **ממשק ניהול (`src/lib/api.ts`, `src/components/DecisionCenterView.tsx`, `SalesIntelligenceView.tsx`, `ServiceIntelligenceView.tsx`)**
   - חיבור ישיר ל-API המאובטח עם תצוגת 6 רמות אמת, תוויות בעברית ותג Kill Switch.

## זרימת נתונים מאובטחת
`הודעה נכנסת / בקשת API` → `requireAdminAuth` (או אימות מנהל ב-WA) → `conversationState` → `masterIntelligence` + `decisionEngine` → `validateReplyQuality` / `auditServiceReplySafety` → `persistenceRecovery` / `businessIntelligence` (רק כשהסכימה עברה מיגרציה מפורשת) → `eventBus` (`EventEnvelope`) → UI / תור התראות.
