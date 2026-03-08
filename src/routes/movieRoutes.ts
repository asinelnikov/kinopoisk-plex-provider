import { Router } from "express";
import type { KPClient } from "../services/KPClient";
import {
  buildMovieProviderResponse,
  decodeKey,
  mapMovieMetadata,
  mapMatchResults,
} from "../mappers/KPMapper";
import { API_PATHS } from "../constants";
import logger from "../utils/logger";

export function createMovieRouter(kp: KPClient): Router {
  const router = Router();

  router.get("/", (_req, res) => res.json(buildMovieProviderResponse()));

  // ── Match ──────────────────────────────────────────────────────────────────
  router.post(API_PATHS.LIBRARY_MATCHES, async (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const query = (body.query ?? body.title) as string | undefined;
      const year = body.year !== undefined ? Number(body.year) : undefined;
      const manual = body.manual === 1 || body.manual === "1";

      logger.info(
        `[Movie] match: query="${query}" year=${year ?? "none"} manual=${manual}`,
      );

      if (!query) {
        logger.warn(
          `[Movie] match rejected — no query. body: ${JSON.stringify(body)}`,
        );
        return res
          .status(400)
          .json({ error: "could not determine title from request" });
      }

      const searchResult = await kp.searchByKeyword(query, "FILM", year);
      logger.info(
        `[Movie] search returned ${searchResult.films.length} filtered results`,
      );

      const candidates = searchResult.films.slice(0, 10);
      const enriched = await Promise.all(
        candidates.map((f) => kp.getFilm(f.filmId).catch(() => null)),
      );
      const films = enriched.filter(
        (f): f is NonNullable<typeof f> => f !== null,
      );

      const metadata = mapMatchResults(films, "movie", query, manual);
      logger.info(`[Movie] returning ${metadata.length} match result(s)`);

      res.json({
        MediaContainer: {
          size: metadata.length,
          offset: 0,
          totalSize: metadata.length,
          identifier: "tv.plex.agents.custom.kinopoisk.movie",
          Metadata: metadata,
        },
      });
    } catch (err) {
      logger.error(`[Movie] match error: ${err}`);
      res.status(500).json({ error: String(err) });
    }
  });

  // ── Metadata ───────────────────────────────────────────────────────────────
  router.get(`${API_PATHS.LIBRARY_METADATA}/:ratingKey`, async (req, res) => {
    const { ratingKey } = req.params;
    try {
      const decoded = decodeKey(ratingKey);
      if (decoded.type !== "movie") {
        return res
          .status(400)
          .json({ error: `Expected movie ratingKey, got: ${ratingKey}` });
      }
      logger.info(`[Movie] metadata: ${ratingKey}`);
      const [film, staff] = await Promise.all([
        kp.getFilm(decoded.id),
        kp.getStaff(decoded.id),
      ]);
      res.json({
        MediaContainer: {
          size: 1,
          offset: 0,
          totalSize: 1,
          identifier: "tv.plex.agents.custom.kinopoisk.movie",
          Metadata: [mapMovieMetadata(film, staff)],
        },
      });
    } catch (err) {
      logger.error(`[Movie] metadata error for ${ratingKey}: ${err}`);
      res.status(500).json({ error: String(err) });
    }
  });

  // ── Images ────────────────────────────────────────────────────────────────
  router.get(
    `${API_PATHS.LIBRARY_METADATA}/:ratingKey/images`,
    async (req, res) => {
      const { ratingKey } = req.params;
      try {
        const decoded = decodeKey(ratingKey);
        if (decoded.type !== "movie")
          return res.status(400).json({ error: "Expected movie ratingKey" });
        logger.info(`[Movie] images: ${ratingKey}`);
        const film = await kp.getFilm(decoded.id);
        const images: Array<{ type: string; url: string; alt: string }> = [];
        const alt = film.nameRu || film.nameEn || "";
        if (film.posterUrl)
          images.push({ type: "coverPoster", url: film.posterUrl, alt });
        if (film.coverUrl)
          images.push({ type: "background", url: film.coverUrl, alt });
        else if (film.posterUrl)
          images.push({ type: "background", url: film.posterUrl, alt });
        res.json({
          MediaContainer: {
            size: images.length,
            offset: 0,
            totalSize: images.length,
            identifier: "tv.plex.agents.custom.kinopoisk.movie",
            Image: images,
          },
        });
      } catch (err) {
        logger.error(`[Movie] images error for ${ratingKey}: ${err}`);
        res.status(500).json({ error: String(err) });
      }
    },
  );

  // ── Extras ────────────────────────────────────────────────────────────────
  router.get(`${API_PATHS.LIBRARY_METADATA}/:ratingKey/extras`, (_req, res) => {
    res.json({
      MediaContainer: {
        size: 0,
        offset: 0,
        totalSize: 0,
        identifier: "tv.plex.agents.custom.kinopoisk.movie",
        Metadata: [],
      },
    });
  });

  return router;
}
