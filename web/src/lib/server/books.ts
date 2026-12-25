import { randomBytes } from "node:crypto";
import {
  SAMPLE_SENDER,
  invoiceErrors,
  isoDay,
  quoteTopUp,
  topUpProblem,
  topUpTotal,
  usd,
  type Invoice,
  type InvoiceInput,
  type PaymentState,
  type Prices,
  type PublicInvoice,
} from "../domain.ts";
import type { Db, Sql } from "./db.ts";
import { isWalletAddress } from "../solana.ts";
import { canReceive, findTransfer, newReference, type Found, type Known } from "./solana.ts";
import { VibedError, createPayment, getPayment, oneAtATime, paySandboxPayment, type Payment } from "./vibed.ts";

/** Invoices and balances. Every function takes the workspace of the signed-in browser and checks ownership. */

type WorkspaceRow = {
  id: string;
  wallet: number | string;
  card_id: string | null;
  card_last4: string;
  card_balance: number | string;
  card_frozen: boolean;
  pay_to: string | null;
  sender_name: string | null;
  sender_email: string | null;
};

type InvoiceRow = {
  id: string;
  workspace_id: string;
  number: number;
  client: string;
  email: string;
  purpose: string;
  amount: number | string;
  share: number;
  status: Invoice["status"];
  due: string;
  paid_on: string | null;
  top_up_card: number | string | null;
  top_up_issue_fee: number | string | null;
  top_up_fee: number | string | null;
  top_up_state: Invoice["topUpState"];
  top_up_problem: string | null;
  top_up_attempt: number;
  payment_id: string | null;
  pay_to: string | null;
  reference: string | null;
  tx_signature: string | null;
  sender_name: string | null;
  sender_email: string | null;
};

export type Workspace = {
  id: string;
  wallet: number;
  cardId: string | null;
  last4: string;
  cardBalance: number;
  frozen: boolean;
  /** What the last invoice used, to fill in the next one. */
  payTo: string;
  senderName: string;
  senderEmail: string;
};

const toWorkspace = (r: WorkspaceRow): Workspace => ({
  id: r.id,
  wallet: Number(r.wallet),
  cardId: r.card_id,
  last4: r.card_last4,
  cardBalance: Number(r.card_balance),
  frozen: r.card_frozen,
  payTo: r.pay_to ?? "",
  senderName: r.sender_name ?? "",
  senderEmail: r.sender_email ?? "",
});

const toInvoice = (r: InvoiceRow): Invoice => ({
  id: r.id,
  number: String(r.number).padStart(3, "0"),
  client: r.client,
  email: r.email,
  purpose: r.purpose,
  amount: Number(r.amount),
  share: r.share,
  status: r.status,
  due: r.due,
  paidOn: r.paid_on,
  topUp:
    r.top_up_card === null
      ? null
      : { card: Number(r.top_up_card), issueFee: Number(r.top_up_issue_fee), topUpFee: Number(r.top_up_fee) },
  topUpState: r.top_up_state,
  topUpProblem: r.top_up_problem,
  payTo: r.pay_to ?? "",
  txSignature: r.tx_signature,
  // Samples, and invoices from before people could fill in a name, have none.
  senderName: r.sender_name ?? (r.status === "draft" ? "" : SAMPLE_SENDER.name),
  senderEmail: r.sender_email ?? (r.status === "draft" ? "" : SAMPLE_SENDER.email),
});

const newId = () => randomBytes(16).toString("base64url");

/** Fictional start: one invoice that is paid and kept, one that waits for payment. */
async function addSamples(sql: Sql, workspaceId: string) {
  await sql(
    `INSERT INTO invoices (id, workspace_id, number, client, email, purpose, amount, share, status, due,
       paid_on, top_up_card, top_up_issue_fee, top_up_fee, top_up_state)
     VALUES
       ($1, $3, 1, 'Fern and Field', 'hello@fernandfield.example', 'Logo update', 48000, 0, 'paid', $4, $5, 0, 0, 0, 'done'),
       ($2, $3, 2, 'Harbor Lane Coffee', 'accounts@harborlane.example', 'Menu redesign', 64000, 25, 'waiting', $6, NULL, NULL, NULL, NULL, NULL)`,
    [newId(), newId(), workspaceId, isoDay(-3), isoDay(-5), isoDay(14)],
  );
}

