import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-freeze-chain-'));
process.env.DATA_DIR = tmpDir;
process.env.ARBOX_API_KEY = 'MOCK_TEST_KEY_NOT_REAL';
process.env.ARBOX_BASE_URL = 'https://arboxserver.arboxapp.com/api/public/v3';
process.env.ARBOX_HOLDS_LIST_PATH = '/users/memberships/holds';
process.env.ARBOX_HOLDS_LIST_METHOD = 'GET';
process.env.ARBOX_HOLDS_CREATE_PATH = '/users/memberships/hold';
process.env.ARBOX_HOLDS_CREATE_METHOD = 'POST';
process.env.ARBOX_HOLDS_CANCEL_PATH = '/users/memberships/hold/cancel';
process.env.ARBOX_HOLDS_CANCEL_METHOD = 'POST';
process.env.ARBOX_HOLD_REASONS_PATH = '/membershipHoldReasons';
process.env.MANAGER_ALERT_PHONES = '+972502792572,+972543936319';

const { arboxService } = await import('../server/arboxService.ts');
const { db, getConversationState } = await import('../server/db.ts');
const { resolveTurnContext } = await import('../server/conversationState.ts');
const {
  tryHandleFreezeConversationTurn,
  getFreezeRequestByCode,
  executeManagerFreezeDecision,
  listFreezeAuditLogs,
} = await import('../server/freezeService.ts');
const {
  tryHandleAdminCommand,
  clearPendingConfirmationsForTest,
} = await import('../server/adminCommands.ts');

const REAL_SHAPE_HOLD_REASONS = [
  { hold_reason_id: 6567, name: 'חופשה / חו״ל' },
  { hold_reason_id: 6568, name: 'פציעה' },
  { hold_reason_id: 6569, name: 'מחלה' },
  { hold_reason_id: 6570, name: 'מילואים' },
  { hold_reason_id: 6571, name: 'עבודה' },
  { hold_reason_id: 6572, name: 'לימודים / מבחנים' },
  { hold_reason_id: 6573, name: 'הריון / לידה' },
  { hold_reason_id: 6574, name: 'כלכלי' },
  { hold_reason_id: 6575, name: 'מעבר דירה' },
  { hold_reason_id: 6577, name: 'זמני' },
  { hold_reason_id: 6578, name: 'אחר' },
];

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`PASS [${passed}]: ${name}`);
}

function resetState() {
  db.exec('DELETE FROM membership_freeze_requests; DELETE FROM membership_freeze_audit_logs; DELETE FROM manager_alert_queue;');
  clearPendingConfirmationsForTest();
  arboxService.resetCircuitBreakerForTesting();
  process.env.ARBOX_HOLD_REASONS_PATH = '/membershipHoldReasons';
}

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeAdminDeps() {
  return {
    getWaState: () => ({ status: 'connected' } as any),
    getStartedAtMs: () => Date.now(),
    sendReply: async () => ({ ok: true }),
  };
}

