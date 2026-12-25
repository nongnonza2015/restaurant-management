import assert from "node:assert/strict";
import { test } from "node:test";
import { dayDifferences, type SalesDay } from "./sales-day.ts";

const saved: SalesDay = {
  lines: { a: { name: "ข้าวผัดไก่", quantity: "5", price: "80" }, b: { name: "ข้าวผัดกุ้ง", quantity: "", price: "115" } },
  orderCount: "4", shopDiscount: "", payout: "", note: "",
};
const typed = (change: Partial<SalesDay>) => ({ ...structuredClone(saved), ...change });

test("what saving would change is listed with both figures", () => {
  const lines = { a: { name: "ข้าวผัดไก่", quantity: "3", price: "75.5" }, b: { name: "ข้าวผัดกุ้ง", quantity: "2", price: "115" } };
  assert.deepEqual(dayDifferences(saved, typed({ lines, orderCount: "1200", shopDiscount: "10", payout: "0", note: " ฝนตก " })), [
    { label: "ข้าวผัดไก่", saved: "5", typed: "3" },
    { label: "ราคา ข้าวผัดไก่", saved: "80 บาท", typed: "75.5 บาท" },
    { label: "ข้าวผัดกุ้ง", saved: "0", typed: "2" },
    { label: "จำนวนออเดอร์", saved: "4", typed: "1,200" },
    { label: "ส่วนลดที่ร้านออกเอง", saved: "0 บาท", typed: "10 บาท" },
    { label: "ยอดเงินที่ได้รับจริง", saved: "ไม่ได้กรอก", typed: "0 บาท" },
    { label: "หมายเหตุ", saved: "ไม่มี", typed: "ฝนตก" },
  ]);
});

test("the same figures written in another way are no difference", () => {
  const lines = { a: { name: "ข้าวผัดไก่", quantity: "5", price: "80.00" }, b: { name: "ข้าวผัดกุ้ง", quantity: "0", price: "99" } };
  assert.deepEqual(dayDifferences(saved, typed({ lines, shopDiscount: "0", note: " " })), []);
});

test("a dish that only one side has is listed by its name", () => {
  assert.deepEqual(dayDifferences(saved, typed({ lines: { c: { name: "ปิดขายแล้ว", quantity: "1", price: "60" } } })), [
    { label: "ปิดขายแล้ว", saved: "0", typed: "1" }, { label: "ข้าวผัดไก่", saved: "5", typed: "0" },
  ]);
});
