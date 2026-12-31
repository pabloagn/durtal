import { Suspense } from "react";
import { redirect } from "next/navigation";
import { parsePagination, pageHref, lastPage } from "@/lib/utils/pagination";
import { Library } from "lucide-react";
import { getWorksWith, getWorkCount } from "@/lib/actions/works";
import { EmptyIndex } from "@/components/shared/empty-index";
import { DomainSwitch } from "@/components/domains/domain-switch";
import { NoResults } from "@/components/shared/no-results";
import { clearedListHref } from "@/lib/utils/list-params";
import { LibraryShell } from "../library-shell";
import { LibraryFiltersBar } from "../library-filters-bar";
import { ListPendingProvider, ListPendingSwap } from "@/components/shared/list-pending";
import { LibraryHeader, LibraryPending } from "../library-header";
import { DomainAddLink } from "@/components/domains/domain-add-link";
import { catalogueAvailability } from "@/lib/ebooks/catalogue-availability";
import { mediaUrl } from "@/lib/s3/media-url";
import { mediaCrop, mediaImageStyle } from "@/lib/utils/media-style";
import { hasBookFilters, parseBookFilters } from "@/lib/library/filter-params";
import { LIBRARY_SORTS, hasReadingFilters, parseReadingFilters } from "@/lib/reading/filter-params";
import { cardReadingOf } from "@/lib/reading/card";

export const metadata = { title: "Library" };

/** Search, sort, page and every filter (`parseReadingFilters`, `parseBookFilters`) */
type LibraryParams = Record<string, string | undefined>;

/**
 * A book's card data without its empty fields. The page sends every card's
 * props, 48 times, so a null, an unset reading or a false flag costs bytes
 * and shows nothing (page weight, SLN-524). A false `isFavourite` stays: it
 * still shows the star.
 */
function withoutEmpty<T extends object>(book: T): T {
  return Object.fromEntries(
    Object.entries(book).filter(([key, value]) => value != null && (value !== false || key === "isFavourite")),
  ) as T;
}

interface PageProps {
  searchParams: Promise<LibraryParams>;
}

/** The list's first read, from the address: started before the page knows whether any book exists */
function libraryQuery(searchParams: LibraryParams) {
  const search = searchParams.q;
  // Reading, holding, status and sort (SLN-449): unknown values are dropped here,
  // so `status=owned` never reaches the enum's SQL
  const { filters: reading, sort: parsedSort } = parseReadingFilters(searchParams, { sorts: LIBRARY_SORTS });
  const sort = parsedSort ?? "title";
  const order = searchParams.order === "asc" || searchParams.order === "desc" ? searchParams.order : undefined;
  const { page, perPage: limit, offset } = parsePagination(searchParams);

  // Every other filter (SLN-405); unknown values are dropped the same way
  const { filters: book } = parseBookFilters(searchParams);
  const filters = { ...reading, ...book };

  // Reader availability and target selection: one query for this page's
  // works, run with their details when the sort knows the page's ids first
  const total = getWorkCount(search, filters);
  const any = search || hasReadingFilters(reading) || hasBookFilters(book) ? getWorkCount() : total;
  const first = Promise.all([
    getWorksWith({ search, sort, order, limit, offset, filters }, catalogueAvailability),
    total,
  ]);
  // With no books the list is never awaited: its failure must not go unhandled
  first.catch(() => {});
  return { search, reading, book, filters, page, limit, first, any };
}

async function LibraryContent({
  searchParams,
  query,
}: {
  searchParams: LibraryParams;
  query: ReturnType<typeof libraryQuery>;
}) {
  const { search, reading, book, filters, page, limit } = query;
  const [[works, digital], total] = await query.first;

  if (page > lastPage(total, limit)) redirect(pageHref("/library", searchParams, lastPage(total, limit)));

  if (works.length === 0) {
    const params = new URLSearchParams(
      Object.entries(searchParams).filter(
        (e): e is [string, string] => typeof e[1] === "string",
      ),
    );
    // The filters bar is rendered by the page, so it stays visible here
    return (
      <NoResults
        noun="books"
        search={search}
        hasFilters={hasReadingFilters(reading) || hasBookFilters(book)}
        clearHref={clearedListHref("/library", params)}
      />
    );
  }

  const readerReturnTo = pageHref("/library", searchParams, page);
  const books = works.map((work) => {
    const firstEdition = work.editions[0];
    const primaryAuthor = work.workAuthors[0]?.author;
    const instanceCount = work.copyCount;

    // Prefer active poster from media table, fall back to edition cover
    const activePoster = work.media?.find(
      (m) => m.type === "poster" && m.isActive,
    );
    const coverS3Key =
      activePoster?.thumbnailS3Key ??
      activePoster?.s3Key ??
      firstEdition?.thumbnailS3Key ??
      firstEdition?.coverS3Key;
    // Edition cover keys are reused when the cover changes: version the URL
    const coverVersion = activePoster
      ? activePoster.createdAt
      : firstEdition?.updatedAt;
    // The default crop draws as no crop: it is not sent
    const coverCrop = activePoster ? mediaCrop(activePoster) : null;
    const ebook = digital.get(work.id)?.read ?? null;

    return withoutEmpty({
      workId: work.id,
      slug: work.slug ?? "",
      title: work.title,
      authorName: primaryAuthor?.name ?? "Unknown",
      // Copy uses authorName for a single author. Preserve [] for anonymous works.
      authorNames: work.workAuthors.length === 1 ? undefined : work.workAuthors.map((wa) => wa.author.name),
      coverUrl: coverS3Key
        ? mediaUrl(coverS3Key, { version: coverVersion })
        : null,
      coverCrop: mediaImageStyle(coverCrop) ? coverCrop : null,
      coverTone: activePoster?.tone ?? null,
      publicationYear: firstEdition?.publicationYear ?? work.originalYear,
      language: firstEdition?.language,
      instanceCount,
      rating: work.rating,
      catalogueStatus: work.catalogueStatus,
      acquisitionPriority: work.acquisitionPriority,
      isRare: work.isRare,
      huntAssessedOn: work.huntAssessedOn,
      isPoison: work.isPoison,
      isFavourite: work.isFavourite,
      primaryEditionId: firstEdition?.id ?? null,
      ebook,
      readerReturnTo: ebook ? readerReturnTo : undefined,
      reading: cardReadingOf(work),
    });
  });


  return (
    <>
      <LibraryShell
        books={books}
        timelineQuery={{ search, filters }}
        pagination={{ page, perPage: limit, total }}
      />
    </>
  );
}

export default async function LibraryPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const query = libraryQuery(params);
  // With none, no toolbar over nothing: one empty state with one Add (SLN-842)
  if (!(await query.any)) {
    return (
      <EmptyIndex
        title="Books"
        tabs={<DomainSwitch current="book" searchParams={params} />}
        icon={Library}
        empty="No books yet"
        description="A book is a work you own, have read or want, with its editions and copies. Add one by its ISBN or title."
        action={<DomainAddLink kind="book" />}
      />
    );
  }

  return (
    <>
      <LibraryHeader searchParams={params} />

      {/* A search, sort or filter marks the books busy at once, as on People
          and eBooks (SLN-806) */}
      <ListPendingProvider>
        <LibraryFiltersBar />
        <ListPendingSwap>
          <Suspense key={JSON.stringify(params)} fallback={<LibraryPending />}><LibraryContent searchParams={params} query={query} /></Suspense>
        </ListPendingSwap>
      </ListPendingProvider>
    </>
  );
}
