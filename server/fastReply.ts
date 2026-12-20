import type { BotSettings, ConversationQuestionType } from '../shared/types.ts';
import { runtimeCache } from './cache.ts';
import { normalizeHebrewText, type ResolvedTurnContext } from './conversationState.ts';
import { STUDIO_LOCATION, WEEKLY_SCHEDULE } from './studioKnowledge.ts';

export type FastReplyIntent =
  | 'opening_greeting'
  | 'polite_ack'
  | 'context_yes'
  | 'context_no'
  | 'small_talk'
  | 'resolved_class_selection'
  | 'single_day_schedule'
  | 'class_type_schedule'
  | 'time_of_day_schedule'
  | 'full_schedule'
  | 'pricing_trial'
  | 'pricing_ten_pass'
  | 'pricing_payment_method'
  | 'pricing_specific_tier'
  | 'pricing_cheapest'
  | 'pricing_clarify'
  | 'pricing_all'
  | 'location_info'
  | 'registration_guidance';

export interface FastReplyResult {
  reply: string;
  intent: FastReplyIntent;
  questionType?: ConversationQuestionType | null;
}

const COMPLEX_OR_NUANCED_PATTERN =
  /(?:פציעה|כאב|(?<![א-ת])ברך(?![א-ת])|(?<![א-ת])גב(?![א-ת])|הריון|לידה|ניתוח|רפואי|מגבלה|ביטול|לבטל|הקפאה|להקפיא|החזר|תלונה|מאוכזב|בעיה|זיכוי|חשבונית|חניה|מקלחת|מקלחות|מלתחות|לוקרים|מזגן|מאמן\s+אישי|כמה\s+אנשים|תזונה|ציוד|נעליים|מה\s+להביא|מגבת|(?<![א-ת])חבר(?![א-ת])|מתחיל|מתחילים|לשלב|הבדל\s+בין|מה\s+עדיף|מתלבט|אווירה|כמה\s+זמן\s+נמשך|(?<![א-ת])דקה(?![א-ת])|שעה\s+נמשך|מורכב|חריג|להתייעץ|מיוחד|הנחה|הנחות|סטודנט|חייל|מילואים|זוגי)/i;

const PURE_GREETING_PATTERN =
  /^(?:היי+|שלום|אהלן|הלו|בוקר\s+טוב|ערב\s+טוב|צהריים\s+טובים|שבוע\s+טוב|מה\s+קורה|מה\s+נשמע|מה\s+המצב|מה\s+איתך|הכל\s+טוב|מה\s+העניינים)[!.,?\s😊👋💪😄🤣]*$/i;

const PURE_POLITE_ACK_PATTERN =
  /^(?:תודה(?:\s+רבה)?|תודה\s+לך|אחלה|מעולה|מצוין|יופי|טוב\s+תודה|תודה\s+על\s+העזרה|סבבה(?:\s+תודה)?|סגור\s+תודה|אה\s+סבבה|הבנתי\s+תודה)[!.,\s😊👍🙏💪😄]*$/i;

const CLASS_TYPE_QUERIES: Array<{
  label: string;
  pattern: RegExp;
  matchName: (name: string) => boolean;
}> = [
  {
    label: 'פילאטיס',
    pattern: /פילאטיס/i,
    matchName: (name) => name.includes('פילאטיס'),
  },
  {
    label: 'קיקבוקס',
    pattern: /קיק\s*בוקס|איגרוף/i,
    matchName: (name) => name.includes('קיקבוקס'),
  },
  {
    label: 'טאבאטה',
    pattern: /טאבאטה|טבטה/i,
    matchName: (name) => name.includes('טאבאטה'),
  },
  {
    label: 'OPEN GYM',
    pattern: /open\s*gym|אופן\s*ג'?ים/i,
    matchName: (name) => name.toUpperCase().includes('OPEN GYM'),
  },
  {
    label: 'עיצוב ישבן ובטן',
    pattern: /עיצוב|ישבן|(?<![א-ת])בטן(?![א-ת])/i,
    matchName: (name) => name.includes('עיצוב'),
  },
  {
    label: 'אימון פונקציונלי',
    pattern: /פונקציונלי/i,
    matchName: (name) => name.includes('פונקציונלי'),
  },
  {
    label: 'אימוני כוח',
    pattern: /(?:אימוני|אימון|שיעור|שיעורי|מתי\s+יש|יש)\s*כוח|כוח\s*תחנות|(?<![א-ת])כוח\??$/i,
    matchName: (name) => name.includes('כוח'),
  },
];

