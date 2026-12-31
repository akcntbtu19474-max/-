import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nolimits-typing-arbox429-'));
process.env.DATA_DIR = tempDir;
process.env.GEMINI_API_KEY = '';
process.env.WHATSAPP_AUTO_START = 'false';
process.env.ARBOX_API_KEY = 'test-fake-arbox-key-0000';
process.env.ARBOX_LOCATION_ID = '712';

const results: Array<{ group: string; name: string; pass: boolean; error?: string }> = [];

async function check(group: string, name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push({ group, name, pass: true });
    console.log(`[PASS] [${group}] ${name}`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ group, name, pass: false, error: msg });
    console.error(`[FAIL] [${group}] ${name}: ${msg}`);
  }
}

function makeResponse(
  status: number,
  body: unknown = {},
  headers: Record<string, string> = {}
): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

async function main() {
  const db = await import('../server/db.ts');
  const typing = await import('../server/typingPresence.ts');
  const { whatsappManager } = await import('../server/whatsappService.ts');
  const arbox = await import('../server/arboxService.ts');
  const alertsDb = await import('../server/alertsDb.ts');

  const initialSettings = db.getBotSettings();
  db.updateBotSettings({ ...initialSettings, isActive: true, personality: '' });

  type ExecBatchFn = (batch: unknown, nowMs: number) => Promise<{
    responseSource: string;
    skippedReason?: string;
    endToEndMs: number;
  }>;
  const execBatch = (whatsappManager as unknown as { executeAutoReplyBatch: ExecBatchFn })
    .executeAutoReplyBatch.bind(whatsappManager);

  function setupConv(id: string, phone: string, text: string, msgId: string) {
    db.upsertConversation({ id, phone, contactName: 'בדיקה' });
    const saved = db.insertMessage({
      waMessageId: msgId,
      conversationId: id,
      direction: 'inbound',
      senderType: 'trainee',
      content: text,
    });
    assert.ok(saved, `Failed inserting message ${msgId}`);
    return saved;
  }

  // =========================================================================
  // PART A: WhatsApp Typing Presence Tests
  // =========================================================================
  await check('Typing', '1. Fast reply sends composing IMMEDIATELY before ~3s wait, keeps ~3s total, then sends paused', async () => {
    delete process.env.PRE_TYPING_DELAY_MS;
    const convId = '972501000001@s.whatsapp.net';
    const saved = setupConv(convId, '972501000001', 'מה המחיר?', 'tp_fast_1');
    const receivedAtMs = Date.now();
    const events: Array<{ p: string; at: number }> = [];
    let sendAt = 0;

    const res = await execBatch(
      {
        conversationId: convId,
        phone: '972501000001',
        contactName: 'בדיקה',
        items: [{ promptText: 'מה המחיר?', savedMessageId: saved.id, receivedAtMs }],
        timer: null,
        transport: {
          sendText: async () => {
            sendAt = Date.now();
            return { key: { id: 'tp_fast_out_1' } };
          },
          sendPresence: async (_jid: string, p: 'composing' | 'paused') => {
            events.push({ p, at: Date.now() });
          },
        },
        completionResolvers: [],
      },
      receivedAtMs
    );

    const composing = events.find((e) => e.p === 'composing');
    const paused = events.find((e) => e.p === 'paused');
    assert.equal(res.responseSource, 'fast_reply');
    assert.ok(composing, 'Expected composing event');
    assert.ok(paused, 'Expected paused event');
    // Composing must be sent immediately BEFORE the ~3s wait
    assert.ok(
      composing!.at - receivedAtMs < 1000,
      `Expected composing immediately, got ${composing!.at - receivedAtMs}ms after receipt`
    );
    // Existing delay (~3000ms) runs WHILE composing is visible
    assert.ok(
      sendAt - composing!.at >= 2700,
      `Expected composing visible during wait (~3s), got ${sendAt - composing!.at}ms`
    );
    // Total time must NOT double to ~6s
    assert.ok(
      sendAt - receivedAtMs < 4800,
      `Total latency must not add extra +3s, got ${sendAt - receivedAtMs}ms`
    );
    assert.ok(paused!.at >= sendAt, 'paused must follow sendText');
  });

  await check('Typing', '2. Gemini path sends composing immediately before generation and paused after send', async () => {
    process.env.PRE_TYPING_DELAY_MS = '0';
    try {
      const convId = '972501000002@s.whatsapp.net';
      const prompt = 'ספר לי סיפור מקורי ומעניין על התמדה ומשמעת באימונים ובחיים';
      const saved = setupConv(convId, '972501000002', prompt, 'tp_gem_1');
      const receivedAtMs = Date.now();
      const events: Array<{ p: string; at: number }> = [];
      let sendAt = 0;

      const res = await execBatch(
        {
          conversationId: convId,
          phone: '972501000002',
          contactName: 'בדיקה',
          items: [{ promptText: prompt, savedMessageId: saved.id, receivedAtMs }],
          timer: null,
          transport: {
            sendText: async () => {
              sendAt = Date.now();
              return { key: { id: 'tp_gem_out_1' } };
            },
            sendPresence: async (_jid: string, p: 'composing' | 'paused') => {
              events.push({ p, at: Date.now() });
            },
          },
          completionResolvers: [],
        },
        receivedAtMs
      );

      assert.ok(
        res.responseSource === 'gemini' || res.responseSource === 'gemini_fallback',
        `Expected gemini path, got ${res.responseSource}`
      );
      const composing = events.find((e) => e.p === 'composing');
      const paused = events.find((e) => e.p === 'paused');
      assert.ok(composing, 'Expected composing on Gemini path');
      assert.ok(paused, 'Expected paused on Gemini path');
      assert.ok(sendAt >= composing!.at, 'sendText must happen after composing');
      assert.ok(paused!.at >= sendAt, 'paused must happen after sendText');
    } finally {
      delete process.env.PRE_TYPING_DELAY_MS;
    }
  });

  await check('Typing', '3. paused is sent even when sendText throws an error', async () => {
    process.env.PRE_TYPING_DELAY_MS = '0';
    try {
      const convId = '972501000003@s.whatsapp.net';
      const saved = setupConv(convId, '972501000003', 'מה המחיר?', 'tp_err_1');
      const events: string[] = [];
      let threw = false;

      try {
        await execBatch(
          {
            conversationId: convId,
            phone: '972501000003',
            contactName: 'בדיקה',
            items: [{ promptText: 'מה המחיר?', savedMessageId: saved.id, receivedAtMs: Date.now() }],
            timer: null,
            transport: {
              sendText: async () => {
                throw new Error('simulated_send_failure');
              },
              sendPresence: async (_jid: string, p: 'composing' | 'paused') => {
                events.push(p);
              },
            },
            completionResolvers: [],
          },
          Date.now()
        );
      } catch {
        threw = true;
      }

      assert.equal(threw, true, 'sendText error should propagate');
      assert.deepEqual(events, ['composing', 'paused']);
    } finally {
      delete process.env.PRE_TYPING_DELAY_MS;
    }
  });

  await check('Typing', '4. Cancel during wait aborts send and stops composing immediately', async () => {
    process.env.PRE_TYPING_DELAY_MS = '3000';
    try {
      const convId = '972501000004@s.whatsapp.net';
      const saved = setupConv(convId, '972501000004', 'מה המחיר?', 'tp_cancel_1');
      const events: string[] = [];
      let sentCount = 0;
      const startedAt = Date.now();

      setTimeout(() => {
        whatsappManager.cancelPendingBotWork(convId, 'בדיקת ביטול');
      }, 150);

      const res = await execBatch(
        {
          conversationId: convId,
          phone: '972501000004',
          contactName: 'בדיקה',
          items: [{ promptText: 'מה המחיר?', savedMessageId: saved.id, receivedAtMs: startedAt }],
          timer: null,
          transport: {
            sendText: async () => {
              sentCount += 1;
              return { key: { id: 'should_not_send' } };
            },
            sendPresence: async (_jid: string, p: 'composing' | 'paused') => {
              events.push(p);
            },
          },
          completionResolvers: [],
        },
        startedAt
      );

      assert.equal(sentCount, 0, 'Must NOT send after cancel');
      assert.equal(res.responseSource, 'skipped');
      assert.equal(events.filter((e) => e === 'composing').length, 1);
      assert.equal(events.filter((e) => e === 'paused').length, 1, 'Expected exactly one paused cleanup');
      assert.ok(Date.now() - startedAt < 1500, 'Cancel should abort wait promptly');
    } finally {
      delete process.env.PRE_TYPING_DELAY_MS;
    }
  });

  await check('Typing', '5. Manual takeover during wait blocks send and clears composing', async () => {
    process.env.PRE_TYPING_DELAY_MS = '3000';
    try {
      const convId = '972501000005@s.whatsapp.net';
      const saved = setupConv(convId, '972501000005', 'מה המחיר?', 'tp_takeover_1');
      const events: string[] = [];
      let sentCount = 0;

      setTimeout(() => {
        db.setConversationManualTakeover(convId, true);
        whatsappManager.cancelPendingBotWork(convId, 'השתלטות נציג אנושי');
      }, 150);

      const res = await execBatch(
        {
          conversationId: convId,
          phone: '972501000005',
          contactName: 'בדיקה',
          items: [{ promptText: 'מה המחיר?', savedMessageId: saved.id, receivedAtMs: Date.now() }],
          timer: null,
          transport: {
            sendText: async () => {
              sentCount += 1;
              return { key: { id: 'should_not_send_to' } };
            },
            sendPresence: async (_jid: string, p: 'composing' | 'paused') => {
              events.push(p);
            },
          },
          completionResolvers: [],
        },
        Date.now()
      );

      assert.equal(sentCount, 0, 'Must NOT send after manual takeover');
      assert.equal(res.responseSource, 'skipped');
      assert.deepEqual(events, ['composing', 'paused']);
    } finally {
      delete process.env.PRE_TYPING_DELAY_MS;
    }
  });

  await check('Typing', '6. Presence failure never blocks reply delivery and logs privacy-safe diagnostic events', async () => {
    process.env.PRE_TYPING_DELAY_MS = '0';
    try {
      const diag: Array<{ event: string; meta: { jidType: string; errorKind?: string } }> = [];
      const ctrl = new typing.TypingPresenceController({
        onEvent: (event, meta) => diag.push({ event, meta }),
      });
      const ok = await ctrl.start('972509998877@s.whatsapp.net', async () => {
        throw new Error('socket_error_sensitive_972509998877');
      });
      assert.equal(ok, false);
      await ctrl.stop('972509998877@s.whatsapp.net', async () => {});
      assert.equal(diag[0]?.event, 'composing_failed');
      assert.equal(diag[0]?.meta.jidType, 'private');
      assert.equal(diag[0]?.meta.errorKind, 'send_failed');
      assert.equal(diag[1]?.event, 'composing_stopped');
      assert.ok(!JSON.stringify(diag).includes('972509998877'), 'Must never leak phone/JID');

      // Now verify full batch reply STILL sends when transport.sendPresence throws
      const convId = '972501000006@s.whatsapp.net';
      const saved = setupConv(convId, '972501000006', 'מה המחיר?', 'tp_pfail_1');
      let sentText = '';
      const res = await execBatch(
        {
          conversationId: convId,
          phone: '972501000006',
          contactName: 'בדיקה',
          items: [{ promptText: 'מה המחיר?', savedMessageId: saved.id, receivedAtMs: Date.now() }],
          timer: null,
          transport: {
            sendText: async (_jid: string, text: string) => {
              sentText = text;
              return { key: { id: 'tp_pfail_out_1' } };
            },
            sendPresence: async () => {
              throw new Error('presence_unavailable');
            },
          },
          completionResolvers: [],
        },
        Date.now()
      );
      assert.equal(res.responseSource, 'fast_reply');
      assert.ok(sentText.length > 0, 'Reply must still be delivered when presence fails');
    } finally {
      delete process.env.PRE_TYPING_DELAY_MS;
    }
  });

  await check('Typing', '7. Supports @s.whatsapp.net and @lid, rejects groups/broadcasts/newsletters, prevents duplicates', async () => {
    const diag: string[] = [];
    const events: string[] = [];
    const ctrl = new typing.TypingPresenceController({
      onEvent: (ev, meta) => diag.push(`${ev}:${meta.jidType}`),
    });
    const fn = async (_jid: string, p: 'composing' | 'paused') => {
      events.push(p);
    };

    assert.equal(await ctrl.start('123456@g.us', fn), false);
    assert.equal(await ctrl.start('status@broadcast', fn), false);
    assert.equal(await ctrl.start('news@newsletter', fn), false);
    assert.equal(events.length, 0);

    assert.equal(await ctrl.start('972501112233@s.whatsapp.net', fn), true);
    assert.equal(await ctrl.start('972501112233@s.whatsapp.net', fn), true); // duplicate ignored
    assert.equal(await ctrl.start('987654321@lid', fn), true);
    await ctrl.stop('972501112233@s.whatsapp.net', fn);
    assert.equal(ctrl.isActive('972501112233@s.whatsapp.net'), true); // ref-counted
    await ctrl.stop('972501112233@s.whatsapp.net', fn);
    await ctrl.stop('987654321@lid', fn);

    assert.equal(events.filter((e) => e === 'composing').length, 2);
    assert.equal(events.filter((e) => e === 'paused').length, 2);
    assert.ok(diag.includes('composing_sent:private'));
    assert.ok(diag.includes('composing_sent:lid'));
    assert.ok(diag.includes('composing_stopped:private'));
    assert.ok(diag.includes('composing_stopped:lid'));
  });

  // =========================================================================
  // PART B: Arbox HTTP 429 Rate Limit Protection Tests
  // =========================================================================
  let fakeNow = Date.parse('2026-12-31T10:00:00.000Z');
  arbox.arboxService.setNowForTesting(() => fakeNow);

  await check('Arbox429', '1. parseRetryAfterMs supports numeric (>5s), HTTP-date, rejects invalid/past', () => {
    assert.equal(arbox.parseRetryAfterMs('120', fakeNow), 120_000, 'Must NOT clamp 120s to 5s');
    assert.equal(arbox.parseRetryAfterMs('12', fakeNow), 12_000);
    const futureHttpDate = new Date(fakeNow + 90_000).toUTCString();
    const parsedDate = arbox.parseRetryAfterMs(futureHttpDate, fakeNow);
    assert.ok(parsedDate !== null && parsedDate >= 89_000 && parsedDate <= 91_000, `Got ${parsedDate}`);
    assert.equal(arbox.parseRetryAfterMs(new Date(fakeNow - 10_000).toUTCString(), fakeNow), null);
    assert.equal(arbox.parseRetryAfterMs('not-a-header', fakeNow), null);
    assert.equal(arbox.parseRetryAfterMs('0', fakeNow), null);
    assert.equal(arbox.parseRetryAfterMs('-5', fakeNow), null);
    assert.equal(arbox.parseRetryAfterMs(null, fakeNow), null);
    assert.equal(arbox.parseRetryAfterMs('999999', fakeNow), 60 * 60_000, 'Must cap at 60m');
  });

  await check('Arbox429', '2. computeRateLimitBackoffMs honors Retry-After and applies exponential backoff + jitter', () => {
    assert.equal(arbox.computeRateLimitBackoffMs(1, 75_000), 75_000);
    const b1 = arbox.computeRateLimitBackoffMs(1, null, () => 0.5);
    const b2 = arbox.computeRateLimitBackoffMs(2, null, () => 0.5);
    const b3 = arbox.computeRateLimitBackoffMs(3, null, () => 0.5);
    const bHigh = arbox.computeRateLimitBackoffMs(10, null, () => 1);
    assert.equal(b1, 30_000);
    assert.equal(b2, 60_000);
    assert.equal(b3, 120_000);
    assert.ok(bHigh <= 15 * 60_000, `Expected cap <= 15m, got ${bHigh}`);
  });

  await check('Arbox429', '3. HTTP 429 activates cooldown on FIRST attempt (no rapid retries), honors numeric Retry-After, blocks polling/on_demand/manual', async () => {
    arbox.arboxService.resetCircuitBreakerForTesting();
    let fetchCalls = 0;
    arbox.arboxService.setFetchForTesting(async () => {
      fetchCalls += 1;
      return makeResponse(429, { message: 'Too many requests' }, { 'Retry-After': '45' });
    });

    const r1 = await arbox.arboxService.syncSchedule({ reason: 'polling' });
    assert.equal(r1.ok, false);
    assert.equal(fetchCalls, 1, 'Must NOT retry rapidly inside the same request on 429');
    assert.equal(r1.status.connectionStatus, 'rate_limited');
    assert.equal(r1.status.rateLimited, true);
    assert.equal(r1.status.authStandbyActive, false, '429 must NEVER activate auth standby');
    assert.ok(
      (r1.status.rateLimitRemainingSeconds ?? 0) >= 44 &&
        (r1.status.rateLimitRemainingSeconds ?? 0) <= 45,
      `Expected ~45s remaining, got ${r1.status.rateLimitRemainingSeconds}`
    );

    // At +44s: polling, on_demand, manual, and findUsersByPhone MUST ALL be blocked with zero HTTP calls
    fakeNow += 44_000;
    const rPoll = await arbox.arboxService.syncSchedule({ reason: 'polling' });
    const rOnDemand = await arbox.arboxService.syncSchedule({ reason: 'on_demand' });
    const rManual = await arbox.arboxService.syncSchedule({ reason: 'manual' });
    const rLookup = await arbox.arboxService.findUsersByPhone('0501234567');

    assert.equal(rPoll.ok, false);
    assert.equal(rOnDemand.ok, false);
    assert.equal(rManual.ok, false);
    assert.equal(rLookup.status, 'error');
    assert.equal(rLookup.errorKind, 'rate_limit');
    assert.equal(fetchCalls, 1, 'Zero HTTP calls allowed while cooldown is active (including manual sync!)');

    // At +45s: cooldown expires; ONE normal request goes through and clears state!
    fakeNow += 2_000;
    arbox.arboxService.setFetchForTesting(async () => {
      fetchCalls += 1;
      return makeResponse(200, { data: [] });
    });
    const rRecovered = await arbox.arboxService.syncSchedule({ reason: 'polling' });
    assert.equal(rRecovered.ok, true);
    assert.equal(fetchCalls, 2, 'Expected exactly one request after cooldown expired');
    assert.equal(rRecovered.status.connectionStatus, 'connected');
    assert.equal(rRecovered.status.rateLimited, false);
    assert.equal(rRecovered.status.rateLimitConsecutiveCount, 0);
  });

  await check('Arbox429', '4. HTTP-date Retry-After is respected accurately', async () => {
    arbox.arboxService.resetCircuitBreakerForTesting();
    let fetchCalls = 0;
    const targetIso = new Date(fakeNow + 120_000).toUTCString();
    arbox.arboxService.setFetchForTesting(async () => {
      fetchCalls += 1;
      return makeResponse(429, { error: 'rate limited' }, { 'Retry-After': targetIso });
    });

    const r1 = await arbox.arboxService.syncSchedule({ reason: 'manual' });
    assert.equal(r1.ok, false);
    assert.equal(fetchCalls, 1);
    assert.ok(
      (r1.status.rateLimitRemainingSeconds ?? 0) >= 118 &&
        (r1.status.rateLimitRemainingSeconds ?? 0) <= 121
    );

    fakeNow += 60_000;
    await arbox.arboxService.syncSchedule({ reason: 'polling' });
    assert.equal(fetchCalls, 1, 'Must stay blocked halfway through HTTP-date Retry-After');

    fakeNow += 65_000;
    arbox.arboxService.setFetchForTesting(async () => {
      fetchCalls += 1;
      return makeResponse(200, { data: [] });
    });
    const r2 = await arbox.arboxService.syncSchedule({ reason: 'polling' });
    assert.equal(r2.ok, true);
    assert.equal(fetchCalls, 2);
  });

  await check('Arbox429', '5. Missing Retry-After triggers escalating exponential backoff', async () => {
    arbox.arboxService.resetCircuitBreakerForTesting();
    let fetchCalls = 0;
    arbox.arboxService.setFetchForTesting(async () => {
      fetchCalls += 1;
      return makeResponse(429, { error: 'rate limited' });
    });

    const r1 = await arbox.arboxService.syncSchedule({ reason: 'polling' });
    const wait1 = r1.status.rateLimitRemainingSeconds ?? 0;
    assert.ok(wait1 >= 25 && wait1 <= 36, `Expected ~30s first backoff, got ${wait1}s`);

    // Advance past first cooldown and hit 429 again
    fakeNow += (wait1 + 1) * 1000;
    const r2 = await arbox.arboxService.syncSchedule({ reason: 'polling' });
    const wait2 = r2.status.rateLimitRemainingSeconds ?? 0;
    assert.equal(r2.status.rateLimitConsecutiveCount, 2);
    assert.ok(wait2 >= 50 && wait2 <= 70, `Expected ~60s second backoff, got ${wait2}s`);
    assert.equal(fetchCalls, 2);
  });

  await check('Arbox429', '6. Concurrent syncSchedule calls never run in parallel', async () => {
    arbox.arboxService.resetCircuitBreakerForTesting();
    let fetchCalls = 0;
    let releaseFetch!: () => void;
    arbox.arboxService.setFetchForTesting(
      () =>
        new Promise<Response>((resolve) => {
          fetchCalls += 1;
          releaseFetch = () => resolve(makeResponse(200, { data: [] }));
        })
    );

    const p1 = arbox.arboxService.syncSchedule({ reason: 'polling' });
    const p2 = arbox.arboxService.syncSchedule({ reason: 'manual' });
    const p3 = arbox.arboxService.syncSchedule({ reason: 'on_demand' });

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(fetchCalls, 1, 'Only ONE HTTP request should be in-flight');
    releaseFetch();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, true);
    assert.equal(fetchCalls, 1);
  });

  await check('Arbox429', '7. Alert flood prevention: repeated 429s do not spam manager_alert_queue', async () => {
    const beforeIds = new Set(alertsDb.listManagerAlertQueue({ limit: 100 }).map((a) => a.id));
    arbox.arboxService.resetCircuitBreakerForTesting();
    arbox.arboxService.setFetchForTesting(async () =>
      makeResponse(429, { error: 'rate limited' }, { 'Retry-After': '10' })
    );

    await arbox.arboxService.syncSchedule({ reason: 'polling' });
    fakeNow += 12_000;
    await arbox.arboxService.syncSchedule({ reason: 'polling' });
    fakeNow += 12_000;
    await arbox.arboxService.syncSchedule({ reason: 'polling' });

    const newAlerts = alertsDb
      .listManagerAlertQueue({ limit: 100 })
      .filter((a) => !beforeIds.has(a.id) && a.alertType === 'system_fault' && a.title.includes('הגבלת קצב'));
    const distinctRecipients = new Set(newAlerts.map((a) => a.targetPhone));
    // Zero repeat spam across 3 consecutive 429s (at most 1 alert per configured recipient, 0 if already active)
    assert.ok(
      newAlerts.length <= Math.max(1, distinctRecipients.size),
      `Expected no repeat alert spam during 3 consecutive 429s, got ${newAlerts.length} new rows across ${distinctRecipients.size} recipients`
    );
    assert.ok(
      newAlerts.every((a) => !/stack|error:|fetch|apikey/i.test(a.messageText)),
      'Manager alert must not contain stack traces or sensitive internals'
    );
  });

  await check('Arbox429', '8. HTTP 401/403 still triggers auth_standby unchanged', async () => {
    arbox.arboxService.resetCircuitBreakerForTesting();
    arbox.arboxService.setFetchForTesting(async () => makeResponse(401, { error: 'Unauthorized' }));

    const r = await arbox.arboxService.syncSchedule({ reason: 'polling' });
    assert.equal(r.ok, false);
    assert.equal(r.status.connectionStatus, 'auth_error');
    assert.equal(r.status.authStandbyActive, true);
    assert.equal(arbox.arboxService.isAuthStandbyActive(), true);
  });

  await check('Arbox429', '9. Arbox cooldown does NOT disrupt WhatsApp bot replies', async () => {
    db.updateStoredArboxConfig({
      authStandbyKeyFingerprint: null,
      connectionStatus: 'disconnected',
    });
    arbox.arboxService.resetCircuitBreakerForTesting();
    arbox.arboxService.setFetchForTesting(async () =>
      makeResponse(429, { error: 'rate limited' }, { 'Retry-After': '120' })
    );
    await arbox.arboxService.syncSchedule({ reason: 'polling' });
    assert.equal(arbox.arboxService.isRateLimitCooldownActive(), true);

    process.env.PRE_TYPING_DELAY_MS = '0';
    try {
      const convId = '972501000099@s.whatsapp.net';
      const saved = setupConv(convId, '972501000099', 'מה המחיר?', 'tp_arbox_indep_1');
      let sentText = '';
      const waRes = await execBatch(
        {
          conversationId: convId,
          phone: '972501000099',
          contactName: 'בדיקה',
          items: [{ promptText: 'מה המחיר?', savedMessageId: saved.id, receivedAtMs: Date.now() }],
          timer: null,
          transport: {
            sendText: async (_jid: string, text: string) => {
              sentText = text;
              return { key: { id: 'tp_arbox_indep_out_1' } };
            },
            sendPresence: async () => {},
          },
          completionResolvers: [],
        },
        Date.now()
      );
      assert.equal(waRes.responseSource, 'fast_reply');
      assert.ok(sentText.includes('410'));
    } finally {
      delete process.env.PRE_TYPING_DELAY_MS;
    }
  });

  arbox.arboxService.setFetchForTesting(null);
  arbox.arboxService.setNowForTesting(null);
  arbox.arboxService.resetCircuitBreakerForTesting();

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass);
  console.log(`\n=== TYPING & ARBOX 429 SUITE: ${passed}/${results.length} PASS (${failed.length} FAIL) ===`);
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
