# KKday Tours Listing API Discovery

## Target

- Listing URL: `https://www.kkday.com/en/category/jp-tokyo/attraction-tickets/list`
- Route shape: `/{locale}/category/{location}/{category}/list` (alias `/{locale}/category-nuxt/{location}/{category}/list`)
- Locales tested: `en`, `ja`, `zh-tw`, `ko`, `en-sg`
- Listings tested: `jp-tokyo/attraction-tickets`, `jp-osaka/attraction-tickets`, `tw-taipei/attraction-tickets`, `kr-seoul/attraction-tickets`, `jp-tokyo/day-tours`, `th-bangkok/day-tours`

## Selected API

- Endpoint: `https://www.kkday.com/api/_nuxt/category/fetch-category-list-initial-data`
- Method: `GET`
- Query parameters:
    - `location` - location URL name from the listing URL, for example `jp-tokyo`
    - `category` - category URL name from the listing URL, for example `attraction-tickets`
    - `locale` - locale from the listing URL, for example `en`
    - `page` - 1-based page number
    - `sort` - `prec`, `omdesc`, `pasc`, `pdesc`, `sdesc`, or `cdesc`
    - `keyword` - optional keyword filter
- Auth: none. A `market` request header equal to the locale is required.
- Pagination: `page`, 10 products per page, `data.initialData.totalPage` reports the page count.
- Response marker: `data.initialData.products` array with `data.initialData.totalPage` and `productCount`.
- Fields available (per product): `prod_mid`, `prod_oid`, `name`, `introduction`, `rating_count`, `rating_star`, `show_order_count`, `earliest_sale_date`, `sale_status`, `is_tourism_product`, `product_category.main`, `product_category.sub`, `display_tags`, `img_url_list`, `currency`, `official_price`, `max_price`, `min_price`, `discount`, `is_display_price`, `destinations`, `is_marketplace`, `supplier_oid_list`, `supplier_badge`, `is_zero_price`, `is_kkday_best_route`, `recommend_tags.order`, `url`.
- Fields missing in the previous reviews actor: every listing field, since the previous actor only collected reviews.

## Sort codes

| Code     | Meaning            | Verified behavior                            |
| -------- | ------------------ | -------------------------------------------- |
| `prec`   | Featured (default) | Default KKday order                          |
| `omdesc` | Most popular       | Order/booking count descending               |
| `pasc`   | Price: low to high | `min_price` ascending (1.9, 3.16, 3.99, ...) |
| `pdesc`  | Price: high to low | `min_price` descending (522.53, 165.19, ...) |
| `sdesc`  | Highest rated      | `rating_star` descending                     |
| `cdesc`  | Newest             | Newest products first                        |

## Candidate matrix

| Candidate                                   | Method  |                    Status / body |                   Fields | Pagination          | Decision                                                     |
| ------------------------------------------- | ------- | -------------------------------: | -----------------------: | ------------------- | ------------------------------------------------------------ |
| Listing HTML page                           | Desktop |                         200 HTML |         SSR payload only | None                | Rejected, HTML parsing not allowed                           |
| `category/fetch-category-list-initial-data` | GET     | 200 JSON, `initialData.products` |   25+ fields per product | `page`, 10 per page | Selected                                                     |
| `category/get-search-products`              | POST    |         403 Cloudflare challenge |                      n/a | `page` in body      | Rejected, Cloudflare-blocked; superseded by the GET endpoint |
| `category/get-search-filters`               | POST    |         403 Cloudflare challenge |     Filter metadata only | None                | Rejected                                                     |
| `category/fetch-links-and-products`         | GET     |                         200 JSON |           Product subset | None                | Auxiliary, not needed                                        |
| `common/get-ssr-init-state`                 | GET     |                         200 JSON | Common/system state only | None                | Rejected, no products                                        |

## Headers that worked

```text
accept: */*
accept-language: en-US,en;q=0.9
market: <locale>
referer: https://www.kkday.com/<locale>/category/<location>/<category>/list
```

`user-agent` is supplied by impit's browser profile. The `market` header is required; requests without it receive `403`. A CSRF token and cookies are not required for this GET endpoint.

## Why HTML, browser DOM scraping, and POST endpoints were rejected

- The task requires API-based extraction rather than HTML parsing.
- The listing page is protected by a Cloudflare managed challenge for direct HTTP requests, but the GET JSON endpoint is reachable directly.
- The `get-search-products` POST endpoint used by the browser for filter changes is Cloudflare-blocked for direct requests. The GET `fetch-category-list-initial-data` endpoint returns the same products, pagination, and sort behavior, so the actor stays fully HTTP-based.

## Local replay notes

- impit with a `chrome` browser profile calls the endpoint directly; the `market` header is enough to avoid the challenge.
- The endpoint returned 142 unique products across 15 pages for `jp-tokyo/attraction-tickets` with `prec`, matching `productCount`.
- `sub_categories` (`product_category.sub`) is populated for a subset of products, mainly `day-tours`.
- `earliest_sale_date` is a `YYYYMMDD` string and is an empty object when a date is unavailable; the mapper drops empty values.
- `discount` is a small ratio, not an absolute amount.
