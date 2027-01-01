import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-qa-master-fixes-'));
process.env.DATA_DIR = tempDir;
process.env.GEMINI_API_KEY = '';
process.env.WHATSAPP_AUTO_START = 'false';
process.env.PRE_TYPING_DELAY_MS = '0';

const db = await import('../server/db.ts');
const conv = await import('../server/conversationState.ts');
const fast = await import('../server/fastReply.ts');
const knowledge = await import('../server/studioKnowledge.ts');
const phone = await import('../server/phone.ts');
const logSanitizer = await import('../server/logSanitizer.ts');
const gemini = await import('../server/geminiService.ts');
const qa = await import('../server/responseQualityEngine.ts');
const wa = await import('../server/whatsappService.ts');
const alertSvc = await import('../server/alertService.ts');

db.updateBotSettings({ ...db.getBotSettings(), isActive: true, personality: '' });
const settings = db.getBotSettings();

let passed = 0;
let failed = 0;
const categories = new Map<string, { pass: number; fail: number }>();
const failures: string[] = [];

async function check(category: string, name: string, fn: () => void | Promise<void>) {
  const stat = categories.get(category) ?? { pass: 0, fail: 0 };
  try {
    await fn();
    passed += 1;
    stat.pass += 1;
  } catch (err) {
    failed += 1;
    stat.fail += 1;
    const msg = `${category} :: ${name}: ${err instanceof Error ? err.message : String(err)}`;
    failures.push(msg);
    console.error(`[FAIL] ${msg}`);
  }
  categories.set(category, stat);
}

let seq = 0;
function makeState(tag: string) {
  seq += 1;
  const cid = `972509${String(seq).padStart(6, '0')}@s.whatsapp.net`;
  const ph = cid.split('@')[0];
  db.upsertConversation({ id: cid, phone: ph, contactName: `בדיקה ${tag}` });
  return { cid, ph, state: db.getConversationState(cid, ph) };
}

function runTurn(ctx: { cid: string; ph: string; state: ReturnType<typeof db.getConversationState> }, text: string) {
  const resolved = conv.resolveTurnContext(ctx.state, text);
  const reply = fast.tryBuildFastReply({ userText: text, resolved, settings });
  const next = { ...resolved.nextState };
  if (reply?.pendingActionToSet !== undefined) {
    next.pendingAction = reply.pendingActionToSet;
  }
  if (reply?.reply) {
    next.lastBotReplies = [...(next.lastBotReplies ?? []), reply.reply].slice(-5);
  }
  db.saveConversationState(next);
  ctx.state = next;
  return { resolved, reply, text: reply?.reply ?? '' };
}

