import {
  addDaysToYmd,
  arboxService,
  formatIsraelDateYmd,
  isArboxSessionCancelled,
  isArboxSessionDeletedOrInactive,
} from './arboxService.ts';
import {
  detectBackgroundClassMention,
  detectBotErrorComplaint,
  detectHealthPainContext,
  type ResolvedTurnContext,
} from './conversationState.ts';
import {
  createArboxBookingRequest,
  findActiveArboxBooking,
  getLatestAwaitingArboxBooking,
  updateArboxBookingStatus,
} from './db.ts';
import type { ArboxSessionRecord } from '../shared/types.ts';

const ISRAEL_TZ = 'Asia/Jerusalem';

const HEBREW_DAY_NAMES = [
  'יום ראשון',
  'יום שני',
  'יום שלישי',
  'יום רביעי',
  'יום חמישי',
  'יום שישי',
  'יום שבת',
] as const;

const DAY_KEYWORD_MAP: Array<{ weekday: number; re: RegExp }> = [
  { weekday: 0, re: /(?<![א-ת])[בלמ]?(?:יום\s+)?ראשון(?![א-ת])/ },
  { weekday: 1, re: /(?<![א-ת])[בלמ]?(?:יום\s+)?שני(?![א-ת])/ },
  { weekday: 2, re: /(?<![א-ת])[בלמ]?(?:יום\s+)?שלישי(?![א-ת])/ },
  { weekday: 3, re: /(?<![א-ת])[בלמ]?(?:יום\s+)?רביעי(?![א-ת])/ },
  { weekday: 4, re: /(?<![א-ת])[בלמ]?(?:יום\s+)?חמישי(?![א-ת])/ },
  { weekday: 5, re: /(?<![א-ת])[בלמ]?(?:יום\s+)?שישי(?![א-ת])/ },
  { weekday: 6, re: /(?<![א-ת])[בלמ]?(?:יום\s+)?שבת(?![א-ת])/ },
];

const HEBREW_HOUR_WORDS: Record<string, number> = {
  אחת: 1,
  שתיים: 2,
  שתים: 2,
  שלוש: 3,
  ארבע: 4,
  חמש: 5,
  שש: 6,
  שבע: 7,
  שמונה: 8,
  תשע: 9,
  עשר: 10,
  'אחת עשרה': 11,
  'שתים עשרה': 12,
  'שתיים עשרה': 12,
};

export type ArboxQueryIntent =
  | 'occupancy'
  | 'schedule_list'
  | 'least_busy'
  | 'booking_intent'
  | 'booking_confirm'
  | 'booking_cancel'
  | 'none';

export interface ParsedDateRange {
  fromDate: string;
  toDate: string;
  label: string;
  isSpecificDay: boolean;
}

export interface ParsedArboxQuery {
  intent: ArboxQueryIntent;
  dateRange: ParsedDateRange | null;
  timeHm: string | null;
  timeOfDay: 'morning' | 'afternoon' | 'evening' | null;
  classKeyword: string | null;
}

function getIsraelWeekdayIndex(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1, 12, 0, 0));
  const weekdayShort = new Intl.DateTimeFormat('en-US', {
    timeZone: ISRAEL_TZ,
    weekday: 'short',
  }).format(dt);
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return map[weekdayShort] ?? 0;
}

export function formatHebrewDayAndDate(ymd: string): string {
  const weekdayIdx = getIsraelWeekdayIndex(ymd);
  const dayName = HEBREW_DAY_NAMES[weekdayIdx] ?? '';
  const [, mm, dd] = ymd.split('-');
  return `${dayName} (${dd}/${mm})`;
}

