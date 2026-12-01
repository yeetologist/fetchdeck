import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?liteapks\\.com/(?:[\\w\\-]+\\.html|download/[\\w\\-]+-\\d+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OVERVIEW_RE = /\/download\/[\w-]+-\d+/;

export default defineDecrypterPlugin({
  manifest: {
    id: "liteapks-crawler",
    name: "LiteAPKs",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid liteapks url");
    }
    let resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("page not found");
    }
    if (!OVERVIEW_RE.test(resp.finalUrl || url)) {
      // An app page: follow it to the download overview. A blog post has none.
      const overview = OVERVIEW_RE.exec(resp.text)?.[0];
      const target = overview && resolveRelativeUrl(resp.finalUrl || url, overview);
      if (!target) {
        throw new Error("no downloads on this page");
      }
      resp = await ctx.http.fetch(target);
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`liteapks returned HTTP ${resp.status}`);
      }
    }
    const base = resp.finalUrl || url;
    const rawTitle = ctx.html.select(resp.text, "title")[0]?.text ?? "";
    const title = decodeHtmlEntities(rawTitle)
      .replace(/\s+Download$/i, "")
      .trim();
    const sizes = [
      ...resp.text.matchAll(/group-hover:text-primary transition-colors">(\d+[^<]+)<\/span>/g),
    ].map((m) => m[1]);
    const hrefs = [...resp.text.matchAll(/(\/download\/[\w+-]+\/\d+)"/g)].map((m) => m[1]);
    const unique = [...new Set(hrefs)];
    if (unique.length === 0) {
      throw new Error("no download links found");
    }
    const links: DecryptedLink[] = [];
    for (const [i, href] of unique.entries()) {
      const link = resolveRelativeUrl(base, href);
      if (link) {
        links.push({
          url: link,
          sizeBytes: sizes.length === unique.length ? parseHumanSize(sizes[i]) : undefined,
        });
      }
    }
    return { packageName: title || undefined, links };
  },
});
