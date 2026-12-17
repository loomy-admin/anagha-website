export const ORDER_TRACK_STEPS = [
  { id: 'paid', label: 'Confirmed' },
  { id: 'packed', label: 'Packed' },
  { id: 'shipped', label: 'Dispatched' },
  { id: 'out_for_delivery', label: 'Out for Delivery' },
  { id: 'delivered', label: 'Delivered' },
] as const;

export type OrderTrackStatus = (typeof ORDER_TRACK_STEPS)[number]['id'];

const STATUS_RANK: Record<string, number> = {
  paid: 0,
  packed: 1,
  shipped: 2,
  out_for_delivery: 3,
  delivered: 4,
};

export const ORDER_STATUS_LABEL: Record<string, string> = {
  paid: 'Confirmed',
  packed: 'Packed',
  shipped: 'Dispatched',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export function refundStatusLabel(status?: string | null) {
  const key = String(status || '');
  if (key === 'processed') return 'Refund completed';
  if (key === 'failed') return 'Refund pending with store';
  if (key === 'pending') return 'Refund in progress';
  return '';
}

export function orderStatusRank(status?: string | null) {
  return STATUS_RANK[String(status || '')] ?? -1;
}

export function orderStatusLabel(status?: string | null) {
  const key = String(status || '');
  return ORDER_STATUS_LABEL[key] || key || 'Confirmed';
}

export function formatOrderDay(value?: string | null) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export function formatOrderDate(value?: string | null) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}
