import { runtimeCache } from './cache.ts';
import { db } from './db.ts';
import { getLatestSummaryForConversation, saveConversationSummaryRecord } from './alertsDb.ts';
import { formatInternationalPhoneE164 } from './phone.ts';
import type {
  AiInsightAggregatedPattern,
  AiInsightAnomaly,
  AiInsightDropOffPoint,
  AiInsightsConversationFlag,
  AiInsightsErrorGroup,
  AiInsightsLeadAlert,
  AiInsightsRecommendation,
  AiInsightsReport,
  AiInsightsTopicMetric,
  AiInsightTrend,
  AnalyticsHourlyPoint,
  LeadPipelineStage,
  LeadStatus,
  StructuredConversationInsight,
} from '../shared/types.ts';

function sanitizeText(raw: string | null | undefined, maxLen = 220): string {
  if (!raw) return '';
  return raw
    .replace(/(?:AIza|sk-|Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '[REDACTED]')
    .replace(/(?:api[_-]?key|token|secret|password)\s*[:=]\s*[^\s,;]+/gi, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function classifyTopic(content: string): string {
  const text = content.trim();
  if (/מחיר|עלות|מנוי|כרטיסיי|חודשי|תלת|שנתי|כמה\s*עולה|₪/.test(text)) return 'מחירים ומנויים';
  if (/הקפאה|להקפיא|חזרה\s*מהקפאה|החזרת\s*מנוי/.test(text)) return 'הקפאות והחזרות';
  if (/ניסיון|נסיון|להתנסות|לקבוע|להתחיל|להירשם/.test(text)) return 'אימון ניסיון והרשמה';
  if (/מערכת|שעות|לוז|לו״ז|איזה\s*אימון|מתי\s*יש|יום\s*(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)/.test(text)) {
    return 'מערכת שעות ואימונים';
  }
  if (/כתובת|איפה|מיקום|ניווט|איך\s*מגיעים|גדרה|חניה/.test(text)) return 'מיקום וניווט';
  if (/נציג|אנושי|מאמן|מנהל|לדבר\s*עם/.test(text)) return 'בקשה לנציג אנושי';
  if (/מקומות|פנויים|רשומים|עמוס|תפוסה|arbox/i.test(text)) return 'תפוסה ומקומות פנויים';
  if (/ביטול|לבטל|החזר|זיכוי|חשבונית|חיוב|תשלום/.test(text)) return 'חיוב וביטולים';
  if (/פציעה|כאב|כואב|גב|ברך|רפואי|הריון/.test(text)) return 'בריאות ומגבלות';
  if (/^(היי|שלום|אהלן|בוקר\s*טוב|ערב\s*טוב|תודה|אוקיי|סבבה)/.test(text)) return 'פתיחת שיחה / ברכה';
  return 'שאלות כלליות';
}

const HEBREW_DAY_LABELS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

function getIsraelHourAndDay(iso: string): { hour: number; dayOfWeek: number } | null {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'short',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(dt);
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    hour: Number(hourStr) % 24,
    dayOfWeek: weekdayMap[weekdayStr] ?? 0,
  };
}

function defaultPipelineStageFromStatus(status: LeadStatus): LeadPipelineStage {
  switch (status) {
    case 'new':
      return 'new';
    case 'contacted':
      return 'in_conversation';
    case 'trial_offered':
      return 'interested';
    case 'trial_booked':
      return 'trial';
    case 'converted':
      return 'joined';
    case 'lost':
      return 'not_interested';
    default:
      return 'new';
  }
}

function tableExists(name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
}

const PIPELINE_STAGE_LABELS: Record<LeadPipelineStage, string> = {
  new: 'ליד חדש',
  in_conversation: 'בשיחה',
  interested: 'מתעניין',
  awaiting_reply: 'ממתין למענה',
  trial: 'אימון ניסיון',
  awaiting_decision: 'ממתין להחלטה',
  joined: 'הצטרף',
  not_interested: 'לא מעוניין',
};

const OBJECTION_PATTERNS: Array<{ label: string; regex: RegExp; note: string }> = [
  {
    label: 'מחיר ועלות',
    regex: /יקר|מחיר\s*גבוה|לא\s*בתקציב|הנחה|מבצע|יותר\s*מדי\s*כסף|כמה\s*זה\s*עולה\s*לשנה|תשלום\s*חד\s*פעמי/,
    note: 'מומלץ להדגיש את הערך המוסף ואת האפשרות לאימון ניסיון (50 ₪).',
  },
  {
    label: 'זמן ועומס לוח זמנים',
    regex: /אין\s*לי\s*זמן|עמוס|עמוסה|שעות\s*לא\s*נוחות|עובד\s*עד\s*מאוחר|עובדת\s*עד\s*מאוחר|אין\s*זמן/,
    note: 'מומלץ להציג שעות בוקר/ערב אלטרנטיביות מתוך מערכת השעות.',
  },
  {
    label: 'התלבטות / דחיית החלטה',
    regex: /אחשוב\s*על\s*זה|אחשוב|צריך\s*לחשוב|צריכה\s*לחשוב|אתייעץ|בודק|בודקת|אחזור\s*אליכם|עוד\s*מעט|אולי\s*בהמשך/,
    note: 'כדאי להציע שיחת מעקב מנומסת או לתאם אימון היכרות ללא התחייבות ארוכה.',
  },
  {
    label: 'חשש מהתחלה / כושר גופני',
    regex: /פעם\s*ראשונה|מתחיל|מתחילה|לא\s*בכושר|קשה\s*לי|מפחד|מפחדת|לא\s*התאמנתי\s*הרבה\s*זמן/,
    note: 'מומלץ להרגיע שאימונים מותאמים לרמות שונות עם ליווי מאמנים.',
  },
  {
    label: 'מרחק / הגעה וחניה',
    regex: /רחוק|מרחק|חניה|תחבורה|אין\s*איך\s*להגיע|אוטובוס|פקקים/,
    note: 'מומלץ לציין כתובת מדויקת, קישור Waze ומידע על הגעה נוחה.',
  },
];

const NON_JOIN_REASON_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'שיקול תקציבי / מחיר (צוין ע״י הלקוח)', regex: /יקר|תקציב|כסף|לא\s*יכול\s*להרשות|לא\s*יכולה\s*להרשות/ },
  { label: 'חוסר זמן / לוח זמנים (צוין ע״י הלקוח)', regex: /אין\s*(?:לי|לו|לה|לנו|זמן)?\s*זמן|לוז\s*צפוף|לו״ז\s*צפוף|עמוס|שעות\s*לא\s*מתאימות/ },
  { label: 'מרחק גיאוגרפי (צוין ע״י הלקוח)', regex: /רחוק\s*לי|מרחק|עברתי\s*דירה|לא\s*באזור/ },
  { label: 'סיבה בריאותית / פציעה (צוינה ע״י הלקוח)', regex: /פציעה|כאב|כואב|גב|ברך|רפואי|ניתוח|הריון/ },
  { label: 'בודק/ת אפשרויות אחרות (צוין ע״י הלקוח)', regex: /מקום\s*אחר|סטודיו\s*אחר|מכון\s*אחר|כבר\s*נרשמתי|מנוי\s*פעיל/ },
];

