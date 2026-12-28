import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { sanitizeLogText } from './decisionEngine.ts';
import {
  hashCustomerRef,
  isAutonomyPersistenceMigrated,
  sanitizePersistenceText,
} from './persistenceRecovery.ts';

// ---------------------------------------------------------------------------
// Schema version (EXPLICIT migration only — NEVER auto-runs on live DB!)
// ---------------------------------------------------------------------------

export const BI_SCHEMA_VERSION = 1;

export type DataOrigin = 'production' | 'test' | 'simulated';

// ---------------------------------------------------------------------------
// PART 1 — Customer Motivation Intelligence
// ---------------------------------------------------------------------------

export type MotivationGoalCategory =
  | 'weight_loss'
  | 'toning'
  | 'muscle_gain'
  | 'strength'
  | 'general_fitness'
  | 'endurance'
  | 'return_to_fitness'
  | 'beginner_start'
  | 'routine_consistency'
  | 'sport_prep'
  | 'social_framework'
  | 'general_wellbeing'
  | 'other'
  | 'unknown';

export const MOTIVATION_GOAL_LABELS_HE: Readonly<Record<MotivationGoalCategory, string>> = {
  weight_loss: 'ירידה במשקל',
  toning: 'חיטוב',
  muscle_gain: 'עלייה במסת שריר',
  strength: 'שיפור כוח',
  general_fitness: 'שיפור כושר כללי',
  endurance: 'שיפור סיבולת',
  return_to_fitness: 'חזרה לכושר',
  beginner_start: 'התחלת אימונים מאפס',
  routine_consistency: 'שמירה על שגרה',
  sport_prep: 'הכנה למטרה ספורטיבית',
  social_framework: 'מסגרת חברתית',
  general_wellbeing: 'שיפור הרגשה כללית',
  other: 'מטרה אחרת',
  unknown: 'מטרה לא ידועה',
};

export interface DetectedSignalItem<TCat extends string = string> {
  category: TCat;
  confidence: number; // 0..1
  evidence: string; // sanitized short snippet
  source_message_id: string | null;
  first_detected_at: string;
  last_confirmed_at: string;
  status: 'confirmed' | 'inferred' | 'unknown';
}

export interface MotivationSignalsMap {
  joiningGoal: boolean;
  reasonStartedSearching: boolean;
  desiredOutcome: boolean;
  whatMattersInStudio: boolean;
  studioExpectations: boolean;
  whyNow: boolean;
  horizon: 'short_term' | 'long_term' | 'unknown';
  experienceLevel: 'beginner' | 'returning' | 'experienced' | 'unknown';
  wantsFixedRoutine: boolean;
  wantsFlexibleHours: boolean;
  arrivedByRecommendation: boolean;
  arrivedByAdvertisement: boolean;
  locationPriority: boolean;
  pricePriority: boolean;
  atmosphereTeamPriority: boolean;
  hasHesitations: boolean;
  comparingMultipleStudios: boolean;
  trainingFormatPreference: 'personal' | 'group' | 'unknown';
  hasSpecificTarget: boolean;
  undecidedWhatSeeking: boolean;
}

export interface CustomerMotivationProfile {
  primaryGoal: DetectedSignalItem<MotivationGoalCategory>;
  goals: DetectedSignalItem<MotivationGoalCategory>[];
  signals: MotivationSignalsMap;
  desiredOutcome: string | null;
  expectations: string[];
  whyNow: string | null;
  hesitations: string[];
  contradictions: string[];
  sensitiveMedicalMentionedExplicitly: boolean;
  disclaimerHe: string;
}

export interface BiMessageInput {
  id?: string | null;
  direction: 'inbound' | 'outbound';
  senderType?: 'trainee' | 'bot' | 'trainer';
  content: string;
  createdAt: string;
}

