// Minimal Excel (.xlsx) writer with no dependencies and no imports, so `npm run test:unit` runs it in plain
// Node and the browser does not download a spreadsheet library (the npm `xlsx` package fails `npm audit`).
//
// It writes what the app needs to hand data on: several sheets, a bold header row that stays visible while
// scrolling, a filter on every column, money / integer / date formats, column widths that fit Thai text, and
// bold total lines. Formulas, merged cells and pictures are out of scope on purpose.
//
// An .xlsx file is a ZIP archive of XML parts (Office Open XML). Text goes into the shared string table, so a
// value such as "=1+1" stays text: there is no CSV-style formula injection to guard against.

export type CellKind = "text" | "money" | "integer" | "number" | "date" | "datetime";
export type CellValue = string | number | boolean | null | undefined;
/** A plain value, or one that overrides its column's kind / weight (e.g. a money figure in a label–value list). */
export type Cell = CellValue | { value: CellValue; kind?: CellKind; bold?: boolean };
/**
 * `kind` decides how plain values in the column are written:
 * text = as typed (also for codes such as "00123"), money = #,##0.00, integer = #,##0, number = as is,
 * date = "YYYY-MM-DD" shown as a real date, datetime = "YYYY-MM-DD HH:mm[:ss]" in local time.
 */
export type Column = { header: string; kind?: CellKind; width?: number };
export type Row = Cell[] | { cells: Cell[]; bold?: boolean };
export type SheetSpec = { name: string; columns: Column[]; rows: Row[] };
/** Raw DEFLATE without a zlib header: CompressionStream("deflate-raw") in browsers, zlib.deflateRawSync in Node. */
export type DeflateRaw = (data: Uint8Array<ArrayBuffer>) => Uint8Array | Promise<Uint8Array>;

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const MAX_ROWS = 1_048_576;
const MAX_COLUMNS = 16_384;
const MAX_CELL_TEXT = 32_767;
const MIN_WIDTH = 6;
const MAX_WIDTH = 60;

// Characters XML 1.0 cannot carry (control codes, lone surrogates, U+FFFE/FFFF). Excel refuses a file that has them.
const INVALID_XML = /[^\u0009\u000A\u000D -퟿-�\u{10000}-\u{10FFFF}]/gu;

function cleanText(text: string) {
  const clean = text.replace(INVALID_XML, "");
  return clean.length > MAX_CELL_TEXT ? clean.slice(0, MAX_CELL_TEXT) : clean;
}

function escapeXml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 0 → "A", 25 → "Z", 26 → "AA". */
export function columnName(index: number) {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const rest = (n - 1) % 26;
    name = String.fromCharCode(65 + rest) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** Excel's own rules: at most 31 characters, none of \ / ? * [ ] :, not blank, no quote at either end, unique. */
export function safeSheetName(name: string, taken: Set<string>) {
  let base = cleanText(name).replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").trim().replace(/^'+|'+$/g, "").trim();
  if (!base || base.toLowerCase() === "history") base = base ? `${base}_` : "Sheet"; // "History" is reserved
  const cut = (text: string, max: number) => Array.from(text).slice(0, max).join("");
  let candidate = cut(base, 31);
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    const suffix = ` (${n})`;
    candidate = cut(base, 31 - suffix.length) + suffix;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

// Days since 1899-12-30, Excel's (1900 date system) day zero.
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/** Excel serial number of a local date / date-time string, or null when it is not one. */
export function excelSerial(text: string, withTime: boolean) {
  const match = (withTime ? DATE_TIME : DATE_ONLY).exec(text.trim());
  if (!match) return null;
  const [year, month, day, hour = 0, minute = 0, second = 0] = match.slice(1).map((part) => Number(part ?? 0));
  const time = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(time);
  if (year < 1900 || check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day
    || hour > 23 || minute > 59 || second > 59) return null;
  return (time - EXCEL_EPOCH) / 86_400_000;
}

const NUMERIC = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

function toNumber(value: CellValue) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && NUMERIC.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Shortest text for a number that Excel reads back exactly; drops float noise past 15 digits (0.1 + 0.2). */
function numberText(value: number) {
  const normalised = Number(value.toPrecision(15));
  return String(Object.is(normalised, -0) ? 0 : normalised);
}

// Rough display width in Excel "characters". Thai vowel and tone marks sit above or below a letter and take no
// room; wide (CJK) characters take two.
function textWidth(text: string) {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code === 0x0e31 || (code >= 0x0e34 && code <= 0x0e3a) || (code >= 0x0e47 && code <= 0x0e4e)) continue;
    if (code >= 0x0e00 && code <= 0x0e7f) width += 1.15;
    else if (code >= 0x2e80) width += 2;
    else width += 1;
  }
  return width;
}

