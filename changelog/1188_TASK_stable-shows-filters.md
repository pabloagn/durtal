# Task 1188 — Stable Shows filters

**Status** Completed on the feature branch

**Created** 2026-12-31

**Priority** HIGH

**Type** Fix

**Depends On** 1186

**Blocks** None

## Overview

Opening a Shows menu keeps the page, toolbar and surrounding dialog in place. Cast and crew has a searchable Roles button with multiple selection. The list stays the same size when a search returns no matches.

## Implementation Details

Shows uses the shared menu placement and viewport observers for filters, sorting, streaming regions and episode choices. Each panel uses the space above or below its trigger and stays within its dialog. The options scroll independently of the footer. Keyboard navigation reveals just the active row. The episode logger omits regular episode ranges when only specials remain.

## Completion Notes

Browser checks cover cast search, multiple roles, empty results, expanded and scrolled dialogs, rotation, all filter sections in Library and Watchlist, Calendar, Diary, region and episode menus. Automated checks cover viewport and dialog edges, keyboard navigation, footer clipping and focus restoration. No migrations or catalogue changes.
