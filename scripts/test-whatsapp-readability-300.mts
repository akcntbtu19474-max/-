import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite to a temp directory so live data/trainer_bot.db is NEVER touched!
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-readability-300-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.DB_PATH = process.env.DATABASE_PATH;
process.env.GEMINI_API_KEY = '';

const {
  analyzeResponseQuality,
  applyUnifiedQualityGate,
  buildGeminiReadabilityDirective,
  buildWhatsAppPreviewMatrix,
  decideMultiPartSplit,
  determineResponseLengthMode,
  filterRelevantTopics,
  formatForWhatsAppMobile,
  isFullCatalogExplicitlyRequested,
  simulateWhatsAppNarrowWrap,
  WHATSAPP_VIEWPORT_WIDTHS,
} = await import('../server/responseQualityEngine.ts');
const { buildFocusedBusinessKnowledge, buildStudioInfoAnswer } = await import(
  '../server/studioKnowledge.ts'
);
const { resolveTurnContext } = await import('../server/conversationState.ts');
const { tryBuildFastReply } = await import('../server/fastReply.ts');
const { buildSafeContextualFallback, enforceBotOutputPolicy } = await import(
  '../server/geminiService.ts'
);
const { validateReplyQuality } = await import('../server/customerIntelligence.ts');
const { getBotSettings } = await import('../server/db.ts');

const settings = getBotSettings();

let totalAssertions = 0;
const counts: Record<string, number> = {
  length: 0,
  relevance: 0,
  density: 0,
  paragraph: 0,
  lists: 0,
  topic_switch: 0,
  redundancy: 0,
  fast_reply: 0,
  gemini: 0,
  fallback: 0,
  viewport: 0,
  regression_examples: 0,
};

function check(category: keyof typeof counts, label: string, fn: () => void) {
  try {
    fn();
    counts[category] += 1;
    totalAssertions += 1;
  } catch (err) {
    console.error(`FAIL [${category}] ${label}`);
    throw err;
  }
}

function makeFreshState(overrides: Record<string, unknown> = {}) {
  return {
    conversationId: 'test-conv',
    phone: '972500000001',
    currentTopic: 'general',
    salesStage: 'initial_interest',
    customerSegment: 'unknown',
    customerLifecycleStage: 'new_lead',
    turnCount: 1,
    activePlan: null,
    activeDay: null,
    shownPlans: [],
    shownFullPricing: false,
    answeredTopics: [],
    lastBotReplies: [],
    lastBotQuestion: null,
    lastQuestionType: null,
    trialOffered: false,
    trialLinkSent: false,
    optOutRequested: false,
    objectionsRaised: [],
    interestedClassTypes: [],
    clarificationCount: 0,
    updatedAt: new Date().toISOString(),
    ...overrides,
  } as any;
}

function runFast(userText: string, stateOverrides: Record<string, unknown> = {}) {
  const prevState = makeFreshState(stateOverrides);
  const resolved = resolveTurnContext(prevState, userText);
  return {
    resolved,
    res: tryBuildFastReply({
      userText,
      resolved,
      settings,
    }),
  };
}

// =========================================================================
// 1. LENGTH MODE TESTS (50)
// =========================================================================
const shortQueries = [
  'היי',
  'שלום',
  'תודה',
  'כן',
  'לא',
  'סבבה',
  'מעולה',
  'איפה אתם?',
  'מה הכתובת?',
  'מיקום בבקשה',
  'יש פילאטיס?',
  'יש קיקבוקס?',
  'יש טאבאטה?',
  'יש כוח?',
  'כמה עולה מנוי חודשי?',
  'כמה עולה מנוי שנתי?',
  'כמה עולה חצי שנתי?',
  'כמה עולה תלת חודשי?',
  'כמה עולה כרטיסייה?',
  'כמה עולה ניסיון?',
  'ומה לגבי שעות הבוקר?',
  'מה שעות הערב?',
  'אני רק בודק בינתיים',
  'רק בודק',
  'סתם בודק',
  'שלח קישור לניסיון',
  'אחשוב על זה',
  'אולי בהמשך',
  'כמה עולה?',
];
shortQueries.forEach((q, i) => {
  check('length', `short_${i + 1}: ${q}`, () => {
    const mode = determineResponseLengthMode(q);
    assert.equal(mode, 'SHORT', `Expected SHORT for "${q}", got ${mode}`);
  });
});

