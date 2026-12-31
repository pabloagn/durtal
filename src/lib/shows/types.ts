import type { WatchLog } from "./progress";
import type { MediaCrop } from "@/lib/utils/media-style";

export interface PersonPortrait {
  portrait?: string | null;
  portraitCrop?: MediaCrop | null;
}
export interface ShowCredit extends PersonPortrait {
  id: number; // TMDB person ID
  name: string;
  photo: string | null;
  job: string; // Actor, Guest Star, Director, Writer, Creator, etc.
  character?: string | null;
  episodes?: string[]; // episode IDs
  count?: number;
  href?: string; // canonical Durtal person when saved
}
export interface Hit extends PersonPortrait {
  id: number;
  title: string;
  year: number | null;
  poster: string | null;
  backdrop?: string | null;
  overview?: string;
  score?: number | null;
  votes?: number;
  popularity?: number;
  firstAir?: string;
  originalLanguage?: string;
  job?: string;
  knownFor?: string;
  media?: "tv" | "movie" | "person";
}
export interface ShowSearch {
  shows: Hit[];
  people: Hit[];
  page: number;
  pages: number;
  unavailable?: "shows" | "people";
}
export interface ShowEpisode {
  id: string;
  season: number;
  number: number;
  airDate: string | null;
  title: string;
  overview: string;
  still: string | null;
  runtime: number | null;
  score?: number | null;
  votes?: number;
}
export interface ShowSeason {
  id: string;
  number: number;
  title: string;
  poster: string | null;
  overview: string;
}
export interface ShowData extends Hit {
  productionCompanies?: string[];
  tagline?: string;
  streaming?: Record<string, string[]>;
  seriesType?: string;
  originalTitle: string;
  overview: string;
  backdrop: string | null;
  genres: string[];
  countries: string[];
  languages: string[];
  networks: string[];
  status: string;
  ended: boolean;
  seasons: ShowSeason[];
  episodes: ShowEpisode[];
  credits: ShowCredit[];
  posters: string[];
  backdrops: string[];
  related: Hit[];
  providers: Record<
    string,
    { link: string; stream: string[]; rent: string[]; buy: string[] }
  >;
  trailer?: string | null;
  homepage?: string | null;
  imdb?: string | null;
  extra?: Record<string, unknown>;
}
export interface SavedPerson extends PersonPortrait {
  id: string;
  href: string;
  name: string;
  photo: string | null;
  background: string | null;
  backgroundCrop?: MediaCrop | null;
}
export interface PersonData {
  href?: string;
  durtal?: SavedPerson;
  unavailable?: boolean;
  portraits?: { path: string; width?: number; height?: number }[];
  aliases?: string[];
  department?: string;
  birthplace?: string;
  deathday?: string | null;
  imdb?: string;
  id: number;
  name: string;
  photo: string | null;
  biography: string;
  birthday: string | null;
  credits: Hit[];
}
export type Shelf = WatchLog["shelf"] | "rewatching";
export type Status = Shelf | "finished" | "caught-up";
export interface Verdict {
  rating: number | null;
  review: string;
}
export interface ArtworkFrame {
  x: number;
  y: number;
  zoom: number;
}
export interface Show extends ShowData {
  defaultPoster?: string | null;
  defaultBackdrop?: string | null;
  posterFrame?: ArtworkFrame;
  backdropFrame?: ArtworkFrame;
  workId: string;
  slug: string;
  archived: boolean;
  favourite: boolean;
  anathema: boolean;
  rating: number | null;
  notes: string;
  tags: string[];
  collectionIds: string[];
  regions?: string[];
  customPoster?: string | null;
  customBackdrop?: string | null;
  revision: number;
  cycleEventIds?: string[];
  log: WatchLog;
  rewatching: boolean;
  reviews: Record<string, Verdict>; // keys "show", "season:<id>", "episode:<id>"
  ratings: { key: string; rating: number | null; at: string }[];
  statusLabel: Status;
  next: ShowEpisode | null;
  upcoming: ShowEpisode | null;
  count: number;
  aired: number;
  updatedAt: string;
}
export type ShowAction =
  | { type: "add"; id: number; shelf?: Shelf }
  | { type: "sync" | "refresh" | "archive" | "restore" | "delete"; id: number }
  | { type: "shelf"; id: number; shelf: Shelf }
  | { type: "watchAll"; id: number }
  | {
      type: "watch";
      id: number;
      episodeIds: string[];
      date: string | null;
      repeat?: boolean;
    }
  | { type: "history"; id: number; events: WatchLog["events"] }
  | {
      type: "undo";
      id: number;
      eventIds: string[];
      quick?: { requestId: string; revision: number };
    }
  | {
      type: "review";
      id: number;
      key: string;
      rating: number | null;
      review: string;
    }
  | {
      type: "edit";
      id: number;
      favourite?: boolean;
      anathema?: boolean;
      notes?: string;
      tags?: string[];
      collectionIds?: string[];
      originalCollectionIds?: string[];
      originalTags?: string[];
      newCollection?: string;
      poster?: string | null;
      backdrop?: string | null;
      posterFrame?: ArtworkFrame | null;
      backdropFrame?: ArtworkFrame | null;
    }
  | { type: "collection"; id: number; name: string };
export interface ShowLibrary {
  shows: Show[];
  collections: { id: string; name: string }[];
  today: string;
}

export interface Personal {
  /** Server-only, valid until the next revision. Omitted from backups. */
  quickUndo?: {
    requestId: string;
    shelf: WatchLog["shelf"];
    archived: boolean;
    previousCount: number;
  };
  posterFrame?: ArtworkFrame;
  backdropFrame?: ArtworkFrame;
  log: WatchLog;
  reviews: Record<string, Verdict>;
  ratings: Show["ratings"];
  poster?: string | null;
  backdrop?: string | null;
  rewatching: boolean;
  cycleEventIds?: string[];
}
export interface ShowSettings {
  spoilers: boolean;
  region: string;
  episodes: boolean;
  premieres: boolean;
  announcements: boolean;
  changes: boolean;
  watchlist: boolean;
  actors: boolean;
}
