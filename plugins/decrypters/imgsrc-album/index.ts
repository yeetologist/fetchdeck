import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const ALBUM_URL_PATTERN =
  "^https?://(?:www\\.)?imgsrc\\.(?:ru|su|ro)/(?:[^/]+/a\\d+\\.html|main/tape\\.php\\?[^#]+)(?:[/?#].*)?$";
const ALBUM_URL_RE = new RegExp(ALBUM_URL_PATTERN, "i");
const PHOTO_LINK_RE = /^https?:\/\/(?:www\.)?imgsrc\.(?:ru|su|ro)\/[^/]+\/\d+\.html/i;
const DEFAULT_COOKIES = "iamlegal=yeah; over18=yeah; lang=en; per_page=48";
const MAX_PAGES = 20;

function isPasswordProtected(html: string): boolean {
  return (
    /this album requires password\s*</i.test(html) ||
    /Album owner\s*(?:<\/a>)?\s*has protected (?:it|his work) from unauthorized access/i.test(
      html,
    ) ||
    /enter password to continue:/i.test(html)
  );
}

export default defineDecrypterPlugin({
  manifest: {
    id: "imgsrc-album",
    name: "ImgSrc Album",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [ALBUM_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return ALBUM_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!ALBUM_URL_RE.test(url)) {
      throw new Error("invalid imgsrc album url");
    }

    const firstResp = await ctx.http.fetch(url, {
      headers: { Cookie: DEFAULT_COOKIES, "Accept-Language": "en-gb, en;q=0.9" },
    });
    if (isChallenge(firstResp)) {
      throw blockedError();
    }
    if (
      firstResp.status === 404 ||
      firstResp.status === 410 ||
      /\/main\/search\.php/i.test(firstResp.finalUrl)
    ) {
      throw new Error("album not found");
    }
    if (firstResp.status < 200 || firstResp.status >= 300) {
      throw new Error(`imgsrc album returned HTTP ${firstResp.status}`);
    }
    if (isPasswordProtected(firstResp.text)) {
      throw new Error("album is password-protected");
    }

    const h1 = ctx.html.select(firstResp.text, "h1")[0]?.text.trim();
    const titleTag = ctx.html.select(firstResp.text, "title")[0]?.text.trim();
    const packageName = decodeHtmlEntities(h1 || titleTag || "imgsrc-album");

    const seenLinks = new Set<string>();
    const links: string[] = [];
    const seenPages = new Set<string>([firstResp.finalUrl || url]);
    const queue: string[] = [];

    const collectPage = (pageUrl: string, html: string): void => {
      for (const anchor of ctx.html.select(html, "a[href]")) {
        const href = anchor.attrs.href?.trim();
        if (!href) {
          continue;
        }
        const resolved = resolveRelativeUrl(pageUrl, href);
        if (!resolved) {
          continue;
        }
        if (PHOTO_LINK_RE.test(resolved) && !seenLinks.has(resolved)) {
          seenLinks.add(resolved);
          links.push(resolved);
        } else if (
          /\/[^/]+\/tape-\d+-\d+-\d+/i.test(resolved) &&
          !seenPages.has(resolved) &&
          seenPages.size + queue.length < MAX_PAGES
        ) {
          seenPages.add(resolved);
          queue.push(resolved);
        }
      }
    };

    collectPage(firstResp.finalUrl || url, firstResp.text);

    while (queue.length > 0) {
      const nextUrl = queue.shift();
      if (!nextUrl) {
        break;
      }
      const resp = await ctx.http.fetch(nextUrl, {
        headers: { Cookie: DEFAULT_COOKIES, "Accept-Language": "en-gb, en;q=0.9" },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status >= 200 && resp.status < 300) {
        collectPage(resp.finalUrl || nextUrl, resp.text);
      }
    }

    if (links.length === 0) {
      throw new Error("no photos found in imgsrc album");
    }

    return { packageName, links };
  },
});
