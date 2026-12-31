import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import type { PersonWorkCredit } from "@/lib/actions/authors";

// A person's page, rendered with its data mocked. Design polish 2: each role
// is a line that names its count ("Author · 2 books"). SLN-793: the roles
// keep one order, Author first, whatever the titles.
const { data, card, stub, notes, suggestions, shows } = vi.hoisted(() => ({
  data: { credits: [] as PersonWorkCredit[], translator: false },
  notes: vi.fn(async () => ({ quotes: 0, notes: 0, translatedQuotes: 2, translatedNotes: 0 })),
  suggestions: vi.fn(async () => 0),
  shows: vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, { id }]))),
  card: (kind: string) => async (ids: string[]) => ids.map((id) => ({ id, kind })),
  stub: (name: string) => ({ [name]: () => null }),
}));

vi.mock("@/lib/actions/authors", () => ({
  getAuthorBySlug: async (slug: string) => ({
    id: "00000000-0000-4000-8000-000000000001", slug, name: "Ana Example", editionContributors: data.translator ? [{ role: "translator", edition: { id: "e1", title: "Translation" } }] : [], media: [],
    isFavourite: false, country: null,
  }),
  getPersonBooks: async () => [],
  getPersonBookCards: async () => [],
  getPersonWorkCredits: async () => data.credits,
}));
vi.mock("@/lib/actions/reading-notes", () => ({ getPersonNoteCounts: notes }));
vi.mock("@/lib/ebooks/review-queue/suggestions", () => ({ getAuthorEbookSuggestionCount: suggestions }));
vi.mock("@/lib/ebooks/catalogue-availability", () => ({ catalogueAvailability: async () => new Map() }));
vi.mock("@/lib/shows/people", () => ({
  personTelevision: async () => data.credits.some((c) => c.kind === "show") ? {
    href: "/shows?person=234",
    photo: null,
    byShow: new Map([["s1", { episodes: 2, views: 3, minutes: 90, characters: ["Rose"] }]]),
  } : null,
}));
vi.mock("@/lib/catalogue/related-tiles", () => ({
  loadRelatedTiles: shows,
}));
vi.mock("@/components/domains/domain-tile", () => ({
  DomainTileCard: ({ tile }: { tile: { id: string } }) => createElement("div", { "data-card": tile.id }),
}));
vi.mock("@/lib/catalogue/film-store", () => ({ loadFilmCards: card("film") }));
vi.mock("@/lib/catalogue/perfume-store", () => ({ loadPerfumeCards: card("perfume") }));
vi.mock("@/lib/catalogue/painting-store", () => ({ loadPaintingCards: card("painting") }));
vi.mock("@/components/films/film-card", () => ({ FilmCard: ({ film }: { film: { id: string } }) => createElement("div", { "data-card": film.id }) }));
vi.mock("@/components/perfumes/perfume-card", () => stub("PerfumeCard"));
vi.mock("@/components/paintings/painting-card", () => stub("PaintingCard"));
vi.mock("@/components/books/book-card", () => stub("BookCard"));
vi.mock("../../app/(catalogue)/people/[slug]/author-detail-header", () => stub("AuthorDetailHeader"));
vi.mock("@/components/activity/activity-timeline", () => stub("ActivityTimeline"));
// The page starts the gallery's reads early (#393)
vi.mock("@/components/shared/gallery-section", () => ({ ...stub("GallerySection"), preloadGallery: () => {} }));
vi.mock("@/components/shortcuts/copy-shortcuts", () => stub("CopyShortcuts"));
vi.mock("@/components/ebooks/ebook-suggestion-line", () => stub("EbookSuggestionLine"));
vi.mock("@/components/reading/reading-tab-switch", () => stub("ReadingTabSwitch"));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/components/shared/prose", () => stub("Prose"));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }));

import AuthorDetailPage from "@/app/(catalogue)/people/[slug]/page";

const credit = (kind: PersonWorkCredit["kind"], roleId: string, role: string, workId: string, title: string): PersonWorkCredit =>
  ({ kind, roleId, role, workId, title, slug: null });

