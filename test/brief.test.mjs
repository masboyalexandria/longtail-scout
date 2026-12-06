import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBrief, renderBrief } from "../src/brief.mjs";
import { buildRpcBody } from "../src/solana.mjs";
import { assertNotKilled } from "../src/agent.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = async (name) => JSON.parse(await readFile(path.join(here, "..", "fixtures", name), "utf8"));

test("brief generation from fixtures produces sourced claims", async () => {
  const markets = await fx("markets.json");
  const coin = await fx("coin-bonk.json");
  const chart = await fx("chart-bonk.json");
  const pools = await fx("pools-bonk.json");
  const marketRow = markets.find((r) => r.id === "bonk") ?? markets[0];
  const at = "2026-12-06T18:31:00.000Z";
  const brief = buildBrief({
    marketRow, marketFetchedAt: at,
    coin, coinFetchedAt: at,
    chart, chartFetchedAt: at,
    pools, poolsFetchedAt: at,
  });
  assert.equal(brief.schema, "longtail-scout/brief@1");
  assert.equal(brief.token.id, "bonk");
  const keys = brief.claims.map((c) => c.key);
  for (const expected of ["price_usd", "market_cap_usd", "volume_24h_usd", "change_24h_pct", "chart_change_pct", "pools_count", "pools_liquidity_usd"]) {
    assert.ok(keys.includes(expected), `missing claim ${expected}`);
  }
  for (const c of brief.claims) {
    assert.ok(c.source.payload, `claim ${c.key} missing source payload`);
    assert.ok(c.source.path.length > 0, `claim ${c.key} missing source path`);
    assert.equal(c.source.fetched_at, at);
  }
  assert.equal(brief.pool_summary.top_pool_name, "BONK / SOL");
});

test("brief numbers equal the fixture payload values", async () => {
  const markets = await fx("markets.json");
  const marketRow = markets.find((r) => r.id === "bonk") ?? markets[0];
  const brief = buildBrief({ marketRow, marketFetchedAt: "2026-12-06T18:31:00.000Z" });
  const price = brief.claims.find((c) => c.key === "price_usd");
  assert.equal(price.value, marketRow.current_price);
  const mcap = brief.claims.find((c) => c.key === "market_cap_usd");
  assert.equal(mcap.value, marketRow.market_cap);
});

test("rendered brief shows verification status and source fields", async () => {
  const markets = await fx("markets.json");
  const marketRow = markets.find((r) => r.id === "bonk") ?? markets[0];
  const brief = buildBrief({ marketRow, marketFetchedAt: "2026-12-06T18:31:00.000Z" });
  const md = renderBrief(brief, { ok: true, checked: brief.claims.length, failures: [] });
  assert.match(md, /Evidence check: ✅/);
  assert.match(md, /markets\.current_price/);
  assert.match(md, /Not financial advice/);
});

test("solana RPC body is well-formed JSON-RPC", () => {
  const body = buildRpcBody("getBalance", ["SomeAddress111"]);
  assert.equal(body.jsonrpc, "2.0");
  assert.equal(body.method, "getBalance");
  assert.deepEqual(body.params, ["SomeAddress111"]);
});

test("kill switch blocks execution when engaged", () => {
  assert.throws(() => assertNotKilled({ LONGTAIL_SCOUT_KILL: "1" }), /kill switch/);
  assert.doesNotThrow(() => assertNotKilled({}));
});
