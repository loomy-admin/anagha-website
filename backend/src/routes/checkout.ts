import { Router, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/index.js';
import { cachedCatalogItems, checkoutSessions, razorpayWebhookEvents } from '../db/schema.js';
import { toPublicItem } from '../lib/catalogStore.js';
import { reserveOnErp, releaseOnErp, completeOnErp } from '../lib/erpWebstore.js';
import { markTagsReserved, markTagsReleased, markTagsSold } from '../lib/websiteInventory.js';
import { requireCustomer, requireAdmin } from '../lib/customerAuth.js';
import { resolveShippingMethod, getShippingConfig } from './shippingConfig.js';
import {
  createRazorpayOrder,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  razorpayWebhookConfigured,
  fetchRazorpayPayment,
} from '../lib/razorpay.js';
import { sendOrderInvoice, sendOrderConfirmationEmail, sendOrderTrackingEmail, sendOrderCancelledEmail } from '../lib/mailer.js';
import { quotePromotions, recordPromoRedemptions, type AppliedPromo } from '../lib/promotions.js';
import { CANCEL_REASONS } from '../lib/cancelReasons.js';
import { CONFIRMED, isPlacedOrderStatus, PENDING_CONFIRMATION, PLACED_ORDER_STATUSES } from '../lib/orderStatus.js';
import {
  applyRefundWebhook,
  cancelPaidOrder,
  isPaidCancelled,
  publicCancelFields,
  startOrderRefund,
} from '../lib/orderCancel.js';

const router = Router();

function visibleOrderStatus() {
  return or(
    inArray(checkoutSessions.status, PLACED_ORDER_STATUSES),
    and(eq(checkoutSessions.status, 'cancelled'), isNotNull(checkoutSessions.cancelledAt)),
  );
}

/** Statuses we can still mark paid after Razorpay has captured money. */
const PAYABLE_STATUSES = [
  'pending',
  'payment_initiated',
  'cancelled',
  'failed',
  'expired',
] as const;

/** Express 5 types params as string | string[]; Drizzle eq() needs a string. */
function paramId(req: Request, name = 'id'): string {
  const raw = req.params[name];
  return Array.isArray(raw) ? String(raw[0] || '') : String(raw || '');
}

function handle(err: unknown, res: Response) {
  const obj = typeof err === 'object' && err ? (err as Record<string, unknown>) : null;
  const status =
    obj && ('status' in obj || 'statusCode' in obj)
      ? Number(obj.status || obj.statusCode) || 500
      : 500;

  let message = 'Checkout failed';
  if (err instanceof Error && err.message) {
    message = err.message;
  } else if (obj?.error && typeof obj.error === 'object') {
    const nested = obj.error as Record<string, unknown>;
    message = String(nested.description || nested.message || nested.code || message);
  } else if (obj && typeof obj.message === 'string') {
    message = obj.message;
  } else if (typeof err === 'string') {
    message = err;
  }

  console.error('[checkout]', status, message, err);
  res.status(status).json({ error: message });
}

function parseTagNumbers(tagNumber: string): string[] {
  return String(tagNumber || '')
    .split('|')
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
}

function namesFromLines(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((line) => {
      if (!line || typeof line !== 'object') return '';
      const row = line as {
        description?: unknown;
        name?: unknown;
        article?: unknown;
        product_name?: unknown;
      };
      return String(
        row.name || row.product_name || row.article || row.description || '',
      ).trim();
    })
    .filter(Boolean);
}

function itemNamesFromPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as {
    items?: unknown;
    item_names?: unknown;
    complete?: { bill?: { items?: unknown }; items?: unknown };
  };

  if (Array.isArray(root.item_names)) {
    const named = root.item_names
      .map((n) => String(n || '').trim())
      .filter(Boolean);
    if (named.length) return named;
  }

  const fromCart = namesFromLines(root.items);
  if (fromCart.length) return fromCart;

  const fromBill = namesFromLines(root.complete?.bill?.items);
  if (fromBill.length) return fromBill;

  return namesFromLines(root.complete?.items);
}

/** Website bill page (header/footer + embed). */
function billUrlFor(billId: string | null | undefined) {
  const id = String(billId || '').trim();
  if (!id) return null;
  return `/api/site/invoice/${encodeURIComponent(id)}`;
}

function orderIdFor(row: typeof checkoutSessions.$inferSelect) {
  return String(row.erpBillNumber || `AJ-${String(row.id).slice(0, 8).toUpperCase()}`);
}

