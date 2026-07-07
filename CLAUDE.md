# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a TypeScript-based Node.js project implementing a Plex Custom Metadata Provider that sources Russian-language metadata from [kinopoiskapiunofficial.tech](https://kinopoiskapiunofficial.tech) (Kinopoisk unofficial API). The provider delivers Cyrillic titles, descriptions, posters, cast, genres, and ratings for movies, TV shows, seasons, and episodes stored in a Plex library.

Runs as an HTTP server in Docker. Plex reaches it via the Custom Metadata Providers API (Plex Media Server 1.43+, Plex Pass required).

## Architecture

### Plex Media Provider System

The provider implements two separate endpoints — one for movie libraries, one for TV libraries:

- `GET /movie` — registers the movie provider with Plex (`type: 1`)
- `GET /tv` — registers the TV provider with Plex (`type: 2, 3, 4`)

Each endpoint returns a `MediaProvider` registration object. Plex calls this on startup and when the provider is added in Settings → Agents.

### Core modules

**`src/models/MediaProvider.ts`** — TypeScript types for the MediaProvider registration response. Defines `MetadataType` enum (MOVIE=1, SHOW=2, SEASON=3, EPISODE=4), `FeatureType` enum, and `MediaProviderResponse` shape.

**`src/models/Metadata.ts`** — TypeScript interfaces for Plex metadata items: `MovieMetadata`, `ShowMetadata`, `SeasonMetadata`, `EpisodeMetadata`, `MediaContainer`, `Image`, `Genre`, `Guid`, `Person`, `Rating`, `Network`, `SeasonType`.

**`src/mappers/KPMapper.ts`** — All mapping logic. Transforms KP API responses to Plex-compatible metadata. Key exports:

- `buildMovieProviderResponse()` / `buildTvProviderResponse()` — provider registration objects
- `mapMovieMetadata(film)` — maps `KpFilm` to `MovieMetadata`
- `mapSeriesMetadata(film)` — maps `KpFilm` (TV) to `ShowMetadata`
- `mapSeasonMetadata(season, seriesId, ...)` — maps season to `SeasonMetadata`
- `mapEpisodeMetadata(ep, ...)` — maps episode to `EpisodeMetadata`
- `mapSearchResults(films, query, manual)` — maps search results to match response
- `encodeMovieKey(id)` / `encodeSeriesKey(id)` / `encodeSeasonKey(id, s)` / `encodeEpKey(id, s, e)` — ratingKey construction
- `decodeKey(rk)` — parses ratingKey back to `{ type, id, season?, episode? }`

**`src/services/KPClient.ts`** — HTTP client for kinopoiskapiunofficial.tech. Uses ioredis for caching and quota tracking. Constructor: `new KPClient(redis: Redis, apiKeys: string[])`. Key methods:

- `searchByKeyword(keyword, type?, year?)` — client-side type/year filtering (KP API v2.1 only accepts keyword+page)
- `getFilmById(id)` / `getSeasons(id)` / `getStaff(id)` — data fetch with Redis cache
- `acquireKey()` — round-robin key rotation; marks exhausted keys on 402

**`src/routes/tvRoutes.ts`** — TV route handlers. Match endpoint splits on `type`: 2=show, 3=season, 4=episode. Routes: `GET /`, `POST /library/metadata/matches`, `GET /library/metadata/:ratingKey`, `GET /library/metadata/:ratingKey/children`, `GET /library/metadata/:ratingKey/grandchildren`, `GET /library/metadata/:ratingKey/images`, `GET /library/metadata/:ratingKey/extras`.

**`src/routes/movieRoutes.ts`** — Movie route handlers. Routes: `GET /`, `POST /library/metadata/matches`, `GET /library/metadata/:ratingKey`, `GET /library/metadata/:ratingKey/images`, `GET /library/metadata/:ratingKey/extras`.

**`src/app.ts`** — `createApp(kp: KPClient)` factory. Mounts `/movie` and `/tv` sub-routers, `/health`, `/quota`.

**`src/server.ts`** — Redis + KPClient init before `createApp(kp)` call. Reads config from `src/config/env.ts`.

**`src/config/env.ts`** — Parses and validates env vars. Exports typed `config` object.

### GUID System

GUIDs are built inline in KPMapper (not via utility functions):

```
kp://{kinopoiskId}                          (movie or show)
kp://{kinopoiskId}/season/{s}               (season)
kp://{kinopoiskId}/season/{s}/ep/{e}        (episode)
```

ratingKey uses only `[a-zA-Z0-9_-]`.

Provider identifiers (registered with Plex):

- Movies: `tv.plex.agents.custom.kinopoisk.movie`
- TV: `tv.plex.agents.custom.kinopoisk.tv`

### Redis caching

| Key                                 | Type                          | TTL     |
| ----------------------------------- | ----------------------------- | ------- |
| `kp:quota:{apiKey}`                 | Hash (`remaining`, `resetAt`) | none    |
| `kp:film:{id}`                      | JSON KpFilm                   | 30 days |
| `kp:search:{type}:{keyword}:{year}` | JSON KpSearchResult           | 7 days  |
| `kp:seasons:{id}`                   | JSON KpSeasonsResult          | 7 days  |
| `kp:staff:{id}`                     | JSON KpStaffMember[]          | 30 days |

