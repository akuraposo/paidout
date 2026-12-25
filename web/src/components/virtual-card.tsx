"use client";

import { useState } from "react";
import { buySomething, setFrozen, showCardDetails } from "@/app/actions";
import { usd, type Activity, type VirtualCard } from "@/lib/domain";
import { Panel, Row, secondaryButton, textButton } from "./ui";
import { useAction } from "./use-action";
import { useNotice } from "./use-notice";

const ACTIVITY_LIMIT = 5;

export function VirtualCardPanel({ card, activity }: { card: VirtualCard; activity: Activity[] | null }) {
  // Kept only while they are shown. They never go into the page or the database.
  const [details, setDetails] = useState<{ number: string; expiry: string; cvv: string }>();
  const [showAll, setShowAll] = useState(false);
  const action = useAction();
  const notice = useNotice();

  function toggleDetails() {
    if (details) return setDetails(undefined);
    action.run(async () => {
      const result = await showCardDetails();
      setDetails(result.details);
      return result;
    });
  }

  function buy() {
    action.run(async () => {
      const result = await buySomething();
      if (result.text) notice.show(result.text);
      return result;
    });
  }

  return (
    <Panel id="virtual-card">
      {card.stale && (
        <p role="status" className="text-helper">
          Vibed cannot show this virtual card right now. This is the last known balance.
        </p>
      )}
      <div className="grid gap-7 md:grid-cols-2 md:gap-10">
        <div className="flex w-full max-w-[420px] flex-col gap-4">
          <div className="flex aspect-[1.586] flex-col justify-between rounded-card bg-card-orange p-6">
            <div>
              <h2>Virtual card</h2>
              <p className="text-amount-mobile">
                <span className="sr-only">Balance </span>
                {usd(card.balance)}
              </p>
            </div>
            <div className="flex items-end justify-between gap-4">
              <p>
                <span className="sr-only">Number ending </span>
                <span aria-hidden>•••• •••• •••• </span>
                {card.last4 || "••••"}
              </p>
              {card.frozen && <p className="font-medium">Frozen</p>}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              className={`${secondaryButton} px-4`}
              aria-expanded={!!details}
              disabled={action.pending}
              onClick={toggleDetails}
            >
              {details ? "Hide details" : "Show details"}
            </button>
            <button
              type="button"
              className={`${secondaryButton} px-4`}
              disabled={action.pending}
              onClick={() => action.run(() => setFrozen(!card.frozen))}
            >
              {card.frozen ? "Unfreeze" : "Freeze"}
            </button>
          </div>
          {details && (
            <div>
              <dl className="divide-y divide-hairline">
                <Row label="Number" value={details.number.replace(/(.{4})(?=.)/g, "$1 ")} />
                <Row label="Expires" value={details.expiry} />
                <Row label="CVV" value={details.cvv} />
              </dl>
              <p className="mt-3 text-helper text-muted-ink">Vibed sandbox virtual card. It cannot pay in real shops.</p>
            </div>
          )}
          {action.problem && (
            <p role="alert" className="text-helper text-error-red">
              {action.problem}
            </p>
          )}
        </div>

        <div>
          <h2 className="text-panel-title">Virtual card activity</h2>
          {!activity && (
            <p role="status" className="mt-3 text-helper">
              Vibed cannot show the activity right now. Try again in a moment.
            </p>
          )}
          <ul className="mt-3 divide-y divide-hairline empty:hidden">
            {activity?.slice(0, showAll ? undefined : ACTIVITY_LIMIT).map((item) => (
              <li key={item.id} className="flex justify-between gap-4 py-3">
                <span className="min-w-0">
                  {item.label}
                  {item.declined && <span className="block text-helper text-muted-ink">{item.declined}</span>}
                </span>
                <span className={`tabular-nums ${item.declined ? "text-muted-ink line-through" : ""}`}>
                  {item.amount > 0 && "+"}
                  {usd(item.amount)}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-1 flex flex-wrap gap-x-6">
            {activity && activity.length > ACTIVITY_LIMIT && (
              <button
                type="button"
                aria-expanded={showAll}
                className={textButton}
                onClick={() => setShowAll(!showAll)}
              >
                {showAll ? "Show fewer" : `Show all ${activity.length}`}
              </button>
            )}
            <button type="button" className={textButton} disabled={action.pending} onClick={buy}>
              Simulate a purchase
            </button>
          </div>
          <p role="status" className="text-helper empty:hidden">
            {notice.text}
          </p>
        </div>
      </div>
    </Panel>
  );
}
