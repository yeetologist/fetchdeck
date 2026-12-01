import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

// shortcut: hqpornerpro.com answers every page with a JS redirect token, only hqporner.com is handled; add it if the gate goes away.
const URL_PATTERN = "^https?://(?:\\w+\\.)?hqporner\\.com/hdporn/\\d+-[^/?#]+\\.html";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "hqporner",
    name: "HQporner",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid hqporner url");
    }
    // Some pages answer 404 without a referer.
    const resp = await ctx.http.fetch(url, {
      headers: { referer: "https://hqporner.com/" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("hqporner video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`hqporner returned HTTP ${resp.status}`);
    }
    const links: string[] = [];
    for (const m of resp.text.matchAll(
      /<iframe[^>]+src="((?:https?:)?\/\/(?:www\.)?mydaddy\.cc\/video\/[a-z0-9]+\/?)"/gi,
    )) {
      const link = (m[1] ?? "").replace(/^\/\//, "https://");
      if (!links.includes(link)) {
        links.push(link);
      }
    }
    if (links.length === 0) {
      throw new Error("hqporner page has no player embed");
    }
    const title = /<h1 class="main-h1"[^>]*>\s*([^<]+)/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() : undefined,
      links,
    };
  },
});
