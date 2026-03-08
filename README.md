# kinopoisk-plex-provider

Custom metadata provider for Plex Media Server that sources Russian-language metadata (titles, descriptions, posters, cast, genres, ratings) from [kinopoiskapiunofficial.tech](https://kinopoiskapiunofficial.tech).

Built as a Node.js/TypeScript HTTP server running in Docker. Plex talks to it via the Custom Metadata Providers API introduced in Plex Media Server 1.43+.

---

## What this solves

Plex has no native Kinopoisk integration. The legacy `Kinopoisk.bundle` Python plugin stopped working with modern Plex versions. This provider replaces it using the current Plex metadata provider API, with:

- Cyrillic titles, descriptions, genres, and cast from Kinopoisk
- Poster and backdrop images
- Director and actor credits
- Season and episode metadata for TV series
- Redis-backed caching (films: 30 days, search: 7 days, seasons: 7 days)
- Rotation across up to 4 API keys with automatic 402 handling and per-key quota tracking

---

## Requirements

- Plex Media Server **1.43.0.10492 or later**
- Active **Plex Pass** (Custom Metadata Providers require Plex Pass)
- API key from [kinopoiskapiunofficial.tech](https://kinopoiskapiunofficial.tech) (free tier: 500 requests/24h per key)
- Docker (on the same host as Plex, or on a host Plex can reach over the network)

---

## Architecture

```
Plex Media Server
      │  HTTP (Custom Metadata Provider API)
      ▼
kinopoisk-provider  (Node.js/TypeScript, port 3100)
      │
      ├── /movie  →  movie libraries
      └── /tv     →  TV libraries
            │
            ├── Redis  (caching + quota state)
            └── kinopoiskapiunofficial.tech API
```

Plex must reach the provider over HTTP. On Synology NAS with both Plex (native package) and the provider (Docker container), use the Docker bridge gateway IP `172.17.0.1` in the Plex provider URL — not `localhost`. Confirm the correct IP with:

```bash
ip addr show docker0 | grep inet
```

---

## Setup

### 1. Get API keys

Register at [kinopoiskapiunofficial.tech](https://kinopoiskapiunofficial.tech). Free tier gives 500 requests per key per 24h. Register multiple keys (up to 4 supported) to increase daily capacity.

### 2. Clone and configure

```bash
git clone https://github.com/YOUR_USERNAME/kinopoisk-plex-provider.git
cd kinopoisk-plex-provider
cp .env.example .env
```

Edit `.env`:

```env
KP_API_KEYS=key1,key2,key3,key4
REDIS_URL=redis://redis:6379
LOG_LEVEL=warn
PORT=3000
```

`LOG_LEVEL=warn` is recommended for production. Use `info` when debugging to see per-request logs.

### 3. Build and run

```bash
npm install
npm run build
docker compose up -d
```

Verify the provider is running:

```bash
curl http://localhost:3100/movie | python3 -m json.tool
curl http://localhost:3100/tv | python3 -m json.tool
```

Expected: JSON with `MediaProvider.identifier` set to `tv.plex.agents.custom.kinopoisk.movie` and `tv.plex.agents.custom.kinopoisk.tv` respectively.

### 4. Register in Plex

1. Plex Web UI → Settings → **Agents** (under the Libraries section in the left sidebar)
2. Click **Add Provider** (top right of the Custom Metadata Providers section)
3. Enter `http://<docker-host-ip>:3100/movie` → Save
4. Click **Add Provider** again
5. Enter `http://<docker-host-ip>:3100/tv` → Save

**Synology note:** Use `http://172.17.0.1:3100/movie` and `http://172.17.0.1:3100/tv` (Docker bridge gateway). Plex runs outside Docker and must use this IP to reach the container.

### 5. Create or update libraries

When creating a new library: **Add Library** → select type → Add Folders → **Advanced** tab → find the **Agent** dropdown (separate from the Scanner dropdown above it) → select **Кинопоиск (Фильмы)** for movie libraries or **Кинопоиск (Сериалы)** for TV libraries.

**Important:** If the Кинопоиск agent does not appear in the Agent dropdown:

1. Make sure you are looking at the **Agent** dropdown, not the **Scanner** dropdown — they are two separate controls in the Advanced tab
2. Restart Plex to force it to re-read the provider registry
3. If still missing: delete the library and recreate it — Plex only picks up newly registered providers on library creation, not on edit

---

## Folder structure expected by Plex

```
TV:
  Show Name (YEAR)/
    Season 01/
      Show Name - S01E01.mkv

Movies:
  Movie Name (YEAR)/
    Movie Name (YEAR).mkv
```

---

## Deploying to Synology NAS

Full step-by-step deployment guide for Synology DS923+ (applicable to any Synology running Container Manager) is in `docs/kinopoisk-deployment-ops.docx`.

Quick reference:

```bash
# Windows — build and export
npm run build
docker build -t kinopoisk-provider:latest .
docker save kinopoisk-provider:latest -o kinopoisk-provider.tar
scp -O -P 22 kinopoisk-provider.tar user@nas-ip:/volume1/docker/kinopoisk-provider/

# NAS — import and start (add these aliases to ~/.bashrc)
alias kp-redeploy='sudo docker load < /volume1/docker/kinopoisk-provider/kinopoisk-provider.tar && \
  sudo docker compose -f /volume1/docker/kinopoisk-provider/docker-compose.yml down && \
  sudo docker compose -f /volume1/docker/kinopoisk-provider/docker-compose.yml up -d'

alias kp-logs='sudo docker logs kinopoisk-provider --tail=100 -f'
alias kp-restart='sudo docker compose -f /volume1/docker/kinopoisk-provider/docker-compose.yml restart kinopoisk-provider'
```

**Plex on Synology by default uses port 32400**. Verify with:

```bash
curl -s http://localhost:32400/identity
```

---

## API quota monitoring

```bash
# From browser or any machine on the network
curl http://<nas-ip>:3100/quota

# Example response
[
  { "key": "...11a1a1", "remaining": 487, "resetAt": "2026-03-07T00:51:39.196Z" },
  { "key": "...22b2b2", "remaining": 500, "resetAt": "2026-03-07T00:51:39.197Z" }
]
```

When a key hits the 24h limit (402 from KP API), KPClient auto-rotates to the next available key. The exhausted key is marked in Redis and skipped until the next container restart after the reset window.

---

## Environment variables

| Variable      | Required | Default                  | Description                                         |
| ------------- | -------- | ------------------------ | --------------------------------------------------- |
| `KP_API_KEYS` | Yes      | —                        | Comma-separated list of API keys (1–4)              |
| `REDIS_URL`   | No       | `redis://localhost:6379` | Redis connection URL                                |
| `PORT`        | No       | `3000`                   | HTTP server port (inside container)                 |
| `LOG_LEVEL`   | No       | `info`                   | Winston log level: `error`, `warn`, `info`, `debug` |

---

## Redis key schema

| Key                                 | Type          | TTL     | Contents               |
| ----------------------------------- | ------------- | ------- | ---------------------- |
| `kp:quota:{apiKey}`                 | Hash          | none    | `remaining`, `resetAt` |
| `kp:film:{id}`                      | String (JSON) | 30 days | Full KpFilm object     |
| `kp:search:{type}:{keyword}:{year}` | String (JSON) | 7 days  | KpSearchResult         |
| `kp:seasons:{id}`                   | String (JSON) | 7 days  | KpSeasonsResult        |
| `kp:staff:{id}`                     | String (JSON) | 30 days | KpStaffMember[]        |

---

## Provider identifiers

These are the identifiers Plex stores internally. They follow the `tv.plex.agents.custom.` prefix required by the Custom Metadata Providers spec:

- Movies: `tv.plex.agents.custom.kinopoisk.movie`
- TV: `tv.plex.agents.custom.kinopoisk.tv`

---

## Troubleshooting

| Symptom                                   | Fix                                                                                                                    |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Container exits immediately               | `.env` not found or `KP_API_KEYS` empty. Verify `.env` is in the same folder as `docker-compose.yml`.                  |
| Plex cannot reach provider                | Wrong IP in provider URL. On Synology: use `172.17.0.1`, not `localhost`. Confirm: `ip addr show docker0 \| grep inet` |
| Agent not in library dropdown             | Check you are in the Agent dropdown (below Scanner). Restart Plex. If still missing: delete and recreate the library.  |
| Metadata missing (no poster)              | Right-click item in Plex → Refresh Metadata                                                                            |
| Match returns empty results               | Use Cyrillic title. KP search is optimised for Russian.                                                                |
| All quota keys at 0                       | Wait for 24h reset window, then restart container. Or register additional API keys.                                    |
| 402 errors in log                         | Normal — KPClient auto-rotates. Only a problem if all keys show 0 in `/quota`.                                         |
| curl to localhost:33222 fails on Synology | Plex on Synology uses port 32400. Use `http://localhost:32400`.                                                        |

---

## Documentation

Full reference documents are in `docs/`:

- `kinopoisk-implementation-guide.docx` — complete architecture, all source files, TypeScript types, KPMapper, KPClient, route handlers
- `kinopoisk-deployment-ops.docx` — Synology deployment, Plex registration, operations, log management, troubleshooting
- `dev-environment-setup.docx` — Windows 11 dev environment: VS Code, Node.js, Docker Desktop, WSL2, Continue AI assistant

---

## License

MIT
