import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../db/index.js';
import { checkoutSessions } from '../db/schema.js';
import { cancelReasonLabel, parseCancelReason } from './cancelReasons.js';
import { cancelOnErp } from './erpWebstore.js';
import { markTagsRestocked } from './websiteInventory.js';
import { reversePromoRedemptions } from './promotions.js';
import {
  fetchRazorpayPayment,
  fetchRazorpayRefund,
  inrToPaise,
  listRazorpayRefunds,
  refundRazorpayPayment,
} from './razorpay.js';

export const CUSTOMER_CANCEL_STATUSES = ['paid'] as const;
export const ADMIN_CANCEL_STATUSES = ['paid', 'packed'] as const;
export const PAID_ORDER_STATUSES = [
  'paid',
  'packed',
  'shipped',
  'out_for_delivery',
  'delivered',
  'cancelled',
] as const;

type SessionRow = typeof checkoutSessions.$inferSelect;

function httpError(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}

function parseTags(tagNumber: string) {
  return String(tagNumber || '')
    .split('|')
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
}

function idempotencyKeyFor(sessionId: string) {
  return `anagha-refund-${sessionId}`;
}

async function loadSession(sessionId: string) {
  const rows = await db.select().from(checkoutSessions).where(eq(checkoutSessions.id, sessionId)).limit(1);
  if (!rows[0]) throw httpError('Order not found', 404);
  return rows[0];
}

export function isPaidCancelled(session: SessionRow) {
  return session.status === 'cancelled' && Boolean(session.cancelledAt);
}

export function isCodOrder(session: SessionRow) {
  const payload =
    session.paymentPayload && typeof session.paymentPayload === 'object'
      ? (session.paymentPayload as { provider?: unknown; mode?: unknown; payment_method?: unknown })
      : null;
  const raw = String(payload?.provider || payload?.mode || payload?.payment_method || '').toLowerCase();
  return raw === 'cod' || String(session.razorpayPaymentId || '').startsWith('COD-');
}

function refundAmountInr(session: SessionRow) {
  const amount = Number(session.amount);
  if (!Number.isFinite(amount) || amount < 1) {
    throw httpError('Order amount is invalid for refund', 400);
  }
  return Math.round(amount * 100) / 100;
}

async function assertPaymentMatchesOrder(session: SessionRow) {
  const paymentId = String(session.razorpayPaymentId || '').trim();
  const orderId = String(session.razorpayOrderId || '').trim();
  if (!paymentId) throw httpError('This order has no captured payment to refund', 409);
  if (!orderId) throw httpError('This order has no Razorpay order to refund', 409);

  const payment = await fetchRazorpayPayment(paymentId);
  const payOrder = String(payment.order_id || '').trim();
  if (payOrder && payOrder !== orderId) {
    throw httpError('Payment does not belong to this order', 409);
  }
  const payStatus = String(payment.status || '').toLowerCase();
  if (payStatus && !['captured', 'refunded'].includes(payStatus)) {
    throw httpError(`Payment status is ${payStatus}`, 409);
  }
  const expectedPaise = inrToPaise(refundAmountInr(session));
  const paidPaise = Number(payment.amount);
  if (Number.isFinite(paidPaise) && paidPaise !== expectedPaise) {
    throw httpError('Payment amount does not match this order', 409);
  }
  const alreadyRefunded = Number(payment.amount_refunded || 0);
  return { payment, paymentId, expectedPaise, alreadyRefunded, payStatus };
}

async function existingRefundForPayment(paymentId: string, expectedPaise: number) {
  const items = await listRazorpayRefunds(paymentId).catch(() => []);
  return (
    items.find((row) => {
      const amount = Number(row.amount);
      const status = String(row.status || '').toLowerCase();
      return amount === expectedPaise && ['pending', 'processed'].includes(status);
    }) || null
  );
}

function refundStatusFromGateway(status: unknown) {
  const value = String(status || '').toLowerCase();
  if (value === 'processed') return 'processed';
  if (value === 'failed') return 'failed';
  return 'pending';
}

