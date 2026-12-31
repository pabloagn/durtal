/** Stay below the phone's fixed Durtal bar. In short landscape windows the
 * links scroll away to leave space for the catalogue and episode lists. */
export const showNavBar =
  "glass-bar sticky bg-bg-primary top-12 z-30 mb-6 border-b border-glass-border py-1 sm:py-2 docked:top-0 [@media(max-height:30rem)]:relative [@media(max-height:30rem)]:top-0";

export const showNavLink = (active: boolean) =>
  "inline-flex min-h-8 min-w-11 items-center justify-center rounded-sm border px-2 text-xs transition-colors pointer-coarse:min-h-11 @min-[22rem]:text-sm @min-[36rem]:px-3 " +
  (active
    ? "border-accent-primary/10 bg-selection-bg/80 text-fg-primary"
    : "border-transparent text-fg-secondary hover:bg-bg-tertiary/50 hover:text-fg-primary");
