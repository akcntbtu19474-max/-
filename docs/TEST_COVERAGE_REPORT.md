# דוח כיסוי בדיקות (Test Coverage Report)

**תאריך הרצה מאומת:** 2026-12-28  
**תוצאה כוללת:** **1,887 / 1,887 PASS (0 כשלים)** בכל 12 חבילות הבדיקה.  
**סביבת הרצה:** מסדי נתונים זמניים ומבודדים (`os.tmpdir()`) + Mock WhatsApp transport בלבד. לא בוצעה כתיבה ל-`data/trainer_bot.db` ולא נשלחו הודעות אמיתיות.

## פירוט לפי חבילת בדיקה
| חבילה | עברו | נכשלו | השהיה ממוצעת (שנמדדה) |
|---|---:|---:|---|
| `test-ultimate-master-suite.mts` (**חדש**) | **112** | **0** | API: 4.53–6.97ms; Motivation: 0.018ms; Decision: 1.174ms |
| `test-master-bi-350.mts` | **418** | **0** | avgPipeline: 0.047ms; journeyHttp: 4.46ms |
| `test-master-persistence-300.mts` | **304** | **0** | recovery1: 1.791ms; idempotent2: 0.329ms; bulk: 2.889ms |
| `test-master-autonomy-250.mts` | **266** | **0** | avgLatency: 2.72ms |
| `test-master-service-200.mts` | **228** | **0** | avgLatency: 1.87ms |
| `test-master-conversation-160.mts` | **191** | **0** | avgLatency: 4.74ms |
| `test-master-sales-160.mts` | **176** | **0** | avgLatency: 1.56ms |
| `test-master-intelligence.mts` | **105** | **0** | avgLatency: 8.6ms |
| `test-handover-scenarios.mts` | **40** | **0** | — |
| `test-autonomous-intelligence.mts` | **23** | **0** | — |
| `test-zero-bugs-regressions.mts` | **14** | **0** | — |
| `test-mega-upgrade.mts` | **10** | **0** | — |
| **סה"כ** | **1,887** | **0** | — |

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
- `npm run build:server` (`esbuild`): **PASS (`dist-server/server.mjs 1.9mb`, 251ms)**

## מה *לא* נכלל בכיסוי הבדיקות (בכנות)
- בדיקות חיות מול WhatsApp, Gemini, Arbox, Grow או Morning.
- בדיקות UI אוטומטיות בדפדפן אמיתי (Playwright / Cypress).
- בדיקות עומס/לחץ מרובות-משתמשים ברשת ייצור.
- מיגרציות חיות על `data/trainer_bot.db`.
