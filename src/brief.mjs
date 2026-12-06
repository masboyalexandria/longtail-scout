// Evidence-grounded brief generation.
//
// Every numeric claim in a brief carries: the value, the exact payload it
// came from, the field path inside that payload, and the fetch timestamp.
// The deterministic checker (checker.mjs) re-extracts each value from the
// payloads and fails loudly on any mismatch — a brief that cannot be
// re-derived from its own evidence is never presented as verified.

function claim(key, label, value, { payload, path, fetched_at, unit = null, format = null }) {
  return { key, label, value, unit, format, source: { payload, path, fetched_at } };
}

export function fmtUsd(v) {
  if (v === null || v === undefined) return "n/a";
  if (Math.abs(v) >= 1) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return `$${v.toPrecision(4)}`;
}

export function fmtPct(v) {
  if (v === null || v === undefined) return "n/a";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

export function fmtNum(v) {
  if (v === null || v === undefined) return "n/a";
  return Number(v).toLocaleString("en-US", { maximumFractionDigits: 4 });
}

/**
 * Build a brief from fetched payloads.
 * @param {object} input
 * @param {object} input.marketRow  one row of coins/markets payload
 * @param {string} input.marketFetchedAt
 * @param {object} [input.coin] coins/{id} payload
 * @param {string} [input.coinFetchedAt]
 * @param {object} [input.chart] market_chart payload
 * @param {string} [input.chartFetchedAt]
 * @param {object} [input.pools] onchain pools payload (data array)
 * @param {string} [input.poolsFetchedAt]
 * @param {object} [input.watch] Solana watch result { address, sol, token }
 * @param {string} [input.watchFetchedAt]
 */
export function buildBrief(input) {
  const {
    marketRow,
    marketFetchedAt,
    coin = null,
    coinFetchedAt = null,
    chart = null,
    chartFetchedAt = null,
    pools = null,
    poolsFetchedAt = null,
    watch = null,
    watchFetchedAt = null,
  } = input;
  if (!marketRow) throw new Error("buildBrief requires a marketRow payload");

  const claims = [];
  const m = (key, label, field, unit, format) => {
    if (marketRow[field] !== undefined && marketRow[field] !== null) {
      claims.push(claim(key, label, marketRow[field], { payload: "markets", path: [field], fetched_at: marketFetchedAt, unit, format }));
    }
  };

  m("price_usd", "Price", "current_price", "USD", "usd");
  m("market_cap_usd", "Market cap", "market_cap", "USD", "usd");
  m("market_cap_rank", "Market cap rank", "market_cap_rank", null, "num");
  m("volume_24h_usd", "24h volume", "total_volume", "USD", "usd");
  m("high_24h_usd", "24h high", "high_24h", "USD", "usd");
  m("low_24h_usd", "24h low", "low_24h", "USD", "usd");
  m("change_24h_pct", "24h change", "price_change_percentage_24h", "%", "pct");
  m("change_7d_pct", "7d change", "price_change_percentage_7d_in_currency", "%", "pct");
  m("circulating_supply", "Circulating supply", "circulating_supply", null, "num");
  m("total_supply", "Total supply", "total_supply", null, "num");
  m("ath_usd", "All-time high", "ath", "USD", "usd");
  m("ath_change_pct", "Distance from ATH", "ath_change_percentage", "%", "pct");

  const notes = [];

  if (coin) {
    const md = coin.market_data ?? {};
    if (md.price_change_percentage_30d !== undefined && md.price_change_percentage_30d !== null) {
      claims.push(claim("change_30d_pct", "30d change", md.price_change_percentage_30d, {
        payload: "coin", path: ["market_data", "price_change_percentage_30d"], fetched_at: coinFetchedAt, unit: "%", format: "pct",
      }));
    }
    const mint = coin.platforms?.solana ?? null;
    if (mint) notes.push(`Solana mint: ${mint}`);
    if (coin.genesis_date) notes.push(`Genesis date: ${coin.genesis_date}`);
    if (Array.isArray(coin.categories) && coin.categories.length) {
      notes.push(`Categories: ${coin.categories.slice(0, 5).join(", ")}`);
    }
  }

  if (chart?.prices?.length) {
    const prices = chart.prices;
    const first = prices[0][1];
    const last = prices[prices.length - 1][1];
    const min = Math.min(...prices.map((p) => p[1]));
    const max = Math.max(...prices.map((p) => p[1]));
    const pct = ((last - first) / first) * 100;
    claims.push({
      key: "chart_change_pct", label: "Chart window change", value: pct, unit: "%", format: "pct",
      source: { payload: "chart", path: ["prices"], fetched_at: chartFetchedAt },
      derive: { op: "pct_change_first_last" },
    });
    claims.push({
      key: "chart_min_usd", label: "Chart window low", value: min, unit: "USD", format: "usd",
      source: { payload: "chart", path: ["prices"], fetched_at: chartFetchedAt },
      derive: { op: "min_of_pairs" },
    });
    claims.push({
      key: "chart_max_usd", label: "Chart window high", value: max, unit: "USD", format: "usd",
      source: { payload: "chart", path: ["prices"], fetched_at: chartFetchedAt },
      derive: { op: "max_of_pairs" },
    });
    claims.push({
      key: "chart_points", label: "Chart data points", value: prices.length, unit: null, format: "num",
      source: { payload: "chart", path: ["prices"], fetched_at: chartFetchedAt },
      derive: { op: "length" },
    });
  }

  let poolSummary = null;
  if (pools?.data?.length) {
    const rows = pools.data.map((p) => p.attributes ?? {});
    const totalLiquidity = rows.reduce((s, a) => s + (Number(a.reserve_in_usd) || 0), 0);
    const top = rows[0] ?? {};
    claims.push({
      key: "pools_count", label: "Onchain pools (page 1)", value: rows.length, unit: null, format: "num",
      source: { payload: "pools", path: ["data"], fetched_at: poolsFetchedAt },
      derive: { op: "length" },
    });
    claims.push({
      key: "pools_liquidity_usd", label: "Top pools liquidity (sum, page 1)", value: totalLiquidity, unit: "USD", format: "usd",
      source: { payload: "pools", path: ["data"], fetched_at: poolsFetchedAt },
      derive: { op: "sum_reserve_in_usd" },
    });
    poolSummary = {
      top_pool_name: top.name ?? null,
      top_pool_address: top.address ?? null,
      top_pool_dex: top.dex_id ?? null,
    };
  }

  let watchSummary = null;
  if (watch) {
    claims.push(claim("watch_sol", "Watch wallet SOL balance", watch.sol.sol, {
      payload: "watch", path: ["sol", "sol"], fetched_at: watchFetchedAt, unit: "SOL", format: "num",
    }));
    if (watch.token) {
      claims.push(claim("watch_token_ui", "Watch wallet token balance", watch.token.ui_amount, {
        payload: "watch", path: ["token", "ui_amount"], fetched_at: watchFetchedAt, unit: null, format: "num",
      }));
    }
    watchSummary = { address: watch.address, held: watch.token?.held ?? null };
  }

  return {
    schema: "longtail-scout/brief@1",
    token: { id: marketRow.id, symbol: marketRow.symbol, name: marketRow.name },
    generated_at: new Date().toISOString(),
    claims,
    notes,
    pool_summary: poolSummary,
    watch_summary: watchSummary,
  };
}

const FORMATTERS = { usd: fmtUsd, pct: fmtPct, num: fmtNum };

export function renderBrief(brief, verification = null) {
  const lines = [];
  lines.push(`# ${brief.token.name} (${String(brief.token.symbol).toUpperCase()}) — LongTail Scout brief`);
  lines.push("");
  lines.push(`Generated: ${brief.generated_at} · CoinGecko id: \`${brief.token.id}\``);
  if (verification) {
    lines.push(
      verification.ok
        ? `Evidence check: ✅ ${verification.checked} claims re-verified against source payloads`
        : `Evidence check: ❌ FAILED — ${verification.failures.length} claim(s) did not re-verify`
    );
  }
  lines.push("");
  lines.push("## Verified numbers");
  lines.push("");
  lines.push("| Metric | Value | Source field | Fetched at |");
  lines.push("|---|---|---|---|");
  for (const c of brief.claims) {
    const fmt = FORMATTERS[c.format] ?? fmtNum;
    lines.push(`| ${c.label} | ${fmt(c.value)} | ${c.source.payload}.${c.source.path.join(".")} | ${c.source.fetched_at ?? "n/a"} |`);
  }
  if (brief.pool_summary?.top_pool_name) {
    lines.push("");
    lines.push(`Top onchain pool: ${brief.pool_summary.top_pool_name} (${brief.pool_summary.top_pool_dex ?? "dex n/a"})`);
  }
  if (brief.watch_summary) {
    lines.push("");
    lines.push(`Watch wallet: ${brief.watch_summary.address} — token held: ${brief.watch_summary.held === null ? "n/a" : brief.watch_summary.held ? "yes" : "no"}`);
  }
  if (brief.notes.length) {
    lines.push("");
    lines.push("## Notes");
    for (const n of brief.notes) lines.push(`- ${n}`);
  }
  lines.push("");
  lines.push("_Read-only research output. Not financial advice. Every number above is re-derivable from the cited CoinGecko/Solana payloads; run the checker to reproduce._");
  return lines.join("\n");
}
