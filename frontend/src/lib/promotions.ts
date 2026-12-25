export type PromoKind = 'offer' | 'coupon';
export type ApplyMode = 'automatic' | 'manual';
export type DiscountType = 'percent' | 'flat';
export type OfferType = 'discount' | 'buy_x_get_y';
export type PromoScope = 'all' | 'categories' | 'items';

export type Promotion = {
  id: string;
  kind: PromoKind;
  name: string;
  code: string | null;
  apply_mode: ApplyMode;
  offer_type?: OfferType;
  discount_type: DiscountType;
  discount_value: number;
  buy_qty?: number | null;
  get_qty?: number | null;
  get_discount?: number | null;
  scope: PromoScope;
  scope_values: string[];
  min_order: number | null;
  max_discount: number | null;
  starts_at: string | null;
  ends_at: string | null;
  active?: boolean;
  usage_limit?: number | null;
  per_customer_limit?: number | null;
  used_count?: number;
};

export type PromoSettings = {
  stacking: 'together' | 'separate';
  separate_priority: 'best' | 'coupon' | 'offer';
};

export type AppliedPromo = {
  id: string;
  kind: PromoKind;
  name: string;
  code: string | null;
  apply_mode: ApplyMode;
  discount: number;
};

export type PromoQuote = {
  settings: PromoSettings;
  items_subtotal: number;
  offer_discount: number;
  coupon_discount: number;
  discount: number;
  items_amount: number;
  offer: AppliedPromo | null;
  coupon: AppliedPromo | null;
  available: Promotion[];
};

const STORAGE_KEY = 'anagha_applied_promo_v1';
const PENDING_STORAGE_KEY = 'anagha_pending_promo_v1';

export type AppliedPromoChoice = {
  coupon_code?: string;
  offer_id?: string;
  offer_code?: string;
  skip_offer?: boolean;
  skip_coupon?: boolean;
};

function readPromoChoice(key: string): AppliedPromoChoice | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as AppliedPromoChoice) : null;
  } catch {
    return null;
  }
}

export function loadAppliedPromo(): AppliedPromoChoice {
  return readPromoChoice(STORAGE_KEY) ?? {};
}

export function loadPendingPromo() {
  return readPromoChoice(PENDING_STORAGE_KEY);
}

export function savePendingPromo(choice: AppliedPromoChoice) {
  sessionStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(choice));
}

export function clearPendingPromo() {
  sessionStorage.removeItem(PENDING_STORAGE_KEY);
}

export function saveAppliedPromo(choice: AppliedPromoChoice) {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(choice));
}

export function clearAppliedPromo() {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem(STORAGE_KEY);
}

export function promoBenefit(promo: Promotion) {
  if (promo.offer_type === 'buy_x_get_y') {
    const discount = promo.get_discount ?? (promo.discount_value || 100);
    const getOff = discount < 100 ? ` at ${discount}% off` : ' free';
    return `Buy ${promo.buy_qty || 0} Get ${promo.get_qty || 0}${getOff}`;
  }
  return promo.discount_type === 'percent' ? `${promo.discount_value}% off` : `₹${promo.discount_value} off`;
}

export function promoLabel(promo: Promotion) {
  const value = promoBenefit(promo);
  const scope =
    promo.scope === 'all'
      ? 'all items'
      : promo.scope === 'categories'
        ? promo.scope_values.join(', ')
        : `${promo.scope_values.length} item${promo.scope_values.length === 1 ? '' : 's'}`;
  return `${value} · ${scope}`;
}

export async function fetchPublicPromotions(url = '/api/site/promotions') {
  const res = await fetch(url, { cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not load offers');
  return body.data as { promotions: Promotion[]; settings: PromoSettings };
}

export async function quotePromotions(input: {
  tag_numbers: string[];
  coupon_code?: string;
  offer_id?: string;
  offer_code?: string;
  skip_offer?: boolean;
  skip_coupon?: boolean;
}) {
  const res = await fetch('/api/site/promotions/quote', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not apply offer');
  return body.data as PromoQuote;
}

export async function fetchAdminPromotions() {
  const res = await fetch('/api/upload/promotions', { credentials: 'include', cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not load promotions');
  return (body.data?.promotions || []) as Promotion[];
}

export async function fetchAdminPromoSettings() {
  const res = await fetch('/api/upload/promotions/settings', { credentials: 'include', cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not load settings');
  return body.data as PromoSettings;
}

export async function saveAdminPromoSettings(settings: PromoSettings) {
  const res = await fetch('/api/upload/promotions/settings', {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not save settings');
  return body.data as PromoSettings;
}

export async function saveAdminPromotion(promo: Partial<Promotion> & { id?: string }) {
  const url = promo.id ? `/api/upload/promotions/${encodeURIComponent(promo.id)}` : '/api/upload/promotions';
  const res = await fetch(url, {
    method: promo.id ? 'PUT' : 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(promo),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not save promotion');
  return body.data as Promotion;
}

export async function deleteAdminPromotion(id: string) {
  const res = await fetch(`/api/upload/promotions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not delete promotion');
}
