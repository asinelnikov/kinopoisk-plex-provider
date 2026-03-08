/**
 * Unit tests for KPMapper
 * Run: npx jest KPMapper
 */

import {
  PROVIDER_ID_MOVIE,
  PROVIDER_ID_TV,
  encodeMovieKey,
  encodeSeriesKey,
  encodeSeasonKey,
  encodeEpKey,
  decodeKey,
  buildGuid,
  titleScore,
  mapMatchResults,
  mapMovieMetadata,
  mapSeriesMetadata,
  mapSeasonMetadata,
  mapEpisodeMetadata,
} from "../src/mappers/KPMapper";
import type {
  KpFilm,
  KpStaffMember,
  KpSeasonsResult,
} from "../src/services/KPClient";

// ── Fixtures ─────────────────────────────────────────────────────────────────

const film: KpFilm = {
  kinopoiskId: 12345,
  nameRu: "Два Холма",
  nameEn: "Two Hills",
  nameOriginal: "Two Hills",
  type: "TV_SERIES",
  year: 2022,
  startYear: 2022,
  genres: [{ genre: "драма" }],
  countries: [{ country: "Россия" }],
  posterUrl: "https://example.com/poster.jpg",
  ratingKinopoisk: 7.5,
};

const staff: KpStaffMember[] = [
  { staffId: 1, nameRu: "Иван Иванов", professionKey: "DIRECTOR" },
  {
    staffId: 2,
    nameRu: "Пётр Петров",
    professionKey: "ACTOR",
    description: "Главный герой",
  },
];

type Season = KpSeasonsResult["items"][0];
const season: Season = {
  number: 1,
  episodes: [
    {
      seasonNumber: 1,
      episodeNumber: 1,
      nameRu: "Пилот",
      nameEn: "Pilot",
      releaseDate: "2022-03-01",
    },
    {
      seasonNumber: 1,
      episodeNumber: 2,
      nameRu: "Второй",
      nameEn: "Second",
      releaseDate: "2022-03-08",
    },
  ],
};

// ── Provider identifier ───────────────────────────────────────────────────────

describe("Provider identifiers", () => {
  test("identifiers have required tv.plex.agents.custom. prefix", () => {
    expect(PROVIDER_ID_MOVIE).toMatch(/^tv\.plex\.agents\.custom\./);
    expect(PROVIDER_ID_TV).toMatch(/^tv\.plex\.agents\.custom\./);
  });

  test("identifiers contain only allowed characters [a-zA-Z0-9.]", () => {
    expect(PROVIDER_ID_MOVIE).toMatch(/^[a-zA-Z0-9.]+$/);
    expect(PROVIDER_ID_TV).toMatch(/^[a-zA-Z0-9.]+$/);
  });
});

// ── ratingKey encoding/decoding ───────────────────────────────────────────────

describe("ratingKey encoding", () => {
  test("encodeMovieKey", () => expect(encodeMovieKey(42)).toBe("kp-movie-42"));
  test("encodeSeriesKey", () => expect(encodeSeriesKey(42)).toBe("kp-show-42"));
  test("encodeSeasonKey", () =>
    expect(encodeSeasonKey(42, 3)).toBe("kp-season-42-3"));
  test("encodeEpKey", () => expect(encodeEpKey(42, 3, 7)).toBe("kp-ep-42-3-7"));

  test("ratingKeys contain only [a-zA-Z0-9_-]", () => {
    const valid = /^[a-zA-Z0-9_-]+$/;
    expect(encodeMovieKey(1)).toMatch(valid);
    expect(encodeSeriesKey(1)).toMatch(valid);
    expect(encodeSeasonKey(1, 2)).toMatch(valid);
    expect(encodeEpKey(1, 2, 3)).toMatch(valid);
  });
});

describe("decodeKey", () => {
  test("movie", () =>
    expect(decodeKey("kp-movie-99")).toEqual({ type: "movie", id: 99 }));
  test("show", () =>
    expect(decodeKey("kp-show-99")).toEqual({ type: "show", id: 99 }));
  test("season", () =>
    expect(decodeKey("kp-season-99-2")).toEqual({
      type: "season",
      id: 99,
      season: 2,
    }));
  test("episode", () =>
    expect(decodeKey("kp-ep-99-2-5")).toEqual({
      type: "episode",
      id: 99,
      season: 2,
      ep: 5,
    }));
  test("invalid throws", () => expect(() => decodeKey("bad-key")).toThrow());
});

// ── GUID construction ─────────────────────────────────────────────────────────

describe("buildGuid", () => {
  test("format is scheme://type/ratingKey", () => {
    expect(buildGuid(PROVIDER_ID_TV, "show", "kp-show-42")).toBe(
      `${PROVIDER_ID_TV}://show/kp-show-42`,
    );
  });

  test("movie guid uses movie provider", () => {
    expect(buildGuid(PROVIDER_ID_MOVIE, "movie", "kp-movie-42")).toBe(
      `${PROVIDER_ID_MOVIE}://movie/kp-movie-42`,
    );
  });
});

// ── Title scoring ─────────────────────────────────────────────────────────────

describe("titleScore", () => {
  test("exact match = 100", () => {
    expect(titleScore("Два Холма", film)).toBe(100);
  });

  test("case-insensitive exact match = 100", () => {
    expect(titleScore("два холма", film)).toBe(100);
  });

  test("unrelated query scores low", () => {
    expect(titleScore("Звёздные войны", film)).toBeLessThan(30);
  });
});

