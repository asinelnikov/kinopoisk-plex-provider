import express, { Application } from "express";
import swaggerUi from "swagger-ui-express";
import { createTvRouter } from "./routes/tvRoutes";
import { createMovieRouter } from "./routes/movieRoutes";
import { swaggerSpec } from "./config/swagger";
import logger from "./utils/logger";
import type { KPClient } from "./services/KPClient";

export function createApp(kp: KPClient): Application {
  const app = express();

  // Log every incoming request before any routing
  app.use((req, _res, next) => {
    logger.info(`Incoming Request: ${req.method} ${req.path}`);
    next();
  });

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Log full body of every POST — catches anything Plex sends regardless of path
  app.use((req, _res, next) => {
    if (req.method === "POST") {
      logger.info(`[POST body] ${req.path} — ${JSON.stringify(req.body)}`);
    }
    next();
  });

  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  app.get("/api-docs.json", (_req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.send(swaggerSpec);
  });

  // ── Debug echo ─────────────────────────────────────────────────────────────
  // POST /debug/echo — returns body and headers verbatim.
  // Use from test.http to verify body parsing.
  app.post("/debug/echo", (req, res) => {
    logger.info(`[Debug] echo body: ${JSON.stringify(req.body)}`);
    res.json({ received_body: req.body, received_headers: req.headers });
  });

  // ── Routes ─────────────────────────────────────────────────────────────────
  app.use("/tv", createTvRouter(kp));
  app.use("/movie", createMovieRouter(kp));

  // ── Quota ──────────────────────────────────────────────────────────────────
  app.get("/quota", (_req, res) => {
    res.json(kp.getQuotaStatus());
  });

  // ── Health ─────────────────────────────────────────────────────────────────
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  return app;
}
