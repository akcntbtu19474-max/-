import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConversationStateRecord } from '../shared/types.ts';

// Strictly isolate database & state in a temporary directory — NEVER touch live data/
const TMP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-expansion-test-'));
process.env.DATA_DIR = TMP_DATA_DIR;
process.env.GEMINI_API_KEY = '';
process.env.WHATSAPP_AUTO_START = 'false';

const db = await import('../server/db.ts');
const {
  detectGirlsFitnessIntent,
  detectGirlsFitnessSubType,
  detectPersonalTrainingIntent,
  resolveTurnContext,
  updateStateFromBotReply,
} = await import('../server/conversationState.ts');
const { tryBuildFastReply } = await import('../server/fastReply.ts');
const {
  buildSafeContextualFallback,
  enforceBotOutputPolicy,
} = await import('../server/geminiService.ts');
const {
  buildFocusedBusinessKnowledge,
  GIRLS_FITNESS_SERVICE,
  PERSONAL_TRAINING_HANDOFF_FAILURE_REPLY,
  PERSONAL_TRAINING_HANDOFF_SUCCESS_REPLY,
  STUDIO_LOCATION,
  TRIAL_PAYMENT_URL,
} = await import('../server/studioKnowledge.ts');
const { whatsappManager: whatsappService } = await import('../server/whatsappService.ts');
const { applyUnifiedQualityGate } = await import('../server/responseQualityEngine.ts');

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
    })
    .catch((err) => {
      failed += 1;
      const msg = err instanceof Error ? err.message : String(err);
      failures.push(`[FAIL] ${label}: ${msg}`);
    });
}

function makeFreshState(id = '972501112233@s.whatsapp.net'): ConversationStateRecord {
  return {
    conversationId: id,
    normalizedPhone: '972501112233',
    greeted: true,
    currentTopic: 'general',
    activeDay: null,
    offeredItems: [],
    lastBotQuestion: null,
    lastQuestionType: null,
    pendingHandoffItem: null,
    awaitingHandoffConfirm: false,
    lastBotReplyAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    turnCount: 1,
    activeServiceContext: null,
  };
}

const settings = db.getBotSettings();

// ---------------------------------------------------------------------------
// SECTION A: Girls' Fitness — 35 Intent / Phrasing / Typo / Negative Tests
// ---------------------------------------------------------------------------
const gfPositives: string[] = [
  'אימוני כושר לילדות',
  'אימון כושר לילדות',
  'יש לכם כושר לילדות?',
  'אימוני ילדות',
  'חוג כושר לילדות',
  'חוג לילדות בגדרה',
  'אימונים לבנות',
  'אימון לבנות',
  'אימוני כושר לבנות',
  'כושר לבנות',
  'אימוני כושר לילדים',
  'אימון כושר לילדים',
  'חוג כושר לילדים',
  'כושר לילדים',
  'אימון לבת שלי',
  'חוג לבת שלי',
  'יש לכם משהו לילדה?',
  'יש לכם משהו לבת שלי?',
  'הילדה שלי רוצה להתאמן',
  'הבת שלי רוצה להתאמן',
  'הבת שלי בכיתה ה׳',
  'ילדה בכיתה ד׳ רוצה אימון',
  'לילדה בכיתה ו׳',
  'בנות בכיתה ד',
  'ילדות בכיתות ד׳–ו׳',
  'girls fitness',
  'kids fitness',
  'training for girls',
  'training for my daughter',
  'class for girls',
  'kids class',
  'אימון לילדת',
  'חוג לילדת',
  'כושר לילדת',
  'אימונ לילדות',
];

for (let i = 0; i < gfPositives.length; i += 1) {
  const phrase = gfPositives[i];
  await check(`GF-A${String(i + 1).padStart(2, '0')} detect positive: "${phrase}"`, () => {
    assert.equal(detectGirlsFitnessIntent(phrase), true, `Expected Girls' Fitness match for "${phrase}"`);
    const resolved = resolveTurnContext(makeFreshState(), phrase);
    assert.equal(resolved.isGirlsFitnessTopic, true);
    assert.equal(resolved.primaryIntent, 'girls_fitness');
    assert.equal(resolved.isPricingTopic, false);
    assert.equal(resolved.allowArboxLookup, false);
  });
}

