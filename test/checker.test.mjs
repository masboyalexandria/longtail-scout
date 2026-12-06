import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBrief } from "../src/brief.mjs";
import { verifyBrief } from "../src/checker.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = async (name) => JSON.parse(await readFile(path.join(here, "..", "fixtures", name), "utf8"));

async function fixtureBrief() {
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
  return { brief, payloads: { markets: marketRow, coin, chart, pools } };
}

test("checker passes on an untampered fixture brief", async () => {
  const { brief, payloads } = await fixtureBrief();
  const result = verifyBrief(brief, payloads);
  assert.equal(result.ok, true, JSON.stringify(result.failures));
  assert.ok(result.checked >= 10, `expected >=10 claims, got ${result.checked}`);
});

test("checker fails loudly on a tampered raw number", async () => {
  const { brief, payloads } = await fixtureBrief();
  const tampered = structuredClone(brief);
  const priceClaim = tampered.claims.find((c) => c.key === "price_usd");
  priceClaim.value = priceClaim.value * 1.5;
  const result = verifyBrief(tampered, payloads);
  assert.equal(result.ok, false);
  assert.ok(result.failures.some((f) => f.key === "price_usd" && f.reason === "value mismatch"));
});

test("checker fails on a tampered derived number", async () => {
  const { brief, payloads } = await fixtureBrief();
  const tampered = structuredClone(brief);
  const derived = tampered.claims.find((c) => c.key === "chart_change_pct");
  derived.value = derived.value + 5;
  const result = verifyBrief(tampered, payloads);
  assert.equal(result.ok, false);
  assert.ok(result.failures.some((f) => f.key === "chart_change_pct"));
});

test("checker fails when a payload is missing", async () => {
  const { brief, payloads } = await fixtureBrief();
  delete payloads.chart;
  const result = verifyBrief(brief, payloads);
  assert.equal(result.ok, false);
  assert.ok(result.failures.some((f) => f.reason.includes('missing payload "chart"')));
});

test("checker fails when the payload itself was altered after brief generation", async () => {
  const { brief, payloads } = await fixtureBrief();
  payloads.markets = { ...payloads.markets, current_price: payloads.markets.current_price * 2 };
  const result = verifyBrief(brief, payloads);
  assert.equal(result.ok, false);
  assert.ok(result.failures.some((f) => f.key === "price_usd"));
});
