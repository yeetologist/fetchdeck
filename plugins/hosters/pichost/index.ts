import { resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

// Pichost.biz is a plain image host: viewer.php?id=<id> shows a page whose single
// `img` tag points at the real file on the same host.
const URL_PATTERN =
  "^https?://(?:www\\.)?pichost\\.biz/viewer\\.php\\?id=([A-Za-z0-9_.\\-]+)(?:&.*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const IMG_SRC_RE = /<img[^>]*src='(\.?\/?img\/[^'<>]+)'/i;

function filenameFor(id: string): string {
  return id;
}

export default defineHosterPlugin({
  manifest: {
    id: "pichost",
    name: "Pichost.biz",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pichost returned HTTP ${resp.status}`);
    }
    if (!IMG_SRC_RE.test(resp.text)) {
      return { state: "offline" };
    }
    return { state: "online", filename: filenameFor(match[1]) };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid pichost url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on pichost");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pichost returned HTTP ${resp.status}`);
    }
    const src = IMG_SRC_RE.exec(resp.text)?.[1]
      ?.replace(/^\.\//, "/")
      ?.replace(/^img\//, "/img/");
    if (!src) {
      throw new Error("pichost image link not found");
    }
    const directUrl = resolveRelativeUrl(resp.finalUrl || url, src);
    if (!directUrl) {
      throw new Error("invalid pichost image link");
    }
    return {
      url: directUrl,
      filename: filenameFor(match[1]),
      headers: { Referer: resp.finalUrl || url },
    };
  },
});