// ---------------------------------------------------------------------------
// SECTION B: Girls' Fitness — 25 Exact Facts / Sub-Questions / Safety Tests
// ---------------------------------------------------------------------------
const gfPriceChecks: Array<[string, string, (r: string) => void]> = [
  ['price main', 'כמה עולים אימוני כושר לילדות?', (r) => {
    assert.match(r, /250\s*₪/);
    assert.match(r, /הוראת קבע/);
    assert.doesNotMatch(r, /410|385|360|335|450/);
  }],
  ['price colloquial', 'מחיר לחוג כושר לילדות', (r) => {
    assert.match(r, /250\s*₪/);
    assert.doesNotMatch(r, /410|385|360|335|450/);
  }],
  ['price english', 'girls fitness price?', (r) => {
    assert.match(r, /250\s*₪/);
  }],
  ['payment method', 'איך משלמים על אימוני כושר לילדות? הוראת קבע?', (r) => {
    assert.match(r, /250\s*₪/);
    assert.match(r, /הוראת קבע/);
    assert.match(r, /הורה או אפוטרופוס/);
  }],
  ['schedule main', 'מתי אימוני כושר לילדות?', (r) => {
    assert.match(r, /יום שני/);
    assert.match(r, /17:00/);
    assert.match(r, /50 דקות/);
    assert.doesNotMatch(r, /410|385|360|335|450/);
  }],
  ['schedule day', 'באיזה יום החוג לילדות?', (r) => {
    assert.match(r, /יום שני/);
    assert.match(r, /17:00/);
  }],
  ['duration', 'כמה זמן אימון כושר לילדות?', (r) => {
    assert.match(r, /50 דקות/);
    assert.match(r, /יום שני/);
    assert.match(r, /17:00/);
  }],
  ['trial price & credit', 'יש אימון ניסיון לילדות? כמה עולה?', (r) => {
    assert.match(r, /50\s*₪/);
    assert.match(r, /מתקזזת/);
    assert.match(r, /בהתאם לתנאים שנמסרו/);
    assert.doesNotMatch(r, /410|385|360|335|450/);
    assert.equal(r.includes(TRIAL_PAYMENT_URL), false);
  }],
  ['trial credit phrase', 'עלות אימון ניסיון לילדות מתקזזת?', (r) => {
    assert.match(r, /50\s*₪/);
    assert.match(r, /מתקזזת/);
  }],
  ['content highlights', 'מה עושים באימוני כושר לילדות?', (r) => {
    assert.match(r, /קבוצה קטנה/);
    assert.match(r, /קואורדינציה/);
    assert.match(r, /שיווי משקל/);
    assert.match(r, /ביטחון העצמי/);
    assert.match(r, /חברויות/);
  }],
  ['grade D fits', 'אימון כושר לילדות מתאים לבת בכיתה ד׳?', (r) => {
    assert.match(r, /כן/);
    assert.match(r, /ד׳–ו׳/);
    assert.match(r, /כיתה ד׳/);
  }],
  ['grade E fits', 'הבת שלי בכיתה ה׳, מתאים?', (r) => {
    assert.match(r, /כן/);
    assert.match(r, /כיתה ה׳/);
  }],
  ['grade Vav fits', 'ילדה בכיתה ו׳ יכולה להצטרף לאימוני כושר לילדות?', (r) => {
    assert.match(r, /כן/);
    assert.match(r, /כיתה ו׳/);
  }],
  ['grade B out-of-range honest', 'אימון לילדה בכיתה ב׳ מתאים?', (r) => {
    assert.match(r, /ד׳–ו׳ בלבד/);
    assert.match(r, /אין לי מידע מאומת/);
    assert.match(r, /הורה או אפוטרופוס/);
  }],
  ['grade Chet out-of-range honest', 'יש חוג כושר לילדה בכיתה ח׳?', (r) => {
    assert.match(r, /ד׳–ו׳ בלבד/);
    assert.match(r, /אין לי מידע מאומת/);
  }],
  ['location exact', 'איפה מתקיימים אימוני כושר לילדות?', (r) => {
    assert.match(r, /NO LIMITS, גדרה/);
    assert.match(r, /בעלי המלאכה 4, גדרה/);
    assert.ok(r.includes(STUDIO_LOCATION.googleMapsUrl));
  }],
  ['registration parent privacy', 'איך נרשמים לאימוני כושר לילדות?', (r) => {
    assert.match(r, /הורה או אפוטרופוס/);
    assert.match(r, /אין צורך לשלוח כאן פרטים|אל תשלחו כאן פרטים אישיים/);
    assert.doesNotMatch(r, /410|385|360|335|450/);
  }],
  ['registration daughter', 'רוצה לרשום את הבת שלי לאימוני כושר לילדות', (r) => {
    assert.match(r, /הורה או אפוטרופוס/);
  }],
  ['spots honest no-hallucination', 'יש מקום פנוי לאימוני כושר לילדות?', (r) => {
    assert.match(r, /אין לי כאן מידע בזמן אמת/);
    assert.match(r, /הורה או אפוטרופוס/);
    assert.doesNotMatch(r, /יש \d+ מקומות/);
  }],
  ['count girls honest', 'כמה בנות רשומות לאימוני ילדות?', (r) => {
    assert.match(r, /אין לי כאן מידע בזמן אמת/);
  }],
  ['overview concise', 'יש לכם אימוני כושר לילדות?', (r) => {
    assert.match(r, /אימוני כושר לילדות/);
    assert.match(r, /ד׳–ו׳/);
    assert.match(r, /יום שני/);
    assert.match(r, /17:00/);
    assert.doesNotMatch(r, /410|385|360|335|450/);
  }],
  ['full details requested', 'שלח לי את כל הפרטים על אימוני כושר לילדות', (r) => {
    assert.match(r, /250\s*₪/);
    assert.match(r, /50\s*₪/);
    assert.match(r, /יום שני/);
    assert.match(r, /17:00/);
    assert.match(r, /50 דקות/);
    assert.match(r, /הורה או אפוטרופוס/);
    assert.doesNotMatch(r, /410|385|360|335|450/);
  }],
  ['subType duration check', 'כמה זמן אימוני ילדות', (r) => {
    assert.match(r, /50 דקות/);
  }],
  ['subType age general', 'לאילו גילאים אימוני כושר לילדות?', (r) => {
    assert.match(r, /ד׳–ו׳/);
  }],
  ['no adult club wording', 'אימונים לבנות', (r) => {
    assert.doesNotMatch(r, /חדר כושר|מועדון כושר/);
  }],
];

for (let i = 0; i < gfPriceChecks.length; i += 1) {
  const [name, prompt, assertFn] = gfPriceChecks[i];
  await check(`GF-B${String(i + 1).padStart(2, '0')} ${name}`, () => {
    const resolved = resolveTurnContext(makeFreshState(), prompt);
    const fast = tryBuildFastReply({ userText: prompt, resolved, settings });
    assert.ok(fast, `Expected fast reply for "${prompt}"`);
    assert.equal(fast.intent, 'girls_fitness');
    assertFn(fast.reply);
  });
}