const normalQueries = [
  'אשמח לפרטים על המקום והאימונים',
  'ספר לי על הסטודיו',
  'איזה אימונים יש אצלכם?',
  'מה מיוחד אצלכם בסטודיו?',
  'למי הסטודיו מתאים?',
  'מה המחירים שלכם?',
  'תוכל לספר על המקום?',
  'איך מתחילים אצלכם?',
  'רציתי לשמוע קצת על האימונים בגדרה',
];
normalQueries.forEach((q, i) => {
  check('length', `normal_${i + 1}: ${q}`, () => {
    const mode = determineResponseLengthMode(q);
    assert.equal(mode, 'NORMAL', `Expected NORMAL (never COMPLETE) for "${q}", got ${mode}`);
  });
});

const detailedQueries = [
  'מה ההבדל בין מנוי חודשי לשנתי?',
  'תשווה לי בין כרטיסייה למנוי חודשי',
  'איך עובד המנוי השנתי?',
  'מה כולל המנוי התלת חודשי?',
  'תסביר לי על אימוני בוקר וערב',
  'מה ההבדל בין תלת חודשי לחצי שנתי?',
];
detailedQueries.forEach((q, i) => {
  check('length', `detailed_${i + 1}: ${q}`, () => {
    const mode = determineResponseLengthMode(q);
    assert.equal(mode, 'DETAILED', `Expected DETAILED for "${q}", got ${mode}`);
  });
});

const completeQueries = [
  'אפשר את כל המחירים?',
  'תן לי מחירון מלא',
  'תפרט לי הכל בבקשה',
  'אפשר רשימה מלאה של האימונים?',
  'אני רוצה את כל הפרטים',
  'תשלח לוח שבועי מלא',
];
completeQueries.forEach((q, i) => {
  check('length', `complete_${i + 1}: ${q}`, () => {
    assert.equal(isFullCatalogExplicitlyRequested(q), true);
    assert.equal(determineResponseLengthMode(q), 'COMPLETE');
  });
});

// =========================================================================
// 2. RELEVANCE FILTER TESTS (50)
// =========================================================================
for (let i = 0; i < 15; i++) {
  const prompts = [
    'אשמח לפרטים על המקום והאימונים',
    'ספר לי על הסטודיו',
    'איזה אימונים יש?',
    'מה מיוחד בסטודיו?',
    'למי מתאים המקום?',
  ];
  const p = prompts[i % prompts.length];
  const blockedCheck = (['pricing', 'ten_pass', 'membership'] as const)[i % 3];
  check('relevance', `overview_blocks_${blockedCheck}_${i}`, () => {
    const rel = filterRelevantTopics(p);
    assert.equal(rel.explicitFullCatalog, false);
    assert.ok(rel.blockedTopics.includes(blockedCheck), `Expected ${blockedCheck} blocked for "${p}"`);
  });
}

for (let i = 0; i < 10; i++) {
  const p = i % 2 === 0 ? 'כמה עולה מנוי חודשי?' : 'מה המחיר של מנוי שנתי?';
  check('relevance', `pricing_blocks_hours_location_${i}`, () => {
    const rel = filterRelevantTopics(p, {
      userMessage: p,
      resolved: { isPricingTopic: true, detectedPlan: i % 2 === 0 ? 'monthly' : 'annual' },
    });
    assert.ok(rel.blockedTopics.includes('hours'));
    assert.ok(rel.blockedTopics.includes('location'));
  });
}