function numberWidth(value: number, kind: CellKind) {
  if (kind === "date") return 10;
  if (kind === "datetime") return 16;
  const fixed = kind === "money" ? Math.abs(value).toFixed(2) : kind === "integer" ? Math.abs(Math.round(value)).toString() : numberText(Math.abs(value));
  const digits = fixed.split(".")[0].length;
  const commas = kind === "money" || kind === "integer" ? Math.floor((digits - 1) / 3) : 0;
  return fixed.length + commas + (value < 0 ? 1 : 0);
}

// Built-in number formats 3 (#,##0) and 4 (#,##0.00); 164+ are declared in styles.xml.
const NUMBER_FORMAT: Record<CellKind, number> = { text: 0, money: 4, integer: 3, number: 0, date: 164, datetime: 165 };
const CUSTOM_FORMATS = [
  { id: 164, code: "yyyy-mm-dd" },
  { id: 165, code: "yyyy-mm-dd hh:mm" },
];

class Styles {
  private readonly keys: string[] = ["0|0|0"]; // cellXfs[0] is the default style
  id(numberFormat: number, bold: boolean, header = false) {
    const key = `${numberFormat}|${bold ? 1 : 0}|${header ? 1 : 0}`;
    let index = this.keys.indexOf(key);
    if (index < 0) index = this.keys.push(key) - 1;
    return index;
  }
  xml() {
    const xfs = this.keys.map((key) => {
      const [format, bold, header] = key.split("|").map(Number);
      const font = bold || header ? 1 : 0;
      const fill = header ? 2 : 0;
      const border = header ? 1 : 0;
      return `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"`
        + (format ? ' applyNumberFormat="1"' : "") + (font ? ' applyFont="1"' : "")
        + (fill ? ' applyFill="1"' : "") + (border ? ' applyBorder="1"' : "")
        + (header ? ' applyAlignment="1"><alignment vertical="center"/></xf>' : "/>");
    });
    return xmlHeader
      + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + `<numFmts count="${CUSTOM_FORMATS.length}">`
      + CUSTOM_FORMATS.map((f) => `<numFmt numFmtId="${f.id}" formatCode="${escapeXml(f.code)}"/>`).join("")
      + "</numFmts>"
      + '<fonts count="2"><font><sz val="11"/><name val="Tahoma"/><family val="2"/></font>'
      + '<font><b/><sz val="11"/><name val="Tahoma"/><family val="2"/></font></fonts>'
      + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
      + '<fill><patternFill patternType="solid"><fgColor rgb="FFE8F2E6"/><bgColor indexed="64"/></patternFill></fill></fills>'
      + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>'
      + '<border><left/><right/><top/><bottom style="thin"><color rgb="FFB9CDB4"/></bottom><diagonal/></border></borders>'
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>`
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
      + "</styleSheet>";
  }
}

class SharedStrings {
  private readonly index = new Map<string, number>();
  private readonly list: string[] = [];
  count = 0;
  id(text: string) {
    this.count++;
    let id = this.index.get(text);
    if (id === undefined) {
      id = this.list.push(text) - 1;
      this.index.set(text, id);
    }
    return id;
  }
  xml() {
    return xmlHeader
      + `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.count}" uniqueCount="${this.list.length}">`
      + this.list.map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`).join("")
      + "</sst>";
  }
}

const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function isCellObject(cell: Cell): cell is { value: CellValue; kind?: CellKind; bold?: boolean } {
  return typeof cell === "object" && cell !== null;
}

function sheetXml(sheet: SheetSpec, selected: boolean, styles: Styles, strings: SharedStrings) {
  const columnCount = sheet.columns.length;
  if (columnCount > MAX_COLUMNS) throw new Error(`Sheet "${sheet.name}" has too many columns.`);
  if (sheet.rows.length + 1 > MAX_ROWS) throw new Error(`Sheet "${sheet.name}" has too many rows.`);

  const widths = sheet.columns.map((column) => textWidth(column.header) * 1.1);
  const rowsXml: string[] = [];

  const header = sheet.columns.map((column, c) => {
    const id = strings.id(cleanText(column.header));
    return `<c r="${columnName(c)}1" t="s" s="${styles.id(0, true, true)}"><v>${id}</v></c>`;
  });
  rowsXml.push(`<row r="1">${header.join("")}</row>`);

  sheet.rows.forEach((row, r) => {
    const cells = Array.isArray(row) ? row : row.cells;
    const rowBold = !Array.isArray(row) && Boolean(row.bold);
    const rowNumber = r + 2;
    const parts: string[] = [];
    cells.forEach((cell, c) => {
      if (c >= MAX_COLUMNS) return;
      const { value, kind: ownKind, bold: ownBold } = isCellObject(cell) ? cell : { value: cell, kind: undefined, bold: undefined };
      if (value === null || value === undefined || value === "") return;
      const column = sheet.columns[c];
      const kind: CellKind = ownKind ?? column?.kind ?? (typeof value === "number" ? "number" : "text");
      const bold = ownBold ?? rowBold;
      const ref = `${columnName(c)}${rowNumber}`;
      let xml: string | null = null;
      let width = 0;

      if (typeof value === "boolean" && kind !== "text") {
        xml = `<c r="${ref}" t="b"${bold ? ` s="${styles.id(0, true)}"` : ""}><v>${value ? 1 : 0}</v></c>`;
        width = 5;
      } else if (kind === "money" || kind === "integer" || kind === "number") {
        const number = toNumber(value);
        if (number !== null) {
          const style = styles.id(NUMBER_FORMAT[kind], bold);
          xml = `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${numberText(number)}</v></c>`;
          width = numberWidth(number, kind);
        }
      } else if (kind === "date" || kind === "datetime") {
        const serial = typeof value === "number" ? (Number.isFinite(value) ? value : null) : typeof value === "string" ? excelSerial(value, kind === "datetime") : null;
        if (serial !== null) {
          xml = `<c r="${ref}" s="${styles.id(NUMBER_FORMAT[kind], bold)}"><v>${numberText(serial)}</v></c>`;
          width = numberWidth(serial, kind);
        }
      }

      if (xml === null) {
        // Text, or a value that did not fit its column's kind: keep it readable rather than drop it.
        const text = cleanText(String(value));
        if (!text) return;
        const style = styles.id(0, bold);
        xml = `<c r="${ref}" t="s"${style ? ` s="${style}"` : ""}><v>${strings.id(text)}</v></c>`;
        width = Math.max(...text.split("\n").map(textWidth));
      }

      parts.push(xml);
      if (c < columnCount) widths[c] = Math.max(widths[c], width);
    });
    if (parts.length) rowsXml.push(`<row r="${rowNumber}">${parts.join("")}</row>`);
  });

  const lastColumn = columnName(Math.max(columnCount, 1) - 1);
  const lastRow = sheet.rows.length + 1;
  const cols = sheet.columns.map((column, c) => {
    const width = column.width ?? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.ceil(widths[c] + 2)));
    return `<col min="${c + 1}" max="${c + 1}" width="${width}" customWidth="1"/>`;
  }).join("");

  return xmlHeader
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
    + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<dimension ref="A1:${lastColumn}${lastRow}"/>`
    + `<sheetViews><sheetView workbookViewId="0"${selected ? ' tabSelected="1"' : ""}>`
    + '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    + '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>'
    + '<sheetFormatPr defaultRowHeight="15"/>'
    + (cols ? `<cols>${cols}</cols>` : "")
    + `<sheetData>${rowsXml.join("")}</sheetData>`
    + (columnCount ? `<autoFilter ref="A1:${lastColumn}${lastRow}"/>` : "")
    + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
    + "</worksheet>";
}

