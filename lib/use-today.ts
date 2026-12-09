"use client";

import { useSyncExternalStore } from "react";

const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const subscribe = () => () => {};

/**
 * Today's date in Bangkok as YYYY-MM-DD, or "" while the page is rendered on the server.
 *
 * Reading the clock during render is not allowed under Cache Components, and setting it from an effect
 * (the old way) costs an extra render and trips the lint rule. useSyncExternalStore gives the browser value
 * after hydration without either. Pages that need a default date use `input || today`.
 */
export function useBangkokToday() {
  return useSyncExternalStore(subscribe, () => bangkokDate.format(new Date()), () => "");
}
