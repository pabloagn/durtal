# Task 1182 — TMDB discovery and Shows alerts

**Completed on 30 December 2026** · SLN-1555 and SLN-1558 · Feature

## Discovery and metadata

The server searches series and people together and serves weekly trending shows for an empty search. Saved shows retain source snapshots, regional viewing options, alternate artwork and credits by job, character and episode. When season credits alone cannot establish an appearance, Durtal checks individual episodes. Previews exclude the raw snapshots. Only the server reads the TMDB token.

## Alerts and schedule updates

Shows compares saved dates on each visit and checks up to eight series and four favourite cast members per day on each device. The selection rotates and prioritises ongoing series. A new episode, changed air date, new season or changed status can trigger a guarded refresh for Up Next. The show page also offers manual refresh.

The existing inbox receives spoiler-free notices. Each device remembers which events it has handled independently of inbox dismissal. Favourite actor alerts start with a quiet baseline. These checks run while Shows is open and do not send push notifications.

## Verification

Read-only TMDB checks covered Mr Inbetween, Utopia (Channel 4), Peaky Blinders, Industry and Scott Ryan. The four series returned 106 regular episodes and 29 specials. Focused tests cover provider errors, credits, artwork, reminder windows, favourite actors, disabled preferences, rotating checks, offline use, refresh selection and dismissal across reloads.
