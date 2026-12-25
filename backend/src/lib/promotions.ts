import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { promoRedemptions, promotions } from '../db/schema.js';
import { getCatalogRowsByTags, toPublicItem } from './catalogStore.js';
import { getContent, setContent } from './content.js';

export type PromoKind = 'offer' | 'coupon';
export type ApplyMode = 'automatic' | 'manual';
export type DiscountType = 'percent' | 'flat';
export type OfferType = 'discount' | 'buy_x_get_y';
export type PromoScope = 'all' | 'categories' | 'items';
export type StackingMode = 'together' | 'separate';
export type SeparatePriority = 'best' | 'coupon' | 'offer';

export type PromoSettings = {
  stacking: StackingMode;
  separate_priority: SeparatePriority;
};

export type PromotionInput = {
  kind?: unknown;
  name?: unknown;
  code?: unknown;
  apply_mode?: unknown;
  offer_type?: unknown;
  discount_type?: unknown;
  discount_value?: unknown;
  buy_qty?: unknown;
  get_qty?: unknown;
  get_discount?: unknown;
  scope?: unknown;
  scope_values?: unknown;
  min_order?: unknown;
  max_discount?: unknown;
  starts_at?: unknown;
  ends_at?: unknown;
  active?: unknown;
  usage_limit?: unknown;
  per_customer_limit?: unknown;
};

export type PromoLine = {
  tag_number: string;
  name?: string | null;
  display_price: number;
  group?: string | null;
  group_slug?: string | null;
  article?: string | null;
  article_slug?: string | null;
};

export type AppliedPromo = {
  id: string;
  kind: PromoKind;
  name: string;
  code: string | null;
  apply_mode: ApplyMode;
  discount: number;
};

const SETTINGS_KEY = 'promo_settings';

const DEFAULT_SETTINGS: PromoSettings = {
  stacking: 'together',
  separate_priority: 'best',
};

function money(value: number) {
  return Math.round(value * 100) / 100;
}

function asKind(value: unknown): PromoKind {
  return String(value || '').trim().toLowerCase() === 'coupon' ? 'coupon' : 'offer';
}

function asApplyMode(value: unknown, kind: PromoKind): ApplyMode {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'manual' || raw === 'automatic') return raw;
  return kind === 'coupon' ? 'manual' : 'automatic';
}

function asDiscountType(value: unknown): DiscountType {
  return String(value || '').trim().toLowerCase() === 'flat' ? 'flat' : 'percent';
}

function asOfferType(value: unknown, kind: PromoKind): OfferType {
  if (kind !== 'offer') return 'discount';
  return String(value || '').trim().toLowerCase() === 'buy_x_get_y' ? 'buy_x_get_y' : 'discount';
}

function asScope(value: unknown): PromoScope {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'categories' || raw === 'items') return raw;
  return 'all';
}

function asStringList(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : String(value || '')
        .split(/[\n,]/)
        .map((part) => part.trim());
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const text = String(item || '').trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function asOptionalNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function asOptionalInt(value: unknown): number | null {
  const n = asOptionalNumber(value);
  return n == null ? null : Math.floor(n);
}

function asDate(value: unknown): Date | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00`) : new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function asEndDate(value: unknown): Date | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T23:59:59.999`) : new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function norm(value: unknown) {
  return String(value || '').trim().toLowerCase();
}

export function publicPromotion(row: typeof promotions.$inferSelect) {
  return {
    id: row.id,
    kind: row.kind as PromoKind,
    name: row.name,
    code: row.code,
    apply_mode: row.applyMode as ApplyMode,
    offer_type: (row.offerType as OfferType) || 'discount',
    discount_type: row.discountType as DiscountType,
    discount_value: Number(row.discountValue) || 0,
    buy_qty: row.buyQty,
    get_qty: row.getQty,
    get_discount: row.getDiscount == null ? null : Number(row.getDiscount),
    scope: row.scope as PromoScope,
    scope_values: Array.isArray(row.scopeValues) ? row.scopeValues : [],
    min_order: row.minOrder == null ? null : Number(row.minOrder),
    max_discount: row.maxDiscount == null ? null : Number(row.maxDiscount),
    starts_at: row.startsAt ? row.startsAt.toISOString() : null,
    ends_at: row.endsAt ? row.endsAt.toISOString() : null,
    active: row.active,
    usage_limit: row.usageLimit,
    per_customer_limit: row.perCustomerLimit,
    used_count: row.usedCount,
  };
}