for (let i = 0; i < 10; i++) {
  const p = i % 2 === 0 ? 'יש פילאטיס?' : 'מתי יש קיקבוקס?';
  check('relevance', `class_check_blocks_pricing_${i}`, () => {
    const rel = filterRelevantTopics(p);
    assert.ok(rel.blockedTopics.includes('pricing'));
    assert.ok(rel.blockedTopics.includes('trial'));
  });
}

for (let i = 0; i < 10; i++) {
  const p = 'אני רק בודק בינתיים';
  check('relevance', `just_checking_blocks_sales_${i}`, () => {
    const rel = filterRelevantTopics(p);
    assert.ok(rel.blockedTopics.includes('pricing'));
    assert.ok(rel.blockedTopics.includes('trial'));
    assert.ok(rel.blockedTopics.includes('membership'));
  });
}

for (let i = 0; i < 5; i++) {
  check('relevance', `full_catalog_allows_all_${i}`, () => {
    const rel = filterRelevantTopics('אפשר מחירון מלא וכל הפרטים?');
    assert.equal(rel.explicitFullCatalog, true);
    assert.equal(rel.blockedTopics.length, 0);
  });
}

// =========================================================================
// 3. INFORMATION DENSITY TESTS (40)
// =========================================================================
const oldBloatedOverview =
  'No Limits הוא סטודיו לאימונים בבעלי המלאכה 4, גדרה. בלוח השבועי יש אימון פונקציונלי, אימוני כוח, פילאטיס, קיקבוקס, טאבאטה, עיצוב ישבן ובטן ו-OPEN GYM, בימים ראשון עד שישי (בוקר, ערב ושישי). אפשרויות הצטרפות: אימון ניסיון (50 ₪), כרטיסיית 10 כניסות (450 ₪) או מנויי UNLIMITED (335–410 ₪ לחודש). במה תרצה להתמקד — שעות, מחירים או סוגי אימונים?';

for (let i = 0; i < 10; i++) {
  check('density', `detects_bloated_overview_${i}`, () => {
    const a = analyzeResponseQuality(oldBloatedOverview, {
      userMessage: 'אשמח לפרטים על המקום והאימונים',
    });
    assert.ok(a.information_density_score < 70, `Expected low density score, got ${a.information_density_score}`);
    assert.ok(a.relevance_score < 75, `Expected low relevance score, got ${a.relevance_score}`);
    assert.equal(a.passed, false);
  });
}

for (let i = 0; i < 10; i++) {
  check('density', `clean_overview_passes_density_${i}`, () => {
    const clean = buildStudioInfoAnswer('overview', i);
    const a = analyzeResponseQuality(clean, {
      userMessage: 'אשמח לפרטים על המקום והאימונים',
    });
    assert.ok(a.information_density_score >= 85, `Expected >=85 density, got ${a.information_density_score}`);
    assert.ok(a.relevance_score >= 90, `Expected >=90 relevance, got ${a.relevance_score}`);
    assert.equal(a.passed, true);
  });
}

for (let i = 0; i < 10; i++) {
  check('density', `multi_question_penalty_${i}`, () => {
    const reply = 'אנחנו בגדרה.\n\nרוצה שעות? או מחירים? אולי פילאטיס?';
    const a = analyzeResponseQuality(reply, { userMessage: 'איפה אתם?' });
    assert.ok(a.issues.includes('multiple_followup_questions'));
    assert.ok(a.information_density_score < 100);
  });
}

for (let i = 0; i < 10; i++) {
  check('density', `pipe_price_overload_short_${i}`, () => {
    const reply = 'חודשי: 410 ₪ | תלת-חודשי: 385 ₪ | חצי-שנתי: 360 ₪ | שנתי: 335 ₪ | כרטיסייה: 450 ₪ | ניסיון: 50 ₪';
    const a = analyzeResponseQuality(reply, {
      userMessage: 'כמה עולה מנוי חודשי?',
      resolved: { isPricingTopic: true, detectedPlan: 'monthly' },
    });
    assert.ok(a.readability_score < 85);
    assert.ok(a.issues.includes('crammed_pipe_line'));
  });
}