const SAMPLE_WALLET = 48_000;

/** Reads the workspace, and creates it with sample data on the first visit. */
export async function openWorkspace(db: Db, id: string): Promise<Workspace> {
  const read = async () => (await db.sql<WorkspaceRow>("SELECT * FROM workspaces WHERE id = $1", [id]))[0];
  const found = await read();
  if (found) return toWorkspace(found);
  await db.transaction(async (sql) => {
    const added = await sql(
      "INSERT INTO workspaces (id, wallet) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id",
      [id, SAMPLE_WALLET],
    );
    if (added.length) await addSamples(sql, id);
  });
  return toWorkspace(await read());
}

/** Starts over with the sample data. The old sandbox virtual card is left behind. */
export async function resetWorkspace(db: Db, id: string) {
  await db.transaction(async (sql) => {
    if (!(await lock(sql, id))) return;
    await sql("DELETE FROM invoices WHERE workspace_id = $1", [id]);
    await sql(
      `UPDATE workspaces SET wallet = $2, card_id = NULL, card_last4 = '', card_balance = 0, card_frozen = false,
         pay_to = NULL, sender_name = NULL, sender_email = NULL
       WHERE id = $1`,
      [id, SAMPLE_WALLET],
    );
    await addSamples(sql, id);
  });
}

/** Everything that changes money first locks the workspace, so two requests cannot spend the same balance. */
async function lock(sql: Sql, workspaceId: string) {
  const [row] = await sql<WorkspaceRow>("SELECT * FROM workspaces WHERE id = $1 FOR UPDATE", [workspaceId]);
  return row ? toWorkspace(row) : null;
}

export async function listInvoices(db: Db, workspaceId: string) {
  const rows = await db.sql<InvoiceRow>(
    "SELECT * FROM invoices WHERE workspace_id = $1 ORDER BY number DESC",
    [workspaceId],
  );
  return rows.map(toInvoice);
}

export async function findInvoice(db: Db, workspaceId: string, id: string) {
  const [row] = await db.sql<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 AND workspace_id = $2", [
    id,
    workspaceId,
  ]);
  return row ? toInvoice(row) : null;
}

/** For the pay link, which anyone with the address can open. */
export async function findPublicInvoice(db: Db, id: string) {
  const [row] = await db.sql<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 AND status <> 'draft'", [id]);
  if (!row) return null;
  const { number, purpose, amount, due, paidOn, status, payTo, txSignature, senderName, senderEmail } = toInvoice(row);
  return {
    invoice: {
      ...{ id, number, purpose, amount, due, paidOn, status, payTo, txSignature, senderName, senderEmail },
      reference: row.reference,
    } as PublicInvoice,
    workspaceId: row.workspace_id,
  };
}

/** Why money sent to this wallet could be lost, or null when it is fine. Ask before the invoice is sent. */
export async function payToProblem(db: Db, workspaceId: string, payTo: string): Promise<string | null> {
  // invoiceErrors explains an address that is not written correctly.
  if (!payTo || !isWalletAddress(payTo)) return null;
  if ((await openWorkspace(db, workspaceId)).payTo === payTo) return null; // Checked for the last invoice.
  const usable = await canReceive(payTo);
  if (usable === null)
    return "Solana devnet is not answering, so we could not check your wallet address. Try again in a moment.";
  return usable ? null : "This address cannot receive an invoice payment. Use the address of your own wallet.";
}