async function render(credits: PersonWorkCredit[], translator = false) {
  data.credits = credits;
  data.translator = translator;
  const page = await AuthorDetailPage({ params: Promise.resolve({ slug: "ana-example" }), searchParams: Promise.resolve({}) });
  const stream = await renderToReadableStream(page);
  await stream.allReady;
  const html = await new Response(stream).text();
  const lines = [...html.matchAll(/<span[^>]*data-person-credit=""[^>]*>([^<]*)<\/span>/g)].map((m) => m[1].replaceAll("&#x27;", "'"));
  return { html, lines };
}

describe("a person's credits", () => {
  it("lists Author first when the first title is a translation", async () => {
    // Credits arrive in title order: "A Season in Hell" (translated) before "Zone" (written)
    const { lines } = await render([
      credit("book", "book.edition.translator", "Translator", "w1", "A Season in Hell"),
      credit("book", "book.edition.editor", "Editor", "w2", "Barnabooth"),
      credit("book", "book.author", "Author", "w3", "Zone"),
      credit("book", "book.author", "Author", "w4", "Zuleika"),
    ]);
    expect(lines).toEqual(["Author · 2 books", "Translator · 1 book", "Editor · 1 book"]);
  });

  it("skips reading queries for TV-only credits and preserves translated quotes without authored books", async () => {
    notes.mockClear();
    suggestions.mockClear();
    shows.mockClear();
    const tv = await render([credit("show", "show.cast", "Cast", "s1", "Utopia")]);
    expect(tv.html).toContain('data-card="s1"');
    expect(shows).toHaveBeenCalledTimes(1);
    expect(notes).not.toHaveBeenCalled();
    expect(suggestions).not.toHaveBeenCalled();
    const translation = await render([credit("book", "book.edition.translator", "Translator", "w1", "Book")], true);
    expect(notes).toHaveBeenCalledTimes(1);
    expect(suggestions).not.toHaveBeenCalled();
    expect(shows).toHaveBeenCalledTimes(1);
    expect(translation.html).toContain('href="/reading/notes?translator=00000000-0000-4000-8000-000000000001">2 quotes</a>');
  });

  it("links a filmography and keeps repeat viewings separate from roles", async () => {
    const { html, lines } = await render([
      credit("show", "show.writer", "Writer", "s1", "Utopia"),
      credit("show", "show.cast", "Cast", "s1", "Utopia"),
    ]);
    expect(lines).toEqual(["Cast · 1 show", "Writer · 1 show"]);
    expect(html).toContain('href="/shows?person=234"');
    expect(html).toContain("2 episodes · 1h 30m · 1 rewatch");
    expect(html).toContain("Rose");
    expect(html.match(/data-card="s1"/g)).toHaveLength(1);
  });

  it("keeps one fixed order for films, in the summary and under each card", async () => {
    const { lines, html } = await render([
      credit("film", "film.cast", "Cast", "f1", "Alphaville"),
      credit("film", "film.screenwriter", "Screenwriter", "f1", "Alphaville"),
      credit("film", "film.director", "Director", "f1", "Alphaville"),
      credit("film", "film.director", "Director", "f2", "Weekend"),
    ]);
    expect(lines).toEqual(["Director · 2 films", "Screenwriter · 1 film", "Cast · 1 film"]);
    // The caption is the second row of the card's own cell (SLN-1019)
    expect(html).toMatch(/data-card="f1"><\/div><\/div><p[^>]*>Director, Screenwriter, Cast<\/p>/);
  });

  it("puts a role added later after the seeded ones, by its label", async () => {
    const { lines } = await render([
      credit("book", "book.custom.blurb", "Blurb", "w1", "Aurora"),
      credit("book", "book.edition.other", "Other", "w2", "Bruges"),
      credit("book", "book.author", "Author", "w3", "Cities"),
    ]);
    expect(lines).toEqual(["Author · 1 book", "Other · 1 book", "Blurb · 1 book"]);
  });
});
