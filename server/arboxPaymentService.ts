import crypto from 'node:crypto';
import type {
  ArboxBookingSyncStatus,
  ArboxPaymentProductType,
  ArboxPaymentRecord,
  ArboxPaymentStatus,
  ArboxPaymentSummary,
} from '../shared/types.ts';
import { enqueueAlertForAllManagers } from './alertService.ts';
import {
  findArboxPaymentByKeys,
  findDeterministicCustomerByPhone,
  getArboxPaymentById,
  getArboxPaymentCounts,
  insertArboxPayment,
  insertMessage,
  listArboxPayments,
  logActivity,
  updateArboxPaymentStatusFromEvent,
  updateArboxPaymentWaStatus,
} from './db.ts';
import { eventBus } from './eventBus.ts';
import { formatInternationalPhoneE164 } from './phone.ts';

export interface ArboxPaymentTransport {
  isConnected: () => boolean;
  sendTextToPhone: (
    e164Phone: string,
    text: string
  ) => Promise<{ ok: boolean; waMessageId?: string; error?: string }>;
}

let paymentTransportProvider: (() => ArboxPaymentTransport) | null = null;

export function setArboxPaymentTransportProvider(provider: () => ArboxPaymentTransport): void {
  paymentTransportProvider = provider;
}

export function isArboxWebhookSecretConfigured(): boolean {
  const secret = process.env.ARBOX_WEBHOOK_SECRET?.trim();
  return Boolean(secret && secret.length >= 12);
}

export function isArboxPaymentsPollingConfigured(): boolean {
  const endpoint = process.env.ARBOX_PAYMENTS_ENDPOINT?.trim();
  if (!endpoint) return false;
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === 'https:' && parsed.hostname === 'arboxserver.arboxapp.com';
  } catch {
    return false;
  }
}

function constantTimeEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Verifies incoming payment webhook authenticity (fail-closed if ARBOX_WEBHOOK_SECRET is unset).
 * Supports:
 * - X-Arbox-Webhook-Secret / X-Webhook-Secret direct shared secret
 * - Authorization: Bearer <secret>
 * - X-Arbox-Signature HMAC-SHA256 hex signature over rawBody
 */
export function verifyArboxWebhookRequest(params: {
  secretHeader?: string | null;
  authHeader?: string | null;
  signatureHeader?: string | null;
  rawBody?: string | null;
}): { ok: boolean; httpStatus: 200 | 401 | 503; reason?: string } {
  const configuredSecret = process.env.ARBOX_WEBHOOK_SECRET?.trim();
  if (!configuredSecret || configuredSecret.length < 12) {
    return {
      ok: false,
      httpStatus: 503,
      reason: 'ARBOX_WEBHOOK_SECRET אינו מוגדר בשרת (אורך מינימלי 12 תווים). ה-webhook חסום עד להגדרה.',
    };
  }

  const direct = params.secretHeader?.trim();
  if (direct && constantTimeEquals(direct, configuredSecret)) {
    return { ok: true, httpStatus: 200 };
  }

  const bearer = params.authHeader?.startsWith('Bearer ')
    ? params.authHeader.slice(7).trim()
    : null;
  if (bearer && constantTimeEquals(bearer, configuredSecret)) {
    return { ok: true, httpStatus: 200 };
  }

  const signature = params.signatureHeader?.trim().replace(/^sha256=/i, '');
  if (signature && params.rawBody) {
    const expectedHmac = crypto
      .createHmac('sha256', configuredSecret)
      .update(params.rawBody, 'utf8')
      .digest('hex');
    if (constantTimeEquals(signature.toLowerCase(), expectedHmac.toLowerCase())) {
      return { ok: true, httpStatus: 200 };
    }
  }

  return {
    ok: false,
    httpStatus: 401,
    reason: 'חתימה או טוקן Webhook אינם תקינים.',
  };
}

export function buildPaymentConfirmationMessage(productType: ArboxPaymentProductType): string {
  switch (productType) {
    case 'trial':
      return 'איזה כיף! 🎉 התשלום על אימון הניסיון התקבל בהצלחה. מחכים לראות אותך בסטודיו!';
    case 'membership':
      return 'מעולה! 🎉 התשלום התקבל והמנוי שלך נקלט במערכת. ברוך הבא למשפחת No Limits!';
    case 'ten_pass':
      return 'התשלום התקבל בהצלחה! 🎉 הכרטיסייה שלך נקלטה במערכת. נתראה באימון!';
    case 'unknown':
    default:
      return 'תודה! 🎉 התשלום שלך התקבל בהצלחה במערכת. נתראה בסטודיו No Limits!';
  }
}

