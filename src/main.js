import { Actor, log } from 'apify';
import { Impit } from 'impit';

import {
    buildListingUrl,
    DEFAULT_SORT_BY,
    DEFAULT_START_URL,
    extractListingData,
    mapProduct,
    normalizeSortBy,
    normalizeStartUrls,
    parseListingTarget,
    PRODUCTS_PER_PAGE,
    toPositiveInt,
    uniqueBy,
} from './utils.js';

const DEFAULT_RESULTS_WANTED = 20;
const DEFAULT_MAX_PAGES = 10;
const MAX_REQUEST_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 45000;

let lastProxyConfiguration;

await Actor.init();

try {
    const input = (await Actor.getInput()) || {};
    const requestedUrls = normalizeStartUrls(input.startUrls);
    const startUrls = requestedUrls.length > 0 ? requestedUrls : [DEFAULT_START_URL];
    const sortBy = normalizeSortBy(input.sortBy || DEFAULT_SORT_BY);
    const resultsWanted = toPositiveInt(input.results_wanted, DEFAULT_RESULTS_WANTED);
    const maxPages = toPositiveInt(input.max_pages, DEFAULT_MAX_PAGES);

    const targets = uniqueBy(
        startUrls.map(parseListingTarget).filter(Boolean),
        (target) => `${target.locale}:${target.location}:${target.category}:${target.keyword || ''}`,
    );

    if (targets.length === 0) {
        throw new Error('No valid KKday category listing URLs were provided.');
    }

    const clientHolder = { current: await createClient(input.proxyConfiguration) };
    const scrapedAt = new Date().toISOString();
    const seenProducts = new Set();
    let saved = 0;
    let pagesFetched = 0;
    let processedListings = 0;
    const failedListings = [];

    log.info(
        `KKday Tours Scraper started | listings=${targets.length} | sort=${sortBy} | results=${resultsWanted} | maxPages=${maxPages}`,
    );

    for (const target of targets) {
        if (saved >= resultsWanted) break;

        try {
            const result = await scrapeListing({
                target,
                sortBy,
                resultsWanted: resultsWanted - saved,
                maxPages,
                scrapedAt,
                seenProducts,
                getClient: () => clientHolder.current,
                setClient: (nextClient) => {
                    clientHolder.current = nextClient;
                },
            });

            saved += result.saved;
            pagesFetched += result.pagesFetched;
            processedListings++;

            log.info(
                `Listing ${target.location}/${target.category} completed | "${result.categoryName || target.category}" | saved=${result.saved} | pages=${result.pagesFetched} | total=${saved}/${resultsWanted}`,
            );
        } catch (error) {
            failedListings.push(target.listingUrl);
            log.warning(`Listing ${target.listingUrl} failed: ${error.message}`);
        }
    }

    if (saved === 0 && failedListings.length === targets.length) {
        throw new Error(`All KKday listing requests failed: ${failedListings.join(', ')}`);
    }

    log.info(
        `Done | saved=${saved} | listings=${processedListings}/${targets.length} | pages=${pagesFetched} | sort=${sortBy}`,
    );

    await Actor.exit();
} catch (error) {
    log.error(`Run failed: ${error.stack || error.message}`);
    await Actor.exit({ exitCode: 1 });
}

