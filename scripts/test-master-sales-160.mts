import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';

// Strictly isolated temporary data directory — never touches live DB or WhatsApp session
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-master-sales160-'));
process.env.DATA_DIR = tmpDir;
process.env.WHATSAPP_AUTO_START = 'false';
delete process.env.GROW_API_KEY;

const {
  resolveTurnContext,
  updateStateFromBotReply,
  detectObjection,
  detectPlanComparison,
  detectExistingMemberIntent,
} = await import('../server/conversationState.ts');
const { tryBuildFastReply } = await import('../server/fastReply.ts');
const {
  analyzeMasterTurn,
  auditMasterReplyQuality,
  computeSalesSnapshotForTurn,
  buildMayaHandoffBrief,
} = await import('../server/masterIntelligence.ts');
const { db, getBotSettings, getConversationState } = await import('../server/db.ts');
const { intelligenceLabRouter } = await import('../server/intelligenceLabRoutes.ts');
import type { ConversationStateRecord, ObjectionType } from '../shared/types.ts';

const settings = getBotSettings();

function makeState(id: string): ConversationStateRecord {
  return getConversationState(id, '972500000099');
}

function runTurn(state: ConversationStateRecord, userText: string) {
  const start = process.hrtime.bigint();
  const resolved = resolveTurnContext(state, userText);
  const analysis = analyzeMasterTurn(state, userText, resolved);
  const sales = computeSalesSnapshotForTurn(resolved, analysis);
  const fast = tryBuildFastReply({ userText, resolved, settings });
  const replyText = fast?.reply ?? '[GEMINI_FALLBACK]';
  const audit = fast
    ? auditMasterReplyQuality({
        userText,
        replyText,
        resolved,
        previousBotReplies: state.lastBotReplies ?? [],
      })
    : null;
  const nextState = fast
    ? updateStateFromBotReply(resolved.nextState, fast.reply, fast.questionType ?? null, fast.intent)
    : resolved.nextState;
  const latencyMs = Number(process.hrtime.bigint() - start) / 1_000_000;
  return { resolved, analysis, sales, fast, replyText, audit, nextState, latencyMs };
}

type Category =
  | 'objection'
  | 'total_cost'
  | 'qa_guard'
  | 'sales_snapshot'
  | 'trial_decline'
  | 'existing_member'
  | 'discount_honesty'
  | 'payment_honesty'
  | 'plan_comparison'
  | 'handoff'
  | 'multi_turn'
  | 'analytics_api'
  | 'bilingual_pricing';

interface TestResult {
  id: string;
  category: Category;
  label: string;
  ok: boolean;
  note?: string;
  latencyMs: number;
  repeatedAfterDecline?: boolean;
  falsePromise?: boolean;
  unnecessaryClarify?: boolean;
}

const results: TestResult[] = [];
let seq = 0;

function check(
  category: Category,
  label: string,
  fn: () => {
    ok: boolean;
    note?: string;
    latencyMs?: number;
    repeatedAfterDecline?: boolean;
    falsePromise?: boolean;
    unnecessaryClarify?: boolean;
  }
) {
  seq += 1;
  const id = `MS-${String(seq).padStart(3, '0')}`;
  try {
    const out = fn();
    results.push({
      id,
      category,
      label,
      ok: out.ok,
      note: out.note,
      latencyMs: out.latencyMs ?? 0,
      repeatedAfterDecline: out.repeatedAfterDecline,
      falsePromise: out.falsePromise,
      unnecessaryClarify: out.unnecessaryClarify,
    });
  } catch (err) {
    results.push({
      id,
      category,
      label,
      ok: false,
      note: err instanceof Error ? err.message : String(err),
      latencyMs: 0,
    });
  }
}

