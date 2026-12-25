"use client";

import { useEffect } from "react";
import { checkTopUp } from "@/app/actions";

const CHECK_EVERY_MS = 3000;

/** Keeps a processing top-up moving and the page up to date. Does nothing without an id. */
export function useTopUpCheck(id?: string) {
  useEffect(() => {
    if (!id) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    // The next check starts after the last one ended, so slow answers never pile up.
    const plan = () => {
      timer = setTimeout(async () => {
        await checkTopUp(id).catch(() => {}); // A failed check is fine, the next one tries again.
        if (!stopped) plan();
      }, CHECK_EVERY_MS);
    };
    plan();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id]);
}
