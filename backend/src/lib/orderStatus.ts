export const PENDING_CONFIRMATION = 'pending_confirmation';
// Existing orders use 'paid' for the confirmed fulfillment status.
export const CONFIRMED = 'paid';

export const PLACED_ORDER_STATUSES = [
  PENDING_CONFIRMATION,
  CONFIRMED,
  'packed',
  'shipped',
  'out_for_delivery',
  'delivered',
] as const;

export function isPlacedOrderStatus(status: string): status is (typeof PLACED_ORDER_STATUSES)[number] {
  return PLACED_ORDER_STATUSES.some((placed) => placed === status);
}