export function storefrontPromotion(row: typeof promotions.$inferSelect) {
  const pub = publicPromotion(row);
  return {
    id: pub.id,
    kind: pub.kind,
    name: pub.name,
    code: pub.code,
    apply_mode: pub.apply_mode,
    offer_type: pub.offer_type,
    discount_type: pub.discount_type,
    discount_value: pub.discount_value,
    buy_qty: pub.buy_qty,
    get_qty: pub.get_qty,
    get_discount: pub.get_discount,
    scope: pub.scope,
    scope_values: pub.scope_values,
    min_order: pub.min_order,
    max_discount: pub.max_discount,
    starts_at: pub.starts_at,
    ends_at: pub.ends_at,
  };
}

export async function getPromoSettings(): Promise<PromoSettings> {
  const stored = await getContent<Partial<PromoSettings>>(SETTINGS_KEY, DEFAULT_SETTINGS);
  return {
    stacking: stored?.stacking === 'separate' ? 'separate' : 'together',
    separate_priority:
      stored?.separate_priority === 'coupon' || stored?.separate_priority === 'offer'
        ? stored.separate_priority
        : 'best',
  };
}

export async function savePromoSettings(raw: Partial<PromoSettings>): Promise<PromoSettings> {
  const next: PromoSettings = {
    stacking: raw.stacking === 'separate' ? 'separate' : 'together',
    separate_priority:
      raw.separate_priority === 'coupon' || raw.separate_priority === 'offer'
        ? raw.separate_priority
        : 'best',
  };
  await setContent(SETTINGS_KEY, next);
  return next;
}

export function normalizePromotion(raw: PromotionInput) {
  const kind = asKind(raw.kind);
  const name = String(raw.name || '').trim();
  if (!name) {
    throw Object.assign(new Error('Name is required'), { status: 400 });
  }
  const applyMode = asApplyMode(raw.apply_mode, kind);
  const offerType = asOfferType(raw.offer_type, kind);
  const codeRaw = String(raw.code || '').trim().toUpperCase();
  if ((kind === 'coupon' || applyMode === 'manual') && !codeRaw) {
    throw Object.assign(new Error('A code is required for coupons and manual promotions'), { status: 400 });
  }
  const buyQty = asOptionalInt(raw.buy_qty);
  const getQty = asOptionalInt(raw.get_qty);
  const getDiscount = asOptionalNumber(raw.get_discount) ?? 100;
  let discountValue = Number(raw.discount_value);
  let discountType = asDiscountType(raw.discount_type);
  if (offerType === 'buy_x_get_y') {
    if (!buyQty || !getQty) {
      throw Object.assign(new Error('Buy X Get Y needs both quantities'), { status: 400 });
    }
    if (getDiscount <= 0 || getDiscount > 100) {
      throw Object.assign(new Error('Get discount must be between 1 and 100'), { status: 400 });
    }
    discountType = 'percent';
    discountValue = getDiscount;
  } else {
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      throw Object.assign(new Error('Discount value must be greater than 0'), { status: 400 });
    }
    if (discountType === 'percent' && discountValue > 100) {
      throw Object.assign(new Error('Percent discount cannot exceed 100'), { status: 400 });
    }
  }
  const scope = asScope(raw.scope);
  const scopeValues = asStringList(raw.scope_values);
  if (scope !== 'all' && !scopeValues.length) {
    throw Object.assign(new Error('Select at least one category or item'), { status: 400 });
  }
  return {
    kind,
    name,
    code: codeRaw || null,
    applyMode,
    offerType,
    discountType,
    discountValue,
    buyQty: offerType === 'buy_x_get_y' ? buyQty : null,
    getQty: offerType === 'buy_x_get_y' ? getQty : null,
    getDiscount: offerType === 'buy_x_get_y' ? getDiscount : null,
    scope,
    scopeValues: scope === 'all' ? [] : scopeValues,
    minOrder: asOptionalNumber(raw.min_order),
    maxDiscount: asOptionalNumber(raw.max_discount),
    startsAt: asDate(raw.starts_at),
    endsAt: asEndDate(raw.ends_at),
    active: raw.active !== false && raw.active !== 'false',
    usageLimit: asOptionalInt(raw.usage_limit),
    perCustomerLimit: asOptionalInt(raw.per_customer_limit),
  };
}

