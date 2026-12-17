export const CANCEL_REASONS = [
  { code: 'changed_mind', label: 'Changed my mind' },
  { code: 'ordered_by_mistake', label: 'Ordered by mistake' },
  { code: 'found_better_price', label: 'Found a better price' },
  { code: 'delivery_too_slow', label: 'Delivery is taking too long' },
  { code: 'other', label: 'Other' },
] as const;

export type CancelReasonCode = (typeof CANCEL_REASONS)[number]['code'];
