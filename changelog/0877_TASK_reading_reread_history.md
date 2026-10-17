# Task 0877: Keep re-read rating histories within the page

**Status**: In Progress
**Created**: 2026-10-18
**Priority**: HIGH
**Type**: Fix
**Depends On**: 0867
**Blocks**: SLN-930 final shared-statistics acceptance

## Overview

SLN-998: the Most re-read list can display hundreds of ratings for one book. Its non-shrinking history span expanded a 320px page to 13,344px. NumberTiles and chart frames remained within their 288px containers.

## Implementation Details

- Full book titles wrap above their histories and retain their original links.
- Up to three ratings stay visible. Longer histories use a named native disclosure and one wrapping text sequence in reading order; every value, including unrated entries, remains available in its original order.
- No query/schema changes, history truncation, custom disclosure state, or global overflow masking.

## Completion Notes

Source proposal prepared. Focused tests, new-head typecheck, build, page weight, native keyboard/touch and three-engine browser acceptance remain pending. The earlier b2b7bb5b failure and seven-sample diagnostic remain preserved separately.