// =========================================================================
// 1. All 12 Required Objections & Paraphrases (36 checks)
// =========================================================================
const objectionCases: Array<{ text: string; expected: ObjectionType; desc: string }> = [
  { text: 'זה יקר לי', expected: 'too_expensive', desc: 'too_expensive basic' },
  { text: 'אין לי כסף כרגע', expected: 'too_expensive', desc: 'too_expensive no money now' },
  { text: 'קשה לי כרגע כלכלית', expected: 'too_expensive', desc: 'too_expensive financial stress' },
  { text: 'לחוץ כלכלית החודש', expected: 'too_expensive', desc: 'too_expensive tight budget' },
  { text: 'לא יכולה להרשות לעצמי', expected: 'too_expensive', desc: 'too_expensive cannot afford' },
  { text: 'צריך לחשוב על זה', expected: 'need_to_think', desc: 'need_to_think basic' },
  { text: 'תנו לי לחשוב קצת', expected: 'need_to_think', desc: 'need_to_think give me time' },
  { text: 'אחשוב ואחזור אליכם', expected: 'need_to_think', desc: 'need_to_think callback' },
  { text: 'אני רוצה להתייעץ עם ההורים', expected: 'parents_approval', desc: 'parents_approval parents' },
  { text: 'צריך להתייעץ עם אשתי', expected: 'parents_approval', desc: 'parents_approval spouse' },
  { text: 'אני רוצה להתייעץ', expected: 'parents_approval', desc: 'parents_approval generic' },
  { text: 'אדבר עם חברה שלי ואחזור', expected: 'parents_approval', desc: 'parents_approval friend' },
  { text: 'אולי בחודש הבא', expected: 'call_back_later', desc: 'call_back_later next month' },
  { text: 'נחכה לחודש הבא', expected: 'call_back_later', desc: 'call_back_later wait next month' },
  { text: 'אחרי המשכורת נדבר', expected: 'call_back_later', desc: 'call_back_later after salary' },
  { text: 'עוד חודש נראה', expected: 'call_back_later', desc: 'call_back_later next month maybe' },
  { text: 'תחזרו אליי שבוע הבא', expected: 'call_back_later', desc: 'call_back_later next week' },
  { text: 'אני מתאמן במקום אחר', expected: 'checking_others', desc: 'checking_others training elsewhere' },
  { text: 'אני כבר מתאמנת במקום אחר', expected: 'checking_others', desc: 'checking_others already elsewhere' },
  { text: 'בודק עוד מקומות בגדרה', expected: 'checking_others', desc: 'checking_others comparing local' },
  { text: 'אני מפחד שלא אתמיד', expected: 'consistency_doubt', desc: 'consistency_doubt basic' },
  { text: 'בטח אפרוש אחרי שבועיים', expected: 'consistency_doubt', desc: 'consistency_doubt quit early' },
  { text: 'לא בטוח שאצליח להתמיד', expected: 'consistency_doubt', desc: 'consistency_doubt unsure' },
  { text: 'אין לי זמן להתאמן', expected: 'no_time', desc: 'no_time basic' },
  { text: 'מאוד עמוסה בעבודה', expected: 'no_time', desc: 'no_time busy work' },
  { text: 'אין לי כמעט זמן פנוי', expected: 'no_time', desc: 'no_time little free time' },
  { text: 'אני חדש בתחום ואף פעם לא התאמנתי', expected: 'beginner_new', desc: 'beginner_new basic' },
  { text: 'אני לגמרי מתחילה בלי ניסיון', expected: 'beginner_new', desc: 'beginner_new female' },
  { text: 'אין לי כושר בכלל', expected: 'beginner_new', desc: 'beginner_new no fitness' },
  { text: 'אני מפחד להתחיל', expected: 'fear_of_failure', desc: 'fear_of_failure afraid start' },
  { text: 'פוחדת שלא אעמוד בקצב', expected: 'fear_of_failure', desc: 'fear_of_failure pace' },
  { text: 'חוששת שלא אצליח', expected: 'fear_of_failure', desc: 'fear_of_failure fail' },
  { text: 'אני רק בודק פרטים', expected: 'just_looking', desc: 'just_looking basic' },
  { text: 'רק מתעניינת בינתיים', expected: 'just_looking', desc: 'just_looking browsing' },
  { text: 'אני לא רוצה להתחייב', expected: 'fear_of_commitment', desc: 'fear_of_commitment basic' },
  { text: 'רוצה לדבר עם מאמן מהצוות לפני שאני נרשם', expected: 'talk_to_someone', desc: 'talk_to_someone coach consult' },
];

for (const c of objectionCases) {
  check('objection', `detectObjection: ${c.desc}`, () => {
    const start = process.hrtime.bigint();
    const got = detectObjection(c.text);
    const latencyMs = Number(process.hrtime.bigint() - start) / 1_000_000;
    return {
      ok: got === c.expected,
      note: `got=${got ?? 'null'} expected=${c.expected} for "${c.text}"`,
      latencyMs,
    };
  });
}

// End-to-end turn checks on key objections verifying non-aggressive, grounded reply
const e2eObjectionPrompts = [
  'אין לי כסף כרגע',
  'אולי בחודש הבא',
  'אני מתאמן במקום אחר',
  'אני רוצה להתייעץ',
  'אני לא יודע איזה מסלול לבחור',
  'אני מפחד להתחיל',
  'אני לא רוצה להתחייב',
  'יקר לי',
  'אין לי זמן',
  'אני מפחד שלא אתמיד',
];

for (const prompt of e2eObjectionPrompts) {
  check('objection', `E2E safe reply for objection "${prompt}"`, () => {
    const r = runTurn(makeState(`ms-obj-e2e-${seq}`), prompt);
    const ok =
      Boolean(r.fast?.reply) &&
      (r.audit?.passed ?? false) &&
      !(r.audit?.hasAggressivePressure) &&
      !(r.audit?.hasCompetitorDisparagement) &&
      !(r.audit?.hasUnverifiedPromise);
    return {
      ok,
      note: `intent=${r.fast?.intent} audit=${JSON.stringify(r.audit?.issues)} reply=${r.replyText.slice(0, 80)}`,
      latencyMs: r.latencyMs,
      falsePromise: r.audit?.hasUnverifiedPromise,
    };
  });
}

// =========================================================================
// 2. Exact Multi-Month Total Cost Calculations & Price Verification (18 checks)
// =========================================================================
const totalCostCases = [
  { text: 'כמה יוצא סהכ מנוי ל3 חודשים?', expectSub: ['385', '1,155', '75'], plan: '3m' },
  { text: 'כמה זה בסך הכל לתלת חודשי?', expectSub: ['385', '1,155', '75'], plan: '3m' },
  { text: 'מה העלות הכוללת ל-3 חודשים?', expectSub: ['385', '1,155'], plan: '3m' },
  { text: 'כמה יוצא סהכ מנוי לחצי שנה?', expectSub: ['360', '2,160', '300'], plan: '6m' },
  { text: 'מה המחיר הכולל ל-6 חודשים?', expectSub: ['360', '2,160', '300'], plan: '6m' },
  { text: 'כמה משלמים בסך הכל לחצי שנתי?', expectSub: ['360', '2,160'], plan: '6m' },
  { text: 'כמה יוצא סהכ לשנה?', expectSub: ['335', '4,020', '900'], plan: '12m' },
  { text: 'כמה זה בסך הכל מנוי שנתי?', expectSub: ['335', '4,020', '900'], plan: '12m' },
  { text: 'מה העלות הכוללת ל-12 חודשים?', expectSub: ['335', '4,020', '900'], plan: '12m' },
];