function publicLineItems(row: typeof checkoutSessions.$inferSelect) {
  const tagNumbers = parseTagNumbers(row.tagNumber);
  const names = itemNamesFromPayload(row.paymentPayload);
  const payload =
    row.paymentPayload && typeof row.paymentPayload === 'object'
      ? (row.paymentPayload as { items?: unknown })
      : {};
  const fromCart = Array.isArray(payload.items) ? payload.items : [];
  if (fromCart.length) {
    return fromCart.map((line, idx) => {
      const item = line && typeof line === 'object' ? (line as Record<string, unknown>) : {};
      const tag = String(item.tag_number || tagNumbers[idx] || '').trim().toUpperCase();
      const name = String(
        item.name || item.product_name || item.article || item.description || names[idx] || 'Jewellery',
      ).trim();
      const price = Number(item.display_price ?? item.item_total ?? item.mrp ?? item.price);
      return {
        name,
        tag_number: tag,
        display_price: Number.isFinite(price) ? price : null,
        image_url: String(item.image_url || item.pos_image_url || '').trim() || null,
      };
    });
  }
  return tagNumbers.map((tag, idx) => ({
    name: names[idx] || 'Jewellery',
    tag_number: tag,
  }));
}

function asAddressObject(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (Array.isArray(raw)) {
    const rows = raw.filter((row) => row && typeof row === 'object') as Record<string, unknown>[];
    const preferred = rows.find((row) => row.isDefault) || rows[0];
    return preferred ? { ...preferred } : {};
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.addresses)) return asAddressObject(obj.addresses);
    return { ...obj };
  }
  return {};
}

function promoFromPayload(payload: unknown) {
  if (!payload || typeof payload !== 'object') return null;
  const promo = (payload as { promo?: unknown }).promo;
  return promo && typeof promo === 'object' ? (promo as { discount?: unknown }) : null;
}

function paymentProviderFor(row: typeof checkoutSessions.$inferSelect): 'razorpay' | 'cod' {
  const payload =
    row.paymentPayload && typeof row.paymentPayload === 'object'
      ? (row.paymentPayload as { provider?: unknown; mode?: unknown; payment_method?: unknown })
      : null;
  const raw = String(payload?.provider || payload?.mode || payload?.payment_method || '').toLowerCase();
  if (raw === 'cod') return 'cod';
  if (String(row.razorpayPaymentId || '').startsWith('COD-')) return 'cod';
  return 'razorpay';
}

function publicSession(row: typeof checkoutSessions.$inferSelect) {
  const tagNumbers = parseTagNumbers(row.tagNumber);
  const items = publicLineItems(row);
  const itemNames = items.map((item) => item.name).filter(Boolean);
  const itemsAmount = Number(row.itemsAmount ?? row.amount);
  const shippingAmount = Number(row.shippingAmount || 0);
  const orderId = orderIdFor(row);
  const confirmedAt = (row.paymentPayload as { confirmed_at?: string } | null)?.confirmed_at;
  return {
    id: row.id,
    order_id: orderId,
    status: row.status,
    tag_number: tagNumbers[0] || row.tagNumber,
    tag_numbers: tagNumbers,
    item_names: itemNames,
    items,
    amount: Number(row.amount),
    items_amount: Number.isFinite(itemsAmount) ? itemsAmount : Number(row.amount),
    shipping_amount: Number.isFinite(shippingAmount) ? shippingAmount : 0,
    shipping_method_id: row.shippingMethodId,
    shipping_method_name: row.shippingMethodName,
    shipping_eta: row.shippingEta || null,
    promo: promoFromPayload(row.paymentPayload),
    currency: row.currency,
    customer_name: row.customerName,
    customer_mobile: row.customerMobile,
    customer_email: row.customerEmail,
    erp_bill_id: row.erpBillId || row.id,
    erp_bill_number: orderId,
    bill_url: billUrlFor(row.erpBillId || row.id),
    shipping_address: asAddressObject(row.shippingAddress),
    courier_name: row.courierName,
    tracking_number: row.trackingNumber,
    tracking_url: row.trackingUrl,
    confirmed_at: confirmedAt ?? null,
    packed_at: row.packedAt,
    shipped_at: row.shippedAt,
    out_for_delivery_at: row.outForDeliveryAt,
    delivered_at: row.deliveredAt,
    expires_at: row.expiresAt,
    created_at: row.createdAt,
    payment_provider: paymentProviderFor(row),
    ...publicCancelFields(row),
  };
}

async function withCatalogLines<T extends { items: Array<{ tag_number: string; image_url?: string | null; display_price?: number | null }> }>(
  pub: T,
) {
  const tags = [...new Set(pub.items.map((item) => String(item.tag_number || '').trim().toUpperCase()).filter(Boolean))];
  if (!tags.length) return pub;
  try {
    const rows = await db
      .select()
      .from(cachedCatalogItems)
      .where(inArray(cachedCatalogItems.tagNumber, tags));
    const byTag = new Map(rows.map((row) => [row.tagNumber, toPublicItem(row)]));
    return {
      ...pub,
      items: pub.items.map((item) => {
        const catalog = byTag.get(String(item.tag_number || '').trim().toUpperCase());
        if (!catalog) return item;
        return {
          ...item,
          image_url: item.image_url || catalog.image_url || catalog.pos_image_url || null,
          display_price: item.display_price ?? catalog.display_price ?? null,
        };
      }),
    };
  } catch {
    return pub;
  }
}

