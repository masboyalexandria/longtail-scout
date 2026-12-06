// LongTail Scout core agent loop (read-only research & monitoring).
//
// scout(query) resolves a token, fetches CoinGecko market + detail + chart
// data (and onchain pools when an API key is present), optionally reads a
// Solana watch-wallet balance, builds an evidence-grounded brief, and
// re-verifies every number before returning. If verification fails, the
// brief is returned with ok:false and the failures attached — the agent
// never silently ships an unverified number.

import { CoinGeckoClient, CoinGeckoError } from "./coingecko.mjs";
import { SolanaReadClient } from "./solana.mjs";
import { buildBrief, renderBrief } from "./brief.mjs";
import { verifyBrief } from "./checker.mjs";

const SOLANA_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function assertNotKilled(env = process.env) {
  if (env.LONGTAIL_SCOUT_KILL === "1" || env.LONGTAIL_SCOUT_KILL === "true") {
    throw new Error("LongTail Scout kill switch is engaged (LONGTAIL_SCOUT_KILL). Refusing to run.");
  }
}

export class LongTailScout {
  constructor({ cg = new CoinGeckoClient(), solana = new SolanaReadClient(), env = process.env } = {}) {
    this.cg = cg;
    this.solana = solana;
    this.env = env;
  }

  /** Resolve a query (name/symbol) or a Solana mint to a CoinGecko coin id. */
  async resolve(query) {
    if (SOLANA_MINT_RE.test(query)) {
      // Mint → try onchain token lookup first (needs key), else fall back to search by mint string.
      if (this.cg.apiKey) {
        try {
          const tok = await this.cg.onchainToken("solana", query);
          const cgId = tok.payload?.data?.attributes?.coingecko_coin_id;
          if (cgId) return { id: cgId, mint: query, via: "onchain" };
        } catch {
          /* fall through to search */
        }
      }
      return { id: null, mint: query, via: "mint-unresolved" };
    }
    const res = await this.cg.search(query);
    const coins = res.payload?.coins ?? [];
    if (!coins.length) throw new Error(`No CoinGecko coin found for "${query}"`);
    const exact = coins.find((c) => c.symbol?.toLowerCase() === query.toLowerCase()) ?? coins[0];
    return { id: exact.id, mint: null, via: "search", searchFetchedAt: res.fetched_at };
  }

  /**
   * Research one token.
   * @param {string} query coin name/symbol or Solana mint address
   * @param {object} [opts]
   * @param {string} [opts.watchAddress] Solana wallet to watch (read-only)
   * @param {number} [opts.chartDays]
   */
  async scout(query, { watchAddress = null, chartDays = 7 } = {}) {
    assertNotKilled(this.env);
    const resolved = await this.resolve(query);
    if (!resolved.id) {
      throw new Error(
        `Could not resolve mint ${resolved.mint} to a CoinGecko coin id without an API key. Set COINGECKO_API_KEY or query by name/symbol.`
      );
    }
    const id = resolved.id;

    const marketsRes = await this.cg.markets([id]);
    const marketRow = marketsRes.payload?.[0];
    if (!marketRow) throw new Error(`No market data returned for ${id}`);

    const coinRes = await this.cg.coin(id);
    const chartRes = await this.cg.marketChart(id, { days: chartDays });

    const mint = resolved.mint ?? coinRes.payload?.platforms?.solana ?? null;

    let poolsRes = null;
    let poolsNote = null;
    if (mint && this.cg.apiKey) {
      try {
        poolsRes = await this.cg.onchainTokenPools("solana", mint);
      } catch (err) {
        poolsNote = `Onchain pools unavailable: ${err.message}`;
      }
    } else if (mint && !this.cg.apiKey) {
      poolsNote = "Onchain pools skipped: COINGECKO_API_KEY not set (Analyst plan unlocks onchain endpoints).";
    }

    let watch = null;
    let watchFetchedAt = null;
    if (watchAddress) {
      const sol = await this.solana.solBalance(watchAddress);
      const token = mint ? await this.solana.tokenBalanceOf(watchAddress, mint) : null;
      watch = { address: watchAddress, sol, token };
      watchFetchedAt = new Date().toISOString();
    }

    const brief = buildBrief({
      marketRow,
      marketFetchedAt: marketsRes.fetched_at,
      coin: coinRes.payload,
      coinFetchedAt: coinRes.fetched_at,
      chart: chartRes.payload,
      chartFetchedAt: chartRes.fetched_at,
      pools: poolsRes?.payload ?? null,
      poolsFetchedAt: poolsRes?.fetched_at ?? null,
      watch,
      watchFetchedAt,
    });
    if (poolsNote) brief.notes.push(poolsNote);
    if (mint) brief.token.mint = mint;

    const payloads = {
      markets: marketRow,
      coin: coinRes.payload,
      chart: chartRes.payload,
      ...(poolsRes ? { pools: poolsRes.payload } : {}),
      ...(watch ? { watch } : {}),
    };
    const verification = verifyBrief(brief, payloads);

    return {
      brief,
      verification,
      markdown: renderBrief(brief, verification),
      sources: {
        markets_url: marketsRes.url,
        coin_url: coinRes.url,
        chart_url: chartRes.url,
        pools_url: poolsRes?.url ?? null,
      },
    };
  }

  /** Trending long-tail scan: briefs for the top trending Solana-relevant coins. */
  async trendingScan({ limit = 3 } = {}) {
    assertNotKilled(this.env);
    const res = await this.cg.trending();
    const ids = (res.payload?.coins ?? []).slice(0, limit).map((c) => c.item?.id).filter(Boolean);
    const results = [];
    for (const id of ids) {
      try {
        results.push(await this.scout(id));
      } catch (err) {
        results.push({ error: err.message, id });
      }
    }
    return { trending_fetched_at: res.fetched_at, results };
  }
}

export { CoinGeckoError };
