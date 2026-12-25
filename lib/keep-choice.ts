/**
 * What a picker shows after its list was read again. Next.js keeps a page's state while another page is open and runs
 * its effects again on return (node_modules/next/dist/docs/app/guides/preserving-ui-state.md), so a default may only be
 * filled in when nothing was chosen yet: otherwise the amount typed for one item would be booked on another.
 *
 * A choice that is no longer in the list becomes "" (choose again), not the first item, for the same reason.
 */
export function keepChoice(current: string, options: readonly { id: string }[]) {
  if (!current) return options[0]?.id ?? "";
  return options.some((option) => option.id === current) ? current : "";
}