const QUESTION_CLUSTER_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'מה המחירים ואפשרויות המנוי?', regex: /מחיר|עולה|עלות|מנוי|כרטיסי/ },
  { label: 'איך קובעים אימון ניסיון?', regex: /ניסיון|נסיון|להתנסות|לקבוע\s*אימון/ },
  { label: 'מה שעות הפעילות ומערכת השיעורים?', regex: /מערכת|שעות|לוז|לו״ז|מתי\s*יש|באיזה\s*שעה/ },
  { label: 'איפה הסטודיו ממוקם ואיך מגיעים?', regex: /איפה|כתובת|מיקום|חניה|להגיע/ },
  { label: 'האם יש מקומות פנויים בשיעור?', regex: /מקומות|פנויים|תפוסה|עמוס/ },
  { label: 'איך מבצעים הקפאה או חזרה מהקפאה?', regex: /הקפאה|להקפיא|חזרה\s*מהקפאה|לבטל\s*הקפאה/ },
  { label: 'האם האימונים מתאימים למתחילים / פציעות?', regex: /מתחיל|מתחילה|רמה|פציעה|כאב|גב|ברך/ },
  { label: 'אפשר לדבר עם נציג / מאמן?', regex: /נציג|אנושי|מאמן|מנהל|טלפון|לחזור\s*אלי/ },
];

function buildTrend(
  metric: string,
  label: string,
  current: number,
  previous: number,
  higherIsBetter: boolean
): AiInsightTrend {
  const delta = current - previous;
  const deltaPercent = previous > 0 ? Math.round((delta / previous) * 100) : null;
  let sentiment: 'positive' | 'negative' | 'neutral' = 'neutral';
  if (delta > 0) sentiment = higherIsBetter ? 'positive' : 'negative';
  else if (delta < 0) sentiment = higherIsBetter ? 'negative' : 'positive';
  const pctLabel = deltaPercent !== null ? ` (${deltaPercent > 0 ? '+' : ''}${deltaPercent}%)` : previous === 0 && current > 0 ? ' (ללא בסיס קודם)' : '';
  return {
    metric,
    label,
    current,
    previous,
    delta,
    deltaPercent,
    sentiment,
    evidence: `${current} בטווח הנוכחי לעומת ${previous} בטווח הקודם${pctLabel}`,
  };
}

function getIsraelTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * Pure read-only real-data analytics & business insights engine.
 * NEVER fabricates numbers, NEVER mutates memberships or business state.
 */
