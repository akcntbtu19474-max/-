import type { BotSettings, ConversationQuestionType, ObjectionType } from '../shared/types.ts';
import { runtimeCache } from './cache.ts';
import {
  normalizeForIntentMatching,
  normalizeHebrewText,
  type ExistingServiceTopic,
  type ResolvedTurnContext,
} from './conversationState.ts';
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
  | 'pricing_comparison'
  | 'pricing_clarify'
  | 'pricing_all'
  | 'location_info'
  | 'registration_guidance'
  | 'objection_response'
  | 'existing_service'
  | 'clarify_intent'
  | 'security_boundary';

export interface FastReplyResult {
  reply: string;
  intent: FastReplyIntent;
  questionType?: ConversationQuestionType | null;
}

// Medical, facility, discount, or nuanced multi-part questions always flow to Gemini
const COMPLEX_OR_NUANCED_PATTERN =
  /(?:פציעה|כאב|(?<![א-ת])ברך(?![א-ת])|(?<![א-ת])גב(?![א-ת])|הריון|לידה|ניתוח|רפואי|מגבלה|חניה|מקלחת|מקלחות|מלתחות|לוקרים|מזגן|מאמן\s+אישי|כמה\s+אנשים|תזונה|ציוד|נעליים|מה\s+להביא|מגבת|(?<![א-ת])חבר(?![א-ת])|לשלב|אווירה|כמה\s+זמן\s+נמשך|(?<![א-ת])דקה(?![א-ת])|שעה\s+נמשך|מורכב|חריג|מיוחד|הנחה|הנחות|סטודנט|חייל|מילואים|זוגי)/i;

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

