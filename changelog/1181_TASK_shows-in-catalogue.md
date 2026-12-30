# Task 1181 — Integrate Shows with the catalogue and People

**Status** Completed on the feature branch

**Created** 2026-12-30

**Priority** HIGH

**Type** Feature

**Depends On** None

**Blocks** None

## Overview

SLN-1554 makes a series a work without requiring an edition or a copy. Shows shares the dashboard, navigation, command search, People, collections, tags, notes, ratings, Favourite and Anathema.

## Implementation details

Each series has one TMDB ID. Each TMDB person links to a canonical People profile by provider identity. Names alone never merge profiles. Work credits support cross-catalogue navigation. Roles, characters and episode appearances remain available on the series. The People page counts viewings against known episode credits and protects unwatched roles.

Removal hides a series from shared lists, search, related works and People credits. The underlying links and collection positions remain available for restoration. Merging People preserves linked identities and checks for conflicting TMDB IDs. Book-specific actions still require book works.

## Completion notes

PostgreSQL checks cover archive visibility, reappearance after restoration, typed credits and shared collection membership. The four example shows returned 901 credit entries linked to 818 distinct People records. Desktop and mobile browser checks followed the links from Mr Inbetween to Scott Ryan and back.