async function withDeliveryEta(row: typeof checkoutSessions.$inferSelect) {
  const pub = await withCatalogLines(publicSession(row));
  if (pub.shipping_eta) return pub;
  const methodId = String(row.shippingMethodId || '').trim();
  if (!methodId) return pub;
  try {
    const { methods } = await getShippingConfig();
    const match = methods.find((m) => m.id === methodId);
    return { ...pub, shipping_eta: match?.eta || null };
  } catch {
    return pub;
  }
}

async function finalizePaidSession(
  sessionId: string,
  paymentRef: string,
): Promise<{ session: typeof checkoutSessions.$inferSelect; newlyPaid: boolean }> {
  const rows = await db
    .select()
    .from(checkoutSessions)
    .where(eq(checkoutSessions.id, sessionId))
    .limit(1);
  const session = rows[0];
  if (!session) {
    throw Object.assign(new Error('Checkout session not found'), { status: 404 });
  }
  if (isPlacedOrderStatus(session.status)) {
    return { session, newlyPaid: false };
  }
  if (isPaidCancelled(session)) {
    throw Object.assign(new Error('This order was cancelled and cannot be marked paid again'), {
      status: 409,
    });
  }
  if (!(PAYABLE_STATUSES as readonly string[]).includes(session.status)) {
    throw Object.assign(new Error(`Session cannot be completed from status ${session.status}`), {
      status: 409,
    });
  }
  if (!session.customerName || !session.customerMobile) {
    throw Object.assign(new Error('Customer details missing on session'), { status: 400 });
  }

  // Payment is already captured here, so an ERP failure must not lose the order.
  let complete: { bill?: { id?: string; bill_number?: string; items?: unknown[] } } | null = null;
  let completeError: string | null = null;
  try {
    complete = await completeOnErp({
      checkoutSessionId: session.id,
      paymentRef,
      paidAmount: Number(session.itemsAmount || session.amount),
      discountAmount: Number(promoFromPayload(session.paymentPayload)?.discount ?? 0),
      paymentMethod: paymentProviderFor(session),
      customer: {
        name: session.customerName,
        mobile: session.customerMobile,
        email: session.customerEmail || undefined,
      },
    });
    if (!complete?.bill?.id) throw new Error('ERP checkout returned no sale bill');
  } catch (err) {
    completeError = err instanceof Error ? err.message : 'ERP complete failed';
    console.error('[checkout] ERP complete failed after payment', session.id, paymentRef, err);
  }

  await markTagsSold(parseTagNumbers(session.tagNumber)).catch(() => undefined);

  const prevPayload =
    session.paymentPayload && typeof session.paymentPayload === 'object'
      ? (session.paymentPayload as Record<string, unknown>)
      : {};

  const billItems = Array.isArray(complete?.bill?.items) ? complete.bill.items : [];
  const cartItems = Array.isArray(prevPayload.items) ? prevPayload.items : [];
  const itemNames = namesFromLines(billItems.length ? billItems : cartItems);

  // Only one of the checkout handler and webhook should place the order and send the invoice.
  const [updated] = await db
    .update(checkoutSessions)
    .set({
      status: PENDING_CONFIRMATION,
      razorpayPaymentId: paymentRef,
      erpBillId: complete?.bill?.id || null,
      erpBillNumber: complete?.bill?.bill_number || null,
      paymentPayload: {
        ...prevPayload,
        items: cartItems.length ? cartItems : billItems,
        item_names: itemNames,
        complete,
        erp_complete_error: completeError,
        paymentRef,
      },
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(checkoutSessions.id, session.id),
        inArray(checkoutSessions.status, PAYABLE_STATUSES),
        isNull(checkoutSessions.cancelledAt),
      ),
    )
    .returning();

  if (!updated) {
    const again = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, session.id))
      .limit(1);
    if (!again[0]) {
      throw Object.assign(new Error('Checkout session not found'), { status: 404 });
    }
    return { session: again[0], newlyPaid: false };
  }

  const payload =
    updated.paymentPayload && typeof updated.paymentPayload === 'object'
      ? (updated.paymentPayload as { promo?: { offer?: AppliedPromo | null; coupon?: AppliedPromo | null } })
      : {};
  await recordPromoRedemptions({
    sessionId: updated.id,
    customerId: updated.websiteCustomerId,
    offer: payload.promo?.offer || null,
    coupon: payload.promo?.coupon || null,
  });

  return { session: updated, newlyPaid: true };
}

