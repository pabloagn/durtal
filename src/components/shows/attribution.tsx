import Image from "next/image";

/** Official unmodified wordmark from themoviedb.org/about/logos-attribution. */
export function ShowAttribution() {
  return (
    <footer
      aria-label="Credits"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border-subtle py-4 text-xs text-fg-secondary"
    >
      <a
        href="https://www.themoviedb.org/"
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-6 items-center pointer-coarse:min-h-11"
      >
        <Image
          src="/icons/tmdb.svg"
          alt="TMDB"
          width={85}
          height={11}
          unoptimized
          className="h-auto"
        />
      </a>
      <span>
        This product uses the TMDB API but is not endorsed or certified by TMDB.
      </span>
      <span>
        Streaming availability by{" "}
        <a
          href="https://www.justwatch.com/"
          target="_blank"
          rel="noreferrer"
          className="text-command"
        >
          JustWatch
        </a>
        .
      </span>
    </footer>
  );
}
