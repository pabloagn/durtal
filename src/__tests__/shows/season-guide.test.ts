// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { seasonChoices, SeasonPicker } from "@/components/shows/season-picker";
import { Episodes } from "@/components/shows/episodes";
import { Credits } from "@/components/shows/credits";
import { PersonCard } from "@/components/shows/person-card";
import { tracked, today, series } from "./fixture";

vi.mock("next/font/google", () => ({ EB_Garamond: () => ({ className: "" }) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
const settings = { spoilers: true };
const submit = vi.fn();
vi.mock("@/components/shows/provider", () => ({
  useShows: () => ({ today, settings, busy: false, act: submit }),
}));

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Image decoding is outside this DOM test. Keep the real thumbnail markup
  // pending so its visibility reflects the user's spoiler preference.
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(
    false,
  );
  settings.spoilers = true;
  submit.mockReset().mockResolvedValue(null);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function season(number: number) {
  return { ...series.seasons[0], id: String(number), number };
}

it("keeps specials last, separates aired episodes from upcoming ones and counts each watched episode once", () => {
  const show = tracked();
  show.seasons = [season(0), season(10), season(2), season(1)];
  const ep = show.episodes[0];
  show.episodes = [
    ...show.episodes,
    { ...ep, season: 0, id: "special" },
    { ...ep, season: 10, id: "later", airDate: "2028-01-01" },
    { ...ep, season: 2, id: "tbc", airDate: null },
  ];
  const choices = seasonChoices(
    show,
    today,
    new Set(["1", "1", "later", "special"]),
  );
  expect(choices.map((s) => [s.number, s.watched, s.aired])).toEqual([
    [1, 1, 2],
    [2, 0, 0],
    [10, 0, 0],
    [0, 1, 1],
  ]);
  expect(show.seasons[0].number).toBe(0);
});

it("opens a long guide on the selected season with a single keyboard stop and supports arrows, Home, End and touch", () => {
  const shows = {
    ...series,
    seasons: Array.from({ length: 51 }, (_, i) => season(i)),
  };
  const options = seasonChoices(shows, today, new Set(["1"]));
  function Guide() {
    const [value, setValue] = useState(49);
    return createElement(SeasonPicker, {
      seasons: options,
      value,
      onChange: setValue,
    });
  }
  act(() => root.render(createElement(Guide)));
  const active = () =>
    host.querySelector<HTMLButtonElement>("[role=radio][aria-checked=true]")!;
  function key(key: string) {
    act(() => {
      active().dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(active());
    expect(host.querySelectorAll('[role=radio][tabindex="0"]')).toHaveLength(1);
    return active().getAttribute("aria-label");
  }
  expect(active().getAttribute("aria-label")).toBe("Season 49");
  expect(key("ArrowRight")).toBe("Season 50");
  expect(key("End")).toBe("Specials");
  expect(key("ArrowRight")).toBe("Season 1");
  expect(key("ArrowLeft")).toBe("Specials");
  expect(key("Home")).toBe("Season 1");
  const description = document.getElementById(
    active().getAttribute("aria-describedby")!,
  );
  expect(description?.textContent).toBe("1 of 2 aired episodes watched");
  act(() =>
    host.querySelector<HTMLButtonElement>('[aria-label="Season 9"]')!.click(),
  );
  expect(active().getAttribute("aria-label")).toBe("Season 9");
});

it("opens on the next regular season, reveals unviewed thumbnails locally and hides them again on changing seasons", () => {
  const show = tracked();
  show.seasons = [season(0), season(1), season(2)];
  const next = {
    ...show.episodes[0],
    id: "next",
    title: "Hidden title",
    season: 2,
  };
  show.episodes = [...show.episodes, next];
  show.next = next;
  act(() => root.render(createElement(Episodes, { show })));
  expect(
    host.querySelector("[aria-checked=true]")?.getAttribute("aria-label"),
  ).toBe("Season 2");
  expect(host.textContent).not.toContain("Hidden title");
  expect(host.querySelector("ol img")).toBeNull();
  const reveal = [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Reveal titles & thumbnails"),
  );
  act(() => reveal!.click());
  expect(host.textContent).toContain("Hidden title");
  expect(host.querySelector("ol img")).not.toBeNull();
  act(() =>
    host.querySelector<HTMLButtonElement>('[aria-label="Season 1"]')!.click(),
  );
  expect(host.querySelector("ol img")).toBeNull();
  expect(host.textContent).toContain("Reveal titles & thumbnails");
  expect(host.textContent).toContain("Mark episodes watched");
});

it("keeps each thumbnail and its action inside one inset row, including upcoming episodes", () => {
  const show = tracked();
  show.episodes = [
    ...show.episodes,
    { ...show.episodes[0], number: 3, id: "future", airDate: "2099-10-01" },
  ];
  act(() => root.render(createElement(Episodes, { show })));
  const rows = host.querySelectorAll("#episodes ol > li");
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row.classList.contains("show-inset-row")).toBe(true);
    expect(row.firstElementChild?.getAttribute("aria-label")).toMatch(/^View /);
  }
  expect(rows[0].querySelector("button[aria-pressed]")).toBeTruthy();
  expect(rows[2].querySelector("button[aria-pressed]")).toBeNull();
});

it("keeps thumbnails visible when the user has switched spoiler protection off", () => {
  settings.spoilers = false;
  const show = tracked();
  act(() => root.render(createElement(Episodes, { show })));
  expect(host.querySelectorAll("ol img")).toHaveLength(2);
  expect(host.textContent).not.toContain("Reveal titles & thumbnails");
});

it("uses only the current rewatch for progress and retains known thumbnails from earlier viewings", () => {
  const show = tracked();
  show.log = {
    ...show.log,
    events: [
      { id: "before", episodeId: "1", watchedOn: null },
      { id: "this-time", episodeId: "2", watchedOn: today },
    ],
  };
  show.rewatching = true;
  show.cycleEventIds = ["this-time"];
  act(() => root.render(createElement(Episodes, { show })));
  expect(host.textContent).toContain("1 of 2 aired episodes watched");
  expect(host.querySelectorAll("ol img")).toHaveLength(2);
  expect(host.textContent).not.toContain("Reveal titles & thumbnails");
});

it("starts bulk logging on the current season and only logs specials when selected explicitly", async () => {
  const show = tracked();
  show.seasons = [season(0), season(1)];
  show.episodes = [
    ...show.episodes,
    { ...show.episodes[0], id: "special", season: 0 },
  ];
  act(() => root.render(createElement(Episodes, { show })));
  const mark = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "Mark episodes watched",
  );
  act(() => mark!.click());
  const dialog = host.querySelector("dialog")!;
  expect(
    dialog.querySelector("[aria-checked=true]")?.getAttribute("aria-label"),
  ).toBe("Season 1");
  expect(dialog.textContent).toContain("2 episodes to log");
  act(() =>
    dialog.querySelector<HTMLButtonElement>('[aria-label="Specials"]')!.click(),
  );
  expect(dialog.textContent).toContain("1 episode to log");
  const save = [...dialog.querySelectorAll("button")].find(
    (b) => b.textContent === "Log 1 episode",
  );
  await act(async () => {
    save!.click();
  });
  expect(host.querySelector("dialog")).toBeNull();
  expect(submit).toHaveBeenCalledOnce();
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({ type: "watch", episodeIds: ["special"] }),
  );
});

it("gives long cast names, multiple roles and missing photos the same shelf slots and exposes all text", () => {
  const name = "A person with a long name that would wrap over many lines";
  const role = "Executive Producer";
  act(() =>
    root.render(
      createElement(Credits, {
        credits: [
          { id: 1, name, job: role, photo: null },
          { id: 1, name, job: "Creator", photo: null },
          {
            id: 2,
            name: "Lee",
            job: "Actor",
            photo: "/headshot.jpg",
            character: "Alex",
          },
        ],
      }),
    ),
  );
  const cards = [
    ...host.querySelectorAll<HTMLButtonElement>("button[data-tooltip]"),
  ].filter((b) => b.querySelector(".grayscale"));
  expect(cards).toHaveLength(2);
  expect(cards[0].getAttribute("aria-label")).toBe(
    name + " · " + role + " · Creator",
  );
  expect(cards[1].getAttribute("aria-label")).toBe("Lee · Alex");
  for (const card of cards) {
    expect(card.classList.contains("justify-start")).toBe(true);
    expect(card.querySelectorAll(":scope > span.line-clamp-2")).toHaveLength(2);
    expect(
      [...card.querySelectorAll(":scope > span")].every((s) =>
        s.classList.contains("h-[2lh]"),
      ),
    ).toBe(true);
  }
  const select = vi.fn();
  act(() =>
    root.render(
      createElement(PersonCard, { name, photo: null, onClick: select }),
    ),
  );
  const result = host.querySelector("button")!;
  expect(result.getAttribute("aria-label")).toBe(name);
  act(() => result.click());
  expect(select).toHaveBeenCalledOnce();
});
