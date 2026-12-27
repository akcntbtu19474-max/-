import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

// Isolate completely in a temporary DATA_DIR BEFORE importing server DB modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-mega-upgrade-test-'));
process.env.DATA_DIR = tempDir;

const {
  ADMIN_COMMAND_REGISTRY,
  clearPendingConfirmationsForTest,
  getAdminCommandCatalogData,
  parseAdminCommandText,
  tryHandleAdminCommand,
} = await import('../server/adminCommands.ts');
const {
  enqueueAlertForAllManagers,
  flushPendingManagerAlerts,
  formatComplaintAlertMessage,
  formatConversationSummaryMessage,
  formatNewCustomerAlertMessage,
  formatQualityIssueAlertMessage,
  formatRegistrationInterestAlertMessage,
  formatSystemFaultAlertMessage,
  formatUnansweredCustomerAlertMessage,
  getSystemAlertRecipients,
} = await import('../server/alertService.ts');
const {
  getManagerAlertById,
  resetManagerAlertForManualRetry,
} = await import('../server/alertsDb.ts');
const {
  db,
  getBotSettings,
  updateBotSettings,
  upsertConversation,
  insertMessage,
} = await import('../server/db.ts');
const { intelligenceLabRouter } = await import('../server/intelligenceLabRoutes.ts');
const {
  CAPABILITIES_CATALOG,
  getCapabilitiesSummary,
} = await import('../shared/capabilitiesCatalog.ts');

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

// Configure synthetic manager phones inside the isolated test DB only (never live DB)
const MGR_1 = '+972501112233';
const MGR_2 = '+972504445566';
const CUSTOMER = '+972509998877';
const currentSettings = getBotSettings();
updateBotSettings({
  ...currentSettings,
  isActive: true,
  handoffAlertPhone: `${MGR_1}, ${MGR_2}`,
  handoffAlertPhones: [MGR_1, MGR_2],
});

const sentReplies: Array<{ to: string; text: string }> = [];
const mockDeps = {
  getWaState: () => ({
    status: 'connected' as const,
    qrCodeDataUrl: null,
    connectedPhone: '+972500000001',
    connectedName: 'Test Studio',
    lastError: null,
    updatedAt: new Date().toISOString(),
    isSocketOpen: true,
    isReconnectScheduled: false,
    manualDisconnect: false,
    hasSavedSession: true,
    reconnectAttempts: 0,
    disconnectsLast24h: 0,
    lastConnectedAt: new Date().toISOString(),
    lastDisconnectedAt: null,
    lastReconnectedAt: null,
    lastDisconnectReason: null,
    lastDisconnectCode: null,
    lastEventAt: new Date().toISOString(),
    lastInboundMessageAt: null,
    pendingQueueCount: 0,
    uptimeSeconds: 120,
  }),
  getStartedAtMs: () => Date.now() - 120_000,
  sendReply: async (toE164: string, text: string) => {
    sentReplies.push({ to: toE164, text });
    return { ok: true };
  },
};

// Seed a synthetic conversation in temp DB
const testConv = upsertConversation({
  id: '972509998877@s.whatsapp.net',
  phone: CUSTOMER,
  contactName: 'דנה בדיקה',
});
insertMessage({
  conversationId: testConv.id,
  direction: 'inbound',
  senderType: 'trainee',
  content: 'היי, כמה עולה אימון ניסיון?',
  processingStatus: 'sent',
});

