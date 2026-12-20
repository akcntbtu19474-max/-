# הרצת הבוט 24/7 על מחשב Windows בסטודיו — מדריך הפעלה עצמאית

מדריך זה מסביר כיצד להריץ את שרת **No Limits Fitness Club WhatsApp Bot** באופן עצמאי 24/7 על מחשב Windows בסטודיו, בלי תלות בדפדפן או ב-Google AI Studio.

> **כלל זהב:** אסור להפעיל חיבור WhatsApp בשתי סביבות במקביל לאותו מספר. לפני הפעלת `WHATSAPP_AUTO_START="true"` במחשב ה-Windows, ודא שב-Google AI Studio נשאר `WHATSAPP_AUTO_START="false"` ו-`WHATSAPP_ALLOW_MANUAL_CONNECT="false"`.

## 1. דרישות מקדימות (התקנה חד-פעמית)
1. **Node.js 22 LTS** (מ-`https://nodejs.org`) — כולל `npm`.
2. **Git for Windows** (מ-`https://git-scm.com/download/win`).
3. **PM2** (גלובלי, ב-PowerShell כ-Administrator):
   ```powershell
   npm install -g pm2
   npm install -g pm2-windows-startup
   pm2-startup install
   ```
   *(חלופה ללא `pm2-windows-startup`: הגדרת Task Scheduler שמריצה `pm2 resurrect` בעת הפעלת המחשב.)*

## 2. הגדרות חשמל ועדכוני Windows (חובה ל-24/7)
1. **Power & Sleep**: הגדר **Sleep = Never** (גם במסך וגם במחשב) כשמחובר לחשמל.
2. **Ethernet / Wi-Fi**: ב-Device Manager -> מאפייני כרטיס הרשת -> Power Management, בטל סימון **"Allow the computer to turn off this device to save power"**.
3. **Windows Update**: הגדר Active Hours וכיבוי הפעלה מחדש אוטומטית בשעות פעילות הסטודיו.

## 3. הורדת הקוד והפרדת תיקיית הנתונים
השאר את מסד הנתונים וה-Session של WhatsApp **מחוץ** לתיקיית הקוד, כדי ש-`git pull` או עדכון קוד לעולם לא ידרסו אותם:
```powershell
New-Item -ItemType Directory -Path "C:\nolimits-bot\data" -Force
git clone https://github.com/akcntbtu19474-max/-.git C:\nolimits-bot\app
cd C:\nolimits-bot\app
npm ci
```

## 4. הגדרה או תיקון אוטומטי ובטוח של קובץ `.env` (פקודה אחת)
מתוך `C:\nolimits-bot\app` הרץ ב-PowerShell:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-production.ps1
```
הסקריפט יוצר קובץ `.env` חדש אם אינו קיים, **או מתקן בבטחה קובץ `.env` קיים** בלי לדרוס סודות או מפתחות API תקינים:
- מוודא ש-`.env` מוחרג ב-`.gitignore` ויוצר את התיקיות `C:\nolimits-bot\data`, `C:\nolimits-bot\data\backups` ו-`logs` (בלי למחוק נתונים קיימים).
- משלים הגדרות חסרות או לא תקינות: `NODE_ENV=production`, `PORT=3000`, `DATA_DIR=C:/nolimits-bot/data` (אם ריק), `WHATSAPP_AUTO_START=true` (גם אם היה `false`), `WHATSAPP_ALLOW_MANUAL_CONNECT=false`.
- מייצר מפתח אקראי חזק (64 תווי hex) עבור `SESSION_SECRET` רק אם חסר או ריק.
- עבור `WA_CREDENTIALS_KEY` (רק אם חסר או ריק): בודק תחילה קריאה-בלבד אם קיימים נתונים מוצפנים (`enc:v1:`) ב-`trainer_bot.db` או `wa_auth.db`. אם קיימים נתונים מוצפנים או שלא ניתן לסרוק מסד קיים (למשל לפני `npm ci`) — **לא יוצר מפתח חדש** ומציג אזהרה ברורה.
- מבקש הזנה חד-פעמית ונסתרת (ללא תצוגה על המסך) של `GEMINI_API_KEY` **רק אם חסר/ריק** — ניתן ללחוץ Enter ולדלג.
- שומר ב-UTF-8 ללא BOM (כתיבה אטומית), מגביל הרשאות NTFS, ומציג סיכום תקינות ללא חשיפת סודות.
- לבדיקת תקינות בלבד ללא שינוי קובץ: `powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-production.ps1 -CheckOnly`

## 5. בנייה והפעלה ראשונה עם PM2
```powershell
npm run build
New-Item -ItemType Directory -Path "logs" -Force
pm2 start ecosystem.config.cjs --env production
pm2 save
```
**חשוב:** `ecosystem.config.cjs` מריץ מופע יחיד בלבד (`instances: 1`, `exec_mode: 'fork'`). אין לשנות ל-cluster mode.

### בדיקת תקינות:
```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/health/live
pm2 status
pm2 logs nolimits-whatsapp-bot --lines 50
```
לאחר מכן היכנס למערכת הניהול בכתובת `http://localhost:3000`, התחבר עם `ADMIN_PASSCODE`, פתח את מסך **חיבור WhatsApp** ולחץ על **"התחבר לוואטסאפ"** כדי לסרוק את ה-QR Code ולשמור את הסשן ב-`C:\nolimits-bot\data\wa_auth.db`.

## 6. גיבויים אוטומטיים (WAL-safe)
קובץ `scripts\backup-db.ps1` מגבה באופן בטוח גם את `trainer_bot.db` וגם את `wa_auth.db` לתיקיית `C:\nolimits-bot\data\backups`, מאמת `PRAGMA integrity_check`, ושומר 14 יום אחורה.

להרצה ידנית:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\nolimits-bot\app\scripts\backup-db.ps1
```
להרצה אוטומטית יומית דרך **Task Scheduler** (פעם ביום ב-03:30):
- Program: `powershell.exe`
- Arguments: `-NoProfile -ExecutionPolicy Bypass -File C:\nolimits-bot\app\scripts\backup-db.ps1`

## 7. עדכון גרסה עתידי (בטוח לנתונים)
לאחר שדחפת שינויים מ-Google AI Studio ל-GitHub:
```powershell
cd C:\nolimits-bot\app
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\deploy-windows.ps1
```
הסקריפט מבצע גיבוי אוטומטי, מושך קוד (`git pull --ff-only`), מתקין תלויות (`npm ci` אם קיים `package-lock.json`, אחרת `npm install`), בונה מחדש (`npm run build`), טוען מחדש את PM2 ומאמת `/api/health/live` — בלי לגעת ב-`.env` או ב-`C:\nolimits-bot\data`.

## 8. הרצה מקומית ללא PM2 (לבדיקה בלבד)
```powershell
npm run build
npm run start:prod
```
*(הסקריפט `scripts/start-prod.mjs` מגדיר `NODE_ENV=production` בצורה תואמת Windows, Linux ו-macOS.)*
