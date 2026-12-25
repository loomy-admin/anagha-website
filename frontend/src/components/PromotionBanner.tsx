'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion, useIsPresent, type Variants } from 'framer-motion';
import { useCallback, useEffect, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { loadCart } from '@/lib/checkout';
import { formatDisplayPrice } from '@/lib/erpCatalog';
import { promoBenefit, savePendingPromo, type Promotion } from '@/lib/promotions';

const SLIDE_INTERVAL = 2000;
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';
const slideVariants: Variants = {
  enter: (direction: number) => ({ x: direction > 0 ? '100%' : '-100%', opacity: 0 }),
  visible: { x: 0, opacity: 1 },
  exit: (direction: number) => ({ x: direction > 0 ? '-100%' : '100%', opacity: 0 }),
};

const controlClass = 'grid h-9 w-7 place-items-center rounded-sm leading-none hover:bg-[#f0e0d7] focus-visible:outline focus-visible:-outline-offset-2 sm:w-9';

function subscribeToMotionPreference(onChange: () => void) {
  const query = window.matchMedia(reducedMotionQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function prefersReducedMotion() {
  return window.matchMedia(reducedMotionQuery).matches;
}

function PromotionSlide({ promo, direction, reducedMotion, onSelect }: {
  promo: Promotion;
  direction: number;
  reducedMotion: boolean;
  onSelect: (event: MouseEvent<HTMLAnchorElement>, promotion: Promotion) => void;
}) {
  const isPresent = useIsPresent();
  const automatic = promo.apply_mode === 'automatic';
  const benefit = promoBenefit(promo);
  const name = promo.name.trim();
  const normalize = (value: string) => value.toLowerCase().replace(/[\s,]+/g, '');
  const nameKey = normalize(name);
  const benefitKey = normalize(benefit);
  const nameIncludesBenefit = nameKey.includes(benefitKey);
  const showName = nameKey && !nameIncludesBenefit && !benefitKey.includes(nameKey);
  const manualCode = automatic ? null : promo.code;
  const terms = [
    promo.scope !== 'all' && 'Selected jewellery',
    promo.min_order ? `${formatDisplayPrice(promo.min_order)} minimum order` : '',
    promo.max_discount ? `Up to ${formatDisplayPrice(promo.max_discount)} off` : '',
  ].filter(Boolean);

  return (
    <motion.div
      className="col-start-1 row-start-1 flex min-w-0 items-center justify-center gap-2 text-center sm:gap-4"
      custom={direction}
      variants={slideVariants}
      initial={reducedMotion ? false : 'enter'}
      animate="visible"
      exit={reducedMotion ? undefined : 'exit'}
      transition={{ duration: reducedMotion ? 0 : 0.35, ease: 'easeInOut' }}
      inert={!isPresent}
    >
      <p className="min-w-0 py-1 text-[11px] leading-tight sm:text-xs">
        <strong className="text-[#963b2b]">{nameIncludesBenefit ? name : benefit}</strong>
        {showName ? <span className="ml-2 font-semibold">{name}</span> : null}
        {manualCode ? <span className="ml-2">Code <strong className="break-all">{manualCode}</strong></span> : null}
        {terms.length > 0 ? <span className="ml-2 hidden text-gray-600 lg:inline">· {terms.join(' · ')}</span> : null}
      </p>
      <Link
        href={automatic ? '/jewellery' : '/cart#offers-and-coupons'}
        onClick={automatic ? undefined : (event) => onSelect(event, promo)}
        className="grid min-h-8 shrink-0 place-items-center px-1 text-[11px] font-bold underline underline-offset-2 hover:text-[#963b2b] focus-visible:outline focus-visible:-outline-offset-2 sm:px-2 sm:text-xs"
      >
        {automatic ? 'Shop now' : promo.kind === 'coupon' ? 'Use coupon' : 'Use offer'}
      </Link>
    </motion.div>
  );
}

export default function PromotionBanner({ promotions }: { promotions: Promotion[] }) {
  const [slide, setSlide] = useState({ index: 0, direction: 1 });
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const reducedMotion = useSyncExternalStore(subscribeToMotionPreference, prefersReducedMotion, () => false);
  const router = useRouter();
  const count = promotions.length;
  const promo = count ? promotions[slide.index % count] : undefined;
  const autoPlaying = count > 1 && !reducedMotion && !hovered && !focused;

  const move = useCallback((direction: number) => {
    setSlide(({ index }) => ({ index: (index % count + direction + count) % count, direction }));
  }, [count]);

  useEffect(() => {
    if (!autoPlaying) return;
    const timer = window.setTimeout(() => move(1), SLIDE_INTERVAL);
    return () => window.clearTimeout(timer);
  }, [autoPlaying, move, slide.index]);

  if (!promo) return null;

  function selectPromotion(event: MouseEvent<HTMLAnchorElement>, promotion: Promotion) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    try {
      savePendingPromo(promotion.kind === 'coupon'
        ? { coupon_code: promotion.code ?? undefined, skip_coupon: false }
        : { offer_id: promotion.id, offer_code: promotion.code ?? undefined, skip_offer: false });
    } catch {
      return;
    }
    event.preventDefault();
    router.push(loadCart().length ? '/cart#offers-and-coupons' : '/jewellery');
  }

  return (
    <section aria-label="Offers and coupons" aria-roledescription="carousel" className="border-b border-[#ead7cd] bg-[#fbf3ee] text-navy">
      <div className="mx-auto grid min-h-9 max-w-5xl grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 px-2 sm:gap-3 sm:px-6">
        {count > 1 ? (
          <button
            type="button"
            aria-label="Previous promotion"
            onClick={() => move(-1)}
            className={`col-start-1 row-start-1 text-lg ${controlClass}`}
          >
            <span aria-hidden="true">‹</span>
          </button>
        ) : null}

        <div
          aria-live={autoPlaying ? 'off' : 'polite'}
          className="col-start-2 row-start-1 grid min-w-0 overflow-hidden"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={() => setFocused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
          }}
        >
          <AnimatePresence initial={false} custom={slide.direction}>
            <PromotionSlide
              key={promo.id}
              promo={promo}
              direction={slide.direction}
              reducedMotion={reducedMotion}
              onSelect={selectPromotion}
            />
          </AnimatePresence>
        </div>

        {count > 1 ? (
          <button
            type="button"
            aria-label="Next promotion"
            onClick={() => move(1)}
            className={`col-start-3 row-start-1 text-lg ${controlClass}`}
          >
            <span aria-hidden="true">›</span>
          </button>
        ) : null}
      </div>
    </section>
  );
}
