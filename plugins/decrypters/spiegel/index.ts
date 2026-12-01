import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const SITE_URL_RE = /^https?:\/\/(?:www\.)?(?:spiegel\.de|spon\.de)\//i;
const SHORT_URL_RE = /^https?:\/\/(?:www\.)?spon\.de\/[A-Za-z0-9]+/i;
const ARTICLE_URL_RE = /\/artikel\//i;
const GALLERY_URL_RE = /^https?:\/\/[^/]+\/fotostrecke\/([a-z0-9-]+)-\d+\.html/i;
const SINGLE_IMAGE_RE = /fotostrecke\/[a-z0-9-]+\d+-\d+\.html/i;

type JsonObject = Record<string, unknown>;

interface VideoSource {
  readonly url: string;
  readonly filename: string;
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isoDate(seconds: number | undefined): string {
  if (seconds === undefined) {
    return "";
  }
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

function galleryTitle(url: string): string {
  return (GALLERY_URL_RE.exec(url)?.[1] ?? "fotostrecke").replace(/-/g, " ").trim();
}

function galleryLinks(page: string, finalUrl: string): { title: string; urls: string[] } | null {
  const title = galleryTitle(finalUrl);
  if (SINGLE_IMAGE_RE.test(finalUrl)) {
    const single = /<div class="biga-image".*?<img src="(https?:\/\/[^<>"]*?)"/s.exec(page)?.[1];
    return single ? { title, urls: [single] } : null;
  }
  if (!GALLERY_URL_RE.test(finalUrl)) {
    return null;
  }
  const images: string[] = [];
  const pattern =
    /<img \s*data-image-el[^>]*class="[^"]*mx-auto[^"]*"[^>]*src\s*=\s*"(https?:\/\/[^"]+)/g;
  for (const match of page.matchAll(pattern)) {
    if (!images.includes(match[1])) {
      images.push(match[1]);
    }
  }
  return images.length > 0 ? { title, urls: images } : null;
}

/** The player settings hold the media API base and the article's media id. */
function playerSettings(page: string): JsonObject | null {
  const raw = /data-settings="([^"]+apiUrl[^"]+)"/.exec(page)?.[1];
  if (!raw) {
    return null;
  }
  try {
    return parseJsonObject<JsonObject>(decodeHtmlEntities(raw), "spiegel");
  } catch {
    return null;
  }
}

function videoSources(media: JsonObject): VideoSource[] {
  const playlist = Array.isArray(media.playlist) ? media.playlist : [];
  const mp4: VideoSource[] = [];
  const hls: VideoSource[] = [];
  for (const entry of playlist) {
    if (!isObject(entry)) {
      continue;
    }
    const title = str(entry.title) ?? str(entry.mediaid) ?? "video";
    const prefix = `${isoDate(num(entry.pubdate))}_${decodeHtmlEntities(title)}`;
    for (const source of Array.isArray(entry.sources) ? entry.sources : []) {
      if (!isObject(source)) {
        continue;
      }
      const url = str(source.file);
      if (!url) {
        continue;
      }
      const label = str(source.label);
      const base = label ? `${prefix}_${label}` : prefix;
      const type = str(source.type)?.toLowerCase() ?? "";
      if (type === "video/mp4") {
        mp4.push({ url, filename: `${base}.mp4` });
      } else if (type.includes("mpegurl")) {
        hls.push({ url, filename: `${base}.m3u8` });
      }
    }
  }
  // Progressive first: the mp4 renditions carry every quality; HLS only when nothing else exists.
  return mp4.length > 0 ? mp4 : hls;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "spiegel",
    name: "Spiegel",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?(?:spiegel\\.de|spon\\.de)/"],
  },

  canHandle(url: string): boolean {
    return SITE_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (SHORT_URL_RE.test(url) || ARTICLE_URL_RE.test(url)) {
      const resp = await ctx.http.fetch(url);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.finalUrl === url || resp.status === 404) {
        throw new Error("article not found");
      }
      return { links: [resp.finalUrl] };
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("article not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`spiegel returned HTTP ${resp.status}`);
    }

    if (GALLERY_URL_RE.test(url) || GALLERY_URL_RE.test(resp.finalUrl)) {
      const gallery = galleryLinks(resp.text, resp.finalUrl);
      if (!gallery) {
        throw new Error("gallery not found");
      }
      const single = SINGLE_IMAGE_RE.test(resp.finalUrl);
      return {
        packageName: gallery.title,
        links: gallery.urls.map((image, index) => ({
          url: image,
          filename: single ? `${gallery.title}.jpg` : `${gallery.title}-${index + 1}.jpg`,
        })),
      };
    }

    const settings = playerSettings(resp.text);
    if (!settings) {
      throw new Error("no video content on page");
    }
    const apiUrl = str(settings.apiUrl);
    const mediaId = str(settings.mediaId);
    if (!apiUrl || !mediaId) {
      throw new Error("no video content on page");
    }
    const media = await ctx.http.fetch(`${apiUrl.replace(/\/+$/, "")}/v2/media/${mediaId}`);
    if (media.status === 404) {
      throw new Error("video not found");
    }
    if (media.status < 200 || media.status >= 300) {
      throw new Error(`spiegel media API returned HTTP ${media.status}`);
    }
    const sources = videoSources(parseJsonObject<JsonObject>(media.text, "spiegel media"));
    if (sources.length === 0) {
      throw new Error("video not found");
    }
    return { links: sources };
  },
});
