import assert from "node:assert/strict";
import test from "node:test";
import { crc32 as zlibCrc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { buildXlsx, columnName, crc32, excelSerial, safeSheetName, workbookParts, type SheetSpec } from "./xlsx.ts";

/** Reads a ZIP back the way a spreadsheet program does: from the central directory, checking every CRC. */
function unzip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  assert.ok(end >= 0, "end of central directory found");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, string>();
  const methods = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50, "central directory entry");
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const skip = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    assert.equal(view.getUint32(local, true), 0x04034b50, `local header of ${name}`);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const body = bytes.subarray(start, start + packedSize);
    const data = method === 8 ? new Uint8Array(inflateRawSync(body)) : body;
    assert.equal(data.length, size, `size of ${name}`);
    assert.equal(zlibCrc32(data), crc, `CRC of ${name}`);
    files.set(name, new TextDecoder().decode(data));
    methods.set(name, method);
    at += 46 + nameLength + skip;
  }
  return { files, methods };
}

const sales: SheetSpec = {
  name: "ยอดขาย",
  columns: [
    { header: "วันที่", kind: "date" },
    { header: "เมนู" },
    { header: "จำนวน", kind: "integer" },
    { header: "ยอดขาย", kind: "money" },
  ],
  rows: [
    ["2026-12-11", "ข้าวกะเพราอกไก่", 3, 165],
    ["2026-12-12", "สลัด & ซุป <ใหม่>", 1, "59.50"],
    { cells: ["", "รวม", 4, 224.5], bold: true },
  ],
};

test("writes every part Excel needs, with one sheet per spec", async () => {
  const { files } = unzip(await buildXlsx([sales, { name: "รายจ่าย", columns: [{ header: "รายการ" }], rows: [] }]));
  assert.deepEqual([...files.keys()], [
    "[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels",
    "xl/styles.xml", "xl/sharedStrings.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml",
  ]);
  const types = files.get("[Content_Types].xml")!;
  assert.match(types, /PartName="\/xl\/worksheets\/sheet2\.xml"/);
  assert.match(types, /spreadsheetml\.sheet\.main\+xml/);
  const workbook = files.get("xl/workbook.xml")!;
  assert.match(workbook, /<sheet name="ยอดขาย" sheetId="1" r:id="rId1"\/>/);
  assert.match(workbook, /<sheet name="รายจ่าย" sheetId="2" r:id="rId2"\/>/);
  assert.match(files.get("xl/_rels/workbook.xml.rels")!, /Id="rId3"[^>]*styles/);
  for (const xml of files.values()) assert.ok(xml.startsWith("<?xml"), "every part is an XML document");
});

test("text goes to the shared strings, escaped, and a formula-looking value stays text", async () => {
  const sheet: SheetSpec = { name: "x", columns: [{ header: "ข้อความ" }], rows: [["=SUM(A1:A9)"], ["+66 81 234 5678"]] };
  const { files } = unzip(await buildXlsx([sales, sheet]));
  const strings = files.get("xl/sharedStrings.xml")!;
  assert.match(strings, /<t xml:space="preserve">สลัด &amp; ซุป &lt;ใหม่&gt;<\/t>/);
  assert.match(strings, />=SUM\(A1:A9\)</);
  const xml = files.get("xl/worksheets/sheet2.xml")!;
  assert.doesNotMatch(xml, /<f>/);
  assert.match(xml, /<c r="A2" t="s"><v>\d+<\/v><\/c>/);
});

test("dates, money and counts are real numbers with formats; numeric text is read as a number", async () => {
  const { files } = unzip(await buildXlsx([sales]));
  const xml = files.get("xl/worksheets/sheet1.xml")!;
  // 2026-12-11 is serial 46367 (2024-01-01 is 45292).
  assert.match(xml, /<c r="A2" s="\d+"><v>46367<\/v><\/c>/);
  assert.match(xml, /<c r="C2" s="\d+"><v>3<\/v><\/c>/);
  assert.match(xml, /<c r="D2" s="\d+"><v>165<\/v><\/c>/);
  assert.match(xml, /<c r="D3" s="\d+"><v>59\.5<\/v><\/c>/, "the string \"59.50\" becomes the number 59.5");
  const styles = files.get("xl/styles.xml")!;
  assert.match(styles, /formatCode="yyyy-mm-dd"/);
  assert.match(styles, /<xf numFmtId="4" fontId="0"/, "money uses #,##0.00");
  assert.match(styles, /<xf numFmtId="3" fontId="0"/, "counts use #,##0");
});

