import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERNS: readonly string[] = [
  "^https?://(?:www\\.)?imagefap\\.com/pictures/(\\d+)(?:/.*)?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?imagefap\\.com/gallery/(\\d+)(?:[/?#].*)?$",
  "^https?://(?:www\\.)?imagefap\\.com/gallery\\.php\\?(?:[^#]*&)?gid=(\\d+)(?:[&#].*)?(?:[/?#].*)?$",
];
const URL_REGEXES = URL_PATTERNS.map((p) => new RegExp(p, "i"));
const MAX_PAGES = 30;

function extractGalleryId(url: string): string | null {
  for (const re of URL_REGEXES) {
    const m = re.exec(url);
    if (m?.[1]) {
      return m[1];
    }
  }
  return null;
}

function collectPhotos(html: string, seen: Set<string>, out: DecryptedLink[]): number {
  let added = 0;
  const descRe = /<span id="img_(\d+)_desc">[\s\S]*?<font[^>]*><i>([^<>"]*)<\/i>/gi;
  let match = descRe.exec(html);
  while (match !== null) {
    const photoId = match[1];
    if (!seen.has(photoId)) {
      seen.add(photoId);
      const rawName = decodeHtmlEntities(match[2]).trim();
      out.push({
        url: `https://www.imagefap.com/photo/${photoId}/`,
        filename: rawName && !rawName.endsWith("...") ? rawName : undefined,
      });
      added += 1;
    }
    match = descRe.exec(html);
  }

  if (added === 0) {
    const linkRe = /href=["']\/photo\/(\d+)\//gi;
    let m = linkRe.exec(html);
    while (m !== null) {
      const photoId = m[1];
      if (!seen.has(photoId)) {
        seen.add(photoId);
        out.push(`https://www.imagefap.com/photo/${photoId}/`);
        added += 1;
      }
      m = linkRe.exec(html);
    }
  }
  return added;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "imagefap-gallery",
    name: "ImageFap Gallery",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: URL_PATTERNS,
  },

  canHandle(url: string): boolean {
    return extractGalleryId(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const galleryId = extractGalleryId(url);
    if (!galleryId) {
      throw new Error("invalid imagefap gallery url");
    }

    const baseUrl = `https://www.imagefap.com/pictures/${galleryId}/`;
    const firstResp = await ctx.http.fetch(`${baseUrl}?gid=${galleryId}&page=0&view=2`);
    if (isChallenge(firstResp)) {
      throw blockedError();
    }
    if (
      firstResp.status === 404 ||
      firstResp.finalUrl.includes("/404.php") ||
      />\s*This gallery has been flagged/i.test(firstResp.text) ||
      />\s*Could not find gallery/i.test(firstResp.text)
    ) {
      throw new Error("gallery not found");
    }
    if (firstResp.status < 200 || firstResp.status >= 300) {
      throw new Error(`imagefap gallery returned HTTP ${firstResp.status}`);
    }

    const rawTitle =
      ctx.html
        .select(firstResp.text, "title")[0]
        ?.text.replace(/\s+Porn Pics.*$/i, "")
        .trim() || galleryId;
    const packageName = decodeHtmlEntities(rawTitle);

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    collectPhotos(firstResp.text, seen, links);

    let maxPage = 0;
    const pageRe = /[?&]page=(\d+)/gi;
    let pm = pageRe.exec(firstResp.text);
    while (pm !== null) {
      const p = Number.parseInt(pm[1], 10);
      if (p > maxPage) {
        maxPage = p;
      }
      pm = pageRe.exec(firstResp.text);
    }
    maxPage = Math.min(maxPage, MAX_PAGES - 1);

    for (let page = 1; page <= maxPage; page += 1) {
      const resp = await ctx.http.fetch(`${baseUrl}?gid=${galleryId}&page=${page}&view=2`);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        break;
      }
      if (collectPhotos(resp.text, seen, links) === 0) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("no photos found in imagefap gallery");
    }

    return { packageName, links };
  },
});
