// LongTail Scout CLI.
//
// Usage:
//   npm start -- bonk                     live research brief for a token
//   npm start -- bonk --watch <address>   + read-only Solana wallet watch
//   npm start -- --trending               briefs for top trending coins
//   npm run demo                          offline demo from bundled fixtures
//
// Env: COINGECKO_API_KEY (optional; unlocks onchain), SOLANA_RPC_URL,
//      LONGTAIL_SCOUT_KILL=1 (kill switch)

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LongTailScout } from "./agent.mjs";
import { buildBrief, renderBrief } from "./brief.mjs";
import { verifyBrief } from "./checker.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

async function fixtureDemo() {
  const fx = async (name) => JSON.parse(await readFile(path.join(here, "..", "fixtures", name), "utf8"));
  const markets = await fx("markets.json");
  const coin = await fx("coin-bonk.json");
  const chart = await fx("chart-bonk.json");
  const pools = await fx("pools-bonk.json");
  const marketRow = markets.find((r) => r.id === "bonk") ?? markets[0];
  const fetchedAt = "2026-12-06T18:31:00.000Z (fixture capture)";
  const brief = buildBrief({
    marketRow,
    marketFetchedAt: fetchedAt,
    coin,
    coinFetchedAt: fetchedAt,
    chart,
    chartFetchedAt: fetchedAt,
    pools,
    poolsFetchedAt: fetchedAt,
  });
  const verification = verifyBrief(brief, { markets: marketRow, coin, chart, pools });
  console.log(renderBrief(brief, verification));
  console.log("");
  console.log(`Verification: ${verification.ok ? "PASS" : "FAIL"} (${verification.checked} claims checked)`);
  if (!verification.ok) {
    console.log(JSON.stringify(verification.failures, null, 2));
    process.exitCode = 1;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--fixture") || args.includes("--demo")) return fixtureDemo();

  const scout = new LongTailScout();
  if (args.includes("--trending")) {
    const { results } = await scout.trendingScan({ limit: 3 });
    for (const r of results) {
      console.log(r.error ? `(${r.id}: ${r.error})` : r.markdown);
      console.log("\n---\n");
    }
    return;
  }
  const query = args.find((a) => !a.startsWith("--")) ?? "bonk";
  const watchIdx = args.indexOf("--watch");
  const watchAddress = watchIdx >= 0 ? args[watchIdx + 1] : null;
  const result = await scout.scout(query, { watchAddress });
  console.log(result.markdown);
  console.log("");
  console.log(`Verification: ${result.verification.ok ? "PASS" : "FAIL"} (${result.verification.checked} claims checked)`);
  if (!result.verification.ok) {
    console.log(JSON.stringify(result.verification.failures, null, 2));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`LongTail Scout error: ${err.message}`);
  process.exitCode = 1;
});
