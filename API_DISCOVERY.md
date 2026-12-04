# KKday Tours Listing API Discovery

Last verified: 2026-12-04 against build 1.0.7.

Read this file before changing request code. It records what the live site actually returns, how the actor requests it, and what has broken before.

## Target

- Listing URL: `https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list`
- Route shape: `/{locale}/category/{location}/{category}/list`
- Accepted aliases: `/category-nuxt/...`, trailing `/list` optional, leading locale optional (defaults to `en`)
- Optional keyword filter: `.../list?keyword=disney` (verified: 1 result for `disney`, 0 for a nonsense keyword)
- Listings tested: `jp-tokyo/attraction-tickets`, `jp-tokyo/day-tours`, `jp-tokyo/transport`, `jp-osaka/attraction-tickets`, `tw-taipei/attraction-tickets`, `kr-seoul/attraction-tickets`, `th-bangkok/day-tours`, `us-new-york/attraction-tickets`, `fr-paris/attraction-tickets`

## Selected API (primary)

- Endpoint: `https://www.kkday.com/api/_nuxt/category/fetch-category-list-initial-data`
- Method: `GET`
- Auth: none. No cookie, CSRF token, or API key is used.
- Query parameters:
    - `location` - location slug from the listing URL, for example `jp-tokyo`
    - `category` - category slug from the listing URL, for example `attraction-tickets`
    - `locale` - locale from the listing URL, for example `en`
    - `page` - 1-based page number
    - `sort` - `prec`, `omdesc`, `pasc`, `pdesc`, `sdesc`, or `cdesc`
    - `keyword` - optional keyword filter taken from the listing URL query
- Response marker: `data.initialData.products` array plus `data.initialData.totalPage` and `data.initialData.productCount`

## Request contract

```text
accept: */*
accept-language: en-US,en;q=0.9
market: <locale>
referer: https://www.kkday.com/<locale>/category/<location>/<category>/list
user-agent: supplied by impit's browser profile
```

Verified header behavior (2026-12-04):

| Header set                    | Result                                                   |
| ----------------------------- | -------------------------------------------------------- |
| no headers                    | 403, Cloudflare "Just a moment" HTML                     |
| `market` only                | 200                                                      |
| `market` + `accept`         | 200                                                      |
| `market` missing             | 403 challenge                                            |
| `market` = `en`, `tw`, `jp` | 200 for all three, the value is not matched to the locale |
| no `referer`                 | 200                                                      |

The `market` header is the only required header. The locale is carried by the `locale` query parameter, not by `market`.

## Response shape

`data.metadata`: `title`, `description`, `ogImage`, `canonicalUrl`.

`data.initialData` keys: `search`, `filterData`, `selectedFilter`, `sortLangs`, `products`, `productCount`, `totalPage`, `defaultSort`, `destinations`, `location_info`, `isProductMapEnabled`, `ipGeolocation`, `category_hierarchy`, `isLocationLookupDegraded`, `abVariant`, `abCookieMissing`.

Product fields observed on a live listing card:

```text
prod_mid, prod_oid, name, introduction, rating_count, rating_star, show_order_count,
earliest_sale_date, sale_status, purchase_type, purchase_date, is_tourism_product,
readable_url, category_type, product_category{main,sub}, display_tags, img_url_list,
clip_urls, currency, official_price, max_price, min_price, discount, is_display_price,
destinations[], is_marketplace, supplier_oid_list, supplier_name, supplier_logo,
supplier_badge, is_zero_price, is_kkday_best_route, prod_discount_type,
cid_activity_labels, activity_labels, discount_labels, user_promotion_labels,
recommend_tags{order[].display_text}, star_percentage, show_url_order_num, url
```

Redacted live sample (first product, page 1, `jp-tokyo/attraction-tickets`):

