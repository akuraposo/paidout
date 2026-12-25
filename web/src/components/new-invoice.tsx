"use client";

import Link from "next/link";
import { useId, useRef, useState, type FormEvent } from "react";
import { saveInvoice } from "@/app/actions";
import {
  BAD_AMOUNT,
  SAMPLE_INPUT,
  SAMPLE_SENDER,
  feeEstimate,
  formatDate,
  invoiceErrors,
  isoDay,
  parseAmount,
  splitByShare,
  usdc,
  type Invoice,
  type InvoiceErrors,
  type InvoiceInput,
  type Prices,
} from "@/lib/domain";
import { copyPayLink, payLink } from "@/lib/pay-link";
import { shortAddress } from "@/lib/solana";
import { UseWalletAddress } from "./pay-with-wallet";
import { ShareSlider } from "./share-slider";
import { SplitBar } from "./split-bar";
import {
  MissingInvoice,
  Page,
  PageTitle,
  Panel,
  SampleNote,
  Wordmark,
  primaryButton,
  secondaryButton,
  textButton,
} from "./ui";
import { useAction } from "./use-action";
import { useNotice } from "./use-notice";
import { useReady } from "./use-ready";

/** What the last invoice used, to fill in the next one. */
type Last = Pick<InvoiceInput, "payTo" | "senderName" | "senderEmail">;

export function NewInvoice({
  draft,
  missingDraft,
  hasCard,
  prices,
  last,
}: {
  draft: Invoice | null;
  /** The address asked for a draft that does not exist. */
  missingDraft: boolean;
  hasCard: boolean;
  prices: Prices;
  last: Last;
}) {
  const ready = useReady();
  const [created, setCreated] = useState<Invoice>();

  let content = (
    // Today depends on the user's time zone, so the default due date is set in the browser.
    <InvoiceForm
      key={draft?.id}
      draft={draft}
      defaultDue={ready ? isoDay(14) : ""}
      hasCard={hasCard}
      prices={prices}
      last={last}
      onCreated={setCreated}
    />
  );
  if (created) content = <LinkReady invoice={created} />;
  else if (missingDraft) content = <MissingInvoice />;

  return (
    <Page>
      <header>
        <Wordmark />
      </header>
      <main className="flex flex-col gap-6">
        <PageTitle>{created ? "Your invoice link is ready" : "New invoice"}</PageTitle>
        {content}
      </main>
      <SampleNote />
    </Page>
  );
}

type FieldName = keyof InvoiceErrors;