export function getAiInsightsReport(rawDays = 30): AiInsightsReport {
  const rangeDays = Math.min(Math.max(Math.round(Number(rawDays) || 30), 7), 180);
  const cacheKey = `insights:${rangeDays}:${getIsraelTodayYmd()}`;

  return runtimeCache.getTimed(cacheKey, 20_000, () => {
    const nowMs = Date.now();
    const spanMs = rangeDays * 24 * 60 * 60 * 1000;
    const sinceIso = new Date(nowMs - spanMs).toISOString();
    const prevSinceIso = new Date(nowMs - spanMs * 2).toISOString();
    const todayYmd = getIsraelTodayYmd();

    const messages = db
      .prepare(
        `SELECT conversation_id, direction, sender_type, content, created_at
         FROM messages
         WHERE created_at >= ?
         ORDER BY created_at DESC
         LIMIT 10000`
      )
      .all(sinceIso) as Array<{
      conversation_id: string;
      direction: 'inbound' | 'outbound';
      sender_type: string;
      content: string;
      created_at: string;
    }>;

    const prevInboundRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM messages
         WHERE direction = 'inbound' AND created_at >= ? AND created_at < ?`
      )
      .get(prevSinceIso, sinceIso) as { cnt: number };
    const prevInboundCount = prevInboundRow?.cnt ?? 0;

  const conversations = db
    .prepare(
      `SELECT c.id, c.contact_name, c.phone, c.manual_takeover, c.last_message_at,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c
       ORDER BY c.last_message_at DESC
       LIMIT 500`
    )
    .all() as Array<{
    id: string;
    contact_name: string;
    phone: string;
    manual_takeover: number;
    last_message_at: string | null;
    message_count: number;
  }>;

  const inboundMessages = messages.filter((m) => m.direction === 'inbound');
  const outboundMessages = messages.filter((m) => m.direction === 'outbound');

  const topicMap = new Map<string, number>();
  const hourlyCounts = new Array<number>(24).fill(0);
  const dayCounts = new Array<number>(7).fill(0);
  const complaintConvIds = new Set<string>();
  const objectionCounts = new Map<string, number>();
  const nonJoinCounts = new Map<string, number>();
  const questionClusterCounts = new Map<string, number>();

  for (const m of inboundMessages) {
    const content = m.content || '';
    const topic = classifyTopic(content);
    topicMap.set(topic, (topicMap.get(topic) ?? 0) + 1);
    const hd = getIsraelHourAndDay(m.created_at);
    if (hd) {
      hourlyCounts[hd.hour] += 1;
      dayCounts[hd.dayOfWeek] += 1;
    }
    if (/לא\s+ענית|לא\s+הבנת|לא\s+קשור|מעצבן|גרוע|אף\s+אחד\s+לא\s+עונה|חוצפה|תלונה/.test(content)) {
      complaintConvIds.add(m.conversation_id);
    }
    // Privacy-preserving aggregated patterns (no names, no phones, no raw quotes stored)
    for (const obj of OBJECTION_PATTERNS) {
      if (obj.regex.test(content)) {
        objectionCounts.set(obj.label, (objectionCounts.get(obj.label) ?? 0) + 1);
      }
    }
    if (/לא\s+מעוניי|לא\s+מצטר|לא\s+נרשמ|מוותר|לא\s+מתאים|לא\s+רלוונטי|אולי\s+פעם\s+אחרת/.test(content)) {
      for (const reason of NON_JOIN_REASON_PATTERNS) {
        if (reason.regex.test(content)) {
          nonJoinCounts.set(reason.label, (nonJoinCounts.get(reason.label) ?? 0) + 1);
        }
      }
    }
    const looksLikeQuestion =
      /[?？]/.test(content) || /^(מה|מתי|איפה|כמה|האם|אפשר|איך|יש\s+)/.test(content.trim());
    if (looksLikeQuestion) {
      for (const q of QUESTION_CLUSTER_PATTERNS) {
        if (q.regex.test(content)) {
          questionClusterCounts.set(q.label, (questionClusterCounts.get(q.label) ?? 0) + 1);
          break;
        }
      }
    }
  }

  const totalInbound = inboundMessages.length;
  const topTopics: AiInsightsTopicMetric[] = Array.from(topicMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([topic, count]) => ({
      topic,
      count,
      sharePercent: totalInbound > 0 ? Math.round((count / totalInbound) * 100) : 0,
    }));

  const peakHours: AnalyticsHourlyPoint[] = hourlyCounts.map((inboundCount, hour) => ({
    hour,
    inboundCount,
  }));

  let peakHour: { hour: number; count: number } | null = null;
  for (let h = 0; h < 24; h += 1) {
    if (hourlyCounts[h] > 0 && (!peakHour || hourlyCounts[h] > peakHour.count)) {
      peakHour = { hour: h, count: hourlyCounts[h] };
    }
  }

  let peakDay: { label: string; count: number } | null = null;
  for (let d = 0; d < 7; d += 1) {
    if (dayCounts[d] > 0 && (!peakDay || dayCounts[d] > peakDay.count)) {
      peakDay = { label: HEBREW_DAY_LABELS[d], count: dayCounts[d] };
    }
  }

  // Weak / fallback topics from bot_response_metrics
  let fallbackCount = 0;
  const weakTopicMap = new Map<string, number>();
  if (tableExists('bot_response_metrics')) {
    const metricRows = db
      .prepare(
        `SELECT intent, response_source, fallback_used, unanswered_flag
         FROM bot_response_metrics
         WHERE created_at >= ? AND (fallback_used = 1 OR unanswered_flag = 1)`
      )
      .all(sinceIso) as Array<{
      intent: string;
      response_source: string;
      fallback_used: number;
      unanswered_flag: number;
    }>;
    fallbackCount = metricRows.length;
    for (const r of metricRows) {
      const label = sanitizeText(r.intent || r.response_source || 'ללא סיווג', 80);
      weakTopicMap.set(label, (weakTopicMap.get(label) ?? 0) + 1);
    }
  }

  const weakTopics = Array.from(weakTopicMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([topic, count]) => ({
      topic,
      count,
      note: 'הופעל מענה גיבוי או סומן ללא מענה מלא — מומלץ לחזק את בסיס הידע.',
    }));

  // Leads needing attention + drop-off points + period lead/conversion counts
  let totalLeads = 0;
  let staleLeads = 0;
  let currentLeadsCount = 0;
  let prevLeadsCount = 0;
  let currentConvertedCount = 0;
  let prevConvertedCount = 0;
  const openStageCounts = new Map<LeadPipelineStage, number>();
  const leadsNeedingAttention: AiInsightsLeadAlert[] = [];
  if (tableExists('leads')) {
    const cols = db.prepare('PRAGMA table_info(leads)').all() as Array<{ name: string }>;
    const hasPipelineStage = cols.some((c) => c.name === 'pipeline_stage');
    const selectSql = hasPipelineStage
      ? 'SELECT id, full_name, phone, status, pipeline_stage, interest_note, created_at, updated_at FROM leads ORDER BY updated_at ASC LIMIT 500'
      : 'SELECT id, full_name, phone, status, NULL AS pipeline_stage, interest_note, created_at, updated_at FROM leads ORDER BY updated_at ASC LIMIT 500';
    const leadRows = db.prepare(selectSql).all() as Array<{
      id: number;
      full_name: string;
      phone: string;
      status: LeadStatus;
      pipeline_stage: string | null;
      interest_note: string | null;
      created_at: string;
      updated_at: string;
    }>;
    totalLeads = leadRows.length;
    for (const l of leadRows) {
      if (l.created_at >= sinceIso) {
        currentLeadsCount += 1;
        if (l.status === 'converted') currentConvertedCount += 1;
      } else if (l.created_at >= prevSinceIso && l.created_at < sinceIso) {
        prevLeadsCount += 1;
        if (l.status === 'converted') prevConvertedCount += 1;
      }
      // Capture stated non-join reasons from lost lead notes (aggregated, privacy-safe)
      if (l.status === 'lost' && l.interest_note) {
        for (const reason of NON_JOIN_REASON_PATTERNS) {
          if (reason.regex.test(l.interest_note)) {
            nonJoinCounts.set(reason.label, (nonJoinCounts.get(reason.label) ?? 0) + 1);
          }
        }
      }
      if (l.status === 'converted' || l.status === 'lost') continue;
      const stage = (l.pipeline_stage as LeadPipelineStage) || defaultPipelineStageFromStatus(l.status);
      if (stage === 'joined' || stage === 'not_interested') continue;
      openStageCounts.set(stage, (openStageCounts.get(stage) ?? 0) + 1);
      const updatedMs = Date.parse(l.updated_at);
      const hours = Number.isFinite(updatedMs) ? Math.max(0, Math.round((nowMs - updatedMs) / 3600000)) : 0;
      if (hours >= 24 || l.status === 'new' || stage === 'awaiting_reply') {
        if (hours >= 48) staleLeads += 1;
        leadsNeedingAttention.push({
          id: l.id,
          fullName: l.full_name,
          phone: formatInternationalPhoneE164(l.phone) ?? l.phone,
          status: l.status,
          pipelineStage: stage,
          hoursSinceUpdate: hours,
          reason:
            hours >= 48
              ? `ללא עדכון כבר ${hours} שעות`
              : stage === 'awaiting_reply'
                ? 'ממתין למענה מצוות הסטודיו'
                : 'ליד חדש שטרם נסגר',
        });
      }
    }
  }

  const totalOpenLeads = Array.from(openStageCounts.values()).reduce((s, c) => s + c, 0);
  const dropOffPoints: AiInsightDropOffPoint[] = Array.from(openStageCounts.entries())
    .map(([stage, count]) => ({
      stage,
      label: PIPELINE_STAGE_LABELS[stage] ?? stage,
      count,
      shareOfOpenPercent: totalOpenLeads > 0 ? Math.round((count / totalOpenLeads) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  // Overdue tasks count
  let overdueTasksCount = 0;
  if (tableExists('tasks')) {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM tasks
         WHERE status != 'completed' AND due_date IS NOT NULL AND substr(due_date, 1, 10) < ?`
      )
      .get(todayYmd) as { cnt: number };
    overdueTasksCount = row?.cnt ?? 0;
  }

  // Recurring errors from activity_logs & arbox_error_logs
  const errorRows = db
    .prepare(
      `SELECT title, category, details, created_at
       FROM activity_logs
       WHERE level = 'error' AND created_at >= ?
       ORDER BY created_at DESC
       LIMIT 500`
    )
    .all(sinceIso) as Array<{
    title: string;
    category: string;
    details: string | null;
    created_at: string;
  }>;

  const errorGroupMap = new Map<string, AiInsightsErrorGroup>();
  for (const e of errorRows) {
    const cleanTitle = sanitizeText(e.title, 120);
    const key = `${e.category}:${cleanTitle}`;
    const existing = errorGroupMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      errorGroupMap.set(key, {
        title: cleanTitle,
        category: e.category,
        count: 1,
        lastOccurredAt: e.created_at,
        sampleDetail: e.details ? sanitizeText(e.details, 180) : null,
      });
    }
  }

  if (tableExists('arbox_error_logs')) {
    const arboxErrs = db
      .prepare(
        `SELECT operation, status_code, message, created_at
         FROM arbox_error_logs
         WHERE created_at >= ?
         ORDER BY created_at DESC
         LIMIT 200`
      )
      .all(sinceIso) as Array<{
      operation: string;
      status_code: number | null;
      message: string;
      created_at: string;
    }>;
    for (const e of arboxErrs) {
      const cleanTitle = `Arbox: ${sanitizeText(e.operation, 80)}${e.status_code ? ` (${e.status_code})` : ''}`;
      const key = `arbox:${cleanTitle}`;
      const existing = errorGroupMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        errorGroupMap.set(key, {
          title: cleanTitle,
          category: 'arbox',
          count: 1,
          lastOccurredAt: e.created_at,
          sampleDetail: sanitizeText(e.message, 180),
        });
      }
    }
  }

  const recurringErrors = Array.from(errorGroupMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  // Pending freeze/unfreeze requests
  let pendingFreezeCount = 0;
  if (tableExists('membership_freeze_requests')) {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM membership_freeze_requests
         WHERE status IN ('pending_approval', 'approved_pending_manual_action', 'needs_review')`
      )
      .get() as { cnt: number };
    pendingFreezeCount = row?.cnt ?? 0;
  }

  // Conversations needing improvement
  const conversationsToImprove: AiInsightsConversationFlag[] = [];
  for (const c of conversations) {
    const hasComplaint = complaintConvIds.has(c.id);
    if (c.manual_takeover === 1 || hasComplaint || c.message_count >= 14) {
      conversationsToImprove.push({
        conversationId: c.id,
        contactName: c.contact_name || c.phone,
        phone: formatInternationalPhoneE164(c.phone) ?? c.phone,
        messageCount: c.message_count,
        manualTakeover: c.manual_takeover === 1,
        reason: hasComplaint
          ? 'זוהה סימן לתסכול / אי-הבנה בשיחה'
          : c.manual_takeover === 1
            ? 'עברה לטיפול אנושי (הבוט מושהה)'
            : 'שיחה ארוכה מהממוצע — כדאי לבדוק יעילות מענה',
        lastMessageAt: c.last_message_at,
      });
    }
    if (conversationsToImprove.length >= 10) break;
  }

  const handoffCount = conversations.filter((c) => c.manual_takeover === 1).length;

  // Knowledge suggestions & actionable recommendations (strictly grounded in observed data)
  const knowledgeSuggestions: string[] = [];
  const topNonGreeting = topTopics.find((t) => t.topic !== 'פתיחת שיחה / ברכה' && t.topic !== 'שאלות כלליות');
  if (topNonGreeting) {
    knowledgeSuggestions.push(
      `הנושא המבוקש ביותר הוא "${topNonGreeting.topic}" (${topNonGreeting.count} פניות, ${topNonGreeting.sharePercent}%) — ודא שתבנית המענה ובסיס הידע מעודכנים וברורים.`
    );
  }
  if (weakTopics.length > 0) {
    knowledgeSuggestions.push(
      `נרשמו ${fallbackCount} תשובות גיבוי בנושאים: ${weakTopics.slice(0, 3).map((w) => w.topic).join(', ')}. מומלץ להוסיף תשובות ממוקדות ל-Bot Knowledge.`
    );
  }
  if ((topicMap.get('שאלות כלליות') ?? 0) >= 5) {
    knowledgeSuggestions.push(
      `ישנן ${topicMap.get('שאלות כלליות')} הודעות בסיווג "שאלות כלליות" — סקירת שיחות אלו יכולה לחשוף שאלות חוזרות חדשות.`
    );
  }
  if (knowledgeSuggestions.length === 0) {
    knowledgeSuggestions.push(
      'אין כרגע פערים מובהקים בבסיס הידע — המשך מעקב אחר שאלות חוזרות ושיחות גיבוי חדשות.'
    );
  }

  const recommendations: AiInsightsRecommendation[] = [];
  if (pendingFreezeCount > 0) {
    recommendations.push({
      id: 'rec-freeze-queue',
      priority: 'high',
      area: 'arbox',
      title: `ישנן ${pendingFreezeCount} בקשות הקפאה/החזרה פתוחות`,
      description: 'כנס למסך אינטגרציית Arbox או לאישור מנהלים ב-WhatsApp (!אישור) להשלמת הטיפול בלקוחות.',
      evidence: `${pendingFreezeCount} בקשות בסטטוס ממתין / דורש בדיקה`,
    });
  }
  if (staleLeads > 0 || leadsNeedingAttention.length > 0) {
    recommendations.push({
      id: 'rec-stale-leads',
      priority: staleLeads > 0 ? 'high' : 'medium',
      area: 'sales',
      title: `${leadsNeedingAttention.length} לידים דורשים מעקב`,
      description: 'צור קשר עם לידים פתוחים שלא עודכנו מעל 24–48 שעות והצע אימון ניסיון (50 ₪).',
      evidence: `${staleLeads} לידים ישנים מעל 48 שעות מתוך ${totalLeads} לידים`,
    });
  }
  if (recurringErrors.length > 0) {
    recommendations.push({
      id: 'rec-errors',
      priority: 'high',
      area: 'operations',
      title: `נרשמו ${errorRows.length} שגיאות מערכת בטווח הנבחר`,
      description: `התקלה החוזרת המרכזית: "${recurringErrors[0].title}" (${recurringErrors[0].count} מופעים). בדוק במרכז הניטור.`,
      evidence: `${recurringErrors.length} קבוצות שגיאה שונות`,
    });
  }
  if (handoffCount > 0) {
    recommendations.push({
      id: 'rec-handoff',
      priority: 'medium',
      area: 'bot',
      title: `${handoffCount} שיחות נמצאות כרגע בטיפול אנושי`,
      description: 'לאחר השלמת המענה, החזר שיחות סגורות לבוט כדי שלא יישארו הודעות ללא מענה.',
      evidence: `${handoffCount} שיחות עם manual_takeover פעיל`,
    });
  }
  if (peakHour) {
    recommendations.push({
      id: 'rec-peak-hour',
      priority: 'low',
      area: 'operations',
      title: `שעת השיא לפניות: ${String(peakHour.hour).padStart(2, '0')}:00`,
      description: peakDay
        ? `העומס הגבוה ביותר הוא ב${peakDay.label} סביב ${String(peakHour.hour).padStart(2, '0')}:00 — כדאי לוודא זמינות צוות בשעה זו.`
        : `העומס הגבוה ביותר הוא סביב ${String(peakHour.hour).padStart(2, '0')}:00.`,
      evidence: `${peakHour.count} פניות נכנסות בשעה זו בטווח ${rangeDays} הימים`,
    });
  }

  // Previous period errors & fallbacks for honest trend comparison
  const prevErrorRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM activity_logs
       WHERE level = 'error' AND created_at >= ? AND created_at < ?`
    )
    .get(prevSinceIso, sinceIso) as { cnt: number };
  const prevErrorsCount = prevErrorRow?.cnt ?? 0;

  let prevFallbackCount = 0;
  if (tableExists('bot_response_metrics')) {
    const prevFbRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM bot_response_metrics
         WHERE created_at >= ? AND created_at < ? AND (fallback_used = 1 OR unanswered_flag = 1)`
      )
      .get(prevSinceIso, sinceIso) as { cnt: number };
    prevFallbackCount = prevFbRow?.cnt ?? 0;
  }

  const trends: AiInsightTrend[] = [
    buildTrend('inboundMessages', 'פניות נכנסות', inboundMessages.length, prevInboundCount, true),
    buildTrend('leads', 'לידים חדשים', currentLeadsCount, prevLeadsCount, true),
    buildTrend('conversions', 'הרשמות שהושלמו', currentConvertedCount, prevConvertedCount, true),
    buildTrend('fallbacks', 'תשובות גיבוי (Fallback)', fallbackCount, prevFallbackCount, false),
    buildTrend('errors', 'שגיאות מערכת', errorRows.length, prevErrorsCount, false),
  ];

  // Anomaly detection (strictly threshold-based on real DB state)
  const anomalies: AiInsightAnomaly[] = [];
  if (errorRows.length >= 5 || (prevErrorsCount > 0 && errorRows.length >= prevErrorsCount * 2)) {
    anomalies.push({
      id: 'anom-errors',
      severity: 'high',
      title: 'עלייה חריגה בשגיאות מערכת',
      detail: 'מומלץ לבדוק את יומן המערכת ולטפל בשגיאה החוזרת המרכזית.',
      evidence: `${errorRows.length} שגיאות בטווח הנוכחי לעומת ${prevErrorsCount} בקודם`,
    });
  }
  if (prevLeadsCount >= 4 && currentLeadsCount <= Math.floor(prevLeadsCount * 0.7)) {
    anomalies.push({
      id: 'anom-lead-drop',
      severity: 'medium',
      title: 'ירידה בכמות הלידים החדשים',
      detail: 'נפח הלידים החדשים ירד בלפחות 30% ביחס לטווח הקודם.',
      evidence: `${currentLeadsCount} לידים לעומת ${prevLeadsCount} בטווח הקודם`,
    });
  }
  if (overdueTasksCount > 0) {
    anomalies.push({
      id: 'anom-overdue-tasks',
      severity: overdueTasksCount >= 3 ? 'high' : 'medium',
      title: `${overdueTasksCount} משימות פתוחות באיחור`,
      detail: 'ישנן משימות צוות שמועד היעד שלהן כבר חלף וטרם סומנו כהושלמו.',
      evidence: `${overdueTasksCount} משימות עם תאריך יעד לפני ${todayYmd}`,
    });
  }
  if (handoffCount >= 3) {
    anomalies.push({
      id: 'anom-handoff-backlog',
      severity: 'medium',
      title: `עומס שיחות בטיפול אנושי (${handoffCount})`,
      detail: 'כדאי לוודא ששיחות שטופלו מוחזרות לבוט כדי למנוע עיכובי מענה.',
      evidence: `${handoffCount} שיחות פעילות עם manual_takeover = 1`,
    });
  }
  if (fallbackCount >= 3 || (prevFallbackCount > 0 && fallbackCount >= prevFallbackCount * 2)) {
    anomalies.push({
      id: 'anom-fallbacks',
      severity: 'medium',
      title: 'ריבוי תשובות גיבוי (Fallback) של הבוט',
      detail: 'ישנן שאלות שלקוחות שואלים והבוט נדרש להן למענה גיבוי — כדאי להשלים את בסיס הידע.',
      evidence: `${fallbackCount} תשובות גיבוי לעומת ${prevFallbackCount} בטווח הקודם`,
    });
  }
  if (tableExists('arbox_config')) {
    try {
      const arboxCfg = db
        .prepare('SELECT connection_status, last_sync_at, freshness_ttl_minutes FROM arbox_config WHERE id = 1')
        .get() as { connection_status: string; last_sync_at: string | null; freshness_ttl_minutes: number } | undefined;
      if (arboxCfg) {
        if (arboxCfg.connection_status === 'auth_error' || arboxCfg.connection_status === 'server_error') {
          anomalies.push({
            id: 'anom-arbox-error',
            severity: 'high',
            title: 'תקלת חיבור מול Arbox',
            detail: 'סנכרון הנתונים מול Arbox נתקל בשגיאת אימות או שרת — יש לבדוק את מסך Arbox.',
            evidence: `סטטוס Arbox נוכחי: ${arboxCfg.connection_status}`,
          });
        } else if (arboxCfg.last_sync_at) {
          const ageMin = Math.round((nowMs - Date.parse(arboxCfg.last_sync_at)) / 60_000);
          const ttlMin = Math.max(5, Number(arboxCfg.freshness_ttl_minutes) || 60);
          if (Number.isFinite(ageMin) && ageMin > ttlMin) {
            anomalies.push({
              id: 'anom-arbox-stale',
              severity: 'low',
              title: 'נתוני סנכרון Arbox אינם עדכניים',
              detail: 'מומלץ להריץ סנכרון קריאה בלבד של לוח השיעורים כדי לעדכן את תמונת המצב.',
              evidence: `סנכרון אחרון לפני ${ageMin} דקות (סף רעננות: ${ttlMin} דקות)`,
            });
          }
        }
      }
    } catch {
      // Non-fatal if arbox_config schema differs
    }
  }

  const objectionsBreakdown: AiInsightAggregatedPattern[] = Array.from(objectionCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => ({
      label,
      count,
      note: OBJECTION_PATTERNS.find((p) => p.label === label)?.note,
    }));

  const nonJoinReasons: AiInsightAggregatedPattern[] = Array.from(nonJoinCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => ({ label, count }));

  const recurringQuestions: AiInsightAggregatedPattern[] = Array.from(questionClusterCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([label, count]) => ({ label, count }));

  if (overdueTasksCount > 0) {
    recommendations.push({
      id: 'rec-overdue-tasks',
      priority: overdueTasksCount >= 3 ? 'high' : 'medium',
      area: 'operations',
      title: `ישנן ${overdueTasksCount} משימות פתוחות באיחור`,
      description: 'כנס למסך המשימות לעדכון סטטוס וסגירת פריטים שעבר מועד היעד שלהם.',
      evidence: `${overdueTasksCount} משימות פתוחות לפני ${todayYmd}`,
    });
  }
  if (dropOffPoints.length > 0 && dropOffPoints[0].count > 0) {
    const topDrop = dropOffPoints[0];
    recommendations.push({
      id: 'rec-pipeline-dropoff',
      priority: 'medium',
      area: 'sales',
      title: `נקודת העצירה המרכזית במשפך: "${topDrop.label}"`,
      description: `${topDrop.shareOfOpenPercent}% מהלידים הפתוחים נמצאים בשלב זה — מומלץ למקד בו מעקב יזום.`,
      evidence: `${topDrop.count} מתוך ${totalOpenLeads} לידים פתוחים`,
    });
  }
  if (objectionsBreakdown.length > 0) {
    const topObj = objectionsBreakdown[0];
    recommendations.push({
      id: 'rec-top-objection',
      priority: 'low',
      area: 'sales',
      title: `ההתנגדות הנפוצה ביותר בשיחות: ${topObj.label}`,
      description: topObj.note ?? 'כדאי לחדד את תסריט המענה של הבוט ושל הצוות בנושא זה.',
      evidence: `${topObj.count} הודעות נכנסות תואמות בטווח ${rangeDays} הימים (נתון מצטבר בלבד)`,
    });
  }

  const dataNotes: string[] = [
    `הדוח מחושב בזמן אמת ישירות ממסד הנתונים (טווח ${rangeDays} ימים אחרונים, מצב קריאה בלבד).`,
    'ניתוח ההתנגדויות, סיבות אי-ההצטרפות והשאלות החוזרות מוצג בצורה מצטברת ואנונימית בלבד (ללא שמות או מספרי טלפון).',
  ];
  if (inboundMessages.length === 0) {
    dataNotes.push('לא נמצאו הודעות נכנסות בטווח התאריכים שנבחר.');
  }
  if (totalLeads === 0) {
    dataNotes.push('עדיין לא נפתחו לידים בטבלת ה-CRM — מדדי לידים ומשפך יוצגו אוטומטית עם הוספת לידים.');
  }
  if (!tableExists('bot_response_metrics') || fallbackCount === 0) {
    dataNotes.push('לא נרשמו כשלי גיבוי (fallback) של הבוט בטווח הנבחר.');
  }
  if (nonJoinReasons.length === 0) {
    dataNotes.push('לא צוינו סיבות מפורשות לאי-הצטרפות בטווח זה — המערכת מציגה רק סיבות שנאמרו בפועל.');
  }

  return {
    generatedAt: new Date().toISOString(),
    rangeDays,
    totals: {
      conversations: conversations.length,
      inboundMessages: inboundMessages.length,
      outboundMessages: outboundMessages.length,
      leads: totalLeads,
      staleLeads,
      handoffCount,
      fallbackCount,
      errorsCount: errorRows.length,
      pendingFreezeCount,
      overdueTasksCount,
    },
    trends,
    anomalies,
    dropOffPoints,
    overdueTasksCount,
    objectionsBreakdown,
    nonJoinReasons,
    recurringQuestions,
    topTopics,
    weakTopics,
    leadsNeedingAttention: leadsNeedingAttention.slice(0, 12),
    peakHours,
    peakHour,
    peakDay,
    recurringErrors,
    conversationsToImprove,
    knowledgeSuggestions,
    recommendations,
    dataNotes,
  };
  });
}

function buildStructuredFieldsFromMessages(
  messages: Array<{ direction: string; sender_type: string; content: string }>,
  manualTakeover: boolean
): StructuredConversationInsight['structured'] {
  const inbound = messages.filter((m) => m.direction === 'inbound' && m.content.trim());
  const outbound = messages.filter((m) => m.direction === 'outbound' && m.content.trim());
  const lastInbound = inbound[inbound.length - 1]?.content.trim() ?? '';
  const firstInbound = inbound[0]?.content.trim() ?? '';
  const lastBot = outbound.filter((m) => m.sender_type === 'bot').slice(-1)[0]?.content.trim() ?? '';
  const allInboundText = inbound.map((m) => m.content).join(' ');

  const detailsParts: string[] = [];
  if (/(?:קוראים לי|שמי)\s+[א-ת]{2,15}/.test(allInboundText)) detailsParts.push('שם הלקוח צוין בשיחה');
  if (/\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2}/.test(allInboundText)) detailsParts.push('תאריך צוין');
  if (/ניסיון|נסיון/.test(allInboundText)) detailsParts.push('עניין באימון ניסיון');
  if (/מחיר|מנוי|כרטיסייה|חודשי|תלת|חצי|שנתי/.test(allInboundText)) detailsParts.push('שאלה על מחיר/מסלול');
  if (/הקפאה|להקפיא|החזרה|להחזיר/.test(allInboundText)) detailsParts.push('פנייה בנושא הקפאה/החזרה');
  if (/ביטול|לבטל|תבטלו/.test(allInboundText)) detailsParts.push('בקשת ביטול מנוי');
  if (/חיוב|תשלום|זיכוי|החזר|חשבונית/.test(allInboundText)) detailsParts.push('נושא תשלום/חיוב');
  if (/חיטוב|משקל|כוח|כושר|להתחזק|סיבולת/.test(allInboundText)) detailsParts.push('מטרת אימון צוינה');

  const humanNeeded =
    manualTakeover ||
    /נציג|אנושי|מאמן|מנהל|פציעה|כאב|תלונה|החזר|זיכוי|חיוב\s+כפול|הקפאה|להקפיא|ביטול|לבטל|תבטלו/.test(allInboundText);

  const lastIsInbound = messages.length > 0 && messages[messages.length - 1].direction === 'inbound';
  const askedSummary =
    inbound.length <= 1
      ? sanitizeText(lastInbound || firstInbound || 'לא זוהה תוכן נכנס', 180)
      : sanitizeText(
          Array.from(new Set(inbound.slice(-3).map((m) => m.content.trim()))).join(' | '),
          220
        );

  const stillNeeded = lastIsInbound
    ? 'ממתין למענה על ההודעה האחרונה של הלקוח.'
    : /תלונה|לא\s+מרוצה|כועס|מתסכל/.test(allInboundText)
      ? 'בירור התלונה וטיפול אישי של מנהל.'
      : /ביטול|לבטל|תבטלו/.test(allInboundText)
        ? 'אימות פרטי מנוי והמשך טיפול בבקשת הביטול מול נציג.'
        : /הקפאה|להקפיא/.test(allInboundText)
          ? 'אימות פרטי מנוי / תאריכים ואישור מנהל במידת הצורך.'
          : /ניסיון|נסיון/.test(allInboundText)
            ? 'תיאום מועד סופי לאימון ניסיון (50 ₪) או השלמת הרשמה דרך הקישור.'
            : /מחיר|מנוי|כרטיסייה/.test(allInboundText)
              ? 'בחירת מסלול מתאים ובדיקה אם הלקוח רוצה להתקדם.'
              : 'בדיקה אם ללקוח יש שאלות המשך.';

  const nextAction = humanNeeded
    ? 'להמשיך טיפול אנושי ממוקד ולסגור פערים מול הלקוח.'
    : lastIsInbound
      ? 'לחזור ללקוח בהקדם עם תשובה ממוקדת.'
      : /ניסיון|להירשם|להצטרף|בא\s+לי\s+להתחיל/.test(allInboundText)
        ? 'לעקוב בעדינות אחרי השלמת התיאום או ההרשמה.'
        : 'להמתין לתגובת הלקוח או לשלוח מעקב במידה ולא ענה.';

  return {
    customerRequest: askedSummary,
    botResponse: lastBot ? sanitizeText(lastBot, 180) : 'לא נשלחה תגובת בוט עדיין.',
    detailsShared: detailsParts.length > 0 ? detailsParts.join(' · ') : 'לא נמסרו פרטים מזהים נוספים מעבר להודעות.',
    stillNeeded,
    humanNeeded,
    nextAction,
  };
}

export function getRealStructuredSummaryForConversation(
  conversationId: string
): StructuredConversationInsight | null {
  const existing = getLatestSummaryForConversation(conversationId);
  if (!existing) return null;

  const conv = db
    .prepare('SELECT manual_takeover FROM conversations WHERE id = ?')
    .get(conversationId) as { manual_takeover: number } | undefined;
  const msgs = db
    .prepare(
      'SELECT direction, sender_type, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 60'
    )
    .all(conversationId) as Array<{ direction: string; sender_type: string; content: string }>;

  return {
    summary: existing,
    structured: buildStructuredFieldsFromMessages(msgs, conv?.manual_takeover === 1),
  };
}

export function generateAndSaveRealConversationSummary(
  conversationId: string
): StructuredConversationInsight | null {
  const conv = db
    .prepare('SELECT id, phone, contact_name, manual_takeover FROM conversations WHERE id = ?')
    .get(conversationId) as
    | { id: string; phone: string; contact_name: string; manual_takeover: number }
    | undefined;
  if (!conv) return null;

  const msgs = db
    .prepare(
      'SELECT direction, sender_type, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 80'
    )
    .all(conversationId) as Array<{
    direction: string;
    sender_type: string;
    content: string;
    created_at: string;
  }>;

  if (msgs.length === 0) {
    return null;
  }

  const inbound = msgs.filter((m) => m.direction === 'inbound');
  const structured = buildStructuredFieldsFromMessages(msgs, conv.manual_takeover === 1);
  const allInboundText = inbound.map((m) => m.content).join(' ');
  const topic = classifyTopic(inbound[inbound.length - 1]?.content || inbound[0]?.content || '');
  const interestLevel = /הקפאה|להקפיא|ביטול|לבטל|תבטלו|תלונה|חיוב\s+כפול/.test(allInboundText)
    ? 'שירות / לקוח קיים'
    : /ניסיון|להירשם|להצטרף|לקבוע|בא\s+לי\s+להתחיל/.test(allInboundText)
      ? 'גבוה'
      : /מחיר|מנוי|כרטיסייה|שעות|מתי|מיקום/.test(allInboundText)
        ? 'בינוני'
        : 'לא ברור';

  const summaryText = [
    `נושא עיקרי: ${topic}`,
    `מה הלקוח שאל/ביקש: ${structured.customerRequest}`,
    `מה נענה: ${structured.botResponse}`,
    `פרטים שנמסרו: ${structured.detailsShared}`,
    `מה עדיין פתוח: ${structured.stillNeeded}`,
    `עניין בהצטרפות: ${interestLevel}`,
    `נדרש נציג אנושי: ${structured.humanNeeded ? 'כן' : 'לא'}`,
    `פעולה הבאה מומלצת: ${structured.nextAction}`,
  ].join('\n');

  const eventKey = `manual_summary:${conv.id}:${inbound.length}:${Math.floor(Date.now() / 60000)}`;
  const saved = saveConversationSummaryRecord({
    conversationId: conv.id,
    customerPhone: conv.phone,
    customerName: conv.contact_name || null,
    inboundCount: inbound.length,
    topic,
    goal: structured.nextAction,
    interestLevel,
    summaryText,
    usedGemini: false,
    alertEventKey: eventKey,
  });

  const finalSummary = saved ?? getLatestSummaryForConversation(conv.id);
  if (!finalSummary) return null;
  return { summary: finalSummary, structured };
}
