import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "fs";
import path from "path";

// SLN-795: the dashboard's Statistics reads start with its first ones.
// SLN-1315: they are one statement, the busiest year read with the rest

const calls = vi.hoisted(() => [] as { parts: readonly string[]; options: unknown }[]);
vi.mock("@/lib/statistics/library", () => ({
  libraryStatistics: (parts: readonly string[], options: unknown) => {
    calls.push({ parts, options });
    return new Promise(() => {});
  },
}));

import { DashboardStatistics, bookStatisticsReads } from "@/components/statistics/dashboard-statistics";

describe("the dashboard's Statistics reads", () => {
  it("leaves an unrated selection unscored and omits a chart with no recent activity", () => {
    const html = renderToStaticMarkup(createElement(DashboardStatistics, {
      numbers: {
        total: 3, rated: 0, favourites: 1, average: null,
        additions: [{ month: "2026-11", count: 0 }, { month: "2026-12", count: 0 }],
      },
    }));
    expect(html).toContain("No ratings yet");
    expect(html).toContain("Favourites");
    expect(html).not.toContain("0 / 5");
    expect(html).not.toContain("Monthly additions");
  });

  it("fetch book details together, including the busiest year", () => {
    bookStatisticsReads();
    expect(calls).toEqual([{ parts: ["numbers", "written", "breakdown", "busiest"], options: { busiest: 1 } }]);
  });

  it("start together and keep book-specific charts on the Books selection", () => {
    const source = readFileSync(path.resolve(__dirname, "../../app/(catalogue)/page.tsx"), "utf8");
    const content = source.slice(source.indexOf("async function DashboardContent"));
    expect(content.indexOf("bookStatisticsReads()")).toBeGreaterThan(-1);
    expect(content.indexOf("bookStatisticsReads()")).toBeLessThan(content.indexOf("await"));
    expect(content).toContain('scope === "book" ? bookStatisticsReads() : null');
    expect(content).toContain("dashboardNumbers(scope)");
    expect(content).toContain("<DashboardStatistics numbers={numbers} />");
    expect(content).toContain("<BookStatistics reads={books} />");
  });
});