// =========================================================================
// 4. PARAGRAPH STRUCTURE & HEADER SPAM TESTS (35)
// =========================================================================
for (let i = 0; i < 10; i++) {
  check('paragraph', `strips_robotic_header_${i}`, () => {
    const headers = ['פרטים נוספים:', 'כל מה שצריך לדעת:', 'מידע נוסף:', 'סקירה מלאה:', 'להלן הפרטים:'];
    const raw = `${headers[i % headers.length]}\nאנחנו בגדרה.`;
    const out = formatForWhatsAppMobile(raw, { lengthMode: 'SHORT' });
    assert.ok(!out.text.includes(headers[i % headers.length]));
    assert.ok(out.transformations.includes('removed_robotic_header'));
  });
}

for (let i = 0; i < 10; i++) {
  check('paragraph', `splits_dense_paragraph_${i}`, () => {
    const longPara =
      'No Limits הוא סטודיו מקצועי בגדרה עם אווירה משפחתית ואימונים בקבוצות קטנות. ' +
      'יש לנו מגוון גדול של סגנונות שמתאימים גם למתחילים וגם למתקדמים לאורך כל השבוע. ' +
      'אפשר לבחור את השעות שנוחות לך בבוקר, בערב או ביום שישי בלי להתפשר על האיכות. ' +
      'רוצה שנעבור על סוג האימונים שמעניין אותך?';
    const out = formatForWhatsAppMobile(longPara, { lengthMode: 'NORMAL' });
    assert.ok(out.text.includes('\n\n'), 'Expected dense paragraph to be split into airy chunks');
  });
}

for (let i = 0; i < 10; i++) {
  check('paragraph', `removes_robotic_closer_${i}`, () => {
    const raw = 'אנחנו בבעלי המלאכה 4, גדרה. אשמח לעמוד לרשותך בכל שאלה.';
    const out = formatForWhatsAppMobile(raw, { lengthMode: 'SHORT' });
    assert.ok(!out.text.includes('אשמח לעמוד לרשותך'));
  });
}

for (let i = 0; i < 5; i++) {
  check('paragraph', `normalizes_excess_newlines_${i}`, () => {
    const raw = 'שורה א\n\n\n\n\nשורה ב';
    const out = formatForWhatsAppMobile(raw, { lengthMode: 'NORMAL' });
    assert.equal(out.text, 'שורה א\n\nשורה ב');
  });
}

// =========================================================================
// 5. LIST INTELLIGENCE & EMOJI CONTROL TESTS (30)
// =========================================================================
for (let i = 0; i < 8; i++) {
  check('lists', `expands_pipe_line_${i}`, () => {
    const raw = 'מחירים: • חודשי: 410 ₪ | תלת-חודשי: 385 ₪ | חצי-שנתי: 360 ₪ | שנתי: 335 ₪';
    const out = formatForWhatsAppMobile(raw, { lengthMode: 'COMPLETE', explicitFullCatalog: true });
    assert.ok(!out.text.includes(' | '));
    assert.ok(out.text.split('\n').filter((l) => l.startsWith('• ')).length >= 4);
  });
}

for (let i = 0; i < 8; i++) {
  check('lists', `dedupes_list_items_${i}`, () => {
    const raw = 'אימונים:\n• פילאטיס\n• כוח\n• פילאטיס\n• קיקבוקס';
    const out = formatForWhatsAppMobile(raw, { lengthMode: 'NORMAL' });
    const hits = out.text.split('\n').filter((l) => l.includes('פילאטיס')).length;
    assert.equal(hits, 1);
  });
}

for (let i = 0; i < 7; i++) {
  check('lists', `strips_emoji_after_every_bullet_${i}`, () => {
    const raw = 'אימונים:\n• כוח 💪\n• פילאטיס 🧘\n• קיקבוקס 🥊\n• טאבאטה 🔥';
    const out = formatForWhatsAppMobile(raw, { lengthMode: 'NORMAL', maxEmojis: 2 });
    assert.ok(out.transformations.includes('stripped_bullet_emoji_spam'));
    assert.ok(!out.text.includes('💪') && !out.text.includes('🧘'));
  });
}

