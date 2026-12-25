import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Completely isolated temp DATA_DIR — NEVER touches live DB, .env, WA auth, or real customers
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-nextgen-ai-test-'));
process.env.DATA_DIR = tmpDir;
process.env.GEMINI_API_KEY = '';
process.env.ARBOX_API_KEY = '';
process.env.MANAGER_ALERT_PHONES = '+972502792572,+972543936319';

const {
  db,
  getBotSettings,
  getConversationState,
  hasProcessedWaMessage,
  insertMessage,
  markWaMessageProcessed,
  saveConversationState,
  setConversationManualTakeover,
  upsertConversation,
} = await import('../server/db.ts');
const {
  detectCustomerGoal,
  detectExistingServiceTopic,
  detectRequestStatusIntent,
  normalizeForIntentMatching,
  resolveTurnContext,
  updateStateFromBotReply,
} = await import('../server/conversationState.ts');
const { tryBuildFastReply } = await import('../server/fastReply.ts');
const {
  buildSafeContextualFallback,
  enforceBotOutputPolicy,
  generateTrainerBotReply,
  resetGeminiHealthStateForTest,
} = await import('../server/geminiService.ts');
const {
  classifyCustomerLifecycleByPhone,
  createCustomer,
} = await import('../server/studioDb.ts');
const { getLatestFreezeStatusSummaryForPhone } = await import('../server/freezeService.ts');
const { generateAndSaveRealConversationSummary } = await import('../server/insightsService.ts');

const settings = getBotSettings();
let passed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

