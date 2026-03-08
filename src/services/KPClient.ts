import Redis from "ioredis";

const KP_BASE = "https://kinopoiskapiunofficial.tech";
const QUOTA_PER_KEY = 500;
const SAFETY_MARGIN = 10;
const RESET_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface KpFilm {
  kinopoiskId: number;
  nameRu?: string;
  nameEn?: string;
  nameOriginal?: string;
  posterUrl?: string;
  coverUrl?: string;
  ratingKinopoisk?: number;
  year?: number;
  filmLength?: number;
  description?: string;
  shortDescription?: string;
  type:
    | "FILM"
    | "TV_SERIES"
    | "MINI_SERIES"
    | "TV_SHOW"
    | "ANIMATED_SERIES"
    | "VIDEO"
    | "SHORT_FILM";
  genres: Array<{ genre: string }>;
  countries: Array<{ country: string }>;
  ratingMpaa?: string;
  ratingAgeLimits?: string;
  startYear?: number;
  endYear?: number;
}

export interface KpSearchFilm {
  filmId: number;
  nameRu?: string;
  nameEn?: string;
  nameOriginal?: string;
  type: string;
  year?: string;
  posterUrl?: string;
  rating?: string;
}

export interface KpSearchResult {
  films: KpSearchFilm[];
  pagesCount: number;
}

export interface KpSeasonsResult {
  total: number;
  items: Array<{
    number: number;
    episodes: Array<{
      seasonNumber: number;
      episodeNumber: number;
      nameRu?: string;
      nameEn?: string;
      synopsis?: string;
      releaseDate?: string;
    }>;
  }>;
}

export interface KpStaffMember {
  staffId: number;
  nameRu?: string;
  nameEn?: string;
  description?: string;
  posterUrl?: string;
  professionKey: "ACTOR" | "DIRECTOR" | "WRITER" | "PRODUCER" | string;
}

interface KeyState {
  key: string;
  remaining: number;
  resetAt: number;
}

// ── TV types for client-side filtering ───────────────────────────────────────
// /api/v2.1/films/search-by-keyword does NOT accept type or year params.
// Filtering is done here after receiving results.

const TV_TYPES = new Set([
  "TV_SERIES",
  "MINI_SERIES",
  "TV_SHOW",
  "ANIMATED_SERIES",
]);
const FILM_TYPES = new Set(["FILM", "VIDEO", "SHORT_FILM"]);

// ── Low-level fetch — throws typed errors ─────────────────────────────────────

async function kpGet<T>(url: string, apiKey: string): Promise<T> {
  const res = await fetch(url, {
    headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
  });
  if (res.status === 401) throw new Error("KP_UNAUTHORIZED");
  if (res.status === 402) throw new Error("KP_QUOTA_EXCEEDED");
  if (res.status === 404) throw new Error(`KP_NOT_FOUND: ${url}`);
  if (!res.ok) throw new Error(`KP_ERROR_${res.status}: ${url}`);
  return res.json() as Promise<T>;
}

export class KPClient {
  private redis: Redis;
  private keys: KeyState[];
  private currentIndex = 0;

  constructor(redis: Redis, apiKeys: string[]) {
    if (!apiKeys.length) throw new Error("At least one KP API key is required");
    this.redis = redis;
    this.keys = apiKeys.map((k) => ({
      key: k,
      remaining: QUOTA_PER_KEY,
      resetAt: Date.now(),
    }));
  }

  async init(): Promise<void> {
    for (const ks of this.keys) {
      const data = await this.redis.hgetall(`kp:quota:${ks.key}`);
      if (data?.remaining !== undefined) {
        ks.remaining = parseInt(data.remaining, 10);
        ks.resetAt = parseInt(data.resetAt, 10);
        if (Date.now() - ks.resetAt >= RESET_WINDOW_MS) {
          ks.remaining = QUOTA_PER_KEY;
          ks.resetAt = Date.now();
          await this.persistKey(ks);
          console.log(`[KPClient] Key ...${ks.key.slice(-6)}: quota reset`);
        }
      } else {
        await this.persistKey(ks);
        console.log(`[KPClient] Key ...${ks.key.slice(-6)}: initialized`);
      }
    }
    this.currentIndex = this.findActiveIndex();
    const active = this.keys.filter((k) => k.remaining > SAFETY_MARGIN).length;
    console.log(
      `[KPClient] ${active}/${this.keys.length} keys have remaining quota`,
    );
  }

  private findActiveIndex(): number {
    for (let i = 0; i < this.keys.length; i++) {
      if (this.keys[i].remaining > SAFETY_MARGIN) return i;
    }
    return -1;
  }

  private async persistKey(ks: KeyState): Promise<void> {
    await this.redis.hset(`kp:quota:${ks.key}`, {
      remaining: String(ks.remaining),
      resetAt: String(ks.resetAt),
    });
  }