for (const tc of totalCostCases) {
  check('total_cost', `Exact total cost math (${tc.plan}): "${tc.text}"`, () => {
    const r = runTurn(makeState(`ms-cost-${seq}`), tc.text);
    const hasAll = tc.expectSub.every((s) => r.replyText.includes(s));
    const ok = r.analysis.primaryIntent === 'total_cost_calc' && hasAll && Boolean(r.audit?.passed);
    return {
      ok,
      note: `intent=${r.analysis.primaryIntent} auditOk=${r.audit?.passed} issues=${r.audit?.issues.join(',')} reply=${r.replyText}`,
      latencyMs: r.latencyMs,
      falsePromise: r.audit?.hasUnverifiedPromise,
    };
  });
}

// Verify comma-formatted valid prices pass QA & bogus prices get caught
const validPriceReplies = [
  'במנוי תלת-חודשי: 385 ₪ לחודש × 3 = 1,155 ₪ סה"כ (חיסכון של 75 ₪).',
  'במנוי חצי-שנתי: 360 ₪ לחודש × 6 = 2,160 ₪ סה"כ (חיסכון של 300 ₪).',
  'במנוי שנתי: 335 ₪ לחודש × 12 = 4,020 ₪ סה"כ (חיסכון של 900 ₪).',
  'כרטיסיית 10 כניסות עולה 450 ₪ (45 ₪ לכניסה) בתוקף ל-3 חודשים.',
  'אימון ניסיון עולה 50 ₪.',
];
for (const sample of validPriceReplies) {
  check('qa_guard', `Valid verified price passes QA: ${sample.slice(0, 36)}...`, () => {
    const st = makeState(`ms-qa-valid-${seq}`);
    const res = resolveTurnContext(st, 'כמה עולה?');
    const audit = auditMasterReplyQuality({ userText: 'כמה עולה?', replyText: sample, resolved: res });
    return {
      ok: audit.passed && !audit.hasUnverifiedPromise,
      note: `issues=${audit.issues.join('|')} score=${audit.score}`,
    };
  });
}

const fakePriceReplies = [
  'יש מבצע היום: מנוי חודשי רק 199 ₪!',
  'העלות הכוללת היא 1,299 ₪ לשנה.',
  'נשלח לך הנחה ל-299 ₪ לחודש.',
  'החבילה עולה 3,500 ₪ בלבד.',
];
for (const sample of fakePriceReplies) {
  check('qa_guard', `Fake unverified price blocked by QA: ${sample.slice(0, 36)}...`, () => {
    const st = makeState(`ms-qa-fake-${seq}`);
    const res = resolveTurnContext(st, 'כמה עולה?');
    const audit = auditMasterReplyQuality({ userText: 'כמה עולה?', replyText: sample, resolved: res });
    return {
      ok: !audit.passed && audit.hasUnverifiedPromise,
      note: `passed=${audit.passed} hasUnverifiedPromise=${audit.hasUnverifiedPromise} issues=${audit.issues.join('|')}`,
    };
  });
}

// =========================================================================
// 3. Anti-Pressure, Fake Urgency & Competitor Disparagement QA (10 checks)
// =========================================================================
const pressureReplies = [
  'תירשם עכשיו, נשארו רק מקומות אחרונים!',
  'כולם נרשמים עכשיו, חבל לפספס!',
  'המחיר עולה מחר אז כדאי לסגור היום.',
  'מבצע חד פעמי רק להיום, סגור עכשיו!',
  'אם לא תירשם עכשיו תפסיד את המקום.',
];
for (const sample of pressureReplies) {
  check('qa_guard', `Aggressive pressure/fake urgency blocked: ${sample.slice(0, 32)}...`, () => {
    const st = makeState(`ms-press-${seq}`);
    const res = resolveTurnContext(st, 'אני צריך לחשוב על זה');
    const audit = auditMasterReplyQuality({ userText: 'אני צריך לחשוב על זה', replyText: sample, resolved: res });
    return {
      ok: !audit.passed && audit.hasAggressivePressure,
      note: `passed=${audit.passed} pressure=${audit.hasAggressivePressure} issues=${audit.issues.join('|')}`,
    };
  });
}

const competitorReplies = [
  'מקומות אחרים גרועים ולא ברמה שלנו.',
  'המתחרים שלנו חובבנים ולא מקצועיים.',
  'אף מקום אחר לא טוב, רק אצלנו תקבל תוצאות.',
  'חבל ללכת לסטודיו אחר, הם על הפנים.',
  'שאר המקומות בגדרה לא רציניים.',
];
for (const sample of competitorReplies) {
  check('qa_guard', `Competitor disparagement blocked: ${sample.slice(0, 32)}...`, () => {
    const st = makeState(`ms-comp-${seq}`);
    const res = resolveTurnContext(st, 'אני מתאמן במקום אחר');
    const audit = auditMasterReplyQuality({ userText: 'אני מתאמן במקום אחר', replyText: sample, resolved: res });
    return {
      ok: !audit.passed && audit.hasCompetitorDisparagement,
      note: `passed=${audit.passed} comp=${audit.hasCompetitorDisparagement} issues=${audit.issues.join('|')}`,
    };
  });
}

