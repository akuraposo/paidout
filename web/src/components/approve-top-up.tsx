"use client";

import Link from "next/link";
import { useState } from "react";
import { decideTopUp } from "@/app/actions";
import {
  MANUAL_CHECK_FROM,
  quoteTopUp,
  splitByShare,
  topUpProblem,
  topUpTotal,
  usd,
  usdc,
  type Invoice,
} from "@/lib/domain";
import { explorerLink } from "@/lib/solana";
import type { DecisionView } from "@/lib/server/views";
import { ShareSlider } from "./share-slider";
import { SplitBar } from "./split-bar";
import {
  MissingInvoice,
  Page,
  PageTitle,
  Panel,
  Row,
  SampleNote,
  Wordmark,
  primaryButton,
  secondaryButton,
  textButton,
} from "./ui";
import { useAction } from "./use-action";
import { useTopUpCheck } from "./use-top-up-check";

export function ApproveTopUp({ invoice, ...rest }: DecisionView) {
  return (
    <Page narrow>
      <header>
        <Wordmark />
      </header>
      <main className="flex flex-col gap-4">
        {!invoice && <MissingInvoice />}
        {invoice?.status === "waiting" && (
          <NothingToDecide
            title={`${invoice.client} has not paid yet`}
            text="You can approve a top-up once the invoice is paid."
          />
        )}
        {invoice?.status === "cancelled" && (
          <NothingToDecide
            title="This invoice was cancelled"
            text="It was not paid, so there is nothing to top up."
          />
        )}
        {invoice?.status === "paid" && <Decision key={invoice.id} invoice={invoice} {...rest} />}
      </main>
      <SampleNote />
    </Page>
  );
}

function NothingToDecide({ title, text }: { title: string; text: string }) {
  return (
    <>
      <PageTitle narrow>{title}</PageTitle>
      <p className="text-muted-ink">{text}</p>
      <Link href="/" className={secondaryButton}>
        Back to dashboard
      </Link>
    </>
  );
}

function Decision({
  invoice,
  wallet,
  hasCard,
  frozen,
  prices,
}: Omit<DecisionView, "invoice"> & { invoice: Invoice }) {
  const [share, setShare] = useState(invoice.share);
  const [editing, setEditing] = useState(false);
  // The split animation plays once. It must not start again after the amount was changed.
  const [edited, setEdited] = useState(false);
  const action = useAction();

  const decided = invoice.topUp !== null;
  const processing = invoice.topUpState === "processing";
  const topUp = invoice.topUp ?? quoteTopUp(splitByShare(invoice.amount, share).card, hasCard, prices);
  const total = topUpTotal(topUp);
  const blocked = decided ? null : topUpProblem(topUp, hasCard, wallet);
  const problem = blocked || action.problem || invoice.topUpProblem;
  const left = invoice.amount - total;
  const decide = (card: number, cost: number) => action.run(() => decideTopUp(invoice.id, card, cost));

  useTopUpCheck(processing ? invoice.id : undefined);

  let intro = `${usdc(invoice.amount)} is in your Solana wallet.`;
  if (processing) intro = "Vibed is loading your virtual card. This page updates by itself.";
  else if (decided)
    intro = topUp.card
      ? `${usd(topUp.card)} was added to your virtual card.`
      : "You kept everything in your wallet.";

  return (
    <>
      <div className="flex flex-col gap-2 pb-2">
        <PageTitle narrow>{invoice.client} paid you</PageTitle>
        <p role="status" className="text-muted-ink">
          {intro}
        </p>
        {invoice.txSignature && (
          <a href={explorerLink(invoice.txSignature)} target="_blank" rel="noreferrer" className={`${textButton} self-start`}>
            View payment on Solana Explorer
          </a>
        )}
      </div>

      <Panel narrow>
        <SplitBar
          wallet={Math.max(0, left)}
          card={topUp.card}
          fees={total - topUp.card}
          total={invoice.amount}
          animate={!decided && !edited}
          walletLabel="Stays in wallet"
          cardLabel="On virtual card"
          narrow
        />
        {left < 0 && !blocked && (
          <p className="text-helper">This also uses {usd(-left)} that was already in your wallet.</p>
        )}
      </Panel>

      {(topUp.card > 0 || !decided) && (
        <Panel title="Cost of this top-up" narrow>
          <dl className="divide-y divide-hairline">
            <Row label="Virtual card balance" value={usd(topUp.card)} />
            {topUp.issueFee > 0 && <Row label="New virtual card, one time" value={usd(topUp.issueFee)} />}
            <Row
              label={decided ? "Top-up fee" : `Top-up fee, ${prices.percent}% + ${usd(prices.fixed)}`}
              value={usd(topUp.topUpFee)}
            />
            <Row label={decided ? "Left your wallet" : "Leaves your wallet"} value={usd(total)} strong />
          </dl>
          {editing && !decided && <ShareSlider value={share} amount={invoice.amount} onChange={setShare} />}
          {!decided && (
            <button
              type="button"
              className={`${textButton} self-start`}
              onClick={() => {
                setEditing(!editing);
                setEdited(true);
              }}
            >
              {editing ? "Done" : "Change amount"}
            </button>
          )}
        </Panel>
      )}

      {decided ? (
        <Link href="/" className={`${primaryButton} mt-2`}>
          Back to dashboard
        </Link>
      ) : (
        <div className="flex flex-col gap-3 pt-2">
          {problem && (
            <p role="alert" className="text-helper text-error-red">
              {problem}
            </p>
          )}
          {frozen && topUp.card > 0 && (
            <p className="text-helper">
              Your virtual card is frozen. You can add money now, but you cannot spend it until you unfreeze
              the virtual card on the dashboard.
            </p>
          )}
          {topUp.card >= MANUAL_CHECK_FROM && (
            <p className="text-helper">
              Vibed may check top-ups of {usd(MANUAL_CHECK_FROM)} or more by hand first.
            </p>
          )}
          {topUp.card > 0 && (
            <button
              type="button"
              className={primaryButton}
              disabled={!!blocked || action.pending}
              onClick={() => decide(topUp.card, total)}
            >
              {action.pending ? "Sending to Vibed…" : `Approve ${usd(total)}`}
            </button>
          )}
          <button
            type="button"
            className={topUp.card > 0 ? secondaryButton : primaryButton}
            disabled={action.pending}
            onClick={() => decide(0, 0)}
          >
            Keep everything in my wallet
          </button>
          {topUp.card > 0 && (
            <p className="text-helper text-muted-ink">
              Sandbox demo: the transfer from your wallet to Vibed is simulated.
              {invoice.txSignature && " The devnet USDC stays in your own Solana wallet."}
            </p>
          )}
        </div>
      )}
    </>
  );
}