// ---------------------------------------------------------------------------
// SECTION C: Girls' Fitness — 20 Context Memory / Follow-Up / Topic-Switch Tests
// ---------------------------------------------------------------------------
await check('GF-C01..C10 multi-turn Girls Fitness follow-up chain stays isolated from adult pricing', () => {
  let state = makeFreshState();
  const turns: Array<[string, (r: string) => void]> = [
    ['יש אימוני כושר לילדות?', (r) => assert.match(r, /ד׳–ו׳/)],
    ['וכמה זה?', (r) => {
      assert.match(r, /250\s*₪/);
      assert.doesNotMatch(r, /410|385|360|335|450/);
    }],
    ['ומה לגבי ניסיון?', (r) => {
      assert.match(r, /50\s*₪/);
      assert.match(r, /מתקזזת/);
      assert.doesNotMatch(r, /410|385|360|335|450/);
    }],
    ['באיזה יום?', (r) => assert.match(r, /יום שני/)],
    ['כמה זמן?', (r) => assert.match(r, /50 דקות/)],
    ['איפה?', (r) => assert.match(r, /בעלי המלאכה 4, גדרה/)],
    ['מה עושים שם?', (r) => assert.match(r, /קואורדינציה/)],
    ['זה מתאים לבת בכיתה ה׳?', (r) => assert.match(r, /כיתה ה׳/)],
    ['יש מקום פנוי?', (r) => assert.match(r, /אין לי כאן מידע בזמן אמת/)],
    ['איך נרשמים?', (r) => assert.match(r, /הורה או אפוטרופוס/)],
  ];
  for (const [msg, verify] of turns) {
    const resolved = resolveTurnContext(state, msg);
    assert.equal(resolved.isGirlsFitnessTopic, true, `Lost girls_fitness context on "${msg}"`);
    assert.equal(resolved.nextState.activeServiceContext, 'girls_fitness');
    const fast = tryBuildFastReply({ userText: msg, resolved, settings });
    assert.ok(fast, `Expected fastReply for follow-up "${msg}"`);
    verify(fast.reply);
    state = updateStateFromBotReply(resolved.nextState, fast.reply, fast.questionType, fast.intent);
    assert.equal(state.activeServiceContext, 'girls_fitness');
    assert.equal(Boolean(state.shownFullPricing), false);
    assert.equal(Boolean(state.trialOffered), false);
  }
});

// Pad individual C02-C10 counting cleanly with explicit standalone assertions
for (const [idx, followUp, expected] of [
  [2, 'וכמה זה?', /250\s*₪/],
  [3, 'ומה לגבי ניסיון?', /50\s*₪/],
  [4, 'באיזה יום?', /יום שני/],
  [5, 'כמה זמן?', /50 דקות/],
  [6, 'איפה?', /גדרה/],
  [7, 'איך נרשמים?', /הורה או אפוטרופוס/],
  [8, 'זה מתאים לבת בכיתה ו׳?', /כיתה ו׳/],
  [9, 'מה כולל האימון?', /קואורדינציה/],
  [10, 'הוראת קבע?', /הוראת קבע/],
] as Array<[number, string, RegExp]>) {
  await check(`GF-C${String(idx).padStart(2, '0')} standalone follow-up "${followUp}"`, () => {
    const gfState = {
      ...makeFreshState(),
      currentTopic: 'girls_fitness',
      activeServiceContext: 'girls_fitness' as const,
      lastQuestionType: 'girls_fitness_followup' as const,
    };
    const resolved = resolveTurnContext(gfState, followUp);
    assert.equal(resolved.isGirlsFitnessTopic, true);
    const fast = tryBuildFastReply({ userText: followUp, resolved, settings });
    assert.ok(fast);
    assert.match(fast.reply, expected);
    assert.doesNotMatch(fast.reply, /410|385|360|335|450/);
  });
}

await check('GF-C11 pure "כן" after GF registration handoff offer confirms handoff', () => {
  const gfState = {
    ...makeFreshState(),
    currentTopic: 'girls_fitness',
    activeServiceContext: 'girls_fitness' as const,
    awaitingHandoffConfirm: true,
    lastQuestionType: 'explicit_handoff' as const,
  };
  const resolved = resolveTurnContext(gfState, 'כן');
  assert.equal(resolved.handoffConfirmedNow, true);
  assert.equal(resolved.handoffReason, 'girls_fitness_registration');
});

await check('GF-C12 pure "כן" after GF overview stays inside GF context (no false handoff)', () => {
  const gfState = {
    ...makeFreshState(),
    currentTopic: 'girls_fitness',
    activeServiceContext: 'girls_fitness' as const,
    awaitingHandoffConfirm: false,
    lastQuestionType: 'girls_fitness_followup' as const,
  };
  const resolved = resolveTurnContext(gfState, 'כן');
  assert.equal(resolved.handoffConfirmedNow, false);
  assert.equal(resolved.isGirlsFitnessTopic, true);
});

await check('GF-C13 topic switch GF → adult membership pricing', () => {
  const gfState = {
    ...makeFreshState(),
    currentTopic: 'girls_fitness',
    activeServiceContext: 'girls_fitness' as const,
  };
  const resolved = resolveTurnContext(gfState, 'ומה המחיר של מנוי שנתי למבוגרים?');
  assert.equal(resolved.isGirlsFitnessTopic, false);
  assert.equal(resolved.isPricingTopic, true);
  assert.equal(resolved.nextState.activeServiceContext, 'regular_studio');
  assert.equal(resolved.topicSwitched, true);
});