export async function listPromotions() {
  return db.select().from(promotions).orderBy(desc(promotions.updatedAt));
}

export async function getPromotion(id: string) {
  const rows = await db.select().from(promotions).where(eq(promotions.id, id)).limit(1);
  return rows[0] || null;
}

export async function createPromotion(raw: PromotionInput) {
  const data = normalizePromotion(raw);
  try {
    const [row] = await db.insert(promotions).values(data).returning();
    return row;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/promotions_code_idx|duplicate/i.test(message)) {
      throw Object.assign(new Error('That code is already used'), { status: 409 });
    }
    throw err;
  }
}

export async function updatePromotion(id: string, raw: PromotionInput) {
  const existing = await getPromotion(id);
  if (!existing) throw Object.assign(new Error('Promotion not found'), { status: 404 });
  const data = normalizePromotion({ ...publicPromotion(existing), ...raw });
  try {
    const [row] = await db
      .update(promotions)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(promotions.id, id))
      .returning();
    return row;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/promotions_code_idx|duplicate/i.test(message)) {
      throw Object.assign(new Error('That code is already used'), { status: 409 });
    }
    throw err;
  }
}

export async function deletePromotion(id: string) {
  const [row] = await db.delete(promotions).where(eq(promotions.id, id)).returning();
  if (!row) throw Object.assign(new Error('Promotion not found'), { status: 404 });
  return row;
}

function isLive(row: typeof promotions.$inferSelect, now = new Date()) {
  if (!row.active) return false;
  if (row.startsAt && now < row.startsAt) return false;
  if (row.endsAt && now > row.endsAt) return false;
  if (row.usageLimit != null && row.usedCount >= row.usageLimit) return false;
  return true;
}

function lineEligible(line: PromoLine, promo: typeof promotions.$inferSelect) {
  const scope = promo.scope as PromoScope;
  const values = (Array.isArray(promo.scopeValues) ? promo.scopeValues : []).map(norm);
  if (scope === 'all') return true;
  if (scope === 'items') return values.includes(norm(line.tag_number));
  const group = norm(line.group_slug || line.group);
  const article = norm(line.article_slug || line.article);
  return values.includes(group) || values.includes(article);
}

function eligibleSubtotal(lines: PromoLine[], promo: typeof promotions.$inferSelect) {
  return money(
    lines.reduce((sum, line) => (lineEligible(line, promo) ? sum + line.display_price : sum), 0),
  );
}

function discountFor(promo: typeof promotions.$inferSelect, lines: PromoLine[]) {
  const eligibleLines = lines.filter((line) => lineEligible(line, promo));
  const eligible = money(eligibleLines.reduce((sum, line) => sum + line.display_price, 0));
  if (eligible <= 0) return 0;

  if (promo.offerType === 'buy_x_get_y') {
    const buyQty = Number(promo.buyQty) || 0;
    const getQty = Number(promo.getQty) || 0;
    if (buyQty < 1 || getQty < 1 || eligibleLines.length < buyQty + getQty) return 0;
    const sets = Math.floor(eligibleLines.length / (buyQty + getQty));
    const rewardCount = sets * getQty;
    const rewardLines = [...eligibleLines].sort((a, b) => a.display_price - b.display_price).slice(0, rewardCount);
    const percent = Number(promo.getDiscount ?? promo.discountValue) || 100;
    let discount = rewardLines.reduce((sum, line) => sum + (line.display_price * percent) / 100, 0);
    if (promo.maxDiscount != null) discount = Math.min(discount, Number(promo.maxDiscount));
    return money(Math.min(discount, eligible));
  }

  const value = Number(promo.discountValue) || 0;
  let discount = promo.discountType === 'flat' ? value : (eligible * value) / 100;
  if (promo.maxDiscount != null) discount = Math.min(discount, Number(promo.maxDiscount));
  return money(Math.min(discount, eligible));
}

async function customerUseCount(promotionId: string, customerId?: string | null) {
  if (!customerId) return 0;
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(promoRedemptions)
    .where(and(eq(promoRedemptions.promotionId, promotionId), eq(promoRedemptions.customerId, customerId)));
  return Number(n) || 0;
}

