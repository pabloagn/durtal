// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NumberTiles } from "@/components/reading/stats-parts";

it("preserves complete values and their labels, including zero and missing counts", () => {
  const tiles = [
    { label: "Pages", value: "1,002,000" },
    { label: "A long label for a very large count", value: "9,007,199,254,740,991" },
    { label: "Books", value: "0" },
    { label: "Average rating", value: "None" },
    { label: "No page counts yet", value: "\u2014" },
    { label: "Average length", value: "330 p." },
    { label: "Read", value: "99.9%" },
    { label: "Not recorded", value: "" },
  ];
  const document = new DOMParser().parseFromString(
    renderToStaticMarkup(createElement(NumberTiles, { tiles })),
    "text/html",
  );
  const list = document.querySelector("dl[data-stats-numbers]")!;

  expect(Array.from(list.children, (row) => ({
    label: row.querySelector("dt")?.textContent,
    value: row.querySelector("dd")?.textContent,
  }))).toEqual(tiles);
});
