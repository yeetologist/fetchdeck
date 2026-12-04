import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?directupload\\.(?:eu|net)/file/d/(\\d+)/([A-Za-z0-9\\-_]+)\\.htm(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function fallbackFilename(slug: string): string {
  return slug.replace(/_/g, ".");
}

async function fetchImagePage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string; slug: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (/hochgeladen am\s+\|/i.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`directupload returned HTTP ${resp.status}`);
  }
  return {
    found: true,
    html: resp.text,
    finalUrl: resp.finalUrl || url,
    slug: match[2],
  };
}

function extractMetadata(
  ctx: HostContext,
  html: string,
  slug: string,
): { filename: string; sizeBytes?: number } {
  const imgAlt = ctx.html.select(html, "img#ImgFrame")[0]?.attrs.alt?.trim();
  const ogDesc = ctx.html.select(html, 'meta[property="og:description"]')[0]?.attrs.content?.trim();
  const rawName = imgAlt || ogDesc || fallbackFilename(slug);
  const filename = decodeHtmlEntities(rawName).trim() || fallbackFilename(slug);

  const sizeMatch = /Dateigr(?:ö|&ouml;)ße:\s*([^<>|]+)\|/i.exec(html);
  const sizeBytes = parseHumanSize(sizeMatch ? decodeHtmlEntities(sizeMatch[1]) : undefined);
  return { filename, sizeBytes };
}

export default defineHosterPlugin({
  manifest: {
    id: "directupload",
    name: "DirectUpload",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchImagePage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename, sizeBytes } = extractMetadata(ctx, page.html, page.slug);
    return { state: "online", filename, sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchImagePage(ctx, url);
    if (!page.found) {
      throw new Error("image not found on directupload");
    }
    const { filename } = extractMetadata(ctx, page.html, page.slug);
    const downloadUrl = page.finalUrl.replace(/\/file\//i, "/down/");
    return {
      url: downloadUrl,
      filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