function buildPricingMenuText(): string {
  return [
    'הנה כל המסלולים שלנו בסטודיו (UNLIMITED, בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי):',
    '• מנוי חודשי: 410 ₪ לחודש',
    '• מנוי תלת-חודשי: 385 ₪ לחודש',
    '• מנוי חצי-שנתי: 360 ₪ לחודש',
    '• מנוי שנתי: 335 ₪ לחודש',
    '• כרטיסיית 10 כניסות: 450 ₪ (תוקף 3 חודשים)',
    '• אימון ניסיון: 50 ₪',
    '',
    'איזה מסלול הכי קורץ לך?',
  ].join('\n');
}

function pickVariant(options: string[], seedText: string): string {
  const hash = Array.from(seedText).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return options[hash % options.length];
}

function maybeGreeting(text: string, allowGreeting: boolean): string {
  if (!allowGreeting) return text;
  return `היי! ${text}`;
}

export function tryBuildFastReply(params: {
  userText: string;
  resolved: ResolvedTurnContext;
  settings: BotSettings;
}): FastReplyResult | null {
  const clean = normalizeHebrewText(params.userText);
  if (!clean || clean.length > 160) {
    return null;
  }

  // Complex, medical, policy, facility, discount, or nuanced questions always go to Gemini
  // Note: strip "איך מתחילים" so onboarding questions aren't mistaken for beginner fitness advice
  const nuancedCheckText = clean.replace(/איך\s+מתחילים/g, '');
  if (COMPLEX_OR_NUANCED_PATTERN.test(nuancedCheckText)) {
    return null;
  }

  const { resolved, settings } = params;
  const allowGreeting = resolved.allowGreeting;
  const studioIndex = runtimeCache.getStudioIndex(settings);

  // 1. Contextual "yes" / "no" based strictly on what the bot JUST asked
  if (resolved.isAffirmative && !resolved.isPricingTopic && !resolved.mentionedDay) {
    if (resolved.prevQuestionType === 'pricing_offer' || resolved.prevQuestionType === 'clarify_pricing') {
      if (studioIndex.usesCanonicalPricing) {
        return {
          intent: 'context_yes',
          reply: buildPricingMenuText(),
          questionType: 'pricing_menu',
        };
      }
    }
    if (resolved.prevQuestionType === 'trial_offer') {
      return {
        intent: 'context_yes',
        reply:
          'מעולה! אימון הניסיון עולה 50 ₪ חד-פעמי והוא דרך מעולה להכיר את הסטודיו והאווירה. אני לא קובע או משריין מקום ישירות מהבוט, אבל אפשר לבדוק כאן אילו אימונים יש ביום שנוח לך — או אם תרצה שאעביר אותך לנציג אנושי כדי לתאם הגעה, רק תגיד 😊',
        questionType: 'schedule_day',
      };
    }
    if (resolved.prevQuestionType === 'schedule_day' && studioIndex.usesCanonicalSchedule) {
      return {
        intent: 'context_yes',
        reply: `יאללה בכיף! איזה יום הכי נוח לך — אמצע השבוע או שישי?`,
        questionType: 'schedule_day',
      };
    }
    if (resolved.prevQuestionType === 'small_talk') {
      return {
        intent: 'context_yes',
        reply: 'ככה מדברים! רוצה שאשלח לך את הלוח של השבוע או את המחירים?',
        questionType: 'pricing_offer',
      };
    }
  }

  if (resolved.isNegative && !resolved.isPricingTopic && !resolved.mentionedDay) {
    if (resolved.prevQuestionType === 'explicit_handoff') {
      return {
        intent: 'context_no',
        reply: 'בכיף, נשארנו כאן 😄 יש עוד משהו שאוכל לעזור לך איתו?',
        questionType: 'general',
      };
    }
    if (
      resolved.prevQuestionType === 'pricing_menu' ||
      resolved.prevQuestionType === 'pricing_offer' ||
      resolved.prevQuestionType === 'clarify_pricing' ||
      resolved.prevQuestionType === 'trial_offer'
    ) {
      return {
        intent: 'context_no',
        reply: 'אין לחץ בכלל 😄 מתי שתרגיש שבא לך לקפוץ לאימון ניסיון או לבדוק משהו — אני כאן.',
        questionType: 'small_talk',
      };
    }
    if (resolved.prevQuestionType === 'schedule_day') {
      return {
        intent: 'context_no',
        reply: 'הכל טוב, לא ממהרים לשום מקום. אם יעלה לך משהו לגבי אימונים או מנויים — תזרוק הודעה.',
        questionType: 'small_talk',
      };
    }
  }

  // 2. Pure greetings & "מה קורה?"
  if (PURE_GREETING_PATTERN.test(clean)) {
    if (/(?:מה\s+קורה|מה\s+נשמע|מה\s+המצב|מה\s+איתך|הכל\s+טוב|מה\s+העניינים)/.test(clean)) {
      const reply = pickVariant(
        [
          'אש! החיים יפים ויש עוד מלא משקולות שלא הרימו את עצמן היום 😄 מה איתך? בא לך לבדוק אימונים, מחירים או סתם לקשקש?',
          'הכל מעולה, מלא אנרגיה! מה קורה איתך? איך אפשר לעזור לך היום?',
        ],
        clean
      );
      return {
        intent: 'opening_greeting',
        reply: allowGreeting ? `היי! ${reply}` : reply,
        questionType: 'small_talk',
      };
    }
    if (allowGreeting) {
      return {
        intent: 'opening_greeting',
        reply:
          'היי! איזה כיף שקפצת ל-No Limits Fitness Club 😄 אפשר לעזור לך עם מחירים, לוח אימונים, אימון ניסיון או סתם לענות על שאלות?',
        questionType: 'small_talk',
      };
    }
    return {
      intent: 'opening_greeting',
      reply: 'אני כאן! מה בודקים עכשיו — אימונים, מסלולים או משהו אחר?',
      questionType: 'small_talk',
    };
  }

  // 3. Polite acknowledgments
  if (PURE_POLITE_ACK_PATTERN.test(clean) && !resolved.handoffConfirmedNow) {
    return {
      intent: 'polite_ack',
      reply: 'באהבה! אם יעלה לך עוד משהו — אני פה 💪',
      questionType: 'small_talk',
    };
  }

  // 4. Natural lighthearted small-talk (short common patterns only; nuanced chat still flows to Gemini!)
  if (/^[ח]+[!.,?\s😂🤣]*$/.test(clean) && clean.length >= 2) {
    return {
      intent: 'small_talk',
      reply: pickVariant(
        [
          'הכי חשוב לצחוק, זה אחלה אימון לבטן 😄 רוצה שנבדוק גם מתי אפשר להצטרף לאימון אמיתי?',
          'חחח מצב רוח טוב זה כבר חצי מהעבודה. במה אפשר לעזור לך?',
        ],
        clean
      ),
      questionType: 'small_talk',
    };
  }

  if (/^(?:אתה\s+יכול\s+לעזור\s+לי|תוכל\s+לעזור\s+לי|צריך\s+עזרה|אפשר\s+עזרה|עזרה)[!?.,\s]*$/i.test(clean)) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'בטח, בשביל זה אני פה! תרצה לשמוע על מחירים ומסלולים, לוח האימונים השבועי, או אימון ניסיון?',
        allowGreeting
      ),
      questionType: 'pricing_offer',
    };
  }

  if (/(?:פיצה|המבורגר|שווארמה|גלידה|מתוקים|שוקולד)/.test(clean) && !resolved.isPricingTopic && !resolved.mentionedDay) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'פיצה זה לא צחוק, זה טעינת פחמימות מקצועית לגמרי 🍕 תהנה! ומחר כשבא לך לאזן את זה בסטודיו, אני כאן עם כל הלוז.',
        allowGreeting
      ),
      questionType: 'small_talk',
    };
  }

  if (/(?:אין\s+לי\s+כוח\s+להתאמן|עצלן|עצלנית|מתעצל|אין\s+מוטיבציה)/.test(clean) && !resolved.mentionedDay) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'וואי לגמרי מבין אותך, החלק הכי קשה באימון זה באמת לצאת מהדלת 😅 לפעמים אימון אחד קצר עם אווירה טובה משנה את כל היום. רוצה שאראה לך מה יש בהמשך השבוע?',
        allowGreeting
      ),
      questionType: 'schedule_day',
    };
  }

  if (/(?:עייף\s+רצח|אני\s+עייף|אני\s+עייפה|מותש|מותשת)/.test(clean) && !resolved.mentionedDay && !resolved.isPricingTopic) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'נשמע שמגיע לך רגע לנשום ולהיטען מחדש! תנוח כמו שצריך — וכשיחזור האנרגיה, הסטודיו מחכה לך.',
        allowGreeting
      ),
      questionType: 'small_talk',
    };
  }

  if (/(?:אני\s+בחופש|בחופשה|בחו\"?ל|נופש)/.test(clean) && !resolved.mentionedDay && !resolved.isPricingTopic) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'איזה כיף, תהנה מכל רגע בחופשה! הברזלים לא יברחו לשום מקום. כשתחזור ותתגעגע לזיעה טובה, תגיד לי ונמצא לך אחלה אימון.',
        allowGreeting
      ),
      questionType: 'small_talk',
    };
  }

  if (/לא\s+אוהב(?:ת)?\s+(?:חדרי\s+כושר|חדר\s+כושר)/.test(clean) && !resolved.isPricingTopic) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'בגלל זה אנחנו סטודיו לאימונים ולא חדר כושר משעמם של מראות ואוזניות 😄 באווירה קבוצתית זה עולם אחר לגמרי. רוצה לשמוע מה עושים אצלנו?',
        allowGreeting
      ),
      questionType: 'pricing_offer',
    };
  }

  // 4b. Studio location, address, Gedera check, directions & Google Maps link
  if (resolved.isLocationTopic && !resolved.isPricingTopic && !resolved.isScheduleTopic) {
    const { streetAndNumber, city, googleMapsUrl } = STUDIO_LOCATION;
    const subType = resolved.locationSubType ?? 'where_general';
    let reply: string;

    switch (subType) {
      case 'send_pin':
        reply = `בטח! 📍 אנחנו ב${streetAndNumber}, ${city}. הנה קישור לניווט: ${googleMapsUrl}`;
        break;
      case 'directions':
        reply = `אנחנו ב${streetAndNumber}, ${city} 📍 אפשר לפתוח ניווט מכאן: ${googleMapsUrl}`;
        break;
      case 'gedera_confirm':
        reply = `כן! אנחנו ב${city}, ${streetAndNumber} 😎`;
        break;
      case 'landmark_or_area':
        reply = `אנחנו נמצאים ברחוב ${streetAndNumber}, ${city} 📍 כדי לראות את המיקום המדויק ונקודת ההגעה, הנה קישור לניווט: ${googleMapsUrl}`;
        break;
      case 'address_only':
        reply = `${streetAndNumber}, ${city} 😊`;
        break;
      case 'where_general':
      default:
        reply = `אנחנו נמצאים ברחוב ${streetAndNumber} ב${city} 📍 נשמח לראות אותך אצלנו בסטודיו!`;
        break;
    }

    return {
      intent: 'location_info',
      reply,
      questionType: 'general',
    };
  }

  // 4c. Existing studio member asking to schedule (NEVER re-offer trial workout!)
  if (
    resolved.isExistingMember &&
    resolved.isTrialOrBooking &&
    !resolved.isPricingTopic
  ) {
    const dayHint =
      resolved.mentionedDay && studioIndex.usesCanonicalSchedule
        ? (() => {
            const items = WEEKLY_SCHEDULE[resolved.mentionedDay] ?? [];
            if (items.length === 0) {
              return ` אגב, ב${resolved.mentionedDay} אין אימונים בלוח השבועי.`;
            }
            const slots = items.map((i) => `${i.time} (${i.name})`).join(', ');
            return ` ב${resolved.mentionedDay} יש: ${slots}.`;
          })()
        : '';

    return {
      intent: 'registration_guidance',
      reply: `איזה כיף לראות אותך ממשיך להתאמן אצלנו! 💪 מהודעה כאן אני לא קובע או משריין מקום בפועל.${dayHint} אם תרצה לבדוק לוח של יום אחר אני כאן, ואם תרצה תיאום מול צוות הסטודיו — רק תגיד ואעביר לנציג אנושי.`,
      questionType: 'schedule_day',
    };
  }

  // 4d. New customer booking / starting / trial / "אפשר להגיע היום?" flow
  // By business rule, default to NEW LEAD -> ALWAYS mention 50 ILS trial first,
  // NEVER say "פשוט תגיע", NEVER dump full pricing table immediately, NEVER force handoff!
  if (
    resolved.isTrialOrBooking &&
    !resolved.isExistingMember &&
    !resolved.isPricingTopic &&
    !resolved.isLocationTopic
  ) {
    if (resolved.mentionedDay && studioIndex.usesCanonicalSchedule) {
      const items = WEEKLY_SCHEDULE[resolved.mentionedDay] ?? [];
      const dayLabel = resolved.isRelativeToday
        ? `היום (${resolved.mentionedDay})`
        : resolved.isRelativeTomorrow
          ? `מחר (${resolved.mentionedDay})`
          : `ב${resolved.mentionedDay}`;

      if (items.length === 0) {
        return {
          intent: 'registration_guidance',
          reply: maybeGreeting(
            `אם זו הפעם הראשונה שלך אצלנו, מתחילים באימון ניסיון בעלות של 50 ₪. ${dayLabel} אין אימונים בלוח השבועי — רוצה שאבדוק לך יום אחר ושנסביר איך זה עובד?`,
            allowGreeting
          ),
          questionType: 'trial_offer',
        };
      }

      const lines = items.map((item) => `• ${item.time} – ${item.name}`).join('\n');
      return {
        intent: 'registration_guidance',
        reply: maybeGreeting(
          `בשמחה! 😊 אם זו הפעם הראשונה שלך אצלנו, אפשר להתחיל עם אימון ניסיון בעלות של 50 ₪ (אני לא משריין מקום מהודעה אוטומטית, רק מסדר את כל הפרטים).\n\n${dayLabel} יש לנו:\n${lines}\n\nרוצה שאסביר לך קצת איך זה עובד?`,
          allowGreeting
        ),
        questionType: 'trial_offer',
      };
    }

    return {
      intent: 'registration_guidance',
      reply: maybeGreeting(
        'בשמחה! 😊 אם זו הפעם הראשונה שלך אצלנו, אפשר להתחיל עם אימון ניסיון בעלות של 50 ₪. רוצה שאסביר לך קצת איך זה עובד?',
        allowGreeting
      ),
      questionType: 'trial_offer',
    };
  }

  // 5. Resolved class selection follow-up (e.g. "הראשון", "8 וחצי", "של 6")
  if (resolved.resolvedClassItem && studioIndex.usesCanonicalSchedule) {
    if (resolved.isPricingTopic) {
      return null;
    }
    const { name, day, time } = resolved.resolvedClassItem;
    const trialNote = resolved.isExistingMember
      ? ''
      : ' (אם זו פעם ראשונה שלך אצלנו, אימון ניסיון עולה 50 ₪)';
    return {
      intent: 'resolved_class_selection',
      reply: `מדובר ב${name} ב${day} בשעה ${time}${trialNote}. תיאום הגעה ובדיקת מקום מתבצעים מול נציג אנושי של הסטודיו — תרצה שאעביר אליו את הפנייה שלך?`,
      questionType: 'explicit_handoff',
    };
  }

  const mentionedDay = resolved.mentionedDay;
  const asksScheduleMeaningfully =
    Boolean(mentionedDay) ||
    /(?:לוח|לו["״׳']?ז|מערכת\s*שעות|מתי\s+יש|אילו\s+אימונים|איזה\s+אימונים|באיז[הו]\s+שעה|באיזה\s+יום|שעות\s+פעילות|שעות\s+אימונים)/.test(
      clean
    );
  const asksSchedule = resolved.isScheduleTopic || Boolean(mentionedDay);
  const asksPricing = resolved.isPricingTopic;

  // Mixed pricing + schedule in one message: let Gemini synthesize naturally
  if (asksPricing && asksScheduleMeaningfully && !mentionedDay) {
    return null;
  }

  // 6. Single-day schedule lookup (including "יש היום אימון?" / "מחר")
  if (mentionedDay && !asksPricing && studioIndex.usesCanonicalSchedule) {
    const items = WEEKLY_SCHEDULE[mentionedDay];
    if (!items) return null;

    const dayLabel = resolved.isRelativeToday
      ? `היום (${mentionedDay})`
      : resolved.isRelativeTomorrow
        ? `מחר (${mentionedDay})`
        : `ב${mentionedDay}`;

    if (items.length === 0) {
      return {
        intent: 'single_day_schedule',
        reply: maybeGreeting(
          `${dayLabel} אין אימונים בלוח השבועי של הסטודיו. רוצה לבדוק מה יש ביום שישי או בתחילת השבוע?`,
          allowGreeting
        ),
        questionType: 'schedule_day',
      };
    }

    const lines = items.map((item) => `• ${item.time} – ${item.name}`).join('\n');
    const body = `${dayLabel} יש לנו בסטודיו את האימונים הבאים:\n${lines}\nאיזה אימון ושעה מעניינים אותך?`;
    return {
      intent: 'single_day_schedule',
      reply: maybeGreeting(body, allowGreeting),
      questionType: 'schedule_day',
    };
  }

  // 7. Class-type lookup across the week (e.g. "מתי יש פילאטיס?", "מתי יש כוח?")
  if (!mentionedDay && !asksPricing && studioIndex.usesCanonicalSchedule) {
    for (const classQuery of CLASS_TYPE_QUERIES) {
      if (classQuery.pattern.test(clean)) {
        const matches = studioIndex.classOccurrences.filter((occ) =>
          classQuery.matchName(occ.name)
        );
        if (matches.length === 0) break;

        const hasMixedNames = matches.some((x) => x.name !== matches[0].name);
        const grouped = new Map<string, string[]>();
        for (const m of matches) {
          const list = grouped.get(m.day) ?? [];
          list.push(hasMixedNames ? `${m.time} (${m.name})` : m.time);
          grouped.set(m.day, list);
        }

        const lines = Array.from(grouped.entries()).map(
          ([day, times]) => `• ${day}: ${times.join(', ')}`
        );
        const body = `${classQuery.label} מתקיים בסטודיו בימים והשעות הבאים:\n${lines.join('\n')}\nאיזה יום ושעה הכי מתאימים לך?`;
        return {
          intent: 'class_type_schedule',
          reply: maybeGreeting(body, allowGreeting),
          questionType: 'schedule_day',
        };
      }
    }
  }

  // 8. Morning or evening schedule lookup ("מה יש בערב?", "אימוני בוקר")
  if (!mentionedDay && !asksPricing && studioIndex.usesCanonicalSchedule) {
    const asksMorning = /אימוני?\s*בוקר|בבוקר/i.test(clean);
    const asksEvening = /אימוני?\s*ערב|בערב/i.test(clean);
    if (asksMorning !== asksEvening) {
      const grouped = new Map<string, string[]>();
      for (const occ of studioIndex.classOccurrences) {
        const hour = Number(occ.time.split(':')[0]);
        const include = asksMorning ? hour < 12 : hour >= 17;
        if (!include) continue;
        const list = grouped.get(occ.day) ?? [];
        list.push(`${occ.time} (${occ.name})`);
        grouped.set(occ.day, list);
      }
      const lines = Array.from(grouped.entries()).map(
        ([day, slots]) => `• ${day}: ${slots.join(', ')}`
      );
      const label = asksMorning ? 'אימוני הבוקר' : 'אימוני הערב';
      return {
        intent: 'time_of_day_schedule',
        reply: maybeGreeting(
          `${label} בסטודיו:\n${lines.join('\n')}\nאיזה יום ושעה באים לך טוב?`,
          allowGreeting
        ),
        questionType: 'schedule_day',
      };
    }
  }

  // 9. General weekly schedule request
  if (
    asksSchedule &&
    !mentionedDay &&
    !asksPricing &&
    studioIndex.usesCanonicalSchedule &&
    /(?:לוח|לו["״׳']?ז|מערכת\s*שעות|אילו\s+אימונים|איזה\s+אימונים\s+יש|שעות\s+פעילות|מתי\s+יש\s+אימונים)/i.test(
      clean
    )
  ) {
    return {
      intent: 'full_schedule',
      reply: maybeGreeting(
        `הנה לוח האימונים השבועי של הסטודיו:\n\n${studioIndex.fullScheduleCompact}\n\nאיזה יום או אימון מעניין אותך?`,
        allowGreeting
      ),
      questionType: 'schedule_day',
    };
  }

  // 10. Rich natural-language pricing handling (including short contextual follow-ups!)
  if (asksPricing && !mentionedDay && studioIndex.usesCanonicalPricing) {
    const plan = resolved.detectedPlan;

    if (plan === 'payment') {
      return {
        intent: 'pricing_payment_method',
        reply: maybeGreeting(
          'כל המנויים בסטודיו מתבצעים בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. רוצה לשמוע על המסלולים עצמם?',
          allowGreeting
        ),
        questionType: 'pricing_offer',
      };
    }

    if (plan === 'trial') {
      const asksIfCostsMoney = /עולה\s+כסף|בחינם|חינם|בתשלום|כמה/.test(clean);
      const replyText = asksIfCostsMoney
        ? 'כן, אימון ניסיון חד-פעמי בסטודיו עולה 50 ₪ (לא חינמי). רוצה שאסביר לך איך זה עובד או שאבדוק לך אילו אימונים יש ביום שנוח לך?'
        : 'בטח שאפשר לבוא לנסות! אימון ניסיון חד-פעמי בסטודיו עולה 50 ₪. רוצה שאסביר לך קצת איך זה עובד או לבדוק אילו אימונים יש ביום שנוח לך?';
      return {
        intent: 'pricing_trial',
        reply: maybeGreeting(replyText, allowGreeting),
        questionType: 'trial_offer',
      };
    }

    if (plan === 'ten_pass') {
      return {
        intent: 'pricing_ten_pass',
        reply: maybeGreeting(
          'כרטיסיית 10 כניסות עולה 450 ₪ והיא בתוקף ל-3 חודשים. בא לך להשוות גם למנויי UNLIMITED?',
          allowGreeting
        ),
        questionType: 'pricing_offer',
      };
    }

    if (plan === 'monthly') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'מנוי חודשי (UNLIMITED) עולה 410 ₪ לחודש, בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. רוצה לשמוע גם על המסלולים המוזלים יותר או על אימון ניסיון ב-50 ₪?',
          allowGreeting
        ),
        questionType: 'pricing_menu',
      };
    }

    if (plan === 'quarterly') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'מנוי תלת-חודשי (UNLIMITED) עולה 385 ₪ לחודש, בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. מעניין אותך לשמוע גם על החצי-שנתי או השנתי?',
          allowGreeting
        ),
        questionType: 'pricing_menu',
      };
    }

    if (plan === 'half_year') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'מנוי חצי-שנתי (UNLIMITED) עולה 360 ₪ לחודש, בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. רוצה להשוות גם למסלול השנתי?',
          allowGreeting
        ),
        questionType: 'pricing_menu',
      };
    }

    if (plan === 'annual') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'מנוי שנתי (UNLIMITED) עולה 335 ₪ לחודש (וזה גם המסלול הכי משתלם שלנו), בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. רוצה לבדוק גם לוח אימונים או לבוא לאימון ניסיון ב-50 ₪?',
          allowGreeting
        ),
        questionType: 'pricing_menu',
      };
    }

    if (plan === 'cheapest') {
      return {
        intent: 'pricing_cheapest',
        reply: maybeGreeting(
          'המנוי הכי זול שלנו הוא המנוי השנתי (UNLIMITED): 335 ₪ לחודש בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. ואם רוצים קודם לטעום — אימון ניסיון עולה 50 ₪. מה נשמע לך יותר מתאים?',
          allowGreeting
        ),
        questionType: 'pricing_menu',
      };
    }

    // Short ambiguous "כמה עולה" / "כמה זה" / "כמה"
    const isVeryShortPriceQuestion =
      /^(?:כמה\s+עולה|כמה\s+זה|כמה|מחיר|מה\s+המחיר)[?!.,\s]*$/.test(clean);

    if (isVeryShortPriceQuestion) {
      // Right after offering trial workout -> clarify trial is 50 ILS & offer/mention full pricing cleanly!
      if (
        resolved.prevQuestionType === 'trial_offer' ||
        resolved.prevTopic === 'registration_request'
      ) {
        return {
          intent: 'pricing_clarify',
          reply:
            'אימון הניסיון עולה 50 ₪ חד-פעמי! ואם מעניין אותך כבר לראות מה המחירים אחריו — מנוי חודשי 410 ₪, תלת-חודשי 385 ₪, חצי-שנתי 360 ₪, שנתי 335 ₪ (UNLIMITED), וכרטיסיית 10 כניסות 450 ₪.',
          questionType: 'pricing_menu',
        };
      }
      // If pricing menu was already shown just before -> clarify which plan cleanly!
      if (
        resolved.prevTopic === 'pricing' ||
        resolved.prevQuestionType === 'pricing_menu'
      ) {
        return {
          intent: 'pricing_clarify',
          reply:
            'תלוי איזה מסלול! מנוי חודשי הוא 410 ₪, תלת-חודשי 385 ₪, חצי-שנתי 360 ₪, שנתי 335 ₪, כרטיסיית 10 כניסות 450 ₪ ואימון ניסיון 50 ₪. על איזה מהם תרצה פרטים?',
          questionType: 'pricing_menu',
        };
      }
      // First time asking vague "כמה עולה?" -> smart friendly clarification!
      return {
        intent: 'pricing_clarify',
        reply: maybeGreeting(
          'בטח! אתה מתעניין במנוי חודשי, בכרטיסיית כניסות או באימון ניסיון (50 ₪)? (ואם בא לך שאשלח את כל המחירון במרוכז — רק תגיד 😄)',
          allowGreeting
        ),
        questionType: 'clarify_pricing',
      };
    }

    // General pricing inquiry ("שלח לי את המחירון", "מה המחירים", "כמה עולה מנוי", "מחירון", "מסלולים")
    return {
      intent: 'pricing_all',
      reply: maybeGreeting(buildPricingMenuText(), allowGreeting),
      questionType: 'pricing_menu',
    };
  }

  // 11. Fallback registration / arrival guidance (new-lead default, never auto-handoff)
  if (resolved.nextState.currentTopic === 'registration_request' && !mentionedDay && !resolved.isExistingMember) {
    return {
      intent: 'registration_guidance',
      reply: maybeGreeting(
        'בשמחה! 😊 אם זו הפעם הראשונה שלך אצלנו, אפשר להתחיל עם אימון ניסיון בעלות של 50 ₪. רוצה שאסביר לך קצת איך זה עובד?',
        allowGreeting
      ),
      questionType: 'trial_offer',
    };
  }

  return null;
}
