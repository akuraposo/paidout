import type { Metadata } from "next";
import { NewInvoice } from "@/components/new-invoice";
import { getNewInvoice } from "@/lib/server/views";

export const metadata: Metadata = { title: "New invoice" };

export default async function NewInvoicePage({ searchParams }: PageProps<"/invoices/new">) {
  const { draft } = await searchParams;
  const view = await getNewInvoice(typeof draft === "string" ? draft : null);
  return <NewInvoice {...view} missingDraft={draft !== undefined && !view.draft} />;
}
