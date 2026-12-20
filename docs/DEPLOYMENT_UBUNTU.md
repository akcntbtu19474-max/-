# מדריך פריסה לשרת Ubuntu Always-On — No Limits Fitness Club Bot

מדריך זה מיועד להרצת הבוט **24/7 ברקע** על שרת Linux Ubuntu (כל ספק VPS: Hetzner, DigitalOcean, Linode, Google Compute Engine וכו׳), תוך המשך פיתוח ועריכת הקוד דרך **Google AI Studio Build** וסנכרון דרך מאגר **GitHub פרטי**.

> **חשוב:** אין להריץ שני חיבורי WhatsApp במקביל. לפני שמפעילים `WHATSAPP_AUTO_START=true` בשרת החדש, ודא שב-Google AI Studio המשתנים `WHATSAPP_AUTO_START` ו-`WHATSAPP_ALLOW_MANUAL_CONNECT` מוגדרים כ-`false` (או לא מוגדרים — ברירת המחדל היא `false`).

---

## 1. דרישות מוקדמות בשרת Ubuntu (22.04 / 24.04 LTS)
- **זיכרון ומעבד:** לפחות 1–2GB RAM, מעבד 1–2 vCPU, דיסק קבוע SSD (20GB ומעלה).
- **תוכנות:** Node.js **22.x**, Git, PM2, ו-Reverse Proxy עם HTTPS (מומלץ **Caddy** או Nginx).

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl build-essential python3 sqlite3

# התקנת Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# התקנת PM2
sudo npm install -g pm2
```

---

## 2. הכנת תיקיית נתונים קבועה מחוץ לתיקיית הקוד
תיקיית `DATA_DIR` נפרדת ממאגר ה-Git כך שעדכוני קוד לעולם לא ייגעו במסד הנתונים או בקובצי האימות.

```bash
sudo mkdir -p /var/lib/nolimits-bot/data/backups
sudo chown -R "$USER":"$USER" /var/lib/nolimits-bot
chmod 700 /var/lib/nolimits-bot/data /var/lib/nolimits-bot/data/backups
```

---

## 3. הורדת הקוד והגדרת `.env`
```bash
sudo mkdir -p /opt/nolimits-bot
sudo chown -R "$USER":"$USER" /opt/nolimits-bot
git clone <URL_של_המאגר_הפרטי_ב-GitHub> /opt/nolimits-bot
cd /opt/nolimits-bot

cp .env.example .env
chmod 600 .env
nano .env
```

ערכים קריטיים ב-`.env` **בשרת הייצור בלבד**:
```env
NODE_ENV="production"
PORT="3000"
DATA_DIR="/var/lib/nolimits-bot/data"

# מותר להפעיל "true" רק בשרת הייצור היחיד!
WHATSAPP_AUTO_START="true"
WHATSAPP_ALLOW_MANUAL_CONNECT="true"

# צור מפתחות אקראיים בעזרת: openssl rand -hex 32
SESSION_SECRET="<REPLACE_WITH_OPENSSL_RAND_HEX_32>"
WA_CREDENTIALS_KEY="<OPTIONAL_OPENSSL_RAND_HEX_32>"
ADMIN_PASSCODE="<STRONG_ADMIN_PASSCODE>"
GEMINI_API_KEY="<YOUR_GEMINI_API_KEY>"
APP_URL="https://bot.yourdomain.com"

# אופציונלי — התראות חיצוניות גם אם WhatsApp עצמו מנותק
ALERT_WEBHOOK_ENABLED="false"
ALERT_WEBHOOK_URL=""
ALERT_WEBHOOK_SECRET=""
```

> **טיפ:** לעולם אל תעלה את `.env` ל-GitHub (`.gitignore` כבר חוסם אותו).

---

## 4. העברת נתונים קיימים (אופציונלי — ללא מחיקה)
אם קיים גיבוי של `trainer_bot.db` מהמערכת הקיימת, העתק אותו לפני ההפעלה הראשונה:
```bash
cp /path/to/backup/trainer_bot.db /var/lib/nolimits-bot/data/trainer_bot.db
chmod 600 /var/lib/nolimits-bot/data/trainer_bot.db
```
*(אל תעתיק `wa_auth.db` ישן שנותק ב-`401 Logged Out`; עדיף לסרוק QR פעם אחת נקייה מול שרת הייצור.)*

---

## 5. התקנה, בנייה והפעלה עם PM2
```bash
cd /opt/nolimits-bot
mkdir -p logs
chmod +x scripts/backup-db.sh scripts/deploy.sh

