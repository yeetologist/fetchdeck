import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = '^https?://(?:www\\.)?yande\\.re/post\\?tags=([^<>"/#&]+)(?:[/#&].*)?$';
const URL_RE = new RegExp(URL_PATTERN, "i");

const MAX_PAGES = 50;
const MIN_ENTRIES_PER_PAGE = 14;

export default defineDecrypterPlugin({
  manifest: {
    id: "yandere-list",
    name: "yande.re Tag Search",
    version: "0.1.1",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid yande.re tag url");
    }
    const rawTags = match[1].split("&")[0];
    let packageName = rawTags;
    try {
      packageName = decodeHtmlEntities(decodeURIComponent(rawTags)).trim() || rawTags;
    } catch {
      packageName = rawTags;
    }

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();

    for (let page = 1; page <= MAX_PAGES; page++) {
      const pageUrl = page === 1 ? url : `https://yande.re/post?tags=${rawTags}&page=${page}`;
      const resp = await ctx.http.fetch(pageUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        if (page === 1) {
          throw new Error("yande.re tag page not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`yande.re returned HTTP ${resp.status}`);
      }

      const idRe = /id=["']p(\d+)["']/gi;
      let pageCount = 0;
      let idMatch = idRe.exec(resp.text);
      while (idMatch !== null) {
        const postId = idMatch[1];
        pageCount++;
        if (!seen.has(postId)) {
          seen.add(postId);
          links.push({ url: `https://yande.re/post/show/${postId}` });
        }
        idMatch = idRe.exec(resp.text);
      }
      if (pageCount < MIN_ENTRIES_PER_PAGE) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("no posts found on yande.re");
    }
    return {
      packageName,
      links,
    };
  },
});
