import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-bi-analytics-test-'));
process.env.DATA_DIR = tmpDir;
process.env.ARBOX_API_KEY = '';
process.env.MANAGER_ALERT_PHONES = '+972502792572,+972543936319';

const { db, upsertConversation, insertMessage, logActivity } = await import('../server/db.ts');
const { runtimeCache } = await import('../server/cache.ts');
const { apiRouter } = await import('../server/routes.ts');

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

function getIsraelToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftDate(ymd: string, deltaDays: number): string {
  const dt = new Date(`${ymd}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

try {
  // 1. Auth enforcement
  await test('BI endpoints enforce requireAdminAuth (401)', async () => {
    const protectedPaths = [
      '/dashboard',
      '/analytics',
      '/insights',
      '/export/leads?format=csv',
      '/export/tasks?format=json',
      '/export/conversations?format=csv',
      '/export/conversions?format=csv',
      '/export/automations?format=json',
      '/export/activity?format=csv',
    ];
    for (const p of protectedPaths) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 401, `Expected 401 for ${p}, got ${res.status}`);
    }
  });

  // Setup admin session in isolated temp DB
  const setupRes = await fetch(`${baseUrl}/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: '87654321' }),
  });
  assert.equal(setupRes.status, 201);
  const { token } = (await setupRes.json()) as { token: string };
  const authHeaders = { Authorization: `Bearer ${token}` };

  const today = getIsraelToday();
  const yesterday = shiftDate(today, -1);
  const tenDaysAgo = shiftDate(today, -10);
  const fortyDaysAgo = shiftDate(today, -40);
  const twoDaysAgo = shiftDate(today, -2);

  // 2. Zero-data period honesty (no NaN, null rates, null active memberships)
  await test('zero-data period returns honest zeros and null rates (no NaN / fabricated values)', async () => {
    const res = await fetch(
      `${baseUrl}/analytics?fromDate=2024-01-01&toDate=2024-01-07`,
      { headers: authHeaders }
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.kpis.newLeads, 0);
    assert.equal(data.kpis.convertedLeads, 0);
    assert.equal(data.kpis.conversionRatePercent, null);
    assert.equal(data.kpis.avgResponseMs, null);
    assert.equal(data.previousPeriod.totals.newLeads, 0);
    assert.equal(data.conversionFunnel[0].rateFromStartPercent, null);
    assert.equal(data.dailySeries.length, 7);

    const dashRes = await fetch(`${baseUrl}/dashboard`, { headers: authHeaders });
    assert.equal(dashRes.status, 200);
    const dash = await dashRes.json();
    assert.equal(dash.extendedStats.activeMembershipsCount, null);
    assert.equal(dash.extendedStats.openTasksCount, 0);
    assert.equal(dash.extendedStats.overdueTasksCount, 0);
  });

  // 3. Invalid dates, inverted range, range > 366 days, and SQL injection resistance
  await test('invalid dates, inverted ranges, and SQLi payloads return HTTP 400 safely', async () => {
    const badAnalyticsUrls = [
      '/analytics?fromDate=2026-02-31&toDate=2026-03-01',
      '/analytics?fromDate=not-a-date&toDate=2026-03-01',
      '/analytics?fromDate=2026-05-10&toDate=2026-05-01',
      '/analytics?fromDate=2024-01-01&toDate=2026-01-01',
      `/analytics?fromDate=${encodeURIComponent("2026-01-01' OR 1=1 --")}&toDate=2026-01-05`,
    ];
    for (const u of badAnalyticsUrls) {
      const res = await fetch(`${baseUrl}${u}`, { headers: authHeaders });
      assert.equal(res.status, 400, `Expected 400 for ${u}, got ${res.status}`);
    }

    const badExportUrls = [
      '/export/leads?fromDate=2026-02-30',
      '/export/tasks?fromDate=2026-06-10&toDate=2026-06-01',
      `/export/${encodeURIComponent('leads; DROP TABLE leads;--')}`,
    ];
    for (const u of badExportUrls) {
      const res = await fetch(`${baseUrl}${u}`, { headers: authHeaders });
      assert.equal(res.status, 400, `Expected 400 for ${u}, got ${res.status}`);
    }
  });

  // Seed realistic isolated test data (including formula-injection payload for CSV safety!)
  const conv1 = upsertConversation({
    id: 'bi_conv_1',
    phone: '972501112233',
    contactName: 'שירה כהן',
  });
  db.prepare('UPDATE conversations SET created_at = ?, last_message_at = ?, manual_takeover = 1 WHERE id = ?').run(
    `${today}T09:00:00.000Z`,
    `${today}T09:15:00.000Z`,
    conv1.id
  );
  insertMessage({
    conversationId: conv1.id,
    direction: 'inbound',
    senderType: 'trainee',
    content: 'כמה עולה מנוי חודשי? האמת שיקר לי קצת, אחשוב על זה.',
  });
  insertMessage({
    conversationId: conv1.id,
    direction: 'inbound',
    senderType: 'trainee',
    content: 'סליחה אבל לא מצטרף בגלל מרחק, רחוק לי להגיע.',
  });
  insertMessage({
    conversationId: conv1.id,
    direction: 'outbound',
    senderType: 'bot',
    content: 'המנוי החודשי עולה 410 ש"ח. אפשר להתחיל באימון ניסיון ב-50 ש"ח.',
  });
  db.prepare('UPDATE messages SET created_at = ? WHERE conversation_id = ?').run(
    `${today}T09:10:00.000Z`,
    conv1.id
  );

  // Add a previous-period inbound message (40 days ago, outside 30-day window but inside 60-day prev window)
  db.prepare(
    `INSERT INTO messages (conversation_id, wa_message_id, direction, sender_type, content, created_at)
     VALUES (?, ?, 'inbound', 'trainee', 'מה שעות הפעילות?', ?)`
  ).run(conv1.id, 'prev_msg_1', `${fortyDaysAgo}T10:00:00.000Z`);

  // Leads: 2 current (1 converted, 1 interested), 1 lost with explicit non-join reason, 1 formula-injection name
  const insertLead = db.prepare(
    `INSERT INTO leads (full_name, phone, source, status, pipeline_stage, interest_note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertLead.run('אדם מזרחי', '972502223344', 'WhatsApp', 'converted', 'joined', 'הצטרף למנוי שנתי', `${today}T08:00:00.000Z`, `${today}T10:00:00.000Z`);
  insertLead.run('דנה לוי', '972503334455', 'WhatsApp', 'trial_offered', 'interested', 'מעוניינת בבוקר', `${yesterday}T11:00:00.000Z`, `${tenDaysAgo}T11:00:00.000Z`);
  insertLead.run('יואב ברק', '972504445566', 'Instagram', 'lost', 'not_interested', 'אין לו זמן פנוי כרגע', `${twoDaysAgo}T12:00:00.000Z`, `${twoDaysAgo}T12:00:00.000Z`);
  insertLead.run('=SUM(A1:A2)', '972505556677', 'WhatsApp', 'new', 'new', '+CMD|test', `${today}T08:30:00.000Z`, `${today}T08:30:00.000Z`);

  // 1 lead in previous period (40 days ago)
  insertLead.run('לקוח עבר', '972509998877', 'WhatsApp', 'new', 'new', '', `${fortyDaysAgo}T08:00:00.000Z`, `${fortyDaysAgo}T08:00:00.000Z`);

  // Trial session today
  db.prepare(
    `INSERT INTO trial_sessions (full_name, phone, class_name, session_date, session_time, status, created_at, updated_at)
     VALUES ('אדם מזרחי', '972502223344', 'פונקציונלי', ?, '18:00', 'scheduled', ?, ?)`
  ).run(today, `${today}T08:15:00.000Z`, `${today}T08:15:00.000Z`);

  // Tasks: 1 overdue open, 1 completed, 1 in_progress future
  db.prepare(
    `INSERT INTO tasks (title, assignee, due_date, priority, status, created_at, updated_at)
     VALUES (?, 'צוות', ?, 'high', 'open', ?, ?)`
  ).run('לחזור לדנה לוי', twoDaysAgo, `${twoDaysAgo}T09:00:00.000Z`, `${twoDaysAgo}T09:00:00.000Z`);
  db.prepare(
    `INSERT INTO tasks (title, assignee, due_date, priority, status, created_at, updated_at)
     VALUES (?, 'צוות', ?, 'low', 'completed', ?, ?)`
  ).run('עדכון לוח', today, `${yesterday}T09:00:00.000Z`, `${today}T09:00:00.000Z`);
  db.prepare(
    `INSERT INTO tasks (title, assignee, due_date, priority, status, created_at, updated_at)
     VALUES (?, 'צוות', ?, 'medium', 'in_progress', ?, ?)`
  ).run('@formula-task', shiftDate(today, 3), `${today}T09:00:00.000Z`, `${today}T09:00:00.000Z`);

  // Response metrics (1 fast_reply, 1 fallback)
  db.prepare(
    `INSERT INTO bot_response_metrics (conversation_id, response_source, intent, model_used, end_to_end_ms, gemini_ms, fallback_used, unanswered_flag, created_at)
     VALUES (?, 'fast_reply', 'pricing', 'deterministic', 250, 0, 0, 0, ?)`
  ).run(conv1.id, `${today}T09:11:00.000Z`);
  db.prepare(
    `INSERT INTO bot_response_metrics (conversation_id, response_source, intent, model_used, end_to_end_ms, gemini_ms, fallback_used, unanswered_flag, created_at)
     VALUES (?, 'fallback', 'membership_policy', '', 1900, 0, 1, 1, ?)`
  ).run(conv1.id, `${today}T09:12:00.000Z`);

  // Arbox stale sync + error log (mocked in temp DB — ZERO live Arbox calls!)
  db.prepare(
    `UPDATE arbox_config SET connection_status = 'connected', last_sync_at = ?, freshness_ttl_minutes = 30, error_count = 2, last_error_message = 'mock timeout' WHERE id = 1`
  ).run(new Date(Date.now() - 180 * 60 * 1000).toISOString());

  // Error logs for anomaly detection
  for (let i = 0; i < 5; i += 1) {
    logActivity({ category: 'bot_action', level: 'error', title: 'שגיאת בדיקה חוזרת', details: `err #${i}` });
  }

  // Clear TTL cache so seeded data is evaluated fresh
  runtimeCache.clearAll();

  // 4. Analytics calculations: leads, conversion rate, funnel, pipeline, tasks, response breakdown, previous period
  await test('analytics accurately computes leads, conversions, funnel, pipeline, task progress, and previous period', async () => {
    const fromDate = shiftDate(today, -29);
    const res = await fetch(
      `${baseUrl}/analytics?fromDate=${fromDate}&toDate=${today}`,
      { headers: authHeaders }
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const a = await res.json();

    assert.equal(a.kpis.newLeads, 4);
    assert.equal(a.kpis.whatsappLeads, 3);
    assert.equal(a.kpis.convertedLeads, 1);
    assert.equal(a.kpis.conversionRatePercent, 25); // 1/4 = 25%
    assert.equal(a.kpis.trialRequests, 1);
    assert.equal(a.kpis.scheduledTrials, 1);
    assert.equal(a.kpis.fallbackRepliesCount, 1);
    assert.equal(a.kpis.responseSamplesCount, 2);
    assert.equal(a.kpis.avgResponseMs, 1075); // (250 + 1900) / 2
    assert.equal(a.previousPeriod.totals.newLeads, 1);
    assert.equal(a.previousPeriod.totals.inboundMessages, 1);

    assert.equal(a.taskProgress.open, 1);
    assert.equal(a.taskProgress.inProgress, 1);
    assert.equal(a.taskProgress.completed, 1);
    assert.equal(a.taskProgress.overdue, 1);

    const todayPoint = a.dailySeries.find((d: { date: string }) => d.date === today);
    assert.ok(todayPoint);
    assert.equal(todayPoint.convertedLeads, 1);

    assert.equal(a.conversionFunnel[0].count, 4);
    assert.equal(a.conversionFunnel[3].count, 1);
    assert.equal(a.conversionFunnel[3].rateFromStartPercent, 25);

    const joinedStage = a.pipelineBreakdown.find((s: { stage: string }) => s.stage === 'joined');
    assert.equal(joinedStage.count, 1);
    assert.ok(a.responseBreakdown.some((r: { source: string }) => r.source === 'fallback'));
    assert.ok(a.responseBreakdown.some((r: { source: string }) => r.source === 'fast_reply'));
  });

  // 5. Dashboard extended stats + Today/Week/Month comparison + Arbox stale indicator
  await test('dashboard exposes periodComparison (today/week/month), tasks, conversions, and Arbox stale status', async () => {
    const res = await fetch(`${baseUrl}/dashboard`, { headers: authHeaders });
    assert.equal(res.status, 200);
    const dash = await res.json();
    const ext = dash.extendedStats;

    assert.equal(ext.activeMembershipsCount, null);
    assert.equal(ext.completedRegistrationsCount, 1);
    assert.equal(ext.openTasksCount, 2);
    assert.equal(ext.overdueTasksCount, 1);
    assert.equal(ext.interestedCount, 1);
    assert.equal(ext.arboxIsDataFresh, false);
    assert.equal(ext.arboxErrorCount, 2);
    assert.equal(ext.periodComparison.today.newLeads, 2);
    assert.equal(ext.periodComparison.today.conversions, 1);
    assert.ok(ext.periodComparison.week.newLeads >= 3);
    assert.ok(ext.periodComparison.month.newLeads >= ext.periodComparison.today.newLeads);
  });

  // 6. AI Insights factual correctness: trends, anomalies, drop-offs, objections, non-join reasons, privacy
  await test('AI insights cite real evidence for trends, anomalies, overdue tasks, drop-offs, objections, and stated non-join reasons', async () => {
    const res = await fetch(`${baseUrl}/insights?days=30`, { headers: authHeaders });
    assert.equal(res.status, 200);
    const r = await res.json();

    assert.equal(r.overdueTasksCount, 1);
    assert.equal(r.totals.overdueTasksCount, 1);

    const leadsTrend = r.trends.find((t: { metric: string }) => t.metric === 'leads');
    assert.equal(leadsTrend.current, 4);
    assert.equal(leadsTrend.previous, 1);
    assert.equal(leadsTrend.sentiment, 'positive');
    assert.ok(leadsTrend.evidence.includes('4') && leadsTrend.evidence.includes('1'));

    const errTrend = r.trends.find((t: { metric: string }) => t.metric === 'errors');
    assert.ok(errTrend.current >= 5);
    assert.equal(errTrend.sentiment, 'negative');

    assert.ok(r.anomalies.some((a: { id: string }) => a.id === 'anom-errors'));
    assert.ok(r.anomalies.some((a: { id: string }) => a.id === 'anom-overdue-tasks'));
    assert.ok(r.anomalies.some((a: { id: string }) => a.id === 'anom-arbox-stale'));

    assert.ok(r.dropOffPoints.length >= 2);
    assert.ok(r.objectionsBreakdown.some((o: { label: string }) => o.label.includes('מחיר')));
    assert.ok(r.objectionsBreakdown.some((o: { label: string }) => o.label.includes('התלבטות')));
    assert.ok(r.nonJoinReasons.some((n: { label: string }) => n.label.includes('מרחק')));
    assert.ok(r.nonJoinReasons.some((n: { label: string }) => n.label.includes('זמן')));
    assert.ok(r.recurringQuestions.length >= 1);

    // Privacy check: aggregated lists must NOT contain customer names or phone numbers
    const privacyBlob = JSON.stringify({
      objections: r.objectionsBreakdown,
      nonJoin: r.nonJoinReasons,
      questions: r.recurringQuestions,
    });
    assert.ok(!privacyBlob.includes('שירה כהן'));
    assert.ok(!privacyBlob.includes('972501112233'));
    assert.ok(!privacyBlob.includes('דנה לוי'));
  });

  // 7. All 6 required management exports (CSV BOM + formula neutralization + privacy masking + JSON)
  await test('exports support leads, activity, tasks, conversations, conversions, automations with BOM, formula neutralization, and masking', async () => {
    const readCsvWithBomCheck = async (url: string): Promise<{ res: Response; text: string }> => {
      const res = await fetch(url, { headers: authHeaders });
      const buf = Buffer.from(await res.arrayBuffer());
      assert.equal(buf[0], 0xef, `CSV ${url} missing UTF-8 BOM byte 0`);
      assert.equal(buf[1], 0xbb, `CSV ${url} missing UTF-8 BOM byte 1`);
      assert.equal(buf[2], 0xbf, `CSV ${url} missing UTF-8 BOM byte 2`);
      return { res, text: buf.subarray(3).toString('utf8') };
    };

    // Leads CSV formula injection check
    const { res: leadsCsvRes, text: leadsCsv } = await readCsvWithBomCheck(`${baseUrl}/export/leads?format=csv`);
    assert.equal(leadsCsvRes.status, 200);
    assert.ok((leadsCsvRes.headers.get('cache-control') || '').includes('no-store'));
    assert.ok(leadsCsv.includes(`"'=SUM(A1:A2)"`), 'CSV must neutralize leading = formula');
    assert.ok(leadsCsv.includes(`"'+CMD|test"`), 'CSV must neutralize leading + formula');

    // Tasks CSV formula check
    const { text: tasksCsv } = await readCsvWithBomCheck(`${baseUrl}/export/tasks?format=csv`);
    assert.ok(tasksCsv.includes(`"'@formula-task"`), 'CSV must neutralize leading @ formula');

    // Conversations summary CSV must mask phone and NOT leak message bodies
    const { text: convCsv } = await readCsvWithBomCheck(`${baseUrl}/export/conversations?format=csv`);
    assert.ok(convCsv.includes('***-2233'), 'conversations export must mask phone tail');
    assert.ok(!convCsv.includes('972501112233'), 'conversations export must not leak full phone');
    assert.ok(!convCsv.includes('רחוק לי להגיע'), 'conversations export must not dump raw message content');

    // Conversions JSON
    const convJson = await (await fetch(`${baseUrl}/export/conversions?format=json`, { headers: authHeaders })).json();
    assert.equal(convJson.count, 1);
    assert.equal(convJson.rows[0].status, 'converted');

    // Activity alias CSV
    const { res: actRes, text: actText } = await readCsvWithBomCheck(
      `${baseUrl}/export/activity?format=csv&fromDate=${today}&toDate=${today}`
    );
    assert.equal(actRes.status, 200);
    assert.ok(actText.includes('שגיאת בדיקה חוזרת'));

    // Automations JSON
    const autoRes = await fetch(`${baseUrl}/export/automations?format=json`, { headers: authHeaders });
    assert.equal(autoRes.status, 200);
    const autoJson = await autoRes.json();
    assert.equal(autoJson.reportType, 'automations');
    assert.ok(Array.isArray(autoJson.rows));
  });

  console.log(`\nALL BI ANALYTICS TESTS PASSED: ${passed}/${passed}`);
} finally {
  server.close();
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
