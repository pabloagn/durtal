import { Suspense } from "react";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyIndex } from "@/components/shared/empty-index";
import { Spinner } from "@/components/ui/spinner";
import { DOMAIN_ICONS } from "@/components/shortcuts/section-icons";
import { DomainSwitch } from "@/components/domains/domain-switch";
import { DomainAddLink } from "@/components/domains/domain-add-link";
import { FilmFilters } from "@/components/films/film-filters";
import { FilmGrid } from "@/components/films/film-grid";
import { getFilmCount, getFilmPage } from "@/lib/actions/films";
import { filmQueryFromParams, hasFilmFilters } from "@/lib/catalogue/film-params";
import {
  lastPage,
  pageHref,
  parsePagination,
  type ListSearchParams,
} from "@/lib/utils/pagination";

export const metadata = { title: "Films" };

/** One page of the films the URL asks for: its search, filters, sort and page. */
function filmResults(params: ListSearchParams) {
  const query = filmQueryFromParams(params);
  const { page, perPage, offset } = parsePagination(params);
  // The count and the page in one round trip (SLN-790); a page past the end
  // comes back empty, and goes to the last page
  return { page, perPage, rows: getFilmPage({ ...query, limit: perPage, offset }) };
}

async function FilmResults({ params, result }: { params: ListSearchParams; result: ReturnType<typeof filmResults> }) {
  const { page, perPage, rows } = result;
  const { total, films } = await rows;
  if (total > 0 && page > lastPage(total, perPage))
    redirect(pageHref("/films", params, lastPage(total, perPage)));
  return (
    <FilmGrid
      films={films}
      pagination={{ page, perPage, total }}
      hasFilters={hasFilmFilters(params)}
    />
  );
}

/**
 * The film home: every film in the catalogue by its poster, with its
 * directors and facts; filters by director, cast, genre, language, country,
 * the copies held, favourites and release years.
 */
export default async function FilmsPage({
  searchParams,
}: {
  searchParams: Promise<ListSearchParams>;
}) {
  // Don't block the first page of cards on the empty-catalogue check.
  const any = getFilmCount();
  const params = await searchParams;
  const result = filmResults(params);
  void result.rows.catch(() => {});
  const tabs = <DomainSwitch current="film" searchParams={params} />;
  // With none, no toolbar over nothing: one empty state with one Add (SLN-842)
  if (!(await any)) {
    return (
      <EmptyIndex
        title="Films"
        tabs={tabs}
        icon={DOMAIN_ICONS.film}
        empty="No films yet"
        description="A film keeps its directors, cast and the copies you hold. Add one by its title."
        action={<DomainAddLink kind="film" />}
      />
    );
  }

  return (
    <>
      <PageHeader
        title="Films"
        actions={<DomainAddLink kind="film" />}
        tabs={tabs}
      />
      <FilmFilters />
      <Suspense
        key={JSON.stringify(params)}
        fallback={
          <div className="py-16">
            <Spinner />
          </div>
        }
      >
        <FilmResults params={params} result={result} />
      </Suspense>
    </>
  );
}
