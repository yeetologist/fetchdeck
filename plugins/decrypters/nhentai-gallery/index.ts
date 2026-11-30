import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?(?:nhentai\\.to|nhentai\\.net|nhentai\\.xxx)/g/(\\d+)/?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "nhentai-gallery",
    name: "nHentai Gallery",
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
      throw new Error("invalid nhentai gallery url");
    }
    const galleryId = match[1];

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("nhentai gallery not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`nhentai returned HTTP ${resp.status}`);
    }

    const rawTitle =
      ctx.html.select(resp.text, "#info h1 .pretty")[0]?.text.trim() ||
      ctx.html.select(resp.text, "#info h1")[0]?.text.trim() ||
      "";
    const title = rawTitle
      ? `${galleryId}_${decodeHtmlEntities(rawTitle)}`
      : `${galleryId} - nhentai gallery`;

    const pageRe = new RegExp(`/g/${galleryId}/(\\d+)/?`, "gi");
    const pageNums = new Set<number>();
    for (let m = pageRe.exec(resp.text); m !== null; m = pageRe.exec(resp.text)) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > 0) {
        pageNums.add(n);
      }
    }

    const sorted = Array.from(pageNums).sort((a, b) => a - b);
    if (sorted.length === 0) {
      throw new Error("no pages found in nhentai gallery");
    }

    const padWidth = sorted.length > 999 ? 4 : sorted.length > 99 ? 3 : 2;
    const baseUrl = resp.finalUrl || url;
    const links: DecryptedLink[] = [];
    for (const num of sorted) {
      const pageUrl = resolveRelativeUrl(baseUrl, `/g/${galleryId}/${num}/`);
      if (!pageUrl) {
        continue;
      }
      const extMatch = new RegExp(`/\\d+/${num}t(\\.(?:png|jpe?g|webp|gif))`, "i").exec(resp.text);
      const ext = extMatch ? extMatch[1].toLowerCase() : ".jpg";
      links.push({
        url: pageUrl,
        filename: `${String(num).padStart(padWidth, "0")}${ext}`,
      });
    }

    return { packageName: title, links };
  },
});
