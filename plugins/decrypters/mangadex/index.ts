import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?mangadex\\.(?:org|cc)/(chapter/[a-f0-9-]+|title/[a-f0-9-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LEGACY_CHAPTER_RE =
  /^https?:\/\/(?:www\.)?mangadex\.(?:org|cc)\/chapter\/(\d+)\/?(?:[?#].*)?$/i;
const CHAPTER_UUID_RE =
  /^https?:\/\/(?:www\.)?mangadex\.(?:org|cc)\/chapter\/([a-f0-9-]+)(?:[/?#].*)?$/i;
const TITLE_UUID_RE =
  /^https?:\/\/(?:www\.)?mangadex\.(?:org|cc)\/title\/([a-f0-9-]+)(?:[/?#].*)?$/i;

const API_BASE = "https://api.mangadex.org";
// MangaDex edge redirects requests with browser UAs to a challenge page.
const API_HEADERS = {
  "User-Agent": "FetchDeck/1.0",
  Accept: "application/json",
} as const;

const COVER_PAGE_LIMIT = 32;
const MAX_COVER_PAGES = 25;
const FEED_PAGE_LIMIT = 32;
const MAX_FEED_PAGES = 50;

interface ApiEnvelope {
  readonly result?: string;
}

interface MangaTitleMap {
  readonly en?: string;
  readonly [lang: string]: string | undefined;
}

interface Relationship {
  readonly id?: string;
  readonly type?: string;
  readonly attributes?: {
    readonly title?: MangaTitleMap;
    readonly status?: string;
  };
}

interface ChapterResponse extends ApiEnvelope {
  readonly data?: {
    readonly id?: string;
    readonly attributes?: {
      readonly mangaTitle?: string;
      readonly volume?: string | null;
      readonly chapter?: string | null;
      readonly title?: string | null;
      readonly translatedLanguage?: string | null;
    };
    readonly relationships?: readonly Relationship[];
  };
}

interface AtHomeResponse extends ApiEnvelope {
  readonly baseUrl?: string;
  readonly chapter?: {
    readonly hash?: string;
    readonly data?: readonly string[];
  };
}

interface MangaResponse extends ApiEnvelope {
  readonly data?: {
    readonly attributes?: {
      readonly title?: MangaTitleMap;
    };
  };
}

interface CoverCollectionResponse extends ApiEnvelope {
  readonly data?: readonly {
    readonly type?: string;
    readonly attributes?: {
      readonly volume?: string | null;
      readonly fileName?: string;
    };
  }[];
}

interface FeedCollectionResponse extends ApiEnvelope {
  readonly data?: readonly {
    readonly id?: string;
    readonly type?: string;
  }[];
}

function extFromFilename(name: string): string {
  const match = /\.([A-Za-z0-9]{2,5})(?:[?#].*)?$/.exec(name);
  return match ? `.${match[1].toLowerCase()}` : ".jpg";
}

function pickTitle(titles: MangaTitleMap | undefined): string | undefined {
  if (!titles) {
    return undefined;
  }
  if (titles.en && titles.en.trim().length > 0) {
    return titles.en.trim();
  }
  for (const val of Object.values(titles)) {
    if (val && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

async function apiGet<T extends ApiEnvelope>(ctx: HostContext, path: string): Promise<T | null> {
  const resp = await ctx.http.fetch(`${API_BASE}${path}`, { headers: API_HEADERS });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mangadex API returned HTTP ${resp.status}`);
  }
  const parsed = parseJsonObject<T>(resp.text, "mangadex API");
  if (parsed.result !== "ok") {
    throw new Error(`mangadex API returned result=${parsed.result ?? "unknown"}`);
  }
  return parsed;
}

async function decryptChapter(ctx: HostContext, chapterId: string) {
  const meta = await apiGet<ChapterResponse>(
    ctx,
    `/chapter/${encodeURIComponent(chapterId)}?includes[]=scanlation_group&includes[]=manga&includes[]=user`,
  );
  if (!meta?.data) {
    throw new Error("chapter not found on mangadex");
  }
  const attrs = meta.data.attributes ?? {};
  let mangaTitle = attrs.mangaTitle?.trim() || undefined;
  for (const rel of meta.data.relationships ?? []) {
    if (rel.type !== "manga") {
      continue;
    }
    if (rel.attributes?.status === "unavailable") {
      throw new Error("manga unavailable on mangadex");
    }
    if (!mangaTitle) {
      mangaTitle = pickTitle(rel.attributes?.title);
    }
    break;
  }

  const pkgParts = [
    mangaTitle,
    attrs.volume ? `Vol_${attrs.volume}` : undefined,
    attrs.chapter ? `Ch_${attrs.chapter}` : undefined,
    attrs.title?.trim() || undefined,
    attrs.translatedLanguage?.trim() || undefined,
  ].filter((p): p is string => Boolean(p && p.length > 0));
  const packageName = pkgParts.length > 0 ? pkgParts.join("-") : chapterId;
  const titleForFile = attrs.title?.trim() || mangaTitle || chapterId;

  const atHome = await apiGet<AtHomeResponse>(
    ctx,
    `/at-home/server/${encodeURIComponent(chapterId)}?forcePort443=false`,
  );
  const baseUrl = atHome?.baseUrl?.replace(/\/+$/, "");
  const hash = atHome?.chapter?.hash;
  const pages = atHome?.chapter?.data;
  if (!baseUrl || !hash || !pages || pages.length === 0) {
    throw new Error("mangadex chapter has no image pages");
  }

  const links: DecryptedLink[] = [];
  let pageIndex = 0;
  for (const page of pages) {
    if (!page) {
      continue;
    }
    pageIndex += 1;
    links.push({
      url: `${baseUrl}/data/${hash}/${page}`,
      filename: `${titleForFile}-Page_${pageIndex}${extFromFilename(page)}`,
    });
  }
  if (links.length === 0) {
    throw new Error("mangadex chapter returned no usable pages");
  }
  return { packageName, links };
}

async function decryptTitle(ctx: HostContext, url: string, mangaId: string) {
  const artTab = /[?&]tab=art\b/i.test(url);
  const chapterTab = /[?&]tab=chapters\b/i.test(url);
  const manga = await apiGet<MangaResponse>(
    ctx,
    `/manga/${encodeURIComponent(mangaId)}/?includes[]=artist&includes[]=author&includes[]=cover_art`,
  );
  if (!manga?.data) {
    throw new Error("manga not found on mangadex");
  }
  const title = pickTitle(manga.data.attributes?.title);
  const links: DecryptedLink[] = [];

  if (artTab || !chapterTab) {
    const seenCovers = new Set<string>();
    let offset = 0;
    for (let page = 0; page < MAX_COVER_PAGES; page++) {
      const covers = await apiGet<CoverCollectionResponse>(
        ctx,
        `/cover?order[volume]=asc&manga[]=${encodeURIComponent(mangaId)}&limit=${COVER_PAGE_LIMIT}&offset=${offset}`,
      );
      const data = covers?.data ?? [];
      let count = 0;
      const pad = Math.max(2, String(data.length).length);
      for (const entry of data) {
        if (entry.type !== "cover_art") {
          continue;
        }
        const fileName = entry.attributes?.fileName?.trim();
        if (!fileName || seenCovers.has(fileName)) {
          continue;
        }
        seenCovers.add(fileName);
        const coverUrl = `https://uploads.mangadex.org/covers/${mangaId}/${fileName}`;
        const volume = entry.attributes?.volume?.trim();
        const volStr =
          volume === undefined || volume.length === 0
            ? String(count).padStart(pad, "0")
            : /^\d+$/.test(volume)
              ? volume.padStart(pad, "0")
              : volume;
        const filename = title ? `${title}-V${volStr}${extFromFilename(coverUrl)}` : fileName;
        links.push({ url: coverUrl, filename });
        count += 1;
      }
      if (data.length < COVER_PAGE_LIMIT) {
        break;
      }
      offset += data.length;
    }
  }

  if (chapterTab || !artTab) {
    const seenChapters = new Set<string>();
    let offset = 0;
    for (let page = 0; page < MAX_FEED_PAGES; page++) {
      const feed = await apiGet<FeedCollectionResponse>(
        ctx,
        `/manga/${encodeURIComponent(mangaId)}/feed?limit=${FEED_PAGE_LIMIT}&includes[]=scanlation_group&includes[]=user&order[volume]=desc&order[chapter]=desc&offset=${offset}&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic`,
      );
      const data = feed?.data ?? [];
      for (const entry of data) {
        if (entry.type === "chapter" && entry.id && !seenChapters.has(entry.id)) {
          seenChapters.add(entry.id);
          links.push(`https://mangadex.org/chapter/${entry.id}`);
        }
      }
      if (data.length < FEED_PAGE_LIMIT) {
        break;
      }
      offset += data.length;
    }
  }

  if (links.length === 0) {
    throw new Error("manga has no covers or chapters on mangadex");
  }
  return {
    packageName: title ? (artTab && !chapterTab ? `${title} Covers` : title) : mangaId,
    links,
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "mangadex",
    name: "MangaDex",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    let targetUrl = url;
    if (LEGACY_CHAPTER_RE.test(targetUrl)) {
      const resp = await ctx.http.fetch(targetUrl, { headers: API_HEADERS });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410 || !CHAPTER_UUID_RE.test(resp.finalUrl)) {
        throw new Error("chapter not found on mangadex");
      }
      targetUrl = resp.finalUrl;
    }

    const titleMatch = TITLE_UUID_RE.exec(targetUrl);
    if (titleMatch) {
      return decryptTitle(ctx, targetUrl, titleMatch[1]);
    }

    const chapterMatch = CHAPTER_UUID_RE.exec(targetUrl);
    if (chapterMatch) {
      return decryptChapter(ctx, chapterMatch[1]);
    }

    throw new Error("invalid mangadex url");
  },
});