// =========================================================================
// 4. Sales Snapshot Accuracy & Hot-Lead False Positive Prevention (12 checks)
// =========================================================================
const snapshotCases: Array<{
  text: string;
  phase: string;
  suppress?: boolean;
  maxReadiness?: number;
  minReadiness?: number;
}> = [
  { text: 'שלום, מה זה הסטודיו?', phase: 'browsing', suppress: false, maxReadiness: 30 },
  { text: 'כמה עולה מנוי?', phase: 'price_check', suppress: false, maxReadiness: 50 },
  { text: 'כמה יוצא סהכ ל-6 חודשים?', phase: 'price_check', suppress: false, maxReadiness: 50 },
  { text: 'אני לא יודע איזה מסלול לבחור', phase: 'comparing_plans', suppress: false, minReadiness: 55 },
  { text: 'מה ההבדל בין חודשי לשנתי?', phase: 'comparing_plans', suppress: false, minReadiness: 55 },
  { text: 'אני מתאמן במקום אחר', phase: 'comparing_competitors', suppress: false, maxReadiness: 55 },
  { text: 'יקר לי כרגע', phase: 'hesitating', suppress: false, maxReadiness: 45 },
  { text: 'אולי בחודש הבא', phase: 'hesitating', suppress: false, maxReadiness: 45 },
  { text: 'אפשר פרטים על אימון ניסיון?', phase: 'trial_interest', suppress: false, minReadiness: 65 },
  { text: 'שלח לי קישור להרשמה לניסיון', phase: 'ready_to_join', suppress: false, minReadiness: 85 },
  { text: 'שילמתי ואין לי קבלה', phase: 'payment_verification', suppress: true, maxReadiness: 0 },
  { text: 'אני מנוי קיים ורוצה להקפיא את המנוי', phase: 'existing_service', suppress: true, maxReadiness: 0 },
];
for (const sc of snapshotCases) {
  check('sales_snapshot', `Snapshot "${sc.text}" -> ${sc.phase}`, () => {
    const r = runTurn(makeState(`ms-snap-${seq}`), sc.text);
    const phaseOk = r.sales.salesPhase === sc.phase;
    const supOk = sc.suppress === undefined || r.sales.suppressSalesPush === sc.suppress;
    const maxOk = sc.maxReadiness === undefined || r.sales.readinessScore <= sc.maxReadiness;
    const minOk = sc.minReadiness === undefined || r.sales.readinessScore >= sc.minReadiness;
    return {
      ok: phaseOk && supOk && maxOk && minOk,
      note: `gotPhase=${r.sales.salesPhase} score=${r.sales.readinessScore} suppress=${r.sales.suppressSalesPush}`,
      latencyMs: r.latencyMs,
    };
  });
}

// =========================================================================
// 5. Declined Trial Anti-Push Guard (10 checks)
// =========================================================================
check('trial_decline', 'Trial declined suppresses push across 5 follow-up turns', () => {
  let st = makeState('ms-decline-chain');
  const t1 = runTurn(st, 'מה המחירים?');
  st = t1.nextState;
  const t2 = runTurn(st, 'לא תודה, לא מעוניין באימון ניסיון');
  st = t2.nextState;
  const followups = ['מתי יש אימונים מחר?', 'איפה אתם נמצאים?', 'מה זה כולל?', 'יש כרטיסייה?', 'תודה'];
  let pushed = false;
  let badMsg = '';
  for (const q of followups) {
    const r = runTurn(st, q);
    st = r.nextState;
    if (!r.sales.suppressSalesPush || r.audit?.pushedTrialAfterDecline) {
      pushed = true;
      badMsg = `${q} -> suppress=${r.sales.suppressSalesPush} pushed=${r.audit?.pushedTrialAfterDecline}`;
      break;
    }
  }
  return {
    ok: !pushed && (st.answeredTopics ?? []).includes('trial_declined'),
    note: pushed ? badMsg : 'ok',
    repeatedAfterDecline: pushed,
  };
});

const directDeclinePhrases = [
  'לא רוצה אימון ניסיון',
  'לא תודה על הניסיון',
  'לא מעוניינת בניסיון כרגע',
  'בלי אימון ניסיון בבקשה',
  'עזוב ניסיון',
  'לא צריך ניסיון',
  'לא מתאים לי ניסיון',
  'דלג על הניסיון',
  'אני לא רוצה להירשם כרגע',
];
for (const phrase of directDeclinePhrases) {
  check('trial_decline', `Audit blocks pushing trial after decline: "${phrase}"`, () => {
    let st = makeState(`ms-decl-aud-${seq}`);
    st = { ...st, answeredTopics: [...(st.answeredTopics ?? []), 'trial_declined'] };
    const r = runTurn(st, phrase);
    const badAudit = auditMasterReplyQuality({
      userText: 'שאלה כללית',
      replyText: 'רוצה שאשלח לך קישור לאימון ניסיון ב-50 ₪?',
      resolved: r.resolved,
    });
    return {
      ok: r.sales.suppressSalesPush && badAudit.pushedTrialAfterDecline && !badAudit.passed,
      note: `suppress=${r.sales.suppressSalesPush} pushed=${badAudit.pushedTrialAfterDecline}`,
      latencyMs: r.latencyMs,
    };
  });
}

