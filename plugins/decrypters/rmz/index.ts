import { decodeHtmlEntities, splitOriginAndPath } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const HOSTS =
  "(?:rapidmoviez\\.me|rapidmoviez\\.com|rapidmoviez\\.cr|rapidmoviez\\.lat|rmz\\.watch|rmz\\.cr|rapidmoviez\\.click|rapidmoviez\\.website|rapidmoviez\\.online|rmz\\.lat)";
const URL_PATTERN = `^https?://(?:(?:www|v2)\\.)?${HOSTS}/release/([\\w-]+)(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "rmz",
    name: "RapidMoviez",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid rapidmoviez url");
    }
    const targetUrl = url.replace(/^https?:\/\/v2\./i, "https://");
    const resp = await ctx.http.fetch(targetUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("rapidmoviez release not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`rapidmoviez returned HTTP ${resp.status}`);
    }

    const rawTitle =
      /<div\s+id="title_release_before_title"><\/div>\s*<h2>([^<>"]+)</i.exec(resp.text)?.[1] ??
      /<title>RapidMoviez\s*-\s*([^<]+)<\/title>/i.exec(resp.text)?.[1];
    const packageName = rawTitle ? decodeHtmlEntities(rawTitle).trim() : undefined;

    const links: string[] = [];
    const seen = new Set<string>();
    for (const m of resp.text.matchAll(/<!--sse-->(https?:\/\/[^<]+)<!--\/sse-->/gi)) {
      const link = decodeHtmlEntities(m[1]).trim();
      if (!seen.has(link)) {
        seen.add(link);
        links.push(link);
      }
    }

    const origin = splitOriginAndPath(resp.finalUrl || targetUrl)?.origin ?? "https://rmz.cr";
    const proto = origin.startsWith("http://") ? "http://" : "https://";
    for (const m of resp.text.matchAll(/(https?:\/\/[^/]+\/data\/images\/movies\/[^<>"]+)"/gi)) {
      const cover = decodeHtmlEntities(m[1])
        .trim()
        .replace(/^https?:\/\//i, proto);
      if (!seen.has(cover)) {
        seen.add(cover);
        links.push(cover);
      }
    }

    if (links.length === 0) {
      throw new Error("rapidmoviez release has no links");
    }

    return {
      packageName: packageName && packageName.length > 0 ? packageName : undefined,
      links,
    };
  },
});
