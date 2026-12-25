"use client";

import Link from "next/link";
import { payInvoice } from "@/app/actions";
import { BRIDGE_FEE, SENDER, formatDate, isoDay, usdc, type PublicInvoice } from "@/lib/domain";
import { MissingInvoice, Page, Panel, Row, SampleNote, Status, Wordmark, primaryButton, textButton } from "./ui";
import { useAction } from "./use-action";

/** Seen by the client. Never show the freelancer's split here: it is private. */
export function PayInvoice({ invoice, isOwner }: { invoice: PublicInvoice | null; isOwner: boolean }) {
  const action = useAction();
  const paid = invoice?.status === "paid";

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
              {SENDER.name} cancelled invoice {invoice.number}. Do not send any payment for it.
            </p>
            <p className="text-helper text-muted-ink">
              Questions? Write to <span className="break-all text-ink">{SENDER.email}</span>.
            </p>
          </Panel>
        ) : (
          <>
            <Panel narrow>
              <h1 className="text-panel-title text-balance">{SENDER.name} sent you an invoice</h1>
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
                  Sent by <span className="break-all text-ink">{SENDER.email}</span>. Pay only if you know
                  this person and expected this invoice.
                </p>
              )}
            </Panel>

            <Panel title={paid ? "Receipt" : undefined} narrow>
              <dl className="divide-y divide-hairline">
                {invoice.paidOn && <Row label="Paid on" value={formatDate(invoice.paidOn)} />}
                <Row label={paid ? "Paid from" : "Pay from"} value="Base" />
                <Row label="Invoice amount" value={usdc(invoice.amount)} />
                <Row label="Bridge fee" value={usdc(BRIDGE_FEE)} />
                <Row
                  label={paid ? "You paid" : "You pay"}
                  value={usdc(invoice.amount + BRIDGE_FEE)}
                  strong
                />
                {paid && <Row label="Transaction" value="Sample, not on-chain" />}
              </dl>
            </Panel>

            <p className="px-1 text-helper text-muted-ink">
              {SENDER.firstName} {paid ? "received" : "receives"} exactly {usdc(invoice.amount)} on Solana.
            </p>

            <div className="flex flex-col items-center gap-2 pt-2 print:hidden">
              {action.problem && (
                <p role="alert" className="text-helper text-error-red">
                  {action.problem}
                </p>
              )}
              {!paid && (
                <button
                  type="button"
                  className={`${primaryButton} w-full`}
                  disabled={action.pending}
                  onClick={() => action.run(() => payInvoice(invoice.id, isoDay()))}
                >
                  Connect wallet to pay
                </button>
              )}
              <button type="button" className={textButton} onClick={() => window.print()}>
                Print or save as PDF
              </button>
            </div>

            {!paid && (
              <Panel title="What happens next" narrow>
                <ol className="list-decimal space-y-2 pl-5 marker:text-muted-ink">
                  <li>Your wallet opens and shows {usdc(invoice.amount + BRIDGE_FEE)}.</li>
                  <li>You check the amount and confirm it in your wallet.</li>
                  <li>This page becomes your receipt.</li>
                </ol>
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