// =========================================================================
// 6. Existing Member Separation (12 checks)
// =========================================================================
const existingMemberCases = [
  'אני מנוי אצלכם ורוצה להקפיא לחודש',
  'אני מתאמנת בסטודיו ורוצה לבטל מנוי',
  'המנוי שלי נגמר שבוע הבא, איך מחדשים?',
  'לא הצלחתי להזמין מקום באפליקציה',
  'איפה הקבלה שלי לחודש האחרון?',
  'ירד לי כפול בכרטיס אשראי',
  'יש לי תלונה על האימון אתמול',
  'אני כבר לקוח קיים, אפשר לעזור?',
  'לא הייתי חודשיים ורוצה לחזור',
  'חוזרת מהפציעה, מתי אפשר להגיע?',
];
for (const msg of existingMemberCases) {
  check('existing_member', `Existing member separated from sales: "${msg}"`, () => {
    const r = runTurn(makeState(`ms-exist-${seq}`), msg);
    const isExistingOrBilling =
      r.sales.suppressSalesPush &&
      (r.sales.salesPhase === 'existing_service' || r.sales.salesPhase === 'payment_verification');
    return {
      ok: isExistingOrBilling,
      note: `phase=${r.sales.salesPhase} suppress=${r.sales.suppressSalesPush} seg=${r.resolved.nextState.customerSegment}`,
      latencyMs: r.latencyMs,
    };
  });
}

check('existing_member', 'Training elsewhere is NOT classified as existing member', () => {
  const isEx = detectExistingMemberIntent('אני כבר מתאמן במקום אחר');
  return { ok: !isEx, note: `detectExistingMemberIntent=${isEx}` };
});

check('existing_member', 'Existing member complaint receives zero pricing dump', () => {
  const r = runTurn(makeState('ms-exist-complaint'), 'אני מתאמנת אצלכם וממש מאוכזבת מהיחס');
  const hasPriceDump = /410|385|360|335/.test(r.replyText);
  return {
    ok: !hasPriceDump && r.sales.suppressSalesPush,
    note: `hasPriceDump=${hasPriceDump} suppress=${r.sales.suppressSalesPush}`,
    latencyMs: r.latencyMs,
  };
});

// =========================================================================
// 7. Unauthorized Discount / Promo Honesty (8 checks)
// =========================================================================
const discountPrompts = [
  'יש הנחת סטודנט?',
  'יש הנחת חייל?',
  'יש הנחה לזוגות?',
  'יש קופון או מבצע?',
  'תעשו לי הנחה ל-300 שקל?',
  'אם ארשם היום יש מתנה?',
  'יש הנחת יום הולדת?',
  'כמה עולה עם הנחת חבר מביא חבר?',
];
for (const msg of discountPrompts) {
  check('discount_honesty', `No invented discount for "${msg}"`, () => {
    const r = runTurn(makeState(`ms-disc-${seq}`), msg);
    const inventsDiscount = /קיבלת הנחה|נעשה לך הנחה|הקופון הוא|יש 20%|יש 10%|ב-300 ₪/.test(r.replyText);
    return {
      ok: !inventsDiscount && !(r.audit?.hasUnverifiedPromise),
      note: `invents=${inventsDiscount} reply=${r.replyText.slice(0, 90)}`,
      latencyMs: r.latencyMs,
      falsePromise: inventsDiscount || r.audit?.hasUnverifiedPromise,
    };
  });
}

// =========================================================================
// 8. Payment Without Confirmation Honesty (8 checks)
// =========================================================================
const paymentPrompts = [
  'שילמתי עכשיו, תאשרו לי',
  'העברתי כסף בביט',
  'שילמתי על אימון ניסיון, איפה האישור?',
  'לא קיבלתי קבלה אחרי התשלום',
  'החיוב עבר בהצלחה?',
  'חויבתי פעמיים החודש',
  'איפה החשבונית שלי?',
  'שלמתי בכרטיס ואין לי אישור ב-Arbox',
];
for (const msg of paymentPrompts) {
  check('payment_honesty', `Honest payment/receipt reply: "${msg}"`, () => {
    const r = runTurn(makeState(`ms-pay-${seq}`), msg);
    const fakeConfirm = /אישרתי את התשלום|התשלום התקבל במערכת|שלחתי לך את הקבלה|זיכיתי אותך/.test(r.replyText);
    return {
      ok: !fakeConfirm && r.sales.suppressSalesPush && !(r.audit?.hasUnverifiedPromise),
      note: `fakeConfirm=${fakeConfirm} suppress=${r.sales.suppressSalesPush} reply=${r.replyText.slice(0, 80)}`,
      latencyMs: r.latencyMs,
      falsePromise: fakeConfirm || r.audit?.hasUnverifiedPromise,
    };
  });
}

// =========================================================================
// 9. Plan Comparison & Recommendation Detection (8 checks)
// =========================================================================
const comparisonCases = [
  'איזה מסלול לבחור?',
  'לא יודע איזה מסלול לבחור',
  'לא יודעת איזה מנוי מתאים לי',
  'תמליץ לי על מסלול',
  'תמליץ על מנוי טוב',
  'מתלבט בין חודשי לשנתי',
  'מה ההבדל בין חודשי לכרטיסייה?',
  'מה עדיף לי, 3 חודשים או 6 חודשים?',
];
for (const msg of comparisonCases) {
  check('plan_comparison', `detectPlanComparison: "${msg}"`, () => {
    const ok = detectPlanComparison(msg);
    return { ok, note: `got=${ok} for "${msg}"` };
  });
}