/** Adds an invoice, or replaces a draft. Returns null when the draft is gone or was already sent. */
export async function saveInvoice(
  db: Db,
  workspaceId: string,
  draftId: string | null,
  input: InvoiceInput,
  status: "draft" | "waiting",
): Promise<Invoice | null> {
  // The server does not know the user's time zone, so "today" can still be yesterday somewhere.
  if (status === "waiting" && Object.keys(invoiceErrors(input, isoDay(-1))).length) return null;
  const sent = status === "waiting";
  const values = [
    ...[input.client, input.email, input.purpose, input.amount, input.share, input.due, status],
    ...[input.payTo || null, sent && input.payTo ? newReference() : null, input.senderName, input.senderEmail],
  ];
  return db.transaction(async (sql) => {
    if (!(await lock(sql, workspaceId))) return null;
    const [row] = draftId
      ? await sql<InvoiceRow>(
          `UPDATE invoices SET client = $1, email = $2, purpose = $3, amount = $4, share = $5, due = $6, status = $7,
             pay_to = $8, reference = $9, sender_name = $10, sender_email = $11
           WHERE id = $12 AND workspace_id = $13 AND status = 'draft' RETURNING *`,
          [...values, draftId, workspaceId],
        )
      : await sql<InvoiceRow>(
          `INSERT INTO invoices (client, email, purpose, amount, share, due, status, pay_to, reference,
             sender_name, sender_email, id, workspace_id, number)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             (SELECT coalesce(max(number), 0) + 1 FROM invoices WHERE workspace_id = $13)) RETURNING *`,
          [...values, newId(), workspaceId],
        );
    if (!row) return null;
    if (sent)
      await sql("UPDATE workspaces SET pay_to = $2, sender_name = $3, sender_email = $4 WHERE id = $1", [
        ...[workspaceId, input.payTo || null, input.senderName, input.senderEmail],
      ]);
    return toInvoice(row);
  });
}

/** Deletes a draft, or cancels an invoice nobody has paid. Paid invoices always stay. */
export async function removeInvoice(db: Db, workspaceId: string, id: string): Promise<boolean> {
  return db.transaction(async (sql) => {
    if (!(await lock(sql, workspaceId))) return false;
    const deleted = await sql(
      "DELETE FROM invoices WHERE id = $1 AND workspace_id = $2 AND status = 'draft' RETURNING id",
      [id, workspaceId],
    );
    if (deleted.length) return true;
    const cancelled = await sql(
      "UPDATE invoices SET status = 'cancelled' WHERE id = $1 AND workspace_id = $2 AND status = 'waiting' RETURNING id",
      [id, workspaceId],
    );
    return cancelled.length > 0;
  });
}

/**
 * Simulated client payment. Refuses an invoice with a wallet: only checkPayment can mark that one as paid.
 * today is the client's own date, because the server can be in another time zone.
 */
export async function payInvoice(db: Db, id: string, today = isoDay()): Promise<boolean> {
  // No time zone is more than a day away.
  const paidOn = [isoDay(-1), isoDay(1)].includes(today) ? today : isoDay();
  const found = await findPublicInvoice(db, id);
  if (!found) return false;
  return db.transaction(async (sql) => {
    await lock(sql, found.workspaceId);
    const [paid] = await sql<{ amount: number | string }>(
      "UPDATE invoices SET status = 'paid', paid_on = $2 WHERE id = $1 AND status = 'waiting' AND pay_to IS NULL RETURNING amount",
      [id, paidOn],
    );
    if (!paid) return false;
    await sql("UPDATE workspaces SET wallet = wallet + $2 WHERE id = $1", [found.workspaceId, Number(paid.amount)]);
    return true;
  });
}

/** Visitors share one answer for this long, so nobody can use up what Solana lets us ask. */
const REUSE_MS = 2000;

/**
 * Looks for the client's payment on Solana and books it. Safe to call at any time and more than once.
 * hint is the signature the browser reported, and is never trusted.
 */
