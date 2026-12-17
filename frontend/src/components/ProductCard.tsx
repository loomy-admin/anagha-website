'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { type CatalogItem, formatDisplayPrice, getPrimaryImage } from '@/lib/erpCatalog';
import { isInWishlist, toggleWishlist, WISHLIST_CHANGED_EVENT, type WishlistItem } from '@/lib/wishlist';
import AddToCartButton from '@/components/AddToCartButton';

function itemHref(item: CatalogItem) {
  const g = item.group_slug || 'item';
  return `/jewellery/${encodeURIComponent(g)}/${encodeURIComponent(item.tag_number)}`;
}

export default function ProductCard({ product }: { product: CatalogItem }) {
  const priceLabel = formatDisplayPrice(product.display_price);
  const showPrice = product.display_price != null;
  const primaryImage = getPrimaryImage(product);

  const [isWishlisted, setIsWishlisted] = useState(false);

  useEffect(() => {
    setIsWishlisted(isInWishlist(product.tag_number));

    const handleWishlistChange = () => {
      setIsWishlisted(isInWishlist(product.tag_number));
    };

    window.addEventListener(WISHLIST_CHANGED_EVENT, handleWishlistChange);
    return () => window.removeEventListener(WISHLIST_CHANGED_EVENT, handleWishlistChange);
  }, [product.tag_number]);

  const handleToggleWishlist = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const item: WishlistItem = {
      tag_number: product.tag_number,
      name: product.name || 'Jewellery',
      display_price: product.display_price,
      image_url: primaryImage,
      type_slug: product.type_slug,
      group_slug: product.group_slug,
      purity: product.purity,
    };

    toggleWishlist(item);
  };

  return (
    <Link
      href={itemHref(product)}
      className="group flex flex-col bg-white rounded-xl overflow-hidden border border-gray-100 hover:shadow-lg transition-shadow duration-300 h-full relative"
    >
      {/* Heart Button */}
      <button
        onClick={handleToggleWishlist}
        className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-full bg-white/85 backdrop-blur shadow-sm border border-gray-100 hover:bg-red-50 hover:border-red-100 transition-all duration-200 group/heart"
        aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill={isWishlisted ? "#ef4444" : "none"}
          stroke={isWishlisted ? "#ef4444" : "#9ca3af"}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`w-4 h-4 sm:w-[18px] sm:h-[18px] transition-transform duration-300 ${isWishlisted ? 'scale-110' : 'group-hover/heart:scale-110 group-hover/heart:stroke-red-400'}`}
        >
          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
        </svg>
      </button>

      <div className="relative w-full aspect-square bg-[#fafafa] overflow-hidden shrink-0 p-2 sm:p-3">
        <div className="relative w-full h-full flex items-center justify-center">
          {primaryImage ? (
            <Image
              src={primaryImage}
              alt={product.name}
              fill
              sizes="(max-width: 767px) 50vw, 33vw"
              loading="lazy"
              className="object-contain group-hover:scale-105 transition-transform duration-500 mix-blend-multiply"
            />
          ) : (
            <div className="text-gray-300 text-sm text-center px-4">No image</div>
          )}
        </div>
      </div>
      <div className="p-3 sm:p-5 flex flex-col flex-1 items-start text-left bg-white">
        <div className="flex items-center gap-2 mb-1.5 flex-wrap min-h-[26px]">
          <span className={`font-bold ${showPrice ? 'text-[15px] sm:text-[17px] md:text-[18px] text-[#222]' : 'text-[13px] sm:text-[14px] text-gray-500'}`}>
            {priceLabel}
          </span>
        </div>
        <h3 className="text-[#666] text-[12px] sm:text-[13px] md:text-[14px] line-clamp-2 leading-snug min-h-[40px] w-full">
          {product.name}
        </h3>
        <p className="text-[11px] sm:text-[12px] text-gray-400 mt-1">
          {product.tag_number}
          {product.purity ? ` · ${product.purity}` : ''}
        </p>
        {product.display_price != null && Number(product.display_price) > 0 ? (
          <div className="mt-auto pt-3.5 w-full">
            <AddToCartButton
              stayOnPage
              className="sm:py-2.5 sm:text-[12px]"
              item={{
                tag_number: product.tag_number,
                name: product.name || 'Jewellery',
                display_price: product.display_price,
                image_url: primaryImage,
                type_slug: product.group_slug || product.type_slug,
              }}
            />
          </div>
        ) : null}
      </div>
    </Link>
  );
}
