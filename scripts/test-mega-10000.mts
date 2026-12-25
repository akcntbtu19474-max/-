import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-mega-10000-test-'));
process.env.DATA_DIR = tmpDir;
process.env.ARBOX_API_KEY = '';
process.env.MANAGER_ALERT_PHONES = '+972502792572,+972543936319';

const { db, upsertConversation, insertMessage, logActivity } = await import('../server/db.ts');
const { createCustomer, createTask, createTrialSession } = await import('../server/studioDb.ts');
const { apiRouter } = await import('../server/routes.ts');
const {
  TypingPresenceController,
  computeTypingDelayMs,
  isPrivateCustomerJid,
} = await import('../server/typingPresence.ts');
const { tryHandleAdminCommand, resolveAdminCommandAlias } = await import(
  '../server/adminCommands.ts'
);

const app = express();
app.use(express.json());
app.use('/api', apiRouter);

const server = await new Promise<import('node:http').Server>((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const addr = server.address();
assert(addr && typeof addr === 'object');
const baseUrl = `http://127.0.0.1:${addr.port}/api`;

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

try {
  // 1. Typing presence JID guard + delay math
  await test('isPrivateCustomerJid and computeTypingDelayMs behave safely', () => {
    assert.equal(isPrivateCustomerJid('972501112233@s.whatsapp.net'), true);
    assert.equal(isPrivateCustomerJid('1234567890@lid'), true);
    assert.equal(isPrivateCustomerJid('1203630000@g.us'), false);
    assert.equal(isPrivateCustomerJid('status@broadcast'), false);
    assert.equal(isPrivateCustomerJid('972501112233@broadcast'), false);
    assert.equal(isPrivateCustomerJid('123@newsletter'), false);
    assert.equal(isPrivateCustomerJid(''), false);
    assert.equal(isPrivateCustomerJid(null), false);

    assert.equal(computeTypingDelayMs({ replyLength: 50, elapsedMs: 0 }), 3000);
    assert.equal(computeTypingDelayMs({ replyLength: 200, elapsedMs: 500 }), 3220);
    assert.equal(computeTypingDelayMs({ replyLength: 2000, elapsedMs: 0 }), 5000);
    assert.equal(computeTypingDelayMs({ replyLength: 100, elapsedMs: 4500 }), 0);
    assert.equal(computeTypingDelayMs({ replyLength: 500, elapsedMs: 0, urgent: true }), 0);
  });

  // 2. TypingPresenceController ref-counting, dedupe, abort, clearAll cleanup
  await test('TypingPresenceController prevents duplicate composing and guarantees paused cleanup', async () => {
    const events: Array<{ jid: string; presence: 'composing' | 'paused' }> = [];
    const mockSend = async (jid: string, presence: 'composing' | 'paused') => {
      events.push({ jid, presence });
    };
    const ctrl = new TypingPresenceController();
    const jidA = '972501234567@s.whatsapp.net';
    const jidB = '972509876543@s.whatsapp.net';

    // Reject groups
    const groupStarted = await ctrl.start('999@g.us', mockSend);
    assert.equal(groupStarted, false);
    assert.equal(events.length, 0);

    // Concurrent start calls produce a single composing event
    assert.equal(await ctrl.start(jidA, mockSend), true);
    assert.equal(await ctrl.start(jidA, mockSend), true);
    assert.equal(ctrl.isActive(jidA), true);
    assert.equal(events.filter((e) => e.jid === jidA && e.presence === 'composing').length, 1);

    // First stop decrements refcount without sending paused
    await ctrl.stop(jidA, mockSend);
    assert.equal(ctrl.isActive(jidA), true);
    assert.equal(events.filter((e) => e.jid === jidA && e.presence === 'paused').length, 0);

    // Second stop sends paused
    await ctrl.stop(jidA, mockSend);
    assert.equal(ctrl.isActive(jidA), false);
    assert.equal(events.filter((e) => e.jid === jidA && e.presence === 'paused').length, 1);

    // Abort exits waitRemainingTypingTime immediately
    await ctrl.start(jidB, mockSend);
    const ac = new AbortController();
    const t0 = Date.now();
    setTimeout(() => ac.abort(), 30);
    await ctrl.waitRemainingTypingTime({
      jid: jidB,
      replyLength: 500,
      signal: ac.signal,
      minNormalMs: 3000,
    });
    assert(Date.now() - t0 < 500, 'Expected aborted wait to exit quickly');

    // clearAll sends paused for remaining active chats
    await ctrl.clearAll();
    assert.equal(ctrl.getActiveCount(), 0);
    assert.equal(events.filter((e) => e.jid === jidB && e.presence === 'paused').length, 1);
  });

  // 3. Auth enforcement on new endpoints
  await test('New endpoints enforce requireAdminAuth (401)', async () => {
    for (const p of ['/customers/1/timeline', '/search?q=test', '/monitoring/db-health']) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 401, `Expected 401 for ${p}, got ${res.status}`);
    }
  });

  // Setup admin auth token in isolated temp DB
  const setupRes = await fetch(`${baseUrl}/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: '24681357' }),
  });
  assert.equal(setupRes.status, 201);
  const { token } = (await setupRes.json()) as { token: string };
  const authHeaders = { Authorization: `Bearer ${token}` };

  // Seed two distinct customers to verify strict Customer 360 isolation
  const convA = '972521111111@s.whatsapp.net';
  const convB = '972522222222@s.whatsapp.net';
  upsertConversation({ id: convA, phone: '972521111111', contactName: 'לקוחה א׳' });
  upsertConversation({ id: convB, phone: '972522222222', contactName: 'לקוח ב׳' });

  const custA = createCustomer({
    fullName: 'לקוחה א׳',
    phone: '052-1111111',
    status: 'active',
    conversationId: convA,
  });
  const custB = createCustomer({
    fullName: 'לקוח ב׳',
    phone: '052-2222222',
    status: 'trial',
    conversationId: convB,
  });

  insertMessage({
    conversationId: convA,
    direction: 'inbound',
    senderType: 'trainee',
    content: 'שלום, רוצה לבדוק מחירים',
    processingStatus: 'processed',
  });
  insertMessage({
    conversationId: convB,
    direction: 'inbound',
    senderType: 'trainee',
    content: 'הודעה פרטית של לקוח ב׳ בלבד',
    processingStatus: 'processed',
  });

  createTrialSession({
    customerId: custA.id,
    fullName: 'לקוחה א׳',
    phone: '052-1111111',
    className: 'פונקציונלי',
    sessionDate: '2026-12-28',
    sessionTime: '18:00',
    status: 'scheduled',
  });

  createTask({
    title: 'לחזור ללקוחה א׳ לגבי מנוי שנתי',
    description: 'שיחת מעקב אחרי אימון ניסיון',
    assignee: 'מאמן ראשי',
    dueDate: '2020-01-15',
    priority: 'high',
    status: 'open',
    relatedConversationId: convA,
  });
  createTask({
    title: 'בדיקת ציוד בסטודיו',
    assignee: 'צוות',
    dueDate: '2030-06-01',
    priority: 'low',
    status: 'in_progress',
  });

  // Insert mock freeze request & summary & admin log if tables exist
  const hasFreeze = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'membership_freeze_requests'").get()
  );
  if (hasFreeze) {
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO membership_freeze_requests (
        request_code, conversation_id, customer_phone, customer_name,
        start_date, end_date, duration_days, reason, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'FREEZE-TEST1',
      convA,
      '+972521111111',
      'לקוחה א׳',
      '2027-01-01',
      '2027-01-14',
      14,
      'נסיעה לחו״ל',
      'pending_approval',
      nowIso,
      nowIso
    );
  }

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: 'אירוע אוטומציה ייחודי XYZ99',
    details: 'פירוט עבור חיפוש גלובלי',
    conversationId: convA,
  });

  // 4. Customer 360 timeline validation, aggregation, and strict isolation
  await test('GET /api/customers/:id/timeline validates IDs and isolates customers', async () => {
    const badRes = await fetch(`${baseUrl}/customers/abc/timeline`, { headers: authHeaders });
    assert.equal(badRes.status, 400);

    const missRes = await fetch(`${baseUrl}/customers/999999/timeline`, { headers: authHeaders });
    assert.equal(missRes.status, 404);

    const resA = await fetch(`${baseUrl}/customers/${custA.id}/timeline`, { headers: authHeaders });
    assert.equal(resA.status, 200);
    assert(resA.headers.get('cache-control')?.includes('no-store'));
    const dataA = await resA.json();
    assert.equal(dataA.customer.id, custA.id);
    assert.equal(dataA.lifecycleStage, 'existing_customer');
    assert.equal(dataA.counts.messages, 1);
    assert.equal(dataA.counts.trials, 1);
    assert.equal(dataA.counts.tasks, 1);
    assert.equal(dataA.counts.openTasks, 1);
    if (hasFreeze) assert.equal(dataA.counts.freezeRequests, 1);

    // Ensure timeline is descending chronologically
    for (let i = 1; i < dataA.timeline.length; i += 1) {
      assert(
        dataA.timeline[i - 1].occurredAt >= dataA.timeline[i].occurredAt,
        'Expected timeline events sorted descending'
      );
    }
    // Zero cross-customer leakage
    assert(!JSON.stringify(dataA.timeline).includes('הודעה פרטית של לקוח ב׳ בלבד'));

    const resB = await fetch(`${baseUrl}/customers/${custB.id}/timeline`, { headers: authHeaders });
    assert.equal(resB.status, 200);
    const dataB = await resB.json();
    assert.equal(dataB.counts.trials, 0);
    assert.equal(dataB.counts.tasks, 0);
    assert.equal(dataB.counts.freezeRequests, 0);
    assert(!JSON.stringify(dataB.timeline).includes('שלום, רוצה לבדוק מחירים'));
  });

  // 5. Global Search expanded to tasks & activityLogs + SQLi resistance
  await test('GET /api/search returns tasks and activityLogs and resists SQL injection', async () => {
    const taskRes = await fetch(`${baseUrl}/search?q=${encodeURIComponent('מנוי שנתי')}`, {
      headers: authHeaders,
    });
    assert.equal(taskRes.status, 200);
    const taskData = await taskRes.json();
    assert.equal(taskData.tasks.length, 1);
    assert.equal(taskData.tasks[0].title, 'לחזור ללקוחה א׳ לגבי מנוי שנתי');

    const logRes = await fetch(`${baseUrl}/search?q=${encodeURIComponent('XYZ99')}`, {
      headers: authHeaders,
    });
    assert.equal(logRes.status, 200);
    const logData = await logRes.json();
    assert(logData.activityLogs.length >= 1);
    assert(logData.activityLogs[0].title.includes('XYZ99'));

    const sqliRes = await fetch(
      `${baseUrl}/search?q=${encodeURIComponent("' OR 1=1 --")}`,
      { headers: authHeaders }
    );
    assert.equal(sqliRes.status, 200);
    const sqliData = await sqliRes.json();
    assert.equal(sqliData.tasks.length, 0);
    assert.equal(sqliData.customers.length, 0);
  });

  // 6. Manager WhatsApp command !משימות & typo alias !משימה
  await test('Admin command !משימות and alias !משימה enforce auth and summarize open/overdue tasks', async () => {
    assert.equal(resolveAdminCommandAlias('!משימה'), '!משימות');

    const sentMessages: string[] = [];
    const deps = {
      getWaState: () =>
        ({
          status: 'connected',
          qrCodeDataUrl: null,
          connectedPhone: '+972500000000',
          connectedName: 'No Limits',
          lastError: null,
          updatedAt: new Date().toISOString(),
          isSocketOpen: true,
          isReconnectScheduled: false,
          manualDisconnect: false,
          hasSavedSession: true,
          reconnectAttempts: 0,
          disconnectsLast24h: 0,
          lastConnectedAt: null,
          lastDisconnectedAt: null,
          lastReconnectedAt: null,
          lastDisconnectReason: null,
          lastDisconnectCode: null,
          lastEventAt: null,
          lastInboundMessageAt: null,
          pendingQueueCount: 0,
          uptimeSeconds: 100,
        }) as import('../shared/types.ts').WhatsAppState,
      getStartedAtMs: () => Date.now() - 10_000,
      sendReply: async (_to: string, text: string) => {
        sentMessages.push(text);
        return { ok: true };
      },
    };

    // Unauthorized sender rejected
    const unauth = await tryHandleAdminCommand(
      {
        senderPhone: '+972509999999',
        remoteJid: '972509999999@s.whatsapp.net',
        rawText: '!משימות',
        fromMe: false,
      },
      deps
    );
    assert.equal(unauth.handled, false);
    assert.equal(sentMessages.length, 0);

    // Authorized manager sender with alias !משימה
    const okRes = await tryHandleAdminCommand(
      {
        senderPhone: '+972502792572',
        remoteJid: '972502792572@s.whatsapp.net',
        rawText: '!משימה',
        fromMe: false,
      },
      deps
    );
    assert.equal(okRes.handled, true);
    assert.equal(sentMessages.length, 1);
    assert(sentMessages[0].includes('פתוחות: 1'));
    assert(sentMessages[0].includes('בטיפול: 1'));
    assert(sentMessages[0].includes('באיחור: 1'));
    assert(sentMessages[0].includes('לחזור ללקוחה א׳ לגבי מנוי שנתי'));
  });

  // 7. DB Health Diagnostics endpoint
  await test('GET /api/monitoring/db-health returns read-only SQLite diagnostics', async () => {
    const res = await fetch(`${baseUrl}/monitoring/db-health`, { headers: authHeaders });
    assert.equal(res.status, 200);
    assert(res.headers.get('cache-control')?.includes('no-store'));
    const data = await res.json();
    assert.equal(data.integrityCheck, 'ok');
    assert(typeof data.journalMode === 'string' && data.journalMode.length > 0);
    assert(data.fileSizeBytes > 0);
    assert(data.indexCount > 0);
    assert(typeof data.checkedAt === 'string');
    assert.equal(data.tableCounts.customers, 2);
    assert.equal(data.tableCounts.conversations, 2);
    assert.equal(data.tableCounts.messages, 2);
    assert.equal(data.tableCounts.tasks, 2);
    assert.equal(data.tableCounts.trial_sessions, 1);
  });

  console.log(`\nALL ${passed} MEGA 10,000 TESTS PASSED`);
} finally {
  server.close();
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
