"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { removeInvoice, resetWorkspace } from "@/app/actions";
import {
  MIN_FIRST_TOP_UP,
  splitByShare,
  topUpTotal,
  usd,
  usdc,
  waitingForSplit,
  type Invoice,
} from "@/lib/domain";
import { copyPayLink } from "@/lib/pay-link";
import type { DashboardView } from "@/lib/server/views";
import { ConfirmDialog } from "./confirm-dialog";
import { SplitBar } from "./split-bar";
import {
  Page,
  PageTitle,
  Panel,
  SampleNote,
  Status,
  Wordmark,
  primaryButton,
  secondaryButton,
  textButton,
} from "./ui";
import { useAction } from "./use-action";
import { useNotice } from "./use-notice";
import { useOpenPayments } from "./use-open-payments";
import { useTopUpCheck } from "./use-top-up-check";
import { VirtualCardPanel } from "./virtual-card";

/** Where an invoice leads next, depending on its status. A cancelled one leads nowhere. */
function nextStep(invoice: Invoice) {
  if (invoice.status === "cancelled") return null;
  if (invoice.status === "draft")
    return { href: `/invoices/new?draft=${invoice.id}`, label: "Finish draft" };
  if (invoice.status === "waiting")
    return { href: `/pay/${invoice.id}`, label: "Open link" };
  return {
    href: `/invoices/${invoice.id}/approve`,
    label: !invoice.topUp
      ? invoice.topUpProblem
        ? "Top-up failed, try again"
        : "Decide where it goes"
      : invoice.topUpState === "processing"
        ? "Top-up processing"
        : "View details",
  };
}

// Only a draft can miss these.
const clientName = (invoice: Invoice) => invoice.client || "No client yet";
const purposeText = (invoice: Invoice) => invoice.purpose || "No description yet";
const amountText = (invoice: Invoice) => (invoice.amount ? usdc(invoice.amount) : "No amount yet");

/** What the dialog says before a draft is deleted or an unpaid invoice is cancelled. */
function removalText({ status, number, client }: Invoice) {
  if (status === "draft")
    return {
      title: "Delete this draft?",
      text: `Draft ${number}${client ? ` for ${client}` : ""} will be removed.`,
      keepLabel: "Keep draft",
      confirmLabel: "Delete draft",
    };
  return {
    title: "Cancel this invoice?",
    text: `${client} can no longer pay invoice ${number}. The link will say that it was cancelled.`,
    keepLabel: "Keep invoice",
    confirmLabel: "Cancel invoice",
  };
}

const navLink =
  "focus-ring inline-flex min-h-11 items-center rounded-control text-muted-ink hover:text-ink";
const rowLink =
  "focus-ring inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-end rounded-control text-helper font-medium whitespace-nowrap underline-offset-4 hover:underline";

function RowActions({
  invoice,
  copied,
  onCopy,
  onRemove,
}: {
  invoice: Invoice;
  copied: boolean;
  onCopy: () => void;
  onRemove: () => void;
}) {
  const step = nextStep(invoice);
  const about = <span className="sr-only">, {clientName(invoice)}</span>;
  return (
    <div className="flex flex-wrap justify-end gap-x-4 lg:flex-nowrap">
      {(invoice.status === "draft" || invoice.status === "waiting") && (
        <button type="button" className={`${rowLink} text-muted-ink`} onClick={onRemove}>
          {invoice.status === "draft" ? "Delete" : "Cancel"}
          {about}
        </button>
      )}
      {invoice.status === "waiting" && (
        <button type="button" className={rowLink} onClick={onCopy}>
          {copied ? "Copied" : "Copy link"}
          {about}
        </button>
      )}
      {step && (
        <Link href={step.href} className={rowLink}>
          {step.label}
          {about}
        </Link>
      )}
    </div>
  );
}

/** The most important moment in the app: a client paid and the money needs a decision. */
function MoneyArrived({ invoices }: { invoices: Invoice[] }) {
  const [invoice, ...others] = invoices;
  const { card } = splitByShare(invoice.amount, invoice.share);
  return (
    <Panel>
      <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <h2 className="text-panel-title break-words">{invoice.client} paid you</h2>
          <p className="text-amount-mobile md:text-amount">{usdc(invoice.amount)}</p>
          <p className="text-muted-ink">
            {card > 0
              ? `It is in your wallet. You planned to move ${usd(card)} to your virtual card.`
              : "It is in your wallet. You planned to keep all of it there."}
          </p>
          {invoice.topUpProblem && (
            <p className="mt-1 text-helper text-error-red">Last top-up: {invoice.topUpProblem}</p>
          )}
          {others.length > 0 && (
            <p className="mt-1 text-helper text-muted-ink">
              {others.length} more {others.length === 1 ? "payment needs" : "payments need"} a decision. See
              the invoices below.
            </p>
          )}
        </div>
        <Link href={`/invoices/${invoice.id}/approve`} className={`${primaryButton} shrink-0`}>
          Decide where it goes
        </Link>
      </div>
    </Panel>
  );
}

