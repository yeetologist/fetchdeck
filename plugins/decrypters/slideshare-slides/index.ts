import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const SLIDESHOW_URL_RE =
  /^https?:\/\/(?:[a-z0-9]+\.)?slideshare\.net\/(?:slideshow\/[a-z0-9-]+\/\d+|[a-z0-9_-]+\/[a-z0-9_-]+)/i;
const OFFLINE_RE =
  /(>\s*Sorry! We could not find what you were looking for|>\s*Uploaded Content Removed\s*<|<title>404 error\. Page Not Found\.<\/title>)/i;
const SLIDE_RE = /data-testid="vertical-slide-image"([^<]+)/g;

/** Each slide lists its renditions as `NNNw, <url>` pairs; the widest one is the best. */
function bestRendition(block: string): { width: number; url: string } | undefined {
  let best: { width: number; url: string } | undefined;
  for (const match of block.matchAll(/(\d+)w,\s*(https?:\/\/[^\s"]+)/g)) {
    const width = Number.parseInt(match[1], 10);
    if (!Number.isFinite(width) || (best && width <= best.width)) {
      continue;
    }
    best = { width, url: match[2] };
  }
  if (best) {
    return best;
  }
  const fallback = /src="(http[^"]+)"/.exec(block)?.[1];
  return fallback ? { width: 0, url: fallback } : undefined;
}

/** The page repeats the same slide at several renditions; keep one entry per slide, at its widest. */
function slideImages(page: string): string[] {
  const bySlide = new Map<string, { width: number; url: string }>();
  for (const match of page.matchAll(SLIDE_RE)) {
    const best = bestRendition(match[1]);
    if (!best) {
      continue;
    }
    const key = best.url.replace(/-\d+(\.[a-z0-9]+)$/i, "$1");
    const seen = bySlide.get(key);
    if (!seen || best.width > seen.width) {
      bySlide.set(key, best);
    }
  }
  return [...bySlide.values()].map((slide) => slide.url);
}

export default defineDecrypterPlugin({
  manifest: {
    id: "slideshare-slides",
    name: "SlideShare Slides",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:[a-z0-9]+\\.)?slideshare\\.net/(?:slideshow/[a-z0-9-]+/\\d+|[a-z0-9_-]+/[a-z0-9_-]+)",
    ],
  },

  canHandle(url: string): boolean {
    return SLIDESHOW_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    // Sub-domains serve the same document; canonicalise so relative links resolve the same way.
    const pageUrl = url.replace(
      /^https?:\/\/(?:[a-z0-9]+\.)?slideshare\.net\//i,
      "https://www.slideshare.net/",
    );
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("slideshow not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`slideshare returned HTTP ${resp.status}`);
    }

    const rawTitle = /<title[^>]*>([^<"]*?)<\/title>/i.exec(resp.text)?.[1];
    const path = /slideshare\.net\/([^?#]+)/i.exec(pageUrl)?.[1] ?? "";
    const packageName =
      decodeHtmlEntities(rawTitle?.trim() ?? "").trim() || path.replace("/", " - ");

    // shortcut: user profile pages (all documents of one uploader) are not crawled.
    const images = slideImages(resp.text);
    if (images.length === 0) {
      throw new Error("slideshow has no downloadable slides");
    }
    return {
      packageName,
      links: images.map((image, index) => ({
        url: image,
        filename: `${packageName}-${index + 1}.jpg`,
      })),
    };
  },
});
