import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?hi10anime\\.com/\\?page_id=(\\d+)";
const URL_RE = new RegExp(URL_PATTERN, "i");
const CONTENT_SELECTORS = [".entry-content a[href]", "article a[href]"];
const SKIP_RE = /\.(?:css|xml|js|rss)(?:[?#].*)?$/i;

function hostOf(url: string): string {
  return /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(url)?.[1]?.toLowerCase() ?? "";
}

export default defineDecrypterPlugin({
  manifest: {
    id: "hi10anime",
    name: "Hi10 Anime",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid hi10anime url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 403 || resp.status === 404 || resp.status === 410) {
      throw new Error("release page not found on hi10anime");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`hi10anime returned HTTP ${resp.status}`);
    }
    const pageUrl = resp.finalUrl || url;
    const pageHost = hostOf(pageUrl);

    let anchors = ctx.html.select(resp.text, CONTENT_SELECTORS[0]);
    if (anchors.length === 0) {
      anchors = ctx.html.select(resp.text, CONTENT_SELECTORS[1]);
    }

    const links: string[] = [];
    for (const anchor of anchors) {
      const href = decodeHtmlEntities(anchor.attrs.href?.trim() ?? "");
      if (!/^https?:\/\//i.test(href) || SKIP_RE.test(href) || hostOf(href) === pageHost) {
        continue;
      }
      const resolved = resolveRelativeUrl(pageUrl, href);
      if (resolved && !links.includes(resolved)) {
        links.push(resolved);
      }
    }
    if (links.length === 0) {
      throw new Error("hi10anime release page contained no download links");
    }
    const title = /<title>\s*([^<]+)/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() || undefined : undefined,
      links,
    };
  },
});