/** The parts of the workbook, by path inside the ZIP. Exposed for tests. */
export function workbookParts(sheets: SheetSpec[]) {
  if (!sheets.length) throw new Error("A workbook needs at least one sheet.");
  const styles = new Styles();
  const strings = new SharedStrings();
  const taken = new Set<string>();
  const names = sheets.map((sheet) => safeSheetName(sheet.name, taken));
  const sheetFiles = sheets.map((sheet, i) => sheetXml(sheet, i === 0, styles, strings));

  const filters = sheets.map((sheet, i) => {
    if (!sheet.columns.length) return "";
    const range = `$A$1:$${columnName(sheet.columns.length - 1)}$${sheet.rows.length + 1}`;
    return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">`
      + `${escapeXml(`'${names[i].replace(/'/g, "''")}'!${range}`)}</definedName>`;
  }).join("");

  const workbook = xmlHeader
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
    + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<bookViews><workbookView activeTab="0"/></bookViews><sheets>'
    + names.map((name, i) => `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")
    + "</sheets>"
    + (filters ? `<definedNames>${filters}</definedNames>` : "")
    + "</workbook>";

  const relationship = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const workbookRels = xmlHeader
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${relationship}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")
    + `<Relationship Id="rId${sheets.length + 1}" Type="${relationship}/styles" Target="styles.xml"/>`
    + `<Relationship Id="rId${sheets.length + 2}" Type="${relationship}/sharedStrings" Target="sharedStrings.xml"/>`
    + "</Relationships>";

  const contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const contentTypes = xmlHeader
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + `<Override PartName="/xl/workbook.xml" ContentType="${contentType}.sheet.main+xml"/>`
    + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${contentType}.worksheet+xml"/>`).join("")
    + `<Override PartName="/xl/styles.xml" ContentType="${contentType}.styles+xml"/>`
    + `<Override PartName="/xl/sharedStrings.xml" ContentType="${contentType}.sharedStrings+xml"/>`
    + "</Types>";

  const rootRels = xmlHeader
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + `<Relationship Id="rId1" Type="${relationship}/officeDocument" Target="xl/workbook.xml"/>`
    + "</Relationships>";

  // [Content_Types].xml first: some readers look for it at the start of the archive.
  return [
    { name: "[Content_Types].xml", xml: contentTypes },
    { name: "_rels/.rels", xml: rootRels },
    { name: "xl/workbook.xml", xml: workbook },
    { name: "xl/_rels/workbook.xml.rels", xml: workbookRels },
    { name: "xl/styles.xml", xml: styles.xml() },
    { name: "xl/sharedStrings.xml", xml: strings.xml() },
    ...sheetFiles.map((xml, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, xml })),
  ];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A ZIP archive. Entries are deflated when a compressor is given and it helps, otherwise stored. */
