import { isWalletAddress } from "./solana.ts";

/** Every amount in this app is a whole number of cents. Safe to use in the browser and on the server. */

export type TopUp = { card: number; issueFee: number; topUpFee: number };

export type Invoice = {
  /** Random, because it is part of the public pay link. */
  id: string;
  /** What people see, like "003". */
  number: string;
  client: string;
  email: string;
  purpose: string;
  amount: number;
  /** Percent of the invoice meant for the virtual card, 0 to 100. Has decimals when a dollar amount was typed. */
  share: number;
  status: "draft" | "waiting" | "paid" | "cancelled";
  /** YYYY-MM-DD. A draft can have none. */
  due: string;
  /** YYYY-MM-DD, null until the client pays. */
  paidOn: string | null;
  /** The freelancer's Solana devnet wallet. Empty when the payment is simulated. */
  payTo: string;
  /** Who sends the invoice, as the freelancer typed it. The client sees both. Nobody checked them. */
  senderName: string;
  senderEmail: string;
  /** The Solana transaction that paid this invoice. Always null for a simulated payment. */
  txSignature: string | null;
  /** null until the freelancer decides. card is 0 when everything stays in the wallet. */
  topUp: TopUp | null;
  topUpState: "processing" | "done" | null;
  /** Why the last top-up did not go through. */
  topUpProblem: string | null;
};

/** What the client may see. Never add the split or the freelancer's balances here. */
export type PublicInvoice = Pick<
  Invoice,
  "id" | "number" | "purpose" | "amount" | "due" | "paidOn" | "payTo" | "txSignature" | "senderName" | "senderEmail"
> & {
  status: "waiting" | "paid" | "cancelled";
  /** Marks a Solana payment as one for this invoice. null when the payment is simulated. */
  reference: string | null;
};

/** What the server knows about a Solana payment. See Found in server/solana.ts. closed: do not pay this invoice.
 * other: it is paid, but not by the transaction this browser sent. */
export type PaymentState = "paid" | "pending" | "wrong" | "none" | "unknown" | "closed" | "other";

export type Activity = { id: string; label: string; amount: number; declined: string | null };

export type VirtualCard = {
  last4: string;
  balance: number;
  frozen: boolean;
  /** True when Vibed did not answer and these are the last known values. */
  stale: boolean;
};

export type InvoiceInput = Pick<
  Invoice,
  "client" | "email" | "purpose" | "amount" | "share" | "due" | "payTo" | "senderName" | "senderEmail"
>;

export type Prices = { issueFee: number; percent: number; fixed: number };

/** Vibed online virtual card prices on 25 December 2026. Used only when GET /pricing does not answer. */
export const DEFAULT_PRICES: Prices = { issueFee: 1005, percent: 3.8, fixed: 10 };

/** POST /payments refuses less than this. */
export const MIN_TOP_UP = 900;
/** The Vibed docs ask for more on a new virtual card. */
export const MIN_FIRST_TOP_UP = 1000;
/** Vibed can hold top-ups from this amount for a manual check. */
export const MANUAL_CHECK_FROM = 80_000;
/** Sample value for simulated payments, until a bridge is chosen and gives live quotes. */
export const BRIDGE_FEE = 40;
export const MAX_AMOUNT = 100_000_000;

export function splitByShare(amount: number, share: number) {
  const card = Math.round((amount * share) / 100);
  return { wallet: amount - card, card };
}

/** A whole percent for reading. Never says 0% or 100% when that is not exactly true. */
export function percentLabel(share: number) {
  if (share > 0 && share < 1) return "<1%";
  if (share > 99 && share < 100) return ">99%";
  return `${Math.round(share)}%`;
}

/** Same rounding as Vibed: a part of a cent counts as a whole cent. */
export function quoteTopUp(card: number, hasCard: boolean, prices = DEFAULT_PRICES): TopUp {
  if (card <= 0) return { card: 0, issueFee: 0, topUpFee: 0 };
  return {
    card,
    issueFee: hasCard ? 0 : prices.issueFee,
    topUpFee: Math.ceil((card * Math.round(prices.percent * 1000)) / 100_000) + prices.fixed,
  };
}

export function topUpTotal(t: TopUp) {
  return t.card + t.issueFee + t.topUpFee;
}

/** Why this amount is too small to load, or null when it is not. */
function tooSmall(card: number, hasCard: boolean): string | null {
  const min = hasCard ? MIN_TOP_UP : MIN_FIRST_TOP_UP;
  if (card <= 0 || card >= min) return null;
  return hasCard
    ? `The smallest virtual card top-up is ${usd(min)}.`
    : `The first top-up of a new virtual card must be at least ${usd(min)}.`;
}

/** Why this top-up cannot be approved, or null when it can. */
export function topUpProblem(t: TopUp, hasCard: boolean, wallet: number): string | null {
  const small = tooSmall(t.card, hasCard);
  if (small) return small;
  if (topUpTotal(t) > wallet)
    return `This needs ${usd(topUpTotal(t))}, but your wallet has ${usd(wallet)}. Choose a smaller share.`;
  return null;
}

