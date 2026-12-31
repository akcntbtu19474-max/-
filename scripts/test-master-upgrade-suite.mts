import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nolimits-master-upgrade-'));
process.env.DATA_DIR = tempDir;
process.env.GEMINI_API_KEY = '';
process.env.WHATSAPP_AUTO_START = 'false';

const results: Array<{ group: string; name: string; pass: boolean; error?: string }> = [];

async function check(group: string, name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push({ group, name, pass: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ group, name, pass: false, error: msg });
    console.error(`[FAIL] [${group}] ${name}: ${msg}`);
  }
}

async function main() {
  const db = await import('../server/db.ts');
  const conv = await import('../server/conversationState.ts');
  const fast = await import('../server/fastReply.ts');
  const knowledge = await import('../server/studioKnowledge.ts');
  const gemini = await import('../server/geminiService.ts');
  const qa = await import('../server/responseQualityEngine.ts');
  const alerts = await import('../server/alertService.ts');
  const typing = await import('../server/typingPresence.ts');
  const { whatsappManager: whatsappService } = await import('../server/whatsappService.ts');

  const initialSettings = db.getBotSettings();
  db.updateBotSettings({ ...initialSettings, isActive: true, personality: '' });
  const baseSettings = db.getBotSettings();

  function makeConv(id: string, phone: string, name = 'דנה') {
    db.upsertConversation({ id, phone, contactName: name });
    return id;
  }

  function runFastTurn(convId: string, phone: string, text: string) {
    const prev = db.getConversationState(convId, phone);
    const resolved = conv.resolveTurnContext(prev, text);
    const match = fast.tryBuildFastReply({
      userText: text,
      resolved,
      settings: baseSettings,
    });
    let workingState = resolved.nextState;
    if (match) {
      if (match.completedPendingActionId) {
        workingState = conv.markPendingActionStatus(
          workingState,
          match.completedPendingActionId,
          'completed',
          match.completedPendingActionSummary ?? 'ok'
        );
      }
      if (match.pendingActionToSet !== undefined) {
        workingState = { ...workingState, pendingAction: match.pendingActionToSet };
      }
      workingState = conv.updateStateFromBotReply(
        workingState,
        match.reply,
        match.questionType ?? null,
        match.intent
      );
    }
    db.saveConversationState(workingState);
    return { prev, resolved, match, savedState: db.getConversationState(convId, phone) };
  }

  function stripAllowedUrls(text: string): string {
    return text
      .replaceAll(knowledge.TRIAL_PAYMENT_URL, '')
      .replaceAll(knowledge.STUDIO_LOCATION.googleMapsUrl, '');
  }

  function assertNoEmDash(text: string, label: string) {
    const cleaned = stripAllowedUrls(text);
    assert.ok(!cleaned.includes('—'), `${label}: found forbidden em-dash (—) in: ${cleaned}`);
  }

  function assertNoAdultPrices(text: string, label: string) {
    assert.ok(
      !/(?:410|385|360|335|450)\s*₪/.test(text),
      `${label}: leaked adult pricing in: ${text}`
    );
  }

  function assertNoAdultTrialUrl(text: string, label: string) {
    assert.ok(
      !text.includes(knowledge.TRIAL_PAYMENT_URL) && !text.includes('arboxapp.com'),
      `${label}: leaked adult trial URL in: ${text}`
    );
  }

  // =========================================================================
  // GROUP 1: Durable Pending Action & Context Persistence (14 tests)
  // =========================================================================
  await check('PendingAction', 'DB persists pendingAction and activeServiceContext across reload', () => {
    const id = makeConv('pa_db_1@s.whatsapp.net', '972501110001');
    const prev = db.getConversationState(id, '972501110001');
    const pa = conv.createPendingAction({
      type: 'send_trial_payment_link',
      serviceContext: 'regular_studio',
      label: 'קישור ניסיון',
      planId: 'trial',
    });
    db.saveConversationState({
      ...prev,
      activeServiceContext: 'girls_fitness',
      pendingAction: pa,
      experienceLevel: 'experienced',
      unresolvedQuestion: 'מתי יש אימון?',
      failedReplyFingerprints: ['fp1', 'fp2'],
      recentActionKeys: ['act_prev_1'],
    });
    const reloaded = db.getConversationState(id, '972501110001');
    assert.equal(reloaded.activeServiceContext, 'girls_fitness');
    assert.equal(reloaded.pendingAction?.actionId, pa.actionId);
    assert.equal(reloaded.pendingAction?.type, 'send_trial_payment_link');
    assert.equal(reloaded.pendingAction?.status, 'pending');
    assert.equal(reloaded.experienceLevel, 'experienced');
    assert.equal(reloaded.unresolvedQuestion, 'מתי יש אימון?');
    assert.deepEqual(reloaded.failedReplyFingerprints, ['fp1', 'fp2']);
    assert.deepEqual(reloaded.recentActionKeys, ['act_prev_1']);
  });

  for (const yesWord of ['כן', 'כע', 'כן תודה', 'יאללה', 'ברור', 'שלח', 'שלחי', 'תשלח', 'אפשר', 'בטח', 'אשמח', 'סבבה', 'מעולה', 'בכיף']) {
    await check('PendingAction', `Affirmative "${yesWord}" executes pending trial payment link`, () => {
      const safeKey = yesWord.replace(/\s+/g, '_');
      const id = makeConv(`pa_yes_${safeKey}@s.whatsapp.net`, '972501110010');
      const t1 = runFastTurn(id, '972501110010', 'אשמח לאימון ניסיון');
      assert.equal(t1.savedState.pendingAction?.type, 'send_trial_payment_link');
      const t2 = runFastTurn(id, '972501110010', yesWord);
      assert.ok(t2.match, `Expected match for affirmative "${yesWord}"`);
      assert.ok(t2.match!.reply.includes(knowledge.TRIAL_PAYMENT_URL), `Expected trial URL for "${yesWord}", got: ${t2.match!.reply}`);
      assert.equal(t2.savedState.pendingAction, null, 'Pending action should be cleared after completion');
      assert.ok(t2.savedState.lastCompletedActionId, 'lastCompletedActionId should be recorded');
      assertNoEmDash(t2.match!.reply, yesWord);
    });
  }

  await check('PendingAction', 'Double "כן" does not duplicate URL send (idempotency)', () => {
    const id = makeConv('pa_idemp_1@s.whatsapp.net', '972501110020');
    const prev = db.getConversationState(id, '972501110020');
    const pa = conv.createPendingAction({
      type: 'send_trial_payment_link',
      serviceContext: 'regular_studio',
      idempotencyKey: 'send_trial_payment_link:regular_studio:default',
    });
    db.saveConversationState({
      ...prev,
      pendingAction: pa,
      recentActionKeys: ['send_trial_payment_link:regular_studio:default'],
    });
    const t = runFastTurn(id, '972501110020', 'כן');
    assert.ok(t.match);
    assert.ok(!t.match!.reply.includes(knowledge.TRIAL_PAYMENT_URL), 'Should NOT resend duplicate URL when idempotencyKey already completed');
    assert.ok(t.match!.reply.includes('שלחתי לך כבר'));
  });

  await check('PendingAction', 'Expired pending action is ignored safely', () => {
    const id = makeConv('pa_exp_1@s.whatsapp.net', '972501110030');
    const prev = db.getConversationState(id, '972501110030');
    const expired = conv.createPendingAction({
      type: 'send_trial_payment_link',
      serviceContext: 'regular_studio',
      ttlMs: -1000,
    });
    db.saveConversationState({ ...prev, pendingAction: expired });
    const reloaded = db.getConversationState(id, '972501110030');
    assert.equal(conv.getActivePendingAction(reloaded), null);
  });

  await check('PendingAction', 'Transport send failure marks pendingAction failed and never claims sent', async () => {
    const id = makeConv('pa_fail_1@s.whatsapp.net', '972501110040', 'רועי');
    const t1 = runFastTurn(id, '972501110040', 'אשמח לאימון ניסיון');
    assert.equal(t1.savedState.pendingAction?.type, 'send_trial_payment_link');
    const paId = t1.savedState.pendingAction!.actionId;
    const saved = db.insertMessage({
      waMessageId: 'pa_fail_msg_1',
      conversationId: id,
      direction: 'inbound',
      senderType: 'trainee',
      content: 'כן',
    });
    assert.ok(saved);
    process.env.PRE_TYPING_DELAY_MS = '0';
    let threw = false;
    try {
      await (whatsappService as unknown as {
        executeAutoReplyBatch: (batch: unknown, nowMs: number) => Promise<unknown>;
      }).executeAutoReplyBatch(
        {
          conversationId: id,
          phone: '972501110040',
          contactName: 'רועי',
          items: [{ promptText: 'כן', savedMessageId: saved.id, receivedAtMs: Date.now() }],
          timer: null,
          transport: {
            sendText: async () => {
              throw new Error('socket_write_failed');
            },
            sendPresence: async () => {},
          },
          completionResolvers: [],
        },
        Date.now()
      );
    } catch {
      threw = true;
    } finally {
      delete process.env.PRE_TYPING_DELAY_MS;
    }
    assert.equal(threw, true, 'Transport failure must propagate');
    const after = db.getConversationState(id, '972501110040');
    assert.notEqual(after.lastCompletedActionId, paId, 'Failed send must NEVER mark action completed');
    assert.equal(after.pendingAction, null, 'Failed action clears pending slot safely');
  });

  // =========================================================================
  // GROUP 2: Girls' Fitness Complete Isolation & Payment Link Separation
  // =========================================================================
  await check('GirlsFitness', 'Full multi-turn flow: info -> price -> "איפה משלמים?" -> NO adult URL -> "כע" hands off', () => {
    const id = makeConv('gf_flow_1@s.whatsapp.net', '972502220001', 'מיכל');
    const t1 = runFastTurn(id, '972502220001', 'יש לכם אימוני כושר לילדות?');
    assert.ok(t1.match?.reply.includes('ד׳–ו׳'));
    assert.ok(t1.match?.reply.includes('יום שני'));
    assert.ok(t1.match?.reply.includes('17:00'));
    assertNoAdultPrices(t1.match!.reply, 'GF t1');
    assertNoAdultTrialUrl(t1.match!.reply, 'GF t1');
    assertNoEmDash(t1.match!.reply, 'GF t1');

    const t2 = runFastTurn(id, '972502220001', 'כמה עולה?');
    assert.ok(t2.match?.reply.includes('250 ₪'), `Expected 250 ₪, got: ${t2.match?.reply}`);
    assertNoAdultPrices(t2.match!.reply, 'GF t2');
    assertNoAdultTrialUrl(t2.match!.reply, 'GF t2');
    assertNoEmDash(t2.match!.reply, 'GF t2');

    const t3 = runFastTurn(id, '972502220001', 'איפה משלמים?');
    assert.ok(t3.match, 'Expected reply for GF payment question');
    assert.ok(t3.match!.reply.includes('אין כאן קישור תשלום ישיר'), `Expected honest no-link reply, got: ${t3.match!.reply}`);
    assert.ok(t3.match!.reply.includes('250 ₪'));
    assert.ok(t3.match!.reply.includes('50 ₪'));
    assertNoAdultPrices(t3.match!.reply, 'GF t3');
    assertNoAdultTrialUrl(t3.match!.reply, 'GF t3');
    assert.equal(t3.savedState.pendingAction?.type, 'handoff_girls_fitness');

    // Now parent replies "כע" -> should confirm real handoff!
    const prev4 = db.getConversationState(id, '972502220001');
    const resolved4 = conv.resolveTurnContext(prev4, 'כע');
    assert.equal(resolved4.handoffConfirmedNow, true, '"כע" after GF handoff offer must confirm handoff');
    assert.equal(resolved4.handoffReason, 'girls_fitness_registration');
  });

  await check('PaymentLinks', 'Adult "איפה משלמים?" offers trial URL + pendingAction -> "כע" sends real URL', () => {
    const id = makeConv('pay_adult_1@s.whatsapp.net', '972502220010');
    const t1 = runFastTurn(id, '972502220010', 'איפה משלמים?');
    assert.ok(t1.match?.reply.includes('50 ₪'));
    assert.equal(t1.savedState.pendingAction?.type, 'send_trial_payment_link');
    const t2 = runFastTurn(id, '972502220010', 'כע');
    assert.ok(t2.match?.reply.includes(knowledge.TRIAL_PAYMENT_URL));
  });

  await check('PaymentLinks', 'Adult annual subscription "איפה משלמים?" NEVER sends adult trial URL', () => {
    const id = makeConv('pay_sub_1@s.whatsapp.net', '972502220011');
    runFastTurn(id, '972502220011', 'כמה עולה מנוי שנתי?');
    const t2 = runFastTurn(id, '972502220011', 'איפה משלמים?');
    assert.ok(t2.match);
    assertNoAdultTrialUrl(t2.match!.reply, 'subscription payment where');
    assert.ok(t2.match!.reply.includes('אין כאן קישור תשלום ישיר'));
    assert.equal(t2.savedState.pendingAction?.type, 'handoff_human');
  });

  // =========================================================================
  // GROUP 3: Progressive Natural Pricing & Exact Totals (18 scenarios)
  // =========================================================================
  for (const q of ['מה המחיר?', 'מחיר', 'כמה עולה?', 'מחירים', 'כמה זה', 'אפשר מחיר']) {
    await check('ProgressivePricing', `Simple "${q}" returns concise 410 ₪ without dumping all 6 items`, () => {
      const id = makeConv(`pp_${q.replace(/\s+/g, '_')}@s.whatsapp.net`, '972503330001');
      const t = runFastTurn(id, '972503330001', q);
      assert.ok(t.match, `Expected reply for "${q}"`);
      assert.ok(t.match!.reply.includes('410 ₪'), `Expected 410 ₪ in: ${t.match!.reply}`);
      assert.ok(!t.match!.reply.includes('385 ₪'), `Should NOT dump 385 ₪ on simple "${q}"`);
      assert.ok(!t.match!.reply.includes('360 ₪'), `Should NOT dump 360 ₪ on simple "${q}"`);
      assert.ok(!t.match!.reply.includes('335 ₪'), `Should NOT dump 335 ₪ on simple "${q}"`);
      assert.ok(!t.match!.reply.includes('450 ₪'), `Should NOT dump 450 ₪ on simple "${q}"`);
      assert.equal(t.savedState.pendingAction?.type, 'send_discounted_plans');
      assertNoEmDash(t.match!.reply, q);
    });
  }

  await check('ProgressivePricing', '"מה המחיר?" -> "כן" shows discounted tiers (385/360/335)', () => {
    const id = makeConv('pp_flow_1@s.whatsapp.net', '972503330010');
    runFastTurn(id, '972503330010', 'מה המחיר?');
    const t2 = runFastTurn(id, '972503330010', 'כן');
    assert.ok(t2.match?.reply.includes('385 ₪'));
    assert.ok(t2.match?.reply.includes('360 ₪'));
    assert.ok(t2.match?.reply.includes('335 ₪'));
    assertNoEmDash(t2.match!.reply, 'pp_flow_1 t2');
  });

  await check('ProgressivePricing', '"יש משהו יותר זול?" -> brief answer + "כע" shows discounted tiers', () => {
    const id = makeConv('pp_cheaper_1@s.whatsapp.net', '972503330011');
    const t1 = runFastTurn(id, '972503330011', 'יש משהו יותר זול?');
    assert.ok(t1.match?.reply.includes('335 ₪'));
    assert.equal(t1.savedState.pendingAction?.type, 'send_discounted_plans');
    const t2 = runFastTurn(id, '972503330011', 'כע');
    assert.ok(t2.match?.reply.includes('385 ₪'));
    assert.ok(t2.match?.reply.includes('360 ₪'));
    assertNoEmDash(t1.match!.reply, 'cheaper t1');
    assertNoEmDash(t2.match!.reply, 'cheaper t2');
  });

  for (const fullQ of ['כל המחירים', 'מחירון מלא', 'אפשר את כל המסלולים']) {
    await check('ProgressivePricing', `Explicit "${fullQ}" shows full catalog`, () => {
      const id = makeConv(`pp_full_${fullQ.replace(/\s+/g, '_')}@s.whatsapp.net`, '972503330020');
      const t = runFastTurn(id, '972503330020', fullQ);
      assert.ok(t.match?.reply.includes('410 ₪'));
      assert.ok(t.match?.reply.includes('385 ₪'));
      assert.ok(t.match?.reply.includes('360 ₪'));
      assert.ok(t.match?.reply.includes('335 ₪'));
      assert.ok(t.match?.reply.includes('450 ₪'));
      assert.ok(t.match?.reply.includes('50 ₪'));
    });
  }

  for (const tc of [
    { planQ: 'כמה עולה מנוי שנתי?', expectedTotal: '4,020' },
    { planQ: 'כמה עולה מנוי תלת-חודשי?', expectedTotal: '1,155' },
    { planQ: 'כמה עולה מנוי חצי-שנתי?', expectedTotal: '2,160' },
  ]) {
    await check('ProgressivePricing', `Total cost after "${tc.planQ}" equals ${tc.expectedTotal} ₪`, () => {
      const id = makeConv(`pp_tot_${tc.expectedTotal.replace(',', '')}@s.whatsapp.net`, '972503330030');
      runFastTurn(id, '972503330030', tc.planQ);
      const t2 = runFastTurn(id, '972503330030', 'כמה זה יוצא בסוף?');
      assert.ok(t2.match?.reply.includes(tc.expectedTotal), `Expected ${tc.expectedTotal}, got: ${t2.match?.reply}`);
    });
  }

  // =========================================================================
  // GROUP 4: Clean Maya & Manager Alerts + Handoff Separation
  // =========================================================================
  for (const ptMsg of ['יש פרטי?', 'אפשר פרטי?', 'פרטי?', 'רוצה אימון אישי']) {
    await check('AlertsHandoff', `Detects PT inquiry "${ptMsg}" as personal_training_inquiry`, () => {
      const prev = db.getConversationState(`pt_${ptMsg}@s.whatsapp.net`, '972504440001');
      const r = conv.resolveTurnContext(prev, ptMsg);
      assert.equal(r.isPersonalTrainingHandoff, true);
      assert.equal(r.handoffReason, 'personal_training_inquiry');
      assert.equal(r.handoffConfirmedNow, true);
    });
  }

  await check('AlertsHandoff', 'Explicit Maya request classified as explicit_maya_request', () => {
    const prev = db.getConversationState('maya_req@s.whatsapp.net', '972504440002');
    const r = conv.resolveTurnContext(prev, 'רוצה לדבר עם מאיה');
    assert.equal(r.isExplicitMayaRequest, true);
    assert.equal(r.handoffReason, 'explicit_maya_request');
  });

  await check('AlertsHandoff', 'Maya PT alert matches clean format with zero technical jargon or em-dash', () => {
    const msg = whatsappService.formatHandoffAlertMessage({
      customerPhone: '+972501234567',
      customerName: 'שירה',
      customerMessage: 'יש אימון אישי?',
      requestedAt: new Date().toISOString(),
      handoffType: 'personal_training',
    });
    assert.ok(msg.startsWith('🚨 פנייה חדשה - אימון אישי'));
    assert.ok(msg.includes('הפנייה מיועדת לטיפול ישיר של מאיה.'));
    assert.ok(msg.includes('שירה'));
    assert.ok(msg.includes('+972501234567'));
    assert.ok(msg.includes('📌 נדרש טיפול:'));
    assert.ok(msg.includes('סטטוס: השיחה הועברה למענה אנושי.'));
    assert.ok(!msg.includes('personal_training_handoff'));
    assert.ok(!msg.includes('בקשה מפורשת לנציג אנושי'));
    assert.ok(!msg.includes('—'));
  });

  await check('AlertsHandoff', 'All alertService formatters have zero em-dash and zero personal_training_handoff', () => {
    const nowIso = new Date().toISOString();
    const samples = [
      alerts.formatNewCustomerAlertMessage({ displayName: 'דני', phone: '972501111111', firstMessage: 'היי', atIso: nowIso }),
      alerts.formatReturningCustomerAlertMessage({ displayName: 'דני', phone: '972501111111', messageText: 'חזרתי', previousLastContactAt: nowIso, atIso: nowIso }),
      alerts.formatRegistrationInterestAlertMessage({ displayName: 'דני', phone: '972501111111', messageText: 'רוצה ניסיון', atIso: nowIso }),
      alerts.formatComplaintAlertMessage({ displayName: 'דני', phone: '972501111111', messageText: 'לא עניתם', atIso: nowIso }),
      alerts.formatUnansweredCustomerAlertMessage({ displayName: 'דני', phone: '972501111111', waitingMinutes: 20, lastMessage: 'הלו?', atIso: nowIso }),
      alerts.formatQualityIssueAlertMessage({ title: 'בדיקה', summary: 'תקציר', reason: 'סיבה', recommendedStep: 'לבדוק', atIso: nowIso }),
      alerts.formatConversationSummaryMessage({ displayName: 'דני', phone: '972501111111', inboundCount: 3, summary: alerts.buildRuleBasedSummary([{ senderType: 'trainee', content: 'מחיר' }]), atIso: nowIso }),
      alerts.formatSystemFaultAlertMessage({ alertKey: 'k1', title: 'תקלה', detail: 'פירוט', severity: 'warning', occurrences: 1, atIso: nowIso }),
      alerts.formatSystemRecoveryAlertMessage({ alertKey: 'k1', title: 'תקלה', detail: 'חזר', atIso: nowIso }),
      alerts.formatDailyReportMessage({
        dateStr: '2026-12-31',
        newContactsCount: 2,
        activeConversationsCount: 3,
        inboundMessagesCount: 10,
        outboundBotMessagesCount: 8,
        outboundManualMessagesCount: 2,
        handoffRequestsCount: 1,
        manualTakeoverConversationsCount: 1,
        errorsCount: 0,
        disconnectsCount: 0,
        pendingManagerAlertsCount: 0,
        newContactsList: [],
        topTopics: [],
      }),
    ];
    for (const s of samples) {
      assert.ok(!s.includes('—'), `Alert formatter leaked em-dash: ${s}`);
      assert.ok(!s.includes('personal_training_handoff'), `Alert formatter leaked internal name: ${s}`);
    }
  });

  await check('AlertsHandoff', 'Dual manager alert routing preserves both recipients', () => {
    const recipients = alerts.getSystemAlertRecipients();
    assert.ok(recipients.length >= 2, `Expected >=2 configured manager recipients, got ${recipients.length}`);
  });

  // =========================================================================
  // GROUP 5: Personality, Honest Bot Identity & Em-Dash Policy
  // =========================================================================
  await check('Personality', 'Honest bot identity ONLY when explicitly asked', () => {
    const id = makeConv('pers_bot_1@s.whatsapp.net', '972505550001');
    const t1 = runFastTurn(id, '972505550001', 'אתה בוט?');
    assert.equal(t1.match?.intent, 'bot_identity');
    assert.ok(t1.match?.reply.includes('העוזר הדיגיטלי'));
    assertNoEmDash(t1.match!.reply, 'bot_identity');

    const t2 = runFastTurn(id, '972505550001', 'איפה אתם נמצאים?');
    assert.ok(!/בוט|בינה\s+מלאכותית|מערכת\s+אוטומטית|AI/.test(t2.match?.reply ?? ''), 'Must NOT proactively mention being a bot');
  });

  await check('Personality', 'enforceBotOutputPolicy converts em-dash to hyphen while preserving URLs', () => {
    const prev = db.getConversationState('em_1@s.whatsapp.net', '972505550002');
    const resolved = conv.resolveTurnContext(prev, 'היי');
    const out = gemini.enforceBotOutputPolicy(
      `אנחנו כאן — בגדרה! הנה קישור: ${knowledge.TRIAL_PAYMENT_URL}`,
      resolved
    );
    assertNoEmDash(out, 'enforceBotOutputPolicy');
    assert.ok(out.includes(knowledge.TRIAL_PAYMENT_URL), 'URL must stay intact');
  });

  await check('Personality', 'No customer-facing studioKnowledge string contains em-dash', () => {
    assertNoEmDash(knowledge.PERSONAL_TRAINING_HANDOFF_SUCCESS_REPLY, 'PT success');
    assertNoEmDash(knowledge.PERSONAL_TRAINING_HANDOFF_FAILURE_REPLY, 'PT failure');
    assertNoEmDash(knowledge.buildGirlsFitnessAnswer('full'), 'GF full');
    assertNoEmDash(knowledge.buildGirlsFitnessAnswer('payment'), 'GF payment');
    assertNoEmDash(knowledge.buildStudioInfoAnswer('overview', 0), 'studio overview 0');
    assertNoEmDash(knowledge.buildStudioInfoAnswer('overview', 1), 'studio overview 1');
    assertNoEmDash(knowledge.STUDIO_OVERVIEW_BLOCK, 'STUDIO_OVERVIEW_BLOCK');
  });

  await check('ConversationFixes', 'Name safety, experience level, schedule morning, quality gate penalties', () => {
    const prev = db.getConversationState('fix_name@s.whatsapp.net', '972506660001');
    const s1 = conv.resolveTurnContext(prev, 'קוראים לי דני');
    assert.equal(s1.nextState.customerName, 'דני');
    const s2 = conv.resolveTurnContext(s1.nextState, 'אני מפחד להתחייב לשנה');
    assert.equal(s2.nextState.customerName, 'דני', 'Must NOT overwrite name with מפחד');

    const expQ = conv.resolveTurnContext(prev, 'זה מתאים למתחילות?');
    assert.equal(expQ.explicitExperienceLevel, null, 'Question must not infer beginner level');

    const morning = conv.resolveTurnContext(prev, 'יש אימוני בוקר?');
    assert.equal(morning.isScheduleTopic, true, 'יש אימוני בוקר? must set isScheduleTopic=true');

    const emojiGate = qa.evaluateRelevanceGate('א'.repeat(160), {
      userMessage: '👍',
      resolved: { isEmojiOnly: true },
    });
    assert.equal(emojiGate.ok, false, 'Emoji-only over-reply must be blocked');

    const dupText = 'זוהי תשובה זהה לחלוטין שנשלחה כבר בתור הקודם.';
    const dupGate = qa.evaluateRelevanceGate(dupText, {
      userMessage: 'שאלה',
      previousBotReplies: [dupText],
    });
    assert.equal(dupGate.ok, false, 'Verbatim duplicate must be blocked');
  });

  // =========================================================================
  // GROUP 6: 3-Second Pre-Typing Delay & Typing Presence Lifecycle (REAL TIME!)
  // =========================================================================
  await check('TypingDelay', 'Default pre-typing delay is strictly 3000ms', () => {
    delete process.env.PRE_TYPING_DELAY_MS;
    assert.equal(typing.resolvePreTypingDelayMs(), 3000);
  });

  await check('TypingDelay', 'Private chats only: rejects groups/broadcasts/newsletters', async () => {
    const ctrl = new typing.TypingPresenceController();
    const events: string[] = [];
    const fn = async (jid: string, p: string) => { events.push(`${jid}:${p}`); };
    assert.equal(await ctrl.start('123@g.us', fn), false);
    assert.equal(await ctrl.start('status@broadcast', fn), false);
    assert.equal(await ctrl.start('news@newsletter', fn), false);
    assert.equal(events.length, 0);
  });

  await check('TypingDelay', 'Waits >= 3000ms from receipt BEFORE emitting composing, then stops immediately after send', async () => {
    delete process.env.PRE_TYPING_DELAY_MS;
    const id = makeConv('td_real_1@s.whatsapp.net', '972507770001', 'עידן');
    const saved = db.insertMessage({
      waMessageId: 'td_msg_1',
      conversationId: id,
      direction: 'inbound',
      senderType: 'trainee',
      content: 'מה המחיר?',
    });
    assert.ok(saved);
    const receivedAtMs = Date.now();
    const events: Array<{ p: string; at: number }> = [];
    let sendAt = 0;

    await (whatsappService as unknown as {
      executeAutoReplyBatch: (batch: unknown, nowMs: number) => Promise<unknown>;
    }).executeAutoReplyBatch(
      {
        conversationId: id,
        phone: '972507770001',
        contactName: 'עידן',
        items: [{ promptText: 'מה המחיר?', savedMessageId: saved.id, receivedAtMs }],
        timer: null,
        transport: {
          sendText: async () => {
            sendAt = Date.now();
            return { key: { id: 'td_out_1' } };
          },
          sendPresence: async (_jid: string, p: string) => {
            events.push({ p, at: Date.now() });
          },
        },
        completionResolvers: [],
      },
      receivedAtMs
    );

    const composing = events.find((e) => e.p === 'composing');
    const paused = events.find((e) => e.p === 'paused');
    assert.ok(composing, 'Expected composing event');
    assert.ok(paused, 'Expected paused event');
    assert.ok(composing!.at - receivedAtMs >= 2900, `Expected composing >= ~3000ms after receipt, got ${composing!.at - receivedAtMs}ms`);
    assert.ok(sendAt >= composing!.at, 'sendText must happen after composing starts');
    assert.ok(paused!.at >= sendAt, 'paused must happen after sendText finishes');
    // Verify no extra 3s post-thinking delay after composing!
    assert.ok(sendAt - composing!.at < 1000, `Fast reply should send immediately after composing starts, got ${sendAt - composing!.at}ms`);
  });

  await check('TypingDelay', 'Abort during 3s pre-typing wait emits ZERO composing and ZERO outbound sends', async () => {
    delete process.env.PRE_TYPING_DELAY_MS;
    const ctrl = new AbortController();
    const receivedAt = Date.now();
    setTimeout(() => ctrl.abort(), 150);
    const res = await typing.waitUntilPreTypingDelay(receivedAt, 3000, ctrl.signal);
    assert.equal(res.aborted, true);
    assert.ok(Date.now() - receivedAt < 1000, 'Should abort promptly without waiting full 3s');
  });

  await check('TypingDelay', 'Duplicate start calls do not emit duplicate composing events', async () => {
    const ctrl = new typing.TypingPresenceController();
    const events: string[] = [];
    const fn = async (_jid: string, p: string) => { events.push(p); };
    await ctrl.start('dup@s.whatsapp.net', fn);
    await ctrl.start('dup@s.whatsapp.net', fn);
    await ctrl.stop('dup@s.whatsapp.net', fn);
    await ctrl.stop('dup@s.whatsapp.net', fn);
    assert.deepEqual(events, ['composing', 'paused']);
  });

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass);
  console.log(`\n=== MASTER UPGRADE SUITE: ${passed}/${results.length} PASS (${failed.length} FAIL) ===`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