export function classifyPaymentProductType(params: {
  explicitType?: string | null;
  productName?: string | null;
  amountNis?: number | null;
}): ArboxPaymentProductType {
  const combined = `${params.explicitType ?? ''} ${params.productName ?? ''}`.toLowerCase();

  if (/(?:trial|ניסיון|נסיון|אימון\s*ראשון|intro)/.test(combined)) {
    return 'trial';
  }
  if (/(?:ten[_\s-]*pass|punch|card|כרטיסי|10\s*כניסות|עשר\s*כניסות|pack|session\s*pack)/.test(combined)) {
    return 'ten_pass';
  }
  if (/(?:membership|subscription|unlimited|מנוי|חודשי|שנתי|חצי[-\s]*שנתי|תלת[-\s]*חודשי|monthly|annual)/.test(combined)) {
    return 'membership';
  }

  if (typeof params.amountNis === 'number') {
    if (params.amountNis === 50) return 'trial';
    if (params.amountNis === 450) return 'ten_pass';
    if ([335, 360, 385, 410].includes(params.amountNis)) return 'membership';
  }

  return 'unknown';
}

function normalizePaymentStatus(raw: unknown): ArboxPaymentStatus | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (['paid', 'succeeded', 'success', 'completed', 'approved', 'captured', 'settled'].includes(s)) {
    return 'succeeded';
  }
  if (['pending', 'processing', 'authorized', 'open', 'unpaid', 'awaiting_payment', 'in_progress'].includes(s)) {
    return 'pending';
  }
  if (['failed', 'declined', 'error', 'cancelled', 'canceled', 'expired', 'void'].includes(s)) {
    return 'failed';
  }
  if (['refunded', 'chargeback', 'reversed'].includes(s)) {
    return 'refunded';
  }
  return null;
}

function normalizeBookingStatus(raw: unknown): ArboxBookingSyncStatus {
  if (typeof raw !== 'string') return 'none';
  const s = raw.trim().toLowerCase();
  if (['booked', 'completed', 'confirmed', 'registered', 'enrolled', 'active'].includes(s)) {
    return 'completed';
  }
  if (['pending', 'waitlist', 'awaiting'].includes(s)) {
    return 'pending';
  }
  return 'none';
}

function asNonEmptyString(value: unknown, maxLen = 200): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, maxLen) : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value).slice(0, maxLen);
  }
  return null;
}

function asFiniteAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value * 100) / 100;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[₪,\s]/g, '');
    if (/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
      const parsed = Number(cleaned);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.round(parsed * 100) / 100;
      }
    }
  }
  return null;
}

