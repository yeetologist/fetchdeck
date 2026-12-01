import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?amateurmasturbations\\.com/(?:\\d+/[a-z0-9\\-]+/|video/([\\w\\-]+-\\d+)\\.html)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "amateurmasturbations",
    name: "AmateurMasturbations",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid amateurmasturbations url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || (resp.finalUrl || "").includes("/404.php")) {
      throw new Error("page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`amateurmasturbations returned HTTP ${resp.status}`);
    }
    // Only third-party embeds; the site's own iframes are ad banners (promo.php).
    // shortcut: self-hosted players and other embed shapes are not parsed.
    const embeds = [...resp.text.matchAll(/<iframe[^>]*?src=["'](https?:\/\/[^"']+)["']/gi)]
      .map((m) => decodeHtmlEntities(m[1]))
      .filter((u) => !/promo\.php|amateurmasturbations\.com/i.test(u));
    const unique = [...new Set(embeds)];
    if (unique.length === 0) {
      throw new Error("no embedded video found");
    }
    const slug = URL_RE.exec(url)?.[1] ?? url.split("/").filter(Boolean).pop();
    return { packageName: slug, links: unique.map((u) => ({ url: u })) };
  },
});