export async function checkPayment(db: Db, id: string, hint?: string, reuseMs = REUSE_MS): Promise<PaymentState> {
  const found = await findPublicInvoice(db, id);
  if (!found) return "closed";
  const { payTo, reference, amount, status, txSignature } = found.invoice;
  // Two people can pay at the same moment. Only one payment counts, and the other one must hear that.
  const paidBy = (signature: string | null): PaymentState => (hint && payTo && signature !== hint ? "other" : "paid");
  if (status === "paid") return paidBy(txSignature);
  const answer = (state: PaymentState) =>
    status === "cancelled" && (state === "none" || state === "wrong") ? "closed" : state;
  if (!payTo || !reference) return answer("none");

  const [turn] = await db.sql<{ checked: string[]; wrong_amount: boolean }>(
    `UPDATE invoices SET checked_at = clock_timestamp()
     WHERE id = $1 AND (checked_at IS NULL OR checked_at <= clock_timestamp() - $2::float8 * interval '1 millisecond')
     RETURNING checked, wrong_amount`,
    [id, reuseMs],
  );
  if (!turn) {
    const [last] = await db.sql<{ last_state: PaymentState | null }>("SELECT last_state FROM invoices WHERE id = $1", [id]);
    if (!last) return "closed";
    // That answer was not about the payment this browser sent.
    return answer(hint && last.last_state === "wrong" ? "none" : (last.last_state ?? "unknown"));
  }

  // Outside a transaction, so a slow answer never holds a lock.
  const known: Known = { checked: turn.checked, wrong: turn.wrong_amount };
  const { found: transfer, judged } = await findTransfer({ payTo, reference, amount }, known, hint);
  if (transfer.state === "paid") {
    const booked = await bookTransfer(db, id, found.workspaceId, transfer);
    if (booked !== false) return booked === null ? "closed" : paidBy(booked);
    // It paid another invoice. Skip it from now on, so it cannot hide the real payment.
    judged.push({ signature: transfer.signature, wrong: false });
  }
  const state = transfer.state === "paid" ? "none" : transfer.state;
  await db.sql(
    "UPDATE invoices SET checked = checked || $2::text[], wrong_amount = wrong_amount OR $3, last_state = $4 WHERE id = $1",
    [id, judged.map((j) => j.signature).filter((s) => !known.checked.includes(s)), judged.some((j) => j.wrong), state],
  );
  return answer(state);
}

/**
 * A cancelled invoice is booked too: the money did arrive, so hiding it would be wrong.
 * Returns the transaction that paid the invoice, false when it is not paid, or null when it does not exist anymore.
 */
async function bookTransfer(db: Db, id: string, workspaceId: string, transfer: Extract<Found, { state: "paid" }>) {
  return db.transaction(async (sql) => {
    await lock(sql, workspaceId);
    // The database also refuses a signature that is already used, with a UNIQUE rule.
    const [paid] = await sql<{ amount: number | string }>(
      `UPDATE invoices SET status = 'paid', paid_on = $2, tx_signature = $3
       WHERE id = $1 AND status IN ('waiting', 'cancelled') AND pay_to IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM invoices WHERE tx_signature = $3) RETURNING amount`,
      [id, transfer.paidOn, transfer.signature],
    );
    if (paid)
      await sql("UPDATE workspaces SET wallet = wallet + $2 WHERE id = $1", [workspaceId, Number(paid.amount)]);
    const [row] = await sql<{ tx_signature: string | null }>("SELECT tx_signature FROM invoices WHERE id = $1", [id]);
    return row ? (row.tx_signature ?? false) : null;
  });
}

/** Few at a time, because Solana refuses to answer when it is asked too much at once. */
const OPEN_AT_ONCE = 5;

/**
 * Finds payments of clients who closed the page too early. The ones that waited longest for a check go first.
 * again means that there is more to look at: a payment on its way, no answer, or invoices that had no turn yet.
 */
export async function checkOpenPayments(db: Db, workspaceId: string) {
  const isOpen = "workspace_id = $1 AND pay_to IS NOT NULL AND status IN ('waiting', 'cancelled')";
  const open = await db.sql<{ id: string }>(
    `SELECT id FROM invoices WHERE ${isOpen} ORDER BY checked_at NULLS FIRST, number DESC LIMIT ${OPEN_AT_ONCE}`,
    [workspaceId],
  );
  const states = await Promise.all(open.map(({ id }) => checkPayment(db, id)));
  const waiting = await db.sql(
    `SELECT id FROM invoices WHERE ${isOpen} AND (checked_at IS NULL OR checked_at < now() - interval '5 minutes') LIMIT 1`,
    [workspaceId],
  );
  const again = waiting.length > 0 || states.includes("pending") || states.includes("unknown");
  return { changed: states.includes("paid"), again };
}