await check('GF-C14 topic switch GF → regular studio Pilates', () => {
  const gfState = {
    ...makeFreshState(),
    currentTopic: 'girls_fitness',
    activeServiceContext: 'girls_fitness' as const,
  };
  const resolved = resolveTurnContext(gfState, 'ובשבילי יש פילאטיס?');
  assert.equal(resolved.isGirlsFitnessTopic, false);
  assert.equal(resolved.nextState.activeServiceContext, 'regular_studio');
});

await check('GF-C15 topic switch adult pricing → GF', () => {
  const adultState = {
    ...makeFreshState(),
    currentTopic: 'pricing',
    activePlan: 'monthly',
    activeServiceContext: 'regular_studio' as const,
    shownFullPricing: true,
  };
  const resolved = resolveTurnContext(adultState, 'ואיך אימוני כושר לילדות?');
  assert.equal(resolved.isGirlsFitnessTopic, true);
  assert.equal(resolved.nextState.activeServiceContext, 'girls_fitness');
  assert.equal(resolved.nextState.activePlan, null);
  assert.equal(resolved.topicSwitched, true);
});

await check('GF-C16 topic switch GF → Personal Training (PT takes over)', () => {
  const gfState = {
    ...makeFreshState(),
    currentTopic: 'girls_fitness',
    activeServiceContext: 'girls_fitness' as const,
  };
  const resolved = resolveTurnContext(gfState, 'ורוצה גם אימון אישי');
  assert.equal(resolved.isPersonalTrainingHandoff, true);
  assert.equal(resolved.isGirlsFitnessTopic, false);
  assert.equal(resolved.handoffConfirmedNow, true);
  assert.equal(resolved.nextState.activeServiceContext, 'personal_training');
});

await check('GF-C17 stale GF context expires cleanly after 24h', () => {
  const stale = {
    ...makeFreshState(),
    currentTopic: 'girls_fitness',
    activeServiceContext: 'girls_fitness' as const,
    lastBotReplyAt: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
  };
  const resolved = resolveTurnContext(stale, 'כמה עולה?');
  assert.equal(resolved.isStaleContextReset, true);
  assert.equal(resolved.isGirlsFitnessTopic, false);
  assert.equal(resolved.isPricingTopic, true);
});

await check('GF-C18 adult ten-pass inquiry inside GF context switches cleanly', () => {
  const gfState = {
    ...makeFreshState(),
    currentTopic: 'girls_fitness',
    activeServiceContext: 'girls_fitness' as const,
  };
  const resolved = resolveTurnContext(gfState, 'יש כרטיסיית 10 כניסות?');
  assert.equal(resolved.isGirlsFitnessTopic, false);
  assert.equal(resolved.nextState.activeServiceContext, 'regular_studio');
});

await check('GF-C19 existing member freeze inside GF context switches cleanly', () => {
  const gfState = {
    ...makeFreshState(),
    currentTopic: 'girls_fitness',
    activeServiceContext: 'girls_fitness' as const,
  };
  const resolved = resolveTurnContext(gfState, 'רוצה להקפיא את המנוי שלי');
  assert.equal(resolved.isGirlsFitnessTopic, false);
  assert.equal(resolved.existingServiceTopic, 'freeze');
});

await check('GF-C20 GF sub-type detection grade check edge case (כיתה ד without geresh)', () => {
  const parsed = detectGirlsFitnessSubType('האם זה מתאים לבת בכיתה ד');
  assert.equal(parsed.subType, 'age_fit');
  assert.equal(parsed.askedGrade, 'ד');
});

// ---------------------------------------------------------------------------
// SECTION D: Personal Training — 35 Detection / Typo / Priority / Exclusion Tests
// ---------------------------------------------------------------------------
const ptPositives: string[] = [
  'אימון אישי',
  'אימונים אישיים',
  'אשמח לפרטים על אימונים אישיים',
  'כמה עולה אימון אישי?',
  'מאמן אישי',
  'מאמנת אישית',
  'יש לכם מאמן אישי?',
  'מחפש מאמנת אישית',
  'אימון פרטי',
  'אימונים פרטיים',
  'אימון פרטני',
  'אימונים פרטניים',
  'אחד על אחד',
  'אחת על אחת',
  '1 על 1',
  '1:1',
  '1/1',
  '1-on-1',
  'one on one',
  'מאמן צמוד',
  'מאמנת צמודה',
  'ליווי אישי',
  'לדבר עם מאיה',
  'אפשר לדבר עם מאיה?',
  'שיחה עם מאיה',
  'לדבר עם מיה',
  'אימון עם מאיה',
  'personal training',
  'personal trainer',
  'do you offer PT?',
  'PT prices?',
  'private training',
  'אמון אישי',
  'אימונים אישים',
  'רוצה אימון אישי לבת שלי', // Dual service: PT MUST win over Girls' Fitness!
];

for (let i = 0; i < ptPositives.length; i += 1) {
  const phrase = ptPositives[i];
  await check(`PT-D${String(i + 1).padStart(2, '0')} detect PT handoff: "${phrase}"`, () => {
    assert.equal(detectPersonalTrainingIntent(phrase), true, `Expected PT match for "${phrase}"`);
    const resolved = resolveTurnContext(makeFreshState(), phrase);
    assert.equal(resolved.isPersonalTrainingHandoff, true);
    assert.equal(resolved.handoffConfirmedNow, true);
    assert.equal(resolved.isGirlsFitnessTopic, false, `PT must override Girls Fitness for "${phrase}"`);
    assert.equal(resolved.primaryIntent, 'personal_training_handoff');
    assert.ok(
      resolved.handoffReason === 'personal_training_inquiry' ||
        resolved.handoffReason === 'explicit_maya_request' ||
        resolved.handoffReason === 'personal_training_handoff',
      `Unexpected handoffReason: ${resolved.handoffReason}`
    );
    assert.equal(resolved.allowArboxLookup, false);
    assert.equal(resolved.isPricingTopic, false);
    const fast = tryBuildFastReply({ userText: phrase, resolved, settings });
    assert.equal(fast, null, 'PT handoff MUST return null from fastReply so real handoff executes');
  });
}

