import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-lifecycle-test-'));
process.env.DATA_DIR = tempDir;
process.env.GEMINI_API_KEY = '';
process.env.WHATSAPP_AUTO_START = 'false';

const lifecycle = await import('../server/customerLifecycle.ts');
const db = await import('../server/db.ts');

let passed = 0;
let failed = 0;
const failures: string[] = [];

async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
  } catch (err) {
    failed += 1;
    failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

try {
  // 1. Holidays CRUD + proactive send-time windows
  await check('addStudioHoliday/listStudioHolidays/removeStudioHoliday', () => {
    const added = lifecycle.addStudioHoliday('2027-05-11', 'יום העצמאות');
    assert.ok(added);
    assert.equal(added.dateYmd, '2027-05-11');
    const list = lifecycle.listStudioHolidays();
    assert.ok(list.includes('2027-05-11'));
    const removed = lifecycle.removeStudioHoliday('2027-05-11');
    assert.equal(removed, true);
    assert.equal(lifecycle.listStudioHolidays().includes('2027-05-11'), false);
  });

  await check('addStudioHoliday rejects invalid date format', () => {
    assert.equal(lifecycle.addStudioHoliday('not-a-date', 'בדיקה'), null);
  });

  await check('isAllowedProactiveSendTime respects quiet hours and Shabbat', () => {
    // Saturday 2027-01-02 12:00 UTC -> Shabbat in Israel
    const sat = lifecycle.isAllowedProactiveSendTime(new Date('2027-01-02T12:00:00Z'));
    assert.equal(sat.allowed, false);
    // Sunday 2027-01-03 09:00 UTC -> 11:00 Israel time (allowed)
    const sunMid = lifecycle.isAllowedProactiveSendTime(new Date('2027-01-03T09:00:00Z'));
    assert.equal(sunMid.allowed, true);
    // Sunday 2027-01-03 02:00 UTC -> 04:00 Israel time (quiet hours)
    const sunNight = lifecycle.isAllowedProactiveSendTime(new Date('2027-01-03T02:00:00Z'));
    assert.equal(sunNight.allowed, false);
    // Holiday date blocked
    lifecycle.addStudioHoliday('2027-01-04', 'חג בדיקה');
    const holiday = lifecycle.isAllowedProactiveSendTime(new Date('2027-01-04T09:00:00Z'));
    assert.equal(holiday.allowed, false);
    lifecycle.removeStudioHoliday('2027-01-04');
  });

  // 2. Cache upsert + verified_arbox provenance preservation + correction + delete
  await check('upsertLifecycleCache preserves verified_arbox source on prefs-only update', () => {
    const phone = lifecycle.upsertLifecycleCache({
      phone: '050-111-2233',
      arboxUserId: 'arx-100',
      verifiedName: 'דנה לוי',
      membershipType: 'מנוי חודשי',
      membershipStatus: 'active',
      membershipEndDate: '2027-03-01',
      source: 'verified_arbox',
    });
    assert.ok(phone.includes('972501112233'));

    lifecycle.applyCustomerDataCorrection({
      phone: '050-111-2233',
      communicationPrefs: ['whatsapp_only'],
    });
    const row = db.db
      .prepare('SELECT source, verified_name, communication_prefs_json FROM customer_lifecycle_cache WHERE normalized_phone = ?')
      .get(phone) as { source: string; verified_name: string; communication_prefs_json: string };
    assert.equal(row.source, 'verified_arbox');
    assert.equal(row.verified_name, 'דנה לוי');
    assert.ok(row.communication_prefs_json.includes('whatsapp_only'));
  });

  await check('deleteCustomerLifecycleCache removes cached profile cleanly', () => {
    lifecycle.upsertLifecycleCache({ phone: '050-222-3344', verifiedName: 'מחיקה טסט', source: 'customer_provided' });
    const res = lifecycle.deleteCustomerLifecycleCache('050-222-3344');
    assert.equal(res.deleted, true);
    const after = lifecycle.deleteCustomerLifecycleCache('050-222-3344');
    assert.equal(after.deleted, false);
  });

  // 3. Churn risk classification
  await check('classifyChurnRisk scores critical/high/medium/low accurately', () => {
    const high = lifecycle.classifyChurnRisk({
      hasCancellationRequest: true,
      hasPaymentIssue: true,
      hasCriticalOrRepeatedComplaints: false,
      hasUnresolvedServiceIssue: true,
      daysUntilMembershipEnd: 3,
      membershipExpired: false,
      daysSinceLastAttendance: 30,
      expressedDesireToLeave: true,
      openTicketsCount: 2,
    });
    assert.ok(high.level === 'manager_required' || high.level === 'high', `Expected manager_required/high, got ${high.level}`);
    assert.ok(high.reasons.length >= 2);

    const low = lifecycle.classifyChurnRisk({
      hasCancellationRequest: false,
      hasPaymentIssue: false,
      hasCriticalOrRepeatedComplaints: false,
      hasUnresolvedServiceIssue: false,
      daysUntilMembershipEnd: 120,
      membershipExpired: false,
      daysSinceLastAttendance: 2,
      expressedDesireToLeave: false,
      openTicketsCount: 0,
    });
    assert.equal(low.level, 'low');
  });

  // 4. Identity resolution
  await check('resolveUnifiedLifecycleIdentity classifies active member, punch card, and new prospect', () => {
    const active = lifecycle.resolveUnifiedLifecycleIdentity({
      isIdentifiedPhone: true,
      membershipStatus: 'active',
      membershipType: 'מנוי חודשי',
      daysUntilExpiry: 60,
    });
    assert.equal(active.identity, 'active_member');

    const punch = lifecycle.resolveUnifiedLifecycleIdentity({
      isIdentifiedPhone: true,
      membershipStatus: 'active',
      membershipType: 'כרטיסייה 10 כניסות',
      daysUntilExpiry: 60,
    });
    assert.equal(punch.identity, 'punch_card_member');

    const lead = lifecycle.resolveUnifiedLifecycleIdentity({
      isIdentifiedPhone: true,
      hasPriorConversation: false,
    });
    assert.equal(lead.identity, 'new_prospect');
  });

  // 5. Service ticket creation, deduplication, and updates
  await check('createServiceTicket deduplicates by dedupKey and updateServiceTicket updates status', () => {
    const first = lifecycle.createServiceTicket({
      customerPhone: '050-333-4455',
      customerName: 'רונית',
      category: 'payment_issue',
      subject: 'בדיקת חיוב כפול',
      description: 'טסט יחידה מבודד',
      dedupKey: 'dup-ticket-test-1',
      notifyManagers: false,
    });
    assert.equal(first.duplicate, false);
    assert.ok(first.ticket.ticketCode.startsWith('SRV-'));

    const second = lifecycle.createServiceTicket({
      customerPhone: '050-333-4455',
      customerName: 'רונית',
      category: 'payment_issue',
      subject: 'בדיקת חיוב כפול',
      dedupKey: 'dup-ticket-test-1',
      notifyManagers: false,
    });
    assert.equal(second.duplicate, true);
    assert.equal(second.ticket.id, first.ticket.id);

    const updated = lifecycle.updateServiceTicket(first.ticket.id, {
      status: 'resolved',
      note: 'טופל בבדיקה',
    });
    assert.ok(updated);
    assert.equal(updated.status, 'resolved');

    const fetched = lifecycle.getServiceTicketById(first.ticket.id);
    assert.ok(fetched);
    assert.equal(fetched.status, 'resolved');
    assert.ok(Array.isArray(fetched.events) && fetched.events.length >= 1);
  });

  // 6. Templates and onboarding drafts are preview-only / safe
  await check('listLifecycleTemplates and getOnboardingJourneyDrafts work safely', () => {
    const templates = lifecycle.listLifecycleTemplates();
    assert.ok(templates.length >= 1);
    for (const t of templates) {
      assert.equal(t.previewOnly, true);
    }
    const drafts = lifecycle.getOnboardingJourneyDrafts('נועה');
    assert.ok(drafts.length >= 1);
    assert.ok(drafts.some((d) => d.draftMessage.includes('נועה')));
  });

  // 7. previewClassAction is strictly read-only (liveWriteSupported === false)
  await check('previewClassAction never performs live Arbox writes', () => {
    const preview = lifecycle.previewClassAction({
      action: 'register',
      verifiedPhone: '050-111-2233',
      sessionTitleOrId: 'פילאטיס',
    });
    assert.equal(preview.liveWriteSupported, false);
    assert.ok(typeof preview.summary === 'string' && preview.summary.length > 0);
  });

  // 8. Analytics & snapshot work cleanly on temp DB
  await check('getLifecycleAnalyticsReport and getLifecycleCenterSnapshot succeed', () => {
    const report = lifecycle.getLifecycleAnalyticsReport();
    assert.ok(report && typeof report.totalServiceTicketsCount === 'number');
    assert.ok(typeof report.expiringMembersCount === 'number');
    const snapshot = lifecycle.getLifecycleCenterSnapshot();
    assert.ok(snapshot && Array.isArray(snapshot.profiles) && Array.isArray(snapshot.tickets));
  });

  console.log(`\n=== Customer Lifecycle Test Suite ===`);
  console.log(`Passed: ${passed}/${passed + failed}`);
  if (failures.length > 0) {
    console.error('Failures:');
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  }
} finally {
  try {
    db.db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
}
