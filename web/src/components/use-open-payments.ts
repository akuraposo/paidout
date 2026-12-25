"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { Invoice } from "@/lib/domain";

/** While the server says there is more to look at. */
const AGAIN_MS = 5000;
/** While clients can still pay. A payment that was just sent is not visible on Solana yet. */
const WAITING_MS = 15_000;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Finds payments of clients who closed the page before it became a receipt, and shows them when they are final. */
export function useOpenPayments(invoices: Invoice[]) {
  const router = useRouter();
  const has = (status: Invoice["status"]) => invoices.some((i) => i.payTo && i.status === status);
  const waiting = has("waiting");
  const active = waiting || has("cancelled");
  useEffect(() => {
    if (!active) return;
    const stop = new AbortController();
    (async () => {
      while (!stop.signal.aborted) {
        let again = true;
        // Nobody sees a hidden page, so it does not ask.
        if (!document.hidden)
          try {
            const response = await fetch("/api/payments/check", { method: "POST", signal: stop.signal });
            if (!response.ok) return; // The next visit tries again.
            const result: { changed: boolean; again: boolean } = await response.json();
            if (stop.signal.aborted) return;
            if (result.changed) router.refresh();
            again = result.again;
          } catch {
            // No connection. Try again, unless the page is gone.
          }
        if (!again && !waiting) return;
        await pause(again ? AGAIN_MS : WAITING_MS);
      }
    })();
    return () => stop.abort();
  }, [active, waiting, router]);
}
