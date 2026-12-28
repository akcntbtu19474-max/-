# תוכנית מיגרציית DB בטוחה (`data/trainer_bot.db`)

**חשוב:** מסמך זה מתאר תוכנית לביצוע **אך ורק לאחר אישור מפורש של בעלת הסטודיו**. **אף מיגרציה לא הורצה על `data/trainer_bot.db` בסשן זה.**

## מצב נוכחי מאומת (קריאה בלבד)
- קובץ חי: `data/trainer_bot.db`
- `PRAGMA integrity_check`: `ok`
- טבלאות קיימות: **38**
- אינדקסים קיימים: **65**
- `messages.id`: `TEXT`
- `persistenceMigrated`: `false`
- `biMigrated`: `false`

## טבלאות תוספתיות שיתווספו (ללא מחיקה או שינוי טבלאות קיימות!)
### מיגרציית Autonomy Persistence (`runAutonomyPersistenceMigration`)
1. `autonomy_schema_meta`
2. `autonomy_processes`
3. `autonomy_process_events`
4. `autonomy_audit_records`
5. `autonomy_recovery_runs`

### מיגרציית Business Intelligence (`runBusinessIntelligenceMigration`)
6. `bi_schema_meta`
7. `bi_deal_summaries`
8. `bi_conversation_summaries`
9. `bi_customer_profile_corrections`

## שלבי ביצוע מומלצים (לאחר קבלת אישור)
1. **הקפאת פעולות / חלון תחזוקה קצר:** עצירת הבוט או הפעלת `automation_kill_switch`.
2. **גיבוי חובה לפני מיגרציה:** ביצוע `VACUUM INTO` לקובץ גיבוי עם חותמת זמן ואימות `PRAGMA integrity_check === 'ok'`.
3. **הרצה מבוקרת של מיגרציית Persistence** (אידמפוטנטית — אומתה בריצה כפולה על temp DB).
4. **הרצה מבוקרת של מיגרציית BI** (אידמפוטנטית — אומתה בריצה כפולה על temp DB).
5. **אימות פוסט-מיגרציה:**
   - בדיקת `PRAGMA integrity_check === 'ok'`.
   - קריאה ל-`GET /api/lab/production-readiness` (מאומתת טוקן) ואימות `persistenceMigrated: true`, `biMigrated: true`.
   - השוואת ספירת שורות בכל טבלאות הליבה (`conversations`, `messages`, `leads`, `customers`) לפני ואחרי — ללא שינוי.
6. **כיבוי `automation_kill_switch`** לאחר אישור בדיקת שפיות.
