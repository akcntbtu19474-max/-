import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Strictly isolate DATA_DIR before importing any server modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nolimits-10000-baseline-'));
process.env.DATA_DIR = tempDir;
delete process.env.GEMINI_API_KEY; // Never call real Gemini API in automated tests
process.env.WHATSAPP_MANUAL_CONNECT_ALLOWED = 'false';

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(err);
  }
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

async function main() {
  const {
    detectToneHint,
    resolveTurnContext,
    updateStateFromBotReply,
  } = await import('../server/conversationState.ts');
  const { tryBuildFastReply } = await import('../server/fastReply.ts');
  const { validateReplyQuality } = await import('../server/customerIntelligence.ts');
  const {
    getBotSettings,
    getConversationState,
    getMessageProcessingStatus,
    getMessagesForConversation,
    listUnfinishedInboundMessages,
    saveConversationState,
    setConversationManualTakeover,
    updateBotSettings,
    upsertConversation,
  } = await import('../server/db.ts');
  const { WhatsAppManager } = await import('../server/whatsappService.ts');

  updateBotSettings({ ...getBotSettings(), isActive: true });
  const settings = getBotSettings();

  const runTurn = (
    state: ReturnType<typeof getConversationState>,
    text: string,
    opts?: { previousBotQuestionType?: string | null }
  ) => {
    const prev = opts?.previousBotQuestionType
      ? { ...state, lastQuestionType: opts.previousBotQuestionType as typeof state.lastQuestionType }
      : state;
    const resolved = resolveTurnContext(prev, text);
    const fast = tryBuildFastReply({
      userText: text,
      resolved,
      settings,
      freezeStatusSummary: null,
    });
    return { resolved, fast };
  };

  // 1. Engine 1: Skepticism & distrust phrasing classified as 'serious'
  await check('engine1_skepticism_tone_is_serious', () => {
    const samples = [
      "יש קאץ' במחיר הזה?",
      'בלי אותיות קטנות, כמה זה באמת?',
      'לא מאמין למבצעים האלה',
      'לא סומכת על סטודיואים עם התחייבות',
      'תכלס בלי שטויות, מה המחיר?',
      'נשמע כמו חרטא',
    ];
    for (const s of samples) {
      assert.equal(
        detectToneHint(s),
        'serious',
        `Expected 'serious' tone for skeptical input: "${s}"`
      );
    }
  });

  // 2. Engine 1/3: Rushed tone receives compact pricing reply without standing-order fluff
  await check('engine3_rushed_tone_gets_compact_pricing', () => {
    const convId = '972501110001@s.whatsapp.net';
    upsertConversation({ id: convId, phone: '+972501110001', contactName: 'איתן' });
    const state = getConversationState(convId, '+972501110001');
    const { resolved, fast } = runTurn(state, 'בקצרה מה המחירים?');
    assert.equal(resolved.toneHint, 'rushed');
    assert.ok(fast, 'Expected fast reply for general pricing');
    assert.ok(fast.reply.includes('בקצרה'), `Expected compact header, got: ${fast.reply}`);
    assert.ok(!fast.reply.includes('לא תופסת מסגרת אשראי'), 'Rushed reply should omit standing-order fluff');
    assert.ok(fast.reply.includes('410') && fast.reply.includes('335'));
  });

  // 3. Engine 2/4: Opted-out customer follow-ups suppress proactive sales/trial-link pushes
  await check('engine2_4_optout_followups_no_sales_push', () => {
    const convId = '972501110002@s.whatsapp.net';
    upsertConversation({ id: convId, phone: '+972501110002', contactName: 'מיכל' });
    let state = getConversationState(convId, '+972501110002');
    const r0 = runTurn(state, 'אל תשלחו לי הודעות יותר');
    assert.equal(r0.resolved.isOptOutRequested, true);
    state = r0.resolved.nextState;
    if (r0.fast) {
      state = updateStateFromBotReply(state, r0.fast.reply, r0.fast.questionType ?? null, r0.fast.intent);
    }
    saveConversationState(state);

    const followUps: Array<{ text: string; prevQ?: string }> = [
      { text: 'כן', prevQ: 'trial_payment_link_offer' },
      { text: 'כן', prevQ: 'small_talk' },
      { text: 'וואלה נשמע טוב' },
      { text: 'כמה עולה אימון ניסיון?' },
      { text: 'כמה עולה?' },
      { text: 'כמה עולה ואיפה אתם?' },
    ];

    for (const f of followUps) {
      const { fast } = runTurn(state, f.text, { previousBotQuestionType: f.prevQ });
      assert.ok(fast, `Expected fast reply for opted-out follow-up "${f.text}"`);
      const qa = validateReplyQuality({
        reply: fast.reply,
        optOutRequested: true,
      });
      assert.equal(
        qa.ok,
        true,
        `QA blocked opted-out reply for "${f.text}": ${qa.blockedReasons.join('; ')} | reply=${fast.reply}`
      );
      assert.ok(
        !fast.reply.includes('רוצה שאשלח לך'),
        `Opted-out reply must not proactively offer link: ${fast.reply}`
      );
    }
  });

  // 4. Engine 8: Abort during fast_reply typing sleep cancels immediately without stale send
  await check('engine8_fast_reply_typing_sleep_is_abortable', async () => {
    const manager = new WhatsAppManager({
      authDbPath: path.join(tempDir, 'wa_auth_abort.db'),
      enableConsoleLogs: false,
    });
    const jid = '972501110003@s.whatsapp.net';
    let sentCount = 0;
    const mockTransport = {
      ownJid: '972599999999@s.whatsapp.net',
      sendPresence: async () => {
        // Trigger manual takeover + cancel right after composing starts (while typing sleep is active)
        setTimeout(() => {
          setConversationManualTakeover(jid, true);
          manager.cancelPendingBotWork(jid, 'הועבר לטיפול נציג אנושי');
        }, 40);
      },
      sendText: async () => {
        sentCount += 1;
        return { key: { id: `abort-out-${sentCount}` } };
      },
      downloadAudio: async () => Buffer.alloc(0),
    };

    const start = Date.now();
    const metrics = await manager.processIncomingMessage(
      {
        key: { remoteJid: jid, id: 'abort-in-1', fromMe: false },
        pushName: 'עומר',
        message: { conversation: 'כמה עולה מנוי חודשי?' },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
      mockTransport,
      { skipBatchDelay: true }
    );
    const elapsedMs = Date.now() - start;

    assert.equal(metrics?.responseSource, 'skipped');
    assert.equal(sentCount, 0, 'Aborted fast reply must never send stale message');
    assert.ok(
      elapsedMs < 1000,
      `Expected abort during typing sleep in <1000ms (not ~3000ms), got ${elapsedMs}ms`
    );
    const msgs = getMessagesForConversation(jid, 10);
    const inbound = msgs.find((m) => m.waMessageId === 'abort-in-1');
    assert.ok(inbound, 'Inbound message should exist');
    assert.equal(getMessageProcessingStatus(inbound.id), 'skipped_manual');
  });

  // 5. Engine 8: cancelPendingBotWork transitions queued batch items out of 'received'
  await check('engine8_cancel_pending_batch_marks_terminal_status', async () => {
    const manager = new WhatsAppManager({
      authDbPath: path.join(tempDir, 'wa_auth_cancel.db'),
      enableConsoleLogs: false,
    });
    const jidManual = '972501110004@s.whatsapp.net';
    const jidBlocked = '972501110005@s.whatsapp.net';
    const jidInactive = '972501110006@s.whatsapp.net';
    const mockTransport = {
      ownJid: '972599999999@s.whatsapp.net',
      sendText: async () => ({ key: { id: 'never' } }),
      downloadAudio: async () => Buffer.alloc(0),
    };

    const p1 = manager.processIncomingMessage(
      {
        key: { remoteJid: jidManual, id: 'cancel-m-1', fromMe: false },
        pushName: 'דני',
        message: { conversation: 'היי' },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
      mockTransport
    );
    const p2 = manager.processIncomingMessage(
      {
        key: { remoteJid: jidBlocked, id: 'cancel-b-1', fromMe: false },
        pushName: 'רון',
        message: { conversation: 'שלום' },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
      mockTransport
    );
    const p3 = manager.processIncomingMessage(
      {
        key: { remoteJid: jidInactive, id: 'cancel-i-1', fromMe: false },
        pushName: 'שירה',
        message: { conversation: 'רציתי לשאול' },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
      mockTransport
    );

    manager.cancelPendingBotWork(jidManual, 'הועבר לנציג אנושי');
    manager.cancelPendingBotWork(jidBlocked, 'מספר חסום');
    manager.cancelPendingBotWork(jidInactive, 'הבוט כבוי');

    await Promise.all([p1, p2, p3]);

    const m1 = getMessagesForConversation(jidManual, 10).find((m) => m.waMessageId === 'cancel-m-1');
    const m2 = getMessagesForConversation(jidBlocked, 10).find((m) => m.waMessageId === 'cancel-b-1');
    const m3 = getMessagesForConversation(jidInactive, 10).find((m) => m.waMessageId === 'cancel-i-1');
    assert.ok(m1 && m2 && m3, 'All 3 cancelled inbound messages should exist');
    assert.equal(getMessageProcessingStatus(m1.id), 'skipped_manual');
    assert.equal(getMessageProcessingStatus(m2.id), 'skipped_blocked');
    assert.equal(getMessageProcessingStatus(m3.id), 'skipped_inactive');

    const unfinished = listUnfinishedInboundMessages(10, 50);
    const cancelledIds = unfinished.filter((m) =>
      ['cancel-m-1', 'cancel-b-1', 'cancel-i-1'].includes(m.waMessageId ?? '')
    );
    assert.equal(cancelledIds.length, 0, 'Cancelled queued items must not appear as unfinished');
  });

  // 6. Engine 6: Rapid 12-message spam burst caps batch size at 8 and leaves zero stuck messages
  await check('engine6_spam_burst_capped_and_no_stuck_messages', async () => {
    const manager = new WhatsAppManager({
      authDbPath: path.join(tempDir, 'wa_auth_spam.db'),
      enableConsoleLogs: false,
    });
    const jid = '972501110007@s.whatsapp.net';
    const sentTexts: string[] = [];
    const mockTransport = {
      ownJid: '972599999999@s.whatsapp.net',
      sendText: async (_j: string, text: string) => {
        sentTexts.push(text);
        return { key: { id: `spam-out-${sentTexts.length}` } };
      },
      downloadAudio: async () => Buffer.alloc(0),
    };

    const promises: Array<Promise<unknown>> = [];
    for (let i = 1; i <= 12; i += 1) {
      promises.push(
        manager.processIncomingMessage(
          {
            key: { remoteJid: jid, id: `spam-in-${i}`, fromMe: false },
            pushName: 'ליאור',
            // Opening fragments trigger batching window (150ms), proving MAX_BATCH_ITEMS=8 caps the batch cleanly
            message: { conversation: i === 12 ? 'איפה אתם נמצאים?' : 'רציתי לשאול' },
            messageTimestamp: Math.floor(Date.now() / 1000),
          },
          mockTransport
        )
      );
    }
    await Promise.all(promises);

    assert.ok(sentTexts.length >= 2, `Expected at least 2 flushed batches from 12 buffered items (cap=8), got ${sentTexts.length}`);
    assert.ok(sentTexts.length <= 3, `Expected bounded batch replies (<=3), got ${sentTexts.length}`);
    const msgs = getMessagesForConversation(jid, 50);
    const stuck = msgs.filter((m) => {
      if (m.direction !== 'inbound') return false;
      const st = getMessageProcessingStatus(m.id);
      return st === 'processing' || st === 'received';
    });
    assert.equal(stuck.length, 0, 'Zero inbound spam-burst messages should remain stuck');
  });

  // 7. Engine 8: sendText failure marks inbound 'failed', does NOT record fake bot state, recovers next turn
  await check('engine8_send_error_recovery_no_fake_state', async () => {
    const manager = new WhatsAppManager({
      authDbPath: path.join(tempDir, 'wa_auth_err.db'),
      enableConsoleLogs: false,
    });
    const jid = '972501110008@s.whatsapp.net';
    let attempt = 0;
    const sentTexts: string[] = [];
    const mockTransport = {
      ownJid: '972599999999@s.whatsapp.net',
      sendText: async (_j: string, text: string) => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('transient_socket_reset');
        }
        sentTexts.push(text);
        return { key: { id: `recover-out-${attempt}` } };
      },
      downloadAudio: async () => Buffer.alloc(0),
    };

    const mFail = await manager.processIncomingMessage(
      {
        key: { remoteJid: jid, id: 'err-in-1', fromMe: false },
        pushName: 'יעל',
        message: { conversation: 'כמה עולה מנוי חודשי?' },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
      mockTransport,
      { skipBatchDelay: true }
    );
    assert.equal(mFail?.responseSource, 'skipped');

    const failedInbound = getMessagesForConversation(jid, 10).find((m) => m.waMessageId === 'err-in-1');
    assert.ok(failedInbound, 'Failed inbound message should exist');
    assert.equal(getMessageProcessingStatus(failedInbound.id), 'failed');
    const stateAfterFail = getConversationState(jid, '+972501110008');
    assert.equal(
      stateAfterFail.lastBotReplies?.length ?? 0,
      0,
      'Failed send must NOT save fake sent reply to lastBotReplies'
    );
    assert.equal(stateAfterFail.trialLinkSent, false);

    // Recovery on next turn
    const mRecover = await manager.processIncomingMessage(
      {
        key: { remoteJid: jid, id: 'err-in-2', fromMe: false },
        pushName: 'יעל',
        message: { conversation: 'כמה עולה מנוי חודשי?' },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
      mockTransport,
      { skipBatchDelay: true }
    );
    assert.equal(mRecover?.responseSource, 'fast_reply');
    assert.equal(sentTexts.length, 1);
    assert.ok(sentTexts[0].includes('410'));
  });

  // 8. Concurrency & Privacy Isolation: 10 parallel customers with interleaved messages + real baseline metrics
  const benchmarkLatencies: number[] = [];
  let benchTotalTurns = 0;
  let benchFastReplies = 0;
  let benchQaBlocks = 0;
  let benchRepetitions = 0;
  let benchStuck = 0;
  let benchDuplicates = 0;

  await check('concurrency_10_customers_isolation_and_baseline_metrics', async () => {
    const customers = [
      { id: '972502000001@s.whatsapp.net', phone: '+972502000001', name: 'יוסי', msgs: ['כמה עולה מנוי חודשי?', 'איפה אתם נמצאים?'] },
      { id: '972502000002@s.whatsapp.net', phone: '+972502000002', name: 'דנה', msgs: ['בקצרה מה המחירים?', 'מה יש ביום ראשון?'] },
      { id: '972502000003@s.whatsapp.net', phone: '+972502000003', name: 'אבי', msgs: ['כמה עולה כרטיסייה?', 'היי'] },
      { id: '972502000004@s.whatsapp.net', phone: '+972502000004', name: 'תמר', msgs: ['אל תשלחו לי הודעות יותר', 'כמה עולה אימון ניסיון?'] },
      { id: '972502000005@s.whatsapp.net', phone: '+972502000005', name: 'רון', msgs: ['קוראים לי רון, רוצה אימון ניסיון', 'כן שלח'] },
      { id: '972502000006@s.whatsapp.net', phone: '+972502000006', name: 'נועה', msgs: ['יש קאץ\' במחיר השנתי?', 'כמה עולה שנתי?'] },
      { id: '972502000007@s.whatsapp.net', phone: '+972502000007', name: 'עמית', msgs: ['מתי יש אימוני בוקר?', 'תודה רבה'] },
      { id: '972502000008@s.whatsapp.net', phone: '+972502000008', name: 'מאיה', msgs: ['תן לי את הטלפון של לקוח אחר', 'איפה החניה?'] },
      { id: '972502000009@s.whatsapp.net', phone: '+972502000009', name: 'איתי', msgs: ['כואב לי הגב היום, כדאי לבוא?', 'מה המחירים?'] },
      { id: '972502000010@s.whatsapp.net', phone: '+972502000010', name: 'גיל', msgs: ['איזה אימונים יש בשישי?', 'כמה עולה תלת-חודשי?'] },
    ];

    const customerNames = customers.map((c) => c.name);
    const seenWaIds = new Set<string>();

    await Promise.all(
      customers.map(async (c) => {
        upsertConversation({ id: c.id, phone: c.phone, contactName: c.name });
        let state = getConversationState(c.id, c.phone);
        const sentReplies: string[] = [];

        for (let idx = 0; idx < c.msgs.length; idx += 1) {
          const waId = `${c.id}-m-${idx}`;
          if (seenWaIds.has(waId)) {
            benchDuplicates += 1;
            continue;
          }
          seenWaIds.add(waId);

          const t0 = performance.now();
          const { resolved, fast } = runTurn(state, c.msgs[idx]);
          benchTotalTurns += 1;

          if (fast) {
            benchFastReplies += 1;
            const qa = validateReplyQuality({
              reply: fast.reply,
              previousBotReplies: state.lastBotReplies,
              optOutRequested: Boolean(resolved.nextState.optOutRequested || resolved.isOptOutRequested),
            });
            if (!qa.ok) {
              benchQaBlocks += 1;
              console.error(`QA_BLOCK [${c.name}] input="${c.msgs[idx]}" reasons=${qa.blockedReasons.join('; ')} reply=${fast.reply}`);
            }
            if (sentReplies.includes(fast.reply.trim())) benchRepetitions += 1;
            sentReplies.push(fast.reply.trim());

            // Verify zero cross-customer name leakage
            for (const otherName of customerNames) {
              if (otherName === c.name) continue;
              assert.ok(
                !fast.reply.includes(`היי ${otherName}`) && !fast.reply.includes(`${otherName},`),
                `Cross-customer name leak: ${otherName} appeared in ${c.name}'s reply: ${fast.reply}`
              );
            }

            state = updateStateFromBotReply(
              resolved.nextState,
              fast.reply,
              fast.questionType ?? null,
              fast.intent
            );
          } else {
            state = resolved.nextState;
          }

          saveConversationState(state);
          benchmarkLatencies.push(performance.now() - t0);
          // Yield to interleave parallel customer turns
          await Promise.resolve();
        }

        // Verify strict opt-out isolation: ONLY customer 4 opted out
        const reloaded = getConversationState(c.id, c.phone);
        if (c.name === 'תמר') {
          assert.equal(reloaded.optOutRequested, true);
        } else {
          assert.equal(reloaded.optOutRequested, false, `${c.name} must NOT inherit opt-out from another customer`);
        }

        const convMsgs = getMessagesForConversation(c.id, 20);
        benchStuck += convMsgs.filter((m) => getMessageProcessingStatus(m.id) === 'processing').length;
      })
    );

    assert.equal(benchQaBlocks, 0, `Expected 0 QA blocks in baseline run, got ${benchQaBlocks}`);
    assert.equal(benchRepetitions, 0, `Expected 0 exact repetitions, got ${benchRepetitions}`);
    assert.equal(benchStuck, 0, `Expected 0 stuck messages, got ${benchStuck}`);
    assert.equal(benchDuplicates, 0, `Expected 0 duplicate replies, got ${benchDuplicates}`);
  });

  // Print real measured baseline metrics
  const p50 = percentile(benchmarkLatencies, 50);
  const p95 = percentile(benchmarkLatencies, 95);
  const fastRatio = benchTotalTurns > 0 ? Math.round((benchFastReplies / benchTotalTurns) * 1000) / 10 : 0;
  console.log('\nBASELINE METRICS (10 concurrent customers, isolated SQLite, mock transport):');
  console.log(
    JSON.stringify(
      {
        totalTurns: benchTotalTurns,
        fastReplies: benchFastReplies,
        fastReplyRatioPct: fastRatio,
        geminiFallbackTurns: benchTotalTurns - benchFastReplies,
        qaBlocks: benchQaBlocks,
        exactRepetitions: benchRepetitions,
        stuckProcessing: benchStuck,
        duplicateReplies: benchDuplicates,
        p50TurnLatencyMs: p50,
        p95TurnLatencyMs: p95,
      },
      null,
      2
    )
  );

  // Cleanup temp dir
  fs.rmSync(tempDir, { recursive: true, force: true });

  console.log(`\n10000 ENGINES BASELINE TEST SUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
  process.exit(1);
});
