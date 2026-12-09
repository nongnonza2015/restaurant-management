// Usage: node scripts/summarize-audit.mjs out/audit.csv >> "$GITHUB_STEP_SUMMARY"
// Prints the audit as a Markdown table and exits 1 if any check is FAIL, so the workflow turns red.
import { readFileSync } from "node:fs";
import { auditHasFailures, auditMarkdown, parseAuditCsv } from "../lib/audit-report.ts";

const rows = parseAuditCsv(readFileSync(process.argv[2], "utf8"));
console.log(auditMarkdown(rows));
process.exit(auditHasFailures(rows) ? 1 : 0);
