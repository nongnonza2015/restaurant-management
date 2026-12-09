import assert from "node:assert/strict";
import { test } from "node:test";
import { auditHasFailures, auditMarkdown, parseAuditCsv, parseCsv } from "./audit-report.ts";

const CSV = [
  "no,check_name,status,detail,fix",
  '10,ตารางที่ยังไม่เปิด RLS,OK,-,"ALTER TABLE x, ENABLE"',
  '20,"ตาราง ""anon""",FAIL,"a, b",REVOKE ALL',
  "99,สรุป,FAIL,1 / 0,-",
].join("\r\n");

test("parseCsv handles quotes, doubled quotes, commas and CRLF", () => {
  assert.deepEqual(parseCsv('a,"b,c","d ""e"""\n1,2,3\n'), [["a", "b,c", 'd "e"'], ["1", "2", "3"]]);
});

test("the audit CSV becomes checks, and a FAIL row is detected", () => {
  const rows = parseAuditCsv(CSV);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].check, 'ตาราง "anon"');
  assert.equal(rows[1].detail, "a, b");
  assert.equal(auditHasFailures(rows), true);
  assert.equal(auditHasFailures(rows.filter((r) => r.status !== "FAIL")), false);
});

test("the Markdown summary hides the fix for OK rows and skips the summary row", () => {
  const md = auditMarkdown(parseAuditCsv(CSV));
  assert.match(md, /\| 10 \|/);
  assert.doesNotMatch(md, /\| 99 \|/);
  assert.match(md, /REVOKE ALL/);
  assert.doesNotMatch(md, /ENABLE/);
  assert.match(md, /ต้องแก้/);
});

test("an unexpected output is rejected instead of passing silently", () => {
  assert.throws(() => parseAuditCsv("foo,bar\n1,2"), /missing columns/);
  assert.deepEqual(parseAuditCsv(""), []);
});
