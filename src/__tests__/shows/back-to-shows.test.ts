import { expect, it } from "vitest";
import { showsOrigin } from "@/components/shows/back-to-shows";

it("keeps repeated facets, sort and page but does not reopen the person dialog or focus search", () => {
  expect(
    showsOrigin(
      "view=library&genre=Drama&genre=Comedy&q=x&sort=year&page=3&person=5&focus=1",
    ),
  ).toEqual({
    href: "/shows?view=library&genre=Drama&genre=Comedy&q=x&sort=year&page=3",
    label: "library",
  });
  expect(showsOrigin("person=4").href).toBe("/shows");
  expect(showsOrigin("q=actor").label).toBe("Discover");
});
