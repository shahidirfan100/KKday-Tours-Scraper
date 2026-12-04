export const DEFAULT_START_URL = 'https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list';

export const LISTING_PATH = '/api/_nuxt/category/fetch-category-list-initial-data';

export const PRODUCTS_PER_PAGE = 10;

export const SORT_OPTIONS = ['prec', 'omdesc', 'pasc', 'pdesc', 'sdesc', 'cdesc'];
export const DEFAULT_SORT_BY = 'prec';

const SORT_ALIASES = {
    FEATURED: 'prec',
    RECOMMENDED: 'prec',
    RECOMMEND: 'prec',
    DEFAULT: 'prec',
    PREC: 'prec',
    POPULAR: 'omdesc',
    BEST_SELLING: 'omdesc',
    BESTSELLING: 'omdesc',
    MOST_POPULAR: 'omdesc',
    ORDER_DESC: 'omdesc',
    OMDESC: 'omdesc',
    PRICE_LOW: 'pasc',
    PRICE_ASC: 'pasc',
    PRICE_LOW_TO_HIGH: 'pasc',
    LOWEST_PRICE: 'pasc',
    PASC: 'pasc',
    PRICE_HIGH: 'pdesc',
    PRICE_DESC: 'pdesc',
    PRICE_HIGH_TO_LOW: 'pdesc',
    HIGHEST_PRICE: 'pdesc',
    PDESC: 'pdesc',
    RATING: 'sdesc',
    RATING_DESC: 'sdesc',
    HIGHEST_RATING: 'sdesc',
    TOP_RATED: 'sdesc',
    SCORE_DESC: 'sdesc',
    SDESC: 'sdesc',
    NEWEST: 'cdesc',
    LATEST: 'cdesc',
    MOST_RECENT: 'cdesc',
    CREATED_DESC: 'cdesc',
    CDESC: 'cdesc',
};

const LOCALE_PATTERN = /^[a-z]{2}(?:-[a-z]{2})?$/i;
const CATEGORY_SEGMENTS = new Set(['category', 'category-nuxt']);

export function toPositiveInt(value, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 1) return fallback;
    return Math.floor(number);
}

export function normalizeStartUrls(value) {
    const raw = Array.isArray(value) ? value : [value];
    return raw
        .flatMap((item) => {
            if (typeof item === 'string') return [item];
            if (item && typeof item.url === 'string') return [item.url];
            return [];
        })
        .map((item) => item.trim())
        .filter(Boolean);
}

export function parseListingTarget(rawValue) {
    const raw = String(rawValue ?? '').trim();
    if (!raw) return null;

    let url;
    try {
        url = new URL(raw);
    } catch {
        return null;
    }

    if (!/(^|\.)kkday\.com$/i.test(url.hostname)) return null;

    const segments = url.pathname.split('/').filter(Boolean);
    const categoryIndex = segments.findIndex((segment) => CATEGORY_SEGMENTS.has(segment.toLowerCase()));
    if (categoryIndex < 0) return null;

    const locale = categoryIndex >= 1 && LOCALE_PATTERN.test(segments[0]) ? segments[0].toLowerCase() : 'en';
    const rest = segments.slice(categoryIndex + 1);
    if (rest.length > 0 && rest[rest.length - 1].toLowerCase() === 'list') rest.pop();

    const location = rest[0] || null;
    const category = rest.length > 1 ? rest.slice(1).join('/') : null;
    if (!location || !category) return null;

    const keyword = url.searchParams.get('keyword') || undefined;

    return {
        locale,
        location,
        category,
        keyword,
        listingUrl: url.href,
        referer: `${url.origin}/${locale}/category/${location}/${category}/list`,
    };
}

export function normalizeSortBy(value) {
    const key = String(value ?? '')
        .trim()
        .toUpperCase()
        .replace(/[\s-]+/g, '_');
    return SORT_ALIASES[key] || DEFAULT_SORT_BY;
}

export function buildListingUrl({ location, category, locale, page, sort, keyword }) {
    const params = new URLSearchParams();
    params.set('location', location);
    params.set('category', category);
    params.set('locale', locale);
    params.set('page', String(page));
    if (sort) params.set('sort', sort);
    if (keyword) params.set('keyword', keyword);
    return `https://www.kkday.com${LISTING_PATH}?${params.toString()}`;
}

export function extractListingData(payload) {
    const initialData = payload?.data?.initialData;
    if (!initialData) return null;

    return {
        products: Array.isArray(initialData.products) ? initialData.products : [],
        totalPage: toFiniteNumber(initialData.totalPage),
        productCount: toFiniteNumber(initialData.productCount),
        locationName: cleanString(initialData.location_info?.name),
        locationCode: cleanString(initialData.location_info?.code),
        categoryName: cleanString(initialData.category_hierarchy?.[0]?.name),
        defaultSort: cleanString(initialData.defaultSort),
    };
}