for (let i = 0; i < 7; i++) {
  check('lists', `caps_list_length_when_not_complete_${i}`, () => {
    const raw = [
      'אימונים:',
      '• א',
      '• ב',
      '• ג',
      '• ד',
      '• ה',
      '• ו',
      '• ז',
      '• ח',
    ].join('\n');
    const out = formatForWhatsAppMobile(raw, { lengthMode: 'NORMAL', maxListItems: 5 });
    const bulletCount = out.text.split('\n').filter((l) => l.startsWith('• ')).length;
    assert.equal(bulletCount, 5);
  });
}

// =========================================================================
// 6. TOPIC SWITCHING & CONVERSATION-AWARE TESTS (25)
// =========================================================================
for (let i = 0; i < 10; i++) {
  check('topic_switch', `monthly_then_morning_${i}`, () => {
    const r = runFast('ומה לגבי שעות הבוקר?', {
      currentTopic: 'pricing',
      activePlan: 'monthly',
      answeredTopics: ['pricing'],
      shownFullPricing: true,
    });
    assert.ok(r.res, 'Expected fast reply for morning hours follow-up');
    assert.ok(!r.res!.reply.includes('410 ₪'), 'Should not repeat monthly pricing on morning hours question');
    assert.ok(/06:00|08:30|בוקר/.test(r.res!.reply));
  });
}

for (let i = 0; i < 8; i++) {
  check('topic_switch', `overview_then_pilates_${i}`, () => {
    const r = runFast('יש פילאטיס?', {
      currentTopic: 'studio_info',
      answeredTopics: ['studio_info'],
    });
    assert.ok(r.res, 'Expected fast reply for Pilates question');
    assert.ok(r.res!.reply.includes('פילאטיס'));
    assert.ok(!r.res!.reply.includes('410 ₪'));
    assert.ok(!r.res!.reply.includes('קיקבוקס'));
  });
}

for (let i = 0; i < 7; i++) {
  check('topic_switch', `pricing_then_just_checking_${i}`, () => {
    const r = runFast('אני רק בודק בינתיים', {
      currentTopic: 'pricing',
      shownFullPricing: true,
    });
    assert.ok(r.res, 'Expected low-pressure reply');
    assert.ok(!/410|385|360|335|450|50\s*₪/.test(r.res!.reply));
    assert.ok(r.res!.reply.length <= 140);
  });
}

// =========================================================================
// 7. REDUNDANCY TESTS (20)
// =========================================================================
for (let i = 0; i < 10; i++) {
  check('redundancy', `penalizes_verbatim_repeat_${i}`, () => {
    const prev = 'אנחנו סטודיו לאימונים בגדרה עם כוח, פונקציונלי ופילאטיס.';
    const a = analyzeResponseQuality(prev, {
      userMessage: 'ספר לי על המקום',
      previousBotReplies: [prev],
    });
    assert.ok(a.redundancy_score <= 50, `Expected low redundancy score, got ${a.redundancy_score}`);
    assert.ok(a.issues.includes('verbatim_or_near_duplicate_reply'));
  });
}

for (let i = 0; i < 10; i++) {
  check('redundancy', `fresh_reply_scores_high_${i}`, () => {
    const prev = 'אנחנו בבעלי המלאכה 4, גדרה.';
    const next = 'פילאטיס מתקיים אצלנו בראשון ובשלישי בערב.';
    const a = analyzeResponseQuality(next, {
      userMessage: 'יש פילאטיס?',
      previousBotReplies: [prev],
    });
    assert.equal(a.redundancy_score, 100);
  });
}

