import { countLabel } from "@/lib/utils/format";
import { formatAverageRating } from "@/lib/utils/rating";
import type { Hit } from "./types";

type Audience = Pick<Hit, "score" | "votes">;

export function tmdbScore({ score, votes }: Audience) {
  return score && votes !== 0 ? score : null;
}

export function audienceLabel(data: Audience) {
  const score = tmdbScore(data);
  if (score == null) return null;
  return (
    formatAverageRating(score) +
    " / 10" +
    (data.votes ? " · " + countLabel(data.votes, "vote") : "")
  );
}

export function popularityLabel(value?: number) {
  return value?.toLocaleString("en", { maximumFractionDigits: 2 });
}
