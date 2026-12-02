import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const SITE_URL_RE = /^https?:\/\/(?:www\.|geo\.)?(?:dailymotion\.com|dai\.ly)\//i;
const VIDEO_URL_RE =
  /^https?:\/\/(?:www\.|geo\.)?dailymotion\.com\/(?:embed\/)?video\/([A-Za-z0-9]+)/i;
const SHORT_URL_RE = /^https?:\/\/(?:www\.)?dai\.ly\/([A-Za-z0-9]+)/i;
const PLAYLIST_URL_RE = /^https?:\/\/(?:www\.)?dailymotion\.com\/playlist\/([A-Za-z0-9_-]+)/i;
const VIDEO_HREF_RE = /href="(\/video\/[A-Za-z0-9]+)/g;

type JsonObject = Record<string, unknown>;

interface Video {
  readonly id: string;
  readonly title: string;
  readonly hlsMaster: string;
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function nested(value: unknown, ...keys: readonly (string | number)[]): unknown {
  let current = value;
  for (const key of keys) {
    if (typeof key === "number") {
      current = Array.isArray(current) ? current[key] : undefined;
    } else {
      current = isObject(current) ? current[key] : undefined;
    }
  }
  return current;
}

/** The HLS master carries every rendition; the player metadata always lists it under `auto`. */
function hlsMaster(metadata: JsonObject): string | undefined {
  const auto = nested(metadata, "qualities", "auto");
  for (const entry of Array.isArray(auto) ? auto : []) {
    const type = str(isObject(entry) ? entry.type : undefined)?.toLowerCase() ?? "";
    const url = str(isObject(entry) ? entry.url : undefined);
    if (url && type.includes("mpegurl")) {
      return url;
    }
  }
  return undefined;
}

function errorOf(metadata: JsonObject): { readonly code?: string; readonly title?: string } {
  const error = metadata.error;
  return {
    code: str(isObject(error) ? error.code : undefined),
    title: str(isObject(error) ? error.title : undefined),
  };
}

async function video(ctx: HostContext, id: string, embedder: string): Promise<Video> {
  const query = `embedder=${encodeURIComponent(embedder)}&is_native_app=0&app=com.dailymotion.neon&client_type=website&section_type=player&component_style=_`;
  const resp = await ctx.http.fetch(
    `https://www.dailymotion.com/player/metadata/video/${id}?${query}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 403 || resp.status === 404) {
    throw new Error("video not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`dailymotion returned HTTP ${resp.status}`);
  }
  const metadata = parseJsonObject<JsonObject>(resp.text, "dailymotion");
  const error = errorOf(metadata);
  if (error.code || error.title) {
    // DM007 is the geo-restriction code; both cases leave no playable stream behind.
    throw new Error(error.code === "DM007" ? "video geo-restricted" : "video not found");
  }
  const title = decodeHtmlEntities(str(metadata.title) ?? id).trim();
  const master = hlsMaster(metadata);
  if (!master) {
    throw new Error("video has no HLS stream");
  }
  return { id, title, hlsMaster: master };
}

async function playlist(
  ctx: HostContext,
  url: string,
): Promise<{ title: string; links: string[] }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("playlist not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`dailymotion returned HTTP ${resp.status}`);
  }
  const ids = [
    ...new Set([...resp.text.matchAll(VIDEO_HREF_RE)].map((match) => match[1].slice(7))),
  ];
  if (ids.length === 0) {
    throw new Error("playlist not found");
  }
  const title = decodeHtmlEntities(
    /<title[^>]*>([^<"]*?)<\/title>/i.exec(resp.text)?.[1] ?? "",
  ).trim();
  // shortcut: only the first playlist page is crawled; later pages need the signed GraphQL API.
  return { title: title || url, links: ids };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "dailymotion",
    name: "Dailymotion",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.|geo\\.)?dailymotion\\.com/(?:embed/)?video/[A-Za-z0-9]+",
      "^https?://(?:www\\.)?dai\\.ly/[A-Za-z0-9]+",
      "^https?://(?:www\\.)?dailymotion\\.com/playlist/[A-Za-z0-9_-]+",
    ],
  },

  canHandle(url: string): boolean {
    return SITE_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const playlistMatch = PLAYLIST_URL_RE.exec(url);
    if (playlistMatch) {
      const found = await playlist(ctx, url);
      const links: { url: string; filename: string }[] = [];
      for (const id of found.links) {
        const info = await video(ctx, id, url);
        links.push({ url: info.hlsMaster, filename: `${info.title}.mp4` });
      }
      return { packageName: found.title, links };
    }

    const shortMatch = SHORT_URL_RE.exec(url);
    let videoId = VIDEO_URL_RE.exec(url)?.[1];
    let embedder = url;
    if (shortMatch) {
      // dai.ly redirects to the canonical player page.
      const resp = await ctx.http.fetch(url);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      // The client follows redirects; a replay keeps the 3xx plus the resolved `finalUrl`.
      if (resp.status >= 400) {
        throw new Error("video not found");
      }
      videoId = VIDEO_URL_RE.exec(resp.finalUrl)?.[1] ?? shortMatch[1];
      embedder = resp.finalUrl;
    }
    if (!videoId) {
      throw new Error("invalid dailymotion url");
    }

    const info = await video(ctx, videoId, embedder);
    return {
      packageName: info.title,
      links: [{ url: info.hlsMaster, filename: `${info.title}.mp4` }],
    };
  },
});
