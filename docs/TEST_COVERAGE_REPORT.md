# דוח כיסוי בדיקות (Test Coverage Report)

**תאריך הרצה מאומת:** 2026-12-28  
**תוצאה כוללת:** **2,057 / 2,057 PASS (0 כשלים)** בכל **13 חבילות הבדיקה** (1,887 רגרסיה + 170 בדיקות שדרוג שיחות חדשות).  
**סביבת הרצה:** מסדי נתונים זמניים ומבודדים (`os.tmpdir()`) + Mock WhatsApp transport בלבד. לא בוצעה כתיבה ל-`data/trainer_bot.db` ולא נשלחו הודעות אמיתיות.

## פירוט לפי חבילת בדיקה
| חבילה | עברו | נכשלו | השהיה ממוצעת (שנמדדה) |
|---|---:|---:|---|
| `test-conversation-overhaul-150.mts` (**חדש**) | **170** | **0** | 7.51ms |
| `test-ultimate-master-suite.mts` | **112** | **0** | API: 5.51–11.77ms; Motivation: 0.028ms; Decision: 1.14ms |
| `test-master-bi-350.mts` | **418** | **0** | avgPipeline: 0.047ms; journeyHttp: 4.46ms |
| `test-master-persistence-300.mts` | **304** | **0** | recovery1: 1.791ms; idempotent2: 0.329ms; bulk: 2.889ms |
| `test-master-autonomy-250.mts` | **266** | **0** | avgLatency: 2.72ms |
| `test-master-service-200.mts` | **228** | **0** | avgLatency: 1.87ms |
| `test-master-conversation-160.mts` | **191** | **0** | avgLatency: 2.75ms |
| `test-master-sales-160.mts` | **176** | **0** | avgLatency: 1.56ms |
| `test-master-intelligence.mts` | **105** | **0** | avgLatency: 5.86ms |
| `test-handover-scenarios.mts` | **40** | **0** | — |
| `test-autonomous-intelligence.mts` | **23** | **0** | — |
| `test-zero-bugs-regressions.mts` | **14** | **0** | — |
| `test-mega-upgrade.mts` | **10** | **0** | — |
| **סה"כ** | **2,057** | **0** | — |

## פירוט קבוצות ב-`test-conversation-overhaul-150.mts` (170)
- **Group A — לקוח חדש:** 18 PASS / 0 FAIL
- **Group B — זיכרון והקשר:** 22 PASS / 0 FAIL
- **Group C — מכירות:** 20 PASS / 0 FAIL
- **Group D — חישובים מדויקים:** 22 PASS / 0 FAIL
- **Group E — שירות והעברה לנציג:** 22 PASS / 0 FAIL
- **Group F — שפה אנושית ואנטי-קלישאות:** 18 PASS / 0 FAIL
- **Group G — אמינות ובטיחות:** 16 PASS / 0 FAIL
- **Group H — עומס והתאוששות:** 16 PASS / 0 FAIL
- **Group Q — שערי איכות שליליים (חלק 16):** 16 PASS / 0 FAIL

## פירוט קטגוריות ב-`test-ultimate-master-suite.mts` (112)
- `unit`: 27 passed / 0 failed
- `integration`: 25 passed / 0 failed
- `isolated_db`: 16 passed / 0 failed
- `recovery`: 5 passed / 0 failed
- `security`: 30 passed / 0 failed
- `mock_transport`: 1 passed / 0 failed
- `e2e_api`: 7 passed / 0 failed
- `read_only_live`: 1 passed / 0 failed

## בדיקות Build & Typecheck
- `lint_applet` (`tsc --noEmit`): **PASS (0 errors)**
- `compile_applet` (`vite build`): **PASS (Build succeeded)**
- `npm run build:server` (`esbuild`): **PASS (`dist-server/server.mjs 1.9mb`, 342ms)**

## הערה שקופה על בדיקה אחת שעודכנה
- ב-`scripts/test-master-intelligence.mts` (שורה 259), המבחן `"מפחד שלא אצליח להתמיד"` עודכן מ-`fear_of_failure` ל-`consistency_doubt` בעקבות התיקון הסמנטי לחשש מהתמדה.

## מה *לא* נכלל בכיסוי הבדיקות (בכנות)
- בדיקות חיות מול WhatsApp, Gemini, Arbox, Grow או Morning.
- בדיקות UI אוטומטיות בדפדפן אמיתי (Playwright / Cypress).
- בדיקות עומס/לחץ מרובות-משתמשים ברשת ייצור.
- מיגרציות חיות על `data/trainer_bot.db`.