```json
{
    "prod_mid": 133300,
    "prod_oid": 133300,
    "name": "SHIBUYA SKY Observation Deck Tickets in Tokyo",
    "min_price": 16.79,
    "max_price": 21.14,
    "official_price": 16.79,
    "currency": "USD",
    "rating_star": 4.7,
    "rating_count": 14748,
    "show_order_count": "300K+",
    "url": "/product/133300",
    "img_url_list": ["https://image.kkday.com/..."]
}
```

## Pagination

- `page` is 1-based, 10 products per page.
- `data.initialData.totalPage` is authoritative and changes with locale and sort.
- Measured: `jp-tokyo/attraction-tickets` returned `productCount=139`, `totalPage=14`; page 14 held 9 products and page 15 returned 0. `jp-tokyo/day-tours` returned 615 products over 62 pages.
- Stop rules used by the actor: requested result count reached, `page >= totalPage`, a page shorter than 10 products, or a request that fails after its retry budget.

## Sort codes

| Code     | Meaning            | Verified first product on `jp-tokyo/attraction-tickets` |
| -------- | ------------------ | -------------------------------------------------------- |
| `prec`   | Featured (default) | SHIBUYA SKY, 16.79                                       |
| `omdesc` | Most popular       | SHIBUYA SKY, 16.79                                       |
| `pasc`   | Price: low to high | Keio Mogusaen, 3.11                                      |
| `pdesc`  | Price: high to low | Hiroshima day trip, 513.66                               |
| `sdesc`  | Highest rated      | Snoopy Museum, 4.88                                      |
| `cdesc`  | Newest             | DIGIMON CONCERT 2026                                     |

An unknown or empty `sort` value falls back to `prec` server-side.

## Field mapping -> dataset fields

| Dataset field                                 | Source                                                      |
| --------------------------------------------- | ----------------------------------------------------------- |
| `product_id` / `product_oid`                  | `prod_mid` / `prod_oid`                                     |
| `title` / `description`                      | `name` / `introduction`                                     |
| `url`                                        | `url`, prefixed with `https://www.kkday.com/<locale>`       |
| `image` / `images`                          | `img_url_list[0]` / deduplicated `img_url_list`              |
| `price` / `price_min` / `price_max`         | `min_price` / `min_price` / `max_price`                     |
| `original_price` / `discount`                | `official_price` / `discount`                               |
| `currency` / `rating` / `rating_count`      | `currency` / `rating_star` / `rating_count`                 |
| `orders`                                     | `show_order_count`                                          |
| `sale_status` / `earliest_sale_date`         | `sale_status` / `earliest_sale_date`                         |
| `is_*` booleans                              | the matching `is_*` field, kept only when it is a boolean   |
| `category` / `sub_categories`                | `product_category.main` / `product_category.sub`             |
| `display_tags` / `recommend_tags`            | `display_tags` / `recommend_tags.order[].display_text`       |
| `destinations`                               | `destinations[]` as `{code, name}`                          |
| `listing_url`, `location`, `location_code`  | request context; `location` and `location_code` from `location_info` |
| `category_name`                              | `category_hierarchy[0].name`                                |
| `locale`, `sort`, `page`, `position`       | request context                                             |
| `scraped_at`                                 | run start timestamp                                         |

Fields that are missing or empty in the payload are dropped from the record instead of being written as `null`.

## Proxy and network matrix (Apify platform, 2026-12-04)

| Configuration                     | Result                                                              |
| --------------------------------- | ------------------------------------------------------------------- |
| no proxy                          | 403 Cloudflare challenge on page 1, run fails (2 of 2 attempts)      |
| Apify Proxy, `useApifyProxy: true` | 200, roughly 0.3 to 1.5 s per request, 10 pages clean                |
| Apify residential                 | 200, roughly 1.5 to 4 s per request, one 30 s timeout on a first page |
| Apify residential, US exit        | 200                                                                 |
| local machine, no proxy           | 200                                                                 |

Apify Proxy (datacenter) is the default because it is the cheapest option that works from the platform. An intermittent 403 still appears mid-run in roughly one run out of eight; recreating the client with a new proxy exit IP recovers it.

