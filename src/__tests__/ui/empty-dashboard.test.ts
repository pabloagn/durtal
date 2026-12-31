// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "fs";
import path from "path";

// SLN-1184 (empty-library survey, items 4 and 9): an empty catalogue's
// dashboard is one state with a purpose sentence, equal add links
// to the other collections, not ten zeros; Statistics says what it counts.

import { EmptyCatalogue } from "@/components/domains/empty-catalogue";
import { NoOwnedBooks } from "@/components/statistics/no-owned-books";
import { NO_OWNED_BOOKS, libraryTile } from "@/lib/statistics/tiles";

const render = (node: ReactElement) => new DOMParser().parseFromString(renderToStaticMarkup(node), "text/html");
const source = (file: string) => readFileSync(path.resolve(__dirname, "../..", file), "utf8");

describe("the empty dashboard", () => {
  it("offers one equal action per medium", () => {
    const page = render(createElement(EmptyCatalogue));
    expect(page.querySelector("h2")?.textContent).toBe("Nothing catalogued yet");
    expect(page.body.textContent).toContain("Your latest additions, ratings and favourites");
    const links = [...page.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
    expect(links).toEqual([
      ["Add book", "/library/new"],
      ["Add perfume", "/perfumes/new"],
      ["Add film", "/films/new"],
      ["Add show", "/shows/new"],
      ["Add painting", "/paintings/new"],
    ]);
    expect(new Set([...page.querySelectorAll("a")].map((a) => a.className)).size).toBe(1);
  });

  it("offers a scoped start without redirecting an empty module to Books", () => {
    const page = render(createElement(EmptyCatalogue, { scope: "show" }));
    expect(page.querySelector("h2")?.textContent).toBe("No shows yet");
    expect([...page.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/shows/new"]);
  });

  it("replaces the global index and header actions only for a fully empty catalogue", () => {
    const page = source("app/(catalogue)/page.tsx");
    const content = page.slice(page.indexOf("async function DashboardContent"));
    expect(content).toMatch(/await Promise\.all\(\[\s*catalogueIsEmpty\(\),/);
    expect(content).toMatch(/if \(empty\) \{\s*await shelves;\s*return <EmptyCatalogue \/>;/);
    expect(content.indexOf("<LibraryIndex")).toBeLessThan(content.indexOf("<DashboardShelves"));
    expect(page).toContain("(await catalogueIsEmpty()) ? null : <DashboardActions scope={scope} />");
    expect(page).not.toContain("DomainAddLink");
  });
});

describe("Statistics before a book is owned", () => {
  it("says what it counts on the dashboard and on its page, with Add book where the header has none", () => {
    const block = render(createElement(NoOwnedBooks, { heading: "h3" }));
    expect(block.querySelector("h3")?.textContent).toBe(NO_OWNED_BOOKS.title);
    expect(block.body.textContent).toContain("These numbers count the books you own: those with a copy in one of your locations.");
    // The Books dashboard already has Add in its header
    expect(block.querySelector("a")).toBeNull();
    const page = render(createElement(NoOwnedBooks, { heading: "h2" }));
    expect(page.querySelector("h2")?.textContent).toBe(NO_OWNED_BOOKS.title);
    expect(page.querySelector("a")?.getAttribute("href")).toBe("/library/new");
    expect(source("components/statistics/dashboard-statistics.tsx")).toContain('<NoOwnedBooks heading="h3" />');
    expect(source("app/(catalogue)/statistics/page.tsx")).toContain('<NoOwnedBooks heading="h2" />');
  });

  it("reads a tile the same way in both", () => {
    const numbers = { books: 1, editions: 1, copies: 1, pages: 1450, authors: 1, publishers: 0, languages: 1, countries: 0 };
    expect(libraryTile("pages", numbers)).toEqual({ label: "Pages", value: "1,450" });
    expect(libraryTile("pages", numbers, "Pages on your shelves")).toEqual({ label: "Pages on your shelves", value: "1,450" });
    expect(libraryTile("pages", { ...numbers, pages: 0 })).toEqual({ label: "No page counts yet", value: "—" });
    expect(libraryTile("countries", numbers)).toEqual({ label: "Authors' countries", value: "0" });
  });
});
