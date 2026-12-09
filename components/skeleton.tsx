// Placeholders shown while a server section is loading. They keep the page from jumping when the data
// arrives and announce "loading" to screen readers (role="status" + visually hidden label).

function Block({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`rounded-xl bg-[#e3eadb] motion-safe:animate-pulse ${className}`} />;
}

/** A card-shaped placeholder with a title bar and a few rows. */
export function LoadingPanel({ label = "กำลังโหลด…", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div role="status" className="lablarr-panel space-y-3 rounded-2xl p-5">
      <span className="sr-only">{label}</span>
      <Block className="h-6 w-1/3" />
      {Array.from({ length: rows }, (_, i) => <Block key={i} className="h-11 w-full" />)}
    </div>
  );
}

/** A row of tile-shaped placeholders (to-dos, money tiles). */
export function LoadingTiles({ label = "กำลังโหลด…", count = 3 }: { label?: string; count?: number }) {
  return (
    <div role="status" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, i) => <Block key={i} className="h-20 w-full" />)}
    </div>
  );
}
