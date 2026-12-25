/**
 * Whether a form holds something that was typed and not saved yet: it differs from the values last read from the
 * database. Next.js keeps a page's state while another page is open and runs its effects again on return
 * (node_modules/next/dist/docs/app/guides/preserving-ui-state.md), so a page that reads its values again must ask
 * this first and leave a form with unsaved values alone.
 *
 * An empty box and a missing value are the same, and so are values typed and then put back. The `key` of a row is
 * made up on the screen, so it does not count. The order of rows does.
 */
export function hasUnsaved(current: unknown, loaded: unknown) {
  return JSON.stringify(filledIn(current)) !== JSON.stringify(filledIn(loaded));
}

/** The value without its empty parts, with names in a fixed order; undefined when nothing is left. */
function filledIn(value: unknown): unknown {
  if (value === "" || value === null || value === undefined) return undefined;
  if (Array.isArray(value)) {
    const rows = value.map(filledIn).filter((row) => row !== undefined);
    return rows.length ? rows : undefined;
  }
  if (typeof value === "object") {
    const parts = Object.entries(value)
      .flatMap(([name, part]) => {
        const kept = name === "key" ? undefined : filledIn(part);
        return kept === undefined ? [] : [[name, kept] as const];
      })
      .sort(([first], [second]) => (first < second ? -1 : 1));
    return parts.length ? Object.fromEntries(parts) : undefined;
  }
  return value;
}
