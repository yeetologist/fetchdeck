import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.|comics\\.)?8muses\\.com/(?:(?:comix/|comics/)?(?:index/category/[A-Za-z0-9\\-_]+|album(?:/[A-Za-z0-9\\-_]+){1,6})|forum/[A-Za-z0-9\\-]+/\\d+/[A-Za-z0-9\\-]+(?:/page-\\d+)?)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const FORUM_RE = /^https?:\/\/[^/]+\/forum\/[a-z0-9-]+\/\d+\/([a-z0-9-]+)/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "eightmuses-album",
    name: "8muses Album",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid 8muses album url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("8muses album not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`8muses returned HTTP ${resp.status}`);
    }
    const baseUrl = resp.finalUrl || url;
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];

    const forumMatch = FORUM_RE.exec(url);
    if (forumMatch) {
      const ogTitle = ctx.html
        .select(resp.text, 'meta[property="og:title"]')[0]
        ?.attrs.content?.trim();
      const packageName = ogTitle
        ? decodeHtmlEntities(ogTitle)
        : forumMatch[1].replace(/-/g, " ").trim();
      for (const anchor of ctx.html.select(resp.text, 'a[target="_blank"][href]')) {
        const href = anchor.attrs.href?.trim();
        if (!href) {
          continue;
        }
        const resolved = resolveRelativeUrl(baseUrl, decodeHtmlEntities(href));
        if (resolved && !URL_RE.test(resolved) && !seen.has(resolved)) {
          seen.add(resolved);
          links.push({ url: resolved });
        }
      }
      if (links.length === 0) {
        throw new Error("no links found in 8muses forum thread");
      }
      return { packageName, links };
    }

    const albumMatch = /\/comics\/album\/([^?#]+)/i.exec(url);
    const packageName = albumMatch
      ? decodeHtmlEntities(albumMatch[1].replace(/\/+$/, "").replace(/\//g, "-")).trim()
      : decodeHtmlEntities(url.replace(/\/+$/, "").split("/").pop() ?? "album")
          .replace(/-/g, " ")
          .trim();

    const picRe = /href=["']((?:\/comics)?\/picture\/[^<>"']+)["']/gi;
    let m = picRe.exec(resp.text);
    while (m !== null) {
      const resolved = resolveRelativeUrl(baseUrl, decodeHtmlEntities(m[1]));
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        links.push({ url: resolved });
      }
      m = picRe.exec(resp.text);
    }

    if (links.length === 0) {
      const subRe =
        /href=["']((?:\/comics)?\/album(?:\/[a-z0-9\-_]+){2,6}|[^<>"']+\/Issue-\d+)["']/gi;
      let sm = subRe.exec(resp.text);
      while (sm !== null) {
        const resolved = resolveRelativeUrl(baseUrl, decodeHtmlEntities(sm[1]));
        if (resolved && resolved !== baseUrl && !seen.has(resolved)) {
          seen.add(resolved);
          links.push({ url: resolved });
        }
        sm = subRe.exec(resp.text);
      }
    }

    if (links.length === 0) {
      throw new Error("no items found in 8muses album");
    }
    return { packageName, links };
  },
});