function asIsoDate(value: unknown): string | null {
  const s = asNonEmptyString(value, 64);
  if (!s) return null;
  const parsed = Date.parse(s);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

export interface NormalizedArboxPaymentEvent {
  externalEventId: string;
  transactionId: string | null;
  paymentStatus: ArboxPaymentStatus;
  bookingStatus: ArboxBookingSyncStatus;
  productType: ArboxPaymentProductType;
  productName: string | null;
  amountNis: number | null;
  currency: string;
  customerPhoneRaw: string | null;
  customerPhoneE164: string | null;
  customerName: string | null;
  paidAt: string | null;
  rawSummaryJson: string;
}

export function normalizeArboxPaymentPayload(
  payload: unknown
): { ok: true; event: NormalizedArboxPaymentEvent } | { ok: false; error: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'גוף הבקשה חייב להיות אובייקט JSON תקין.' };
  }

  const root = payload as Record<string, unknown>;
  const dataObj =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const rawStatus =
    dataObj.payment_status ??
    dataObj.paymentStatus ??
    dataObj.status ??
    dataObj.state ??
    root.payment_status ??
    root.status;
  const paymentStatus = normalizePaymentStatus(rawStatus);
  if (!paymentStatus) {
    return { ok: false, error: 'חסר או לא מזוהה שדה סטטוס תשלום (payment_status/status).' };
  }

  const transactionId =
    asNonEmptyString(
      dataObj.transaction_id ??
        dataObj.transactionId ??
        dataObj.payment_id ??
        dataObj.paymentId ??
        dataObj.charge_id ??
        dataObj.order_id ??
        root.transaction_id,
      160
    ) ?? null;

  const explicitEventId =
    asNonEmptyString(
      root.event_id ??
        root.eventId ??
        dataObj.event_id ??
        dataObj.eventId ??
        root.id ??
        dataObj.id,
      160
    ) ?? null;

  const externalEventId =
    explicitEventId ??
    (transactionId ? `tx:${transactionId}:${paymentStatus}` : null);
  if (!externalEventId) {
    return { ok: false, error: 'חסר מזהה אירוע או עסקה (event_id / transaction_id).' };
  }

  const productName =
    asNonEmptyString(
      dataObj.product_name ??
        dataObj.productName ??
        dataObj.plan_name ??
        dataObj.planName ??
        dataObj.membership_name ??
        dataObj.item_name ??
        dataObj.title ??
        dataObj.description,
      200
    ) ?? null;

  const explicitType =
    asNonEmptyString(
      dataObj.product_type ?? dataObj.productType ?? dataObj.category ?? dataObj.item_type ?? root.type,
      64
    ) ?? null;

  const amountNis = asFiniteAmount(
    dataObj.amount_nis ?? dataObj.amount ?? dataObj.total ?? dataObj.price ?? dataObj.sum
  );
  const currency = (asNonEmptyString(dataObj.currency, 8) ?? 'ILS').toUpperCase();

  const customerObj =
    dataObj.customer && typeof dataObj.customer === 'object' && !Array.isArray(dataObj.customer)
      ? (dataObj.customer as Record<string, unknown>)
      : dataObj.user && typeof dataObj.user === 'object' && !Array.isArray(dataObj.user)
        ? (dataObj.user as Record<string, unknown>)
        : null;

  const customerPhoneRaw =
    asNonEmptyString(
      dataObj.customer_phone ??
        dataObj.customerPhone ??
        dataObj.phone ??
        dataObj.mobile ??
        dataObj.cell ??
        dataObj.user_phone ??
        customerObj?.phone ??
        customerObj?.mobile,
      64
    ) ?? null;

  const customerPhoneE164 = customerPhoneRaw
    ? formatInternationalPhoneE164(customerPhoneRaw)
    : null;

  const customerName =
    asNonEmptyString(
      dataObj.customer_name ??
        dataObj.customerName ??
        dataObj.full_name ??
        dataObj.name ??
        customerObj?.name ??
        customerObj?.full_name,
      120
    ) ?? null;

  const bookingStatus = normalizeBookingStatus(
    dataObj.booking_status ?? dataObj.bookingStatus ?? dataObj.registration_status
  );

  const paidAt =
    asIsoDate(dataObj.paid_at ?? dataObj.paidAt ?? dataObj.payment_date ?? root.timestamp) ??
    (paymentStatus === 'succeeded' ? new Date().toISOString() : null);

  const productType = classifyPaymentProductType({ explicitType, productName, amountNis });

  // Strict allowlisted summary — NEVER store tokens, card numbers, CVV, or secrets
  const rawSummaryJson = JSON.stringify({
    externalEventId,
    transactionId,
    paymentStatus,
    bookingStatus,
    productType,
    productName,
    amountNis,
    currency,
    hasPhone: Boolean(customerPhoneE164),
    paidAt,
  });

  return {
    ok: true,
    event: {
      externalEventId,
      transactionId,
      paymentStatus,
      bookingStatus,
      productType,
      productName,
      amountNis,
      currency,
      customerPhoneRaw,
      customerPhoneE164,
      customerName,
      paidAt,
      rawSummaryJson,
    },
  };
}

