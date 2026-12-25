"use client";

import { useId, useState, type CSSProperties } from "react";
import { parseCardAmount, percentLabel, splitByShare, usd } from "@/lib/domain";

/** Choose the virtual card part by dragging a percentage or typing a dollar amount. */
export function ShareSlider({
  value,
  amount,
  onChange,
}: {
  /** Percent, can have decimals after a dollar amount is typed. */
  value: number;
  /** Invoice amount in cents. */
  amount: number;
  onChange: (share: number) => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const percent = percentLabel(value);
  const invalid = typed !== null && parseCardAmount(typed, amount) === null;

  function type(text: string) {
    setTyped(text);
    const card = parseCardAmount(text, amount);
    if (card !== null) onChange((card / amount) * 100);
  }

  return (
    <div>
      <div className="flex justify-between gap-4">
        <label htmlFor={id}>Share for your virtual card</label>
        <span>{percent}</span>
      </div>
      <div className="flex min-h-11 items-center">
        <input
          id={id}
          type="range"
          min={0}
          max={100}
          value={Math.round(value)}
          aria-valuetext={percent}
          onChange={(event) => {
            setTyped(null);
            onChange(Number(event.target.value));
          }}
          className="share-slider"
          style={{ "--share": `${value}%` } as CSSProperties}
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <label htmlFor={`${id}-amount`} className="text-helper text-muted-ink">
          Or type an amount
        </label>
        <input
          id={`${id}-amount`}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          maxLength={14}
          disabled={amount === 0}
          value={typed ?? usd(splitByShare(amount, value).card)}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onFocus={(event) => event.target.select()}
          onChange={(event) => type(event.target.value)}
          onBlur={() => setTyped(null)}
          className={`h-11 w-36 rounded-control border bg-panel px-3 text-right outline-none focus:border-wallet-blue focus:ring-1 focus:ring-wallet-blue disabled:opacity-40 ${invalid ? "border-error-red" : "border-hairline"}`}
        />
      </div>
      {invalid && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-right text-helper text-error-red">
          Enter {usd(0)} to {usd(amount)}.
        </p>
      )}
    </div>
  );
}
