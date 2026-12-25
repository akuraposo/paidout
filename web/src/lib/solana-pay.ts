import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from "@solana-program/token";
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import type { PaymentState } from "./domain.ts";
import { DEVNET_RPC, FAUCET, RpcError, USDC_DECIMALS, USDC_MINT, rpc, usdcUnits } from "./solana.ts";

/** The client's side of a payment, in the browser. The wallet signs, and this page sends it to devnet. */

type Payment = { payer: string; payTo: string; reference: string; amount: number };
export type Sent = { signature: string; wire: string; lastValidBlockHeight: number };

/** A problem with a sentence for the client. Nothing was paid when this is thrown. */
export class PayError extends Error {}

const tokenAccount = async (owner: string) =>
  (
    await findAssociatedTokenPda({
      owner: address(owner),
      mint: address(USDC_MINT),
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    })
  )[0];

/** Error numbers of a Solana server. Any other one, like 429 for too many questions, is not a real answer. */
const NO_SUCH_ACCOUNT = -32602;
const WOULD_FAIL = -32002;

/** An unsigned transaction: exactly this amount of USDC, with the reference of this invoice. */
export async function buildPayment({ payer, payTo, reference, amount }: Payment, latest: { blockhash: string; lastValidBlockHeight: number }) {
  const signer = createNoopSigner(address(payer));
  const [source, destination] = await Promise.all([tokenAccount(payer), tokenAccount(payTo)]);
  const transfer = getTransferCheckedInstruction({
    source,
    mint: address(USDC_MINT),
    destination,
    authority: signer,
    amount: usdcUnits(amount),
    decimals: USDC_DECIMALS,
  });
  const message = pipe(
    createTransactionMessage({ version: "legacy" }),
    (m) => setTransactionMessageFeePayer(address(payer), m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: blockhash(latest.blockhash), lastValidBlockHeight: BigInt(latest.lastValidBlockHeight) },
        m,
      ),
    (m) =>
      appendTransactionMessageInstructions(
        [
          // The freelancer may never have had USDC. This does nothing when the account exists.
          getCreateAssociatedTokenIdempotentInstruction({
            payer: signer,
            ata: destination,
            owner: address(payTo),
            mint: address(USDC_MINT),
          }),
          { ...transfer, accounts: [...transfer.accounts, { address: address(reference), role: AccountRole.READONLY }] },
        ],
        m,
      ),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

/** Clear reasons why this wallet cannot pay, before it is asked to sign. */
async function checkBalances({ payer, payTo, amount }: Payment) {
  if (payer === payTo) throw new PayError("This wallet belongs to the freelancer. Choose another wallet to pay with.");
  const source = await tokenAccount(payer);
  const [sol, usdc] = await Promise.all([
    rpc<{ value: number }>(DEVNET_RPC, "getBalance", [payer]),
    rpc<{ value: { amount: string } }>(DEVNET_RPC, "getTokenAccountBalance", [source]).catch((error) => {
      // This wallet never had USDC.
      if (error instanceof RpcError && error.code === NO_SUCH_ACCOUNT) return { value: { amount: "0" } };
      throw error;
    }),
  ]);
  if (BigInt(usdc.value.amount) < usdcUnits(amount))
    throw new PayError(`This wallet does not have enough devnet USDC. You can get some at ${FAUCET}.`);
  if (sol.value === 0) throw new PayError("This wallet needs a little devnet SOL for the network fee.");
}

/** Why a signed payment is not sent after all, or null when the invoice is still open. */
function changed(now: PaymentState) {
  if (now === "none" || now === "wrong") return null;
  if (now === "closed") return "This invoice was cancelled or removed. Nothing was paid.";
  if (now === "unknown") return "We could not check this invoice before sending. Nothing was paid. Try again in a moment.";
  return "Another payment for this invoice was made while your wallet was open. Nothing was paid from your wallet.";
}

/** ask looks at the invoice again after the wallet signed, because that can take a while. */
export async function sendPayment(
  payment: Payment,
  sign: (transaction: Uint8Array) => Promise<Uint8Array>,
  ask: () => Promise<PaymentState>,
): Promise<Sent> {
  let unsigned: Uint8Array;
  let lastValidBlockHeight: number;
  try {
    await checkBalances(payment);
    const { value } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
      DEVNET_RPC,
      "getLatestBlockhash",
      [{ commitment: "confirmed" }],
    );
    lastValidBlockHeight = value.lastValidBlockHeight;
    unsigned = await buildPayment(payment, value);
  } catch (error) {
    if (error instanceof RpcError) throw new PayError("Solana devnet is not answering right now. Nothing was paid.");
    throw error;
  }

  let signed;
  let signature: string;
  try {
    signed = getTransactionDecoder().decode(await sign(unsigned));
    signature = getSignatureFromTransaction(signed);
  } catch {
    throw new PayError("Your wallet did not sign the payment. Nothing was paid.");
  }
  const problem = changed(await ask());
  if (problem) throw new PayError(problem);
  const sent = { signature, wire: getBase64EncodedWireTransaction(signed), lastValidBlockHeight };
  try {
    await submit(sent);
  } catch (error) {
    // Devnet tries a payment before it accepts it. After any other error it may still arrive, so go on: it is
    // sent again while we look for it.
    if (error instanceof RpcError && error.code === WOULD_FAIL && error.reason === "BlockhashNotFound")
      throw new PayError("Your wallet took too long, so this payment expired. Nothing was paid. Try again and approve it within 30 seconds.");
    if (error instanceof RpcError && error.code === WOULD_FAIL)
      throw new PayError("Solana devnet refused this payment. Check that your wallet has devnet USDC and SOL, then try again.");
  }
  return sent;
}

