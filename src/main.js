import { Actor, log } from 'apify';
import { Impit } from 'impit';

import {
    buildListingUrl,
    classifyHttpFailure,
    DEFAULT_SORT_BY,
    DEFAULT_START_URL,
    extractListingData,
    mapProduct,
    normalizeSortBy,
    normalizeStartUrls,
    parseListingTarget,
    PRODUCTS_PER_PAGE,
    readServerMessage,
    toPositiveInt,
    uniqueBy,
} from './utils.js';

const DEFAULT_RESULTS_WANTED = 20;
const DEFAULT_MAX_PAGES = 10;
const MAX_REQUEST_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 45000;
const BACKOFF_BASE_MS = 800;
const BACKOFF_MAX_MS = 8000;
const PAGE_PAUSE_MS = 300;

let proxyConfiguration;
let client;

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
        throw new Error(
            'No valid KKday category listing URLs were provided. Use a URL such as https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list.',
        );
    }

    proxyConfiguration = await resolveProxyConfiguration(input.proxyConfiguration);
    client = await createClient();

    const scrapedAt = new Date().toISOString();
    const seenProducts = new Set();
    const outcomes = [];
    let saved = 0;
    let pagesFetched = 0;

    log.info(
        `KKday Tours Scraper started | listings=${targets.length} | sort=${sortBy} | results=${resultsWanted} | maxPages=${maxPages} | proxy=${proxyConfiguration ? 'on' : 'off'}`,
    );

    for (const target of targets) {
        if (saved >= resultsWanted) break;

        const result = await scrapeListing({
            target,
            sortBy,
            resultsWanted: resultsWanted - saved,
            maxPages,
            scrapedAt,
            seenProducts,
        });

        saved += result.saved;
        pagesFetched += result.pagesFetched;
        outcomes.push({ url: target.listingUrl, ...result });

        if (result.error) {
            log.warning(`Listing ${target.listingUrl} failed: ${result.error}`);
        } else if (result.partial) {
            log.warning(
                `Listing ${target.listingUrl} stopped early after saving ${result.saved} items; the remaining pages were skipped`,
            );
        } else if (result.saved === 0) {
            log.warning(`Listing ${target.listingUrl} returned no products for this location, category, or keyword`);
        } else {
            log.info(
                `Listing ${target.location}/${target.category} completed | "${result.categoryName || target.category}" | saved=${result.saved} | pages=${result.pagesFetched} | total=${saved}/${resultsWanted}`,
            );
        }
    }

    const failed = outcomes.filter((outcome) => outcome.error);
    const empty = outcomes.filter((outcome) => !outcome.error && outcome.saved === 0);

    const stopReason = saved >= resultsWanted ? 'result limit reached' : 'all listings processed';

    log.info(
        `Done | saved=${saved} | listings=${outcomes.length}/${targets.length} | pages=${pagesFetched} | sort=${sortBy} | failed=${failed.length} | empty=${empty.length} | stop=${stopReason}`,
    );

    if (saved === 0) {
        throw new Error(buildEmptyRunMessage({ failed, empty, blocked: failed.some((outcome) => outcome.blocked) }));
    }

    await Actor.exit();
} catch (error) {
    log.error(`Run failed: ${error.stack || error.message}`);
    await Actor.exit({ exitCode: 1 });
}

async function scrapeListing({ target, sortBy, resultsWanted, maxPages, scrapedAt, seenProducts }) {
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

        let payload;
        try {
            payload = await requestJson(buildListingUrl({ ...target, page, sort: sortBy }), headers, {
                label: `listing ${target.location}/${target.category} page ${page}`,
            });
        } catch (error) {
            // Already saved pages stay in the dataset, so keep the partial result instead of discarding it.
            if (saved > 0) {
                return { saved, pagesFetched, categoryName, error: null, partial: true, blocked: false };
            }
            return {
                saved: 0,
                pagesFetched,
                categoryName,
                error: error.message,
                partial: false,
                blocked: error.status === 403,
            };
        }

        const listing = extractListingData(payload);
        if (!listing) {
            return {
                saved,
                pagesFetched,
                categoryName,
                error: 'the KKday response did not contain listing data; the API shape may have changed',
                partial: saved > 0,
                blocked: false,
            };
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

        pagesFetched++;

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

        const batch = mapped.slice(0, resultsWanted - saved);

        if (batch.length > 0) {
            await Actor.pushData(batch);
            saved += batch.length;
            log.info(`Saved ${batch.length} products from page ${page}. Total: ${saved}/${resultsWanted}`);
        }

        if (totalPages !== null && page >= totalPages) break;
        if (listing.products.length < PRODUCTS_PER_PAGE) break;

        await sleep(PAGE_PAUSE_MS + Math.floor(Math.random() * 200));
    }

    return { saved, pagesFetched, categoryName, error: null, partial: false, blocked: false };
}

