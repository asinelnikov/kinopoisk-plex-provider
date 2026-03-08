import Redis from "ioredis";
import { KPClient } from "./services/KPClient";
import { createApp } from "./app";
import { config, validateConfig } from "./config/env";

async function main() {
  // Validate all required config before touching Redis or network
  try {
    validateConfig();
  } catch (error) {
    console.error(
      "Configuration error:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  }

  // ── Redis ──────────────────────────────────────────────────────────
  const redis = new Redis(config.redis.url, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
  });
  redis.on("error", (err) => console.error("[Redis]", err));
  redis.on("connect", () => console.log("[Redis] connected"));

  // ── KPClient ───────────────────────────────────────────────────────
  const kp = new KPClient(redis, config.kinopoisk.apiKeys);
  await kp.init();

  // ── Express ────────────────────────────────────────────────────────
  const app = createApp(kp);
  app.listen(config.server.port, () => {
    console.log(`Kinopoisk provider listening on port ${config.server.port}`);
    console.log(`TV:    http://localhost:${config.server.port}/tv`);
    console.log(`Movie: http://localhost:${config.server.port}/movie`);
    console.log(`Quota: http://localhost:${config.server.port}/quota`);
    console.log(`Docs:  http://localhost:${config.server.port}/api-docs`);
  });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