export async function zip(files: { name: string; data: Uint8Array<ArrayBuffer> }[], deflateRaw?: DeflateRaw) {
  const encoder = new TextEncoder();
  const entries: { name: Uint8Array; body: Uint8Array; method: number; crc: number; size: number; offset: number }[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    let body: Uint8Array = file.data;
    let method = 0;
    if (deflateRaw && file.data.length > 0) {
      const packed = await deflateRaw(file.data);
      if (packed.length < file.data.length) {
        body = packed;
        method = 8;
      }
    }
    entries.push({ name, body, method, crc: crc32(file.data), size: file.data.length, offset });
    offset += 30 + name.length + body.length;
  }
  const directorySize = entries.reduce((sum, entry) => sum + 46 + entry.name.length, 0);
  const out = new Uint8Array(offset + directorySize + 22);
  const view = new DataView(out.buffer);
  const DOS_DATE = 0x21; // 1980-01-01: a fixed stamp keeps the output the same for the same input

  let at = 0;
  for (const entry of entries) {
    view.setUint32(at, 0x04034b50, true);
    view.setUint16(at + 4, entry.method ? 20 : 10, true);
    view.setUint16(at + 6, 0, true);
    view.setUint16(at + 8, entry.method, true);
    view.setUint16(at + 10, 0, true);
    view.setUint16(at + 12, DOS_DATE, true);
    view.setUint32(at + 14, entry.crc, true);
    view.setUint32(at + 18, entry.body.length, true);
    view.setUint32(at + 22, entry.size, true);
    view.setUint16(at + 26, entry.name.length, true);
    view.setUint16(at + 28, 0, true);
    out.set(entry.name, at + 30);
    out.set(entry.body, at + 30 + entry.name.length);
    at += 30 + entry.name.length + entry.body.length;
  }
  const directoryStart = at;
  for (const entry of entries) {
    view.setUint32(at, 0x02014b50, true);
    view.setUint16(at + 4, 20, true);
    view.setUint16(at + 6, entry.method ? 20 : 10, true);
    view.setUint16(at + 8, 0, true);
    view.setUint16(at + 10, entry.method, true);
    view.setUint16(at + 12, 0, true);
    view.setUint16(at + 14, DOS_DATE, true);
    view.setUint32(at + 16, entry.crc, true);
    view.setUint32(at + 20, entry.body.length, true);
    view.setUint32(at + 24, entry.size, true);
    view.setUint16(at + 28, entry.name.length, true);
    view.setUint16(at + 30, 0, true);
    view.setUint16(at + 32, 0, true);
    view.setUint16(at + 34, 0, true);
    view.setUint16(at + 36, 0, true);
    view.setUint32(at + 38, 0, true);
    view.setUint32(at + 42, entry.offset, true);
    out.set(entry.name, at + 46);
    at += 46 + entry.name.length;
  }
  view.setUint32(at, 0x06054b50, true);
  view.setUint16(at + 4, 0, true);
  view.setUint16(at + 6, 0, true);
  view.setUint16(at + 8, entries.length, true);
  view.setUint16(at + 10, entries.length, true);
  view.setUint32(at + 12, directorySize, true);
  view.setUint32(at + 16, directoryStart, true);
  view.setUint16(at + 20, 0, true);
  return out;
}

/** The bytes of an .xlsx file. Pass `deflateRaw` to compress (files get ~10x smaller); without it parts are stored. */
export async function buildXlsx(sheets: SheetSpec[], options: { deflateRaw?: DeflateRaw } = {}) {
  const encoder = new TextEncoder();
  const files = workbookParts(sheets).map((part) => ({ name: part.name, data: encoder.encode(part.xml) }));
  return zip(files, options.deflateRaw);
}
