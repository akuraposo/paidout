"use client";

import { useState, useTransition } from "react";

/** Runs a server action, and keeps track of waiting and problems. */
export function useAction() {
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState("");

  function run(work: () => Promise<{ problem?: string } | void>) {
    startTransition(async () => {
      setProblem("");
      try {
        const result = await work();
        if (result?.problem) setProblem(result.problem);
      } catch {
        setProblem("That did not work. Check your connection and try again.");
      }
    });
  }

  return { pending, problem, run };
}
