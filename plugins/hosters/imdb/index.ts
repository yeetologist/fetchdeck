import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  isChallenge,
  type HostContext,
} from "../../sdk/index.ts";

const VIDEO_URL_RE =
  /^https?:\/\/(?:www\.)?imdb\.com\/(?:video|videoplayer)\/(?:[\w-]+\/)?vi(\d+)/i;
const PHOTO_URL_RE =
  /^https?:\/\/(?:www\.)?imdb\.com\/(?:[a-z]{2}\/)?(?:name|title)\/[a-z]{2}\d+\/mediaviewer\/rm(\d+)/i;

type JsonObject = Record<string, unknown>;

interface Media {
  readonly filename: string;
  readonly url: string;
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Depth-first search for the first object whose `id` equals `id`. */
function findById(value: unknown, id: string): JsonObject | null {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findById(entry, id);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (!isObject(value)) {
    return null;
  }
  if (value.id === id) {
    return value;
  }
  for (const entry of Object.values(value)) {
    const found = findById(entry, id);
    if (found) {
      return found;
    }
  }
  return null;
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

function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function nextData(page: string): JsonObject | null {
  const raw = /__NEXT_DATA__"\s*type\s*=\s*"application\/json"\s*>\s*(\{.*?\});?\s*<\/script/s.exec(
    page,
  )?.[1];
  if (!raw) {
    return null;
  }
  try {
    return parseJsonObject<JsonObject>(raw, "imdb");
  } catch {
    return null;
  }
}

/** Both media kinds render the credited person in the same spot; used as filename prefix. */
function pageOwner(page: string): string | undefined {
  return textOf(/itemprop='url'>([^<>"]*?)<\/a>/i.exec(page)?.[1]);
}

function photoFile(page: string, fid: string, photo: JsonObject): Media | null {
  const url = textOf(photo.url);
  if (!url || !url.startsWith("http")) {
    return null;
  }
  const title = textOf(nested(photo, "titles", 0, "titleText", "text")) ?? "photo";
  const owner = pageOwner(page);
  return { url, filename: owner ? `${owner}_${fid}_${title}.jpg` : `${fid}_${title}.jpg` };
}

function videoFile(page: string, fid: string, data: JsonObject | null): Media | null {
  let hls: string | undefined;
  let mp4: string | undefined;
  const urls = nested(data, "props", "pageProps", "videoPlaybackData", "video", "playbackURLs");
  for (const entry of Array.isArray(urls) ? urls : []) {
    const url = textOf(isObject(entry) ? entry.url : undefined);
    const entryMime = isObject(entry) ? (entry.mimeType ?? entry.videoMimeType) : undefined;
    const mime = textOf(entryMime);
    if (!url || !mime) {
      continue;
    }
    if (/^(application\/x-mpegurl|m3u8)$/i.test(mime)) {
      hls ??= url;
    } else if (/^(video\/mp4|mp4)$/i.test(mime)) {
      mp4 ??= url;
    }
  }
  // HLS master first: the core downloads HLS playlists itself and picks the best variant.
  const url = hls ?? mp4;
  if (!url) {
    return null;
  }
  const title = textOf(/<title>(.*?)<\/title>/is.exec(page)?.[1]) ?? fid;
  return { url, filename: `${fid}_${title}.mp4` };
}

/** Reads the media page; `null` means the item is gone or carries no downloadable media. */
async function probe(ctx: HostContext, url: string): Promise<Media | null> {
  const videoId = VIDEO_URL_RE.exec(url)?.[1];
  const photoId = PHOTO_URL_RE.exec(url)?.[1];
  if (!videoId && !photoId) {
    throw new Error("invalid imdb url");
  }
  // Video links canonicalise to the screenplay player; photo links stay on their media index page.
  const pageUrl = videoId ? `https://www.imdb.com/video/screenplay/vi${videoId}` : url;

  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imdb returned HTTP ${resp.status}`);
  }
  if (videoId) {
    return videoFile(resp.text, videoId, nextData(resp.text));
  }
  const photo = findById(nextData(resp.text), `rm${photoId}`);
  return photo && photoId ? photoFile(resp.text, photoId, photo) : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "imdb",
    name: "IMDb",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.)?imdb\\.com/(?:video|videoplayer)/",
      "^https?://(?:www\\.)?imdb\\.com/(?:[a-z]{2}/)?(?:name|title)/[a-z]{2}\\d+/mediaviewer/",
    ],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url) || PHOTO_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const media = await probe(ctx, url);
    if (!media) {
      return { state: "offline" };
    }
    return { state: "online", filename: media.filename };
  },

  async resolveDownload(ctx, url) {
    const media = await probe(ctx, url);
    if (!media) {
      throw new Error("media not found");
    }
    return media;
  },
});