export async function startOrderRefund(sessionId: string) {
  const session = await loadSession(sessionId);
  if (isCodOrder(session)) {
    throw httpError('Cash on Delivery orders do not have an online payment to refund', 409);
  }
  if (!isPaidCancelled(session)) {
    throw httpError('Refund is only available after the order is cancelled', 409);
  }
  if (session.refundStatus === 'processed' && session.razorpayRefundId) {
    return session;
  }

  const { paymentId, expectedPaise, alreadyRefunded, payStatus } = await assertPaymentMatchesOrder(session);
  const key = session.refundIdempotencyKey || idempotencyKeyFor(session.id);

  if (session.razorpayRefundId) {
    try {
      const existing = await fetchRazorpayRefund(session.razorpayRefundId);
      const status = refundStatusFromGateway(existing.status);
      const [updated] = await db
        .update(checkoutSessions)
        .set({
          refundStatus: status,
          refundError: status === 'failed' ? 'Refund failed at Razorpay' : null,
          refundedAt: status === 'processed' ? session.refundedAt || new Date() : session.refundedAt,
          updatedAt: new Date(),
        })
        .where(eq(checkoutSessions.id, session.id))
        .returning();
      return updated || session;
    } catch {
      // Fall through and create or recover a refund.
    }
  }

  if (payStatus === 'refunded' || alreadyRefunded >= expectedPaise) {
    const prior = await existingRefundForPayment(paymentId, expectedPaise);
    const [updated] = await db
      .update(checkoutSessions)
      .set({
        refundStatus: prior ? refundStatusFromGateway(prior.status) : 'processed',
        razorpayRefundId: prior ? String(prior.id || '') || session.razorpayRefundId : session.razorpayRefundId,
        refundAmount: String(refundAmountInr(session)),
        refundIdempotencyKey: key,
        refundError: null,
        refundedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(checkoutSessions.id, session.id))
      .returning();
    return updated || session;
  }

  try {
    const refund = await refundRazorpayPayment({
      paymentId,
      amountPaise: expectedPaise,
      idempotencyKey: key,
      receipt: `AJR-${session.id.slice(0, 8)}`,
      notes: {
        session_id: session.id,
        order_id: session.erpBillNumber || session.id,
      },
    });
    const refundId = String(refund.id || '').trim();
    const refundPaymentId = String(refund.payment_id || '').trim();
    if (refundPaymentId && refundPaymentId !== paymentId) {
      throw httpError('Refund payment does not match this order', 502);
    }
    const refundedPaise = Number(refund.amount);
    if (Number.isFinite(refundedPaise) && refundedPaise !== expectedPaise) {
      throw httpError('Refund amount did not match this order', 502);
    }
    const status = refundStatusFromGateway(refund.status);
    const [updated] = await db
      .update(checkoutSessions)
      .set({
        refundStatus: status,
        razorpayRefundId: refundId || session.razorpayRefundId,
        refundAmount: String(refundAmountInr(session)),
        refundIdempotencyKey: key,
        refundError: null,
        refundedAt: status === 'processed' ? new Date() : session.refundedAt,
        updatedAt: new Date(),
      })
      .where(eq(checkoutSessions.id, session.id))
      .returning();
    return updated || session;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Refund failed';
    if (/fully refunded|already been refunded/i.test(message)) {
      const prior = await existingRefundForPayment(paymentId, expectedPaise);
      const [updated] = await db
        .update(checkoutSessions)
        .set({
          refundStatus: prior ? refundStatusFromGateway(prior.status) : 'processed',
          razorpayRefundId: prior ? String(prior.id || '') || session.razorpayRefundId : session.razorpayRefundId,
          refundAmount: String(refundAmountInr(session)),
          refundIdempotencyKey: key,
          refundError: null,
          refundedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(checkoutSessions.id, session.id))
        .returning();
      return updated || session;
    }
    await db
      .update(checkoutSessions)
      .set({
        refundStatus: 'failed',
        refundError: message.slice(0, 300),
        refundIdempotencyKey: key,
        refundAmount: String(refundAmountInr(session)),
        updatedAt: new Date(),
      })
      .where(eq(checkoutSessions.id, session.id));
    throw Object.assign(new Error(message), {
      status: typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) || 502 : 502,
    });
  }
}

async function cancelErpSale(session: SessionRow, reasonLabel: string) {
  const payload =
    session.paymentPayload && typeof session.paymentPayload === 'object'
      ? (session.paymentPayload as { erp_complete_error?: unknown })
      : {};
  const erpFailed = Boolean(payload.erp_complete_error) && !session.erpBillId;
  if (erpFailed) return;
  try {
    await cancelOnErp({
      checkoutSessionId: session.id,
      cancelReason: reasonLabel,
    });
  } catch (err) {
    const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 0;
    const message = err instanceof Error ? err.message : 'ERP cancel failed';
    if (status === 404 && /no website reservation/i.test(message)) return;
    throw httpError(
      `Could not restock this order in ERP, so the cancel was not completed. ${message}`,
      status >= 400 ? status : 502,
    );
  }
}

async function restockCancelledSale(session: SessionRow) {
  await markTagsRestocked(parseTags(session.tagNumber)).catch(() => undefined);
  await reversePromoRedemptions(session.id).catch((err) => {
    console.error('[cancel] promo reverse failed', session.id, err);
  });
}

export async function cancelPaidOrder(input: {
  sessionId: string;
  actor: 'customer' | 'admin';
  customerId?: string;
  reasonCode: unknown;
  reasonText?: unknown;
}) {
  const reason = parseCancelReason({
    reason_code: input.reasonCode,
    reason_text: input.reasonText,
  });
  const session = await loadSession(input.sessionId);
  if (input.actor === 'customer') {
    if (!input.customerId || session.websiteCustomerId !== input.customerId) {
      throw httpError('Order not found', 404);
    }
  }

  const codOrder = isCodOrder(session);

  if (isPaidCancelled(session)) {
    if (!codOrder && session.refundStatus !== 'processed') {
      try {
        const refunded = await startOrderRefund(session.id);
        return { session: refunded, newlyCancelled: false };
      } catch {
        return { session: await loadSession(session.id), newlyCancelled: false };
      }
    }
    return { session, newlyCancelled: false };
  }

  const allowed = input.actor === 'admin' ? ADMIN_CANCEL_STATUSES : CUSTOMER_CANCEL_STATUSES;
  if (!(allowed as readonly string[]).includes(session.status)) {
    throw httpError(
      input.actor === 'customer'
        ? 'This order can be cancelled only while it is confirmed. Contact us if it is already being packed.'
        : 'This order can be cancelled only before it is dispatched.',
      409,
    );
  }

  if (!codOrder) {
    await assertPaymentMatchesOrder(session);
  }

  const previousStatus = session.status;
  const now = new Date();
  const [claimed] = await db
    .update(checkoutSessions)
    .set({
      status: 'cancelled',
      cancelledAt: now,
      cancelReasonCode: reason.code,
      cancelReasonText: reason.text,
      cancelledBy: input.actor,
      refundStatus: codOrder ? null : 'pending',
      refundAmount: codOrder ? null : String(refundAmountInr(session)),
      refundIdempotencyKey: codOrder ? null : idempotencyKeyFor(session.id),
      refundError: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(checkoutSessions.id, session.id),
        inArray(checkoutSessions.status, [...allowed]),
        isNull(checkoutSessions.cancelledAt),
      ),
    )
    .returning();

  if (!claimed) {
    const again = await loadSession(session.id);
    if (isPaidCancelled(again)) return { session: again, newlyCancelled: false };
    throw httpError('This order could not be cancelled', 409);
  }

  try {
    await cancelErpSale(claimed, reason.label);
  } catch (err) {
    await db
      .update(checkoutSessions)
      .set({
        status: previousStatus,
        cancelledAt: null,
        cancelReasonCode: null,
        cancelReasonText: null,
        cancelledBy: null,
        refundStatus: null,
        refundAmount: null,
        refundIdempotencyKey: null,
        refundError: null,
        updatedAt: new Date(),
      })
      .where(and(eq(checkoutSessions.id, claimed.id), eq(checkoutSessions.status, 'cancelled')));
    throw err;
  }

  await restockCancelledSale(claimed);

  if (codOrder) {
    return { session: claimed, newlyCancelled: true };
  }

  try {
    const refunded = await startOrderRefund(claimed.id);
    return { session: refunded, newlyCancelled: true };
  } catch (err) {
    console.error('[cancel] refund failed after order cancel', claimed.id, err);
    return { session: await loadSession(claimed.id), newlyCancelled: true };
  }
}

export async function applyRefundWebhook(input: {
  refundId: string;
  paymentId: string;
  status: string;
  amountPaise?: number;
}) {
  const refundId = String(input.refundId || '').trim();
  const paymentId = String(input.paymentId || '').trim();
  if (!refundId && !paymentId) return null;

  let session: SessionRow | undefined;
  if (refundId) {
    const byRefund = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.razorpayRefundId, refundId))
      .limit(1);
    session = byRefund[0];
  }
  if (!session && paymentId) {
    const byPayment = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.razorpayPaymentId, paymentId))
      .limit(1);
    session = byPayment[0];
  }
  if (!session || !isPaidCancelled(session)) return null;

  if (session.razorpayPaymentId && paymentId && session.razorpayPaymentId !== paymentId) {
    console.warn('[refund-webhook] payment mismatch', session.id, paymentId);
    return session;
  }
  if (input.amountPaise != null) {
    const expected = inrToPaise(refundAmountInr(session));
    if (input.amountPaise !== expected) {
      console.warn('[refund-webhook] amount mismatch', session.id, input.amountPaise, expected);
      return session;
    }
  }

  const status = refundStatusFromGateway(input.status);
  const [updated] = await db
    .update(checkoutSessions)
    .set({
      razorpayRefundId: refundId || session.razorpayRefundId,
      refundStatus: status,
      refundError: status === 'failed' ? 'Refund failed at Razorpay' : null,
      refundedAt: status === 'processed' ? session.refundedAt || new Date() : session.refundedAt,
      updatedAt: new Date(),
    })
    .where(eq(checkoutSessions.id, session.id))
    .returning();
  return updated || session;
}

export function publicCancelFields(session: SessionRow) {
  return {
    cancelled_at: session.cancelledAt,
    cancel_reason_code: session.cancelReasonCode,
    cancel_reason: cancelReasonLabel(session.cancelReasonCode, session.cancelReasonText),
    cancelled_by: session.cancelledBy,
    refund_status: session.refundStatus,
    refund_amount: session.refundAmount != null ? Number(session.refundAmount) : null,
    refunded_at: session.refundedAt,
    can_cancel_customer: session.status === 'paid',
    can_cancel_admin: session.status === 'paid' || session.status === 'packed',
  };
}
