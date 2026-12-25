export const CANCEL_REASONS = [
  { code: 'changed_mind', label: 'Changed my mind' },
  { code: 'ordered_by_mistake', label: 'Ordered by mistake' },
  { code: 'found_better_price', label: 'Found a better price' },
  { code: 'delivery_too_slow', label: 'Delivery is taking too long' },
  { code: 'other', label: 'Other' },
] as const;

export type CancelReasonCode = (typeof CANCEL_REASONS)[number]['code'];

const CODES = new Set<string>(CANCEL_REASONS.map((row) => row.code));

export function parseCancelReason(input: { reason_code?: unknown; reason_text?: unknown }) {
  const code = String(input.reason_code || '').trim();
  if (!CODES.has(code)) {
    throw Object.assign(new Error('Choose a cancel reason'), { status: 400 });
  }
  const text = String(input.reason_text || '').trim().replace(/\s+/g, ' ');
  if (code === 'other') {
    if (text.length < 3) {
      throw Object.assign(new Error('Please tell us why you want to cancel'), { status: 400 });
    }
    if (text.length > 200) {
      throw Object.assign(new Error('Cancel reason must be 200 characters or fewer'), { status: 400 });
    }
    return { code: code as CancelReasonCode, text, label: text };
  }
  const match = CANCEL_REASONS.find((row) => row.code === code);
  return { code: code as CancelReasonCode, text: null as string | null, label: match?.label || code };
}

export function cancelReasonLabel(code?: string | null, text?: string | null) {
  if (String(code || '') === 'other' && text) return text;
  return CANCEL_REASONS.find((row) => row.code === code)?.label || text || code || '';
}
