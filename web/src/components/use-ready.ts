"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/** False while the server HTML is shown, true once the browser and its time zone can be used. */
export function useReady() {
  return useSyncExternalStore(never, () => true, () => false);
}
