import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nolimits-uptime-schedule-'));
process.env.DATA_DIR = tempDir;
process.env.GEMINI_API_KEY = '';
process.env.WHATSAPP_AUTO_START = 'false';
process.env.PRE_TYPING_DELAY_MS = '0';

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

async function main() {
  const uptime = await import('../shared/uptimeFormat.ts');
  const scheduleImg = await import('../server/scheduleImage.ts');
  const db = await import('../server/db.ts');
  const { whatsappManager } = await import('../server/whatsappService.ts');

  const initialSettings = db.getBotSettings();
  db.updateBotSettings({ ...initialSettings, isActive: true, personality: '' });

  type ExecBatchFn = (batch: unknown, nowMs: number) => Promise<{
    responseSource: string;
    skippedReason?: string;
    endToEndMs: number;
  }>;
  const execBatch = (whatsappManager as unknown as { executeAutoReplyBatch: ExecBatchFn })
    .executeAutoReplyBatch.bind(whatsappManager);

  const originalFilePath = path.resolve(process.cwd(), scheduleImg.SCHEDULE_IMAGE_RELATIVE_PATH);
  const originalFileBytes = fs.readFileSync(originalFilePath);
  const originalFileSha256 = crypto.createHash('sha256').update(originalFileBytes).digest('hex');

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

  interface SentImageCall {
    jid: string;
    buffer: Buffer;
    mimetype: string;
    caption?: string;
    fileName?: string;
  }

  async function runTurn(params: {
    convId: string;
    phone: string;
    text: string;
    msgId: string;
    failImage?: boolean;
    failImageError?: string;
  }) {
    const saved = setupConv(params.convId, params.phone, params.text, params.msgId);
    const sentTexts: string[] = [];
    const sentImages: SentImageCall[] = [];
    const receivedAtMs = Date.now();

    const res = await execBatch(
      {
        conversationId: params.convId,
        phone: params.phone,
        contactName: 'בדיקה',
        items: [{ promptText: params.text, savedMessageId: saved.id, receivedAtMs, waMessageId: params.msgId }],
        timer: null,
        transport: {
          sendText: async (_jid: string, text: string) => {
            sentTexts.push(text);
            return { key: { id: `${params.msgId}_txt_${sentTexts.length}` } };
          },
          sendImage: async (
            jid: string,
            image: Buffer,
            options: { mimetype: string; caption?: string; fileName?: string }
          ) => {
            if (params.failImage) {
              throw new Error(params.failImageError ?? 'Simulated WhatsApp media upload failure');
            }
            sentImages.push({
              jid,
              buffer: image,
              mimetype: options.mimetype,
              caption: options.caption,
              fileName: options.fileName,
            });
            return { key: { id: `${params.msgId}_img_${sentImages.length}` } };
          },
          sendPresence: async () => {},
        },
        completionResolvers: [],
      },
      receivedAtMs
    );

    return { res, sentTexts, sentImages };
  }

  // Helper to inspect internal connectedSinceMs cleanly via getState()
  const mgr = whatsappManager as unknown as {
    status: string;
    sock: { user?: { id: string }; ws?: { isOpen: boolean } } | null;
    connectedSinceMs: number;
  };

  // =========================================================================
  // PART 1: Live Uptime Timer Tests (11 mandatory cases)
  // =========================================================================
  await check('Timer', '1. 5 seconds formats as "5 שניות" with no redundant zeros', () => {
    assert.equal(uptime.formatDurationHeDetailed(5), '5 שניות');
    assert.equal(uptime.formatDurationHeDetailed(5, { alwaysIncludeSeconds: true }), '5 שניות');
  });

  await check('Timer', '2. 65 seconds formats as "דקה ו־5 שניות"', () => {
    assert.equal(uptime.formatDurationHeDetailed(65), 'דקה ו־5 שניות');
    assert.equal(uptime.formatDurationHeDetailed(65, { alwaysIncludeSeconds: true }), 'דקה ו־5 שניות');
  });

  await check('Timer', '3. 1 hour formats cleanly without redundant zero minutes/seconds', () => {
    assert.equal(uptime.formatDurationHeDetailed(3600), 'שעה');
    assert.equal(uptime.formatDurationHeDetailed(3600, { alwaysIncludeSeconds: true }), 'שעה ו־0 שניות');
    assert.equal(uptime.formatDurationHeDetailed(3600 + 25 * 60 + 9), 'שעה, 25 דקות ו־9 שניות');
  });

  await check('Timer', '4. 1 day formats cleanly as "יום" (and multi-unit example matches spec)', () => {
    assert.equal(uptime.formatDurationHeDetailed(86400), 'יום');
    assert.equal(
      uptime.formatDurationHeDetailed(2 * 86400 + 4 * 3600 + 12 * 60 + 30),
      'יומיים, 4 שעות, 12 דקות ו־30 שניות'
    );
  });

  await check('Timer', '5. 1 week formats cleanly as "שבוע" (omits seconds by default, includes when requested)', () => {
    assert.equal(uptime.formatDurationHeDetailed(7 * 86400), 'שבוע');
    assert.equal(
      uptime.formatDurationHeDetailed(3 * 7 * 86400 + 2 * 86400 + 5 * 3600 + 20 * 60),
      '3 שבועות, יומיים, 5 שעות ו־20 דקות'
    );
    assert.equal(
      uptime.formatDurationHeDetailed(7 * 86400 + 4, { alwaysIncludeSeconds: true }),
      'שבוע ו־4 שניות'
    );
  });

  await check('Timer', '6. 1 month formats cleanly as "חודש" (and "חודש, שבוע ו־3 ימים")', () => {
    assert.equal(uptime.formatDurationHeDetailed(30 * 86400), 'חודש');
    assert.equal(
      uptime.formatDurationHeDetailed(30 * 86400 + 7 * 86400 + 3 * 86400),
      'חודש, שבוע ו־3 ימים'
    );
  });

  await check('Timer', '7. WhatsApp disconnect clears connectedSinceAt and connectedDurationSeconds', () => {
    const startMs = Date.now() - 125_000;
    mgr.status = 'connected';
    mgr.sock = { user: { id: '972500000000@s.whatsapp.net' }, ws: { isOpen: true } };
    mgr.connectedSinceMs = startMs;
    const connectedState = whatsappManager.getState();
    assert.ok(connectedState.connectedSinceAt, 'Expected connectedSinceAt when connected');
    assert.ok(
      typeof connectedState.connectedDurationSeconds === 'number' &&
        connectedState.connectedDurationSeconds >= 124,
      'Expected live connectedDurationSeconds >= 124'
    );

    // Simulate disconnect
    const discIso = new Date().toISOString();
    mgr.status = 'disconnected';
    mgr.sock = null;
    mgr.connectedSinceMs = 0;
    db.updateWaConnectionMeta({ lastDisconnectedAt: discIso });
    const disconnectedState = whatsappManager.getState();
    assert.equal(disconnectedState.connectedSinceAt, null);
    assert.equal(disconnectedState.connectedDurationSeconds, null);
    assert.equal(disconnectedState.lastDisconnectedAt, discIso);
  });

  await check('Timer', '8. WhatsApp reconnect resets timer to a fresh connectedSinceAt timestamp', () => {
    const oldStartMs = Date.now() - 3 * 3600 * 1000;
    const reconnectMs = Date.now() - 2_000;
    const reconnectIso = new Date(reconnectMs).toISOString();
    mgr.status = 'connected';
    mgr.sock = { user: { id: '972500000000@s.whatsapp.net' }, ws: { isOpen: true } };
    mgr.connectedSinceMs = reconnectMs;
    db.updateWaConnectionMeta({
      lastConnectedAt: new Date(oldStartMs).toISOString(),
      lastReconnectedAt: reconnectIso,
    });

    const reconnectedState = whatsappManager.getState();
    assert.equal(reconnectedState.connectedSinceAt, reconnectIso);
    assert.ok(
      reconnectedState.connectedDurationSeconds != null && reconnectedState.connectedDurationSeconds < 10,
      `Expected reset duration < 10s, got ${reconnectedState.connectedDurationSeconds}`
    );
    assert.equal(reconnectedState.lastReconnectedAt, reconnectIso);
  });

  await check('Timer', '9. Page refresh computes exact elapsed seconds from server ISO connectedSinceAt', () => {
    const nowMs = Date.UTC(2027, 0, 1, 12, 0, 45);
    const serverStartIso = new Date(nowMs - 187_000).toISOString();
    const elapsed = uptime.computeElapsedSeconds(serverStartIso, nowMs);
    assert.equal(elapsed, 187);
    assert.equal(uptime.formatDurationHeDetailed(elapsed, { alwaysIncludeSeconds: true }), '3 דקות ו־7 שניות');
  });

  await check('Timer', '10. Tab switch / background throttling uses wall-clock delta with zero drift', () => {
    const startIso = '2027-01-01T10:00:00.000Z';
    const beforeHideMs = Date.parse('2027-01-01T10:00:08.200Z');
    const afterReturnMs = Date.parse('2027-01-01T12:15:39.900Z'); // 2h 15m 39s later
    assert.equal(uptime.computeElapsedSeconds(startIso, beforeHideMs), 8);
    assert.equal(uptime.computeElapsedSeconds(startIso, afterReturnMs), 2 * 3600 + 15 * 60 + 39);
  });

  await check('Timer', '11. Server restart never fabricates connection duration from stale DB lastConnectedAt', () => {
    // Fresh restart state: DB may still hold lastConnectedAt, socket is NOT yet verified open
    mgr.status = 'disconnected';
    mgr.sock = null;
    mgr.connectedSinceMs = 0;
    db.updateWaConnectionMeta({ lastConnectedAt: '2026-12-31T08:00:00.000Z' });

    const afterRestartState = whatsappManager.getState();
    assert.equal(afterRestartState.connectedSinceAt, null);
    assert.equal(afterRestartState.connectedDurationSeconds, null);
    assert.ok(afterRestartState.serverStartedAt, 'Server boot timestamp must be present separately');

    // Even if status says connected before connectedSinceMs is set, never fabricate
    mgr.status = 'connected';
    mgr.sock = { user: { id: '972500000000@s.whatsapp.net' }, ws: { isOpen: true } };
    mgr.connectedSinceMs = 0;
    const unverifiedOpen = whatsappManager.getState();
    assert.equal(unverifiedOpen.connectedSinceAt, null);
    assert.equal(unverifiedOpen.connectedDurationSeconds, null);

    // Restore clean disconnected state
    mgr.status = 'disconnected';
    mgr.sock = null;
  });

  // =========================================================================
  // PART 2: Weekly Schedule Image Sending Tests (12 mandatory cases)
  // =========================================================================
  await check('Image', '1. "מערכת שעות" sends the real untouched schedule image', async () => {
    const out = await runTurn({
      convId: '972521000001@s.whatsapp.net',
      phone: '972521000001',
      text: 'מערכת שעות',
      msgId: 'sched_img_1',
    });
    assert.equal(out.sentImages.length, 1, `Expected 1 image, got ${out.sentImages.length}`);
    assert.equal(out.sentImages[0].mimetype, 'image/webp');
    assert.equal(
      crypto.createHash('sha256').update(out.sentImages[0].buffer).digest('hex'),
      originalFileSha256
    );
    assert.ok(out.sentImages[0].caption && out.sentImages[0].caption.length > 5);
  });

  await check('Image', '2. "לוז" sends the real untouched schedule image', async () => {
    const out = await runTurn({
      convId: '972521000002@s.whatsapp.net',
      phone: '972521000002',
      text: 'לוז',
      msgId: 'sched_img_2',
    });
    assert.equal(out.sentImages.length, 1);
    assert.equal(out.sentImages[0].mimetype, 'image/webp');
    assert.equal(
      crypto.createHash('sha256').update(out.sentImages[0].buffer).digest('hex'),
      originalFileSha256
    );
  });

  await check('Image', '3. "מה יש ביום ראשון?" sends verified text answer AND real schedule image', async () => {
    const out = await runTurn({
      convId: '972521000003@s.whatsapp.net',
      phone: '972521000003',
      text: 'מה יש ביום ראשון?',
      msgId: 'sched_img_3',
    });
    assert.ok(out.sentTexts.length >= 1, 'Expected verified text answer for Sunday');
    assert.ok(out.sentTexts[0].includes('ראשון'), `Expected Sunday text, got: ${out.sentTexts[0]}`);
    assert.equal(out.sentImages.length, 1);
    assert.equal(
      crypto.createHash('sha256').update(out.sentImages[0].buffer).digest('hex'),
      originalFileSha256
    );
  });

  await check('Image', '4. "מתי יש אימון פונקציונלי?" sends verified text answer AND real schedule image', async () => {
    const out = await runTurn({
      convId: '972521000004@s.whatsapp.net',
      phone: '972521000004',
      text: 'מתי יש אימון פונקציונלי?',
      msgId: 'sched_img_4',
    });
    assert.ok(out.sentTexts.length >= 1, 'Expected text answer for functional class');
    assert.equal(out.sentImages.length, 1);
    assert.equal(
      crypto.createHash('sha256').update(out.sentImages[0].buffer).digest('hex'),
      originalFileSha256
    );
  });

  await check('Image', '5. "אפשר תמונה של המערכת?" sends the real schedule image', async () => {
    const out = await runTurn({
      convId: '972521000005@s.whatsapp.net',
      phone: '972521000005',
      text: 'אפשר תמונה של המערכת?',
      msgId: 'sched_img_5',
    });
    assert.equal(out.sentImages.length, 1);
    assert.equal(out.sentImages[0].mimetype, 'image/webp');
    assert.equal(
      crypto.createHash('sha256').update(out.sentImages[0].buffer).digest('hex'),
      originalFileSha256
    );
  });

  await check('Image', '6. "מה מחיר מנוי?" does NOT send the schedule image', async () => {
    const out = await runTurn({
      convId: '972521000006@s.whatsapp.net',
      phone: '972521000006',
      text: 'מה מחיר מנוי?',
      msgId: 'sched_img_6',
    });
    assert.equal(out.sentImages.length, 0, 'Pricing-only query must NOT trigger schedule image');
    assert.ok(out.sentTexts.length >= 1);
  });

  await check('Image', '7. "מה הכתובת?" does NOT send the schedule image', async () => {
    const out = await runTurn({
      convId: '972521000007@s.whatsapp.net',
      phone: '972521000007',
      text: 'מה הכתובת?',
      msgId: 'sched_img_7',
    });
    assert.equal(out.sentImages.length, 0, 'Location-only query must NOT trigger schedule image');
    assert.ok(out.sentTexts.length >= 1);
  });

  await check('Image', '8. Two consecutive schedule messages are deduplicated to 1 image', async () => {
    const convId = '972521000008@s.whatsapp.net';
    const phone = '972521000008';
    const first = await runTurn({
      convId,
      phone,
      text: 'מה מערכת השעות?',
      msgId: 'sched_img_8a',
    });
    const second = await runTurn({
      convId,
      phone,
      text: 'איזה אימונים יש ביום שני?',
      msgId: 'sched_img_8b',
    });
    assert.equal(first.sentImages.length, 1);
    assert.equal(second.sentImages.length, 0, 'Rapid consecutive schedule message must be deduped');
  });

  await check('Image', '9. Image send failure logs error, sends honest notice, never claims sent, allows retry', async () => {
    const convId = '972521000009@s.whatsapp.net';
    const phone = '972521000009';
    const failed = await runTurn({
      convId,
      phone,
      text: 'תשלח לי מערכת שעות',
      msgId: 'sched_img_9_fail',
      failImage: true,
      failImageError: 'media_upload_timeout_503',
    });
    assert.equal(failed.sentImages.length, 0);
    assert.ok(
      failed.sentTexts.some((t) => t === scheduleImg.SCHEDULE_IMAGE_SEND_FAILURE_NOTICE),
      `Expected honest failure notice, got: ${JSON.stringify(failed.sentTexts)}`
    );
    const stateAfterFail = db.getConversationState(convId, phone);
    assert.equal(stateAfterFail.lastScheduleImageSentAt ?? null, null, 'Failure must NOT mark dedup timestamp');

    const logs = db.listActivityLogs({ limit: 20 });
    assert.ok(
      logs.some((l: { level: string; title: string }) => l.level === 'error' && l.title.includes('תמונת מערכת האימונים')),
      'Expected error activity log entry for image send failure'
    );

    // Retry immediately should succeed because failure did not lock dedup
    const retry = await runTurn({
      convId,
      phone,
      text: 'תשלח שוב את התמונה של המערכת',
      msgId: 'sched_img_9_retry',
    });
    assert.equal(retry.sentImages.length, 1);
  });

  await check('Image', '10. Explicit repeat request ("תשלח שוב את התמונה") re-sends image even inside cooldown', async () => {
    const convId = '972521000010@s.whatsapp.net';
    const phone = '972521000010';
    const first = await runTurn({
      convId,
      phone,
      text: 'אפשר מערכת שעות?',
      msgId: 'sched_img_10a',
    });
    assert.equal(first.sentImages.length, 1);

    const repeat = await runTurn({
      convId,
      phone,
      text: 'תשלח שוב את התמונה של המערכת',
      msgId: 'sched_img_10b',
    });
    assert.equal(repeat.sentImages.length, 1, 'Explicit repeat request must override dedup cooldown');
    const savedState = db.getConversationState(convId, phone);
    assert.equal(savedState.lastScheduleImageCount, 2);
  });

  await check('Image', '11. Manual takeover blocks automatic schedule image sending', async () => {
    const convId = '972521000011@s.whatsapp.net';
    const phone = '972521000011';
    db.upsertConversation({ id: convId, phone, contactName: 'ידני' });
    db.setConversationManualTakeover(convId, true);

    const out = await runTurn({
      convId,
      phone,
      text: 'אפשר תמונה של המערכת?',
      msgId: 'sched_img_11',
    });
    assert.equal(out.sentImages.length, 0, 'Manual takeover must block schedule image');
    assert.equal(out.sentTexts.length, 0, 'Manual takeover must block auto text reply');
    db.setConversationManualTakeover(convId, false);
  });

  await check('Image', '12. Original attached image file is untouched, exact SHA-256 & MIME detected', () => {
    assert.ok(fs.existsSync(originalFilePath), `Missing original file ${originalFilePath}`);
    const asset = scheduleImg.loadScheduleImageAsset({ bypassCache: true });
    assert.equal(asset.filePath, originalFilePath);
    assert.equal(asset.sizeBytes, originalFileBytes.length);
    assert.ok(asset.sizeBytes > 10_000, `Expected real image size, got ${asset.sizeBytes}`);
    assert.equal(asset.sha256, originalFileSha256);
    assert.equal(asset.mimetype, 'image/webp');
    assert.equal(Buffer.compare(asset.buffer, originalFileBytes), 0);

    // Also verify caption variety across turns
    const c1 = scheduleImg.pickScheduleImageCaption({ seed: 0, accompanyingTextReply: false });
    const c2 = scheduleImg.pickScheduleImageCaption({ seed: 1, accompanyingTextReply: false });
    assert.notEqual(c1, c2);
  });

  // Summary
  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== SUMMARY: ${passed}/${results.length} passed, ${failed} failed ===`);
  console.log(`Original image SHA-256: ${originalFileSha256} (${originalFileBytes.length} bytes)`);

  fs.rmSync(tempDir, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
  process.exit(1);
});
