'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Header from '@/components/Header';
import { fetchCatalogFilters } from '@/lib/erpCatalog';
import {
  deleteAdminPromotion,
  fetchAdminPromoSettings,
  fetchAdminPromotions,
  saveAdminPromotion,
  saveAdminPromoSettings,
  type Promotion,
  type PromoSettings,
} from '@/lib/promotions';

const fieldClass =
  'mt-1 w-full min-w-0 max-w-full border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-navy';

function blankPromo(kind: 'offer' | 'coupon'): Partial<Promotion> {
  return {
    kind,
    name: '',
    code: '',
    apply_mode: kind === 'coupon' ? 'manual' : 'automatic',
    offer_type: 'discount',
    discount_type: 'percent',
    discount_value: 10,
    buy_qty: 2,
    get_qty: 1,
    get_discount: 100,
    scope: 'all',
    scope_values: [],
    min_order: null,
    max_discount: null,
    starts_at: '',
    ends_at: '',
    active: true,
    usage_limit: null,
    per_customer_limit: null,
  };
}

function dateInput(value?: string | null) {
  return value ? value.slice(0, 10) : '';
}

function discountLabel(promo: Promotion) {
  if (promo.offer_type === 'buy_x_get_y') {
    const getOff = promo.get_discount && promo.get_discount < 100 ? ` at ${promo.get_discount}% off` : ' free';
    return `Buy ${promo.buy_qty || 0} Get ${promo.get_qty || 0}${getOff}`;
  }
  return promo.discount_type === 'percent' ? `${promo.discount_value}% off` : `₹${promo.discount_value} off`;
}

function scopeLabel(promo: Promotion) {
  if (promo.scope === 'all') return 'All items';
  if (promo.scope === 'categories') return promo.scope_values.join(', ') || 'Categories';
  return `${promo.scope_values.length} item${promo.scope_values.length === 1 ? '' : 's'}`;
}

