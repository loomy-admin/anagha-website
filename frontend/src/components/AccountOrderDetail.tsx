'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { fetchMe } from '@/lib/auth';
import {
  cancelMyOrder,
  fetchMyOrder,
  orderLineItems,
  publicOrderId,
  type CheckoutLineItem,
  type CheckoutSession,
} from '@/lib/checkout';
import { CANCEL_REASONS, type CancelReasonCode } from '@/lib/cancelReasons';
import { fetchCatalogItem, formatDisplayPrice } from '@/lib/erpCatalog';
import { formatOrderAddressLines } from '@/lib/orderAddress';
import {
  ORDER_TRACK_STEPS,
  formatOrderDate,
  formatOrderDay,
  orderStatusLabel,
  orderStatusRank,
  refundStatusLabel,
} from '@/lib/orderStatus';
import BillFrame from '@/components/BillFrame';
import { publishAccountWhatsAppContext } from '@/lib/whatsappHelp';

function stepTime(order: CheckoutSession, status: string) {
  if (status === 'paid') return order.created_at;
  if (status === 'packed') return order.packed_at;
  if (status === 'shipped') return order.shipped_at;
  if (status === 'out_for_delivery') return order.out_for_delivery_at;
  if (status === 'delivered') return order.delivered_at;
  return null;
}

function headline(order: CheckoutSession) {
  const status = order.status;
  if (status === 'delivered') {
    const day = formatOrderDay(order.delivered_at);
    return day ? `Delivered on ${day}` : 'Delivered';
  }
  if (status === 'out_for_delivery') return 'Out for delivery';
  if (status === 'shipped') return 'Dispatched';
  if (status === 'packed') return 'Packed';
  if (status === 'cancelled') return 'Order cancelled';
  return 'Order confirmed';
}