// ---------------------------------------------------------------------------
// SECTION E: Personal Training — 15 Failure / Dedup / Exclusions / Real Handoff Tests
// ---------------------------------------------------------------------------
const ptNegatives = [
  'לא רוצה למסור פרטים אישיים',
  'יש לי שאלה אישית לגבי שעות הבוקר',
  'אני מתקדם בקצב אישי',
  'המייל האישי שלי הוא test@example.com',
  'כמה עולה מנוי חודשי?',
];
for (let i = 0; i < ptNegatives.length; i += 1) {
  const phrase = ptNegatives[i];
  await check(`PT-E${String(i + 1).padStart(2, '0')} exclude false positive: "${phrase}"`, () => {
    assert.equal(detectPersonalTrainingIntent(phrase), false, `Did NOT expect PT match for "${phrase}"`);
  });
}

const existingSettings = db.getBotSettings();
db.updateBotSettings({
  ...existingSettings,
  isActive: true,
});

await check('PT-E06 formatHandoffAlertMessage labels Maya and personal_training_handoff', () => {
  const formatted = whatsappService.formatHandoffAlertMessage({
    customerPhone: '0501234567',
    customerName: 'דנה',
    customerMessage: 'רוצה אימון אישי',
    requestedAt: new Date().toISOString(),
    handoffType: 'personal_training',
    reasonLabel: 'אימונים אישיים — מיועד לטיפול של מאיה (personal_training_handoff)',
  });
  assert.match(formatted, /מאיה/);
  assert.doesNotMatch(formatted, /personal_training_handoff/);
  assert.match(formatted, /אימונים אישיים/);
});

await check('PT-E07 real dispatchHandoffAlert success sends Maya alert once', async () => {
  const sentMessages: Array<{ jid: string; text: string }> = [];
  const mockTransport = {
    isConnected: () => true,
    sendText: async (jid: string, text: string) => {
      sentMessages.push({ jid, text });
      return { key: { id: `mock-pt-${sentMessages.length}` } };
    },
  };
  const convId = '972501234001@s.whatsapp.net';
  db.upsertConversation({
    id: convId,
    phone: '972501234001',
    contactName: 'שירה',
  });
  const res = await whatsappService.dispatchHandoffAlert(
    {
      requestKey: `handoff:${convId}:1`,
      conversationId: convId,
      customerPhone: '972501234001',
      customerName: 'שירה',
      customerMessage: 'אשמח לאימונים אישיים',
      requestedAt: new Date().toISOString(),
      handoffType: 'personal_training',
      reasonLabel: 'אימונים אישיים — מיועד לטיפול של מאיה (personal_training_handoff)',
    },
    mockTransport as never
  );
  assert.equal(res.ok, true);
  assert.ok(res.sentCount >= 1, 'Expected at least 1 manager alert sent');
  assert.equal(sentMessages.length, res.sentCount);
  for (const m of sentMessages) {
    assert.match(m.text, /מאיה/);
    assert.match(m.text, /אימונים אישיים/);
    assert.doesNotMatch(m.text, /personal_training_handoff/);
  }
});

await check('PT-E08 duplicate dispatchHandoffAlert does NOT send duplicate alert', async () => {
  const sentMessages: Array<{ jid: string; text: string }> = [];
  const mockTransport = {
    isConnected: () => true,
    sendText: async (jid: string, text: string) => {
      sentMessages.push({ jid, text });
      return { key: { id: `mock-dup-${sentMessages.length}` } };
    },
  };
  const convId = '972501234001@s.whatsapp.net';
  const res = await whatsappService.dispatchHandoffAlert(
    {
      requestKey: `handoff:${convId}:2`,
      conversationId: convId,
      customerPhone: '972501234001',
      customerName: 'שירה',
      customerMessage: 'שוב לגבי אימון אישי',
      requestedAt: new Date().toISOString(),
      handoffType: 'personal_training',
      reasonLabel: 'אימונים אישיים — מיועד לטיפול של מאיה (personal_training_handoff)',
    },
    mockTransport as never
  );
  assert.equal(res.ok, true);
  assert.ok(res.duplicateCount >= 1, 'Expected all prior sent alerts to be deduplicated');
  assert.equal(sentMessages.length, 0);
});

await check('PT-E09 dispatchHandoffAlert failure returns ok=false honestly', async () => {
  const failingTransport = {
    isConnected: () => false,
    sendText: async () => {
      throw new Error('socket_disconnected');
    },
  };
  const convId = '972501234002@s.whatsapp.net';
  db.upsertConversation({
    id: convId,
    phone: '972501234002',
    contactName: 'יוסי',
  });
  const res = await whatsappService.dispatchHandoffAlert(
    {
      requestKey: `handoff:${convId}:1`,
      conversationId: convId,
      customerPhone: '972501234002',
      customerName: 'יוסי',
      customerMessage: 'אימון אישי',
      requestedAt: new Date().toISOString(),
      handoffType: 'personal_training',
      reasonLabel: 'אימונים אישיים — מיועד לטיפול של מאיה (personal_training_handoff)',
    },
    failingTransport as never
  );
  assert.equal(res.ok, false);
});

