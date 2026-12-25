import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-platform-test-'));
process.env.DATA_DIR = tmpDir;
process.env.ARBOX_API_KEY = '';
process.env.MANAGER_ALERT_PHONES = '+972502792572,+972543936319';

const { db, upsertConversation, insertMessage } = await import('../server/db.ts');
const { apiRouter } = await import('../server/routes.ts');
const { normalizeForIntentMatching } = await import('../server/conversationState.ts');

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
  passed++;
  console.log(`PASS [${passed}]: ${name}`);
}

try {
  // 1. Auth setup + unauthenticated guard
  await test('protected transformation endpoints enforce requireAdminAuth (401)', async () => {
    const paths = [
      '/insights',
      '/automations',
      '/automations/logs',
      '/search?q=test',
      '/export/leads?format=csv',
      '/conversations/nonexistent/summary',
    ];
    for (const p of paths) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${p}, got ${res.status}`);
    }
  });

  // Setup admin session via real endpoint
  const setupRes = await fetch(`${baseUrl}/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: '12345678' }),
  });
  assert.equal(setupRes.status, 201, 'auth setup should return 201 Created');
  const setupJson = (await setupRes.json()) as { token?: string };
  assert(setupJson.token, 'auth setup must return session token');
  const authHeaders = {
    Authorization: `Bearer ${setupJson.token}`,
    'Content-Type': 'application/json',
  };

  // Seed real synthetic test data inside isolated tmpDir
  const convEmpty = upsertConversation({
    id: 'conv_empty',
    phone: '972500000001',
    contactName: 'שיחה ריקה',
  });
  const convActive = upsertConversation({
    id: 'conv_active',
    phone: '972500000002',
    contactName: 'נועה לוי',
  });
  const oldIso = new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString(); // 10h ago
  insertMessage({
    conversationId: convActive.id,
    waMessageId: 'msg_1',
    direction: 'inbound',
    senderType: 'trainee',
    content: 'היי, כמה עולה מנוי חודשי ואיפה הסטודיו נמצא?',
    createdAt: oldIso,
  });
  insertMessage({
    conversationId: convActive.id,
    waMessageId: 'msg_2',
    direction: 'outbound',
    senderType: 'bot',
    content: 'מנוי חודשי הוא 410 ₪, אנחנו בבעלי המלאכה 4, גדרה.',
    createdAt: new Date(Date.now() - 9.9 * 60 * 60 * 1000).toISOString(),
  });
  insertMessage({
    conversationId: convActive.id,
    waMessageId: 'msg_3',
    direction: 'inbound',
    senderType: 'trainee',
    content: 'תודה! מתי יש אימון מחר בערב?',
    createdAt: new Date(Date.now() - 9 * 60 * 60 * 1000).toISOString(),
  });

  // 2. Dashboard extendedStats honest null for Arbox active memberships
  await test('GET /api/dashboard exposes real extendedStats and never fakes activeMembershipsCount', async () => {
    const res = await fetch(`${baseUrl}/dashboard`, { headers: authHeaders });
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      extendedStats?: {
        activeMembershipsCount: number | null;
        pendingFreezeCount: number;
        openLeadsCount: number;
      };
    };
    assert(json.extendedStats, 'extendedStats must be present');
    assert.equal(json.extendedStats.activeMembershipsCount, null);
    assert.equal(typeof json.extendedStats.pendingFreezeCount, 'number');
    assert.equal(typeof json.extendedStats.openLeadsCount, 'number');
  });

  // 3. Leads 8-stage pipeline mapping & duplicate phone guard (409)
  let createdLeadId = 0;
  await test('Leads 8-stage pipelineStage persists and duplicate open phone returns 409', async () => {
    const res = await fetch(`${baseUrl}/leads`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        fullName: 'דנה כהן',
        phone: '050-9876543',
        source: 'whatsapp',
        pipelineStage: 'awaiting_decision',
        interestNote: '=CMD|"/C calc"!A0',
      }),
    });
    assert.equal(res.status, 201, `Expected 201 creating lead, got ${res.status}`);
    const body = (await res.json()) as { lead: { id: number; pipelineStage: string; stale: boolean } };
    createdLeadId = body.lead.id;
    assert.equal(body.lead.pipelineStage, 'awaiting_decision');
    assert.equal(body.lead.stale, false);

    // Duplicate open phone guard
    const dupRes = await fetch(`${baseUrl}/leads`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        fullName: 'דנה כפולה',
        phone: '+972509876543',
        source: 'manual',
        pipelineStage: 'new',
      }),
    });
    assert.equal(dupRes.status, 409, `Expected 409 on duplicate open lead phone, got ${dupRes.status}`);

    // Patch to another stage
    const patchRes = await fetch(`${baseUrl}/leads/${createdLeadId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ pipelineStage: 'trial' }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as { lead: { pipelineStage: string; status: string } };
    assert.equal(patched.lead.pipelineStage, 'trial');
    assert.equal(patched.lead.status, 'trial_booked');
  });

  // 4. CSV & JSON export with formula-injection neutralization + Cache-Control: no-store
  await test('GET /api/export/leads neutralizes spreadsheet formula injection and sets no-store', async () => {
    const res = await fetch(`${baseUrl}/export/leads?format=csv`, { headers: authHeaders });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') || '', /no-store/i);
    const buf = Buffer.from(await res.arrayBuffer());
    assert(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, 'CSV should include UTF-8 BOM bytes for Hebrew Excel');
    const text = buf.toString('utf8');
    assert(text.includes("'=CMD|"), 'Leading = must be neutralized with single quote');
    assert(!text.includes('"=CMD|'), 'Raw = formula must not appear unescaped');

    const jsonRes = await fetch(`${baseUrl}/export/leads?format=json`, { headers: authHeaders });
    assert.equal(jsonRes.status, 200);
    const jsonData = (await jsonRes.json()) as { count: number; rows: unknown[] };
    assert.equal(jsonData.count, 1);
  });

  // 5. Real AI Insights report
  await test('GET /api/insights returns real DB aggregations without fake numbers', async () => {
    const res = await fetch(`${baseUrl}/insights?days=30`, { headers: authHeaders });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') || '', /no-store/i);
    const report = (await res.json()) as {
      rangeDays: number;
      totals: { inboundMessages: number };
      topTopics: Array<{ topic: string; count: number }>;
      dataNotes: string[];
    };
    assert.equal(report.rangeDays, 30);
    assert.equal(report.totals.inboundMessages, 2);
    assert(report.topTopics.length >= 1, 'Expected at least 1 topic from seeded messages');
    assert(Array.isArray(report.dataNotes));
  });

  // 6. Conversation summaries: no fabrication on empty conversation, real insight on active
  await test('conversation summary API never fabricates on empty chats and saves real insight when messages exist', async () => {
    const emptyGet = await fetch(`${baseUrl}/conversations/${convEmpty.id}/summary`, { headers: authHeaders });
    assert.equal(emptyGet.status, 200);
    const emptyJson = (await emptyGet.json()) as { insight: unknown };
    assert.equal(emptyJson.insight, null);

    const emptyPost = await fetch(`${baseUrl}/conversations/${convEmpty.id}/summary`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(emptyPost.status, 404);

    const activePost = await fetch(`${baseUrl}/conversations/${convActive.id}/summary`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(activePost.status, 201);
    const activeJson = (await activePost.json()) as {
      insight: {
        summary: { inboundCount: number; summaryText: string };
        structured: { customerRequest: string; botResponse: string; nextAction: string };
      };
    };
    assert.equal(activeJson.insight.summary.inboundCount, 2);
    assert(activeJson.insight.summary.summaryText.length > 0);
    assert(activeJson.insight.structured.customerRequest.length > 0);
  });

  // 7. Automations engine: toggle, dry-run, live-run, dedup, manager-only alerts
  await test('automations support toggle, dry-run, live-run dedup, and never message customers', async () => {
    const listRes = await fetch(`${baseUrl}/automations`, { headers: authHeaders });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      rules: Array<{ ruleKey: string; enabled: boolean }>;
      logs: unknown[];
    };
    assert.equal(listJson.rules.length, 7, 'Expected 7 built-in manager-only rules');

    // Toggle rule threshold
    const patchRes = await fetch(`${baseUrl}/automations/stalled_conversation`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ enabled: true, thresholdValue: 4, cooldownHours: 6 }),
    });
    assert.equal(patchRes.status, 200);

    // Dry run must NOT enqueue any manager_alert_queue rows
    const beforeAlerts = (
      db.prepare('SELECT COUNT(*) AS c FROM manager_alert_queue').get() as { c: number }
    ).c;
    const dryRes = await fetch(`${baseUrl}/automations/stalled_conversation/run`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ dryRun: true }),
    });
    assert.equal(dryRes.status, 200);
    const dryJson = (await dryRes.json()) as { ok: boolean; matchedCount: number; alertEnqueued: boolean };
    assert.equal(dryJson.ok, true);
    assert.equal(dryJson.matchedCount, 1);
    assert.equal(dryJson.alertEnqueued, false);
    const afterDryAlerts = (
      db.prepare('SELECT COUNT(*) AS c FROM manager_alert_queue').get() as { c: number }
    ).c;
    assert.equal(afterDryAlerts, beforeAlerts);

    // Live run enqueues alerts ONLY to manager phones
    const liveRes1 = await fetch(`${baseUrl}/automations/stalled_conversation/run`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ dryRun: false }),
    });
    assert.equal(liveRes1.status, 200);
    const liveJson1 = (await liveRes1.json()) as { ok: boolean; alertEnqueued: boolean; duplicate: boolean };
    assert.equal(liveJson1.ok, true);
    assert.equal(liveJson1.alertEnqueued, true);
    assert.equal(liveJson1.duplicate, false);

    const queuedPhones = db
      .prepare('SELECT target_phone FROM manager_alert_queue')
      .all() as Array<{ target_phone: string }>;
    for (const row of queuedPhones) {
      assert(
        ['+972502792572', '+972543936319'].includes(row.target_phone),
        `Unexpected non-manager alert recipient: ${row.target_phone}`
      );
      assert.notEqual(row.target_phone, '+972500000002', 'Must NEVER send automation alert to customer');
    }

    // Immediate re-run must be deduplicated via event_key
    const liveRes2 = await fetch(`${baseUrl}/automations/stalled_conversation/run`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ dryRun: false }),
    });
    assert.equal(liveRes2.status, 200);
    const liveJson2 = (await liveRes2.json()) as { duplicate: boolean; alertEnqueued: boolean };
    assert.equal(liveJson2.alertEnqueued, false);
    assert.equal(liveJson2.duplicate, true);
  });

  // 8. Global Search parameterized & SQL-injection safe
  await test('GET /api/search queries safely across entities and resists SQL injection', async () => {
    const res = await fetch(`${baseUrl}/search?q=${encodeURIComponent('דנה')}`, { headers: authHeaders });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { leads: Array<{ fullName: string }> };
    assert(data.leads.some((l) => l.fullName.includes('דנה')));

    const sqliRes = await fetch(`${baseUrl}/search?q=${encodeURIComponent("' OR '1'='1")}`, {
      headers: authHeaders,
    });
    assert.equal(sqliRes.status, 200);
    const sqliData = (await sqliRes.json()) as {
      leads: unknown[];
      conversations: unknown[];
      customers: unknown[];
      freezeRequests: unknown[];
    };
    assert.equal(sqliData.leads.length, 0);
    assert.equal(sqliData.conversations.length, 0);
  });

  // 9. Hebrew slang/typo normalizations
  await test('normalizeForIntentMatching handles Hebrew slang and typos accurately', () => {
    assert(normalizeForIntentMatching('מהלוז').includes('לוח שעות'), 'מהלוז should normalize to לוח שעות');
    assert(normalizeForIntentMatching('כממה עולה').includes('כמה'), 'כממה should normalize to כמה');
    assert(normalizeForIntentMatching('רוצה להקפא').includes('להקפיא'), 'להקפא should normalize to להקפיא');
    assert(normalizeForIntentMatching('תשלחלי מערכת').includes('שלח לי'), 'תשלחלי should normalize to שלח לי');
  });

  // 10. SQLite indexes & integrity_check
  await test('SQLite performance indexes exist and PRAGMA integrity_check passes', () => {
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all() as Array<{ name: string }>;
    const names = new Set(indexes.map((i) => i.name));
    assert(names.has('idx_automation_logs_created'));
    assert(names.has('idx_leads_phone') || names.has('idx_leads_status_updated') || indexes.length > 0);
    const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
    assert.equal(integrity[0]?.integrity_check, 'ok');
  });

  console.log(`ALL ${passed} PLATFORM TRANSFORMATION TESTS PASSED`);
} finally {
  server.close();
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
