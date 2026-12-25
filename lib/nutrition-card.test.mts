import assert from "node:assert/strict";
import test from "node:test";
import { cardData, cardFileName, cardText, fitText, wrapThai, type CardLine } from "./nutrition-card.ts";

const line = (name: string, quantity: number, values: [number | null, number | null, number | null, number | null], unit = "g"): CardLine => ({
  ingredient_name: name, quantity_base: quantity, base_unit_code: unit,
  calories_kcal: values[0], protein_g: values[1], carbohydrate_g: values[2], fat_g: values[3],
});
const width = (text: string, size = 10) => [...text].length * size;

test("the figures are per serving, in whole numbers", () => {
  const result = cardData([line("อกไก่", 300, [330.4, 62, 0, 7.2]), line("ข้าว", 400, [520, 10.8, 114, 1.2])], 2);
  assert.deepEqual(result, { data: { values: { calories_kcal: 425, protein_g: 36, carbohydrate_g: 57, fat_g: 4 }, uncounted: [] } });
});

test("ingredients without all four figures are listed with their quantity per serving", () => {
  const result = cardData([line("อกไก่", 300, [330, 62, 0, 7]), line("น้ำปลา", 20, [null, null, null, null], "ml"), line("งา", 6, [34, 1, 1, null])], 2);
  assert.ok("data" in result);
  assert.deepEqual(result.data.uncounted, [
    { name: "น้ำปลา", quantity: 10, unit: "ml", lacks: ["พลังงาน", "โปรตีน", "คาร์โบไฮเดรต", "ไขมัน"] },
    { name: "งา", quantity: 3, unit: "g", lacks: ["ไขมัน"] },
  ]);
  assert.equal(cardText(result.data),
    "พลังงานประมาณ 182 กิโลแคลอรี · โปรตีน 32 ก. · คาร์บ 1 ก. · ไขมัน 4 ก. ต่อกล่อง (ยังไม่รวมเครื่องปรุงบางอย่าง)");
});

test("there is no card when a figure has no data at all, but a real zero is a figure", () => {
  assert.deepEqual(cardData([line("อกไก่", 100, [110, 23, null, null]), line("เกลือ", 1, [null, null, null, null])], 1), { missing: ["คาร์โบไฮเดรต", "ไขมัน"] });
  assert.ok("data" in cardData([line("อกไก่", 100, [110, 23, 0, 2])], 1));
  assert.ok("missing" in cardData([], 1));
  assert.ok("missing" in cardData([line("อกไก่", 100, [110, 23, 0, 2])], 0));
});

test("Thai text breaks between words and never loses a letter", () => {
  const name = "สลัดกะหล่ำไก่ย่าง น้ำแจ่วมะขาม";
  const lines = wrapThai(name, 150, width);
  assert.ok(lines.length > 1 && lines.every((part) => width(part) <= 150));
  assert.equal(lines.join("").replaceAll(" ", ""), name.replaceAll(" ", ""));
  assert.deepEqual(wrapThai(name, 200, width), ["สลัดกะหล่ำไก่ย่าง", "น้ำแจ่วมะขาม"], "at the space when each part fits");
  // No line starts with a vowel or tone mark that belongs to the letter before it.
  assert.ok(lines.every((part) => !/^[ะ-ฺๅ็-๎]/.test(part)), lines.join("|"));
  assert.ok(wrapThai("Supercalifragilistic", 50, width).every((part) => width(part) <= 50));
});

test("a long name gets smaller letters, and only then is cut", () => {
  const long = "ข้าวผัดพริกแกงไก่ถั่วฝักยาวไข่ดาวเพิ่มอกไก่ย่างพริกไทยดำและผักลวกตามฤดูกาลน้ำจิ้มแจ่ว".slice(0, 80);
  assert.deepEqual(fitText("ข้าวผัดไก่", 900, () => 2, [80, 40], width), { size: 80, lines: ["ข้าวผัดไก่"] });
  const fitted = fitText(long, 900, (size) => (size > 60 ? 2 : 3), [80, 60, 40, 30], width);
  assert.ok(fitted.size < 80 && fitted.lines.length <= 3 && !fitted.lines.at(-1)!.endsWith("…"));
  const cut = fitText(long, 300, () => 2, [30], width);
  assert.equal(cut.lines.length, 2);
  assert.ok(cut.lines[1].endsWith("…") && width(cut.lines[1], 30) <= 300);
});

test("the file name is one Windows accepts", () => {
  assert.equal(cardFileName("เพิ่มไข่ดาว / ไข่ต้ม"), "โภชนาการ เพิ่มไข่ดาว ไข่ต้ม.png");
  assert.equal(cardFileName('ก:ข*ค?"<>|\\\n.'), "โภชนาการ ก ข ค.png");
  assert.ok(cardFileName("ข้าวผัดกุ้ง".repeat(20)).length <= 140);
  assert.equal(cardFileName("///"), "โภชนาการ เมนู.png");
});
