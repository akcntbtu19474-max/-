import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';

// Strictly isolate DATA_DIR before importing any server modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nolimits-zero-bugs-'));
process.env.DATA_DIR = tempDir;
delete process.env.GEMINI_API_KEY;
delete process.env.ARBOX_API_KEY;
delete process.env.ADMIN_PASSWORD;
process.env.WHATSAPP_AUTO_START = 'false';
process.env.WHATSAPP_ALLOW_MANUAL_CONNECT = 'false';
process.env.DISABLE_BACKGROUND_SCHEDULERS = 'true';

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

async function main() {
  const {
    db,
    upsertConversation,
    insertMessage,
    getMessagesForConversation,
    updateBotSettings,
    getBotSettings,
    addBlockedNumber,
    setConversationManualTakeover,
    getMessageProcessingStatus,
  } = await import('../server/db.ts');
  const {
    createCustomer,
    updateCustomer,
    createLead,
    convertLeadToCustomer,
    createTrialSession,
    updateTrialSession,
  } = await import('../server/studioDb.ts');
  const {
    upsertLifecycleCache,
    applyCustomerDataCorrection,
    listRenewalCandidates,
  } = await import('../server/customerLifecycle.ts');
  const { validateExternalWebhookUrl } = await import('../server/externalAlert.ts');
  const { enqueueManagerAlert, listManagerAlertQueue } = await import('../server/alertsDb.ts');
  const { flushPendingManagerAlerts } = await import('../server/alertService.ts');
  const { whatsappManager: whatsappService } = await import('../server/whatsappService.ts');
  const { claimInitialAdminPasscode, issueAdminToken } = await import('../server/auth.ts');
  const { apiRouter } = await import('../server/routes.ts');

  // --- Mount isolated Express app for real HTTP route tests ---
  const setupOk = claimInitialAdminPasscode('ZeroBugs!Test2026');
  assert.ok(setupOk, 'Expected initial admin password setup to succeed');
  const token = issueAdminToken();
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // BUG-01: Partial PUT /api/settings preserves omitted fields
    await check('BUG-01: partial PUT /api/settings preserves omitted fields', async () => {
      updateBotSettings({
        isActive: true,
        botName: 'No Limits Pro',
        personality: 'חם ומקצועי',
        systemInstructions: 'תמיד להשיב בקצרה',
        businessInfo: 'הרצל 10 תל אביב',
        pricingInfo: 'חודשי 410 ₪',
        workingHours: 'א-ה 06:00-22:00',
        handoffAlertPhone: '',
        handoffAlertPhones: [],
      });

      const res = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ isActive: false }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as { settings: ReturnType<typeof getBotSettings> };
      assert.equal(data.settings.isActive, false);
      assert.equal(data.settings.botName, 'No Limits Pro');
      assert.equal(data.settings.personality, 'חם ומקצועי');
      assert.equal(data.settings.systemInstructions, 'תמיד להשיב בקצרה');
      assert.equal(data.settings.businessInfo, 'הרצל 10 תל אביב');
      assert.equal(data.settings.pricingInfo, 'חודשי 410 ₪');
      assert.equal(data.settings.workingHours, 'א-ה 06:00-22:00');
    });

    // BUG-05: Unknown /api/* route returns JSON 404
    await check('BUG-05: unknown /api/* returns JSON 404', async () => {
      const res = await fetch(`${baseUrl}/api/definitely-nonexistent-route`, {
        headers: authHeaders,
      });
      assert.equal(res.status, 404);
      const contentType = res.headers.get('content-type') || '';
      assert.ok(contentType.includes('application/json'), `Expected JSON, got ${contentType}`);
      const body = (await res.json()) as { error?: string };
      assert.ok(body.error && body.error.length > 0);
    });

    // BUG-12a: /api/arbox/hold-reasons keeps full no-store headers
    await check('BUG-12a: /api/arbox/hold-reasons keeps strict Cache-Control header', async () => {
      const res = await fetch(`${baseUrl}/api/arbox/hold-reasons`, {
        headers: authHeaders,
      });
      const cc = res.headers.get('cache-control') || '';
      assert.ok(cc.includes('no-store'), `Expected no-store in ${cc}`);
      assert.ok(cc.includes('no-cache'), `Expected no-cache in ${cc}`);
      assert.ok(cc.includes('must-revalidate'), `Expected must-revalidate in ${cc}`);
      assert.ok(cc.includes('proxy-revalidate'), `Expected proxy-revalidate in ${cc}`);
    });

    // BUG-02: convertLeadToCustomer sets pipeline_stage = 'joined'
    await check('BUG-02: convertLeadToCustomer updates pipeline_stage to joined', () => {
      const lead = createLead({
        fullName: 'דני כהן',
        phone: '050-1112233',
        source: 'WhatsApp',
        pipelineStage: 'trial',
        status: 'trial_booked',
      });
      const result = convertLeadToCustomer(lead.id);
      assert.ok(result, 'Expected conversion result');
      assert.equal(result.lead.status, 'converted');
      assert.equal(result.lead.pipelineStage, 'joined');
    });

    // BUG-10: updateTrialSession rejects blank fullName / phone
    await check('BUG-10: updateTrialSession rejects blank fullName or phone', () => {
      const trial = createTrialSession({
        fullName: 'מיכל לוי',
        phone: '052-3334455',
        className: 'פילאטיס מכשירים',
        sessionDate: '2026-12-27',
        sessionTime: '18:00',
        priceNis: 50,
      });
      assert.throws(() => updateTrialSession(trial.id, { fullName: '   ' }));
      assert.throws(() => updateTrialSession(trial.id, { phone: '   ' }));
      const valid = updateTrialSession(trial.id, { fullName: 'מיכל לוי-כהן' });
      assert.equal(valid?.fullName, 'מיכל לוי-כהן');
    });

    // BUG-12b: createCustomer & updateCustomer filter non-string tag elements
    await check('BUG-12b: customer create/update ignores non-string tag items', () => {
      const customer = createCustomer({
        fullName: 'רון שמעוני',
        phone: '054-7778899',
        tags: ['VIP', 123 as unknown as string, null as unknown as string, ' בוקר '],
      });
      assert.deepEqual(customer.tags, ['VIP', 'בוקר']);
      const updated = updateCustomer(customer.id, {
        tags: ['ערב', undefined as unknown as string, {} as unknown as string],
      });
      assert.deepEqual(updated?.tags, ['ערב']);
    });

    // BUG-07: SSRF guard blocks IPv4-mapped IPv6 and CGNAT
    await check('BUG-07: external webhook SSRF check blocks mapped IPv6 and CGNAT', () => {
      assert.equal(validateExternalWebhookUrl('https://[::ffff:127.0.0.1]/hook'), null);
      assert.equal(validateExternalWebhookUrl('https://[::ffff:169.254.169.254]/latest/meta-data'), null);
      assert.equal(validateExternalWebhookUrl('https://[::ffff:7f00:1]/hook'), null);
      assert.equal(validateExternalWebhookUrl('https://[::ffff:10.0.0.1]/hook'), null);
      assert.equal(validateExternalWebhookUrl('https://100.64.0.1/hook'), null);
      assert.equal(validateExternalWebhookUrl('https://100.127.255.254/hook'), null);
      assert.ok(validateExternalWebhookUrl('https://hooks.example.com/alerts') !== null);
    });

    // BUG-08: getMessagesForConversation returns newest N messages ascending
    await check('BUG-08: getMessagesForConversation returns newest 100 messages in order', () => {
      const convId = '972509998877@s.whatsapp.net';
      upsertConversation({ id: convId, phone: '972509998877', contactName: 'בדיקת היסטוריה' });
      const base = Date.parse('2026-12-01T10:00:00.000Z');
      for (let i = 1; i <= 125; i++) {
        insertMessage({
          waMessageId: `hist_msg_${i}`,
          conversationId: convId,
          direction: i % 2 === 0 ? 'outbound' : 'inbound',
          senderType: i % 2 === 0 ? 'bot' : 'trainee',
          content: `הודעה מספר ${i}`,
          createdAt: new Date(base + i * 1000).toISOString(),
        });
      }
      const msgs = getMessagesForConversation(convId, 100);
      assert.equal(msgs.length, 100);
      assert.equal(msgs[0].content, 'הודעה מספר 26');
      assert.equal(msgs[99].content, 'הודעה מספר 125');
    });

    // BUG-09 & BUG-12d: preserve verified_arbox source & trim verified_name
    await check('BUG-09 & BUG-12d: preserve verified_arbox provenance and trim blank verified_name', () => {
      const phone = '972505556677';
      const futureEnd = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
      upsertConversation({ id: `${phone}@s.whatsapp.net`, phone, contactName: 'נועה ברק' });
      upsertLifecycleCache({
        phone,
        verifiedName: '   ',
        membershipType: 'מנוי שנתי',
        membershipStatus: 'active',
        membershipEndDate: futureEnd,
        source: 'verified_arbox',
      });
      applyCustomerDataCorrection({
        phone,
        communicationPrefs: ['ללא הודעות בבוקר'],
      });
      const row = db
        .prepare('SELECT source FROM customer_lifecycle_cache WHERE normalized_phone = ?')
        .get(phone) as { source: string };
      assert.equal(row.source, 'verified_arbox');

      const renewals = listRenewalCandidates();
      const hit = renewals.find((r) => r.phone === phone);
      assert.ok(hit, 'Expected renewal candidate');
      assert.equal(hit.customerName, 'נועה ברק');
    });

    // BUG-06: coalesced flushPendingManagerAlerts preserves ignoreBackoff=true
    await check('BUG-06: coalesced flushPendingManagerAlerts propagates ignoreBackoff=true', async () => {
      const enq = enqueueManagerAlert({
        alertType: 'system_fault',
        eventKey: 'zero_bugs_backoff_test',
        severity: 'warning',
        targetPhone: '+972500001122',
        title: 'בדיקת backoff',
        messageText: 'בדיקה',
      });
      assert.equal(enq.created, true);
      assert.ok(enq.record);
      // Push alert into future retry backoff window so only ignoreBackoff=true picks it up
      const futureRetry = new Date(Date.now() + 60 * 60_000).toISOString();
      db.prepare('UPDATE manager_alert_queue SET next_retry_at = ? WHERE id = ?').run(futureRetry, enq.record.id);

      // Enqueue a second due alert so the first flush stays in-flight while the second call arrives
      enqueueManagerAlert({
        alertType: 'system_fault',
        eventKey: 'zero_bugs_inflight_blocker',
        severity: 'warning',
        targetPhone: '+972500001123',
        title: 'חוסם זמני',
        messageText: 'בדיקה 2',
      });

      const sentIds: string[] = [];
      let releaseFirst!: () => void;
      const firstStarted = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let unblockFirst!: () => void;
      const gate = new Promise<void>((resolve) => {
        unblockFirst = resolve;
      });
      let firstCall = true;
      const mockTransport = {
        isConnected: () => true,
        sendTextToPhone: async (e164: string) => {
          if (firstCall && e164 === '+972500001123') {
            firstCall = false;
            releaseFirst();
            await gate;
          }
          sentIds.push(e164);
          return { ok: true, waMessageId: `mock_${sentIds.length}` };
        },
      };

      const p1 = flushPendingManagerAlerts(mockTransport, { ignoreBackoff: false });
      await firstStarted;
      const p2 = flushPendingManagerAlerts(mockTransport, { ignoreBackoff: true, limit: 10 });
      await p2;
      unblockFirst();
      await p1;

      const updated = listManagerAlertQueue({ limit: 20 }).find((a) => a.id === enq.record.id);
      assert.equal(updated?.status, 'sent', 'Expected backed-off alert to be flushed via coalesced ignoreBackoff=true');
    });

    // BUG-11: malformed messageTimestamp does not throw RangeError
    await check('BUG-11: malformed messageTimestamp falls back to receivedAtMs safely', async () => {
      const convId = '972503334455@s.whatsapp.net';
      updateBotSettings({ ...getBotSettings(), isActive: false });
      await whatsappService.processIncomingMessage(
        {
          key: { id: 'bad_ts_msg_1', remoteJid: convId, fromMe: false },
          pushName: 'בדיקת זמן',
          messageTimestamp: 'not-a-timestamp' as unknown as number,
          message: { conversation: 'שלום' },
        },
        undefined,
        { skipBatchDelay: false }
      );
      const msgs = getMessagesForConversation(convId, 10);
      assert.equal(msgs.length, 1);
      assert.ok(!Number.isNaN(Date.parse(msgs[0].createdAt)));
    });

    // BUG-03: Gemini branch re-checks blocked/takeover/botActive after typing delay
    await check('BUG-03: Gemini branch aborts send if takeover happens during typing delay', async () => {
      const convId = '972504445566@s.whatsapp.net';
      updateBotSettings({ ...getBotSettings(), isActive: true });
      upsertConversation({ id: convId, phone: '972504445566', contactName: 'טסט טייפ' });
      const saved = insertMessage({
        waMessageId: 'gem_delay_1',
        conversationId: convId,
        direction: 'inbound',
        senderType: 'trainee',
        content: 'ספר לי סיפור מקורי ומעניין על משמעת באימונים ואיך בונים שגרה מנצחת',
      });
      assert.ok(saved, 'Expected inserted message');

      let sentCount = 0;
      const presenceEvents: string[] = [];
      const svcAny = whatsappService as unknown as {
        waitPreTypingDelay: (earliestReceivedMs: number, signal?: AbortSignal) => Promise<{ waitedMs: number; aborted: boolean }>;
        executeAutoReplyBatch: (batch: unknown, nowMs: number) => Promise<{ responseSource: string; skippedReason?: string }>;
      };
      const origWait = svcAny.waitPreTypingDelay.bind(whatsappService);
      svcAny.waitPreTypingDelay = async () => {
        // Flip manual takeover DURING typing delay!
        setConversationManualTakeover(convId, true);
        return { waitedMs: 0, aborted: false };
      };

      try {
        const res = await svcAny.executeAutoReplyBatch(
          {
            conversationId: convId,
            phone: '972504445566',
            contactName: 'טסט טייפ',
            items: [{ promptText: saved.content, savedMessageId: saved.id, receivedAtMs: Date.now() }],
            timer: null,
            transport: {
              sendText: async () => {
                sentCount += 1;
                return { key: { id: 'should_not_send' } };
              },
              sendPresence: async (_jid: string, presence: string) => {
                presenceEvents.push(presence);
              },
            },
            completionResolvers: [],
          },
          Date.now()
        );
        assert.equal(sentCount, 0, 'Must NOT send reply after takeover during typing delay');
        assert.equal(res.responseSource, 'skipped');
        assert.equal(getMessageProcessingStatus(saved.id), 'skipped_manual');
        assert.ok(presenceEvents.includes('composing'), `Expected composing presence before abort, got ${JSON.stringify(presenceEvents)}`);
        assert.ok(presenceEvents.includes('paused'), `Expected paused presence in finally, got ${JSON.stringify(presenceEvents)}`);
      } finally {
        svcAny.waitPreTypingDelay = origWait;
      }
    });

    // BUG-04: recoverUnfinishedMessages skips in-flight/queued rows & counts only non-skipped
    await check('BUG-04: recoverUnfinishedMessages skips in-flight/queued rows', async () => {
      updateBotSettings({ ...getBotSettings(), isActive: true });
      const convId = '972506667788@s.whatsapp.net';
      upsertConversation({ id: convId, phone: '972506667788', contactName: 'טסט שחזור' });
      const saved = insertMessage({
        waMessageId: 'inflight_rec_1',
        conversationId: convId,
        direction: 'inbound',
        senderType: 'trainee',
        content: 'היי כמה עולה מנוי',
        processingStatus: 'received',
      });
      assert.ok(saved && saved.id, 'Expected inserted message');

      const inFlight = (whatsappService as unknown as { inFlightMessageIds: Set<string> }).inFlightMessageIds;
      inFlight.add('inflight_rec_1');
      let sentCount = 0;
      try {
        const res = await whatsappService.recoverUnfinishedMessages(10, {
          sendText: async () => {
            sentCount += 1;
            return { key: { id: 'dup_send' } };
          },
          sendPresence: async () => {},
          downloadAudio: async () => Buffer.alloc(0),
        });
        assert.equal(sentCount, 0);
        assert.equal(res.recovered, 0);
      } finally {
        inFlight.delete('inflight_rec_1');
      }

      // Now block the phone so recovery shouldn't send or over-count
      addBlockedNumber({ rawPhone: '972506667788', note: 'בדיקה' });
      const res2 = await whatsappService.recoverUnfinishedMessages(10, {
        sendText: async () => {
          sentCount += 1;
          return { key: { id: 'dup_send_2' } };
        },
        sendPresence: async () => {},
        downloadAudio: async () => Buffer.alloc(0),
      });
      assert.equal(sentCount, 0);
      assert.equal(res2.recovered, 0);
    });

    // BUG-12c: sendTestHandoffAlert handles empty target gracefully
    await check('BUG-12c: sendTestHandoffAlert returns clean error when unconfigured', async () => {
      const res = await whatsappService.sendTestHandoffAlert('');
      assert.equal(res.ok, false);
      assert.ok(res.error && res.error.length > 0);
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log(`\nZero-Bugs Regression Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
