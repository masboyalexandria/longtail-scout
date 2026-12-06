// CoinGecko API client — demo/public endpoints work keyless at low rate;
// an Analyst (or higher) key unlocks onchain endpoints and higher limits.
// The key is read ONLY from the COINGECKO_API_KEY environment variable.
// It is never hardcoded, logged, or printed.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

export const DEMO_BASE = "https://api.coingecko.com/api/v3";
export const PRO_BASE = "https://pro-api.coingecko.com/api/v3";

export class CoinGeckoError extends Error {
  constructor(message, { status = null, endpoint = null } = {}) {
    super(message);
    this.name = "CoinGeckoError";
    this.status = status;
    this.endpoint = endpoint;
  }
}

/** Build a full API URL. Pure function — unit-tested. */
export function buildUrl(base, endpoint, params = {}) {
  const url = new URL(base.replace(/\/$/, "") + "/" + endpoint.replace(/^\//, ""));
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    url.searchParams.set(k, String(v));
  }
  return url.toString();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CoinGeckoClient {
  /**
   * @param {object} opts
   * @param {string} [opts.apiKey] defaults to process.env.COINGECKO_API_KEY
   * @param {boolean} [opts.pro] use pro-api host (paid plans); Analyst keys use the demo host with the demo header
   * @param {string} [opts.cacheDir] disk cache directory (default ./.cache/coingecko)
   * @param {number} [opts.cacheTtlMs] cache TTL (default 60s)
   * @param {number} [opts.maxRetries] retries on 429/5xx (default 3)
   * @param {Function} [opts.fetchImpl] injectable fetch (tests)
   * @param {Function} [opts.now] injectable clock (tests)
   */
  constructor(opts = {}) {
    this.apiKey = opts.apiKey ?? process.env.COINGECKO_API_KEY ?? null;
    this.pro = opts.pro ?? false;
    this.base = this.pro ? PRO_BASE : DEMO_BASE;
    this.cacheDir = opts.cacheDir ?? path.join(process.cwd(), ".cache", "coingecko");
    this.cacheTtlMs = opts.cacheTtlMs ?? 60_000;
    this.maxRetries = opts.maxRetries ?? 3;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? (() => Date.now());
  }

  headers() {
    const h = { accept: "application/json" };
    if (this.apiKey) {
      h[this.pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = this.apiKey;
    }
    return h;
  }

  cachePath(url) {
    const hash = createHash("sha256").update(url).digest("hex").slice(0, 32);
    return path.join(this.cacheDir, `${hash}.json`);
  }

  async readCache(url) {
    try {
      const raw = await readFile(this.cachePath(url), "utf8");
      const entry = JSON.parse(raw);
      if (this.now() - entry.fetched_at_ms <= this.cacheTtlMs) return entry;
    } catch {
      /* cache miss */
    }
    return null;
  }

  async writeCache(url, payload) {
    try {
      await mkdir(this.cacheDir, { recursive: true });
      await writeFile(
        this.cachePath(url),
        JSON.stringify({ url, fetched_at_ms: this.now(), payload }),
        "utf8"
      );
    } catch {
      /* cache is best-effort */
    }
  }

  /**
   * GET an endpoint with disk cache + exponential backoff on 429/5xx.
   * Returns { payload, fetched_at, from_cache, url }.
   */
  async get(endpoint, params = {}, { useCache = true } = {}) {
    const url = buildUrl(this.base, endpoint, params);
    if (useCache) {
      const hit = await this.readCache(url);
      if (hit) {
        return {
          payload: hit.payload,
          fetched_at: new Date(hit.fetched_at_ms).toISOString(),
          from_cache: true,
          url,
        };
      }
    }
    let lastErr = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      let res;
      try {
        res = await this.fetchImpl(url, { headers: this.headers() });
      } catch (err) {
        lastErr = new CoinGeckoError(`network error: ${err.message}`, { endpoint });
        if (attempt < this.maxRetries) await sleep(500 * 2 ** attempt);
        continue;
      }
      if (res.ok) {
        const payload = await res.json();
        await this.writeCache(url, payload);
        return {
          payload,
          fetched_at: new Date(this.now()).toISOString(),
          from_cache: false,
          url,
        };
      }
      const bodyText = await res.text().catch(() => "");
      if (res.status === 401 && endpoint.startsWith("onchain/") && !this.apiKey) {
        throw new CoinGeckoError(
          "CoinGecko onchain endpoints require an API key. Set COINGECKO_API_KEY (Analyst plan or higher).",
          { status: 401, endpoint }
        );
      }
      lastErr = new CoinGeckoError(
        `CoinGecko ${res.status} on ${endpoint}: ${bodyText.slice(0, 200)}`,
        { status: res.status, endpoint }
      );
      if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
        const retryAfter = Number(res.headers?.get?.("retry-after"));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt);
        continue;
      }
      throw lastErr;
    }
    throw lastErr ?? new CoinGeckoError("request failed", { endpoint });
  }

  // ---- Endpoints -------------------------------------------------------

  search(query) {
    return this.get("search", { query });
  }

  trending() {
    return this.get("search/trending");
  }

  markets(ids, { vsCurrency = "usd", order = "market_cap_desc", perPage = 50, page = 1 } = {}) {
    return this.get("coins/markets", {
      vs_currency: vsCurrency,
      ids: Array.isArray(ids) ? ids.join(",") : ids,
      order,
      per_page: perPage,
      page,
      sparkline: false,
      price_change_percentage: "1h,24h,7d",
    });
  }

  coin(id) {
    return this.get(`coins/${encodeURIComponent(id)}`, {
      localization: false,
      tickers: false,
      community_data: true,
      developer_data: false,
    });
  }

  marketChart(id, { vsCurrency = "usd", days = 7 } = {}) {
    return this.get(`coins/${encodeURIComponent(id)}/market_chart`, {
      vs_currency: vsCurrency,
      days,
    });
  }

  ohlc(id, { vsCurrency = "usd", days = 7 } = {}) {
    return this.get(`coins/${encodeURIComponent(id)}/ohlc`, {
      vs_currency: vsCurrency,
      days,
    });
  }

  /** Onchain (GeckoTerminal) endpoints — require an API key. */
  onchainTokenPools(network, tokenAddress, { page = 1 } = {}) {
    return this.get(
      `onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(tokenAddress)}/pools`,
      { page, include: "base_token,quote_token" }
    );
  }

  onchainToken(network, tokenAddress) {
    return this.get(
      `onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(tokenAddress)}`
    );
  }

  onchainTrendingPools(network, { page = 1 } = {}) {
    return this.get(`onchain/networks/${encodeURIComponent(network)}/trending_pools`, { page });
  }
}