await check('PT-E10 success reply confirms Maya handoff honestly without invented details', () => {
  assert.match(PERSONAL_TRAINING_HANDOFF_SUCCESS_REPLY, /מאיה/);
  assert.match(PERSONAL_TRAINING_HANDOFF_SUCCESS_REPLY, /העברתי את הפנייה שלך/);
  assert.doesNotMatch(PERSONAL_TRAINING_HANDOFF_SUCCESS_REPLY, /\d{2,4}\s*₪|תוך\s+\d+|חביל/);
});

await check('PT-E11 failure reply never claims transfer succeeded', () => {
  assert.match(PERSONAL_TRAINING_HANDOFF_FAILURE_REPLY, /לא הושלמה בפועל/);
  assert.doesNotMatch(PERSONAL_TRAINING_HANDOFF_FAILURE_REPLY, /אני מעביר את הפנייה שלך אליה|העברתי את הפנייה/);
});

await check('PT-E12 fallback for PT never invents price or transfer claim', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולה אימון אישי?');
  const fb = buildSafeContextualFallback(resolved, 'כמה עולה אימון אישי?');
  assert.equal(fb.questionType, 'personal_training_handoff');
  assert.doesNotMatch(fb.reply, /\d{2,4}\s*₪/);
  assert.match(fb.reply, /לא הושלמה בפועל/);
});

await check('PT-E13 enforceBotOutputPolicy blocks invented PT price from model', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולה אימון אישי?');
  const guarded = enforceBotOutputPolicy('אימון אישי עולה 300 ₪ ומאיה תחזור אליך מחר!', resolved);
  assert.doesNotMatch(guarded, /300\s*₪/);
  assert.doesNotMatch(guarded, /תחזור אליך מחר/);
});

await check('PT-E14 enforceBotOutputPolicy blocks false PT availability claim', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'מתי מאיה פנויה לאימון אישי?');
  const guarded = enforceBotOutputPolicy('מאיה זמינה ביום שלישי ב-10:00, הפנייה שלך הועברה!', resolved);
  assert.doesNotMatch(guarded, /זמינה ביום/);
  assert.doesNotMatch(guarded, /הפנייה שלך הועברה/);
});

await check('PT-E15 end-to-end handleInboundMessage on isolated transport executes Maya handoff & stops auto replies', async () => {
  const sent: Array<{ jid: string; text: string }> = [];
  const mockTransport = {
    isConnected: () => true,
    sendText: async (jid: string, text: string) => {
      sent.push({ jid, text });
      return { key: { id: `mock-e2e-${sent.length}` } };
    },
  };
  const convId = '972501234099@s.whatsapp.net';
  await whatsappService.processIncomingMessage(
    {
      key: { id: 'in-pt-1', remoteJid: convId, fromMe: false },
      pushName: 'תמר',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { conversation: 'אפשר פרטים על אימון אישי?' },
    } as never,
    mockTransport as never,
    { skipBatchDelay: true }
  );
  assert.equal(db.isConversationManualTakeover(convId), true);
  assert.ok(sent.some((m) => m.text.includes('מאיה') && m.text.includes('אימונים אישיים') && !m.text.includes('personal_training_handoff')));
  assert.ok(sent.some((m) => m.jid === convId && m.text === PERSONAL_TRAINING_HANDOFF_SUCCESS_REPLY));
  const countAfterFirst = sent.length;
  // Follow-up sales-style message MUST be blocked by manual_takeover
  await whatsappService.processIncomingMessage(
    {
      key: { id: 'in-pt-2', remoteJid: convId, fromMe: false },
      pushName: 'תמר',
      messageTimestamp: Math.floor(Date.now() / 1000) + 1,
      message: { conversation: 'וכמה עולה מנוי חודשי?' },
    } as never,
    mockTransport as never,
    { skipBatchDelay: true }
  );
  assert.equal(sent.length, countAfterFirst, 'Auto sales reply must stop after PT handoff!');
});

// ---------------------------------------------------------------------------
// SECTION F: Quality, Anti-Mixing, Policy Guards & Integrity — 20 Tests
// ---------------------------------------------------------------------------
await check('QUAL-F01 enforceBotOutputPolicy allows canonical 250 NIS in Girls Fitness', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולים אימוני כושר לילדות?');
  const out = enforceBotOutputPolicy('אימוני כושר לילדות עולים 250 ₪ לחודש (הוראת קבע).', resolved);
  assert.match(out, /250\s*₪/);
});

await check('QUAL-F02 enforceBotOutputPolicy blocks adult 410 NIS leak in Girls Fitness', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולים אימוני כושר לילדות?');
  const out = enforceBotOutputPolicy('מנוי חודשי עולה 410 ₪ או 385 ₪.', resolved);
  assert.match(out, /250\s*₪/);
  assert.doesNotMatch(out, /410|385/);
});

await check('QUAL-F03 enforceBotOutputPolicy blocks invented spots in Girls Fitness', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'יש מקום פנוי לאימוני כושר לילדות?');
  const out = enforceBotOutputPolicy('כן! יש 3 מקומות פנויים בקבוצה!', resolved);
  assert.doesNotMatch(out, /3 מקומות פנויים/);
  assert.match(out, /אין לי כאן מידע בזמן אמת/);
});

await check('QUAL-F04 enforceBotOutputPolicy blocks non-canonical 299 NIS in Girls Fitness', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולים אימוני כושר לילדות?');
  const out = enforceBotOutputPolicy('המחיר הוא 299 ₪ לחודש.', resolved);
  assert.match(out, /250\s*₪/);
  assert.doesNotMatch(out, /299/);
});

