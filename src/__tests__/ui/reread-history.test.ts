// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RereadHistory } from "@/components/reading/reread-history";

const title = "A full title with a long subtitle and an unbrokenidentifierthatmustremainreadable";
const href = "/library/a-full-title";
function render(reads: (number | null)[]) {
  return new DOMParser().parseFromString(
    renderToStaticMarkup(createElement(RereadHistory, { title, href, reads })),
    "text/html",
  );
}

it("keeps short ordered histories visible, including unrated entries and half ratings", () => {
  const doc = render([4, null, 4.5]);
  expect(doc.querySelector("a")?.textContent).toBe(title);
  expect(doc.querySelector("a")?.getAttribute("href")).toBe(href);
  expect(doc.querySelector("details")).toBeNull();
  expect(doc.querySelector("p")?.textContent).toBe("4 · unrated · 4.5");
});

it("uses a named native disclosure from the fourth reading and retains all 278 values in order", () => {
  for (const length of [4, 278]) {
    const reads = Array.from({ length }, (_, index) => [null, 0.5, 4, 4.5, 5][index % 5]);
    const doc = render(reads);
    expect(doc.querySelector("a")?.textContent).toBe(title);
    expect(doc.querySelector("details")?.hasAttribute("open")).toBe(false);
    expect(doc.querySelector("summary")?.getAttribute("aria-label")).toBe(`Rating history for ${title}, ${length} readings`);
    expect(doc.querySelector("details p")?.textContent).toBe("Ratings in reading order: " + reads.map((rating) => rating === null ? "unrated" : String(rating)).join(" · "));
    expect(doc.querySelectorAll("details li")).toHaveLength(0);
  }
});

it("distinguishes an absent history from recorded unrated readings", () => {
  expect(render([]).querySelector("p")?.textContent).toBe("No reading history");
  expect(render([null, null]).querySelector("p")?.textContent).toBe("unrated · unrated");
  const longUnrated = render(Array.from({ length: 278 }, () => null));
  expect(longUnrated.querySelector("details p")?.textContent).toBe("Ratings in reading order: " + Array(278).fill("unrated").join(" · "));
});
