import { FadeImage } from "@/components/shared/fade-image";
import { COVER_BLANK, CoverLetter } from "@/components/books/cover-letter";
import { showImage } from "@/lib/shows/image";
import { artworkStyle } from "@/lib/shows/artwork";
import type { ArtworkFrame, Hit, Show } from "@/lib/shows/types";

export function Poster({
  hit,
  eager = false,
}: {
  hit: Hit & Pick<Show, "posterFrame">;
  eager?: boolean;
}) {
  return (
    <ShowPoster
      src={showImage(hit.poster, "poster")}
      title={hit.title}
      frame={hit.posterFrame}
      eager={eager}
    />
  );
}

export function ShowPoster({
  src,
  title,
  frame,
  eager = false,
}: {
  src?: string | null;
  title: string;
  frame?: ArtworkFrame;
  eager?: boolean;
}) {
  const fallback = (
    <span className={"absolute inset-0 " + COVER_BLANK}>
      <CoverLetter title={title} />
    </span>
  );
  return (
    <span className="card-cover @container/cover block">
      {src ? (
        <FadeImage
          key={src}
          src={src}
          alt=""
          className="protected-image absolute inset-0 h-full w-full object-cover"
          style={artworkStyle("poster", frame)}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          fallback={fallback}
        />
      ) : (
        fallback
      )}
    </span>
  );
}