export function getArboxPaymentSummary(limit = 40): ArboxPaymentSummary {
  const webhookConfigured = isArboxWebhookSecretConfigured();
  const pollingConfigured = isArboxPaymentsPollingConfigured();
  const counts = getArboxPaymentCounts();
  const recentPayments = listArboxPayments(limit);
  const configured = webhookConfigured || pollingConfigured;

  return {
    webhookConfigured,
    pollingConfigured,
    setupStatus: configured ? 'configured' : 'pending_setup',
    setupNote: webhookConfigured
      ? 'אימות תשלומים ב-Webhook פעיל ומוגן בסוד שרת (ARBOX_WEBHOOK_SECRET). אישורי WhatsApp נשלחים אך ורק לאחר סטטוס תשלום מאומת (succeeded) והתאמה חד-משמעית לפי מספר טלפון.'
      : 'ממתין להגדרה: לא הוגדר ARBOX_WEBHOOK_SECRET בשרת. כתובת ה-Webhook (/api/webhooks/arbox/payments) חסומה בברירת מחדל (HTTP 503) עד להגדרת סוד מאובטח וחיבור Webhook מ-Arbox / Make / Zapier.',
    counts: {
      total: counts.total,
      succeeded: counts.succeeded,
      pending: counts.pending,
      failed: counts.failed,
      confirmedWaSent: counts.confirmedWaSent,
      needsReview: counts.needsReview,
      waErrors: counts.waErrors,
    },
    recentPayments,
    lastPaymentAt: counts.lastPaymentAt,
  };
}

function publishPaymentsUpdate(): void {
  try {
    eventBus.publish({
      type: 'arbox_payments_updated',
      payload: getArboxPaymentSummary(40),
    });
  } catch {
    // Non-fatal
  }
}

export interface ProcessPaymentResult {
  ok: boolean;
  duplicate: boolean;
  waSent: boolean;
  needsReview: boolean;
  payment: ArboxPaymentRecord | null;
  error?: string;
}

