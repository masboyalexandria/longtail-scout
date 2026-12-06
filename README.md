# LongTail Scout 🔭

**An AI agent that researches long-tail Solana tokens — and proves every number it prints.**

LongTail Scout takes a token name, symbol, or Solana mint address and produces an evidence-grounded research brief: price, market cap, liquidity, momentum, onchain pools, and your watch-wallet exposure. Every numeric claim in the brief carries its exact CoinGecko/Solana source field and fetch timestamp, and a deterministic checker re-derives each number from the raw payloads before the brief is shown. If any number cannot be re-derived, the brief fails loudly instead of shipping a hallucinated figure.

Built for the CoinGecko Long Tail hackathon (AI Agents track) on Superteam Earn.

## Run it (one command)

```bash
npm install && npm test        # 16 tests, zero dependencies
npm run demo                   # offline demo from bundled real API fixtures
npm start -- bonk              # live brief for any token
npm start -- bonk --watch <solana-address>   # + read-only wallet watch
npm start -- --trending        # briefs for today's trending coins
```

Requires Node ≥ 20. No build step, no dependencies to audit.

Optional environment:

| Variable | Effect |
|---|---|
| `COINGECKO_API_KEY` | Analyst (or higher) key — unlocks onchain pool endpoints + higher rate limits |
| `SOLANA_RPC_URL` | Custom Solana RPC (defaults to mainnet-beta public RPC) |
| `LONGTAIL_SCOUT_KILL=1` | Kill switch — the agent refuses to run |

## Why it is useful

Long-tail tokens are where retail research breaks down: thin liquidity, stale aggregator pages, and AI summaries that invent numbers. A trader or researcher checking a small Solana token needs three answers fast — *what is it worth, how liquid is it really, and am I exposed?* — and needs to trust them. LongTail Scout answers all three in one brief where every figure is traceable to the exact API field it came from, so a human (or another agent) can re-verify the whole brief in seconds.

## How CoinGecko data drives it

CoinGecko is not decoration here; it is the product's sensory system:

- **Discovery** — `search` resolves names/symbols; `search/trending` feeds the trending scan.
- **Market truth** — `coins/markets` (price, cap, volume, ATH distance) and `coins/{id}` (30d momentum, categories, Solana mint via `platforms.solana`) form the brief's core claims.
- **Momentum** — `market_chart` drives derived claims (window change, range) that the checker recomputes from raw points.
- **Onchain liquidity** — `onchain/networks/solana/tokens/{mint}/pools` (Analyst plan) adds real DEX pool count + reserve depth, the number that decides whether a long-tail token is tradeable at all.

## How Solana is integrated

- **Mint resolution** — a raw mint address resolves to its CoinGecko identity via the onchain token endpoint.
- **Wallet watch (read-only)** — `getBalance` + `getTokenAccountsByOwner` (both token programs) report whether a watch wallet holds the researched token and how much. No signing, no transactions, ever.

## Evidence discipline (the differentiator)

Most AI research agents print numbers you must take on faith. LongTail Scout prints numbers with receipts:

1. Each claim stores `{ value, source: { payload, path, fetched_at } }`.
2. `verifyBrief()` re-extracts every value from the payloads — raw claims must match exactly, derived claims (chart change, pool liquidity sums) are recomputed.
3. The CLI exits non-zero and prints the failures if verification fails. Tests include tampered-number cases proving the checker catches altered briefs *and* altered payloads.

## Architecture

```
src/coingecko.mjs  API client: disk cache, 429/5xx backoff, demo+Analyst key support
src/solana.mjs     Read-only Solana RPC (balances only)
src/brief.mjs      Claim-based brief builder + Markdown renderer
src/checker.mjs    Deterministic evidence checker
src/agent.mjs      Agent loop: resolve → fetch → brief → verify
src/cli.mjs        CLI (live, trending, offline fixture demo)
test/              16 tests: checker pass/fail, URL building, retry/cache, brief fixtures
fixtures/          Real CoinGecko payloads captured 2026-12-06 (pools fixture is shape-faithful sample; live onchain needs an Analyst key)
```

## Guardrails

- **Read-only by design** — no trading, no signing, no custody. Research and monitoring only.
- **Kill switch** — `LONGTAIL_SCOUT_KILL=1` stops the agent immediately.
- **Rate-limit respect** — exponential backoff + 60s disk cache; the agent degrades gracefully keyless and says exactly what an API key would unlock.
- **No silent numbers** — unverifiable claims fail the whole brief, in tests and in production runs.

## Status

Phase 1 (this release): full research loop live end-to-end — resolve, fetch, brief, verify, wallet watch. Phase 2: scheduled watchlist monitoring with change alerts, Analyst-key onchain depth in the live path, and the 3-minute demo video.

## License

MIT
