import type {
  MovieMetadata,
  ShowMetadata,
  SeasonMetadata,
  EpisodeMetadata,
} from "../models/Metadata";
import { MetadataType, FeatureType } from "../models/MediaProvider";
import type { MediaProviderResponse } from "../models/MediaProvider";
import type {
  KpFilm,
  KpStaffMember,
  KpSeasonsResult,
} from "../services/KPClient";

// ── Provider identifier ───────────────────────────────────────────────────────
// MUST start with tv.plex.agents.custom. — Plex rejects any other prefix.
// Characters allowed: ASCII letters, numbers, periods only [a-zA-Z0-9.]

export const PROVIDER_ID_MOVIE = "tv.plex.agents.custom.kinopoisk.movie";
export const PROVIDER_ID_TV = "tv.plex.agents.custom.kinopoisk.tv";

// ── ratingKey helpers ────────────────────────────────────────────────────────
// ratingKey charset: [a-zA-Z0-9_-] only (per Plex spec)

export const encodeMovieKey = (id: number): string => `kp-movie-${id}`;
export const encodeSeriesKey = (id: number): string => `kp-show-${id}`;
export const encodeSeasonKey = (id: number, s: number): string =>
  `kp-season-${id}-${s}`;
export const encodeEpKey = (id: number, s: number, e: number): string =>
  `kp-ep-${id}-${s}-${e}`;

export type DecodedKey =
  | { type: "movie"; id: number }
  | { type: "show"; id: number }
  | { type: "season"; id: number; season: number }
  | { type: "episode"; id: number; season: number; ep: number };

export function decodeKey(rk: string): DecodedKey {
  let m = rk.match(/^kp-movie-(\d+)$/);
  if (m) return { type: "movie", id: +m[1] };
  m = rk.match(/^kp-show-(\d+)$/);
  if (m) return { type: "show", id: +m[1] };
  m = rk.match(/^kp-season-(\d+)-(\d+)$/);
  if (m) return { type: "season", id: +m[1], season: +m[2] };
  m = rk.match(/^kp-ep-(\d+)-(\d+)-(\d+)$/);
  if (m) return { type: "episode", id: +m[1], season: +m[2], ep: +m[3] };
  throw new Error(`Invalid ratingKey format: ${rk}`);
}

// ── GUID construction ─────────────────────────────────────────────────────────
// Required format per Plex spec: {scheme}://{metadataType}/{ratingKey}
// e.g. tv.plex.agents.custom.kinopoisk.tv://show/kp-show-12345

export const buildGuid = (
  providerId: string,
  type: "movie" | "show" | "season" | "episode",
  ratingKey: string,
): string => `${providerId}://${type}/${ratingKey}`;

// ── Title similarity scoring ─────────────────────────────────────────────────

function normalize(s: string): string {
  return s.toLowerCase().trim().replace(/\s+/g, " ");
}

function wordOverlapScore(a: string, b: string): number {
  const wa = new Set(normalize(a).split(" ").filter(Boolean));
  const wb = new Set(normalize(b).split(" ").filter(Boolean));
  if (wa.size === 0 || wb.size === 0) return 0;
  let overlap = 0;
  wa.forEach((w) => {
    if (wb.has(w)) overlap++;
  });
  return Math.round((overlap / Math.max(wa.size, wb.size)) * 60);
}

export function titleScore(query: string, film: KpFilm): number {
  const q = normalize(query);
  const candidates = [film.nameRu, film.nameEn, film.nameOriginal]
    .filter((t): t is string => Boolean(t))
    .map(normalize);
  let best = 0;
  for (const c of candidates) {
    let score = 0;
    if (c === q) score = 100;
    else if (c.startsWith(q)) score = 90;
    else if (q.startsWith(c)) score = 85;
    else if (c.includes(q)) score = 75;
    else score = wordOverlapScore(q, c) + 10;
    if (score > best) best = score;
  }
  return Math.min(best, 100);
}

// ── Internal helpers ─────────────────────────────────────────────────────────

function filmTitle(film: KpFilm): string {
  return (
    film.nameRu || film.nameEn || film.nameOriginal || String(film.kinopoiskId)
  );
}

function isoDate(year?: number, dateStr?: string): string {
  if (dateStr) return dateStr.slice(0, 10);
  if (year) return `${year}-01-01`;
  return "1900-01-01";
}

function mpaaRating(
  ratingMpaa?: string,
  ratingAgeLimits?: string,
): string | undefined {
  if (ratingMpaa) return ratingMpaa.toUpperCase();
  const map: Record<string, string> = {
    age0: "G",
    age6: "G",
    age12: "PG",
    age14: "PG-13",
    age16: "PG-13",
    age18: "R",
  };
  return ratingAgeLimits ? map[ratingAgeLimits] : undefined;
}

// ── Provider registration responses ─────────────────────────────────────────
// Feature key for metadata: "/library/metadata" (base path only, per Plex spec example)
// Feature key for match: "/library/metadata/matches"
// Plex appends /{ratingKey} to the metadata key when fetching items.

