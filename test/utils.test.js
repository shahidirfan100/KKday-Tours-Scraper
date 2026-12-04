import { describe, expect, it } from 'vitest';

import {
    buildListingUrl,
    classifyHttpFailure,
    DEFAULT_SORT_BY,
    extractListingData,
    mapProduct,
    normalizeSortBy,
    normalizeStartUrls,
    parseListingTarget,
    readServerMessage,
    toPositiveInt,
    uniqueBy,
} from '../src/utils.js';

describe('parseListingTarget', () => {
    it('parses a localized category listing URL', () => {
        expect(parseListingTarget('https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list')).toEqual({
            locale: 'en',
            location: 'jp-tokyo',
            category: 'attraction-tickets',
            keyword: undefined,
            listingUrl: 'https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list',
            referer: 'https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list',
        });
    });

    it('parses the category-nuxt alias path', () => {
        const target = parseListingTarget('https://www.kkday.com/zh-tw/category-nuxt/jp-tokyo/attraction-tickets/list');
        expect(target?.locale).toBe('zh-tw');
        expect(target?.location).toBe('jp-tokyo');
        expect(target?.category).toBe('attraction-tickets');
    });

    it('keeps the keyword query parameter', () => {
        const target = parseListingTarget(
            'https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list?keyword=disney',
        );
        expect(target?.keyword).toBe('disney');
    });

    it('defaults a missing locale segment to en', () => {
        const target = parseListingTarget('https://www.kkday.com/category/jp-tokyo/attraction-tickets/list');
        expect(target?.locale).toBe('en');
    });

    it('rejects non-KKday and non-listing URLs', () => {
        expect(parseListingTarget('https://example.com/en/category/jp-tokyo/attraction-tickets/list')).toBeNull();
        expect(parseListingTarget('https://www.kkday.com/en/product/133300')).toBeNull();
        expect(parseListingTarget('https://www.kkday.com/en/category/jp-tokyo/list')).toBeNull();
        expect(parseListingTarget('not a url')).toBeNull();
    });
});

describe('normalizeStartUrls', () => {
    it('accepts strings, objects, and empty values', () => {
        expect(normalizeStartUrls(' https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list ')).toEqual([
            'https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list',
        ]);
        expect(normalizeStartUrls([{ url: 'https://www.kkday.com/en/category/jp-tokyo/day-tours/list' }])).toEqual([
            'https://www.kkday.com/en/category/jp-tokyo/day-tours/list',
        ]);
        expect(normalizeStartUrls(undefined)).toEqual([]);
        expect(normalizeStartUrls(['', '  '])).toEqual([]);
    });
});

describe('normalizeSortBy', () => {
    it('accepts every KKday sort code', () => {
        for (const sort of ['prec', 'omdesc', 'pasc', 'pdesc', 'sdesc', 'cdesc']) {
            expect(normalizeSortBy(sort)).toBe(sort);
        }
    });

    it('maps friendly aliases and falls back for unknown values', () => {
        expect(normalizeSortBy('Price low to high')).toBe('pasc');
        expect(normalizeSortBy('HIGHEST_RATING')).toBe('sdesc');
        expect(normalizeSortBy('Popular')).toBe('omdesc');
        expect(normalizeSortBy('bogus')).toBe(DEFAULT_SORT_BY);
        expect(normalizeSortBy(undefined)).toBe(DEFAULT_SORT_BY);
    });
});

describe('buildListingUrl', () => {
    it('builds the listing API URL with the expected parameters', () => {
        expect(
            buildListingUrl({
                location: 'jp-tokyo',
                category: 'attraction-tickets',
                locale: 'en',
                page: 2,
                sort: 'pdesc',
            }),
        ).toBe(
            'https://www.kkday.com/api/_nuxt/category/fetch-category-list-initial-data?location=jp-tokyo&category=attraction-tickets&locale=en&page=2&sort=pdesc',
        );
    });

    it('includes the keyword when present', () => {
        const url = buildListingUrl({
            location: 'jp-tokyo',
            category: 'attraction-tickets',
            locale: 'en',
            page: 1,
            sort: 'prec',
            keyword: 'disney',
        });
        expect(url).toContain('keyword=disney');
    });
});

describe('toPositiveInt and uniqueBy', () => {
    it('normalizes positive integers', () => {
        expect(toPositiveInt('25', 20)).toBe(25);
        expect(toPositiveInt(0, 20)).toBe(20);
        expect(toPositiveInt(-5, 20)).toBe(20);
        expect(toPositiveInt('abc', 20)).toBe(20);
        expect(toPositiveInt(undefined, 20)).toBe(20);
    });

    it('removes duplicate keys and null keys', () => {
        expect(uniqueBy([{ id: 1 }, { id: 1 }, { id: 2 }, { id: null }], (item) => item.id)).toEqual([
            { id: 1 },
            { id: 2 },
        ]);
    });
});

