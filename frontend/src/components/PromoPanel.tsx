'use client';

import { useEffect, useRef, useState } from 'react';
import { formatDisplayPrice } from '@/lib/erpCatalog';
import {
  fetchPublicPromotions,
  clearPendingPromo,
  loadAppliedPromo,
  loadPendingPromo,
  promoBenefit,
  quotePromotions,
  saveAppliedPromo,
  type AppliedPromoChoice,
  type PromoQuote,
  type Promotion,
} from '@/lib/promotions';

export default function PromoPanel({
  tags,
  onQuote,
  onBusyChange,
}: {
  tags: string[];
  onQuote?: (quote: PromoQuote | null) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [available, setAvailable] = useState<Promotion[]>([]);
  const [quote, setQuote] = useState<PromoQuote | null>(null);
  const [coupon, setCoupon] = useState('');
  const [offerCode, setOfferCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latestRequest = useRef(0);
  const tagKey = tags.join('|');

  async function refresh(next?: AppliedPromoChoice) {
    const request = ++latestRequest.current;
    if (!tags.length) {
      setQuote(null);
      setBusy(false);
      onQuote?.(null);
      onBusyChange?.(false);
      return;
    }

    const previous = loadAppliedPromo();
    const pending = next ? null : loadPendingPromo();
    const selected = next ?? pending;
    let choice = { ...previous, ...selected };
    const quoteFor = (applied: AppliedPromoChoice) => quotePromotions({ tag_numbers: tags, ...applied });
    let data: PromoQuote | null;
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    try {
      data = await quoteFor(choice);
    } catch (err) {
      if (latestRequest.current !== request) return;
      setError(err instanceof Error ? err.message : 'Could not apply promotion');
      choice = previous;
      data = selected ? await quoteFor(previous).catch(() => null) : null;
      if (!data) {
        choice = {};
        data = await quoteFor(choice).catch(() => null);
      }
    }

    if (latestRequest.current !== request) return;
    try {
      if (data) {
        saveAppliedPromo(choice);
        if (pending) clearPendingPromo();
      }
    } catch {
      setError('Could not save the promotion for checkout');
      data = null;
    }
    setQuote(data);
    onQuote?.(data);
    setBusy(false);
    onBusyChange?.(false);
  }

  useEffect(() => {
    if (window.location.hash === '#offers-and-coupons') {
      document.getElementById('offers-and-coupons')?.scrollIntoView();
    }
    fetchPublicPromotions()
      .then((data) => setAvailable(data.promotions))
      .catch(() => setAvailable([]));
  }, []);

  useEffect(() => {
    setCoupon('');
    setOfferCode('');
    void refresh();
    return () => {
      latestRequest.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagKey]);

  const offers = available.filter((promo) => promo.kind === 'offer');
  const coupons = available.filter((promo) => promo.kind === 'coupon');
  const manualOffers = offers.filter((promo) => promo.apply_mode === 'manual');
  const appliedCouponCode = String(quote?.coupon?.code || '').toUpperCase();
  const typedCoupon = coupon.trim().toUpperCase();
  const sameCouponTyped = Boolean(appliedCouponCode && typedCoupon && typedCoupon === appliedCouponCode);

  function applyCouponCode(code: string) {
    const next = code.trim().toUpperCase();
    if (!next || busy) return;
    if (appliedCouponCode && next === appliedCouponCode) {
      setError('This coupon is already applied');
      setCoupon('');
      return;
    }
    setCoupon('');
    void refresh({ coupon_code: next, skip_coupon: false });
  }

  function applyOffer(promo: Promotion) {
    if (quote?.offer?.id === promo.id) {
      setError('This offer is already applied');
      return;
    }
    setOfferCode('');
    void refresh({
      offer_id: promo.id,
      offer_code: promo.code || undefined,
      skip_offer: false,
    });
  }

  return (
    <div id="offers-and-coupons" className="scroll-mt-24 border border-gray-100 rounded-xl p-4 bg-white space-y-4">
      <p className="text-[11px] uppercase tracking-widest text-gray-400">Offers & coupons</p>
      {error ? <p role="status" className="text-[12px] text-red-600">{error}</p> : null}

      <section className="space-y-2">
        <p className="text-[12px] font-semibold text-[#222]">Offers</p>
        {offers.length ? (
          offers.map((promo) => {
            const applied = quote?.offer?.id === promo.id;
            return (
              <div key={promo.id} className="text-[12px] text-[#032C5E] bg-[#f7f9fc] rounded-lg px-3 py-2">
                <span className="font-semibold">{promo.name}</span>
                <span className="text-gray-500"> · {promoBenefit(promo)}</span>
                {promo.apply_mode === 'manual' && promo.code ? <span className="ml-2 font-semibold">{promo.code}</span> : null}
                {applied ? (
                  <>
                    <span className="block text-[#032C5E] mt-0.5">{formatDisplayPrice(quote.offer?.discount)}</span>
                    <span className="block text-[11px] font-semibold uppercase tracking-wide mt-1">Applied</span>
                    <button
                      type="button"
                      disabled={busy}
                      className="text-[12px] text-gray-500 hover:underline mt-1"
                      onClick={() => {
                        setOfferCode('');
                        void refresh({ offer_id: undefined, offer_code: undefined, skip_offer: true });
                      }}
                    >
                      Remove offer
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    className="block text-[12px] font-semibold text-[#032C5E] hover:underline mt-1"
                    onClick={() => applyOffer(promo)}
                  >
                    Apply offer
                  </button>
                )}
              </div>
            );
          })
        ) : (
          <p className="text-[12px] text-gray-400">No offers available right now.</p>
        )}
        {manualOffers.length ? (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const next = offerCode.trim().toUpperCase();
              if (!next || busy) return;
              if (quote?.offer?.code && quote.offer.code.toUpperCase() === next) {
                setError('This offer is already applied');
                setOfferCode('');
                return;
              }
              setOfferCode('');
              void refresh({ offer_code: next, offer_id: undefined, skip_offer: false });
            }}
          >
            <input
              value={offerCode}
              onChange={(e) => setOfferCode(e.target.value.toUpperCase())}
              placeholder="Offer code"
              className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={
                busy ||
                !offerCode.trim() ||
                Boolean(quote?.offer?.code && quote.offer.code.toUpperCase() === offerCode.trim().toUpperCase())
              }
              className="px-3 py-2 text-[11px] font-bold uppercase tracking-widest bg-[#032C5E] text-white rounded-lg disabled:opacity-50"
            >
              Apply
            </button>
          </form>
        ) : null}
      </section>

      <section className="space-y-2 border-t border-gray-100 pt-4">
        <p className="text-[12px] font-semibold text-[#222]">Coupons</p>
        {quote?.coupon ? (
          <div className="text-[12px] text-[#f1592a] bg-[#fff7f4] rounded-lg px-3 py-2">
            <span className="font-semibold">{quote.coupon.name}</span>
            {available.find((promo) => promo.id === quote.coupon?.id) ? (
              <span className="text-gray-500">
                {' '}
                · {promoBenefit(available.find((promo) => promo.id === quote.coupon?.id)!)}
              </span>
            ) : null}
            <span className="block text-[#032C5E] mt-0.5">{formatDisplayPrice(quote.coupon.discount)}</span>
            <span className="block text-[11px] font-semibold uppercase tracking-wide mt-1">Applied</span>
            <button
              type="button"
              disabled={busy}
              className="text-[12px] text-gray-500 hover:underline mt-1"
              onClick={() => {
                setCoupon('');
                void refresh({ coupon_code: undefined, skip_coupon: true });
              }}
            >
              Remove coupon
            </button>
          </div>
        ) : null}
        {coupons
          .filter((promo) => promo.apply_mode === 'manual' && promo.id !== quote?.coupon?.id)
          .map((promo) => (
            <button
              key={promo.id}
              type="button"
              disabled={busy}
              onClick={() => applyCouponCode(promo.code || '')}
              className="w-full text-left text-[12px] border border-dashed border-gray-200 rounded-lg px-3 py-2 hover:border-[#f1592a]"
            >
              <span className="font-semibold text-[#f1592a]">{promo.name}</span>
              <span className="text-gray-500"> · {promoBenefit(promo)}</span>
              <span className="block font-semibold text-[#032C5E]">{promo.code} · Apply coupon</span>
            </button>
          ))}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            applyCouponCode(coupon);
          }}
        >
          <input
            value={coupon}
            onChange={(e) => {
              setCoupon(e.target.value.toUpperCase());
              setError(null);
            }}
            placeholder="Enter coupon code"
            className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={busy || !typedCoupon || sameCouponTyped}
            className="px-3 py-2 text-[11px] font-bold uppercase tracking-widest bg-[#f1592a] text-white rounded-lg disabled:opacity-50"
          >
            Apply
          </button>
        </form>
        {sameCouponTyped ? (
          <p className="text-[12px] text-gray-500">This coupon is already applied</p>
        ) : null}
      </section>
    </div>
  );
}
