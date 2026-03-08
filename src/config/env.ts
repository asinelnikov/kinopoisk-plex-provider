/**
 * Environment configuration
 */

import dotenv from "dotenv";
import path from "path";

// Load .env file
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

/**
 * Environment configuration object
 */
export const config = {
  kinopoisk: {
    apiKeys: (process.env.KP_API_KEYS || "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean),
  },
  redis: {
    url: process.env.REDIS_URL || "redis://localhost:6379",
  },
  server: {
    port: parseInt(process.env.PORT || "3000", 10),
  },
};

/**
 * Validates that required environment variables are set
 */
export function validateConfig(): void {
  const errors: string[] = [];

  if (!config.kinopoisk.apiKeys.length) {
    errors.push(
      "KP_API_KEYS is not set — provide at least one Kinopoisk API key (comma-separated)",
    );
  }

  if (errors.length > 0) {
    throw new Error(
      `Configuration validation failed:\n${errors.map((e) => `  - ${e}`).join("\n")}`,
    );
  }
}