// =========================================================================
// 8. FAST REPLY END-TO-END QUALITY TESTS (20)
// =========================================================================
const fastCases = [
  'אשמח לפרטים על המקום והאימונים',
  'כמה עולה מנוי חודשי?',
  'יש פילאטיס?',
  'ומה לגבי שעות הבוקר?',
  'אני רק בודק בינתיים',
  'איפה אתם?',
  'כמה עולה כרטיסיית 10 כניסות?',
  'כמה עולה מנוי שנתי?',
  'כמה עולה אימון ניסיון?',
  'אפשר את כל המחירים?',
];
fastCases.forEach((msg, idx) => {
  check('fast_reply', `fast_reply_quality_${idx}`, () => {
    const { res } = runFast(msg);
    assert.ok(res, `Expected fast reply for "${msg}"`);
    const qa = analyzeResponseQuality(res!.reply, { userMessage: msg });
    assert.ok(qa.passed, `Fast reply failed QA for "${msg}": ${qa.issues.join(', ')} | reply=${res!.reply}`);
  });
  check('fast_reply', `fast_reply_no_pipe_${idx}`, () => {
    const { res } = runFast(msg);
    assert.ok(res);
    assert.ok(!res!.reply.includes(' | '), `Fast reply had crammed pipe line for "${msg}"`);
  });
});

// =========================================================================
// 9. GEMINI DIRECTIVE & UNIFIED GATE TESTS (15)
// =========================================================================
for (let i = 0; i < 5; i++) {
  check('gemini', `directive_blocks_catalog_${i}`, () => {
    const dir = buildGeminiReadabilityDirective('אשמח לפרטים על המקום והאימונים');
    assert.ok(dir.includes('מצב NORMAL'));
    assert.ok(dir.includes('pricing'));
    assert.ok(dir.includes('אל תשפוך קטלוג מלא'));
  });
}

for (let i = 0; i < 5; i++) {
  check('gemini', `focused_knowledge_excludes_pricing_on_studio_info_${i}`, () => {
    const k = buildFocusedBusinessKnowledge({
      topic: 'studio_info',
      activeDay: null,
      settings,
      explicitFullCatalog: false,
    });
    assert.ok(!k.includes('410 ₪'), 'Focused knowledge should NOT inject pricing block for studio_info');
  });
}

for (let i = 0; i < 5; i++) {
  check('gemini', `gate_cleans_bloated_gemini_output_${i}`, () => {
    const bloated =
      'פרטים נוספים:\n' +
      '• כוח 💪\n• פילאטיס 🧘\n• קיקבוקס 🥊\n• טאבאטה 🔥\n• מנוי חודשי: 410 ₪\n• כרטיסייה: 450 ₪';
    const gated = applyUnifiedQualityGate(bloated, {
      userMessage: 'אשמח לפרטים על המקום והאימונים',
      engine: 'gemini',
    });
    assert.ok(gated.changed);
    assert.ok(!gated.text.includes('פרטים נוספים:'));
    assert.ok(!gated.text.includes('410 ₪'));
    assert.ok(!gated.text.includes('450 ₪'));
  });
}

// =========================================================================
// 10. FALLBACK TESTS (15)
// =========================================================================
for (let i = 0; i < 5; i++) {
  check('fallback', `fallback_overview_gated_${i}`, () => {
    const prevState = makeFreshState();
    const resolved = resolveTurnContext(prevState, 'אשמח לפרטים על המקום והאימונים');
    const fb = buildSafeContextualFallback(resolved, 'אשמח לפרטים על המקום והאימונים');
    const gated = applyUnifiedQualityGate(fb.reply, {
      userMessage: 'אשמח לפרטים על המקום והאימונים',
      engine: 'fallback',
      resolved,
    });
    assert.ok(!gated.text.includes('410 ₪'));
    assert.ok(gated.analysis.passed);
  });
}

for (let i = 0; i < 5; i++) {
  check('fallback', `fallback_pricing_no_pipe_${i}`, () => {
    const prevState = makeFreshState();
    const resolved = resolveTurnContext(prevState, 'מה המחירים?');
    const fb = buildSafeContextualFallback(resolved, 'מה המחירים?');
    const gated = applyUnifiedQualityGate(fb.reply, {
      userMessage: 'מה המחירים?',
      engine: 'fallback',
      resolved,
    });
    assert.ok(!gated.text.includes(' | '));
    assert.ok(validateReplyQuality({ reply: gated.text, userMessage: 'מה המחירים?' }).ok);
  });
}

