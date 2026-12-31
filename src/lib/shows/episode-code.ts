import type { Episode } from "./progress";

export function code(e: Pick<Episode, "season" | "number">) {
  return (
    (e.season === 0
      ? "Special "
      : "S" + String(e.season).padStart(2, "0") + " · E") +
    String(e.number).padStart(2, "0")
  );
}