describe('extractListingData', () => {
    it('reads the pagination and metadata fields', () => {
        const listing = extractListingData({
            data: {
                initialData: {
                    products: [{ prod_mid: 1 }],
                    totalPage: 15,
                    productCount: 142,
                    defaultSort: 'prec',
                    location_info: { name: 'Tokyo', code: 'D-JP-3261' },
                    category_hierarchy: [{ name: 'Attraction Tickets' }],
                },
            },
        });

        expect(listing).toEqual({
            products: [{ prod_mid: 1 }],
            totalPage: 15,
            productCount: 142,
            locationName: 'Tokyo',
            locationCode: 'D-JP-3261',
            categoryName: 'Attraction Tickets',
            defaultSort: 'prec',
        });
    });

    it('returns null when the payload has no listing data', () => {
        expect(extractListingData({ data: { common: {} } })).toBeNull();
    });
});

describe('mapProduct', () => {
    const context = {
        listingUrl: 'https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list',
        location: 'Tokyo',
        locationCode: 'D-JP-3261',
        categoryName: 'Attraction Tickets',
        locale: 'en',
        sort: 'prec',
        page: 1,
        position: 1,
        scrapedAt: '2026-10-18T00:00:00.000Z',
    };

    const product = {
        prod_mid: 133300,
        prod_oid: 133300,
        name: 'SHIBUYA SKY Observation Deck Tickets in Tokyo',
        introduction: 'Book SHIBUYA SKY tickets in Tokyo.',
        rating_count: 14748,
        rating_star: 4.7,
        show_order_count: '300K+',
        earliest_sale_date: '20261019',
        sale_status: 1,
        purchase_type: null,
        readable_url: 'shibuya-sky-observatory-e-ticket-tokyo',
        product_category: { main: 'CATEGORY_001', sub: ['CATEGORY_001_01'] },
        display_tags: ['Instant Confirmation'],
        img_url_list: ['https://image.kkday.com/1.jpg', 'https://image.kkday.com/1.jpg'],
        currency: 'USD',
        official_price: 17.09,
        max_price: 21.52,
        min_price: 17.09,
        discount: 0,
        destinations: [{ code: 'D-JP-3261', name: 'Tokyo' }],
        is_marketplace: false,
        supplier_name: null,
        supplier_badge: 0,
        is_kkday_best_route: false,
        recommend_tags: { order: [{ display_text: '300K+ booked', key: 'order_7d' }] },
        url: '/product/133300-shibuya-sky-observatory-e-ticket-tokyo',
    };

    it('maps the core product fields and deduplicates images', () => {
        const record = mapProduct(product, context);

        expect(record.product_id).toBe(133300);
        expect(record.title).toBe('SHIBUYA SKY Observation Deck Tickets in Tokyo');
        expect(record.url).toBe('https://www.kkday.com/en/product/133300-shibuya-sky-observatory-e-ticket-tokyo');
        expect(record.image).toBe('https://image.kkday.com/1.jpg');
        expect(record.images).toEqual(['https://image.kkday.com/1.jpg']);
        expect(record.price).toBe(17.09);
        expect(record.rating).toBe(4.7);
        expect(record.location).toBe('Tokyo');
        expect(record.category_name).toBe('Attraction Tickets');
        expect(record.recommend_tags).toEqual(['300K+ booked']);
    });

    it('drops always-null fields from the record', () => {
        const record = mapProduct(product, context);

        expect(record).not.toHaveProperty('purchase_type');
        expect(record).not.toHaveProperty('supplier_name');
        expect(record).not.toHaveProperty('readable_url');
    });

    it('keeps a false boolean value', () => {
        const record = mapProduct(product, context);
        expect(record.is_marketplace).toBe(false);
        expect(record.is_kkday_best_route).toBe(false);
    });
});

describe('classifyHttpFailure', () => {
    it('treats a 403 as retryable only when the proxy can rotate the IP', () => {
        expect(classifyHttpFailure(403, { canRotate: true })).toEqual({
            retryable: true,
            reason: 'KKday access challenge',
        });
        expect(classifyHttpFailure(403).retryable).toBe(false);
        expect(classifyHttpFailure(403).reason).toContain('no proxy');
    });

    it('never retries a missing category or location', () => {
        expect(classifyHttpFailure(404).retryable).toBe(false);
        expect(classifyHttpFailure(410).retryable).toBe(false);
        expect(classifyHttpFailure(404).reason).toContain('no listing');
    });

    it('retries rate limits and server errors', () => {
        expect(classifyHttpFailure(429).retryable).toBe(true);
        expect(classifyHttpFailure(500).retryable).toBe(true);
        expect(classifyHttpFailure(503).retryable).toBe(true);
    });

    it('does not retry other client errors', () => {
        expect(classifyHttpFailure(400).retryable).toBe(false);
        expect(classifyHttpFailure(401).retryable).toBe(false);
    });
});

describe('readServerMessage', () => {
    it('reads the KKday status message', () => {
        expect(readServerMessage('{ "statusCode": 404, "statusMessage": "Category not found: theme-parks" }')).toBe(
            'Category not found: theme-parks',
        );
    });

    it('ignores HTML challenges and long messages', () => {
        expect(readServerMessage('<!DOCTYPE html><html></html>')).toBeNull();
        expect(readServerMessage(JSON.stringify({ statusMessage: 'x'.repeat(200) }))).toBeNull();
        expect(readServerMessage('')).toBeNull();
    });
});