async function scrapeListing({
    target,
    sortBy,
    resultsWanted,
    maxPages,
    scrapedAt,
    seenProducts,
    getClient,
    setClient,
}) {
    const headers = {
        accept: '*/*',
        'accept-language': 'en-US,en;q=0.9',
        market: target.locale,
        referer: target.referer,
    };

    let saved = 0;
    let pagesFetched = 0;
    let locationName = target.location;
    let locationCode = null;
    let categoryName = target.category;
    let totalPages = null;
    let totalProducts = null;

    for (let page = 1; page <= maxPages; page++) {
        if (saved >= resultsWanted) break;

        const payload = await requestJson(getClient(), buildListingUrl({ ...target, page, sort: sortBy }), headers, {
            label: `listing ${target.location}/${target.category} page ${page}`,
            setClient,
        });

        const listing = extractListingData(payload);
        if (!listing) {
            throw new Error('listing data was not found in the API response');
        }

        if (page === 1) {
            locationName = listing.locationName || locationName;
            locationCode = listing.locationCode;
            categoryName = listing.categoryName || categoryName;
            totalPages = listing.totalPage;
            totalProducts = listing.productCount;

            log.info(
                `Listing ${target.location}/${target.category} | "${categoryName}" | products=${totalProducts ?? 'n/a'} | pages=${totalPages ?? 'n/a'} | locale=${target.locale}`,
            );
        }

        if (listing.products.length === 0) break;

        const mapped = [];
        for (const [index, product] of listing.products.entries()) {
            const productId = Number(product?.prod_mid);
            if (!Number.isFinite(productId) || seenProducts.has(productId)) continue;

            seenProducts.add(productId);
            mapped.push(
                mapProduct(product, {
                    listingUrl: target.listingUrl,
                    location: locationName,
                    locationCode,
                    categoryName,
                    locale: target.locale,
                    sort: sortBy,
                    page,
                    position: (page - 1) * PRODUCTS_PER_PAGE + index + 1,
                    scrapedAt,
                }),
            );
        }

        const remaining = resultsWanted - saved;
        const batch = mapped.slice(0, remaining);

        if (batch.length > 0) {
            await Actor.pushData(batch);
            saved += batch.length;
            pagesFetched++;
            log.info(`Saved ${batch.length} products from page ${page}. Total: ${saved}/${resultsWanted}`);
        }

        if (totalPages !== null && page >= totalPages) break;
        if (listing.products.length < PRODUCTS_PER_PAGE) break;

        await sleep(200 + Math.floor(Math.random() * 250));
    }

    return { saved, pagesFetched, categoryName };
}

async function requestJson(client, url, headers, { label, setClient }) {
    let lastError;

    for (let attempt = 1; attempt <= MAX_REQUEST_ATTEMPTS; attempt++) {
        try {
            const response = await withTimeout(client.fetch(url, { headers }), REQUEST_TIMEOUT_MS, label);

            if (response.status === 403) {
                lastError = new Error(`HTTP 403 access challenge while requesting ${label}`);

                if (attempt < MAX_REQUEST_ATTEMPTS) {
                    log.warning(
                        `Access challenge on ${label}; refreshing client and retrying (${attempt}/${MAX_REQUEST_ATTEMPTS})`,
                    );
                    await setClient(await createClient(lastProxyConfiguration));
                    await sleep(700 * attempt);
                    continue;
                }

                throw lastError;
            }

            if (response.status === 429 || response.status >= 500) {
                lastError = new Error(`HTTP ${response.status} while requesting ${label}`);

                if (attempt < MAX_REQUEST_ATTEMPTS) {
                    log.warning(`Retrying ${label} after HTTP ${response.status} (${attempt}/${MAX_REQUEST_ATTEMPTS})`);
                    await sleep(1000 * attempt);
                    continue;
                }

                throw lastError;
            }

            const text = await response.text();
            if (!response.ok) {
                throw new Error(`HTTP ${response.status} while requesting ${label}: ${text.slice(0, 200)}`);
            }

            try {
                return JSON.parse(text);
            } catch {
                throw new Error(`Invalid JSON while requesting ${label}`);
            }
        } catch (error) {
            lastError = error;
            if (attempt >= MAX_REQUEST_ATTEMPTS) throw error;
            log.warning(`Request error for ${label}: ${error.message} (${attempt}/${MAX_REQUEST_ATTEMPTS})`);
            await sleep(700 * attempt);
        }
    }

    throw lastError || new Error(`Request failed for ${label}`);
}

async function createClient(proxyConfiguration) {
    if (proxyConfiguration) lastProxyConfiguration = proxyConfiguration;

    const isApifyCloud = Actor.isAtHome();
    const shouldUseApifyProxy = Boolean(lastProxyConfiguration?.useApifyProxy);
    const hasCustomProxyUrls =
        Array.isArray(lastProxyConfiguration?.proxyUrls) && lastProxyConfiguration.proxyUrls.length > 0;

    const proxyConf =
        (isApifyCloud && shouldUseApifyProxy) || hasCustomProxyUrls
            ? await Actor.createProxyConfiguration(lastProxyConfiguration)
            : undefined;
    const proxyUrl = proxyConf ? await proxyConf.newUrl() : undefined;

    return new Impit({
        browser: 'chrome',
        ...(proxyUrl && { proxyUrl }),
    });
}

function withTimeout(promise, ms, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Request timed out after ${ms}ms for ${label}`)), ms);
    });

    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function sleep(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}
