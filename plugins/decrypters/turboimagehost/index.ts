import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:turboimagehost\\.com|turboimagehost\\.net|turboimg\\.net)";
const PAGE_PATTERN = `https?://(?:www\\.)?${HOSTS}/(?:p/\\d+/[^/?#]+\\.html|album/\\d+/[^/?#]+/?)`;
const THUMB_PATTERN = "https?://[a-z0-9-]+\\.turboimg\\.net/t1/\\d+_[^/?#]+\\.(?:jpe?g|png|gif)";
const URL_PATTERN = `^(?:${PAGE_PATTERN}|${THUMB_PATTERN})(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

const ALBUM_RE = /\/album\/(\d+)\/([^/?#]+)\/?/i;
const THUMB_RE = /^https?:\/\/([a-z0-9-]+\.turboimg\.net)\/t1\/(\d+)_([^/?#]+\.(?:jpe?g|png|gif))/i;
const IMAGE_PATH_RE = /\/p\/(\d+)\/([^/"']+\.html)/gi;
const MAX_PAGES = 50;

function isOffline(status: number, finalUrl: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  return /^https?:\/\/[^/]+\/?$/i.test(finalUrl);
}

export default defineDecrypterPlugin({
  manifest: {
    id: "turboimagehost",
    name: "TurboImageHost",
    version: "0.1.1",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid turboimagehost url");
    }

    const albumMatch = ALBUM_RE.exec(url);
    if (albumMatch) {
      const albumId = albumMatch[1];
      const baseUrl = url.split(/[?#]/)[0];
      const links: DecryptedLink[] = [];
      const seen = new Set<string>();
      const seenPages = new Set<string>();
      let pageUrl: string | undefined = baseUrl;
      let packageName: string | undefined;

      for (let page = 1; page <= MAX_PAGES && pageUrl; page++) {
        const resp = await ctx.http.fetch(pageUrl);
        if (isChallenge(resp)) {
          throw blockedError();
        }
        if (isOffline(resp.status, resp.finalUrl)) {
          if (page === 1) {
            throw new Error("turboimagehost album not found");
          }
          break;
        }
        if (resp.status < 200 || resp.status >= 300) {
          throw new Error(`turboimagehost returned HTTP ${resp.status}`);
        }
        if (!packageName) {
          const rawTitle =
            /class\s*=\s*["']galleryTitle["'][^>]*>\s*<h1>\s*([\s\S]*?)\s*<\/h1>/i.exec(
              resp.text,
            )?.[1];
          packageName = rawTitle ? decodeHtmlEntities(rawTitle).trim() : albumId;
        }

        for (const m of resp.text.matchAll(IMAGE_PATH_RE)) {
          const resolved = resolveRelativeUrl(resp.finalUrl || baseUrl, `/p/${m[1]}/${m[2]}`);
          if (resolved && !seen.has(resolved)) {
            seen.add(resolved);
            links.push({ url: resolved });
          }
        }

        const nextRel = /label\s*=\s*["']Next["']\s*href\s*=\s*["'](\?p=\d+)["']/i.exec(
          resp.text,
        )?.[1];
        if (!nextRel || seenPages.has(nextRel)) {
          break;
        }
        seenPages.add(nextRel);
        pageUrl = `${baseUrl}${nextRel}`;
      }

      if (links.length === 0) {
        throw new Error("turboimagehost album has no images");
      }
      return { packageName, links };
    }

    const thumbMatch = THUMB_RE.exec(url);
    const pageUrl = thumbMatch
      ? `https://www.turboimagehost.com/p/${thumbMatch[2]}/${thumbMatch[3]}.html`
      : url.replace(/turboimagehost\.net/i, "turboimagehost.com");

    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isOffline(resp.status, resp.finalUrl)) {
      throw new Error("turboimagehost image not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`turboimagehost returned HTTP ${resp.status}`);
    }

    const finalLink = /["'](https?:\/\/s\d+d\d+\.[^/]+\/sp\/[a-z0-9]+\/[^"']+)["']/i.exec(
      resp.text,
    )?.[1];
    if (!finalLink) {
      throw new Error("turboimagehost image URL not found");
    }
    const cleanFinal = decodeHtmlEntities(finalLink);
    const cleanPath = cleanFinal.split(/[?#]/)[0];
    const baseName = cleanPath.slice(cleanPath.lastIndexOf("/") + 1).replace(/\.html?$/i, "");
    const sizeStr = /File size:\s*([^<]+)<\/p>/i.exec(resp.text)?.[1];
    const sizeBytes = parseHumanSize(sizeStr);

    return {
      links: [
        {
          url: cleanFinal,
          filename: baseName.length > 0 ? baseName : undefined,
          sizeBytes,
        },
      ],
    };
  },
});
