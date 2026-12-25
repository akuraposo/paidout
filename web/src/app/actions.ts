"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { isId, readInvoiceInput, usd, type InvoiceInput } from "@/lib/domain";
import * as books from "@/lib/server/books";
import { getDb } from "@/lib/server/db";
import { getWorkspaceId } from "@/lib/server/session";
import {
  getPrices,
  oneAtATime,
  revealCard,
  setCardFrozen,
  simulatePurchase,
  VibedError,
} from "@/lib/server/vibed";

/** Anyone can call these with any arguments, so each one checks its input and the owner again. */

const NO_SESSION = "Your session has ended. Reload the page.";
const NO_ANSWER = "Vibed is not answering right now. Try again in a moment.";
const CARD_GONE = "The Vibed sandbox no longer has this virtual card. Reset the demo to get a new one.";

function showChanges() {
  revalidatePath("/", "layout");
}

export async function saveInvoice(draftId: string | null, input: InvoiceInput, status: "draft" | "waiting") {
  const workspaceId = await getWorkspaceId();
  if (!workspaceId) return { problem: NO_SESSION };
  const clean = readInvoiceInput(input);
  if (!clean || (draftId !== null && !isId(draftId)) || (status !== "draft" && status !== "waiting"))
    return { problem: "Check the invoice details and try again." };
  const invoice = await books.saveInvoice(await getDb(), workspaceId, draftId, clean, status);
  if (!invoice) return { problem: "Not saved. The draft may have been sent or deleted in another tab." };
  showChanges();
  return { invoice };
}

export async function removeInvoice(id: string): Promise<{ removed?: boolean; problem?: string }> {
  const workspaceId = await getWorkspaceId();
  if (!workspaceId) return { problem: NO_SESSION };
  if (!isId(id)) return { removed: false };
  const removed = await books.removeInvoice(await getDb(), workspaceId, id);
  showChanges();
  return { removed };
}

/** Called by the client, who has no session. today is the client's own date. */
export async function payInvoice(id: string, today: string) {
  const paid = isId(id) && (await books.payInvoice(await getDb(), id, today));
  showChanges();
  return paid ? {} : { problem: "This invoice cannot be paid anymore." };
}

/**
 * card is the amount for the virtual card in cents. 0 keeps everything in the wallet.
 * approved is the total cost that was on the screen.
 */
export async function decideTopUp(id: string, card: number, approved: number) {
  const workspaceId = await getWorkspaceId();
  if (!workspaceId || !isId(id)) return { problem: NO_SESSION };
  const db = await getDb();
  const problem = await books.startTopUp(db, workspaceId, id, card, approved, await getPrices());
  if (!problem) await books.advanceTopUp(db, id);
  showChanges();
  return problem ? { problem } : {};
}

export async function checkTopUp(id: string) {
  const workspaceId = await getWorkspaceId();
  if (!workspaceId || !isId(id)) return;
  const db = await getDb();
  if (await books.findInvoice(db, workspaceId, id)) await books.advanceTopUp(db, id);
  showChanges();
}

export async function resetWorkspace() {
  const workspaceId = await getWorkspaceId();
  if (!workspaceId) return { problem: NO_SESSION };
  await books.resetWorkspace(await getDb(), workspaceId);
  showChanges();
  return {};
}

/** Runs something on the virtual card of this browser. */
async function withCard<T>(work: (cardId: string) => Promise<T>) {
  const workspaceId = await getWorkspaceId();
  if (!workspaceId) return { problem: NO_SESSION };
  const { cardId } = await books.openWorkspace(await getDb(), workspaceId);
  if (!cardId) return { problem: "You have no virtual card yet." };
  try {
    return { value: await work(cardId) };
  } catch (error) {
    if (!(error instanceof VibedError)) throw error;
    console.error(`Virtual card: ${error.code}`);
    return { problem: error.code === "CARD_NOT_FOUND" ? CARD_GONE : NO_ANSWER };
  }
}

export async function setFrozen(frozen: boolean) {
  const db = await getDb();
  const result = await withCard((cardId) => oneAtATime(db, () => setCardFrozen(cardId, frozen === true)));
  // Without a session there is nothing to show again, and the message would be lost.
  if (result.problem !== NO_SESSION) showChanges();
  return { problem: result.problem };
}

export async function showCardDetails() {
  const { value, problem } = await withCard(revealCard);
  if (problem) return { problem };
  return value ? { details: value } : { problem: "Vibed does not show the details of this virtual card here." };
}

const SHOPS = [
  { name: "Web hosting", amount: 2400 },
  { name: "Domain renewal", amount: 1298 },
  { name: "Design software", amount: 1500 },
];

export async function buySomething() {
  const shop = SHOPS[randomInt(SHOPS.length)];
  const db = await getDb();
  const { value, problem } = await withCard((cardId) =>
    oneAtATime(db, () => simulatePurchase(cardId, shop.name, shop.amount)),
  );
  if (problem !== NO_SESSION) showChanges();
  if (!value) return { problem };
  return { text: `${shop.name}, ${usd(shop.amount)}: ${value.declined ?? "Approved"}.` };
}
