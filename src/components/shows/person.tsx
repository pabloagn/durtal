"use client";
import { useState } from "react";
import Link from "next/link";
import { Dialog } from "@/components/ui/dialog";
import { SectionHeading } from "@/components/shared/section-heading";
import { Prose } from "@/components/shared/prose";
import { Button, buttonClass } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useShows } from "./provider";
import { WatchAll } from "./watch-all";
import {
  Portrait,
  Poster,
  useLookup,
  showHref,
  AddShow,
  LoadError,
} from "./common";
import type { PersonData } from "@/lib/shows/types";

export function ShowPerson({
  id,
  onClose,
}: {
  id: number;
  onClose: () => void;
}) {
  const { data, error, retry } = useLookup<PersonData>(
    "/api/shows/person/" + id,
  );
  const { shows, settings } = useShows();
  const [film, setFilm] = useState(false);
  const [limit, setLimit] = useState(18);
  const [reveal, setReveal] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const related = shows.filter(
    (s) => !s.archived && s.credits.some((c) => c.id === id),
  );
  const seen = related.filter((show) =>
    show.credits.some(
      (c) =>
        c.id === id &&
        c.episodes?.some((e) => show.log.events.some((w) => w.episodeId === e)),
    ),
  );
  const credits =
    data?.credits.filter((c) => c.media === (film ? "movie" : "tv")) ?? [];
  const hide = settings.spoilers && !reveal;
  return (
    <Dialog
      open
      title={data?.name ?? "Person"}
      onClose={onClose}
      className="max-w-3xl"
    >
      {error ? (
        <LoadError error={error} retry={retry} />
      ) : !data ? (
        <p role="status" className="text-sm text-fg-secondary">
          Loading credits…
        </p>
      ) : (
        <div className="space-y-6">
          <div className="flow-root sm:flex sm:items-start sm:gap-4">
            <div className="float-left mb-2 mr-4 w-20 shrink-0 sm:m-0 sm:w-32">
              <Portrait name={data.name} photo={data.photo} />
            </div>
            <div className="min-w-0 space-y-3">
              {data.href && (
                <Link
                  prefetch={false}
                  className={buttonClass("secondary", "sm")}
                  href={data.href}
                >
                  Open in People
                </Link>
              )}
              {data.biography && (
                <div>
                  <Prose>
                    {expanded || data.biography.length <= 320
                      ? data.biography
                      : data.biography.slice(0, 320).replace(/\s+\S*$/, "") +
                        "…"}
                  </Prose>
                  {data.biography.length > 320 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="-ml-2.5 mt-2"
                      aria-expanded={expanded}
                      onClick={() => setExpanded(!expanded)}
                    >
                      {expanded ? "Less" : "Full biography"}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
          {seen.length > 0 && (
            <section>
              <SectionHeading as="h3" title="Seen in" count={seen.length} />
              <div className="flex flex-wrap gap-2">
                {seen.map((s) => (
                  <Link
                    className="row-chip show-chip"
                    href={showHref(s)}
                    key={s.id}
                    prefetch={false}
                  >
                    {s.title}
                  </Link>
                ))}
              </div>
            </section>
          )}
          <section>
            <SectionHeading
              as="h3"
              title="Filmography"
              count={credits.length}
            />
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <SegmentedControl
                ariaLabel="Filmography"
                options={[
                  { value: "tv", label: "Shows" },
                  { value: "movie", label: "Films" },
                ]}
                value={film ? "movie" : "tv"}
                onChange={(media) => {
                  setFilm(media === "movie");
                  setLimit(18);
                }}
              />
              {settings.spoilers && !film && (
                <Button
                  aria-pressed={reveal}
                  onClick={() => setReveal(!reveal)}
                >
                  {hide ? "Reveal roles" : "Hide roles"}
                </Button>
              )}
            </div>
            {!credits.length && (
              <p className="text-sm text-fg-secondary">No credits listed.</p>
            )}
            <ul className="divide-y divide-glass-border">
              {credits.slice(0, limit).map((hit) => {
                const saved = film
                  ? undefined
                  : shows.find((s) => s.id === hit.id);
                const title = (
                  <>
                    <div className="w-10 shrink-0">
                      <Poster hit={saved ?? hit} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm text-fg-primary [overflow-wrap:anywhere]">
                        {hit.title}
                      </p>
                      <p className="text-xs text-fg-secondary [overflow-wrap:anywhere]">
                        {[hit.year, film || !hide ? hit.job : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </>
                );
                return (
                  <li
                    key={hit.id}
                    className="show-inset-row grid min-w-0 grid-cols-1 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-3"
                  >
                    {film ? (
                      <a
                        className="flex min-w-0 flex-1 items-center gap-3"
                        href={"https://www.themoviedb.org/movie/" + hit.id}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {title}
                      </a>
                    ) : (
                      <Link
                        className="flex min-w-0 flex-1 items-center gap-3"
                        prefetch={false}
                        href={showHref(hit)}
                      >
                        {title}
                      </Link>
                    )}
                    {!film && (
                      <div className="flex flex-wrap items-center gap-2 empty:hidden">
                        {(!saved || saved.archived) && (
                          <AddShow compact hit={hit} restore={!!saved} />
                        )}
                        <WatchAll compact hit={hit} saved={saved} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {credits.length > limit && (
              <Button className="mt-4" onClick={() => setLimit(limit + 30)}>
                Show more
              </Button>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}