export function mapProduct(product, context) {
    const productId = toFiniteNumber(product?.prod_mid);
    const images = Array.isArray(product?.img_url_list)
        ? [...new Set(product.img_url_list.map((image) => cleanString(image)).filter(Boolean))]
        : [];
    const destinations = Array.isArray(product?.destinations)
        ? product.destinations
              .map((destination) => ({
                  code: cleanString(destination?.code),
                  name: cleanString(destination?.name),
              }))
              .filter((destination) => destination.code || destination.name)
        : [];
    const subCategories = Array.isArray(product?.product_category?.sub)
        ? product.product_category.sub.filter(Boolean)
        : [];
    const displayTags = Array.isArray(product?.display_tags)
        ? product.display_tags.map((tag) => cleanString(tag)).filter(Boolean)
        : [];
    const recommendTags = Array.isArray(product?.recommend_tags?.order)
        ? product.recommend_tags.order.map((tag) => cleanString(tag?.display_text)).filter(Boolean)
        : [];

    const productPath = cleanString(product?.url) || `/product/${productId ?? ''}`;
    const productUrl = /^https?:/i.test(productPath)
        ? productPath
        : `https://www.kkday.com/${context.locale || 'en'}${productPath.startsWith('/') ? '' : '/'}${productPath}`;

    return dropEmptyValues({
        product_id: productId,
        product_oid: toFiniteNumber(product?.prod_oid),
        title: cleanString(product?.name),
        description: cleanString(product?.introduction),
        url: productId ? productUrl : null,
        image: images[0] ?? null,
        images,
        price: toFiniteNumber(product?.min_price),
        price_min: toFiniteNumber(product?.min_price),
        price_max: toFiniteNumber(product?.max_price),
        original_price: toFiniteNumber(product?.official_price),
        discount: toFiniteNumber(product?.discount),
        currency: cleanString(product?.currency),
        rating: toFiniteNumber(product?.rating_star),
        rating_count: toFiniteNumber(product?.rating_count),
        orders: cleanString(product?.show_order_count),
        sale_status: toFiniteNumber(product?.sale_status),
        earliest_sale_date: cleanString(product?.earliest_sale_date),
        is_tourism_product: toBoolean(product?.is_tourism_product),
        is_kkday_best_route: toBoolean(product?.is_kkday_best_route),
        is_marketplace: toBoolean(product?.is_marketplace),
        is_zero_price: toBoolean(product?.is_zero_price),
        is_display_price: toBoolean(product?.is_display_price),
        category: cleanString(product?.product_category?.main),
        sub_categories: subCategories,
        display_tags: displayTags,
        destinations,
        recommend_tags: recommendTags,
        listing_url: context.listingUrl,
        location: context.location ?? null,
        location_code: context.locationCode ?? null,
        category_name: context.categoryName ?? null,
        locale: context.locale,
        sort: context.sort,
        page: context.page,
        position: context.position,
        scraped_at: context.scrapedAt,
    });
}

export function classifyHttpFailure(status, { canRotate = false } = {}) {
    if (status === 403) {
        return {
            retryable: canRotate,
            reason: canRotate
                ? 'KKday access challenge'
                : 'KKday blocked this request from the current IP (no proxy is configured)',
        };
    }

    if (status === 404 || status === 410) {
        return { retryable: false, reason: 'KKday has no listing for this location and category' };
    }

    if (status === 429) return { retryable: true, reason: 'KKday rate limit' };
    if (status >= 500) return { retryable: true, reason: `KKday server error (HTTP ${status})` };

    return { retryable: false, reason: `KKday rejected the request (HTTP ${status})` };
}

export function readServerMessage(body) {
    try {
        const parsed = JSON.parse(body);
        const message = parsed?.statusMessage;
        return typeof message === 'string' && message.length <= 160 ? message.trim() || null : null;
    } catch {
        return null;
    }
}

export function uniqueBy(items, keyFn) {
    const seen = new Set();
    return items.filter((item) => {
        const key = keyFn(item);
        if (key === null || key === undefined || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function dropEmptyValues(record) {
    return Object.fromEntries(
        Object.entries(record).filter(([, value]) => {
            if (value === null || value === undefined) return false;
            if (Array.isArray(value)) return value.length > 0;
            if (typeof value === 'string') return value.trim() !== '';
            return true;
        }),
    );
}

function cleanString(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed || null;
}

function toFiniteNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function toBoolean(value) {
    return typeof value === 'boolean' ? value : null;
}
