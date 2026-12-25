import type { Metadata } from "next";
import { PayInvoice } from "@/components/pay-invoice";
import { getPayPage } from "@/lib/server/views";

export const metadata: Metadata = { title: "Pay invoice", robots: { index: false } };

export default async function PayPage({ params }: PageProps<"/pay/[id]">) {
  const view = await getPayPage((await params).id);
  return <PayInvoice invoice={view?.invoice ?? null} isOwner={view?.isOwner ?? false} />;
}