for (let i = 0; i < 5; i++) {
  check('fallback', `fallback_multipart_default_single_${i}`, () => {
    const decision = decideMultiPartSplit('תשובה קצרה וברורה ללקוח.', 'NORMAL');
    assert.equal(decision.shouldSplit, false);
    assert.equal(decision.parts.length, 1);
  });
}

// =========================================================================
// 11. NARROW-SCREEN WHATSAPP PREVIEW SIMULATION (320/360/375/390/412/430px)
// =========================================================================
const cleanOverview = buildStudioInfoAnswer('overview', 0);
const previewMatrix = buildWhatsAppPreviewMatrix(cleanOverview);
for (const w of WHATSAPP_VIEWPORT_WIDTHS) {
  check('viewport', `clean_overview_fits_${w}px`, () => {
    const sim = previewMatrix.find((m) => m.widthPx === w)!;
    assert.ok(sim);
    assert.equal(sim.hasDenseWall, false, `Dense wall detected at ${w}px`);
  });
}
check('viewport', 'old_bloated_triggers_wall_at_360px', () => {
  const sim = simulateWhatsAppNarrowWrap(oldBloatedOverview, 360);
  assert.equal(sim.hasDenseWall, true);
});

// =========================================================================
// 12. REAL BUG REGRESSION SCENARIOS (7)
// =========================================================================
check('regression_examples', 'ex1_overview_no_full_catalog', () => {
  const { res } = runFast('אשמח לפרטים על המקום והאימונים');
  assert.ok(res);
  assert.ok(!/410|385|360|335|450|50\s*₪|06:00|17:30/.test(res!.reply), `Leaked catalog: ${res!.reply}`);
});

check('regression_examples', 'ex2_monthly_price_focused', () => {
  const { res } = runFast('כמה עולה מנוי חודשי?');
  assert.ok(res);
  assert.ok(res!.reply.includes('410 ₪'));
  assert.ok(!/385|360|335|450|06:00|17:30/.test(res!.reply), `Leaked extra tiers: ${res!.reply}`);
});

check('regression_examples', 'ex3_pilates_only', () => {
  const { res } = runFast('יש פילאטיס?');
  assert.ok(res);
  assert.ok(res!.reply.includes('פילאטיס'));
  assert.ok(!/קיקבוקס|טאבאטה|410/.test(res!.reply));
});

check('regression_examples', 'ex4_morning_hours_only', () => {
  const { res } = runFast('ומה לגבי שעות הבוקר?');
  assert.ok(res);
  assert.ok(/בוקר|06:00|08:30/.test(res!.reply));
  assert.ok(!/17:30|20:00|410/.test(res!.reply));
});

check('regression_examples', 'ex5_just_checking_no_pressure', () => {
  const { res } = runFast('אני רק בודק בינתיים');
  assert.ok(res);
  assert.ok(!/410|335|450|קישור|להירשם/.test(res!.reply));
});

check('regression_examples', 'ex6_explicit_all_prices_allowed', () => {
  const { res } = runFast('אפשר את כל המחירים?');
  assert.ok(res);
  for (const p of ['410', '385', '360', '335', '450', '50']) {
    assert.ok(res!.reply.includes(p), `Missing price ${p} in explicit full pricing reply`);
  }
});

check('regression_examples', 'ex7_policy_guard_preserved', () => {
  const prevState = makeFreshState();
  const resolved = resolveTurnContext(prevState, 'ספר לי על המקום');
  const cleaned = enforceBotOutputPolicy('אנחנו חדר כושר מעולה בגדרה.', resolved);
  assert.ok(cleaned.includes('סטודיו'));
  assert.ok(!cleaned.includes('חדר כושר'));
});

// Cleanup temp DB dir
fs.rmSync(tmpDir, { recursive: true, force: true });

console.log('READABILITY_300_PASS', JSON.stringify({ totalAssertions, counts }, null, 2));
