import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const GALLERY_URL_PATTERN =
  "^https?://(?:www\\.)?pornpics\\.(?:com|de)/galleries/([a-z0-9-]+)-(\\d+)(?:[/?#].*)?$";
const GALLERY_URL_RE = new RegExp(GALLERY_URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "pornpics",
    name: "Pornpics",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [GALLERY_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return GALLERY_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = GALLERY_URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid pornpics gallery url");
    }
    const slug = match[1];

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("gallery not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pornpics returned HTTP ${resp.status}`);
    }

    const h1 = ctx.html.select(resp.text, "h1")[0]?.text.trim();
    const packageName = h1 ? decodeHtmlEntities(h1) : slug.replace(/-/g, " ").trim();

    const seen = new Set<string>();
    const links: string[] = [];
    for (const anchor of ctx.html.select(resp.text, ".thumbwook a.rel-link[href]")) {
      const href = anchor.attrs.href?.trim();
      if (href && /^https?:\/\//i.test(href) && !seen.has(href)) {
        seen.add(href);
        links.push(href);
      }
    }

    if (links.length === 0) {
      throw new Error("no images found in pornpics gallery");
    }

    return { packageName, links };
  },
});
