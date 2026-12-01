import { headerValue, splitOriginAndPath } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const CDN_URL_RE = /^https?:\/\/i\.imgur\.com\/[A-Za-z0-9]+(?:\.[a-z0-9]{2,5})?(?:\?.*)?$/i;

/** `i.imgur.com/<hash>.<ext>`: the file name follows the path, size comes from a HEAD request. */
function fileName(url: string): string | undefined {
  const path = splitOriginAndPath(url)?.path ?? "";
  const segment = path.slice(path.lastIndexOf("/") + 1);
  return segment.length > 0 ? segment : undefined;
}

export default defineHosterPlugin({
  manifest: {
    id: "imgur-cdn",
    name: "Imgur CDN",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://i\\.imgur\\.com/[A-Za-z0-9]+(?:\\.[a-z0-9]{2,5})?(?:\\?.*)?$"],
  },

  canHandle(url: string): boolean {
    return CDN_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url, { method: "HEAD" });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imgur returned HTTP ${resp.status}`);
    }
    const size = Number.parseInt(headerValue(resp.headers, "content-length") ?? "", 10);
    return {
      state: "online",
      filename: fileName(url),
      sizeBytes: Number.isFinite(size) && size > 0 ? size : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url, { method: "HEAD" });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("image not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imgur returned HTTP ${resp.status}`);
    }
    const size = Number.parseInt(headerValue(resp.headers, "content-length") ?? "", 10);
    return {
      url,
      filename: fileName(url),
      sizeBytes: Number.isFinite(size) && size > 0 ? size : undefined,
    };
  },
});
