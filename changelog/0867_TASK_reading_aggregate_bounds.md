# Task 0867: Bound reading aggregate work and year previews

**Status**: In Progress
**Created**: 2026-10-17
**Priority**: HIGH
**Type**: Fix
**Depends On**: SLN-930 bounded reading surfaces (0866)
**Blocks**: None

## Overview

SLN-930's remaining statistics/year/journal slice. Statistics previously repeated a per-reading finished-count lookup for effective ratings. The year review fetched every finished reading and its cover before showing only twelve per month. Journal rows and totals repeated the same global facts and computed full-row fingerprints before paging.

## Implementation Details

- Add narrow all-history reading facts. One partition count supplies sole-finished rating fallback; existing ordinal and re-read windows still precede filters. Review bodies, JSON and mutation fingerprints stay out of the facts relation.
- Use those facts in statistics and journal queries. Keep counted pages, positions, running-timer rules, goals, existing batching, and the complete ratings display unchanged.
- Select up to twelve year covers per month, with exact month counts and independent first/last/longest/highest-rated/most-re-read picks. Hydrate covers only for selected rows. Keep global counts, precision handling, ordering and the favourite passage.
- Return a journal's exact summary and bounded page in one statement. Hydrate selected rows' metadata and full-row fingerprints after paging. Preserve filter/sort/export scope and the existing row API.
- Extend real-database regressions for global rating fallback, late-page ordinals and fingerprints, empty/out-of-range pages, full exports, highlights outside the preview, year-only counts and cross-year/positionless session arithmetic.

## Completion Notes

The initial source checkpoint was based on PR484 commit `d2440b83e14a0045761d05cb869fd40c066b5c7a`. The historical validation checkpoint below records that stage; later integrated evidence is preserved separately. This task remains In Progress until final-source validation and acceptance are complete.

### Validation checkpoint and null-preserving history transport

At `6a570faf`, full typecheck passed and 54 of 55 selected tests passed with zero skips. The new null-rating case exposed the local PostgreSQL adapter decoding null elements in `float8[]` as `NaN`. The full ordered history now uses `jsonb_agg`, preserving every numeric or null value and its order through both adapters. The strict `[null, 4, null]` assertion is unchanged. The failed run and diagnosis remain preserved under `/private/tmp/sln930-0867-validation-r1`; at that checkpoint, the transport correction had not yet been rerun through validation.

### Responsive number tiles — source checkpoint, 2026-10-18

The frozen `e6026591` native diagnostic confirmed that NumberTiles caused the 320px overflow: document width was 324px with the two-column grid, 320px with a one-column probe, and 324px again after restoring the original style. The full `1,002,000` text measured 138.671875px; its existing padding and borders require a tile of at least 172.671875px.

- Use a shared container-responsive grid with an 11rem minimum, at most four columns and full-width fallback for narrower containers.
- Preserve the existing 38px stat typography, complete value strings, labels, spacing, borders and colors. Oversized values may wrap; none are rounded, clipped or replaced by ellipses.
- Keep the dashboard loading skeleton on the same grid as all six NumberTiles call sites.
- Add a rendered-content regression for full counts, zero, missing values and suffixes without asserting CSS class strings.

This responsive change is source-only at this checkpoint: its typecheck, focused local tests, normal build, page-weight and shared-caller browser matrix have not run. Earlier `e6026591` validation artifacts remain unchanged and do not validate this new source. Final full CI and responsive native acceptance remain required; no whole-ticket completion is claimed.
