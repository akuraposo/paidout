import "server-only";
import { connection } from "next/server";
import { isId, type VirtualCard } from "../domain";
import { findInvoice, findPublicInvoice, listInvoices, openWorkspace, rememberCard } from "./books";
import type { Workspace } from "./books";
import { getDb } from "./db";
import { getWorkspaceId } from "./session";
import { getCard, getPrices, getTransactions } from "./vibed";

/** What each page may show. Only plain data the browser is allowed to see leaves this file. */

/** Waits for a real visitor, so a build never opens the database. */
async function openBooks() {
  await connection();
  return getDb();
}

async function currentWorkspace() {
  const id = await getWorkspaceId();
  if (!id) throw new Error("No session cookie. src/proxy.ts should have set one.");
  return openWorkspace(await openBooks(), id);
}

async function readCard({ id, cardId, last4, cardBalance, frozen }: Workspace) {
  if (!cardId) return { card: null, activity: null };
  const [live, activity] = await Promise.allSettled([getCard(cardId), getTransactions(cardId)]);
  if (live.status === "fulfilled") await rememberCard(await openBooks(), id, cardId, live.value);
  const known = live.status === "fulfilled" ? live.value : { last4, balance: cardBalance, frozen };
  return {
    card: { ...known, stale: live.status === "rejected" } satisfies VirtualCard as VirtualCard,
    // null when Vibed did not answer, which is not the same as no activity.
    activity: activity.status === "fulfilled" ? activity.value : null,
  };
}

export async function getDashboard() {
  const db = await openBooks();
  const workspace = await currentWorkspace();
  const [invoices, { card, activity }, prices] = await Promise.all([
    listInvoices(db, workspace.id),
    readCard(workspace),
    getPrices(),
  ]);
  return { wallet: workspace.wallet, card, activity, invoices, prices };
}

export type DashboardView = Awaited<ReturnType<typeof getDashboard>>;

export async function getNewInvoice(draftId: string | null) {
  const [workspace, prices] = await Promise.all([currentWorkspace(), getPrices()]);
  const found = isId(draftId) ? await findInvoice(await openBooks(), workspace.id, draftId) : null;
  return {
    hasCard: workspace.cardId !== null,
    prices,
    last: { payTo: workspace.payTo, senderName: workspace.senderName, senderEmail: workspace.senderEmail },
    draft: found?.status === "draft" ? found : null,
  };
}

export async function getDecision(id: string) {
  const [workspace, prices] = await Promise.all([currentWorkspace(), getPrices()]);
  const invoice = isId(id) ? await findInvoice(await openBooks(), workspace.id, id) : null;
  return {
    invoice: invoice?.status === "draft" ? null : invoice,
    wallet: workspace.wallet,
    hasCard: workspace.cardId !== null,
    frozen: workspace.frozen,
    prices,
  };
}

export type DecisionView = Awaited<ReturnType<typeof getDecision>>;

export async function getPayPage(id: string) {
  const found = isId(id) ? await findPublicInvoice(await openBooks(), id) : null;
  if (!found) return null;
  // The workspace id itself must never reach the client.
  return { invoice: found.invoice, isOwner: found.workspaceId === (await getWorkspaceId()) };
}
