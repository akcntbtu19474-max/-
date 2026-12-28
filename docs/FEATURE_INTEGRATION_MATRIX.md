# מטריצת אינטגרציית פיצ'רים — Backend ↔ Frontend ↔ DB ↔ Tests

| פיצ'ר / מנוע | Backend | נתיב API / אירוע | Frontend | DB | בדיקה מאמתת |
|---|---|---|---|---|---|
| מרכז החלטות ואינטגרציות (6 רמות אמת) | `decisionEngine.ts`, `intelligenceLabRoutes.ts` | `GET /api/lab/decision-center` | `DecisionCenterView.tsx` | קריאה בלבד + `system_feature_flags` | `test-ultimate-master-suite.mts`, `test-master-autonomy-250.mts` |
| מתג חירום מרכזי (`automation_kill_switch`) | `intelligenceLabDb.ts` | נחשף ב-`/api/lab/decision-center` ו-`/api/lab/alerts-preview` | `DecisionCenterView.tsx` (תג קריאה בלבד) | `system_feature_flags` | `test-ultimate-master-suite.mts` |
| תצוגה מקדימה של 9 קטגוריות התראות | `intelligenceLabRoutes.ts` | `GET /api/lab/alerts-preview` | API מוכן לצריכה | קריאה בלבד | `test-ultimate-master-suite.mts` |
| סיכומי עסקאות למנהלת (מגובה SQLite) | `businessIntelligence.ts` (`DealSummaryDispatcher`) | דרך שכבת השירות / API | `SalesIntelligenceView.tsx` | `bi_deal_summaries` (דורש מיגרציה חיה) | `test-ultimate-master-suite.mts`, `test-master-bi-350.mts` |
| בינה עסקית וייחוס 4 ממדים | `businessIntelligence.ts` | `GET /api/lab/sales-intelligence` | `SalesIntelligenceView.tsx` | הפרדת `dataOrigin` | `test-master-bi-350.mts`, `test-ultimate-master-suite.mts` |
| מסע לקוח וסיכום שיחה | `businessIntelligence.ts` | `GET /api/lab/conversations/:id/journey` | מסכי שיחה / BI | `bi_conversation_summaries` (דורש מיגרציה) | `test-ultimate-master-suite.mts` |
| דו"ח יומי למנהלת | `intelligenceLabRoutes.ts` | `GET /api/lab/daily-intelligence` | מסך דוחות | קריאה בלבד | `test-ultimate-master-suite.mts` |
| שירות לקוחות (17 קטגוריות) | `masterIntelligence.ts` | `GET /api/lab/service-intelligence` | `ServiceIntelligenceView.tsx` | `service_tickets`, `service_ticket_events` | `test-master-service-200.mts`, `test-ultimate-master-suite.mts` |
| שימור והתאוששות (`DurableAutonomyStore`) | `persistenceRecovery.ts` | דרך Decision Center | `DecisionCenterView.tsx` | `autonomy_*` (דורש מיגרציה חיה) | `test-master-persistence-300.mts`, `test-ultimate-master-suite.mts` |
| מעטפת אירועים ו-Trace ID | `eventBus.ts` | `publishWithTrace` / `subscribeEnvelopes` | תואם SSE קיים | בזיכרון | `test-ultimate-master-suite.mts` |
| בדיקת מוכנות לייצור | `businessIntelligence.ts` | `GET /api/lab/production-readiness` | מרכז ניהול | קריאה בלבד (`integrity_check`) | `test-ultimate-master-suite.mts` |
| ייצוא מאובטח (CSV/JSON) | `routes.ts` | `GET /api/export/:type` | כפתורי ייצוא | `leads`, `customers`, `conversations` | `test-ultimate-master-suite.mts` (SQLi/CSV/Masking) |
| פקודות מנהל בווטסאפ | `adminCommands.ts` | אירוע WA נכנס (מורשה בלבד) | לוג פקודות | `admin_command_logs` | `test-mega-upgrade.mts`, `test-handover-scenarios.mts` |
| גיבוי ושחזור | `backupService.ts` | `GET /api/backups` (מאומת) | מסך גיבויים | `VACUUM INTO` + `pre_restore` | `test-ultimate-master-suite.mts` |