// ── mapMatchResults ───────────────────────────────────────────────────────────

describe("mapMatchResults", () => {
  test("returns single item by default (manual=false)", () => {
    const results = mapMatchResults([film], "show", "Два Холма", false);
    expect(results).toHaveLength(1);
  });

  test("returns all items when manual=true", () => {
    const films = [film, { ...film, kinopoiskId: 99999, nameRu: "Other" }];
    const results = mapMatchResults(films, "show", "Два Холма", true);
    expect(results).toHaveLength(2);
  });

  test("result has required Plex fields", () => {
    const [result] = mapMatchResults([film], "show", "Два Холма", false);
    expect(result).toHaveProperty("ratingKey");
    expect(result).toHaveProperty("key");
    expect(result).toHaveProperty("guid");
    expect(result).toHaveProperty("type", "show");
    expect(result).toHaveProperty("title");
    expect(result).toHaveProperty("originallyAvailableAt");
  });

  test("show key ends with /children", () => {
    const [result] = mapMatchResults([film], "show", "Два Холма", false);
    expect(result.key as string).toMatch(/\/children$/);
  });

  test("movie key does NOT end with /children", () => {
    const movieFilm = { ...film, type: "FILM" as const };
    const [result] = mapMatchResults([movieFilm], "movie", "Два Холма", false);
    expect(result.key as string).not.toMatch(/\/children$/);
  });

  test("GUID uses correct provider and format", () => {
    const [result] = mapMatchResults([film], "show", "Два Холма", false);
    expect(result.guid as string).toMatch(
      new RegExp(`^${PROVIDER_ID_TV}://show/`),
    );
  });
});

// ── mapSeriesMetadata ─────────────────────────────────────────────────────────

describe("mapSeriesMetadata", () => {
  const mapped = mapSeriesMetadata(film, staff);

  test("type is show", () => expect(mapped.type).toBe("show"));
  test("key ends with /children", () =>
    expect(mapped.key).toMatch(/\/children$/));
  test("guid format correct", () => {
    expect(mapped.guid).toBe(
      `${PROVIDER_ID_TV}://show/${encodeSeriesKey(film.kinopoiskId)}`,
    );
  });
  test("ratingKey is encoded", () =>
    expect(mapped.ratingKey).toBe(encodeSeriesKey(film.kinopoiskId)));
  test("title mapped", () => expect(mapped.title).toBe("Два Холма"));
  test("genres mapped", () => expect(mapped.Genre?.[0].tag).toBe("драма"));
  test("director mapped", () =>
    expect(mapped.Director?.[0].tag).toBe("Иван Иванов"));
  test("actor mapped", () => expect(mapped.Role?.[0].tag).toBe("Пётр Петров"));
  test("rating mapped", () => expect(mapped.Rating?.[0].value).toBe(7.5));
});

// ── mapSeasonMetadata ─────────────────────────────────────────────────────────

describe("mapSeasonMetadata", () => {
  const mapped = mapSeasonMetadata(film, 1, season.episodes);

  test("type is season", () => expect(mapped.type).toBe("season"));
  test("key ends with /children", () =>
    expect(mapped.key).toMatch(/\/children$/));
  test("parentKey ends with /children", () =>
    expect(mapped.parentKey).toMatch(/\/children$/));
  test("index is season number", () => expect(mapped.index).toBe(1));
  test("parentType is show", () => expect(mapped.parentType).toBe("show"));
  test("Children size matches episode count", () =>
    expect(mapped.Children?.size).toBe(2));
  test("guid format correct", () => {
    expect(mapped.guid).toBe(
      `${PROVIDER_ID_TV}://season/${encodeSeasonKey(film.kinopoiskId, 1)}`,
    );
  });
});

// ── mapEpisodeMetadata ────────────────────────────────────────────────────────

describe("mapEpisodeMetadata", () => {
  const ep = season.episodes[0];
  const mapped = mapEpisodeMetadata(film, ep);

  test("type is episode", () => expect(mapped.type).toBe("episode"));
  test("index is episode number", () => expect(mapped.index).toBe(1));
  test("parentIndex is season number", () =>
    expect(mapped.parentIndex).toBe(1));
  test("parentType is season", () => expect(mapped.parentType).toBe("season"));
  test("grandparentType is show", () =>
    expect(mapped.grandparentType).toBe("show"));
  test("key does NOT end with /children", () =>
    expect(mapped.key).not.toMatch(/\/children$/));
  test("parentKey ends with /children", () =>
    expect(mapped.parentKey).toMatch(/\/children$/));
  test("grandparentKey ends with /children", () =>
    expect(mapped.grandparentKey).toMatch(/\/children$/));
  test("guid format correct", () => {
    expect(mapped.guid).toBe(
      `${PROVIDER_ID_TV}://episode/${encodeEpKey(film.kinopoiskId, 1, 1)}`,
    );
  });
});

// ── mapMovieMetadata ──────────────────────────────────────────────────────────

describe("mapMovieMetadata", () => {
  const movieFilm = { ...film, type: "FILM" as const };
  const mapped = mapMovieMetadata(movieFilm, staff);

  test("type is movie", () => expect(mapped.type).toBe("movie"));
  test("key does NOT end with /children", () =>
    expect(mapped.key).not.toMatch(/\/children$/));
  test("guid uses movie provider", () => {
    expect(mapped.guid).toMatch(new RegExp(`^${PROVIDER_ID_MOVIE}://movie/`));
  });
});
