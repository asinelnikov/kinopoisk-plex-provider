import { Router } from "express";
import type { KPClient } from "../services/KPClient";
import {
  buildTvProviderResponse,
  decodeKey,
  mapSeriesMetadata,
  mapSeasonMetadata,
  mapEpisodeMetadata,
  mapMatchResults,
  encodeSeriesKey,
  encodeSeasonKey,
  buildGuid,
  PROVIDER_ID_TV,
} from "../mappers/KPMapper";
import { API_PATHS } from "../constants";
import logger from "../utils/logger";

function extractYear(body: Record<string, unknown>): number | undefined {
  const type = body.type as number | undefined;
  const raw =
    type === 3 || type === 4 ? (body.parentYear ?? body.year) : body.year;
  return raw !== undefined ? Number(raw) : undefined;
}

export function createTvRouter(kp: KPClient): Router {
  const router = Router();

  router.get("/", (_req, res) => res.json(buildTvProviderResponse()));

  // ── Match ──────────────────────────────────────────────────────────────────
  router.post(API_PATHS.LIBRARY_MATCHES, async (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const type = body.type as number | undefined;
      const manual = body.manual === 1 || body.manual === "1";

      logger.info(`[TV] match raw body: ${JSON.stringify(body)}`);

      // ── type=2: show match ─────────────────────────────────────────────────
      if (type === 2) {
        const query = (body.query ?? body.title) as string | undefined;
        const year = body.year !== undefined ? Number(body.year) : undefined;
        if (!query)
          return res.status(400).json({ error: "no title in request" });

        logger.info(
          `[TV] show match: query="${query}" year=${year ?? "none"} manual=${manual}`,
        );

        const searchResult = await kp.searchByKeyword(query, "TV_SERIES", year);
        const candidates = searchResult.films.slice(0, manual ? 10 : 3);
        const enriched = await Promise.all(
          candidates.map((f) => kp.getFilm(f.filmId).catch(() => null)),
        );
        const films = enriched.filter(
          (f): f is NonNullable<typeof f> => f !== null,
        );
        const metadata = mapMatchResults(films, "show", query, manual);

        logger.info(`[TV] show match returning ${metadata.length} result(s)`);
        return res.json({
          MediaContainer: {
            size: metadata.length,
            offset: 0,
            totalSize: metadata.length,
            identifier: PROVIDER_ID_TV,
            Metadata: metadata,
          },
        });
      }

      // ── type=3: season match ───────────────────────────────────────────────
      // Plex requires season metadata in response, not show metadata.
      // We find the show, fetch its seasons, return the specific season.
      if (type === 3) {
        const parentTitle = body.parentTitle as string | undefined;
        const seasonIndex = body.index as number | undefined;
        const year = extractYear(body);
        if (!parentTitle)
          return res
            .status(400)
            .json({ error: "no parentTitle in season request" });

        logger.info(
          `[TV] season match: show="${parentTitle}" season=${seasonIndex} year=${year ?? "none"}`,
        );

        const searchResult = await kp.searchByKeyword(
          parentTitle,
          "TV_SERIES",
          year,
        );
        if (searchResult.films.length === 0) {
          logger.warn(`[TV] season match: no results for "${parentTitle}"`);
          return res.json({
            MediaContainer: {
              size: 0,
              offset: 0,
              totalSize: 0,
              identifier: PROVIDER_ID_TV,
              Metadata: [],
            },
          });
        }

        // Take best match by title, enrich with full film data
        const topFilm = await kp
          .getFilm(searchResult.films[0].filmId)
          .catch(() => null);
        if (!topFilm) {
          return res.json({
            MediaContainer: {
              size: 0,
              offset: 0,
              totalSize: 0,
              identifier: PROVIDER_ID_TV,
              Metadata: [],
            },
          });
        }

        const seasons = await kp.getSeasons(topFilm.kinopoiskId);

        // Find the requested season; fall back to season 1 if index missing
        const targetNum = seasonIndex ?? 1;
        const season =
          seasons.items.find((s) => s.number === targetNum) ?? seasons.items[0];

        if (!season) {
          logger.warn(
            `[TV] season match: season ${targetNum} not found for film ${topFilm.kinopoiskId}`,
          );
          return res.json({
            MediaContainer: {
              size: 0,
              offset: 0,
              totalSize: 0,
              identifier: PROVIDER_ID_TV,
              Metadata: [],
            },
          });
        }

        const seasonMeta = mapSeasonMetadata(
          topFilm,
          season.number,
          season.episodes,
        );
        logger.info(
          `[TV] season match returning season ${season.number} for kp-show-${topFilm.kinopoiskId}`,
        );

        return res.json({
          MediaContainer: {
            size: 1,
            offset: 0,
            totalSize: 1,
            identifier: PROVIDER_ID_TV,
            Metadata: [seasonMeta],
          },
        });
      }

      // ── type=4: episode match ──────────────────────────────────────────────
      if (type === 4) {
        const parentTitle = body.parentTitle as string | undefined;
        const seasonIndex = (body.parentIndex ?? body.index) as
          | number
          | undefined;
        const episodeIndex = body.index as number | undefined;
        const year = extractYear(body);
        if (!parentTitle)
          return res
            .status(400)
            .json({ error: "no parentTitle in episode request" });

        logger.info(
          `[TV] episode match: show="${parentTitle}" S${seasonIndex}E${episodeIndex}`,
        );

        const searchResult = await kp.searchByKeyword(
          parentTitle,
          "TV_SERIES",
          year,
        );
        if (searchResult.films.length === 0) {
          return res.json({
            MediaContainer: {
              size: 0,
              offset: 0,
              totalSize: 0,
              identifier: PROVIDER_ID_TV,
              Metadata: [],
            },
          });
        }

        const topFilm = await kp
          .getFilm(searchResult.films[0].filmId)
          .catch(() => null);
        if (!topFilm) {
          return res.json({
            MediaContainer: {
              size: 0,
              offset: 0,
              totalSize: 0,
              identifier: PROVIDER_ID_TV,
              Metadata: [],
            },
          });
        }

        const seasons = await kp.getSeasons(topFilm.kinopoiskId);
        const season = seasons.items.find(
          (s) => s.number === (seasonIndex ?? 1),
        );
        if (!season) {
          return res.json({
            MediaContainer: {
              size: 0,
              offset: 0,
              totalSize: 0,
              identifier: PROVIDER_ID_TV,
              Metadata: [],
            },
          });
        }

        const ep = season.episodes.find(
          (e) => e.episodeNumber === (episodeIndex ?? 1),
        );
        if (!ep) {
          return res.json({
            MediaContainer: {
              size: 0,
              offset: 0,
              totalSize: 0,
              identifier: PROVIDER_ID_TV,
              Metadata: [],
            },
          });
        }

        const epMeta = mapEpisodeMetadata(topFilm, ep);
        logger.info(
          `[TV] episode match returning S${season.number}E${ep.episodeNumber}`,
        );

        return res.json({
          MediaContainer: {
            size: 1,
            offset: 0,
            totalSize: 1,
            identifier: PROVIDER_ID_TV,
            Metadata: [epMeta],
          },
        });
      }

      logger.warn(`[TV] unhandled match type: ${type}`);
      return res.status(400).json({ error: `Unsupported match type: ${type}` });
    } catch (err) {
      logger.error(`[TV] match error: ${err}`);
      res.status(500).json({ error: String(err) });
    }
  });

  // ── Metadata ───────────────────────────────────────────────────────────────
  router.get(`${API_PATHS.LIBRARY_METADATA}/:ratingKey`, async (req, res) => {
    const { ratingKey } = req.params;
    try {
      const decoded = decodeKey(ratingKey);
      logger.info(`[TV] metadata: ${ratingKey} (type=${decoded.type})`);

      if (decoded.type === "show") {
        const [film, staff] = await Promise.all([
          kp.getFilm(decoded.id),
          kp.getStaff(decoded.id),
        ]);
        return res.json({
          MediaContainer: {
            size: 1,
            offset: 0,
            totalSize: 1,
            identifier: PROVIDER_ID_TV,
            Metadata: [mapSeriesMetadata(film, staff)],
          },
        });
      }

      if (decoded.type === "season") {
        const [film, seasons] = await Promise.all([
          kp.getFilm(decoded.id),
          kp.getSeasons(decoded.id),
        ]);
        const s = seasons.items.find((i) => i.number === decoded.season);
        if (!s) return res.status(404).json({ error: "Season not found" });
        return res.json({
          MediaContainer: {
            size: 1,
            offset: 0,
            totalSize: 1,
            identifier: PROVIDER_ID_TV,
            Metadata: [mapSeasonMetadata(film, decoded.season, s.episodes)],
          },
        });
      }

      if (decoded.type === "episode") {
        const [film, seasons] = await Promise.all([
          kp.getFilm(decoded.id),
          kp.getSeasons(decoded.id),
        ]);
        const s = seasons.items.find((i) => i.number === decoded.season);
        if (!s) return res.status(404).json({ error: "Season not found" });
        const ep = s.episodes.find((e) => e.episodeNumber === decoded.ep);
        if (!ep) return res.status(404).json({ error: "Episode not found" });
        return res.json({
          MediaContainer: {
            size: 1,
            offset: 0,
            totalSize: 1,
            identifier: PROVIDER_ID_TV,
            Metadata: [mapEpisodeMetadata(film, ep)],
          },
        });
      }

      res.status(400).json({ error: `Unexpected ratingKey: ${ratingKey}` });
    } catch (err) {
      logger.error(`[TV] metadata error for ${ratingKey}: ${err}`);
      res.status(500).json({ error: String(err) });
    }
  });

  // ── Children (/children on a show returns seasons list) ───────────────────
  router.get(
    `${API_PATHS.LIBRARY_METADATA}/:ratingKey/children`,
    async (req, res) => {
      const { ratingKey } = req.params;
      try {
        const decoded = decodeKey(ratingKey);

        if (decoded.type === "show") {
          logger.info(`[TV] children (seasons): ${ratingKey}`);
          const [film, seasons] = await Promise.all([
            kp.getFilm(decoded.id),
            kp.getSeasons(decoded.id),
          ]);
          const metadata = seasons.items.map((s) =>
            mapSeasonMetadata(film, s.number, s.episodes),
          );
          return res.json({
            MediaContainer: {
              size: metadata.length,
              offset: 0,
              totalSize: metadata.length,
              identifier: PROVIDER_ID_TV,
              Metadata: metadata,
            },
          });
        }

        if (decoded.type === "season") {
          logger.info(`[TV] children (episodes): ${ratingKey}`);
          const [film, seasons] = await Promise.all([
            kp.getFilm(decoded.id),
            kp.getSeasons(decoded.id),
          ]);
          const s = seasons.items.find((i) => i.number === decoded.season);
          if (!s) return res.status(404).json({ error: "Season not found" });
          const metadata = s.episodes.map((ep) => mapEpisodeMetadata(film, ep));
          return res.json({
            MediaContainer: {
              size: metadata.length,
              offset: 0,
              totalSize: metadata.length,
              identifier: PROVIDER_ID_TV,
              Metadata: metadata,
            },
          });
        }

        res
          .status(400)
          .json({
            error: `/children not supported for ratingKey type: ${ratingKey}`,
          });
      } catch (err) {
        logger.error(`[TV] children error for ${ratingKey}: ${err}`);
        res.status(500).json({ error: String(err) });
      }
    },
  );

  // ── Grandchildren (all episodes for a show) ───────────────────────────────
  router.get(
    `${API_PATHS.LIBRARY_METADATA}/:ratingKey/grandchildren`,
    async (req, res) => {
      const { ratingKey } = req.params;
      try {
        const decoded = decodeKey(ratingKey);
        if (decoded.type !== "show") {
          return res
            .status(400)
            .json({ error: `Expected show ratingKey for /grandchildren` });
        }
        logger.info(`[TV] grandchildren (all episodes): ${ratingKey}`);
        const [film, seasons] = await Promise.all([
          kp.getFilm(decoded.id),
          kp.getSeasons(decoded.id),
        ]);
        const allEpisodes = seasons.items.flatMap((s) =>
          s.episodes.map((ep) => mapEpisodeMetadata(film, ep)),
        );
        res.json({
          MediaContainer: {
            size: allEpisodes.length,
            offset: 0,
            totalSize: allEpisodes.length,
            identifier: PROVIDER_ID_TV,
            Metadata: allEpisodes,
          },
        });
      } catch (err) {
        logger.error(`[TV] grandchildren error for ${ratingKey}: ${err}`);
        res.status(500).json({ error: String(err) });
      }
    },
  );

  // ── Images (/images on any item returns poster + backdrop) ───────────────
  // Plex fetches this to populate artwork. Without it, only initials display.
  // Format per spec: Image array with type coverPoster, background, etc.
  router.get(
    `${API_PATHS.LIBRARY_METADATA}/:ratingKey/images`,
    async (req, res) => {
      const { ratingKey } = req.params;
      try {
        const decoded = decodeKey(ratingKey);
        logger.info(`[TV] images: ${ratingKey}`);

        // For season/episode we need the parent show id
        const filmId =
          decoded.type === "show"
            ? decoded.id
            : decoded.type === "season"
              ? decoded.id
              : decoded.type === "episode"
                ? decoded.id
                : null;

        if (filmId === null)
          return res.status(400).json({ error: "Cannot resolve filmId" });

        const film = await kp.getFilm(filmId);
        const images: Array<{ type: string; url: string; alt: string }> = [];

        if (film.posterUrl) {
          images.push({
            type: "coverPoster",
            url: film.posterUrl,
            alt: film.nameRu || film.nameEn || "",
          });
        }
        if (film.coverUrl) {
          images.push({
            type: "background",
            url: film.coverUrl,
            alt: film.nameRu || film.nameEn || "",
          });
        } else if (film.posterUrl) {
          // Use poster as background fallback so Plex always has something
          images.push({
            type: "background",
            url: film.posterUrl,
            alt: film.nameRu || film.nameEn || "",
          });
        }

        res.json({
          MediaContainer: {
            size: images.length,
            offset: 0,
            totalSize: images.length,
            identifier: PROVIDER_ID_TV,
            Image: images,
          },
        });
      } catch (err) {
        logger.error(`[TV] images error for ${ratingKey}: ${err}`);
        res.status(500).json({ error: String(err) });
      }
    },
  );

  // ── Extras (trailers etc.) — return empty, prevents 404 log noise ─────────
  router.get(`${API_PATHS.LIBRARY_METADATA}/:ratingKey/extras`, (_req, res) => {
    res.json({
      MediaContainer: {
        size: 0,
        offset: 0,
        totalSize: 0,
        identifier: PROVIDER_ID_TV,
        Metadata: [],
      },
    });
  });

  return router;
}
