import { Suspense } from "react";
import { SkeletonBlock } from "@/components/shared/skeleton";
import Link from "next/link";
import { ArrowRight, BookMarked } from "lucide-react";
import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionHeading } from "@/components/shared/section-heading";
import { ReadingTabs } from "@/components/reading/reading-tabs";
import { HubActions, HubMenu, QueueStartButton } from "@/components/reading/hub-actions";
import { GoalCards } from "@/components/reading/goal-card";
import { Rhythm } from "@/components/reading/rhythm";
import { GoalDialogButton } from "@/components/reading/goal-dialog-button";
import { getGoalProgress, getRhythm } from "@/lib/actions/reading-goals";
import { CurrentReadingCard, PausedRow, finishedItem } from "@/components/reading/hub-cards";
import { Cover, FinishedCovers } from "@/components/reading/reading-tiles";
import { CardHeading } from "@/components/shared/card-heading";
import { WORK_CARD, WORK_CARD_BODY } from "@/components/shared/work-card";
import { fullRowAttributes } from "@/components/shared/phone-pair-grid";
import { getQueueHead } from "@/lib/actions/reading-queue";
import { getReadingHubOpen } from "@/lib/actions/reading";
import { getPassageOfTheDay } from "@/lib/actions/reading-notes";
import { PassageOfTheDay } from "@/components/reading/passage-of-the-day";
import { getRecentlyFinished } from "@/lib/reading/journal";
import { readingDay } from "@/lib/reading/dates";
import { readingDayStartHour } from "@/lib/reading/day";
import { addDays } from "@/lib/reading/goals";
import { finishedYears, onThisDay } from "@/lib/reading/stats";
import { OnThisDay } from "@/components/reading/on-this-day";
import { SuggestionActions } from "@/components/reading/suggestions/suggestion-list";
import { storedHomeId } from "@/lib/reading/home-cookie";
import { getSuggestionContext } from "@/lib/reading/suggest/context";
import { DEFAULT_SUGGESTION_PARAMS } from "@/lib/reading/suggest/params";
import { suggestTop } from "@/lib/reading/suggest/score";
import { suggestionRow } from "@/lib/reading/suggest/view";
import { appTimeZone } from "@/lib/utils/date";

export const metadata = { title: "Reading" };

/*
 * The reading hub (SLN-448): what is being read now, the goals and the weekly
 * rhythm (SLN-455), Up next, the passage of the day, what is paused, and the
 * latest finished reads; above them On this day (SLN-456); after Up next,
 * three suggestions (SLN-457).
 */