function InvoiceForm({
  draft,
  defaultDue,
  hasCard,
  prices,
  last,
  onCreated,
}: {
  draft: Invoice | null;
  defaultDue: string;
  hasCard: boolean;
  prices: Prices;
  last: Last;
  onCreated: (invoice: Invoice) => void;
}) {
  const [client, setClient] = useState(draft?.client ?? "");
  const [email, setEmail] = useState(draft?.email ?? "");
  const [purpose, setPurpose] = useState(draft?.purpose ?? "");
  const [amountText, setAmountText] = useState(
    draft?.amount ? usdc(draft.amount).replace(" USDC", "") : "",
  );
  const [chosenDue, setDue] = useState(draft?.due);
  const due = chosenDue ?? defaultDue;
  const [payTo, setPayTo] = useState(draft?.payTo || last.payTo);
  const [senderName, setSenderName] = useState(draft?.senderName || last.senderName);
  const [senderEmail, setSenderEmail] = useState(draft?.senderEmail || last.senderEmail);
  const [share, setShare] = useState(draft?.share ?? 30);
  const [errors, setErrors] = useState<InvoiceErrors>({});
  const [savedId, setSavedId] = useState(draft?.id ?? null);
  const action = useAction();
  const notice = useNotice();
  const form = useRef<HTMLFormElement>(null);

  const amount = parseAmount(amountText);
  const split = splitByShare(amount ?? 0, share);

  function save(status: "draft" | "waiting") {
    const input = {
      client: client.trim(),
      email: email.trim(),
      purpose: purpose.trim(),
      amount: amount ?? 0,
      share,
      due,
      payTo: payTo.trim(),
      senderName: senderName.trim(),
      senderEmail: senderEmail.trim(),
    };
    let found: InvoiceErrors = {};
    if (status === "waiting") found = invoiceErrors(input, isoDay());
    // A draft can be incomplete, but an amount we cannot read would be lost.
    else if (amount === null && amountText.trim()) found = { amount: BAD_AMOUNT };
    setErrors(found);
    notice.clear();
    const [firstWrong] = Object.keys(found);
    if (firstWrong) {
      form.current?.querySelector<HTMLInputElement>(`[name="${firstWrong}"]`)?.focus();
      return;
    }

    action.run(async () => {
      const { invoice, problem } = await saveInvoice(savedId, input, status);
      if (!invoice) return { problem };
      if (status === "waiting") onCreated(invoice);
      else {
        setSavedId(invoice.id);
        notice.show(`Draft ${invoice.number} saved.`);
      }
    });
  }

  /** Editing a field clears its error and the "saved" message, because both are out of date. */
  function field(name: FieldName, value: string, set: (value: string) => void) {
    return {
      name,
      value,
      error: errors[name],
      onChange: (next: string) => {
        set(next);
        setErrors((current) => ({ ...current, [name]: undefined }));
        notice.clear();
      },
    };
  }

  const payToField = field("payTo", payTo, setPayTo);
  const untouched = !draft && !client && !email && !purpose && !amountText;

  function fillSample() {
    setClient(SAMPLE_INPUT.client);
    setEmail(SAMPLE_INPUT.email);
    setPurpose(SAMPLE_INPUT.purpose);
    setAmountText(SAMPLE_INPUT.amount);
    // Keep what the freelancer already filled in about themself.
    if (!senderName) setSenderName(SAMPLE_SENDER.name);
    if (!senderEmail) setSenderEmail(SAMPLE_SENDER.email);
    setErrors({});
    // This button disappears, so keep the keyboard position in the form.
    form.current?.querySelector<HTMLInputElement>('[name="client"]')?.focus();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    save("waiting");
  }

  return (
    <form ref={form} noValidate onSubmit={submit} className="grid items-start gap-4 lg:grid-cols-[45fr_55fr]">
      <Panel title="Invoice details">
        <div className="flex flex-col gap-4">
          <Field label="Client name" {...field("client", client, setClient)} />
          <Field label="Client email" type="email" {...field("email", email, setEmail)} />
          <Field label="What is this for?" {...field("purpose", purpose, setPurpose)} />
          <Field
            label="Amount in USDC"
            inputMode="decimal"
            {...field("amount", amountText, setAmountText)}
          />
          <Field label="Due date" type="date" {...field("due", due, setDue)} />
          <Field label="Your name" {...field("senderName", senderName, setSenderName)} />
          <Field label="Your email" type="email" {...field("senderEmail", senderEmail, setSenderEmail)} />
          <p className="text-helper text-muted-ink">
            Your name and email are on the invoice. Everyone with the link can see them.
          </p>
          <Field label="Your Solana wallet, optional" {...payToField} />
          <div className="flex flex-col">
            <p className="text-helper text-muted-ink">
              The client pays devnet USDC straight to this wallet. Leave it empty to simulate the payment.
            </p>
            <UseWalletAddress
              onAddress={payToField.onChange}
              onProblem={() => notice.showProblem("Your wallet did not connect. You can also paste the address.")}
            />
          </div>
          {untouched && (
            <button type="button" className={`${textButton} self-start`} onClick={fillSample}>
              Use sample details
            </button>
          )}
        </div>
      </Panel>

      <Panel title="What happens when this is paid">
        <SplitBar
          wallet={split.wallet}
          card={split.card}
          cardPercent={share}
          walletLabel="Stays in your wallet"
          cardLabel="To your virtual card"
        />
        <div className="flex flex-col gap-1">
          <ShareSlider value={share} amount={amount ?? 0} onChange={setShare} />
          <p className="text-helper text-muted-ink">You can change this until you approve the top-up.</p>
        </div>
        <p className="border-t border-hairline pt-4 text-helper text-muted-ink">
          {amount === null ? "Enter an amount to see the fees." : feeEstimate(split.card, hasCard, prices)}
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <button type="submit" className={primaryButton} disabled={action.pending}>
            Create invoice link
          </button>
          <button
            type="button"
            className={secondaryButton}
            disabled={action.pending}
            onClick={() => save("draft")}
          >
            Save draft
          </button>
        </div>
        <p role="status" className="text-helper empty:hidden">
          {notice.text}
        </p>
        {action.problem && (
          <p role="alert" className="text-helper text-error-red">
            {action.problem}
          </p>
        )}
      </Panel>
    </form>
  );
}

function Field({
  label,
  name,
  value,
  onChange,
  error,
  type = "text",
  inputMode,
}: {
  label: string;
  name: FieldName;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  type?: string;
  inputMode?: "decimal";
}) {
  const id = useId();
  return (
    <div>
      <div
        className={`relative h-16 rounded-control border focus-within:border-wallet-blue focus-within:ring-1 focus-within:ring-wallet-blue ${error ? "border-error-red" : "border-hairline"}`}
      >
        <label htmlFor={id} className="absolute top-2.5 left-4 text-input-label text-muted-ink">
          {label}
        </label>
        <input
          id={id}
          name={name}
          type={type}
          inputMode={inputMode}
          value={value}
          maxLength={120}
          autoComplete="off"
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => onChange(event.target.value)}
          className="size-full rounded-control bg-transparent px-4 pt-6 outline-none"
        />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-helper text-error-red">
          {error}
        </p>
      )}
    </div>
  );
}

function LinkReady({ invoice }: { invoice: Invoice }) {
  const notice = useNotice();

  async function copy() {
    if (await copyPayLink(invoice.id)) notice.show("Link copied.");
    else notice.showProblem("Could not copy. Select the link above and copy it yourself.");
  }

  return (
    <Panel title={`Invoice ${invoice.number} for ${invoice.client}`} className="max-w-[640px]">
      <p>
        {usdc(invoice.amount)} for {invoice.purpose}, due {formatDate(invoice.due)}. Send this link to your
        client.{" "}
        {invoice.payTo
          ? `They pay on Solana devnet, straight to your wallet ${shortAddress(invoice.payTo)}.`
          : "Their payment will be simulated, because you did not add a wallet."}
      </p>
      <p className="rounded-control bg-quiet-band px-4 py-3 break-all select-all">{payLink(invoice.id)}</p>
      <div className="flex flex-col gap-3 sm:flex-row">
        <button type="button" className={primaryButton} onClick={copy}>
          Copy link
        </button>
        <Link href={`/pay/${invoice.id}`} className={secondaryButton}>
          Open as client
        </Link>
      </div>
      <p role="status" className="text-helper empty:hidden">
        {notice.text}
      </p>
    </Panel>
  );
}