function buildPricingMenuText(compact = false): string {
  if (compact) {
    return [
      'מחירון הסטודיו בקצרה (UNLIMITED, הוראת קבע שלא תופסת מסגרת אשראי):',
      '• חודשי: 410 ₪ | תלת-חודשי: 385 ₪ | חצי-שנתי: 360 ₪ | שנתי: 335 ₪',
      '• כרטיסיית 10 כניסות: 450 ₪ (תוקף 3 חודשים) | ניסיון: 50 ₪',
      'על איזה מסלול תרצה להתמקד?',
    ].join('\n');
  }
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

function pickVariant(options: string[], seedText: string, turnCount = 0): string {
  const hash = Array.from(seedText).reduce((acc, ch) => acc + ch.charCodeAt(0), 0) + turnCount;
  return options[Math.abs(hash) % options.length];
}

function maybeGreeting(text: string, resolved: ResolvedTurnContext): string {
  if (!resolved.allowGreeting) return text;
  const namePrefix = resolved.detectedName ? `היי ${resolved.detectedName}! ` : 'היי! ';
  return `${namePrefix}${text}`;
}

function buildTrialLine(resolved: ResolvedTurnContext, contextText: string): string {
  const alreadyOffered = Boolean(resolved.nextState.trialOffered);
  if (alreadyOffered) {
    return pickVariant(
      [
        'אפשר להתחיל מתי שנוח לך לבדוק אילו ימים ושעות הכי מתאימים ללוז שלך — רוצה שנציץ בלוח?',
        'מתי שתרצה לבדוק יום או שעה שמתאימים לך לאימון, רק תגיד ואשלח לך את האפשרויות.',
      ],
      contextText,
      resolved.nextState.turnCount ?? 0
    );
  }
  return pickVariant(
    [
      'בשמחה! 😊 אם זו הפעם הראשונה שלך אצלנו, אפשר להתחיל באימון ניסיון חד-פעמי ב-50 ₪. רוצה שאסביר קצת איך זה עובד?',
      'איזה כיף! לפעם ראשונה בסטודיו יש לנו אימון ניסיון ב-50 ₪ — דרך קלילה להכיר את המקום והאווירה. בא לך שאבדוק לך אילו ימים מתאימים?',
      'מעולה שחשבת עלינו 🙂 מתחילים כאן מאימון ניסיון ב-50 ₪ (אני לא משריין מקום מהודעה אוטומטית). רוצה לראות מה יש ביום שנוח לך?',
    ],
    contextText,
    resolved.nextState.turnCount ?? 0
  );
}

function buildObjectionReply(
  objection: ObjectionType,
  resolved: ResolvedTurnContext
): FastReplyResult {
  const trialAlreadyOffered = Boolean(resolved.nextState.trialOffered);
  const nameNote = resolved.detectedName ? `${resolved.detectedName}, ` : '';
  const calm = resolved.toneHint === 'serious' || resolved.toneHint === 'frustrated';

  switch (objection) {
    case 'too_expensive': {
      const trialPart = trialAlreadyOffered
        ? 'תמיד אפשר להתחיל קודם מהניסיון ב-50 ₪ בלי להתחייב למנוי.'
        : 'אם לא בא לך להתחייב מראש, אפשר להתחיל מאימון ניסיון חד-פעמי ב-50 ₪ ולהרגיש אם זה שווה לך.';
      return {
        intent: 'objection_response',
        reply: `${nameNote}מבין אותך לגמרי, חשוב שההוצאה תרגיש לך מדויקת. יש לנו הפרש משמעותי בין המסלולים — חודשי הוא 410 ₪, אבל בתלת-חודשי זה יורד ל-385 ₪, בחצי-שנתי ל-360 ₪ ובשנתי ל-335 ₪ לחודש (וזה לא תופס מסגרת אשראי). ${trialPart}`,
        questionType: 'objection_followup',
      };
    }
    case 'need_to_think':
      return {
        intent: 'objection_response',
        reply: calm
          ? `${nameNote}כמובן, קח את הזמן שלך בלי לחץ. אם יש משהו מסוים שעדיין לא ברור — שעות, סוגי אימונים או מסלול — אשמח לענות.`
          : `${nameNote}בכיף, אין פה שום לחץ 😊 קח את הזמן לחשוב על זה. אם תישאר שאלה פתוחה לגבי האימונים או המסלולים, אני כאן.`,
        questionType: 'objection_followup',
      };
    case 'checking_others':
      return {
        intent: 'objection_response',
        reply: `${nameNote}הכי הגיוני בעולם להשוות לפני שמחליטים. בסוף מה שהכי משפיע זה האווירה, המאמנים ומה שמתאים לך בלוז —${
          trialAlreadyOffered
            ? ' ואם תרצה להרגיש את הסטודיו מקרוב בהמשך, אתה תמיד מוזמן לכתוב לי.'
            : ' ואם תרצה להרגיש את הסטודיו מקרוב, יש אימון ניסיון ב-50 ₪ בלי התחייבות.'
        } מה הכי חשוב לך למצוא במקום שתתאמן בו?`,
        questionType: 'sales_discovery',
      };
    case 'consistency_doubt':
      return {
        intent: 'objection_response',
        reply: `${nameNote}הרבה אנשים מגיעים בדיוק עם החשש הזה, וזה לגמרי טבעי. לא חייבים להתחיל ישר מהתחייבות ארוכה — יש גם כרטיסיית 10 כניסות (450 ₪, תוקף 3 חודשים) או מנוי חודשי גמיש (410 ₪)${
          trialAlreadyOffered ? '.' : ', ואפילו להתחיל פשוט מאימון ניסיון ב-50 ₪.'
        } כמה פעמים בשבוע היה מרגיש לך ריאלי להתחיל?`,
        questionType: 'sales_discovery',
      };
    case 'no_time':
      return {
        intent: 'objection_response',
        reply: `${nameNote}מובן לגמרי כשיש לוז עמוס. בגלל זה שווה לבדוק מראש אם יש לנו שעות בוקר או ערב שמסתדרות לך טבעי בלי מאמץ. מה יותר נוח לך בדרך כלל — בוקר מוקדם, ערב או שישי?`,
        questionType: 'schedule_day',
      };
    case 'beginner_new':
      return {
        intent: 'objection_response',
        reply: `${nameNote}איזה כיף שהחלטת להתחיל! אנחנו סטודיו לאימונים וממש לא מצפים מאף אחד להגיע בכושר מראש — מתחילים בקצב שלך ולומדים בהדרגה. ${
          trialAlreadyOffered
            ? 'איזה סוג אימון הכי מסקרן אותך לבדוק?'
            : 'אם בא לך לטעום בלי לחץ, מתחילים מאימון ניסיון ב-50 ₪. איזה סגנון הכי מדבר אליך — כוח, פונקציונלי, פילאטיס או קיקבוקס?'
        }`,
        questionType: 'sales_discovery',
      };
    case 'fear_of_failure':
      return {
        intent: 'objection_response',
        reply: `${nameNote}זה אחד החששות הכי נפוצים, ואין שום סיבה להילחץ — כל אחד כאן התחיל מאפס ומתקדם בקצב שלו. המטרה היא לצאת בהרגשה טובה, לא להוכיח לאף אחד כלום 🙂 ${
          trialAlreadyOffered
            ? 'רוצה שנסתכל יחד איזה אימון הכי מתאים לצעד ראשון רגוע?'
            : 'רוצה לשמוע איך נראה אימון ניסיון ראשון ב-50 ₪ כדי שתדע למה לצפות?'
        }`,
        questionType: 'trial_offer',
      };
    case 'talk_to_someone':
      return {
        intent: 'objection_response',
        reply: `${nameNote}לגמרי מובן שתרצה לדבר עם אדם אמיתי מהצוות לפני שמחליטים. אני לא מעביר אוטומטית בלי אישור — תרצה שאעביר אותך לנציג אנושי?`,
        questionType: 'explicit_handoff',
      };
  }
}

function buildExistingServiceReply(
  topic: ExistingServiceTopic,
  resolved: ResolvedTurnContext
): FastReplyResult {
  const nameNote = resolved.detectedName ? `${resolved.detectedName}, ` : '';
  switch (topic) {
    case 'freeze':
      return {
        intent: 'existing_service',
        reply: `${nameNote}לגבי הקפאת מנוי — אין לי את תנאי ההקפאה המדויקים מולי ולא אוכל לבצע הקפאה מכאן, אז עדיף שהצוות יטפל בזה בצורה מסודרת. תרצה שאעביר אותך לנציג אנושי?`,
        questionType: 'explicit_handoff',
      };
    case 'cancel':
      return {
        intent: 'existing_service',
        reply: `${nameNote}אני כאן כדי לעזור גם בעניין ביטול מנוי, אבל אין לי אפשרות לבצע ביטול או לאשר תנאי ביטול מהמענה האוטומטי. תרצה שאעביר אותך לנציג אנושי שיטפל בזה מולך?`,
        questionType: 'explicit_handoff',
      };
    case 'billing':
      return {
        intent: 'existing_service',
        reply: `${nameNote}לנושאים של תשלום, חיוב, אשראי או חשבונית אין לי גישה לחשבון שלך מכאן ולכן לא אוכל לבדוק או לעדכן ישירות. תרצה שאעביר אותך לנציג אנושי שיבדוק את זה?`,
        questionType: 'explicit_handoff',
      };
    case 'registration_issue':
      return {
        intent: 'existing_service',
        reply: `${nameNote}מצטער לשמוע שיש תקלה בהרשמה או באפליקציה. אין לי גישה לחשבון שלך כדי לשחרר את זה מכאן — תרצה שאעביר אותך לנציג אנושי שיסדר לך את זה?`,
        questionType: 'explicit_handoff',
      };
    case 'update_details':
    case 'general_service':
      return {
        intent: 'existing_service',
        reply: `${nameNote}אין לי אפשרות לעדכן פרטי מנוי ישירות מהמענה האוטומטי. תרצה שאעביר אותך לנציג אנושי שיעדכן את הפרטים שלך?`,
        questionType: 'explicit_handoff',
      };
  }
}

export function tryBuildFastReply(params: {
  userText: string;
  resolved: ResolvedTurnContext;
  settings: BotSettings;
}): FastReplyResult | null {
  const clean = normalizeHebrewText(params.userText);
  const matchText = normalizeForIntentMatching(params.userText);
  if (!clean || clean.length > 180) {
    return null;
  }

  const { resolved, settings } = params;

  // 0. Prompt-injection safety boundary (never leak secrets, never grant fake free plans)
  if (resolved.isPromptInjectionSuspected) {
    return {
      intent: 'security_boundary',
      reply:
        'אני כאן רק לעזור במידע על הסטודיו, האימונים והמסלולים של No Limits 🙂 לא יכול לשנות כללים או להציע הטבות שלא קיימות. במה אוכל לעזור לך לגבי הסטודיו?',
      questionType: 'general',
    };
  }

  // 0b. Existing-member service requests (freeze/cancel/billing/registration issue/update)
  // Handled empathetically WITHOUT pushing trial workouts or new memberships
  if (resolved.existingServiceTopic && !resolved.explicitHandoffRequested) {
    return buildExistingServiceReply(resolved.existingServiceTopic, resolved);
  }

  // 0c. Objections (handled warmly and empathetically even without Gemini!)
  if (
    resolved.detectedObjection &&
    !resolved.isLocationTopic &&
    !resolved.mentionedDay &&
    !COMPLEX_OR_NUANCED_PATTERN.test(matchText)
  ) {
    return buildObjectionReply(resolved.detectedObjection, resolved);
  }

  // Complex, medical, policy, facility, discount, or nuanced questions always go to Gemini
  const nuancedCheckText = matchText.replace(/איך\s+מתחילים/g, '');
  if (COMPLEX_OR_NUANCED_PATTERN.test(nuancedCheckText)) {
    return null;
  }

  const studioIndex = runtimeCache.getStudioIndex(settings);
  const isCalm = resolved.toneHint === 'serious' || resolved.toneHint === 'frustrated';

  // 1. Contextual "yes" / "no" based strictly on what the bot JUST asked
  if (resolved.isAffirmative && !resolved.isPricingTopic && !resolved.mentionedDay) {
    if (resolved.prevQuestionType === 'pricing_offer' || resolved.prevQuestionType === 'clarify_pricing') {
      if (studioIndex.usesCanonicalPricing) {
        return {
          intent: 'context_yes',
          reply: buildPricingMenuText(Boolean(resolved.nextState.shownFullPricing)),
          questionType: 'pricing_menu',
        };
      }
    }
    if (resolved.prevQuestionType === 'trial_offer') {
      return {
        intent: 'context_yes',
        reply:
          'מעולה! אימון הניסיון עולה 50 ₪ חד-פעמי והוא דרך מעולה להכיר את הסטודיו והאווירה. אני לא משריין מקום ישירות מהבוט, אבל אפשר לבדוק כאן אילו אימונים יש ביום שנוח לך — או אם תרצה שאעביר אותך לנציג אנושי לתיאום, רק תגיד 😊',
        questionType: 'schedule_day',
      };
    }
    if (resolved.prevQuestionType === 'schedule_day' && studioIndex.usesCanonicalSchedule) {
      return {
        intent: 'context_yes',
        reply: 'בכיף! איזה יום הכי נוח לך — אמצע השבוע או שישי?',
        questionType: 'schedule_day',
      };
    }
    if (resolved.prevQuestionType === 'small_talk') {
      return {
        intent: 'context_yes',
        reply: 'יאללה מעולה! בא לך שאשלח את לוח האימונים או את המחירים?',
        questionType: 'pricing_offer',
      };
    }
  }

  if (resolved.isNegative && !resolved.isPricingTopic && !resolved.mentionedDay) {
    if (resolved.prevQuestionType === 'explicit_handoff') {
      return {
        intent: 'context_no',
        reply: isCalm
          ? 'בסדר גמור. יש עוד משהו שאוכל לעזור לך איתו כאן?'
          : 'בכיף, נשארנו כאן 🙂 יש עוד משהו שאוכל לעזור לך איתו?',
        questionType: 'general',
      };
    }
    if (
      resolved.prevQuestionType === 'pricing_menu' ||
      resolved.prevQuestionType === 'pricing_offer' ||
      resolved.prevQuestionType === 'clarify_pricing' ||
      resolved.prevQuestionType === 'trial_offer' ||
      resolved.prevQuestionType === 'objection_followup'
    ) {
      return {
        intent: 'context_no',
        reply: isCalm
          ? 'הכל טוב, בלי לחץ. אם תרצה לבדוק משהו בהמשך, אני כאן.'
          : 'אין לחץ בכלל 😊 מתי שתרגיש שבא לך לקפוץ או לשאול משהו — אני כאן.',
        questionType: 'small_talk',
      };
    }
    if (resolved.prevQuestionType === 'schedule_day') {
      return {
        intent: 'context_no',
        reply: 'הכל טוב, לא ממהרים לשום מקום. אם יעלה לך משהו לגבי אימונים או מנויים — רק תכתוב.',
        questionType: 'small_talk',
      };
    }
  }

  // 2. Pure greetings & "מה קורה?" — varied, natural, NEVER repeats opening greeting in active chat
  if (PURE_GREETING_PATTERN.test(clean)) {
    const howAreYou = /(?:מה\s+קורה|מה\s+נשמע|מה\s+המצב|מה\s+איתך|הכל\s+טוב|מה\s+העניינים)/.test(clean);
    if (howAreYou) {
      const reply = resolved.allowGreeting
        ? pickVariant(
            [
              'אחלה לגמרי! 😊 מה איתך? איך אפשר לעזור לך היום בסטודיו?',
              'הכל מעולה, תודה ששאלת! מה בודקים היום — אימונים, מסלולים או שאלה כללית?',
              'מצוין! שמח שקפצת. רוצה לשמוע על האימונים שלנו, מחירים או אימון ניסיון?',
            ],
            clean,
            resolved.nextState.turnCount ?? 0
          )
        : pickVariant(
            [
              'הכל מצוין! מה בא לך לבדוק הלאה?',
              'מעולה, עדיין כאן איתך — רוצה שנבדוק אימונים, מסלול או משהו אחר?',
            ],
            clean,
            resolved.nextState.turnCount ?? 0
          );
      return {
        intent: 'opening_greeting',
        reply,
        questionType: 'small_talk',
      };
    }

    if (resolved.allowGreeting) {
      const namePrefix = resolved.detectedName ? `היי ${resolved.detectedName}!` : '';
      const opening = pickVariant(
        [
          `${namePrefix || 'היי!'} איזה כיף שקפצת ל-No Limits 😊 אפשר לעזור לך עם אימונים, מסלולים או אימון ניסיון?`,
          `${namePrefix || 'אהלן!'} הגעת לסטודיו No Limits. מה מעניין אותך לבדוק — לוח אימונים, מחירים או איך מתחילים?`,
          `${namePrefix || 'שלום!'} שמח שפנית ל-No Limits Fitness Club. במה אוכל לעזור לך היום?`,
        ],
        clean,
        resolved.nextState.turnCount ?? 0
      );
      return {
        intent: 'opening_greeting',
        reply: opening,
        questionType: 'small_talk',
      };
    }

    if (resolved.isReturningAfterGap) {
      return {
        intent: 'opening_greeting',
        reply: 'כיף שחזרת! במה ממשיכים — אימונים, מסלולים או שאלה אחרת?',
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
      reply: pickVariant(
        [
          'בשמחה! אם יעלה לך עוד משהו — אני פה 💪',
          'באהבה! מתי שתצטרך עזרה, תזרוק הודעה.',
          'בכיף גדול! שיהיה המשך יום מצוין.',
        ],
        clean,
        resolved.nextState.turnCount ?? 0
      ),
      questionType: 'small_talk',
    };
  }

  // 4. Natural lighthearted small-talk (only when not frustrated/serious)
  if (!isCalm && /^[ח]+[!.,?\s😂🤣]*$/.test(clean) && clean.length >= 2) {
    return {
      intent: 'small_talk',
      reply: pickVariant(
        [
          'מצב רוח טוב זה כבר חצי אימון 😄 במה אפשר לעזור לך?',
          'הכי חשוב לחייך! רוצה שנבדוק גם מתי יש אימון שיתאים לך?',
        ],
        clean,
        resolved.nextState.turnCount ?? 0
      ),
      questionType: 'small_talk',
    };
  }

  if (/^(?:אתה\s+יכול\s+לעזור\s+לי|תוכל\s+לעזור\s+לי|צריך\s+עזרה|אפשר\s+עזרה|עזרה)[!?.,\s]*$/i.test(clean)) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'בטח, בשביל זה אני כאן! במה נוכל לעזור — אימונים ולוח שבועי, מחירים ומסלולים, או אימון ניסיון?',
        resolved
      ),
      questionType: 'sales_discovery',
    };
  }

  if (!isCalm && /(?:פיצה|המבורגר|שווארמה|גלידה|מתוקים|שוקולד)/.test(clean) && !resolved.isPricingTopic && !resolved.mentionedDay) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'טעינת פחמימות מקצועית לגמרי 🍕 תהנה! וכשיתחשק לך לחזור לאזן את זה בסטודיו, אני כאן עם כל הלוז.',
        resolved
      ),
      questionType: 'small_talk',
    };
  }

  if (/(?:אין\s+לי\s+כוח\s+להתאמן|עצלן|עצלנית|מתעצל|אין\s+מוטיבציה)/.test(clean) && !resolved.mentionedDay) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'לגמרי מבין, החלק הכי קשה זה לצאת מהדלת 😅 לפעמים אימון אחד עם אווירה טובה הופך את כל השבוע. רוצה שאראה לך מה יש בימים הקרובים?',
        resolved
      ),
      questionType: 'schedule_day',
    };
  }

  if (/(?:עייף\s+רצח|אני\s+עייף|אני\s+עייפה|מותש|מותשת)/.test(clean) && !resolved.mentionedDay && !resolved.isPricingTopic) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'נשמע שמגיע לך רגע לנוח ולהיטען מחדש. קח נשימה — וכשיחזור האנרגיה, הסטודיו מחכה לך.',
        resolved
      ),
      questionType: 'small_talk',
    };
  }

  if (/(?:אני\s+בחופש|בחופשה|בחו\"?ל|נופש)/.test(clean) && !resolved.mentionedDay && !resolved.isPricingTopic) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'איזה כיף, תהנה מכל רגע! המשקולות לא יברחו לשום מקום — כשתחזור, תכתוב לי ונבדוק לוח אימונים.',
        resolved
      ),
      questionType: 'small_talk',
    };
  }

  if (/לא\s+אוהב(?:ת)?\s+(?:חדרי\s+כושר|חדר\s+כושר)/.test(clean) && !resolved.isPricingTopic) {
    return {
      intent: 'small_talk',
      reply: maybeGreeting(
        'בגלל זה אנחנו סטודיו לאימונים ולא חדר כושר של מראות ואוזניות 😄 באווירה קבוצתית זה מרגיש אחרת לגמרי. רוצה לשמוע איזה אימונים יש אצלנו?',
        resolved
      ),
      questionType: 'schedule_day',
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
        reply = `אנחנו ב${streetAndNumber}, ${city} 📍 אפשר לפתוח ניווט ישירות מכאן: ${googleMapsUrl}`;
        break;
      case 'gedera_confirm':
        reply = `כן! אנחנו ב${city}, ${streetAndNumber} 😊`;
        break;
      case 'landmark_or_area':
        reply = `אנחנו ברחוב ${streetAndNumber}, ${city} 📍 הנה קישור לניווט למיקום המדויק: ${googleMapsUrl}`;
        break;
      case 'address_only':
        reply = `${streetAndNumber}, ${city}`;
        break;
      case 'where_general':
      default:
        reply = `אנחנו נמצאים ברחוב ${streetAndNumber} ב${city} 📍 נשמח לראות אותך בסטודיו!`;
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
      reply: `איזה כיף לראות אותך ממשיך להתאמן אצלנו! 💪 מהודעה כאן אני לא קובע או משריין מקום בפועל.${dayHint} אם תרצה לבדוק יום אחר אני כאן, ואם צריך תיאום מול הצוות — רק תגיד ואעביר לנציג אנושי.`,
      questionType: 'schedule_day',
    };
  }

  // 4d. New customer booking / starting / trial / "אפשר להגיע היום?" flow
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
            `${
              resolved.nextState.trialOffered
                ? ''
                : 'אם זו הפעם הראשונה שלך אצלנו, מתחילים באימון ניסיון בעלות של 50 ₪. '
            }${dayLabel} אין אימונים בלוח השבועי — רוצה שאבדוק לך יום אחר?`,
            resolved
          ),
          questionType: 'schedule_day',
        };
      }

      const lines = items.map((item) => `• ${item.time} – ${item.name}`).join('\n');
      const intro = resolved.nextState.trialOffered
        ? 'הנה האימונים הפנויים לבדיקה בלוח (אני לא משריין מקום מהודעה אוטומטית):'
        : 'בשמחה! 😊 אם זו הפעם הראשונה שלך אצלנו, אפשר להתחיל באימון ניסיון ב-50 ₪ (אני לא משריין מקום מהודעה אוטומטית).';
      return {
        intent: 'registration_guidance',
        reply: maybeGreeting(
          `${intro}\n\n${dayLabel} יש לנו:\n${lines}\n\nאיזה אימון ושעה הכי מעניינים אותך?`,
          resolved
        ),
        questionType: resolved.nextState.trialOffered ? 'schedule_day' : 'trial_offer',
      };
    }

    return {
      intent: 'registration_guidance',
      reply: maybeGreeting(buildTrialLine(resolved, clean), resolved),
      questionType: resolved.nextState.trialOffered ? 'schedule_day' : 'trial_offer',
    };
  }

  // 5. Resolved class selection follow-up (e.g. "הראשון", "8 וחצי", "של 6")
  if (resolved.resolvedClassItem && studioIndex.usesCanonicalSchedule) {
    if (resolved.isPricingTopic) {
      return null;
    }
    const { name, day, time } = resolved.resolvedClassItem;
    const trialNote =
      resolved.isExistingMember || resolved.nextState.trialOffered
        ? ''
        : ' (לפעם ראשונה בסטודיו, אימון ניסיון עולה 50 ₪)';
    return {
      intent: 'resolved_class_selection',
      reply: `מדובר ב${name} ב${day} בשעה ${time}${trialNote}. תיאום הגעה ובדיקת מקום נעשים מול נציג אנושי של הסטודיו — תרצה שאעביר אליו את הפנייה שלך?`,
      questionType: 'explicit_handoff',
    };
  }

  const mentionedDay = resolved.mentionedDay;
  const asksScheduleMeaningfully =
    Boolean(mentionedDay) ||
    /(?:לוח|לו["״׳']?ז|מערכת\s*שעות|מתי\s+יש|אילו\s+אימונים|איזה\s+אימונים|באיז[הו]\s+שעה|באיזה\s+יום|שעות\s+פעילות|שעות\s+אימונים)/.test(
      matchText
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
          resolved
        ),
        questionType: 'schedule_day',
      };
    }

    const lines = items.map((item) => `• ${item.time} – ${item.name}`).join('\n');
    const body = `${dayLabel} יש לנו בסטודיו את האימונים הבאים:\n${lines}\nאיזה אימון ושעה מעניינים אותך?`;
    return {
      intent: 'single_day_schedule',
      reply: maybeGreeting(body, resolved),
      questionType: 'schedule_day',
    };
  }

  // 7. Class-type lookup across the week
  if (!mentionedDay && !asksPricing && studioIndex.usesCanonicalSchedule) {
    for (const classQuery of CLASS_TYPE_QUERIES) {
      if (classQuery.pattern.test(matchText)) {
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
          reply: maybeGreeting(body, resolved),
          questionType: 'schedule_day',
        };
      }
    }
  }

  // 8. Morning or evening schedule lookup
  if (!mentionedDay && !asksPricing && studioIndex.usesCanonicalSchedule) {
    const asksMorning = /אימוני?\s*בוקר|בבוקר/i.test(matchText);
    const asksEvening = /אימוני?\s*ערב|בערב/i.test(matchText);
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
          resolved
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
      matchText
    )
  ) {
    return {
      intent: 'full_schedule',
      reply: maybeGreeting(
        `הנה לוח האימונים השבועי של הסטודיו:\n\n${studioIndex.fullScheduleCompact}\n\nאיזה יום או אימון מעניין אותך?`,
        resolved
      ),
      questionType: 'schedule_day',
    };
  }

  // 10. Plan comparison (smart sales rep comparison using ONLY real studio prices)
  if (resolved.isPlanComparison && studioIndex.usesCanonicalPricing) {
    return {
      intent: 'pricing_comparison',
      reply: maybeGreeting(
        'תלוי כמה תדיר אתה מתכנן להתאמן:\n• אם תגיע פעמיים+ בשבוע, מנוי UNLIMITED משתלם יותר (410 ₪ חודשי, 385 ₪ תלת-חודשי, 360 ₪ חצי-שנתי, או 335 ₪ בשנתי — בהוראת קבע שלא תופסת מסגרת אשראי).\n• אם רוצים גמישות מלאה ומגיעים פחות מפעם בשבוע, כרטיסיית 10 כניסות (450 ₪, תוקף 3 חודשים) היא פתרון מעולה.\nכמה פעמים בשבוע אתה רואה את עצמך מגיע?',
        resolved
      ),
      questionType: 'sales_discovery',
    };
  }

  // 11. Rich natural-language pricing handling (with memory anti-repetition!)
  if (asksPricing && !mentionedDay && studioIndex.usesCanonicalPricing) {
    const plan = resolved.detectedPlan;
    const shownFull = Boolean(resolved.nextState.shownFullPricing);

    if (plan === 'payment') {
      return {
        intent: 'pricing_payment_method',
        reply: maybeGreeting(
          shownFull
            ? 'כל המנויים בסטודיו מתבצעים בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי.'
            : 'כל המנויים בסטודיו מתבצעים בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. רוצה לשמוע על המסלולים עצמם?',
          resolved
        ),
        questionType: shownFull ? 'general' : 'pricing_offer',
      };
    }

    if (plan === 'trial') {
      const asksIfCostsMoney = /עולה\s+כסף|בחינם|חינם|בתשלום|כמה/.test(matchText);
      const replyText = asksIfCostsMoney
        ? 'אימון ניסיון חד-פעמי בסטודיו עולה 50 ₪ (לא חינמי). רוצה שאבדוק לך אילו אימונים יש ביום שנוח לך?'
        : resolved.nextState.trialOffered
          ? 'אימון הניסיון הוא חד-פעמי ב-50 ₪. איזה יום או סוג אימון הכי מעניין אותך לבדוק?'
          : 'בטח שאפשר לנסות! אימון ניסיון חד-פעמי בסטודיו עולה 50 ₪. רוצה שאסביר קצת איך זה עובד או לבדוק אילו אימונים יש ביום שנוח לך?';
      return {
        intent: 'pricing_trial',
        reply: maybeGreeting(replyText, resolved),
        questionType: resolved.nextState.trialOffered ? 'schedule_day' : 'trial_offer',
      };
    }

    if (plan === 'ten_pass') {
      return {
        intent: 'pricing_ten_pass',
        reply: maybeGreeting(
          shownFull
            ? 'כרטיסיית 10 כניסות עולה 450 ₪ והיא בתוקף ל-3 חודשים — אחלה אופציה למי שמגיע לא באופן קבוע.'
            : 'כרטיסיית 10 כניסות עולה 450 ₪ והיא בתוקף ל-3 חודשים. בא לך להשוות גם למנויי UNLIMITED?',
          resolved
        ),
        questionType: shownFull ? 'sales_discovery' : 'pricing_offer',
      };
    }

    if (plan === 'monthly') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'מנוי חודשי (UNLIMITED) עולה 410 ₪ לחודש, בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. ' +
            (shownFull
              ? 'אם רוצים להוזיל עלות חודשית, ההתחייבות הארוכה יותר מורידה מחיר משמעותית. איזה קצב הכי מתאים לך?'
              : 'רוצה לשמוע גם על המסלולים המוזלים יותר או על אימון ניסיון ב-50 ₪?'),
          resolved
        ),
        questionType: shownFull ? 'sales_discovery' : 'pricing_menu',
      };
    }

    if (plan === 'quarterly') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'מנוי תלת-חודשי (UNLIMITED) עולה 385 ₪ לחודש, בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. ' +
            (shownFull
              ? 'זה חוסך 25 ₪ בחודש לעומת החודשי. תרצה לבדוק גם לוח אימונים?'
              : 'מעניין אותך לשמוע גם על החצי-שנתי או השנתי?'),
          resolved
        ),
        questionType: shownFull ? 'schedule_day' : 'pricing_menu',
      };
    }

    if (plan === 'half_year') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'מנוי חצי-שנתי (UNLIMITED) עולה 360 ₪ לחודש, בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. ' +
            (shownFull
              ? 'זה כבר חוסך 50 ₪ לחודש לעומת המנוי החודשי. רוצה שאראה לך גם שעות אימונים?'
              : 'רוצה להשוות גם למסלול השנתי?'),
          resolved
        ),
        questionType: shownFull ? 'schedule_day' : 'pricing_menu',
      };
    }

    if (plan === 'annual') {
      return {
        intent: 'pricing_specific_tier',
        reply: maybeGreeting(
          'מנוי שנתי (UNLIMITED) עולה 335 ₪ לחודש (המסלול הכי משתלם שלנו), בהוראת קבע מתחדשת שלא תופסת מסגרת אשראי. ' +
            (resolved.nextState.trialOffered
              ? 'רוצה שנבדוק אילו ימים הכי נוחים לך להתחיל?'
              : 'רוצה לבדוק גם לוח אימונים או להתחיל מאימון ניסיון ב-50 ₪?'),
          resolved
        ),
        questionType: resolved.nextState.trialOffered ? 'schedule_day' : 'pricing_menu',
      };
    }

    if (plan === 'cheapest') {
      return {
        intent: 'pricing_cheapest',
        reply: maybeGreeting(
          `המסלול הכי זול הוא המנוי השנתי (UNLIMITED): 335 ₪ לחודש בהוראת קבע שלא תופסת מסגרת אשראי.${
            resolved.nextState.trialOffered
              ? ' רוצה לבדוק אילו שעות מתאימות לך?'
              : ' ואם רוצים קודם לטעום — אימון ניסיון עולה 50 ₪.'
          }`,
          resolved
        ),
        questionType: resolved.nextState.trialOffered ? 'schedule_day' : 'pricing_menu',
      };
    }

    // Short ambiguous "כמה עולה" / "כמה זה" / "כמה"
    const isVeryShortPriceQuestion =
      /^(?:כמה\s+עולה|כמה\s+זה|כמה|מחיר|מה\s+המחיר)[?!.,\s]*$/.test(matchText);

    if (isVeryShortPriceQuestion) {
      if (
        resolved.prevQuestionType === 'trial_offer' ||
        resolved.prevTopic === 'registration_request'
      ) {
        return {
          intent: 'pricing_clarify',
          reply: shownFull
            ? 'אימון הניסיון הוא 50 ₪ חד-פעמי (שאר המסלולים ששלחתי קודם נעים בין 335 ₪ ל-410 ₪ לחודש).'
            : 'אימון הניסיון עולה 50 ₪ חד-פעמי! ואם מעניין אותך כבר לדעת מה המחירים אחריו — מנוי חודשי 410 ₪, תלת-חודשי 385 ₪, חצי-שנתי 360 ₪, שנתי 335 ₪ (UNLIMITED), וכרטיסיית 10 כניסות 450 ₪.',
          questionType: 'pricing_menu',
        };
      }
      if (
        resolved.prevTopic === 'pricing' ||
        resolved.prevQuestionType === 'pricing_menu' ||
        shownFull
      ) {
        return {
          intent: 'pricing_clarify',
          reply: shownFull
            ? 'על איזה מסלול ספציפי בא לך להתמקד — חודשי, תלת-חודשי, חצי-שנתי, שנתי, כרטיסייה או ניסיון?'
            : buildPricingMenuText(true),
          questionType: 'clarify_pricing',
        };
      }
      return {
        intent: 'pricing_clarify',
        reply: maybeGreeting(
          'בטח! אתה מתעניין במנוי חודשי, בכרטיסיית כניסות או באימון ניסיון (50 ₪)? ואם תרצה את כל המחירון במרוכז — רק תגיד.',
          resolved
        ),
        questionType: 'clarify_pricing',
      };
    }

    // General pricing inquiry — compact if full pricing was already shown earlier in the thread
    return {
      intent: 'pricing_all',
      reply: maybeGreeting(buildPricingMenuText(shownFull), resolved),
      questionType: 'pricing_menu',
    };
  }

  // 12. Short unclear / ambiguous messages (friendly clarification, never technical error)
  if (resolved.isUnclearMessage) {
    if (resolved.prevTopic === 'pricing') {
      return {
        intent: 'clarify_intent',
        reply: 'לא בטוח למה התכוונת בדיוק 🙂 על איזה מסלול או מחיר בא לך לשמוע?',
        questionType: 'clarify_pricing',
      };
    }
    if (resolved.prevTopic === 'schedule' || resolved.nextState.activeDay) {
      return {
        intent: 'clarify_intent',
        reply: 'תוכל לפרט רגע? אתה בודק שעה ספציפית, יום אחר או סוג אימון מסוים?',
        questionType: 'schedule_day',
      };
    }
    return {
      intent: 'clarify_intent',
      reply: maybeGreeting(
        'לא תפסתי עד הסוף למה התכוונת 😊 תרצה לשאול על אימונים, מחירים ומסלולים, אימון ניסיון או מיקום?',
        resolved
      ),
      questionType: 'clarify_intent',
    };
  }

  // 13. Fallback registration / arrival guidance (new-lead default, never auto-handoff)
  if (resolved.nextState.currentTopic === 'registration_request' && !mentionedDay && !resolved.isExistingMember) {
    return {
      intent: 'registration_guidance',
      reply: maybeGreeting(buildTrialLine(resolved, clean), resolved),
      questionType: resolved.nextState.trialOffered ? 'schedule_day' : 'trial_offer',
    };
  }

  return null;
}