export default async function ReadingPage() {
  const zone = appTimeZone();
  const dayStartHour = await readingDayStartHour();
  const day = { today: readingDay(new Date(), zone, dayStartHour), zone, dayStartHour };
  // The passage of the day (SLN-453): the server's reading day, so every device shows the same one
  // Goals and the rhythm (SLN-455): computed per request, never cached
  // On this day (SLN-456): the server's day and one on each side; the line shows the browser's
  // Suggestions consider every owned book. Start ranking alongside current
  // reads and let the user log progress before recommendations finish.
  const queue = getQueueHead(5);
  const suggestions = readingSuggestions(queue);
  void suggestions.catch(() => {});
  const [open, finished, next, passage, goals, rhythm, past, years] = await Promise.all([
    getReadingHubOpen(day.today),
    getRecentlyFinished(6),
    queue,
    getPassageOfTheDay({ day: day.today }),
    getGoalProgress(Number(day.today.slice(0, 4))),
    getRhythm(),
    onThisDay([addDays(day.today, -1), day.today, addDays(day.today, 1)]),
    finishedYears(),
  ]);
  // In January, a link to the year just ended: this year and last, as the browser's year may differ by a day
  const year = Number(day.today.slice(0, 4));
  const reviewYears = years.map((y) => y.year).filter((y) => y === year || y === year - 1);
  const { reading, paused, estimates } = open;
  const empty = open.counts.reading + open.counts.paused === 0 && finished.length === 0 && next.length === 0 && !passage && goals.length === 0 && !rhythm.target && (await suggestions).length === 0;

  return (
    <>
      <PageHeader
        title="Reading"
        actions={
          <>
            <HubActions />
            <HubMenu rhythm={!!rhythm.target} goals={goals.length > 0} />
          </>
        }
        tabs={<ReadingTabs />}
      />
      {empty ? (
        // Start a book is the header's: the empty state adds only the import (SLN-842)
        <EmptyState
          icon={BookMarked}
          heading="h2"
          title="Nothing read yet"
          description="Start a book to follow your progress here, or bring your reading history in."
          action={
            <Link href="/reading/import" className={`${buttonClass("secondary")} pointer-coarse:h-11`} data-hub-import="">
              Import from Goodreads or StoryGraph
            </Link>
          }
        />
      ) : (
        <div className="space-y-12">
          <OnThisDay hits={past} serverToday={day.today} dayStartHour={dayStartHour} reviewYears={reviewYears} />
          {reading.length > 0 && (
            <section>
              <SectionHeading title="Currently reading" count={open.counts.reading} action={open.counts.reading > reading.length ? <Link href="/reading/journal?status=reading" className="text-xs text-fg-secondary hover:text-fg-primary touch-hit">View all</Link> : undefined} />
              {/* Each card at least 30rem wide, so Open eBook, Log progress,
                  the timer and the menu share one line under the text: a third
                  of the column (357px at 1440) stacked them like a phone's */}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,30rem),1fr))] gap-4" data-focus-list="reading">
                {reading.map((o) => (
                  <CurrentReadingCard key={o.reading.id} open={o} day={day} estimate={estimates[o.reading.id]} />
                ))}
              </div>
            </section>
          )}
          {goals.length > 0 && (
            <section data-hub-goals="">
              <SectionHeading title="Goals this year" action={<GoalDialogButton editing label="Edit goals" variant="ghost" size="sm" />} />
              <GoalCards goals={goals} serverToday={day.today} dayStartHour={dayStartHour} />
            </section>
          )}
          {rhythm.target && <Rhythm rhythm={{ ...rhythm, target: rhythm.target }} dayStartHour={dayStartHour} />}
          {next.length > 0 && (
            <section data-hub-next="">
              <SectionHeading
                title="Up next"
                action={
                  <Link href="/reading/next" className="flex items-center gap-1 whitespace-nowrap text-xs text-fg-secondary transition-colors hover:text-fg-primary touch-hit">
                    View all
                    <ArrowRight className="h-3 w-3" strokeWidth={1.5} />
                  </Link>
                }
              />
              {/* The house's work cards (SLN-769), as Recently finished below; the row ends full (SLN-774) */}
              <div className="@container">
                <ol className="catalogue-grid catalogue-density-compact full-rows" {...fullRowAttributes(next.length)}>
                  {next.map((item) => (
                    <li key={item.workId} className={WORK_CARD} data-hub-next-item={item.workId}>
                      <Link href={`/library/${item.slug ?? item.workId}`} aria-label={item.title} className="block cover-shadow">
                        <Cover s3Key={item.cover} title={item.title} className="aspect-[2/3] w-full" />
                      </Link>
                      {/* As the library's cards: the link covers the text, Start sits above it */}
                      <div className="relative flex flex-1 flex-col">
                        <Link href={`/library/${item.slug ?? item.workId}`} aria-label={item.title} tabIndex={-1} className="absolute inset-0 z-10" />
                        <div className={WORK_CARD_BODY}>
                          <CardHeading title={item.title} />
                          <div className="relative z-20 flex items-center self-start">
                            <QueueStartButton workId={item.workId} editionId={item.editionId} title={item.title} />
                          </div>
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
          )}
          <Suspense fallback={<div role="status" aria-label="Loading suggestions"><SkeletonBlock className="h-20" /></div>}>
            <ReadingSuggestions rows={suggestions} />
          </Suspense>
          {passage && <PassageOfTheDay day={day.today} initial={passage.note} initialEdition={passage.edition} candidates={passage.candidates} />}
          {paused.length > 0 && (
            <section>
              <SectionHeading title="Paused" count={open.counts.paused} action={open.counts.paused > paused.length ? <Link href="/reading/journal?status=paused" className="text-xs text-fg-secondary hover:text-fg-primary touch-hit">View all</Link> : undefined} />
              <ul className="divide-y divide-glass-border rounded-sm border border-glass-border bg-bg-secondary" data-focus-list="paused">
                {paused.map((o) => (
                  <PausedRow key={o.reading.id} open={o} day={day} />
                ))}
              </ul>
            </section>
          )}
          {finished.length > 0 && (
            <section>
              <SectionHeading title="Recently finished" />
              <div className="@container">
                <FinishedCovers reads={finished.map(finishedItem)} className="catalogue-grid catalogue-density-compact" />
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}

async function readingSuggestions(queue: ReturnType<typeof getQueueHead>) {
  const [next, suggestionContext] = await Promise.all([
    queue,
    storedHomeId().then((homeId) => getSuggestionContext({ homeId })),
  ]);
  // Only the three shown are varied, not every book (SLN-885); none of them repeats Up next, shown just above (SLN-1096)
  const inNext = new Set(next.map((item) => item.workId));
  return suggestTop(suggestionContext, DEFAULT_SUGGESTION_PARAMS, 3 + inNext.size)
    .top.map((s) => suggestionRow(s, suggestionContext))
    .filter((row) => !inNext.has(row.workId))
    .slice(0, 3);
}

async function ReadingSuggestions({ rows }: { rows: ReturnType<typeof readingSuggestions> }) {
  const suggestions = await rows;
  if (!suggestions.length) return null;
  return (
    <section data-hub-suggestions="">
      <SectionHeading
        title="Suggestions"
        action={
          <Link href="/reading/suggestions" className="flex items-center gap-1 whitespace-nowrap text-xs text-fg-secondary transition-colors hover:text-fg-primary touch-hit">
            See all
            <ArrowRight className="h-3 w-3" strokeWidth={1.5} />
          </Link>
        }
      />
      <div className="@container">
        <ol className="catalogue-grid" data-focus-list="suggestions">
          {suggestions.map((row) => (
            <li key={row.workId} className="flex min-w-0 gap-3" data-hub-suggestion={row.workId} data-focus-row="">
              <Link href={row.href} tabIndex={-1} aria-label={row.title} className="shrink-0">
                <Cover s3Key={row.cover} title={row.title} className="h-20 w-14" />
              </Link>
              <div className="min-w-0 flex-1 space-y-1">
                <h3>
                  <Link href={row.href} className="block text-sm text-fg-primary transition-colors [overflow-wrap:anywhere] hover:text-accent-primary touch-hit">
                    {row.title}
                  </Link>
                </h3>
                {row.author && <p className="text-xs text-fg-secondary [overflow-wrap:anywhere]">{row.author}</p>}
                {row.reasons[0] && <p className="lines-2 text-xs text-fg-primary">{row.reasons[0]}</p>}
                <SuggestionActions key={`${row.workId}:${row.queued}`} row={row} compact />
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