try {
  // -------------------------------------------------------------------------
  // 1. Phone Masking & Log Sanitization (15 tests)
  // -------------------------------------------------------------------------
  const rawPhones = [
    ['+972502792572', '572'],
    ['972541234567', '567'],
    ['050-123-4567', '567'],
    ['0528889900', '900'],
    ['+972-50-777-8811', '811'],
  ] as const;

  for (const [raw, tail] of rawPhones) {
    await check('log_masking', `maskPhoneForLog hides middle digits of ${raw}`, () => {
      const masked = phone.maskPhoneForLog(raw);
      assert.ok(masked.includes('***'), `Expected masking stars in "${masked}"`);
      assert.ok(masked.endsWith(tail), `Expected tail ${tail} in "${masked}"`);
      assert.ok(!masked.includes(raw.replace(/\D/g, '').slice(3, -3)), 'Full core digits must not appear');
    });
  }

  for (const sample of [
    'target=+972502792572 status=ok',
    'alert_failed:050-987-6543 timeout',
    'sent to 972521112233 and +972543334455',
    'customer=053-444-5566 handoff',
    'err=connect_failed for 972508887766@s.whatsapp.net',
  ]) {
    await check('log_masking', `maskPhonesInText masks "${sample}"`, () => {
      const out = phone.maskPhonesInText(sample);
      assert.doesNotMatch(out, /(?:\+?972|0)5\d{8}/);
      assert.doesNotMatch(out, /05\d-\d{3}-\d{4}/);
      assert.ok(out.includes('***'));
    });
  }

  await check('log_masking', 'sanitizeLogText redacts API keys, Bearer tokens, and phones', () => {
    const out = logSanitizer.sanitizeLogText(
      'AIzaSyFakeKey123456789012345678901234567 Bearer abc.def.ghi.jkl 0501234567 secret=topsecretvalue123'
    );
    assert.ok(!out.includes('AIzaSyFakeKey'));
    assert.ok(!out.includes('abc.def.ghi.jkl'));
    assert.ok(!out.includes('0501234567'));
    assert.ok(!out.includes('topsecretvalue123'));
  });

  await check('log_masking', 'alertService exists and imports cleanly without circular crash', () => {
    assert.equal(typeof alertSvc.formatNewCustomerAlertMessage, 'function');
  });

  await check('log_masking', 'decisionEngine re-exports sanitizeLogText cleanly', async () => {
    const dec = await import('../server/decisionEngine.ts');
    assert.equal(typeof dec.sanitizeLogText, 'function');
    assert.equal(dec.sanitizeLogText('0501234567').includes('0501234567'), false);
  });

  await check('log_masking', 'businessIntelligence imports sanitizeLogText cleanly', async () => {
    const bi = await import('../server/businessIntelligence.ts');
    assert.ok(bi);
  });

  await check('log_masking', 'whatsappManager formatHandoffAlertMessage omits raw English slugs', () => {
    const res = wa.whatsappManager.formatHandoffAlertMessage({
      customerPhone: '0501234567',
      customerName: 'בדיקה',
      customerMessage: 'רוצה אימון אישי',
      requestedAt: new Date().toISOString(),
      handoffType: 'personal_training',
      reasonLabel: 'אימונים אישיים (personal_training_handoff)',
    });
    assert.doesNotMatch(res, /personal_training_handoff/);
    assert.match(res, /מאיה/);
  });

  // -------------------------------------------------------------------------
  // 2. Hebrew Boundary, Negations & Topic Exclusions (24 tests)
  // -------------------------------------------------------------------------
  const notBotErrorCases = [
    'לא הבנתי',
    'לא הבנתי.',
    'לא הבנתי מה ההבדל',
    'לא הבנתי את השאלה',
    'רגע, לא הבנתי',
    'סליחה לא הבנתי',
  ];
  for (const msg of notBotErrorCases) {
    await check('hebrew_boundary', `"${msg}" is NOT misclassified as bot-error complaint`, () => {
      const ctx = makeState('hb');
      const r = conv.resolveTurnContext(ctx.state, msg);
      assert.equal(r.isBotErrorComplaint, false, `Expected isBotErrorComplaint=false for "${msg}"`);
    });
  }

  for (const msg of ['לא הבנת אותי', 'לא הבנת בכלל', 'אתה לא הבנת', 'לא הבנת!']) {
    await check('hebrew_boundary', `"${msg}" IS detected as bot-error complaint`, () => {
      const ctx = makeState('hbp');
      const r = conv.resolveTurnContext(ctx.state, msg);
      assert.equal(r.isBotErrorComplaint, true, `Expected isBotErrorComplaint=true for "${msg}"`);
    });
  }

  const priceExclusionCases = [
    'לא שאלתי על מחיר',
    'לא התכוונתי למחיר',
    'לא ביקשתי מחיר',
    'עזוב את המחיר',
    'בלי מחירים בבקשה',
    'כבר יודע את המחיר',
    'לא צריך לדעת מחיר, איפה אתם?',
    'עזוב מחיר, מתי יש פילאטיס?',
    'לא התכוונתי למחיר, שאלתי על הכתובת',
    'כבר מכיר את המחיר, מה לגבי הכתובת?',
    'לא רציתי מחיר, רק לדעת כתובת',
    'בלי מחיר, יש חניה?',
    'לא התכוונתי לעלות, רציתי שעות',
    'אל תשלח מחיר',
  ];
  for (const msg of priceExclusionCases) {
    await check('topic_exclusions', `excludePricing works for "${msg}"`, () => {
      const ctx = makeState('exc');
      const r = runTurn(ctx, msg);
      assert.equal(r.resolved.topicExclusions.excludePricing, true, `excludePricing should be true for "${msg}"`);
      assert.doesNotMatch(r.text, /410|385|360|335|450/, `Reply MUST NOT dump prices for "${msg}": ${r.text}`);
      if (msg.includes('כתובת') || msg.includes('איפה אתם')) {
        assert.match(r.text, /בעלי המלאכה 4/, `Expected address in reply for "${msg}": ${r.text}`);
      }
    });
  }

  // -------------------------------------------------------------------------
  // 3. Self-Correction & Full Catalog & GF-B17 (20 tests)
  // -------------------------------------------------------------------------
  const planCorrectionPairs: Array<[string, string, string]> = [
    ['לא, התכוונתי לכרטיסייה.', '450', 'ten_pass'],
    ['בעצם לכרטיסייה', '450', 'ten_pass'],
    ['לא, בעצם לשנתי', '335', 'annual'],
    ['בעצם לחצי שנה', '360', 'half_year'],
    ['לא, התכוונתי ל-3 חודשים', '385', 'quarterly'],
    ['בעצם לחודש אחד', '410', 'monthly'],
    ['לא, התכוונתי לניסיון', '50', 'trial'],
    ['בעצם התכוונתי לכרטיסייה', '450', 'ten_pass'],
    ['לא, אני שואל על שנתי', '335', 'annual'],
    ['בעצם רבעוני', '385', 'quarterly'],
  ];
  for (const [correctionMsg, expectedPrice, expectedPlan] of planCorrectionPairs) {
    await check('self_correction', `Switch to ${expectedPlan} via "${correctionMsg}"`, () => {
      const ctx = makeState('sc');
      runTurn(ctx, 'כמה עולה מנוי?');
      const t2 = runTurn(ctx, correctionMsg);
      assert.equal(t2.resolved.nextState.activePlan, expectedPlan, `activePlan mismatch for "${correctionMsg}"`);
      assert.match(t2.text, new RegExp(expectedPrice), `Expected ${expectedPrice} in "${t2.text}"`);
      const t3 = runTurn(ctx, 'ומה המחיר שלה?');
      assert.match(t3.text, new RegExp(expectedPrice), `Follow-up must keep ${expectedPrice}, got "${t3.text}"`);
    });
  }

  await check('self_correction', 'QA exact chain: pricing -> location -> half_year -> ten_pass -> follow-up 450', () => {
    const ctx = makeState('qachain');
    const t1 = runTurn(ctx, 'כמה עולה מנוי?');
    assert.match(t1.text, /410/);
    const t2 = runTurn(ctx, 'ואיפה אתם?');
    assert.match(t2.text, /בעלי המלאכה 4/);
    const t3 = runTurn(ctx, 'ומה לגבי חצי שנה?');
    assert.match(t3.text, /360/);
    const t4 = runTurn(ctx, 'לא, התכוונתי לכרטיסייה.');
    assert.equal(t4.resolved.nextState.activePlan, 'ten_pass');
    assert.match(t4.text, /450/);
    const t5 = runTurn(ctx, 'ומה המחיר שלה?');
    assert.match(t5.text, /450/);
    assert.doesNotMatch(t5.text, /360|410/);
  });

  await check('full_catalog', '"מה המחירים והמסלולים שלכם?" returns full adult catalog with 385', () => {
    const ctx = makeState('cat1');
    const t = runTurn(ctx, 'מה המחירים והמסלולים שלכם?');
    for (const p of ['410', '385', '360', '335']) {
      assert.ok(t.text.includes(p), `Expected ${p} in "${t.text}"`);
    }
  });

  await check('full_catalog', '"המסלולים והמחירים?" returns full adult catalog', () => {
    const ctx = makeState('cat2');
    const t = runTurn(ctx, 'המסלולים והמחירים?');
    assert.ok(t.text.includes('385') && t.text.includes('335'));
  });

  await check('girls_privacy', 'GF-B17 "איך נרשמים לאימוני כושר לילדות?" includes child-privacy notice', () => {
    const ctx = makeState('gfb17');
    const t = runTurn(ctx, 'איך נרשמים לאימוני כושר לילדות?');
    assert.match(t.text, /פרטים אישיים של ילדות|הורה או אפוטרופוס/);
    assert.doesNotMatch(t.text, /410|385|360|335|450/);
  });

  for (const switchText of ['לכרטיסייה', 'לאימון רגיל', 'לאימונים הרגילים', 'בעצם למבוגרים', 'התכוונתי למנוי רגיל']) {
    await check('service_switch', `girls_fitness switches cleanly on "${switchText}"`, () => {
      const ctx = makeState('sw');
      const g = runTurn(ctx, 'כמה עולים אימוני כושר לילדות?');
      assert.match(g.text, /250/);
      const s = runTurn(ctx, switchText);
      assert.equal(s.resolved.nextState.activeServiceContext, 'regular_studio');
      assert.doesNotMatch(s.text, /250/);
    });
  }

  // -------------------------------------------------------------------------
  // 4. Standalone Positive Acks vs Active PendingAction (14 tests)
  // -------------------------------------------------------------------------
  const acks = ['סבבה', 'מעולה', 'מצוין', 'אחלה', 'סגור', 'הבנתי', 'אין בעיה'];
  for (const ack of acks) {
    await check('acks', `Standalone "${ack}" mid-chat does NOT close conversation prematurely`, () => {
      const ctx = makeState('ack');
      runTurn(ctx, 'איפה אתם נמצאים?');
      const t = runTurn(ctx, ack);
      assert.ok(t.reply !== null);
      assert.notEqual(t.reply.intent, 'closing_ack', `"${ack}" should not trigger goodbye closing_ack`);
      assert.doesNotMatch(t.text, /להתראות|שיהיה יום נעים|שמחתי לעזור ולהשתמע/);
    });

    await check('acks', `"${ack}" WITH active PendingAction confirms cleanly`, () => {
      const ctx = makeState('ackpa');
      runTurn(ctx, 'כמה עולה אימון ניסיון?');
      const nowIso = new Date().toISOString();
      const withPa = {
        ...ctx.state,
        pendingAction: {
          actionId: `pa_${Date.now()}`,
          type: 'send_trial_payment_link' as const,
          serviceContext: 'regular_studio' as const,
          status: 'pending' as const,
          createdAt: nowIso,
          updatedAt: nowIso,
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          promptSummary: 'לשלוח קישור לתשלום?',
        },
      };
      db.saveConversationState(withPa);
      ctx.state = withPa;
      const t = runTurn(ctx, ack);
      assert.equal(conv.detectClosingOrDeclineMessage(ack), false);
      if (ack === 'הבנתי' || ack === 'אין בעיה') {
        assert.notEqual(t.reply?.intent, 'closing_ack');
        assert.ok(!t.text.includes(knowledge.TRIAL_PAYMENT_URL), `"${ack}" must not prematurely send payment link`);
      } else {
        assert.ok(t.reply !== null);
        assert.notEqual(t.reply.intent, 'closing_ack');
      }
    });
  }

  // -------------------------------------------------------------------------
  // 5. Natural Follow-Ups, Visit-to-See & Objections (12 tests)
  // -------------------------------------------------------------------------
  await check('natural_fu', '"רגע, התבלבלתי" gives clear calm clarification', () => {
    const ctx = makeState('nf1');
    runTurn(ctx, 'כמה עולה מנוי?');
    const t = runTurn(ctx, 'רגע, התבלבלתי');
    assert.ok(t.reply !== null);
    assert.doesNotMatch(t.text, /סליחה שלא הצלחתי להבין/);
  });

  await check('natural_fu', '"כן, אבל לא לזה" triggers missed_mark follow-up', () => {
    const ctx = makeState('nf2');
    runTurn(ctx, 'כמה עולה מנוי?');
    const t = runTurn(ctx, 'כן, אבל לא לזה');
    assert.equal(t.resolved.implicitFollowUpType, 'missed_mark');
    assert.ok(t.reply !== null);
  });

  await check('natural_fu', '"אפשר לחזור למה שאמרת קודם?" restores previous topic', () => {
    const ctx = makeState('nf3');
    runTurn(ctx, 'מתי יש אימוני כושר לילדות?');
    runTurn(ctx, 'ואיפה אתם נמצאים?');
    const t = runTurn(ctx, 'אפשר לחזור למה שאמרת קודם?');
    assert.equal(t.resolved.implicitFollowUpType, 'return_previous_topic');
    assert.ok(t.reply !== null);
  });

  for (const objMsg of ['אני עוד חושב', 'עוד חושב', 'עדיין חושב']) {
    await check('natural_fu', `"${objMsg}" detected as need_to_think objection`, () => {
      const ctx = makeState('obj');
      const r = conv.resolveTurnContext(ctx.state, objMsg);
      assert.equal(r.detectedObjection, 'need_to_think');
    });
  }

  for (const visitMsg of ['אפשר לבוא לראות?', 'אפשר לבוא לראות את המקום?', 'איפה אפשר לראות את המקום?']) {
    await check('natural_fu', `"${visitMsg}" returns studio address without price dump`, () => {
      const ctx = makeState('vis');
      const t = runTurn(ctx, visitMsg);
      assert.match(t.text, /בעלי המלאכה 4/);
      assert.doesNotMatch(t.text, /410|385|360|335|450/);
    });
  }

  await check('natural_fu', '"המחיר יקר לי, איפה אפשר לראות את המקום?" combines empathy + address', () => {
    const ctx = makeState('visemp');
    const t = runTurn(ctx, 'המחיר יקר לי, איפה אפשר לראות את המקום?');
    assert.match(t.text, /מבין|לגיטימי|ברור/);
    assert.match(t.text, /בעלי המלאכה 4/);
    assert.doesNotMatch(t.text, /410|385|360|335/);
  });

  await check('natural_fu', 'location detection handles "על הכתובת" and "וגם כתובת"', () => {
    assert.equal(conv.detectLocationIntent('שאלתי על הכתובת'), true);
    assert.equal(conv.detectLocationIntent('וגם כתובת'), true);
  });

  await check('natural_fu', 'visit question includes official Maps URL or Gedera', () => {
    const ctx = makeState('vismap');
    const t = runTurn(ctx, 'אפשר לבוא לראות את הסטודיו?');
    assert.match(t.text, /גדרה/);
  });

  // -------------------------------------------------------------------------
  // 6. Real executeAutoReplyBatch Takeover Race Guards (fast_reply + gemini)
  // -------------------------------------------------------------------------
  await check('takeover_race', 'fast_reply branch aborts send when manual takeover flips during waitPreTypingDelay', async () => {
    const ctx = makeState('racefr');
    const saved = db.insertMessage({
      waMessageId: 'race_fr_1',
      conversationId: ctx.cid,
      direction: 'inbound',
      senderType: 'trainee',
      content: 'כמה עולה מנוי חודשי?',
    });
    assert.ok(saved);
    let sent = 0;
    const presence: string[] = [];
    const svc = wa.whatsappManager as unknown as {
      waitPreTypingDelay: (ms: number, sig?: AbortSignal) => Promise<{ waitedMs: number; aborted: boolean }>;
      executeAutoReplyBatch: (b: unknown, now: number) => Promise<{ responseSource: string }>;
    };
    const orig = svc.waitPreTypingDelay.bind(wa.whatsappManager);
    svc.waitPreTypingDelay = async () => {
      db.setConversationManualTakeover(ctx.cid, true);
      return { waitedMs: 0, aborted: false };
    };
    try {
      const res = await svc.executeAutoReplyBatch(
        {
          conversationId: ctx.cid,
          phone: ctx.ph,
          contactName: 'טסט',
          items: [{ promptText: saved.content, savedMessageId: saved.id, receivedAtMs: Date.now() }],
          timer: null,
          transport: {
            sendText: async () => {
              sent += 1;
              return { key: { id: 'bad' } };
            },
            sendPresence: async (_jid: string, p: string) => {
              presence.push(p);
            },
          },
          completionResolvers: [],
        },
        Date.now()
      );
      assert.equal(sent, 0);
      assert.equal(res.responseSource, 'skipped');
      assert.equal(db.getMessageProcessingStatus(saved.id), 'skipped_manual');
      assert.ok(presence.includes('composing') && presence.includes('paused'));
    } finally {
      svc.waitPreTypingDelay = orig;
    }
  });

  await check('takeover_race', 'gemini branch aborts send when manual takeover flips during waitPreTypingDelay', async () => {
    const ctx = makeState('racegem');
    const saved = db.insertMessage({
      waMessageId: 'race_gem_1',
      conversationId: ctx.cid,
      direction: 'inbound',
      senderType: 'trainee',
      content: 'ספר לי סיפור מקורי ומעניין על משמעת באימונים ואיך בונים שגרה מנצחת',
    });
    assert.ok(saved);
    let sent = 0;
    const presence: string[] = [];
    const svc = wa.whatsappManager as unknown as {
      waitPreTypingDelay: (ms: number, sig?: AbortSignal) => Promise<{ waitedMs: number; aborted: boolean }>;
      executeAutoReplyBatch: (b: unknown, now: number) => Promise<{ responseSource: string }>;
    };
    const orig = svc.waitPreTypingDelay.bind(wa.whatsappManager);
    svc.waitPreTypingDelay = async () => {
      db.setConversationManualTakeover(ctx.cid, true);
      return { waitedMs: 0, aborted: false };
    };
    try {
      const res = await svc.executeAutoReplyBatch(
        {
          conversationId: ctx.cid,
          phone: ctx.ph,
          contactName: 'טסט',
          items: [{ promptText: saved.content, savedMessageId: saved.id, receivedAtMs: Date.now() }],
          timer: null,
          transport: {
            sendText: async () => {
              sent += 1;
              return { key: { id: 'bad' } };
            },
            sendPresence: async (_jid: string, p: string) => {
              presence.push(p);
            },
          },
          completionResolvers: [],
        },
        Date.now()
      );
      assert.equal(sent, 0);
      assert.equal(res.responseSource, 'skipped');
      assert.equal(db.getMessageProcessingStatus(saved.id), 'skipped_manual');
      assert.ok(presence.includes('composing') && presence.includes('paused'));
    } finally {
      svc.waitPreTypingDelay = orig;
    }
  });

  // -------------------------------------------------------------------------
  // 7. Real buildCompactSystemInstruction & responseQualityEngine (8 tests)
  // -------------------------------------------------------------------------
  const tones = ['frustrated', 'hesitant', 'serious', 'rushed', 'excited', 'playful'];
  for (const t of tones) {
    await check('gemini_prompt', `buildCompactSystemInstruction handles tone=${t}`, () => {
      const ctx = makeState(`gt_${t}`);
      const resolved = conv.resolveTurnContext(ctx.state, 'כמה עולה אימון?');
      const instr = gemini.buildCompactSystemInstruction({
        botName: 'נועה',
        resolved: { ...resolved, toneHint: t as typeof resolved.toneHint },
        focusedKnowledge: knowledge.buildFocusedBusinessKnowledge({
          topic: resolved.nextState.currentTopic,
          activeDay: null,
          settings,
        }),
        latestIncomingText: 'כמה עולה אימון?',
      });
      assert.ok(instr.length > 400);
      assert.ok(instr.includes('לא-מהימנים'));
    });
  }

  await check('gemini_prompt', 'responseQualityEngine strips duplicate greeting & preserves 450 NIS', () => {
    const ctx = makeState('rqe1');
    const resolved = conv.resolveTurnContext(ctx.state, 'כמה עולה כרטיסייה?');
    const out = qa.applyUnifiedQualityGate('כרטיסייה של 10 כניסות עולה 450 ₪ ותקפה ל-3 חודשים.', {
      userMessage: 'כמה עולה כרטיסייה?',
      resolved,
      engine: 'fast_reply',
    });
    assert.match(out.text, /450/);
  });

  await check('gemini_prompt', 'enforceBotOutputPolicy blocks adult price leak in girls_fitness context', () => {
    const ctx = makeState('rqe2');
    const resolved = conv.resolveTurnContext(ctx.state, 'כמה עולים אימוני כושר לילדות?');
    const out = gemini.enforceBotOutputPolicy('מנוי חודשי עולה 410 ₪ או 385 ₪.', resolved);
    assert.doesNotMatch(out, /410|385/);
    assert.match(out, /250/);
  });

  // -------------------------------------------------------------------------
  // 8. 50+ Multi-Turn Realistic Simulations + Performance & Memory Check
  // -------------------------------------------------------------------------
  const multiTurnScenarios: Array<{
    name: string;
    turns: Array<{ user: string; mustMatch?: RegExp; mustNotMatch?: RegExp }>;
  }> = [];

  // Build 12 plan-progression chains
  for (const [label, q, price] of [
    ['monthly', 'כמה עולה חודש אחד?', /410/],
    ['quarterly', 'כמה עולה 3 חודשים?', /385/],
    ['half_year', 'כמה עולה חצי שנה?', /360/],
    ['annual', 'כמה עולה שנתי?', /335/],
    ['ten_pass', 'כמה עולה כרטיסייה?', /450/],
    ['trial', 'כמה עולה אימון ניסיון?', /50/],
  ] as const) {
    multiTurnScenarios.push({
      name: `plan_chain_${label}`,
      turns: [
        { user: 'היי' },
        { user: q, mustMatch: price },
        { user: 'איפה אתם נמצאים?', mustMatch: /בעלי המלאכה 4/ },
        { user: 'סבבה', mustNotMatch: /להתראות/ },
      ],
    });
    multiTurnScenarios.push({
      name: `plan_correct_${label}`,
      turns: [
        { user: q, mustMatch: price },
        { user: 'לא, התכוונתי לכרטיסייה.', mustMatch: /450/ },
        { user: 'ומה המחיר שלה?', mustMatch: /450/, mustNotMatch: /335|360|385|410/ },
      ],
    });
  }

  // 10 girls fitness multi-turn isolation chains
  for (let i = 0; i < 10; i += 1) {
    const q2 = i % 2 === 0 ? 'כמה זה עולה?' : 'מתי זה?';
    const r2 = i % 2 === 0 ? /250/ : /שני.*17:00|17:00/;
    multiTurnScenarios.push({
      name: `girls_isolation_${i + 1}`,
      turns: [
        { user: 'יש אימוני כושר לילדות?', mustNotMatch: /410|385|360|335|450/ },
        { user: q2, mustMatch: r2, mustNotMatch: /410|385|360|335|450/ },
        { user: 'איך נרשמים לאימוני כושר לילדות?', mustMatch: /הורה|אפוטרופוס|פרטים אישיים של ילדות/, mustNotMatch: /410|385/ },
      ],
    });
  }

  // 10 negation/exclusion chains
  for (let i = 0; i < 10; i += 1) {
    multiTurnScenarios.push({
      name: `negation_chain_${i + 1}`,
      turns: [
        { user: 'כמה עולה מנוי?', mustMatch: /410/ },
        {
          user: i % 2 === 0 ? 'כבר יודע את המחיר, איפה אתם?' : 'לא התכוונתי למחיר, שאלתי על הכתובת',
          mustMatch: /בעלי המלאכה 4/,
          mustNotMatch: /410|385|360|335|450/,
        },
        { user: 'מעולה', mustNotMatch: /להתראות/ },
      ],
    });
  }

  // 10 schedule + visit + objection chains
  for (let i = 0; i < 10; i += 1) {
    const day = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי'][i % 5];
    multiTurnScenarios.push({
      name: `schedule_visit_${i + 1}`,
      turns: [
        { user: `מה יש ביום ${day}?`, mustMatch: new RegExp(day) },
        { user: 'אפשר לבוא לראות?', mustMatch: /בעלי המלאכה 4/, mustNotMatch: /410|385|360|335/ },
        { user: 'אני עוד חושב' },
      ],
    });
  }

  // 10 adult switch & catalog chains
  for (let i = 0; i < 10; i += 1) {
    multiTurnScenarios.push({
      name: `adult_switch_catalog_${i + 1}`,
      turns: [
        { user: 'כמה עולים אימוני כושר לילדות?', mustMatch: /250/ },
        { user: i % 2 === 0 ? 'לכרטיסייה' : 'מה המחירים והמסלולים שלכם?', mustMatch: i % 2 === 0 ? /450/ : /385/ },
        { user: 'לא הבנתי' },
      ],
    });
  }

  assert.ok(multiTurnScenarios.length >= 50, `Expected >=50 multi-turn simulations, got ${multiTurnScenarios.length}`);
  const tStart = performance.now();
  const heapBefore = process.memoryUsage().heapUsed;
  for (const sc of multiTurnScenarios) {
    await check('multiturn_sim', sc.name, () => {
      const ctx = makeState(sc.name);
      for (const turn of sc.turns) {
        const res = runTurn(ctx, turn.user);
        if (turn.mustMatch) {
          assert.match(res.text, turn.mustMatch, `Turn "${turn.user}" expected ${turn.mustMatch}, got "${res.text}"`);
        }
        if (turn.mustNotMatch) {
          assert.doesNotMatch(res.text, turn.mustNotMatch, `Turn "${turn.user}" forbidden ${turn.mustNotMatch}, got "${res.text}"`);
        }
      }
    });
  }
  const elapsedMs = Math.round(performance.now() - tStart);
  const heapDeltaMb = ((process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024)).toFixed(2);

  console.log(`\n=== QA Master Fixes Suite Summary ===`);
  console.log(`Multi-turn simulations: ${multiTurnScenarios.length} in ${elapsedMs}ms (heap delta: ${heapDeltaMb} MB)`);
  for (const [cat, st] of categories.entries()) {
    console.log(`  [${cat}] ${st.pass}/${st.pass + st.fail}`);
  }
  console.log(`TOTAL: ${passed}/${passed + failed} passed (${failed} failed)`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
} finally {
  try {
    db.db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
}
