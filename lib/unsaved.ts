/**
 * Whether a form holds something that was typed and not saved yet: it differs from the values last read from the
 * database. Next.js keeps a page's state while another page is open and runs its effects again on return
 * (node_modules/next/dist/docs/app/guides/preserving-ui-state.md), so a page that reads its values again must ask
 * this first, or show what `mergeUnsaved` returns.
 *
 * An empty box and a missing value are the same, and so are values typed and then put back. The `key` of a row is
 * made up on the screen, so it does not count. The order of rows does.
 */
export function hasUnsaved(current: unknown, loaded: unknown) {
  return JSON.stringify(filledIn(current)) !== JSON.stringify(filledIn(loaded));
}

/**
 * What a form shows after its values were read again: what was typed and not saved stays, everything else is as just
 * read. A form that only kept all of its values would undo, with its next save, what was changed on another phone or
 * another page in the meantime. `loaded`: the values the form was filled with.
 *
 * The rows of a list are told apart by their `key`, so a row from the database needs the same key at every read. A row
 * is one value: an amount belongs to the ingredient it was typed for.
 */
export function mergeUnsaved<T>(typed: T, loaded: T, latest: T): T {
  if (!hasUnsaved(typed, loaded)) return latest;
  if (isRows(typed) && isRows(loaded) && isRows(latest)) return mergeRows(typed, loaded, latest) as T;
  if (!isRecord(typed) || !isRecord(loaded) || !isRecord(latest)) return typed;
  const parts = [...new Set([...Object.keys(latest), ...Object.keys(typed)])]
    .map((name) => [name, mergeUnsaved(typed[name], loaded[name], latest[name])] as const);
  return Object.fromEntries(parts.filter(([, value]) => value !== undefined)) as T;
}

function mergeRows(typed: Row[], loaded: Row[], latest: Row[]) {
  const find = (rows: Row[], { key }: Row) => rows.find((row) => row.key === key);
  return [
    ...typed.flatMap((row) => hasUnsaved(row, find(loaded, row)) ? row : find(latest, row) ?? []),
    ...latest.filter((row) => !find(loaded, row) && !find(typed, row)), // added somewhere else
  ];
}

type Row = { key: string };
const isRows = (value: unknown): value is Row[] => Array.isArray(value) && value.every((row) => isRecord(row) && typeof row.key === "string");
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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
