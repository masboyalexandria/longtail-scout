import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUrl, CoinGeckoClient, DEMO_BASE } from "../src/coingecko.mjs";

test("buildUrl joins base, endpoint and params", () => {
  const url = buildUrl(DEMO_BASE, "coins/markets", { vs_currency: "usd", ids: "bonk,solana", page: 1 });
  assert.equal(url, "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=bonk%2Csolana&page=1");
});

test("buildUrl skips empty params and tolerates slashes", () => {
  const url = buildUrl(DEMO_BASE + "/", "/search", { query: "bonk", empty: "", missing: null });
  assert.equal(url, "https://api.coingecko.com/api/v3/search?query=bonk");
});

test("client sends demo key header only when a key is configured", () => {
  const withKey = new CoinGeckoClient({ apiKey: "TESTKEY" });
  assert.equal(withKey.headers()["x-cg-demo-api-key"], "TESTKEY");
  const noKey = new CoinGeckoClient({ apiKey: null });
  assert.equal(noKey.headers()["x-cg-demo-api-key"], undefined);
  const pro = new CoinGeckoClient({ apiKey: "TESTKEY", pro: true });
  assert.equal(pro.headers()["x-cg-pro-api-key"], "TESTKEY");
});

test("client retries on 429 then succeeds", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls === 1) {
      return { ok: false, status: 429, headers: { get: () => "0" }, text: async () => "rate limited" };
    }
    return { ok: true, status: 200, json: async () => ({ coins: [] }) };
  };
  const client = new CoinGeckoClient({ fetchImpl, cacheDir: "/tmp/lts-test-cache", maxRetries: 2 });
  const res = await client.search("bonk");
  assert.equal(calls, 2);
  assert.deepEqual(res.payload, { coins: [] });
  assert.equal(res.from_cache, false);
});

test("client serves second identical call from disk cache", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return { ok: true, status: 200, json: async () => ({ ok: calls }) };
  };
  const client = new CoinGeckoClient({ fetchImpl, cacheDir: "/tmp/lts-test-cache-2" });
  const first = await client.trending();
  const second = await client.trending();
  assert.equal(calls, 1);
  assert.equal(first.from_cache, false);
  assert.equal(second.from_cache, true);
  assert.deepEqual(second.payload, first.payload);
});

test("onchain without a key fails with an actionable message", async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 401,
    headers: { get: () => null },
    text: async () => '{"status":{"error_code":401}}',
  });
  const client = new CoinGeckoClient({ fetchImpl, apiKey: null, cacheDir: "/tmp/lts-test-cache-3" });
  await assert.rejects(() => client.onchainTokenPools("solana", "Mint111"), /require an API key/);
});
