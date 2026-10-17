import Link from "next/link";
import { n } from "@/lib/reading/charts";
import { formatRating } from "@/lib/utils/rating";

/** A compact re-read row; the native disclosure keeps every rating available. */
export function RereadHistory({ title, href, reads }: { title: string; href: string; reads: (number | null)[] }) {
  const history = reads.map((rating) => rating === null ? "unrated" : formatRating(rating)).join(" · ");
  return (
    <li className="min-w-0 space-y-1">
      <Link href={href} className="block min-w-0 [overflow-wrap:anywhere] text-command touch-hit pointer-coarse:my-0 pointer-coarse:py-3">
        {title}
      </Link>
      {reads.length > 3 ? (
        <details className="min-w-0 text-xs text-fg-secondary">
          <summary
            className="cursor-pointer text-command touch-hit pointer-coarse:my-0 pointer-coarse:py-3"
            aria-label={`Rating history for ${title}, ${n(reads.length)} readings`}
          >
            Rating history ({n(reads.length)} readings)
          </summary>
          <p className="mt-2 [overflow-wrap:anywhere] tabular-nums">
            <span className="sr-only">Ratings in reading order: </span>
            {history}
          </p>
        </details>
      ) : (
        <p className="text-xs text-fg-secondary tabular-nums">{history || "No reading history"}</p>
      )}
    </li>
  );
}
