"use client";

import { Page, PageTitle, Wordmark, primaryButton } from "@/components/ui";

/** Shown when a page cannot load, for example because the database does not answer. */
export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <Page narrow>
      <header>
        <Wordmark />
      </header>
      <main className="flex flex-col gap-4">
        <PageTitle narrow>This page could not load</PageTitle>
        <p className="text-muted-ink">Something went wrong on our side. Try again in a moment.</p>
        <button type="button" className={primaryButton} onClick={() => retry()}>
          Try again
        </button>
      </main>
    </Page>
  );
}