export default function AccountOrderDetail({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [order, setOrder] = useState<CheckoutSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const [openBill, setOpenBill] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reasonCode, setReasonCode] = useState<CancelReasonCode>('changed_mind');
  const [reasonText, setReasonText] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const me = await fetchMe();
        if (cancelled) return;
        if (!me) {
          router.replace(`/account/login?next=${encodeURIComponent(`/account/orders/${orderId}`)}`);
          return;
        }
        const row = await fetchMyOrder(orderId);
        if (cancelled) return;
        setOrder(row);
        publishAccountWhatsAppContext({
          pathname: `/account/orders/${orderId}`,
          customer: me,
          orders: [row],
          focusedOrder: row,
        });
      } catch (err) {
        if (!cancelled) {
          const status = err && typeof err === 'object' && 'status' in err ? Number((err as { status?: number }).status) : 0;
          if (status === 401) {
            router.replace(`/account/login?next=${encodeURIComponent(`/account/orders/${orderId}`)}`);
            return;
          }
          setError(err instanceof Error ? err.message : 'Could not load order');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [orderId, router]);

  const lines = useMemo(() => (order ? orderLineItems(order) : []), [order]);

  useEffect(() => {
    let cancelled = false;
    async function loadImages() {
      const next: Record<string, string> = {};
      await Promise.all(
        lines.map(async (item) => {
          if (item.image_url) {
            next[item.tag_number] = item.image_url;
            return;
          }
          if (!item.tag_number) return;
          try {
            const catalog = await fetchCatalogItem(item.tag_number);
            const url = catalog.image_url || catalog.pos_image_url || catalog.website_images?.[0] || '';
            if (url) next[item.tag_number] = url;
          } catch {
            // Sold pieces may no longer be in the live catalog.
          }
        }),
      );
      if (!cancelled) setImages(next);
    }
    if (lines.length) void loadImages();
    return () => {
      cancelled = true;
    };
  }, [lines]);

  async function copyTracking() {
    const value = String(order?.tracking_number || '').trim();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  if (loading) {
    return <div className="py-16 text-center text-sm text-gray-500">Loading order…</div>;
  }

  if (error || !order) {
    return (
      <div className="bg-white border border-gray-100 rounded-xl p-8 text-center">
        <p className="text-sm text-red-600 mb-4">{error || 'Order not found'}</p>
        <Link href="/account/orders" className="text-sm font-semibold text-[#032C5E] hover:underline">
          Back to orders
        </Link>
      </div>
    );
  }

  const rank = orderStatusRank(order.status);
  const addressLines = formatOrderAddressLines(order.shipping_address);
  const savings = Number(order.promo?.discount || 0);
  const cancelled = order.status === 'cancelled';
  const isCod = order.payment_provider === 'cod';
  const refundLabel = refundStatusLabel(order.refund_status);

  async function submitCancel() {
    if (!order) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const updated = await cancelMyOrder(order.id, {
        reason_code: reasonCode,
        reason_text: reasonCode === 'other' ? reasonText : undefined,
      });
      setOrder(updated);
      setCancelOpen(false);
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'Could not cancel order');
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="w-full">
      <div className="mb-5 flex items-center justify-between gap-3">
        <Link href="/account/orders" className="inline-flex items-center gap-2 text-sm font-semibold text-[#032C5E]">
          <span aria-hidden>←</span> Orders
        </Link>
        <Link href="/contact-us" className="text-sm font-semibold text-[#2a6fdb] hover:underline">
          Need help?
        </Link>
      </div>

      <h2 className="font-domine text-[26px] text-[#032C5E] font-bold mb-4">{orderStatusLabel(order.status)}</h2>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
        <div className="space-y-4">
          <section className="bg-white border border-gray-100 rounded-xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <p className="text-sm font-semibold text-[#032C5E]">Order {publicOrderId(order)}</p>
                <p className="text-sm text-gray-500 mt-1">{formatOrderDate(order.created_at)}</p>
              </div>
              <div className="text-right">
                <p className="text-lg font-bold text-[#222]">{formatDisplayPrice(order.amount)}</p>
                {savings > 0 ? (
                  <p className="text-sm font-semibold text-emerald-600">You saved {formatDisplayPrice(savings)}</p>
                ) : null}
              </div>
            </div>

            <ul className="space-y-4">
              {lines.map((item) => (
                <OrderLine key={`${order.id}-${item.tag_number}`} item={item} image={images[item.tag_number]} />
              ))}
            </ul>
          </section>

          <section className="bg-white border border-gray-100 rounded-xl p-5">
            <p className="text-[11px] uppercase tracking-widest text-gray-400 font-semibold mb-3">Order details</p>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">Items</dt>
                <dd className="font-medium text-[#222]">{formatDisplayPrice(order.items_amount ?? order.amount)}</dd>
              </div>
              {order.promo?.offer?.discount ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-500">{order.promo.offer.name || 'Offer'}</dt>
                  <dd className="font-medium text-emerald-600">−{formatDisplayPrice(order.promo.offer.discount)}</dd>
                </div>
              ) : null}
              {order.promo?.coupon?.discount ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-500">{order.promo.coupon.code || order.promo.coupon.name || 'Coupon'}</dt>
                  <dd className="font-medium text-emerald-600">−{formatDisplayPrice(order.promo.coupon.discount)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">Delivery</dt>
                <dd className="font-medium text-[#222]">
                  {order.shipping_amount ? formatDisplayPrice(order.shipping_amount) : 'Free'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-t border-gray-100 pt-2">
                <dt className="font-semibold text-[#032C5E]">
                  {isCod ? 'Total payable (COD)' : 'Total paid'}
                </dt>
                <dd className="font-bold text-[#222]">{formatDisplayPrice(order.amount)}</dd>
              </div>
            </dl>
            {order.shipping_method_name || order.shipping_eta ? (
              <p className="text-sm text-gray-500 mt-3">
                {order.shipping_method_name || 'Online delivery'}
                {order.shipping_eta ? ` · ${order.shipping_eta}` : ''}
              </p>
            ) : null}
          </section>

          <section className="bg-white border border-gray-100 rounded-xl p-5">
            <p className="text-[11px] uppercase tracking-widest text-gray-400 font-semibold mb-2">Delivery address</p>
            {addressLines.length ? (
              <div className="text-sm text-[#222] leading-relaxed">
                {addressLines.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-400">No delivery address on this order.</p>
            )}
          </section>

          {order.erp_bill_id || order.id ? (
            <section className="bg-white border border-gray-100 rounded-xl p-5">
              <button
                type="button"
                onClick={() => setOpenBill((prev) => !prev)}
                className="text-[11px] font-bold uppercase tracking-widest text-[#032C5E] hover:underline"
              >
                {openBill ? 'Hide bill' : 'View breakup'}
              </button>
              {openBill ? (
                <div className="mt-3">
                  <BillFrame billId={order.erp_bill_id || order.id} billNumber={order.erp_bill_number} size="compact" />
                </div>
              ) : null}
            </section>
          ) : null}

          {order.can_cancel_customer ? (
            <section className="bg-white border border-gray-100 rounded-xl p-5">
              <p className="text-sm text-gray-600 mb-3">
                {isCod
                  ? 'You can cancel this Cash on Delivery order while it is confirmed.'
                  : 'You can cancel this order while it is confirmed. The full amount, including shipping, is refunded to the original payment method.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setCancelOpen(true);
                  setCancelError(null);
                }}
                className="text-sm font-semibold text-rose-700 hover:underline"
              >
                Cancel order
              </button>
            </section>
          ) : order.status === 'packed' ? (
            <section className="bg-white border border-gray-100 rounded-xl p-5">
              <p className="text-sm text-gray-600">
                This order is already being packed. Contact us if you still need to cancel.
              </p>
            </section>
          ) : null}
        </div>

        <aside className="bg-white border border-gray-100 rounded-xl p-5 xl:sticky xl:top-24">
          <div className="flex items-start gap-2 mb-5">
            {order.status === 'delivered' ? (
              <span className="mt-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white text-[11px]">
                ✓
              </span>
            ) : null}
            <p className="text-[15px] font-semibold text-[#222]">{headline(order)}</p>
          </div>

          {cancelled ? (
            <div className="space-y-3 text-sm">
              {order.cancel_reason ? (
                <p className="text-gray-600">
                  Reason: <span className="font-medium text-[#222]">{order.cancel_reason}</span>
                </p>
              ) : null}
              {refundLabel ? <p className="font-semibold text-[#032C5E]">{refundLabel}</p> : null}
              {!isCod ? (
                <p className="text-gray-500">
                  Refunds go back to the original payment method and usually take 5–7 working days.
                </p>
              ) : null}
            </div>
          ) : (
          <>
          <ol className="relative ml-2">
            {ORDER_TRACK_STEPS.map((step, idx) => {
              const done = rank >= idx;
              const current = rank === idx;
              const last = idx === ORDER_TRACK_STEPS.length - 1;
              const when = formatOrderDay(stepTime(order, step.id));
              return (
                <li key={step.id} className="relative flex gap-3 pb-6 last:pb-0">
                  {!last ? (
                    <span
                      className={`absolute left-[9px] top-5 h-[calc(100%-8px)] w-[2px] ${
                        rank > idx ? 'bg-emerald-600' : 'bg-gray-200'
                      }`}
                    />
                  ) : null}
                  <span
                    className={`relative z-10 mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 ${
                      done
                        ? 'border-emerald-600 bg-emerald-600'
                        : 'border-gray-300 bg-white'
                    }`}
                  >
                    {done ? (
                      <span className="absolute inset-0 flex items-center justify-center text-[10px] text-white">✓</span>
                    ) : null}
                  </span>
                  <div>
                    <p className={`text-sm ${current || done ? 'font-semibold text-[#222]' : 'text-gray-400'}`}>
                      {step.label}
                    </p>
                    {done && when ? <p className="text-xs text-gray-500 mt-0.5">{when}</p> : null}
                  </div>
                </li>
              );
            })}
          </ol>

          {order.courier_name || order.tracking_number ? (
            <div className="mt-6 grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-xs text-gray-400">Courier</p>
                <p className="font-semibold text-[#222] mt-1 uppercase">{order.courier_name || '—'}</p>
              </div>
              <div className="text-right">
                <p className="text-xs text-gray-400">Tracking ID</p>
                <p className="font-semibold text-[#222] mt-1 break-all">
                  {order.tracking_number || '—'}
                  {order.tracking_number ? (
                    <button
                      type="button"
                      onClick={() => void copyTracking()}
                      className="ml-2 text-[#2a6fdb] font-semibold"
                    >
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  ) : null}
                </p>
              </div>
            </div>
          ) : (
            <p className="mt-6 text-sm text-gray-500">Courier tracking will appear here once the order is dispatched.</p>
          )}

          {order.tracking_url ? (
            <a
              href={order.tracking_url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-5 flex w-full items-center justify-center rounded-xl border border-gray-200 py-3 text-sm font-semibold text-[#222] hover:border-[#032C5E]"
            >
              Track
            </a>
          ) : null}
          </>
          )}
        </aside>
      </div>

      {cancelOpen ? (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="font-domine text-xl font-bold text-[#032C5E]">Cancel this order?</h3>
            <p className="mt-2 text-sm text-gray-600">
              {isCod
                ? 'Tell us why you want to cancel. The jewellery will go back on sale.'
                : 'Tell us why you want to cancel. The jewellery will go back on sale and the payment will be refunded.'}
            </p>
            <div className="mt-4 space-y-2">
              {CANCEL_REASONS.map((reason) => (
                <label key={reason.code} className="flex items-start gap-2 text-sm text-[#222]">
                  <input
                    type="radio"
                    name="cancel-reason"
                    className="mt-1"
                    checked={reasonCode === reason.code}
                    onChange={() => setReasonCode(reason.code)}
                  />
                  <span>{reason.label}</span>
                </label>
              ))}
            </div>
            {reasonCode === 'other' ? (
              <textarea
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                maxLength={200}
                rows={3}
                placeholder="Please tell us the reason"
                className="mt-3 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-[#032C5E]"
              />
            ) : null}
            {cancelError ? <p className="mt-3 text-sm text-red-600">{cancelError}</p> : null}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelOpen(false)}
                disabled={cancelling}
                className="rounded-full border border-gray-200 px-4 py-2 text-sm font-semibold text-[#222]"
              >
                Keep order
              </button>
              <button
                type="button"
                onClick={() => void submitCancel()}
                disabled={cancelling || (reasonCode === 'other' && reasonText.trim().length < 3)}
                className="rounded-full bg-rose-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {cancelling ? 'Cancelling…' : 'Confirm cancel'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function OrderLine({ item, image }: { item: CheckoutLineItem; image?: string }) {
  return (
    <li className="flex gap-4">
      <div className="h-24 w-20 shrink-0 overflow-hidden rounded-md bg-gray-50 border border-gray-100">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt={item.name} className="h-full w-full object-cover" />
        ) : (
          <div className="h-full w-full flex items-center justify-center text-[10px] text-gray-400">No image</div>
        )}
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-[#032C5E]">{item.name}</p>
        {item.tag_number ? <p className="text-sm text-gray-500 mt-1">Tag {item.tag_number}</p> : null}
        {item.display_price ? (
          <p className="text-sm font-semibold text-[#222] mt-2">{formatDisplayPrice(item.display_price)}</p>
        ) : null}
      </div>
    </li>
  );
}
