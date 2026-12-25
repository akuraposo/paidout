"use client";

import { useEffect, useState } from "react";

const SHOWN_FOR_MS = 5000;

/** A short message that goes away by itself. Problems stay until the next message. */
export function useNotice() {
  const [notice, setNotice] = useState({ text: "", stay: false });

  useEffect(() => {
    if (!notice.text || notice.stay) return;
    const timer = setTimeout(() => setNotice({ text: "", stay: false }), SHOWN_FOR_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  return {
    text: notice.text,
    show: (text: string) => setNotice({ text, stay: false }),
    showProblem: (text: string) => setNotice({ text, stay: true }),
    clear: () => setNotice({ text: "", stay: false }),
  };
}