  private async acquireKey(): Promise<string> {
    // Try all keys starting from currentIndex
    for (let attempt = 0; attempt < this.keys.length; attempt++) {
      const idx = (this.currentIndex + attempt) % this.keys.length;
      const ks = this.keys[idx];
      if (ks.remaining > SAFETY_MARGIN) {
        this.currentIndex = idx;
        ks.remaining--;
        await this.persistKey(ks);
        if (ks.remaining <= SAFETY_MARGIN) {
          const next = this.findActiveIndex();
          if (next !== -1 && next !== idx) {
            console.log(
              `[KPClient] Key ...${ks.key.slice(-6)} low (${ks.remaining}), rotating to index ${next}`,
            );
            this.currentIndex = next;
          }
        }
        return ks.key;
      }
    }
    throw new Error("All KP API keys exhausted");
  }

  private async cached<T>(
    cacheKey: string,
    ttl: number,
    fetcher: (apiKey: string) => Promise<T>,
  ): Promise<T> {
    const hit = await this.redis.get(cacheKey);
    if (hit) return JSON.parse(hit) as T;
    const apiKey = await this.acquireKey();
    try {
      const result = await fetcher(apiKey);
      await this.redis.setex(cacheKey, ttl, JSON.stringify(result));
      return result;
    } catch (err) {
      // If this key hit quota mid-request, mark it exhausted and retry once
      if (err instanceof Error && err.message === "KP_QUOTA_EXCEEDED") {
        const ks = this.keys.find((k) => k.key === apiKey);
        if (ks) {
          ks.remaining = 0;
          await this.persistKey(ks);
          console.warn(
            `[KPClient] Key ...${apiKey.slice(-6)} hit 402, marked exhausted`,
          );
        }
        this.currentIndex = this.findActiveIndex();
        if (this.currentIndex === -1)
          throw new Error("All KP API keys exhausted");
        const retryKey = this.keys[this.currentIndex].key;
        const result = await fetcher(retryKey);
        await this.redis.setex(cacheKey, ttl, JSON.stringify(result));
        return result;
      }
      throw err;
    }
  }

  getFilm(id: number): Promise<KpFilm> {
    return this.cached(`kp:film:${id}`, 30 * 24 * 3600, (apiKey) =>
      kpGet<KpFilm>(`${KP_BASE}/api/v2.2/films/${id}`, apiKey),
    );
  }

  // NOTE: /api/v2.1/films/search-by-keyword accepts ONLY keyword + page.
  // type and year are NOT API parameters — filtering is done client-side below.
  async searchByKeyword(
    keyword: string,
    mediaClass: "FILM" | "TV_SERIES",
    year?: number,
  ): Promise<KpSearchResult> {
    const safeKw = encodeURIComponent(keyword.toLowerCase());
    const yearStr = year ? String(year) : "any";
    const cacheKey = `kp:search:${mediaClass.toLowerCase()}:${safeKw}:${yearStr}`;

    const raw = await this.cached(cacheKey, 7 * 24 * 3600, (apiKey) =>
      kpGet<KpSearchResult>(
        `${KP_BASE}/api/v2.1/films/search-by-keyword?keyword=${encodeURIComponent(keyword)}&page=1`,
        apiKey,
      ),
    );

    // Client-side filtering by type
    const typeSet = mediaClass === "TV_SERIES" ? TV_TYPES : FILM_TYPES;
    let filtered = raw.films.filter((f) => typeSet.has(f.type));

    // Client-side filtering by year
    if (year && filtered.length > 0) {
      const yearFiltered = filtered.filter((f) => f.year === String(year));
      if (yearFiltered.length > 0) filtered = yearFiltered;
      // If year filter yields 0, keep unfiltered-by-year set (avoids false empty)
    }

    // Fall back to all results if type filter yields 0 (edge cases in KP types)
    if (filtered.length === 0) filtered = raw.films;

    return { films: filtered, pagesCount: raw.pagesCount };
  }

  getSeasons(id: number): Promise<KpSeasonsResult> {
    return this.cached(`kp:seasons:${id}`, 7 * 24 * 3600, (apiKey) =>
      kpGet<KpSeasonsResult>(`${KP_BASE}/api/v2.2/films/${id}/seasons`, apiKey),
    );
  }

  getStaff(id: number): Promise<KpStaffMember[]> {
    return this.cached(`kp:staff:${id}`, 30 * 24 * 3600, (apiKey) =>
      kpGet<KpStaffMember[]>(`${KP_BASE}/api/v1/staff?filmId=${id}`, apiKey),
    );
  }

  getQuotaStatus(): Array<{ key: string; remaining: number; resetAt: Date }> {
    return this.keys.map((ks) => ({
      key: `...${ks.key.slice(-6)}`,
      remaining: ks.remaining,
      resetAt: new Date(ks.resetAt),
    }));
  }
}