/** Sending the same signed payment again is safe: Solana accepts it only once. */
export const submit = ({ wire }: Sent) =>
  rpc<string>(DEVNET_RPC, "sendTransaction", [wire, { encoding: "base64", preflightCommitment: "confirmed" }]);

/** lost: failed or can never arrive anymore, so it is safe to pay again. arrived: final on Solana. */
async function getFate({ signature, lastValidBlockHeight }: Sent): Promise<"lost" | "arrived" | "open"> {
  // The height comes first. If the payment is still unknown after that height, it never got in.
  const height = await rpc<number>(DEVNET_RPC, "getBlockHeight", [{ commitment: "finalized" }]);
  const { value } = await rpc<{ value: ({ err: unknown; confirmationStatus: string } | null)[] }>(
    DEVNET_RPC,
    "getSignatureStatuses",
    [[signature], { searchTransactionHistory: true }],
  );
  const [status] = value;
  if (!status) return height > lastValidBlockHeight ? "lost" : "open";
  if (status.confirmationStatus !== "finalized") return "open";
  return status.err === null ? "arrived" : "lost";
}

/** Waits until the server has found the payment. Returns a problem, or null when the invoice is paid. */
export async function waitUntilBooked(
  sent: Sent,
  ask: (signature: string) => Promise<PaymentState>,
  wait: (last?: PaymentState) => Promise<unknown>,
): Promise<string | null> {
  let state: PaymentState | undefined;
  let arrivedButClosed = 0;
  while (true) {
    await wait(state);
    // Read before asking the server, so a payment that arrives in between is never called lost.
    const fate = await getFate(sent).catch(() => "open" as const);
    state = await ask(sent.signature);
    if (state === "paid") return null;
    if (state === "other") {
      if (fate === "arrived")
        return "Another payment paid this invoice first, and yours arrived too. Ask the sender to return it, and do not pay again.";
      if (fate === "lost") return "Another payment paid this invoice first. Yours did not go through, so nothing was paid from your wallet.";
      continue; // It may still arrive, so wait for the end. Never send it again.
    }
    if (state === "wrong") return "Your wallet sent a different amount. Talk to the sender before you pay again.";
    if (state === "closed") {
      // Our server can be a moment behind, and still books a payment for a cancelled invoice.
      if (fate === "arrived" && ++arrivedButClosed === 3)
        return "Your payment arrived, but this invoice was cancelled or removed. Talk to the sender, and do not pay again.";
      if (fate === "lost") return "The payment did not go through, and this invoice was cancelled or removed. Do not pay it.";
    }
    if (state === "none" && fate === "lost") return "The payment did not go through. You can try again.";
    if (fate === "open") await submit(sent).catch(() => {}); // It may have been dropped on the way.
  }
}
