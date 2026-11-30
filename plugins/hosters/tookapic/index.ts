import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:stock\\.)?tookapic\\.com/photos/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PhotoMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string, photoId: string): PhotoMeta {
  const title = /<title>([^<]*?)(?: - Tookapic)?<\/title>/i.exec(html)?.[1];
  const rawSize =
    /<span>File size<\/span>[\s\S]*?<span>([^<]+)<\/span>/i.exec(html)?.[1] ??
    /File size\s*<[^<>]*>\s*<[^<>]*>\s*(\d+(?:\.\d+)? [A-Z]B)/i.exec(html)?.[1];
  const baseName = title ? decodeHtmlEntities(title).trim() : photoId;
  return {
    filename: `${baseName}.jpg`,
    sizeBytes: parseHumanSize(rawSize),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "tookapic",
    name: "Tookapic",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const photoId = URL_RE.exec(url)?.[1];
    if (!photoId) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.status === 500) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`tookapic returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, photoId);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const photoId = URL_RE.exec(url)?.[1];
    if (!photoId) {
      throw new Error("invalid tookapic url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.status === 500) {
      throw new Error("photo not found on tookapic");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`tookapic returned HTTP ${resp.status}`);
    }

    const rawLink = /zoom-in"\s+data-src="http[^"|]*\|(http[^"]+)"/i.exec(resp.text)?.[1];
    if (!rawLink) {
      throw new Error("tookapic download link not found");
    }
    return {
      url: decodeHtmlEntities(rawLink),
      filename: extractMeta(resp.text, photoId).filename,
      headers: { Referer: url },
    };
  },
});
