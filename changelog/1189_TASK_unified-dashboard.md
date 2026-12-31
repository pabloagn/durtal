# Task 1189 — One dashboard for all five collections

**Status** Completed on the feature branch

**Created** 2026-12-31

**Priority** HIGH

**Type** Enhancement

**Depends On** 1188

**Blocks** None

## Overview

The dashboard opens on All media. Each collection has equal space, a direct link and a place in the Add menu. Choosing a medium changes the shelves, people, statistics and empty state. The selection survives a reload and browser navigation.

## Implementation Details

Read the five collection counts together. Rank recent additions and personal ratings across the selected works before loading the shared cards. Exclude archived shows, count each work once and leave missing ratings out of the average. The monthly chart includes months with no additions and has a table view.

In progress puts open books beside the next aired episodes, respecting rewatches and gaps. The Books view retains the full reading summary, edition and copy counts, and owned library statistics. The Shows view keeps the watchlist and direct episode links. The dropdown ignores a delayed blur from an earlier opening.

## Completion Notes

The targeted suite passed 317 tests, including mixed collections, archive state, rewatching, tied rankings and keyboard focus. Desktop and phone checks covered the selection menus, all five views, empty states, the statistics table, episode links and Add Show. No schema change.
