"use client";

import { useState, useSyncExternalStore } from "react";

const bangkokDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" });
const bangkokTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Calls back when a minute begins and when the tab is shown again: days and delivery slots end on the minute. */
function everyMinute(onChange: () => void) {
  let timer = 0;
  const wait = () => {
    timer = window.setTimeout(() => { onChange(); wait(); }, 60_000 - Date.now() % 60_000);
  };
  wait();
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
}

/**
 * Today's date in Bangkok as YYYY-MM-DD, or "" while the page is rendered on the server. Moves on at midnight while
 * the page stays open; a form whose default date must not move uses useOpeningDay().
 *
 * Reading the clock during render is not allowed under Cache Components, and setting it from an effect
 * (the old way) costs an extra render and trips the lint rule. useSyncExternalStore gives the browser value
 * after hydration without either. Pages that need a default date use `input || today`.
 */
export function useBangkokToday() {
  return useSyncExternalStore(everyMinute, () => bangkokDate.format(new Date()), () => "");
}

/**
 * The day the page was opened, or "" on the server. The default date of a form: figures typed before midnight belong
 * to that day, also when they are saved after it.
 */
export function useOpeningDay() {
  const today = useBangkokToday();
  const [openedOn, setOpenedOn] = useState("");
  if (today && !openedOn) setOpenedOn(today); // once; React allows this during render
  return openedOn;
}

/** The time in Bangkok as HH:MM, kept current while the page is open, or "" on the server. */
export function useBangkokTime() {
  return useSyncExternalStore(everyMinute, () => bangkokTime.format(new Date()), () => "");
}