async function requestJson(url, headers, { label }) {
    const canRotate = Boolean(proxyConfiguration);
    let lastError;

    for (let attempt = 1; attempt <= MAX_REQUEST_ATTEMPTS; attempt++) {
        try {
            const response = await client.fetch(url, { headers, timeout: REQUEST_TIMEOUT_MS });
            const text = await response.text();

            if (!response.ok) {
                throw buildHttpError(response.status, label, text, response.headers, canRotate);
            }

            try {
                return JSON.parse(text);
            } catch {
                const error = new Error(`KKday returned a non-JSON response for ${label}`);
                error.retryable = canRotate;
                throw error;
            }
        } catch (error) {
            lastError = error;
            // Transport failures carry no HTTP status, so they are worth another attempt.
            const retryable = error.retryable ?? error.status === undefined;
            if (!retryable || attempt >= MAX_REQUEST_ATTEMPTS) break;

            if (error.status === 403 || error.status === 429) {
                const rotated = await rotateClient();
                if (!rotated) break;
            }

            const delay = retryDelay(attempt, error.retryAfterMs);
            log.warning(
                `Retrying ${label} in ${delay}ms after "${error.message}" (${attempt}/${MAX_REQUEST_ATTEMPTS})`,
            );
            await sleep(delay);
        }
    }

    throw lastError;
}

function buildHttpError(status, label, body, headers, canRotate) {
    const { retryable, reason } = classifyHttpFailure(status, { canRotate });
    const serverMessage = readServerMessage(body);
    const error = new Error(`${reason} while requesting ${label}${serverMessage ? `: ${serverMessage}` : ''}`);
    error.status = status;
    error.retryable = retryable;

    const retryAfter = Number(headers?.get?.('retry-after'));
    if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfterMs = retryAfter * 1000;

    return error;
}

function retryDelay(attempt, retryAfterMs) {
    if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) return Math.min(retryAfterMs, BACKOFF_MAX_MS);
    const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1));
    return backoff + Math.floor(Math.random() * 250);
}

async function resolveProxyConfiguration(inputProxyConfiguration) {
    const config = inputProxyConfiguration || {};
    const wantsApifyProxy = Boolean(config.useApifyProxy);
    const hasCustomProxyUrls = Array.isArray(config.proxyUrls) && config.proxyUrls.length > 0;

    if (!wantsApifyProxy && !hasCustomProxyUrls) return undefined;

    if (wantsApifyProxy && !Actor.isAtHome() && !process.env.APIFY_PROXY_PASSWORD) {
        log.warning('Apify Proxy needs the Apify platform or APIFY_PROXY_PASSWORD; running without a proxy');
        return undefined;
    }

    try {
        return await Actor.createProxyConfiguration(config);
    } catch (error) {
        throw new Error(`Proxy configuration failed: ${error.message}`);
    }
}

async function createClient() {
    const proxyUrl = proxyConfiguration ? await proxyConfiguration.newUrl() : undefined;
    return new Impit({ browser: 'chrome', ...(proxyUrl && { proxyUrl }) });
}

async function rotateClient() {
    if (!proxyConfiguration) return false;

    try {
        client = await createClient();
        return true;
    } catch (error) {
        log.warning(`Could not rotate the proxy exit IP: ${error.message}`);
        return false;
    }
}

function buildEmptyRunMessage({ failed, empty, blocked }) {
    const reasons = [...failed, ...empty].map((outcome) =>
        outcome.error ? `${outcome.url} (${outcome.error})` : `${outcome.url} (no products matched)`,
    );
    const parts = [`No listings were saved. ${reasons.join('; ')}`];

    if (blocked) {
        parts.push(
            'KKday blocked requests from this IP. Enable Apify Proxy in "Proxy configuration", or switch it to residential proxies, and run again.',
        );
    }

    return parts.join(' ');
}

function sleep(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}