async function assertUsable(
  promo: typeof promotions.$inferSelect,
  customerId?: string | null,
) {
  if (!isLive(promo)) {
    throw Object.assign(new Error(`${promo.name} is not available`), { status: 400 });
  }
  if (promo.perCustomerLimit != null && customerId) {
    const used = await customerUseCount(promo.id, customerId);
    if (used >= promo.perCustomerLimit) {
      throw Object.assign(new Error(`You have already used ${promo.name}`), { status: 400 });
    }
  }
}

function appliedOf(promo: typeof promotions.$inferSelect, discount: number): AppliedPromo {
  return {
    id: promo.id,
    kind: promo.kind as PromoKind,
    name: promo.name,
    code: promo.code,
    apply_mode: promo.applyMode as ApplyMode,
    discount,
  };
}

export async function linesFromTags(tags: string[]): Promise<PromoLine[]> {
  const rows = await getCatalogRowsByTags(tags);
  return rows
    .filter((row) => row.status === 'available' || row.status === 'reserved')
    .map((row) => {
      const item = toPublicItem(row);
      return {
        tag_number: row.tagNumber,
        name: String(item.name || row.tagNumber),
        display_price: Number(item.display_price ?? row.displayPrice ?? 0) || 0,
        group: typeof item.group === 'string' ? item.group : row.groupSlug,
        group_slug: item.group_slug || row.groupSlug,
        article: typeof item.article === 'string' ? item.article : null,
        article_slug: item.article_slug || row.articleSlug,
      };
    });
}

export async function listLivePromotions() {
  const rows = await listPromotions();
  return rows.filter((row) => isLive(row)).map(storefrontPromotion);
}

