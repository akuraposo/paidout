"use client";

import Link from "next/link";
import { payInvoice } from "@/app/actions";
import { BRIDGE_FEE, formatDate, isoDay, usdc, type PublicInvoice } from "@/lib/domain";
import { explorerLink, shortAddress } from "@/lib/solana";
import { PayWithWallet, usePaymentState } from "./pay-with-wallet";
import { MissingInvoice, Page, Panel, Row, SampleNote, Status, Wordmark, primaryButton, textButton } from "./ui";
import { useAction } from "./use-action";

/** Seen by the client. Never show the freelancer's split here: it is private. */
export function PayInvoice({ invoice, isOwner }: { invoice: PublicInvoice | null; isOwner: boolean }) {
  const action = useAction();
  const paid = invoice?.status === "paid";
  // Without a wallet address there is nowhere to send USDC, so the payment is simulated.
  const onChain = !!invoice?.payTo;
  // Also for a cancelled invoice, because a payment can arrive just after it was cancelled.
  const state = usePaymentState(onChain && !paid ? invoice.id : undefined);
  const total = invoice ? invoice.amount + (onChain ? 0 : BRIDGE_FEE) : 0;

  return (
    <Page narrow>
      <header>
        <Wordmark link={false} />
      </header>
      <main className="flex flex-col gap-4">
        {!invoice ? (
          <MissingInvoice />
        ) : invoice.status === "cancelled" ? (
          <Panel narrow>
            <h1 className="text-panel-title text-balance">This invoice was cancelled</h1>
            <p>
              {invoice.senderName} cancelled invoice {invoice.number}. Do not send any payment for it.
            </p>
            <p className="text-helper text-muted-ink">
              Questions? Write to <span className="break-all text-ink">{invoice.senderEmail}</span>.
            </p>
          </Panel>
        ) : (
          <>
            <Panel narrow>
              <h1 className="text-panel-title text-balance">{invoice.senderName} sent you an invoice</h1>
              <p className="text-amount-mobile">{usdc(invoice.amount)}</p>
              <div>
                <p className="break-words">{invoice.purpose}</p>
                <p className="text-helper text-muted-ink">
                  Invoice {invoice.number} · Due {formatDate(invoice.due)}
                </p>
              </div>
              {paid ? (
                <div>
                  <Status status="paid" />
                </div>
              ) : (
                <p className="border-t border-hairline pt-4 text-helper text-muted-ink">
                  The sender gave the email <span className="break-all text-ink">{invoice.senderEmail}</span>.
                  PaidOut did not check who they are. Pay only if you know them and expected this invoice.
                </p>
              )}
            </Panel>

            <Panel title={paid ? "Receipt" : undefined} narrow>
              <dl className="divide-y divide-hairline">
                {invoice.paidOn && <Row label="Paid on" value={formatDate(invoice.paidOn)} />}
                {onChain ? (
                  <>
                    <Row label="Network" value="Solana devnet" />
                    <Row
                      label={paid ? "Paid to" : "Pay to"}
                      value={<span title={invoice.payTo}>{shortAddress(invoice.payTo)}</span>}
                    />
                  </>
                ) : (
                  <>
                    <Row label={paid ? "Paid from" : "Pay from"} value="Base, simulated" />
                    <Row label="Invoice amount" value={usdc(invoice.amount)} />
                    <Row label="Bridge fee" value={usdc(BRIDGE_FEE)} />
                  </>
                )}
                <Row label={paid ? "You paid" : "You pay"} value={usdc(total)} strong />
                {paid && (
                  <Row
                    label="Transaction"
                    value={
                      invoice.txSignature ? (
                        <a
                          href={explorerLink(invoice.txSignature)}
                          target="_blank"
                          rel="noreferrer"
                          className="focus-ring rounded-control font-medium underline underline-offset-4"
                        >
                          View on Solana Explorer
                        </a>
                      ) : (
                        "Simulated, not on-chain"
                      )
                    }
                  />
                )}
              </dl>
            </Panel>

            <p className="px-1 text-helper text-muted-ink">
              {invoice.senderName} {paid ? "received" : "receives"} exactly {usdc(invoice.amount)} on Solana
              {!onChain && ", in this simulation."}{onChain && " devnet."}
              {onChain && !paid && " Your wallet also pays a small network fee in devnet SOL."}
            </p>

            <div className="flex flex-col items-center gap-2 pt-2 print:hidden">
              {action.problem && (
                <p role="alert" className="text-helper text-error-red">
                  {action.problem}
                </p>
              )}
              {!paid && onChain && <PayWithWallet invoice={invoice} state={state} />}
              {!paid && !onChain && (
                <button
                  type="button"
                  className={`${primaryButton} w-full`}
                  disabled={action.pending}
                  onClick={() => action.run(() => payInvoice(invoice.id, isoDay()))}
                >
                  Simulate payment
                </button>
              )}
              <button type="button" className={textButton} onClick={() => window.print()}>
                Print or save as PDF
              </button>
            </div>

            {!paid && (
              <Panel title="What happens next" narrow>
                {onChain ? (
                  <ol className="list-decimal space-y-2 pl-5 marker:text-muted-ink">
                    <li>Your wallet opens and shows {usdc(total)}. Set it to Solana devnet first.</li>
                    <li>You check the amount and confirm it in your wallet.</li>
                    <li>We find the payment on Solana, and this page becomes your receipt.</li>
                  </ol>
                ) : (
                  <p>This payment is simulated. No wallet opens and nothing is sent.</p>
                )}
                <p className="text-helper text-muted-ink">
                  PaidOut never asks for your recovery phrase or private key.
                </p>
              </Panel>
            )}
          </>
        )}
      </main>
      <SampleNote>
        {invoice && isOwner && (
          <Link href={paid ? `/invoices/${invoice.id}/approve` : "/"} className={textButton}>
            Go to the freelancer&apos;s side
          </Link>
        )}
      </SampleNote>
    </Page>
  );
}
