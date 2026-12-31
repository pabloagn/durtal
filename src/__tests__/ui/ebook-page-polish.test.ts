import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { EbookHistory } from "@/components/ebooks/ebook-history";
import ReaderNotFound from "@/app/reader/not-found";
import { identifierLabel } from "@/lib/ebooks/identifier-label";

describe("e-book page presentation (SLN-1040)", () => {
  it("keeps Undo first even when an earlier transaction has a later clock time", () => {
    const html = renderToStaticMarkup(createElement(EbookHistory, {
      ebook: { historyTotal: 1, history: [{ id: "file", runId: "run", createdAt: "2023-01-01T00:00:00Z",
        host: "Upload", path: "fixture.epub", outcome: "stored", reason: null }] },
      decisions: [
        { id: "b", createdAt: "2021-01-01T00:00:00Z", action: "undo", message: null },
        { id: "a", createdAt: "2022-01-01T00:00:00Z", action: "exclude", message: null },
      ],
      decisionTotal: 2,
    }));
    expect(html.replace(/\s+/g, " ")).toMatch(/fixture\.epub.*Decision undone.*Set aside/);
  });

  it("gives the standalone reader not-found view exactly one page heading", () => {
    const html = renderToStaticMarkup(ReaderNotFound());
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toMatch(/<h1[^>]*>eBook not found<\/h1>/);
    expect(html).not.toContain("<h2");
    expect(html).toContain('href="/ebooks"');
  });

  it.each([["isbn13", "ISBN-13"], ["ISBN-10", "ISBN-10"], ["doi", "DOI"],
    ["mobi-asin", "Kindle ASIN"], ["custom_id", "Custom id"]])(
    "names the %s identifier as %s", (scheme, label) => {
      expect(identifierLabel(scheme)).toBe(label);
    },
  );
});
