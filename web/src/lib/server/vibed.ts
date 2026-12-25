import { createHmac, timingSafeEqual } from "node:crypto";
import { DEFAULT_PRICES, type Activity, type Prices } from "../domain.ts";
import type { Db } from "./db.ts";

/**
 * The Vibed Cards API. Only the server may import this, because it uses the secret key.
 * Run every function that changes something inside oneAtATime. Measured on 25 December 2026: when two
 * changes reach the sandbox together, it forgets one of them, also between different virtual cards.
 */
const BASE = "https://vibed.cards/api/v1";

export class VibedError extends Error {
  code: string;
  /** True when Vibed said no. False when we do not know what happened, so the same call can be repeated. */
  refused: boolean;
  constructor(code: string, message: string, refused: boolean) {
    super(message);
    this.code = code;
    this.refused = refused;
  }
}

function apiKey() {
  const key = process.env.VIBED_API_KEY ?? "";
  // Client payments are simulated or on devnet here, so a live key would spend real money for pretend income.
  if (!key.startsWith("vbd_test_"))
    throw new VibedError("NO_TEST_KEY", "Set VIBED_API_KEY to a vbd_test_ key.", true);
  return key;
}

async function call<T>(method: "GET" | "POST", path: string, body?: object, idempotencyKey?: string): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey()}` };
  if (body) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  let response: Response;
  let json: unknown;
  try {
    response = await fetch(BASE + path, {
      method,
      headers,
      body: body && JSON.stringify(body),
      cache: "no-store",
      // People wait for a read, and it can be left out. A write should get the time to finish.
      signal: AbortSignal.timeout(method === "GET" ? 4000 : 10_000),
    });
    json = await response.json();
  } catch {
    throw new VibedError("NO_ANSWER", "Vibed did not answer.", false);
  }
  if (response.ok) return json as T;

  const error = (json as { error?: { code?: string; message?: string } } | null)?.error;
  const temporary = response.status >= 500 || [408, 409, 429].includes(response.status);
  throw new VibedError(error?.code ?? `HTTP_${response.status}`, error?.message ?? "Vibed refused this.", !temporary);
}

// Changes of this copy of the app wait here, so that together they use one database connection.
let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs one change at Vibed at a time, across all visitors and all copies of the app.
 * Do not use the database inside work: the queue already holds a connection.
 */
export function oneAtATime<T>(db: Db, work: () => Promise<T>): Promise<T> {
  const turn = queue.then(async () => {
    try {
      return await db.transaction(async (sql) => {
        // A host can pause a copy in the middle of its turn. Let go of the lock then, and do not wait forever.
        // Both are longer than a request to Vibed can take.
        await sql("SET LOCAL idle_in_transaction_session_timeout = '15s'");
        await sql("SET LOCAL lock_timeout = '20s'");
        await sql("SELECT pg_advisory_xact_lock(20261226)");
        return work();
      });
    } catch (error) {
      const lockTimeout = (error as { code?: string }).code === "55P03";
      throw lockTimeout ? new VibedError("BUSY", "Too many changes are waiting.", false) : error;
    }
  });
  queue = turn.catch(() => {});
  return turn;
}

const toCents = (dollars: number) => Math.round(dollars * 100);

/** Public prices, read at most once a minute. */
export async function getPrices(): Promise<Prices> {
  try {
    const response = await fetch(`${BASE}/pricing`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(3000),
    } as RequestInit);
    const { online_card: p } = await response.json();
    const prices = {
      issueFee: toCents(p.card_issue_usd),
      percent: p.topup_fee_percent,
      fixed: toCents(p.topup_fixed_fee_usd),
    };
    if (Object.values(prices).every((n) => Number.isFinite(n) && n >= 0)) return prices;
  } catch {
    // Fall through. A wrong estimate is caught later, because the real price is compared before paying.
  }
  return DEFAULT_PRICES;
}

export type Payment = {
  id: string;
  status: "waiting" | "paid" | "processing" | "completed" | "failed" | "expired" | "underpaid";
  cardId: string | null;
  amount: number;
  price: number;
};

type PaymentJson = {
  id: string;
  status: Payment["status"];
  card_id: string | null;
  amount_usd: number;
  price_usd: number;
};

const toPayment = (p: PaymentJson): Payment => ({
  id: p.id,
  status: p.status,
  cardId: p.card_id,
  amount: toCents(p.amount_usd),
  price: toCents(p.price_usd),
});

/** Asks for a payment that loads a virtual card. Without a card id, it also creates the virtual card. */
export async function createPayment(
  request: { cardId: string | null; amount: number; customer: string },
  idempotencyKey: string,
) {
  const body = {
    ...(request.cardId ? { type: "topup", card_id: request.cardId } : { type: "card", card_type: "online" }),
    amount_usd: request.amount / 100,
    client_ref: request.customer,
  };
  return toPayment(await call<PaymentJson>("POST", "/payments", body, idempotencyKey));
}

export async function getPayment(id: string) {
  return toPayment(await call<PaymentJson>("GET", `/payments/${id}`));
}

/** Sandbox only: stands in for the USDC transfer from the freelancer's wallet. */
export async function paySandboxPayment(id: string) {
  return toPayment(await call<PaymentJson>("POST", `/sandbox/payments/${id}/pay`, {}, `pay-${id}`));
}

type CardJson = { last4?: string; expiry?: string; balance_usd?: number; frozen?: boolean; number?: string; cvv?: string };

export async function getCard(id: string) {
  const card = await call<CardJson>("GET", `/cards/${id}`);
  return { last4: card.last4 ?? "", balance: toCents(card.balance_usd ?? 0), frozen: !!card.frozen };
}

export type CardSecrets = { number: string; expiry: string; cvv: string };

/** Full details. Show them only to the owner. Never store or log them. */
export async function revealCard(id: string): Promise<CardSecrets | null> {
  const card = await call<CardJson>("GET", `/cards/${id}?reveal=true`);
  return card.number && card.cvv && card.expiry
    ? { number: card.number, cvv: card.cvv, expiry: card.expiry }
    : null;
}

export async function setCardFrozen(id: string, frozen: boolean) {
  await call("POST", `/cards/${id}/${frozen ? "freeze" : "unfreeze"}`, undefined, crypto.randomUUID());
}

type TransactionJson = {
  id: string;
  description: string;
  amount_usd: number;
  type?: string;
  status: string;
  decline_reason: string | null;
};

const DECLINES: Record<string, string> = {
  "Card frozen": "Declined, the virtual card is frozen",
  "Insufficient funds": "Declined, not enough balance",
};

export function toActivity(t: TransactionJson): Activity {
  const text = t.description.toLowerCase();
  return {
    id: t.id,
    label: t.type === "topup" ? "Top-up" : text.charAt(0).toUpperCase() + text.slice(1),
    amount: toCents(t.amount_usd),
    declined: t.status === "declined" ? (DECLINES[t.decline_reason ?? ""] ?? "Declined") : null,
  };
}

export async function getTransactions(id: string) {
  const { data } = await call<{ data: TransactionJson[] }>("GET", `/cards/${id}/transactions`);
  return data.map(toActivity);
}

/** Sandbox only: a purchase on the virtual card. Vibed decides if it goes through. */
export async function simulatePurchase(id: string, merchant: string, amount: number) {
  const { transaction } = await call<{ transaction: TransactionJson }>(
    "POST",
    `/sandbox/cards/${id}/transactions`,
    { merchant, amount_usd: amount / 100, outcome: "approved" },
    crypto.randomUUID(),
  );
  return toActivity(transaction);
}

/** Checks the X-Vibed-Signature header: hex HMAC-SHA256 of the raw body. */
export function isVibedSignature(rawBody: string, signature: string | null, secret: string) {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
