import { initial, measure } from "@/lib/shows/tracking";
import type { Show, ShowData } from "@/lib/shows/types";

export const today = "2026-01-02";
export const series: ShowData = {
  id: 88,
  title: "Example",
  originalTitle: "Échantillon",
  year: 2005,
  poster: "/original.jpg",
  backdrop: null,
  overview: "An example.",
  genres: ["Drama"],
  countries: ["FR"],
  languages: ["fr"],
  networks: [],
  status: "Ended",
  ended: true,
  seasons: [
    { id: "91", number: 1, title: "Season 1", poster: null, overview: "" },
  ],
  episodes: [1, 2].map((i) => ({
    id: String(i),
    season: 1,
    number: i,
    airDate: "2005-01-0" + i,
    title: "Episode " + i,
    overview: "Secret",
    still: "/still.jpg",
    runtime: 45,
  })),
  credits: [
    {
      id: 56,
      job: "Director",
      name: "An Example",
      episodes: ["1", "2"],
      photo: null,
    },
  ],
  posters: ["/original.jpg", "/alternate.jpg"],
  backdrops: ["/sky.jpg"],
  related: [],
  providers: {},
  extra: { snapshot: "only on server" },
};
export function tracked(): Show {
  const p = initial("test");
  return {
    ...series,
    ...p,
    ...measure(series, p, today),
    workId: "test",
    slug: "tmdb-88",
    updatedAt: "",
    archived: false,
    favourite: false,
    anathema: false,
    rating: null,
    notes: "",
    tags: [],
    collectionIds: [],
    revision: 1,
  };
}