export function formatIsraelTimeHm(iso: string): string {
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: ISRAEL_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

export function parseHebrewDateRange(
  text: string,
  nowDate: Date = new Date()
): ParsedDateRange | null {
  const clean = text.replace(/["'״׳]/g, '"').trim();
  const todayYmd = formatIsraelDateYmd(nowDate);
  const todayWeekday = getIsraelWeekdayIndex(todayYmd);

  // Full explicit date YYYY-MM-DD
  const isoMatch = clean.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const ymd = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    return { fromDate: ymd, toDate: ymd, label: formatHebrewDayAndDate(ymd), isSpecificDay: true };
  }

  // DD/MM/YYYY or DD.MM.YYYY or DD/MM or DD.MM
  const dmyMatch = clean.match(/(?<!\d)(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?!\d)/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      const currentYear = Number(todayYmd.slice(0, 4));
      let year = dmyMatch[3]
        ? dmyMatch[3].length === 2
          ? 2000 + Number(dmyMatch[3])
          : Number(dmyMatch[3])
        : currentYear;
      let ymd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (!dmyMatch[3] && ymd < todayYmd) {
        year += 1;
        ymd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
      return { fromDate: ymd, toDate: ymd, label: formatHebrewDayAndDate(ymd), isSpecificDay: true };
    }
  }

  if (/(?<![א-ת])[בל]?מחרתיים(?![א-ת])/.test(clean)) {
    const ymd = addDaysToYmd(todayYmd, 2);
    return { fromDate: ymd, toDate: ymd, label: `מחרתיים (${formatHebrewDayAndDate(ymd)})`, isSpecificDay: true };
  }
  if (/(?<![א-ת])[בל]?מחר(?![א-ת])/.test(clean)) {
    const ymd = addDaysToYmd(todayYmd, 1);
    return { fromDate: ymd, toDate: ymd, label: `מחר (${formatHebrewDayAndDate(ymd)})`, isSpecificDay: true };
  }
  if (/(?<![א-ת])[בל]?היום(?![א-ת])/.test(clean)) {
    return { fromDate: todayYmd, toDate: todayYmd, label: `היום (${formatHebrewDayAndDate(todayYmd)})`, isSpecificDay: true };
  }

  if (/(?<![א-ת])[בלמ]?(?:סוף\s*השבוע|סופ"?ש)/.test(clean)) {
    const daysToFri = (5 - todayWeekday + 7) % 7;
    const fri = addDaysToYmd(todayYmd, daysToFri);
    const sat = addDaysToYmd(fri, 1);
    return { fromDate: fri, toDate: sat, label: 'סוף השבוע', isSpecificDay: false };
  }

  if (/(?<![א-ת])[בלמ]?שבוע\s+הבא(?![א-ת])/.test(clean)) {
    const daysToNextSun = todayWeekday === 0 ? 7 : 7 - todayWeekday;
    const nextSun = addDaysToYmd(todayYmd, daysToNextSun);
    const nextSat = addDaysToYmd(nextSun, 6);
    return { fromDate: nextSun, toDate: nextSat, label: 'שבוע הבא', isSpecificDay: false };
  }

  for (const item of DAY_KEYWORD_MAP) {
    if (item.re.test(clean)) {
      let diff = (item.weekday - todayWeekday + 7) % 7;
      if (/הקרוב/.test(clean) && diff === 0) {
        diff = 0;
      }
      const target = addDaysToYmd(todayYmd, diff);
      return {
        fromDate: target,
        toDate: target,
        label: HEBREW_DAY_NAMES[item.weekday]!,
        isSpecificDay: true,
      };
    }
  }

  if (/(?<![א-ת])השבוע(?![א-ת])/.test(clean)) {
    const endOfWeek = addDaysToYmd(todayYmd, Math.max(0, 6 - todayWeekday));
    return { fromDate: todayYmd, toDate: endOfWeek, label: 'השבוע', isSpecificDay: false };
  }

  return null;
}

export function parseHebrewTime(text: string): {
  timeHm: string | null;
  timeOfDay: 'morning' | 'afternoon' | 'evening' | null;
} {
  const clean = text.trim();
  const isEveningHint = /ערב|לילה/.test(clean);
  const isAfternoonHint = /צהריים|אחר\s+הצהריים|אחה"?צ/.test(clean);
  const isMorningHint = /בוקר/.test(clean);
  const timeOfDay = isEveningHint
    ? 'evening'
    : isAfternoonHint
      ? 'afternoon'
      : isMorningHint
        ? 'morning'
        : null;

  // Numeric HH:mm or H:mm
  const hmMatch = clean.match(/(?<!\d)(\d{1,2}):(\d{2})(?!\d)/);
  if (hmMatch) {
    let hour = Number(hmMatch[1]);
    const min = Number(hmMatch[2]);
    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
      if ((isEveningHint || isAfternoonHint) && hour >= 1 && hour <= 11) {
        hour += 12;
      }
      return {
        timeHm: `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
        timeOfDay,
      };
    }
  }

  // Hebrew word hours: "שמונה וחצי", "בשבע בערב", "שש ורבע"
  const sortedWords = Object.keys(HEBREW_HOUR_WORDS).sort((a, b) => b.length - a.length);
  for (const word of sortedWords) {
    const re = new RegExp(`(?<![א-ת])[במ]?(?:שעת\\s+|שעה\\s+)?${word}(?:\\s+(וחצי|ורבע))?(?![א-ת])`);
    const match = clean.match(re);
    if (match) {
      let hour = HEBREW_HOUR_WORDS[word]!;
      const minute = match[1] === 'וחצי' ? 30 : match[1] === 'ורבע' ? 15 : 0;
      if ((isEveningHint || isAfternoonHint) && hour >= 1 && hour <= 11) {
        hour += 12;
      } else if (!isMorningHint && hour >= 1 && hour <= 5) {
        hour += 12;
      }
      return {
        timeHm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
        timeOfDay,
      };
    }
  }

  // Bare integer hour with clear time preposition: "של 18", "ב-18", "בשעה 18", "ל-19", "ב 8 בבוקר"
  const bareHourMatch = clean.match(
    /(?:^|[\s,?!])(?:בשעה|שעה|לשעה|בשעת|של|ב-?|ל-?)\s*(\d{1,2})(?![/.\d:%])(?!\s*(?:₪|ש"ח|שח|שקל|שקלים|מקומות|מקום|אנשים|מתאמנים|רשומים|נרשמים|דקות|ימים|שעות))/
  );
  if (bareHourMatch) {
    let hour = Number(bareHourMatch[1]);
    if (hour >= 0 && hour <= 23) {
      if ((isEveningHint || isAfternoonHint) && hour >= 1 && hour <= 11) {
        hour += 12;
      }
      return {
        timeHm: `${String(hour).padStart(2, '0')}:00`,
        timeOfDay,
      };
    }
  }

  return { timeHm: null, timeOfDay };
}

/**
 * Normalizes Hebrew/English class names and user queries by stripping bidi marks,
 * niqqud, quotes/geresh, punctuation, extra whitespace, and common spelling variants.
 */
export function normalizeClassText(raw: string): string {
  return raw
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\u0591-\u05c7]/g, '')
    .replace(/["'״׳`´]/g, '')
    .replace(/[–—\-_/|,.;:!?()[\]{}]+/g, ' ')
    .replace(/פונקציונאלי|פונקציונל(?![א-ת])/g, 'פונקציונלי')
    .replace(/טאבטה|טבטה/g, 'טאבאטה')
    .replace(/קיק\s+בוקס/g, 'קיקבוקס')
    .replace(/קרוס\s+פיט/g, 'קרוספיט')
    .replace(/פילטיס/g, 'פילאטיס')
    .replace(/אופן\s*גים/g, 'open gym')
    .replace(/איגרוף|אגרוף/g, 'איגרוף')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export const CLASS_SYNONYM_GROUPS: ReadonlyArray<{
  canonicalLabel: string;
  aliases: readonly string[];
}> = [
  {
    canonicalLabel: 'פונקציונלי',
    aliases: ['פונקציונלי', 'functional training', 'functional', 'func', 'פונק'],
  },
  {
    canonicalLabel: 'כוח',
    aliases: ['כוח תחנות', 'כוח', 'כח', 'strength', 'power', 'weights'],
  },
  {
    canonicalLabel: 'פילאטיס',
    aliases: ['פילאטיס', 'pilates'],
  },
  {
    canonicalLabel: 'קיקבוקס',
    aliases: ['קיקבוקס', 'איגרוף', 'kickboxing', 'kickbox', 'boxing'],
  },
  {
    canonicalLabel: 'טאבאטה',
    aliases: ['טאבאטה', 'tabata'],
  },
  {
    canonicalLabel: 'OPEN GYM',
    aliases: ['open gym', 'opengym'],
  },
  {
    canonicalLabel: 'עיצוב ישבן ובטן',
    aliases: ['עיצוב ישבן ובטן', 'עיצוב', 'ישבן', 'בטן', 'קור', 'core', 'sculpt', 'glutes', 'abs'],
  },
  {
    canonicalLabel: 'HIIT',
    aliases: ['hiit', 'אינטרוולים', 'intervals'],
  },
  {
    canonicalLabel: 'יוגה',
    aliases: ['יוגה', 'yoga'],
  },
  {
    canonicalLabel: 'קרוספיט',
    aliases: ['קרוספיט', 'crossfit'],
  },
  {
    canonicalLabel: 'מוביליטי',
    aliases: ['מוביליטי', 'גמישות', 'mobility', 'stretching'],
  },
  {
    canonicalLabel: 'ספינינג',
    aliases: ['ספינינג', 'spinning', 'cycling'],
  },
  {
    canonicalLabel: 'ריצה',
    aliases: ['ריצה', 'running'],
  },
];

function findSynonymGroup(keyword: string) {
  const norm = normalizeClassText(keyword);
  if (!norm) return null;
  return (
    CLASS_SYNONYM_GROUPS.find(
      (g) =>
        normalizeClassText(g.canonicalLabel) === norm ||
        g.aliases.some((alias) => normalizeClassText(alias) === norm)
    ) ?? null
  );
}

export function sessionMatchesClassKeyword(
  session: ArboxSessionRecord,
  classKeyword: string
): boolean {
  const normName = normalizeClassText(session.name);
  const normType = normalizeClassText(session.classType ?? '');
  const haystack = `${normName} ${normType}`.trim();
  const group = findSynonymGroup(classKeyword);

  if (group) {
    return group.aliases.some((alias) => {
      const a = normalizeClassText(alias);
      if (!a) return false;
      // Avoid matching "func" inside unrelated words; for short Latin aliases require word boundary
      if (/^[a-z]{1,4}$/.test(a)) {
        return new RegExp(`(?:^|\\s)${a}(?:\\s|$)`).test(haystack);
      }
      return haystack.includes(a);
    });
  }

  const normKw = normalizeClassText(classKeyword);
  return normKw ? haystack.includes(normKw) : true;
}

export function extractClassKeyword(text: string): string | null {
  const norm = normalizeClassText(text);
  if (!norm) return null;
  for (const group of CLASS_SYNONYM_GROUPS) {
    for (const alias of group.aliases) {
      const a = normalizeClassText(alias);
      if (!a) continue;
      if (/^[a-z]{1,4}$/.test(a)) {
        if (new RegExp(`(?:^|\\s)${a}(?:\\s|$)`).test(norm)) {
          return group.canonicalLabel;
        }
      } else if (a === 'כוח' || a === 'כח' || a === 'בטן' || a === 'קור' || a === 'פונק') {
        // Guard short Hebrew tokens against accidental matches inside unrelated words (allows prefixes like ה/ל/ב/מ)
        if (new RegExp(`(?:^|\\s)[הלבמשוכ]?${a}(?:\\s|$)`).test(norm)) {
          return group.canonicalLabel;
        }
      } else if (norm.includes(a)) {
        return group.canonicalLabel;
      }
    }
  }
  return null;
}

export function parseArboxQuery(text: string, nowDate: Date = new Date()): ParsedArboxQuery {
  const clean = text.trim();
  const dateRange = parseHebrewDateRange(clean, nowDate);
  const { timeHm, timeOfDay } = parseHebrewTime(clean);
  const classKeyword = extractClassKeyword(clean);

  // HARD PRIORITY GUARD: Never hijack pain/injury, complaints about previous replies,
  // or purely personal background statements (e.g. "כואב לי הגב, רשומה ל-17:30") into an Arbox report.
  if (
    detectHealthPainContext(clean).level !== 'none' ||
    detectBotErrorComplaint(clean) ||
    detectBackgroundClassMention(clean)
  ) {
    return { intent: 'none', dateRange: null, timeHm: null, timeOfDay: null, classKeyword: null };
  }

  // Least busy query
  if (/(?:הכי\s+פחות\s+עמוס|הכי\s+פנוי|הכי\s+רגוע|הכי\s+מעט\s+(?:אנשים|מתאמנים|רשומים|נרשמים))/.test(clean)) {
    return {
      intent: 'least_busy',
      dateRange: dateRange ?? parseHebrewDateRange('השבוע', nowDate),
      timeHm,
      timeOfDay,
      classKeyword,
    };
  }

  // Explicit occupancy / spots / capacity / waitlist intent (handles natural short Hebrew phrasings)
  const isOccupancy =
    /(?:כמה\s+(?:כבר\s+|עכשיו\s+|כרגע\s+)?(?:מקומות|אנשים|מתאמנים|נרשמים|רשומים|נרשמו|רשמו|מגיעים|פנוי|נשאר|נשארו)|כמה\s+יש\s+(?:ב|ל)|מי\s+רשום|מה\s+המצב\s+(?:ב|של\s+ה?אימון|באימון)|מצב\s+(?:ה?הרשמה|ה?תפוסה|ה?אימון)|יש\s+מקום|נשאר\s+מקום|נשארו\s+מקומות|האימון\s+מלא|מלא\s+כרגע|רשימת\s+המתנה|תפוסה|עמוס\s+ב|פנוי\s+ב|פנוי\s+היום|פנוי\s+מחר)/.test(
      clean
    );
  if (isOccupancy) {
    return { intent: 'occupancy', dateRange, timeHm, timeOfDay, classKeyword };
  }

  // Specific booking request with date/time ("אני רוצה להירשם לאימון ביום שישי בשעה 08:30", "אפשר להירשם לאימון ביום שלישי?")
  const isBookingWithTarget =
    /(?:להירשם|להרשם|לשריין|תרשום\s+אותי|תרשמי\s+אותי|הרשמה\s+לאימון)/.test(clean) &&
    Boolean(dateRange || timeHm);
  if (isBookingWithTarget) {
    return { intent: 'booking_intent', dateRange, timeHm, timeOfDay, classKeyword };
  }

  // Direct query for a specific timed workout (ONLY when genuinely asking about that class,
  // e.g. "פרטים על האימון של 18:00", "אימון 18:00?", "שיעור פילאטיס ב-18:00?")
  const isMetaWhyQuestion = /(?:^|\s)(?:למה|מדוע)\s+(?:שלחת|שולח|ענית|כתבת|הבאת)/.test(clean);
  const isDirectTimedClassQuery =
    !isMetaWhyQuestion &&
    Boolean(timeHm) &&
    Boolean(
      classKeyword ||
        /(?:אימון|שיעור|פילאטיס|יוגה|קרוספיט|כוח|פונקציונלי|פונקציונאלי|טאבאטה|טבטה|קיק\s*בוקס|open\s*gym|HIIT)/i.test(
          clean
        )
    ) &&
    /(?:\?|פרטים|מידע|מה\s+קורה|איזה|יש\s+אימון|פתוח|מתי|כמה|^\s*(?:אימון|שיעור|פילאטיס|יוגה|קרוספיט|כוח|פונקציונלי|פונקציונאלי|HIIT)[^א-ת\d]{0,10}\d{1,2}:\d{2}\s*$)/i.test(
      clean
    );
  if (isDirectTimedClassQuery) {
    return { intent: 'occupancy', dateRange, timeHm, timeOfDay, classKeyword };
  }

  // Schedule list query for a specific date/time — MUST match the same natural Hebrew phrasings
  // as fastReply.ts so schedule listing and occupancy ALWAYS read from the exact same Arbox source.
  const isScheduleQuery =
    Boolean(dateRange || timeOfDay) &&
    /(?:(?:איזה|איזו|אילו|אלו|מה)\s+(?:ה?אימונים|ה?שיעורים|ה?חוגים)|אימונים\s+(?:שיש|יש|מתקיימים|ביום|היום|מחר|מחרתיים|השבוע|שבוע\s+הבא|בבוקר|בערב)|שיעורים\s+(?:שיש|יש|מתקיימים|ביום|היום|מחר|מחרתיים|השבוע)|שעות\s+ה?אימונים|מה\s+יש|אימון\s+ב|יש\s+(?:היום\s+|מחר\s+)?אימון|מתי\s+יש|לוח\s+אימונים|לו"?ז|מערכת\s+שעות)/.test(
      clean
    );
  if (isScheduleQuery) {
    return { intent: 'schedule_list', dateRange, timeHm, timeOfDay, classKeyword };
  }

  return { intent: 'none', dateRange, timeHm, timeOfDay, classKeyword };
}

function getIsraelCurrentHm(nowDate: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: ISRAEL_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(nowDate)
    .replace(/^24:/, '00:');
}

export function isSessionActiveAndUpcoming(
  session: ArboxSessionRecord,
  nowDate: Date = new Date()
): boolean {
  if (
    isArboxSessionCancelled(session.sessionStatus) ||
    isArboxSessionDeletedOrInactive(session.sessionStatus) ||
    session.sessionStatus === 'closed'
  ) {
    return false;
  }
  const todayYmd = formatIsraelDateYmd(nowDate);
  if (session.date < todayYmd) {
    return false;
  }
  if (session.date === todayYmd) {
    const nowHm = getIsraelCurrentHm(nowDate);
    // Use endTime if available so an in-progress session isn't prematurely dropped,
    // otherwise compare against startTime.
    const cutoffHm = session.endTime || session.startTime;
    if (cutoffHm && cutoffHm < nowHm) {
      return false;
    }
  }
  return true;
}

export interface ArboxFilterDiagnostics {
  inputCount: number;
  matchedCount: number;
  rejectedByReason: Record<string, number>;
  matchedSessions: Array<{
    id: string;
    name: string;
    date: string;
    startTime: string;
    locationId: string | null;
    hasOccupancy: boolean;
    registered: number | null;
    capacity: number | null;
    available: number | null;
  }>;
}

export interface ArboxFilterResult {
  items: ArboxSessionRecord[];
  pastMatches: ArboxSessionRecord[];
  sameTimeOtherClasses: ArboxSessionRecord[];
  classKeywordUnmatched: boolean;
  diagnostics: ArboxFilterDiagnostics;
}

/**
 * Single unified filtering & matching engine shared by schedule_list, occupancy,
 * least_busy, and booking_intent. Emits privacy-safe per-reason rejection stats.
 */
export function filterSessionsForQuery(
  sessions: ArboxSessionRecord[],
  timeHm: string | null,
  timeOfDay: 'morning' | 'afternoon' | 'evening' | null,
  classKeyword: string | null = null,
  configuredLocationId: string | null = null,
  nowDate: Date = new Date(),
  excludePast = true
): ArboxFilterResult {
  const rejectedByReason: Record<string, number> = {};
  const reject = (reason: string) => {
    rejectedByReason[reason] = (rejectedByReason[reason] ?? 0) + 1;
  };

  const seenKeys = new Set<string>();
  const locNorm = configuredLocationId?.trim() || null;

  const activeUpcoming: ArboxSessionRecord[] = [];
  const pastCandidates: ArboxSessionRecord[] = [];

  for (const s of sessions) {
    if (isArboxSessionCancelled(s.sessionStatus)) {
      reject('cancelled');
      continue;
    }
    if (isArboxSessionDeletedOrInactive(s.sessionStatus)) {
      reject('deleted_or_inactive');
      continue;
    }
    if (s.sessionStatus === 'closed') {
      reject('closed');
      continue;
    }
    if (locNorm && s.locationId && s.locationId.trim() !== locNorm) {
      reject('location_mismatch');
      continue;
    }
    const key = s.arboxScheduleId || `${s.date}|${s.startTime}|${normalizeClassText(s.name)}`;
    if (seenKeys.has(key)) {
      reject('duplicate');
      continue;
    }
    seenKeys.add(key);

    if (excludePast && !isSessionActiveAndUpcoming(s, nowDate)) {
      reject('past');
      pastCandidates.push(s);
      continue;
    }
    activeUpcoming.push(s);
  }

  const matchesTimeFilter = (s: ArboxSessionRecord): boolean => {
    if (timeHm) return s.startTime === timeHm;
    if (timeOfDay === 'morning') return s.startTime < '12:00';
    if (timeOfDay === 'afternoon') return s.startTime >= '12:00' && s.startTime < '17:00';
    if (timeOfDay === 'evening') return s.startTime >= '17:00';
    return true;
  };

  const timeMatched: ArboxSessionRecord[] = [];
  for (const s of activeUpcoming) {
    if (matchesTimeFilter(s)) {
      timeMatched.push(s);
    } else {
      reject(timeHm ? 'time_mismatch' : 'time_of_day_mismatch');
    }
  }

  const pastMatches = pastCandidates.filter(
    (s) =>
      matchesTimeFilter(s) &&
      (!classKeyword || sessionMatchesClassKeyword(s, classKeyword))
  );

  let items = timeMatched;
  let classKeywordUnmatched = false;
  let sameTimeOtherClasses: ArboxSessionRecord[] = [];

  if (classKeyword && timeMatched.length > 0) {
    const narrowed = timeMatched.filter((s) => sessionMatchesClassKeyword(s, classKeyword));
    if (narrowed.length > 0) {
      const droppedCount = timeMatched.length - narrowed.length;
      if (droppedCount > 0) {
        rejectedByReason['class_keyword_mismatch'] =
          (rejectedByReason['class_keyword_mismatch'] ?? 0) + droppedCount;
      }
      items = narrowed;
    } else {
      // Never silently substitute a different class type as an exact match
      classKeywordUnmatched = true;
      rejectedByReason['class_keyword_mismatch'] =
        (rejectedByReason['class_keyword_mismatch'] ?? 0) + timeMatched.length;
      if (timeHm) {
        sameTimeOtherClasses = timeMatched;
      }
      items = [];
    }
  }

  return {
    items,
    pastMatches,
    sameTimeOtherClasses,
    classKeywordUnmatched,
    diagnostics: {
      inputCount: sessions.length,
      matchedCount: items.length,
      rejectedByReason,
      matchedSessions: items.slice(0, 12).map((s) => ({
        id: s.arboxScheduleId,
        name: s.name,
        date: s.date,
        startTime: s.startTime,
        locationId: s.locationId,
        hasOccupancy:
          s.registeredCount !== null || s.maxCapacity !== null || s.availableSpots !== null,
        registered: s.registeredCount,
        capacity: s.maxCapacity,
        available: s.availableSpots,
      })),
    },
  };
}

function logSafeArboxQueryTrace(params: {
  intent: ArboxQueryIntent;
  range: ParsedDateRange;
  timeHm: string | null;
  timeOfDay: string | null;
  classKeyword: string | null;
  freshness: string;
  diagnostics: ArboxFilterDiagnostics;
}): void {
  const safeMatched = params.diagnostics.matchedSessions
    .map(
      (s) =>
        `${s.id}:${s.date}T${s.startTime}:${s.name}(occ=${s.registered ?? 'null'}/${s.capacity ?? 'null'}/${s.available ?? 'null'})`
    )
    .join('; ');
  const safeReasons = Object.entries(params.diagnostics.rejectedByReason)
    .map(([k, v]) => `${k}=${v}`)
    .join(',');
  console.log(
    `[ARBOX_QUERY] ${new Date().toISOString()} | intent=${params.intent} range=${params.range.fromDate}..${params.range.toDate} time=${params.timeHm ?? params.timeOfDay ?? 'any'} kw=${params.classKeyword ?? 'none'} freshness=${params.freshness} loaded=${params.diagnostics.inputCount} matched=${params.diagnostics.matchedCount} rejected=[${safeReasons || 'none'}] matches=[${safeMatched || 'none'}]`
  );
}

function formatFreshnessLine(options: {
  isStale: boolean;
  isLiveFetch: boolean;
  updatedTimeLabel: string | null;
}): string {
  if (options.isStale) {
    return `שים לב: לא הצלחתי לאמת את הנתון בזמן אמת כרגע — זה המידע האחרון שהתקבל בשעה ${options.updatedTimeLabel ?? 'לא ידועה'}, וייתכן שהוא השתנה.`;
  }
  if (options.isLiveFetch) {
    return `מעודכן נכון לשעה ${options.updatedTimeLabel ?? 'עכשיו'}`;
  }
  if (options.updatedTimeLabel) {
    return `נבדק לאחרונה בשעה ${options.updatedTimeLabel}`;
  }
  return '';
}

function formatSessionCard(session: ArboxSessionRecord, includeHeader = true): string {
  const timeRange = session.endTime ? `${session.startTime}–${session.endTime}` : session.startTime;
  const lines: string[] = [];

  if (includeHeader) {
    const dayLabel = formatHebrewDayAndDate(session.date);
    lines.push(`${session.name} — ${dayLabel}`);
  }
  lines.push(`🕕 ${timeRange}`);
  if (session.coachName) {
    lines.push(`👤 מאמן/ת: ${session.coachName}`);
  }

  const hasRegistered = session.registeredCount !== null;
  const hasCapacity = session.maxCapacity !== null;
  const available =
    session.availableSpots !== null
      ? session.availableSpots
      : hasRegistered && hasCapacity
        ? Math.max(0, session.maxCapacity! - session.registeredCount!)
        : null;

  if (hasRegistered && hasCapacity) {
    lines.push(`👥 רשומים כרגע: ${session.registeredCount} מתוך ${session.maxCapacity}`);
  } else if (hasRegistered) {
    lines.push(`👥 רשומים כרגע: ${session.registeredCount} (קיבולת מלאה לא מעודכנת כרגע)`);
  } else if (hasCapacity) {
    lines.push(`👥 רשומים כרגע: לא ניתן לאמת כרגע (קיבולת: ${session.maxCapacity})`);
  } else {
    lines.push('👥 רשומים כרגע: המידע לא זמין כרגע');
  }

  if (available !== null) {
    if (available === 0) {
      lines.push('🔴 מלא (מקומות פנויים: 0)');
    } else {
      lines.push(`✅ מקומות פנויים: ${available}`);
    }
  } else {
    lines.push('ℹ️ מקומות פנויים: לא ניתן לאמת כרגע');
  }

  if (session.waitlistCount !== null && session.waitlistCount > 0) {
    lines.push(`⏳ ברשימת המתנה: ${session.waitlistCount}`);
  }

  return lines.join('\n');
}

function formatOccupancySentence(
  session: ArboxSessionRecord,
  options: {
    isStale: boolean;
    isLiveFetch: boolean;
    updatedTimeLabel: string | null;
    sameDayAlternatives?: ArboxSessionRecord[];
    nowDate?: Date;
  }
): string {
  const parts: string[] = [formatSessionCard(session, true)];

  const available =
    session.availableSpots !== null
      ? session.availableSpots
      : session.maxCapacity !== null && session.registeredCount !== null
        ? Math.max(0, session.maxCapacity - session.registeredCount)
        : null;

  if (available === 0) {
    const altList = (options.sameDayAlternatives ?? [])
      .filter(
        (s) =>
          s.arboxScheduleId !== session.arboxScheduleId &&
          isSessionActiveAndUpcoming(s, options.nowDate) &&
          (s.availableSpots === null || s.availableSpots > 0)
      )
      .slice(0, 3);
    if (altList.length > 0) {
      parts.push(
        `אימונים נוספים באותו יום:\n${altList
          .map((a) => {
            const tr = a.endTime ? `${a.startTime}–${a.endTime}` : a.startTime;
            const counts =
              a.registeredCount !== null && a.maxCapacity !== null
                ? `${a.registeredCount}/${a.maxCapacity} רשומים`
                : 'מספר נרשמים לא זמין';
            const free = a.availableSpots !== null ? `${a.availableSpots} פנויים` : 'זמינות לא זמינה';
            return `• ${tr} ${a.name} (${counts} | ${free})`;
          })
          .join('\n')}`
      );
    }
  }

  const freshnessLine = formatFreshnessLine({
    isStale: options.isStale,
    isLiveFetch: options.isLiveFetch,
    updatedTimeLabel: options.updatedTimeLabel,
  });
  if (freshnessLine) {
    parts.push(freshnessLine);
  }

  return parts.join('\n\n');
}

export async function tryHandleArboxQuery(params: {
  conversationId: string;
  customerPhone: string;
  userText: string;
  resolved?: ResolvedTurnContext;
  nowDate?: Date;
}): Promise<{ reply: string; intent: string; source: 'arbox' } | null> {
  const clean = params.userText.trim();
  const nowDate = params.nowDate ?? new Date();

  // Respect centralized intent ranking — NEVER hijack pain, injury, complaints, or background mentions
  if (params.resolved && !params.resolved.allowArboxLookup) {
    return null;
  }

  // Check if customer is explicitly confirming or cancelling a pending Arbox booking request
  const awaiting = getLatestAwaitingArboxBooking(params.conversationId);
  if (awaiting && (!params.resolved || params.resolved.healthPainLevel === 'none')) {
    const isConfirm = /^(?:כן+|מאשר|מאשרת|אשמח|בטח|סגור|תרשום|תרשמי|אוקיי|ok)[!.\s😊👍]*$/i.test(clean);
    const isCancel = /^(?:לא+|בטל|לבטל|לא\s+תודה|עזוב|לא\s+צריך)[!.\s😊]*$/i.test(clean);

    if (isCancel) {
      updateArboxBookingStatus({ id: awaiting.id, status: 'cancelled' });
      return {
        reply: 'אין בעיה, ביטלתי את הבקשה ולא בוצעה הרשמה.',
        intent: 'arbox_booking_cancelled',
        source: 'arbox',
      };
    }

    if (isConfirm) {
      const result = await arboxService.attemptConfirmedBooking({
        conversationId: params.conversationId,
        customerPhone: params.customerPhone,
        arboxScheduleId: awaiting.arboxScheduleId,
        sessionName: awaiting.sessionName,
        sessionDate: awaiting.sessionDate,
        sessionTime: awaiting.sessionTime,
        explicitCustomerConfirmed: true,
      });

      if (result.ok) {
        return {
          reply: result.duplicate
            ? `אתה כבר רשום לאימון ${awaiting.sessionName} בתאריך ${awaiting.sessionDate} בשעה ${awaiting.sessionTime} 😊`
            : `מעולה! ההרשמה שלך לאימון ${awaiting.sessionName} ב-${awaiting.sessionDate} בשעה ${awaiting.sessionTime} אושרה 😊`,
          intent: 'arbox_booking_confirmed',
          source: 'arbox',
        };
      }

      if (result.reason === 'booking_disabled' || result.reason === 'missing_arbox_user') {
        return {
          reply:
            'בדקתי את השיעור ויש מקום, אבל כרגע אי אפשר להשלים הרשמה ישירה מכאן. אפשר להירשם דרך האפליקציה או לכתוב לי "נציג" ואעביר את הבקשה לצוות.',
          intent: 'arbox_booking_manual_fallback',
          source: 'arbox',
        };
      }

      return {
        reply:
          'לא הצלחתי להשלים את ההרשמה כרגע. אפשר לנסות שוב עוד רגע או לכתוב לי "נציג" ונעזור לך.',
        intent: 'arbox_booking_failed',
        source: 'arbox',
      };
    }
  }

  const parsed = parseArboxQuery(clean, nowDate);
  if (parsed.intent === 'none') {
    return null;
  }

  const status = arboxService.getStatusSummary();

  // For general schedule listing, ONLY hijack when Arbox is connected AND live schedule is enabled
  if (
    parsed.intent === 'schedule_list' &&
    (!status.config.botLiveScheduleEnabled || status.connectionStatus === 'pending_setup')
  ) {
    return null;
  }

  // For booking intent while Arbox is NOT yet connected, let existing 50 ₪ trial onboarding handle it
  if (
    parsed.intent === 'booking_intent' &&
    (!status.config.botLiveScheduleEnabled || status.connectionStatus === 'pending_setup')
  ) {
    return null;
  }

  // Honest human reply when live occupancy isn't connected yet (no internal setup jargon)
  if (status.connectionStatus === 'pending_setup') {
    return {
      reply:
        'כרגע אני לא יכול לבדוק את מספר הנרשמים והמקומות הפנויים בזמן אמת מכאן. רוצה שאבדוק מול צוות הסטודיו? פשוט כתוב לי "נציג".',
      intent: 'arbox_pending_setup',
      source: 'arbox',
    };
  }

  if (!status.config.botLiveScheduleEnabled) {
    return null;
  }

  // Ask a focused clarifying question if occupancy/booking query lacks both date and time
  if ((parsed.intent === 'occupancy' || parsed.intent === 'booking_intent') && !parsed.dateRange && !parsed.timeHm) {
    return {
      reply: 'בשמחה אבדוק לך! לאיזה יום ובאיזו שעה?',
      intent: 'arbox_clarify_date',
      source: 'arbox',
    };
  }

  const todayYmd = formatIsraelDateYmd(nowDate);
  const range = parsed.dateRange ?? {
    fromDate: todayYmd,
    toDate: todayYmd,
    label: `היום (${formatHebrewDayAndDate(todayYmd)})`,
    isSpecificDay: true,
  };

  const fetched = await arboxService.getSessionsForDateRange({
    fromDate: range.fromDate,
    toDate: range.toDate,
    allowRefresh: true,
    forceRefresh: true,
  });

  if (fetched.freshness === 'unavailable') {
    return {
      reply:
        'לא מצליח לאמת כרגע את נתוני ההרשמה לשיעור. אפשר לנסות שוב בעוד כמה דקות או לכתוב לי "נציג" ואעביר לצוות.',
      intent: 'arbox_unavailable',
      source: 'arbox',
    };
  }

  const isStale = fetched.freshness === 'stale';
  const isLiveFetch = Boolean(fetched.isLiveFetch && !isStale);
  const updatedTimeLabel = fetched.status.lastSyncAt
    ? formatIsraelTimeHm(fetched.status.lastSyncAt)
    : null;

  const {
    items: filtered,
    pastMatches,
    sameTimeOtherClasses,
    classKeywordUnmatched,
    diagnostics,
  } = filterSessionsForQuery(
    fetched.sessions,
    parsed.timeHm,
    parsed.timeOfDay,
    parsed.classKeyword,
    status.config.locationId,
    nowDate,
    true
  );

  logSafeArboxQueryTrace({
    intent: parsed.intent,
    range,
    timeHm: parsed.timeHm,
    timeOfDay: parsed.timeOfDay,
    classKeyword: parsed.classKeyword,
    freshness: fetched.freshness,
    diagnostics,
  });

  // Least busy session of the week/range
  if (parsed.intent === 'least_busy') {
    const withCounts = filtered.filter((s) => s.registeredCount !== null);
    if (withCounts.length === 0) {
      return {
        reply:
          'לא הצלחתי לקבל כרגע נתוני הרשמה מלאים לטווח הזה, אז אני לא רוצה לנחש איזה אימון הכי פנוי.',
        intent: 'arbox_least_busy_no_data',
        source: 'arbox',
      };
    }
    const sorted = [...withCounts].sort(
      (a, b) => (a.registeredCount ?? 999) - (b.registeredCount ?? 999)
    );
    const best = sorted[0]!;
    return {
      reply: formatOccupancySentence(best, { isStale, isLiveFetch, updatedTimeLabel }),
      intent: 'arbox_least_busy',
      source: 'arbox',
    };
  }

  if (filtered.length === 0) {
    const timeNote = parsed.timeHm ? ` בשעה ${parsed.timeHm}` : '';
    const classNote = classKeywordUnmatched && parsed.classKeyword ? ` מסוג ${parsed.classKeyword}` : '';
    const freshnessLine = formatFreshnessLine({ isStale, isLiveFetch, updatedTimeLabel });

    if (pastMatches.length > 0) {
      const p = pastMatches[0]!;
      return {
        reply: `האימון ${p.name} ב${range.label} בשעה ${p.startTime} כבר עבר/התחיל ולכן אינו פתוח לבדיקת הרשמה עתידית.${freshnessLine ? `\n${freshnessLine}` : ''}`,
        intent: 'arbox_session_past',
        source: 'arbox',
      };
    }

    if (classKeywordUnmatched && sameTimeOtherClasses.length > 0) {
      const actualNames = sameTimeOtherClasses.map((s) => `${s.name} (${s.startTime})`).join(', ');
      return {
        reply: `לא מצאתי אימון${classNote} ב${range.label}${timeNote} בנתוני Arbox. באותה שעה מופיע ב-Arbox: ${actualNames}.${freshnessLine ? `\n${freshnessLine}` : ''}`,
        intent: 'arbox_no_sessions',
        source: 'arbox',
      };
    }

    return {
      reply: `לא מצאתי אימון${classNote} ב${range.label}${timeNote} בנתוני Arbox.${freshnessLine ? `\n${freshnessLine}` : ''}`,
      intent: 'arbox_no_sessions',
      source: 'arbox',
    };
  }

  // Live schedule list — every workout includes time, registered/capacity, and available spots
  if (parsed.intent === 'schedule_list') {
    const cards = filtered.slice(0, 8).map((s) => formatSessionCard(s, true));
    const freshnessLine = formatFreshnessLine({ isStale, isLiveFetch, updatedTimeLabel });
    const footer = freshnessLine ? `\n\n${freshnessLine}` : '';
    return {
      reply: `האימונים ל${range.label}:\n\n${cards.join('\n\n')}${footer}`,
      intent: 'arbox_schedule_list',
      source: 'arbox',
    };
  }

  // Booking intent: check availability first and ask for explicit confirmation
  if (parsed.intent === 'booking_intent') {
    if (filtered.length > 1) {
      const cards = filtered.slice(0, 6).map((s) => formatSessionCard(s, true));
      const freshnessLine = formatFreshnessLine({ isStale, isLiveFetch, updatedTimeLabel });
      return {
        reply: `מצאתי כמה אימונים ב${range.label}:\n\n${cards.join('\n\n')}${freshnessLine ? `\n\n${freshnessLine}` : ''}\n\nלאיזו שעה בדיוק תרצה שאבדוק זמינות להרשמה?`,
        intent: 'arbox_clarify_time',
        source: 'arbox',
      };
    }

    const target = filtered[0]!;
    if (target.availableSpots !== null && target.availableSpots <= 0) {
      return {
        reply: formatOccupancySentence(target, {
          isStale,
          isLiveFetch,
          updatedTimeLabel,
          sameDayAlternatives: fetched.sessions.filter((s) => s.date === target.date),
          nowDate,
        }),
        intent: 'arbox_booking_full',
        source: 'arbox',
      };
    }

    const existing = findActiveArboxBooking(params.conversationId, target.arboxScheduleId);
    if (existing?.status === 'confirmed') {
      return {
        reply: `אתה כבר רשום לאימון ${target.name} ב${formatHebrewDayAndDate(target.date)} בשעה ${target.startTime} 😊`,
        intent: 'arbox_booking_duplicate',
        source: 'arbox',
      };
    }

    if (!existing) {
      createArboxBookingRequest({
        conversationId: params.conversationId,
        customerPhone: params.customerPhone,
        arboxScheduleId: target.arboxScheduleId,
        sessionName: target.name,
        sessionDate: target.date,
        sessionTime: target.startTime,
        status: 'awaiting_confirmation',
      });
    }

    const card = formatOccupancySentence(target, { isStale, isLiveFetch, updatedTimeLabel });
    return {
      reply: `${card}\n\nתרצה שאעזור לך להירשם? (השב "כן" לאישור)`,
      intent: 'arbox_booking_ask_confirm',
      source: 'arbox',
    };
  }

  // Occupancy query — single matching session
  if (filtered.length === 1) {
    const target = filtered[0]!;
    return {
      reply: formatOccupancySentence(target, {
        isStale,
        isLiveFetch,
        updatedTimeLabel,
        sameDayAlternatives: fetched.sessions.filter((s) => s.date === target.date),
        nowDate,
      }),
      intent: 'arbox_occupancy',
      source: 'arbox',
    };
  }

  // Multiple matching sessions — show full required card for each
  const cards = filtered.slice(0, 6).map((s) => formatSessionCard(s, true));
  const freshnessLine = formatFreshnessLine({ isStale, isLiveFetch, updatedTimeLabel });
  const extraCount = filtered.length > 6 ? `\n(מוצגים 6 מתוך ${filtered.length} אימונים)` : '';

  return {
    reply: `ב${range.label} מצאתי את האימונים הבאים:\n\n${cards.join('\n\n')}${extraCount}${freshnessLine ? `\n\n${freshnessLine}` : ''}`,
    intent: 'arbox_occupancy_list',
    source: 'arbox',
  };
}
