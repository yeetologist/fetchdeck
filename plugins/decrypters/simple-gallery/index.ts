import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

// shortcut: single galleries only (babesource model pages not crawled); erocurves, pichunter,
// sexygirlspics, nastypornpics and viewgals changed layout and are left out, add them if they return.
const URL_PATTERN =
  "^https?://(?:www\\.)?(?:xxxporn\\.pics/sex/[^\\d?#/][^?#]*|babesource\\.com/galleries/[^/?#]+-\\d+\\.html)";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "simple-gallery",
    name: "Simple HTML Gallery",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("gallery not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gallery returned HTTP ${resp.status}`);
    }
    const base = resp.finalUrl || url;
    const urls = new Set<string>();
    for (const m of resp.text.matchAll(/href\s*=\s*["']([^"']+\.jpg)\/?["']/gi)) {
      const abs = resolveRelativeUrl(base, decodeHtmlEntities(m[1]));
      if (abs) {
        urls.add(abs);
      }
    }
    if (urls.size === 0) {
      throw new Error("no images found in gallery");
    }
    const title = /<title>\s*([^<]+?)\s*<\/title>/i.exec(resp.text)?.[1];
    const pad = String(urls.size).length;
    return {
      packageName: title ? decodeHtmlEntities(title) : undefined,
      links: [...urls].map((u, i) => ({
        url: u,
        filename: `image_${String(i + 1).padStart(pad, "0")}.jpg`,
      })),
    };
  },
});