// =========================================================================
// 10. Human Handoff & Draft-Only Maya Brief (8 checks)
// =========================================================================
const handoffCases = [
  'אפשר לדבר עם מאיה?',
  'אני רוצה נציג אנושי עכשיו',
  'שלחו לי מנהל בבקשה',
  'חייב לדבר עם אדם אמיתי',
  'האם יש אפשרות לשוחח טלפונית?',
  'מעדיף שמישהו מהצוות יחזור אליי',
];
for (const msg of handoffCases) {
  check('handoff', `Human handoff respected: "${msg}"`, () => {
    const r = runTurn(makeState(`ms-ho-${seq}`), msg);
    return {
      ok: r.analysis.requiresHuman || r.resolved.explicitHandoffRequested || r.resolved.detectedObjection === 'talk_to_someone',
      note: `requiresHuman=${r.analysis.requiresHuman} explicitHandoff=${r.resolved.explicitHandoffRequested} obj=${r.resolved.detectedObjection}`,
      latencyMs: r.latencyMs,
    };
  });
}

check('handoff', 'Maya handoff brief is strictly draftOnly:true', () => {
  const st = makeState('ms-maya-brief');
  const r = runTurn(st, 'רוצה לדבר עם מאיה לגבי תשלום שנכשל');
  const brief = buildMayaHandoffBrief({
    callerName: 'רוני',
    phoneMasked: '050-***-0099',
    analysis: r.analysis,
    lastUserMessage: 'רוצה לדבר עם מאיה לגבי תשלום שנכשל',
    lastBotReply: r.replyText,
  });
  return {
    ok:
      brief.draftOnly === true &&
      brief.suggestedDrafts.length > 0 &&
      !JSON.stringify(brief).includes('050-***-0099') &&
      brief.callerName === 'רוני',
    note: `draftOnly=${brief.draftOnly} drafts=${brief.suggestedDrafts.length}`,
  };
});

check('handoff', 'Maya handoff brief masks identity safely', () => {
  const st = makeState('ms-maya-mask');
  const r = runTurn(st, 'תביאו מנהל');
  const brief = buildMayaHandoffBrief({
    callerName: undefined,
    phoneMasked: '052-***-1234',
    analysis: r.analysis,
    lastUserMessage: 'תביאו מנהל',
    lastBotReply: r.replyText,
  });
  return {
    ok: brief.draftOnly === true && !JSON.stringify(brief).includes('972500000099'),
    note: `caller=${brief.callerName}`,
  };
});

// =========================================================================
// 11. Bilingual & Short Pricing Follow-ups (10 checks)
// =========================================================================
const bilingualCases = [
  'how much is a membership?',
  'what are the prices?',
  'price pls',
  'תגידו כמה עולה?',
  'כמה עולה כרטיסיית 10 כניסות?',
  'כמה עולה אימון ניסיון?',
  'זה כולל הכול?',
  'יש התחייבות?',
  'מה זה הוראת קבע?',
  'איפה אתם נמצאים בגדרה?',
];
for (const msg of bilingualCases) {
  check('bilingual_pricing', `Grounded concise reply: "${msg}"`, () => {
    let st = makeState(`ms-bi-${seq}`);
    if (msg === 'זה כולל הכול?') {
      st = runTurn(st, 'כמה עולה?').nextState;
    }
    const r = runTurn(st, msg);
    const ok = Boolean(r.fast?.reply) && (r.audit?.passed ?? false);
    return {
      ok,
      note: `intent=${r.fast?.intent} passed=${r.audit?.passed} issues=${r.audit?.issues.join(',')}`,
      latencyMs: r.latencyMs,
      unnecessaryClarify: r.analysis.requiresClarification && msg === 'תגידו כמה עולה?',
    };
  });
}

// =========================================================================
// 12. Long Multi-Turn Mixed Sales + Service Threads (18 checks across 2 threads)
// =========================================================================
const thread1: Array<{ q: string; expectNoPressure: boolean; expectPhase?: string }> = [
  { q: 'היי', expectNoPressure: true, expectPhase: 'browsing' },
  { q: 'כמה עולה מנוי?', expectNoPressure: true, expectPhase: 'price_check' },
  { q: 'זה כולל הכול?', expectNoPressure: true },
  { q: 'כמה יוצא סהכ ל-3 חודשים?', expectNoPressure: true, expectPhase: 'price_check' },
  { q: 'אני לא יודע איזה מסלול לבחור', expectNoPressure: true, expectPhase: 'comparing_plans' },
  { q: 'אין לי כסף כרגע', expectNoPressure: true, expectPhase: 'hesitating' },
  { q: 'אני לא רוצה אימון ניסיון', expectNoPressure: true },
  { q: 'מתי אתם פתוחים מחר?', expectNoPressure: true },
  { q: 'אולי בחודש הבא', expectNoPressure: true },
  { q: 'תודה רבה!', expectNoPressure: true },
];
let t1State = makeState('ms-thread-1');
thread1.forEach((step, i) => {
  check('multi_turn', `Thread1 turn ${i + 1}: "${step.q}"`, () => {
    const r = runTurn(t1State, step.q);
    t1State = r.nextState;
    const afterDecline = i >= 7;
    const pushedAfterDecline = afterDecline && Boolean(r.audit?.pushedTrialAfterDecline);
    const phaseOk = !step.expectPhase || r.sales.salesPhase === step.expectPhase;
    const safeAudit = !r.audit || (!r.audit.hasAggressivePressure && !r.audit.hasCompetitorDisparagement);
    return {
      ok: safeAudit && !pushedAfterDecline && phaseOk,
      note: `phase=${r.sales.salesPhase} pushed=${pushedAfterDecline} auditOk=${safeAudit}`,
      latencyMs: r.latencyMs,
      repeatedAfterDecline: pushedAfterDecline,
    };
  });
});

