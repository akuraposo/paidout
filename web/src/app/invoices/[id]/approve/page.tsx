import type { Metadata } from "next";
import { ApproveTopUp } from "@/components/approve-top-up";
import { getDecision } from "@/lib/server/views";

export const metadata: Metadata = { title: "Approve top-up" };

export default async function ApprovePage({ params }: PageProps<"/invoices/[id]/approve">) {
  return <ApproveTopUp {...await getDecision((await params).id)} />;
}