const GOAL_PATTERNS: Array<{
  category: MotivationGoalCategory;
  regex: RegExp;
  status: 'confirmed' | 'inferred';
  confidence: number;
}> = [
  { category: 'weight_loss', regex: /(?:לרדת\s+במשקל|ירידה\s+במשקל|להרזות|להוריד\s+(?:במשקל|קילו|ק"ג|שומן)|שריפת\s+שומן)/i, status: 'confirmed', confidence: 0.94 },
  { category: 'toning', regex: /(?:חיטוב|להתחטב|להצר\s+היקפים|גוף\s+חטוב|לחטב)/i, status: 'confirmed', confidence: 0.92 },
  { category: 'muscle_gain', regex: /(?:עלייה\s+במסת\s+שריר|מסת\s+שריר|לבנות\s+שריר|בניית\s+שריר|להגדיל\s+שריר|נפח\s+שריר|היפרטרופיה)/i, status: 'confirmed', confidence: 0.93 },
  { category: 'strength', regex: /(?:לשפר\s+כוח|שיפור\s+כוח|להתחזק|להיות\s+חזק(?:ה)?|אימוני\s+כוח)/i, status: 'confirmed', confidence: 0.88 },
  { category: 'endurance', regex: /(?:סיבולת|כושר\s+אירובי|לא\s+להתנשף|נשימה\s+באימון|לשפר\s+קרדיו|אירובי)/i, status: 'confirmed', confidence: 0.88 },
  { category: 'return_to_fitness', regex: /(?:לחזור\s+לכושר|חזרה\s+לכושר|חוזר(?:ת)?\s+להתאמן|לא\s+התאמנתי\s+(?:המון\s+)?זמן|אחרי\s+הפסקה|הפסקתי\s+להתאמן|חוזר(?:ת)?\s+מאפס)/i, status: 'confirmed', confidence: 0.9 },
  { category: 'beginner_start', regex: /(?:מתחיל(?:ה)?\s+מאפס|אף\s+פעם\s+לא\s+התאמנתי|חדש(?:ה)?\s+לגמרי\s+באימונים|ללא\s+ניסיון\s+קודם|בלי\s+ניסיון\s+בכושר)/i, status: 'confirmed', confidence: 0.91 },
  { category: 'routine_consistency', regex: /(?:שגרה|מסגרת\s+קבועה|להתמיד|שמירה\s+על\s+שגרה|להכניס\s+ספורט\s+ללוז|קביעות)/i, status: 'confirmed', confidence: 0.85 },
  { category: 'sport_prep', regex: /(?:הכנה\s+ל(?:מרתון|תחרות|צבא|גיבוש|מירוץ|חצי\s+מרתון|אירוע\s+ספורט)|יעד\s+ספורטיבי)/i, status: 'confirmed', confidence: 0.93 },
  { category: 'social_framework', regex: /(?:להכיר\s+אנשים|מסגרת\s+חברתית|להתאמן\s+עם\s+(?:אנשים|חברה|קבוצה)|קהילה|ביחד)/i, status: 'inferred', confidence: 0.72 },
  { category: 'general_wellbeing', regex: /(?:להרגיש\s+(?:טוב|יותר\s+טוב)|אנרגיה|בריאות\s+כללית|לשחרר\s+לחץ|מצב\s+רוח|הרגשה\s+כללית|להירגע)/i, status: 'confirmed', confidence: 0.82 },
  { category: 'general_fitness', regex: /(?:כושר\s+כללי|להיכנס\s+לכושר|לשפר\s+כושר|סתם\s+לזוז|פעילות\s+גופנית)/i, status: 'confirmed', confidence: 0.84 },
];

// Sarcasm detector for price / enthusiasm phrases in Hebrew
const SARCASM_PRICE_RE = /(?:כן\s+בטח.*זול|ממש\s+זול|איזה\s+מציאה.*🙄|פחח.*מחיר|בדיחה.*מחיר|חינם\s+לגמרי)/i;
const SENSITIVE_MEDICAL_RE = /(?:סוכרת|לחץ\s+דם|דיכאון|חרדה\s+רפואית|הריון|אחרי\s+לידה|פריצת\s+דיסק|ניתוח|פציעה|כאבי\s+גב\s+כרוניים|תרופות|מחלה|שיקום\s+רפואי)/i;
const NEGATED_GOAL_RE = /(?:לא\s+(?:מחפש(?:ת)?|רוצה|בשביל)\s+(?:לרדת\s+במשקל|חיטוב|מסת\s+שריר|להרזות))/i;

function makeUnknownItem<TCat extends string>(cat: TCat, ts: string): DetectedSignalItem<TCat> {
  return {
    category: cat,
    confidence: 0,
    evidence: '',
    source_message_id: null,
    first_detected_at: ts,
    last_confirmed_at: ts,
    status: 'unknown',
  };
}

function safeSnippet(raw: string, maxLen = 110): string {
  return sanitizePersistenceText(raw, maxLen);
}

/**
 * Extracts explicit Customer Motivation signals strictly from customer inbound messages.
 * NEVER infers sensitive medical/personal goals unless explicitly stated.
 * Clearly separates confirmed vs inferred vs unknown facts.
 */
export function extractCustomerMotivation(messages: BiMessageInput[]): CustomerMotivationProfile {
  const inbound = messages.filter((m) => m.direction === 'inbound' && m.content.trim().length > 0);
  const fallbackTs = messages[0]?.createdAt ?? new Date().toISOString();

  const goalMap = new Map<MotivationGoalCategory, DetectedSignalItem<MotivationGoalCategory>>();
  const expectations: string[] = [];
  const hesitations: string[] = [];
  const contradictions: string[] = [];
  let desiredOutcome: string | null = null;
  let whyNow: string | null = null;
  let sensitiveMedicalMentionedExplicitly = false;

  const signals: MotivationSignalsMap = {
    joiningGoal: false,
    reasonStartedSearching: false,
    desiredOutcome: false,
    whatMattersInStudio: false,
    studioExpectations: false,
    whyNow: false,
    horizon: 'unknown',
    experienceLevel: 'unknown',
    wantsFixedRoutine: false,
    wantsFlexibleHours: false,
    arrivedByRecommendation: false,
    arrivedByAdvertisement: false,
    locationPriority: false,
    pricePriority: false,
    atmosphereTeamPriority: false,
    hasHesitations: false,
    comparingMultipleStudios: false,
    trainingFormatPreference: 'unknown',
    hasSpecificTarget: false,
    undecidedWhatSeeking: false,
  };

  let sawWeightLoss = false;
  let sawMuscleOrBulk = false;
  let sawGroupPref = false;
  let sawPersonalPref = false;
  let sawShortTerm = false;
  let sawLongTerm = false;

  for (const msg of inbound) {
    const clean = sanitizePersistenceText(msg.content, 400);
    if (!clean) continue;
    const msgId = msg.id ?? null;
    const ts = msg.createdAt || fallbackTs;

    if (SENSITIVE_MEDICAL_RE.test(clean)) {
      sensitiveMedicalMentionedExplicitly = true;
    }

    // Negation guard: avoid recording explicitly negated goal as active goal
    const negatedWeight = /לא\s+(?:מחפש(?:ת)?|רוצה|בשביל)\s+(?:לרדת\s+במשקל|להרזות|ירידה\s+במשקל)/i.test(clean);
    const negatedMuscle = /לא\s+(?:מחפש(?:ת)?|רוצה|בשביל)\s+(?:מסת\s+שריר|לבנות\s+שריר|להתנפח)/i.test(clean);

    for (const pat of GOAL_PATTERNS) {
      if (pat.category === 'weight_loss' && negatedWeight) continue;
      if (pat.category === 'muscle_gain' && negatedMuscle) continue;
      if (pat.regex.test(clean)) {
        const existing = goalMap.get(pat.category);
        if (existing) {
          existing.last_confirmed_at = ts;
          existing.status = pat.status === 'confirmed' ? 'confirmed' : existing.status;
          existing.confidence = Math.max(existing.confidence, pat.confidence);
        } else {
          goalMap.set(pat.category, {
            category: pat.category,
            confidence: pat.confidence,
            evidence: safeSnippet(clean),
            source_message_id: msgId,
            first_detected_at: ts,
            last_confirmed_at: ts,
            status: pat.status,
          });
        }
        signals.joiningGoal = true;
        if (pat.category === 'weight_loss') sawWeightLoss = true;
        if (pat.category === 'muscle_gain') sawMuscleOrBulk = true;
        if (pat.category === 'beginner_start' && signals.experienceLevel === 'unknown') {
          signals.experienceLevel = 'beginner';
        }
        if (pat.category === 'return_to_fitness') {
          signals.experienceLevel = 'returning';
        }
      }
    }

    // Desired outcome & explicit numeric/event target
    const targetMatch = clean.match(/(?:להוריד\s+\d+\s*(?:קילו|ק"ג)|תוך\s+\d+\s*(?:שבועות|חודשים)|עד\s+(?:הקיץ|החתונה|יומולדת|חופשה|טיול))/i);
    if (targetMatch) {
      signals.hasSpecificTarget = true;
      signals.desiredOutcome = true;
      desiredOutcome = desiredOutcome ?? safeSnippet(targetMatch[0]);
    }
    if (/(?:התוצאה\s+ש|רוצה\s+להגיע\s+ל|חשוב\s+לי\s+להשיג|המטרה\s+שלי)/i.test(clean)) {
      signals.desiredOutcome = true;
      if (!desiredOutcome) desiredOutcome = safeSnippet(clean);
    }

    // Why now / reason started searching
    if (/(?:אחרי\s+תקופה|עכשיו\s+החלטתי|לקראת\s+(?:הקיץ|חתונה|חופשה)|התחלתי\s+לחפש\s+(?:בגלל|כי|אחרי)|נמאס\s+לי\s+לשבת|רוצה\s+לשנות)/i.test(clean)) {
      signals.whyNow = true;
      signals.reasonStartedSearching = true;
      whyNow = whyNow ?? safeSnippet(clean);
    }

    // Horizon (short vs long term)
    if (/(?:חודש\s+אחד|תקופה\s+קצרה|זמני|רק\s+לפני|חד\s+פעמי|כרטיסיי?ה)/i.test(clean)) {
      sawShortTerm = true;
      signals.horizon = 'short_term';
    }
    if (/(?:לטווח\s+ארוך|לכל\s+השנה|מנוי\s+שנתי|קבוע|הרגל\s+חיים|לאורך\s+זמן)/i.test(clean)) {
      sawLongTerm = true;
      signals.horizon = 'long_term';
    }

    // Routine & schedule flexibility
    if (/(?:מסגרת\s+קבועה|שעות\s+קבועות|ימים\s+קבועים|שגרה\s+קבועה)/i.test(clean)) {
      signals.wantsFixedRoutine = true;
      signals.whatMattersInStudio = true;
      expectations.push('מסגרת קבועה');
    }
    if (/(?:גמיש(?:ות)?|בשעות\s+שנוח|ערב|בוקר\s+מוקדם|אין\s+לי\s+זמן\s+קבוע|משתנה|משמרות|חלונות\s+זמן)/i.test(clean)) {
      signals.wantsFlexibleHours = true;
      signals.whatMattersInStudio = true;
      expectations.push('גמישות בשעות');
    }

    // Arrival signals (recommendation / ad)
    if (/(?:חבר(?:ה)?\s+(?:שלי\s+)?המליצ(?:ו|ה)?|המלצה|סיפרו\s+לי|שמעתי\s+(?:עליכם\s+)?מ(?:חבר|חברה|מישהו|אחותי|אחי))/i.test(clean)) {
      signals.arrivedByRecommendation = true;
      signals.reasonStartedSearching = true;
    }
    if (/(?:ראיתי\s+(?:פרסום|מודעה|ספונסרד)|מהפרסום|ממודעה|קמפיין)/i.test(clean)) {
      signals.arrivedByAdvertisement = true;
      signals.reasonStartedSearching = true;
    }

    // Studio priorities
    if (/(?:קרוב\s+לבית|ליד\s+העבודה|מרחק|מיקום|בגדרה|קל\s+להגיע|חניה)/i.test(clean)) {
      signals.locationPriority = true;
      signals.whatMattersInStudio = true;
    }
    if (/(?:מחיר|עלות|כמה\s+עולה|תקציב|יקר|זול|משתלם|הנחה)/i.test(clean) && !SARCASM_PRICE_RE.test(clean)) {
      signals.pricePriority = true;
      signals.whatMattersInStudio = true;
    } else if (SARCASM_PRICE_RE.test(clean)) {
      signals.hasHesitations = true;
      hesitations.push('ציניות/חשש ממחיר');
    }
    if (/(?:אווירה|צוות|מאמנים|מאמנת|יחס\s+אישי|מקצועי(?:ים|ות)|אנרגיה\s+טובה|נקי|אינטימי|קטן)/i.test(clean)) {
      signals.atmosphereTeamPriority = true;
      signals.studioExpectations = true;
      signals.whatMattersInStudio = true;
      expectations.push('אווירה וצוות מקצועי');
    }

    // Comparing competitors & hesitations
    if (/(?:בודק(?:ת)?\s+(?:עוד\s+)?מקומות|מתלבט(?:ת)?\s+בין|משווה\s+ל|מקום\s+אחר|סטודיו\s+אחר|חדר\s+כושר\s+אחר)/i.test(clean)) {
      signals.comparingMultipleStudios = true;
      signals.hasHesitations = true;
      hesitations.push('השוואה מול מקומות אחרים');
    }
    if (/(?:מפחד(?:ת)?|חושש(?:ת)?|לא\s+בטוח(?:ה)?|מתלבט(?:ת)?|פוחד(?:ת)?|קשה\s+לי\s+להתחייב|אולי\s+לא\s+אתמיד|יקר\s+לי)/i.test(clean)) {
      signals.hasHesitations = true;
      hesitations.push(safeSnippet(clean, 80));
    }

    // Experience level
    if (/(?:מתאמנ(?:ת)?\s+כבר\s+שנים|מנוסה|התאמנתי\s+הרבה|בכושר\s+טוב)/i.test(clean)) {
      signals.experienceLevel = 'experienced';
    }

    // Training format preference
    if (/(?:אימון\s+אישי|אחד\s+על\s+אחד|פרטי|מאמן\s+אישי)/i.test(clean)) {
      sawPersonalPref = true;
      signals.trainingFormatPreference = 'personal';
    }
    if (/(?:קבוצת(?:י|ית)|בקבוצה|אימוני\s+קבוצה|שיעורים\s+קבוצתיים|סטודיו\s+קבוצתי)/i.test(clean)) {
      sawGroupPref = true;
      signals.trainingFormatPreference = 'group';
    }

    // Undecided
    if (/(?:לא\s+יודע(?:ת)?\s+מה\s+(?:אני\s+)?מחפש|עוד\s+לא\s+בטוח(?:ה)?\s+איזה\s+אימון|לא\s+מבין(?:ה)?\s+בזה|תמליצו\s+לי\s+כי\s+אני\s+לא\s+יודע)/i.test(clean)) {
      signals.undecidedWhatSeeking = true;
    }

    // Unused regex guard check kept for negative-only statements
    if (NEGATED_GOAL_RE.test(clean) && goalMap.size === 0) {
      // Explicitly stated what they do NOT want — never invent another goal
    }
  }

  // Contradiction detection (never silently pick one!)
  if (sawShortTerm && sawLongTerm) {
    contradictions.push('הלקוח ציין גם העדפה לטווח קצר וגם לטווח ארוך.');
  }
  if (sawPersonalPref && sawGroupPref) {
    contradictions.push('הלקוח ציין גם עניין באימון אישי וגם במסגרת קבוצתית.');
  }
  if (sawWeightLoss && sawMuscleOrBulk) {
    contradictions.push('הלקוח ציין במקביל גם ירידה במשקל וגם עלייה במסת שריר (יעדים הדורשים תיאום מקצועי).');
  }

  const goals = Array.from(goalMap.values()).sort((a, b) => b.confidence - a.confidence);
  const primaryGoal = goals.length > 0 ? goals[0] : makeUnknownItem<MotivationGoalCategory>('unknown', fallbackTs);

  return {
    primaryGoal,
    goals: goals.length > 0 ? goals : [primaryGoal],
    signals,
    desiredOutcome,
    expectations: Array.from(new Set(expectations)),
    whyNow,
    hesitations: Array.from(new Set(hesitations)).slice(0, 8),
    contradictions,
    sensitiveMedicalMentionedExplicitly,
    disclaimerHe:
      'זיהוי המניעים מבוסס אך ורק על אמירות מפורשות בשיחה (confirmed/inferred/unknown). המערכת אינה מסיקה מידע רפואי או אישי רגיש.',
  };
}

// ---------------------------------------------------------------------------
// PART 2 — Sales Attribution Engine (4 strictly separated dimensions!)
// ---------------------------------------------------------------------------

export type AttributionCategory =
  | 'price'
  | 'location'
  | 'recommendation'
  | 'advertisement'
  | 'social_media'
  | 'trainer_team'
  | 'atmosphere'
  | 'schedule'
  | 'flexibility'
  | 'training_quality'
  | 'trial_experience'
  | 'personal_goal'
  | 'convenience'
  | 'competitor_alternative'
  | 'other'
  | 'unknown';

export const ATTRIBUTION_LABELS_HE: Readonly<Record<AttributionCategory, string>> = {
  price: 'מחיר',
  location: 'מיקום',
  recommendation: 'המלצה',
  advertisement: 'פרסום',
  social_media: 'רשתות חברתיות (אינסטגרם/פייסבוק/טיקטוק)',
  trainer_team: 'מאמנים וצוות',
  atmosphere: 'אווירה',
  schedule: 'שעות פעילות ולוז',
  flexibility: 'גמישות',
  training_quality: 'איכות האימונים',
  trial_experience: 'חוויית אימון ניסיון',
  personal_goal: 'מטרה אישית',
  convenience: 'נוחות',
  competitor_alternative: 'מעבר / השוואה למקום אחר',
  other: 'אחר',
  unknown: 'לא ידוע',
};

export interface SalesAttributionReport {
  /** 1. What brought the customer to reach out FIRST */
  firstTouch: DetectedSignalItem<AttributionCategory> & { channelLabel: string | null };
  /** 2. What the customer wanted to achieve */
  mainMotivation: DetectedSignalItem<MotivationGoalCategory>;
  /** 3. Why the customer chose/considered this studio */
  decisionDrivers: DetectedSignalItem<AttributionCategory>[];
  /** 4. What actually triggered final signup (ONLY if explicitly stated!) */
  finalConversionTrigger: DetectedSignalItem<AttributionCategory>;

  reasonKnown: boolean;
  sourceKnown: boolean;
  chosenPlan: string | null;
  requestedTrial: boolean;
  arrivedByRecommendation: boolean;
  arrivedByAdvertisement: boolean;
  otherSourceDetail: string | null;
  objectionsRaised: string[];
  questionsBeforeSignup: string[];
  whatMovedThemForward: string | null;
}

const FIRST_TOUCH_PATTERNS: Array<{
  category: AttributionCategory;
  regex: RegExp;
  label: string;
}> = [
  { category: 'social_media', regex: /(?:אינסטגרם|instagram|אינסטה|רילס|סטורי)/i, label: 'Instagram' },
  { category: 'social_media', regex: /(?:טיקטוק|tiktok)/i, label: 'TikTok' },
  { category: 'social_media', regex: /(?:פייסבוק|facebook)/i, label: 'Facebook' },
  { category: 'recommendation', regex: /(?:המלצה|המליצ(?:ו|ה)?|חבר(?:ה)?\s+סיפר(?:ה)?|אחותי|אחי|שמעתי\s+(?:עליכם\s+)?מ(?:חבר|חברה|מישהו|אחותי|אחי))/i, label: 'המלצה' },
  { category: 'advertisement', regex: /(?:פרסום|מודעה|קמפיין|ממומן|גוגל|google)/i, label: 'פרסום' },
];

const DECISION_DRIVER_PATTERNS: Array<{
  category: AttributionCategory;
  regex: RegExp;
}> = [
  { category: 'location', regex: /(?:קרוב\s+לבית|ליד\s+הבית|ליד\s+העבודה|מיקום|מרחק|בגדרה|ממש\s+קרוב)/i },
  { category: 'price', regex: /(?:מחיר(?:\s+שלכם)?\s+(?:(?:גם|ממש|די|מאוד)\s+)?(?:מתאים|טוב|סבבה|הוגן|נוח|מעולה)|מתאים\s+לי\s+המחיר|משתלם)/i },
  { category: 'trainer_team', regex: /(?:מאמנים|מאמנת|הצוות|היחס\s+של\s+הצוות|ליווי\s+מקצועי)/i },
  { category: 'atmosphere', regex: /(?:אווירה|אנרגיה|קהילה|וייב|סטודיו\s+נעים|מקום\s+כיפי)/i },
  { category: 'schedule', regex: /(?:השעות\s+מתאימות|מתאים\s+לי\s+ללוז|בוקר\s+וערב|יש\s+אימונים\s+בזמן)/i },
  { category: 'flexibility', regex: /(?:גמיש(?:ות)?|בלי\s+התחייבות|כרטיסיי?ה|אפשר\s+לבחור\s+מתי)/i },
  { category: 'training_quality', regex: /(?:רמה\s+מקצועית|איכות\s+האימון|אימונים\s+(?:מעולים|חזקים|טובים|מקצועיים))/i },
  { category: 'trial_experience', regex: /(?:אחרי\s+(?:אימון\s+)?ה?ניסיון|נהניתי\s+בניסיון|הניסיון\s+היה\s+(?:מדהים|מעולה|כיף|טוב))/i },
  { category: 'convenience', regex: /(?:נוח\s+לי|הכי\s+נוח|קל\s+להגיע|חניה|פשוט\s+וזמין)/i },
  { category: 'competitor_alternative', regex: /(?:יותר\s+טוב\s+מ(?:מקום\s+אחר|חדר\s+כושר)|עוזב(?:ת)?\s+את\s+(?:ה|חדר\s+כושר|סטודיו|מקום)|עובר(?:ת)?\s+(?:מ|אליכם\s+מ))/i },
];

const CONVERSION_TRIGGER_PATTERNS: Array<{
  category: AttributionCategory;
  regex: RegExp;
}> = [
  { category: 'trial_experience', regex: /(?:בגלל\s+(?:אימון\s+)?הניסיון\s+(?:נרשמתי|הצטרפתי|סגרתי)|אחרי\s+הניסיון\s+(?:החלטתי\s+)?(?:להירשם|להצטרף|לסגור))/i },
  { category: 'price', regex: /(?:בגלל\s+המחיר\s+(?:נרשמתי|סגרתי|החלטתי)|המחיר\s+הכריע|זה\s+שהמחיר\s+הוגן\s+גרם\s+לי\s+לסגור)/i },
  { category: 'location', regex: /(?:בגלל\s+המיקום\s+(?:נרשמתי|סגרתי|הצטרפתי)|הקרבה\s+לבית\s+סגרה\s+לי)/i },
  { category: 'trainer_team', regex: /(?:בגלל\s+ה(?:מאמנ(?:ת|ים)|צוות)\s+(?:נרשמתי|הצטרפתי|סגרתי))/i },
  { category: 'recommendation', regex: /(?:נרשמתי\s+בזכות\s+ההמלצה|סגרתי\s+כי\s+המליצו\s+לי)/i },
  { category: 'schedule', regex: /(?:נרשמתי\s+כי\s+השעות\s+(?:מתאימות|עבדו\s+לי))/i },
  { category: 'flexibility', regex: /(?:נרשמתי\s+כי\s+(?:אין\s+התחייבות|גמיש))/i },
];

/**
 * Reconstructs Sales Attribution while STRICTLY separating:
 * 1) First Touch, 2) Main Motivation, 3) Decision Drivers, 4) Final Conversion Trigger.
 * Never invents a trigger or source when not explicitly stated.
 */
export function extractSalesAttribution(params: {
  messages: BiMessageInput[];
  motivation?: CustomerMotivationProfile;
  chosenPlan?: string | null;
  knownLeadSource?: string | null;
  objectionsRaised?: string[];
  trialRequested?: boolean;
}): SalesAttributionReport {
  const inbound = params.messages.filter((m) => m.direction === 'inbound' && m.content.trim().length > 0);
  const fallbackTs = params.messages[0]?.createdAt ?? new Date().toISOString();
  const motivation = params.motivation ?? extractCustomerMotivation(params.messages);

  let firstTouch: DetectedSignalItem<AttributionCategory> & { channelLabel: string | null } = {
    ...makeUnknownItem<AttributionCategory>('unknown', fallbackTs),
    channelLabel: null,
  };
  let otherSourceDetail: string | null = null;
  let arrivedByRecommendation = motivation.signals.arrivedByRecommendation;
  let arrivedByAdvertisement = motivation.signals.arrivedByAdvertisement;
  let requestedTrial = Boolean(params.trialRequested);

  const driverMap = new Map<AttributionCategory, DetectedSignalItem<AttributionCategory>>();
  let finalConversionTrigger: DetectedSignalItem<AttributionCategory> = makeUnknownItem<AttributionCategory>('unknown', fallbackTs);
  const questionsBeforeSignup: string[] = [];
  let whatMovedThemForward: string | null = null;

  for (const msg of inbound) {
    const clean = sanitizePersistenceText(msg.content, 400);
    if (!clean) continue;
    const msgId = msg.id ?? null;
    const ts = msg.createdAt || fallbackTs;

    // Track questions asked before signup
    if (clean.includes('?') || /^(?:כמה|מתי|איפה|האם|אפשר|איזה|יש\s+לכם)/.test(clean)) {
      if (questionsBeforeSignup.length < 10) {
        questionsBeforeSignup.push(safeSnippet(clean, 100));
      }
    }

    if (/(?:אימון\s+ניסיון|שיעור\s+ניסיון|להתנסות|לבוא\s+לנסות)/i.test(clean)) {
      requestedTrial = true;
    }

    // 1. First Touch (keep earliest detected channel)
    if (firstTouch.status === 'unknown') {
      for (const ft of FIRST_TOUCH_PATTERNS) {
        if (ft.regex.test(clean)) {
          firstTouch = {
            category: ft.category,
            confidence: 0.93,
            evidence: safeSnippet(clean),
            source_message_id: msgId,
            first_detected_at: ts,
            last_confirmed_at: ts,
            status: 'confirmed',
            channelLabel: ft.label,
          };
          if (ft.category === 'recommendation') arrivedByRecommendation = true;
          if (ft.category === 'advertisement') arrivedByAdvertisement = true;
          break;
        }
      }
    }

    // Explicit "other" source (e.g. walked past studio)
    if (firstTouch.status === 'unknown' && /(?:עברתי\s+ברחוב|ראיתי\s+את\s+השלט|גר(?:ה)?\s+ליד)/i.test(clean)) {
      firstTouch = {
        category: 'other',
        confidence: 0.85,
        evidence: safeSnippet(clean),
        source_message_id: msgId,
        first_detected_at: ts,
        last_confirmed_at: ts,
        status: 'confirmed',
        channelLabel: 'עבר/ה ליד הסטודיו',
      };
      otherSourceDetail = safeSnippet(clean, 80);
    }

    // 3. Decision Drivers (skip sarcastic price praise!)
    const isSarcasticPrice = SARCASM_PRICE_RE.test(clean);
    for (const dd of DECISION_DRIVER_PATTERNS) {
      if (dd.category === 'price' && isSarcasticPrice) continue;
      if (dd.regex.test(clean)) {
        const existing = driverMap.get(dd.category);
        if (existing) {
          existing.last_confirmed_at = ts;
        } else {
          driverMap.set(dd.category, {
            category: dd.category,
            confidence: 0.88,
            evidence: safeSnippet(clean),
            source_message_id: msgId,
            first_detected_at: ts,
            last_confirmed_at: ts,
            status: 'confirmed',
          });
        }
      }
    }

    // 4. Final Conversion Trigger — STRICTLY only if customer explicitly says what caused them to register!
    for (const ct of CONVERSION_TRIGGER_PATTERNS) {
      if (ct.category === 'price' && isSarcasticPrice) continue;
      if (ct.regex.test(clean)) {
        finalConversionTrigger = {
          category: ct.category,
          confidence: 0.92,
          evidence: safeSnippet(clean),
          source_message_id: msgId,
          first_detected_at: ts,
          last_confirmed_at: ts,
          status: 'confirmed',
        };
        whatMovedThemForward = safeSnippet(clean, 100);
        break;
      }
    }
  }

  // Known CRM lead source fallback ONLY if not already confirmed in conversation text
  if (firstTouch.status === 'unknown' && params.knownLeadSource && params.knownLeadSource !== 'unknown' && params.knownLeadSource !== 'whatsapp') {
    const srcNorm = params.knownLeadSource.toLowerCase();
    const mappedCat: AttributionCategory = srcNorm.includes('insta') || srcNorm.includes('face') || srcNorm.includes('social')
      ? 'social_media'
      : srcNorm.includes('ref') || srcNorm.includes('rec') || srcNorm.includes('המלצ')
        ? 'recommendation'
        : srcNorm.includes('ad') || srcNorm.includes('campaign') || srcNorm.includes('פרסומ')
          ? 'advertisement'
          : 'other';
    firstTouch = {
      category: mappedCat,
      confidence: 0.8,
      evidence: `מקור רשום במערכת: ${sanitizePersistenceText(params.knownLeadSource, 40)}`,
      source_message_id: null,
      first_detected_at: fallbackTs,
      last_confirmed_at: fallbackTs,
      status: 'confirmed',
      channelLabel: sanitizePersistenceText(params.knownLeadSource, 40),
    };
  }

  const decisionDrivers = Array.from(driverMap.values());
  const mainMotivation = motivation.primaryGoal;
  const reasonKnown =
    mainMotivation.status !== 'unknown' ||
    decisionDrivers.length > 0 ||
    finalConversionTrigger.status !== 'unknown';
  const sourceKnown = firstTouch.status !== 'unknown';

  return {
    firstTouch,
    mainMotivation,
    decisionDrivers:
      decisionDrivers.length > 0
        ? decisionDrivers
        : [makeUnknownItem<AttributionCategory>('unknown', fallbackTs)],
    finalConversionTrigger,
    reasonKnown,
    sourceKnown,
    chosenPlan: params.chosenPlan ? sanitizePersistenceText(params.chosenPlan, 80) : null,
    requestedTrial,
    arrivedByRecommendation,
    arrivedByAdvertisement,
    otherSourceDetail,
    objectionsRaised: (params.objectionsRaised ?? []).map((o) => sanitizePersistenceText(o, 60)),
    questionsBeforeSignup,
    whatMovedThemForward,
  };
}

// ---------------------------------------------------------------------------
// PART 3 — Automatic Deal Summary & Guarded Dispatch (Mock-safe!)
// ---------------------------------------------------------------------------

export type DealVerificationSource =
  | 'arbox_verified'
  | 'grow_verified'
  | 'manual_manager_verified'
  | 'unverified_chat_claim';

export type DealType = 'new_deal' | 'renewal' | 'upgrade' | 'returning_customer';

export interface DealVerificationInput {
  dealId: string;
  conversationId: string;
  customerRefHash: string;
  customerDisplayName?: string | null;
  planName: string;
  dealType: DealType;
  source: DealVerificationSource;
  proofReference?: string | null;
  verifiedAt?: string | null;
  isAuthorizedVerifier?: boolean;
  dataOrigin?: DataOrigin;
}

export interface DealVerificationResult {
  verified: boolean;
  status: 'verified' | 'pending_verification' | 'rejected_untrusted_source';
  reasonHe: string;
}

const TRUSTED_DEAL_SOURCES = new Set<DealVerificationSource>([
  'arbox_verified',
  'grow_verified',
  'manual_manager_verified',
]);

export function verifyDealFromTrustedSource(input: DealVerificationInput): DealVerificationResult {
  if (!TRUSTED_DEAL_SOURCES.has(input.source)) {
    return {
      verified: false,
      status: 'pending_verification',
      reasonHe: 'טענה מהשיחה אינה מהווה אימות עסקה — נשמר כאירוע פנימי במצב pending_verification בלבד.',
    };
  }
  if (input.source === 'manual_manager_verified' && input.isAuthorizedVerifier === false) {
    return {
      verified: false,
      status: 'rejected_untrusted_source',
      reasonHe: 'אימות ידני מותר רק למנהל מורשה — הבקשה נדחתה.',
    };
  }
  if (!input.proofReference || input.proofReference.trim().length < 3) {
    return {
      verified: false,
      status: 'pending_verification',
      reasonHe: 'חסר מזהה אסמכתא מהמקור המאומת (proofReference) — העסקה נותרת במצב pending_verification.',
    };
  }
  return {
    verified: true,
    status: 'verified',
    reasonHe: `העסקה אומתה מול מקור אמין (${input.source}).`,
  };
}

const DEAL_TYPE_LABELS_HE: Readonly<Record<DealType, string>> = {
  new_deal: 'עסקה חדשה',
  renewal: 'חידוש מנוי',
  upgrade: 'שדרוג מסלול',
  returning_customer: 'חזרה של לקוח',
};

export interface DealSummaryPayload {
  idempotencyKey: string;
  dealId: string;
  conversationId: string;
  customerRefHash: string;
  dealType: DealType;
  verificationStatus: 'verified' | 'pending_verification' | 'rejected_untrusted_source';
  dataOrigin: DataOrigin;
  formattedText: string;
  attribution: SalesAttributionReport;
  createdAt: string;
}

/**
 * Formats the exact Hebrew manager deal summary template from Part 3.
 * Never fabricates missing motivations, sources, or conversion triggers.
 */
export function formatDealSummaryHebrew(params: {
  deal: DealVerificationInput;
  verification: DealVerificationResult;
  attribution: SalesAttributionReport;
  notes?: string | null;
}): string {
  const { deal, verification, attribution } = params;
  const dealTypeLabel = DEAL_TYPE_LABELS_HE[deal.dealType];
  const customerName =
    deal.customerDisplayName && !/\d{7,}/.test(deal.customerDisplayName)
      ? sanitizePersistenceText(deal.customerDisplayName, 50)
      : 'לא צוין';
  const plan = sanitizePersistenceText(deal.planName || attribution.chosenPlan || 'לא צוין', 60);
  const statusLabel = verification.verified ? 'מאומתת' : 'ממתינה לאימות';

  const motivationText =
    attribution.mainMotivation.status !== 'unknown'
      ? MOTIVATION_GOAL_LABELS_HE[attribution.mainMotivation.category]
      : 'סיבת ההצטרפות לא צוינה בשיחה.';

  const whatLookedFor =
    attribution.mainMotivation.status !== 'unknown'
      ? `${MOTIVATION_GOAL_LABELS_HE[attribution.mainMotivation.category]}${attribution.requestedTrial ? ' (כולל עניין באימון ניסיון)' : ''}`
      : 'לא צוין בשיחה.';

  const knownDrivers = attribution.decisionDrivers
    .filter((d) => d.status !== 'unknown')
    .map((d) => ATTRIBUTION_LABELS_HE[d.category]);
  const driverText = knownDrivers.length > 0 ? knownDrivers.join(', ') : 'לא צוין בשיחה.';

  const sourceText =
    attribution.firstTouch.status !== 'unknown'
      ? attribution.firstTouch.channelLabel || ATTRIBUTION_LABELS_HE[attribution.firstTouch.category]
      : 'מקור ההגעה לא צוין.';

  const objectionsText =
    attribution.objectionsRaised.length > 0
      ? attribution.objectionsRaised.join(', ')
      : 'לא עלו התנגדויות בשיחה.';

  const convincedText =
    attribution.finalConversionTrigger.status !== 'unknown'
      ? `${ATTRIBUTION_LABELS_HE[attribution.finalConversionTrigger.category]} — "${attribution.finalConversionTrigger.evidence}"`
      : 'לא נאמר במפורש בשיחה.';

  const notesText = params.notes
    ? sanitizePersistenceText(params.notes, 160)
    : attribution.otherSourceDetail
      ? attribution.otherSourceDetail
      : 'אין הערות נוספות.';

  return [
    `*${dealTypeLabel} – No Limits*`,
    '',
    '*פרטי לקוח:*',
    `שם לקוח: ${customerName}`,
    `מסלול: ${plan}`,
    `סטטוס עסקה: ${statusLabel}`,
    '',
    '*למה הלקוח נרשם?*',
    motivationText,
    '',
    '*מה חיפש?*',
    whatLookedFor,
    '',
    '*מה גרם לו לבחור בנו?*',
    driverText,
    '',
    '*מקור הגעה:*',
    sourceText,
    '',
    '*התנגדויות שעלו:*',
    objectionsText,
    '',
    '*מה שכנע אותו?*',
    convincedText,
    '',
    '*הערות חשובות:*',
    notesText,
  ].join('\n');
}

export interface DealSummaryDispatchRecord {
  idempotencyKey: string;
  dealId: string;
  status:
    | 'preview_only'
    | 'pending_verification'
    | 'sent_unconfirmed'
    | 'delivered_confirmed'
    | 'failed'
    | 'blocked_duplicate'
    | 'blocked_unverified'
    | 'blocked_unauthorized'
    | 'blocked_customer_target';
  recipientMask: string | null;
  deliveryConfirmed: boolean;
  reasonHe: string;
  isSimulated: boolean;
  persistedInSqlite?: boolean;
  createdAt: string;
}

/**
 * Guarded Deal Summary Dispatcher.
 * - Uses idempotency keys (and SQLite `bi_deal_summaries` when migrated DB is attached)
 *   to guarantee ZERO duplicate summaries across retries and server restarts.
 * - NEVER auto-runs migrations on any database.
 * - Refuses to send unverified deals to managers (logs pending_verification instead).
 * - Refuses unauthorized recipients and refuses sending internal summary to the customer.
 * - Reports 'sent_unconfirmed' honestly when transport has no delivery ack (blocks retry!).
 * - Supports `previewOnly: true` for safe dry-run previews without invoking transport.
 * - During development/tests, always used with mock transport only.
 */
export class DealSummaryDispatcher {
  private readonly sentKeys = new Set<string>();
  private readonly history: DealSummaryDispatchRecord[] = [];
  private readonly authorizedManagerHashes: Set<string>;
  private readonly targetDb: Database.Database | null;

  constructor(
    authorizedManagerPhones: string[],
    options?: { db?: Database.Database | null }
  ) {
    this.authorizedManagerHashes = new Set(
      authorizedManagerPhones
        .map((p) => String(p || '').replace(/\D/g, ''))
        .filter((d) => d.length >= 7)
        .map((d) => crypto.createHash('sha256').update(d).digest('hex').slice(0, 12))
    );
    this.targetDb = options?.db ?? null;
  }

  private hashRecipient(phone: string): string {
    const digits = String(phone || '').replace(/\D/g, '');
    return crypto.createHash('sha256').update(digits).digest('hex').slice(0, 12);
  }

  private canUsePersistedTable(): boolean {
    return Boolean(this.targetDb && isBusinessIntelligenceMigrated(this.targetDb));
  }

  private getPersistedStatus(idempotencyKey: string): string | null {
    if (!this.canUsePersistedTable() || !this.targetDb) return null;
    try {
      const row = this.targetDb
        .prepare('SELECT dispatch_status FROM bi_deal_summaries WHERE idempotency_key = ? LIMIT 1')
        .get(idempotencyKey) as { dispatch_status: string } | undefined;
      return row?.dispatch_status ?? null;
    } catch {
      return null;
    }
  }

  private isAlreadySentOrUnconfirmed(idempotencyKey: string): boolean {
    if (this.sentKeys.has(idempotencyKey)) return true;
    const dbStatus = this.getPersistedStatus(idempotencyKey);
    return dbStatus === 'sent_unconfirmed' || dbStatus === 'delivered_confirmed';
  }

  private persistDispatch(params: {
    deal: DealVerificationInput;
    payload: DealSummaryPayload;
    verification: DealVerificationResult;
    dispatch: DealSummaryDispatchRecord;
  }): boolean {
    if (!this.canUsePersistedTable() || !this.targetDb) return false;
    const { deal, payload, verification, dispatch } = params;
    try {
      const existing = this.targetDb
        .prepare('SELECT id, dispatch_status FROM bi_deal_summaries WHERE idempotency_key = ? LIMIT 1')
        .get(payload.idempotencyKey) as { id: number; dispatch_status: string } | undefined;

      // Never overwrite an already-sent or delivered summary record
      if (
        existing &&
        (existing.dispatch_status === 'sent_unconfirmed' ||
          existing.dispatch_status === 'delivered_confirmed')
      ) {
        return true;
      }

      const driversJson = JSON.stringify(
        payload.attribution.decisionDrivers
          .filter((d) => d.status !== 'unknown')
          .map((d) => d.category)
      );

      if (existing) {
        this.targetDb
          .prepare(
            `UPDATE bi_deal_summaries
             SET verification_source = ?,
                 verification_status = ?,
                 dispatch_status = ?,
                 delivery_confirmed = ?,
                 formatted_summary = ?
             WHERE id = ?
               AND dispatch_status NOT IN ('sent_unconfirmed','delivered_confirmed')`
          )
          .run(
            deal.source,
            verification.status,
            dispatch.status,
            dispatch.deliveryConfirmed ? 1 : 0,
            payload.formattedText,
            existing.id
          );
      } else {
        this.targetDb
          .prepare(
            `INSERT OR IGNORE INTO bi_deal_summaries
              (idempotency_key, deal_id, conversation_id, customer_ref_hash, deal_type,
               verification_source, verification_status, data_origin, plan_name,
               first_touch_category, main_motivation_category, decision_drivers_json,
               conversion_trigger_category, formatted_summary, dispatch_status,
               delivery_confirmed, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            payload.idempotencyKey,
            deal.dealId,
            deal.conversationId,
            deal.customerRefHash,
            deal.dealType,
            deal.source,
            verification.status,
            payload.dataOrigin,
            sanitizePersistenceText(deal.planName || 'לא צוין', 80),
            payload.attribution.firstTouch.category,
            payload.attribution.mainMotivation.category,
            driversJson,
            payload.attribution.finalConversionTrigger.category,
            payload.formattedText,
            dispatch.status,
            dispatch.deliveryConfirmed ? 1 : 0,
            dispatch.createdAt
          );
      }
      return true;
    } catch {
      return false;
    }
  }

  buildAndDispatch(params: {
    deal: DealVerificationInput;
    attribution: SalesAttributionReport;
    targetManagerPhone: string;
    customerPhone?: string | null;
    notes?: string | null;
    isSimulated?: boolean;
    previewOnly?: boolean;
    transport?: (text: string, managerPhone: string) => { sent: boolean; deliveryConfirmed: boolean };
  }): { payload: DealSummaryPayload; dispatch: DealSummaryDispatchRecord } {
    const nowIso = new Date().toISOString();
    const verification = verifyDealFromTrustedSource(params.deal);
    const idempotencyKey = `deal_sum:${params.deal.dealId}:${params.deal.dealType}`;
    const formattedText = formatDealSummaryHebrew({
      deal: params.deal,
      verification,
      attribution: params.attribution,
      notes: params.notes,
    });

    const payload: DealSummaryPayload = {
      idempotencyKey,
      dealId: params.deal.dealId,
      conversationId: params.deal.conversationId,
      customerRefHash: params.deal.customerRefHash,
      dealType: params.deal.dealType,
      verificationStatus: verification.status,
      dataOrigin: params.deal.dataOrigin ?? (params.isSimulated ? 'simulated' : 'production'),
      formattedText,
      attribution: params.attribution,
      createdAt: nowIso,
    };

    const record = (r: DealSummaryDispatchRecord, shouldPersist = false) => {
      let persisted = false;
      if (shouldPersist) {
        persisted = this.persistDispatch({
          deal: params.deal,
          payload,
          verification,
          dispatch: r,
        });
      }
      const enriched: DealSummaryDispatchRecord = { ...r, persistedInSqlite: persisted };
      this.history.push(enriched);
      return { payload, dispatch: enriched };
    };

    // Preview mode: NEVER invokes transport and NEVER marks deal as sent
    if (params.previewOnly) {
      return record({
        idempotencyKey,
        dealId: params.deal.dealId,
        status: 'preview_only',
        recipientMask: null,
        deliveryConfirmed: false,
        reasonHe: 'תצוגה מקדימה בלבד — לא נשלחה הודעה ולא נשמר כנשלח.',
        isSimulated: Boolean(params.isSimulated),
        createdAt: nowIso,
      });
    }

    // Guard 1: Never send internal deal summary to the customer!
    const targetDigits = String(params.targetManagerPhone || '').replace(/\D/g, '');
    const customerDigits = String(params.customerPhone || '').replace(/\D/g, '');
    if (customerDigits && targetDigits && targetDigits === customerDigits) {
      return record({
        idempotencyKey,
        dealId: params.deal.dealId,
        status: 'blocked_customer_target',
        recipientMask: null,
        deliveryConfirmed: false,
        reasonHe: 'נחסם: אסור לשלוח סיכום עסקה פנימי ללקוח.',
        isSimulated: Boolean(params.isSimulated),
        createdAt: nowIso,
      });
    }

    // Guard 2: Authorized managers ONLY
    const recHash = this.hashRecipient(params.targetManagerPhone);
    if (!this.authorizedManagerHashes.has(recHash)) {
      return record({
        idempotencyKey,
        dealId: params.deal.dealId,
        status: 'blocked_unauthorized',
        recipientMask: `mgr-${recHash.slice(0, 6)}`,
        deliveryConfirmed: false,
        reasonHe: 'נחסם: יעד השליחה אינו ברשימת המנהלים המורשים.',
        isSimulated: Boolean(params.isSimulated),
        createdAt: nowIso,
      });
    }

    // Guard 3: Never send unverified deal summaries to managers!
    if (!verification.verified) {
      return record(
        {
          idempotencyKey,
          dealId: params.deal.dealId,
          status: 'pending_verification',
          recipientMask: `mgr-${recHash.slice(0, 6)}`,
          deliveryConfirmed: false,
          reasonHe: verification.reasonHe,
          isSimulated: Boolean(params.isSimulated),
          createdAt: nowIso,
        },
        true
      );
    }

    // Guard 4: Cross-restart Idempotency — NEVER send duplicate summary
    if (this.isAlreadySentOrUnconfirmed(idempotencyKey)) {
      return record({
        idempotencyKey,
        dealId: params.deal.dealId,
        status: 'blocked_duplicate',
        recipientMask: `mgr-${recHash.slice(0, 6)}`,
        deliveryConfirmed: false,
        reasonHe: 'נחסם: סיכום עסקה זה כבר נשלח או ממתין לאישור מסירה (מניעת כפילות גם לאחר אתחול).',
        isSimulated: Boolean(params.isSimulated),
        createdAt: nowIso,
      });
    }

    if (!params.transport) {
      return record(
        {
          idempotencyKey,
          dealId: params.deal.dealId,
          status: 'blocked_unverified',
          recipientMask: `mgr-${recHash.slice(0, 6)}`,
          deliveryConfirmed: false,
          reasonHe: 'לא הועבר transport לשליחה — הסיכום נשמר כטיוטה בלבד ולא נשלח בפועל.',
          isSimulated: Boolean(params.isSimulated),
          createdAt: nowIso,
        },
        true
      );
    }

    let tx: { sent: boolean; deliveryConfirmed: boolean };
    try {
      tx = params.transport(formattedText, params.targetManagerPhone);
    } catch (err) {
      return record(
        {
          idempotencyKey,
          dealId: params.deal.dealId,
          status: 'failed',
          recipientMask: `mgr-${recHash.slice(0, 6)}`,
          deliveryConfirmed: false,
          reasonHe: `השליחה נכשלה עקב חריגה בתעבורה: ${sanitizeLogText(err instanceof Error ? err.message : String(err))}`,
          isSimulated: Boolean(params.isSimulated),
          createdAt: nowIso,
        },
        true
      );
    }

    if (tx.sent) {
      this.sentKeys.add(idempotencyKey);
      return record(
        {
          idempotencyKey,
          dealId: params.deal.dealId,
          status: tx.deliveryConfirmed ? 'delivered_confirmed' : 'sent_unconfirmed',
          recipientMask: `mgr-${recHash.slice(0, 6)}`,
          deliveryConfirmed: tx.deliveryConfirmed,
          reasonHe: tx.deliveryConfirmed
            ? 'הסיכום נשלח ומסירתו אושרה.'
            : 'הסיכום נשלח אך ללא אישור מסירה מאומת — לא מסומן כנמסר ולא יישלח שוב אוטומטית.',
          isSimulated: Boolean(params.isSimulated),
          createdAt: nowIso,
        },
        true
      );
    }

    return record(
      {
        idempotencyKey,
        dealId: params.deal.dealId,
        status: 'failed',
        recipientMask: `mgr-${recHash.slice(0, 6)}`,
        deliveryConfirmed: false,
        reasonHe: 'השליחה נכשלה בתעבורה — לא סומן כנמסר.',
        isSimulated: Boolean(params.isSimulated),
        createdAt: nowIso,
      },
      true
    );
  }

  getHistory(): DealSummaryDispatchRecord[] {
    return [...this.history];
  }

  listPersistedSummaries(limit = 50): Array<{
    idempotencyKey: string;
    dealId: string;
    dealType: DealType;
    verificationStatus: string;
    dataOrigin: DataOrigin;
    dispatchStatus: string;
    deliveryConfirmed: boolean;
    createdAt: string;
  }> {
    if (!this.canUsePersistedTable() || !this.targetDb) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const rows = this.targetDb
      .prepare(
        `SELECT idempotency_key, deal_id, deal_type, verification_status, data_origin,
                dispatch_status, delivery_confirmed, created_at
         FROM bi_deal_summaries
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(safeLimit) as Array<{
      idempotency_key: string;
      deal_id: string;
      deal_type: DealType;
      verification_status: string;
      data_origin: DataOrigin;
      dispatch_status: string;
      delivery_confirmed: number;
      created_at: string;
    }>;
    return rows.map((r) => ({
      idempotencyKey: r.idempotency_key,
      dealId: r.deal_id,
      dealType: r.deal_type,
      verificationStatus: r.verification_status,
      dataOrigin: r.data_origin,
      dispatchStatus: r.dispatch_status,
      deliveryConfirmed: Number(r.delivery_confirmed) === 1,
      createdAt: r.created_at,
    }));
  }
}

// ---------------------------------------------------------------------------
// PART 4 — Conversation Journey Reconstruction (14 Stages)
// ---------------------------------------------------------------------------

export type JourneyStageId =
  | 'first_contact'
  | 'need_discovery'
  | 'options_presented'
  | 'price_questions'
  | 'schedule_questions'
  | 'studio_questions'
  | 'objections'
  | 'hesitation'
  | 'trial'
  | 'decision'
  | 'payment'
  | 'deal_verification'
  | 'registration'
  | 'manager_summary';

export const JOURNEY_STAGE_LABELS_HE: Readonly<Record<JourneyStageId, string>> = {
  first_contact: 'פנייה ראשונה',
  need_discovery: 'זיהוי צורך',
  options_presented: 'הצגת אפשרויות',
  price_questions: 'שאלות על מחיר',
  schedule_questions: 'שאלות על שעות',
  studio_questions: 'שאלות על הסטודיו',
  objections: 'התנגדויות',
  hesitation: 'התלבטות',
  trial: 'ניסיון',
  decision: 'קבלת החלטה',
  payment: 'תשלום',
  deal_verification: 'אימות עסקה',
  registration: 'הרשמה',
  manager_summary: 'סיכום למנהל',
};

export interface JourneyTimelineEvent {
  stage: JourneyStageId;
  labelHe: string;
  timestamp: string;
  sourceMessageId: string | null;
  evidence: string;
  isBacktrack: boolean;
}

export interface CustomerJourneyReport {
  timeline: JourneyTimelineEvent[];
  completedStages: JourneyStageId[];
  currentStage: JourneyStageId | null;
  hasBacktracking: boolean;
  joinedWithoutTrial: boolean;
  isInterrupted: boolean;
  returnedAfterGap: boolean;
  changedMind: boolean;
  stoppedReplying: boolean;
}

const STAGE_ORDER: JourneyStageId[] = [
  'first_contact',
  'need_discovery',
  'options_presented',
  'price_questions',
  'schedule_questions',
  'studio_questions',
  'objections',
  'hesitation',
  'trial',
  'decision',
  'payment',
  'deal_verification',
  'registration',
  'manager_summary',
];

function stageRank(s: JourneyStageId): number {
  return STAGE_ORDER.indexOf(s);
}

/**
 * Reconstructs the exact Customer Journey Timeline from message & verified event evidence.
 * NEVER marks a stage completed without explicit evidence.
 * Supports backtracking, direct jumps, multi-day gaps, changed minds, and no-trial signups.
 */
export function reconstructCustomerJourney(params: {
  messages: BiMessageInput[];
  dealVerified?: boolean;
  registered?: boolean;
  managerSummarySent?: boolean;
  nowMs?: number;
  interruptedThresholdHours?: number;
}): CustomerJourneyReport {
  const ordered = [...params.messages].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const nowMs = params.nowMs ?? Date.now();
  const gapMs = 48 * 3_600_000;
  const interruptedMs = (params.interruptedThresholdHours ?? 24) * 3_600_000;

  const timeline: JourneyTimelineEvent[] = [];
  const completedSet = new Set<JourneyStageId>();
  let maxRankSeen = -1;
  let hasBacktracking = false;
  let returnedAfterGap = false;
  let changedMind = false;
  let prevMsgMs = NaN;
  let sawReadyOrDecision = false;

  const pushStage = (stage: JourneyStageId, msg: BiMessageInput | null, evidence: string) => {
    const rank = stageRank(stage);
    const isBacktrack = maxRankSeen >= 0 && rank < maxRankSeen && stage !== 'manager_summary';
    if (isBacktrack) hasBacktracking = true;
    if (rank > maxRankSeen) maxRankSeen = rank;
    completedSet.add(stage);
    timeline.push({
      stage,
      labelHe: JOURNEY_STAGE_LABELS_HE[stage],
      timestamp: msg?.createdAt ?? new Date(nowMs).toISOString(),
      sourceMessageId: msg?.id ?? null,
      evidence: safeSnippet(evidence, 90),
      isBacktrack,
    });
  };

  for (let i = 0; i < ordered.length; i += 1) {
    const msg = ordered[i];
    const clean = sanitizePersistenceText(msg.content, 300);
    const msgMs = Date.parse(msg.createdAt);
    if (Number.isFinite(prevMsgMs) && Number.isFinite(msgMs) && msgMs - prevMsgMs >= gapMs) {
      returnedAfterGap = true;
    }
    if (Number.isFinite(msgMs)) prevMsgMs = msgMs;

    if (msg.direction === 'inbound' && !completedSet.has('first_contact')) {
      pushStage('first_contact', msg, clean);
    }

    if (msg.direction === 'inbound') {
      if (/(?:לרדת\s+במשקל|חיטוב|כושר|מסת\s+שריר|כוח|סיבולת|להתאמן|לחזור\s+לכושר|מתחיל(?:ה)?\s+מאפס)/i.test(clean)) {
        pushStage('need_discovery', msg, clean);
      }
      if (/(?:מחיר|כמה\s+עולה|עלות|מנוי|כרטיסיי?ה|תשלום\s+חודשי)/i.test(clean)) {
        pushStage('price_questions', msg, clean);
      }
      if (/(?:שעות|מתי|לוז|ימים|בוקר|ערב|לוח\s+אימונים)/i.test(clean)) {
        pushStage('schedule_questions', msg, clean);
      }
      if (/(?:איפה|מיקום|חניה|מאמנים|איזה\s+סוג|גיל|אווירה|ציוד|גדרה)/i.test(clean)) {
        pushStage('studio_questions', msg, clean);
      }
      if (/(?:יקר|הורים|אין\s+לי\s+זמן|לא\s+אתמיד|פוחד(?:ת)?|מפחד(?:ת)?|בודק(?:ת)?\s+עוד\s+מקומות)/i.test(clean)) {
        pushStage('objections', msg, clean);
        if (sawReadyOrDecision) changedMind = true;
      }
      if (/(?:צריך(?:ה)?\s+לחשוב|אתלבט|אולי|לא\s+בטוח(?:ה)?|אחזור\s+אליכם|נדבר\s+בהמשך|אחשוב\s+על\s+זה)/i.test(clean)) {
        pushStage('hesitation', msg, clean);
        if (sawReadyOrDecision) changedMind = true;
      }
      if (/(?:אימון\s+ניסיון|שיעור\s+ניסיון|לבוא\s+לנסות)/i.test(clean)) {
        pushStage('trial', msg, clean);
      }
      if (/(?:רוצה\s+(?:להירשם|להצטרף|לסגור)|אני\s+בפנים|יאללה\s+נרשמ(?:ת|ים)|החלטתי\s+להצטרף)/i.test(clean)) {
        sawReadyOrDecision = true;
        pushStage('decision', msg, clean);
      }
      if (/(?:שילמתי|העברתי\s+בביט|ביצעתי\s+תשלום|אישור\s+תשלום|סלקתי)/i.test(clean)) {
        // Payment claim alone records 'payment' attempt — NEVER 'deal_verification'!
        pushStage('payment', msg, clean);
      }
    } else if (msg.direction === 'outbound') {
      if (/(?:מסלול|מנוי\s+חודשי|410|385|360|335|450|כרטיסיית\s+10|אפשרויות)/i.test(clean)) {
        if (!completedSet.has('options_presented')) {
          pushStage('options_presented', msg, 'הוצגו אפשרויות מסלול');
        }
      }
    }
  }

  // Strictly evidence-gated final stages (NEVER inferred from chat text!)
  if (params.dealVerified) {
    pushStage('deal_verification', null, 'אומת מול מקור אמין');
  }
  if (params.registered) {
    pushStage('registration', null, 'הרשמה מאומתת במערכת');
  }
  if (params.managerSummarySent) {
    pushStage('manager_summary', null, 'סיכום עסקה למנהל');
  }

  const lastMsg = ordered[ordered.length - 1];
  const lastMs = lastMsg ? Date.parse(lastMsg.createdAt) : NaN;
  const stoppedReplying = Boolean(
    lastMsg &&
      lastMsg.direction === 'outbound' &&
      !params.registered &&
      Number.isFinite(lastMs) &&
      nowMs - lastMs >= interruptedMs
  );
  const isInterrupted = Boolean(!params.registered && !params.dealVerified && stoppedReplying);
  const joinedWithoutTrial = Boolean(
    (params.registered || params.dealVerified) && !completedSet.has('trial')
  );

  return {
    timeline,
    completedStages: STAGE_ORDER.filter((s) => completedSet.has(s)),
    currentStage: timeline.length > 0 ? timeline[timeline.length - 1].stage : null,
    hasBacktracking,
    joinedWithoutTrial,
    isInterrupted,
    returnedAfterGap,
    changedMind,
    stoppedReplying,
  };
}

// ---------------------------------------------------------------------------
// PART 5 — Lost Lead Intelligence
// ---------------------------------------------------------------------------

export type LostLeadReason =
  | 'still_active_too_early'
  | 'explicitly_not_interested'
  | 'chose_competitor'
  | 'price_objection'
  | 'no_matching_schedule'
  | 'requested_callback'
  | 'postponed_decision'
  | 'unanswered_info_request'
  | 'disappeared_mid_chat'
  | 'unknown_non_progression';

export interface LostLeadAssessment {
  isLost: boolean;
  reason: LostLeadReason;
  confidence: number;
  lastStage: JourneyStageId | null;
  hoursSinceLastMessage: number;
  requiresManagerIntervention: boolean;
  hasFollowUpConsent: boolean;
  autoFollowUpAllowed: false; // NEVER auto-sends without policy & explicit consent!
  explanationHe: string;
}

export function assessLostLead(params: {
  messages: BiMessageInput[];
  journey: CustomerJourneyReport;
  converted?: boolean;
  hasFollowUpConsent?: boolean;
  nowMs?: number;
  lostThresholdHours?: number;
}): LostLeadAssessment {
  const nowMs = params.nowMs ?? Date.now();
  const threshold = params.lostThresholdHours ?? 24;
  const ordered = [...params.messages].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const lastMsg = ordered[ordered.length - 1];
  const lastMs = lastMsg ? Date.parse(lastMsg.createdAt) : NaN;
  const hours = Number.isFinite(lastMs)
    ? Math.max(0, Number(((nowMs - lastMs) / 3_600_000).toFixed(1)))
    : 0;
  const consent = Boolean(params.hasFollowUpConsent);

  if (params.converted) {
    return {
      isLost: false,
      reason: 'unknown_non_progression',
      confidence: 1,
      lastStage: params.journey.currentStage,
      hoursSinceLastMessage: hours,
      requiresManagerIntervention: false,
      hasFollowUpConsent: consent,
      autoFollowUpAllowed: false,
      explanationHe: 'הלקוח כבר הומר לעסקה מאומתת.',
    };
  }

  const allInbound = ordered
    .filter((m) => m.direction === 'inbound')
    .map((m) => sanitizePersistenceText(m.content, 240))
    .join(' ');
  const lastInbound =
    [...ordered].reverse().find((m) => m.direction === 'inbound')?.content ?? '';

  // Explicit signals take precedence over silence timer
  if (/(?:לא\s+מעוניינ(?:ת)?|תפסיקו\s+לשלוח|להפסיק\s+הודעות|הסרה|לא\s+רלוונטי|ויתרתי|לא\s+תודה\s+לא\s+צריך)/i.test(lastInbound)) {
    return {
      isLost: true,
      reason: 'explicitly_not_interested',
      confidence: 0.95,
      lastStage: params.journey.currentStage,
      hoursSinceLastMessage: hours,
      requiresManagerIntervention: false,
      hasFollowUpConsent: false,
      autoFollowUpAllowed: false,
      explanationHe: 'הלקוח ציין במפורש שאינו מעוניין — אין ליצור קשר יזום.',
    };
  }

  if (/(?:נרשמתי\s+למקום\s+אחר|סגרתי\s+בסטודיו\s+אחר|הלכתי\s+ל(?:חדר\s+כושר|סטודיו)\s+אחר|בחרתי\s+מקום\s+אחר)/i.test(allInbound)) {
    return {
      isLost: true,
      reason: 'chose_competitor',
      confidence: 0.93,
      lastStage: params.journey.currentStage,
      hoursSinceLastMessage: hours,
      requiresManagerIntervention: false,
      hasFollowUpConsent: consent,
      autoFollowUpAllowed: false,
      explanationHe: 'הלקוח בחר מקום אחר.',
    };
  }

  if (/(?:תחזרו\s+אליי|נדבר\s+שבוע\s+הבא|תזכירו\s+לי|תחזור\s+אליי\s+ב|אפשר\s+לחזור\s+אליי)/i.test(lastInbound)) {
    return {
      isLost: false,
      reason: 'requested_callback',
      confidence: 0.9,
      lastStage: params.journey.currentStage,
      hoursSinceLastMessage: hours,
      requiresManagerIntervention: true,
      hasFollowUpConsent: true,
      autoFollowUpAllowed: false,
      explanationHe: 'הלקוח ביקש שיחזרו אליו במועד מאוחר יותר.',
    };
  }

  // NEVER mark a lead lost only because of short silence!
  if (hours < threshold) {
    return {
      isLost: false,
      reason: 'still_active_too_early',
      confidence: 0.9,
      lastStage: params.journey.currentStage,
      hoursSinceLastMessage: hours,
      requiresManagerIntervention: Boolean(lastMsg && lastMsg.direction === 'inbound' && hours >= 2),
      hasFollowUpConsent: consent,
      autoFollowUpAllowed: false,
      explanationHe: `עברו ${hours} שעות בלבד — מוקדם מדי לסמן כליד אבוד.`,
    };
  }

  if (lastMsg?.direction === 'inbound') {
    return {
      isLost: true,
      reason: 'unanswered_info_request',
      confidence: 0.88,
      lastStage: params.journey.currentStage,
      hoursSinceLastMessage: hours,
      requiresManagerIntervention: true,
      hasFollowUpConsent: consent,
      autoFollowUpAllowed: false,
      explanationHe: 'הלקוח שאל/ביקש מידע ולא קיבל מענה מספק בזמן.',
    };
  }

  if (/(?:יקר|מחיר\s+גבוה|אין\s+תקציב)/i.test(allInbound) || SARCASM_PRICE_RE.test(allInbound)) {
    return {
      isLost: true,
      reason: 'price_objection',
      confidence: 0.86,
      lastStage: params.journey.currentStage,
      hoursSinceLastMessage: hours,
      requiresManagerIntervention: false,
      hasFollowUpConsent: consent,
      autoFollowUpAllowed: false,
      explanationHe: 'זוהתה התנגדות מחיר ללא התקדמות.',
    };
  }

  if (/(?:אין\s+שעה\s+מתאימה|השעות\s+לא\s+מתאימות|לא\s+מסתדר\s+לי\s+הלוז|אין\s+אימון\s+בשעות)/i.test(allInbound)) {
    return {
      isLost: true,
      reason: 'no_matching_schedule',
      confidence: 0.85,
      lastStage: params.journey.currentStage,
      hoursSinceLastMessage: hours,
      requiresManagerIntervention: false,
      hasFollowUpConsent: consent,
      autoFollowUpAllowed: false,
      explanationHe: 'הלקוח לא מצא שעה מתאימה בלוח האימונים.',
    };
  }

  if (/(?:אחשוב|נדבר\s+בהמשך|אחרי\s+החגים|עוד\s+חודש|לא\s+עכשיו)/i.test(allInbound)) {
    return {
      isLost: true,
      reason: 'postponed_decision',
      confidence: 0.82,
      lastStage: params.journey.currentStage,
      hoursSinceLastMessage: hours,
      requiresManagerIntervention: false,
      hasFollowUpConsent: consent,
      autoFollowUpAllowed: false,
      explanationHe: 'הלקוח דחה את ההחלטה.',
    };
  }

  return {
    isLost: true,
    reason: 'disappeared_mid_chat',
    confidence: 0.72,
    lastStage: params.journey.currentStage,
    hoursSinceLastMessage: hours,
    requiresManagerIntervention: false,
    hasFollowUpConsent: consent,
    autoFollowUpAllowed: false,
    explanationHe: `הלקוח הפסיק לענות באמצע השיחה (${hours} שעות).`,
  };
}

// ---------------------------------------------------------------------------
// PART 8 — Internal Customer Summary Engine (Non-Deal Summary)
// ---------------------------------------------------------------------------

export interface InternalConversationSummary {
  summaryType: 'conversation_summary'; // strictly separated from 'deal_summary'
  dedupHash: string;
  whatCustomerWanted: string;
  questionsAsked: string[];
  whatWasOffered: string[];
  answersReceivedCount: number;
  stillMissing: string[];
  currentStage: JourneyStageId | null;
  requiresManagerIntervention: boolean;
  hasServiceRequest: boolean;
  hasOpenProcess: boolean;
  formattedSummaryHe: string;
}

export function computeSummaryDedupHash(params: {
  conversationId: string;
  currentStage: JourneyStageId | null;
  primaryGoal: MotivationGoalCategory;
  openProcessCount: number;
  hasServiceRequest: boolean;
  requiresManagerIntervention: boolean;
}): string {
  const sig = `${params.conversationId}|${params.currentStage ?? 'none'}|${params.primaryGoal}|${params.openProcessCount}|${params.hasServiceRequest ? 1 : 0}|${params.requiresManagerIntervention ? 1 : 0}`;
  return crypto.createHash('sha256').update(sig).digest('hex').slice(0, 16);
}

export function shouldRegenerateSummary(prevHash: string | null | undefined, nextHash: string): boolean {
  return prevHash !== nextHash;
}

export function buildConversationSummary(params: {
  conversationId: string;
  messages: BiMessageInput[];
  motivation?: CustomerMotivationProfile;
  attribution?: SalesAttributionReport;
  journey?: CustomerJourneyReport;
  hasOpenProcess?: boolean;
  openProcessCount?: number;
  hasServiceRequest?: boolean;
  requiresManagerIntervention?: boolean;
}): InternalConversationSummary {
  const motivation = params.motivation ?? extractCustomerMotivation(params.messages);
  const attribution = params.attribution ?? extractSalesAttribution({ messages: params.messages, motivation });
  const journey = params.journey ?? reconstructCustomerJourney({ messages: params.messages });

  const outbound = params.messages.filter((m) => m.direction === 'outbound');
  const offeredSet = new Set<string>();
  for (const m of outbound) {
    if (/ניסיון|50\s*₪/.test(m.content)) offeredSet.add('אימון ניסיון (50 ₪)');
    if (/410/.test(m.content)) offeredSet.add('מנוי חודשי (410 ₪)');
    if (/385/.test(m.content)) offeredSet.add('מנוי תלת-חודשי');
    if (/360/.test(m.content)) offeredSet.add('מנוי חצי-שנתי');
    if (/335/.test(m.content)) offeredSet.add('מנוי שנתי');
    if (/450|כרטיסיית\s+10/.test(m.content)) offeredSet.add('כרטיסיית 10 כניסות');
  }

  const stillMissing: string[] = [];
  if (motivation.primaryGoal.status === 'unknown') stillMissing.push('מטרת ההצטרפות');
  if (attribution.firstTouch.status === 'unknown') stillMissing.push('מקור הגעה');
  if (!journey.completedStages.includes('deal_verification') && journey.completedStages.includes('payment')) {
    stillMissing.push('אימות תשלום מול מקור אמין');
  }

  const hasServiceRequest = Boolean(params.hasServiceRequest);
  const hasOpenProcess = Boolean(params.hasOpenProcess);
  const requiresMgr = Boolean(
    params.requiresManagerIntervention ||
      params.messages.some((m) => m.direction === 'inbound' && /(?:מנהל|נציג\s+אנושי|לדבר\s+עם\s+מישהו)/.test(m.content))
  );

  const wanted =
    motivation.primaryGoal.status !== 'unknown'
      ? MOTIVATION_GOAL_LABELS_HE[motivation.primaryGoal.category]
      : 'לא צוינה מטרה מפורשת בשיחה';

  const dedupHash = computeSummaryDedupHash({
    conversationId: params.conversationId,
    currentStage: journey.currentStage,
    primaryGoal: motivation.primaryGoal.category,
    openProcessCount: params.openProcessCount ?? (hasOpenProcess ? 1 : 0),
    hasServiceRequest,
    requiresManagerIntervention: requiresMgr,
  });

  const formattedSummaryHe = [
    `סיכום שיחה פנימי (ללא עסקה מאומתת):`,
    `• מה הלקוח רצה: ${wanted}`,
    `• שאלות שנשאלו: ${attribution.questionsBeforeSignup.length}`,
    `• מה הוצע: ${offeredSet.size > 0 ? Array.from(offeredSet).join(', ') : 'טרם הוצעו מסלולים'}`,
    `• חסר להשלמה: ${stillMissing.length > 0 ? stillMissing.join(', ') : 'אין מידע חסר קריטי'}`,
    `• שלב נוכחי: ${journey.currentStage ? JOURNEY_STAGE_LABELS_HE[journey.currentStage] : 'פתיחה'}`,
    `• התערבות מנהל: ${requiresMgr ? 'נדרשת' : 'לא נדרשת'}`,
    `• בקשת שירות פתוחה: ${hasServiceRequest ? 'כן' : 'לא'} | תהליך פתוח: ${hasOpenProcess ? 'כן' : 'לא'}`,
  ].join('\n');

  return {
    summaryType: 'conversation_summary',
    dedupHash,
    whatCustomerWanted: wanted,
    questionsAsked: attribution.questionsBeforeSignup,
    whatWasOffered: Array.from(offeredSet),
    answersReceivedCount: outbound.length,
    stillMissing,
    currentStage: journey.currentStage,
    requiresManagerIntervention: requiresMgr,
    hasServiceRequest,
    hasOpenProcess,
    formattedSummaryHe,
  };
}

// ---------------------------------------------------------------------------
// PART 9 — Manager Daily Intelligence Builder (Real data ONLY!)
// ---------------------------------------------------------------------------

export interface ManagerDailyIntelligenceReport {
  dateIso: string;
  dataOrigin: DataOrigin;
  verifiedDealsToday: number;
  newLeadsToday: number;
  waitingReplyCount: number;
  openServiceProcessesCount: number;
  dealsPendingVerificationCount: number;
  commonJoiningReasons: Array<{ key: string; labelHe: string; count: number }>;
  customerGoals: Array<{ key: MotivationGoalCategory; labelHe: string; count: number }>;
  recurringObjections: Array<{ key: string; count: number }>;
  managerCallbackRequests: number;
  openFaultsCount: number;
  interruptedConversationsCount: number;
  narrativeSummaryHe: string;
  honestyNoteHe: string;
}

export function buildManagerDailyNarrative(stats: {
  verifiedDealsToday: number;
  topReasonLabelHe: string | null;
  newLeadsToday: number;
  nonProgressedCount: number;
  openServiceProcessesCount: number;
}): string {
  const reasonSentence = stats.topReasonLabelHe
    ? `הסיבה הנפוצה ביותר שהלקוחות ציינו היא ${stats.topReasonLabelHe}.`
    : 'לא נרשמה סיבת הצטרפות מובהקת מהשיחות היום.';
  return `היום נרשמו ${stats.verifiedDealsToday} עסקאות מאומתות ו-${stats.newLeadsToday} לידים חדשים. ${reasonSentence} ${stats.nonProgressedCount} לקוחות התעניינו אך לא התקדמו. קיימות ${stats.openServiceProcessesCount} פניות שירות פתוחות.`;
}

// ---------------------------------------------------------------------------
// PART 10 — Additive BI Schema Migration (NEVER auto-runs on live DB!)
// ---------------------------------------------------------------------------

export function isBusinessIntelligenceMigrated(targetDb: Database.Database): boolean {
  try {
    const row = targetDb
      .prepare(
        "SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name IN ('bi_schema_meta','bi_deal_summaries','bi_conversation_summaries','bi_customer_profile_corrections')"
      )
      .get() as { cnt: number };
    return row.cnt === 4;
  } catch {
    return false;
  }
}

export function runBusinessIntelligenceMigration(targetDb: Database.Database): {
  applied: boolean;
  schemaVersion: number;
  alreadyCurrent: boolean;
} {
  targetDb.pragma('busy_timeout = 5000');
  const already = isBusinessIntelligenceMigrated(targetDb);

  const tx = targetDb.transaction(() => {
    targetDb.exec(`
      CREATE TABLE IF NOT EXISTS bi_schema_meta (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL,
        description TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bi_deal_summaries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        idempotency_key TEXT NOT NULL UNIQUE,
        deal_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        customer_ref_hash TEXT NOT NULL,
        deal_type TEXT NOT NULL CHECK (deal_type IN ('new_deal','renewal','upgrade','returning_customer')),
        verification_source TEXT NOT NULL,
        verification_status TEXT NOT NULL CHECK (verification_status IN ('verified','pending_verification','rejected_untrusted_source')),
        data_origin TEXT NOT NULL CHECK (data_origin IN ('production','test','simulated')),
        plan_name TEXT NOT NULL,
        first_touch_category TEXT NOT NULL,
        main_motivation_category TEXT NOT NULL,
        decision_drivers_json TEXT NOT NULL DEFAULT '[]',
        conversion_trigger_category TEXT NOT NULL,
        formatted_summary TEXT NOT NULL,
        dispatch_status TEXT NOT NULL,
        delivery_confirmed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bi_deals_created
        ON bi_deal_summaries(created_at DESC, verification_status, data_origin);

      CREATE INDEX IF NOT EXISTS idx_bi_deals_conv
        ON bi_deal_summaries(conversation_id, customer_ref_hash);

      CREATE TABLE IF NOT EXISTS bi_conversation_summaries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL,
        customer_ref_hash TEXT NOT NULL,
        dedup_hash TEXT NOT NULL UNIQUE,
        current_stage TEXT,
        primary_goal TEXT NOT NULL,
        summary_text TEXT NOT NULL,
        requires_manager INTEGER NOT NULL DEFAULT 0,
        has_open_process INTEGER NOT NULL DEFAULT 0,
        has_service_request INTEGER NOT NULL DEFAULT 0,
        data_origin TEXT NOT NULL CHECK (data_origin IN ('production','test','simulated')),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bi_conv_sum_conv
        ON bi_conversation_summaries(conversation_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS bi_customer_profile_corrections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_ref_hash TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        field_name TEXT NOT NULL,
        corrected_value TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bi_prof_corr_ref
        ON bi_customer_profile_corrections(customer_ref_hash, conversation_id);
    `);

    const ver = targetDb
      .prepare('SELECT version FROM bi_schema_meta WHERE version = ?')
      .get(BI_SCHEMA_VERSION) as { version: number } | undefined;
    if (!ver) {
      targetDb
        .prepare('INSERT INTO bi_schema_meta (version, applied_at, description) VALUES (?, ?, ?)')
        .run(
          BI_SCHEMA_VERSION,
          new Date().toISOString(),
          'Initial additive BI schema: deal summaries, conversation summaries, profile corrections'
        );
    }
  });

  tx();
  return { applied: true, schemaVersion: BI_SCHEMA_VERSION, alreadyCurrent: already };
}

// ---------------------------------------------------------------------------
// Read-Only Production Readiness Inspector (ZERO writes!)
// ---------------------------------------------------------------------------

export interface ProductionReadinessReport {
  checkedAt: string;
  integrityCheckOk: boolean;
  integrityDetail: string;
  messagesTableExists: boolean;
  messagesIdTypeIsText: boolean;
  foreignKeysEnabled: boolean;
  journalMode: string;
  persistenceMigrated: boolean;
  biMigrated: boolean;
  existingIndexesCount: number;
  requiredCoreTablesPresent: string[];
  missingCoreTables: string[];
  manualApprovalRequiredItems: string[];
  overallStatus: 'ready_with_pending_migrations' | 'ready' | 'needs_attention';
  disclaimerHe: string;
}

export function inspectProductionReadinessReadOnly(targetDb: Database.Database): ProductionReadinessReport {
  let integrityDetail = 'unknown';
  let integrityCheckOk = false;
  try {
    const ic = targetDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
    integrityDetail = ic[0]?.integrity_check ?? 'unknown';
    integrityCheckOk = integrityDetail === 'ok';
  } catch (err) {
    integrityDetail = sanitizeLogText(err instanceof Error ? err.message : String(err));
  }

  let foreignKeysEnabled = false;
  let journalMode = 'unknown';
  try {
    const fk = targetDb.pragma('foreign_keys') as Array<{ foreign_keys: number }>;
    foreignKeysEnabled = fk[0]?.foreign_keys === 1;
    const jm = targetDb.pragma('journal_mode') as Array<{ journal_mode: string }>;
    journalMode = jm[0]?.journal_mode ?? 'unknown';
  } catch {
    // ignore readonly limitations safely
  }

  const allTables = new Set(
    (
      targetDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name)
  );

  const coreTables = ['conversations', 'messages', 'conversation_state', 'leads', 'customers', 'handoff_alerts'];
  const present = coreTables.filter((t) => allTables.has(t));
  const missing = coreTables.filter((t) => !allTables.has(t));

  const messagesTableExists = allTables.has('messages');
  let messagesIdTypeIsText = false;
  if (messagesTableExists) {
    const cols = targetDb.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string; type: string }>;
    const idCol = cols.find((c) => c.name === 'id');
    messagesIdTypeIsText = Boolean(idCol && idCol.type.toUpperCase().includes('TEXT'));
  }

  const idxRow = targetDb
    .prepare("SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'index'")
    .get() as { cnt: number };

  const persistenceMigrated = isAutonomyPersistenceMigrated(targetDb);
  const biMigrated = isBusinessIntelligenceMigrated(targetDb);

  const manualApprovalRequiredItems: string[] = [];
  if (!persistenceMigrated) {
    manualApprovalRequiredItems.push('הרצת runAutonomyPersistenceMigration על עותק מגובה ולאחר אישור מנהל.');
  }
  if (!biMigrated) {
    manualApprovalRequiredItems.push('הרצת runBusinessIntelligenceMigration על עותק מגובה ולאחר אישור מנהל.');
  }
  manualApprovalRequiredItems.push('חיבור והפעלת אימות תשלומים אמיתי מול Grow / Morning לפני סימון עסקאות כמאומתות אוטומטית.');
  manualApprovalRequiredItems.push('אישור ידני לפני הפעלת שליחה חיה של סיכומי עסקאות למספרי המנהלים המורשים.');

  let overallStatus: ProductionReadinessReport['overallStatus'] = 'ready';
  if (!integrityCheckOk || missing.length > 0 || (messagesTableExists && !messagesIdTypeIsText)) {
    overallStatus = 'needs_attention';
  } else if (!persistenceMigrated || !biMigrated) {
    overallStatus = 'ready_with_pending_migrations';
  }

  return {
    checkedAt: new Date().toISOString(),
    integrityCheckOk,
    integrityDetail,
    messagesTableExists,
    messagesIdTypeIsText,
    foreignKeysEnabled,
    journalMode,
    persistenceMigrated,
    biMigrated,
    existingIndexesCount: idxRow.cnt,
    requiredCoreTablesPresent: present,
    missingCoreTables: missing,
    manualApprovalRequiredItems,
    overallStatus,
    disclaimerHe:
      'בדיקת מוכנות לייצור מתבצעת בקריאה בלבד ואינה מריצה מיגרציות או שינויים על מסד הנתונים החי.',
  };
}

// Re-export helpers for single-source convenience across routes/tests
export { hashCustomerRef, sanitizePersistenceText };