/** One sentence about fees, shown before the invoice is sent. */
export function feeEstimate(card: number, hasCard: boolean, prices = DEFAULT_PRICES) {
  if (card <= 0) return "No virtual card fees, because everything stays in your wallet.";
  const small = tooSmall(card, hasCard);
  if (small) return `${small} Choose a larger share or keep everything.`;
  const t = quoteTopUp(card, hasCard, prices);
  const extra = t.issueFee ? `, including ${usd(t.issueFee)} for a new virtual card` : "";
  return `About ${usd(topUpTotal(t) - card)} in virtual card fees${extra}. You see the exact cost before you approve.`;
}

export function parseAmount(text: string): number | null {
  const t = text.trim();
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(t)) return null;
  const [whole, fraction = ""] = t.replaceAll(",", "").split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents > 0 && cents <= MAX_AMOUNT ? cents : null;
}

/** A typed virtual card amount in cents, from 0 up to the invoice amount. */
export function parseCardAmount(text: string, max: number): number | null {
  const t = text.trim().replace(/^\$\s*/, "");
  const cents = /^0+(\.0{1,2})?$/.test(t) ? 0 : parseAmount(t);
  return max > 0 && cents !== null && cents <= max ? cents : null;
}

const number = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function usd(cents: number) {
  return `${cents < 0 ? "-" : ""}$${number.format(Math.abs(cents) / 100)}`;
}

export function usdc(cents: number) {
  return `${number.format(cents / 100)} USDC`;
}

/** The day in the local time zone, as YYYY-MM-DD. */
export function isoDay(daysFromToday = 0, now = new Date()) {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysFromToday);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

function isDay(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const day = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text);
}

export function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

export type InvoiceErrors = Partial<
  Record<"client" | "email" | "purpose" | "amount" | "due" | "senderName" | "senderEmail" | "payTo", string>
>;

const isEmail = (text: string) => /^\S+@\S+\.\S+$/.test(text);

/** What is missing before an invoice can be sent. Used by the form and again on the server. */
export function invoiceErrors(input: Omit<InvoiceInput, "share">, earliestDue: string): InvoiceErrors {
  const errors: InvoiceErrors = {};
  if (!input.client) errors.client = "Enter the client's name.";
  if (!isEmail(input.email)) errors.email = "Enter an email like name@company.com.";
  if (!input.purpose) errors.purpose = "Say what the invoice is for.";
  if (input.amount <= 0) errors.amount = BAD_AMOUNT;
  if (!isDay(input.due) || input.due < earliestDue) errors.due = "Choose today or a later date.";
  if (!input.senderName) errors.senderName = "Enter the name your client knows.";
  if (!isEmail(input.senderEmail)) errors.senderEmail = "Enter an email like name@company.com.";
  if (input.payTo && !isWalletAddress(input.payTo))
    errors.payTo = "Enter a Solana wallet address, not a token account. Leave it empty to simulate the payment.";
  return errors;
}

export const BAD_AMOUNT = "Enter an amount up to 1,000,000, like 1,200.00.";

/** Every id in an address or a request. Anything else never reaches the database. */
export function isId(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]{1,64}$/.test(value);
}

/** Control characters cannot be seen, and Postgres refuses some of them. */
const clean = (text: string) => text.replace(/\p{Cc}+/gu, " ").trim();

/** Turns untrusted data into an invoice input, or null when a type or range is wrong. */
export function readInvoiceInput(value: unknown): InvoiceInput | null {
  const v = value as InvoiceInput | null;
  if (!v || typeof v !== "object") return null;
  for (const text of [v.client, v.email, v.purpose, v.due, v.payTo, v.senderName, v.senderEmail])
    if (typeof text !== "string" || text.length > 120) return null;
  if (!Number.isSafeInteger(v.amount) || v.amount < 0 || v.amount > MAX_AMOUNT) return null;
  if (typeof v.share !== "number" || !(v.share >= 0 && v.share <= 100)) return null;
  if (v.due !== "" && !isDay(v.due)) return null;
  return {
    client: clean(v.client),
    email: clean(v.email),
    purpose: clean(v.purpose),
    amount: v.amount,
    share: v.share,
    due: v.due,
    payTo: clean(v.payTo),
    senderName: clean(v.senderName),
    senderEmail: clean(v.senderEmail),
  };
}

/** Paid invoices the freelancer still has to split, newest first. */
export function waitingForSplit(invoices: Invoice[]) {
  return invoices.filter((i) => i.status === "paid" && !i.topUp);
}

/** The freelancer of the sample invoices. Fictional. */
export const SAMPLE_SENDER = { name: "Rani Prasetyo", email: "rani@prasetyo.example" };

/** Fills the New invoice form for a quick demo. Fictional. */
export const SAMPLE_INPUT = {
  client: "Willow Street Books",
  email: "accounts@willowstreet.example",
  purpose: "Online store design",
  amount: "1,500.00",
};
