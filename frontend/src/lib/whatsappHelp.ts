import type { WebsiteCustomer } from '@/lib/auth';
import { orderLineItems, publicOrderId, type CheckoutSession } from '@/lib/checkout';
import { formatDisplayPrice } from '@/lib/erpCatalog';
import { formatOrderAddressLines } from '@/lib/orderAddress';
import { orderStatusLabel, refundStatusLabel } from '@/lib/orderStatus';

const MAX_WHATSAPP_TEXT_LEN = 1800;

export const ACCOUNT_WHATSAPP_CONTEXT_EVENT = 'anagha-account-whatsapp-context';

export type AccountWhatsAppContext = {
  pathname: string;
  customer: WebsiteCustomer | null;
  orders: CheckoutSession[];
  focusedOrder: CheckoutSession | null;
};

let latestAccountWhatsAppContext: AccountWhatsAppContext | null = null;

export function publishAccountWhatsAppContext(ctx: AccountWhatsAppContext | null) {
  latestAccountWhatsAppContext = ctx;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ACCOUNT_WHATSAPP_CONTEXT_EVENT, { detail: ctx }));
  }
}

export function getLatestAccountWhatsAppContext() {
  return latestAccountWhatsAppContext;
}

export function formatOrderDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function latestDeliveryTimestamp(order: CheckoutSession): string {
  if (order.delivered_at) return `Delivered at ${formatOrderDateTime(order.delivered_at)}`;
  if (order.out_for_delivery_at) return `Out for delivery at ${formatOrderDateTime(order.out_for_delivery_at)}`;
  if (order.shipped_at) return `Dispatched at ${formatOrderDateTime(order.shipped_at)}`;
  if (order.packed_at) return `Packed at ${formatOrderDateTime(order.packed_at)}`;
  if (order.cancelled_at) return `Cancelled at ${formatOrderDateTime(order.cancelled_at)}`;
  return '';
}

function formatOrderBlock(order: CheckoutSession, heading: string): string {
  const lines: string[] = [heading];
  if (order.erp_bill_number) {
    lines.push(`Bill No.: ${order.erp_bill_number}`);
  }
  lines.push(`Order Time: ${formatOrderDateTime(order.created_at)}`);

  const items = orderLineItems(order);
  if (items.length) {
    lines.push('Products:');
    items.forEach((item) => {
      const tag = item.tag_number ? ` (Tag: ${item.tag_number})` : '';
      const price = item.display_price != null ? ` - ${formatDisplayPrice(item.display_price)}` : '';
      lines.push(`- ${item.name}${tag}${price}`);
    });
  } else {
    lines.push('Products: Jewellery purchase');
  }

  const isCod = order.payment_provider === 'cod';
  const paymentParts: string[] = [
    `Total ${formatDisplayPrice(order.amount)}`,
    isCod ? 'Cash on Delivery (COD)' : 'Razorpay',
    order.status === 'cancelled' ? 'Cancelled' : isCod ? 'Pay on delivery' : 'Paid',
  ];
  const discount = Number(order.promo?.discount || 0);
  if (order.items_amount != null && order.items_amount !== order.amount) {
    paymentParts.push(`Items ${formatDisplayPrice(order.items_amount)}`);
  }
  if (order.shipping_amount != null && Number(order.shipping_amount) > 0) {
    paymentParts.push(`Shipping ${formatDisplayPrice(order.shipping_amount)}`);
  }
  if (discount > 0) {
    paymentParts.push(`Discount -${formatDisplayPrice(discount)}`);
  }
  lines.push(`Payment Details: ${paymentParts.join(' | ')}`);

  const refund = refundStatusLabel(order.refund_status);
  if (refund || order.refund_amount != null) {
    const refundParts = [
      refund,
      order.refund_amount != null ? `Amount: ${formatDisplayPrice(order.refund_amount)}` : '',
    ].filter(Boolean);
    if (refundParts.length) {
      lines.push(`Refund Details: ${refundParts.join(' | ')}`);
    }
  }

  const statusParts = [orderStatusLabel(order.status), latestDeliveryTimestamp(order)].filter(Boolean);
  lines.push(`Delivery Status: ${statusParts.join(' | ')}`);

  if (order.shipping_method_name) {
    lines.push(
      `Shipping Method: ${order.shipping_method_name}${order.shipping_eta ? ` (${order.shipping_eta})` : ''}`,
    );
  }
  if (order.courier_name || order.tracking_number) {
    const trackingParts = [
      order.courier_name ? `Courier: ${order.courier_name}` : '',
      order.tracking_number ? `Tracking: ${order.tracking_number}` : '',
    ].filter(Boolean);
    lines.push(trackingParts.join(' | '));
  }
  if (order.tracking_url) {
    lines.push(`Tracking Link: ${order.tracking_url}`);
  }
  if (order.cancel_reason) {
    lines.push(`Cancel Reason: ${order.cancel_reason}`);
  }

  const addressLines = formatOrderAddressLines(order.shipping_address);
  if (addressLines.length) {
    lines.push(`Delivery Address: ${addressLines.join(', ')}`);
  }

  return lines.join('\n');
}

export function buildAccountWhatsAppMessage(params: {
  pageUrl?: string;
  customer?: WebsiteCustomer | null;
  orders?: CheckoutSession[];
  focusedOrder?: CheckoutSession | null;
}): string {
  const { pageUrl, customer, orders = [], focusedOrder } = params;
  const fallback = `Hi Anagha Jewellers, I need help.${pageUrl ? ` (${pageUrl})` : ''}`;
  if (!customer) return fallback;

  const headerLines: string[] = ['Hi Anagha Jewellers, I need help.'];
  if (customer.name) headerLines.push(`Customer Name: ${customer.name}`);
  if (customer.mobile) headerLines.push(`Mobile: ${customer.mobile}`);
  if (customer.email) headerLines.push(`Email: ${customer.email}`);
  if (pageUrl) headerLines.push(`Page: ${pageUrl}`);

  const orderList = focusedOrder ? [focusedOrder] : orders;
  if (!orderList.length) {
    headerLines.push('Orders: No orders placed yet.');
    return headerLines.join('\n');
  }

  const blocks: string[] = [headerLines.join('\n')];
  let included = 0;

  for (let i = 0; i < orderList.length; i += 1) {
    const order = orderList[i];
    const heading = focusedOrder
      ? `Order: ${publicOrderId(order)}`
      : `Order ${i + 1}: ${publicOrderId(order)}`;
    const block = formatOrderBlock(order, heading);
    const candidate = [...blocks, block].join('\n\n');
    if (included > 0 && candidate.length > MAX_WHATSAPP_TEXT_LEN) {
      break;
    }
    blocks.push(block);
    included += 1;
    if (included >= 3 && !focusedOrder) break;
  }

  const remaining = orderList.length - included;
  if (remaining > 0) {
    blocks.push(`(+${remaining} more order${remaining === 1 ? '' : 's'} in account)`);
  }

  return blocks.join('\n\n');
}
