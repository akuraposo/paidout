import { randomBytes } from "node:crypto";
import { TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda } from "@solana-program/token";
import { address, getAddressDecoder } from "@solana/kit";
import {
  DEVNET_GENESIS,
  DEVNET_RPC,
  RpcError,
  SYSTEM_PROGRAM,
  USDC_MINT,
  isSignature,
  rpc,
  usdcUnits,
} from "../solana.ts";

/** Finds and checks the client's payment on Solana devnet. Nothing the browser says counts as proof. */

export type Expected = { payTo: string; reference: string; amount: number };

export type Found =
  | { state: "paid"; signature: string; paidOn: string }
  /**
   * pending: a transaction exists but is not final. wrong: USDC arrived, but not the exact amount.
   * unknown: Solana did not answer, so do not ask anyone to pay again.
   */
  | { state: "pending" | "wrong" | "none" | "unknown" };

/** A random address without a key. It is added to the payment, so the payment can be found and fits one invoice. */
export const newReference = (): string => getAddressDecoder().decode(randomBytes(32));

type TokenBalance = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } };
export type TransactionJson = {
  blockTime: number | null;
  meta: { err: unknown; preTokenBalances?: TokenBalance[]; postTokenBalances?: TokenBalance[] } | null;
  transaction: { signatures: string[]; message: { accountKeys: { pubkey: string }[] } };
};

/** Compares what the freelancer's USDC account had before and after, so it does not matter how the money moved. */
export function judge(tx: TransactionJson, signature: string, account: string, expected: Expected) {
  if (!tx.meta || tx.meta.err !== null || tx.transaction.signatures[0] !== signature) return "none";
  const keys = tx.transaction.message.accountKeys.map((key) => key.pubkey);
  const index = keys.indexOf(account);
  if (index < 0 || !keys.includes(expected.reference)) return "none";

  const here = (b: TokenBalance) => b.accountIndex === index && b.mint === USDC_MINT;
  const before = tx.meta.preTokenBalances?.find(here);
  const after = tx.meta.postTokenBalances?.find((b) => here(b) && b.owner === expected.payTo);
  const received = BigInt(after?.uiTokenAmount.amount ?? 0) - BigInt(before?.uiTokenAmount.amount ?? 0);
  if (received === usdcUnits(expected.amount)) return "paid";
  return received > BigInt(0) ? "wrong" : "none";
}

const rpcUrl = () => process.env.SOLANA_RPC_URL || DEVNET_RPC;
const devnetUrls = new Set<string>();

async function checkNetwork(url: string, signal: AbortSignal) {
  if (devnetUrls.has(url)) return;
  if ((await rpc<string>(url, "getGenesisHash", [], signal)) !== DEVNET_GENESIS)
    throw new RpcError("SOLANA_RPC_URL is not a devnet address");
  devnetUrls.add(url);
}

/** False for a program, a mint or a token account. null when devnet did not answer. A new wallet has no account yet. */
export async function canReceive(wallet: string): Promise<boolean | null> {
  const url = rpcUrl();
  const signal = AbortSignal.timeout(8000);
  try {
    await checkNetwork(url, signal);
    const options = { encoding: "base64", dataSlice: { offset: 0, length: 0 }, commitment: "confirmed" };
    const { value } = await rpc<{ value: { owner: string; space: number; executable: boolean } | null }>(
      url,
      "getAccountInfo",
      [wallet, options],
      signal,
    );
    return !value || (value.owner === SYSTEM_PROGRAM && value.space === 0 && !value.executable);
  } catch (error) {
    return noAnswer(error) && null;
  }
}

function noAnswer(error: unknown) {
  if (!(error instanceof RpcError)) throw error;
  console.error(`Solana: ${error.message}`);
  return true;
}

/**
 * Anyone with the pay link can add transactions with the same reference. So one search reads only a few,
 * and the caller remembers them: the next search goes on with the rest.
 */
const READ_AT_ONCE = 10;
const PAGE = 1000;
const MAX_PAGES = 5;

/** What earlier searches found. */
export type Known = { checked: string[]; wrong: boolean };
export type Search = { found: Found; judged: { signature: string; wrong: boolean }[] };

/**
 * hint is the signature the browser reported. It is looked at first, and then "wrong" is only about that one:
 * an older transfer with a wrong amount says nothing about a payment that was just sent.
 */
export async function findTransfer(expected: Expected, known: Known, hint?: string): Promise<Search> {
  const url = rpcUrl();
  const signal = AbortSignal.timeout(8000);
  const judged: Search["judged"] = [];
  try {
    await checkNetwork(url, signal);
    const [account] = await findAssociatedTokenPda({
      owner: address(expected.payTo),
      mint: address(USDC_MINT),
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const good = (await listTransactions(url, expected.reference, signal)).filter((entry) => entry.err === null);
    const final = new Set(good.filter((e) => e.confirmationStatus === "finalized").map((e) => e.signature).reverse());
    const checked = new Set(known.checked);
    const unread = [...final].filter((signature) => signature !== hint && !checked.has(signature)); // Oldest first.
    const toRead = [...(isSignature(hint) ? [hint] : []), ...unread.slice(0, READ_AT_ONCE)];

    let hintIsWrong = false;
    let pending = good.length > final.size || unread.length > READ_AT_ONCE;
    for (const signature of toRead) {
      const tx = await rpc<TransactionJson | null>(
        url,
        "getTransaction",
        [signature, { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 1 }],
        signal,
      );
      if (!tx) {
        // Listed as final, but not readable yet.
        if (final.has(signature)) pending = true;
        continue;
      }
      const result = judge(tx, signature, account, expected);
      if (result === "paid") {
        const paidAt = tx.blockTime ? new Date(tx.blockTime * 1000) : new Date();
        return { found: { state: "paid", signature, paidOn: paidAt.toISOString().slice(0, 10) }, judged };
      }
      // Only transactions of this invoice are remembered, not everything a browser reports.
      if (final.has(signature)) judged.push({ signature, wrong: result === "wrong" });
      if (signature === hint) hintIsWrong = result === "wrong";
    }
    const wrong = hint ? hintIsWrong : known.wrong || judged.some((j) => j.wrong);
    return { found: { state: pending ? "pending" : wrong ? "wrong" : "none" }, judged };
  } catch (error) {
    noAnswer(error);
    return { found: { state: "unknown" }, judged };
  }
}

type Listed = { signature: string; err: unknown; confirmationStatus: string | null };

async function listTransactions(url: string, reference: string, signal: AbortSignal) {
  const all: Listed[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const options = { limit: PAGE, commitment: "confirmed", ...(all.length ? { before: all.at(-1)!.signature } : {}) };
    const next = await rpc<Listed[]>(url, "getSignaturesForAddress", [reference, options], signal);
    all.push(...next);
    if (next.length < PAGE) break;
  }
  return all;
}
