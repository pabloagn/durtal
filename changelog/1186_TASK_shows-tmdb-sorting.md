# Task 1186 — TMDB ratings and discovery in Shows

**Status** Completed on the feature branch

**Created** 2026-12-31

**Priority** HIGH

**Type** Enhancement

**Depends On** 1182, 1183, 1185

**Blocks** None

## Overview

Library and Watchlist can rank every matching show by TMDB score, votes, popularity, personal rating, premiere, upcoming date, season count, aired episode count, title or last update. Each view remembers its own choice. A link with an explicit sort takes precedence.

## Implementation details

Rank the full selection before pagination. Compare unrounded scores, use votes to resolve ties and place unrated shows last in both directions. Score filters match the rounded number on the card. Combine multiple ranges with filters for series status, format, decade, original language and country.

Existing imports use the saved TMDB details. Only the fields needed for display and sorting leave the server. Discover offers weekly trends, top rated and popular series with separate caches. Typing a query searches titles and people across feeds.

On a show page, each network, genre, country, language, format and broadcast status opens the matching Library filter. The header links the year, season count and genres. A premiere date filters by year. The score and vote links select their displayed ranges. Popularity opens the ranked Library. These links preserve the viewer's own sort preference and never edit viewing history.

## Completion notes

Library, provider and database tests cover ordering, filtering, backward compatibility, feed isolation and private snapshot handling. The change requires no schema migration or reimport.
