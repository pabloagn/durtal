"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ActiveFilters } from "@/components/shared/active-filters";
import { FilterDropdown } from "@/components/shared/filter-dropdown";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import { searchTokens, normalizeSearchText } from "@/lib/utils/search-text";
import type { ShowCredit } from "@/lib/shows/types";
import { Portrait } from "./common";
import { SearchField } from "./discover";
import { ShowPerson } from "./person";
import { PersonCard } from "./person-card";

type CreditProps = { credits: ShowCredit[]; title?: string };
const isActor = (c: ShowCredit) => c.job === "Actor" || c.job === "Guest Star";
function grouped(credits: ShowCredit[]) {
  const people = new Map<number, { person: ShowCredit; roles: Set<string> }>();
  for (const c of credits) {
    const row = people.get(c.id) ?? { person: c, roles: new Set<string>() };
    row.roles.add(c.character || c.job);
    people.set(c.id, row);
  }
  return [...people.values()];
}

export function Credits({
  credits,
  title = "Cast and crew",
  protectedCast = false,
}: { protectedCast?: boolean } & CreditProps) {
  const [person, setPerson] = useState<number>();
  const [all, setAll] = useState(false);
  const [reveal, setReveal] = useState(false);
  const visible =
    protectedCast && !reveal ? credits.filter((c) => !isActor(c)) : credits;
  const people = grouped(visible);
  const RevealIcon = reveal ? EyeOff : Eye;
  if (!credits.length) return null;
  return (
    <section>
      {people.length > 0 && (
        <HorizontalCarousel title={title}>
          {people.slice(0, 12).map(({ person: p, roles }) => (
            <PersonCard
              key={p.id}
              name={p.name}
              photo={p.photo}
              roles={[...roles].join(" · ")}
              onClick={() => setPerson(p.id)}
            />
          ))}
        </HorizontalCarousel>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {people.length > 0 && (
          <Button size="sm" onClick={() => setAll(true)}>
            See all {people.length} {people.length === 1 ? "person" : "people"}
          </Button>
        )}
        {protectedCast && (
          <Button
            size="sm"
            aria-pressed={reveal}
            onClick={() => setReveal(!reveal)}
          >
            <RevealIcon strokeWidth={1.5} />
            {reveal ? "Hide cast" : "Reveal cast"}
          </Button>
        )}
      </div>
      {all && (
        <CreditIndex
          credits={visible}
          onClose={() => setAll(false)}
          onSelect={setPerson}
        />
      )}
      {person !== undefined && (
        <ShowPerson id={person} onClose={() => setPerson(undefined)} />
      )}
    </section>
  );
}

function CreditIndex({
  credits,
  onClose,
  onSelect,
}: CreditProps & { onClose: () => void; onSelect: (id: number) => void }) {
  const [query, setQuery] = useState("");
  const [jobs, setJobs] = useState<string[]>([]);
  const [limit, setLimit] = useState(60);
  const options = [...new Set(credits.map((c) => c.job))].sort();
  const tokens = searchTokens(query);
  const people = grouped(
    credits.filter((c) => !jobs.length || jobs.includes(c.job)),
  ).filter(({ person, roles }) => {
    const text = normalizeSearchText(person.name + " " + [...roles].join(" "));
    return tokens.every((t) => text.includes(t));
  });
  return (
    <Dialog
      open
      title="Cast and crew"
      onClose={onClose}
      className="h-[min(44rem,90dvh)] max-w-2xl"
    >
      <div className="mb-4">
        <div
          data-show-controls=""
          className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2"
        >
          <SearchField
            label="Find a name, role or character…"
            placeholder="Search…"
            value={query}
            onChange={setQuery}
          />
          <div className="min-w-0 [&_[data-list-focus=filters]]:w-full [&_[data-list-focus=filters]]:justify-center pointer-coarse:[&_[data-list-focus=filters]]:text-sm [&_.glass]:w-[min(17rem,100vw-4rem)] [&_.glass_label]:[overflow-wrap:anywhere] [&_.glass>div:first-child]:max-h-[clamp(6rem,90dvh-13rem,18rem)] [&_.glass>div:first-child]:overscroll-contain">
            <FilterDropdown
              groups={[
                {
                  key: "job",
                  label: "Roles",
                  options: options.map((label) => ({ label, value: label })),
                },
              ]}
              activeFilters={{ job: jobs }}
              onFilterChange={(_, values) => setJobs(values)}
              onClearAll={() => setJobs([])}
            />
          </div>
        </div>
        <ActiveFilters
          chips={jobs.map((job) => ({
            key: "job",
            value: job,
            group: "Role",
            label: job,
          }))}
          onRemove={({ value }) => setJobs(jobs.filter((job) => job !== value))}
          onClearAll={() => setJobs([])}
        />
      </div>
      <ul className="divide-y divide-glass-border">
        {people.slice(0, limit).map(({ person: p, roles }) => (
          <li
            key={p.id}
            className="show-inset-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"
          >
            <button
              onClick={() => onSelect(p.id)}
              className="flex min-w-0 items-center gap-3 rounded-sm text-left only:col-span-full hover:text-accent-primary"
            >
              <div className="w-10 shrink-0">
                <Portrait name={p.name} photo={p.photo} />
              </div>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <div className="text-sm">{p.name}</div>
                <div className="text-xs text-fg-secondary">
                  {[...roles].join(" · ")}
                </div>
              </div>
            </button>
            {p.href && (
              <Link
                href={p.href}
                prefetch={false}
                aria-label={"View " + p.name + " in People"}
                data-tooltip="View in People"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-xs text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary sm:w-auto sm:text-command-ink sm:hover:bg-transparent"
              >
                <UserRound
                  className="size-4 sm:hidden"
                  aria-hidden
                  strokeWidth={1.5}
                />
                <span className="hidden sm:inline">View in People</span>
              </Link>
            )}
          </li>
        ))}
      </ul>
      {!people.length && (
        <p className="text-sm text-fg-secondary">No matching credits</p>
      )}
      {people.length > limit && (
        <Button className="mt-4" onClick={() => setLimit((n) => n + 60)}>
          Show more
        </Button>
      )}
    </Dialog>
  );
}
