import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?sexhd\\.pics/gallery/([a-z0-9-]+)/([a-z0-9-]+)/([a-z0-9-]+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "sexhd",
    name: "SexHD.pics",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid sexhd.pics gallery url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("sexhd.pics gallery not found");
    }
    if (resp.status === 429) {
      throw new Error("sexhd.pics rate limited (HTTP 429)");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sexhd.pics returned HTTP ${resp.status}`);
    }

    const rawTitle =
      /<h4>\s*Gallery\s*:([^<]+)<\/h4>/i.exec(resp.text)?.[1] ?? match[3].replace(/-/g, " ");
    const packageName = decodeHtmlEntities(rawTitle).trim();

    if (/Gallery\s*:\s*!\s*!\s*<\/h4>/i.test(resp.text)) {
      throw new Error("sexhd.pics gallery is empty or deleted");
    }

    const baseUrl = resp.finalUrl || url;
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();

    for (const m of resp.text.matchAll(/class=["']?relativetop["']?[^>]*><a\s+href="([^"]+)"/gi)) {
      const rawHref = decodeHtmlEntities(m[1]).trim();
      if (!rawHref || rawHref.startsWith("/direct/")) {
        continue;
      }
      const resolved = resolveRelativeUrl(baseUrl, rawHref);
      if (!resolved || seen.has(resolved)) {
        continue;
      }
      seen.add(resolved);
      links.push({ url: resolved });
    }

    if (links.length === 0) {
      throw new Error("sexhd.pics gallery has no images");
    }

    return {
      packageName: packageName.length > 0 ? packageName : undefined,
      links,
    };
  },
});