await check('QUAL-F05 enforceBotOutputPolicy blocks extra invented grade in Girls Fitness', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'אימוני כושר לילדות');
  const out = enforceBotOutputPolicy('יש קבוצות גם לכיתות א׳–ג׳.', resolved);
  assert.doesNotMatch(out, /כיתות א/);
});

await check('QUAL-F06 buildFocusedBusinessKnowledge isolates girls_fitness', () => {
  const kb = buildFocusedBusinessKnowledge({ topic: 'girls_fitness', activeDay: null, settings });
  assert.match(kb, /250 ₪/);
  assert.match(kb, /ד׳–ו׳/);
  assert.doesNotMatch(kb, /תלת-חודשי|385 ₪|360 ₪|335 ₪/);
});

await check('QUAL-F07 buildFocusedBusinessKnowledge isolates personal_training', () => {
  const kb = buildFocusedBusinessKnowledge({ topic: 'personal_training', activeDay: null, settings });
  assert.match(kb, /אימונים אישיים/);
  assert.match(kb, /מאיה/);
  assert.doesNotMatch(kb, /410|385|360|335|450|250/);
});

await check('QUAL-F08 quality gate preserves 250 NIS and הוראת קבע in Girls Fitness price reply', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולים אימוני כושר לילדות?');
  const raw = 'אימוני כושר לילדות עולים 250 ₪ לחודש (הוראת קבע).\nרוצה לשמוע גם על אימון הניסיון או על היום והשעה?';
  const gated = applyUnifiedQualityGate(raw, {
    userMessage: 'כמה עולים אימוני כושר לילדות?',
    resolved,
    engine: 'fast_reply',
  });
  assert.match(gated.text, /250\s*₪/);
  assert.match(gated.text, /הוראת קבע/);
});

await check('QUAL-F09 quality gate preserves 50 NIS trial & offset note in Girls Fitness', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולה אימון ניסיון לילדות?');
  const raw = tryBuildFastReply({ userText: 'כמה עולה אימון ניסיון לילדות?', resolved, settings })!.reply;
  assert.match(raw, /50\s*₪/);
  assert.match(raw, /מתקזזת/);
});

await check('QUAL-F10 Girls Fitness price reply is concise mobile-friendly (<220 chars)', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולים אימוני כושר לילדות?');
  const reply = tryBuildFastReply({ userText: 'כמה עולים אימוני כושר לילדות?', resolved, settings })!.reply;
  assert.ok(reply.length < 220, `Too long: ${reply.length} chars`);
});

await check('QUAL-F11 Girls Fitness schedule reply is concise (<220 chars)', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'מתי אימוני כושר לילדות?');
  const reply = tryBuildFastReply({ userText: 'מתי אימוני כושר לילדות?', resolved, settings })!.reply;
  assert.ok(reply.length < 220, `Too long: ${reply.length} chars`);
});

await check('QUAL-F12 Girls Fitness duration reply is concise (<160 chars)', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה זמן אימוני ילדות?');
  const reply = tryBuildFastReply({ userText: 'כמה זמן אימוני ילדות?', resolved, settings })!.reply;
  assert.ok(reply.length < 160, `Too long: ${reply.length} chars`);
});

await check('QUAL-F13 Girls Fitness service constants match verified source facts', () => {
  assert.equal(GIRLS_FITNESS_SERVICE.monthlyPriceNis, 250);
  assert.equal(GIRLS_FITNESS_SERVICE.trialPriceNis, 50);
  assert.equal(GIRLS_FITNESS_SERVICE.day, 'יום שני');
  assert.equal(GIRLS_FITNESS_SERVICE.time, '17:00');
  assert.equal(GIRLS_FITNESS_SERVICE.duration, '50 דקות');
  assert.equal(GIRLS_FITNESS_SERVICE.audience, 'ילדות בכיתות ד׳–ו׳');
});

await check('QUAL-F14 adult monthly pricing completely unaffected', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולה מנוי חודשי?');
  const reply = tryBuildFastReply({ userText: 'כמה עולה מנוי חודשי?', resolved, settings })!.reply;
  assert.match(reply, /410\s*₪/);
  assert.doesNotMatch(reply, /250\s*₪|ילדות/);
});

await check('QUAL-F15 adult annual pricing completely unaffected', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולה מנוי שנתי?');
  const reply = tryBuildFastReply({ userText: 'כמה עולה מנוי שנתי?', resolved, settings })!.reply;
  assert.match(reply, /335\s*₪/);
  assert.doesNotMatch(reply, /250\s*₪|ילדות/);
});

await check('QUAL-F16 adult ten-pass completely unaffected', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולה כרטיסיית 10 כניסות?');
  const reply = tryBuildFastReply({ userText: 'כמה עולה כרטיסיית 10 כניסות?', resolved, settings })!.reply;
  assert.match(reply, /450\s*₪/);
  assert.doesNotMatch(reply, /250\s*₪|ילדות/);
});

await check('QUAL-F17 Gedera studio address completely unaffected', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'איפה הסטודיו?');
  const reply = tryBuildFastReply({ userText: 'איפה הסטודיו?', resolved, settings })!.reply;
  assert.match(reply, /בעלי המלאכה 4[,\s]+ב?גדרה/);
});

await check('QUAL-F18 adult trial payment link completely unaffected', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'שלח קישור לאימון ניסיון');
  const reply = tryBuildFastReply({ userText: 'שלח קישור לאימון ניסיון', resolved, settings })!.reply;
  assert.ok(reply.includes(TRIAL_PAYMENT_URL));
});

await check('QUAL-F19 Hebrew + English mixed Girls Fitness query works', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'יש girls fitness לכיתה ה׳?');
  const reply = tryBuildFastReply({ userText: 'יש girls fitness לכיתה ה׳?', resolved, settings })!.reply;
  assert.match(reply, /כיתה ה׳/);
  assert.doesNotMatch(reply, /410|385|360|335|450/);
});

