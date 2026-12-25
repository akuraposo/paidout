import { percentLabel, usd } from "@/lib/domain";

type Props = {
  wallet: number;
  card: number;
  fees?: number;
  /** What 100% means. Defaults to everything shown in the bar. */
  total?: number;
  /** Overrides the calculated percent, so it matches the slider exactly. */
  cardPercent?: number;
  walletLabel: string;
  cardLabel: string;
  narrow?: boolean;
  /** Let the card part slide in once, when money is about to be split. */
  animate?: boolean;
};

export function SplitBar({
  wallet,
  card,
  fees = 0,
  total = wallet + card + fees,
  cardPercent,
  walletLabel,
  cardLabel,
  narrow,
  animate,
}: Props) {
  const percent = (part: number) => (total ? (part / total) * 100 : 0);
  const known = total > 0 || cardPercent !== undefined;
  // Exact shares set the widths. Labels are rounded for reading.
  const cardShare = cardPercent ?? percent(card);
  const walletShare = cardPercent === undefined ? percent(wallet) : 100 - cardPercent;
  // Fees paid from money that was there before are not part of this total, so they are not drawn.
  const feeShare = percent(Math.max(0, Math.min(fees, total - wallet - card)));
  const cardLabelText = percentLabel(cardShare);
  // Without fees the two whole percents add up to 100.
  const walletLabelText =
    known && !fees && cardShare >= 1 && cardShare <= 99
      ? `${100 - Math.round(cardShare)}%`
      : percentLabel(walletShare);
  // With nothing in the wallet part there is no split to show, and the bar would start empty.
  const slideIn = animate && walletShare > 0 ? "slide-in" : "";
  const amount = `text-amount-mobile ${narrow ? "" : "md:text-amount"}`;

  return (
    <div className="flex flex-col gap-4">
      <div
        role="img"
        aria-label={`${walletLabel}: ${walletLabelText}. ${cardLabel}: ${cardLabelText}.${fees ? ` Fees: ${usd(fees)}.` : ""}`}
        className={`flex h-14 gap-1 ${narrow ? "" : "md:h-[72px]"}`}
      >
        {!known && <div className="hatched w-full rounded-control border border-hairline" />}
        {walletShare > 0 && (
          <div
            className="flex min-w-0 items-center overflow-hidden rounded-control bg-wallet-blue text-panel"
            style={{ flex: `${walletShare} 1 0` }}
          >
            {walletShare >= 15 && <span className="px-3 md:px-4">{walletLabelText}</span>}
          </div>
        )}
        {cardShare > 0 && (
          <div
            className={`flex min-w-0 items-center justify-end overflow-hidden rounded-control bg-card-orange text-ink ${slideIn}`}
            style={{ flex: `${cardShare} 1 0` }}
          >
            {cardShare >= 15 && <span className="px-3 md:px-4">{cardLabelText}</span>}
          </div>
        )}
        {feeShare > 0 && (
          <div
            className="hatched min-w-2 rounded-[4px] border border-hairline"
            style={{ flex: `${feeShare} 1 0` }}
          />
        )}
      </div>

      <div className="flex flex-wrap justify-between gap-x-4 gap-y-3">
        <div>
          <p className="flex items-center gap-2 text-helper text-muted-ink">
            <span aria-hidden className="size-2.5 shrink-0 bg-wallet-blue" />
            {walletLabel}
          </p>
          <p className={amount}>{usd(wallet)}</p>
        </div>
        <div>
          <p className="flex items-center gap-2 text-helper text-muted-ink">
            <span aria-hidden className="size-2.5 shrink-0 bg-card-orange" />
            {cardLabel}
          </p>
          <p className={amount}>{usd(card)}</p>
        </div>
      </div>

      {fees > 0 && (
        <p className="flex items-center gap-2 text-helper text-muted-ink">
          <span aria-hidden className="hatched size-2.5 shrink-0 border border-hairline" />
          Fees {usd(fees)}
        </p>
      )}
    </div>
  );
}
