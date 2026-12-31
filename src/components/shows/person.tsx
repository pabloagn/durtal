"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Image as ImageIcon, UserPlus, ArrowUpRight } from "lucide-react";
import { FadeImage } from "@/components/shared/fade-image";
import { mediaImageStyle } from "@/lib/utils/media-style";
import { showFilterHref } from "@/lib/shows/library-filters";
import { toast } from "@/lib/notifications/toast";
import { triggerActivityRefresh } from "@/lib/activity/refresh-event";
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
  displayDate,
  AddShow,
  LoadError,
} from "./common";
import type { PersonData, SavedPerson } from "@/lib/shows/types";

const MediaManagerDialog = dynamic(() =>
  import("@/components/media/media-manager-dialog").then(
    (m) => m.MediaManagerDialog,
  ),
);

export function ShowPerson({
  id,
  onClose,
}: {
  id: number;
  onClose: () => void;
}) {
  const url = "/api/shows/person/" + id;
  const { data, error, retry } = useLookup<PersonData>(url);
  const [updated, setUpdated] = useState<SavedPerson>();
  const [editing, setEditing] = useState<"poster" | "background">();
  const [saving, setSaving] = useState(false);
  const person = updated ?? data?.durtal;
  async function updatePerson(save: boolean) {
    if (saving) return;
    setSaving(true);
    try {
      const response = await fetch(
        save ? url : url + "?art=1",
        save
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "save" }),
            }
          : { cache: "no-store" },
      );
      const result: { durtal?: SavedPerson } = await response.json();
      if (!response.ok || !result.durtal) throw new Error();
      setUpdated(result.durtal);
      const { portrait, portraitCrop } = result.durtal;
      window.dispatchEvent(
        new CustomEvent("durtal:person-art-changed", {
          detail: { personId: id, portrait, portraitCrop },
        }),
      );
      if (save) {
        triggerActivityRefresh();
        toast.success("Saved to People");
      }
    } catch {
      toast.error(
        save
          ? "Could not save this person. Try again."
          : "Could not refresh the artwork. Reopen this person to try again.",
      );
    } finally {
      setSaving(false);
    }
  }
  const { shows, settings, loading, partial } = useShows();
  const [film, setFilm] = useState(false);
  const [limit, setLimit] = useState(18);
  const [reveal, setReveal] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { related, seen } = useMemo(() => {
    const related = partial
      ? []
      : shows.filter((s) => !s.archived && s.credits.some((c) => c.id === id));
    const seen = related.filter((show) => {
      const watched = new Set(show.log.events.map((event) => event.episodeId));
      return show.credits.some(
        (credit) =>
          credit.id === id && credit.episodes?.some((ep) => watched.has(ep)),
      );
    });
    return { related, seen };
  }, [shows, id, partial]);
  const credits =
    data?.credits.filter((c) => c.media === (film ? "movie" : "tv")) ?? [];
  const hide = settings.spoilers && !reveal;
  const name = person?.name ?? data?.name ?? "Person";
  const dialog = (
    <Dialog open title={name} onClose={onClose} className="max-w-3xl">
      {error ? (
        <LoadError error={error} retry={retry} />
      ) : !data ? (
        <p role="status" className="text-sm text-fg-secondary">
          Loading credits…
        </p>
      ) : (
        <div className="space-y-6">
          <div className="space-y-4">
            {person?.background && (
              <button
                type="button"
                aria-label="Edit background"
                data-tooltip="Edit background"
                className="block aspect-[3/1] w-full overflow-hidden rounded-sm bg-bg-tertiary"
                disabled={saving}
                onClick={() => setEditing("background")}
              >
                <FadeImage
                  alt=""
                  src={person.background}
                  className="protected-image size-full object-cover"
                  style={mediaImageStyle(person.backgroundCrop)}
                  fallback={
                    <span className="text-xs text-fg-secondary">
                      Change background
                    </span>
                  }
                />
              </button>
            )}
            <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
              <div className="sm:row-span-2">
                <button
                  type="button"
                  className="block w-full rounded-sm"
                  disabled={!person || saving}
                  aria-label={person ? "Edit poster" : name}
                  data-tooltip={person ? "Edit poster" : undefined}
                  onClick={() => setEditing("poster")}
                >
                  <Portrait
                    personId={id}
                    name={name}
                    photo={data.photo ?? person?.photo ?? null}
                    portrait={person?.portrait}
                    portraitCrop={person?.portraitCrop}
                  />
                </button>
              </div>
              <div className="min-w-0 space-y-3 self-center sm:self-start">
                {(data.department ||
                  data.birthday ||
                  data.birthplace ||
                  data.deathday ||
                  data.imdb) && (
                  <div className="space-y-1 text-xs text-fg-secondary [overflow-wrap:anywhere]">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 empty:hidden">
                      {data.department && (
                        <span className="font-medium text-fg-primary">
                          {data.department}
                        </span>
                      )}
                      {data.imdb && (
                        <a
                          href={data.imdb}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-accent-primary hover:underline"
                        >
                          IMDb{" "}
                          <ArrowUpRight
                            aria-hidden="true"
                            strokeWidth={1.5}
                            className="size-3"
                          />
                        </a>
                      )}
                    </div>
                    {(data.birthday || data.birthplace) && (
                      <p>
                        {[
                          data.birthday && "Born " + displayDate(data.birthday),
                          data.birthplace,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                    {data.deathday && <p>Died {displayDate(data.deathday)}</p>}
                  </div>
                )}
                <div className="flex flex-wrap gap-2 max-sm:[&>*]:w-full">
                  {person ? (
                    <>
                      <Link
                        prefetch={false}
                        className={buttonClass("secondary", "md")}
                        href={person.href}
                      >
                        Open in People
                      </Link>
                      <Button
                        busy={saving}
                        onClick={() => setEditing("poster")}
                      >
                        <ImageIcon aria-hidden="true" strokeWidth={1.5} />
                        Edit artwork
                      </Button>
                    </>
                  ) : (
                    <Button busy={saving} onClick={() => updatePerson(true)}>
                      <UserPlus aria-hidden="true" strokeWidth={1.5} />
                      Save to People
                    </Button>
                  )}
                  {related.length > 0 && (
                    <Link
                      className={buttonClass("secondary", "md")}
                      prefetch={false}
                      href={showFilterHref("credit", String(id))}
                    >
                      In your library ({related.length})
                    </Link>
                  )}
                </div>
              </div>
              {data.biography && (
                <div className="col-span-2 min-w-0 sm:col-span-1 sm:col-start-2">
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
          {data.unavailable ? (
            <div className="flex flex-wrap items-center gap-3">
              <p role="alert" className="text-sm text-fg-secondary">
                The filmography is temporarily unavailable.
              </p>
              <Button onClick={retry}>Try again</Button>
            </div>
          ) : (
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
                      {!film && !loading && !partial && (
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
          )}
        </div>
      )}
    </Dialog>
  );
  return (
    <>
      {dialog}
      {person && editing && (
        <MediaManagerDialog
          open
          entityType="author"
          entityId={person.id}
          tmdbPersonId={id}
          title={name}
          initialTab={editing}
          onClose={() => {
            setEditing(undefined);
            void updatePerson(false);
          }}
        />
      )}
    </>
  );
}