## Locale matrix (listing `jp-tokyo/attraction-tickets`, page 1)

| Result                    | Locales                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 200 with products         | `en`, `en-us`, `en-sg`, `en-my`, `en-id`, `en-th`, `en-ph`, `en-au`, `ja`, `ko`, `zh-tw`, `zh-cn`, `zh-hk`, `th`, `vi`, `id`, `ms`, `fr`, `es`, `de`, `it`, `pt`, `ru`, `nl`, `pl`, `sv` |
| 200 with zero products    | `de`, `it`, `pt`, `ru`, `nl`, `pl`, `sv` for this destination                                                         |
| 500 `INTERNAL_ERROR`      | `en-gb`, `en-ca`, `ar`, `tr`                                                                                       |

A 500 here is deterministic, not transient: the same locale fails on every retry. The actor surfaces the server message instead of hiding it.

## Rejected candidates (and why)

| Candidate                                          | Status                        | Decision                                                                                                             |
| -------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Listing HTML page                                  | 403 Cloudflare challenge      | Rejected. The page body is a "Just a moment" challenge even when the JSON endpoint works, so it cannot be a fallback.  |
| `category/get-search-products` (POST)              | 403 Cloudflare challenge      | Rejected, re-tested 2026-12-04. The GET endpoint covers the same products.                                            |
| `category/fetch-links-and-products`                | 200 JSON                      | Rejected as a fallback: it ignores `location`, `category`, `page`, and `sort`. `food-drinks`, `transport`, and `tw-taipei/food-drinks` all returned the same global 10-product list, so it would silently save unrelated products. |
| `common/get-ssr-init-state`                        | 200 JSON                      | Rejected. Only `common` and `system` state, no products.                                                             |
| Nested category path (`attraction-tickets/theme-parks`) | 404                       | Rejected. Category slugs are single segments.                                                                         |
| Unknown category (`jp-tokyo/theme-parks`)           | 404 `Category not found`     | Permanent error. The actor fails fast and shows KKday's message.                                                      |

## Failure log

Append-only. Newest entries last.

- 2026-12-04: run failed with "All KKday listing requests failed" and no other detail. Cause: Cloudflare 403 on the platform's datacenter IP when no proxy was configured. Fix: Apify Proxy is now the default, a 403 without a proxy fails immediately with an actionable message, and a 403 with a proxy rotates the exit IP and retries with backoff.
- 2026-12-04: residential run failed with "Request timeout (30000 ms) exceeded." on page 1. Cause: impit's own 30 s default timeout fired, and the resulting error carried no retryable flag, so the retry loop skipped it. Fix: the request passes `timeout: 45000` to impit, and transport errors without an HTTP status are retried.
- 2026-12-04: a failure on page 5 after 40 saved products reported zero saved and let the next listing exceed the result limit. Cause: the page error aborted the whole listing. Fix: already-saved pages are returned as a partial result and counted.
- 2026-12-04: a nonexistent category was retried three times and reported as an access problem. Cause: every non-2xx was treated as retryable. Fix: 404 and 410 fail immediately with KKday's `statusMessage`.
- 2026-12-04: an unsupported locale (`en-gb`) was reported as "All KKday listing requests failed". Cause: 500 responses were retried and then reported generically. Fix: the final error names the URL and the server message.

## Local replay

```bash
# one page, direct connection, no proxy needed outside the platform
node -e "import('impit').then(async ({Impit}) => {
  const c = new Impit({ browser: 'chrome' });
  const r = await c.fetch('https://www.kkday.com/api/_nuxt/category/fetch-category-list-initial-data?location=jp-tokyo&category=attraction-tickets&locale=en&page=1&sort=prec',
    { headers: { accept: '*/*', market: 'en', referer: 'https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list' } });
  const j = await r.json();
  console.log(r.status, j.data.initialData.products.length, j.data.initialData.totalPage);
})"
```

A 403 with a "Just a moment" body means the IP is challenged, not that the endpoint changed. Retry through Apify Proxy before touching the request code.
