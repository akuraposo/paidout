import { isAddress, isOffCurveAddress } from "@solana/kit";

/** Solana facts that the browser and the server share. This app only knows devnet, where money has no value. */

/** Circle's USDC on devnet: https://developers.circle.com/stablecoins/usdc-contract-addresses */
export const USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
export const USDC_DECIMALS = 6;
/** The first block of devnet. Another network has another one. */
export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const DEVNET_RPC = "https://api.devnet.solana.com";
export const FAUCET = "https://faucet.circle.com";

export const SYSTEM_PROGRAM = "11111111111111111111111111111111";
/** Addresses people meet in explorers. They look like a wallet, but nobody can spend what arrives there. */
const NOT_WALLETS = [
  USDC_MINT,
  SYSTEM_PROGRAM,
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
];

/** Cents to the smallest unit of USDC, which has 6 decimals. */
export const usdcUnits = (cents: number) => BigInt(cents) * BigInt(10_000);

/** False for most addresses that look the same but would lock the money away. The server also asks devnet. */
export function isWalletAddress(text: string) {
  return isAddress(text) && !isOffCurveAddress(text) && !NOT_WALLETS.includes(text);
}

export const isSignature = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value);

export const explorerLink = (signature: string) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;

export const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

/** The message never has the address of the server in it, because that can contain a key. */
export class RpcError extends Error {
  /** The number the server gave, or undefined without an answer. It can also mean "ask less often". */
  code?: number;
  /** Why a payment would fail, when the server tried it. */
  reason?: unknown;
  constructor(message: string, code?: number, reason?: unknown) {
    super(message);
    this.code = code;
    this.reason = reason;
  }
}

export async function rpc<T>(url: string, method: string, params: unknown[], signal?: AbortSignal): Promise<T> {
  let json: { result?: T; error?: { code?: number; data?: { err?: unknown } } };
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
      signal: signal ?? AbortSignal.timeout(8000),
    });
    json = await response.json();
  } catch {
    throw new RpcError(`${method}: no answer`);
  }
  if (json.error || json.result === undefined)
    throw new RpcError(`${method}: error ${json.error?.code ?? "without a code"}`, json.error?.code, json.error?.data?.err);
  return json.result;
}
