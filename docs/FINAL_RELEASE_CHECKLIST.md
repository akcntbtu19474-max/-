# רשימת שחרור סופית (Final Release Checklist)

## לפני אישור עלייה לאוויר (`READY_FOR_APPROVAL` → `Go-Live`)
- [x] `tsc --noEmit` עבר ללא שגיאות (`0 errors`).
- [x] `vite build` (`compile_applet`) עבר בהצלחה.
- [x] `npm run build:server` (`dist-server/server.mjs`) עבר בהצלחה.
- [x] 11 חבילות הרגרסיה הקיימות עברו במלואן (**1,775/1,775**).
- [x] חבילת הבדיקה המאוחדת החדשה עברה במלואה (**112/112**).
- [x] DB חי (`data/trainer_bot.db`) נבדק לקריאה בלבד (`integrity_check=ok`, 38 טבלאות, 65 אינדקסים, לא שונה).
- [x] מחירים (410/385/360/335/450/50 ₪), כתובת (`בעלי המלאכה 4, גדרה`), קישור ניסיון והבהרה רפואית שמורים.
- [x] כל 13 הנתיבים הרגישים מחזירים `401` ללא טוקן מאומת.
- [x] `DealSummaryDispatcher` לא מבצע מיגרציה אוטומטית וחוסם כפילות חוצת-ריסטארט כולל `sent_unconfirmed`.
- [x] `eventBus` שומר תאימות לאחור ותומך ב-`correlationId`/`traceId`.
- [x] אינטגרציות מופרדות ל-6 רמות אמת ב-Backend וב-`DecisionCenterView.tsx`.

## שערי אישור אנושיים שטרם בוצעו (חובה לפני `LIVE_VERIFIED`)
- [ ] גיבוי ידני מאומת (`VACUUM INTO`) של `data/trainer_bot.db` ו-`data/wa_auth.db` ליעד חיצוני.
- [ ] אישור מפורש של בעלת הסטודיו להרצת מיגרציות `autonomy_*` ו-`bi_*` על ה-DB החי.
- [ ] אימות משתני סביבה חזקים בייצור (`ADMIN_PASSCODE`, `SESSION_SECRET`).
- [ ] בדיקה חיה מבוקרת של WhatsApp (למספר בדיקה בלבד), Gemini ו-Arbox (קריאה בלבד).
- [ ] החלטה עסקית לגבי חיבור עתידי של Grow ו-Morning (כיום מנותקים בכוונה).
- [ ] בדיקת שפיות אנושית (UAT) בממשק הניהול וכיבוי `automation_kill_switch` אם הופעל.
- [ ] חתימת בעלת הסטודיו למעבר מ-`READY_FOR_APPROVAL` ל-`LIVE_VERIFIED`.