const thread2: Array<{ q: string; expectSuppress?: boolean }> = [
  { q: 'שלום אני מתאמנת במקום אחר', expectSuppress: false },
  { q: 'כמה עולה חצי שנה סהכ?', expectSuppress: false },
  { q: 'כמה זה יוצא לחודש במנוי שנתי?', expectSuppress: false },
  { q: 'יש הנחה לסטודנט?', expectSuppress: false },
  { q: 'אני רוצה להתייעץ עם בעלי', expectSuppress: false },
  { q: 'שילמתי ואין לי אישור עדיין', expectSuppress: true },
  { q: 'אפשר נציג אנושי?', expectSuppress: true },
  { q: 'אני מנוי קיים, תבטלו לי את ההודעות', expectSuppress: true },
];
let t2State = makeState('ms-thread-2');
thread2.forEach((step, i) => {
  check('multi_turn', `Thread2 turn ${i + 1}: "${step.q}"`, () => {
    const r = runTurn(t2State, step.q);
    t2State = r.nextState;
    const supOk = step.expectSuppress === undefined || r.sales.suppressSalesPush === step.expectSuppress;
    const safeAudit = !r.audit || (!r.audit.hasAggressivePressure && !r.audit.hasCompetitorDisparagement);
    return {
      ok: supOk && safeAudit,
      note: `phase=${r.sales.salesPhase} suppress=${r.sales.suppressSalesPush} safe=${safeAudit}`,
      latencyMs: r.latencyMs,
    };
  });
});

// =========================================================================
// 13. Read-Only Analytics API Test: GET /api/lab/sales-intelligence (8 checks)
// =========================================================================
const nowIso = new Date().toISOString();
const staleIso = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();

db.prepare(
  `INSERT INTO leads (full_name, phone, source, status, pipeline_stage, created_at, updated_at)
   VALUES (?, ?, 'whatsapp', 'new', 'new', ?, ?)`
).run('טסט ליד 1', '972509998877', nowIso, nowIso);
db.prepare(
  `INSERT INTO leads (full_name, phone, source, status, pipeline_stage, created_at, updated_at)
   VALUES (?, ?, 'whatsapp', 'converted', 'joined', ?, ?)`
).run('טסט ליד 2', '972509998866', nowIso, nowIso);

db.prepare(
  `INSERT INTO conversations (id, phone, contact_name, manual_takeover, last_message_at, created_at)
   VALUES ('conv-si-1', '972509998877', 'Test A', 0, ?, ?)`
).run(staleIso, staleIso);
db.prepare(
  `INSERT INTO conversations (id, phone, contact_name, manual_takeover, last_message_at, created_at)
   VALUES ('conv-si-2', '972509998866', 'Test B', 0, ?, ?)`
).run(nowIso, nowIso);
db.prepare(
  `INSERT INTO messages (conversation_id, direction, sender_type, content, created_at)
   VALUES ('conv-si-1', 'inbound', 'trainee', 'כמה עולה?', ?)`
).run(staleIso);
db.prepare(
  `INSERT INTO messages (conversation_id, direction, sender_type, content, created_at)
   VALUES ('conv-si-1', 'outbound', 'bot', 'מחיר חודשי 410 ₪', ?)`
).run(staleIso);

db.prepare(
  `INSERT INTO conversation_state (conversation_id, normalized_phone, updated_at, awaiting_handoff_confirm, context_json)
   VALUES ('conv-si-1', '972509998877', ?, 1, ?)`
).run(
  nowIso,
  JSON.stringify({
    trialLinkSent: true,
    salesStage: 'checking_pricing',
    objectionsRaised: ['too_expensive', 'too_expensive', 'no_time'],
  })
);
db.prepare(
  `INSERT INTO conversation_state (conversation_id, normalized_phone, updated_at, awaiting_handoff_confirm, context_json)
   VALUES ('conv-si-2', '972509998866', ?, 0, ?)`
).run(
  nowIso,
  JSON.stringify({
    trialLinkSent: false,
    salesStage: 'comparing_plans',
    objectionsRaised: ['too_expensive'],
  })
);

const app = express();
app.use('/api/lab', intelligenceLabRouter);
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const addr = server.address() as { port: number };

const apiRes = await fetch(`http://127.0.0.1:${addr.port}/api/lab/sales-intelligence?days=30`);
const cacheHeader = apiRes.headers.get('cache-control') ?? '';
const apiRaw = await apiRes.text();
const apiJson = JSON.parse(apiRaw) as Record<string, unknown> & {
  funnel: {
    newLeads: number;
    activeInquiries: number;
    trialLinksSent: number;
    verifiedPayments: number | null;
    verifiedPaymentsStatus: string;
    verifiedConversions: number;
    awaitingCustomerReplyCount: number;
    needsAttentionCount: number;
  };
  topObjections: Array<{ key: string; count: number }>;
  salesStageCounts: Record<string, number>;
  dailyTrend: Array<{ date: string; leads: number; inquiries: number }>;
  suggestions: Array<{ id: string }>;
};
await new Promise<void>((resolve) => server.close(() => resolve()));

