# ביקורת אבטחה (Security Audit) — No Limits Studio Bot

**תאריך ביקורת:** 2026-12-28  
**מצב אבטחה:** חזק בסביבה מבודדת; נותרו בדיקות תצורה נדרשות לסביבת הייצור החיה.

## ממצאים שאומתו בקוד ובבדיקות HTTP אמיתיות
| בדיקה | סטטוס | ראיה |
|---|---|---|
| אימות API מרכזי (`requireAdminAuth`) | **PASS** | מוגדר ב-`server/routes.ts:305` לפני `studioRouter` ו-`intelligenceLabRouter` |
| חסימת גישה ללא טוקן (401) | **PASS** | 13/13 נתיבים רגישים מחזירים `401` (כולל `/api/lab/alerts-preview`, `/api/export/*`, `/api/backups`) |
| חסימת טוקן מזויף | **PASS** | `verifyAdminToken` דוחה טוקן שעבר שינוי או ריק |
| SQL Injection בפרמטרי חיפוש | **PASS** | שאילתות פרמטריות ב-`sales-intelligence` ו-`service-intelligence` |
| CSV Formula Injection | **PASS** | `escapeCsvCell` (`server/routes.ts:2053`) מנטרל `=`, `+`, `-`, `@`, `\t`, `\r` |
| מיסוך טלפונים ב-`/api/export/conversations` | **PASS** | מופיע כ-`***-2233`, ללא תמלילים גולמיים |
| מיסוך טלפונים ב-`/api/lab/alerts-preview` ו-`/decision-center` | **PASS** | אומת באמצעות regex שאין מספרי טלפון ישראליים גולמיים |
| הסתרת סודות/PII בלוגים (`sanitizeLogText`) | **PASS** | 6/6 דוגמאות (`AIza`, `sk_live`, `Bearer`, `SESSION_SECRET`, טלפון, hex) |
| סינון תווי בקרה וטלפון ב-Persistence | **PASS** | `sanitizePersistenceText` |
| נרמול וגיבוב מזהה לקוח (`hashCustomerRef`) | **PASS** | זהה ל-`050`, `+97250`, `97250` |
| כותרות אבטחת HTTP | **PASS** | `x-powered-by` כבוי, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy` |
| הגבלת גוף בקשה | **PASS** | `express.json({ limit: '64kb' })` |
| מניעת דליפת stack traces ב-404 | **PASS** | בדיקת נתיב חסר החזירה JSON נקי |
| הגנת SSRF ב-webhook חיצוני | **PASS** | `BUG-07` (mapped IPv6 + CGNAT) |
| מניעת Path Traversal בגיבויים | **PASS** | regex + `path.sep` ב-`server/backupService.ts` |
| חסימת Prompt Injection | **PASS** | `evaluateAutonomyDecision` מחזיר `safe_refusal` |
| הרשאות פקודות מנהל ב-WA | **PASS** | טלפון לא מורשה נחסם; אישור שני מנהלים מבודד |

## פערים והמלצות לפני עלייה לאוויר
1. **אימות משתני סביבה בייצור:** לוודא `ADMIN_PASSCODE` ו-`SESSION_SECRET` חזקים וארוכים, ללא ערכי ברירת מחדל.
2. **RBAC מלא ב-DB:** כיום יש מנגנון Auth אחיד למנהל המערכת + אימות רשימת טלפונים מורשים בווטסאפ (ללא תפקידים מרובים ב-UI).
3. **HTTPS / Reverse Proxy:** להריץ מאחורי Nginx/Caddy עם TLS תקף והגבלת קצב נוספת ברמת הרשת.
4. **גיבוי חיצוני מוצפן:** להעלות עותקי `VACUUM INTO` לאחסון off-site מוצפן.
