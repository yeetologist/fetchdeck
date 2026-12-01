import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\d*\\.)?(?:dramacool9\\.com\\.ro|asianc\\.id|asianctv\\.com)/[\\w\\-]+\\.html(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const IMAGE_RE = /\.(?:jpe?g|png|gif|webp|svg|ico)(?:[?#]|$)/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "dramacool9",
    name: "DramaCool9",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid dramacool9 url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if ([403, 404, 410].includes(resp.status) || /<title>403 Forbidden<\/title>/i.test(resp.text)) {
      throw new Error("page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dramacool9 returned HTTP ${resp.status}`);
    }
    const base = resp.finalUrl || url;
    const found: string[] = [
      ...[...resp.text.matchAll(/\/streaming\.php\?id=([a-zA-Z0-9]{8,})/g)].map(
        (m) => `https://vidbasic.top/embed/${m[1]}`,
      ),
      ...[...resp.text.matchAll(/data-video="(http[^"]+)"/g)].map((m) => m[1]),
      ...[...resp.text.matchAll(/data-src="(https?[^"]+)"/g)].map((m) => m[1]),
      ...[...resp.text.matchAll(/<iframe[^<]*?src="(https?:\/\/[^"]+)"/g)].map((m) => m[1]),
    ];
    const urls = [
      ...new Set(found.map((u) => resolveRelativeUrl(base, decodeHtmlEntities(u)))),
    ].filter((u): u is string => !!u && !IMAGE_RE.test(u));
    if (urls.length === 0) {
      throw new Error("no embedded streams found");
    }
    const rawTitle = /<title>([^<]+)<\/title>/i.exec(resp.text)?.[1] ?? "";
    // shortcut: the plain-page cover-image fallback is not ported.
    const title = decodeHtmlEntities(rawTitle)
      .replace(/^Watch\s+/i, "")
      .replace(/\s+(?:-|\|)\s+Dramacool.*$/i, "")
      .trim();
    return {
      packageName: title || undefined,
      links: urls.map((u) => ({ url: u })),
    };
  },
});