export function buildMovieProviderResponse(): MediaProviderResponse {
  return {
    MediaProvider: {
      identifier: PROVIDER_ID_MOVIE,
      title: "Кинопоиск (Фильмы)",
      version: "1.0.0",
      Types: [
        { type: MetadataType.MOVIE, Scheme: [{ scheme: PROVIDER_ID_MOVIE }] },
      ],
      Feature: [
        { type: FeatureType.METADATA, key: "/library/metadata" },
        { type: FeatureType.MATCH, key: "/library/metadata/matches" },
      ],
    },
  };
}

export function buildTvProviderResponse(): MediaProviderResponse {
  return {
    MediaProvider: {
      identifier: PROVIDER_ID_TV,
      title: "Кинопоиск (Сериалы)",
      version: "1.0.0",
      Types: [
        { type: MetadataType.SHOW, Scheme: [{ scheme: PROVIDER_ID_TV }] },
        { type: MetadataType.SEASON, Scheme: [{ scheme: PROVIDER_ID_TV }] },
        { type: MetadataType.EPISODE, Scheme: [{ scheme: PROVIDER_ID_TV }] },
      ],
      Feature: [
        { type: FeatureType.METADATA, key: "/library/metadata" },
        { type: FeatureType.MATCH, key: "/library/metadata/matches" },
      ],
    },
  };
}

// ── Movie metadata ───────────────────────────────────────────────────────────

export function mapMovieMetadata(
  film: KpFilm,
  staff: KpStaffMember[],
): MovieMetadata {
  const directors = staff
    .filter((s) => s.professionKey === "DIRECTOR")
    .slice(0, 5);
  const writers = staff.filter((s) => s.professionKey === "WRITER").slice(0, 5);
  const actors = staff.filter((s) => s.professionKey === "ACTOR").slice(0, 20);
  const ratingKey = encodeMovieKey(film.kinopoiskId);
  return {
    ratingKey,
    key: `/library/metadata/${ratingKey}`,
    guid: buildGuid(PROVIDER_ID_MOVIE, "movie", ratingKey),
    type: "movie",
    title: filmTitle(film),
    originalTitle: film.nameOriginal || film.nameEn,
    summary: film.description || film.shortDescription,
    year: film.year,
    contentRating: mpaaRating(film.ratingMpaa, film.ratingAgeLimits),
    thumb: film.posterUrl,
    art: film.coverUrl || film.posterUrl,
    duration: film.filmLength ? film.filmLength * 60 * 1000 : undefined,
    originallyAvailableAt: isoDate(film.year),
    Genre: film.genres.map((g) => ({ tag: g.genre })),
    Country: film.countries.map((c) => ({ tag: c.country })),
    Director: directors.map((d) => ({ tag: d.nameRu || d.nameEn || "" })),
    Writer: writers.map((w) => ({ tag: w.nameRu || w.nameEn || "" })),
    Role: actors.map((a, i) => ({
      tag: a.nameRu || a.nameEn || "",
      role: a.description || "",
      thumb: a.posterUrl,
      order: i + 1,
    })),
    Rating: film.ratingKinopoisk
      ? [
          {
            image: "themoviedb://image.rating",
            type: "audience" as const,
            value: film.ratingKinopoisk,
          },
        ]
      : undefined,
  };
}

// ── TV Series metadata ───────────────────────────────────────────────────────

export function mapSeriesMetadata(
  film: KpFilm,
  staff: KpStaffMember[],
): ShowMetadata {
  const directors = staff
    .filter((s) => s.professionKey === "DIRECTOR")
    .slice(0, 3);
  const actors = staff.filter((s) => s.professionKey === "ACTOR").slice(0, 20);
  const ratingKey = encodeSeriesKey(film.kinopoiskId);
  return {
    ratingKey,
    // Show key MUST end with /children — Plex uses this to fetch seasons.
    key: `/library/metadata/${ratingKey}/children`,
    guid: buildGuid(PROVIDER_ID_TV, "show", ratingKey),
    type: "show",
    title: filmTitle(film),
    originalTitle: film.nameOriginal || film.nameEn,
    summary: film.description || film.shortDescription,
    year: film.year || film.startYear,
    contentRating: mpaaRating(film.ratingMpaa, film.ratingAgeLimits),
    thumb: film.posterUrl,
    art: film.coverUrl || film.posterUrl,
    originallyAvailableAt: isoDate(film.startYear || film.year),
    Genre: film.genres.map((g) => ({ tag: g.genre })),
    Country: film.countries.map((c) => ({ tag: c.country })),
    Director: directors.map((d) => ({ tag: d.nameRu || d.nameEn || "" })),
    Role: actors.map((a, i) => ({
      tag: a.nameRu || a.nameEn || "",
      role: a.description || "",
      thumb: a.posterUrl,
      order: i + 1,
    })),
    Rating: film.ratingKinopoisk
      ? [
          {
            image: "themoviedb://image.rating",
            type: "audience" as const,
            value: film.ratingKinopoisk,
          },
        ]
      : undefined,
  };
}

