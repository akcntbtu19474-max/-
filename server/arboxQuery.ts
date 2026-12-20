import { addDaysToYmd, arboxService, formatIsraelDateYmd } from './arboxService.ts';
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

  if (/(?<![א-ת])מחרתיים(?![א-ת])/.test(clean)) {
    const ymd = addDaysToYmd(todayYmd, 2);
    return { fromDate: ymd, toDate: ymd, label: `מחרתיים (${formatHebrewDayAndDate(ymd)})`, isSpecificDay: true };
  }
  if (/(?<![א-ת])מחר(?![א-ת])/.test(clean)) {
    const ymd = addDaysToYmd(todayYmd, 1);
    return { fromDate: ymd, toDate: ymd, label: `מחר (${formatHebrewDayAndDate(ymd)})`, isSpecificDay: true };
  }
  if (/(?<![א-ת])היום(?![א-ת])/.test(clean)) {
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

  return { timeHm: null, timeOfDay };
}

export function parseArboxQuery(text: string, nowDate: Date = new Date()): ParsedArboxQuery {
  const clean = text.trim();
  const dateRange = parseHebrewDateRange(clean, nowDate);
  const { timeHm, timeOfDay } = parseHebrewTime(clean);

  // Least busy query
  if (/(?:הכי\s+פחות\s+עמוס|הכי\s+פנוי|הכי\s+רגוע|הכי\s+מעט\s+(?:אנשים|מתאמנים|רשומים|נרשמים))/.test(clean)) {
    return {
      intent: 'least_busy',
      dateRange: dateRange ?? parseHebrewDateRange('השבוע', nowDate),
      timeHm,
      timeOfDay,
    };
  }

  // Explicit occupancy / spots / capacity / waitlist intent
  const isOccupancy =
    /(?:כמה\s+(?:מקומות|אנשים|מתאמנים|נרשמים|רשומים|פנוי)|יש\s+מקום|נשאר\s+מקום|נשארו\s+מקומות|האימון\s+מלא|מלא\s+כרגע|רשימת\s+המתנה|תפוסה|עמוס\s+ב|פנוי\s+ב|פנוי\s+היום|פנוי\s+מחר)/.test(
      clean
    );
  if (isOccupancy) {
    return { intent: 'occupancy', dateRange, timeHm, timeOfDay };
  }

  // Specific booking request with date/time ("אני רוצה להירשם לאימון ביום שישי בשעה 08:30", "אפשר להירשם לאימון ביום שלישי?")
  const isBookingWithTarget =
    /(?:להירשם|להרשם|לשריין|תרשום\s+אותי|תרשמי\s+אותי|הרשמה\s+לאימון)/.test(clean) &&
    Boolean(dateRange || timeHm);
  if (isBookingWithTarget) {
    return { intent: 'booking_intent', dateRange, timeHm, timeOfDay };
  }

  // Schedule list query for a specific date/time (only used when Arbox is connected & fresh)
  const isScheduleQuery =
    Boolean(dateRange || timeOfDay) &&
    /(?:איזה\s+אימונים|מה\s+יש|אימון\s+ב|יש\s+אימון|לוח\s+אימונים|לו"?ז|מערכת\s+שעות)/.test(clean);
  if (isScheduleQuery) {
    return { intent: 'schedule_list', dateRange, timeHm, timeOfDay };
  }

  return { intent: 'none', dateRange, timeHm, timeOfDay };
}

function filterSessionsByTime(
  sessions: ArboxSessionRecord[],
  timeHm: string | null,
  timeOfDay: 'morning' | 'afternoon' | 'evening' | null
): ArboxSessionRecord[] {
  let result = sessions.filter((s) => s.sessionStatus !== 'cancelled');
  if (timeHm) {
    result = result.filter((s) => s.startTime === timeHm);
  } else if (timeOfDay === 'morning') {
    result = result.filter((s) => s.startTime < '12:00');
  } else if (timeOfDay === 'afternoon') {
    result = result.filter((s) => s.startTime >= '12:00' && s.startTime < '17:00');
  } else if (timeOfDay === 'evening') {
    result = result.filter((s) => s.startTime >= '17:00');
  }
  return result;
}

function formatOccupancySentence(
  session: ArboxSessionRecord,
  options: { isStale: boolean; updatedTimeLabel: string | null; sameDayAlternatives?: ArboxSessionRecord[] }
): string {
  const dayLabel = formatHebrewDayAndDate(session.date);
  const freshnessNote = options.isStale
    ? ` (שים לב: הנתונים לא עודכנו בזמן אמת — עדכון אחרון ב-${options.updatedTimeLabel ?? 'זמן לא ידוע'})`
    : options.updatedTimeLabel
      ? ` (עודכן ב-${options.updatedTimeLabel})`
      : '';

  if (session.availableSpots === null && (session.maxCapacity === null || session.registeredCount === null)) {
    return `מצאתי את האימון ${session.name} ב${dayLabel} בשעה ${session.startTime}, אבל מערכת Arbox לא החזירה כרגע נתוני תפוסה מלאים עבור האימון הזה${freshnessNote}.`;
  }

  const available = session.availableSpots ?? Math.max(0, (session.maxCapacity ?? 0) - (session.registeredCount ?? 0));

  if (available === 0) {
    const waitlistNote =
      session.waitlistCount !== null && session.waitlistCount > 0
        ? ` כרגע יש ${session.waitlistCount} ממתינים ברשימת ההמתנה.`
        : '';
    const altList = (options.sameDayAlternatives ?? [])
      .filter((s) => s.arboxScheduleId !== session.arboxScheduleId && (s.availableSpots === null || s.availableSpots > 0))
      .slice(0, 3);
    const altNote =
      altList.length > 0
        ? `\nאימונים נוספים באותו יום: ${altList
            .map((a) => `${a.startTime} ${a.name}${a.availableSpots !== null ? ` (${a.availableSpots} פנויים)` : ''}`)
            .join(', ')}.`
        : '';
    return `האימון הזה מלא כרגע.${waitlistNote} אפשר לבדוק אם קיימת רשימת המתנה או אם יש אימון נוסף באותו יום.${freshnessNote}${altNote}`;
  }

  const countsText =
    session.registeredCount !== null && session.maxCapacity !== null
      ? `רשומים כרגע ${session.registeredCount} מתאמנים מתוך ${session.maxCapacity} מקומות. נשארו ${available} מקומות פנויים.`
      : `נשארו כרגע ${available} מקומות פנויים.`;

  const lowSpotNote =
    available <= 4
      ? ` כרגע נשארו רק ${available} מקומות פנויים, אז כדאי להירשם מראש כדי להבטיח מקום 😊`
      : '';

  return `בדקתי 😊 באימון ${dayLabel} בשעה ${session.startTime} (${session.name}) ${countsText}${lowSpotNote}${freshnessNote} המקום אינו שמור עד להשלמת ההרשמה.`;
}

export async function tryHandleArboxQuery(params: {
  conversationId: string;
  customerPhone: string;
  userText: string;
  nowDate?: Date;
}): Promise<{ reply: string; intent: string; source: 'arbox' } | null> {
  const clean = params.userText.trim();
  const nowDate = params.nowDate ?? new Date();

  // Check if customer is explicitly confirming or cancelling a pending Arbox booking request
  const awaiting = getLatestAwaitingArboxBooking(params.conversationId);
  if (awaiting) {
    const isConfirm = /^(?:כן+|מאשר|מאשרת|אשמח|בטח|סגור|תרשום|תרשמי|אוקיי|ok)[!.\s😊👍]*$/i.test(clean);
    const isCancel = /^(?:לא+|בטל|לבטל|לא\s+תודה|עזוב|לא\s+צריך)[!.\s😊]*$/i.test(clean);

    if (isCancel) {
      updateArboxBookingStatus({ id: awaiting.id, status: 'cancelled' });
      return {
        reply: 'אין בעיה, ביטלתי את הבקשה ולא בוצעה הרשמה 😊',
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
            ? `כבר רשמתי את ההרשמה שלך לאימון ${awaiting.sessionName} בתאריך ${awaiting.sessionDate} בשעה ${awaiting.sessionTime} 😊`
            : `מעולה! ההרשמה שלך לאימון ${awaiting.sessionName} ב-${awaiting.sessionDate} בשעה ${awaiting.sessionTime} אושרה מול Arbox 😊`,
          intent: 'arbox_booking_confirmed',
          source: 'arbox',
        };
      }

      if (result.reason === 'booking_disabled' || result.reason === 'missing_arbox_user') {
        return {
          reply:
            'בדקתי זמינות ויש מקום, אך הרשמה ישירה דרך הבוט מול Arbox אינה מופעלת או מחוברת לחשבון המתאמן שלך כרגע. אפשר להירשם ישירות דרך האפליקציה/הצוות של No Limits Fitness Club, או לכתוב לי "נציג" ואעביר אותך לצוות 😊',
          intent: 'arbox_booking_manual_fallback',
          source: 'arbox',
        };
      }

      return {
        reply: result.message,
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
  // so the existing static studio schedule keeps working smoothly while pending_setup.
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

  // Honest unavailable / pending_setup response for occupancy or least_busy questions
  if (status.connectionStatus === 'pending_setup') {
    return {
      reply:
        'כרגע איני יכול לבדוק את מספר הנרשמים או המקומות הפנויים בזמן אמת כי החיבור למערכת Arbox של הסטודיו עדיין ממתין להגדרה. כדי לקבל תפוסה עדכנית או לשריין מקום, כתוב לי "נציג" ואעביר אותך לצוות 😊',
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
      reply: 'בשמחה אבדוק לך! לאיזה יום ובאיזו שעה תרצה שאבדוק זמינות?',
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
  });

  if (fetched.freshness === 'unavailable') {
    return {
      reply:
        'כרגע לא ניתן לבדוק זמינות ותפוסה מול Arbox. נסה שוב בעוד כמה דקות או כתוב "נציג" והצוות שלנו יעזור לך 😊',
      intent: 'arbox_unavailable',
      source: 'arbox',
    };
  }

  const isStale = fetched.freshness === 'stale';
  const updatedTimeLabel = fetched.status.lastSyncAt
    ? formatIsraelTimeHm(fetched.status.lastSyncAt)
    : null;

  const filtered = filterSessionsByTime(fetched.sessions, parsed.timeHm, parsed.timeOfDay);

  // Least busy session of the week/range
  if (parsed.intent === 'least_busy') {
    const withCounts = filtered.filter((s) => s.registeredCount !== null);
    if (withCounts.length === 0) {
      return {
        reply:
          'לא התקבלו כרגע נתוני נרשמים מלאים מ-Arbox לטווח המבוקש, ולכן איני יכול לקבוע איזה אימון הכי פחות עמוס.',
        intent: 'arbox_least_busy_no_data',
        source: 'arbox',
      };
    }
    const sorted = [...withCounts].sort(
      (a, b) => (a.registeredCount ?? 999) - (b.registeredCount ?? 999)
    );
    const best = sorted[0]!;
    return {
      reply: formatOccupancySentence(best, { isStale, updatedTimeLabel }),
      intent: 'arbox_least_busy',
      source: 'arbox',
    };
  }

  if (filtered.length === 0) {
    const timeNote = parsed.timeHm ? ` בשעה ${parsed.timeHm}` : '';
    return {
      reply: `לא נמצאו אימונים ב-Arbox עבור ${range.label}${timeNote}.${
        isStale && updatedTimeLabel ? ` (עדכון אחרון: ${updatedTimeLabel})` : ''
      }`,
      intent: 'arbox_no_sessions',
      source: 'arbox',
    };
  }

  // Live schedule list
  if (parsed.intent === 'schedule_list') {
    const lines = filtered.slice(0, 10).map((s) => {
      const spots =
        s.availableSpots !== null
          ? s.availableSpots === 0
            ? 'מלא'
            : `${s.availableSpots} פנויים`
          : 'זמינות לא צוינה';
      const endPart = s.endTime ? `–${s.endTime}` : '';
      return `• ${s.startTime}${endPart} ${s.name} (${spots})`;
    });
    const staleNote = isStale
      ? `\n(נתונים מעודכנים לשעה ${updatedTimeLabel ?? 'לא ידועה'} — לא בזמן אמת)`
      : updatedTimeLabel
        ? `\n(עודכן מ-Arbox בשעה ${updatedTimeLabel})`
        : '';
    return {
      reply: `האימונים ל${range.label}:\n${lines.join('\n')}${staleNote}`,
      intent: 'arbox_schedule_list',
      source: 'arbox',
    };
  }

  // Booking intent: check availability first and ask for explicit confirmation
  if (parsed.intent === 'booking_intent') {
    if (filtered.length > 1) {
      const options = filtered
        .slice(0, 6)
        .map((s) => `${s.startTime} ${s.name}`)
        .join(', ');
      return {
        reply: `מצאתי כמה אימונים ב${range.label}: ${options}. לאיזו שעה בדיוק תרצה שאבדוק זמינות להרשמה?`,
        intent: 'arbox_clarify_time',
        source: 'arbox',
      };
    }

    const target = filtered[0]!;
    if (target.availableSpots !== null && target.availableSpots <= 0) {
      return {
        reply: formatOccupancySentence(target, {
          isStale,
          updatedTimeLabel,
          sameDayAlternatives: fetched.sessions.filter((s) => s.date === target.date),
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

    const spotsText =
      target.availableSpots !== null
        ? `יש כרגע ${target.availableSpots} מקומות פנויים באימון ${target.name} ב${formatHebrewDayAndDate(target.date)} בשעה ${target.startTime}.`
        : `מצאתי את האימון ${target.name} ב${formatHebrewDayAndDate(target.date)} בשעה ${target.startTime}.`;

    return {
      reply: `${spotsText} תרצה שאעזור לך להירשם? (השב "כן" לאישור)`,
      intent: 'arbox_booking_ask_confirm',
      source: 'arbox',
    };
  }

  // Occupancy query
  if (filtered.length === 1) {
    const target = filtered[0]!;
    return {
      reply: formatOccupancySentence(target, {
        isStale,
        updatedTimeLabel,
        sameDayAlternatives: fetched.sessions.filter((s) => s.date === target.date),
      }),
      intent: 'arbox_occupancy',
      source: 'arbox',
    };
  }

  // Multiple matching sessions -> list compactly and offer focus
  const summaryLines = filtered.slice(0, 6).map((s) => {
    const spots =
      s.availableSpots !== null
        ? s.availableSpots === 0
          ? 'מלא'
          : `${s.availableSpots} פנויים`
        : s.registeredCount !== null && s.maxCapacity !== null
          ? `${s.registeredCount}/${s.maxCapacity}`
          : 'ללא נתון תפוסה';
    return `• ${s.startTime} ${s.name} – ${spots}`;
  });
  const freshnessNote = isStale
    ? `\n(נתונים לא בזמן אמת — עדכון אחרון ב-${updatedTimeLabel ?? 'זמן לא ידוע'})`
    : updatedTimeLabel
      ? `\n(עודכן ב-${updatedTimeLabel})`
      : '';

  return {
    reply: `ב${range.label} מצאתי את האימונים הבאים:\n${summaryLines.join('\n')}${freshnessNote}\nלאיזו שעה ספציפית תרצה פרטים מלאים?`,
    intent: 'arbox_occupancy_list',
    source: 'arbox',
  };
}