/** POST /api/checkout/session — reserve ERP item(s) + Razorpay order (auth required). */
router.post('/session', requireCustomer, async (req: Request, res: Response) => {
  try {
    const customer = req.customer!;
    const fromList = Array.isArray(req.body.tag_numbers) ? req.body.tag_numbers : [];
    const tags = [
      ...fromList.map((t: unknown) => String(t || '').trim().toUpperCase()),
      String(req.body.tag_number || '').trim().toUpperCase(),
    ].filter(Boolean);
    const uniqueTags = [...new Set(tags)];
    const name = customer.name;
    const mobile = customer.mobile;
    const email = customer.email;

    if (!uniqueTags.length) {
      return res.status(400).json({ error: 'tag_number or tag_numbers is required' });
    }
    if (uniqueTags.length > 20) {
      return res.status(400).json({ error: 'Maximum 20 items per checkout' });
    }
    if (!name || !mobile) {
      return res.status(400).json({ error: 'Account is missing name or mobile' });
    }
    const paymentMethod = String(req.body.payment_method || 'razorpay').trim().toLowerCase();
    if (paymentMethod !== 'razorpay' && paymentMethod !== 'cod') {
      return res.status(400).json({ error: 'Unsupported payment_method' });
    }

    const sessionId = uuidv4();
    const receipt = `ANAGHA-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    const releaseHold = async () => {
      await releaseOnErp(sessionId).catch(() => undefined);
      await markTagsReleased(uniqueTags).catch(() => undefined);
    };

    const reserved = await reserveOnErp({
      checkoutSessionId: sessionId,
      tags: uniqueTags,
    });
    await markTagsReserved(uniqueTags).catch(() => undefined);

    const reservedAmount = Number(reserved.total_amount);
    if (!Number.isFinite(reservedAmount) || reservedAmount <= 0) {
      await releaseHold();
      return res.status(400).json({ error: 'Reserved item has invalid amount' });
    }

    let promoQuote;
    try {
      promoQuote = await quotePromotions({
        tags: uniqueTags,
        couponCode: req.body.coupon_code,
        offerCode: req.body.offer_code,
        offerId: req.body.offer_id,
        skipOffer: Boolean(req.body.skip_offer),
        skipCoupon: Boolean(req.body.skip_coupon),
        customerId: customer.id,
      });
    } catch (promoErr) {
      await releaseHold();
      throw promoErr;
    }
    const catalogSubtotal = Number(promoQuote.items_subtotal) || 0;
    let discount = Number(promoQuote.discount) || 0;
    if (catalogSubtotal > 0 && Math.abs(catalogSubtotal - reservedAmount) > 0.009) {
      discount = Math.round(discount * (reservedAmount / catalogSubtotal) * 100) / 100;
    }
    discount = Math.min(reservedAmount, Math.max(0, discount));
    const itemsAmount = Math.max(0, Math.round((reservedAmount - discount) * 100) / 100);
    if (itemsAmount <= 0) {
      await releaseHold();
      return res.status(400).json({ error: 'Order total must be at least ₹1 after offers' });
    }
    const promo = {
      offer: promoQuote.offer,
      coupon: promoQuote.coupon,
      discount,
      items_subtotal: reservedAmount,
    };

    let shipping;
    try {
      shipping = await resolveShippingMethod(req.body.shipping_method_id);
    } catch (shipErr) {
      await releaseHold();
      throw shipErr;
    }
    const shippingAmount = Number(shipping.charge) || 0;
    const amount = itemsAmount + shippingAmount;

    const selectedAddress = asAddressObject(
      req.body.shippingAddress || customer.shippingAddress,
    );

    const lines = Array.isArray(reserved.items) ? reserved.items : [];
    const line = lines[0];
    const expiresAt = reserved.expires_at ? new Date(reserved.expires_at) : null;
    const tagKey = uniqueTags.join('|');

    try {
      await db.insert(checkoutSessions).values({
        id: sessionId,
        status: 'pending',
        tagNumber: tagKey,
        inventoryId: line?.inventory_id ? String(line.inventory_id) : null,
        amount: String(amount),
        itemsAmount: String(itemsAmount),
        shippingAmount: String(shippingAmount),
        shippingMethodId: shipping.id,
        shippingMethodName: shipping.name,
        shippingEta: shipping.eta || null,
        currency: 'INR',
        websiteCustomerId: customer.id,
        customerName: name,
        customerMobile: mobile,
        customerEmail: email || null,
        shippingAddress: selectedAddress,
        paymentPayload:
          paymentMethod === 'cod'
            ? { mode: 'cod', provider: 'cod', payment_method: 'cod', cart_tags: uniqueTags, items: lines, promo }
            : { cart_tags: uniqueTags, items: lines, promo },
        expiresAt,
      });

      if (paymentMethod === 'cod') {
        const codRef = `COD-${sessionId.slice(0, 8).toUpperCase()}`;
        const { session: updated, newlyPaid } = await finalizePaidSession(sessionId, codRef);
        if (newlyPaid) queueOrderInvoice(updated);
        return res.json({
          data: {
            session: await withDeliveryEta(updated),
            payment: { mode: 'cod', provider: 'cod' },
          },
        });
      }

      const rzp = await createRazorpayOrder({
        amountInr: amount,
        receipt: receipt.slice(0, 40),
        sessionId,
        notes: {
          tag_number: uniqueTags[0],
          tag_count: String(uniqueTags.length),
          shipping_method: shipping.id,
        },
        customer: {
          name,
          email: email || undefined,
          contact: mobile,
        },
      });

      const payment = {
        ...(rzp as unknown as Record<string, unknown>),
        cart_tags: uniqueTags,
        items: lines,
        promo,
      };

      await db
        .update(checkoutSessions)
        .set({
          status: 'payment_initiated',
          razorpayOrderId: rzp.orderId,
          paymentPayload: payment,
          updatedAt: new Date(),
        })
        .where(eq(checkoutSessions.id, sessionId));

      const rows = await db
        .select()
        .from(checkoutSessions)
        .where(eq(checkoutSessions.id, sessionId))
        .limit(1);

      res.json({
        data: {
          session: await withDeliveryEta(rows[0]),
          payment,
        },
      });
    } catch (inner) {
      await releaseHold();
      await db
        .update(checkoutSessions)
        .set({ status: 'failed', updatedAt: new Date() })
        .where(eq(checkoutSessions.id, sessionId))
        .catch(() => undefined);
      throw inner;
    }
  } catch (err) {
    handle(err, res);
  }
});

/** GET /api/checkout/cancel-reasons — default reasons plus Other */
router.get('/cancel-reasons', (_req: Request, res: Response) => {
  res.json({ data: CANCEL_REASONS });
});

/** GET /api/checkout/my-orders — purchase history for signed-in customer */
router.get('/my-orders', requireCustomer, async (req: Request, res: Response) => {
  try {
    const customer = req.customer!;
    const rows = await db
      .select()
      .from(checkoutSessions)
      .where(
        and(
          eq(checkoutSessions.websiteCustomerId, customer.id),
          visibleOrderStatus(),
        ),
      )
      .orderBy(desc(checkoutSessions.createdAt))
      .limit(50);

    res.json({ data: await Promise.all(rows.map(withDeliveryEta)) });
  } catch (err) {
    handle(err, res);
  }
});

/** GET /api/checkout/my-orders/:id — one order for the signed-in customer */
router.get('/my-orders/:id', requireCustomer, async (req: Request, res: Response) => {
  try {
    const customer = req.customer!;
    const rows = await db
      .select()
      .from(checkoutSessions)
      .where(
        and(
          eq(checkoutSessions.id, paramId(req)),
          eq(checkoutSessions.websiteCustomerId, customer.id),
          visibleOrderStatus(),
        ),
      )
      .limit(1);
    if (!rows[0]) return res.status(404).json({ error: 'Order not found' });
    res.json({ data: await withDeliveryEta(rows[0]) });
  } catch (err) {
    handle(err, res);
  }
});

/** POST /api/checkout/my-orders/:id/cancel — cancel before packing */
router.post('/my-orders/:id/cancel', requireCustomer, async (req: Request, res: Response) => {
  try {
    const customer = req.customer!;
    const { session: updated, newlyCancelled } = await cancelPaidOrder({
      sessionId: paramId(req),
      actor: 'customer',
      customerId: customer.id,
      reasonCode: req.body.reason_code,
      reasonText: req.body.reason_text,
    });
    if (newlyCancelled) queueCancelledEmail(updated);
    res.json({ data: await withDeliveryEta(updated) });
  } catch (err) {
    handle(err, res);
  }
});

/** GET /api/checkout/session/:id */
router.get('/session/:id', async (req: Request, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, paramId(req)))
      .limit(1);
    if (!rows[0]) return res.status(404).json({ error: 'Session not found' });
    res.json({ data: await withDeliveryEta(rows[0]) });
  } catch (err) {
    handle(err, res);
  }
});

/** POST /api/checkout/session/:id/cancel — release ERP hold */
router.post('/session/:id/cancel', async (req: Request, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, paramId(req)))
      .limit(1);
    const session = rows[0];
    if (!session) return res.status(404).json({ error: 'Session not found' });
    if (isPlacedOrderStatus(session.status) || isPaidCancelled(session)) {
      return res.status(409).json({ error: 'Use order cancellation for a placed order' });
    }

    const [updated] = await db
      .update(checkoutSessions)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(and(eq(checkoutSessions.id, session.id), eq(checkoutSessions.status, session.status)))
      .returning();

    if (!updated) return res.status(409).json({ error: 'Checkout status changed. Refresh the order and try again.' });
    await releaseOnErp(session.id).catch(() => undefined);
    await markTagsReleased(parseTagNumbers(session.tagNumber)).catch(() => undefined);
    res.json({ data: publicSession(updated) });
  } catch (err) {
    handle(err, res);
  }
});

/**
 * POST /api/checkout/session/:id/confirm-razorpay
 * After Standard Checkout success handler.
 * Body: razorpay_order_id, razorpay_payment_id, razorpay_signature
 */
router.post('/session/:id/confirm-razorpay', async (req: Request, res: Response) => {
  try {
    const sessionId = paramId(req);
    const orderId = String(req.body.razorpay_order_id || '').trim();
    const paymentId = String(req.body.razorpay_payment_id || '').trim();
    const signature = String(req.body.razorpay_signature || '').trim();

    const rows = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, sessionId))
      .limit(1);
    const session = rows[0];
    if (!session) return res.status(404).json({ error: 'Session not found' });
    if (isPaidCancelled(session)) {
      return res.status(409).json({ error: 'This order was cancelled' });
    }
    if (isPlacedOrderStatus(session.status)) {
      return res.json({ data: await withDeliveryEta(session) });
    }

    if (!orderId || !paymentId || !signature) {
      return res.status(400).json({
        error: 'razorpay_order_id, razorpay_payment_id and razorpay_signature are required',
      });
    }

    const expectedOrderId = String(session.razorpayOrderId || '');
    if (expectedOrderId && expectedOrderId !== orderId) {
      return res.status(400).json({ error: 'Order id does not match this checkout session' });
    }

    const ok = verifyRazorpayPaymentSignature({ orderId, paymentId, signature });
    if (!ok) {
      await releaseOnErp(session.id).catch(() => undefined);
      await markTagsReleased(parseTagNumbers(session.tagNumber)).catch(() => undefined);
      await db
        .update(checkoutSessions)
        .set({ status: 'failed', updatedAt: new Date() })
        .where(eq(checkoutSessions.id, session.id));
      return res.status(402).json({ error: 'Invalid Razorpay payment signature' });
    }

    try {
      const payment = await fetchRazorpayPayment(paymentId);
      const payStatus = String(payment.status || '').toLowerCase();
      const payOrder = String(payment.order_id || '');
      if (payOrder && payOrder !== orderId) {
        return res.status(400).json({ error: 'Payment does not belong to this order' });
      }
      if (payStatus && payStatus !== 'captured' && payStatus !== 'authorized') {
        return res.status(402).json({
          error: `Payment status is ${payStatus}`,
          data: { session: publicSession(session) },
        });
      }
    } catch (fetchErr) {
      console.warn('[razorpay] payment fetch failed after signature ok', fetchErr);
    }

    const { session: updated, newlyPaid } = await finalizePaidSession(session.id, paymentId);

    if (newlyPaid) queueOrderInvoice(updated);

    res.json({ data: await withDeliveryEta(updated) });
  } catch (err) {
    handle(err, res);
  }
});

function webhookEntity(body: Record<string, unknown>, key: string) {
  const payload = body.payload && typeof body.payload === 'object'
    ? (body.payload as Record<string, unknown>)
    : {};
  const wrap = payload[key] && typeof payload[key] === 'object'
    ? (payload[key] as Record<string, unknown>)
    : {};
  return wrap.entity && typeof wrap.entity === 'object'
    ? (wrap.entity as Record<string, unknown>)
    : {};
}

function paymentEntityFromWebhook(body: Record<string, unknown>) {
  return {
    payment: webhookEntity(body, 'payment'),
    order: webhookEntity(body, 'order'),
    refund: webhookEntity(body, 'refund'),
  };
}

async function rememberWebhookEvent(req: Request, raw: Buffer, event: string) {
  const headerId = String(req.headers['x-razorpay-event-id'] || '').trim();
  const id = headerId || crypto.createHash('sha256').update(raw).digest('hex');
  try {
    await db.insert(razorpayWebhookEvents).values({ id, event: event || 'unknown' });
    return { duplicate: false, id };
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/duplicate|razorpay_webhook_events/i.test(message)) {
      return { duplicate: true, id };
    }
    throw err;
  }
}

/**
 * Razorpay server-to-server webhook (raw body required for signature).
 * Mounted in index.ts with express.raw before express.json.
 * Covers: money captured but browser never called confirm-razorpay.
 */
export async function razorpayWebhookHandler(req: Request, res: Response) {
  try {
    if (!razorpayWebhookConfigured()) {
      console.warn('[razorpay-webhook] RAZORPAY_WEBHOOK_SECRET not set');
      return res.status(503).json({ error: 'Webhook secret not configured' });
    }

    const raw = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === 'string' ? req.body : '', 'utf8');
    const signature = String(req.headers['x-razorpay-signature'] || '');
    if (!verifyRazorpayWebhookSignature(raw, signature)) {
      return res.status(400).json({ error: 'Invalid webhook signature' });
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    } catch {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }

    const event = String(body.event || '');
    const remembered = await rememberWebhookEvent(req, raw, event);
    if (remembered.duplicate) {
      return res.status(200).json({ ok: true, duplicate: true, event });
    }

    if (event === 'refund.created' || event === 'refund.processed' || event === 'refund.failed') {
      const { refund, payment } = paymentEntityFromWebhook(body);
      const refundId = String(refund.id || '').trim();
      const paymentId = String(refund.payment_id || payment.id || '').trim();
      const amountPaise = Number(refund.amount);
      const updated = await applyRefundWebhook({
        refundId,
        paymentId,
        status: event === 'refund.failed' ? 'failed' : String(refund.status || (event === 'refund.processed' ? 'processed' : 'pending')),
        amountPaise: Number.isFinite(amountPaise) ? amountPaise : undefined,
      });
      return res.status(200).json({
        ok: true,
        event,
        session_id: updated?.id || null,
        refund_status: updated?.refundStatus || null,
      });
    }

    if (event !== 'payment.captured' && event !== 'order.paid') {
      return res.status(200).json({ ok: true, ignored: event || 'unknown' });
    }

    const { payment, order } = paymentEntityFromWebhook(body);
    const paymentId = String(payment.id || '').trim();
    const orderId = String(payment.order_id || order.id || '').trim();
    const payStatus = String(payment.status || '').toLowerCase();
    const notes =
      (payment.notes && typeof payment.notes === 'object'
        ? (payment.notes as Record<string, unknown>)
        : null) ||
      (order.notes && typeof order.notes === 'object'
        ? (order.notes as Record<string, unknown>)
        : null) ||
      {};
    const noteSessionId = String(notes.session_id || '').trim();

    if (event === 'payment.captured' && payStatus && payStatus !== 'captured') {
      return res.status(200).json({ ok: true, ignored: `payment status ${payStatus}` });
    }
    if (!paymentId && !orderId && !noteSessionId) {
      return res.status(200).json({ ok: true, ignored: 'missing payment identifiers' });
    }

    let session: typeof checkoutSessions.$inferSelect | undefined;
    if (orderId) {
      const byOrder = await db
        .select()
        .from(checkoutSessions)
        .where(eq(checkoutSessions.razorpayOrderId, orderId))
        .limit(1);
      session = byOrder[0];
    }
    if (!session && noteSessionId) {
      const byId = await db
        .select()
        .from(checkoutSessions)
        .where(eq(checkoutSessions.id, noteSessionId))
        .limit(1);
      session = byId[0];
    }
    if (!session) {
      console.warn('[razorpay-webhook] no checkout session for', { event, orderId, paymentId, noteSessionId });
      return res.status(200).json({ ok: true, ignored: 'session not found' });
    }

    if (isPlacedOrderStatus(session.status)) {
      return res.status(200).json({ ok: true, already: session.status, session_id: session.id });
    }
    if (isPaidCancelled(session)) {
      return res.status(200).json({ ok: true, ignored: 'order cancelled', session_id: session.id });
    }

    const ref = paymentId || String(session.razorpayPaymentId || orderId);
    const { session: updated, newlyPaid } = await finalizePaidSession(session.id, ref);
    if (newlyPaid) {
      console.log('[razorpay-webhook] finalized paid session', updated.id, 'via', event);
      queueOrderInvoice(updated);
    }

    return res.status(200).json({ ok: true, session_id: updated.id, newly_paid: newlyPaid });
  } catch (err) {
    console.error('[razorpay-webhook]', err);
    const headerId = String(req.headers['x-razorpay-event-id'] || '').trim();
    const raw = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === 'string' ? req.body : '', 'utf8');
    const eventId = headerId || crypto.createHash('sha256').update(raw).digest('hex');
    await db.delete(razorpayWebhookEvents).where(eq(razorpayWebhookEvents.id, eventId)).catch(() => undefined);
    const message = err instanceof Error ? err.message : 'Webhook handler failed';
    return res.status(500).json({ error: message });
  }
}

/** GET /api/checkout/session/:id/payment — payload for /checkout/pay */
router.get('/session/:id/payment', async (req: Request, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, paramId(req)))
      .limit(1);
    const session = rows[0];
    if (!session) return res.status(404).json({ error: 'Session not found' });
    if (isPlacedOrderStatus(session.status)) {
      return res.json({ data: { session: await withDeliveryEta(session), payment: null } });
    }
    if (session.status !== 'pending' && session.status !== 'payment_initiated') {
      return res.status(409).json({ error: `Session is ${session.status}` });
    }
    const payment =
      session.paymentPayload && typeof session.paymentPayload === 'object'
        ? session.paymentPayload
        : null;
    res.json({ data: { session: await withDeliveryEta(session), payment } });
  } catch (err) {
    handle(err, res);
  }
});

function itemsFromSession(session: typeof checkoutSessions.$inferSelect) {
  const payload = session.paymentPayload && typeof session.paymentPayload === 'object'
    ? (session.paymentPayload as Record<string, unknown>)
    : {};
  return Array.isArray(payload.items) ? payload.items : [];
}

function queueOrderInvoice(session: typeof checkoutSessions.$inferSelect) {
  void sendOrderInvoice(session, itemsFromSession(session)).catch((err) => {
    console.error('[checkout] invoice email failed', err);
  });
}

function queueCancelledEmail(session: typeof checkoutSessions.$inferSelect | undefined) {
  if (!session?.customerEmail) {
    console.warn('[checkout] skip cancel email — no customer email', session?.id);
    return;
  }
  sendOrderCancelledEmail(session, itemsFromSession(session)).catch((err) => {
    console.error('[checkout] cancel email failed', err);
  });
}

function queueTrackingEmail(session: typeof checkoutSessions.$inferSelect | undefined) {
  if (!session?.customerEmail) {
    console.warn('[checkout] skip tracking email — no customer email', session?.id);
    return;
  }
  console.log('[checkout] sending tracking email to', session.customerEmail, 'status', session.status, 'order', session.id);
  sendOrderTrackingEmail(session, itemsFromSession(session)).catch((err) => {
    console.error('[checkout] tracking email failed', err);
  });
}

/** GET /api/checkout/admin/orders — orders awaiting confirmation and fulfillment */
router.get('/admin/orders', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(checkoutSessions)
      .where(visibleOrderStatus())
      .orderBy(desc(checkoutSessions.createdAt))
      .limit(200);
    res.json({ data: await Promise.all(rows.map(withDeliveryEta)) });
  } catch (err) {
    handle(err, res);
  }
});

/** POST /api/checkout/admin/orders/:id/cancel — admin cancel until dispatched */
router.post('/admin/orders/:id/cancel', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { session: updated, newlyCancelled } = await cancelPaidOrder({
      sessionId: paramId(req),
      actor: 'admin',
      reasonCode: req.body.reason_code,
      reasonText: req.body.reason_text,
    });
    if (newlyCancelled) queueCancelledEmail(updated);
    res.json({ data: await withDeliveryEta(updated) });
  } catch (err) {
    handle(err, res);
  }
});

/** POST /api/checkout/admin/orders/:id/refund — retry a failed or pending refund */
router.post('/admin/orders/:id/refund', requireAdmin, async (req: Request, res: Response) => {
  try {
    const updated = await startOrderRefund(paramId(req));
    res.json({ data: await withDeliveryEta(updated) });
  } catch (err) {
    handle(err, res);
  }
});

/** PATCH /api/checkout/admin/orders/:id — confirm / pack / ship / deliver + tracking */
router.patch('/admin/orders/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, paramId(req)))
      .limit(1);
    const session = rows[0];
    if (!session) return res.status(404).json({ error: 'Order not found' });
    if (!isPlacedOrderStatus(session.status)) {
      return res.status(409).json({ error: `Order cannot be fulfilled from status ${session.status}` });
    }

    const nextStatus = String(req.body.status || session.status).trim();
    if (!isPlacedOrderStatus(nextStatus)) {
      return res.status(400).json({ error: 'Invalid fulfillment status' });
    }
    const currentRank = PLACED_ORDER_STATUSES.indexOf(session.status);
    const nextRank = PLACED_ORDER_STATUSES.indexOf(nextStatus);
    if (nextRank < currentRank) {
      return res.status(400).json({ error: 'Cannot move an order backward' });
    }
    const awaitingConfirmation = session.status === PENDING_CONFIRMATION;
    const confirming = awaitingConfirmation && nextStatus === CONFIRMED;
    if (awaitingConfirmation && nextStatus !== PENDING_CONFIRMATION && !confirming) {
      return res.status(400).json({ error: 'Confirm the order before moving it to fulfillment' });
    }

    const courierName =
      req.body.courier_name !== undefined
        ? String(req.body.courier_name || '').trim() || null
        : session.courierName;
    const trackingNumber =
      req.body.tracking_number !== undefined
        ? String(req.body.tracking_number || '').trim() || null
        : session.trackingNumber;
    const trackingUrl =
      req.body.tracking_url !== undefined
        ? String(req.body.tracking_url || '').trim() || null
        : session.trackingUrl;

    const now = new Date();
    const [updated] = await db
      .update(checkoutSessions)
      .set({
        status: nextStatus,
        courierName,
        trackingNumber,
        trackingUrl,
        ...(confirming ? {
          paymentPayload: {
            ...(session.paymentPayload as Record<string, unknown>),
            confirmed_at: now.toISOString(),
          },
        } : {}),
        packedAt: nextRank >= PLACED_ORDER_STATUSES.indexOf('packed') ? session.packedAt || now : session.packedAt,
        shippedAt: nextRank >= PLACED_ORDER_STATUSES.indexOf('shipped') ? session.shippedAt || now : session.shippedAt,
        outForDeliveryAt:
          nextRank >= PLACED_ORDER_STATUSES.indexOf('out_for_delivery') ? session.outForDeliveryAt || now : session.outForDeliveryAt,
        deliveredAt: nextRank >= PLACED_ORDER_STATUSES.indexOf('delivered') ? session.deliveredAt || now : session.deliveredAt,
        updatedAt: now,
      })
      .where(and(eq(checkoutSessions.id, session.id), eq(checkoutSessions.status, session.status)))
      .returning();

    if (!updated) return res.status(409).json({ error: 'Order status changed. Refresh the order and try again.' });
    const statusChanged = nextStatus !== session.status;
    const trackingChanged =
      courierName !== session.courierName ||
      trackingNumber !== session.trackingNumber ||
      trackingUrl !== session.trackingUrl;
    if (confirming) {
      void sendOrderConfirmationEmail(updated, itemsFromSession(updated)).catch((err) => {
        console.error('[checkout] confirmation email failed', err);
      });
    } else if (nextRank >= PLACED_ORDER_STATUSES.indexOf('packed') && (statusChanged || trackingChanged)) {
      queueTrackingEmail(updated);
    }

    res.json({ data: await withDeliveryEta(updated) });
  } catch (err) {
    handle(err, res);
  }
});

export default router;
