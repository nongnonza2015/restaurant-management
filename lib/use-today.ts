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

const bangkokTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const everyHalfMinute = (onChange: () => void) => {
  const timer = window.setInterval(onChange, 30_000);
  return () => window.clearInterval(timer);
};

/** The time in Bangkok as HH:MM, kept current while the page is open, or "" on the server. */
export function useBangkokTime() {
  return useSyncExternalStore(everyHalfMinute, () => bangkokTime.format(new Date()), () => "");
}
