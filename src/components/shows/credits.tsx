"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { HorizontalCarousel } from "@/components/shared/horizontal-carousel";
import { searchTokens, normalizeSearchText } from "@/lib/utils/search-text";
import type { ShowCredit } from "@/lib/shows/types";
import { Portrait } from "./common";
import { SearchField } from "./discover";
import { ShowPerson } from "./person";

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
            <button
              key={p.id}
              className="w-28 shrink-0 snap-start rounded-sm text-left hover:text-accent-primary"
              onClick={() => setPerson(p.id)}
            >
              <Portrait name={p.name} photo={p.photo} />
              <span className="mt-2 block text-sm [overflow-wrap:anywhere]">
                {p.name}
              </span>
              <span className="mt-0.5 line-clamp-2 text-xs text-fg-secondary [overflow-wrap:anywhere]">
                {[...roles].join(" · ")}
              </span>
            </button>
          ))}
        </HorizontalCarousel>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {people.length > 0 && (
          <Button size="sm" onClick={() => setAll(true)}>
            See all {people.length} {people.length === 1 ? "person" : "people"}
          </Button>
        )}
        {protectedCast && (
          <Button variant="ghost" size="sm" onClick={() => setReveal(!reveal)}>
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
  const [job, setJob] = useState("");
  const [limit, setLimit] = useState(60);
  const jobs = [...new Set(credits.map((c) => c.job))].sort();
  const tokens = searchTokens(query);
  const people = grouped(credits.filter((c) => !job || c.job === job)).filter(
    ({ person, roles }) => {
      const text = normalizeSearchText(
        person.name + " " + [...roles].join(" "),
      );
      return tokens.every((t) => text.includes(t));
    },
  );
  return (
    <Dialog open title="Cast and crew" onClose={onClose}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="min-w-[min(14rem,100%)] flex-1">
          <SearchField
            label="Find a name, role or character…"
            placeholder="Name or role…"
            value={query}
            onChange={setQuery}
          />
        </div>
        <Select
          compact
          ariaLabel="Role"
          options={[
            { value: "", label: "All roles" },
            ...jobs.map((label) => ({ label, value: label })),
          ]}
          value={job}
          onChange={(e) => setJob(e.target.value)}
        />
      </div>
      <ul className="divide-y divide-glass-border">
        {people.slice(0, limit).map(({ person: p, roles }) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 py-2">
            <button
              onClick={() => onSelect(p.id)}
              className="flex min-w-[min(11rem,100%)] flex-1 items-center gap-3 text-left hover:text-accent-primary"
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
                className="text-command text-xs pointer-coarse:py-3"
              >
                View in People
              </Link>
            )}
          </li>
        ))}
      </ul>
      {!people.length && (
        <p className="text-sm text-fg-secondary">No matching credits</p>
      )}
      {people.length > limit && (
        <Button onClick={() => setLimit((n) => n + 60)}>Show more</Button>
      )}
    </Dialog>
  );
}
