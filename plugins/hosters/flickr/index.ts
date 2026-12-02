import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PHOTO_URL_RE =
  /^https?:\/\/(?:www\.)?flickr\.com\/photos\/([^/]+)\/(\d+)(?:\/in\/(?:album-\d+|gallery-[^/]+))?(?:[/?#].*)?$/i;
const API_BASE = "https://api.flickr.com/services/rest";
/** Site-wide public key; the page scrape below only exists to refresh it. */
const FALLBACK_API_KEY = "d4164f487cc0c73caae134d4644b3410";
/** Best to worst, same order the site uses for its size picker. */
const QUALITIES = [
  "o",
  "6k",
  "5k",
  "4k",
  "3k",
  "k",
  "h",
  "l",
  "c",
  "z",
  "m",
  "w",
  "n",
  "s",
  "q",
  "t",
  "sq",
];

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function nested(
  source: JsonObject | undefined,
  ...path: readonly string[]
): JsonObject | undefined {
  let current: unknown = source;
  for (const key of path) {
    if (!isObject(current)) {
      return undefined;
    }
    current = current[key];
  }
  return isObject(current) ? current : undefined;
}

let cachedKey: { readonly value: string; readonly at: number } | null = null;

async function publicApiKey(ctx: HostContext): Promise<string> {
  if (cachedKey && Date.now() - cachedKey.at < 3_600_000) {
    return cachedKey.value;
  }
  // shortcut: the key is scraped from one profile page; add the rotation-safe endpoint if flickr moves it again.
  try {
    const resp = await ctx.http.fetch("https://www.flickr.com/photos/flickr/");
    if (resp.status === 200 && !isChallenge(resp)) {
      const key =
        /root\.YUI_config\.flickr\.api\.site_key\s*=\s*"([^"]+)"/.exec(resp.text)?.[1] ??
        /"api_key"\s*:\s*"([^"]+)"/.exec(resp.text)?.[1];
      if (key) {
        cachedKey = { value: key, at: Date.now() };
        return key;
      }
    }
  } catch {
    // Fall back to the known key below.
  }
  return FALLBACK_API_KEY;
}

interface PhotoInfo {
  readonly id: string;
  readonly media: string;
  readonly title?: string;
  readonly usernameUrl: string;
  readonly secret?: string;
  readonly directUrl?: string;
}

async function apiCall(
  ctx: HostContext,
  params: Readonly<Record<string, string>>,
): Promise<JsonObject> {
  const query = Object.entries({
    ...params,
    api_key: await publicApiKey(ctx),
    format: "json",
    nojsoncallback: "1",
  })
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
  const resp = await ctx.http.fetch(`${API_BASE}?${query}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`flickr API returned HTTP ${resp.status}`);
  }
  return parseJsonObject<JsonObject>(resp.text, "flickr");
}

async function photoInfo(ctx: HostContext, photoId: string): Promise<PhotoInfo | null> {
  const extras = [
    "media",
    "path_alias",
    "owner_name",
    "realname",
    "description",
    ...QUALITIES.map((quality) => `url_${quality}`),
  ].join(",");
  const entries = await apiCall(ctx, {
    method: "flickr.photos.getInfo",
    photo_id: photoId,
    extras,
  });
  if (entries.stat !== "ok") {
    return null;
  }
  const photo = isObject(entries.photo) ? entries.photo : undefined;
  if (!photo) {
    return null;
  }
  const media = textField(photo, "media") ?? "photo";
  const owner = isObject(photo.owner) ? photo.owner : undefined;
  const usernameUrl =
    textField(photo, "pathalias") ??
    textField(owner, "path_alias") ??
    textField(owner, "nsid") ??
    "flickr";
  const title = textField(photo, "title") ?? textField(nested(photo, "title"), "_content");
  if (media.toLowerCase() === "video") {
    return { id: photoId, media, title, usernameUrl, secret: textField(photo, "secret") };
  }
  const directUrl = QUALITIES.map((quality) => textField(photo, `url_${quality}`)).find(
    (url) => url !== undefined,
  );
  return { id: photoId, media, title, usernameUrl, directUrl };
}

async function videoStreamUrl(ctx: HostContext, info: PhotoInfo): Promise<string> {
  if (!info.secret) {
    throw new Error("flickr video has no secret");
  }
  const entries = await apiCall(ctx, {
    method: "flickr.video.getStreamInfo",
    photo_id: info.id,
    secret: info.secret,
  });
  // `streams.stream` is a list, so walk the object levels by hand (`nested` only returns objects).
  const streams = isObject(entries.streams) ? entries.streams.stream : undefined;
  const candidates = Array.isArray(streams)
    ? streams.filter(isObject)
    : isObject(streams)
      ? [streams]
      : [];
  for (const entry of candidates) {
    const type = String(entry.type ?? "").toLowerCase();
    const url = textField(entry, "_content");
    // The first entry is the best one; `iphone_wifi` is a duplicate of it.
    if (url && type !== "iphone_wifi") {
      return url;
    }
  }
  throw new Error("flickr video has no usable stream");
}

function extension(url: string | undefined, fallback: string): string {
  const path = (url ?? "").split("?")[0].split("#")[0];
  const match = /(\.[a-z0-9]{2,5})$/i.exec(path);
  return match ? match[1].toLowerCase() : fallback;
}

function filename(info: PhotoInfo, url: string | undefined): string {
  const title = info.title?.replace(/[\\/:*?"<>|]+/g, " ").trim();
  const base = [info.usernameUrl, info.id, title].filter(
    (part): part is string => typeof part === "string" && part.length > 0,
  );
  return `${base.join("_")}${extension(url, info.media.toLowerCase() === "video" ? ".mp4" : ".jpg")}`;
}

export default defineHosterPlugin({
  manifest: {
    id: "flickr",
    name: "Flickr",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.)?flickr\\.com/photos/[^/]+/\\d+(?:/in/(?:album-\\d+|gallery-[^/]+))?(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return PHOTO_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const photoId = PHOTO_URL_RE.exec(url)?.[2];
    if (!photoId) {
      throw new Error("invalid flickr url");
    }
    const info = await photoInfo(ctx, photoId);
    if (!info) {
      return { state: "offline" };
    }
    return { state: "online", filename: filename(info, info.directUrl) };
  },

  async resolveDownload(ctx, url) {
    const photoId = PHOTO_URL_RE.exec(url)?.[2];
    if (!photoId) {
      throw new Error("invalid flickr url");
    }
    const info = await photoInfo(ctx, photoId);
    if (!info) {
      throw new Error("photo not found");
    }
    const directUrl = info.directUrl ?? (await videoStreamUrl(ctx, info));
    return { url: directUrl, filename: filename(info, directUrl) };
  },
});