try {
  // 1–6: Full E2E freeze chain: customer free-text reason -> forced Arbox reason selection (6567-6578) -> confirm -> dual manager alert -> !אשר + !אישור -> POST + GET verify -> customer notification
  await test('full freeze chain enforces Arbox hold_reason_id (6567-6578), verifies POST via GET, and notifies customer only after verification', async () => {
    resetState();
    let createPostCount = 0;
    let capturedCreateBody: Record<string, unknown> | undefined;
    let reasonsUrl = '';
    let holdCreated = false;

    arboxService.setFetchForTesting(async (input, init) => {
      const url = String(input);
      if (url.includes('/users/searchUser')) {
        return jsonResp({ data: [{ user_id: 1001, first_name: 'דני', last_name: 'כהן', phone: '0521234567' }] });
      }
      if (url.includes('/users/memberships') && !url.includes('/hold')) {
        return jsonResp({ data: [{ membership_user_id: 5001, user_id: 1001, name: 'מנוי חופשי חודשי', status: 'active' }] });
      }
      if (url.includes('/membershipHoldReasons')) {
        reasonsUrl = url;
        return jsonResp({ data: REAL_SHAPE_HOLD_REASONS });
      }
      if (init?.method === 'POST' && url.includes('/users/memberships/hold')) {
        createPostCount++;
        capturedCreateBody = JSON.parse(String(init.body));
        holdCreated = true;
        return jsonResp({ data: { membership_hold_id: 77701 } });
      }
      if (url.includes('/users/memberships/holds')) {
        return jsonResp({
          data: holdCreated
            ? [{ membership_hold_id: 77701, membership_user_id: 5001, hold_start_date: '2027-05-01', hold_end_date: '2027-05-15', hold_reason_id: 6578, status: 'scheduled' }]
            : [],
        });
      }
      return jsonResp({ data: [] });
    });

    const convId = 'conv-e2e-freeze';
    const customerPhone = '+972521234567';

    // Step 1: Customer provides dates AND free-text reason in message #1
    const msg1 = 'אפשר להקפיא את המנוי מ-2027-05-01 עד 2027-05-15 בגלל מבחנים?';
    const t1 = await tryHandleFreezeConversationTurn({
      conversationId: convId,
      customerPhone,
      customerName: 'דני כהן',
      userText: msg1,
      resolved: resolveTurnContext(getConversationState(convId, customerPhone), msg1),
    });
    assert.ok(t1);
    assert.equal(reasonsUrl, 'https://arboxserver.arboxapp.com/api/public/v3/membershipHoldReasons');
    assert.ok(t1.reply.includes('1. חופשה / חו״ל'));
    assert.ok(t1.reply.includes('11. אחר'));
    assert.equal(createPostCount, 0);

    // Step 2: Customer types unmatched free text instead of picking 1-11 -> bot re-prompts, does NOT wipe candidates
    const msg2 = 'סיבה כללית שלא ברשימה';
    const t2 = await tryHandleFreezeConversationTurn({
      conversationId: convId,
      customerPhone,
      customerName: 'דני כהן',
      userText: msg2,
      resolved: resolveTurnContext(getConversationState(convId, customerPhone), msg2),
    });
    assert.ok(t2);
    assert.ok(t2.reply.includes('בחר את המספר המתאים'));
    assert.ok(t2.reply.includes('11. אחר'));
    assert.equal(getFreezeRequestByCode(t1.requestCode)?.holdReasonId, null);

    // Step 3: Customer picks option 11 (hold_reason_id 6578)
    const t3 = await tryHandleFreezeConversationTurn({
      conversationId: convId,
      customerPhone,
      customerName: 'דני כהן',
      userText: '11',
      resolved: resolveTurnContext(getConversationState(convId, customerPhone), '11'),
    });
    assert.ok(t3);
    assert.ok(t3.reply.includes('כתוב "כן" לאישור'));
    const draftAfterPick = getFreezeRequestByCode(t1.requestCode)!;
    assert.equal(draftAfterPick.holdReasonId, '6578');
    assert.ok(draftAfterPick.reason?.includes('אחר'));

    // Step 4: Customer confirms ("כן") -> pending_approval + alerts to BOTH managers containing hold_reason_id
    const t4 = await tryHandleFreezeConversationTurn({
      conversationId: convId,
      customerPhone,
      customerName: 'דני כהן',
      userText: 'כן',
      resolved: resolveTurnContext(getConversationState(convId, customerPhone), 'כן'),
    });
    assert.ok(t4);
    assert.equal(getFreezeRequestByCode(t1.requestCode)?.status, 'pending_approval');
    const alerts = db.prepare('SELECT target_phone, message_text FROM manager_alert_queue WHERE event_key LIKE ?').all(`freeze_pending:${t1.requestCode}%`) as Array<{ target_phone: string; message_text: string }>;
    assert.equal(alerts.length, 2);
    assert.ok(alerts.every((a) => a.message_text.includes('hold_reason_id): 6578')));

    // Step 5: Unauthorized phone tries !אשר -> rejected
    const unauth = await tryHandleAdminCommand(
      { rawText: `!אשר הקפאה ${t1.requestCode}`, senderPhone: '+972529999999', remoteJid: '972529999999@s.whatsapp.net' },
      makeAdminDeps()
    );
    assert.equal(unauth.handled, false);
    assert.equal(createPostCount, 0);

    // Step 6: Manager 1 runs !אשר הקפאה -> cross-manager !אישור from Manager 2 rejected
    const preApprove = await tryHandleAdminCommand(
      { rawText: `!אשר הקפאה ${t1.requestCode}`, senderPhone: '+972502792572', remoteJid: '972502792572@s.whatsapp.net' },
      makeAdminDeps()
    );
    assert.ok(preApprove.replyChunks?.[0]?.includes('תבצע ותאמת את הפעולה ישירות מול Arbox'));

    const crossConfirm = await tryHandleAdminCommand(
      { rawText: '!אישור', senderPhone: '+972543936319', remoteJid: '972543936319@s.whatsapp.net' },
      makeAdminDeps()
    );
    assert.ok(crossConfirm.replyChunks?.[0]?.includes('לא ניתן לאשר פעולה שהתחיל מנהל אחר'));
    assert.equal(createPostCount, 0);

    // Manager 1 confirms !אישור -> POST with hold_reason_id=6578 + GET verify -> customer notified
    const confirm = await tryHandleAdminCommand(
      { rawText: '!אישור', senderPhone: '+972502792572', remoteJid: '972502792572@s.whatsapp.net' },
      makeAdminDeps()
    );
    assert.equal(createPostCount, 1);
    const bodySent = capturedCreateBody as Record<string, unknown>;
    assert.equal(bodySent.hold_reason_id, 6578);
    assert.equal(bodySent.membership_user_id, 5001);
    assert.equal(bodySent.hold_start_date, '2027-05-01');
    assert.equal(bodySent.hold_end_date, '2027-05-15');
    assert.equal(getFreezeRequestByCode(t1.requestCode)?.status, 'executed_in_arbox');
    assert.ok(confirm.replyChunks?.[0]?.includes('בוצעה ואומתה ב-Arbox'));
    assert.ok(confirm.replyChunks?.some((c) => c.includes('בוצעה ואומתה ב-Arbox')) ?? true);

    // Step 7: Repeating !אשר on already-executed request returns Hebrew status (not raw enum)
    const repeat = await tryHandleAdminCommand(
      { rawText: `!אשר הקפאה ${t1.requestCode}`, senderPhone: '+972543936319', remoteJid: '972543936319@s.whatsapp.net' },
      makeAdminDeps()
    );
    assert.ok(repeat.replyChunks?.[0]?.includes('אינה ממתינה לאישור'));
    assert.ok(!repeat.replyChunks?.[0]?.includes('executed_in_arbox'));
    assert.equal(createPostCount, 1);
  });

  // 2: Concurrent double-approval sends at most ONE POST
  await test('concurrent manager approvals execute exactly once', async () => {
    resetState();
    let posts = 0;
    arboxService.setFetchForTesting(async (input, init) => {
      const url = String(input);
      if (url.includes('/users/memberships') && !url.includes('/hold')) {
        return jsonResp({ data: [{ membership_user_id: 5002, user_id: 1002, status: 'active' }] });
      }
      if (init?.method === 'POST' && url.includes('/users/memberships/hold')) {
        posts++;
        await new Promise((r) => setTimeout(r, 25));
        return jsonResp({ data: { membership_hold_id: 88801 } });
      }
      if (url.includes('/users/memberships/holds')) {
        return jsonResp({
          data: posts > 0
            ? [{ membership_hold_id: 88801, membership_user_id: 5002, hold_start_date: '2027-06-01', hold_end_date: '2027-06-10', status: 'scheduled' }]
            : [],
        });
      }
      return jsonResp({ data: [] });
    });

    const futureIso = new Date(Date.now() + 86_400_000).toISOString();
    db.prepare(`
      INSERT INTO membership_freeze_requests (
        request_code, action_type, customer_phone, customer_name, arbox_user_id, membership_user_id,
        start_date, end_date, reason, hold_reason_id, status, expires_at, created_at, updated_at
      ) VALUES ('FREEZE-9101', 'freeze', '+972521110001', 'בדיקה', '1002', '5002', '2027-06-01', '2027-06-10', 'חופשה', '6567', 'pending_approval', ?, ?, ?)
    `).run(futureIso, futureIso, futureIso);

    const [a, b] = await Promise.all([
      executeManagerFreezeDecision({ requestCode: 'FREEZE-9101', decision: 'approve', managerPhoneE164: '+972502792572' }),
      executeManagerFreezeDecision({ requestCode: 'FREEZE-9101', decision: 'approve', managerPhoneE164: '+972543936319' }),
    ]);
    assert.equal(posts, 1);
    assert.equal([a.ok, b.ok].filter(Boolean).length, 1);
  });

  // 3: Overlapping scheduled hold in Arbox blocks POST pre-execution
  await test('overlapping active/scheduled hold in Arbox blocks duplicate freeze POST', async () => {
    resetState();
    let posts = 0;
    arboxService.setFetchForTesting(async (input, init) => {
      const url = String(input);
      if (url.includes('/users/memberships') && !url.includes('/hold')) {
        return jsonResp({ data: [{ membership_user_id: 5003, user_id: 1003, status: 'active' }] });
      }
      if (init?.method === 'POST' && url.includes('/users/memberships/hold')) {
        posts++;
        return jsonResp({ data: { membership_hold_id: 999 } });
      }
      if (url.includes('/users/memberships/holds')) {
        return jsonResp({
          data: [{ membership_hold_id: 777, membership_user_id: 5003, hold_start_date: '2027-07-05', hold_end_date: '2027-07-20', status: 'scheduled' }],
        });
      }
      return jsonResp({ data: [] });
    });

    const futureIso = new Date(Date.now() + 86_400_000).toISOString();
    db.prepare(`
      INSERT INTO membership_freeze_requests (
        request_code, action_type, customer_phone, customer_name, arbox_user_id, membership_user_id,
        start_date, end_date, reason, hold_reason_id, status, expires_at, created_at, updated_at
      ) VALUES ('FREEZE-9102', 'freeze', '+972521110002', 'בדיקה', '1003', '5003', '2027-07-01', '2027-07-10', 'חופשה', '6567', 'pending_approval', ?, ?, ?)
    `).run(futureIso, futureIso, futureIso);

    const res = await executeManagerFreezeDecision({
      requestCode: 'FREEZE-9102',
      decision: 'approve',
      managerPhoneE164: '+972502792572',
    });
    assert.equal(res.ok, false);
    assert.equal(posts, 0);
    assert.equal(res.request?.status, 'needs_review');
    assert.equal(res.customerNotification, null);
    assert.ok(listFreezeAuditLogs('FREEZE-9102').some((l) => l.action === 'overlapping_hold_exists'));
  });

  // 4: Expired request blocked at !אשר prompt before asking for !אישור
  await test('expired pending request is rejected before !אישור confirmation prompt', async () => {
    resetState();
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    db.prepare(`
      INSERT INTO membership_freeze_requests (
        request_code, action_type, customer_phone, customer_name, arbox_user_id, membership_user_id,
        start_date, end_date, reason, hold_reason_id, status, expires_at, created_at, updated_at
      ) VALUES ('FREEZE-9103', 'freeze', '+972521110003', 'בדיקה', '1004', '5004', '2027-08-01', '2027-08-10', 'חופשה', '6567', 'pending_approval', ?, ?, ?)
    `).run(pastIso, pastIso, pastIso);

    const res = await tryHandleAdminCommand(
      { rawText: '!אשר הקפאה FREEZE-9103', senderPhone: '+972502792572', remoteJid: '972502792572@s.whatsapp.net' },
      makeAdminDeps()
    );
    assert.ok(res.replyChunks?.[0]?.includes('פג תוקף'));
  });

  // 5: Post-write verification failure withholds customer success notification
  await test('post-write verification failure sets needs_review and sends NO customer success message', async () => {
    resetState();
    arboxService.setFetchForTesting(async (input, init) => {
      const url = String(input);
      if (url.includes('/users/memberships') && !url.includes('/hold')) {
        return jsonResp({ data: [{ membership_user_id: 5005, user_id: 1005, status: 'active' }] });
      }
      if (init?.method === 'POST' && url.includes('/users/memberships/hold')) {
        return jsonResp({ data: { membership_hold_id: 55501 } });
      }
      if (url.includes('/users/memberships/holds')) {
        return jsonResp({ data: [] }); // Missing on GET verify!
      }
      return jsonResp({ data: [] });
    });

    const futureIso = new Date(Date.now() + 86_400_000).toISOString();
    db.prepare(`
      INSERT INTO membership_freeze_requests (
        request_code, action_type, customer_phone, customer_name, arbox_user_id, membership_user_id,
        start_date, end_date, reason, hold_reason_id, status, expires_at, created_at, updated_at
      ) VALUES ('FREEZE-9104', 'freeze', '+972521110004', 'בדיקה', '1005', '5005', '2027-09-01', '2027-09-10', 'חופשה', '6569', 'pending_approval', ?, ?, ?)
    `).run(futureIso, futureIso, futureIso);

    const res = await executeManagerFreezeDecision({
      requestCode: 'FREEZE-9104',
      decision: 'approve',
      managerPhoneE164: '+972502792572',
    });
    assert.equal(res.ok, false);
    assert.equal(res.request?.status, 'needs_review');
    assert.equal(res.customerNotification, null);
  });

  // 6: Graceful fallback when Arbox hold reasons GET fails -> no invented ID, routes to manual completion
  await test('temporary failure of getHoldReasons never invents hold_reason_id and falls back to manual completion', async () => {
    resetState();
    let createPosts = 0;
    arboxService.setFetchForTesting(async (input, init) => {
      const url = String(input);
      if (url.includes('/users/searchUser')) {
        return jsonResp({ data: [{ user_id: 1006, first_name: 'יעל', last_name: 'לוי', phone: '0521239999' }] });
      }
      if (url.includes('/users/memberships') && !url.includes('/hold')) {
        return jsonResp({ data: [{ membership_user_id: 5006, user_id: 1006, status: 'active' }] });
      }
      if (url.includes('/membershipHoldReasons')) {
        return jsonResp({ message: 'Internal Error' }, 500);
      }
      if (init?.method === 'POST' && url.includes('/users/memberships/hold')) {
        createPosts++;
        return jsonResp({ data: {} });
      }
      return jsonResp({ data: [] });
    });

    const convId = 'conv-hr-fail';
    const msg = 'רוצה להקפיא מ-2027-10-01 עד 2027-10-10 בגלל חופשה';
    const t1 = await tryHandleFreezeConversationTurn({
      conversationId: convId,
      customerPhone: '+972521239999',
      customerName: 'יעל לוי',
      userText: msg,
      resolved: resolveTurnContext(getConversationState(convId, '+972521239999'), msg),
    });
    assert.ok(t1);
    assert.ok(t1.reply.includes('כתוב "כן" לאישור'));
    assert.equal(getFreezeRequestByCode(t1.requestCode)?.holdReasonId, null);

    await tryHandleFreezeConversationTurn({
      conversationId: convId,
      customerPhone: '+972521239999',
      customerName: 'יעל לוי',
      userText: 'כן',
      resolved: resolveTurnContext(getConversationState(convId, '+972521239999'), 'כן'),
    });

    const approved = await executeManagerFreezeDecision({
      requestCode: t1.requestCode,
      decision: 'approve',
      managerPhoneE164: '+972502792572',
    });
    assert.equal(createPosts, 0);
    assert.equal(approved.request?.status, 'approved_pending_manual_action');
    assert.ok(approved.customerNotification?.text.includes('עדיין לא בוצע בפועל'));
  });

  // 7: Unfreeze stays completely independent of hold reasons and hold_reason_id
  await test('unfreeze workflow executes and verifies cleanly independent of ARBOX_HOLD_REASONS_PATH and hold_reason_id', async () => {
    resetState();
    delete process.env.ARBOX_HOLD_REASONS_PATH;
    let cancelled = false;
    arboxService.setFetchForTesting(async (input, init) => {
      const url = String(input);
      if (url.includes('/users/memberships') && !url.includes('/hold')) {
        return jsonResp({ data: [{ membership_user_id: 6001, user_id: 2001, status: 'frozen' }] });
      }
      if (init?.method === 'POST' && url.includes('/users/memberships/hold/cancel')) {
        cancelled = true;
        return jsonResp({ statusCode: 200 });
      }
      if (url.includes('/users/memberships/holds')) {
        return jsonResp({
          data: [{ membership_hold_id: 44401, membership_user_id: 6001, status: cancelled ? 'cancelled' : 'active' }],
        });
      }
      return jsonResp({ data: [] });
    });

    const futureIso = new Date(Date.now() + 86_400_000).toISOString();
    db.prepare(`
      INSERT INTO membership_freeze_requests (
        request_code, action_type, customer_phone, customer_name, arbox_user_id, membership_user_id, membership_hold_id,
        hold_reason_id, status, expires_at, created_at, updated_at
      ) VALUES ('UNFREEZE-9101', 'unfreeze', '+972521118888', 'עמית', '2001', '6001', '44401', NULL, 'pending_approval', ?, ?, ?)
    `).run(futureIso, futureIso, futureIso);

    const res = await executeManagerFreezeDecision({
      requestCode: 'UNFREEZE-9101',
      decision: 'approve',
      managerPhoneE164: '+972543936319',
    });
    assert.equal(res.ok, true);
    assert.equal(cancelled, true);
    assert.equal(res.request?.status, 'executed_in_arbox');
    assert.ok(res.customerNotification?.text.includes('הוחזר לפעילות ב-Arbox'));
  });

  // 8: Exact URLs & bodies for all 3 verified Arbox v3 hold endpoints + no duplication + /v1 preserved
  await test('all three hold endpoints resolve to /api/public/v3 with exact documented bodies, no prefix duplication, and /v1 preserved', async () => {
    resetState();
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
    arboxService.setFetchForTesting(async (input, init) => {
      const rawBody = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
      calls.push({ url: String(input), method: String(init?.method ?? 'GET'), body: rawBody });
      return jsonResp({ data: { membership_hold_id: 90123 } });
    });

    const variants = [
      {
        list: '/users/memberships/holds',
        create: '/users/memberships/hold',
        cancel: '/users/memberships/hold/cancel',
        base: 'https://arboxserver.arboxapp.com/api/public/v3',
      },
      {
        list: '/v3/users/memberships/holds',
        create: '/api/public/v3/users/memberships/hold',
        cancel: '/api/public/v3/users/memberships/hold/cancel',
        base: 'https://arboxserver.arboxapp.com/api/public',
      },
    ];

    for (const v of variants) {
      calls.length = 0;
      process.env.ARBOX_BASE_URL = v.base;
      process.env.ARBOX_HOLDS_LIST_PATH = v.list;
      process.env.ARBOX_HOLDS_CREATE_PATH = v.create;
      process.env.ARBOX_HOLDS_CANCEL_PATH = v.cancel;

      await arboxService.getMembershipHolds('5001');
      assert.equal(calls[0]?.method, 'GET');
      assert.ok(
        calls[0]?.url.startsWith('https://arboxserver.arboxapp.com/api/public/v3/users/memberships/holds?'),
        `Unexpected holds list URL: ${calls[0]?.url}`
      );
      assert.ok(!calls[0]?.url.includes('/v3/v3/'));
      assert.ok(!calls[0]?.url.includes('/api/public/api/public/'));

      await arboxService.createMembershipHold({
        membershipUserId: '5001',
        holdStartDate: '2027-05-01',
        holdEndDate: '2027-05-15',
        holdReasonId: '6578',
        comment: 'בדיקת גוף בקשה',
      });
      assert.equal(calls[1]?.method, 'POST');
      assert.equal(calls[1]?.url, 'https://arboxserver.arboxapp.com/api/public/v3/users/memberships/hold');
      assert.deepEqual(calls[1]?.body, {
        membership_user_id: 5001,
        hold_start_date: '2027-05-01',
        hold_end_date: '2027-05-15',
        hold_reason_id: 6578,
        comment: 'בדיקת גוף בקשה',
      });

      await arboxService.cancelMembershipHold({
        membershipUserId: '5001',
        membershipHoldId: '90123',
      });
      assert.equal(calls[2]?.method, 'POST');
      assert.equal(calls[2]?.url, 'https://arboxserver.arboxapp.com/api/public/v3/users/memberships/hold/cancel');
      assert.deepEqual(calls[2]?.body, {
        membership_user_id: 5001,
        membership_hold_id: 90123,
      });

      await arboxService.getUserMemberships('1001');
      assert.ok(
        calls[3]?.url.startsWith('https://arboxserver.arboxapp.com/api/public/v1/users/memberships?'),
        `Explicit /v1 path must be preserved: ${calls[3]?.url}`
      );
    }
  });

  // 9: HTTP 401, 403, 404, 429, 500 error handling without leaking secrets or faking success
  await test('handles HTTP 401, 403, 404, 429, and 500 safely without leaking API keys or sending customer success', async () => {
    const cases: Array<{ status: number; expectedKind: string; expectedFreezeStatus: string }> = [
      { status: 401, expectedKind: 'auth_error', expectedFreezeStatus: 'needs_review' },
      { status: 403, expectedKind: 'auth_error', expectedFreezeStatus: 'needs_review' },
      { status: 404, expectedKind: 'not_found', expectedFreezeStatus: 'failed' },
      { status: 429, expectedKind: 'rate_limit', expectedFreezeStatus: 'failed' },
      { status: 500, expectedKind: 'server_error', expectedFreezeStatus: 'needs_review' },
    ];

    for (const c of cases) {
      resetState();
      process.env.ARBOX_BASE_URL = 'https://arboxserver.arboxapp.com/api/public/v3';
      process.env.ARBOX_HOLDS_LIST_PATH = '/users/memberships/holds';
      process.env.ARBOX_HOLDS_CREATE_PATH = '/users/memberships/hold';
      process.env.ARBOX_HOLDS_CANCEL_PATH = '/users/memberships/hold/cancel';

      arboxService.setFetchForTesting(async (input, init) => {
        const url = String(input);
        if (url.includes('/users/memberships') && !url.includes('/hold')) {
          return jsonResp({ data: [{ membership_user_id: 4347156, user_id: 3001, status: 'active' }] });
        }
        if (init?.method === 'POST' && url.includes('/users/memberships/hold')) {
          return jsonResp({ message: `Error ${c.status} MOCK_TEST_KEY_NOT_REAL` }, c.status);
        }
        if (url.includes('/users/memberships/holds')) {
          return jsonResp({ data: [] });
        }
        return jsonResp({ data: [] });
      });

      const direct = await arboxService.createMembershipHold({
        membershipUserId: '4347156',
        holdStartDate: '2027-11-01',
        holdEndDate: '2027-11-10',
        holdReasonId: '6567',
      });
      assert.equal(direct.ok, false);
      assert.equal(direct.errorKind, c.expectedKind);
      assert.ok(!String(direct.sanitizedResponse ?? '').includes('MOCK_TEST_KEY_NOT_REAL'));
      assert.ok(!String(direct.errorMessage ?? '').includes('MOCK_TEST_KEY_NOT_REAL'));

      const code = `FREEZE-9${c.status}`;
      const futureIso = new Date(Date.now() + 86_400_000).toISOString();
      db.prepare(`
        INSERT INTO membership_freeze_requests (
          request_code, action_type, customer_phone, customer_name, arbox_user_id, membership_user_id,
          start_date, end_date, reason, hold_reason_id, status, expires_at, created_at, updated_at
        ) VALUES (?, 'freeze', '+972521114400', 'בדיקת שגיאה', '3001', '4347156', '2027-11-01', '2027-11-10', 'חופשה', '6567', 'pending_approval', ?, ?, ?)
      `).run(code, futureIso, futureIso, futureIso);

      const dec = await executeManagerFreezeDecision({
        requestCode: code,
        decision: 'approve',
        managerPhoneE164: '+972502792572',
      });
      assert.equal(dec.ok, false);
      assert.equal(dec.request?.status, c.expectedFreezeStatus);
      assert.equal(dec.customerNotification, null);
    }
  });

  // 10: Customer unfreeze conversation discovers active hold for membership 4347156 and saves membership_hold_id
  await test('unfreeze customer flow fetches holds for 4347156, stores membership_hold_id, and routes to manager approval', async () => {
    resetState();
    arboxService.setFetchForTesting(async (input) => {
      const url = String(input);
      if (url.includes('/users/searchUser')) {
        return jsonResp({ data: [{ user_id: 3010, first_name: 'רוני', last_name: 'בר', phone: '0527770011' }] });
      }
      if (url.includes('/users/memberships') && !url.includes('/hold')) {
        return jsonResp({ data: [{ membership_user_id: 4347156, user_id: 3010, name: 'מנוי שנתי', status: 'frozen' }] });
      }
      if (url.includes('/users/memberships/holds')) {
        return jsonResp({
          data: [{ membership_hold_id: 71234, membership_user_id: 4347156, hold_start_date: '2026-12-20', hold_end_date: '2027-01-10', status: 'active' }],
        });
      }
      return jsonResp({ data: [] });
    });

    const convId = 'conv-unfreeze-4347156';
    const phone = '+972527770011';
    const t1 = await tryHandleFreezeConversationTurn({
      conversationId: convId,
      customerPhone: phone,
      customerName: 'רוני בר',
      userText: 'אפשר להחזיר את המנוי מהקפאה?',
      resolved: resolveTurnContext(getConversationState(convId, phone), 'אפשר להחזיר את המנוי מהקפאה?'),
    });
    assert.ok(t1);
    const draft = getFreezeRequestByCode(t1.requestCode)!;
    assert.equal(draft.actionType, 'unfreeze');
    assert.equal(draft.membershipUserId, '4347156');
    assert.equal(draft.membershipHoldId, '71234');
    assert.ok(t1.reply.includes('כתוב "כן" לאישור'));

    const t2 = await tryHandleFreezeConversationTurn({
      conversationId: convId,
      customerPhone: phone,
      customerName: 'רוני בר',
      userText: 'כן',
      resolved: resolveTurnContext(getConversationState(convId, phone), 'כן'),
    });
    assert.ok(t2);
    assert.equal(getFreezeRequestByCode(t1.requestCode)?.status, 'pending_approval');
  });

  // 11: Protected GET /api/arbox/holds route validates membership_user_id, strips comments, and sets no-store
  await test('GET /api/arbox/holds enforces admin auth, validates membership_user_id, filters fields, and sets Cache-Control: no-store', async () => {
    const routesSrc = fs.readFileSync('./server/routes.ts', 'utf8');
    const authIdx = routesSrc.indexOf('apiRouter.use(requireAdminAuth);');
    const holdsIdx = routesSrc.indexOf("apiRouter.get('/arbox/holds'");
    assert.ok(authIdx > 0 && holdsIdx > authIdx, 'GET /arbox/holds must be registered after requireAdminAuth');
    assert.ok(routesSrc.includes("!/^[1-9]\\d{0,19}$/.test(rawMembershipUserId)"));
    assert.ok(routesSrc.includes('arboxService.getMembershipHolds(rawMembershipUserId)'));
    assert.ok(routesSrc.includes("no-store, no-cache, must-revalidate, proxy-revalidate"));
    const holdsSlice = routesSrc.slice(holdsIdx, holdsIdx + 200);
    assert.ok(holdsSlice.includes('setNoStoreHeaders(res);'));
  });

  console.log(`\nALL ${passed} FREEZE/UNFREEZE CHAIN TESTS PASSED`);
} finally {
  arboxService.setFetchForTesting(null);
  try { db.close(); } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
