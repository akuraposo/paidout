"use client";

import { useEffect, useState } from "react";
import { checkPayment } from "@/app/actions";
import type { PaymentState, PublicInvoice } from "@/lib/domain";
import type { Sent } from "@/lib/solana-pay";
import { primaryButton, secondaryButton, textButton } from "./ui";
import { useReady } from "./use-ready";
import { connect, signForDevnet, useWallets, type SolanaWallet } from "./use-wallets";

const CHECK_EVERY_MS = 3000;
/** Solana can refuse to answer when it is asked too often, so give it more time then. */
const AFTER_NO_ANSWER_MS = 10_000;
const CLOSED = "This invoice was cancelled or removed. Do not pay it.";
const wait = (state?: PaymentState) =>
  new Promise((done) => setTimeout(done, state === "unknown" ? AFTER_NO_ANSWER_MS : CHECK_EVERY_MS));

const ask = (id: string, signature?: string): Promise<PaymentState> =>
  checkPayment(id, signature).catch(() => "unknown" as const);

/**
 * Asks the server if this invoice was paid on Solana, and keeps asking while a payment is on its way.
 * When it is paid, the server sends the page again as a receipt.
 */
export function usePaymentState(id?: string) {
  const [state, setState] = useState<PaymentState>();
  useEffect(() => {
    if (!id) return;
    let stopped = false;
    (async () => {
      while (!stopped) {
        const now = await ask(id);
        if (stopped) return;
        setState(now);
        if (now !== "pending" && now !== "unknown") return;
        await wait(now);
      }
    })();
    return () => {
      stopped = true;
    };
  }, [id]);
  return state;
}

/** Opens the wallet, sends the payment and waits until the server has found it. */
export function PayWithWallet({ invoice, state }: { invoice: PublicInvoice; state?: PaymentState }) {
  const wallets = useWallets();
  const ready = useReady();
  const [step, setStep] = useState("");
  const [problem, setProblem] = useState("");

  async function pay(wallet: SolanaWallet) {
    const { id, payTo, reference, amount } = invoice;
    if (!reference) return;
    setProblem("");
    setStep("Opening your wallet…");
    try {
      const account = await connect(wallet);
      if (!account) return setProblem("Your wallet did not connect. Nothing was paid.");
      // Someone may have paid since this page opened.
      const now = await ask(id);
      if (now === "paid") return;
      if (now === "pending") return setProblem("A payment for this invoice is already on its way. Do not pay again.");
      if (now === "closed") return setProblem(CLOSED);
      if (now === "unknown")
        return setProblem("We cannot check this invoice on Solana right now. Try again in a moment. Nothing was paid.");

      setStep("Check the payment in your wallet…");
      const { PayError, sendPayment, waitUntilBooked } = await import("@/lib/solana-pay");
      let sent: Sent;
      try {
        sent = await sendPayment(
          { payer: account.address, payTo, reference, amount },
          (transaction) => signForDevnet(wallet, account, transaction),
          () => ask(id),
        );
      } catch (error) {
        return setProblem(error instanceof PayError ? error.message : "That did not work. Nothing was paid.");
      }
      setStep("Payment sent. Waiting until Solana makes it final. Keep this page open…");
      const outcome = await waitUntilBooked(sent, (signature) => ask(id, signature), wait);
      if (outcome) setProblem(outcome);
    } catch {
      setProblem("Something went wrong. Reload this page before you pay again.");
    } finally {
      setStep("");
    }
  }

  const busy = step !== "" || state === undefined || ["pending", "unknown", "closed"].includes(state);
  let status = step;
  if (!step && state === undefined) status = "Checking for a payment…";
  if (!step && state === "pending") status = "A payment is on its way. This page updates by itself.";
  if (!step && state === "unknown") status = "Solana devnet is not answering. Trying again…";

  return (
    <>
      <p role="status" className="text-helper text-muted-ink empty:hidden">
        {status}
      </p>
      {(problem || state === "wrong" || state === "closed") && (
        <p role="alert" className="text-helper text-error-red">
          {problem ||
            (state === "closed" && CLOSED) ||
            "A transfer for this invoice arrived, but the amount was not exact. Talk to the sender before you pay again."}
        </p>
      )}
      {wallets.map((wallet, index) => (
        <button
          key={wallet.name}
          type="button"
          className={`${index ? secondaryButton : primaryButton} w-full`}
          disabled={busy}
          onClick={() => pay(wallet)}
        >
          Pay with {wallet.name}
        </button>
      ))}
      {ready && wallets.length === 0 && (
        <p className="text-helper">
          No Solana wallet found in this browser. Install one and reload the page. On a phone, open this link in
          the browser of your wallet app.
        </p>
      )}
    </>
  );
}

/** Fills in an address from a wallet, so nobody has to type it. */
export function UseWalletAddress({ onAddress, onProblem }: { onAddress: (address: string) => void; onProblem: () => void }) {
  const wallets = useWallets();
  return wallets.map((wallet) => (
    <button
      key={wallet.name}
      type="button"
      className={`${textButton} self-start`}
      onClick={async () => {
        const account = await connect(wallet);
        if (account) onAddress(account.address);
        else onProblem();
      }}
    >
      Use my {wallet.name} address
    </button>
  ));
}
