'use client';

import Link from 'next/link';
import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  CatalogFilterOption,
  CatalogItem,
  fetchCatalog,
  fetchCatalogFilters,
  formatDisplayPrice,
  itemHref,
  slugifyName,
} from '@/lib/erpCatalog';
import ProductCard from './ProductCard';

interface Props {
  /** ERP group slug from route. If undefined, show all. */
  category?: string;
  /** ERP audience type from ?type= (MEN / WOMEN / KIDS). */
  audience?: string;
  /** Pre-select article filter from ?article= */
  article?: string;
  /** Free-text search from ?search= */
  search?: string;
  /** Minimum price from ?price_min= */
  priceMin?: number;
  /** Maximum price from ?price_max= */
  priceMax?: number;
}

type SelectedArticle = {
  id?: string | null;
  name: string;
};

type ActiveFilters = {
  type?: string;
  group?: string;
  /** Multi-select — prefer article ids; ERP accepts `|` / `,` separated values. */
  articles: SelectedArticle[];
  purity?: string;
  sort?: string;
  priceMin?: number;
  priceMax?: number;
  hasImage?: boolean;
};

type FilterOptions = {
  type: CatalogFilterOption[];
  group: CatalogFilterOption[];
  article: CatalogFilterOption[];
  purity: CatalogFilterOption[];
};

function articleKey(item: { id?: string | null; name: string }) {
  const id = String(item.id || '').trim();
  if (id) return `id:${id}`;
  return `name:${String(item.name || '').trim().toLowerCase()}`;
}

function toggleArticle(list: SelectedArticle[], option: CatalogFilterOption): SelectedArticle[] {
  const key = articleKey(option);
  if (list.some((a) => articleKey(a) === key)) {
    return list.filter((a) => articleKey(a) !== key);
  }
  return [...list, { id: option.id || null, name: option.name }];
}

function mergeArticleOptions(
  options: CatalogFilterOption[],
  selected: SelectedArticle[],
): CatalogFilterOption[] {
  const map = new Map<string, CatalogFilterOption>();
  options.forEach((opt) => {
    const key = articleKey(opt);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...opt });
      return;
    }
    map.set(key, {
      ...prev,
      count:
        typeof prev.count === 'number' || typeof opt.count === 'number'
          ? (prev.count || 0) + (opt.count || 0)
          : prev.count,
    });
  });
  selected.forEach((sel) => {
    const key = articleKey(sel);
    if (!map.has(key)) {
      map.set(key, { id: sel.id, name: sel.name });
    }
  });
  return [...map.values()].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
}

const PAGE_SIZE = 48;

function optionValue(item: CatalogFilterOption) {
  return String(item.slug || slugifyName(item.name) || item.name || '').trim();
}

function optionSelected(selected: string | undefined, item: CatalogFilterOption) {
  if (!selected) return false;
  const a = selected.trim().toLowerCase();
  return [item.slug, item.name, slugifyName(item.name || '')]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean)
    .includes(a);
}

const FilterGroup = ({
  title,
  items,
  selected,
  onSelect,
}: {
  title: string;
  items: CatalogFilterOption[];
  selected?: string;
  onSelect: (name: string | undefined) => void;
}) => (
  <div>
    <h3 className="font-domine text-[#222] text-[16px] mb-4 font-bold border-b border-gray-100 pb-2">{title}</h3>
    <div className="space-y-3">
      {items.length === 0 ? (
        <p className="text-[12px] text-gray-400">No options</p>
      ) : (
        items.map((f) => {
          const isOn = optionSelected(selected, f);
          return (
            <button
              key={`${title}-${f.id || f.slug || f.name}`}
              type="button"
              onClick={() => {
                const next = isOn ? undefined : optionValue(f);
                startTransition(() => onSelect(next));
              }}
              className="flex items-center gap-3 cursor-pointer group w-full text-left"
            >
              <div
                className={`w-4 h-4 border rounded-[2px] flex-shrink-0 transition-colors flex items-center justify-center ${
                  isOn ? 'border-[#032C5E] text-[#032C5E]' : 'border-gray-300 bg-white group-hover:border-[#032C5E] text-transparent'
                }`}
              >
                <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12"></polyline>
                </svg>
              </div>
              <span className={`text-[13px] ${isOn ? 'text-[#032C5E] font-medium' : 'text-[#444]'}`}>
                {f.name}
                {typeof f.count === 'number' ? (
                  <span className="text-gray-400"> ({f.count})</span>
                ) : null}
              </span>
            </button>
          );
        })
      )}
    </div>
  </div>
);