// ── Season metadata ──────────────────────────────────────────────────────────

type KpEpisode = KpSeasonsResult["items"][0]["episodes"][0];

export function mapSeasonMetadata(
  seriesFilm: KpFilm,
  seasonNum: number,
  episodes: KpEpisode[],
): SeasonMetadata {
  const seriesId = seriesFilm.kinopoiskId;
  const ratingKey = encodeSeasonKey(seriesId, seasonNum);
  const parentKey = encodeSeriesKey(seriesId);
  return {
    ratingKey,
    // Season key MUST end with /children — Plex uses this to fetch episodes.
    key: `/library/metadata/${ratingKey}/children`,
    guid: buildGuid(PROVIDER_ID_TV, "season", ratingKey),
    type: "season",
    title: `Season ${seasonNum}`,
    index: seasonNum,
    originallyAvailableAt: isoDate(seriesFilm.startYear || seriesFilm.year),
    parentRatingKey: parentKey,
    parentKey: `/library/metadata/${parentKey}/children`,
    parentGuid: buildGuid(PROVIDER_ID_TV, "show", parentKey),
    parentType: "show",
    parentTitle: filmTitle(seriesFilm),
    parentThumb: seriesFilm.posterUrl,
    Children: {
      size: episodes.length,
      Metadata: episodes.map((ep) => mapEpisodeMetadata(seriesFilm, ep)),
    },
  };
}

// ── Episode metadata ─────────────────────────────────────────────────────────

export function mapEpisodeMetadata(
  seriesFilm: KpFilm,
  ep: KpEpisode,
): EpisodeMetadata {
  const seriesId = seriesFilm.kinopoiskId;
  const ratingKey = encodeEpKey(seriesId, ep.seasonNumber, ep.episodeNumber);
  const parentKey = encodeSeasonKey(seriesId, ep.seasonNumber);
  const gpKey = encodeSeriesKey(seriesId);
  return {
    ratingKey,
    key: `/library/metadata/${ratingKey}`,
    guid: buildGuid(PROVIDER_ID_TV, "episode", ratingKey),
    type: "episode",
    title: ep.nameRu || ep.nameEn || `Episode ${ep.episodeNumber}`,
    index: ep.episodeNumber,
    parentIndex: ep.seasonNumber,
    originallyAvailableAt: isoDate(undefined, ep.releaseDate),
    summary: ep.synopsis,
    parentRatingKey: parentKey,
    parentKey: `/library/metadata/${parentKey}/children`,
    parentGuid: buildGuid(PROVIDER_ID_TV, "season", parentKey),
    parentType: "season",
    parentTitle: `Season ${ep.seasonNumber}`,
    grandparentRatingKey: gpKey,
    grandparentKey: `/library/metadata/${gpKey}/children`,
    grandparentGuid: buildGuid(PROVIDER_ID_TV, "show", gpKey),
    grandparentType: "show",
    grandparentTitle: filmTitle(seriesFilm),
    grandparentThumb: seriesFilm.posterUrl,
  };
}

// ── Match results ─────────────────────────────────────────────────────────────
// Plex match endpoint returns Metadata array (NOT SearchResult).
// Per spec: return only the single best match unless manual=1.
// Metadata items in match response use the same structure as metadata endpoint
// but can be simplified (only required fields needed).

export function mapMatchResults(
  films: KpFilm[],
  mediaType: "movie" | "show",
  query: string,
  manual: boolean,
): Array<Record<string, unknown>> {
  const providerId = mediaType === "movie" ? PROVIDER_ID_MOVIE : PROVIDER_ID_TV;

  const scored = films.map((film, i) => {
    const ratingKey =
      mediaType === "movie"
        ? encodeMovieKey(film.kinopoiskId)
        : encodeSeriesKey(film.kinopoiskId);

    const score = Math.max(titleScore(query, film) - i * 2, 1);

    // Show/season key must end with /children
    const key =
      mediaType === "show"
        ? `/library/metadata/${ratingKey}/children`
        : `/library/metadata/${ratingKey}`;

    return {
      score,
      item: {
        ratingKey,
        key,
        guid: buildGuid(providerId, mediaType, ratingKey),
        type: mediaType,
        title:
          film.nameRu ||
          film.nameEn ||
          film.nameOriginal ||
          String(film.kinopoiskId),
        year: film.year,
        thumb: film.posterUrl,
        originallyAvailableAt: film.year ? `${film.year}-01-01` : "1900-01-01",
      },
    };
  });

  // Sort by score descending
  scored.sort((a, b) => b.score - a.score);

  // Return all results for manual search, best only for automatic
  const results = manual ? scored : scored.slice(0, 1);
  return results.map((r) => r.item);
}
