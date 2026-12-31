import Link from "next/link";
import { CardHeading } from "@/components/shared/card-heading";
import { ProgressBar } from "@/components/shared/progress-bar";
import { ShowPoster } from "@/components/shows/poster";
import type { DomainTile } from "@/lib/catalogue/domain-homes";
import type { dashboardShows } from "@/lib/shows/dashboard";
import { code } from "@/lib/shows/episode-code";

export function watchingCards({
  queue, tiles,
}: {
  queue: Awaited<ReturnType<typeof dashboardShows>>["watching"];
  tiles: Map<string, DomainTile>;
}) {
  return queue.flatMap(({ id, next, count, aired, rewatching }) => {
    const tile = tiles.get(id);
    if (!tile) return [];
    const progress = `${count} of ${aired} watched`;
    const href = `${tile.href}?episode=${encodeURIComponent(next.id)}#episodes`;
    return [(
      <Link prefetch={false} key={id} href={href} className="group @container flex min-w-0 gap-4 rounded-sm border border-glass-border bg-bg-secondary p-4 transition-colors hover:bg-bg-tertiary">
        <span className="w-12 shrink-0 @xs:w-16">
          <ShowPoster src={tile.imageUrl} frame={tile.posterFrame} title={tile.title} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <CardHeading title={tile.title} subtitle={`${rewatching ? "Rewatch" : "Next"} · ${code(next)}`} />
          <ProgressBar value={count} max={aired} label={progress} className="mt-3" />
          <p className="mt-2 text-xs text-fg-secondary">{progress}</p>
          <span className="mt-auto flex min-h-9 items-center pt-2 text-xs text-accent-primary group-hover:underline pointer-coarse:min-h-13">Open episode</span>
        </div>
      </Link>
    )];
  });
}