const MultiFilterGroup = ({
  title,
  items,
  selected,
  onToggle,
}: {
  title: string;
  items: CatalogFilterOption[];
  selected: SelectedArticle[];
  onToggle: (option: CatalogFilterOption) => void;
}) => {
  const selectedKeys = new Set(selected.map(articleKey));
  return (
    <div>
      <h3 className="font-domine text-[#222] text-[16px] mb-4 font-bold border-b border-gray-100 pb-2">
        {title}
        {selected.length > 0 ? (
          <span className="ml-2 text-[11px] font-sans font-medium text-[#032C5E]">
            {selected.length} selected
          </span>
        ) : null}
      </h3>
      <div className="space-y-3">
        {items.length === 0 ? (
          <p className="text-[12px] text-gray-400">No options</p>
        ) : (
          items.map((f) => {
            const key = articleKey(f);
            const isOn = selectedKeys.has(key);
            return (
              <button
                key={`${title}-${key}`}
                type="button"
                onClick={() => startTransition(() => onToggle(f))}
                className="flex items-center gap-3 cursor-pointer group w-full text-left"
              >
                <div
                  className={`w-4 h-4 border rounded-[2px] flex-shrink-0 transition-colors flex items-center justify-center ${
                    isOn ? 'border-[#032C5E] text-[#032C5E]' : 'border-gray-300 bg-white group-hover:border-[#032C5E] text-transparent'
                  }`}
                >
                  <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                </div>
                <span className={`text-[13px] ${isOn ? 'text-[#032C5E] font-medium' : 'text-[#444]'}`}>
                  {f.name}
                  {typeof f.count === 'number' ? (
                    <span className="text-gray-400"> ({f.count})</span>
                  ) : null}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};

function FiltersBody({
  category,
  filterOptions,
  active,
  setActive,
  setPage,
  loading,
}: {
  category?: string;
  filterOptions: FilterOptions;
  active: ActiveFilters;
  setActive: Dispatch<SetStateAction<ActiveFilters>>;
  setPage: Dispatch<SetStateAction<number>>;
  loading?: boolean;
}) {
  const articleOptions = mergeArticleOptions(filterOptions.article, active.articles);
  const hasAnyOptions =
    filterOptions.type.length > 0
    || filterOptions.group.length > 0
    || articleOptions.length > 0
    || filterOptions.purity.length > 0;

  function patch(next: SetStateAction<ActiveFilters>) {
    setPage(1);
    setActive(next);
  }

  // Fixed shell so panel height does not jump between loading / loaded.
  return (
    <div className="relative h-full min-h-[420px]">
      {loading ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center px-5">
          <div className="w-10 h-10 border-[3px] border-[#032C5E] border-t-transparent rounded-full animate-spin mb-3" />
          <span className="text-[12px] text-gray-500 font-medium">Loading filters…</span>
        </div>
      ) : !hasAnyOptions ? (
        <div className="absolute inset-0 flex items-center justify-center px-5">
          <p className="text-[13px] text-gray-400 text-center">No filters available</p>
        </div>
      ) : (
        <div className="p-5 space-y-8">
          <div>
            <h3 className="font-domine text-[#222] text-[16px] mb-4 font-bold border-b border-gray-100 pb-2">
              Media
            </h3>
            <div className="space-y-3">
              <button
                type="button"
                className="w-full text-left flex items-center gap-3 group transition-all"
                onClick={() => patch((prev) => ({ ...prev, hasImage: !prev.hasImage, articles: [] }))}
              >
                <div
                  className={`w-4 h-4 border rounded-[2px] flex-shrink-0 transition-colors flex items-center justify-center ${
                    active.hasImage
                      ? 'border-[#032C5E] text-[#032C5E]'
                      : 'border-gray-300 bg-white text-transparent group-hover:border-[#032C5E]'
                  }`}
                >
                  <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                </div>
                <span className={`text-[13px] uppercase ${active.hasImage ? 'text-[#032C5E] font-medium' : 'text-[#444]'}`}>
                  PRODUCTS WITH IMAGES
                </span>
              </button>
            </div>
          </div>
          {filterOptions.type.length > 0 ? (
            <FilterGroup
              title="Audience"
              items={filterOptions.type}
              selected={active.type}
              onSelect={(name) =>
                patch((prev) => ({ ...prev, type: name, articles: [] }))
              }
            />
          ) : null}
          {filterOptions.group.length > 0 ? (
            <FilterGroup
              title={category ? "Groups" : "Category"}
              items={filterOptions.group}
              selected={active.group || category}
              onSelect={(name) =>
                patch((prev) => ({ ...prev, group: name, articles: [] }))
              }
            />
          ) : null}
          {articleOptions.length > 0 ? (
            <MultiFilterGroup
              title="Article"
              items={articleOptions}
              selected={active.articles}
              onToggle={(option) =>
                patch((prev) => ({
                  ...prev,
                  articles: toggleArticle(prev.articles, option),
                }))
              }
            />
          ) : null}
          {filterOptions.purity.length > 0 ? (
            <FilterGroup
              title="Purity"
              items={filterOptions.purity}
              selected={active.purity}
              onSelect={(name) => patch((prev) => ({ ...prev, purity: name }))}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}



function countActiveFilters(active: ActiveFilters, category?: string) {
  let n = 0;
  if (active.type) n += 1;
  if (!category && active.group) n += 1;
  n += active.articles.length;
  if (active.purity) n += 1;
  if (active.hasImage) n += 1;
  return n;
}

type ListingCacheEntry = {
  items: CatalogItem[];
  total: number;
  filterOptions: FilterOptions;
  at: number;
};

/** Survives client navigations so /jewellery does not flash the full-page loader. */
const listingCache = new Map<string, ListingCacheEntry>();
const LISTING_CACHE_TTL_MS = 30 * 1000;
const EMPTY_FILTER_OPTIONS: FilterOptions = {
  type: [],
  group: [],
  article: [],
  purity: [],
};

function listingCacheKey(
  category: string | undefined,
  active: ActiveFilters,
  audience?: string,
  search?: string,
  page?: number,
) {
  return JSON.stringify({
    category: category || '',
    audience: audience || '',
    search: search || '',
    type: active.type || '',
    group: active.group || '',
    articles: active.articles.map(articleKey).sort(),
    purity: active.purity || '',
    sort: active.sort || '',
    priceMin: active.priceMin || 0,
    priceMax: active.priceMax || 0,
    hasImage: !!active.hasImage,
    page: page || 1,
  });
}

function readListingCache(key: string): ListingCacheEntry | null {
  const hit = listingCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > LISTING_CACHE_TTL_MS) {
    listingCache.delete(key);
    return null;
  }
  return hit;
}

function normalizeAudience(raw?: string) {
  const value = String(raw || '').trim().toUpperCase();
  if (value === 'MEN' || value === 'WOMEN' || value === 'KIDS') return value;
  return undefined;
}

function readInitialListing(category?: string, audience?: string, search?: string) {
  const type = normalizeAudience(audience);
  return {
    items: [] as CatalogItem[],
    total: 0,
    filterOptions: EMPTY_FILTER_OPTIONS,
    loading: true,
    hasLoaded: false,
    type,
  };
}

export default function JewelleryListing({ category, audience, article, search, priceMin, priceMax }: Props) {
  const audienceType = normalizeAudience(audience);
  const articleName = String(article || '').trim();
  const searchTerm = String(search || '').trim();
  const [active, setActive] = useState<ActiveFilters>(() => {
    let initialSort = '';
    if (typeof window !== 'undefined') {
      initialSort = sessionStorage.getItem('anagha_sort') || '';
    }
    return {
      articles: articleName ? [{ name: articleName }] : [],
      type: audienceType,
      sort: initialSort,
      priceMin: undefined,
      priceMax: undefined,
    };
  });
  const [page, setPage] = useState(1);
  const cacheKey = listingCacheKey(category, active, audienceType, searchTerm, page);
  const [boot] = useState(() => readInitialListing(category, audienceType, searchTerm));

  const [items, setItems] = useState<CatalogItem[]>(boot.items);
  const [total, setTotal] = useState(boot.total);
  const [filterOptions, setFilterOptions] = useState<FilterOptions>(boot.filterOptions);
  const [initialLoading, setInitialLoading] = useState(boot.loading);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const hasLoadedRef = useRef(boot.hasLoaded);
  const requestIdRef = useRef(0);

  // Reset active filters whenever search query, category, or audience changes
  useEffect(() => {
    setActive((prev) => ({
      articles: articleName ? [{ name: articleName }] : [],
      type: audienceType,
      group: undefined,
      purity: undefined,
      sort: prev.sort, // Preserve sort across categories
      priceMin: undefined,
      priceMax: undefined,
      hasImage: prev.hasImage,
    }));
    setPage(1);
  }, [category, audienceType, articleName, searchTerm]);

  // Keep article filter in sync when arriving from header mega-menu links
  useEffect(() => {
    if (priceMin !== undefined || priceMax !== undefined) {
      setActive((prev) => {
        if (prev.priceMin === priceMin && prev.priceMax === priceMax) return prev;
        return { ...prev, priceMin, priceMax };
      });
    }
  }, [priceMin, priceMax]);

  // Keep article filter in sync when arriving from header mega-menu links
  useEffect(() => {
    if (!articleName) return;
    setActive((prev) => {
      if (prev.articles.some((a) => a.name.toLowerCase() === articleName.toLowerCase())) {
        return prev;
      }
      return { ...prev, articles: [{ name: articleName }] };
    });
  }, [articleName]);

  // Restore cached listing before paint when filters / category key changes
  useLayoutEffect(() => {
    const hit = readListingCache(cacheKey);
    if (!hit) return;
    setItems(hit.items);
    setTotal(hit.total);
    setFilterOptions(hit.filterOptions);
    hasLoadedRef.current = true;
    setInitialLoading(false);
  }, [cacheKey]);

  const activeCount = countActiveFilters(active, category);

  const queryParams = useMemo(() => {
    const limit = PAGE_SIZE;
    const offset = (page - 1) * limit;
    const params: Record<string, string | number | undefined> = {
      limit,
      offset,
    };
    if (active.group) params.group = active.group;
    else if (category && !searchTerm) params.group = category;
    if (active.type) params.type = active.type;
    else if (audienceType && !searchTerm) params.type = audienceType;
    if (active.articles.length) {
      const ids = active.articles.map((a) => String(a.id || '').trim()).filter(Boolean);
      const names = active.articles
        .filter((a) => !String(a.id || '').trim())
        .map((a) => a.name.trim())
        .filter(Boolean);
      // Prefer ids so duplicate article names stay independently selectable.
      if (ids.length) params.article_id = ids.join('|');
      if (names.length) params.article = names.join('|');
    }
    if (active.purity) params.purity = active.purity;
    if (active.sort) params.sort = active.sort;
    if (active.priceMin !== undefined) params.price_min = active.priceMin;
    if (active.priceMax !== undefined) params.price_max = active.priceMax;
    if (active.hasImage) params.has_image = 'true';
    if (searchTerm) params.search = searchTerm;
    return params;
  }, [active, category, audienceType, searchTerm, page]);

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    const key = listingCacheKey(category, active, audienceType, searchTerm, page);
    const hit = readListingCache(key);

    // Soft revisit: show cache immediately, refresh in background
    if (hit) {
      setItems(hit.items);
      setTotal(hit.total);
      setFilterOptions(hit.filterOptions);
      hasLoadedRef.current = true;
      setInitialLoading(false);
    } else {
      setInitialLoading(true);
    }
    setError(null);

    try {
      const filterQuery: Record<string, string | undefined> = {};
      if (queryParams.group) filterQuery.group = String(queryParams.group);
      if (queryParams.type) filterQuery.type = String(queryParams.type);
      if (queryParams.article) filterQuery.article = String(queryParams.article);
      if (queryParams.article_id) filterQuery.article_id = String(queryParams.article_id);
      if (queryParams.purity) filterQuery.purity = String(queryParams.purity);
      if (queryParams.has_image) filterQuery.has_image = String(queryParams.has_image);
      if (queryParams.search) filterQuery.search = String(queryParams.search);

      const [catalog, filtersPayload] = await Promise.all([
        fetchCatalog(queryParams),
        fetchCatalogFilters(filterQuery),
      ]);

      // Ignore stale responses when filters change quickly
      if (requestId !== requestIdRef.current) return;

      const nextFilters: FilterOptions = {
        type: filtersPayload.filters.type || [],
        group: filtersPayload.filters.group || [],
        article: filtersPayload.filters.article || [],
        purity: filtersPayload.filters.purity || [],
      };
      const nextItems = catalog.items || [];
      const nextTotal = catalog.total || 0;

      setItems(nextItems);
      setTotal(nextTotal);
      setFilterOptions(nextFilters);
      hasLoadedRef.current = true;
      listingCache.set(key, {
        items: nextItems,
        total: nextTotal,
        filterOptions: nextFilters,
        at: Date.now(),
      });
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if (!hasLoadedRef.current) {
        setItems([]);
        setTotal(0);
      }
      setError(err instanceof Error ? err.message : 'Failed to load inventory');
    } finally {
      if (requestId === requestIdRef.current) {
        setInitialLoading(false);
      }
    }
  }, [queryParams, active, category, audienceType, searchTerm, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!filtersOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [filtersOpen]);

  const clearFilters = () => {
    startTransition(() => {
      setActive({ articles: [], type: audienceType, sort: '', hasImage: false });
      setPage(1);
    });
  };

  return (
    <main className="w-full bg-[#f9f9f9] min-h-screen font-sans pb-28 lg:pb-20">
      <div className="max-w-[1480px] mx-auto px-4 md:px-8 mt-6">
        {searchTerm ? (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="text-gray-500 text-sm">Search results for:</span>
              <span className="font-bold text-navy text-[15px] bg-blue-50 text-[#032C5E] px-3 py-1 rounded-full border border-blue-100">
                &ldquo;{searchTerm}&rdquo;
              </span>
              <span className="text-gray-400 text-sm font-medium">
                ({total} {total === 1 ? 'item' : 'items'})
              </span>
            </div>
            <Link
              href={category ? `/jewellery/${category}` : '/jewellery'}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-coral hover:bg-coralDark px-3.5 py-1.5 rounded-full transition-all shadow-sm"
            >
              <span>✕ Clear Search</span>
            </Link>
          </div>
        ) : null}

        <div className="flex flex-col lg:flex-row gap-6 xl:gap-8 items-start">
          {/* Desktop sidebar */}
          <aside className="hidden lg:flex lg:flex-col w-[256px] shrink-0 bg-white shadow-sm border border-gray-100 sticky top-24 h-[calc(100vh-120px)] overflow-hidden rounded-lg">
            <div className="bg-[#032C5E] text-white px-4 py-3 font-medium tracking-wide shrink-0 z-10 flex items-center justify-between">
              <span>FILTERS</span>
              {activeCount > 0 ? (
                <button
                  type="button"
                  className="text-[11px] uppercase tracking-wide opacity-90 hover:opacity-100"
                  onClick={clearFilters}
                >
                  Clear
                </button>
              ) : null}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
              <FiltersBody
                category={category}
                filterOptions={filterOptions}
                active={active}
                setActive={setActive}
                setPage={setPage}
                loading={initialLoading}
              />
            </div>
          </aside>

          {/* Product grid — full width on mobile; keep layout stable while refreshing */}
          <div className="flex-1 w-full min-w-0 relative">
            <div className="flex flex-col xs:flex-row xs:items-center justify-between gap-2 mb-4">
              <span className="text-xs sm:text-sm text-gray-500">
                {total > 0 ? `Showing ${(page - 1) * PAGE_SIZE + 1} - ${Math.min(page * PAGE_SIZE, total)} of ${total} items` : ''}
              </span>
              <div className="flex items-center gap-2 xs:ml-auto min-w-0">
                <label htmlFor="sort-select" className="text-sm font-medium text-gray-600 hidden sm:block">Sort by:</label>
                <select
                  id="sort-select"
                  className="text-sm border border-gray-300 rounded-md py-1.5 px-2 bg-white focus:outline-none focus:ring-1 focus:ring-[#032C5E] focus:border-[#032C5E] text-gray-700 font-medium cursor-pointer w-full xs:w-auto max-w-full"
                  value={active.sort || ''}
                  onChange={(e) => {
                    const nextSort = e.target.value;
                    if (typeof window !== 'undefined') {
                      sessionStorage.setItem('anagha_sort', nextSort);
                    }
                    startTransition(() => {
                      setActive((prev) => ({ ...prev, sort: nextSort }));
                      setPage(1);
                    });
                  }}
                >
                  <option value="">Popular</option>
                  <option value="image_first">Image First</option>
                  <option value="price_asc">Low to high</option>
                  <option value="price_desc">High to low</option>
                  <option value="newest">New items</option>
                </select>
              </div>
            </div>

            {initialLoading ? (
              <div className="flex flex-col items-center justify-center py-32 text-center bg-white rounded-xl border border-gray-100 shadow-sm">
                <div className="w-12 h-12 border-4 border-[#032C5E] border-t-transparent rounded-full animate-spin mb-4" />
                <p className="text-gray-400 font-medium">Loading...</p>
              </div>
            ) : error && items.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-24 text-center px-4 bg-white rounded-xl border border-gray-100 shadow-sm">
                <h2 className="text-xl font-domine text-gray-700 mb-2">Catalog unavailable</h2>
                <p className="text-gray-400 text-sm max-w-md">{error}</p>
                <p className="text-gray-400 text-xs mt-3">
                  Catalog is loaded from the website database. Try again, or Re-import ERP from admin if stock is empty.
                </p>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 px-6 text-center bg-white rounded-xl border border-gray-100 shadow-sm">
                <div className="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center text-gray-400 mb-4">
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                </div>
                <h2 className="text-xl font-bold text-navy mb-2">No products found</h2>
                <p className="text-gray-500 text-sm max-w-md">
                  {searchTerm
                    ? `We couldn't find any available items matching "${searchTerm}". Try checking your spelling or searching for another category.`
                    : 'No available items match the selected filters.'}
                </p>
                
                {/* Popular search chips */}
                <div className="mt-6">
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">Popular Searches</p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {['Haram', 'Necklace', 'Earrings', 'Silver Anklet', 'Bangles', 'Gold Coins', 'Kasulaperu'].map((chip) => (
                      <Link
                        key={chip}
                        href={`/jewellery?search=${encodeURIComponent(chip.toLowerCase())}`}
                        className="text-xs bg-gray-100 hover:bg-[#032C5E] hover:text-white text-gray-700 px-3 py-1.5 rounded-full transition-colors font-medium"
                      >
                        {chip}
                      </Link>
                    ))}
                  </div>
                </div>

                <Link
                  href="/jewellery"
                  className="mt-6 inline-flex items-center gap-2 bg-navy text-white text-xs font-bold uppercase tracking-wider px-5 py-2.5 rounded-full hover:bg-navy/90 transition-all shadow"
                >
                  Browse All Jewellery →
                </Link>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-5 lg:gap-6">
                  {items.map((product) => (
                    <ProductCard key={product.id || product.tag_number} product={product} />
                  ))}
                </div>
                
                {total > PAGE_SIZE ? (
                  <div className="mt-12 flex justify-center items-center gap-2">
                    <button
                      type="button"
                      disabled={page === 1}
                      onClick={() => {
                        setPage((p) => p - 1);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="px-4 py-2 text-sm font-medium border border-gray-300 rounded-md bg-white text-gray-700 hover:bg-[#032C5E] hover:text-white hover:border-[#032C5E] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      Previous
                    </button>
                    <span className="text-sm text-gray-600 px-4 font-medium">
                      Page {page} of {Math.ceil(total / PAGE_SIZE)}
                    </span>
                    <button
                      type="button"
                      disabled={page >= Math.ceil(total / PAGE_SIZE)}
                      onClick={() => {
                        setPage((p) => p + 1);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="px-4 py-2 text-sm font-medium border border-gray-300 rounded-md bg-white text-gray-700 hover:bg-[#032C5E] hover:text-white hover:border-[#032C5E] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      Next
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Mobile bottom Filters tab */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-[60] pointer-events-none">
        <div
          className="pointer-events-auto border-t border-gray-200 bg-white/95 backdrop-blur-sm shadow-[0_-4px_20px_rgba(0,0,0,0.08)]"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            className="w-full flex items-center justify-center gap-2 px-4 py-3.5 text-[#032C5E] font-semibold text-[13px] uppercase tracking-widest"
            aria-haspopup="dialog"
            aria-expanded={filtersOpen}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M4 5h16M7 12h10M10 19h4" strokeLinecap="round" />
            </svg>
            Filters
            {activeCount > 0 ? (
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#032C5E] text-white text-[11px] font-bold flex items-center justify-center">
                {activeCount}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {/* Mobile filters bottom sheet */}
      {filtersOpen ? (
        <div className="lg:hidden fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label="Filters">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            aria-label="Close filters"
            onClick={() => setFiltersOpen(false)}
          />
          <div
            className="absolute inset-x-0 bottom-0 max-h-[85vh] flex flex-col bg-white rounded-t-2xl shadow-2xl"
            style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 shrink-0">
              <div className="flex items-center gap-3">
                <span className="font-domine text-[#032C5E] text-lg font-bold">Filters</span>
                {activeCount > 0 ? (
                  <span className="text-[12px] text-gray-400">{activeCount} applied</span>
                ) : null}
              </div>
              <div className="flex items-center gap-3">
                {activeCount > 0 ? (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-[12px] font-semibold uppercase tracking-wide text-[#2e6da4]"
                  >
                    Clear
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  className="w-9 h-9 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center"
                  aria-label="Close"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
            <div className="overflow-y-auto flex-1 min-h-[50vh] overscroll-contain">
              <FiltersBody
                category={category}
                filterOptions={filterOptions}
                active={active}
                setActive={setActive}
                setPage={setPage}
                loading={initialLoading}
              />
            </div>
            <div className="shrink-0 border-t border-gray-100 p-4 bg-white">
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                className="w-full bg-[#032C5E] text-white font-bold text-[12px] uppercase tracking-widest py-3.5 rounded-full"
              >
                Show {total} result{total === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