async function dispatchVerifiedConfirmation(
  record: ArboxPaymentRecord
): Promise<ProcessPaymentResult> {
  if (record.paymentStatus !== 'succeeded') {
    return { ok: true, duplicate: false, waSent: false, needsReview: false, payment: record };
  }

  // Strict idempotency guard: never send a second WhatsApp confirmation!
  if (record.waConfirmationStatus === 'sent' && record.waMessageId) {
    return { ok: true, duplicate: true, waSent: false, needsReview: false, payment: record };
  }

  // Never guess customer identity!
  if (!record.customerPhoneE164) {
    const updated = updateArboxPaymentWaStatus({
      id: record.id,
      waConfirmationStatus: 'needs_review',
      errorMessage: 'חסר מספר טלפון תקין להתאמה חד-משמעית של הלקוח.',
    });
    enqueueAlertForAllManagers({
      eventKeyBase: `arbox_payment_review:${record.id}`,
      alertType: 'system_fault',
      severity: 'warning',
      title: 'תשלום Arbox דורש בדיקה ידנית (חסר טלפון)',
      messageText: `התקבל תשלום מאומת מ-Arbox (עסקה: ${record.transactionId ?? record.externalEventId}, סכום: ${record.amountNis ?? 'לא צוין'} ₪) ללא מספר טלפון תקין. לא נשלחה הודעה ללקוח.`,
    });
    publishPaymentsUpdate();
    return { ok: true, duplicate: false, waSent: false, needsReview: true, payment: updated };
  }

  const match = findDeterministicCustomerByPhone(record.customerPhoneE164);
  if (!match.matched || match.ambiguous) {
    const reason = match.ambiguous
      ? 'נמצאו מספר שיחות/לקוחות עם אותו מספר טלפון — נדרשת בדיקה ידנית.'
      : 'הטלפון בתשלום לא נמצא בשיחות או בלקוחות קיימים — לא נשלחה הודעה כדי למנוע טעות בזיהוי.';
    const updated = updateArboxPaymentWaStatus({
      id: record.id,
      waConfirmationStatus: 'needs_review',
      errorMessage: reason,
    });
    enqueueAlertForAllManagers({
      eventKeyBase: `arbox_payment_review:${record.id}`,
      alertType: 'system_fault',
      severity: 'warning',
      title: 'תשלום Arbox ללא התאמת לקוח ודאית',
      messageText: `התקבל תשלום מאומת (עסקה: ${record.transactionId ?? record.externalEventId}, טלפון: ${record.customerPhoneE164}, סכום: ${record.amountNis ?? 'לא צוין'} ₪). ${reason}`,
    });
    publishPaymentsUpdate();
    return { ok: true, duplicate: false, waSent: false, needsReview: true, payment: updated };
  }

  const transport = paymentTransportProvider?.();
  if (!transport || !transport.isConnected()) {
    const updated = updateArboxPaymentWaStatus({
      id: record.id,
      waConfirmationStatus: 'failed',
      conversationId: match.conversationId,
      errorMessage: 'WhatsApp אינו מחובר כרגע לשליחת אישור תשלום.',
    });
    enqueueAlertForAllManagers({
      eventKeyBase: `arbox_payment_wa_failed:${record.id}`,
      alertType: 'system_fault',
      severity: 'warning',
      title: 'תשלום Arbox אומת אך שליחת אישור WhatsApp ממתינה',
      messageText: `התשלום (עסקה: ${record.transactionId ?? record.externalEventId}, טלפון: ${record.customerPhoneE164}) אומת, אך WhatsApp לא היה מחובר בעת השליחה.`,
      conversationId: match.conversationId,
      customerPhone: record.customerPhoneE164,
      customerName: record.customerName ?? match.customerName,
    });
    publishPaymentsUpdate();
    return {
      ok: false,
      duplicate: false,
      waSent: false,
      needsReview: false,
      payment: updated,
      error: 'WhatsApp אינו מחובר כרגע',
    };
  }

  const messageText = buildPaymentConfirmationMessage(record.productType);
  const sendRes = await transport.sendTextToPhone(record.customerPhoneE164, messageText);
  if (!sendRes.ok || !sendRes.waMessageId) {
    const updated = updateArboxPaymentWaStatus({
      id: record.id,
      waConfirmationStatus: 'failed',
      conversationId: match.conversationId,
      errorMessage: sendRes.error ?? 'כשל בשליחת אישור WhatsApp.',
    });
    enqueueAlertForAllManagers({
      eventKeyBase: `arbox_payment_wa_failed:${record.id}`,
      alertType: 'system_fault',
      severity: 'warning',
      title: 'כשל בשליחת אישור תשלום ב-WhatsApp',
      messageText: `התשלום (עסקה: ${record.transactionId ?? record.externalEventId}, טלפון: ${record.customerPhoneE164}) אומת אך שליחת ההודעה נכשלה: ${sendRes.error ?? 'לא ידוע'}.`,
      conversationId: match.conversationId,
      customerPhone: record.customerPhoneE164,
      customerName: record.customerName ?? match.customerName,
    });
    publishPaymentsUpdate();
    return {
      ok: false,
      duplicate: false,
      waSent: false,
      needsReview: false,
      payment: updated,
      error: sendRes.error,
    };
  }

  if (match.conversationId) {
    insertMessage({
      waMessageId: sendRes.waMessageId,
      conversationId: match.conversationId,
      direction: 'outbound',
      senderType: 'bot',
      content: messageText,
      processingStatus: 'sent',
    });
  }

  const updated = updateArboxPaymentWaStatus({
    id: record.id,
    waConfirmationStatus: 'sent',
    waMessageId: sendRes.waMessageId,
    errorMessage: null,
    conversationId: match.conversationId,
  });

  logActivity({
    category: 'bot_action',
    level: 'info',
    title: 'נשלח אישור תשלום מאומת מ-Arbox',
    details: `סוג: ${record.productType} · סכום: ${record.amountNis ?? '—'} ₪ · טלפון: ${record.customerPhoneE164} · עסקה: ${record.transactionId ?? record.externalEventId}`,
    conversationId: match.conversationId,
  });
  publishPaymentsUpdate();

  return { ok: true, duplicate: false, waSent: true, needsReview: false, payment: updated };
}

/**
 * Processes an authenticated, normalized Arbox payment event with strict idempotency,
 * late-payment support, and zero duplicate or false confirmations.
 */
