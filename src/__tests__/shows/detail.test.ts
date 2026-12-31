// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ShowDetail } from "@/components/shows/detail";
import { Episodes } from "@/components/shows/episodes";
import { showFilterHref } from "@/lib/shows/library-filters";
import { tracked, today } from "./fixture";

vi.mock("next/font/google", () => ({ EB_Garamond: () => ({ className: "" }) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/shows/tmdb-88",
  useRouter: () => ({}),
}));
const submit = vi.fn();
let show: ReturnType<typeof tracked>;
vi.mock("@/components/shows/provider", () => ({
  useShows: () => ({
    today,
    shows: [show],
    collections: [],
    busy: false,
    act: submit,
    settings: { spoilers: true, region: "MX" },
  }),
}));

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(
    false,
  );
  show = tracked();
  submit.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("connects the show record with regional streaming, production, audience and people filters", () => {
  show.tagline = "The story begins.";
  show.score = 8.2;
  show.votes = 42;
  show.credits[0].job = "Creator";
  show.productionCompanies = ["Studio & Co."];
  show.providers = {
    MX: {
      stream: ["Stream +"],
      rent: ["Rent here"],
      buy: ["Buy here"],
      link: "https://www.themoviedb.org",
    },
  };
  act(() => root.render(createElement(ShowDetail, { id: show.id })));
  const hrefs = [...host.querySelectorAll("a")].map((a) =>
    a.getAttribute("href"),
  );
  expect(host.textContent).toContain(show.tagline);
  expect(hrefs).toContain(showFilterHref("credit", "56"));
  expect(hrefs).toContain(showFilterHref("score", "8–8.9"));
  expect(hrefs).toContain(showFilterHref("streaming", "MX:Stream +"));
  expect(hrefs).toContain(showFilterHref("company", "Studio & Co."));
  expect(hrefs).not.toContain(showFilterHref("streaming", "MX:Rent here"));
  expect(hrefs).not.toContain(showFilterHref("streaming", "MX:Buy here"));
  for (const hash of hrefs.filter((href) => href?.startsWith("#")))
    expect(host.querySelector(hash!)).not.toBeNull();
});

it("moves focus between show sections without adding history entries before Back", () => {
  act(() => root.render(createElement(ShowDetail, { id: show.id })));
  const replace = vi
    .spyOn(window.history, "replaceState")
    .mockImplementation(() => {});
  const push = vi.spyOn(window.history, "pushState");
  for (const id of ["episodes", "cast", "details"]) {
    const section = host.querySelector<HTMLElement>("#" + id)!;
    section.scrollIntoView = vi.fn();
    act(() =>
      host.querySelector<HTMLAnchorElement>(`nav a[href="#${id}"]`)!.click(),
    );
    expect(replace).toHaveBeenLastCalledWith(null, "", "#" + id);
    expect(section.scrollIntoView).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(section);
  }
  expect(push).not.toHaveBeenCalled();
});

it("opens Up next without logging a watch, and protects its still, title and score until revealed", () => {
  show.next = show.episodes[0] = {
    ...show.episodes[0],
    title: "The answer",
    score: 8.2,
    votes: 12,
  };
  act(() => root.render(createElement(ShowDetail, { id: show.id })));
  const quick = host.querySelector<HTMLButtonElement>(
    '[aria-label="View S01 · E01 details"]',
  );
  act(() => quick!.click());
  const dialog = host.querySelector("dialog")!;
  expect(dialog.textContent).not.toContain("The answer");
  expect(dialog.textContent).not.toContain("TMDB");
  expect(dialog.querySelector("img")).toBeNull();
  const reveal = [...dialog.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Reveal episode details"),
  );
  act(() => reveal!.click());
  expect(dialog.textContent).toContain("The answer");
  expect(dialog.textContent).toContain("TMDB 8.2 / 10");
  expect(dialog.querySelector("img")?.srcset).toContain("2x");
  expect(host.querySelector("#episodes ol img")).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it("shows complete season runtimes and sends long seasons straight to the next episode’s range", () => {
  show.episodes = Array.from({ length: 101 }, (_, i) => ({
    ...show.episodes[0],
    id: String(i + 1),
    number: i + 1,
    airDate: i === 100 ? "2006-01-01" : "2005-01-01",
    runtime: 60,
  }));
  show.next = show.episodes[100];
  act(() => root.render(createElement(Episodes, { show })));
  expect(host.textContent).toContain("2005–2006 · 101 episodes · 101 h 00 min");
  expect(host.querySelector("ol")?.start).toBe(101);
  expect(host.querySelector("ol")?.textContent).toContain("Up next");
  expect(host.querySelectorAll("ol li")).toHaveLength(1);
  show.episodes[0].runtime = null;
  act(() => root.render(createElement(Episodes, { show })));
  expect(host.textContent).not.toContain("100 h 00 min");
  expect(host.textContent).not.toContain("101 h 00 min");
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Episode range"]')!
      .click(),
  );
  const first = host.querySelector<HTMLElement>('[role="option"]');
  act(() => first!.click());
  expect(host.querySelector("ol")?.start).toBe(1);
  expect(host.querySelectorAll("ol li")).toHaveLength(50);
});
