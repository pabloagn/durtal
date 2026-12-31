"use client";

import { Portrait, type PortraitProps } from "./common";

/** Keep the portrait, name and roles on the same baselines across a shelf. */
export function PersonCard({
  name,
  roles,
  onClick,
  ...image
}: PortraitProps & {
  roles?: string;
  onClick: () => void;
}) {
  const label = roles ? name + " · " + roles : name;
  return (
    <button
      type="button"
      className="flex w-28 shrink-0 snap-start flex-col items-stretch justify-start rounded-sm text-left transition-colors hover:text-accent-primary sm:w-32"
      aria-label={label}
      data-tooltip={label}
      onClick={onClick}
    >
      <div className="w-full shrink-0">
        <Portrait name={name} {...image} />
      </div>
      <span className="mt-2 line-clamp-2 h-[2lh] shrink-0 text-sm [overflow-wrap:anywhere]">
        {name}
      </span>
      {roles && (
        <span className="mt-0.5 line-clamp-2 h-[2lh] shrink-0 text-xs text-fg-secondary [overflow-wrap:anywhere]">
          {roles}
        </span>
      )}
    </button>
  );
}
