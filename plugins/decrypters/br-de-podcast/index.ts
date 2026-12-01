import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const OVERVIEW_RE =
  /^https?:\/\/(?:www\.)?br\.de\/mediathek\/podcast\/([\w-]+)\/(?:alle\/)?(\d+)(?:[/?#].*)?$/i;
const EPISODE_RE =
  /^https?:\/\/(?:www\.)?br\.de\/mediathek\/podcast\/([\w-]+)\/([\w-]+)\/(\d+)(?:[/?#].*)?$/i;
const API_BASE = "https://www.br.de/mediathek/podcast/api/podcasts";
const ITEMS_PER_PAGE = 24;
/** Guard against a broken paging API turning the crawl into an endless loop. */
const MAX_PAGES = 50;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function metaContent(html: string, property: string): string | undefined {
  for (const tag of html.match(/<meta[^>]*>/gi) ?? []) {
    if (!new RegExp(`property="${property}"`, "i").test(tag)) {
      continue;
    }
    const content = /content="([^"]*)"/i.exec(tag)?.[1];
    if (content) {
      return decodeHtmlEntities(content);
    }
  }
  return undefined;
}

async function crawlOverview(ctx: HostContext, podcastId: string) {
  const seen = new Set<string>();
  const links: { url: string; filename?: string; sizeBytes?: number }[] = [];
  let packageName: string | undefined;
  let pages = 1;
  for (let page = 1; page <= pages && page <= MAX_PAGES; page++) {
    const resp = await ctx.http.fetch(
      `${API_BASE}/${podcastId}/episodes?items_per_page=${ITEMS_PER_PAGE}&page=${page}`,
    );
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`br.de podcast api returned HTTP ${resp.status}`);
    }
    let data: unknown;
    try {
      data = JSON.parse(resp.text);
    } catch {
      throw new Error("br.de podcast api returned invalid JSON");
    }
    const result = isObject(data) && isObject(data.result) ? data.result : undefined;
    const episodes = Array.isArray(result?.episodes) ? result.episodes.filter(isObject) : [];
    if (episodes.length === 0) {
      break;
    }
    let added = 0;
    for (const episode of episodes) {
      const episodeId = String(episode.id ?? "");
      const enclosure = isObject(episode.enclosure) ? episode.enclosure : undefined;
      const url = stringField(enclosure, "url");
      if (!episodeId || !url || !seen.add(episodeId)) {
        continue;
      }
      links.push({
        url,
        filename: stringField(enclosure, "filename"),
        sizeBytes: typeof enclosure?.length === "number" ? enclosure.length : undefined,
      });
      if (!packageName) {
        packageName = stringField(isObject(episode.podcast) ? episode.podcast : undefined, "title");
      }
      added++;
    }
    const meta =
      isObject(result?.meta) && isObject(result.meta.episodes) ? result.meta.episodes : undefined;
    if (typeof meta?.pages === "number" && Number.isFinite(meta.pages)) {
      pages = meta.pages;
    }
    if (added < (typeof meta?.items_per_page === "number" ? meta.items_per_page : ITEMS_PER_PAGE)) {
      break;
    }
  }
  return { packageName, links };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "br-de-podcast",
    name: "BR Podcast",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?br\\.de/mediathek/podcast/[\\w-]+/(?:[\\w-]+/)?\\d+(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return OVERVIEW_RE.test(url) || EPISODE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const overview = OVERVIEW_RE.exec(url);
    if (overview) {
      const result = await crawlOverview(ctx, overview[2]);
      if (result.links.length === 0) {
        throw new Error("no episodes found in this podcast");
      }
      return result;
    }
    if (!EPISODE_RE.test(url)) {
      throw new Error("invalid br.de podcast url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("episode not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`br.de returned HTTP ${resp.status}`);
    }
    const audioUrl = metaContent(resp.text, "og:audio");
    if (!audioUrl) {
      throw new Error("episode has no audio file");
    }
    return { links: [audioUrl] };
  },
});