function PromoEditor({
  draft,
  groups,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  draft: Partial<Promotion>;
  groups: Array<{ slug: string; name: string }>;
  saving: boolean;
  onChange: (next: Partial<Promotion>) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  function toggleCategory(slug: string) {
    const current = draft.scope_values || [];
    onChange({
      ...draft,
      scope_values: current.includes(slug) ? current.filter((value) => value !== slug) : [...current, slug],
    });
  }

  return (
    <div className="border border-gray-100 rounded-2xl p-4 mb-4 bg-[#fffbfa]">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h3 className="text-sm font-bold text-navy uppercase tracking-wide">
          {draft.id ? 'Edit' : 'New'} {draft.kind}
        </h3>
        <button type="button" onClick={onCancel} className="text-sm text-gray-500">
          Cancel
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3">
        <label className="block text-sm text-gray-600 min-w-0">
          Name
          <input
            className={fieldClass}
            placeholder={draft.kind === 'coupon' ? 'Festive coupon' : 'Weekend offer'}
            value={draft.name || ''}
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-sm text-gray-600 min-w-0">
            Type
            <select
              className={fieldClass}
              value={draft.kind}
              onChange={(e) => onChange({ ...draft, kind: e.target.value as Promotion['kind'] })}
            >
              <option value="offer">Offer</option>
              <option value="coupon">Coupon</option>
            </select>
          </label>
          <label className="block text-sm text-gray-600 min-w-0">
            Apply mode
            <select
              className={fieldClass}
              value={draft.apply_mode}
              onChange={(e) => onChange({ ...draft, apply_mode: e.target.value as Promotion['apply_mode'] })}
            >
              <option value="automatic">Automatic</option>
              <option value="manual">Manual / code</option>
            </select>
          </label>
          {draft.kind === 'offer' ? (
            <label className="block text-sm text-gray-600 min-w-0">
              Offer type
              <select
                className={fieldClass}
                value={draft.offer_type || 'discount'}
                onChange={(e) => onChange({ ...draft, offer_type: e.target.value as Promotion['offer_type'] })}
              >
                <option value="discount">Percent or rupees off</option>
                <option value="buy_x_get_y">Buy X Get Y</option>
              </select>
            </label>
          ) : null}
          {draft.kind === 'offer' && draft.offer_type === 'buy_x_get_y' ? (
            <>
              <label className="block text-sm text-gray-600 min-w-0">
                Buy quantity
                <input
                  className={fieldClass}
                  type="number"
                  min={1}
                  value={draft.buy_qty ?? ''}
                  onChange={(e) => onChange({ ...draft, buy_qty: Number(e.target.value) })}
                />
              </label>
              <label className="block text-sm text-gray-600 min-w-0">
                Get quantity
                <input
                  className={fieldClass}
                  type="number"
                  min={1}
                  value={draft.get_qty ?? ''}
                  onChange={(e) => onChange({ ...draft, get_qty: Number(e.target.value) })}
                />
              </label>
              <label className="block text-sm text-gray-600 min-w-0">
                Get discount %
                <input
                  className={fieldClass}
                  type="number"
                  min={1}
                  max={100}
                  value={draft.get_discount ?? 100}
                  onChange={(e) => onChange({ ...draft, get_discount: Number(e.target.value) })}
                />
              </label>
            </>
          ) : (
            <>
              <label className="block text-sm text-gray-600 min-w-0">
                Discount type
                <select
                  className={fieldClass}
                  value={draft.discount_type}
                  onChange={(e) => onChange({ ...draft, discount_type: e.target.value as Promotion['discount_type'] })}
                >
                  <option value="percent">Percent</option>
                  <option value="flat">Rupees off</option>
                </select>
              </label>
              <label className="block text-sm text-gray-600 min-w-0">
                Discount value
                <input
                  className={fieldClass}
                  type="number"
                  placeholder="10"
                  value={draft.discount_value ?? ''}
                  onChange={(e) => onChange({ ...draft, discount_value: Number(e.target.value) })}
                />
              </label>
            </>
          )}
        </div>
        <label className="block text-sm text-gray-600 min-w-0">
          Code {draft.kind === 'coupon' || draft.apply_mode === 'manual' ? '(required)' : '(optional)'}
          <input
            className={fieldClass}
            placeholder="ANAGHA10"
            value={draft.code || ''}
            onChange={(e) => onChange({ ...draft, code: e.target.value.toUpperCase() })}
          />
        </label>
        <label className="block text-sm text-gray-600 min-w-0">
          Applies to
          <select
            className={fieldClass}
            value={draft.scope}
            onChange={(e) => onChange({ ...draft, scope: e.target.value as Promotion['scope'], scope_values: [] })}
          >
            <option value="all">All items</option>
            <option value="categories">Selected categories</option>
            <option value="items">Selected item tags</option>
          </select>
        </label>
      </div>
      {draft.scope === 'categories' ? (
        <div className="flex flex-wrap gap-2 mt-3">
          {groups.map((group) => (
            <button
              key={group.slug}
              type="button"
              onClick={() => toggleCategory(group.slug)}
              className={`px-3 py-1 rounded-full text-xs border ${
                (draft.scope_values || []).includes(group.slug)
                  ? 'bg-navy text-white border-navy'
                  : 'bg-white text-navy border-gray-200'
              }`}
            >
              {group.name}
            </button>
          ))}
        </div>
      ) : null}
      {draft.scope === 'items' ? (
        <label className="block text-sm text-gray-600 mt-3">
          Item tags
          <textarea
            className={fieldClass}
            rows={3}
            placeholder="SHR2461, JAI11905"
            value={(draft.scope_values || []).join(', ')}
            onChange={(e) =>
              onChange({
                ...draft,
                scope_values: e.target.value
                  .split(/[\n,]/)
                  .map((tag) => tag.trim())
                  .filter(Boolean),
              })
            }
          />
        </label>
      ) : null}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
        <label className="block text-sm text-gray-600 min-w-0">
          Min order ₹
          <input
            className={fieldClass}
            type="number"
            value={draft.min_order ?? ''}
            onChange={(e) => onChange({ ...draft, min_order: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
        <label className="block text-sm text-gray-600 min-w-0">
          Max discount ₹
          <input
            className={fieldClass}
            type="number"
            value={draft.max_discount ?? ''}
            onChange={(e) => onChange({ ...draft, max_discount: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
        <label className="block text-sm text-gray-600 min-w-0">
          Starts on
          <input
            className={fieldClass}
            type="date"
            value={dateInput(draft.starts_at)}
            onChange={(e) => onChange({ ...draft, starts_at: e.target.value })}
          />
        </label>
        <label className="block text-sm text-gray-600 min-w-0">
          Ends on
          <input
            className={fieldClass}
            type="date"
            value={dateInput(draft.ends_at)}
            onChange={(e) => onChange({ ...draft, ends_at: e.target.value })}
          />
        </label>
        <label className="block text-sm text-gray-600 min-w-0">
          Total usage limit
          <input
            className={fieldClass}
            type="number"
            value={draft.usage_limit ?? ''}
            onChange={(e) => onChange({ ...draft, usage_limit: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
        <label className="block text-sm text-gray-600 min-w-0">
          Per customer limit
          <input
            className={fieldClass}
            type="number"
            value={draft.per_customer_limit ?? ''}
            onChange={(e) =>
              onChange({ ...draft, per_customer_limit: e.target.value === '' ? null : Number(e.target.value) })
            }
          />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm mt-4">
        <input
          type="checkbox"
          checked={draft.active !== false}
          onChange={(e) => onChange({ ...draft, active: e.target.checked })}
        />
        Active
      </label>
      <button
        type="button"
        onClick={onSave}
        disabled={saving}
        className="mt-4 bg-navy text-white text-xs font-bold uppercase tracking-widest px-5 py-2.5 rounded-full"
      >
        Save {draft.kind}
      </button>
    </div>
  );
}

export default function AdminPromotionsPage() {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [settings, setSettings] = useState<PromoSettings>({ stacking: 'together', separate_priority: 'best' });
  const [groups, setGroups] = useState<Array<{ slug: string; name: string }>>([]);
  const [offerDraft, setOfferDraft] = useState<Partial<Promotion> | null>(null);
  const [couponDraft, setCouponDraft] = useState<Partial<Promotion> | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingOffer, setSavingOffer] = useState(false);
  const [savingCoupon, setSavingCoupon] = useState(false);
  const [message, setMessage] = useState('');

  const offers = useMemo(() => promotions.filter((promo) => promo.kind === 'offer'), [promotions]);
  const coupons = useMemo(() => promotions.filter((promo) => promo.kind === 'coupon'), [promotions]);

  async function reload() {
    const [rows, promoSettings, filters] = await Promise.all([
      fetchAdminPromotions(),
      fetchAdminPromoSettings(),
      fetchCatalogFilters({ admin_bypass: 'true' }).catch(() => null),
    ]);
    setPromotions(rows);
    setSettings(promoSettings);
    setGroups(
      (filters?.filters?.group || []).map((group) => ({
        slug: String(group.slug || group.name),
        name: group.name,
      })),
    );
  }

  useEffect(() => {
    reload()
      .catch((err) => setMessage(err instanceof Error ? err.message : 'Could not load'))
      .finally(() => setLoading(false));
  }, []);

  async function onSaveSettings() {
    setSavingSettings(true);
    setMessage('');
    try {
      setSettings(await saveAdminPromoSettings(settings));
      setMessage('Checkout rules saved.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save settings');
    } finally {
      setSavingSettings(false);
    }
  }

  async function saveDraft(kind: 'offer' | 'coupon') {
    const draft = kind === 'offer' ? offerDraft : couponDraft;
    if (!draft) return;
    const setSaving = kind === 'offer' ? setSavingOffer : setSavingCoupon;
    setSaving(true);
    setMessage('');
    try {
      await saveAdminPromotion({
        ...draft,
        scope_values:
          draft.scope === 'items'
            ? String((draft.scope_values || []).join(', '))
                .split(/[\n,]/)
                .map((tag) => tag.trim().toUpperCase())
                .filter(Boolean)
            : draft.scope_values,
      });
      if (kind === 'offer') setOfferDraft(null);
      else setCouponDraft(null);
      await reload();
      setMessage('Saved.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  function startEdit(promo: Promotion) {
    const next = { ...promo, starts_at: dateInput(promo.starts_at), ends_at: dateInput(promo.ends_at) };
    if (promo.kind === 'coupon') setCouponDraft(next);
    else setOfferDraft(next);
  }

  return (
    <div className="min-h-screen bg-[#fffbfa] flex flex-col">
      <Header />
      <main className="flex-1 max-w-[1100px] mx-auto w-full px-4 py-12 overflow-x-hidden">
        <div className="flex items-center gap-4 mb-8">
          <Link
            href="/upload"
            className="w-10 h-10 rounded-full bg-white border border-gray-100 flex items-center justify-center text-gray-400"
          >
            ←
          </Link>
          <div>
            <h1 className="text-3xl font-display font-bold text-navy">Offers & Coupons</h1>
            <p className="text-sm text-gray-500 mt-1">
              Offers apply automatically. Coupons use a code. You can switch either one to automatic or manual.
            </p>
          </div>
        </div>

        <div className="bg-white rounded-[24px] p-6 border border-gray-100 mb-8">
          <h2 className="text-sm font-bold text-navy uppercase tracking-wide mb-4">Checkout rules</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block text-sm text-gray-600">
              Offer + coupon
              <select
                className={fieldClass}
                value={settings.stacking}
                onChange={(e) => setSettings({ ...settings, stacking: e.target.value as PromoSettings['stacking'] })}
              >
                <option value="together">Apply together</option>
                <option value="separate">Apply separately (only one)</option>
              </select>
            </label>
            {settings.stacking === 'separate' ? (
              <label className="block text-sm text-gray-600">
                If both match
                <select
                  className={fieldClass}
                  value={settings.separate_priority}
                  onChange={(e) =>
                    setSettings({ ...settings, separate_priority: e.target.value as PromoSettings['separate_priority'] })
                  }
                >
                  <option value="best">Use the bigger discount</option>
                  <option value="coupon">Prefer coupon</option>
                  <option value="offer">Prefer offer</option>
                </select>
              </label>
            ) : (
              <p className="text-sm text-gray-400 self-end pb-2">Offer and coupon can both reduce the same order.</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void onSaveSettings()}
            disabled={savingSettings}
            className="mt-4 bg-navy text-white text-xs font-bold uppercase tracking-widest px-5 py-2.5 rounded-full"
          >
            Save rules
          </button>
        </div>

        {message ? <p className="text-sm text-gray-600 mb-4">{message}</p> : null}
        {loading ? <p className="text-sm text-gray-400 mb-4">Loading…</p> : null}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white rounded-[24px] p-6 border border-gray-100">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-bold text-navy uppercase tracking-wide">Offers</h2>
                <p className="text-xs text-gray-400 mt-1">Shown to shoppers and applied from these rules.</p>
              </div>
              <button
                type="button"
                onClick={() => setOfferDraft((current) => current || blankPromo('offer'))}
                className="bg-navy text-white text-xs font-bold uppercase tracking-widest px-4 py-2 rounded-full"
              >
                + Offer
              </button>
            </div>
            {offerDraft ? (
              <PromoEditor
                draft={offerDraft}
                groups={groups}
                saving={savingOffer}
                onChange={setOfferDraft}
                onCancel={() => setOfferDraft(null)}
                onSave={() => void saveDraft('offer')}
              />
            ) : null}
            <div className="space-y-3">
              {offers.length ? (
                offers.map((promo) => (
                  <article key={promo.id} className="border border-gray-100 rounded-2xl p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-navy">{promo.name}</p>
                        <p className="text-xs text-gray-500 mt-1">
                          {discountLabel(promo)} · {promo.apply_mode} · {scopeLabel(promo)}
                          {promo.code ? ` · ${promo.code}` : ''}
                          {promo.active ? '' : ' · inactive'}
                        </p>
                      </div>
                      <div className="flex gap-3 shrink-0">
                        <button type="button" className="text-sm text-navy font-semibold" onClick={() => startEdit(promo)}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="text-sm text-red-600 font-semibold"
                          onClick={() => {
                            if (!confirm(`Delete ${promo.name}?`)) return;
                            void deleteAdminPromotion(promo.id).then(reload);
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </article>
                ))
              ) : (
                <p className="text-sm text-gray-400 py-6 text-center">No offers yet.</p>
              )}
            </div>
          </section>

          <section className="bg-white rounded-[24px] p-6 border border-gray-100">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-bold text-navy uppercase tracking-wide">Coupons</h2>
                <p className="text-xs text-gray-400 mt-1">Shoppers enter or tap these codes at cart and checkout.</p>
              </div>
              <button
                type="button"
                onClick={() => setCouponDraft((current) => current || blankPromo('coupon'))}
                className="bg-[#f1592a] text-white text-xs font-bold uppercase tracking-widest px-4 py-2 rounded-full"
              >
                + Coupon
              </button>
            </div>
            {couponDraft ? (
              <PromoEditor
                draft={couponDraft}
                groups={groups}
                saving={savingCoupon}
                onChange={setCouponDraft}
                onCancel={() => setCouponDraft(null)}
                onSave={() => void saveDraft('coupon')}
              />
            ) : null}
            <div className="space-y-3">
              {coupons.length ? (
                coupons.map((promo) => (
                  <article key={promo.id} className="border border-gray-100 rounded-2xl p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-navy">{promo.name}</p>
                        <p className="text-xs text-gray-500 mt-1">
                          {promo.code || 'No code'} · {discountLabel(promo)} · {promo.apply_mode} · {scopeLabel(promo)}
                          {promo.active ? '' : ' · inactive'}
                        </p>
                      </div>
                      <div className="flex gap-3 shrink-0">
                        <button type="button" className="text-sm text-navy font-semibold" onClick={() => startEdit(promo)}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="text-sm text-red-600 font-semibold"
                          onClick={() => {
                            if (!confirm(`Delete ${promo.name}?`)) return;
                            void deleteAdminPromotion(promo.id).then(reload);
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </article>
                ))
              ) : (
                <p className="text-sm text-gray-400 py-6 text-center">No coupons yet.</p>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
