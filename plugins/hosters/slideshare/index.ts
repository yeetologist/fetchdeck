import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const PAGE_URL_RE =
  /^https?:\/\/(?:[a-z0-9]+\.)?slideshare\.net\/(?:slideshow\/[a-z0-9-]+\/\d+|[a-z0-9_-]+\/[a-z0-9_-]+)/i;
const OFFLINE_RE =
  /(>\s*Sorry! We could not find what you were looking for|>\s*Uploaded Content Removed\s*<|<title>404 error\. Page Not Found\.<\/title>)/i;

type JsonObject = Record<string, unknown>;

interface Slideshow {
  readonly title: string;
  readonly isVideo: boolean;
  readonly embedKey?: string;
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/** The page embeds its document model as `slideshare_object, {...});`. */
function slideshow(page: string, url: string): Slideshow | null {
  const json = /slideshare_object,\s*(\{.*?\})\);/s.exec(page)?.[1];
  const model = json ? parseJsonObject<JsonObject>(json, "slideshare").slideshow : undefined;
  const fallback = /https?:\/\/[^/]+\/([a-z0-9_-]+\/[a-z0-9_-]+)/i.exec(url)?.[1];
  const modelTitle = isObject(model) ? model.title : undefined;
  const rawTitle = str(modelTitle) ?? fallback ?? "";
  const title = decodeHtmlEntities(rawTitle).trim();
  if (title.length === 0) {
    return null;
  }
  return {
    title,
    isVideo: str(isObject(model) ? model.type : undefined)?.toLowerCase() === "video",
    embedKey: /embed_code\/key\/([A-Za-z0-9]+)/.exec(page)?.[1],
  };
}

function isOffline(resp: { status: number; text: string }): boolean {
  return resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text);
}

export default defineHosterPlugin({
  manifest: {
    id: "slideshare",
    name: "SlideShare",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:[a-z0-9]+\\.)?slideshare\\.net/(?:slideshow/[a-z0-9-]+/\\d+|[a-z0-9_-]+/[a-z0-9_-]+)",
    ],
  },

  canHandle(url: string): boolean {
    return PAGE_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isOffline(resp)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`slideshare returned HTTP ${resp.status}`);
    }
    const found = slideshow(resp.text, url);
    if (!found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: `${found.title}${found.isVideo ? ".mp4" : ".pdf"}`,
    };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isOffline(resp)) {
      throw new Error("slideshow not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`slideshare returned HTTP ${resp.status}`);
    }
    const found = slideshow(resp.text, url);
    if (!found) {
      throw new Error("slideshow not found");
    }
    if (!found.isVideo) {
      // Documents are only served to signed-in accounts; the slide images come from the decrypter.
      throw new Error("document downloads need an account");
    }
    if (!found.embedKey) {
      throw new Error("video embed code not found");
    }

    const embed = await ctx.http.fetch(
      `https://www.slideshare.net/slideshow/embed_code/key/${found.embedKey}`,
    );
    if (embed.status < 200 || embed.status >= 300) {
      throw new Error(`slideshare embed returned HTTP ${embed.status}`);
    }
    const sdUrl = /(\/\/[^<>"]+\.mp4)/.exec(embed.text)?.[1];
    if (!sdUrl) {
      throw new Error("video not found");
    }
    // The player always serves the SD file; HD is a naming convention that 403s when absent.
    const hdUrl = `https:${sdUrl.replace("SD.mp4", "HD.mp4")}`;
    const probe = await ctx.http.fetch(hdUrl, { method: "HEAD" });
    const url2 = probe.status === 200 ? hdUrl : `https:${sdUrl}`;
    return { url: url2, filename: `${found.title}.mp4` };
  },
});