### Network topology

Plex runs as a native DSM package. The provider runs in Docker. Plex must use the Docker bridge gateway IP (`172.17.0.1`) to reach the container — not `localhost`. Confirm with: `ip addr show docker0 | grep inet`.

Confirm which port Plex linstens on (default **32400**).

## Environment Variables

| Variable      | Required | Default                  | Description                                                               |
| ------------- | -------- | ------------------------ | ------------------------------------------------------------------------- |
| `KP_API_KEYS` | Yes      | —                        | Comma-separated API keys (1–4). Free tier: 500 req/key/24h                |
| `REDIS_URL`   | No       | `redis://localhost:6379` | Redis connection URL                                                      |
| `PORT`        | No       | `3000`                   | HTTP server port inside container                                         |
| `LOG_LEVEL`   | No       | `info`                   | Winston log level. Use `warn` in production to suppress per-request noise |

## Data Source

API: kinopoiskapiunofficial.tech  
Docs: https://kinopoiskapiunofficial.tech/documentation

Key API endpoints used:

- `GET /api/v2.1/films/search-by-keyword?keyword={q}&page={n}` — search (no type/year params; filtering is client-side in KPClient)
- `GET /api/v2.2/films/{id}` — full film details
- `GET /api/v2.2/films/{id}/seasons` — TV seasons and episodes
- `GET /api/v2.1/films/{id}/staff` — cast and crew

Rate limit: 500 requests per key per 24h window. 402 response signals exhaustion. KPClient auto-rotates to next key on 402.

## Testing

### Test files

| File                       | Type                               | Status                                                                             |
| -------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------- |
| `test/KPMapper.test.ts`    | Unit — KP mapper                   | Keep — 51 tests, all passing                                                       |
| `test/metadata.test.ts`    | Unit — TypeScript model interfaces | Keep — tests shared Plex spec models                                               |
| `test/guid.test.ts`        | Unit — TMDB guid utilities         | **Remove** — tests functions KPMapper does not use (GUIDs are built inline)        |
| `test/TMDBMapper.test.ts`  | Unit — TMDB mapper                 | **Remove** — src/mappers/TMDBMapper does not exist                                 |
| `test/TVProvider.test.ts`  | Unit — TMDB TV provider            | **Remove** — src/providers/TVProvider does not exist                               |
| `test/matchRoutes.test.ts` | Integration — TMDB API             | **Remove** — requires TMDB_API_KEY, tests Adventure Time/Breaking Bad against TMDB |
| `test/tvRoutes.test.ts`    | Integration — TMDB routes          | **Remove** — imports TV_PROVIDER_IDENTIFIER from non-existent module               |

### Run tests

```bash
# All passing tests
npx jest KPMapper --no-coverage
npx jest metadata --no-coverage

# Both together
npx jest --testPathPattern="KPMapper|metadata" --no-coverage
```

### What KPMapper.test.ts covers

- Provider identifier format (`tv.plex.agents.custom.kinopoisk.*`)
- GUID format (`{scheme}://{type}/{ratingKey}`)
- `/children` appended to show and season keys
- Match response returns `Metadata` array (not `SearchResult`)
- `ratingKey` charset validation
- `decodeKey` round-trip correctness
- Title scoring for match ranking

## Deployment

Full deployment guide: `docs/kinopoisk-deployment-ops.docx`

### Quick reference

Docker runs as Docker CE inside WSL2 Ubuntu (no Docker Desktop, no Windows-side daemon) — run the `docker`/`docker save` commands below from inside the WSL2 Ubuntu shell, not from PowerShell/cmd. `npm run build` is optional here since the Dockerfile already runs it inside the image build (`RUN npm run build`); run it standalone only if you want a local typecheck/test pass before building.

```bash
# From the WSL2 Ubuntu shell (repo checked out under /mnt/d/... or natively in WSL)
docker build -t kinopoisk-provider:latest .
docker save kinopoisk-provider:latest -o kinopoisk-provider.tar
scp -O -P 22 kinopoisk-provider.tar user@diskstation:/volume1/docker/kinopoisk-provider/

# NAS redeploy (alias)
kp-redeploy
# expands to: docker load < kinopoisk-provider.tar && docker compose down && docker compose up -d

# Log management
# In .env: LOG_LEVEL=warn  (no rebuild needed, restart only)
sudo docker compose -f /volume1/docker/kinopoisk-provider/docker-compose.yml restart kinopoisk-provider
```

If the repo lives on `D:\` and is accessed from WSL as `/mnt/d/...`, builds work but pay a 9p filesystem overhead; for faster builds, keep a native WSL-filesystem checkout instead (`~/projects/...`).

### Plex registration

1. Plex Web UI → Settings → Agents → Add Provider → `http://172.17.0.1:3100/movie`
2. Add Provider → `http://172.17.0.1:3100/tv`
3. When creating a library: Advanced tab → **Agent** dropdown (below Scanner, separate control) → select Кинопоиск (Фильмы) or Кинопоиск (Сериалы)
4. If agent not visible in dropdown: restart Plex via DSM Package Center, then delete and recreate the library

### Folder structure Plex expects

```
TV:    Show Name (YEAR)/Season 01/Show Name - S01E01.mkv
Movie: Movie Name (YEAR)/Movie Name (YEAR).mkv
```
