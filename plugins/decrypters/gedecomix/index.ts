import { decodeHtmlEntities, extractLinks, splitOriginAndPath } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const HOSTS = "(?:gedecomix\\.com|porncomixinfo\\.com|porncomixinfo\\.net|binalbro\\.com)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:chapter|porncomic)/([a-z0-9_-]+)/?(?:([a-z0-9_/-]+)/?)?(?:[?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PreloadedImage {
  readonly src?: string;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "gedecomix",
    name: "GedeComix",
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
      throw new Error("invalid gedecomix url");
    }
    const seriesSlug = match[1];
    const chapterSlug = match[2];
    const targetUrl = url.replace(/porncomixinfo\.com/gi, "gedecomix.com");

    const resp = await ctx.http.fetch(targetUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("gedecomix page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gedecomix returned HTTP ${resp.status}`);
    }

    if (!chapterSlug) {
      const chapters: string[] = [];
      const seen = new Set<string>();
      for (const candidate of extractLinks(resp.text)) {
        const sub = URL_RE.exec(candidate);
        if (sub?.[2] && candidate.includes(seriesSlug) && !seen.has(candidate)) {
          seen.add(candidate);
          chapters.push(candidate);
        }
      }
      if (chapters.length === 0) {
        throw new Error("gedecomix series has no chapters");
      }
      return chapters;
    }

    const rawTitle = /<title>([^<]+)<\/title>/i.exec(resp.text)?.[1];
    const packageName = rawTitle
      ? decodeHtmlEntities(rawTitle)
          .trim()
          .replace(/\s*-\s*Porn Comics$/i, "")
          .trim()
      : (splitOriginAndPath(resp.finalUrl)?.path ?? chapterSlug);

    const links: string[] = [];
    const seenUrls = new Set<string>();
    const seenPages = new Set<string>();

    const preloaded = /chapter_preloaded_images\s*=\s*(\[[^\]]+\])/.exec(resp.text)?.[1];
    if (preloaded) {
      try {
        const parsed: unknown = JSON.parse(preloaded);
        if (Array.isArray(parsed)) {
          for (const item of parsed as readonly PreloadedImage[]) {
            if (item?.src && !seenUrls.has(item.src)) {
              seenUrls.add(item.src);
              links.push(item.src);
            }
          }
        }
      } catch {
        // Fall through to HTML attribute extraction.
      }
    }

    if (links.length === 0) {
      for (const m of resp.text.matchAll(
        /="image-\d+"[^>]*\s(?:data-)?src="(https?:\/\/[^"]+)"/gi,
      )) {
        const imgUrl = decodeHtmlEntities(m[1]).trim();
        if (seenUrls.has(imgUrl)) {
          continue;
        }
        seenUrls.add(imgUrl);
        const pageNum =
          /\/0*(\d+)\.jpe?g$/i.exec(imgUrl)?.[1] ?? /\/page-+\((\d+)\)\.jpe?g/i.exec(imgUrl)?.[1];
        if (pageNum) {
          if (seenPages.has(pageNum)) {
            continue;
          }
          seenPages.add(pageNum);
        }
        links.push(imgUrl);
      }
    }

    if (links.length === 0) {
      const webps: string[] = [];
      for (const candidate of extractLinks(resp.text)) {
        if (/cover\.(?:jpg|webp)$/i.test(candidate) && !seenUrls.has(candidate)) {
          seenUrls.add(candidate);
          links.push(candidate);
        } else if (/\.webp$/i.test(candidate)) {
          webps.push(candidate);
        }
      }
      if (links.length === 0) {
        for (const w of webps) {
          if (!seenUrls.has(w)) {
            seenUrls.add(w);
            links.push(w);
          }
        }
      }
    }

    if (links.length === 0) {
      throw new Error("gedecomix chapter has no images");
    }

    return {
      packageName: packageName.length > 0 ? packageName : undefined,
      links,
    };
  },
});
