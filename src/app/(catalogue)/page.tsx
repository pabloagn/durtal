import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getCollectionCoverPreviews, getCollections } from "@/lib/actions/collections";
import { DOMAIN_ORDER, WORK_DOMAINS } from "@/lib/catalogue/domains";
import { catalogueIsEmpty } from "@/lib/catalogue/domain-homes";
import { dashboardIndex, dashboardNumbers } from "@/lib/catalogue/dashboard";
import { isWorkKind, type WorkKind } from "@/lib/catalogue/kinds";
import { PageHeader } from "@/components/layout/page-header";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { CollectionCard } from "@/components/collections/collection-card";
import { collectionCardIcon } from "@/components/collections/collection-icon";
import { DOMAIN_ICONS } from "@/components/shortcuts/section-icons";
import { DashboardActions } from "@/components/dashboard/dashboard-actions";
import { dashboardCards } from "@/components/dashboard/shelves";
import { RecentPeopleGrid, recentPeople } from "@/components/people/recent-people-grid";
import { SectionHeading } from "@/components/shared/section-heading";
import { SectionRail } from "@/components/shared/section-rail";
import { finishedItem, tileItem } from "@/components/reading/hub-cards";
import { DashboardReading } from "@/components/reading/reading-tiles";
import { getOpenReadings } from "@/lib/actions/reading";
import { getRecentlyFinished } from "@/lib/reading/journal";
import { readingDayStartHour, readingToday } from "@/lib/reading/day";
import { getGoalProgress } from "@/lib/actions/reading-goals";
import { readingEstimates } from "@/lib/reading/estimates";
import { appTimeZone } from "@/lib/utils/date";
import { countLabel } from "@/lib/utils/format";
import { PhonePairGrid } from "@/components/shared/phone-pair-grid";
import { BookStatistics, DashboardStatistics, bookStatisticsReads } from "@/components/statistics/dashboard-statistics";
import { Dateline } from "@/components/shared/dateline";
import { EmptyCatalogue } from "@/components/domains/empty-catalogue";
import { formatDateline } from "@/lib/utils/dateline";

export const metadata = { title: { absolute: "Dashboard | Durtal" } };

const CREATOR: Record<WorkKind, string> = {
  book: "author", perfume: "perfumer", film: "director", show: "creator", painting: "painter",
};

type Scope = { scope?: WorkKind };

/** Five equal links on a wide screen, five compact rows on a phone. The
 * index stays global so even an empty selection has a way into its library. */
