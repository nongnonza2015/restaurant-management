import assert from "node:assert/strict";
import test from "node:test";
import { overlappingBatches, restOfTransfer, typedDays } from "./payouts.ts";

const day = (date: number, payout: number, gross = 1000, channel = "lineman") =>
  ({ channel, sale_date: `2026-12-0${date}`, gross_amount: gross, payout_amount: payout });

test("a transfer that also pays for a typed day is not counted twice", () => {
  const typed = typedDays([day(3, 679), day(4, 0, 0), day(3, 500, 900, "grab"), day(9, 100)], "lineman", "2026-12-01", "2026-12-07");
  assert.deepEqual(typed.map((row) => row.payout_amount), [679]);
  const rest = restOfTransfer(4753, typed);
  assert.equal(rest, 4074);
  assert.equal(rest + 679, 4753, "the week adds up to the transfer, not to 5,432");
  assert.equal(restOfTransfer(0.3, [{ payout_amount: 0.1 }]), 0.2);
});

test("a period that touches a recorded transfer of the same app is found", () => {
  const batches = [
    { channel: "lineman", period_start: "2026-12-01", period_end: "2026-12-07" },
    { channel: "grab", period_start: "2026-12-01", period_end: "2026-12-31" },
  ];
  assert.equal(overlappingBatches(batches, "lineman", "2026-12-07", "2026-12-13").length, 1);
  assert.equal(overlappingBatches(batches, "lineman", "2026-12-08", "2026-12-14").length, 0);
});