try {
  await test('Command registry integrity & uniqueness', () => {
    const ids = new Set<string>();
    assert.ok(ADMIN_COMMAND_REGISTRY.length >= 30, 'Expected at least 30 registered commands');
    for (const cmd of ADMIN_COMMAND_REGISTRY) {
      assert.ok(!ids.has(cmd.id), `Duplicate command id: ${cmd.id}`);
      ids.add(cmd.id);
      assert.ok(cmd.name.trim().length > 0);
      assert.ok(cmd.description.trim().length > 0);
      assert.ok(cmd.syntax.trim().length > 0);
      assert.ok(cmd.example.trim().length > 0);
    }
    const catalog = getAdminCommandCatalogData();
    assert.equal(catalog.total, ADMIN_COMMAND_REGISTRY.length);
    assert.ok(catalog.readOnlyCount > 0);
    assert.ok(catalog.requiresConfirmCount > 0);
    assert.ok(!JSON.stringify(catalog).includes(MGR_1), 'No manager phone in catalog');
    assert.ok(!JSON.stringify(catalog).includes(MGR_2), 'No manager phone in catalog');
  });

  await test('Reject non-manager, groups, newsletters, and fromMe messages', async () => {
    const rCustomer = await tryHandleAdminCommand(
      { rawText: 'פקודות', senderPhone: CUSTOMER, remoteJid: '972509998877@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(rCustomer.handled, false);

    const rCustomerStatus = await tryHandleAdminCommand(
      { rawText: 'סטטוס בוט', senderPhone: CUSTOMER, remoteJid: '972509998877@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(rCustomerStatus.handled, false);

    const rGroup = await tryHandleAdminCommand(
      { rawText: '!סטטוס', senderPhone: MGR_1, remoteJid: '12345@g.us' },
      mockDeps
    );
    assert.equal(rGroup.handled, false);

    const rNews = await tryHandleAdminCommand(
      { rawText: 'דוח יומי', senderPhone: MGR_1, remoteJid: '12345@newsletter' },
      mockDeps
    );
    assert.equal(rNews.handled, false);

    const rFromMe = await tryHandleAdminCommand(
      { rawText: '!סטטוס', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net', fromMe: true },
      mockDeps
    );
    assert.equal(rFromMe.handled, false);
  });

  await test('Bare Hebrew manager command guide, search, category & detail', async () => {
    clearPendingConfirmationsForTest();
    const rHelp = await tryHandleAdminCommand(
      { rawText: 'פקודות', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(rHelp.handled, true);
    assert.equal(rHelp.ok, true);
    assert.ok((rHelp.replyChunks ?? []).join('\n').includes('מרכז פקודות ניהול'));

    const rSearch = await tryHandleAdminCommand(
      { rawText: 'פקודות חיפוש התראות', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(rSearch.handled, true);
    assert.equal(rSearch.ok, true);
    assert.ok((rSearch.replyChunks ?? []).join('\n').includes('התראות שנכשלו'));

    const rCat = await tryHandleAdminCommand(
      { rawText: 'פקודות קטגוריה מערכת', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(rCat.handled, true);
    assert.equal(rCat.ok, true);

    const rDetail = await tryHandleAdminCommand(
      { rawText: 'פקודה !השהה', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(rDetail.handled, true);
    assert.equal(rDetail.ok, true);
    assert.ok((rDetail.replyChunks ?? []).join('\n').includes('דורש אישור'));
  });

  await test('Missing-parameter hints on command guide queries', async () => {
    clearPendingConfirmationsForTest();
    const r1 = await tryHandleAdminCommand(
      { rawText: 'פקודות חיפוש', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(r1.ok, false);
    assert.ok((r1.replyChunks ?? []).join('\n').includes('שימוש תקין'));

    const r2 = await tryHandleAdminCommand(
      { rawText: 'פקודות קטגוריה', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(r2.ok, false);
    assert.ok((r2.replyChunks ?? []).join('\n').includes('שימוש תקין'));

    const r3 = await tryHandleAdminCommand(
      { rawText: 'פקודה', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(r3.ok, false);
    assert.ok((r3.replyChunks ?? []).join('\n').includes('שימוש תקין'));
  });

  await test('Smart read-only Hebrew commands & duplicate debounce', async () => {
    clearPendingConfirmationsForTest();
    for (const phrase of [
      'סטטוס בוט',
      'סטטוס וואטסאפ',
      'בריאות מערכת',
      'ציון איכות',
      'פערי ידע',
      'שיחות ממתינות',
      'סיכום שיחות',
      'לידים חדשים',
      'התראות שנכשלו',
      'התראות ממתינות',
      'בדיקת שני מנהלים',
      'דוח יומי',
      'מה דורש טיפול',
      'מה קרה היום',
      'מה נכשל לאחרונה',
      'הצג חריגות',
    ]) {
      const parsed = parseAdminCommandText(phrase);
      assert.equal(parsed.isCommand, true, `Should parse bare command: ${phrase}`);
      const res = await tryHandleAdminCommand(
        { rawText: phrase, senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
        mockDeps
      );
      assert.equal(res.handled, true, `Should handle: ${phrase}`);
      assert.equal(res.ok, true, `Should succeed: ${phrase}`);
      // Ensure two-manager check does NOT leak raw manager phone numbers
      if (phrase === 'בדיקת שני מנהלים') {
        const text = (res.replyChunks ?? []).join('\n');
        assert.ok(text.includes('מנהל מורשה #1'));
        assert.ok(!text.includes(MGR_1));
        assert.ok(!text.includes(MGR_2));
      }
    }

    // Immediate duplicate command should be debounced
    const dup = await tryHandleAdminCommand(
      { rawText: 'סטטוס בוט', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(dup.reason, 'debounced_duplicate');
  });

  await test('Two-manager confirmation isolation preserved on !השהה', async () => {
    clearPendingConfirmationsForTest();
    const pause = await tryHandleAdminCommand(
      { rawText: '!השהה', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(pause.handled, true);
    assert.equal(getBotSettings().isActive, true);

    // Manager 2 cannot confirm Manager 1's action
    const cross = await tryHandleAdminCommand(
      { rawText: '!אישור', senderPhone: MGR_2, remoteJid: '972504445566@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(cross.ok, false);
    assert.equal(getBotSettings().isActive, true);

    // Manager 1 cancels safely
    const cancel = await tryHandleAdminCommand(
      { rawText: '!ביטול', senderPhone: MGR_1, remoteJid: '972501112233@s.whatsapp.net' },
      mockDeps
    );
    assert.equal(cancel.ok, true);
    assert.equal(getBotSettings().isActive, true);
  });

  await test('Structured alert formatters sanitize secrets & include required sections', () => {
    const nowIso = new Date().toISOString();
    const fakeSecret = 'AIzaSyFakeKey1234567890abcdef';

    const fNew = formatNewCustomerAlertMessage({
      displayName: 'דניאל',
      phone: CUSTOMER,
      firstMessage: `שלום ${fakeSecret}`,
      atIso: nowIso,
    });
    assert.ok(fNew.includes('מה הבוט כבר עשה'));
    assert.ok(fNew.includes('צעד מומלץ'));
    assert.ok(!fNew.includes(fakeSecret));
    assert.ok(fNew.includes('[REDACTED]'));

    const fReg = formatRegistrationInterestAlertMessage({
      displayName: 'יעל',
      phone: CUSTOMER,
      messageText: 'רוצה להירשם לאימון ניסיון',
      atIso: nowIso,
    });
    assert.ok(fReg.includes('סוג אירוע'));
    assert.ok(fReg.includes('מה עדיין דורש טיפול'));

    const fCmp = formatComplaintAlertMessage({
      displayName: 'עומר',
      phone: CUSTOMER,
      messageText: 'לא מרוצה מהשירות',
      atIso: nowIso,
    });
    assert.ok(fCmp.includes('קריטית'));
    assert.ok(fCmp.includes('צעד מומלץ'));

    const fWait = formatUnansweredCustomerAlertMessage({
      displayName: 'נועה',
      phone: CUSTOMER,
      waitingMinutes: 45,
      lastMessage: 'מישהו?',
      atIso: nowIso,
    });
    assert.ok(fWait.includes('45 דק׳'));

    const fQual = formatQualityIssueAlertMessage({
      title: 'עלייה ב-Fallbacks',
      summary: 'שלושה כשלי AI ברצף',
      reason: `GEMINI_API_KEY=${fakeSecret}`,
      recommendedStep: 'בדוק את מסך מעבדת AI',
      atIso: nowIso,
    });
    assert.ok(!fQual.includes(fakeSecret));
    assert.ok(fQual.includes('[REDACTED]'));

    const fFault = formatSystemFaultAlertMessage({
      alertKey: 'test_fault',
      title: 'בדיקה',
      detail: `token=${fakeSecret}`,
      severity: 'warning',
      occurrences: 2,
      atIso: nowIso,
    });
    assert.ok(!fFault.includes(fakeSecret));
    assert.ok(fFault.includes('מה הבוט כבר עשה'));

    const fSum = formatConversationSummaryMessage({
      displayName: 'דניאל',
      phone: CUSTOMER,
      inboundCount: 5,
      summary: {
        topic: 'מחירים',
        goal: 'תיאום ניסיון',
        interestLevel: 'גבוהה',
        summaryText: 'הלקוח התעניין במחירים.',
        nextStep: 'לחזור ללקוח.',
        usedGemini: false,
      },
      atIso: nowIso,
    });
    assert.ok(fSum.includes('צעד מומלץ'));
  });

  await test('Two-manager queue fan-out, dedup & bounded retry via mock transport', async () => {
    const recipients = getSystemAlertRecipients();
    assert.ok(recipients.length >= 2, 'Expected at least 2 recipients (configured + permanent)');

    const enq1 = enqueueAlertForAllManagers({
      eventKeyBase: 'mega_test_event_1',
      alertType: 'system_fault',
      severity: 'warning',
      title: 'בדיקת מניעת כפילויות',
      messageText: 'הודעת בדיקה מבודדת',
      maxAttempts: 2,
    });
    assert.equal(enq1.allRecipientsQueued, true);
    assert.equal(enq1.createdCount, recipients.length);

    // Dedup: enqueuing same eventKeyBase again creates 0 new rows
    const enq2 = enqueueAlertForAllManagers({
      eventKeyBase: 'mega_test_event_1',
      alertType: 'system_fault',
      severity: 'warning',
      title: 'בדיקת מניעת כפילויות',
      messageText: 'הודעת בדיקה מבודדת',
      maxAttempts: 2,
    });
    assert.equal(enq2.createdCount, 0);

    // Simulate failure on first recipient, success on others
    const firstPhone = enq1.records[0].targetPhone;
    const mockDelivered: string[] = [];
    const flush1 = await flushPendingManagerAlerts(
      {
        isConnected: () => true,
        sendTextToPhone: async (e164) => {
          if (e164 === firstPhone) return { ok: false, error: 'Simulated transient error' };
          mockDelivered.push(e164);
          return { ok: true, waMessageId: `mock_${e164}` };
        },
      },
      { ignoreBackoff: true }
    );
    assert.equal(flush1.sent, recipients.length - 1);
    assert.equal(flush1.retried, 1);

    // Second failure exhausts maxAttempts=2 -> marked failed
    const flush2 = await flushPendingManagerAlerts(
      {
        isConnected: () => true,
        sendTextToPhone: async () => ({ ok: false, error: 'Simulated final error' }),
      },
      { ignoreBackoff: true }
    );
    assert.equal(flush2.failed, 1);
    assert.equal(getManagerAlertById(enq1.records[0].id)?.status, 'failed');

    // Manual retry resets to pending and succeeds
    resetManagerAlertForManualRetry(enq1.records[0].id);
    const flush3 = await flushPendingManagerAlerts(
      {
        isConnected: () => true,
        sendTextToPhone: async (e164) => ({ ok: true, waMessageId: `retry_${e164}` }),
      },
      { ignoreBackoff: true }
    );
    assert.equal(flush3.sent, 1);
    assert.equal(getManagerAlertById(enq1.records[0].id)?.status, 'sent');
  });

  await test('Capabilities catalog honesty & math integrity', () => {
    const ids = new Set<string>();
    for (const item of CAPABILITIES_CATALOG) {
      assert.ok(!ids.has(item.id), `Duplicate capability id: ${item.id}`);
      ids.add(item.id);
    }
    const summary = getCapabilitiesSummary();
    assert.equal(summary.total, CAPABILITIES_CATALOG.length);
    assert.ok(summary.total < 500, 'Catalog must contain real items, not fake 50K/100K filler');
    assert.equal(
      summary.counts.implemented_verified +
        summary.counts.implemented_unverified +
        summary.counts.in_progress +
        summary.counts.planned,
      summary.total
    );
    assert.ok(summary.counts.planned > 0, 'Must honestly list planned items');
  });

  await test('HTTP routes /api/lab/commands, /bot-control, /alerts-summary (masked!), /command-center', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/lab', intelligenceLabRouter);

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}/api/lab`;

    try {
      const rCmds = await fetch(`${base}/commands`);
      assert.equal(rCmds.status, 200);
      const cmdsJson = (await rCmds.json()) as { total: number; commands: unknown[] };
      assert.equal(cmdsJson.total, ADMIN_COMMAND_REGISTRY.length);
      assert.ok(!JSON.stringify(cmdsJson).includes(MGR_1));

      const rBot = await fetch(`${base}/bot-control`);
      assert.equal(rBot.status, 200);
      const botJson = (await rBot.json()) as { whatBotIsDoing: string; counts: { processedInbound: number } };
      assert.ok(botJson.whatBotIsDoing.length > 10);
      assert.ok(botJson.counts.processedInbound >= 1);

      const rAlerts = await fetch(`${base}/alerts-summary`);
      assert.equal(rAlerts.status, 200);
      const alertsText = await rAlerts.text();
      assert.ok(!alertsText.includes(MGR_1), 'alerts-summary MUST mask manager phone 1');
      assert.ok(!alertsText.includes(MGR_2), 'alerts-summary MUST mask manager phone 2');
      for (const recPhone of getSystemAlertRecipients()) {
        const digitsOnly = recPhone.replace(/\D/g, '');
        assert.ok(!alertsText.includes(recPhone), 'alerts-summary MUST mask all configured manager phones');
        if (digitsOnly.length >= 7) {
          assert.ok(!alertsText.includes(digitsOnly.slice(-7)), 'alerts-summary MUST mask manager phone suffixes');
        }
      }
      const alertsJson = JSON.parse(alertsText) as { perRecipient: Array<{ label: string }> };
      assert.ok(alertsJson.perRecipient.some((r) => r.label === 'מנהל מורשה #1'));

      const rCC = await fetch(`${base}/command-center?days=7`);
      assert.equal(rCC.status, 200);
      const ccJson = (await rCC.json()) as { days: number; metrics: { inboundMessages: number } };
      assert.equal(ccJson.days, 7);
      assert.ok(ccJson.metrics.inboundMessages >= 1);
    } finally {
      server.close();
    }
  });

  console.log(`\nALL MEGA UPGRADE TESTS PASSED: ${passed}/${passed}`);
} finally {
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}