/**
 * Records the freelancer's decision and takes the money from the wallet.
 * approved is the total cost the freelancer saw. It is never more or less than that.
 * Returns why it is not possible, or null when it worked. Call advanceTopUp next.
 */
export async function startTopUp(
  db: Db,
  workspaceId: string,
  id: string,
  card: number,
  approved: number,
  prices: Prices,
): Promise<string | null> {
  return db.transaction(async (sql) => {
    const workspace = await lock(sql, workspaceId);
    const [row] = await sql<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 AND workspace_id = $2", [
      id,
      workspaceId,
    ]);
    if (!workspace || row?.status !== "paid" || row.top_up_state)
      return "This invoice has changed. Reload the page to see it.";
    if (!Number.isSafeInteger(card) || card < 0 || card > Number(row.amount))
      return "Choose an amount up to the invoice total.";

    const hasCard = workspace.cardId !== null;
    const topUp = quoteTopUp(card, hasCard, prices);
    const problem = topUpProblem(topUp, hasCard, workspace.wallet);
    if (problem) return problem;
    if (topUpTotal(topUp) !== approved)
      return `The cost has changed to ${usd(topUpTotal(topUp))}. Check it and approve again.`;
    if (card > 0) {
      // One at a time. Two first top-ups would create two virtual cards.
      const busy = await sql("SELECT id FROM invoices WHERE workspace_id = $1 AND top_up_state = 'processing'", [
        workspaceId,
      ]);
      if (busy.length) return "Another top-up is still processing. Try again when it is done.";
    }

    await sql(
      `UPDATE invoices SET top_up_card = $2, top_up_issue_fee = $3, top_up_fee = $4, top_up_state = $5,
         top_up_problem = NULL, top_up_attempt = top_up_attempt + 1, payment_id = NULL
       WHERE id = $1`,
      [id, topUp.card, topUp.issueFee, topUp.topUpFee, card > 0 ? "processing" : "done"],
    );
    await sql("UPDATE workspaces SET wallet = wallet - $2 WHERE id = $1", [workspaceId, topUpTotal(topUp)]);
    return null;
  });
}

const REFUSED = "Vibed did not accept this top-up. The money is back in your wallet.";

/**
 * Moves a processing top-up as far as it can go. Safe to call at any time and more than once:
 * every call to Vibed can be repeated, and the result is booked only once.
 */