npm ci
npm run build
pm2 start ecosystem.config.cjs --env production

# הפעלה אוטומטית לאחר אתחול שרת (הרץ את הפקודה ש-pm2 מדפיס!)
pm2 startup
pm2 save
```

בדיקת תקינות מיידית:
```bash
pm2 status
pm2 logs nolimits-whatsapp-bot --lines 30
curl -s http://127.0.0.1:3000/api/health/live
```

- **`/api/health/live`**: מחזיר `HTTP 200` כל עוד השרת פעיל, כולל הפרדה ברורה בין `server.active` לבין `whatsapp.connected`.
- **`/api/health/whatsapp`**: מחזיר `HTTP 200` רק כש-WhatsApp מחובר (`socketOpen: true`), ו-`HTTP 503` בכל מצב אחר.

---

## 6. גיבוי אוטומטי יומי (כולל טיפול בטוח ב-WAL)
הוסף משימת `cron` יומית (`crontab -e`) המריצה גיבוי מאומת (`VACUUM INTO` + `PRAGMA integrity_check`) הן ל-`trainer_bot.db` והן ל-`wa_auth.db` (אם קיים):
```cron
0 3 * * * /opt/nolimits-bot/scripts/backup-db.sh >> /opt/nolimits-bot/logs/backup.log 2>&1
```
מומלץ להוסיף סנכרון תקופתי של `/var/lib/nolimits-bot/data/backups` לאחסון חיצוני (S3 / Google Drive / Backblaze).

---

## 7. HTTPS עם Caddy (מומלץ ופשוט)
```caddyfile
bot.yourdomain.com {
    reverse_proxy 127.0.0.1:3000
}
```
ולאחר מכן:
```bash
sudo systemctl reload caddy
```

---

## 8. ניטור חיצוני (מחוץ ל-WhatsApp!)
הגדר שני צ׳קים נפרדים בשירות ניטור חיצוני (כגון UptimeRobot / Better Stack):
1. **זמינות שרת:** `GET https://bot.yourdomain.com/api/health/live` (מצפה ל-HTTP `200`).
2. **חיבור WhatsApp:** `GET https://bot.yourdomain.com/api/health/whatsapp` (מצפה ל-HTTP `200`; מחזיר `503` מיד כשהחיבור נופל).

בנוסף, ניתן להגדיר `ALERT_WEBHOOK_ENABLED="true"` + `ALERT_WEBHOOK_URL` (HTTPS בלבד) כדי לקבל התראת Webhook חיצונית ישירות בעת ניתוק, `queue_stuck`, `server_restarted` או `uncaughtException` — גם כש-WhatsApp עצמו לא מחובר.

---

## 9. תהליך עדכון קוד שוטף מ-Google AI Studio
1. ערוך את הקוד כרגיל בתוך **Google AI Studio Build**.
2. סנכרן את השינויים למאגר ה-GitHub הפרטי.
3. בשרת Ubuntu הרץ פקודה אחת:
   ```bash
   /opt/nolimits-bot/scripts/deploy.sh
   ```
   הסקריפט מבצע גיבוי אוטומטי לפני העדכון, מושך קוד (`git pull --ff-only`), מריץ `npm ci && npm run build`, וטוען את PM2 בצורה מסודרת **בלי למחוק נתונים ובלי לפתוח שני חיבורים**.

---

## 10. שחזור חירום מגיבוי
```bash
pm2 stop nolimits-whatsapp-bot
cp /var/lib/nolimits-bot/data/trainer_bot.db /var/lib/nolimits-bot/data/trainer_bot.broken.db
cp /var/lib/nolimits-bot/data/backups/nolimits_auto_YYYYMMDDTHHMMSSZ.db /var/lib/nolimits-bot/data/trainer_bot.db
rm -f /var/lib/nolimits-bot/data/trainer_bot.db-wal /var/lib/nolimits-bot/data/trainer_bot.db-shm
chmod 600 /var/lib/nolimits-bot/data/trainer_bot.db
pm2 start nolimits-whatsapp-bot
```
(או מתוך ממשק הניהול → ניטור ותחזוקה → שחזור מגיבוי, שיוצר גם גיבוי `pre_restore` אוטומטי.)
