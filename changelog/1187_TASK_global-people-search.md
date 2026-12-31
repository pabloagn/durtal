# Task 1187 — People in global search

**Status** Completed on the feature branch

**Created** 2026-12-31

**Priority** HIGH

**Type** Fix

**Depends On** 1186

**Blocks** None

## Overview

Global search offers the People directory even when a name has no local matches. A separate action opens the existing cast and crew search in Shows. Only choosing the external search sends the name to TMDB.

## Implementation Details

Name matches appear before titles found through credits. A title matching the query keeps its priority. The directory and palette share alternate-name matching. People saved directly from TMDB can appear without a saved show, and film crew use the existing credit labels. Older records can open by ID when they have no slug.

## Completion Notes

Regression tests cover namesakes, aliases, accents, saved people without linked shows, URL encoding, the selected result and direct title searches. Profiles list roles below the name. The Shows search destination uses the same heading alignment as eBooks, including the icon-only settings button on narrow phones. No catalogue edits or migrations are involved.
