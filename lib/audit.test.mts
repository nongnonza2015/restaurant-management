import assert from "node:assert/strict";
import test from "node:test";
import { auditRecipeId, describeActor, formatAuditLabel, formatAuditValue, summarizeChanges } from "./audit.ts";

test("an UPDATE shows each changed column as before -> after, in Thai", () => {
  const changes = summarizeChanges({
    action: "UPDATE",
    old_data: { gp_percent: "30.00", net_received: "70.00" },
    new_data: { gp_percent: "35.00", net_received: "65.00" },
  });
  assert.deepEqual(changes, [
    { column: "GP %", from: "30%", to: "35%" },
    { column: "ยอดรับ", from: "฿70.00", to: "฿65.00" },
  ]);
});

test("an INSERT lists the meaningful columns and hides bookkeeping ones", () => {
  const changes = summarizeChanges({
    action: "INSERT",
    old_data: null,
    new_data: { id: "x", organization_id: "o", created_by: "u", created_at: "t", channel: "walkin", amount: 120 },
  });
  assert.deepEqual(changes, [
    { column: "ช่องทาง", from: null, to: "หน้าร้าน / ขายตรง" },
    { column: "จำนวนเงิน", from: null, to: "฿120.00" },
  ]);
});

test("a DELETE keeps the old values so the owner can see what was removed", () => {
  const changes = summarizeChanges({ action: "DELETE", old_data: { description: "ค่าเช่า", category: "rent" }, new_data: null });
  assert.deepEqual(changes, [
    { column: "รายการ", from: "ค่าเช่า", to: null },
    { column: "หมวด", from: "ค่าเช่าที่", to: null },
  ]);
});

test("unchanged values are dropped and the list is capped", () => {
  const same = summarizeChanges({ action: "UPDATE", old_data: { note: "a" }, new_data: { note: "a" } });
  assert.equal(same.length, 0);
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`c${i}`, i]));
  assert.equal(summarizeChanges({ action: "INSERT", old_data: null, new_data: many }, 5).length, 5);
});

test("values and actors are formatted for people", () => {
  assert.equal(formatAuditValue("has_missing_cost", true), "ใช่");
  assert.equal(formatAuditValue("note", ""), null);
  assert.equal(describeActor(null, "me"), "ระบบ");
  assert.equal(describeActor("me", "me"), "คุณ");
  assert.equal(describeActor("1234-abcd", "me"), "ผู้ใช้ ····abcd");
});

test("money, dates and labels are readable", () => {
  assert.equal(formatAuditValue("gross_amount", 2705), "฿2,705.00");
  assert.equal(formatAuditValue("expense_date", "2026-12-06"), "6 ธ.ค. 2569");
  assert.equal(formatAuditLabel("grab · 2026-11-17"), "Grab Food · 17 พ.ย. 2569");
  assert.equal(formatAuditLabel(null), null);
});

test("a changed price can be traced to its menu", () => {
  const price = { table_name: "channel_menu_prices", old_data: { price: 80 }, new_data: { price: 89 }, row_key: "grab/menu-1" };
  assert.equal(auditRecipeId(price), "menu-1");
  const promo = { table_name: "menu_price_promotions", old_data: { price: 80 }, new_data: { price: 89 }, row_key: "promo-1" };
  assert.equal(auditRecipeId(promo), null);
  assert.equal(auditRecipeId(promo, new Map([["promo-1", "menu-2"]])), "menu-2");
  assert.equal(auditRecipeId({ ...promo, new_data: { recipe_id: "menu-3" } }), "menu-3");
  assert.equal(auditRecipeId({ ...price, table_name: "expenses" }), null);
});