export function Dashboard({ wallet, card, activity, invoices, prices }: DashboardView) {
  const action = useAction();
  const [removing, setRemoving] = useState<Invoice>();
  const [resetting, setResetting] = useState(false);
  const [copiedId, setCopiedId] = useState<string>();
  const [removals, setRemovals] = useState(0);
  const notice = useNotice();
  const noticeLine = useRef<HTMLParagraphElement>(null);
  const arrived = waitingForSplit(invoices);
  // Finishes a top-up that was interrupted, for example because its page was closed.
  const processing = invoices.find((i) => i.topUpState === "processing");
  useTopUpCheck(processing?.id);
  useOpenPayments(invoices);

  // The button that opened the dialog is gone after a removal, so move the keyboard position here.
  useEffect(() => {
    if (removals) noticeLine.current?.focus();
  }, [removals]);

  async function copy({ id, number }: Invoice) {
    const copied = await copyPayLink(id);
    setCopiedId(copied ? id : undefined);
    if (copied) notice.show(`Link to invoice ${number} copied.`);
    else notice.showProblem("Could not copy the link. Open it and copy the address from your browser.");
  }

  function remove({ id, number, status }: Invoice) {
    const name = status === "draft" ? `Draft ${number}` : `Invoice ${number}`;
    const done = status === "draft" ? "deleted" : "cancelled";
    setRemoving(undefined);
    setCopiedId(undefined);
    action.run(async () => {
      const { removed, problem } = await removeInvoice(id);
      if (problem) return { problem };
      setRemovals((n) => n + 1);
      if (removed) notice.show(`${name} ${done}.`);
      else notice.showProblem(`${name} has changed and was not ${done}.`);
    });
  }

  function reset() {
    setResetting(false);
    action.run(async () => {
      const { problem } = await resetWorkspace();
      if (problem) return { problem };
      setRemovals((n) => n + 1);
      notice.show("The demo starts over.");
    });
  }

  const actions = (invoice: Invoice) => (
    <RowActions
      invoice={invoice}
      copied={notice.text !== "" && copiedId === invoice.id}
      onCopy={() => copy(invoice)}
      onRemove={() => setRemoving(invoice)}
    />
  );

  return (
    <Page>
      <header className="flex flex-wrap items-center gap-x-8 gap-y-2">
        <Wordmark />
        <nav aria-label="Primary" className="order-last flex w-full gap-6 md:order-none md:w-auto">
          <a href="#invoices" className={navLink}>
            Invoices
          </a>
          <a href="#virtual-card" className={navLink}>
            Virtual card
          </a>
        </nav>
        <Link href="/invoices/new" className={`${arrived.length ? secondaryButton : primaryButton} ml-auto`}>
          New invoice
        </Link>
      </header>

      <main className="flex flex-col gap-4">
        <PageTitle>Dashboard</PageTitle>

        {arrived.length > 0 && <MoneyArrived invoices={arrived} />}

        <Panel title="Your money">
          <SplitBar
            wallet={wallet}
            card={card?.balance ?? 0}
            walletLabel="In your wallet"
            cardLabel="On your virtual card"
          />
          {processing?.topUp && (
            <p role="status" className="text-helper">
              {usd(topUpTotal(processing.topUp))} left your wallet for a top-up that is still processing. If it
              fails, the money comes back.
            </p>
          )}
        </Panel>

        <Panel title="Invoices" id="invoices">
          <table className="hidden w-full text-left text-helper lg:table">
            <thead className="bg-quiet-band text-muted-ink">
              <tr>
                <th className="rounded-l-control px-4 py-3 font-normal">Client</th>
                <th className="px-4 py-3 font-normal">For</th>
                <th className="px-4 py-3 text-right font-normal">Amount</th>
                <th className="px-4 py-3 font-normal">Status</th>
                <th className="rounded-r-control px-4 py-3">
                  <span className="sr-only">Next step</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="px-4 py-2 wrap-anywhere">{clientName(invoice)}</td>
                    <td className="px-4 py-2 wrap-anywhere text-muted-ink">{purposeText(invoice)}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap tabular-nums">
                      {amountText(invoice)}
                    </td>
                    <td className="px-4 py-2">
                      <Status status={invoice.status} />
                    </td>
                    <td className="px-4 py-2">{actions(invoice)}</td>
                  </tr>
              ))}
            </tbody>
          </table>

          <ul className="divide-y divide-hairline lg:hidden">
            {invoices.map((invoice) => (
                <li key={invoice.id} className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
                  <div className="flex justify-between gap-4">
                    <div className="min-w-0">
                      <p className="break-words">{clientName(invoice)}</p>
                      <p className="text-helper break-words text-muted-ink">{purposeText(invoice)}</p>
                    </div>
                    <p className="shrink-0">{amountText(invoice)}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-4">
                    <Status status={invoice.status} />
                    <div className="ml-auto">{actions(invoice)}</div>
                  </div>
                </li>
            ))}
          </ul>
          <p ref={noticeLine} role="status" tabIndex={-1} className="text-helper outline-none empty:hidden">
            {notice.text}
          </p>
          {action.problem && (
            <p role="alert" className="text-helper text-error-red">
              {action.problem}
            </p>
          )}
        </Panel>

        {card ? (
          <VirtualCardPanel card={card} activity={activity} />
        ) : (
          <Panel title="No virtual card yet" id="virtual-card">
            <p className="text-muted-ink">
              Your first top-up creates one. A new virtual card costs {usd(prices.issueFee)} once, and the first
              top-up must be at least {usd(MIN_FIRST_TOP_UP)}.
            </p>
          </Panel>
        )}
      </main>

      {removing && (
        <ConfirmDialog
          {...removalText(removing)}
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(undefined)}
        />
      )}
      {resetting && (
        <ConfirmDialog
          title="Reset the demo?"
          text="All your invoices, balances and your virtual card are replaced with sample data. Links you already sent stop working. USDC in your own Solana wallet stays there."
          keepLabel="Keep my data"
          confirmLabel="Reset demo"
          onConfirm={reset}
          onClose={() => setResetting(false)}
        />
      )}

      <SampleNote>
        <button
          type="button"
          className={textButton}
          disabled={action.pending}
          onClick={() => setResetting(true)}
        >
          Reset demo
        </button>
      </SampleNote>
    </Page>
  );
}