await check('QUAL-F20 buildSafeContextualFallback for Girls Fitness preserves verified facts', () => {
  const resolved = resolveTurnContext(makeFreshState(), 'כמה עולים אימוני כושר לילדות?');
  const fb = buildSafeContextualFallback(resolved, 'כמה עולים אימוני כושר לילדות?');
  assert.match(fb.reply, /250\s*₪/);
  assert.doesNotMatch(fb.reply, /410|385|360|335|450/);
});

// Extra end-to-end & edge-case coverage (15 more checks -> 165 total assertions)
await check('EXT-G01 end-to-end PT failure reply is honest (never claims transfer succeeded)', async () => {
  const customerSent: string[] = [];
  const convId = '972501234888@s.whatsapp.net';
  const partialFailTransport = {
    isConnected: () => true,
    sendText: async (jid: string, text: string) => {
      if (jid === convId) {
        customerSent.push(text);
        return { key: { id: 'cust-fail-ack' } };
      }
      throw new Error('manager_delivery_failed');
    },
  };
  await whatsappService.processIncomingMessage(
    {
      key: { id: 'in-pt-fail-1', remoteJid: convId, fromMe: false },
      pushName: 'אורית',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { conversation: 'רוצה אימון אישי בבקשה' },
    } as never,
    partialFailTransport as never,
    { skipBatchDelay: true }
  );
  assert.equal(db.isConversationManualTakeover(convId), true);
  assert.equal(customerSent.length, 1);
  assert.equal(customerSent[0], PERSONAL_TRAINING_HANDOFF_FAILURE_REPLY);
  assert.doesNotMatch(customerSent[0], /אני מעביר את הפנייה שלך אליה/);
});

await check('EXT-G02 duplicate PT message in manual_takeover skips duplicate manager alerts', async () => {
  const managerAlerts: string[] = [];
  const convId = '972501234099@s.whatsapp.net'; // already sent to all managers in PT-E15
  const spyTransport = {
    isConnected: () => true,
    sendText: async (_jid: string, text: string) => {
      managerAlerts.push(text);
      return { key: { id: 'should-not-send' } };
    },
  };
  await whatsappService.processIncomingMessage(
    {
      key: { id: 'in-pt-dup-manual', remoteJid: convId, fromMe: false },
      pushName: 'תמר',
      messageTimestamp: Math.floor(Date.now() / 1000) + 5,
      message: { conversation: 'מתי אפשר אימון אישי עם מאיה?' },
    } as never,
    spyTransport as never,
    { skipBatchDelay: true }
  );
  assert.equal(managerAlerts.length, 0);
});

for (const [label, text, expectPt] of [
  ['EXT-G03 compact 1על1', 'אימון 1על1', true],
  ['EXT-G04 dual English PT + daughter', 'personal training for my daughter', true],
  ['EXT-G05 PT please', 'PT please', true],
  ['EXT-G06 Maya typo', 'אפשר לדבר עם מיה על אימון?', true],
  ['EXT-G07 private coach English', 'looking for a private coach', true],
  ['EXT-G08 non-PT personal reason', 'לא מגיעה מסיבה אישית', false],
  ['EXT-G09 non-PT personal email', 'עדכנו לי מייל אישי', false],
] as Array<[string, string, boolean]>) {
  await check(label, () => {
    assert.equal(detectPersonalTrainingIntent(text), expectPt);
  });
}

for (const [label, text, expected] of [
  ['EXT-G10 girls workout price EN', 'girls workout price', /250\s*₪/],
  ['EXT-G11 grade Vav no geresh', 'האם מתאים לבת בכיתה ו?', /כיתה ו׳/],
  ['EXT-G12 grade Alef out of range', 'יש אימוני ילדות לכיתה א׳?', /ד׳–ו׳ בלבד/],
  ['EXT-G13 girls fitness location Gedera', 'יש כושר לבנות בגדרה?', /יום שני/],
  ['EXT-G14 girls fitness trial offset', 'הניסיון לילדות מתקזז?', /מתקזזת/],
] as Array<[string, string, RegExp]>) {
  await check(label, () => {
    const resolved = resolveTurnContext(makeFreshState(), text);
    assert.equal(resolved.isGirlsFitnessTopic, true);
    const fast = tryBuildFastReply({ userText: text, resolved, settings });
    assert.ok(fast);
    assert.match(fast.reply, expected);
    assert.doesNotMatch(fast.reply, /410|385|360|335|450/);
  });
}

await check('EXT-G15 switch GF overview → adult monthly pricing', () => {
  const gfState = {
    ...makeFreshState(),
    currentTopic: 'girls_fitness',
    activeServiceContext: 'girls_fitness' as const,
  };
  const resolved = resolveTurnContext(gfState, 'ואני רוצה מנוי חודשי בשבילי');
  assert.equal(resolved.isGirlsFitnessTopic, false);
  assert.equal(resolved.isPricingTopic, true);
  const fast = tryBuildFastReply({ userText: 'ואני רוצה מנוי חודשי בשבילי', resolved, settings });
  assert.ok(fast);
  assert.match(fast.reply, /410\s*₪/);
});

// Cleanup isolated temp directory
try {
  db.closeDatabaseSafely?.();
} catch {
  // ignore
}
fs.rmSync(TMP_DATA_DIR, { recursive: true, force: true });

console.log(`\nBUSINESS EXPANSION SUITE RESULT: ${passed}/${passed + failed} PASS (${failed} FAIL)`);
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
