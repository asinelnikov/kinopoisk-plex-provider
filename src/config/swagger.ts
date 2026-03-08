/**
 * Swagger/OpenAPI Configuration
 */

import swaggerJsdoc from "swagger-jsdoc";

const baseUrl = process.env.BASE_URL || "http://localhost:3000";

const options: swaggerJsdoc.Options = {
  definition: {
    openapi: "3.0.0",
    info: {
      title: "Kinopoisk Provider API",
      version: "1.0.0",
      description:
        "A Plex-compatible Custom Metadata Provider for movies and TV shows using kinopoiskapiunofficial.tech",
      contact: {
        name: "API Support",
      },
      license: {
        name: "ISC",
      },
    },
    servers: [
      {
        url: baseUrl,
        description: "API server",
      },
    ],
    tags: [
      {
        name: "Provider",
        description: "MediaProvider definition endpoints",
      },
      {
        name: "Metadata",
        description: "Metadata retrieval by ratingKey",
      },
      {
        name: "Match",
        description: "Content matching and search",
      },
    ],
  },
  apis: ["./src/routes/*.ts"],
};

export const swaggerSpec = swaggerJsdoc(options);