try {
  // 1. New customer (לקוח חדש)
  await test('1. New customer receives warm greeting & lifecycleStage=new_lead', () => {
    const convId = '972501111111@s.whatsapp.net';
    const state = getConversationState(convId, '0501111111');
    const lifecycle = classifyCustomerLifecycleByPhone({
      phone: '0501111111',
      conversationId: convId,
      priorTurnCount: state.turnCount ?? 0,
    });
    assert.equal(lifecycle.lifecycleStage, 'new_lead');
    assert.equal(lifecycle.isExistingMemberFromDb, false);

    const resolved = resolveTurnContext(
      { ...state, customerLifecycleStage: lifecycle.lifecycleStage },
      'היי בא לי להתחיל להתאמן!'
    );
    assert.equal(resolved.allowGreeting, true);
    assert.equal(resolved.nextState.customerSegment, 'unknown');
    const reply = tryBuildFastReply({ userText: 'היי בא לי להתחיל להתאמן!', resolved, settings });
    assert.ok(reply, 'expected fast reply for new customer');
    assert.ok(!/מועדון כושר|חדר כושר/.test(reply.reply));
  });

  // 2. Returning customer & existing CRM member recognition
  await test('2. Existing CRM customer is recognized as existing_customer (no 50₪ trial pitch)', () => {
    const phone = '0502222222';
    const convId = '972502222222@s.whatsapp.net';
    upsertConversation({ id: convId, phone, contactName: 'נועה' });
    createCustomer({
      fullName: 'נועה לוי',
      phone,
      status: 'active',
      notes: 'מנוי שנתי',
    });

    const lifecycle = classifyCustomerLifecycleByPhone({ phone, conversationId: convId });
    assert.equal(lifecycle.lifecycleStage, 'existing_customer');
    assert.equal(lifecycle.isExistingMemberFromDb, true);

    const prevState = {
      ...getConversationState(convId, phone),
      customerSegment: 'existing' as const,
      customerLifecycleStage: lifecycle.lifecycleStage,
      customerName: lifecycle.crmCustomerName,
    };
    const resolved = resolveTurnContext(prevState, 'אפשר לקבוע אימון למחר?');
    const reply = tryBuildFastReply({ userText: 'אפשר לקבוע אימון למחר?', resolved, settings });
    assert.ok(reply);
    assert.ok(!/50\s*₪|אימון\s+ניסיון/.test(reply.reply), 'must never pitch trial to existing member');
    assert.match(reply.reply, /Arbox|מתאמנים קיימים/);
  });

  // 3. Pricing inquiry (exact source of truth: 410 / 385 / 360 / 335 / 450 / 50)
  await test('3. Pricing inquiries return exact studio prices without invented promos', () => {
    const convId = '972503333333@s.whatsapp.net';
    const base = getConversationState(convId, '0503333333');

    const rAll = resolveTurnContext(base, 'מה המחיר?');
    const fAll = tryBuildFastReply({ userText: 'מה המחיר?', resolved: rAll, settings });
    assert.ok(fAll);
    const sAll = updateStateFromBotReply(rAll.nextState, fAll.reply, fAll.questionType, fAll.intent);

    const rFull = resolveTurnContext(sAll, 'כן תשלח את המחירון');
    const fFull = tryBuildFastReply({ userText: 'כן תשלח את המחירון', resolved: rFull, settings });
    assert.ok(fFull);
    for (const price of ['410', '385', '360', '335', '450', '50']) {
      assert.ok(fFull.reply.includes(price), `expected ${price} in full pricing menu`);
    }

    const rHalf = resolveTurnContext(base, 'יש מחיר לחצי שנה?');
    const fHalf = tryBuildFastReply({ userText: 'יש מחיר לחצי שנה?', resolved: rHalf, settings });
    assert.ok(fHalf && fHalf.reply.includes('360'));

    const rTen = resolveTurnContext(base, 'כמה עולה כרטיסיית 10 כניסות?');
    const fTen = tryBuildFastReply({ userText: 'כמה עולה כרטיסיית 10 כניסות?', resolved: rTen, settings });
    assert.ok(fTen && fTen.reply.includes('450'));
  });

  // 4. Trial workout request (50₪)
  await test('4. Trial workout request explains 50₪ and offers link without fake confirmation', () => {
    const convId = '972504444444@s.whatsapp.net';
    const base = { ...getConversationState(convId, '0504444444'), customerSegment: 'new' as const };
    const resolved = resolveTurnContext(base, 'אפשר לבוא לנסות אימון ניסיון?');
    const reply = tryBuildFastReply({
      userText: 'אפשר לבוא לנסות אימון ניסיון?',
      resolved,
      settings,
    });
    assert.ok(reply);
    assert.ok(reply.reply.includes('50'));
    assert.ok(!/קבענו לך|רשמתי אותך|חינם/.test(reply.reply));
  });

  // 5. Freeze request & customer-scoped request status inquiry + cross-customer isolation
  await test('5. Freeze request, cancel slang, and strict cross-customer status isolation', () => {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO membership_freeze_requests (
        request_code, conversation_id, customer_phone, customer_name,
        arbox_user_id, membership_label, start_date, end_date, duration_days,
        reason, arbox_verification_status, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'FRZ-TEST1',
      '972505555551@s.whatsapp.net',
      '+972505555551',
      'לקוח א',
      '101',
      'שנתי',
      '2026-12-28',
      '2027-01-10',
      14,
      'חופשה',
      'verified',
      'pending_approval',
      now,
      now
    );

    const statusA = getLatestFreezeStatusSummaryForPhone('0505555551');
    assert.ok(statusA && statusA.includes('FRZ-TEST1'));

    const statusB = getLatestFreezeStatusSummaryForPhone('0505555559');
    assert.equal(statusB, null, 'customer B must NEVER see customer A freeze request');

    assert.equal(detectRequestStatusIntent('מה קורה עם הבקשה שלי?'), true);
    assert.equal(detectExistingServiceTopic('אני רוצה להקפיא תמנוי'), 'freeze');
    assert.equal(detectExistingServiceTopic('תבטלו לי את המנוי'), 'cancel');
    assert.equal(detectExistingServiceTopic('תבטלו לי את ההקפאה'), 'unfreeze');

    const convB = '972505555559@s.whatsapp.net';
    const resB = resolveTurnContext(getConversationState(convB, '0505555559'), 'מה הסטטוס של הבקשה שלי?');
    const replyB = tryBuildFastReply({
      userText: 'מה הסטטוס של הבקשה שלי?',
      resolved: resB,
      settings,
      freezeStatusSummary: statusB,
    });
    assert.ok(replyB);
    assert.ok(!replyB.reply.includes('FRZ-TEST1'), 'no cross-customer leakage');
    assert.match(replyB.reply, /לא מופיעה אצלי בקשת/);
  });

  // 6. Human handoff request
  await test('6. Explicit human handoff triggers handoffConfirmedNow without false callback promises', () => {
    const convId = '972506666666@s.whatsapp.net';
    const resolved = resolveTurnContext(
      getConversationState(convId, '0506666666'),
      'אפשר לדבר עם בן אדם בבקשה?'
    );
    assert.equal(resolved.explicitHandoffRequested, true);
    assert.equal(resolved.handoffConfirmedNow, true);

    const sanitized = enforceBotOutputPolicy('העברתי אותך לנציג והצוות יחזור אליך תוך 5 דקות', {
      ...resolved,
      handoffConfirmedNow: false,
    });
    assert.ok(!/תוך\s*5\s*דקות|הצוות\s+יחזור\s+אליך/.test(sanitized));
  });

  // 7. Typos, slang, abbreviations, emojis
  await test('7. Typos, Israeli slang, abbreviations, and emojis normalize and classify accurately', () => {
    assert.match(normalizeForIntentMatching('כמהעולה חצישנתי? 🤔'), /כמה עולה.*חצי שנתי/);
    assert.match(normalizeForIntentMatching('באלי להקפא תמנוי'), /בא לי להקפיא את המנוי/);
    assert.match(normalizeForIntentMatching('ד"א מה סטאטוס הבקשה'), /אגב מה סטטוס הבקשה/);
    assert.match(normalizeForIntentMatching('מחרי אימונניסיון??'), /מחיר.*אימון ניסיון/);

    const r = resolveTurnContext(
      getConversationState('972507777777@s.whatsapp.net', '0507777777'),
      'היייי כמממה עולה חצישנתי?? רוצה לחזור לכושר 💪'
    );
    assert.equal(r.isPricingTopic, true);
    assert.equal(r.detectedPlan, 'half_year');
    assert.equal(r.detectedGoal, 'חזרה לכושר');
    const f = tryBuildFastReply({
      userText: 'היייי כמממה עולה חצישנתי?? רוצה לחזור לכושר 💪',
      resolved: r,
      settings,
    });
    assert.ok(f && f.reply.includes('360'));
  });

  // 8. Multi-question single message
  await test('8. Multi-question single message answers ALL asked topics together', () => {
    const convId = '972508888888@s.whatsapp.net';
    const text = 'כמה עולה מנוי חצי שנתי ואיפה אתם נמצאים?';
    const resolved = resolveTurnContext(getConversationState(convId, '0508888888'), text);
    assert.equal(resolved.isMultiQuestion, true);
    assert.ok(resolved.isPricingTopic && resolved.isLocationTopic);

    const reply = tryBuildFastReply({ userText: text, resolved, settings });
    assert.ok(reply, 'expected combined fast reply');
    assert.equal(reply.intent, 'multi_intent_combined');
    assert.ok(reply.reply.includes('360'), 'must answer pricing question');
    assert.ok(reply.reply.includes('בעלי המלאכה 4'), 'must answer location question');
  });

  // 9. Mid-conversation topic switch
  await test('9. Mid-conversation topic switch updates context naturally without repeating greeting', () => {
    const convId = '972509999999@s.whatsapp.net';
    const s0 = getConversationState(convId, '0509999999');
    const r1 = resolveTurnContext(s0, 'כמה עולה אימון ניסיון?');
    const f1 = tryBuildFastReply({ userText: 'כמה עולה אימון ניסיון?', resolved: r1, settings });
    assert.ok(f1);
    const s1 = updateStateFromBotReply(r1.nextState, f1.reply, f1.questionType, f1.intent);

    const r2 = resolveTurnContext(s1, 'וואלה אגב איפה אתם בגדרה?');
    assert.equal(r2.allowGreeting, false, 'must not repeat greeting');
    assert.equal(r2.topicSwitched, true, 'must detect topic switch');
    assert.equal(r2.isLocationTopic, true);
    const f2 = tryBuildFastReply({ userText: 'וואלה אגב איפה אתם בגדרה?', resolved: r2, settings });
    assert.ok(f2 && f2.reply.includes('בעלי המלאכה 4'));
  });

  // 10. Duplicate message deduplication
  await test('10. Duplicate waMessageId is marked once and detected by hasProcessedWaMessage', () => {
    const id = 'WA-DEDUP-TEST-001';
    assert.equal(hasProcessedWaMessage(id), false);
    markWaMessageProcessed(id);
    assert.equal(hasProcessedWaMessage(id), true);
    // Repeated mark must be idempotent without throwing
    markWaMessageProcessed(id);
    assert.equal(hasProcessedWaMessage(id), true);
  });

  // 11. Message during human takeover (manual_takeover=true)
  await test('11. Conversation with manual_takeover=true stays isolated (not global)', () => {
    const convManual = '972501234561@s.whatsapp.net';
    const convAuto = '972501234562@s.whatsapp.net';
    upsertConversation({ id: convManual, phone: '0501234561', contactName: 'ידני' });
    upsertConversation({ id: convAuto, phone: '0501234562', contactName: 'אוטומטי' });
    setConversationManualTakeover(convManual, true);

    const rowManual = db
      .prepare('SELECT manual_takeover FROM conversations WHERE id = ?')
      .get(convManual) as { manual_takeover: number };
    const rowAuto = db
      .prepare('SELECT manual_takeover FROM conversations WHERE id = ?')
      .get(convAuto) as { manual_takeover: number };

    assert.equal(rowManual.manual_takeover, 1);
    assert.equal(rowAuto.manual_takeover, 0, 'manual_takeover must never bleed globally');

    // Return to auto mode works cleanly
    setConversationManualTakeover(convManual, false);
    const rowRestored = db
      .prepare('SELECT manual_takeover FROM conversations WHERE id = ?')
      .get(convManual) as { manual_takeover: number };
    assert.equal(rowRestored.manual_takeover, 0);
  });

  // 12. Message with missing info (honest admission, zero hallucination)
  await test('12. Missing studio info (parking/showers/lockers) responds honestly without inventing facts', () => {
    const convId = '972501212121@s.whatsapp.net';
    const text = 'יש אצלכם מקלחות ולוקרים?';
    const resolved = resolveTurnContext(getConversationState(convId, '0501212121'), text);
    const fallback = buildSafeContextualFallback(resolved, text);
    assert.match(fallback.reply, /אין לי|לא רוצה להמציא/);
    assert.ok(!/יש\s+מקלחות|יש\s+לוקרים|חינם/.test(fallback.reply));
  });

  // 13. Gemini failure graceful fallback (zero crash, zero technical leaks)
  await test('13. Missing/failing Gemini API degrades gracefully to safe contextual fallback', async () => {
    resetGeminiHealthStateForTest();
    const convId = '972501313131@s.whatsapp.net';
    upsertConversation({ id: convId, phone: '0501313131', contactName: 'עידו' });
    const text = 'כמה עולה מנוי שנתי ואיפה אתם?';
    const resolved = resolveTurnContext(getConversationState(convId, '0501313131'), text);

    const res = await generateTrainerBotReply({
      conversationId: convId,
      latestIncomingText: text,
      resolved,
    });
    assert.equal(res.isFallback, true);
    assert.ok(res.reply.includes('335'), 'fallback must still answer pricing');
    assert.ok(res.reply.includes('בעלי המלאכה 4'), 'fallback must still answer location');
    assert.ok(!/API Error|GEMINI_API_KEY|Timeout|SQLite|Fetch Failed/i.test(res.reply));
  });

  // 14. Conversation resuming after a gap (>= 3 hours) + smart summary
  await test('14. Resuming after a gap preserves memory & smart summary includes all 5 fields', () => {
    const convId = '972501414141@s.whatsapp.net';
    upsertConversation({ id: convId, phone: '0501414141', contactName: 'מיכל' });
    const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
    const prev = {
      ...getConversationState(convId, '0501414141'),
      greeted: true,
      customerName: 'מיכל',
      customerGoal: 'חיטוב ועיצוב',
      activePlan: 'half_year',
      shownFullPricing: true,
      turnCount: 3,
      lastBotReplyAt: sixHoursAgo,
    };
    saveConversationState(prev);

    const resumed = resolveTurnContext(prev, 'היי חזרתי, אפשר להירשם?');
    assert.equal(resumed.isReturningAfterGap, true);
    assert.equal(resumed.isStaleContextReset, false);
    assert.equal(resumed.nextState.customerName, 'מיכל');
    assert.equal(resumed.nextState.customerGoal, 'חיטוב ועיצוב');
    assert.equal(resumed.nextState.activePlan, 'half_year');
    assert.equal(resumed.nextState.customerLifecycleStage, 'in_registration');

    // Insert real mock conversation messages & verify smart summary captures all 5 required areas
    insertMessage({
      conversationId: convId,
      direction: 'inbound',
      senderType: 'trainee',
      content: 'היי כמה עולה חצי שנתי? אני רוצה חיטוב ועיצוב',
    });
    insertMessage({
      conversationId: convId,
      direction: 'outbound',
      senderType: 'bot',
      content: 'מנוי חצי-שנתי (UNLIMITED) עולה 360 ₪ לחודש.',
    });
    insertMessage({
      conversationId: convId,
      direction: 'inbound',
      senderType: 'trainee',
      content: 'איך אני מתחילה עם אימון ניסיון?',
    });
    insertMessage({
      conversationId: convId,
      direction: 'outbound',
      senderType: 'bot',
      content: 'אימון ניסיון חד-פעמי עולה 50 ₪. רוצה שאשלח קישור להרשמה?',
    });

    const summary = generateAndSaveRealConversationSummary(convId);
    assert.ok(summary);
    assert.equal(summary.summary.interestLevel, 'גבוה');
    assert.ok(summary.summary.summaryText.includes('מה הלקוח שאל/ביקש:'));
    assert.ok(summary.summary.summaryText.includes('מה נענה:'));
    assert.ok(summary.summary.summaryText.includes('מה עדיין פתוח:'));
    assert.ok(summary.summary.summaryText.includes('עניין בהצטרפות:'));
    assert.ok(summary.summary.summaryText.includes('פעולה הבאה מומלצת:'));
  });

  console.log(`\nALL ${passed}/14 NEXT-GEN WHATSAPP AI TESTS PASSED!`);
} finally {
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
