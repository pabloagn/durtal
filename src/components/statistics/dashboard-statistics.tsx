import { Suspense } from "react";
import { BarChart } from "@/components/reading/charts/bar-chart";
import { MONTHS, MONTHS_SHORT, n } from "@/lib/reading/charts";
import { countLabel } from "@/lib/utils/format";
import { formatAverageRating } from "@/lib/utils/rating";
import type { DashboardNumbers } from "@/lib/catalogue/dashboard";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { NumberTiles } from "@/components/reading/stats-parts";
import { WrittenChart } from "./written-chart";
import { YearCovers } from "./covers";
import { libraryTile } from "@/lib/statistics/tiles";
import { NoOwnedBooks } from "./no-owned-books";
import { compactYearCounts, percentOf } from "@/lib/statistics/charts";
import { libraryStatistics } from "@/lib/statistics/library";

/** Counts describe the active selection. Missing ratings never count as zero. */
export function DashboardStatistics({ numbers }: { numbers: DashboardNumbers }) {
  const bars = numbers.additions.map(({ month, count }) => {
    const [year, index] = month.split("-").map(Number);
    return {
      label: MONTHS_SHORT[index - 1],
      value: count,
      text: MONTHS[index - 1] + " " + year + " · " + countLabel(count, "addition"),
    };
  });
  return (
    <div className="@container space-y-6 [&>dl]:grid-cols-2 [&>dl]:gap-2 @min-[44rem]:[&>dl]:grid-cols-4 @min-[44rem]:[&>dl]:gap-4 [&>dl>div]:p-3 @min-[30rem]:[&>dl>div]:p-4" data-dashboard-statistics="">
      <NumberTiles tiles={[
        { label: "Catalogued", value: n(numbers.total) },
        { label: "Favourites", value: n(numbers.favourites) },
        { label: "Rated", value: n(numbers.rated) },
        numbers.average === null
          ? { label: "My average", value: "—", spoken: "No ratings yet" }
          : { label: "My average", value: formatAverageRating(numbers.average) + " / 5" },
      ]} />
      {bars.some((bar) => bar.value > 0) && (
        <BarChart
          label="Additions in the last six months"
          title="Monthly additions"
          brief={countLabel(bars.reduce((sum, bar) => sum + bar.value, 0), "addition") + " over six months"}
          bars={bars}
          columns={["Month", "Added"]}
        />
      )}
    </div>
  );
}

const CHART_HEIGHT = 140;

/** The section's reads, started at once: one statement, the busiest year's covers with the rest (SLN-1315) */
export function bookStatisticsReads() {
  const reads = libraryStatistics(["numbers", "written", "breakdown", "busiest"], { busiest: 1 });
  // Read by the section once it draws; a dashboard that fails before that leaves no unhandled rejection
  reads.catch(() => {});
  return reads;
}

type StatisticsReads = ReturnType<typeof bookStatisticsReads>;

async function Content({ reads }: { reads: StatisticsReads }) {
  const {
    numbers,
    written,
    breakdown: split,
    busiest: [busiest],
  } = await reads;
  if (numbers.books === 0) return <NoOwnedBooks heading="h3" />;
  return (
    <div className="space-y-6" data-book-statistics="">
      <NumberTiles
        tiles={[
          // Away from /statistics, the pages say whose they are
          libraryTile("pages", numbers, "Pages on your shelves"),
          libraryTile("languages", numbers),
          libraryTile("countries", numbers),
          { label: "Read", value: `${percentOf(split.read, split.read + split.unread)}%` },
        ]}
      />
      {busiest && <YearCovers year={busiest} caption="Most books from one year" />}
      {written.years.length > 0 && <WrittenChart years={compactYearCounts(written.years)} height={CHART_HEIGHT} />}
    </div>
  );
}

/** While it loads: the tiles and the chart's frame, as they will be */
function Pending() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading the statistics">
      <div className="number-tile-grid">
        {Array.from({ length: 4 }, (_, i) => (
          <SkeletonBlock key={i} className="h-[6.25rem]" />
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <SkeletonBlock className="h-12 w-24" />
        <div className="grid max-w-[44rem] grid-cols-5 gap-2 sm:gap-3">
          {Array.from({ length: 5 }, (_, i) => (
            <SkeletonBlock key={i} className="aspect-[2/3]" />
          ))}
        </div>
      </div>
      <SkeletonBlock text className="mt-11" style={{ height: CHART_HEIGHT }} />
    </div>
  );
}

export function BookStatistics({ reads }: { reads: StatisticsReads }) {
  return (
    <Suspense fallback={<Pending />}>
      <Content reads={reads} />
    </Suspense>
  );
}
