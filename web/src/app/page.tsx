import type { Metadata } from "next";
import { Suspense } from "react";
import { Dashboard } from "@/components/dashboard";
import { Page, PageTitle, Wordmark } from "@/components/ui";
import { getDashboard } from "@/lib/server/views";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <Suspense fallback={<Loading />}>
      <LoadedDashboard />
    </Suspense>
  );
}

async function LoadedDashboard() {
  return <Dashboard {...await getDashboard()} />;
}

/** The balance comes from Vibed, which can take a few seconds. */
function Loading() {
  return (
    <Page>
      <header>
        <Wordmark />
      </header>
      <main className="flex flex-col gap-4">
        <PageTitle>Dashboard</PageTitle>
        <p role="status" className="text-muted-ink">
          Loading your balances…
        </p>
      </main>
    </Page>
  );
}
