# אימות גיבוי ושחזור (Backup & Restore Validation)

**היקף האימות:** בוצע **100% על מסד נתונים זמני ומבודד** ב-`os.tmpdir()` (`scripts/test-ultimate-master-suite.mts`). לא נרשם או שוחזר דבר על `data/trainer_bot.db` או `data/wa_auth.db`.

## מה אומת בפועל
1. **גיבוי קדם-מיגרציה עם `VACUUM INTO`:**
   - יצר קובץ עותק מלא ועצמאי (`pre_migration_backup.db`).
   - עבר `PRAGMA integrity_check` בתוצאה `ok`.
   - שמר את ספירת השורות המדויקת בטבלת `messages` (1/1 מהזריעה המבודדת).
2. **בידוד שירות הגיבוי (`server/backupService.ts`):**
   - אומת שימוש ב-`VACUUM INTO`, סינון שמות קבצים (Regex + בדיקת `path.sep` למניעת Path Traversal), `PRAGMA integrity_check`, ויצירת גיבוי `pre_restore` מחייב לפני כל שחזור.
3. **שחזור עותק קדם-מיגרציה:**
   - הועתק קובץ הגיבוי ל-`restored_copy.db` ונפתח ב-`readonly`.
   - `PRAGMA integrity_check` החזיר `ok`.
   - אומת שהעותק נקי ותואם לאחור (`persistenceMigrated=false`, `biMigrated=false`, ספירת `messages` תקינה).
4. **Rollback בטרנזקציה כושלת:**
   - טרנזקציה שיצרה טבלה זמנית וזרקה שגיאה (`simulated_migration_failure`) חזרה אחורה במלואה — הטבלה לא נותרה ומספר השורות ב-`messages` לא השתנה.

## מגבלות שלא נבדקו
- לא בוצע תרגול שחזור מלא על עותק מועמס בנפח ייצור רב-גיגה.
- לא אומת גיבוי מחוץ למכונה (off-site / cloud backup) — מומלץ להגדיר בנפרד.