export async function quotePromotions(input: {
  tags: string[];
  couponCode?: string | null;
  offerCode?: string | null;
  offerId?: string | null;
  skipOffer?: boolean;
  skipCoupon?: boolean;
  customerId?: string | null;
}) {
  const lines = await linesFromTags(input.tags);
  const subtotal = money(lines.reduce((sum, line) => sum + line.display_price, 0));
  const settings = await getPromoSettings();
  const live = (await listPromotions()).filter((row) => isLive(row));

  const wantedCoupon = String(input.couponCode || '').trim().toUpperCase();
  const wantedOfferCode = String(input.offerCode || '').trim().toUpperCase();
  const wantedOfferId = String(input.offerId || '').trim();

  let offerRow: typeof promotions.$inferSelect | null = null;
  if (wantedOfferId || wantedOfferCode) {
    offerRow =
      live.find((row) => row.kind === 'offer' && (row.id === wantedOfferId || row.code === wantedOfferCode)) ||
      null;
    if (!offerRow) throw Object.assign(new Error('Offer is not available'), { status: 400 });
    if (offerRow.applyMode === 'manual' && offerRow.code && wantedOfferCode && offerRow.code !== wantedOfferCode) {
      throw Object.assign(new Error('Offer code does not match'), { status: 400 });
    }
    await assertUsable(offerRow, input.customerId);
  } else if (!input.skipOffer) {
    const autos = live.filter((row) => row.kind === 'offer' && row.applyMode === 'automatic');
    let best = 0;
    for (const row of autos) {
      if (row.minOrder != null && subtotal < Number(row.minOrder)) continue;
      const discount = discountFor(row, lines);
      if (discount > best) {
        best = discount;
        offerRow = row;
      }
    }
  }

  let couponRow: typeof promotions.$inferSelect | null = null;
  if (wantedCoupon) {
    couponRow = live.find((row) => row.kind === 'coupon' && row.code === wantedCoupon) || null;
    if (!couponRow) throw Object.assign(new Error('Invalid coupon code'), { status: 400 });
    await assertUsable(couponRow, input.customerId);
  } else if (!input.skipCoupon) {
    const autos = live.filter((row) => row.kind === 'coupon' && row.applyMode === 'automatic');
    let best = 0;
    for (const row of autos) {
      if (row.minOrder != null && subtotal < Number(row.minOrder)) continue;
      const discount = discountFor(row, lines);
      if (discount > best) {
        best = discount;
        couponRow = row;
      }
    }
  }

  const offerEligible = offerRow ? eligibleSubtotal(lines, offerRow) : 0;
  const couponEligible = couponRow ? eligibleSubtotal(lines, couponRow) : 0;
  if (offerRow && offerRow.minOrder != null && subtotal < Number(offerRow.minOrder)) {
    if (wantedOfferId || wantedOfferCode) {
      throw Object.assign(new Error(`Add items worth ₹${offerRow.minOrder} to use this offer`), { status: 400 });
    }
    offerRow = null;
  }
  if (couponRow && couponRow.minOrder != null && subtotal < Number(couponRow.minOrder)) {
    if (wantedCoupon) {
      throw Object.assign(new Error(`Add items worth ₹${couponRow.minOrder} to use this coupon`), { status: 400 });
    }
    couponRow = null;
  }
  if (offerRow && offerEligible <= 0) {
    if (wantedOfferId || wantedOfferCode) {
      throw Object.assign(new Error('This offer does not apply to items in your cart'), { status: 400 });
    }
    offerRow = null;
  }
  if (couponRow && couponEligible <= 0) {
    if (wantedCoupon) {
      throw Object.assign(new Error('This coupon does not apply to items in your cart'), { status: 400 });
    }
    couponRow = null;
  }
  if (offerRow && offerRow.offerType === 'buy_x_get_y' && discountFor(offerRow, lines) <= 0) {
    if (wantedOfferId || wantedOfferCode) {
      throw Object.assign(
        new Error(`Add ${Number(offerRow.buyQty) + Number(offerRow.getQty)} eligible items to use this offer`),
        { status: 400 },
      );
    }
    offerRow = null;
  }

  let offerDiscount = offerRow ? discountFor(offerRow, lines) : 0;
  let couponDiscount = couponRow ? discountFor(couponRow, lines) : 0;

  if (settings.stacking === 'separate' && offerDiscount > 0 && couponDiscount > 0) {
    const keepCoupon =
      settings.separate_priority === 'coupon' ||
      (settings.separate_priority === 'best' && couponDiscount >= offerDiscount);
    if (keepCoupon) {
      offerRow = null;
      offerDiscount = 0;
    } else {
      couponRow = null;
      couponDiscount = 0;
    }
  }

  if (settings.stacking === 'together' && offerDiscount > 0 && couponDiscount > 0 && couponRow) {
    const remaining = Math.max(0, subtotal - offerDiscount);
    couponDiscount = Math.min(couponDiscount, remaining);
  }

  const discount = money(Math.min(subtotal, offerDiscount + couponDiscount));
  const itemsAmount = money(Math.max(0, subtotal - discount));

  return {
    settings,
    lines,
    items_subtotal: subtotal,
    offer_discount: offerDiscount,
    coupon_discount: couponDiscount,
    discount,
    items_amount: itemsAmount,
    offer: offerRow && offerDiscount > 0 ? appliedOf(offerRow, offerDiscount) : null,
    coupon: couponRow && couponDiscount > 0 ? appliedOf(couponRow, couponDiscount) : null,
    available: live.map(storefrontPromotion),
  };
}

export async function reversePromoRedemptions(sessionId: string) {
  const rows = await db
    .select()
    .from(promoRedemptions)
    .where(eq(promoRedemptions.sessionId, sessionId));
  for (const row of rows) {
    await db
      .update(promotions)
      .set({
        usedCount: sql`GREATEST(0, ${promotions.usedCount} - 1)`,
        updatedAt: new Date(),
      })
      .where(eq(promotions.id, row.promotionId));
    await db.delete(promoRedemptions).where(eq(promoRedemptions.id, row.id));
  }
}

export async function recordPromoRedemptions(input: {
  sessionId: string;
  customerId?: string | null;
  offer?: AppliedPromo | null;
  coupon?: AppliedPromo | null;
}) {
  const applied = [input.offer, input.coupon].filter((row): row is AppliedPromo => Boolean(row?.id && row.discount > 0));
  for (const promo of applied) {
    try {
      await db.insert(promoRedemptions).values({
        promotionId: promo.id,
        customerId: input.customerId || null,
        sessionId: input.sessionId,
        amount: promo.discount,
      });
      await db
        .update(promotions)
        .set({
          usedCount: sql`${promotions.usedCount} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(promotions.id, promo.id));
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (!/duplicate|promo_redemptions_session_promo_idx/i.test(message)) {
        console.error('[promotions] redemption failed', promo.id, err);
      }
    }
  }
}