function LibraryIndex({ rows, scope }: Scope & { rows?: Awaited<ReturnType<typeof dashboardIndex>> }) {
  return (
    <nav aria-label="Catalogue" className="@container border-t border-glass-border" data-dashboard-index="">
      <div className="grid divide-y divide-glass-border @min-[46rem]:grid-cols-5 @min-[46rem]:divide-x @min-[46rem]:divide-y-0 @min-[46rem]:pt-6">
        {DOMAIN_ORDER.map((kind) => {
          const { pluralLabel, basePath } = WORK_DOMAINS[kind];
          const Icon = DOMAIN_ICONS[kind];
          const row = rows?.find((r) => r.kind === kind);
          const active = scope === kind;
          return (
            <Link key={kind} href={basePath} prefetch={false}
              className={`group grid grid-cols-[1fr_auto_auto] items-center gap-x-3 py-3 transition-colors hover:text-accent-primary @min-[46rem]:grid-cols-1 @min-[46rem]:gap-y-1 @min-[46rem]:px-4 @min-[46rem]:py-1 @min-[46rem]:first:pl-0 @min-[46rem]:last:pr-0 ${active ? "text-accent-primary" : "text-fg-primary"}`}>
              <span className="flex items-center gap-2 text-sm">
                <Icon className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
                {pluralLabel}
                <ArrowRight className="ml-auto hidden size-3.5 shrink-0 text-fg-secondary transition-colors group-hover:text-fg-primary @min-[46rem]:block" strokeWidth={1.5} aria-hidden />
              </span>
              <span className="order-last min-w-12 text-right font-serif text-lg tabular-nums @min-[46rem]:order-none @min-[46rem]:mt-1 @min-[46rem]:text-left @min-[46rem]:type-stat">
                {rows ? (row?.records ?? 0).toLocaleString("en") : <SkeletonBlock className="type-stat h-[1lh] w-12" />}
              </span>
              <span className="text-xs text-fg-secondary tabular-nums">
                {rows ? countLabel(row?.creators ?? 0, CREATOR[kind]) : <SkeletonBlock className="h-[1lh] w-16" />}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

interface Section { id: string; title: string; description?: string; href?: string; content: ReactNode }

function DashboardSection({ id, title, description, href, content }: Section) {
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="mt-8 scroll-mt-6 border-t border-glass-border pt-6 outline-none sm:mt-12 sm:pt-8">
      <SectionHeading
        id={`${id}-title`}
        title={title}
        description={description}
        action={href && (
          <Link href={href} aria-label={`View all · ${title}`}
            className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-fg-secondary transition-colors hover:text-fg-primary touch-hit">
            View all
            <ArrowRight className="size-3" strokeWidth={1.5} aria-hidden />
          </Link>
        )}
      />
      {content}
    </section>
  );
}

async function readingSection(showHistory: boolean) {
  const current = getOpenReadings().then((open) =>
    [...open].sort((a, b) => Number(a.reading.status === "paused") - Number(b.reading.status === "paused")).slice(0, 3),
  );
  const today = readingToday();
  const [reads, finished, estimates, goal] = await Promise.all([
    current,
    showHistory ? getRecentlyFinished(4) : [],
    Promise.all([today, current]).then(([day, open]) => readingEstimates(open.map((o) => o.reading.id), day)),
    Promise.all([today, readingDayStartHour()]).then(async ([serverToday, dayStartHour]) => {
      const [progress] = await getGoalProgress(Number(serverToday.slice(0, 4)));
      return progress ? { progress, serverToday, dayStartHour } : null;
    }),
  ]);
  return { tiles: reads.map((o) => tileItem(o, estimates[o.reading.id])), finished: finished.map(finishedItem), goal };
}

async function collectionShelf() {
  const collections = await getCollections({ limit: 4, offset: 0 });
  if (!collections.length) return null;
  const covers = await getCollectionCoverPreviews(collections.map((c) => c.id));
  return (
    <PhonePairGrid>
      {collections.map((collection) => (
        <CollectionCard
          key={collection.id}
          collection={{ ...collection, countLine: collection.countLine ?? "No items" }}
          covers={covers.filter((preview) => preview.collectionId === collection.id).map((preview) => preview.s3Key)}
          icon={collectionCardIcon(collection.icon)}
        />
      ))}
    </PhonePairGrid>
  );
}

async function DashboardContent({ scope }: Scope) {
  const books = scope === "book" ? bookStatisticsReads() : null;
  // Begin every shelf now, but keep the first navigable rows independent
  // of reading estimates, portraits and the secondary card queries.
  const shelves = loadShelves(scope);
  // Observe rejection immediately, even if the index read fails first.
  void shelves.catch(() => {});
  const [empty, rows] = await Promise.all([
    catalogueIsEmpty(),
    dashboardIndex(),
  ]);
  if (empty) {
    await shelves;
    return <EmptyCatalogue />;
  }
  return (
    <>
      <LibraryIndex rows={rows} scope={scope} />
      <Suspense fallback={<div role="status" aria-label="Loading shelves" className="pt-8"><SkeletonBlock className="h-24" /></div>}>
        <DashboardShelves scope={scope} shelves={shelves} books={books} />
      </Suspense>
    </>
  );
}

function loadShelves(scope?: WorkKind) {
  return Promise.all([
    dashboardNumbers(scope),
    dashboardCards(scope),
    recentPeople(scope, 6),
    !scope || scope === "book" ? readingSection(scope === "book") : null,
    !scope ? collectionShelf() : null,
  ] as const);
}

async function DashboardShelves({ scope, shelves, books }: Scope & {
  shelves: ReturnType<typeof loadShelves>;
  books: ReturnType<typeof bookStatisticsReads> | null;
}) {
  const [numbers, cards, people, reading, collections] = await shelves;
  const home = scope && WORK_DOMAINS[scope].basePath;
  const hasReading = reading && (reading.tiles.length || reading.goal || reading.finished.length);
  const hasWatching = cards.watching.length > 0;
  const sections: Section[] = [
    {
      id: scope === "show" ? "watching" : "reading",
      title: scope === "book" ? "Reading" : scope === "show" ? "Continue watching" : "In progress",
      href: hasWatching && hasReading ? undefined : hasWatching ? "/shows" : "/reading",
      content: hasWatching || hasReading ? (
        <DashboardReading
          tiles={reading?.tiles ?? []}
          finished={reading?.finished ?? []}
          goal={reading?.goal}
          watching={cards.watching}
          returnTo={scope === "book" ? "/?kind=book" : "/"}
        />
      ) : null,
    },
    {
      id: "recent", title: "Recent additions", content: cards.recent,
      href: home && (scope === "show" ? "/shows?view=library" : `${home}?sort=recent&order=desc`),
    },
    {
      id: "statistics", title: "Statistics",
      description: numbers.bookRecords
        ? `${countLabel(numbers.bookRecords.editions, "edition")} · ${countLabel(numbers.bookRecords.copies, "copy", "copies")} on record`
        : undefined,
      content: <DashboardStatistics numbers={numbers} />,
    },
    {
      id: "highest-rated", title: "Highest rated", content: cards.rated,
      href: home && `${home}?${scope === "show" ? "view=library&" : ""}sort=rating&order=desc`,
    },
    { id: "collections", title: "Collections", href: "/collections", content: collections },
    {
      id: "people", title: "Recent people",
      href: `/people?sort=recent${scope ? "&collection=" + scope : ""}`,
      content: people.length ? <RecentPeopleGrid people={people} /> : null,
    },
    { id: "watchlist", title: "Show watchlist", href: "/shows?view=watchlist", content: cards.planned },
    { id: "wanted", title: "Wanted books", href: "/library?status=wanted,shortlisted", content: cards.wanted },
    { id: "shelves", title: "Books on your shelves", href: "/statistics", content: books && <BookStatistics reads={books} /> },
  ].filter((section) => section.content);
  if (!numbers.total) return <EmptyCatalogue scope={scope} />;
  return (
    <>
      {sections.map((section) => <DashboardSection key={section.id} {...section} />)}
      <SectionRail label="Dashboard sections" sections={sections.map(({ id, title }) => ({ id, label: title }))} />
    </>
  );
}

async function HeaderActions({ scope }: Scope) {
  return (await catalogueIsEmpty()) ? null : <DashboardActions scope={scope} />;
}

export default async function DashboardPage({ searchParams }: {
  searchParams: Promise<{ kind?: string | string[] }>;
}) {
  const { kind } = await searchParams;
  const scope = isWorkKind(kind) ? kind : undefined;
  return (
    <>
      <PageHeader
        title="Dashboard"
        description={<Dateline initial={formatDateline(new Date(), appTimeZone())} />}
        actions={
          <Suspense fallback={<SkeletonBlock className="h-8 w-48 pointer-coarse:h-11" />}>
            <HeaderActions scope={scope} />
          </Suspense>
        }
      />
      <Suspense key={scope ?? "all"} fallback={
        <div role="status" aria-label="Loading the dashboard">
          <LibraryIndex scope={scope} />
        </div>
      }>
        <DashboardContent scope={scope} />
      </Suspense>
    </>
  );
}