export async function advanceTopUp(db: Db, id: string): Promise<void> {
  const [row] = await db.sql<InvoiceRow & { card_id: string | null }>(
    `SELECT invoices.*, workspaces.card_id FROM invoices JOIN workspaces ON workspaces.id = workspace_id
     WHERE invoices.id = $1 AND top_up_state = 'processing'`,
    [id],
  );
  if (!row) return;
  const topUp = toInvoice(row).topUp!;
  const attempt = row.top_up_attempt;
  // The payment as this call knows it. Another call can be working on the same top-up.
  let paymentId = row.payment_id;

  try {
    let payment: Payment;
    if (paymentId) payment = await getPayment(paymentId);
    else {
      const request = { cardId: row.card_id, amount: topUp.card, customer: row.workspace_id.slice(0, 32) };
      payment = await oneAtATime(db, () => createPayment(request, `top-up-${id}-${attempt}`));
      // The freelancer approved an exact amount. Never pay a different one.
      if (payment.price !== topUpTotal(topUp) || payment.amount !== topUp.card)
        return await refund(
          db,
          row,
          paymentId,
          `The price is now ${usd(payment.price)}, not ${usd(topUpTotal(topUp))}. Nothing was charged. Try again in a minute.`,
        );
      // Write it down before paying. If the top-up was refunded or reset meanwhile, it must not be paid.
      // If another call already wrote a payment down, that call goes on with it.
      const saved = await db.sql(
        `UPDATE invoices SET payment_id = $2
         WHERE id = $1 AND top_up_attempt = $3 AND top_up_state = 'processing'
           AND payment_id IS NULL RETURNING id`,
        [id, payment.id, attempt],
      );
      if (!saved.length) return;
      paymentId = payment.id;
    }
    if (payment.status === "waiting") {
      const { id: unpaid } = payment;
      try {
        payment = await oneAtATime(db, () => paySandboxPayment(unpaid));
      } catch (error) {
        if (!(error instanceof VibedError && error.refused)) throw error;
        // A clear no. If it is still unpaid it stays that way, so it must not block other top-ups.
        payment = await getPayment(unpaid);
        if (payment.status === "waiting") return await refund(db, row, paymentId, REFUSED);
      }
    }
    // Only the first top-up has to learn the card id from Vibed.
    const cardId = payment.cardId ?? row.card_id;
    if (payment.status === "completed" && cardId) await finish(db, row, cardId);
    else if (["failed", "expired", "underpaid"].includes(payment.status))
      await refund(db, row, paymentId, "Vibed could not load your virtual card. The money is back in your wallet.");
  } catch (error) {
    if (!(error instanceof VibedError)) throw error;
    console.error(`Top-up ${id}: ${error.code}`);
    // Only a clear no to the payment itself gives the money back. Without an answer, or once a payment
    // exists, it may have been paid: keep the money reserved and let the payment status decide later.
    // The exception is a payment Vibed does not know. It can never finish, and would block every other top-up.
    if (error.refused && (!paymentId || error.code === "PAYMENT_NOT_FOUND"))
      await refund(db, row, paymentId, REFUSED);
  }
}

async function finish(db: Db, row: InvoiceRow, cardId: string) {
  await db.transaction(async (sql) => {
    await lock(sql, row.workspace_id);
    const [done] = await sql<InvoiceRow>(
      `UPDATE invoices SET top_up_state = 'done'
       WHERE id = $1 AND top_up_state = 'processing' AND top_up_attempt = $2 RETURNING *`,
      [row.id, row.top_up_attempt],
    );
    if (!done) return;
    await sql("UPDATE workspaces SET card_id = $2, card_balance = card_balance + $3 WHERE id = $1", [
      row.workspace_id,
      cardId,
      Number(done.top_up_card),
    ]);
  });
}

/**
 * Gives the money back. paymentId is the payment that failed, or null when there is none. If another
 * call wrote down a payment meanwhile, nothing happens, because that payment decides.
 */
async function refund(db: Db, row: InvoiceRow, paymentId: string | null, problem: string) {
  await db.transaction(async (sql) => {
    await lock(sql, row.workspace_id);
    const undone = await sql(
      `UPDATE invoices SET top_up_card = NULL, top_up_issue_fee = NULL, top_up_fee = NULL, top_up_state = NULL,
         top_up_problem = $3
       WHERE id = $1 AND top_up_state = 'processing' AND top_up_attempt = $2
         AND payment_id IS NOT DISTINCT FROM $4 RETURNING id`,
      [row.id, row.top_up_attempt, problem, paymentId],
    );
    if (!undone.length) return;
    await sql("UPDATE workspaces SET wallet = wallet + $2 WHERE id = $1", [
      row.workspace_id,
      topUpTotal(toInvoice(row).topUp!),
    ]);
  });
}

/** For webhooks, which only know the payment. */
export async function findInvoiceByPayment(db: Db, paymentId: string) {
  const [row] = await db.sql<{ id: string }>("SELECT id FROM invoices WHERE payment_id = $1", [paymentId]);
  return row?.id ?? null;
}

/** Remembers the last answer from Vibed, to show when it does not answer. */
export async function rememberCard(
  db: Db,
  workspaceId: string,
  cardId: string,
  card: { last4: string; balance: number; frozen: boolean },
) {
  await db.sql(
    `UPDATE workspaces SET card_last4 = $3, card_balance = $4, card_frozen = $5 WHERE id = $1 AND card_id = $2`,
    [workspaceId, cardId, card.last4, card.balance, card.frozen],
  );
}