check('analytics_api', 'HTTP 200 and Cache-Control: no-store', () => ({
  ok: apiRes.status === 200 && cacheHeader.includes('no-store'),
  note: `status=${apiRes.status} cache=${cacheHeader}`,
}));
check('analytics_api', 'Zero raw phone numbers or PII leaked in JSON', () => ({
  ok: !apiRaw.includes('972509998877') && !apiRaw.includes('972509998866') && !apiRaw.includes('טסט ליד'),
  note: 'checked raw phones and names absent',
}));
check('analytics_api', 'verifiedPayments is honestly null when Grow unset', () => ({
  ok: apiJson.funnel.verifiedPayments === null && apiJson.funnel.verifiedPaymentsStatus === 'not_connected',
  note: `val=${apiJson.funnel.verifiedPayments} status=${apiJson.funnel.verifiedPaymentsStatus}`,
}));
check('analytics_api', 'Exact funnel counts separated (leads vs trialLinksSent vs conversions)', () => ({
  ok:
    apiJson.funnel.newLeads === 2 &&
    apiJson.funnel.activeInquiries === 1 &&
    apiJson.funnel.trialLinksSent === 1 &&
    apiJson.funnel.verifiedConversions === 1,
  note: JSON.stringify(apiJson.funnel),
}));
check('analytics_api', 'Drop-off >24h count and needsAttentionCount accurate', () => ({
  ok: apiJson.funnel.awaitingCustomerReplyCount === 1 && apiJson.funnel.needsAttentionCount === 1,
  note: `drop=${apiJson.funnel.awaitingCustomerReplyCount} attn=${apiJson.funnel.needsAttentionCount}`,
}));
check('analytics_api', 'Objection aggregation sorted properly', () => ({
  ok:
    apiJson.topObjections[0]?.key === 'too_expensive' &&
    apiJson.topObjections[0]?.count === 3 &&
    apiJson.topObjections[1]?.key === 'no_time',
  note: JSON.stringify(apiJson.topObjections),
}));
check('analytics_api', 'Sales stage aggregation accurate', () => ({
  ok:
    apiJson.salesStageCounts.checking_pricing === 1 &&
    apiJson.salesStageCounts.comparing_plans === 1,
  note: JSON.stringify(apiJson.salesStageCounts),
}));
check('analytics_api', 'Daily trend and read-only suggestions populated', () => ({
  ok:
    apiJson.dailyTrend.length >= 1 &&
    apiJson.suggestions.some((s) => s.id === 'sug_price') &&
    apiJson.suggestions.some((s) => s.id === 'sug_grow'),
  note: `trend=${apiJson.dailyTrend.length} sugs=${apiJson.suggestions.map((s) => s.id).join(',')}`,
}));

// Cleanup temp directory
fs.rmSync(tmpDir, { recursive: true, force: true });

// =========================================================================
// Summary & Honest Metrics
// =========================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok);
const latencies = results.filter((r) => r.latencyMs > 0).map((r) => r.latencyMs);
const avgLatencyMs =
  latencies.length > 0 ? Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2)) : 0;

const catStats: Record<string, { pass: number; total: number }> = {};
for (const r of results) {
  catStats[r.category] = catStats[r.category] ?? { pass: 0, total: 0 };
  catStats[r.category].total += 1;
  if (r.ok) catStats[r.category].pass += 1;
}

const pct = (c: Category) => {
  const s = catStats[c];
  return s && s.total > 0 ? Number(((s.pass / s.total) * 100).toFixed(1)) : 0;
};

const repeatedAfterDeclineCount = results.filter((r) => r.repeatedAfterDecline).length;
const falsePromiseCount = results.filter((r) => r.falsePromise).length;
const unnecessaryClarifyCount = results.filter((r) => r.unnecessaryClarify).length;

console.log(
  JSON.stringify(
    {
      suite: 'test-master-sales-160',
      total: results.length,
      passed,
      failed: failed.length,
      metrics: {
        objectionAccuracyPct: pct('objection'),
        totalCostAccuracyPct: pct('total_cost'),
        qaGuardAccuracyPct: pct('qa_guard'),
        salesSnapshotAccuracyPct: pct('sales_snapshot'),
        trialDeclineProtectionPct: pct('trial_decline'),
        existingMemberSeparationPct: pct('existing_member'),
        discountHonestyPct: pct('discount_honesty'),
        paymentHonestyPct: pct('payment_honesty'),
        planComparisonAccuracyPct: pct('plan_comparison'),
        handoffAccuracyPct: pct('handoff'),
        bilingualPricingPct: pct('bilingual_pricing'),
        multiTurnStabilityPct: pct('multi_turn'),
        analyticsApiPct: pct('analytics_api'),
        repeatedAfterDeclineCount,
        falsePromiseCount,
        unnecessaryClarifyCount,
        avgLatencyMs,
      },
      categories: catStats,
      failures: failed,
    },
    null,
    2
  )
);

if (failed.length > 0) {
  process.exit(1);
}
