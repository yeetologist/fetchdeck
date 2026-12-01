import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?xporn\\.to/video/([\\w-]+)/?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "xporn",
    name: "XPorn.to",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const slug = URL_RE.exec(url)?.[1] ?? "";
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("xporn video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`xporn returned HTTP ${resp.status}`);
    }
    const rawTitle = /class="single-video__title entry-title"[^>]*>([^<]+)<\/h1>/.exec(
      resp.text,
    )?.[1];
    const packageName = rawTitle
      ? decodeHtmlEntities(rawTitle).trim()
      : slug.replace(/-/g, " ").trim();
    // shortcut: emits the embedded player URLs (mostly xtremestream); no plugin resolves those yet.
    const links = [
      ...new Set(
        [...resp.text.matchAll(/<iframe[^>]*src="(https?:\/\/[^"]+)"/g)].map((m) =>
          decodeHtmlEntities(m[1]),
        ),
      ),
    ];
    if (links.length === 0) {
      throw new Error("no player found on xporn page");
    }
    return { packageName, links };
  },
});
