import { inArray } from "drizzle-orm";
import { works } from "@/lib/db/schema";
import { alphabeticalWorkIds } from "@/lib/actions/utils/alphabetical-works";
import { dashboardShelves, type ShelfItem } from "@/lib/catalogue/dashboard";
import { loadRelatedBooks } from "@/lib/catalogue/related-books";
import { loadRelatedTiles } from "@/lib/catalogue/related-tiles";
import { dashboardShows } from "@/lib/shows/dashboard";
import type { WorkKind } from "@/lib/catalogue/kinds";
import { catalogueAvailability } from "@/lib/ebooks/catalogue-availability";
import { RelatedBookCard } from "@/components/books/work-carousel";
import { DomainTileCard } from "@/components/domains/domain-tile";
import { PhonePairGrid } from "@/components/shared/phone-pair-grid";
import { watchingCards } from "./watching";

/** A single, bounded set of cards shared between shelves. Only request
 * digital availability for books that can actually appear on this page. */
export async function dashboardCards(scope?: WorkKind) {
  const limit = scope ? 10 : 6;
  const [shelves, wantedIds, shows] = await Promise.all([
    dashboardShelves(scope, limit),
    !scope || scope === "book"
      ? alphabeticalWorkIds(inArray(works.catalogueStatus, ["wanted", "shortlisted"]), limit)
      : [],
    !scope || scope === "show" ? dashboardShows(limit) : { watching: [], planned: [] },
  ]);
  const wanted = wantedIds.map((id) => ({ id, kind: "book" as const }));
  const all = [...shelves.recent, ...shelves.rated, ...wanted, ...shows.planned];
  const bookIds = [...new Set(all.filter((item) => item.kind === "book").map((item) => item.id))];
  const otherIds = new Set(all.filter((item) => item.kind !== "book").map((item) => item.id));
  for (const show of shows.watching) otherIds.add(show.id);
  const [{ books }, tiles, availability] = await Promise.all([
    loadRelatedBooks(bookIds.map((workId) => ({ workId }))),
    loadRelatedTiles([...otherIds]),
    catalogueAvailability(bookIds),
  ]);
  const grid = (items: ShelfItem[]) => {
    const cards = items.map(({ id, kind }) => {
      if (kind !== "book") {
        const tile = tiles.get(id);
        return tile && <DomainTileCard key={id} kind={kind} tile={tile} />;
      }
      const work = books.get(id);
      return work && (
        <RelatedBookCard key={id} work={work} ebook={availability.get(id)?.read ?? null}
          readerReturnTo={scope ? "/?kind=book" : "/"} />
      );
    }).filter(Boolean);
    return cards.length ? <PhonePairGrid>{cards}</PhonePairGrid> : null;
  };
  return {
    recent: grid(shelves.recent),
    rated: grid(shelves.rated),
    wanted: grid(wanted),
    planned: grid(shows.planned),
    watching: watchingCards({ queue: shows.watching, tiles }),
  };
}
