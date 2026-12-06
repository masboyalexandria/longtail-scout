// Read-only Solana RPC client. No signing, no transactions — ever.
// Used only to watch token balances for a watchlist address.

export const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export class SolanaRpcError extends Error {
  constructor(message) {
    super(message);
    this.name = "SolanaRpcError";
  }
}

/** Build a JSON-RPC request body. Pure function — unit-tested. */
export function buildRpcBody(method, params, id = 1) {
  return { jsonrpc: "2.0", id, method, params };
}

export class SolanaReadClient {
  constructor({ rpcUrl = process.env.SOLANA_RPC_URL ?? DEFAULT_RPC, fetchImpl = fetch } = {}) {
    this.rpcUrl = rpcUrl;
    this.fetchImpl = fetchImpl;
  }

  async call(method, params) {
    const res = await this.fetchImpl(this.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildRpcBody(method, params)),
    });
    if (!res.ok) throw new SolanaRpcError(`Solana RPC HTTP ${res.status} on ${method}`);
    const json = await res.json();
    if (json.error) throw new SolanaRpcError(`Solana RPC error on ${method}: ${JSON.stringify(json.error)}`);
    return json.result;
  }

  /** SOL balance in lamports + SOL. */
  async solBalance(address) {
    const result = await this.call("getBalance", [address]);
    return { lamports: result.value, sol: result.value / 1e9, slot: result.context?.slot ?? null };
  }

  /**
   * SPL token balances for an owner across both token programs.
   * Returns [{ mint, amount_raw, decimals, ui_amount }].
   */
  async tokenBalances(address) {
    const out = [];
    for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
      const result = await this.call("getTokenAccountsByOwner", [
        address,
        { programId },
        { encoding: "jsonParsed" },
      ]);
      for (const { account } of result.value ?? []) {
        const info = account?.data?.parsed?.info;
        if (!info) continue;
        out.push({
          mint: info.mint,
          amount_raw: info.tokenAmount.amount,
          decimals: info.tokenAmount.decimals,
          ui_amount: info.tokenAmount.uiAmount,
        });
      }
    }
    return out;
  }

  /** Balance of one mint for an owner (0 if not held). */
  async tokenBalanceOf(address, mint) {
    const balances = await this.tokenBalances(address);
    const found = balances.filter((b) => b.mint === mint);
    if (found.length === 0) return { mint, held: false, ui_amount: 0, amount_raw: "0", decimals: null };
    const ui = found.reduce((sum, b) => sum + (b.ui_amount ?? 0), 0);
    return { mint, held: ui > 0, ui_amount: ui, accounts: found.length, decimals: found[0].decimals };
  }
}
