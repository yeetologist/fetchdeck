import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?uboachan\\.net/[^/?#]+/res/\\d+\\.html";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "uboachan",
    name: "Uboachan",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // shortcut: thread pages only (no board index crawl), add it if users ask.
  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("thread not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`uboachan returned HTTP ${resp.status}`);
    }
    const urls = new Set<string>();
    for (const m of resp.text.matchAll(/href="([^"]*\/src\/[^"/]+)"/g)) {
      const abs = resolveRelativeUrl(url, decodeHtmlEntities(m[1]));
      if (abs) {
        urls.add(abs);
      }
    }
    if (urls.size === 0) {
      throw new Error("no files in thread");
    }
    const title = /<title>\s*([^<]+?)\s*<\/title>/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title) : undefined,
      links: [...urls].map((u) => ({ url: u })),
    };
  },
});