export async function processVerifiedArboxPaymentEvent(
  payload: unknown,
  source: 'webhook' | 'polling' = 'webhook'
): Promise<ProcessPaymentResult> {
  const normalized = normalizeArboxPaymentPayload(payload);
  if (!normalized.ok) {
    return {
      ok: false,
      duplicate: false,
      waSent: false,
      needsReview: false,
      payment: null,
      error: normalized.error,
    };
  }

  const ev = normalized.event;
  const existing = findArboxPaymentByKeys({
    externalEventId: ev.externalEventId,
    transactionId: ev.transactionId,
  });

  if (existing) {
    // Late transition: pending -> succeeded (still confirms once cleanly!)
    if (existing.paymentStatus !== 'succeeded' && ev.paymentStatus === 'succeeded') {
      const updated = updateArboxPaymentStatusFromEvent({
        id: existing.id,
        paymentStatus: 'succeeded',
        bookingStatus: ev.bookingStatus,
        productType: ev.productType,
        productName: ev.productName,
        amountNis: ev.amountNis,
        customerPhoneE164: ev.customerPhoneE164,
        customerName: ev.customerName,
        paidAt: ev.paidAt,
        confirmedAt: new Date().toISOString(),
      });
      if (!updated) {
        return { ok: false, duplicate: false, waSent: false, needsReview: false, payment: null, error: 'עדכון התשלום נכשל.' };
      }
      return dispatchVerifiedConfirmation(updated);
    }

    // Update booking status if a booking completion event follows payment
    if (ev.bookingStatus !== 'none' && existing.bookingStatus !== ev.bookingStatus) {
      const updated = updateArboxPaymentStatusFromEvent({
        id: existing.id,
        paymentStatus: existing.paymentStatus,
        bookingStatus: ev.bookingStatus,
      });
      publishPaymentsUpdate();
      return { ok: true, duplicate: true, waSent: false, needsReview: false, payment: updated };
    }

    return { ok: true, duplicate: true, waSent: false, needsReview: existing.waConfirmationStatus === 'needs_review', payment: existing };
  }

  const nowIso = new Date().toISOString();
  const initialWaStatus =
    ev.paymentStatus === 'succeeded' ? 'pending' : 'not_applicable';

  const insertRes = insertArboxPayment({
    externalEventId: ev.externalEventId,
    transactionId: ev.transactionId,
    source,
    paymentStatus: ev.paymentStatus,
    bookingStatus: ev.bookingStatus,
    productType: ev.productType,
    productName: ev.productName,
    amountNis: ev.amountNis,
    currency: ev.currency,
    customerPhoneRaw: ev.customerPhoneRaw,
    customerPhoneE164: ev.customerPhoneE164,
    customerName: ev.customerName,
    conversationId: null,
    paidAt: ev.paidAt,
    confirmedAt: ev.paymentStatus === 'succeeded' ? nowIso : null,
    waConfirmationStatus: initialWaStatus,
    rawSummaryJson: ev.rawSummaryJson,
  });

  if (!insertRes.inserted) {
    // Concurrent duplicate insert resolved safely by SQLite UNIQUE constraint
    return {
      ok: true,
      duplicate: true,
      waSent: false,
      needsReview: insertRes.record.waConfirmationStatus === 'needs_review',
      payment: insertRes.record,
    };
  }

  if (ev.paymentStatus !== 'succeeded') {
    logActivity({
      category: 'bot_action',
      level: ev.paymentStatus === 'failed' ? 'warning' : 'info',
      title: `התקבל עדכון תשלום Arbox (${ev.paymentStatus})`,
      details: `עסקה: ${ev.transactionId ?? ev.externalEventId} · סכום: ${ev.amountNis ?? '—'} ₪ · לא נשלח אישור WhatsApp.`,
    });
    publishPaymentsUpdate();
    return {
      ok: true,
      duplicate: false,
      waSent: false,
      needsReview: false,
      payment: insertRes.record,
    };
  }

  return dispatchVerifiedConfirmation(insertRes.record);
}

export async function retryArboxPaymentConfirmation(
  paymentId: number
): Promise<ProcessPaymentResult> {
  const existing = getArboxPaymentById(paymentId);
  if (!existing) {
    return {
      ok: false,
      duplicate: false,
      waSent: false,
      needsReview: false,
      payment: null,
      error: 'רשומת התשלום לא נמצאה.',
    };
  }
  if (existing.paymentStatus !== 'succeeded') {
    return {
      ok: false,
      duplicate: false,
      waSent: false,
      needsReview: false,
      payment: existing,
      error: 'לא ניתן לשלוח אישור עבור תשלום שלא אומת (succeeded).',
    };
  }
  if (existing.waConfirmationStatus === 'sent' && existing.waMessageId) {
    return {
      ok: true,
      duplicate: true,
      waSent: false,
      needsReview: false,
      payment: existing,
    };
  }
  return dispatchVerifiedConfirmation(existing);
}