test("a bold row, the frozen header and the filter", async () => {
  const { files } = unzip(await buildXlsx([sales]));
  const xml = files.get("xl/worksheets/sheet1.xml")!;
  assert.match(xml, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
  assert.match(xml, /<autoFilter ref="A1:D4"\/>/);
  assert.match(xml, /<dimension ref="A1:D4"\/>/);
  assert.doesNotMatch(xml, /<c r="A4"/, "an empty value writes no cell");
  const styles = files.get("xl/styles.xml")!;
  assert.match(styles, /<xf numFmtId="4" fontId="1"/, "the total line is bold money");
  assert.match(files.get("xl/workbook.xml")!, /_xlnm\._FilterDatabase" localSheetId="0" hidden="1">'ยอดขาย'!\$A\$1:\$D\$4</);
});

test("column widths fit the longest value, counting Thai marks as zero width", () => {
  const xml = workbookParts([{
    name: "w",
    columns: [{ header: "ก" }, { header: "x", width: 33 }],
    rows: [["น้ำมันพืช"], ["a".repeat(500)]],
  }]).find((part) => part.name === "xl/worksheets/sheet1.xml")!.xml;
  assert.match(xml, /<col min="1" max="1" width="60" customWidth="1"\/>/, "capped at 60");
  assert.match(xml, /<col min="2" max="2" width="33" customWidth="1"\/>/, "an explicit width wins");
});

test("float noise is dropped, invalid XML characters are removed, cells override their column", async () => {
  const { files } = unzip(await buildXlsx([{
    name: "n",
    columns: [{ header: "a" }, { header: "b", kind: "money" }],
    rows: [[0.1 + 0.2, "not a number"], ["bad\u0001char￿", { value: "2026-01-31", kind: "date" }]],
  }]));
  const xml = files.get("xl/worksheets/sheet1.xml")!;
  assert.match(xml, /<c r="A2"><v>0\.3<\/v><\/c>/);
  assert.match(xml, /<c r="B2" t="s">/, "text in a money column is kept as text");
  assert.match(xml, /<c r="B3" s="\d+"><v>46053<\/v><\/c>/);
  assert.match(files.get("xl/sharedStrings.xml")!, />badchar</);
});

test("compressed output inflates back to exactly the same parts", async () => {
  const deflateRaw = (data: Uint8Array) => new Uint8Array(deflateRawSync(data));
  const plain = unzip(await buildXlsx([sales]));
  const packedBytes = await buildXlsx([sales], { deflateRaw });
  const packed = unzip(packedBytes);
  assert.deepEqual([...packed.files], [...plain.files]);
  assert.equal(packed.methods.get("xl/worksheets/sheet1.xml"), 8);
  assert.ok(packedBytes.length < (await buildXlsx([sales])).length);
});

test("the same input always gives the same bytes", async () => {
  assert.deepEqual(await buildXlsx([sales]), await buildXlsx([sales]));
});

test("sheet names follow Excel's rules", () => {
  const taken = new Set<string>();
  assert.equal(safeSheetName("ยอดขาย/รายวัน: ธ.ค.", taken), "ยอดขาย รายวัน ธ.ค.");
  assert.equal(safeSheetName("ยอดขาย/รายวัน: ธ.ค.", taken), "ยอดขาย รายวัน ธ.ค. (2)");
  assert.equal(safeSheetName("'quoted'", taken), "quoted");
  assert.equal(safeSheetName("   ", taken), "Sheet");
  assert.equal(safeSheetName("history", taken), "history_");
  const long = safeSheetName("ก".repeat(40), taken);
  assert.equal(Array.from(long).length, 31);
  assert.equal(Array.from(safeSheetName("ก".repeat(40), taken)).length, 31, "a de-duplicated name still fits 31");
});

test("column letters and date serials", () => {
  assert.deepEqual([0, 25, 26, 701, 702].map(columnName), ["A", "Z", "AA", "ZZ", "AAA"]);
  assert.equal(excelSerial("2024-01-01", false), 45292);
  assert.equal(excelSerial("2026-02-30", false), null);
  assert.equal(excelSerial("2026-12-11 14:30", false), null, "a date column takes dates only");
  assert.equal(excelSerial("2026-12-11 18:00", true), 46367.75);
  assert.equal(excelSerial("2026-12-11", true), 46367);
});

test("crc32 matches zlib, and a workbook needs a sheet", async () => {
  const data = new TextEncoder().encode("ลับแล lablarr ".repeat(100));
  assert.equal(crc32(data), zlibCrc32(data));
  await assert.rejects(() => buildXlsx([]), /at least one sheet/);
});
